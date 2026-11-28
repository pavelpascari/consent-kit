import { receiptManifest, receiptSettings, policySnapshot } from '@consent-kit/compiler';
import { consentReceipt, sendConsentReceipt } from '@consent-kit/storage';
import { describe, expect, it } from 'vitest';
import { fixtureRegistry } from '../../compiler/src/testing/fixture.ts';
import { createMemoryReceiptStore, createReceiptHandler, parseReceiptManifest } from './index.ts';

// What the compiler writes and what the browser sends, against what this package accepts.
const SITE = 'https://www.example.com';

describe('the build and the browser agree with the handler', () => {
  it('parses the manifest consent-kit build writes, including the released policy', () => {
    const registry = fixtureRegistry();
    const released = fixtureRegistry();
    (released.purposes[1] as { version: number }).version = 1;
    const manifest = receiptManifest(registry, { revision: 2, released: { registry: released, policyHash: policySnapshot(released).hash, revision: 1 } });
    expect(parseReceiptManifest(JSON.parse(JSON.stringify(manifest)))).toEqual(manifest);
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
