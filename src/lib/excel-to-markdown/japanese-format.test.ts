import { describe, expect, it } from 'vitest';
import { addNumberFormats, hasJapaneseEra, resolveJapaneseEra } from './japanese-format';

// Excel の日付の通し番号。
const SERIAL = {
  '1989-01-07': 32515, // 昭和 64 年の最後の日
  '1989-01-08': 32516, // 平成元年
  '2019-04-30': 43585, // 平成 31 年の最後の日
  '2019-05-01': 43586, // 令和元年
  '2024-04-01': 45383,
};

describe('和暦の書式', () => {
  it('g と e の組を和暦と見なし、引用符の中の文字は見ない', () => {
    expect(hasJapaneseEra('ggge"年"m"月"d"日"')).toBe(true);
    expect(hasJapaneseEra('[$-411]ge.m.d')).toBe(true);
    expect(hasJapaneseEra('yyyy"年"m"月"d"日"')).toBe(false);
    expect(hasJapaneseEra('"ge"yyyy')).toBe(false);
    expect(hasJapaneseEra('General')).toBe(false);
  });

  it.each([
    ['ggge"年"m"月"d"日"', SERIAL['2024-04-01'], '"令和6""年"m"月"d"日"'],
    ['gge', SERIAL['2024-04-01'], '"令6"'],
    ['ge.m.d', SERIAL['2024-04-01'], '"R6".m.d'],
    ['gggee', SERIAL['2024-04-01'], '"令和06"'],
    ['ggge', SERIAL['1989-01-07'], '"昭和64"'],
    ['ggge', SERIAL['1989-01-08'], '"平成1"'],
    ['ge', SERIAL['2019-04-30'], '"H31"'],
    ['ge', SERIAL['2019-05-01'], '"R1"'],
    ['[$-411]ge\\.m', SERIAL['2024-04-01'], '[$-411]"R6"\\.m'],
  ])('%s を %d の日付で置き換えると %s になる', (format, serial, expected) => {
    expect(resolveJapaneseEra(format, serial)).toBe(expected);
  });
});

describe('addNumberFormats', () => {
  const FORMATS = { 14: 'yyyy/m/d', 31: 'yyyy"年"m"月"d"日"' };

  it('既にある numFmts に足す。ファイルが定義している番号は変えない', () => {
    const xml = '<styleSheet><numFmts count="1"><numFmt numFmtId="14" formatCode="m/d"/></numFmts></styleSheet>';
    expect(addNumberFormats(xml, FORMATS)).toBe(
      '<styleSheet><numFmts count="1"><numFmt numFmtId="14" formatCode="m/d"/>' +
        '<numFmt numFmtId="31" formatCode="yyyy&quot;年&quot;m&quot;月&quot;d&quot;日&quot;"/></numFmts></styleSheet>',
    );
  });

  it('numFmts が無ければ作る', () => {
    expect(addNumberFormats('<styleSheet xmlns="x"><fonts/></styleSheet>', { 14: 'yyyy/m/d' })).toBe(
      '<styleSheet xmlns="x"><numFmts><numFmt numFmtId="14" formatCode="yyyy/m/d"/></numFmts><fonts/></styleSheet>',
    );
    expect(addNumberFormats('<styleSheet><numFmts count="0"/></styleSheet>', { 14: 'yyyy/m/d' })).toBe(
      '<styleSheet><numFmts><numFmt numFmtId="14" formatCode="yyyy/m/d"/></numFmts></styleSheet>',
    );
  });
});
