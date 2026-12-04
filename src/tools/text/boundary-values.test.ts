import { describe, expect, it } from 'vitest';
import { defaultOptions, type OptionValues } from '../types';
import { tool } from './boundary-values';

function make(overrides: OptionValues) {
  const result = tool.run('', { ...defaultOptions(tool.options), ...overrides });
  if (!result.ok) throw new Error(result.message);
  const [boundary = '', classes = ''] = result.output.split('\n\n');
  const table = (text: string) => text.split('\n').map((r) => r.split('\t'));
  return { boundary: table(boundary), classes: table(classes), warnings: result.warnings ?? [], notes: result.notes ?? [] };
}

const failure = (overrides: OptionValues) => tool.run('', { ...defaultOptions(tool.options), ...overrides });

describe('数値', () => {
  it('最小・最大の内側・ちょうど・外側と中央を、有効と無効に分けて出す', () => {
    const { boundary } = make({ kind: 'number', min: '1', max: '99' });
    expect(boundary).toEqual([
      ['区分', '値', '期待する結果'],
      ['最小の 1 つ外', '0', '無効'],
      ['最小', '1', '有効'],
      ['最小の 1 つ内', '2', '有効'],
      ['中央', '50', '有効'],
      ['最大の 1 つ内', '98', '有効'],
      ['最大', '99', '有効'],
      ['最大の 1 つ外', '100', '無効'],
    ]);
  });

  it('同値クラスを出す', () => {
    const { classes } = make({ kind: 'number', min: '1', max: '99' });
    expect(classes.map((r) => r[0])).toEqual(['同値クラス', '最小より小さい', '範囲の中', '最大より大きい', '数でない値', '整数でない値']);
    expect(classes[1]).toEqual(['最小より小さい', '0 以下', '無効']);
    expect(classes[5]?.[1]).toBe('2.5');
  });

  it('小数の範囲は、小数の桁で 1 つ分の刻みにし、誤差を出さない', () => {
    const { boundary, classes } = make({ kind: 'number', min: '0.00', max: '100.00' });
    expect(boundary.slice(1).map((r) => r[1])).toEqual(['-0.01', '0.00', '0.01', '50.00', '99.99', '100.00', '100.01']);
    expect(classes.at(-1)).toEqual(['刻みより細かい値', '0.015', '無効（仕様で確かめる）']);
  });

  it('マイナスの範囲と、刻みの指定', () => {
    const { boundary, classes } = make({ kind: 'number', min: '-10', max: '10', step: '5' });
    expect(boundary.slice(1).map((r) => r[1])).toEqual(['-15', '-10', '-5', '0', '5', '10', '15']);
    expect(classes.at(-1)).toEqual(['刻みに合わない値', '-9', '無効（仕様で確かめる）']);
  });

  it('範囲が狭いと、同じ値の区分を 1 行にまとめる', () => {
    expect(make({ kind: 'number', min: '5', max: '5' }).boundary.slice(1)).toEqual([
      ['最小の 1 つ外', '4', '無効'],
      ['最小・中央・最大', '5', '有効'],
      ['最大の 1 つ外', '6', '無効'],
    ]);
    expect(make({ kind: 'number', min: '0', max: '1' }).boundary.slice(1)).toEqual([
      ['最小の 1 つ外', '-1', '無効'],
      ['最小・中央・最大の 1 つ内', '0', '有効'],
      ['最小の 1 つ内・最大', '1', '有効'],
      ['最大の 1 つ外', '2', '無効'],
    ]);
  });

  it('とても大きい数でも桁を落とさない', () => {
    const { boundary } = make({ kind: 'number', min: '1', max: '99999999999999999999' });
    expect(boundary.at(-1)).toEqual(['最大の 1 つ外', '100000000000000000000', '無効']);
  });

  it('全角の数字と 3 桁区切りを読む', () => {
    expect(make({ kind: 'number', min: '１', max: '1,000' }).boundary.at(-1)?.[1]).toBe('1001');
  });

  it('読めない値、逆の範囲、0 の刻み、空欄を知らせる', () => {
    expect(failure({ kind: 'number', min: 'a', max: '10' })).toEqual({ ok: false, message: '最小「a」を数として読めません。' });
    expect(failure({ kind: 'number', min: '10', max: '1' })).toEqual({ ok: false, message: expect.stringContaining('入れ替えて') });
    expect(failure({ kind: 'number', min: '1', max: '10', step: '0' })).toEqual({ ok: false, message: expect.stringContaining('刻み') });
    expect(failure({ kind: 'number', min: '', max: '10' })).toEqual({ ok: false, message: '最小と最大を入れてください。' });
  });
});

