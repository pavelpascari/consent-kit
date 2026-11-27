import type { Purpose } from '@consent-kit/schema';
import { BASIS_ORDER, type Doc } from './context.ts';
import { mdTable, sortById } from './internal.ts';

export interface PolicyLinks {
  /** Where the cookie and storage table of this locale is published. */
  cookieTable: string;
}

/** Markdown link to a URL, or a dash. */
function link(url: string | undefined): string {
  return url === undefined ? '—' : `<${url}>`;
}

function controllerBlock(doc: Doc): string[] {
  const { controller } = doc.registry;
  if (controller.address === undefined) {
    doc.gap({
      code: 'controller_address_missing',
      severity: 'advisory',
      subject: 'controller.address',
      message: 'The controller has no postal address in the registry; documents print the name and contact only.',
    });
  }
  const lines = [`**${controller.name}**`, ...(controller.address === undefined ? [] : [controller.address]), doc.t('common.contact', { contact: controller.contact })];
  return [lines.join('  \n'), ''];
}

function purposeBlock(doc: Doc, purpose: Purpose): string[] {
  const { t } = doc;
  const out = [`#### ${doc.text(purpose.title) ?? purpose.id}`, '', doc.text(purpose.description) ?? '', ''];
  out.push(`- ${t('policy.purpose.data_categories')}: ${[...purpose.dataCategories].sort().map((category) => doc.dataCategory(category)).join(', ')}`);
  out.push(`- ${t('policy.purpose.retention')}: ${doc.retention(purpose.retention)}`);
  const recipients = doc.recipientsOf(purpose.id);
  if (recipients.length > 0) {
    out.push(`- ${t('policy.purpose.recipients')}: ${recipients.map((processor) => processor.name).join(', ')}`);
  } else {
    doc.gap({
      code: 'purpose_recipients_unknown',
      severity: 'advisory',
      subject: `purposes.${purpose.id}`,
      message: `No artefact binds a third-party processor to the purpose "${purpose.id}", so its recipients cannot be derived. The registry cannot say whether none exist or they are undeclared (for example for data from a form).`,
      proposedField: 'purposes[].processors (processor ids; [] states that there are none)',
    });
  }
  if (purpose.basis === 'legitimate_interest') {
    const title = doc.text(purpose.title) ?? purpose.id;
    const interest = doc.slot(`legitimate_interest.${purpose.id}`, () => t('slot.legitimate_interest', { purpose: title }), true);
    if (interest.state === 'filled') out.push(`- ${t('policy.purpose.legitimate_interest')}: ${interest.text}`);
    if (interest.state === 'missing') {
      out.push(`- ${t('policy.purpose.legitimate_interest')}: **${interest.marker}** \`slot: legitimate_interest.${purpose.id}\``);
    }
  }
  out.push('');
  return out;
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

  body.push(...doc.slotBlock('intro', () => '', false));

  heading(t('policy.controller.heading'));
  body.push(t('policy.controller.body'), '', ...controllerBlock(doc));

  const representative = doc.slot('representative', () => '', false);
  if (representative.state === 'filled') {
    heading(t('policy.representative.heading'));
    body.push(representative.text, '');
  }

  const dpo = doc.slotBlock('dpo', () => t('slot.dpo'), true);
  if (dpo.length > 0) {
    heading(t('policy.dpo.heading'));
    body.push(...dpo);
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

  heading(t('policy.withdraw.heading'));
  const consentPurposes = doc.purposes().filter((purpose) => purpose.basis === 'consent');
  if (consentPurposes.length === 0) {
    body.push(t('policy.withdraw.none'), '');
  } else {
    body.push(t('policy.withdraw.body', { contact }), '', t('policy.withdraw.purposes'), '');
    for (const purpose of consentPurposes) body.push(`- ${doc.text(purpose.title) ?? purpose.id}`);
    body.push('');
  }

  heading(t('policy.complaint.heading'));
  body.push(t('policy.complaint.body'), '', ...doc.slotBlock('supervisory_authority', () => t('slot.supervisory_authority'), true));

  const adm = doc.slotBlock('automated_decision_making', () => t('slot.automated_decision_making'), true);
  if (adm.length > 0) {
    heading(t('policy.adm.heading'));
    body.push(...adm);
  }

  if (registry.collectionPoints.length > 0) {
    const provision = doc.slotBlock('provision_requirement', () => t('slot.provision_requirement'), true);
    if (provision.length > 0) {
      heading(t('policy.provision.heading'));
      body.push(...provision);
    }
  }

  body.push(...doc.slotBlock('outro', () => '', false));
  return doc.markdown(body);
}
