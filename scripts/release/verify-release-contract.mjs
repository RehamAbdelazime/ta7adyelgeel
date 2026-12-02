#!/usr/bin/env node
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = fileURLToPath(new URL('../../', import.meta.url));
const at = (...parts) => path.join(root, ...parts);
const pkg = JSON.parse(readFileSync(at('package.json'), 'utf8'));
const lock = JSON.parse(readFileSync(at('package-lock.json'), 'utf8'));
assert.match(pkg.version, /^\d+\.\d+\.\d+$/, 'Use a stable semantic version for a release.');
assert.equal(lock.version, pkg.version, 'Lockfile version differs from package.json.');
assert.equal(lock.packages[''].version, pkg.version, 'Lockfile root version differs.');
assert.deepEqual(pkg.build.win.target, ['zip', 'nsis']);
assert.equal(pkg.build.nsis.artifactName, 'Ta7ady-ElGeel-v${version}-win-${arch}-setup.${ext}');
assert.equal(pkg.build.nsis.perMachine, false);
assert.equal(pkg.build.nsis.runAfterFinish, true);
assert.equal(pkg.build.win.artifactName, 'Ta7ady-ElGeel-v${version}-win-${arch}-portable.${ext}');
assert(pkg.scripts['package:win'].includes('--win zip nsis --x64'));
assert.equal(pkg.build.directories.output, 'release-v2');
assert(pkg.build.files.includes('dist/**/*') && pkg.build.files.includes('dist-electron/**/*'));
assert(pkg.scripts['package:win'].includes('regression:final'));
assert(pkg.scripts['package:win'].includes('--publish never'), 'Only the release job may publish.');
for (const [name, command] of Object.entries(pkg.scripts)) {
  for (const [, script] of command.matchAll(/\bnode\s+(scripts\/[A-Za-z0-9_.\/-]+)/g)) {
    assert(existsSync(at(script)), `Missing script ${name}: ${script}`);
  }
}
const icon = readFileSync(at(pkg.build.win.icon));
assert(icon.length >= 22 && icon.readUInt16LE(0) === 0 && icon.readUInt16LE(2) === 1, 'Invalid ICO.');
const count = icon.readUInt16LE(4);
assert(count > 0 && 6 + count * 16 <= icon.length, 'Invalid ICO directory.');
assert(Array.from({ length: count }, (_, i) => 6 + i * 16)
  .some(offset => icon[offset] === 0 && icon[offset + 1] === 0), 'Windows icon needs 256x256.');
console.log(`Release contract PASS — v${pkg.version}, Windows portable ZIP and NSIS x64, icon and script wiring.`);
