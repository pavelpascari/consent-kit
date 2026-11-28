# @consent-kit/server

The receiving end of consent-kit's [consent receipts](https://consent-kit.com/docs/project/#consent-receipts). The banner POSTs one receipt per decision. This package checks the receipt against the policy the site was built from, replaces the consent id with a keyed hash and appends the receipt to storage. It also ships an adapter and a migration for Cloudflare D1.

- `createReceiptHandler(options)` returns `(request: Request) => Promise<Response>`. It is built on the Fetch API alone, with no framework and no Cloudflare import, so it runs in a Worker, in Deno, in Bun or in Node 20+.
- `ReceiptStore` is the storage interface. Its one method is `append`: no method changes or removes a receipt.
- `createD1ReceiptStore(env.DB)` is a `ReceiptStore` over D1, created by `migrations/0001_consent_receipts.sql`.

It also receives [data subject requests](https://consent-kit.com/docs/manual/concepts/subject-requests/). See [Data subject requests](#data-subject-requests) below.

A complete Worker, with `wrangler.toml` and the deploy steps, is in [`examples/cloudflare-receipts`](https://github.com/pavelpascari/consent-kit/tree/main/examples/cloudflare-receipts).

## Usage

```ts
import { createD1ReceiptStore, createReceiptHandler, type D1DatabaseLike } from '@consent-kit/server';
// Written by `consent-kit build` next to the site's other generated files.
import manifest from './consent.gen/receipts.manifest.gen.json';

interface Env {
  DB: D1DatabaseLike;
  RECEIPTS_HMAC_KEY?: string;
}

let handle: ((request: Request) => Promise<Response>) | undefined;

export default {
  fetch(request: Request, env: Env) {
    handle ??= createReceiptHandler({
      store: createD1ReceiptStore(env.DB),
      hmacKey: env.RECEIPTS_HMAC_KEY,
      allowedOrigins: ['https://www.example.com'],
      manifest,
    });
    return handle(request);
  },
};
```

| Option | |
| --- | --- |
| `store` | Where accepted receipts go. If `append` rejects, the answer is 503 and nothing is stored. |
| `hmacKey` | The key the consent id is hashed with. A string counts as its UTF-8 bytes, and it must be at least 32 bytes. Keep it in a secret (`wrangler secret put RECEIPTS_HMAC_KEY`), and keep a copy: receipts can only be found by consent id with the same key. |
| `allowedOrigins` | The site's origins, exactly as browsers send them in `Origin`, e.g. `https://www.example.com`. |
| `manifest` | The `receipts.manifest.gen.json` from `consent-kit build`. It is checked when the handler is created. An array of several manifests is also accepted, for example when one endpoint receives the receipts of several sites. |
| `path` | The path the handler answers. Default: the path of the manifest's `endpoint`. |
| `allowMissingOrigin` | Accept a POST without an `Origin` header. Default `false`. |
| `maxClockSkewMs` | How far the browser's timestamp may be from the server's clock. Default one day. |
| `maxSupersededAgeMs` | How long after a later release replaced it a policy is still accepted. Default unbounded. See [The manifest](#the-manifest). |
| `now`, `onStoreError` | The server's clock (default `new Date()`) and the store-failure report (default `console.error`, which never includes the receipt). |

`createReceiptHandler` throws straight away if the key is missing or shorter than 32 bytes, if a manifest is malformed, if two manifests disagree about a policy, or if an allowed origin is not an origin. A Worker built this way fails every request with a 500. It never accepts receipts it cannot store safely.

## The manifest

`consent-kit build` writes `receipts.manifest.gen.json`, but only when the registry declares `receipts.endpoint`:

```json
{
  "manifestVersion": 1,
  "endpoint": "/consent-receipts",
  "policies": [
    { "consentPurposes": { "analytics": 2, "media": 1 }, "otherPurposes": ["essential"], "policyHash": "…", "revision": 2, "supersededAt": null },
    { "consentPurposes": { "analytics": 2, "media": 1 }, "otherPurposes": ["essential"], "policyHash": "…", "revision": 2, "supersededAt": null },
    { "consentPurposes": { "analytics": 1, "media": 1 }, "otherPurposes": ["essential"], "policyHash": "…", "revision": 1, "supersededAt": "2026-06-01T00:00:00.000Z" }
  ]
}
```

The first policy belongs to the build: the hash, revision and purpose versions that its generated CookieConsent module sends. After it come all the released policies in the `history` of `privacy.lock.json`, newest first. That covers every policy a page could still be open or cached on. Releases that sent no receipts (an opt-out, or no `receipts` section) are left out. A receipt is checked against the versions of its own policy, so an old policy's receipt must carry the old versions, and a mix of one policy's hash and another's versions is refused.

A policy is its hash at a revision. The same registry released at two revisions is listed twice. A policy released twice at the same revision (a change that was later reverted) is listed once. If several manifests passed together list the same policy, its purposes must agree, or the handler refuses to start.

`supersededAt` is when the next release replaced the policy. It is `null` for the build's own policy, and for the latest release until this build is deployed, because nobody can tell when that will be. By default the handler ignores it: every listed policy is accepted for as long as it is listed. A receipt for a policy that was replaced long ago is unusual, since some page must have been open, or served from a cache, all that time. It is still harmless: the receipt names a real policy with that policy's own purposes, and the row keeps the policy hash, so the age is visible to anyone who reads it. Refusing it would lose a real decision. To refuse it anyway, set `maxSupersededAgeMs`, for example 30 days. A receipt for a policy replaced longer ago is then answered 422 `receipt/policy-superseded`.

The bound is an option of the receiving end and not a field of the registry. It says nothing to visitors and changes nothing in the documents, so it has no place in the policy hash or the diff.

Rebuild and redeploy the receiving end with every release of the registry, just as you do the site.

## What is checked

A receipt is stored only if every check passes. Anything else gets a 4xx answer and nothing is written.

| Check | Status, `error` |
| --- | --- |
| The path is the receipt path | 404 `request/not-found` |
| The method is `POST`. Other methods, `OPTIONS` included, get `Allow: POST`. | 405 `request/method-not-allowed` |
| `Origin` is present (see below) and in `allowedOrigins`. The literal `null` is never allowed. | 403 `request/origin-missing`, `request/origin-forbidden` |
| `Content-Type` is `text/plain` (what `sendBeacon` sends) or `application/json`. A charset, if given, is UTF-8. | 415 `request/unsupported-media-type` |
| The body is at most 4 KB. The stream is read up to that limit, whatever `Content-Length` says. | 413 `request/body-too-large` |
| The body is JSON in valid UTF-8 | 400 `request/invalid-json` |
| It has exactly the seven fields of a receipt, and each `accepted` / `rejected` entry has exactly `purpose` and `version` | 400 `receipt/unexpected-fields`, `receipt/invalid-purposes` |
| `consentId` has 1 to 128 URL-safe characters, `event` is `first` or `change`, `policyHash` is 64 lowercase hex digits, `revision` is a non-negative integer, each version is a positive integer | 400 `receipt/invalid-…` |
| `timestamp` is exactly what `toISOString()` writes and names a real date | 400 `receipt/invalid-timestamp` |
| `timestamp` is within `maxClockSkewMs` of the server's clock | 422 `receipt/timestamp-out-of-range` |
| `policyHash` and `revision` name a policy in the manifest | 422 `receipt/unknown-policy`, `receipt/revision-mismatch` |
| That policy was not replaced longer ago than `maxSupersededAgeMs` (unbounded by default) | 422 `receipt/policy-superseded` |
| Every purpose is a consent purpose of that policy, at that policy's version | 422 `receipt/unknown-purpose`, `receipt/not-consent-purpose`, `receipt/version-mismatch` |
| No purpose appears twice, or in both lists | 400 `receipt/duplicate-purpose`, `receipt/conflicting-purpose` |
| Together, `accepted` and `rejected` hold every consent purpose of that policy | 422 `receipt/missing-purpose` |
| The store accepted the row | 503 `server/store-failed` |

Success is 204 with no body. An error is `{"error": "<code>"}` and never echoes the input. Every answer carries `Cache-Control: no-store` and `Vary: Origin`.

The choices behind these checks:

- **Versions.** A version is valid only if it is the version that the receipt's own policy (`policyHash` + `revision`) gives the purpose. "Older" is not a property of a version on its own: an older version is accepted with the older release it came from, and the manifest lists every release. The current version paired with an old hash is a contradiction and is refused.
- **Missing purposes.** The browser always sends every consent purpose, each in one of the two lists. A receipt that leaves a purpose out proves nothing about it, so it is refused.
- **Policy hash.** The server knows only the hashes in its manifest, which the build derives from the registry. An unknown hash is refused, because storing a hash the server cannot vouch for would make the record claim a policy nobody can produce.
- **Timestamps.** The browser's clock is stored as the client's claim (`client_timestamp`). The server's clock (`received_at`) is the time of record. A receipt more than a day off is refused: the server cannot tell a broken clock from a replayed or fabricated body, and a row whose own two times contradict each other is weak proof. The banner fires the beacon as the decision is made, so honest receipts arrive within seconds. Set `maxClockSkewMs: Infinity` to store any well-formed timestamp.
- **Missing `Origin`.** Browsers send `Origin` with every `sendBeacon` and `fetch` POST, same-origin included. A request without one did not come from the banner, so it is refused by default. The check is no authentication, since a non-browser client can send any `Origin`. What it stops is other sites' pages posting into your record from visitors' browsers.
- **CORS.** A beacon is a no-CORS request with a CORS-safelisted type (`text/plain`), so it needs no preflight and its answer is never read. The `fetch` fallback (`keepalive`, same type) needs no preflight either. To let a cross-origin page read the answer, the handler sets `Access-Control-Allow-Origin` to the request's origin when that origin is allowed. It never sends `*` or `Allow-Credentials`, and it answers no preflight, because none is ever needed.

## What is stored

`migrations/0001_consent_receipts.sql` (apply it with `wrangler d1 migrations apply <DATABASE>`) creates one `STRICT` table:

| Column | |
| --- | --- |
| `id` | `INTEGER PRIMARY KEY AUTOINCREMENT`. Ids are never reused, even after rows are deleted. |
| `subject_hash` | HMAC-SHA-256(key, consentId) in lowercase hex. The consent id itself is never stored. |
| `event` | `first` or `change` |
| `accepted`, `rejected` | JSON arrays of `{"purpose", "version"}`, sorted by purpose. They can be queried with `json_each`. |
| `policy_hash`, `revision` | The policy the visitor decided on |
| `client_timestamp` | The browser's claim, ISO 8601 UTC |
| `received_at` | The server's clock, ISO 8601 UTC |

Indexes on `subject_hash` (for subject requests) and `received_at` (for retention). A trigger refuses every `UPDATE`. Nothing from the request beyond the receipt is stored: no IP address, user agent, headers, URL or raw body. CHECK constraints enforce the shape of the hashes, the event and the JSON columns.

The table is append-only. `DELETE` is left to the database on purpose, because the only two legitimate deletions are planned: a retention sweep (old rows, by `received_at`) and erasure on a subject request (one visitor's rows, found by hashing the consent id they present). Neither is built yet. Both need the same HMAC key, so keep it as long as the receipts. Rotating it makes older rows unreachable by consent id.

## Limits

- No rate limiting or bot filtering. Use Cloudflare's rate limiting rules or WAF on the route. The endpoint is unauthenticated by nature: anyone can send a well-formed receipt with a made-up consent id. The record proves what was received, not who sent it.
- JSON with duplicate keys is read the way `JSON.parse` reads it (the last key wins).
- No retries on either side. A receipt lost to a network error is not re-sent; the consent cookie in the browser still holds the decision.

## Data subject requests

`createSubjectRequestHandler(options)` answers the request form that `consent-kit build` generates, on the site's own domain. It takes a same-origin POST of `application/x-www-form-urlencoded`, up to 4 KB, and checks the email, the type, the details (at most 2000 characters) and a honeypot. It hashes the consent id in `cc_cookie` with the receipts' key, so the request joins that browser's receipts. It stores the request first and only then emails the controller's mailbox. Every answer is the same 303 to `<path>?request=<id>`. The complete reference is [the subject requests reference](https://consent-kit.com/docs/manual/reference/subject-requests/).

```ts
import { cloudflareEmailSender, createD1ReceiptStore, createD1SubjectRequestStore, createSubjectRequestHandler } from '@consent-kit/server';
import requestsManifest from './consent.gen/subject-requests.manifest.gen.json';

const handle = createSubjectRequestHandler({
  store: createD1SubjectRequestStore(env.DB),
  receipts: createD1ReceiptStore(env.DB),
  hmacKey: env.RECEIPTS_HMAC_KEY,
  allowedOrigins: ['https://www.example.com'],
  manifest: requestsManifest,
  notifySender: cloudflareEmailSender(env.PRIVACY_EMAIL),
  from: 'Privacy requests <requests@example.com>',
});
// fetch(request, env, ctx) { return handle(request, ctx); }   // emails after the answer
```

- **Failures.** A store failure is a 503 (`server/store-failed`): the visitor learns that the request was not received, and nothing is emailed. An email failure goes to `onEmailError` with the request id only. The request stays stored with `notifiedAt` empty, and `remindDueRequests` lists it every day until it is closed.
- **Confirmation** (only when the registry has `requesterEmail`). The link is signed with HMAC, valid for 7 days and used once. Opening it shows a page whose button POSTs the token back; only that POST, same-origin, confirms. Each address gets at most one email an hour, reserved atomically before sending, keyed by an HMAC of the address lowercased and without a `+tag`. All addresses together get at most `maxConfirmationsPerHour` (default 100). `onConfirmationCapReached` reports the cap without personal data. Rate rows are deleted once their hour is over. Put a Cloudflare rate-limiting rule in front of the route: this package stores no IP addresses.
- **Storage.** `SubjectRequestStore`, with `createMemorySubjectRequestStore` and `createD1SubjectRequestStore` over `migrations/0002_subject_requests.sql`. The table is STRICT, and its triggers keep a request's content fixed and a closed request untouched.
- **Tasks.** `remindDueRequests({ store, sender, manifest, from, withinDays: 7 })` and `sweepClosedRequests({ store, retention })` run from a Cron Trigger. `findReceipts` and `eraseReceipts` are for the person answering; no handler calls them.

### Email adapters

All of them use `fetch` or a Worker binding, and none of them logs a message, an address or a response body.

| Adapter | Verified against |
| --- | --- |
| `cloudflareEmailSender(env.SEND_EMAIL)`: the `send_email` binding's structured `send({ from, to, subject, text, replyTo })`, without MIME and without importing `cloudflare:email`. | <https://developers.cloudflare.com/email-service/api/send-emails/workers-api/>, <https://developers.cloudflare.com/email-service/configuration/send-bindings/>, <https://developers.cloudflare.com/email-routing/email-workers/send-email-workers/> (Email Sending public beta: <https://developers.cloudflare.com/changelog/post/2026-04-16-email-sending-public-beta/>) |
| `resendEmailSender({ apiKey })`: `POST https://api.resend.com/emails`, bearer key, `User-Agent` set, `{ from, to: [to], subject, text, reply_to }`. | <https://resend.com/docs/api-reference/emails/send-email> |
| `postmarkEmailSender({ serverToken })`: `POST https://api.postmarkapp.com/email`, `X-Postmark-Server-Token`, `{ From, To, Subject, TextBody, ReplyTo, MessageStream }`, success only with `ErrorCode: 0`. | <https://postmarkapp.com/developer/api/email-api> |

These were checked against the official pages in November 2026, and the tests assert the exact request each adapter sends. Not verified: the JSON shape of Resend's error body (the adapter reads only the status), and delivery through the structured binding call under local `wrangler dev`.
