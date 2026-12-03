import { ENCODINGS, decodeText, detectEncoding, encodeText, type EncodingId, type Newline } from '../../lib/encoding/encoding';
import type { Guide } from '../types';

/** 画面の「改行」の欄と同じ書き方。 */
function describeNewline(text: string): string {
  const crlf = (text.match(/\r\n/g) ?? []).length;
  const lf = (text.match(/\n/g) ?? []).length - crlf;
  const cr = (text.match(/\r/g) ?? []).length - crlf;
  const kinds = [crlf && 'CRLF', lf && 'LF', cr && 'CR'].filter(Boolean);
  if (kinds.length === 0) return '改行なし';
  return kinds.length === 1 ? String(kinds[0]) : `${kinds.join(' と ')} が混ざっています`;
}

const hex = (bytes: Uint8Array, count: number): string =>
  Array.from(bytes.subarray(0, count), (b) => b.toString(16).toUpperCase().padStart(2, '0')).join(' ') + (bytes.length > count ? ' …' : '');

/**
 * 画面と同じ順に動かした結果。ファイルは source の文字コードで書いたものとして、判定から始める。
 * to が same のときは、判定した文字コードのまま（入口の「改行だけそろえる」と同じ）。
 */
function convert(text: string, source: EncodingId, to: EncodingId | 'same', newline: Newline = 'keep'): string {
  const file = encodeText(text, source).bytes;
  const detected = detectEncoding(file);
  if (!detected) throw new Error('入力例の文字コードを判定できません');
  const decoded = decodeText(file, detected);
  const target = to === 'same' ? detected : to;
  const { bytes, altered } = encodeText(decoded, target, newline);
  const after = decodeText(bytes, target);
  return [
    `判定: ${ENCODINGS[detected].label}、改行は ${describeNewline(decoded)}`,
    `変換先: ${ENCODINGS[target].label}、改行は ${describeNewline(after)}`,
    `変換後の先頭のバイト: ${hex(bytes, 12)}`,
    altered.length === 0
      ? '別の文字になる文字: ありません'
      : `別の文字になる文字: ${altered.map((a) => `${a.char}（U+${(a.char.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, '0')}）は ${a.becomes}`).join('、')}`,
  ].join('\n');
}

const SJIS_CSV = '社員番号,氏名,部署\r\n000123,髙橋,営業①\r\n000124,山﨑,総務\r\n';
const UTF8_MEMO = '納期：4/1〜4/5\n金額：−1,000円\n担当：𠮷田\n';
const UTF8_CSV = 'id,name,memo\r\nA001,佐藤,初回\r\n';
const DOUBLE_BOM = '﻿id,name\n1,テスト\n';
const MIXED_NEWLINE = '1,東京\r\n2,大阪\n3,福岡\r4,札幌';
const SHELL = '#!/bin/bash\r\necho "開始"\r\nexit 0';

