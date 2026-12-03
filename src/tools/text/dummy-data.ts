import { optBoolean, optNumber, optString, tableResult, type OptionValues, type TextResult, type TextTool } from '../types';
import { civilFromDays, daysFromCivil, daysInMonth, formatSeireki, type Ymd } from '../../lib/date/date';
import { toHankakuKana, toKatakana, toRomaji } from '../../lib/dummy-data/kana';
import { FEMALE_NAMES, MALE_NAMES, SURNAMES, type NamePart } from '../../lib/dummy-data/names';
import {
  AREA_CODES,
  BUILDING_HEADS,
  BUILDING_NAMES,
  CITY_TAILS,
  COMPANY_FORMS,
  COMPANY_HEADS,
  COMPANY_TAILS,
  EMAIL_DOMAINS,
  MOBILE_PREFIXES,
  PLACE_HEADS,
  PREFECTURES,
  TOWN_TAILS,
} from '../../lib/dummy-data/places';
import { createRandom, type Random } from '../../lib/dummy-data/random';

// 1 行分の人。どの項目を選んでも、ほかの項目の値が変わらないように、全部の項目を毎回作る。
interface Person {
  no: number;
  sei: NamePart;
  mei: NamePart;
  gender: '男' | '女';
  birth: Ymd;
  age: number;
  postal: string;
  pref: string;
  city: string;
  town: string;
  banchi: string;
  building: string;
  phone: string;
  mobile: string;
  email: string;
  company: string;
}

// 境界のテストに使う人。混ぜる設定のとき、決まった行をこの人に置き換える。
const EDGE_CASES: readonly { label: string; sei: NamePart; mei: NamePart; gender: '男' | '女' }[] = [
  { label: '長い名前', sei: { kanji: '勘解由小路', kana: 'かでのこうじ' }, mei: { kanji: '衛門之丞', kana: 'えもんのじょう' }, gender: '男' },
  { label: '1 文字の姓と名', sei: { kanji: '林', kana: 'はやし' }, mei: { kanji: '一', kana: 'はじめ' }, gender: '男' },
  { label: '機種依存文字の髙', sei: { kanji: '髙橋', kana: 'たかはし' }, mei: { kanji: '健太', kana: 'けんた' }, gender: '男' },
  { label: '機種依存文字の﨑', sei: { kanji: '山﨑', kana: 'やまざき' }, mei: { kanji: '美穂', kana: 'みほ' }, gender: '女' },
  { label: 'Shift_JIS にない字の濵', sei: { kanji: '濵田', kana: 'はまだ' }, mei: { kanji: 'さくら', kana: 'さくら' }, gender: '女' },
  { label: '名に半角スペース', sei: { kanji: 'スミス', kana: 'すみす' }, mei: { kanji: 'ジョン ポール', kana: 'じょん ぽーる' }, gender: '男' },
  { label: 'サロゲートペアの字の𠮷', sei: { kanji: '𠮷田', kana: 'よしだ' }, mei: { kanji: '陽菜', kana: 'ひな' }, gender: '女' },
];

const pad = (n: number, width: number) => String(n).padStart(width, '0');
const digits = (random: Random, width: number) => pad(random.int(10 ** width), width);

/** 年齢を数える日に、その年齢になる生年月日の範囲（日の通し番号）。 */
function birthRange(base: Ymd, ageMin: number, ageMax: number): [number, number] {
  const shift = (years: number) => {
    const y = base.y - years;
    return daysFromCivil({ y, m: base.m, d: Math.min(base.d, daysInMonth(y, base.m)) });
  };
  return [shift(ageMax + 1) + 1, shift(ageMin)];
}

function ageAt(birth: Ymd, base: Ymd): number {
  const beforeBirthday = base.m < birth.m || (base.m === birth.m && base.d < birth.d);
  return base.y - birth.y - (beforeBirthday ? 1 : 0);
}

