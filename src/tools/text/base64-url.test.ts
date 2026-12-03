import { describe, expect, it } from 'vitest';
import { defaultOptions, type OptionValues, type TextResult } from '../types';
import { tool } from './base64-url';

function run(input: string, overrides: OptionValues = {}): TextResult {
  return tool.run(input, { ...defaultOptions(tool.options), ...overrides });
}

function convert(input: string, overrides: OptionValues = {}): { output: string; notes: readonly string[] } {
  const result = run(input, overrides);
  if (!result.ok) throw new Error(result.message);
  return { output: result.output, notes: result.notes ?? [] };
}

const out = (input: string, overrides: OptionValues = {}) => convert(input, overrides).output;

const encode = { operation: 'b64-encode' };
const urlEncode = { operation: 'url-encode' };
const urlDecode = { operation: 'url-decode' };

describe('Base64', () => {
  it('UTF-8 の日本語と絵文字をエンコードし、戻すと元に戻る', () => {
    const text = 'こんにちは😀\nabc';
    const encoded = out(text, encode);
    expect(encoded).toBe(Buffer.from(text).toString('base64'));
    expect(out(encoded)).toBe(text);
  });

  it('URL 安全な形は - と _ を使い、詰め物を外せる', () => {
    const bytesText = '??>>';
    expect(out(bytesText, encode)).toBe('Pz8+Pg==');
    expect(out(bytesText, { ...encode, base64Kind: 'url' })).toBe('Pz8-Pg==');
    expect(out(bytesText, { ...encode, base64Kind: 'url', pad: false })).toBe('Pz8-Pg');
  });

  it('戻すときは、どちらの文字も、詰め物の無い形も読む', () => {
    expect(out('Pz8-Pg')).toBe('??>>');
    expect(out('Pz8+Pg==')).toBe('??>>');
  });

  it('改行で折り返した Base64 と data URL を読む', () => {
    expect(out('44GT44KT\r\n44Gr44Gh\n44Gv')).toBe('こんにちは');
    expect(convert('data:text/plain;base64,44GC').notes.join()).toContain('data:');
  });

  it('Shift_JIS を選ぶと、Shift_JIS のバイト列で変換する', () => {
    expect(out('あ', { ...encode, charset: 'sjis' })).toBe('gqA=');
    expect(out('gqA=', { charset: 'sjis' })).toBe('あ');
  });

  it('Shift_JIS に無い文字は「?」にしたことを知らせる', () => {
    const { output, notes } = convert('a😀', { ...encode, charset: 'sjis' });
    expect(output).toBe(Buffer.from('a?').toString('base64'));
    expect(notes.join()).toContain('😀');
  });

  it('文章でないデータは 16 進で出し、その旨を知らせる', () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).toString('base64');
    const { output, notes } = convert(png);
    expect(output).toBe('89 50 4E 47 0D 0A 1A 0A');
    expect(notes.join()).toContain('16 進で出しました（8 バイト）');
  });

  it('UTF-8 で読めず Shift_JIS で読めるときは、文字コードを変えるよう勧める', () => {
    expect(convert('gqA=').notes.join()).toContain('Shift_JIS にすると');
  });

  it('Base64 でない文字を、位置と一緒に知らせる', () => {
    const result = run('44GT\n44*T');
    expect(result).toEqual({ ok: false, message: expect.stringContaining('2 行 3 文字目: 「*」は Base64 で使わない文字です') });
  });

  it('途中で切れた Base64 と、詰め物の後ろの文字を知らせる', () => {
    expect(run('44GT4')).toEqual({ ok: false, message: expect.stringContaining('最後の 1 文字が余っています') });
    expect(run('Pz8=Pg')).toEqual({ ok: false, message: expect.stringContaining('詰め物（=）の後ろ') });
  });
});

describe('URL エンコード', () => {
  it('encodeURIComponent と同じ形にする', () => {
    const text = "日本語 a+b&c=d/e?f!~*'()";
    expect(out(text, urlEncode)).toBe(encodeURIComponent(text));
  });

  it('フォームの形では、空白を + にする', () => {
    expect(out('a b*~', { ...urlEncode, urlKind: 'form' })).toBe('a+b*%7E');
  });

  it('Shift_JIS では %82%A0 の形にする', () => {
    expect(out('あ', { ...urlEncode, charset: 'sjis' })).toBe('%82%A0');
  });

  it('UTF-8 の %XX を日本語に戻す', () => {
    expect(out('%E6%97%A5%E6%9C%AC%E8%AA%9E%20%F0%9F%98%80', urlDecode)).toBe('日本語 😀');
  });

  it('Shift_JIS の古い URL を読む。フォームの形では + を空白にする', () => {
    expect(out('q=%82%A0%82%A2+x', { ...urlDecode, charset: 'sjis', urlKind: 'form' })).toBe('q=あい x');
  });

  it('UTF-8 で読めないバイトは、Shift_JIS を勧める', () => {
    const { notes } = convert('%82%A0', urlDecode);
    expect(notes.join()).toContain('文字コードを Shift_JIS に');
  });

  it('% の後ろが 16 進でない所はそのまま残して知らせる', () => {
    const { output, notes } = convert('100%OK%2', urlDecode);
    expect(output).toBe('100%OK%2');
    expect(notes.join()).toContain('4 文字目「%OK」');
  });

  it('二重にエンコードされた値を知らせ、古い %uXXXX も読む', () => {
    expect(convert('%253D', urlDecode).notes.join()).toContain('二重に');
    expect(out('%u3042', urlDecode)).toBe('あ');
  });
});

describe('1 行ずつ', () => {
  it('行ごとに変換し、読めない行にも 1 行を出す', () => {
    const { output, notes } = convert('44GC\n\n4*\r\n44GE', { perLine: true });
    expect(output).toBe('あ\n\n（読めません）\nい');
    expect(notes).toEqual([expect.stringContaining('3 行目: ')]);
  });

  it('結果の改行は \\n と書いて、行の数をそろえる', () => {
    expect(out(`${Buffer.from('a\nb').toString('base64')}\n44GC`, { perLine: true })).toBe('a\\nb\nあ');
  });
});

describe('境界', () => {
  it('空の入力は空のまま返す', () => {
    for (const operation of ['b64-decode', 'b64-encode', 'url-decode', 'url-encode']) {
      expect(out('', { operation })).toBe('');
    }
  });

  it('数 MB の入力でも固まらない', () => {
    const text = 'あいうえおabc\n'.repeat(200_000);
    const started = performance.now();
    const encoded = out(text, encode);
    expect(out(encoded)).toBe(text);
    expect(out(out(text, urlEncode), urlDecode)).toBe(text);
    expect(performance.now() - started).toBeLessThan(15_000);
  });
});
