import { optBoolean, optString, tableResult, type OptionValues, type TextResult, type TextTool } from '../types';
import { sjisOf } from '../../lib/sjis/sjis';
import { codePointLabel, splitLines } from '../../lib/text/text';

type Kind = 'nec' | 'ibm' | 'wave' | 'missing' | 'hankaku';

const KIND_LABEL: Readonly<Record<Kind, string>> = {
  nec: 'NEC 特殊文字',
  ibm: 'IBM 拡張文字',
  wave: '環境で取り違えやすい文字',
  missing: 'Shift_JIS で表せない文字',
  hankaku: '半角カタカナ',
};

// Windows（CP932）と JIS・Mac で、同じバイトが別の Unicode の文字になる組。[Windows 側, JIS 側]
const SWAPPED_PAIRS: readonly (readonly [string, string])[] = [
  ['～', '〜'], // 全角チルダと波ダッシュ
  ['－', '−'], // 全角ハイフンマイナスとマイナス記号
  ['∥', '‖'], // 平行記号と双柱
  ['―', '—'], // 水平線と全角ダッシュ
  ['￠', '¢'],
  ['￡', '£'],
  ['￢', '¬'],
];

// 置き換えの候補。ここに無い文字は、NFKC でそろえた形が Shift_JIS で表せるなら、それを候補にする。
const REPLACEMENTS: Readonly<Record<string, string>> = {
  '㈱': '(株)', '㈲': '(有)', '㈹': '(代)', '№': 'No.', '℡': 'TEL', '㏍': 'K.K.',
  '㍻': '平成', '㍼': '昭和', '㍽': '大正', '㍾': '明治', '㋿': '令和',
  '㍉': 'ミリ', '㌔': 'キロ', '㌢': 'センチ', '㍍': 'メートル', '㌘': 'グラム', '㌧': 'トン', '㌃': 'アール',
  '㌶': 'ヘクタール', '㍑': 'リットル', '㍗': 'ワット', '㌍': 'カロリー', '㌦': 'ドル', '㌣': 'セント',
  '㌫': 'パーセント', '㍊': 'ミリバール', '㌻': 'ページ',
  '㊤': '(上)', '㊥': '(中)', '㊦': '(下)', '㊧': '(左)', '㊨': '(右)',
  // IBM 拡張の漢字は、よく使う異体字だけ候補を持つ。ほかは人が決める。
  '髙': '高', '﨑': '崎', '德': '徳', '𠮷': '吉',
  '￤': '|', '＇': "'", '＂': '"',
  // 半角の円記号 ¥（U+00A5）は CP932 に無い。Windows で円記号として見えるのは全角の ￥。
  '¥': '￥',
};

function candidateFor(char: string): string {
  if (char === '\u3099') return '゛';
  if (char === '\u309A') return '゜';
  const listed = REPLACEMENTS[char];
  if (listed) return listed;
  const nfkc = char.normalize('NFKC');
  if (nfkc === char) return '';
  // 丸数字の「①」は NFKC で「1」になる。括弧を付けて、番号だったことが分かるようにする。
  const circled = /^\d+$/.test(nfkc) && /[①-⑳㉑-㉟㊱-㊿]/u.test(char);
  const candidate = circled ? `(${nfkc})` : nfkc;
  return Array.from(candidate).every((c) => sjisOf(c).status === 'ok' && !isPlatformByte(sjisOf(c).bytes)) ? candidate : '';
}

/** CP932 の NEC 特殊文字（0x87 区）、NEC 選定 IBM 拡張（0xED・0xEE）、IBM 拡張（0xFA〜0xFC）のどれか。 */
function isPlatformByte(bytes: readonly number[]): boolean {
  const lead = bytes[0] ?? 0;
  return bytes.length === 2 && (lead === 0x87 || lead === 0xed || lead === 0xee || (lead >= 0xfa && lead <= 0xfc));
}

type Side = 'windows' | 'jis';

interface Finder {
  kinds: ReadonlySet<Kind>;
  /** 取り違えやすい文字の、使わない側の文字と、そろえ先。 */
  swapped: ReadonlyMap<string, string>;
  /** そろえる側の文字。正しい字なので、Shift_JIS での扱いにかかわらず指摘しない。 */
  accepted: ReadonlySet<string>;
}

