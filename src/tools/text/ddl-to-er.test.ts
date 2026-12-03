import { describe, expect, it } from 'vitest';
import { defaultOptions, type OptionValue, type TextResult } from '../types';
import { tool } from './ddl-to-er';

const run = (input: string, options: Record<string, OptionValue> = {}) => tool.run(input, { ...defaultOptions(tool.options), ...options });

function ok(result: TextResult) {
  if (!result.ok) throw new Error(result.message);
  return result;
}

const PG = `
CREATE TABLE m_customer (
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

describe('DDL から ER 図を作る', () => {
  it('空の入力では何も出さない', () => {
    expect(run('')).toEqual({ ok: true, output: '' });
  });

  it('CREATE TABLE が無ければ、何を貼ればよいかを返す', () => {
    expect(run('SELECT 1;').ok).toBe(false);
  });

  it('PostgreSQL: 列・主キー・REFERENCES・COMMENT ON を読み、Markdown に貼れる形にする', () => {
    const result = ok(run(PG));
    expect(result.output).toBe(
      [
        '```mermaid',
        'erDiagram',
        '    m_customer["顧客マスタ（m_customer）"] {',
        '        VARCHAR(10) customer_id PK',
        '        VARCHAR(100) customer_name "顧客名"',
        '    }',
        '    t_order {',
        '        VARCHAR(10) order_no PK',
        '        VARCHAR(10) customer_id FK',
        '        NUMERIC(12-2) amount',
        '    }',
        '    m_customer ||..o{ t_order : "customer_id"',
        '```',
      ].join('\n'),
    );
    const notes = result.notes?.join('\n') ?? '';
    expect(notes).toContain('表 2 個、関係 1 本');
    expect(notes).toContain('GitHub');
  });

  it('囲みなし・物理名だけにもできる', () => {
    const output = ok(run(PG, { fence: false, title: 'physical' })).output;
    expect(output.startsWith('erDiagram\n    m_customer {')).toBe(true);
  });

  it('MySQL: 列の COMMENT と表の COMMENT=、UNIQUE KEY、表の制約の FOREIGN KEY を読む', () => {
    const sql = `
CREATE TABLE \`customer\` (
  \`id\` INT UNSIGNED NOT NULL AUTO_INCREMENT COMMENT '顧客ID',
  \`name\` VARCHAR(100) CHARACTER SET utf8mb4 NOT NULL DEFAULT 'NOT NULL' COMMENT 'it''s 名前',
  \`email\` VARCHAR(255) DEFAULT NULL,
  PRIMARY KEY (\`id\`),
  UNIQUE KEY \`uk_email\` (\`email\`),
  KEY \`idx_name\` (\`name\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='顧客';
CREATE TABLE orders (
  id INT NOT NULL,
  customer_id INT NULL,
  PRIMARY KEY (id),
  CONSTRAINT fk_cust FOREIGN KEY (customer_id) REFERENCES \`customer\` (\`id\`) ON DELETE SET NULL
);`;
    const output = ok(run(sql)).output;
    expect(output).toContain('customer["顧客（customer）"] {');
    expect(output).toContain(`INT_UNSIGNED id PK "顧客ID"`);
    expect(output).toContain(`VARCHAR(100) name "it's 名前"`);
    expect(output).toContain('VARCHAR(255) email UK');
    // customer_id は NULL を許すので、顧客の側は「0 か 1」。
    expect(output).toContain('customer |o..o{ orders : "fk_cust"');
  });

  it('ALTER TABLE の FOREIGN KEY を読み、FK が主キーに含まれる関係は実線にする', () => {
    const sql = `
CREATE TABLE "Order" (order_no CHAR(10) PRIMARY KEY);
CREATE TABLE order_detail (order_no CHAR(10) NOT NULL, line_no NUMBER(3) NOT NULL, CONSTRAINT pk PRIMARY KEY (order_no, line_no));
ALTER TABLE order_detail ADD CONSTRAINT fk_order FOREIGN KEY (order_no) REFERENCES "Order"(order_no);`;
    const output = ok(run(sql)).output;
    expect(output).toContain('Order ||--o{ order_detail : "fk_order"');
    expect(output).toContain('CHAR(10) order_no PK, FK');
  });

  it('FK の列が UNIQUE なら、参照元の側を「0 か 1」にする', () => {
    const sql = 'CREATE TABLE a (id INT PRIMARY KEY); CREATE TABLE b (a_id INT NOT NULL UNIQUE REFERENCES a(id));';
    expect(ok(run(sql)).output).toContain('a ||..o| b : "a_id"');
  });

  it('Oracle と SQL Server の区切り（/ と GO）と、拡張プロパティの説明を読む', () => {
    const sql = `CREATE TABLE emp (
  emp_id NUMBER(10) NOT NULL,
  dept_id NUMBER(10),
  CONSTRAINT pk_emp PRIMARY KEY (emp_id)
)
/
COMMENT ON COLUMN emp.emp_id IS '社員番号'
/
CREATE TABLE [dbo].[dept] ([dept_id] INT NOT NULL, CONSTRAINT [pk_dept] PRIMARY KEY CLUSTERED ([dept_id]))
GO
EXEC sys.sp_addextendedproperty @name = N'MS_Description', @value = N'部署', @level0type = N'SCHEMA', @level0name = N'dbo', @level1type = N'TABLE', @level1name = N'dept'
GO
ALTER TABLE emp ADD CONSTRAINT fk_dept FOREIGN KEY (dept_id) REFERENCES dept (dept_id)
GO`;
    const output = ok(run(sql)).output;
    expect(output).toContain('NUMBER(10) emp_id PK "社員番号"');
    expect(output).toContain('dept["部署（dept）"] {');
    expect(output).toContain('dept |o..o{ emp : "fk_dept"');
  });

  it('日本語の表と列の名前、pk という列名、説明の中の " を、Mermaid で読める形にする', () => {
    const sql = `CREATE TABLE "顧客" ("名前" VARCHAR(10), pk INT);
COMMENT ON COLUMN "顧客"."名前" IS '氏名"漢字"';`;
    const result = ok(run(sql));
    expect(result.output).toContain('table_1["顧客"] {');
    expect(result.output).toContain(`VARCHAR(10) column_1 "名前: 氏名'漢字'"`);
    expect(result.output).toContain('INT pk_ "pk"');
    expect(result.notes?.join('\n')).toContain('顧客 → table_1');
  });

  it('読めない文と、関係しない文を知らせる', () => {
    const sql = `CREATE TABLE a (id INT REFERENCES nowhere);
CREATE INDEX idx ON a (id);
INSERT INTO a VALUES (1);
CREATE TABLE broken AS SELECT 1;`;
    const result = ok(run(sql));
    expect(result.warnings?.join('\n')).toContain('CREATE TABLE broken');
    expect(result.warnings?.join('\n')).toContain('nowhere が入力にありません');
    expect(result.notes?.join('\n')).toContain('CREATE INDEX（1）、INSERT（1）');
  });

  it('1 万個の表でも固まらない', () => {
    const sql = Array.from({ length: 10000 }, (_, i) => `CREATE TABLE t${i} (id INT PRIMARY KEY, parent_id INT REFERENCES t${Math.max(0, i - 1)}(id));`).join('\n');
    const started = performance.now();
    const result = ok(run(sql));
    expect(performance.now() - started).toBeLessThan(15_000);
    expect(result.notes?.[0]).toContain('表 10000 個、関係 10000 本');
  });
});
