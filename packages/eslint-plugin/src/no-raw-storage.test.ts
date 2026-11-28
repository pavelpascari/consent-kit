import tsParser from '@typescript-eslint/parser';
import { Linter, RuleTester } from 'eslint';
import { describe, expect, it } from 'vitest';
import plugin, { recommended } from './index.ts';
import { noRawStorage } from './no-raw-storage.ts';

RuleTester.describe = describe;
RuleTester.it = it;
RuleTester.itOnly = it.only;

const BROWSER_GLOBALS = Object.fromEntries(
  ['window', 'self', 'document', 'localStorage', 'sessionStorage', 'cookieStore', 'indexedDB', 'navigator'].map((name) => [name, 'readonly' as const]),
);

/** One error whose only suggestion rewrites the code to `output`. */
const suggests = (api: string, replacement: string, output: string) => ({
  messageId: 'useFacade',
  data: { api, replacement, module: './storage.gen' },
  suggestions: [{ messageId: 'suggestFacade', output }],
});
/** One error with no suggestion. */
const flags = (api: string, replacement: string) => ({ messageId: 'useFacade', data: { api, replacement, module: './storage.gen' }, suggestions: [] });

const valid = [
  // Shadowed globals are somebody else's object.
  "const localStorage = createFake(); localStorage.setItem('a', '1');",
  "function f(localStorage) { return localStorage.getItem('a'); }",
  "import { sessionStorage } from './fake'; sessionStorage.clear();",
  "function f(document) { return document.cookie; }",
  "const navigator = { sendBeacon() {} }; navigator.sendBeacon('/x');",
  "function f() { const window = fake; return window.localStorage; }",
  // Same names as properties of other objects.
  'const c = request.cookie; response.cookie = c;',
  'const o = { cookie: 1, localStorage: 2 }; o.localStorage; o.cookie;',
  'app.localStorage.getItem("a"); app.document.cookie; app.navigator.sendBeacon("/x");',
  'class A { localStorage = 1; cookie() { return this.cookie; } }',
  // The facade itself, and neighbouring APIs that are not forbidden.
  "storage.local.set('theme', 'dark'); storage.cookies.get('sid');",
  'document.title = "x"; document.querySelector("a"); navigator.userAgent; indexedDB.deleteDatabase("x"); window.location.href;',
  // Dynamic property names cannot be judged.
  'document[name]; window[name];',
  { code: "localStorage.getItem('a'); window.sessionStorage.clear();", options: [{ allow: ['localStorage', 'sessionStorage'] }] },
  { code: "document.cookie = 'a=1'; navigator.sendBeacon('/x'); indexedDB.open('db'); cookieStore.get('a');", options: [{ allow: ['document.cookie', 'navigator.sendBeacon', 'indexedDB.open', 'cookieStore'] }] },
];

const invalid = [
  // Simple get / set / remove: suggestions.
  { code: "const v = localStorage.getItem('theme');", errors: [suggests('localStorage', 'storage.local.get(key)', "const v = storage.local.get('theme');")] },
  { code: 'localStorage.setItem(key, JSON.stringify(value));', errors: [suggests('localStorage', 'storage.local.set(key, value)', 'storage.local.set(key, JSON.stringify(value));')] },
  { code: "sessionStorage.removeItem('funnel');", errors: [suggests('sessionStorage', 'storage.session.remove(key)', "storage.session.remove('funnel');")] },
  { code: "window.localStorage.getItem('a');", errors: [suggests('localStorage', 'storage.local.get(key)', "storage.local.get('a');")] },
  { code: "globalThis.sessionStorage.setItem('a', b);", errors: [suggests('sessionStorage', 'storage.session.set(key, value)', "storage.session.set('a', b);")] },
  { code: "self.localStorage?.getItem('a');", errors: [suggests('localStorage', 'storage.local.get(key)', "storage.local.get('a');")] },
  { code: "window.window.localStorage['getItem']('a');", errors: [suggests('localStorage', 'storage.local.get(key)', "storage.local.get('a');")] },
  // Known method, but not a call the suggestion can rewrite.
  { code: 'localStorage.setItem(...args);', errors: [flags('localStorage', 'storage.local.set(key, value)')] },
  { code: 'const read = localStorage.getItem;', errors: [flags('localStorage', 'storage.local.get(key)')] },
  // Every other use of the storage objects.
  { code: 'localStorage.foo = 1;', errors: [flags('localStorage', 'storage.local')] },
  { code: "localStorage['foo'];", errors: [flags('localStorage', 'storage.local')] },
  { code: 'localStorage[key] = value;', errors: [flags('localStorage', 'storage.local')] },
  { code: 'sessionStorage.clear();', errors: [flags('sessionStorage', 'storage.session')] },
  { code: 'for (let i = 0; i < localStorage.length; i++) {}', errors: [flags('localStorage', 'storage.local')] },
  { code: 'const store = window.localStorage;', errors: [flags('localStorage', 'storage.local')] },
  { code: 'persist(sessionStorage);', errors: [flags('sessionStorage', 'storage.session')] },
  { code: "window['localStorage'].clear();", errors: [flags('localStorage', 'storage.local')] },
  { code: 'const { localStorage: store, sessionStorage } = window;', errors: [flags('localStorage', 'storage.local'), flags('sessionStorage', 'storage.session')] },
  { code: 'delete localStorage.foo;', errors: [flags('localStorage', 'storage.local')] },
  // document.cookie, read and write.
  { code: 'const all = document.cookie;', errors: [flags('document.cookie', 'storage.cookies.get(name)')] },
  { code: "document.cookie = 'a=1; Max-Age=60';", errors: [flags('document.cookie', 'storage.cookies.set(name, value)')] },
  { code: "document.cookie += 'a=1';", errors: [flags('document.cookie', 'storage.cookies.set(name, value)')] },
  { code: "window.document.cookie.split(';');", errors: [flags('document.cookie', 'storage.cookies.get(name)')] },
  { code: "globalThis.document['cookie'] = x;", errors: [flags('document.cookie', 'storage.cookies.set(name, value)')] },
  { code: 'const { cookie } = document;', errors: [flags('document.cookie', 'storage.cookies.get(name)')] },
  // cookieStore.
  { code: "await cookieStore.get('sid');", errors: [flags('cookieStore', 'storage.cookies.get(name)')] },
  { code: "cookieStore.set('a', '1');", errors: [flags('cookieStore', 'storage.cookies.set(name, value)')] },
  { code: "window.cookieStore.delete('a');", errors: [flags('cookieStore', 'storage.cookies.remove(name)')] },
  { code: "cookieStore.addEventListener('change', f);", errors: [flags('cookieStore', 'storage.cookies')] },
  // indexedDB.open and sendBeacon.
  { code: "const request = indexedDB.open('offline', 2);", errors: [flags('indexedDB.open', 'storage.openDatabase(name)')] },
  { code: "window.indexedDB.open('offline');", errors: [flags('indexedDB.open', 'storage.openDatabase(name)')] },
  { code: "navigator.sendBeacon('/collect', body);", errors: [{ messageId: 'noFacade' }] },
  { code: 'const { sendBeacon } = window.navigator;', errors: [{ messageId: 'noFacade' }] },
  // A shadow in one scope does not hide the global in another.
  { code: "function f(localStorage) { return localStorage; } localStorage.clear();", errors: [{ ...flags('localStorage', 'storage.local'), line: 1, column: 51 }] },
  // Options.
  {
    code: "localStorage.getItem('a'); document.cookie;",
    options: [{ allow: ['document.cookie'], facadeModule: '@/lib/storage', facadeName: 'store' }],
    errors: [{ messageId: 'useFacade', data: { api: 'localStorage', replacement: 'store.local.get(key)', module: '@/lib/storage' }, suggestions: [{ messageId: 'suggestFacade', output: "store.local.get('a'); document.cookie;" }] }],
  },
];

