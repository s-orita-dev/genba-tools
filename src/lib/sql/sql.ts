// SQL を組み立てるツールが共通に使う、方言ごとの書き方。
// 値と名前は必ずここを通して SQL に入れる。利用者の入れた文字が、そのまま SQL の構文として読まれないようにするため。

export type Dialect = 'postgresql' | 'mysql' | 'oracle' | 'sqlserver';

export const DIALECT_CHOICES: readonly { value: Dialect; label: string }[] = [
  { value: 'postgresql', label: 'PostgreSQL' },
  { value: 'mysql', label: 'MySQL・MariaDB' },
  { value: 'oracle', label: 'Oracle' },
  { value: 'sqlserver', label: 'SQL Server' },
];

export function dialectLabel(dialect: Dialect): string {
  return DIALECT_CHOICES.find((d) => d.value === dialect)?.label ?? dialect;
}

/** 名前を引用符で囲む場面。auto は、予約語や英数字以外を含む名前だけを囲む。 */
export type QuoteMode = 'auto' | 'always';

export const QUOTE_CHOICES: readonly { value: QuoteMode; label: string }[] = [
  { value: 'auto', label: '必要な名前だけ（予約語、日本語、記号）' },
  { value: 'always', label: 'すべての名前' },
];

// 4 つの方言のどれかで予約語になっている、表と列の名前に使われがちな語。全部ではない。
const RESERVED = new Set(
  `ACCESS ADD ALL ALTER AND ANY AS ASC AUDIT BETWEEN BY CASE CAST CHAR CHECK CLUSTER COLUMN COMMENT COMPRESS CONNECT
  CONSTRAINT CREATE CROSS CURRENT CURRENT_DATE CURRENT_TIME CURRENT_TIMESTAMP CURRENT_USER DATABASE DATE DECIMAL DEFAULT
  DELETE DESC DISTINCT DROP ELSE END EXCEPT EXCLUSIVE EXISTS FALSE FETCH FILE FLOAT FOR FOREIGN FROM FULL GRANT GROUP
  HAVING IDENTIFIED IDENTITY IMMEDIATE IN INCREMENT INDEX INITIAL INNER INSERT INT INTEGER INTERSECT INTERVAL INTO IS
  JOIN KEY KEYS LEFT LEVEL LIKE LIMIT LOCK LONG MAXEXTENTS MERGE MINUS MODE MODIFY NATURAL NOAUDIT NOCOMPRESS NOT NOWAIT
  NULL NUMBER OF OFFLINE OFFSET ON ONLINE OPTION OR ORDER OUTER OVER PARTITION PCTFREE PERCENT PLAN PRIMARY PRIOR
  PRIVILEGES PROCEDURE PUBLIC RANGE RAW READ REFERENCES RENAME RESOURCE REVOKE RIGHT ROW ROWID ROWNUM ROWS SCHEMA SELECT
  SESSION SET SHARE SIZE SMALLINT START STATUS SUCCESSFUL SYNONYM SYSDATE TABLE THEN TIME TIMESTAMP TO TOP TRIGGER TRUE
  UID UNION UNIQUE UPDATE USE USER USING VALIDATE VALUE VALUES VARCHAR VARCHAR2 VIEW WHEN WHENEVER WHERE WITH`.split(/\s+/),
);

const PLAIN_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** 囲まないと使えない名前か。予約語、英数字と _ 以外を含む名前、数字で始まる名前。 */
export function needsQuote(name: string): boolean {
  return !PLAIN_NAME.test(name) || RESERVED.has(name.toUpperCase());
}

/** 1 つの名前（表、列、制約）を、方言の書き方で必要に応じて囲む。中の引用符は二重にする。 */
export function quoteIdent(name: string, dialect: Dialect, mode: QuoteMode): string {
  if (mode === 'auto' && !needsQuote(name)) return name;
  switch (dialect) {
    case 'mysql':
      return `\`${name.replaceAll('`', '``')}\``;
    case 'sqlserver':
      return `[${name.replaceAll(']', ']]')}]`;
    default:
      return `"${name.replaceAll('"', '""')}"`;
  }
}

/** 「sales.m_customer」のようにスキーマの付いた名前を、部分ごとに囲む。 */
export function quoteQualified(name: string, dialect: Dialect, mode: QuoteMode): string {
  return splitQualified(name).map((part) => quoteIdent(part, dialect, mode)).join('.');
}

/** 「sales.m_customer」を [sales, m_customer] に分ける。空の部分は落とす。 */
export function splitQualified(name: string): string[] {
  return name.split('.').map((p) => p.trim()).filter((p) => p !== '');
}

const NON_ASCII = /[^\x00-\x7f]/;

