import { describe, expect, it } from 'vitest';
import { sjisByteLength, sjisOf } from './sjis';

describe('sjisByteLength', () => {
  it('全角は 2 バイト、半角の英数字と半角カタカナは 1 バイトで数える', () => {
    expect(sjisByteLength('aｱあ漢')).toBe(6);
  });

  it('NEC と IBM の拡張文字も 2 バイトで数える', () => {
    expect(sjisByteLength('①Ⅰ㈱髙﨑')).toBe(10);
  });

  it('サロゲートペアは 1 文字として扱い、表せないので「?」の 1 バイトで数える', () => {
    expect(sjisOf('😀').status).toBe('missing');
    expect(sjisByteLength('😀')).toBe(1);
  });
});

describe('sjisOf', () => {
  it('表せる文字はバイト列を返し、読み戻すと別の文字になるものは altered にする', () => {
    expect(sjisOf('あ')).toEqual({ bytes: [0x82, 0xa0], status: 'ok', becomes: 'あ' });
    expect(sjisOf('ｱ')).toEqual({ bytes: [0xb1], status: 'ok', becomes: 'ｱ' });
    expect(sjisOf('〜').status).toBe('altered');
    expect(sjisOf('〜').becomes).toBe('～');
  });
});
