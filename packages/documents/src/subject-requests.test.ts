// @vitest-environment jsdom
import type { Registry, SubjectRequests } from '@consent-kit/schema';
import { validateRegistry } from '@consent-kit/schema';
import { describe, expect, it } from 'vitest';
import { contentSecurityPolicy } from '../../compiler/src/index.ts';
import { baseRegistry } from '../../schema/src/diff/fixtures.ts';
import { fulfilmentChecklist, generateDocuments, HONEYPOT_FIELD, subjectRequestOutputs } from './index.ts';

const HASH = '5e7a'.repeat(16);

function registry(edit: (registry: Registry, section: SubjectRequests) => void = () => undefined): Registry {
  const base = baseRegistry();
  base.processors.find((processor) => processor.id === 'mailer')!.subjectRequestProcess = 'https://mailer.example/privacy/requests';
  base.receipts = { endpoint: '/consent-receipts' };
  base.subjectRequests = { endpoint: '/privacy/requests', notify: 'privacy@example.com', types: ['access', 'erasure'], retention: '3y' };
  edit(base, base.subjectRequests);
  const result = validateRegistry(base);
  if (!result.ok) throw new Error(`fixture invalid: ${JSON.stringify(result.errors)}`);
  return result.registry;
}

const withResend = () =>
  registry((r, section) => {
    r.processors.push({ id: 'resend', name: 'Resend', legalEntity: 'Resend, Inc.', country: 'US', transferMechanism: 'dpf' });
    section.requesterEmail = { processor: 'resend' };
  });

const files = (r: Registry) => generateDocuments(r, { policyHash: HASH }).files;

describe('the built-in purpose in the documents', () => {
  it('is absent without the section: the documents are what they were', () => {
    const without = baseRegistry();
    const text = Object.values(files(without)).join('\n');
    expect(text).not.toContain('data protection requests');
    expect(text).not.toContain('request form');
  });

  it('is listed in the privacy policy under legal obligation, with its data and retention', () => {
    const policy = files(registry())['privacy-policy.en.md'] as string;
    const legal = policy.slice(policy.indexOf('### Compliance with a legal obligation'));
    expect(legal).toContain('#### Handling your data protection requests');
    expect(legal).toContain('Email address of the person making the request');
    expect(legal).toContain('3 years after the request is closed');
    expect(policy.slice(policy.indexOf('#### Handling your data protection requests')).split('####')[1]).toContain('Recipients: none');
  });

  it('links the form from the rights section and states how long a request is kept, in English and German', () => {
    const all = files(registry());
    expect(all['privacy-policy.en.md']).toContain(
      'You can also send a request for access to your data or erasure of your data through our request form: [Data protection request](/privacy/requests). We keep a record of each request for 3 years after it is closed',
    );
    expect(all['privacy-policy.de.md']).toContain('Einen Antrag auf Auskunft über Ihre Daten oder Löschung Ihrer Daten können Sie auch über unser Antragsformular stellen: [Datenschutzantrag](/privacy/requests).');
    expect(all['privacy-policy.de.md']).toContain('3 Jahre lang auf');
    const linked = generateDocuments(registry(), { policyHash: HASH, subjectRequestFormLinks: { en: '/privacy-request.html' } }).files;
    expect(linked['privacy-policy.en.md']).toContain('(/privacy-request.html)');
  });

  it('names only the offered types', () => {
    const policy = files(registry((_, section) => (section.types = ['erasure'])))['privacy-policy.en.md'] as string;
    expect(policy).toContain('send a request for erasure of your data through');
  });

  it('is an activity of the record of processing, with the requesters as data subjects', () => {
    const ropa = files(registry())['ropa.en.md'] as string;
    const row = ropa.split('\n').find((line) => line.includes('Handling your data protection requests')) ?? '';
    expect(row).toContain('`subject-requests`, v1');
    expect(row).toContain('Compliance with a legal obligation');
    expect(row).toContain('People who send a data protection request');
    expect(row).toContain('3 years after the request is closed');
  });

  it('makes the requesterEmail provider a recipient of the purpose', () => {
    const all = files(withResend());
    const policy = all['privacy-policy.en.md'] as string;
    expect(policy.slice(policy.indexOf('#### Handling your data protection requests')).split('####')[1]).toContain('Recipients: Resend');
    expect(all['processors.en.md']).toMatch(/Resend[^\n]*Handling your data protection requests/);
  });

  it('counts its texts as used only in the documents that print them', () => {
    const { report } = generateDocuments(registry(), { policyHash: HASH });
    const title = report.unreviewedPhrases.find((phrase) => phrase.id === 'subject_request.purpose.title' && phrase.locale === 'en');
    expect(title?.files).toEqual(expect.arrayContaining(['privacy-policy.en.md', 'ropa.en.md']));
    expect(title?.files).not.toContain('cookies.en.md');
  });
});

