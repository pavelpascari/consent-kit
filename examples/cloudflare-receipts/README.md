# Example: consent receipts on Cloudflare Workers and D1

A Worker that receives the consent receipts of [`examples/static-site`](../static-site) and appends them to a D1 database, using [`@consent-kit/server`](../../packages/server).

| File | |
| --- | --- |
| `src/worker.ts` | The Worker: `export default { fetch }` around `createReceiptHandler` and `createD1ReceiptStore`. |
| `wrangler.toml` | The D1 binding `DB` (placeholder database id), the allowed origins and the route, commented out. |
| `migrations/0001_consent_receipts.sql` | The table, a copy of the one `@consent-kit/server` ships. A test keeps the two identical. |
| `consent.gen/` | Written by `pnpm generate` (`consent-kit build` on the static site's registry) and git-ignored. The Worker imports `receipts.manifest.gen.json` from here. |

The Worker should sit on the site's own zone, at the path of `receipts.endpoint`. The endpoint then stays site-relative, the site's `connect-src 'self'` already allows it, and the beacon is same-origin. An endpoint on another host works too. Declare it in the registry as an `endpoint` artefact (see the root README) and list the site's origin in `ALLOWED_ORIGINS`.

## Run it locally

```sh
pnpm install
echo "RECEIPTS_HMAC_KEY=$(openssl rand -base64 48)" > .dev.vars   # git-ignored
pnpm dev        # generate, apply the migration to a local D1, then wrangler dev
```

`wrangler dev` keeps the local database in `.wrangler/`. Nothing in this step talks to Cloudflare. Inspect the database with:

```sh
pnpm exec wrangler d1 execute DB --local --command "SELECT * FROM consent_receipts"
```

`packages/server/test/worker.test.ts` does all of this automatically. It applies the migration with `wrangler d1 migrations apply --local`, runs this Worker in workerd, sends receipts from Chromium through the static site's generated CookieConsent module, and reads the rows back through D1.

## Deploy

These steps create real Cloudflare resources in your account. Run them yourself; nothing in this repository runs them.

1. Log in: `pnpm exec wrangler login`.
2. Create the database: `pnpm exec wrangler d1 create consent-receipts`. Copy the `database_id` it prints into `wrangler.toml`, replacing the placeholder.
3. Set the HMAC key, which is at least 32 bytes and never goes into `wrangler.toml`:
   ```sh
   openssl rand -base64 48                            # keep it in your password manager
   pnpm exec wrangler secret put RECEIPTS_HMAC_KEY    # paste it when asked
   ```
   Keep that copy. Requests from visitors about their receipts (access, erasure) find them by hashing the visitor's consent id with this key, so a lost or rotated key makes the existing receipts unreachable by consent id.
4. Set `ALLOWED_ORIGINS` in `wrangler.toml` to the site's origins, and uncomment `routes` with the site's host and zone.
5. Apply the migration and deploy: `pnpm run deploy` (`pnpm deploy` alone is a pnpm command of its own). That runs `generate`, `wrangler d1 migrations apply DB --remote` and `wrangler deploy`.
6. Check that a bad request is refused (`403 {"error":"request/origin-missing"}`):
   ```sh
   curl -i -X POST https://www.example.com/consent-receipts -H 'Content-Type: text/plain' -d '{}'
   ```

After every release of the registry, run `pnpm run deploy` again. The new manifest accepts the new policy, plus the released one while the registry still differs from it.

Rate limiting is not part of the Worker. Add a rate limiting rule for the route in the Cloudflare dashboard.
