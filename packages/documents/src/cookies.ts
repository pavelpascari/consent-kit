import { parseDuration } from '@consent-kit/schema';
import type { Artefact, ArtefactKind } from '@consent-kit/schema';
import type { Doc } from './context.ts';
import { compareStrings, jsonFile, mdCode, mdTable, sortedUnique } from './internal.ts';

const KIND_ORDER: readonly ArtefactKind[] = ['cookie', 'storage', 'script', 'iframe', 'pixel', 'endpoint', 'stylesheet', 'font', 'media'];

interface CookieTableEntry {
  id: string;
  kind: ArtefactKind;
  /** Storage area for `kind: storage`. */
  area: 'local' | 'session' | 'indexeddb' | null;
  kindLabel: string;
  /** Exact cookie name, storage key, or URL. Null when the artefact is declared by pattern. */
  name: string | null;
  /** RegExp source, for artefacts declared by pattern. */
  pattern: string | null;
  /** The registry value: "session" or "<n>d" for a cookie, "persistent" or "<n>d" for storage that declares one. Null otherwise. */
  duration: string | null;
  /** The duration in words. Null where the registry declares none and no technical default exists. */
  durationLabel: string | null;
  purposes: { id: string; title: string; basis: string }[];
  /** True when at least one of the purposes is based on consent. */
  consentRequired: boolean;
  processor: { id: string; name: string } | null;
  description: string | null;
}

function kindLabel(doc: Doc, artefact: Artefact): string {
  return artefact.kind === 'storage' ? doc.t(`kind.storage.${artefact.area}`) : doc.t(`kind.${artefact.kind}`);
}

function matcher(artefact: Artefact): { name: string | null; pattern: string | null } {
  switch (artefact.kind) {
    case 'cookie':
      return { name: artefact.name ?? null, pattern: artefact.pattern ?? null };
    case 'storage':
      return { name: artefact.key ?? null, pattern: artefact.pattern ?? null };
    case 'script':
    case 'iframe':
    case 'stylesheet':
    case 'font':
    case 'media':
      return { name: artefact.src, pattern: null };
    case 'pixel':
    case 'endpoint':
      return { name: artefact.url, pattern: null };
  }
}

function durationLabel(doc: Doc, artefact: Artefact): string | null {
  if (artefact.kind === 'cookie') {
    const parsed = parseDuration(artefact.duration);
    if (parsed?.form === 'session') return doc.t('duration.session');
    if (parsed?.form === 'fixed') return doc.days(parsed.days);
    return artefact.duration;
  }
  if (artefact.kind === 'storage') {
    const parsed = artefact.duration === undefined ? undefined : parseDuration(artefact.duration);
    if (parsed?.form === 'fixed') return doc.days(parsed.days);
    if (parsed?.form === 'persistent') return doc.t('duration.storage_persistent');
    if (artefact.area === 'session') return doc.t('duration.storage_session');
    doc.gap({
      code: 'storage_lifetime_undeclared',
      severity: 'advisory',
      subject: `artefacts.${artefact.id}.duration`,
      message: `The storage artefact "${artefact.id}" has no declared lifetime; the table says it stays until deleted, which is what the browser does by default. Add "duration: persistent" to confirm that, or "duration: <n>d" if your code deletes it sooner.`,
    });
    return doc.t('duration.storage_persistent');
  }
  return null;
}

function entries(doc: Doc): CookieTableEntry[] {
  return [...doc.registry.artefacts]
    .sort((a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) || compareStrings(a.id, b.id))
    .map((artefact) => {
      const purposes = sortedUnique(artefact.purposes).map((id) => ({ id, title: doc.purposeTitle(id), basis: doc.purpose(id)?.basis ?? '' }));
      const processor = doc.processor(artefact.processor);
      return {
        id: artefact.id,
        kind: artefact.kind,
        area: artefact.kind === 'storage' ? artefact.area : null,
        kindLabel: kindLabel(doc, artefact),
        ...matcher(artefact),
        duration: artefact.kind === 'cookie' ? artefact.duration : artefact.kind === 'storage' ? (artefact.duration ?? null) : null,
        durationLabel: durationLabel(doc, artefact),
        purposes,
        consentRequired: purposes.some((purpose) => purpose.basis === 'consent'),
        processor: processor ? { id: processor.id, name: processor.name } : null,
        description: doc.text(artefact.description) ?? null,
      };
    });
}

/** The cookie and storage table of one locale: Markdown for the privacy page, JSON for anything else. */
export function cookieTable(doc: Doc): { markdown: string; json: string } {
  const { t } = doc;
  const list = entries(doc);
  const body = [`# ${t('cookies.title')}`, '', t('cookies.intro'), ''];
  if (list.length === 0) {
    body.push(t('cookies.empty'), '');
  } else {
    body.push(
      ...mdTable(
        [t('table.kind'), t('table.name'), t('table.duration'), t('table.purpose'), t('table.processor'), t('table.consent_required')],
        list.map((entry) => [
          entry.kindLabel,
          entry.name !== null ? mdCode(entry.name) : t('cookies.pattern', { pattern: mdCode(entry.pattern ?? '') }),
          entry.durationLabel ?? '—',
          entry.purposes.map((purpose) => purpose.title).join(', ') + (entry.description === null ? '' : `: ${entry.description}`),
          entry.processor?.name ?? '—',
          entry.consentRequired ? t('common.yes') : t('common.no'),
        ]),
      ),
      '',
    );
  }
  const markdown = doc.markdown(body);
  return { markdown, json: jsonFile({ _meta: doc.meta(), entries: list }) };
}
