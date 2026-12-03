import {
  DIALECT_CHOICES,
  QUOTE_CHOICES,
  dateLiteral,
  dialectLabel,
  needsQuote,
  parseDateValue,
  quoteIdent,
  quoteQualified,
  splitQualified,
  stringLiteral,
  type Dialect,
  type QuoteMode,
} from '../../lib/sql/sql';
import { FORMAT_LABELS, readPastedTable, type PastedRow } from '../../lib/text/pasted-table';
import { listNumbers } from '../../lib/text/text';
import { optString, type OptionValues, type TextResult, type TextTool } from '../types';

// Excel のテーブル定義書から貼った表を CREATE TABLE にする。
// 列は見出しの名前で見分ける。定義書ごとに列の並びも呼び方も違うため、並びには頼らない。

// ---- 見出しの見分け ----

type Field = 'no' | 'logical' | 'physical' | 'type' | 'length' | 'scale' | 'notNull' | 'nullable' | 'nullFlag' | 'pk' | 'default' | 'remarks';

const FIELD_LABELS: Readonly<Record<Field, string>> = {
  no: '番号（読みません）',
  logical: '論理名',
  physical: '物理名',
  type: '型',
  length: '桁',
  scale: '小数',
  notNull: 'NOT NULL（印のある列は NULL を許さない）',
  nullable: 'NULL 可（印の無い列は NULL を許さない）',
  nullFlag: 'NULL（「NOT NULL」「×」「不可」の列は NULL を許さない）',
  pk: '主キー（数字は主キーの中の順番）',
  default: 'デフォルト',
  remarks: '備考',
};

// 見出しの言い方。normalizeHeader をかけた後の形で書く（全角は半角に、英字は小文字に、空白と _ は取る）。
const HEADER_WORDS: Readonly<Record<Field, readonly string[]>> = {
  no: ['no', 'no.', '#', '項番', '番号', '連番', 'seq', '順番', '順序'],
  logical: ['論理名', '論理名称', '項目名', '項目名称', '項目', '名称', '日本語名', '和名', '属性名', 'カラム論理名', '論理カラム名', '列論理名', '論理列名', 'logicalname'],
  physical: ['物理名', '物理名称', 'カラム名', 'カラム', '列名', '列', 'カラム物理名', '物理カラム名', '列物理名', '物理列名', '項目id', '項目物理名', 'カラムid', 'フィールド名', 'フィールド', '英名', 'columnname', 'column', 'name', 'field', 'physicalname'],
  type: ['型', 'データ型', 'データタイプ', '型名', 'タイプ', '属性', '形式', 'type', 'datatype'],
  length: ['桁', '桁数', '長さ', 'サイズ', '精度', 'バイト数', '最大長', 'length', 'size', 'len', 'precision'],
  scale: ['小数', '小数桁', '小数桁数', '小数部', '小数部桁数', '小数点以下', '小数点以下桁数', '位取り', 'scale'],
  notNull: ['notnull', '必須', 'null不可', '非null', 'nn', 'required', '必須項目'],
  nullable: ['null可', 'null許可', 'null許容', 'nullable', 'null可能'],
  nullFlag: ['null', 'null可否', 'null許可区分'],
  pk: ['pk', '主キー', 'キー', 'プライマリキー', 'primarykey', 'key', '主key', 'pkey'],
  default: ['デフォルト', 'デフォルト値', '初期値', '既定値', '規定値', 'default', 'defaultvalue'],
  remarks: ['備考', '説明', '摘要', 'コメント', '補足', '内容', 'remarks', 'comment', 'description', 'note', 'memo'],
};

const WORD_TO_FIELD = new Map<string, Field>(
  (Object.entries(HEADER_WORDS) as [Field, readonly string[]][]).flatMap(([field, words]) => words.map((w) => [w, field] as const)),
);

function normalizeHeader(text: string): string {
  return text.normalize('NFKC').toLowerCase().replace(/[\s_・]/g, '');
}

function fieldOf(header: string): Field | undefined {
  const key = normalizeHeader(header);
  // 「桁数（整数部）」「物理名(英字)」のような補足の括弧は外して、もう一度見る。
  return WORD_TO_FIELD.get(key) ?? WORD_TO_FIELD.get(key.replace(/\(.*?\)/g, ''));
}

interface HeaderMap {
  /** 見出しの行の、rows の中の位置。 */
  index: number;
  columns: Partial<Record<Field, number>>;
  unknown: string[];
}

const HEADER_SEARCH_ROWS = 30;

function findHeader(rows: readonly PastedRow[]): HeaderMap | null {
  for (let index = 0; index < Math.min(rows.length, HEADER_SEARCH_ROWS); index++) {
    const columns: Partial<Record<Field, number>> = {};
    const unknown: string[] = [];
    rows[index]?.cells.forEach((cell, c) => {
      if (cell.trim() === '') return;
      const field = fieldOf(cell);
      if (field && columns[field] === undefined) columns[field] = c;
      else unknown.push(cell.trim());
    });
    if (columns.type !== undefined && (columns.physical !== undefined || columns.logical !== undefined)) return { index, columns, unknown };
  }
  return null;
}

// ---- 印（○、Y、必須など）の読み方 ----

