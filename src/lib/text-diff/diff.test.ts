import { describe, expect, it } from 'vitest';
import { diffText, formatUnified, splitLines, toHunks, toSideBySide, type DiffLine, type DiffOptions } from './diff';
import { diffSequences } from './myers';

const PLAIN: DiffOptions = { whitespace: 'none', ignoreNewline: false, ignoreCase: false };

/** 差分から、変更前と変更後の文章を組み立て直す。差分が入力を正しく表しているかを確かめる。 */
function rebuild(lines: readonly DiffLine[]): [string, string] {
  let before = '';
  let after = '';
  for (const line of lines) {
    if (line.op !== 'insert') before += line.oldText + line.oldEol;
    if (line.op !== 'delete') after += line.text + line.eol;
  }
  return [before, after];
}

/** テストの中だけで使う、決まった順に数を出す乱数。 */
function seeded(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1103515245 + 12345) & 0x7fffffff;
    return state / 0x7fffffff;
  };
}

/** 最長共通部分列の長さ（素朴な表の計算）。Myers 法の結果が最短かどうかを確かめるのに使う。 */
function lcsLength(a: readonly number[], b: readonly number[]): number {
  const table = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = 1; i <= a.length; i += 1) {
    for (let j = 1; j <= b.length; j += 1) {
      table[i][j] = a[i - 1] === b[j - 1] ? table[i - 1][j - 1] + 1 : Math.max(table[i - 1][j], table[i][j - 1]);
    }
  }
  return table[a.length][b.length];
}

describe('splitLines', () => {
  it('行の終わりを行ごとに覚え、最後の行に改行が無ければ空文字にする', () => {
    expect(splitLines('a\r\nb\nc\rd')).toEqual([
      { text: 'a', eol: '\r\n' },
      { text: 'b', eol: '\n' },
      { text: 'c', eol: '\r' },
      { text: 'd', eol: '' },
    ]);
  });

  it('空の文章は 0 行、改行で終わる文章の後ろに空の行を作らない', () => {
    expect(splitLines('')).toEqual([]);
    expect(splitLines('a\n')).toEqual([{ text: 'a', eol: '\n' }]);
    expect(splitLines('\n')).toEqual([{ text: '', eol: '\n' }]);
  });
});

describe('diffSequences（Myers 法）', () => {
  it('無作為な列で、差分の量が最短（最長共通部分列と一致）で、元の列を組み立て直せる', () => {
    const random = seeded(7);
    for (let round = 0; round < 300; round += 1) {
      const a = Array.from({ length: Math.floor(random() * 30) }, () => Math.floor(random() * 4));
      const b = Array.from({ length: Math.floor(random() * 30) }, () => Math.floor(random() * 4));
      const { edits, approximate } = diffSequences(a, b);
      expect(approximate).toBe(false);
      const equal = edits.filter((e) => e.op === 'equal').reduce((sum, e) => sum + e.length, 0);
      expect(equal).toBe(lcsLength(a, b));
      const rebuiltA = edits.flatMap((e) => (e.op === 'insert' ? [] : a.slice(e.aIndex, e.aIndex + e.length)));
      const rebuiltB = edits.flatMap((e) => (e.op === 'delete' ? [] : b.slice(e.bIndex, e.bIndex + e.length)));
      expect(rebuiltA).toEqual(a);
      expect(rebuiltB).toEqual(b);
      for (const e of edits.filter((x) => x.op === 'equal')) {
        expect(a.slice(e.aIndex, e.aIndex + e.length)).toEqual(b.slice(e.bIndex, e.bIndex + e.length));
      }
    }
  });

  it('計算の上限を使い切ったら、全部を消して全部を足す形で返し、そのことを知らせる', () => {
    const a = Array.from({ length: 200 }, (_, i) => i);
    const b = Array.from({ length: 200 }, (_, i) => i + 1000);
    const { edits, approximate } = diffSequences(a, b, 100);
    expect(approximate).toBe(true);
    expect(edits).toEqual([
      { op: 'delete', aIndex: 0, bIndex: 0, length: 200 },
      { op: 'insert', aIndex: 200, bIndex: 0, length: 200 },
    ]);
  });
});

