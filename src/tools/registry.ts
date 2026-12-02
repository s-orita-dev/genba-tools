export type ToolStatus = 'ready' | 'planned';

export interface ToolMeta {
  /** URL と、src/pages/tools/ のファイル名に使う。 */
  slug: string;
  name: string;
  summary: string;
  status: ToolStatus;
}

// 一覧ページと各ツールのページは、この表だけを見る。ツールを足すときはここに 1 行足す。
export const TOOLS: readonly ToolMeta[] = [
  {
    slug: 'encoding',
    name: '文字コードの判定と変換',
    summary: 'Shift_JIS・UTF-8・BOM の有無を判定し、文字化けした CSV やテキストを別の文字コードで保存し直します。',
    status: 'ready',
  },
  {
    slug: 'masking',
    name: 'ログのマスキング',
    summary: 'IP アドレス・メールアドレス・キーなどを仮の値に置き換えます。対応表で元に戻せます。',
    status: 'planned',
  },
  {
    slug: 'excel-to-markdown',
    name: 'Excel の表を Markdown に変換',
    summary: '設計書の表を Markdown にして、AI やレビューに渡しやすくします。',
    status: 'planned',
  },
];

export function getTool(slug: string): ToolMeta {
  const tool = TOOLS.find((t) => t.slug === slug);
  if (!tool) throw new Error(`登録簿に無いツールです: ${slug}`);
  return tool;
}
