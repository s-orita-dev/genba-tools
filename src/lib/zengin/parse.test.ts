import { describe, expect, it } from 'vitest';
import { encodeText } from '../encoding/encoding';
import { FORMATS, RECORD_LENGTH } from './layouts';
import { dataRows, describeProblem, parseZengin, splitRecords } from './parse';
import { buildRecord, sampleBytes } from './sample';

// テストのデータは、すべて作り物の名前と口座。銀行番号 9999 も実在しない番号として使う。

const record = buildRecord;

const sjis = (text: string): Uint8Array => encodeText(text, 'sjis').bytes;

function sogoFile(amounts: readonly number[], trailer?: { count?: number; total?: number }): string[] {
  const f = FORMATS.sogo;
  const head = record(f.header, {
    データ区分: '1',
    種別コード: '21',
    コード区分: '0',
    振込依頼人コード: '1234567890',
    振込依頼人名: 'ﾃｽﾄｼﾖｳｼﾞ(ｶ',
    '取組日（MMDD）': '0425',
    仕向銀行番号: '9999',
    仕向銀行名: 'ﾃｽﾄｷﾞﾝｺｳ',
    仕向支店番号: '001',
    仕向支店名: 'ﾎﾝﾃﾝ',
    '預金種目（依頼人）': '1',
    '口座番号（依頼人）': '1234567',
  });
  const data = amounts.map((amount, i) =>
    record(f.data, {
      データ区分: '2',
      被仕向銀行番号: '9999',
      被仕向銀行名: 'ﾃｽﾄｷﾞﾝｺｳ',
      被仕向支店番号: '002',
      被仕向支店名: 'ｴｷﾏｴ',
      手形交換所番号: '0000',
      預金種目: '1',
      口座番号: String(7000001 + i),
      受取人名: `ﾃｽﾄ ﾀﾛｳ${i + 1}`,
      振込金額: String(amount),
      新規コード: '0',
      顧客コード1: 'A001',
      振込指定区分: '7',
    }),
  );
  const total = amounts.reduce((a, b) => a + b, 0);
  const tail = record(f.trailer, {
    データ区分: '8',
    合計件数: String(trailer?.count ?? amounts.length),
    合計金額: String(trailer?.total ?? total),
  });
  return [head, ...data, tail, record(f.end, { データ区分: '9' })];
}

describe('splitRecords', () => {
  it('改行のあるファイルは行ごと、無いファイルは 120 バイトごとに区切る', () => {
    const lines = sogoFile([1000]);
    expect(splitRecords(sjis(lines.join('\r\n') + '\r\n'))).toMatchObject({ split: 'newline' });
    expect(splitRecords(sjis(lines.join('\r\n') + '\r\n')).chunks).toHaveLength(4);
    expect(splitRecords(sjis(lines.join('\n'))).chunks).toHaveLength(4);
    const fixed = splitRecords(sjis(lines.join('')));
    expect(fixed.split).toBe('fixed');
    expect(fixed.chunks.map((c) => c.length)).toEqual([120, 120, 120, 120]);
  });

  it('末尾の EOF（0x1A）はレコードとして数えない', () => {
    const bytes = sjis(sogoFile([1000]).join(''));
    const withEof = new Uint8Array([...bytes, 0x1a]);
    expect(splitRecords(withEof).chunks).toHaveLength(4);
  });
});

