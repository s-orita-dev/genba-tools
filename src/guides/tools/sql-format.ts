import type { Guide } from '../types';

export const guide: Guide = {
  scenes: [
    '障害調査で、アプリケーションログに 1 行で出た SQL を読みたいが、本番のテーブル名や条件の値を外部の整形サイトに貼れないとき。',
    'MyBatis のログの「Preparing:」と「Parameters:」を突き合わせて、実際に発行された条件を確かめたいとき。',
    'レビューに出す SQL のキーワードを大文字にそろえ、字下げを統一してから設計書に貼りたいとき。',
  ],
  steps: [
    'SQL を貼ります。MyBatis のログは、前後のログの行ごと貼ってかまいません。',
    '使っているデータベースに合わせて「方言」を選びます。',
    'キーワードの大文字・小文字、出し方（字下げか 1 行か）、字下げの幅を選びます。',
    '結果の下の赤い枠を読みます。読めなかった所の行と列が出て、その部分は元のまま出ます。',
  ],
  examples: [
    {
      title: '日本語の列名と行コメントを含む 1 行の SQL',
      input:
        "select e.社員番号, e.氏名, d.部署名 from 社員 e left join 部署 d on e.部署コード = d.部署コード where e.退職日 is null and e.氏名 like '%山田%' -- 在籍者のみ\norder by e.社員番号",
      note: '句ごとに改行し、キーワードを大文字にします。文字列の「%山田%」と行コメントの中は変わりません。',
    },
    {
      title: 'MyBatis のログ（前後の行ごと）',
      input:
        "2026-12-03 10:15:02.123 DEBUG [main] EmpMapper.selectByDept - ==>  Preparing: SELECT id, name FROM emp WHERE dept_cd = ? AND hired_on >= ? AND note = ? AND deleted = ?\n2026-12-03 10:15:02.124 DEBUG [main] EmpMapper.selectByDept - ==> Parameters: A01(String), 2024-04-01(Date), O'Brien(String), false(Boolean)\n2026-12-03 10:15:02.130 DEBUG [main] EmpMapper.selectByDept - <==      Total: 3",
      note: '? に値が入ります。(String) と (Date) は引用符で囲み、「O\'Brien」の引用符は 2 つに重ねます。(Boolean) は囲みません。',
    },
    {
      title: '値の中に「, 」がある Parameters の行',
      input: '==>  Preparing: UPDATE emp SET name = ?, updated_at = ? WHERE id = ?\n==> Parameters: 山田, 太郎(String), null, 10(Long)',
      note: '「山田, 太郎」は 1 つの値として読み、型の印の無い null は NULL にします。',
    },
  ],
  specs: [
    { item: '方言', detail: '標準 SQL、PostgreSQL、MySQL、Oracle（PL/SQL）、SQL Server（T-SQL）。' },
    { item: 'プレースホルダー', detail: 'JDBC の ?、:name、MyBatis の #{...} と ${...} を 1 つの値として扱い、崩しません。PostgreSQL の $1、Oracle の :1、SQL Server の @name も読みます。' },
    {
      item: 'MyBatis のログ',
      detail: '「Preparing:」の行から SQL を、その次の「Parameters:」の行から値を取り出します。日時やロガーの名前などの前置きは問いません。ほかのログの行は出しません。',
    },
    {
      item: '値の入れ方',
      detail: 'Integer・Long・BigDecimal・Boolean などの数と真偽値は引用符を付けず、String・Date・Timestamp などは引用符で囲みます。知らない型の印は文字列として囲み、備考で知らせます。',
    },
    { item: '大きさ', detail: '1,000,000 文字まで。50,000 文字を超える SQL は、文の切れ目（;）で分けて整形します。' },
    { item: '読めない所', detail: '整形せずに元のまま出し、行と列を赤い枠で知らせます。知らせるのは 20 か所までです。' },
  ],
  cautions: [
    '? に値を入れた SQL は、読むための形です。日付の書き方や型の変換が実際の実行と違うことがあるので、そのまま実行しないでください。',
    '文法の誤りを確かめる道具ではありません。「select a, from t」のような SQL も、エラーを出さずに整形します。',
    'Oracle の方言では、「name」のようにキーワードと同じ列名も大文字になります。引用符で囲んでいない名前は大文字と小文字を区別しないので、動きは変わりません。',
  ],
  entries: {
    oracle: {
      scene:
        'Oracle の業務システムで、ログや AWR から取り出した SQL を読むとき。q\'[...]\' の文字列や :1・:name のバインド変数があると、標準 SQL の方言では途中で読めなくなります。',
      example: {
        title: 'q 引用の文字列とバインド変数',
        input: "select * from emp where name = q'[O'Brien]' and dept = :dept and id = :1",
        note: "q'[O'Brien]' は中の引用符ごと 1 つの文字列として残り、:dept と :1 も崩れません。",
      },
      points: [
        '同じ SQL を標準 SQL の方言で整形すると、q\'[ の所で読めなくなり、元のまま出ます。',
        'BEGIN〜END のブロック（PL/SQL）は整形しますが、字下げがそろわないことがあります。そのときは備考で知らせます。',
      ],
    },
    'sql-server': {
      scene:
        'SQL Server のジョブや SSMS の実行履歴から SQL を取り出して読むとき。[ ] で囲んだ空白入りの名前や @変数、TOP は、ほかの方言では読めずに元のまま出ます。',
      example: {
        title: '[ ] で囲んだ日本語の名前と TOP',
        input: 'select top 10 [社員 番号], [氏名] from [dbo].[社員] where [部署] = @dept order by [社員 番号] desc',
        note: '[社員 番号] は空白ごと 1 つの名前として残り、TOP 10 は SELECT の次の行に出ます。',
      },
      points: [
        '標準 SQL の方言のままだと、最初の [ の所で読めなくなります。赤い枠に 15 列目と出たら、方言を SQL Server に変えてください。',
        '@変数と :name は、どちらも 1 つの値として扱います。',
      ],
    },
    'one-line': {
      scene:
        '整形した SQL を Java や C# のソースの文字列に戻すときや、ログを grep で探すために 1 行の形に戻したいとき。改行と字下げを取り除き、句の間を空白 1 つにします。',
      example: {
        title: '行コメントとブロックコメントを含む SQL',
        input: "SELECT id,\n       name -- 氏名\n  FROM emp\n WHERE dept = 'A01' /* 部署 */\n   AND status IN ( 1, 2 )",
        note: '「-- 氏名」は「/* 氏名 */」になるので、後ろの FROM 句がコメントに飲み込まれません。「( 1, 2 )」の内側の空白も詰めます。',
      },
      points: [
        '行コメントの中に「*/」があるときは、/* */ で囲めないので、行コメントのまま改行を残します。',
        'キーワードは、1 行にするときも「キーワード」の設定に合わせて大文字か小文字にそろえます。',
      ],
    },
  },
};
