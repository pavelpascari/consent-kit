import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { renderRegistryModule } from './index.ts';
import { fixtureRegistry } from './testing/fixture.ts';

/** Type-check `usage` against the generated module, entirely in memory. Returns error messages. */
function typeErrors(generated: string, usage: string): string[] {
  const files: Record<string, string> = { '/registry.gen.ts': generated, '/usage.ts': usage };
  const options: ts.CompilerOptions = { strict: true, noEmit: true, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, allowImportingTsExtensions: true, types: [] };
  const host = ts.createCompilerHost(options);
  const original = { fileExists: host.fileExists, readFile: host.readFile, getSourceFile: host.getSourceFile };
  host.fileExists = (name) => name in files || original.fileExists(name);
  host.readFile = (name) => files[name] ?? original.readFile(name);
  host.getSourceFile = (name, languageVersion, ...rest) =>
    name in files ? ts.createSourceFile(name, files[name]!, languageVersion) : original.getSourceFile(name, languageVersion, ...rest);
  const program = ts.createProgram(Object.keys(files), options, host);
  return ts.getPreEmitDiagnostics(program).map((d) => ts.flattenDiagnosticMessageText(d.messageText, '\n'));
}

describe('renderRegistryModule', () => {
  const source = renderRegistryModule(fixtureRegistry());

  it('emits sorted string-literal unions and const objects for every id space', () => {
    expect(source).toContain('export type PurposeId = "analytics" | "essential" | "marketing";');
    expect(source).toContain('export type ConsentPurposeId = "analytics" | "marketing";');
    expect(source).toContain('export type ProcessorId = "acme-ads" | "plausible";');
    expect(source).toContain('export type ScriptId = "app-script" | "plausible-script";');
    expect(source).toContain('export type CookieId = "ads-cookie" | "session-cookie" | "shared-cookie" | "stats-cookie";');
    expect(source).toContain('export type StorageId = "offline-db" | "stats-cache" | "theme-key";');
    expect(source).toContain('export type IframeId = "map-embed";');
    expect(source).toContain('export type PixelId = "ads-pixel";');
    expect(source).toContain('export type EndpointId = "api" | "stats-endpoint";');
    expect(source).toContain('export type StylesheetId = never;');
    expect(source).toContain('export type FontId = never;');
    expect(source).toContain('export type MediaId = never;');
    expect(source).toContain('export type CollectionPointId = "contact-form";');
    expect(source).toContain('export type ArtefactId = "ads-cookie" | "ads-pixel" | "api" |');
    expect(source).toContain(
      'export const consentPurposeIds: { readonly [Id in ConsentPurposeId]: Id } = {\n  "analytics": "analytics",\n  "marketing": "marketing",\n};',
    );
  });

  it('emits never and an empty object for an empty id space', () => {
    const empty = renderRegistryModule({ ...fixtureRegistry(), artefacts: [], collectionPoints: [] });
    expect(empty).toContain('export type ArtefactId = never;');
    expect(empty).toContain('export const collectionPointIds: { readonly [Id in CollectionPointId]: Id } = {};');
  });

  it('is independent of declaration order', () => {
    const registry = fixtureRegistry();
    registry.artefacts.reverse();
    registry.purposes.reverse();
    expect(renderRegistryModule(registry)).toBe(source);
  });

  it('type-checks, and makes a misspelt id a type error', () => {
    const imports = "import { scriptIds, type ScriptId, type PurposeId } from './registry.gen.ts';\ndeclare function gate(id: ScriptId): void;\n";
    expect(typeErrors(source, `${imports}gate('plausible-script'); gate(scriptIds['app-script']); const p: PurposeId = 'analytics'; void p;`)).toEqual([]);

    const errors = typeErrors(source, `${imports}gate('plausbile-script');`);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatch(/'"plausbile-script"' is not assignable to parameter of type 'ScriptId'/);

    expect(typeErrors(source, `${imports}gate('stats-cookie');`)).toHaveLength(1);
    // Three full TypeScript programs, lib files included: about 4 s alone, but
    // past 30 s when the whole suite runs on a heavily loaded machine.
  }, 120_000);
});
