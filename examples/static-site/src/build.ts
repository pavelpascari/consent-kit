/**
 * Builds the example into `dist/`. Node built-ins, the `@consent-kit/cli` package
 * (its CLI and the helpers it re-exports), and the repo root's esbuild for the
 * one browser bundle.
 *
 *   node --experimental-strip-types src/build.ts [--out <dir>] [--gen <dir>]
 *        [--vendor-origin <origin>] [--guard-mode <mode>] [--registry <file>] [--gen-only]
 *
 * Steps:
 *  1. `consent-kit build` compiles privacy.registry.yaml into `src/consent.gen/`.
 *     (`--gen-only` stops here: that is all the typechecker needs.)
 *  2. esbuild bundles src/client/main.ts (which imports the generated `.ts`
 *     modules) into one plain script, `assets/site.js`.
 *  3. Each page gets the inline guard as the first script in <head>, the
 *     consent-gated analytics tag from `consentScriptTag`, the video placeholder
 *     from `consentEmbed`, and the footer link.
 *     The request page gets the generated form (`subject-request-form.en.html`).
 *  4. The generated `_headers` (the Content-Security-Policy) is copied next to
 *     the pages; src/server.ts sends it as a real response header.
 *
 * The policy is the strict default: `default-src 'none'` and nothing inline. The
 * site needs no loosening. CookieConsent's stylesheet is served from the site
 * itself (`/assets/cookieconsent.css`), and CookieConsent adds neither `<style>`
 * elements nor `style` attributes; the inline guard runs by its hash. The one
 * deviation `consent-kit check` reports is automatic: `upgrade-insecure-requests`
 * is left out because the fake vendors are declared with http: URLs.
 */
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { consentEmbed, consentScriptTag, parseRegistry, run as consentKit } from '@consent-kit/cli';
import { DEFAULT_VENDOR_PORT, VENDOR_HOST } from './server.ts';

const projectDir = fileURLToPath(new URL('..', import.meta.url));
const repoRoot = resolve(projectDir, '../..');

/** The vendor origin written in privacy.registry.yaml. */
export const DECLARED_VENDOR_ORIGIN = `http://${VENDOR_HOST}:${DEFAULT_VENDOR_PORT}`;

export type GuardMode = 'throw' | 'record' | 'report' | 'enforce';

export interface BuildSiteOptions {
  /** Where the site is written. Default `dist/`. Emptied first. */
  outDir?: string;
  /** Where the CLI writes the generated consent files. Default `src/consent.gen/`. */
  genDir?: string;
  /**
   * Origin of the fake vendor server. When it differs from the one in
   * privacy.registry.yaml, the registry is copied into `genDir` with the origin
   * replaced, and that copy is compiled. This is how tests run on free ports.
   */
  vendorOrigin?: string;
  /** Compile this registry file instead of privacy.registry.yaml. For tests that declare more. */
  registry?: string;
  /** Inline guard mode. Default `record`, the mode the audit is meant to run against. */
  guardMode?: GuardMode;
  /** Stop after step 1: only the generated consent files, no site. */
  genOnly?: boolean;
}

export interface BuildSiteResult {
  outDir: string;
  genDir: string;
  /** The registry that was compiled (the rewritten copy when `vendorOrigin` was given). */
  registryPath: string;
  vendorOrigin: string;
  pages: string[];
}

// esbuild is a devDependency of the repo root, not of this example.
const requireFromRoot = createRequire(join(repoRoot, 'package.json'));

