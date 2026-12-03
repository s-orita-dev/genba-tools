// 全銀協規定フォーマット（120 バイトの固定長）の項目の定義。
// 根拠: 全銀協規定形式に準拠した金融機関の公開仕様書（三菱UFJ信託銀行の「総合振込」「給与・賞与振込」
// 「口座振替（全銀協規定形式）」、しんきん中金の「総合振込、給与振込・賞与振込（全銀フォーマット）」、
// 三菱UFJ銀行 BizSTATION の「総合振込（全銀形式）」「口座振替データ（全銀形式）」）。
// 項目の長さと並びは、これらの資料のすべてで一致したものだけを載せている。

/** N は数字（右詰め、前を 0 で埋める）、C は半角の文字（左詰め、後ろを空白で埋める）。 */
export type FieldType = 'N' | 'C';

/** 合計の照合などで、項目の役目を名前でなく印で見分けるためのもの。 */
export type FieldRole =
  | 'dataKind'
  | 'typeCode'
  | 'codeKind'
  | 'amount'
  | 'resultCode'
  | 'identification'
  | 'totalCount'
  | 'totalAmount'
  | 'doneCount'
  | 'doneAmount'
  | 'failCount'
  | 'failAmount';

export interface FieldDef {
  name: string;
  type: FieldType;
  length: number;
  role?: FieldRole;
  /** 値の意味。画面で値の横に出す。 */
  codes?: Readonly<Record<string, string>>;
}

export type RecordKind = 'header' | 'data' | 'trailer' | 'end';

export const RECORD_KIND_LABEL: Readonly<Record<RecordKind, string>> = {
  header: 'ヘッダー',
  data: 'データ',
  trailer: 'トレーラー',
  end: 'エンド',
};

/** データ区分の値と、レコードの種類。 */
export const DATA_KIND: Readonly<Record<string, RecordKind>> = { '1': 'header', '2': 'data', '8': 'trailer', '9': 'end' };

export type FormatId = 'sogo' | 'kyuyo' | 'furikae';

export interface FormatDef {
  id: FormatId;
  label: string;
  header: readonly FieldDef[];
  data: readonly FieldDef[];
  trailer: readonly FieldDef[];
  end: readonly FieldDef[];
}

export const RECORD_LENGTH = 120;

const TYPE_CODES: Readonly<Record<string, string>> = {
  '21': '総合振込',
  '11': '給与振込',
  '12': '賞与振込',
  '91': '預金口座振替',
};

const CODE_KIND: Readonly<Record<string, string>> = { '0': 'JIS（Shift_JIS で読む）', '1': 'EBCDIC（このツールでは読めません）', ' ': '指定なし' };

const ACCOUNT_TYPE: Readonly<Record<string, string>> = {
  '1': '普通',
  '2': '当座',
  '3': '納税準備',
  '4': '貯蓄',
  '9': 'その他',
};

const dataKind = (value: string, label: string): FieldDef => ({
  name: 'データ区分',
  type: 'N',
  length: 1,
  role: 'dataKind',
  codes: { [value]: label },
});

/** ヘッダーは 3 種別とも同じ並び。口座振替だけ項目の呼び名が違う。 */
function header(names: { requester: string; requesterName: string; date: string; bank: string }): FieldDef[] {
  return [
    dataKind('1', 'ヘッダー'),
    { name: '種別コード', type: 'N', length: 2, role: 'typeCode', codes: TYPE_CODES },
    { name: 'コード区分', type: 'N', length: 1, role: 'codeKind', codes: CODE_KIND },
    { name: names.requester, type: 'N', length: 10 },
    { name: names.requesterName, type: 'C', length: 40 },
    { name: names.date, type: 'N', length: 4 },
    { name: `${names.bank}銀行番号`, type: 'N', length: 4 },
    { name: `${names.bank}銀行名`, type: 'C', length: 15 },
    { name: `${names.bank}支店番号`, type: 'N', length: 3 },
    { name: `${names.bank}支店名`, type: 'C', length: 15 },
    { name: '預金種目（依頼人）', type: 'N', length: 1, codes: ACCOUNT_TYPE },
    { name: '口座番号（依頼人）', type: 'N', length: 7 },
    { name: 'ダミー', type: 'C', length: 17 },
  ];
}

const TRANSFER_HEADER = header({ requester: '振込依頼人コード', requesterName: '振込依頼人名', date: '取組日（MMDD）', bank: '仕向' });

/** 総合振込と給与・賞与振込のデータの、口座と金額までの共通部分。 */
const TRANSFER_DATA_HEAD: readonly FieldDef[] = [
  dataKind('2', 'データ'),
  { name: '被仕向銀行番号', type: 'N', length: 4 },
  { name: '被仕向銀行名', type: 'C', length: 15 },
  { name: '被仕向支店番号', type: 'N', length: 3 },
  { name: '被仕向支店名', type: 'C', length: 15 },
  { name: '手形交換所番号', type: 'N', length: 4 },
  { name: '預金種目', type: 'N', length: 1, codes: ACCOUNT_TYPE },
  { name: '口座番号', type: 'N', length: 7 },
  { name: '受取人名', type: 'C', length: 30 },
  { name: '振込金額', type: 'N', length: 10, role: 'amount' },
  { name: '新規コード', type: 'N', length: 1, codes: { '0': 'その他', '1': '第 1 回振込分', '2': '変更分' } },
];

