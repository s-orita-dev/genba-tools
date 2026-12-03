// 全銀協規定フォーマットのファイルを、レコードと項目に分けて確かめる。
// 文字は JIS8（半角英数字と半角カナ）なので、バイトのまま区切ってから Shift_JIS として読む。
import { decodeText } from '../encoding/encoding';
import {
  DATA_KIND,
  EDI_FIELD,
  RECORD_KIND_LABEL,
  RECORD_LENGTH,
  formatOfTypeCode,
  type FieldDef,
  type FormatDef,
  type RecordKind,
} from './layouts';

export interface ParsedField {
  def: FieldDef;
  /** レコードの中の位置（1 から数える）。 */
  start: number;
  value: string;
  /** コードの意味（「1」なら「普通」など）。 */
  meaning?: string;
  issue?: string;
}

export interface ParsedRecord {
  /** ファイルの中で何件目か（1 から）。 */
  no: number;
  kind: RecordKind | null;
  byteLength: number;
  /** 種別が分からず項目に分けられないときは空。 */
  fields: ParsedField[];
  /** レコード全体を Shift_JIS で読んだもの。 */
  text: string;
}

export interface Problem {
  /** 何件目のレコードか。ファイル全体のことなら null。 */
  record: number | null;
  kind?: RecordKind | null;
  field?: string;
  message: string;
}

export interface TotalCheck {
  label: string;
  /** トレーラーに書かれた値。数字でなければ null。 */
  written: number | null;
  /** データ・レコードから数えた値。 */
  counted: number;
}

export interface GroupSummary {
  format: FormatDef | null;
  typeCode: string;
  headerNo: number;
  trailerNo: number | null;
  dataCount: number;
  /** 口座振替のときだけ。トレーラーの振替済・振替不能がすべて 0 なら依頼、そうでなければ結果。 */
  furikaeKind?: 'request' | 'result';
  checks: TotalCheck[];
}

export type Split = 'newline' | 'fixed';

export type ZenginResult =
  | { ok: false; message: string }
  | { ok: true; split: Split; records: ParsedRecord[]; problems: Problem[]; groups: GroupSummary[] };

const LF = 0x0a;
const CR = 0x0d;
const EOF_MARK = 0x1a;

/** 改行があれば行ごと、無ければ 120 バイトごとに区切る。 */
export function splitRecords(bytes: Uint8Array): { split: Split; chunks: Uint8Array[] } {
  let end = bytes.length;
  // 古い仕組みが末尾に付ける EOF（0x1A）は、レコードではないので落とす。
  while (end > 0 && bytes[end - 1] === EOF_MARK) end--;
  const body = bytes.subarray(0, end);
  if (!body.includes(LF) && !body.includes(CR)) {
    const chunks: Uint8Array[] = [];
    for (let i = 0; i < body.length; i += RECORD_LENGTH) chunks.push(body.subarray(i, i + RECORD_LENGTH));
    return { split: 'fixed', chunks };
  }
  const chunks: Uint8Array[] = [];
  let start = 0;
  for (let i = 0; i < body.length; i++) {
    const b = body[i];
    if (b !== LF && b !== CR) continue;
    chunks.push(body.subarray(start, i));
    if (b === CR && body[i + 1] === LF) i++;
    start = i + 1;
  }
  if (start < body.length) chunks.push(body.subarray(start));
  return { split: 'newline', chunks };
}

const isSjisLead = (b: number): boolean => (b >= 0x81 && b <= 0x9f) || (b >= 0xe0 && b <= 0xfc);
const SPACE = 0x20;

/** 全銀で使えない文字。項目のバイト列を見て、最初に見つかった種類を返す。 */
function badCharacter(bytes: Uint8Array): string | undefined {
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    if (isSjisLead(b)) return '全角の文字があります（半角だけが使えます）';
    if (b >= 0x61 && b <= 0x7a) return '英小文字があります（英大文字だけが使えます）';
    if (b >= 0xa7 && b <= 0xaf) return '小さいカナ（ｧ・ｯ・ｬ など）があります（大きいカナで書きます）';
    if (b < SPACE || b === 0x7f) return '制御文字があります';
  }
  return undefined;
}

const isDigits = (bytes: Uint8Array): boolean => bytes.every((b) => b >= 0x30 && b <= 0x39);
const isSpaces = (bytes: Uint8Array): boolean => bytes.every((b) => b === SPACE);

