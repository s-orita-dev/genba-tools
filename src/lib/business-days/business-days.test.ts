import { describe, expect, it } from 'vitest';
import { addBusinessDays, countBusinessDays, parseCompanyHolidays, type Calendar } from './business-days';
import { formatIso, formatJapanese, parseSeirekiSerial, toSerial, weekdayOf } from '../date/date';

const PLAIN: Calendar = { companyHolidays: new Map(), yearEnd: false };
const d = (iso: string): number => {
  const serial = parseSeirekiSerial(iso);
  if (serial === null) throw new Error(`テストの日付の誤り: ${iso}`);
  return serial;
};

function add(start: string, days: number, calendar = PLAIN, includeStart = false) {
  const result = addBusinessDays(d(start), days, calendar, includeStart);
  if (!result.ok) throw new Error(result.message);
  return {
    date: formatIso(result.value.date),
    excluded: result.value.excluded.map((e) => `${formatIso(e.serial)} ${e.reason}`),
  };
}

describe('date', () => {
  it('いろいろな書き方の日付を読み、無い日付は読まない', () => {
    expect(formatIso(d('2026/5/6'))).toBe('2026-05-06');
    expect(formatIso(d('２０２６年５月６日'))).toBe('2026-05-06');
    expect(formatIso(d('2024-02-29'))).toBe('2024-02-29');
    expect(parseSeirekiSerial('2025-02-29')).toBeNull();
    expect(parseSeirekiSerial('2026-13-01')).toBeNull();
    expect(parseSeirekiSerial('5/6')).toBeNull();
  });

  it('曜日を求め、日本語で書く', () => {
    expect(weekdayOf(toSerial(1970, 1, 1))).toBe(4);
    expect(formatJapanese(d('2026-12-03'))).toBe('2026 年 12 月 3 日（木）');
  });
});

describe('addBusinessDays', () => {
  it('金曜の 1 営業日後は月曜で、間の土日を理由と一緒に返す', () => {
    expect(add('2026-12-04', 1)).toEqual({
      date: '2026-12-07',
      excluded: ['2026-12-05 土曜日', '2026-12-06 日曜日'],
    });
  });

  it('大型連休をまたぐと、祝日と振替休日を除く', () => {
    // 2026 年 4 月 30 日（木）の 3 営業日後: 5/1（金）、5/7（木）、5/8（金）。
    expect(add('2026-04-30', 3)).toEqual({
      date: '2026-05-08',
      excluded: [
        '2026-05-02 土曜日',
        '2026-05-03 憲法記念日',
        '2026-05-04 みどりの日',
        '2026-05-05 こどもの日',
        '2026-05-06 振替休日',
      ],
    });
  });

  it('負の数なら前にさかのぼる', () => {
    // 2026 年 9 月 24 日（木）からさかのぼる。9/23 秋分の日、9/22 国民の休日、9/21 敬老の日、9/19・20 は土日。
    expect(add('2026-09-24', -3).date).toBe('2026-09-16');
    expect(add('2026-09-24', -1).date).toBe('2026-09-18');
  });

  it('0 営業日後は、開始日が営業日ならその日、休みなら次の営業日', () => {
    expect(add('2026-12-03', 0).date).toBe('2026-12-03');
    expect(add('2026-12-05', 0)).toEqual({ date: '2026-12-07', excluded: ['2026-12-05 土曜日', '2026-12-06 日曜日'] });
  });

  it('開始日が休みのときは、開始日も理由の表に載せる', () => {
    expect(add('2026-12-05', 1)).toEqual({ date: '2026-12-07', excluded: ['2026-12-05 土曜日', '2026-12-06 日曜日'] });
  });

  it('開始日を 1 日目として数えられる', () => {
    expect(add('2026-12-03', 5, PLAIN, true).date).toBe('2026-12-09');
    expect(add('2026-12-03', 5, PLAIN, false).date).toBe('2026-12-10');
    // 開始日が休みなら、開始日は数えない。
    expect(add('2026-12-05', 1, PLAIN, true).date).toBe('2026-12-07');
  });

  it('年末年始と会社の休日を除ける', () => {
    const calendar: Calendar = { companyHolidays: new Map([[d('2027-01-04'), '仕事始めの調整']]), yearEnd: true };
    expect(add('2026-12-28', 1, calendar)).toEqual({
      date: '2027-01-05',
      excluded: [
        '2026-12-29 年末年始',
        '2026-12-30 年末年始',
        '2026-12-31 年末年始',
        '2027-01-01 元日',
        '2027-01-02 年末年始',
        '2027-01-03 年末年始',
        '2027-01-04 仕事始めの調整',
      ],
    });
  });

  it('対応していない年や、大きすぎる日数は、理由の分かる失敗にする', () => {
    expect(addBusinessDays(d('2006-12-01'), 1, PLAIN)).toMatchObject({ ok: false });
    expect(addBusinessDays(d('2099-12-30'), 5, PLAIN)).toMatchObject({ ok: false });
    expect(addBusinessDays(d('2026-01-01'), 100000, PLAIN)).toMatchObject({ ok: false });
    expect(addBusinessDays(d('2026-01-01'), 1.5, PLAIN)).toMatchObject({ ok: false });
  });
});

