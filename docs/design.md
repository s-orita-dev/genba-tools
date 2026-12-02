# 設計とデザインの決まり

このサイトにツールを足す人（人でも AI でも）が、最初に読む文書です。

## 守ること

1. **通信しない。** 処理はすべてブラウザの中で行う。`fetch`、外部のフォント、CDN、計測タグ、`localStorage` への入力内容の保存は使わない。ライブラリは npm で入れてバンドルする。
2. **処理と画面を分ける。** 処理は `src/lib/<ツール名>/` に、DOM に触らない関数として書く。画面（`.astro` の `<script>`）は、入力を受けて関数を呼び、結果を表示するだけにする。
3. **処理にはテストを書く。** vitest で、利用者から見える結果（入力と出力）を確かめる。内部の関数の呼ばれ方は確かめない。
4. **入力は境界で確かめる。** ファイルの大きさ、読み込んだ JSON の形などは、受け取った所で確かめる。処理の関数の中では型を信じる。
5. **画面に出す文字は `textContent` で入れる。** `innerHTML` は使わない。
6. **例外を握りつぶさない。** 利用者には何が起きたかと次にすることを伝え、`console.error` に元の例外を残す。

## ツールを足す手順

1. `src/tools/registry.ts` の該当行を `status: 'ready'` にする（行が無ければ足す）。
2. `src/lib/<ツール名>/` に処理とテストを書く。
3. `src/pages/tools/<slug>.astro` に画面を作る。`slug` は登録簿と同じにする。

`npm test`、`npm run check`、`npm run build` がすべて通ること。

## 画面の部品

共通の見た目は `src/layouts/Base.astro` の全体スタイルにある。ツールのページに `<style>` を足すのは、そのツールにしか無い部品のときだけにする。色は必ず変数（`--ink`、`--blueprint` など）を使う。ライトとダークの両方で読めること。

| 部品 | 使い方 |
|---|---|
| ファイルを選ぶ枠 | `<FileDrop id="drop" note="…" accept="…" />` と、`wireFileDrop`（`src/lib/ui.ts`） |
| 見出しと説明 | `<h1>` と `<p class="lead">`。文言は登録簿の `name` と `summary` を使う |
| 入力欄 | `<div class="field">` の中に `<label>` と入力。補足は `<p class="field-note">`。チェックボックスの組は `<fieldset class="field">` と `<legend>` |
| 入力欄を横に並べる | `<div class="row">` |
| 項目と値の一覧 | `<dl class="facts">` |
| 中身の表示 | `<pre class="preview">`。等幅で、長いときはスクロールする |
| 注意や失敗の知らせ | `<p class="message">` または `<div class="message">`。失敗は `role="alert"`、注意は `role="status"` |
| 主な操作のボタン | `<button class="primary">`。1 画面に 1 つだけ。ほかのボタンは素の `<button>` |
| 等幅の文字 | `class="mono"` |

DOM の道具は `src/lib/ui.ts` にある（`el`、`formatSize`、`saveFile`、`copyText`、`wireFileDrop`）。同じものを各ページに書かない。足りない道具は `ui.ts` に足す。

手本は `src/pages/tools/encoding.astro`。

## 画面の流れ

どのツールも、上から下へ「入れる → 確かめる → 受け取る」の順に並べる。

1. 入力（ファイルの枠か、貼り付ける欄）
2. 読み取った結果と、選べる設定
3. 出力（表示、コピー、保存）

結果の部分は、入力があるまで `hidden` にしておく。設定を変えたら、ボタンを押さなくても表示を更新する。

ただし、外に持ち出した結果と対になるデータは、持ち出した時点で固定する。たとえばマスキングの対応表は、伏せた結果をコピーした時点のものを使い続ける。表示に合わせて作り直すと、AI に貼った内容と番号がずれて、別の値に戻ってしまう。

大きな入力では、1 回の処理に掛かる時間を測る。100 ミリ秒を超えるなら、入力が止まってから処理し、表示は先頭だけにする（コピーと保存は全文）。

## 文言

- 利用者の言葉で書く。仕組みの名前ではなく、利用者がすることを書く。
- ボタンは、押すと起きることを書く（「変換して保存」）。押した後の知らせも同じ言葉を使う（「…として保存しました」）。
- 失敗の知らせは、何が起きたかと次にすることを書く。謝らない。
- 文体は「です・ます」。記号で飾らない。英字だけの見出しは使わない。

## 各ツールの仕様

### ログのマスキング（slug: `masking`、処理: `src/lib/masking/`）