export const guide: Guide = {
  scenes: [
    '客先から届いた CSV を開くと文字化けしていて、Shift_JIS なのか UTF-8 なのかを先に確かめたいとき。',
    '移行の作業で、旧システムが出した Shift_JIS のファイルを、新しいシステムの取り込みに合わせて UTF-8 にするとき。',
    'Mac や Linux で作った UTF-8 の資料を、Shift_JIS しか読めない帳票の仕組みに渡す前に、化ける文字が無いかを調べるとき。',
  ],
  steps: [
    'ファイルを枠に落とします。文字コードと改行の種類が「判定の結果」に出ます。',
    '下の表示が文字化けしていたら、「読み込む文字コード」を選び直します。判定は推測なので、外れることがあります。',
    '「変換先の文字コード」と「改行」を選びます。変換先で別の文字になる文字があれば、保存の前に一覧で出ます。',
    '「変換して保存」を押します。ファイル名は「元の名前.変換先.拡張子」になります（data.csv なら data.sjis.csv）。',
  ],
  examples: [
    {
      title: 'Shift_JIS の CSV（機種依存文字を含む）',
      input: SJIS_CSV,
      output: convert(SJIS_CSV, 'sjis', 'utf8'),
      note: '髙・﨑・① は Windows の Shift_JIS（CP932）にある文字なので、UTF-8 にしても元の文字のままです。',
    },
    {
      title: 'UTF-8 のメモを Shift_JIS にする',
      input: UTF8_MEMO,
      output: convert(UTF8_MEMO, 'utf8', 'sjis'),
      note: '〜（波ダッシュ）と −（全角のマイナス）は、見た目の似た別の文字に置き換わります。𠮷 は Shift_JIS に無いので「?」になります。',
    },
  ],
  specs: [
    {
      item: '読める文字コード',
      detail: 'UTF-8（BOM の有無どちらも）、Shift_JIS（CP932）、EUC-JP、ISO-2022-JP（JIS）、UTF-16LE、UTF-16BE。変換先も同じ 7 種類から選びます。',
    },
    {
      item: '判定の仕方',
      detail: '先頭に BOM があれば BOM で決めます。無ければ中身から推測します。半角英数字だけのファイルは UTF-8 と判定します。BOM の無い UTF-16 は UTF-16LE として扱います。',
    },
    { item: '最初の変換先', detail: 'UTF-8 と判定したファイルは Shift_JIS、それ以外は BOM の無い UTF-8 です。' },
    { item: '改行', detail: '「そのまま」「CRLF」「LF」から選びます。CRLF か LF を選ぶと、CRLF・LF・CR（単独）のどれもそろえます。' },
    { item: 'UTF-16 の BOM', detail: 'UTF-16LE と UTF-16BE に変換すると、先頭に BOM を付けます。' },
    { item: '大きさ', detail: '50 MB までのファイルを読めます。画面の表示は先頭の 2,000 文字までで、保存はファイル全体です。' },
  ],
  cautions: [
    'Shift_JIS・EUC-JP・JIS に変換すると、表せない文字は「?」になります。一覧で知らせますが、保存は止めません。',
    '〜（U+301C）は ～（U+FF5E）に、−（U+2212）は －（U+FF0D）に変わります。画面の見た目はほぼ同じでも、データベースで検索や突き合わせをすると別の文字として扱われます。',
    'このツールの Shift_JIS は Windows の CP932 です。①・髙・﨑 などもそのまま保存します。受け取る側が CP932 の拡張の文字を読めるかは、相手の仕様で確かめてください。',
    '判定が外れても、中身は書き換わりません。「読み込む文字コード」を選び直せば、読み直します。',
  ],
  entries: {
    'csv-for-excel': {
      scene:
        '業務システムから出した UTF-8 の CSV を、客先の担当者が Excel のダブルクリックで開くと文字化けする、と言われたとき。BOM を付けた UTF-8 にして渡し直します。',
      example: {
        title: 'BOM の無い UTF-8 の CSV',
        input: UTF8_CSV,
        output: convert(UTF8_CSV, 'utf8', 'utf8-bom'),
        note: '変換後の先頭の EF BB BF が BOM です。4 バイト目から後ろは元のファイルと同じです。',
      },
      points: [
        'CSV の中身（列、引用符、カンマ）は読まずに、文字コードだけを変えます。列がずれている CSV は、ずれたまま保存されます。',
        '改行は最初「そのまま」です。Excel の側で改行をそろえたい事情があるときだけ、「改行」で CRLF を選んでください。',
      ],
    },
    'remove-bom': {
      scene:
        'Windows のメモ帳で保存した設定ファイルや CSV を Linux のバッチで読むと、1 行目の見出しだけが一致しない、と障害調査で分かったとき。先頭の BOM を取り除いて渡します。',
      example: {
        title: '先頭に BOM が 2 つ重なったファイル',
        input: DOUBLE_BOM,
        output: convert(DOUBLE_BOM, 'utf8-bom', 'utf8'),
        note: '取り除けるのは先頭の BOM 1 つだけです。2 つ目は文字（U+FEFF）として残るので、先頭が EF BB BF のままになります。',
      },
      points: [
        'BOM は画面の表示では見えません。「判定の結果」の文字コードが「UTF-8（BOM 付き）」なら、BOM があります。',
        'ツールで BOM を付けて保存し直すことを繰り返したファイルは、BOM が 2 つ以上重なっていることがあります。保存した後に、もう一度読み込んで判定を確かめてください。',
      ],
    },
    'to-crlf': {
      scene:
        '受け渡しの仕様に「改行は CRLF」とあるのに、Linux で作ったファイルや、手で直した行だけが LF になっていて、相手のチェックで差し戻されたとき。',
      example: {
        title: 'CRLF・LF・CR が混ざったファイル',
        input: MIXED_NEWLINE,
        output: convert(MIXED_NEWLINE, 'sjis', 'same', 'crlf'),
        note: '判定の「改行」の欄に、混ざっている種類が全部出ます。変換後は CRLF だけになります。',
      },
      points: [
        '文字コードは、読み込んだときに判定したものから変えません。Shift_JIS のファイルは Shift_JIS のままです。',
        '最後の行に改行が無いファイルに、改行を足すことはしません。最後の行の後ろにも改行が要る仕様なら、別に確かめてください。',
      ],
    },
    'to-lf': {
      scene:
        'Windows で書いたシェルスクリプトを Linux のサーバーに置いたら「/bin/bash^M: bad interpreter」で動かなかったとき。改行を LF にそろえて置き直します。',
      example: {
        title: 'CRLF のシェルスクリプト',
        input: SHELL,
        output: convert(SHELL, 'utf8-bom', 'same', 'lf'),
        note: '改行は LF になりますが、文字コードは「UTF-8（BOM 付き）」のままなので、先頭の EF BB BF が残ります。',
      },
      points: [
        'BOM 付きの UTF-8 のスクリプトは、改行をそろえても BOM が残り、1 行目の #! が読まれません。BOM も取るときは、「変換先の文字コード」を「UTF-8」に変えてから保存します。',
        '単独の CR（古い Mac の改行）も LF にそろえます。',
      ],
    },
  },
};
