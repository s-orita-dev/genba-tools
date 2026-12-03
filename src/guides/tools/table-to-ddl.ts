import type { Guide } from '../types';

// 入力例は Excel からコピーした形（タブ区切り）にする。読みやすさのため、行を配列で書いてタブでつなぐ。
const tsv = (rows: readonly (readonly string[])[]) => rows.map((row) => row.join('\t')).join('\n');

export const guide: Guide = {
  scenes: [
    'Excel のテーブル定義書が正本で、開発環境の DB に作る CREATE TABLE を手で書き写していて、桁や NOT NULL の写し間違いを無くしたいとき。',
    '定義書の論理名を、DB の COMMENT にも入れておきたいが、列の数が多くて COMMENT ON の文を手で書くのが追いつかないとき。',
    'Oracle 向けに書かれた定義書（VARCHAR2、NUMBER）から、PostgreSQL の検証環境のテーブルを作りたいとき。',
  ],
  steps: [
    'Excel の定義書で、見出しの行から最後の列の行までを選んでコピーし、貼ります。見出しより上の表題の行が混ざっていてもかまいません。',
    'データベースを選び、テーブルの物理名と論理名を入れます。',
    '結果の下の備考を読み、見出しをどの項目として読んだかを確かめます。',
    '赤い枠を読みます。型や桁が無い列、読めない印、名前の重複が出ます。',
  ],
  examples: [
    {
      title: '複合主キーとデフォルトのある定義',
      input: tsv([
        ['No', '論理名', '物理名', 'データ型', '桁数', 'NOT NULL', 'PK', 'デフォルト', '備考'],
        ['1', '受注番号', 'order_no', 'VARCHAR2', '10', '○', '1', '', ''],
        ['2', '明細番号', 'line_no', 'NUMBER', '3', '○', '2', '', ''],
        ['3', '単価', 'unit_price', 'NUMBER', '9,2', '', '', '0', '税抜'],
        ['4', '削除フラグ', 'deleted', 'BOOLEAN', '', '○', '', 'FALSE', ''],
      ]),
      options: { tableName: 't_order_detail', tableLogical: '受注明細' },
      note: 'PK の列の 1 と 2 が主キーの順番になります。VARCHAR2 は VARCHAR に、NUMBER は NUMERIC に直り、論理名は COMMENT ON の文になります。',
    },
    {
      title: '見出しの呼び方が違う定義書（NULL 可の列）',
      input: tsv([
        ['顧客マスタ', '', '', '', '', ''],
        ['項目名', 'カラム名', '型', '長さ', 'NULL可', '主キー'],
        ['顧客ID', 'customer_id', 'INTEGER', '', '', '○'],
        ['顧客名', 'name', 'VARCHAR', '100', '', ''],
        ['メモ', 'memo', 'VARCHAR', '', '○', ''],
        ['区分', 'kbn', 'CHAR', '1', 'x', ''],
      ]),
      options: { tableName: 'm_customer' },
      note: '「NULL可」の列は印の無い行を NOT NULL にします。「x」は印として読めないので NULL を許す形にし、赤い枠に出ます。',
    },
  ],
  specs: [
    { item: '読める表', detail: 'Excel からコピーしたタブ区切り、CSV、Markdown の表。見出しの行は、上から 30 行の中で、物理名か論理名と、型の見出しがある行を探します。' },
    {
      item: '見出しの呼び方',
      detail: '物理名（カラム名、列名、column など）、型（データ型、type など）、桁（桁数、長さ、サイズ）、小数（小数桁、scale）、必須（NOT NULL、NULL 可、NULL）、主キー（PK、キー）、デフォルト（初期値）、備考を見分けます。',
    },
    { item: '印', detail: '「○」「◯」「●」「Y」「有」「必須」などを印ありに、空や「×」「-」「N」「無」を印なしに読みます。主キーの列の数字は、主キーの中の順番です。' },
    { item: '型', detail: '選んだデータベースにある型はそのまま出し、無い型は近い型に直します。直した型は備考に出します。「文字列」「整数」「日付」のような日本語の型名も読みます。' },
    { item: '桁', detail: '「10」「10,2」「(10,2)」「MAX」「20 CHAR」を読みます。DATE のように桁を使わない型では、桁の列を読みません。' },
    { item: '名前の囲み', detail: '最初の設定では、予約語（user など）、日本語、記号を含む名前だけを、データベースの書き方（"…"、`…`、[…]）で囲みます。' },
  ],
  cautions: [
    'Oracle の DATE は時刻も持ちますが、PostgreSQL と MySQL では DATE（日付だけ）として出します。登録日時の列は、定義書の型を TIMESTAMP に直してから貼ってください。',
    '外部キー、索引、CHECK 制約は作りません。主キーだけです。',
    '読めない印や桁は、印なし・桁なしとして扱います。赤い枠に出た行は、定義書の書き方を確かめてください。',
  ],
  entries: {
    mysql: {
      scene:
        'MySQL・MariaDB の開発環境に、Excel の定義書どおりのテーブルを作るとき。論理名は列ごとの COMMENT に、テーブルの論理名は表の COMMENT に入れます。',
      example: {
        title: '日本語の物理名と、桁の無い DECIMAL',
        input: tsv([
          ['論理名', '物理名', '型', '桁', '必須', 'PK'],
          ['社員番号', '社員番号', 'CHAR', '6', '○', '○'],
          ['氏名', '氏名', 'NVARCHAR', '50', '○', ''],
          ['ユーザー', 'user', 'VARCHAR', '20', '', ''],
          ['金額', 'amount', 'DECIMAL', '', '', ''],
        ]),
        options: { tableName: 'm_emp', tableLogical: '社員' },
        note: '日本語の名前と予約語の user は ` で囲みます。NVARCHAR は VARCHAR に直り、桁の無い DECIMAL は赤い枠に出ます。',
      },
      points: [
        '桁の無い DECIMAL は、MySQL では小数を持たない DECIMAL(10,0) になります。金額の列は桁と小数を定義書に書いてください。',
        'TIMESTAMP、DATETIME、BOOLEAN は MySQL にある型なので、書かれたとおりに出します。PostgreSQL の TIMESTAMPTZ は DATETIME に直します。',
      ],
    },
    oracle: {
      scene:
        'Oracle の業務システムのテーブルを、定義書から作り直すとき。VARCHAR は VARCHAR2 に、INTEGER は NUMBER(10) に直し、論理名は COMMENT ON の文にします。',
      example: {
        title: 'TIME と日本語の物理名を含む定義',
        input: tsv([
          ['論理名', '物理名', '型', '桁', '必須', 'PK'],
          ['社員番号', '社員番号', 'CHAR', '6', '○', '○'],
          ['開始時刻', 'start_time', 'TIME', '', '', ''],
          ['ユーザー', 'user', 'VARCHAR', '20', '', ''],
          ['在籍', 'active', 'BOOLEAN', '', '○', ''],
        ]),
        options: { tableName: 'M_EMP' },
        note: 'TIME は DATE に、BOOLEAN は NUMBER(1) に直ります。テーブル名が大文字なので、主キーの名前も PK_M_EMP になります。',
      },
      points: [
        'VARCHAR2 と CHAR の桁は、普通はバイト数です。日本語を文字数で数えるなら、桁の欄に「20 CHAR」と書いてください。',
        '"社員番号" のように囲んだ名前は、SQL で使うときも同じように囲んで書く必要があります。',
        'Oracle に TIME の型は無いので DATE にし、赤い枠で知らせます。日付の部分は使いません。',
      ],
    },
    sqlserver: {
      scene:
        'SQL Server のデータベースに定義書のテーブルを作り、SSMS や ER 図のツールで論理名が見えるようにしたいとき。論理名は MS_Description の拡張プロパティとして付けます。',
      example: {
        title: 'スキーマ付きのテーブル名',
        input: tsv([
          ['論理名', '物理名', '型', '桁', '必須', 'PK'],
          ['社員番号', 'emp_no', 'CHAR', '6', '○', '○'],
          ['氏名', 'emp_name', 'NVARCHAR', '50', '○', ''],
          ['備考', 'note', 'VARCHAR', 'MAX', '', ''],
        ]),
        options: { tableName: 'hr.m_emp', tableLogical: '社員' },
        note: 'sp_addextendedproperty の @level0name が hr になります。VARCHAR の桁の MAX は VARCHAR(MAX) のまま出します。',
      },
      points: [
        'テーブル名にスキーマを書かないと、説明は dbo のテーブルに付けます。',
        '日本語の名前と予約語は [ ] で囲みます。',
      ],
    },
  },
};
