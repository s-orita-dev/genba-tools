import { optBoolean, optString, type OptionValues, type TextResult, type TextTool } from '../types';

type Form = 'NFC' | 'NFD' | 'NFKC' | 'NFKD';
const FORMS: readonly Form[] = ['NFC', 'NFD', 'NFKC', 'NFKD'];
const isForm = (value: string): value is Form => (FORMS as readonly string[]).includes(value);

const codePoints = (text: string) =>
  Array.from(text, (c) => `U+${(c.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, '0')}`).join(' ');

const MAX_EXAMPLES = 5;
const MAX_LISTED = 20;
const segmenter = new Intl.Segmenter('ja', { granularity: 'grapheme' });

// CJK 互換漢字。神（U+FA19）や塚（U+FA10）のような人名・地名の異体字で、NFC と NFD でも
// 別の字（神 U+795E、塚 U+585A）に変わる。氏名や地名が黙って変わらないよう、既定では除いて正規化する。
const COMPAT_IDEOGRAPH = /[\uF900-\uFAFF\u{2F800}-\u{2FA1F}]/u;
const COMPAT_IDEOGRAPH_SPLIT = /([\uF900-\uFAFF\u{2F800}-\u{2FA1F}])/u;

/** keepCompat のときは、互換漢字をそのまま残し、その前後だけを正規化する。 */
function normalizeText(text: string, form: Form, keepCompat: boolean): string {
  if (!keepCompat || !COMPAT_IDEOGRAPH.test(text)) return text.normalize(form);
  // split の区切りを括弧で残すので、奇数番目が互換漢字になる。
  return text
    .split(COMPAT_IDEOGRAPH_SPLIT)
    .map((part, i) => (i % 2 === 1 ? part : part.normalize(form)))
    .join('');
}

/** 文章の中の互換漢字のうち、正規化すると別の字になるもの（重複なし）。 */
function changingCompatChars(text: string, form: Form): string[] {
  if (!COMPAT_IDEOGRAPH.test(text)) return [];
  return [...new Set(text)].filter((char) => COMPAT_IDEOGRAPH.test(char) && char.normalize(form) !== char);
}

const change = (from: string, to: string) => `${from}（${codePoints(from)}）→ ${to}（${codePoints(to)}）`;

function listed(items: readonly string[]): string {
  const shown = items.slice(0, MAX_LISTED).join('、');
  return items.length > MAX_LISTED ? `${shown} ほか ${items.length - MAX_LISTED} 種類` : shown;
}

function run(input: string, options: OptionValues): TextResult {
  const form = optString(options, 'form');
  if (!isForm(form)) return { ok: false, message: '正規化の形が選ばれていません。形を選んでください。' };
  const keepCompat = optBoolean(options, 'keepCompat');

  const output = normalizeText(input, form, keepCompat);
  const compat = changingCompatChars(input, form);
  // 互換漢字を残したことは説明、別の字に変わったことは注意として出す。人名・地名の字が変わると困るため。
  const compatNotes = compat.length > 0 && keepCompat ? [`互換漢字（人名・地名の異体字）は変えずに残しました: ${listed(compat)}`] : [];
  const warnings =
    compat.length > 0 && !keepCompat
      ? [`互換漢字（人名・地名の異体字）が別の字に変わりました: ${listed(compat.map((c) => change(c, c.normalize(form))))}`]
      : [];

  if (output === input) {
    return { ok: true, output, warnings, notes: [`変わった文字はありません。すでに ${form} の形です。`, ...compatNotes] };
  }

  // 見た目の 1 文字（書記素）ごとに比べて、変わった数を数える。変わった字の例も、種類ごとに 1 つずつ出す。
  let changed = 0;
  const examples = new Map<string, string>();
  for (const { segment } of segmenter.segment(input)) {
    // ASCII だけの字は、どの形でも変わらない。大半の字はここで済む。
    if (segment.length === 1 && segment.charCodeAt(0) < 0x80) continue;
    const normalized = normalizeText(segment, form, keepCompat);
    if (normalized === segment) continue;
    changed++;
    if (examples.size < MAX_EXAMPLES && !examples.has(segment)) examples.set(segment, change(segment, normalized));
  }
  const notes = [
    `${changed} 文字が変わりました。文字数（コードポイント）は ${Array.from(input).length} から ${Array.from(output).length} になりました。`,
    `例: ${[...examples.values()].join('、')}`,
    ...compatNotes,
  ];
  if (form === 'NFKC' || form === 'NFKD') {
    warnings.push('NFKC・NFKD は、①を 1 に、㈱を (株) に、全角英数を半角にするなど、見た目の違う文字にも変えます。元に戻せないので、検索や比べるための用途に使ってください。');
  }
  return { ok: true, output, warnings, notes };
}

export const tool: TextTool = {
  slug: 'unicode-normalize',
  name: 'Unicode の正規化',
  summary: '文章を NFC・NFD・NFKC・NFKD のどれかの形にそろえます。Mac で濁点が分かれたファイル名を直すときなどに使います。',
  category: 'text',
  input: { label: 'そろえる文章', placeholder: 'ここに貼り付けてください' },
  options: [
    {
      kind: 'select',
      id: 'form',
      label: '正規化の形',
      choices: [
        { value: 'NFC', label: 'NFC（濁点をまとめる。Windows の普通の形）' },
        { value: 'NFD', label: 'NFD（濁点を分ける。Mac のファイル名の形）' },
        { value: 'NFKC', label: 'NFKC（互換文字もそろえ、濁点をまとめる）' },
        { value: 'NFKD', label: 'NFKD（互換文字もそろえ、濁点を分ける）' },
      ],
      default: 'NFC',
    },
    { kind: 'checkbox', id: 'keepCompat', label: '互換漢字（人名・地名の異体字）は変えない', default: true },
  ],
  output: { label: 'そろえた結果', fileName: 'normalized.txt' },
  run,
  entries: [
    {
      slug: 'mac-filename-dakuten',
      title: 'Mac のファイル名の濁点が分かれるのを直す（NFD を NFC に）',
      summary: 'Mac から来たファイル名で「か゛」のように分かれた濁点を、1 文字の「が」にまとめます。見た目が同じでも検索で見つからない問題が直ります。',
      preset: { form: 'NFC' },
    },
    {
      slug: 'nfkc',
      title: '全角英数字や丸数字を NFKC でそろえる',
      summary: '全角英数を半角に、半角カタカナを全角に、①を 1 にそろえます。検索や重複の確かめの前に使います。',
      preset: { form: 'NFKC' },
    },
  ],
};
