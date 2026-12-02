import type { ToolMeta } from './types';

// 専用の画面を持つツール。画面は src/tools/custom/ にあり、
// どの部品を使うかは src/components/ToolPage.astro の表で決める。
export const CUSTOM_TOOLS: readonly ToolMeta[] = [
  {
    slug: 'encoding',
    name: '文字コードの判定と変換',
    summary: 'Shift_JIS・UTF-8・BOM の有無を判定し、文字化けした CSV やテキストを別の文字コードで保存し直します。',
    category: 'text',
    entries: [
      {
        slug: 'sjis-to-utf8',
        title: 'Shift_JIS を UTF-8 に変換',
        summary: 'Shift_JIS のファイルを、BOM の無い UTF-8 で保存し直します。',
        preset: { to: 'utf8' },
      },
      {
        slug: 'utf8-to-sjis',
        title: 'UTF-8 を Shift_JIS に変換',
        summary: 'UTF-8 のファイルを Shift_JIS で保存し直します。Shift_JIS で表せない文字は、保存する前に知らせます。',
        preset: { to: 'sjis' },
      },
      {
        slug: 'csv-for-excel',
        title: 'Excel で文字化けしない CSV にする',
        summary: 'CSV を BOM 付きの UTF-8 で保存し直します。Excel でそのまま開いても文字化けしません。',
        preset: { to: 'utf8-bom' },
      },
      {
        slug: 'remove-bom',
        title: 'UTF-8 の BOM を取り除く',
        summary: 'BOM 付きの UTF-8 のファイルを、BOM の無い UTF-8 で保存し直します。',
        preset: { to: 'utf8' },
      },
      {
        slug: 'to-crlf',
        title: '改行コードを CRLF にそろえる',
        summary: '文字コードは変えずに、混ざった改行を Windows の CRLF にそろえます。',
        preset: { to: 'same', newline: 'crlf' },
      },
      {
        slug: 'to-lf',
        title: '改行コードを LF にそろえる',
        summary: '文字コードは変えずに、改行を Linux・macOS の LF にそろえます。',
        preset: { to: 'same', newline: 'lf' },
      },
    ],
  },
  {
    slug: 'masking',
    name: 'ログのマスキング',
    summary: 'IP アドレス・メールアドレス・キーなどを仮の値に置き換えます。対応表で元に戻せます。',
    category: 'ai',
    entries: [],
  },
  {
    slug: 'excel-to-markdown',
    name: 'Excel の表を Markdown に変換',
    summary: '設計書の表を Markdown にして、AI やレビューに渡しやすくします。',
    category: 'file',
    entries: [],
  },
];
