import { describe, expect, it } from 'vitest';
import { defaultOptions, type OptionValues } from '../types';
import { tool } from './stack-trace-trim';

function trim(input: string, overrides: OptionValues = {}): { output: string; notes: readonly string[] } {
  const result = tool.run(input, { ...defaultOptions(tool.options), ...overrides });
  if (!result.ok) throw new Error(result.message);
  return { output: result.output, notes: result.notes ?? [] };
}

const JAVA = [
  'org.springframework.web.util.NestedServletException: Request processing failed; nested exception is java.lang.IllegalStateException: 在庫がありません',
  '\tat org.springframework.web.servlet.FrameworkServlet.processRequest(FrameworkServlet.java:1014)',
  '\tat org.springframework.web.servlet.FrameworkServlet.doPost(FrameworkServlet.java:909)',
  '\tat javax.servlet.http.HttpServlet.service(HttpServlet.java:681)',
  '\tat org.apache.catalina.core.ApplicationFilterChain.doFilter(ApplicationFilterChain.java:166)',
  '\tat java.base/java.lang.Thread.run(Thread.java:833)',
  'Caused by: java.lang.IllegalStateException: 在庫がありません',
  '\tat com.example.order.StockService.reserve(StockService.java:88)',
  '\tat com.example.order.OrderService.place(OrderService.java:42)',
  '\tat com.example.order.OrderService$$EnhancerBySpringCGLIB$$5f1a.place(<generated>)',
  '\tat java.base/jdk.internal.reflect.NativeMethodAccessorImpl.invoke0(Native Method)',
  '\tat java.base/java.lang.reflect.Method.invoke(Method.java:568)',
  '\tat org.springframework.aop.support.AopUtils.invokeJoinpointUsingReflection(AopUtils.java:344) ~[spring-aop-5.3.20.jar:5.3.20]',
  '\tat app//com.example.order.OrderController.post(OrderController.java:30)',
  '\t... 23 more',
].join('\n');

describe('Java', () => {
  it('フレームワークの行を畳み、例外の名前とメッセージ、Caused by、... more を残す', () => {
    const { output, notes } = trim(JAVA);
    expect(output.split('\n')).toEqual([
      JAVA.split('\n')[0],
      '\tat org.springframework.web.servlet.FrameworkServlet.processRequest(FrameworkServlet.java:1014)',
      '\t… 4 行（フレームワーク）',
      'Caused by: java.lang.IllegalStateException: 在庫がありません',
      '\tat com.example.order.StockService.reserve(StockService.java:88)',
      '\tat com.example.order.OrderService.place(OrderService.java:42)',
      '\t… 4 行（フレームワーク）',
      '\tat app//com.example.order.OrderController.post(OrderController.java:30)',
      '\t... 23 more',
    ]);
    expect(notes.join()).toContain('Java のスタックトレースとして読み、フレームワークの行を 2 か所、合わせて 8 行畳みました（15 行 → 9 行）');
  });

  it('例外の起きた所を残さない設定では、最初のフレームも畳む', () => {
    expect(trim(JAVA, { keepFirst: false }).output.split('\n')[1]).toBe('\t… 5 行（フレームワーク）');
  });

  it('自分のコードの前置きを入れると、それ以外の行を畳み、前置きに合う行は残す', () => {
    const input = [
      'java.lang.NullPointerException',
      '\tat com.example.app.Main.run(Main.java:5)',
      '\tat org.apache.commons.lang3.Validate.notNull(Validate.java:10)',
      '\tat com.google.common.base.Preconditions.check(Preconditions.java:20)',
      '\tat com.example.app.Main.main(Main.java:3)',
    ].join('\n');
    expect(trim(input).output).toBe(input);
    expect(trim(input, { mode: 'own', own: 'com.example' }).output.split('\n')).toEqual([
      'java.lang.NullPointerException',
      '\tat com.example.app.Main.run(Main.java:5)',
      '\t… 2 行（自分のコード以外）',
      '\tat com.example.app.Main.main(Main.java:3)',
    ]);
  });

  it('前置きが空のまま自分のコード以外を選ぶと、フレームワークだけを畳んで知らせる', () => {
    expect(trim(JAVA, { mode: 'own' }).notes.join()).toContain('前置きが空なので');
  });

  it('前置きに合う行は、フレームワークの名前に見えても残す', () => {
    const input = 'E\n\tat org.springframework.custom.Mine.a(Mine.java:1)\n\tat org.springframework.Other.b(Other.java:2)\n\tat org.springframework.Other.c(Other.java:3)';
    expect(trim(input, { own: 'org.springframework.custom', keepFirst: false }).output).toBe(
      'E\n\tat org.springframework.custom.Mine.a(Mine.java:1)\n\t… 2 行（フレームワーク）',
    );
  });
});

