import { optBoolean, optString, type OptionValues, type TextResult, type TextTool } from '../types';

// CSV・TSV と Markdown の表を相互に変換する。CSV は RFC 4180 の形（引用符で囲んだ値、"" で表す引用符、値の中の改行）を読む。
// Excel からコピーした表はタブ区切りで、改行を含むセルは引用符で囲まれるので、同じ読み方で読める。

type Delimiter = ',' | '\t';

// ---- 表示の幅（Markdown の列をそろえるため） ----

const segmenter = new Intl.Segmenter('ja', { granularity: 'grapheme' });

// ○ × ※ ① ─ α などは、日本語のフォントでは全角で表示されるので 2 と数える。
const AMBIGUOUS_WIDE: readonly (readonly [number, number])[] = [
  [0x00a7, 0x00a8], [0x00b0, 0x00b1], [0x00b4, 0x00b4], [0x00b6, 0x00b6], [0x00d7, 0x00d7], [0x00f7, 0x00f7],
  [0x0391, 0x03c9], [0x0401, 0x0451], [0x2010, 0x2026], [0x2030, 0x2033], [0x203b, 0x203b], [0x2100, 0x2199],
  [0x21d2, 0x21d4], [0x2200, 0x22ff], [0x2312, 0x2312], [0x2460, 0x24ff], [0x2500, 0x257f], [0x25a0, 0x25ff],
  [0x2605, 0x2606], [0x2640, 0x2642], [0x266a, 0x266f],
];

function isWide(cp: number): boolean {
  if (cp < 0xa7) return false;
  if (AMBIGUOUS_WIDE.some(([from, to]) => cp >= from && cp <= to)) return true;
  return (
    (cp >= 0x1100 && cp <= 0x115f) ||
    (cp >= 0x2e80 && cp <= 0x303e) ||
    (cp >= 0x3041 && cp <= 0x33ff) ||
    (cp >= 0x3400 && cp <= 0x4dbf) ||
    (cp >= 0x4e00 && cp <= 0x9fff) ||
    (cp >= 0xa000 && cp <= 0xa4cf) ||
    (cp >= 0xac00 && cp <= 0xd7a3) ||
    (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0xfe30 && cp <= 0xfe4f) ||
    (cp >= 0xff00 && cp <= 0xff60) ||
    (cp >= 0xffe0 && cp <= 0xffe6) ||
    (cp >= 0x1f300 && cp <= 0x1f64f) ||
    (cp >= 0x1f900 && cp <= 0x1f9ff) ||
    (cp >= 0x20000 && cp <= 0x3fffd)
  );
}

function displayWidth(text: string): number {
  if (/^[\x20-\x7e]*$/.test(text)) return text.length;
  let width = 0;
  for (const { segment } of segmenter.segment(text)) {
    if (/\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(segment)) width += 2;
    else if (!/^\p{M}+$/u.test(segment)) width += isWide(segment.codePointAt(0) ?? 0) ? 2 : 1;
  }
  return width;
}

// ---- CSV の読み書き ----

interface CsvRow {
  cells: string[];
  /** 入力の何行目から始まるか（1 から）。値の中に改行があると、行の番号とレコードの番号はずれる。 */
  line: number;
}

function parseCsv(text: string, delimiter: Delimiter): { rows: CsvRow[]; unclosedLine?: number } {
  const rows: CsvRow[] = [];
  let cells: string[] = [];
  let cell = '';
  let quoted = false;
  let atFieldStart = true;
  let line = 1;
  let rowLine = 1;
  let quoteLine = 0;

  const endRow = () => {
    cells.push(cell);
    // 空の行は飛ばす（Excel から貼ると最後に付くことが多い）。
    if (!(cells.length === 1 && cells[0] === '')) rows.push({ cells, line: rowLine });
    cells = [];
    cell = '';
    atFieldStart = true;
  };

  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          quoted = false;
        }
      } else {
        if (c === '\n') line++;
        cell += c;
      }
      continue;
    }
    if (c === '"' && atFieldStart) {
      quoted = true;
      quoteLine = line;
      atFieldStart = false;
    } else if (c === delimiter) {
      cells.push(cell);
      cell = '';
      atFieldStart = true;
    } else if (c === '\r' || c === '\n') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      endRow();
      line++;
      rowLine = line;
    } else {
      cell += c;
      atFieldStart = false;
    }
  }
  if (cell !== '' || cells.length > 0 || quoted) endRow();
  return { rows, unclosedLine: quoted ? quoteLine : undefined };
}

function detectDelimiter(text: string): Delimiter {
  // 最初の行（引用符の外）にタブがあればタブ区切り。Excel から貼った表は、値に 1,000 のようなカンマを含むことが多いため。
  let quoted = false;
  for (const c of text) {
    if (c === '"') quoted = !quoted;
    else if (!quoted && (c === '\n' || c === '\r')) break;
    else if (!quoted && c === '\t') return '\t';
  }
  return ',';
}

