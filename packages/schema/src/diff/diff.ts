import { subjectRequestPurpose, SUBJECT_REQUESTS_PURPOSE_ID } from '../subject-requests.ts';
import type {
  Artefact,
  CollectionField,
  CollectionPoint,
  LocalizedText,
  Processor,
  Purpose,
  Registry,
} from '../types.ts';
import { compareDurations, durationEvent, parseDuration } from './duration.ts';
import {
  CHANGE_KINDS,
  isClassification,
  isMaterial,
  severity,
  strictest,
  type AffectedPurpose,
  type Change,
  type ChangeKind,
  type Classification,
  type Consequence,
  type Overrides,
  type RegistryDiff,
  type RejectedOverride,
  type VersionIssue,
} from './model.ts';
import { isMeaningNeutral } from './text.ts';

/** The key an override uses to address a change. */
export function changeKey(kind: ChangeKind, path: string): string {
  return `${kind}@${path}`;
}

/**
 * Classifies every difference between the last released registry and the new one, following the
 * spec's material-change rule (section 11). Pure: same inputs, same output, nothing mutated.
 *
 * Rules worth knowing before reading the result:
 *
 * - **Identity is by `id`** (collection-point fields: by `name` within their point). A renamed id
 *   is therefore a removal plus an addition, and the addition is material. There is no rename
 *   detection, on purpose: the compiler cannot prove two ids mean the same thing.
 * - **Attribution.** An artefact change affects the artefact's purposes. A processor change
 *   affects every purpose that, in `next`, has an artefact using that processor or lists it under
 *   `processors`; only a processor referenced nowhere (which the validator rejects) cannot be
 *   attributed and is charged to every purpose. A glossary entry (data category, data subject
 *   category, retention event) affects the purposes that use its id. A `receipts` change affects
 *   the consent purposes, on either side. A `subjectRequests` change affects the built-in
 *   purpose `subject-requests` (`subjectRequestPurpose`), which takes part in the diff as a
 *   purpose of whichever side has the section, so a processor it names is attributed to it
 *   too. Its own fields are never diffed as a purpose's: the section's rules classify them.
 *   An `imprint` change affects no purpose: the imprint describes no processing.
 *   Controller and other registry-wide changes affect
 *   every purpose. References to undeclared purposes are skipped:
 *   the validator rejects those registries.
 * - **Columns.** Each affected purpose is classified by the table column for its basis. A purpose
 *   counts as a consent purpose when its basis is consent on either side of the diff.
 * - **Strict default.** A field this function does not know is compared structurally and any
 *   difference is reported as `*.unclassified_changed`, which is material.
 * - **Order is not content.** Reordering a list (purposes, locales, data categories, an
 *   artefact's purposes) is not a change.
 * - **Overrides escalate only.** An override that would lower a classification, names a change
 *   that does not exist, or is not a classification is ignored and listed in `rejectedOverrides`.
 * - **A version bump is not a change.** `Purpose.version` never appears in `changes`; it is
 *   checked against them in the summary.
 *
 * Both registries are expected to have passed schema validation.
 */
export function diffRegistry(
  previous: Registry,
  next: Registry,
  overrides: Overrides = {},
): RegistryDiff {
  const raw: RawChange[] = [];
  const ctx: Context = {
    previous,
    next,
    allPurposes: next.purposes.map((purpose) => purpose.id),
    emit: (kind, path, purposes, before, after, note) => {
      raw.push({ kind, path, purposes, before, after, note });
    },
  };

  diffTopLevel(ctx);
  diffPurposes(ctx);
  diffProcessors(ctx);
  diffArtefacts(ctx);
  diffCollectionPoints(ctx);

  const previousPurposes = byId(withBuiltIn(previous));
  const nextPurposes = byId(withBuiltIn(next));
  const rejectedOverrides: RejectedOverride[] = [];
  const seenKeys = new Set<string>();
  const changes = raw.map((change) => {
    const key = changeKey(change.kind, change.path);
    seenKeys.add(key);
    return classify(change, key, previousPurposes, nextPurposes, overrides, rejectedOverrides);
  });
  for (const key of Object.keys(overrides)) {
    if (seenKeys.has(key)) continue;
    const requested: unknown = overrides[key];
    rejectedOverrides.push({
      key,
      requested,
      reason: isClassification(requested) ? 'unknown_change' : 'invalid_classification',
    });
  }

  return {
    changes,
    // The built-in purpose has no version of its own to bump: it is checked as the section.
    ...summarise(changes, byId(previous.purposes), byId(next.purposes)),
    rejectedOverrides,
  };
}

/**
 * The consent revision after releasing `diff`. In v1 re-consent is global: one counter, bumped by
 * exactly 1 when any consent purpose was added or materially changed, otherwise left alone.
 */
export function nextRevision(previousRevision: number, diff: RegistryDiff): number {
  if (!Number.isSafeInteger(previousRevision) || previousRevision < 0) {
    throw new RangeError(`revision must be a non-negative integer, got ${previousRevision}`);
  }
  return diff.reconsentRequired ? previousRevision + 1 : previousRevision;
}

// ---------------------------------------------------------------------------------------------
// Collecting differences
// ---------------------------------------------------------------------------------------------

interface RawChange {
  kind: ChangeKind;
  path: string;
  purposes: readonly string[];
  before: unknown;
  after: unknown;
  note: string | undefined;
}

interface Context {
  previous: Registry;
  next: Registry;
  /** Ids of every purpose in `next`. */
  allPurposes: readonly string[];
  emit(
    kind: ChangeKind,
    path: string,
    purposes: readonly string[],
    before: unknown,
    after: unknown,
    note?: string,
  ): void;
}

