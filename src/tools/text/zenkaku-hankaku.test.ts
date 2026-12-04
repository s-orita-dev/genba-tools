import { describe, expect, it } from 'vitest';
import { defaultOptions, type OptionValues } from '../types';
import { tool } from './zenkaku-hankaku';

function convert(input: string, overrides: OptionValues = {}): string {
  const result = tool.run(input, { ...defaultOptions(tool.options), ...overrides });
  if (!result.ok) throw new Error(result.message);
  return result.output;
}

const ALL = { alnum: true, symbol: true, space: true, kana: true };

describe('全角を半角に', () => {
  it('最初の設定では、英数字・記号・スペースを半角にし、カタカナは変えない', () => {
    expect(convert('ＡＢＣ　１２３！カタカナ')).toBe('ABC 123!カタカナ');
  });

  it('カタカナを選ぶと、濁点の付く字は 2 文字の半角になる', () => {
    expect(convert('ガギグ・パー。', { ...ALL })).toBe('ｶﾞｷﾞｸﾞ･ﾊﾟｰ｡');
  });

  it('選んでいない種類は変えない', () => {
    expect(convert('Ａ１！　ア', { alnum: true, symbol: false, space: false, kana: false })).toBe('A1！　ア');
  });

  it('ひらがなと漢字は変えない', () => {
    expect(convert('ひらがな漢字', { ...ALL })).toBe('ひらがな漢字');
  });
});

describe('半角を全角に', () => {
  const toZenkaku = { direction: 'to-zenkaku' };

  it('英数字・記号・スペースを全角にする', () => {
    expect(convert('ABC 123!', toZenkaku)).toBe('ＡＢＣ　１２３！');
  });

  it('半角カタカナの濁点と半濁点を、1 文字にまとめる', () => {
    expect(convert('ｶﾞｷﾞｸﾞ･ﾊﾟｰ｡ｳﾞ', { ...toZenkaku, ...ALL })).toBe('ガギグ・パー。ヴ');
  });

  it('濁点の付かない字の後ろの濁点は、そのまま全角の濁点にする', () => {
    expect(convert('ｱﾞ', { ...toZenkaku, ...ALL })).toBe('ア゛');
  });

  it('全角にして半角に戻すと、元の文章に戻る', () => {
    const original = 'Order #12: ｶﾞｲﾄﾞ (v2.0) ~ ﾊﾟｰﾂ';
    const zenkaku = convert(original, { ...toZenkaku, ...ALL });
    expect(convert(zenkaku, { ...ALL })).toBe(original);
  });
});

describe('受け付けない入力', () => {
  it('種類を 1 つも選んでいないときは、理由を返す', () => {
    const result = tool.run('abc', { direction: 'to-hankaku', alnum: false, symbol: false, space: false, kana: false });
    expect(result).toEqual({ ok: false, message: expect.stringContaining('1 つ以上') });
  });

  it('空の入力は空のまま返す', () => {
    expect(convert('')).toBe('');
  });

  it('半角にできないカタカナは残し、どの字を残したかを知らせる', () => {
    const result = tool.run('ガッコウ ヰ ヵ ヴ ヰ', { direction: 'to-hankaku', alnum: true, symbol: true, space: true, kana: true });
    expect(result).toEqual({
      ok: true,
      output: 'ｶﾞｯｺｳ ヰ ヵ ｳﾞ ヰ',
      warnings: ['半角カタカナの無い文字は、そのまま残しました: ヰ、ヵ'],
    });
  });

  it('カタカナを変換しない設定や、ひらがな・漢字では、残した字を知らせない', () => {
    const off = tool.run('ヰ', { direction: 'to-hankaku', alnum: true, symbol: false, space: false, kana: false });
    expect(off).toEqual({ ok: true, output: 'ヰ', warnings: [] });
    const others = tool.run('ひらがな漢字', { direction: 'to-hankaku', alnum: true, symbol: true, space: true, kana: true });
    expect(others).toEqual({ ok: true, output: 'ひらがな漢字', warnings: [] });
  });
});
