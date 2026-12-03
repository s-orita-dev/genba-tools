import { diffText, formatUnified, toSideBySide, type DiffLine, type DiffOptions } from '../../lib/text-diff/diff';
import type { Guide } from '../types';

const DEFAULTS: DiffOptions = { whitespace: 'none', ignoreNewline: false, ignoreCase: false };

/** 入力例の見せ方。変更前と変更後を、見出しの行で分けて 1 つの欄に書く。 */
function pair(before: string, after: string, beforeLabel = '変更前', afterLabel = '変更後'): string {
  return `【${beforeLabel}】\n${before.replace(/\r\n/g, '\n')}\n【${afterLabel}】\n${after.replace(/\r\n/g, '\n')}`;
}

/** 行の中で違う文字を【】で囲む。画面では色を付ける所。 */
function marked(line: DiffLine): string {
  if (!line.segments) return line.text;
  return line.segments.map((s) => (s.changed ? `【${s.text}】` : s.text)).join('');
}

/** 画面の「横に並べる」表を、1 行に「変更前の行 | 変更後の行」で書く。 */
function sideBySide(before: string, after: string, options: Partial<DiffOptions> = {}): string {
  const result = diffText(before, after, { ...DEFAULTS, ...options });
  const cell = (line: DiffLine | null, mark: '-' | '+', no: number | null): string => {
    if (!line || no === null) return '';
    const sign = line.op === 'equal' ? ' ' : mark;
    return `${no} ${sign} ${line.op === 'equal' ? (mark === '-' ? line.oldText : line.text) : marked(line)}`;
  };
  const rows = toSideBySide(result.lines).map(({ left, right }) => `${cell(left, '-', left?.oldNo ?? null)} | ${cell(right, '+', right?.newNo ?? null)}`);
  const notes = [`追加 ${result.added} 行、削除 ${result.removed} 行`];
  if (result.same) notes.push('違いはありません');
  if (result.finalNewline.before !== result.finalNewline.after) {
    notes.push(`最後の行の改行: 変更前は${result.finalNewline.before ? 'あり' : 'なし'}、変更後は${result.finalNewline.after ? 'あり' : 'なし'}`);
  }
  return [...rows, '', ...notes].join('\n');
}

const CONF_BEFORE = 'server.port=8080\ndb.timeout=30\ndb.pool.max=10\nlog.level=INFO\n';
const CONF_AFTER = 'server.port=8080\ndb.timeout=300\ndb.pool.max=20\ndb.pool.min=5\nlog.level=INFO\n';

const LIST_BEFORE = '顧客ID\n顧客名\n電話番号\n住所\n';
const LIST_AFTER = '顧客ID\n顧客名\n郵便番号\n住所\n電話番号\n';

const SQL_BEFORE = 'SELECT id,\n       name\n  FROM customer\n WHERE status = 1\n ORDER BY id;\n';
const SQL_AFTER = 'SELECT id,\n\tname\nFROM customer\nWHERE status=2\nORDER BY id;\n';

const NL_BEFORE = 'host=db01\r\nport=5432\r\nuser=app\r\n';
const NL_AFTER = 'host=db01\nport=5433\nuser=app\n';

const PATCH_BEFORE = '#!/bin/sh\nBACKUP_DIR=/var/backup\nKEEP_DAYS=7\nfind "$BACKUP_DIR" -mtime +$KEEP_DAYS -delete\n';
const PATCH_AFTER = '#!/bin/sh\nBACKUP_DIR=/var/backup\nKEEP_DAYS=14\nfind "$BACKUP_DIR" -mtime +$KEEP_DAYS -delete\nexit 0';

