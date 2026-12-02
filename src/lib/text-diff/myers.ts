// Myers 法（"An O(ND) Difference Algorithm and Its Variations", 1986）の、線形の記憶域で動く形。
// 列は数値の配列で受け取る。行や文字を数値に置き換えるのは呼ぶ側の仕事にして、ここは比べることだけをする。
//
// 差が大きい入力（全部の行が違う 5 万行など）では O(ND) が数十億回の計算になり、画面が固まる。
// そこで、計算の量に上限（budget）を設ける。上限を使い切った範囲は、最短の差分を探すのをやめて
// 「前の範囲を全部消して、後の範囲を全部足した」ものとして返し、approximate を true にする。

/** 同じ部分は equal、a にだけある部分は delete、b にだけある部分は insert。 */
export type EditOp = 'equal' | 'delete' | 'insert';

export interface Edit {
  op: EditOp;
  /** a の中の位置（delete と equal）。insert では、その直前までに a を読んだ数。 */
  aIndex: number;
  /** b の中の位置（insert と equal）。delete では、その直前までに b を読んだ数。 */
  bIndex: number;
  length: number;
}

export interface MyersResult {
  edits: Edit[];
  /** 計算の上限に達して、一部を最短でない差分で済ませたとき true。 */
  approximate: boolean;
  /** 使った計算の量。budget と同じ単位。 */
  work: number;
}

interface Budget {
  remaining: number;
  exhausted: boolean;
}

/** a を b に変える編集の列を返す。隣り合う同じ種類の編集はまとめる。 */
export function diffSequences(a: ArrayLike<number>, b: ArrayLike<number>, budget = 20_000_000): MyersResult {
  const budgetState: Budget = { remaining: budget, exhausted: false };
  const ops: EditOp[] = [];
  // 位置ごとの 1 文字単位の編集を積み、最後にまとめる。
  const max = a.length + b.length + 2;
  const vf = new Int32Array(2 * max + 2);
  const vb = new Int32Array(2 * max + 2);
  compare(a, 0, a.length, b, 0, b.length, vf, vb, max, ops, budgetState);
  return { edits: collapse(ops), approximate: budgetState.exhausted, work: budget - Math.max(0, budgetState.remaining) };
}

function collapse(ops: readonly EditOp[]): Edit[] {
  const edits: Edit[] = [];
  let ai = 0;
  let bi = 0;
  for (const op of ops) {
    const last = edits[edits.length - 1];
    if (last && last.op === op) {
      last.length += 1;
    } else {
      edits.push({ op, aIndex: ai, bIndex: bi, length: 1 });
    }
    if (op !== 'insert') ai += 1;
    if (op !== 'delete') bi += 1;
  }
  return edits;
}

function push(ops: EditOp[], op: EditOp, count: number): void {
  for (let i = 0; i < count; i += 1) ops.push(op);
}

/** a[aLo, aHi) と b[bLo, bHi) を比べて、編集を ops に左から順に積む。 */
function compare(
  a: ArrayLike<number>,
  aLo: number,
  aHi: number,
  b: ArrayLike<number>,
  bLo: number,
  bHi: number,
  vf: Int32Array,
  vb: Int32Array,
  offset: number,
  ops: EditOp[],
  budget: Budget,
): void {
  // 先頭と末尾の同じ部分は、探索の前に落とす。設定ファイルの比較では、ほとんどがここで済む。
  let prefix = 0;
  while (aLo + prefix < aHi && bLo + prefix < bHi && a[aLo + prefix] === b[bLo + prefix]) prefix += 1;
  push(ops, 'equal', prefix);
  aLo += prefix;
  bLo += prefix;
  let suffix = 0;
  while (aHi - suffix > aLo && bHi - suffix > bLo && a[aHi - suffix - 1] === b[bHi - suffix - 1]) suffix += 1;
  aHi -= suffix;
  bHi -= suffix;

  if (aLo === aHi) {
    push(ops, 'insert', bHi - bLo);
  } else if (bLo === bHi) {
    push(ops, 'delete', aHi - aLo);
  } else {
    const snake = budget.exhausted ? null : middleSnake(a, aLo, aHi, b, bLo, bHi, vf, vb, offset, budget);
    if (snake === null) {
      push(ops, 'delete', aHi - aLo);
      push(ops, 'insert', bHi - bLo);
    } else {
      const [x, y, u, v] = snake;
      compare(a, aLo, x, b, bLo, y, vf, vb, offset, ops, budget);
      push(ops, 'equal', u - x);
      compare(a, u, aHi, b, v, bHi, vf, vb, offset, ops, budget);
    }
  }
  push(ops, 'equal', suffix);
}

/**
 * 最短の編集の道筋の、真ん中の斜めの区間（snake）を探す。返すのは絶対位置の [x, y, u, v]
 * （a[x, u) と b[y, v) が同じ）。上限を使い切ったら null。
 * 前後の両端は違う要素であること（compare で同じ部分を落としてから呼ぶ）。
 */
function middleSnake(
  a: ArrayLike<number>,
  aLo: number,
  aHi: number,
  b: ArrayLike<number>,
  bLo: number,
  bHi: number,
  vf: Int32Array,
  vb: Int32Array,
  offset: number,
  budget: Budget,
): [number, number, number, number] | null {
  const n = aHi - aLo;
  const m = bHi - bLo;
  const delta = n - m;
  const odd = (delta & 1) !== 0;
  const dMax = Math.ceil((n + m) / 2);
  // vf[offset + k]: 前から k の対角線で届いた x。vb[offset + k]: 後ろから k の対角線で届いた x（後ろからの距離ではなく、範囲の中の位置）。
  vf[offset + 1] = 0;
  vb[offset + 1] = 0;
  for (let d = 0; d <= dMax; d += 1) {
    budget.remaining -= 2 * d + 1;
    if (budget.remaining < 0) {
      budget.exhausted = true;
      return null;
    }
    // 前から
    for (let k = -d; k <= d; k += 2) {
      let x =
        k === -d || (k !== d && vf[offset + k - 1] < vf[offset + k + 1]) ? vf[offset + k + 1] : vf[offset + k - 1] + 1;
      let y = x - k;
      const x0 = x;
      const y0 = y;
      while (x < n && y < m && a[aLo + x] === b[bLo + y]) {
        x += 1;
        y += 1;
      }
      budget.remaining -= x - x0;
      vf[offset + k] = x;
      // 後ろからの探索の k は、前からの k - delta に当たる。
      const kb = delta - k;
      if (odd && kb >= -(d - 1) && kb <= d - 1 && x + vb[offset + kb] >= n) {
        return [aLo + x0, bLo + y0, aLo + x, bLo + y];
      }
    }
    // 後ろから。vb は「後ろから進んだ量」を持つ。
    for (let k = -d; k <= d; k += 2) {
      let x =
        k === -d || (k !== d && vb[offset + k - 1] < vb[offset + k + 1]) ? vb[offset + k + 1] : vb[offset + k - 1] + 1;
      let y = x - k;
      const x0 = x;
      const y0 = y;
      while (x < n && y < m && a[aHi - 1 - x] === b[bHi - 1 - y]) {
        x += 1;
        y += 1;
      }
      budget.remaining -= x - x0;
      vb[offset + k] = x;
      const kf = delta - k;
      if (!odd && kf >= -d && kf <= d && x + vf[offset + kf] >= n) {
        return [aHi - x, bHi - y, aHi - x0, bHi - y0];
      }
    }
  }
  // 両端が違う 2 つの列なら、dMax までに必ず重なる。ここに来たら実装の誤り。
  throw new Error('差分の計算で、前後の探索が重なりませんでした');
}
