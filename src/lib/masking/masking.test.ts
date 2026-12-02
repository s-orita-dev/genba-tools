import { describe, expect, it } from 'vitest';
import { MASK_KINDS, MappingFormatError, countByKind, mask, parseMapping, unmask, type MaskKind, type MaskOptions } from './masking';

const ALL: MaskOptions = { kinds: new Set(MASK_KINDS), words: [] };

function only(kinds: MaskKind[], words: string[] = []): MaskOptions {
  return { kinds: new Set(kinds), words };
}

function roundTrip(text: string, options: MaskOptions = ALL): void {
  const { masked, mapping } = mask(text, options);
  expect(unmask(masked, mapping)).toBe(text);
}

describe('種類ごとの検出', () => {
  it.each<[MaskKind, string, string]>([
    ['ipv4', 'connect to 192.168.10.5:8080 failed', 'connect to <IP_1>:8080 failed'],
    ['ipv4', 'net 10.0.0.0/24', 'net <IP_1>/24'],
    ['ipv6', 'from 2001:db8::1 port 22', 'from <IPV6_1> port 22'],
    ['ipv6', 'listen [fe80::1ff:fe23:4567:890a]:80', 'listen [<IPV6_1>]:80'],
    ['ipv6', 'lo ::1', 'lo <IPV6_1>'],
    ['email', 'mail to taro.yamada+dev@example.co.jp.', 'mail to <EMAIL_1>.'],
    ['phone', '電話 03-1234-5678 まで', '電話 <PHONE_1> まで'],
    ['phone', '携帯 090-1234-5678、09012345678', '携帯 <PHONE_1>、<PHONE_2>'],
    ['secret', 'key AKIAIOSFODNN7EXAMPLE', 'key <SECRET_1>'],
    ['secret', 'Authorization: Bearer abc.def-123', 'Authorization: Bearer <SECRET_1>'],
    ['secret', 'jwt=eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sig_nat-ure', 'jwt=<SECRET_1>'],
  ])('%s: %s', (kind, text, expected) => {
    expect(mask(text, only([kind])).masked).toBe(expected);
  });

  it.each([
    ['password=abc123', 'password=<SECRET_1>'],
    ['DB_PASSWORD = "p@ss word"', 'DB_PASSWORD = "<SECRET_1>"'],
    ['"api_key": "sk-123456"', '"api_key": "<SECRET_1>"'],
    ["token: 'xyz'", "token: '<SECRET_1>'"],
    ['https://example.com/?a=1&access_token=xyz&b=2', 'https://example.com/?a=1&access_token=<SECRET_1>&b=2'],
  ])('secret はキーの名前を残して値だけを置き換える: %s', (text, expected) => {
    expect(mask(text, only(['secret'])).masked).toBe(expected);
  });

  it.each(['version 1.2.3.4.5', 'at 12:34:56', 'mac 00:1a:2b:3c:4d:5e', 'std::vector', '2024-01-15', '01-02-2024', 'max_tokens=100'])(
    '秘密でないものは置き換えない: %s',
    (text) => {
      expect(mask(text, ALL).masked).toBe(text);
    },
  );

  it('選んでいない種類は置き換えない', () => {
    const text = 'ip=10.0.0.5 mail=a@example.com password=abc tel=03-1234-5678 社名=山田商事';
    const { masked } = mask(text, only(['email'], ['山田商事']));
    expect(masked).toBe('ip=10.0.0.5 mail=<EMAIL_1> password=abc tel=03-1234-5678 社名=山田商事');
  });

  it('種類を何も選ばなければ、何も置き換えない', () => {
    expect(mask('10.0.0.5 password=abc', only([]))).toEqual({ masked: '10.0.0.5 password=abc', mapping: [] });
  });
});

describe('仮の値の振り方', () => {
  it('同じ値には同じ仮の値、別の値には別の番号を振る', () => {
    const text = '10.0.0.5 -> 10.0.0.6\n10.0.0.5 retry\n10.0.0.5 ok';
    const { masked, mapping } = mask(text, ALL);
    expect(masked).toBe('<IP_1> -> <IP_2>\n<IP_1> retry\n<IP_1> ok');
    expect(mapping).toEqual([
      { placeholder: '<IP_1>', original: '10.0.0.5', kind: 'ipv4' },
      { placeholder: '<IP_2>', original: '10.0.0.6', kind: 'ipv4' },
    ]);
  });

  it('番号は種類ごとに 1 から振る', () => {
    expect(mask('a@example.com 10.0.0.1 b@example.com', ALL).masked).toBe('<EMAIL_1> <IP_1> <EMAIL_2>');
  });

  it('word は長い語から先に置き換える', () => {
    const { masked } = mask('山田太郎と山田花子と山田', only(['word'], ['山田', '山田太郎']));
    expect(masked).toBe('<WORD_1>と<WORD_2>花子と<WORD_2>');
  });

  it('word は正規表現の記号をそのままの文字として扱う', () => {
    expect(mask('a.b axb (x)', only(['word'], ['a.b', '(x)'])).masked).toBe('<WORD_1> axb <WORD_2>');
  });

  it('空の語は無視する', () => {
    expect(mask('abc', only(['word'], ['', 'b'])).masked).toBe('a<WORD_1>c');
  });

  it('検出が重なったときは、先に始まるほうを採る', () => {
    // メールアドレスの途中に指定した語がある。メールアドレスのほうが先に始まる。
    const { masked } = mask('to taro@example.com', only(['email', 'word'], ['example']));
    expect(masked).toBe('to <EMAIL_1>');
  });

  it('同じ位置で重なったときは、長いほうを採る', () => {
    const { masked } = mask('host db01.example.com', only(['email', 'word'], ['db01', 'db01.example.com']));
    expect(masked).toBe('host <WORD_1>');
  });

  it('元の文章に初めからある <IP_1> の番号は使わない', () => {
    const { masked, mapping } = mask('<IP_1> は 10.0.0.5', ALL);
    expect(masked).toBe('<IP_1> は <IP_2>');
    expect(unmask(masked, mapping)).toBe('<IP_1> は 10.0.0.5');
  });
});

