// 2 つの文章の差分。行単位で比べ、変わった行の中は文字単位で示す。
// DOM に触らない。画面（src/tools/custom/TextDiffTool.astro）は、ここで作った行の列を表にするだけ。
import { diffSequences, type Edit } from './myers';

export type WhitespaceMode = 'none' | 'amount' | 'all';

export interface DiffOptions {
  /** none: 空白も比べる。amount: 空白の数の違いと行末の空白を無視する。all: 空白をすべて無視する。 */
  whitespace: WhitespaceMode;
  /** CRLF・LF・CR の違いを無視する。 */
  ignoreNewline: boolean;
  ignoreCase: boolean;
}

/** 行の終わり。最後の行に改行が無いときは空文字。 */
export type Eol = '\r\n' | '\n' | '\r' | '';

export interface SourceLine {
  text: string;
  eol: Eol;
}

/** 行の中の一続きの文字。changed は、相手の行と違う文字。 */
export interface Segment {
  text: string;
  changed: boolean;
}

export interface DiffLine {
  op: 'equal' | 'delete' | 'insert';
  /** 変更前の行番号（1 から）。insert では null。 */
  oldNo: number | null;
  /** 変更後の行番号（1 から）。delete では null。 */
  newNo: number | null;
  /** equal の行は変更後の文字、delete は変更前、insert は変更後。 */
  text: string;
  /** 変更前の文字。空白などの違いを無視した equal の行では、text と違うことがある。insert では空文字。 */
  oldText: string;
  eol: Eol;
  /** 変更前の行の終わり。equal で改行の違いを無視したときに、変更後と違うことがある。 */
  oldEol: Eol;
  /** 文字単位の違い。対になる行が無いとき、または文字単位の比較を省いたときは null。 */
  segments: Segment[] | null;
}

export interface DiffResult {
  lines: DiffLine[];
  /** 違う行が 1 つも無く、最後の改行の有無も同じとき true。 */
  same: boolean;
  /**
   * 最後の行に改行があるか。行の比べ方では、最後の改行の有無を行の違いとして数えない
   * （片方の最後の行が、もう片方では途中の行にあるとき、同じ行として並べるため）。有無の違いは、ここで知らせる。
   * unified の出力（formatUnified）では、有無の違いも正確に書く。
   */
  finalNewline: { before: boolean; after: boolean };
  added: number;
  removed: number;
  /** 文字単位の比較を省いたとき、その理由。 */
  charLevelSkipped: string | null;
  /** 差が大きすぎて、一部を最短でない差分で済ませたとき true。 */
  approximate: boolean;
}

/** 行の中を文字単位で比べるのは、行の長さと全体の量がこの範囲のとき。超えると時間が読めなくなる。 */
export const CHAR_DIFF_MAX_LINE = 2000;
export const CHAR_DIFF_MAX_TOTAL = 500_000;
/** 行の中の比較に使う計算の量の合計。手元の計測で 100 ミリ秒ほど。 */
const CHAR_DIFF_WORK = 10_000_000;

export function splitLines(text: string): SourceLine[] {
  const lines: SourceLine[] = [];
  const pattern = /\r\n|\n|\r/g;
  let start = 0;
  for (let match = pattern.exec(text); match; match = pattern.exec(text)) {
    lines.push({ text: text.slice(start, match.index), eol: match[0] as Eol });
    start = match.index + match[0].length;
  }
  if (start < text.length) lines.push({ text: text.slice(start), eol: '' });
  return lines;
}

function normalizeText(text: string, options: DiffOptions): string {
  let key = text;
  if (options.whitespace === 'all') key = key.replace(/\s+/g, '');
  else if (options.whitespace === 'amount') key = key.replace(/\s+/g, ' ').replace(/ $/, '');
  if (options.ignoreCase) key = key.toLowerCase();
  return key;
}

/** 行の終わりのうち、いちばん多いもの。無ければ null。 */
function commonEol(lines: readonly SourceLine[]): Eol | null {
  const counts = new Map<Eol, number>();
  for (const line of lines) if (line.eol !== '') counts.set(line.eol, (counts.get(line.eol) ?? 0) + 1);
  let best: Eol | null = null;
  for (const [eol, count] of counts) if (best === null || count > (counts.get(best) ?? 0)) best = eol;
  return best;
}

/**
 * 比べるための行の鍵。最後の行に改行が無いときは、その文章でいちばん多い行の終わりがあるものとみなす。
 * 最後の改行の有無だけで、同じ行が「消した行」と「足した行」に分かれないようにするため。
 */
