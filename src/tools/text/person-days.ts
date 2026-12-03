import { optNumber, optString, tableResult, type OptionValues, type TextResult, type TextTool } from '../types';

// 工数は分数（分子と分母の BigInt）で計算する。0.1 人月 × 20 日のような計算で、
// 浮動小数の誤差（2.0000000000000004 など）を出さないため。表示の時だけ小数第 2 位に丸める。

interface Ratio {
  n: bigint;
  d: bigint;
}

function gcd(a: bigint, b: bigint): bigint {
  let [x, y] = [a < 0n ? -a : a, b < 0n ? -b : b];
  while (y !== 0n) [x, y] = [y, x % y];
  return x;
}

function ratio(n: bigint, d: bigint): Ratio {
  const g = gcd(n, d) || 1n;
  return { n: n / g, d: d / g };
}

const mul = (a: Ratio, b: Ratio) => ratio(a.n * b.n, a.d * b.d);
const div = (a: Ratio, b: Ratio) => ratio(a.n * b.d, a.d * b.n);

/** 「1.25」のような 10 進の文字を分数にする。 */
function parseDecimal(text: string): Ratio {
  const [whole = '0', fraction = ''] = text.split('.');
  return ratio(BigInt(whole + fraction), 10n ** BigInt(fraction.length));
}

/** 小数第 2 位までに四捨五入し、余分な 0 を落とし、整数の部分に 3 桁ごとの「,」を入れる。 */
function formatRatio(value: Ratio): { text: string; rounded: boolean } {
  const hundredths = (value.n * 100n * 2n + value.d) / (value.d * 2n);
  const whole = String(hundredths / 100n).replace(/\B(?=(\d{3})+$)/g, ',');
  const fraction = String(hundredths % 100n).padStart(2, '0').replace(/0+$/, '');
  return { text: fraction ? `${whole}.${fraction}` : whole, rounded: hundredths * value.d !== value.n * 100n };
}

type Unit = 'month' | 'day' | 'hour';

const UNIT_WORDS: readonly [RegExp, Unit][] = [
  [/^(人月|mm|pm)$/i, 'month'],
  [/^(人日|md|pd)$/i, 'day'],
  [/^(時間|人時|h|hr|hrs|mh)$/i, 'hour'],
];

const LINE = /^(\d+(?:\.\d+)?)\s*([^\d\s×x*/]*)\s*(?:[×x*/]?\s*(\d+)\s*人)?$/i;

type Parsed = { ok: true; amount: Ratio; unit: Unit; people?: number } | { ok: false; message: string };

function parseLine(line: string, defaultUnit: Unit): Parsed {
  const text = line.normalize('NFKC').trim().replace(/,/g, '');
  const m = LINE.exec(text);
  if (!m) {
    return { ok: false, message: `「${line.trim()}」を読めません。3人月、20人日、160時間 のように、0 以上の数と単位で入れてください。` };
  }
  const word = m[2] ?? '';
  const unit = word === '' ? defaultUnit : UNIT_WORDS.find(([pattern]) => pattern.test(word))?.[1];
  if (!unit) return { ok: false, message: `単位「${word}」が分かりません。人月、人日、時間 のどれかで書いてください。` };
  const people = m[3] === undefined ? undefined : Number(m[3]);
  if (people === 0) return { ok: false, message: '人数は 1 人以上で入れてください。' };
  return { ok: true, amount: parseDecimal(m[1] ?? '0'), unit, people };
}

