import { ALGORITHMS, checkExpected, type AlgorithmId } from '../../lib/file-hash/hash';
import { createCrc32, createMd5, createSha1, createSha256, toHex, type Hasher } from '../../lib/file-hash/hashers';
import type { Guide } from '../types';

// 画面は Web Crypto（非同期）でも計算するが、説明文はビルドのときに同期で作るので、同じ値を出す自前の実装を使う。
// SHA-512 は自前の実装が無いので、入力例には出さない。
const HASHERS: Readonly<Partial<Record<AlgorithmId, () => Hasher>>> = {
  sha256: createSha256,
  sha1: createSha1,
  md5: createMd5,
  crc32: createCrc32,
};

/** ファイルの中身（UTF-8 の文字）のハッシュ値。 */
function digest(content: string, algorithm: AlgorithmId): string {
  const create = HASHERS[algorithm];
  if (!create) throw new Error(`入力例では ${algorithm} を計算できません`);
  const hasher = create();
  hasher.update(new TextEncoder().encode(content));
  return toHex(hasher.digest());
}

const size = (content: string): number => new TextEncoder().encode(content).length;

function values(content: string, algorithms: readonly AlgorithmId[]): string[] {
  return [`大きさ ${size(content)} バイト`, ...algorithms.map((id) => `${ALGORITHMS[id].label} ${digest(content, id)}`)];
}

/** 画面の「期待する値」の判定の文。 */
function verdict(fileName: string, content: string, expected: string, algorithms: readonly AlgorithmId[]): string {
  const computed = algorithms.map((algorithm) => ({ source: fileName, algorithm, hex: digest(content, algorithm) }));
  const result = checkExpected(expected, computed);
  const lines = values(content, algorithms);
  if (result.kind === 'match') {
    return [...lines, '', `合います。${result.matches.map((m) => `${m.source} の ${ALGORITHMS[m.algorithm].label}`).join('、')} と一致しました。`].join('\n');
  }
  if (result.kind === 'mismatch') {
    const notComputed = result.sameLength.filter((id) => !algorithms.includes(id));
    return [
      ...lines,
      '',
      `合いません。期待する値（${result.expected.length} 桁、${result.sameLength.map((id) => ALGORITHMS[id].label).join('・')} の長さ）は、どのファイルの値とも一致しませんでした。` +
        (notComputed.length > 0 ? ` ${notComputed.map((id) => ALGORITHMS[id].label).join('・')} を選んでいないので、方式で選んでから確かめてください。` : ''),
    ].join('\n');
  }
  throw new Error(`入力例の期待する値を読めません: ${expected}`);
}

/** 画面の「2 つのファイルを比べる」。方式を選んでいないときと同じく SHA-256 で比べる。 */
function compare(a: string, b: string): string {
  const sameSize = size(a) === size(b);
  const same = sameSize && digest(a, 'sha256') === digest(b, 'sha256');
  return [
    same ? '同じ内容です。' : `違う内容です。${sameSize ? 'SHA-256 が違います。' : '大きさが違います。'}`,
    `大きさ ${size(a)} バイト / ${size(b)} バイト`,
    `SHA-256 ${digest(a, 'sha256')}`,
    `        ${digest(b, 'sha256')}`,
  ].join('\n');
}

const README = 'abc';
// certutil -hashfile の出力の 3 行をそのまま貼った形。
const README_SUM = `SHA256 ハッシュ (対象 setup.txt):\n${digest(README, 'sha256')}\nCertUtil: -hashfile コマンドは正常に完了しました。`;
const MD5_ONLY = 'id,name\r\n1,test\r\n';

const CRLF_FILE = 'id,name\r\n1,test\r\n';
const LF_FILE = 'id,name\n1,test\n';

const WORD = 'password';

