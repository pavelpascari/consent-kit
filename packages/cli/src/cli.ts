import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { parseArgs, type ParseArgsConfig } from 'node:util';
import type { GuardMode } from '@consent-kit/guard';
import { consentScriptTag } from '@consent-kit/compiler';
// The preset-aware parser: `presets` entries are expanded with the built-in catalogue.
import { parseRegistry } from '@consent-kit/presets';
import { buildOutputs, DEFAULT_GUARD_MODE, DEFAULT_OUT_DIR, GUARD_MODES, planWrites } from './build.ts';
import { DEFAULT_DOCS_DIR, DOCUMENTS_FILE, docs, parseDocumentsFile } from './docs.ts';
import {
  consumedReview,
  DEFAULT_REGISTRY_FILE,
  formatJsonFile,
  InputError,
  loadLock,
  loadReview,
  LOCK_FILE,
  readIfExists,
  REVIEW_FILE,
  writeFile,
} from './files.ts';
import { coloured, plain, plural, renderChangelogEntry, renderCheck, renderDiff, renderValidationErrors, revisionSentence, type Painter } from './render.ts';
import { analyse, makeLock, type Analysis, type LockFile } from './report.ts';

export const EXIT_OK = 0;
/** The check failed, or generated files are stale. */
export const EXIT_FAILED = 1;
/** Bad command line, or an input file that cannot be read. */
export const EXIT_USAGE = 2;

export interface Output {
  write(text: string): unknown;
  isTTY?: boolean;
}

export interface RunOptions {
  /** Relative paths resolve against this. Default `process.cwd()`. */
  cwd?: string;
  stdout?: Output;
  stderr?: Output;
  /** The clock `release` stamps the lock with. */
  now?: () => Date;
  /** Only `NO_COLOR` is read. Default `process.env`. */
  env?: Readonly<Record<string, string | undefined>>;
  /** How the `audit` command loads the optional `@consent-kit/audit` package. Injected in tests. */
  loadAudit?: () => Promise<AuditModule>;
}

/**
 * The part of `@consent-kit/audit` the `audit` command uses. Declared here
 * structurally: the package is an optional peer and is never imported statically,
 * so that it and Playwright stay out of this CLI's install and its bundled bin.
 */
export interface AuditModule {
  run(
    argv: readonly string[],
    io?: {
      cwd?: string;
      stdout?: { write(text: string): unknown };
      stderr?: { write(text: string): unknown };
      programName?: string;
      defaultRegistry?: string;
    },
  ): Promise<number>;
}

const AUDIT_PACKAGE = '@consent-kit/audit';

/** A variable specifier: bundlers leave the import alone, and it is resolved only when `audit` runs. */
function loadAuditPackage(): Promise<AuditModule> {
  const specifier = AUDIT_PACKAGE;
  return import(specifier) as Promise<AuditModule>;
}

const AUDIT_INSTALL_HINT = `"consent-kit audit" needs the optional package ${AUDIT_PACKAGE} (and its browser, Playwright's Chromium), which is not installed.
Install it next to @consent-kit/cli, then run the command again:

  npm install --save-dev ${AUDIT_PACKAGE}
  npx playwright install chromium
`;

const HELP = `consent-kit: compile privacy.registry.yaml into consent config, policy and guard files

Usage: consent-kit <command> [options]

Commands:
  check     Validate the registry and classify its changes since the last release
  diff      Print the changes since the last release (always exits 0 for a valid registry)
  build     Run check, then write the generated files
  docs      Run check, then write the privacy documents (policy, cookie table, Art. 30 record,
            processor list, field notices, changelog entry). Drafts, not legal advice
  release   Run check, then record the registry as released in privacy.lock.json
  script-tag <artefact-id>
            Print the consent-gated <script> tag for a script artefact
  audit <url>
            Check a running site against the registry in a real browser.
            Needs the optional package ${AUDIT_PACKAGE}; see "consent-kit audit --help"

Options (all commands):
  --registry <path>     Registry file (default: ${DEFAULT_REGISTRY_FILE})
  -h, --help            Show this help
  -v, --version         Show the version

Options (check, diff):
  --json                Print a machine-readable report

Options (audit): --page <path>, --check <id>, --exercise <file>, --json, --strict, --headed

Options (build):
  --out <dir>           Output directory (default: ${DEFAULT_OUT_DIR})
  --guard-mode <mode>   ${GUARD_MODES.join(' | ')} (default: ${DEFAULT_GUARD_MODE})
  --report-url <url>    Where the inline guard sends violation reports
  --check               Write nothing; exit 1 if the generated files are stale

Options (docs):
  --out <dir>           Output directory (default: ${DEFAULT_DOCS_DIR})
  --check               Write nothing; exit 1 if the documents are stale
  --require-reviewed    Exit 1 if any phrase text in use has no legal review on record
  --json                Print the documents report (unreviewed phrases, overrides, gaps) as JSON

Files next to the registry:
  ${LOCK_FILE}     Last released state. Written by "release"; commit it.
  ${REVIEW_FILE}   Optional. { "overrides": { "<change key>": "<classification>" },
                        "acknowledged": ["<change key>"] }
  ${DOCUMENTS_FILE}   Optional, for "docs". { "slots": { "<slot>": { "<locale>": "text" } | false },
                        "phrases": { "<phrase id>": { "<locale>": "text" } }, "labels": {…} }

Exit codes: 0 ok, 1 check failed or files stale, 2 usage or unreadable input.
`;

