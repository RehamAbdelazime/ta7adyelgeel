#!/usr/bin/env node
/** Fail closed: every check must pass before packaging; never publish here. */
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync, appendFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = fileURLToPath(new URL('../../', import.meta.url));
const out = path.join(root, 'release-check');
mkdirSync(out, { recursive: true });
const summary = path.join(out, 'FINAL_REGRESSION_SUMMARY.txt');
const npmCli = process.env.npm_execpath;
const steps = [
  ['Release contract', 'verify:release-contract'],
  ['Offline media', 'verify:media:offline'],
  ['TypeScript', 'typecheck'],
  ['Unit and source tests', 'test'],
  ['Game QA scenarios', 'qa:unit'],
  ['Static QA', 'qa:static'],
  ['All registered regressions', 'verify:all'],
  ['Production build', 'build'],
  ['Release output audit', 'audit:release'],
];
writeFileSync(summary, `Ta7ady ElGeel final regression — ${new Date().toISOString()}\n`, 'utf8');
const report = (line) => {
  console.log(line);
  appendFileSync(summary, line + '\n', 'utf8');
};
for (const [label, script] of steps) {
  report(`\n=== ${label} (npm run ${script}) ===`);
  // npm_execpath is supplied by npm on both Windows and Unix. The fallback
  // supports the existing standalone Windows regression launcher.
  const result = npmCli
    ? spawnSync(process.execPath, [npmCli, 'run', script], { cwd: root, stdio: 'inherit' })
    : spawnSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['run', script], {
        cwd: root, stdio: 'inherit', shell: process.platform === 'win32',
      });
  if (result.error || result.status !== 0) {
    report(`FAIL: ${label} (${result.error?.message ?? result.status ?? result.signal})`);
    report('RELEASE BLOCKED — no package or publication allowed.');
    process.exit(1);
  }
  report(`PASS: ${label}`);
}
report('\nFINAL REGRESSION PASS — all checks completed; packaging is allowed.');
