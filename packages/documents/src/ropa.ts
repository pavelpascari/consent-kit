import type { Doc } from './context.ts';
import { contactBlock, controllerBlock, dpoBlock } from './policy.ts';
import { csv, mdTable } from './internal.ts';

/**
 * The record of processing activities (Art. 30(1) GDPR) of one locale: one activity per purpose.
 * Data subjects, recipients and security measures are read from the registry.
 */
export function recordOfProcessing(doc: Doc): { markdown: string; csv: string } {
  const { t, registry } = doc;

  const rows = doc.purposes().map((purpose) => {
    const title = doc.text(purpose.title) ?? purpose.id;
    const subjectIds = [...(purpose.dataSubjects ?? [])].sort();
    const subjectsMissing = subjectIds.length === 0 ? doc.missing(`purposes.${purpose.id}.dataSubjects`, t('slot.data_subjects', { purpose: title })) : undefined;
    const recipients = doc.recipientsOf(purpose.id);
    const abroad = recipients.filter((processor) => doc.outsideEea(processor));
    // "none" is only said when the purpose says so itself (`processors: []`).
    const noRecipients = recipients.length === 0 ? (doc.recipientsStated(purpose) ? t('common.none') : t('ropa.recipients.none_declared')) : undefined;
    const categories = [...purpose.dataCategories].sort();
    return {
      id: purpose.id,
      version: purpose.version,
      title,
      description: doc.text(purpose.description) ?? '',
      basis: t(`basis.${purpose.basis}`),
      subjects: {
        markdown: subjectsMissing ?? subjectIds.map((subject) => doc.dataSubject(subject)).join(', '),
        plain: subjectsMissing === undefined ? subjectIds.map((subject) => doc.dataSubject(subject, true)).join('; ') : t('common.not_declared'),
      },
      categories: { markdown: categories.map((category) => doc.dataCategory(category)).join(', '), plain: categories.map((category) => doc.dataCategory(category, true)).join('; ') },
      recipients: noRecipients ?? recipients.map((processor) => doc.processorName(processor)).join('; '),
      transfers:
        noRecipients !== undefined
          ? noRecipients
          : abroad.length === 0
            ? t('common.none')
            : abroad.map((processor) => `${doc.processorName(processor)}, ${doc.country(processor.country)}: ${doc.safeguard(processor)}`).join('; '),
      erasure: doc.retention(purpose.retention),
    };
  });

  const body = [`# ${t('ropa.title')}`, '', `## ${t('policy.controller.heading')}`, ''];
  body.push(...controllerBlock(doc));
  const representative = registry.controller.euRepresentative;
  if (representative !== undefined) body.push(`### ${t('policy.representative.heading')}`, '', ...contactBlock(doc, representative));
  body.push(...dpoBlock(doc, `### ${t('policy.dpo.heading')}`));

  body.push(`## ${t('ropa.activities.heading')}`, '');
  const headers = [t('table.purpose'), t('table.legal_basis'), t('table.data_subjects'), t('table.personal_data'), t('table.recipients'), t('table.transfers'), t('table.erasure')];
  body.push(
    ...mdTable(
      headers,
      rows.map((row) => [
        `**${row.title}** (\`${row.id}\`, v${row.version})<br>${row.description}`,
        row.basis,
        row.subjects.markdown,
        row.categories.markdown,
        row.recipients,
        row.transfers,
        row.erasure,
      ]),
    ),
    '',
  );

  body.push(`## ${t('ropa.security.heading')}`, '');
  const measures = doc.text(registry.securityMeasures);
  if (measures === undefined) {
    doc.gap({
      code: 'security_measures_missing',
      severity: 'advisory',
      subject: 'securityMeasures',
      message: 'The registry holds no general description of the technical and organisational security measures (Art. 30(1)(g) GDPR asks for one where possible). Add the top-level "securityMeasures" with one text per locale.',
    });
  }
  body.push(measures ?? t('common.not_declared'), '');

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
      row.subjects.plain,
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
