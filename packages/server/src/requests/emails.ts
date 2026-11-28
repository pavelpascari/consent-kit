import { isoDay } from './dates.ts';
import type { SubjectRequestLocale, SubjectRequestManifest } from './manifest.ts';
import { effectiveDueAt, type SubjectRequestRecord } from './store.ts';

/**
 * Fills `{name}` placeholders in one pass: a value that itself contains braces (an email
 * address may) is never read as a placeholder. Unknown names stay as they are.
 */
export function fill(template: string, values: Readonly<Record<string, string | number>>): string {
  return template.replace(/\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (match, name: string) => (Object.hasOwn(values, name) ? String(values[name]) : match));
}

/** The manifest's texts of a locale, falling back to the default locale. */
export function localeOf(manifest: SubjectRequestManifest, locale: string | undefined): SubjectRequestLocale {
  return manifest.locales[locale ?? ''] ?? (manifest.locales[manifest.defaultLocale] as SubjectRequestLocale);
}

export interface NotificationFacts {
  /** Whether the browser sent the consent cookie with the request. */
  cookie: boolean;
  /** How many stored receipts its consent id matches; `null` when they could not be counted (or there is no receipt store). */
  receipts: number | null;
}

/**
 * The email to the controller's mailbox: in the manifest's default locale, with Reply-To set to
 * the requester. It names the request and its deadline, says whether the consent cookie came
 * along and how many receipts it matches (a count, never their contents), and carries the
 * fulfilment checklist of the request type.
 */
export function notificationEmail(manifest: SubjectRequestManifest, request: SubjectRequestRecord, facts: NotificationFacts): { subject: string; text: string; replyTo: string } {
  const { texts, checklists } = localeOf(manifest, manifest.defaultLocale);
  const type = texts.typeLabels[request.type];
  const cookie = facts.cookie ? fill(texts.cookiePresent, { count: facts.receipts ?? '?' }) : texts.cookieAbsent;
  const confirmed = manifest.requesterEmail === null ? texts.confirmedNotAsked : request.status === 'confirmed' ? request.confirmedAt ?? '' : texts.confirmedPending;
  return {
    subject: fill(texts.notification.subject, { id: request.id, type }),
    text: fill(texts.notification.body, {
      type,
      email: request.email,
      id: request.id,
      received: request.receivedAt,
      due: isoDay(new Date(effectiveDueAt(request))),
      cookie,
      confirmed,
      details: request.details ?? texts.noDetails,
      checklist: checklists[request.type] ?? '',
    }),
    replyTo: request.email,
  };
}

/** The email to the requester, in the locale of the form they used. */
export function confirmationEmail(manifest: SubjectRequestManifest, request: SubjectRequestRecord, link: string, days: number): { subject: string; text: string } {
  const { texts } = localeOf(manifest, request.locale);
  return {
    subject: texts.confirmation.subject,
    text: fill(texts.confirmation.body, { type: texts.typeLabels[request.type], link, days }),
  };
}

/** The reminder to the controller's mailbox, listing open requests; `null` when there are none. */
export function reminderEmail(
  manifest: SubjectRequestManifest,
  requests: readonly SubjectRequestRecord[],
  options: { now: Date; withinDays: number },
): { subject: string; text: string } | null {
  if (requests.length === 0) return null;
  const { texts } = localeOf(manifest, manifest.defaultLocale);
  const now = options.now.toISOString();
  const items = requests.map((request) => {
    const due = effectiveDueAt(request);
    const line = fill(texts.reminder.item, { id: request.id, type: texts.typeLabels[request.type], email: request.email, received: isoDay(new Date(request.receivedAt)), due: isoDay(new Date(due)) });
    return line + (due < now ? texts.reminder.overdue : '') + (request.notifiedAt === null ? texts.reminder.notNotified : '');
  });
  return {
    subject: fill(texts.reminder.subject, { count: requests.length }),
    text: fill(texts.reminder.body, { days: options.withinDays, items: items.join('\n') }),
  };
}
