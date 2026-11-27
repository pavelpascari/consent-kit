import type { CookieArtefact, Registry, StorageArtefact } from '@consent-kit/schema';
import type { AreaDeclarations, CookieAttributes, CookieDeclaration, KeyDeclaration, StorageDeclarations } from './types.ts';

// Type-only import of the schema above, and a local duration parser below: this file
// shares an entry point with the browser facade and must not drag the validator into bundles.
const FIXED_DURATION = /^([0-9]+)d$/;
const SECONDS_PER_DAY = 86_400;

type Mutable<T> = { -readonly [K in keyof T]: T[K] };
type MutableArea<D extends KeyDeclaration> = { keys: Record<string, D>; patterns: Record<string, D & { pattern: string }> };

/**
 * The facade's declarations for a registry: every cookie and storage artefact,
 * including those of third-party processors (marked `thirdParty: true`).
 *
 * - `categories`: the artefact's purposes whose basis is consent, sorted. All are required.
 * - `service`: the artefact's processor, when it has one and at least one category
 *   (CookieConsent services only exist inside a category).
 * - `thirdParty`: the artefact has a processor that is not `firstParty`.
 * - Exact names are keyed by cookie name / storage key; patterns by artefact id.
 *
 * Throws on what the registry validator should already have rejected: an artefact with
 * neither name nor pattern, an unusable cookie duration, or one key declared twice in one area.
 */
export function storageDeclarations(registry: Registry): StorageDeclarations {
  const consentIds = new Set(registry.purposes.filter((p) => p.basis === 'consent').map((p) => p.id));
  const firstParty = new Set(registry.processors.filter((p) => p.firstParty === true).map((p) => p.id));

  const base = (artefact: CookieArtefact | StorageArtefact): Mutable<KeyDeclaration> => {
    const categories = [...new Set(artefact.purposes.filter((id) => consentIds.has(id)))].sort(compareStrings);
    const declaration: Mutable<KeyDeclaration> = { id: artefact.id, categories };
    if (artefact.processor !== undefined && categories.length > 0) declaration.service = artefact.processor;
    if (artefact.processor !== undefined && !firstParty.has(artefact.processor)) declaration.thirdParty = true;
    return declaration;
  };

  const cookies: MutableArea<CookieDeclaration> = { keys: {}, patterns: {} };
  const local: MutableArea<KeyDeclaration> = { keys: {}, patterns: {} };
  const session: MutableArea<KeyDeclaration> = { keys: {}, patterns: {} };
  const indexedDB: MutableArea<KeyDeclaration> = { keys: {}, patterns: {} };
  const areas = { local, session, indexeddb: indexedDB };

  for (const artefact of [...registry.artefacts].sort((a, b) => compareStrings(a.id, b.id))) {
    if (artefact.kind === 'cookie') {
      const declaration: Mutable<CookieDeclaration> = { ...base(artefact), attributes: cookieAttributes(artefact) };
      if (artefact.httpOnly) declaration.httpOnly = true;
      add(cookies, 'cookie', artefact.id, artefact.name, artefact.pattern, declaration);
    } else if (artefact.kind === 'storage') {
      add(areas[artefact.area], `${artefact.area} storage`, artefact.id, artefact.key, artefact.pattern, base(artefact));
    }
  }
  return { cookies: sorted(cookies), local: sorted(local), session: sorted(session), indexedDB: sorted(indexedDB) };
}

function add<D extends KeyDeclaration>(area: MutableArea<D>, label: string, id: string, key: string | undefined, pattern: string | undefined, declaration: D): void {
  if (key !== undefined) {
    const existing = area.keys[key];
    if (existing) throw new Error(`consent-kit: ${label} key "${key}" is declared by both "${existing.id}" and "${id}"; merge them into one artefact`);
    area.keys[key] = declaration;
  } else if (pattern !== undefined) {
    area.patterns[id] = { ...declaration, pattern };
  } else {
    throw new Error(`consent-kit: artefact "${id}" has neither a name/key nor a pattern`);
  }
}

function cookieAttributes(artefact: CookieArtefact): CookieAttributes {
  const attributes: Mutable<CookieAttributes> = { path: '/' };
  if (artefact.duration !== 'session') {
    const match = FIXED_DURATION.exec(artefact.duration);
    if (!match) throw new Error(`consent-kit: cookie "${artefact.id}" has duration "${artefact.duration}"; expected "session" or a number of days such as "365d"`);
    attributes.maxAge = Number(match[1]) * SECONDS_PER_DAY;
  }
  if (artefact.domain !== undefined) attributes.domain = artefact.domain;
  if (artefact.sameSite !== undefined) attributes.sameSite = artefact.sameSite;
  if (artefact.secure) attributes.secure = true;
  return attributes;
}

function sorted<D extends KeyDeclaration>(area: MutableArea<D>): AreaDeclarations<D> {
  const byKey = <T>(record: Record<string, T>) => Object.fromEntries(Object.entries(record).sort(([a], [b]) => compareStrings(a, b)));
  return { keys: byKey(area.keys), patterns: byKey(area.patterns) };
}

/** Locale-independent ordering, so output never depends on the build machine. */
function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Source of `storage.gen.ts`: the registry's cookie and storage artefacts as a
 * `declarations` literal, plus `createProjectStorage`, whose key parameters are the
 * literal declared names, so `storage.local.get('thmee')` is a compile error.
 * Output is independent of declaration order in the registry.
 */
export function renderStorageModule(registry: Registry): string {
  const declarations = JSON.stringify(storageDeclarations(registry), null, 2);
  return `// Generated by consent-kit from privacy.registry.yaml. Do not edit.
import { createStorage, type ConsentStorage, type IsAccepted, type StorageDeclarations, type StorageWindow, type ValueTypes } from '@consent-kit/storage';

/**
 * Every cookie and storage key the registry declares. Exact names are under \`keys\`;
 * names declared by RegExp are under \`patterns\`, by artefact id. Entries marked
 * \`thirdParty\` belong to a third-party processor: first-party code can read and
 * remove them, and write them only through \`setThirdParty\`.
 */
export const declarations = ${declarations} as const satisfies StorageDeclarations;

export type Declarations = typeof declarations;

export type ProjectStorage<Values extends ValueTypes<Declarations, Values> = {}> = ConsentStorage<Declarations, Values>;

/**
 * The project's storage facade. Keys are checked against the registry at compile
 * time; consent is checked at every call, through \`isAccepted\`
 * (e.g. \`cookieConsentAccepted()\` from '@consent-kit/storage').
 *
 * Value types: the registry describes what a key is for, not what is stored in it, so
 * by default \`set\` accepts any JSON-serialisable value and \`get\` returns \`unknown\`.
 * A project states its value types once, where the facade is created, rather than at
 * each call site (a per-call \`get<T>()\` would let two call sites disagree):
 *
 *     export const storage = createProjectStorage<{ theme: 'light' | 'dark' }>(cookieConsentAccepted());
 *
 * The map is keyed by declared name (pattern-declared keys: by artefact id), may cover
 * any subset, and a name that is not declared is a compile error. It is a compile-time
 * claim only; to check a stored value at runtime pass a type guard: \`get(key, isTheme)\`.
 */
export function createProjectStorage<Values extends ValueTypes<Declarations, Values> = {}>(
  isAccepted: IsAccepted,
  options: { window?: StorageWindow } = {},
): ProjectStorage<Values> {
  return createStorage<Declarations, Values>({ declarations, isAccepted, window: options.window });
}
`;
}