describe('fulfilmentChecklist', () => {
  it('lists each purpose with its data, retention, where it lives and who receives it', () => {
    const text = fulfilmentChecklist(registry(), 'access');
    expect(text.split('\n')[0]).toBe('Checklist for an access request (Art. 15 GDPR)');
    expect(text).toContain('- Analytics (Consent (Art. 6(1)(a) GDPR)): ip_address, usage_events. Kept: 90 days.');
    expect(text).toContain('Where: Embedded content (iframe) https://maps.example.org; Tracking pixel https://plausible.io/px.gif; Script https://plausible.io/js/script.js; Cookie _visit\n  Recipients: Plausible Insights OÜ');
    expect(text).toContain('Where: Local storage contact-draft; Network endpoint https://api.mailer.example; form contact_form\n  Recipients: Mailer Inc');
    expect(text).toContain('- Handling your data protection requests (Compliance with a legal obligation (Art. 6(1)(c) GDPR)): The request (its type, the details given, its dates and outcome), Email address of the person making the request. Kept: 3 years after the request is closed.');
    expect(text).toContain('Where: the request records of the request handler');
  });

  it('gives each processor its subject request process, or says none is recorded', () => {
    const text = fulfilmentChecklist(registry(), 'access');
    expect(text).toContain('- Mailer Inc: https://mailer.example/privacy/requests');
    expect(text).toContain('- Plausible Insights OÜ: no process for data subject requests is recorded (add "subjectRequestProcess" to the processor in the registry)');
  });

  it('for erasure, lists what a legal obligation keeps; for access, it does not', () => {
    const erasure = fulfilmentChecklist(registry(), 'erasure');
    expect(erasure).toContain('Do not erase data you are legally obliged to keep');
    expect(erasure.slice(erasure.indexOf('Do not erase'))).toContain('\n- Handling your data protection requests\n');
    expect(fulfilmentChecklist(registry(), 'access')).not.toContain('Do not erase');
  });

  it('has the receipts step only where consent receipts are sent', () => {
    expect(fulfilmentChecklist(registry(), 'access')).toContain('findReceipts(store, consentId)');
    expect(fulfilmentChecklist(registry(), 'erasure')).toContain('eraseReceipts(store, consentId)');
    const optOut = registry((r) => (r.receipts = { optOut: { reason: 'Receipts are kept by the consent platform of the parent company, ticket PRIV-12.' } }));
    expect(fulfilmentChecklist(optOut, 'erasure')).not.toContain('Receipts');
  });

  it('is written in German too', () => {
    const text = fulfilmentChecklist(registry(), 'erasure', { locale: 'de' });
    expect(text.split('\n')[0]).toBe('Checkliste für einen Löschantrag (Art. 17 DSGVO)');
    expect(text).toContain('- Bearbeitung Ihrer Datenschutzanfragen (');
    expect(text).toContain('Speicherdauer: 3 Jahre nach Abschluss des Antrags.');
  });
});

