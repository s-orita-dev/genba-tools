import { optString, type OptionValues, type TextResult, type TextTool } from '../types';

type Form = 'NFC' | 'NFD' | 'NFKC' | 'NFKD';
const FORMS: readonly Form[] = ['NFC', 'NFD', 'NFKC', 'NFKD'];
const isForm = (value: string): value is Form => (FORMS as readonly string[]).includes(value);

const codePoints = (text: string) =>
  Array.from(text, (c) => `U+${(c.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, '0')}`).join(' ');

const MAX_EXAMPLES = 5;
const segmenter = new Intl.Segmenter('ja', { granularity: 'grapheme' });

function run(input: string, options: OptionValues): TextResult {
  const form = optString(options, 'form');
  if (!isForm(form)) return { ok: false, message: '正規化の形が選ばれていません。形を選んでください。' };

  const output = input.normalize(form);
  if (output === input) {
    return { ok: true, output, notes: [`変わった文字はありません。すでに ${form} の形です。`] };
  }

  // 見た目の 1 文字（書記素）ごとに比べて、変わった数を数える。変わった字の例も、種類ごとに 1 つずつ出す。
  let changed = 0;
  const examples = new Map<string, string>();
  for (const { segment } of segmenter.segment(input)) {
    // ASCII だけの字は、どの形でも変わらない。大半の字はここで済む。
    if (segment.length === 1 && segment.charCodeAt(0) < 0x80) continue;
    const normalized = segment.normalize(form);
    if (normalized === segment) continue;
    changed++;
    if (examples.size < MAX_EXAMPLES && !examples.has(segment)) {
      examples.set(segment, `${segment}（${codePoints(segment)}）→ ${normalized}（${codePoints(normalized)}）`);
    }
  }
  const notes = [
    `${changed} 文字が変わりました。文字数（コードポイント）は ${Array.from(input).length} から ${Array.from(output).length} になりました。`,
    `例: ${[...examples.values()].join('、')}`,
  ];
  if (form === 'NFKC' || form === 'NFKD') {
    notes.push('NFKC・NFKD は、①を 1 に、㈱を (株) に、全角英数を半角にするなど、見た目の違う文字にも変えます。元に戻せないので、検索や比べるための用途に使ってください。');
  }
  return { ok: true, output, notes };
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
