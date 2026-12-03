// 文字ツールの共通の画面（TextToolPage.astro）の動き。
import { isOptionShown, type OptionDef, type OptionValue, type OptionValues, type TextTable, type TextTool } from '../tools/types';
import { copyText, el, saveFile } from './ui';

// ツールごとに分けて読み込む。開いたページのツールの分だけが送られる。
const loaders = import.meta.glob<{ tool: TextTool }>(['../tools/text/*.ts', '!../tools/text/*.test.ts']);

// 打つたびに走らせず、入力が止まってから変換する。表示は先頭だけにして、コピーと保存は全文にする。
const RUN_DELAY_MS = 150;
const PREVIEW_CHARS = 20000;
// 表は、すべての表を合わせてこの行数まで画面に出す。セルの数が多いと、描くのに時間が掛かるため。
const PREVIEW_ROWS = 2000;

function cell(tag: 'th' | 'td', text: string): HTMLElement {
  const node = document.createElement(tag);
  node.textContent = text;
  return node;
}

/** 知らせの枠（<div><ul></ul></div>）に箇条書きを入れる。無ければ枠ごと隠す。 */
function showList(box: HTMLElement, items: readonly string[]): void {
  box.querySelector('ul')?.replaceChildren(
    ...items.map((text) => {
      const item = document.createElement('li');
      item.textContent = text;
      return item;
    }),
  );
  box.hidden = items.length === 0;
}

/** 表を描く。描いた行の数を返す。limit を超える分は描かない。 */
function renderTable(table: TextTable, limit: number): { node: HTMLElement; shown: number } {
  const wrap = document.createElement('div');
  wrap.className = 'table-block';
  if (table.title) {
    const title = document.createElement('p');
    title.className = 'table-title';
    title.textContent = table.title;
    wrap.append(title);
  }
  // 横にも縦にもあふれる表は、枠の中でスクロールさせる。キーボードでも動かせるよう tabindex を付ける。
  const scroll = document.createElement('div');
  scroll.className = 'table-scroll';
  scroll.tabIndex = 0;
  scroll.setAttribute('role', 'region');
  scroll.setAttribute('aria-label', table.title ?? table.columns.join('・'));

  const element = document.createElement('table');
  element.className = 'sheet-table';
  const head = document.createElement('thead');
  const headRow = document.createElement('tr');
  headRow.append(...table.columns.map((name) => cell('th', name)));
  head.append(headRow);

  const body = document.createElement('tbody');
  const rows = table.rows.slice(0, Math.max(limit, 0));
  for (const row of rows) {
    const tr = document.createElement('tr');
    // 列の数より短い行（「読めません」の行など）は、足りないセルを空にしてそろえる。
    const width = Math.max(table.columns.length, row.length);
    for (let i = 0; i < width; i++) tr.append(cell('td', row[i] ?? ''));
    body.append(tr);
  }
  element.append(head, body);
  scroll.append(element);
  wrap.append(scroll);
  return { node: wrap, shown: rows.length };
}

function readOption(def: OptionDef): OptionValue {
  const control = el<HTMLInputElement | HTMLSelectElement>(`opt-${def.id}`);
  switch (def.kind) {
    case 'checkbox':
      return (control as HTMLInputElement).checked;
    case 'number': {
      const value = Number(control.value);
      // 空欄や範囲の外は、定義の最初の値に戻す。
      const inRange = control.value !== '' && (def.min === undefined || value >= def.min) && (def.max === undefined || value <= def.max);
      return inRange && !Number.isNaN(value) ? value : def.default;
    }
    case 'select':
    case 'text':
    // 日付の欄は、選んでいれば YYYY-MM-DD、選んでいなければ空文字になる。
    case 'date':
      return control.value;
  }
}

