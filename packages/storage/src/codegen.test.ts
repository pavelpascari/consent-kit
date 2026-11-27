import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { renderStorageModule, storageDeclarations } from './index.ts';
import { fixtureRegistry } from './testing/fixture.ts';

/**
 * Type-check `usage` against the generated module. Generated and usage files are in
 * memory; `@consent-kit/storage` resolves to the real facade source.
 */
function typeErrors(generated: string, usage: string): string[] {
  const files: Record<string, string> = { '/storage.gen.ts': generated, '/usage.ts': usage };
  const options: ts.CompilerOptions = {
    strict: true,
    noEmit: true,
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    allowImportingTsExtensions: true,
    skipLibCheck: true,
    types: [],
    paths: { '@consent-kit/storage': [fileURLToPath(new URL('./facade.ts', import.meta.url))] },
  };
  const host = ts.createCompilerHost(options);
  const original = { fileExists: host.fileExists, readFile: host.readFile, getSourceFile: host.getSourceFile };
  host.fileExists = (name) => name in files || original.fileExists(name);
  host.readFile = (name) => files[name] ?? original.readFile(name);
  host.getSourceFile = (name, languageVersion, ...rest) =>
    name in files ? ts.createSourceFile(name, files[name]!, languageVersion) : original.getSourceFile(name, languageVersion, ...rest);
  const program = ts.createProgram(Object.keys(files), options, host);
  return ts.getPreEmitDiagnostics(program).map((d) => ts.flattenDiagnosticMessageText(d.messageText, '\n'));
}

describe('storageDeclarations', () => {
  const declarations = storageDeclarations(fixtureRegistry());

  it('keeps only cookie and storage artefacts, exact names by key and patterns by artefact id', () => {
    expect(Object.keys(declarations.cookies.keys)).toEqual(['_ads', 'prefs', 'sid', 'visit']);
    expect(Object.keys(declarations.cookies.patterns)).toEqual(['stats-cookie']);
    expect(Object.keys(declarations.local.keys)).toEqual(['theme']);
    expect(Object.keys(declarations.local.patterns)).toEqual(['draft-keys']);
    expect(Object.keys(declarations.session.keys)).toEqual(['funnel']);
    expect(Object.keys(declarations.session.patterns)).toEqual(['stats-cache']);
    expect(Object.keys(declarations.indexedDB.keys)).toEqual(['offline', 'stats']);
  });

  it('derives categories from consent-basis purposes only, sorted, and the service from the processor', () => {
    expect(declarations.local.keys.theme).toEqual({ id: 'theme-key', categories: [] });
    expect(declarations.cookies.keys._ads).toEqual({
      id: 'ads-cookie',
      categories: ['analytics', 'marketing'],
      service: 'plausible',
      thirdParty: true,
      attributes: { path: '/', maxAge: 604_800 },
    });
    expect(declarations.session.patterns['stats-cache']).toEqual({ id: 'stats-cache', categories: ['analytics'], service: 'plausible', thirdParty: true, pattern: '^stats:' });
  });

  it('marks only non-first-party processors as third party', () => {
    expect(declarations.cookies.keys.visit).toMatchObject({ service: 'own-stats' });
    expect(declarations.cookies.keys.visit).not.toHaveProperty('thirdParty');
  });

  it('derives cookie attributes from the declaration: no max-age for session, days to seconds otherwise', () => {
    expect(declarations.cookies.keys.sid).toEqual({ id: 'session-cookie', categories: [], attributes: { path: '/' }, httpOnly: true });
    expect(declarations.cookies.keys.prefs!.attributes).toEqual({ path: '/', maxAge: 2_592_000, sameSite: 'Lax', secure: true });
    expect(declarations.cookies.keys.visit!.attributes).toEqual({ path: '/', maxAge: 31_536_000, domain: '.example.com' });
  });

  it('omits the service when a processor-owned artefact has no consent category', () => {
    const registry = fixtureRegistry();
    registry.artefacts = [{ id: 'cdn-cookie', kind: 'cookie', name: 'cdn', duration: 'session', purposes: ['essential'], processor: 'plausible' }];
    expect(storageDeclarations(registry).cookies.keys.cdn).toEqual({ id: 'cdn-cookie', categories: [], thirdParty: true, attributes: { path: '/' } });
  });

  it('rejects what the validator should have caught', () => {
    const withArtefacts = (artefacts: ReturnType<typeof fixtureRegistry>['artefacts']) => ({ ...fixtureRegistry(), artefacts });
    expect(() => storageDeclarations(withArtefacts([{ id: 'a', kind: 'cookie', name: 'a', duration: 'until-withdrawn', purposes: ['essential'] }]))).toThrow(/cookie "a" has duration "until-withdrawn"/);
    expect(() => storageDeclarations(withArtefacts([{ id: 'a', kind: 'storage', area: 'local', purposes: ['essential'] }]))).toThrow(/neither a name\/key nor a pattern/);
    expect(() =>
      storageDeclarations(
        withArtefacts([
          { id: 'a', kind: 'storage', area: 'local', key: 'k', purposes: ['essential'] },
          { id: 'b', kind: 'storage', area: 'local', key: 'k', purposes: ['analytics'] },
        ]),
      ),
    ).toThrow(/local storage key "k" is declared by both "a" and "b"/);
  });
});

