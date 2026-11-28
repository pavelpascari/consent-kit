import { CHANGE_KINDS, diffRegistry, type Registry } from '@consent-kit/schema';
import { describe, expect, it } from 'vitest';
import { baseRegistry } from '../../schema/src/diff/fixtures.ts';
import { CHANGE_TOPICS, changelogEntry } from './changelog.ts';
import { PHRASES } from './phrases/library.ts';

const HASH = 'c0de'.repeat(16);
const PREVIOUS = 'beef'.repeat(16);

function entry(edit: (registry: Registry) => void, options: { locales?: string[] } = {}) {
  const next = baseRegistry();
  edit(next);
  const diff = diffRegistry(baseRegistry(), next);
  return { diff, ...changelogEntry(next, { diff, policyHash: HASH, previousPolicyHash: PREVIOUS, revision: 4, ...options }) };
}

const purpose = (registry: Registry, id: string) => registry.purposes.find((candidate) => candidate.id === id)!;

describe('changelogEntry', () => {
  it('has a sentence for every change kind the diff can emit', () => {
    expect(Object.keys(CHANGE_TOPICS).sort()).toEqual(Object.keys(CHANGE_KINDS).sort());
    for (const topic of new Set(Object.values(CHANGE_TOPICS))) expect(PHRASES).toHaveProperty([`change.${topic}`]);
  });

  it('has sentences for the statements the registry holds for the documents', () => {
    const { entries, diff } = entry((registry) => {
      registry.controller.dpo = { contact: 'dpo@example.com' };
      purpose(registry, 'contact').processors = ['plausible'];
      purpose(registry, 'contact').dataSubjects = ['visitors', 'customers'];
      purpose(registry, 'analytics').automatedDecisionMaking = { logic: { en: 'A score.', de: 'Ein Score.' }, consequences: { en: 'Refusal.', de: 'Ablehnung.' } };
      registry.dataCategories = { email: { title: { en: 'Email address', de: 'E-Mail-Adresse' }, special: true } };
    });
    expect(diff.reconsentRequired).toBe(true);
    expect(entries.en?.material).toEqual([
      'The details of the data protection officer, the supervisory authority or our representative in the European Union changed.',
      'The classification of a category of data as a special category of personal data (Art. 9 GDPR) changed.',
      '“Analytics”: the information on automated decision-making changed.',
      '“Contact requests”: the groups of people whose data we process changed.',
      '“Contact requests”: Plausible Insights OÜ now also receives data.',
    ]);
    expect(entries.de?.material).toContain('„Kontaktanfragen“: Plausible Insights OÜ erhält nun ebenfalls Daten.');
  });

  it('lists an imprint change among the other changes, without asking anybody again', () => {
    const { entries, diff } = entry((registry) => {
      registry.imprint = { phone: '+49 30 1234567' };
    });
    expect(diff.reconsentRequired).toBe(false);
    expect(entries.en).toMatchObject({ material: [], other: ['The information in our imprint changed.'] });
    expect(entries.de?.other).toEqual(['Die Angaben in unserem Impressum wurden geändert.']);
  });

  it('tells visitors about a material change to a consent purpose and that they are asked again', () => {
    const { files, entries, diff } = entry((registry) => {
      purpose(registry, 'analytics').retention = '365d';
      purpose(registry, 'analytics').version = 4;
    });
    expect(diff.reconsentRequired).toBe(true);
    expect(entries.en).toMatchObject({
      reconsentRequired: true,
      summary: 'Because of these changes we will ask you for your consent again.',
      material: ['“Analytics”: the storage period changed from “90 days” to “365 days”.'],
      other: [],
      previousPolicyHash: PREVIOUS,
    });
    expect(files['changelog-entry.en.md']).toContain(
      '# What changed in our privacy information\n\nBecause of these changes we will ask you for your consent again.\n\n## Changes to what we told you\n\n- “Analytics”: the storage period changed from “90 days” to “365 days”.\n',
    );
    expect(files['changelog-entry.de.md']).toContain('Aufgrund dieser Änderungen bitten wir Sie erneut um Ihre Einwilligung.');
    expect(files['changelog-entry.de.md']).toContain('- „Statistik“: Die Speicherdauer wurde von „90 Tage“ auf „365 Tage“ geändert.');
    expect(JSON.parse(files['changelog-entry.en.json'] as string)).toEqual(entries.en);
  });

  it('tells visitors when the record of their choices starts or stops, and keeps a moved endpoint editorial', () => {
    const optedOut = entry((registry) => (registry.receipts = { optOut: { reason: 'The parent site records every decision, ticket PRIV-12.' } }));
    expect(optedOut.diff.reconsentRequired).toBe(false);
    expect(optedOut.entries.en?.other).toEqual(['We changed whether and how we keep a record of the choices you make in the privacy settings.']);
    expect(optedOut.entries.de?.other).toEqual(['Wir haben geändert, ob und wie wir die Auswahl festhalten, die Sie in den Datenschutz-Einstellungen treffen.']);
    expect(JSON.stringify(optedOut.entries)).not.toContain('PRIV-12');
    expect(entry((registry) => (registry.receipts = { endpoint: '/api/receipts' })).entries.en?.other).toEqual(['Editorial correction without a change in meaning.']);
  });

  it('lists a non-material change under other changes and does not ask again', () => {
    const { files, entries, diff } = entry((registry) => {
      purpose(registry, 'analytics').retention = '30d';
    });
    expect(diff.reconsentRequired).toBe(false);
    expect(entries.en).toMatchObject({ reconsentRequired: false, material: [], other: ['“Analytics”: the storage period changed from “90 days” to “30 days”.'] });
    const md = files['changelog-entry.en.md'] as string;
    expect(md).toContain('You will not be asked again; the choices you have made remain in effect.');
    expect(md).toContain('## Other changes\n\n- “Analytics”');
    expect(md).not.toContain('## Changes to what we told you');
  });

  it('follows the classification of the diff, not its own idea of what is material', () => {
    const next = baseRegistry();
    purpose(next, 'contact').retention = '10d-after-closed';
    const diff = diffRegistry(baseRegistry(), next);
    const key = diff.changes[0]!.key;
    const escalated = diffRegistry(baseRegistry(), next, { [key]: 'material' });
    const plain = changelogEntry(next, { diff, policyHash: HASH }).entries.en!;
    const raised = changelogEntry(next, { diff: escalated, policyHash: HASH }).entries.en!;
    expect(plain.other).toHaveLength(1);
    expect(plain.material).toEqual([]);
    expect(raised.material).toEqual(plain.other);
    expect(raised.other).toEqual([]);
  });

  it('stamps the entry with both policy hashes and the revision', () => {
    const { files, entries } = entry((registry) => {
      purpose(registry, 'analytics').retention = '30d';
    });
    const md = files['changelog-entry.en.md'] as string;
    expect(md.split('\n')[0]).toContain(`document=changelog-entry locale=en policy=${HASH} revision=4`);
    expect(md).toContain(`Version of this document (policy hash): \`${HASH}\`  \nPrevious version (policy hash): \`${PREVIOUS}\`  \nRevision: 4\n`);
    expect(md).toContain('> **Unreviewed draft');
    expect(entries.en?._meta).toMatchObject({ document: 'changelog-entry', policyHash: HASH, revision: 4 });
  });

  it('names purposes, processors and artefacts, including removed ones', () => {
    const { entries } = entry((registry) => {
      registry.purposes.push({
        id: 'newsletter',
        version: 1,
        basis: 'consent',
        title: { en: 'Newsletter', de: 'Newsletter' },
        description: { en: 'We send you our newsletter by email.', de: 'Wir senden Ihnen unseren Newsletter per E-Mail.' },
        dataCategories: ['email'],
        retention: 'until-withdrawn',
      });
      purpose(registry, 'analytics').dataCategories.push('device_type');
      registry.processors = registry.processors.filter((processor) => processor.id !== 'mailer');
      registry.artefacts = registry.artefacts.filter((artefact) => artefact.id !== 'mail_api' && artefact.id !== 'visit_cookie');
      registry.processors.push({ id: 'cdn', name: 'Fast CDN', country: 'US', transferMechanism: 'scc' });
      registry.artefacts.push({ id: 'cdn_script', kind: 'script', purposes: ['analytics'], processor: 'cdn', src: 'https://cdn.example/a.js' });
      purpose(registry, 'analytics').version = 4;
    });
    const all = [...entries.en!.material, ...entries.en!.other];
    expect(all).toContain('New purpose: Newsletter.');
    expect(all).toContain('“Analytics”: we now also process the data category `device_type`.');
    expect(all).toContain('We no longer use the service provider Mailer Inc. Purposes affected: Contact requests.');
    expect(all).toContain('We no longer use the cookie or similar technology `_visit`. Purposes affected: Analytics.');
    expect(all).toContain('New service provider: Fast CDN. Purposes affected: Analytics.');
    expect(all).toContain('New cookie or similar technology: `https://cdn.example/a.js`. Purposes affected: Analytics.');
    expect(entries.en!.material).toContain('New purpose: Newsletter.');
    expect(entries.en!.other).toContain('We no longer use the service provider Mailer Inc. Purposes affected: Contact requests.');
    const de = [...entries.de!.material, ...entries.de!.other];
    expect(de).toContain('Neuer Dienstleister: Fast CDN. Betroffene Zwecke: Statistik.');
    expect(de).toContain('Den Dienstleister Mailer Inc setzen wir nicht mehr ein. Betroffene Zwecke: Kontaktanfragen.');
  });

  it('names a removed purpose and a changed lawful basis', () => {
    const { entries } = entry((registry) => {
      registry.purposes = registry.purposes.filter((candidate) => candidate.id !== 'contact');
      registry.artefacts = registry.artefacts.filter((artefact) => !artefact.purposes.includes('contact'));
      registry.collectionPoints = [];
      purpose(registry, 'analytics').basis = 'legitimate_interest';
      delete purpose(registry, 'analytics').default;
    });
    const de = [...entries.de!.material, ...entries.de!.other];
    expect(de).toContain('Für den Zweck „Kontaktanfragen“ verarbeiten wir keine Daten mehr.');
    expect(de).toContain('Die Rechtsgrundlage für den Zweck „Statistik“ wurde von „Einwilligung (Art. 6 Abs. 1 lit. a DSGVO)“ auf „Berechtigtes Interesse (Art. 6 Abs. 1 lit. f DSGVO)“ geändert.');
    expect(entries.de!.material).toContain('Die Rechtsgrundlage für den Zweck „Statistik“ wurde von „Einwilligung (Art. 6 Abs. 1 lit. a DSGVO)“ auf „Berechtigtes Interesse (Art. 6 Abs. 1 lit. f DSGVO)“ geändert.');
  });

  it("leaves an edit to another language's text out of a locale's entry", () => {
    const { entries, files } = entry((registry) => {
      purpose(registry, 'contact').description.de = 'Wir beantworten Ihre Nachricht und rufen Sie zurück.';
      purpose(registry, 'contact').version = 2;
    });
    expect(entries.de!.material).toEqual(['Wir haben die Beschreibung des Zwecks „Kontaktanfragen“ geändert.']);
    expect(entries.en).toMatchObject({ material: [], other: [] });
    expect(files['changelog-entry.en.md']).toContain('There are no changes.');
  });

  it('says there are no changes for an empty diff, and merges repeated sentences', () => {
    expect(entry(() => {}).entries.en).toMatchObject({ material: [], other: [], reconsentRequired: false });
    const { entries } = entry((registry) => {
      registry.controller.name = 'Example AG';
      registry.controller.contact = 'dpo@example.com';
    });
    expect(entries.en!.material).toEqual(['The details of the controller changed.']);
  });

  it('reports unreviewed phrases and honours requireReviewed and the locale selection', () => {
    const next = baseRegistry();
    purpose(next, 'analytics').retention = '30d';
    const diff = diffRegistry(baseRegistry(), next);
    const result = changelogEntry(next, { diff, policyHash: HASH, locales: ['de'], requireReviewed: true });
    expect(Object.keys(result.files)).toEqual(['changelog-entry.de.json', 'changelog-entry.de.md']);
    expect(result.report.ok).toBe(false);
    expect(result.report.unreviewedPhrases.map((phrase) => phrase.id)).toContain('change.retention_changed');
    expect(result.report.errors[0]?.code).toBe('unreviewed_phrases');
  });
});