function readField(record: Uint8Array, def: FieldDef, offset: number): ParsedField {
  const slice = record.subarray(offset, offset + def.length);
  const value = decodeText(slice, 'sjis');
  const field: ParsedField = { def, start: offset + 1, value };
  if (slice.length < def.length) {
    field.issue = `レコードが短く、この項目は ${slice.length} バイトしかありません`;
    return field;
  }
  const bad = badCharacter(slice);
  if (bad) {
    field.issue = bad;
    return field;
  }
  // 数字の項目は、省略のときだけ空白を許す（金融機関によっては省略できる項目がある）。
  if (def.type === 'N' && !isDigits(slice) && !isSpaces(slice)) {
    field.issue = '数字の項目に、数字でない文字があります';
    return field;
  }
  if (def.codes) {
    const meaning = def.codes[value];
    if (meaning) field.meaning = meaning;
    else if (!isSpaces(slice)) field.issue = `決まっていない値「${value}」です（${Object.keys(def.codes).filter((k) => k.trim() !== '').join('・')} のどれか）`;
  }
  return field;
}

function readFields(record: Uint8Array, defs: readonly FieldDef[]): ParsedField[] {
  const fields: ParsedField[] = [];
  let offset = 0;
  for (const def of defs) {
    fields.push(readField(record, def, offset));
    offset += def.length;
  }
  return fields;
}

/** 総合振込で識別表示が Y のときは、顧客コード 1・2 を 1 つの EDI 情報として読み直す。 */
function applyEdi(record: Uint8Array, fields: ParsedField[]): ParsedField[] {
  const flag = fields.find((f) => f.def.role === 'identification');
  if (flag?.value !== 'Y') return fields;
  const first = fields.findIndex((f) => f.def.name === '顧客コード1');
  if (first < 0) return fields;
  const edi = readField(record, EDI_FIELD, fields[first].start - 1);
  return [...fields.slice(0, first), edi, ...fields.slice(first + 2)];
}

function numberOf(field: ParsedField | undefined): number | null {
  if (!field || field.issue || !/^\d+$/.test(field.value)) return null;
  return Number(field.value);
}

const fieldByRole = (record: ParsedRecord, role: FieldDef['role']) => record.fields.find((f) => f.def.role === role);

/** データ区分の並び。ヘッダー →（データ）→ トレーラー を繰り返し、最後にエンド。 */
const NEXT: Readonly<Record<RecordKind | 'start', readonly RecordKind[]>> = {
  start: ['header'],
  header: ['data', 'trailer'],
  data: ['data', 'trailer'],
  trailer: ['header', 'end'],
  end: [],
};

const kindList = (kinds: readonly RecordKind[]): string => kinds.map((k) => RECORD_KIND_LABEL[k]).join('か');

export function parseZengin(bytes: Uint8Array): ZenginResult {
  if (bytes.length === 0) return { ok: false, message: 'ファイルが空です。全銀フォーマットのファイルを選んでください。' };
  // EBCDIC の数字「1」は 0xF1。ヘッダーのデータ区分がこれなら EBCDIC のファイル。
  if (bytes[0] === 0xf1) {
    return {
      ok: false,
      message: 'EBCDIC のファイルのようです。このツールは JIS（Shift_JIS）のファイルだけを読めます。JIS で作り直したファイルを選んでください。',
    };
  }

  const { split, chunks } = splitRecords(bytes);
  const records: ParsedRecord[] = [];
  const problems: Problem[] = [];
  const groups: GroupSummary[] = [];
  let format: FormatDef | null = null;
  let group: GroupSummary | null = null;
  let groupData: ParsedRecord[] = [];
  let state = 'start' as RecordKind | 'start';

  const add = (record: ParsedRecord, message: string, field?: string): void => {
    problems.push({ record: record.no, kind: record.kind, field, message });
  };

  for (const [i, chunk] of chunks.entries()) {
    const no = i + 1;
    const kind = DATA_KIND[String.fromCharCode(chunk[0] ?? 0)] ?? null;
    const record: ParsedRecord = { no, kind, byteLength: chunk.length, fields: [], text: decodeText(chunk, 'sjis') };
    records.push(record);

    if (chunk.length !== RECORD_LENGTH) add(record, `長さが ${chunk.length} バイトです。1 件は ${RECORD_LENGTH} バイトです。`);
    if (!kind) {
      add(record, `データ区分が「${String.fromCharCode(chunk[0] ?? 0x20)}」です。1（ヘッダー）・2（データ）・8（トレーラー）・9（エンド）のどれかです。`);
      continue;
    }

    const allowed: readonly RecordKind[] = NEXT[state];
    if (!allowed.includes(kind)) {
      const expected = allowed.length > 0 ? `ここには${kindList(allowed)}が来るはずです` : 'エンドの後にはレコードを置けません';
      add(record, `${RECORD_KIND_LABEL[kind]}・レコードの位置が違います。${expected}。`, 'データ区分');
    }
    state = kind;

    if (kind === 'header') {
      if (group) groups.push(group);
      const typeCode = decodeText(chunk.subarray(1, 3), 'sjis');
      format = formatOfTypeCode(typeCode);
      group = { format, typeCode, headerNo: no, trailerNo: null, dataCount: 0, checks: [] };
      groupData = [];
      if (!format) {
        add(record, `種別コード「${typeCode}」には対応していません。総合振込（21）、給与振込（11）、賞与振込（12）、預金口座振替（91）を読めます。`, '種別コード');
        continue;
      }
    }
    if (!format) continue;

    const defs = format[kind];
    record.fields = kind === 'data' ? applyEdi(chunk, readFields(chunk, defs)) : readFields(chunk, defs);
    for (const field of record.fields) if (field.issue) add(record, field.issue, field.def.name);
    if (kind === 'header' && fieldByRole(record, 'codeKind')?.value === '1') {
      add(record, 'コード区分が 1（EBCDIC）です。このツールは JIS のファイルとして読んでいます。', 'コード区分');
    }

    if (kind === 'data' && group) {
      group.dataCount++;
      groupData.push(record);
    }
    if (kind === 'trailer' && group) {
      group.trailerNo = no;
      checkTrailer(record, group, groupData, problems);
    }
  }

  if (group) groups.push(group);
  const last: RecordKind | 'start' = state;
  if (last !== 'end') {
    const missing = last === 'start' ? 'ヘッダー' : last === 'trailer' ? 'エンド' : 'トレーラーとエンド';
    problems.push({ record: null, message: `ファイルの最後に${missing}・レコードがありません。ファイルが途中で切れていないか確かめてください。` });
  }
  return { ok: true, split, records, problems, groups };
}

