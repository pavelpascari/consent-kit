import { policySnapshot, receiptManifest, receiptSettings, releasedPolicy, type ReleasedPolicy } from '@consent-kit/compiler';
import { consentReceipt, sendConsentReceipt } from '@consent-kit/storage';
import { describe, expect, it } from 'vitest';
import { fixtureRegistry } from '../../compiler/src/testing/fixture.ts';
import { createMemoryReceiptStore, createReceiptHandler, parseReceiptManifest } from './index.ts';

// What the compiler writes and what the browser sends, against what this package accepts.
const SITE = 'https://www.example.com';
type Registry = ReturnType<typeof fixtureRegistry>;

/** Two releases before the fixture: analytics at version 1, then a wording change at version 1 too. */
function history(): ReleasedPolicy[] {
  const release = (edit: (registry: Registry) => void, revision: number, releasedAt: string) => {
    const registry = fixtureRegistry();
    (registry.purposes[1] as { version: number }).version = 1;
    edit(registry);
    return releasedPolicy(registry, { policyHash: policySnapshot(registry).hash, revision, releasedAt });
  };
  return [
    release((r) => (r.controller.name = 'First name'), 1, '2026-01-01T00:00:00.000Z'),
    release(() => undefined, 2, '2026-02-01T00:00:00.000Z'),
  ];
}

describe('the build and the browser agree with the handler', () => {
  it('parses the manifest consent-kit build writes, including every released policy', () => {
    const registry = fixtureRegistry();
    const manifest = receiptManifest(registry, { revision: 3, history: history() });
    expect(manifest?.policies).toHaveLength(3);
    expect(parseReceiptManifest(JSON.parse(JSON.stringify(manifest)))).toEqual(manifest);
  });

  it('accepts a receipt for each policy of the history with that policy’s versions, and refuses them mixed', async () => {
    const registry = fixtureRegistry();
    const releases = history();
    const store = createMemoryReceiptStore();
    const handler = createReceiptHandler({ store, hmacKey: 'k'.repeat(32), allowedOrigins: [SITE], manifest: receiptManifest(registry, { revision: 3, history: releases }) });
    const send = async (receipt: object) =>
      (await handler(new Request(`${SITE}/consent-receipts`, { method: 'POST', headers: { Origin: SITE, 'Content-Type': 'text/plain' }, body: JSON.stringify(receipt) }))).status;
    const receiptFor = (policy: { policyHash: string; revision: number; consentPurposes: Record<string, number> }, versions = policy.consentPurposes) => ({
      consentId: 'abc',
      event: 'first',
      accepted: Object.entries(versions).map(([purpose, version]) => ({ purpose, version })),
      rejected: [],
      policyHash: policy.policyHash,
      revision: policy.revision,
      timestamp: new Date().toISOString(),
    });
    const current = { policyHash: policySnapshot(registry).hash, revision: 3, consentPurposes: { analytics: 2, marketing: 1 } };
    for (const policy of [current, ...releases]) expect(await send(receiptFor(policy))).toBe(204);
    expect(store.receipts.map((receipt) => receipt.accepted.find((p) => p.purpose === 'analytics')?.version)).toEqual([2, 1, 1]);

    // The first release's hash with the current versions, and the current hash with the old ones.
    const [first] = releases as [ReleasedPolicy, ReleasedPolicy];
    expect(await send(receiptFor(first, current.consentPurposes))).toBe(422);
    expect(await send(receiptFor(current, first.consentPurposes))).toBe(422);
    // The first release's hash at the current revision.
    expect(await send(receiptFor({ ...first, revision: 3 }))).toBe(422);
    expect(store.receipts).toHaveLength(3);
  });

  it('accepts every receipt the storage package builds for that registry, sent the way it sends them', async () => {
    const registry = fixtureRegistry();
    const settings = receiptSettings(registry, { revision: 2 });
    if (settings === undefined) throw new Error('the fixture declares a receipt endpoint');
    const store = createMemoryReceiptStore();
    const handler = createReceiptHandler({ store, hmacKey: 'k'.repeat(32), allowedOrigins: [SITE], manifest: receiptManifest(registry, { revision: 2 }) });
    const purposes = Object.keys(settings.purposes);
    const choices = [[], ...purposes.map((purpose) => [purpose]), purposes];

    for (const [index, categories] of choices.entries()) {
      const receipt = consentReceipt(index === 0 ? 'first' : 'change', { consentId: `id-${index}`, categories: ['necessary', ...categories] }, settings);
      if (receipt === null) throw new Error('a cookie with a consentId gives a receipt');
      const answers: Promise<Response>[] = [];
      // The beacon is refused here, so the fetch fallback carries the request, as a browser would.
      const sent = sendConsentReceipt(`${SITE}${settings.endpoint}`, receipt, {
        navigator: { sendBeacon: () => false },
        fetch: (async (url: string, init: RequestInit) => {
          const answer = handler(new Request(url, { ...init, headers: { ...(init.headers as Record<string, string>), Origin: SITE } }));
          answers.push(answer);
          return answer;
        }) as typeof fetch,
      });
      expect(sent).toBe(true);
      expect((await answers[0])?.status).toBe(204);
    }
    expect(store.receipts.map((receipt) => receipt.accepted.map((p) => p.purpose))).toEqual(choices.map((c) => [...c].sort()));
  });
});
