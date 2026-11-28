// `npm run audit`: builds the demo for local development, starts it with `wrangler dev`
// (demo on http://localhost:8788, vendor on http://127.0.0.1:8788), runs `consent-kit audit`
// against it with the registry that was compiled, and stops the server again.
//
//   npm run audit                      every check
//   npm run audit -- --check gpc-honoured   extra arguments go to consent-kit audit
//
// With AUDIT_URL set (e.g. a `npm run dev` already running), it skips the build and the
// server and audits that URL.
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const url = process.env.AUDIT_URL ?? 'http://localhost:8788';
const extra = process.argv.slice(2);

function run(command, args) {
  const result = spawnSync(command, args, { cwd: root, stdio: 'inherit' });
  if (result.status !== 0) process.exit(result.status ?? 1);
}

async function waitFor(target, server) {
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    if (server.exitCode !== null) throw new Error(`wrangler dev exited with code ${server.exitCode}`);
    try {
      const response = await fetch(target);
      if (response.ok) return;
    } catch {
      // not up yet
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`${target} did not answer within 60 s`);
}

let server;
if (process.env.AUDIT_URL === undefined) {
  run('node', ['scripts/build.mjs', '--target', 'dev']);
  server = spawn('npx', ['wrangler', 'dev', '--env', 'dev', '--port', '8788'], {
    cwd: root,
    stdio: ['ignore', 'ignore', 'inherit'],
    detached: true,
  });
  const stop = () => {
    try {
      process.kill(-server.pid, 'SIGTERM');
    } catch {
      // already gone
    }
  };
  process.on('exit', stop);
  process.on('SIGINT', () => process.exit(130));
  await waitFor(`${url}/`, server);
  // The vendor must answer on its own hostname too.
  await waitFor('http://127.0.0.1:8788/stats.js', server);
}

const audit = spawnSync(
  'npx',
  ['consent-kit', 'audit', url, '--registry', 'src/consent.gen/privacy.registry.yaml', '--exercise', 'audit-exercise.mjs', ...extra],
  { cwd: root, stdio: 'inherit' },
);
process.exit(audit.status ?? 1);
