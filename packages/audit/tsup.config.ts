import { readFile } from 'node:fs/promises';
import { defineConfig } from 'tsup';
import { packageBuild } from '../../tsup.base.ts';

const NODE_SHEBANG = '#!/usr/bin/env node';

export default defineConfig([
  // The importable API (`runAudit`, `run`, the report types). `clean` is off in both
  // configs because they build into the same folder; the `build` script empties `dist` first.
  packageBuild(['src/index.ts'], { platform: 'node', target: 'node20', clean: false }),

  // The executable. Unlike the main CLI's bin it is NOT self-contained: Playwright
  // cannot be bundled (it ships browsers and native code), so dependencies stay
  // external and are resolved from `node_modules` like any library's.
  packageBuild(['src/bin.ts'], {
    platform: 'node',
    target: 'node20',
    clean: false,
    dts: false,
    sourcemap: false,
    splitting: false,
    esbuildPlugins: [
      {
        // `src/bin.ts` starts with a shebang that asks Node to strip types, so it runs from
        // source during development. The compiled bin is JavaScript and needs only `node`.
        name: 'node-shebang',
        setup(build) {
          build.onLoad({ filter: /[\\/]src[\\/]bin\.ts$/ }, async (args) => {
            const source = await readFile(args.path, 'utf8');
            if (!source.startsWith('#!')) throw new Error(`${args.path} must start with a shebang`);
            return { contents: source.replace(/^#!.*/, NODE_SHEBANG), loader: 'ts' };
          });
        },
      },
    ],
  }),
]);
