// 大きなファイルを速く文字にする。判定は先頭だけで行い、変換はブラウザの TextDecoder に任せる。
// encoding-japanese の変換は配列を経由するため、数十 MB では数秒かかる。
import { decodeText, detectEncoding, type EncodingId } from '../encoding/encoding';

const DECODER_LABEL: Readonly<Record<EncodingId, string>> = {
  utf8: 'utf-8',
  'utf8-bom': 'utf-8',
  sjis: 'shift_jis',
  eucjp: 'euc-jp',
  jis: 'iso-2022-jp',
  utf16le: 'utf-16le',
  utf16be: 'utf-16be',
};

const SAMPLE_BYTES = 256 * 1024;

/**
 * 先頭の 256 KB で文字コードを判定する。途中で切れた文字が判定を狂わせないよう、
 * 最後の改行までで区切る。
 */
export function detectEncodingFast(bytes: Uint8Array): EncodingId | null {
  if (bytes.length <= SAMPLE_BYTES) return detectEncoding(bytes);
  let end = SAMPLE_BYTES;
  while (end > 0 && bytes[end - 1] !== 0x0a) end--;
  return detectEncoding(bytes.subarray(0, end > 0 ? end : SAMPLE_BYTES));
}

/** TextDecoder で文字にする（BOM は落とす）。使えない環境では encoding-japanese で読む。 */
export function decodeFast(bytes: Uint8Array, encoding: EncodingId): string {
  if (typeof TextDecoder === 'undefined') return decodeText(bytes, encoding);
  try {
    return new TextDecoder(DECODER_LABEL[encoding]).decode(bytes);
  } catch (error) {
    // その文字コードを知らない TextDecoder もある。遅いが確実な方法で読む。
    if (error instanceof RangeError) return decodeText(bytes, encoding);
    throw error;
  }
}
