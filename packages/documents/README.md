# @consent-kit/documents

Generates privacy documents from a consent-kit registry: the privacy policy, the cookie table, the record of processing activities (Art. 30 GDPR), the processor list, field notices, an imprint (§ 5 DDG) and a changelog entry, in English and German, from a phrase library.

**Every phrase is an unreviewed draft** until a lawyer's review of exactly that text is on record. As shipped, no phrase has a review on record, and every generated document says so visibly. This is tooling, not legal advice.

Most projects run it through [`@consent-kit/cli`](https://www.npmjs.com/package/@consent-kit/cli) as `consent-kit docs`. To call it from your own tooling:

```sh
npm install --save-dev @consent-kit/documents
```

Exports include `generateDocuments`, `changelogEntry`, `PHRASES` and `PHRASE_REVIEWS`.

- [Documents and phrase review](https://consent-kit.com/docs/manual/concepts/documents-and-phrase-review/)
- [Documents reference](https://consent-kit.com/docs/manual/reference/documents/)
- [Record a legal review](https://consent-kit.com/docs/manual/guides/record-a-legal-review/)

MIT licensed.
