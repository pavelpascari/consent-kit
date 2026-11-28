/**
 * A Cloudflare Worker that receives consent receipts and appends them to D1.
 *
 * The manifest is what `consent-kit build` writes next to the site's other generated files
 * (`pnpm generate` builds it from examples/static-site/privacy.registry.yaml). Rebuild and
 * redeploy the Worker with every release of the registry, as the site itself is.
 */
import { createD1ReceiptStore, createReceiptHandler, type D1DatabaseLike } from '@consent-kit/server';
import manifest from '../consent.gen/receipts.manifest.gen.json';

export interface Env {
  /** The D1 binding of wrangler.toml, migrated with migrations/0001_consent_receipts.sql. */
  DB: D1DatabaseLike;
  /** The HMAC key consent ids are hashed with: `wrangler secret put RECEIPTS_HMAC_KEY`. */
  RECEIPTS_HMAC_KEY?: string;
  /** The site's origins, comma-separated (`[vars]` in wrangler.toml). */
  ALLOWED_ORIGINS?: string;
}

type Handler = (request: Request) => Promise<Response>;
let cached: { env: Env; handle: Handler } | undefined;

/** One handler per isolate. It throws on a missing or short key, so every request fails with a 500. */
function handlerFor(env: Env): Handler {
  if (cached?.env !== env) {
    const handle = createReceiptHandler({
      store: createD1ReceiptStore(env.DB),
      hmacKey: env.RECEIPTS_HMAC_KEY,
      allowedOrigins: (env.ALLOWED_ORIGINS ?? '').split(',').map((origin) => origin.trim()).filter((origin) => origin !== ''),
      manifest,
    });
    cached = { env, handle };
  }
  return cached.handle;
}

export default {
  fetch(request: Request, env: Env): Promise<Response> {
    return handlerFor(env)(request);
  },
};
