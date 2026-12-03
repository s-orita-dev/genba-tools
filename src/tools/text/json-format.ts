import { optBoolean, optString, type OptionValues, type TextResult, type TextTool } from '../types';

// JSON.parse と JSON.stringify を通すと、12345678901234567890 は 12345678901234567000 に、1.0 は 1 に変わる。
// 設定ファイルや API の応答を整形するだけで値が変わるのは困るので、字句を自分で読み、数値と文字列は書かれたとおりに出す。

type JsonNode =
  | { kind: 'object'; members: Member[] }
  | { kind: 'array'; items: JsonNode[] }
  /** 文字列・数値・true・false・null。text は入力に書かれたとおりの字句。 */
  | { kind: 'scalar'; text: string };

interface Member {
  /** 引用符を含む、書かれたとおりのキー。 */
  raw: string;
  /** エスケープを戻したキー。並べ替えと重複の検査に使う。 */
  name: string;
  value: JsonNode;
}

/** 読めなかった場所と理由。parse の中だけで投げ、run で文言にする。 */
class JsonSyntaxError {
  constructor(
    readonly pos: number,
    readonly reason: string,
  ) {}
}

// 入れ子が深すぎると、再帰で呼び出しの上限を超える。実用の JSON はここまで深くならない。
const MAX_DEPTH = 500;
const MAX_NOTES = 20;
const MAX_SAFE = 9007199254740991n;

const NUMBER = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;
const IDENTIFIER = /[A-Za-z_$][\w$]*/y;
const isWs = (c: string | undefined) => c === ' ' || c === '\t' || c === '\n' || c === '\r';

const HINT = {
  trailingComma: '最後の要素の後ろにカンマ（,）があります（末尾のカンマ）。JSON では使えないので、そのカンマを消してください。',
  singleQuote: '文字列がシングルクォート（\'）で囲まれています。JSON ではダブルクォート（"）で囲んでください。',
  comment: 'コメント（// や /* */）があります。JSON にはコメントを書けないので、消してください。',
  unquotedKey: 'キーが引用符で囲まれていません。"キー名" のようにダブルクォートで囲んでください。',
  missingComma: '値と値の間のカンマ（,）が抜けています。',
  unexpectedEnd: '途中で終わっています。閉じかっこ（} や ]）が足りないか、文字列の引用符が閉じていません。',
} as const;

// JavaScript や Python の書き方で、JSON では使えない値。
const FOREIGN_WORDS: Readonly<Record<string, string>> = {
  True: 'True は Python の書き方です。JSON では true と小文字で書いてください。',
  False: 'False は Python の書き方です。JSON では false と小文字で書いてください。',
  None: 'None は Python の書き方です。JSON では null と書いてください。',
  undefined: 'undefined は JSON では使えません。null にするか、その項目を消してください。',
  NaN: 'NaN は JSON では使えません。null か文字列にしてください。',
  Infinity: 'Infinity は JSON では使えません。null か文字列にしてください。',
};

class Parser {
  pos = 0;
  readonly duplicates: { pos: number; firstPos: number; name: string }[] = [];
  readonly bigIntegers: string[] = [];

  constructor(private readonly text: string) {}

  parseDocument(): JsonNode {
    this.skipWs();
    const node = this.parseValue(0);
    this.skipWs();
    if (this.pos < this.text.length) {
      throw new JsonSyntaxError(
        this.pos,
        'JSON の後ろに余分な文字があります。JSON を 2 つ以上つなげて貼っていないか確かめてください。1 行に 1 つの JSON（JSON Lines）なら、1 行ずつ貼ってください。',
      );
    }
    return node;
  }

  private skipWs(): void {
    const { text } = this;
    while (this.pos < text.length) {
      const c = text[this.pos];
      if (isWs(c)) {
        this.pos++;
      } else if (c === '/' && (text[this.pos + 1] === '/' || text[this.pos + 1] === '*')) {
        throw new JsonSyntaxError(this.pos, HINT.comment);
      } else if (c === '　' || c === ' ') {
        throw new JsonSyntaxError(this.pos, '全角スペースか、改行しない空白（NBSP）があります。半角のスペースにしてください。');
      } else {
        return;
      }
    }
  }

