// Excel のファイルを読み、SheetGrid の配列にする。SheetJS を使うのはこのファイルだけ。
import { CFB, SSF, read, utils, type CellObject, type WorkBook, type WorkSheet } from 'xlsx';
import { JA_BUILTIN_FORMATS, addNumberFormats, hasJapaneseEra, resolveJapaneseEra } from './japanese-format';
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

/**
 * .xlsx の書式の定義に、日本語の Excel の組み込みの書式を書き足す。
 * SheetJS は .xlsx を読むたびに書式の表を作り直すので、SSF.load では効かない。ファイルの側に書くしかない。
 */
function withJapaneseFormats(bytes: Uint8Array): Uint8Array {
  const zip = CFB.read(bytes, { type: 'array' });
  const styles = CFB.find(zip, '/xl/styles.xml');
  if (!styles?.content) return bytes;
  const xml = new TextDecoder().decode(styles.content as Uint8Array);
  const patched = addNumberFormats(xml, JA_BUILTIN_FORMATS);
  if (patched === xml) return bytes;
  styles.content = new TextEncoder().encode(patched);
  styles.size = styles.content.length;
  return new Uint8Array(CFB.write(zip, { type: 'array', fileType: 'zip' }) as number[]);
}

function parse(bytes: Uint8Array): WorkBook {
  const isZip = startsWith(bytes, ZIP_SIGNATURE);
  if (!isZip && !startsWith(bytes, CFB_SIGNATURE)) {
    throw new WorkbookReadError('Excel のファイルではありません。.xlsx・.xlsm・.xls のファイルを選んでください。');
  }
  try {
    // .xls は読むときに今の書式の表を使うので、先に日本語の組み込みの書式を入れておく。
    for (const [id, format] of Object.entries(JA_BUILTIN_FORMATS)) SSF.load(format, Number(id));
    // cellNF で、セルに書式の文字列（z）を残す。和暦の表示を作り直すのに使う。
    return read(isZip ? withJapaneseFormats(bytes) : bytes, { type: 'array', cellNF: true });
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

/** セルに表示されている文字。和暦の書式は、SheetJS が元号を出せないので作り直す。 */
function cellText(cell: CellObject): string {
  if (cell.t === 'n' && typeof cell.v === 'number' && typeof cell.z === 'string' && hasJapaneseEra(cell.z)) {
    return SSF.format(resolveJapaneseEra(cell.z, cell.v), cell.v);
  }
  return utils.format_cell(cell);
}

function sheetRows(sheet: WorkSheet): string[][] {
  const rows: string[][] = [];
  // !ref は書式だけのセルで広がることがあるので、値のあるセルだけをたどる。
  for (const [address, cell] of Object.entries(sheet)) {
    if (address.startsWith('!')) continue;
    const { r, c } = utils.decode_cell(address);
    const text = cellText(cell as CellObject);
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
