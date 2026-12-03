import { describe, expect, it } from 'vitest';
import { defaultOptions, type OptionValues, type TextResult } from '../types';
import { tool } from './line-tools';

function runFull(input: string, overrides: OptionValues = {}): Extract<TextResult, { ok: true }> {
  const result = tool.run(input, { ...defaultOptions(tool.options), ...overrides });
  if (!result.ok) throw new Error(result.message);
  return result;
}
const lines = (input: string, overrides: OptionValues = {}) => runFull(input, overrides).output.split('\n');

describe('重複', () => {
  it('重複した行を消し、最初の行を元の順のまま残す', () => {
    expect(lines('b\na\nb\nc\na')).toEqual(['b', 'a', 'c']);
  });

  it('重複している行だけを 1 回ずつ取り出す', () => {
    expect(lines('b\na\nb\nc\na\nb', { operation: 'duplicates' })).toEqual(['b', 'a']);
  });

  it('大文字と小文字を区別しないときは、最初に出てきた書き方を残す', () => {
    expect(lines('Error\nerror\nERROR\nwarn', { ignoreCase: true })).toEqual(['Error', 'warn']);
  });

  it('行末の空白の違いは、空白を消す設定のときだけ同じ行にする', () => {
    expect(lines('a\na ')).toEqual(['a', 'a ']);
    expect(lines('a\na ', { trim: true })).toEqual(['a']);
  });

  it('消した行の数と、重複の種類の数を知らせる', () => {
    expect(runFull('a\nb\na').notes).toEqual(['3 行を 2 行にしました。', '重複していた行は 1 種類です（全部で 2 種類）。']);
  });
});

describe('出現回数', () => {
  it('回数と行をタブで区切り、多い順に並べる。同じ回数なら先に出た順', () => {
    expect(lines('x\ny\ny\nz\nz\nz\nw', { operation: 'count', order: 'frequent' })).toEqual(['3\tz', '2\ty', '1\tx', '1\tw']);
  });
});

describe('並べ替え', () => {
  const sort = { operation: 'keep', order: 'asc' };

  it('数字は数の大きさで比べる。重複は残す', () => {
    expect(lines('item10\nitem2\nitem1\nitem2', sort)).toEqual(['item1', 'item2', 'item2', 'item10']);
  });

  it('数字を文字として比べることもできる', () => {
    expect(lines('item10\nitem2', { ...sort, numeric: false })).toEqual(['item10', 'item2']);
  });

  it('降順に並べる', () => {
    expect(lines('b\nc\na', { ...sort, order: 'desc' })).toEqual(['c', 'b', 'a']);
  });

  it('日本語は、あいうえお順に並べる', () => {
    expect(lines('さとう\nあべ\nかとう', sort)).toEqual(['あべ', 'かとう', 'さとう']);
  });

  it('重複を消してから並べる', () => {
    expect(lines('b\na\nb', { operation: 'unique', order: 'asc' })).toEqual(['a', 'b']);
  });
});

describe('空行と空白', () => {
  it('空白だけの行も含めて空行を消す', () => {
    expect(lines('a\n\n  \nb', { operation: 'keep', removeEmpty: true })).toEqual(['a', 'b']);
  });

  it('行頭と行末の空白（全角スペースとタブも）を消す', () => {
    expect(lines('  a \n\t b\t\n　c　', { operation: 'keep', trim: true })).toEqual(['a', 'b', 'c']);
  });
});

describe('境界', () => {
  it('空の入力は空のまま返す', () => {
    expect(runFull('').output).toBe('');
  });

  it('CRLF の行の CR は、行の内容に含めない', () => {
    expect(lines('b\r\na\r\nb\r\n')).toEqual(['b', 'a']);
  });

  it('サロゲートペアの行もそのまま比べる', () => {
    expect(lines('𠮷野\n𠮷野\n😀')).toEqual(['𠮷野', '😀']);
  });

  it('知らない選択肢は、選び直すように知らせる', () => {
    expect(tool.run('a', { ...defaultOptions(tool.options), operation: 'x' }).ok).toBe(false);
  });

  it('10 万行でも固まらない', () => {
    const input = Array.from({ length: 100_000 }, (_, i) => `user${i % 5000}@example.com`).join('\n');
    const started = performance.now();
    expect(lines(input)).toHaveLength(5000);
    lines(input, { operation: 'count', order: 'frequent' });
    lines(input, { operation: 'keep', order: 'asc' });
    expect(performance.now() - started).toBeLessThan(15_000);
  });
});