function classify(char: string, finder: Finder): { kind: Kind; candidate: string } | null {
  const code = char.codePointAt(0) ?? 0;
  // JIS 側の「〜」「—」は CP932 では表せないか別の字になるが、JIS にそろえるなら正しい字なので先に除く。
  if (code < 0x80 || finder.accepted.has(char)) return null;
  const to = finder.swapped.get(char);
  if (to !== undefined) return finder.kinds.has('wave') ? { kind: 'wave', candidate: to } : null;
  if (code >= 0xff61 && code <= 0xff9f) {
    // 半角の濁点は NFKC だと結合用の濁点になる。一覧では見える「゛」を候補にし、置き換えでは前の字とまとめる。
    const candidate = char === 'ﾞ' ? '゛' : char === 'ﾟ' ? '゜' : char.normalize('NFKC');
    return finder.kinds.has('hankaku') ? { kind: 'hankaku', candidate } : null;
  }
  const sjis = sjisOf(char);
  let kind: Kind | null = null;
  if (sjis.status === 'missing') kind = 'missing';
  else if (isPlatformByte(sjis.bytes)) kind = sjis.bytes[0] === 0x87 ? 'nec' : 'ibm';
  // 表せても別の文字になるもの（取り違えの組に無いもの）は、Shift_JIS で表せない文字と同じに扱う。
  else if (sjis.status === 'altered') kind = 'missing';
  if (kind === null || !finder.kinds.has(kind)) return null;
  return { kind, candidate: candidateFor(char) };
}

const MAX_ROWS = 10000;
// 前の字とまとめられる濁点と半濁点。半角のものと、Shift_JIS に無い結合用のもの（Mac のファイル名に多い）。
const MARKS: Readonly<Record<string, string>> = { 'ﾞ': '\u3099', 'ﾟ': '\u309A', '\u3099': '\u3099', '\u309A': '\u309A' };

function run(input: string, options: OptionValues): TextResult {
  const kinds = new Set<Kind>((['nec', 'ibm', 'wave', 'missing', 'hankaku'] as const).filter((kind) => optBoolean(options, kind)));
  if (kinds.size === 0) {
    return { ok: false, message: '探す文字の種類が選ばれていません。1 つ以上選んでください。' };
  }
  const side = optString(options, 'side') as Side;
  // そろえる側と反対の文字を見つけて、そろえる側の文字を候補にする。
  const swapped = new Map(SWAPPED_PAIRS.map(([win, jis]) => (side === 'jis' ? [win, jis] : [jis, win])));
  const accepted = new Set(swapped.values());
  const finder: Finder = { kinds, swapped, accepted };
  const replace = optString(options, 'output') === 'replace';

  const rows: string[][] = [];
  const replaced: string[] = [];
  const counts = new Map<Kind, number>();
  let found = 0;
  let unresolved = 0;

  splitLines(input).forEach((line, index) => {
    let column = 0;
    const out: string[] = [];
    for (const char of line) {
      column++;
      const hit = classify(char, finder);
      if (!hit) {
        if (replace) out.push(char);
        continue;
      }
      found++;
      counts.set(hit.kind, (counts.get(hit.kind) ?? 0) + 1);
      if (hit.candidate === '') unresolved++;
      if (replace) {
        // 「ｶﾞ」は「カ」と「゛」ではなく、1 文字の「ガ」にする。
        const mark = MARKS[char];
        const composed = mark ? `${out.at(-1) ?? ''}${mark}`.normalize('NFC') : '';
        if (composed.length === 1) out[out.length - 1] = composed;
        else out.push(hit.candidate || char);
      } else if (rows.length < MAX_ROWS) {
        rows.push([String(index + 1), String(column), char, codePointLabel(char), KIND_LABEL[hit.kind], hit.candidate]);
      }
    }
    if (replace) replaced.push(out.join(''));
  });

  if (found === 0) {
    return { ok: true, output: replace ? replaced.join('\n') : '見つかりませんでした。', notes: ['選んだ種類の文字は見つかりませんでした。'] };
  }
  const breakdown = [...counts].map(([kind, n]) => `${KIND_LABEL[kind]} ${n}`).join('、');
  const columnNote = replace ? '' : '列は、行の先頭からの文字数です。';
  const notes = [`${found} か所見つかりました（${breakdown}）。${columnNote}`];
  const warnings: string[] = [];
  if (!replace && found > MAX_ROWS) warnings.push(`先頭の ${MAX_ROWS} か所だけを表にしています。`);
  if (unresolved > 0) {
    warnings.push(
      replace
        ? `置き換えの候補が無い ${unresolved} か所は、元の文字のまま残しました。`
        : `置き換えの候補が無いものが ${unresolved} か所あります。別の書き方に直してください。`,
    );
  }
  if (replace) return { ok: true, output: replaced.join('\n'), warnings, notes };
  return tableResult([{ columns: ['行', '列', '文字', 'コードポイント', '種類', '置き換えの候補'], rows }], { warnings, notes });
}

