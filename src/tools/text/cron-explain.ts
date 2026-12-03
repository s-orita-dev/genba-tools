import { optNumber, optString, type OptionValues, type TextResult, type TextTool } from '../types';

// cron の式を読み、日本語で説明し、次に動く日時を出す。
// 日時は日本時間の「壁時計の秒数」を整数で数え、Date を使わない。端末のタイムゾーンに左右されないようにするため。
// 日本には夏時間が無いので、日本時間は UTC に 9 時間を足すだけで決まる。

type Dialect = 'unix' | 'spring' | 'quartz';
type FieldKind = 'sec' | 'min' | 'hour' | 'dom' | 'month' | 'dow' | 'year';
type Step<T> = { ok: true; value: T } | { ok: false; message: string };

const DIALECT_NAME: Readonly<Record<Dialect, string>> = {
  unix: '5 項目（Linux の crontab）',
  spring: '6 項目（秒から。Spring の @Scheduled）',
  quartz: '6〜7 項目（秒から。Quartz）',
};

// ---- 暦 ----

function daysFromCivil(y: number, m: number, d: number): number {
  const yy = m <= 2 ? y - 1 : y;
  const era = Math.floor(yy / 400);
  const yoe = yy - era * 400;
  const doy = Math.floor((153 * (m + (m > 2 ? -3 : 9)) + 2) / 5) + d - 1;
  return era * 146097 + yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy - 719468;
}

function civilFromDays(days: number): { y: number; m: number; d: number } {
  const z = days + 719468;
  const era = Math.floor(z / 146097);
  const doe = z - era * 146097;
  const yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365);
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const d = doy - Math.floor((153 * mp + 2) / 5) + 1;
  const m = mp < 10 ? mp + 3 : mp - 9;
  return { y: era * 400 + yoe + (m <= 2 ? 1 : 0), m, d };
}

function daysInMonth(y: number, m: number): number {
  return daysFromCivil(m === 12 ? y + 1 : y, m === 12 ? 1 : m + 1, 1) - daysFromCivil(y, m, 1);
}

/** 0 = 日曜日。1970-01-01 は木曜日。 */
const weekdayOf = (days: number) => (((days + 4) % 7) + 7) % 7;

const WEEKDAY_SHORT = ['日', '月', '火', '水', '木', '金', '土'] as const;
const WEEKDAY_LONG = WEEKDAY_SHORT.map((w) => `${w}曜日`);
const pad = (n: number, width = 2) => String(n).padStart(width, '0');

// ---- 項目の読み取り ----

interface FieldSpec {
  label: string;
  min: number;
  max: number;
  /** 「5 分ごと」の「分」。 */
  counter: string;
  names?: readonly string[];
}

const MONTH_NAMES = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const DOW_NAMES = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];

const SPECS: Readonly<Record<FieldKind, FieldSpec>> = {
  sec: { label: '秒', min: 0, max: 59, counter: '秒' },
  min: { label: '分', min: 0, max: 59, counter: '分' },
  hour: { label: '時', min: 0, max: 23, counter: '時間' },
  dom: { label: '日', min: 1, max: 31, counter: '日' },
  month: { label: '月', min: 1, max: 12, counter: 'か月', names: MONTH_NAMES },
  dow: { label: '曜日', min: 0, max: 7, counter: '日', names: DOW_NAMES },
  year: { label: '年', min: 1970, max: 2099, counter: '年' },
};

interface Part {
  from: number;
  to: number;
  step: number;
  /** 書かれた形: '*'、'value'、'range'、'from'（a/n の形） */
  shape: 'star' | 'value' | 'range' | 'from';
}

interface Field {
  kind: FieldKind;
  raw: string;
  /** * か ? で始まる。Linux の cron は、日と曜日の片方がこれなら「両方に合う日」で、両方が指定なら「どちらか」で動く。 */
  star: boolean;
  values: Set<number>;
  parts: Part[];
  /** 日: L（月末）、L-3（月末の 3 日前）の 3 の部分。 */
  lastDayOffsets: number[];
  lastWeekday: boolean;
  /** 日: 15W（15 日に最も近い平日）。 */
  nearestWeekdays: number[];
  /** 曜日: 5L（最後の金曜日）。 */
  lastDows: number[];
  /** 曜日: 5#3（第 3 金曜日）。 */
  nthDows: { dow: number; n: number }[];
}

