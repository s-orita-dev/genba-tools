import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { CFB, utils, write, type WorkBook } from 'xlsx';
import { sheetsToMarkdown } from './markdown';
import { WorkbookReadError, readWorkbook } from './workbook';

const fixture = (name: string) => fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url));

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

// 日本語の Excel（16.0）で作って保存したブック。作り方は fixtures/make-excel-made.ps1 にある。
describe.each(['xlsx', 'xls'])('Excel で作った .%s を読む', (extension) => {
  const sheets = readWorkbook(new Uint8Array(readFileSync(fixture(`excel-made.${extension}`))));

  it('シートの名前、非表示の印、結合の範囲を読む', () => {
    expect(sheets.map(({ name, hidden }) => ({ name, hidden }))).toEqual([
      { name: '機能一覧', hidden: false },
      { name: '書式', hidden: false },
      { name: '作業用', hidden: true },
    ]);
    expect(sheets[0]?.merges).toEqual([
      { top: 1, left: 1, bottom: 1, right: 4 },
      { top: 3, left: 1, bottom: 4, right: 1 },
    ]);
  });

  it('Markdown にすると、Excel で見たとおりの表になる', () => {
    const [list] = sheets;
    if (!list) throw new Error('シートがありません');
    expect(sheetsToMarkdown([list], { firstRowIsHeader: false, fillMerged: true })).toBe(
      [
        '## 機能一覧',
        '',
        '|  |  |  |  |',
        '| --- | --- | --- | --- |',
        '| 機能一覧（受注管理） | 機能一覧（受注管理） | 機能一覧（受注管理） | 機能一覧（受注管理） |',
        '| 分類 | 機能名 | 公開日 | 見積工数 |',
        '| 受注 | 受注登録<br>（画面） | 2024年4月1日 | 1,234.5人日 |',
        '| 受注 | 受注検索 \\| 一覧 | 2025年12月24日 | 80.0人日 |',
        '',
        '|  |  |',
        '| --- | --- |',
        '| 略語 | 意味 |',
        '| PJ | プロジェクト |',
      ].join('\n'),
    );
  });

  // 「書式」のシートは、A 列に書式、B 列に 2024/4/1 13:05:09 にその書式を当てたセル、
  // C 列に Excel が B 列を表示した文字（Range.Text）を文字列で入れてある。
  it.each([
    'yyyy/m/d',
    'yyyy/m/d h:mm',
    'yyyy"年"m"月"d"日"',
    'yyyy"年"m"月"',
    'm"月"d"日"',
    'h"時"mm"分"',
    'h"時"mm"分"ss"秒"',
    'ggge"年"m"月"d"日"',
    'ge.m.d',
  ])('書式 %s の日付を、Excel と同じ文字で読む', (format) => {
    const row = sheets[1]?.rows.find((r) => r[0] === format);
    expect(row?.[1]).toBe(row?.[2]);
    expect(row?.[1]).not.toBe('');
  });
});