function lineKey(line: SourceLine, options: DiffOptions, missingEol: Eol): string {
  const actual = line.eol === '' ? missingEol : line.eol;
  const eol = options.ignoreNewline ? '\n' : actual;
  return `${normalizeText(line.text, options)}\u0000${eol}`;
}

/** 文字列の列を、同じ文字列には同じ番号を振った数値の列にする。Myers 法は数値どうしで比べる。 */
function toIds(aKeys: readonly string[], bKeys: readonly string[]): [Int32Array, Int32Array] {
  const ids = new Map<string, number>();
  const convert = (keys: readonly string[]): Int32Array => {
    const out = new Int32Array(keys.length);
    keys.forEach((key, i) => {
      let id = ids.get(key);
      if (id === undefined) {
        id = ids.size;
        ids.set(key, id);
      }
      out[i] = id;
    });
    return out;
  };
  return [convert(aKeys), convert(bKeys)];
}

export function diffText(before: string, after: string, options: DiffOptions): DiffResult {
  const a = splitLines(before);
  const b = splitLines(after);
  // 最後の改行が無い行に当てはめる行の終わり。その文章に無ければ相手の文章のもの、どちらにも無ければ LF。
  const aEol = commonEol(a) ?? commonEol(b) ?? '\n';
  const bEol = commonEol(b) ?? commonEol(a) ?? '\n';
  const [aIds, bIds] = toIds(
    a.map((line) => lineKey(line, options, aEol)),
    b.map((line) => lineKey(line, options, bEol)),
  );
  const { edits, approximate } = diffSequences(aIds, bIds);

  const lines: DiffLine[] = [];
  let added = 0;
  let removed = 0;
  for (const edit of edits) {
    for (let i = 0; i < edit.length; i += 1) {
      const ai = edit.aIndex + i;
      const bi = edit.bIndex + i;
      if (edit.op === 'equal') {
        lines.push({ op: 'equal', oldNo: ai + 1, newNo: bi + 1, text: b[bi].text, oldText: a[ai].text, eol: b[bi].eol, oldEol: a[ai].eol, segments: null });
      } else if (edit.op === 'delete') {
        removed += 1;
        lines.push({ op: 'delete', oldNo: ai + 1, newNo: null, text: a[ai].text, oldText: a[ai].text, eol: a[ai].eol, oldEol: a[ai].eol, segments: null });
      } else {
        added += 1;
        lines.push({ op: 'insert', oldNo: null, newNo: bi + 1, text: b[bi].text, oldText: '', eol: b[bi].eol, oldEol: '', segments: null });
      }
    }
  }

  groupChanges(lines);
  const charLevelSkipped = addSegments(lines, options);
  const finalNewline = {
    before: a.length === 0 || a[a.length - 1].eol !== '',
    after: b.length === 0 || b[b.length - 1].eol !== '',
  };
  const same = added === 0 && removed === 0 && finalNewline.before === finalNewline.after;
  return { lines, same, added, removed, finalNewline, charLevelSkipped, approximate };
}

/**
 * 同じ行に挟まれた変更のまとまりの中で、消した行を先に、足した行を後に並べ替える（それぞれの順は保つ）。
 * Myers 法の結果は両方が交互に並ぶことがあり、git diff と同じ並びのほうが読みやすいため。
 */
function groupChanges(lines: DiffLine[]): void {
  let i = 0;
  while (i < lines.length) {
    if (lines[i].op === 'equal') {
      i += 1;
      continue;
    }
    let end = i;
    while (end < lines.length && lines[end].op !== 'equal') end += 1;
    const run = lines.slice(i, end);
    const ordered = [...run.filter((l) => l.op === 'delete'), ...run.filter((l) => l.op === 'insert')];
    // splice に展開して渡すと、数万行のまとまりで引数の数の上限を超えるので、1 つずつ入れ直す。
    ordered.forEach((line, k) => {
      lines[i + k] = line;
    });
    i = end;
  }
}

