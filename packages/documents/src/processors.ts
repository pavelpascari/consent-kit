import type { Doc } from './context.ts';
import { jsonFile, mdTable, sortById } from './internal.ts';

/** The processor list of one locale: every processor in the registry, first-party ones included and marked. */
export function processorList(doc: Doc): { markdown: string; json: string } {
  const { t } = doc;
  const processors = sortById(doc.registry.processors).map((processor) => {
    const outside = doc.outsideEea(processor);
    const role = processor.role ?? 'processor';
    // Only a processor in the sense of Art. 28 has a data processing agreement to link.
    if (processor.firstParty !== true && role === 'processor' && processor.dpaUrl === undefined) {
      doc.gap({
        code: 'processor_dpa_missing',
        severity: 'advisory',
        subject: `processors.${processor.id}.dpaUrl`,
        message: `The processor "${processor.id}" has no dpaUrl; the processor list cannot link its data processing agreement.`,
      });
    }
    return {
      id: processor.id,
      name: processor.name,
      legalEntity: processor.legalEntity ?? null,
      role,
      roleLabel: t(`role.${role}`),
      firstParty: processor.firstParty === true,
      country: processor.country,
      countryName: doc.country(processor.country),
      outsideEea: outside,
      transferMechanism: processor.transferMechanism ?? null,
      safeguard: doc.safeguard(processor),
      purposes: doc.purposesOf(processor.id).map((purpose) => ({ id: purpose.id, title: doc.text(purpose.title) ?? purpose.id })),
      dpaUrl: processor.dpaUrl ?? null,
      privacyUrl: processor.privacyUrl ?? null,
      subjectRequestProcess: processor.subjectRequestProcess ?? null,
    };
  });

  const link = (url: string | null) => (url === null ? '—' : `<${url}>`);
  const body = [`# ${t('processors.title')}`, ''];
  if (processors.length === 0) {
    body.push(t('policy.recipients.none'), '');
  } else {
    body.push(t('policy.recipients.intro'), '');
    body.push(
      ...mdTable(
        [t('table.processor'), t('table.legal_entity'), t('table.role'), t('table.country'), t('table.transfer'), t('table.purposes'), t('table.dpa'), t('table.privacy_info'), t('table.subject_requests')],
        processors.map((processor) => [
          processor.firstParty ? `${processor.name} (${t('processor.first_party')})` : processor.name,
          processor.legalEntity ?? '—',
          processor.firstParty ? '—' : processor.roleLabel,
          processor.countryName,
          processor.safeguard,
          processor.purposes.map((purpose) => purpose.title).join(', ') || '—',
          link(processor.dpaUrl),
          link(processor.privacyUrl),
          processor.subjectRequestProcess ?? '—',
        ]),
      ),
      '',
    );
  }
  const markdown = doc.markdown(body);
  return { markdown, json: jsonFile({ _meta: doc.meta(), processors }) };
}
