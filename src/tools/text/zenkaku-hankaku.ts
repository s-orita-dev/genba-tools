import { optBoolean, optString, type OptionValues, type TextResult, type TextTool } from '../types';

// 半角カタカナと全角カタカナの対応。濁点・半濁点の付く字は、半角では 2 文字になる。
const HANKAKU_KANA =
  'ｦｧｨｩｪｫｬｭｮｯｰｱｲｳｴｵｶｷｸｹｺｻｼｽｾｿﾀﾁﾂﾃﾄﾅﾆﾇﾈﾉﾊﾋﾌﾍﾎﾏﾐﾑﾒﾓﾔﾕﾖﾗﾘﾙﾚﾛﾜﾝ｡｢｣､･ﾞﾟ';
const ZENKAKU_KANA =
  'ヲァィゥェォャュョッーアイウエオカキクケコサシスセソタチツテトナニヌネノハヒフヘホマミムメモヤユヨラリルレロワン。「」、・゛゜';
const DAKUTEN: Readonly<Record<string, string>> = {
  カ: 'ガ', キ: 'ギ', ク: 'グ', ケ: 'ゲ', コ: 'ゴ', サ: 'ザ', シ: 'ジ', ス: 'ズ', セ: 'ゼ', ソ: 'ゾ',
  タ: 'ダ', チ: 'ヂ', ツ: 'ヅ', テ: 'デ', ト: 'ド', ハ: 'バ', ヒ: 'ビ', フ: 'ブ', ヘ: 'ベ', ホ: 'ボ',
  ウ: 'ヴ', ワ: 'ヷ', ヲ: 'ヺ',
};
const HANDAKUTEN: Readonly<Record<string, string>> = { ハ: 'パ', ヒ: 'ピ', フ: 'プ', ヘ: 'ペ', ホ: 'ポ' };

const toZenkakuKana = new Map(Array.from(HANKAKU_KANA, (ch, i) => [ch, ZENKAKU_KANA[i] ?? ch]));
const toHankakuKana = new Map<string, string>([
  ...Array.from(ZENKAKU_KANA, (ch, i): [string, string] => [ch, HANKAKU_KANA[i] ?? ch]),
  ...Object.entries(DAKUTEN).map(([base, voiced]): [string, string] => [voiced, `${toHankakuOf(base)}ﾞ`]),
  ...Object.entries(HANDAKUTEN).map(([base, voiced]): [string, string] => [voiced, `${toHankakuOf(base)}ﾟ`]),
]);

function toHankakuOf(zenkaku: string): string {
  return HANKAKU_KANA[ZENKAKU_KANA.indexOf(zenkaku)] ?? zenkaku;
}

// 英数字と記号は、全角（U+FF01〜FF5E）と半角（U+0021〜007E）がコードポイントの差で対応する。
const OFFSET = 0xfee0;
const isDigit = (code: number) => code >= 0x30 && code <= 0x39;
const isAlpha = (code: number) => (code >= 0x41 && code <= 0x5a) || (code >= 0x61 && code <= 0x7a);

type Target = 'alnum' | 'symbol' | 'space' | 'kana';

function asciiTarget(code: number): Target | null {
  if (code === 0x20) return 'space';
  if (code < 0x21 || code > 0x7e) return null;
  return isDigit(code) || isAlpha(code) ? 'alnum' : 'symbol';
}

// 全角カタカナの範囲（ァ〜ヿ）。この中で半角カタカナに無い字（ヰ、ヱ、ヵ、ヶ、ヮ など）は変換できない。
const isZenkakuKatakana = (code: number) => code >= 0x30a1 && code <= 0x30ff;