/** 曜日の数を 0（日曜日）〜6 にそろえる。Quartz は 1 が日曜日、Linux と Spring は 0 と 7 が日曜日。 */
function normalizeDow(value: number, dialect: Dialect): number {
  return dialect === 'quartz' ? value - 1 : value % 7;
}

function parseValue(text: string, kind: FieldKind, dialect: Dialect): Step<number> {
  const spec = SPECS[kind];
  const upper = text.toUpperCase();
  const named = spec.names?.indexOf(upper) ?? -1;
  if (named !== -1) {
    // 名前は、曜日なら 0（SUN）から、月なら 1（JAN）から。曜日は Quartz の数の決まりに合わせて返す。
    if (kind === 'month') return { ok: true, value: named + 1 };
    return { ok: true, value: dialect === 'quartz' ? named + 1 : named };
  }
  if (!/^\d+$/.test(text)) {
    if (upper === 'H' || upper.startsWith('H(')) return { ok: false, message: 'H（Jenkins の書き方）は読めません。数で書いてください。' };
    return { ok: false, message: `${spec.label}の「${text}」を読めません。` };
  }
  const value = Number(text);
  const min = kind === 'dow' && dialect === 'quartz' ? 1 : spec.min;
  if (value < min || value > spec.max) {
    return { ok: false, message: `${spec.label}の ${value} は、書ける範囲（${min}〜${spec.max}）の外です。` };
  }
  return { ok: true, value };
}

