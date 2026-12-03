// robots.txt。検索エンジンが読むのはドメインの直下に置いたものだけなので、
// サブフォルダ（/genba-tools/）で公開している間は効かない。独自ドメインに移したときに効く。
import type { APIRoute } from 'astro';
import { sitePath } from '../lib/paths';

export const GET: APIRoute = ({ site }) => {
  const lines = ['User-agent: *', 'Allow: /'];
  if (site) lines.push(`Sitemap: ${new URL(sitePath('/sitemap.xml'), site).href}`);
  return new Response(`${lines.join('\n')}\n`, { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
};