/** Runs the consent-kit CLI in this process, as `npx consent-kit …` would in a project. */
function runCli(args: string[]): void {
  let output = '';
  const sink = { write: (text: string) => (output += text) };
  const status = consentKit(args, { cwd: projectDir, stdout: sink, stderr: sink });
  if (status !== 0) throw new Error(`consent-kit ${args.join(' ')} failed (exit ${String(status)}):\n${output}`);
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function layout(parts: { title: string; body: string; guard: string; analyticsTag: string }): string {
  // The guard must be the first script the parser meets, and its text must be
  // byte-identical to guard.inline.js: the CSP allows it by hash.
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <script>${parts.guard}</script>
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${escapeHtml(parts.title)} - Static site example</title>
    <link rel="stylesheet" href="/assets/cookieconsent.css" />
    <link rel="stylesheet" href="/assets/site.css" />
    ${parts.analyticsTag}
    <script src="/assets/cookieconsent.umd.js" defer></script>
    <script src="/assets/site.js" defer></script>
  </head>
  <body>
    <header>
      <nav>
        <a href="/">Home</a>
        <a href="/video.html">Video</a>
        <a href="/about.html">About</a>
        <a href="/privacy-request.html">Privacy request</a>
      </nav>
      <button type="button" class="plain" id="theme-toggle">Dark theme</button>
    </header>
    <main>
${parts.body}
    </main>
    <footer>
      <button type="button" class="plain" data-cc="show-preferencesModal">Privacy preferences</button>
    </footer>
  </body>
</html>
`;
}

export async function buildSite(options: BuildSiteOptions = {}): Promise<BuildSiteResult> {
  const outDir = resolve(options.outDir ?? join(projectDir, 'dist'));
  const genDir = resolve(options.genDir ?? join(projectDir, 'src/consent.gen'));
  const vendorOrigin = options.vendorOrigin ?? DECLARED_VENDOR_ORIGIN;
  const guardMode = options.guardMode ?? 'record';

  // 1. Compile the registry with the CLI.
  let registryPath = options.registry !== undefined ? resolve(options.registry) : join(projectDir, 'privacy.registry.yaml');
  mkdirSync(genDir, { recursive: true });
  if (vendorOrigin !== DECLARED_VENDOR_ORIGIN || options.registry !== undefined) {
    const rewritten = readFileSync(registryPath, 'utf8').replaceAll(DECLARED_VENDOR_ORIGIN, vendorOrigin);
    registryPath = join(genDir, 'privacy.registry.yaml');
    writeFileSync(registryPath, rewritten);
  }
  runCli(['build', '--registry', registryPath, '--out', genDir, '--guard-mode', guardMode]);

  if (options.genOnly) return { outDir, genDir, registryPath, vendorOrigin, pages: [] };

  // 2. Bundle the browser entry. The generated modules are TypeScript; esbuild
  //    strips the types and inlines them together with the storage facade.
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(join(outDir, 'assets'), { recursive: true });
  const esbuild = requireFromRoot('esbuild') as typeof import('esbuild');
  esbuild.buildSync({
    entryPoints: [join(projectDir, 'src/client/main.ts')],
    outfile: join(outDir, 'assets/site.js'),
    bundle: true,
    format: 'iife',
    target: 'es2020',
    logLevel: 'warning',
    // `#consent/*` is this package's import alias for the CLI output directory.
    alias: { '#consent': genDir },
    // The generated storage module imports '@consent-kit/storage'; when genDir is
    // outside this package, that still has to resolve from here.
    nodePaths: [join(projectDir, 'node_modules')],
  });

  const cookieConsentDist = join(realpathSync(join(projectDir, 'node_modules/vanilla-cookieconsent')), 'dist');
  copyFileSync(join(cookieConsentDist, 'cookieconsent.umd.js'), join(outDir, 'assets/cookieconsent.umd.js'));
  copyFileSync(join(cookieConsentDist, 'cookieconsent.css'), join(outDir, 'assets/cookieconsent.css'));
  copyFileSync(join(projectDir, 'src/site.css'), join(outDir, 'assets/site.css'));

  // 3. Pages.
  const parsed = parseRegistry(readFileSync(registryPath, 'utf8'));
  if (!parsed.ok) throw new Error(`invalid registry: ${parsed.errors.map((e) => e.message).join('; ')}`);
  const registry = parsed.registry;

  // Verbatim, including the trailing newline: the CSP hash covers exactly this text.
  const guard = readFileSync(join(genDir, 'guard.inline.js'), 'utf8');
  const analyticsTag = consentScriptTag(registry, 'acme_script');
  const videoVendor = registry.processors.find((p) => p.id === 'acme-video')?.name ?? 'a third party';
  const videoEmbed = consentEmbed(registry, 'acme_video_embed', {
    title: `${videoVendor} player`,
    // Shown until src/client/main.ts (`syncEmbeds`) swaps in the iframe.
    placeholder:
      `<div><p>This video is provided by ${escapeHtml(videoVendor)}. Loading it sends your IP address to them.</p>` +
      '<button type="button" class="plain" data-embed-allow>Allow embedded video</button></div>',
  });

  const pagesDir = join(projectDir, 'pages');
  const pages = readdirSync(pagesDir).filter((name) => name.endsWith('.html')).sort();
  for (const name of pages) {
    const source = readFileSync(join(pagesDir, name), 'utf8');
    const title = /<!--\s*title:\s*(.*?)\s*-->/.exec(source)?.[1] ?? basename(name, '.html');
    const body = source
      .replace(/<!--\s*title:.*?-->\n?/, '')
      .replace('{{VIDEO_EMBED}}', videoEmbed)
      // The request form as consent-kit build wrote it: a plain same-origin POST, no script.
      .replace('{{SUBJECT_REQUEST_FORM}}', () => {
        const form = join(genDir, 'subject-request-form.en.html');
        return existsSync(form) ? readFileSync(form, 'utf8') : '<p>This site takes no data protection requests through a form.</p>';
      });
    writeFileSync(join(outDir, name), layout({ title, body, guard, analyticsTag }));
  }

  // 4. The CSP, as a `_headers` file for the static host (and for src/server.ts).
  copyFileSync(join(genDir, '_headers'), join(outDir, '_headers'));

  return { outDir, genDir, registryPath, vendorOrigin, pages };
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({
    options: {
      out: { type: 'string' },
      gen: { type: 'string' },
      'vendor-origin': { type: 'string' },
      'guard-mode': { type: 'string' },
      registry: { type: 'string' },
      'gen-only': { type: 'boolean' },
    },
  });
  const result = await buildSite({
    outDir: values.out,
    genDir: values.gen,
    vendorOrigin: values['vendor-origin'],
    guardMode: values['guard-mode'] as GuardMode | undefined,
    registry: values.registry,
    genOnly: values['gen-only'],
  });
  if (values['gen-only']) process.stdout.write(`Generated the consent files in ${result.genDir}.\n`);
  else process.stdout.write(`Built ${result.pages.length} pages into ${result.outDir} (vendor origin ${result.vendorOrigin}).\n`);
}
