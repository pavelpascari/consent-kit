import type {
  AreaDeclarations,
  ClearedEntry,
  ConsentStorage,
  CookieDeclaration,
  CreateStorageOptions,
  IsAccepted,
  KeyDeclaration,
  OpenDatabaseResult,
  Refusal,
  RemoveResult,
  StorageDeclarations,
  StorageWindow,
  ValueTypes,
  WriteResult,
} from './types.ts';

type AnyDeclaration = KeyDeclaration & Partial<Pick<CookieDeclaration, 'attributes' | 'httpOnly'>>;

/** Raw string access to one storage kind. May throw; the area turns that into `unavailable`. */
interface Backend {
  /** A refusal reason when `key` cannot be used with this backend at all. */
  invalid?(key: string): boolean;
  /** Every key the backend currently holds. */
  keys(): string[];
  read(key: string): string | undefined;
  write(key: string, raw: string, declaration: AnyDeclaration): void;
  erase(key: string, declaration: AnyDeclaration): void;
}

const COOKIE_NAME = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;

/**
 * The typed, consent-aware replacement for `document.cookie`, `localStorage`,
 * `sessionStorage` and `indexedDB.open`.
 *
 * Consent is checked on every call, never cached. Nothing here throws: a write that
 * is not allowed, or that the browser rejects, returns `{ ok: false, reason }`.
 * Cookie expiry and attributes come from the declaration only.
 *
 * Projects normally call the generated `createProjectStorage` instead, which binds
 * the declarations and their literal key types.
 */
export function createStorage<const D extends StorageDeclarations = StorageDeclarations, V extends ValueTypes<D, V> = {}>(
  options: CreateStorageOptions<D>,
): ConsentStorage<D, V> {
  const { declarations, isAccepted } = options;
  const win = (): StorageWindow => {
    const found = options.window ?? (globalThis as { window?: StorageWindow }).window;
    if (!found) throw new Error('no window');
    return found;
  };
  const missing = (declaration: KeyDeclaration) => missingConsent(declaration, isAccepted);

  const backends = {
    cookies: cookieBackend(win),
    local: webStorageBackend(() => win().localStorage),
    session: webStorageBackend(() => win().sessionStorage),
  };

  const storage = {
    cookies: createArea(declarations.cookies, backends.cookies, missing),
    local: createArea(declarations.local, backends.local, missing),
    session: createArea(declarations.session, backends.session, missing),
    clearUnconsented(): ClearedEntry[] {
      const cleared: ClearedEntry[] = [];
      for (const area of ['cookies', 'local', 'session'] as const) {
        for (const { key, id } of clearArea(declarations[area], backends[area], missing)) cleared.push({ area, key, id });
      }
      for (const [name, declaration] of Object.entries(declarations.indexedDB.keys)) {
        if (missing(declaration).length === 0) continue;
        try {
          const factory = win().indexedDB;
          if (!factory?.deleteDatabase) break;
          factory.deleteDatabase(name);
          cleared.push({ area: 'indexedDB', key: name, id: declaration.id, pending: true });
        } catch {
          // unavailable or refused: not listed
        }
      }
      return cleared;
    },
    openDatabase(name: string, version?: number): OpenDatabaseResult {
      const declaration = own(declarations.indexedDB.keys, name) ?? Object.values(declarations.indexedDB.patterns).find((p) => new RegExp(p.pattern).test(name));
      if (!declaration) return { ok: false, reason: 'undeclared' };
      const refusal = notConsented(declaration, missing);
      if (refusal) return refusal;
      try {
        const factory = win().indexedDB;
        if (!factory) return { ok: false, reason: 'unavailable' };
        return { ok: true, request: factory.open(name, version) };
      } catch {
        return { ok: false, reason: 'unavailable' };
      }
    },
  };
  // The implementation works on plain strings; the literal key types exist only in the signature.
  return storage as unknown as ConsentStorage<D, V>;
}

