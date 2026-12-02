// 日付を、1970-01-01 からの日数（通し番号）で扱う。
// Date の時刻やタイムゾーンに左右されないよう、年月日と通し番号の変換には Date.UTC だけを使う。

/** 1970-01-01 を 0 とした日の番号。 */
export type DaySerial = number;

const MS_PER_DAY = 86_400_000;

export const WEEKDAY_NAMES = ['日', '月', '火', '水', '木', '金', '土'] as const;

export function toSerial(year: number, month: number, day: number): DaySerial {
  return Math.round(Date.UTC(year, month - 1, day) / MS_PER_DAY);
}

export function fromSerial(serial: DaySerial): { year: number; month: number; day: number } {
  const date = new Date(serial * MS_PER_DAY);
  return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate() };
}

/** 0 が日曜、6 が土曜。1970-01-01 は木曜（4）。 */
export function weekdayOf(serial: DaySerial): number {
  return (((serial + 4) % 7) + 7) % 7;
}

export function yearOf(serial: DaySerial): number {
  return fromSerial(serial).year;
}

/** YYYY-MM-DD の形にする。 */
export function formatIso(serial: DaySerial): string {
  const { year, month, day } = fromSerial(serial);
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** 画面に出す形。例: 2026 年 5 月 6 日（水） */
export function formatJapanese(serial: DaySerial): string {
  const { year, month, day } = fromSerial(serial);
  return `${year} 年 ${month} 月 ${day} 日（${WEEKDAY_NAMES[weekdayOf(serial)]}）`;
}

/**
 * 2026-05-06、2026/5/6、2026.5.6 の形を読む。全角の数字も受け付ける。
 * 無い日付（2 月 30 日など）や形の違うものは null。
 */
export function parseDate(text: string): DaySerial | null {
  const normalized = text.trim().replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));
  const match = /^(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})日?$/.exec(normalized);
  if (!match) return null;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const serial = toSerial(year, month, day);
  const back = fromSerial(serial);
  return back.year === year && back.month === month && back.day === day ? serial : null;
}
