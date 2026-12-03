import { optNumber, optString, tableResult, type OptionValues, type TextResult, type TextTable, type TextTool } from '../types';
import { splitLines } from '../../lib/text/text';

// 因子と水準から、テストの組み合わせを作る。全部の組み合わせ（直積）か、ペアワイズ（2 因子間網羅）で減らしたもの。
// 組み合わせは「因子ごとの水準の番号」の並び（number[]）で持ち、表にするときに名前へ戻す。

interface Factor {
  name: string;
  levels: string[];
}

/** 禁則 1 つ。すべての条件（因子の番号と水準の番号）に当たる行を作らない。 */
type Constraint = readonly (readonly [factor: number, level: number])[];

type Parsed<T> = { ok: true; value: T } | { ok: false; message: string };

// ---- 入力を読む ----

const NAME_SEPARATOR = /[:：\t]/;
const LEVEL_SEPARATOR = /[,、，\t]/;

function parseFactors(input: string): Parsed<Factor[]> {
  const factors: Factor[] = [];
  const lines = splitLines(input);
  for (const [index, raw] of lines.entries()) {
    const line = raw.trim();
    if (line === '') continue;
    const at = line.search(NAME_SEPARATOR);
    const where = `${index + 1} 行目`;
    if (at < 0) return { ok: false, message: `${where}に、因子の名前と水準を分ける「:」がありません。「OS: Windows, Mac」の形で入れてください。` };
    const name = line.slice(0, at).trim();
    const levels = line
      .slice(at + 1)
      .split(LEVEL_SEPARATOR)
      .map((s) => s.trim())
      .filter((s) => s !== '');
    if (name === '') return { ok: false, message: `${where}に因子の名前がありません。「:」の前に名前を入れてください。` };
    if (levels.length === 0) return { ok: false, message: `${where}の「${name}」に水準がありません。「:」の後に「,」で区切って入れてください。` };
    const repeated = levels.find((level, i) => levels.indexOf(level) !== i);
    if (repeated !== undefined) return { ok: false, message: `${where}の「${name}」に、水準「${repeated}」が 2 回あります。1 つにしてください。` };
    if (factors.some((f) => f.name === name)) return { ok: false, message: `因子「${name}」が 2 回あります。名前を変えるか、1 行にまとめてください。` };
    factors.push({ name, levels });
  }
  if (factors.length === 0) {
    return { ok: false, message: '因子を 1 行に 1 つ、「OS: Windows, Mac」の形で入れてください。Excel から貼った表（1 列目が因子、2 列目から水準）も読めます。' };
  }
  return { ok: true, value: factors };
}

function parseConstraints(text: string, factors: readonly Factor[]): Parsed<Constraint[]> {
  const constraints: Constraint[] = [];
  for (const part of text.split(/[;；\n]/)) {
    if (part.trim() === '') continue;
    const conditions: [number, number][] = [];
    for (const condition of part.split(/[,、，]/)) {
      if (condition.trim() === '') continue;
      const [name = '', level, ...rest] = condition.split(/[=＝]/).map((s) => s.trim());
      if (level === undefined || rest.length > 0) {
        return { ok: false, message: `禁則の「${condition.trim()}」が読めません。「OS=Mac, ブラウザ=IE」のように、因子=水準 を「,」で並べてください。` };
      }
      const factor = factors.findIndex((f) => f.name === name);
      if (factor < 0) return { ok: false, message: `禁則の因子「${name}」が、入力にありません。` };
      const levelIndex = factors[factor]?.levels.indexOf(level) ?? -1;
      if (levelIndex < 0) return { ok: false, message: `禁則の水準「${name}=${level}」が、入力の「${name}」にありません。` };
      if (conditions.some(([f]) => f === factor)) return { ok: false, message: `禁則「${part.trim()}」に、因子「${name}」が 2 回あります。禁則を 2 つに分けてください。` };
      conditions.push([factor, levelIndex]);
    }
    if (conditions.length > 0) constraints.push(conditions);
  }
  return { ok: true, value: constraints };
}

