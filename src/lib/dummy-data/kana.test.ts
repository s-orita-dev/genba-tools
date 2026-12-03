import { describe, expect, it } from 'vitest';
import { toHankakuKana, toKatakana, toRomaji } from './kana';
import { FEMALE_NAMES, MALE_NAMES, SURNAMES } from './names';

describe('読みの変換', () => {
  it.each([
    ['さとう', 'Sato'],
    ['いのうえ', 'Inoue'],
    ['ゆうこ', 'Yuko'],
    ['おおの', 'Ono'],
    ['しょうた', 'Shota'],
    ['りょうこ', 'Ryoko'],
    ['はっとり', 'Hattori'],
    ['まっちゃ', 'Matcha'],
    ['けんいち', 'Kenichi'],
    ['じゅんこ', 'Junko'],
  ])('%s をローマ字にすると %s', (kana, romaji) => {
    expect(toRomaji(kana)).toBe(romaji);
  });

  it('カタカナと半角カナにする', () => {
    expect(toKatakana('やまざき　ぱん')).toBe('ヤマザキ　パン');
    expect(toHankakuKana('ヤマザキ　パン')).toBe('ﾔﾏｻﾞｷ ﾊﾟﾝ');
  });
});

describe('氏名の表', () => {
  it('姓は 100 以上、名は男女それぞれ 50 以上ある', () => {
    expect(SURNAMES.length).toBeGreaterThanOrEqual(100);
    expect(MALE_NAMES.length).toBeGreaterThanOrEqual(50);
    expect(FEMALE_NAMES.length).toBeGreaterThanOrEqual(50);
  });

  it('どの読みも、ひらがなだけで、ローマ字にすると英字だけになる', () => {
    for (const { kanji, kana } of [...SURNAMES, ...MALE_NAMES, ...FEMALE_NAMES]) {
      expect(kanji, kana).not.toBe('');
      expect(kana, kanji).toMatch(/^[ぁ-ゖ]+$/);
      expect(toRomaji(kana), kanji).toMatch(/^[A-Z][a-z]+$/);
    }
  });

  it('同じ漢字が 2 回入っていない', () => {
    for (const table of [SURNAMES, MALE_NAMES, FEMALE_NAMES]) {
      const kanji = table.map((n) => n.kanji);
      expect(new Set(kanji).size).toBe(kanji.length);
    }
  });
});