describe('総合振込', () => {
  it('作り物の 1 ファイルを読み、項目に分けて、知らせは出ない', () => {
    const result = parseZengin(sjis(sogoFile([10000, 25000, 300]).join('\r\n') + '\r\n'));
    if (!result.ok) throw new Error(result.message);
    expect(result.problems).toEqual([]);
    expect(result.records.map((r) => r.kind)).toEqual(['header', 'data', 'data', 'data', 'trailer', 'end']);
    expect(result.groups).toHaveLength(1);
    expect(result.groups[0].format?.label).toBe('総合振込');
    expect(result.groups[0].checks).toEqual([
      { label: '合計件数', written: 3, counted: 3 },
      { label: '合計金額', written: 35300, counted: 35300 },
    ]);
    const data = result.records[1].fields;
    expect(data.find((f) => f.def.name === '受取人名')?.value).toBe('ﾃｽﾄ ﾀﾛｳ1                      ');
    expect(data.find((f) => f.def.name === '振込金額')).toMatchObject({ value: '0000010000', start: 81 });
    expect(data.find((f) => f.def.name === '預金種目')?.meaning).toBe('普通');
    expect(data.find((f) => f.def.name === '振込指定区分')?.meaning).toBe('電信振込');
    const header = result.records[0].fields;
    expect(header.find((f) => f.def.name === '種別コード')?.meaning).toBe('総合振込');
    // 項目の長さの合計は、どのレコードも 120 バイト。
    for (const r of result.records) expect(r.fields.reduce((s, f) => s + f.def.length, 0)).toBe(RECORD_LENGTH);
  });

  it('改行の無いファイルも同じに読める', () => {
    const result = parseZengin(sjis(sogoFile([10000, 25000]).join('')));
    if (!result.ok) throw new Error(result.message);
    expect(result.split).toBe('fixed');
    expect(result.problems).toEqual([]);
  });

  it('トレーラーの件数と金額がデータと合わなければ、レコードの番号と項目名を添えて知らせる', () => {
    const result = parseZengin(sjis(sogoFile([10000, 25000], { count: 3, total: 34000 }).join('\r\n')));
    if (!result.ok) throw new Error(result.message);
    expect(result.problems.map(describeProblem)).toEqual([
      '4 件目（トレーラー）「合計件数」: トレーラーの合計件数は 3 ですが、データ・レコードから数えると 2 です。',
      '4 件目（トレーラー）「合計金額」: トレーラーの合計金額は 34,000 ですが、データ・レコードから数えると 35,000 です。',
    ]);
  });

  it('識別表示が Y のときは、顧客コード 1・2 を EDI 情報として読む', () => {
    const lines = sogoFile([5000]);
    lines[1] = lines[1].slice(0, 91) + 'INV-0001  20261201  ' + '7Y' + ' '.repeat(7);
    const result = parseZengin(sjis(lines.join('\n')));
    if (!result.ok) throw new Error(result.message);
    const names = result.records[1].fields.map((f) => f.def.name);
    expect(names).toContain('EDI情報');
    expect(names).not.toContain('顧客コード1');
    expect(result.records[1].fields.find((f) => f.def.name === 'EDI情報')?.value).toBe('INV-0001  20261201  ');
    expect(result.problems).toEqual([]);
  });

  it('長さの違うレコード、使えない文字、数字でない金額を知らせる', () => {
    const lines = sogoFile([1000, 2000, 3000, 4000]);
    lines[1] = lines[1].slice(0, 119); // 1 バイト足りない
    lines[2] = lines[2].replace('ﾃｽﾄ ﾀﾛｳ2', 'ﾃｽﾄ ﾀﾛｯ2'); // 小さいカナ
    lines[3] = lines[3].replace('ﾃｽﾄ ﾀﾛｳ3', 'test ﾀﾛｳ3'); // 英小文字（同じ長さ）
    lines[4] = lines[4].replace('0000004000', '00000040OO'); // 数字でない
    const result = parseZengin(sjis(lines.join('\r\n')));
    if (!result.ok) throw new Error(result.message);
    const text = result.problems.map(describeProblem);
    expect(text).toContain('2 件目（データ）: 長さが 119 バイトです。1 件は 120 バイトです。');
    expect(text).toContain('3 件目（データ）「受取人名」: 小さいカナ（ｧ・ｯ・ｬ など）があります（大きいカナで書きます）');
    expect(text.some((t) => t.startsWith('4 件目（データ）「受取人名」: 英小文字'))).toBe(true);
    expect(text).toContain('5 件目（データ）「振込金額」: 数字の項目に、数字でない文字があります');
  });

  it('全角の文字を知らせる（Shift_JIS で 2 バイトの文字）', () => {
    const lines = sogoFile([1000]);
    // 受取人名の 30 バイトのうち、全角 2 文字（4 バイト）＋ 空白 26 バイト。
    lines[1] = lines[1].slice(0, 50) + '山田' + ' '.repeat(26) + lines[1].slice(80);
    const result = parseZengin(sjis(lines.join('\r\n')));
    if (!result.ok) throw new Error(result.message);
    expect(result.problems.map(describeProblem)).toEqual(['2 件目（データ）「受取人名」: 全角の文字があります（半角だけが使えます）']);
  });

  it('データ区分の並びが違えば知らせる（エンドが無い、トレーラーの前にヘッダー）', () => {
    const lines = sogoFile([1000]);
    const noEnd = parseZengin(sjis(lines.slice(0, 3).join('\r\n')));
    if (!noEnd.ok) throw new Error(noEnd.message);
    expect(noEnd.problems.map(describeProblem)).toEqual([
      'ファイル全体: ファイルの最後にエンド・レコードがありません。ファイルが途中で切れていないか確かめてください。',
    ]);

    const twoHeaders = parseZengin(sjis([lines[0], ...lines].join('\r\n')));
    if (!twoHeaders.ok) throw new Error(twoHeaders.message);
    expect(twoHeaders.problems.map(describeProblem)[0]).toBe(
      '2 件目（ヘッダー）「データ区分」: ヘッダー・レコードの位置が違います。ここにはデータかトレーラーが来るはずです。',
    );
  });

  it('ヘッダーとトレーラーの組が 2 つあるファイルは、組ごとに合計を確かめる', () => {
    const a = sogoFile([1000]);
    const b = sogoFile([2000, 3000]);
    const result = parseZengin(sjis([...a.slice(0, 3), ...b].join('\r\n')));
    if (!result.ok) throw new Error(result.message);
    expect(result.problems).toEqual([]);
    expect(result.groups.map((g) => g.dataCount)).toEqual([1, 2]);
  });
});

