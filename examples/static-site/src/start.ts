/** `pnpm start`: build the example, then serve the site and the fake vendors on their fixed ports. */
import { buildSite, type GuardMode } from './build.ts';
import { startSiteServer, startVendorServer } from './server.ts';

const guardMode = (process.env.GUARD_MODE as GuardMode | undefined) ?? 'record';
const built = await buildSite({ guardMode });
const vendor = await startVendorServer();
const site = await startSiteServer({ root: built.outDir, genDir: built.genDir });

process.stdout.write(
  [
    `Site:    ${site.origin}  (guard mode "${guardMode}")`,
    `Vendors: ${vendor.origin}  (fake analytics and video embed)`,
    '',
    'Audit it from the repo root with:',
    `  node --experimental-strip-types packages/cli/src/bin.ts audit ${site.origin} --registry examples/static-site/privacy.registry.yaml --page / --page /video.html --page /about.html --exercise examples/static-site/audit-exercise.mjs`,
    '',
    `Data subject requests (${site.origin}/privacy-request.html) are kept in memory; their emails are printed here.`,
    '',
  ].join('\n'),
);

const stop = async () => {
  await Promise.all([site.close(), vendor.close()]);
  process.exit(0);
};
process.on('SIGINT', () => void stop());
process.on('SIGTERM', () => void stop());
