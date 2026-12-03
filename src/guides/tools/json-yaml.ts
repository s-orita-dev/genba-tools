import type { Guide } from '../types';

export const guide: Guide = {
  scenes: [
    'docker-compose.yml や Kubernetes のマニフェストを、JSON しか受け付けない API や設定画面に渡したいとき。',
    'Ansible（PyYAML）で読ませた設定の値が、書いたつもりの値と違っていた。no や 0755 が別の値として読まれていないかを確かめたいとき。',
    'OpenAPI の定義や CI の設定を YAML で書き直すとき。元の JSON の値を、引用符の要る所だけ囲んで YAML にしたいとき。',
  ],
  steps: [
    '「向き」で、YAML を JSON にするか、JSON を YAML にするかを選びます。',
    'YAML か JSON を貼ります。',
    '字下げの幅を選びます。YAML を JSON にするときは、1 行に詰めることもできます。',
    '結果の下の赤い枠を読みます。古いツールで値が変わる書き方が、行と列つきで出ます。',
  ],
  examples: [
    {
      title: 'docker-compose のポートと環境変数',
      input: 'services:\n  db:\n    image: postgres:16\n    ports:\n      - 5432:5432\n      - 22:22\n    environment:\n      ENABLE_SSL: no\n      VERSION: 1.10',
      note: '22:22 と no は文字列として出しますが、YAML 1.1 のツールでは 60 進の数 1342 と false になります。1.10 は数の 1.1 になります。',
    },
    {
      title: '--- で区切った 2 つのマニフェスト',
      input: 'apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: app\n---\napiVersion: v1\nkind: Secret\nmetadata:\n  name: app-secret',
      note: 'ドキュメントが 2 つあるので、2 つの要素の配列にします。',
    },
    {
      title: 'アンカーと << で合わせた設定',
      input: 'base: &base\n  timeout: 30\n  retry: 3\nprod:\n  <<: *base\n  timeout: 60',
      note: '<< で合わせた値を展開し、prod には timeout 60 と retry 3 が入ります。',
    },
    {
      title: '8 進、国名、大きな整数、日付、無限大',
      input: 'mode: 0755\ncountry: NO\nid: 12345678901234567890\nstart: 2024-04-01\nlimit: .inf',
      note: '0755 は 10 進の 755 になります。.inf は JSON で書けないので null にします。',
    },
  ],
  specs: [
    { item: 'YAML の読み方', detail: 'YAML 1.2 として読みます。そのうえで、YAML 1.1 のツール（PyYAML、古い Go の yaml.v2 など）だと別の値になる書き方を知らせます。' },
    { item: '知らせる書き方', detail: 'yes・no・on・off・y・n（真偽値）、0755（8 進）、22:22（60 進）、2024-04-01（日付）、0b101（2 進）、1_000（_ 入りの数）、1.10 のような末尾の 0 が消える小数、桁が多くて丸まる小数、重複したキーです。' },
    { item: 'JSON にするとき', detail: '2^53 を超える整数を丸めずに出し、日本語は \\u の形にしません。コメントは消えます。アンカーとエイリアスは展開します。' },
    { item: 'JSON にできない値', detail: '.inf と .nan は null に、!Ref のような知らないタグは、タグを外した値にして知らせます。' },
    { item: 'YAML にするとき', detail: '"no"・"on"・"010"・"1:30"・"null"・"true" のように、引用符を外すと別の値になる文字列に引用符を付けます。改行を含む文字列は | の形で書きます。' },
    { item: '読めないとき', detail: '何行何列目かと、字下げのタブ、閉じていない引用符などの原因を出します。' },
  ],
  cautions: [
    'YAML のコメントは JSON に入りません。JSON から YAML に戻しても、コメントは戻りません。',
    'このツールは YAML 1.2 として変換します。変換した結果が正しくても、読み込むツールが YAML 1.1 なら、知らせた所は別の値になります。赤い枠に出た値は、引用符で囲んでから使ってください。',
  ],
  entries: {
    'json-to-yaml': {
      scene:
        'API の応答や JSON の設定を、Helm の values.yaml や GitHub Actions の設定に書き写すとき。国名の NO やバージョンの 1.10 が、YAML にした途端に別の値として読まれないようにしたいとき。',
      example: {
        title: '引用符の要る文字列と、改行を含む文字列',
        input: '{"country": "NO", "mode": "0755", "enabled": "on", "port": "22:22", "version": "1.10", "name": "設定", "memo": "1 行目\\n2 行目"}',
        note: 'NO・0755・on・22:22・1.10 には引用符を付け、日本語の値には付けません。改行を含む memo は |- の形で書きます。',
      },
      points: [
        '数の 1.10 と文字列の "1.10" は、JSON の時点で別の値です。JSON に数で書かれていれば、YAML でも数の 1.1 として出ます。',
        '空白 2 つの字下げが最初の設定です。既存の YAML に書き足すときは、そのファイルの字下げに合わせて 2 か 4 を選んでください。',
      ],
    },
  },
};