function sumAmounts(records: readonly ParsedRecord[]): number {
  return records.reduce((sum, r) => sum + (numberOf(fieldByRole(r, 'amount')) ?? 0), 0);
}

function checkTrailer(trailer: ParsedRecord, group: GroupSummary, data: readonly ParsedRecord[], problems: Problem[]): void {
  const written = (role: FieldDef['role']) => numberOf(fieldByRole(trailer, role));
  const checks: TotalCheck[] = [
    { label: '合計件数', written: written('totalCount'), counted: data.length },
    { label: '合計金額', written: written('totalAmount'), counted: sumAmounts(data) },
  ];

  if (group.format?.id === 'furikae') {
    const resultWritten = ['doneCount', 'doneAmount', 'failCount', 'failAmount'].map((r) => written(r as FieldDef['role']) ?? 0);
    group.furikaeKind = resultWritten.every((v) => v === 0) ? 'request' : 'result';
    if (group.furikaeKind === 'result') {
      const done = data.filter((r) => fieldByRole(r, 'resultCode')?.value === '0');
      const failed = data.filter((r) => fieldByRole(r, 'resultCode')?.value !== '0');
      checks.push(
        { label: '振替済件数', written: written('doneCount'), counted: done.length },
        { label: '振替済金額', written: written('doneAmount'), counted: sumAmounts(done) },
        { label: '振替不能件数', written: written('failCount'), counted: failed.length },
        { label: '振替不能金額', written: written('failAmount'), counted: sumAmounts(failed) },
      );
    }
  }

  group.checks = checks;
  for (const check of checks) {
    if (check.written === null || check.written === check.counted) continue;
    problems.push({
      record: trailer.no,
      kind: 'trailer',
      field: check.label,
      message: `トレーラーの${check.label}は ${check.written.toLocaleString('ja-JP')} ですが、データ・レコードから数えると ${check.counted.toLocaleString('ja-JP')} です。`,
    });
  }
}

/** 知らせを 1 行の文にする。「3 件目（データ）「振込金額」: …」 */
export function describeProblem(problem: Problem): string {
  const where =
    problem.record === null ? 'ファイル全体' : `${problem.record} 件目${problem.kind ? `（${RECORD_KIND_LABEL[problem.kind]}）` : ''}`;
  return `${where}${problem.field ? `「${problem.field}」` : ''}: ${problem.message}`;
}

/**
 * データ・レコードを、表計算ソフトに渡す行にする。先頭は「件」と項目名の行。
 * 種別の違う組が続くときは、項目名の行を組ごとに入れ直す。文字の項目は後ろの空白を落とす。
 */
export function dataRows(result: Extract<ZenginResult, { ok: true }>): string[][] {
  const rows: string[][] = [];
  let names = '';
  for (const record of result.records) {
    if (record.kind !== 'data' || record.fields.length === 0) continue;
    const head = ['件', ...record.fields.map((f) => f.def.name)];
    if (head.join('\t') !== names) {
      rows.push(head);
      names = head.join('\t');
    }
    rows.push([String(record.no), ...record.fields.map((f) => (f.def.type === 'C' ? f.value.trimEnd() : f.value))]);
  }
  return rows;
}
