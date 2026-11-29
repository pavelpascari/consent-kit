import { describe, expect, it } from 'vitest';
import { parseSection, readPackages, releaseNotes } from '../scripts/release-notes.mjs';

const cli = `# @consent-kit/cli

## 0.3.0

### Minor Changes

- abc1234: Add a thing.

  With a second paragraph.

### Patch Changes

- Updated dependencies [abc1234]
- Updated dependencies [def5678]
  - @consent-kit/schema@0.3.0
- def5678: Fix the other thing.

## 0.2.0

### Minor Changes

- 1111111: Older.
`;

const schema = `# @consent-kit/schema

## 0.3.0

### Minor Changes

- abc1234: Add a thing.

  With a second paragraph.
`;

// What changesets writes when the fixed group, not a changeset, moved the dependencies.
const audit = `# @consent-kit/audit

## 0.3.0

### Patch Changes

- @consent-kit/compiler@0.3.0
- @consent-kit/schema@0.3.0
`;

const documents = `# @consent-kit/documents

## 0.3.0

### Patch Changes

- 0d45211: Fix the other thing.
  - @consent-kit/schema@0.3.0
`;

const server = `# @consent-kit/server

## 0.3.0
`;

describe('release notes', () => {
  it('reads one version section, without hashes or dependency updates', () => {
    expect(parseSection(cli, '0.3.0')).toEqual([
      { kind: 'Minor Changes', text: 'Add a thing.\n\nWith a second paragraph.' },
      { kind: 'Patch Changes', text: 'Fix the other thing.' },
    ]);
    expect(parseSection(cli, '0.2.0')).toEqual([{ kind: 'Minor Changes', text: 'Older.' }]);
    expect(parseSection(cli, '9.9.9')).toBeNull();
    expect(parseSection(server, '0.3.0')).toEqual([]);
    expect(parseSection(audit, '0.3.0')).toEqual([]);
    expect(parseSection(documents, '0.3.0')).toEqual([{ kind: 'Patch Changes', text: 'Fix the other thing.' }]);
  });

  it('lists each change once, with the packages that name it', () => {
    const notes = releaseNotes('0.3.0', [
      { name: '@consent-kit/audit', changelog: audit },
      { name: '@consent-kit/cli', changelog: cli },
      { name: '@consent-kit/documents', changelog: documents },
      { name: '@consent-kit/schema', changelog: schema },
      { name: '@consent-kit/server', changelog: server },
    ]);
    expect(notes).toBe(`All ten \`@consent-kit\` packages are published to npm at 0.3.0. They are versioned together.

\`\`\`sh
npm install --save-dev @consent-kit/cli@0.3.0
\`\`\`

## Minor Changes

- Add a thing.

  With a second paragraph.

  Packages: \`cli\`, \`schema\`.

## Patch Changes

- Fix the other thing.

  Packages: \`cli\`, \`documents\`.
`);
  });

  it('covers the released 0.2.0 from the real CHANGELOGs', () => {
    const notes = releaseNotes('0.2.0', readPackages(new URL('../', import.meta.url)));
    expect(notes).toContain('Add an imprint');
    expect(notes.match(/Add an imprint/g)).toHaveLength(1);
    expect(notes).not.toContain('Updated dependencies');
  });
});
