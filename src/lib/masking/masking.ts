export type MaskKind = 'ipv4' | 'ipv6' | 'email' | 'secret' | 'phone' | 'word';

export interface MappingEntry {
  /** 例: <IP_1> */
  placeholder: string;
  original: string;
  kind: MaskKind;
}

export interface MaskOptions {
  kinds: ReadonlySet<MaskKind>;
  /** 利用者が指定した語（社名、氏名、ホスト名など）。 */
  words: readonly string[];
}

export interface MaskResult {
  masked: string;
  mapping: MappingEntry[];
}

interface Detector {
  kind: MaskKind;
  /** 仮の値の接頭辞。<IP_1> の IP。 */
  prefix: string;
  /** 画面に出す名前。 */
  label: string;
  /**
   * 検出の正規表現。フラグは gd（位置を取るため）。
   * 名前付きグループ value があるものは、その部分だけを置き換える（キーの名前を残すため）。
   */
  patterns: readonly RegExp[];
}

const OCTET = String.raw`(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)`;
const IPV4 = String.raw`${OCTET}(?:\.${OCTET}){3}`;
const HEX = '[0-9A-Fa-f]{1,4}';
// 省略形（::）を含む IPv6 の書き方を並べたもの。前後の境界は外側で付ける。
const IPV6 = [
  `(?:${HEX}:){7}${HEX}`,
  `(?:${HEX}:){1,4}:${IPV4}`,
  `::(?:[Ff]{4}:)?${IPV4}`,
  `(?:${HEX}:){1,6}:${HEX}`,
  `(?:${HEX}:){1,5}(?::${HEX}){2}`,
  `(?:${HEX}:){1,4}(?::${HEX}){3}`,
  `(?:${HEX}:){1,3}(?::${HEX}){4}`,
  `(?:${HEX}:){1,2}(?::${HEX}){5}`,
  `${HEX}:(?::${HEX}){6}`,
  `(?:${HEX}:){1,7}:`,
  `:(?::${HEX}){1,7}`,
].join('|');

// password=…、"api_key": "…" などのキーの名前。db_password のような前置きも拾う。
const SECRET_KEY = String.raw`[A-Za-z0-9_.-]*(?:password|passwd|pwd|secret|token|api[_-]?key|apikey|access[_-]?key|private[_-]?key)`;
const SECRET_ASSIGN = String.raw`(?<![A-Za-z0-9])${SECRET_KEY}["']?\s*[:=]\s*`;

// 種類ごとの検出はこの表だけにまとめる。並び順は、同じ位置・同じ長さで重なったときの優先順。
export const DETECTORS: readonly Detector[] = [
  {
    kind: 'secret',
    prefix: 'SECRET',
    label: 'パスワード・キー・トークン',
    patterns: [
      /(?<![A-Za-z0-9])(?:AKIA|ASIA)[0-9A-Z]{16}(?![A-Za-z0-9])/dg,
      /(?<![A-Za-z0-9_-])eyJ[A-Za-z0-9_-]+\.eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/dg,
      /\bBearer\s+(?<value>[A-Za-z0-9._~+/=-]+)/dgi,
      new RegExp(String.raw`${SECRET_ASSIGN}"(?<value>[^"\r\n]+)"`, 'dgi'),
      new RegExp(String.raw`${SECRET_ASSIGN}'(?<value>[^'\r\n]+)'`, 'dgi'),
      new RegExp(String.raw`${SECRET_ASSIGN}(?<value>[^\s"',;&<>]+)`, 'dgi'),
    ],
  },
  {
    kind: 'email',
    prefix: 'EMAIL',
    label: 'メールアドレス',
    patterns: [/(?<![A-Za-z0-9._%+-])[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}(?![A-Za-z0-9-])/dg],
  },
  {
    kind: 'ipv4',
    prefix: 'IP',
    label: 'IPv4 アドレス',
    // 1.2.3.4.5 のような版数の一部は拾わない。
    patterns: [new RegExp(String.raw`(?<![\w.])${IPV4}(?!\.?\d)(?!\w)`, 'dg')],
  },
  {
    kind: 'ipv6',
    prefix: 'IPV6',
    label: 'IPv6 アドレス',
    patterns: [new RegExp(String.raw`(?<![\w:.])(?:${IPV6})(?![\w:])`, 'dg')],
  },
  {
    kind: 'phone',
    prefix: 'PHONE',
    label: '電話番号',
    patterns: [
      // 先読みで、ハイフンを除いた数字を 10〜11 桁に限る（01-02-2024 のような日付を拾わないため）。
      /(?<![\w+-])(?=[\d-]{12,13}(?![\d-]))0\d{1,4}-\d{1,4}-\d{3,4}(?![\w-])/dg,
      /(?<![\w+-])\+81[- ]?\d{1,4}-\d{1,4}-\d{4}(?![\w-])/dg,
      /(?<![\w+-])0[789]0\d{8}(?![\w-])/dg,
    ],
  },
  {
    kind: 'word',
    prefix: 'WORD',
    label: '指定した語',
    // 利用者の語から mask の中で作る。
    patterns: [],
  },
];

