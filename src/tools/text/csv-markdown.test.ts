import { describe, expect, it } from 'vitest';
import { defaultOptions, type OptionValues, type TextResult } from '../types';
import { tool } from './csv-markdown';

function run(input: string, overrides: OptionValues = {}): TextResult {
  return tool.run(input, { ...defaultOptions(tool.options), ...overrides });
}

function convert(input: string, overrides: OptionValues = {}): { output: string; notes: readonly string[] } {
  const result = run(input, overrides);
  if (!result.ok) throw new Error(result.message);
  return { output: result.output, notes: result.notes ?? [] };
}

const out = (input: string, overrides: OptionValues = {}) => convert(input, overrides).output;
const toCsv = { direction: 'to-csv' };

describe('CSV を Markdown に', () => {
  it('見出しと行を、全角を 2 として幅をそろえて出す', () => {
    expect(out('ID,名前\n1,山田\n22,Bob')).toBe('| ID  | 名前 |\n| --- | ---- |\n| 1   | 山田 |\n| 22  | Bob  |');
  });

  it('引用符で囲んだ値のカンマ・改行・引用符と、値の中の | を扱う', () => {
    const csv = '名前,備考\r\n"山田, 太郎","1 行目\r\n2 行目"\r\n"""引用""","a|b"\r\n';
    expect(out(csv, { align: false })).toBe('| 名前 | 備考 |\n| --- | --- |\n| 山田, 太郎 | 1 行目<br>2 行目 |\n| "引用" | a\\|b |');
  });

  it('Excel から貼ったタブ区切りを読む。数のカンマは区切りにしない', () => {
    const tsv = '品名\t金額\t備考\nりんご\t1,000\t"産地\n青森"\n';
    const { output, notes } = convert(tsv, { align: false });
    expect(output).toBe('| 品名 | 金額 | 備考 |\n| --- | --- | --- |\n| りんご | 1,000 | 産地<br>青森 |');
    expect(notes.join()).toContain('タブ区切り（TSV）として読みました');
  });

  it('1 行目を見出しにしないときは、空の見出しを置く', () => {
    expect(out('a,b\nc,d', { header: false, align: false })).toBe('|  |  |\n| --- | --- |\n| a | b |\n| c | d |');
  });

  it('列の数がそろわない行を、行の番号と一緒に知らせる', () => {
    const { output, notes } = convert('a,b,c\n1,2\n3,4,5,6', { align: false });
    expect(output).toBe('| a | b | c |  |\n| --- | --- | --- | --- |\n| 1 | 2 |  |  |\n| 3 | 4 | 5 | 6 |');
    expect(notes).toContain('2 行目は 2 列です（1 行目は 3 列）。足りないセルは空にしました。');
    expect(notes).toContain('3 行目は 4 列です（1 行目は 3 列）。足りないセルは空にしました。');
  });

  it('値の中に改行があっても、知らせる行の番号は入力の行に合わせる', () => {
    expect(convert('a,b\n"x\ny",1\n2', { align: false }).notes.join()).toContain('4 行目は 1 列です');
  });

  it('閉じていない引用符を知らせる', () => {
    expect(convert('a,b\n"x,1\n2,3').notes.join()).toContain('2 行目で始まる引用符（"）が閉じていません');
  });

  it('BOM と、最後の空の行を無視する', () => {
    expect(out('﻿a\n1\n\n', { align: false })).toBe('| a |\n| --- |\n| 1 |');
  });

  it('絵文字の幅も 2 と数える', () => {
    expect(out('x\n😀')).toBe('| x   |\n| --- |\n| 😀  |');
  });
});

describe('Markdown を CSV に', () => {
  it('<br> を改行に、\\| を | に戻し、必要な値を引用符で囲む', () => {
    const md = '| 名前 | 備考 |\n|---|:---:|\n| 山田, 太郎 | 1 行目<br>2 行目 |\n| "引用" | a \\| b |';
    expect(out(md, toCsv)).toBe('名前,備考\n"山田, 太郎","1 行目\n2 行目"\n"""引用""",a | b');
  });

  it('タブ区切りにすると、Excel に貼れる形にする', () => {
    expect(out('| a | b |\n|---|---|\n| 1,000 | x<br/>y |', { ...toCsv, delimiter: 'tab' })).toBe('a\tb\n1,000\t"x\ny"');
  });

  it('見出しを出さない設定では、見出しの行を落とす', () => {
    expect(out('| a |\n|---|\n| 1 |', { ...toCsv, header: false })).toBe('1');
  });

  it('前後の文章を読み飛ばし、表が 2 つあれば最初の表だけを変換して知らせる', () => {
    const { output, notes } = convert('# 一覧\n\n| a |\n|---|\n| 1 |\n\n| b |\n|---|\n| 2 |', toCsv);
    expect(output).toBe('a\n1');
    expect(notes.join()).toContain('最初の表（3 行目から）');
  });

  it('表が無ければ、理由を返す', () => {
    expect(run('a,b\n1,2', toCsv)).toEqual({ ok: false, message: expect.stringContaining('Markdown の表が見つかりません') });
  });

  it('CSV にして Markdown に戻すと、元の表に戻る', () => {
    const md = '| 名前 | 備考 |\n| --- | --- |\n| 山田, 太郎 | 1 行目<br>2 行目 |\n| a\\|b | "x" |';
    expect(out(out(md, toCsv), { align: false })).toBe(md);
  });
});

describe('境界', () => {
  it('空の入力は空のまま返す', () => {
    expect(out('')).toBe('');
    expect(out('', toCsv)).toBe('');
  });

  it('数 MB の CSV と 20 万行の CSV でも固まらない', () => {
    const big = ['ID,名前,説明', ...Array.from({ length: 60000 }, (_, i) => `${i},名前${i},"説明, ${'あ'.repeat(10)}"`)].join('\n');
    expect(big.length).toBeGreaterThan(1_500_000);
    const started = performance.now();
    expect(out(big).split('\n')).toHaveLength(60002);
    expect(performance.now() - started).toBeLessThan(15_000);
    const many = ['n', ...Array.from({ length: 200000 }, (_, i) => String(i))].join('\n');
    expect(out(many).split('\n')).toHaveLength(200002);
  });
});
