// 文字ツールの共通の画面（TextToolPage.astro）の動き。
import type { OptionDef, OptionValue, OptionValues, TextTool } from '../tools/types';
import { copyText, el, saveFile } from './ui';

// ツールごとに分けて読み込む。開いたページのツールの分だけが送られる。
const loaders = import.meta.glob<{ tool: TextTool }>(['../tools/text/*.ts', '!../tools/text/*.test.ts']);

// 打つたびに走らせず、入力が止まってから変換する。表示は先頭だけにして、コピーと保存は全文にする。
const RUN_DELAY_MS = 150;
const PREVIEW_CHARS = 20000;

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
  const notesBox = el('tt-notes');
  const notesList = notesBox.querySelector('ul');
  const outputView = el('tt-output');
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
    const cut = output.length > PREVIEW_CHARS;
    outputView.textContent = cut ? `${output.slice(0, PREVIEW_CHARS)}\n…` : output;
    truncated.textContent = `先頭の ${PREVIEW_CHARS.toLocaleString()} 文字だけを表示しています。コピーと保存は全文です。`;
    truncated.hidden = !cut;

    const notes = result.notes ?? [];
    notesList?.replaceChildren(
      ...notes.map((note) => {
        const item = document.createElement('li');
        item.textContent = note;
        return item;
      }),
    );
    notesBox.hidden = notes.length === 0;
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

  input?.addEventListener('input', schedule);
  for (const def of tool.options) {
    const control = el(`opt-${def.id}`);
    control.addEventListener(def.kind === 'text' || def.kind === 'number' ? 'input' : 'change', schedule);
  }
  el('tt-copy').addEventListener('click', () => void copy());
  el('tt-save').addEventListener('click', save);
  render();
}