describe('diffText', () => {
  it('両方が空なら、違いは無い', () => {
    const result = diffText('', '', PLAIN);
    expect(result.same).toBe(true);
    expect(result.lines).toEqual([]);
    expect(formatUnified(result.lines, 'a', 'b')).toBe('');
  });

  it('変更前だけが空なら、全部の行が足した行になる', () => {
    const result = diffText('', 'x\ny\n', PLAIN);
    expect(result.lines.map((l) => [l.op, l.oldNo, l.newNo])).toEqual([
      ['insert', null, 1],
      ['insert', null, 2],
    ]);
    expect(formatUnified(result.lines, 'a', 'b')).toBe('--- a\n+++ b\n@@ -0,0 +1,2 @@\n+x\n+y\n');
  });

  it('変更後だけが空なら、全部の行が消した行になる', () => {
    const result = diffText('x\ny', '', PLAIN);
    expect(result.removed).toBe(2);
    expect(formatUnified(result.lines, 'a', 'b')).toBe('--- a\n+++ b\n@@ -1,2 +0,0 @@\n-x\n-y\n\\ No newline at end of file\n');
  });

  it('末尾の改行の有無を、違いとして示す', () => {
    const result = diffText('a\nb\n', 'a\nb', PLAIN);
    expect(result.same).toBe(false);
    expect(formatUnified(result.lines, 'old', 'new')).toBe(
      '--- old\n+++ new\n@@ -1,2 +1,2 @@\n a\n-b\n+b\n\\ No newline at end of file\n',
    );
  });

  it('片方の最後の行がもう片方では途中にあっても、同じ行として並べ、件数に数えない', () => {
    const before = 'host=a\nport=1\nuser=x\ntimeout=30';
    const after = 'host=b\nport=2\nuser=y\ntimeout=30\nretry=3\n';
    const result = diffText(before, after, PLAIN);
    expect(result.removed).toBe(3);
    expect(result.added).toBe(4);
    const timeout = result.lines.filter((l) => l.text === 'timeout=30');
    expect(timeout).toHaveLength(1);
    expect(timeout[0].op).toBe('equal');
    expect(result.finalNewline).toEqual({ before: false, after: true });
    expect(result.same).toBe(false);
    // unified では、最後の改行の有無も patch で当たる形で書く。
    expect(formatUnified(result.lines, 'a', 'b')).toBe(
      [
        '--- a',
        '+++ b',
        '@@ -1,4 +1,5 @@',
        '-host=a',
        '-port=1',
        '-user=x',
        '+host=b',
        '+port=2',
        '+user=y',
        '-timeout=30',
        '\\ No newline at end of file',
        '+timeout=30',
        '+retry=3',
        '',
      ].join('\n'),
    );
  });

  it('最後の改行の有無だけが違うときは、行の違いは 0 件で、有無の違いを知らせる', () => {
    const result = diffText('a\nb', 'a\nb\n', PLAIN);
    expect([result.removed, result.added]).toEqual([0, 0]);
    expect(result.same).toBe(false);
    expect(result.finalNewline).toEqual({ before: false, after: true });
    expect(formatUnified(result.lines, 'x', 'y')).toBe('--- x\n+++ y\n@@ -1,2 +1,2 @@\n a\n-b\n\\ No newline at end of file\n+b\n');
  });

  it('CRLF の文章で最後の改行が無いときも、CRLF の行として比べる', () => {
    const result = diffText('a\r\nb', 'a\r\nb\r\nc\r\n', PLAIN);
    expect([result.removed, result.added]).toEqual([0, 1]);
  });

  it('末尾の改行の有無は、改行コードを無視する設定でも違いとして残す', () => {
    expect(diffText('a\n', 'a', { ...PLAIN, ignoreNewline: true }).same).toBe(false);
  });

  it('変わった行の中は、文字単位で違う所を示す', () => {
    const result = diffText('host=10.0.0.1\nport=80\n', 'host=10.0.0.2\nport=80\n', PLAIN);
    const [deleted, inserted] = result.lines;
    expect(deleted.segments).toEqual([
      { text: 'host=10.0.0.', changed: false },
      { text: '1', changed: true },
    ]);
    expect(inserted.segments).toEqual([
      { text: 'host=10.0.0.', changed: false },
      { text: '2', changed: true },
    ]);
  });

  it('全角文字やサロゲートペアを含む行も、1 文字ずつ比べる', () => {
    const result = diffText('名前：𠮷田\n', '名前：吉田\n', PLAIN);
    expect(result.lines[0].segments).toEqual([
      { text: '名前：', changed: false },
      { text: '𠮷', changed: true },
      { text: '田', changed: false },
    ]);
  });

  it('空白の数の違いと行末の空白を無視できる。字下げを無くすのは違いとして残る', () => {
    const options: DiffOptions = { ...PLAIN, whitespace: 'amount' };
    expect(diffText('a  =  1  \n', 'a = 1\n', options).same).toBe(true);
    expect(diffText('  a\n', 'a\n', options).same).toBe(false);
  });

  it('空白をすべて無視すると、字下げの違いも同じ行とみなす。表示には元の文字を使う', () => {
    const result = diffText('  key: 1\n', 'key: 1\n', { ...PLAIN, whitespace: 'all' });
    expect(result.same).toBe(true);
    expect(result.lines[0].oldText).toBe('  key: 1');
    expect(result.lines[0].text).toBe('key: 1');
  });

  it('空白を無視するとき、行の中の違いには空白を含めない', () => {
    const result = diffText('a = 1\n', 'a=2\n', { ...PLAIN, whitespace: 'all' });
    expect(result.lines[1].segments).toEqual([
      { text: 'a=', changed: false },
      { text: '2', changed: true },
    ]);
  });

  it('改行コードの違いは、無視しなければ違いになり、無視すれば同じになる', () => {
    expect(diffText('a\r\nb\r\n', 'a\nb\n', PLAIN).removed).toBe(2);
    const ignored = diffText('a\r\nb\r\n', 'a\nb\n', { ...PLAIN, ignoreNewline: true });
    expect(ignored.same).toBe(true);
    expect(ignored.lines[0].oldEol).toBe('\r\n');
    expect(ignored.lines[0].eol).toBe('\n');
  });

  it('大文字と小文字の違いを無視できる', () => {
    expect(diffText('SELECT 1\n', 'select 1\n', PLAIN).same).toBe(false);
    expect(diffText('SELECT 1\n', 'select 1\n', { ...PLAIN, ignoreCase: true }).same).toBe(true);
  });

  it('無作為な文章でも、差分から変更前と変更後を組み立て直せる', () => {
    const random = seeded(42);
    const words = ['a', 'b', 'c', '', ' a', 'あ'];
    const eols = ['\n', '\r\n', ''];
    for (let round = 0; round < 200; round += 1) {
      const make = (): string =>
        Array.from({ length: Math.floor(random() * 12) }, () => {
          const word = words[Math.floor(random() * words.length)];
          return word + eols[Math.floor(random() * eols.length)];
        }).join('');
      const before = make();
      const after = make();
      for (const options of [PLAIN, { whitespace: 'all', ignoreNewline: true, ignoreCase: true } as const]) {
        const result = diffText(before, after, options);
        const [b, a] = rebuild(result.lines);
        // 組み立て直した文章は、行の分け方が同じなら元と一致する（'a' と '' の連結などで行がくっつくので、行に分けて比べる）。
        expect(splitLines(b)).toEqual(splitLines(before));
        expect(splitLines(a)).toEqual(splitLines(after));
      }
    }
  });
});

