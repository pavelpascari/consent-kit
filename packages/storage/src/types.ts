/**
 * The facade's data contract (`StorageDeclarations`, generated from the registry)
 * and its public types. Nothing here depends on the registry schema or on CookieConsent.
 */

/**
 * Is this consent category accepted, and, when `service` is given, is that service
 * accepted within it? Matches CookieConsent's `acceptedCategory` / `acceptedService`.
 */
export type IsAccepted = (category: string, service?: string) => boolean;

export interface CookieAttributes {
  readonly path: '/';
  /** Seconds. Absent for a session cookie. */
  readonly maxAge?: number;
  readonly domain?: string;
  readonly sameSite?: 'Strict' | 'Lax' | 'None';
  readonly secure?: boolean;
}

export interface KeyDeclaration {
  /** Registry artefact id, for messages and reports. */
  readonly id: string;
  /** Consent categories that must ALL be accepted before a write. Empty: always allowed. */
  readonly categories: readonly string[];
  /** Processor id that must also be accepted, as a service, within each of `categories`. */
  readonly service?: string;
  /** Owned by a third-party processor: readable and removable, but `set` refuses it (see `setThirdParty`). */
  readonly thirdParty?: boolean;
}

export interface CookieDeclaration extends KeyDeclaration {
  readonly attributes: CookieAttributes;
  /** Server-only cookie: script can neither read, write nor remove it. */
  readonly httpOnly?: boolean;
}

export interface AreaDeclarations<D extends KeyDeclaration = KeyDeclaration> {
  /** Exactly-named keys, by key. */
  readonly keys: { readonly [key: string]: D };
  /** Keys declared by RegExp, by artefact id. */
  readonly patterns: { readonly [artefactId: string]: D & { readonly pattern: string } };
}

export interface StorageDeclarations {
  readonly cookies: AreaDeclarations<CookieDeclaration>;
  readonly local: AreaDeclarations;
  readonly session: AreaDeclarations;
  /** Keys are database names. */
  readonly indexedDB: AreaDeclarations;
}

export type Refusal =
  /** `missing` lists the categories that are not accepted, or in which the required service is not. */
  | { ok: false; reason: 'not_consented'; missing: string[]; service?: string }
  /** The key (or pattern id) is not in the declarations. Only reachable from untyped code. */
  | { ok: false; reason: 'undeclared' }
  /** The concrete key does not match the declared pattern. */
  | { ok: false; reason: 'key_mismatch'; pattern: string }
  /** Not a legal cookie name. */
  | { ok: false; reason: 'invalid_key' }
  | { ok: false; reason: 'http_only' }
  /** A third-party processor's key written through `set` instead of `setThirdParty`. */
  | { ok: false; reason: 'third_party' }
  /** `JSON.stringify` threw or produced nothing (cycles, BigInt, `undefined`, functions). */
  | { ok: false; reason: 'unserialisable' }
  /** No window (SSR), or the browser refused: storage disabled, quota exceeded. */
  | { ok: false; reason: 'unavailable' };

export type WriteResult = { ok: true } | Refusal;
export type RemoveResult = { ok: true } | Extract<Refusal, { reason: 'undeclared' | 'key_mismatch' | 'invalid_key' | 'http_only' | 'unavailable' }>;
export type OpenDatabaseResult = { ok: true; request: IDBOpenDBRequest } | Extract<Refusal, { reason: 'not_consented' | 'undeclared' | 'unavailable' }>;

type Flagged<R, Flag extends string> = { [K in keyof R & string]: R[K] extends { readonly [F in Flag]: true } ? K : never }[keyof R & string];
/** True for hand-written (non-`as const`) declarations, whose keys are just `string`. */
type IsWide<R> = string extends keyof R ? true : false;

/** Keys script can touch at all: everything but HttpOnly cookies. */
export type ReachableKey<R> = Exclude<keyof R & string, Flagged<R, 'httpOnly'>>;
export type ThirdPartyKey<R> = IsWide<R> extends true ? string : Extract<ReachableKey<R>, Flagged<R, 'thirdParty'>>;
/** Keys first-party code may write with a plain `set`. */
export type OwnKey<R> = IsWide<R> extends true ? string : Exclude<ReachableKey<R>, Flagged<R, 'thirdParty'>>;

/** The value type the project supplied for a key (or pattern id); `unknown` when it supplied none. */
export type ValueOf<V, K> = K extends keyof V ? V[K] : unknown;

/** Every name a value type can be given for: exact keys and pattern artefact ids of cookies, local and session. */
export type DeclaredName<D extends StorageDeclarations> = {
  [A in 'cookies' | 'local' | 'session']: (keyof D[A]['keys'] | keyof D[A]['patterns']) & string;
}['cookies' | 'local' | 'session'];

/**
 * Constraint for a value-type map: `V extends ValueTypes<D, V>`. Any subset of the
 * declared names may be given a type; a name that is not declared is a type error.
 */
export type ValueTypes<D extends StorageDeclarations, V> = { [K in keyof V]: K extends DeclaredName<D> ? unknown : never };

export interface PatternAccess<T> {
  get(key: string): T | undefined;
  get<U extends T>(key: string, validate: (value: unknown) => value is U): U | undefined;
  set(key: string, value: T): WriteResult;
  remove(key: string): RemoveResult;
}