function parseField(raw: string, kind: FieldKind, dialect: Dialect): Step<Field> {
  const spec = SPECS[kind];
  const field: Field = {
    kind,
    raw,
    star: raw.startsWith('*') || raw === '?',
    values: new Set(),
    parts: [],
    lastDayOffsets: [],
    lastWeekday: false,
    nearestWeekdays: [],
    lastDows: [],
    nthDows: [],
  };
  const minValue = kind === 'dow' && dialect === 'quartz' ? 1 : spec.min;
  const maxValue = kind === 'dow' && dialect === 'quartz' ? 7 : spec.max;
  const addValue = (v: number) => field.values.add(kind === 'dow' ? normalizeDow(v, dialect) : v);

  for (const element of raw.split(',')) {
    const upper = element.toUpperCase();
    if (element === '') return { ok: false, message: `${spec.label}の「${raw}」にカンマが続いています。` };
    if (upper === '?') {
      if (kind !== 'dom' && kind !== 'dow') return { ok: false, message: `? は日と曜日にだけ書けます（${spec.label}に書かれています）。` };
      field.parts.push({ from: minValue, to: maxValue, step: 1, shape: 'star' });
      for (let v = minValue; v <= maxValue; v++) addValue(v);
      continue;
    }
    if (kind === 'dom') {
      const last = /^L(?:-(\d+))?$/.exec(upper);
      if (last) {
        field.lastDayOffsets.push(Number(last[1] ?? 0));
        continue;
      }
      if (upper === 'LW') {
        field.lastWeekday = true;
        continue;
      }
      const nearest = /^(\d+)W$/.exec(upper);
      if (nearest) {
        const day = parseValue(nearest[1] ?? '', kind, dialect);
        if (!day.ok) return day;
        field.nearestWeekdays.push(day.value);
        continue;
      }
    }
    if (kind === 'dow') {
      if (upper === 'L') return { ok: false, message: '曜日の L だけの指定は読めません。5L（最後の金曜日）の形で書いてください。' };
      const last = /^(\w+)L$/.exec(upper);
      const nth = /^(\w+)#(\d+)$/.exec(upper);
      if (last || nth) {
        const dow = parseValue((last ?? nth)?.[1] ?? '', kind, dialect);
        if (!dow.ok) return dow;
        const d = normalizeDow(dow.value, dialect);
        if (last) {
          field.lastDows.push(d);
        } else {
          const n = Number(nth?.[2]);
          if (n < 1 || n > 5) return { ok: false, message: `「${element}」の # の後ろは 1〜5 にしてください（第何週か）。` };
          field.nthDows.push({ dow: d, n });
        }
        continue;
      }
    }
    if (/[LW#]/.test(upper) && /^[\dLW#-]+$/.test(upper)) {
      return { ok: false, message: `${spec.label}の「${element}」は読めません。L・W・# は、日（L、15W、LW）と曜日（5L、5#3）にだけ書けます。` };
    }

    const [rangeText = '', stepText] = element.split('/');
    if (element.split('/').length > 2) return { ok: false, message: `${spec.label}の「${element}」に / が 2 つあります。` };
    let step = 1;
    if (stepText !== undefined) {
      if (!/^\d+$/.test(stepText) || Number(stepText) === 0) {
        return { ok: false, message: `${spec.label}の「${element}」の / の後ろは、1 以上の数にしてください。` };
      }
      step = Number(stepText);
    }
    let part: Part;
    if (rangeText === '*') {
      part = { from: minValue, to: kind === 'dow' && dialect !== 'quartz' ? 6 : maxValue, step, shape: 'star' };
    } else {
      const [a = '', b, extra] = rangeText.split('-');
      if (extra !== undefined) return { ok: false, message: `${spec.label}の「${element}」を読めません。` };
      const from = parseValue(a, kind, dialect);
      if (!from.ok) return from;
      if (b === undefined) {
        part = stepText === undefined ? { from: from.value, to: from.value, step, shape: 'value' } : { from: from.value, to: maxValue, step, shape: 'from' };
      } else {
        const to = parseValue(b, kind, dialect);
        if (!to.ok) return to;
        if (from.value > to.value) {
          return { ok: false, message: `${spec.label}の「${element}」は、始まりが終わりより大きいので読めません。${a}-${spec.names ? spec.names.at(-1) : maxValue},${spec.names ? spec.names[0] : minValue}-${b} のように 2 つに分けてください。` };
        }
        part = { from: from.value, to: to.value, step, shape: 'range' };
      }
    }
    field.parts.push(part);
    for (let v = part.from; v <= part.to; v += part.step) addValue(v);
  }
  return { ok: true, value: field };
}

// ---- 式 ----

interface Expression {
  dialect: Dialect;
  fields: Field[];
  sec: Field | undefined;
  min: Field;
  hour: Field;
  dom: Field;
  month: Field;
  dow: Field;
  year: Field | undefined;
  command: string;
  macro?: string;
}

const MACROS: Readonly<Record<string, string>> = {
  '@yearly': '0 0 1 1 *',
  '@annually': '0 0 1 1 *',
  '@monthly': '0 0 1 * *',
  '@weekly': '0 0 * * 0',
  '@daily': '0 0 * * *',
  '@midnight': '0 0 * * *',
  '@hourly': '0 * * * *',
};

const KINDS: Readonly<Record<Dialect, readonly FieldKind[]>> = {
  unix: ['min', 'hour', 'dom', 'month', 'dow'],
  spring: ['sec', 'min', 'hour', 'dom', 'month', 'dow'],
  quartz: ['sec', 'min', 'hour', 'dom', 'month', 'dow', 'year'],
};

function build(tokens: readonly string[], dialect: Dialect, command: string): Step<Expression> {
  const kinds = KINDS[dialect];
  const fields: Field[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const kind = kinds[i];
    if (!kind) break;
    const field = parseField(tokens[i] ?? '', kind, dialect);
    if (!field.ok) return field;
    fields.push(field.value);
  }
  const find = (kind: FieldKind) => fields.find((f) => f.kind === kind);
  const [min, hour, dom, month, dow] = (['min', 'hour', 'dom', 'month', 'dow'] as const).map(find);
  if (!min || !hour || !dom || !month || !dow) return { ok: false, message: '項目が足りません。' };
  return { ok: true, value: { dialect, fields, sec: find('sec'), min, hour, dom, month, dow, year: find('year'), command } };
}

function parseExpression(line: string, wanted: Dialect | 'auto'): Step<Expression> {
  const tokens = line.trim().split(/\s+/);
  const head = tokens[0] ?? '';
  if (head.startsWith('@')) {
    const expanded = MACROS[head.toLowerCase()];
    if (!expanded) return { ok: false, message: `「${head}」は読めません。@yearly・@monthly・@weekly・@daily・@hourly・@reboot を読めます。` };
    const dialect = wanted === 'spring' || wanted === 'quartz' ? wanted : 'unix';
    const base = dialect === 'unix' ? expanded : `0 ${expanded}`;
    const result = build(base.split(' '), dialect === 'quartz' ? 'spring' : dialect, tokens.slice(1).join(' '));
    if (result.ok) result.value.macro = `${head}（${base} と同じ）`;
    return result;
  }

  const counts = `${tokens.length} 個`;
  if (wanted === 'unix' || (wanted === 'auto' && tokens.length === 5)) {
    if (tokens.length < 5) return { ok: false, message: `項目が ${counts}しかありません。Linux の cron は「分 時 日 月 曜日」の 5 項目です。` };
    return build(tokens.slice(0, 5), 'unix', tokens.slice(5).join(' '));
  }
  if (wanted === 'spring') {
    if (tokens.length !== 6) return { ok: false, message: `項目が ${counts}あります。Spring の cron は「秒 分 時 日 月 曜日」の 6 項目です。` };
    return build(tokens, 'spring', '');
  }
  if (wanted === 'quartz') {
    if (tokens.length !== 6 && tokens.length !== 7) {
      return { ok: false, message: `項目が ${counts}あります。Quartz の cron は「秒 分 時 日 月 曜日 [年]」の 6〜7 項目です。` };
    }
    return build(tokens, 'quartz', '');
  }
  // 形式を決めないとき: 項目の数で決める。6 個以上で秒からの式として読めなければ、5 項目とコマンドの crontab の行として読む。
  if (tokens.length < 5) {
    return { ok: false, message: `項目が ${counts}しかありません。cron の式は「分 時 日 月 曜日」の 5 項目か、秒から始まる 6〜7 項目です。` };
  }
  const withSeconds = tokens.length === 6 ? build(tokens, 'spring', '') : tokens.length === 7 ? build(tokens, 'quartz', '') : undefined;
  if (withSeconds?.ok) return withSeconds;
  // 最後の項目が曜日や年として読めるなら、コマンドではなく秒からの式の書き間違いとして知らせる。
  const lastKind = tokens.length === 6 ? 'dow' : 'year';
  if (withSeconds && parseField(tokens[tokens.length - 1] ?? '', lastKind, tokens.length === 6 ? 'spring' : 'quartz').ok) return withSeconds;
  const crontab = build(tokens.slice(0, 5), 'unix', tokens.slice(5).join(' '));
  if (crontab.ok) return crontab;
  return withSeconds ?? crontab;
}

// ---- 説明 ----

function valueLabel(kind: FieldKind, v: number): string {
  if (kind === 'dow') return WEEKDAY_LONG[v] ?? '';
  return `${v} ${SPECS[kind].label}`;
}

const STAR_LABEL: Readonly<Record<FieldKind, string>> = {
  sec: '毎秒',
  min: '毎分',
  hour: '毎時',
  dom: '毎日',
  month: '毎月',
  dow: '毎日（曜日を問わない）',
  year: '毎年',
};

function listValues(field: Field, part: Part, dialect: Dialect): string {
  const values: number[] = [];
  for (let v = part.from; v <= part.to; v += part.step) values.push(field.kind === 'dow' ? normalizeDow(v, dialect) : v);
  if (values.length > 12) return '';
  return `（${values.map((v) => (field.kind === 'dow' ? WEEKDAY_SHORT[v % 7] : String(v))).join('・')}${field.kind === 'dow' ? '' : ` ${SPECS[field.kind].label}`}）`;
}

function describePart(field: Field, part: Part, dialect: Dialect): string {
  const { kind } = field;
  const label = (v: number) => valueLabel(kind, kind === 'dow' ? normalizeDow(v, dialect) : v);
  const counter = SPECS[kind].counter;
  switch (part.shape) {
    case 'value':
      return label(part.from);
    case 'range':
      return part.step === 1 ? `${label(part.from)}〜${label(part.to)}` : `${label(part.from)}〜${label(part.to)}の間で ${part.step} ${counter}ごと${listValues(field, part, dialect)}`;
    case 'from':
      return `${label(part.from)}から ${part.step} ${counter}ごと${listValues(field, part, dialect)}`;
    case 'star':
      return part.step === 1 ? STAR_LABEL[kind] : `${part.step} ${counter}ごと${listValues(field, part, dialect)}`;
  }
}

function describeField(field: Field, dialect: Dialect): string {
  if (field.raw === '?') return '指定なし（?）';
  const texts = field.parts.map((p) => describePart(field, p, dialect));
  for (const offset of field.lastDayOffsets) texts.push(offset === 0 ? '月末' : `月末の ${offset} 日前`);
  if (field.lastWeekday) texts.push('月末の平日');
  for (const day of field.nearestWeekdays) texts.push(`${day} 日に最も近い平日`);
  for (const dow of field.lastDows) texts.push(`最後の${WEEKDAY_LONG[dow]}`);
  for (const { dow, n } of field.nthDows) texts.push(`第 ${n} ${WEEKDAY_LONG[dow]}`);
  return [...new Set(texts)].join('、'); // 0,7 のように同じ曜日を 2 度書いたときは、1 度だけ出す。
}

/** 値だけを並べた項目（0,30 など）の値。範囲や * を含むときは undefined。 */
function fixedValues(field: Field | undefined): number[] | undefined {
  if (!field) return [0];
  if (!field.parts.every((p) => p.shape === 'value')) return undefined;
  return [...field.values].sort((a, b) => a - b);
}

function describeTime(expr: Expression): string {
  const secs = fixedValues(expr.sec);
  const mins = fixedValues(expr.min);
  const hours = fixedValues(expr.hour);
  if (secs && mins && hours && secs.length * mins.length * hours.length <= 6) {
    const withSec = secs.some((s) => s !== 0);
    const times = hours.flatMap((h) => mins.flatMap((m) => secs.map((s) => `${h}:${pad(m)}${withSec ? `:${pad(s)}` : ''}`)));
    return times.join('・');
  }
  const d = (f: Field) => describeField(f, expr.dialect);
  let text = expr.hour.raw === '*' ? (expr.min.raw === '*' ? '毎分' : `毎時 ${d(expr.min)}`) : `${d(expr.hour)}の ${d(expr.min)}`;
  if (expr.sec && expr.sec.raw !== '0') text += `の ${d(expr.sec)}`;
  return text;
}

function bothDaysSpecified(expr: Expression): boolean {
  return !expr.dom.star && !expr.dow.star;
}

function describeDay(expr: Expression): string {
  const d = (f: Field) => describeField(f, expr.dialect);
  const monthPart = expr.month.star && expr.month.parts.every((p) => p.step === 1) ? '' : `${d(expr.month)}の `;
  const yearPart = expr.year && !expr.year.star ? `${d(expr.year)}の` : '';
  let day: string;
  const isAll = (f: Field) => f.raw === '*' || f.raw === '?';
  if (isAll(expr.dom) && isAll(expr.dow)) {
    day = `${monthPart.trimEnd()}毎日`;
  } else if (isAll(expr.dow)) {
    day = `${monthPart || '毎月 '}${d(expr.dom)}`;
  } else if (isAll(expr.dom)) {
    day = `${monthPart || '毎週 '}${d(expr.dow)}`;
  } else if (expr.dialect === 'unix' && bothDaysSpecified(expr)) {
    day = `${monthPart || '毎月 '}${d(expr.dom)}、または${d(expr.dow)}`;
  } else {
    day = `${monthPart || '毎月 '}${d(expr.dom)}で、かつ${d(expr.dow)}の日`;
  }
  return `${yearPart}${day}`;
}

// ---- 次に動く日時 ----

function domMatches(field: Field, y: number, m: number, d: number, days: number): boolean {
  if (field.values.has(d)) return true;
  const last = daysInMonth(y, m);
  if (field.lastDayOffsets.some((offset) => d === last - offset)) return true;
  const weekday = weekdayOf(days);
  const isWeekday = weekday >= 1 && weekday <= 5;
  if (field.lastWeekday && isWeekday && (d === last || (weekday === 5 && d >= last - 2))) return true;
  for (const target of field.nearestWeekdays) {
    if (target > last || !isWeekday) continue;
    // 目当ての日が土曜なら前の金曜、日曜なら次の月曜。ただし月をまたがない（Quartz の決まり）。
    const targetWeekday = weekdayOf(days - d + target);
    let actual = target;
    if (targetWeekday === 6) actual = target === 1 ? 3 : target - 1;
    else if (targetWeekday === 0) actual = target === last ? target - 2 : target + 1;
    if (actual === d) return true;
  }
  return false;
}

function dowMatches(field: Field, d: number, last: number, weekday: number): boolean {
  if (field.values.has(weekday)) return true;
  if (field.lastDows.some((dow) => dow === weekday && d + 7 > last)) return true;
  return field.nthDows.some(({ dow, n }) => dow === weekday && Math.ceil(d / 7) === n);
}

function dayMatches(expr: Expression, days: number): boolean {
  const { y, m, d } = civilFromDays(days);
  if (expr.year && !expr.year.values.has(y)) return false;
  if (!expr.month.values.has(m)) return false;
  const domOk = domMatches(expr.dom, y, m, d, days);
  const dowOk = dowMatches(expr.dow, d, daysInMonth(y, m), weekdayOf(days));
  // Linux の cron: 日と曜日の両方を指定したときは、どちらかに合えば動く。Spring と Quartz は両方に合う日だけ。
  if (expr.dialect === 'unix' && bothDaysSpecified(expr)) return domOk || dowOk;
  return domOk && dowOk;
}

const SEARCH_DAYS = 366 * 30;
const MAX_DAY = daysFromCivil(9999, 12, 31);

/** start（日本時間の壁時計の秒数）より後に動く日時を、count 回分まで探す。 */
function nextRuns(expr: Expression, start: number, count: number): number[] {
  const sorted = (field: Field | undefined) => (field ? [...field.values].sort((a, b) => a - b) : [0]);
  const [secs, mins, hours] = [sorted(expr.sec), sorted(expr.min), sorted(expr.hour)];
  // 秒の無い式は分の単位で動くので、起点の次の分から探す。
  const from = expr.sec ? start + 1 : (Math.floor(start / 60) + 1) * 60;
  const firstDay = Math.floor(from / 86400);
  const runs: number[] = [];
  for (let day = firstDay; day <= firstDay + SEARCH_DAYS && day <= MAX_DAY && runs.length < count; day++) {
    if (!dayMatches(expr, day)) continue;
    for (const h of hours) {
      for (const mi of mins) {
        for (const s of secs) {
          const t = day * 86400 + h * 3600 + mi * 60 + s;
          if (t < from) continue;
          runs.push(t);
          if (runs.length >= count) return runs;
        }
      }
    }
  }
  return runs;
}

function formatRun(t: number, withSeconds: boolean): string {
  const days = Math.floor(t / 86400);
  const rest = t - days * 86400;
  const { y, m, d } = civilFromDays(days);
  const time = `${pad(Math.floor(rest / 3600))}:${pad(Math.floor((rest % 3600) / 60))}${withSeconds ? `:${pad(rest % 60)}` : ''}`;
  return `${pad(y, 4)}-${pad(m)}-${pad(d)} (${WEEKDAY_SHORT[weekdayOf(days)]}) ${time}`;
}

const DATE_TIME =
  /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?)?\s*(Z|[+-]\d{2}:?\d{2})?$/i;