ログや設定ファイルを生成 AI やチャットに貼る前に、秘密の値を仮の値に置き換える。AI の答えは、対応表で元の値に戻して読む。

データの形:

```ts
type MaskKind = 'ipv4' | 'ipv6' | 'email' | 'secret' | 'phone' | 'word';

interface MappingEntry {
  placeholder: string; // 例: <IP_1>
  original: string;
  kind: MaskKind;
}

interface MaskOptions {
  kinds: ReadonlySet<MaskKind>;
  words: readonly string[]; // 利用者が指定した語（社名、氏名、ホスト名など）
}

function mask(text: string, options: MaskOptions): { masked: string; mapping: MappingEntry[] };
function unmask(text: string, mapping: readonly MappingEntry[]): string;
function parseMapping(json: string): MappingEntry[]; // 形が違えば、理由の分かる例外を投げる
```

決まり:

- 同じ値には同じ仮の値を使う（`10.0.0.5` が 3 回出たら、3 回とも `<IP_1>`）。別の値には別の番号を振る。こうすると、AI がログの中の関係を読み取れる。
- `unmask(mask(t).masked, mapping) === t` が、どんな入力でも成り立つこと。元の文章に `<IP_1>` のような文字列が初めから入っている場合も含む。
- 種類ごとの検出は 1 つの表（種類、仮の値の接頭辞、画面の名前、正規表現）にまとめる。条件分岐を散らさない。
- `secret` は、AWS のアクセスキー、`Bearer` の後ろのトークン、JWT、`password=`・`token=`・`api_key:` などの後ろの値を対象にする。キーの名前は残し、値だけを置き換える。
- `word` は長い語から先に置き換える（「山田太郎」と「山田」の両方があるとき）。
- 検出が重なったときは、先に始まるほう、同じ位置なら長いほうを採る。

画面:

- 上に切り替え（「伏せる」と「元に戻す」）。
- 伏せる: 貼り付ける欄（ファイルも可）、伏せる種類のチェックボックス、追加で伏せる語（1 行に 1 つ）、伏せた結果とコピーのボタン、置き換えた件数の種類ごとの内訳、対応表の保存（JSON）。
- 元に戻す: 対応表のファイルを選ぶ、AI の答えを貼る欄、戻した結果とコピーのボタン。同じ画面で伏せた直後は、対応表を選び直さなくても戻せる。
- 対応表には元の値が入っている。保存の近くに「対応表は外に出さないでください」と書く。

### Excel の表を Markdown に変換（slug: `excel-to-markdown`、処理: `src/lib/excel-to-markdown/`）

Excel の表を Markdown の表にして、AI やレビューに渡しやすくする。今回は普通の表だけを対象にする。方眼紙のレイアウト、図形、画像は対象外。

Excel の読み込みには SheetJS を使う。npm の `xlsx` は古いので、公式の配布元（`https://cdn.sheetjs.com/`）の最新版の tgz を `npm install` で入れる。実行時に外へ取りに行かないこと。

データの形:

```ts
// SheetJS に依存しない、表の中間の形。変換の関数はこれだけを受け取る。
interface SheetGrid {
  name: string;
  hidden: boolean;
  rows: string[][]; // 表示されている文字（日付や数値は書式を当てた後）
  merges: { top: number; left: number; bottom: number; right: number }[];
}

interface MarkdownOptions {
  firstRowIsHeader: boolean;
  fillMerged: boolean; // 結合セルの値を、結合した範囲の全部に入れる
}

function readWorkbook(bytes: Uint8Array): SheetGrid[]; // SheetJS を使うのはここだけ
function gridToMarkdown(grid: SheetGrid, options: MarkdownOptions): string;
```

決まり:

- 1 枚のシートの中で、空の行で区切られた範囲は別々の表にする。
- 前後の空の行と空の列は落とす。
- セルの中の `|` は `\|` に、改行は `<br>` にする。
- `firstRowIsHeader` が false のときは、空の見出しの行を置く（Markdown の表には見出しが必要なため）。
- 出力は、シートごとに `## シート名` を付けてつなぐ。
- 非表示のシートは最初は選ばない。

画面:

- ファイルの枠（`.xlsx`・`.xlsm`・`.xls`、20 MB まで）。
- シートのチェックボックス（非表示のシートにはそう書く）、設定の 2 つのチェックボックス。
- Markdown の表示、コピーのボタン、`.md` で保存するボタン。
- パスワード付きや壊れたファイルは、読めなかったことと理由を知らせる。
