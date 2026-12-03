import { optBoolean, optString, tableResult, type OptionValues, type TextResult, type TextTable, type TextTool } from '../types';
import { sjisByteLength, sjisOf } from '../../lib/sjis/sjis';
import { splitLines } from '../../lib/text/text';

const segmenter = new Intl.Segmenter('ja', { granularity: 'grapheme' });
const ASCII_ONLY = /^[\x00-\x7f]*$/;
const SPACE = /^\s+$/u;

interface LineCount {
  graphemes: number;
  graphemesWithoutSpace: number;
  codePoints: number;
  utf16: number;
  utf8: number;
  sjis: number;
}

function utf8Length(text: string): number {
  let bytes = 0;
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    // 壊れたサロゲートは、UTF-8 にすると置換文字（3 バイト）になる。
    bytes += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
  }
  return bytes;
}

function countLine(line: string): LineCount {
  let graphemes = 0;
  let spaces = 0;
  if (ASCII_ONLY.test(line)) {
    // ASCII だけの行は、1 文字が 1 書記素。大半の行はここで済む。
    graphemes = line.length;
    for (const char of line) if (SPACE.test(char)) spaces++;
  } else {
    for (const { segment } of segmenter.segment(line)) {
      graphemes++;
      if (SPACE.test(segment)) spaces++;
    }
  }
  return {
    graphemes,
    graphemesWithoutSpace: graphemes - spaces,
    codePoints: Array.from(line).length,
    utf16: line.length,
    utf8: utf8Length(line),
    sjis: sjisByteLength(line),
  };
}

type Newline = 'lf' | 'crlf' | 'none';
const NEWLINE_BYTES: Readonly<Record<Newline, number>> = { lf: 1, crlf: 2, none: 0 };
const NEWLINE_LABEL: Readonly<Record<Newline, string>> = {
  lf: '改行は LF の 1 バイト',
  crlf: '改行は CRLF の 2 バイト',
  none: '改行は数えない',
};

function run(input: string, options: OptionValues): TextResult {
  const newline = optString(options, 'newline') as Newline;
  const newlineBytes = NEWLINE_BYTES[newline];
  if (newlineBytes === undefined) return { ok: false, message: '改行の数え方が選ばれていません。数え方を選んでください。' };
  const perLine = optBoolean(options, 'perLine');

  const lines = splitLines(input);
  const counts = lines.map(countLine);
  const sum = (key: keyof LineCount) => counts.reduce((total, c) => total + c[key], 0);
  // 改行の数。最後の行が改行で終わっていれば、その改行も数える。
  const newlines = (input.match(/\r\n|\n|\r/g) ?? []).length;
  const label = NEWLINE_LABEL[newline];

  const tables: TextTable[] = [
    {
      title: '全体',
      columns: ['項目', '数'],
      rows: [
        ['文字数（改行を除く）', String(sum('graphemes'))],
        ['文字数（空白と改行を除く）', String(sum('graphemesWithoutSpace'))],
        ['行数', String(lines.length)],
        ['コードポイント数（改行を除く）', String(sum('codePoints'))],
        ['UTF-16 の長さ（改行を除く）', String(sum('utf16'))],
        [`UTF-8 のバイト数（${label}）`, String(sum('utf8') + newlines * newlineBytes)],
        [`Shift_JIS のバイト数（${label}）`, String(sum('sjis') + newlines * newlineBytes)],
      ],
    },
  ];
  if (perLine) {
    tables.push({
      title: '行ごと',
      columns: ['行', '文字数', '空白を除く文字数', 'UTF-8 のバイト数', 'Shift_JIS のバイト数'],
      rows: counts.map((c, i) => [String(i + 1), String(c.graphemes), String(c.graphemesWithoutSpace), String(c.utf8), String(c.sjis)]),
    });
  }
  const notes = [
    '文字数は見た目の 1 文字で数えます（「が」を濁点で分けて書いた字や、家族の絵文字も 1 文字）。JavaScript や Java の length は UTF-16 の長さ、Python の len はコードポイント数と同じです。',
  ];
  const warnings = [...new Set(input)].some((char) => sjisOf(char).status === 'missing')
    ? ['Shift_JIS で表せない文字は、「?」の 1 バイトとして数えています。']
    : [];
  return tableResult(tables, { warnings, notes });
}

export const tool: TextTool = {
  slug: 'char-count',
  name: '文字数・行数・バイト数のカウント',
  summary: '文字数、空白を除いた文字数、行数、コードポイント数、UTF-8 と Shift_JIS のバイト数を数えます。',
  category: 'text',
  input: { label: '数える文章', placeholder: 'ここに貼り付けてください' },
  options: [
    {
      kind: 'select',
      id: 'newline',
      label: 'バイト数での改行の数え方',
      choices: [
        { value: 'lf', label: 'LF（1 バイト）' },
        { value: 'crlf', label: 'CRLF（2 バイト、Windows のファイル）' },
        { value: 'none', label: '数えない' },
      ],
      default: 'lf',
    },
    { kind: 'checkbox', id: 'perLine', label: '行ごとの数も出す', default: false },
  ],
  output: { label: '数えた結果', fileName: 'char-count.tsv' },
  run,
  entries: [
    {
      slug: 'count-characters',
      title: '文字数を数える（空白と改行を除いた数も）',
      summary: '見た目の文字数と、空白と改行を除いた文字数、行数を数えます。UTF-8 と Shift_JIS のバイト数も一緒に出します。',
      preset: { newline: 'lf', perLine: false },
    },
    {
      slug: 'count-per-line',
      title: '行ごとの文字数とバイト数を数える',
      summary: '1 行ずつ、文字数と UTF-8・Shift_JIS のバイト数を表にします。項目ごとの長さを確かめるときに使います。',
      preset: { newline: 'none', perLine: true },
    },
    {
      slug: 'crlf-bytes',
      title: 'Windows の改行（CRLF）でファイルのバイト数を数える',
      summary: '改行を 2 バイトとして、Windows で保存したときの UTF-8 と Shift_JIS のバイト数を出します。',
      preset: { newline: 'crlf', perLine: false },
    },
  ],
};