/** 決まっている所だけで、禁則に当たるか。決まっていない因子は undefined。 */
function violates(row: readonly (number | undefined)[], constraints: readonly Constraint[]): boolean {
  return constraints.some((c) => c.every(([factor, level]) => row[factor] === level));
}

// ---- 全部の組み合わせ ----

function product(factors: readonly Factor[]): bigint {
  return factors.reduce((n, f) => n * BigInt(f.levels.length), 1n);
}

function allCombinations(counts: readonly number[], constraints: readonly Constraint[]): { rows: number[][]; excluded: number } {
  const rows: number[][] = [];
  let excluded = 0;
  const row = counts.map(() => 0);
  for (;;) {
    if (violates(row, constraints)) excluded++;
    else rows.push([...row]);
    // 最後の因子から繰り上げる（左の因子ほどゆっくり変わる、表で読みやすい並び）。
    let i = counts.length - 1;
    while (i >= 0 && row[i] === (counts[i] ?? 1) - 1) row[i--] = 0;
    if (i < 0) return { rows, excluded };
    row[i] = (row[i] ?? 0) + 1;
  }
}

// ---- ペアワイズ ----

// 2 つの因子 i < j と、その水準 a・b の組を、1 本の通し番号にする。網羅したかを配列で持つため。
class PairIndex {
  readonly total: number;
  private readonly base: number[][];

  constructor(private readonly counts: readonly number[]) {
    this.base = counts.map(() => counts.map(() => 0));
    let total = 0;
    for (let i = 0; i < counts.length; i++) {
      for (let j = i + 1; j < counts.length; j++) {
        (this.base[i] as number[])[j] = total;
        total += (counts[i] ?? 0) * (counts[j] ?? 0);
      }
    }
    this.total = total;
  }

  of(i: number, a: number, j: number, b: number): number {
    return i < j ? (this.base[i]?.[j] ?? 0) + a * (this.counts[j] ?? 0) + b : this.of(j, b, i, a);
  }

  /** 2 つの因子の組ごとの、通し番号の始まりと数。 */
  blocks(): [start: number, size: number][] {
    const blocks: [number, number][] = [];
    for (let i = 0; i < this.counts.length; i++) {
      for (let j = i + 1; j < this.counts.length; j++) blocks.push([this.base[i]?.[j] ?? 0, (this.counts[i] ?? 0) * (this.counts[j] ?? 0)]);
    }
    return blocks;
  }

  /** 通し番号から、因子と水準に戻す。 */
  decode(index: number): [number, number, number, number] {
    for (let i = 0; i < this.counts.length; i++) {
      for (let j = i + 1; j < this.counts.length; j++) {
        const start = this.base[i]?.[j] ?? 0;
        const size = (this.counts[i] ?? 0) * (this.counts[j] ?? 0);
        if (index < start + size) {
          const offset = index - start;
          const cj = this.counts[j] ?? 1;
          return [i, Math.floor(offset / cj), j, offset % cj];
        }
      }
    }
    throw new Error(`組の番号 ${index} が範囲の外です`);
  }
}

// 1 行を埋める探索の上限。禁則が込み入っていて、これを超えたら、その組は作れないものとして扱う。
const SEARCH_BUDGET = 200_000;
// 1 行ごとに試す、最初の組の数の上限。因子が多いときに時間が延びすぎないようにする。
const MAX_SEEDS = 100;

/**
 * 貪欲法（AETG に近い形）で、どの 2 因子のどの水準の組も 1 回は出る行の集まりを作る。乱数は使わない。
 * 1. まだ出ていない組を 1 つ選び、その 2 つの因子を決める。
 * 2. 残りの因子を水準の多い順に、まだ出ていない組を一番多く増やす水準で決める。禁則に当たれば次の候補へ戻る。
 * 3. 行が作れなければ、その組は禁則のせいで作れない組として除く。
 */
