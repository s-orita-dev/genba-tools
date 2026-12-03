// ひらがなの読みを、全角カナ・半角カナ・ローマ字にする。ダミーデータの読みに出てくる字だけを扱えばよい。

/** ひらがなを全角カタカナにする。ひらがなでない字はそのまま残す。 */
export function toKatakana(hiragana: string): string {
  return hiragana.replace(/[ぁ-ゖ]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0x60));
}

// 全角カタカナと半角カナの対応。濁音・半濁音は、清音の半角に濁点・半濁点を付ける。
const FULL = 'ァアィイゥウェエォオカキクケコサシスセソタチッツテトナニヌネノハヒフヘホマミムメモャヤュユョヨラリルレロワヲンー・、。「」';
const HALF = 'ｧｱｨｲｩｳｪｴｫｵｶｷｸｹｺｻｼｽｾｿﾀﾁｯﾂﾃﾄﾅﾆﾇﾈﾉﾊﾋﾌﾍﾎﾏﾐﾑﾒﾓｬﾔｭﾕｮﾖﾗﾘﾙﾚﾛﾜｦﾝｰ･､｡｢｣';
const HALF_OF = new Map<string, string>([...FULL].map((c, i) => [c, HALF[i] ?? c]));
const VOICED = 'ガギグゲゴザジズゼゾダヂヅデドバビブベボ';
const VOICED_BASE = 'カキクケコサシスセソタチツテトハヒフヘホ';
const SEMI = 'パピプペポ';
const SEMI_BASE = 'ハヒフヘホ';

/** 全角カタカナを半角カナにする。半角にない字（ヮ など）と、カナでない字はそのまま残す。 */
export function toHankakuKana(katakana: string): string {
  let out = '';
  for (const c of katakana) {
    const voiced = VOICED.indexOf(c);
    const semi = SEMI.indexOf(c);
    if (voiced >= 0) out += `${HALF_OF.get(VOICED_BASE[voiced] ?? '') ?? ''}ﾞ`;
    else if (semi >= 0) out += `${HALF_OF.get(SEMI_BASE[semi] ?? '') ?? ''}ﾟ`;
    else if (c === 'ヴ') out += 'ｳﾞ';
    else if (c === '　') out += ' ';
    else out += HALF_OF.get(c) ?? c;
  }
  return out;
}

// ヘボン式（パスポートの書き方）。2 文字の拗音を先に見る。
const ROMAJI: Readonly<Record<string, string>> = {
  あ: 'a', い: 'i', う: 'u', え: 'e', お: 'o',
  か: 'ka', き: 'ki', く: 'ku', け: 'ke', こ: 'ko', が: 'ga', ぎ: 'gi', ぐ: 'gu', げ: 'ge', ご: 'go',
  さ: 'sa', し: 'shi', す: 'su', せ: 'se', そ: 'so', ざ: 'za', じ: 'ji', ず: 'zu', ぜ: 'ze', ぞ: 'zo',
  た: 'ta', ち: 'chi', つ: 'tsu', て: 'te', と: 'to', だ: 'da', ぢ: 'ji', づ: 'zu', で: 'de', ど: 'do',
  な: 'na', に: 'ni', ぬ: 'nu', ね: 'ne', の: 'no',
  は: 'ha', ひ: 'hi', ふ: 'fu', へ: 'he', ほ: 'ho', ば: 'ba', び: 'bi', ぶ: 'bu', べ: 'be', ぼ: 'bo',
  ぱ: 'pa', ぴ: 'pi', ぷ: 'pu', ぺ: 'pe', ぽ: 'po',
  ま: 'ma', み: 'mi', む: 'mu', め: 'me', も: 'mo', や: 'ya', ゆ: 'yu', よ: 'yo',
  ら: 'ra', り: 'ri', る: 'ru', れ: 're', ろ: 'ro', わ: 'wa', を: 'o', ん: 'n', ゔ: 'vu',
  きゃ: 'kya', きゅ: 'kyu', きょ: 'kyo', ぎゃ: 'gya', ぎゅ: 'gyu', ぎょ: 'gyo',
  しゃ: 'sha', しゅ: 'shu', しょ: 'sho', じゃ: 'ja', じゅ: 'ju', じょ: 'jo',
  ちゃ: 'cha', ちゅ: 'chu', ちょ: 'cho', にゃ: 'nya', にゅ: 'nyu', にょ: 'nyo',
  ひゃ: 'hya', ひゅ: 'hyu', ひょ: 'hyo', びゃ: 'bya', びゅ: 'byu', びょ: 'byo', ぴゃ: 'pya', ぴゅ: 'pyu', ぴょ: 'pyo',
  みゃ: 'mya', みゅ: 'myu', みょ: 'myo', りゃ: 'rya', りゅ: 'ryu', りょ: 'ryo',
  ゔぃ: 'vi', ゔぇ: 've', ゔぉ: 'vo', ふぁ: 'fa', ふぃ: 'fi', ふぇ: 'fe', ふぉ: 'fo', てぃ: 'ti', でぃ: 'di',
};

/**
 * 長音として読む う・お か。お段の後の う・お と、う段の後の う。
 * 後ろに母音が続くときは別の音として読む（いのうえ は Inoue、さとう は Sato）。
 */
function isLongVowel(romajiSoFar: string, c: string, next: string | undefined): boolean {
  if (next !== undefined && 'あいうえお'.includes(next)) return false;
  const last = romajiSoFar.at(-1);
  return (c === 'う' && (last === 'o' || last === 'u')) || (c === 'お' && last === 'o');
}

/**
 * ひらがなをローマ字（ヘボン式）にする。先頭は大文字。
 * 長音は書かない（さとう は Sato、ゆうこ は Yuko）。パスポートの書き方に合わせた。
 * ん の後ろが b・m・p でも n のままにする（ほんま は Honma）。
 */
export function toRomaji(hiragana: string): string {
  const chars = [...hiragana];
  let out = '';
  for (let i = 0; i < chars.length; i++) {
    const c = chars[i] ?? '';
    const next = chars[i + 1];
    const pair = next === undefined ? undefined : ROMAJI[c + next];
    if (pair) {
      out += pair;
      i++;
    } else if (c === 'っ') {
      // 次の字の子音を重ねる。ち の前は t（まっちゃ は matcha）。
      const following = ROMAJI[(next ?? '') + (chars[i + 2] ?? '')] ?? ROMAJI[next ?? ''] ?? '';
      out += following.startsWith('ch') ? 't' : (following[0] ?? '');
    } else if (c === 'ー' || isLongVowel(out, c, next)) {
      // 長音は書かない。
    } else {
      out += ROMAJI[c] ?? c;
    }
  }
  return out.charAt(0).toUpperCase() + out.slice(1);
}
