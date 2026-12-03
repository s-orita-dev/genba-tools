import { configDefaults, defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // サブセッションの作業フォルダ（.claude/worktrees）にあるテストを拾わない。
    exclude: [...configDefaults.exclude, '.claude/**'],
    // 大きな入力のテストは、ビルドと重なったときや CI の遅い機械で 5 秒（既定値）を超えることがある。
    // 時間の検査は「入力の大きさに対して極端に遅くならないこと」を見るためのもので、
    // 上限は実測の数倍以上に取ってある。
    testTimeout: 60_000,
  },
});
