import {
  UNIT_LABEL,
  checkDefinition,
  compose,
  decompose,
  parseDefinition,
  parseDelimited,
  type FieldDef,
  type Unit,
} from '../../lib/fixed-length/fixed-length';
import type { Guide } from '../types';

// 入力例は「定義」と「データ」を 1 つの欄に書く。定義は画面の「定義のテキスト」と同じ「名前,長さ,寄せ,埋め文字」。

function definition(text: string, unit: Unit): FieldDef[] {
  const parsed = parseDefinition(text);
  if (!parsed.ok) throw new Error(`入力例の定義を読めません: ${parsed.errors.join(' ')}`);
  const errors = checkDefinition(parsed.value, unit);
  if (errors.length > 0) throw new Error(`入力例の定義に誤りがあります: ${errors.join(' ')}`);
  return parsed.value;
}

function input(def: string, dataLabel: string, data: string): string {
  return `【定義】\n${def}\n【${dataLabel}】\n${data}`;
}

/** 画面の「固定長を表にする」の結果。表と知らせを、文字で並べる。 */
function parse(def: string, data: string, unit: Unit, separator: 'newline' | 'none' = 'newline'): string {
  const defs = definition(def, unit);
  const result = decompose(data, defs, { unit, separator });
  // 画面と同じく、定義より長い件があるときだけ「（余り）」の列を出す。
  const hasRest = result.records.some((r) => r.rest !== '');
  const head = [separator === 'none' ? '件' : '行', ...defs.map((d) => `${d.name}（${d.length}）`), ...(hasRest ? ['（余り）'] : [])].join(' | ');
  const rows = result.records.map((r) =>
    [String(r.index), ...r.cells.map((c) => (c.issue ? `※${c.value}` : c.value)), ...(hasRest ? [r.rest] : [])].join(' | '),
  );
  const issues = result.records
    .filter((r) => r.issues.length > 0 || r.cells.some((c) => c.issue))
    .map((r) => {
      const fieldIssues = r.cells.flatMap((c, i) => (c.issue ? [`「${defs[i].name}」: ${c.issue}`] : []));
      return `${r.index} 件目: ${[...r.issues, ...fieldIssues].join(' ')}`;
    });
  return [
    `件数 ${result.records.length} 件、1 件の長さ（定義）${result.recordLength} ${UNIT_LABEL[unit]}、定義と合わない件 ${result.problemCount} 件`,
    '',
    head,
    ...rows,
    ...(issues.length > 0 ? ['', ...issues] : []),
  ].join('\n');
}

/** 画面の「CSV から固定長を作る」の結果。作れたら固定長の行、作れなければ誤りの一覧。 */
function build(def: string, csv: string, unit: Unit): string {
  const defs = definition(def, unit);
  const rows = parseDelimited(csv, ',').filter((row) => !(row.length === 1 && row[0] === ''));
  const result = compose(rows, defs, { unit, newline: '\n' });
  if (!result.ok) return ['次の理由で、固定長を作れませんでした。', ...result.errors].join('\n');
  // 埋め文字の空白が見えるよう、行の終わりに印を付ける。
  return result.value
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => `${line}|`)
    .join('\n');
}

const STAFF_DEF = '社員番号,6,右,0\n氏名,10,左\nカナ,10,左\n部署,4,左';
/** 入力例のデータを、定義どおりの長さで作る。手で空白を数えると長さを間違えるため。 */
function fixedLines(def: string, rows: readonly (readonly string[])[]): string[] {
  const result = compose(rows, definition(def, 'sjis'), { unit: 'sjis', newline: '\n' });
  if (!result.ok) throw new Error(`入力例のデータを作れません: ${result.errors.join(' ')}`);
  return result.value.split('\n').filter((line) => line !== '');
}

