# genba-tools（現場ツール）

日本の開発現場でよく使う変換や確認を、ブラウザの中だけで行うツール集です。選んだファイルはサーバーに送りません。サイト名は仮のものです。

## ツール

作るツール 40 個の計画と今の状態は [docs/catalog.md](docs/catalog.md) にあります。設計とデザインの決まりは [docs/design.md](docs/design.md) にあります。

## 開発

前提: Node.js 22.23.4 以上。

```powershell
npm install
npm run dev
```

期待される結果: `http://localhost:4321/` でサイトが開きます。

## 検証

```powershell
npm test
npm run check
npm run build
```

期待される結果: テストがすべて通り、型チェックのエラーが 0 件で、`dist/` に静的ファイルが出ます。

## 仕組み

- Astro の静的サイトです。サーバー側の処理はありません。外部のフォントやスクリプトも読み込みません。
- 文字を入れると文字が出るツールは、`src/tools/text/` に 1 ファイルで書きます。画面は共通の部品が作ります。
- ファイルを読むなどの専用の画面を持つツールは、`src/tools/custom/` に画面を、`src/lib/` に処理を置きます。
- 1 つのツールに、用途別の設定で開く入口ページを複数付けられます。

```mermaid
flowchart LR
  T[tools/text/*.ts<br/>文字のツール] --> R[registry.ts<br/>登録簿]
  C[tools/custom.ts<br/>専用の画面のツール] --> R
  R --> I[index.astro<br/>一覧と検索]
  R --> P[ToolPage.astro<br/>ツールと入口ページ]
  P --> G[TextToolPage.astro<br/>共通の画面]
  P --> S[tools/custom/*.astro<br/>専用の画面]
```

ツールの足し方は [docs/design.md](docs/design.md) の「ツールの 2 つの形」にあります。

## 公開

GitHub Pages に公開します。main にプッシュすると、`.github/workflows/deploy.yml` がテスト・型チェック・ビルドを実行し、通ったときだけ公開します。

- 前提: GitHub のリポジトリの Settings → Pages で、Source が「GitHub Actions」になっていること。
- 公開先の URL とサブフォルダ（`/genba-tools`）は、ワークフローが環境変数 `SITE_URL` と `BASE_PATH` でビルドに渡します。手元では指定しないので、ルート（`/`）で動きます。
- サイト内のリンクは `src/lib/paths.ts` の `sitePath()` で作ります。`/` で始まる道を直接書くと、サブフォルダで公開したときに切れます。

サブフォルダ付きのビルドを手元で確かめるとき:

```powershell
$env:SITE_URL = 'https://example.github.io'; $env:BASE_PATH = '/genba-tools'; npm run build; npx astro preview
```

期待される結果: `http://localhost:4321/genba-tools/` でサイトが開き、リンクがすべて `/genba-tools/` で始まります。

ロールバック: 問題のあるコミットを `git revert` して main にプッシュすると、前の内容で公開し直されます。
