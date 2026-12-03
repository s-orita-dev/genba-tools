# 設計とデザインの決まり

このサイトにツールを足す人（人でも AI でも）が、最初に読む文書です。

## 守ること

1. **通信しない。** 処理はすべてブラウザの中で行う。`fetch`、外部のフォント、CDN、計測タグ、`localStorage` への入力内容の保存は使わない。ライブラリは npm で入れてバンドルする。
2. **処理と画面を分ける。** 処理は `src/lib/<ツール名>/` に、DOM に触らない関数として書く。画面（`.astro` の `<script>`）は、入力を受けて関数を呼び、結果を表示するだけにする。
3. **処理にはテストを書く。** vitest で、利用者から見える結果（入力と出力）を確かめる。内部の関数の呼ばれ方は確かめない。
4. **入力は境界で確かめる。** ファイルの大きさ、読み込んだ JSON の形などは、受け取った所で確かめる。処理の関数の中では型を信じる。
5. **画面に出す文字は `textContent` で入れる。** `innerHTML` は使わない。
6. **例外を握りつぶさない。** 利用者には何が起きたかと次にすることを伝え、`console.error` に元の例外を残す。

## ツールの 2 つの形

作るツールの計画は `docs/catalog.md` にある。ツールには 2 つの形がある。

**文字のツール**は、文字を入れると文字が出るもの。`src/tools/text/<slug>.ts` に 1 ファイルで書く。画面は共通の部品が定義から作るので、書くのは次の 2 つだけ。

- `export const tool: TextTool`（`src/tools/types.ts`）。名前、説明、分類、入力欄、設定、変換の関数 `run`、入口ページを 1 か所に書く。
- `src/tools/text/<slug>.test.ts`。`run` の入力と出力を確かめる。

ファイルを置けば登録される。共有のファイルは書き換えない。手本は `src/tools/text/zenkaku-hankaku.ts`。表の結果を返すツールの手本は `src/tools/text/timestamp.ts`。

`run` の決まり:

- DOM に触らない。同じ入力と設定なら、同じ結果を返す。
- 受け付けられない入力は、例外ではなく `{ ok: false, message }` で返す。`message` には、何が起きたかと次にすることを書く。
- 結果が表のときは、`tableResult(tables, { warnings, notes })` で返す。`tables` は `TextTable`（`title`、`columns`、`rows`）の並び。画面は表で出し、コピーと保存の文字（`output`）は `tableResult` が表からタブ区切りで作る。`output` を自分で組み立てない。表と食い違うため。
  - 表が 2 つ以上あるときは、表ごとに見出しの行を付け、空の行を挟んでつなぐ。`title` は画面にだけ出て、コピーする文字には入らない。
  - 貼り戻す先の列に合わせて、値の行だけをコピーさせたいとき（元の値と並べる、など）は `columnsInOutput: false` にする。
  - 読めない行は `[元の値, '（読めません）']` のように短い行にしてよい。画面は足りないセルを空にしてそろえる。
- 結果と一緒に知らせたいことは、`warnings` か `notes` に入れる。
  - `warnings`: 見落とすと困ること。結果が入力の情報を失った、読めない行があった、上限を超えて一部だけ出した、別の文字に変わった、など。赤い枠で出る。
  - `notes`: 数え方や前提の説明、件数のまとめ。「備考」の枠で出る。
  - 迷ったら、利用者がそれを読まずに結果を使ったら困るかで決める。困るなら `warnings`。
- 設定は `optString`・`optBoolean`・`optNumber` で取り出す。日付の設定（`kind: 'date'`）も `optString` で、値は `YYYY-MM-DD` か、選んでいなければ空文字。
- 片方の向きでしか使わない設定には `showWhen: { id, equals }` を付ける。ほかの select の設定（`id`）の値が `equals`（1 つの値か、値の並び）に合うときだけ画面に出る。隠れている間も値は `run` に渡るので、`run` の側で使い分ける。
- 現在の日時や乱数に頼るときは、設定で受け取れるようにして、テストで固定できるようにする。

複数のツールで使う関数は、ツールのファイルから export せず、`src/lib/` に置く。文字ツールのファイルは `tool` だけを export し、ほかの文字ツールのファイルを import しない（`src/rules.test.ts` が確かめる）。今ある共有の関数は次のとおり。

| 置き場 | 中身 |
|---|---|
| `src/lib/text/text.ts` | 行に分ける `splitLines`、行番号を並べる `listNumbers`、`U+3042` の形にする `codePointLabel` |
| `src/lib/sjis/sjis.ts` | 1 文字を Shift_JIS（CP932）にした姿 `sjisOf`、バイト数 `sjisByteLength` |
| `src/lib/date/date.ts` | 暦の計算。年月日 `Ymd` と 1970-01-01 からの日数の行き来、曜日、西暦の書き方。Date を使わないので、タイムゾーンに左右されない |
| `src/lib/date/wareki.ts` | 元号の変換と、西暦か和暦の日付を読む `parseDate` |

**専用の画面を持つツール**は、ファイルを読むもの、入力が 2 つあるもの、結果の表を絞り込んだり選んだりするものなど、上の形に収まらないもの。次の 3 か所に書く。

