import type { Guide } from './types';

// src/guides/tools/ に置いたファイルは、ここで自動的に登録される。ファイル名がツールの slug。
const modules = import.meta.glob<{ guide: Guide }>(['./tools/*.ts', '!./tools/*.test.ts'], { eager: true });

export const GUIDES: ReadonlyMap<string, Guide> = new Map(
  Object.entries(modules).map(([path, module]) => [path.replace(/^\.\/tools\/(.+)\.ts$/, '$1'), module.guide]),
);

export function getGuide(slug: string): Guide | undefined {
  return GUIDES.get(slug);
}
