import { filterLog, formatBlocks, splitLines, timeFormat, type FilterOptions } from '../../lib/log-filter/log';
import type { Guide } from '../types';

// 画面の最初の設定。言葉は含む・除くとも空、そのままの文字、英字の大小は区別しない、前後 0 行、レベルと時刻の範囲は無し。
const DEFAULTS: FilterOptions = {
  include: [],
  exclude: [],
  mode: 'word',
  ignoreCase: true,
  context: 0,
  levels: [],
  from: '',
  to: '',
  format: 'auto',
};

/** 画面の結果の欄。件数と、行の番号付きの取り出した行（合った行は「番号:」、前後に足した行は「番号-」）。 */
function filtered(log: string, options: Partial<FilterOptions>): string {
  const result = filterLog(splitLines(log), { ...DEFAULTS, ...options });
  if (!result.ok) throw new Error(`入力例を絞り込めません: ${result.message}`);
  const format = result.format ? timeFormat(result.format).label : '見つかりません';
  return [
    `時刻の形 ${format}、${result.totalLines} 行、${result.totalEntries} 件のうち ${result.matchedEntries} 件に合いました`,
    '',
    formatBlocks(result.blocks, true).trimEnd(),
  ].join('\n');
}

// ホスト・IP・利用者はすべて作り物（IP は文書用の範囲）。
const APP_LOG = [
  '2026-04-01 10:15:02.120 INFO  OrderService - 受注を登録しました id=A001',
  '2026-04-01 10:15:03.481 WARN  OrderService - 在庫の引当に失敗しました id=A002',
  'java.net.SocketTimeoutException: Read timed out',
  '\tat com.example.stock.StockClient.reserve(StockClient.java:88)',
  '2026-04-01 10:15:04.002 INFO  OrderService - 受注を登録しました id=A003',
].join('\n');

const OUTAGE_LOG = [
  '2026-04-01 10:14:59.999 INFO  HealthCheck - OK',
  '2026-04-01 10:15:00.000 ERROR PaymentClient - 決済 API の応答がありません',
  '2026-04-01 10:16:30.500 WARN  PaymentClient - 再試行 2 回目',
  '2026-04-01 10:16:59.999 INFO  PaymentClient - 決済 API が復旧しました',
  '2026-04-01 10:17:00.000 INFO  HealthCheck - OK',
].join('\n');

const SYSLOG = [
  'Apr  1 10:14:58 web01 sshd[1201]: Accepted publickey for deploy from 192.0.2.15',
  'Apr  1 10:15:01 web01 CRON[1250]: (root) CMD (/usr/local/bin/backup.sh)',
  'Apr  1 10:15:30 web01 kernel: Out of memory: Killed process 2301 (java)',
  'Apr  1 10:16:02 web01 systemd[1]: app.service: Main process exited, code=killed',
].join('\n');

const BATCH_LOG = [
  '2026-04-01 02:00:00 INFO  夜間バッチを開始しました',
  '2026-04-01 02:00:01 INFO  対象 1200 件',
  '2026-04-01 02:00:05 INFO  100 件目を処理しました',
  '2026-04-01 02:00:06 SEVERE 顧客 C0123 の住所を変換できません',
  '2026-04-01 02:00:07 INFO  200 件目を処理しました',
  '2026-04-01 02:00:09 INFO  300 件目を処理しました',
  '2026-04-01 02:00:12 INFO  400 件目を処理しました',
  '2026-04-01 02:00:13 INFO  500 件目を処理しました',
  '2026-04-01 02:00:15 INFO  600 件目を処理しました',
  '2026-04-01 02:00:16 INFO  700 件目を処理しました',
  '2026-04-01 02:00:18 INFO  800 件目を処理しました',
  '2026-04-01 02:00:19 CRITICAL DB の接続が切れました',
].join('\n');

const EXCEPTION_LOG = [
  '2026-04-01 09:00:00 INFO  ExceptionHandler を登録しました',
  '2026-04-01 09:05:12 WARN  再試行します',
  'org.springframework.dao.QueryTimeoutException: timeout',
  'Caused by: java.sql.SQLTimeoutException: ORA-01013',
  '\tat oracle.jdbc.driver.T4CTTIoer11.processError(T4CTTIoer11.java:494)',
  '2026-04-01 09:05:13 INFO  再試行に成功しました',
].join('\n');

