import { describe, expect, it } from 'vitest';
import { CFB, utils, write, type WorkBook } from 'xlsx';
import { WorkbookReadError, readWorkbook } from './workbook';

/** テスト用の小さなブックを、SheetJS で .xlsx のバイト列にする。 */
function buildBook(): Uint8Array {
  const book: WorkBook = utils.book_new();

  const list = utils.aoa_to_sheet([
    ['機能一覧', null, null],
    ['機能', '公開日', '件数'],
    ['ログイン', null, null],
  ]);
  // 日付は Excel の通し番号で持ち、書式で日付に見せる（45383 は 2024/4/1）。
  list['B3'] = { t: 'n', v: 45383, z: 'yyyy/mm/dd' };
  list['C3'] = { t: 'n', v: 1234567, z: '#,##0' };
  list['!merges'] = [utils.decode_range('A1:C1')];
  utils.book_append_sheet(book, list, '機能一覧');

  utils.book_append_sheet(book, utils.aoa_to_sheet([['作業用']]), '作業');
  utils.book_append_sheet(book, utils.aoa_to_sheet([[null], [null, '改訂履歴']]), '履歴');

  book.Workbook = { Sheets: [{ Hidden: 0 }, { Hidden: 1 }, { Hidden: 0 }] };
  return new Uint8Array(write(book, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer);
}

describe('readWorkbook', () => {
  const sheets = readWorkbook(buildBook());

  it('すべてのシートを順に読み、非表示のシートに印を付ける', () => {
    expect(sheets.map(({ name, hidden }) => ({ name, hidden }))).toEqual([
      { name: '機能一覧', hidden: false },
      { name: '作業', hidden: true },
      { name: '履歴', hidden: false },
    ]);
  });

  it('日付と数値は書式を当てた後の文字で入る', () => {
    expect(sheets[0]?.rows).toEqual([
      ['機能一覧'],
      ['機能', '公開日', '件数'],
      ['ログイン', '2024/04/01', '1,234,567'],
    ]);
  });

  it('結合の範囲を行と列の番号で返す', () => {
    expect(sheets[0]?.merges).toEqual([{ top: 0, left: 0, bottom: 0, right: 2 }]);
  });

  it('A1 から始まらない表も、A1 を 0 とした位置に入る', () => {
    expect(sheets[2]?.rows).toEqual([[], ['', '改訂履歴']]);
  });

  it('Excel ではないバイト列は、理由の分かる例外になる', () => {
    const text = new TextEncoder().encode('id,name\n1,山田\n');
    expect(() => readWorkbook(text)).toThrow(WorkbookReadError);
    expect(() => readWorkbook(text)).toThrow('Excel のファイルではありません');
  });

  it('パスワード付きのファイルは、パスワードが理由だと分かる例外になる', () => {
    // パスワード付きの .xlsx は、暗号化した中身を CFB に入れた形をしている。
    const container = CFB.utils.cfb_new();
    CFB.utils.cfb_add(container, '/EncryptionInfo', new Uint8Array([4, 0, 4, 0, 0x40, 0, 0, 0, ...new Array(64).fill(0)]));
    CFB.utils.cfb_add(container, '/EncryptedPackage', new Uint8Array(64));
    const encrypted = new Uint8Array(CFB.write(container, { type: 'array' }) as number[]);
    expect(() => readWorkbook(encrypted)).toThrow('パスワードが掛かっているため読めません');
  });

  it('壊れた .xlsx は、壊れていることが分かる例外になる', () => {
    const broken = buildBook().slice(0, 200);
    expect(() => readWorkbook(broken)).toThrow('ファイルが壊れているか');
  });
});
