import { sheetsToMarkdown, type CellRange, type MarkdownOptions, type SheetGrid } from '../../lib/excel-to-markdown/markdown';
import type { Guide } from '../types';

// Excel のファイルは説明文の中では読めないので、シートの見た目を文字で書き、それを表の中間の形（SheetGrid）にして変換する。
// 入力例は、Excel の範囲をコピーしたときと同じく、1 行が Excel の 1 行、タブがセルの区切り。セルの中の改行は「\n」と書く。

function gridOf(name: string, input: string, merges: readonly CellRange[] = []): SheetGrid {
  const rows = input.split('\n').map((line) => (line === '' ? [] : line.split('\t').map((cell) => cell.replaceAll('\\n', '\n'))));
  return { name, hidden: false, rows, merges: [...merges] };
}

const DEFAULTS: MarkdownOptions = { firstRowIsHeader: true, fillMerged: true };

function toMarkdown(name: string, input: string, merges: readonly CellRange[] = [], options: Partial<MarkdownOptions> = {}): string {
  return sheetsToMarkdown([gridOf(name, input, merges)], { ...DEFAULTS, ...options });
}

const MERGED = ['分類\t機能名\t公開日', '受注\t受注登録\\n（画面）\t2024/4/1', '\t受注検索 | 一覧\t2025/12/24'].join('\n');
// 2 行目と 3 行目の A 列（分類）を結合している。
const MERGED_RANGES: CellRange[] = [{ top: 1, left: 0, bottom: 2, right: 0 }];

const TWO_TABLES = ['\t項目\t型\t桁', '\t顧客ID\t文字\t10', '\t顧客名\t文字\t40', '', '', '\t略語\t意味', '\tPJ\tプロジェクト'].join('\n');

const NO_HEADER = ['2024/04/01\t初版\t佐藤', '2024/05/10\t3.2 節を修正\t鈴木'].join('\n');

export const guide: Guide = {
  scenes: [
    'Excel の基本設計書にある項目定義の表を、生成 AI に貼ってテーブル定義の SQL の下書きを作らせるとき。',
    '画面の項目一覧を、Git で管理している Markdown の設計書やプルリクエストの説明に写すとき。',
    'Excel のテスト仕様書の表を、チャットのレビュー依頼に貼れる形にするとき。',
  ],
  steps: [
    'Excel のファイル（.xlsx・.xlsm・.xls）を枠に落とします。',
    '変換するシートにチェックを付けます。非表示のシートは、最初はチェックが外れています。',
    '「1 行目を見出しにする」「結合したセルの値を、結合した範囲のすべてのセルに入れる」を選びます。最初はどちらも付いています。',
    'Markdown をコピーするか、.md で保存します。シートごとに「## シート名」の見出しが付きます。',
  ],
  examples: [
    {
      title: '縦に結合したセル、セルの中の改行、「|」を含む表',
      input: MERGED,
      output: toMarkdown('機能一覧', MERGED, MERGED_RANGES),
      note: '結合した A2:A3 の「受注」は 2 行ともに入ります。セルの中の改行は <br> に、「|」は「\\|」になります。',
    },
    {
      title: '空の行で区切られた 2 つの表（A 列は空）',
      input: TWO_TABLES,
      output: toMarkdown('定義', TWO_TABLES),
      note: '空の行の上と下を別々の表にします。左端の空の列は落とします。',
    },
    {
      title: '見出しの無い表（「1 行目を見出しにする」を外した例）',
      input: NO_HEADER,
      output: toMarkdown('改訂履歴', NO_HEADER, [], { firstRowIsHeader: false }),
      note: 'Markdown の表には見出しの行が要るので、空の見出しの行を置きます。',
    },
  ],
  specs: [
    { item: '読めるファイル', detail: '.xlsx・.xlsm・.xls。20 MB まで。パスワードの掛かったファイルは読めません。' },
    {
      item: 'セルの値',
      detail: 'Excel で表示されている文字を使います。日付や数値は書式を当てた後の形（2024年4月1日、1,234.5 など）で、和暦の書式（令和6年4月1日、R6.4.1）も Excel と同じ文字にします。',
    },
    { item: '表の分け方', detail: '1 枚のシートの中で、空の行で区切られた範囲を別々の表にします。表の前後の空の行と空の列は落とします。' },
    { item: 'セルの中の記号', detail: '「|」は「\\|」に、セルの中の改行は <br> にします。' },
    { item: '結合したセル', detail: '最初は、結合した範囲のすべてのセルに左上のセルの値を入れます。チェックを外すと、左上のセルにだけ値が入ります。' },
    { item: '非表示のシート', detail: 'シートの一覧には出し、最初はチェックを外しておきます。' },
  ],
  cautions: [
    'セルの位置で図を描いた方眼紙の設計書、図形、画像、コメントは変換しません。文字の入ったセルを表として並べるだけです。',
    '色・罫線・太字・セルの幅は Markdown に残りません。色で「変更箇所」を示している表は、その情報が消えます。',
    '空の行が 1 行でもあると、そこで表が 2 つに分かれます。1 つの表として渡したいときは、Excel で空の行を消してから読み込んでください。',
  ],
  entries: {},
};
