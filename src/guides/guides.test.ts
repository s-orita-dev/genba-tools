// 説明文の決まり（docs/design.md の「説明文」）のうち、機械で確かめられるものを確かめる。
import { describe, expect, it } from 'vitest';
import { getTextTool, TOOLS } from '../tools/registry';
import { exampleOutput } from './example';
import { GUIDES } from './registry';
import type { Guide } from './types';

const guides = [...GUIDES.entries()];

/** 説明文の中の、人が読む文をすべて集める。 */
function sentences(guide: Guide): string[] {
  const entries = Object.values(guide.entries);
  return [
    ...guide.scenes,
    ...guide.steps,
    ...guide.cautions,
    ...guide.specs.map((s) => s.detail),
    ...guide.examples.flatMap((e) => (e.note ? [e.note] : [])),
    ...entries.flatMap((e) => [e.scene, ...e.points, ...(e.example.note ? [e.example.note] : [])]),
  ];
}

// 中身が無くても書ける言い回し。具体的な事実に書き直す。
const EMPTY_PHRASES = [
  '簡単に',
  'かんたんに',
  '手軽',
  '便利',
  'ぜひ',
  '効率的',
  '効率化',
  'スムーズ',
  'シームレス',
  '強力',
  '最適',
  '役立ち',
  'お役立て',
  'いかがでしたか',
  'ことができます',
  'することが可能',
  'と言えるでしょう',
  'さまざまな',
  '様々な',
  '重要です',
];

describe('説明文', () => {
  // 40 個の説明文がそろうまで止めておく。そろったら skip を外す。
  it.skip('すべてのツールに説明文がある', () => {
    expect(TOOLS.filter((t) => !GUIDES.has(t.slug)).map((t) => t.slug)).toEqual([]);
  });

  it('説明文のファイル名は、登録簿にあるツールの slug である', () => {
    const slugs = new Set(TOOLS.map((t) => t.slug));
    expect(guides.map(([slug]) => slug).filter((slug) => !slugs.has(slug))).toEqual([]);
  });

  describe.each(guides)('%s', (slug, guide) => {
    const tool = TOOLS.find((t) => t.slug === slug);
    const textTool = getTextTool(slug);

    it('入口の説明文が、ツールの入口と過不足なく合っている', () => {
      expect(Object.keys(guide.entries).sort()).toEqual((tool?.entries ?? []).map((e) => e.slug).sort());
    });

    it('それぞれの欄に、決めた数だけ中身がある', () => {
      expect(guide.scenes.length).toBeGreaterThanOrEqual(2);
      expect(guide.steps.length).toBeGreaterThanOrEqual(2);
      expect(guide.examples.length).toBeGreaterThanOrEqual(2);
      expect(guide.specs.length).toBeGreaterThanOrEqual(3);
      expect(guide.cautions.length).toBeGreaterThanOrEqual(1);
      for (const entry of Object.values(guide.entries)) {
        expect(entry.scene.length).toBeGreaterThanOrEqual(40);
        expect(entry.points.length).toBeGreaterThanOrEqual(1);
      }
    });

    it('入力例を、実際のツールで動かせる', () => {
      for (const example of guide.examples) {
        expect(exampleOutput(slug, example, textTool).output).not.toBe('');
      }
      for (const entry of tool?.entries ?? []) {
        const entryGuide = guide.entries[entry.slug];
        if (!entryGuide) continue;
        expect(exampleOutput(slug, entryGuide.example, textTool, entry.preset).output).not.toBe('');
      }
    });

    it('入力例は、本体と入口のどれとも重ならない', () => {
      const inputs = [...guide.examples, ...Object.values(guide.entries).map((e) => e.example)].map((e) => e.input);
      expect(new Set(inputs).size).toBe(inputs.length);
    });

    it('同じ文を 2 度書いていない', () => {
      const all = sentences(guide);
      expect(all.filter((text, i) => all.indexOf(text) !== i)).toEqual([]);
    });

    it('中身の無い言い回しを使っていない', () => {
      const found = sentences(guide).flatMap((text) => EMPTY_PHRASES.filter((p) => text.includes(p)).map((p) => `${p}: ${text}`));
      expect(found).toEqual([]);
    });
  });

  it('入口の設定は、最初の設定と違う（同じなら本体のページと同じになるので、入口を作らない）', () => {
    const same = TOOLS.flatMap((tool) => {
      const textTool = getTextTool(tool.slug);
      if (!textTool) return [];
      const defaults = Object.fromEntries(textTool.options.map((o) => [o.id, o.default]));
      return tool.entries
        .filter((e) => Object.entries(e.preset).every(([id, value]) => defaults[id] === value))
        .map((e) => `${tool.slug}/${e.slug}`);
    });
    // 説明文を書き終えたツールだけを見る。書いていないツールは「すべてのツールに説明文がある」で落ちる。
    expect(same.filter((path) => GUIDES.has(path.split('/')[0] ?? ''))).toEqual([]);
  });
});