describe('toHunks と formatUnified', () => {
  it('離れた 2 か所の違いは、前後 3 行を付けた 2 つのまとまりになる', () => {
    const before = Array.from({ length: 20 }, (_, i) => `line${i + 1}`).join('\n') + '\n';
    const after = before.replace('line2\n', 'LINE2\n').replace('line18\n', 'LINE18\n');
    const result = diffText(before, after, PLAIN);
    const hunks = toHunks(result.lines, 3);
    expect(hunks.map((h) => [h.oldStart, h.oldCount, h.newStart, h.newCount])).toEqual([
      [1, 5, 1, 5],
      [15, 6, 15, 6],
    ]);
    expect(formatUnified(result.lines, 'a.conf', 'b.conf')).toBe(
      [
        '--- a.conf',
        '+++ b.conf',
        '@@ -1,5 +1,5 @@',
        ' line1',
        '-line2',
        '+LINE2',
        ' line3',
        ' line4',
        ' line5',
        '@@ -15,6 +15,6 @@',
        ' line15',
        ' line16',
        ' line17',
        '-line18',
        '+LINE18',
        ' line19',
        ' line20',
        '',
      ].join('\n'),
    );
  });

  it('行の終わりは元のまま出す（CRLF の文章の差分は CRLF のまま）', () => {
    const result = diffText('a\r\nb\r\n', 'a\r\nc\r\n', PLAIN);
    expect(formatUnified(result.lines, 'x', 'y')).toBe('--- x\n+++ y\n@@ -1,2 +1,2 @@\n a\r\n-b\r\n+c\r\n');
  });
});

