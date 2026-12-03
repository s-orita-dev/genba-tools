import { optString, type OptionValues, type TextResult, type TextTool } from '../types';

// JWT の中身を読むだけで、署名は確かめない。鍵をこの画面に入れさせないため。
// 日時は Date を使わず整数で計算する。端末のタイムゾーンに左右されないようにするため。

const SIGNATURE_NOTE =
  '署名は検証していません。中身を読んだだけなので、改ざんされていないことの確認にはなりません。確かめるには、鍵を持つサーバーの側で検証してください。';

type Step<T> = { ok: true; value: T } | { ok: false; message: string };

// ---- base64url ----

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
const B64_VALUE = new Map<string, number>([
  ...Array.from(B64, (c, i): [string, number] => [c, i]),
  ['-', 62],
  ['_', 63],
  // 標準の Base64 の文字も読む。混じっていることは notes で知らせる。
  ['+', 62],
  ['/', 63],
]);

function decodeBase64Url(segment: string, label: string, notes: string[]): Step<Uint8Array> {
  if (segment === '') return { ok: false, message: `${label}が空です。トークン全体をコピーし直してください。` };
  const body = segment.replace(/=+$/, '');
  if (body.length < segment.length) {
    notes.push(`${label}の後ろに詰め物（=）が付いています。JWT の決まり（base64url）では付けないので、受け取る側によっては読めません。ここでは無視して読みました。`);
  }
  if (/[+/]/.test(body)) {
    notes.push(`${label}に標準の Base64 の文字（+ や /）が入っています。JWT は - と _ を使う決まりです。ここでは同じ値として読みました。`);
  }
  const chars = Array.from(body);
  const bad = chars.findIndex((c) => !B64_VALUE.has(c));
  if (bad !== -1) {
    return {
      ok: false,
      message: `${label}の ${bad + 1} 文字目「${chars[bad]}」は base64url の文字ではありません。コピーしたときに別の文字が混じっていないか確かめてください。`,
    };
  }
  if (body.length % 4 === 1) {
    return { ok: false, message: `${label}の長さが合いません。途中で切れているようです。トークン全体をコピーし直してください。` };
  }
  const bytes = new Uint8Array(Math.floor((body.length * 3) / 4));
  let buffer = 0;
  let bits = 0;
  let n = 0;
  for (const c of body) {
    buffer = (buffer << 6) | (B64_VALUE.get(c) ?? 0);
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes[n++] = (buffer >> bits) & 0xff;
    }
  }
  return { ok: true, value: bytes };
}

function decodeJson(segment: string, label: string, notes: string[]): Step<unknown> {
  const bytes = decodeBase64Url(segment, label, notes);
  if (!bytes.ok) return bytes;
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes.value);
  } catch {
    return { ok: false, message: `${label}を UTF-8 の文字として読めません。JWT ではないか、途中が壊れています。` };
  }
  try {
    return { ok: true, value: JSON.parse(text) as unknown };
  } catch {
    const head = Array.from(text).slice(0, 40).join('').replace(/[\x00-\x1f]/g, '·');
    return { ok: false, message: `${label}が JSON ではありません（先頭: 「${head}」）。JWT ではない Base64 の値かもしれません。` };
  }
}

// ---- 日時 ----

// 1970-01-01 からの日数を年月日にする（H. Hinnant の civil_from_days）。
function civilFromDays(days: number): { y: number; m: number; d: number } {
  const z = days + 719468;
  const era = Math.floor(z / 146097);
  const doe = z - era * 146097;
  const yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365);
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const d = doy - Math.floor((153 * mp + 2) / 5) + 1;
  const m = mp < 10 ? mp + 3 : mp - 9;
  return { y: era * 400 + yoe + (m <= 2 ? 1 : 0), m, d };
}

function daysFromCivil(y: number, m: number, d: number): number {
  const yy = m <= 2 ? y - 1 : y;
  const era = Math.floor(yy / 400);
  const yoe = yy - era * 400;
  const doy = Math.floor((153 * (m + (m > 2 ? -3 : 9)) + 2) / 5) + d - 1;
  return era * 146097 + yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy - 719468;
}