const YES = new Set(['○', '◯', '〇', '●', '◎', '✓', '✔', 'レ', 'y', 'yes', 'true', 'on', '有', 'あり', '要', '必須', '可', 'pk', 'not null', 'notnull', 'null']);
const NO = new Set(['', '×', '✕', '✖', '-', 'ー', '―', 'n', 'no', 'false', 'off', '無', 'なし', '不要', '任意', '不可']);

/** 印があるか。読めなければ null。 */
function readMark(value: string): boolean | null {
  const v = value.normalize('NFKC').trim().toLowerCase();
  if (YES.has(v)) return true;
  if (NO.has(v)) return false;
  return null;
}

/** NULL を許さないか。見出しの種類で、印の向きが違う。読めなければ null。 */
function readNotNull(field: 'notNull' | 'nullable' | 'nullFlag', value: string): boolean | null {
  const v = value.normalize('NFKC').trim().toLowerCase();
  // 値に「NOT NULL」「不可」と書いてあれば、どの見出しでも NULL を許さない。
  if (v === 'not null' || v === 'notnull' || v === '不可' || v === 'null不可') return true;
  if (field === 'notNull') return readMark(v === 'null' ? '' : v);
  if (field === 'nullable') {
    const mark = readMark(v);
    return mark === null ? null : !mark;
  }
  // nullFlag: 「×」「N」は NULL を許さない、空や「○」「可」「NULL」は許す。
  if (v === '') return false;
  const mark = readMark(v);
  return mark === null ? null : !mark;
}

/** 主キーの印。数字は主キーの中の順番。印が無ければ null、読めなければ undefined。 */
function readPk(value: string): number | null | undefined {
  const v = value.normalize('NFKC').trim();
  if (/^\d+$/.test(v) && Number(v) > 0) return Number(v);
  if (/^fk$/i.test(v) || /^uk$/i.test(v)) return null;
  const mark = readMark(v);
  if (mark === null) return undefined;
  return mark ? 0 : null;
}

// ---- 型 ----

type Family =
  | 'varchar' | 'nvarchar' | 'char' | 'nchar' | 'text' | 'ntext'
  | 'int' | 'smallint' | 'bigint' | 'decimal' | 'real' | 'double'
  | 'date' | 'time' | 'timestamp' | 'timestamptz' | 'boolean'
  | 'blob' | 'varbinary' | 'uuid' | 'json' | 'serial' | 'bigserial';

const TYPE_FAMILIES: Readonly<Record<string, Family>> = {
  VARCHAR: 'varchar', VARCHAR2: 'varchar', 'CHARACTER VARYING': 'varchar', 'CHAR VARYING': 'varchar', 文字列: 'varchar', 文字: 'varchar', 可変長文字列: 'varchar',
  NVARCHAR: 'nvarchar', NVARCHAR2: 'nvarchar', 'NATIONAL CHARACTER VARYING': 'nvarchar',
  CHAR: 'char', CHARACTER: 'char', 固定長文字列: 'char', NCHAR: 'nchar',
  TEXT: 'text', TINYTEXT: 'text', MEDIUMTEXT: 'text', LONGTEXT: 'text', CLOB: 'text', LONG: 'text', NTEXT: 'ntext', NCLOB: 'ntext',
  INT: 'int', INTEGER: 'int', INT4: 'int', MEDIUMINT: 'int', 整数: 'int',
  SMALLINT: 'smallint', INT2: 'smallint', TINYINT: 'smallint',
  BIGINT: 'bigint', INT8: 'bigint',
  NUMBER: 'decimal', NUMERIC: 'decimal', DECIMAL: 'decimal', DEC: 'decimal', 数値: 'decimal', 数字: 'decimal',
  REAL: 'real', FLOAT4: 'real', BINARY_FLOAT: 'real',
  FLOAT: 'double', FLOAT8: 'double', DOUBLE: 'double', 'DOUBLE PRECISION': 'double', BINARY_DOUBLE: 'double',
  DATE: 'date', 日付: 'date',
  TIME: 'time', 時刻: 'time',
  TIMESTAMP: 'timestamp', DATETIME: 'timestamp', DATETIME2: 'timestamp', SMALLDATETIME: 'timestamp', 日時: 'timestamp',
  'TIMESTAMP WITH TIME ZONE': 'timestamptz', TIMESTAMPTZ: 'timestamptz', DATETIMEOFFSET: 'timestamptz',
  BOOLEAN: 'boolean', BOOL: 'boolean', BIT: 'boolean', 真偽値: 'boolean', 論理値: 'boolean',
  BLOB: 'blob', BYTEA: 'blob', TINYBLOB: 'blob', MEDIUMBLOB: 'blob', LONGBLOB: 'blob', IMAGE: 'blob', 'LONG RAW': 'blob', バイナリ: 'blob',
  VARBINARY: 'varbinary', BINARY: 'varbinary', RAW: 'varbinary',
  UUID: 'uuid', UNIQUEIDENTIFIER: 'uuid',
  JSON: 'json', JSONB: 'json',
  SERIAL: 'serial', BIGSERIAL: 'bigserial',
};