/** 画面のチェックボックスなどに使う、種類の一覧。 */
export const MASK_KINDS: readonly MaskKind[] = DETECTORS.map((d) => d.kind);

export function labelOf(kind: MaskKind): string {
  return detectorOf(kind).label;
}

function detectorOf(kind: MaskKind): Detector {
  const found = DETECTORS.find((d) => d.kind === kind);
  if (!found) throw new Error(`知らない種類です: ${kind}`);
  return found;
}

/** 仮の値の形。元の文章に初めからある同じ形の文字列は、番号を避けるために使う。 */
const PLACEHOLDER = /<[A-Z][A-Z0-9]*_\d+>/g;

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function wordPattern(words: readonly string[]): RegExp | null {
  // 長い語を先に並べると、同じ位置では長い語が採られる（「山田太郎」と「山田」）。
  const unique = [...new Set(words.filter((w) => w.length > 0))].sort((a, b) => b.length - a.length);
  return unique.length === 0 ? null : new RegExp(unique.map(escapeRegExp).join('|'), 'dg');
}

interface Hit {
  start: number;
  end: number;
  detector: Detector;
  priority: number;
}

function findHits(text: string, options: MaskOptions): Hit[] {
  const hits: Hit[] = [];
  DETECTORS.forEach((detector, priority) => {
    if (!options.kinds.has(detector.kind)) return;
    const patterns = detector.kind === 'word' ? [wordPattern(options.words)].filter((p) => p !== null) : detector.patterns;
    for (const pattern of patterns) {
      for (const match of text.matchAll(pattern)) {
        const [start, end] = match.indices?.groups?.value ?? match.indices?.[0] ?? [0, 0];
        if (end > start) hits.push({ start, end, detector, priority });
      }
    }
  });
  // 重なったときは、先に始まるほう、同じ位置なら長いほう、それも同じなら表の上のほうを採る。
  hits.sort((a, b) => a.start - b.start || b.end - a.end || a.priority - b.priority);
  const chosen: Hit[] = [];
  let lastEnd = 0;
  for (const hit of hits) {
    if (hit.start < lastEnd) continue;
    chosen.push(hit);
    lastEnd = hit.end;
  }
  return chosen;
}

/** 秘密の値を仮の値に置き換える。同じ値には同じ仮の値を使う。 */
export function mask(text: string, options: MaskOptions): MaskResult {
  // 元の文章に初めから <IP_1> のような文字列があれば、その番号は使わない。
  // 使うと、元に戻すときに区別できなくなる。
  const reserved = new Set(text.match(PLACEHOLDER) ?? []);
  const counters = new Map<MaskKind, number>();
  const byOriginal = new Map<string, MappingEntry>();
  const mapping: MappingEntry[] = [];

  const placeholderFor = (original: string, detector: Detector): string => {
    const known = byOriginal.get(original);
    if (known) return known.placeholder;
    let n = counters.get(detector.kind) ?? 0;
    let placeholder: string;
    do {
      n += 1;
      placeholder = `<${detector.prefix}_${n}>`;
    } while (reserved.has(placeholder));
    counters.set(detector.kind, n);
    const entry: MappingEntry = { placeholder, original, kind: detector.kind };
    byOriginal.set(original, entry);
    mapping.push(entry);
    return placeholder;
  };

  let masked = '';
  let cursor = 0;
  for (const hit of findHits(text, options)) {
    masked += text.slice(cursor, hit.start) + placeholderFor(text.slice(hit.start, hit.end), hit.detector);
    cursor = hit.end;
  }
  masked += text.slice(cursor);
  return { masked, mapping };
}

