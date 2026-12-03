import { optString, tableResult, type OptionValues, type TextResult, type TextTool } from '../types';
import { civilFromDays, daysFromCivil, isValidYmd } from '../../lib/date/date';

// 日時は「1970-01-01T00:00:00Z からのミリ秒」の整数で持ち、年月日は暦の計算で出す。
// Date を使わないので、実行する端末のタイムゾーンに左右されない。

const MS_PER_DAY = 86_400_000;
const JST_OFFSET_MIN = 9 * 60;

// 表示できる範囲は、UTC の 0001-01-01 00:00 から、日本時間の 9999-12-31 23:59:59.999 まで。
// どちらの時差で見ても 4 桁の年に収まる範囲にしている。
const MIN_MS = daysFromCivil({ y: 1, m: 1, d: 1 }) * MS_PER_DAY;
const MAX_MS = (daysFromCivil({ y: 9999, m: 12, d: 31 }) + 1) * MS_PER_DAY - JST_OFFSET_MIN * 60_000 - 1;

type Unit = 's' | 'ms' | 'us' | 'ns';
const UNIT_LABEL: Readonly<Record<Unit, string>> = { s: '秒', ms: 'ミリ秒', us: 'マイクロ秒', ns: 'ナノ秒' };
/** 1 単位が何ナノ秒か。 */
const UNIT_NS: Readonly<Record<Unit, bigint>> = { s: 1_000_000_000n, ms: 1_000_000n, us: 1_000n, ns: 1n };

const pad = (n: number, width = 2) => String(n).padStart(width, '0');

function floorDiv(a: bigint, b: bigint): bigint {
  const q = a / b;
  return a % b !== 0n && a < 0n !== b < 0n ? q - 1n : q;
}

type Format = 'jp' | 'iso';

function formatAt(ms: number, offsetMin: number, format: Format): string {
  const local = ms + offsetMin * 60_000;
  const days = Math.floor(local / MS_PER_DAY);
  const rest = local - days * MS_PER_DAY;
  const { y, m, d } = civilFromDays(days);
  const time = `${pad(Math.floor(rest / 3_600_000))}:${pad(Math.floor(rest / 60_000) % 60)}:${pad(Math.floor(rest / 1000) % 60)}`;
  const frac = rest % 1000 === 0 ? '' : `.${pad(rest % 1000, 3)}`;
  if (format === 'jp') return `${pad(y, 4)}/${pad(m)}/${pad(d)} ${time}${frac}`;
  const zone = offsetMin === 0 ? 'Z' : `+${pad(offsetMin / 60)}:${pad(offsetMin % 60)}`;
  return `${pad(y, 4)}-${pad(m)}-${pad(d)}T${time}${frac}${zone}`;
}

function formatSeconds(ms: number): string {
  const seconds = Math.floor(ms / 1000);
  const frac = ms - seconds * 1000;
  if (frac === 0) return String(seconds);
  // -1.5 秒は「-2 秒と 500 ミリ秒」ではなく「-1.5」と書く。
  const abs = Math.abs(ms);
  return `${ms < 0 ? '-' : ''}${Math.floor(abs / 1000)}.${pad(abs % 1000, 3)}`;
}

/** note は読み方の説明（桁の数で決めた単位）、warning は表示で落とした部分。 */
type Parsed = { ok: true; ms: number; note?: string; warning?: string } | { ok: false; message: string };

const NUMBER = /^([+-]?)(\d+)(?:\.(\d+))?$/;

function autoUnit(digits: string, hasFraction: boolean): Unit {
  // 桁の数で決める。秒の 11 桁は西暦 5138 年まで、ミリ秒の 13 桁は 1973〜2286 年にあたる。
  if (hasFraction) return 's';
  const length = digits.replace(/^0+/, '').length;
  if (length <= 11) return 's';
  if (length <= 14) return 'ms';
  if (length <= 17) return 'us';
  return 'ns';
}

