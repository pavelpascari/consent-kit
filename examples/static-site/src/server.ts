/**
 * Two tiny static servers on separate origins: the site (which also takes consent
 * receipts and data subject requests), and the fake vendors.
 * Used by `pnpm start` and by the audit's browser tests. node:http only.
 *
 * Both bind to 127.0.0.1. The site is addressed as http://localhost:<port> and
 * the vendors as http://127.0.0.1:<port>: different hosts, so the browser treats
 * the vendors as a genuine third party (separate cookie jar, cross-origin frames).
 */
import { existsSync, readFileSync, statSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  createMemorySubjectRequestStore,
  createSubjectRequestHandler,
  type EmailMessage,
  type SubjectRequestRecord,
} from '@consent-kit/server';

export const DEFAULT_SITE_PORT = 4173;
export const DEFAULT_VENDOR_PORT = 4174;
export const VENDOR_HOST = '127.0.0.1';
export const SITE_HOST = 'localhost';

const here = fileURLToPath(new URL('.', import.meta.url));
export const DEFAULT_SITE_ROOT = resolve(here, '../dist');
export const DEFAULT_VENDOR_ROOT = resolve(here, '../vendor');
export const DEFAULT_GEN_DIR = resolve(here, 'consent.gen');

const CONTENT_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
};

export interface RunningServer {
  /** e.g. "http://localhost:4173" (no trailing slash). */
  origin: string;
  port: number;
  close(): Promise<void>;
}

/** Where the site answers consent receipts: `receipts.endpoint` in privacy.registry.yaml. */
export const RECEIPTS_PATH = '/consent-receipts';

/** Where the site answers data subject requests: `subjectRequests.endpoint` in privacy.registry.yaml. */
export const REQUESTS_PATH = '/privacy/requests';

/**
 * The HMAC key of this example. Not a secret: a real site keeps its key in a secret and uses
 * the same one as its consent receipts.
 */
const EXAMPLE_HMAC_KEY = 'the static-site example key, not a secret, 32+ bytes';

export interface SiteServer extends RunningServer {
  /** The body of every consent receipt POSTed to `RECEIPTS_PATH`, in order. */
  receipts: string[];
  /** Every data subject request received, as stored (in memory). */
  requests: readonly SubjectRequestRecord[];
  /** Every email the request handler sent (to privacy@…), in memory: nothing leaves the machine. */
  emails: EmailMessage[];
}

export interface VendorServer extends RunningServer {
  /** Every request the fake vendors received, in order: "GET /analytics.js", "POST /collect", … */
  hits: string[];
}

export interface SiteServerOptions {
  /** The built site (`dist/`). Its `_headers` file is applied to every response. */
  root?: string;
  /** 0 picks a free port. */
  port?: number;
  /** Where `consent-kit build` wrote `subject-requests.manifest.gen.json`. Default `src/consent.gen/`. */
  genDir?: string;
}

export interface VendorServerOptions {
  /** Directory holding analytics.js and embed.html. */
  root?: string;
  port?: number;
}

/**
 * Parses the Netlify / Cloudflare Pages `_headers` format: a path line, then
 * indented `Name: value` lines. Only `/*` and exact paths are supported.
 */
export function parseHeadersFile(text: string): { path: string; headers: Record<string, string> }[] {
  const blocks: { path: string; headers: Record<string, string> }[] = [];
  for (const line of text.split('\n')) {
    if (line.trim() === '' || line.trimStart().startsWith('#')) continue;
    if (!/^\s/.test(line)) {
      blocks.push({ path: line.trim(), headers: {} });
      continue;
    }
    const separator = line.indexOf(':');
    const block = blocks[blocks.length - 1];
    if (separator === -1 || !block) continue;
    block.headers[line.slice(0, separator).trim()] = line.slice(separator + 1).trim();
  }
  return blocks;
}

function headersFor(root: string, pathname: string): Record<string, string> {
  const file = join(root, '_headers');
  if (!existsSync(file)) return {};
  const out: Record<string, string> = {};
  for (const block of parseHeadersFile(readFileSync(file, 'utf8'))) {
    if (block.path === '/*' || block.path === pathname) Object.assign(out, block.headers);
  }
  return out;
}

/** The file for a request path, or null when it is outside `root` or missing. */
function resolveFile(root: string, pathname: string): string | null {
  const relative = normalize(decodeURIComponent(pathname)).replace(/^[/\\]+/, '');
  const file = resolve(root, relative === '' ? 'index.html' : relative);
  if (file !== root && !file.startsWith(root + sep)) return null;
  if (!existsSync(file) || !statSync(file).isFile()) return null;
  return file;
}

function sendFile(response: ServerResponse, file: string, headers: Record<string, string> = {}): void {
  response.writeHead(200, {
    'Content-Type': CONTENT_TYPES[extname(file)] ?? 'application/octet-stream',
    'Cache-Control': 'no-store',
    ...headers,
  });
  response.end(readFileSync(file));
}

