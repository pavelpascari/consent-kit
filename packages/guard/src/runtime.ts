import type { GuardHandle, GuardOptions } from './types.ts';

/**
 * The whole runtime guard, as ONE dependency-free function.
 *
 * `scripts/generate-runtime.ts` compiles this function into `runtime.gen.ts`, the
 * text of the inline `<head>` script. Regenerate it after any change here
 * (`pnpm --filter @consent-kit/guard generate`); a test fails while it is stale.
 * The body must stay self-contained:
 *  - no references to anything outside the function (imports are type-only),
 *  - syntax no newer than ES2019 (no `?.`, no `??`, no class fields),
 *  - no TypeScript constructs that emit runtime code (enums, namespaces, decorators).
 *
 * What it does not do, by design (spec 6b: defence in depth, not the primary control):
 *  - It patches prototypes in the top-level document only. A script can bypass it
 *    with a pristine API taken from a fresh iframe, and cross-origin iframes have
 *    their own storage.
 *  - `localStorage.foo = 'x'` / `localStorage['foo'] = 'x'` do not go through
 *    `setItem` and are not seen. `Storage#clear` and `indexedDB.deleteDatabase`
 *    are deletions and are left unpatched.
 *  - Server-set (`Set-Cookie`) and HttpOnly cookies never touch `document.cookie`.
 *  - Inserted `<script src>` / `<iframe src>` are seen by a MutationObserver, which
 *    runs after insertion. For a blocked element the best the guard can do is mark
 *    a script `type="text/plain"` and remove the node. That reliably stops
 *    parser-inserted scripts, but for a dynamically inserted element the request
 *    may already have started (and a fetched script may still execute). The
 *    Content-Security-Policy is the real boundary for scripts and frames.
 *  - Same-origin `<script src>` / `<iframe src>` with no matching manifest entry
 *    are allowed (reason `first-party`): the site's own code is not declared
 *    artefact by artefact. A same-origin entry that matches still gates.
 *  - Reads are never blocked or recorded.
 */
