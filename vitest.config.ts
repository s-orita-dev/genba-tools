import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // 大きな入力のテストは、ビルドと重なったときや CI の遅い機械で 5 秒（既定値）を超えることがある。
    // 時間の検査は「入力の大きさに対して極端に遅くならないこと」を見るためのもので、
    // 上限は実測の数倍以上に取ってある。
    testTimeout: 60_000,
  },
});
