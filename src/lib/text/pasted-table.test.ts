import { describe, expect, it } from 'vitest';
import { readPastedTable } from './pasted-table';

describe('readPastedTable', () => {
  it('タブがあればタブ区切りとして読み、セルの中のカンマは区切らない', () => {
    const table = readPastedTable('金額\t備考\n1,000\t"改行\nあり"\n');
    expect(table.format).toBe('tsv');
    expect(table.rows.map((r) => r.cells)).toEqual([['金額', '備考'], ['1,000', '改行\nあり']]);
  });

  it('タブの無い題名の行から始まっても、下の行にタブがあればタブ区切りとして読む', () => {
    expect(readPastedTable('テーブル定義書\n\na\tb').format).toBe('tsv');
  });

  it('タブが無ければカンマ区切りとして読み、空の行は飛ばして番号は数える', () => {
    const table = readPastedTable('a,b\n\n"x,y",z');
    expect(table.format).toBe('csv');
    expect(table.rows).toEqual([
      { cells: ['a', 'b'], line: 1 },
      { cells: ['x,y', 'z'], line: 3 },
    ]);
  });

  it('Markdown の表を読み、\\| と <br> を戻す', () => {
    const table = readPastedTable('| a | b |\n|---|:-:|\n| x\\|y | 1<br>2 |');
    expect(table.format).toBe('markdown');
    expect(table.rows.map((r) => r.cells)).toEqual([['a', 'b'], ['x|y', '1\n2']]);
  });

  it('値にタブを含む CSV は、カンマ区切りとして読む', () => {
    const table = readPastedTable('id,name,memo\n1,山田,a\tb\n2,佐藤,c');
    expect(table.format).toBe('csv');
    expect(table.rows.map((r) => r.cells)).toEqual([['id', 'name', 'memo'], ['1', '山田', 'a\tb'], ['2', '佐藤', 'c']]);
  });

  it('どの行にもタブとカンマがある表（Excel から貼った金額の表）は、タブ区切りとして読む', () => {
    const table = readPastedTable('品名\t金額\nりんご\t1,000\nみかん\t2,500');
    expect(table.format).toBe('tsv');
    expect(table.rows[1]?.cells).toEqual(['りんご', '1,000']);
  });

  it('閉じていない引用符を知らせる', () => {
    expect(readPastedTable('a\n"b').unclosedQuoteAt).toBe(2);
  });
});
