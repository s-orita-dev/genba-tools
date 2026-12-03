import { optString, tableResult, type OptionValues, type TextResult, type TextTool } from '../types';
import { sjisOf } from '../../lib/sjis/sjis';
import { codePointLabel, splitLines } from '../../lib/text/text';

// よく問題になる文字には名前を付ける。名前は、見つけた人が検索に使える呼び方にする。
const NAMES: Readonly<Record<number, string>> = {
  0x00: 'NUL', 0x09: 'タブ', 0x0b: '垂直タブ', 0x0c: '改ページ', 0x1b: 'エスケープ', 0x7f: 'DEL',
  0x20: '半角スペース', 0xa0: 'ノーブレークスペース', 0xad: 'ソフトハイフン',
  0x200b: 'ゼロ幅スペース', 0x200c: 'ゼロ幅非接合子', 0x200d: 'ゼロ幅接合子', 0x2060: '単語結合子',
  0x200e: '左から右への印', 0x200f: '右から左への印',
  0x202a: '左から右への埋め込み', 0x202b: '右から左への埋め込み', 0x202c: '方向の書式の終わり',
  0x202d: '左から右への上書き', 0x202e: '右から左への上書き',
  0x2066: '左から右への分離', 0x2067: '右から左への分離', 0x2068: '最初の強い方向の分離', 0x2069: '方向の分離の終わり',
  0x2028: '行区切り', 0x2029: '段落区切り', 0x3000: '全角スペース', 0x3164: 'ハングルの埋め字',
  0xfeff: 'BOM（ゼロ幅ノーブレークスペース）', 0xfffd: '置換文字（文字化けの印）',
  0x3099: '結合用の濁点', 0x309a: '結合用の半濁点',
};

type Kind =
  | 'broken'
  | 'control'
  | 'format'
  | 'fullwidth-space'
  | 'space'
  | 'separator'
  | 'variation'
  | 'combining'
  | 'private'
  | 'surrogate-pair'
  | 'hankaku-kana'
  | 'zenkaku-ascii'
  | 'ascii'
  | 'other';

const KIND_LABEL: Readonly<Record<Kind, string>> = {
  broken: '壊れたサロゲート',
  control: '制御文字',
  format: '見えない書式文字',
  'fullwidth-space': '全角空白',
  space: '特殊な空白',
  separator: '行・段落の区切り',
  variation: '異体字セレクタ',
  combining: '結合文字',
  private: '私用領域（外字）',
  'surrogate-pair': 'サロゲートペア',
  'hankaku-kana': '半角カタカナ',
  'zenkaku-ascii': '全角英数記号',
  ascii: '半角英数記号',
  other: '',
};

/** 見えない、または見た目で区別しにくい種類。 */
const INVISIBLE: ReadonlySet<Kind> = new Set(['broken', 'control', 'format', 'fullwidth-space', 'space', 'separator', 'variation', 'combining', 'private']);
/** 空白の類。半角スペースは数が多く、ふつうは問題にならないので含めない。 */
const SPACES: ReadonlySet<Kind> = new Set(['fullwidth-space', 'space']);

function kindOf(char: string, code: number): Kind {
  if (code >= 0xd800 && code <= 0xdfff) return 'broken';
  if (/\p{Cc}/u.test(char)) return 'control';
  if (code === 0x3000) return 'fullwidth-space';
  if (code === 0x3164 || /\p{Cf}/u.test(char)) return 'format';
  if (/[\p{Zl}\p{Zp}]/u.test(char)) return 'separator';
  if (code !== 0x20 && /\p{Zs}/u.test(char)) return 'space';
  if ((code >= 0xfe00 && code <= 0xfe0f) || (code >= 0xe0100 && code <= 0xe01ef)) return 'variation';
  if (/\p{M}/u.test(char)) return 'combining';
  if (/\p{Co}/u.test(char)) return 'private';
  if (code > 0xffff) return 'surrogate-pair';
  if (code >= 0xff61 && code <= 0xff9f) return 'hankaku-kana';
  if (code >= 0xff01 && code <= 0xff5e) return 'zenkaku-ascii';
  if (code < 0x80) return 'ascii';
  return 'other';
}

const hex = (bytes: readonly number[]) => bytes.map((b) => b.toString(16).toUpperCase().padStart(2, '0')).join(' ');

function utf8Bytes(code: number): number[] {
  if (code < 0x80) return [code];
  if (code < 0x800) return [0xc0 | (code >> 6), 0x80 | (code & 0x3f)];
  if (code < 0x10000) return [0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f)];
  return [0xf0 | (code >> 18), 0x80 | ((code >> 12) & 0x3f), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f)];
}

