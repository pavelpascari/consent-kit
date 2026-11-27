import { defineConfig } from 'tsup';
import { packageBuild } from '../../tsup.base.ts';

// `policy.ts` hashes with `node:crypto`, so this package targets Node.
export default defineConfig(packageBuild(['src/index.ts'], { platform: 'node', target: 'node20' }));