/**
 * 文字の値を SQL の文字列にする。どの文字が入っていても、文字列の外にはみ出さない。
 * - すべての方言: ' は '' にする。
 * - MySQL: \ は値の中でエスケープの印になるので \\ にする。改行は \n、\r にして 1 行に収める。
 * - PostgreSQL: 改行を含む値だけ E'…' にして \n で書く（E'…' の中では \ も \\ にする）。
 * - Oracle: 改行は CHR(10) とつなぐ。SQL*Plus では、値の中の空の行で文が切れるため。
 * - SQL Server: 改行は CHAR(10) とつなぐ。sqlcmd では、値の中の「GO」だけの行でバッチが切れるため。
 *   英数字以外を含む値には N を付ける（NVARCHAR として渡し、日本語が ? にならないように）。
 */
export function stringLiteral(value: string, dialect: Dialect): string {
  const doubled = value.replaceAll("'", "''");
  switch (dialect) {
    case 'mysql':
      return `'${doubled.replaceAll('\\', '\\\\').replaceAll('\n', '\\n').replaceAll('\r', '\\r')}'`;
    case 'postgresql':
      if (!/[\r\n]/.test(value)) return `'${doubled}'`;
      return `E'${doubled.replaceAll('\\', '\\\\').replaceAll('\n', '\\n').replaceAll('\r', '\\r')}'`;
    case 'oracle':
      return joinLines(value, (part) => `'${part.replaceAll("'", "''")}'`, (code) => `CHR(${code})`, ' || ');
    case 'sqlserver': {
      const prefix = NON_ASCII.test(value) ? 'N' : '';
      return joinLines(value, (part) => `${prefix}'${part.replaceAll("'", "''")}'`, (code) => `CHAR(${code})`, ' + ');
    }
  }
}

/** 改行の所で値を分け、改行は文字コードの関数でつなぐ。空になる部分は書かない。 */
function joinLines(value: string, literal: (part: string) => string, char: (code: number) => string, op: string): string {
  if (!/[\r\n]/.test(value)) return literal(value);
  const pieces: string[] = [];
  let part = '';
  for (const c of value) {
    if (c === '\r' || c === '\n') {
      if (part !== '') pieces.push(literal(part));
      pieces.push(char(c === '\r' ? 13 : 10));
      part = '';
    } else {
      part += c;
    }
  }
  if (part !== '') pieces.push(literal(part));
  return pieces.join(op);
}

/** 日付と時刻の値。date は YYYY-MM-DD、time は HH:MM:SS（小数の秒があれば .fff まで）。 */
export interface DateValue {
  date: string;
  time?: string;
}

const DATE_TEXT = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2})(\.\d{1,9})?)?)?$/;

/** 「2024-01-05」「2024/1/5」「2024-01-05 10:30:00」を読む。暦に無い日付や時刻は null。 */
export function parseDateValue(text: string): DateValue | null {
  const m = DATE_TEXT.exec(text.trim());
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][mo - 1];
  if (days === undefined || d < 1 || d > days) return null;
  const date = `${m[1]}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  if (m[4] === undefined) return { date };
  const [h, mi, s] = [Number(m[4]), Number(m[5]), Number(m[6] ?? '0')];
  if (h > 23 || mi > 59 || s > 59) return null;
  const pad = (n: number) => String(n).padStart(2, '0');
  return { date, time: `${pad(h)}:${pad(mi)}:${pad(s)}${m[7] ?? ''}` };
}

/**
 * 日付の値を、方言の書き方にする。どの方言でも、利用者の言語や日付の設定に左右されない書き方を選ぶ。
 * - PostgreSQL: DATE '…'、TIMESTAMP '…'
 * - MySQL: '2024-01-05'、'2024-01-05 10:30:00'（文字のまま入れると日付になる）
 * - Oracle: TO_DATE・TO_TIMESTAMP に書式を付ける（NLS_DATE_FORMAT に左右されない）
 * - SQL Server: '20240105'、'2024-01-05T10:30:00'（SET DATEFORMAT に左右されない形）
 */
export function dateLiteral(value: DateValue, dialect: Dialect): string {
  const { date, time } = value;
  switch (dialect) {
    case 'postgresql':
      return time === undefined ? `DATE '${date}'` : `TIMESTAMP '${date} ${time}'`;
    case 'mysql':
      return time === undefined ? `'${date}'` : `'${date} ${time}'`;
    case 'oracle':
      if (time === undefined) return `TO_DATE('${date}', 'YYYY-MM-DD')`;
      if (time.includes('.')) return `TO_TIMESTAMP('${date} ${time}', 'YYYY-MM-DD HH24:MI:SS.FF')`;
      return `TO_DATE('${date} ${time}', 'YYYY-MM-DD HH24:MI:SS')`;
    case 'sqlserver':
      return time === undefined ? `'${date.replaceAll('-', '')}'` : `'${date}T${time}'`;
  }
}
