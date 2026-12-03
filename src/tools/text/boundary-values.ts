import { optString, tableResult, type OptionValues, type TextResult, type TextTable, type TextTool } from '../types';
import { civilFromDays, daysFromCivil, formatSeireki, isValidYmd } from '../../lib/date/date';
import { parseDate } from '../../lib/date/wareki';

// 境界値は「最小の 1 つ外・最小・最小の 1 つ内・中央・最大の 1 つ内・最大・最大の 1 つ外」の 7 つ。
// 値はすべて整数（数値は小数の桁をそろえた BigInt、日付は日数、文字数はそのまま）にしてから作る。
// 範囲が狭いと同じ値が何度も出るので、同じ値は 1 行にまとめ、区分の名前を並べる。

interface Point {
  value: bigint;
  label: string;
}

function boundaryPoints(min: bigint, max: bigint, step: bigint): { value: bigint; labels: string[]; valid: boolean }[] {
  const mid = min + ((max - min) / (2n * step)) * step;
  const points: Point[] = [
    { value: min - step, label: '最小の 1 つ外' },
    { value: min, label: '最小' },
    { value: min + step, label: '最小の 1 つ内' },
    { value: mid, label: '中央' },
    { value: max - step, label: '最大の 1 つ内' },
    { value: max, label: '最大' },
    { value: max + step, label: '最大の 1 つ外' },
  ];
  const merged = new Map<bigint, string[]>();
  for (const point of points) {
    // 「1 つ内」が範囲の外に出る（最小と最大が同じ）ときは、その行を出さない。
    if (point.label.endsWith('1 つ内') && (point.value < min || point.value > max)) continue;
    merged.set(point.value, [...(merged.get(point.value) ?? []), point.label]);
  }
  return [...merged.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([value, labels]) => ({ value, labels, valid: value >= min && value <= max }));
}

const verdict = (valid: boolean) => (valid ? '有効' : '無効');

type Parsed<T> = { ok: true; value: T } | { ok: false; message: string };

// ---- 数値 ----

const DECIMAL = /^([+-]?)(\d+)(?:\.(\d+))?$/;

function decimalPlaces(text: string): number {
  return DECIMAL.exec(text)?.[3]?.length ?? 0;
}

function toScaled(text: string, scale: number, label: string): Parsed<bigint> {
  const m = DECIMAL.exec(text);
  if (!m) return { ok: false, message: `${label}「${text}」を数として読めません。` };
  const [, sign, whole = '0', fraction = ''] = m;
  const value = BigInt(whole + fraction.padEnd(scale, '0'));
  return { ok: true, value: sign === '-' ? -value : value };
}

function formatScaled(value: bigint, scale: number): string {
  const negative = value < 0n;
  const digits = String(negative ? -value : value).padStart(scale + 1, '0');
  const text = scale === 0 ? digits : `${digits.slice(0, -scale)}.${digits.slice(-scale)}`;
  return negative ? `-${text}` : text;
}

function numberRows(minText: string, maxText: string, stepText: string): Parsed<TextTable[]> {
  const scale = Math.max(decimalPlaces(minText), decimalPlaces(maxText), decimalPlaces(stepText));
  const min = toScaled(minText, scale, '最小');
  if (!min.ok) return min;
  const max = toScaled(maxText, scale, '最大');
  if (!max.ok) return max;
  const step = stepText === '' ? { ok: true as const, value: 1n } : toScaled(stepText, scale, '刻み');
  if (!step.ok) return step;
  if (step.value <= 0n) return { ok: false, message: '刻みは 0 より大きい数で入れてください。' };
  if (min.value > max.value) return { ok: false, message: '最小が最大より大きくなっています。入れ替えてください。' };

  const fmt = (v: bigint) => formatScaled(v, scale);
  const boundary = boundaryPoints(min.value, max.value, step.value).map((p) => [p.labels.join('・'), fmt(p.value), verdict(p.valid)]);
  const classes = [
    ['最小より小さい', `${fmt(min.value - step.value)} 以下`, '無効'],
    ['範囲の中', `${fmt(min.value)} 〜 ${fmt(max.value)}`, '有効'],
    ['最大より大きい', `${fmt(max.value + step.value)} 以上`, '無効'],
    ['数でない値', 'abc、全角の数字、空欄', '無効（仕様で確かめる）'],
  ];
  // 刻みに乗らない値の例。刻みが最小の単位（1 や 0.01）なら、それより 1 桁細かい値にする。
  if (step.value > 1n) classes.push(['刻みに合わない値', fmt(min.value + 1n), '無効（仕様で確かめる）']);
  else if (scale === 0) classes.push(['整数でない値', `${fmt(min.value + step.value)}.5`, '無効（仕様で確かめる）']);
  else classes.push(['刻みより細かい値', `${fmt(min.value + step.value)}5`, '無効（仕様で確かめる）']);
  return { ok: true, value: [boundaryTable(['区分', '値', '期待する結果'], boundary), classTable(classes)] };
}

