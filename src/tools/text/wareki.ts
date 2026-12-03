import { optBoolean, optString, tableResult, type OptionValues, type TextResult, type TextTool } from '../types';

// ---- 暦の計算 ----
// 日付は年月日の整数だけで計算し、Date を使わない。実行する端末のタイムゾーンに左右されないようにするため。
// 日付を扱うほかの文字ツール（date-diff、timestamp、boundary-values）も、ここの関数を使う。

export interface Ymd {
  y: number;
  m: number;
  d: number;
}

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
export function daysFromCivil({ y, m, d }: Ymd): number {
  const yy = m <= 2 ? y - 1 : y;
  const era = Math.floor(yy / 400);
  const yoe = yy - era * 400;
  const doy = Math.floor((153 * (m + (m > 2 ? -3 : 9)) + 2) / 5) + d - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  return era * 146097 + doe - 719468;
}

export function civilFromDays(days: number): Ymd {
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

export function compareYmd(a: Ymd, b: Ymd): number {
  return daysFromCivil(a) - daysFromCivil(b);
}

const WEEKDAYS = ['日', '月', '火', '水', '木', '金', '土'] as const;

export function weekdayOf(date: Ymd): string {
  // 1970-01-01 は木曜日。
  return WEEKDAYS[(((daysFromCivil(date) + 4) % 7) + 7) % 7] ?? '';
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

// ---- 元号 ----

interface Era {
  name: string;
  letter: string;
  /** 元年にあたる西暦年。 */
  firstYear: number;
  /** この元号の最初の日。明治だけは、太陽暦に切り替わった明治6年1月1日にしてある（下の説明）。 */
  start: Ymd;
}

// 明治5年までは旧暦（太陰太陽暦）で、和暦の日付と西暦の日付が一対一に対応しない。
// そこで日付の変換は明治6年1月1日（1873-01-01）からにし、それより前は年だけを変換する。
const ERAS: readonly Era[] = [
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

function eraYearText(era: Era, year: number, format: WarekiFormat, gannen: boolean): string {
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
const SEIREKI_YEAR = /^(\d{4})年?$/;
const WAREKI = /^(明治|大正|昭和|平成|令和|[MTSHR])(元|\d{1,3})(?:年|[./-])?(?:(\d{1,2})(?:月|[./-])(\d{1,2})日?)?$/i;
const WAREKI_COMPACT = /^([MTSHR])(\d{2})(\d{2})(\d{2})$/i;

function checkExists(date: Ymd, label: string): Parsed<Ymd> {
  if (isValidYmd(date)) return { ok: true, value: date };
  return { ok: false, message: `${label} という日はありません。` };
}

type WarekiParts = { era: Era; next: Era | undefined; year: number; month?: number; day?: number; raw: string };

function matchWareki(text: string): WarekiParts | undefined {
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
function warekiToYmd(parts: WarekiParts): Parsed<Ymd> {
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

// ---- ツール ----

interface Converted {
  output: string;
  note?: string;
}

function convertLine(line: string, options: { seireki: SeirekiFormat; wareki: WarekiFormat; gannen: boolean }): Parsed<Converted> {
  const s = normalizeDateText(line);

  // 西暦の年だけ: その年にあった元号を全部出す（1989 年は昭和64年と平成元年）。
  const yearOnly = SEIREKI_YEAR.exec(s);
  if (yearOnly) {
    const y = Number(yearOnly[1]);
    const first = ERAS[0];
    if (!first || y < first.firstYear) return { ok: false, message: `${y}年は明治より前なので、和暦に変換できません。` };
    const eras = ERAS.filter((era, i) => era.firstYear <= y && y <= (ERAS[i + 1]?.firstYear ?? Infinity));
    const output = eras.map((era) => eraYearText(era, y - era.firstYear + 1, options.wareki, options.gannen)).join('・');
    return { ok: true, value: { output } };
  }

  const wareki = matchWareki(s);
  if (wareki && wareki.month === undefined) {
    // 和暦の年だけ。
    const { era, next, year } = wareki;
    if (year < 1) return { ok: false, message: `${era.name}0年はありません。元年（1年）から入れてください。` };
    const y = era.firstYear + year - 1;
    const output = options.seireki === 'kanji' ? `${y}年` : String(y);
    const lastYear = next ? next.firstYear - era.firstYear + 1 : undefined;
    const note =
      lastYear !== undefined && year > lastYear ? `${era.name}は${lastYear}年までです。西暦の年として変換しました。` : undefined;
    return { ok: true, value: { output, note } };
  }

  if (wareki) {
    const date = warekiToYmd(wareki);
    return date.ok ? { ok: true, value: { output: formatSeireki(date.value, options.seireki), note: date.note } } : date;
  }

  const date = parseDate(line);
  if (!date.ok) return date;
  const output = formatWareki(date.value, options.wareki, options.gannen);
  if (output === undefined) {
    return {
      ok: false,
      message: `${formatSeireki(date.value, 'kanji')}は明治5年以前（旧暦の時代）なので、日付では変換しません。年だけを入れると変換します。`,
    };
  }
  return { ok: true, value: { output } };
}

function run(input: string, options: OptionValues): TextResult {
  const settings = {
    seireki: optString(options, 'seirekiFormat') as SeirekiFormat,
    wareki: optString(options, 'warekiFormat') as WarekiFormat,
    gannen: optBoolean(options, 'gannen'),
  };
  const showInput = optBoolean(options, 'showInput');
  // 読み替えた日付（改元後の日付など）と読めない行は、見落とすと行の値を取り違えるので、どれも注意として出す。
  const warnings: string[] = [];
  // 結果は入力と同じ行に出す。Excel の列に貼り戻したときに、行がずれないようにするため。
  const rows = input.split(/\r?\n/).map((line, i): string[] => {
    // 空の行は空のまま残す。元の値と並べるときも、タブを入れない空の行にする。
    if (line.trim() === '') return [];
    const result = convertLine(line, settings);
    let output = '';
    if (result.ok) {
      output = result.value.output;
      if (result.value.note) warnings.push(`${i + 1} 行目: ${result.value.note}`);
    } else {
      // 空にすると、貼り戻したときに空の行と見分けられず、気づかないまま行がずれる。
      output = '（読めません）';
      warnings.push(`${i + 1} 行目: ${result.message}`);
    }
    return showInput ? [line.trim(), output] : [output];
  });
  if (!showInput) return { ok: true, output: rows.map((row) => row[0] ?? '').join('\n'), warnings };
  // 見出しの行は付けない。Excel の列に貼り戻したとき、入力と同じ行に結果が来るようにする。
  return tableResult([{ columns: ['元の値', '変換した結果'], rows, columnsInOutput: false }], { warnings });
}

export const tool: TextTool = {
  slug: 'wareki',
  name: '和暦と西暦の変換',
  summary:
    '令和6年4月1日、R6.4.1、2024/04/01、20240401 などを読み、和暦と西暦を相互に変換します。1 行に 1 つずつ、まとめて変換できます。',
  category: 'datetime',
  input: { label: '変換する日付（1 行に 1 つ）', placeholder: '令和6年4月1日\nH31.4.30\n2019/05/01\n1989' },
  options: [
    {
      kind: 'select',
      id: 'seirekiFormat',
      label: '西暦の書き方',
      choices: [
        { value: 'slash', label: '2024/04/01' },
        { value: 'hyphen', label: '2024-04-01' },
        { value: 'kanji', label: '2024年4月1日' },
        { value: 'compact', label: '20240401' },
      ],
      default: 'slash',
    },
    {
      kind: 'select',
      id: 'warekiFormat',
      label: '和暦の書き方',
      choices: [
        { value: 'kanji', label: '令和6年4月1日' },
        { value: 'alpha', label: 'R6.4.1' },
        { value: 'alpha-pad', label: 'R06.04.01' },
      ],
      default: 'kanji',
    },
    { kind: 'checkbox', id: 'gannen', label: '1 年を「元年」と書く', default: true },
    { kind: 'checkbox', id: 'showInput', label: '元の値と結果をタブで並べる', default: false },
  ],
  output: { label: '変換した結果', fileName: 'wareki.txt' },
  run,
  entries: [
    {
      slug: 'to-seireki',
      title: '令和・平成・昭和を西暦に変換',
      summary: '和暦の日付や年を西暦にします。R6.4.1 や H31.4.30 のような略した形も読めます。',
      preset: { seirekiFormat: 'slash', showInput: false },
    },
    {
      slug: 'to-wareki',
      title: '西暦を和暦に変換',
      summary: '西暦の日付を「令和6年4月1日」の形にします。改元の日をまたぐ日付も、その日の元号で出します。',
      preset: { warekiFormat: 'kanji', gannen: true, showInput: false },
    },
    {
      slug: 'showa-birthday',
      title: '昭和・平成の生年月日を西暦に変換',
      summary: '生年月日の一覧を西暦の 8 桁（19650401）にし、元の値と並べて出します。名簿を Excel で取り込むときに使います。',
      preset: { seirekiFormat: 'compact', showInput: true },
    },
  ],
};