function daysInMonth(y: number, m: number): number {
  return daysFromCivil(m === 12 ? y + 1 : y, m === 12 ? 1 : m + 1, 1) - daysFromCivil(y, m, 1);
}

const JST = 9 * 3600;
const MIN_SECONDS = daysFromCivil(1, 1, 1) * 86400;
const MAX_SECONDS = daysFromCivil(9999, 12, 31) * 86400;
const pad = (n: number, width = 2) => String(n).padStart(width, '0');

/** UNIX 時間（秒）を、offset 秒ずらした地域の「年-月-日 時:分:秒」にする。 */
function formatSeconds(seconds: number, offset: number): string {
  const local = Math.floor(seconds) + offset;
  const days = Math.floor(local / 86400);
  const rest = local - days * 86400;
  const { y, m, d } = civilFromDays(days);
  return `${pad(y, 4)}-${pad(m)}-${pad(d)} ${pad(Math.floor(rest / 3600))}:${pad(Math.floor((rest % 3600) / 60))}:${pad(rest % 60)}`;
}

const DATE_TIME =
  /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?)?\s*(Z|[+-]\d{2}:?\d{2})?$/i;

/** 比べる日時を UNIX 時間（秒）にする。時差の書かれていない日時は日本時間とみなす。 */
function parseCompareAt(text: string): number | undefined {
  const s = text.normalize('NFKC').trim();
  if (/^\d{9,11}$/.test(s)) return Number(s);
  if (/^\d{12,14}$/.test(s)) return Math.floor(Number(s) / 1000);
  const m = DATE_TIME.exec(s);
  if (!m) return undefined;
  const [y, mo, d, h = 0, mi = 0, sec = 0] = [m[1], m[2], m[3], m[4], m[5], m[6]].map((v) => (v === undefined ? undefined : Number(v)));
  if (y === undefined || mo === undefined || d === undefined) return undefined;
  if (mo < 1 || mo > 12 || d < 1 || d > daysInMonth(y, mo) || h > 23 || mi > 59 || sec > 59) return undefined;
  const zone = m[7];
  let offset = JST;
  if (zone !== undefined) {
    if (zone.toUpperCase() === 'Z') {
      offset = 0;
    } else {
      const z = /^([+-])(\d{2}):?(\d{2})$/.exec(zone);
      offset = (z?.[1] === '-' ? -1 : 1) * (Number(z?.[2]) * 3600 + Number(z?.[3]) * 60);
    }
  }
  return daysFromCivil(y, mo, d) * 86400 + h * 3600 + mi * 60 + sec - offset;
}

function formatDuration(seconds: number): string {
  const s = Math.abs(Math.floor(seconds));
  if (s < 60) return `${s} 秒`;
  const parts = [
    [Math.floor(s / 86400), '日'],
    [Math.floor((s % 86400) / 3600), '時間'],
    [Math.floor((s % 3600) / 60), '分'],
  ] as const;
  return parts
    .filter(([n]) => n > 0)
    .map(([n, unit]) => `${n} ${unit}`)
    .join(' ');
}

// ---- 日時の項目 ----

const TIME_CLAIMS: readonly { key: string; label: string }[] = [
  { key: 'exp', label: '有効期限' },
  { key: 'nbf', label: 'この日時より前は使えない' },
  { key: 'iat', label: '発行した日時' },
  { key: 'auth_time', label: '認証した日時' },
];

interface TimeClaim {
  key: string;
  seconds: number;
}