function makePerson(no: number, random: Random, base: Ymd, range: [number, number], hyphen: string): Person {
  const gender = random.next() < 0.5 ? '男' : '女';
  const sei = random.pick(SURNAMES);
  const mei = random.pick(gender === '男' ? MALE_NAMES : FEMALE_NAMES);
  const birth = civilFromDays(range[0] + random.int(range[1] - range[0] + 1));
  const head = () => random.pick(PLACE_HEADS);
  const city = head() + random.pick(CITY_TAILS);
  const town = head() + random.pick(TOWN_TAILS);
  const building =
    random.next() < 0.4 ? `${random.pick(BUILDING_HEADS)}${random.pick(BUILDING_NAMES)} ${1 + random.int(9)}${pad(1 + random.int(10), 2)}号室` : '';
  const company = random.next() < 0.5
    ? `${random.pick(COMPANY_FORMS)}${random.pick(COMPANY_HEADS)}${random.pick(COMPANY_TAILS)}`
    : `${random.pick(COMPANY_HEADS)}${random.pick(COMPANY_TAILS)}${random.pick(COMPANY_FORMS)}`;
  return {
    no,
    sei,
    mei,
    gender,
    birth,
    age: ageAt(birth, base),
    // 郵便番号は 000 で始める。日本の郵便番号は 001 から始まり、000 は使われていない。
    postal: `000${hyphen}${digits(random, 4)}`,
    pref: random.pick(PREFECTURES),
    city,
    town,
    banchi: `${1 + random.int(9)}丁目${1 + random.int(30)}-${1 + random.int(20)}`,
    building,
    // 固定電話は市内局番の先頭を 0 にする。携帯は 090・080・070 の次の桁を 0 にする。どちらも番号計画で使わない桁。
    phone: `${random.pick(AREA_CODES)}${hyphen}0${digits(random, 2)}${hyphen}${digits(random, 4)}`,
    mobile: `${random.pick(MOBILE_PREFIXES)}${hyphen}0${digits(random, 3)}${hyphen}${digits(random, 4)}`,
    email: emailOf(no, sei, mei, random.pick(EMAIL_DOMAINS)),
    company,
  };
}

/** 名.姓 と行の番号から作る。番号を付けて、同じ名前の人がいてもアドレスが重ならないようにする。 */
function emailOf(no: number, sei: NamePart, mei: NamePart, domain: string): string {
  const ascii = (kana: string) => toRomaji(kana).toLowerCase().replace(/[^a-z0-9]/g, '');
  return `${ascii(mei.kana)}.${ascii(sei.kana)}${no}@${domain}`;
}

// ---- 項目 ----

type KanaStyle = 'katakana' | 'hankaku' | 'hiragana' | 'romaji';

interface Context {
  kana: KanaStyle;
  /** 漢字の姓と名の間。 */
  space: string;
  /** カナの姓と名の間。半角カナとローマ字では、全角スペースを半角にする。 */
  kanaSpace: string;
  dateStyle: 'slash' | 'hyphen';
  id: (no: number) => string;
}

function reading(kana: string, style: KanaStyle): string {
  switch (style) {
    case 'katakana':
      return toKatakana(kana);
    case 'hankaku':
      return toHankakuKana(toKatakana(kana));
    case 'hiragana':
      return kana;
    case 'romaji':
      return kana.split(' ').map(toRomaji).join(' ');
  }
}

interface Field {
  name: string;
  /** 数として出す項目（INSERT 文と JSON で引用符を付けない）。 */
  numeric?: (ctx: Context) => boolean;
  value(person: Person, ctx: Context): string;
}

const FIELDS: readonly Field[] = [
  { name: 'ID', numeric: (ctx) => /^\d+$/.test(ctx.id(1)), value: (p, ctx) => ctx.id(p.no) },
  { name: '氏名', value: (p, ctx) => `${p.sei.kanji}${ctx.space}${p.mei.kanji}` },
  { name: '姓', value: (p) => p.sei.kanji },
  { name: '名', value: (p) => p.mei.kanji },
  { name: 'フリガナ', value: (p, ctx) => `${reading(p.sei.kana, ctx.kana)}${ctx.kanaSpace}${reading(p.mei.kana, ctx.kana)}` },
  { name: 'セイ', value: (p, ctx) => reading(p.sei.kana, ctx.kana) },
  { name: 'メイ', value: (p, ctx) => reading(p.mei.kana, ctx.kana) },
  { name: '性別', value: (p) => p.gender },
  { name: '生年月日', value: (p, ctx) => formatSeireki(p.birth, ctx.dateStyle) },
  { name: '年齢', numeric: () => true, value: (p) => String(p.age) },
  { name: '郵便番号', value: (p) => p.postal },
  { name: '住所', value: (p) => `${p.pref}${p.city}${p.town}${p.banchi}${p.building ? ` ${p.building}` : ''}` },
  { name: '都道府県', value: (p) => p.pref },
  { name: '市区町村', value: (p) => p.city },
  { name: '町名', value: (p) => p.town },
  { name: '番地', value: (p) => p.banchi },
  { name: '建物', value: (p) => p.building },
  { name: '電話番号', value: (p) => p.phone },
  { name: '携帯電話', value: (p) => p.mobile },
  { name: 'メールアドレス', value: (p) => p.email },
  { name: '会社名', value: (p) => p.company },
];

