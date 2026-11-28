import { dirname, join, resolve } from 'node:path';
import { generateDocuments, type DocumentOptions, type DocumentsReport } from '@consent-kit/documents';
import type { Registry, RegistryDiff } from '@consent-kit/schema';
import { planWrites } from './build.ts';
import { DEFAULT_REGISTRY_FILE, InputError, readIfExists, writeFile } from './files.ts';
import { plural, renderCheck, type Painter } from './render.ts';
import type { CheckReport } from './report.ts';

export const DEFAULT_DOCS_DIR = 'privacy-docs';
/** Optional, next to the registry: the free-form intro and outro, phrase overrides and links for the documents. */
export const DOCUMENTS_FILE = 'privacy.documents.json';

export interface DocsFlags {
  registry?: string;
  out?: string;
  check?: boolean;
  json?: boolean;
  'require-reviewed'?: boolean;
}

export interface DocsContext {
  cwd: string;
  out(lines: readonly string[]): void;
  err(line: string): void;
  paint: Painter;
}

/** What the CLI's loader produced: the check report, and the registry and diff when it validates. */
export interface DocsInput {
  report: CheckReport;
  registry?: Registry;
  diff?: RegistryDiff | null;
}

export type DocumentsFile = Pick<DocumentOptions, 'slots' | 'phraseOverrides' | 'cookieTableLinks' | 'subjectRequestFormLinks' | 'generatedAt'>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * `{ "slots": {…}, "phrases": {…}, "cookieTableLinks": {…}, "subjectRequestFormLinks": {…}, "generatedAt": "…" }`,
 * every key optional.
 * Checks the envelope; `generateDocuments` reports unknown slots and unusable overrides. `labels`,
 * which earlier versions read here, is refused: names of data categories and retention events
 * are registry fields now.
 */
export function parseDocumentsFile(text: string, path: string): DocumentsFile {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    throw new InputError(`${path} is not valid JSON: ${(error as Error).message}`);
  }
  if (!isRecord(value)) throw new InputError(`${path} must contain a JSON object`);
  const known = ['slots', 'phrases', 'cookieTableLinks', 'subjectRequestFormLinks', 'generatedAt'];
  if ('labels' in value) {
    throw new InputError(
      `${path}: "labels" is no longer read. Move "labels.dataCategories" to the registry's top-level "dataCategories" (id: { title: { <locale>: <name> } }) and "labels.retentionEvents" to "retentionEvents" (id: { <locale>: <text> }), then remove "labels" from this file.`,
    );
  }
  for (const key of Object.keys(value)) {
    if (!known.includes(key)) throw new InputError(`${path}: unknown key "${key}" (expected: ${known.join(', ')})`);
  }
  const { slots = {}, phrases = {}, cookieTableLinks = {}, subjectRequestFormLinks = {}, generatedAt } = value;
  if (!isRecord(slots) || !Object.values(slots).every((slot) => slot === false || (isRecord(slot) && Object.values(slot).every((text) => typeof text === 'string')))) {
    throw new InputError(`${path}: "slots" must map a slot id to { "<locale>": "text" } or false`);
  }
  if (!isRecord(phrases) || !Object.values(phrases).every(isRecord)) {
    throw new InputError(`${path}: "phrases" must map a phrase id to { "<locale>": "text" }`);
  }
  if (!isRecord(cookieTableLinks) || !Object.values(cookieTableLinks).every((link) => typeof link === 'string')) {
    throw new InputError(`${path}: "cookieTableLinks" must map a locale to a URL`);
  }
  if (!isRecord(subjectRequestFormLinks) || !Object.values(subjectRequestFormLinks).every((link) => typeof link === 'string')) {
    throw new InputError(`${path}: "subjectRequestFormLinks" must map a locale to a URL`);
  }
  if (generatedAt !== undefined && typeof generatedAt !== 'string') throw new InputError(`${path}: "generatedAt" must be a string`);
  return {
    slots: slots as DocumentsFile['slots'],
    phraseOverrides: phrases as DocumentsFile['phraseOverrides'],
    cookieTableLinks: cookieTableLinks as DocumentsFile['cookieTableLinks'],
    subjectRequestFormLinks: subjectRequestFormLinks as DocumentsFile['subjectRequestFormLinks'],
    generatedAt,
  };
}

