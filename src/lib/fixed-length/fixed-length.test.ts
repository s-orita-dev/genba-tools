import Encoding from 'encoding-japanese';
import { describe, expect, it } from 'vitest';
import {
  checkDefinition,
  compose,
  decompose,
  formatDefinition,
  parseDefinition,
  parseDelimited,
  textWidth,
  toDelimited,
  type FieldDef,
} from './fixed-length';

const EMPLOYEE: FieldDef[] = [
  { name: '社員番号', length: 6, align: 'right', pad: '0' },
  { name: '氏名', length: 10, align: 'left', pad: ' ' },
  { name: 'カナ', length: 10, align: 'left', pad: ' ' },
  { name: '部署', length: 4, align: 'left', pad: ' ' },
];

/** Shift_JIS にしたときのバイト数を、ライブラリで直接数える。textWidth の答え合わせに使う。 */
function sjisBytes(text: string): number {
  return Encoding.convert(Encoding.stringToCode(text), { to: 'SJIS', from: 'UNICODE', type: 'array' }).length;
}

describe('textWidth', () => {
  it('Shift_JIS では、半角英数字と半角カナは 1 バイト、全角は 2 バイトで数える', () => {
    for (const text of ['ABC123', 'ﾔﾏﾀﾞﾀﾛｳ', '山田太郎', '①Ⅱ㈱', 'ｱｲｳ漢字abc']) {
      expect(textWidth(text, 'sjis')).toBe(sjisBytes(text));
    }
    expect(textWidth('ﾔﾏﾀﾞﾀﾛｳ', 'sjis')).toBe(7);
    expect(textWidth('山田太郎', 'sjis')).toBe(8);
  });

  it('文字数では、全角もサロゲートペアも 1 文字で数える', () => {
    expect(textWidth('山田𠮷子', 'char')).toBe(4);
  });
});

