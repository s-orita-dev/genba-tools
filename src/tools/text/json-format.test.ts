import { describe, expect, it } from 'vitest';
import { defaultOptions, type OptionValues, type TextResult } from '../types';
import { tool } from './json-format';

function run(input: string, overrides: OptionValues = {}): TextResult {
  return tool.run(input, { ...defaultOptions(tool.options), ...overrides });
}

function format(input: string, overrides: OptionValues = {}): string {
  const result = run(input, overrides);
  if (!result.ok) throw new Error(result.message);
  return result.output;
}

function errorOf(input: string): string {
  const result = run(input);
  if (result.ok) throw new Error('読めてしまいました');
  return result.message;
}

function notesOf(input: string): readonly string[] {
  const result = run(input);
  if (!result.ok) throw new Error(result.message);
  return result.notes ?? [];
}

describe('整形', () => {
  it('空白 2 つで字下げする', () => {
    expect(format('{"a":1,"b":[true,null,{}],"c":[]}')).toBe(
      '{\n  "a": 1,\n  "b": [\n    true,\n    null,\n    {}\n  ],\n  "c": []\n}',
    );
  });

  it('空白 4 つとタブを選べる', () => {
    expect(format('{"a":[1]}', { indent: '4' })).toBe('{\n    "a": [\n        1\n    ]\n}');
    expect(format('{"a":1}', { indent: 'tab' })).toBe('{\n\t"a": 1\n}');
  });

  it('1 行に詰める', () => {
    expect(format('{\n  "a" : 1 ,\n  "b" : [ 1 , 2 ]\n}', { mode: 'minify' })).toBe('{"a":1,"b":[1,2]}');
  });

  it('大きな整数と小数の書き方を変えない', () => {
    const input = '{"id":12345678901234567890,"price":1.0,"rate":1.50,"e":1E+5,"neg":-0}';
    expect(format(input, { mode: 'minify' })).toBe(input);
  });

  it('2^53 を超える整数があることを知らせる', () => {
    expect(notesOf('[9007199254740993]').join()).toContain('2^53 を超える整数');
    expect(notesOf('[9007199254740991]')).toEqual([]);
  });

  it('文字列のエスケープを書かれたとおりに残し、日本語と絵文字もそのまま出す', () => {
    expect(format('{"a":"\\u3042\\n","b":"日本語😀"}', { mode: 'minify' })).toBe('{"a":"\\u3042\\n","b":"日本語😀"}');
  });

  it('キーを、すべての階層で並べ替える。配列の順は変えない', () => {
    expect(format('{"b":{"y":1,"x":2},"a":[3,1]}', { mode: 'minify', sortKeys: true })).toBe('{"a":[3,1],"b":{"x":2,"y":1}}');
  });

  it('CRLF の入力も読む', () => {
    expect(format('{\r\n"a": 1\r\n}', { mode: 'minify' })).toBe('{"a":1}');
  });

  it('空の入力は空のまま返す', () => {
    expect(format('')).toBe('');
    expect(format('  \n ')).toBe('');
  });

  it('先頭の BOM を取り除いて知らせる', () => {
    const result = run('﻿{"a":1}', { mode: 'minify' });
    expect(result).toEqual({ ok: true, output: '{"a":1}', notes: [expect.stringContaining('BOM')] });
  });
});

describe('重複したキー', () => {
  it('行の番号を添えて知らせる', () => {
    const notes = notesOf('{\n  "a": 1,\n  "a": 2\n}');
    expect(notes).toEqual([expect.stringContaining('3 行目: キー "a" が同じオブジェクトの中で重複しています（最初は 2 行目）')]);
  });

  it('別のオブジェクトの同じキーは重複としない', () => {
    expect(notesOf('[{"a":1},{"a":2}]')).toEqual([]);
  });
});

describe('間違いの知らせ', () => {
  it('末尾のカンマを、行と文字の位置と一緒に知らせる', () => {
    const message = errorOf('{\n  "a": 1,\n}');
    expect(message).toContain('3 行 1 文字目');
    expect(message).toContain('末尾のカンマ');
  });

  it('配列の末尾のカンマも知らせる', () => {
    expect(errorOf('[1, 2,]')).toContain('末尾のカンマ');
  });

  it('シングルクォートを知らせる', () => {
    expect(errorOf("{'a': 1}")).toContain('シングルクォート');
    expect(errorOf('{"a": \'x\'}')).toContain('シングルクォート');
  });

  it('コメントを知らせる', () => {
    expect(errorOf('{\n  // 説明\n  "a": 1\n}')).toContain('コメント');
    expect(errorOf('{"a": 1 /* 説明 */}')).toContain('コメント');
  });

  it('引用符の無いキーを知らせる', () => {
    expect(errorOf('{a: 1}')).toContain('キーが引用符で囲まれていません');
  });

  it('カンマの抜けを知らせる', () => {
    expect(errorOf('{"a": 1\n "b": 2}')).toContain('カンマ（,）が抜けています');
  });

  it('途中で終わった入力を知らせる', () => {
    expect(errorOf('{"a": [1, 2')).toContain('途中で終わっています');
    expect(errorOf('{"a": "abc')).toContain('引用符（"）が閉じていません');
  });

  it('Python の True や NaN を知らせる', () => {
    expect(errorOf('{"a": True}')).toContain('true と小文字');
    expect(errorOf('[NaN]')).toContain('NaN は JSON では使えません');
  });

  it('先頭の 0 と、文字列の中の改行を知らせる', () => {
    expect(errorOf('[01]')).toContain('先頭に 0');
    expect(errorOf('["a\nb"]')).toContain('改行');
  });

  it('後ろの余分な文字を知らせる', () => {
    expect(errorOf('{"a":1}\n{"b":2}')).toContain('余分な文字');
  });

  it('文字の位置は、日本語や絵文字も 1 文字と数える', () => {
    expect(errorOf('{"名前😀": x}')).toContain('1 行 9 文字目');
  });

  it('長い 1 行の JSON では、読めなかった所の前後だけを見せる', () => {
    const long = `{${Array.from({ length: 100 }, (_, i) => `"k${i}":${i}`).join(',')},}`;
    const message = errorOf(long);
    expect(message).toContain('"k99":99,}');
    expect(message.length).toBeLessThan(300);
  });

  it('深すぎる入れ子でも例外を投げずに知らせる', () => {
    expect(errorOf('['.repeat(10000))).toContain('入れ子が深すぎます');
  });
});

describe('大きな入力', () => {
  it('数 MB の JSON を 1 秒かからずに整形する', () => {
    const big = JSON.stringify(Array.from({ length: 60000 }, (_, i) => ({ id: i, name: `名前${i}`, tags: ['a', 'b'] })));
    expect(big.length).toBeGreaterThan(2_000_000);
    const started = performance.now();
    const output = format(big);
    expect(performance.now() - started).toBeLessThan(1000);
    expect(JSON.parse(output)).toEqual(JSON.parse(big));
  });
});
