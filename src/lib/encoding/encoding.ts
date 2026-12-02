import Encoding from 'encoding-japanese';

export type EncodingId = 'utf8' | 'utf8-bom' | 'sjis' | 'eucjp' | 'jis' | 'utf16le' | 'utf16be';

export type Newline = 'keep' | 'lf' | 'crlf';

type LibName = 'UTF8' | 'SJIS' | 'EUCJP' | 'JIS' | 'UTF16LE' | 'UTF16BE';

interface EncodingSpec {
  label: string;
  lib: LibName;
  /** 先頭に付ける BOM。付けない文字コードは空。 */
  bom: readonly number[];
  /** Unicode の全文字を表せるか。表せない文字コードだけ、変換できない文字を調べる。 */
  unicode: boolean;
}

export const ENCODINGS: Record<EncodingId, EncodingSpec> = {
  utf8: { label: 'UTF-8', lib: 'UTF8', bom: [], unicode: true },
  'utf8-bom': { label: 'UTF-8（BOM 付き）', lib: 'UTF8', bom: [0xef, 0xbb, 0xbf], unicode: true },
  sjis: { label: 'Shift_JIS（CP932）', lib: 'SJIS', bom: [], unicode: false },
  eucjp: { label: 'EUC-JP', lib: 'EUCJP', bom: [], unicode: false },
  jis: { label: 'ISO-2022-JP（JIS）', lib: 'JIS', bom: [], unicode: false },
  utf16le: { label: 'UTF-16LE（BOM 付き）', lib: 'UTF16LE', bom: [0xff, 0xfe], unicode: true },
  utf16be: { label: 'UTF-16BE（BOM 付き）', lib: 'UTF16BE', bom: [0xfe, 0xff], unicode: true },
};

export const ENCODING_IDS = Object.keys(ENCODINGS) as EncodingId[];

export function isEncodingId(value: string): value is EncodingId {
  return value in ENCODINGS;
}

function startsWith(bytes: Uint8Array, prefix: readonly number[]): boolean {
  return prefix.length > 0 && prefix.every((b, i) => bytes[i] === b);
}

// BOM があれば判定は確定する。推測より先に見る。
const BOM_ORDER: readonly EncodingId[] = ['utf8-bom', 'utf16le', 'utf16be'];

const LIB_TO_ID: Partial<Record<string, EncodingId>> = {
  ASCII: 'utf8',
  UTF8: 'utf8',
  SJIS: 'sjis',
  EUCJP: 'eucjp',
  JIS: 'jis',
  UTF16LE: 'utf16le',
  UTF16BE: 'utf16be',
  // BOM の無い UTF-16 は、Windows で一般的な LE として扱う。
  UTF16: 'utf16le',
};

/** 文字コードを判定する。バイナリなど判定できないものは null。 */
export function detectEncoding(bytes: Uint8Array): EncodingId | null {
  if (bytes.length === 0) return 'utf8';
  const byBom = BOM_ORDER.find((id) => startsWith(bytes, ENCODINGS[id].bom));
  if (byBom) return byBom;
  const detected = Encoding.detect(bytes);
  return (detected && LIB_TO_ID[detected]) || null;
}

export function decodeText(bytes: Uint8Array, from: EncodingId): string {
  const spec = ENCODINGS[from];
  const body = startsWith(bytes, spec.bom) ? bytes.subarray(spec.bom.length) : bytes;
  const codes = Encoding.convert(body, { to: 'UNICODE', from: spec.lib, type: 'array' });
  return Encoding.codeToString(codes);
}

function convertNewline(text: string, newline: Newline): string {
  if (newline === 'keep') return text;
  const lf = text.replace(/\r\n?/g, '\n');
  return newline === 'lf' ? lf : lf.replace(/\n/g, '\r\n');
}

function encodeBody(text: string, lib: LibName): number[] {
  return Encoding.convert(Encoding.stringToCode(text), { to: lib, from: 'UNICODE', type: 'array' });
}

export interface AlteredChar {
  char: string;
  /** 変換後のファイルを読み戻したときに見える文字。表せない文字は「?」になる。 */
  becomes: string;
}

/**
 * 変換すると別の文字になるものを、重複なしで返す。
 * 表せずに「?」になる文字のほか、「−」(U+2212) が「－」(U+FF0D) になるような、
 * 見た目が似た別の文字への置き換わりも含む。
 */
function findAltered(text: string, spec: EncodingSpec): AlteredChar[] {
  if (spec.unicode) return [];
  const result: AlteredChar[] = [];
  for (const char of new Set(Array.from(text))) {
    if (char.charCodeAt(0) < 0x80) continue;
    const becomes = Encoding.codeToString(
      Encoding.convert(encodeBody(char, spec.lib), { to: 'UNICODE', from: spec.lib, type: 'array' }),
    );
    if (becomes !== char) result.push({ char, becomes });
  }
  return result;
}

export interface EncodeResult {
  bytes: Uint8Array<ArrayBuffer>;
  altered: AlteredChar[];
}

export function encodeText(text: string, to: EncodingId, newline: Newline = 'keep'): EncodeResult {
  const spec = ENCODINGS[to];
  const normalized = convertNewline(text, newline);
  const body = encodeBody(normalized, spec.lib);
  return {
    bytes: Uint8Array.from([...spec.bom, ...body]),
    altered: findAltered(normalized, spec),
  };
}
