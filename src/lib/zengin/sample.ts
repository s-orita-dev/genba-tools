// 画面の「見本のファイルで試す」と、テストで使う作り物のファイル。
// 名前・口座・銀行番号（9999）はすべて作り物。実在の口座は入れない。
import { encodeText } from '../encoding/encoding';
import { FORMATS, type FieldDef } from './layouts';

/** 項目の定義に従って 1 件を作る。N は右詰め 0 埋め、C は左詰め空白埋め。 */
export function buildRecord(defs: readonly FieldDef[], values: Readonly<Record<string, string>>): string {
  return defs
    .map((def) => {
      const value = values[def.name] ?? '';
      if (def.type === 'N' && /^\d+$/.test(value)) return value.padStart(def.length, '0');
      return value.padEnd(def.length, ' ');
    })
    .join('');
}

export type SampleId = 'sogo' | 'kyuyo' | 'furikae';

const BANK = { 仕向銀行番号: '9999', 仕向銀行名: 'ﾃｽﾄｷﾞﾝｺｳ', 仕向支店番号: '001', 仕向支店名: 'ﾎﾝﾃﾝ', '預金種目（依頼人）': '1', '口座番号（依頼人）': '1234567' };

const PEOPLE = [
  { name: 'ﾃｽﾄ ﾀﾛｳ', account: '7000001', amount: '125000' },
  { name: 'ｻﾝﾌﾟﾙ ﾊﾅｺ', account: '7000002', amount: '98000' },
  { name: 'ﾐﾎﾝ ｼﾞﾛｳ', account: '7000003', amount: '45600' },
];

function sogo(): string[] {
  const f = FORMATS.sogo;
  return [
    buildRecord(f.header, { データ区分: '1', 種別コード: '21', コード区分: '0', 振込依頼人コード: '1234567890', 振込依頼人名: 'ﾃｽﾄｼﾖｳｼﾞ(ｶ', '取組日（MMDD）': '0425', ...BANK }),
    ...PEOPLE.map((p) =>
      buildRecord(f.data, {
        データ区分: '2',
        被仕向銀行番号: '9999',
        被仕向銀行名: 'ﾃｽﾄｷﾞﾝｺｳ',
        被仕向支店番号: '002',
        被仕向支店名: 'ｴｷﾏｴ',
        手形交換所番号: '0000',
        預金種目: '1',
        口座番号: p.account,
        受取人名: p.name,
        振込金額: p.amount,
        新規コード: '0',
        顧客コード1: 'C' + p.account,
        振込指定区分: '7',
      }),
    ),
    // 合計金額は、わざと 1,000 円ずらしている（照合の知らせを見せるため）。
    buildRecord(f.trailer, { データ区分: '8', 合計件数: '3', 合計金額: '269600' }),
    buildRecord(f.end, { データ区分: '9' }),
  ];
}

function kyuyo(): string[] {
  const f = FORMATS.kyuyo;
  return [
    buildRecord(f.header, { データ区分: '1', 種別コード: '11', コード区分: '0', 振込依頼人コード: '1234567890', 振込依頼人名: 'ﾃｽﾄｼﾖｳｼﾞ(ｶ', '取組日（MMDD）': '0425', ...BANK }),
    ...PEOPLE.map((p, i) =>
      buildRecord(f.data, {
        データ区分: '2',
        被仕向銀行番号: '9999',
        被仕向銀行名: 'ﾃｽﾄｷﾞﾝｺｳ',
        被仕向支店番号: '002',
        被仕向支店名: 'ｴｷﾏｴ',
        預金種目: '1',
        口座番号: p.account,
        受取人名: p.name,
        振込金額: p.amount,
        新規コード: '0',
        社員番号: `E${String(i + 1).padStart(5, '0')}`,
        所属コード: 'SOUMU',
      }),
    ),
    buildRecord(f.trailer, { データ区分: '8', 合計件数: '3', 合計金額: '268600' }),
    buildRecord(f.end, { データ区分: '9' }),
  ];
}

function furikae(): string[] {
  const f = FORMATS.furikae;
  const codes = ['0', '1', '0'];
  return [
    buildRecord(f.header, {
      データ区分: '1',
      種別コード: '91',
      コード区分: '0',
      委託者コード: '55',
      委託者名: 'ﾃｽﾄｶﾞｽ(ｶ',
      '引落日（MMDD）': '0527',
      取引銀行番号: '9999',
      取引銀行名: 'ﾃｽﾄｷﾞﾝｺｳ',
      取引支店番号: '001',
      '預金種目（依頼人）': '1',
      '口座番号（依頼人）': '7654321',
    }),
    ...PEOPLE.map((p, i) =>
      buildRecord(f.data, {
        データ区分: '2',
        引落銀行番号: '9999',
        引落銀行名: 'ﾃｽﾄｷﾞﾝｺｳ',
        引落支店番号: '003',
        預金種目: '1',
        口座番号: p.account,
        預金者名: p.name,
        引落金額: p.amount,
        新規コード: '0',
        顧客番号: String(i + 1).padStart(20, '0'),
        振替結果コード: codes[i],
      }),
    ),
    buildRecord(f.trailer, {
      データ区分: '8',
      合計件数: '3',
      合計金額: '268600',
      振替済件数: '2',
      振替済金額: '170600',
      振替不能件数: '1',
      振替不能金額: '98000',
    }),
    buildRecord(f.end, { データ区分: '9' }),
  ];
}

const SAMPLES: Readonly<Record<SampleId, () => string[]>> = { sogo, kyuyo, furikae };

export const SAMPLE_LABEL: Readonly<Record<SampleId, string>> = {
  sogo: '総合振込（合計金額が合わない例）',
  kyuyo: '給与振込',
  furikae: '口座振替の結果',
};

export function isSampleId(value: unknown): value is SampleId {
  return typeof value === 'string' && value in SAMPLES;
}

/** 見本のファイルのバイト列。newline が false なら改行なし（120 バイトごと）。 */
export function sampleBytes(id: SampleId, newline: boolean): Uint8Array {
  const lines = SAMPLES[id]();
  return encodeText(newline ? lines.join('\r\n') + '\r\n' : lines.join(''), 'sjis').bytes;
}