function pairwise(counts: readonly number[], constraints: readonly Constraint[]): { rows: number[][]; impossible: number[] } {
  const index = new PairIndex(counts);
  const covered = new Uint8Array(index.total);
  const rows: number[][] = [];
  const impossible: number[] = [];
  const order = counts.map((_, i) => i).sort((a, b) => (counts[b] ?? 0) - (counts[a] ?? 0) || a - b);

  // 因子と水準ごとの、まだ出ていない組の数。
  // 最初は、ほかの因子の水準の数の合計。
  const levelTotal = counts.reduce((n, c) => n + c, 0);
  const remaining = counts.map((count) => Array.from({ length: count }, () => levelTotal - count));
  const cover = (i: number, a: number, j: number, b: number) => {
    const pair = index.of(i, a, j, b);
    if (covered[pair] !== 0) return;
    covered[pair] = 1;
    (remaining[i] as number[])[a] = (remaining[i]?.[a] ?? 0) - 1;
    (remaining[j] as number[])[b] = (remaining[j]?.[b] ?? 0) - 1;
  };

  const gain = (row: readonly (number | undefined)[], factor: number, level: number): number => {
    let n = 0;
    for (let g = 0; g < row.length; g++) {
      const other = row[g];
      if (g !== factor && other !== undefined && covered[index.of(factor, level, g, other)] === 0) n++;
    }
    return n;
  };

  /** seed の組を含む 1 行を作る。禁則のせいで作れなければ null。 */
  const buildRow = (seed: number): number[] | null => {
    const [i, a, j, b] = index.decode(seed);
    const row: (number | undefined)[] = counts.map(() => undefined);
    row[i] = a;
    row[j] = b;
    const rest = order.filter((f) => f !== i && f !== j);
    let budget = SEARCH_BUDGET;
    const fill = (k: number): boolean => {
      if (violates(row, constraints)) return false;
      if (k === rest.length) return true;
      if (--budget < 0) return false;
      const factor = rest[k] ?? 0;
      const candidates = Array.from({ length: counts[factor] ?? 0 }, (_, level) => ({ level, score: gain(row, factor, level) }));
      // 同点なら、まだ出ていない組が多く残っている水準を先にする（後の行で困らないように）。
      const left = remaining[factor] ?? [];
      candidates.sort((x, y) => y.score - x.score || (left[y.level] ?? 0) - (left[x.level] ?? 0) || x.level - y.level);
      for (const { level } of candidates) {
        row[factor] = level;
        if (fill(k + 1)) return true;
      }
      row[factor] = undefined;
      return false;
    };
    return fill(0) ? row.map((v) => v ?? 0) : null;
  };

  const newPairs = (row: readonly number[]): number => {
    let n = 0;
    for (let x = 0; x < row.length; x++) {
      for (let y = x + 1; y < row.length; y++) if (covered[index.of(x, row[x] ?? 0, y, row[y] ?? 0)] === 0) n++;
    }
    return n;
  };

  let cursor = 0;
  for (;;) {
    while (cursor < index.total && covered[cursor] !== 0) cursor++;
    if (cursor >= index.total) break;
    const first = buildRow(cursor);
    if (!first) {
      cover(...index.decode(cursor));
      impossible.push(cursor);
      continue;
    }
    // 最初の組から作った行のほかに、2 つの因子の組ごとに、まだ出ていない最初の組から行を作ってみて、
    // 新しく出る組が一番多い行を採る。1 つの組だけから作るより、行の数が 2〜3 割減る。
    let best = first;
    let bestGain = newPairs(first);
    for (const [start, size] of index.blocks().slice(0, MAX_SEEDS)) {
      const seed = covered.subarray(start, start + size).indexOf(0);
      if (seed < 0 || start + seed === cursor) continue;
      const row = buildRow(start + seed);
      const rowGain = row ? newPairs(row) : 0;
      if (row && rowGain > bestGain) [best, bestGain] = [row, rowGain];
    }
    for (let x = 0; x < best.length; x++) {
      for (let y = x + 1; y < best.length; y++) cover(x, best[x] ?? 0, y, best[y] ?? 0);
    }
    rows.push(best);
  }
  return { rows, impossible };
}