// 方言にそのままある型。ここにある型は、書かれたとおりに出す（定義書を書いた人の選んだ型を尊重する）。
const NATIVE: Readonly<Record<Dialect, ReadonlySet<string>>> = {
  postgresql: new Set(['VARCHAR', 'CHARACTER VARYING', 'CHAR', 'CHARACTER', 'TEXT', 'INTEGER', 'INT', 'INT4', 'SMALLINT', 'INT2', 'BIGINT', 'INT8', 'NUMERIC', 'DECIMAL', 'REAL', 'FLOAT4', 'DOUBLE PRECISION', 'FLOAT8', 'DATE', 'TIME', 'TIMESTAMP', 'TIMESTAMPTZ', 'TIMESTAMP WITH TIME ZONE', 'BOOLEAN', 'BOOL', 'BYTEA', 'UUID', 'JSON', 'JSONB', 'SERIAL', 'BIGSERIAL']),
  mysql: new Set(['VARCHAR', 'CHAR', 'TEXT', 'TINYTEXT', 'MEDIUMTEXT', 'LONGTEXT', 'INT', 'INTEGER', 'TINYINT', 'SMALLINT', 'MEDIUMINT', 'BIGINT', 'DECIMAL', 'NUMERIC', 'DEC', 'FLOAT', 'DOUBLE', 'DATE', 'TIME', 'DATETIME', 'TIMESTAMP', 'BOOLEAN', 'BOOL', 'BLOB', 'TINYBLOB', 'MEDIUMBLOB', 'LONGBLOB', 'VARBINARY', 'BINARY', 'JSON']),
  oracle: new Set(['VARCHAR2', 'NVARCHAR2', 'CHAR', 'NCHAR', 'CLOB', 'NCLOB', 'NUMBER', 'FLOAT', 'BINARY_FLOAT', 'BINARY_DOUBLE', 'DATE', 'TIMESTAMP', 'TIMESTAMP WITH TIME ZONE', 'BLOB', 'RAW']),
  sqlserver: new Set(['VARCHAR', 'NVARCHAR', 'CHAR', 'NCHAR', 'INT', 'TINYINT', 'SMALLINT', 'BIGINT', 'DECIMAL', 'NUMERIC', 'REAL', 'FLOAT', 'DATE', 'TIME', 'DATETIME', 'DATETIME2', 'SMALLDATETIME', 'DATETIMEOFFSET', 'BIT', 'VARBINARY', 'BINARY', 'UNIQUEIDENTIFIER']),
};

/** 桁の列を使う型。ほかの型（DATE など）の桁の列は読まない。Oracle の定義書は DATE に 7 と書くことがあるため。 */
const SIZED = new Set<Family>(['varchar', 'nvarchar', 'char', 'nchar', 'decimal', 'varbinary']);
/** 桁が無いと作れない、または意図と違う大きさになる型。 */
const NEEDS_LENGTH = new Set<Family>(['varchar', 'nvarchar', 'varbinary']);

interface Size {
  length?: string; // 数字か MAX
  scale?: string;
  /** Oracle の「20 CHAR」の CHAR・BYTE。 */
  semantics?: string;
}

interface TypeResult {
  text: string;
  family?: Family;
  /** 方言に合わせて直したとき、元の型の名前。 */
  convertedFrom?: string;
  /** 直した先の型の名前（桁を除く）。 */
  convertedTo?: string;
  warning?: string;
}

/** 方言の型の名前（引数なし）。 */
function targetName(family: Family, dialect: Dialect, base: string): string {
  const pick = (pg: string, my: string, ora: string, ss: string) => ({ postgresql: pg, mysql: my, oracle: ora, sqlserver: ss })[dialect];
  switch (family) {
    case 'varchar': return pick('VARCHAR', 'VARCHAR', 'VARCHAR2', 'VARCHAR');
    case 'nvarchar': return pick('VARCHAR', 'VARCHAR', 'NVARCHAR2', 'NVARCHAR');
    case 'char': return 'CHAR';
    case 'nchar': return pick('CHAR', 'CHAR', 'NCHAR', 'NCHAR');
    case 'text': return pick('TEXT', 'LONGTEXT', 'CLOB', 'VARCHAR(MAX)');
    case 'ntext': return pick('TEXT', 'LONGTEXT', 'NCLOB', 'NVARCHAR(MAX)');
    case 'int': return pick('INTEGER', 'INT', 'NUMBER(10)', 'INT');
    case 'smallint': return pick('SMALLINT', 'SMALLINT', 'NUMBER(5)', 'SMALLINT');
    case 'bigint': return pick('BIGINT', 'BIGINT', 'NUMBER(19)', 'BIGINT');
    case 'decimal': return pick('NUMERIC', 'DECIMAL', 'NUMBER', 'DECIMAL');
    case 'real': return pick('REAL', 'FLOAT', 'BINARY_FLOAT', 'REAL');
    case 'double': return pick('DOUBLE PRECISION', 'DOUBLE', 'BINARY_DOUBLE', 'FLOAT');
    case 'date': return 'DATE';
    case 'time': return pick('TIME', 'TIME', 'DATE', 'TIME');
    // Oracle で日時を DATETIME・日時と書いた定義は、時刻まで持つ DATE にする。TIMESTAMP と書いてあれば TIMESTAMP。
    case 'timestamp': return pick('TIMESTAMP', 'DATETIME', base === 'TIMESTAMP' ? 'TIMESTAMP' : 'DATE', 'DATETIME2');
    case 'timestamptz': return pick('TIMESTAMP WITH TIME ZONE', 'DATETIME', 'TIMESTAMP WITH TIME ZONE', 'DATETIMEOFFSET');
    case 'boolean': return pick('BOOLEAN', 'TINYINT(1)', 'NUMBER(1)', 'BIT');
    case 'blob': return pick('BYTEA', 'LONGBLOB', 'BLOB', 'VARBINARY(MAX)');
    case 'varbinary': return pick('BYTEA', 'VARBINARY', 'RAW', 'VARBINARY');
    case 'uuid': return pick('UUID', 'CHAR(36)', 'CHAR(36)', 'UNIQUEIDENTIFIER');
    case 'json': return pick(base === 'JSONB' ? 'JSONB' : 'JSON', 'JSON', 'CLOB', 'NVARCHAR(MAX)');
    case 'serial': return pick('SERIAL', 'INT AUTO_INCREMENT', 'NUMBER(10) GENERATED BY DEFAULT AS IDENTITY', 'INT IDENTITY(1,1)');
    case 'bigserial': return pick('BIGSERIAL', 'BIGINT AUTO_INCREMENT', 'NUMBER(19) GENERATED BY DEFAULT AS IDENTITY', 'BIGINT IDENTITY(1,1)');
  }
}

