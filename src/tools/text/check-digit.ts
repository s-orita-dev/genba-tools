import { optString, tableResult, type OptionValues, type TextResult, type TextTool } from '../types';

// 検査数字（チェックディジット）の方式。方式ごとの違いは、この表の 1 行にまとめる。

interface Method {
  label: string;
  /** 検査数字を含めた桁数。null は桁数を問わない（2 桁以上）。 */
  lengths: readonly number[] | null;
  /** 検査数字の位置。法人番号だけが先頭にある。 */
  position: 'first' | 'last';
  /** 検査数字を除いた数字の並びから、検査数字を出す。 */
  compute(base: readonly number[]): number;
  /** 番号の前に付くことのある印。読み飛ばして、そのことを知らせる。 */
  prefix?: { pattern: RegExp; label: string };
}

/** 右から 1 桁目、2 桁目…の順に、数字と、その位置（1 から）を渡す。 */
function sumFromRight(base: readonly number[], weight: (position: number) => number): number {
  return base.reduceRight((total, digit, i) => total + digit * weight(base.length - i), 0);
}

const METHODS = {
  // 国税庁「法人番号の指定を受けた者の…」の計算式。基礎番号 12 桁の右から奇数桁に 1、偶数桁に 2 を掛けて足し、9 で割った余りを 9 から引く。
  corporate: {
    label: '法人番号（13 桁）',
    lengths: [13],
    position: 'first',
    // インボイスの登録番号は「T + 法人番号」。全角の Ｔ と小文字は NFKC でそろえた後の t も読む。
    prefix: { pattern: /^t/i, label: '先頭の T（インボイスの登録番号の印）' },
    compute: (base) => 9 - (sumFromRight(base, (n) => (n % 2 === 1 ? 1 : 2)) % 9),
  },
  // 総務省令の計算式。右から n 桁目に、n が 1〜6 なら n + 1、7〜11 なら n − 5 を掛けて足し、11 で割った余りが 0 か 1 なら 0、それ以外は 11 から引く。
  mynumber: {
    label: 'マイナンバー（個人番号、12 桁）',
    lengths: [12],
    position: 'last',
    compute: (base) => {
      const r = sumFromRight(base, (n) => (n <= 6 ? n + 1 : n - 5)) % 11;
      return r <= 1 ? 0 : 11 - r;
    },
  },
  // モジュラス 10 ウェイト 3・1。右から奇数桁に 3、偶数桁に 1 を掛ける。JAN（8・13 桁）、UPC（12 桁）、ITF（14 桁）。
  jan: {
    label: 'JAN・EAN・UPC・ITF（モジュラス 10 ウェイト 3・1）',
    lengths: [8, 12, 13, 14],
    position: 'last',
    compute: (base) => (10 - (sumFromRight(base, (n) => (n % 2 === 1 ? 3 : 1)) % 10)) % 10,
  },
  // Luhn（モジュラス 10 ウェイト 2・1）。右から奇数桁を 2 倍し、10 以上なら各桁を足す。クレジットカードの番号など。
  luhn: {
    label: 'Luhn（クレジットカード番号など）',
    lengths: null,
    position: 'last',
    compute: (base) => {
      const total = base.reduceRight((sum, digit, i) => {
        const doubled = (base.length - i) % 2 === 1 ? digit * 2 : digit;
        return sum + (doubled > 9 ? doubled - 9 : doubled);
      }, 0);
      return (10 - (total % 10)) % 10;
    },
  },
} satisfies Record<string, Method>;

type MethodId = keyof typeof METHODS;

const lengthText = (lengths: readonly number[]) => lengths.map(String).join('・');

type Row = { ok: true; cells: string[]; valid?: boolean } | { ok: false; message: string };

function check(digits: number[], method: Method): Row {
  const lengths = method.lengths;
  if (lengths ? !lengths.includes(digits.length) : digits.length < 2) {
    return { ok: false, message: `${digits.length} 桁です。${method.label}は ${lengths ? lengthText(lengths) : '2 以上の'} 桁です。` };
  }
  const [given, base] = method.position === 'first' ? [digits[0], digits.slice(1)] : [digits[digits.length - 1], digits.slice(0, -1)];
  const expected = method.compute(base);
  const valid = given === expected;
  return { ok: true, cells: [valid ? '正しい' : '誤り', String(expected)], valid };
}

function append(digits: number[], method: Method): Row {
  const lengths = method.lengths?.map((n) => n - 1);
  if (lengths ? !lengths.includes(digits.length) : digits.length < 1) {
    return { ok: false, message: `${digits.length} 桁です。検査数字を付ける前の${method.label.replace(/（.*$/, '')}は ${lengths ? lengthText(lengths) : '1 以上の'} 桁です。` };
  }
  const digit = method.compute(digits);
  const full = method.position === 'first' ? [digit, ...digits] : [...digits, digit];
  return { ok: true, cells: [String(digit), full.join('')] };
}

