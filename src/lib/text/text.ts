// 文字を扱うツールが共通に使う、小さな関数。

/** 「U+3042」の形のコードポイント。 */
export function codePointLabel(char: string): string {
  return `U+${(char.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, '0')}`;
}

/**
 * 行に分ける。改行は CRLF・LF・CR のどれでもよい。
 * 最後が改行で終わるときの、その後ろの空の行は数えない（貼り付けた文章の多くは改行で終わるため）。
 */
export function splitLines(text: string): string[] {
  if (text === '') return [];
  const lines = text.split(/\r\n|\n|\r/);
  if (lines.at(-1) === '') lines.pop();
  return lines;
}

const MAX_LISTED = 20;

/** 「12, 15, 30 行目」のように、先頭の 20 個まで並べる。 */
export function listNumbers(numbers: readonly number[]): string {
  const shown = numbers.slice(0, MAX_LISTED).join(', ');
  return numbers.length > MAX_LISTED ? `${shown} ほか ${numbers.length - MAX_LISTED} 行` : shown;
}