function parseEpoch(text: string, unitSetting: string): Parsed | undefined {
  const m = NUMBER.exec(text.replace(/[,_]/g, ''));
  if (!m) return undefined;
  const [, sign = '', whole = '', fraction = ''] = m;
  const unit: Unit = unitSetting === 'auto' ? autoUnit(whole, fraction !== '') : (unitSetting as Unit);
  // 小数も含めて、ナノ秒の整数にしてから計算する。浮動小数の誤差を出さないため。
  const scale = UNIT_NS[unit];
  const fracDigits = fraction.slice(0, 9);
  const fracNs = (BigInt(fracDigits || '0') * scale) / 10n ** BigInt(fracDigits.length);
  const ns = (BigInt(whole) * scale + fracNs) * (sign === '-' ? -1n : 1n);
  const msBig = floorDiv(ns, 1_000_000n);
  if (msBig < BigInt(MIN_MS) || msBig > BigInt(MAX_MS)) {
    return { ok: false, message: `${UNIT_LABEL[unit]}として読むと、西暦 1 年から 9999 年の範囲を超えます。単位を確かめてください。` };
  }
  return {
    ok: true,
    ms: Number(msBig),
    note: unitSetting === 'auto' && unit !== 's' ? `${whole.length} 桁の数なので${UNIT_LABEL[unit]}として読みました。` : undefined,
    warning: ns % 1_000_000n !== 0n ? 'ミリ秒より細かい部分は切り捨てて表示しています。' : undefined,
  };
}

const DATETIME =
  /^(\d{4})(?:年|[-/.])(\d{1,2})(?:月|[-/.])(\d{1,2})日?(?:(?:T|\s+)(\d{1,2}):(\d{1,2})(?::(\d{1,2})(?:[.,](\d{1,9}))?)?)?\s*(Z|UTC|GMT|JST|[+-]\d{2}:?\d{2})?$/i;

function zoneOffset(zone: string): number {
  const upper = zone.toUpperCase();
  if (upper === 'Z' || upper === 'UTC' || upper === 'GMT') return 0;
  if (upper === 'JST') return JST_OFFSET_MIN;
  const digits = zone.replace(':', '');
  const minutes = Number(digits.slice(1, 3)) * 60 + Number(digits.slice(3, 5));
  return digits.startsWith('-') ? -minutes : minutes;
}

function parseDateTime(text: string, assumedOffset: number): (Parsed & { assumed?: boolean }) | undefined {
  const m = DATETIME.exec(text);
  if (!m) return undefined;
  const date = { y: Number(m[1]), m: Number(m[2]), d: Number(m[3]) };
  const [h, mi, s] = [Number(m[4] ?? 0), Number(m[5] ?? 0), Number(m[6] ?? 0)];
  const ms = Number((m[7] ?? '').slice(0, 3).padEnd(3, '0'));
  if (!isValidYmd(date)) return { ok: false, message: `${date.y}年${date.m}月${date.d}日 という日はありません。` };
  if (h > 23 || mi > 59 || s > 59) return { ok: false, message: `${m[4]}:${m[5]}:${m[6] ?? '00'} は時刻として正しくありません。` };
  const offset = m[8] === undefined ? assumedOffset : zoneOffset(m[8]);
  if (Math.abs(offset) > 14 * 60) return { ok: false, message: `時差 ${m[8]} は大きすぎます。` };
  const value = daysFromCivil(date) * MS_PER_DAY + ((h * 60 + mi) * 60 + s) * 1000 + ms - offset * 60_000;
  if (value < MIN_MS || value > MAX_MS) return { ok: false, message: '西暦 1 年から 9999 年の範囲で入れてください。' };
  return { ok: true, ms: value, assumed: m[8] === undefined };
}