// ---- 表にする ----

const MAX_DECISION_CASES = 1000;

function caseTable(factors: readonly Factor[], rows: readonly number[][]): TextTable {
  return {
    columns: ['No.', ...factors.map((f) => f.name), '期待する結果'],
    rows: rows.map((row, n) => [String(n + 1), ...row.map((level, f) => factors[f]?.levels[level] ?? ''), '']),
  };
}

// 条件を行に、ケースを列に並べる。因子の名前は、その因子の最初の行にだけ書く（設計書の結合セルと同じ見た目）。
function decisionTable(factors: readonly Factor[], rows: readonly number[][]): TextTable {
  const body = factors.flatMap((factor, f) =>
    factor.levels.map((level, l) => [l === 0 ? factor.name : '', level, ...rows.map((row) => (row[f] === l ? 'Y' : 'N'))]),
  );
  return {
    columns: ['条件', '水準', ...rows.map((_, n) => String(n + 1))],
    rows: [...body, ['期待する結果', '', ...rows.map(() => '')]],
  };
}

const formatCount = (n: bigint | number) => n.toLocaleString('en-US');

function run(input: string, options: OptionValues): TextResult {
  const parsedFactors = parseFactors(input);
  if (!parsedFactors.ok) return parsedFactors;
  const factors = parsedFactors.value;
  const parsedConstraints = parseConstraints(optString(options, 'constraints'), factors);
  if (!parsedConstraints.ok) return parsedConstraints;
  const constraints = parsedConstraints.value;
  const counts = factors.map((f) => f.levels.length);
  const total = product(factors);
  const mode = optString(options, 'mode');

  const notes: string[] = [];
  const warnings: string[] = [];
  let rows: number[][];
  if (mode === 'pairwise' && factors.length >= 2) {
    const result = pairwise(counts, constraints);
    rows = result.rows;
    const index = new PairIndex(counts);
    const name = (pair: number) => {
      const [i, a, j, b] = index.decode(pair);
      return `${factors[i]?.name}=${factors[i]?.levels[a]} と ${factors[j]?.name}=${factors[j]?.levels[b]}`;
    };
    // 禁則に書いた 2 つの組そのものは、作れなくて当たり前なので備考に回す。それ以外（3 つ以上の禁則が重なって作れない組）を知らせる。
    const named = result.impossible.filter((pair) => {
      const [i, a, j, b] = index.decode(pair);
      return constraints.some((c) => c.every(([f, l]) => (f === i && l === a) || (f === j && l === b)));
    });
    const hidden = result.impossible.filter((pair) => !named.includes(pair));
    notes.push(`全部の組み合わせ ${formatCount(total)} 通りを、ペアワイズで ${formatCount(rows.length)} 通りにしました。どの 2 つの因子の、どの水準の組も 1 回は出ます。`);
    if (named.length > 0) notes.push(`禁則に書いた組 ${formatCount(named.length)} 個は作っていません。`);
    if (hidden.length > 0) {
      const shown = hidden.slice(0, 20).map(name);
      warnings.push(
        `禁則が重なるため、次の ${formatCount(hidden.length)} 個の組はどの行にも入れられませんでした: ${shown.join('、')}${hidden.length > shown.length ? ' ほか' : ''}`,
      );
    }
  } else {
    const limit = optNumber(options, 'limit');
    if (total > BigInt(Math.max(0, Math.trunc(limit)))) {
      return {
        ok: false,
        message: `全部の組み合わせは ${formatCount(total)} 通りで、上限の ${formatCount(limit)} 通りを超えるので作りませんでした。ペアワイズで減らすか、上限を上げてください。`,
      };
    }
    const result = allCombinations(counts, constraints);
    rows = result.rows;
    notes.push(`全部の組み合わせは ${formatCount(total)} 通りです。`);
    if (result.excluded > 0) notes.push(`禁則に当たる ${formatCount(result.excluded)} 通りを除き、${formatCount(rows.length)} 通りにしました。`);
    if (mode === 'pairwise') notes.push('因子が 1 つなので、ペアワイズでも全部の水準を並べました。');
  }
  if (rows.length === 0) return { ok: false, message: 'どの組み合わせも禁則に当たります。禁則を見直してください。' };

  if (optString(options, 'layout') === 'decision') {
    if (rows.length > MAX_DECISION_CASES) {
      return {
        ok: false,
        message: `${formatCount(rows.length)} 通りは、ケースを列に並べるには多すぎます（${formatCount(MAX_DECISION_CASES)} 列まで）。ペアワイズで減らすか、表の形を「行がケース」にしてください。`,
      };
    }
    return tableResult([decisionTable(factors, rows)], { warnings, notes });
  }
  return tableResult([caseTable(factors, rows)], { warnings, notes });
}