function sjisColumn(char: string, kind: Kind): string {
  if (kind === 'broken') return 'なし';
  const sjis = sjisOf(char);
  if (sjis.status === 'missing') return 'なし';
  return sjis.status === 'altered' ? `${hex(sjis.bytes)}（読み戻すと ${sjis.becomes}）` : hex(sjis.bytes);
}

/** 表に出す文字。見えない文字は空にし、結合文字は点線の丸に付けて見えるようにする。 */
function shown(char: string, kind: Kind): string {
  if (INVISIBLE.has(kind) && kind !== 'combining' && kind !== 'private') return '';
  return kind === 'combining' ? `◌${char}` : char;
}

type Target = 'invisible' | 'space' | 'all';
const MAX_ROWS = 10000;

function run(input: string, options: OptionValues): TextResult {
  const target = optString(options, 'target') as Target;
  // タブは TSV などで普通に使うので、見えない文字としては出さず、空白の類のほうで出す。
  const wanted = (kind: Kind, code: number) =>
    target === 'all' || (target === 'invisible' ? INVISIBLE.has(kind) && code !== 0x09 : SPACES.has(kind) || code === 0x09);

  const rows: string[][] = [];
  const counts = new Map<string, number>();
  let total = 0;
  let found = 0;

  splitLines(input).forEach((line, index) => {
    let column = 0;
    for (const char of line) {
      column++;
      total++;
      const code = char.codePointAt(0) ?? 0;
      const kind = kindOf(char, code);
      if (!wanted(kind, code)) continue;
      found++;
      const name = NAMES[code] ?? '';
      if ((INVISIBLE.has(kind) && code !== 0x09) || SPACES.has(kind) || (code === 0x09 && target === 'space')) {
        const key = name || KIND_LABEL[kind];
        counts.set(key, (counts.get(key) ?? 0) + 1);
      }
      if (rows.length >= MAX_ROWS) continue;
      const utf8 = kind === 'broken' ? '不正' : hex(utf8Bytes(code));
      const utf16 = Array.from({ length: char.length }, (_, i) => char.charCodeAt(i).toString(16).toUpperCase().padStart(4, '0')).join(' ');
      rows.push([String(index + 1), String(column), shown(char, kind), codePointLabel(char), utf8, utf16, sjisColumn(char, kind), KIND_LABEL[kind], name]);
    }
  });

  const notes: string[] = [];
  if (target !== 'all' && found === 0) {
    return { ok: true, output: '見つかりませんでした。', notes: [`${total} 文字を調べました。探している種類の文字はありません。`] };
  }
  if (counts.size > 0) {
    notes.push(`見えない文字や紛らわしい空白が ${[...counts.values()].reduce((a, b) => a + b, 0)} 個あります: ${[...counts].map(([k, n]) => `${k} ${n}`).join('、')}`);
  }
  const warnings = found > MAX_ROWS ? [`${found} 文字のうち、先頭の ${MAX_ROWS} 文字だけを表にしています。`] : [];
  notes.push('列は行の先頭からの文字数です。改行は表に出しません。');
  return tableResult([{ columns: ['行', '列', '文字', 'コードポイント', 'UTF-8', 'UTF-16', 'Shift_JIS', '種類', '名前'], rows }], { warnings, notes });
}

export const tool: TextTool = {
  slug: 'char-inspector',
  name: '見えない文字と似た文字の検出',
  summary: '1 文字ずつ、コードポイント、UTF-8・UTF-16・Shift_JIS のバイト列、種類を表にします。ゼロ幅スペースなどの見えない文字を見つけられます。',
  category: 'text',
  input: { label: '調べる文章', placeholder: 'ここに貼り付けてください' },
  options: [
    {
      kind: 'select',
      id: 'target',
      label: '表にする文字',
      choices: [
        { value: 'invisible', label: '見えない文字と紛らわしい空白だけ' },
        { value: 'space', label: '空白の類だけ（全角スペース、タブ など）' },
        { value: 'all', label: 'すべての文字' },
      ],
      default: 'invisible',
    },
  ],
  output: { label: '文字の一覧', fileName: 'chars.tsv' },
  run,
  entries: [
    {
      slug: 'find-zero-width-space',
      title: 'ゼロ幅スペースなどの見えない文字を探す',
      summary: 'コピーした文字列に紛れたゼロ幅スペース、BOM、制御文字、方向の書式文字の場所を出します。',
      preset: { target: 'invisible' },
    },
    {
      slug: 'find-fullwidth-space',
      title: '全角スペースとタブを探す',
      summary: '全角スペース、タブ、ノーブレークスペースの場所を出します。半角スペースは出しません。',
      preset: { target: 'space' },
    },
    {
      slug: 'show-code-points',
      title: '文字のコードポイントとバイト列を見る',
      summary: '1 文字ずつ、U+ で始まるコードポイントと、UTF-8・UTF-16・Shift_JIS のバイト列を出します。',
      preset: { target: 'all' },
    },
  ],
};
