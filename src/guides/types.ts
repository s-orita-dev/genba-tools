// ツールのページに載せる説明文の型。1 ツール 1 ファイルで src/guides/tools/<slug>.ts に置く。
// 書き方の決まりは docs/design.md の「説明文」にある。
import type { OptionValues } from '../tools/types';

/** 入力例。文字ツールでは、結果をビルドのときに実際のツールで計算して出す。 */
export interface GuideExample {
  /** 何の例か。例: 「改元の日をまたぐ日付」 */
  title: string;
  /** 入力欄に入れる文字。ファイルを読むツールでは、ファイルの中身の抜粋。 */
  input: string;
  /** この例で使う設定。省くと、ツールの最初の設定（入口ページでは入口の設定）で動かす。 */
  options?: OptionValues;
  /**
   * 結果。文字ツールでは書かない（書いても使わない。実際の結果と食い違うのを防ぐため）。
   * 専用の画面のツールでは必ず書く。src/lib の関数を呼んで作り、手では書かない。
   */
  output?: string;
  /** 結果のどこを見るか。1 文。 */
  note?: string;
}

/** 入口ページの説明文。その用途でしか言えないことだけを書く。 */
export interface EntryGuide {
  /** この用途が要る場面。誰が、何を受け取って、何に困っているか。 */
  scene: string;
  /** この用途の入力例。本体やほかの入口と同じ入力にしない。 */
  example: GuideExample;
  /** この用途でつまずく点。1〜3 個。 */
  points: readonly string[];
}

export interface Guide {
  /** 使いどころ。現場の具体的な場面を 2〜4 個。 */
  scenes: readonly string[];
  /** 使い方。上から順に行う手順。 */
  steps: readonly string[];
  /** 入力例と結果。2〜4 個。境界や、間違えやすい入力を選ぶ。 */
  examples: readonly GuideExample[];
  /** 仕様。読める形式、上限、丸め方、数え方など。項目と内容の表で出す。 */
  specs: readonly { item: string; detail: string }[];
  /** 注意点。このツールの結果をそのまま信じると困ること。 */
  cautions: readonly string[];
  /** 入口ページの説明文。キーは入口の slug。ツールの entries と過不足なく合わせる。 */
  entries: Readonly<Record<string, EntryGuide>>;
}
