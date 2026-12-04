// Excel からコピーした表（タブ区切り）、CSV、Markdown の表を、同じ形の行の並びにする。
// CSV の読み方は csv-viewer と同じ関数を使う（引用符で囲んだ値の中の区切り・改行・"" を読む）。
import { parseCsv } from '../csv-viewer/csv';

export type TableFormat = 'tsv' | 'csv' | 'markdown';

export interface PastedRow {
  cells: string[];
  /** 何件目の行か（1 から、空の行も数える）。値の中に改行が無ければ、入力の行の番号と同じ。 */
  line: number;
}

export interface PastedTable {
  format: TableFormat;
  /** 空の行を除いた行。 */
  rows: PastedRow[];
  /** 引用符が閉じないまま終わった行の番号。無ければ null。 */
  unclosedQuoteAt: number | null;
}

export const FORMAT_LABELS: Readonly<Record<TableFormat, string>> = {
  tsv: 'タブ区切り（Excel からコピーした表）',
  csv: 'カンマ区切り（CSV）',
  markdown: 'Markdown の表',
};

const DELIMITER_ROW = /^\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?$/;

function isMarkdown(lines: readonly string[]): boolean {
  const filled = lines.filter((l) => l.trim() !== '');
  return (filled[0] ?? '').trim().startsWith('|') && DELIMITER_ROW.test((filled[1] ?? '').trim());
}

function splitMarkdownRow(line: string): string[] {
  let text = line.trim();
  if (text.startsWith('|')) text = text.slice(1);
  if (text.endsWith('|') && !text.endsWith('\\|')) text = text.slice(0, -1);
  const cells: string[] = [];
  let cell = '';
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '\\' && text[i + 1] === '|') {
      cell += '|';
      i++;
    } else if (text[i] === '|') {
      cells.push(cell.trim());
      cell = '';
    } else {
      cell += text[i];
    }
  }
  cells.push(cell.trim());
  return cells.map((c) => c.replace(/<br\s*\/?>/gi, '\n'));
}

/**
 * 表を読む。format を指定しないときは、Markdown の表の形ならそれとして、先頭の 20 行でタブのある行がカンマのある行以上ならタブ区切り、
 * それ以外はカンマ区切りとして読む。Excel から貼った表は、値に 1,000 のようなカンマを含むことが多いため、タブを先に見る。
 */
export function readPastedTable(text: string, format?: TableFormat): PastedTable {
  const body = text.replace(/^﻿/, '');
  const lines = body.split(/\r\n|\n|\r/);
  const chosen = format ?? (isMarkdown(lines) ? 'markdown' : hasTab(body) ? 'tsv' : 'csv');
  if (chosen === 'markdown') {
    const rows: PastedRow[] = [];
    lines.forEach((line, i) => {
      const trimmed = line.trim();
      if (trimmed === '' || DELIMITER_ROW.test(trimmed)) return;
      rows.push({ cells: splitMarkdownRow(line), line: i + 1 });
    });
    return { format: chosen, rows, unclosedQuoteAt: null };
  }
  const parsed = parseCsv(body, chosen === 'tsv' ? '\t' : ',');
  const rows: PastedRow[] = [];
  parsed.rows.forEach((cells, i) => {
    if (cells.every((c) => c.trim() === '')) return;
    rows.push({ cells, line: i + 1 });
  });
  return { format: chosen, rows, unclosedQuoteAt: parsed.unclosedQuoteAt };
}

/**
 * タブ区切りとして読むか。先頭の 20 行で、タブのある行とカンマのある行（どちらも引用符の外）を数えて決める。
 * 定義書は、タブの無い題名の行から始まることがあるため、1 行目だけでは決めない。
 */
function hasTab(text: string): boolean {
  let quoted = false;
  let lines = 0;
  let tabLines = 0;
  let commaLines = 0;
  let tabInLine = false;
  let commaInLine = false;
  const endLine = () => {
    if (tabInLine) tabLines++;
    if (commaInLine) commaLines++;
    tabInLine = false;
    commaInLine = false;
  };
  for (const c of text) {
    if (c === '"') quoted = !quoted;
    else if (quoted) continue;
    else if (c === '\t') tabInLine = true;
    else if (c === ',') commaInLine = true;
    else if (c === '\n') {
      endLine();
      if (++lines >= 20) break;
    }
  }
  endLine();
  // タブのある行が、カンマのある行より少ないときは、値にタブを含む CSV と見る。
  // Excel から貼った表は、どの行にもタブがあり、1,000 のようなカンマも混ざるので、同じ数ならタブ区切りにする。
  return tabLines > 0 && tabLines >= commaLines;
}
