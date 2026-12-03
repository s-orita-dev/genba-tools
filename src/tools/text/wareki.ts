import { optBoolean, optString, tableResult, type OptionValues, type TextResult, type TextTool } from '../types';
import { formatSeireki, type SeirekiFormat } from '../../lib/date/date';
import { ERAS, eraYearText, formatWareki, matchWareki, normalizeDateText, parseDate, warekiToYmd, type Parsed, type WarekiFormat } from '../../lib/date/wareki';

const SEIREKI_YEAR = /^(\d{4})年?$/;

interface Converted {
  output: string;
  note?: string;
}

function convertLine(line: string, options: { seireki: SeirekiFormat; wareki: WarekiFormat; gannen: boolean }): Parsed<Converted> {
  const s = normalizeDateText(line);

  // 西暦の年だけ: その年にあった元号を全部出す（1989 年は昭和64年と平成元年）。
  const yearOnly = SEIREKI_YEAR.exec(s);
  if (yearOnly) {
    const y = Number(yearOnly[1]);
    const first = ERAS[0];
    if (!first || y < first.firstYear) return { ok: false, message: `${y}年は明治より前なので、和暦に変換できません。` };
    const eras = ERAS.filter((era, i) => era.firstYear <= y && y <= (ERAS[i + 1]?.firstYear ?? Infinity));
    const output = eras.map((era) => eraYearText(era, y - era.firstYear + 1, options.wareki, options.gannen)).join('・');
    return { ok: true, value: { output } };
  }

  const wareki = matchWareki(s);
  if (wareki && wareki.month === undefined) {
    // 和暦の年だけ。
    const { era, next, year } = wareki;
    if (year < 1) return { ok: false, message: `${era.name}0年はありません。元年（1年）から入れてください。` };
    const y = era.firstYear + year - 1;
    const output = options.seireki === 'kanji' ? `${y}年` : String(y);
    const lastYear = next ? next.firstYear - era.firstYear + 1 : undefined;
    const note =
      lastYear !== undefined && year > lastYear ? `${era.name}は${lastYear}年までです。西暦の年として変換しました。` : undefined;
    return { ok: true, value: { output, note } };
  }

  if (wareki) {
    const date = warekiToYmd(wareki);
    return date.ok ? { ok: true, value: { output: formatSeireki(date.value, options.seireki), note: date.note } } : date;
  }

  const date = parseDate(line);
  if (!date.ok) return date;
  const output = formatWareki(date.value, options.wareki, options.gannen);
  if (output === undefined) {
    return {
      ok: false,
      message: `${formatSeireki(date.value, 'kanji')}は明治5年以前（旧暦の時代）なので、日付では変換しません。年だけを入れると変換します。`,
    };
  }
  return { ok: true, value: { output } };
}

function run(input: string, options: OptionValues): TextResult {
  const settings = {
    seireki: optString(options, 'seirekiFormat') as SeirekiFormat,
    wareki: optString(options, 'warekiFormat') as WarekiFormat,
    gannen: optBoolean(options, 'gannen'),
  };
  const showInput = optBoolean(options, 'showInput');
  // 読み替えた日付（改元後の日付など）と読めない行は、見落とすと行の値を取り違えるので、どれも注意として出す。
  const warnings: string[] = [];
  // 結果は入力と同じ行に出す。Excel の列に貼り戻したときに、行がずれないようにするため。
  const rows = input.split(/\r?\n/).map((line, i): string[] => {
    // 空の行は空のまま残す。元の値と並べるときも、タブを入れない空の行にする。
    if (line.trim() === '') return [];
    const result = convertLine(line, settings);
    let output = '';
    if (result.ok) {
      output = result.value.output;
      if (result.value.note) warnings.push(`${i + 1} 行目: ${result.value.note}`);
    } else {
      // 空にすると、貼り戻したときに空の行と見分けられず、気づかないまま行がずれる。
      output = '（読めません）';
      warnings.push(`${i + 1} 行目: ${result.message}`);
    }
    return showInput ? [line.trim(), output] : [output];
  });
  if (!showInput) return { ok: true, output: rows.map((row) => row[0] ?? '').join('\n'), warnings };
  // 見出しの行は付けない。Excel の列に貼り戻したとき、入力と同じ行に結果が来るようにする。
  return tableResult([{ columns: ['元の値', '変換した結果'], rows, columnsInOutput: false }], { warnings });
}

export const tool: TextTool = {
  slug: 'wareki',
  name: '和暦と西暦の変換',
  summary:
    '令和6年4月1日、R6.4.1、2024/04/01、20240401 などを読み、和暦と西暦を相互に変換します。1 行に 1 つずつ、まとめて変換できます。',
  category: 'datetime',
  input: { label: '変換する日付（1 行に 1 つ）', placeholder: '令和6年4月1日\nH31.4.30\n2019/05/01\n1989' },
  options: [
    {
      kind: 'select',
      id: 'seirekiFormat',
      label: '西暦の書き方',
      choices: [
        { value: 'slash', label: '2024/04/01' },
        { value: 'hyphen', label: '2024-04-01' },
        { value: 'kanji', label: '2024年4月1日' },
        { value: 'compact', label: '20240401' },
      ],
      default: 'slash',
    },
    {
      kind: 'select',
      id: 'warekiFormat',
      label: '和暦の書き方',
      choices: [
        { value: 'kanji', label: '令和6年4月1日' },
        { value: 'alpha', label: 'R6.4.1' },
        { value: 'alpha-pad', label: 'R06.04.01' },
      ],
      default: 'kanji',
    },
    { kind: 'checkbox', id: 'gannen', label: '1 年を「元年」と書く', default: true },
    { kind: 'checkbox', id: 'showInput', label: '元の値と結果をタブで並べる', default: false },
  ],
  output: { label: '変換した結果', fileName: 'wareki.txt' },
  run,
  entries: [
    {
      slug: 'to-seireki',
      title: '令和・平成・昭和を西暦に変換',
      summary: '和暦の日付や年を西暦にします。R6.4.1 や H31.4.30 のような略した形も読めます。',
      preset: { seirekiFormat: 'slash', showInput: false },
    },
    {
      slug: 'to-wareki',
      title: '西暦を和暦に変換',
      summary: '西暦の日付を「令和6年4月1日」の形にします。改元の日をまたぐ日付も、その日の元号で出します。',
      preset: { warekiFormat: 'kanji', gannen: true, showInput: false },
    },
    {
      slug: 'showa-birthday',
      title: '昭和・平成の生年月日を西暦に変換',
      summary: '生年月日の一覧を西暦の 8 桁（19650401）にし、元の値と並べて出します。名簿を Excel で取り込むときに使います。',
      preset: { seirekiFormat: 'compact', showInput: true },
    },
  ],
};
