---
sidebar:
  order: 5
---

# Global Privacy Control

Global Privacy Control (GPC) is a signal a browser sends to say that its user does not want their data sold or shared. This page says how each part of consent-kit treats it.

A browser with GPC enabled sends the request header `Sec-GPC: 1` and exposes `navigator.globalPrivacyControl === true` to scripts.

## The banner

The generated CookieConsent configuration always sets `respectGpc: true`. There is no registry field to turn it off.

With the signal set, CookieConsent treats the visitor as having refused: no consent category is accepted. Everything that follows from a refusal follows here too. Blocked script tags stay inert, embed placeholders stay in place, and the storage facade and the guard refuse writes that need consent.

Artefacts of purposes on other lawful bases are not affected. GPC is treated as a refusal of consent, not as an objection to processing on another basis. If you want a signal to mean more than that for your site, that is a decision to implement yourself.

## Receipts

CookieConsent fires neither of its consent events for a visitor it treats as refused because of GPC. The receipt sender listens to exactly those events, so **no receipt is sent** for such a visitor.

That is expected. The visitor made no choice in the banner, so there is no decision to record. The consequence for your record: the absence of a receipt for a browser does not mean nothing happened; it can also mean GPC.

## The audit

The audit has a check for it, `gpc-honoured` ("GPC honoured"). In a browser context that sends `Sec-GPC: 1` with every request and exposes `navigator.globalPrivacyControl === true`, it loads every audited page and clicks nothing. It fails for every consent-bound artefact that was used.

The check is about your site's behaviour under the signal, not only CookieConsent's. A script that you gate with your own logic instead of the generated tag has to honour the signal as well, or the check fails.

## What consent-kit does not do

- It does not read `Sec-GPC` on the server. The receipt handler does not look at the header, and nothing consent-kit generates runs on your server for page requests.
- It does not record that a visitor sent the signal.
- It takes no position on what GPC legally requires in a given jurisdiction. Treating it as a refusal of consent is the conservative reading the generated configuration implements.

## Next

- [How consent flows at runtime](runtime-consent-flow.md)
- [Audit reference](../reference/audit.md)