function notFound(response: ServerResponse, headers: Record<string, string> = {}): void {
  response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', ...headers });
  response.end('Not found\n');
}

function listen(server: Server, port: number, host: string): Promise<RunningServer> {
  return new Promise((resolvePromise, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      const actual = (server.address() as AddressInfo).port;
      resolvePromise({
        origin: `http://${host}:${actual}`,
        port: actual,
        close: () =>
          new Promise<void>((done) => {
            server.close(() => done());
            server.closeAllConnections();
          }),
      });
    });
  });
}

/**
 * Serves the built site, with the real response headers from its `_headers` file, and
 * answers consent receipts: `POST /consent-receipts` is kept in `receipts` and answered 204.
 * A real endpoint would hash the receipt's `consentId` and store it; this one only collects.
 */
export async function startSiteServer(options: SiteServerOptions = {}): Promise<SiteServer> {
  const root = resolve(options.root ?? DEFAULT_SITE_ROOT);
  const receipts: string[] = [];
  const emails: EmailMessage[] = [];
  const store = createMemorySubjectRequestStore();
  const manifestFile = join(resolve(options.genDir ?? DEFAULT_GEN_DIR), 'subject-requests.manifest.gen.json');
  let handleRequest: ((request: Request) => Promise<Response>) | undefined;
  const server = createServer((request: IncomingMessage, response: ServerResponse) => {
    const { pathname } = new URL(request.url ?? '/', 'http://site.invalid');
    const headers = headersFor(root, pathname);
    if (pathname === REQUESTS_PATH && handleRequest !== undefined) {
      void answerWithFetch(request, response, `http://${SITE_HOST}:${(server.address() as AddressInfo).port}`, handleRequest);
      return;
    }
    if (request.method === 'POST' && pathname === RECEIPTS_PATH) {
      let body = '';
      request.setEncoding('utf8');
      request.on('data', (chunk: string) => (body += chunk));
      request.on('end', () => {
        receipts.push(body);
        response.writeHead(204, headers);
        response.end();
      });
      return;
    }
    const file = pathname === '/_headers' ? null : resolveFile(root, pathname);
    if (file) sendFile(response, file, headers);
    else notFound(response, headers);
  });
  const running = await listen(server, options.port ?? DEFAULT_SITE_PORT, SITE_HOST);
  if (existsSync(manifestFile)) {
    // The real handler of @consent-kit/server, with an in-memory store and outbox.
    handleRequest = createSubjectRequestHandler({
      store,
      hmacKey: EXAMPLE_HMAC_KEY,
      allowedOrigins: [running.origin],
      manifest: JSON.parse(readFileSync(manifestFile, 'utf8')) as unknown,
      notifySender: { send: async (message) => void emails.push(message) },
      from: 'Static site example <requests@static-site.example>',
      onEmailError: () => undefined,
    });
  }
  return { ...running, receipts, requests: store.requests, emails };
}

/** Hands a node:http request to a Fetch API handler and writes its answer back. */
async function answerWithFetch(request: IncomingMessage, response: ServerResponse, origin: string, handle: (request: Request) => Promise<Response>): Promise<void> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  const headers = new Headers();
  for (const [name, value] of Object.entries(request.headers)) if (typeof value === 'string') headers.set(name, value);
  const method = request.method ?? 'GET';
  const answer = await handle(new Request(new URL(request.url ?? '/', origin), { method, headers, body: method === 'GET' || method === 'HEAD' ? undefined : Buffer.concat(chunks) }));
  response.writeHead(answer.status, Object.fromEntries(answer.headers.entries()));
  response.end(Buffer.from(await answer.arrayBuffer()));
}

/**
 * The fake vendors: `GET /analytics.js` (Acme Analytics' tag), `POST /collect`
 * (its beacon endpoint, answers 204) and `GET /embed` (Acme Video's player page).
 */
export async function startVendorServer(options: VendorServerOptions = {}): Promise<VendorServer> {
  const root = resolve(options.root ?? DEFAULT_VENDOR_ROOT);
  const hits: string[] = [];
  const server = createServer((request: IncomingMessage, response: ServerResponse) => {
    const { pathname } = new URL(request.url ?? '/', 'http://vendor.invalid');
    hits.push(`${request.method ?? 'GET'} ${pathname}`);
    const cors = { 'Access-Control-Allow-Origin': '*' };
    if (pathname === '/collect') {
      request.resume();
      response.writeHead(204, cors);
      response.end();
      return;
    }
    const file = resolveFile(root, pathname === '/embed' ? '/embed.html' : pathname);
    if (file) sendFile(response, file, cors);
    else notFound(response, cors);
  });
  const running = await listen(server, options.port ?? DEFAULT_VENDOR_PORT, VENDOR_HOST);
  return { ...running, hits };
}
