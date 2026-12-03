// 固定長データの分解と組み立て。DOM に触らない。
// 長さは Shift_JIS のバイト数か、文字数（Unicode のコードポイントの数）で数える。
import Encoding from 'encoding-japanese';

export type Unit = 'sjis' | 'char';
export type Align = 'left' | 'right';

export interface FieldDef {
  name: string;
  /** 長さ。unit が sjis ならバイト数、char なら文字数。 */
  length: number;
  align: Align;
  /** 埋め文字。1 バイト（文字数で数えるときは 1 文字）の文字。 */
  pad: string;
}

export type Outcome<T> = { ok: true; value: T } | { ok: false; errors: string[] };

export const UNIT_LABEL: Record<Unit, string> = { sjis: 'バイト', char: '文字' };

// ---- 文字の長さ ----

const sjisCache = new Map<string, { width: number; representable: boolean }>();

/** Shift_JIS（CP932）にしたときのバイト数と、表せる文字かどうか。表せない文字は「?」の 1 バイトになる。 */
export function sjisInfo(char: string): { width: number; representable: boolean } {
  const cached = sjisCache.get(char);
  if (cached) return cached;
  let info: { width: number; representable: boolean };
  if (char.length === 1 && char.charCodeAt(0) < 0x80) {
    info = { width: 1, representable: true };
  } else {
    const bytes = Encoding.convert(Encoding.stringToCode(char), { to: 'SJIS', from: 'UNICODE', type: 'array' });
    const back = Encoding.codeToString(Encoding.convert(bytes, { to: 'UNICODE', from: 'SJIS', type: 'array' }));
    info = { width: bytes.length, representable: back === char };
  }
  sjisCache.set(char, info);
  return info;
}

export function charWidth(char: string, unit: Unit): number {
  return unit === 'char' ? 1 : sjisInfo(char).width;
}

export function textWidth(text: string, unit: Unit): number {
  let width = 0;
  for (const char of text) width += charWidth(char, unit);
  return width;
}

// ---- 定義 ----

const ALIGN_WORDS: Record<string, Align> = {
  左: 'left',
  左寄せ: 'left',
  l: 'left',
  left: 'left',
  右: 'right',
  右寄せ: 'right',
  r: 'right',
  right: 'right',
};

/** 埋め文字の書き方。空白は CSV に書くと見えないので、名前でも書けるようにする。 */
const PAD_WORDS: Record<string, string> = {
  '': ' ',
  空白: ' ',
  スペース: ' ',
  space: ' ',
  全角空白: '　',
};

export function padLabel(pad: string): string {
  if (pad === ' ') return '空白';
  if (pad === '　') return '全角空白';
  return pad;
}

/** 定義に誤りがあれば、日本語の説明を並べて返す。 */
export function checkDefinition(defs: readonly FieldDef[], unit: Unit): string[] {
  const errors: string[] = [];
  if (defs.length === 0) errors.push('項目の定義が 1 つもありません。項目を足してください。');
  defs.forEach((def, i) => {
    const label = `${i + 1} 番目の項目${def.name ? `「${def.name}」` : ''}`;
    if (def.name.trim() === '') errors.push(`${label}に名前がありません。`);
    if (!Number.isInteger(def.length) || def.length < 1) errors.push(`${label}の長さは 1 以上の整数にしてください。`);
    if (Array.from(def.pad).length !== 1) errors.push(`${label}の埋め文字は 1 文字にしてください。`);
    else if (charWidth(def.pad, unit) !== 1) errors.push(`${label}の埋め文字は 1 バイトの文字（半角）にしてください。`);
  });
  return errors;
}

/** 「名前,長さ,寄せ[,埋め文字]」の行を読む。タブ区切りでもよい。空の行と # で始まる行は読み飛ばす。 */
export function parseDefinition(text: string): Outcome<FieldDef[]> {
  const defs: FieldDef[] = [];
  const errors: string[] = [];
  text.split(/\r?\n/).forEach((raw, index) => {
    if (raw.trim() === '' || raw.trim().startsWith('#')) return;
    const parts = raw.split(raw.includes('\t') ? '\t' : ',');
    const lineNo = index + 1;
    if (parts.length < 2 || parts.length > 4) {
      errors.push(`${lineNo} 行目は「名前,長さ,寄せ,埋め文字」の形になっていません。`);
      return;
    }
    const [name, lengthText, alignText = '左', padText = ''] = parts;
    const length = Number(lengthText.trim().replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0)));
    const align = ALIGN_WORDS[alignText.trim().toLowerCase() || '左'];
    if (!Number.isInteger(length) || length < 1) {
      errors.push(`${lineNo} 行目の長さ「${lengthText.trim()}」は、1 以上の整数にしてください。`);
      return;
    }
    if (!align) {
      errors.push(`${lineNo} 行目の寄せ「${alignText.trim()}」は、「左」か「右」にしてください。`);
      return;
    }
    // 埋め文字の「 」（空白 1 つ）は、そのまま空白として読む。前後の空白を落とすのは名前で書いたときだけ。
    const pad = padText === ' ' ? ' ' : (PAD_WORDS[padText.trim().toLowerCase()] ?? padText.trim());
    defs.push({ name: name.trim(), length, align, pad });
  });
  return errors.length > 0 ? { ok: false, errors } : { ok: true, value: defs };
}

