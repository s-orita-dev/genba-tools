import { describe, expect, it } from 'vitest';
import { codePointLabel, listNumbers, splitLines } from './text';

describe('splitLines', () => {
  it('CRLF・LF・CR のどれでも分け、最後の改行の後ろの空の行は数えない', () => {
    expect(splitLines('a\r\nb\nc\rd\n')).toEqual(['a', 'b', 'c', 'd']);
    expect(splitLines('a\n\nb')).toEqual(['a', '', 'b']);
    expect(splitLines('')).toEqual([]);
    expect(splitLines('\n')).toEqual(['']);
  });
});

describe('listNumbers', () => {
  it('20 個までは全部並べ、それより多いときは残りの数を書く', () => {
    expect(listNumbers([1, 2, 3])).toBe('1, 2, 3');
    const many = Array.from({ length: 23 }, (_, i) => i + 1);
    expect(listNumbers(many)).toBe(`${many.slice(0, 20).join(', ')} ほか 3 行`);
  });
});

describe('codePointLabel', () => {
  it('4 桁以上の大文字の 16 進で書く', () => {
    expect(codePointLabel('a')).toBe('U+0061');
    expect(codePointLabel('😀')).toBe('U+1F600');
  });
});
