// 日本の祝日を、法律の決まりから計算で求める。外から取得しない。
//
// 根拠:
// - 国民の祝日に関する法律（2007 年施行の改正で、5 月 4 日がみどりの日、4 月 29 日が昭和の日になり、
//   振替休日は「その日後で最も近い祝日でない日」になった。2016 年から山の日。2020 年から天皇誕生日が 2 月 23 日）
// - 天皇の即位の日及び即位礼正殿の儀の行われる日を休日とする法律（2019 年 5 月 1 日、10 月 22 日）
// - 東京オリンピック・パラリンピック競技大会特別措置法（2020 年と 2021 年の海の日・スポーツの日・山の日の移動）
// - 春分の日と秋分の日は、国立天文台の計算に基づき前の年の 2 月に官報で決まる。ここでは 1980〜2099 年に
//   当てはまる近似式を使う。2027 年までは内閣府の公表した日付とテストで照らし合わせてある。
//
// 2007 年より前は振替休日などの決まりが違い、2100 年からは春分・秋分の近似式が変わるため、対応は 2007〜2099 年とする。
// 将来の年は、今の法律が続くとした計算になる。
import { toSerial, weekdayOf, yearOf, type DaySerial } from '../date/date';

export const FIRST_YEAR = 2007;
export const LAST_YEAR = 2099;

export interface Holiday {
  serial: DaySerial;
  name: string;
}

export function isSupportedYear(year: number): boolean {
  return Number.isInteger(year) && year >= FIRST_YEAR && year <= LAST_YEAR;
}

/** その月の第 n 月曜日。ハッピーマンデー制度の祝日に使う。 */
function nthMonday(year: number, month: number, n: number): DaySerial {
  const first = toSerial(year, month, 1);
  const offset = (8 - weekdayOf(first)) % 7; // 1 日から最初の月曜までの日数
  return first + offset + (n - 1) * 7;
}

/** 春分日・秋分日の近似式（1980〜2099 年）。 */
function equinoxDay(year: number, base: number): number {
  return Math.floor(base + 0.242194 * (year - 1980) - Math.floor((year - 1980) / 4));
}

/** 法律で決まった「国民の祝日」（振替休日と国民の休日を除く）。 */
function nationalHolidays(year: number): Holiday[] {
  const day = (month: number, d: number): DaySerial => toSerial(year, month, d);
  const list: [DaySerial, string][] = [
    [day(1, 1), '元日'],
    [nthMonday(year, 1, 2), '成人の日'],
    [day(2, 11), '建国記念の日'],
    [day(3, equinoxDay(year, 20.8431)), '春分の日'],
    [day(4, 29), '昭和の日'],
    [day(5, 3), '憲法記念日'],
    [day(5, 4), 'みどりの日'],
    [day(5, 5), 'こどもの日'],
    [nthMonday(year, 9, 3), '敬老の日'],
    [day(9, equinoxDay(year, 23.2488)), '秋分の日'],
    [day(11, 3), '文化の日'],
    [day(11, 23), '勤労感謝の日'],
  ];

  if (year <= 2018) list.push([day(12, 23), '天皇誕生日']);
  if (year >= 2020) list.push([day(2, 23), '天皇誕生日']);
  if (year === 2019) {
    list.push([day(5, 1), '天皇の即位の日'], [day(10, 22), '即位礼正殿の儀の行われる日']);
  }

  // 海の日・スポーツの日（2019 年までは体育の日）・山の日。2020 年と 2021 年は特別措置法で移した。
  if (year === 2020) {
    list.push([day(7, 23), '海の日'], [day(7, 24), 'スポーツの日'], [day(8, 10), '山の日']);
  } else if (year === 2021) {
    list.push([day(7, 22), '海の日'], [day(7, 23), 'スポーツの日'], [day(8, 8), '山の日']);
  } else {
    list.push([nthMonday(year, 7, 3), '海の日'], [nthMonday(year, 10, 2), year <= 2019 ? '体育の日' : 'スポーツの日']);
    if (year >= 2016) list.push([day(8, 11), '山の日']);
  }

  return list.map(([serial, name]) => ({ serial, name }));
}

const cache = new Map<number, readonly Holiday[]>();

/** その年の休日（国民の祝日、振替休日、国民の休日）を日付の順に返す。対応していない年では例外を投げる。 */
export function holidaysOf(year: number): readonly Holiday[] {
  if (!isSupportedYear(year)) throw new RangeError(`祝日の計算は ${FIRST_YEAR}〜${LAST_YEAR} 年に対応しています: ${year}`);
  const cached = cache.get(year);
  if (cached) return cached;

  const national = nationalHolidays(year);
  const isNational = new Set(national.map((h) => h.serial));
  const result = new Map<DaySerial, string>(national.map((h) => [h.serial, h.name]));

  // 振替休日: 祝日が日曜なら、その日より後で最も近い「祝日でない日」を休日にする（法 3 条 2 項）。
  for (const holiday of national) {
    if (weekdayOf(holiday.serial) !== 0) continue;
    let next = holiday.serial + 1;
    while (isNational.has(next)) next += 1;
    if (!result.has(next)) result.set(next, '振替休日');
  }

  // 国民の休日: 前の日と次の日が祝日で、その日が祝日でないとき（法 3 条 3 項）。振替休日の日は数えない。
  for (const holiday of national) {
    const between = holiday.serial + 1;
    if (isNational.has(between + 1) && !isNational.has(between) && !result.has(between)) {
      result.set(between, '国民の休日');
    }
  }

  const holidays = [...result.entries()]
    .filter(([serial]) => yearOf(serial) === year)
    .sort(([a], [b]) => a - b)
    .map(([serial, name]) => ({ serial, name }));
  cache.set(year, holidays);
  return holidays;
}

/** その日が休日なら名前、そうでなければ null。 */
export function holidayName(serial: DaySerial): string | null {
  const year = yearOf(serial);
  return holidaysOf(year).find((h) => h.serial === serial)?.name ?? null;
}