const [STAFF_1 = '', STAFF_2 = '', STAFF_3 = ''] = fixedLines(STAFF_DEF, [
  ['123', '山田太郎', 'ﾔﾏﾀﾞ ﾀﾛｳ', '総務'],
  ['124', '髙橋一', 'ﾀｶﾊｼ ﾊｼﾞﾒ', '営業'],
  ['125', '佐藤花子', 'ｻﾄｳ ﾊﾅｺ', '経理'],
]);
// 3 行目は、部署の後ろに「部」が 1 文字（2 バイト）多い行。
const STAFF_DATA = [STAFF_1, STAFF_2, `${STAFF_3}部`].join('\n');

// 正しくは氏名 10 バイト・カナ 10 バイトのデータを、氏名 9 バイト・カナ 11 バイトと書き間違えた定義で読む。
const SHORT_DEF = '社員番号,6,右,0\n氏名,9,左\nカナ,11,左\n部署,4,左';
const SHORT_DATA = fixedLines(STAFF_DEF, [
  ['123', '山田太郎', 'ﾔﾏﾀﾞ ﾀﾛｳ', '総務'],
  ['126', '長谷川一郎', 'ﾊｾｶﾞﾜ ｲﾁﾛｳ', '総務'],
]).join('\n');

const ITEM_DEF = '商品コード,5,左\n商品名,6,左\n数量,3,右,0';
const ITEM_DATA = 'A0001ねじ  010A0002座金  200A0003ナット005';

const UTF8_DEF = '会員番号,4,左\n氏名,5,左\n区分,2,左';
// 3 行目は、絵文字を 1 文字と見て空白を 4 つ足した行。
const UTF8_DATA = ['0001佐藤花子 一般', '0002ｻﾄｳﾊﾅ一般', '0003👨‍👩‍👧    家族'].join('\n');

const BUILD_DEF = '社員番号,6,右,0\n氏名,10,左\n金額,8,右,0';
const BUILD_CSV = ['123,山田太郎,250000', '"124","髙橋 一",98000', '125,長谷川由美子,1200'].join('\n');

