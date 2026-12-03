import { describe, expect, it } from 'vitest';
import { defaultOptions, type OptionValues } from '../types';
import { civilFromDays, daysFromCivil, parseDate, tool, weekdayOf } from './wareki';

function convert(input: string, overrides: OptionValues = {}) {
  const result = tool.run(input, { ...defaultOptions(tool.options), ...overrides });
  if (!result.ok) throw new Error(result.message);
  return { output: result.output, warnings: result.warnings ?? [] };
}

const out = (input: string, overrides: OptionValues = {}) => convert(input, overrides).output;

describe('和暦を西暦に', () => {
  it('漢字の形、略した形、詰めた形を読む', () => {
    expect(out('令和6年4月1日\nR6.4.1\nr06/04/01\nR060401\n令和 6 年 4 月 1 日')).toBe(
      ['2024/04/01', '2024/04/01', '2024/04/01', '2024/04/01', '2024/04/01'].join('\n'),
    );
  });

  it('元年と、全角の数字と、「㍻」の 1 文字の元号を読む', () => {
    expect(out('令和元年5月1日\n平成３１年４月３０日\n㍻31年4月30日')).toBe('2019/05/01\n2019/04/30\n2019/04/30');
  });

  it('改元の前日と当日を、それぞれの元号で読む', () => {
    expect(out('昭和64年1月7日\n平成元年1月8日\n大正15年12月24日\n昭和元年12月25日\n明治45年7月29日\n大正元年7月30日')).toBe(
      ['1989/01/07', '1989/01/08', '1926/12/24', '1926/12/25', '1912/07/29', '1912/07/30'].join('\n'),
    );
  });

  it('元号の終わりを過ぎた日付は、変換したうえで本当の元号を知らせる', () => {
    const { output, warnings } = convert('平成31年5月1日');
    expect(output).toBe('2019/05/01');
    expect(warnings).toEqual(['1 行目: 平成31年5月1日は令和元年5月1日のことです（平成は2019年4月30日まで）。']);
  });

  it('元号が始まる前の日付は変換せず、理由を知らせる', () => {
    const { output, warnings } = convert('令和元年4月30日\n平成元年1月7日');
    expect(output).toBe('（読めません）\n（読めません）');
    expect(warnings[0]).toBe('1 行目: 令和元年4月30日はありません。令和は2019年5月1日からです。');
    expect(warnings[1]).toContain('平成は1989年1月8日からです');
  });

  it('明治5年以前の日付は旧暦なので変換しない。年だけなら変換する', () => {
    const { output, warnings } = convert('明治5年12月2日\n明治5年\n明治6年1月1日');
    expect(output).toBe('（読めません）\n1872\n1873/01/01');
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('旧暦');
  });

  it('年だけを西暦の年にする', () => {
    expect(out('令和6年\nH31\n昭和元年')).toBe('2024\n2019\n1926');
    expect(out('令和6年', { seirekiFormat: 'kanji' })).toBe('2024年');
  });

  it('西暦の書き方を選べる', () => {
    expect(out('R6.4.1', { seirekiFormat: 'hyphen' })).toBe('2024-04-01');
    expect(out('R6.4.1', { seirekiFormat: 'kanji' })).toBe('2024年4月1日');
    expect(out('R6.4.1', { seirekiFormat: 'compact' })).toBe('20240401');
  });
});

