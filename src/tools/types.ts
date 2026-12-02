// ツールの形。docs/design.md の「ツールの 2 つの形」に説明がある。

export type CategoryId = 'text' | 'datetime' | 'file' | 'design' | 'dev' | 'ai';

// 一覧ページは、この並び順で分類を出す。
export const CATEGORIES: Readonly<Record<CategoryId, { label: string }>> = {
  text: { label: '文字' },
  datetime: { label: '日付とお金' },
  file: { label: 'ファイル' },
  design: { label: '設計とテスト' },
  dev: { label: '開発の定番' },
  ai: { label: 'AI に渡す前に' },
};

export type OptionValue = string | boolean | number;
export type OptionValues = Readonly<Record<string, OptionValue>>;

interface OptionBase {
  /** options の中で重複しない名前。run に渡る値の名前にもなる。 */
  id: string;
  label: string;
  /** 入力欄の下に出す補足。 */
  note?: string;
}

export type OptionDef =
  | (OptionBase & { kind: 'select'; choices: readonly { value: string; label: string }[]; default: string })
  | (OptionBase & { kind: 'checkbox'; default: boolean })
  | (OptionBase & { kind: 'text'; default: string; placeholder?: string })
  | (OptionBase & { kind: 'number'; default: number; min?: number; max?: number });

/** 用途別の入口ページ。同じツールを、決まった設定で開く。 */
export interface Entry {
  /** URL の最後の部分。ツールの中で重複しないこと。 */
  slug: string;
  /** 検索する人の言葉で書く。例: 「Shift_JIS を UTF-8 に変換」 */
  title: string;
  summary: string;
  /** 最初から選んでおく設定。options の id と値。 */
  preset: OptionValues;
}

export interface ToolMeta {
  /** URL に使う。全ツールで重複しないこと。 */
  slug: string;
  name: string;
  summary: string;
  category: CategoryId;
  entries: readonly Entry[];
}

export type TextResult =
  | {
      ok: true;
      output: string;
      /** 結果と一緒に知らせたいこと。例: 「3 文字は変換できませんでした」 */
      notes?: readonly string[];
    }
  /** 入力が受け付けられないとき。何が起きたかと、次にすることを書く。 */
  | { ok: false; message: string };

/**
 * 文字を入れると文字が出るツール。src/tools/text/<slug>.ts に 1 つずつ置く。
 * 画面は共通の部品（TextToolPage.astro）が、この定義から作る。
 */
export interface TextTool extends ToolMeta {
  /** 入力欄。入力の要らないツール（ダミーデータの生成など）は null。 */
  input: { label: string; placeholder?: string } | null;
  options: readonly OptionDef[];
  output: {
    label: string;
    /** 保存するときのファイル名。 */
    fileName: string;
  };
  /** DOM に触らない、同じ入力なら同じ結果を返す関数。入力の要らないツールでは input は空文字。 */
  run(input: string, options: OptionValues): TextResult;
}

export function defaultOptions(defs: readonly OptionDef[]): Record<string, OptionValue> {
  return Object.fromEntries(defs.map((def) => [def.id, def.default]));
}

// run の中で設定を取り出す道具。定義と食い違う取り出し方は、型の合わない値を黙って使わず例外にする。

export function optString(options: OptionValues, id: string): string {
  const value = options[id];
  if (typeof value !== 'string') throw new Error(`設定 ${id} が文字ではありません`);
  return value;
}

export function optBoolean(options: OptionValues, id: string): boolean {
  const value = options[id];
  if (typeof value !== 'boolean') throw new Error(`設定 ${id} が真偽値ではありません`);
  return value;
}

export function optNumber(options: OptionValues, id: string): number {
  const value = options[id];
  if (typeof value !== 'number' || Number.isNaN(value)) throw new Error(`設定 ${id} が数値ではありません`);
  return value;
}