export const tool: TextTool = {
  slug: 'platform-dependent-chars',
  name: '機種依存文字の検出',
  summary: '丸数字、ローマ数字、㈱、髙・﨑 のような機種依存文字と、Shift_JIS で表せない文字を探し、置き換えの候補を出します。',
  category: 'text',
  input: { label: '確かめる文章', placeholder: 'ここに貼り付けてください' },
  options: [
    {
      kind: 'select',
      id: 'output',
      label: '出すもの',
      choices: [
        { value: 'list', label: '見つけた場所の一覧' },
        { value: 'replace', label: '候補に置き換えた文章' },
      ],
      default: 'list',
    },
    {
      kind: 'select',
      id: 'side',
      label: '波ダッシュなどをそろえる側',
      choices: [
        { value: 'windows', label: 'Windows（全角チルダ ～ など）' },
        { value: 'jis', label: 'JIS・Mac（波ダッシュ 〜 など）' },
      ],
      default: 'windows',
      note: 'そろえる側と反対の文字を、取り違えやすい文字として知らせます。',
    },
    { kind: 'checkbox', id: 'nec', label: 'NEC 特殊文字（①、Ⅰ、㈱、㍻ など）', default: true },
    { kind: 'checkbox', id: 'ibm', label: 'IBM 拡張文字（髙、﨑、ⅰ など）', default: true },
    { kind: 'checkbox', id: 'wave', label: '環境で取り違えやすい文字（〜 と ～ など）', default: true },
    { kind: 'checkbox', id: 'missing', label: 'Shift_JIS で表せない文字（絵文字、鷗 など）', default: true },
    { kind: 'checkbox', id: 'hankaku', label: '半角カタカナ', default: false },
  ],
  output: { label: '見つけた文字', fileName: 'platform-dependent-chars.tsv' },
  run,
  entries: [
    {
      slug: 'find-circled-numbers',
      title: '丸数字やローマ数字などの機種依存文字を探す',
      summary: '①、Ⅰ、㈱、髙 のような、環境によって表示や変換が変わる文字の場所と、置き換えの候補を出します。',
      preset: { output: 'list', nec: true, ibm: true, wave: false, missing: false, hankaku: false },
    },
    {
      slug: 'find-non-sjis',
      title: 'Shift_JIS で表せない文字を探す',
      summary: '絵文字や「鷗」のように、Shift_JIS のファイルにすると「?」になる文字の場所を出します。',
      preset: { output: 'list', nec: false, ibm: false, wave: false, missing: true, hankaku: false },
    },
    {
      slug: 'find-wave-dash',
      title: '波ダッシュ（〜）と全角チルダ（～）の取り違えを探す',
      summary: 'Mac や JIS の環境で入った「〜」を探し、Windows の「～」を候補に出します。マイナス記号やダッシュも対象です。',
      preset: { output: 'list', side: 'windows', nec: false, ibm: false, wave: true, missing: false, hankaku: false },
    },
    {
      slug: 'replace-platform-chars',
      title: '機種依存文字を置き換える（① を (1) に）',
      summary: '①を(1)、㈱を(株)、髙を高のように、どの環境でも同じに見える文字へ置き換えた文章を出します。',
      preset: { output: 'replace', nec: true, ibm: true, wave: true, missing: true, hankaku: false },
    },
  ],
};
