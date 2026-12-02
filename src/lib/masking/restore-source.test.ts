import { describe, expect, it } from 'vitest';
import { MASK_KINDS, mask, unmask, type MaskOptions } from './masking';
import { describeRestoreSource, nextRestoreSource, type RestoreSource } from './restore-source';

const ALL: MaskOptions = { kinds: new Set(MASK_KINDS), words: [] };

describe('元に戻すときに使う対応表', () => {
  it('コピーした後で伏せる文章を変えても、コピーした時点の値に戻る', () => {
    const before = mask('error from 10.0.0.1', ALL);
    let source = nextRestoreSource(null, { type: 'copied', mapping: before.mapping });

    // 先頭に行を足すと、伏せ直した結果では <IP_1> が別の値になる。
    const after = mask('start 10.0.0.9\nerror from 10.0.0.1', ALL);
    expect(after.mapping[0]).toEqual({ placeholder: '<IP_1>', original: '10.0.0.9', kind: 'ipv4' });
    source = nextRestoreSource(source, { type: 'edited' });

    expect(unmask('<IP_1> が落ちています', source?.mapping ?? [])).toBe('10.0.0.1 が落ちています');
  });

  it('まだコピーも保存もしていなければ、編集しても対応表は無いまま', () => {
    expect(nextRestoreSource(null, { type: 'edited' })).toBeNull();
  });

  it('コピー、保存、ファイルの読み込みのうち、後から来たものを使う', () => {
    const a = mask('10.0.0.1', ALL).mapping;
    const b = mask('10.0.0.2', ALL).mapping;
    let source: RestoreSource | null = nextRestoreSource(null, { type: 'file-loaded', fileName: 'x.json', mapping: a });
    source = nextRestoreSource(source, { type: 'saved', mapping: b });
    expect(source).toEqual({ from: 'saved', mapping: b });
    source = nextRestoreSource(source, { type: 'file-loaded', fileName: 'x.json', mapping: a });
    expect(source).toEqual({ from: 'file', fileName: 'x.json', mapping: a });
  });

  it.each<[RestoreSource | null, string]>([
    [null, '対応表のファイルを選んでください'],
    [{ from: 'copied', mapping: [] }, '伏せた結果をコピーしたときの対応表を使います（0 件）'],
    [{ from: 'saved', mapping: [] }, '保存したときの対応表を使います（0 件）'],
    [{ from: 'file', fileName: 'map.json', mapping: [] }, 'map.json の対応表を使います（0 件）'],
  ])('どの時点の対応表かを知らせる: %o', (source, expected) => {
    expect(describeRestoreSource(source)).toContain(expected);
  });
});
