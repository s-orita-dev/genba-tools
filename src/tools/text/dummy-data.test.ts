import { describe, expect, it } from 'vitest';
import { defaultOptions, type OptionValues } from '../types';
import { tool } from './dummy-data';

const defaults = defaultOptions(tool.options);
const run = (options: OptionValues = {}) => tool.run('', { ...defaults, ...options });

function rowsOf(options: OptionValues = {}): string[][] {
  const result = run(options);
  if (!result.ok || !result.tables) throw new Error(result.ok ? '表がありません' : result.message);
  return result.tables[0]?.rows.map((r) => [...r]) ?? [];
}

function column(options: OptionValues, field: string): string[] {
  return rowsOf({ ...options, fields: field }).map((r) => r[0] ?? '');
}

describe('dummy-data', () => {
  it('同じ種なら同じ結果、種を変えると違う結果になる', () => {
    const a = run({ seed: 1, count: 50 });
    const b = run({ seed: 1, count: 50 });
    const c = run({ seed: 2, count: 50 });
    expect(a.ok && a.output).toBe(b.ok && b.output);
    expect(a.ok && a.output).not.toBe(c.ok && c.output);
  });

  it('選ぶ項目を変えても、ほかの項目の値は変わらない', () => {
    const names = column({ seed: 7, count: 30 }, '氏名');
    const withMore = rowsOf({ seed: 7, count: 30, fields: '電話番号,氏名,会社名' }).map((r) => r[1]);
    expect(withMore).toEqual(names);
  });

  it('項目を並べた順に列になる', () => {
    const result = run({ fields: '電話,氏名、カナ ID', count: 1 });
    expect(result.ok && result.tables?.[0]?.columns).toEqual(['電話番号', '氏名', 'フリガナ', 'ID']);
  });

  it('知らない項目は、使える項目を添えて断る', () => {
    const result = run({ fields: '氏名,血液型' });
    expect(result.ok).toBe(false);
    expect(!result.ok && result.message).toContain('「血液型」');
    expect(!result.ok && result.message).toContain('メールアドレス');
    expect(run({ fields: '' }).ok).toBe(false);
  });

  it('件数は 1〜10,000 で、範囲の外は断る', () => {
    expect(rowsOf({ count: 1 })).toHaveLength(1);
    expect(rowsOf({ count: 10_000, fields: 'ID' })).toHaveLength(10_000);
    expect(run({ count: 0 }).ok).toBe(false);
    expect(run({ count: 10_001 }).ok).toBe(false);
    expect(run({ count: 1.5 }).ok).toBe(false);
  });

  it('10,000 件を、全部の項目で数秒以内に作る', () => {
    const all = tool.options.find((o) => o.id === 'fields')?.note?.match(/使える項目: (.*?)。/)?.[1] ?? '';
    const start = performance.now();
    const rows = rowsOf({ count: 10_000, fields: all });
    const elapsed = performance.now() - start;
    console.log(`dummy-data 10,000 件: ${elapsed.toFixed(0)} ms`);
    expect(rows).toHaveLength(10_000);
    expect(rows[0]?.length).toBe(21);
    expect(elapsed).toBeLessThan(15_000);
  });

  it('メールアドレスは予約されたドメインだけで、重ならない', () => {
    const emails = column({ count: 2000 }, 'メールアドレス');
    for (const email of emails) expect(email).toMatch(/^[a-z]+\.[a-z]+\d+@example\.(com|net|org)$/);
    expect(new Set(emails).size).toBe(emails.length);
  });

  it('固定電話は市内局番が 0 で始まり、2 桁の市外局番と 0X0 を使わない', () => {
    for (const phone of column({ count: 2000 }, '電話番号')) {
      expect(phone).toMatch(/^0[1-9]\d-0\d{2}-\d{4}$/);
      expect(phone).not.toMatch(/^0\d0/);
    }
  });

  it('携帯電話は 090・080・070 の次の桁が 0', () => {
    for (const phone of column({ count: 2000 }, '携帯電話')) expect(phone).toMatch(/^0[789]0-0\d{3}-\d{4}$/);
  });

  it('郵便番号は 000 で始まる。ハイフンを外せる', () => {
    for (const code of column({ count: 500 }, '郵便番号')) expect(code).toMatch(/^000-\d{4}$/);
    expect(column({ count: 1, hyphen: false }, '郵便番号')[0]).toMatch(/^000\d{4}$/);
    expect(column({ count: 1, hyphen: false }, '携帯電話')[0]).toMatch(/^0[789]00\d{7}$/);
  });

  it('住所は都道府県から番地までをつなぎ、分けた項目と食い違わない', () => {
    for (const row of rowsOf({ count: 200, fields: '住所,都道府県,市区町村,町名,番地,建物' })) {
      const [full, pref, city, town, banchi, building] = row;
      expect(full).toBe(`${pref}${city}${town}${banchi}${building ? ` ${building}` : ''}`);
      expect(banchi).toMatch(/^\d丁目\d+-\d+$/);
    }
  });

  it('年齢は、年齢を数える日の時点で下限と上限の中に入り、生年月日と合う', () => {
    const rows = rowsOf({ count: 1000, fields: '生年月日,年齢', baseDate: '2024-02-29', ageMin: 18, ageMax: 22 });
    for (const [birth = '', ageText = ''] of rows) {
      const [y, m, d] = birth.split('/').map(Number) as [number, number, number];
      const age = 2024 - y - (m > 2 || (m === 2 && d > 29) ? 1 : 0);
      expect(Number(ageText)).toBe(age);
      expect(age).toBeGreaterThanOrEqual(18);
      expect(age).toBeLessThanOrEqual(22);
    }
    expect(new Set(rows.map((r) => r[1]))).toEqual(new Set(['18', '19', '20', '21', '22']));
  });

  it('年齢の下限が上限より大きいとき、年齢を数える日が無いときは断る', () => {
    expect(run({ ageMin: 30, ageMax: 20 }).ok).toBe(false);
    expect(run({ baseDate: '', fields: '氏名,年齢' }).ok).toBe(false);
    expect(run({ baseDate: '', fields: '氏名' }).ok).toBe(true);
  });

  it('フリガナを全角カナ・半角カナ・ひらがな・ローマ字で出す', () => {
    const name = rowsOf({ count: 1, fields: '氏名' })[0]?.[0] ?? '';
    expect(name).toMatch(/^\S+　\S+$/);
    const kana = (kanaStyle: string) => column({ count: 1, kanaStyle }, 'フリガナ')[0] ?? '';
    expect(kana('katakana')).toMatch(/^[ァ-ヶー]+　[ァ-ヶー]+$/);
    expect(kana('hiragana')).toMatch(/^[ぁ-ゖー]+　[ぁ-ゖー]+$/);
    expect(kana('hankaku')).toMatch(/^[ｦ-ﾟ]+ [ｦ-ﾟ]+$/);
    expect(kana('romaji')).toMatch(/^[A-Z][a-z]+ [A-Z][a-z]+$/);
  });

  it('読みの変換: 濁音の半角、長音を書かないローマ字', () => {
    // 種を探さずに確かめるため、境界の名前（決まった読み）を使う。
    const rows = rowsOf({ count: 7, edgeCases: true, fields: 'セイ,メイ', kanaStyle: 'romaji' });
    expect(rows[0]).toEqual(['Kadenokoji', 'Emonnojo']);
    expect(rows[3]).toEqual(['Yamazaki', 'Miho']);
    const hankaku = rowsOf({ count: 7, edgeCases: true, fields: 'セイ', kanaStyle: 'hankaku' });
    expect(hankaku[3]?.[0]).toBe('ﾔﾏｻﾞｷ');
  });

  it('境界の名前を混ぜると、どの行かを備考に出す', () => {
    const result = run({ count: 100, edgeCases: true, fields: '氏名' });
    if (!result.ok || !result.tables) throw new Error('結果がありません');
    const rows = result.tables[0]?.rows ?? [];
    const lines = result.notes?.filter((n) => /^\d+ 行目/.test(n)) ?? [];
    expect(lines).toHaveLength(7);
    for (const line of lines) {
      const [, position, name] = /^(\d+) 行目: .*（(.*)）$/.exec(line) ?? [];
      expect(rows[Number(position) - 1]?.[0]).toBe(name?.replace(' ', '　'));
    }
    const all = rows.map((r) => r[0]).join('\n');
    for (const char of ['髙', '﨑', '濵', '𠮷', '勘解由小路']) expect(all).toContain(char);
  });

  it('件数が境界の名前より少ないときは、入る分だけ混ぜて知らせる', () => {
    const result = run({ count: 3, edgeCases: true, fields: '氏名' });
    expect(result.ok && result.notes?.filter((n) => /^\d+ 行目/.test(n))).toHaveLength(3);
    expect(result.ok && result.notes?.join('\n')).toContain('7 種類のうち 3 種類');
  });

  it('ID は最初の番号から数え、前に付ける文字があれば桁をそろえる', () => {
    expect(column({ count: 3, idStart: 10 }, 'ID')).toEqual(['10', '11', '12']);
    expect(column({ count: 100, idPrefix: 'U' }, 'ID').slice(0, 2)).toEqual(['U001', 'U002']);
  });

  it('CSV は見出しの行を付け、カンマと引用符を含む値を囲む', () => {
    const result = run({ format: 'csv', count: 3, fields: 'ID,住所', idPrefix: 'a,"b' });
    if (!result.ok) throw new Error(result.message);
    expect(result.tables).toBeUndefined();
    const lines = result.output.split('\n');
    expect(lines[0]).toBe('ID,住所');
    expect(lines[1]).toMatch(/^"a,""b1",/);
    expect(lines).toHaveLength(4);
  });

  it('INSERT 文の値は文字を引用符で囲み、数は囲まない', () => {
    const result = run({ format: 'sql', count: 2, fields: 'ID,氏名,年齢,生年月日', idPrefix: '' });
    if (!result.ok) throw new Error(result.message);
    const lines = result.output.split('\n');
    expect(lines[0]).toMatch(/^\(1, '\S+　\S+', \d+, '\d{4}-\d{2}-\d{2}'\),$/);
    expect(lines[1]).toMatch(/\);$/);
    expect(result.notes?.[0]).toContain('ID, 氏名, 年齢, 生年月日');
    const quoted = run({ format: 'sql', count: 1, fields: 'ID', idPrefix: "O'" });
    expect(quoted.ok && quoted.output).toBe("('O''1');");
  });

  it('JSON は項目の名前をキーにし、年齢は数で出す', () => {
    const result = run({ format: 'json', count: 2, fields: 'ID,氏名,年齢' });
    if (!result.ok) throw new Error(result.message);
    const data = JSON.parse(result.output) as Record<string, unknown>[];
    expect(data).toHaveLength(2);
    expect(typeof data[0]?.['年齢']).toBe('number');
    expect(data[0]?.['ID']).toBe(1);
  });

  it('作り物であることを、選んだ項目に合わせて備考に出す', () => {
    const notes = (fields: string) => {
      const result = run({ fields, count: 1 });
      return result.ok ? (result.notes ?? []).join('\n') : '';
    };
    expect(notes('電話番号')).toContain('総務省');
    expect(notes('郵便番号')).toContain('000');
    expect(notes('メールアドレス')).toContain('RFC 2606');
    expect(notes('氏名')).not.toContain('総務省');
  });
});