function csvCell(value: string, delimiter: Delimiter): string {
  const needsQuote = value.includes(delimiter) || /["\r\n]/.test(value) || /^\s|\s$/.test(value);
  return needsQuote ? `"${value.replace(/"/g, '""')}"` : value;
}

// ---- Markdown の読み書き ----

function splitRow(line: string): string[] {
  let text = line.trim();
  if (text.startsWith('|')) text = text.slice(1);
  if (text.endsWith('|') && !text.endsWith('\\|')) text = text.slice(0, -1);
  const cells: string[] = [];
  let cell = '';
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '\\' && text[i + 1] === '|') {
      cell += '|';
      i++;
    } else if (c === '|') {
      cells.push(cell.trim());
      cell = '';
    } else {
      cell += c;
    }
  }
  cells.push(cell.trim());
  return cells;
}

const hasPipe = (line: string) => /(^|[^\\])\|/.test(line);
const DELIMITER_CELL = /^:?-+:?$/;

/** 文章の中の Markdown の表を探す。見つかった表ごとに、見出しと行を返す。 */
function findMarkdownTables(lines: readonly string[]): { header: string[]; rows: string[][]; line: number }[] {
  const tables: { header: string[]; rows: string[][]; line: number }[] = [];
  for (let i = 0; i + 1 < lines.length; i++) {
    const line = lines[i] ?? '';
    const next = lines[i + 1] ?? '';
    if (!hasPipe(line) || !hasPipe(next)) continue;
    const header = splitRow(line);
    const delimiter = splitRow(next);
    if (delimiter.length !== header.length || !delimiter.every((c) => DELIMITER_CELL.test(c))) continue;
    const table = { header, rows: [] as string[][], line: i + 1 };
    i += 2;
    while (i < lines.length && (lines[i] ?? '').trim() !== '' && hasPipe(lines[i] ?? '')) {
      table.rows.push(splitRow(lines[i] ?? ''));
      i++;
    }
    tables.push(table);
  }
  return tables;
}

const BR = /<br\s*\/?>/gi;

function markdownCell(value: string): string {
  return value.trim().replace(/\|/g, '\\|').replace(/\r\n|\r|\n/g, '<br>');
}

function renderMarkdown(header: readonly string[], rows: readonly (readonly string[])[], aligned: boolean): string {
  const all = [header, ...rows];
  const widths = header.map((_, c) => (aligned ? all.reduce((w, row) => Math.max(w, displayWidth(row[c] ?? '')), 3) : 3));
  const pad = (cell: string, c: number) => (aligned ? cell + ' '.repeat(Math.max(0, (widths[c] ?? 3) - displayWidth(cell))) : cell);
  const line = (cells: readonly string[]) => `| ${cells.map(pad).join(' | ')} |`;
  return [line(header), line(widths.map((w) => '-'.repeat(w))), ...rows.map(line)].join('\n');
}

// ---- ツール ----

const MAX_NOTES = 20;

function toMarkdown(input: string, options: OptionValues): TextResult {
  const choice = optString(options, 'delimiter');
  const text = input.replace(/^﻿/, '');
  const delimiter: Delimiter = choice === 'tab' ? '\t' : choice === 'comma' ? ',' : detectDelimiter(text);
  const { rows, unclosedLine } = parseCsv(text, delimiter);
  if (rows.length === 0) return { ok: true, output: '' };

  const notes: string[] = [];
  if (choice === 'auto') notes.push(delimiter === '\t' ? 'タブ区切り（TSV）として読みました。' : 'カンマ区切り（CSV）として読みました。');
  if (unclosedLine !== undefined) {
    notes.push(`${unclosedLine} 行目で始まる引用符（"）が閉じていません。最後までを 1 つの値として読みました。引用符の数を確かめてください。`);
  }
  const width = rows.reduce((w, r) => Math.max(w, r.cells.length), 0);
  const expected = rows[0]?.cells.length ?? 0;
  const uneven = rows.filter((r) => r.cells.length !== expected);
  for (const row of uneven.slice(0, MAX_NOTES)) {
    notes.push(`${row.line} 行目は ${row.cells.length} 列です（1 行目は ${expected} 列）。足りないセルは空にしました。`);
  }
  if (uneven.length > MAX_NOTES) notes.push(`列の数がそろわない行は、ほかに ${uneven.length - MAX_NOTES} 行あります。`);

  const cells = rows.map((r) => [...r.cells, ...Array<string>(width - r.cells.length).fill('')].map(markdownCell));
  const firstRowIsHeader = optBoolean(options, 'header');
  // Markdown の表には見出しの行が要るので、見出しにしないときは空の見出しを置く。
  const header = firstRowIsHeader ? (cells[0] ?? []) : Array<string>(width).fill('');
  const body = firstRowIsHeader ? cells.slice(1) : cells;
  return { ok: true, output: renderMarkdown(header, body, optBoolean(options, 'align')), notes };
}

