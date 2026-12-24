// Builds both versions, serves the production build on its own port and runs every browser
// check. Usage: npm run check:browser. BROWSER=firefox or webkit runs them in another engine.
import { spawn, spawnSync } from 'node:child_process';

const PORT = 4197;
const BASE_URL = `http://localhost:${PORT}/`;
const CHECKS = ['tune', 'vhf', 'controls', 'fallback', 'single', 'perf'];

for (const script of ['build', 'build:single']) {
  const result = spawnSync(`npm run ${script}`, { stdio: 'ignore', shell: true });
  if (result.status !== 0) {
    console.error(`npm run ${script} failed`);
    process.exit(result.status ?? 1);
  }
}

const server = spawn(
  process.execPath,
  ['node_modules/vite/bin/vite.js', 'preview', '--port', String(PORT), '--strictPort'],
  { stdio: 'ignore' },
);
let failed = false;
try {
  for (let i = 0; i < 100; i++) {
    if (
      await fetch(BASE_URL).then(
        (r) => r.ok,
        () => false,
      )
    )
      break;
    await new Promise((r) => setTimeout(r, 100));
  }
  for (const check of CHECKS) {
    const result = spawnSync(process.execPath, [`scripts/check-${check}.js`], {
      stdio: 'inherit',
      env: { ...process.env, BASE_URL },
    });
    if (result.status !== 0) failed = true;
  }
} finally {
  server.kill();
}
process.exit(failed ? 1 : 0);
