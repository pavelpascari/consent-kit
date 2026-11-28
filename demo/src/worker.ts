/**
 * The demo's Worker. One deployment answers two hostnames:
 *
 *  - demo.consent-kit.com: the recipe notebook, served from the static assets in `dist/`
 *    with the response headers of `dist/_headers` (the Content-Security-Policy that
 *    `consent-kit build` generates from privacy.registry.yaml).
 *  - vendor.consent-kit.com: the two fictional vendors, Acme Stats and Acme Video. A
 *    different origin, so the browser, the Content-Security-Policy and the guard treat
 *    them as a real third party. Their files live in `dist/_vendor/` and are never
 *    served on the demo's own hostname.
 *
 * The vendor is recognised by hostname: `VENDOR_HOSTNAME` (wrangler.jsonc `vars`). The
 * `dev` environment of wrangler.jsonc sets it to 127.0.0.1, so that under `npm run dev`
 * http://localhost:8788 is the demo and http://127.0.0.1:8788 the vendor. (That
 * environment also drops the routes: with routes, `wrangler dev` rewrites every request's
 * Host to the first route, and the Worker could not tell the two apart.)
 *
 * Room to grow: a playground page that previews a banner config (posted to it with
 * postMessage) would be one more static page in `dist/`, or one more entry in
 * `demoRoutes` below if it needs code. Nothing of that exists yet.
 */

interface Env {
  ASSETS: { fetch(request: Request): Promise<Response> };
  /** Hostname the fictional vendors answer on, e.g. "vendor.consent-kit.com". */
  VENDOR_HOSTNAME: string;
  /** "on" in the `dev` environment only: enables `?simulate=injected-script` (see simulateInjection). */
  DEV_SIMULATIONS?: string;
}

/** The vendor's paths and the asset file behind each. */
const VENDOR_FILES: Record<string, { file: string; type: string }> = {
  '/stats.js': { file: '/_vendor/stats.js', type: 'text/javascript; charset=utf-8' },
  '/player': { file: '/_vendor/player.html', type: 'text/html; charset=utf-8' },
  '/player.css': { file: '/_vendor/player.css', type: 'text/css; charset=utf-8' },
};

/** Paths of the demo's hostname that are answered by code rather than by a static file. */
const demoRoutes: Record<string, (request: Request, env: Env) => Promise<Response> | Response> = {};

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.hostname === env.VENDOR_HOSTNAME) return vendor(request, env, url);

    // The vendor's files are not part of the demo's own origin.
    if (url.pathname === '/_vendor' || url.pathname.startsWith('/_vendor/')) return notFound();
    const route = demoRoutes[url.pathname];
    if (route !== undefined) return route(request, env);
    const response = noTransform(await env.ASSETS.fetch(request));
    if (env.DEV_SIMULATIONS === 'on' && url.searchParams.get('simulate') === 'injected-script') return simulateInjection(response);
    return response;
  },
};

/**
 * Development only: adds to the page what Cloudflare's Web Analytics injects into HTML for
 * some visitors, a module script from static.cloudflareinsights.com, the way it does it (just
 * before </body>). The demo must report it as an environmental finding, apart from the guided
 * path. `npm run check:live` and the screenshots use it; production never sets DEV_SIMULATIONS.
 */
const INJECTED_SNIPPET =
  '<script defer type="module" src="https://static.cloudflareinsights.com/beacon.min.js/vcd15cbe7772f49c399c6a5babf22c1241717689176015" ' +
  'data-cf-beacon=\'{"token":"0123456789abcdef0123456789abcdef"}\' crossorigin="anonymous"></script>';

async function simulateInjection(response: Response): Promise<Response> {
  if (!(response.headers.get('Content-Type') ?? '').startsWith('text/html')) return response;
  const html = (await response.text()).replace('</body>', `${INJECTED_SNIPPET}</body>`);
  const headers = new Headers(response.headers);
  headers.delete('Content-Length');
  headers.delete('ETag');
  return new Response(html, { status: response.status, headers });
}

/**
 * The demo's pages must reach the browser exactly as built. Cloudflare's zone-level Web
 * Analytics injects its beacon script (static.cloudflareinsights.com) into HTML responses
 * for some visitors; that script is undeclared, so the guard flags it and the demo would
 * show a finding nobody made. Cloudflare leaves a response alone when its Cache-Control
 * says `no-transform`. The rest keeps the static assets' default: revalidate every time.
 */
const HTML_CACHE_CONTROL = 'public, max-age=0, must-revalidate, no-transform';

function noTransform(response: Response): Response {
  // A 304 revalidation carries no Content-Type; it refreshes the cached page's headers, so it gets the same.
  const html = (response.headers.get('Content-Type') ?? '').toLowerCase().startsWith('text/html');
  if (!html && response.status !== 304) return response;
  const headers = new Headers(response.headers);
  headers.set('Cache-Control', HTML_CACHE_CONTROL);
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

async function vendor(request: Request, env: Env, url: URL): Promise<Response> {
  // Acme Stats' beacon endpoint. It reads nothing and stores nothing.
  if (url.pathname === '/collect') {
    if (request.method !== 'POST') return new Response(null, { status: 405, headers: { Allow: 'POST' } });
    return new Response(null, { status: 204, headers: vendorHeaders() });
  }
  const entry = VENDOR_FILES[url.pathname];
  if (entry === undefined || (request.method !== 'GET' && request.method !== 'HEAD')) return notFound();

  const asset = await env.ASSETS.fetch(new Request(new URL(entry.file, url), { method: request.method }));
  if (!asset.ok) return notFound();
  // A fresh set of headers: the demo's own Content-Security-Policy (from _headers) must not
  // follow the vendor's files, and the player page gets a policy of its own.
  const headers = vendorHeaders();
  headers.set('Content-Type', entry.type);
  if (url.pathname === '/player') {
    // Like a real video host, the player may be embedded anywhere: no frame-ancestors.
    headers.set('Content-Security-Policy', "default-src 'none'; style-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'");
  }
  return new Response(asset.body, { status: 200, headers });
}

function vendorHeaders(): Headers {
  return new Headers({
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    // The vendor's files are used cross-origin on purpose.
    'Cross-Origin-Resource-Policy': 'cross-origin',
    'Access-Control-Allow-Origin': '*',
  });
}

function notFound(): Response {
  return new Response('Not found\n', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
}
