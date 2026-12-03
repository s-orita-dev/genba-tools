import { optBoolean, optNumber, tableResult, type OptionValues, type TextResult, type TextTool } from '../types';
import { sjisOf, type SjisChar } from '../../lib/sjis/sjis';
import { codePointLabel, listNumbers, splitLines } from '../../lib/text/text';

function run(input: string, options: OptionValues): TextResult {
  const limit = optNumber(options, 'limit');
  const onlyOver = optBoolean(options, 'onlyOver');
  if (onlyOver && limit <= 0) {
    return { ok: false, message: '上限のバイト数が 0 のため、超えた行を探せません。上限のバイト数を入れてください。' };
  }

  const lines = splitLines(input);
  const missing = new Map<string, number[]>();
  const altered = new Map<string, SjisChar>();
  const over: number[] = [];
  const rows: string[][] = [];
  let total = 0;

  lines.forEach((line, index) => {
    const lineNo = index + 1;
    let bytes = 0;
    for (const char of line) {
      const sjis = sjisOf(char);
      bytes += sjis.bytes.length;
      if (sjis.status === 'missing') {
        const at = missing.get(char) ?? [];
        if (at.at(-1) !== lineNo) at.push(lineNo);
        missing.set(char, at);
      } else if (sjis.status === 'altered') {
        altered.set(char, sjis);
      }
    }
    total += bytes;
    const isOver = limit > 0 && bytes > limit;
    if (isOver) over.push(lineNo);
    if (!onlyOver || isOver) rows.push([String(lineNo), String(bytes), limit > 0 ? String(bytes - limit) : '', line]);
  });

  // 改行は、貼り付けた文章のとおりの長さで数える（CRLF は 2 バイト、LF と CR は 1 バイト）。
  const newlineBytes = (input.match(/\r\n|\n|\r/g) ?? []).reduce((sum, nl) => sum + nl.length, 0);
  const notes = [`${lines.length} 行、合計 ${total} バイトです（改行を含めると ${total + newlineBytes} バイト）。`];
  const warnings: string[] = [];
  if (limit > 0 && over.length === 0) notes.push(`上限の ${limit} バイトを超えた行はありません。`);
  if (over.length > 0) warnings.push(`上限の ${limit} バイトを超えた行が ${over.length} 行あります（${listNumbers(over)} 行目）。`);
  if (missing.size > 0) {
    const chars = [...missing].map(([char, at]) => `${char}（${codePointLabel(char)}、${listNumbers(at)} 行目）`);
    warnings.push(
      `Shift_JIS で表せない文字が ${missing.size} 種類あります。変換すると「?」の 1 バイトになるので、1 バイトとして数えています: ${chars.join('、')}`,
    );
  }
  if (altered.size > 0) {
    const chars = [...altered].map(([char, sjis]) => `${char}（${codePointLabel(char)}）→ ${sjis.becomes}（${codePointLabel(sjis.becomes)}）`);
    warnings.push(`Shift_JIS にすると別の文字に置き換わるものがあります: ${chars.join('、')}`);
  }
  return tableResult([{ columns: ['行', 'バイト数', '上限との差', '内容'], rows }], { warnings, notes });
}

export const tool: TextTool = {
  slug: 'sjis-byte-count',
  name: 'Shift_JIS でのバイト数と桁あふれの確認',
  summary: '行ごとに Shift_JIS（CP932）でのバイト数を数えます。上限を決めると、超えた行を知らせます。',
  category: 'text',
  input: { label: '数える文章（1 行が 1 項目）', placeholder: 'ここに貼り付けてください' },
  options: [
    { kind: 'number', id: 'limit', label: '上限のバイト数', default: 0, min: 0, note: '0 のときは上限を確かめません。' },
    { kind: 'checkbox', id: 'onlyOver', label: '上限を超えた行だけ出す', default: false },
  ],
  output: { label: '行ごとのバイト数', fileName: 'sjis-bytes.tsv' },
  run,
  entries: [
    {
      slug: 'count-bytes',
      title: 'Shift_JIS のバイト数を数える（全角は 2 バイト）',
      summary: '行ごとと合計のバイト数を出します。Excel の LENB と同じく、全角は 2 バイト、半角は 1 バイトで数えます。',
      preset: { limit: 0, onlyOver: false },
    },
    {
      slug: 'find-over-limit',
      title: '指定のバイト数を超える行を探す',
      summary: 'DB の項目や固定長ファイルの桁数を超える行だけを出します。上限は最初 20 バイトです。項目に合わせて変えてください。',
      preset: { limit: 20, onlyOver: true },
    },
  ],
};
