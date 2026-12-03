// 元号（和暦）の変換と、西暦か和暦の日付の読み取り。暦の計算は date.ts。
import { civilFromDays, compareYmd, daysFromCivil, formatSeireki, isValidYmd, type Ymd } from './date';

const pad = (n: number, width = 2) => String(n).padStart(width, '0');

// ---- 元号 ----

export interface Era {
  name: string;
  letter: string;
  /** 元年にあたる西暦年。 */
  firstYear: number;
  /** この元号の最初の日。明治だけは、太陽暦に切り替わった明治6年1月1日にしてある（下の説明）。 */
  start: Ymd;
}

// 明治5年までは旧暦（太陰太陽暦）で、和暦の日付と西暦の日付が一対一に対応しない。
// そこで日付の変換は明治6年1月1日（1873-01-01）からにし、それより前は年だけを変換する。
export const ERAS: readonly Era[] = [
  { name: '明治', letter: 'M', firstYear: 1868, start: { y: 1873, m: 1, d: 1 } },
  { name: '大正', letter: 'T', firstYear: 1912, start: { y: 1912, m: 7, d: 30 } },
  { name: '昭和', letter: 'S', firstYear: 1926, start: { y: 1926, m: 12, d: 25 } },
  { name: '平成', letter: 'H', firstYear: 1989, start: { y: 1989, m: 1, d: 8 } },
  { name: '令和', letter: 'R', firstYear: 2019, start: { y: 2019, m: 5, d: 1 } },
];

function findEra(key: string): { era: Era; next: Era | undefined } | undefined {
  const index = ERAS.findIndex((e) => e.name === key || e.letter === key.toUpperCase());
  const era = ERAS[index];
  return era ? { era, next: ERAS[index + 1] } : undefined;
}

function lastDayBefore(next: Era | undefined): string {
  return next ? formatSeireki(civilFromDays(daysFromCivil(next.start) - 1), 'kanji') : '';
}

export type WarekiFormat = 'kanji' | 'alpha' | 'alpha-pad';

export function eraYearText(era: Era, year: number, format: WarekiFormat, gannen: boolean): string {
  if (format === 'kanji') return `${era.name}${year === 1 && gannen ? '元' : year}年`;
  return `${era.letter}${format === 'alpha-pad' ? pad(year) : year}`;
}

export function formatWareki(date: Ymd, format: WarekiFormat, gannen: boolean): string | undefined {
  const era = [...ERAS].reverse().find((e) => compareYmd(date, e.start) >= 0);
  if (!era) return undefined;
  const year = eraYearText(era, date.y - era.firstYear + 1, format, gannen);
  if (format === 'kanji') return `${year}${date.m}月${date.d}日`;
  const p = format === 'alpha-pad' ? pad : String;
  return `${year}.${p(date.m)}.${p(date.d)}`;
}

// ---- 読み取り ----

export type Parsed<T> = { ok: true; value: T; note?: string } | { ok: false; message: string };

/** 全角の数字や「㍻」を半角や漢字にそろえ、空白を除く。 */
export function normalizeDateText(text: string): string {
  return text.normalize('NFKC').replace(/\s+/g, '');
}

const SEIREKI_COMPACT = /^(\d{4})(\d{2})(\d{2})$/;
const SEIREKI_SEPARATED = /^(\d{4})(?:年|[./-])(\d{1,2})(?:月|[./-])(\d{1,2})日?$/;
const WAREKI = /^(明治|大正|昭和|平成|令和|[MTSHR])(元|\d{1,3})(?:年|[./-])?(?:(\d{1,2})(?:月|[./-])(\d{1,2})日?)?$/i;
const WAREKI_COMPACT = /^([MTSHR])(\d{2})(\d{2})(\d{2})$/i;

function checkExists(date: Ymd, label: string): Parsed<Ymd> {
  if (isValidYmd(date)) return { ok: true, value: date };
  return { ok: false, message: `${label} という日はありません。` };
}

export type WarekiParts = { era: Era; next: Era | undefined; year: number; month?: number; day?: number; raw: string };

export function matchWareki(text: string): WarekiParts | undefined {
  const compact = WAREKI_COMPACT.exec(text);
  const m = compact ?? WAREKI.exec(text);
  if (!m) return undefined;
  const found = findEra(m[1] ?? '');
  if (!found) return undefined;
  const year = m[2] === '元' ? 1 : Number(m[2]);
  return {
    ...found,
    year,
    month: m[3] === undefined ? undefined : Number(m[3]),
    day: m[4] === undefined ? undefined : Number(m[4]),
    raw: text,
  };
}

/** 和暦の年月日を西暦の年月日にする。元号の終わりを過ぎた日は、変換したうえで notes で知らせる。 */
export function warekiToYmd(parts: WarekiParts): Parsed<Ymd> {
  const { era, next, year } = parts;
  const label = `${era.name}${year === 1 ? '元' : year}年${parts.month}月${parts.day}日`;
  if (year < 1) return { ok: false, message: `${era.name}0年はありません。元年（1年）から入れてください。` };
  const date = { y: era.firstYear + year - 1, m: parts.month ?? 0, d: parts.day ?? 0 };
  const exists = checkExists(date, label);
  if (!exists.ok) return exists;
  if (compareYmd(date, era.start) < 0) {
    if (era.name === '明治') {
      return { ok: false, message: `${label}は旧暦の日付なので、西暦の日付に変換しません。明治5年以前は年だけを入れてください。` };
    }
    return { ok: false, message: `${label}はありません。${era.name}は${formatSeireki(era.start, 'kanji')}からです。` };
  }
  if (next && compareYmd(date, next.start) >= 0) {
    const actual = formatWareki(date, 'kanji', true) ?? '';
    return {
      ok: true,
      value: date,
      note: `${label}は${actual}のことです（${era.name}は${lastDayBefore(next)}まで）。`,
    };
  }
  return { ok: true, value: date };
}

/**
 * 西暦か和暦の年月日を読む。日付を扱うほかの文字ツールも使う。
 * 読める形: 2024/4/1、2024-04-01、2024年4月1日、20240401、令和6年4月1日、R6.4.1、R060401、㍻31年4月30日。
 */
export function parseDate(text: string): Parsed<Ymd> {
  const s = normalizeDateText(text);
  const seireki = SEIREKI_COMPACT.exec(s) ?? SEIREKI_SEPARATED.exec(s);
  if (seireki) {
    const date = { y: Number(seireki[1]), m: Number(seireki[2]), d: Number(seireki[3]) };
    return checkExists(date, `${date.y}年${date.m}月${date.d}日`);
  }
  const wareki = matchWareki(s);
  if (wareki && wareki.month !== undefined) return warekiToYmd(wareki);
  return { ok: false, message: `「${text.trim()}」を日付として読めません。2024/04/01 や 令和6年4月1日 の形で入れてください。` };
}