1. `src/lib/<slug>/` に処理とテスト。
2. `src/tools/custom/<Name>Tool.astro` に画面。ページの外枠と見出しは書かない（`ToolPage.astro` が出す）。入口ページの設定は `preset` で受け取る。
3. `src/tools/custom.ts` に名前・説明・分類・入口ページを足し、`src/components/ToolPage.astro` の表に部品を足す。

手本は `src/tools/custom/EncodingTool.astro`。

## 入口ページ

1 つのツールを、用途別の設定で開くページ。`entries` に書くと `/tools/<slug>/<入口の slug>/` にできる。

- 題名は、検索する人の言葉で書く（「Shift_JIS を UTF-8 に変換」）。ツールの名前の言い換えにしない。
- 説明は、その用途で何が起きるかを 1〜2 文で書く。
- 開いた人がそのまま使える設定にする。設定を変えないと目的を果たせない入口ページは作らない。
- 1 つのツールに 2〜4 個を目安にする。中身の同じページを言葉だけ変えて増やさない。

## 終わりの条件

`npm test`、`npm run check`、`npm run build` がすべて通ること。`npm test` には、決まりの自動チェック（`src/rules.test.ts`）と、登録簿の検査（`src/tools/registry.test.ts`）が入っている。そのうえで、実際の画面で操作して確かめる。

## 見た目の方針

Excel で書かれた設計書と帳票の見た目に合わせる。日本の開発現場の人が毎日見ている形にして、どこにでもある Web サービスの見た目にしない。

- **用紙と罫線**: 白い用紙に黒い罫線。角は丸めない。影やグラデーションは使わない。
- **セルの色に意味を持たせる**: 項目名や見出しのセルは薄い青（`--head`）。利用者が入力する所は薄い黄色（`--field`）。結果は白。Excel の入力用の帳票と同じ決まりなので、色を見ればどこに入れるかが分かる。
- **文書の欄**: どのページも先頭に、システム名・文書名・分類の欄がある（`Base.astro`）。ページの題名（`<h1>`）は文書名の欄に入るので、各ページでは書かない。
- **朱色は印にだけ使う**: 承認印の欄に「外部送信 なし」の印を押している。朱色（`--stamp`）はここ以外で使わない。
- **章の番号**: `<h2>` には自動で「1.」「2.」と番号が付く。表示されていない章は数えない。順番に意味のある並びにする。
- **文字**: BIZ UD ゴシック（Windows に入っている）。データを見せる所は等幅の BIZ UD ゴシック。外部のフォントは読み込まない。
- **飾らない**: アイコン、絵文字、動きは足さない。英字だけの見出し、矢印の付いたリンク、角の丸いカードは使わない。

## 画面の部品

共通の見た目は `src/layouts/Base.astro` の全体スタイルにある。ツールのページに `<style>` を足すのは、そのツールにしか無い部品のときだけにする。色は必ず変数（`--ink`、`--blueprint` など）を使う。ライトとダークの両方で読めること。

| 部品 | 使い方 |
|---|---|
| ファイルを選ぶ枠 | `<FileDrop id="drop" note="…" accept="…" />` と、`wireFileDrop`（`src/lib/ui.ts`） |
| 見出しと説明 | `ToolPage.astro` が出すので、ツールの側では書かない |
| 一覧の表 | `<table class="sheet-table">`。見出しの行は薄い青になる |
| 結果の表 | `<div class="table-scroll" tabindex="0">` で `.sheet-table` を囲む。枠の中で縦と横にスクロールし、見出しの行は上に残る。値のセルは等幅で、数字も右に寄せない。表の上の見出しは `<p class="table-title">`。行が多いときは先頭だけを出し、「先頭の 2,000 行を表示しています。コピーと保存は全部です」のように知らせる |
| 入力欄 | `<div class="field">` の中に `<label>` と入力。補足は `<p class="field-note">`。チェックボックスの組は `<fieldset class="field">` と `<legend>`。日付は `<input type="date">`（薄い黄色になる） |
| 入力欄を横に並べる | `<div class="row">` |
| 項目と値の一覧 | `<dl class="facts">` |
| 中身の表示 | `<pre class="preview">`。等幅で、長いときはスクロールする |
| 注意や失敗の知らせ | `<p class="message">` または `<div class="message">`。失敗は `role="alert"`、注意は `role="status"` |
| 説明やまとめ（備考） | `<div class="notice">` の中に `<p>` か `<ul>`。設計書の「備考」の欄の形で、左に薄い青の「備考」のセルが付く。赤は使わない。失敗や注意には使わない |
| 主な操作のボタン | `<button class="primary">`。1 画面に 1 つだけ。ほかのボタンは素の `<button>` |
| 等幅の文字 | `class="mono"` |

DOM の道具は `src/lib/ui.ts` にある（`el`、`formatSize`、`saveFile`、`copyText`、`wireFileDrop`）。同じものを各ページに書かない。足りない道具は `ui.ts` に足す。

文字のツールは、これらの部品を共通の画面が使うので、自分では書かない。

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