export interface ThirdPartyPatternAccess<T> extends Omit<PatternAccess<T>, 'set'> {
  setThirdParty(key: string, value: T): WriteResult;
}

export interface Area<A extends AreaDeclarations, V> {
  /**
   * The stored value, or `undefined` when absent. Reading is not consent-gated.
   * Values are JSON-parsed; text that is not JSON (written by other code) comes back as the raw string.
   * The static type is the project's value type for the key, which is trusted, not checked:
   * pass `validate` to check it at runtime (a failed check reads as `undefined`).
   */
  get<K extends ReachableKey<A['keys']>>(key: K): ValueOf<V, K> | undefined;
  get<K extends ReachableKey<A['keys']>, T extends ValueOf<V, K>>(key: K, validate: (value: unknown) => value is T): T | undefined;
  /** Writes the JSON-serialised value if every required category (and service) is accepted right now. Never throws. */
  set<K extends OwnKey<A['keys']>>(key: K, value: ValueOf<V, K>): WriteResult;
  /** `set` for a key owned by a third-party processor. Same consent check; the separate name keeps such writes deliberate and greppable. */
  setThirdParty<K extends ThirdPartyKey<A['keys']>>(key: K, value: ValueOf<V, K>): WriteResult;
  /** Never consent-gated, so cleanup after withdrawal always works. */
  remove(key: ReachableKey<A['keys']>): RemoveResult;
  /** Access to the keys declared by a RegExp pattern, by artefact id. Each call validates the concrete key against the pattern. */
  matching<P extends ReachableKey<A['patterns']>>(
    artefactId: P,
  ): IsWide<A['patterns']> extends true
    ? PatternAccess<ValueOf<V, P>> & ThirdPartyPatternAccess<ValueOf<V, P>>
    : P extends Flagged<A['patterns'], 'thirdParty'>
      ? ThirdPartyPatternAccess<ValueOf<V, P>>
      : PatternAccess<ValueOf<V, P>>;
}

/** Database names accepted by `openDatabase`: the declared ones, or any string once a pattern is declared. */
export type DatabaseName<D extends StorageDeclarations> = [keyof D['indexedDB']['patterns']] extends [never]
  ? keyof D['indexedDB']['keys'] & string
  : string;

/** One thing `clearUnconsented` removed. */
export interface ClearedEntry {
  /** Which part of the declarations the entry belongs to. */
  area: 'cookies' | 'local' | 'session' | 'indexedDB';
  /** The concrete cookie name, storage key or database name. */
  key: string;
  /** Registry artefact id of the declaration that governs the key. */
  id: string;
  /**
   * IndexedDB only: deletion was requested and completes asynchronously. Whether
   * the database existed is not known at that point, so it is listed either way.
   */
  pending?: true;
}

export interface ConsentStorage<D extends StorageDeclarations = StorageDeclarations, V = {}> {
  readonly cookies: Area<D['cookies'], V>;
  readonly local: Area<D['local'], V>;
  readonly session: Area<D['session'], V>;
  /** Consent-gated `indexedDB.open`. Matches the name against declared names, then declared patterns. */
  openDatabase(name: DatabaseName<D>, version?: number): OpenDatabaseResult;
  /**
   * Cleanup after a withdrawal: removes every DECLARED cookie, localStorage and
   * sessionStorage entry whose consent requirement is not met right now, and
   * returns what it removed. Call it from CookieConsent's `onChange` (its own
   * `autoClear` only knows cookies) and, to be safe, once at startup.
   *
   *  - Exact declarations: the key itself. Pattern declarations: every existing
   *    key that matches. A key is governed by its exact declaration if it has
   *    one, else by the first matching pattern (by artefact id), as in the guard.
   *  - Entries that need no consent, and anything the registry does not declare,
   *    are never touched.
   *  - Cookies are expired with their declared `Domain`, then without one; only
   *    cookies that are really gone afterwards are listed. HttpOnly cookies are
   *    out of script's reach and are skipped.
   *  - IndexedDB: `deleteDatabase` is requested for each unconsented database
   *    declared by exact name (listed with `pending: true`). Pattern-declared
   *    databases are not covered: they cannot be enumerated synchronously.
   *
   * Synchronous, and never throws: what the browser refuses is simply not listed.
   */
  clearUnconsented(): ClearedEntry[];
}

interface WebStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
  /** Enumeration, for `clearUnconsented`'s pattern declarations. A stub without it has its patterns skipped. */
  readonly length?: number;
  key?(index: number): string | null;
}

/** The slice of `Window` the facade touches. A real `Window` satisfies it; tests can pass a stub. */
export interface StorageWindow {
  readonly document: { cookie: string };
  readonly localStorage: WebStorageLike;
  readonly sessionStorage: WebStorageLike;
  readonly indexedDB?: { open(name: string, version?: number): IDBOpenDBRequest; deleteDatabase?(name: string): unknown };
}

export interface CreateStorageOptions<D extends StorageDeclarations = StorageDeclarations> {
  declarations: D;
  isAccepted: IsAccepted;
  /** Defaults to the global `window`. Without one (SSR) reads are `undefined` and writes are refused as `unavailable`. */
  window?: StorageWindow;
}
