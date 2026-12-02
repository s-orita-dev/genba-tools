import { describe, expect, it } from 'vitest';
import { defaultOptions, type OptionValues, type TextResult } from '../types';
import { tool } from './unicode-normalize';

function normalize(input: string, overrides: OptionValues = {}): Extract<TextResult, { ok: true }> {
  const result = tool.run(input, { ...defaultOptions(tool.options), ...overrides });
  if (!result.ok) throw new Error(result.message);
  return result;
}

// Mac のファイル名の形。濁点と半濁点が結合用の文字に分かれている。
const MAC_NAME = 'テ\u3099ータヘ\u3099ース設計書_ハ\u309Aスワート\u3099.xlsx';

describe('NFC', () => {
  it('分かれた濁点と半濁点を、1 文字にまとめる', () => {
    expect(normalize(MAC_NAME).output).toBe('データベース設計書_パスワード.xlsx');
  });

  it('変わった文字の数と、文字数の変化と、例を知らせる', () => {
    const { notes } = normalize(MAC_NAME);
    expect(notes?.[0]).toBe('4 文字が変わりました。文字数（コードポイント）は 24 から 20 になりました。');
    expect(notes?.[1]).toContain('テ\u3099（U+30C6 U+3099）→ デ（U+30C7）');
  });

  it('すでに NFC なら、変わらないことを知らせる', () => {
    const result = normalize('データベース');
    expect(result.output).toBe('データベース');
    expect(result.notes).toEqual(['変わった文字はありません。すでに NFC の形です。']);
  });
});

describe('NFD', () => {
  it('濁点を分けた形にする', () => {
    expect(normalize('ガ', { form: 'NFD' }).output).toBe('カ\u3099');
  });

  it('NFD にして NFC に戻すと、元に戻る', () => {
    const original = 'がぎぐ パピプ ヴ 漢字 abc';
    const nfd = normalize(original, { form: 'NFD' }).output;
    expect(normalize(nfd).output).toBe(original);
  });
});

describe('NFKC と NFKD', () => {
  it('全角英数、半角カタカナ、丸数字、㈱ をそろえる', () => {
    expect(normalize('ＡＢＣ１２３ ｶﾞｲﾄﾞ ① ㈱', { form: 'NFKC' }).output).toBe('ABC123 ガイド 1 (株)');
  });

  it('元に戻せないことを知らせる', () => {
    expect(normalize('①', { form: 'NFKC' }).notes?.at(-1)).toContain('元に戻せない');
  });

  it('NFKD は濁点を分ける', () => {
    expect(normalize('ｶﾞ', { form: 'NFKD' }).output).toBe('カ\u3099');
  });
});

describe('境界', () => {
  it('空の入力は空のまま返す', () => {
    expect(normalize('').output).toBe('');
  });

  it('サロゲートペアと CRLF は変えない', () => {
    expect(normalize('𠮷野\r\nか\u3099😀').output).toBe('𠮷野\r\nが😀');
  });

  it('知らない形は、選び直すように知らせる', () => {
    expect(tool.run('a', { form: 'NFX' }).ok).toBe(false);
  });

  it('10 万行でも固まらない', () => {
    const input = Array.from({ length: 100_000 }, (_, i) => `${i} ファイル_テ\u3099ータ.txt`).join('\n');
    const started = performance.now();
    const result = normalize(input);
    expect(performance.now() - started).toBeLessThan(5000);
    expect(result.notes?.[0]).toMatch(/^100000 文字が変わりました/);
  });
});
