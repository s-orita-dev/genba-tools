import { CUSTOM_TOOLS } from './custom';
import type { TextTool, ToolMeta } from './types';

// src/tools/text/ に置いたファイルは、ここで自動的に登録される。1 ツール 1 ファイルなので、
// ツールを足すときに共有のファイルを書き換える必要がない。
const textModules = import.meta.glob<{ tool: TextTool }>(['./text/*.ts', '!./text/*.test.ts'], { eager: true });

export const TEXT_TOOLS: readonly TextTool[] = Object.entries(textModules).map(([path, module]) => {
  const fileSlug = path.replace(/^\.\/text\/(.+)\.ts$/, '$1');
  // 画面側はファイル名からツールを読み込むので、食い違いはここで止める。
  if (module.tool.slug !== fileSlug) {
    throw new Error(`${path} の slug（${module.tool.slug}）がファイル名と合っていません`);
  }
  return module.tool;
});

export const TOOLS: readonly ToolMeta[] = [...CUSTOM_TOOLS, ...TEXT_TOOLS];

export function getTool(slug: string): ToolMeta {
  const tool = TOOLS.find((t) => t.slug === slug);
  if (!tool) throw new Error(`登録簿に無いツールです: ${slug}`);
  return tool;
}

export function getTextTool(slug: string): TextTool | undefined {
  return TEXT_TOOLS.find((t) => t.slug === slug);
}