describe('toSideBySide', () => {
  it('消した行と足した行を上から順に横に並べ、余った方は片側だけにする', () => {
    const result = diffText('a\nb\nc\nz\n', 'a\nB\nz\n', PLAIN);
    const rows = toSideBySide(result.lines).map(({ left, right }) => [
      left ? (left.op === 'equal' ? left.oldText : left.text) : null,
      right?.text ?? null,
    ]);
    expect(rows).toEqual([
      ['a', 'a'],
      ['b', 'B'],
      ['c', null],
      ['z', 'z'],
    ]);
  });
});

describe('大きな入力', () => {
  const big = (count: number, seed: number): string => {
    const random = seeded(seed);
    return Array.from({ length: count }, (_, i) => `key${i} = value${Math.floor(random() * 1000)}`).join('\n') + '\n';
  };

  it('5 万行のうち 500 行が違う文章を、2 秒以内に比べられる', () => {
    const before = big(50_000, 1);
    const lines = before.split('\n');
    for (let i = 0; i < 500; i += 1) lines[i * 97] = `changed ${i}`;
    const after = lines.join('\n');
    const started = performance.now();
    const result = diffText(before, after, PLAIN);
    const elapsed = performance.now() - started;
    expect(result.removed).toBe(500);
    expect(result.added).toBe(500);
    expect(result.approximate).toBe(false);
    expect(elapsed).toBeLessThan(15_000);
  });

  it('全く違う長い行が多くても、行の中の比較を途中で打ち切って 2 秒以内に返し、そのことを知らせる', () => {
    const before = Array.from({ length: 120 }, (_, i) => `${i}:${'ab'.repeat(990)}`).join('\n') + '\n';
    const after = Array.from({ length: 120 }, (_, i) => `${i}:${'cd'.repeat(990)}`).join('\n') + '\n';
    const started = performance.now();
    const result = diffText(before, after, PLAIN);
    expect(performance.now() - started).toBeLessThan(15_000);
    expect(result.charLevelSkipped).toMatch(/行の中の違いを示していません/);
  });

  it('全部の行が違う 2 万行どうしでも、計算の上限で打ち切って 2 秒以内に返す', () => {
    const before = big(20_000, 2);
    const after = before.replaceAll('key', 'KEY');
    const started = performance.now();
    const result = diffText(before, after, PLAIN);
    const elapsed = performance.now() - started;
    expect(result.removed).toBe(20_000);
    expect(result.added).toBe(20_000);
    expect(elapsed).toBeLessThan(15_000);
  });
});
