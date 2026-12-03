import { describe, expect, it } from 'vitest';
import { detectTimeFormat, filterLog, formatBlocks, levelOf, parseBound, splitLines, type FilterOptions } from './log';

const BASE: FilterOptions = { include: [], exclude: [], mode: 'word', ignoreCase: true, context: 0, levels: [], from: '', to: '', format: 'auto' };

const APP_LOG = [
  '2024-04-01 12:00:00.001 INFO  [main] 起動しました',
  '2024-04-01 12:00:01.500 DEBUG [main] 設定を読みました',
  '2024-04-01 12:00:02.000 ERROR [worker-1] 処理に失敗しました',
  'java.lang.NullPointerException: null',
  '\tat com.example.Foo.bar(Foo.java:42)',
  '\tat com.example.Main.main(Main.java:10)',
  '2024-04-01 12:00:03.000 INFO  [worker-1] 再試行します',
  '2024-04-01 12:00:04.000 WARN  [worker-2] 応答が遅れています',
  '2024-04-01 12:00:05.000 INFO  [main] 終了しました',
];

function run(lines: readonly string[], options: Partial<FilterOptions>) {
  const result = filterLog(lines, { ...BASE, ...options });
  if (!result.ok) throw new Error(result.message);
  return result;
}

describe('時刻の形の判定', () => {
  it('4 つの形を見分ける', () => {
    expect(detectTimeFormat(APP_LOG)).toBe('hyphen');
    expect(detectTimeFormat(['2024/04/01 12:34:56.789 x', '2024/04/01 12:34:57.000 y'])).toBe('slash');
    expect(detectTimeFormat(['2024-04-01T12:34:56.789+09:00 x', '[2024-04-01T12:34:57Z] y'])).toBe('iso8601');
    expect(detectTimeFormat(['Apr  1 12:34:56 host sshd[1]: x', 'Apr 12 01:02:03 host y'])).toBe('syslog');
    expect(detectTimeFormat(['時刻の無い行', 'もう 1 行'])).toBeNull();
  });
});

describe('levelOf', () => {
  it('行の中で最初のレベルの語を読み、言い方の違いをそろえる', () => {
    expect(levelOf('2024-04-01 12:00:00 WARNING x')).toBe('WARN');
    expect(levelOf('[error] client denied')).toBe('ERROR');
    expect(levelOf('SEVERE: 失敗')).toBe('ERROR');
    expect(levelOf('INFO 処理の error を記録')).toBe('INFO');
    expect(levelOf('レベルの無い行')).toBeNull();
    expect(levelOf('ERRORS が多い')).toBeNull();
  });
});