  private parseValue(depth: number): JsonNode {
    if (depth > MAX_DEPTH) throw new JsonSyntaxError(this.pos, `入れ子が深すぎます。${MAX_DEPTH} 段までを読めます。`);
    const c = this.text[this.pos];
    if (c === undefined) throw new JsonSyntaxError(this.pos, HINT.unexpectedEnd);
    if (c === '{') return this.parseObject(depth);
    if (c === '[') return this.parseArray(depth);
    if (c === '"') return { kind: 'scalar', text: this.parseString().raw };
    if (c === '-' || (c >= '0' && c <= '9')) return { kind: 'scalar', text: this.parseNumber() };
    if (c === "'") throw new JsonSyntaxError(this.pos, HINT.singleQuote);
    if (c === '+') throw new JsonSyntaxError(this.pos, '数値の前に + は付けられません。+ を消してください。');
    if (c === '.') throw new JsonSyntaxError(this.pos, '小数は 0.5 のように、0 から書いてください。');
    IDENTIFIER.lastIndex = this.pos;
    const word = IDENTIFIER.exec(this.text)?.[0];
    if (word === 'true' || word === 'false' || word === 'null') {
      this.pos += word.length;
      return { kind: 'scalar', text: word };
    }
    if (word !== undefined) {
      throw new JsonSyntaxError(
        this.pos,
        FOREIGN_WORDS[word] ?? `「${word}」は JSON の値として読めません。文字列ならダブルクォート（"）で囲んでください。`,
      );
    }
    throw new JsonSyntaxError(this.pos, `「${c}」は値の始まりとして読めません。値（文字列、数値、{ }、[ ] など）を書いてください。`);
  }

  private parseObject(depth: number): JsonNode {
    this.pos++; // {
    const members: Member[] = [];
    const seen = new Map<string, number>();
    this.skipWs();
    if (this.text[this.pos] === '}') {
      this.pos++;
      return { kind: 'object', members };
    }
    for (;;) {
      this.skipWs();
      const keyPos = this.pos;
      const c = this.text[this.pos];
      if (c !== '"') {
        if (c === '}' && members.length > 0) throw new JsonSyntaxError(this.pos, HINT.trailingComma);
        if (c === "'") throw new JsonSyntaxError(this.pos, HINT.singleQuote);
        if (c === undefined) throw new JsonSyntaxError(this.pos, HINT.unexpectedEnd);
        if (/[A-Za-z_$\d]/.test(c)) throw new JsonSyntaxError(this.pos, HINT.unquotedKey);
        throw new JsonSyntaxError(this.pos, `キーがありません。"キー名": 値 の形で書いてください。`);
      }
      const key = this.parseString();
      this.skipWs();
      if (this.text[this.pos] !== ':') {
        if (this.text[this.pos] === undefined) throw new JsonSyntaxError(this.pos, HINT.unexpectedEnd);
        throw new JsonSyntaxError(this.pos, 'キーの後ろにコロン（:）がありません。"キー名": 値 の形で書いてください。');
      }
      this.pos++;
      this.skipWs();
      const value = this.parseValue(depth + 1);
      const first = seen.get(key.name);
      if (first === undefined) seen.set(key.name, keyPos);
      else this.duplicates.push({ pos: keyPos, firstPos: first, name: key.name });
      members.push({ raw: key.raw, name: key.name, value });
      this.skipWs();
      const next = this.text[this.pos];
      if (next === ',') {
        this.pos++;
        continue;
      }
      if (next === '}') {
        this.pos++;
        return { kind: 'object', members };
      }
      this.throwAfterValue(next, '}');
    }
  }