/** 仮の値を対応表で元の値に戻す。対応表に無い仮の値は、そのまま残す。 */
export function unmask(text: string, mapping: readonly MappingEntry[]): string {
  const byPlaceholder = new Map(mapping.map((e) => [e.placeholder, e.original]));
  // 1 回の走査で置き換える。戻した値の中をもう一度置き換えないため。
  return text.replace(PLACEHOLDER, (found) => byPlaceholder.get(found) ?? found);
}

export interface KindCount {
  kind: MaskKind;
  /** 置き換えた箇所の数。 */
  occurrences: number;
  /** 置き換えた値の種類の数。 */
  values: number;
}

/** 伏せた結果の、種類ごとの内訳。置き換えの無い種類は含めない。 */
export function countByKind(masked: string, mapping: readonly MappingEntry[]): KindCount[] {
  const kindOf = new Map(mapping.map((e) => [e.placeholder, e.kind]));
  const occurrences = new Map<MaskKind, number>();
  for (const found of masked.match(PLACEHOLDER) ?? []) {
    const kind = kindOf.get(found);
    if (kind) occurrences.set(kind, (occurrences.get(kind) ?? 0) + 1);
  }
  return MASK_KINDS.filter((kind) => occurrences.has(kind)).map((kind) => ({
    kind,
    occurrences: occurrences.get(kind) ?? 0,
    values: mapping.filter((e) => e.kind === kind).length,
  }));
}

/** 対応表の JSON の形が違うときに投げる。message はそのまま利用者に見せられる。 */
export class MappingFormatError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'MappingFormatError';
  }
}

export function isMaskKind(value: unknown): value is MaskKind {
  return typeof value === 'string' && (MASK_KINDS as readonly string[]).includes(value);
}

const PLACEHOLDER_EXACT = new RegExp(`^${PLACEHOLDER.source}$`);

/** 保存した対応表の JSON を読む。形が違えば、理由を書いた MappingFormatError を投げる。 */
export function parseMapping(json: string): MappingEntry[] {
  let data: unknown;
  try {
    data = JSON.parse(json);
  } catch (error) {
    throw new MappingFormatError('JSON として読めません。', { cause: error });
  }
  if (!Array.isArray(data)) {
    throw new MappingFormatError('対応表の一覧（配列）になっていません。');
  }
  const seen = new Set<string>();
  return data.map((item: unknown, index): MappingEntry => {
    const at = `${index + 1} 件目`;
    if (typeof item !== 'object' || item === null || Array.isArray(item)) {
      throw new MappingFormatError(`${at}が、placeholder・original・kind を持つ形になっていません。`);
    }
    const { placeholder, original, kind } = item as Record<string, unknown>;
    if (typeof placeholder !== 'string' || !PLACEHOLDER_EXACT.test(placeholder)) {
      throw new MappingFormatError(`${at}の placeholder が、<IP_1> のような形になっていません。`);
    }
    if (typeof original !== 'string') {
      throw new MappingFormatError(`${at}の original が文字列ではありません。`);
    }
    if (!isMaskKind(kind)) {
      throw new MappingFormatError(`${at}の kind が、${MASK_KINDS.join('・')} のどれでもありません。`);
    }
    if (seen.has(placeholder)) {
      throw new MappingFormatError(`${placeholder} が 2 回以上出てきます。`);
    }
    seen.add(placeholder);
    return { placeholder, original, kind };
  });
}