function run(input: string, options: OptionValues): TextResult {
  const hoursPerDay = optNumber(options, 'hoursPerDay');
  const daysPerMonth = optNumber(options, 'daysPerMonth');
  const peopleSetting = optNumber(options, 'people');
  const defaultUnit = optString(options, 'defaultUnit') as Unit;
  if (!(hoursPerDay > 0) || !(daysPerMonth > 0)) {
    return { ok: false, message: '1 日の時間と 1 か月の日数は、0 より大きい数で入れてください。' };
  }
  if (!Number.isInteger(peopleSetting) || peopleSetting < 1) {
    return { ok: false, message: '人数は 1 以上の整数で入れてください。' };
  }
  const hpd = parseDecimal(String(hoursPerDay));
  const dpm = parseDecimal(String(daysPerMonth));
  const hoursPerMonth = mul(hpd, dpm);

  const lines = input.split(/\r?\n/);
  const parsed = lines.map((line) => (line.trim() === '' ? undefined : parseLine(line, defaultUnit)));
  // 人数が 2 人以上のときか、行に人数を書いたときだけ、期間の列を出す。
  const showPeriod = peopleSetting > 1 || parsed.some((p) => p?.ok && p.people !== undefined);

  const header = ['入力', '人月', '人日', '時間', ...(showPeriod ? ['人数', '期間（月）', '期間（日）'] : [])];
  const rows: string[][] = [];
  const warnings: string[] = [];
  const notes: string[] = [];
  let rounded = false;
  const show = (value: Ratio) => {
    const formatted = formatRatio(value);
    rounded ||= formatted.rounded;
    return formatted.text;
  };

  parsed.forEach((p, i) => {
    if (p === undefined) return;
    const line = lines[i]?.trim() ?? '';
    if (!p.ok) {
      warnings.push(`${i + 1} 行目: ${p.message}`);
      rows.push([line, '（読めません）']);
      return;
    }
    const hours = p.unit === 'hour' ? p.amount : mul(p.amount, p.unit === 'day' ? hpd : hoursPerMonth);
    const months = div(hours, hoursPerMonth);
    const days = div(hours, hpd);
    const cells = [line, show(months), show(days), show(hours)];
    if (showPeriod) {
      const people = ratio(BigInt(p.people ?? peopleSetting), 1n);
      cells.push(String(p.people ?? peopleSetting), show(div(months, people)), show(div(days, people)));
    }
    rows.push(cells);
  });

  if (rows.length === 0) return { ok: true, output: '', warnings, notes };
  notes.push(`1 人月 = ${daysPerMonth} 人日 = ${formatRatio(hoursPerMonth).text} 時間で換算しました。`);
  if (rounded) notes.push('割り切れない値は、小数第 2 位までに四捨五入しています。');
  return tableResult([{ columns: header, rows }], { warnings, notes });
}

export const tool: TextTool = {
  slug: 'person-days',
  name: '人日・人月の計算',
  summary:
    '人月・人日・時間を相互に換算します。1 日の時間と 1 か月の日数は現場の決まりに合わせて変えられます。人数で割った期間も出せます。',
  category: 'datetime',
  input: { label: '工数（1 行に 1 つ）', placeholder: '3人月\n20人日\n160時間\n6人月 3人' },
  options: [
    {
      kind: 'select',
      id: 'defaultUnit',
      label: '単位の無い数',
      choices: [
        { value: 'month', label: '人月として読む' },
        { value: 'day', label: '人日として読む' },
        { value: 'hour', label: '時間として読む' },
      ],
      default: 'month',
    },
    { kind: 'number', id: 'hoursPerDay', label: '1 日の時間', default: 8, min: 0.5, max: 24, note: '休憩を除いた作業時間です。' },
    { kind: 'number', id: 'daysPerMonth', label: '1 か月の日数', default: 20, min: 1, max: 31, note: '1 人月を何人日とするかです。' },
    {
      kind: 'number',
      id: 'people',
      label: '人数',
      default: 1,
      min: 1,
      max: 9999,
      note: '2 人以上にすると、人数で割った期間を出します。行ごとに「6人月 3人」とも書けます。',
    },
  ],
  output: { label: '換算した結果（タブ区切り）', fileName: 'person-days.tsv' },
  run,
  entries: [
    {
      slug: 'man-month-to-days',
      title: '人月を人日と時間に換算',
      summary: '見積もりの人月を、人日と時間に直します。1 人月 = 20 人日、1 日 = 8 時間で計算します。',
      preset: { defaultUnit: 'month' },
    },
    {
      slug: 'hours-to-man-month',
      title: '作業時間を人月に換算',
      summary: '実績の作業時間を、人日と人月に直します。1 日の時間と 1 か月の日数は現場の決まりに合わせて変えられます。',
      preset: { defaultUnit: 'hour' },
    },
    {
      slug: 'period-from-effort',
      title: '工数と人数から期間を出す',
      summary: '人月の工数を人数で割り、何か月・何日かかるかを出します。行ごとに「6人月 3人」と書くと、その人数で割ります。',
      preset: { defaultUnit: 'month', people: 3 },
    },
  ],
};
