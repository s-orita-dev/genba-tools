// docs/design.md の「守ること」のうち、機械で確かめられるものを確かめる。
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const SRC = fileURLToPath(new URL('.', import.meta.url));

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    return entry.isDirectory() ? walk(path) : [path];
  });
}

const sources = walk(SRC).filter((path) => /\.(ts|astro)$/.test(path) && !path.endsWith('.test.ts'));
const name = (path: string) => relative(SRC, path).replaceAll('\\', '/');

// 通信、入力内容の保存、HTML の差し込みに使うもの。理由は docs/design.md の「守ること」。
const FORBIDDEN: readonly { what: string; pattern: RegExp }[] = [
  { what: 'fetch', pattern: /\bfetch\s*\(/ },
  { what: 'XMLHttpRequest', pattern: /\bXMLHttpRequest\b/ },
  { what: 'sendBeacon', pattern: /\bsendBeacon\b/ },
  { what: 'WebSocket', pattern: /\bnew\s+WebSocket\b/ },
  { what: 'localStorage', pattern: /\blocalStorage\b/ },
  { what: 'sessionStorage', pattern: /\bsessionStorage\b/ },
  { what: 'indexedDB', pattern: /\bindexedDB\b/ },
  { what: 'innerHTML', pattern: /\b(innerHTML|outerHTML|insertAdjacentHTML)\b/ },
  { what: 'set:html', pattern: /\bset:html\b/ },
  { what: '外部の URL の読み込み', pattern: /\b(src|href)\s*=\s*["'{`]\s*["'`]?https?:\/\// },
  { what: '外部の URL の import', pattern: /\bimport\s*\(?\s*["'`]https?:\/\// },
];

describe('守ること', () => {
  it.each(sources.map((path) => [name(path), path] as const))('%s は、禁じたものを使っていない', (_name, path) => {
    const text = readFileSync(path, 'utf8');
    const found = FORBIDDEN.filter(({ pattern }) => pattern.test(text)).map(({ what }) => what);
    expect(found).toEqual([]);
  });

  const textTools = sources.filter((path) => /[\\/]tools[\\/]text[\\/][^\\/]+\.ts$/.test(path));

  it.each(textTools.map((path) => [name(path), path] as const))('%s には、テストがある', (_name, path) => {
    expect(existsSync(path.replace(/\.ts$/, '.test.ts'))).toBe(true);
  });

  it.each(textTools.map((path) => [name(path), path] as const))('%s は、DOM に触らない', (_name, path) => {
    expect(readFileSync(path, 'utf8')).not.toMatch(/\b(document|window|navigator)\./);
  });

  // 複数のツールで使う関数は src/lib/ に置く。ツールのファイル同士でつなぐと、
  // 1 つのツールを直したときに、ほかのツールの動きまで変わってしまうため。docs/design.md の「共有の関数」。
  it.each(textTools.map((path) => [name(path), path] as const))(
    '%s は、ほかの文字ツールのファイルを import しない（共有の関数は src/lib/ から import する）',
    (_name, path) => {
      const imports = [...readFileSync(path, 'utf8').matchAll(/\b(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/g)].map((m) => m[1]);
      expect(imports.filter((spec) => spec?.startsWith('./') || spec?.startsWith('../text/'))).toEqual([]);
    },
  );

  it.each(textTools.map((path) => [name(path), path] as const))(
    '%s は、tool のほかに export しない（共有の関数は src/lib/ に置く）',
    (_name, path) => {
      const exported = [...readFileSync(path, 'utf8').matchAll(/^export\s+(?:declare\s+)?(?:async\s+)?(\w+)\s+(\w+)/gm)];
      expect(exported.map((m) => `${m[1]} ${m[2]}`)).toEqual(['const tool']);
    },
  );
});
