import { optBoolean, optString, type OptionValues, type TextResult, type TextTool } from '../types';

// CREATE TABLE（複数）を読み、Mermaid の erDiagram の文にする。図そのものは描かない（描画のライブラリを入れないため）。
// SQL は方言ごとに書き方が違うので、表・列・キー・コメントに要る所だけを、字句に分けてから拾う。

// ---- 字句 ----

interface Token {
  kind: 'word' | 'ident' | 'string' | 'punct';
  /** word は書かれたとおり、ident と string は引用符を外した中身。 */
  text: string;
}

function tokenize(sql: string): Token[] {
  const tokens: Token[] = [];
  const n = sql.length;
  let i = 0;
  const readQuoted = (close: string): string => {
    let value = '';
    i++;
    while (i < n) {
      const c = sql[i]!;
      if (c === close) {
        if (sql[i + 1] === close) {
          value += close;
          i += 2;
          continue;
        }
        i++;
        return value;
      }
      // MySQL の文字列の中の \' は、引用符そのもの。
      if (close === "'" && c === '\\' && i + 1 < n) {
        value += sql[i + 1];
        i += 2;
        continue;
      }
      value += c;
      i++;
    }
    return value;
  };
  while (i < n) {
    const c = sql[i]!;
    if (/\s/.test(c)) {
      i++;
    } else if (c === '-' && sql[i + 1] === '-') {
      while (i < n && sql[i] !== '\n') i++;
    } else if (c === '/' && sql[i + 1] === '*') {
      const end = sql.indexOf('*/', i + 2);
      i = end < 0 ? n : end + 2;
    } else if (c === "'") {
      tokens.push({ kind: 'string', text: readQuoted("'") });
    } else if (/[NnEe]/.test(c) && sql[i + 1] === "'" && !/[\w$#]/.test(sql[i - 1] ?? '')) {
      i++;
      tokens.push({ kind: 'string', text: readQuoted("'") });
    } else if (c === '"' || c === '`') {
      tokens.push({ kind: 'ident', text: readQuoted(c) });
    } else if (c === '[') {
      tokens.push({ kind: 'ident', text: readQuoted(']') });
    } else if (/[\p{L}\p{N}_$#@]/u.test(c)) {
      let end = i;
      while (end < n && /[\p{L}\p{N}_$#@]/u.test(sql[end]!)) end++;
      tokens.push({ kind: 'word', text: sql.slice(i, end) });
      i = end;
    } else {
      tokens.push({ kind: 'punct', text: c });
      i++;
    }
  }
  return tokens;
}

/** 文に分ける。; のほか、SQL Server の GO と Oracle の / だけの行も区切りにする。 */
function splitStatements(sql: string): Token[][] {
  const text = sql.replace(/^[ \t]*(GO|\/)[ \t]*$/gim, ';');
  const statements: Token[][] = [];
  let current: Token[] = [];
  for (const token of tokenize(text)) {
    if (token.kind === 'punct' && token.text === ';') {
      if (current.length > 0) statements.push(current);
      current = [];
    } else {
      current.push(token);
    }
  }
  if (current.length > 0) statements.push(current);
  return statements;
}

/** 字句の並みを読み進める道具。 */
class Cursor {
  i = 0;
  constructor(readonly tokens: readonly Token[]) {}
  peek(offset = 0): Token | undefined {
    return this.tokens[this.i + offset];
  }
  isWord(word: string, offset = 0): boolean {
    const t = this.peek(offset);
    return t?.kind === 'word' && t.text.toUpperCase() === word;
  }
  isPunct(p: string, offset = 0): boolean {
    const t = this.peek(offset);
    return t?.kind === 'punct' && t.text === p;
  }
  acceptWords(...words: string[]): boolean {
    if (!words.every((w, k) => this.isWord(w, k))) return false;
    this.i += words.length;
    return true;
  }
  done(): boolean {
    return this.i >= this.tokens.length;
  }
  /** 名前（word か引用符の名前）を 1 つ読む。 */
  name(): string | null {
    const t = this.peek();
    if (t?.kind === 'word' || t?.kind === 'ident') {
      this.i++;
      return t.text;
    }
    return null;
  }
  /** 「schema.table」の名前を読み、最後の部分を返す。 */
  qualifiedName(): string | null {
    let name = this.name();
    while (name !== null && this.isPunct('.')) {
      this.i++;
      name = this.name();
    }
    return name;
  }
  /** ( から対になる ) までの中身を返し、) の後ろへ進む。 */
  group(): Token[] {
    if (!this.isPunct('(')) return [];
    let depth = 0;
    const start = this.i + 1;
    for (; this.i < this.tokens.length; this.i++) {
      const t = this.tokens[this.i]!;
      if (t.kind === 'punct' && t.text === '(') depth++;
      if (t.kind === 'punct' && t.text === ')' && --depth === 0) {
        this.i++;
        return this.tokens.slice(start, this.i - 1);
      }
    }
    return this.tokens.slice(start);
  }
  /** (a, b) の名前の並びを読む。 */
  nameList(): string[] {
    return splitTop(this.group()).flatMap((part) => {
      const t = part[0];
      return t && (t.kind === 'word' || t.kind === 'ident') ? [t.text] : [];
    });
  }
}

/** 括弧の外のカンマで分ける。 */
function splitTop(tokens: readonly Token[]): Token[][] {
  const parts: Token[][] = [];
  let part: Token[] = [];
  let depth = 0;
  for (const t of tokens) {
    if (t.kind === 'punct' && t.text === '(') depth++;
    if (t.kind === 'punct' && t.text === ')') depth--;
    if (depth === 0 && t.kind === 'punct' && t.text === ',') {
      parts.push(part);
      part = [];
    } else {
      part.push(t);
    }
  }
  if (part.length > 0) parts.push(part);
  return parts;
}

// ---- 表のモデル ----

interface Column {
  name: string;
  type: string;
  notNull: boolean;
  unique: boolean;
  comment?: string;
}

interface ForeignKey {
  columns: string[];
  refTable: string;
  refColumns: string[];
  name?: string;
}

interface Table {
  name: string;
  comment?: string;
  columns: Column[];
  pk: string[];
  uniques: string[][];
  fks: ForeignKey[];
}

const key = (name: string) => name.toLowerCase();

class Schema {
  readonly tables = new Map<string, Table>();
  readonly warnings: string[] = [];
  readonly skipped = new Map<string, number>();

  table(name: string): Table | undefined {
    return this.tables.get(key(name));
  }

  column(table: Table, name: string): Column | undefined {
    return table.columns.find((c) => key(c.name) === key(name));
  }

  skip(label: string): void {
    this.skipped.set(label, (this.skipped.get(label) ?? 0) + 1);
  }
}

/** 列の定義の、型の後ろで型を終える語。 */
const COLUMN_STOP = new Set(['NOT', 'NULL', 'DEFAULT', 'PRIMARY', 'UNIQUE', 'REFERENCES', 'CHECK', 'CONSTRAINT', 'COMMENT', 'AUTO_INCREMENT', 'IDENTITY', 'GENERATED', 'COLLATE', 'CHARSET', 'ON', 'AS', 'ENCODE', 'SPARSE', 'ROWGUIDCOL', 'ENABLE', 'DISABLE', 'VISIBLE', 'INVISIBLE']);

const TABLE_CONSTRAINT_START = new Set(['CONSTRAINT', 'PRIMARY', 'FOREIGN', 'UNIQUE', 'KEY', 'INDEX', 'CHECK', 'FULLTEXT', 'SPATIAL', 'EXCLUDE', 'PERIOD']);

function parseColumn(tokens: readonly Token[], table: Table): Column | null {
  const c = new Cursor(tokens);
  const name = c.name();
  if (name === null) return null;
  const typeParts: string[] = [];
  while (!c.done()) {
    const t = c.peek()!;
    if (t.kind === 'word' && COLUMN_STOP.has(t.text.toUpperCase())) break;
    // MySQL の CHARACTER SET は型ではない（CHARACTER VARYING は型）。
    if (c.isWord('CHARACTER') && c.isWord('SET', 1)) break;
    if (c.isPunct('(')) {
      const inner = c.group().map((g) => g.text).join(' ').replace(/\s*,\s*/g, ',').replace(/ (CHAR|BYTE)$/i, ' $1');
      typeParts[typeParts.length - 1] = `${typeParts.at(-1) ?? ''}(${inner})`;
      continue;
    }
    typeParts.push(t.text);
    c.i++;
  }
  const column: Column = { name, type: typeParts.join(' '), notNull: false, unique: false };
  while (!c.done()) {
    if (c.acceptWords('NOT', 'NULL')) column.notNull = true;
    else if (c.acceptWords('PRIMARY', 'KEY')) {
      table.pk = [name];
      column.notNull = true;
    } else if (c.acceptWords('UNIQUE')) column.unique = true;
    else if (c.acceptWords('REFERENCES')) {
      const refTable = c.qualifiedName();
      const refColumns = c.isPunct('(') ? c.nameList() : [];
      if (refTable) table.fks.push({ columns: [name], refTable, refColumns });
    } else if (c.acceptWords('COMMENT')) {
      const t = c.peek();
      if (t?.kind === 'string') {
        column.comment = t.text;
        c.i++;
      }
    } else if (c.acceptWords('DEFAULT')) {
      // 値を 1 つ飛ばす。DEFAULT NULL の NULL を、NULL を許す印と読まないため。
      if (c.isPunct('(')) c.group();
      else c.i++;
    } else if (c.acceptWords('CHECK') || c.isPunct('(')) {
      c.group();
    } else {
      c.i++;
    }
  }
  return column;
}

function parseTableConstraint(tokens: readonly Token[], table: Table): void {
  const c = new Cursor(tokens);
  let name: string | undefined;
  if (c.acceptWords('CONSTRAINT')) name = c.name() ?? undefined;
  if (c.acceptWords('PRIMARY', 'KEY')) {
    while (!c.done() && !c.isPunct('(')) c.i++; // CLUSTERED など
    table.pk = c.nameList();
  } else if (c.acceptWords('UNIQUE')) {
    while (!c.done() && !c.isPunct('(')) c.i++; // KEY・INDEX と索引の名前
    table.uniques.push(c.nameList());
  } else if (c.acceptWords('FOREIGN', 'KEY')) {
    while (!c.done() && !c.isPunct('(')) c.i++;
    const columns = c.nameList();
    if (!c.acceptWords('REFERENCES')) return;
    const refTable = c.qualifiedName();
    const refColumns = c.isPunct('(') ? c.nameList() : [];
    if (refTable) table.fks.push({ columns, refTable, refColumns, name });
  }
}

function statementLabel(tokens: readonly Token[]): string {
  const words = tokens.slice(0, 3).filter((t) => t.kind === 'word').map((t) => t.text.toUpperCase());
  if (words[0] === 'CREATE' || words[0] === 'DROP' || words[0] === 'ALTER') return words.slice(0, 2).join(' ');
  return words[0] ?? '（読めない文）';
}

function parseCreateTable(c: Cursor, schema: Schema, statement: readonly Token[]): void {
  c.acceptWords('IF', 'NOT', 'EXISTS');
  const name = c.qualifiedName();
  if (name === null || !c.isPunct('(')) {
    schema.warnings.push(`「${statement.slice(0, 6).map((t) => t.text).join(' ')} …」は、列の並びが読めないので飛ばしました。`);
    return;
  }
  const table: Table = { name, columns: [], pk: [], uniques: [], fks: [] };
  for (const item of splitTop(c.group())) {
    const first = item[0];
    if (!first) continue;
    if (first.kind === 'word' && TABLE_CONSTRAINT_START.has(first.text.toUpperCase())) parseTableConstraint(item, table);
    else {
      const column = parseColumn(item, table);
      if (column) table.columns.push(column);
    }
  }
  // 表の後ろの、MySQL の COMMENT = '…'。
  while (!c.done()) {
    if (c.acceptWords('COMMENT')) {
      if (c.isPunct('=')) c.i++;
      const t = c.peek();
      if (t?.kind === 'string') table.comment = t.text;
    }
    c.i++;
  }
  if (schema.tables.has(key(name))) schema.warnings.push(`表 ${name} が 2 回出てきます。後のほうを使いました。`);
  schema.tables.set(key(name), table);
}

function parseAlterTable(c: Cursor, schema: Schema, statement: readonly Token[]): void {
  c.acceptWords('IF', 'EXISTS');
  c.acceptWords('ONLY');
  const name = c.qualifiedName();
  const table = name === null ? undefined : schema.table(name);
  if (!c.isWord('ADD') || name === null) {
    schema.skip(`ALTER TABLE（${c.peek()?.text.toUpperCase() ?? ''}）`);
    return;
  }
  if (!table) {
    schema.warnings.push(`ALTER TABLE ${name} の表が、それより前の CREATE TABLE にありません。この文は飛ばしました。`);
    return;
  }
  for (const part of splitTop(statement.slice(c.i))) {
    const p = new Cursor(part);
    if (!p.acceptWords('ADD')) continue;
    if (p.acceptWords('COLUMN') || !(p.peek()?.kind === 'word' && TABLE_CONSTRAINT_START.has(p.peek()!.text.toUpperCase()))) {
      // Oracle の ADD (列, 列) と、ADD [COLUMN] 列の定義。
      const items = p.isPunct('(') ? splitTop(p.group()) : [part.slice(p.i)];
      for (const item of items) {
        const column = parseColumn(item, table);
        if (column) table.columns.push(column);
      }
    } else {
      parseTableConstraint(part.slice(p.i), table);
    }
  }
}

function parseCommentOn(c: Cursor, schema: Schema): void {
  const target = c.isWord('TABLE') ? 'table' : c.isWord('COLUMN') ? 'column' : null;
  if (!target) {
    schema.skip('COMMENT ON');
    return;
  }
  c.i++;
  const parts: string[] = [];
  for (let part = c.name(); part !== null; part = c.isPunct('.') ? (c.i++, c.name()) : null) parts.push(part);
  if (!c.acceptWords('IS')) return;
  const text = c.peek()?.kind === 'string' ? c.peek()!.text : null;
  if (text === null) return;
  applyComment(schema, target === 'table' ? parts.at(-1) : parts.at(-2), target === 'column' ? parts.at(-1) : undefined, text);
}

function applyComment(schema: Schema, tableName: string | undefined, columnName: string | undefined, text: string): void {
  const table = tableName === undefined ? undefined : schema.table(tableName);
  if (!table) {
    schema.warnings.push(`コメントの付く表 ${tableName ?? ''} が、CREATE TABLE にありません。`);
    return;
  }
  if (columnName === undefined) {
    table.comment = text;
    return;
  }
  const column = schema.column(table, columnName);
  if (column) column.comment = text;
  else schema.warnings.push(`コメントの付く列 ${table.name}.${columnName} が、CREATE TABLE にありません。`);
}

const EXTENDED_PROPERTY_PARAMS = ['name', 'value', 'level0type', 'level0name', 'level1type', 'level1name', 'level2type', 'level2name'];

/** SQL Server の sp_addextendedproperty（MS_Description）を、表と列のコメントとして読む。 */
function parseExtendedProperty(tokens: readonly Token[], schema: Schema): void {
  const params: Record<string, string> = {};
  let position = 0;
  for (const part of splitTop(tokens)) {
    const first = part[0];
    // @name = N'…' の形（@ は名前の字句に含まれる）と、名前を付けずに順に並べる形。
    if (first?.kind === 'word' && first.text.startsWith('@')) {
      const v = part.slice(1).find((t) => t.kind === 'string' || t.kind === 'word' || t.kind === 'ident');
      if (v) params[first.text.slice(1).toLowerCase()] = v.text;
      continue;
    }
    const value = part.find((t) => t.kind === 'string' || t.kind === 'word' || t.kind === 'ident');
    if (value) {
      const name = EXTENDED_PROPERTY_PARAMS[position];
      if (name) params[name] = value.text;
      position++;
    }
  }
  if (params.name !== 'MS_Description' || params.value === undefined) return;
  applyComment(schema, params.level1name, params.level2type?.toUpperCase() === 'COLUMN' ? params.level2name : undefined, params.value);
}

function parseSchema(sql: string): Schema {
  const schema = new Schema();
  for (const statement of splitStatements(sql)) {
    const c = new Cursor(statement);
    if (c.acceptWords('CREATE')) {
      c.acceptWords('OR', 'REPLACE');
      while (['GLOBAL', 'LOCAL', 'TEMPORARY', 'TEMP', 'UNLOGGED', 'PRIVATE'].some((w) => c.isWord(w))) c.i++;
      if (c.acceptWords('TABLE')) parseCreateTable(c, schema, statement);
      else schema.skip(statementLabel(statement));
    } else if (c.acceptWords('ALTER', 'TABLE')) {
      parseAlterTable(c, schema, statement);
    } else if (c.acceptWords('COMMENT', 'ON')) {
      parseCommentOn(c, schema);
    } else if ((c.acceptWords('EXEC') || c.acceptWords('EXECUTE')) && /sp_addextendedproperty$/i.test(statement.slice(c.i, c.i + 3).map((t) => t.text).join(''))) {
      while (!c.done() && !/sp_addextendedproperty/i.test(c.peek()?.text ?? '')) c.i++;
      parseExtendedProperty(statement.slice(c.i + 1), schema);
    } else {
      schema.skip(statementLabel(statement));
    }
  }
  return schema;
}

// ---- Mermaid に書く ----

/**
 * Mermaid の名前にする。GitHub などの少し古い Mermaid でも読めるよう、英数字と _ だけにする。
 * pk・fk・uk はキーの印と読まれるので、後ろに _ を付ける。
 */
function mermaidName(name: string, fallback: string): string {
  let safe = name.replace(/[^A-Za-z0-9_]/g, '_');
  if (!/[A-Za-z0-9]/.test(safe)) return fallback;
  if (/^[0-9]/.test(safe)) safe = `_${safe}`;
  if (/^(pk|fk|uk)$/i.test(safe)) safe += '_';
  return safe;
}

/** Mermaid の型。英数字、_、-、括弧だけにする。カンマは古い Mermaid で読めないので - にする。 */
function mermaidType(type: string): string {
  const safe = type.trim().replace(/\s+/g, '_').replace(/,/g, '-').replace(/[^A-Za-z0-9_\-()[\]]/g, '');
  if (safe === '') return 'unknown';
  return /^[A-Za-z_]/.test(safe) ? safe : `_${safe}`;
}

/** 引用符の中に入れる文字。" で終わってしまうので、使えない文字を置き換える。 */
function mermaidText(text: string): string {
  return text.replace(/\r\n|\r|\n/g, ' ').replace(/"/g, "'").replace(/[%\\]/g, '_').trim();
}

const sameSet = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x) => b.some((y) => key(y) === key(x)));

function run(input: string, options: OptionValues): TextResult {
  if (input.trim() === '') return { ok: true, output: '' };
  const schema = parseSchema(input);
  if (schema.tables.size === 0) {
    return { ok: false, message: 'CREATE TABLE の文が見つかりません。CREATE TABLE … ( … ); の形の DDL を貼ってください。' };
  }
  const titleMode = optString(options, 'title');
  const warnings = [...schema.warnings];
  const notes: string[] = [];

  // 表の Mermaid の名前。重ならないように番号を付ける。
  const entityNames = new Map<string, string>();
  const used = new Set<string>();
  const entityOf = (tableName: string): string => {
    const k = key(tableName);
    const known = entityNames.get(k);
    if (known) return known;
    let name = mermaidName(tableName, `table_${entityNames.size + 1}`);
    for (let n = 2; used.has(key(name)); n++) name = `${mermaidName(tableName, 'table')}_${n}`;
    used.add(key(name));
    entityNames.set(k, name);
    return name;
  };
  const renamed: string[] = [];
  let typeCommas = false;

  const lines: string[] = ['erDiagram'];
  for (const table of schema.tables.values()) {
    const entity = entityOf(table.name);
    if (entity !== table.name) renamed.push(`${table.name} → ${entity}`);
    const title = titleMode === 'logical' && table.comment ? `${table.comment}（${table.name}）` : entity !== table.name ? table.name : '';
    lines.push(`    ${entity}${title !== '' ? `["${mermaidText(title)}"]` : ''} {`);
    const fkColumns = new Set(table.fks.flatMap((fk) => fk.columns.map(key)));
    const uniqueSingles = new Set(table.uniques.filter((u) => u.length === 1).map((u) => key(u[0]!)));
    table.columns.forEach((column, i) => {
      const name = mermaidName(column.name, `column_${i + 1}`);
      if (name !== column.name) renamed.push(`${table.name}.${column.name} → ${name}`);
      const type = mermaidType(column.type);
      if (column.type.includes(',')) typeCommas = true;
      const keys = [
        table.pk.some((p) => key(p) === key(column.name)) ? 'PK' : '',
        fkColumns.has(key(column.name)) ? 'FK' : '',
        !table.pk.some((p) => key(p) === key(column.name)) && (column.unique || uniqueSingles.has(key(column.name))) ? 'UK' : '',
      ].filter((k) => k !== '');
      const comment = [name !== column.name ? column.name : '', column.comment ?? ''].filter((s) => s !== '').join(': ');
      lines.push(`        ${type} ${name}${keys.length > 0 ? ` ${keys.join(', ')}` : ''}${comment !== '' ? ` "${mermaidText(comment)}"` : ''}`);
    });
    lines.push('    }');
  }

  // 関係。FK の列で、両端の多重度を決める。
  let relations = 0;
  const missingTables = new Set<string>();
  for (const child of schema.tables.values()) {
    for (const fk of child.fks) {
      const parent = schema.table(fk.refTable);
      if (!parent) missingTables.add(fk.refTable);
      const columns = fk.columns.map((name) => schema.column(child, name));
      const notNull = columns.every((c) => c?.notNull || child.pk.some((p) => key(p) === key(c?.name ?? '')));
      const unique =
        sameSet(fk.columns, child.pk) ||
        child.uniques.some((u) => sameSet(fk.columns, u)) ||
        (fk.columns.length === 1 && (columns[0]?.unique ?? false));
      const identifying = child.pk.length > 0 && fk.columns.every((name) => child.pk.some((p) => key(p) === key(name)));
      const label = mermaidText(fk.name ?? fk.columns.join(', ')) || 'fk';
      lines.push(`    ${entityOf(fk.refTable)} ${notNull ? '||' : '|o'}${identifying ? '--' : '..'}${unique ? 'o|' : 'o{'} ${entityOf(child.name)} : "${label}"`);
      relations++;
    }
  }
  for (const name of missingTables) warnings.push(`FK の参照先の表 ${name} が入力にありません。図には列の無い表として出ます。`);

  const fence = optBoolean(options, 'fence');
  const output = fence ? ['```mermaid', ...lines, '```'].join('\n') : lines.join('\n');

  notes.push(`表 ${schema.tables.size} 個、関係 ${relations} 本を読みました。`);
  if (schema.skipped.size > 0) notes.push(`表とキーに関係しない文は読み飛ばしました: ${[...schema.skipped].map(([label, n]) => `${label}（${n}）`).join('、')}。`);
  if (renamed.length > 0) {
    notes.push(`Mermaid の名前に使えない文字（日本語、記号など）を含む名前は、英数字と _ の名前にしました（元の名前は表の見出しと列の説明に出します）: ${renamed.slice(0, 10).join('、')}${renamed.length > 10 ? ` ほか ${renamed.length - 10} 個` : ''}。`);
  }
  if (typeCommas) notes.push('型の中のカンマ（NUMBER(10,2) など）は、古い Mermaid で読めないので - にしました。');
  if (relations > 0) {
    notes.push('線の端の形: FK の列が NOT NULL なら参照先は「1」、NULL を許すなら「0 か 1」。FK の列が主キーか UNIQUE なら参照元は「0 か 1」、それ以外は「0 以上」。FK の列が参照元の主キーに含まれるときは実線、それ以外は点線です。');
  }
  notes.push('この画面では図を描きません（外部のライブラリを読み込まないため）。結果を GitHub・GitLab の Markdown や、VS Code の Markdown のプレビュー（Mermaid の拡張機能を入れたもの）に貼ると図になります。');
  return { ok: true, output, warnings, notes };
}

const PLACEHOLDER = `CREATE TABLE m_customer (
  customer_id   VARCHAR(10)  NOT NULL PRIMARY KEY,
  customer_name VARCHAR(100) NOT NULL
);
CREATE TABLE t_order (
  order_no    VARCHAR(10) NOT NULL,
  customer_id VARCHAR(10) NOT NULL REFERENCES m_customer (customer_id),
  amount      NUMERIC(12,2),
  CONSTRAINT pk_t_order PRIMARY KEY (order_no)
);
COMMENT ON TABLE m_customer IS '顧客マスタ';
COMMENT ON COLUMN m_customer.customer_name IS '顧客名';`;

export const tool: TextTool = {
  slug: 'ddl-to-er',
  name: 'DDL から ER 図を作る',
  summary:
    'CREATE TABLE の文（複数）を貼ると、Mermaid の ER 図（erDiagram）の文にします。主キー、外部キー（REFERENCES、FOREIGN KEY、ALTER TABLE）、COMMENT の論理名を読み、関係の多重度を NOT NULL と UNIQUE から決めます。GitHub などの Markdown に貼ると図になります。',
  category: 'design',
  input: { label: 'DDL（CREATE TABLE の文）', placeholder: PLACEHOLDER },
  options: [
    {
      kind: 'select',
      id: 'title',
      label: '表の見出し',
      choices: [
        { value: 'logical', label: '論理名（物理名）' },
        { value: 'physical', label: '物理名だけ' },
      ],
      default: 'logical',
      note: 'COMMENT の無い表は物理名を出します。見出しの別名は Mermaid 10.5 より古いと読めません。図にならないときは「物理名だけ」にしてください。',
    },
    { kind: 'checkbox', id: 'fence', label: '```mermaid で囲む（Markdown に貼る形）', default: true },
  ],
  output: { label: 'Mermaid の ER 図', fileName: 'er.md' },
  run,
  entries: [
    {
      slug: 'mermaid-er-for-github',
      title: 'CREATE TABLE を Mermaid の ER 図にする（GitHub の Markdown に貼る）',
      summary: 'DDL を貼ると、```mermaid で囲んだ ER 図の文にします。GitHub の README や Issue に貼ると、そのまま図として表示されます。',
      preset: { title: 'logical', fence: true },
    },
    {
      slug: 'mermaid-er-plain',
      title: 'DDL から Mermaid の erDiagram の文を作る（囲みなし）',
      summary: 'Markdown の囲みを付けずに、erDiagram から始まる文だけを出します。Mermaid の文だけを受け付ける所に貼るときに使います。',
      preset: { fence: false },
    },
    {
      slug: 'physical-names-only',
      title: 'DDL から物理名だけの ER 図を作る',
      summary: '表の見出しを物理名だけにします。古い Mermaid で見出しの別名が読めないときにも使えます。',
      preset: { title: 'physical', fence: true },
    },
  ],
};
