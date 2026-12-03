import { describe, expect, it } from 'vitest';
import { civilFromDays, daysFromCivil, formatIso, formatJapanese, parseSeirekiSerial, toSerial, weekdayName, weekdayOf } from './date';

describe('暦の計算', () => {
  it('日数と年月日を行き来できる', () => {
    for (const days of [-719162, -1, 0, 1, 11016, 19723, 2932896]) {
      expect(daysFromCivil(civilFromDays(days))).toBe(days);
    }
    expect(civilFromDays(0)).toEqual({ y: 1970, m: 1, d: 1 });
    expect(daysFromCivil({ y: 2000, m: 3, d: 1 }) - daysFromCivil({ y: 2000, m: 2, d: 28 })).toBe(2);
  });

  it('曜日を出す', () => {
    expect(weekdayName({ y: 2024, m: 4, d: 1 })).toBe('月');
    expect(weekdayName({ y: 1970, m: 1, d: 1 })).toBe('木');
    expect(weekdayName({ y: 1969, m: 12, d: 31 })).toBe('水');
    expect(weekdayOf(toSerial(1970, 1, 1))).toBe(4);
  });

  it('toSerial は、あふれた月と日を前後に繰り越す（Date.UTC と同じ）', () => {
    expect(toSerial(2024, 13, 1)).toBe(daysFromCivil({ y: 2025, m: 1, d: 1 }));
    expect(toSerial(2024, 3, 0)).toBe(daysFromCivil({ y: 2024, m: 2, d: 29 }));
    expect(toSerial(2024, 0, 1)).toBe(daysFromCivil({ y: 2023, m: 12, d: 1 }));
    for (const [y, m, d] of [[2007, 1, 1], [2026, 12, 31], [2099, 2, 28], [2024, 12, 32], [1970, 1, 1]] as const) {
      expect(toSerial(y, m, d)).toBe(Math.round(Date.UTC(y, m - 1, d) / 86_400_000));
    }
  });

  it('Date を使わないので、端末のタイムゾーンに左右されない', () => {
    expect(formatIso(toSerial(2026, 5, 6))).toBe('2026-05-06');
    expect(formatJapanese(toSerial(2026, 12, 3))).toBe('2026 年 12 月 3 日（木）');
  });
});

describe('parseSeirekiSerial', () => {
  it('西暦の日付を読み、無い日付と和暦は読まない', () => {
    expect(parseSeirekiSerial('２０２６年５月６日')).toBe(toSerial(2026, 5, 6));
    expect(parseSeirekiSerial('2024.2.29')).toBe(toSerial(2024, 2, 29));
    expect(parseSeirekiSerial('2025-02-29')).toBeNull();
    expect(parseSeirekiSerial('R6.4.1')).toBeNull();
  });
});
