import { describe, expect, it } from 'vitest';
import { detectDelimiter, formatCsv, numericValue, parseCsv, project, raggedRows, toTable, viewRows } from './csv';

describe('parseCsv', () => {
  it('引用符の中のカンマ・改行・"" を正しく読む', () => {
    const text = 'id,name,memo\r\n001,"山田, 太郎","1 行目\r\n2 行目"\r\n002,"引用符""あり""",\r\n';
    expect(parseCsv(text, ',').rows).toEqual([
      ['id', 'name', 'memo'],
      ['001', '山田, 太郎', '1 行目\r\n2 行目'],
      ['002', '引用符"あり"', ''],
    ]);
  });

  it('先頭の 0 と長い数字を、そのまま文字として残す', () => {
    const { rows } = parseCsv('code,jan\n00123,4901234567894\n', ',');
    expect(rows[1]).toEqual(['00123', '4901234567894']);
  });

  it('LF・CR だけの改行、最後の改行の無いファイル、BOM、空の行を読む', () => {
    expect(parseCsv('﻿a,b\nc,d', ',').rows).toEqual([
      ['a', 'b'],
      ['c', 'd'],
    ]);
    expect(parseCsv('a\rb\r', ',').rows).toEqual([['a'], ['b']]);
    expect(parseCsv('a\n\nb\n', ',').rows).toEqual([['a'], [''], ['b']]);
    expect(parseCsv('a,\n', ',').rows).toEqual([['a', '']]);
    expect(parseCsv('a,', ',').rows).toEqual([['a', '']]);
  });

  it('TSV を読む（値の中のカンマは区切りにしない）', () => {
    expect(parseCsv('a\tb,c\n1\t2\n', '\t').rows).toEqual([
      ['a', 'b,c'],
      ['1', '2'],
    ]);
  });

  it('閉じない引用符を知らせる', () => {
    const result = parseCsv('a,b\n1,"open\n2,3\n', ',');
    expect(result.unclosedQuoteAt).toBe(2);
  });
});

describe('detectDelimiter', () => {
  it('カンマ・タブ・セミコロン・縦棒を見分ける', () => {
    expect(detectDelimiter('a,b,c\n1,2,3\n')).toBe(',');
    expect(detectDelimiter('a\tb\tc\n1\t2,5\t3\n')).toBe('\t');
    expect(detectDelimiter('a;b\n1;2\n')).toBe(';');
    expect(detectDelimiter('a|b|c\n1|2|3\n')).toBe('|');
  });

  it('引用符の中のカンマに惑わされない', () => {
    expect(detectDelimiter('名前\t住所\n"山田"\t"東京都, 千代田区"\n')).toBe('\t');
  });
});

describe('toTable と raggedRows', () => {
  it('見出しの行と列の数がそろわない行を、行の番号で知らせる', () => {
    const table = toTable(parseCsv('a,b,c\n1,2,3\n4,5\n6,7,8,9\n', ',').rows, true);
    expect(table.header).toEqual(['a', 'b', 'c', '列4']);
    expect(raggedRows(table)).toEqual([
      { line: 3, columns: 2 },
      { line: 4, columns: 4 },
    ]);
  });

  it('見出しが無ければ、列1・列2… を見出しにする', () => {
    const table = toTable([['x', 'y']], false);
    expect(table.header).toEqual(['列1', '列2']);
    expect(table.body).toEqual([['x', 'y']]);
  });
});

describe('viewRows と project', () => {
  const table = toTable(
    parseCsv('code,name,price\n003,りんご,1200\n001,Banana,98\n010,みかん,1,500\n002,banana split,価格未定\n', ',').rows,
    true,
  );

  it('文字で絞り込む（英字の大小は区別しない）、列を指定して絞り込む、含まない行に絞る', () => {
    expect(viewRows(table, { columns: [], filter: 'BANANA', filterColumn: -1, sort: null })).toEqual([1, 3]);
    expect(viewRows(table, { columns: [], filter: '00', filterColumn: 0, sort: null })).toEqual([0, 1, 3]);
    expect(viewRows(table, { columns: [], filter: 'banana', filterColumn: 1, filterExclude: true, sort: null })).toEqual([0, 2]);
  });

  it('数として並べ替える（読めない値は最後）、文字として並べ替える', () => {
    const byNumber = viewRows(table, { columns: [], filter: '', filterColumn: -1, sort: { column: 2, descending: false, as: 'number' } });
    // 「1,500」の行は列がずれて price が「1」になる。
    expect(byNumber.map((i) => table.body[i][2])).toEqual(['1', '98', '1200', '価格未定']);
    const desc = viewRows(table, { columns: [], filter: '', filterColumn: -1, sort: { column: 2, descending: true, as: 'number' } });
    expect(desc.map((i) => table.body[i][2])).toEqual(['1200', '98', '1', '価格未定']);
    const byText = viewRows(table, { columns: [], filter: '', filterColumn: -1, sort: { column: 0, descending: false, as: 'text' } });
    expect(byText.map((i) => table.body[i][0])).toEqual(['001', '002', '003', '010']);
  });

  it('列の数がそろわない行だけを出す', () => {
    expect(viewRows(table, { columns: [], filter: '', filterColumn: -1, sort: null, onlyRagged: true })).toEqual([2]);
  });

  it('選んだ列を選んだ順で取り出し、CSV・TSV にする', () => {
    const rows = project(table, [1, 0], [1, 0], true);
    expect(rows).toEqual([
      ['name', 'code'],
      ['Banana', '001'],
      ['りんご', '003'],
    ]);
    expect(formatCsv(rows, ',', '\r\n')).toBe('name,code\r\nBanana,001\r\nりんご,003\r\n');
    expect(formatCsv([['a,b', 'c"d', 'e\nf', 'g']], ',', '\n')).toBe('"a,b","c""d","e\nf",g\n');
    expect(formatCsv([['a,b', 'c\td']], '\t', '\n')).toBe('a,b\t"c\td"\n');
  });
});

describe('numericValue', () => {
  it('カンマ区切りや全角の数字も数として読み、読めない値は null', () => {
    expect(numericValue('1,234')).toBe(1234);
    expect(numericValue('-5.5')).toBe(-5.5);
    expect(numericValue('１２３')).toBe(123);
    expect(numericValue('')).toBeNull();
    expect(numericValue('12円')).toBeNull();
  });
});

describe('大きな CSV', () => {
  it('30 万行・約 20 MB を読み、絞り込み・並べ替えをして、行の数が合う', () => {
    const lines = ['id,code,name,amount,memo'];
    for (let i = 0; i < 300_000; i++) lines.push(`${i},${String(i % 1000).padStart(5, '0')},"名前 ${i}, テスト",${(i * 37) % 100000},メモ${i % 7}`);
    const text = lines.join('\r\n') + '\r\n';
    expect(text.length).toBeGreaterThan(10_000_000);
    const table = toTable(parseCsv(text, ',').rows, true);
    expect(table.body).toHaveLength(300_000);
    expect(table.body[5][1]).toBe('00005');
    const hits = viewRows(table, { columns: [], filter: 'メモ3', filterColumn: -1, sort: { column: 3, descending: true, as: 'number' } });
    expect(hits.length).toBe(Math.ceil((300_000 - 3) / 7));
  });
});
