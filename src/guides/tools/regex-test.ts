import { compile, findMatches, sampleById, sampleText, segments, type Sample } from '../../lib/regex-test/regex';
import type { Guide } from '../types';

// 画面は Web Worker の中で動かすが、中身は同じ関数（compile・findMatches）なので、説明文では直接呼ぶ。

function input(pattern: string, flags: string, text: string, replacement?: string): string {
  return [`パターン: ${pattern}`, `フラグ: ${flags || '（なし）'}`, ...(replacement === undefined ? [] : [`置き換える文字: ${replacement}`]), '対象の文章:', text].join('\n');
}

/** 画面の「一致した所」（一致の前に [番号]、一致を【】で囲む）と、一致の一覧。 */
function run(pattern: string, flags: string, text: string, replacement?: string): string {
  const compiled = compile(pattern, flags);
  if (!compiled.ok) return [compiled.message, ...compiled.notes].join('\n');
  const { matches } = findMatches(compiled.regex, text, 10_000);
  const marked = segments(text, matches)
    .map((s) => (s.match === null ? s.text : `[${s.match}]【${s.text}】`))
    .join('');
  const rows = matches.map((m) => {
    const groups = m.groups.map((g, i) => `${i + 1}: ${g ?? '（一致なし）'}`).join(' ');
    return `[${m.no}] ${m.line} 行目 ${m.column} 桁目「${m.text}」${groups ? ` ${groups}` : ''}`;
  });
  const summary =
    matches.length === 0
      ? '一致する所はありません。'
      : `${matches.length} か所に一致しました。${flags.includes('g') ? '' : 'g フラグが無いので、最初の 1 か所だけを探しています。'}`;
  return [
    ...compiled.notes,
    summary,
    '',
    marked,
    ...(rows.length > 0 ? ['', ...rows] : []),
    ...(replacement === undefined ? [] : ['', '置き換えた結果:', text.replace(new RegExp(compiled.regex), replacement)]),
  ].join('\n');
}

function sample(id: string): Sample {
  const found = sampleById(id);
  if (!found) throw new Error(`見本 ${id} がありません`);
  return found;
}

/** 入口の見本の行に、通るか確かめたい行を足して試す。 */
function sampleRun(id: string, extra: readonly string[]): { input: string; output: string } {
  const s = sample(id);
  const text = [sampleText(s), ...extra].join('\n');
  return { input: input(s.pattern, s.flags, text), output: run(s.pattern, s.flags, text) };
}

const LOG_DATE = '受付 2024/4/1 完了 2024/04/15\n予定 2024-05-01';
const DATE_PATTERN = '(\\d{4})/(\\d{1,2})/(\\d{1,2})';

const JAVA_PATTERN = '(?i)error';
const JAVA_TEXT = 'ERROR: timeout\nerror: retry';

const NO_G_TEXT = 'ID: A001, A002, A003';

const ZIP = sampleRun('zip', ['100 0001', '１０００００１']);
const PHONE = sampleRun('phone', ['0120-123-456', '+81-3-1234-5678', '03-12-3456']);
const KATAKANA = sampleRun('katakana', ['ジョン・スミス', 'ヤマダ　タロウ', 'ヵヶヴ']);

const REPLACE_PATTERN = '(?<y>\\d{4})/(?<m>\\d{2})/(?<d>\\d{2})';
const REPLACE_WITH = '$<y>-$<m>-$<d>';
const REPLACE_TEXT = '2024/04/01 作成\n2024/04/15 更新';