export async function startTextTool(): Promise<void> {
  const slug = el('text-tool').dataset.slug ?? '';
  const load = loaders[`../tools/text/${slug}.ts`];
  if (!load) throw new Error(`文字ツールが見つかりません: ${slug}`);
  const { tool } = await load();

  const input = tool.input ? el<HTMLTextAreaElement>('tt-input') : null;
  const errorBox = el('tt-error');
  const resultBox = el('tt-result');
  const warningsBox = el('tt-warnings');
  const notesBox = el('tt-notes');
  const outputView = el('tt-output');
  const tablesView = el('tt-tables');
  const truncated = el('tt-truncated');
  const status = el('tt-status');

  let output = '';
  let pending: ReturnType<typeof setTimeout> | undefined;

  const options = (): OptionValues => Object.fromEntries(tool.options.map((def) => [def.id, readOption(def)]));

  function render(): void {
    clearTimeout(pending);
    pending = undefined;
    status.textContent = '';
    // 入力欄のあるツールは、入力があるまで結果を出さない。
    if (input && input.value === '') {
      errorBox.hidden = true;
      resultBox.hidden = true;
      return;
    }
    const result = tool.run(input?.value ?? '', options());
    if (!result.ok) {
      errorBox.textContent = result.message;
      errorBox.hidden = false;
      resultBox.hidden = true;
      return;
    }
    errorBox.hidden = true;
    output = result.output;
    if (result.tables) {
      // 表の結果は表で見せる。コピーと保存は、表から作った output（タブ区切り）を全部使う。
      let left = PREVIEW_ROWS;
      const nodes: HTMLElement[] = [];
      for (const table of result.tables) {
        if (left <= 0) break;
        const { node, shown } = renderTable(table, left);
        nodes.push(node);
        left -= shown;
      }
      const total = result.tables.reduce((sum, table) => sum + table.rows.length, 0);
      tablesView.replaceChildren(...nodes);
      tablesView.hidden = false;
      outputView.hidden = true;
      outputView.textContent = '';
      truncated.textContent = `先頭の ${PREVIEW_ROWS.toLocaleString()} 行を表示しています（全部で ${total.toLocaleString()} 行）。コピーと保存は全部です。`;
      truncated.hidden = total <= PREVIEW_ROWS;
    } else {
      const cut = output.length > PREVIEW_CHARS;
      outputView.textContent = cut ? `${output.slice(0, PREVIEW_CHARS)}\n…` : output;
      outputView.hidden = false;
      tablesView.replaceChildren();
      tablesView.hidden = true;
      truncated.textContent = `先頭の ${PREVIEW_CHARS.toLocaleString()} 文字だけを表示しています。コピーと保存は全文です。`;
      truncated.hidden = !cut;
    }

    showList(warningsBox, result.warnings ?? []);
    showList(notesBox, result.notes ?? []);
    resultBox.hidden = false;
  }

  function schedule(): void {
    clearTimeout(pending);
    pending = setTimeout(render, RUN_DELAY_MS);
  }

  /** 待っている変換があれば済ませる。コピーや保存が、最新の入力の結果になるようにする。 */
  function flush(): void {
    if (pending !== undefined) render();
  }

  async function copy(): Promise<void> {
    flush();
    try {
      await copyText(output);
      status.textContent = '結果をコピーしました。';
    } catch (error) {
      console.error(error);
      status.textContent = 'コピーできませんでした。「ファイルに保存」を使ってください。';
    }
  }

  function save(): void {
    flush();
    saveFile(tool.output.fileName, output, 'text/plain;charset=utf-8');
    status.textContent = `${tool.output.fileName} として保存しました。`;
  }

  /** showWhen の設定を、いまの値に合わせて出し入れする。全部隠れた組は、組ごと隠す。 */
  function updateShown(): void {
    const values = options();
    for (const def of tool.options) {
      const wrapper = document.querySelector<HTMLElement>(`[data-option="${def.id}"]`);
      if (wrapper) wrapper.hidden = !isOptionShown(def, values);
    }
    for (const group of document.querySelectorAll<HTMLElement>('[data-option-group]')) {
      group.hidden = [...group.querySelectorAll<HTMLElement>('[data-option]')].every((wrapper) => wrapper.hidden);
    }
  }

  input?.addEventListener('input', schedule);
  for (const def of tool.options) {
    const control = el(`opt-${def.id}`);
    control.addEventListener(def.kind === 'text' || def.kind === 'number' || def.kind === 'date' ? 'input' : 'change', schedule);
    // 出し分けは select の値だけで決まる。
    if (def.kind === 'select') control.addEventListener('change', updateShown);
  }
  el('tt-copy').addEventListener('click', () => void copy());
  el('tt-save').addEventListener('click', save);
  // 戻るボタンで開き直すと、ブラウザが前の選択を入れ直すことがある。その値に合わせる。
  updateShown();
  render();
}
