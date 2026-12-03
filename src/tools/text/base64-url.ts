import Encoding from 'encoding-japanese';
import { optBoolean, optString, type OptionValues, type TextResult, type TextTool } from '../types';

// Base64 と URL エンコードは、どちらも「文字 → バイト列 → 文字」の変換。
// 文字とバイト列の間は、選んだ文字コード（UTF-8 か Shift_JIS）で行う。古いシステムの URL の %82%A0 を読むため。

type Charset = 'utf8' | 'sjis';
type Step<T> = { ok: true; value: T } | { ok: false; message: string };

interface Settings {
  charset: Charset;
  urlSafe: boolean;
  pad: boolean;
  form: boolean;
}

interface Converted {
  output: string;
  notes: string[];
  /** 文字として読めず、16 進で出したとき。 */
  binary?: boolean;
}

// ---- 文字とバイト列 ----

const sjisCache = new Map<string, readonly number[]>();

function sjisBytesOf(char: string): readonly number[] {
  const known = sjisCache.get(char);
  if (known) return known;
  const bytes = Encoding.convert(Encoding.stringToCode(char), { to: 'SJIS', from: 'UNICODE', type: 'array' });
  sjisCache.set(char, bytes);
  return bytes;
}

function textToBytes(text: string, charset: Charset, notes: string[]): Uint8Array {
  if (charset === 'utf8') return new TextEncoder().encode(text);
  const bytes: number[] = [];
  const missing = new Set<string>();
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    if (code < 0x80) {
      bytes.push(code);
      continue;
    }
    const converted = sjisBytesOf(char);
    // Shift_JIS に無い文字は、ライブラリが「?」（0x3F）の 1 バイトにする。
    if (converted.length === 1 && converted[0] === 0x3f) missing.add(char);
    bytes.push(...converted);
  }
  if (missing.size > 0) {
    const list = [...missing].slice(0, 10).join('');
    notes.push(`Shift_JIS に無い文字（${list}${missing.size > 10 ? ' など' : ''}）は「?」にしました。UTF-8 を選ぶと、そのまま変換できます。`);
  }
  return Uint8Array.from(bytes);
}

// タブ・改行以外の制御文字があれば、文章ではない（バイナリ）とみなす。
const CONTROL = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/;

function isSjis(bytes: Uint8Array): boolean {
  return bytes.length === 0 || Encoding.detect(bytes, 'SJIS') === 'SJIS';
}

/** バイト列を文字にする。選んだ文字コードで読めないときは undefined。 */
function bytesToText(bytes: Uint8Array, charset: Charset): string | undefined {
  if (charset === 'utf8') {
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
      return undefined;
    }
  }
  if (!isSjis(bytes)) return undefined;
  return Encoding.convert(bytes, { to: 'UNICODE', from: 'SJIS', type: 'string' });
}

function hexDump(bytes: Uint8Array): string {
  const lines: string[] = [];
  for (let i = 0; i < bytes.length; i += 16) {
    lines.push(Array.from(bytes.subarray(i, i + 16), (b) => b.toString(16).toUpperCase().padStart(2, '0')).join(' '));
  }
  return lines.join('\n');
}

const CHARSET_NAME: Readonly<Record<Charset, string>> = { utf8: 'UTF-8', sjis: 'Shift_JIS' };
const OTHER: Readonly<Record<Charset, Charset>> = { utf8: 'sjis', sjis: 'utf8' };

/** デコードしたバイト列を出す。文章として読めなければ 16 進にして、その旨を知らせる。 */
function showBytes(bytes: Uint8Array, charset: Charset, notes: string[]): Converted {
  const text = bytesToText(bytes, charset);
  if (text !== undefined && !CONTROL.test(text)) return { output: text, notes };
  const other = OTHER[charset];
  const otherText = text === undefined ? bytesToText(bytes, other) : undefined;
  const hint =
    otherText !== undefined && !CONTROL.test(otherText)
      ? `文字コードを ${CHARSET_NAME[other]} にすると、文字として読めるかもしれません。`
      : '画像や圧縮したファイルなど、文字ではないデータのようです。';
  notes.push(`${CHARSET_NAME[charset]} の文章として読めないので、16 進で出しました（${bytes.length} バイト）。${hint}`);
  return { output: hexDump(bytes), notes, binary: true };
}

