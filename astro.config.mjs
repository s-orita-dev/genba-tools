// @ts-check
import { defineConfig } from 'astro/config';

// 公開先の URL は環境変数で渡す。手元では指定せず、ルート（/）で動かす。
// GitHub Pages では .github/workflows/deploy.yml が、公開先に合わせた値を渡す。
// 独自ドメインに移すときは、渡す値を変えるだけでよい。
const site = process.env.SITE_URL || undefined;
const base = process.env.BASE_PATH || '/';

// https://astro.build/config
export default defineConfig({ site, base });
