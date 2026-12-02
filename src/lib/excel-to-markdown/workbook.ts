// Excel のファイルを読み、SheetGrid の配列にする。SheetJS を使うのはこのファイルだけ。
import { read, utils, type CellObject, type WorkSheet } from 'xlsx';
import type { SheetGrid } from './markdown';

/** 読めなかった理由を、利用者に見せられる文で持つ例外。元の例外は cause に残す。 */
export class WorkbookReadError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'WorkbookReadError';
  }
}

// .xlsx・.xlsm は ZIP、.xls とパスワード付きの .xlsx は複合ドキュメント（CFB）。
// SheetJS は何でも CSV として読もうとするため、先頭のバイトで Excel かどうかを確かめる。
const ZIP_SIGNATURE = [0x50, 0x4b, 0x03, 0x04];
const CFB_SIGNATURE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];

const startsWith = (bytes: Uint8Array, signature: readonly number[]): boolean =>
  signature.every((byte, i) => bytes[i] === byte);

function parse(bytes: Uint8Array) {
  if (!startsWith(bytes, ZIP_SIGNATURE) && !startsWith(bytes, CFB_SIGNATURE)) {
    throw new WorkbookReadError('Excel のファイルではありません。.xlsx・.xlsm・.xls のファイルを選んでください。');
  }
  try {
    return read(bytes, { type: 'array' });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    if (/password|encrypt/i.test(detail)) {
      throw new WorkbookReadError(
        'パスワードが掛かっているため読めません。Excel でパスワードを外して保存し直してから選んでください。',
        { cause: error },
      );
    }
    throw new WorkbookReadError(
      'ファイルが壊れているか、対応していない形式のため読めません。Excel で開けるか確かめ、.xlsx で保存し直してから選んでください。',
      { cause: error },
    );
  }
}

function sheetRows(sheet: WorkSheet): string[][] {
  const rows: string[][] = [];
  // !ref は書式だけのセルで広がることがあるので、値のあるセルだけをたどる。
  for (const [address, cell] of Object.entries(sheet)) {
    if (address.startsWith('!')) continue;
    const { r, c } = utils.decode_cell(address);
    const text = utils.format_cell(cell as CellObject);
    if (text === '') continue;
    const row = (rows[r] ??= []);
    row[c] = text;
  }
  return Array.from(rows, (row) => Array.from(row ?? [], (cell) => cell ?? ''));
}

/** Excel のファイルを読み、シートごとの表にする。読めないときは WorkbookReadError を投げる。 */
export function readWorkbook(bytes: Uint8Array): SheetGrid[] {
  const workbook = parse(bytes);
  const sheetProps = workbook.Workbook?.Sheets ?? [];
  return workbook.SheetNames.map((name, index) => {
    const sheet = workbook.Sheets[name];
    return {
      name,
      // Hidden は 0 が表示、1 が非表示、2 が「とても非表示」（VBA でしか戻せない）。
      hidden: (sheetProps[index]?.Hidden ?? 0) !== 0,
      rows: sheet ? sheetRows(sheet) : [],
      merges: (sheet?.['!merges'] ?? []).map(({ s, e }) => ({ top: s.r, left: s.c, bottom: e.r, right: e.c })),
    };
  });
}
