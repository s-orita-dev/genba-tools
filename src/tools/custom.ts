import type { ToolMeta } from './types';

// 専用の画面を持つツール。画面は src/tools/custom/ にあり、
// どの部品を使うかは src/components/ToolPage.astro の表で決める。
export const CUSTOM_TOOLS: readonly ToolMeta[] = [
  {
    slug: 'encoding',
    name: '文字コードの判定と変換',
    summary: 'Shift_JIS・UTF-8・BOM の有無を判定し、文字化けした CSV やテキストを別の文字コードで保存し直します。',
    category: 'text',
    entries: [
      {
        slug: 'sjis-to-utf8',
        title: 'Shift_JIS を UTF-8 に変換',
        summary: 'Shift_JIS のファイルを、BOM の無い UTF-8 で保存し直します。',
        preset: { to: 'utf8' },
      },
      {
        slug: 'utf8-to-sjis',
        title: 'UTF-8 を Shift_JIS に変換',
        summary: 'UTF-8 のファイルを Shift_JIS で保存し直します。Shift_JIS で表せない文字は、保存する前に知らせます。',
        preset: { to: 'sjis' },
      },
      {
        slug: 'csv-for-excel',
        title: 'Excel で文字化けしない CSV にする',
        summary: 'CSV を BOM 付きの UTF-8 で保存し直します。Excel でそのまま開いても文字化けしません。',
        preset: { to: 'utf8-bom' },
      },
      {
        slug: 'remove-bom',
        title: 'UTF-8 の BOM を取り除く',
        summary: 'BOM 付きの UTF-8 のファイルを、BOM の無い UTF-8 で保存し直します。',
        preset: { to: 'utf8' },
      },
      {
        slug: 'to-crlf',
        title: '改行コードを CRLF にそろえる',
        summary: '文字コードは変えずに、混ざった改行を Windows の CRLF にそろえます。',
        preset: { to: 'same', newline: 'crlf' },
      },
      {
        slug: 'to-lf',
        title: '改行コードを LF にそろえる',
        summary: '文字コードは変えずに、改行を Linux・macOS の LF にそろえます。',
        preset: { to: 'same', newline: 'lf' },
      },
    ],
  },
  {
    slug: 'masking',
    name: 'ログのマスキング',
    summary: 'IP アドレス・メールアドレス・キーなどを仮の値に置き換えます。対応表で元に戻せます。',
    category: 'ai',
    entries: [],
  },
  {
    slug: 'excel-to-markdown',
    name: 'Excel の表を Markdown に変換',
    summary: '設計書の表を Markdown にして、AI やレビューに渡しやすくします。',
    category: 'file',
    entries: [],
  },
  {
    slug: 'text-diff',
    name: '差分の比較',
    summary: '2 つの文章を行ごとに比べ、変わった行の中の違う文字まで示します。差分は unified 形式でコピー・保存できます。',
    category: 'text',
    entries: [
      {
        slug: 'config-files',
        title: '2 つの設定ファイルの違いを見る',
        summary: '変更前と変更後の設定ファイルを横に並べて、変わった行と文字を示します。',
        preset: { view: 'side' },
      },
      {
        slug: 'ignore-whitespace',
        title: '空白や字下げの違いを無視して比べる',
        summary: '空白と字下げの違いを無視して、中身が変わった行だけを示します。',
        preset: { view: 'side', whitespace: 'all' },
      },
      {
        slug: 'ignore-newline',
        title: '改行コード（CRLF と LF）の違いを無視して比べる',
        summary: 'Windows と Linux で改行コードが違うファイルを、改行コードの違いを無視して比べます。',
        preset: { view: 'side', ignoreNewline: true },
      },
      {
        slug: 'unified',
        title: 'unified 形式の差分（パッチ）を作る',
        summary: '2 つの文章の差分を、git diff と同じ unified 形式で 1 列に並べます。そのままコピーや保存ができます。',
        preset: { view: 'unified' },
      },
    ],
  },
  {
    slug: 'business-days',
    name: '営業日と祝日の計算',
    summary: '土日と日本の祝日、会社の休日を除いて、何営業日後の日付や、期間の中の営業日数を出します。',
    category: 'datetime',
    entries: [
      {
        slug: 'due-date',
        title: '納期を営業日で計算する（5 営業日後の日付）',
        summary: '開始日から 5 営業日後の日付を出します。間にある土日と祝日は、理由と一緒に表に出します。',
        preset: { mode: 'add', days: 5 },
      },
      {
        slug: 'days-before',
        title: '3 営業日前の日付を出す（支払日や締め日から逆算）',
        summary: '指定した日から 3 営業日さかのぼった日付を出します。',
        preset: { mode: 'add', days: -3 },
      },
      {
        slug: 'count',
        title: '期間の中の営業日数を数える',
        summary: '開始日から終了日までの営業日数を、年末年始を除いて数えます。',
        preset: { mode: 'count', yearEnd: true },
      },
      {
        slug: 'holidays',
        title: 'その年の祝日の一覧（振替休日を含む）',
        summary: 'その年の祝日、振替休日、国民の休日を一覧にします。表計算ソフトに貼れる形でコピーできます。',
        preset: { mode: 'list' },
      },
    ],
  },
];