const REGISTRY_KEYS = new Set([
  'version',
  'controller',
  'locales',
  'defaultLocale',
  'purposes',
  'processors',
  'artefacts',
  'collectionPoints',
  'dataCategories',
  'dataSubjectCategories',
  'retentionEvents',
  'securityMeasures',
  'csp',
  'receipts',
  'subjectRequests',
  'imprint',
]);

const CONTROLLER_KINDS: Readonly<Record<string, ChangeKind>> = {
  dpo: 'controller.dpo_changed',
  supervisoryAuthority: 'controller.supervisory_authority_changed',
  euRepresentative: 'controller.eu_representative_changed',
};

function diffTopLevel(ctx: Context): void {
  const { previous, next, allPurposes, emit } = ctx;
  if (previous.version !== next.version) {
    emit('registry.format_version_changed', 'version', allPurposes, previous.version, next.version);
  }

  for (const key of unionKeys(previous.controller, next.controller)) {
    const before = field(previous.controller, key);
    const after = field(next.controller, key);
    if (!deepEqual(before, after)) {
      emit(CONTROLLER_KINDS[key] ?? 'controller.changed', `controller.${key}`, allPurposes, before, after);
    }
  }

  const { added, removed } = setDiff(previous.locales, next.locales);
  for (const locale of added) {
    emit('registry.locale_added', `locales.${locale}`, allPurposes, undefined, locale);
  }
  for (const locale of removed) {
    emit('registry.locale_removed', `locales.${locale}`, allPurposes, locale, undefined);
  }
  if (previous.defaultLocale !== next.defaultLocale) {
    emit(
      'registry.default_locale_changed',
      'defaultLocale',
      allPurposes,
      previous.defaultLocale,
      next.defaultLocale,
    );
  }

  if (!deepEqual(previous.securityMeasures, next.securityMeasures)) {
    emit('registry.security_measures_changed', 'securityMeasures', allPurposes, previous.securityMeasures, next.securityMeasures);
  }
  diffGlossaries(ctx);
  diffCsp(ctx);
  diffReceipts(ctx);
  diffSubjectRequests(ctx);
  diffImprint(ctx);

  diffUnknownKeys(ctx, 'registry.unclassified_changed', '', allPurposes, previous, next, REGISTRY_KEYS);
}

/**
 * The `csp` section, as the set of things that make the policy weaker than strict: every
 * allowed (directive, source) pair, report-only, and a dropped `upgrade-insecure-requests`.
 * One more of them is a loosening, one fewer a tightening. Registry-wide: every purpose.
 */
function diffCsp(ctx: Context): void {
  const { previous, next, allPurposes, emit } = ctx;
  const loosenings = (registry: Registry): Map<string, string | undefined> => {
    const out = new Map<string, string | undefined>();
    for (const entry of registry.csp?.allow ?? []) {
      for (const source of entry.sources) out.set(`allow.${entry.directive}.${source}`, entry.reason);
    }
    if (registry.csp?.reportOnly === true) out.set('reportOnly', undefined);
    if (registry.csp?.upgradeInsecureRequests === false) out.set('upgradeInsecureRequests', undefined);
    return out;
  };
  const before = loosenings(previous);
  const after = loosenings(next);
  const value = (key: string, registry: Registry): unknown =>
    key === 'reportOnly' ? registry.csp?.reportOnly : key === 'upgradeInsecureRequests' ? registry.csp?.upgradeInsecureRequests : undefined;
  for (const [key, reason] of after) {
    if (!before.has(key)) {
      emit('csp.loosened', `csp.${key}`, allPurposes, key.startsWith('allow.') ? undefined : value(key, previous), key.startsWith('allow.') ? reason : value(key, next));
    } else if (before.get(key) !== reason) {
      emit('csp.reason_changed', `csp.${key}.reason`, allPurposes, before.get(key), reason);
    }
  }
  for (const [key, reason] of before) {
    if (!after.has(key)) {
      emit('csp.tightened', `csp.${key}`, allPurposes, key.startsWith('allow.') ? reason : value(key, previous), key.startsWith('allow.') ? undefined : value(key, next));
    }
  }
  for (const key of ['reportUri', 'reportTo'] as const) {
    if (previous.csp?.[key] !== next.csp?.[key]) {
      emit('csp.reporting_changed', `csp.${key}`, allPurposes, previous.csp?.[key], next.csp?.[key]);
    }
  }
  // An explicit `false`/`true` that only restates the default is not a change of the policy.
}

/**
 * The `receipts` section: an endpoint, an opt-out, or nothing. Attributed to the purposes that
 * are based on consent on either side, since receipts prove their decisions.
 */
function diffReceipts(ctx: Context): void {
  const { previous, next, emit } = ctx;
  const before = previous.receipts;
  const after = next.receipts;
  if (deepEqual(before, after)) return;
  const consent = unique([...previous.purposes, ...next.purposes].filter((purpose) => purpose.basis === 'consent').map((purpose) => purpose.id));
  if (after === undefined) {
    emit('receipts.removed', 'receipts', consent, before, undefined);
  } else if ('endpoint' in after) {
    if (before !== undefined && 'endpoint' in before) emit('receipts.endpoint_changed', 'receipts.endpoint', consent, before.endpoint, after.endpoint);
    else emit('receipts.endpoint_declared', 'receipts.endpoint', consent, before, after.endpoint);
  } else if (before !== undefined && 'optOut' in before) {
    emit('receipts.opt_out_reason_changed', 'receipts.optOut.reason', consent, before.optOut.reason, after.optOut.reason);
  } else {
    emit('receipts.opted_out', 'receipts.optOut', consent, before, after);
  }
}

