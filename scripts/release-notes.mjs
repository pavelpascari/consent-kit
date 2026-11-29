#!/usr/bin/env node
// Release notes for one version, from the CHANGELOG.md files changesets writes in every package.
//
//   node scripts/release-notes.mjs <version>    prints Markdown on stdout
//
// The packages are versioned together, so one change usually appears in several CHANGELOGs. Each change is listed
// once, under its bump (major, minor, patch), with the packages it names. The "Updated dependencies" entries are
// left out: in a fixed group every package moves to the new version anyway. Used for the release pull request
// (release-prepare.yml) and the GitHub release (release.yml).
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const KINDS = ['Major Changes', 'Minor Changes', 'Patch Changes'];

/**
 * The entries of `version`'s section in one CHANGELOG: `{ kind, text }`, with the commit-hash prefix
 * ("abc1234: ") taken off and continuation lines kept as written.
 * @param {string} changelog
 * @param {string} version
 */
export function parseSection(changelog, version) {
  const lines = changelog.split('\n');
  const start = lines.findIndex((line) => line.trim() === `## ${version}`);
  if (start === -1) return null;
  /** @type {{ kind: string, text: string }[]} */
  const entries = [];
  let kind = '';
  /** @type {string[] | null} */
  let current = null;
  const flush = () => {
    if (current) entries.push({ kind, text: current.join('\n').trimEnd() });
    current = null;
  };
  for (const line of lines.slice(start + 1)) {
    if (/^## /.test(line)) break;
    // A dependency bump: `- @consent-kit/schema@0.2.1`, at the top level or indented under an entry (changesets
    // writes them without the "Updated dependencies" line when the fixed group, not a changeset, moved them).
    if (/^ *- @consent-kit\/[\w.-]+@\S+$/.test(line)) {
      if (!line.startsWith(' ')) flush();
      continue;
    }
    const heading = /^### (.+)$/.exec(line);
    if (heading) {
      flush();
      kind = heading[1].trim();
      continue;
    }
    if (line.startsWith('- ')) {
      flush();
      if (/^- Updated dependencies/.test(line)) continue; // and its indented lines, skipped below
      current = [line.replace(/^- (?:[0-9a-f]{7,40}: )?/, '')];
      continue;
    }
    if (current && (line.startsWith('  ') || line === '')) current.push(line.replace(/^ {2}/, ''));
    else if (!line.startsWith('  ') && line !== '') flush();
  }
  flush();
  return entries;
}

/**
 * @param {string} version
 * @param {{ name: string, changelog: string }[]} packages
 */
export function releaseNotes(version, packages) {
  /** @type {Map<string, { kind: string, text: string, packages: string[] }>} */
  const changes = new Map();
  for (const { name, changelog } of packages) {
    for (const { kind, text } of parseSection(changelog, version) ?? []) {
      const key = `${kind}\n${text}`;
      const change = changes.get(key) ?? { kind, text, packages: [] };
      change.packages.push(name.replace(/^@consent-kit\//, ''));
      changes.set(key, change);
    }
  }
  const out = [
    `All ten \`@consent-kit\` packages are published to npm at ${version}. They are versioned together.`,
    '',
    '```sh',
    `npm install --save-dev @consent-kit/cli@${version}`,
    '```',
  ];
  const kinds = [...KINDS, ...new Set([...changes.values()].map((c) => c.kind).filter((k) => !KINDS.includes(k)))];
  for (const kind of kinds) {
    const list = [...changes.values()].filter((c) => c.kind === kind);
    if (list.length === 0) continue;
    out.push('', `## ${kind}`, '');
    for (const { text, packages: names } of list) {
      const [first, ...rest] = text.split('\n');
      const body = [first, ...rest.map((line) => (line === '' ? '' : `  ${line}`))].join('\n');
      out.push(`- ${body}`, '', `  Packages: ${names.map((n) => `\`${n}\``).join(', ')}.`, '');
    }
    out.pop();
  }
  if (changes.size === 0) out.push('', 'No changes recorded beyond the version.');
  return `${out.join('\n')}\n`;
}

/** Every package's CHANGELOG.md under packages/. */
export function readPackages(root) {
  const dir = new URL('packages/', root);
  return readdirSync(dir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && existsSync(new URL(`${d.name}/CHANGELOG.md`, dir)))
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((d) => ({
      name: JSON.parse(readFileSync(new URL(`${d.name}/package.json`, dir), 'utf8')).name,
      changelog: readFileSync(new URL(`${d.name}/CHANGELOG.md`, dir), 'utf8'),
    }));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const version = process.argv[2];
  if (!version) {
    console.error('usage: node scripts/release-notes.mjs <version>');
    process.exit(2);
  }
  const packages = readPackages(new URL('../', import.meta.url));
  if (!packages.some(({ changelog }) => parseSection(changelog, version))) {
    console.error(`no CHANGELOG.md under packages/ has a "## ${version}" section`);
    process.exit(1);
  }
  process.stdout.write(releaseNotes(version, packages));
}
