import type { Guide } from '../types';

// 入力例のトークンは、この説明のために作った意味の無い値。署名の部分も「sample-signature」を base64url にしただけ。

export const guide: Guide = {
  scenes: [
    'API の結合テストで 401 が返ったとき、アクセスログに残った Bearer トークンの exp と iat を日本時間で読み、期限切れかどうかを切り分けたいとき。',
    '認証基盤から受け取ったトークンに、設計書どおりのクレーム（sub、roles、scope など）が入っているかを、外部のデコードサイトにトークンを貼らずに確かめたいとき。',
    '障害調査で「ログインした直後に切れる」と問い合わせがあり、発行した側のサーバーの時計がずれていないかを iat と nbf から確かめたいとき。',
  ],
  steps: [
    'トークンを貼ります。「Authorization: Bearer」の付いた行のままでも、引用符で囲んだ値や途中で折り返した値でもかまいません。',
    '「出すもの」で、ヘッダーとペイロードと日時を全部出すか、一部だけを出すかを選びます。',
    '期限が切れているかを知りたいときは、「比べる日時」に日本時間の日時を入れます。空のままだと比べません。',
    '結果の下の備考を読みます。署名を検証していないことと、決まりから外れた書き方（ミリ秒の exp、alg が none など）が出ます。',
  ],
  examples: [
    {
      title: 'Authorization ヘッダーの行をそのまま貼る',
      input:
        'Authorization: Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJ1c2VyLTAwMDEiLCJuYW1lIjoi5bGx55SwIOWkqumDjiIsImlhdCI6MTc2NDcyMDAwMCwibmJmIjoxNzY0NzIwMDAwLCJleHAiOjE3NjQ3MjM2MDB9.c2FtcGxlLXNpZ25hdHVyZQ',
      note: '「[日時の項目]」の行に、exp・nbf・iat が日本時間と UTC で並び、括弧の中に元の数が出ます。',
    },
    {
      title: 'exp をミリ秒で書いたトークン',
      input:
        'eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJiYXRjaC1qb2IiLCJleHAiOjE3NjQ3MjM2MDAwMDB9.c2FtcGxl',
      note: 'exp は 13 桁なので、1000 で割った秒として日時にします。行の最後に「ミリ秒として読みました」と出ます。',
    },
    {
      title: '署名の部分が空のトークン（alg が none）',
      input: 'eyJhbGciOiJub25lIiwidHlwIjoiSldUIn0.eyJzdWIiOiJ0ZXN0LXVzZXIiLCJyb2xlIjoiYWRtaW4ifQ.',
      note: 'ヘッダーの alg が none で、最後の「.」の後ろが空です。このようなトークンを本番の API が受け付けていないかを確かめてください。',
    },
  ],
  specs: [
    { item: '読めるトークン', detail: '「.」で区切った 3 つの部分（ヘッダー.ペイロード.署名）。5 つの部分の暗号化された JWT（JWE）は、ヘッダーだけを出します。' },
    { item: '取り除くもの', detail: '先頭の「Authorization:」と「Bearer」、前後の引用符、空白、改行を取り除いてから読みます。' },
    { item: 'base64url', detail: '「-」と「_」の文字で読みます。標準の Base64 の「+」「/」や、後ろの「=」が混じっていても読み、そのことを備考に出します。' },
    { item: '日時の項目', detail: 'exp・nbf・iat・auth_time の 4 つを、日本時間と UTC の日時にします。12 桁以上の値はミリ秒とみなして 1000 で割ります。' },
    { item: '日時の範囲', detail: '西暦 1 年から 9999 年まで。範囲を外れる値は「日時として読めません」と出します。' },
    {
      item: '比べる日時',
      detail: '「2026-12-03 10:00」の形、日付だけ、Z や +09:00 の付いた日時、10 桁の UNIX 時間、13 桁のミリ秒を読みます。時差の書かれていない日時は日本時間とみなします。',
    },
    { item: '署名', detail: '検証しません。鍵を入れる欄はありません。' },
  ],
  cautions: [
    '署名を検証しないので、中身が読めても、そのトークンが正しく発行されたものとは限りません。改ざんの有無は、鍵を持つサーバーの側で確かめてください。',
    '期限切れかどうかは、「比べる日時」を入れたときだけ出します。この画面は端末の時計を読まないので、今の時刻とは比べません。',
    'exp や nbf を数ではなく文字列（"1764723600"）で書いたトークンも日時にしますが、JWT の決まりでは数です。備考にこの知らせが出たら、受け取る側のライブラリが読めるかを確かめてください。',
  ],
  entries: {
    expiry: {
      scene:
        'ステージングで「数分でログアウトされる」と報告があり、発行したトークンの有効期間と、発行した側のサーバーの時計がずれていないかを確かめたいとき。ペイロードの JSON は出さず、日時の行と比べた結果だけを出します。',
      example: {
        title: '発行した日時が、比べる日時より後になっているトークン',
        input:
          'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJ1c2VyLTAwMDIiLCJpYXQiOjE3NjQ3MjAxMjAsIm5iZiI6MTc2NDcyMDEyMCwiZXhwIjoxNzY0NzIwNDIwfQ.c2FtcGxlLXNpZ25hdHVyZQ',
        options: { compareAt: '2025-12-03 09:00' },
        note: '比べる日時は 9 時 00 分で、iat は 9 時 02 分です。「まだ使えません」と、時計のずれを疑う知らせが出ます。',
      },
      points: [
        '比べる日時は日本時間として読みます。UTC で書かれたログの時刻を入れるときは、末尾に「Z」を付けてください。',
        'exp までの残りは「あと 5 分」のように日・時間・分で出し、秒は切り捨てます。60 秒未満のときだけ秒で出します。',
        'exp の無いトークンに比べる日時を入れると、「期限の無いトークンです」と出ます。',
      ],
    },
  },
};
