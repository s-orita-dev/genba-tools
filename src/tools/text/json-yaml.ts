import {
  Document,
  isNode,
  isScalar,
  LineCounter,
  parseAllDocuments,
  parseDocument,
  Scalar,
  visit,
  type ParsedNode,
  type YAMLParseError,
} from 'yaml';
import { optString, type OptionValues, type TextResult, type TextTool } from '../types';

// YAML の読み書きは文法が広く、自分で書くと壊しやすいので yaml（eemeli/yaml）に任せる。
// このツールの値打ちは、YAML の落とし穴を知らせること。YAML 1.2 として読んだうえで、
// 1.1 のパーサー（PyYAML、古い Go の yaml.v2、Ruby など、今も多くのツールが使う）だと別の値になる所を warnings に出す。
// 整数は BigInt で受け取り、JSON は自分で書き出す。JSON.stringify を通すと 2^53 を超える整数が丸まるため。

const MAX_WARNINGS = 30;

type Direction = 'yaml-to-json' | 'json-to-yaml';

// ---- YAML 1.1 との違い ----

const BOOL_11 = /^(?:y|Y|yes|Yes|YES|n|N|no|No|NO|on|On|ON|off|Off|OFF)$/;
const OCTAL_11 = /^[-+]?0[0-7_]+$/;
const SEXAGESIMAL_INT_11 = /^[-+]?[1-9][0-9_]*(?::[0-5]?[0-9])+$/;
const SEXAGESIMAL_FLOAT_11 = /^[-+]?[0-9][0-9_]*(?::[0-5]?[0-9])+\.[0-9_]*$/;
const TIMESTAMP_11 = /^\d{4}-\d{1,2}-\d{1,2}(?:(?:[Tt]|[ \t]+)\d{1,2}:\d{2}:\d{2}(?:\.\d*)?(?:[ \t]*(?:Z|[-+]\d{1,2}(?::\d{2})?))?)?$/;
const UNDERSCORE_NUMBER_11 = /^[-+]?(?:0b[01_]+|0x[0-9a-fA-F_]+|[0-9][0-9_]*(?:\.[0-9_]*)?)$/;
const BINARY_11 = /^[-+]?0b[01_]+$/;
const OCTAL_12 = /^0o[0-7]+$/;
const TRAILING_ZERO = /^[-+]?\d+\.\d*0$/;

/** 60 進の整数（1:30 → 90）。 */
function sexagesimal(text: string): bigint {
  const sign = text.startsWith('-') ? -1n : 1n;
  const parts = text.replace(/^[-+]/, '').replaceAll('_', '').split(':');
  return sign * parts.reduce((sum, part) => sum * 60n + BigInt(part), 0n);
}

/** YAML 1.1 のパーサーが、この書き方（引用符なし）をどう読むか。1.2 と同じ文字列なら null。 */
function readAs11(text: string): string | null {
  if (BOOL_11.test(text)) return /^(?:y|yes|on)$/i.test(text) ? '真偽値 true' : '真偽値 false';
  if (OCTAL_11.test(text) && /[1-7]/.test(text)) {
    const value = BigInt(`0o${text.replace(/^[-+]/, '').replaceAll('_', '')}`);
    return `8 進の数 ${text.startsWith('-') ? -value : value}`;
  }
  if (SEXAGESIMAL_INT_11.test(text)) return `60 進の数 ${sexagesimal(text)}`;
  if (SEXAGESIMAL_FLOAT_11.test(text)) return '60 進の小数';
  if (TIMESTAMP_11.test(text)) return '日付（日時）';
  if (BINARY_11.test(text)) return '2 進の数';
  if (text.includes('_') && UNDERSCORE_NUMBER_11.test(text)) return `数 ${text.replaceAll('_', '')}`;
  return null;
}

/** 1.2 で読んだ値の説明。 */
function describe(value: unknown): string {
  if (typeof value === 'string') return `文字列 "${value}"`;
  if (typeof value === 'bigint' || typeof value === 'number') return `数 ${String(value)}`;
  if (typeof value === 'boolean') return `真偽値 ${String(value)}`;
  return String(value);
}

/** 有効数字の並び（符号、小数点、前後の 0、指数を除く）。丸めが起きたかを比べるのに使う。 */
function digitsOf(text: string): string {
  return text
    .replace(/^[-+]/, '')
    .replace(/[eE].*$/, '')
    .replace('.', '')
    .replace(/^0+/, '')
    .replace(/0+$/, '');
}

// ---- 読めないときの文言 ----

