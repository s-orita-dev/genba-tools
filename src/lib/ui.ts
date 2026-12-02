// 各ツールの画面で共通に使う、DOM まわりの小さな道具。

export function el<T extends HTMLElement>(id: string): T {
  const found = document.getElementById(id);
  if (!found) throw new Error(`要素がありません: #${id}`);
  return found as T;
}

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} バイト`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** 端末の中で作ったデータを、ファイルとして保存させる。通信はしない。 */
export function saveFile(name: string, data: Uint8Array<ArrayBuffer> | string, type = 'application/octet-stream'): void {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
}

/**
 * 文字をクリップボードに入れる。ボタンを押した処理の中で呼ぶこと。
 * Clipboard API は https でないと使えず、埋め込みの画面などでは許可されないことがある。
 * そのときは、選択した文字をコピーする古い方法（execCommand）に切り替える。どちらもだめなら例外を投げる。
 */
export async function copyText(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    return;
  } catch (error) {
    console.warn('Clipboard API でコピーできなかったため、別の方法を試します。', error);
  }
  const area = document.createElement('textarea');
  area.value = text;
  area.setAttribute('readonly', '');
  area.style.position = 'fixed';
  area.style.opacity = '0';
  document.body.append(area);
  area.select();
  try {
    if (!document.execCommand('copy')) throw new Error('execCommand("copy") が false を返しました');
  } finally {
    area.remove();
  }
}

export interface FileDropOptions {
  /** FileDrop.astro に渡した id。 */
  id: string;
  maxBytes: number;
  onFile: (file: File) => Promise<void> | void;
  /** 大きすぎる、読み込めない、などを画面に出す。 */
  onError: (message: string) => void;
}

/** FileDrop.astro の枠に、選択とドラッグ＆ドロップの動きを付ける。 */
export function wireFileDrop({ id, maxBytes, onFile, onError }: FileDropOptions): void {
  const drop = el<HTMLLabelElement>(id);
  const input = el<HTMLInputElement>(`${id}-input`);

  const handle = (file: File | undefined): void => {
    if (!file) return;
    if (file.size > maxBytes) {
      onError(`ファイルが大きすぎます（${formatSize(file.size)}）。${formatSize(maxBytes)} までのファイルを選んでください。`);
      return;
    }
    Promise.resolve(onFile(file)).catch((error: unknown) => {
      console.error(error);
      onError('ファイルを読み込めませんでした。もう一度選んでください。');
    });
  };

  input.addEventListener('change', () => handle(input.files?.[0]));
  drop.addEventListener('dragover', (event) => {
    event.preventDefault();
    drop.classList.add('is-over');
  });
  drop.addEventListener('dragleave', () => drop.classList.remove('is-over'));
  drop.addEventListener('drop', (event) => {
    event.preventDefault();
    drop.classList.remove('is-over');
    handle(event.dataTransfer?.files[0]);
  });
}