export const guide: Guide = {
  scenes: [
    'リリースの前に、本番とステージングの設定ファイルを並べて、値の変わった行を一覧にしてレビューに回すとき。',
    '客先から戻ってきた設計書の文章（Word から写したもの）が、こちらの送った版からどこを直されたのかを探すとき。',
    '障害の調査で、正常に動いた日と動かなかった日の実行ログやバッチの出力を比べるとき。',
  ],
  steps: [
    '変更前と変更後を、左右の欄に貼るか、ファイルを落とします。10 MB までのファイルを読めます。',
    '「表示」で、横に並べるか 1 列に並べるかを選びます。最初は横に並べます。',
    '空白・改行コード・英字の大文字と小文字の違いを無視するかを選びます。',
    '変わった行と、行の中の違う文字に色が付きます。差分は unified 形式でコピー・保存できます。',
  ],
  examples: [
    {
      title: '設定ファイルの値の変更',
      input: pair(CONF_BEFORE, CONF_AFTER),
      output: sideBySide(CONF_BEFORE, CONF_AFTER),
      note: '【】で囲んだ所が、画面で色の付く文字です。30 が 300 になった行では、足された 0 だけに印が付きます。',
    },
    {
      title: '行の入れ替え',
      input: pair(LIST_BEFORE, LIST_AFTER),
      output: sideBySide(LIST_BEFORE, LIST_AFTER),
      note: '動かしたのは電話番号の行ですが、差分では住所の行を消して下に足したように出ます。行を動かした変更は、消した行と足した行の組で示し、どちらが動いたかは決めません。',
    },
  ],
  specs: [
    { item: '比べ方', detail: '行を単位に比べ（Myers 法）、対になった変更前と変更後の行の中を、文字を単位に比べます。' },
    {
      item: '行の中の比較の上限',
      detail: '2,000 文字を超える行と、変わった行の文字が合わせて 500,000 文字を超えるときは、行の中の違いを示さず、行の違いだけを示します。そのときは画面で知らせます。',
    },
    { item: '同じ行が続く所', detail: '変わった行の前後 3 行を残し、それより離れた同じ行は「同じ行が ○ 行続きます」とまとめます。' },
    { item: '最後の行の改行', detail: '最後の行に改行があるかどうかの違いは、行の違いとしては数えず、表の上の知らせに出します。' },
    { item: '大きさ', detail: '10 MB までのファイルを読めます。画面の表は 3,000 行まで出し、コピーと保存は全体です。' },
  ],
  cautions: [
    '欄に貼り付けた文章の改行は、ブラウザが LF にそろえます。CRLF と LF の違いを確かめたいときは、ファイルを落としてください。',
    '行の順番を入れ替えただけの変更も、消した行と足した行として出ます。項目の順番に意味の無いファイル（プロパティの一覧など）は、並べ替えてから比べると違いだけが残ります。',
    '文字コードは自動で判定して読みます。Shift_JIS と UTF-8 のファイルを比べても文字の違いにはなりませんが、文字コードの違いそのものは示しません。',
  ],
  entries: {
    'ignore-whitespace': {
      scene:
        'SQL やソースを整形ツールにかけたら字下げがタブに変わり、差分の全行に色が付いて、本当に直した所が埋もれたとき。空白をすべて無視して、中身の変わった行だけを残します。',
      example: {
        title: '字下げと = の前後の空白だけが違う SQL',
        input: pair(SQL_BEFORE, SQL_AFTER),
        output: sideBySide(SQL_BEFORE, SQL_AFTER, { whitespace: 'all' }),
        note: '空白と字下げの違いの行は「同じ行」として並びます。印が付くのは status の値（1 と 2）だけです。',
      },
      points: [
        '「空白をすべて無視する」は、語と語の間の空白も無視します。「ORDER BY」と「ORDERBY」も同じ行になるので、空白の有無に意味がある所は「空白の数の違いと行末の空白を無視する」を選んでください。',
        '同じ行として並んだ行は、右側（変更後）の文字で出します。字下げがどう変わったかは、この設定では見えません。',
      ],
    },
    'ignore-newline': {
      scene:
        'Windows で編集した設定ファイル（CRLF）と、サーバーから取ってきた同じファイル（LF）を比べたら、全行が変わったと出たとき。改行コードの違いを無視して、値の違いだけを見ます。',
      example: {
        title: 'CRLF のファイルと LF のファイル（ファイルを落とした場合）',
        input: pair(NL_BEFORE, NL_AFTER, '変更前（改行は CRLF）', '変更後（改行は LF）'),
        output: sideBySide(NL_BEFORE, NL_AFTER, { ignoreNewline: true }),
        note: '改行コードだけが違う 2 行は同じ行として並び、port の行だけが違う行として残ります。',
      },
      points: [
        '改行コードの違いが分かるのは、ファイルを落としたときだけです。欄に貼った文章は、どちらも LF として比べます。',
        '改行コードを無視しても、unified 形式で保存する差分の各行は、元のファイルの改行コードのままです。',
      ],
    },
    unified: {
      scene:
        '本番の設定やスクリプトの変更を作業手順書に貼る、または patch コマンドで当てるために、git diff と同じ形の差分を作りたいとき。',
      example: {
        title: '最後の行の改行を消したスクリプト',
        input: pair(PATCH_BEFORE, PATCH_AFTER),
        output: formatUnified(diffText(PATCH_BEFORE, PATCH_AFTER, DEFAULTS).lines, '変更前', '変更後'),
        note: '最後の行に改行が無いので「\\ No newline at end of file」が付きます。前後に 3 行ずつ同じ行を残します。',
      },
      points: [
        '見出しの「---」「+++」の後ろには、落としたファイルの名前が入ります。欄に貼ったときは「変更前」「変更後」です。patch で当てるときは、名前を当て先のパスに書き換えてください。',
        '最後の行の改行の有無だけが違うときも、その行を消した行と足した行に分けて書きます。そうしないと、当てた結果が変更後と一致しないためです。',
      ],
    },
  },
};
