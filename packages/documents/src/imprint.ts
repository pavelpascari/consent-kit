import type { Imprint } from '@consent-kit/schema';
import type { Doc } from './context.ts';

/** Lines of one Markdown paragraph, joined with hard line breaks; nothing when there are none. */
function paragraph(lines: readonly string[]): string[] {
  return lines.length === 0 ? [] : [lines.join('  \n'), ''];
}

/**
 * The imprint ("Impressum") of one locale, as Markdown: the provider identification under § 5 DDG
 * and, for journalistic-editorial content, § 18 (2) MStV. Name, address and email come from the
 * controller; the rest from `imprint`. A section appears only when the registry holds its data.
 */
export function imprint(doc: Doc, section: Imprint): string {
  const { t, registry } = doc;
  const { controller } = registry;
  const body: string[] = [`# ${t('imprint.title')}`, ''];

  body.push(`## ${t('imprint.provider.heading')}`, '');
  const address = controller.address ?? doc.missing('controller.address', t('slot.imprint_address'));
  body.push(
    ...paragraph([
      `**${controller.name}**`,
      ...(section.legalForm === undefined ? [] : [t('imprint.legal_form', { legalForm: section.legalForm })]),
      address,
    ]),
  );
  if (section.representedBy !== undefined && section.representedBy.length > 0) {
    body.push(t('imprint.represented_by', { names: section.representedBy.join(', ') }), '');
  }

  body.push(`## ${t('imprint.contact.heading')}`, '');
  if (section.phone === undefined && section.contactForm === undefined) {
    doc.gap({
      code: 'imprint_second_contact_missing',
      severity: 'advisory',
      subject: 'imprint.phone',
      message:
        'The imprint names only an email address. § 5 (1) no. 2 DDG asks for a fast, direct way of getting in touch, and the common reading is the email address plus a second channel. Add "phone" (or "contactForm") under imprint.',
    });
  }
  body.push(
    ...paragraph([
      t('imprint.contact.email', { email: controller.contact }),
      ...(section.phone === undefined ? [] : [t('imprint.contact.phone', { phone: section.phone })]),
      ...(section.contactForm === undefined ? [] : [t('imprint.contact.form', { link: `[${section.contactForm}](${section.contactForm})` })]),
    ]),
  );

  const { register } = section;
  if (register !== undefined) {
    body.push(`## ${t('imprint.register.heading')}`, '');
    body.push(
      ...paragraph([
        t(`imprint.register.${register.type}`),
        t('imprint.register.court', { court: register.court }),
        t('imprint.register.number', { number: register.number }),
      ]),
    );
  }

  if (section.vatId !== undefined) {
    body.push(`## ${t('imprint.vat.heading')}`, '', t('imprint.vat.body', { vatId: section.vatId }), '');
  }
  if (section.businessId !== undefined) {
    body.push(`## ${t('imprint.business_id.heading')}`, '', t('imprint.business_id.body', { businessId: section.businessId }), '');
  }

  const editor = section.editorialResponsible;
  if (editor !== undefined) {
    body.push(`## ${t('imprint.editorial.heading')}`, '', ...paragraph([editor.name, editor.address]));
  }

  return doc.markdown(body);
}
