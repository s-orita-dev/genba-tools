import type { Guide } from '../types';

export const guide: Guide = {
  scenes: [
    '保守を引き継いだシステムに ER 図が無く、DB から出した DDL しか無いとき。表どうしの関係を GitHub の README に図として残したいとき。',
    '基本設計のレビューで、DDL の変更（外部キーの追加など）が関係の線にどう表れるかを、変更前と変更後の図で見比べたいとき。',
    'Oracle や SQL Server の DDL に付いた論理名（COMMENT や拡張プロパティ）を、図の見出しに出して客先と確認したいとき。',
  ],
  steps: [
    'CREATE TABLE の文を、複数まとめて貼ります。ALTER TABLE や COMMENT ON の文が混ざっていてもかまいません。',
    '表の見出しを「論理名（物理名）」にするか「物理名だけ」にするかを選びます。',
    'Markdown に貼るなら「```mermaid で囲む」に印を付けたまま、Mermaid の文だけを受け付ける所に貼るなら印を外します。',
    '結果をコピーして、GitHub・GitLab の Markdown や、Mermaid を表示できるエディターに貼ります。この画面では図を描きません。',
  ],
  examples: [
    {
      title: 'REFERENCES と COMMENT ON の付いた 2 つの表',
      input:
        "CREATE TABLE m_customer (\n  customer_id VARCHAR(10) NOT NULL PRIMARY KEY,\n  customer_name VARCHAR(100) NOT NULL\n);\nCREATE TABLE t_order (\n  order_no VARCHAR(10) PRIMARY KEY,\n  customer_id VARCHAR(10) NOT NULL REFERENCES m_customer (customer_id),\n  amount NUMERIC(12,2)\n);\nCOMMENT ON TABLE m_customer IS '顧客マスタ';",
      note: 'FK の列が NOT NULL なので顧客の側は「1」、受注の側は「0 以上」の線です。NUMERIC(12,2) は、古い Mermaid でも読める NUMERIC(12-2) にします。',
    },
    {
      title: 'ALTER TABLE で足した外部キーと、入力に無い参照先',
      input:
        'CREATE TABLE t_order (\n  order_no INT NOT NULL,\n  PRIMARY KEY (order_no)\n);\nCREATE TABLE t_order_detail (\n  order_no INT NOT NULL,\n  line_no INT NOT NULL,\n  coupon_id INT NULL,\n  PRIMARY KEY (order_no, line_no)\n);\nALTER TABLE t_order_detail ADD FOREIGN KEY (order_no) REFERENCES t_order (order_no);\nALTER TABLE t_order_detail ADD FOREIGN KEY (coupon_id) REFERENCES m_coupon (coupon_id);',
      note: '主キーに含まれる order_no の関係は実線、NULL を許す coupon_id の関係は点線で「0 か 1」です。m_coupon は入力に無いことを知らせます。',
    },
    {
      title: '日本語の表の名前と、SQL Server の GO',
      input: 'CREATE TABLE 社員 (\n  社員番号 CHAR(6) PRIMARY KEY,\n  氏名 NVARCHAR(50) NOT NULL,\n  pk INT\n)\nGO\nCREATE INDEX ix_name ON 社員 (氏名)\nGO',
      note: '日本語の名前は table_1 や column_1 にし、元の名前を見出しと説明に残します。pk という列名は、キーの印と区別するため pk_ にします。',
    },
  ],
  specs: [
    { item: '読む文', detail: 'CREATE TABLE、ALTER TABLE … ADD（列・主キー・UNIQUE・外部キー）、COMMENT ON TABLE・COLUMN、MySQL の列の COMMENT と表の COMMENT=、SQL Server の sp_addextendedproperty（MS_Description）です。それ以外の文は読み飛ばし、種類と数を知らせます。' },
    { item: '文の区切り', detail: '; のほか、SQL Server の GO だけの行と、Oracle の / だけの行で区切ります。' },
    { item: 'キーの印', detail: '主キーの列に PK、外部キーの列に FK、主キーでない UNIQUE の列に UK を付けます。' },
    { item: '線の端', detail: 'FK の列が NOT NULL なら参照先は「1」、NULL を許すなら「0 か 1」です。FK の列が主キーか UNIQUE なら参照元は「0 か 1」、それ以外は「0 以上」です。' },
    { item: '線の種類', detail: 'FK の列が参照元の主キーに含まれるときは実線、それ以外は点線です。' },
    { item: '名前', detail: '英数字と _ 以外を含む名前は、Mermaid で読める名前に置き換えます。型の中のカンマは - に、空白は _ にします。' },
  ],
  cautions: [
    '表の見出しの別名（["顧客マスタ（m_customer）"] の形）は、Mermaid 10.5 より古いと読めません。図にならないときは、「表の見出し」を「物理名だけ」にしてください。',
    'CREATE TABLE より前にある ALTER TABLE は、表がまだ無いので飛ばします。DDL を表ごとのファイルから集めて貼るときは、CREATE TABLE を先に並べてください。',
    'ビュー、索引、トリガーは図に入りません。CHECK 制約や DEFAULT も読み飛ばします。',
  ],
  entries: {},
};