/** 消した行と足した行が続く所で、上から順に対にする。対になった 2 行の中を文字単位で比べる。 */
export function pairChanges(lines: readonly DiffLine[]): [number | null, number | null][] {
  const pairs: [number | null, number | null][] = [];
  let i = 0;
  while (i < lines.length) {
    if (lines[i].op === 'equal') {
      pairs.push([i, i]);
      i += 1;
      continue;
    }
    const deletes: number[] = [];
    const inserts: number[] = [];
    while (i < lines.length && lines[i].op !== 'equal') {
      (lines[i].op === 'delete' ? deletes : inserts).push(i);
      i += 1;
    }
    for (let j = 0; j < Math.max(deletes.length, inserts.length); j += 1) {
      pairs.push([deletes[j] ?? null, inserts[j] ?? null]);
    }
  }
  return pairs;
}

function addSegments(lines: DiffLine[], options: DiffOptions): string | null {
  const pairs = pairChanges(lines).filter(
    (pair): pair is [number, number] => pair[0] !== null && pair[1] !== null && pair[0] !== pair[1],
  );
  const total = pairs.reduce((sum, [d, n]) => sum + lines[d].text.length + lines[n].text.length, 0);
  if (total > CHAR_DIFF_MAX_TOTAL) {
    return `変わった行の文字が多い（${total.toLocaleString()} 文字）ため、行の中の違いは示していません。`;
  }
  let skippedLong = 0;
  let skippedWork = 0;
  // 全く違う長い行が多いと、1 組ずつは小さくても合計が重くなる。行の中の比較は、全部の組で計算の量を分け合う。
  let remaining = CHAR_DIFF_WORK;
  for (const [d, n] of pairs) {
    if (lines[d].text.length > CHAR_DIFF_MAX_LINE || lines[n].text.length > CHAR_DIFF_MAX_LINE) {
      skippedLong += 1;
      continue;
    }
    if (remaining <= 0) {
      skippedWork += 1;
      continue;
    }
    const chars = diffChars(lines[d].text, lines[n].text, options, remaining);
    remaining -= chars.work;
    lines[d].segments = chars.before;
    lines[n].segments = chars.after;
  }
  const notes = [
    skippedLong > 0 && `${CHAR_DIFF_MAX_LINE.toLocaleString()} 文字を超える行が ${skippedLong} 組あるため、その行の中の違いは示していません。`,
    skippedWork > 0 && `行の中の違いが多いため、後ろの ${skippedWork} 組は行の中の違いを示していません。`,
  ].filter((note): note is string => typeof note === 'string');
  return notes.length > 0 ? notes.join('') : null;
}

/**
 * 2 つの行を文字単位で比べる。空白を無視する設定では、空白以外の文字だけを比べ、空白は違いとして示さない。
 * 大文字と小文字を無視する設定では、そろえてから比べる。
 */
export function diffChars(
  before: string,
  after: string,
  options: DiffOptions,
  budget = CHAR_DIFF_WORK,
): { before: Segment[]; after: Segment[]; work: number } {
  const a = Array.from(before);
  const b = Array.from(after);
  const ignoreSpace = options.whitespace !== 'none';
  const compared = (chars: string[]): number[] =>
    chars.flatMap((char, i) => (ignoreSpace && /\s/.test(char) ? [] : [i]));
  const aIdx = compared(a);
  const bIdx = compared(b);
  const fold = (char: string): string => (options.ignoreCase ? char.toLowerCase() : char);
  const [aIds, bIds] = toIds(
    aIdx.map((i) => fold(a[i])),
    bIdx.map((i) => fold(b[i])),
  );
  const { edits, work } = diffSequences(aIds, bIds, budget);

  const aChanged = new Array<boolean>(a.length).fill(false);
  const bChanged = new Array<boolean>(b.length).fill(false);
  markChanged(edits, aIdx, bIdx, aChanged, bChanged);
  return { before: toSegments(a, aChanged), after: toSegments(b, bChanged), work };
}

function markChanged(edits: readonly Edit[], aIdx: number[], bIdx: number[], aChanged: boolean[], bChanged: boolean[]): void {
  for (const edit of edits) {
    for (let i = 0; i < edit.length; i += 1) {
      if (edit.op === 'delete') aChanged[aIdx[edit.aIndex + i]] = true;
      if (edit.op === 'insert') bChanged[bIdx[edit.bIndex + i]] = true;
    }
  }
}

function toSegments(chars: readonly string[], changed: readonly boolean[]): Segment[] {
  const segments: Segment[] = [];
  chars.forEach((char, i) => {
    const last = segments[segments.length - 1];
    if (last && last.changed === changed[i]) last.text += char;
    else segments.push({ text: char, changed: changed[i] });
  });
  return segments;
}

