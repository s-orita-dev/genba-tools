// Excel から読み取った表（SheetGrid）を Markdown の表にする。SheetJS には依存しない。

export interface CellRange {
  top: number;
  left: number;
  bottom: number;
  right: number;
}

/** SheetJS に依存しない、表の中間の形。行と列の番号は A1 を 0 とする。 */
export interface SheetGrid {
  name: string;
  hidden: boolean;
  /** 表示されている文字（日付や数値は書式を当てた後）。行ごとに長さが違ってよい。 */
  rows: string[][];
  merges: CellRange[];
}

export interface MarkdownOptions {
  firstRowIsHeader: boolean;
  /** 結合セルの値を、結合した範囲の全部に入れる。 */
  fillMerged: boolean;
}

const isBlank = (cell: string | undefined): boolean => (cell ?? '').trim() === '';

/** 結合した範囲の残りのセルに、左上のセルの値を入れた行を返す。元の行は変えない。 */
function fillMergedCells(rows: readonly string[][], merges: readonly CellRange[]): string[][] {
  const filled = rows.map((row) => [...row]);
  for (const { top, left, bottom, right } of merges) {
    const value = rows[top]?.[left] ?? '';
    for (let r = top; r <= bottom; r++) {
      const row = (filled[r] ??= []);
      for (let c = left; c <= right; c++) row[c] = value;
    }
  }
  // 結合の範囲で行を伸ばしたとき、間に穴（undefined）ができるので埋める。
  return Array.from(filled, (row) => Array.from(row ?? [], (cell) => cell ?? ''));
}

/** 空の行で区切られた範囲ごとに分ける。前後の空の行はここで落ちる。 */
function splitByBlankRows(rows: readonly string[][]): string[][][] {
  const blocks: string[][][] = [];
  let current: string[][] = [];
  for (const row of rows) {
    if (row.every(isBlank)) {
      if (current.length > 0) blocks.push(current);
      current = [];
    } else {
      current.push(row);
    }
  }
  if (current.length > 0) blocks.push(current);
  return blocks;
}

/** 前後の空の列を落とし、すべての行を同じ列数にそろえる。 */
function trimColumns(block: readonly string[][]): string[][] {
  const width = Math.max(...block.map((row) => row.length));
  const used = (c: number) => block.some((row) => !isBlank(row[c]));
  let left = 0;
  while (left < width && !used(left)) left++;
  let right = width - 1;
  while (right > left && !used(right)) right--;
  return block.map((row) => Array.from({ length: right - left + 1 }, (_, i) => row[left + i] ?? ''));
}

function escapeCell(cell: string): string {
  return cell.replace(/\|/g, '\\|').replace(/\r\n|\r|\n/g, '<br>');
}

const toLine = (cells: readonly string[]): string => `| ${cells.map(escapeCell).join(' | ')} |`;

function blockToTable(block: readonly string[][], firstRowIsHeader: boolean): string {
  const width = block[0]?.length ?? 0;
  // Markdown の表には見出しの行が必要なので、見出しが無いときは空の見出しを置く。
  const [header, body] = firstRowIsHeader ? [block[0] ?? [], block.slice(1)] : [Array<string>(width).fill(''), block];
  const separator = `| ${Array<string>(width).fill('---').join(' | ')} |`;
  return [toLine(header), separator, ...body.map(toLine)].join('\n');
}

/** 1 枚のシートを Markdown の表にする。空の行で区切られた範囲は別々の表になる。空のシートは空文字を返す。 */
export function gridToMarkdown(grid: SheetGrid, options: MarkdownOptions): string {
  const rows = options.fillMerged ? fillMergedCells(grid.rows, grid.merges) : grid.rows;
  return splitByBlankRows(rows)
    .map((block) => blockToTable(trimColumns(block), options.firstRowIsHeader))
    .join('\n\n');
}

/** 選んだシートを、シートごとに「## シート名」を付けてつなぐ。 */
export function sheetsToMarkdown(grids: readonly SheetGrid[], options: MarkdownOptions): string {
  return grids
    .map((grid) => {
      const tables = gridToMarkdown(grid, options);
      return tables ? `## ${grid.name}\n\n${tables}` : `## ${grid.name}`;
    })
    .join('\n\n');
}
