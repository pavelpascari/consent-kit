// Inserts the beta notice (src/components/beta/notice.ts) above <main> on the template's own pages: the landing
// page, the playground and the blog. Docs pages get it from Starlight's Banner slot instead, and have a different
// <main>, so they are left alone here. Runs at build time for every prerendered page, and in `astro dev`.
import { defineMiddleware } from 'astro:middleware';
import { BETA_NOTICE_HTML } from './components/beta/notice';

const MAIN = '<main id="main" tabindex="-1">';

export const onRequest = defineMiddleware(async (_context, next) => {
  const response = await next();
  if (!response.headers.get('content-type')?.includes('text/html')) return response;
  const html = await response.text();
  if (!html.includes(MAIN)) return new Response(html, response);
  return new Response(html.replace(MAIN, `${BETA_NOTICE_HTML}${MAIN}`), response);
});