describe('renderStorageModule', () => {
  const source = renderStorageModule(fixtureRegistry());
  const imports = "import { createProjectStorage, declarations } from './storage.gen.ts';\nconst accepted = () => true;\n";

  it('is independent of declaration order', () => {
    const registry = fixtureRegistry();
    registry.artefacts.reverse();
    registry.purposes.reverse();
    expect(renderStorageModule(registry)).toBe(source);
  });

  it('emits the declarations as a const literal', () => {
    expect(source).toContain('export const declarations = {\n  "cookies": {\n    "keys": {\n      "_ads": {');
    expect(source).toContain('} as const satisfies StorageDeclarations;');
    expect(source).toContain('export function createProjectStorage<');
  });

  it('type-checks for declared keys, in every area', () => {
    const usage = `${imports}
      const storage = createProjectStorage(accepted);
      const theme: unknown = storage.local.get('theme');
      const result = storage.local.set('theme', { any: ['json'] });
      if (!result.ok && result.reason === 'not_consented') { const missing: string[] = result.missing; void missing; }
      storage.session.set('funnel', 1);
      storage.cookies.set('prefs', 'x');
      storage.cookies.get('_ads');
      storage.cookies.setThirdParty('_ads', 1);
      storage.cookies.remove('_ads');
      storage.local.matching('draft-keys').set('draft:1', 'x');
      storage.session.matching('stats-cache').setThirdParty('stats:x', 1);
      storage.session.matching('stats-cache').remove('stats:x');
      storage.openDatabase('offline');
      const removed: { area: string; key: string; id: string }[] = storage.clearUnconsented();
      void removed;
      const id: 'theme-key' = declarations.local.keys.theme.id;
      void theme; void id;`;
    expect(typeErrors(source, usage)).toEqual([]);
  }, 30_000);

  it.each([
    ['a misspelt key', "storage.local.get('thmee');", /'"thmee"' is not assignable to parameter of type '"theme"'/],
    ['a misspelt key on set', "storage.local.set('thmee', 1);", /'"thmee"' is not assignable/],
    ['a key from another area', "storage.session.get('theme');", /'"theme"' is not assignable/],
    ['a misspelt pattern id', "storage.local.matching('draft-key');", /'"draft-key"' is not assignable/],
    ['set on an HttpOnly cookie', "storage.cookies.set('sid', 'x');", /'"sid"' is not assignable/],
    ['get on an HttpOnly cookie', "storage.cookies.get('sid');", /'"sid"' is not assignable/],
    ['a plain set on a third-party key', "storage.cookies.set('_ads', 1);", /'"_ads"' is not assignable/],
    ['setThirdParty on a first-party key', "storage.cookies.setThirdParty('prefs', 1);", /'"prefs"' is not assignable/],
    ['a plain set on a third-party pattern', "storage.session.matching('stats-cache').set('stats:x', 1);", /Property 'set' does not exist/],
    ['an undeclared database', "storage.openDatabase('nope');", /'"nope"' is not assignable/],
  ])('makes %s a type error', (_name, statement, message) => {
    const errors = typeErrors(source, `${imports}const storage = createProjectStorage(accepted);\n${statement}`);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatch(message);
  }, 30_000);

  it('applies a project-supplied value type map, and rejects a map naming an undeclared key', () => {
    const typed = `${imports}
      type Draft = { body: string };
      const storage = createProjectStorage<{ theme: 'light' | 'dark'; 'draft-keys': Draft }>(accepted);
      const theme: 'light' | 'dark' | undefined = storage.local.get('theme');
      const draft: Draft | undefined = storage.local.matching('draft-keys').get('draft:1');
      storage.local.set('theme', 'dark');
      const funnel: unknown = storage.session.get('funnel');
      const isLight = (value: unknown): value is 'light' => value === 'light';
      const light: 'light' | undefined = storage.local.get('theme', isLight);
      void theme; void draft; void funnel; void light;`;
    expect(typeErrors(source, typed)).toEqual([]);

    const wrongValue = typeErrors(source, `${imports}createProjectStorage<{ theme: 'light' | 'dark' }>(accepted).local.set('theme', 'blue');`);
    expect(wrongValue).toHaveLength(1);
    expect(wrongValue[0]).toMatch(/'"blue"' is not assignable/);

    expect(typeErrors(source, `${imports}createProjectStorage<{ thmee: 'light' | 'dark' }>(accepted);`)).toHaveLength(1);
  }, 30_000);

  it('type-checks for a registry with no storage artefacts at all', () => {
    const empty = renderStorageModule({ ...fixtureRegistry(), artefacts: [] });
    expect(typeErrors(empty, `${imports}createProjectStorage(accepted);`)).toEqual([]);
    expect(typeErrors(empty, `${imports}createProjectStorage(accepted).local.get('theme');`)).toHaveLength(1);
  }, 30_000);
});
