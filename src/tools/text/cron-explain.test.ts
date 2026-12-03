import { describe, expect, it } from 'vitest';
import { defaultOptions, type OptionValues, type TextResult } from '../types';
import { tool } from './cron-explain';

function run(input: string, overrides: OptionValues = {}): TextResult {
  return tool.run(input, { ...defaultOptions(tool.options), ...overrides });
}

function explain(input: string, overrides: OptionValues = {}): { output: string; notes: readonly string[] } {
  const result = run(input, overrides);
  if (!result.ok) throw new Error(result.message);
  return { output: result.output, notes: result.notes ?? [] };
}

/** 「次に動く日時」の行だけを取り出す。 */
function runsOf(input: string, start: string, overrides: OptionValues = {}): string[] {
  const { output } = explain(input, { start, ...overrides });
  const after = output.split('次に動く日時')[1] ?? '';
  return after
    .split('\n')
    .slice(1)
    .map((l) => l.trim())
    .filter((l) => l !== '');
}

function errorOf(input: string, overrides: OptionValues = {}): string {
  const result = run(input, overrides);
  if (result.ok) throw new Error('読めてしまいました');
  return result.message;
}

describe('5 項目（Linux の crontab）', () => {
  it('平日の 9 時を説明し、次に動く日時を 5 回分出す', () => {
    const { output } = explain('0 9 * * 1-5', { start: '2026-12-03 09:00' });
    expect(output).toContain('説明: 毎週 月曜日〜金曜日、9:00 に動きます。');
    expect(runsOf('0 9 * * 1-5', '2026-12-03 09:00')).toEqual([
      '2026-12-04 (金) 09:00',
      '2026-12-07 (月) 09:00',
      '2026-12-08 (火) 09:00',
      '2026-12-09 (水) 09:00',
      '2026-12-10 (木) 09:00',
    ]);
  });

  it('*/15 を「15 分ごと」と読み、起点の次の分から数える', () => {
    expect(explain('*/15 * * * *').output).toContain('毎時 15 分ごと（0・15・30・45 分）');
    expect(runsOf('*/15 * * * *', '2026-12-03 09:07:30')).toEqual([
      '2026-12-03 (木) 09:15',
      '2026-12-03 (木) 09:30',
      '2026-12-03 (木) 09:45',
      '2026-12-03 (木) 10:00',
      '2026-12-03 (木) 10:15',
    ]);
  });

  it('日と曜日の両方を指定すると、どちらかに合う日に動くことを説明し、そのとおりに数える', () => {
    const { output } = explain('0 0 1 * 1');
    expect(output).toContain('毎月 1 日、または月曜日');
    expect(output).toContain('どちらかに合う日に動きます');
    expect(runsOf('0 0 1 * 1', '2026-12-01 00:00')).toEqual([
      '2026-12-07 (月) 00:00',
      '2026-12-14 (月) 00:00',
      '2026-12-21 (月) 00:00',
      '2026-12-28 (月) 00:00',
      '2027-01-01 (金) 00:00',
    ]);
  });

  it('月と曜日の名前、並べ、範囲を読む', () => {
    const { output } = explain('30 8,18 * JAN-MAR mon,WED,fri');
    expect(output).toContain('1 月〜3 月の');
    expect(output).toContain('月曜日、水曜日、金曜日');
    expect(output).toContain('8:30・18:30');
  });

  it('7 も日曜日として読む', () => {
    expect(runsOf('0 0 * * 7', '2026-12-03 00:00', { count: 1 })).toEqual(['2026-12-06 (日) 00:00']);
  });

  it('@daily などの略した書き方を読む', () => {
    const { output } = explain('@daily');
    expect(output).toContain('@daily（0 0 * * * と同じ）');
    expect(output).toContain('毎日、0:00 に動きます。');
    expect(explain('@reboot /opt/start.sh').output).toContain('起動したときに 1 回だけ');
  });

  it('crontab の行をまとめて貼ると、コメントと環境変数を飛ばし、コマンドを分けて出す', () => {
    const crontab = '# バックアップ\r\nMAILTO=ops@example.com\r\n0 5 * * 1 /usr/bin/backup.sh --full\r\n\r\n*/10 * * * * curl -s http://localhost/';
    const { output } = explain(crontab);
    expect(output.match(/^式: /gm)).toHaveLength(2);
    expect(output).toContain('コマンド: /usr/bin/backup.sh --full');
    expect(output).toContain('形式: 5 項目（Linux の crontab）');
  });
});

