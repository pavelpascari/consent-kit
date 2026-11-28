import { SUBJECT_REQUEST_TYPES, type Purpose } from '@consent-kit/schema';
import { BASIS_ORDER, type Doc } from './context.ts';
import { mdTable, sortById } from './internal.ts';

export interface PolicyLinks {
  /** Where the cookie and storage table of this locale is published. */
  cookieTable: string;
  /** Where the request form of this locale is published. Only used with `subjectRequests`; default its endpoint. */
  subjectRequestForm?: string;
}

/** Markdown link to a URL, or a dash. */
function link(url: string | undefined): string {
  return url === undefined ? '—' : `<${url}>`;
}

/** Name, address and contact of the controller, as one Markdown paragraph. Reports a missing address. */
export function controllerBlock(doc: Doc): string[] {
  const { controller } = doc.registry;
  if (controller.address === undefined) {
    doc.gap({
      code: 'controller_address_missing',
      severity: 'advisory',
      subject: 'controller.address',
      message: 'The controller has no postal address in the registry; documents print the name and contact only. Add "address" under controller.',
    });
  }
  return contactBlock(doc, controller);
}

/** A party as one Markdown paragraph: name in bold, then address and contact where given. */
export function contactBlock(doc: Doc, party: { name?: string; address?: string; contact?: string; url?: string }): string[] {
  const lines = [
    ...(party.name === undefined ? [] : [`**${party.name}**`]),
    ...(party.address === undefined ? [] : [party.address]),
    ...(party.contact === undefined ? [] : [doc.t('common.contact', { contact: party.contact })]),
    ...(party.url === undefined ? [] : [`<${party.url}>`]),
  ];
  return [lines.join('  \n'), ''];
}

/** The data protection officer, under `heading`: nothing when the registry says there is none. */
export function dpoBlock(doc: Doc, heading: string): string[] {
  const { dpo } = doc.registry.controller;
  if (dpo === false) return [];
  if (dpo === undefined) return [heading, '', `> ${doc.missing('controller.dpo', doc.t('slot.dpo'))}`, ''];
  return [heading, '', ...contactBlock(doc, dpo)];
}

function purposeBlock(doc: Doc, purpose: Purpose): string[] {
  const { t } = doc;
  const categories = [...purpose.dataCategories].sort();
  const out = [`#### ${doc.text(purpose.title) ?? purpose.id}`, '', doc.text(purpose.description) ?? '', ''];
  out.push(`- ${t('policy.purpose.data_categories')}: ${categories.map((category) => doc.dataCategory(category)).join(', ')}`);
  const special = categories.filter((category) => doc.specialCategory(category));
  if (special.length > 0) out.push(`- ${t('policy.purpose.special_categories')}: ${special.map((category) => doc.dataCategory(category)).join(', ')}`);
  out.push(`- ${t('policy.purpose.retention')}: ${doc.retention(purpose.retention)}`);
  const recipients = doc.recipientsOf(purpose.id);
  if (recipients.length > 0) {
    out.push(`- ${t('policy.purpose.recipients')}: ${recipients.map((processor) => processor.name).join(', ')}`);
  } else if (doc.recipientsStated(purpose)) {
    out.push(`- ${t('policy.purpose.recipients')}: ${t('common.none')}`);
  }
  if (purpose.basis === 'legitimate_interest') {
    const title = doc.text(purpose.title) ?? purpose.id;
    const interest = doc.text(purpose.legitimateInterest) ?? doc.missing(`purposes.${purpose.id}.legitimateInterest`, t('slot.legitimate_interest', { purpose: title }));
    out.push(`- ${t('policy.purpose.legitimate_interest')}: ${interest}`);
  }
  out.push('');
  return out;
}

/** Art. 13(2)(f): what the purposes declare about automated decision-making. */
function admSection(doc: Doc): string[] {
  const { t } = doc;
  const out: string[] = [];
  const purposes = doc.purposes();
  const unstated = purposes.filter((purpose) => purpose.automatedDecisionMaking === undefined);
  const using = purposes.filter((purpose) => purpose.automatedDecisionMaking !== undefined && purpose.automatedDecisionMaking !== false);
  if (using.length > 0) {
    out.push(t('policy.adm.intro'), '');
    for (const purpose of using) {
      const adm = purpose.automatedDecisionMaking;
      if (adm === undefined || adm === false) continue;
      out.push(`#### ${doc.text(purpose.title) ?? purpose.id}`, '');
      out.push(`- ${t('policy.adm.logic')}: ${doc.text(adm.logic) ?? ''}`, `- ${t('policy.adm.consequences')}: ${doc.text(adm.consequences) ?? ''}`, '');
    }
  }
  for (const purpose of unstated) {
    out.push(`> ${doc.missing(`purposes.${purpose.id}.automatedDecisionMaking`, t('slot.automated_decision_making'))}`, '');
  }
  // "None" and "no other" are only said when every purpose that could contradict it has spoken.
  if (unstated.length === 0) out.push(using.length === 0 ? t('policy.adm.none') : t('policy.adm.none_other'), '');
  return out;
}

/** Art. 13(2)(e): for every collected field, whether it must be provided and what happens otherwise. */
function provisionSection(doc: Doc): string[] {
  const { t } = doc;
  const rows: string[][] = [];
  for (const point of sortById(doc.registry.collectionPoints)) {
    for (const field of [...point.fields].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
      const subject = `collectionPoints.${point.id}.fields.${field.name}`;
      rows.push([
        doc.text(point.title) ?? `\`${point.id}\``,
        `\`${field.name}\``,
        doc.purposeTitle(field.purpose),
        field.provision === undefined ? doc.missing(`${subject}.provision`, t('slot.provision_requirement')) : t(`provision.${field.provision}`),
        doc.text(field.consequence) ?? '—',
      ]);
    }
  }
  if (rows.length === 0) return [];
  return [t('policy.provision.intro'), '', ...mdTable([t('table.form'), t('table.field'), t('table.purpose'), t('table.provision'), t('table.consequence')], rows), ''];
}

