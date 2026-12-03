import { describe, expect, it } from 'vitest';
import { defaultOptions, type OptionValues } from '../types';
import { tool } from './person-days';

function calc(input: string, overrides: OptionValues = {}) {
  const result = tool.run(input, { ...defaultOptions(tool.options), ...overrides });
  if (!result.ok) throw new Error(result.message);
  const [header, ...rows] = result.output.split('\n');
  return { header, rows: rows.map((r) => r.split('\t')), warnings: result.warnings ?? [], notes: result.notes ?? [] };
}

describe('換算', () => {
  it('人月・人日・時間を相互に換算する（1 人月 = 20 人日、1 日 = 8 時間）', () => {
    const { header, rows, notes } = calc('3人月\n20人日\n160時間');
    expect(header).toBe('入力\t人月\t人日\t時間');
    expect(rows).toEqual([
      ['3人月', '3', '60', '480'],
      ['20人日', '1', '20', '160'],
      ['160時間', '1', '20', '160'],
    ]);
    expect(notes).toEqual(['1 人月 = 20 人日 = 160 時間で換算しました。']);
  });

  it('英字の単位、全角の数字、3 桁区切りを読む', () => {
    const { rows } = calc('1.5MM\n10md\n１，０００ｈ');
    expect(rows.map((r) => r.slice(1))).toEqual([
      ['1.5', '30', '240'],
      ['0.5', '10', '80'],
      ['6.25', '125', '1,000'],
    ]);
  });

  it('単位の無い数は、設定の単位で読む', () => {
    expect(calc('40', { defaultUnit: 'hour' }).rows[0]?.slice(1)).toEqual(['0.25', '5', '40']);
    expect(calc('40', { defaultUnit: 'day' }).rows[0]?.slice(1)).toEqual(['2', '40', '320']);
  });

  it('小数でも浮動小数の誤差を出さない', () => {
    expect(calc('0.1人月\n0.3人月\n0.7人月').rows.map((r) => r.slice(1))).toEqual([
      ['0.1', '2', '16'],
      ['0.3', '6', '48'],
      ['0.7', '14', '112'],
    ]);
  });

  it('割り切れない値は小数第 2 位までに四捨五入し、そのことを知らせる', () => {
    const { rows, notes } = calc('1人日', { daysPerMonth: 21 });
    expect(rows[0]?.slice(1)).toEqual(['0.05', '1', '8']);
    expect(notes).toContain('割り切れない値は、小数第 2 位までに四捨五入しています。');
  });

  it('1 日の時間と 1 か月の日数を変えられる', () => {
    const { rows, notes } = calc('1人月', { hoursPerDay: 7.5, daysPerMonth: 21 });
    expect(rows[0]?.slice(1)).toEqual(['1', '21', '157.5']);
    expect(notes[0]).toBe('1 人月 = 21 人日 = 157.5 時間で換算しました。');
  });

  it('0 と、とても大きい工数', () => {
    expect(calc('0人月\n100000人月').rows.map((r) => r.slice(1))).toEqual([
      ['0', '0', '0'],
      ['100,000', '2,000,000', '16,000,000'],
    ]);
  });
});

describe('人数で割った期間', () => {
  it('人数を 2 人以上にすると、期間の列を足す', () => {
    const { header, rows } = calc('6人月', { people: 3 });
    expect(header).toBe('入力\t人月\t人日\t時間\t人数\t期間（月）\t期間（日）');
    expect(rows[0]).toEqual(['6人月', '6', '120', '960', '3', '2', '40']);
  });

  it('行に書いた人数を優先する', () => {
    const { rows } = calc('6人月 3人\n10人月×4人\n2人月', { people: 2 });
    expect(rows.map((r) => r.slice(4))).toEqual([
      ['3', '2', '40'],
      ['4', '2.5', '50'],
      ['2', '1', '20'],
    ]);
  });

  it('人数が 1 人で、行にも書いていなければ、期間の列は出さない', () => {
    expect(calc('6人月').header).toBe('入力\t人月\t人日\t時間');
  });
});

describe('受け付けない入力', () => {
  it('読めない行は「（読めません）」にして、理由を知らせる', () => {
    const { rows, warnings } = calc('-1人月\n3人週\n6人月 0人\nたくさん');
    expect(rows.every((r) => r[1] === '（読めません）')).toBe(true);
    expect(warnings[0]).toContain('0 以上の数');
    expect(warnings[1]).toContain('単位「人週」');
    expect(warnings[2]).toContain('1 人以上');
  });

  it('人数が整数でないときは、理由を返す', () => {
    const result = tool.run('1人月', { ...defaultOptions(tool.options), people: 1.5 });
    expect(result).toEqual({ ok: false, message: expect.stringContaining('整数') });
  });

  it('空の入力は空のまま返す', () => {
    expect(tool.run('', defaultOptions(tool.options))).toEqual({ ok: true, output: '', warnings: [], notes: [] });
  });
});
