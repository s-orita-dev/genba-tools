import {
  delimiterLabel,
  detectDelimiter,
  formatCsv,
  parseCsv,
  project,
  raggedRows,
  toTable,
  viewRows,
  type Delimiter,
  type Table,
  type ViewOptions,
} from '../../lib/csv-viewer/csv';
import type { Guide } from '../types';

/** 画面の読み込みと同じ順（区切り文字の判定、読む、表にする）。見出しの行はある、とする。 */
function load(text: string): { table: Table; delimiter: Delimiter; unclosedQuoteAt: number | null } {
  const delimiter = detectDelimiter(text);
  const parsed = parseCsv(text, delimiter);
  return { table: toTable(parsed.rows, true), delimiter, unclosedQuoteAt: parsed.unclosedQuoteAt };
}

/** 画面の「読み込んだ結果」の欄と、列の数がそろわない行の知らせ。 */
function facts(text: string): string[] {
  const { table, delimiter, unclosedQuoteAt } = load(text);
  const lines = [
    `区切り文字 ${delimiterLabel(delimiter)}（自動で判定）`,
    `行の数 ${table.body.length} 行（見出しを除く）`,
    `列の数 ${table.expectedWidth} 列${table.width !== table.expectedWidth ? `（一番長い行は ${table.width} 列）` : ''}`,
  ];
  if (unclosedQuoteAt !== null) lines.push(`${unclosedQuoteAt} 行目の引用符（"）が閉じていません。`);
  const ragged = raggedRows(table);
  if (ragged.length > 0) lines.push(`列の数が ${table.expectedWidth} 列でない行: ${ragged.map((r) => `${r.line} 行目（${r.columns} 列）`).join('、')}`);
  return lines;
}

const VIEW: ViewOptions = { columns: [], filter: '', filterColumn: -1, sort: null };

/** 表を、列を「 | 」で区切った文字にする。値の中の改行は「（改行）」と書く。 */
function show(table: Table, indexes: readonly number[], columns: readonly number[]): string[] {
  return project(table, indexes, columns, true).map((row) => row.map((v) => v.replace(/\r\n|\n|\r/g, '（改行）')).join(' | '));
}

function allColumns(table: Table): number[] {
  return table.header.map((_, i) => i);
}

function viewed(text: string, options: Partial<ViewOptions> = {}): string {
  const { table } = load(text);
  const indexes = viewRows(table, { ...VIEW, ...options });
  return [...facts(text), '', ...show(table, indexes, options.columns ?? allColumns(table))].join('\n');
}

function sorted(text: string, column: number): string {
  const { table } = load(text);
  const order = (as: 'text' | 'number') => viewRows(table, { ...VIEW, sort: { column, descending: false, as } });
  return [
    '数として小さい順:',
    ...show(table, order('number'), [0, column]),
    '',
    '文字として小さい順:',
    ...show(table, order('text'), [0, column]),
  ].join('\n');
}

/** 取り出した表を書き出す形（CSV か TSV）。 */
function exported(text: string, delimiter: Delimiter): string {
  const { table } = load(text);
  const indexes = viewRows(table, VIEW);
  // 書き出しの改行は画面の最初の値の CRLF だが、例では見やすさのために LF で書く。
  return formatCsv(project(table, indexes, allColumns(table), true), delimiter, '\n');
}

const CUSTOMERS = [
  '顧客コード,氏名,住所,口座番号',
  '00123,佐藤 花子,"東京都千代田区1-1, テストビル3F",0012345',
  '00456,"鈴木 ""ジロー"" 次郎","大阪府大阪市1-2',
  '2号館",1234567890123',
].join('\n');

const AMOUNTS = ['伝票番号,金額', 'D001,980', 'D002,"1,200"', 'D003,15000', 'D004,未定'].join('\n');

const TO_TSV = ['商品コード,商品名,備考', 'P001,"ボルト M6,10本入",在庫あり', 'P002,"ナット ""特注""",'].join('\n');

const RAGGED = ['社員番号,氏名,部署', '1001,山田,総務', '1002,田中,営業,兼務あり', '1003,"佐藤,営業', '1004,伊藤,経理'].join('\n');

