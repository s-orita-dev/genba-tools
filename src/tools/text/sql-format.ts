import {
  formatDialect,
  mysql,
  plsql,
  postgresql,
  sql as standardSql,
  transactsql,
  type DialectOptions,
  type FormatOptionsWithDialect,
  type ParamTypes,
} from 'sql-formatter';
import { optBoolean, optString, type OptionValues, type TextResult, type TextTool } from '../types';

// SQL の文法は方言ごとに広く、自分で読むと壊しやすいので、整形は sql-formatter に任せる。
// 全方言を読み込む format ではなく、使う 5 方言だけを import して formatDialect に渡す（ページの JS を小さくするため）。
// このファイルで書くのは、ライブラリの前後の処理だけ。
//   - MyBatis のログから SQL とパラメータを取り出し、? に値を入れる
//   - 1 行に詰める（ライブラリに無い）
//   - 大きな入力を文の切れ目で分けて渡す（ライブラリの処理時間が入力の長さより速く伸びるため）
//   - ライブラリの英語のエラーを、行と列を残して日本語にする
// どれも文字列とコメントの中に手を出さないよう、簡単な字句の分け方（tokenize）を通して行う。

type Dialect = 'sql' | 'postgresql' | 'mysql' | 'plsql' | 'transactsql';

// MyBatis の #{id}・${table}。どの方言でも 1 つの値として扱い、中身を崩さない。
const MYBATIS: NonNullable<ParamTypes['custom']> = [{ regex: String.raw`[#$]\{[^{}]*\}` }];

// 方言ごとの値の置き場所（プレースホルダー）。JDBC の ? と名前付きの :name は、どの方言でも読む。
const DIALECTS: Readonly<Record<Dialect, { label: string; dialect: DialectOptions; paramTypes: ParamTypes }>> = {
  sql: { label: '標準 SQL', dialect: standardSql, paramTypes: { positional: true, named: [':'], custom: MYBATIS } },
  postgresql: { label: 'PostgreSQL', dialect: postgresql, paramTypes: { positional: true, numbered: ['$'], named: [':'], custom: MYBATIS } },
  mysql: { label: 'MySQL', dialect: mysql, paramTypes: { positional: true, named: [':'], custom: MYBATIS } },
  plsql: { label: 'Oracle（PL/SQL）', dialect: plsql, paramTypes: { positional: true, numbered: [':'], named: [':'], custom: MYBATIS } },
  transactsql: { label: 'SQL Server（T-SQL）', dialect: transactsql, paramTypes:{ positional: true, named: ['@', ':'], quoted: ['@'], custom: MYBATIS } },
};

const isDialect = (value: string): value is Dialect => value in DIALECTS;

// これより大きい入力は受け付けない。1 MB で 2 秒ほど掛かり、それ以上は画面が止まって見えるため。
const MAX_CHARS = 1_000_000;
// これより大きい入力は、文の切れ目（;）で分けてライブラリに渡す。
const CHUNK_CHARS = 50_000;
const MAX_WARNINGS = 20;

// ---- 字句 ----

type Token = { kind: 'string' | 'lineComment' | 'blockComment' | 'space' | 'code'; text: string };

/**
 * 文字列・引用した名前・コメント・空白と、それ以外に分ける。それ以外（code）は 1 文字ずつ。
 * 文法は読まない。? の置き換え、1 行に詰める、文の切れ目を探す、の 3 つで、文字列とコメントの中を避けるために使う。
 */