function toCsv(input: string, options: OptionValues): TextResult {
  if (input.trim() === '') return { ok: true, output: '' };
  const tables = findMarkdownTables(input.split(/\r?\n/));
  const table = tables[0];
  if (!table) {
    return {
      ok: false,
      message: 'Markdown の表が見つかりません。見出しの行の次に |---|---| の行がある表を貼ってください。CSV を Markdown にするときは、変換の向きを変えてください。',
    };
  }
  const notes: string[] = [];
  if (tables.length > 1) notes.push(`表が ${tables.length} 個あります。最初の表（${table.line} 行目から）だけを変換しました。`);
  const delimiter: Delimiter = optString(options, 'delimiter') === 'tab' ? '\t' : ',';
  const width = table.rows.reduce((w, r) => Math.max(w, r.length), table.header.length);
  const uneven = table.rows.filter((r) => r.length !== table.header.length).length;
  if (uneven > 0) notes.push(`見出しと列の数が違う行が ${uneven} 行あります。足りないセルは空にしました。`);

  const records = optBoolean(options, 'header') ? [table.header, ...table.rows] : table.rows;
  const output = records
    .map((row) =>
      Array.from({ length: width }, (_, c) => csvCell((row[c] ?? '').replace(BR, '\n'), delimiter)).join(delimiter),
    )
    .join('\n');
  return { ok: true, output, notes };
}

function run(input: string, options: OptionValues): TextResult {
  if (input === '') return { ok: true, output: '' };
  return optString(options, 'direction') === 'to-csv' ? toCsv(input, options) : toMarkdown(input, options);
}

export const tool: TextTool = {
  slug: 'csv-markdown',
  name: 'CSV と Markdown の表の変換',
  summary:
    'CSV・TSV（Excel からコピーした表）を Markdown の表に、Markdown の表を CSV・TSV にします。引用符で囲んだ値、値の中の改行（<br> にします）とカンマ、| を正しく扱います。',
  category: 'text',
  input: { label: '変換する表', placeholder: '顧客ID,顧客名,備考\n1,山田商事,"大口, 要確認"\n2,鈴木工業,"担当変更\n4 月から"' },
  options: [
    {
      kind: 'select',
      id: 'direction',
      label: '変換の向き',
      choices: [
        { value: 'to-markdown', label: 'CSV・TSV を Markdown に' },
        { value: 'to-csv', label: 'Markdown を CSV・TSV に' },
      ],
      default: 'to-markdown',
    },
    {
      kind: 'select',
      id: 'delimiter',
      label: '区切り',
      choices: [
        { value: 'auto', label: '入力から決める（タブがあれば TSV）' },
        { value: 'comma', label: 'カンマ（CSV）' },
        { value: 'tab', label: 'タブ（TSV、Excel に貼れる形）' },
      ],
      default: 'auto',
      note: 'Markdown を変換するときは、出す形の区切りです。入力から決めるときはカンマにします。',
    },
    { kind: 'checkbox', id: 'header', label: '1 行目を見出しにする', default: true },
    { kind: 'checkbox', id: 'align', label: 'Markdown の列の幅をそろえる', default: true },
  ],
  output: { label: '変換した表', fileName: 'table.txt' },
  run,
  entries: [
    {
      slug: 'csv-to-markdown',
      title: 'CSV を Markdown の表に変換',
      summary: 'CSV を Markdown の表にします。引用符で囲んだ値のカンマや改行も 1 つのセルとして扱い、改行は <br> にします。タブ区切りを貼っても読めます。',
      preset: { direction: 'to-markdown', delimiter: 'auto', header: true },
    },
    {
      slug: 'excel-to-markdown-table',
      title: 'Excel からコピーした表を Markdown にする',
      summary: 'Excel のセルを選んでコピーし、そのまま貼ると Markdown の表になります。セルの中の改行も <br> にして 1 つのセルに収めます。',
      preset: { direction: 'to-markdown', delimiter: 'tab', header: true },
    },
    {
      slug: 'markdown-to-csv',
      title: 'Markdown の表を CSV に変換',
      summary: 'Markdown の表を CSV にします。<br> は値の中の改行に、\\| は | に戻し、カンマや改行を含む値は引用符で囲みます。',
      preset: { direction: 'to-csv', delimiter: 'comma', header: true },
    },
    {
      slug: 'markdown-to-excel',
      title: 'Markdown の表を Excel に貼れる形にする',
      summary: 'Markdown の表をタブ区切りにします。結果をコピーして Excel のセルに貼ると、列に分かれて入ります。',
      preset: { direction: 'to-csv', delimiter: 'tab', header: true },
    },
  ],
};
