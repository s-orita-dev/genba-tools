import { describe, expect, it } from 'vitest';
import { defaultOptions, type OptionValues, type TextResult } from '../types';
import { tool } from './sql-format';

function run(input: string, overrides: OptionValues = {}): Extract<TextResult, { ok: true }> {
  const result = tool.run(input, { ...defaultOptions(tool.options), ...overrides });
  if (!result.ok) throw new Error(result.message);
  return result;
}

const format = (input: string, overrides: OptionValues = {}) => run(input, overrides).output;

describe('整形', () => {
  it('句ごとに改行し、空白 2 つで字下げし、キーワードを大文字にする', () => {
    expect(format('select a, b from t where x = 1 and y = 2 order by a')).toBe(
      'SELECT\n  a,\n  b\nFROM\n  t\nWHERE\n  x = 1\n  AND y = 2\nORDER BY\n  a',
    );
  });

  it('キーワードを小文字にする、そのままにする', () => {
    expect(format('SELECT a FROM t', { keywordCase: 'lower' })).toBe('select\n  a\nfrom\n  t');
    expect(format('Select a From t', { keywordCase: 'preserve' })).toBe('Select\n  a\nFrom\n  t');
  });

  it('関数と型の名前もキーワードと同じ書き方にそろえる', () => {
    expect(format('select count(*), cast(a as varchar(10)) from t')).toBe('SELECT\n  COUNT(*),\n  CAST(a AS VARCHAR(10))\nFROM\n  t');
  });

  it('字下げの幅を空白 4 つとタブにできる', () => {
    expect(format('select a from t', { indent: '4' })).toBe('SELECT\n    a\nFROM\n    t');
    expect(format('select a from t', { indent: 'tab' })).toBe('SELECT\n\ta\nFROM\n\tt');
  });

  it('副問い合わせを字下げし、文と文の間に空の行を入れる', () => {
    expect(format('select * from t where a in (select b from u); delete from t')).toBe(
      'SELECT\n  *\nFROM\n  t\nWHERE\n  a IN (\n    SELECT\n      b\n    FROM\n      u\n  );\n\nDELETE FROM t',
    );
  });

  it('日本語の表名・列名をそのまま残す', () => {
    expect(format('select 社員.氏名, "部署 名" from 社員 where 社員.年齢 >= 30')).toBe(
      'SELECT\n  社員.氏名,\n  "部署 名"\nFROM\n  社員\nWHERE\n  社員.年齢 >= 30',
    );
  });

  it('文字列とコメントの中のキーワードは変えない', () => {
    const output = format("select 'select from where' as s from t -- where from コメント\n/* order by */ where a = 1");
    expect(output).toContain("'select from where'");
    expect(output).toContain('-- where from コメント');
    expect(output).toContain('/* order by */');
  });

  it('MyBatis の #{...} と ${...}、JDBC の ?、名前付きの :name を崩さない', () => {
    const output = format('select * from ${tableName} where id = #{user.id, jdbcType=INTEGER} and a = ? and b = :name');
    expect(output).toBe('SELECT\n  *\nFROM\n  ${tableName}\nWHERE\n  id = #{user.id, jdbcType=INTEGER}\n  AND a = ?\n  AND b = :name');
  });

  it('空の入力は空のまま返す', () => {
    expect(run('')).toEqual({ ok: true, output: '' });
    expect(run('  \n ')).toEqual({ ok: true, output: '' });
  });
});