type OptionSpecs = NonNullable<ParseArgsConfig['options']>;

const COMMON_OPTIONS = {
  registry: { type: 'string' },
  help: { type: 'boolean', short: 'h' },
  version: { type: 'boolean', short: 'v' },
} satisfies OptionSpecs;

const REPORT_OPTIONS = { ...COMMON_OPTIONS, json: { type: 'boolean' } } satisfies OptionSpecs;

const COMMAND_OPTIONS = {
  check: REPORT_OPTIONS,
  diff: REPORT_OPTIONS,
  build: {
    ...COMMON_OPTIONS,
    out: { type: 'string' },
    'guard-mode': { type: 'string' },
    'report-url': { type: 'string' },
    check: { type: 'boolean' },
  },
  docs: { ...REPORT_OPTIONS, out: { type: 'string' }, check: { type: 'boolean' }, 'require-reviewed': { type: 'boolean' } },
  release: COMMON_OPTIONS,
  'script-tag': COMMON_OPTIONS,
} satisfies Record<string, OptionSpecs>;

/** How many positional arguments a command takes after its name. */
const POSITIONALS: Partial<Record<keyof typeof COMMAND_OPTIONS, { count: number; expected: string }>> = {
  'script-tag': { count: 1, expected: 'script-tag expects one artefact id' },
};

type Command = keyof typeof COMMAND_OPTIONS;

interface Flags {
  registry?: string;
  json?: boolean;
  out?: string;
  'guard-mode'?: string;
  'report-url'?: string;
  check?: boolean;
  'require-reviewed'?: boolean;
}

class UsageError extends Error {}

interface Context {
  cwd: string;
  out(lines: readonly string[]): void;
  err(line: string): void;
  paint: Painter;
  now: () => Date;
}

/**
 * Runs the CLI and returns its exit code. Never calls `process.exit`.
 *
 * Every command is synchronous and returns a number, except `audit`, which
 * drives a browser and returns a promise of one. `await run(...)` covers both.
 */
export function run(argv: readonly ['audit', ...string[]], options?: RunOptions): Promise<number>;
export function run(argv: readonly string[], options?: RunOptions): number | Promise<number>;
export function run(argv: readonly string[], options: RunOptions = {}): number | Promise<number> {
  const stdout = options.stdout ?? process.stdout;
  const stderr = options.stderr ?? process.stderr;
  const env = options.env ?? process.env;
  const noColor = env.NO_COLOR !== undefined && env.NO_COLOR !== '';
  const ctx: Context = {
    cwd: options.cwd ?? process.cwd(),
    out: (lines) => {
      if (lines.length > 0) stdout.write(`${lines.join('\n')}\n`);
    },
    err: (line) => {
      stderr.write(`consent-kit: ${line}\n`);
    },
    paint: stdout.isTTY === true && !noColor ? coloured : plain,
    now: options.now ?? (() => new Date()),
  };

  try {
    const first = argv[0];
    if (first === undefined) {
      stderr.write(HELP);
      return EXIT_USAGE;
    }
    if (first === '--help' || first === '-h' || first === 'help') {
      stdout.write(HELP);
      return EXIT_OK;
    }
    if (first === '--version' || first === '-v') {
      stdout.write(`${version()}\n`);
      return EXIT_OK;
    }
    if (first === 'audit') {
      return audit(argv.slice(1), options.loadAudit ?? loadAuditPackage, { cwd: ctx.cwd, stdout, stderr });
    }
    if (!Object.hasOwn(COMMAND_OPTIONS, first)) {
      throw new UsageError(first.startsWith('-') ? `expected a command before "${first}"` : `unknown command "${first}"`);
    }
    const command = first as Command;
    const { values: parsed, positionals } = parse(argv.slice(1), COMMAND_OPTIONS[command], POSITIONALS[command]);
    if (parsed.help) {
      stdout.write(HELP);
      return EXIT_OK;
    }
    if (parsed.version) {
      stdout.write(`${version()}\n`);
      return EXIT_OK;
    }
    switch (command) {
      case 'check':
        return check(ctx, parsed);
      case 'diff':
        return diff(ctx, parsed);
      case 'build':
        return build(ctx, parsed);
      case 'docs':
        return docs(ctx, parsed, load(ctx, parsed));
      case 'release':
        return release(ctx, parsed);
      case 'script-tag':
        return scriptTag(ctx, parsed, positionals[0] as string);
    }
  } catch (error) {
    if (error instanceof UsageError) {
      ctx.err(`${error.message}. Run "consent-kit --help" for usage.`);
      return EXIT_USAGE;
    }
    if (error instanceof InputError) {
      ctx.err(error.message);
      return EXIT_USAGE;
    }
    throw error;
  }
}