describe('filterLog', () => {
  it('言葉に合う件を、スタックトレースごと取り出す（読めない行は前の行の続き）', () => {
    const result = run(APP_LOG, { include: ['失敗'] });
    expect(result.format).toBe('hyphen');
    expect(result.totalEntries).toBe(6);
    expect(result.matchedEntries).toBe(1);
    expect(result.blocks).toHaveLength(1);
    expect(result.blocks[0].map((l) => l.no)).toEqual([3, 4, 5, 6]);
  });

  it('続きの行の言葉でも、その件を取り出す', () => {
    const result = run(APP_LOG, { include: ['NullPointerException'] });
    expect(result.blocks[0].map((l) => l.no)).toEqual([3, 4, 5, 6]);
  });

  it('前後の N 行を足し、重なった塊はまとめ、離れた塊の間には区切りを入れる', () => {
    const result = run(APP_LOG, { levels: ['ERROR', 'WARN'], context: 1 });
    expect(result.blocks.map((b) => b.map((l) => `${l.no}${l.hit ? '*' : ''}`))).toEqual([['2', '3*', '4*', '5*', '6*', '7', '8*', '9']]);
    const apart = run(APP_LOG, { include: ['起動', '終了'] });
    expect(formatBlocks(apart.blocks, true)).toBe(`1:${APP_LOG[0]}\n--\n9:${APP_LOG[8]}\n`);
    expect(formatBlocks(apart.blocks, false, '\r\n')).toBe(`${APP_LOG[0]}\r\n--\r\n${APP_LOG[8]}\r\n`);
  });

  it('除く言葉と、正規表現で選ぶ', () => {
    expect(run(APP_LOG, { include: ['INFO'], exclude: ['main'] }).blocks.flat().map((l) => l.no)).toEqual([7]);
    expect(run(APP_LOG, { include: ['worker-\\d'], mode: 'regex' }).matchedEntries).toBe(3);
    expect(run(APP_LOG, { include: ['info'], ignoreCase: false }).matchedEntries).toBe(0);
  });

  it('誤った正規表現は、日本語の理由を返す', () => {
    const result = filterLog(APP_LOG, { ...BASE, include: ['(abc'], mode: 'regex' });
    expect(result).toMatchObject({ ok: false });
    if (!result.ok) expect(result.message).toContain('「(」に対応する「)」がありません');
  });

  it('時刻の範囲で取り出す（終了の分は、その分の終わりまで含む）', () => {
    const result = run(APP_LOG, { from: '2024-04-01 12:00:02', to: '2024/04/01 12:00:03' });
    expect(result.blocks.flat().map((l) => l.no)).toEqual([3, 4, 5, 6, 7]);
    expect(run(APP_LOG, { to: '2024-04-01 12:00' }).matchedEntries).toBe(6);
    expect(run(APP_LOG, { from: '2024-04-02' }).matchedEntries).toBe(0);
  });

  it('syslog は年が無いので、月日と時刻で比べる', () => {
    const syslog = ['Apr  1 23:59:00 host a', 'Apr  2 00:00:30 host b', 'Apr  2 00:01:00 host c'];
    expect(run(syslog, { from: '04-02 00:00', to: '04-02 00:00' }).blocks.flat().map((l) => l.no)).toEqual([2]);
    expect(run(syslog, { from: '2024-04-02 00:00' }).matchedEntries).toBe(2);
  });

  it('レベルの件数を数える', () => {
    expect(run(APP_LOG, {}).levelCounts).toEqual({ FATAL: 0, ERROR: 1, WARN: 1, INFO: 3, DEBUG: 1, TRACE: 0 });
  });

  it('範囲の入力が読めなければ理由を返し、時刻の無いログでは範囲を使えないと返す', () => {
    expect(filterLog(APP_LOG, { ...BASE, from: '昨日' })).toMatchObject({ ok: false });
    expect(filterLog(APP_LOG, { ...BASE, from: '2024-13-01' })).toMatchObject({ ok: false });
    expect(filterLog(['a', 'b'], { ...BASE, from: '2024-04-01' })).toMatchObject({ ok: false });
  });

  it('時刻を見ないときは、1 行を 1 件とする', () => {
    expect(run(APP_LOG, { include: ['失敗'], format: 'none' }).blocks.flat().map((l) => l.no)).toEqual([3]);
  });
});

describe('parseBound', () => {
  it('足りない所を、開始は最小、終了は最大で埋める', () => {
    const start = parseBound('2024-04-01', 'start', true);
    const end = parseBound('2024-04-01', 'end', true);
    const exact = parseBound('2024-04-01 23:59:59.999', 'start', true);
    if (!start.ok || !end.ok || !exact.ok) throw new Error();
    expect(end.key).toBe(exact.key);
    expect(start.key! < end.key!).toBe(true);
  });
});

describe('大きなログ', () => {
  it('50 万行（約 50 MB）を絞り込める', () => {
    const lines: string[] = [];
    for (let i = 0; i < 500_000; i++) {
      const s = String(i % 60).padStart(2, '0');
      if (i % 1000 === 0) lines.push(`2024-04-01 12:${String(Math.floor(i / 60) % 60).padStart(2, '0')}:${s}.000 ERROR [worker-${i % 8}] 失敗 id=${i} ${'x'.repeat(40)}`, '\tat com.example.Foo.bar(Foo.java:42)');
      else lines.push(`2024-04-01 12:${String(Math.floor(i / 60) % 60).padStart(2, '0')}:${s}.000 INFO  [worker-${i % 8}] 処理しました id=${i} ${'x'.repeat(40)}`);
    }
    const text = lines.join('\n');
    expect(text.length).toBeGreaterThan(40_000_000);
    const result = run(splitLines(text), { levels: ['ERROR'], context: 2 });
    expect(result.matchedEntries).toBe(500);
    expect(result.blocks).toHaveLength(500);
  });
});