const REASONS: Readonly<Record<string, string>> = {
  TAB_AS_INDENT: '字下げにタブが使われています。YAML の字下げは半角の空白だけで書いてください。',
  BAD_INDENT: '字下げがそろっていないか、かっこ（[ や {）が閉じていません。同じ階層の項目は、同じ数の空白で字下げしてください。',
  MISSING_CHAR: '閉じる文字（引用符、] や } など）が足りません。',
  UNEXPECTED_TOKEN: 'この位置に置けない書き方があります。: の後ろの空白や、- の位置、字下げを確かめてください。',
  BLOCK_AS_IMPLICIT_KEY: 'キーの書き方が正しくありません。1 行に「キー: 値」を 2 つ書いていないか、: の入った値を引用符で囲んでいるかを確かめてください。',
  MULTILINE_IMPLICIT_KEY: 'キーが 2 行にまたがっています。キーは 1 行で書き、: の後ろに空白を入れてください。',
  BAD_DQ_ESCAPE: 'ダブルクォートの文字列の中に、使えない \\ のエスケープがあります。Windows のパスなどはシングルクォートで囲んでください。',
  BAD_SCALAR_START: '値の始まりに使えない文字（@ や ` など）があります。文字列なら引用符で囲んでください。',
  BLOCK_IN_FLOW: '[ ] や { } の中では、改行と字下げの書き方は使えません。',
  MULTIPLE_ANCHORS: 'アンカー（&）やタグ（!）の付け方が正しくありません。',
  MULTIPLE_TAGS: 'アンカー（&）やタグ（!）の付け方が正しくありません。',
  BAD_PROP_ORDER: 'アンカー（&）やタグ（!）の付け方が正しくありません。',
  ALIAS_PROPS: 'エイリアス（*名前）には、アンカーやタグを付けられません。',
  BAD_DIRECTIVE: '% で始まる行（ディレクティブ）を読めません。',
  BAD_ALIAS: 'エイリアス（*名前）の書き方が正しくありません。',
  KEY_OVER_1024_CHARS: 'キーが長すぎます（1024 文字まで）。',
};

interface Located {
  line: number;
  column: number;
}

function lineTextAt(text: string, line: number): string {
  return (text.split('\n')[line - 1] ?? '').replace(/\r$/, '');
}

function shortLine(lineText: string): string {
  const chars = Array.from(lineText.trim());
  return chars.length <= 80 ? chars.join('') : `${chars.slice(0, 80).join('')}…`;
}

function yamlErrorMessage(text: string, errors: readonly YAMLParseError[]): string {
  const first = errors[0];
  const pos: Located = { line: first?.linePos?.[0].line ?? 1, column: first?.linePos?.[0].col ?? 1 };
  const lineText = lineTextAt(text, pos.line);
  let reason = REASONS[first?.code ?? ''] ?? 'YAML の書き方として読めません。';
  // タブの字下げは、別のエラーとして出ることがある。行の頭にタブがあれば添える。
  if (first?.code !== 'TAB_AS_INDENT' && /^[ ]*\t/.test(lineText)) reason += ' この行の字下げにタブが入っています。半角の空白にしてください。';
  const more = errors.length > 1 ? ` ほかに ${errors.length - 1} か所、読めない所があります。` : '';
  return `${pos.line} 行 ${pos.column} 列目で YAML として読めなくなりました。${reason} 該当の行: ${shortLine(lineText)}${more}`;
}

/** JSON.parse の英語のエラーから位置を取り出す。ブラウザごとに書き方が違う。 */
function jsonErrorPosition(text: string, message: string): Located | null {
  const lineColumn = /line (\d+) column (\d+)/.exec(message);
  if (lineColumn) return { line: Number(lineColumn[1]), column: Number(lineColumn[2]) };
  const position = /position (\d+)/.exec(message);
  if (!position) return null;
  const before = text.slice(0, Number(position[1]));
  const line = before.split('\n').length;
  return { line, column: Array.from(before.slice(before.lastIndexOf('\n') + 1)).length + 1 };
}

// ---- JSON を書き出す ----