const SUBJECT_REQUEST_KEYS = new Set(['endpoint', 'notify', 'types', 'retention', 'requesterEmail']);

/** The `subjectRequests` section. Attributed to the built-in purpose it adds. */
function diffSubjectRequests(ctx: Context): void {
  const { emit } = ctx;
  const before = ctx.previous.subjectRequests;
  const after = ctx.next.subjectRequests;
  if (deepEqual(before, after)) return;
  const self = [SUBJECT_REQUESTS_PURPOSE_ID];
  const path = 'subjectRequests';
  if (before === undefined) return emit('subject_requests.added', path, self, undefined, after);
  if (after === undefined) return emit('subject_requests.removed', path, self, before, undefined);

  if (before.endpoint !== after.endpoint) emit('subject_requests.endpoint_changed', `${path}.endpoint`, self, before.endpoint, after.endpoint);
  if (before.notify !== after.notify) emit('subject_requests.notify_changed', `${path}.notify`, self, before.notify, after.notify);
  const types = setDiff(before.types, after.types);
  for (const type of types.added) emit('subject_requests.type_added', `${path}.types.${type}`, self, undefined, type);
  for (const type of types.removed) emit('subject_requests.type_removed', `${path}.types.${type}`, self, type, undefined);
  if (before.retention !== after.retention) {
    const suffix = ({ equal: 'reformatted', longer: 'longer', shorter: 'shorter', incomparable: 'changed' } as const)[compareDurations(before.retention, after.retention)];
    emit(`subject_requests.retention_${suffix}`, `${path}.retention`, self, before.retention, after.retention);
  }
  const was = before.requesterEmail?.processor;
  const is = after.requesterEmail?.processor;
  if (was === undefined && is !== undefined) emit('subject_requests.requester_email_added', `${path}.requesterEmail`, self, before.requesterEmail, after.requesterEmail);
  else if (was !== undefined && is === undefined) emit('subject_requests.requester_email_removed', `${path}.requesterEmail`, self, before.requesterEmail, after.requesterEmail);
  else if (was !== is) emit('subject_requests.requester_email_processor_changed', `${path}.requesterEmail.processor`, self, was, is);
  if (before.requesterEmail !== undefined && after.requesterEmail !== undefined) {
    diffUnknownKeys(ctx, 'subject_requests.unclassified_changed', `${path}.requesterEmail`, self, before.requesterEmail, after.requesterEmail, new Set(['processor']));
  }
  diffUnknownKeys(ctx, 'subject_requests.unclassified_changed', path, self, before, after, SUBJECT_REQUEST_KEYS);
}

/** The `imprint` section, field by field. Attributed to no purpose: the imprint describes no processing. */
function diffImprint(ctx: Context): void {
  const { emit } = ctx;
  const before = ctx.previous.imprint;
  const after = ctx.next.imprint;
  if (deepEqual(before, after)) return;
  if (before === undefined) return emit('imprint.added', 'imprint', [], undefined, after);
  if (after === undefined) return emit('imprint.removed', 'imprint', [], before, undefined);
  for (const key of unionKeys(before, after)) {
    const was = field(before, key);
    const is = field(after, key);
    if (!deepEqual(was, is)) emit('imprint.changed', `imprint.${key}`, [], was, is);
  }
}

/** The registry's purposes plus the built-in one its `subjectRequests` section adds. */
function withBuiltIn(registry: Registry): Purpose[] {
  const builtIn = subjectRequestPurpose(registry);
  return builtIn === undefined ? registry.purposes : [...registry.purposes, { ...builtIn, title: {}, description: {} }];
}

/**
 * The id-to-name maps. An entry is attributed to the purposes that use its id in `next`; an
 * entry nothing uses affects no purpose.
 */
function diffGlossaries(ctx: Context): void {
  const { previous, next, emit } = ctx;
  const using = (uses: (purpose: Purpose) => boolean): string[] => next.purposes.filter(uses).map((purpose) => purpose.id);
  const entries = <T>(map: Record<string, T> | undefined): [string, T][] => Object.entries(map ?? {});
  const each = <T>(
    before: Record<string, T> | undefined,
    after: Record<string, T> | undefined,
    visit: (id: string, was: T | undefined, is: T | undefined) => void,
  ): void => {
    const was = new Map(entries(before));
    const is = new Map(entries(after));
    for (const id of unique([...is.keys(), ...was.keys()])) visit(id, was.get(id), is.get(id));
  };

  each(previous.dataCategories, next.dataCategories, (id, was, is) => {
    const path = `dataCategories.${id}`;
    const purposes = using((purpose) => purpose.dataCategories.includes(id));
    if (!was) emit('data_category.added', path, purposes, undefined, is);
    if (!is) return emit('data_category.removed', path, purposes, was, undefined);
    if (was) diffText(ctx, 'data_category.title', `${path}.title`, purposes, was.title, is.title);
    // A category that arrives already flagged is as much a new statement as a flag that is switched on.
    if (Boolean(was?.special) !== Boolean(is.special)) {
      emit(is.special ? 'data_category.special_flagged' : 'data_category.special_unflagged', `${path}.special`, purposes, was?.special, is.special);
    }
  });

  each(previous.dataSubjectCategories, next.dataSubjectCategories, (id, was, is) => {
    const path = `dataSubjectCategories.${id}`;
    const purposes = using((purpose) => (purpose.dataSubjects ?? []).includes(id));
    if (!was) return emit('data_subject_category.added', path, purposes, undefined, is);
    if (!is) return emit('data_subject_category.removed', path, purposes, was, undefined);
    diffText(ctx, 'data_subject_category.title', `${path}.title`, purposes, was.title, is.title);
  });

  each(previous.retentionEvents, next.retentionEvents, (id, was, is) => {
    const path = `retentionEvents.${id}`;
    const purposes = using((purpose) => durationEvent(parseDuration(purpose.retention)) === id);
    if (!was) return emit('retention_event.added', path, purposes, undefined, is);
    if (!is) return emit('retention_event.removed', path, purposes, was, undefined);
    diffText(ctx, 'retention_event.description', path, purposes, was, is);
  });
}

