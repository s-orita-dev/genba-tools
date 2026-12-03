import { describe, expect, it } from 'vitest';
import { defaultOptions, type OptionValues, type TextResult } from '../types';
import { tool } from './platform-dependent-chars';

function find(input: string, overrides: OptionValues = {}): Extract<TextResult, { ok: true }> {
  const result = tool.run(input, { ...defaultOptions(tool.options), ...overrides });
  if (!result.ok) throw new Error(result.message);
  return result;
}

/** 一覧の行を [行, 列, 文字, コードポイント, 種類, 候補] で返す。 */
const rows = (input: string, overrides: OptionValues = {}) =>
  find(input, overrides).output.split('\n').slice(1).map((row) => row.split('\t'));
const replace = (input: string, overrides: OptionValues = {}) => find(input, { output: 'replace', ...overrides }).output;

describe('見つける文字', () => {
  it('丸数字・ローマ数字・㈱ を NEC 特殊文字として、行と列と候補を出す', () => {
    expect(rows('手順①\nⅢ章 ㈱テスト')).toEqual([
      ['1', '3', '①', 'U+2460', 'NEC 特殊文字', '(1)'],
      ['2', '1', 'Ⅲ', 'U+2162', 'NEC 特殊文字', 'III'],
      ['2', '4', '㈱', 'U+3231', 'NEC 特殊文字', '(株)'],
    ]);
  });

  it('髙・﨑・小文字のローマ数字を IBM 拡張文字として出す', () => {
    expect(rows('髙橋 山﨑 ⅱ')).toEqual([
      ['1', '1', '髙', 'U+9AD9', 'IBM 拡張文字', '高'],
      ['1', '5', '﨑', 'U+FA11', 'IBM 拡張文字', '崎'],
      ['1', '7', 'ⅱ', 'U+2171', 'IBM 拡張文字', 'ii'],
    ]);
  });

  it('JIS 第 1・第 2 水準にもある記号（≒ ∵ など）は機種依存文字にしない', () => {
    expect(find('≒∵∩').output).toBe('見つかりませんでした。');
  });

  it('Windows にそろえるときは、波ダッシュ〜 を見つけ、全角チルダ～ を候補にする', () => {
    expect(rows('10〜20 と 10～20')).toEqual([['1', '3', '〜', 'U+301C', '環境で取り違えやすい文字', '～']]);
  });

  it('JIS・Mac にそろえるときは、全角チルダ～ とマイナス記号の取り違えを逆に見る', () => {
    expect(rows('10～20 －5', { side: 'jis' }).map((r) => [r[2], r[5]])).toEqual([
      ['～', '〜'],
      ['－', '−'],
    ]);
  });

  // [Windows 側, JIS・Mac 側] のすべての組。
  const PAIRS = [
    ['～', '〜'],
    ['－', '−'],
    ['∥', '‖'],
    ['―', '—'],
    ['￠', '¢'],
    ['￡', '£'],
    ['￢', '¬'],
  ] as const;
  const bothSides = PAIRS.flat().join(' ');

  it.each(PAIRS)('Windows にそろえるときは、%s を指摘せず、%s だけを取り違えとして出す', (win, jis) => {
    const found = rows(`${win} ${jis}`, { side: 'windows' });
    expect(found.map((r) => [r[2], r[4], r[5]])).toEqual([[jis, '環境で取り違えやすい文字', win]]);
  });

  it.each(PAIRS)('JIS・Mac にそろえるときは、%s だけを取り違えとして出し、%s を指摘しない', (win, jis) => {
    const found = rows(`${win} ${jis}`, { side: 'jis' });
    expect(found.map((r) => [r[2], r[4], r[5]])).toEqual([[win, '環境で取り違えやすい文字', jis]]);
  });

  it('取り違えを探さない設定でも、そろえる側の字を Shift_JIS で表せない文字として出さない', () => {
    expect(find(bothSides, { side: 'jis', wave: false }).output).toBe('見つかりませんでした。');
    expect(find(bothSides, { side: 'windows', wave: false }).output).toBe('見つかりませんでした。');
  });

  it('置き換えでは、そろえる側の字にそろえる', () => {
    expect(replace(bothSides, { side: 'jis' })).toBe(PAIRS.map(([, jis]) => `${jis} ${jis}`).join(' '));
    expect(replace(bothSides, { side: 'windows' })).toBe(PAIRS.map(([win]) => `${win} ${win}`).join(' '));
  });

  it('Shift_JIS で表せない文字を出す。サロゲートペアは 1 文字として列を数える', () => {
    expect(rows('😀鷗外𠮷').map((r) => [r[1], r[2], r[3], r[5]])).toEqual([
      ['1', '😀', 'U+1F600', ''],
      ['2', '鷗', 'U+9DD7', ''],
      ['4', '𠮷', 'U+20BB7', '吉'],
    ]);
  });

  it('半角カタカナは、選んだときだけ出す', () => {
    expect(find('ｱｲｳ').output).toBe('見つかりませんでした。');
    expect(rows('ｱ', { hankaku: true })).toEqual([['1', '1', 'ｱ', 'U+FF71', '半角カタカナ', 'ア']]);
  });

  it('選んでいない種類は出さない', () => {
    expect(rows('①髙〜😀', { nec: false, ibm: true, wave: false, missing: false }).map((r) => r[2])).toEqual(['髙']);
  });

  it('見つけた数を種類ごとに知らせ、候補の無いものを知らせる', () => {
    const { notes, warnings } = find('①②😀');
    expect(notes?.[0]).toBe('3 か所見つかりました（NEC 特殊文字 2、Shift_JIS で表せない文字 1）。列は、行の先頭からの文字数です。');
    expect(warnings?.[0]).toContain('候補が無いものが 1 か所');
  });
});