export function formatDefinition(defs: readonly FieldDef[]): string {
  return defs.map((d) => `${d.name},${d.length},${d.align === 'left' ? '左' : '右'},${padLabel(d.pad)}`).join('\n');
}

// ---- 分解 ----

export interface Cell {
  /** 項目の範囲に入っていた文字（埋め文字を含む）。 */
  raw: string;
  /** 埋め文字を取り除いた値。 */
  value: string;
  /** この項目の知らせ（全角文字が切れている、行が短いなど）。無ければ null。 */
  issue: string | null;
}

export interface ParsedRecord {
  /** 元の行の番号（改行で区切るとき）か、何件目のデータか（改行なしのとき）。1 から。 */
  index: number;
  cells: Cell[];
  /** 行の長さ（unit の単位）。 */
  length: number;
  /** 定義より長いときの、はみ出した文字。 */
  rest: string;
  /** 行全体の知らせ。 */
  issues: string[];
}

export interface DecomposeOptions {
  unit: Unit;
  /** newline: 1 行が 1 件。none: 改行が無く、定義の合計の長さごとに 1 件。 */
  separator: 'newline' | 'none';
}

export interface DecomposeResult {
  records: ParsedRecord[];
  /** 定義の長さの合計。 */
  recordLength: number;
  /** 知らせのある件数。 */
  problemCount: number;
}

interface Placed {
  char: string;
  start: number;
  end: number;
}

function place(chars: readonly string[], unit: Unit): Placed[] {
  let position = 0;
  return chars.map((char) => {
    const start = position;
    position += charWidth(char, unit);
    return { char, start, end: position };
  });
}

function trimPad(raw: string, def: FieldDef): string {
  const chars = Array.from(raw);
  if (def.align === 'left') {
    while (chars.length > 0 && chars[chars.length - 1] === def.pad) chars.pop();
  } else {
    while (chars.length > 0 && chars[0] === def.pad) chars.shift();
  }
  return chars.join('');
}

function decomposeOne(chars: readonly string[], index: number, defs: readonly FieldDef[], unit: Unit, recordLength: number): ParsedRecord {
  const placed = place(chars, unit);
  const length = placed.length > 0 ? placed[placed.length - 1].end : 0;
  const unitLabel = UNIT_LABEL[unit];
  const issues: string[] = [];
  const cells: Cell[] = [];

  let fieldStart = 0;
  let cursor = 0;
  for (const def of defs) {
    const fieldEnd = fieldStart + def.length;
    // 前の項目の終わりで切れた文字は、どちらの項目にも入れない。
    while (cursor < placed.length && placed[cursor].start < fieldStart) cursor += 1;
    let raw = '';
    while (cursor < placed.length && placed[cursor].end <= fieldEnd) {
      raw += placed[cursor].char;
      cursor += 1;
    }
    let issue: string | null = null;
    // 項目の終わりの境目をまたぐ文字。Shift_JIS のバイトで数えると、全角文字の 1 バイト目と 2 バイト目の間で切れる。
    const cut = cursor < placed.length && placed[cursor].start < fieldEnd ? placed[cursor] : undefined;
    if (cut) {
      issue = `全角文字「${cut.char}」が、この項目の終わり（${fieldEnd} ${unitLabel}目）で切れています。`;
    } else if (length < fieldEnd) {
      issue = length <= fieldStart ? '行が短く、この項目がありません。' : '行が短く、この項目は途中までです。';
    }
    cells.push({ raw, value: trimPad(raw, def), issue });
    fieldStart = fieldEnd;
  }

  if (length !== recordLength) {
    const diff = Math.abs(length - recordLength);
    issues.push(
      `長さが ${length} ${unitLabel}で、定義の合計（${recordLength} ${unitLabel}）より ${diff} ${unitLabel}${length < recordLength ? '短い' : '長い'}です。`,
    );
  }
  const rest = placed.filter((p) => p.start >= recordLength).map((p) => p.char).join('');
  if (unit === 'sjis') {
    const unrepresentable = [...new Set(chars.filter((c) => !sjisInfo(c).representable))];
    if (unrepresentable.length > 0) issues.push(`Shift_JIS で表せない文字があります: ${unrepresentable.join(' ')}`);
  }
  if (cells.some((c) => c.issue?.startsWith('全角文字'))) issues.push('全角文字の途中で切れる項目があります。定義の長さを確かめてください。');
  return { index, cells, length, rest, issues };
}

