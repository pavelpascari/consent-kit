/**
 * A Cloudflare Worker that receives the static site's consent receipts and data subject
 * requests, and keeps both in D1.
 *
 * The manifests are what `consent-kit build` writes next to the site's other generated files
 * (`pnpm generate` builds them from examples/static-site/privacy.registry.yaml). Rebuild and
 * redeploy the Worker with every release of the registry, as the site itself is.
 *
 *  - `receipts.endpoint` (`/consent-receipts`): the consent receipts.
 *  - `subjectRequests.endpoint` (`/privacy/requests`): the request form posts here; GET serves
 *    the generated pages. Every request is emailed to the controller's mailbox through the
 *    `send_email` binding.
 *  - The Cron Trigger: one reminder email of the requests due within 7 days or overdue, and
 *    deleting the closed requests past their retention.
 */
import {
  cloudflareEmailSender,
  createD1ReceiptStore,
  createD1SubjectRequestStore,
  createReceiptHandler,
  createSubjectRequestHandler,
  remindDueRequests,
  resendEmailSender,
  sweepClosedRequests,
  type D1DatabaseLike,
  type SendEmailBindingLike,
  type WaitUntil,
} from '@consent-kit/server';
import manifest from '../consent.gen/receipts.manifest.gen.json';
import requestsManifest from '../consent.gen/subject-requests.manifest.gen.json';

export interface Env {
  /** The D1 binding of wrangler.toml, migrated with migrations/0001 and 0002. */
  DB: D1DatabaseLike;
  /** The HMAC key consent ids (and request addresses) are hashed with: `wrangler secret put RECEIPTS_HMAC_KEY`. */
  RECEIPTS_HMAC_KEY?: string;
  /** The site's origins, comma-separated (`[vars]` in wrangler.toml). */
  ALLOWED_ORIGINS?: string;
  /** The `send_email` binding that reaches the controller's mailbox (`subjectRequests.notify`). */
  PRIVACY_EMAIL: SendEmailBindingLike;
  /** The From of the emails, on a domain set up for Cloudflare Email Service (`[vars]`). */
  REQUESTS_FROM?: string;
  /** Only with `subjectRequests.requesterEmail: { processor: resend }`: `wrangler secret put RESEND_API_KEY`. */
  RESEND_API_KEY?: string;
}

type Handler = (request: Request, context?: WaitUntil) => Promise<Response>;
let cached: { env: Env; receipts: Handler; requests: Handler } | undefined;

/** One pair of handlers per isolate. They throw on a missing or short key, so every request fails with a 500. */
function handlersFor(env: Env): { receipts: Handler; requests: Handler } {
  if (cached?.env !== env) {
    const allowedOrigins = (env.ALLOWED_ORIGINS ?? '').split(',').map((origin) => origin.trim()).filter((origin) => origin !== '');
    const receipts = createD1ReceiptStore(env.DB);
    cached = {
      env,
      receipts: createReceiptHandler({ store: receipts, hmacKey: env.RECEIPTS_HMAC_KEY, allowedOrigins, manifest }),
      requests: createSubjectRequestHandler({
        store: createD1SubjectRequestStore(env.DB),
        receipts,
        hmacKey: env.RECEIPTS_HMAC_KEY,
        allowedOrigins,
        manifest: requestsManifest,
        notifySender: cloudflareEmailSender(env.PRIVACY_EMAIL),
        from: env.REQUESTS_FROM ?? '',
        requesterSender: env.RESEND_API_KEY === undefined ? undefined : resendEmailSender({ apiKey: env.RESEND_API_KEY }),
      }),
    };
  }
  return cached;
}

export default {
  fetch(request: Request, env: Env, context: WaitUntil): Promise<Response> {
    const handlers = handlersFor(env);
    return new URL(request.url).pathname === requestsManifest.endpoint ? handlers.requests(request, context) : handlers.receipts(request);
  },

  async scheduled(_controller: unknown, env: Env): Promise<void> {
    const store = createD1SubjectRequestStore(env.DB);
    await sweepClosedRequests({ store, retention: requestsManifest.retention });
    await remindDueRequests({ store, sender: cloudflareEmailSender(env.PRIVACY_EMAIL), manifest: requestsManifest, from: env.REQUESTS_FROM ?? '' });
  },
};
