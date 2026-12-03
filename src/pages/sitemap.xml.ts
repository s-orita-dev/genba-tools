// サイトマップ。登録簿から作るので、ページを足したり減らしたりしても食い違わない。
import type { APIRoute } from 'astro';
import { sitePath } from '../lib/paths';
import { TOOLS } from '../tools/registry';

// 公開先が決まっていない手元のビルドでは、開発サーバーの URL で出す。
const LOCAL_SITE = 'http://localhost:4321';

function escapeXml(text: string): string {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
}

export const GET: APIRoute = ({ site }) => {
  const paths = [
    '/',
    ...TOOLS.flatMap((tool) => [
      `/tools/${tool.slug}/`,
      ...tool.entries.map((entry) => `/tools/${tool.slug}/${entry.slug}/`),
    ]),
  ];
  const urls = paths.map((path) => new URL(sitePath(path), site ?? LOCAL_SITE).href);
  const body = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...urls.map((url) => `  <url><loc>${escapeXml(url)}</loc></url>`),
    '</urlset>',
    '',
  ].join('\n');
  return new Response(body, { headers: { 'Content-Type': 'application/xml; charset=utf-8' } });
};