const boundaryTable = (columns: readonly string[], rows: readonly string[][]): TextTable => ({ title: '境界値', columns, rows });
const classTable = (rows: readonly string[][]): TextTable => ({ title: '同値クラス', columns: ['同値クラス', '範囲', '期待する結果'], rows });

// ---- 文字数 ----

// 見本の文字列がこの長さを超えるときは、見本を出さない。結果が大きくなりすぎるため。
const MAX_SAMPLE_LENGTH = 10_000;

function lengthRows(minText: string, maxText: string, sampleChar: string): Parsed<{ tables: TextTable[]; note?: string }> {
  const min = /^\d+$/.test(minText) ? BigInt(minText) : undefined;
  const max = /^\d+$/.test(maxText) ? BigInt(maxText) : undefined;
  if (min === undefined || max === undefined) return { ok: false, message: '文字数の最小と最大は、0 以上の整数で入れてください。' };
  if (min > max) return { ok: false, message: '最小が最大より大きくなっています。入れ替えてください。' };
  if (Array.from(sampleChar).length !== 1) return { ok: false, message: '見本の文字は 1 文字で入れてください。' };

  const withSample = max + 1n <= BigInt(MAX_SAMPLE_LENGTH);
  const boundary: string[][] = [];
  for (const p of boundaryPoints(min, max, 1n)) {
    if (p.value < 0n) continue;
    const sample = withSample ? [sampleChar.repeat(Number(p.value))] : [];
    boundary.push([p.labels.join('・'), String(p.value), verdict(p.valid), ...sample]);
  }
  const classes = [
    ...(min > 0n ? [['最小より短い', `${min - 1n} 文字以下`, '無効']] : []),
    ['範囲の中', `${min} 〜 ${max} 文字`, '有効'],
    ['最大より長い', `${max + 1n} 文字以上`, '無効'],
    ['数え方の分かれる文字', '𠮷、絵文字、結合文字（が）、半角カナ', '仕様で確かめる'],
  ];
  const columns = ['区分', '文字数', '期待する結果', ...(withSample ? ['入力する値'] : [])];
  const note = withSample ? undefined : `最大が ${MAX_SAMPLE_LENGTH.toLocaleString('en-US')} 文字を超えるので、入力する値の見本は省きました。`;
  return { ok: true, value: { tables: [boundaryTable(columns, boundary), classTable(classes)], note } };
}

// ---- 日付 ----

function dateRows(minText: string, maxText: string): Parsed<TextTable[]> {
  const min = parseDate(minText);
  if (!min.ok) return { ok: false, message: `最小の日付: ${min.message}` };
  const max = parseDate(maxText);
  if (!max.ok) return { ok: false, message: `最大の日付: ${max.message}` };
  const [from, to] = [BigInt(daysFromCivil(min.value)), BigInt(daysFromCivil(max.value))];
  if (from > to) return { ok: false, message: '最小の日付が最大の日付より後になっています。入れ替えてください。' };

  const fmt = (days: bigint) => formatSeireki(civilFromDays(Number(days)));
  const boundary = boundaryPoints(from, to, 1n)
    .filter((p) => isValidYmd(civilFromDays(Number(p.value))))
    .map((p) => [p.labels.join('・'), fmt(p.value), verdict(p.valid)]);
  const classes = [
    ['最小より前', `${fmt(from - 1n)} 以前`, '無効'],
    ['範囲の中', `${fmt(from)} 〜 ${fmt(to)}`, '有効'],
    ['最大より後', `${fmt(to + 1n)} 以降`, '無効'],
    ['無い日付', '2023/02/29、2024/04/31', '無効'],
    ['日付でない値', 'abc、空欄', '無効'],
  ];
  return { ok: true, value: [boundaryTable(['区分', '日付', '期待する結果'], boundary), classTable(classes)] };
}