describe('西暦を和暦に', () => {
  it('いろいろな形の西暦を、改元の日を境に正しい元号にする', () => {
    expect(out('2019/04/30\n2019-05-01\n20190501\n2024年4月1日\n1989.1.7\n1989/1/8')).toBe(
      ['平成31年4月30日', '令和元年5月1日', '令和元年5月1日', '令和6年4月1日', '昭和64年1月7日', '平成元年1月8日'].join('\n'),
    );
  });

  it('元年と書かない設定と、アルファベットの形', () => {
    expect(out('2019/05/01', { gannen: false })).toBe('令和1年5月1日');
    expect(out('2024/04/01', { warekiFormat: 'alpha' })).toBe('R6.4.1');
    expect(out('2024/04/01', { warekiFormat: 'alpha-pad' })).toBe('R06.04.01');
  });

  it('西暦の年だけなら、その年にあった元号を全部出す', () => {
    expect(out('2024\n2019年\n1989\n1912')).toBe('令和6年\n平成31年・令和元年\n昭和64年・平成元年\n明治45年・大正元年');
  });

  it('うるう年の 2 月 29 日は変換し、無い日は知らせる', () => {
    const { output, warnings } = convert('2024/02/29\n2023/02/29\n1900/02/29\n2000/02/29');
    expect(output).toBe('令和6年2月29日\n（読めません）\n（読めません）\n平成12年2月29日');
    expect(warnings).toEqual(['2 行目: 2023年2月29日 という日はありません。', '3 行目: 1900年2月29日 という日はありません。']);
  });

  it('明治より前と明治5年以前は変換しない', () => {
    const { output, warnings } = convert('1867\n1872/12/31');
    expect(output).toBe('（読めません）\n（読めません）');
    expect(warnings).toHaveLength(2);
  });
});

describe('まとめて変換', () => {
  it('空の行はそのまま残し、行の位置をそろえる', () => {
    expect(out('R6.4.1\n\n2024/04/01')).toBe('2024/04/01\n\n令和6年4月1日');
  });

  it('元の値と並べる設定では、タブで区切る', () => {
    expect(out('R6.4.1\nあいう', { showInput: true })).toBe('R6.4.1\t2024/04/01\nあいう\t（読めません）');
  });

  it.each([false, true])('読めない行があっても、出力の行の数は入力と同じ（元の値と並べる: %s）', (showInput) => {
    const input = 'abc\nR6.4.1\n2024/02/30\n\n1868/10/23\n2024/04/01\nabc';
    const lines = out(input, { showInput }).split('\n');
    expect(lines).toHaveLength(7);
    expect(lines.map((l) => l.split('\t').at(-1))).toEqual([
      '（読めません）', '2024/04/01', '（読めません）', '', '（読めません）', '令和6年4月1日', '（読めません）',
    ]);
  });

  it('読めない値は「（読めません）」にして、行番号と書き方の例を知らせる', () => {
    const { warnings } = convert('2024/13/01\nあいう');
    expect(warnings[0]).toBe('1 行目: 2024年13月1日 という日はありません。');
    expect(warnings[1]).toContain('令和6年4月1日 の形');
  });

  it('空の入力は空のまま返す', () => {
    expect(out('')).toBe('');
  });
});

describe('暦の計算（ほかの日付ツールも使う）', () => {
  it('日数と年月日を行き来できる', () => {
    for (const days of [-719162, -1, 0, 1, 11016, 19723, 2932896]) {
      expect(daysFromCivil(civilFromDays(days))).toBe(days);
    }
    expect(civilFromDays(0)).toEqual({ y: 1970, m: 1, d: 1 });
    expect(daysFromCivil({ y: 2000, m: 3, d: 1 }) - daysFromCivil({ y: 2000, m: 2, d: 28 })).toBe(2);
  });

  it('曜日を出す', () => {
    expect(weekdayOf({ y: 2024, m: 4, d: 1 })).toBe('月');
    expect(weekdayOf({ y: 1970, m: 1, d: 1 })).toBe('木');
    expect(weekdayOf({ y: 1969, m: 12, d: 31 })).toBe('水');
  });

  it('parseDate は和暦の日付も読み、年だけは日付として扱わない', () => {
    expect(parseDate('R6.4.1')).toEqual({ ok: true, value: { y: 2024, m: 4, d: 1 } });
    expect(parseDate('2024').ok).toBe(false);
  });
});