function createArea(declarations: AreaDeclarations<AnyDeclaration>, backend: Backend, missing: (d: KeyDeclaration) => string[]) {
  type Validate = (value: unknown) => boolean;

  function read(declaration: AnyDeclaration | undefined, key: string, validate?: Validate): unknown {
    if (!declaration || declaration.httpOnly) return undefined;
    let raw: string | undefined;
    try {
      raw = backend.read(key);
    } catch {
      return undefined;
    }
    if (raw === undefined) return undefined;
    let value: unknown;
    try {
      value = JSON.parse(raw);
    } catch {
      value = raw;
    }
    return validate && !validate(value) ? undefined : value;
  }

  function write(declaration: AnyDeclaration | undefined, key: string, value: unknown, asThirdParty: boolean): WriteResult {
    if (!declaration) return { ok: false, reason: 'undeclared' };
    if (declaration.httpOnly) return { ok: false, reason: 'http_only' };
    if (declaration.thirdParty && !asThirdParty) return { ok: false, reason: 'third_party' };
    if (backend.invalid?.(key)) return { ok: false, reason: 'invalid_key' };
    const refusal = notConsented(declaration, missing);
    if (refusal) return refusal;
    let raw: string | undefined;
    try {
      raw = JSON.stringify(value);
    } catch {
      raw = undefined;
    }
    if (raw === undefined) return { ok: false, reason: 'unserialisable' };
    try {
      backend.write(key, raw, declaration);
    } catch {
      return { ok: false, reason: 'unavailable' };
    }
    return { ok: true };
  }

  function erase(declaration: AnyDeclaration | undefined, key: string): RemoveResult {
    if (!declaration) return { ok: false, reason: 'undeclared' };
    if (declaration.httpOnly) return { ok: false, reason: 'http_only' };
    if (backend.invalid?.(key)) return { ok: false, reason: 'invalid_key' };
    try {
      backend.erase(key, declaration);
    } catch {
      return { ok: false, reason: 'unavailable' };
    }
    return { ok: true };
  }

  return {
    get: (key: string, validate?: Validate) => read(own(declarations.keys, key), key, validate),
    set: (key: string, value: unknown) => write(own(declarations.keys, key), key, value, false),
    setThirdParty: (key: string, value: unknown) => write(own(declarations.keys, key), key, value, true),
    remove: (key: string) => erase(own(declarations.keys, key), key),
    matching(artefactId: string) {
      const declaration = own(declarations.patterns, artefactId);
      const regExp = declaration ? new RegExp(declaration.pattern) : undefined;
      const mismatch = (key: string): Extract<Refusal, { reason: 'undeclared' | 'key_mismatch' }> | undefined => {
        if (!declaration || !regExp) return { ok: false, reason: 'undeclared' };
        return regExp.test(key) ? undefined : { ok: false, reason: 'key_mismatch', pattern: declaration.pattern };
      };
      return {
        get: (key: string, validate?: Validate) => (mismatch(key) ? undefined : read(declaration, key, validate)),
        set: (key: string, value: unknown) => mismatch(key) ?? write(declaration, key, value, false),
        setThirdParty: (key: string, value: unknown) => mismatch(key) ?? write(declaration, key, value, true),
        remove: (key: string) => mismatch(key) ?? erase(declaration, key),
      };
    },
  };
}

/**
 * Erases every held key whose governing declaration (exact, else the first
 * matching pattern) lacks consent. Lists only keys that are gone afterwards.
 */
function clearArea(
  declarations: AreaDeclarations<AnyDeclaration>,
  backend: Backend,
  missing: (d: KeyDeclaration) => string[],
): { key: string; id: string }[] {
  let held: string[];
  try {
    held = backend.keys();
  } catch {
    return [];
  }
  const patterns: { regExp: RegExp; declaration: AnyDeclaration }[] = [];
  for (const declaration of Object.values(declarations.patterns)) {
    try {
      patterns.push({ regExp: new RegExp(declaration.pattern), declaration });
    } catch {
      // an unusable pattern matches nothing
    }
  }
  const governing = (key: string) => own(declarations.keys, key) ?? patterns.find((p) => p.regExp.test(key))?.declaration;
  // Exactly-declared keys first, in declaration order; then pattern matches in the browser's order.
  const exact = Object.keys(declarations.keys).filter((key) => held.includes(key));
  const ordered = [...exact, ...held.filter((key) => !Object.hasOwn(declarations.keys, key))];

  // Consent is asked once per declaration, not once per key.
  const unconsented = new Map<AnyDeclaration, boolean>();
  const cleared: { key: string; id: string }[] = [];
  for (const key of new Set(ordered)) {
    const declaration = governing(key);
    if (!declaration || declaration.httpOnly || backend.invalid?.(key)) continue;
    if (!unconsented.has(declaration)) unconsented.set(declaration, missing(declaration).length > 0);
    if (!unconsented.get(declaration)) continue;
    try {
      backend.erase(key, declaration);
      if (!backend.keys().includes(key)) cleared.push({ key, id: declaration.id });
    } catch {
      // the browser refused: not listed
    }
  }
  return cleared;
}