function parse(
  args: readonly string[],
  options: OptionSpecs,
  positional?: { count: number; expected: string },
): { values: Flags & { help?: boolean; version?: boolean }; positionals: string[] } {
  let parsed;
  try {
    parsed = parseArgs({ args: [...args], options, strict: true, allowPositionals: positional !== undefined });
  } catch (error) {
    throw new UsageError((error as Error).message.replace(/\.$/, ''));
  }
  const { values, positionals } = parsed as { values: Flags & { help?: boolean; version?: boolean }; positionals: string[] };
  if (positional && positionals.length !== positional.count && !values.help && !values.version) throw new UsageError(positional.expected);
  return { values, positionals };
}

function version(): string {
  const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string };
  return manifest.version;
}

// ---------------------------------------------------------------------------------------------
// Loading
// ---------------------------------------------------------------------------------------------

interface Loaded extends Analysis {
  lock: LockFile | null;
  /** Absolute paths. */
  lockFile: string;
  reviewFile: string;
}

/** Reads the registry, the lock and the review file, and analyses them. */
function load(ctx: Context, flags: Flags): Loaded {
  const registryPath = flags.registry ?? DEFAULT_REGISTRY_FILE;
  const yaml = readIfExists(resolve(ctx.cwd, registryPath));
  if (yaml === null) throw new InputError(`registry not found: ${registryPath}`);

  // Shown as the user wrote them; resolved against cwd for I/O.
  const lockPath = join(dirname(registryPath), LOCK_FILE);
  const reviewPath = join(dirname(registryPath), REVIEW_FILE);
  const lockFile = resolve(ctx.cwd, lockPath);
  const reviewFile = resolve(ctx.cwd, reviewPath);

  const lock = loadLock(lockFile);
  const analysis = analyse({
    registryPath,
    lockPath,
    parsed: parseRegistry(yaml),
    lock,
    review: loadReview(reviewFile),
  });
  return { ...analysis, lock, lockFile, reviewFile };
}

// ---------------------------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------------------------

function check(ctx: Context, flags: Flags): number {
  const { report } = load(ctx, flags);
  ctx.out(flags.json ? [JSON.stringify(report, null, 2)] : renderCheck(report, ctx.paint));
  return report.ok ? EXIT_OK : EXIT_FAILED;
}

function diff(ctx: Context, flags: Flags): number {
  const { report, registry } = load(ctx, flags);
  if (flags.json) {
    ctx.out([JSON.stringify(report, null, 2)]);
  } else if (registry === undefined) {
    ctx.out(renderValidationErrors(report, ctx.paint));
  } else {
    ctx.out(renderDiff(report, ctx.paint));
  }
  // An invalid registry has no diff to print; that is the one case that is not a success.
  return registry === undefined ? EXIT_FAILED : EXIT_OK;
}

