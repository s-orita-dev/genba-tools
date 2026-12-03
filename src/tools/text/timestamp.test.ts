import { afterEach, describe, expect, it } from 'vitest';
import { defaultOptions, type OptionValues } from '../types';
import { tool } from './timestamp';

function convert(input: string, overrides: OptionValues = {}) {
  const result = tool.run(input, { ...defaultOptions(tool.options), ...overrides });
  if (!result.ok) throw new Error(result.message);
  const [header, ...rows] = result.output.split('\n');
  return { header, rows: rows.map((r) => r.split('\t')), warnings: result.warnings ?? [], notes: result.notes ?? [] };
}

describe('UNIX 時刻を日時に', () => {
  it('秒を、日本時間と UTC の日時にする', () => {
    const { header, rows } = convert('1712000000');
    expect(header).toBe('入力\tUNIX 時刻（秒）\tUNIX 時刻（ミリ秒）\t日本時間（JST）\t協定世界時（UTC）');
    expect(rows[0]).toEqual(['1712000000', '1712000000', '1712000000000', '2024/04/02 04:33:20', '2024/04/01 19:33:20']);
  });

  it('0、マイナス、2038 年問題の境目', () => {
    const { rows } = convert('0\n-1\n2147483647\n2147483648');
    expect(rows.map((r) => r[4])).toEqual(['1970/01/01 00:00:00', '1969/12/31 23:59:59', '2038/01/19 03:14:07', '2038/01/19 03:14:08']);
    expect(rows[1]?.[3]).toBe('1970/01/01 08:59:59');
  });

  it('13 桁はミリ秒として読み、そう読んだことを知らせる', () => {
    const { rows, notes } = convert('1712000000123');
    expect(rows[0]?.slice(1)).toEqual(['1712000000.123', '1712000000123', '2024/04/02 04:33:20.123', '2024/04/01 19:33:20.123']);
    expect(notes).toEqual(['1 行目: 13 桁の数なのでミリ秒として読みました。']);
  });

  it('マイクロ秒とナノ秒も桁の数で読み、ミリ秒より細かい所は切り捨てる', () => {
    const { rows, notes, warnings } = convert('1712000000123456\n1712000000123456789');
    expect(rows.map((r) => r[2])).toEqual(['1712000000123', '1712000000123']);
    expect(notes[0]).toContain('マイクロ秒');
    expect(warnings[0]).toContain('切り捨て');
    expect(notes[1]).toContain('ナノ秒');
  });

  it('小数の秒は誤差なく読む', () => {
    expect(convert('1712000000.1').rows[0]?.[2]).toBe('1712000000100');
    expect(convert('-1.5').rows[0]?.slice(1, 3)).toEqual(['-1.500', '-1500']);
  });

  it('単位を決めると、桁の数に関係なくその単位で読む', () => {
    expect(convert('1000', { unit: 'ms' }).rows[0]?.[4]).toBe('1970/01/01 00:00:01');
    expect(convert('1712000000', { unit: 'ms' }).rows[0]?.[4]).toBe('1970/01/20 19:33:20');
  });

  it('9999 年を超える値は、単位を確かめるよう知らせる', () => {
    const { rows, warnings } = convert('99999999999999', { unit: 's' });
    expect(rows[0]).toEqual(['99999999999999', '（読めません）']);
    expect(warnings[0]).toContain('単位を確かめて');
  });

  it('ISO 8601 の形で出す', () => {
    expect(convert('0', { format: 'iso' }).rows[0]?.slice(3)).toEqual(['1970-01-01T09:00:00+09:00', '1970-01-01T00:00:00Z']);
  });
});

describe('日時を UNIX 時刻に', () => {
  it('時差の無い日時は日本時間として読み、そのことを知らせる', () => {
    const { rows, notes } = convert('2024-04-01 09:00:00\n2024/04/01 09:00\n2024年4月1日 9:00\n2024-04-01');
    expect(rows.map((r) => r[1])).toEqual(['1711929600', '1711929600', '1711929600', '1711897200']);
    expect(notes).toEqual(['時差の書かれていない日時は、日本時間（JST）として読みました。']);
  });

  it('UTC として読む設定', () => {
    expect(convert('2024-04-01 00:00:00', { assumeZone: 'utc' }).rows[0]?.[1]).toBe('1711929600');
  });

  it('Z、+09:00、+0900、JST、UTC と書かれた時差を使う', () => {
    const { rows, notes } = convert(
      '2024-04-01T00:00:00Z\n2024-04-01T09:00:00+09:00\n2024-04-01T09:00:00+0900\n2024-04-01 09:00:00 JST\n2024-04-01 00:00:00 UTC\n2024-03-31T19:00:00-05:00',
      { assumeZone: 'utc' },
    );
    for (const row of rows) expect(row[1]).toBe('1711929600');
    expect(notes).toEqual([]);
  });

  it('ミリ秒つきの日時', () => {
    expect(convert('2024-04-01T00:00:00.5Z').rows[0]?.slice(1, 3)).toEqual(['1711929600.500', '1711929600500']);
  });

  it('日付の変わり目: 日本時間の 0 時は UTC の前の日', () => {
    expect(convert('2024-03-01 00:00:00').rows[0]?.[4]).toBe('2024/02/29 15:00:00');
  });

  it('無い日、正しくない時刻、読めない値を知らせる', () => {
    const { rows, warnings } = convert('2023-02-29 00:00:00\n2024-04-01 24:00:00\nきのう');
    expect(rows.every((r) => r[1] === '（読めません）')).toBe(true);
    expect(warnings[0]).toContain('2023年2月29日 という日はありません');
    expect(warnings[1]).toContain('時刻として正しくありません');
    expect(warnings[2]).toContain('2024-04-01 09:00:00 の形');
  });
});

describe('端末のタイムゾーン', () => {
  const original = process.env.TZ;
  afterEach(() => {
    process.env.TZ = original;
  });

  it('端末のタイムゾーンが変わっても、同じ結果を返す', () => {
    const input = '1712000000\n2024-04-01 09:00:00\n2024-07-01 12:00:00';
    const results = ['Asia/Tokyo', 'America/New_York', 'UTC', 'Pacific/Kiritimati'].map((tz) => {
      process.env.TZ = tz;
      return tool.run(input, defaultOptions(tool.options));
    });
    for (const result of results) expect(result).toEqual(results[0]);
  });
});

it('空の入力は空のまま返す', () => {
  expect(tool.run('', defaultOptions(tool.options))).toEqual({ ok: true, output: '', warnings: [], notes: [] });
});