export const guide: Guide = {
  scenes: [
    '画面の入力チェック（郵便番号、電話番号、カナ氏名）の正規表現を、テスト仕様書の通る例・通らない例で確かめてから、設計書に書くとき。',
    'Java や C# で書かれた既存の正規表現を、フロントエンドの JavaScript に移すとき、そのまま動くかを確かめるとき。',
    'ログから日付や ID を取り出す正規表現で、グループの番号と中身を表で見ながら直すとき。',
  ],
  steps: [
    'パターンを「/ と / の間に書く部分」の欄に入れ、フラグを選びます。最初は g（すべての一致）だけが付いています。',
    '対象の文章を貼ります。一致した所に [1] のような番号と枠が付き、下の表に行・桁・位置・グループが出ます。',
    '置き換えを試すときは「置き換えも試す」を付け、置き換える文字を入れます。',
    '一致の一覧はタブ区切りでコピーでき、置き換えた結果もコピーできます。',
  ],
  examples: [
    {
      title: '日付をグループで取り出す（区切りがハイフンの行は一致しない）',
      input: input(DATE_PATTERN, 'g', LOG_DATE),
      output: run(DATE_PATTERN, 'g', LOG_DATE),
      note: '【】が画面で枠の付く所です。グループの番号は、左のかっこから 1、2、3 と数えます。',
    },
    {
      title: 'Java の (?i) をそのまま持ってきたパターン',
      input: input(JAVA_PATTERN, 'g', JAVA_TEXT),
      output: run(JAVA_PATTERN, 'g', JAVA_TEXT),
      note: 'JavaScript では先頭の (?i) が誤りになります。大文字と小文字を区別しないときは、i フラグを付けます。',
    },
    {
      title: 'g フラグを外したとき',
      input: input('A\\d{3}', '', NO_G_TEXT),
      output: run('A\\d{3}', '', NO_G_TEXT),
      note: 'JavaScript の exec と同じく、最初の 1 か所だけを探します。',
    },
  ],
  specs: [
    { item: '正規表現の種類', detail: 'ブラウザの JavaScript の RegExp です。フラグは d・g・i・m・s・u・v・y を選べます。' },
    {
      item: 'ほかの言語の書き方',
      detail: '所有的量指定子（*+ など）、アトミックグループ（(?>…)）、先頭のフラグ（(?i)）、\\A・\\Z・\\z、u フラグの無い \\p{…}、(?P<名前>…) を見つけると、JavaScript では使えないか意味が変わることを知らせます。',
    },
    { item: '止める時間', detail: '3 秒たっても終わらないパターンは止めて、知らせます。画面とは別のスレッド（Web Worker）で動かすので、画面は固まりません。' },
    { item: '一致の数', detail: '10,000 か所で打ち切ります。一覧の表は 1,000 か所まで出し、コピーは打ち切るまでの全部です。' },
    { item: '位置の数え方', detail: '行と桁は 1 から数え、桁は文字（コードポイント）で数えます。「位置」は JavaScript の index（UTF-16 の単位、0 から）です。' },
    { item: '置き換え', detail: '$1・$<名前>・$& が使えます。g フラグが無いときは、最初の 1 か所だけを置き換えます。' },
  ],
  cautions: [
    '確かめられるのは JavaScript の正規表現としての動きです。Java・.NET・PHP では、同じパターンでも一致する所が違うことがあります。',
    '\\d は u フラグがあっても半角の数字だけに一致します。全角の数字を通したくないチェックでは、そのままで足ります。',
    '入力チェックの正規表現が通しても、値が正しいとは限りません。日付の 2 月 30 日や、届かないメールアドレスも形が合えば通ります。',
  ],
  entries: {
    zip: {
      scene:
        '会員登録や配送先の画面の、郵便番号の入力チェックを決めるとき。ハイフンの有無をどこまで許すかを、通る例と通らない例で客先と合わせます。',
      example: {
        title: '郵便番号の見本（空白区切りと全角の数字を足した例）',
        ...ZIP,
        note: '各行を ^ と $ で丸ごと確かめるので、m フラグで行ごとに試します。',
      },
      points: [
        '「100 0001」のような空白区切りと、全角の数字は通りません。画面の側で半角にそろえてからチェックするかを、仕様で決めてください。',
        'この形は 3 桁と 4 桁の並びだけを見ます。実在する郵便番号かどうかは確かめません。',
      ],
    },
    phone: {
      scene:
        '問い合わせフォームの電話番号の欄で、どの書き方を受け付けるかを決めるとき。固定電話・携帯電話・フリーダイヤルの番号を並べて、通るものを確かめます。',
      example: {
        title: '電話番号の見本（フリーダイヤルと +81 を足した例）',
        ...PHONE,
        note: '0120-123-456 は最後の組が 3 桁なので通りません。03-12-3456 は桁の合計が足りなくても通ります。',
      },
      points: [
        '最後の組を 4 桁と決めているので、0120 や 0570 で始まる 3 桁区切りの番号は通りません。受け付けるなら最後の組を \\d{3,4} にします。',
        'ハイフンの無い番号と、+81 で始まる国際の書き方は通りません。',
      ],
    },
    katakana: {
      scene:
        '氏名のフリガナの欄を全角カタカナだけにする入力チェックで、外国の方の名前や、姓と名の間の空白をどう扱うかを決めるとき。',
      example: {
        title: '全角カタカナの見本（中黒・全角の空白・小さいカナを足した例）',
        ...KATAKANA,
        note: '「ジョン・スミス」の中黒（・）と、全角の空白は範囲の外なので通りません。',
      },
      points: [
        '[ァ-ヶ] は小さいカナ（ァ・ヵ・ヶ）と「ヴ」を含みますが、中黒（・）と「ヷ」などは含みません。外国の方の名前を受け付けるなら、中黒を足してください。',
        '半角カナ（ｱ など）は通りません。半角カナで入ってくる画面なら、チェックの前に全角に直す必要があります。',
      ],
    },
    replace: {
      scene:
        '移行のデータで「2024/04/01」の形の日付を「2024-04-01」に直すなど、テキストエディタの一括置換に入れる前に、置き換えの結果を確かめるとき。',
      example: {
        title: '名前付きグループで日付の区切りを変える',
        input: input(REPLACE_PATTERN, 'g', REPLACE_TEXT, REPLACE_WITH),
        output: run(REPLACE_PATTERN, 'g', REPLACE_TEXT, REPLACE_WITH),
        note: '$<y> のように、名前付きグループの名前で参照できます。',
      },
      points: [
        '置き換える文字の中のグループの参照は $1 と書きます。秀丸や sed のように \\1 と書くと、「\\1」という文字のまま入ります。',
        'g フラグを外すと、最初の 1 か所だけを置き換えます。一括置換の結果を確かめるときは g を付けたままにしてください。',
      ],
    },
  },
};
