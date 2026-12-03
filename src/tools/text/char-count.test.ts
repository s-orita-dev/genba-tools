import { describe, expect, it } from 'vitest';
import { defaultOptions, type OptionValues, type TextResult } from '../types';
import { tool } from './char-count';

function countFull(input: string, overrides: OptionValues = {}): Extract<TextResult, { ok: true }> {
  const result = tool.run(input, { ...defaultOptions(tool.options), ...overrides });
  if (!result.ok) throw new Error(result.message);
  return result;
}

/** 合計の表を、項目の名前の先頭（「（」の前）で引けるようにする。 */
function count(input: string, overrides: OptionValues = {}): Record<string, number> {
  const lines = countFull(input, overrides).output.split('\n\n')[0]?.split('\n').slice(1) ?? [];
  return Object.fromEntries(
    lines.map((line) => {
      const [label = '', value = ''] = line.split('\t');
      return [label.replace(/（(改行を除く|空白と改行を除く)）/, (_m, p: string) => `:${p}`).replace(/（.*）$/, ''), Number(value)];
    }),
  );
}

describe('文字数', () => {
  it('見た目の 1 文字で数え、空白と改行を除いた数も出す', () => {
    const c = count('あい う\nabc　d');
    expect(c['文字数:改行を除く']).toBe(9);
    expect(c['文字数:空白と改行を除く']).toBe(7);
    expect(c['行数']).toBe(2);
  });

  it('濁点を分けて書いた字、サロゲートペア、家族の絵文字は 1 文字。コードポイント数と UTF-16 の長さは別に出す', () => {
    const c = count('か\u3099𠮷👨\u200D👩\u200D👧');
    expect(c['文字数:改行を除く']).toBe(3);
    expect(c['コードポイント数:改行を除く']).toBe(8);
    expect(c['UTF-16 の長さ:改行を除く']).toBe(12);
  });
});

describe('バイト数', () => {
  it('UTF-8 と Shift_JIS のバイト数を、改行を LF の 1 バイトとして数える', () => {
    const c = count('aあ\n𠮷');
    expect(c['UTF-8 のバイト数']).toBe(1 + 3 + 1 + 4);
    expect(c['Shift_JIS のバイト数']).toBe(1 + 2 + 1 + 1);
  });

  it('CRLF を選ぶと改行を 2 バイト、数えないを選ぶと 0 バイトにする', () => {
    expect(count('a\nb\n', { newline: 'crlf' })['UTF-8 のバイト数']).toBe(6);
    expect(count('a\nb\n', { newline: 'none' })['UTF-8 のバイト数']).toBe(2);
  });

  it('入力が CRLF でも、改行の数え方の設定に従う', () => {
    const c = count('a\r\nb', { newline: 'lf' });
    expect(c['UTF-8 のバイト数']).toBe(3);
    expect(c['文字数:改行を除く']).toBe(2);
  });

  it('Shift_JIS で表せない文字があるときは、数え方を知らせる', () => {
    expect(countFull('😀').warnings?.join('\n')).toContain('「?」の 1 バイト');
    expect(countFull('あ').notes).toHaveLength(1);
  });
});

describe('行ごとの数', () => {
  it('行ごとの文字数とバイト数を表にする', () => {
    const output = countFull('aあ\n\n漢 字', { perLine: true }).output;
    expect(output.split('\n\n')[1]?.split('\n')).toEqual([
      '行\t文字数\t空白を除く文字数\tUTF-8 のバイト数\tShift_JIS のバイト数',
      '1\t2\t2\t4\t3',
      '2\t0\t0\t0\t0',
      '3\t3\t2\t7\t5',
    ]);
  });
});

describe('境界', () => {
  it('空の入力はすべて 0', () => {
    expect(Object.values(count(''))).toEqual([0, 0, 0, 0, 0, 0, 0]);
  });

  it('最後の改行の後ろは行に数えない', () => {
    expect(count('a\nb\n')['行数']).toBe(2);
  });

  it('改行の種類が選ばれていないときは、選ぶように知らせる', () => {
    expect(tool.run('a', { newline: 'x', perLine: false }).ok).toBe(false);
  });

  it('10 万行でも固まらない', () => {
    const input = Array.from({ length: 100_000 }, (_, i) => (i % 2 ? `line ${i}` : `${i}行目　データ`)).join('\n');
    const started = performance.now();
    const c = count(input);
    countFull(input, { perLine: true });
    expect(performance.now() - started).toBeLessThan(15_000);
    expect(c['行数']).toBe(100_000);
  });
});