function run(input: string, options: OptionValues): TextResult {
  const method: Method = METHODS[optString(options, 'method') as MethodId];
  const mode = optString(options, 'mode');
  const header = mode === 'append' ? ['元の番号', '検査数字', '検査数字を付けた番号'] : ['番号', '結果', '正しい検査数字'];
  const rows: string[][] = [];
  const warnings: string[] = [];
  const notes: string[] = [];
  let invalid = 0;
  let checked = 0;

  input.split(/\r?\n/).forEach((line, i) => {
    const text = line.normalize('NFKC').trim();
    if (text === '') return;
    // 番号の途中のハイフンの類と空白は読み飛ばす。NFKC では ‐（U+2010）や ー などが残るので、文字を並べて指定する。
    let compact = text.replace(/[\s\-‐‑‒–—―−－ｰー]/g, '');
    if (method.prefix && method.prefix.pattern.test(compact)) {
      compact = compact.replace(method.prefix.pattern, '');
      notes.push(`${i + 1} 行目: ${method.prefix.label}を読み飛ばしました。`);
    }
    const row: Row = /^\d+$/.test(compact)
      ? (mode === 'append' ? append : check)(Array.from(compact, Number), method)
      : { ok: false, message: `「${text}」に数字でない文字があります。数字だけで入れてください（ハイフンと空白は読み飛ばします）。` };
    if (!row.ok) {
      warnings.push(`${i + 1} 行目: ${row.message}`);
      rows.push([text, '（確かめられません）']);
      return;
    }
    if (row.valid !== undefined) {
      checked++;
      if (!row.valid) invalid++;
    }
    rows.push([text, ...row.cells]);
  });

  if (rows.length === 0) return { ok: true, output: '', warnings, notes };
  // 合わない番号は、長い一覧の中で見落とさないよう注意として出す。
  if (mode !== 'append' && checked > 0 && invalid > 0) warnings.unshift(`${checked} 件のうち ${invalid} 件は、検査数字が合いません。`);
  if (mode !== 'append' && checked > 0 && invalid === 0) notes.unshift(`${checked} 件すべて、検査数字が正しい番号です。`);
  if (mode === 'append') notes.push('検査数字が合っていても、その番号が実在するとは限りません。また、実在する番号と重なることもあります。');
  return tableResult([{ columns: header, rows }], { warnings, notes });
}

export const tool: TextTool = {
  slug: 'check-digit',
  name: '法人番号・マイナンバーの検査数字',
  summary:
    '法人番号、マイナンバー、JAN コード、クレジットカード番号（Luhn）の検査数字が正しいかを確かめ、検査数字を計算して付けます。1 行に 1 つずつ、まとめて処理できます。',
  category: 'design',
  input: { label: '番号（1 行に 1 つ）', placeholder: '7000012050002\n4006381333931' },
  options: [
    {
      kind: 'select',
      id: 'method',
      label: '番号の種類',
      choices: Object.entries(METHODS).map(([value, method]) => ({ value, label: method.label })),
      default: 'corporate',
    },
    {
      kind: 'select',
      id: 'mode',
      label: 'すること',
      choices: [
        { value: 'verify', label: '検査数字が正しいか確かめる' },
        { value: 'append', label: '検査数字を計算して付ける' },
      ],
      default: 'verify',
    },
  ],
  output: { label: '確かめた結果（タブ区切り）', fileName: 'check-digit.tsv' },
  run,
  entries: [
    {
      slug: 'corporate-number',
      title: '法人番号が正しいか確かめる',
      summary: '13 桁の法人番号の、先頭の検査数字が合っているかを確かめます。取引先の一覧をまとめて確かめられます。',
      preset: { method: 'corporate', mode: 'verify' },
    },
    {
      slug: 'make-corporate-number',
      title: 'テスト用の法人番号を作る',
      summary: '12 桁の数字に検査数字を計算して付け、形の正しい 13 桁の法人番号にします。入力チェックのテストデータに使います。',
      preset: { method: 'corporate', mode: 'append' },
    },
    {
      slug: 'my-number',
      title: 'マイナンバーの検査数字を確かめる',
      summary: '12 桁の個人番号の、最後の検査数字が合っているかを確かめます。番号はこの端末の外に送りません。',
      preset: { method: 'mynumber', mode: 'verify' },
    },
    {
      slug: 'jan-code',
      title: 'JAN コードのチェックデジットを計算',
      summary: '12 桁（JAN-13）か 7 桁（JAN-8）の数字に、モジュラス 10 ウェイト 3・1 のチェックデジットを付けます。',
      preset: { method: 'jan', mode: 'append' },
    },
  ],
};
