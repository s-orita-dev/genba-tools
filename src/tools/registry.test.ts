import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { TOOLS } from './registry';

const pagePath = (slug: string) => fileURLToPath(new URL(`../pages/tools/${slug}.astro`, import.meta.url));

describe('ツールの登録簿', () => {
  it('slug が重複していない', () => {
    const slugs = TOOLS.map((t) => t.slug);
    expect(new Set(slugs).size).toBe(slugs.length);
  });

  it.each(TOOLS.filter((t) => t.status === 'ready'))('公開中の $slug にはページがある', ({ slug }) => {
    expect(existsSync(pagePath(slug))).toBe(true);
  });

  it.each(TOOLS.filter((t) => t.status === 'planned'))('準備中の $slug にはまだページが無い', ({ slug }) => {
    expect(existsSync(pagePath(slug))).toBe(false);
  });
});
