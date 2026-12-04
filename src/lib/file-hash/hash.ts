// ハッシュ値の方式と、ファイルの大きさに応じた計算の仕方、期待する値との照合。
import { createCrc32, createMd5, createSha1, createSha256, toHex, type Hasher } from './hashers';

export type AlgorithmId = 'sha256' | 'sha1' | 'sha512' | 'md5' | 'crc32';

interface AlgorithmSpec {
  label: string;
  /** 16 進数での桁数。 */
  hexLength: number;
  /** Web Crypto の名前。Web Crypto で計算できない方式は無し。 */
  webCrypto?: 'SHA-256' | 'SHA-1' | 'SHA-512';
  /** 分けて計算できる自前の実装。無い方式は、ファイル全体を一度に Web Crypto に渡す。 */
  streaming?: () => Hasher;
}

export const ALGORITHMS: Readonly<Record<AlgorithmId, AlgorithmSpec>> = {
  sha256: { label: 'SHA-256', hexLength: 64, webCrypto: 'SHA-256', streaming: createSha256 },
  sha1: { label: 'SHA-1', hexLength: 40, webCrypto: 'SHA-1', streaming: createSha1 },
  sha512: { label: 'SHA-512', hexLength: 128, webCrypto: 'SHA-512' },
  md5: { label: 'MD5', hexLength: 32, streaming: createMd5 },
  crc32: { label: 'CRC32', hexLength: 8, streaming: createCrc32 },
};

export const ALGORITHM_IDS = Object.keys(ALGORITHMS) as AlgorithmId[];

export function isAlgorithmId(value: unknown): value is AlgorithmId {
  return typeof value === 'string' && value in ALGORITHMS;
}

/**
 * Web Crypto に一度に渡すファイルの大きさの上限。これを超えると、ファイル全体をメモリに置くことになり、
 * ブラウザが止まるかメモリ不足で失敗するおそれがある。
 * 実測（Chrome、2026-12）: 1 GB は digest に 1.5 秒で通り、2 GB は digest が RangeError で受け付けなかった。
 */
export const WEB_CRYPTO_LIMIT = 1024 * 1024 * 1024;

export interface HashPlan {
  /** 少しずつ読みながら、自前の実装で計算する方式。 */
  streaming: AlgorithmId[];
  /** ファイル全体を読んでから Web Crypto で計算する方式。 */
  webCrypto: AlgorithmId[];
  /** 大きすぎて計算できない方式。 */
  unavailable: AlgorithmId[];
}

/** 上限までのファイルは、速い Web Crypto で計算する。上限を超えたら、分けて計算できる方式だけを計算する。 */
export function planHash(size: number, algorithms: readonly AlgorithmId[]): HashPlan {
  const plan: HashPlan = { streaming: [], webCrypto: [], unavailable: [] };
  for (const id of algorithms) {
    const spec = ALGORITHMS[id];
    if (spec.webCrypto && size <= WEB_CRYPTO_LIMIT) plan.webCrypto.push(id);
    else if (spec.streaming) plan.streaming.push(id);
    else plan.unavailable.push(id);
  }
  return plan;
}

export type HashValues = Partial<Record<AlgorithmId, string>>;

export interface HashRun {
  /** 読んだ順に、ファイルの続きを渡す。 */
  update(chunk: Uint8Array): void;
  finish(): Promise<HashValues>;
}

/** 1 つのファイルの計算。size はファイル全体のバイト数（Web Crypto に渡す入れ物の大きさに使う）。 */
export function startHash(size: number, plan: HashPlan): HashRun {
  const hashers = plan.streaming.map((id) => [id, ALGORITHMS[id].streaming!()] as const);
  const whole = plan.webCrypto.length > 0 ? new Uint8Array(size) : null;
  let offset = 0;
  return {
    update(chunk) {
      for (const [, hasher] of hashers) hasher.update(chunk);
      if (whole) whole.set(chunk, offset);
      offset += chunk.length;
    },
    async finish() {
      const values: HashValues = {};
      for (const [id, hasher] of hashers) values[id] = toHex(hasher.digest());
      if (whole) {
        if (offset !== size) throw new Error(`読んだ大きさ（${offset}）がファイルの大きさ（${size}）と違います`);
        for (const id of plan.webCrypto) {
          const digest = await crypto.subtle.digest(ALGORITHMS[id].webCrypto!, whole);
          values[id] = toHex(new Uint8Array(digest));
        }
      }
      return values;
    },
  };
}

/** 文字のハッシュ値。文字は UTF-8 のバイト列にしてから計算する。 */
export async function hashText(text: string, algorithms: readonly AlgorithmId[]): Promise<HashValues> {
  const bytes = new TextEncoder().encode(text);
  const run = startHash(bytes.length, planHash(bytes.length, algorithms));
  run.update(bytes);
  return run.finish();
}

const VALID_LENGTHS = new Set(Object.values(ALGORITHMS).map((a) => a.hexLength));

/**
 * 貼り付けた期待する値から、ハッシュ値を取り出す。大文字と小文字、空白の違いは無視する。
 * 「SHA256 (a.zip) = …」や sha256sum の「… a.zip」、certutil の空白区切りの出力も読む。
 */
export function extractExpected(text: string): string[] {
  const compact = text.replace(/\s+/g, '').toLowerCase();
  if (/^[0-9a-f]+$/.test(compact) && VALID_LENGTHS.has(compact.length)) return [compact];
  // certutil の古い形は、見出しの行の下に「ba 78 16 bf …」と 2 桁ごとに空白で区切った値を出す。
  // 見出しや終わりの行と一緒に貼られても読めるように、行ごとに空白を詰めた値も見る。
  const spaced = text
    .toLowerCase()
    .split(/\r\n|\n|\r/)
    .map((line) => line.replace(/\s+/g, ''))
    .filter((line) => /^[0-9a-f]+$/.test(line));
  const found = text.toLowerCase().match(/\b[0-9a-f]{8,128}\b/g) ?? [];
  return [...new Set([...spaced, ...found].filter((h) => VALID_LENGTHS.has(h.length)))];
}

export interface ComputedHash {
  /** ファイル名など、どれの値か。 */
  source: string;
  algorithm: AlgorithmId;
  hex: string;
}

export type ExpectedResult =
  | { kind: 'empty' }
  | { kind: 'unreadable' }
  | { kind: 'match'; expected: string; matches: ComputedHash[] }
  | { kind: 'mismatch'; expected: string; sameLength: AlgorithmId[] };

/** 期待する値と、計算した値を照らし合わせる。取り出した値のどれかが合えば「合う」。 */
export function checkExpected(text: string, computed: readonly ComputedHash[]): ExpectedResult {
  if (text.trim() === '') return { kind: 'empty' };
  const candidates = extractExpected(text);
  if (candidates.length === 0) return { kind: 'unreadable' };
  for (const expected of candidates) {
    const matches = computed.filter((c) => c.hex === expected);
    if (matches.length > 0) return { kind: 'match', expected, matches };
  }
  const expected = candidates[0];
  const sameLength = ALGORITHM_IDS.filter((id) => ALGORITHMS[id].hexLength === expected.length);
  return { kind: 'mismatch', expected, sameLength };
}
