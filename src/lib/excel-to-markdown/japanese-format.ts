// 日本語の Excel の表示に合わせるための、書式まわりの処理。SheetJS には依存しない。

/**
 * 日本語の Excel が、書式の文字列を書かずに番号だけで保存する組み込みの書式。
 * SheetJS はここに英語（14 の m/d/yy など）や中国語（55・56）の書式を当てるため、差し替えに使う。
 * 番号と中身は ECMA-376 Part 1 の 18.8.30（ja-jp）による。
 */
export const JA_BUILTIN_FORMATS: Readonly<Record<number, string>> = {
  14: 'yyyy/m/d',
  22: 'yyyy/m/d h:mm',
  27: 'ge.m.d',
  28: 'ggge"年"m"月"d"日"',
  29: 'ggge"年"m"月"d"日"',
  30: 'm/d/yy',
  31: 'yyyy"年"m"月"d"日"',
  32: 'h"時"mm"分"',
  33: 'h"時"mm"分"ss"秒"',
  34: 'yyyy"年"m"月"',
  35: 'm"月"d"日"',
  36: 'ge.m.d',
  50: 'ge.m.d',
  51: 'ggge"年"m"月"d"日"',
  52: 'yyyy"年"m"月"',
  53: 'm"月"d"日"',
  54: 'ggge"年"m"月"d"日"',
  55: 'yyyy"年"m"月"',
  56: 'm"月"d"日"',
  57: 'ge.m.d',
  58: 'ggge"年"m"月"d"日"',
};

const escapeXmlAttribute = (text: string): string =>
  text.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/**
 * .xlsx の xl/styles.xml に、まだ定義されていない番号の書式を書き足す。
 * 書き足す場所が見つからないときは、元の XML をそのまま返す（表示が英語の書式になるだけで、読めはする）。
 */
export function addNumberFormats(stylesXml: string, formats: Readonly<Record<number, string>>): string {
  const defined = new Set([...stylesXml.matchAll(/<numFmt\b[^>]*\bnumFmtId="(\d+)"/g)].map((m) => Number(m[1])));
  const added = Object.entries(formats)
    .filter(([id]) => !defined.has(Number(id)))
    .map(([id, code]) => `<numFmt numFmtId="${id}" formatCode="${escapeXmlAttribute(code)}"/>`)
    .join('');
  if (added === '') return stylesXml;
  if (stylesXml.includes('</numFmts>')) return stylesXml.replace('</numFmts>', `${added}</numFmts>`);
  if (/<numFmts\b[^>]*\/>/.test(stylesXml)) return stylesXml.replace(/<numFmts\b[^>]*\/>/, `<numFmts>${added}</numFmts>`);
  return stylesXml.replace(/<styleSheet\b[^>]*>/, (open) => `${open}<numFmts>${added}</numFmts>`);
}

// 書式の中の、文字として出す部分（"…"、\x、[…]）とそれ以外を分ける。
const LITERAL = /("[^"]*"|\\.|\[[^\]]*\])/;
const ERA_TOKEN = /g*e+/g;

/** 書式に和暦（元号の g と、元号の年の e）が入っているか。 */
export function hasJapaneseEra(format: string): boolean {
  return format.split(LITERAL).some((part, i) => i % 2 === 0 && /g+e/.test(part));
}

const ERA_INITIALS: Readonly<Record<string, string>> = {
  明治: 'M',
  大正: 'T',
  昭和: 'S',
  平成: 'H',
  令和: 'R',
};

const eraFormatter = new Intl.DateTimeFormat('ja-JP-u-ca-japanese', { era: 'long', year: 'numeric', timeZone: 'UTC' });

/** Excel の日付の通し番号（1900 年起点）を、元号と元号の年にする。 */
function japaneseEra(serial: number): { era: string; year: number } {
  // 25569 は 1970/1/1。Excel の 1900/2/29（実在しない日）より後の日付で正しい。
  const date = new Date(Math.round((serial - 25569) * 86400) * 1000);
  const parts = eraFormatter.formatToParts(date);
  const yearText = parts.find((p) => p.type === 'year')?.value ?? '';
  return {
    era: parts.find((p) => p.type === 'era')?.value ?? '',
    // Intl は 1 年を「元」と書く。Excel は元年の指定が無い書式では 1 と出すので、それに合わせる。
    year: yearText === '元' ? 1 : Number(yearText),
  };
}

/**
 * 和暦の書式の g と e を、その日付の元号と年の文字に置き換える。
 * SheetJS の書式の処理は元号を出せないため、置き換えた後の書式を SheetJS に渡して残りの部分を書く。
 * g は R、gg は 令、ggg は 令和、e は 6、ee は 06 のように出す（Excel と同じ）。
 */
export function resolveJapaneseEra(format: string, serial: number): string {
  const { era, year } = japaneseEra(serial);
  const eraName = (letters: number) => (letters >= 3 ? era : letters === 2 ? era.slice(0, 1) : (ERA_INITIALS[era] ?? era));
  return format
    .split(LITERAL)
    .map((part, i) => {
      if (i % 2 === 1) return part;
      return part.replace(ERA_TOKEN, (token) => {
        const g = token.indexOf('e');
        const yearText = token.length - g >= 2 ? String(year).padStart(2, '0') : String(year);
        return `"${g > 0 ? eraName(g) : ''}${yearText}"`;
      });
    })
    .join('');
}
