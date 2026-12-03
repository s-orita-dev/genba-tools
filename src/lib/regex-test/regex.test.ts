import { describe, expect, it } from 'vitest';
import { compile, explainError, findMatches, portabilityNotes, runRequest, SAMPLES, sampleText, segments } from './regex';

function matchesOf(source: string, flags: string, text: string) {
  const compiled = compile(source, flags);
  if (!compiled.ok) throw new Error(compiled.message);
  return findMatches(compiled.regex, text, 1000).matches;
}

describe('findMatches', () => {
  it('一致の位置、行と桁、番号付きと名前付きのグループを返す', () => {
    const text = 'id=001\n名前=山田 id=0042';
    const matches = matchesOf('id=(?<num>\\d+)', 'g', text);
    expect(matches.map((m) => [m.no, m.index, m.line, m.column, m.text, m.groups, m.named])).toEqual([
      [1, 0, 1, 1, 'id=001', ['001'], { num: '001' }],
      [2, 13, 2, 7, 'id=0042', ['0042'], { num: '0042' }],
    ]);
  });

  it('g が無ければ、JavaScript と同じく最初の 1 つだけ', () => {
    expect(matchesOf('a', '', 'aaa')).toHaveLength(1);
    expect(matchesOf('a', 'g', 'aaa')).toHaveLength(3);
  });

  it('長さ 0 の一致でも止まらずに進み、一致しなかったグループは undefined', () => {
    expect(matchesOf('x*', 'g', 'ab').map((m) => m.index)).toEqual([0, 1, 2]);
    expect(matchesOf('(a)|(b)', 'g', 'b')[0].groups).toEqual([undefined, 'b']);
  });

  it('上限で打ち切ったことを返す', () => {
    const compiled = compile('.', 'gs');
    if (!compiled.ok) throw new Error();
    const result = findMatches(compiled.regex, 'x'.repeat(50), 10);
    expect(result).toMatchObject({ truncated: true });
    expect(result.matches).toHaveLength(10);
  });

  it('桁はサロゲートペアの文字も 1 文字と数える', () => {
    expect(matchesOf('X', 'g', '𠮷野家X')[0]).toMatchObject({ index: 4, column: 4 });
  });
});

describe('segments', () => {
  it('一致とそれ以外に分け、一致には番号を付ける', () => {
    const text = 'a1b22c';
    expect(segments(text, matchesOf('\\d+', 'g', text))).toEqual([
      { text: 'a', match: null },
      { text: '1', match: 1 },
      { text: 'b', match: null },
      { text: '22', match: 2 },
      { text: 'c', match: null },
    ]);
  });
});

describe('誤ったパターン', () => {
  it('エンジンの文ではなく、日本語で何が誤りかを返す', () => {
    const cases: [string, string, string][] = [
      ['(abc', '', '「(」に対応する「)」がありません'],
      ['abc)', '', '「)」に対応する「(」がありません'],
      ['[abc', '', '「[」に対応する「]」がありません'],
      ['*abc', '', 'くり返す文字がありません'],
      ['[z-a]', '', '範囲の指定の順番が逆です'],
      ['(?<a>x)(?<a>y)', '', '同じ名前のグループが 2 つあります'],
      ['\\p{Foo}', 'u', '「\\p{…}」の名前が正しくありません'],
      ['abc', 'gg', 'フラグが正しくありません'],
    ];
    for (const [source, flags, expected] of cases) {
      const result = compile(source, flags);
      expect(result.ok, source).toBe(false);
      if (!result.ok) {
        expect(result.message, source).toContain(expected);
        expect(result.message, source).not.toMatch(/Invalid regular expression/);
      }
    }
  });

  it('分からないエラーでも日本語の文を返す', () => {
    expect(explainError(new SyntaxError('something new'))).toContain('正規表現として読めませんでした');
  });

  it('空のパターンは、入れるように知らせる', () => {
    expect(compile('', 'g')).toMatchObject({ ok: false, message: 'パターンを入れてください。' });
  });
});

describe('ほかの言語との違い', () => {
  it('所有的量指定子、アトミックグループ、(?i)、\\A、u の無い \\p{…} を知らせる', () => {
    expect(portabilityNotes('a++b', '')[0]).toContain('所有的量指定子');
    expect(portabilityNotes('(?>ab)', '')[0]).toContain('アトミックグループ');
    expect(portabilityNotes('(?i)abc', '')[0]).toContain('先頭のフラグ');
    expect(portabilityNotes('\\Aabc', '')[0]).toContain('ただの英字');
    expect(portabilityNotes('\\p{Katakana}', 'g')[0]).toContain('u フラグ');
    expect(portabilityNotes('\\p{Script=Katakana}', 'gu')).toEqual([]);
    expect(portabilityNotes('a+\\+', '')).toEqual([]);
  });
});

describe('見本のパターン', () => {
  it.each(SAMPLES.map((s) => [s.label, s] as const))('%s: 通る例は一致し、通らない例は一致しない', (_label, sample) => {
    const compiled = compile(sample.pattern, sample.flags);
    expect(compiled.ok).toBe(true);
    if (!compiled.ok) return;
    for (const text of sample.pass) expect(new RegExp(compiled.regex.source, '').test(text), text).toBe(true);
    for (const text of sample.fail) expect(new RegExp(compiled.regex.source, '').test(text), text).toBe(false);
    // 見本の文章（1 行に 1 例）では、通る例の行だけが一致する。
    const matches = findMatches(compiled.regex, sampleText(sample), 100).matches;
    expect(matches.map((m) => m.text)).toEqual([...sample.pass]);
  });
});

describe('runRequest', () => {
  it('一致と置き換えの結果を返す（$1 と $<名前> を使える）', () => {
    const response = runRequest({ id: 7, source: '(?<y>\\d{4})/(\\d{2})', flags: 'g', text: '2024/04 と 2025/12', replacement: '$2月($<y>年)', limit: 100 });
    expect(response).toMatchObject({ id: 7, ok: true, replaced: '04月(2024年) と 12月(2025年)' });
    if (response.ok) expect(response.matches).toHaveLength(2);
  });

  it('誤ったパターンは ok: false と日本語の文を返す', () => {
    expect(runRequest({ id: 1, source: '(', flags: '', text: 'a', replacement: null, limit: 10 })).toMatchObject({ id: 1, ok: false });
  });
});