describe('decompose', () => {
  it('全角と半角カナが混ざる行を、Shift_JIS のバイト数で項目に分け、埋め文字を取り除く', () => {
    const line = '000123山田太郎  ﾔﾏﾀﾞﾀﾛｳ   総務';
    expect(textWidth(line, 'sjis')).toBe(30);
    const { records, recordLength, problemCount } = decompose(`${line}\r\n`, EMPLOYEE, { unit: 'sjis', separator: 'newline' });
    expect(recordLength).toBe(30);
    expect(problemCount).toBe(0);
    expect(records).toHaveLength(1);
    expect(records[0].cells.map((c) => c.value)).toEqual(['123', '山田太郎', 'ﾔﾏﾀﾞﾀﾛｳ', '総務']);
    expect(records[0].cells.map((c) => c.raw)).toEqual(['000123', '山田太郎  ', 'ﾔﾏﾀﾞﾀﾛｳ   ', '総務']);
  });

  it('全角文字の途中で項目が切れる所を知らせ、その文字はどちらの項目にも入れない', () => {
    const defs: FieldDef[] = [
      { name: 'A', length: 3, align: 'left', pad: ' ' },
      { name: 'B', length: 3, align: 'left', pad: ' ' },
    ];
    const { records } = decompose('あいう', defs, { unit: 'sjis', separator: 'newline' });
    const [a, b] = records[0].cells;
    expect(a.raw).toBe('あ');
    expect(a.issue).toContain('全角文字「い」');
    expect(a.issue).toContain('3 バイト目');
    expect(b.raw).toBe('う');
    expect(b.issue).toBeNull();
    expect(records[0].issues).toContain('全角文字の途中で切れる項目があります。定義の長さを確かめてください。');
  });

  it('定義より短い行と長い行を知らせ、はみ出した文字を返す', () => {
    const { records, problemCount } = decompose('000001鈴木\n000002佐藤花子  ｻﾄｳﾊﾅｺ    営業XYZ\n', EMPLOYEE, {
      unit: 'sjis',
      separator: 'newline',
    });
    expect(problemCount).toBe(2);
    expect(records[0].length).toBe(10);
    expect(records[0].issues[0]).toBe('長さが 10 バイトで、定義の合計（30 バイト）より 20 バイト短いです。');
    expect(records[0].cells.map((c) => c.issue)).toEqual([
      null,
      '行が短く、この項目は途中までです。',
      '行が短く、この項目がありません。',
      '行が短く、この項目がありません。',
    ]);
    expect(records[1].issues[0]).toContain('3 バイト長い');
    expect(records[1].rest).toBe('XYZ');
  });

  it('文字数で数える設定では、全角も 1 文字として区切る', () => {
    const defs: FieldDef[] = [
      { name: '氏名', length: 4, align: 'left', pad: '　' },
      { name: '県', length: 3, align: 'left', pad: '　' },
    ];
    const { records, problemCount } = decompose('山田　　東京都', defs, { unit: 'char', separator: 'newline' });
    expect(problemCount).toBe(0);
    expect(records[0].cells.map((c) => c.value)).toEqual(['山田', '東京都']);
  });

  it('改行の無いデータを、定義の合計の長さごとに区切る', () => {
    const defs: FieldDef[] = [
      { name: 'コード', length: 2, align: 'left', pad: ' ' },
      { name: '名前', length: 4, align: 'left', pad: ' ' },
    ];
    const { records } = decompose('01ｱｲｳｴ02漢字03ｶﾅ  ', defs, { unit: 'sjis', separator: 'none' });
    expect(records.map((r) => r.cells.map((c) => c.value))).toEqual([
      ['01', 'ｱｲｳｴ'],
      ['02', '漢字'],
      ['03', 'ｶﾅ'],
    ]);
    expect(records.every((r) => r.issues.length === 0)).toBe(true);
  });

  it('改行の無いデータで、件の境目で全角文字が切れたら知らせる', () => {
    const defs: FieldDef[] = [{ name: 'X', length: 3, align: 'left', pad: ' ' }];
    // a(1) あ(2) | い(2) 漢(2) … 2 件目の終わり（6 バイト目）で「漢」が切れる。
    const { records } = decompose('aあい漢', defs, { unit: 'sjis', separator: 'none' });
    expect(records).toHaveLength(2);
    expect(records[0].cells[0].raw).toBe('aあ');
    expect(records[0].issues).toEqual([]);
    expect(records[1].cells[0].raw).toBe('い');
    expect(records[1].issues).toContain('全角文字「漢」が、この件の終わりで切れています。');
  });

  it('Shift_JIS で表せない文字を知らせる', () => {
    const defs: FieldDef[] = [{ name: 'X', length: 4, align: 'left', pad: ' ' }];
    const { records } = decompose('😀ab', defs, { unit: 'sjis', separator: 'newline' });
    expect(records[0].issues.join('')).toContain('Shift_JIS で表せない文字があります: 😀');
  });

  it('空の入力は 0 件', () => {
    expect(decompose('', EMPLOYEE, { unit: 'sjis', separator: 'newline' }).records).toEqual([]);
    expect(decompose('', EMPLOYEE, { unit: 'sjis', separator: 'none' }).records).toEqual([]);
  });
});

describe('定義のテキスト', () => {
  it('「名前,長さ,寄せ,埋め文字」を読み、書き出したものを読み直すと同じになる', () => {
    const parsed = parseDefinition('社員番号,6,右,0\n氏名,10,左,空白\n\n# コメント\nカナ\t10\t左\n部署,4');
    expect(parsed).toEqual({
      ok: true,
      value: [
        { name: '社員番号', length: 6, align: 'right', pad: '0' },
        { name: '氏名', length: 10, align: 'left', pad: ' ' },
        { name: 'カナ', length: 10, align: 'left', pad: ' ' },
        { name: '部署', length: 4, align: 'left', pad: ' ' },
      ],
    });
    if (!parsed.ok) return;
    expect(formatDefinition(parsed.value)).toBe('社員番号,6,右,0\n氏名,10,左,空白\nカナ,10,左,空白\n部署,4,左,空白');
    expect(parseDefinition(formatDefinition(parsed.value))).toEqual(parsed);
  });

  it('読めない行は、行の番号を付けて全部知らせる', () => {
    const parsed = parseDefinition('氏名,十,左\n部署,4,中央\nだめ');
    expect(parsed).toEqual({
      ok: false,
      errors: [
        '1 行目の長さ「十」は、1 以上の整数にしてください。',
        '2 行目の寄せ「中央」は、「左」か「右」にしてください。',
        '3 行目は「名前,長さ,寄せ,埋め文字」の形になっていません。',
      ],
    });
  });

  it('埋め文字が 1 バイトでない定義は、バイト数で数えるときだけ誤りにする', () => {
    const defs: FieldDef[] = [{ name: '氏名', length: 10, align: 'left', pad: '　' }];
    expect(checkDefinition(defs, 'sjis')).toEqual(['1 番目の項目「氏名」の埋め文字は 1 バイトの文字（半角）にしてください。']);
    expect(checkDefinition(defs, 'char')).toEqual([]);
    expect(checkDefinition([], 'sjis')).toHaveLength(1);
  });
});