const JST = 9 * 3600;

/** 起点の日時を、日本時間の壁時計の秒数にする。時差の無い日時は日本時間とみなす。 */
function parseStart(text: string): number | undefined {
  const s = text.normalize('NFKC').trim();
  if (/^\d{9,11}$/.test(s)) return Number(s) + JST;
  const m = DATE_TIME.exec(s);
  if (!m) return undefined;
  const [y = 0, mo = 0, d = 0] = [m[1], m[2], m[3]].map(Number);
  const [h = 0, mi = 0, sec = 0] = [m[4], m[5], m[6]].map((v) => (v === undefined ? 0 : Number(v)));
  if (y < 1 || mo < 1 || mo > 12 || d < 1 || d > daysInMonth(y, mo) || h > 23 || mi > 59 || sec > 59) return undefined;
  let offset = JST;
  const zone = m[7];
  if (zone !== undefined) {
    const z = /^([+-])(\d{2}):?(\d{2})$/.exec(zone);
    offset = z ? (z[1] === '-' ? -1 : 1) * (Number(z[2]) * 3600 + Number(z[3]) * 60) : 0;
  }
  return daysFromCivil(y, mo, d) * 86400 + h * 3600 + mi * 60 + sec - offset + JST;
}

// ---- ツール ----

interface Block {
  text: string;
  notes: string[];
}

