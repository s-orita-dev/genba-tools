import {
  DIALECT_CHOICES,
  QUOTE_CHOICES,
  dateLiteral,
  dialectLabel,
  parseDateValue,
  quoteIdent,
  quoteQualified,
  stringLiteral,
  type Dialect,
  type QuoteMode,
} from '../../lib/sql/sql';
import { FORMAT_LABELS, readPastedTable, type TableFormat } from '../../lib/text/pasted-table';
import { listNumbers } from '../../lib/text/text';
import { optBoolean, optNumber, optString, type OptionValues, type TextResult, type TextTool } from '../types';

// CSV・TSV（Excel から貼った表）を INSERT・UPDATE・MERGE の文にする。
// 値は必ず lib/sql の関数で文字列や日付の書き方にしてから SQL に入れる。値の中の ' や -- や ; が、SQL の構文として読まれないようにするため。

type ColumnType = 'number' | 'date' | 'text';

const TYPE_LABELS: Readonly<Record<ColumnType, string>> = { number: '数', date: '日付', text: '文字' };

interface Column {
  name: string;
  type: ColumnType;
  /** 数に見えるのに文字にしたわけ、など。 */
  reason?: string;
  /** 1,000 のような桁区切りのカンマを取った。 */
  thousands?: boolean;
  hasTime?: boolean;
}

type Cell = { kind: 'null' } | { kind: 'value'; text: string };

const NUMBER = /^-?(0|[1-9]\d*)(\.\d+)?$/;
const NUMBER_WITH_COMMAS = /^-?[1-9]\d{0,2}(,\d{3})+(\.\d+)?$/;
/** これより長い整数の部分は、数にすると桁が落ちることがある（JavaScript と多くの表計算の精度は 15 桁）。口座番号や JAN コードなど。 */
const MAX_INTEGER_DIGITS = 15;

function decideType(values: readonly string[]): Omit<Column, 'name'> {
  const filled = values.map((v) => v.trim()).filter((v) => v !== '');
  if (filled.length === 0) return { type: 'text' };
  let numeric = true;
  let thousands = false;
  let leadingZero: string | undefined;
  let tooLong: string | undefined;
  for (const v of filled) {
    if (NUMBER.test(v)) {
      if (v.replace(/^-/, '').split('.')[0]!.length > MAX_INTEGER_DIGITS) tooLong ??= v;
    } else if (NUMBER_WITH_COMMAS.test(v)) {
      thousands = true;
    } else if (/^-?0\d+(\.\d+)?$/.test(v)) {
      leadingZero ??= v;
    } else {
      numeric = false;
      break;
    }
  }
  if (numeric && leadingZero !== undefined) return { type: 'text', reason: `先頭が 0 の値（${leadingZero}）があるので、0 が消えないよう文字にしました` };
  if (numeric && tooLong !== undefined) return { type: 'text', reason: `${MAX_INTEGER_DIGITS} 桁を超える数（${tooLong}）があるので、桁が落ちないよう文字にしました` };
  if (numeric) return { type: 'number', thousands };
  const dates = filled.map(parseDateValue);
  if (dates.every((d) => d !== null)) return { type: 'date', hasTime: dates.some((d) => d?.time !== undefined) };
  return { type: 'text' };
}

function parseKeys(text: string): string[] {
  return text.split(/[,、\s]+/).map((k) => k.trim()).filter((k) => k !== '');
}