/** Own-property lookup, so `get('toString')` from untyped code is undeclared rather than a prototype hit. */
function own<T>(record: { readonly [key: string]: T }, key: string): T | undefined {
  return Object.hasOwn(record, key) ? record[key] : undefined;
}

/** Categories in which consent is missing. A throwing `isAccepted` counts as not accepted. */
function missingConsent(declaration: KeyDeclaration, isAccepted: IsAccepted): string[] {
  return declaration.categories.filter((category) => {
    try {
      return !(isAccepted(category) && (declaration.service === undefined || isAccepted(category, declaration.service)));
    } catch {
      return true;
    }
  });
}

function notConsented(declaration: KeyDeclaration, missing: (d: KeyDeclaration) => string[]): Extract<Refusal, { reason: 'not_consented' }> | undefined {
  const categories = missing(declaration);
  if (categories.length === 0) return undefined;
  return { ok: false, reason: 'not_consented', missing: categories, ...(declaration.service !== undefined ? { service: declaration.service } : {}) };
}

function webStorageBackend(area: () => StorageWindow['localStorage']): Backend {
  return {
    keys() {
      const storage = area();
      const keys: string[] = [];
      for (let index = 0; index < (storage.length ?? 0); index++) {
        const key = storage.key?.(index);
        if (typeof key === 'string') keys.push(key);
      }
      return keys;
    },
    read: (key) => area().getItem(key) ?? undefined,
    write: (key, raw) => area().setItem(key, raw),
    erase: (key) => area().removeItem(key),
  };
}

function cookieBackend(win: () => StorageWindow): Backend {
  return {
    invalid: (key) => !COOKIE_NAME.test(key),
    read: (key) => readCookie(win().document.cookie, key),
    write(key, raw, declaration) {
      win().document.cookie = `${key}=${encodeURIComponent(raw)}${cookieAttributes(declaration)}`;
    },
    keys: () => cookieNames(win().document.cookie),
    erase(key, declaration) {
      win().document.cookie = `${key}=${cookieAttributes(declaration, 0)}`;
      // A cookie that was set host-only does not go away through its declared Domain.
      if (declaration.attributes?.domain !== undefined && cookieNames(win().document.cookie).includes(key)) {
        win().document.cookie = `${key}=${cookieAttributes({ ...declaration, attributes: { ...declaration.attributes, domain: undefined } }, 0)}`;
      }
    },
  };
}

function cookieNames(cookieString: string): string[] {
  const names: string[] = [];
  for (const pair of cookieString.split(';')) {
    const separator = pair.indexOf('=');
    const name = (separator === -1 ? '' : pair.slice(0, separator)).trim();
    if (name) names.push(name);
  }
  return names;
}

/** The (URL-decoded) value of the cookie `name` in a `document.cookie` string. */
export function readCookie(cookieString: string, name: string): string | undefined {
  for (const pair of cookieString.split(';')) {
    const separator = pair.indexOf('=');
    if (separator === -1 || pair.slice(0, separator).trim() !== name) continue;
    const value = pair.slice(separator + 1).trim();
    try {
      return decodeURIComponent(value);
    } catch {
      return value;
    }
  }
  return undefined;
}

function cookieAttributes(declaration: AnyDeclaration, maxAgeOverride?: number): string {
  const attributes = declaration.attributes ?? { path: '/' };
  const maxAge = maxAgeOverride ?? attributes.maxAge;
  return [
    `; Path=${attributes.path}`,
    maxAge !== undefined ? `; Max-Age=${maxAge}` : '',
    attributes.domain !== undefined ? `; Domain=${attributes.domain}` : '',
    attributes.sameSite !== undefined ? `; SameSite=${attributes.sameSite}` : '',
    attributes.secure ? '; Secure' : '',
  ].join('');
}
