import { describe, expect, it } from 'vitest';
import { defaultOptions, type OptionValues, type TextResult } from '../types';
import { tool } from './kana-convert';

function convertFull(input: string, overrides: OptionValues = {}): Extract<TextResult, { ok: true }> {
  const result = tool.run(input, { ...defaultOptions(tool.options), ...overrides });
  if (!result.ok) throw new Error(result.message);
  return result;
}
const convert = (input: string, overrides: OptionValues = {}) => convertFull(input, overrides).output;

describe('ひらがなとカタカナ', () => {
  it('ひらがなをカタカナにし、漢字・英数字・長音はそのまま残す', () => {
    expect(convert('きょうはゔぁいおりん、ABC123、漢字ー', { mode: 'hira-to-kata' })).toBe('キョウハヴァイオリン、ABC123、漢字ー');
  });

  it('カタカナをひらがなにする。小さいヵヶ と 踊り字も対応する', () => {
    expect(convert('ヴァイオリン ヵヶ ヽヾ', { mode: 'kata-to-hira' })).toBe('ゔぁいおりん ゕゖ ゝゞ');
  });

  it('ひらがなの無い「ヷ」は、「わ」と濁点に分ける', () => {
    expect(convert('ヷ', { mode: 'kata-to-hira' })).toBe('わ゛');
  });

  it('結合用の濁点で分かれた字を、1 文字にまとめる', () => {
    expect(convert('か\u3099は\u309A', { mode: 'hira-to-kata' })).toBe('ガパ');
  });

  it('全角の濁点「゛」が後ろに付いた字も、1 文字にまとめる', () => {
    expect(convert('カ゛ハ゜', { mode: 'kata-to-hira' })).toBe('がぱ');
  });

  it('まとめる設定を外すと、分かれたまま残す', () => {
    expect(convert('か\u3099', { mode: 'hira-to-kata', compose: false })).toBe('カ\u3099');
  });

  it('濁点の付かない字の後ろの濁点は、まとめない', () => {
    expect(convert('ア゛', { mode: 'kata-to-hira' })).toBe('あ゛');
  });
});

describe('全角カタカナと半角カタカナ', () => {
  it('濁音と半濁音は、半角では 2 文字に分ける', () => {
    expect(convert('ガギグ・パーヴヷ。', { mode: 'zen-to-han' })).toBe('ｶﾞｷﾞｸﾞ･ﾊﾟｰｳﾞﾜﾞ｡');
  });

  it('結合用の濁点は、半角の濁点にする', () => {
    expect(convert('カ\u3099ハ\u309A', { mode: 'zen-to-han' })).toBe('ｶﾞﾊﾟ');
  });

  it('半角の無い字は残し、その字を知らせる', () => {
    const result = convertFull('ヰヱヵ', { mode: 'zen-to-han' });
    expect(result.output).toBe('ヰヱヵ');
    expect(result.warnings?.[0]).toContain('ヰ、ヱ、ヵ');
  });

  it('ひらがなは、設定したときだけ半角カタカナにする', () => {
    expect(convert('やまだ たろう', { mode: 'zen-to-han' })).toBe('やまだ たろう');
    expect(convert('やまだ たろう', { mode: 'zen-to-han', includeHiragana: true })).toBe('ﾔﾏﾀﾞ ﾀﾛｳ');
  });

  it('半角を全角にするとき、「ｶﾞ」は 1 文字の「ガ」にまとめる', () => {
    expect(convert('ｶﾞｷﾞｸﾞ･ﾊﾟｰｳﾞﾜﾞ｡', { mode: 'han-to-zen' })).toBe('ガギグ・パーヴヷ。');
  });

  it('まとめられない濁点は、全角の濁点にする', () => {
    expect(convert('ｱﾞ', { mode: 'han-to-zen' })).toBe('ア゛');
  });

  it('半角にして全角に戻すと、元に戻る', () => {
    const original = 'データベース・パスワード';
    expect(convert(convert(original, { mode: 'zen-to-han' }), { mode: 'han-to-zen' })).toBe(original);
  });
});

describe('ローマ字', () => {
  const toHira = (text: string) => convert(text, { mode: 'romaji-to-hira' });

  it('ヘボン式と訓令式の両方を読む', () => {
    expect(toHira('shinbun sinbun')).toBe('しんぶん しんぶん');
    expect(toHira('chiizu tiizu tsukue tukue')).toBe('ちいず ちいず つくえ つくえ');
  });

  it('b・m・p の前の「m」は「ん」にする（ヘボン式）', () => {
    expect(toHira('shimbun kammuri tempura')).toBe('しんぶん かんむり てんぷら');
    expect(convert('KAMMURI', { mode: 'romaji-to-kata' })).toBe('カンムリ');
  });

  it('「n」の扱い: 母音の前は次の音節、それ以外と「nn」と「n\'」は「ん」', () => {
    expect(toHira('konnichiwa')).toBe('こんにちわ');
    expect(toHira('onna onnna')).toBe('おんな おんな');
    expect(toHira("kan'i kani")).toBe('かんい かに');
    expect(toHira('hon')).toBe('ほん');
  });

  it('同じ子音が 2 つ続くときと「tch」は「っ」にする', () => {
    expect(toHira('kitte matcha kocchi')).toBe('きって まっちゃ こっち');
  });

  it('大文字も読み、かなの後ろの「-」は長音にする', () => {
    expect(convert('KOHI-', { mode: 'romaji-to-kata' })).toBe('コヒー');
    expect(convert('Tanaka Taro', { mode: 'romaji-to-kata' })).toBe('タナカ タロ');
  });

  it('読めない綴りは残して知らせる。数字や記号はそのまま', () => {
    const result = convertFull('qa ka 2024-01', { mode: 'romaji-to-hira' });
    expect(result.output).toBe('qa か 2024-01');
    expect(result.warnings?.[0]).toContain('qa');
  });
});

describe('境界', () => {
  it('空の入力は空のまま返す', () => {
    for (const choice of ['hira-to-kata', 'kata-to-hira', 'zen-to-han', 'han-to-zen', 'romaji-to-hira', 'romaji-to-kata']) {
      expect(convert('', { mode: choice })).toBe('');
    }
  });

  it('サロゲートペアと CRLF は壊さない', () => {
    expect(convert('𠮷野\r\nあ😀', { mode: 'hira-to-kata' })).toBe('𠮷野\r\nア😀');
    expect(convert('𠮷 ka\r\n', { mode: 'romaji-to-hira' })).toBe('𠮷 か\r\n');
  });

  it('知らない向きは、選び直すように知らせる', () => {
    expect(tool.run('a', { mode: 'unknown', compose: true, includeHiragana: false }).ok).toBe(false);
  });

  it('10 万行でも固まらない', () => {
    const input = Array.from({ length: 100_000 }, () => 'がぎぐ ｶﾞｷﾞｸﾞ tokyo').join('\n');
    const started = performance.now();
    for (const choice of ['hira-to-kata', 'zen-to-han', 'han-to-zen', 'romaji-to-kata']) convert(input, { mode: choice });
    expect(performance.now() - started).toBeLessThan(15_000);
  });
});
