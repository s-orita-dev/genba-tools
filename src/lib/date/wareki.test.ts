import { describe, expect, it } from 'vitest';
import { formatWareki, parseDate } from './wareki';

describe('parseDate', () => {
  it('西暦と和暦の日付を読み、年だけは日付として扱わない', () => {
    expect(parseDate('R6.4.1')).toEqual({ ok: true, value: { y: 2024, m: 4, d: 1 } });
    expect(parseDate('2024/04/01')).toEqual({ ok: true, value: { y: 2024, m: 4, d: 1 } });
    expect(parseDate('2024').ok).toBe(false);
  });
});

describe('formatWareki', () => {
  it('改元の日から新しい元号で書く', () => {
    expect(formatWareki({ y: 2019, m: 4, d: 30 }, 'kanji', true)).toBe('平成31年4月30日');
    expect(formatWareki({ y: 2019, m: 5, d: 1 }, 'kanji', true)).toBe('令和元年5月1日');
  });
});