/** toJS の値を JSON にする。BigInt はそのまま数字で書く。日本語は \u にしない。 */
function printJson(value: unknown, unit: string | null, onNonFinite: () => void): string {
  const out: string[] = [];
  const write = (v: unknown, level: number): void => {
    if (v === null || v === undefined) out.push('null');
    else if (typeof v === 'bigint') out.push(v.toString());
    else if (typeof v === 'number') {
      if (Number.isFinite(v)) out.push(JSON.stringify(v));
      else {
        onNonFinite();
        out.push('null');
      }
    } else if (typeof v === 'boolean') out.push(String(v));
    else if (typeof v === 'string') out.push(JSON.stringify(v));
    else if (Array.isArray(v) || (typeof v === 'object' && v.constructor === Object)) {
      const entries: [string | null, unknown][] = Array.isArray(v) ? v.map((item) => [null, item]) : Object.entries(v);
      const [open, close] = Array.isArray(v) ? ['[', ']'] : ['{', '}'];
      if (entries.length === 0) {
        out.push(open + close);
        return;
      }
      out.push(open);
      const inner = unit === null ? '' : `\n${unit.repeat(level + 1)}`;
      entries.forEach(([key, item], i) => {
        if (i > 0) out.push(',');
        out.push(inner);
        if (key !== null) out.push(JSON.stringify(key), unit === null ? ':' : ': ');
        write(item, level + 1);
      });
      if (unit !== null) out.push(`\n${unit.repeat(level)}`);
      out.push(close);
    } else {
      // 1.1 の !!set や !!binary など、JSON に無い形。文字にして残す。
      out.push(JSON.stringify(String(v)));
    }
  };
  write(value, 0);
  return out.join('');
}

// ---- YAML → JSON ----

const MAX_SAFE = 9007199254740991n;

function yamlToJson(text: string, indent: string): TextResult {
  const lineCounter = new LineCounter();
  const docs = parseAllDocuments(text, { version: '1.2', intAsBigInt: true, uniqueKeys: false, merge: true, lineCounter });
  // 空の入力やコメントだけの入力は、ドキュメントの無い形（EmptyStream）で返る。
  const list = Array.isArray(docs) ? docs : [];
  const errors = list.flatMap((doc) => doc.errors);
  if (errors.length > 0) return { ok: false, message: yamlErrorMessage(text, errors) };

  const warnings: string[] = [];
  const notes: string[] = [];
  let hiddenWarnings = 0;
  const warn = (message: string) => {
    if (warnings.length < MAX_WARNINGS) warnings.push(message);
    else hiddenWarnings++;
  };
  const at = (offset: number) => {
    const { line, col } = lineCounter.linePos(offset);
    return `${line} 行 ${col} 列目`;
  };

  let comments = false;
  let aliases = 0;
  let bigIntegers = 0;
  const unresolvedTags = new Set<string>();
  for (const doc of list) {
    if (doc.commentBefore || doc.comment) comments = true;
    // 種類ごとの visitor を渡すと Node は呼ばれないので、コメントは別に一巡して探す。
    visit(doc, (_key, node) => {
      if (isNode(node) && (node.commentBefore || node.comment)) comments = true;
    });
    for (const warning of doc.warnings) {
      const tag = /Unresolved tag: (\S+)/.exec(warning.message)?.[1];
      if (warning.code === 'TAG_RESOLVE_FAILED' && tag) unresolvedTags.add(tag);
      else warn(`${warning.linePos?.[0].line ?? '?'} 行目: YAML の書き方に気になる所があります（${warning.code}）。`);
    }
    visit(doc, {
      Alias() {
        aliases++;
      },
      Map(_key, map) {
        // キーの重複。1.2 では間違いだが、多くのツールは黙って後の値を使う。
        const seen = new Map<string, number>();
        for (const pair of map.items) {
          const key = pair.key as ParsedNode | null;
          if (!isScalar(key)) continue;
          const name = String(key.value);
          const offset = key.range?.[0] ?? 0;
          const first = seen.get(name);
          if (first === undefined) seen.set(name, offset);
          else warn(`${at(offset)}: キー "${name}" が重複しています（最初は ${at(first)}）。JSON には後の値を入れました。ツールによってはエラーになるか、前の値を使います。`);
        }
      },
      Scalar(_key, node) {
        if (node.type !== Scalar.PLAIN || node.source === undefined || !node.range) return;
        const source = node.source;
        const where = at(node.range[0]);
        if (typeof node.value === 'bigint' && (node.value > MAX_SAFE || node.value < -MAX_SAFE)) bigIntegers++;
        const as11 = readAs11(source);
        // readAs11 が値を返す書き方は、どれも 1.2 では別の値（多くは文字列）になる。
        if (as11 !== null) {
          warn(
            `${where}の ${source} は、${describe(node.value)} として読みました。YAML 1.1 のパーサー（古いツール）では「${as11}」になります。文字列のつもりなら引用符で囲んでください（"${source}"）。`,
          );
        } else if (OCTAL_12.test(source)) {
          warn(`${where}の ${source} は、8 進の数 ${String(node.value)} として読みました。YAML 1.1 のパーサーでは文字列 "${source}" になります。`);
        }
        if (typeof node.value === 'number') {
          if (TRAILING_ZERO.test(source)) {
            warn(`${where}の ${source} は、${describe(node.value)} として読みました（小数の末尾の 0 は残りません）。バージョン番号などの文字列なら引用符で囲んでください（"${source}"）。`);
          } else if (Number.isFinite(node.value) && /^[-+]?[\d.]+(?:[eE][-+]?\d+)?$/.test(source) && digitsOf(source) !== digitsOf(String(node.value))) {
            warn(`${where}の ${source} は、桁が多いため ${String(node.value)} に丸まりました。正確な値が要るなら引用符で囲んで文字列にしてください。`);
          }
        }
      },
    });
  }

  const values: unknown[] = [];
  for (const doc of list) {
    if (doc.contents === null) continue;
    try {
      values.push(doc.toJS({ maxAliasCount: 100 }));
    } catch (error) {
      if (!(error instanceof ReferenceError)) throw error;
      const alias = /Unresolved alias.*: (.+)$/.exec(error.message)?.[1];
      if (alias !== undefined) {
        let where = '';
        visit(doc, {
          Alias(_key, node) {
            if (where === '' && node.source === alias) where = `${at(node.range?.[0] ?? 0)}の`;
          },
        });
        return { ok: false, message: `${where}エイリアス *${alias} に対応するアンカー（&${alias}）が、それより前にありません。アンカーの名前と位置を確かめてください。` };
      }
      return { ok: false, message: 'エイリアス（*名前）を展開すると大きくなりすぎるため、変換をやめました。エイリアスの入れ子を減らしてください。' };
    }
  }

  let nonFinite = 0;
  const unit = indent === 'min' ? null : indent === '4' ? '    ' : '  ';
  const output =
    values.length === 0 ? '' : printJson(values.length === 1 ? values[0] : values, unit, () => nonFinite++);

  if (hiddenWarnings > 0) warnings.push(`気をつける所は、ほかに ${hiddenWarnings} か所あります。`);
  if (nonFinite > 0) warnings.push(`.inf や .nan は JSON で書けないため、${nonFinite} か所を null にしました。`);
  if (unresolvedTags.size > 0) {
    warnings.push(`タグ ${[...unresolvedTags].join('、')} は JSON で表せないため、タグを外して値だけを出しました（CloudFormation の !Ref などは、読み込むツールでは別の意味になります）。`);
  }
  if (values.length === 0) notes.push('値がありません（空か、コメントだけです）。');
  if (values.length > 1) notes.push(`ドキュメントが ${values.length} 個（--- で区切られています）あったので、順に並べた JSON の配列にしました。`);
  if (comments) notes.push('コメント（# から行末まで）は、JSON には入らないので消えました。');
  if (aliases > 0) notes.push(`アンカー（&名前）とエイリアス（*名前）を展開しました（${aliases} か所）。JSON では同じ中身を繰り返して書きます。<< で合わせた値も展開しています。`);
  if (bigIntegers > 0) {
    notes.push(`2^53 を超える整数が ${bigIntegers} 個あります。表記はそのまま残しましたが、JavaScript の JSON.parse で読むと値が変わります。ID などは文字列にすることを勧めます。`);
  }
  notes.push('YAML 1.2 として読みました。no・on・010・1:30・2024-04-01 は、1.1 のツールでは別の値になるので、該当する所を知らせます。');
  return { ok: true, output, warnings, notes };
}

