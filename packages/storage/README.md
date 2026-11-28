# @consent-kit/storage

A typed, consent-aware facade over cookies, `localStorage`, `sessionStorage` and IndexedDB, for the browser. Every key is declared in the registry with its purpose; the facade refuses a write whose purpose the visitor has not accepted, and `clearUnconsented()` removes what a withdrawal no longer allows.

`consent-kit build` generates `storage.gen.ts` for your registry, which imports this package, so it ends up in your browser bundle:

```sh
npm install @consent-kit/storage
```

It also exports `syncEmbeds`, which activates consent-gated iframe placeholders, `installConsentReceipts`, which the generated CookieConsent module calls to send consent receipts, and the code generator for the storage module (`renderStorageModule`).

- [Runtime API: the storage facade](https://consent-kit.com/docs/manual/reference/runtime-api/#the-storage-facade)
- [Migrate raw storage calls to the facade](https://consent-kit.com/docs/manual/guides/migrate-to-the-storage-facade/)

MIT licensed.
