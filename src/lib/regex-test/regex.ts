// 正規表現の確認。パターンを JavaScript の RegExp として読み、一致の一覧と置き換えの結果を作る。
// 実行は Web Worker の中で行う（worker.ts）。ここの関数は DOM に触らない。

export type CompileResult = { ok: true; regex: RegExp; notes: string[] } | { ok: false; message: string; notes: string[] };

const FLAG_NAMES: Readonly<Record<string, string>> = {
  g: 'g（すべての一致）',
  i: 'i（英字の大小を区別しない）',
  m: 'm（^ と $ を行ごとに）',
  s: 's（. が改行にも一致）',
  u: 'u（Unicode）',
  v: 'v（Unicode の拡張）',
  y: 'y（位置を固定）',
  d: 'd（グループの位置）',
};

export const FLAG_IDS = Object.keys(FLAG_NAMES);

export function flagLabel(flag: string): string {
  return FLAG_NAMES[flag] ?? flag;
}

/**
 * Java・.NET・PCRE では書けるが、JavaScript では誤りになる、または意味が変わる書き方を探す。
 * エラーにならずに別の意味で動くもの（u が無いときの \p{…} など）を見逃さないため。
 */
export function portabilityNotes(source: string, flags: string): string[] {
  const notes: string[] = [];
  const unicode = flags.includes('u') || flags.includes('v');
  if (/(?<!\\)[*+?}][+]/.test(source)) {
    notes.push('「*+」「++」「?+」のような所有的量指定子（Java・PCRE）は、JavaScript にはありません。');
  }
  if (/\(\?>/.test(source)) notes.push('「(?>…)」のアトミックグループ（Java・.NET・PCRE）は、JavaScript にはありません。');
  if (/\(\?[imsx]+\)/.test(source)) {
    notes.push('「(?i)」のようなパターンの先頭のフラグ（Java・.NET・PCRE）は、JavaScript では書けません。下のフラグで選んでください。');
  }
  if (/\\[AZz]/.test(source)) {
    notes.push(
      unicode
        ? '「\\A」「\\Z」「\\z」は JavaScript にはありません。文字列の先頭と末尾は、m フラグを付けずに ^ と $ で表します。'
        : '「\\A」「\\Z」「\\z」は JavaScript にはなく、u フラグが無いと、ただの英字（A・Z・z）として扱われます。文字列の先頭と末尾は、m フラグを付けずに ^ と $ で表します。',
    );
  }
  if (/\\[pP]\{/.test(source) && !unicode) {
    notes.push('「\\p{…}」は u フラグ（または v）が無いと、「p{…}」という文字として扱われます。u フラグを付けてください。');
  }
  if (/\(\?P</.test(source)) notes.push('名前付きグループは「(?<名前>…)」と書きます。「(?P<名前>…)」（Python・PCRE）は使えません。');
  return notes;
}

/** V8・SpiderMonkey・JavaScriptCore のエラーの文から、日本語の説明を選ぶ。エンジンの文は画面に出さない。 */
const ERROR_RULES: readonly { pattern: RegExp; message: string }[] = [
  { pattern: /flag/i, message: 'フラグが正しくありません。使えるのは d・g・i・m・s・u・v・y で、同じフラグは 1 回だけ、u と v は一緒に使えません。' },
  { pattern: /unterminated group|missing \)|unmatched \(/i, message: '「(」に対応する「)」がありません。かっこの数を確かめてください。' },
  { pattern: /unmatched '\)'|unmatched \)|unbalanced parenthesis/i, message: '「)」に対応する「(」がありません。文字としての「)」は「\\)」と書きます。' },
  { pattern: /unterminated character class|missing \]|unmatched \[/i, message: '「[」に対応する「]」がありません。文字としての「[」は「\\[」と書きます。' },
  { pattern: /nothing to repeat|lone quantifier/i, message: '「*」「+」「?」「{…}」の前に、くり返す文字がありません。文字としての「*」や「+」は「\\*」「\\+」と書きます。' },
  { pattern: /out of order|range out of order|invalid range/i, message: '範囲の指定の順番が逆です（[z-a] や {5,2} など）。小さい方を先に書きます。' },
  { pattern: /incomplete quantifier/i, message: '「{」の書き方が正しくありません。くり返しの回数は {3} や {2,5} のように書きます。' },
  { pattern: /duplicate capture group name|duplicate group name/i, message: '同じ名前のグループが 2 つあります。名前を変えてください。' },
  { pattern: /invalid named (capture )?reference|invalid named backreference/i, message: '「\\k<名前>」で参照している名前のグループがありません。' },
  { pattern: /invalid capture group name|invalid group name/i, message: 'グループの名前が正しくありません。名前は英字か _ で始め、英数字と _ で書きます。' },
  { pattern: /invalid property name|invalid unicode property/i, message: '「\\p{…}」の名前が正しくありません。たとえば \\p{Script=Katakana} や \\p{L} のように書きます。' },
  { pattern: /invalid group|invalid regular expression group/i, message: '「(?」の後ろの書き方が、JavaScript で使えない形です。使えるのは (?:…)、(?=…)、(?!…)、(?<=…)、(?<!…)、(?<名前>…) です。' },
  { pattern: /invalid escape|invalid unicode escape|\\ at end of pattern|escape/i, message: '「\\」の後ろの書き方が正しくありません。u フラグがあるときは、意味の無い「\\」（\\- や \\a など）も誤りになります。' },
  { pattern: /invalid class|class escape/i, message: '「[…]」の中の書き方が正しくありません。' },
];

export function explainError(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  const rule = ERROR_RULES.find((r) => r.pattern.test(text));
  return rule?.message ?? '正規表現として読めませんでした。かっこ「( )」「[ ]」と「\\」の書き方を確かめてください。';
}

export function compile(source: string, flags: string): CompileResult {
  const notes = portabilityNotes(source, flags);
  if (source === '') return { ok: false, message: 'パターンを入れてください。', notes };
  try {
    return { ok: true, regex: new RegExp(source, flags), notes };
  } catch (error) {
    return { ok: false, message: explainError(error), notes };
  }
}

export interface MatchInfo {
  /** 何番目の一致か（1 から）。 */
  no: number;
  /** UTF-16 での位置（JavaScript の index）。 */
  index: number;
  end: number;
  /** 何行目の何文字目か（1 から、文字はコードポイントで数える）。 */
  line: number;
  column: number;
  text: string;
  /** 番号付きのグループ。一致しなかったグループは undefined。 */
  groups: (string | undefined)[];
  named: Record<string, string | undefined>;
}

export interface MatchResult {
  matches: MatchInfo[];
  /** 上限で打ち切ったか。 */
  truncated: boolean;
}

/** 位置から行と桁を出すための、行の頭の位置の一覧。 */
function lineStarts(text: string): number[] {
  const starts = [0];
  for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', i + 1)) starts.push(i + 1);
  return starts;
}

function lineOf(starts: readonly number[], index: number): number {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (starts[mid] <= index) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/**
 * 一致を集める。g が無いときは、JavaScript の exec と同じく最初の 1 つだけ（y なら先頭の位置だけを見る）。
 * 長さ 0 の一致でも止まらないよう、次は 1 文字進めてから探す（matchAll と同じ）。
 */
export function findMatches(regex: RegExp, text: string, limit: number): MatchResult {
  const starts = lineStarts(text);
  const matches: MatchInfo[] = [];
  // 呼び出し側の lastIndex を動かさないよう、写しで探す。
  const copy = new RegExp(regex);
  const iterate = copy.global ? text.matchAll(copy) : [copy.exec(text)];
  let truncated = false;
  for (const m of iterate) {
    if (!m) break;
    if (matches.length >= limit) {
      truncated = true;
      break;
    }
    const index = m.index ?? 0;
    const line = lineOf(starts, index);
    matches.push({
      no: matches.length + 1,
      index,
      end: index + m[0].length,
      line: line + 1,
      column: Array.from(text.slice(starts[line], index)).length + 1,
      text: m[0],
      groups: m.slice(1),
      named: m.groups ? { ...m.groups } : {},
    });
  }
  return { matches, truncated };
}

export interface Segment {
  text: string;
  /** 一致の番号。一致でない所は null。 */
  match: number | null;
}

/** 印を付けて見せるための、一致とそれ以外の並び。長さ 0 の一致は空の印として残す。 */
export function segments(text: string, matches: readonly MatchInfo[]): Segment[] {
  const out: Segment[] = [];
  let pos = 0;
  for (const m of matches) {
    if (m.index > pos) out.push({ text: text.slice(pos, m.index), match: null });
    out.push({ text: m.text, match: m.no });
    pos = Math.max(pos, m.end);
  }
  if (pos < text.length) out.push({ text: text.slice(pos), match: null });
  return out;
}

export interface Sample {
  id: string;
  label: string;
  pattern: string;
  flags: string;
  /** 一致する例。 */
  pass: readonly string[];
  /** 一致しない例。 */
  fail: readonly string[];
  note: string;
}

// 日本の現場でよく書くパターン。どれも 1 行を丸ごと確かめる形（^…$）で、m フラグで行ごとに試す。
export const SAMPLES: readonly Sample[] = [
  {
    id: 'zip',
    label: '郵便番号（ハイフンは有っても無くてもよい）',
    pattern: '^\\d{3}-?\\d{4}$',
    flags: 'gm',
    pass: ['100-0001', '1000001'],
    fail: ['100-00001', '1000-001', '１００-０００１'],
    note: '\\d は半角の数字だけです（u フラグがあっても全角の数字には一致しません）。',
  },
  {
    id: 'phone',
    label: '電話番号（ハイフン区切り、固定・携帯）',
    pattern: '^0\\d{1,4}-\\d{1,4}-\\d{4}$',
    flags: 'gm',
    pass: ['03-1234-5678', '090-1234-5678', '0466-12-3456'],
    fail: ['03-1234-567', '3-1234-5678', '0312345678'],
    note: '桁の組み合わせ（市外局番の桁と市内局番の桁の合計）までは確かめません。ハイフンの無い番号は通りません。',
  },
  {
    id: 'katakana',
    label: '全角カタカナだけ（長音を含む）',
    pattern: '^[ァ-ヶー]+$',
    flags: 'gm',
    pass: ['ヤマダタロウ', 'ヴァイオリン', 'コーヒー'],
    fail: ['やまだ', 'ﾔﾏﾀﾞ', 'ヤマダ タロウ'],
    note: '空白は通りません。姓と名の間の全角の空白を許すなら [ァ-ヶー　] とします。半角カナ（ｱ など）は通りません。',
  },
  {
    id: 'alnum',
    label: '半角英数字だけ',
    pattern: '^[0-9A-Za-z]+$',
    flags: 'gm',
    pass: ['abc123', 'ID0001'],
    fail: ['abc-123', 'ａｂｃ', 'abc 123'],
    note: '記号や空白は通りません。i フラグを付けるなら [0-9a-z] でも同じです。',
  },
  {
    id: 'email',
    label: 'メールアドレス（実用の簡易な形）',
    pattern: '^[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\\.[A-Za-z0-9-]+)*\\.[A-Za-z]{2,}$',
    flags: 'gm',
    pass: ['taro.yamada@example.co.jp', 'test+tag@example.com'],
    fail: ['taro@', '@example.com', 'taro@example', 'taro yamada@example.com'],
    note: 'RFC 5322 のすべての形は通しません（引用符付きのアドレスなど）。届くかどうかは、送って確かめるほかありません。',
  },
  {
    id: 'date',
    label: '日付（YYYY-MM-DD か YYYY/MM/DD）',
    pattern: '^\\d{4}([-/])(0[1-9]|1[0-2])\\1(0[1-9]|[12]\\d|3[01])$',
    flags: 'gm',
    pass: ['2024-04-01', '2024/12/31'],
    fail: ['2024-13-01', '2024-04/01', '2024-4-1'],
    note: '区切りは前後で同じもの（\\1 で前の区切りを参照）。2 月 30 日のような無い日も通るので、日付として正しいかは別に確かめます。',
  },
];

export function sampleById(id: string): Sample | undefined {
  return SAMPLES.find((s) => s.id === id);
}

/** 見本を試すための文章。通る例と通らない例を 1 行ずつ。 */
export function sampleText(sample: Sample): string {
  return [...sample.pass, ...sample.fail].join('\n');
}

/** Worker に渡す頼み。 */
export interface RunRequest {
  id: number;
  source: string;
  flags: string;
  text: string;
  /** 置き換える文字。置き換えないときは null。$1・$<名前>・$& が使える。 */
  replacement: string | null;
  limit: number;
}

export type RunResponse =
  | { id: number; ok: true; matches: MatchInfo[]; truncated: boolean; replaced: string | null; notes: string[] }
  | { id: number; ok: false; message: string; notes: string[] };

/** パターンを読み、一致を集め、置き換えまでを 1 回で行う。Worker の中で呼ぶ。 */
export function runRequest(request: RunRequest): RunResponse {
  const compiled = compile(request.source, request.flags);
  if (!compiled.ok) return { id: request.id, ok: false, message: compiled.message, notes: compiled.notes };
  const { matches, truncated } = findMatches(compiled.regex, request.text, request.limit);
  const replaced = request.replacement === null ? null : request.text.replace(new RegExp(compiled.regex), request.replacement);
  return { id: request.id, ok: true, matches, truncated, replaced, notes: compiled.notes };
}
