import { decodeText, encodeText } from '../../lib/encoding/encoding';
import { FORMATS } from '../../lib/zengin/layouts';
import { describeProblem, parseZengin, type ParsedRecord, type ZenginResult } from '../../lib/zengin/parse';
import { buildRecord, sampleBytes, type SampleId } from '../../lib/zengin/sample';
import type { Guide } from '../types';

// 入力例は 1 行が 1 件（120 バイト）。名前・口座・銀行番号（9999）はすべて作り物で、実在の口座や会社ではない。

type Parsed = Extract<ZenginResult, { ok: true }>;

function parse(file: string): Parsed {
  const result = parseZengin(encodeText(file, 'sjis').bytes);
  if (!result.ok) throw new Error(`入力例を読めません: ${result.message}`);
  return result;
}

const yen = (n: number) => n.toLocaleString('ja-JP');

/** 画面の「トレーラーの照合」と知らせを、文字で並べる。columns は、データ・レコードの表から出す項目。 */
function summary(file: string, columns: readonly string[]): string {
  const result = parse(file);
  const checks = result.groups.flatMap((g) =>
    g.checks.map((c) => `${c.label}: トレーラー ${c.written === null ? '読めません' : yen(c.written)}、データから数えると ${yen(c.counted)}、${c.written === c.counted ? '合う' : '※合わない'}`),
  );
  // 画面のデータの表と同じく、コードの値には意味を添える（「1 資金不足」など）。文字の項目は後ろの空白を落とす。
  const cell = (record: ParsedRecord, name: string): string => {
    const field = record.fields.find((f) => f.def.name === name);
    if (!field) return '';
    const value = field.def.type === 'C' ? field.value.trimEnd() : field.value;
    return field.meaning && !field.issue ? `${value} ${field.meaning}` : value;
  };
  const data = result.records.filter((r) => r.kind === 'data' && r.fields.length > 0);
  const table = data.length === 0 ? [] : [['件', ...columns].join(' | '), ...data.map((r) => [String(r.no), ...columns.map((name) => cell(r, name))].join(' | '))];
  const furikae = result.groups.find((g) => g.furikaeKind);
  return [
    `レコード数 ${result.records.length} 件（うちデータ ${result.groups.reduce((s, g) => s + g.dataCount, 0)} 件）`,
    ...(furikae ? [`種別 預金口座振替（${furikae.furikaeKind === 'result' ? '結果' : '依頼'}のファイル）`] : []),
    '',
    ...checks,
    '',
    ...table,
    ...(result.problems.length > 0 ? ['', ...result.problems.map(describeProblem)] : []),
  ].join('\n');
}

/** 見本のファイル（画面の「見本のファイルで試す」と同じもの）を、1 行 1 件の文字にする。 */
function sample(id: SampleId): string {
  // 最後の改行だけを落とす。エンド・レコードの後ろの空白は 119 バイトのダミーなので残す。
  return decodeText(sampleBytes(id, true), 'sjis').replace(/\r\n/g, '\n').replace(/\n$/, '');
}

const SOGO = sample('sogo');
const KYUYO = sample('kyuyo');
const FURIKAE = sample('furikae');

// 全銀で使えない文字（英小文字、小さいカナ）と、1 バイト足りないレコードを入れたファイル。
const f = FORMATS.sogo;
const BROKEN = [
  buildRecord(f.header, { データ区分: '1', 種別コード: '21', コード区分: '0', 振込依頼人コード: '1234567890', 振込依頼人名: 'ﾃｽﾄｼﾖｳｼﾞ(ｶ', '取組日（MMDD）': '0425', 仕向銀行番号: '9999', 仕向銀行名: 'ﾃｽﾄｷﾞﾝｺｳ', 仕向支店番号: '001', 仕向支店名: 'ﾎﾝﾃﾝ', '預金種目（依頼人）': '1', '口座番号（依頼人）': '1234567' }),
  buildRecord(f.data, { データ区分: '2', 被仕向銀行番号: '9999', 被仕向銀行名: 'ﾃｽﾄｷﾞﾝｺｳ', 被仕向支店番号: '002', 被仕向支店名: 'ｴｷﾏｴ', 預金種目: '1', 口座番号: '7000011', 受取人名: 'ﾐﾎﾝ ｼｮｳｺ', 振込金額: '50000', 新規コード: '0', 振込指定区分: '7' }),
  buildRecord(f.data, { データ区分: '2', 被仕向銀行番号: '9999', 被仕向銀行名: 'ﾃｽﾄｷﾞﾝｺｳ', 被仕向支店番号: '002', 被仕向支店名: 'ｴｷﾏｴ', 預金種目: '1', 口座番号: '7000012', 受取人名: 'Test Co', 振込金額: '30000', 新規コード: '0', 振込指定区分: '7' }),
  buildRecord(f.trailer, { データ区分: '8', 合計件数: '2', 合計金額: '80000' }).slice(0, -1),
  buildRecord(f.end, { データ区分: '9' }),
].join('\n');