describe('方言', () => {
  it('PostgreSQL: :: の型変換、$1、->> を崩さない', () => {
    expect(format("select a::int, b->>'k' from t where c = $1 and d = :n", { dialect: 'postgresql' })).toBe(
      "SELECT\n  a::INT,\n  b ->> 'k'\nFROM\n  t\nWHERE\n  c = $1\n  AND d = :n",
    );
  });

  it('PostgreSQL: $$ で囲んだ文字列の中の ; で文を分けない', () => {
    expect(format('select $$a; select b$$ from t', { dialect: 'postgresql', mode: 'minify' })).toBe('SELECT $$a; select b$$ FROM t');
  });

  it('MySQL: バッククォートの名前、# のコメント、LIMIT', () => {
    expect(format('select `列` from `表` where x = 1 # メモ\nlimit 10', { dialect: 'mysql' })).toBe(
      'SELECT\n  `列`\nFROM\n  `表`\nWHERE\n  x = 1 # メモ\nLIMIT\n  10',
    );
  });

  it("Oracle: :1 と :name のバインド変数、q'[...]' の文字列", () => {
    expect(format("select * from t where a = :1 and b = :nm and c = q'[it's]'", { dialect: 'plsql' })).toBe(
      "SELECT\n  *\nFROM\n  t\nWHERE\n  a = :1\n  AND b = :nm\n  AND c = q'[it's]'",
    );
  });

  it('Oracle: BEGIN〜END のブロックは字下げが粗いことを知らせる', () => {
    expect(run('begin update t set a = 1; end;', { dialect: 'plsql' }).notes?.join()).toContain('BEGIN〜END');
  });

  it('SQL Server: [ ] の名前、@変数、TOP', () => {
    expect(format('select top 10 [社員 名] from [dbo].[社員] where id = @id', { dialect: 'transactsql' })).toBe(
      'SELECT\n  TOP 10 [社員 名]\nFROM\n  [dbo].[社員]\nWHERE\n  id = @id',
    );
  });
});

describe('1 行に詰める', () => {
  it('改行と字下げを取り除き、かっこの内側の空白を詰める', () => {
    expect(format('select a,\n  b\nfrom t\nwhere a in (\n select x from u\n)', { mode: 'minify' })).toBe(
      'SELECT a, b FROM t WHERE a IN (SELECT x FROM u)',
    );
  });

  it('行コメントをブロックコメントにして、後ろの句を消さない', () => {
    expect(format('select a -- 名前\nfrom t', { mode: 'minify' })).toBe('SELECT a /* 名前 */ FROM t');
  });

  it('文字列の中の改行と空白は変えない', () => {
    expect(format("select 'a\n  b' from t", { mode: 'minify' })).toBe("SELECT 'a\n  b' FROM t");
  });
});

describe('MyBatis のログ', () => {
  const log = [
    '2026-12-01 10:00:00.123 DEBUG [main] c.e.mapper.UserMapper.select - ==>  Preparing: select * from 社員 where id = ? and 氏名 = ? and 入社日 >= ? and 退職 = ? and メモ = ? and 部署 is ?',
    "2026-12-01 10:00:00.124 DEBUG [main] c.e.mapper.UserMapper.select - ==> Parameters: 12(Long), 山田 '太郎'(String), 2024-04-01(Date), false(Boolean), a, b(String), null",
    '2026-12-01 10:00:00.130 DEBUG [main] c.e.mapper.UserMapper.select - <==      Total: 1',
  ].join('\n');

  it('? に値を入れる。引用符は型の印で決め、文字列の中の引用符は重ねる', () => {
    const result = run(log, { mode: 'minify' });
    expect(result.output).toBe(
      "SELECT * FROM 社員 WHERE id = 12 AND 氏名 = '山田 ''太郎''' AND 入社日 >= '2024-04-01' AND 退職 = FALSE AND メモ = 'a, b' AND 部署 IS NULL",
    );
    expect(result.warnings).toEqual([]);
    expect(result.notes?.join()).toContain('そのまま実行しないでください');
  });

  it('値を入れない設定では、SQL だけを取り出して ? を残す', () => {
    expect(format(log, { mode: 'minify', bindParams: false })).toBe(
      'SELECT * FROM 社員 WHERE id = ? AND 氏名 = ? AND 入社日 >= ? AND 退職 = ? AND メモ = ? AND 部署 IS ?',
    );
  });

  it('文字列の中の ? には値を入れない', () => {
    const input = "==>  Preparing: select '?' from t where a = ?\n==> Parameters: 1(Integer)";
    expect(format(input, { mode: 'minify' })).toBe("SELECT '?' FROM t WHERE a = 1");
  });

  it('? とパラメータの数が合わないときは知らせて、足りない所は ? のまま残す', () => {
    const result = run('==>  Preparing: select * from t where a = ? and b = ?\n==> Parameters: 1(Integer)', { mode: 'minify' });
    expect(result.output).toBe('SELECT * FROM t WHERE a = 1 AND b = ?');
    expect(result.warnings?.join()).toContain('? が 2 個に対して、パラメータが 1 個です');
  });

  it('複数の SQL を順に取り出す。Parameters の無い SQL は ? のまま出して知らせる', () => {
    const input = [
      '==>  Preparing: select a from t where id = ?',
      '==> Parameters: 1(Integer)',
      '==>  Preparing: update t set a = ? where id = ?',
    ].join('\n');
    const result = run(input, { mode: 'minify' });
    expect(result.output).toBe('SELECT a FROM t WHERE id = 1\nUPDATE t SET a = ? WHERE id = ?');
    expect(result.notes?.join()).toContain('3 行目の SQL は、Parameters の行が見つからなかった');
  });

  it('知らない型の印の値は、文字列として引用して知らせる', () => {
    const result = run('==>  Preparing: select * from t where a = ?\n==> Parameters: X1(MyEnum)', { mode: 'minify' });
    expect(result.output).toBe("SELECT * FROM t WHERE a = 'X1'");
    expect(result.notes?.join()).toContain('MyEnum');
  });
});

