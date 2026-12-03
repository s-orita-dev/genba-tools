import { describe, expect, it } from 'vitest';
import { defaultOptions, type TextResult } from '../types';
import { tool } from './table-to-ddl';

const run = (input: string, options: Record<string, string> = {}) => tool.run(input, { ...defaultOptions(tool.options), tableName: 'm_customer', ...options });

function ok(result: TextResult) {
  if (!result.ok) throw new Error(result.message);
  return result;
}

const SHEET = [
  'No\t論理名\t物理名\tデータ型\t桁数\tNOT NULL\tPK\tデフォルト\t備考',
  '1\t顧客ID\tcustomer_id\tVARCHAR\t10\t○\t1\t\t',
  '2\t顧客名\tcustomer_name\tVARCHAR\t100\t○\t\t\t法人は会社名',
  '3\t与信限度額\tcredit_limit\tNUMBER\t12,2\t\t\t0\t',
  '4\t登録日時\tcreated_at\tTIMESTAMP\t\t○\t\tCURRENT_TIMESTAMP\t',
].join('\n');

describe('テーブル定義から DDL を作る', () => {
  it('空の入力では何も出さない', () => {
    expect(run('')).toEqual({ ok: true, output: '' });
  });

  it('PostgreSQL: CREATE TABLE と COMMENT ON を出す', () => {
    const result = ok(run(SHEET, { dialect: 'postgresql', tableLogical: '顧客マスタ' }));
    expect(result.output).toBe(
      [
        'CREATE TABLE m_customer (',
        '  customer_id   VARCHAR(10)   NOT NULL,',
        '  customer_name VARCHAR(100)  NOT NULL,',
        '  credit_limit  NUMERIC(12,2) DEFAULT 0,',
        '  created_at    TIMESTAMP     DEFAULT CURRENT_TIMESTAMP NOT NULL,',
        '  CONSTRAINT pk_m_customer PRIMARY KEY (customer_id)',
        ');',
        '',
        "COMMENT ON TABLE m_customer IS '顧客マスタ';",
        "COMMENT ON COLUMN m_customer.customer_id IS '顧客ID';",
        "COMMENT ON COLUMN m_customer.customer_name IS '顧客名';",
        "COMMENT ON COLUMN m_customer.credit_limit IS '与信限度額';",
        "COMMENT ON COLUMN m_customer.created_at IS '登録日時';",
      ].join('\n'),
    );
    expect(result.warnings).toEqual([]);
    expect(result.notes?.join('\n')).toContain('「データ型」は型');
    expect(result.notes?.join('\n')).toContain('NUMBER → NUMERIC（1 列）');
  });

  it('MySQL: 論理名は列の COMMENT に、テーブルの論理名は表の COMMENT に入れる', () => {
    const output = ok(run(SHEET, { dialect: 'mysql', tableLogical: '顧客マスタ' })).output;
    expect(output).toContain("  customer_id   VARCHAR(10)   NOT NULL COMMENT '顧客ID',");
    expect(output).toContain("  credit_limit  DECIMAL(12,2) DEFAULT 0 COMMENT '与信限度額',");
    expect(output).toContain(") COMMENT = '顧客マスタ';");
    expect(output).not.toContain('COMMENT ON');
  });

  it('Oracle: VARCHAR を VARCHAR2 に、現在日時を SYSTIMESTAMP にし、直したことを知らせる', () => {
    const result = ok(run(SHEET, { dialect: 'oracle' }));
    expect(result.output).toContain('  customer_id   VARCHAR2(10)  NOT NULL,');
    expect(result.output).toContain('  created_at    TIMESTAMP     DEFAULT SYSTIMESTAMP NOT NULL,');
    expect(result.output).toContain("COMMENT ON COLUMN m_customer.customer_id IS '顧客ID';");
    expect(result.notes?.join('\n')).toContain('VARCHAR → VARCHAR2（2 列）');
    expect(result.notes?.join('\n')).toContain('バイト数');
  });

  it('SQL Server: 論理名を MS_Description の拡張プロパティにする', () => {
    const output = ok(run(SHEET, { dialect: 'sqlserver', tableLogical: "顧客'マスタ" })).output;
    expect(output).toContain('  created_at    DATETIME2     DEFAULT CURRENT_TIMESTAMP NOT NULL,');
    expect(output).toContain(
      "EXEC sys.sp_addextendedproperty @name = N'MS_Description', @value = N'顧客''マスタ', @level0type = N'SCHEMA', @level0name = N'dbo', @level1type = N'TABLE', @level1name = N'm_customer';",
    );
    expect(output).toContain("@level2type = N'COLUMN', @level2name = N'customer_id';");
  });

  it('よくある別の見出し（項目名・カラム名・型・長さ・必須・主キー・初期値・説明）と、見出しの上の行を読む', () => {
    const input = [
      'テーブル定義書',
      'システム名\t販売管理',
      '項番\t項目名\tカラム名\t型\t長さ\t小数\t必須\t主キー\t初期値\t説明\t索引',
      '1\t受注番号\torder_no\t文字列\t10\t\t○\t1\t\t\tIX1',
      '2\t明細番号\tline_no\t整数\t\t\tY\t2\t\t\t',
      '3\t単価\tunit_price\tNUMBER\t10\t2\t\t\t\t税抜き\t',
    ].join('\n');
    const result = ok(run(input, { dialect: 'postgresql', comment: 'logical-remarks' }));
    expect(result.output).toContain('  order_no   VARCHAR(10)   NOT NULL,');
    expect(result.output).toContain('  line_no    INTEGER       NOT NULL,');
    expect(result.output).toContain('  unit_price NUMERIC(10,2),');
    expect(result.output).toContain('PRIMARY KEY (order_no, line_no)');
    expect(result.output).toContain("COMMENT ON COLUMN m_customer.unit_price IS '単価（税抜き）';");
    const notes = result.notes?.join('\n') ?? '';
    expect(notes).toContain('「索引」');
    expect(notes).toContain('見出しより上の 2 行は読み飛ばしました');
  });

  it('主キーの順番の数字に従って並べ、主キーの列は NOT NULL にする', () => {
    const input = ['物理名\t型\tPK', 'b\tINT\t2', 'a\tINT\t1'].join('\n');
    const output = ok(run(input)).output;
    expect(output).toContain('PRIMARY KEY (a, b)');
    expect(output).toContain('  b INT NOT NULL,');
  });

  it('NULL 可の列は、印の無い列を NOT NULL にする', () => {
    const input = ['カラム名\tデータ型\tNULL可', 'a\tDATE\t○', 'b\tDATE\t'].join('\n');
    const output = ok(run(input)).output;
    expect(output).toContain('  a DATE,');
    expect(output).toContain('  b DATE NOT NULL');
  });

  it('予約語と日本語の名前は方言の書き方で囲み、値の中の引用符はエスケープする', () => {
    const input = ['物理名\t論理名\t型\t桁\tデフォルト', "user\t利用者の'名前'\tVARCHAR\t20\tO'Reilly", '備考欄\t備考\tVARCHAR\t200\t'].join('\n');
    const pg = ok(run(input, { dialect: 'postgresql' })).output;
    expect(pg).toContain(`  "user"   VARCHAR(20)  DEFAULT 'O''Reilly',`);
    expect(pg).toContain(`COMMENT ON COLUMN m_customer."user" IS '利用者の''名前''';`);
    expect(ok(run(input, { dialect: 'mysql' })).output).toContain('`備考欄`');
    expect(ok(run(input, { dialect: 'sqlserver' })).output).toContain('[user]');
  });

  it('論理名の中の改行は空白にして、COMMENT を 1 つの文字列に収める', () => {
    const input = ['物理名\t論理名\t型', 'a\t"1行目\n2行目"\tDATE'].join('\n');
    expect(ok(run(input, { dialect: 'oracle' })).output).toContain("COMMENT ON COLUMN m_customer.a IS '1行目 2行目';");
  });

  it('VARCHAR2(20 CHAR) と型の欄の括弧の桁を読み、Oracle 以外では CHAR を外す', () => {
    const input = ['物理名\t型', 'a\tVARCHAR2(20 CHAR)', 'b\tNUMBER(10, 2)', 'c\tVARCHAR(MAX)'].join('\n');
    expect(ok(run(input, { dialect: 'oracle' })).output).toContain('a VARCHAR2(20 CHAR)');
    const pg = ok(run(input, { dialect: 'postgresql' })).output;
    expect(pg).toContain('a VARCHAR(20)');
    expect(pg).toContain('b NUMERIC(10,2)');
    expect(pg).toContain('c TEXT');
  });

  it('知らない型・型が空・桁が無い・読めない印・名前の重複を知らせる', () => {
    const input = ['物理名\t型\t桁\t必須', 'a\tGEOMETRY\t\t', 'b\t\t\t', 'c\tVARCHAR\t\t?', 'a\tINT\t\t'].join('\n');
    const result = ok(run(input, { dialect: 'oracle' }));
    const warnings = result.warnings?.join('\n') ?? '';
    expect(warnings).toContain('「GEOMETRY」は知らない型');
    expect(warnings).toContain('b に型がありません');
    expect(warnings).toContain('VARCHAR に桁がありません');
    expect(warnings).toContain('NULL の印「?」');
    expect(warnings).toContain('同じ名前です');
  });

  it('CSV と Markdown の表も読む', () => {
    const csv = ['物理名,型,桁', 'price,NUMBER,"10,2"'].join('\n');
    expect(ok(run(csv, { dialect: 'postgresql' })).output).toContain('price NUMERIC(10,2)');
    const md = ['| 物理名 | 型 | 桁 |', '|---|---|---|', '| price | NUMBER | 10,2 |'].join('\n');
    const result = ok(run(md, { dialect: 'postgresql' }));
    expect(result.output).toContain('price NUMERIC(10,2)');
    expect(result.notes?.[0]).toContain('Markdown');
  });

  it('見出しが無ければ、何を貼ればよいかを返す', () => {
    const result = run('a\tb\nc\td');
    expect(result.ok).toBe(false);
  });

  it('テーブルの物理名が空なら知らせる', () => {
    const result = ok(run(SHEET, { tableName: '' }));
    expect(result.output).toContain('CREATE TABLE table_name (');
    expect(result.warnings?.join('\n')).toContain('テーブルの物理名が空');
  });

  it('1 万行の定義でも固まらない', () => {
    const rows = ['物理名\t型\t桁', ...Array.from({ length: 10000 }, (_, i) => `col_${i}\tVARCHAR\t10`)].join('\n');
    const started = performance.now();
    const result = ok(run(rows));
    expect(performance.now() - started).toBeLessThan(15_000);
    expect(result.output.split('\n').length).toBeGreaterThan(10000);
  });
});