const PURPOSE_KEYS = new Set([
  'id',
  'version',
  'basis',
  'title',
  'description',
  'dataCategories',
  'retention',
  'default',
  'legitimateInterest',
  'automatedDecisionMaking',
  'dataSubjects',
  'processors',
]);

function diffPurposes(ctx: Context): void {
  const { emit } = ctx;
  pair(ctx.previous.purposes, ctx.next.purposes, (before, after, id) => {
    const path = `purposes.${id}`;
    const self = [id];
    if (!before) return emit('purpose.added', path, self, undefined, after);
    if (!after) return emit('purpose.removed', path, self, before, undefined);

    if (before.basis !== after.basis) {
      emit('purpose.basis_changed', `${path}.basis`, self, before.basis, after.basis);
    }
    diffText(ctx, 'purpose.title', `${path}.title`, self, before.title, after.title);
    diffText(ctx, 'purpose.description', `${path}.description`, self, before.description, after.description);

    const categories = setDiff(before.dataCategories, after.dataCategories);
    for (const category of categories.added) {
      emit('purpose.data_category_added', `${path}.dataCategories.${category}`, self, undefined, category);
    }
    for (const category of categories.removed) {
      emit('purpose.data_category_removed', `${path}.dataCategories.${category}`, self, category, undefined);
    }

    diffDuration(ctx, 'purpose.retention', `${path}.retention`, self, before.retention, after.retention);

    // An omitted default means "denied"; only an explicit "denied" is provably the narrow side.
    const defaultBefore = before.default ?? 'denied';
    const defaultAfter = after.default ?? 'denied';
    if (defaultBefore !== defaultAfter) {
      emit(
        defaultAfter === 'denied' ? 'purpose.default_denied' : 'purpose.default_granted',
        `${path}.default`,
        self,
        before.default,
        after.default,
      );
    }

    if (before.legitimateInterest === undefined && after.legitimateInterest !== undefined) {
      emit('purpose.legitimate_interest_added', `${path}.legitimateInterest`, self, undefined, after.legitimateInterest);
    } else if (before.legitimateInterest !== undefined && after.legitimateInterest === undefined) {
      emit('purpose.legitimate_interest_removed', `${path}.legitimateInterest`, self, before.legitimateInterest, undefined);
    } else {
      diffText(ctx, 'purpose.legitimate_interest', `${path}.legitimateInterest`, self, before.legitimateInterest, after.legitimateInterest);
    }

    const admBefore = before.automatedDecisionMaking;
    const admAfter = after.automatedDecisionMaking;
    if (!deepEqual(admBefore, admAfter)) {
      const had = admBefore !== undefined && admBefore !== false;
      const has = admAfter !== undefined && admAfter !== false;
      // Withdrawing the statement altogether (a value becoming undefined) is not a kind of its
      // own: the validator rejects that registry, and "removed"/"declared none" describe the effect.
      const kind = has ? (had ? 'purpose.adm_changed' : 'purpose.adm_introduced') : had ? 'purpose.adm_removed' : 'purpose.adm_declared_none';
      emit(kind, `${path}.automatedDecisionMaking`, self, admBefore, admAfter);
    }

    const subjects = setDiff(before.dataSubjects ?? [], after.dataSubjects ?? []);
    for (const subject of subjects.added) {
      emit('purpose.data_subject_added', `${path}.dataSubjects.${subject}`, self, undefined, subject);
    }
    for (const subject of subjects.removed) {
      emit('purpose.data_subject_removed', `${path}.dataSubjects.${subject}`, self, subject, undefined);
    }

    const recipients = setDiff(before.processors ?? [], after.processors ?? []);
    for (const processor of recipients.added) {
      emit('purpose.processor_added', `${path}.processors.${processor}`, self, undefined, processor);
    }
    for (const processor of recipients.removed) {
      emit('purpose.processor_removed', `${path}.processors.${processor}`, self, processor, undefined);
    }
    if ((before.processors === undefined) !== (after.processors === undefined) && recipients.added.length + recipients.removed.length === 0) {
      emit('purpose.processors_stated', `${path}.processors`, self, before.processors, after.processors);
    }

    diffUnknownKeys(ctx, 'purpose.unclassified_changed', path, self, before, after, PURPOSE_KEYS);
  });
}

const PROCESSOR_KEYS = new Set([
  'id',
  'name',
  'role',
  'legalEntity',
  'country',
  'firstParty',
  'transferMechanism',
  'dpaUrl',
  'privacyUrl',
  'subjectRequestProcess',
]);

const UNATTRIBUTED_PROCESSOR =
  'No artefact uses this processor and no purpose lists it, so the change cannot be attributed and is charged to every purpose.';

