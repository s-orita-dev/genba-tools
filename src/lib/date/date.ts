// 暦の計算。日付は年月日の整数か、1970-01-01 からの日数（通し番号）で扱う。
// Date を使わないので、実行する端末のタイムゾーンに左右されない。
// 文字ツール（wareki、date-diff、timestamp、boundary-values）と営業日の計算が共通に使う。

export interface Ymd {
  y: number;
  m: number;
  d: number;
}

/** 1970-01-01 を 0 とした日の番号。daysFromCivil の値。 */
export type DaySerial = number;

export function isLeapYear(y: number): boolean {
  return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
}

export function daysInMonth(y: number, m: number): number {
  if (m === 2) return isLeapYear(y) ? 29 : 28;
  return [4, 6, 9, 11].includes(m) ? 30 : 31;
}

export function isValidYmd({ y, m, d }: Ymd): boolean {
  return Number.isInteger(y) && y >= 1 && y <= 9999 && m >= 1 && m <= 12 && d >= 1 && d <= daysInMonth(y, m);
}

// 1970-01-01 からの日数。H. Hinnant の days_from_civil（グレゴリオ暦を過去に延ばした暦）。
export function daysFromCivil({ y, m, d }: Ymd): DaySerial {
  const yy = m <= 2 ? y - 1 : y;
  const era = Math.floor(yy / 400);
  const yoe = yy - era * 400;
  const doy = Math.floor((153 * (m + (m > 2 ? -3 : 9)) + 2) / 5) + d - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  return era * 146097 + doe - 719468;
}

export function civilFromDays(days: DaySerial): Ymd {
  const z = days + 719468;
  const era = Math.floor(z / 146097);
  const doe = z - era * 146097;
  const yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365);
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const d = doy - Math.floor((153 * mp + 2) / 5) + 1;
  const m = mp < 10 ? mp + 3 : mp - 9;
  return { y: era * 400 + yoe + (m <= 2 ? 1 : 0), m, d };
}

/**
 * 年・月・日から通し番号にする。月や日があふれた値（13 月、0 日、32 日など）は前後の月に繰り越す。
 * Date.UTC と同じ扱いで、「翌月の 1 日の前の日」で月末を出す、といった使い方ができる。
 */
export function toSerial(year: number, month: number, day: number): DaySerial {
  const index = year * 12 + (month - 1);
  const y = Math.floor(index / 12);
  return daysFromCivil({ y, m: index - y * 12 + 1, d: 1 }) + day - 1;
}

export function compareYmd(a: Ymd, b: Ymd): number {
  return daysFromCivil(a) - daysFromCivil(b);
}

export const WEEKDAY_NAMES = ['日', '月', '火', '水', '木', '金', '土'] as const;

/** 0 が日曜、6 が土曜。1970-01-01 は木曜（4）。 */
export function weekdayOf(serial: DaySerial): number {
  return (((serial + 4) % 7) + 7) % 7;
}

/** 「月」「火」のような曜日の名前。 */
export function weekdayName(date: Ymd): string {
  return WEEKDAY_NAMES[weekdayOf(daysFromCivil(date))] ?? '';
}

export function yearOf(serial: DaySerial): number {
  return civilFromDays(serial).y;
}

const pad = (n: number, width = 2) => String(n).padStart(width, '0');

export type SeirekiFormat = 'slash' | 'hyphen' | 'kanji' | 'compact';

export function formatSeireki(date: Ymd, format: SeirekiFormat = 'slash'): string {
  const { y, m, d } = date;
  switch (format) {
    case 'slash':
      return `${pad(y, 4)}/${pad(m)}/${pad(d)}`;
    case 'hyphen':
      return `${pad(y, 4)}-${pad(m)}-${pad(d)}`;
    case 'kanji':
      return `${y}年${m}月${d}日`;
    case 'compact':
      return `${pad(y, 4)}${pad(m)}${pad(d)}`;
  }
}

/** YYYY-MM-DD の形にする（<input type="date"> の値と同じ形）。 */
export function formatIso(serial: DaySerial): string {
  const { y, m, d } = civilFromDays(serial);
  return `${y}-${pad(m)}-${pad(d)}`;
}

/** 画面に出す形。例: 2026 年 5 月 6 日（水） */
export function formatJapanese(serial: DaySerial): string {
  const { y, m, d } = civilFromDays(serial);
  return `${y} 年 ${m} 月 ${d} 日（${WEEKDAY_NAMES[weekdayOf(serial)]}）`;
}

/**
 * 西暦の 2026-05-06、2026/5/6、2026.5.6、2026年5月6日 の形を読む。全角の数字も受け付ける。
 * 無い日付（2 月 30 日など）や形の違うものは null。和暦も読むときは wareki.ts の parseDate を使う。
 */
export function parseSeirekiSerial(text: string): DaySerial | null {
  const normalized = text.trim().replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));
  const match = /^(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})日?$/.exec(normalized);
  if (!match) return null;
  const date = { y: Number(match[1]), m: Number(match[2]), d: Number(match[3]) };
  return isValidYmd(date) ? daysFromCivil(date) : null;
}
