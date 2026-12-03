import { describe, expect, it } from 'vitest';
import { defaultOptions, type OptionValues, type TextResult } from '../types';
import { tool } from './json-yaml';

function run(input: string, overrides: OptionValues = {}): TextResult {
  return tool.run(input, { ...defaultOptions(tool.options), ...overrides });
}

function ok(input: string, overrides: OptionValues = {}): Extract<TextResult, { ok: true }> {
  const result = run(input, overrides);
  if (!result.ok) throw new Error(result.message);
  return result;
}

const toJson = (yaml: string, overrides: OptionValues = {}) => ok(yaml, { jsonIndent: 'min', ...overrides }).output;
const toYaml = (json: string, overrides: OptionValues = {}) => ok(json, { direction: 'json-to-yaml', ...overrides }).output;
const warningsOf = (yaml: string) => ok(yaml).warnings ?? [];

function errorOf(input: string, overrides: OptionValues = {}): string {
  const result = run(input, overrides);
  if (result.ok) throw new Error('読めてしまいました');
  return result.message;
}

const MANIFEST = `# 設定を渡す ConfigMap と Deployment
apiVersion: v1
kind: ConfigMap
metadata:
  name: 業務設定
  labels:
    app: 受付
data:
  FEATURE_FLAG: "no"
  TIMEOUT: "30"
---
apiVersion: apps/v1
kind: Deployment
metadata:
  name: web
spec:
  replicas: 2
  template:
    spec:
      containers:
        - name: web
          image: nginx:1.25
          ports:
            - containerPort: 8080
      volumes:
        - name: config
          configMap:
            name: 業務設定
            defaultMode: 0644
`;

const COMPOSE = `services:
  app: &app
    image: example/app:1.0
    ports:
      - 22:22
      - "8080:80"
    environment:
      DEBUG: no
  worker:
    <<: *app
    ports: []
`;

describe('YAML を JSON に', () => {
  it('Kubernetes のマニフェスト（複数のドキュメント）を、順に並べた配列にする', () => {
    const result = ok(MANIFEST, { jsonIndent: 'min' });
    const [configMap, deployment] = JSON.parse(result.output) as [Record<string, unknown>, Record<string, unknown>];
    expect(configMap).toEqual({
      apiVersion: 'v1',
      kind: 'ConfigMap',
      metadata: { name: '業務設定', labels: { app: '受付' } },
      data: { FEATURE_FLAG: 'no', TIMEOUT: '30' },
    });
    expect(deployment).toMatchObject({ kind: 'Deployment', spec: { replicas: 2 } });
    expect(result.notes?.join()).toContain('ドキュメントが 2 個');
    expect(result.notes?.join()).toContain('コメント（# から行末まで）は、JSON には入らないので消えました');
    // 0644 は 1.2 では 644、1.1 では 8 進の 420。
    expect(result.output).toContain('"defaultMode":644');
    expect(result.warnings).toEqual([expect.stringContaining('29 行 26 列目の 0644 は、数 644 として読みました。YAML 1.1 のパーサー（古いツール）では「8 進の数 420」になります')]);
  });

  it('docker-compose: 22:22 と no を知らせ、<< とエイリアスを展開する', () => {
    const result = ok(COMPOSE, { jsonIndent: 'min' });
    expect(JSON.parse(result.output)).toEqual({
      services: {
        app: { image: 'example/app:1.0', ports: ['22:22', '8080:80'], environment: { DEBUG: 'no' } },
        worker: { image: 'example/app:1.0', ports: [], environment: { DEBUG: 'no' } },
      },
    });
    expect(result.warnings).toEqual([
      expect.stringContaining('5 行 9 列目の 22:22 は、文字列 "22:22" として読みました。YAML 1.1 のパーサー（古いツール）では「60 進の数 1342」'),
      expect.stringContaining('8 行 14 列目の no は、文字列 "no" として読みました。YAML 1.1 のパーサー（古いツール）では「真偽値 false」'),
    ]);
    expect(result.notes?.join()).toContain('アンカー（&名前）とエイリアス（*名前）を展開しました（1 か所）');
  });

  it('空白 2 つ・4 つで字下げし、日本語を \\u にしない', () => {
    expect(ok('名前: 山田\n一覧: [1]').output).toBe('{\n  "名前": "山田",\n  "一覧": [\n    1\n  ]\n}');
    expect(ok('a: {b: 1}', { jsonIndent: '4' }).output).toBe('{\n    "a": {\n        "b": 1\n    }\n}');
  });

  it('2^53 を超える整数を壊さずに出し、そのことを知らせる', () => {
    const result = ok('id: 12345678901234567890\nsmall: 9007199254740991', { jsonIndent: 'min' });
    expect(result.output).toBe('{"id":12345678901234567890,"small":9007199254740991}');
    expect(result.notes?.join()).toContain('2^53 を超える整数が 1 個あります');
  });

  it('引用符の付いた値と、ブロックの文字列を崩さない', () => {
    expect(toJson("a: 'no'\nb: \"010\"\nc: |\n  1 行目\n  2 行目\nd: >-\n  折り返し\n  の文")).toBe(
      '{"a":"no","b":"010","c":"1 行目\\n2 行目\\n","d":"折り返し の文"}',
    );
  });

  it('空の入力とコメントだけの入力', () => {
    expect(ok('')).toEqual({ ok: true, output: '' });
    const result = ok('# コメントだけ\n');
    expect(result.output).toBe('');
    expect(result.notes?.join()).toContain('値がありません');
  });

  it('.inf と .nan は JSON で書けないので null にして知らせる', () => {
    const result = ok('a: .inf\nb: .nan', { jsonIndent: 'min' });
    expect(result.output).toBe('{"a":null,"b":null}');
    expect(result.warnings?.join()).toContain('2 か所を null にしました');
  });

  it('CloudFormation の !Ref のような知らないタグは、値だけを出して知らせる', () => {
    const result = ok('Bucket: !Ref MyBucket', { jsonIndent: 'min' });
    expect(result.output).toBe('{"Bucket":"MyBucket"}');
    expect(result.warnings?.join()).toContain('タグ !Ref は JSON で表せない');
  });
});

