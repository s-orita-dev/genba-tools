import { optString, tableResult, type OptionValues, type TextResult, type TextTable, type TextTool } from '../types';

// 金額は円の整数を BigInt で持つ。税額は「金額 × 税率 ÷ 100」の割り算を整数のまま丸めるので、
// 浮動小数の誤差（1000 × 1.1 = 1100.0000000000002 など）が出ない。とても大きい金額でも桁が落ちない。

type Rounding = 'floor' | 'ceil' | 'round';
const ROUNDING_LABEL: Readonly<Record<Rounding, string>> = { floor: '切り捨て', ceil: '切り上げ', round: '四捨五入' };

/**
 * num ÷ den を整数に丸める。マイナス（値引きや返品）は絶対値で丸めて符号を戻す。
 * -10.5 円の切り捨ては -10 円になり、プラスの明細と同じ額だけ打ち消し合う。
 */
function roundDiv(num: bigint, den: bigint, mode: Rounding): bigint {
  const negative = num < 0n;
  const abs = negative ? -num : num;
  let q = abs / den;
  const rem = abs % den;
  if ((mode === 'ceil' && rem > 0n) || (mode === 'round' && rem * 2n >= den)) q += 1n;
  return negative ? -q : q;
}

const yen = (value: bigint) => {
  const text = String(value < 0n ? -value : value).replace(/\B(?=(\d{3})+$)/g, ',');
  return value < 0n ? `-${text}` : text;
};

type Direction = 'add' | 'extract';

interface Amounts {
  excluded: bigint;
  tax: bigint;
  included: bigint;
}

function compute(amount: bigint, rate: bigint, direction: Direction, rounding: Rounding): Amounts {
  if (direction === 'add') {
    const tax = roundDiv(amount * rate, 100n, rounding);
    return { excluded: amount, tax, included: amount + tax };
  }
  // 税込から割り戻すときは、税額を「税込 × 税率 ÷ (100 + 税率)」で出し、税抜は税込から引いて出す。
  const tax = roundDiv(amount * rate, 100n + rate, rounding);
  return { excluded: amount - tax, tax, included: amount };
}

// 行の形: 「1000」「¥1,000」「1,000円」「お弁当 540 8%」「540※」。「※」は軽減税率（8%）の印として読む。
const LINE = /^(.*?)\s*[¥\\]?(-?[\d,]+(?:\.\d+)?)\s*円?\s*(?:(\d+)\s*%)?\s*(※)?$/;

type Parsed = { ok: true; amount: bigint; rate: bigint } | { ok: false; message: string };

function parseLine(line: string, defaultRate: bigint): Parsed {
  const m = LINE.exec(line.normalize('NFKC').trim());
  if (!m || !/\d/.test(m[2] ?? '')) {
    return { ok: false, message: `「${line.trim()}」から金額を読めません。1000、¥1,000、お弁当 540 8% のように入れてください。` };
  }
  if ((m[2] ?? '').includes('.')) return { ok: false, message: '1 円未満の金額は扱いません。円の整数で入れてください。' };
  const rate = m[3] !== undefined ? BigInt(m[3]) : m[4] ? 8n : defaultRate;
  if (rate !== 8n && rate !== 10n) return { ok: false, message: `税率 ${rate}% には対応していません。8% か 10% で入れてください。` };
  return { ok: true, amount: BigInt((m[2] ?? '0').replace(/,/g, '')), rate };
}

const sum = (values: readonly bigint[]) => values.reduce((a, b) => a + b, 0n);