describe('置き換え', () => {
  it('候補のある文字を置き換え、候補の無い文字は残す', () => {
    expect(replace('①㈱髙〜😀')).toBe('(1)(株)高～😀');
  });

  it('置き換えのときは、一覧にしか無い列の説明を出さない', () => {
    expect(find('①', { output: 'replace' }).notes?.[0]).toBe('1 か所見つかりました（NEC 特殊文字 1）。');
  });

  it('円記号 ¥（U+00A5）には、全角の ￥（U+FFE5）を候補に出す', () => {
    expect(rows('¥1,000').map((r) => [r[2], r[3], r[4], r[5]])).toEqual([['¥', 'U+00A5', 'Shift_JIS で表せない文字', '￥']]);
    expect(replace('¥1,000')).toBe('￥1,000');
  });

  it('㍻ や ㌔ のような組文字は、読める言葉に置き換える', () => {
    expect(replace('㍻元年 ㌔')).toBe('平成元年 キロ');
  });

  it('半角カタカナの濁点は、前の字とまとめて 1 文字にする', () => {
    expect(replace('ｶﾞｲﾄﾞ ﾊﾟｽ ｱﾞ', { hankaku: true })).toBe('ガイド パス ア゛');
  });

  it('CRLF の入力も、行を保って置き換える', () => {
    expect(replace('①\r\n②\r\n')).toBe('(1)\n(2)');
  });
});

describe('境界', () => {
  it('種類を 1 つも選んでいないときは、選ぶように知らせる', () => {
    const result = tool.run('①', { ...defaultOptions(tool.options), nec: false, ibm: false, wave: false, missing: false, hankaku: false });
    expect(result).toEqual({ ok: false, message: expect.stringContaining('1 つ以上') });
  });

  it('空の入力では、見つからなかったと知らせる', () => {
    expect(find('').output).toBe('見つかりませんでした。');
  });

  it('結合用の濁点は Shift_JIS に無いので、前の字と別の 1 文字として出す', () => {
    expect(rows('か\u3099①').map((r) => [r[1], r[3], r[5]])).toEqual([
      ['2', 'U+3099', '゛'],
      ['3', 'U+2460', '(1)'],
    ]);
  });

  it('置き換えでは、結合用の濁点を前の字とまとめる', () => {
    expect(replace('か\u3099イト\u3099')).toBe('がイド');
  });

  it('10 万行でも固まらない', () => {
    const input = Array.from({ length: 100_000 }, (_, i) => `${i} 番目 ①髙〜 ふつうの文`).join('\n');
    const started = performance.now();
    const result = find(input);
    find(input, { output: 'replace' });
    expect(performance.now() - started).toBeLessThan(15_000);
    expect(result.warnings).toContain('先頭の 10000 か所だけを表にしています。');
  });
});