// ---- Base64 ----

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const VALUE = new Map<string, number>([...Array.from(ALPHABET, (c, i): [string, number] => [c, i]), ['-', 62], ['_', 63]]);

function base64Encode(bytes: Uint8Array, s: Settings): string {
  const alphabet = s.urlSafe ? `${ALPHABET.slice(0, 62)}-_` : ALPHABET;
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const [a = 0, b = 0, c = 0] = [bytes[i], bytes[i + 1], bytes[i + 2]];
    const n = (a << 16) | (b << 8) | c;
    const count = Math.min(3, bytes.length - i) + 1;
    for (let k = 0; k < 4; k++) {
      if (k < count) out += alphabet[(n >> (18 - 6 * k)) & 63];
      else if (s.pad) out += '=';
    }
  }
  return out;
}

function position(text: string, index: number): string {
  const before = text.slice(0, index);
  const line = before.split('\n').length;
  const column = Array.from(before.slice(before.lastIndexOf('\n') + 1)).length + 1;
  return line > 1 ? `${line} 行 ${column} 文字目` : `${column} 文字目`;
}

function base64Decode(input: string, s: Settings): Step<Converted> {
  const notes: string[] = [];
  let text = input;
  const dataUrl = /^\s*data:[^,]*;base64,/i.exec(text);
  if (dataUrl) {
    text = text.slice(dataUrl[0].length);
    notes.push('先頭の「data:…;base64,」を取り除いて読みました。');
  }
  const values: number[] = [];
  let padding = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i] ?? '';
    // メールなどで 76 文字ごとに折り返した Base64 も読めるように、空白と改行は飛ばす。
    if (c === ' ' || c === '\n' || c === '\r' || c === '\t') continue;
    if (c === '=') {
      padding++;
      continue;
    }
    const v = VALUE.get(c);
    if (v === undefined || padding > 0) {
      const what = padding > 0 ? '詰め物（=）の後ろに文字が続いています' : `「${String.fromCodePoint(text.codePointAt(i) ?? 0)}」は Base64 で使わない文字です`;
      return { ok: false, message: `${position(text, i)}: ${what}。Base64 の値だけを貼っているか確かめてください。` };
    }
    values.push(v);
  }
  if (values.length % 4 === 1) {
    return { ok: false, message: 'Base64 の文字の数が合いません（最後の 1 文字が余っています）。途中で切れていないか確かめてください。' };
  }
  const bytes = new Uint8Array(Math.floor((values.length * 6) / 8));
  let buffer = 0;
  let bits = 0;
  let n = 0;
  for (const v of values) {
    buffer = ((buffer << 6) | v) & 0xffffff;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes[n++] = (buffer >> bits) & 0xff;
    }
  }
  return { ok: true, value: showBytes(bytes, s.charset, notes) };
}

// ---- URL エンコード ----