function readTimeClaims(payload: Record<string, unknown>, notes: string[]): { lines: string[]; claims: TimeClaim[] } {
  const lines: string[] = [];
  const claims: TimeClaim[] = [];
  for (const { key, label } of TIME_CLAIMS) {
    if (!(key in payload)) continue;
    const raw = payload[key];
    let value = typeof raw === 'number' ? raw : typeof raw === 'string' && /^\d+$/.test(raw) ? Number(raw) : undefined;
    if (typeof raw === 'string' && value !== undefined) notes.push(`${key} が数値ではなく文字列で書かれています。JWT の決まりでは数値です。`);
    if (value === undefined || !Number.isFinite(value)) {
      lines.push(`${key}（${label}）: ${JSON.stringify(raw)}（日時として読めません）`);
      continue;
    }
    let unit = '';
    if (value > 1e11) {
      // JWT の日時は秒。13 桁ならミリ秒で書いた間違いが多い。
      value = Math.floor(value / 1000);
      unit = '、ミリ秒として読みました';
      notes.push(`${key} が 12 桁以上あるので、ミリ秒として読みました。JWT の決まりでは秒で書きます。`);
    }
    if (value < MIN_SECONDS || value > MAX_SECONDS) {
      lines.push(`${key}（${label}）: ${String(raw)}（日時として読めません）`);
      continue;
    }
    claims.push({ key, seconds: value });
    lines.push(`${key}（${label}）: ${formatSeconds(value, JST)} 日本時間 / ${formatSeconds(value, 0)} UTC（${String(raw)}${unit}）`);
  }
  return { lines, claims };
}

function compareLines(claims: readonly TimeClaim[], at: number): string[] {
  const lines: string[] = [];
  for (const { key, seconds } of claims) {
    const diff = seconds - at;
    if (key === 'exp') {
      lines.push(diff > 0 ? `有効期限まで、あと ${formatDuration(diff)}です。` : `有効期限が切れています（${formatDuration(diff)}前に切れました）。`);
    } else if (key === 'nbf') {
      lines.push(diff > 0 ? `まだ使えません（使えるのは ${formatDuration(diff)}後から）。` : '使える期間に入っています（nbf を過ぎています）。');
    } else if (key === 'iat' && diff > 0) {
      lines.push(`発行した日時が、比べる日時より ${formatDuration(diff)}後になっています。サーバーの時計がずれていないか確かめてください。`);
    }
  }
  if (!claims.some((c) => c.key === 'exp')) lines.push('有効期限（exp）がありません。期限の無いトークンです。');
  return lines;
}

// ---- ツール ----

