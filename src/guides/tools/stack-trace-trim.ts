import type { Guide } from '../types';

export const guide: Guide = {
  scenes: [
    'Spring Boot のアプリケーションで出た 200 行の例外のうち、自社のコードの行と Caused by だけを障害報告のチケットに貼りたいとき。',
    'バッチの Python のトレースバックで、pandas などのライブラリの行に埋もれた、自分のスクリプトの行を探したいとき。',
    '.NET の日本語の環境で出た「場所 … 行 42」のスタックトレースを、協力会社に送る前に短くしたいとき。',
  ],
  steps: [
    'スタックトレースを、前後のログの行ごと貼ります。',
    '畳む行を選びます。自分のコード以外をすべて畳むときは、自分のコードの名前の前置き（com.example など）を入れます。',
    '例外の起きた所のフレームを残すかを選びます。',
    '結果の下の備考で、何行を何か所に畳んだかを確かめます。',
  ],
  examples: [
    {
      title: 'Spring Boot の Java の例外',
      input: [
        'java.lang.NumberFormatException: For input string: "１２"',
        '\tat java.base/java.lang.NumberFormatException.forInputString(NumberFormatException.java:67)',
        '\tat java.base/java.lang.Integer.parseInt(Integer.java:662)',
        '\tat com.example.order.OrderController.create(OrderController.java:58)',
        '\tat com.example.order.OrderController$$SpringCGLIB$$0.create(<generated>)',
        '\tat org.springframework.web.method.support.InvocableHandlerMethod.doInvoke(InvocableHandlerMethod.java:255)',
        '\tat org.apache.catalina.core.ApplicationFilterChain.doFilter(ApplicationFilterChain.java:166)',
        'Caused by: java.lang.IllegalStateException: 在庫の引当に失敗しました',
        '\tat com.example.stock.StockService.reserve(StockService.java:31)',
        '\t... 23 more',
      ].join('\n'),
      note: 'Spring の代理クラス（$$SpringCGLIB$$）と Spring・Tomcat の 3 行が「… 3 行（フレームワーク）」になります。例外の名前、Caused by、「... 23 more」は残ります。',
    },
    {
      title: 'Python のトレースバック',
      input: [
        'Traceback (most recent call last):',
        '  File "/app/batch/import_csv.py", line 41, in main',
        '    rows = load(path)',
        '  File "/app/batch/import_csv.py", line 18, in load',
        '    return pd.read_csv(path, encoding="utf-8")',
        '  File "/usr/local/lib/python3.12/site-packages/pandas/io/parsers/readers.py", line 1026, in read_csv',
        '    return _read(filepath_or_buffer, kwds)',
        '  File "/usr/local/lib/python3.12/site-packages/pandas/io/parsers/readers.py", line 620, in _read',
        '    parser = TextFileReader(filepath_or_buffer, **kwds)',
        "UnicodeDecodeError: 'utf-8' codec can't decode byte 0x82 in position 0: invalid start byte",
      ].join('\n'),
      note: 'Python では最後のフレームが例外の起きた所なので、site-packages の最後の 1 つは残し、その前の 1 つをソースの行ごと畳みます。',
    },
    {
      title: '日本語の .NET のスタックトレース',
      input: [
        'System.InvalidOperationException: 接続が閉じています。',
        '   場所 System.Data.SqlClient.SqlCommand.ExecuteReader()',
        '   場所 Dapper.SqlMapper.QueryImpl[T](IDbConnection cnn)',
        '   場所 Example.Sales.OrderRepository.Find(Int32 id) 場所 C:\\src\\OrderRepository.cs:行 42',
        '--- 直前に例外がスローされた場所からのスタック トレースの終わり ---',
        '   場所 System.Runtime.ExceptionServices.ExceptionDispatchInfo.Throw()',
        '   場所 Example.Sales.OrderController.Get(Int32 id) 場所 C:\\src\\OrderController.cs:行 20',
      ].join('\n'),
      note: '非同期の区切りの行と、その下の System の行が 1 か所に畳まれます。Dapper の行は 1 行だけなので、畳まずに残ります。',
    },
  ],
  specs: [
    { item: '読める言語', detail: 'Java（Kotlin・Scala・Groovy の行も）、Python、JavaScript（Node.js）、C#（英語の at と日本語の「場所」）。' },
    {
      item: 'フレームワークの行',
      detail: 'Java は java.・jakarta.・org.springframework.・org.apache.catalina. などのパッケージと、Spring の代理クラス。C# は System.・Microsoft.・Dapper. など。Python は site-packages。JavaScript は node_modules と node: の行。',
    },
    { item: '必ず残す行', detail: '例外の名前とメッセージ、Caused by、「... 23 more」、ログの行など、フレームでない行はどの設定でも残します。' },
    { item: '例外の起きた所', detail: '残す設定では、Java・C#・JavaScript は続いたフレームの最初の 1 つ、Python は最後の 1 つを畳みません。' },
    { item: '畳む単位', detail: '続いた 2 行以上を「… 12 行（フレームワーク）」の 1 行にします。1 行だけなら畳みません。' },
    { item: '自分のコードの前置き', detail: 'カンマか空白で区切って複数書けます。行の名前に前置きを含むフレームは、フレームワークの名前に見えても残します。' },
  ],
  cautions: [
    '畳んだ行は結果に残りません。フレームワークの中で起きた不具合を調べるときは、元のスタックトレースも一緒に保存してください。',
    'フレームワークかどうかは、名前の前置きだけで決めます。社内の共通ライブラリが org.apache などの名前を使っていると畳まれるので、前置きの欄に入れてください。',
  ],
  entries: {
    shortest: {
      scene:
        '障害のチケットやチャット、AI への質問にスタックトレースを貼るとき、例外の起きた JDK の行も含めて、自分のコード以外のフレームワークの行をすべて畳みたいとき。',
      example: {
        title: 'JDK の中で起きた例外',
        input: [
          'java.time.format.DateTimeParseException: Text \'2024/04/01\' could not be parsed at index 4',
          '\tat java.base/java.time.format.DateTimeFormatter.parseResolved0(DateTimeFormatter.java:2108)',
          '\tat java.base/java.time.format.DateTimeFormatter.parse(DateTimeFormatter.java:2010)',
          '\tat java.base/java.time.LocalDate.parse(LocalDate.java:435)',
          '\tat com.example.batch.ImportJob.toDate(ImportJob.java:88)',
          '\tat com.example.batch.ImportJob.run(ImportJob.java:42)',
          '\tat org.springframework.batch.core.step.tasklet.TaskletStep.doExecute(TaskletStep.java:256)',
          '\tat org.springframework.batch.core.step.AbstractStep.execute(AbstractStep.java:229)',
        ].join('\n'),
        note: '先頭の JDK の 3 行も「… 3 行」の 1 行に畳むので、その次の行が自分のコードの ImportJob.toDate になります。',
      },
      points: [
        '例外の起きた JDK のメソッド（この例では DateTimeFormatter.parseResolved0）の行も消えます。メッセージだけで原因が分からないときは、最初の設定に戻して貼ってください。',
        '畳んだ所には行の数が残るので、受け取った人も、何行を省いたかは分かります。',
      ],
    },
  },
};
