import { optBoolean, optNumber, optString, tableResult, type OptionValues, type TextResult, type TextTool } from '../types';
import { civilFromDays, daysFromCivil, daysInMonth, formatSeireki, isValidYmd, weekdayName, type Ymd } from '../../lib/date/date';
import { parseDate } from '../../lib/date/wareki';

// 月を足した先に同じ日が無いとき（1/31 の 1 か月後など）は、その月の末日にする。Excel の EDATE と同じ。
function addMonths(date: Ymd, months: number): { value: Ymd; clamped: boolean } {
  const index = date.y * 12 + (date.m - 1) + months;
  const y = Math.floor(index / 12);
  const m = index - y * 12 + 1;
  const last = daysInMonth(y, m);
  return { value: { y, m, d: Math.min(date.d, last) }, clamped: date.d > last };
}

const addDays = (date: Ymd, days: number): Ymd => civilFromDays(daysFromCivil(date) + days);

interface Span {
  sign: 1 | -1;
  days: number;
  months: number;
  /** months か月を足した後に残る日数。 */
  restDays: number;
}

/**
 * 2 つの日付の差。月の数は「開始日に足しても終了日を超えない最大の月数」にし、残りを日数で出す。
 * 月を足すときは addMonths と同じく月末に寄せるので、1/31 から 2/29 は 1 か月 0 日になる。
 */
function span(from: Ymd, to: Ymd): Span {
  const sign = daysFromCivil(to) >= daysFromCivil(from) ? 1 : -1;
  const [start, end] = sign === 1 ? [from, to] : [to, from];
  let months = (end.y - start.y) * 12 + (end.m - start.m);
  while (months > 0 && daysFromCivil(addMonths(start, months).value) > daysFromCivil(end)) months--;
  const restDays = daysFromCivil(end) - daysFromCivil(addMonths(start, months).value);
  return { sign, days: daysFromCivil(end) - daysFromCivil(start), months, restDays };
}

// 終了日が前のとき、日数は計算に使いやすい「-29日」にする。ほかの列は「-4週1日」だと
// マイナスが週だけに掛かるように読めるので、全体に「前」を付ける。
function formatSpan(s: Span): string[] {
  const before = (text: string) => (s.sign === -1 ? `${text}前` : text);
  return [
    `${s.sign === -1 ? '-' : ''}${s.days}日`,
    before(`${Math.floor(s.days / 7)}週${s.days % 7}日`),
    before(`${s.months}か月${s.restDays}日`),
    before(`${Math.floor(s.months / 12)}年${s.months % 12}か月${s.restDays}日`),
  ];
}

const showDate = (date: Ymd) => `${formatSeireki(date)}（${weekdayName(date)}）`;

/** 1 行に書かれた 2 つの日付を分ける。「〜」「~」「から」「,」、タブ、空白で区切れる。 */
function splitPair(line: string): [string, string] | undefined {
  const text = line.normalize('NFKC').trim();
  for (const separator of [/\s*(?:〜|~|から|,|、|\t)\s*/, /\s+/]) {
    const parts = text.split(separator).filter((p) => p !== '' && p !== 'まで');
    if (parts.length === 2) return [parts[0] ?? '', (parts[1] ?? '').replace(/まで$/, '')];
  }
  return undefined;
}

/** warnings は読み替えたこと（改元後の日付、月末に寄せた日）、notes は出し方の説明。 */
type LineResult = { ok: true; cells: string[]; warnings: string[]; notes: string[] } | { ok: false; message: string };

const defined = (values: readonly (string | undefined)[]) => values.filter((v): v is string => v !== undefined);

function diffLine(line: string, inclusive: boolean): LineResult {
  const pair = splitPair(line);
  if (!pair) {
    return { ok: false, message: '開始日と終了日を 2 つ並べて入れてください（例: 2024/04/01 2024/06/30）。' };
  }
  const from = parseDate(pair[0]);
  if (!from.ok) return from;
  const to = parseDate(pair[1]);
  if (!to.ok) return to;
  // 両端を含めるときは、終了日の翌日までの差にする。4/1〜4/30 が 30 日、1 か月 0 日になる。
  const reversed = daysFromCivil(to.value) < daysFromCivil(from.value);
  const end = inclusive ? addDays(to.value, reversed ? -1 : 1) : to.value;
  const s = span(from.value, end);
  const notes = s.sign === -1 ? ['終了日が開始日より前なので、日数はマイナスで、ほかの列は「前」を付けて出しています。'] : [];
  const cells = [formatSeireki(from.value), formatSeireki(to.value), ...formatSpan(s)];
  return { ok: true, cells, warnings: defined([from.note, to.note]), notes };
}

type Unit = 'day' | 'week' | 'month' | 'year';
const UNIT_LABEL: Readonly<Record<Unit, string>> = { day: '日', week: '週間', month: 'か月', year: '年' };