/** 貼り付けたときに付いてくるもの（Authorization: Bearer、引用符、改行、空白）を取り除く。 */
function cleanToken(input: string): string {
  return input
    .trim()
    .replace(/^authorization\s*:\s*/i, '')
    .replace(/^bearer\s+/i, '')
    .replace(/^["'`]|["'`]$/g, '')
    .replace(/\s+/g, '');
}

const pretty = (value: unknown) => JSON.stringify(value, null, 2);

function run(input: string, options: OptionValues): TextResult {
  const token = cleanToken(input);
  if (token === '') return { ok: true, output: '' };
  const view = optString(options, 'view');
  const notes: string[] = [SIGNATURE_NOTE];
  const parts = token.split('.');

  if (parts.length === 5) {
    const header = decodeJson(parts[0] ?? '', 'ヘッダー', notes);
    if (!header.ok) return header;
    notes.push('暗号化された JWT（JWE）です。ペイロードは鍵が無いと読めないので、ヘッダーだけを出しました。');
    return { ok: true, output: `[ヘッダー]\n${pretty(header.value)}`, notes };
  }
  if (parts.length !== 3) {
    const reason =
      parts.length === 1
        ? '「.」がありません。JWT ではなく、ただの Base64 の値かもしれません。'
        : parts.length === 2
          ? '署名の部分が欠けていないか確かめてください。'
          : 'トークンを 2 つ以上つなげて貼っていないか確かめてください。';
    return {
      ok: false,
      message: `JWT は「.」で区切った 3 つの部分（ヘッダー.ペイロード.署名）でできていますが、この入力は ${parts.length} つに分かれています。${reason}`,
    };
  }

  const header = decodeJson(parts[0] ?? '', 'ヘッダー', notes);
  if (!header.ok) return header;
  const payload = decodeJson(parts[1] ?? '', 'ペイロード', notes);
  if (!payload.ok) return payload;

  const alg = typeof header.value === 'object' && header.value !== null ? (header.value as Record<string, unknown>).alg : undefined;
  if (parts[2] === '' || String(alg).toLowerCase() === 'none') {
    notes.push('署名がありません（alg が none か、署名の部分が空）。誰でも作れるトークンなので、本番で受け付けていないか確かめてください。');
  }

  if (view === 'payload') return { ok: true, output: pretty(payload.value), notes };

  const isObject = typeof payload.value === 'object' && payload.value !== null && !Array.isArray(payload.value);
  if (!isObject) notes.push('ペイロードが JSON のオブジェクト（{ }）ではありません。JWT の決まりではオブジェクトです。');
  const { lines, claims } = isObject ? readTimeClaims(payload.value as Record<string, unknown>, notes) : { lines: [], claims: [] };

  const sections: string[] = [];
  if (view === 'all') sections.push(`[ヘッダー]\n${pretty(header.value)}`, `[ペイロード]\n${pretty(payload.value)}`);
  sections.push(`[日時の項目]\n${lines.length > 0 ? lines.join('\n') : '日時の項目（exp・nbf・iat）はありません。'}`);

  const compareText = optString(options, 'compareAt').trim();
  if (compareText !== '') {
    const at = parseCompareAt(compareText);
    if (at === undefined) {
      notes.push(`比べる日時「${compareText}」を読めません。2026-12-03 10:00 の形で入れてください。期限切れかどうかは出していません。`);
    } else {
      sections.push(`[比べた結果]（比べた日時: ${formatSeconds(at, JST)} 日本時間）\n${compareLines(claims, at).join('\n')}`);
    }
  }
  return { ok: true, output: sections.join('\n\n'), notes };
}

export const tool: TextTool = {
  slug: 'jwt-decode',
  name: 'JWT の中身の表示',
  summary:
    'JWT のヘッダーとペイロードを読みやすく出し、exp・iat・nbf を日本時間と UTC の日時にします。署名は検証しません。トークンは端末の外に送りません。',
  category: 'dev',
  input: { label: 'JWT（Bearer の付いたままでも読めます）', placeholder: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0In0.xxxx' },
  options: [
    {
      kind: 'select',
      id: 'view',
      label: '出すもの',
      choices: [
        { value: 'all', label: 'ヘッダー、ペイロード、日時' },
        { value: 'times', label: '日時の項目だけ' },
        { value: 'payload', label: 'ペイロードの JSON だけ' },
      ],
      default: 'all',
    },
    {
      kind: 'text',
      id: 'compareAt',
      label: '比べる日時（日本時間）',
      default: '',
      placeholder: '2026-12-03 10:00',
      note: '入れると、期限が切れているかを出します。空なら比べません。この画面は端末の時計を読みません。',
    },
  ],
  output: { label: 'JWT の中身', fileName: 'jwt.txt' },
  run,
  entries: [
    {
      slug: 'decode',
      title: 'JWT をデコードして中身を見る',
      summary: 'ヘッダーとペイロードを整形した JSON で出し、日時の項目を日本時間にします。Authorization ヘッダーの値をそのまま貼れます。',
      preset: { view: 'all' },
    },
    {
      slug: 'expiry',
      title: 'JWT の有効期限を日本時間で見る',
      summary: 'exp・iat・nbf だけを日本時間と UTC で出します。比べる日時を入れると、期限が切れているかと残りの時間も出します。',
      preset: { view: 'times' },
    },
    {
      slug: 'payload-json',
      title: 'JWT のペイロードを JSON で取り出す',
      summary: 'ペイロードを整形した JSON だけで出します。そのままコピーして、テストのデータや調査のメモに使えます。',
      preset: { view: 'payload' },
    },
  ],
};