// encodeURIComponent が変えない文字と、フォーム（application/x-www-form-urlencoded）が変えない文字。
const KEEP_COMPONENT = /[A-Za-z0-9\-_.!~*'()]/;
const KEEP_FORM = /[A-Za-z0-9*\-._]/;

function urlEncode(text: string, s: Settings): Converted {
  const notes: string[] = [];
  const keep = s.form ? KEEP_FORM : KEEP_COMPONENT;
  let out = '';
  for (const b of textToBytes(text, s.charset, notes)) {
    const c = String.fromCharCode(b);
    if (s.form && c === ' ') out += '+';
    else if (b < 0x80 && keep.test(c)) out += c;
    else out += `%${b.toString(16).toUpperCase().padStart(2, '0')}`;
  }
  return { output: out, notes };
}

function urlDecode(text: string, s: Settings): Converted {
  const notes: string[] = [];
  const bad: string[] = [];
  let unreadable = false;
  let out = '';
  let pending: number[] = [];

  const flush = () => {
    if (pending.length === 0) return;
    const bytes = Uint8Array.from(pending);
    pending = [];
    const decoded = bytesToText(bytes, s.charset);
    if (decoded !== undefined) {
      out += decoded;
      return;
    }
    unreadable = true;
    out += s.charset === 'utf8' ? new TextDecoder('utf-8').decode(bytes) : Encoding.convert(bytes, { to: 'UNICODE', from: 'SJIS', type: 'string' });
  };

  for (let i = 0; i < text.length; i++) {
    const c = text[i] ?? '';
    const hex = c === '%' ? /^[0-9A-Fa-f]{2}/.exec(text.slice(i + 1, i + 3)) : null;
    if (c === '%' && hex) {
      pending.push(parseInt(hex[0], 16));
      i += 2;
      continue;
    }
    flush();
    const legacy = c === '%' ? /^u([0-9A-Fa-f]{4})/.exec(text.slice(i + 1, i + 6)) : null;
    if (legacy) {
      // JavaScript の古い escape() が出す %uXXXX の形。
      out += String.fromCharCode(parseInt(legacy[1] ?? '0', 16));
      i += 5;
    } else if (c === '%') {
      if (bad.length < 5) bad.push(`${position(text, i)}「${text.slice(i, i + 3)}」`);
      out += c;
    } else {
      out += s.form && c === '+' ? ' ' : c;
    }
  }
  flush();

  if (bad.length > 0) {
    notes.push(`% の後ろが 16 進の 2 桁ではない所があるので、そのまま残しました: ${bad.join('、')}。`);
  }
  if (unreadable) {
    const other = CHARSET_NAME[OTHER[s.charset]];
    notes.push(`${CHARSET_NAME[s.charset]} として読めないバイトがありました（「�」や崩れた文字の所）。古いシステムの URL なら、文字コードを ${other} にしてみてください。`);
  }
  if (/%[0-9A-Fa-f]{2}/.test(out)) {
    notes.push('結果にまだ %XX の形が残っています。二重にエンコードされているかもしれません。結果をもう一度デコードしてください。');
  }
  return { output: out, notes };
}

// ---- ツール ----

type Operation = 'b64-decode' | 'b64-encode' | 'url-decode' | 'url-encode';

function convert(text: string, operation: Operation, s: Settings): Step<Converted> {
  switch (operation) {
    case 'b64-encode': {
      const notes: string[] = [];
      return { ok: true, value: { output: base64Encode(textToBytes(text, s.charset, notes), s), notes } };
    }
    case 'b64-decode':
      return base64Decode(text, s);
    case 'url-encode':
      return { ok: true, value: urlEncode(text, s) };
    case 'url-decode':
      return { ok: true, value: urlDecode(text, s) };
  }
}

function run(input: string, options: OptionValues): TextResult {
  const operation = optString(options, 'operation') as Operation;
  const settings: Settings = {
    charset: optString(options, 'charset') === 'sjis' ? 'sjis' : 'utf8',
    urlSafe: optString(options, 'base64Kind') === 'url',
    pad: optBoolean(options, 'pad'),
    form: optString(options, 'urlKind') === 'form',
  };
  if (input === '') return { ok: true, output: '' };

  if (!optBoolean(options, 'perLine')) {
    const result = convert(input, operation, settings);
    return result.ok ? { ok: true, output: result.value.output, notes: result.value.notes } : result;
  }

  // 1 行ずつ: 結果は入力と同じ行に出す。読めない行にも 1 行を出して、行がずれないようにする。
  const notes: string[] = [];
  const lines = input.split(/\r?\n/).map((line, i) => {
    if (line.trim() === '') return '';
    const result = convert(operation.endsWith('decode') ? line.trim() : line, operation, settings);
    if (!result.ok) {
      notes.push(`${i + 1} 行目: ${result.message}`);
      return '（読めません）';
    }
    for (const note of result.value.notes) notes.push(`${i + 1} 行目: ${note}`);
    const { output, binary } = result.value;
    if (binary) return output.replace(/\n/g, ' ');
    if (!/[\r\n]/.test(output)) return output;
    // 結果に改行があると、その後ろの行がずれる。\n と書いて 1 行に収める。
    notes.push(`${i + 1} 行目: 結果に改行が入っているので、\\n と書いて 1 行に収めました。`);
    return output.replace(/\r?\n/g, '\\n');
  });
  return { ok: true, output: lines.join('\n'), notes };
}

export const tool: TextTool = {
  slug: 'base64-url',
  name: 'Base64 と URL エンコードの変換',
  summary:
    'Base64（標準と URL 安全）と URL エンコード（%E3%81%82 の形）を、エンコードもデコードもします。文字コードは UTF-8 と Shift_JIS を選べます。文字でないデータは 16 進で出します。',
  category: 'dev',
  input: { label: '変換する文字', placeholder: '44GT44KT44Gr44Gh44Gv\n%E6%97%A5%E6%9C%AC%E8%AA%9E' },
  options: [
    {
      kind: 'select',
      id: 'operation',
      label: '変換',
      choices: [
        { value: 'b64-decode', label: 'Base64 を戻す（デコード）' },
        { value: 'b64-encode', label: 'Base64 にする（エンコード）' },
        { value: 'url-decode', label: 'URL エンコードを戻す（デコード）' },
        { value: 'url-encode', label: 'URL エンコードする' },
      ],
      default: 'b64-decode',
    },
    {
      kind: 'select',
      id: 'charset',
      label: '文字コード',
      choices: [
        { value: 'utf8', label: 'UTF-8' },
        { value: 'sjis', label: 'Shift_JIS' },
      ],
      default: 'utf8',
    },
    {
      kind: 'select',
      id: 'base64Kind',
      label: 'Base64 の文字',
      choices: [
        { value: 'standard', label: '標準（+ と /）' },
        { value: 'url', label: 'URL 安全（- と _）' },
      ],
      default: 'standard',
      note: 'エンコードのときに使います。戻すときは、どちらの文字も読みます。',
    },
    {
      kind: 'select',
      id: 'urlKind',
      label: 'URL エンコードの形',
      choices: [
        { value: 'component', label: 'URI の形（空白は %20）' },
        { value: 'form', label: 'フォームの形（空白は +）' },
      ],
      default: 'component',
      note: 'URI の形は、JavaScript の encodeURIComponent と同じです。',
    },
    { kind: 'checkbox', id: 'pad', label: 'Base64 の後ろに詰め物（=）を付ける', default: true },
    { kind: 'checkbox', id: 'perLine', label: '1 行ずつ変換する', default: false },
  ],
  output: { label: '変換した結果', fileName: 'converted.txt' },
  run,
  entries: [
    {
      slug: 'base64-decode',
      title: 'Base64 をデコードして文字に戻す',
      summary: 'Base64 の文字列を UTF-8 の文章に戻します。改行で折り返した Base64 や data URL も読めます。文字でないデータは 16 進で出します。',
      preset: { operation: 'b64-decode', charset: 'utf8' },
    },
    {
      slug: 'url-decode',
      title: 'URL の %E3%81%82 を日本語に戻す',
      summary: 'URL エンコードされた日本語を、1 行ずつ読める文字に戻します。アクセスログの URL をまとめて貼れます。',
      preset: { operation: 'url-decode', charset: 'utf8', urlKind: 'component', perLine: true },
    },
    {
      slug: 'url-decode-sjis',
      title: 'Shift_JIS の URL エンコード（%82%A0）を戻す',
      summary: '古いシステムの URL やフォームの値にある %82%A0 の形を、Shift_JIS として読んで日本語に戻します。+ は空白にします。',
      preset: { operation: 'url-decode', charset: 'sjis', urlKind: 'form', perLine: true },
    },
    {
      slug: 'base64url-encode',
      title: '文字を Base64URL にエンコードする',
      summary: '- と _ を使う URL 安全な Base64 にし、後ろの = を付けません。JWT や URL のパラメーターに入れる値を作るときに使います。',
      preset: { operation: 'b64-encode', charset: 'utf8', base64Kind: 'url', pad: false },
    },
  ],
};