describe('countBusinessDays', () => {
  it('両端を含めて数え、営業日でない日を理由と一緒に返す', () => {
    const result = countBusinessDays(d('2026-05-01'), d('2026-05-08'), PLAIN);
    expect(result).toMatchObject({ ok: true, value: { businessDays: 3, totalDays: 8 } });
    if (!result.ok) return;
    expect(result.value.excluded.map((e) => e.reason)).toEqual([
      '土曜日',
      '憲法記念日',
      'みどりの日',
      'こどもの日',
      '振替休日',
    ]);
  });

  it('2026 年の営業日は、土日と祝日を除いて 244 日', () => {
    // 365 日 − 土日 104 日 − 平日の祝日・休日 17 日（18 日のうち、5/3 だけが日曜）。
    expect(countBusinessDays(d('2026-01-01'), d('2026-12-31'), PLAIN)).toMatchObject({ ok: true, value: { businessDays: 244 } });
  });

  it('開始日と終了日が同じなら 1 日の期間として数える', () => {
    expect(countBusinessDays(d('2026-12-03'), d('2026-12-03'), PLAIN)).toMatchObject({ ok: true, value: { businessDays: 1 } });
  });

  it('開始日が終了日より後なら、失敗として知らせる', () => {
    expect(countBusinessDays(d('2026-12-10'), d('2026-12-01'), PLAIN)).toMatchObject({ ok: false });
  });
});

describe('parseCompanyHolidays', () => {
  it('日付と範囲と理由を読み、理由が無ければ「会社の休日」にする', () => {
    const result = parseCompanyHolidays('2026-08-13〜2026-08-15 夏季休業\n\n2026/10/1, 創立記念日 # 毎年\n2026-11-30');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect([...result.value].map(([serial, reason]) => `${formatIso(serial)} ${reason}`)).toEqual([
      '2026-08-13 夏季休業',
      '2026-08-14 夏季休業',
      '2026-08-15 夏季休業',
      '2026-10-01 創立記念日',
      '2026-11-30 会社の休日',
    ]);
  });

  it('読めない行は、行の番号を付けて知らせる', () => {
    const result = parseCompanyHolidays('2026-08-13\n8月13日');
    expect(result).toEqual({
      ok: false,
      message: expect.stringContaining('2 行目「8月13日」'),
    });
  });

  it('終わりが始めより前の範囲は、失敗として知らせる', () => {
    expect(parseCompanyHolidays('2026-08-15〜2026-08-13')).toMatchObject({ ok: false });
  });
});

describe('タイムゾーン', () => {
  it('実行する環境のタイムゾーンが違っても、同じ日付を返す', () => {
    const original = process.env.TZ;
    const results: string[] = [];
    try {
      for (const zone of ['Asia/Tokyo', 'America/Los_Angeles', 'Pacific/Kiritimati', 'UTC']) {
        process.env.TZ = zone;
        const result = addBusinessDays(d('2026-04-30'), 3, PLAIN);
        results.push(result.ok ? `${formatIso(result.value.date)} ${formatJapanese(d('2026-12-31'))}` : result.message);
      }
    } finally {
      process.env.TZ = original;
    }
    expect(new Set(results)).toEqual(new Set(['2026-05-08 2026 年 12 月 31 日（木）']));
  });
});