function explain(line: string, dialect: Dialect | 'auto', start: number | undefined, count: number): Step<Block> {
  const notes: string[] = [];
  if (/^@reboot\b/i.test(line)) {
    return { ok: true, value: { text: `式: ${line}\n説明: 起動したときに 1 回だけ動きます。次に動く日時は決まりません。`, notes } };
  }
  const parsed = parseExpression(line, dialect);
  if (!parsed.ok) return parsed;
  const expr = parsed.value;

  const lines = [`式: ${line}`, `形式: ${expr.macro ?? DIALECT_NAME[expr.dialect]}`];
  lines.push(`説明: ${describeDay(expr)}、${describeTime(expr)} に動きます。`);
  if (bothDaysSpecified(expr)) {
    lines.push(
      expr.dialect === 'unix'
        ? '注意: 日と曜日の両方を指定しているので、どちらかに合う日に動きます（「かつ」ではなく「または」）。両方に合う日だけにしたいときは、片方を * にして、プログラムの側で確かめてください。'
        : '注意: 日と曜日の両方に合う日だけ動きます。Linux の cron（どちらかに合えば動く）とは違います。',
    );
  }
  if (expr.dialect === 'quartz' && expr.dom.raw !== '?' && expr.dow.raw !== '?') {
    notes.push('Quartz では、日と曜日のどちらかを ? にする決まりです。このままでは Quartz が受け付けません。');
  }
  if (expr.dialect === 'spring' && !expr.macro && /\d/.test(expr.dow.raw)) {
    notes.push('6 項目の式を Spring の決まり（0 と 7 が日曜日）で読みました。Quartz なら 1 が日曜日なので、形式を Quartz にしてください。');
  }
  if (expr.command !== '') lines.push(`コマンド: ${expr.command}`);

  lines.push('', '項目ごと:');
  for (const field of expr.fields) lines.push(`  ${SPECS[field.kind].label}: ${describeField(field, expr.dialect)}（${field.raw}）`);

  if (start !== undefined) {
    const runs = nextRuns(expr, start, count);
    lines.push('', `次に動く日時（日本時間、${formatRun(start, true)} より後）:`);
    lines.push(...runs.map((t) => `  ${formatRun(t, expr.sec !== undefined)}`));
    if (runs.length === 0) {
      notes.push('30 年先まで探しても、動く日時がありません。2 月 30 日のような無い日を指定していないか確かめてください。');
    } else if (runs.length < count) {
      notes.push(`30 年先まで探して、動く日時は ${runs.length} 回だけでした。`);
    }
  }
  return { ok: true, value: { text: lines.join('\n'), notes } };
}