// ---- JSON → YAML ----

/** 1.1 のパーサーで文字列でなくなる文字列か。1.2 で文字列でなくなるものは、ライブラリが自分で引用符を付ける。 */
function ambiguousFor11(text: string): boolean {
  return readAs11(text) !== null || /^(?:~|null|Null|NULL|true|True|TRUE|false|False|FALSE)$/.test(text) || /^<<$/.test(text);
}

function jsonToYaml(text: string, indent: string): TextResult {
  let plain: unknown;
  try {
    plain = JSON.parse(text);
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    const pos = jsonErrorPosition(text, error.message);
    const looksYaml = !/^\s*[[{"]/.test(text);
    const where = pos ? `${pos.line} 行 ${pos.column} 列目で ` : '';
    return {
      ok: false,
      message: `${where}JSON として読めなくなりました。${
        looksYaml
          ? 'YAML を JSON にするときは、「向き」で「YAML を JSON に」を選んでください。'
          : 'カンマ、引用符、かっこの対応を確かめてください。詳しい原因は「JSON の整形と検査」で調べられます。'
      }${pos ? ` 該当の行: ${shortLine(lineTextAt(text, pos.line))}` : ''}`,
    };
  }

  // JSON.parse は 2^53 を超える整数を丸める。JSON は YAML 1.2 の一部なので、yaml で読み直して整数を BigInt で受け取る。
  const reread = parseDocument(text, { version: '1.2', intAsBigInt: true, uniqueKeys: false });
  const notes: string[] = [];
  let value = plain;
  if (reread.errors.length === 0) value = reread.toJS();
  else notes.push('2^53 を超える整数は、丸まっていることがあります（読み直しに失敗したため）。');

  const doc = new Document(value, { version: '1.2' });
  let quoted = 0;
  visit(doc, {
    Scalar(_key, node) {
      if (typeof node.value === 'string' && ambiguousFor11(node.value)) {
        node.type = Scalar.QUOTE_DOUBLE;
        quoted++;
      }
    },
  });
  const output = doc.toString({ indent: indent === '4' ? 4 : 2, lineWidth: 0 }).replace(/\n$/, '');
  if (quoted > 0) {
    notes.push(`"no"・"on"・"010"・"1:30" のように、引用符を外すと別の値になる文字列 ${quoted} 個に引用符を付けました（古い YAML 1.1 のツールで読んでも文字列のままになります）。`);
  }
  let hasBig = false;
  visit(doc, {
    Scalar(_key, node) {
      if (typeof node.value === 'bigint' && (node.value > MAX_SAFE || node.value < -MAX_SAFE)) hasBig = true;
    },
  });
  if (hasBig) notes.push('2^53 を超える整数は、表記を変えずにそのまま出しました。');
  return { ok: true, output, notes };
}

function run(input: string, options: OptionValues): TextResult {
  const text = input.replace(/^﻿/, '');
  if (text.trim() === '') return { ok: true, output: '' };
  const direction = optString(options, 'direction') as Direction;
  return direction === 'json-to-yaml' ? jsonToYaml(text, optString(options, 'yamlIndent')) : yamlToJson(text, optString(options, 'jsonIndent'));
}

export const tool: TextTool = {
  slug: 'json-yaml',
  name: 'JSON と YAML の変換',
  summary:
    'YAML を JSON に、JSON を YAML にします。no や on が真偽値に、010 が 8 進に、1:30 が 60 進の数になるなど、古いツールで値が変わる YAML の落とし穴を、行と列で知らせます。',
  category: 'dev',
  input: {
    label: 'YAML か JSON',
    placeholder: 'apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: 設定\ndata:\n  FEATURE_FLAG: no\n  VERSION: 1.10\n  PORT_MAP: 22:22',
  },
  options: [
    {
      kind: 'select',
      id: 'direction',
      label: '向き',
      choices: [
        { value: 'yaml-to-json', label: 'YAML を JSON に' },
        { value: 'json-to-yaml', label: 'JSON を YAML に' },
      ],
      default: 'yaml-to-json',
    },
    {
      kind: 'select',
      id: 'jsonIndent',
      label: 'JSON の字下げ',
      choices: [
        { value: '2', label: '空白 2 つ' },
        { value: '4', label: '空白 4 つ' },
        { value: 'min', label: '1 行に詰める' },
      ],
      default: '2',
      showWhen: { id: 'direction', equals: 'yaml-to-json' },
    },
    {
      kind: 'select',
      id: 'yamlIndent',
      label: 'YAML の字下げ',
      choices: [
        { value: '2', label: '空白 2 つ' },
        { value: '4', label: '空白 4 つ' },
      ],
      default: '2',
      showWhen: { id: 'direction', equals: 'json-to-yaml' },
    },
  ],
  output: { label: '変換した結果', fileName: 'converted.txt' },
  run,
  entries: [
    {
      slug: 'yaml-to-json',
      title: 'YAML を JSON に変換（Kubernetes のマニフェスト、docker-compose）',
      summary:
        'マニフェストや docker-compose.yml を JSON にします。ポートの 22:22、no、0755 のように、古いツールで値が変わる書き方を行と列で知らせます。',
      preset: { direction: 'yaml-to-json', jsonIndent: '2' },
    },
    {
      slug: 'json-to-yaml',
      title: 'JSON を YAML に変換（引用符が要る値には引用符を付ける）',
      summary: '"no" や "010" のように、引用符を外すと別の値になる文字列には引用符を付けます。日本語はそのまま出します。',
      preset: { direction: 'json-to-yaml', yamlIndent: '2' },
    },
    {
      slug: 'yaml-to-json-one-line',
      title: 'YAML を 1 行の JSON にする（kubectl patch や環境変数に）',
      summary: 'YAML を改行の無い JSON にします。kubectl patch -p や、環境変数に JSON を入れるときに使います。',
      preset: { direction: 'yaml-to-json', jsonIndent: 'min' },
    },
  ],
};
