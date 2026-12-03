import { optBoolean, optString, type OptionValues, type TextResult, type TextTool } from '../types';

// スタックトレースの「フレーム」（at … や File "…" の行）のうち、フレームワークの行を「… 12 行（フレームワーク）」に畳む。
// フレーム以外の行（例外の名前とメッセージ、Caused by、... 23 more、ログの行）は、どの設定でも必ず残す。

type Lang = 'java' | 'python' | 'js' | 'csharp';

const LANG_NAME: Readonly<Record<Lang, string>> = { java: 'Java', python: 'Python', js: 'JavaScript', csharp: 'C#' };

/** 行のまとまり。Python のフレームは「File …」の行と、その下のソースの行で 1 つ。 */
interface Unit {
  lines: string[];
  kind: 'frame' | 'noise' | 'text';
  lang?: Lang;
  /** フレームの中身（at や File を除いた部分）。フレームワークかどうかの判定に使う。 */
  body: string;
}

// Java: at com.example.Foo.bar(Foo.java:12)。Java 9 以降はモジュール名（java.base/）やクラスローダー名（app//）が前に付く。
// logback は後ろに ~[spring-core.jar:5.3.1] を付ける。
const JAVA_FRAME = /^\s*at\s+([^\s(]+)\(([^()]*\.(?:java|kt|kts|scala|groovy|clj)(?::\d+)?|Native Method|Unknown Source|<generated>)\)\s*(?:~?\[[^\]]*\])?\s*$/;
// JavaScript: at fn (file.js:10:5)、at file.js:10:5、at async fn (node:internal/…)
const JS_FRAME = /^\s*at\s+(.*(?::\d+:\d+\)?|\(native\)|<anonymous>\)?))\s*$/;
// C#: at Ns.Class.Method(String s) in C:\src\Foo.cs:line 42。日本語の .NET では「場所」「行」になる。
const CSHARP_FRAME = /^\s*(?:at|場所)\s+([\w.`<>[\]+|$,]+\(.*\))(?:\s+(?:in|場所)\s+.*:(?:line|行)\s+\d+)?\s*$/;
// Python: File "/app/main.py", line 10, in handler
const PYTHON_FRAME = /^(\s*)File\s+"([^"]*)",\s+line\s+\d+(?:,\s+in\s+.*)?\s*$/;
// C# の非同期の区切り。フレームと一緒に畳む。
const CSHARP_NOISE = /^\s*---\s*(?:End of stack trace from previous location.*|直前に例外がスローされた場所からのスタック トレースの終わり)\s*---\s*$/;

// Java のフレームワーク。パッケージ名の前置きで見分ける。JDK そのもの（java. など）も、利用者の調べたい所ではないので畳む。
const JAVA_FRAMEWORK = [
  'java.', 'javax.', 'jakarta.', 'jdk.', 'sun.', 'com.sun.', 'kotlin.', 'kotlinx.', 'scala.', 'groovy.',
  'org.springframework.', 'org.apache.catalina.', 'org.apache.tomcat.', 'org.apache.coyote.', 'org.apache.struts',
  'org.apache.ibatis.', 'org.mybatis.', 'org.hibernate.', 'org.eclipse.jetty.', 'io.undertow.', 'io.netty.',
  'reactor.', 'org.glassfish.', 'org.jboss.', 'com.fasterxml.jackson.', 'net.bytebuddy.', 'org.aspectj.',
  'org.junit.', 'junit.', 'org.mockito.', 'org.gradle.', 'org.apache.maven.', 'com.intellij.', 'org.codehaus.groovy.',
  'ch.qos.logback.', 'org.slf4j.', 'org.apache.logging.', 'com.zaxxer.hikari.', 'org.thymeleaf.', 'org.seasar.',
  'io.micrometer.', 'feign.', 'okhttp3.', 'retrofit2.',
];
// 自分のパッケージでも、Spring などが作る代理のクラスは中身が無いので畳む。
const JAVA_PROXY = /\$\$(?:EnhancerBySpringCGLIB|SpringCGLIB|FastClassBySpringCGLIB)\$\$|\$Proxy\d+|jdk\.proxy\d|<generated>/;
const CSHARP_FRAMEWORK = ['System.', 'Microsoft.', 'MS.Internal.', 'Newtonsoft.', 'Npgsql.', 'Dapper.', 'Castle.', 'Xunit.', 'NUnit.', 'lambda_method'];
const PYTHON_FRAMEWORK = /site-packages|dist-packages|<frozen |[\\/]lib[\\/]python\d|importlib/i;
const JS_FRAMEWORK = /node_modules|\bnode:|\(internal\/|^internal\/|webpack\/bootstrap/;

/** モジュール名やクラスローダー名（java.base/、app//）を外して、クラスの完全な名前にする。 */
function javaName(qualified: string): string {
  const slash = qualified.lastIndexOf('/');
  return slash === -1 ? qualified : qualified.slice(slash + 1);
}

function isFramework(unit: Unit): boolean {
  switch (unit.lang) {
    case 'java': {
      const name = javaName(unit.body);
      return JAVA_PROXY.test(unit.body) || JAVA_FRAMEWORK.some((p) => name.startsWith(p));
    }
    case 'csharp':
      return CSHARP_FRAMEWORK.some((p) => unit.body.startsWith(p));
    case 'python':
      return PYTHON_FRAMEWORK.test(unit.body);
    case 'js':
      return JS_FRAMEWORK.test(unit.body);
    default:
      return unit.kind === 'noise';
  }
}

const indentOf = (line: string) => /^\s*/.exec(line)?.[0] ?? '';

function toUnits(lines: readonly string[]): Unit[] {
  const units: Unit[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? '';
    const python = PYTHON_FRAME.exec(line);
    if (python) {
      // その下の、より深く字下げされた行（ソースの行と ^^^^ の印）を、同じフレームに入れる。
      const unit: Unit = { lines: [line], kind: 'frame', lang: 'python', body: python[2] ?? '' };
      const depth = (python[1] ?? '').length;
      while (i + 1 < lines.length) {
        const next = lines[i + 1] ?? '';
        if (next.trim() === '' || indentOf(next).length <= depth || PYTHON_FRAME.test(next)) break;
        unit.lines.push(next);
        i++;
      }
      units.push(unit);
      continue;
    }
    const java = JAVA_FRAME.exec(line);
    if (java) {
      units.push({ lines: [line], kind: 'frame', lang: 'java', body: java[1] ?? '' });
      continue;
    }
    const js = JS_FRAME.exec(line);
    if (js) {
      units.push({ lines: [line], kind: 'frame', lang: 'js', body: js[1] ?? '' });
      continue;
    }
    const csharp = CSHARP_FRAME.exec(line);
    if (csharp) {
      units.push({ lines: [line], kind: 'frame', lang: 'csharp', body: csharp[1] ?? '' });
      continue;
    }
    units.push({ lines: [line], kind: CSHARP_NOISE.test(line) ? 'noise' : 'text', body: line });
  }
  return units;
}

interface Settings {
  ownPrefixes: readonly string[];
  /** true なら、自分のコード以外をすべて畳む。false なら、フレームワークだけを畳む。 */
  ownOnly: boolean;
  keepFirst: boolean;
}

function isOwn(unit: Unit, prefixes: readonly string[]): boolean {
  const name = unit.lang === 'java' ? javaName(unit.body) : unit.body;
  return prefixes.some((p) => name.includes(p)) && !(unit.lang === 'java' && JAVA_PROXY.test(unit.body));
}

function foldable(unit: Unit, s: Settings): boolean {
  if (unit.kind === 'noise') return true;
  if (unit.kind !== 'frame') return false;
  if (isOwn(unit, s.ownPrefixes)) return false;
  return s.ownOnly || isFramework(unit);
}

function run(input: string, options: OptionValues): TextResult {
  if (input.trim() === '') return { ok: true, output: '' };
  const ownPrefixes = optString(options, 'own')
    .split(/[\s,、]+/)
    .filter((p) => p !== '');
  const notes: string[] = [];
  let ownOnly = optString(options, 'mode') === 'own';
  if (ownOnly && ownPrefixes.length === 0) {
    ownOnly = false;
    notes.push('自分のコードの名前の前置きが空なので、フレームワークの行だけを畳みました。前置き（com.example など）を入れると、それ以外の行も畳みます。');
  }
  const settings: Settings = { ownPrefixes, ownOnly, keepFirst: optBoolean(options, 'keepFirst') };
  const label = ownOnly ? '自分のコード以外' : 'フレームワーク';

  const sourceLines = input.split(/\r?\n/);
  const units = toUnits(sourceLines);
  const langs = new Set(units.flatMap((u) => (u.lang ? [u.lang] : [])));
  if (langs.size === 0) {
    return {
      ok: true,
      output: sourceLines.join('\n'),
      notes: ['スタックトレースの行（at … や File "…"）が見つからないので、そのまま返しました。'],
    };
  }

  // 例外ごとのフレームの並び（続いたフレームのまとまり）で、残すフレームを決める。
  // 例外の起きた所は、Python では並びの最後（most recent call last）、ほかの言語では最初にある。
  const keep = new Set<number>();
  if (settings.keepFirst) {
    let i = 0;
    while (i < units.length) {
      if (units[i]?.kind !== 'frame') {
        i++;
        continue;
      }
      const start = i;
      while (i < units.length && units[i]?.kind !== 'text') i++;
      const frames = Array.from({ length: i - start }, (_, k) => start + k).filter((k) => units[k]?.kind === 'frame');
      const target = units[start]?.lang === 'python' ? frames.at(-1) : frames[0];
      if (target !== undefined) keep.add(target);
    }
  }

  const out: string[] = [];
  let folded = 0;
  let places = 0;
  let run: Unit[] = [];
  const flush = () => {
    const count = run.reduce((n, u) => n + u.lines.length, 0);
    if (count >= 2) {
      out.push(`${indentOf(run[0]?.lines[0] ?? '')}… ${count} 行（${label}）`);
      folded += count;
      places++;
    } else {
      // 1 行だけなら、畳んでも短くならないので、そのまま出す。
      for (const u of run) out.push(...u.lines);
    }
    run = [];
  };
  units.forEach((unit, i) => {
    if (!keep.has(i) && foldable(unit, settings)) {
      run.push(unit);
      return;
    }
    flush();
    out.push(...unit.lines);
  });
  flush();

  const langText = [...langs].map((l) => LANG_NAME[l]).join('・');
  if (folded === 0) {
    notes.push(`${langText} のスタックトレースとして読みました。畳める行はありませんでした。`);
  } else {
    notes.push(`${langText} のスタックトレースとして読み、${label}の行を ${places} か所、合わせて ${folded} 行畳みました（${sourceLines.length} 行 → ${out.length} 行）。`);
  }
  return { ok: true, output: out.join('\n'), notes };
}

export const tool: TextTool = {
  slug: 'stack-trace-trim',
  name: 'スタックトレースを短くする',
  summary:
    'Java・Python・JavaScript・C# のスタックトレースから、Spring・Tomcat・node_modules・site-packages などの行を「… 12 行（フレームワーク）」に畳みます。例外の名前とメッセージ、Caused by は必ず残します。',
  category: 'dev',
  input: { label: 'スタックトレース', placeholder: 'java.lang.IllegalStateException: 在庫がありません\n\tat com.example.order.OrderService.reserve(OrderService.java:42)\n\tat org.springframework.aop…' },
  options: [
    {
      kind: 'select',
      id: 'mode',
      label: '畳む行',
      choices: [
        { value: 'framework', label: 'フレームワークの行' },
        { value: 'own', label: '自分のコード以外の行' },
      ],
      default: 'framework',
      note: '自分のコード以外を畳むには、下に前置きを入れてください。',
    },
    {
      kind: 'text',
      id: 'own',
      label: '自分のコードの名前の前置き',
      default: '',
      placeholder: 'com.example, jp.co.example',
      note: 'この前置きを含む行は、フレームワークの名前に見えても残します。カンマか空白で区切ります。',
    },
    { kind: 'checkbox', id: 'keepFirst', label: '例外の起きた所のフレームは畳まない', default: true },
  ],
  output: { label: '短くしたスタックトレース', fileName: 'stacktrace.txt' },
  run,
  entries: [
    {
      slug: 'fold-framework',
      title: 'スタックトレースの Spring や Tomcat の行を畳む',
      summary: 'フレームワークの行を「… 12 行（フレームワーク）」にまとめ、自分のコードの行と Caused by を読みやすくします。例外の起きた所のフレームは残します。',
      preset: { mode: 'framework', keepFirst: true },
    },
    {
      slug: 'shortest',
      title: 'スタックトレースをチケットや AI に貼れる長さにする',
      summary: '例外の起きた所も含めて、フレームワークの行をすべて畳みます。障害の報告やチャットに貼るときに、要らない行を減らします。',
      preset: { mode: 'framework', keepFirst: false },
    },
  ],
};