export const guide: Guide = {
  scenes: [
    '給与や支払のシステムを作り替えたとき、新しく出した総合振込のファイルが、旧システムのファイルと同じ項目の並びになっているかを確かめるとき。',
    '銀行に送る前のファイルで、トレーラーの合計件数・合計金額がデータの行と合っているかを、送信の前に見ておきたいとき。',
    '銀行から差し戻されたファイルの、どのレコードのどの項目に使えない文字が入っているかを探すとき。',
  ],
  steps: [
    'ファイルを枠に落とします。改行のあるファイルも、120 バイトごとにつながったファイルも読めます。手元にファイルが無いときは、見本の種類を選んで「見本のファイルで試す」を押します。',
    '「トレーラーの照合」で、トレーラーの合計とデータから数えた値が合うかを見ます。',
    '知らせの一覧で、規定と合わないレコードと項目を確かめます。',
    'レコードの中身の表で値を確かめ、データ・レコードを CSV で保存するか、表をコピーします。',
  ],
  examples: [
    {
      title: '合計金額が合わない総合振込（見本のファイル）',
      input: SOGO,
      output: summary(SOGO, ['受取人名', '振込金額', '振込指定区分']),
      note: '3 件の振込金額の合計は 268,600 円ですが、トレーラーには 269,600 円と書いてあります。',
    },
    {
      title: '使えない文字と、1 バイト足りないレコード',
      input: BROKEN,
      output: summary(BROKEN, ['受取人名', '振込金額']),
      note: '小さいカナ（ｮ）と英小文字は、半角でも全銀では使えない文字です。短いレコードは、足りない項目を知らせます。',
    },
  ],
  specs: [
    { item: '読める種別', detail: '総合振込（種別コード 21）、給与振込（11）、賞与振込（12）、預金口座振替の依頼と結果（91）。' },
    { item: 'レコード', detail: '1 件 120 バイト。ヘッダー（1）・データ（2）・トレーラー（8）・エンド（9）。改行が無いファイルは 120 バイトごとに区切り、末尾の EOF（0x1A）は落とします。' },
    { item: '文字', detail: 'JIS（半角英数字と半角カナ）として、Shift_JIS で読みます。EBCDIC のファイルは読めません。' },
    {
      item: '確かめること',
      detail: 'レコードの長さ、データ区分の並び（ヘッダー、データ、トレーラーの繰り返しと最後のエンド）、合計件数と合計金額、数字の項目に数字以外の文字が無いか、全角・英小文字・小さいカナ・制御文字、コードの値（預金種目など）。',
    },
    { item: 'EDI 情報', detail: '総合振込で識別表示が Y のときは、顧客コード 1・2 の 20 バイトを EDI 情報として読みます。' },
    { item: '大きさ', detail: '20 MB までのファイルを読めます。画面には 1,000 件まで出し、CSV の保存とコピーは全件です。' },
  ],
  cautions: [
    '項目の長さと並びは、全銀協規定形式に準拠した金融機関の公開仕様書のうち、三菱UFJ信託銀行・しんきん中金・三菱UFJ銀行の資料で一致した部分を根拠にしています。銀行が実際に受け付けた本物のファイルでは確かめていません。',
    '金融機関ごとに独自の決まり（ダミーの欄の使い方、省略できる項目、使える記号の範囲）があります。このツールで知らせが無くても、送り先の金融機関の仕様書で確かめてください。',
    '口座番号や銀行番号が実在するかは確かめません。',
  ],
  entries: {
    kyuyo: {
      scene:
        '給与計算のシステムが出した給与振込のファイルを、振込の前に社員番号と金額の表にして、給与の一覧表と突き合わせるとき。',
      example: {
        title: '給与振込の見本のファイル',
        input: KYUYO,
        output: summary(KYUYO, ['社員番号', '所属コード', '受取人名', '振込金額']),
        note: '総合振込の顧客コードの位置に、社員番号と所属コードが入ります。',
      },
      points: [
        '給与振込（11）と賞与振込（12）は、項目の並びが同じです。種別コードを取り違えても項目は読めるので、ヘッダーの種別コードの意味を確かめてください。',
        'CSV に保存すると、口座番号や社員番号の先頭の 0 は文字のまま残ります。',
      ],
    },
    furikae: {
      scene:
        '銀行から戻ってきた口座振替の結果のファイルで、引き落とせなかった件とその理由（資金不足など）を、督促の担当に渡せる表にするとき。',
      example: {
        title: '口座振替の結果の見本のファイル',
        input: FURIKAE,
        output: summary(FURIKAE, ['預金者名', '引落金額', '振替結果コード']),
        note: '振替結果コードが 0 の件を振替済、それ以外を振替不能として、トレーラーの件数と金額を照合します。',
      },
      points: [
        '依頼のファイルか結果のファイルかは、トレーラーの振替済・振替不能の件数と金額で見分けます。4 つとも 0 なら依頼のファイルとして扱い、振替済と振替不能の照合はしません。',
        '振替結果コードの意味は、0 振替済、1 資金不足、2 預金取引なし、3 預金者の都合による振替停止、4 預金口座振替依頼書なし、8 委託者の都合による振替停止、9 その他です。',
      ],
    },
  },
};