  private parseArray(depth: number): JsonNode {
    this.pos++; // [
    const items: JsonNode[] = [];
    this.skipWs();
    if (this.text[this.pos] === ']') {
      this.pos++;
      return { kind: 'array', items };
    }
    for (;;) {
      this.skipWs();
      if (this.text[this.pos] === ']' && items.length > 0) throw new JsonSyntaxError(this.pos, HINT.trailingComma);
      if (this.text[this.pos] === ',') throw new JsonSyntaxError(this.pos, 'カンマ（,）が続いています。間の値が抜けていないか確かめてください。');
      items.push(this.parseValue(depth + 1));
      this.skipWs();
      const next = this.text[this.pos];
      if (next === ',') {
        this.pos++;
        continue;
      }
      if (next === ']') {
        this.pos++;
        return { kind: 'array', items };
      }
      this.throwAfterValue(next, ']');
    }
  }

  private throwAfterValue(next: string | undefined, close: '}' | ']'): never {
    if (next === undefined) throw new JsonSyntaxError(this.pos, HINT.unexpectedEnd);
    if (next === '"' || next === "'" || next === '{' || next === '[' || /[\w-]/.test(next)) {
      throw new JsonSyntaxError(this.pos, HINT.missingComma);
    }
    const other = close === '}' ? ']' : '}';
    if (next === other) {
      throw new JsonSyntaxError(this.pos, `閉じかっこが合っていません。ここは ${close} で閉じる所ですが、${other} があります。`);
    }
    throw new JsonSyntaxError(this.pos, `値の後ろにはカンマ（,）か ${close} が要ります。「${next}」は置けません。`);
  }

  private parseString(): { raw: string; name: string } {
    const { text } = this;
    const start = this.pos;
    let i = start + 1;
    let escaped = false;
    for (;;) {
      const code = text.charCodeAt(i);
      if (Number.isNaN(code)) throw new JsonSyntaxError(start, '文字列の引用符（"）が閉じていません。');
      if (code === 0x22) break; // "
      if (code === 0x0a || code === 0x0d) {
        throw new JsonSyntaxError(i, '文字列が閉じないまま改行しています。閉じる " が抜けているか、文字列の中の改行は \\n と書いてください。');
      }
      if (code < 0x20) throw new JsonSyntaxError(i, '文字列の中にタブなどの制御文字がそのまま入っています。タブは \\t と書いてください。');
      if (code === 0x5c) {
        escaped = true;
        const e = text[i + 1];
        if (e === 'u') {
          if (!/^[0-9a-fA-F]{4}$/.test(text.slice(i + 2, i + 6))) {
            throw new JsonSyntaxError(i, '\\u の後ろには 16 進の 4 桁（\\u3042 など）が要ります。');
          }
          i += 6;
          continue;
        }
        if (e === undefined || !'"\\/bfnrt'.includes(e)) {
          throw new JsonSyntaxError(i, `「\\${e ?? ''}」は JSON のエスケープにありません。\\ そのものは \\\\ と書いてください（Windows のパスなど）。`);
        }
        i += 2;
        continue;
      }
      i++;
    }
    this.pos = i + 1;
    const raw = text.slice(start, this.pos);
    // 中身は上で確かめたので、エスケープを戻すのは JSON.parse に任せてよい。
    return { raw, name: escaped ? (JSON.parse(raw) as string) : raw.slice(1, -1) };
  }

