# genba-tools（現場ツール）

日本の開発現場でよく使う変換や確認を、ブラウザの中だけで行うツール集です。選んだファイルはサーバーに送りません。サイト名は仮のものです。

## ツール

| ツール | 状態 |
|---|---|
| 文字コードの判定と変換 | 公開中 |
| ログのマスキング | 公開中 |
| Excel の表を Markdown に変換 | 公開中 |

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
- ツールは `src/tools/registry.ts` の表に 1 行足して登録します。一覧ページはこの表から作ります。
- 各ツールの処理は `src/lib/<ツール名>/` に、画面に依存しない関数として置き、vitest でテストします。
- 画面は `src/pages/tools/<slug>.astro` に置きます。

```mermaid
flowchart LR
  R[registry.ts<br/>ツールの表] --> I[index.astro<br/>一覧]
  R --> P[tools/encoding.astro<br/>画面]
  P --> L[lib/encoding<br/>判定と変換]
  L --> E[encoding-japanese]
```

## ツールを足す手順

1. `src/tools/registry.ts` に 1 行足す（最初は `status: 'planned'`）。
2. `src/lib/<ツール名>/` に処理とテストを書く。
3. `src/pages/tools/<slug>.astro` に画面を作り、`status` を `'ready'` にする。

`registry.test.ts` が、公開中のツールにページがあることを確かめます。
