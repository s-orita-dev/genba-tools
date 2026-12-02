import { describe, expect, it } from 'vitest';
import { ENCODING_IDS, decodeText, detectEncoding, encodeText } from './encoding';

const SAMPLE = '氏名,住所\r\n山田太郎,東京都千代田区１－１\r\nｶﾀｶﾅ,①㈱\r\n';

describe('文字コードの判定', () => {
  it.each(ENCODING_IDS)('%s で書いたファイルを同じ文字コードと判定する', (id) => {
    expect(detectEncoding(encodeText(SAMPLE, id).bytes)).toBe(id);
  });

  it('ASCII だけのファイルは UTF-8 と判定する', () => {
    expect(detectEncoding(new TextEncoder().encode('id,name\n1,abc\n'))).toBe('utf8');
  });

  it('空のファイルは UTF-8 と判定する', () => {
    expect(detectEncoding(new Uint8Array())).toBe('utf8');
  });

  it('バイナリは判定できない', () => {
    expect(detectEncoding(Uint8Array.from([0x00, 0xff, 0x00, 0x81, 0x00, 0x00, 0xfe, 0x01]))).toBeNull();
  });
});

describe('変換', () => {
  it.each(ENCODING_IDS)('%s に変換して読み戻すと元の文字に戻る', (id) => {
    const { bytes, altered } = encodeText(SAMPLE, id);
    expect(decodeText(bytes, id)).toBe(SAMPLE);
    expect(altered).toEqual([]);
  });

  it('Shift_JIS のバイト列は Windows で読める並びになる', () => {
    expect(Array.from(encodeText('あ①', 'sjis').bytes)).toEqual([0x82, 0xa0, 0x87, 0x40]);
  });

  it('BOM 付き UTF-8 は先頭に BOM が付き、読み戻すと BOM は消える', () => {
    const { bytes } = encodeText('あ', 'utf8-bom');
    expect(Array.from(bytes.subarray(0, 3))).toEqual([0xef, 0xbb, 0xbf]);
    expect(decodeText(bytes, 'utf8-bom')).toBe('あ');
  });

  it('BOM 無しの UTF-8 には BOM が付かない', () => {
    expect(Array.from(encodeText('あ', 'utf8').bytes)).toEqual([0xe3, 0x81, 0x82]);
  });

  it('Shift_JIS で表せない文字を、重複なしで報告する', () => {
    expect(encodeText('𠮷野家と😀と😀', 'sjis').altered).toEqual([
      { char: '𠮷', becomes: '?' },
      { char: '😀', becomes: '?' },
    ]);
  });

  it('似た別の文字に置き換わるものも報告する', () => {
    expect(encodeText('1−2', 'sjis').altered).toEqual([{ char: '−', becomes: '－' }]);
  });

  it('UTF-8 への変換では、置き換わる文字は出ない', () => {
    expect(encodeText('𠮷😀−', 'utf8').altered).toEqual([]);
  });
});

describe('改行', () => {
  const mixed = 'a\r\nb\nc\rd';

  it('そのままを選ぶと変えない', () => {
    expect(decodeText(encodeText(mixed, 'utf8', 'keep').bytes, 'utf8')).toBe(mixed);
  });

  it('LF にそろえる', () => {
    expect(decodeText(encodeText(mixed, 'utf8', 'lf').bytes, 'utf8')).toBe('a\nb\nc\nd');
  });

  it('CRLF にそろえる', () => {
    expect(decodeText(encodeText(mixed, 'utf8', 'crlf').bytes, 'utf8')).toBe('a\r\nb\r\nc\r\nd');
  });
});