export function guardRuntime(o: GuardOptions): GuardHandle {
  const win: any = o.window || window;
  const doc: any = win.document;
  const nav: any = win.navigator;
  const mode = o.mode;
  const manifest: any = o.manifest || {};
  const consentCookie = o.consentCookieName || 'cc_cookie';
  const restores: Array<() => void> = [];
  const reported: Record<string, number> = {};
  const sampled = mode !== 'report' || o.sampleRate == null || Math.random() < o.sampleRate;
  // Captured before anything is patched: the guard's own reports must not be observed or blocked.
  const origBeacon = nav && nav.sendBeacon;

  let observed: any[] = [];
  if (mode === 'record') {
    if (win.__ck_observed && typeof win.__ck_observed.push === 'function') observed = win.__ck_observed;
    else win.__ck_observed = observed;
  }

  // ---------------------------------------------------------------- reporting

  function push(obs: any) {
    // Outside record mode the list is a bounded debugging aid, not an audit log.
    if (mode === 'record' || observed.length < 1000) observed.push(obs);
  }

  function sendReport(obs: any) {
    try {
      if (!sampled && obs.reason !== 'internal-error') return;
      const id = obs.kind + '|' + obs.key + '|' + obs.reason;
      if (reported[id]) return;
      reported[id] = 1;
      if (o.report) o.report(obs);
      if (o.reportUrl && origBeacon) {
        origBeacon.call(nav, o.reportUrl, JSON.stringify({ v: 1, path: win.location.pathname, observation: obs }));
      }
    } catch (e) {
      // A failing reporter must never break the page.
    }
  }

  function observation(kind: string, key: string, artefact: any, reason: string, outcome: string, missing: string[]) {
    return {
      kind: kind,
      key: key,
      artefact: artefact,
      reason: reason,
      outcome: outcome,
      missing: missing,
      mode: mode,
      ts: Date.now(),
    } as any;
  }

  function internalError(kind: string, key: string, artefact: any, e: any) {
    const obs = observation(kind, key, artefact, 'internal-error', mode === 'throw' ? 'thrown' : 'blocked', []);
    obs.error = String((e && e.message) || e);
    try {
      push(obs);
    } catch (e2) {
      // ignore
    }
    sendReport(obs);
    return obs;
  }

  // ----------------------------------------------------------------- manifest

  // Kinds matched by URL: origin + path prefix in `name`, or `pattern` against origin + pathname.
  const urlKinds: Record<string, number> = { script: 1, iframe: 1, network: 1 };
  const manifestKeys: Record<string, string> = {
    cookie: 'cookies',
    localStorage: 'localStorage',
    sessionStorage: 'sessionStorage',
    indexedDB: 'indexedDB',
    script: 'scripts',
    iframe: 'iframes',
    network: 'endpoints',
  };
  const matchers: Record<string, any> = {};

  function compile(kind: string) {
    const m: any = { exact: Object.create(null), prefixes: [], patterns: [] };
    let list = manifest[manifestKeys[kind] as string];
    // `endpoints` only labels observations and never gates anything, so a manifest
    // compiled before it existed still works: every request is then undeclared.
    if (!list && kind === 'network') list = [];
    if (!list) throw new Error('manifest.' + manifestKeys[kind] + ' is missing');
    for (let i = 0; i < list.length; i++) {
      const entry = list[i];
      try {
        if (entry.pattern != null) {
          m.patterns.push({ re: new RegExp(entry.pattern), entry: entry });
        } else if (urlKinds[kind]) {
          const name = String(entry.name);
          const relative = name.charAt(0) === '/' && name.charAt(1) !== '/';
          const u = new win.URL(name, relative ? win.location.origin : undefined);
          m.prefixes.push({ origin: u.origin, path: u.pathname, entry: entry });
        } else {
          m.exact[String(entry.name)] = entry;
        }
      } catch (e) {
        // A broken entry is dropped, so what it would have matched is undeclared (fail closed).
        internalError(kind, String(entry.pattern != null ? entry.pattern : entry.name), entry.id || null, e);
        if (mode === 'throw') throw e;
      }
    }
    return m;
  }

  for (const kind in manifestKeys) {
    try {
      matchers[kind] = compile(kind);
    } catch (e) {
      if (mode === 'throw') throw e;
      internalError(kind, '*', null, e);
    }
  }

  // The manifest's path rule (`pathCovers` in @consent-kit/schema), whole segments only:
  // equal, or the prefix ends in "/", or the path continues the prefix with a "/".
  // "/collect" covers "/collect/x" but not "/collector"; "/" (a bare origin) covers everything.
  function under(prefix: string, path: string) {
    if (path === prefix) return true;
    if (path.indexOf(prefix) !== 0) return false;
    return prefix.charAt(prefix.length - 1) === '/' || path.charAt(prefix.length) === '/';
  }

  function match(kind: string, key: string, u: any) {
    const m = matchers[kind];
    if (!m) throw new Error('no matcher for ' + kind);
    if (urlKinds[kind]) {
      let best: any = null;
      if (u && u.origin !== 'null') {
        for (let i = 0; i < m.prefixes.length; i++) {
          const p = m.prefixes[i];
          if (p.origin === u.origin && under(p.path, u.pathname) && (!best || p.path.length > best.path.length)) {
            best = p;
          }
        }
      }
      if (best) return best.entry;
    } else if (m.exact[key]) {
      return m.exact[key];
    }
    for (let j = 0; j < m.patterns.length; j++) {
      if (m.patterns[j].re.test(key)) return m.patterns[j].entry;
    }
    return null;
  }

  // ------------------------------------------------------------------ consent

  let cookieOwner: any = doc;
  let cookieDesc: any;
  while (cookieOwner && !(cookieDesc = Object.getOwnPropertyDescriptor(cookieOwner, 'cookie'))) {
    cookieOwner = Object.getPrototypeOf(cookieOwner);
  }

  /** CookieConsent's cookie value, parsed on every call; null when the cookie is absent. Throws when garbled. */
  function readConsent(): any {
    // The ORIGINAL getter, so a later wrapper around document.cookie cannot lie to the guard.
    const all = String(cookieDesc.get.call(doc)).split(';');
    for (let i = 0; i < all.length; i++) {
      const part = all[i] as string;
      const eq = part.indexOf('=');
      if (eq !== -1 && part.slice(0, eq).trim() === consentCookie) {
        return JSON.parse(decodeURIComponent(part.slice(eq + 1).trim()));
      }
    }
    return null;
  }

  function defaultAccepted(category: string) {
    const value = readConsent();
    return !!value && Array.isArray(value.categories) && value.categories.indexOf(category) !== -1;
  }

  /** `services` in the cookie is `{ [category]: string[] }`, the accepted service names per category. */
  function defaultServiceAccepted(service: string, category: string) {
    const value = readConsent();
    const services = value && value.services;
    if (!services || typeof services !== 'object') return false;
    const list = Object.prototype.hasOwnProperty.call(services, category) ? services[category] : null;
    return Array.isArray(list) && list.indexOf(service) !== -1;
  }

  function accepted(category: string) {
    try {
      return (o.isAccepted || defaultAccepted)(category) === true;
    } catch (e) {
      return false; // missing or unparseable consent: nothing is accepted
    }
  }

  function serviceAccepted(service: string, category: string) {
    try {
      return (o.isServiceAccepted || defaultServiceAccepted)(service, category) === true;
    } catch (e) {
      return false; // same: a service that cannot be confirmed is not accepted
    }
  }

  /**
   * What an entry still lacks: the categories that are not accepted, and, for an
   * entry with a `service`, the accepted categories in which that service is off.
   * Consented means both lists are empty.
   */
  function lacking(entry: any) {
    const out: any = { categories: [], services: [] };
    const categories = entry.categories || [];
    const service = entry.service == null ? null : String(entry.service);
    for (let i = 0; i < categories.length; i++) {
      const category = categories[i];
      if (!accepted(category)) out.categories.push(category);
      else if (service !== null && !serviceAccepted(service, category)) {
        out.services.push({ category: category, service: service });
      }
    }
    return out;
  }

  // ----------------------------------------------------------------- decision

  function registryEntry(kind: string, key: string, u: any) {
    const q = JSON.stringify;
    const slug =
      key
        .replace(/^[a-z]+:\/\//i, '')
        .replace(/[^a-zA-Z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .toLowerCase() || kind;
    const lines = ['- id: ' + slug];
    if (kind === 'cookie') {
      lines.push('  kind: cookie', '  name: ' + q(key), '  purposes: [TODO]', '  duration: TODO');
    } else if (urlKinds[kind]) {
      const sameOrigin = u && u.origin === win.location.origin;
      const src = !u ? key : sameOrigin ? u.pathname : kind === 'iframe' ? u.origin : u.origin + u.pathname;
      lines.push('  kind: ' + kind, '  src: ' + q(src), '  purposes: [TODO]');
      if (!sameOrigin) lines.push('  processor: TODO');
    } else {
      const area = kind === 'localStorage' ? 'local' : kind === 'sessionStorage' ? 'session' : 'indexeddb';
      lines.push('  kind: storage', '  area: ' + area, '  key: ' + q(key), '  purposes: [TODO]');
    }
    return lines.join('\n');
  }

  function violation(obs: any, u: any) {
    let message = '[consent-kit] ' + obs.kind + ' ' + JSON.stringify(obs.key);
    let entry: string | undefined;
    if (obs.reason === 'undeclared') {
      entry = registryEntry(obs.kind, obs.key, u);
      message += ' is not declared in the registry. Add to privacy.registry.yaml:\n' + entry;
    } else if (obs.reason === 'unconsented') {
      const parts = obs.missing.slice();
      const services = obs.missingServices || [];
      for (let i = 0; i < services.length; i++) {
        parts.push('service "' + services[i].service + '" in category "' + services[i].category + '"');
      }
      message += ' (artefact "' + obs.artefact + '") was used before consent to: ' + parts.join(', ') + '.';
    } else {
      message += ': guard failed internally: ' + obs.error;
    }
    const err: any = new Error(message);
    err.name = 'ConsentGuardError';
    err.kind = obs.kind;
    err.key = obs.key;
    err.reason = obs.reason;
    err.artefact = obs.artefact;
    err.missing = obs.missing;
    if (obs.missingServices) err.missingServices = obs.missingServices;
    if (entry) err.registryEntry = entry;
    return err;
  }

  /**
   * The mode table of spec 6b. Returns true when the original call may proceed;
   * throws only in `throw` mode. Anything that goes wrong in here is a block.
   */
  function check(kind: string, key: string, isDelete: boolean, u?: any): boolean {
    let obs: any;
    try {
      let entry: any = null;
      try {
        entry = match(kind, key, u);
      } catch (e) {
        // Cleanup after withdrawal must work even when the manifest is broken.
        if (!isDelete) throw e;
      }
      const id = entry ? entry.id : null;
      if (isDelete) {
        obs = observation(kind, key, id, 'deletion', 'allowed', []);
      } else if (!entry && (kind === 'script' || kind === 'iframe') && u && u.origin === win.location.origin) {
        // The site's own scripts and frames need no declaration: the CSP allows 'self',
        // and first-party code is policed by the lint rule and the storage facade.
        // A same-origin entry that does match is handled below like any other.
        obs = observation(kind, key, null, 'first-party', 'allowed', []);
      } else if (!entry) {
        const outcome = mode === 'throw' ? 'thrown' : mode === 'record' ? 'allowed' : 'blocked';
        obs = observation(kind, key, null, 'undeclared', outcome, []);
      } else {
        const lack = lacking(entry);
        if (lack.categories.length || lack.services.length) {
          obs = observation(kind, key, id, 'unconsented', mode === 'throw' ? 'thrown' : 'blocked', lack.categories);
          if (lack.services.length) obs.missingServices = lack.services;
        } else {
          obs = observation(kind, key, id, 'ok', 'allowed', []);
        }
      }
      push(obs);
    } catch (e) {
      obs = internalError(kind, key, null, e);
    }
    if (obs.reason === 'undeclared' && (mode === 'report' || mode === 'enforce')) sendReport(obs);
    if (obs.outcome === 'thrown') throw violation(obs, u);
    return obs.outcome === 'allowed';
  }

  // ------------------------------------------------------------------ patches

  function owner(obj: any, prop: string) {
    let p = obj;
    while (p && !Object.prototype.hasOwnProperty.call(p, prop)) p = Object.getPrototypeOf(p);
    return p || obj;
  }

  /** Replaces `target[prop]` and remembers how to put the original back. */
  function patch(obj: any, prop: string, make: (orig: any) => any) {
    if (!obj || typeof obj[prop] !== 'function') return;
    const target = owner(obj, prop);
    const desc = Object.getOwnPropertyDescriptor(target, prop);
    const orig = target[prop];
    target[prop] = make(orig);
    restores.push(function () {
      if (desc) Object.defineProperty(target, prop, desc);
      else delete target[prop];
    });
  }

  function surface(name: string, install: () => void) {
    try {
      install();
    } catch (e) {
      if (mode === 'throw') throw e;
      internalError(name, '*', null, e);
    }
  }

  // document.cookie
  surface('cookie', function () {
    if (!cookieDesc || !cookieDesc.set) return;
    const origSet = cookieDesc.set;
    Object.defineProperty(cookieOwner, 'cookie', {
      configurable: true,
      enumerable: cookieDesc.enumerable,
      get: cookieDesc.get,
      set: function (this: any, value: any) {
        let allow = false;
        let failure: any;
        try {
          const parts = String(value).split(';');
          const first = parts[0] as string;
          const eq = first.indexOf('=');
          const name = eq === -1 ? '' : first.slice(0, eq).trim();
          let maxAge: number | null = null;
          let expires: number | null = null;
          for (let i = 1; i < parts.length; i++) {
            const attr = parts[i] as string;
            const at = attr.indexOf('=');
            if (at === -1) continue;
            const attrName = attr.slice(0, at).trim().toLowerCase();
            const attrValue = attr.slice(at + 1).trim();
            if (attrName === 'max-age' && /^-?\d+$/.test(attrValue)) maxAge = parseInt(attrValue, 10);
            if (attrName === 'expires') expires = Date.parse(attrValue);
          }
          // Max-Age wins over Expires, as in the browser.
          const isDelete = maxAge !== null ? maxAge <= 0 : expires !== null && expires <= Date.now();
          allow = check('cookie', name, isDelete);
        } catch (e) {
          failure = e;
        }
        if (failure) {
          if (mode === 'throw') throw failure;
          if (failure.name !== 'ConsentGuardError') internalError('cookie', '*', null, failure);
          return;
        }
        if (allow) origSet.call(this, value);
      },
    });
    restores.push(function () {
      Object.defineProperty(cookieOwner, 'cookie', cookieDesc);
    });
  });

  // cookieStore
  surface('cookie', function () {
    const store = win.cookieStore;
    patch(store, 'set', function (orig) {
      return function (this: any, a: any, b: any) {
        const init = a && typeof a === 'object' ? a : { name: a, value: b };
        const exp = init.expires == null ? null : Number(init.expires);
        const isDelete = exp !== null && exp <= Date.now();
        if (check('cookie', String(init.name), isDelete)) return orig.apply(this, arguments);
        return Promise.resolve();
      };
    });
    patch(store, 'delete', function (orig) {
      return function (this: any, a: any) {
        check('cookie', String(a && typeof a === 'object' ? a.name : a), true);
        return orig.apply(this, arguments);
      };
    });
  });

  // localStorage / sessionStorage
  surface('localStorage', function () {
    let local: any;
    let session: any;
    try {
      local = win.localStorage;
    } catch (e) {
      // storage can be unavailable (sandboxed frame, blocked by the browser)
    }
    try {
      session = win.sessionStorage;
    } catch (e) {
      // same
    }
    const proto = win.Storage && win.Storage.prototype;
    function area(self: any) {
      return self === local ? 'localStorage' : self === session ? 'sessionStorage' : null;
    }
    patch(proto, 'setItem', function (orig) {
      return function (this: any, key: any) {
        const kind = area(this);
        if (!kind || arguments.length < 2 || check(kind, String(key), false)) return orig.apply(this, arguments);
      };
    });
    patch(proto, 'removeItem', function (orig) {
      return function (this: any, key: any) {
        const kind = area(this);
        if (kind && arguments.length) check(kind, String(key), true);
        return orig.apply(this, arguments);
      };
    });
  });

  // indexedDB.open
  surface('indexedDB', function () {
    let idb: any;
    try {
      idb = win.indexedDB;
    } catch (e) {
      // unavailable
    }
    patch(idb, 'open', function (orig) {
      return function (this: any, name: any) {
        if (check('indexedDB', String(name), false)) return orig.apply(this, arguments);
        // Callers attach handlers to the returned request, so a blocked open
        // returns a request-shaped stub that fails asynchronously instead of undefined.
        const listeners: Record<string, any[]> = {};
        const request: any = {
          readyState: 'pending',
          result: undefined,
          error: null,
          source: null,
          transaction: null,
          onerror: null,
          onsuccess: null,
          onupgradeneeded: null,
          onblocked: null,
          addEventListener: function (type: string, fn: any) {
            (listeners[type] = listeners[type] || []).push(fn);
          },
          removeEventListener: function (type: string, fn: any) {
            const list = listeners[type] || [];
            const at = list.indexOf(fn);
            if (at !== -1) list.splice(at, 1);
          },
          dispatchEvent: function () {
            return true;
          },
        };
        win.setTimeout(function () {
          const text = 'indexedDB.open(' + JSON.stringify(String(name)) + ') blocked by consent-kit guard';
          request.readyState = 'done';
          try {
            request.error = new win.DOMException(text, 'SecurityError');
          } catch (e) {
            request.error = new Error(text);
          }
          const event = {
            type: 'error',
            target: request,
            currentTarget: request,
            preventDefault: function () {},
            stopPropagation: function () {},
          };
          const handlers = (request.onerror ? [request.onerror] : []).concat(listeners.error || []);
          for (let i = 0; i < handlers.length; i++) {
            try {
              handlers[i].call(request, event);
            } catch (e) {
              // the page's handler failed; not ours to surface
            }
          }
        }, 0);
        return request;
      };
    });
  });

  // <script src> / <iframe src> insertion
  surface('script', function () {
    if (!win.MutationObserver || !doc) return;
    // node -> src that was allowed, so childList + attribute records for one insertion decide once
    const allowed = new WeakMap<object, string>();

    function checkNode(node: any, errors: any[]) {
      const tag = String(node.nodeName).toUpperCase();
      const kind = tag === 'SCRIPT' ? 'script' : tag === 'IFRAME' ? 'iframe' : null;
      if (!kind || !node.getAttribute) return;
      const src = node.getAttribute('src');
      if (!src || !doc.contains(node)) return;
      // Inert until CookieConsent re-inserts it as a real script, which is checked then.
      if (kind === 'script' && String(node.getAttribute('type') || '').toLowerCase() === 'text/plain') return;
      if (allowed.get(node) === src) return;
      let u: any = null;
      try {
        u = new win.URL(src, doc.baseURI);
      } catch (e) {
        // unparseable src: treated as undeclared below
      }
      if (u && u.protocol === 'about:') return;
      let ok = false;
      try {
        ok = check(kind, u ? u.origin + u.pathname : String(src), false, u);
      } catch (e) {
        errors.push(e);
      }
      if (ok) {
        allowed.set(node, src);
        return;
      }
      try {
        if (kind === 'script') node.setAttribute('type', 'text/plain');
        if (node.parentNode) node.parentNode.removeChild(node);
      } catch (e) {
        internalError(kind, String(src), null, e);
      }
    }

    const observer = new win.MutationObserver(function (records: any[]) {
      const errors: any[] = [];
      for (let i = 0; i < records.length; i++) {
        const record = records[i];
        try {
          if (record.type === 'attributes') {
            checkNode(record.target, errors);
            continue;
          }
          for (let j = 0; j < record.addedNodes.length; j++) {
            const node = record.addedNodes[j];
            if (node.nodeType !== 1) continue;
            checkNode(node, errors);
            const inner = node.querySelectorAll('script[src],iframe[src]');
            for (let k = 0; k < inner.length; k++) checkNode(inner[k], errors);
          }
        } catch (e) {
          internalError('script', '*', null, e);
        }
      }
      // throw mode: surfaces as an uncaught error (window.onerror / Playwright pageerror),
      // because an observer callback has no caller to throw to.
      if (errors.length) throw errors[0];
    });
    observer.observe(doc, { childList: true, subtree: true, attributes: true, attributeFilter: ['src'] });
    restores.push(function () {
      observer.disconnect();
    });
  });

  // fetch / XMLHttpRequest / sendBeacon origins: observation only, never blocks.
  // Each origin is labelled declared or undeclared against manifest.endpoints, and
  // recorded once per label (per matched artefact and consent state), keyed by
  // origin alone so paths and query strings stay out of the record.
  if (o.observeNetwork) {
    surface('network', function () {
      const seen: Record<string, number> = {};
      function note(input: any) {
        try {
          const raw = typeof input === 'string' ? input : input && input.url ? input.url : String(input);
          const u = new win.URL(raw, doc.baseURI);
          const origin = u.origin;
          let entry: any = null;
          try {
            entry = match('network', origin + u.pathname, u);
          } catch (e) {
            // no usable endpoints matcher: undeclared
          }
          const lack = entry ? lacking(entry) : { categories: [], services: [] };
          const consented = !lack.categories.length && !lack.services.length;
          const id = origin + '|' + (entry ? 'd' + (consented ? '+' : '-') + entry.id : 'u');
          if (seen[id]) return;
          seen[id] = 1;
          const obs = observation('network', origin, entry ? entry.id : null, 'observed', 'allowed', lack.categories);
          obs.declared = !!entry;
          if (lack.services.length) obs.missingServices = lack.services;
          push(obs);
        } catch (e) {
          // observation is best effort
        }
      }
      patch(win, 'fetch', function (orig) {
        return function (this: any, input: any) {
          note(input);
          return orig.apply(this, arguments);
        };
      });
      patch(win.XMLHttpRequest && win.XMLHttpRequest.prototype, 'open', function (orig) {
        return function (this: any, _method: any, url: any) {
          note(url);
          return orig.apply(this, arguments);
        };
      });
      patch(nav, 'sendBeacon', function (orig) {
        return function (this: any, url: any) {
          note(url);
          return orig.apply(this, arguments);
        };
      });
    });
  }

  // The install marker: the audit reads it to tell "guard ran" from "the browser
  // refused the inline script" (a CSP hash that does not match its text).
  try {
    win.__ck_guard = { mode: mode };
  } catch (e) {
    // a frozen window: the guard still works, only the marker is missing
  }

  return {
    observed: observed,
    uninstall: function () {
      try {
        delete win.__ck_guard;
      } catch (e) {
        // ignore
      }
      while (restores.length) {
        try {
          (restores.pop() as () => void)();
        } catch (e) {
          // keep restoring the rest
        }
      }
    },
  };
}