function sizeText(family: Family, dialect: Dialect, size: Size): string {
  if (size.length === undefined) return '';
  if (size.length === 'MAX') return '(MAX)';
  if (family === 'decimal' && size.scale !== undefined) return `(${size.length},${size.scale})`;
  const semantics = dialect === 'oracle' && size.semantics ? ` ${size.semantics}` : '';
  return `(${size.length}${semantics})`;
}

const LARGE: Readonly<Record<Dialect, string>> = { postgresql: 'TEXT', mysql: 'LONGTEXT', oracle: 'CLOB', sqlserver: 'VARCHAR(MAX)' };
const LARGE_N: Readonly<Record<Dialect, string>> = { postgresql: 'TEXT', mysql: 'LONGTEXT', oracle: 'NCLOB', sqlserver: 'NVARCHAR(MAX)' };

function convertType(written: string, size: Size, dialect: Dialect): TypeResult {
  const text = written.normalize('NFKC').trim().replace(/\s+/g, ' ');
  // 型の欄に「VARCHAR(20)」「NUMBER(10, 2)」「TIMESTAMP(6) WITH TIME ZONE」と書いてあれば、括弧の中を桁として読む。
  const m = /^([^()]+?)\s*\(([^()]*)\)\s*(.*)$/.exec(text);
  const base = (m ? `${m[1]} ${m[3]}` : text).trim().toUpperCase();
  const args = m?.[2]?.trim();
  const family = TYPE_FAMILIES[base] ?? TYPE_FAMILIES[text];
  if (!family) return { text, warning: `「${text}」は知らない型なので、書かれたとおりに出しました。` };

  let typed = size;
  if (args !== undefined) {
    const a = /^(\d+|MAX)\s*(?:,\s*(\d+))?\s*(CHAR|BYTE)?$/i.exec(args);
    if (a) typed = { length: a[1]?.toUpperCase(), scale: a[2], semantics: a[3]?.toUpperCase() };
  }
  const sized = SIZED.has(family);
  // 桁を持たない型でも、型の欄に括弧で書いた精度（TIMESTAMP(6) など）は残す。
  const precision = !sized && args !== undefined && /^\d+$/.test(args) && ['time', 'timestamp', 'timestamptz'].includes(family) ? `(${args})` : '';

  if (NATIVE[dialect].has(base)) {
    const nameOnly = base;
    if (sized && typed.length === 'MAX' && dialect !== 'sqlserver') {
      const to = family === 'nvarchar' || family === 'nchar' ? LARGE_N[dialect] : LARGE[dialect];
      return { text: to, family, convertedFrom: `${nameOnly}(MAX)`, convertedTo: to };
    }
    const warning = NEEDS_LENGTH.has(family) && typed.length === undefined && dialect !== 'postgresql'
      ? `${nameOnly} に桁がありません。桁の列か型の欄に桁を入れてください。`
      : family === 'decimal' && typed.length === undefined && (dialect === 'mysql' || dialect === 'sqlserver')
        ? `${nameOnly} に桁がありません。${dialectLabel(dialect)} では小数を持たない ${dialect === 'mysql' ? 'DECIMAL(10,0)' : 'DECIMAL(18,0)'} になります。`
        : undefined;
    return { text: `${nameOnly}${sized ? sizeText(family, dialect, typed) : precision}`, family, warning };
  }

  if (sized && typed.length === 'MAX') {
    const to = family === 'nvarchar' || family === 'nchar' ? LARGE_N[dialect] : LARGE[dialect];
    return { text: to, family, convertedFrom: `${base}(MAX)`, convertedTo: to };
  }
  const name = targetName(family, dialect, base);
  let out = name + (sized ? sizeText(family, dialect, typed) : name.includes('(') || name.includes(' ') ? '' : precision);
  let warning: string | undefined;
  if (NEEDS_LENGTH.has(family) && typed.length === undefined) {
    if (family === 'varbinary') out = dialect === 'postgresql' ? 'BYTEA' : dialect === 'sqlserver' ? 'VARBINARY(MAX)' : dialect === 'mysql' ? 'LONGBLOB' : 'BLOB';
    else if (dialect !== 'postgresql') warning = `${base} に桁がありません。桁の列か型の欄に桁を入れてください。`;
  }
  if (family === 'time' && dialect === 'oracle') warning = 'Oracle には TIME の型が無いので、DATE にしました（日付の部分は使いません）。';
  if (family === 'decimal' && typed.length === undefined && (dialect === 'mysql' || dialect === 'sqlserver')) {
    warning = `${base} に桁がありません。${dialectLabel(dialect)} では小数を持たない ${dialect === 'mysql' ? 'DECIMAL(10,0)' : 'DECIMAL(18,0)'} になります。`;
  }
  return { text: out, family, convertedFrom: base === name ? undefined : base, convertedTo: name, warning };
}