function run(input: string, options: OptionValues): TextResult {
  const direction = optString(options, 'direction') as Direction;
  const rounding = optString(options, 'rounding') as Rounding;
  const defaultRate = BigInt(optString(options, 'rate'));

  const columns = ['明細', '税率', '税抜', '消費税', '税込'];
  const rows: string[][] = [];
  const warnings: string[] = [];
  const notes: string[] = [];
  const items: { rate: bigint; amount: bigint; result: Amounts }[] = [];

  input.split(/\r?\n/).forEach((line, i) => {
    if (line.trim() === '') return;
    const parsed = parseLine(line, defaultRate);
    if (!parsed.ok) {
      warnings.push(`${i + 1} 行目: ${parsed.message}`);
      rows.push([line.trim(), '（読めません）']);
      return;
    }
    const result = compute(parsed.amount, parsed.rate, direction, rounding);
    items.push({ rate: parsed.rate, amount: parsed.amount, result });
    rows.push([line.trim(), `${parsed.rate}%`, yen(result.excluded), yen(result.tax), yen(result.included)]);
  });
  if (rows.length === 0) return { ok: true, output: '', warnings, notes };
  const tables: TextTable[] = [{ title: '明細', columns, rows }];

  notes.push(`端数は${ROUNDING_LABEL[rounding]}にしています。`);
  if (items.some((item) => item.amount < 0n)) notes.push('マイナスの金額（値引きや返品）は、絶対値で丸めています。');

  if (items.length >= 2) {
    // 明細ごとに丸めた税額の合計と、税率ごとに金額を合計してから 1 回だけ丸めた税額（インボイス制度の計算）を並べる。
    const rates = [...new Set(items.map((item) => item.rate))].sort((a, b) => Number(b - a));
    const perLine: string[][] = [];
    const perRate: string[][] = [];
    const differences: string[] = [];
    for (const rate of rates) {
      const group = items.filter((item) => item.rate === rate);
      const lineTotal: Amounts = {
        excluded: sum(group.map((g) => g.result.excluded)),
        tax: sum(group.map((g) => g.result.tax)),
        included: sum(group.map((g) => g.result.included)),
      };
      const rateTotal = compute(sum(group.map((g) => g.amount)), rate, direction, rounding);
      perLine.push(['明細ごとに丸めた合計', `${rate}%`, yen(lineTotal.excluded), yen(lineTotal.tax), yen(lineTotal.included)]);
      perRate.push(['税率ごとにまとめて丸めた合計', `${rate}%`, yen(rateTotal.excluded), yen(rateTotal.tax), yen(rateTotal.included)]);
      const diff = lineTotal.tax - rateTotal.tax;
      if (diff !== 0n) differences.push(`${rate}% の分で ${yen(diff < 0n ? -diff : diff)} 円${diff > 0n ? '多く' : '少なく'}`);
    }
    // 合計の表は明細の表と同じ列なので、コピーする文字には見出しの行を繰り返さない。
    tables.push({ title: '合計', columns, rows: [...perLine, ...perRate], columnsInOutput: false });
    notes.push(
      differences.length === 0
        ? '明細ごとに丸めても、税率ごとにまとめて丸めても、消費税の合計は同じです。'
        : `明細ごとに丸めると、税率ごとにまとめて丸めた場合より、消費税が ${differences.join('、')}なります。インボイス制度では、税率ごとにまとめて 1 回だけ丸めます。`,
    );
  }
  return tableResult(tables, { warnings, notes });
}

export const tool: TextTool = {
  slug: 'tax-rounding',
  name: '消費税と端数処理',
  summary:
    '税抜と税込の金額から消費税を計算します。8% と 10%、切り捨て・切り上げ・四捨五入を選べます。明細ごとに丸めた合計と、税率ごとにまとめて丸めた合計の差も出します。',
  category: 'datetime',
  input: { label: '金額（1 行に 1 明細）', placeholder: '1,000\nお弁当 540 8%\n¥1,980' },
  options: [
    {
      kind: 'select',
      id: 'direction',
      label: '入れる金額',
      choices: [
        { value: 'add', label: '税抜の金額（税込を出す）' },
        { value: 'extract', label: '税込の金額（税抜を出す）' },
      ],
      default: 'add',
    },
    {
      kind: 'select',
      id: 'rate',
      label: '税率',
      choices: [
        { value: '10', label: '10%' },
        { value: '8', label: '8%（軽減税率）' },
      ],
      default: '10',
      note: '行に「8%」や「※」と書いた明細は、その税率で計算します。',
    },
    {
      kind: 'select',
      id: 'rounding',
      label: '端数の処理',
      choices: [
        { value: 'floor', label: '切り捨て' },
        { value: 'ceil', label: '切り上げ' },
        { value: 'round', label: '四捨五入' },
      ],
      default: 'floor',
    },
  ],
  output: { label: '計算した結果（タブ区切り）', fileName: 'tax.tsv' },
  run,
  entries: [
    {
      slug: 'excluded-from-included',
      title: '税込から税抜と消費税を出す',
      summary: '税込の金額から、10% の消費税を割り戻して税抜の金額を出します。端数は切り捨てです。',
      preset: { direction: 'extract', rate: '10' },
    },
    {
      slug: 'included-from-excluded',
      title: '税抜から税込の金額を出す',
      summary: '税抜の金額に 10% の消費税を足します。明細が複数あれば、明細ごとに丸めた合計と、まとめて丸めた合計の差も出します。',
      preset: { direction: 'add', rate: '10' },
    },
    {
      slug: 'reduced-rate',
      title: '軽減税率 8% の消費税を計算',
      summary: '食料品などの 8% の消費税を計算します。10% の明細が混じるときは、行に「10%」と書きます。',
      preset: { rate: '8' },
    },
  ],
};