describe('subjectRequestOutputs', () => {
  it('is nothing without the section', () => {
    expect(subjectRequestOutputs(baseRegistry(), { policyHash: HASH })).toBeUndefined();
  });

  it('writes the form fragment and a complete page per locale', () => {
    expect(Object.keys(subjectRequestOutputs(registry(), { policyHash: HASH })?.files ?? {}).sort()).toEqual([
      'subject-request-form.de.html',
      'subject-request-form.en.html',
      'subject-request-page.de.html',
      'subject-request-page.en.html',
    ]);
  });

  describe('the form', () => {
    const fragment = () => subjectRequestOutputs(registry(), { policyHash: HASH })?.files['subject-request-form.en.html'] as string;
    const form = () => new DOMParser().parseFromString(fragment(), 'text/html').querySelector('form') as HTMLFormElement;

    it('is a plain POST to the same-origin endpoint, with the locale', () => {
      expect(form().getAttribute('method')).toBe('post');
      expect(form().getAttribute('action')).toBe('/privacy/requests');
      expect((form().querySelector('input[name=locale]') as HTMLInputElement).value).toBe('en');
    });

    it('asks for an email, one of the offered types, optional details, and has a honeypot and a submit button', () => {
      const email = form().querySelector('input[name=email]') as HTMLInputElement;
      expect([email.type, email.required, email.maxLength, email.autocomplete]).toEqual(['email', true, 254, 'email']);
      expect([...form().querySelectorAll<HTMLInputElement>('input[name=type]')].map((input) => [input.type, input.value, input.required])).toEqual([
        ['radio', 'access', true],
        ['radio', 'erasure', true],
      ]);
      const details = form().querySelector('textarea[name=details]') as HTMLTextAreaElement;
      expect([details.required, details.maxLength]).toEqual([false, 2000]);
      const honeypot = form().querySelector(`input[name=${HONEYPOT_FIELD}]`) as HTMLInputElement;
      expect([honeypot.tabIndex, honeypot.autocomplete, honeypot.closest('.ck-hp') !== null]).toEqual([-1, 'off', true]);
      expect(form().querySelector('button[type=submit]')?.textContent).toBe('Send request');
    });

    it('labels every field it shows, and groups the choice under a legend', () => {
      for (const control of form().querySelectorAll('input:not([type=hidden]), textarea')) {
        const label = form().querySelector(`label[for="${control.id}"]`);
        expect(label?.textContent?.trim(), control.getAttribute('name') ?? '').toBeTruthy();
      }
      expect(form().querySelector('fieldset > legend')?.textContent).toBe('What would you like us to do?');
      for (const described of form().querySelectorAll('[aria-describedby]')) {
        expect(form().querySelector(`#${described.getAttribute('aria-describedby')}`)).not.toBeNull();
      }
    });

    it('preselects the one type when only one is offered', () => {
      const html = subjectRequestOutputs(registry((_, section) => (section.types = ['access'])), { policyHash: HASH })?.files['subject-request-form.en.html'] as string;
      const radios = [...new DOMParser().parseFromString(html, 'text/html').querySelectorAll<HTMLInputElement>('input[name=type]')];
      expect(radios.map((radio) => [radio.value, radio.checked])).toEqual([['access', true]]);
    });

    it('needs nothing the strict Content-Security-Policy refuses: no script, no inline style, no event handler', () => {
      const outputs = subjectRequestOutputs(withResend(), { policyHash: HASH });
      for (const [name, html] of Object.entries({ ...outputs?.files, ...outputs?.manifest.locales.en?.pages })) {
        expect(html, name).not.toMatch(/<script|<style|\sstyle=|\son[a-z]+=|javascript:/i);
      }
      // The policy admits forms that post to the site itself, which the endpoint always is.
      expect(contentSecurityPolicy(registry()).directives['form-action']).toEqual(["'self'"]);
    });

    it('mentions the confirmation email only when there is one', () => {
      expect(fragment()).not.toContain('confirm');
      expect(subjectRequestOutputs(withResend(), { policyHash: HASH })?.files['subject-request-form.en.html']).toContain('We will email you a link to confirm');
    });
  });

  describe('the manifest', () => {
    it('holds what the handler needs: endpoint, types, notify, retention, policy and the texts per locale', () => {
      const manifest = subjectRequestOutputs(withResend(), { policyHash: HASH })?.manifest;
      expect(manifest).toMatchObject({
        manifestVersion: 1,
        endpoint: '/privacy/requests',
        notify: 'privacy@example.com',
        types: ['access', 'erasure'],
        retention: '3y',
        requesterEmail: { processor: 'resend' },
        controller: { name: 'Example GmbH' },
        policyHash: HASH,
        defaultLocale: 'en',
      });
      expect(Object.keys(manifest?.locales ?? {})).toEqual(['en', 'de']);
      expect(Object.keys(manifest?.locales.en?.checklists ?? {})).toEqual(['access', 'erasure']);
      expect(Object.keys(manifest?.locales.en?.pages ?? {})).toEqual(['form', 'received', 'confirm', 'confirmed', 'linkInvalid']);
    });

    it('leaves the placeholders of the emails for the handler', () => {
      const texts = subjectRequestOutputs(registry(), { policyHash: HASH })?.manifest.locales.en?.texts;
      expect(texts?.notification.subject).toBe('Data protection request {id}: {type}');
      for (const placeholder of ['{type}', '{email}', '{id}', '{received}', '{due}', '{cookie}', '{confirmed}', '{details}', '{checklist}']) {
        expect(texts?.notification.body).toContain(placeholder);
      }
      expect(texts?.confirmation.body).toContain('{link}');
      expect(texts?.confirmation.body).toContain('Example GmbH');
      expect(texts?.reminder.item).toBe('- {id} ({type}) from {email}, received {received}, due {due}');
    });

    it('lists the unreviewed phrases it uses', () => {
      const manifest = subjectRequestOutputs(registry(), { policyHash: HASH })?.manifest;
      expect(manifest?.unreviewedPhrases).toContain('subject_request.form.submit');
      expect(manifest?.unreviewedPhrases).toContain('checklist.answer');
    });

    it('mentions the confirmation on the received page only with requesterEmail', () => {
      expect(subjectRequestOutputs(registry(), { policyHash: HASH })?.manifest.locales.en?.pages.received).not.toContain('confirm');
      expect(subjectRequestOutputs(withResend(), { policyHash: HASH })?.manifest.locales.en?.pages.received).toContain('link to confirm');
    });
  });
});
