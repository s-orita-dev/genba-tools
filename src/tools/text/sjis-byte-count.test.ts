import { describe, expect, it } from 'vitest';
import { defaultOptions, type OptionValues, type TextResult } from '../types';
import { sjisByteLength, sjisOf, tool } from './sjis-byte-count';

function count(input: string, overrides: OptionValues = {}): Extract<TextResult, { ok: true }> {
  const result = tool.run(input, { ...defaultOptions(tool.options), ...overrides });
  if (!result.ok) throw new Error(result.message);
  return result;
}

const rows = (output: string) => output.split('\n').slice(1).map((row) => row.split('\t'));

describe('バイト数', () => {
  it('全角は 2 バイト、半角の英数字と半角カタカナは 1 バイトで数える', () => {
    expect(sjisByteLength('aｱあ漢')).toBe(6);
  });

  it('NEC と IBM の拡張文字も 2 バイトで数える', () => {
    expect(sjisByteLength('①Ⅰ㈱髙﨑')).toBe(10);
  });

  it('行ごとのバイト数と内容を、表の形で出す', () => {
    const { output } = count('abc\nあいう');
    expect(output.split('\n')[0]).toBe('行\tバイト数\t上限との差\t内容');
    expect(rows(output)).toEqual([
      ['1', '3', '', 'abc'],
      ['2', '6', '', 'あいう'],
    ]);
  });

  it('合計は、改行を除いた数と、貼り付けたとおりの改行を含めた数の両方を出す', () => {
    expect(count('ab\r\nあ\r\n').notes?.[0]).toBe('2 行、合計 4 バイトです（改行を含めると 8 バイト）。');
    expect(count('ab\nあ').notes?.[0]).toBe('2 行、合計 4 バイトです（改行を含めると 5 バイト）。');
  });

  it('CRLF の行も、CR を内容に含めずに数える', () => {
    expect(rows(count('ab\r\ncd').output).map((r) => r[1])).toEqual(['2', '2']);
  });

  it('空の行は 0 バイトの行として残す', () => {
    expect(rows(count('a\n\nb').output).map((r) => r[1])).toEqual(['1', '0', '1']);
  });
});

describe('上限', () => {
  it('上限を超えた行を知らせ、差を出す', () => {
    const result = count('12345\nあいう\nabc', { limit: 5 });
    expect(rows(result.output).map((r) => r[2])).toEqual(['0', '1', '-2']);
    expect(result.warnings).toContain('上限の 5 バイトを超えた行が 1 行あります（2 行目）。');
  });

  it('超えた行だけを出せる', () => {
    expect(rows(count('12345\nあいう\nabc', { limit: 5, onlyOver: true }).output)).toEqual([['2', '6', '1', 'あいう']]);
  });

  it('超えた行が無いときは、そう知らせる', () => {
    expect(count('abc', { limit: 5 }).notes).toContain('上限の 5 バイトを超えた行はありません。');
  });

  it('上限が 0 のまま超えた行だけを求めると、上限を入れるように知らせる', () => {
    const result = tool.run('abc', { limit: 0, onlyOver: true });
    expect(result).toEqual({ ok: false, message: expect.stringContaining('上限のバイト数を入れてください') });
  });
});

describe('Shift_JIS で表せない文字', () => {
  it('表せない文字は、文字と行を知らせ、「?」の 1 バイトで数える', () => {
    const result = count('a😀\n鷗外');
    expect(rows(result.output).map((r) => r[1])).toEqual(['2', '3']);
    const note = result.warnings?.find((n) => n.includes('表せない'));
    expect(note).toContain('😀（U+1F600、1 行目）');
    expect(note).toContain('鷗（U+9DD7、2 行目）');
  });

  it('波ダッシュのように、別の文字に置き換わるものを知らせる', () => {
    expect(count('10〜20').warnings?.join('\n')).toContain('〜（U+301C）→ ～（U+FF5E）');
  });

  it('表せる文字だけなら、注意を出さない', () => {
    expect(count('あいう①').notes).toHaveLength(1);
  });

  it('サロゲートペアは 1 文字として扱う', () => {
    expect(sjisOf('😀').status).toBe('missing');
    expect(sjisByteLength('😀')).toBe(1);
  });
});

describe('境界', () => {
  it('空の入力は、見出しの行だけを返す', () => {
    const result = count('');
    expect(result.output).toBe('行\tバイト数\t上限との差\t内容');
    expect(result.notes?.[0]).toBe('0 行、合計 0 バイトです（改行を含めると 0 バイト）。');
  });

  it('10 万行でも固まらない', () => {
    const input = Array.from({ length: 100_000 }, (_, i) => `${i}行目のデータ①`).join('\n');
    const started = performance.now();
    const result = count(input, { limit: 20 });
    expect(performance.now() - started).toBeLessThan(3000);
    expect(result.notes?.[0]).toMatch(/^100000 行/);
  });
});