function diffProcessors(ctx: Context): void {
  const { emit } = ctx;
  const usedBy = (registry: Registry, processorId: string): string[] =>
    unique([
      ...registry.artefacts
        .filter((artefact) => artefact.processor === processorId)
        .flatMap((artefact) => artefact.purposes),
      ...withBuiltIn(registry)
        .filter((purpose) => (purpose.processors ?? []).includes(processorId))
        .map((purpose) => purpose.id),
    ]);

  pair(ctx.previous.processors, ctx.next.processors, (before, after, id) => {
    const path = `processors.${id}`;
    if (!after) {
      return emit('processor.removed', path, usedBy(ctx.previous, id), before, undefined);
    }

    const users = usedBy(ctx.next, id);
    const purposes = users.length > 0 ? users : ctx.allPurposes;
    const note = users.length > 0 ? undefined : UNATTRIBUTED_PROCESSOR;
    const changed = (kind: ChangeKind, key: keyof Processor & string): void => {
      emit(kind, `${path}.${key}`, purposes, before?.[key], after[key], note);
    };

    if (!before) return emit('processor.added', path, purposes, undefined, after, note);

    if (before.name !== after.name) {
      changed(
        isMeaningNeutral(before.name, after.name)
          ? 'processor.name_formatting_changed'
          : 'processor.name_changed',
        'name',
      );
    }
    if (before.legalEntity !== after.legalEntity) {
      const neutral =
        before.legalEntity !== undefined &&
        after.legalEntity !== undefined &&
        isMeaningNeutral(before.legalEntity, after.legalEntity);
      changed(
        neutral ? 'processor.legal_entity_formatting_changed' : 'processor.legal_entity_changed',
        'legalEntity',
      );
    }
    if (before.country !== after.country) changed('processor.country_changed', 'country');
    if (before.transferMechanism !== after.transferMechanism) {
      changed('processor.transfer_changed', 'transferMechanism');
    }
    if (Boolean(before.firstParty) !== Boolean(after.firstParty)) {
      changed('processor.first_party_changed', 'firstParty');
    }
    // An omitted role means "processor".
    if ((before.role ?? 'processor') !== (after.role ?? 'processor')) changed('processor.role_changed', 'role');
    for (const key of ['dpaUrl', 'privacyUrl', 'subjectRequestProcess'] as const) {
      if (before[key] !== after[key]) changed('processor.metadata_changed', key);
    }

    diffUnknownKeys(ctx, 'processor.unclassified_changed', path, purposes, before, after, PROCESSOR_KEYS, note);
  });
}

const ARTEFACT_BASE_KEYS = ['id', 'kind', 'purposes', 'processor', 'description'];
const ARTEFACT_KEYS: Record<Artefact['kind'], ReadonlySet<string>> = {
  script: new Set([...ARTEFACT_BASE_KEYS, 'src']),
  cookie: new Set([
    ...ARTEFACT_BASE_KEYS,
    'name',
    'pattern',
    'duration',
    'domain',
    'sameSite',
    'secure',
    'httpOnly',
  ]),
  storage: new Set([...ARTEFACT_BASE_KEYS, 'area', 'key', 'pattern', 'duration']),
  iframe: new Set([...ARTEFACT_BASE_KEYS, 'src']),
  pixel: new Set([...ARTEFACT_BASE_KEYS, 'url']),
  endpoint: new Set([...ARTEFACT_BASE_KEYS, 'url']),
  stylesheet: new Set([...ARTEFACT_BASE_KEYS, 'src']),
  font: new Set([...ARTEFACT_BASE_KEYS, 'src']),
  media: new Set([...ARTEFACT_BASE_KEYS, 'src']),
};

function diffArtefacts(ctx: Context): void {
  const { emit } = ctx;
  pair(ctx.previous.artefacts, ctx.next.artefacts, (before, after, id) => {
    const path = `artefacts.${id}`;
    if (!before) return emit('artefact.added', path, after!.purposes, undefined, after);
    if (!after) return emit('artefact.removed', path, before.purposes, before, undefined);

    const purposes = after.purposes;
    const bound = setDiff(before.purposes, after.purposes);
    for (const purpose of bound.added) {
      emit('artefact.purpose_added', `${path}.purposes.${purpose}`, [purpose], undefined, purpose);
    }
    for (const purpose of bound.removed) {
      emit('artefact.purpose_removed', `${path}.purposes.${purpose}`, [purpose], purpose, undefined);
    }

    if (before.processor !== after.processor) {
      const kind =
        before.processor === undefined
          ? 'artefact.processor_added'
          : after.processor === undefined
            ? 'artefact.processor_removed'
            : 'artefact.processor_changed';
      emit(kind, `${path}.processor`, purposes, before.processor, after.processor);
    }

    diffText(ctx, 'artefact.description', `${path}.description`, purposes, before.description, after.description);

    if (before.kind !== after.kind) {
      // A different kind of thing under the same id: the kind-specific fields are not comparable.
      emit('artefact.kind_changed', `${path}.kind`, unique([...before.purposes, ...purposes]), before, after);
      return;
    }

    diffArtefactDetails(ctx, path, purposes, before, after);
    diffUnknownKeys(ctx, 'artefact.unclassified_changed', path, purposes, before, after, ARTEFACT_KEYS[after.kind]);
  });
}