function run(input: string, options: OptionValues): TextResult {
  if (input.trim() === '') return { ok: true, output: '' };
  const dialect = optString(options, 'dialect') as Dialect;
  const quote = optString(options, 'quote') as QuoteMode;
  const statement = optString(options, 'statement');
  const allText = optString(options, 'types') === 'text';
  const emptyAsNull = optString(options, 'empty') === 'null';
  const nullWord = optBoolean(options, 'nullWord');
  const delimiter = optString(options, 'delimiter');
  let batch = Math.max(1, Math.floor(optNumber(options, 'batch')));
  const warnings: string[] = [];
  const notes: string[] = [];

  const format: TableFormat | undefined = delimiter === 'tab' ? 'tsv' : delimiter === 'comma' ? 'csv' : undefined;
  const table = readPastedTable(input, format);
  const [headerRow, ...body] = table.rows;
  if (!headerRow) return { ok: true, output: '' };
  if (body.length === 0) {
    return { ok: false, message: '値の行がありません。1 行目に列の名前、2 行目から値を並べて貼ってください。' };
  }
  notes.push(`${FORMAT_LABELS[table.format]}として読み、1 行目を列の名前にしました。`);
  if (table.unclosedQuoteAt !== null) {
    warnings.push(`${table.unclosedQuoteAt} 件目の行で始まる引用符（"）が閉じていません。最後までを 1 つの値として読みました。`);
  }

  // ---- 列の名前 ----
  const names = headerRow.cells.map((c, i) => {
    const name = c.trim();
    if (name !== '') return name;
    warnings.push(`${i + 1} 列目の名前が空なので、column_${i + 1} としました。`);
    return `column_${i + 1}`;
  });
  const lower = names.map((n) => n.toLowerCase());
  const duplicated = [...new Set(lower.filter((n, i) => lower.indexOf(n) !== i))];
  if (duplicated.length > 0) warnings.push(`同じ名前の列があります: ${duplicated.join('、')}。`);
  const width = names.length;

  // ---- 値 ----
  const short: number[] = [];
  const long: number[] = [];
  const rows = body.map((row) => {
    if (row.cells.length < width) short.push(row.line);
    if (row.cells.length > width) long.push(row.line);
    return Array.from({ length: width }, (_, c): Cell => {
      const raw = row.cells[c] ?? '';
      if (raw === '' && emptyAsNull) return { kind: 'null' };
      if (nullWord && raw.trim().toUpperCase() === 'NULL') return { kind: 'null' };
      return { kind: 'value', text: raw };
    });
  });
  if (short.length > 0) warnings.push(`${listNumbers(short)} 行目は列が足りません。足りない値は${emptyAsNull ? ' NULL ' : '空文字'}にしました。`);
  if (long.length > 0) warnings.push(`${listNumbers(long)} 行目は列が多すぎます。${width} 列目より右の値は捨てました。`);

  const columns: Column[] = names.map((name, c) => {
    if (allText) return { name, type: 'text' };
    const values = rows.flatMap((r) => (r[c]?.kind === 'value' ? [r[c].text] : []));
    return { name, ...decideType(values) };
  });

  const q = (name: string) => quoteIdent(name, dialect, quote);
  let emptyInTyped = false;
  const literal =(cell: Cell | undefined, column: Column): string => {
    if (!cell || cell.kind === 'null') return 'NULL';
    const text = cell.text.trim();
    // 数と日付の列には空文字を入れられないので、空のセルは NULL にする（空文字にする設定のときも）。
    if (text === '' && column.type !== 'text') {
      emptyInTyped = true;
      return 'NULL';
    }
    if (column.type === 'number') return text.replaceAll(',', '');
    if (column.type === 'date') {
      const date = parseDateValue(text);
      if (date) return dateLiteral(date, dialect);
    }
    return stringLiteral(cell.text, dialect);
  };
  const values = (row: readonly Cell[]) => columns.map((col, c) => literal(row[c], col));

  // ---- テーブルの名前 ----
  let tableName = optString(options, 'tableName').trim();
  if (tableName === '') {
    tableName = 'table_name';
    warnings.push('テーブル名が空なので、table_name としました。設定の「テーブル名」に入れてください。');
  }
  const qTable = quoteQualified(tableName, dialect, quote);
  const columnList = columns.map((c) => q(c.name)).join(', ');

  // ---- キーの列（UPDATE と MERGE） ----
  let keyIndexes: number[] = [];
  if (statement !== 'insert') {
    const keys = parseKeys(optString(options, 'keys'));
    if (keys.length === 0) {
      keyIndexes = [0];
      notes.push(`キーの列が空なので、1 列目の ${names[0]} をキーにしました。`);
    } else {
      const missing = keys.filter((k) => !lower.includes(k.toLowerCase()));
      if (missing.length > 0) {
        return { ok: false, message: `キーの列 ${missing.join('、')} が、1 行目の列の名前にありません。列の名前は ${names.join('、')} です。` };
      }
      keyIndexes = keys.map((k) => lower.indexOf(k.toLowerCase()));
    }
    const nullKeys = rows.flatMap((row, i) => (keyIndexes.some((k) => row[k]?.kind === 'null') ? [body[i]?.line ?? 0] : []));
    if (nullKeys.length > 0) warnings.push(`${listNumbers(nullKeys)} 行目はキーの値が空（NULL）なので、文を作っていません。`);
    const seenKeys = new Map<string, number>();
    const dupKeys: number[] = [];
    rows.forEach((row, i) => {
      const key = JSON.stringify(keyIndexes.map((k) => row[k]));
      if (seenKeys.has(key)) dupKeys.push(body[i]?.line ?? 0);
      else seenKeys.set(key, i);
    });
    if (dupKeys.length > 0) warnings.push(`${listNumbers(dupKeys)} 行目は、上の行とキーの値が同じです。後の行で上書きされるか、1 つの文の中で重なってエラーになります。`);
  }
  const keyColumns = keyIndexes.map((k) => columns[k]!);
  const setColumns = columns.filter((_, c) => !keyIndexes.includes(c));
  const usable = statement === 'insert' ? rows : rows.filter((row) => !keyIndexes.some((k) => row[k]?.kind === 'null'));

  // ---- 文 ----
  if (dialect === 'sqlserver' && batch > 1000 && statement !== 'update') {
    batch = 1000;
    notes.push('SQL Server の VALUES に並べられるのは 1,000 行までなので、1,000 行ずつにしました。');
  }
  const chunks: (readonly Cell[])[][] = [];
  const size = statement === 'update' || (statement === 'merge' && dialect === 'oracle') ? 1 : batch;
  for (let i = 0; i < usable.length; i += size) chunks.push(usable.slice(i, i + size));

  const statements = chunks.map((chunk) => {
    if (statement === 'update') return updateSql(chunk[0]!);
    if (statement === 'merge') return mergeSql(chunk);
    return insertSql(chunk);
  });

  function insertSql(chunk: readonly (readonly Cell[])[]): string {
    if (chunk.length === 1) return `INSERT INTO ${qTable} (${columnList}) VALUES (${values(chunk[0]!).join(', ')});`;
    if (dialect === 'oracle') {
      const intos = chunk.map((row) => `  INTO ${qTable} (${columnList}) VALUES (${values(row).join(', ')})`);
      return `INSERT ALL\n${intos.join('\n')}\nSELECT * FROM DUAL;`;
    }
    return `INSERT INTO ${qTable} (${columnList}) VALUES\n${chunk.map((row) => `  (${values(row).join(', ')})`).join(',\n')};`;
  }

  function updateSql(row: readonly Cell[]): string {
    const v = values(row);
    const set = setColumns.map((col) => `${q(col.name)} = ${v[columns.indexOf(col)]}`).join(', ');
    const where = keyColumns.map((col) => `${q(col.name)} = ${v[columns.indexOf(col)]}`).join(' AND ');
    return `UPDATE ${qTable} SET ${set} WHERE ${where};`;
  }

  function mergeSql(chunk: readonly (readonly Cell[])[]): string {
    const rowsSql = chunk.map((row) => `  (${values(row).join(', ')})`).join(',\n');
    const keyList = keyColumns.map((c) => q(c.name)).join(', ');
    const on = keyColumns.map((c) => `dst.${q(c.name)} = src.${q(c.name)}`).join(' AND ');
    const srcValues = columns.map((c) => `src.${q(c.name)}`).join(', ');
    switch (dialect) {
      case 'postgresql': {
        const action = setColumns.length === 0 ? 'DO NOTHING' : `DO UPDATE SET ${setColumns.map((c) => `${q(c.name)} = EXCLUDED.${q(c.name)}`).join(', ')}`;
        return `INSERT INTO ${qTable} (${columnList}) VALUES\n${rowsSql}\nON CONFLICT (${keyList}) ${action};`;
      }
      case 'mysql': {
        const target = setColumns.length === 0 ? keyColumns : setColumns;
        return `INSERT INTO ${qTable} (${columnList}) VALUES\n${rowsSql}\nON DUPLICATE KEY UPDATE ${target.map((c) => `${q(c.name)} = VALUES(${q(c.name)})`).join(', ')};`;
      }
      case 'oracle': {
        const select = columns.map((c, i) => `${values(chunk[0]!)[i]} AS ${q(c.name)}`).join(', ');
        const matched = setColumns.length === 0 ? '' : `\nWHEN MATCHED THEN UPDATE SET ${setColumns.map((c) => `dst.${q(c.name)} = src.${q(c.name)}`).join(', ')}`;
        return `MERGE INTO ${qTable} dst\nUSING (SELECT ${select} FROM DUAL) src\nON (${on})${matched}\nWHEN NOT MATCHED THEN INSERT (${columnList}) VALUES (${srcValues});`;
      }
      case 'sqlserver': {
        const matched = setColumns.length === 0 ? '' : `\nWHEN MATCHED THEN UPDATE SET ${setColumns.map((c) => `${q(c.name)} = src.${q(c.name)}`).join(', ')}`;
        return `MERGE INTO ${qTable} AS dst\nUSING (VALUES\n${rowsSql}\n) AS src (${columnList})\nON ${on}${matched}\nWHEN NOT MATCHED THEN INSERT (${columnList}) VALUES (${srcValues});`;
      }
    }
  }

  if (statement === 'update' && setColumns.length === 0) {
    return { ok: false, message: 'すべての列がキーなので、UPDATE で変える列がありません。キーの列を減らすか、INSERT にしてください。' };
  }

  if (emptyInTyped && !emptyAsNull) warnings.push('数と日付の列の空のセルは、空文字を入れられないので NULL にしました。');

  // ---- 説明 ----
  const what = statement === 'update' ? 'UPDATE' : statement === 'merge' ? (dialect === 'postgresql' || dialect === 'mysql' ? 'INSERT（重なれば UPDATE）' : 'MERGE') : 'INSERT';
  notes.push(`${usable.length} 行を、${dialectLabel(dialect)} の ${what}${/[A-Za-z]$/.test(what) ? ' ' : ''}の文 ${statements.length} 個にしました。`);
  notes.push(
    allText
      ? 'すべての列を文字として出しました（NULL を除く）。'
      : `列の型: ${columns.map((c) => `${c.name}（${TYPE_LABELS[c.type]}）`).join('、')}。`,
  );
  for (const c of columns) {
    if (c.reason) notes.push(`${c.name}: ${c.reason}。`);
    if (c.thousands) notes.push(`${c.name}: 桁区切りのカンマを取って数にしました。`);
  }
  if (statement !== 'insert') notes.push(`キーの列: ${keyColumns.map((c) => c.name).join(', ')}。`);
  if (statement === 'insert' && dialect === 'oracle' && batch > 1) notes.push('Oracle では、複数の行を INSERT ALL … SELECT * FROM DUAL の 1 つの文にまとめました。');
  if (statement === 'merge' && dialect === 'postgresql') notes.push('ON CONFLICT は、キーの列に主キーか一意の制約があるときに使えます。');
  if (statement === 'merge' && dialect === 'mysql') notes.push('ON DUPLICATE KEY UPDATE は、主キーか一意の索引の重なりで UPDATE になります。VALUES() は MySQL 8.0.20 から非推奨ですが、MariaDB と古い MySQL でも動く書き方にしています。');
  const hasValue = (test: (text: string) => boolean) => rows.some((row) => row.some((c, i) => c.kind === 'value' && columns[i]?.type === 'text' && test(c.text)));
  if (dialect === 'mysql' && hasValue((t) => /[\\\r\n]/.test(t))) notes.push('MySQL では値の中の \\ を \\\\ に、改行を \\n にしました。NO_BACKSLASH_ESCAPES のモードでは、このままでは入りません。');
  if (dialect === 'oracle' && hasValue((t) => t.includes('&'))) warnings.push('値に & があります。SQL*Plus や SQL Developer で流すと置換変数として読まれるので、先に SET DEFINE OFF を実行してください。');
  if (dialect === 'oracle' && !emptyAsNull && hasValue((t) => t === '')) warnings.push('Oracle では空文字は NULL として入ります。');
  if (dialect === 'oracle' && hasValue((t) => /[\r\n]/.test(t))) notes.push('値の中の改行は CHR(10)（CR は CHR(13)）とつなぎました（SQL*Plus で空の行のところで文が切れないように）。');
  if (dialect === 'sqlserver' && hasValue((t) => /[\r\n]/.test(t))) notes.push('値の中の改行は CHAR(10)（CR は CHAR(13)）とつなぎました（sqlcmd で値の中の GO の行でバッチが切れないように）。');
  if (columns.some((c) => c.type === 'date')) {
    const how = { postgresql: "DATE '…'・TIMESTAMP '…'", mysql: "'YYYY-MM-DD HH:MM:SS'", oracle: "TO_DATE('…', 'YYYY-MM-DD HH24:MI:SS')", sqlserver: "'YYYYMMDD'・'YYYY-MM-DDTHH:MM:SS'" }[dialect];
    notes.push(`日付は ${how} の形で書きました。${dialect === 'sqlserver' ? 'SET LANGUAGE や SET DATEFORMAT に左右されない形です。' : ''}`);
  }
  return { ok: true, output: statements.join('\n'), warnings, notes };
}

