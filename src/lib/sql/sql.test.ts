import { describe, expect, it } from 'vitest';
import { dateLiteral, parseDateValue, quoteIdent, quoteQualified, stringLiteral } from './sql';

describe('quoteIdent', () => {
  it('普通の名前は囲まず、予約語・日本語・数字で始まる名前は囲む', () => {
    expect(quoteIdent('customer_id', 'postgresql', 'auto')).toBe('customer_id');
    expect(quoteIdent('user', 'postgresql', 'auto')).toBe('"user"');
    expect(quoteIdent('顧客名', 'mysql', 'auto')).toBe('`顧客名`');
    expect(quoteIdent('1st', 'sqlserver', 'auto')).toBe('[1st]');
    expect(quoteIdent('id', 'oracle', 'always')).toBe('"id"');
  });

  it('名前の中の引用符は二重にする', () => {
    expect(quoteIdent('a"b', 'postgresql', 'auto')).toBe('"a""b"');
    expect(quoteIdent('a`b', 'mysql', 'auto')).toBe('`a``b`');
    expect(quoteIdent('a]b', 'sqlserver', 'auto')).toBe('[a]]b]');
  });

  it('スキーマの付いた名前は、部分ごとに囲む', () => {
    expect(quoteQualified('sales.order', 'postgresql', 'auto')).toBe('sales."order"');
  });
});

describe('stringLiteral', () => {
  it('シングルクォートは二重にする', () => {
    expect(stringLiteral("O'Reilly", 'postgresql')).toBe("'O''Reilly'");
    expect(stringLiteral("O'Reilly", 'oracle')).toBe("'O''Reilly'");
  });

  it('MySQL では \\ も二重にし、改行は \\n にする', () => {
    expect(stringLiteral('C:\\temp\n2', 'mysql')).toBe("'C:\\\\temp\\n2'");
  });

  it('PostgreSQL は改行のある値だけ E 文字列にする', () => {
    expect(stringLiteral('a\\b', 'postgresql')).toBe("'a\\b'");
    expect(stringLiteral("it's\na\\b", 'postgresql')).toBe("E'it''s\\na\\\\b'");
  });

  it('Oracle と SQL Server は改行を文字コードの関数でつなぐ', () => {
    expect(stringLiteral('1行目\r\n\r\n3行目', 'oracle')).toBe("'1行目' || CHR(13) || CHR(10) || CHR(13) || CHR(10) || '3行目'");
    expect(stringLiteral('a\nGO\nb', 'sqlserver')).toBe("'a' + CHAR(10) + 'GO' + CHAR(10) + 'b'");
    expect(stringLiteral('山田', 'sqlserver')).toBe("N'山田'");
  });

  it('-- や ; の入った値も文字列の中に収まる', () => {
    expect(stringLiteral("x'); DROP TABLE t; --", 'postgresql')).toBe("'x''); DROP TABLE t; --'");
  });
});

describe('日付', () => {
  it('いろいろな書き方を読み、暦に無い日付は読まない', () => {
    expect(parseDateValue('2024/1/5')).toEqual({ date: '2024-01-05' });
    expect(parseDateValue('2024-01-05 9:30')).toEqual({ date: '2024-01-05', time: '09:30:00' });
    expect(parseDateValue('2023-02-29')).toBeNull();
    expect(parseDateValue('2024-02-29')).toEqual({ date: '2024-02-29' });
    expect(parseDateValue('20240105')).toBeNull();
  });

  it('方言ごとの書き方にする', () => {
    const d = { date: '2024-01-05', time: '10:30:00' };
    expect(dateLiteral({ date: '2024-01-05' }, 'postgresql')).toBe("DATE '2024-01-05'");
    expect(dateLiteral(d, 'mysql')).toBe("'2024-01-05 10:30:00'");
    expect(dateLiteral(d, 'oracle')).toBe("TO_DATE('2024-01-05 10:30:00', 'YYYY-MM-DD HH24:MI:SS')");
    expect(dateLiteral({ date: '2024-01-05' }, 'sqlserver')).toBe("'20240105'");
    expect(dateLiteral(d, 'sqlserver')).toBe("'2024-01-05T10:30:00'");
  });
});