export const guide: Guide = {
  scenes: [
    '本番のデータを抽出した数十 MB の CSV を、Excel で開くと先頭の 0 が消えたり、口座番号が 1.23E+12 になったりするので、値を崩さずに中身を見たいとき。',
    '移行のテストで、旧システムの CSV から必要な列だけを、検証の表と同じ順に並べて取り出すとき。',
    '障害の調査で、特定の顧客コードを含む行だけを絞り込み、客先に渡す前に列を減らすとき。',
  ],
  steps: [
    'CSV か TSV のファイルを枠に落とすか、欄に貼ります。文字コードと区切り文字は自動で判定します。',
    '出す列にチェックを付け、矢印で順番を変えます。',
    '文字で絞り込み、列を選んで並べ替えます。数の列は「数として」を選びます。',
    '取り出した表を保存するかコピーします。書き出しの区切り文字・文字コード・改行は選べます。',
  ],
  examples: [
    {
      title: '先頭の 0、長い数字、値の中のカンマ・改行・引用符',
      input: CUSTOMERS,
      output: viewed(CUSTOMERS),
      note: '引用符で囲んだ値の中のカンマと改行は、区切りとして扱いません。2 件目の住所は 2 行にまたがっていても 1 つの値です。',
    },
    {
      title: '金額の列を並べ替える（「1,200」と「未定」を含む）',
      input: AMOUNTS,
      output: sorted(AMOUNTS, 1),
      note: '文字として並べると「15000」が「980」より前に来ます。数として読めない「未定」は、数として並べたときは最後に置きます。',
    },
  ],
  specs: [
    { item: '読める区切り文字', detail: 'カンマ、タブ、セミコロン、縦棒（|）。先頭の 20 行で、行ごとの数がそろい、数が多いものを選びます。' },
    { item: '読める文字コード', detail: 'UTF-8、Shift_JIS（CP932）、EUC-JP、UTF-16LE。先頭の 256 KB で判定します。判定が外れたときは選び直せます。' },
    { item: '値の扱い', detail: 'すべて文字のまま扱います。先頭の 0（00123）や長い数字は、そのまま表に出て、そのまま書き出されます。' },
    { item: '引用符', detail: 'RFC 4180 の形で読みます。"" は " 1 つです。閉じない引用符は、そこから最後までを 1 つの値として読み、知らせます。' },
    { item: '数として並べる', detail: '「1,234」「-5」「3.14」「１２３」を数として読みます。読めない値は、昇順でも降順でも最後に置きます。' },
    { item: '大きさ', detail: '50 MB までのファイルを読めます。画面の表は 500 行まで出し、保存とコピーは絞り込んだ全行です。' },
    { item: '書き出し', detail: 'CSV か TSV。文字コードは BOM 付きの UTF-8（最初の値）、BOM の無い UTF-8、Shift_JIS。改行は CRLF（最初の値）か LF。' },
  ],
  cautions: [
    '絞り込みは、英字の大文字と小文字を区別しない部分一致です。「101」で絞ると「1010」や「21015」も残ります。',
    'Shift_JIS で書き出すと、Shift_JIS に無い文字は別の文字に置き換わります。置き換えたときは、保存の後に知らせます。',
    '書き出したファイルをダブルクリックで Excel で開くと、Excel が数として読むので、先頭の 0 は消えます。このツールで値を確かめた後は、Excel で上書き保存しないでください。',
  ],
  entries: {
    'csv-to-tsv': {
      scene:
        '住所や備考にカンマが入った CSV を、別のツールや Excel の貼り付けで扱いやすいタブ区切りにしたいとき。区切り文字だけを変えて書き出します。',
      example: {
        title: '値にカンマと引用符を含む CSV',
        input: TO_TSV,
        output: exported(TO_TSV, '\t'),
        note: 'カンマを含む値は、TSV では引用符で囲みません。引用符を含む値は、TSV でも引用符で囲みます。',
      },
      points: [
        'タブ・引用符・改行を含む値は、TSV でも引用符で囲みます。受け取る側が引用符を読まない仕組みだと、引用符が値の一部になります。',
        'この入口で変わるのは書き出しの区切り文字だけです。文字コードは最初の値の BOM 付き UTF-8 のままなので、Shift_JIS で渡すときは選び直してください。',
      ],
    },
    ragged: {
      scene:
        '取り込みのバッチが「列の数が違う」で落ちたとき、数万行の CSV のどの行で列がずれているのかを、行の番号で探すとき。',
      example: {
        title: '列の多い行と、引用符の閉じ忘れ',
        input: RAGGED,
        output: viewed(RAGGED, { onlyRagged: true }),
        note: '4 行目の引用符が閉じないので、そこから最後までを 1 つの値として読みます。5 行目の 1004 は、4 行目の値に入ってしまいます。',
      },
      points: [
        '列の数の基準は、見出しの行（見出しが無いときは 1 行目）です。見出しの行の列が足りないファイルでは、正しい行のほうが知らせに出ます。',
        '行の番号は、値の中の改行を数えません。テキストエディタの行番号とずれることがあるので、エディタで探すときは前後の値で確かめてください。',
      ],
    },
  },
};