export const guide: Guide = {
  scenes: [
    'ベンダーのサイトから落としたインストーラーやパッチが、配布元に載っている SHA-256 と合うかを、本番のサーバーに置く前に確かめるとき。',
    '客先に納品するファイルのハッシュ値を一覧にして、納品書や作業報告に書くとき。',
    'ファイルサーバーに同じ名前の資料が何個もあり、中身が同じものを探すとき。',
  ],
  steps: [
    '方式（SHA-256・SHA-1・SHA-512・MD5・CRC32）を選びます。最初は SHA-256 だけが選ばれています。',
    'ファイルを枠に落とします。いくつでもまとめて選べます。ファイルは端末の中で読むだけで、どこにも送りません。',
    '配布元に書かれたハッシュ値を「期待する値」に貼ると、どのファイルのどの方式の値と一致したかを示します。',
    'ハッシュ値の表をタブ区切りでコピーし、表計算ソフトや報告書に貼ります。',
  ],
  examples: [
    {
      title: 'certutil の出力をそのまま貼った期待する値',
      input: `ファイル setup.txt の中身: ${README}\n期待する値:\n${README_SUM}`,
      output: verdict('setup.txt', README, README_SUM, ['sha256']),
      note: '前後の行に混ざった 64 桁の 16 進数を取り出して比べます。',
    },
    {
      title: '期待する値が MD5 なのに、MD5 を選んでいない',
      input: `ファイル data.csv の中身（改行は CRLF）:\n${MD5_ONLY.replace(/\r\n/g, '\n')}期待する値:\n${digest(MD5_ONLY, 'md5')}`,
      output: verdict('data.csv', MD5_ONLY, digest(MD5_ONLY, 'md5'), ['sha256']),
      note: '32 桁の値は MD5 の長さです。方式で MD5 を選ぶと計算し直し、一致を示します。',
    },
  ],
  specs: [
    { item: '方式', detail: 'SHA-256、SHA-1、SHA-512、MD5、CRC32。16 進数で、桁数はそれぞれ 64、40、128、32、8 です。' },
    {
      item: 'ファイルの大きさ',
      detail: 'SHA-512 は 1 GB までのファイルを計算します（ブラウザの Web Crypto に、ファイル全体を一度に渡すため）。ほかの方式は、ファイルを少しずつ読んで計算するので、大きさの上限はありません。',
    },
    {
      item: '期待する値の読み方',
      detail: '大文字と小文字、空白の違いを無視します。「SHA256 (file.zip) = …」の形、sha256sum の「値 ファイル名」の形、certutil の出力も読みます。8・32・40・64・128 桁の 16 進数を取り出します。',
    },
    { item: '同じ内容のファイル', detail: '2 つ以上のファイルを選ぶと、大きさとハッシュ値が同じファイルの組を知らせます。' },
    { item: 'コピーの形', detail: 'ファイル名、大きさ（バイト）、方式ごとの値を、タブ区切りで出します。' },
  ],
  cautions: [
    '期待する値と一致しても、その値を載せたページ自体が改ざんされていれば意味がありません。値は、配布元の公式のページで確かめてください。',
    'CRC32 は 8 桁（32 ビット）しかないので、中身の違うファイルが同じ値になることがあります。中身が同じかを確かめるときは SHA-256 を使ってください。',
    '2 桁ごとに空白の入った値（BA 78 16 BF …）は、1 行に収まっていれば、見出しの行と一緒に貼っても読めます。値が途中で折り返されて 2 行に分かれていると、取り出せません。',
    '方式を後から足すと、計算の済んだファイルも読み直します。大きなファイルでは、最初に方式を選んでからファイルを落としてください。',
  ],
  entries: {
    compare: {
      scene:
        'リリースの作業で、手元のビルド成果物と、本番のサーバーに転送した後のファイルが同じものかを、ファイルを並べて確かめるとき。',
      example: {
        title: '改行コードだけが違う 2 つのファイル',
        input: `1 つ目（改行は CRLF）:\n${CRLF_FILE.replace(/\r\n/g, '\n')}2 つ目（改行は LF）:\n${LF_FILE}`,
        output: compare(CRLF_FILE, LF_FILE),
        note: '見た目が同じでも、FTP のテキストモードなどで改行が変わると、大きさもハッシュ値も変わります。',
      },
      points: [
        '大きさと、選んだ方式のハッシュ値の両方が同じときだけ「同じ内容です」と出します。方式を何も選んでいないときは SHA-256 で比べます。',
        'ファイル名や更新日時は比べません。名前の違う 2 つのファイルでも、中身が同じなら同じと出ます。',
      ],
    },
    text: {
      scene:
        'テストデータに入れる、パスワードのハッシュ値や API の署名の期待値を作るとき、文字列のハッシュ値をその場で出したいとき。',
      example: {
        title: '最後の改行の有無',
        input: `「${WORD}」と、「${WORD}」の後ろに改行を 1 つ付けたもの`,
        output: [`${WORD}`, ...values(WORD, ['sha256', 'md5']), '', `${WORD}（改行付き）`, ...values(`${WORD}\n`, ['sha256', 'md5'])].join('\n'),
        note: '1 バイトの改行で、値は全く別のものになります。',
      },
      points: [
        '文字は UTF-8 のバイト列にしてから計算します。Shift_JIS で保存したファイルのハッシュ値とは、日本語を含むと一致しません。',
        '欄の最後の改行も文字に含みます。シェルの echo は最後に改行を付けるので、echo の結果をハッシュにかけた値と比べるときは echo -n の値と比べてください。',
      ],
    },
  },
};
