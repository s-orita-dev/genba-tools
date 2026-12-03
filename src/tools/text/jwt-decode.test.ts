import { describe, expect, it } from 'vitest';
import { defaultOptions, type OptionValues, type TextResult } from '../types';
import { tool } from './jwt-decode';

const b64url = (value: unknown) => Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)).toString('base64url');
const makeToken = (payload: unknown, header: unknown = { alg: 'HS256', typ: 'JWT' }, signature = 'c2lnbmF0dXJl') =>
  `${b64url(header)}.${b64url(payload)}.${signature}`;

function run(input: string, overrides: OptionValues = {}): TextResult {
  return tool.run(input, { ...defaultOptions(tool.options), ...overrides });
}

function decode(input: string, overrides: OptionValues = {}): { output: string; notes: readonly string[] } {
  const result = run(input, overrides);
  if (!result.ok) throw new Error(result.message);
  return { output: result.output, notes: result.notes ?? [] };
}

function errorOf(input: string): string {
  const result = run(input);
  if (result.ok) throw new Error('読めてしまいました');
  return result.message;
}

// 1516239022 は 2018-01-18 01:30:22 UTC。
const SAMPLE = makeToken({ sub: '1234567890', name: '山田 太郎', iat: 1516239022, exp: 1516242622 });

describe('中身の表示', () => {
  it('ヘッダーとペイロードを整形し、日時を日本時間と UTC で添える', () => {
    const { output } = decode(SAMPLE);
    expect(output).toContain('[ヘッダー]\n{\n  "alg": "HS256",\n  "typ": "JWT"\n}');
    expect(output).toContain('"name": "山田 太郎"');
    expect(output).toContain('iat（発行した日時）: 2018-01-18 10:30:22 日本時間 / 2018-01-18 01:30:22 UTC（1516239022）');
    expect(output).toContain('exp（有効期限）: 2018-01-18 11:30:22 日本時間');
  });

  it('署名を検証していないことを、いつも知らせる', () => {
    expect(decode(SAMPLE).notes[0]).toContain('署名は検証していません');
  });

  it('日本語と絵文字の入ったペイロード（UTF-8）を読む', () => {
    expect(decode(makeToken({ name: '日本語😀' }), { view: 'payload' }).output).toBe('{\n  "name": "日本語😀"\n}');
  });

  it('出すものを、日時の項目だけやペイロードだけにできる', () => {
    const times = decode(SAMPLE, { view: 'times' }).output;
    expect(times).not.toContain('[ヘッダー]');
    expect(times).toContain('[日時の項目]');
    expect(decode(SAMPLE, { view: 'payload' }).output.startsWith('{\n  "sub"')).toBe(true);
  });

  it('Bearer の前置き、Authorization の見出し、前後の空白、途中の改行を読み飛ばす', () => {
    const wrapped = `  Authorization: Bearer ${SAMPLE.slice(0, 30)}\r\n${SAMPLE.slice(30)}  \n`;
    expect(decode(wrapped).output).toBe(decode(SAMPLE).output);
  });

  it('空の入力は空のまま返す', () => {
    expect(run('')).toEqual({ ok: true, output: '' });
  });

  it('ミリ秒で書かれた exp を知らせる', () => {
    const { output, notes } = decode(makeToken({ exp: 1516242622000 }));
    expect(output).toContain('2018-01-18 11:30:22 日本時間');
    expect(notes.join()).toContain('ミリ秒として読みました');
  });

  it('署名の無いトークン（alg: none）を知らせる', () => {
    const token = `${b64url({ alg: 'none' })}.${b64url({ sub: 'a' })}.`;
    expect(decode(token).notes.join()).toContain('署名がありません');
  });

  it('暗号化された JWT（JWE）は、ヘッダーだけを出す', () => {
    const jwe = `${b64url({ alg: 'RSA-OAEP', enc: 'A256GCM' })}.a.b.c.d`;
    const { output, notes } = decode(jwe);
    expect(output).toContain('"enc": "A256GCM"');
    expect(notes.join()).toContain('JWE');
  });
});