const PLACEHOLDER = [
  'customer_id\tcustomer_name\tbirthday\tpoints\tnote',
  "00123\t山田 太郎\t1985/4/1\t1200\tO'Reilly の本を購入",
  '00124\t鈴木 花子\t\t0\t"2 行の\n備考"',
].join('\n');

export const tool: TextTool = {
  slug: 'csv-to-insert',
  name: 'CSV から INSERT 文を作る',
  summary:
    'CSV・TSV（Excel からコピーした表）を INSERT 文にします。1 行目を列の名前にし、列ごとに数・日付・文字を決めて書き分けます。値の中の引用符や改行は、方言（PostgreSQL・MySQL・Oracle・SQL Server）に合わせてエスケープします。UPDATE と MERGE も作れます。',
  category: 'design',
  input: { label: 'テストデータの表（1 行目は列の名前）', placeholder: PLACEHOLDER },
  options: [
    { kind: 'select', id: 'dialect', label: 'データベース', choices: DIALECT_CHOICES, default: 'postgresql' },
    { kind: 'text', id: 'tableName', label: 'テーブル名', default: '', placeholder: 'm_customer', note: 'スキーマを付けるときは「sales.m_customer」の形で入れます。' },
    {
      kind: 'select',
      id: 'statement',
      label: '作る文',
      choices: [
        { value: 'insert', label: 'INSERT' },
        { value: 'update', label: 'UPDATE' },
        { value: 'merge', label: 'MERGE・UPSERT' },
      ],
      default: 'insert',
      note: 'UPDATE は、キーの列で行を探して書き換えます。MERGE・UPSERT は、行があれば UPDATE、無ければ INSERT にします。',
    },
    {
      kind: 'text',
      id: 'keys',
      label: 'キーの列',
      default: '',
      placeholder: 'customer_id',
      note: '列の名前をカンマで区切って入れます。空なら 1 列目をキーにします。',
      showWhen: { id: 'statement', equals: ['update', 'merge'] },
    },
    {
      kind: 'number',
      id: 'batch',
      label: '1 つの文にまとめる行の数',
      default: 100,
      min: 1,
      max: 10000,
      note: '1 にすると、1 行ごとに 1 つの文にします。',
      showWhen: { id: 'statement', equals: ['insert', 'merge'] },
    },
    {
      kind: 'select',
      id: 'types',
      label: '値の型',
      choices: [
        { value: 'auto', label: '列ごとに決める（数、日付、文字）' },
        { value: 'text', label: 'すべて文字にする' },
      ],
      default: 'auto',
    },
    {
      kind: 'select',
      id: 'empty',
      label: '空のセル',
      choices: [
        { value: 'null', label: 'NULL にする' },
        { value: 'empty', label: "空文字（''）にする" },
      ],
      default: 'null',
    },
    { kind: 'checkbox', id: 'nullWord', label: '「NULL」と書かれたセルを NULL にする', default: true },
    {
      kind: 'select',
      id: 'delimiter',
      label: '区切り',
      choices: [
        { value: 'auto', label: '入力から決める（タブがあれば TSV）' },
        { value: 'tab', label: 'タブ（Excel からコピーした表）' },
        { value: 'comma', label: 'カンマ（CSV）' },
      ],
      default: 'auto',
    },
    { kind: 'select', id: 'quote', label: '名前を引用符で囲む', choices: QUOTE_CHOICES, default: 'auto' },
  ],
  output: { label: 'SQL', fileName: 'insert.sql' },
  run,
  entries: [
    {
      slug: 'excel-to-insert',
      title: 'Excel のテストデータを INSERT 文にする',
      summary: 'Excel の表を見出しの行ごとコピーして貼ると、PostgreSQL の INSERT 文にします。00123 のような先頭が 0 の値は文字のまま残します。',
      preset: { dialect: 'postgresql', statement: 'insert', delimiter: 'tab' },
    },
    {
      slug: 'oracle-insert-all',
      title: 'CSV を Oracle の INSERT 文にする（INSERT ALL）',
      summary: 'CSV を Oracle の INSERT ALL の文にします。日付は TO_DATE で、改行は CHR(10) とつないで書きます。',
      preset: { dialect: 'oracle', statement: 'insert' },
    },
    {
      slug: 'mysql-upsert',
      title: 'CSV から MySQL の UPSERT（ON DUPLICATE KEY UPDATE）を作る',
      summary: 'CSV を、キーが重なれば UPDATE になる MySQL の INSERT 文にします。キーの列は設定で選べます。',
      preset: { dialect: 'mysql', statement: 'merge' },
    },
    {
      slug: 'csv-to-update',
      title: 'CSV から UPDATE 文を作る',
      summary: 'CSV の 1 行ごとに、キーの列で行を探して残りの列を書き換える UPDATE 文を作ります。',
      preset: { dialect: 'postgresql', statement: 'update' },
    },
  ],
};
