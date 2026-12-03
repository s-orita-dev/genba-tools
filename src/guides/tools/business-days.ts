import {
  addBusinessDays,
  countBusinessDays,
  parseCompanyHolidays,
  type Calendar,
  type ExcludedDay,
  type Outcome,
} from '../../lib/business-days/business-days';
import { holidaysOf } from '../../lib/business-days/holidays';
import { WEEKDAY_NAMES, formatIso, formatJapanese, parseSeirekiSerial, weekdayOf, type DaySerial } from '../../lib/date/date';
import type { Guide } from '../types';

// 結果は、画面の「結果をコピー」と同じ形（項目と値、空の行、営業日でない日の表）をタブを空白にして書く。

function date(text: string): DaySerial {
  const serial = parseSeirekiSerial(text);
  if (serial === null) throw new Error(`入力例の日付を読めません: ${text}`);
  return serial;
}

function value<T>(outcome: Outcome<T>): T {
  if (!outcome.ok) throw new Error(`入力例を計算できません: ${outcome.message}`);
  return outcome.value;
}

function calendar(company = '', yearEnd = false): Calendar {
  return { companyHolidays: value(parseCompanyHolidays(company)), yearEnd };
}

function table(days: readonly ExcludedDay[], reasonLabel: string, emptyNote: string): string[] {
  if (days.length === 0) return [emptyNote];
  return [`日付 曜日 ${reasonLabel}`, ...days.map((d) => `${formatIso(d.serial)} ${WEEKDAY_NAMES[weekdayOf(d.serial)]} ${d.reason}`)];
}

function add(start: string, days: number, cal: Calendar = calendar(), includeStart = false): string {
  const from = date(start);
  const result = value(addBusinessDays(from, days, cal, includeStart));
  const direction = days >= 0 ? `${days} 営業日後` : `${-days} 営業日前`;
  return [
    `開始日 ${formatJapanese(from)}`,
    `数え方 ${includeStart && days > 0 ? `${direction}（開始日を 1 日目として数える）` : direction}`,
    `求めた日 ${formatJapanese(result.date)}`,
    '',
    ...table(result.excluded, '理由', '間に営業日でない日はありません。'),
  ].join('\n');
}

function count(fromText: string, toText: string, cal: Calendar): string {
  const from = date(fromText);
  const to = date(toText);
  const { businessDays, totalDays, excluded } = value(countBusinessDays(from, to, cal));
  return [
    `期間 ${formatJapanese(from)} 〜 ${formatJapanese(to)}`,
    `日数 ${totalDays} 日`,
    `営業日数 ${businessDays} 日`,
    `営業日でない日 ${excluded.length} 日`,
    '',
    ...table(excluded, '理由', '期間の中に営業日でない日はありません。'),
  ].join('\n');
}

function list(year: number): string {
  const holidays = holidaysOf(year);
  const weekend = holidays.filter((h) => [0, 6].includes(weekdayOf(h.serial))).length;
  return [
    `年 ${year} 年`,
    `祝日と休日 ${holidays.length} 日（うち土日に重なる日 ${weekend} 日）`,
    '',
    ...table(
      holidays.map((h) => ({ serial: h.serial, reason: h.name })),
      '名前',
      '',
    ),
  ].join('\n');
}

const SUMMER = '2026-08-13〜2026-08-14 夏季休業';

