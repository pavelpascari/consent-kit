# @consent-kit/audit

The browser audit for consent-kit. It drives a running site with Playwright and checks what the site really does against `privacy.registry.yaml`: which cookies, storage keys, scripts, frames and requests appear before and after each banner decision, what the Content-Security-Policy blocks, whether each decision sends its consent receipt, and whether the data subject request form is reachable.

It is a separate package because it brings Playwright. Install it next to [`@consent-kit/cli`](https://www.npmjs.com/package/@consent-kit/cli), together with Chromium:

```sh
npm install --save-dev @consent-kit/cli @consent-kit/audit
npx playwright install chromium
npx consent-kit audit http://localhost:8080/
```

It also has a bin of its own, `consent-kit-audit`, and a programmatic API (`runAudit`, `renderReport`, `run`).

An audit that passes shows that the pages it visited behaved as declared during that run. It does not show that the registry is complete or that the site is lawful.

- [Audit reference](https://consent-kit.com/docs/manual/reference/audit/)
- [Run the audit in CI](https://consent-kit.com/docs/manual/guides/run-the-audit-in-ci/)

Requires Node.js 20 or newer. MIT licensed.