/** 桁の欄を読む。「10」「10,2」「(10,2)」「MAX」。空や「-」は桁なし、読めなければ null。 */
function readSize(lengthCell: string, scaleCell: string): Size | null {
  const len = lengthCell.normalize('NFKC').trim().replace(/^\((.*)\)$/, '$1').trim();
  const scale = scaleCell.normalize('NFKC').trim();
  const size: Size = {};
  if (len !== '' && len !== '-') {
    const m = /^(\d+|max)\s*(?:[,.]\s*(\d+))?\s*(char|byte)?$/i.exec(len);
    if (!m) return null;
    size.length = m[1]?.toUpperCase();
    size.scale = m[2];
    size.semantics = m[3]?.toUpperCase();
  }
  if (scale !== '' && scale !== '-') {
    if (!/^\d+$/.test(scale)) return null;
    size.scale = scale;
  }
  return size;
}

// ---- デフォルト ----

const NOW_WORDS = new Set(['SYSDATE', 'SYSTIMESTAMP', 'CURRENT_TIMESTAMP', 'CURRENT_TIMESTAMP()', 'NOW()', 'GETDATE()', 'SYSDATETIME()', 'LOCALTIMESTAMP', 'システム日時', '現在日時']);
const TODAY_WORDS = new Set(['CURRENT_DATE', 'CURRENT_DATE()', 'CURDATE()', 'システム日付', '現在日付', '本日']);
const NUMERIC_FAMILIES = new Set<Family>(['int', 'smallint', 'bigint', 'decimal', 'real', 'double', 'serial', 'bigserial']);
const STRING_FAMILIES = new Set<Family>(['varchar', 'nvarchar', 'char', 'nchar', 'text', 'ntext', 'uuid', 'json']);

function renderDefault(raw: string, family: Family | undefined, typeText: string, dialect: Dialect): { sql: string; warning?: string } {
  const text = raw.trim();
  const upper = text.normalize('NFKC').toUpperCase();
  const isDateType = family === 'date' || (dialect === 'oracle' && typeText === 'DATE');
  if (NOW_WORDS.has(upper) || TODAY_WORDS.has(upper)) {
    const today = TODAY_WORDS.has(upper) || family === 'date';
    if (dialect === 'oracle') return { sql: today ? 'TRUNC(SYSDATE)' : isDateType ? 'SYSDATE' : 'SYSTIMESTAMP' };
    if (!today) return { sql: 'CURRENT_TIMESTAMP' };
    return { sql: { postgresql: 'CURRENT_DATE', mysql: '(CURRENT_DATE)', sqlserver: 'CAST(GETDATE() AS DATE)' }[dialect] };
  }
  if (upper === 'NULL') return { sql: 'NULL' };
  if (family === 'boolean') {
    const mark = readMark(text);
    const truthy = upper === 'TRUE' || upper === '1' || (mark === true && upper !== '');
    const falsy = upper === 'FALSE' || upper === '0' || mark === false;
    if (truthy || falsy) return { sql: dialect === 'postgresql' || dialect === 'mysql' ? (truthy ? 'TRUE' : 'FALSE') : truthy ? '1' : '0' };
  }
  // 「'abc'」のように引用符で囲んで書いた値は、中身を文字の値にする。
  const quoted = /^'(.*)'$/s.exec(text);
  if (quoted || text === '空文字') return { sql: stringLiteral(quoted ? (quoted[1] ?? '').replaceAll("''", "'") : '', dialect) };
  if (family !== undefined && NUMERIC_FAMILIES.has(family) && /^[+-]?(\d+\.?\d*|\.\d+)$/.test(upper)) return { sql: upper };
  if (family === undefined || STRING_FAMILIES.has(family)) return { sql: stringLiteral(text, dialect) };
  if (family === 'date' || family === 'timestamp' || family === 'timestamptz') {
    const date = parseDateValue(text);
    if (date) return { sql: dateLiteral(date, dialect) };
  }
  return { sql: text, warning: `デフォルト「${text}」は読めなかったので、書かれたとおりに出しました。` };
}

// ---- 組み立て ----

interface Column {
  name: string;
  logical: string;
  remarks: string;
  type: string;
  notNull: boolean;
  pkOrder: number | null;
  defaultSql?: string;
  line: number;
}

