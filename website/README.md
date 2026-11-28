# consent-kit — website

Built with [astro-project-site](https://github.com/pavelpascari/astro-project-site): a landing page, docs, a blog
and a gallery, from the repository's own files.

```bash
npm install
npm run dev            # http://localhost:4321
npm run build          # astro check + build into dist/ + docs:check
npm run deploy         # Cloudflare Workers (after `npx wrangler login`)
```

| file | what it is |
|---|---|
| `astro.config.mjs` | everything about the site: `projectSite({ ... })` |
| `../{README.md}` | mounted under `/docs/project/` (`externalDocs`) |
| `src/content/docs/docs/` | docs pages of the site itself, under `/docs/` |
| `src/content/blog/` | blog posts (`draft: true` ones are not published) |
| `src/content/gallery/` | one file per gallery item |
| `wrangler.jsonc`, `public/_headers` | Cloudflare Workers deploy |
