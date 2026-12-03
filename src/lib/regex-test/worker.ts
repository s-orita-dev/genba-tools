// 正規表現を画面とは別のスレッドで実行する。終わらないパターン（破滅的なバックトラック）でも画面が固まらず、
// 画面の側が時間切れで Worker ごと止められる。ここでは通信をしない。
import { runRequest, type RunRequest } from './regex';

const scope = self as unknown as { onmessage: ((event: MessageEvent<RunRequest>) => void) | null; postMessage(message: unknown): void };

scope.onmessage = (event) => {
  scope.postMessage(runRequest(event.data));
};