function tokenize(text: string, dialect: Dialect): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  const push = (kind: Token['kind'], end: number) => {
    tokens.push({ kind, text: text.slice(i, end) });
    i = end;
  };
  // close で閉じる。close を 2 つ重ねたものは中身。backslash が真なら \ の次の文字も中身。
  const quoted = (start: number, close: string, backslash: boolean): number => {
    let j = start;
    while (j < text.length) {
      const c = text[j];
      if (backslash && c === '\\') {
        j += 2;
        continue;
      }
      if (c === close) {
        if (text[j + 1] === close) {
          j += 2;
          continue;
        }
        return j + 1;
      }
      j++;
    }
    return text.length;
  };

  while (i < text.length) {
    const c = text[i] ?? '';
    const next = text[i + 1];
    if (/\s/.test(c)) {
      let j = i + 1;
      while (j < text.length && /\s/.test(text[j] ?? '')) j++;
      push('space', j);
    } else if ((c === '-' && next === '-') || (dialect === 'mysql' && c === '#' && next !== '{')) {
      const end = text.indexOf('\n', i);
      push('lineComment', end === -1 ? text.length : end);
    } else if (c === '/' && next === '*') {
      const end = text.indexOf('*/', i + 2);
      push('blockComment', end === -1 ? text.length : end + 2);
    } else if (dialect === 'plsql' && (c === 'q' || c === 'Q') && next === "'" && text[i + 2] !== undefined) {
      // Oracle の q'[...]'。かっこは対になる閉じかっこで閉じる。
      const open = text[i + 2] ?? '';
      const close = ({ '[': ']', '(': ')', '{': '}', '<': '>' } as Record<string, string>)[open] ?? open;
      const end = text.indexOf(`${close}'`, i + 3);
      push('string', end === -1 ? text.length : end + 2);
    } else if (dialect === 'postgresql' && c === '$' && /^\$(?:[A-Za-z_]\w*)?\$/.test(text.slice(i, i + 64))) {
      // PostgreSQL の $$...$$ と $tag$...$tag$。
      const tag = /^\$(?:[A-Za-z_]\w*)?\$/.exec(text.slice(i, i + 64))?.[0] ?? '$$';
      const end = text.indexOf(tag, i + tag.length);
      push('string', end === -1 ? text.length : end + tag.length);
    } else if (c === "'") {
      const escapes = dialect === 'mysql' || (dialect === 'postgresql' && /[eE]/.test(text[i - 1] ?? ''));
      push('string', quoted(i + 1, "'", escapes));
    } else if (c === '"') {
      push('string', quoted(i + 1, '"', dialect === 'mysql'));
    } else if (c === '`') {
      push('string', quoted(i + 1, '`', false));
    } else if (c === '[' && dialect === 'transactsql') {
      push('string', quoted(i + 1, ']', false));
    } else {
      push('code', i + 1);
    }
  }
  return tokens;
}

/** 文の切れ目（文字列とコメントの外の ;）で、おおよそ size 文字ずつに分ける。 */
function splitIntoChunks(text: string, dialect: Dialect, size: number): string[] {
  const chunks: string[] = [];
  let current = '';
  for (const token of tokenize(text, dialect)) {
    current += token.text;
    if (token.kind === 'code' && token.text === ';' && current.length >= size) {
      chunks.push(current);
      current = '';
    }
  }
  if (current.trim() !== '') chunks.push(current);
  return chunks;
}