describe('給与・賞与振込', () => {
  const f = FORMATS.kyuyo;
  const lines = (typeCode: string, total: number) => [
    record(f.header, { データ区分: '1', 種別コード: typeCode, コード区分: '0', 振込依頼人コード: '1', 振込依頼人名: 'ﾃｽﾄｶｲｼﾔ', '取組日（MMDD）': '0425' }),
    record(f.data, { データ区分: '2', 被仕向銀行番号: '9999', 被仕向支店番号: '1', 預金種目: '1', 口座番号: '1111111', 受取人名: 'ｻﾝﾌﾟﾙ ﾊﾅｺ', 振込金額: '250000', 新規コード: '0', 社員番号: 'E0001', 所属コード: 'K01' }),
    record(f.data, { データ区分: '2', 被仕向銀行番号: '9999', 被仕向支店番号: '1', 預金種目: '1', 口座番号: '2222222', 受取人名: 'ｻﾝﾌﾟﾙ ｼﾞﾛｳ', 振込金額: '180000', 新規コード: '0', 社員番号: 'E0002', 所属コード: 'K02' }),
    record(f.trailer, { データ区分: '8', 合計件数: '2', 合計金額: String(total) }),
    record(f.end, { データ区分: '9' }),
  ];

  it('給与振込（11）を読み、社員番号と所属コードの項目に分ける', () => {
    const result = parseZengin(sjis(lines('11', 430000).join('\r\n')));
    if (!result.ok) throw new Error(result.message);
    expect(result.problems).toEqual([]);
    expect(result.groups[0].format?.label).toBe('給与・賞与振込');
    expect(result.records[0].fields[1].meaning).toBe('給与振込');
    const data = result.records[2].fields;
    expect(data.find((f) => f.def.name === '社員番号')?.value.trim()).toBe('E0002');
    expect(data.find((f) => f.def.name === '所属コード')?.value.trim()).toBe('K02');
  });

  it('賞与振込（12）で合計金額が違えば知らせる', () => {
    const result = parseZengin(sjis(lines('12', 400000).join('')));
    if (!result.ok) throw new Error(result.message);
    expect(result.records[0].fields[1].meaning).toBe('賞与振込');
    expect(result.problems.map((p) => p.field)).toEqual(['合計金額']);
  });
});

