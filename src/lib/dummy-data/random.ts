// 種（seed）から決まる疑似乱数。Math.random を使わないので、同じ種なら同じ並びになる。
// 方式は mulberry32（32 ビットの状態を持つ、短くて速い生成器）。暗号には使えないが、テストデータには足りる。

export interface Random {
  /** 0 以上 1 未満の数。 */
  next(): number;
  /** 0 以上 n 未満の整数。 */
  int(n: number): number;
  /** 並びから 1 つ選ぶ。 */
  pick<T>(items: readonly T[]): T;
}

export function createRandom(seed: number): Random {
  let state = Math.trunc(seed) >>> 0;
  const next = (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (n: number): number => Math.floor(next() * n);
  return {
    next,
    int,
    pick: <T>(items: readonly T[]): T => {
      const item = items[int(items.length)];
      if (item === undefined) throw new Error('空の並びからは選べません');
      return item;
    },
  };
}
