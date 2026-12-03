import { describe, expect, it } from 'vitest';
import { defaultOptions, type OptionValues, type TextResult } from '../types';
import { tool } from './markdown-table';

function run(input: string, overrides: OptionValues = {}): TextResult {
  return tool.run(input, { ...defaultOptions(tool.options), ...overrides });
}

function format(input: string, overrides: OptionValues = {}): { output: string; notes: readonly string[] } {
  const result = run(input, overrides);
  if (!result.ok) throw new Error(result.message);
  return { output: result.output, notes: result.notes ?? [] };
}

const out = (input: string, overrides: OptionValues = {}) => format(input, overrides).output;

const TABLE = ['| 項目 | 型 | 必須 |', '|---|:---:|--:|', '| 顧客ID | INT | ○ |', '| 顧客名 | VARCHAR(100) | |'].join('\n');

describe('幅をそろえる', () => {
  it('全角を 2 として数えてそろえ、寄せを保つ', () => {
    expect(out(TABLE)).toBe(
      [
        '| 項目   |      型      | 必須 |',
        '| ------ | :----------: | ---: |',
        '| 顧客ID |     INT      |   ○ |',
        '| 顧客名 | VARCHAR(100) |      |',
      ].join('\n'),
    );
  });

  it('絵文字と半角カタカナも、見た目の幅で数える', () => {
    expect(out('| a | b |\n|---|---|\n| 😀 | ｱｲ |\n| ab | x |')).toBe('| a   | b   |\n| --- | --- |\n| 😀  | ｱｲ  |\n| ab  | x   |');
  });

  it('セルの中の \\| を区切りにせず、そのまま残す', () => {
    expect(out('| 式 | 意味 |\n|---|---|\n| a \\| b | または |')).toBe('| 式     | 意味   |\n| ------ | ------ |\n| a \\| b | または |');
  });

  it('前後の | が無い表も読む', () => {
    expect(out('a | b\n--|--\n1 | 2')).toBe('| a   | b   |\n| --- | --- |\n| 1   | 2   |');
  });

  it('詰める設定では、余分な空白を取る', () => {
    expect(out(TABLE, { align: false })).toBe(['| 項目 | 型 | 必須 |', '| --- | :-: | --: |', '| 顧客ID | INT | ○ |', '| 顧客名 | VARCHAR(100) |  |'].join('\n'));
  });
});

describe('表でない行', () => {
  it('表の前後の文章と、コードブロックの中は変えない', () => {
    const input = ['# 設計', '', TABLE, '', '```', '| a | b |', '|---|---|', '```', '終わり'].join('\n');
    const lines = out(input).split('\n');
    expect(lines.slice(0, 2)).toEqual(['# 設計', '']);
    expect(lines[2]).toBe('| 項目   |      型      | 必須 |');
    expect(lines.slice(-5)).toEqual(['```', '| a | b |', '|---|---|', '```', '終わり']);
  });

  it('表が無ければ、そのまま返して知らせる', () => {
    const { output, notes } = format('ただの文章 | 縦線あり');
    expect(output).toBe('ただの文章 | 縦線あり');
    expect(notes.join()).toContain('見つからない');
  });

  it('字下げした表は、字下げを保つ', () => {
    expect(out('- 一覧\n  | a | b |\n  |---|---|\n  | 1 | 2 |')).toBe('- 一覧\n  | a   | b   |\n  | --- | --- |\n  | 1   | 2   |');
  });

  it('CRLF の入力も読む', () => {
    expect(out('| a |\r\n|---|\r\n| 1 |')).toBe('| a   |\n| --- |\n| 1   |');
  });
});

describe('列と行', () => {
  it('列を番号で並べ替え、書かなかった列を消す', () => {
    expect(out(TABLE, { columns: '3,1' })).toBe(['| 必須 | 項目   |', '| ---: | ------ |', '|   ○ | 顧客ID |', '|      | 顧客名 |'].join('\n'));
  });

  it('1-3 の形と、無い列の番号を読む', () => {
    const { output, notes } = format(TABLE, { columns: '2-1,9' });
    expect(output.split('\n')[0]).toBe('|      型      | 項目   |');
    expect(notes.join()).toContain('9 列目は無い');
  });

  it('読めない列の指定は、理由を返す', () => {
    expect(run(TABLE, { columns: 'a,b' })).toEqual({ ok: false, message: expect.stringContaining('列の指定「a,b」を読めません') });
  });

  it('数の列は数の大きさで、空のセルは最後に並べる', () => {
    const input = '| 名前 | 点 |\n|---|---|\n| A | 1,000 |\n| B | 25 |\n| C | |\n| D | 300 |';
    const names = (o: OptionValues) => out(input, { align: false, ...o }).split('\n').slice(2).map((l) => l.split('|')[1]?.trim());
    expect(names({ sortOrder: 'asc', sortColumn: 2 })).toEqual(['B', 'D', 'A', 'C']);
    expect(names({ sortOrder: 'desc', sortColumn: 2 })).toEqual(['A', 'D', 'B', 'C']);
  });

  it('文字の列は文字コードの順に並べる', () => {
    const input = '| 名前 |\n|---|\n| さとう |\n| あべ |\n| かとう |';
    expect(out(input, { align: false, sortOrder: 'asc' }).split('\n').slice(2)).toEqual(['| あべ |', '| かとう |', '| さとう |']);
  });

  it('列の数がそろわない行は、空のセルを足して知らせる', () => {
    const { output, notes } = format('| a | b |\n|---|---|\n| 1 |\n| 1 | 2 | 3 |', { align: false });
    expect(output).toBe('| a | b |  |\n| --- | --- | --- |\n| 1 |  |  |\n| 1 | 2 | 3 |');
    expect(notes.join()).toContain('見出しより列の多い行が 1 行');
  });
});

describe('境界', () => {
  it('空の入力は空のまま返す', () => {
    expect(out('')).toBe('');
  });

  it('数 MB の表でも固まらない', () => {
    const rows = Array.from({ length: 70000 }, (_, i) => `| ${i} | 名前${i} | ${'説明'.repeat(5)} |`);
    const input = ['| ID | 名前 | 説明 |', '|---|---|---|', ...rows].join('\n');
    expect(input.length).toBeGreaterThan(2_000_000);
    const started = performance.now();
    expect(out(input, { sortOrder: 'desc' }).split('\n')).toHaveLength(70002);
    expect(performance.now() - started).toBeLessThan(15_000);
  });

  it('20 万行の表でも例外を投げない', () => {
    const input = ['| n |', '|---|', ...Array.from({ length: 200000 }, (_, i) => `| ${i} |`)].join('\n');
    expect(out(input).split('\n')).toHaveLength(200002);
  });
});
