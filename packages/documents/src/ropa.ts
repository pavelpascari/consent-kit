import type { Doc } from './context.ts';
import { csv, mdTable } from './internal.ts';

/**
 * The record of processing activities (Art. 30(1) GDPR) of one locale: one activity per purpose.
 * The registry holds no categories of data subjects and no security measures; both are slots.
 */
export function recordOfProcessing(doc: Doc): { markdown: string; csv: string } {
  const { t, registry } = doc;
  const { controller } = registry;

  const rows = doc.purposes().map((purpose) => {
    const title = doc.text(purpose.title) ?? purpose.id;
    const subjects = doc.slot(`data_subjects.${purpose.id}`, () => t('slot.data_subjects', { purpose: title }), true);
    const recipients = doc.recipientsOf(purpose.id);
    const abroad = recipients.filter((processor) => doc.outsideEea(processor));
    if (recipients.length === 0) {
      doc.gap({
        code: 'purpose_recipients_unknown',
        severity: 'advisory',
        subject: `purposes.${purpose.id}`,
        message: `No artefact binds a third-party processor to the purpose "${purpose.id}", so its recipients cannot be derived. The registry cannot say whether none exist or they are undeclared (for example for data from a form).`,
        proposedField: 'purposes[].processors (processor ids; [] states that there are none)',
      });
    }
    const categories = [...purpose.dataCategories].sort();
    const noneDeclared = t('ropa.recipients.none_declared');
    return {
      id: purpose.id,
      version: purpose.version,
      title,
      description: doc.text(purpose.description) ?? '',
      basis: t(`basis.${purpose.basis}`),
      subjects: subjects.state === 'filled' ? subjects.text : subjects.state === 'missing' ? subjects.marker : '—',
      subjectsMissing: subjects.state === 'missing',
      categories: { markdown: categories.map((category) => doc.dataCategory(category)).join(', '), plain: categories.map((category) => doc.dataCategory(category, true)).join('; ') },
      recipients: recipients.length === 0 ? noneDeclared : recipients.map((processor) => doc.processorName(processor)).join('; '),
      transfers:
        recipients.length === 0
          ? noneDeclared
          : abroad.length === 0
            ? t('common.none')
            : abroad.map((processor) => `${doc.processorName(processor)}, ${doc.country(processor.country)}: ${doc.safeguard(processor)}`).join('; '),
      erasure: doc.retention(purpose.retention),
    };
  });

  const body = [`# ${t('ropa.title')}`, '', `## ${t('policy.controller.heading')}`, ''];
  body.push([`**${controller.name}**`, ...(controller.address === undefined ? [] : [controller.address]), t('common.contact', { contact: controller.contact })].join('  \n'), '');
  if (controller.address === undefined) {
    doc.gap({
      code: 'controller_address_missing',
      severity: 'advisory',
      subject: 'controller.address',
      message: 'The controller has no postal address in the registry; documents print the name and contact only.',
    });
  }
  const representative = doc.slot('representative', () => '', false);
  if (representative.state === 'filled') body.push(`### ${t('policy.representative.heading')}`, '', representative.text, '');
  const dpo = doc.slotBlock('dpo', () => t('slot.dpo'), true);
  if (dpo.length > 0) body.push(`### ${t('policy.dpo.heading')}`, '', ...dpo);

  body.push(`## ${t('ropa.activities.heading')}`, '');
  const headers = [t('table.purpose'), t('table.legal_basis'), t('table.data_subjects'), t('table.personal_data'), t('table.recipients'), t('table.transfers'), t('table.erasure')];
  body.push(
    ...mdTable(
      headers,
      rows.map((row) => [
        `**${row.title}** (\`${row.id}\`, v${row.version})<br>${row.description}`,
        row.basis,
        row.subjectsMissing ? `**${row.subjects}** \`slot: data_subjects.${row.id}\`` : row.subjects,
        row.categories.markdown,
        row.recipients,
        row.transfers,
        row.erasure,
      ]),
    ),
    '',
  );

  body.push(`## ${t('ropa.security.heading')}`, '', ...doc.slotBlock('security_measures', () => t('slot.security_measures'), true));

  const markdown = doc.markdown(body);
  const meta = doc.meta();
  const table = csv([
    ['purpose_id', 'purpose_version', 'purpose', 'description', 'legal_basis', 'data_subjects', 'personal_data', 'recipients', 'third_country_transfers', 'erasure', 'locale', 'policy_hash', 'unreviewed_text'],
    ...rows.map((row) => [
      row.id,
      String(row.version),
      row.title,
      row.description,
      row.basis,
      row.subjects,
      row.categories.plain,
      row.recipients,
      row.transfers,
      row.erasure,
      doc.locale,
      meta.policyHash,
      meta.unreviewedPhrases.length > 0 ? 'yes' : 'no',
    ]),
  ]);
  return { markdown, csv: table };
}
