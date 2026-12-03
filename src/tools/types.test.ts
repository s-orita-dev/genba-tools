import { describe, expect, it } from 'vitest';
import { isOptionShown, tableResult, tablesToTsv, type OptionDef } from './types';

describe('tablesToTsv', () => {
  it('見出しの行と値の行をタブで区切り、表と表の間に空の行を入れる', () => {
    const text = tablesToTsv([
      { title: '全体', columns: ['項目', '数'], rows: [['行数', '2']] },
      { columns: ['行', '文字数'], rows: [['1', '3'], ['2', '0']] },
    ]);
    expect(text).toBe('項目\t数\n行数\t2\n\n行\t文字数\n1\t3\n2\t0');
  });

  it('題名は文字に入れない', () => {
    expect(tablesToTsv([{ title: '題名', columns: ['a'], rows: [['1']] }])).toBe('a\n1');
  });

  it('columnsInOutput が false の表は、値の行だけを出す', () => {
    expect(tablesToTsv([{ columns: ['回数', '行'], rows: [['2', 'a'], ['1', 'b']], columnsInOutput: false }])).toBe('2\ta\n1\tb');
  });

  it('列より短い行と空の行は、そのままの形で出す', () => {
    expect(tablesToTsv([{ columns: ['a', 'b'], rows: [['x'], [], ['y', 'z']] }])).toBe('a\tb\nx\n\ny\tz');
  });
});

describe('tableResult', () => {
  it('output を表から作り、warnings と notes を一緒に返す', () => {
    const tables = [{ columns: ['a'], rows: [['1']] }];
    expect(tableResult(tables, { warnings: ['注意'], notes: ['説明'] })).toEqual({
      ok: true,
      output: 'a\n1',
      tables,
      warnings: ['注意'],
      notes: ['説明'],
    });
  });
});

describe('isOptionShown', () => {
  const base: OptionDef = { kind: 'checkbox', id: 'x', label: 'x', default: false };

  it('showWhen の無い設定は、いつも出す', () => {
    expect(isOptionShown(base, {})).toBe(true);
  });

  it('1 つの値か、値の並びのどれかに合うときだけ出す', () => {
    const one: OptionDef = { ...base, showWhen: { id: 'mode', equals: 'add' } };
    const many: OptionDef = { ...base, showWhen: { id: 'mode', equals: ['asc', 'desc'] } };
    expect(isOptionShown(one, { mode: 'add' })).toBe(true);
    expect(isOptionShown(one, { mode: 'diff' })).toBe(false);
    expect(isOptionShown(many, { mode: 'desc' })).toBe(true);
    expect(isOptionShown(many, { mode: 'none' })).toBe(false);
  });
});
