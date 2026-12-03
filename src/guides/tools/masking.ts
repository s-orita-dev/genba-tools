import { MASK_KINDS, countByKind, labelOf, mask, type MaskKind } from '../../lib/masking/masking';
import type { Guide } from '../types';

/** 画面の「伏せた結果」と、その上に出る種類ごとの内訳を並べる。 */
function masked(text: string, words: readonly string[] = [], kinds: readonly MaskKind[] = MASK_KINDS): string {
  const result = mask(text, { kinds: new Set(kinds), words });
  const counts = countByKind(result.masked, result.mapping).map(
    ({ kind, occurrences, values }) => `${labelOf(kind)}: ${occurrences} か所（値は ${values} 種類）`,
  );
  return [result.masked, '', ...counts].join('\n');
}

// IP は文書用の範囲（192.0.2.0/24、198.51.100.0/24、2001:db8::/32）、メールは example.com の、作り物の値。
const APP_LOG = [
  '2026-04-01 10:00:01 INFO login user=taro@example.com from 192.0.2.10',
  '2026-04-01 10:00:02 WARN retry host=192.0.2.10 password=Passw0rd!',
  '2026-04-01 10:00:03 INFO call api Authorization: Bearer abcDEF123.xyz',
  '2026-04-01 10:00:04 INFO from 2001:db8::1 tel 03-1234-5678',
].join('\n');

const LOOKALIKE = [
  'version 1.2.3.4 build 1.2.3.4.5',
  'addr 198.51.100.256 port 192.0.2.1:8080',
  'date 01-02-2024 tel 0312345678 mobile 09012345678',
  'db01.example.local に接続',
].join('\n');

const WORDS_TEXT = [
  'テスト商事の山田太郎様より問い合わせ。',
  '山田様の端末 192.0.2.20 で再現。',
  '前回の調査メモ: <IP_1> は社内の中継サーバー。',
].join('\n');

export const guide: Guide = {
  scenes: [
    '本番の障害のログを生成 AI に貼って原因の見当を付けたいが、客先の IP アドレスやメールアドレスを外に出せないとき。',
    '問い合わせのチケットに設定ファイルを貼る前に、password= や api_key: の値だけを消しておきたいとき。',
    'AI の答えに出てきた <IP_1> のような仮の値を、対応表で元の値に戻して、手元の調査メモにまとめるとき。',
  ],
  steps: [
    '「伏せる」を選び、ログを欄に貼ります。10 MB までのファイルも読めます。',
    '伏せる種類のチェックを確かめます。社名・氏名・ホスト名は「追加で伏せる語」に 1 行に 1 つ書きます。',
    '「伏せた結果」を目で確かめてから、「伏せた結果をコピー」で AI に渡します。',
    'AI の答えが返ったら「元に戻す」を選び、答えを貼ります。同じ画面で伏せた後なら、対応表を選び直さなくても戻せます。',
  ],
  examples: [
    {
      title: 'アプリのログ（IP・メール・パスワード・トークン）',
      input: APP_LOG,
      output: masked(APP_LOG),
      note: '同じ 192.0.2.10 は 2 回とも <IP_1> です。password= や Bearer は、キーの名前を残して値だけを置き換えます。',
    },
    {
      title: '見分けにくい値',
      input: LOOKALIKE,
      output: masked(LOOKALIKE),
      note: '4 つに区切った版数（1.2.3.4）は IP として伏せます。198.51.100.256 のような範囲外の値、ハイフンの無い固定電話、ホスト名は伏せません。',
    },
    {
      title: '追加で伏せる語に「テスト商事」「山田太郎」「山田」を入れた例',
      input: WORDS_TEXT,
      output: masked(WORDS_TEXT, ['テスト商事', '山田太郎', '山田']),
      note: '「山田太郎」を先に置き換えるので、「山田」と分かれません。元の文章にあった <IP_1> は使わず、新しい IP は <IP_2> になります。',
    },
  ],
  specs: [
    {
      item: '伏せる種類',
      detail: 'IPv4 アドレス、IPv6 アドレス、メールアドレス、パスワード・キー・トークン、電話番号、追加で伏せる語。種類ごとにチェックで外せます。',
    },
    {
      item: 'パスワード・キー・トークン',
      detail: 'AWS のアクセスキー（AKIA・ASIA で始まる 20 文字）、JWT、Bearer の後ろの値、password・passwd・pwd・secret・token・api_key・access_key・private_key などの名前に続く値（= か : の後ろ）。',
    },
    {
      item: '電話番号',
      detail: 'ハイフンで区切った 10〜11 桁の番号、+81 で始まる番号、ハイフンの無い 070・080・090 の 11 桁。',
    },
    { item: '仮の値の付け方', detail: '<IP_1>・<EMAIL_1> のように、種類ごとに出てきた順の番号を振ります。同じ値には同じ仮の値を使います。' },
    {
      item: '対応表',
      detail: 'JSON（masking-mapping.json）で保存します。中身は仮の値・元の値・種類の組です。戻すときは 5 MB までの対応表を読めます。',
    },
    { item: '重なったとき', detail: '先に始まるほう、同じ位置なら長いほうを採ります。追加で伏せる語は、長い語から先に置き換えます。' },
  ],
  cautions: [
    'ホスト名（db01.example.local など）、URL のパス、社員番号、ハイフンの無い固定電話の番号は、自動では伏せません。伏せたいものは「追加で伏せる語」に書いてください。',
    '版数や OID のように数字を 4 つ点で区切った値は、IP アドレスとして伏せます。AI に版数を読ませたいときは、IPv4 のチェックを外してください。',
    '番号は伏せる文章の中で出てきた順に振ります。伏せる文章を変えると、同じ <IP_1> が別の値を指します。戻すときは、AI に渡した結果をコピーしたとき（か保存したとき）の対応表を使ってください。',
    '対応表には元の値がそのまま入っています。AI やチャットに貼らないでください。',
  ],
  entries: {},
};
