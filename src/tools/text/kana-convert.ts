import { optBoolean, optString, type OptionValues, type TextResult, type TextTool } from '../types';

// ひらがな（U+3041〜3096）とカタカナ（U+30A1〜30F6）は、0x60 の差で対応する。
const KANA_OFFSET = 0x60;
const isHiragana = (code: number) => (code >= 0x3041 && code <= 0x3096) || code === 0x309d || code === 0x309e;
const isKatakana = (code: number) => (code >= 0x30a1 && code <= 0x30f6) || code === 0x30fd || code === 0x30fe;

// 濁点と半濁点。結合用（U+3099・309A）と、単独で書く全角（U+309B・309C）の 2 通りがある。
const VOICED_MARKS = new Set(['\u3099', '゛']);
const SEMI_VOICED_MARKS = new Set(['\u309A', '゜']);

// カタカナの清音と濁音・半濁音。ひらがなの表は、ここから作る。
const KATA_DAKUTEN: Readonly<Record<string, string>> = {
  カ: 'ガ', キ: 'ギ', ク: 'グ', ケ: 'ゲ', コ: 'ゴ', サ: 'ザ', シ: 'ジ', ス: 'ズ', セ: 'ゼ', ソ: 'ゾ',
  タ: 'ダ', チ: 'ヂ', ツ: 'ヅ', テ: 'デ', ト: 'ド', ハ: 'バ', ヒ: 'ビ', フ: 'ブ', ヘ: 'ベ', ホ: 'ボ',
  ウ: 'ヴ', ワ: 'ヷ', ヰ: 'ヸ', ヱ: 'ヹ', ヲ: 'ヺ', ヽ: 'ヾ',
};
const KATA_HANDAKUTEN: Readonly<Record<string, string>> = { ハ: 'パ', ヒ: 'ピ', フ: 'プ', ヘ: 'ペ', ホ: 'ポ' };

const shift = (char: string, offset: number) => String.fromCodePoint((char.codePointAt(0) ?? 0) + offset);

/** カタカナの表に、ひらがなの組を足す。ひらがなの無い字（ヷ など）は飛ばす。 */
function withHiragana(table: Readonly<Record<string, string>>): Map<string, string> {
  const map = new Map(Object.entries(table));
  for (const [base, voiced] of Object.entries(table)) {
    const hiraBase = shift(base, -KANA_OFFSET);
    const hiraVoiced = shift(voiced, -KANA_OFFSET);
    if (isHiragana(hiraBase.codePointAt(0) ?? 0) && isHiragana(hiraVoiced.codePointAt(0) ?? 0)) map.set(hiraBase, hiraVoiced);
  }
  return map;
}
const DAKUTEN = withHiragana(KATA_DAKUTEN);
const HANDAKUTEN = withHiragana(KATA_HANDAKUTEN);
// 濁音を清音と濁点に分ける表。半角にするときに使う。
const SPLIT = new Map<string, [string, string]>([
  ...Object.entries(KATA_DAKUTEN).map(([base, voiced]): [string, [string, string]] => [voiced, [base, 'ﾞ']]),
  ...Object.entries(KATA_HANDAKUTEN).map(([base, voiced]): [string, [string, string]] => [voiced, [base, 'ﾟ']]),
]);

/** 「カ」と濁点（結合用でも全角でも）が並んでいたら、1 文字の「ガ」にまとめる。まとめられない組はそのまま。 */
function composeMarks(text: string): string {
  // 直前の字を置き換えるので、文字列ではなく配列に積む（長い文章で文字列を切り貼りすると遅くなる）。
  const out: string[] = [];
  for (const char of text) {
    const prev = out.at(-1) ?? '';
    const merged = VOICED_MARKS.has(char) ? DAKUTEN.get(prev) : SEMI_VOICED_MARKS.has(char) ? HANDAKUTEN.get(prev) : undefined;
    if (merged) out[out.length - 1] = merged;
    else out.push(char);
  }
  return out.join('');
}

function hiraToKata(text: string): string {
  let out = '';
  for (const char of text) out += isHiragana(char.codePointAt(0) ?? 0) ? shift(char, KANA_OFFSET) : char;
  return out;
}

/** カタカナをひらがなにする。ひらがなの無い字（ヷ・ヸ・ヹ・ヺ）は、清音のひらがなと濁点に分ける。 */
function kataToHira(text: string): string {
  let out = '';
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    if (isKatakana(code)) {
      out += shift(char, -KANA_OFFSET);
    } else if (code >= 0x30f7 && code <= 0x30fa) {
      const [base] = SPLIT.get(char) ?? [char];
      out += `${shift(base, -KANA_OFFSET)}゛`;
    } else {
      out += char;
    }
  }
  return out;
}