describe('no-raw-storage', () => {
  new RuleTester({ languageOptions: { ecmaVersion: 2022, sourceType: 'module' } }).run('no-raw-storage (globals not declared)', noRawStorage, { valid, invalid });
  new RuleTester({ languageOptions: { ecmaVersion: 2022, sourceType: 'module', globals: BROWSER_GLOBALS } }).run('no-raw-storage (browser globals declared)', noRawStorage, { valid, invalid });
  new RuleTester({ languageOptions: { parser: tsParser, sourceType: 'module', globals: BROWSER_GLOBALS } }).run('no-raw-storage (typescript parser)', noRawStorage, {
    valid: [
      ...valid,
      'type Store = typeof localStorage; let s: Store; interface Jar { cookie: string } const jar = {} as Jar; jar.cookie;',
      'function f(localStorage: Storage): string | null { return localStorage.getItem("a"); }',
    ],
    invalid: [
      ...invalid,
      { code: "const v: string | null = (localStorage as Storage).getItem('a');", errors: [suggests('localStorage', 'storage.local.get(key)', "const v: string | null = storage.local.get('a');")] },
      { code: "localStorage!.setItem('a', value satisfies string);", errors: [suggests('localStorage', 'storage.local.set(key, value)', "storage.local.set('a', value satisfies string);")] },
      { code: '(document as any).cookie = value as string;', errors: [flags('document.cookie', 'storage.cookies.set(name, value)')] },
      { code: '(<any>window).sessionStorage.clear();', errors: [flags('sessionStorage', 'storage.session')] },
      { code: "enum E { A } navigator!.sendBeacon('/x');", errors: [{ messageId: 'noFacade' }] },
    ],
  });

  it('message names the facade call and the module', () => {
    const [message] = new Linter().verify("localStorage.setItem('a', 'b');", [recommended]);
    expect(message?.ruleId).toBe('@consent-kit/no-raw-storage');
    expect(message?.message).toBe("Raw `localStorage` bypasses the consent registry. Use `storage.local.set(key, value)` from './storage.gen' instead.");
    expect(message?.severity).toBe(2);
    expect(message?.fix).toBeUndefined();
    expect(message?.suggestions?.[0]?.fix.text).toBe("storage.local.set('a', 'b')");
  });

  it('the sendBeacon message shows the disable comment with the configured rule id', () => {
    const [message] = new Linter().verify("navigator.sendBeacon('/x');", [recommended]);
    expect(message?.message).toContain('// eslint-disable-next-line @consent-kit/no-raw-storage -- <reason>');
  });

  it('an inline disable comment with a reason silences it', () => {
    const code = "// eslint-disable-next-line @consent-kit/no-raw-storage -- migrating legacy key\nlocalStorage.getItem('a');";
    expect(new Linter().verify(code, [recommended])).toEqual([]);
  });

  it('exports a flat recommended config wired to the plugin', () => {
    expect(plugin.configs.recommended).toBe(recommended);
    expect(recommended.plugins?.['@consent-kit']).toBe(plugin);
    expect(plugin.rules?.['no-raw-storage']).toBe(noRawStorage);
  });

  it('names itself as the scoped package, so ESLint refers to it as @consent-kit', () => {
    expect(plugin.meta).toEqual({ name: '@consent-kit/eslint-plugin', version: expect.stringMatching(/^\d+\.\d+\.\d+/) });
  });
});