describe('期限の比べ方', () => {
  it('比べる日時が空なら、期限切れかどうかを出さない', () => {
    expect(decode(SAMPLE).output).not.toContain('[比べた結果]');
  });

  it('比べる日時を日本時間として読み、期限までの残りを出す', () => {
    const { output } = decode(SAMPLE, { compareAt: '2018-01-18 10:00' });
    expect(output).toContain('[比べた結果]（比べた日時: 2018-01-18 10:00:00 日本時間）');
    expect(output).toContain('有効期限まで、あと 1 時間 30 分です。');
  });

  it('切れているときは、どれだけ前に切れたかを出す', () => {
    expect(decode(SAMPLE, { compareAt: '2018/01/20 11:30:22' }).output).toContain('有効期限が切れています（2 日前に切れました）');
  });

  it('時差の付いた日時と UNIX 時間も読む', () => {
    expect(decode(SAMPLE, { compareAt: '2018-01-18T02:30:22Z' }).output).toContain('有効期限が切れています（0 秒前に切れました）');
    expect(decode(SAMPLE, { compareAt: '1516239022' }).output).toContain('あと 1 時間です');
  });

  it('nbf より前なら、まだ使えないと出す', () => {
    const token = makeToken({ nbf: 1516239022, exp: 1516242622 });
    expect(decode(token, { compareAt: '2018-01-18 10:00' }).output).toContain('まだ使えません（使えるのは 30 分後から）');
  });

  it('読めない比べる日時は、notes で知らせて中身は出す', () => {
    const { output, notes } = decode(SAMPLE, { compareAt: '明日' });
    expect(output).toContain('[ペイロード]');
    expect(notes.join()).toContain('比べる日時「明日」を読めません');
  });

  it('端末のタイムゾーンに左右されない', () => {
    const before = process.env.TZ;
    process.env.TZ = 'America/New_York';
    try {
      expect(decode(SAMPLE, { compareAt: '2018-01-18 10:00' }).output).toContain('2018-01-18 10:30:22 日本時間');
    } finally {
      process.env.TZ = before;
    }
  });
});

describe('壊れた入力', () => {
  it('3 つに分かれていない入力を知らせる', () => {
    expect(errorOf('abc')).toContain('1 つに分かれています');
    expect(errorOf('abc.def')).toContain('署名の部分が欠けて');
  });

  it('base64url でない文字を、位置と一緒に知らせる', () => {
    expect(errorOf(`${b64url({ alg: 'HS256' })}.ab*cd.sig`)).toContain('ペイロードの 3 文字目「*」は base64url の文字ではありません');
  });

  it('長さの合わない部分を知らせる', () => {
    expect(errorOf(`${b64url({ alg: 'HS256' })}.abcde.sig`)).toContain('途中で切れているようです');
  });

  it('詰め物（=）と標準の Base64 の文字は、読んだうえで知らせる', () => {
    const padded = `${Buffer.from('{"a":"??>"}').toString('base64')}`;
    expect(padded).toMatch(/[+/=]/);
    const { output, notes } = decode(`${b64url({ alg: 'HS256' })}.${padded}.sig`, { view: 'payload' });
    expect(output).toContain('"a": "??>"');
    expect(notes.join()).toContain('詰め物（=）');
    expect(notes.join()).toContain('標準の Base64 の文字');
  });

  it('JSON でない中身を知らせる', () => {
    expect(errorOf(`${b64url({ alg: 'HS256' })}.${b64url('hello world')}.sig`)).toContain('ペイロードが JSON ではありません（先頭: 「hello world」）');
  });

  it('UTF-8 として読めない中身を知らせる', () => {
    const sjis = Buffer.from([0x82, 0xa0]).toString('base64url');
    expect(errorOf(`${b64url({ alg: 'HS256' })}.${sjis}.sig`)).toContain('UTF-8 の文字として読めません');
  });

  it('数 MB の入力でも固まらない', () => {
    const big = makeToken({ data: 'あ'.repeat(1_000_000) });
    const started = performance.now();
    expect(decode(big, { view: 'times' }).output).toContain('日時の項目');
    expect(performance.now() - started).toBeLessThan(15_000);
  });
});
