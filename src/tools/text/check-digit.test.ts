import { describe, expect, it } from 'vitest';
import { defaultOptions, type OptionValues } from '../types';
import { tool } from './check-digit';

function calc(input: string, overrides: OptionValues = {}) {
  const result = tool.run(input, { ...defaultOptions(tool.options), ...overrides });
  if (!result.ok) throw new Error(result.message);
  const [header, ...rows] = result.output.split('\n');
  return { header, rows: rows.map((r) => r.split('\t')), warnings: result.warnings ?? [], notes: result.notes ?? [] };
}

describe('法人番号', () => {
  it('正しい番号と、検査数字の合わない番号を見分ける', () => {
    const { header, rows, warnings } = calc('7000012050002\n1000012050002');
    expect(header).toBe('番号\t結果\t正しい検査数字');
    expect(rows).toEqual([
      ['7000012050002', '正しい', '7'],
      ['1000012050002', '誤り', '7'],
    ]);
    expect(warnings[0]).toBe('2 件のうち 1 件は、検査数字が合いません。');
  });

  it('12 桁に検査数字を先頭に付ける', () => {
    const { header, rows, notes } = calc('000012050002', { mode: 'append' });
    expect(header).toBe('元の番号\t検査数字\t検査数字を付けた番号');
    expect(rows[0]).toEqual(['000012050002', '7', '7000012050002']);
    expect(notes.at(-1)).toContain('実在するとは限りません');
  });

  it('余りが 0 のときの検査数字は 9', () => {
    expect(calc('000000000000', { mode: 'append' }).rows[0]?.[2]).toBe('9000000000000');
  });

  it('インボイスの登録番号の先頭の T（全角・小文字も）を読み飛ばし、そのことを知らせる', () => {
    const { rows, notes } = calc('T7000012050002\nＴ7000012050002\nt7000012050002\nｔ７０００-０１２０-５０００２');
    expect(rows.map((r) => r[1])).toEqual(['正しい', '正しい', '正しい', '正しい']);
    expect(notes[0]).toBe('4 件すべて、検査数字が正しい番号です。');
    expect(notes[1]).toBe('1 行目: 先頭の T（インボイスの登録番号の印）を読み飛ばしました。');
    expect(notes).toHaveLength(5);
  });

  it('T を読み飛ばすのは法人番号だけ', () => {
    expect(calc('T4006381333931', { method: 'jan' }).warnings[0]).toContain('数字でない文字');
  });

  it.each(['‐', '‑', '‒', '–', '—', '―', '−', '－', 'ｰ', 'ー', '　'])('区切り「%s」を読み飛ばす', (sep) => {
    expect(calc(['７０００', '０１２０', '５０００２'].join(sep)).rows[0]?.[1]).toBe('正しい');
  });

  it('ハイフン、空白、全角の数字を読む', () => {
    expect(calc('7-0000-1205-0002\n７０００ ０１２０ ５０００２').rows.map((r) => r[1])).toEqual(['正しい', '正しい']);
  });
});

describe('マイナンバー', () => {
  const opts = { method: 'mynumber' };

  it('最後の検査数字を確かめる', () => {
    const { rows, warnings } = calc('123456789018\n123456789010', opts);
    expect(rows).toEqual([
      ['123456789018', '正しい', '8'],
      ['123456789010', '誤り', '8'],
    ]);
    expect(warnings[0]).toContain('1 件は');
  });

  it('余りが 0 か 1 なら検査数字は 0', () => {
    expect(calc('00000000000', { ...opts, mode: 'append' }).rows[0]?.[2]).toBe('000000000000');
    // 右から 1 桁目に 2 を掛けるので、1 桁目が 6 なら合計 12、余り 1。
    expect(calc('00000000006', { ...opts, mode: 'append' }).rows[0]?.[1]).toBe('0');
  });
});

describe('JAN・EAN（モジュラス 10 ウェイト 3・1）', () => {
  const opts = { method: 'jan' };

  it('13 桁と 8 桁を確かめる', () => {
    expect(calc('4006381333931\n96385074\n4006381333932', opts).rows.map((r) => r[1])).toEqual(['正しい', '正しい', '誤り']);
  });

  it('チェックデジットを付ける', () => {
    expect(calc('400638133393\n9638507', { ...opts, mode: 'append' }).rows.map((r) => r[2])).toEqual(['4006381333931', '96385074']);
  });

  it('対応しない桁数は知らせる', () => {
    const { rows, warnings } = calc('12345', opts);
    expect(rows[0]).toEqual(['12345', '（確かめられません）']);
    expect(warnings[0]).toBe('1 行目: 5 桁です。JAN・EAN・UPC・ITF（モジュラス 10 ウェイト 3・1）は 8・12・13・14 桁です。');
  });
});

describe('Luhn', () => {
  const opts = { method: 'luhn' };

  it('桁数を問わず確かめる', () => {
    expect(calc('79927398713\n4111111111111111\n4111111111111112', opts).rows.map((r) => r[1])).toEqual(['正しい', '正しい', '誤り']);
  });

  it('検査数字を付ける', () => {
    expect(calc('7992739871', { ...opts, mode: 'append' }).rows[0]).toEqual(['7992739871', '3', '79927398713']);
  });
});

describe('どの方式でも', () => {
  it.each(['corporate', 'mynumber', 'jan', 'luhn'])('%s: 付けた検査数字は、確かめると正しい', (method) => {
    const bases = { corporate: '123456789012', mynumber: '98765432109', jan: '490123456789', luhn: '1234567890' };
    const base = bases[method as keyof typeof bases];
    const full = calc(base, { method, mode: 'append' }).rows[0]?.[2] ?? '';
    expect(calc(full, { method }).rows[0]?.[1]).toBe('正しい');
  });

  it('数字でない文字と、桁の違う番号を知らせる', () => {
    const { rows, warnings } = calc('70000120500O2\n700001205000');
    expect(rows.map((r) => r[1])).toEqual(['（確かめられません）', '（確かめられません）']);
    expect(warnings[0]).toContain('数字でない文字');
    expect(warnings[1]).toContain('12 桁です。法人番号（13 桁）は 13 桁です。');
  });

  it('空の入力は空のまま返す', () => {
    expect(tool.run('', defaultOptions(tool.options))).toEqual({ ok: true, output: '', warnings: [], notes: [] });
  });
});