/** The documents report as terminal lines. */
export function renderDocumentsReport(report: DocumentsReport, paint: Painter): string[] {
  const lines: string[] = [];
  const label = (text: string, colour: (text: string) => string) => colour(text.padEnd(10));
  for (const error of report.errors) lines.push(`${label('error', paint.red)}  ${error.code}  ${error.message}`);
  for (const locale of report.skippedLocales) lines.push(`${label('skipped', paint.yellow)}  locale "${locale}": the phrase library has no texts for it`);

  if (report.unreviewedPhrases.length > 0) {
    const perLocale = new Map<string, number>();
    for (const phrase of report.unreviewedPhrases) perLocale.set(phrase.locale, (perLocale.get(phrase.locale) ?? 0) + 1);
    const breakdown = [...perLocale].map(([locale, count]) => `${count} ${locale}`).join(', ');
    lines.push(
      `${label('unreviewed', paint.yellow)}  ${plural(report.unreviewedPhrases.length, 'phrase text')} in use ${report.unreviewedPhrases.length === 1 ? 'has' : 'have'} not been legally reviewed (${breakdown}). The documents are stamped as unreviewed drafts. List them with --json.`,
    );
  } else {
    lines.push(`${label('reviewed', paint.green)}  every phrase in use has a legal review on record`);
  }

  for (const override of report.overrides) {
    lines.push(
      `${label('override', paint.yellow)}  ${override.id} (${override.locale}, ${override.status === 'reviewed' ? 'reviewed by the project' : 'unreviewed'}): ${JSON.stringify(override.text)} replaces ${JSON.stringify(override.libraryText)}`,
    );
  }
  for (const gap of report.gaps) {
    lines.push(`${gap.severity === 'required' ? label('required', paint.red) : label('advisory', paint.dim)}  ${gap.subject}  ${gap.message} (${gap.locales.join(', ')})`);
  }
  const required = report.gaps.filter((gap) => gap.severity === 'required').length;
  lines.push(
    '',
    `${plural(report.unreviewedPhrases.length, 'unreviewed phrase text')}, ${plural(report.overrides.length, 'override')}, ${plural(required, 'required gap')}, ${plural(report.gaps.length - required, 'advisory gap')}. Generated text is not legal advice.`,
  );
  return lines;
}

/**
 * `consent-kit docs`: writes the privacy policy, cookie table, record of processing activities,
 * processor list and field notices, the imprint when the registry declares `imprint`, plus the
 * changelog entry when there are unreleased changes.
 */
export function docs(ctx: DocsContext, flags: DocsFlags, loaded: DocsInput): number {
  const { report, registry } = loaded;
  if (!report.ok || registry === undefined || report.policyHash === null || report.revision.pending === null) {
    ctx.out(renderCheck(report, ctx.paint));
    ctx.err('docs refused: the check failed');
    return 1;
  }
  const outDir = flags.out ?? DEFAULT_DOCS_DIR;
  const documentsPath = join(dirname(flags.registry ?? DEFAULT_REGISTRY_FILE), DOCUMENTS_FILE);
  const documentsText = readIfExists(resolve(ctx.cwd, documentsPath));
  const inputs = documentsText === null ? {} : parseDocumentsFile(documentsText, documentsPath);

  const diff = loaded.diff ?? null;
  const generated = generateDocuments(registry, {
    ...inputs,
    policyHash: report.policyHash,
    revision: report.revision.pending,
    requireReviewed: flags['require-reviewed'] === true,
    changelog: diff !== null && diff.changes.length > 0 ? { diff, previousPolicyHash: report.lock.policyHash ?? undefined } : undefined,
  });
  const summary = flags.json ? [JSON.stringify(generated.report, null, 2)] : renderDocumentsReport(generated.report, ctx.paint);

  if (!generated.report.ok) {
    ctx.out(summary);
    const unreviewed = generated.report.errors.every((error) => error.code === 'unreviewed_phrases');
    ctx.err(unreviewed ? 'docs refused: --require-reviewed is set and unreviewed phrase texts are in use' : `docs refused: ${generated.report.errors[0]?.message}`);
    return 1;
  }

  const target = (name: string) => resolve(ctx.cwd, outDir, name);
  const plan = planWrites(generated.files, (name) => readIfExists(target(name)));
  const stale = plan.filter((file) => file.status !== 'unchanged');

  if (flags.check) {
    if (stale.length === 0) {
      ctx.out(flags.json ? summary : [...summary, `${plural(plan.length, 'document')} in ${outDir} ${plan.length === 1 ? 'is' : 'are'} up to date (revision ${report.revision.pending}).`]);
      return 0;
    }
    ctx.out(flags.json ? summary : [...stale.map((file) => `${file.status === 'created' ? 'missing' : 'stale'}  ${join(outDir, file.name)}`), '', ...summary]);
    ctx.err(`${plural(stale.length, 'document')} out of date; run "consent-kit docs"`);
    return 1;
  }

  for (const file of stale) writeFile(target(file.name), generated.files[file.name] as string);
  if (flags.json) {
    ctx.out(summary);
    return 0;
  }
  const width = Math.max(...plan.map((file) => file.status.length));
  ctx.out([
    ...plan.map((file) => `${file.status.padEnd(width)}  ${join(outDir, file.name)}`),
    '',
    ...summary,
    `Wrote the documents of revision ${report.revision.pending} (policy ${report.policyHash.slice(0, 12)}): ${stale.length} written, ${plan.length - stale.length} unchanged.`,
  ]);
  return 0;
}