describe('ほかの言語', () => {
  it('Python は site-packages の行を畳み、ソースの行も一緒に畳む。例外の起きた所は最後のフレーム', () => {
    const input = [
      'Traceback (most recent call last):',
      '  File "/app/main.py", line 10, in <module>',
      '    main()',
      '  File "/usr/lib/python3.11/site-packages/django/core/handlers.py", line 47, in inner',
      '    response = get_response(request)',
      '  File "/usr/lib/python3.11/site-packages/django/core/base.py", line 181, in _get_response',
      '    response = wrapped(request)',
      '  File "/usr/lib/python3.11/site-packages/requests/api.py", line 59, in get',
      '    raise ValueError("不正な値")',
      '          ^^^^^^^^^^^^^^^^^^^^',
      'ValueError: 不正な値',
    ].join('\n');
    const { output, notes } = trim(input);
    expect(output.split('\n')).toEqual([
      'Traceback (most recent call last):',
      '  File "/app/main.py", line 10, in <module>',
      '    main()',
      '  … 4 行（フレームワーク）',
      '  File "/usr/lib/python3.11/site-packages/requests/api.py", line 59, in get',
      '    raise ValueError("不正な値")',
      '          ^^^^^^^^^^^^^^^^^^^^',
      'ValueError: 不正な値',
    ]);
    expect(notes.join()).toContain('Python');
  });

  it('JavaScript は node_modules と node: の行を畳む', () => {
    const input = [
      'TypeError: Cannot read properties of undefined (reading \'id\')',
      '    at getUser (/app/src/user.js:12:20)',
      '    at Layer.handle [as handle_request] (/app/node_modules/express/lib/router/layer.js:95:5)',
      '    at next (/app/node_modules/express/lib/router/route.js:137:13)',
      '    at process.processTicksAndRejections (node:internal/process/task_queues:95:5)',
      '    at async main (/app/src/index.js:5:3)',
    ].join('\n');
    expect(trim(input).output.split('\n')).toEqual([
      'TypeError: Cannot read properties of undefined (reading \'id\')',
      '    at getUser (/app/src/user.js:12:20)',
      '    … 3 行（フレームワーク）',
      '    at async main (/app/src/index.js:5:3)',
    ]);
  });

  it('C# は System と Microsoft の行と、非同期の区切りの行を畳み、日本語の「場所」も読む', () => {
    const input = [
      'System.InvalidOperationException: 注文が見つかりません',
      '   場所 MyApp.Orders.OrderService.Find(Int32 id) 場所 C:\\src\\OrderService.cs:行 42',
      '   at System.Runtime.ExceptionServices.ExceptionDispatchInfo.Throw()',
      '--- End of stack trace from previous location ---',
      '   at Microsoft.AspNetCore.Mvc.Infrastructure.ActionMethodExecutor.Execute(IActionResultTypeMapper mapper)',
      '   at MyApp.Program.Main(String[] args) in C:\\src\\Program.cs:line 10',
    ].join('\r\n');
    const { output, notes } = trim(input);
    expect(output.split('\n')).toEqual([
      'System.InvalidOperationException: 注文が見つかりません',
      '   場所 MyApp.Orders.OrderService.Find(Int32 id) 場所 C:\\src\\OrderService.cs:行 42',
      '   … 3 行（フレームワーク）',
      '   at MyApp.Program.Main(String[] args) in C:\\src\\Program.cs:line 10',
    ]);
    expect(notes.join()).toContain('C#');
  });
});

describe('境界', () => {
  it('1 行だけのフレームワークの行は、畳まずに残す', () => {
    const input = 'E\n\tat com.example.A.a(A.java:1)\n\tat org.springframework.B.b(B.java:2)\n\tat com.example.C.c(C.java:3)';
    expect(trim(input).output).toBe(input);
  });

  it('スタックトレースが無ければ、そのまま返して知らせる', () => {
    const { output, notes } = trim('ただのログ\nERROR 接続できません');
    expect(output).toBe('ただのログ\nERROR 接続できません');
    expect(notes.join()).toContain('見つからない');
  });

  it('空の入力は空のまま返す', () => {
    expect(trim('').output).toBe('');
  });

  it('数 MB のログでも固まらない', () => {
    const big = Array.from({ length: 3000 }, () => JAVA).join('\n');
    expect(big.length).toBeGreaterThan(2_000_000);
    const started = performance.now();
    const { output } = trim(big);
    expect(output.split('\n')).toHaveLength(9 * 3000);
    expect(performance.now() - started).toBeLessThan(15_000);
  });
});
