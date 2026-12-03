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
  /**
   * ほかの select の設定の値が合うときだけ、この設定を出す。片方の向きでしか使わない設定に付ける。
   * 隠れている間も、値はそのまま run に渡る。
   */
  showWhen?: { id: string; equals: string | readonly string[] };
}

export type OptionDef =
  | (OptionBase & { kind: 'select'; choices: readonly { value: string; label: string }[]; default: string })
  | (OptionBase & { kind: 'checkbox'; default: boolean })
  | (OptionBase & { kind: 'text'; default: string; placeholder?: string })
  | (OptionBase & { kind: 'number'; default: number; min?: number; max?: number })
  /** 日付を選ぶ欄。値は YYYY-MM-DD の文字（未入力は空文字）。optString で取り出す。 */
  | (OptionBase & { kind: 'date'; default: string });

/** date の設定の値の形。YYYY-MM-DD か、未入力の空文字。 */
export const DATE_OPTION_VALUE = /^(\d{4}-\d{2}-\d{2})?$/;

/** 設定を画面に出すか。showWhen の無い設定は、いつも出す。 */
export function isOptionShown(def: OptionDef, values: OptionValues): boolean {
  if (!def.showWhen) return true;
  const { id, equals } = def.showWhen;
  const value = values[id];
  return typeof equals === 'string' ? value === equals : equals.some((e) => e === value);
}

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

/** 結果の表。画面には表で出し、コピーと保存にはタブ区切りの文字にして出す（tablesToTsv）。 */
export interface TextTable {
  /** 表の上に出す見出し。コピーと保存の文字には入れない。 */
  title?: string;
  columns: readonly string[];
  /** 列の数より短い行は、足りないセルを空にして出す。 */
  rows: readonly (readonly string[])[];
  /**
   * コピーと保存の文字に、見出しの行（columns）を入れるか。最初は入れる。
   * 貼り戻す先の列に合わせて、値の行だけを出すツール（元の値と並べる、など）で false にする。
   */
  columnsInOutput?: boolean;
}

export type TextResult =
  | {
      ok: true;
      /** コピーと保存に使う文字。tables があるときは tableResult で表から作る。 */
      output: string;
      /** 結果の表。あれば画面は output の代わりに表を出す。 */
      tables?: readonly TextTable[];
      /**
       * 見落とすと困ること。赤い枠で出す。結果が入力の情報を失った、読めない行があった、
       * 上限を超えて一部だけ出した、別の文字に変わった、など。例: 「3 文字は変換できずに残しました」
       */
      warnings?: readonly string[];
      /** 数え方や前提の説明、件数のまとめ。備考の枠で出す。例: 「12 行を 10 行にしました」 */
      notes?: readonly string[];
    }
  /** 入力が受け付けられないとき。何が起きたかと、次にすることを書く。 */
  | { ok: false; message: string };

/**
 * 表をタブ区切りの文字にする。表ごとに見出しの行と値の行を並べ、表と表の間は空の行で区切る。
 * Excel やテスト仕様書にそのまま貼れる形。
 */
export function tablesToTsv(tables: readonly TextTable[]): string {
  return tables
    .map((table) => {
      const lines = table.rows.map((row) => row.join('\t'));
      return (table.columnsInOutput === false ? lines : [table.columns.join('\t'), ...lines]).join('\n');
    })
    .join('\n\n');
}

/** 表を結果にする。output は表から作るので、表とコピーする文字が食い違わない。 */
export function tableResult(
  tables: readonly TextTable[],
  extra: { warnings?: readonly string[]; notes?: readonly string[] } = {},
): Extract<TextResult, { ok: true }> {
  return { ok: true, output: tablesToTsv(tables), tables, ...extra };
}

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