export const guide: Guide = {
  scenes: [
    '銀行や取引先とやり取りする固定長のファイルが、インターフェース定義書のとおりのバイト位置になっているかを、項目ごとの表にして確かめるとき。',
    '移行のテストで、旧システムが出した固定長のファイルの中身を、Excel に貼れる表にして新システムの結果と突き合わせるとき。',
    '障害の調査で、取り込みエラーになった行のどの項目がずれているのかを探すとき。',
  ],
  steps: [
    '長さの数え方（Shift_JIS のバイト数か、文字数）を選びます。',
    '項目の定義を表に書くか、設計書の表からコピーした「名前,長さ,寄せ,埋め文字」の行を貼って「テキストを表に読み込む」を押します。',
    '固定長のデータを貼るか、ファイルを落とします。Shift_JIS と UTF-8 を判定して読みます。',
    '項目ごとの表と、定義と合わない件の知らせが出ます。表はタブ区切りでコピーするか、CSV で保存できます。',
  ],
  examples: [
    {
      title: '全角・半角カナの混ざった社員のデータ',
      input: input(STAFF_DEF, 'データ', STAFF_DATA),
      output: parse(STAFF_DEF, STAFF_DATA, 'sjis'),
      note: '値は埋め文字を取り除いたものです。3 行目は定義より 2 バイト長いので知らせ、はみ出した文字を「（余り）」の列に出します。',
    },
    {
      title: '全角文字の途中で項目が切れる定義',
      input: input(SHORT_DEF, 'データ', SHORT_DATA),
      output: parse(SHORT_DEF, SHORT_DATA, 'sjis'),
      note: '1 行目は切れる文字が無いので知らせは出ませんが、カナの値の頭に空白が入ります。2 行目は「郎」が境目で切れ、どちらの項目にも入りません。',
    },
  ],
  specs: [
    { item: '長さの数え方', detail: 'Shift_JIS（CP932）のバイト数（全角 2、半角英数字と半角カナ 1）か、文字数（全角も 1）。' },
    {
      item: '定義のテキスト',
      detail: '1 行に「名前,長さ,寄せ,埋め文字」。タブ区切りでも読めます。寄せは「左」「右」、埋め文字は省くと空白です。空の行と # で始まる行は読み飛ばします。',
    },
    { item: '埋め文字', detail: '1 バイト（文字数で数えるときは 1 文字）の文字です。表にするときは、左寄せなら後ろの、右寄せなら前の埋め文字を取り除きます。' },
    { item: '知らせること', detail: '行の長さが定義の合計と違う件、全角文字が項目の境目で切れる所、Shift_JIS で表せない文字、行が短くて足りない項目。' },
    { item: '大きさ', detail: '20 MB までのファイルを読めます。画面の表は 1,000 件まで出し、コピーと保存は全件です。' },
    { item: '保存', detail: '表は BOM 付きの UTF-8 の CSV（Excel で開ける形）で保存します。作った固定長は、Shift_JIS で数えたときは Shift_JIS、文字数で数えたときは UTF-8 で保存します。' },
  ],
  cautions: [
    '項目の型（数字か文字か）は見ません。数字の項目に文字が入っていても知らせません。',
    '欄に貼るとき、行の終わりの空白をエディタが消していると、行が短い件として知らせが出ます。そのときはファイルを落として読んでください。',
    'ファイルは Shift_JIS や UTF-8 などの文字として読みます。EBCDIC のファイルや、パック 10 進数の項目を含むファイルは、正しい値になりません。',
  ],
  entries: {
    'no-newline': {
      scene:
        'ホストや古いバッチから受け取ったファイルに改行が無く、エディタで開くと 1 行に全件がつながって見えるとき。定義の長さの合計ごとに 1 件として区切ります。',
      example: {
        title: '改行の無い 3 件（1 件 14 バイト）',
        input: input(ITEM_DEF, 'データ（改行なし）', ITEM_DATA),
        output: parse(ITEM_DEF, ITEM_DATA, 'sjis', 'none'),
        note: '表の左の列は、行の番号ではなく何件目かです。',
      },
      points: [
        '定義の合計が 1 バイトでも違うと、2 件目から後ろが全部ずれます。1 件目は合っているのに 2 件目の値がおかしいときは、定義の合計の長さを確かめてください。',
        '件の境目で全角文字が切れるときは、その文字を次の件に回さず、境目で切れたことを知らせます。',
        'ファイルの最後にある改行は、データとして数えません。',
      ],
    },
    'char-count': {
      scene:
        'UTF-8 で受け渡す新しいシステムのインターフェースで、「氏名は 5 文字」のように文字数で長さを決めた固定長を読むとき。',
      example: {
        title: '文字数で数える UTF-8 のデータ',
        input: input(UTF8_DEF, 'データ', UTF8_DATA),
        output: parse(UTF8_DEF, UTF8_DATA, 'char'),
        note: '家族の絵文字（👨‍👩‍👧）は見た目は 1 文字ですが、5 文字として数えるので、3 行目は後ろの項目がずれます。',
      },
      points: [
        '1 文字は Unicode のコードポイント 1 つです。結合した絵文字や、濁点を別の文字にした「か゛」は、2 文字以上として数えます。',
        '半角カナも全角の文字も、同じ 1 文字です。Shift_JIS のバイト数で決めた定義には使えません。',
      ],
    },
    'csv-to-fixed': {
      scene:
        '結合テストで、取引先に渡す固定長の振込や受注のデータを、Excel で作ったテストデータから組み立てるとき。',
      example: {
        title: '長さを超える値のある CSV',
        input: input(BUILD_DEF, 'CSV', BUILD_CSV),
        output: build(BUILD_DEF, BUILD_CSV, 'sjis'),
        note: '1 件でも長さを超えると、ファイルは作らずに誤りを全部出します。',
      },
      points: [
        '長さを超えた値を切り詰めて作ることはしません。値の欠けたファイルを気づかずに渡さないためです。',
        '「1 行目は見出しなので使わない」は、最初は外れています。見出しの付いた表を貼るときは付けてください。誤りの行番号は、見出しを含めた元の表の行番号で出ます。',
        '件の間の改行は、最初は CRLF です。改行の無いファイルが要るときは「改行なし」を選びます。',
      ],
    },
  },
};