function toHankaku(text: string, targets: ReadonlySet<Target>): { output: string; kept: Set<string> } {
  let out = '';
  // 半角にできずに残したカタカナ。見落とすと、半角だけのはずの項目に全角が混ざる。
  const kept = new Set<string>();
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;
    if (ch === '　') {
      out += targets.has('space') ? ' ' : ch;
    } else if (code >= 0xff01 && code <= 0xff5e) {
      const target = asciiTarget(code - OFFSET);
      out += target && targets.has(target) ? String.fromCodePoint(code - OFFSET) : ch;
    } else {
      const kana = targets.has('kana') ? toHankakuKana.get(ch) : undefined;
      if (targets.has('kana') && !kana && isZenkakuKatakana(code)) kept.add(ch);
      out += kana ?? ch;
    }
  }
  return { output: out, kept };
}

function toZenkaku(text: string, targets: ReadonlySet<Target>): string {
  let out = '';
  const chars = Array.from(text);
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i] ?? '';
    const code = ch.codePointAt(0) ?? 0;
    const target = asciiTarget(code);
    if (target) {
      const converted = target === 'space' ? '　' : String.fromCodePoint(code + OFFSET);
      out += targets.has(target) ? converted : ch;
      continue;
    }
    const kana = targets.has('kana') ? toZenkakuKana.get(ch) : undefined;
    if (!kana) {
      out += ch;
      continue;
    }
    // 「ｶﾞ」のように濁点が続くときは、1 文字の「ガ」にまとめる。
    const next = chars[i + 1];
    const merged = next === 'ﾞ' ? DAKUTEN[kana] : next === 'ﾟ' ? HANDAKUTEN[kana] : undefined;
    if (merged) {
      out += merged;
      i++;
    } else {
      out += kana;
    }
  }
  return out;
}

function run(input: string, options: OptionValues): TextResult {
  const targets = new Set<Target>(
    (['alnum', 'symbol', 'space', 'kana'] as const).filter((target) => optBoolean(options, target)),
  );
  if (targets.size === 0) {
    return { ok: false, message: '変換する文字の種類が選ばれていません。1 つ以上選んでください。' };
  }
  if (optString(options, 'direction') !== 'to-hankaku') return { ok: true, output: toZenkaku(input, targets) };
  const { output, kept } = toHankaku(input, targets);
  // 知らせの文は kana-convert の「半角カタカナに変換」と同じにする。同じ用途で動きが違わないようにするため。
  const warnings = kept.size > 0 ? [`半角カタカナの無い文字は、そのまま残しました: ${[...kept].join('、')}`] : [];
  return { ok: true, output, warnings };
}

export const tool: TextTool = {
  slug: 'zenkaku-hankaku',
  name: '全角・半角の変換',
  summary: '英数字・記号・スペース・カタカナの全角と半角を、種類ごとに選んで変換します。',
  category: 'text',
  input: { label: '変換する文章', placeholder: 'ここに貼り付けてください' },
  options: [
    {
      kind: 'select',
      id: 'direction',
      label: '変換の向き',
      choices: [
        { value: 'to-hankaku', label: '全角を半角に' },
        { value: 'to-zenkaku', label: '半角を全角に' },
      ],
      default: 'to-hankaku',
    },
    { kind: 'checkbox', id: 'alnum', label: '英数字', default: true },
    { kind: 'checkbox', id: 'symbol', label: '記号', default: true },
    { kind: 'checkbox', id: 'space', label: 'スペース', default: true },
    { kind: 'checkbox', id: 'kana', label: 'カタカナ', default: false },
  ],
  output: { label: '変換した結果', fileName: 'converted.txt' },
  run,
  entries: [
    {
      slug: 'alnum-to-hankaku',
      title: '全角の英数字を半角に変換',
      summary: '全角の英数字だけを半角にします。カタカナと記号はそのまま残します。',
      preset: { direction: 'to-hankaku', alnum: true, symbol: false, space: false, kana: false },
    },
    {
      slug: 'kana-to-zenkaku',
      title: '半角カタカナを全角に変換',
      summary: '半角カタカナを全角にします。「ｶﾞ」のような濁点も 1 文字の「ガ」にまとめます。',
      preset: { direction: 'to-zenkaku', alnum: false, symbol: false, space: false, kana: true },
    },
  ],
};