describe('預金口座振替', () => {
  const f = FORMATS.furikae;
  const data = (no: number, amount: number, resultCode: string) =>
    record(f.data, {
      データ区分: '2',
      引落銀行番号: '9999',
      引落支店番号: '3',
      預金種目: '1',
      口座番号: String(3000000 + no),
      預金者名: `ﾃｽﾄ ｲﾁﾛｳ${no}`,
      引落金額: String(amount),
      新規コード: '0',
      顧客番号: String(no).padStart(20, '0'),
      振替結果コード: resultCode,
    });
  const head = record(f.header, { データ区分: '1', 種別コード: '91', コード区分: '0', 委託者コード: '55', 委託者名: 'ﾃｽﾄｶﾞｽ', '引落日（MMDD）': '0527' });
  const end = record(f.end, { データ区分: '9' });
  const trailer = (v: Record<string, number>) =>
    record(f.trailer, Object.fromEntries([['データ区分', '8'], ...Object.entries(v).map(([k, n]) => [k, String(n)])]));

  it('依頼のファイル（振替済・振替不能が 0）は、合計件数と合計金額だけを確かめる', () => {
    const lines = [head, data(1, 3000, '0'), data(2, 4500, '0'), trailer({ 合計件数: 2, 合計金額: 7500, 振替済件数: 0, 振替済金額: 0, 振替不能件数: 0, 振替不能金額: 0 }), end];
    const result = parseZengin(sjis(lines.join('\r\n')));
    if (!result.ok) throw new Error(result.message);
    expect(result.problems).toEqual([]);
    expect(result.groups[0]).toMatchObject({ furikaeKind: 'request' });
    expect(result.groups[0].checks.map((c) => c.label)).toEqual(['合計件数', '合計金額']);
  });

  it('結果のファイルは、振替結果コードの意味を出し、振替済と振替不能の合計も確かめる', () => {
    const lines = [
      head,
      data(1, 3000, '0'),
      data(2, 4500, '1'),
      data(3, 1200, '0'),
      trailer({ 合計件数: 3, 合計金額: 8700, 振替済件数: 2, 振替済金額: 4200, 振替不能件数: 1, 振替不能金額: 4000 }),
      end,
    ];
    const result = parseZengin(sjis(lines.join('\r\n')));
    if (!result.ok) throw new Error(result.message);
    expect(result.groups[0].furikaeKind).toBe('result');
    expect(result.records[2].fields.find((f) => f.def.name === '振替結果コード')?.meaning).toBe('資金不足');
    expect(result.problems.map(describeProblem)).toEqual([
      '5 件目（トレーラー）「振替不能金額」: トレーラーの振替不能金額は 4,000 ですが、データ・レコードから数えると 4,500 です。',
    ]);
  });
});

describe('読めないファイル', () => {
  it('空のファイル、EBCDIC のファイルは理由を返す', () => {
    expect(parseZengin(new Uint8Array())).toMatchObject({ ok: false });
    const ebcdic = parseZengin(new Uint8Array([0xf1, 0xf2, 0xf1, 0xf0]));
    expect(ebcdic.ok).toBe(false);
    if (!ebcdic.ok) expect(ebcdic.message).toContain('EBCDIC');
  });

  it('対応していない種別コードは、そう知らせる', () => {
    const lines = sogoFile([1000]);
    lines[0] = '1' + '99' + lines[0].slice(3);
    const result = parseZengin(sjis(lines.join('\r\n')));
    if (!result.ok) throw new Error(result.message);
    expect(describeProblem(result.problems[0])).toContain('種別コード「99」には対応していません');
  });
});

describe('見本のファイル', () => {
  it('総合振込の見本は合計金額だけが合わず、給与と口座振替の結果の見本は合う', () => {
    for (const newline of [true, false]) {
      const sogo = parseZengin(sampleBytes('sogo', newline));
      if (!sogo.ok) throw new Error(sogo.message);
      expect(sogo.problems.map((p) => p.field)).toEqual(['合計金額']);
      for (const id of ['kyuyo', 'furikae'] as const) {
        const result = parseZengin(sampleBytes(id, newline));
        if (!result.ok) throw new Error(result.message);
        expect(result.problems).toEqual([]);
      }
    }
  });
});

describe('dataRows', () => {
  it('データ・レコードを、項目名の行と値の行にする（文字の項目の後ろの空白は落とし、数字の前の 0 は残す）', () => {
    const result = parseZengin(sampleBytes('kyuyo', true));
    if (!result.ok) throw new Error(result.message);
    const rows = dataRows(result);
    expect(rows).toHaveLength(4);
    expect(rows[0].slice(0, 3)).toEqual(['件', 'データ区分', '被仕向銀行番号']);
    expect(rows[1].slice(0, 3)).toEqual(['2', '2', '9999']);
    expect(rows[1]).toContain('ﾃｽﾄ ﾀﾛｳ');
    expect(rows[1]).toContain('0000125000');
  });
});