describe('元に戻す', () => {
  it('対応表に無い仮の値はそのまま残す', () => {
    expect(unmask('<IP_1> と <IP_9>', [{ placeholder: '<IP_1>', original: '10.0.0.5', kind: 'ipv4' }])).toBe('10.0.0.5 と <IP_9>');
  });

  it('戻した値の中にある仮の値の形は、もう一度置き換えない', () => {
    const mapping = [
      { placeholder: '<WORD_1>', original: '<WORD_2>', kind: 'word' as const },
      { placeholder: '<WORD_2>', original: 'x', kind: 'word' as const },
    ];
    expect(unmask('<WORD_1>', mapping)).toBe('<WORD_2>');
  });

  it('値に $ が入っていてもそのまま戻す', () => {
    expect(unmask('<SECRET_1>', [{ placeholder: '<SECRET_1>', original: "a$&b$1$'", kind: 'secret' }])).toBe("a$&b$1$'");
  });

  it.each([
    ['空の入力', '', ALL],
    ['何も検出されない入力', 'hello world', ALL],
    ['元の文章に仮の値の形がある', '<IP_1> <IP_2> <SECRET_1> 10.0.0.5 password=<IP_1>', ALL],
    ['仮の値と同じ文字列を words に指定した', 'see <IP_1> and 10.0.0.5 and <WORD_1>', only(['ipv4', 'word'], ['<IP_1>', '<WORD_1>'])],
    ['仮の値の途中で切れた形', '<IP_ 10.0.0.1> <IP_10.0.0.2>', ALL],
    ['検出が重なる', 'password=taro@example.com 10.0.0.5 taro', only(['secret', 'email', 'ipv4', 'word'], ['taro', '0.5'])],
    ['改行の混ざった長い入力', 'a=1\r\nuser=root password=p\n'.repeat(50), ALL],
  ])('伏せて戻すと元に戻る: %s', (_name, text, options) => {
    roundTrip(text, options);
  });

  it('伏せて戻すと元に戻る: でたらめな入力', () => {
    // 仮の値に似た部品をでたらめにつなぎ、どんな入力でも戻ることを確かめる。
    const parts = ['<', '>', 'IP_', 'WORD_', '1', '2', '<IP_1>', '<WORD_1>', '<SECRET_1>', '10.0.0.5', 'a@b.jp', 'password=', 'x', ' ', '\n', '::1', '"', '山田'];
    let seed = 12345;
    const random = (n: number) => {
      seed = (seed * 1103515245 + 12345) % 2 ** 31;
      return seed % n;
    };
    for (let i = 0; i < 500; i++) {
      const text = Array.from({ length: random(30) }, () => parts[random(parts.length)]).join('');
      const words = Array.from({ length: random(3) }, () => parts[random(parts.length)]);
      roundTrip(text, only([...MASK_KINDS], words));
    }
  });
});

describe('種類ごとの内訳', () => {
  it('置き換えた箇所の数と値の数を数える', () => {
    const { masked, mapping } = mask('<IP_1> 10.0.0.5 10.0.0.5 10.0.0.6 a@example.com', ALL);
    expect(countByKind(masked, mapping)).toEqual([
      { kind: 'email', occurrences: 1, values: 1 },
      { kind: 'ipv4', occurrences: 3, values: 2 },
    ]);
  });
});

describe('対応表の読み込み', () => {
  it('保存した対応表を読み戻せる', () => {
    const { mapping } = mask('10.0.0.5 password=abc', ALL);
    expect(parseMapping(JSON.stringify(mapping, null, 2))).toEqual(mapping);
  });

  it('空の対応表も読める', () => {
    expect(parseMapping('[]')).toEqual([]);
  });

  it.each([
    ['not json', 'JSON として読めません'],
    ['{"placeholder":"<IP_1>"}', '配列'],
    ['[1]', '1 件目'],
    ['[{"placeholder":"IP_1","original":"a","kind":"ipv4"}]', '1 件目の placeholder'],
    ['[{"placeholder":"<IP_1>","original":5,"kind":"ipv4"}]', '1 件目の original'],
    ['[{"placeholder":"<IP_1>","original":"a"}]', '1 件目の kind'],
    ['[{"placeholder":"<IP_1>","original":"a","kind":"ip"}]', '1 件目の kind'],
    [
      '[{"placeholder":"<IP_1>","original":"a","kind":"ipv4"},{"placeholder":"<IP_1>","original":"b","kind":"ipv4"}]',
      '<IP_1> が 2 回以上',
    ],
  ])('形の違う JSON は理由を書いて断る: %s', (json, reason) => {
    expect(() => parseMapping(json)).toThrow(MappingFormatError);
    expect(() => parseMapping(json)).toThrow(reason);
  });
});