export const guide: Guide = {
  scenes: [
    '障害の連絡を受けて、数十 MB のアプリのログから、障害の時間帯の行だけを取り出して報告書に貼るとき。',
    '客先から届いたログの中で、特定の受注番号や利用者 ID を含む件を、スタックトレースごと取り出すとき。',
    'ログを生成 AI に読ませる前に、関係のある件だけに減らしておくとき。',
  ],
  steps: [
    'ログのファイルを枠に落とします。Shift_JIS と UTF-8 を判定して読みます。',
    '含む言葉・除く言葉を 1 行に 1 つ書きます。正規表現でも書けます。',
    'レベル、時刻の範囲、前後に足す行の数を選びます。行の頭の時刻の形は自動で判定します。',
    '取り出した行を確かめ、コピーするか保存します。塊の間には「--」の行が入ります。',
  ],
  examples: [
    {
      title: '含む言葉「timeout」で絞る（スタックトレースの中の言葉）',
      input: APP_LOG,
      output: filtered(APP_LOG, { include: ['timeout'] }),
      note: '時刻で始まる行から次の時刻の行の前までを 1 件とみなすので、2 行目の WARN の件が、スタックトレースごと出ます。',
    },
    {
      title: '時刻の範囲「2026-04-01 10:15」〜「2026-04-01 10:16」',
      input: OUTAGE_LOG,
      output: filtered(OUTAGE_LOG, { from: '2026-04-01 10:15', to: '2026-04-01 10:16' }),
      note: '開始の「10:15」は 10:15:00.000 から、終了の「10:16」は 10:16:59.999 までを含みます。前後の 2 行は入りません。',
    },
    {
      title: 'syslog（年の無い時刻）を時刻の範囲「04-01 10:15」〜「04-01 10:15」で絞る',
      input: SYSLOG,
      output: filtered(SYSLOG, { from: '04-01 10:15', to: '04-01 10:15' }),
      note: 'syslog の形では年を見ないので、範囲も月日から入れます。',
    },
  ],
  specs: [
    {
      item: '読める時刻の形',
      detail: '行の頭の「2024-04-01 12:34:56」「2024/04/01 12:34:56.789」「2024-04-01T12:34:56+09:00」（ISO 8601）「Apr  1 12:34:56」（syslog）。先頭の「[」は許します。先頭の 500 行で、一番多くの行に合う形を選びます。',
    },
    { item: '1 件のまとまり', detail: '時刻で始まる行から、次の時刻で始まる行の前までを 1 件とします。時刻の無い行（スタックトレースなど）は前の件の続きです。' },
    {
      item: 'レベル',
      detail: 'FATAL・ERROR・WARN・INFO・DEBUG・TRACE。CRITICAL・CRIT・EMERG・ALERT は FATAL、SEVERE・ERR は ERROR、WARNING は WARN、NOTICE は INFO、FINE は DEBUG、FINEST は TRACE として数えます。件の最初の行で、最初に出てくる語を見ます。',
    },
    { item: '時刻の範囲', detail: '「2024-04-01 12:00」「2024/04/01」のように入れます。足りない所は、開始は最小、終了は最大で埋めます（終了の「12:00」は 12:00:59.999 まで）。' },
    { item: '前後の行', detail: '0〜100 行。合った件の前後に、その行数を足します。重なるか接する塊は 1 つにまとめます。' },
    { item: '大きさ', detail: '100 MB までのファイルを読めます。画面には 5,000 行まで出し、コピーと保存は全部です。' },
  ],
  cautions: [
    '時刻の形が混ざったログは、一番多くの行に合う形だけを時刻として読みます。ほかの形で始まる行は、前の件の続きとして扱います。',
    '時刻にタイムゾーンが付いていても、ずらして比べません。書いてある時刻の数字のまま比べます。',
    '「そのままの文字」で探すと、語の一部にも合います。「ERROR」は「NO_ERROR」にも合うので、語として探したいときは正規表現で \\bERROR\\b と書いてください。',
  ],
  entries: {
    'error-context': {
      scene:
        '夜間バッチの異常終了の連絡を受けて、ERROR と FATAL の件だけを、直前に何を処理していたかが分かる前後の行と一緒に取り出すとき。',
      example: {
        title: 'SEVERE と CRITICAL を含む夜間バッチのログ（前後 5 行）',
        input: BATCH_LOG,
        output: filtered(BATCH_LOG, { levels: ['ERROR', 'FATAL'], context: 5 }),
        note: 'SEVERE は ERROR、CRITICAL は FATAL として選ばれます。合った行には「番号:」、前後に足した行には「番号-」が付きます。',
      },
      points: [
        '前後の行は、件ではなく行で数えます。スタックトレースの長い件の前後 5 行は、別の件のスタックトレースの途中になることがあります。',
        '2 つの件の前後の行が重なると、1 つの塊にまとめるので、「--」の区切りが入りません。',
        'レベルの語の無い行（スタックトレースだけの行など）は、件の最初の行のレベルで選ばれます。',
      ],
    },
    exception: {
      scene:
        'Java のアプリのログで、レベルに関係なく例外が出た件を全部集めて、例外の種類ごとに件数を数えたいとき。',
      example: {
        title: 'INFO の行の ExceptionHandler と、WARN の件の例外',
        input: EXCEPTION_LOG,
        output: filtered(EXCEPTION_LOG, { include: ['Exception'] }),
        note: 'WARN の件は、スタックトレースの中の「QueryTimeoutException」で合います。「Caused by」の行も同じ件として出ます。',
      },
      points: [
        '「Exception」は語の一部にも合うので、「ExceptionHandler」のような名前を含む INFO の行も出ます。除く言葉に「ExceptionHandler」を足すと消せます。',
        '英字の大文字と小文字は最初は区別しないので、「exception」と書かれた行も合います。',
      ],
    },
  },
};
