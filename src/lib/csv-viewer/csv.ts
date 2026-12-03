// CSV・TSV を読み、列を選ぶ・並べ替える・絞り込む・書き出す。
// 値はすべて文字のまま扱う。先頭の 0（00123）や長い数字（口座番号、JAN コード）を数に直して壊さないため。

export type Delimiter = ',' | '\t' | ';' | '|';

export const DELIMITERS: readonly { value: Delimiter; label: string }[] = [
  { value: ',', label: 'カンマ（CSV）' },
  { value: '\t', label: 'タブ（TSV）' },
  { value: ';', label: 'セミコロン' },
  { value: '|', label: '縦棒（|）' },
];

export function isDelimiter(value: unknown): value is Delimiter {
  return DELIMITERS.some((d) => d.value === value);
}

export function delimiterLabel(value: Delimiter): string {
  return DELIMITERS.find((d) => d.value === value)?.label ?? value;
}

const QUOTE = 0x22;
const CR = 0x0d;
const LF = 0x0a;

export interface ParsedCsv {
  rows: string[][];
  /** 引用符が閉じないまま終わった行の番号（1 から）。無ければ null。 */
  unclosedQuoteAt: number | null;
}

/**
 * RFC 4180 の形で読む。引用符の中の区切り文字・改行・"" を正しく扱う。
 * 改行は CRLF・LF・CR のどれでもよい。最後の改行の後の空行は数えない。
 */
export function parseCsv(text: string, delimiter: Delimiter): ParsedCsv {
  const rows: string[][] = [];
  const d = delimiter.charCodeAt(0);
  const n = text.length;
  let row: string[] = [];
  let i = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  let unclosedQuoteAt: number | null = null;

  while (i < n) {
    let value: string;
    if (text.charCodeAt(i) === QUOTE) {
      // 引用符で囲まれた値。"" は " 1 つ。
      const startRow = rows.length + 1;
      let parts = '';
      let from = i + 1;
      for (;;) {
        const close = text.indexOf('"', from);
        if (close < 0) {
          parts += text.slice(from);
          i = n;
          unclosedQuoteAt ??= startRow;
          break;
        }
        parts += text.slice(from, close);
        if (text.charCodeAt(close + 1) === QUOTE) {
          parts += '"';
          from = close + 2;
          continue;
        }
        i = close + 1;
        break;
      }
      // 閉じ引用符の後ろに、区切りまでの文字がはみ出していればそのまま足す（Excel と同じ寛容な読み方）。
      let end = i;
      while (end < n) {
        const c = text.charCodeAt(end);
        if (c === d || c === CR || c === LF) break;
        end++;
      }
      value = parts + text.slice(i, end);
      i = end;
    } else {
      let end = i;
      while (end < n) {
        const c = text.charCodeAt(end);
        if (c === d || c === CR || c === LF) break;
        end++;
      }
      value = text.slice(i, end);
      i = end;
    }
    row.push(value);

    if (i >= n) break;
    const c = text.charCodeAt(i);
    if (c === d) {
      i++;
      // 最後の区切り文字の後ろには、空の値が 1 つある。
      if (i >= n) row.push('');
      continue;
    }
    // 改行
    if (text.charCodeAt(i) === CR) i++;
    if (text.charCodeAt(i) === LF) i++;
    rows.push(row);
    row = [];
  }
  if (row.length > 0) rows.push(row);
  return { rows, unclosedQuoteAt };
}