function run(_input: string, options: OptionValues): TextResult {
  const kind = optString(options, 'kind');
  const clean = (id: string) => optString(options, id).normalize('NFKC').trim().replace(/,/g, '');
  const [minText, maxText] = [clean('min'), clean('max')];
  if (minText === '' || maxText === '') return { ok: false, message: '最小と最大を入れてください。' };

  if (kind === 'length') {
    const result = lengthRows(minText, maxText, optString(options, 'sampleChar'));
    if (!result.ok) return result;
    return tableResult(result.value.tables, { warnings: result.value.note ? [result.value.note] : [] });
  }
  const result = kind === 'date' ? dateRows(minText, maxText) : numberRows(minText, maxText, clean('step'));
  if (!result.ok) return result;
  return tableResult(result.value);
}

export const tool: TextTool = {
  slug: 'boundary-values',
  name: '境界値と同値クラスの洗い出し',
  summary:
    '数値・文字数・日付の最小と最大から、境界のちょうど・内側・外側の値と、同値クラスを表にします。テスト仕様書にそのまま貼れるタブ区切りで出します。',
  category: 'design',
  input: null,
  options: [
    {
      kind: 'select',
      id: 'kind',
      label: '値の種類',
      choices: [
        { value: 'number', label: '数値' },
        { value: 'length', label: '文字数' },
        { value: 'date', label: '日付' },
      ],
      default: 'number',
    },
    { kind: 'text', id: 'min', label: '最小（この値を含む）', default: '1', placeholder: '1、0.01、2024/04/01' },
    { kind: 'text', id: 'max', label: '最大（この値を含む）', default: '100', placeholder: '100、99.99、2025/03/31' },
    {
      kind: 'text',
      id: 'step',
      label: '刻み（数値のとき）',
      showWhen: { id: 'kind', equals: 'number' },
      default: '',
      placeholder: '空欄で自動',
      note: '空欄なら、最小と最大の小数の桁で 1 つ分（0.01 など）にします。',
    },
    {
      kind: 'text',
      id: 'sampleChar',
      label: '見本の文字（文字数のとき）',
      default: 'あ',
      note: 'この文字を並べて、入力する値の見本を作ります。',
      showWhen: { id: 'kind', equals: 'length' },
    },
  ],
  output: { label: '境界値と同値クラス（タブ区切り）', fileName: 'boundary-values.tsv' },
  run,
  entries: [
    {
      slug: 'number-range',
      title: '数値の範囲から境界値を出す',
      summary: '「1 以上 99 以下」のような数値の範囲から、0・1・2・50・98・99・100 の境界値と同値クラスを出します。',
      preset: { kind: 'number', min: '1', max: '99', step: '' },
    },
    {
      slug: 'decimal-range',
      title: '小数の範囲から境界値を出す（金額・割合）',
      summary: '「0.00 以上 100.00 以下」のような小数の範囲から、0.01 刻みの境界値を出します。浮動小数の誤差は出ません。',
      preset: { kind: 'number', min: '0.00', max: '100.00', step: '' },
    },
    {
      slug: 'text-length',
      title: '文字数の制限から境界値を出す',
      summary: '「1 文字以上 20 文字以内」のような制限から、0・1・2・10・19・20・21 文字の境界値と、そのまま貼れる入力の見本を出します。',
      preset: { kind: 'length', min: '1', max: '20' },
    },
    {
      slug: 'date-range',
      title: '日付の範囲から境界値を出す',
      summary: '受付期間や年度のような日付の範囲から、前日・初日・翌日・最終日などの境界値を出します。',
      preset: { kind: 'date', min: '2024/04/01', max: '2025/03/31' },
    },
  ],
};
