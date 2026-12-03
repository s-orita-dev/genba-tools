// 営業日の計算。土日、日本の祝日、会社の休日を除いた日を営業日とする。
// 日付は 1970-01-01 からの日数（date.ts の DaySerial）で受け取り、現在の日時には触らない。
import { formatIso, parseSeirekiSerial, weekdayOf, yearOf, type DaySerial } from '../date/date';
import { FIRST_YEAR, LAST_YEAR, holidayName, isSupportedYear } from './holidays';

export interface Calendar {
  /** 会社の休日。日付と、画面に出す理由（「年末年始」など）。 */
  companyHolidays: ReadonlyMap<DaySerial, string>;
  /** 毎年 12 月 29 日〜1 月 3 日を休みにする。 */
  yearEnd: boolean;
}

/** 営業日でない日と、その理由。 */
export interface ExcludedDay {
  serial: DaySerial;
  reason: string;
}

export type Outcome<T> = { ok: true; value: T } | { ok: false; message: string };

/** 計算で進める日数の上限。これを超える営業日数は、画面の打ち間違いとみなす。 */
export const MAX_BUSINESS_DAYS = 3000;

const YEAR_END = new Set(['12-29', '12-30', '12-31', '01-01', '01-02', '01-03']);

/** 営業日でなければ理由を返す。営業日なら null。祝日を先に見る（祝日の日曜は、日曜より祝日の名前のほうが役に立つ）。 */
export function nonBusinessReason(serial: DaySerial, calendar: Calendar): string | null {
  const holiday = holidayName(serial);
  if (holiday) return holiday;
  const company = calendar.companyHolidays.get(serial);
  if (company !== undefined) return company;
  if (calendar.yearEnd && YEAR_END.has(formatIso(serial).slice(5))) return '年末年始';
  const weekday = weekdayOf(serial);
  if (weekday === 0) return '日曜日';
  if (weekday === 6) return '土曜日';
  return null;
}

function outOfRange(serial: DaySerial): string | null {
  const year = yearOf(serial);
  return isSupportedYear(year) ? null : `${FIRST_YEAR}〜${LAST_YEAR} 年の日付で計算してください（祝日を計算できる範囲です）。`;
}

export interface AddResult {
  /** 求めた日。 */
  date: DaySerial;
  /** 開始日から求めた日までの間で、営業日でなかった日。 */
  excluded: ExcludedDay[];
}

/**
 * 開始日から days 営業日後（負なら前）の日を求める。開始日は数えない。
 * 例: 金曜から 1 営業日後は（祝日が無ければ）月曜。
 * days が 0 のときは、開始日が営業日ならその日、そうでなければ次の営業日。
 * includeStart が true のときは、開始日を 1 日目として数える（開始日が営業日の場合だけ。0 と負の数には使わない）。
 */
export function addBusinessDays(start: DaySerial, days: number, calendar: Calendar, includeStart = false): Outcome<AddResult> {
  if (!Number.isInteger(days)) return { ok: false, message: '営業日数は整数で入れてください。' };
  if (Math.abs(days) > MAX_BUSINESS_DAYS) {
    return { ok: false, message: `営業日数は ${MAX_BUSINESS_DAYS.toLocaleString()} 日までにしてください。` };
  }
  const startError = outOfRange(start);
  if (startError) return { ok: false, message: startError };

  const excluded: ExcludedDay[] = [];
  const check = (serial: DaySerial): string | null => {
    const reason = nonBusinessReason(serial, calendar);
    if (reason) excluded.push({ serial, reason });
    return reason;
  };

  let remaining = days;
  if (includeStart && days > 0 && nonBusinessReason(start, calendar) === null) remaining -= 1;

  let current = start;
  if (days === 0) {
    while (check(current) !== null) {
      current += 1;
      const error = outOfRange(current);
      if (error) return { ok: false, message: error };
    }
    return { ok: true, value: { date: current, excluded } };
  }

  // 開始日が休みなら、理由の表に載せておく（なぜ数えなかったかが分かるように）。
  const startReason = nonBusinessReason(start, calendar);
  if (startReason) excluded.push({ serial: start, reason: startReason });

  const step = days > 0 ? 1 : -1;
  while (remaining !== 0) {
    current += step;
    const error = outOfRange(current);
    if (error) return { ok: false, message: error };
    if (check(current) === null) remaining -= step;
  }
  excluded.sort((a, b) => a.serial - b.serial);
  return { ok: true, value: { date: current, excluded } };
}

export interface CountResult {
  businessDays: number;
  /** 期間の日数（両端を含む）。 */
  totalDays: number;
  excluded: ExcludedDay[];
}

/** from から to まで（両端を含む）の営業日を数える。 */
export function countBusinessDays(from: DaySerial, to: DaySerial, calendar: Calendar): Outcome<CountResult> {
  if (from > to) return { ok: false, message: '開始日が終了日より後になっています。日付を入れ替えてください。' };
  const error = outOfRange(from) ?? outOfRange(to);
  if (error) return { ok: false, message: error };

  const excluded: ExcludedDay[] = [];
  for (let serial = from; serial <= to; serial += 1) {
    const reason = nonBusinessReason(serial, calendar);
    if (reason) excluded.push({ serial, reason });
  }
  const totalDays = to - from + 1;
  return { ok: true, value: { businessDays: totalDays - excluded.length, totalDays, excluded } };
}

/**
 * 会社の休日の一覧を読む。1 行に 1 つ、日付か「開始日〜終了日」の範囲と、続けて理由（省略できる）。
 * 例: 「2026-08-13〜2026-08-15 夏季休業」「2026/10/1 創立記念日」。# から後ろと空の行は読み飛ばす。
 */
export function parseCompanyHolidays(text: string): Outcome<Map<DaySerial, string>> {
  const result = new Map<DaySerial, string>();
  const lines = text.split(/\r?\n/);
  for (const [index, raw] of lines.entries()) {
    const line = raw.replace(/#.*$/, '').trim();
    if (line === '') continue;
    const match = /^(\S+?)(?:\s*[〜~～]\s*(\S+?))?(?:[\s,、]+(.*))?$/.exec(line);
    const start = match ? parseSeirekiSerial(match[1]) : null;
    const end = match?.[2] === undefined ? start : parseSeirekiSerial(match[2]);
    if (!match || start === null || end === null) {
      return { ok: false, message: `会社の休日の ${index + 1} 行目「${raw.trim()}」を日付として読めませんでした。2026-12-29 や 2026-12-29〜2027-01-03 の形で書いてください。` };
    }
    if (end < start) {
      return { ok: false, message: `会社の休日の ${index + 1} 行目は、終わりの日が始めの日より前です。` };
    }
    if (end - start > 366) {
      return { ok: false, message: `会社の休日の ${index + 1} 行目は、範囲が 1 年を超えています。` };
    }
    const reason = match[3]?.trim() || '会社の休日';
    for (let serial = start; serial <= end; serial += 1) result.set(serial, reason);
  }
  return { ok: true, value: result };
}