export const tool: TextTool = {
  slug: 'decision-table',
  name: '条件の組み合わせ表を作る',
  summary:
    '因子と水準を並べると、テストの組み合わせを表にします。全部の組み合わせか、ペアワイズ法（どの 2 つの因子の組も 1 回は出る）で減らしたものを、テスト仕様書にそのまま貼れる形で出します。',
  category: 'design',
  input: {
    label: '因子と水準（1 行に 1 つの因子）',
    placeholder: 'OS: Windows, Mac, Linux\nブラウザ: Chrome, Edge, Firefox, Safari\n会員: 会員, 非会員\n支払い: カード, 振込, 代引き',
  },
  options: [
    {
      kind: 'select',
      id: 'mode',
      label: '作り方',
      choices: [
        { value: 'all', label: '全部の組み合わせ' },
        { value: 'pairwise', label: 'ペアワイズで減らす' },
      ],
      default: 'all',
    },
    {
      kind: 'select',
      id: 'layout',
      label: '表の形',
      choices: [
        { value: 'cases', label: '行がケース（テスト仕様書の形）' },
        { value: 'decision', label: '列がケース（デシジョンテーブル）' },
      ],
      default: 'cases',
    },
    {
      kind: 'text',
      id: 'constraints',
      label: '組み合わせない条件（禁則）',
      default: '',
      placeholder: 'OS=Mac, ブラウザ=Edge; OS=Linux, ブラウザ=Safari',
      note: '因子=水準 を「,」で並べると、そのすべてに当たる行を作りません。禁則が 2 つ以上なら「;」で区切ります。',
    },
    {
      kind: 'number',
      id: 'limit',
      label: '全部の組み合わせの上限',
      default: 10_000,
      min: 1,
      max: 100_000,
      showWhen: { id: 'mode', equals: 'all' },
      note: 'これより多いときは作らずに、組み合わせの数を知らせます。',
    },
  ],
  output: { label: '組み合わせ表（タブ区切り）', fileName: 'test-cases.tsv' },
  run,
  entries: [
    {
      slug: 'all-combinations',
      title: '条件の全部の組み合わせを出す',
      summary: '因子と水準から、全部の組み合わせ（直積）を No. と「期待する結果」の列付きで出します。Excel のテスト仕様書にそのまま貼れます。',
      preset: { mode: 'all', layout: 'cases' },
    },
    {
      slug: 'pairwise',
      title: 'ペアワイズ法でテストケースを減らす',
      summary: 'どの 2 つの因子の、どの水準の組も 1 回は出るようにして、組み合わせの数を減らします。元の数と減らした後の数を出します。',
      preset: { mode: 'pairwise', layout: 'cases' },
    },
    {
      slug: 'yn-table',
      title: 'デシジョンテーブルを Y と N で作る',
      summary: '条件を行に、ケースを列に並べ、それぞれのケースで当てはまる水準に Y を付けた表を作ります。',
      preset: { mode: 'all', layout: 'decision' },
    },
  ],
};