describe('YAML の落とし穴', () => {
  it.each([
    ['enabled: yes', '1 行 10 列目の yes は、文字列 "yes" として読みました。YAML 1.1 のパーサー（古いツール）では「真偽値 true」'],
    ['on: push', '1 行 1 列目の on は、文字列 "on" として読みました。YAML 1.1 のパーサー（古いツール）では「真偽値 true」'],
    ['country: NO', '「真偽値 false」'],
    ['mode: 010', '1 行 7 列目の 010 は、数 10 として読みました。YAML 1.1 のパーサー（古いツール）では「8 進の数 8」'],
    ['time: 1:30', '文字列 "1:30" として読みました。YAML 1.1 のパーサー（古いツール）では「60 進の数 90」'],
    ['day: 2024-04-01', '文字列 "2024-04-01" として読みました。YAML 1.1 のパーサー（古いツール）では「日付（日時）」'],
    ['count: 1_000', '文字列 "1_000" として読みました。YAML 1.1 のパーサー（古いツール）では「数 1000」'],
    ['count: 0o17', '0o17 は、8 進の数 15 として読みました。YAML 1.1 のパーサーでは文字列 "0o17"'],
    ['python: 3.10', '3.10 は、数 3.1 として読みました（小数の末尾の 0 は残りません）'],
  ])('%s', (yaml, expected) => {
    expect(warningsOf(yaml)).toEqual([expect.stringContaining(expected)]);
  });

  it('引用符で囲めば知らせない。true・false・null・普通の数も知らせない', () => {
    expect(warningsOf('a: "no"\nb: \'1:30\'\nc: true\nd: null\ne: 0\nf: 1.5\ng: 10')).toEqual([]);
  });

  it('桁が多くて丸まる小数を知らせる', () => {
    expect(warningsOf('a: 0.1000000000000000055511151231257827').join()).toContain('丸まりました');
  });

  it('キーの重複を知らせ、後の値を使う', () => {
    const result = ok('a: 1\nb: 2\na: 3', { jsonIndent: 'min' });
    expect(result.output).toBe('{"a":3,"b":2}');
    expect(result.warnings).toEqual([expect.stringContaining('3 行 1 列目: キー "a" が重複しています（最初は 1 行 1 列目）')]);
  });

  it('タブの字下げは、行と列を添えて知らせる', () => {
    expect(errorOf('a:\n\tb: 1')).toBe(
      '2 行 1 列目で YAML として読めなくなりました。字下げにタブが使われています。YAML の字下げは半角の空白だけで書いてください。 該当の行: b: 1',
    );
  });
});

describe('読めない YAML', () => {
  it.each([
    ['a: [1, 2', '1 行 9 列目で YAML として読めなくなりました。字下げがそろっていないか、かっこ'],
    ["a: 'x", '1 行 6 列目で YAML として読めなくなりました。閉じる文字'],
    ['a: b: c', '1 行 4 列目で YAML として読めなくなりました。キーの書き方が正しくありません'],
  ])('%s', (yaml, expected) => {
    const message = errorOf(yaml);
    expect(message).toContain(expected);
    // ライブラリの英語の文は出さない。
    expect(message).not.toMatch(/[A-Za-z]{6,} (?:at|in|must|are) /);
  });

  it('対応するアンカーの無いエイリアスは、場所を知らせる', () => {
    expect(errorOf('a: 1\nb: *nope')).toBe('2 行 4 列目のエイリアス *nope に対応するアンカー（&nope）が、それより前にありません。アンカーの名前と位置を確かめてください。');
  });

  it('展開すると大きくなりすぎるエイリアスは、途中でやめる', () => {
    const yaml = ['a: &a [1, 1]', 'b: &b [*a,*a,*a,*a,*a,*a,*a,*a,*a,*a]', 'c: &c [*b,*b,*b,*b,*b,*b,*b,*b,*b,*b]', 'd: [*c,*c,*c,*c,*c,*c,*c,*c,*c,*c]'].join('\n');
    expect(errorOf(yaml)).toContain('大きくなりすぎる');
  });
});

