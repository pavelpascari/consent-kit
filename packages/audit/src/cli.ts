import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
// The preset-aware parser: `presets` entries are expanded with the built-in catalogue.
import { parseRegistry } from '@consent-kit/presets';
import { runAudit } from './audit.ts';
import { renderReport } from './render.ts';
import { CHECK_IDS, type AuditOptions, type AuditReport, type CheckId } from './types.ts';

export const EXIT_OK = 0;
/** At least one check failed. */
export const EXIT_FAILED = 1;
/** Bad command line, or a registry that cannot be read or is invalid. */
export const EXIT_USAGE = 2;

const DEFAULT_PROGRAM = 'consent-kit-audit';

/** The help text. `defaultRegistry` makes `--registry` optional. */
export function helpText(program: string = DEFAULT_PROGRAM, defaultRegistry?: string): string {
  const usage = defaultRegistry === undefined ? `${program} <url> --registry <path> [options]` : `${program} <url> [options]`;
  const registry = defaultRegistry === undefined ? '(required)' : `(default: ${defaultRegistry})`;
  return `${program}: check a running site against its privacy registry

Usage: ${usage}

Options:
  --registry <path>   privacy.registry.yaml of the site ${registry}
  --page <path>       Page to audit; repeat for several (default: /)
  --strict            Declared-but-never-observed artefacts fail instead of warn
  --json              Print the report as JSON
  --check <id>        Run only this check; repeat for several
                      (${CHECK_IDS.join(', ')})
  --exercise <file>   ES module whose default export, (page, context) => Promise,
                      runs after every page load (click a theme toggle, fill a form)
  --headed            Show the browser
  -h, --help          Show this help

Exit codes: 0 all checks passed, 1 a check failed, 2 usage or unreadable registry.
`;
}

export const HELP = helpText();

export interface CliIo {
  cwd?: string;
  stdout?: { write(text: string): unknown };
  stderr?: { write(text: string): unknown };
  /** Injected in tests. Default: the real `runAudit`. */
  audit?: (options: AuditOptions) => Promise<AuditReport>;
  /** How the command names itself in help and errors, e.g. "consent-kit audit". Default "consent-kit-audit". */
  programName?: string;
  /** Registry path used when `--registry` is not given. Without it, `--registry` is required. */
  defaultRegistry?: string;
}

/** Runs the CLI and returns its exit code. Never calls `process.exit`. */
export async function run(argv: readonly string[], io: CliIo = {}): Promise<number> {
  const stdout = io.stdout ?? process.stdout;
  const stderr = io.stderr ?? process.stderr;
  const cwd = io.cwd ?? process.cwd();
  const program = io.programName ?? DEFAULT_PROGRAM;
  const usage = (message: string) => {
    stderr.write(`${program}: ${message}. Run "${program} --help" for usage.\n`);
    return EXIT_USAGE;
  };

  let parsed;
  try {
    parsed = parseArgs({
      args: [...argv],
      allowPositionals: true,
      options: {
        registry: { type: 'string' },
        page: { type: 'string', multiple: true },
        check: { type: 'string', multiple: true },
        exercise: { type: 'string' },
        strict: { type: 'boolean' },
        json: { type: 'boolean' },
        headed: { type: 'boolean' },
        help: { type: 'boolean', short: 'h' },
      },
    });
  } catch (error) {
    return usage((error as Error).message.replace(/\.$/, ''));
  }
  const { values, positionals } = parsed;
  if (values.help) {
    stdout.write(helpText(program, io.defaultRegistry));
    return EXIT_OK;
  }
  const [url, ...extra] = positionals;
  if (url === undefined) return usage('expected the URL of the site to audit');
  if (extra.length > 0) return usage(`unexpected argument "${extra[0]}"`);
  if (!/^https?:\/\//i.test(url)) return usage(`"${url}" is not an http(s) URL`);
  const registryPath = values.registry ?? io.defaultRegistry;
  if (registryPath === undefined) return usage('--registry <path> is required');
  const unknown = (values.check ?? []).find((id) => !(CHECK_IDS as readonly string[]).includes(id));
  if (unknown !== undefined) return usage(`unknown check "${unknown}"; expected one of ${CHECK_IDS.join(', ')}`);

  let yaml: string;
  try {
    yaml = readFileSync(resolve(cwd, registryPath), 'utf8');
  } catch (error) {
    stderr.write(`${program}: cannot read ${registryPath}: ${(error as Error).message}\n`);
    return EXIT_USAGE;
  }
  const registry = parseRegistry(yaml);
  if (!registry.ok) {
    for (const error of registry.errors) stderr.write(`${registryPath}${error.line !== undefined ? `:${error.line}` : ''}  ${error.rule}  ${error.message}\n`);
    stderr.write(`${program}: ${registryPath} is not a valid registry; run "consent-kit check"\n`);
    return EXIT_USAGE;
  }

  let exercise: AuditOptions['exercise'];
  if (values.exercise !== undefined) {
    const module = (await import(pathToFileURL(resolve(cwd, values.exercise)).href)) as { default?: unknown };
    if (typeof module.default !== 'function') return usage(`${values.exercise} has no default-exported function`);
    exercise = module.default as AuditOptions['exercise'];
  }

  const report = await (io.audit ?? runAudit)({
    url,
    registry: registry.registry,
    presets: registry.presets,
    pages: values.page,
    strict: values.strict === true,
    checks: values.check as CheckId[] | undefined,
    headless: values.headed !== true,
    exercise,
  });
  stdout.write(values.json ? `${JSON.stringify(report, null, 2)}\n` : `${renderReport(report).join('\n')}\n`);
  return report.ok ? EXIT_OK : EXIT_FAILED;
}