function addLine(line: string, amount: number, unit: Unit): LineResult {
  const date = parseDate(line);
  if (!date.ok) return date;
  let result: Ymd;
  let note = date.note;
  if (unit === 'day' || unit === 'week') {
    result = addDays(date.value, unit === 'week' ? amount * 7 : amount);
  } else {
    const moved = addMonths(date.value, unit === 'year' ? amount * 12 : amount);
    result = moved.value;
    if (moved.clamped) {
      const wanted = `${result.y}年${result.m}月${date.value.d}日`;
      note = `${wanted}は無いので、月末の${formatSeireki(result, 'kanji')}にしました。`;
    }
  }
  if (!isValidYmd(result)) return { ok: false, message: '結果が 1 年から 9999 年の範囲を超えます。' };
  return { ok: true, cells: [showDate(date.value), showDate(result)], warnings: defined([note]), notes: [] };
}

function run(input: string, options: OptionValues): TextResult {
  const mode = optString(options, 'mode');
  const amount = optNumber(options, 'amount');
  const unit = optString(options, 'unit') as Unit;
  const inclusive = optBoolean(options, 'inclusive');
  if (mode === 'add' && !Number.isInteger(amount)) {
    return { ok: false, message: '足す数は整数で入れてください。前の日付を出すときはマイナスの数を入れます。' };
  }

  const label = amount >= 0 ? `${amount}${UNIT_LABEL[unit]}後` : `${-amount}${UNIT_LABEL[unit]}前`;
  const header =
    mode === 'add' ? ['元の日付', label] : ['開始日', inclusive ? '終了日（含む）' : '終了日', '日数', '週と日', '月と日', '年と月と日'];
  const rows: string[][] = [];
  const warnings: string[] = [];
  const notes: string[] = [];
  input.split(/\r?\n/).forEach((line, i) => {
    if (line.trim() === '') return;
    const at = (text: string) => `${i + 1} 行目: ${text}`;
    const result = mode === 'add' ? addLine(line, amount, unit) : diffLine(line, inclusive);
    if (result.ok) {
      rows.push(result.cells);
      warnings.push(...result.warnings.map(at));
      notes.push(...result.notes.map(at));
    } else {
      rows.push([line.trim(), '（読めません）']);
      warnings.push(at(result.message));
    }
  });
  if (rows.length === 0) return { ok: true, output: '', warnings, notes };
  return tableResult([{ columns: header, rows }], { warnings, notes });
}

export const tool: TextTool = {
  slug: 'date-diff',
  name: '日付の差と期間の計算',
  summary:
    '2 つの日付の間の日数・週・月を数えるか、日付に日数や月数を足した日を出します。月を足した先に同じ日が無いとき（1 月 31 日の 1 か月後など）は月末にします。',
  category: 'datetime',
  input: { label: '日付（1 行に 1 つ。差を出すときは 1 行に 2 つ）', placeholder: '2024/04/01 2024/06/30\n2024/01/31 〜 2024/02/29' },
  options: [
    {
      kind: 'select',
      id: 'mode',
      label: '計算',
      choices: [
        { value: 'diff', label: '2 つの日付の差' },
        { value: 'add', label: '日付に足す・引く' },
      ],
      default: 'diff',
    },
    {
      kind: 'number',
      id: 'amount',
      label: '足す数',
      default: 1,
      note: '「日付に足す・引く」のときに使います。前の日付はマイナスで入れます。',
      showWhen: { id: 'mode', equals: 'add' },
    },
    {
      kind: 'select',
      id: 'unit',
      label: '足す単位',
      showWhen: { id: 'mode', equals: 'add' },
      choices: [
        { value: 'day', label: '日' },
        { value: 'week', label: '週' },
        { value: 'month', label: '月' },
        { value: 'year', label: '年' },
      ],
      default: 'month',
    },
    {
      kind: 'checkbox',
      id: 'inclusive',
      label: '差に初日と最終日の両方を含める（4/1〜4/30 を 30 日と数える）',
      default: false,
      showWhen: { id: 'mode', equals: 'diff' },
    },
  ],
  output: { label: '計算した結果（タブ区切り）', fileName: 'date-diff.tsv' },
  run,
  entries: [
    {
      slug: 'days-between',
      title: '2 つの日付の間の日数を数える',
      summary: '開始日と終了日の差を、日数・週・月と日で出します。1 行に 1 組ずつ、まとめて数えられます。',
      preset: { mode: 'diff', inclusive: false },
    },
    {
      slug: 'period-inclusive',
      title: '初日と最終日を含めた期間の日数',
      summary: '契約期間や作業期間のように、両端の日を含めて数えます。4/1〜4/30 は 30 日、1 か月 0 日になります。',
      preset: { mode: 'diff', inclusive: true },
    },
    {
      slug: 'days-later',
      title: '何日後・何日前の日付を出す',
      summary: '日付に日数を足した日を曜日つきで出します。前の日付はマイナスの数で出します。',
      preset: { mode: 'add', unit: 'day', amount: 30 },
    },
    {
      slug: 'months-later',
      title: '何か月後の日付を出す（月末の扱いつき）',
      summary: '日付に月数を足した日を出します。1 月 31 日の 1 か月後のように同じ日が無いときは、月末にして知らせます。',
      preset: { mode: 'add', unit: 'month', amount: 1 },
    },
  ],
};