describe('JSON を YAML に', () => {
  it('ブロックの形で出し、日本語をそのまま出す', () => {
    expect(toYaml('{"名前":"山田","一覧":[1,{"a":null}],"空":{},"配列":[]}')).toBe('名前: 山田\n一覧:\n  - 1\n  - a: null\n空: {}\n配列: []');
  });

  it('空白 4 つで字下げできる', () => {
    expect(toYaml('{"a":{"b":[1]}}', { yamlIndent: '4' })).toBe('a:\n    b:\n        - 1');
  });

  it('引用符を外すと別の値になる文字列に、引用符を付ける', () => {
    const result = ok('{"a":"no","b":"010","c":"1:30","d":"2024-04-01","e":"1.10","f":"a: b","g":"","h":"true","i":"0o7","j":"#x","on":"y"}', {
      direction: 'json-to-yaml',
    });
    expect(result.output).toBe(
      'a: "no"\nb: "010"\nc: "1:30"\nd: "2024-04-01"\ne: "1.10"\nf: "a: b"\ng: ""\nh: "true"\ni: "0o7"\nj: "#x"\n"on": "y"',
    );
    expect(result.notes?.join()).toContain('引用符を付けました');
  });

  it('2^53 を超える整数を壊さない', () => {
    expect(toYaml('{"id":12345678901234567890,"neg":-98765432109876543210}')).toBe('id: 12345678901234567890\nneg: -98765432109876543210');
  });

  it('複数行の文字列はブロックの形にする', () => {
    expect(toYaml('{"sql":"select *\\nfrom t"}')).toBe('sql: |-\n  select *\n  from t');
  });

  it('壊れた JSON は行と列を知らせる。YAML を貼ったときは向きを選び直すよう知らせる', () => {
    expect(errorOf('{\n  "a": 1,\n}', { direction: 'json-to-yaml' })).toMatch(/^3 行 1 列目で JSON として読めなくなりました。カンマ/);
    expect(errorOf('a: 1', { direction: 'json-to-yaml' })).toContain('「YAML を JSON に」を選んでください');
  });
});

describe('往復', () => {
  it.each([
    ['Kubernetes のマニフェスト', MANIFEST.split('---')[1] ?? ''],
    ['docker-compose', COMPOSE],
    ['引用符が要る値', 'a: "no"\nb: "010"\nc: "1:30"\nd: "2024-04-01"\ne: "1.10"\nf: "a: b"\ng: 日本語\nh: 12345678901234567890\ni: [1, 2.5, true, null]'],
  ])('%s: YAML → JSON → YAML → JSON で値が変わらない', (_name, yaml) => {
    const json = toJson(yaml);
    const back = toJson(toYaml(json));
    expect(back).toBe(json);
  });

  it('JSON → YAML → JSON で表記まで変わらない', () => {
    const json = '{"名前":"山田","no":"no","n":[0,-1,1.5,12345678901234567890],"t":true,"z":null,"s":"a\\nb"}';
    expect(toJson(toYaml(json))).toBe(json);
  });
});

describe('大きな入力', () => {
  it('数 MB の YAML を時間内に JSON にする', () => {
    const item = (i: number) => `  - name: 項目${i}\n    value: "${i}"\n    enabled: true\n    tags: [a, b, c]\n`;
    const yaml = `items:\n${Array.from({ length: 40_000 }, (_, i) => item(i)).join('')}`;
    const started = performance.now();
    const result = ok(yaml, { jsonIndent: 'min' });
    const elapsed = performance.now() - started;
    expect((JSON.parse(result.output) as { items: unknown[] }).items).toHaveLength(40_000);
    expect(elapsed).toBeLessThan(30_000);
    console.info(`json-yaml: ${yaml.length.toLocaleString()} 文字の YAML を ${Math.round(elapsed)} ms で JSON に`);
  }, 60_000);

  it('数 MB の JSON を時間内に YAML にする', () => {
    const json = JSON.stringify({ items: Array.from({ length: 40_000 }, (_, i) => ({ name: `項目${i}`, value: String(i), enabled: true })) });
    const started = performance.now();
    const result = ok(json, { direction: 'json-to-yaml' });
    const elapsed = performance.now() - started;
    expect(result.output.startsWith('items:\n  - name: 項目0\n    value: "0"\n')).toBe(true);
    expect(elapsed).toBeLessThan(30_000);
    console.info(`json-yaml: ${json.length.toLocaleString()} 文字の JSON を ${Math.round(elapsed)} ms で YAML に`);
  }, 60_000);
});
