import { describe, expect, it } from 'vitest';
import { defaultOptions, type OptionValues } from '../types';
import { tool } from './date-diff';

function calc(input: string, overrides: OptionValues = {}) {
  const result = tool.run(input, { ...defaultOptions(tool.options), ...overrides });
  if (!result.ok) throw new Error(result.message);
  const [header, ...rows] = result.output.split('\n');
  return { header, rows: rows.map((r) => r.split('\t')), warnings: result.warnings ?? [], notes: result.notes ?? [] };
}

describe('2 つの日付の差', () => {
  it('日数・週・月と日・年月日を出す', () => {
    const { header, rows } = calc('2024/04/01 2024/06/30');
    expect(header).toBe('開始日\t終了日\t日数\t週と日\t月と日\t年と月と日');
    expect(rows[0]).toEqual(['2024/04/01', '2024/06/30', '90日', '12週6日', '2か月29日', '0年2か月29日']);
  });

  it('区切りは「〜」「~」「から」「,」、タブ、空白のどれでもよく、和暦も読む', () => {
    const { rows } = calc('2024/04/01〜2024/05/01\n2024-04-01 ~ 2024-05-01\n2024/04/01から2024/05/01まで\n20240401,20240501\nR6.4.1\tR6.5.1');
    for (const row of rows) expect(row.slice(2, 3)).toEqual(['30日']);
  });

  it('うるう年の 2 月をまたぐ日数', () => {
    expect(calc('2024/02/28 2024/03/01').rows[0]?.[2]).toBe('2日');
    expect(calc('2023/02/28 2023/03/01').rows[0]?.[2]).toBe('1日');
    expect(calc('2024/01/01 2025/01/01').rows[0]?.slice(2)).toEqual(['366日', '52週2日', '12か月0日', '1年0か月0日']);
  });

  it('月末の扱い: 月を足して月末に寄せた日までを 1 か月と数える', () => {
    expect(calc('2024/01/31 2024/02/29').rows[0]?.[4]).toBe('1か月0日');
    expect(calc('2024/01/31 2024/02/28').rows[0]?.[4]).toBe('0か月28日');
    expect(calc('2024/01/31 2024/03/31').rows[0]?.[4]).toBe('2か月0日');
    expect(calc('2024/02/29 2024/03/31').rows[0]?.[4]).toBe('1か月2日');
  });

  it('同じ日は 0 日。両端を含めると 1 日', () => {
    expect(calc('2024/04/01 2024/04/01').rows[0]?.slice(2)).toEqual(['0日', '0週0日', '0か月0日', '0年0か月0日']);
    expect(calc('2024/04/01 2024/04/01', { inclusive: true }).rows[0]?.[2]).toBe('1日');
  });

  it('両端を含めると、4/1〜4/30 は 30 日で 1 か月 0 日', () => {
    const { header, rows } = calc('2024/04/01 2024/04/30\n2024/04/01 2025/03/31', { inclusive: true });
    expect(header).toContain('終了日（含む）');
    expect(rows[0]?.slice(2)).toEqual(['30日', '4週2日', '1か月0日', '0年1か月0日']);
    expect(rows[1]?.slice(4)).toEqual(['12か月0日', '1年0か月0日']);
  });

  it('終了日が前なら、日数はマイナス、ほかの列は「前」を付けて出し、そのことを知らせる', () => {
    const { rows, notes } = calc('2024/06/30 2024/04/01');
    expect(rows[0]?.slice(2)).toEqual(['-90日', '12週6日前', '2か月29日前', '0年2か月29日前']);
    expect(notes[0]).toBe('1 行目: 終了日が開始日より前なので、日数はマイナスで、ほかの列は「前」を付けて出しています。');
    expect(calc('2024/04/30 2024/04/01', { inclusive: true }).rows[0]?.[2]).toBe('-30日');
  });

  it('改元をまたぐ和暦どうしの差', () => {
    expect(calc('平成31年4月30日 令和元年5月1日').rows[0]?.[2]).toBe('1日');
  });

  it('読めない行は「（読めません）」にして、理由を知らせる', () => {
    const { rows, warnings } = calc('2024/04/01\n2024/02/30 2024/03/01');
    expect(rows).toEqual([['2024/04/01', '（読めません）'], ['2024/02/30 2024/03/01', '（読めません）']]);
    expect(warnings[0]).toContain('2 つ並べて');
    expect(warnings[1]).toBe('2 行目: 2024年2月30日 という日はありません。');
  });
});

describe('日付に足す・引く', () => {
  const add = (input: string, amount: number, unit: string) => calc(input, { mode: 'add', amount, unit });

  it('日数を足した日を曜日つきで出す', () => {
    const { header, rows } = add('2024/04/01', 30, 'day');
    expect(header).toBe('元の日付\t30日後');
    expect(rows[0]).toEqual(['2024/04/01（月）', '2024/05/01（水）']);
  });

  it('マイナスは前の日付。見出しも「前」にする', () => {
    const { header, rows } = add('2024/03/01', -1, 'day');
    expect(header).toBe('元の日付\t1日前');
    expect(rows[0]?.[1]).toBe('2024/02/29（木）');
  });

  it('0 を足すと同じ日', () => {
    expect(add('2024/03/01', 0, 'day').rows[0]?.[1]).toBe('2024/03/01（金）');
  });

  it('週を足す', () => {
    expect(add('2024/12/25', 2, 'week').rows[0]?.[1]).toBe('2025/01/08（水）');
  });

  it('1/31 の 1 か月後は月末に寄せて知らせる', () => {
    const { rows, warnings } = add('2024/01/31\n2023/01/31\n2024/01/15', 1, 'month');
    expect(rows.map((r) => r[1])).toEqual(['2024/02/29（木）', '2023/02/28（火）', '2024/02/15（木）']);
    expect(warnings).toEqual(['1 行目: 2024年2月31日は無いので、月末の2024年2月29日にしました。', '2 行目: 2023年2月31日は無いので、月末の2023年2月28日にしました。']);
  });

  it('年をまたぐ月の足し引きと、うるう日の 1 年後', () => {
    expect(add('2024/11/30', 3, 'month').rows[0]?.[1]).toBe('2025/02/28（金）');
    expect(add('2024/03/31', -1, 'month').rows[0]?.[1]).toBe('2024/02/29（木）');
    expect(add('2024/02/29', 1, 'year').rows[0]?.[1]).toBe('2025/02/28（金）');
  });

  it('範囲を超える結果と、整数でない数は受け付けない', () => {
    expect(add('9999/12/31', 1, 'day').warnings[0]).toContain('9999 年');
    const result = tool.run('2024/04/01', { ...defaultOptions(tool.options), mode: 'add', amount: 1.5 });
    expect(result).toEqual({ ok: false, message: expect.stringContaining('整数') });
  });
});

it('空の入力は空のまま返す', () => {
  expect(tool.run('', defaultOptions(tool.options))).toEqual({ ok: true, output: '', warnings: [], notes: [] });
  expect(tool.run('\n\n', defaultOptions(tool.options))).toEqual({ ok: true, output: '', warnings: [], notes: [] });
});
