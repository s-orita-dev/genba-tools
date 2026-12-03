import { describe, expect, it } from 'vitest';
import { TEXT_TOOLS, TOOLS } from './registry';
import { CATEGORIES, DATE_OPTION_VALUE, defaultOptions, tablesToTsv } from './types';

describe('ツールの登録簿', () => {
  it('slug が重複していない', () => {
    const slugs = TOOLS.map((t) => t.slug);
    expect(new Set(slugs).size).toBe(slugs.length);
  });

  it.each(TOOLS.map((t) => [t.slug, t] as const))('%s: 分類が決まっていて、名前と説明がある', (_slug, tool) => {
    expect(Object.keys(CATEGORIES)).toContain(tool.category);
    expect(tool.name).not.toBe('');
    expect(tool.summary).not.toBe('');
  });

  it.each(TOOLS.map((t) => [t.slug, t] as const))('%s: 入口ページの slug が重複していない', (_slug, tool) => {
    const slugs = tool.entries.map((e) => e.slug);
    expect(new Set(slugs).size).toBe(slugs.length);
  });
});

describe.each(TEXT_TOOLS.map((t) => [t.slug, t] as const))('文字ツール %s', (_slug, tool) => {
  const defaults = defaultOptions(tool.options);

  it('設定の id が重複していない', () => {
    const ids = tool.options.map((o) => o.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('選択肢の最初の値が、選択肢の中にある', () => {
    for (const option of tool.options) {
      if (option.kind === 'select') expect(option.choices.map((c) => c.value)).toContain(option.default);
    }
  });

  it('showWhen は、同じツールのほかの select の id と、その選択肢にある値だけを使う', () => {
    for (const option of tool.options) {
      if (!option.showWhen) continue;
      const { id, equals } = option.showWhen;
      const target = tool.options.find((o) => o.id === id);
      expect(id, `${option.id} の showWhen`).not.toBe(option.id);
      expect(target?.kind, `${option.id} の showWhen.id（${id}）`).toBe('select');
      const values = target?.kind === 'select' ? target.choices.map((c) => c.value) : [];
      for (const value of typeof equals === 'string' ? [equals] : equals) {
        expect(values, `${option.id} の showWhen.equals`).toContain(value);
      }
    }
  });

  it('入口ページの設定は、定義にある id と、同じ型の値だけを使う', () => {
    for (const entry of tool.entries) {
      for (const [id, value] of Object.entries(entry.preset)) {
        expect(defaults, `${entry.slug} の ${id}`).toHaveProperty(id);
        expect(typeof value, `${entry.slug} の ${id}`).toBe(typeof defaults[id]);
        // 日付の欄は <input type="date"> なので、YYYY-MM-DD でない値は画面に入らない。
        if (tool.options.find((o) => o.id === id)?.kind === 'date') expect(value, `${entry.slug} の ${id}`).toMatch(DATE_OPTION_VALUE);
      }
    }
  });

  it('日付の設定の最初の値は、YYYY-MM-DD か空文字', () => {
    for (const option of tool.options) {
      if (option.kind === 'date') expect(option.default, option.id).toMatch(DATE_OPTION_VALUE);
    }
  });

  it('表の結果では、コピーする文字が表から作った文字と同じ', () => {
    // 入力の例（placeholder）を入れて、どの入口ページの設定でも確かめる。
    const input = tool.input?.placeholder ?? '';
    for (const preset of [{}, ...tool.entries.map((e) => e.preset)]) {
      const result = tool.run(input, { ...defaults, ...preset });
      if (result.ok && result.tables) expect(result.output).toBe(tablesToTsv(result.tables));
    }
  });

  it('最初の設定と、どの入口ページの設定でも、例外を投げずに結果を返す', () => {
    for (const preset of [{}, ...tool.entries.map((e) => e.preset)]) {
      const result = tool.run('', { ...defaults, ...preset });
      expect(typeof result.ok).toBe('boolean');
    }
  });
});
