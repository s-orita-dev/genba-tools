import { describe, expect, it } from 'vitest';
import { gridToMarkdown, sheetsToMarkdown, type MarkdownOptions, type SheetGrid } from './markdown';

const grid = (rows: string[][], merges: SheetGrid['merges'] = []): SheetGrid => ({
  name: '画面一覧',
  hidden: false,
  rows,
  merges,
});

const HEADER: MarkdownOptions = { firstRowIsHeader: true, fillMerged: false };
const NO_HEADER: MarkdownOptions = { firstRowIsHeader: false, fillMerged: false };

const lines = (...rows: string[]) => rows.join('\n');

describe('gridToMarkdown', () => {
  const rows = [
    ['画面ID', '画面名'],
    ['G001', 'ログイン'],
  ];

  it('1 行目を見出しにする', () => {
    expect(gridToMarkdown(grid(rows), HEADER)).toBe(
      lines('| 画面ID | 画面名 |', '| --- | --- |', '| G001 | ログイン |'),
    );
  });

  it('見出しなしのときは空の見出しを置き、1 行目も中身にする', () => {
    expect(gridToMarkdown(grid(rows), NO_HEADER)).toBe(
      lines('|  |  |', '| --- | --- |', '| 画面ID | 画面名 |', '| G001 | ログイン |'),
    );
  });

  it('セルの中の | と改行を置き換える', () => {
    expect(gridToMarkdown(grid([['条件'], ['a|b'], ['1行目\n2行目\r\n3行目\r4行目']]), HEADER)).toBe(
      lines('| 条件 |', '| --- |', '| a\\|b |', '| 1行目<br>2行目<br>3行目<br>4行目 |'),
    );
  });

  it('前後の空の行と列を落とす', () => {
    const padded = [[], ['', '', ''], ['', '項目', '値', ''], ['', 'A', '', ' '], ['', '', ''], []];
    expect(gridToMarkdown(grid(padded), HEADER)).toBe(lines('| 項目 | 値 |', '| --- | --- |', '| A |  |'));
  });

  it('空の行で区切られた範囲は別々の表にする', () => {
    const twoTables = [['表1'], ['a'], [], [''], ['', '表2', '列2'], ['', 'b', 'c']];
    expect(gridToMarkdown(grid(twoTables), HEADER)).toBe(
      lines('| 表1 |', '| --- |', '| a |', '', '| 表2 | 列2 |', '| --- | --- |', '| b | c |'),
    );
  });

  describe('結合セル', () => {
    // A1:B1 を横に、A2:A3 を縦に結合した表。SheetJS は結合の残りのセルを空にする。
    const merged = grid(
      [
        ['分類', ''],
        ['画面', 'ログイン'],
        ['', 'メニュー'],
      ],
      [
        { top: 0, left: 0, bottom: 0, right: 1 },
        { top: 1, left: 0, bottom: 2, right: 0 },
      ],
    );

    it('fillMerged が true なら、結合した範囲の全部に値を入れる', () => {
      expect(gridToMarkdown(merged, { firstRowIsHeader: true, fillMerged: true })).toBe(
        lines('| 分類 | 分類 |', '| --- | --- |', '| 画面 | ログイン |', '| 画面 | メニュー |'),
      );
    });

    it('fillMerged が false なら、左上のセルにだけ値を入れる', () => {
      expect(gridToMarkdown(merged, HEADER)).toBe(
        lines('| 分類 |  |', '| --- | --- |', '| 画面 | ログイン |', '|  | メニュー |'),
      );
    });

    it('fillMerged で埋めた行は、空の行として表を分けない', () => {
      const tall = grid([['見出し'], ['縦結合'], []], [{ top: 1, left: 0, bottom: 3, right: 0 }]);
      expect(gridToMarkdown(tall, { firstRowIsHeader: true, fillMerged: true })).toBe(
        lines('| 見出し |', '| --- |', '| 縦結合 |', '| 縦結合 |', '| 縦結合 |'),
      );
    });
  });

  it('空のシートは空文字になる', () => {
    expect(gridToMarkdown(grid([]), HEADER)).toBe('');
    expect(gridToMarkdown(grid([[''], [' ', '']]), NO_HEADER)).toBe('');
  });
});

describe('sheetsToMarkdown', () => {
  it('シートごとに「## シート名」を付けてつなぐ', () => {
    const sheets: SheetGrid[] = [
      { name: '表紙', hidden: false, rows: [['設計書']], merges: [] },
      { name: '空', hidden: false, rows: [], merges: [] },
    ];
    expect(sheetsToMarkdown(sheets, HEADER)).toBe(lines('## 表紙', '', '| 設計書 |', '| --- |', '', '## 空'));
  });
});