function diffArtefactDetails(
  ctx: Context,
  path: string,
  purposes: readonly string[],
  before: Artefact,
  after: Artefact,
): void {
  const { emit } = ctx;
  if ('src' in before && 'src' in after) {
    // script, iframe, stylesheet, font, media: the caller has already checked that the kinds are equal.
    if (before.src !== after.src) {
      emit('artefact.target_changed', `${path}.src`, purposes, before.src, after.src);
    }
  } else if (
    (before.kind === 'pixel' && after.kind === 'pixel') ||
    (before.kind === 'endpoint' && after.kind === 'endpoint')
  ) {
    if (before.url !== after.url) {
      emit('artefact.target_changed', `${path}.url`, purposes, before.url, after.url);
    }
  } else if (before.kind === 'storage' && after.kind === 'storage') {
    if (before.area !== after.area) {
      emit('storage.area_changed', `${path}.area`, purposes, before.area, after.area);
    }
    diffMatcher(ctx, 'storage', 'key', path, purposes, before.key, before.pattern, after.key, after.pattern);
    if (before.duration === undefined && after.duration !== undefined) {
      emit('storage.duration_declared', `${path}.duration`, purposes, undefined, after.duration);
    } else if (before.duration !== undefined && after.duration === undefined) {
      emit('storage.duration_removed', `${path}.duration`, purposes, before.duration, undefined);
    } else if (before.duration !== undefined && after.duration !== undefined) {
      diffDuration(ctx, 'storage.duration', `${path}.duration`, purposes, before.duration, after.duration);
    }
  } else if (before.kind === 'cookie' && after.kind === 'cookie') {
    diffMatcher(ctx, 'cookie', 'name', path, purposes, before.name, before.pattern, after.name, after.pattern);
    diffDuration(ctx, 'cookie.duration', `${path}.duration`, purposes, before.duration, after.duration);
    if (before.domain !== after.domain) {
      emit('cookie.domain_changed', `${path}.domain`, purposes, before.domain, after.domain);
    }
    if (before.sameSite !== after.sameSite) {
      emit(
        sameSiteTightened(before.sameSite, after.sameSite)
          ? 'cookie.security_tightened'
          : 'cookie.security_loosened',
        `${path}.sameSite`,
        purposes,
        before.sameSite,
        after.sameSite,
      );
    }
    for (const flag of ['secure', 'httpOnly'] as const) {
      if (Boolean(before[flag]) !== Boolean(after[flag])) {
        emit(
          after[flag] ? 'cookie.security_tightened' : 'cookie.security_loosened',
          `${path}.${flag}`,
          purposes,
          before[flag],
          after[flag],
        );
      }
    }
  }
}

const SAME_SITE_RANK: Record<string, number> = { Strict: 0, Lax: 1, None: 2 };

/** Provably stricter only. An unset attribute falls back to a browser default nobody declared. */
function sameSiteTightened(before: string | undefined, after: string | undefined): boolean {
  const afterRank = after === undefined ? undefined : SAME_SITE_RANK[after];
  if (afterRank === undefined) return false;
  if (afterRank === 0) return true;
  const beforeRank = before === undefined ? undefined : SAME_SITE_RANK[before];
  return beforeRank !== undefined && afterRank < beforeRank;
}

function diffMatcher(
  ctx: Context,
  prefix: 'cookie' | 'storage',
  exactKey: 'name' | 'key',
  path: string,
  purposes: readonly string[],
  exactBefore: string | undefined,
  patternBefore: string | undefined,
  exactAfter: string | undefined,
  patternAfter: string | undefined,
): void {
  if (exactBefore === exactAfter && patternBefore === patternAfter) return;
  const wasExact = exactBefore !== undefined && patternBefore === undefined;
  const wasPattern = patternBefore !== undefined && exactBefore === undefined;
  const isExact = exactAfter !== undefined && patternAfter === undefined;
  const isPattern = patternAfter !== undefined && exactAfter === undefined;

  let kind: 'matcher_changed' | 'matcher_broadened' | 'matcher_narrowed' = 'matcher_changed';
  if (wasExact && isPattern) kind = 'matcher_broadened';
  else if (wasPattern && isExact && patternMatches(patternBefore, exactAfter)) kind = 'matcher_narrowed';

  ctx.emit(
    `${prefix}.${kind}`,
    `${path}.matcher`,
    purposes,
    { [exactKey]: exactBefore, pattern: patternBefore },
    { [exactKey]: exactAfter, pattern: patternAfter },
  );
}

function patternMatches(pattern: string, value: string): boolean {
  try {
    return new RegExp(pattern).test(value);
  } catch {
    return false;
  }
}

const COLLECTION_POINT_KEYS = new Set(['id', 'title', 'description', 'fields']);
const COLLECTION_FIELD_KEYS = new Set(['name', 'purpose', 'required', 'notice', 'provision', 'consequence']);

function diffCollectionPoints(ctx: Context): void {
  const { emit } = ctx;
  const purposesOf = (point: CollectionPoint): string[] =>
    unique(point.fields.map((entry) => entry.purpose));

  pair(ctx.previous.collectionPoints, ctx.next.collectionPoints, (before, after, id) => {
    const path = `collectionPoints.${id}`;
    if (!before) return emit('collection_point.added', path, purposesOf(after!), undefined, after);
    if (!after) return emit('collection_point.removed', path, purposesOf(before), before, undefined);

    const pointPurposes = purposesOf(after);
    if (before.description !== after.description) {
      emit(
        'collection_point.description_changed',
        `${path}.description`,
        pointPurposes,
        before.description,
        after.description,
      );
    }
    diffText(ctx, 'collection_point.title', `${path}.title`, pointPurposes, before.title, after.title);

    pair(
      before.fields.map(keyedByName),
      after.fields.map(keyedByName),
      (fieldBefore, fieldAfter, name) => {
        const fieldPath = `${path}.fields.${name}`;
        if (!fieldBefore) {
          return emit('collection_field.added', fieldPath, [fieldAfter!.purpose], undefined, fieldAfter);
        }
        if (!fieldAfter) {
          return emit('collection_field.removed', fieldPath, [fieldBefore.purpose], fieldBefore, undefined);
        }
        const purposes = [fieldAfter.purpose];
        if (fieldBefore.purpose !== fieldAfter.purpose) {
          const args = [`${fieldPath}.purpose`, fieldBefore.purpose, fieldAfter.purpose] as const;
          emit('collection_field.purpose_changed', args[0], purposes, args[1], args[2]);
          emit('collection_field.purpose_dropped', args[0], [fieldBefore.purpose], args[1], args[2]);
        }
        if (Boolean(fieldBefore.required) !== Boolean(fieldAfter.required)) {
          emit(
            fieldAfter.required ? 'collection_field.made_required' : 'collection_field.made_optional',
            `${fieldPath}.required`,
            purposes,
            fieldBefore.required,
            fieldAfter.required,
          );
        }
        diffText(ctx, 'collection_field.notice', `${fieldPath}.notice`, purposes, fieldBefore.notice, fieldAfter.notice);
        if (fieldBefore.provision !== fieldAfter.provision) {
          emit(
            fieldBefore.provision === undefined ? 'collection_field.provision_stated' : 'collection_field.provision_changed',
            `${fieldPath}.provision`,
            purposes,
            fieldBefore.provision,
            fieldAfter.provision,
          );
        }
        diffText(ctx, 'collection_field.consequence', `${fieldPath}.consequence`, purposes, fieldBefore.consequence, fieldAfter.consequence);
        diffUnknownKeys(
          ctx,
          'collection_field.unclassified_changed',
          fieldPath,
          purposes,
          fieldBefore,
          fieldAfter,
          COLLECTION_FIELD_KEYS,
        );
      },
    );

    diffUnknownKeys(
      ctx,
      'collection_point.unclassified_changed',
      path,
      pointPurposes,
      before,
      after,
      COLLECTION_POINT_KEYS,
    );
  });
}