function run(input: string, options: OptionValues): TextResult {
  const unit = optString(options, 'unit');
  const assumedOffset = optString(options, 'assumeZone') === 'utc' ? 0 : JST_OFFSET_MIN;
  const format = optString(options, 'format') as Format;
  const columns = ['入力', 'UNIX 時刻（秒）', 'UNIX 時刻（ミリ秒）', '日本時間（JST）', '協定世界時（UTC）'];
  const rows: string[][] = [];
  const warnings: string[] = [];
  const notes: string[] = [];
  let usedAssumed = false;

  input.split(/\r?\n/).forEach((line, i) => {
    const text = line.normalize('NFKC').trim();
    if (text === '') return;
    const parsed = parseEpoch(text, unit) ?? parseDateTime(text, assumedOffset);
    if (!parsed || !parsed.ok) {
      const message = parsed?.message ?? `「${text}」を読めません。1712000000 のような数か、2024-04-01 09:00:00 の形で入れてください。`;
      warnings.push(`${i + 1} 行目: ${message}`);
      rows.push([text, '（読めません）']);
      return;
    }
    if ('assumed' in parsed && parsed.assumed) usedAssumed = true;
    if (parsed.warning) warnings.push(`${i + 1} 行目: ${parsed.warning}`);
    if (parsed.note) notes.push(`${i + 1} 行目: ${parsed.note}`);
    rows.push([text, formatSeconds(parsed.ms), String(parsed.ms), formatAt(parsed.ms, JST_OFFSET_MIN, format), formatAt(parsed.ms, 0, format)]);
  });

  if (rows.length === 0) return { ok: true, output: '', warnings, notes };
  if (usedAssumed) notes.push(`時差の書かれていない日時は、${assumedOffset === 0 ? '協定世界時（UTC）' : '日本時間（JST）'}として読みました。`);
  return tableResult([{ columns, rows }], { warnings, notes });
}

export const tool: TextTool = {
  slug: 'timestamp',
  name: 'タイムスタンプの変換',
  summary:
    'UNIX 時刻（秒・ミリ秒）を日本時間と UTC の日時にし、日時を UNIX 時刻にします。1 行に 1 つずつ、まとめて変換できます。',
  category: 'datetime',
  input: { label: 'UNIX 時刻か日時（1 行に 1 つ）', placeholder: '1712000000\n1712000000123\n2024-04-01 09:00:00\n2024-04-01T00:00:00Z' },
  options: [
    {
      kind: 'select',
      id: 'unit',
      label: '数の単位',
      choices: [
        { value: 'auto', label: '桁の数で決める' },
        { value: 's', label: '秒' },
        { value: 'ms', label: 'ミリ秒' },
        { value: 'us', label: 'マイクロ秒' },
        { value: 'ns', label: 'ナノ秒' },
      ],
      default: 'auto',
      note: '桁の数で決めるときは、11 桁までを秒、14 桁までをミリ秒として読みます。',
    },
    {
      kind: 'select',
      id: 'assumeZone',
      label: '時差の書かれていない日時',
      choices: [
        { value: 'jst', label: '日本時間として読む' },
        { value: 'utc', label: 'UTC として読む' },
      ],
      default: 'jst',
    },
    {
      kind: 'select',
      id: 'format',
      label: '日時の書き方',
      choices: [
        { value: 'jp', label: '2024/04/01 09:00:00' },
        { value: 'iso', label: 'ISO 8601（2024-04-01T09:00:00+09:00）' },
      ],
      default: 'jp',
    },
  ],
  output: { label: '変換した結果（タブ区切り）', fileName: 'timestamp.tsv' },
  run,
  entries: [
    {
      slug: 'unix-to-jst',
      title: 'UNIX 時間を日本時間に変換',
      summary: 'ログや DB の UNIX 時刻（秒でもミリ秒でも）を、日本時間と UTC の日時にします。',
      preset: { unit: 'auto', format: 'jp' },
    },
    {
      slug: 'utc-to-jst',
      title: 'UTC の日時を日本時間に変換',
      summary: '時差の書かれていない日時を UTC として読み、日本時間に直します。サーバーのログを読むときに使います。',
      preset: { assumeZone: 'utc', format: 'jp' },
    },
    {
      slug: 'to-iso8601',
      title: '日時を ISO 8601 の形に直す',
      summary: '日時や UNIX 時刻を、2024-04-01T09:00:00+09:00 の形にします。API の仕様書やテストデータに使います。',
      preset: { format: 'iso' },
    },
  ],
};