function build(ctx: Context, flags: Flags): number {
  const guardMode = flags['guard-mode'] ?? DEFAULT_GUARD_MODE;
  if (!(GUARD_MODES as readonly string[]).includes(guardMode)) {
    throw new UsageError(`--guard-mode must be one of ${GUARD_MODES.join(', ')}; got "${guardMode}"`);
  }
  const outDir = flags.out ?? DEFAULT_OUT_DIR;

  const { report, registry, lock } = load(ctx, flags);
  if (!report.ok || registry === undefined || report.revision.pending === null) {
    ctx.out(renderCheck(report, ctx.paint));
    ctx.err('build refused: the check failed');
    return EXIT_FAILED;
  }

  // The request form and emails use the project's phrase overrides, like the documents.
  const documentsPath = join(dirname(flags.registry ?? DEFAULT_REGISTRY_FILE), DOCUMENTS_FILE);
  const documentsText = registry.subjectRequests === undefined ? null : readIfExists(resolve(ctx.cwd, documentsPath));
  const outputs = buildOutputs(registry, {
    revision: report.revision.pending,
    guardMode: guardMode as GuardMode,
    reportUrl: flags['report-url'],
    history: lock?.history,
    phraseOverrides: documentsText === null ? undefined : parseDocumentsFile(documentsText, documentsPath).phraseOverrides,
  });
  const target = (name: string) => resolve(ctx.cwd, outDir, name);
  const plan = planWrites(outputs, (name) => readIfExists(target(name)));
  const stale = plan.filter((file) => file.status !== 'unchanged');
  const warnings = report.warnings.map((finding) => `${ctx.paint.yellow('warning')}  ${finding.code}  ${finding.message}`);

  if (flags.check) {
    ctx.out(warnings);
    if (stale.length === 0) {
      ctx.out([`${plural(plan.length, 'generated file')} in ${outDir} ${plan.length === 1 ? 'is' : 'are'} up to date (revision ${report.revision.pending}).`]);
      return EXIT_OK;
    }
    ctx.out(stale.map((file) => `${file.status === 'created' ? 'missing' : 'stale'}  ${join(outDir, file.name)}`));
    ctx.err(`${plural(stale.length, 'generated file')} out of date; run "consent-kit build"`);
    return EXIT_FAILED;
  }

  for (const file of stale) writeFile(target(file.name), outputs[file.name] as string);
  const width = Math.max(...plan.map((file) => file.status.length));
  ctx.out([
    ...warnings,
    ...plan.map((file) => `${file.status.padEnd(width)}  ${join(outDir, file.name)}`),
    '',
    `Built revision ${report.revision.pending} with guard mode "${guardMode}": ${stale.length} written, ${plan.length - stale.length} unchanged.`,
    revisionSentence(report),
  ]);
  return EXIT_OK;
}

function scriptTag(ctx: Context, flags: Flags, artefactId: string): number {
  const { report, registry } = load(ctx, flags);
  if (registry === undefined) {
    ctx.out(renderValidationErrors(report, ctx.paint));
    return EXIT_FAILED;
  }
  let tag: string;
  try {
    tag = consentScriptTag(registry, artefactId);
  } catch (error) {
    // Unknown id, not a script, or bound to several consent purposes: the argument cannot be served.
    throw new UsageError((error as Error).message.replace(/^consent-kit: /, '').replace(/\.$/, ''));
  }
  ctx.out([tag]);
  return EXIT_OK;
}

/**
 * `consent-kit audit …`: everything after the command name goes to `@consent-kit/audit`'s
 * own CLI, which is loaded only now. Its exit codes are this CLI's.
 */
async function audit(
  argv: readonly string[],
  loadAudit: () => Promise<AuditModule>,
  io: { cwd: string; stdout: Output; stderr: Output },
): Promise<number> {
  let module: AuditModule;
  try {
    module = await loadAudit();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ERR_MODULE_NOT_FOUND') throw error;
    io.stderr.write(`consent-kit: ${AUDIT_INSTALL_HINT}`);
    return EXIT_USAGE;
  }
  return module.run(argv, { ...io, programName: 'consent-kit audit', defaultRegistry: DEFAULT_REGISTRY_FILE });
}

function release(ctx: Context, flags: Flags): number {
  const loaded = load(ctx, flags);
  const { report, policy } = loaded;
  if (!report.ok || policy === undefined || report.policyHash === null || report.revision.pending === null) {
    ctx.out(renderCheck(report, ctx.paint));
    ctx.err('release refused: the check failed');
    return EXIT_FAILED;
  }
  if (!report.unreleasedChanges) {
    ctx.out([`Nothing to release: the registry is identical to revision ${report.lock.revision} (released ${report.lock.releasedAt}).`]);
    return EXIT_OK;
  }

  const lock = makeLock(policy, report.policyHash, report.revision.pending, ctx.now(), loaded.lock);
  writeFile(loaded.lockFile, formatJsonFile(lock));

  // Every override and acknowledgement referred to a change that is now released.
  const reviewText = readIfExists(loaded.reviewFile);
  const cleared = reviewText === null ? null : consumedReview(reviewText, loaded.reviewFile);
  if (cleared !== null) writeFile(loaded.reviewFile, cleared);

  ctx.out(renderChangelogEntry(report, lock.releasedAt, ctx.paint));
  ctx.out(['', `Wrote ${report.lock.path}.${cleared !== null ? ` Cleared the overrides and acknowledgements in ${REVIEW_FILE}.` : ''}`]);
  return EXIT_OK;
}