/** 先頭の行を見て、区切り文字を決める。行ごとの数がそろい、数が多いものを選ぶ。 */
export function detectDelimiter(text: string): Delimiter {
  const sample = text.slice(0, 64 * 1024);
  const lines = sample.split(/\r\n|\n|\r/).filter((l) => l !== '').slice(0, 20);
  if (lines.length === 0) return ',';
  let best: Delimiter = ',';
  let bestScore = 0;
  for (const { value } of DELIMITERS) {
    // 引用符の中は数えない。
    const counts = lines.map((line) => line.replace(/"[^"]*"/g, '').split(value).length - 1);
    const first = counts[0];
    if (first === 0) continue;
    const same = counts.filter((c) => c === first).length;
    const score = same * 1000 + first;
    if (score > bestScore) {
      bestScore = score;
      best = value;
    }
  }
  return best;
}

export interface Table {
  /** 見出しの行。見出しが無いときは「列1」「列2」…。 */
  header: string[];
  /** 見出しを除いたデータの行。 */
  body: string[][];
  /** 一番長い行の列の数。 */
  width: number;
  /** 見出しの行は何行目か（1 から）。見出しが無ければ 0。 */
  headerLine: number;
  /** 列の数の基準。見出しの行（見出しが無ければ最初の行）の列の数。 */
  expectedWidth: number;
}

export function toTable(rows: readonly string[][], hasHeader: boolean): Table {
  const width = rows.reduce((max, r) => Math.max(max, r.length), 0);
  const first = hasHeader ? (rows[0] ?? []) : [];
  const header = Array.from({ length: width }, (_, i) => (first[i] !== undefined && first[i] !== '' ? first[i] : `列${i + 1}`));
  return { header, body: hasHeader ? rows.slice(1) : rows.slice(), width, headerLine: hasHeader ? 1 : 0, expectedWidth: rows[0]?.length ?? 0 };
}

export interface RaggedRow {
  /** ファイルの中の行の番号（1 から、見出しを含む）。値の中の改行は数えない。 */
  line: number;
  columns: number;
}

/** 列の数が、見出し（見出しが無ければ 1 行目）とそろわない行。 */
export function raggedRows(table: Table): RaggedRow[] {
  const rows: RaggedRow[] = [];
  table.body.forEach((row, i) => {
    if (row.length !== table.expectedWidth) rows.push({ line: i + table.headerLine + 1, columns: row.length });
  });
  return rows;
}

export type SortAs = 'text' | 'number';

export interface ViewOptions {
  /** 出す列の番号（0 から）を、出す順に。 */
  columns: readonly number[];
  /** この文字を含む行だけ。空なら絞り込まない。英字の大小は区別しない。 */
  filter: string;
  /** 絞り込みに使う列。-1 ならすべての列。 */
  filterColumn: number;
  /** 合わない行を残す（含まない行だけ）。 */
  filterExclude?: boolean;
  sort: { column: number; descending: boolean; as: SortAs } | null;
  /** 列の数がそろわない行だけを出す。 */
  onlyRagged?: boolean;
}

/** 数として比べるときの値。「1,234」「-5」「3.14」「１２３」を読む。読めなければ null。 */
export function numericValue(value: string): number | null {
  const half = value.trim().replace(/[０-９．－，]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).replaceAll(',', '');
  if (!/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(half)) return null;
  return Number(half);
}

/** 絞り込みと並べ替えの結果を、データの行の番号（table.body の添字）の並びで返す。 */
export function viewRows(table: Table, options: ViewOptions): number[] {
  let indexes = table.body.map((_, i) => i);

  if (options.onlyRagged) {
    const ragged = new Set(raggedRows(table).map((r) => r.line - table.headerLine - 1));
    indexes = indexes.filter((i) => ragged.has(i));
  }

  const needle = options.filter.toLowerCase();
  if (needle !== '') {
    const col = options.filterColumn;
    const hit = (row: readonly string[]): boolean =>
      col >= 0 ? (row[col] ?? '').toLowerCase().includes(needle) : row.some((v) => v.toLowerCase().includes(needle));
    indexes = indexes.filter((i) => hit(table.body[i]) !== Boolean(options.filterExclude));
  }

  const sort = options.sort;
  if (sort) {
    const col = sort.column;
    const sign = sort.descending ? -1 : 1;
    if (sort.as === 'number') {
      // 数として読めない値は、昇順でも降順でも最後に置く。
      const keys = new Map(indexes.map((i) => [i, numericValue(table.body[i][col] ?? '')]));
      indexes.sort((a, b) => {
        const x = keys.get(a) ?? null;
        const y = keys.get(b) ?? null;
        if (x === null || y === null) return x === y ? a - b : x === null ? 1 : -1;
        return x === y ? a - b : (x - y) * sign;
      });
    } else {
      // 文字の符号の順に比べる。ロケールでの比較は数十万行で遅いため使わない。
      indexes.sort((a, b) => {
        const x = table.body[a][col] ?? '';
        const y = table.body[b][col] ?? '';
        return x === y ? a - b : (x < y ? -1 : 1) * sign;
      });
    }
  }
  return indexes;
}

/** 選んだ列だけの行にする。先頭は見出しの行。 */
export function project(table: Table, indexes: readonly number[], columns: readonly number[], withHeader: boolean): string[][] {
  const out: string[][] = withHeader ? [columns.map((c) => table.header[c] ?? '')] : [];
  for (const i of indexes) {
    const row = table.body[i];
    out.push(columns.map((c) => row[c] ?? ''));
  }
  return out;
}

/** CSV・TSV の文字にする。区切り文字・引用符・改行を含む値は引用符で囲む。 */
export function formatCsv(rows: readonly (readonly string[])[], delimiter: Delimiter, newline: '\r\n' | '\n'): string {
  const quote = (value: string): string =>
    value.includes(delimiter) || value.includes('"') || value.includes('\n') || value.includes('\r') ? `"${value.replaceAll('"', '""')}"` : value;
  let out = '';
  for (const row of rows) out += row.map(quote).join(delimiter) + newline;
  return out;
}