describe('parseDelimited', () => {
  it('引用符で囲んだ値の中の区切り文字・改行・二重の引用符を扱う', () => {
    expect(parseDelimited('a,"b,c","d""e"\r\n"複数\n行",,x\n', ',')).toEqual([
      ['a', 'b,c', 'd"e'],
      ['複数\n行', '', 'x'],
    ]);
    expect(parseDelimited('a\tb\n1\t2', '\t')).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]);
    expect(parseDelimited('', ',')).toEqual([]);
  });
});

describe('compose', () => {
  it('寄せと埋め文字に従って固定長にし、分解すると元の値に戻る', () => {
    const rows = [
      ['123', '山田太郎', 'ﾔﾏﾀﾞﾀﾛｳ', '総務'],
      ['45', '佐藤', 'ｻﾄｳ', 'IT'],
    ];
    const built = compose(rows, EMPLOYEE, { unit: 'sjis', newline: '\r\n' });
    expect(built).toEqual({
      ok: true,
      value: '000123山田太郎  ﾔﾏﾀﾞﾀﾛｳ   総務\r\n000045佐藤      ｻﾄｳ       IT  \r\n',
    });
    if (!built.ok) return;
    const { records, problemCount } = decompose(built.value, EMPLOYEE, { unit: 'sjis', separator: 'newline' });
    expect(problemCount).toBe(0);
    expect(records.map((r) => r.cells.map((c) => c.value))).toEqual(rows);
  });

  it('改行を入れない設定では、件をそのままつなぐ', () => {
    const defs: FieldDef[] = [{ name: 'X', length: 3, align: 'right', pad: ' ' }];
    expect(compose([['1'], ['22']], defs, { unit: 'sjis', newline: '' })).toEqual({ ok: true, value: '  1 22' });
  });

  it('長さを超える値と、項目の数が合わない行は、作らずに全部知らせる', () => {
    const result = compose(
      [
        ['1', '長い長い長い名前', 'ｶﾅ', '総務'],
        ['2', '短い'],
      ],
      EMPLOYEE,
      { unit: 'sjis', newline: '\n' },
    );
    expect(result).toEqual({
      ok: false,
      errors: [
        '1 行目の「氏名」は 16 バイトで、長さ（10 バイト）を 6 バイト超えています。',
        '2 行目は値が 2 個で、項目の数（4 個）と合いません。',
      ],
    });
  });

  it('Shift_JIS で表せない文字は、作らずに知らせる', () => {
    const defs: FieldDef[] = [{ name: 'X', length: 4, align: 'left', pad: ' ' }];
    const result = compose([['😀']], defs, { unit: 'sjis', newline: '\n' });
    expect(result.ok).toBe(false);
  });
});

describe('toDelimited', () => {
  it('必要な値だけを引用符で囲み、parseDelimited で読み戻せる', () => {
    const rows = [
      ['名前', 'メモ'],
      ['a,b', '1行目\n2行目'],
      ['"引用"', ''],
    ];
    const csv = toDelimited(rows, ',');
    expect(csv).toBe('名前,メモ\r\n"a,b","1行目\n2行目"\r\n"""引用""",\r\n');
    expect(parseDelimited(csv, ',')).toEqual(rows);
    expect(toDelimited([['a', 'b,c']], '\t')).toBe('a\tb,c\r\n');
  });
});

describe('compose の行番号', () => {
  it('見出しを除いて渡したときは、元の表の行番号で知らせる', () => {
    const defs: FieldDef[] = [{ name: 'X', length: 1, align: 'left', pad: ' ' }];
    expect(compose([['ab']], defs, { unit: 'sjis', newline: '\n', firstRowNo: 2 })).toEqual({
      ok: false,
      errors: ['2 行目の「X」は 2 バイトで、長さ（1 バイト）を 1 バイト超えています。'],
    });
  });
});
