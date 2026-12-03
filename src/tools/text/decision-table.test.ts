import { describe, expect, it } from 'vitest';
import { defaultOptions, type OptionValues } from '../types';
import { tool } from './decision-table';

const defaults = defaultOptions(tool.options);
const run = (input: string, options: OptionValues = {}) => tool.run(input, { ...defaults, ...options });

/** 結果の表の値の行（No. と期待する結果の列を除いた、因子の列だけ）。 */
function cases(input: string, options: OptionValues = {}): string[][] {
  const result = run(input, options);
  if (!result.ok || !result.tables) throw new Error(result.ok ? '表がありません' : result.message);
  return (result.tables[0]?.rows ?? []).map((row) => row.slice(1, -1));
}

/** 因子の数と水準の数から、入力の文字を作る。水準の名前は F1L1 の形。 */
function factorsText(levels: readonly number[]): string {
  return levels.map((n, f) => `F${f + 1}: ${Array.from({ length: n }, (_, l) => `F${f + 1}L${l + 1}`).join(', ')}`).join('\n');
}

/** どの 2 つの因子の、どの 2 つの水準の組も、少なくとも 1 回出ているか。出ていない組を返す。 */
function missingPairs(levels: readonly number[], rows: readonly string[][], allowed: (pair: string) => boolean = () => true): string[] {
  const seen = new Set<string>();
  for (const row of rows) {
    for (let i = 0; i < row.length; i++) for (let j = i + 1; j < row.length; j++) seen.add(`${row[i]}|${row[j]}`);
  }
  const missing: string[] = [];
  for (let i = 0; i < levels.length; i++) {
    for (let j = i + 1; j < levels.length; j++) {
      for (let a = 1; a <= (levels[i] ?? 0); a++) {
        for (let b = 1; b <= (levels[j] ?? 0); b++) {
          const pair = `F${i + 1}L${a}|F${j + 1}L${b}`;
          if (!seen.has(pair) && allowed(pair)) missing.push(pair);
        }
      }
    }
  }
  return missing;
}

describe('decision-table の入力', () => {
  it('「:」「：」タブと「,」「、」で区切った因子を読む', () => {
    const rows = cases('OS：Windows、Mac\nブラウザ: Chrome,Edge\n会員\t会員\t非会員\t\t');
    expect(rows).toHaveLength(8);
    expect(rows[0]).toEqual(['Windows', 'Chrome', '会員']);
    expect(rows[7]).toEqual(['Mac', 'Edge', '非会員']);
  });

  it('表は No.・各因子・期待する結果の列で、期待する結果は空', () => {
    const result = run('A: 1, 2\nB: x');
    expect(result.ok && result.tables?.[0]?.columns).toEqual(['No.', 'A', 'B', '期待する結果']);
    expect(result.ok && result.tables?.[0]?.rows).toEqual([
      ['1', '1', 'x', ''],
      ['2', '2', 'x', ''],
    ]);
  });

  it('空の入力、区切りの無い行、水準の無い因子、重なった名前は断る', () => {
    expect(run('').ok).toBe(false);
    expect(run('\n  \n').ok).toBe(false);
    const noSeparator = run('A: 1, 2\nB 1 2');
    expect(!noSeparator.ok && noSeparator.message).toContain('2 行目');
    expect(run('A:').ok).toBe(false);
    expect(run(': 1, 2').ok).toBe(false);
    expect(run('A: 1, 1').ok).toBe(false);
    expect(run('A: 1\nA: 2').ok).toBe(false);
  });

  it('因子が 1 つ、水準が 1 つでも作る', () => {
    expect(cases('A: x')).toEqual([['x']]);
    expect(cases('A: x, y, z', { mode: 'pairwise' })).toEqual([['x'], ['y'], ['z']]);
    expect(cases('A: x\nB: y\nC: z', { mode: 'pairwise' })).toEqual([['x', 'y', 'z']]);
  });
});

describe('全部の組み合わせ', () => {
  it('直積を、左の因子ほどゆっくり変わる順に並べる', () => {
    expect(cases('A: 1, 2\nB: x, y, z')).toEqual([
      ['1', 'x'],
      ['1', 'y'],
      ['1', 'z'],
      ['2', 'x'],
      ['2', 'y'],
      ['2', 'z'],
    ]);
  });

  it('上限を超えるときは作らずに数を知らせる', () => {
    const result = run(factorsText([10, 10, 10, 11]));
    expect(result.ok).toBe(false);
    expect(!result.ok && result.message).toContain('11,000 通り');
    expect(run(factorsText([10, 10, 10, 11]), { limit: 11_000 }).ok).toBe(true);
  });

  it('禁則に当たる行を作らず、除いた数を知らせる', () => {
    const result = run('OS: Win, Mac\nブラウザ: Chrome, IE, Safari', { constraints: 'OS=Mac, ブラウザ=IE; OS＝Win、ブラウザ＝Safari' });
    if (!result.ok || !result.tables) throw new Error('結果がありません');
    const rows = result.tables[0]?.rows.map((r) => r.slice(1, -1).join('/'));
    expect(rows).toEqual(['Win/Chrome', 'Win/IE', 'Mac/Chrome', 'Mac/Safari']);
    expect(result.notes?.join('\n')).toContain('禁則に当たる 2 通りを除き、4 通り');
  });

  it('禁則の因子や水準が入力に無いときは断る。すべてが禁則なら断る', () => {
    expect(run('A: 1, 2', { constraints: 'B=1' }).ok).toBe(false);
    expect(run('A: 1, 2', { constraints: 'A=3' }).ok).toBe(false);
    expect(run('A: 1, 2', { constraints: 'A 1' }).ok).toBe(false);
    expect(run('A: 1, 2', { constraints: 'A=1, A=2' }).ok).toBe(false);
    expect(run('A: 1, 2', { constraints: 'A=1; A=2' }).ok).toBe(false);
  });
});

