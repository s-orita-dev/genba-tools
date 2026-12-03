import { describe, expect, it } from 'vitest';
import { defaultOptions, type OptionValues, type TextResult } from '../types';
import { tool } from './char-inspector';

function inspect(input: string, overrides: OptionValues = {}): Extract<TextResult, { ok: true }> {
  const result = tool.run(input, { ...defaultOptions(tool.options), ...overrides });
  if (!result.ok) throw new Error(result.message);
  return result;
}

const HEADER = ['行', '列', '文字', 'コードポイント', 'UTF-8', 'UTF-16', 'Shift_JIS', '種類', '名前'];

/** 表の行を、見出しの名前で引けるようにして返す。 */
function rows(input: string, overrides: OptionValues = {}): Record<string, string>[] {
  const [header, ...body] = inspect(input, overrides).output.split('\n');
  expect(header?.split('\t')).toEqual(HEADER);
  return body.map((row) => Object.fromEntries(row.split('\t').map((cell, i) => [HEADER[i], cell])));
}

describe('見えない文字を探す', () => {
  it('ゼロ幅スペースと BOM と全角スペースを、行と列と名前つきで出す', () => {
    expect(rows('\uFEFFid\nuser\u200Bname　x').map((r) => [r['行'], r['列'], r['コードポイント'], r['種類'], r['名前']])).toEqual([
      ['1', '1', 'U+FEFF', '見えない書式文字', 'BOM（ゼロ幅ノーブレークスペース）'],
      ['2', '5', 'U+200B', '見えない書式文字', 'ゼロ幅スペース'],
      ['2', '10', 'U+3000', '全角空白', '全角スペース'],
    ]);
  });

  it('見えない文字は「文字」の欄を空にする', () => {
    expect(rows('a\u200Bb')[0]?.['文字']).toBe('');
  });

  it('制御文字、方向の上書き、ノーブレークスペースを見つける。タブは見えない文字に含めない', () => {
    expect(rows('a\u0007b\u202Ec\u00A0d\te').map((r) => r['名前'] || r['種類'])).toEqual([
      '制御文字',
      '右から左への上書き',
      'ノーブレークスペース',
    ]);
  });

  it('結合文字は、点線の丸に付けて見せる', () => {
    const [row] = rows('か\u3099');
    expect(row?.['文字']).toBe('◌\u3099');
    expect(row?.['種類']).toBe('結合文字');
    expect(row?.['名前']).toBe('結合用の濁点');
  });

  it('壊れたサロゲートを見つける', () => {
    expect(rows('a\uD800b').map((r) => [r['種類'], r['UTF-8'], r['UTF-16'], r['Shift_JIS']])).toEqual([
      ['壊れたサロゲート', '不正', 'D800', 'なし'],
    ]);
  });

  it('見つけた数を名前ごとに知らせる', () => {
    expect(inspect('\u200B\u200B　').notes?.[0]).toBe('見えない文字や紛らわしい空白が 3 個あります: ゼロ幅スペース 2、全角スペース 1');
  });

  it('見つからないときは、調べた文字数とともに知らせる', () => {
    const result = inspect('ふつうの文 abc');
    expect(result.output).toBe('見つかりませんでした。');
    expect(result.notes?.[0]).toContain('9 文字を調べました');
  });
});

describe('空白の類だけ', () => {
  it('全角スペースとタブとノーブレークスペースを出し、半角スペースは出さない', () => {
    expect(rows('a b　c\td\u00A0e', { target: 'space' }).map((r) => r['名前'])).toEqual(['全角スペース', 'タブ', 'ノーブレークスペース']);
  });
});

describe('すべての文字', () => {
  const all = { target: 'all' };

  it('バイト列を UTF-8・UTF-16・Shift_JIS で出す', () => {
    expect(rows('Aあ', all).map((r) => [r['文字'], r['UTF-8'], r['UTF-16'], r['Shift_JIS'], r['種類']])).toEqual([
      ['A', '41', '0041', '41', '半角英数記号'],
      ['あ', 'E3 81 82', '3042', '82 A0', ''],
    ]);
  });

  it('サロゲートペアは 1 文字として、4 バイトと 2 つの符号単位で出す', () => {
    expect(rows('𠮷', all).map((r) => [r['列'], r['コードポイント'], r['UTF-8'], r['UTF-16'], r['Shift_JIS'], r['種類']])).toEqual([
      ['1', 'U+20BB7', 'F0 A0 AE B7', 'D842 DFB7', 'なし', 'サロゲートペア'],
    ]);
  });

  it('Shift_JIS で別の文字になる字は、そう書く', () => {
    expect(rows('〜', all)[0]?.['Shift_JIS']).toBe('81 60（読み戻すと ～）');
  });

  it('半角カタカナと全角英数を種類で分ける', () => {
    expect(rows('ｱＡ', all).map((r) => r['種類'])).toEqual(['半角カタカナ', '全角英数記号']);
  });

  it('CRLF の改行は表に出さず、行を数える', () => {
    expect(rows('a\r\nb', all).map((r) => [r['行'], r['列'], r['文字']])).toEqual([
      ['1', '1', 'a'],
      ['2', '1', 'b'],
    ]);
  });
});

describe('境界', () => {
  it('空の入力では、見つからなかったと知らせる', () => {
    expect(inspect('').output).toBe('見つかりませんでした。');
  });

  it('10 万行でも固まらず、表は先頭の 1 万文字までにする', () => {
    const input = Array.from({ length: 100_000 }, (_, i) => `行${i}\u200Bです　`).join('\n');
    const started = performance.now();
    const result = inspect(input);
    inspect(input, { target: 'all' });
    expect(performance.now() - started).toBeLessThan(15_000);
    expect(result.output.split('\n')).toHaveLength(10001);
    expect(result.warnings).toContain('200000 文字のうち、先頭の 10000 文字だけを表にしています。');
  });
});