const HANKAKU = 'ｦｧｨｩｪｫｬｭｮｯｰｱｲｳｴｵｶｷｸｹｺｻｼｽｾｿﾀﾁﾂﾃﾄﾅﾆﾇﾈﾉﾊﾋﾌﾍﾎﾏﾐﾑﾒﾓﾔﾕﾖﾗﾘﾙﾚﾛﾜﾝ｡｢｣､･';
const ZENKAKU = 'ヲァィゥェォャュョッーアイウエオカキクケコサシスセソタチツテトナニヌネノハヒフヘホマミムメモヤユヨラリルレロワン。「」、・';
const TO_HANKAKU = new Map(Array.from(ZENKAKU, (char, i): [string, string] => [char, HANKAKU[i] ?? char]));
const TO_ZENKAKU = new Map(Array.from(HANKAKU, (char, i): [string, string] => [char, ZENKAKU[i] ?? char]));

/** 全角カタカナを半角にする。濁音は「ｶﾞ」の 2 文字に分ける。半角の無い字（ヰ・ヵ など）は残して返す。 */
function zenToHan(text: string, includeHiragana: boolean): { output: string; kept: Set<string> } {
  const kept = new Set<string>();
  let out = '';
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    const kata = includeHiragana && isHiragana(code) ? shift(char, KANA_OFFSET) : char;
    const direct = TO_HANKAKU.get(kata);
    const split = SPLIT.get(kata);
    if (direct) {
      out += direct;
    } else if (split && TO_HANKAKU.has(split[0])) {
      out += `${TO_HANKAKU.get(split[0])}${split[1]}`;
    } else if (VOICED_MARKS.has(char)) {
      out += 'ﾞ';
    } else if (SEMI_VOICED_MARKS.has(char)) {
      out += 'ﾟ';
    } else {
      if (isKatakana(kata.codePointAt(0) ?? 0) || SPLIT.has(kata)) kept.add(char);
      out += char;
    }
  }
  return { output: out, kept };
}

/** 半角カタカナを全角にする。「ｶﾞ」は 1 文字の「ガ」にまとめる。 */
function hanToZen(text: string): string {
  let out = '';
  for (const char of text) {
    out += TO_ZENKAKU.get(char) ?? (char === 'ﾞ' ? '゛' : char === 'ﾟ' ? '゜' : char);
  }
  return composeMarks(out);
}

// ローマ字の表。ヘボン式、訓令式、日本式と、キーボードで打つときの綴りを受け付ける。
const ROMAJI: Readonly<Record<string, string>> = {
  a: 'あ', i: 'い', u: 'う', e: 'え', o: 'お',
  ka: 'か', ki: 'き', ku: 'く', ke: 'け', ko: 'こ', kya: 'きゃ', kyu: 'きゅ', kyo: 'きょ',
  ga: 'が', gi: 'ぎ', gu: 'ぐ', ge: 'げ', go: 'ご', gya: 'ぎゃ', gyu: 'ぎゅ', gyo: 'ぎょ',
  sa: 'さ', si: 'し', shi: 'し', su: 'す', se: 'せ', so: 'そ',
  sha: 'しゃ', shu: 'しゅ', sho: 'しょ', she: 'しぇ', sya: 'しゃ', syu: 'しゅ', syo: 'しょ',
  za: 'ざ', zi: 'じ', ji: 'じ', zu: 'ず', ze: 'ぜ', zo: 'ぞ',
  ja: 'じゃ', ju: 'じゅ', jo: 'じょ', je: 'じぇ', zya: 'じゃ', zyu: 'じゅ', zyo: 'じょ', jya: 'じゃ', jyu: 'じゅ', jyo: 'じょ',
  ta: 'た', ti: 'ち', chi: 'ち', tu: 'つ', tsu: 'つ', te: 'て', to: 'と',
  cha: 'ちゃ', chu: 'ちゅ', cho: 'ちょ', che: 'ちぇ', tya: 'ちゃ', tyu: 'ちゅ', tyo: 'ちょ', cya: 'ちゃ', cyu: 'ちゅ', cyo: 'ちょ',
  thi: 'てぃ', dhi: 'でぃ', twu: 'とぅ', dwu: 'どぅ',
  da: 'だ', di: 'ぢ', du: 'づ', de: 'で', do: 'ど', dya: 'ぢゃ', dyu: 'ぢゅ', dyo: 'ぢょ',
  na: 'な', ni: 'に', nu: 'ぬ', ne: 'ね', no: 'の', nya: 'にゃ', nyu: 'にゅ', nyo: 'にょ',
  ha: 'は', hi: 'ひ', hu: 'ふ', fu: 'ふ', he: 'へ', ho: 'ほ', hya: 'ひゃ', hyu: 'ひゅ', hyo: 'ひょ',
  fa: 'ふぁ', fi: 'ふぃ', fe: 'ふぇ', fo: 'ふぉ',
  ba: 'ば', bi: 'び', bu: 'ぶ', be: 'べ', bo: 'ぼ', bya: 'びゃ', byu: 'びゅ', byo: 'びょ',
  pa: 'ぱ', pi: 'ぴ', pu: 'ぷ', pe: 'ぺ', po: 'ぽ', pya: 'ぴゃ', pyu: 'ぴゅ', pyo: 'ぴょ',
  ma: 'ま', mi: 'み', mu: 'む', me: 'め', mo: 'も', mya: 'みゃ', myu: 'みゅ', myo: 'みょ',
  ya: 'や', yu: 'ゆ', ye: 'いぇ', yo: 'よ',
  ra: 'ら', ri: 'り', ru: 'る', re: 'れ', ro: 'ろ', rya: 'りゃ', ryu: 'りゅ', ryo: 'りょ',
  wa: 'わ', wi: 'うぃ', we: 'うぇ', wo: 'を',
  va: 'ゔぁ', vi: 'ゔぃ', vu: 'ゔ', ve: 'ゔぇ', vo: 'ゔぉ',
  xa: 'ぁ', xi: 'ぃ', xu: 'ぅ', xe: 'ぇ', xo: 'ぉ', la: 'ぁ', li: 'ぃ', lu: 'ぅ', le: 'ぇ', lo: 'ぉ',
  xya: 'ゃ', xyu: 'ゅ', xyo: 'ょ', lya: 'ゃ', lyu: 'ゅ', lyo: 'ょ',
  xtu: 'っ', xtsu: 'っ', ltu: 'っ', ltsu: 'っ', xwa: 'ゎ', lwa: 'ゎ',
};
const VOWELS = new Set(['a', 'i', 'u', 'e', 'o']);
const isLetter = (char: string) => char >= 'a' && char <= 'z';

