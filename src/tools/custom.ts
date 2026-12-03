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
  {
    slug: 'fixed-length',
    name: '固定長ファイルの表示と作成',
    summary: '項目の定義に従って固定長のデータを項目ごとの表にします。CSV から固定長を作ることもできます。',
    category: 'file',
    entries: [
      {
        slug: 'sjis-bytes',
        title: '固定長ファイルを Shift_JIS のバイト数で区切って表にする',
        summary: '項目の定義（名前、バイト数、寄せ）を貼って、固定長のデータを項目ごとの表にします。全角文字の途中で切れる所も知らせます。',
        preset: { mode: 'parse', unit: 'sjis' },
      },
      {
        slug: 'no-newline',
        title: '改行の無い固定長ファイルを読む',
        summary: '改行で区切られていない固定長のデータを、定義の長さの合計ごとに 1 件として表にします。',
        preset: { mode: 'parse', unit: 'sjis', separator: 'none' },
      },
      {
        slug: 'char-count',
        title: '固定長のデータを文字数で区切る',
        summary: '全角も 1 文字として数え、文字数で項目に分けます。UTF-8 のデータに使います。',
        preset: { mode: 'parse', unit: 'char' },
      },
      {
        slug: 'csv-to-fixed',
        title: 'CSV から固定長ファイルを作る',
        summary: 'CSV や Excel の表を、項目の定義に従って Shift_JIS の固定長にします。長さを超える値があれば、作る前に知らせます。',
        preset: { mode: 'build', unit: 'sjis' },
      },
    ],
  },
  {
    slug: 'zengin',
    name: '全銀フォーマットの表示',
    summary: '全銀協規定フォーマット（120 バイト）の振込・口座振替のファイルを、項目名の付いた表にします。トレーラーの件数と金額の合計も照合します。',
    category: 'file',
    entries: [
      {
        slug: 'sogo',
        title: '総合振込のファイルを読む（全銀フォーマット）',
        summary: '総合振込のファイルを、ヘッダー・データ・トレーラー・エンドに分けて表にし、合計件数と合計金額がデータと合うか確かめます。',
        preset: { sample: 'sogo' },
      },
      {
        slug: 'kyuyo',
        title: '給与振込・賞与振込のファイルを確かめる',
        summary: '給与・賞与振込のファイルを、社員番号や振込金額の付いた表にします。使えない文字や合計の違いを知らせます。',
        preset: { sample: 'kyuyo' },
      },
      {
        slug: 'furikae',
        title: '口座振替の結果ファイルを読む（振替結果コード）',
        summary: '口座振替の依頼と結果のファイルを表にし、振替結果コードの意味（資金不足など）と、振替済・振替不能の合計を確かめます。',
        preset: { sample: 'furikae' },
      },
      {
        slug: 'problems',
        title: '全銀ファイルの合わない所だけを見る',
        summary: 'レコードの長さ、データ区分の並び、合計、使えない文字のうち、合わない所のあるレコードだけを出します。',
        preset: { only: 'problems' },
      },
    ],
  },
  {
    slug: 'csv-viewer',
    name: 'CSV の表示と列の抽出',
    summary: 'CSV・TSV を表で見て、列を選んで取り出し、絞り込みと並べ替えをして保存します。先頭の 0 や長い数字は文字のまま残します。',
    category: 'file',
    entries: [
      {
        slug: 'tsv',
        title: 'TSV（タブ区切り）のファイルを表で見る',
        summary: 'タブ区切りのファイルを表にして、列を選んで取り出したり、文字で絞り込んだりします。',
        preset: { delimiter: 'tab' },
      },
      {
        slug: 'csv-to-tsv',
        title: 'CSV を TSV に変換する（区切り文字を変える）',
        summary: 'カンマ区切りの CSV を読み、タブ区切りで保存・コピーします。値の中のカンマや改行もくずれません。',
        preset: { outDelimiter: 'tab' },
      },
      {
        slug: 'ragged',
        title: 'CSV の列の数がそろわない行を探す',
        summary: '見出しと列の数が違う行だけを、行の番号と一緒に出します。引用符の閉じ忘れも知らせます。',
        preset: { onlyRagged: true },
      },
    ],
  },
  {
    slug: 'file-hash',
    name: 'ファイルのハッシュ値の確認',
    summary: 'ファイルの SHA-256・SHA-1・SHA-512・MD5・CRC32 を出し、配布元に書かれた値と合うかを確かめます。ファイルは端末の外に出しません。',
    category: 'file',
    entries: [
      {
        slug: 'md5',
        title: 'ファイルの MD5 を出す（チェックサムの確認）',
        summary: 'ファイルの MD5 を出します。期待する値を貼ると、合うかどうかを示します。',
        preset: { algorithm: 'md5' },
      },
      {
        slug: 'compare',
        title: '2 つのファイルが同じか確かめる',
        summary: '2 つのファイルのハッシュ値と大きさを比べ、中身が同じかどうかを示します。',
        preset: { mode: 'compare' },
      },
      {
        slug: 'text',
        title: '文字列のハッシュ値（SHA-256）を出す',
        summary: '入れた文字を UTF-8 にして、SHA-256 などのハッシュ値を出します。',
        preset: { mode: 'text' },
      },
    ],
  },
  {
    slug: 'regex-test',
    name: '正規表現の確認',
    summary: '正規表現に一致する所に番号付きの印を付け、一致の位置とグループを表にします。置き換えの結果も試せます。終わらないパターンは 3 秒で止めます。',
    category: 'dev',
    entries: [
      {
        slug: 'zip',
        title: '郵便番号の正規表現を試す',
        summary: '郵便番号（ハイフンあり・なし）の正規表現を、通る例と通らない例で試します。',
        preset: { sample: 'zip' },
      },
      {
        slug: 'phone',
        title: '電話番号の正規表現を試す',
        summary: 'ハイフン区切りの固定電話・携帯電話の番号の正規表現を、通る例と通らない例で試します。',
        preset: { sample: 'phone' },
      },
      {
        slug: 'katakana',
        title: '全角カタカナだけを許す正規表現を試す',
        summary: '全角カタカナと長音だけを許す入力チェックの正規表現を試します。半角カナやひらがなが通らないことも確かめられます。',
        preset: { sample: 'katakana' },
      },
      {
        slug: 'replace',
        title: '正規表現で置き換えを試す（$1 やグループの参照）',
        summary: 'パターンと置き換える文字を入れて、置き換えた結果をその場で確かめます。',
        preset: { replace: true },
      },
    ],
  },
  {
    slug: 'log-filter',
    name: 'ログの絞り込み',
    summary: '言葉・正規表現・レベル・時刻の範囲に合う行を、前後の行やスタックトレースと一緒に取り出します。数十 MB のログも端末の中で絞り込めます。',
    category: 'ai',
    entries: [
      {
        slug: 'error-context',
        title: 'エラーの行と前後だけ取り出す',
        summary: 'ERROR と FATAL の件を、前後 5 行とスタックトレースを付けて取り出します。塊の間には区切りを入れます。',
        preset: { levels: 'ERROR,FATAL', context: 5 },
      },
      {
        slug: 'time-range',
        title: '時刻の範囲でログを取り出す（障害の時間帯だけ）',
        summary: '開始と終了の時刻を入れて、その間のログだけを取り出します。行の頭の時刻の形は自動で判定します。',
        preset: { focus: 'time' },
      },
      {
        slug: 'exception',
        title: 'Java の例外（スタックトレース）だけを取り出す',
        summary: 'Exception を含む件を、スタックトレースの最後の行まで切らずに取り出します。',
        preset: { include: 'Exception' },
      },
    ],
  },
];