function run(input: string, options: OptionValues): TextResult {
  const dialect = optString(options, 'dialect') as Dialect | 'auto';
  const count = Math.min(50, Math.max(1, Math.floor(optNumber(options, 'count'))));
  const startText = optString(options, 'start').trim();
  const notes: string[] = [];
  let start: number | undefined;
  if (startText !== '') {
    start = parseStart(startText);
    if (start === undefined) notes.push(`起点の日時「${startText}」を読めません。2026-12-03 09:00 の形で入れてください。次に動く日時は出していません。`);
  }

  // crontab をそのまま貼ったときのために、コメントと環境変数の行は飛ばす。
  const lines = input
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l !== '' && !l.startsWith('#') && !/^[A-Za-z_]\w*\s*=/.test(l));
  if (lines.length === 0) return { ok: true, output: '' };

  if (lines.length === 1) {
    const block = explain(lines[0] ?? '', dialect, start, count);
    if (!block.ok) return { ok: false, message: `${block.message} 例: 0 9 * * 1-5（平日の 9:00）` };
    return { ok: true, output: block.value.text, notes: [...notes, ...block.value.notes] };
  }
  const blocks = lines.map((line, i) => {
    const block = explain(line, dialect, start, count);
    if (!block.ok) {
      notes.push(`${i + 1} 個目の式: ${block.message}`);
      return `式: ${line}\n説明: 読めません（${block.message}）`;
    }
    notes.push(...block.value.notes.map((note) => `${i + 1} 個目の式: ${note}`));
    return block.value.text;
  });
  // 1 つの式の中にも空の行があるので、式の区切りは線で示す。
  return { ok: true, output: blocks.join(`\n\n${'-'.repeat(40)}\n\n`), notes };
}

