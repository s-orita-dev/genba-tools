// ログの絞り込み。行の頭の時刻で 1 件のまとまり（スタックトレースを含む）に分け、
// 言葉・正規表現・時刻の範囲・レベルで選び、前後の行と一緒に取り出す。
import { explainError } from '../regex-test/regex';

// ---- 時刻の形 ----

export type TimeFormatId = 'hyphen' | 'slash' | 'iso8601' | 'syslog';

/** 年・月・日・時・分・秒・ミリ秒。syslog のように年の無い形では year は null。 */
interface Stamp {
  year: number | null;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  ms: number;
}

interface TimeFormat {
  id: TimeFormatId;
  label: string;
  example: string;
  /** 行の頭に合わせる。先頭の「[」は許す。 */
  regex: RegExp;
  read(m: RegExpExecArray): Stamp;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const fraction = (text: string | undefined): number => (text ? Math.floor(Number(`0.${text}`) * 1000) : 0);

const ymd = (m: RegExpExecArray): Stamp => ({
  year: Number(m[1]),
  month: Number(m[2]),
  day: Number(m[3]),
  hour: Number(m[4]),
  minute: Number(m[5]),
  second: Number(m[6]),
  ms: fraction(m[7]),
});

export const TIME_FORMATS: readonly TimeFormat[] = [
  {
    id: 'hyphen',
    label: '年-月-日 時:分:秒',
    example: '2024-04-01 12:34:56',
    regex: /^\[?(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})(?:[.,](\d{1,9}))?/,
    read: ymd,
  },
  {
    id: 'slash',
    label: '年/月/日 時:分:秒',
    example: '2024/04/01 12:34:56.789',
    regex: /^\[?(\d{4})\/(\d{2})\/(\d{2}) (\d{2}):(\d{2}):(\d{2})(?:[.,](\d{1,9}))?/,
    read: ymd,
  },
  {
    id: 'iso8601',
    label: 'ISO 8601',
    example: '2024-04-01T12:34:56.789+09:00',
    regex: /^\[?(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:[.,](\d{1,9}))?(?:Z|[+-]\d{2}:?\d{2})?/,
    read: ymd,
  },
  {
    id: 'syslog',
    label: 'syslog（月 日 時:分:秒、年なし）',
    example: 'Apr  1 12:34:56',
    regex: /^\[?(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) {1,2}(\d{1,2}) (\d{2}):(\d{2}):(\d{2})/,
    read: (m) => ({
      year: null,
      month: MONTHS.indexOf(m[1]) + 1,
      day: Number(m[2]),
      hour: Number(m[3]),
      minute: Number(m[4]),
      second: Number(m[5]),
      ms: 0,
    }),
  },
];

export function timeFormat(id: TimeFormatId): TimeFormat {
  return TIME_FORMATS.find((f) => f.id === id)!;
}

/** 比べるための数。年の無い形どうしでは、年を 0 として比べる。 */
function stampKey(stamp: Stamp, withYear: boolean): number {
  const year = withYear ? (stamp.year ?? 0) : 0;
  return ((((year * 12 + stamp.month) * 31 + stamp.day) * 24 + stamp.hour) * 60 + stamp.minute) * 60_000 + stamp.second * 1000 + stamp.ms;
}

/** 先頭の行を見て、行の頭の時刻の形を決める。一番多くの行に合う形。どれにも合わなければ null。 */
export function detectTimeFormat(lines: readonly string[]): TimeFormatId | null {
  const sample = lines.filter((l) => l.trim() !== '').slice(0, 500);
  let best: TimeFormatId | null = null;
  let bestCount = 0;
  for (const format of TIME_FORMATS) {
    const count = sample.filter((l) => format.regex.test(l)).length;
    if (count > bestCount) {
      best = format.id;
      bestCount = count;
    }
  }
  return best;
}

export type RangeBound = { ok: true; key: number | null } | { ok: false; message: string };

/**
 * 範囲の入力（「2024-04-01 12:00」「2024/04/01」「04-01 12:00」など）を読む。
 * 足りない所は、開始なら最小、終了なら最大で埋める（終了の「12:00」は 12:00:59.999 まで含む）。
 */
export function parseBound(text: string, edge: 'start' | 'end', withYear: boolean): RangeBound {
  const value = text.trim();
  if (value === '') return { ok: true, key: null };
  const m = /^(?:(\d{4})[-/])?(\d{1,2})[-/](\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2})(?:[.,](\d{1,3}))?)?)?$/.exec(value);
  if (!m) {
    return { ok: false, message: `「${value}」を時刻として読めませんでした。「2024-04-01 12:00:00」や「2024/04/01 12:00」の形で入れてください。` };
  }
  if (withYear && !m[1]) return { ok: false, message: `「${value}」に年がありません。「2024-04-01 12:00」のように年から入れてください。` };
  const max = edge === 'end';
  const stamp: Stamp = {
    year: m[1] ? Number(m[1]) : null,
    month: Number(m[2]),
    day: Number(m[3]),
    hour: m[4] !== undefined ? Number(m[4]) : max ? 23 : 0,
    minute: m[5] !== undefined ? Number(m[5]) : max ? 59 : 0,
    second: m[6] !== undefined ? Number(m[6]) : max ? 59 : 0,
    ms: m[7] !== undefined ? fraction(m[7]) : max ? 999 : 0,
  };
  if (stamp.month < 1 || stamp.month > 12 || stamp.day < 1 || stamp.day > 31 || stamp.hour > 23 || stamp.minute > 59 || stamp.second > 59) {
    return { ok: false, message: `「${value}」は無い時刻です。月・日・時・分・秒を確かめてください。` };
  }
  return { ok: true, key: stampKey(stamp, withYear) };
}

// ---- レベル ----

export type LevelId = 'FATAL' | 'ERROR' | 'WARN' | 'INFO' | 'DEBUG' | 'TRACE';

export const LEVELS: readonly LevelId[] = ['FATAL', 'ERROR', 'WARN', 'INFO', 'DEBUG', 'TRACE'];

const LEVEL_WORDS: Readonly<Record<string, LevelId>> = {
  FATAL: 'FATAL',
  CRITICAL: 'FATAL',
  CRIT: 'FATAL',
  EMERG: 'FATAL',
  ALERT: 'FATAL',
  SEVERE: 'ERROR',
  ERROR: 'ERROR',
  ERR: 'ERROR',
  WARN: 'WARN',
  WARNING: 'WARN',
  INFO: 'INFO',
  NOTICE: 'INFO',
  DEBUG: 'DEBUG',
  FINE: 'DEBUG',
  TRACE: 'TRACE',
  FINEST: 'TRACE',
};

const LEVEL_REGEX = new RegExp(`\\b(${Object.keys(LEVEL_WORDS).join('|')})\\b`, 'i');

/** 行の中で最初に出てくるレベルの語。syslog の err・crit、Java の SEVERE なども読む。 */
export function levelOf(line: string): LevelId | null {
  const m = LEVEL_REGEX.exec(line);
  return m ? LEVEL_WORDS[m[1].toUpperCase()] : null;
}

// ---- 絞り込み ----

export interface FilterOptions {
  /** 含む言葉（どれか 1 つに合えばよい）。空なら言葉では選ばない。 */
  include: readonly string[];
  /** 除く言葉（どれか 1 つに合えば除く）。 */
  exclude: readonly string[];
  mode: 'word' | 'regex';
  ignoreCase: boolean;
  /** 合った件の前後に足す行の数。 */
  context: number;
  /** 選ぶレベル。空ならレベルでは選ばない。 */
  levels: readonly LevelId[];
  from: string;
  to: string;
  /** 時刻の形。auto なら判定する。none なら時刻を見ない（1 行を 1 件とする）。 */
  format: TimeFormatId | 'auto' | 'none';
}

export interface OutputLine {
  /** 何行目か（1 から）。 */
  no: number;
  text: string;
  /** 条件に合った件の行なら true、前後に足した行なら false。 */
  hit: boolean;
}

export type FilterResult =
  | { ok: false; message: string }
  | {
      ok: true;
      format: TimeFormatId | null;
      totalLines: number;
      totalEntries: number;
      matchedEntries: number;
      /** 区切りで分けた、取り出した行の塊。 */
      blocks: OutputLine[][];
      levelCounts: Record<LevelId, number>;
    };

interface Entry {
  start: number;
  end: number;
  key: number | null;
  level: LevelId | null;
}

/** 改行で分ける。最後の改行の後ろの空の行は数えない。 */
export function splitLines(text: string): string[] {
  const lines = text.split(/\r\n|\n|\r/);
  if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
  return lines;
}

function buildMatcher(terms: readonly string[], options: FilterOptions): ((text: string) => boolean) | { error: string } | null {
  const list = terms.filter((t) => t !== '');
  if (list.length === 0) return null;
  if (options.mode === 'regex') {
    const regexes: RegExp[] = [];
    for (const term of list) {
      try {
        regexes.push(new RegExp(term, options.ignoreCase ? 'i' : ''));
      } catch (error) {
        return { error: `正規表現「${term}」: ${explainError(error)}` };
      }
    }
    return (text) => regexes.some((r) => r.test(text));
  }
  const needles = options.ignoreCase ? list.map((t) => t.toLowerCase()) : list;
  return options.ignoreCase ? (text) => needles.some((n) => text.toLowerCase().includes(n)) : (text) => needles.some((n) => text.includes(n));
}

export function filterLog(lines: readonly string[], options: FilterOptions): FilterResult {
  const formatId = options.format === 'none' ? null : options.format === 'auto' ? detectTimeFormat(lines) : options.format;
  const format = formatId ? timeFormat(formatId) : null;
  const withYear = formatId !== 'syslog';

  const include = buildMatcher(options.include, options);
  const exclude = buildMatcher(options.exclude, options);
  if (include && 'error' in include) return { ok: false, message: include.error };
  if (exclude && 'error' in exclude) return { ok: false, message: exclude.error };
  const includes = typeof include === 'function' ? include : null;
  const excludes = typeof exclude === 'function' ? exclude : null;

  const from = parseBound(options.from, 'start', withYear);
  const to = parseBound(options.to, 'end', withYear);
  if (!from.ok) return { ok: false, message: `開始: ${from.message}` };
  if (!to.ok) return { ok: false, message: `終了: ${to.message}` };
  if ((from.key !== null || to.key !== null) && !format) {
    return { ok: false, message: '行の頭に時刻が見つからないため、時刻の範囲では選べません。時刻の形を選び直すか、範囲を空にしてください。' };
  }

  // 1 件のまとまりに分ける。時刻で始まる行が新しい件の始まりで、時刻の無い行は前の件の続き（スタックトレースなど）。
  const entries: Entry[] = [];
  for (let i = 0; i < lines.length; i++) {
    const m = format ? format.regex.exec(lines[i]) : null;
    if (m || !format || entries.length === 0) {
      entries.push({ start: i, end: i, key: m && format ? stampKey(format.read(m), withYear) : null, level: levelOf(lines[i]) });
    } else {
      entries[entries.length - 1].end = i;
    }
  }

  const levelCounts = Object.fromEntries(LEVELS.map((l) => [l, 0])) as Record<LevelId, number>;
  const levels = new Set(options.levels);
  const ranges: [number, number][] = [];
  const hitLines = new Set<number>();
  let matched = 0;
  for (const entry of entries) {
    if (entry.level) levelCounts[entry.level]++;
    if (levels.size > 0 && (!entry.level || !levels.has(entry.level))) continue;
    if (from.key !== null && (entry.key === null || entry.key < from.key)) continue;
    if (to.key !== null && (entry.key === null || entry.key > to.key)) continue;
    if (includes || excludes) {
      const text = entry.start === entry.end ? lines[entry.start] : lines.slice(entry.start, entry.end + 1).join('\n');
      if (includes && !includes(text)) continue;
      if (excludes && excludes(text)) continue;
    }
    matched++;
    for (let i = entry.start; i <= entry.end; i++) hitLines.add(i);
    const start = Math.max(0, entry.start - options.context);
    const end = Math.min(lines.length - 1, entry.end + options.context);
    const last = ranges[ranges.length - 1];
    // 前の塊と重なるか接していれば、1 つの塊にまとめる。
    if (last && start <= last[1] + 1) last[1] = Math.max(last[1], end);
    else ranges.push([start, end]);
  }

  const blocks = ranges.map(([start, end]) => {
    const block: OutputLine[] = [];
    for (let i = start; i <= end; i++) block.push({ no: i + 1, text: lines[i], hit: hitLines.has(i) });
    return block;
  });
  return { ok: true, format: formatId, totalLines: lines.length, totalEntries: entries.length, matchedEntries: matched, blocks, levelCounts };
}

/** 取り出した結果を文字にする。塊の間に「--」の行を入れる（grep の -C と同じ形）。 */
export function formatBlocks(blocks: readonly OutputLine[][], lineNumbers: boolean, newline: '\n' | '\r\n' = '\n'): string {
  const parts = blocks.map((block) =>
    block.map((line) => (lineNumbers ? `${line.no}${line.hit ? ':' : '-'}${line.text}` : line.text)).join(newline),
  );
  return parts.length === 0 ? '' : parts.join(`${newline}--${newline}`) + newline;
}