function keyedByName(entry: CollectionField): CollectionField & { id: string } {
  return { ...entry, id: entry.name };
}

/** Every prefix that has the four `localizedText` kinds. */
type TextField = {
  [Kind in ChangeKind]: Kind extends `${infer Field}_formatting_changed` ? Field : never;
}[ChangeKind] &
  (
    | 'purpose.title'
    | 'purpose.description'
    | 'purpose.legitimate_interest'
    | 'artefact.description'
    | 'collection_point.title'
    | 'collection_field.notice'
    | 'collection_field.consequence'
    | 'data_category.title'
    | 'data_subject_category.title'
    | 'retention_event.description'
  );

/**
 * Per locale: a new locale is a translation nobody can verify mechanically (confirmation), a
 * removed one is a removal, a whitespace/case/punctuation-only edit is provably neutral, and any
 * other rewording counts as material because the compiler cannot tell whether it widens scope.
 */
function diffText(
  ctx: Context,
  textField: TextField,
  path: string,
  purposes: readonly string[],
  before: LocalizedText | undefined,
  after: LocalizedText | undefined,
): void {
  for (const locale of unionKeys(before ?? {}, after ?? {})) {
    const textBefore = before?.[locale];
    const textAfter = after?.[locale];
    if (textBefore === textAfter) continue;
    const suffix =
      textBefore === undefined
        ? 'locale_added'
        : textAfter === undefined
          ? 'locale_removed'
          : isMeaningNeutral(textBefore, textAfter)
            ? 'formatting_changed'
            : 'changed';
    ctx.emit(`${textField}_${suffix}`, `${path}.${locale}`, purposes, textBefore, textAfter);
  }
}

function diffDuration(
  ctx: Context,
  durationField: 'purpose.retention' | 'cookie.duration' | 'storage.duration',
  path: string,
  purposes: readonly string[],
  before: string,
  after: string,
): void {
  if (before === after) return;
  const suffix = (
    { equal: 'reformatted', longer: 'longer', shorter: 'shorter', incomparable: 'changed' } as const
  )[compareDurations(before, after)];
  ctx.emit(`${durationField}_${suffix}`, path, purposes, before, after);
}

/** The strict default: a field this module has no rule for is material as soon as it differs. */
function diffUnknownKeys(
  ctx: Context,
  kind: ChangeKind,
  path: string,
  purposes: readonly string[],
  before: object,
  after: object,
  known: ReadonlySet<string>,
  note?: string,
): void {
  for (const key of unionKeys(before, after)) {
    if (known.has(key)) continue;
    const valueBefore = field(before, key);
    const valueAfter = field(after, key);
    if (!deepEqual(valueBefore, valueAfter)) {
      ctx.emit(kind, path === '' ? key : `${path}.${key}`, purposes, valueBefore, valueAfter, note);
    }
  }
}

// ---------------------------------------------------------------------------------------------
// Classifying
// ---------------------------------------------------------------------------------------------

function classify(
  raw: RawChange,
  key: string,
  previousPurposes: ReadonlyMap<string, Purpose>,
  nextPurposes: ReadonlyMap<string, Purpose>,
  overrides: Overrides,
  rejected: RejectedOverride[],
): Change {
  const rule = CHANGE_KINDS[raw.kind];
  const defaults = unique(raw.purposes).flatMap((id) => {
    const before = previousPurposes.get(id);
    const after = nextPurposes.get(id);
    const purpose = after ?? before;
    if (!purpose) return [];
    const consent = before?.basis === 'consent' || after?.basis === 'consent';
    const classification: Classification = consent ? rule.consent : rule.nonConsent;
    return [{ id, basis: purpose.basis, consent, classification }];
  });

  // With nobody affected, fall back to the stricter column so the change still reads correctly.
  const defaultClassification = defaults.length
    ? defaults.map((entry) => entry.classification).reduce(strictest)
    : strictest(rule.consent, rule.nonConsent);

  let escalation: Classification | undefined;
  if (Object.hasOwn(overrides, key)) {
    const requested: unknown = overrides[key];
    if (!isClassification(requested)) {
      rejected.push({ key, requested, current: defaultClassification, reason: 'invalid_classification' });
    } else if (severity(requested) < severity(defaultClassification)) {
      rejected.push({ key, requested, current: defaultClassification, reason: 'downgrade' });
    } else if (severity(requested) > severity(defaultClassification)) {
      escalation = requested;
    }
  }

  const affectedPurposes: AffectedPurpose[] = defaults.map((entry) => {
    const classification = escalation ?? entry.classification;
    return { ...entry, classification, consequence: consequenceOf(classification, entry.consent) };
  });

  const change: Change = {
    key,
    kind: raw.kind,
    path: raw.path,
    classification: escalation ?? defaultClassification,
    defaultClassification,
    escalated: escalation !== undefined,
    affectedPurposes,
    before: raw.before,
    after: raw.after,
  };
  if (raw.note !== undefined) change.note = raw.note;
  return change;
}