/** 固定長のテキストを、定義に従って項目ごとに分ける。定義は checkDefinition で確かめてから渡すこと。 */
export function decompose(text: string, defs: readonly FieldDef[], options: DecomposeOptions): DecomposeResult {
  const recordLength = defs.reduce((sum, d) => sum + d.length, 0);
  const records: ParsedRecord[] = [];
  if (options.separator === 'newline') {
    const lines = text.split(/\r\n|\n|\r/);
    // 最後の改行の後ろの空の行は、データではない。
    if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
    lines.forEach((line, i) => records.push(decomposeOne(Array.from(line), i + 1, defs, options.unit, recordLength)));
  } else {
    // 改行が無いデータ。定義の合計の長さで区切る。境目で全角文字が切れるときは、その文字を次の件に回さず、境目で切れたことを知らせる。
    const placed = place(Array.from(text.replace(/(\r\n|\n|\r)+$/, '')), options.unit);
    let recordStart = 0;
    let cursor = 0;
    let index = 1;
    while (cursor < placed.length) {
      const recordEnd = recordStart + recordLength;
      const chars: string[] = [];
      while (cursor < placed.length && placed[cursor].end <= recordEnd) {
        chars.push(placed[cursor].char);
        cursor += 1;
      }
      const record = decomposeOne(chars, index, defs, options.unit, recordLength);
      if (cursor < placed.length && placed[cursor].start < recordEnd) {
        record.issues.push(`全角文字「${placed[cursor].char}」が、この件の終わりで切れています。`);
        cursor += 1;
      }
      records.push(record);
      recordStart = recordEnd;
      index += 1;
    }
  }
  return { records, recordLength, problemCount: records.filter((r) => r.issues.length > 0 || r.cells.some((c) => c.issue)).length };
}

// ---- 組み立て ----

/** CSV（, 区切り）か TSV（タブ区切り）を読む。"…" で囲んだ値の中の区切り文字・改行・"" を扱う。 */
export function parseDelimited(text: string, delimiter: ',' | '\t'): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let value = '';
  let quoted = false;
  let i = 0;
  const endRow = (): void => {
    row.push(value);
    rows.push(row);
    row = [];
    value = '';
  };
  while (i < text.length) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        value += '"';
        i += 2;
        continue;
      }
      if (c === '"') quoted = false;
      else value += c;
      i += 1;
      continue;
    }
    if (c === '"' && value === '') {
      quoted = true;
    } else if (c === delimiter) {
      row.push(value);
      value = '';
    } else if (c === '\r' || c === '\n') {
      endRow();
      if (c === '\r' && text[i + 1] === '\n') i += 1;
    } else {
      value += c;
    }
    i += 1;
  }
  if (value !== '' || row.length > 0) endRow();
  return rows;
}

export interface ComposeOptions {
  unit: Unit;
  /** 件と件の間に入れる改行。空文字なら改行を入れない。 */
  newline: '\r\n' | '\n' | '';
  /** 知らせに書く、最初の行の番号。見出しの行を除いて渡したときに、元の表の行番号と合わせるため。 */
  firstRowNo?: number;
}

function fit(value: string, def: FieldDef, unit: Unit): string {
  const missing = def.length - textWidth(value, unit);
  const padding = def.pad.repeat(missing);
  return def.align === 'left' ? value + padding : padding + value;
}

/**
 * 表（行ごとの値の並び）から固定長のテキストを作る。長さを超える値や、項目の数が合わない行があれば、
 * 作らずに全部の誤りを返す。切り詰めて作ると、気づかないまま値の欠けたファイルを渡してしまうため。
 */
export function compose(rows: readonly (readonly string[])[], defs: readonly FieldDef[], options: ComposeOptions): Outcome<string> {
  const errors: string[] = [];
  const unitLabel = UNIT_LABEL[options.unit];
  const lines = rows.map((row, r) => {
    const rowNo = r + (options.firstRowNo ?? 1);
    if (row.length !== defs.length) {
      errors.push(`${rowNo} 行目は値が ${row.length} 個で、項目の数（${defs.length} 個）と合いません。`);
      return '';
    }
    return defs
      .map((def, i) => {
        const value = row[i];
        const width = textWidth(value, options.unit);
        if (width > def.length) {
          errors.push(`${rowNo} 行目の「${def.name}」は ${width} ${unitLabel}で、長さ（${def.length} ${unitLabel}）を ${width - def.length} ${unitLabel}超えています。`);
          return '';
        }
        if (options.unit === 'sjis') {
          const bad = [...new Set(Array.from(value).filter((c) => !sjisInfo(c).representable))];
          if (bad.length > 0) errors.push(`${rowNo} 行目の「${def.name}」に Shift_JIS で表せない文字があります: ${bad.join(' ')}`);
        }
        return fit(value, def, options.unit);
      })
      .join('');
  });
  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, value: lines.map((line) => line + options.newline).join('') };
}

/** 表を CSV か TSV にする。区切り文字・引用符・改行を含む値だけを "…" で囲む。行の終わりは CRLF（Excel に合わせる）。 */
export function toDelimited(rows: readonly (readonly string[])[], delimiter: ',' | '\t'): string {
  const quote = (value: string): string =>
    value.includes(delimiter) || /["\r\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value;
  return rows.map((row) => row.map(quote).join(delimiter) + '\r\n').join('');
}