export const guide: Guide = {
  scenes: [
    '見積書や作業依頼に「受領から 5 営業日以内」と書くとき、ゴールデンウィークや年末年始をまたいだ実際の日付を出すとき。',
    'リリースの判定会議の日から逆算して、テスト完了の期限を何営業日前に置くかを決めるとき。',
    '月の稼働日数を数えて、要員の工数（人日）を見積もるとき。会社の夏季休業も除いて数えます。',
    '業務システムの営業日カレンダーのテストデータを作るとき、振替休日と国民の休日の入る年を確かめるとき。',
  ],
  steps: [
    '「納期を出す」「営業日数を数える」「祝日の一覧」から、することを選びます。',
    '開始日と営業日数（または期間）を入れます。開始日の最初の値は今日、営業日数の最初の値は 5 です。',
    '年末年始（12 月 29 日〜1 月 3 日）を休みにするかを選び、会社の休日があれば 1 行に 1 つ書きます。',
    '結果の下の表に、間にある営業日でない日とその理由が出ます。「結果をコピー」で、表計算ソフトに貼れる形で取り出せます。',
  ],
  examples: [
    {
      title: 'ゴールデンウィークをまたぐ 5 営業日後',
      input: '開始日: 2026-04-28\n営業日数: 5',
      output: add('2026-04-28', 5),
      note: '2026 年は憲法記念日（5 月 3 日）が日曜なので、5 月 6 日が振替休日になります。',
    },
    {
      title: '会社の夏季休業と山の日を除く',
      input: `開始日: 2026-08-07\n営業日数: 3\n会社の休日: ${SUMMER}`,
      output: add('2026-08-07', 3, calendar(SUMMER)),
      note: '理由の欄で、祝日（山の日）と会社の休日（夏季休業）を見分けられます。',
    },
    {
      title: '開始日を 1 日目として数える',
      input: '開始日: 2026-11-20\n営業日数: 3\n開始日が営業日なら、開始日を 1 日目として数える: 付ける',
      output: add('2026-11-20', 3, calendar(), true),
      note: '付けないときは翌営業日から数えるので、求めた日が 1 営業日後ろにずれます。',
    },
  ],
  specs: [
    { item: '対応する年', detail: '2007〜2099 年。祝日をこの端末の中で、国民の祝日に関する法律の決まりから計算します。外からは取得しません。' },
    {
      item: '営業日でない日',
      detail: '土曜・日曜、国民の祝日、振替休日、国民の休日、会社の休日。年末年始（12 月 29 日〜1 月 3 日）は、選んだときだけ除きます。',
    },
    { item: '数え方', detail: '開始日の翌営業日を 1 日目とします。負の数でさかのぼります。0 は、開始日が営業日ならその日、休みなら次の営業日です。' },
    { item: '営業日数の上限', detail: '前後とも 3,000 営業日までです。' },
    {
      item: '会社の休日の書き方',
      detail: '「2026-10-01 創立記念日」のような日付、または「2026-08-13〜2026-08-15 夏季休業」のような範囲と、続けて理由を書きます。理由は省けます。# から後ろは読み飛ばします。範囲は 1 年までです。',
    },
    { item: '理由の出し方', detail: '日曜の祝日のように理由が重なる日は、祝日の名前、会社の休日、年末年始、曜日の順に 1 つを出します。' },
    { item: '特別な年', detail: '2019 年の即位の日（5 月 1 日）と即位礼正殿の儀の日（10 月 22 日）、2020・2021 年の海の日・スポーツの日・山の日の移動を入れてあります。' },
  ],
  cautions: [
    '祝日が 2027 年まで内閣府の公表と一致することを確かめてあります。2028 年からは、今の法律が続くとした予測です。春分の日と秋分の日は前の年の 2 月に官報で決まるので、遠い先の納期は、その時点で確かめ直してください。',
    '会社の休日は画面を閉じると消えます。毎回同じ休日を使うときは、どこかに書き置いて貼り直してください。',
    '銀行の休業日（12 月 31 日など）や、取引先の休日は入っていません。支払日の計算では、年末年始と会社の休日の欄で補ってください。',
  ],
  entries: {
    'days-before': {
      scene:
        '振込の支払日が決まっていて、経理の締めや承認の期限を「支払日の 3 営業日前」として逆算するとき。連休の明けが支払日だと、期限が連休の前まで大きく下がります。',
      example: {
        title: '連休明けの支払日から 3 営業日前',
        input: '開始日（支払日）: 2026-05-07\n営業日数: -3',
        output: add('2026-05-07', -3),
        note: '5 月 2 日から 6 日までの 5 日間を飛ばすので、求めた日は 4 月 28 日です。',
      },
      points: [
        '「開始日を 1 日目として数える」は、さかのぼるときには効きません。支払日の当日を 1 日目に含めたいときは、営業日数を 1 つ減らしてください。',
        '年末年始の設定は最初は外れています。12 月末や 1 月初めの支払日から逆算するときは、年末年始を休みにするかを確かめてください。',
      ],
    },
    count: {
      scene:
        '年末年始をまたぐ 2 か月の作業期間で、要員の稼働日数を数えて見積もりの人日を出すとき。会社の年末年始の休みを除いた日数が要ります。',
      example: {
        title: '12 月から 1 月の稼働日数（年末年始を除く）',
        input: '開始日: 2026-12-01\n終了日: 2027-01-31\n年末年始を休みにする: 付ける',
        output: count('2026-12-01', '2027-01-31', calendar('', true)),
        note: '元日は年末年始と重なりますが、理由には祝日の名前を出します。',
      },
      points: [
        '開始日と終了日の両方を含めて数えます。「12 月 1 日から 12 月 31 日まで」は 31 日の期間です。',
        'この入口では、年末年始（12 月 29 日〜1 月 3 日）を休みにする設定が付いています。会社の休みが 12 月 28 日からのときは、会社の休日の欄に足してください。',
      ],
    },
    holidays: {
      scene:
        '営業日カレンダーのマスタを作る、またはそのテストデータを作るときに、振替休日と国民の休日を含めたその年の休日を表で受け取りたいとき。',
      example: {
        title: '2026 年の祝日と休日',
        input: '年: 2026',
        output: list(2026),
        note: '2026 年は、敬老の日と秋分の日に挟まれた 9 月 22 日が国民の休日になります。',
      },
      points: [
        '一覧には会社の休日と年末年始は入りません。国の決まりで休みになる日だけです。',
        '土日に重なった祝日も一覧に入ります。日曜の祝日は、その後の振替休日と一緒に出ます。',
      ],
    },
  },
};
