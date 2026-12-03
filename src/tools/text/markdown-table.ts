import { optBoolean, optNumber, optString, type OptionValues, type TextResult, type TextTool } from '../types';

// 文章の中の Markdown の表（見出しの行と |---| の行で始まるもの）を見つけて整える。表でない行とコードブロックの中は変えない。

type Align = 'none' | 'left' | 'center' | 'right';

interface Table {
  /** 入力の何行目から始まるか（1 から）。 */
  line: number;
  indent: string;
  header: string[];
  aligns: Align[];
  rows: string[][];
}

// ---- 表示の幅 ----
// 等幅のフォントで列をそろえるため、全角（東アジアの広い文字）と絵文字を 2、それ以外を 1 と数える。

const segmenter = new Intl.Segmenter('ja', { granularity: 'grapheme' });

// ○ × ※ ① ─ α などは、Unicode では幅の決まらない文字（East Asian Ambiguous）。
// 日本語のフォント（BIZ UD ゴシックなど）では全角で表示されるので、Shift_JIS で全角になる範囲を 2 と数える。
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
    else if (/^\p{M}+$/u.test(segment)) width += 0;
    else width += isWide(segment.codePointAt(0) ?? 0) ? 2 : 1;
  }
  return width;
}

// ---- 読み取り ----

/** 行をセルに分ける。\| はセルの区切りではなく、セルの中の | として残す。 */
function splitRow(line: string): string[] {
  let text = line.trim();
  if (text.startsWith('|')) text = text.slice(1);
  if (text.endsWith('|') && !text.endsWith('\\|')) text = text.slice(0, -1);
  const cells: string[] = [];
  let cell = '';
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '\\' && text[i + 1] === '|') {
      cell += '\\|';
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

function alignOf(cell: string): Align {
  const left = cell.startsWith(':');
  const right = cell.endsWith(':');
  return left && right ? 'center' : left ? 'left' : right ? 'right' : 'none';
}

type Piece = { kind: 'text'; line: string } | { kind: 'table'; table: Table };

function findTables(lines: readonly string[]): Piece[] {
  const pieces: Piece[] = [];
  let fence: string | undefined;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? '';
    const fenceMark = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
    if (fenceMark && (fence === undefined || fenceMark.startsWith(fence))) {
      fence = fence === undefined ? fenceMark.slice(0, 3) : undefined;
      pieces.push({ kind: 'text', line });
      continue;
    }
    const next = lines[i + 1];
    if (fence === undefined && next !== undefined && hasPipe(line) && hasPipe(next)) {
      const header = splitRow(line);
      const delimiter = splitRow(next);
      if (delimiter.length === header.length && delimiter.every((c) => DELIMITER_CELL.test(c))) {
        const table: Table = { line: i + 1, indent: /^\s*/.exec(line)?.[0] ?? '', header, aligns: delimiter.map(alignOf), rows: [] };
        i += 2;
        while (i < lines.length && (lines[i] ?? '').trim() !== '' && hasPipe(lines[i] ?? '')) {
          table.rows.push(splitRow(lines[i] ?? ''));
          i++;
        }
        i--;
        pieces.push({ kind: 'table', table });
        continue;
      }
    }
    pieces.push({ kind: 'text', line });
  }
  return pieces;
}

// ---- 設定 ----

/** 「3,1,2」「1-3,5」を、1 から数えた列の番号の並びにする。 */
function parseColumns(text: string): number[] | undefined {
  const columns: number[] = [];
  for (const token of text.normalize('NFKC').split(/[,、\s]+/).filter((t) => t !== '')) {
    const range = /^(\d+)-(\d+)$/.exec(token);
    if (range) {
      const [a, b] = [Number(range[1]), Number(range[2])];
      if (a < 1 || b < 1) return undefined;
      for (let c = a; a <= b ? c <= b : c >= b; c += a <= b ? 1 : -1) columns.push(c);
    } else if (/^\d+$/.test(token) && Number(token) >= 1) {
      columns.push(Number(token));
    } else {
      return undefined;
    }
  }
  return columns;
}

const NUMBER = /^[-+]?[¥$￥]?\d[\d,]*(?:\.\d+)?%?$|^[-+]?\.\d+$/;
const numberOf = (cell: string) => Number(cell.replace(/[,¥$￥%]/g, ''));

