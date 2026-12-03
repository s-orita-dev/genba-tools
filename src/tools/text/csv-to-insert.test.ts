import { describe, expect, it } from 'vitest';
import { defaultOptions, type OptionValue, type TextResult } from '../types';
import { tool } from './csv-to-insert';

const run = (input: string, options: Record<string, OptionValue> = {}) =>
  tool.run(input, { ...defaultOptions(tool.options), tableName: 't', ...options });

function ok(result: TextResult) {
  if (!result.ok) throw new Error(result.message);
  return result;
}

const TSV = ['id\tname\tbirthday\tcode', "1\tO'Reilly\t2024/1/5\t00123", '2\t山田\t2024-01-06 10:00\t00124'].join('\n');

describe('CSV から INSERT 文を作る', () => {
  it('空の入力では何も出さない', () => {
    expect(run('')).toEqual({ ok: true, output: '' });
  });

  it('見出しだけで値の行が無ければ、何を貼ればよいかを返す', () => {
    expect(run('id\tname').ok).toBe(false);
  });

  it('PostgreSQL: 複数行の VALUES にし、列ごとに数・文字・日付を書き分ける', () => {
    const result = ok(run(TSV, { dialect: 'postgresql' }));
    expect(result.output).toBe(
      [
        'INSERT INTO t (id, name, birthday, code) VALUES',
        "  (1, 'O''Reilly', DATE '2024-01-05', '00123'),",
        "  (2, '山田', TIMESTAMP '2024-01-06 10:00:00', '00124');",
      ].join('\n'),
    );
    const notes = result.notes?.join('\n') ?? '';
    expect(notes).toContain('id（数）、name（文字）、birthday（日付）、code（文字）');
    expect(notes).toContain('先頭が 0 の値（00123）');
  });

  it('MySQL: 1 行ずつの文にでき、\\ と改行をエスケープする', () => {
    const input = 'id,path\n1,"C:\\temp\nnext"';
    const result = ok(run(input, { dialect: 'mysql', batch: 1 }));
    expect(result.output).toBe("INSERT INTO t (id, path) VALUES (1, 'C:\\\\temp\\nnext');");
    expect(result.notes?.join('\n')).toContain('NO_BACKSLASH_ESCAPES');
  });

  it('Oracle: INSERT ALL にし、日付は TO_DATE、改行は CHR(10) でつなぐ', () => {
    const result = ok(run(`${TSV}\n3\t"1行目\n2行目"\t\t`, { dialect: 'oracle' }));
    expect(result.output).toBe(
      [
        'INSERT ALL',
        "  INTO t (id, name, birthday, code) VALUES (1, 'O''Reilly', TO_DATE('2024-01-05', 'YYYY-MM-DD'), '00123')",
        "  INTO t (id, name, birthday, code) VALUES (2, '山田', TO_DATE('2024-01-06 10:00:00', 'YYYY-MM-DD HH24:MI:SS'), '00124')",
        "  INTO t (id, name, birthday, code) VALUES (3, '1行目' || CHR(10) || '2行目', NULL, NULL)",
        'SELECT * FROM DUAL;',
      ].join('\n'),
    );
  });

  it('SQL Server: 日本語に N を付け、日付は言語の設定に左右されない形にする', () => {
    const output = ok(run(TSV, { dialect: 'sqlserver' })).output;
    expect(output).toContain("(1, 'O''Reilly', '20240105', '00123'),");
    expect(output).toContain("(2, N'山田', '2024-01-06T10:00:00', '00124');");
  });

  it('SQL Server では 1 つの VALUES を 1,000 行までにする', () => {
    const input = ['id', ...Array.from({ length: 1500 }, (_, i) => String(i))].join('\n');
    const result = ok(run(input, { dialect: 'sqlserver', batch: 5000 }));
    expect(result.output.match(/INSERT INTO/g)).toHaveLength(2);
  });

  it("値に ' や -- や ; があっても、文字列の外にはみ出さない", () => {
    const input = "id,memo\n1,\"x'); DROP TABLE t; --\"";
    for (const dialect of ['postgresql', 'mysql', 'oracle', 'sqlserver']) {
      const output = ok(run(input, { dialect, batch: 1 })).output;
      expect(output).toContain("'x''); DROP TABLE t; --'");
      expect(output.split('\n')).toHaveLength(1);
    }
  });

  it('日本語の列の名前は方言の書き方で囲む', () => {
    const input = '顧客名,order\n山田,1';
    expect(ok(run(input, { dialect: 'postgresql' })).output).toContain('INSERT INTO t ("顧客名", "order")');
    expect(ok(run(input, { dialect: 'mysql' })).output).toContain('INSERT INTO t (`顧客名`, `order`)');
    expect(ok(run(input, { dialect: 'sqlserver' })).output).toContain('INSERT INTO t ([顧客名], [order])');
  });

  it('空のセルを NULL か空文字にし、「NULL」と書かれたセルは NULL にする', () => {
    const input = 'a,b,c\nx,,NULL';
    expect(ok(run(input)).output).toContain("('x', NULL, NULL)");
    expect(ok(run(input, { empty: 'empty' })).output).toContain("('x', '', NULL)");
    expect(ok(run(input, { nullWord: false })).output).toContain("('x', NULL, 'NULL')");
  });

  it('数の列の空のセルは、空文字の設定でも NULL にして知らせる', () => {
    const result = ok(run('a,n\nx,1\ny,', { empty: 'empty' }));
    expect(result.output).toContain("('y', NULL)");
    expect(result.warnings?.join('\n')).toContain('数と日付の列の空のセル');
  });

  it('桁区切りのカンマと長い数字を扱い、すべて文字にもできる', () => {
    const input = 'price\tjan\n"1,200"\t4901234567894123\n-3.5\t4901234567894124';
    const result = ok(run(input));
    expect(result.output).toContain("(1200, '4901234567894123')");
    expect(result.notes?.join('\n')).toContain('15 桁を超える数');
    expect(ok(run(input, { types: 'text' })).output).toContain("('1,200', '4901234567894123')");
  });

  it('列の数が合わない行を知らせる', () => {
    const result = ok(run('a,b\n1\n2,3,4'));
    expect(result.output).toContain('(1, NULL)');
    expect(result.output).toContain('(2, 3)');
    const warnings = result.warnings?.join('\n') ?? '';
    expect(warnings).toContain('2 行目は列が足りません');
    expect(warnings).toContain('3 行目は列が多すぎます');
  });

  it('UPDATE: キーの列で探し、キーが空の行は飛ばす', () => {
    const result = ok(run('id,name\n1,a\n,b', { statement: 'update', keys: 'ID' }));
    expect(result.output).toBe("UPDATE t SET name = 'a' WHERE id = 1;");
    expect(result.warnings?.join('\n')).toContain('3 行目はキーの値が空');
  });

  it('UPDATE と MERGE で、無いキーの列を指定したら列の名前を教える', () => {
    const result = run('id,name\n1,a', { statement: 'update', keys: 'code' });
    expect(result).toEqual({ ok: false, message: expect.stringContaining('id、name') });
  });

  it('MERGE: 方言ごとの UPSERT の書き方にする', () => {
    const input = 'id,name\n1,a\n2,b';
    expect(ok(run(input, { statement: 'merge', dialect: 'postgresql' })).output).toBe(
      "INSERT INTO t (id, name) VALUES\n  (1, 'a'),\n  (2, 'b')\nON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name;",
    );
    expect(ok(run(input, { statement: 'merge', dialect: 'mysql' })).output).toContain('ON DUPLICATE KEY UPDATE name = VALUES(name);');
    const oracle = ok(run(input, { statement: 'merge', dialect: 'oracle' })).output;
    expect(oracle.match(/MERGE INTO t dst/g)).toHaveLength(2);
    expect(oracle).toContain("USING (SELECT 1 AS id, 'a' AS name FROM DUAL) src\nON (dst.id = src.id)");
    const ss = ok(run(input, { statement: 'merge', dialect: 'sqlserver' })).output;
    expect(ss).toContain(') AS src (id, name)\nON dst.id = src.id\nWHEN MATCHED THEN UPDATE SET name = src.name');
  });

  it('MERGE でキーの値が重なる行を知らせる', () => {
    const result = ok(run('id,name\n1,a\n1,b', { statement: 'merge' }));
    expect(result.warnings?.join('\n')).toContain('3 行目は、上の行とキーの値が同じです');
  });

  it('1 万行の入力でも固まらない', () => {
    const input = ['id\tname\tcreated', ...Array.from({ length: 10000 }, (_, i) => `${i}\t名前'${i}\t2024-01-01`)].join('\n');
    const started = performance.now();
    const result = ok(run(input, { dialect: 'oracle' }));
    expect(performance.now() - started).toBeLessThan(15_000);
    expect(result.output.match(/^INSERT ALL$/gm)).toHaveLength(100);
  });
});