describe('ペアワイズ', () => {
  const sizes: readonly (readonly number[])[] = [
    [2, 2],
    [2, 2, 2],
    [3, 3, 3, 3],
    [2, 3, 4, 5],
    [5, 1, 4, 2, 3],
    [3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3],
    [10, 2, 2, 2, 2, 2],
    [6, 6, 6, 6, 6, 6],
    [4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4],
  ];

  it.each(sizes.map((s) => [s.join('×'), s] as const))('%s: どの 2 因子のどの水準の組も出る', (_label, levels) => {
    const rows = cases(factorsText(levels), { mode: 'pairwise' });
    expect(missingPairs(levels, rows)).toEqual([]);
    const total = levels.reduce((n, l) => n * l, 1);
    expect(rows.length).toBeLessThanOrEqual(total);
  });

  it('組み合わせを減らし、元の数と減らした後の数を備考に出す', () => {
    const levels = [3, 3, 3, 3];
    const result = run(factorsText(levels), { mode: 'pairwise' });
    if (!result.ok) throw new Error(result.message);
    const count = result.tables?.[0]?.rows.length ?? 0;
    console.log(`ペアワイズ 3^4: 81 → ${count}`);
    expect(count).toBeLessThanOrEqual(12);
    expect(result.notes?.[0]).toBe(`全部の組み合わせ 81 通りを、ペアワイズで ${count} 通りにしました。どの 2 つの因子の、どの水準の組も 1 回は出ます。`);
  });

  it('同じ入力なら同じ結果になる', () => {
    const text = factorsText([4, 3, 5, 2, 3]);
    expect(run(text, { mode: 'pairwise' })).toEqual(run(text, { mode: 'pairwise' }));
  });

  it('10 因子 × 5 水準を数秒以内に作り、全部の組が出る', () => {
    const levels = Array.from({ length: 10 }, () => 5);
    const start = performance.now();
    const rows = cases(factorsText(levels), { mode: 'pairwise' });
    const elapsed = performance.now() - start;
    console.log(`ペアワイズ 5^10: 9,765,625 → ${rows.length}、${elapsed.toFixed(0)} ms`);
    expect(missingPairs(levels, rows)).toEqual([]);
    expect(rows.length).toBeLessThan(60);
    expect(elapsed).toBeLessThan(15_000);
  });

  it('禁則に当たる行を作らず、ほかの組は全部出す', () => {
    const levels = [3, 3, 3, 3];
    const rows = cases(factorsText(levels), { mode: 'pairwise', constraints: 'F1=F1L1, F2=F2L1; F3=F3L2, F4=F4L3' });
    for (const row of rows) {
      expect(row[0] === 'F1L1' && row[1] === 'F2L1').toBe(false);
      expect(row[2] === 'F3L2' && row[3] === 'F4L3').toBe(false);
    }
    const forbidden = new Set(['F1L1|F2L1', 'F3L2|F4L3']);
    expect(missingPairs(levels, rows, (pair) => !forbidden.has(pair))).toEqual([]);
  });

  it('3 つの因子にまたがる禁則も守る', () => {
    const levels = [2, 2, 2];
    const rows = cases(factorsText(levels), { mode: 'pairwise', constraints: 'F1=F1L1, F2=F2L1, F3=F3L1' });
    expect(rows.map((r) => r.join('/'))).not.toContain('F1L1/F2L1/F3L1');
    expect(missingPairs(levels, rows)).toEqual([]);
  });

  it('禁則が重なって作れない組を知らせる。禁則に書いた組そのものは備考に回す', () => {
    // A=a1 なら B は b1 だけ、B=b1 なら C=c1 は禁止。A=a1 と C=c1 の組は、どの行にも入れられない。
    const result = run('A: a1, a2\nB: b1, b2\nC: c1, c2', { mode: 'pairwise', constraints: 'A=a1, B=b2; B=b1, C=c1' });
    if (!result.ok) throw new Error(result.message);
    expect(result.warnings).toHaveLength(1);
    expect(result.warnings?.[0]).toContain('A=a1 と C=c1');
    expect(result.notes?.join('\n')).toContain('禁則に書いた組 2 個');
    const rows = result.tables?.[0]?.rows.map((r) => r.slice(1, -1).join('/'));
    expect(rows).not.toContain('a1/b2/c1');
    expect(rows).not.toContain('a1/b1/c1');
  });
});

describe('デシジョンテーブルの形', () => {
  it('条件を行に、ケースを列に並べ、当てはまる水準に Y を付ける', () => {
    const result = run('OS: Win, Mac\n会員: 会員, 非会員', { layout: 'decision' });
    if (!result.ok || !result.tables) throw new Error('結果がありません');
    const table = result.tables[0];
    expect(table?.columns).toEqual(['条件', '水準', '1', '2', '3', '4']);
    expect(table?.rows).toEqual([
      ['OS', 'Win', 'Y', 'Y', 'N', 'N'],
      ['', 'Mac', 'N', 'N', 'Y', 'Y'],
      ['会員', '会員', 'Y', 'N', 'Y', 'N'],
      ['', '非会員', 'N', 'Y', 'N', 'Y'],
      ['期待する結果', '', '', '', '', ''],
    ]);
    expect(result.output.split('\n')[0]).toBe('条件\t水準\t1\t2\t3\t4');
  });

  it('ケースが 1,000 を超えるときは、列に並べずに知らせる', () => {
    expect(run(factorsText([10, 10, 11]), { layout: 'decision' }).ok).toBe(false);
    expect(run(factorsText([10, 10, 10]), { layout: 'decision' }).ok).toBe(true);
  });
});