describe('秒のある式（Spring と Quartz）', () => {
  it('6 項目は Spring として読み、日と曜日は両方に合う日だけにする', () => {
    const { output, notes } = explain('0 0 0 1 * MON');
    expect(output).toContain('形式: 6 項目（秒から。Spring の @Scheduled）');
    expect(output).toContain('両方に合う日だけ動きます');
    expect(notes).toEqual([]);
    expect(runsOf('0 0 0 1 * MON', '2026-12-03 00:00', { count: 2 })).toEqual(['2027-02-01 (月) 00:00:00', '2027-03-01 (月) 00:00:00']);
  });

  it('6 項目で曜日を数で書くと、Spring と Quartz の数え方の違いを知らせる', () => {
    expect(explain('0 0 9 * * 1').notes.join()).toContain('0 と 7 が日曜日');
  });

  it('Quartz の L（最後の金曜日）を読む。曜日は 1 が日曜日', () => {
    const { output } = explain('0 15 10 ? * 6L', { dialect: 'quartz' });
    expect(output).toContain('最後の金曜日');
    expect(runsOf('0 15 10 ? * 6L', '2026-12-01 00:00', { dialect: 'quartz', count: 2 })).toEqual([
      '2026-12-25 (金) 10:15:00',
      '2027-01-29 (金) 10:15:00',
    ]);
  });

  it('Quartz の #（第 3 金曜日）と、日の L・LW を読む', () => {
    expect(runsOf('0 0 12 ? * 6#3', '2026-12-01 00:00', { dialect: 'quartz', count: 1 })).toEqual(['2026-12-18 (金) 12:00:00']);
    expect(runsOf('0 0 0 L * ?', '2026-12-03 00:00', { count: 3 })).toEqual([
      '2026-12-31 (木) 00:00:00',
      '2027-01-31 (日) 00:00:00',
      '2027-02-28 (日) 00:00:00',
    ]);
    expect(runsOf('0 0 0 LW * ?', '2027-01-01 00:00', { count: 1 })).toEqual(['2027-01-29 (金) 00:00:00']);
  });

  it('W は最も近い平日にし、月をまたがない', () => {
    // 2027-08-15 は日曜日なので 16 日（月）。2027-05-01 は土曜日なので、前の月に戻らず 3 日（月）。
    expect(runsOf('0 0 0 15W 8 ? 2027', '2027-01-01 00:00', { count: 1 })).toEqual(['2027-08-16 (月) 00:00:00']);
    expect(runsOf('0 0 0 1W 5 ? 2027', '2027-01-01 00:00', { count: 1 })).toEqual(['2027-05-03 (月) 00:00:00']);
  });

  it('7 項目は Quartz として、年まで読む', () => {
    const { output } = explain('0 0 12 ? * MON-FRI 2027');
    expect(output).toContain('形式: 6〜7 項目（秒から。Quartz）');
    expect(output).toContain('2027 年の');
  });

  it('Quartz で日と曜日の両方を指定すると、受け付けられないことを知らせる', () => {
    expect(explain('0 0 12 1 * MON', { dialect: 'quartz' }).notes.join()).toContain('どちらかを ? にする');
  });
});

describe('起点の日時', () => {
  it('空なら説明だけを出す', () => {
    expect(explain('0 9 * * *').output).not.toContain('次に動く日時');
  });

  it('時差の付いた日時を日本時間に直す', () => {
    expect(runsOf('0 9 * * *', '2026-12-03T00:00:00Z', { count: 1 })).toEqual(['2026-12-04 (金) 09:00']);
  });

  it('読めない起点は notes で知らせ、説明は出す', () => {
    const { output, notes } = explain('0 9 * * *', { start: 'あした' });
    expect(output).toContain('説明:');
    expect(notes.join()).toContain('起点の日時「あした」を読めません');
  });

  it('動く日の無い式を知らせる', () => {
    expect(explain('0 0 30 2 *', { start: '2026-12-03 00:00' }).notes.join()).toContain('動く日時がありません');
  });

  it('端末のタイムゾーンに左右されない', () => {
    const before = process.env.TZ;
    process.env.TZ = 'America/Los_Angeles';
    try {
      expect(runsOf('0 9 * * *', '2026-12-03 10:00', { count: 1 })).toEqual(['2026-12-04 (金) 09:00']);
    } finally {
      process.env.TZ = before;
    }
  });
});

describe('読めない式', () => {
  it('範囲の外の値を知らせる', () => {
    expect(errorOf('61 * * * *')).toContain('分の 61 は、書ける範囲（0〜59）の外です');
  });

  it('項目が足りない式を知らせる', () => {
    expect(errorOf('* * *')).toContain('項目が 3 個しかありません');
  });

  it('Jenkins の H や、逆向きの範囲を知らせる', () => {
    expect(errorOf('H * * * *')).toContain('Jenkins');
    expect(errorOf('* 22-2 * * *')).toContain('始まりが終わりより大きい');
  });

  it('L や W を書けない項目に書くと知らせる', () => {
    expect(errorOf('0 0 L * * *')).toContain('L・W・#');
  });

  it('いくつかの式のうち読めないものは、その式だけを知らせる', () => {
    const { output, notes } = explain('0 9 * * *\n99 * * * *');
    expect(output).toContain('説明: 毎日、9:00 に動きます。');
    expect(notes).toEqual([expect.stringContaining('2 個目の式')]);
  });

  it('空の入力は空のまま返す', () => {
    expect(run('')).toEqual({ ok: true, output: '' });
  });
});

describe('大きな入力', () => {
  it('数千行の crontab でも固まらない', () => {
    const input = Array.from({ length: 3000 }, (_, i) => `${i % 60} ${i % 24} * * 1-5 /opt/job${i}.sh`).join('\n');
    const started = performance.now();
    expect(explain(input, { start: '2026-12-03 00:00' }).output.match(/^式: /gm)).toHaveLength(3000);
    expect(performance.now() - started).toBeLessThan(15_000);
  });
});

describe('説明文の表記', () => {
  it('月と日の間に空白を入れる', () => {
    expect(explain('0 0 31 2 *').output).toContain('説明: 2 月の 31 日、0:00 に動きます。');
  });

  it('月だけを指定したときは「2 月の毎日」と続ける', () => {
    expect(explain('0 0 * 2 *').output).toContain('2 月の毎日');
  });

  it('0 と 7 のように同じ曜日を 2 度書いても、説明には 1 度だけ出す', () => {
    const { output } = explain('0 0 * * 0,7');
    expect(output).toContain('説明: 毎週 日曜日、0:00 に動きます。');
  });
});