/** 表示の幅（日本語は 2）。列をそろえるため。 */
function width(text: string): number {
  let w = 0;
  for (const c of text) w += (c.codePointAt(0) ?? 0) > 0xff ? 2 : 1;
  return w;
}

const pad = (text: string, to: number) => text + ' '.repeat(Math.max(0, to - width(text)));

function commentText(column: { logical: string; remarks: string }, mode: string): string {
  if (mode === 'none' || column.logical === '') return '';
  const text = mode === 'logical-remarks' && column.remarks !== '' ? `${column.logical}（${column.remarks}）` : column.logical;
  // COMMENT ON … IS と sp_addextendedproperty は、文字をつなぐ式を受け付けない。改行は空白にして 1 つの文字列に収める。
  return text.replace(/\r\n|\r|\n/g, ' ');
}

function run(input: string, options: OptionValues): TextResult {
  if (input.trim() === '') return { ok: true, output: '' };
  const dialect = optString(options, 'dialect') as Dialect;
  const quote = optString(options, 'quote') as QuoteMode;
  const commentMode = optString(options, 'comment');
  const warnings: string[] = [];
  const notes: string[] = [];

  const table = readPastedTable(input);
  const header = findHeader(table.rows);
  if (!header) {
    return {
      ok: false,
      message:
        '見出しの行が見つかりません。物理名（カラム名）か論理名（項目名）と、型（データ型）の見出しがある行を含めて貼ってください。読める見出しの言い方は、下の説明にあります。',
    };
  }
  const col = header.columns;
  const cell = (row: PastedRow, field: Field) => {
    const c = col[field];
    return c === undefined ? '' : (row.cells[c] ?? '').trim();
  };

  notes.push(`${FORMAT_LABELS[table.format]}として読みました。`);
  notes.push(
    `見出しを次のように読みました。${(Object.entries(col) as [Field, number][])
      .map(([field, c]) => `「${(table.rows[header.index]?.cells[c] ?? '').trim()}」は${/^[A-Za-z]/.test(FIELD_LABELS[field]) ? ' ' : ''}${FIELD_LABELS[field]}`)
      .join('、')}。`,
  );
  if (header.unknown.length > 0) notes.push(`見分けられなかった列は読んでいません: ${header.unknown.map((h) => `「${h}」`).join('、')}。`);
  if (header.index > 0) notes.push(`見出しより上の ${header.index} 行は読み飛ばしました。`);
  if (col.physical === undefined) warnings.push('物理名の列が無いので、論理名を列の名前にしました。');
  const nullField = (['notNull', 'nullable', 'nullFlag'] as const).find((f) => col[f] !== undefined);
  if (!nullField && col.pk === undefined) notes.push('NOT NULL と主キーの列が無いので、どの列も NULL を許す形にしました。');

  const columns: Column[] = [];
  const conversions = new Map<string, number>();
  const unreadable: string[] = [];
  const missingName: number[] = [];

  for (const row of table.rows.slice(header.index + 1)) {
    const physical = cell(row, 'physical');
    const logical = cell(row, 'logical');
    const typeCell = cell(row, 'type');
    const name = physical || (col.physical === undefined ? logical : '');
    if (name === '') {
      if (typeCell !== '' || logical !== '') missingName.push(row.line);
      continue;
    }
    const size = readSize(cell(row, 'length'), cell(row, 'scale'));
    if (size === null) unreadable.push(`${row.line} 行目の桁「${cell(row, 'length')}${col.scale !== undefined ? ` ${cell(row, 'scale')}` : ''}」`);
    let type: TypeResult;
    if (typeCell === '') {
      warnings.push(`${row.line} 行目の ${name} に型がありません。型の所に「型未定」と出したので、直してください。`);
      type = { text: '型未定' };
    } else {
      type = convertType(typeCell, size ?? {}, dialect);
      if (type.warning) warnings.push(`${row.line} 行目の ${name}: ${type.warning}`);
      if (type.convertedFrom) {
        const key = `${type.convertedFrom} → ${type.convertedTo ?? type.text}`;
        conversions.set(key, (conversions.get(key) ?? 0) + 1);
      }
    }
    const pk = col.pk === undefined ? null : readPk(cell(row, 'pk'));
    if (pk === undefined) unreadable.push(`${row.line} 行目の主キー「${cell(row, 'pk')}」`);
    let notNull = false;
    if (nullField) {
      const value = readNotNull(nullField, cell(row, nullField));
      if (value === null) unreadable.push(`${row.line} 行目の NULL の印「${cell(row, nullField)}」`);
      notNull = value ?? false;
    }
    const pkOrder = pk ?? null;
    let defaultSql: string | undefined;
    const rawDefault = cell(row, 'default');
    if (rawDefault !== '' && rawDefault !== '-') {
      const d = renderDefault(rawDefault, type.family, type.text, dialect);
      defaultSql = d.sql;
      if (d.warning) warnings.push(`${row.line} 行目の ${name}: ${d.warning}`);
    }
    columns.push({ name, logical, remarks: cell(row, 'remarks'), type: type.text, notNull: notNull || pkOrder !== null, pkOrder, defaultSql, line: row.line });
  }

  if (missingName.length > 0) warnings.push(`${listNumbers(missingName)} 行目は、物理名が空なので飛ばしました。`);
  if (unreadable.length > 0) warnings.push(`読めない値は印なし・桁なしとして扱いました: ${unreadable.slice(0, 10).join('、')}${unreadable.length > 10 ? ` ほか ${unreadable.length - 10} 件` : ''}。`);
  if (columns.length === 0) {
    return { ok: false, message: '見出しの下に列の行がありません。見出しの行と、その下の列の行をまとめて貼ってください。' };
  }

  const seen = new Map<string, number>();
  for (const c of columns) {
    const key = c.name.toLowerCase();
    if (seen.has(key)) warnings.push(`${c.line} 行目の ${c.name} は、${seen.get(key)} 行目と同じ名前です。`);
    else seen.set(key, c.line);
  }

  // ---- テーブルの名前 ----
  let tableName = optString(options, 'tableName').trim();
  if (tableName === '') {
    tableName = 'table_name';
    warnings.push('テーブルの物理名が空なので、table_name としました。設定の「テーブルの物理名」に入れてください。');
  }
  const tableParts = splitQualified(tableName);
  const tableBase = tableParts.at(-1) ?? tableName;
  const tableLogical = optString(options, 'tableLogical').trim();
  const qTable = quoteQualified(tableName, dialect, quote);
  const q = (name: string) => quoteIdent(name, dialect, quote);

  // ---- CREATE TABLE ----
  const nameWidth = Math.max(...columns.map((c) => width(q(c.name))));
  const typeWidth = Math.max(...columns.map((c) => width(c.type)));
  const pkColumns = columns.filter((c) => c.pkOrder !== null).sort((a, b) => (a.pkOrder ?? 0) - (b.pkOrder ?? 0));
  const lines = columns.map((c) => {
    // DEFAULT は NOT NULL の前に置く（Oracle はこの順でないと通らない）。
    const parts = [pad(q(c.name), nameWidth), pad(c.type, typeWidth)];
    if (c.defaultSql !== undefined) parts.push(`DEFAULT ${c.defaultSql}`);
    if (c.notNull) parts.push('NOT NULL');
    const comment = commentText(c, commentMode);
    if (dialect === 'mysql' && comment !== '') parts.push(`COMMENT ${stringLiteral(comment, dialect)}`);
    return `  ${parts.join(' ').trimEnd()}`;
  });
  if (pkColumns.length > 0) {
    const pkName = `${/^[A-Z0-9_]+$/.test(tableBase) && /[A-Z]/.test(tableBase) ? 'PK_' : 'pk_'}${tableBase}`;
    lines.push(`  CONSTRAINT ${q(pkName)} PRIMARY KEY (${pkColumns.map((c) => q(c.name)).join(', ')})`);
  } else {
    notes.push('主キーの印のある列がないので、PRIMARY KEY は付けていません。');
  }
  const tableComment = commentMode === 'none' ? '' : tableLogical.replace(/\r\n|\r|\n/g, ' ');
  const tail = dialect === 'mysql' && tableComment !== '' ? `) COMMENT = ${stringLiteral(tableComment, dialect)};` : ');';
  const statements = [`CREATE TABLE ${qTable} (\n${lines.join(',\n')}\n${tail}`];

  // ---- COMMENT ----
  const commented = columns.filter((c) => commentText(c, commentMode) !== '');
  if (dialect === 'postgresql' || dialect === 'oracle') {
    const comments: string[] = [];
    if (tableComment !== '') comments.push(`COMMENT ON TABLE ${qTable} IS ${stringLiteral(tableComment, 'postgresql')};`);
    for (const c of commented) comments.push(`COMMENT ON COLUMN ${qTable}.${q(c.name)} IS ${stringLiteral(commentText(c, commentMode), 'postgresql')};`);
    if (comments.length > 0) statements.push(comments.join('\n'));
  } else if (dialect === 'sqlserver' && (tableComment !== '' || commented.length > 0)) {
    const schema = tableParts.length > 1 ? (tableParts.at(-2) ?? 'dbo') : 'dbo';
    if (tableParts.length < 2) notes.push('説明（MS_Description）は、スキーマ dbo の表に付けます。ほかのスキーマなら「sales.m_customer」の形で入れてください。');
    const s = (v: string) => stringLiteral(v, 'sqlserver').replace(/^'/, "N'");
    const level = `@level0type = N'SCHEMA', @level0name = ${s(schema)}, @level1type = N'TABLE', @level1name = ${s(tableBase)}`;
    const exec: string[] = [];
    if (tableComment !== '') exec.push(`EXEC sys.sp_addextendedproperty @name = N'MS_Description', @value = ${s(tableComment)}, ${level};`);
    for (const c of commented) {
      exec.push(`EXEC sys.sp_addextendedproperty @name = N'MS_Description', @value = ${s(commentText(c, commentMode))}, ${level}, @level2type = N'COLUMN', @level2name = ${s(c.name)};`);
    }
    statements.push(exec.join('\n'));
  }

  // ---- 説明 ----
  notes.push(`${dialectLabel(dialect)} の CREATE TABLE にしました。列 ${columns.length} 個${pkColumns.length > 0 ? `、主キー ${pkColumns.map((c) => c.name).join(', ')}` : ''}。`);
  if (conversions.size > 0) {
    notes.push(`型を ${dialectLabel(dialect)} の書き方に直しました: ${[...conversions].map(([k, n]) => `${k}（${n} 列）`).join('、')}。`);
  }
  if (dialect === 'oracle' && columns.some((c) => /^N?VARCHAR2|^N?CHAR/.test(c.type) && !/ CHAR\)$/.test(c.type))) {
    notes.push('Oracle の VARCHAR2 と CHAR の桁は、普通はバイト数です（NLS_LENGTH_SEMANTICS が BYTE のとき）。日本語を文字数で数えるなら、桁を「20 CHAR」の形で書いてください。');
  }
  const quoted = [tableName, ...columns.map((c) => c.name)].flatMap(splitQualified).filter(needsQuote);
  if (quote === 'auto' && quoted.length > 0) {
    notes.push(`予約語や日本語の名前は囲みました: ${quoted.slice(0, 10).join('、')}${quoted.length > 10 ? ' ほか' : ''}。${dialect === 'oracle' || dialect === 'postgresql' ? '囲んだ名前は、使うときも同じ大文字・小文字で囲んで書きます。' : ''}`);
  }
  if (commentMode !== 'none' && commented.length > 0 && dialect === 'sqlserver') {
    notes.push('SQL Server には COMMENT が無いので、論理名は説明の拡張プロパティ（MS_Description）として付けました。');
  }
  return { ok: true, output: statements.join('\n\n'), warnings, notes };
}