function consequenceOf(classification: Classification, consent: boolean): Consequence {
  switch (classification) {
    case 'needs_review':
      return 'human_review';
    case 'material':
      return consent ? 'reconsent' : 'notice_update';
    case 'needs_confirmation':
      return 'confirmation';
    case 'not_material':
      return 'changelog';
  }
}

type Summary = Omit<RegistryDiff, 'changes' | 'rejectedOverrides'>;

function summarise(
  changes: readonly Change[],
  previousPurposes: ReadonlyMap<string, Purpose>,
  nextPurposes: ReadonlyMap<string, Purpose>,
): Summary {
  const materiallyChanged = new Set<string>();
  let reconsentRequired = false;
  for (const change of changes) {
    for (const affected of change.affectedPurposes) {
      if (!isMaterial(affected.classification)) continue;
      materiallyChanged.add(affected.id);
      if (affected.consent) reconsentRequired = true;
    }
  }

  const purposesNeedingBump: string[] = [];
  const missingVersionBumps: string[] = [];
  const unnecessaryBumps: string[] = [];
  const versionIssues: VersionIssue[] = [];

  for (const [id, after] of [...nextPurposes].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    const before = previousPurposes.get(id);
    const nextVersion = after.version;
    if (!before) {
      if (nextVersion !== 1) {
        versionIssues.push({
          purposeId: id,
          code: 'initial_version_not_one',
          severity: 'warning',
          nextVersion,
          message: `New purpose "${id}" starts at version ${nextVersion}; purposes start at 1.`,
        });
      }
      continue;
    }

    const previousVersion = before.version;
    const versions = { purposeId: id, previousVersion, nextVersion };
    const needsBump = materiallyChanged.has(id);
    if (needsBump) purposesNeedingBump.push(id);
    if (needsBump && !(nextVersion > previousVersion)) missingVersionBumps.push(id);
    if (!needsBump && nextVersion > previousVersion) unnecessaryBumps.push(id);

    if (nextVersion < previousVersion) {
      versionIssues.push({
        ...versions,
        code: 'version_decreased',
        severity: 'error',
        message: `Purpose "${id}" went from version ${previousVersion} down to ${nextVersion}; versions never decrease.`,
      });
    } else if (nextVersion > previousVersion + 1) {
      versionIssues.push({
        ...versions,
        code: 'version_skipped',
        severity: 'error',
        message: `Purpose "${id}" jumped from version ${previousVersion} to ${nextVersion}; a release bumps by exactly 1.`,
      });
    } else if (needsBump && nextVersion === previousVersion) {
      versionIssues.push({
        ...versions,
        code: 'missing_bump',
        severity: 'error',
        message: `Purpose "${id}" changed materially but is still at version ${previousVersion}; bump it to ${previousVersion + 1}.`,
      });
    } else if (!needsBump && nextVersion === previousVersion + 1) {
      versionIssues.push({
        ...versions,
        code: 'unnecessary_bump',
        severity: 'warning',
        message: `Purpose "${id}" was bumped to version ${nextVersion} without a material change; the bump asks users to consent again for no reason.`,
      });
    }
  }

  return {
    purposesNeedingBump,
    missingVersionBumps,
    unnecessaryBumps,
    versionIssues,
    reconsentRequired,
    blocked: changes.some((change) => change.classification === 'needs_review'),
  };
}

// ---------------------------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------------------------

function byId<T extends { id: string }>(items: readonly T[]): Map<string, T> {
  return new Map(items.map((item) => [item.id, item]));
}

/**
 * Visits every id once: those in `next` in declared order (with their previous value, if any),
 * then those only in `previous`. Exactly one of the two values may be undefined.
 */
function pair<T extends { id: string }>(
  previous: readonly T[],
  next: readonly T[],
  visit: (before: T | undefined, after: T | undefined, id: string) => void,
): void {
  const before = byId(previous);
  const after = byId(next);
  for (const [id, item] of after) visit(before.get(id), item, id);
  for (const [id, item] of before) if (!after.has(id)) visit(item, undefined, id);
}

function unique<T>(items: readonly T[]): T[] {
  return [...new Set(items)];
}

function setDiff(
  before: readonly string[],
  after: readonly string[],
): { added: string[]; removed: string[] } {
  const was = new Set(before);
  const is = new Set(after);
  return {
    added: [...is].filter((item) => !was.has(item)),
    removed: [...was].filter((item) => !is.has(item)),
  };
}

function unionKeys(before: object, after: object): string[] {
  return unique([...Object.keys(after), ...Object.keys(before)]);
}

function field(holder: object, key: string): unknown {
  return Object.hasOwn(holder, key) ? (holder as Record<string, unknown>)[key] : undefined;
}

/** Structural equality over JSON-shaped values; a key holding `undefined` equals a missing key. */
function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((item, index) => deepEqual(item, b[index]));
  }
  return unionKeys(a, b).every((key) => deepEqual(field(a, key), field(b, key)));
}