function sortRows(rows: string[][], column: number, descending: boolean): string[][] {
  const values = rows.map((row) => row[column] ?? '');
  const numeric = values.some((v) => v !== '') && values.every((v) => v === '' || NUMBER.test(v));
  const sign = descending ? -1 : 1;
  // 文字の比べ方は文字コードの順。端末の言語の設定で順番が変わらないように、localeCompare は使わない。
  return rows
    .map((row, index) => ({ row, index, value: row[column] ?? '' }))
    .sort((a, b) => {
      // 空のセルは、昇順でも降順でも最後に置く。
      if (a.value === '' || b.value === '') return a.value === b.value ? a.index - b.index : a.value === '' ? 1 : -1;
      const diff = numeric ? numberOf(a.value) - numberOf(b.value) : a.value < b.value ? -1 : a.value > b.value ? 1 : 0;
      return diff === 0 ? a.index - b.index : sign * diff;
    })
    .map((item) => item.row);
}

// ---- 出力 ----

function padCell(cell: string, width: number, align: Align): string {
  const space = width - displayWidth(cell);
  if (space <= 0) return cell;
  if (align === 'right') return ' '.repeat(space) + cell;
  if (align === 'center') return ' '.repeat(Math.floor(space / 2)) + cell + ' '.repeat(Math.ceil(space / 2));
  return cell + ' '.repeat(space);
}

function delimiterCell(align: Align, width: number): string {
  const w = Math.max(width, 3);
  switch (align) {
    case 'left':
      return `:${'-'.repeat(w - 1)}`;
    case 'right':
      return `${'-'.repeat(w - 1)}:`;
    case 'center':
      return `:${'-'.repeat(w - 2)}:`;
    case 'none':
      return '-'.repeat(w);
  }
}

function renderTable(table: Table, aligned: boolean): string[] {
  const all = [table.header, ...table.rows];
  const widths = table.header.map((_, c) => (aligned ? all.reduce((w, row) => Math.max(w, displayWidth(row[c] ?? '')), 3) : 3));
  const line = (cells: readonly string[]) =>
    `${table.indent}| ${cells.map((cell, c) => (aligned ? padCell(cell, widths[c] ?? 3, table.aligns[c] ?? 'none') : cell)).join(' | ')} |`;
  return [
    line(table.header),
    line(table.aligns.map((align, c) => delimiterCell(align, aligned ? (widths[c] ?? 3) : 3))),
    ...table.rows.map(line),
  ];
}

// ---- ツール ----

function run(input: string, options: OptionValues): TextResult {
  if (input === '') return { ok: true, output: '' };
  const columnsText = optString(options, 'columns').trim();
  const columns = columnsText === '' ? undefined : parseColumns(columnsText);
  if (columnsText !== '' && (columns === undefined || columns.length === 0)) {
    return { ok: false, message: `列の指定「${columnsText}」を読めません。3,1,2 や 1-3,5 のように、1 から数えた列の番号で書いてください。` };
  }
  const sortOrder = optString(options, 'sortOrder');
  const sortColumn = Math.floor(optNumber(options, 'sortColumn'));
  const aligned = optBoolean(options, 'align');

  const notes: string[] = [];
  const pieces = findTables(input.split(/\r?\n/));
  const out: string[] = [];
  let count = 0;
  for (const piece of pieces) {
    if (piece.kind === 'text') {
      out.push(piece.line);
      continue;
    }
    count++;
    const name = `表 ${count}（${piece.table.line} 行目から）`;
    const table = { ...piece.table };

    // 列の数を、いちばん多い行に合わせる。見出しより多いセルも消さずに残す。
    const width = table.rows.reduce((w, r) => Math.max(w, r.length), table.header.length);
    const longRows = table.rows.filter((r) => r.length > table.header.length).length;
    const shortRows = table.rows.filter((r) => r.length < width).length;
    if (longRows > 0) notes.push(`${name}: 見出しより列の多い行が ${longRows} 行あるので、見出しに空の列を足しました。`);
    if (shortRows > 0) notes.push(`${name}: 列の足りない ${shortRows} 行に、空のセルを足しました。`);
    const fill = (row: string[], fillWith: string) => [...row, ...Array<string>(width - row.length).fill(fillWith)];
    table.header = fill(table.header, '');
    table.aligns = [...table.aligns, ...Array<Align>(width - table.aligns.length).fill('none')];
    table.rows = table.rows.map((r) => fill(r, ''));

    if (sortOrder !== 'none') {
      if (sortColumn < 1 || sortColumn > width) notes.push(`${name}: ${sortColumn} 列目が無いので、並べ替えていません。`);
      else table.rows = sortRows(table.rows, sortColumn - 1, sortOrder === 'desc');
    }
    if (columns) {
      const missing = columns.filter((c) => c > width);
      if (missing.length > 0) notes.push(`${name}: ${missing.join('・')} 列目は無いので、飛ばしました（この表は ${width} 列です）。`);
      const picked = columns.filter((c) => c <= width).map((c) => c - 1);
      if (picked.length === 0) {
        notes.push(`${name}: 残す列が無いので、元のまま出しました。`);
      } else {
        const pick = <T>(row: readonly T[]) => picked.map((c) => row[c] as T);
        table.header = pick(table.header);
        table.aligns = pick(table.aligns);
        table.rows = table.rows.map(pick);
      }
    }
    // 行の多い表を push(...rows) で足すと、引数の数の上限を超えるので 1 行ずつ足す。
    for (const row of renderTable(table, aligned)) out.push(row);
  }
  if (count === 0) notes.push('Markdown の表（見出しの行と |---| の行）が見つからないので、そのまま返しました。');
  return { ok: true, output: out.join('\n'), notes };
}