/** ローマ字をひらがなにする。読めなかった英字は残し、その綴りを返す。 */
function romajiToHira(text: string): { output: string; unknown: Set<string> } {
  const unknown = new Set<string>();
  // 大文字は ASCII だけを小文字にする。ほかの文字は長さが変わることがあり、text と位置がずれる。
  const lower = text.replace(/[A-Z]/g, (c) => c.toLowerCase());
  // 文字列の末尾を何度も読むので、配列に積む（長くつないだ文字列の末尾を読むと、そのたびに全体を作り直して遅くなる）。
  const out: string[] = [];
  let i = 0;
  while (i < lower.length) {
    const char = lower[i] ?? '';
    const next = lower[i + 1] ?? '';
    if (!isLetter(char)) {
      // 長音の「-」は、かなの後ろにあるときだけ「ー」にする。
      const last = (out.at(-1) ?? '').slice(-1).charCodeAt(0);
      out.push(char === '-' && last >= 0x3041 && last <= 0x309e ? 'ー' : (text[i] ?? ''));
      i++;
      continue;
    }
    // 「n」は、母音と「y」が続かなければ「ん」。「nn」は「ん」1 つ。「n'」の「'」は区切り。
    if (char === 'n' && !VOWELS.has(next) && next !== 'y') {
      out.push('ん');
      const after = lower[i + 2] ?? '';
      // 「onna」は「おんな」、「onnna」は「おんな」。後ろの「n」が次の音節に要るときは残す。
      i += next === "'" || (next === 'n' && !VOWELS.has(after) && after !== 'y') ? 2 : 1;
      continue;
    }
    // ヘボン式の「shimbun」のように、b・p・m の前の「m」は「ん」。
    // 「mm」は促音の「っ」ではなく「ん」（kammuri はかんむり）。
    if (char === 'm' && (next === 'b' || next === 'p' || next === 'm')) {
      out.push('ん');
      i++;
      continue;
    }
    // 同じ子音が 2 つ続くとき（kk、tt など）と「tch」は「っ」。
    if ((char === next && !VOWELS.has(char)) || (char === 't' && next === 'c' && lower[i + 2] === 'h')) {
      out.push('っ');
      i++;
      continue;
    }
    const match = [4, 3, 2, 1].map((len) => lower.slice(i, i + len)).find((part) => ROMAJI[part] !== undefined);
    if (match) {
      out.push(ROMAJI[match]);
      i += match.length;
    } else {
      // 読めない綴りは、続く英字ごと残す（「q」や「x」など）。
      let end = i + 1;
      while (end < lower.length && isLetter(lower[end] ?? '') && !VOWELS.has(lower[end - 1] ?? '')) end++;
      unknown.add(text.slice(i, end));
      out.push(text.slice(i, end));
      i = end;
    }
  }
  return { output: out.join(''), unknown };
}