// 整形した SQL を 1 行に詰める。行コメントはブロックコメントにする。文字列とコメントの中は変えない。
function toOneLine(sql: string, dialect: Dialect): string {
  const tokens = tokenize(sql, dialect);
  const parts: string[] = [];
  tokens.forEach((token, index) => {
    if (token.kind === 'space') {
      const before = parts.at(-1) ?? '';
      const after = tokens[index + 1]?.text ?? '';
      // 「( SELECT」「1 )」「a ,」のような空白は詰める。
      if (before === '' || before.endsWith('(') || /^[),;]/.test(after) || after === '') return;
      parts.push(' ');
    } else if (token.kind === 'lineComment') {
      const body = token.text.replace(/^(--|#)\s?/, '').trimEnd();
      // 中に */ があると /* */ で囲めないので、行コメントのまま改行を残す。
      parts.push(body.includes('*/') ? `${token.text}\n` : `/* ${body} */`);
    } else {
      parts.push(token.text);
    }
  });
  return parts.join('').trim();
}

// ---- MyBatis のログ ----

interface LoggedStatement {
  sql: string;
  /** ログの何行目の Preparing か。 */
  line: number;
  /** Parameters の行が無ければ null。 */
  params: Param[] | null;
}

/** 型の印の無い null は value も type も null。 */
type Param = { value: string; type: string } | { value: null; type: null };

/**
 * MyBatis のログ（==>  Preparing: と ==> Parameters:）から SQL とパラメータを取り出す。
 * ログの行の前置き（日時やロガーの名前）は問わない。Preparing の行が無ければ null。
 */
function extractMyBatisLog(text: string): LoggedStatement[] | null {
  const statements: LoggedStatement[] = [];
  text.split('\n').forEach((raw, index) => {
    const line = raw.replace(/\r$/, '');
    const preparing = /\bPreparing:\s?(.*)$/.exec(line);
    if (preparing) {
      statements.push({ sql: (preparing[1] ?? '').trim(), line: index + 1, params: null });
      return;
    }
    const parameters = /\bParameters:\s?(.*)$/.exec(line);
    const last = statements.at(-1);
    if (parameters && last && last.params === null) last.params = parseParameters((parameters[1] ?? '').trimEnd());
  });
  return statements.length > 0 ? statements : null;
}

/**
 * 「1(Integer), 山田(String), null」を読む。値の後ろの (型) と、それに続く「, 」で区切る。
 * 値そのものに「(String), 」が入っていると区切りを見誤るが、ログからはそれ以上は分からない。
 */
function parseParameters(text: string): Param[] {
  const params: Param[] = [];
  if (text === '') return params;
  const typed = /\(([A-Za-z_][\w.$]*)\)(?=, |$)/g;
  let pos = 0;
  while (pos <= text.length) {
    if (/^null(?=, |$)/.test(text.slice(pos, pos + 6))) {
      params.push({ value: null, type: null });
      pos += 4;
    } else {
      typed.lastIndex = pos;
      const match = typed.exec(text);
      if (!match) {
        // 型の印が無い値。残り全部を 1 つの値とみなす。
        params.push({ value: text.slice(pos), type: '' });
        break;
      }
      params.push({ value: text.slice(pos, match.index), type: match[1] ?? '' });
      pos = match.index + match[0].length;
    }
    if (pos >= text.length) break;
    pos += 2; // ", "
  }
  return params;
}

// 型の印ごとの書き方。数と真偽値は引用符を付けず、それ以外は文字列として引用する。
const UNQUOTED_TYPES = new Set(['Integer', 'Long', 'Short', 'Byte', 'BigDecimal', 'BigInteger', 'Double', 'Float', 'Boolean']);
const QUOTED_TYPES = new Set([
  'String',
  'Character',
  'Timestamp',
  'Date',
  'Time',
  'LocalDate',
  'LocalDateTime',
  'LocalTime',
  'OffsetDateTime',
  'ZonedDateTime',
  'Instant',
  'UUID',
]);

function literalOf(param: Param, unknownTypes: Set<string>): string {
  if (param.value === null) return 'NULL';
  const type = param.type.replace(/^.*\./, ''); // java.lang.String のような完全な名前も読む
  if (UNQUOTED_TYPES.has(type) && param.value !== '') return param.value;
  if (!QUOTED_TYPES.has(type)) unknownTypes.add(param.type === '' ? '（型の印なし）' : param.type);
  return `'${param.value.replaceAll("'", "''")}'`;
}

/** 文字列とコメントの外の ? に、順に値を入れる。入れた数と、SQL の ? の数を返す。 */
function bindParams(sql: string, params: readonly Param[], dialect: Dialect, unknownTypes: Set<string>): { sql: string; markers: number } {
  let markers = 0;
  const parts = tokenize(sql, dialect).map((token) => {
    if (token.kind !== 'code' || token.text !== '?') return token.text;
    const param = params[markers++];
    return param === undefined ? '?' : literalOf(param, unknownTypes);
  });
  return { sql: parts.join(''), markers };
}

// ---- 整形とエラー ----

class SqlParseError {
  constructor(
    readonly line: number | null,
    readonly column: number | null,
    readonly near: string | null,
    readonly kind: 'unexpectedEnd' | 'token' | 'lexer' | 'other',
  ) {}
}

/**
 * ライブラリの英語のエラーから、行・列・その所の字句を取り出す。文はそのまま出さない。
 * 例: Parse error at token: «EOF» at line 1 column 21 / Parse error: Unexpected "'abc" at line 1 column 27.
 */
function toParseError(error: unknown): SqlParseError {
  const message = error instanceof Error ? error.message : String(error);
  const position = /at line (\d+) column (\d+)/.exec(message);
  const line = position ? Number(position[1]) : null;
  const column = position ? Number(position[2]) : null;
  const atToken = /^Parse error at token: (.*?) at line/.exec(message);
  if (atToken) {
    const near = atToken[1] ?? '';
    return new SqlParseError(line, column, near === '«EOF»' ? null : near, near === '«EOF»' ? 'unexpectedEnd' : 'token');
  }
  const unexpected = /^Parse error: Unexpected "(.*?)" at line/s.exec(message);
  if (unexpected) return new SqlParseError(line, column, unexpected[1] ?? null, 'lexer');
  return new SqlParseError(line, column, null, 'other');
}

function describeError(error: SqlParseError, where: string, dialect: Dialect, lineOffset: number): string {
  const position =
    error.line === null ? where : `${where}${error.line + lineOffset} 行 ${error.column ?? '?'} 列目${error.near ? `（「${error.near.slice(0, 30)}」の所）` : ''}`;
  const reason = {
    unexpectedEnd: 'SQL が途中で終わっています。かっこの閉じ忘れや、書きかけの句が無いか確かめてください。',
    token: `この位置の書き方を、${DIALECTS[dialect].label}の SQL として読めませんでした。方言を選び直すと読めることがあります。`,
    lexer: `引用符やコメントが閉じていないか、${DIALECTS[dialect].label}に無い書き方の可能性があります。方言を選び直すと読めることがあります。`,
    other: '方言を選び直すか、SQL を短く分けて試してください。',
  }[error.kind];
  return `${position}で SQL として読めなくなったため、その部分は整形せずに元のまま出しました。${reason}`;
}

const KEYWORD_CASES = ['upper', 'lower', 'preserve'] as const;
type KeywordCase = (typeof KEYWORD_CASES)[number];

function formatOptions(dialect: Dialect, keywordCase: KeywordCase, indent: string): FormatOptionsWithDialect {
  return {
    dialect: DIALECTS[dialect].dialect,
    keywordCase,
    // COUNT や VARCHAR も、キーワードと同じ書き方にそろえる。利用者が作った関数の名前は変えない。
    functionCase: keywordCase,
    dataTypeCase: keywordCase,
    tabWidth: indent === '4' ? 4 : 2,
    useTabs: indent === 'tab',
    paramTypes: DIALECTS[dialect].paramTypes,
  };
}

const INDENTS = ['2', '4', 'tab'] as const;

function run(input: string, options: OptionValues): TextResult {
  const dialectValue = optString(options, 'dialect');
  const dialect: Dialect = isDialect(dialectValue) ? dialectValue : 'sql';
  const caseValue = optString(options, 'keywordCase');
  const keywordCase: KeywordCase = (KEYWORD_CASES as readonly string[]).includes(caseValue) ? (caseValue as KeywordCase) : 'upper';
  const indentValue = optString(options, 'indent');
  const indent = (INDENTS as readonly string[]).includes(indentValue) ? indentValue : '2';
  const oneLine = optString(options, 'mode') === 'minify';
  const bind = optBoolean(options, 'bindParams');

  const text = input.replace(/^﻿/, '');
  if (text.trim() === '') return { ok: true, output: '' };
  if (text.length > MAX_CHARS) {
    return {
      ok: false,
      message: `SQL が大きすぎます（${text.length.toLocaleString()} 文字）。整形できるのは ${MAX_CHARS.toLocaleString()} 文字までです。ファイルを分けて貼ってください。`,
    };
  }

  const warnings: string[] = [];
  const notes: string[] = [];
  const fmt = formatOptions(dialect, keywordCase, indent);

  /** 1 つの塊を整形する。読めなければ元のまま返し、warnings に場所を足す。 */
  const formatUnit = (sql: string, where: string, lineOffset: number): string => {
    let formatted: string;
    try {
      formatted = formatDialect(sql, fmt);
    } catch (error) {
      if (warnings.length < MAX_WARNINGS) warnings.push(describeError(toParseError(error), where, dialect, lineOffset));
      return sql.trim();
    }
    return oneLine ? toOneLine(formatted, dialect) : formatted;
  };

  let output: string;
  const logged = extractMyBatisLog(text);
  if (logged) {
    const unknownTypes = new Set<string>();
    const unbound: number[] = [];
    const results = logged.map((statement, index) => {
      let sql = statement.sql;
      if (bind && statement.params !== null) {
        const bound = bindParams(sql, statement.params, dialect, unknownTypes);
        sql = bound.sql;
        if (bound.markers !== statement.params.length && warnings.length < MAX_WARNINGS) {
          warnings.push(
            `ログの ${statement.line} 行目の SQL: ? が ${bound.markers} 個に対して、パラメータが ${statement.params.length} 個です。${
              bound.markers > statement.params.length ? '足りない所は ? のまま残しました。' : '余ったパラメータは使っていません。'
            }値の中に「, 」と型の印が入っていると、区切りを見誤ることがあります。`,
          );
        }
      } else if (bind && /\?/.test(sql)) {
        unbound.push(statement.line);
      }
      return formatUnit(sql, `${index + 1} 個目の SQL（ログの ${statement.line} 行目）の `, 0);
    });
    output = results.join(oneLine ? '\n' : '\n\n');
    notes.push(`MyBatis のログから SQL を ${logged.length} 個取り出しました。ログのほかの行は出していません。`);
    if (bind) {
      notes.push(
        '? に値を入れた SQL は、読むための形です。引用符はログの型の印（(String) など）で決めているので、日付の書き方などが実際と違うことがあります。そのまま実行しないでください。',
      );
    }
    if (unbound.length > 0) {
      const lines = `${unbound.slice(0, 5).join('・')} 行目${unbound.length > 5 ? 'など' : ''}`;
      notes.push(`ログの ${lines}の SQL は、Parameters の行が見つからなかったので、? のまま出しました。`);
    }
    if (unknownTypes.size > 0) notes.push(`型の印 ${[...unknownTypes].join('、')} の値は、文字列として引用しました。`);
  } else {
    const chunks = text.length > CHUNK_CHARS ? splitIntoChunks(text, dialect, CHUNK_CHARS) : [text];
    let lineOffset = 0;
    output = chunks
      .map((chunk) => {
        const result = formatUnit(chunk, '', lineOffset);
        lineOffset += chunk.split('\n').length - 1;
        return result;
      })
      .join(oneLine ? '\n' : '\n\n');
    if (chunks.length > 1) notes.push(`大きな SQL なので、文の切れ目（;）で ${chunks.length} 個に分けて整形しました。`);
  }

  if (dialect === 'plsql' && /\bbegin\b/i.test(text)) {
    notes.push('BEGIN〜END のブロック（ストアドプロシージャなど）は、字下げがそろわないことがあります。');
  }
  if (warnings.length >= MAX_WARNINGS) warnings.push(`読めなかった所が多いため、最初の ${MAX_WARNINGS} か所だけを知らせています。`);
  return { ok: true, output, warnings, notes };
}

export const tool: TextTool = {
  slug: 'sql-format',
  name: 'SQL の整形',
  summary:
    '1 行に詰まった SQL を字下げして読みやすくする、キーワードを大文字にそろえる、1 行に詰めます。MyBatis のログを貼ると、? にパラメータの値を入れた SQL にします。本番の SQL を外の整形サイトに貼らずに済みます。',
  category: 'dev',
  input: {
    label: 'SQL（MyBatis のログも可）',
    placeholder: "select e.社員番号, e.氏名 from 社員 e where e.部署コード = #{deptCode} and e.入社日 >= ? -- 在籍者のみ\norder by e.社員番号",
  },
  options: [
    {
      kind: 'select',
      id: 'dialect',
      label: '方言',
      choices: Object.entries(DIALECTS).map(([value, { label }]) => ({ value, label })),
      default: 'sql',
      note: '読めないときは、方言を選び直してください。',
    },
    {
      kind: 'select',
      id: 'keywordCase',
      label: 'キーワード',
      choices: [
        { value: 'upper', label: '大文字にする' },
        { value: 'lower', label: '小文字にする' },
        { value: 'preserve', label: 'そのまま' },
      ],
      default: 'upper',
    },
    {
      kind: 'select',
      id: 'mode',
      label: '出し方',
      choices: [
        { value: 'pretty', label: '字下げして整形する' },
        { value: 'minify', label: '1 行に詰める' },
      ],
      default: 'pretty',
    },
    {
      kind: 'select',
      id: 'indent',
      label: '字下げ',
      choices: [
        { value: '2', label: '空白 2 つ' },
        { value: '4', label: '空白 4 つ' },
        { value: 'tab', label: 'タブ' },
      ],
      default: '2',
      showWhen: { id: 'mode', equals: 'pretty' },
    },
    {
      kind: 'checkbox',
      id: 'bindParams',
      label: 'MyBatis のログでは、? にパラメータの値を入れる',
      default: true,
      note: 'ログの「Preparing:」と「Parameters:」の行を見つけたときに使います。',
    },
  ],
  output: { label: '整形した SQL', fileName: 'formatted.sql' },
  run,
  entries: [
    {
      slug: 'mybatis-log',
      title: 'MyBatis のログの SQL にパラメータを入れて読む',
      summary:
        'ログの「==>  Preparing:」と「==> Parameters:」の行を貼ると、? に値を入れて整形します。前後のログの行が混ざっていてもかまいません。',
      preset: { bindParams: true, mode: 'pretty', keywordCase: 'upper' },
    },
    {
      slug: 'oracle',
      title: 'Oracle の SQL を整形する（PL/SQL、:name のバインド変数）',
      summary: 'Oracle の書き方（q\'[...]\' の文字列、:1 や :name のバインド変数）を崩さずに整形します。',
      preset: { dialect: 'plsql', mode: 'pretty' },
    },
    {
      slug: 'sql-server',
      title: 'SQL Server の SQL を整形する（T-SQL、[列名] と @変数）',
      summary: '[ ] で囲んだ名前や @変数、TOP を、SQL Server の書き方のまま整形します。',
      preset: { dialect: 'transactsql', mode: 'pretty' },
    },
    {
      slug: 'one-line',
      title: 'SQL を 1 行にまとめる（Java の文字列やログの検索に）',
      summary: '改行と字下げを取り除いて 1 行にします。行コメントは /* */ に直すので、後ろの句が消えません。',
      preset: { mode: 'minify' },
    },
  ],
};