const ALIASES: Readonly<Record<string, string>> = {
  カナ: 'フリガナ',
  ふりがな: 'フリガナ',
  電話: '電話番号',
  固定電話: '電話番号',
  携帯: '携帯電話',
  携帯電話番号: '携帯電話',
  メール: 'メールアドレス',
  会社: '会社名',
  生年月日と年齢: '生年月日',
};

const FIELD_NAMES = FIELDS.map((f) => f.name).join('、');

function parseFields(text: string): { ok: true; fields: Field[] } | { ok: false; message: string } {
  const names = text.normalize('NFKC').split(/[,、，\s]+/).filter((s) => s !== '');
  if (names.length === 0) return { ok: false, message: `作る項目を入れてください。使える項目: ${FIELD_NAMES}` };
  const fields: Field[] = [];
  const unknown: string[] = [];
  for (const name of names) {
    // NFKC で半角カナは全角になる。項目の名前はすべて全角なので、そのまま比べられる。
    const canonical = ALIASES[name] ?? (name.toUpperCase() === 'ID' ? 'ID' : name);
    const field = FIELDS.find((f) => f.name === canonical);
    if (field) fields.push(field);
    else unknown.push(name);
  }
  if (unknown.length > 0) return { ok: false, message: `「${unknown.join('」「')}」は作れる項目にありません。使える項目: ${FIELD_NAMES}` };
  return { ok: true, fields };
}

// ---- 出力の形 ----

type Format = 'tsv' | 'csv' | 'sql' | 'json';

