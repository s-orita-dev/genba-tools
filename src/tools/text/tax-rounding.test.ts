import { describe, expect, it } from 'vitest';
import { defaultOptions, type OptionValues } from '../types';
import { tool } from './tax-rounding';

function calc(input: string, overrides: OptionValues = {}) {
  const result = tool.run(input, { ...defaultOptions(tool.options), ...overrides });
  if (!result.ok) throw new Error(result.message);
  const [header, ...rows] = result.output.split('\n');
  return { header, rows: rows.map((r) => r.split('\t')), warnings: result.warnings ?? [], notes: result.notes ?? [] };
}

/** 1 行目の明細の [税抜, 消費税, 税込]。 */
const first = (input: string, overrides: OptionValues = {}) => calc(input, overrides).rows[0]?.slice(2);

describe('税抜から税込', () => {
  it('10% の消費税を足す', () => {
    const { header, rows } = calc('1000');
    expect(header).toBe('明細\t税率\t税抜\t消費税\t税込');
    expect(rows[0]).toEqual(['1000', '10%', '1,000', '100', '1,100']);
  });

  it('浮動小数で誤差の出る金額でも、正しく計算する', () => {
    // 1980 × 1.1 は浮動小数では 2178.0000000000005 になる。
    expect(first('1980')).toEqual(['1,980', '198', '2,178']);
  });

  it('端数を切り捨て・切り上げ・四捨五入で丸める', () => {
    expect(first('198', { rate: '8', rounding: 'floor' })).toEqual(['198', '15', '213']);
    expect(first('198', { rate: '8', rounding: 'ceil' })).toEqual(['198', '16', '214']);
    expect(first('198', { rate: '8', rounding: 'round' })).toEqual(['198', '16', '214']);
    expect(first('105', { rounding: 'round' })).toEqual(['105', '11', '116']);
    expect(first('104', { rounding: 'round' })).toEqual(['104', '10', '114']);
  });

  it('0 円と 1 円', () => {
    expect(first('0')).toEqual(['0', '0', '0']);
    expect(first('1')).toEqual(['1', '0', '1']);
    expect(first('1', { rounding: 'ceil' })).toEqual(['1', '1', '2']);
  });

  it('とても大きい金額でも桁を落とさない', () => {
    expect(first('123456789012345678901')).toEqual(['123,456,789,012,345,678,901', '12,345,678,901,234,567,890', '135,802,467,913,580,246,791']);
  });

  it('マイナスの金額（値引き）は絶対値で丸め、そのことを知らせる', () => {
    const { rows, notes } = calc('値引き -105', { rounding: 'floor' });
    expect(rows[0]?.slice(2)).toEqual(['-105', '-10', '-115']);
    expect(notes).toContain('マイナスの金額（値引きや返品）は、絶対値で丸めています。');
    expect(first('-105', { rounding: 'round' })).toEqual(['-105', '-11', '-116']);
  });
});

describe('税込から税抜', () => {
  it('税込から消費税を割り戻し、税抜は税込から引いて出す', () => {
    expect(first('1100', { direction: 'extract' })).toEqual(['1,000', '100', '1,100']);
    expect(first('1000', { direction: 'extract' })).toEqual(['910', '90', '1,000']);
    expect(first('1000', { direction: 'extract', rounding: 'round' })).toEqual(['909', '91', '1,000']);
  });

  it('8% の税込から割り戻す', () => {
    expect(first('540', { direction: 'extract', rate: '8' })).toEqual(['500', '40', '540']);
  });
});

describe('行の書き方', () => {
  it('円記号、円、3 桁区切り、全角の数字、品名を読む', () => {
    const { rows } = calc('¥1,000\n￥１，０００\n1000円\n\\1000\nお弁当 1000');
    expect(rows.slice(0, 5).map((r) => r[4])).toEqual(['1,100', '1,100', '1,100', '1,100', '1,100']);
    expect(rows[4]?.[0]).toBe('お弁当 1000');
  });

  it('行に書いた税率と「※」（軽減税率の印）を使う', () => {
    const { rows } = calc('お弁当 540 8%\n雑誌 1000 10%\nお茶 150※');
    expect(rows.slice(0, 3).map((r) => r[1])).toEqual(['8%', '10%', '8%']);
  });

  it('読めない行、1 円未満、対応していない税率を知らせる', () => {
    const { rows, warnings } = calc('なし\n100.5\n1000 5%');
    expect(rows.every((r) => r[1] === '（読めません）')).toBe(true);
    expect(warnings[0]).toContain('金額を読めません');
    expect(warnings[1]).toContain('1 円未満');
    expect(warnings[2]).toContain('5%');
  });
});

describe('明細ごとの丸めと、税率ごとにまとめた丸め', () => {
  it('差があれば、両方の合計を並べて差を知らせる', () => {
    const { rows, notes } = calc('99\n99\n99');
    expect(rows.slice(3)).toEqual([
      [''],
      ['明細ごとに丸めた合計', '10%', '297', '27', '324'],
      ['税率ごとにまとめて丸めた合計', '10%', '297', '29', '326'],
    ]);
    expect(notes).toContain(
      '明細ごとに丸めると、税率ごとにまとめて丸めた場合より、消費税が 10% の分で 2 円少なくなります。インボイス制度では、税率ごとにまとめて 1 回だけ丸めます。',
    );
  });

  it('税率が混じるときは、税率ごとに合計する', () => {
    const { rows } = calc('お弁当 498 8%\nお茶 148 8%\n雑誌 980', { rounding: 'floor' });
    expect(rows.slice(4)).toEqual([
      ['明細ごとに丸めた合計', '10%', '980', '98', '1,078'],
      ['明細ごとに丸めた合計', '8%', '646', '50', '696'],
      ['税率ごとにまとめて丸めた合計', '10%', '980', '98', '1,078'],
      ['税率ごとにまとめて丸めた合計', '8%', '646', '51', '697'],
    ]);
  });

  it('差が無ければ、同じだと知らせる', () => {
    expect(calc('1000\n2000').notes).toContain('明細ごとに丸めても、税率ごとにまとめて丸めても、消費税の合計は同じです。');
  });

  it('明細が 1 つなら合計は出さない', () => {
    expect(calc('1000').rows).toHaveLength(1);
  });
});

it('空の入力は空のまま返す', () => {
  expect(tool.run('', defaultOptions(tool.options))).toEqual({ ok: true, output: '', warnings: [], notes: [] });
});
