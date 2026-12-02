/** Executable checks for the update release contract and download/install state machine.
 * No real downloads, process execution, or writes outside a disposable temp directory. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const vm = require('node:vm');
const { createHash } = require('node:crypto');
const { EventEmitter } = require('node:events');
const ts = require('typescript');
const root = path.resolve(__dirname, '..');
const read = name => fs.readFileSync(path.join(root, name), 'utf8');

function load(name, overrides = {}, globals = {}) {
  const source = ts.transpileModule(read(name), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
    fileName: name,
  }).outputText;
  const exports = {};
  vm.runInNewContext(source, {
    exports, require: id => Object.hasOwn(overrides, id) ? overrides[id] : require(id),
    URL, AbortSignal, console: { warn() {} }, ...globals,
  }, { filename: name });
  return exports;
}
const pure = load('src/desktop-electron/updates/update-release.ts');
const { isNewerVersion, parseRelease, allowedDownloadUrl } = pure;
const bytes = Buffer.alloc(4096, 17);
bytes.write('MZ');
const digest = createHash('sha256').update(bytes).digest('hex');
const releaseName = 'Ta7ady-ElGeel-v2.0.5-win-x64-setup.exe';
const url = 'https://github.com/RehamAbdelazime/ta7adyelgeel/releases/download/v2.0.5/' + releaseName;
const release = () => ({ tag_name: 'v2.0.5', draft: false, prerelease: false, body: 'New features',
  assets: [{ name: releaseName, browser_download_url: url, state: 'uploaded', size: bytes.length, digest: 'sha256:' + digest }] });

assert(isNewerVersion('2.0.10', '2.0.9'));
assert(!isNewerVersion('2.0.4', '2.0.4'));
assert(!isNewerVersion('2.0.3', '2.0.4'));
assert(!isNewerVersion('2.0.5-beta', '2.0.4'));
assert.equal(parseRelease(release(), '2.0.4').version, '2.0.5');
assert.equal(parseRelease(release(), '2.0.5'), null);
assert.throws(() => parseRelease({ ...release(), draft: true }, '2.0.4'));
assert.throws(() => parseRelease({ ...release(), prerelease: true }, '2.0.4'));
assert.throws(() => parseRelease({ ...release(), assets: [] }, '2.0.4'));
for (const bad of [
  { browser_download_url: 'https://example.com/setup.exe' }, { digest: '' },
  { size: 1024 * 1024 * 1024 + 1 }, { size: -1 }, { state: 'new' },
  { name: '../setup.exe' },
]) {
  const r = release(); Object.assign(r.assets[0], bad);
  assert.throws(() => parseRelease(r, '2.0.4'));
}
assert(allowedDownloadUrl(url));
assert(allowedDownloadUrl('https://release-assets.githubusercontent.com/file'));
assert(!allowedDownloadUrl('https://github.com.example.com/file'));
assert(!allowedDownloadUrl('http://github.com/file'));
assert(!allowedDownloadUrl('https://github.com@evil.example/file'));
assert(!allowedDownloadUrl('file:///C:/setup.exe'));

(async () => {
  const temp = await fsp.mkdtemp(path.join(os.tmpdir(), 'ta7ady-update-test-'));
  let launches = 0, quits = 0, mockBytes = bytes, metadata = release(), failNetwork = false, badRedirect = false;
  const mockApp = { getVersion: () => '2.0.4', isPackaged: true, getPath: () => temp, quit: () => { quits++; } };
  const fakeFetch = async address => {
    if (failNetwork) throw new Error('offline');
    if (address === pure.RELEASE_API) return new Response(JSON.stringify(metadata), { status: 200 });
    if (address === url) return new Response(null, { status: 302, headers: { location: badRedirect ? 'https://evil.example/file' : 'https://release-assets.githubusercontent.com/file' } });
    assert.equal(address, 'https://release-assets.githubusercontent.com/file');
    return new Response(mockBytes, { status: 200 });
  };
  const mockSpawn = (file, args, options) => {
    assert(file.startsWith(temp + path.sep));
    assert.equal(path.basename(file), releaseName);
    assert.equal(args.length, 0);
    assert.equal(options.shell, false);
    launches++;
    const child = new EventEmitter(); child.unref = () => {};
    queueMicrotask(() => child.emit('spawn'));
    return child;
  };
  const { UpdateService } = load('src/desktop-electron/updates/UpdateService.ts', {
    electron: { app: mockApp }, 'node:child_process': { spawn: mockSpawn }, './update-release.js': pure,
  }, { fetch: fakeFetch, process: { platform: 'win32', arch: 'x64' } });
  const states = [];
  const game = new UpdateService(s => states.push(s));
  try {
    assert.equal((await game.install()).phase, 'idle'); // no unsolicited execution
    failNetwork = true;
    assert.equal((await game.check()).phase, 'error');
    failNetwork = false;
    metadata = { ...release(), tag_name: 'v2.0.4' };
    assert.equal((await game.check()).phase, 'current');
    metadata = release();
    assert.equal((await game.check()).phase, 'available');
    badRedirect = true;
    assert.equal((await game.download()).phase, 'error');
    badRedirect = false;
    await game.check();
    mockBytes = Buffer.alloc(bytes.length, 18);
    assert.equal((await game.download()).phase, 'error');
    assert.equal(launches, 0);
    await game.check();
    mockBytes = bytes;
    assert.equal((await game.download()).phase, 'ready');
    assert.equal(game.getState().percent, 100);
    game.setSessionActive(true);
    assert.equal((await game.install()).phase, 'ready');
    assert.equal(launches, 0);
    game.setSessionActive(false);
    // Mutate the staged file after verification; the installer must not launch.
    const staged = path.join(temp, (await fsp.readdir(temp))[0], releaseName);
    await fsp.writeFile(staged, Buffer.alloc(bytes.length, 19));
    assert.equal((await game.install()).phase, 'error');
    assert.equal(launches, 0);
    await game.check();
    assert.equal((await game.download()).phase, 'ready');
    assert.equal((await game.install()).phase, 'installing');
    assert.equal(launches, 1);
    assert.equal(quits, 1);
    assert(states.some(s => s.phase === 'downloading' && s.percent === 0));
    console.log('Desktop updater PASS: stable versions, trusted release/redirects, offline, hash rejection, tamper detection, session guard and explicit install.');
  } finally { await fsp.rm(temp, { recursive: true, force: true }); }
})().catch(error => { console.error(error); process.exitCode = 1; });
