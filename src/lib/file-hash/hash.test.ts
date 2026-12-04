import { describe, expect, it } from 'vitest';
import { checkExpected, extractExpected, hashText, planHash, startHash, WEB_CRYPTO_LIMIT, type AlgorithmId } from './hash';
import { createCrc32, createMd5, createSha1, createSha256, toHex, type Hasher } from './hashers';

const bytes = (text: string) => new TextEncoder().encode(text);
const MILLION_A = 'a'.repeat(1_000_000);
const NIST_448 = 'abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq';

function hex(create: () => Hasher, text: string, pieces = 1): string {
  const hasher = create();
  const data = bytes(text);
  const size = Math.ceil(data.length / pieces);
  for (let i = 0; i < data.length; i += size) hasher.update(data.subarray(i, i + size));
  return toHex(hasher.digest());
}

// 公開されているテストベクター: MD5 は RFC 1321 の付録、SHA は NIST の例（FIPS 180-2 付録）、
// CRC32 は "123456789" の検査値 cbf43926（ISO-HDLC）。
describe('自前の実装をテストベクターで確かめる', () => {
  it('MD5', () => {
    expect(hex(createMd5, '')).toBe('d41d8cd98f00b204e9800998ecf8427e');
    expect(hex(createMd5, 'abc')).toBe('900150983cd24fb0d6963f7d28e17f72');
    expect(hex(createMd5, 'message digest')).toBe('f96b697d7cb7938d525a2f31aaf161d0');
    expect(hex(createMd5, '12345678901234567890123456789012345678901234567890123456789012345678901234567890')).toBe(
      '57edf4a22be3c955ac49da2e2107b67a',
    );
    expect(hex(createMd5, MILLION_A, 7)).toBe('7707d6ae4e027c70eea2a935c2296f21');
  });

  it('SHA-1', () => {
    expect(hex(createSha1, '')).toBe('da39a3ee5e6b4b0d3255bfef95601890afd80709');
    expect(hex(createSha1, 'abc')).toBe('a9993e364706816aba3e25717850c26c9cd0d89d');
    expect(hex(createSha1, NIST_448)).toBe('84983e441c3bd26ebaae4aa1f95129e5e54670f1');
    expect(hex(createSha1, MILLION_A, 13)).toBe('34aa973cd4c4daa4f61eeb2bdbad27316534016f');
  });

  it('SHA-256', () => {
    expect(hex(createSha256, '')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    expect(hex(createSha256, 'abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(hex(createSha256, NIST_448)).toBe('248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1');
    expect(hex(createSha256, MILLION_A, 3)).toBe('cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0');
  });

  it('CRC32', () => {
    expect(hex(createCrc32, '')).toBe('00000000');
    expect(hex(createCrc32, '123456789')).toBe('cbf43926');
    expect(hex(createCrc32, 'The quick brown fox jumps over the lazy dog')).toBe('414fa339');
  });

  it('どこで分けて渡しても、一度に渡したときと同じ値になる（ブロックの境目の前後を含む）', () => {
    const text = 'x'.repeat(200);
    for (const create of [createMd5, createSha1, createSha256, createCrc32]) {
      const whole = hex(create, text);
      for (const pieces of [2, 3, 5, 64, 199, 200]) expect(hex(create, text, pieces)).toBe(whole);
    }
    // 長さが 55・56・63・64 バイトの境目（埋め草が 1 ブロックに収まるかどうか）。
    for (const n of [55, 56, 63, 64, 65, 119, 120]) {
      const text2 = 'b'.repeat(n);
      expect(hex(createSha256, text2, 2)).toBe(hex(createSha256, text2));
    }
  });
});

describe('Web Crypto と自前の実装が同じ値を出す', () => {
  it('SHA-1・SHA-256 を、Web Crypto の値と比べる', async () => {
    const data = new Uint8Array(100_003).map((_, i) => (i * 31 + 7) & 0xff);
    for (const [create, name] of [
      [createSha1, 'SHA-1'],
      [createSha256, 'SHA-256'],
    ] as const) {
      const hasher = create();
      hasher.update(data.subarray(0, 40_000));
      hasher.update(data.subarray(40_000));
      expect(toHex(hasher.digest())).toBe(toHex(new Uint8Array(await crypto.subtle.digest(name, data))));
    }
  });
});

describe('hashText', () => {
  it('文字を UTF-8 にしてハッシュ値を出す（SHA-512 は Web Crypto）', async () => {
    const values = await hashText('abc', ['sha256', 'sha1', 'sha512', 'md5', 'crc32']);
    expect(values).toEqual({
      sha256: 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
      sha1: 'a9993e364706816aba3e25717850c26c9cd0d89d',
      sha512:
        'ddaf35a193617abacc417349ae20413112e6fa4e89a97ea20a9eeee64b55d39a2192992a274fc1a836ba3c23a3feebbd454d4423643ce80e2a9ac94fa54ca49f',
      md5: '900150983cd24fb0d6963f7d28e17f72',
      crc32: '352441c2',
    });
    // 「日本語」の UTF-8（9 バイト）の MD5。Node の crypto.createHash('md5') の値と同じ。
    expect((await hashText('日本語', ['md5'])).md5).toBe('00110af8b4393ef3f72c50be5b332bec');
  });
});

describe('planHash と startHash', () => {
  const all: AlgorithmId[] = ['sha256', 'sha1', 'sha512', 'md5', 'crc32'];

  it('上限までは Web Crypto、上限を超えたら分けて計算し、SHA-512 は計算できないとする', () => {
    expect(planHash(1000, all)).toEqual({ webCrypto: ['sha256', 'sha1', 'sha512'], streaming: ['md5', 'crc32'], unavailable: [] });
    expect(planHash(WEB_CRYPTO_LIMIT + 1, all)).toEqual({ webCrypto: [], streaming: ['sha256', 'sha1', 'md5', 'crc32'], unavailable: ['sha512'] });
  });

  it('分けて渡した結果は、どちらの計算の仕方でも同じ', async () => {
    const data = new Uint8Array(1_000_000).map((_, i) => (i * 13) & 0xff);
    const viaWebCrypto = startHash(data.length, { webCrypto: ['sha256', 'sha1'], streaming: [], unavailable: [] });
    const viaStreaming = startHash(data.length, { webCrypto: [], streaming: ['sha256', 'sha1'], unavailable: [] });
    for (let i = 0; i < data.length; i += 65_536) {
      viaWebCrypto.update(data.subarray(i, i + 65_536));
      viaStreaming.update(data.subarray(i, i + 65_536));
    }
    expect(await viaWebCrypto.finish()).toEqual(await viaStreaming.finish());
  });
});

describe('期待する値との照合', () => {
  const sha = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad';
  const computed = [
    { source: 'a.zip', algorithm: 'sha256' as const, hex: sha },
    { source: 'a.zip', algorithm: 'md5' as const, hex: '900150983cd24fb0d6963f7d28e17f72' },
  ];

  it('大文字小文字と空白の違いを無視し、いろいろな書き方から値を取り出す', () => {
    expect(extractExpected(sha.toUpperCase())).toEqual([sha]);
    expect(extractExpected(`  ${sha.match(/../g)!.join(' ')}\n`)).toEqual([sha]);
    expect(extractExpected(`SHA256 (a.zip) = ${sha}`)).toEqual([sha]);
    expect(extractExpected(`${sha}  a.zip`)).toEqual([sha]);
    expect(extractExpected('違う文字')).toEqual([]);
  });

  it('certutil の古い形（2 桁ごとに空白）を、見出しと終わりの行ごと貼っても読む', () => {
    const spaced = sha.match(/../g)!.join(' ');
    const pasted = `SHA256 ハッシュ (対象 setup.txt):\r\n${spaced}\r\nCertUtil: -hashfile コマンドは正常に完了しました。`;
    expect(extractExpected(pasted)).toEqual([sha]);
    expect(checkExpected(pasted, computed)).toMatchObject({ kind: 'match', matches: [computed[0]] });
  });

  it('合う、合わない、読めないを返す', () => {
    expect(checkExpected('', computed)).toEqual({ kind: 'empty' });
    expect(checkExpected('xyz', computed)).toEqual({ kind: 'unreadable' });
    expect(checkExpected(` ${sha.toUpperCase()} `, computed)).toMatchObject({ kind: 'match', matches: [computed[0]] });
    expect(checkExpected('900150983CD24FB0D6963F7D28E17F72', computed)).toMatchObject({ kind: 'match', matches: [computed[1]] });
    expect(checkExpected('0'.repeat(64), computed)).toEqual({ kind: 'mismatch', expected: '0'.repeat(64), sameLength: ['sha256'] });
  });
});
