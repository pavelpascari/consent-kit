import type { LawfulBasis } from '@consent-kit/schema';
import type { Doc } from './context.ts';
import { compareStrings, jsonFile, sortById } from './internal.ts';

export interface FieldNotice {
  purpose: string;
  basis: LawfulBasis;
  /**
   * `notice`: text shown next to the field. `consent_checkbox`: label of a checkbox that the
   * visitor has to tick before the field may be used for this purpose.
   */
  kind: 'notice' | 'consent_checkbox';
  /** Only for `consent_checkbox`, and always false: consent is never pre-ticked. */
  preChecked?: false;
  required: boolean;
  text: string;
  /** `registry`: the field's own `notice`. `generated`: written from the purpose with the phrase library. */
  source: 'registry' | 'generated';
}

/** Collection point id → field name → the string shown at the field. */
export type FieldNotices = Record<string, Record<string, FieldNotice>>;

/** The field notices of one locale, as the JSON file the collection gate reads. */
export function fieldNotices(doc: Doc): string {
  const { t } = doc;
  const notices: FieldNotices = {};
  for (const point of sortById(doc.registry.collectionPoints)) {
    const fields: Record<string, FieldNotice> = {};
    for (const field of [...point.fields].sort((a, b) => compareStrings(a.name, b.name))) {
      const purpose = doc.purpose(field.purpose);
      if (!purpose) continue;
      const consent = purpose.basis === 'consent';
      const own = doc.text(field.notice);
      let text: string;
      if (own !== undefined) {
        text = own;
      } else {
        const params = {
          title: doc.text(purpose.title) ?? purpose.id,
          description: doc.text(purpose.description) ?? '',
          retention: doc.retention(purpose.retention),
        };
        text = consent
          ? t('notice.consent_label', params)
          : purpose.basis === 'legitimate_interest'
            ? t('notice.legitimate_interest', { ...params, basis: t('basis.legitimate_interest') })
            : t('notice.default', { ...params, basis: t(`basis.${purpose.basis}`) });
      }
      fields[field.name] = {
        purpose: purpose.id,
        basis: purpose.basis,
        kind: consent ? 'consent_checkbox' : 'notice',
        ...(consent ? { preChecked: false as const } : {}),
        required: field.required === true,
        text: text.replace(/\s+/g, ' ').trim(),
        source: own !== undefined ? 'registry' : 'generated',
      };
    }
    notices[point.id] = fields;
  }
  return jsonFile({ _meta: doc.meta(), notices });
}