const TRANSFER_TRAILER: readonly FieldDef[] = [
  dataKind('8', 'トレーラー'),
  { name: '合計件数', type: 'N', length: 6, role: 'totalCount' },
  { name: '合計金額', type: 'N', length: 12, role: 'totalAmount' },
  { name: 'ダミー', type: 'C', length: 101 },
];

/** 口座振替の結果のファイルで、振替をした結果を表す。依頼のファイルでは 0。 */
export const RESULT_CODES: Readonly<Record<string, string>> = {
  '0': '振替済',
  '1': '資金不足',
  '2': '預金取引なし',
  '3': '預金者の都合による振替停止',
  '4': '預金口座振替依頼書なし',
  '8': '委託者の都合による振替停止',
  '9': 'その他',
};

const END: readonly FieldDef[] = [dataKind('9', 'エンド'), { name: 'ダミー', type: 'C', length: 119 }];

export const FORMATS: Readonly<Record<FormatId, FormatDef>> = {
  sogo: {
    id: 'sogo',
    label: '総合振込',
    header: TRANSFER_HEADER,
    data: [
      ...TRANSFER_DATA_HEAD,
      // 識別表示が「Y」のときは、顧客コード 1・2 の 20 バイトが EDI 情報になる（parse.ts で読み替える）。
      { name: '顧客コード1', type: 'C', length: 10 },
      { name: '顧客コード2', type: 'C', length: 10 },
      { name: '振込指定区分', type: 'N', length: 1, codes: { '7': '電信振込', '8': '文書振込' } },
      {
        name: '識別表示',
        type: 'C',
        length: 1,
        role: 'identification',
        codes: { Y: 'EDI 情報を使う', X: '顧客コード2 は振込依頼人番号', ' ': '顧客コードを使う' },
      },
      { name: 'ダミー', type: 'C', length: 7 },
    ],
    trailer: TRANSFER_TRAILER,
    end: END,
  },
  kyuyo: {
    id: 'kyuyo',
    label: '給与・賞与振込',
    header: TRANSFER_HEADER,
    data: [
      ...TRANSFER_DATA_HEAD,
      { name: '社員番号', type: 'C', length: 10 },
      { name: '所属コード', type: 'C', length: 10 },
      { name: 'ダミー', type: 'C', length: 9 },
    ],
    trailer: TRANSFER_TRAILER,
    end: END,
  },
  furikae: {
    id: 'furikae',
    label: '預金口座振替',
    header: header({ requester: '委託者コード', requesterName: '委託者名', date: '引落日（MMDD）', bank: '取引' }),
    data: [
      dataKind('2', 'データ'),
      { name: '引落銀行番号', type: 'N', length: 4 },
      { name: '引落銀行名', type: 'C', length: 15 },
      { name: '引落支店番号', type: 'N', length: 3 },
      { name: '引落支店名', type: 'C', length: 15 },
      { name: 'ダミー', type: 'C', length: 4 },
      { name: '預金種目', type: 'N', length: 1, codes: ACCOUNT_TYPE },
      { name: '口座番号', type: 'N', length: 7 },
      { name: '預金者名', type: 'C', length: 30 },
      { name: '引落金額', type: 'N', length: 10, role: 'amount' },
      { name: '新規コード', type: 'N', length: 1, codes: { '0': 'その他', '1': '第 1 回引落分', '2': '変更分' } },
      { name: '顧客番号', type: 'C', length: 20 },
      { name: '振替結果コード', type: 'N', length: 1, role: 'resultCode', codes: RESULT_CODES },
      { name: 'ダミー', type: 'C', length: 8 },
    ],
    trailer: [
      dataKind('8', 'トレーラー'),
      { name: '合計件数', type: 'N', length: 6, role: 'totalCount' },
      { name: '合計金額', type: 'N', length: 12, role: 'totalAmount' },
      { name: '振替済件数', type: 'N', length: 6, role: 'doneCount' },
      { name: '振替済金額', type: 'N', length: 12, role: 'doneAmount' },
      { name: '振替不能件数', type: 'N', length: 6, role: 'failCount' },
      { name: '振替不能金額', type: 'N', length: 12, role: 'failAmount' },
      { name: 'ダミー', type: 'C', length: 65 },
    ],
    end: END,
  },
};

/** 種別コードから、項目の定義を選ぶ。対応していない種別は null。 */
export function formatOfTypeCode(typeCode: string): FormatDef | null {
  if (typeCode === '21') return FORMATS.sogo;
  if (typeCode === '11' || typeCode === '12') return FORMATS.kyuyo;
  if (typeCode === '91') return FORMATS.furikae;
  return null;
}

export function typeCodeLabel(typeCode: string): string | undefined {
  return TYPE_CODES[typeCode];
}

/** EDI 情報を使うとき（識別表示が Y）に、顧客コード 1・2 の代わりに読む項目。 */
export const EDI_FIELD: FieldDef = { name: 'EDI情報', type: 'C', length: 20 };
