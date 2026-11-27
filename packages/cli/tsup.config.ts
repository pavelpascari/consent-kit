import { readFile } from 'node:fs/promises';
import { defineConfig } from 'tsup';
import { packageBuild } from '../../tsup.base.ts';

const NODE_SHEBANG = '#!/usr/bin/env node';

export default defineConfig([
  // The importable API. Dependencies stay external, like every other package.
  // `clean` is off in both configs because they build into the same folder at
  // the same time; the `build` script empties `dist` first.
  packageBuild(['src/index.ts'], { platform: 'node', target: 'node20', clean: false }),

  // The executable: one self-contained file with every dependency bundled in, so
  // `node dist/bin.js` needs nothing resolved from `node_modules`. That also
  // pins the inline guard text (and so its CSP hash) to this CLI version.
  packageBuild(['src/bin.ts'], {
    platform: 'node',
    target: 'node20',
    clean: false,
    dts: false,
    sourcemap: false,
    splitting: false,
    noExternal: [/.*/],
    // ajv is CommonJS; its `require` calls are resolved at bundle time, but esbuild
    // still needs a `require` in scope for the wrapper it emits in ESM output.
    banner: { js: "import { createRequire as __ckCreateRequire } from 'node:module';\nconst require = __ckCreateRequire(import.meta.url);" },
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
