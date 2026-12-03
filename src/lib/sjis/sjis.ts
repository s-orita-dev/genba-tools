// Shift_JIS（CP932）にしたときの姿を調べる。文字ツールと専用画面のツールが共通に使う。
import Encoding from 'encoding-japanese';

/**
 * 1 文字を Shift_JIS（CP932）にしたときの姿。
 * - ok: そのまま表せる
 * - altered: 表せるが、読み戻すと別の文字になる（「〜」U+301C が「～」U+FF5E になるなど）
 * - missing: 表せない。変換すると「?」の 1 バイトになる
 */
export interface SjisChar {
  bytes: readonly number[];
  status: 'ok' | 'altered' | 'missing';
  /** 読み戻したときの文字。status が ok なら元の文字と同じ。 */
  becomes: string;
}

// 同じ文字を何度も変換しないように覚えておく。10 万行の入力でも、文字の種類は限られる。
const cache = new Map<string, SjisChar>();

/** 1 文字（コードポイント 1 つ）を Shift_JIS（CP932）にする。 */
export function sjisOf(char: string): SjisChar {
  const code = char.codePointAt(0) ?? 0;
  // ASCII と半角カタカナは計算で決まる。大半の文字はここで済む。
  if (code < 0x80) return { bytes: [code], status: 'ok', becomes: char };
  if (code >= 0xff61 && code <= 0xff9f) return { bytes: [code - 0xfec0], status: 'ok', becomes: char };
  const known = cache.get(char);
  if (known) return known;
  const bytes = Encoding.convert(Encoding.stringToCode(char), { to: 'SJIS', from: 'UNICODE', type: 'array' });
  const becomes = Encoding.codeToString(Encoding.convert(bytes, { to: 'UNICODE', from: 'SJIS', type: 'array' }));
  // 表せない文字は、ライブラリが「?」（0x3F）に置き換える。
  const status = becomes === char ? 'ok' : bytes.length === 1 && bytes[0] === 0x3f ? 'missing' : 'altered';
  const result: SjisChar = { bytes, status, becomes };
  cache.set(char, result);
  return result;
}

/** 文章を Shift_JIS にしたときのバイト数。表せない文字は「?」の 1 バイトで数える。 */
export function sjisByteLength(text: string): number {
  let total = 0;
  for (const char of text) total += sjisOf(char).bytes.length;
  return total;
}