/** 差分の 1 つのまとまり。前後に同じ行を context 行ずつ付ける。 */
export interface Hunk {
  oldStart: number;
  oldCount: number;
  newStart: number;
  newCount: number;
  lines: DiffLine[];
}

/** 違う所のまわりだけを残して、まとまり（hunk）に分ける。context は前後に残す同じ行の数。 */
export function toHunks(lines: readonly DiffLine[], context: number): Hunk[] {
  const changed = lines.flatMap((line, i) => (line.op === 'equal' ? [] : [i]));
  if (changed.length === 0) return [];

  const ranges: [number, number][] = [];
  for (const i of changed) {
    const start = Math.max(0, i - context);
    const end = Math.min(lines.length, i + context + 1);
    const last = ranges[ranges.length - 1];
    if (last && start <= last[1]) last[1] = Math.max(last[1], end);
    else ranges.push([start, end]);
  }

  // まとまりの前にある行の数を、変更前と変更後で別々に数えておく。まとまりごとに数え直すと、まとまりが多いときに遅い。
  const oldBefore = new Int32Array(lines.length + 1);
  const newBefore = new Int32Array(lines.length + 1);
  lines.forEach((line, i) => {
    oldBefore[i + 1] = oldBefore[i] + (line.op === 'insert' ? 0 : 1);
    newBefore[i + 1] = newBefore[i] + (line.op === 'delete' ? 0 : 1);
  });

  return ranges.map(([start, end]) => {
    const oldCount = oldBefore[end] - oldBefore[start];
    const newCount = newBefore[end] - newBefore[start];
    // unified 形式では、行が 0 の側は「その直前の行の番号」を書く（GNU diff と同じ）。
    return {
      oldStart: oldCount === 0 ? oldBefore[start] : oldBefore[start] + 1,
      oldCount,
      newStart: newCount === 0 ? newBefore[start] : newBefore[start] + 1,
      newCount,
      lines: lines.slice(start, end),
    };
  });
}

/**
 * 同じ行として並べた行のうち、最後の改行の有無だけが違うものを、消した行と足した行に分ける。
 * patch では改行の有無の違いも変更として書かないと、当てた結果が変更後と一致しないため。
 */
function splitFinalNewline(line: DiffLine): DiffLine[] {
  if (line.op !== 'equal' || (line.oldEol === '') === (line.eol === '')) return [line];
  return [
    { ...line, op: 'delete', newNo: null, text: line.oldText, eol: line.oldEol },
    { ...line, op: 'insert', oldNo: null, oldText: '', oldEol: '' },
  ];
}

const NO_NEWLINE ='\\ No newline at end of file';

/**
 * unified 形式の差分。行の終わりは元の文章のまま（CRLF なら CRLF）にする。patch で当てられる形にするため。
 * 最後の行に改行が無いときは、GNU diff と同じく「\ No newline at end of file」を付ける。
 */
export function formatUnified(lines: readonly DiffLine[], oldLabel: string, newLabel: string, context = 3): string {
  const hunks = toHunks(lines.flatMap(splitFinalNewline), context);
  if (hunks.length === 0) return '';
  const out: string[] = [`--- ${oldLabel}\n`, `+++ ${newLabel}\n`];
  const range = (start: number, count: number): string => (count === 1 ? `${start}` : `${start},${count}`);
  for (const hunk of hunks) {
    out.push(`@@ -${range(hunk.oldStart, hunk.oldCount)} +${range(hunk.newStart, hunk.newCount)} @@\n`);
    for (const line of hunk.lines) {
      const mark = line.op === 'equal' ? ' ' : line.op === 'delete' ? '-' : '+';
      out.push(line.eol === '' ? `${mark}${line.text}\n${NO_NEWLINE}\n` : `${mark}${line.text}${line.eol}`);
    }
  }
  return out.join('');
}

/** 横に並べる表の 1 行。左が変更前、右が変更後。片方が無い所は null。 */
export interface SideBySideRow {
  left: DiffLine | null;
  right: DiffLine | null;
}

export function toSideBySide(lines: readonly DiffLine[]): SideBySideRow[] {
  return pairChanges(lines).map(([l, r]) => ({
    left: l === null ? null : lines[l],
    right: r === null ? null : lines[r],
  }));
}

export function describeEol(eol: Eol): string {
  if (eol === '\r\n') return 'CRLF';
  if (eol === '\n') return 'LF';
  if (eol === '\r') return 'CR';
  return '改行なし';
}
