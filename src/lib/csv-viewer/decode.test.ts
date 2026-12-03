import { describe, expect, it } from 'vitest';
import { encodeText } from '../encoding/encoding';
import { decodeFast, detectEncodingFast } from './decode';

describe('decodeFast', () => {
  it('Shift_JIS（半角カナ、機種依存文字を含む）と UTF-8 の BOM を、encoding-japanese と同じ文字に読む', () => {
    const text = 'ｱｲｳ,山田太郎,①Ⅱ㈱,00123\r\n';
    expect(decodeFast(encodeText(text, 'sjis').bytes, 'sjis')).toBe(text);
    expect(decodeFast(encodeText(text, 'utf8-bom').bytes, 'utf8-bom')).toBe(text);
    expect(decodeFast(encodeText(text, 'utf16le').bytes, 'utf16le')).toBe(text);
  });
});

describe('detectEncodingFast', () => {
  it('大きなファイルでは先頭だけを見て判定する（途中で切れた文字に惑わされない）', () => {
    const line = '山田太郎,東京都千代田区,テスト\n';
    const big = line.repeat(30_000);
    expect(detectEncodingFast(encodeText(big, 'utf8').bytes)).toBe('utf8');
    expect(detectEncodingFast(encodeText(big, 'sjis').bytes)).toBe('sjis');
  });
});
