import { optBoolean, optString, tableResult, type OptionValues, type TextResult, type TextTool } from '../types';
import { splitLines } from '../../lib/text/text';

type Operation = 'keep' | 'unique' | 'duplicates' | 'count';

const OPERATIONS: readonly string[] = ['keep', 'unique', 'duplicates', 'count'];
const ORDERS: readonly string[] = ['none', 'asc', 'desc', 'frequent'];

interface Group {
  /** 最初に出てきた行。重複を消したときに残す行。 */
  line: string;
  count: number;
  /** 最初に出てきた位置。並べ替えない、または同じ順位のときに使う。 */
  first: number;
}

function run(input: string, options: OptionValues): TextResult {
  const operation = optString(options, 'operation');
  const order = optString(options, 'order');
  if (!OPERATIONS.includes(operation) || !ORDERS.includes(order)) {
    return { ok: false, message: 'することか並べ方が選ばれていません。選び直してください。' };
  }
  const trim = optBoolean(options, 'trim');
  const removeEmpty = optBoolean(options, 'removeEmpty');
  const ignoreCase = optBoolean(options, 'ignoreCase');

  const original = splitLines(input);
  let lines = trim ? original.map((line) => line.trim()) : original;
  // 空白だけの行も空行として消す。
  if (removeEmpty) lines = lines.filter((line) => line.trim() !== '');

  // 大文字と小文字を区別しないときは、比べるための鍵だけを小文字にして、表示は最初の行のまま残す。
  const keyOf = ignoreCase ? (line: string) => line.toLowerCase() : (line: string) => line;
  const groups = new Map<string, Group>();
  lines.forEach((line, i) => {
    const key = keyOf(line);
    const group = groups.get(key);
    if (group) group.count++;
    else groups.set(key, { line, count: 1, first: i });
  });

  const collator = new Intl.Collator('ja', { numeric: optBoolean(options, 'numeric'), sensitivity: ignoreCase ? 'accent' : 'variant' });
  const compare = (a: Group, b: Group): number => {
    const byOrder =
      order === 'asc' ? collator.compare(a.line, b.line)
      : order === 'desc' ? collator.compare(b.line, a.line)
      : order === 'frequent' ? b.count - a.count
      : 0;
    return byOrder || a.first - b.first;
  };

  let output: Group[];
  switch (operation as Operation) {
    case 'keep': {
      // 行をそのまま全部残す。並べ替えるときは、同じ行を 1 つの組として並べる。
      const entries = lines.map((line, i) => ({ ...(groups.get(keyOf(line)) as Group), line, first: i }));
      output = order === 'none' ? entries : entries.sort(compare);
      break;
    }
    case 'unique':
    case 'count':
      output = [...groups.values()].sort(compare);
      break;
    case 'duplicates':
      output = [...groups.values()].filter((g) => g.count > 1).sort(compare);
      break;
  }

  const duplicated = [...groups.values()].filter((g) => g.count > 1).length;
  const notes = [`${original.length} 行を ${output.length} 行にしました。`];
  if (operation !== 'keep') notes.push(`重複していた行は ${duplicated} 種類です（全部で ${groups.size} 種類）。`);
  if (operation === 'count') {
    notes.push('出力は「回数」と「行」をタブで区切っています。Excel に貼ると 2 列になります。');
    // 見出しの行は付けない。貼った先の 1 行目から値が入る形を、これまでどおり保つ。
    const rows = output.map((g) => [String(g.count), g.line]);
    return tableResult([{ columns: ['回数', '行'], rows, columnsInOutput: false }], { notes });
  }
  return { ok: true, output: output.map((g) => g.line).join('\n'), notes };
}

export const tool: TextTool = {
  slug: 'line-tools',
  name: '行の並べ替え・重複の削除・集計',
  summary: '行を並べ替え、重複した行を消し、重複した行だけを取り出し、行ごとの出現回数を数えます。空行と前後の空白も消せます。',
  category: 'text',
  input: { label: '1 行に 1 つずつ並んだ文章', placeholder: 'ここに貼り付けてください' },
  options: [
    {
      kind: 'select',
      id: 'operation',
      label: 'すること',
      choices: [
        { value: 'unique', label: '重複した行を消す（最初の行を残す）' },
        { value: 'duplicates', label: '重複している行だけ取り出す' },
        { value: 'count', label: '行ごとの出現回数を数える' },
        { value: 'keep', label: '行はそのまま全部残す' },
      ],
      default: 'unique',
    },
    {
      kind: 'select',
      id: 'order',
      label: '並べ方',
      choices: [
        { value: 'none', label: '元の順のまま' },
        { value: 'asc', label: '昇順（あいうえお順、A→Z）' },
        { value: 'desc', label: '降順' },
        { value: 'frequent', label: '出現回数の多い順' },
      ],
      default: 'none',
    },
    { kind: 'checkbox', id: 'trim', label: '行頭と行末の空白を消す', default: false },
    { kind: 'checkbox', id: 'removeEmpty', label: '空行を消す', default: false },
    { kind: 'checkbox', id: 'ignoreCase', label: '大文字と小文字を区別しない', default: false },
    {
      kind: 'checkbox',
      id: 'numeric',
      label: '並べるとき、数字を数の大きさで比べる（2 を 10 より前に）',
      default: true,
      showWhen: { id: 'order', equals: ['asc', 'desc'] },
    },
  ],
  output: { label: '処理した結果', fileName: 'lines.txt' },
  run,
  entries: [
    {
      slug: 'remove-duplicate-lines',
      title: '重複した行を消す',
      summary: '同じ行が 2 回以上あるときに、最初の 1 行だけを残します。行の順番は変えません。',
      preset: { operation: 'unique', order: 'none' },
    },
    {
      slug: 'count-line-occurrences',
      title: '行ごとの出現回数を数える',
      summary: '同じ行が何回出てくるかを、多い順に数えます。ログのエラーの種類や、一覧の重複を集計するときに使います。',
      preset: { operation: 'count', order: 'frequent', trim: true, removeEmpty: true },
    },
    {
      slug: 'sort-lines',
      title: '行を並べ替える（数字は数の順）',
      summary: '行をあいうえお順・A→Z の順に並べます。「item2」は「item10」より前になります。',
      preset: { operation: 'keep', order: 'asc' },
    },
    {
      slug: 'remove-empty-lines',
      title: '空行と行末の空白を消す',
      summary: '空白だけの行を含めて空行を消し、行頭と行末の空白も消します。行の順番と重複はそのまま残します。',
      preset: { operation: 'keep', order: 'none', trim: true, removeEmpty: true },
    },
  ],
};
