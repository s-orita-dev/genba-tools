import { describe, expect, it } from 'vitest';
import { sitePath } from './paths';

describe('sitePath', () => {
  it('ルートで公開するときは、道をそのまま返す', () => {
    expect(sitePath('/', '/')).toBe('/');
    expect(sitePath('/tools/wareki/', '/')).toBe('/tools/wareki/');
  });

  it('サブフォルダで公開するときは、base を前に付ける', () => {
    expect(sitePath('/', '/genba-tools')).toBe('/genba-tools/');
    expect(sitePath('/tools/wareki/', '/genba-tools')).toBe('/genba-tools/tools/wareki/');
    expect(sitePath('/favicon.svg', '/genba-tools/')).toBe('/genba-tools/favicon.svg');
  });

  it('/ で始まらない道は受け付けない', () => {
    expect(() => sitePath('tools/wareki/', '/')).toThrow('/ で始まる道');
  });
});