export const tool: TextTool = {
  slug: 'markdown-table',
  name: 'Markdown の表の整形',
  summary:
    'Markdown の表の列の幅を、全角を 2 文字分として数えてそろえます。寄せ（:---:）はそのまま残し、列の入れ替えと削除、行の並べ替えもできます。表でない行は変えません。',
  category: 'text',
  input: { label: 'Markdown（表の前後の文章ごと貼れます）', placeholder: '| 項目 | 型 | 必須 |\n|---|:---:|---|\n| 顧客ID | INT | ○ |\n| 顧客名 | VARCHAR(100) | ○ |' },
  options: [
    { kind: 'checkbox', id: 'align', label: '列の幅をそろえる', default: true },
    {
      kind: 'text',
      id: 'columns',
      label: '残す列と並び',
      default: '',
      placeholder: '3,1,2',
      note: '1 から数えた列の番号を、出したい順に並べます。書かなかった列は消えます。空なら全部の列をそのまま出します。',
    },
    {
      kind: 'select',
      id: 'sortOrder',
      label: '行の並べ替え',
      choices: [
        { value: 'none', label: '並べ替えない' },
        { value: 'asc', label: '小さい順（昇順）' },
        { value: 'desc', label: '大きい順（降順）' },
      ],
      default: 'none',
    },
    {
      kind: 'number',
      id: 'sortColumn',
      label: '並べ替えに使う列の番号',
      default: 1,
      min: 1,
      max: 100,
      note: '元の表で何列目かを書きます。列の値がすべて数なら数の大きさで、そうでなければ文字コードの順で並べます。',
    },
  ],
  output: { label: '整形した Markdown', fileName: 'table.md' },
  run,
  entries: [
    {
      slug: 'align',
      title: 'Markdown の表の幅をそろえる',
      summary: '日本語の入った表でも、全角を 2 文字分として数えて縦の線をそろえます。README や設計書の差分が読みやすくなります。',
      preset: { align: true, columns: '', sortOrder: 'none' },
    },
    {
      slug: 'sort-rows',
      title: 'Markdown の表の行を並べ替える',
      summary: '1 列目の値で、表の行を昇順に並べ替えます。列の番号と向きは設定で変えられます。',
      preset: { align: true, sortOrder: 'asc', sortColumn: 1 },
    },
    {
      slug: 'compact',
      title: 'Markdown の表の余分な空白を詰める',
      summary: '幅をそろえるための空白を取り、| a | b | の形に詰めます。AI に貼る文字数を減らしたいときや、差分を小さくしたいときに使います。',
      preset: { align: false, columns: '', sortOrder: 'none' },
    },
  ],
};