type Mode = 'hira-to-kata' | 'kata-to-hira' | 'zen-to-han' | 'han-to-zen' | 'romaji-to-hira' | 'romaji-to-kata';

function run(input: string, options: OptionValues): TextResult {
  const mode = optString(options, 'mode') as Mode;
  const compose = optBoolean(options, 'compose');
  const finish = (text: string) => (compose ? composeMarks(text) : text);
  switch (mode) {
    case 'hira-to-kata':
      return { ok: true, output: finish(hiraToKata(input)) };
    case 'kata-to-hira':
      return { ok: true, output: finish(kataToHira(input)) };
    case 'han-to-zen':
      return { ok: true, output: hanToZen(input) };
    case 'zen-to-han': {
      const { output, kept } = zenToHan(input, optBoolean(options, 'includeHiragana'));
      const warnings = kept.size > 0 ? [`半角カタカナの無い文字は、そのまま残しました: ${[...kept].join('、')}`] : [];
      return { ok: true, output, warnings };
    }
    case 'romaji-to-hira':
    case 'romaji-to-kata': {
      const { output, unknown } = romajiToHira(input);
      const warnings = unknown.size > 0 ? [`かなにできない綴りは、そのまま残しました: ${[...unknown].join('、')}`] : [];
      return { ok: true, output: mode === 'romaji-to-kata' ? hiraToKata(output) : output, warnings };
    }
    default:
      return { ok: false, message: '変換の向きが選ばれていません。変換の向きを選んでください。' };
  }
}

export const tool: TextTool = {
  slug: 'kana-convert',
  name: 'ひらがな・カタカナ・ローマ字の変換',
  summary: 'ひらがなとカタカナ、全角カタカナと半角カタカナを相互に変換します。ローマ字をかなにもできます。',
  category: 'text',
  input: { label: '変換する文章', placeholder: 'ここに貼り付けてください' },
  options: [
    {
      kind: 'select',
      id: 'mode',
      label: '変換の向き',
      choices: [
        { value: 'hira-to-kata', label: 'ひらがなをカタカナに' },
        { value: 'kata-to-hira', label: 'カタカナをひらがなに' },
        { value: 'zen-to-han', label: '全角カタカナを半角カタカナに' },
        { value: 'han-to-zen', label: '半角カタカナを全角カタカナに' },
        { value: 'romaji-to-hira', label: 'ローマ字をひらがなに' },
        { value: 'romaji-to-kata', label: 'ローマ字をカタカナに' },
      ],
      default: 'hira-to-kata',
    },
    {
      kind: 'checkbox',
      id: 'compose',
      label: '分かれた濁点を前の字とまとめる（カ゛をガに）',
      default: true,
      showWhen: { id: 'mode', equals: ['hira-to-kata', 'kata-to-hira'] },
    },
    {
      kind: 'checkbox',
      id: 'includeHiragana',
      label: '半角にするとき、ひらがなも半角カタカナにする',
      default: false,
      showWhen: { id: 'mode', equals: 'zen-to-han' },
    },
  ],
  output: { label: '変換した結果', fileName: 'kana.txt' },
  run,
  entries: [
    {
      slug: 'katakana-to-hiragana',
      title: 'カタカナをひらがなに変換',
      summary: 'カタカナをひらがなにします。長音の「ー」と、漢字や英数字はそのまま残します。',
      preset: { mode: 'kata-to-hira' },
    },
    {
      slug: 'hiragana-to-katakana',
      title: 'ひらがなをカタカナに変換（フリガナの欄に）',
      summary: 'ひらがなで入っている読みを、全角カタカナにそろえます。',
      preset: { mode: 'hira-to-kata' },
    },
    {
      slug: 'romaji-to-katakana',
      title: 'ローマ字をカタカナに変換',
      summary: "ヘボン式と訓令式のローマ字をカタカナにします。「shimbun」「kan'i」のような綴りも読みます。",
      preset: { mode: 'romaji-to-kata' },
    },
    {
      slug: 'to-hankaku-katakana',
      title: 'ひらがな・カタカナを半角カタカナに変換',
      summary: '氏名の読みなどを、半角カタカナだけを受け付ける項目に入れられる形にします。濁音は「ｶﾞ」の 2 文字になります。',
      preset: { mode: 'zen-to-han', includeHiragana: true },
    },
  ],
};