function csvCell(value: string): string {
  return /[",\n\r]|^\s|\s$/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

function sqlValue(value: string, numeric: boolean): string {
  return numeric ? value : `'${value.replace(/'/g, "''")}'`;
}

function edgePositions(count: number): number[] {
  // 混ぜる行は、全体に散らばるように等間隔に置く。件数が足りなければ先頭から置く。
  const n = Math.min(EDGE_CASES.length, count);
  if (count <= EDGE_CASES.length) return Array.from({ length: n }, (_, i) => i + 1);
  return Array.from({ length: n }, (_, i) => Math.floor(((i + 1) * count) / (n + 1)) + 1);
}

const MAX_COUNT = 10_000;

function run(_input: string, options: OptionValues): TextResult {
  const count = optNumber(options, 'count');
  if (!Number.isInteger(count) || count < 1 || count > MAX_COUNT) {
    return { ok: false, message: `件数は 1 から ${MAX_COUNT.toLocaleString('en-US')} までの整数で入れてください。` };
  }
  const parsed = parseFields(optString(options, 'fields'));
  if (!parsed.ok) return parsed;
  const fields = parsed.fields;

  const ageMin = optNumber(options, 'ageMin');
  const ageMax = optNumber(options, 'ageMax');
  if (!Number.isInteger(ageMin) || !Number.isInteger(ageMax) || ageMin < 0 || ageMax > 120) {
    return { ok: false, message: '年齢の下限と上限は、0 から 120 までの整数で入れてください。' };
  }
  if (ageMin > ageMax) return { ok: false, message: '年齢の下限が上限より大きくなっています。入れ替えてください。' };
  const baseText = optString(options, 'baseDate');
  const baseMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(baseText);
  const usesAge = fields.some((f) => f.name === '生年月日' || f.name === '年齢');
  if (!baseMatch && usesAge) return { ok: false, message: '生年月日と年齢を作るには、年齢を数える日を選んでください。' };
  // 生年月日を選ばないときも、ほかの項目の値が変わらないように、同じ日から作る。
  const base: Ymd = baseMatch ? { y: Number(baseMatch[1]), m: Number(baseMatch[2]), d: Number(baseMatch[3]) } : { y: 2000, m: 1, d: 1 };

  const format = optString(options, 'format') as Format;
  const kana = optString(options, 'kanaStyle') as KanaStyle;
  const separator = optString(options, 'separator');
  const space = separator === 'zenkaku' ? '　' : separator === 'hankaku' ? ' ' : '';
  const kanaSpace = space === '　' && (kana === 'hankaku' || kana === 'romaji') ? ' ' : space;
  const idPrefix = optString(options, 'idPrefix');
  const idStart = Math.trunc(optNumber(options, 'idStart'));
  const idWidth = String(idStart + count - 1).length;
  const ctx: Context = {
    kana,
    space,
    kanaSpace,
    // INSERT 文と JSON は、データベースが読みやすい 2024-04-01 の形にする。
    dateStyle: format === 'sql' || format === 'json' ? 'hyphen' : 'slash',
    id: (no) => (idPrefix === '' ? String(idStart + no - 1) : `${idPrefix}${pad(idStart + no - 1, idWidth)}`),
  };

  const random = createRandom(optNumber(options, 'seed'));
  const hyphen = optBoolean(options, 'hyphen') ? '-' : '';
  const range = birthRange(base, ageMin, ageMax);
  const people: Person[] = [];
  for (let no = 1; no <= count; no++) people.push(makePerson(no, random, base, range, hyphen));

  const notes: string[] = [];
  if (optBoolean(options, 'edgeCases')) {
    const positions = edgePositions(count);
    positions.forEach((position, i) => {
      const edge = EDGE_CASES[i];
      const person = people[position - 1];
      if (!edge || !person) return;
      const domain = person.email.split('@')[1] ?? '';
      people[position - 1] = { ...person, sei: edge.sei, mei: edge.mei, gender: edge.gender, email: emailOf(position, edge.sei, edge.mei, domain) };
      notes.push(`${position} 行目: ${edge.label}（${edge.sei.kanji} ${edge.mei.kanji}）`);
    });
    if (positions.length < EDGE_CASES.length) {
      notes.push(`件数が少ないので、境界の値 ${EDGE_CASES.length} 種類のうち ${positions.length} 種類だけを混ぜました。`);
    }
  }
  notes.push(...aboutFields(fields));

  const columns = fields.map((f) => f.name);
  const rows = people.map((p) => fields.map((f) => f.value(p, ctx)));
  switch (format) {
    case 'tsv':
      return tableResult([{ columns, rows }], { notes });
    case 'csv':
      return { ok: true, output: [columns, ...rows].map((row) => row.map(csvCell).join(',')).join('\n'), notes };
    case 'sql': {
      const numeric = fields.map((f) => f.numeric?.(ctx) ?? false);
      const lines = rows.map((row) => `(${row.map((v, i) => sqlValue(v, numeric[i] ?? false)).join(', ')})`);
      return {
        ok: true,
        output: `${lines.join(',\n')};`,
        notes: [`列の並びは ${columns.join(', ')} です。INSERT INTO テーブル名 (列名, …) VALUES の後ろに貼ってください。`, ...notes],
      };
    }
    case 'json': {
      const objects = people.map((p) =>
        Object.fromEntries(fields.map((f) => [f.name, f.numeric?.(ctx) ? Number(f.value(p, ctx)) : f.value(p, ctx)])),
      );
      return { ok: true, output: JSON.stringify(objects, null, 2), notes };
    }
  }
}

/** 選んだ項目について、作り物であることと作り方を知らせる。 */
function aboutFields(fields: readonly Field[]): string[] {
  const has = (...names: string[]) => fields.some((f) => names.includes(f.name));
  const notes: string[] = [];
  if (has('氏名', '姓', '名', 'フリガナ', 'セイ', 'メイ')) notes.push('氏名は、よくある姓 120 個と名 110 個を組み合わせた作り物です。');
  if (has('郵便番号', '住所', '都道府県', '市区町村', '町名', '番地', '建物')) {
    notes.push('郵便番号は、使われていない 000 で始まる番号です。市区町村と町名は字を組み合わせた作り物で、偶然、実在の地名と同じになることがあります。郵便番号と住所は対応していません。');
  }
  if (has('電話番号', '携帯電話')) {
    notes.push(
      '電話番号は、番号計画で使わない桁にしています。固定電話は市内局番の先頭を 0 に、携帯電話は 090・080・070 の次の桁を 0 にしています。総務省はテストや創作物に使う番号の範囲を定めていないので、将来この桁が使われる可能性はあります。',
    );
  }
  if (has('メールアドレス')) notes.push('メールアドレスのドメインは、例のために予約された example.com・example.net・example.org だけです（RFC 2606）。');
  if (has('会社名')) notes.push('会社名は、よくある語を組み合わせた作り物です。');
  return notes;
}

export const tool: TextTool = {
  slug: 'dummy-data',
  name: '日本の氏名・住所のダミーデータ',
  summary:
    '本物の個人情報を使わずに、テスト用の氏名・フリガナ・住所・電話番号・メールアドレスを作ります。同じ種なら毎回同じデータになるので、テストの手順に書いて作り直せます。',
  category: 'design',
  input: null,
  options: [
    {
      kind: 'text',
      id: 'fields',
      label: '作る項目（並べた順に列になります）',
      default: 'ID,氏名,フリガナ,性別,生年月日,年齢,郵便番号,住所,電話番号,メールアドレス',
      note: `使える項目: ${FIELD_NAMES}。「,」か「、」で区切ります。`,
    },
    { kind: 'number', id: 'count', label: '件数', default: 100, min: 1, max: MAX_COUNT, note: '1 から 10,000 まで。' },
    {
      kind: 'number',
      id: 'seed',
      label: '種',
      default: 1,
      min: 0,
      max: 4294967295,
      note: '種を変えると別のデータになります。同じ種なら、いつ作っても同じデータです。',
    },
    {
      kind: 'select',
      id: 'format',
      label: '出力の形',
      choices: [
        { value: 'tsv', label: '表（タブ区切り）' },
        { value: 'csv', label: 'CSV' },
        { value: 'sql', label: 'INSERT 文の値の並び' },
        { value: 'json', label: 'JSON' },
      ],
      default: 'tsv',
      note: 'INSERT 文と JSON では、生年月日を 2000-01-31 の形にします。',
    },
    {
      kind: 'select',
      id: 'kanaStyle',
      label: 'フリガナの字',
      choices: [
        { value: 'katakana', label: '全角カナ' },
        { value: 'hankaku', label: '半角カナ' },
        { value: 'hiragana', label: 'ひらがな' },
        { value: 'romaji', label: 'ローマ字' },
      ],
      default: 'katakana',
    },
    {
      kind: 'select',
      id: 'separator',
      label: '姓と名の間',
      choices: [
        { value: 'zenkaku', label: '全角スペース' },
        { value: 'hankaku', label: '半角スペース' },
        { value: 'none', label: '空けない' },
      ],
      default: 'zenkaku',
      note: '半角カナとローマ字のフリガナでは、全角スペースの代わりに半角スペースを入れます。',
    },
    { kind: 'checkbox', id: 'hyphen', label: '郵便番号と電話番号にハイフンを入れる', default: true },
    {
      kind: 'date',
      id: 'baseDate',
      label: '年齢を数える日',
      default: '2026-04-01',
      note: '生年月日は、この日の年齢が下限から上限に入るように作ります。',
    },
    { kind: 'number', id: 'ageMin', label: '年齢の下限', default: 20, min: 0, max: 120 },
    { kind: 'number', id: 'ageMax', label: '年齢の上限', default: 65, min: 0, max: 120 },
    { kind: 'number', id: 'idStart', label: 'ID の最初の番号', default: 1, min: 0 },
    {
      kind: 'text',
      id: 'idPrefix',
      label: 'ID の前に付ける文字',
      default: '',
      placeholder: 'USER-',
      note: '入れると、番号の桁を 0 で埋めてそろえます（USER-00001）。',
    },
    {
      kind: 'checkbox',
      id: 'edgeCases',
      label: '境界のテストに使う名前を混ぜる（長い名前、1 文字の姓、髙・﨑・濵、半角スペース、𠮷）',
      default: false,
    },
  ],
  output: { label: 'ダミーデータ', fileName: 'dummy-data.txt' },
  run,
  entries: [
    {
      slug: 'name-kana',
      title: 'テスト用の氏名とフリガナを作る',
      summary: 'よくある姓と名を組み合わせた氏名に、全角カナのフリガナと性別を付けて出します。半角カナやローマ字にも変えられます。',
      preset: { fields: 'ID,姓,名,セイ,メイ,性別', count: 100 },
    },
    {
      slug: 'address-phone',
      title: 'テスト用の住所と電話番号を作る',
      summary: '実在しない郵便番号・住所・固定電話・携帯電話の番号を作ります。番号は番号計画で使わない桁にしています。',
      preset: { fields: 'ID,氏名,郵便番号,都道府県,市区町村,町名,番地,建物,電話番号,携帯電話' },
    },
    {
      slug: 'customer-csv',
      title: 'ダミーの顧客データを CSV で作る',
      summary: '氏名・フリガナ・生年月日・住所・電話・メール・会社名をそろえた顧客データを、CSV で 1,000 件作ります。',
      preset: {
        fields: 'ID,氏名,フリガナ,性別,生年月日,郵便番号,住所,電話番号,携帯電話,メールアドレス,会社名',
        format: 'csv',
        count: 1000,
      },
    },
    {
      slug: 'edge-case-names',
      title: '文字化けしやすい名前を混ぜたテストデータを作る',
      summary: '髙・﨑・𠮷のような機種依存文字やサロゲートペア、長い名前、1 文字の姓を混ぜます。どの行に混ぜたかを備考に出します。',
      preset: { fields: 'ID,氏名,フリガナ,セイ,メイ', edgeCases: true, count: 50 },
    },
  ],
};