  private parseNumber(): string {
    NUMBER.lastIndex = this.pos;
    const match = NUMBER.exec(this.text)?.[0];
    const after = match === undefined ? undefined : this.text[this.pos + match.length];
    if (match === undefined || match === '-') {
      const word = /^-[A-Za-z]+/.exec(this.text.slice(this.pos, this.pos + 10))?.[0];
      throw new JsonSyntaxError(this.pos, word === '-Infinity' ? (FOREIGN_WORDS.Infinity ?? '') : '- の後ろに数字がありません。');
    }
    if (after !== undefined && /[\d]/.test(after) && /^-?0$/.test(match)) {
      throw new JsonSyntaxError(this.pos, '数値の先頭に 0 は付けられません（01 など）。0 を消すか、文字列にしてください。');
    }
    if (after === '.' || after === 'e' || after === 'E') {
      throw new JsonSyntaxError(this.pos + match.length, '数値の書き方が正しくありません。小数点や指数の後ろに数字が要ります。');
    }
    this.pos += match.length;
    if (/^-?\d{16,}$/.test(match)) {
      const value = BigInt(match);
      if (value > MAX_SAFE || value < -MAX_SAFE) this.bigIntegers.push(match);
    }
    return match;
  }
}

function sortMembers(members: readonly Member[]): Member[] {
  // 文字コードの順。端末の言語の設定で順番が変わらないように、localeCompare は使わない。
  return [...members].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

function print(node: JsonNode, unit: string | null, sortKeys: boolean): string {
  const out: string[] = [];
  const write = (n: JsonNode, level: number): void => {
    if (n.kind === 'scalar') {
      out.push(n.text);
      return;
    }
    const [open, close] = n.kind === 'object' ? ['{', '}'] : ['[', ']'];
    const children: readonly (Member | JsonNode)[] = n.kind === 'object' ? (sortKeys ? sortMembers(n.members) : n.members) : n.items;
    if (children.length === 0) {
      out.push(open + close);
      return;
    }
    out.push(open);
    const inner = unit === null ? '' : `\n${unit.repeat(level + 1)}`;
    children.forEach((child, i) => {
      if (i > 0) out.push(',');
      out.push(inner);
      if ('raw' in child) {
        out.push(child.raw, unit === null ? ':' : ': ');
        write(child.value, level + 1);
      } else {
        write(child, level + 1);
      }
    });
    if (unit !== null) out.push(`\n${unit.repeat(level)}`);
    out.push(close);
  };
  write(node, 0);
  return out.join('');
}

/** 位置から「何行目の何文字目」を出す。文字はコードポイントで数える（絵文字も 1 文字）。 */
function locate(text: string, pos: number): { line: number; column: number; lineText: string } {
  let line = 1;
  let lineStart = 0;
  for (let i = text.indexOf('\n'); i !== -1 && i < pos; i = text.indexOf('\n', i + 1)) {
    line++;
    lineStart = i + 1;
  }
  const lineEnd = text.indexOf('\n', lineStart);
  const lineText = text.slice(lineStart, lineEnd === -1 ? text.length : lineEnd).replace(/\r$/, '');
  return { line, column: Array.from(text.slice(lineStart, pos)).length + 1, lineText };
}

/** 長い行（1 行に詰めた JSON など）は、読めなかった所の前後だけを見せる。 */
function snippet(lineText: string, column: number): string {
  const chars = Array.from(lineText);
  if (chars.length <= 80) return lineText.trim();
  const from = Math.max(0, column - 40);
  const to = Math.min(chars.length, column + 40);
  return `${from > 0 ? '…' : ''}${chars.slice(from, to).join('')}${to < chars.length ? '…' : ''}`;
}

function lineOf(text: string, pos: number): number {
  let line = 1;
  for (let i = text.indexOf('\n'); i !== -1 && i < pos; i = text.indexOf('\n', i + 1)) line++;
  return line;
}

const INDENTS: Readonly<Record<string, string>> = { '2': '  ', '4': '    ', tab: '\t' };

function run(input: string, options: OptionValues): TextResult {
  const notes: string[] = [];
  let text = input;
  if (text.startsWith('﻿')) {
    text = text.slice(1);
    notes.push('先頭の BOM（目に見えない印）を取り除きました。');
  }
  if (text.trim() === '') return { ok: true, output: '' };

  const parser = new Parser(text);
  let root: JsonNode;
  try {
    root = parser.parseDocument();
  } catch (error) {
    if (!(error instanceof JsonSyntaxError)) throw error;
    const { line, column, lineText } = locate(text, error.pos);
    return {
      ok: false,
      message: `${line} 行 ${column} 文字目で JSON として読めなくなりました。${error.reason} 該当の行: ${snippet(lineText, column)}`,
    };
  }

  const minify = optString(options, 'mode') === 'minify';
  const unit = minify ? null : (INDENTS[optString(options, 'indent')] ?? '  ');
  const output = print(root, unit, optBoolean(options, 'sortKeys'));

  for (const dup of parser.duplicates.slice(0, MAX_NOTES)) {
    notes.push(
      `${lineOf(text, dup.pos)} 行目: キー "${dup.name}" が同じオブジェクトの中で重複しています（最初は ${lineOf(text, dup.firstPos)} 行目）。読み込むプログラムの多くは、後の値を使います。`,
    );
  }
  if (parser.duplicates.length > MAX_NOTES) notes.push(`重複したキーは、ほかに ${parser.duplicates.length - MAX_NOTES} か所あります。`);
  if (parser.bigIntegers.length > 0) {
    notes.push(
      `2^53 を超える整数が ${parser.bigIntegers.length} 個あります（${parser.bigIntegers[0]} など）。表記はそのまま残しました。JavaScript の JSON.parse で読むと値が変わるので、ID などは文字列にすることを勧めます。`,
    );
  }
  if (root.kind === 'scalar' && /^"\s*[{[]/.test(root.text)) {
    notes.push('文字列の中に JSON が入っています（二重にエンコードされた JSON）。中身を整形するには、外側の引用符とエスケープを外して貼ってください。');
  }
  return { ok: true, output, notes };
}

export const tool: TextTool = {
  slug: 'json-format',
  name: 'JSON の整形と検査',
  summary:
    'JSON を字下げして読みやすくする、1 行に詰める、キーを並べ替えます。間違いがあるときは、行と文字の位置と、よくある原因を知らせます。大きな整数や 1.0 のような数値の書き方は変えません。',
  category: 'dev',
  input: { label: 'JSON', placeholder: '{"id": 12345678901234567890, "name": "現場", "price": 1.0}' },
  options: [
    {
      kind: 'select',
      id: 'mode',
      label: '出し方',
      choices: [
        { value: 'pretty', label: '字下げして整形する' },
        { value: 'minify', label: '1 行に詰める' },
      ],
      default: 'pretty',
    },
    {
      kind: 'select',
      id: 'indent',
      label: '字下げ',
      choices: [
        { value: '2', label: '空白 2 つ' },
        { value: '4', label: '空白 4 つ' },
        { value: 'tab', label: 'タブ' },
      ],
      default: '2',
      note: '1 行に詰めるときは使いません。',
    },
    { kind: 'checkbox', id: 'sortKeys', label: 'キーを文字コードの順に並べ替える', default: false },
  ],
  output: { label: '整形した JSON', fileName: 'formatted.json' },
  run,
  entries: [
    {
      slug: 'pretty',
      title: 'JSON を整形して読みやすくする',
      summary: '1 行に詰まった API の応答やログの JSON を、空白 2 つで字下げして出します。間違いがあれば、その行と原因を知らせます。',
      preset: { mode: 'pretty', indent: '2', sortKeys: false },
    },
    {
      slug: 'minify',
      title: 'JSON を 1 行に圧縮する',
      summary: '改行と空白を取り除いて 1 行にします。curl の引数や環境変数に入れるときに使います。',
      preset: { mode: 'minify', sortKeys: false },
    },
    {
      slug: 'sort-keys',
      title: 'JSON のキーを並べ替えて差分を比べる',
      summary: 'すべての階層のキーを文字コードの順に並べ替えて整形します。2 つの JSON の差分を取る前にそろえると、並び順の違いが差分に出ません。',
      preset: { mode: 'pretty', indent: '2', sortKeys: true },
    },
  ],
};
