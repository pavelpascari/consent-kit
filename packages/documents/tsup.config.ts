import { defineConfig } from 'tsup';
import { packageBuild } from '../../tsup.base.ts';

// Phrase and input hashes use `node:crypto`, so this package targets Node.
export default defineConfig(packageBuild(['src/index.ts'], { platform: 'node', target: 'node20' }));