describe('読めない SQL', () => {
  it('元のまま返し、どこで読めなくなったかを行と列で知らせる', () => {
    const input = 'select a\nfrom t\nwhere (a = 1';
    const result = run(input);
    expect(result.output).toBe(input);
    expect(result.warnings).toEqual([expect.stringMatching(/^3 行 \d+ 列目で SQL として読めなくなった.*途中で終わっています/)]);
  });

  it('閉じていない引用符は、その場所を知らせる。英語のエラーの文は出さない', () => {
    const result = run("select a from t where b = 'abc");
    expect(result.output).toBe("select a from t where b = 'abc");
    const warning = result.warnings?.[0] ?? '';
    expect(warning).toMatch(/^1 行 27 列目（「'abc」の所）で/);
    expect(warning).not.toMatch(/Parse error|dialect/);
  });

  it('ログの SQL が読めないときは、何個目の SQL かを知らせる', () => {
    const result = run('==>  Preparing: select (( from t\n==> Parameters: ');
    expect(result.warnings?.[0]).toContain('1 個目の SQL（ログの 1 行目）の');
  });
});

describe('大きな入力', () => {
  it('上限に近い 90 万文字（約 1.5 MB）の SQL を、文の切れ目で分けて時間内に整形する', () => {
    const statement = "insert into 社員 (id, 氏名) values (1, '山田; 太郎');\n";
    const count = Math.ceil(900_000 / statement.length);
    const input = statement.repeat(count);
    const started = performance.now();
    const result = run(input, { mode: 'minify' });
    const elapsed = performance.now() - started;
    expect(result.output.startsWith("INSERT INTO 社員 (id, 氏名) VALUES (1, '山田; 太郎'); INSERT")).toBe(true);
    expect(result.output.match(/INSERT INTO/g)?.length).toBe(count);
    expect(result.warnings).toEqual([]);
    expect(result.notes?.join()).toContain('個に分けて整形しました');
    expect(elapsed).toBeLessThan(30_000);
    console.info(`sql-format: ${input.length.toLocaleString()} 文字を ${Math.round(elapsed)} ms で整形`);
  }, 60_000);

  it('100 万文字を超える入力は受け付けず、分けて貼るよう知らせる', () => {
    const result = tool.run('select 1;'.repeat(120_000), defaultOptions(tool.options));
    expect(result).toEqual({ ok: false, message: expect.stringContaining('分けて貼ってください') });
  });
});
