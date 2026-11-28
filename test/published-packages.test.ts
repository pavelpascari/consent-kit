import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/** What every package under packages/ needs before `pnpm -r publish` puts it on npm. */
const root = new URL('../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), 'utf8');
const dirs = readdirSync(new URL('packages/', root), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
const manifests = dirs.map((dir) => ({ dir, pkg: JSON.parse(read(`packages/${dir}/package.json`)) }));

describe('published packages', () => {
  it('are all in the @consent-kit scope at one version, released together', () => {
    expect(new Set(manifests.map(({ pkg }) => pkg.version)).size).toBe(1);
    for (const { pkg } of manifests) expect(pkg.name).toMatch(/^@consent-kit\//);
  });

  for (const { dir, pkg } of manifests) {
    describe(pkg.name, () => {
      it('ships the README and the repository LICENSE', () => {
        expect(read(`packages/${dir}/README.md`)).toMatch(new RegExp(`^# ${pkg.name}\n`));
        expect(read(`packages/${dir}/LICENSE`)).toBe(read('LICENSE'));
        expect(pkg.files).toEqual(expect.arrayContaining(['dist', 'README.md', 'LICENSE']));
      });

      it('has the metadata npm shows and the public access a scoped package needs', () => {
        expect(pkg).toMatchObject({
          license: 'MIT',
          homepage: 'https://consent-kit.com',
          bugs: { url: 'https://github.com/pavelpascari/consent-kit/issues' },
          repository: { type: 'git', url: 'git+https://github.com/pavelpascari/consent-kit.git', directory: `packages/${dir}` },
          engines: { node: expect.any(String) },
          publishConfig: { access: 'public', exports: expect.any(Object) },
        });
        expect(pkg.description).toEqual(expect.any(String));
        expect(pkg.keywords.length).toBeGreaterThan(0);
        expect(pkg.private).toBeUndefined();
      });
    });
  }
});