export const tool: TextTool = {
  slug: 'cron-explain',
  name: 'cron の書式を日本語で説明',
  summary:
    'cron の式（5 項目、秒のある 6〜7 項目、@daily など）を日本語で説明し、次に動く日時を日本時間で出します。crontab の行をまとめて貼っても読めます。',
  category: 'dev',
  input: { label: 'cron の式（1 行に 1 つ）', placeholder: '0 9 * * 1-5\n*/15 * * * * /opt/batch/run.sh\n0 0 12 ? * MON-FRI' },
  options: [
    {
      kind: 'select',
      id: 'dialect',
      label: '形式',
      choices: [
        { value: 'auto', label: '項目の数で決める' },
        { value: 'unix', label: 'Linux の crontab（5 項目）' },
        { value: 'spring', label: 'Spring（6 項目、0 と 7 が日曜日）' },
        { value: 'quartz', label: 'Quartz（6〜7 項目、1 が日曜日）' },
      ],
      default: 'auto',
      note: '項目の数で決めるときは、5 項目を Linux、6 項目を Spring、7 項目を Quartz として読みます。',
    },
    {
      kind: 'text',
      id: 'start',
      label: '起点の日時（日本時間）',
      default: '',
      placeholder: '2026-12-03 09:00',
      note: '入れると、この日時より後に動く日時を出します。空なら説明だけを出します。',
    },
    { kind: 'number', id: 'count', label: '次に動く日時の数', default: 5, min: 1, max: 50 },
  ],
  output: { label: '説明', fileName: 'cron.txt' },
  run,
  entries: [
    {
      slug: 'crontab',
      title: 'crontab の時刻の書き方を日本語で読む',
      summary: 'Linux の crontab の行（分 時 日 月 曜日 コマンド）を、そのまま貼って説明します。日と曜日の両方を書いたときの動きも知らせます。',
      preset: { dialect: 'unix' },
    },
    {
      slug: 'spring-scheduled',
      title: 'Spring の @Scheduled の cron を読む',
      summary: '秒から始まる 6 項目の式を、Spring の決まり（0 と 7 が日曜日、日と曜日は両方に合う日）で説明します。',
      preset: { dialect: 'spring' },
    },
    {
      slug: 'quartz',
      title: 'Quartz の cron 式（? L W #）を読む',
      summary: 'Quartz の 6〜7 項目の式を説明します。L（月末）、15W（最も近い平日）、6#3（第 3 金曜日）も読みます。',
      preset: { dialect: 'quartz' },
    },
  ],
};