const PLACEHOLDER = [
  'No\t論理名\t物理名\tデータ型\t桁数\tNOT NULL\tPK\tデフォルト\t備考',
  '1\t顧客ID\tcustomer_id\tVARCHAR\t10\t○\t1\t\t',
  '2\t顧客名\tcustomer_name\tVARCHAR\t100\t○\t\t\t法人は会社名',
  '3\t与信限度額\tcredit_limit\tNUMBER\t12,2\t\t\t0\t',
  '4\t登録日時\tcreated_at\tTIMESTAMP\t\t○\t\tCURRENT_TIMESTAMP\t',
].join('\n');

export const tool: TextTool = {
  slug: 'table-to-ddl',
  name: 'テーブル定義から DDL を作る',
  summary:
    'Excel のテーブル定義書から列の表をコピーして貼ると、CREATE TABLE と COMMENT の文にします。見出しの名前（物理名、データ型、桁数、必須、主キーなど）で列を見分け、型を PostgreSQL・MySQL・Oracle・SQL Server の書き方に直します。',
  category: 'design',
  input: { label: 'テーブル定義の表（見出しの行を含めて、Excel からコピーして貼る）', placeholder: PLACEHOLDER },
  options: [
    { kind: 'select', id: 'dialect', label: 'データベース', choices: DIALECT_CHOICES, default: 'postgresql' },
    { kind: 'text', id: 'tableName', label: 'テーブルの物理名', default: '', placeholder: 'm_customer', note: 'スキーマを付けるときは「sales.m_customer」の形で入れます。' },
    { kind: 'text', id: 'tableLogical', label: 'テーブルの論理名', default: '', placeholder: '顧客マスタ', note: 'テーブルの COMMENT になります。' },
    {
      kind: 'select',
      id: 'comment',
      label: 'COMMENT に入れるもの',
      choices: [
        { value: 'logical', label: '論理名' },
        { value: 'logical-remarks', label: '論理名と備考' },
        { value: 'none', label: '付けない' },
      ],
      default: 'logical',
    },
    { kind: 'select', id: 'quote', label: '名前を引用符で囲む', choices: QUOTE_CHOICES, default: 'auto' },
  ],
  output: { label: 'CREATE TABLE の文', fileName: 'create_table.sql' },
  run,
  entries: [
    {
      slug: 'postgresql',
      title: 'テーブル定義書から CREATE TABLE を作る（PostgreSQL）',
      summary: 'Excel のテーブル定義書の表を貼ると、PostgreSQL の CREATE TABLE と COMMENT ON の文にします。VARCHAR2 や NUMBER は VARCHAR と NUMERIC に直します。',
      preset: { dialect: 'postgresql' },
    },
    {
      slug: 'mysql',
      title: 'テーブル定義書から CREATE TABLE を作る（MySQL）',
      summary: 'Excel のテーブル定義書の表を貼ると、MySQL の CREATE TABLE にします。論理名は列ごとの COMMENT に入れます。',
      preset: { dialect: 'mysql' },
    },
    {
      slug: 'oracle',
      title: 'テーブル定義書から CREATE TABLE を作る（Oracle）',
      summary: 'Excel のテーブル定義書の表を貼ると、Oracle の CREATE TABLE と COMMENT ON の文にします。VARCHAR は VARCHAR2 に、INTEGER は NUMBER(10) に直します。',
      preset: { dialect: 'oracle' },
    },
    {
      slug: 'sqlserver',
      title: 'テーブル定義書から CREATE TABLE を作る（SQL Server）',
      summary: 'Excel のテーブル定義書の表を貼ると、SQL Server の CREATE TABLE にします。論理名は MS_Description の拡張プロパティとして付けます。',
      preset: { dialect: 'sqlserver' },
    },
  ],
};