/** The privacy policy (Art. 13 GDPR) of one locale, as Markdown. */
export function privacyPolicy(doc: Doc, links: PolicyLinks): string {
  const { t, registry } = doc;
  const contact = registry.controller.contact;
  const body: string[] = [`# ${t('policy.title')}`, ''];
  let section = 0;
  const heading = (title: string) => {
    section += 1;
    body.push(`## ${section}. ${title}`, '');
  };

  body.push(...doc.slotBlock('intro'));

  heading(t('policy.controller.heading'));
  body.push(t('policy.controller.body'), '', ...controllerBlock(doc));

  const representative = registry.controller.euRepresentative;
  if (representative !== undefined) {
    heading(t('policy.representative.heading'));
    body.push(...contactBlock(doc, representative));
  }

  if (registry.controller.dpo !== false) {
    section += 1;
    body.push(...dpoBlock(doc, `## ${section}. ${t('policy.dpo.heading')}`));
  }

  heading(t('policy.purposes.heading'));
  body.push(t('policy.purposes.intro'), '');
  for (const basis of BASIS_ORDER) {
    const purposes = doc.purposes().filter((purpose) => purpose.basis === basis);
    if (purposes.length === 0) continue;
    body.push(`### ${t(`basis.${basis}`)}`, '', t(`basis.${basis}.explanation`), '');
    for (const purpose of purposes) body.push(...purposeBlock(doc, purpose));
  }

  heading(t('policy.recipients.heading'));
  const recipients = sortById(registry.processors).filter((processor) => processor.firstParty !== true);
  if (recipients.length === 0) {
    body.push(t('policy.recipients.none'), '');
  } else {
    body.push(t('policy.recipients.intro'), '');
    body.push(
      ...mdTable(
        [t('table.processor'), t('table.country'), t('table.purposes'), t('table.privacy_info')],
        recipients.map((processor) => [
          doc.processorName(processor),
          doc.country(processor.country),
          doc.purposesOf(processor.id).map((purpose) => doc.text(purpose.title) ?? purpose.id).join(', ') || '—',
          link(processor.privacyUrl),
        ]),
      ),
      '',
    );
  }

  heading(t('policy.transfers.heading'));
  const abroad = recipients.filter((processor) => doc.outsideEea(processor));
  if (abroad.length === 0) {
    body.push(recipients.length === 0 ? t('policy.recipients.none') : t('policy.transfers.none'), '');
  } else {
    body.push(t('policy.transfers.intro'), '');
    for (const processor of abroad) {
      body.push(`- ${t('policy.transfers.item', { processor: doc.processorName(processor), country: doc.country(processor.country), mechanism: doc.safeguard(processor) })}`);
    }
    body.push('', t('policy.transfers.copy', { contact }), '');
  }

  heading(t('policy.cookies.heading'));
  body.push(t('policy.cookies.body'), '', t('policy.cookies.link', { link: `[${t('cookies.title')}](${links.cookieTable})` }), '');

  heading(t('policy.rights.heading'));
  body.push(t('policy.rights.intro'), '');
  for (const right of ['access', 'rectification', 'erasure', 'restriction', 'portability', 'objection', 'withdraw', 'complaint'] as const) {
    body.push(`- ${t(`right.${right}`)}`);
  }
  body.push('', t('policy.rights.exercise', { contact }), '');
  const requests = registry.subjectRequests;
  if (requests !== undefined) {
    const types = SUBJECT_REQUEST_TYPES.filter((type) => requests.types.includes(type)).map((type) => t(`subject_request.type_phrase.${type}`));
    const list = types.length <= 1 ? (types[0] ?? '') : `${types.slice(0, -1).join(', ')}${t('common.or')}${types[types.length - 1]}`;
    const url = links.subjectRequestForm ?? requests.endpoint;
    body.push(t('policy.rights.form', { types: list, link: `[${t('subject_request.form.title')}](${url})`, retention: doc.retention(requests.retention) }), '');
  }

  heading(t('policy.withdraw.heading'));
  const consentPurposes = doc.purposes().filter((purpose) => purpose.basis === 'consent');
  if (consentPurposes.length === 0) {
    body.push(t('policy.withdraw.none'), '');
  } else {
    body.push(t('policy.withdraw.body', { contact }), '', t('policy.withdraw.purposes'), '');
    for (const purpose of consentPurposes) body.push(`- ${doc.text(purpose.title) ?? purpose.id}`);
    body.push('');
    // Only where receipts are actually sent: an opt-out keeps no record to speak of.
    const receipts = registry.receipts;
    if (receipts !== undefined && 'endpoint' in receipts) body.push(t('policy.withdraw.receipts'), '');
  }

  heading(t('policy.complaint.heading'));
  body.push(t('policy.complaint.body'), '');
  const authority = registry.controller.supervisoryAuthority;
  if (authority === undefined) {
    body.push(`> ${doc.missing('controller.supervisoryAuthority', t('slot.supervisory_authority'))}`, '');
  } else {
    body.push(t('policy.complaint.authority'), '', ...contactBlock(doc, authority));
  }

  heading(t('policy.adm.heading'));
  body.push(...admSection(doc));

  const provision = provisionSection(doc);
  if (provision.length > 0) {
    heading(t('policy.provision.heading'));
    body.push(...provision);
  }

  body.push(...doc.slotBlock('outro'));
  return doc.markdown(body);
}