describe('文字数', () => {
  it('文字数の境界値と、そのまま貼れる見本を出す', () => {
    const { boundary } = make({ kind: 'length', min: '1', max: '3' });
    expect(boundary).toEqual([
      ['区分', '文字数', '期待する結果', '入力する値'],
      ['最小の 1 つ外', '0', '無効', ''],
      ['最小', '1', '有効', 'あ'],
      ['最小の 1 つ内・中央・最大の 1 つ内', '2', '有効', 'ああ'],
      ['最大', '3', '有効', 'あああ'],
      ['最大の 1 つ外', '4', '無効', 'ああああ'],
    ]);
  });

  it('最小が 0 文字なら、マイナスの文字数は出さない', () => {
    const { boundary, classes } = make({ kind: 'length', min: '0', max: '10' });
    expect(boundary[1]?.slice(0, 2)).toEqual(['最小', '0']);
    expect(classes.map((r) => r[0])).not.toContain('最小より短い');
  });

  it('見本の文字を変えられ、サロゲートペアの文字も 1 文字として並べる', () => {
    expect(make({ kind: 'length', min: '2', max: '2', sampleChar: '𠮷' }).boundary[2]?.[3]).toBe('𠮷𠮷');
    expect(failure({ kind: 'length', min: '1', max: '2', sampleChar: 'ab' })).toEqual({ ok: false, message: expect.stringContaining('1 文字') });
  });

  it('長すぎる見本は省いて知らせる', () => {
    const { boundary, warnings } = make({ kind: 'length', min: '1', max: '10001' });
    expect(boundary[0]).toEqual(['区分', '文字数', '期待する結果']);
    expect(warnings[0]).toContain('最大が 10,000 文字を超えるので、入力する値の見本は省きました');
  });

  it('最大がちょうど 10,000 文字のときは、見本を出す', () => {
    const { boundary, warnings } = make({ kind: 'length', min: '1', max: '10000' });
    expect(boundary[0]).toEqual(['区分', '文字数', '期待する結果', '入力する値']);
    expect(boundary.at(-1)?.[3]).toHaveLength(10001);
    expect(warnings).toEqual([]);
  });

  it('整数でない文字数は受け付けない', () => {
    expect(failure({ kind: 'length', min: '1.5', max: '2' })).toEqual({ ok: false, message: expect.stringContaining('0 以上の整数') });
  });
});

describe('日付', () => {
  it('前日・初日・翌日・中央・最終日の前日・最終日・翌日を出す', () => {
    const { boundary, classes } = make({ kind: 'date', min: '2024/04/01', max: '2025/03/31' });
    expect(boundary.slice(1).map((r) => [r[1], r[2]])).toEqual([
      ['2024/03/31', '無効'],
      ['2024/04/01', '有効'],
      ['2024/04/02', '有効'],
      ['2024/09/30', '有効'],
      ['2025/03/30', '有効'],
      ['2025/03/31', '有効'],
      ['2025/04/01', '無効'],
    ]);
    expect(classes[1]).toEqual(['最小より前', '2024/03/31 以前', '無効']);
  });

  it('月末とうるう年をまたぐ境界', () => {
    const { boundary } = make({ kind: 'date', min: '2024/03/01', max: '2024/03/31' });
    expect(boundary[1]?.[1]).toBe('2024/02/29');
    expect(make({ kind: 'date', min: '2023/03/01', max: '2023/03/01' }).boundary[1]?.[1]).toBe('2023/02/28');
  });

  it('和暦でも入れられる', () => {
    expect(make({ kind: 'date', min: 'R6.4.1', max: '令和7年3月31日' }).boundary[2]?.[1]).toBe('2024/04/01');
  });

  it('9999 年を超える日付は出さない', () => {
    expect(make({ kind: 'date', min: '9999/12/01', max: '9999/12/31' }).boundary.at(-1)?.[1]).toBe('9999/12/31');
  });

  it('無い日付と逆の範囲を知らせる', () => {
    expect(failure({ kind: 'date', min: '2023/02/29', max: '2024/01/01' })).toEqual({
      ok: false,
      message: '最小の日付: 2023年2月29日 という日はありません。',
    });
    expect(failure({ kind: 'date', min: '2025/01/01', max: '2024/01/01' })).toEqual({ ok: false, message: expect.stringContaining('入れ替えて') });
  });
});
