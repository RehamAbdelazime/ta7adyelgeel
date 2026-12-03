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
    URL, AbortSignal, Buffer, process, console: { warn() {} }, ...globals,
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
const zipName = 'Ta7ady-ElGeel-v2.0.5-win-x64-portable.zip';
const zipUrl = 'https://github.com/RehamAbdelazime/ta7adyelgeel/releases/download/v2.0.5/' + zipName;
const release = () => ({ tag_name: 'v2.0.5', draft: false, prerelease: false, body: 'New features',
  assets: [{ name: releaseName, browser_download_url: url, state: 'uploaded', size: bytes.length, digest: 'sha256:' + digest }] });
const both = () => { const r = release(); r.assets.push({name:zipName,browser_download_url:zipUrl,state:'uploaded',size:bytes.length,digest:'sha256:'+digest}); return r; };
assert.equal(parseRelease(both(),'2.0.4','portable').name,zipName);
const stableName='Ta7ady-ElGeel-win-x64-portable.zip';
const stable=both();
stable.assets[1].name=stableName;
stable.assets[1].browser_download_url=zipUrl.replace(zipName,stableName);
assert.equal(parseRelease(stable,'2.0.4','portable').name,stableName);
assert.equal(parseRelease(stable,'2.0.4','setup').name,releaseName);
const malformed=both();malformed.assets.push({...stable.assets[1],digest:''});
assert.throws(()=>parseRelease(malformed,'2.0.4','portable'),'Never fall back from an invalid stable asset');
assert.equal(parseRelease(both(),'2.0.4','setup').name,releaseName);
assert.throws(()=>parseRelease(release(),'2.0.4','portable'),'Never substitute Setup for missing ZIP');
assert.throws(()=>parseRelease(both(),'2.0.4',undefined));

assert(isNewerVersion('2.0.10', '2.0.9'));
assert(!isNewerVersion('2.0.4', '2.0.4'));
assert(!isNewerVersion('2.0.3', '2.0.4'));
assert(!isNewerVersion('2.0.5-beta', '2.0.4'));
assert.equal(parseRelease(release(), '2.0.4', 'setup').version, '2.0.5');
assert.equal(parseRelease(release(), '2.0.5', 'setup'), null);
assert.throws(() => parseRelease({ ...release(), draft: true }, '2.0.4', 'setup'));
assert.throws(() => parseRelease({ ...release(), prerelease: true }, '2.0.4', 'setup'));
assert.throws(() => parseRelease({ ...release(), assets: [] }, '2.0.4', 'setup'));
for (const bad of [
  { browser_download_url: 'https://example.com/setup.exe' }, { digest: '' },
  { size: 1024 * 1024 * 1024 + 1 }, { size: -1 }, { state: 'new' },
  { name: '../setup.exe' },
]) {
  const r = release(); Object.assign(r.assets[0], bad);
  assert.throws(() => parseRelease(r, '2.0.4', 'setup'));
}
assert(allowedDownloadUrl(url));
assert(allowedDownloadUrl('https://release-assets.githubusercontent.com/file'));
assert(!allowedDownloadUrl('https://github.com.example.com/file'));
assert(!allowedDownloadUrl('http://github.com/file'));
assert(!allowedDownloadUrl('https://github.com@evil.example/file'));
assert(!allowedDownloadUrl('file:///C:/setup.exe'));
const testRelease=both();
testRelease.tag_name='test-v2.0.5';testRelease.prerelease=true;
for(const asset of testRelease.assets) asset.browser_download_url=asset.browser_download_url.replace('/download/v','/download/test-v');
assert.throws(()=>parseRelease(testRelease,'2.0.4','portable'));
assert.equal(pure.parseTestReleases([both(),testRelease],'2.0.4','portable').version,'2.0.5');
assert.equal(pure.parseTestReleases([both()],'2.0.4','portable'),null);
assert.equal(pure.parseTestReleases([testRelease],'2.0.5','portable'),null);

(async () => {
  const temp = await fsp.mkdtemp(path.join(os.tmpdir(), 'ta7ady-update-test-'));
  let launches = 0, quits = 0, mockBytes = bytes, metadata = release(), failNetwork = false, badRedirect = false;
  let edition = 'setup', portableLaunches = 0, portableRequest = null, helperFails = false;
  const mockApp = { getVersion: () => '2.0.4', isPackaged: true, getPath: key => key === 'exe' ? path.join(temp,'Ta7ady ElGeel.exe') : temp, quit: () => { quits++; } };
  const fakeFetch = async address => {
    if (failNetwork) throw new Error('offline');
    if (address === pure.RELEASE_API) return new Response(JSON.stringify(metadata), { status: 200 });
    if (address === url || address === zipUrl) return new Response(null, { status: 302, headers: { location: badRedirect ? 'https://evil.example/file' : 'https://release-assets.githubusercontent.com/file' } });
    assert.equal(address, 'https://release-assets.githubusercontent.com/file');
    return new Response(mockBytes, { status: 200 });
  };
  const mockSpawn = (file, args, options) => {
    if (edition === 'portable') {
      assert.equal(file, 'portable-helper'); assert.equal(args[0], 'safe-command'); portableLaunches++;
    } else {
      assert(file.startsWith(temp + path.sep));
      assert.equal(path.basename(file), releaseName);
      assert.equal(args.length, 0);
    }
    assert.equal(options.shell, false);
    launches++;
    const child = new EventEmitter(); child.unref = () => {};
    queueMicrotask(() => child.emit('spawn'));
    return child;
  };
  const { UpdateService } = load('src/desktop-electron/updates/UpdateService.ts', {
    electron: { app: mockApp }, 'node:child_process': { spawn: mockSpawn }, './update-release.js': { ...pure, TEST_CHANNEL: false },
    './update-receipt.js': load('src/desktop-electron/updates/update-receipt.ts'),
    './update-diagnostics.js': load('src/desktop-electron/updates/update-diagnostics.ts'),
    './portable-update.js': { detectDistribution: async () => edition },
    './portable-launch.js': { preparePortableUpdate: async request => {
      portableRequest=request;
      if (helperFails) throw new Error('No handshake');
      return {commit:async()=>{portableLaunches++;},cancel:()=>{}};
    } },
  }, { fetch: fakeFetch, process: { platform: 'win32', arch: 'x64', pid: 12345 } });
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
    edition = 'portable';
    const portable = new UpdateService(()=>{});
    metadata=release();
    assert.equal((await portable.check()).phase,'error');
    assert.equal(portableLaunches,0);
    metadata=both();
    assert.equal((await portable.check()).distribution,'portable');
    assert.equal((await portable.download()).phase,'ready');
    // A close/reopen must recover the verified package without downloading twice.
    const resumed = new UpdateService(()=>{});
    assert.equal((await resumed.check()).phase,'ready');
    assert.equal(resumed.getState().percent,100);
    helperFails=true;
    assert.equal((await resumed.install()).phase,'error');
    assert.equal(quits,1,'Never quit if the portable helper cannot acknowledge');
    assert.equal(resumed.getState().failure.stage,'HELPER_STARTING');
    assert.match(resumed.getState().failure.message,/No handshake/);
    const diagnostic=JSON.parse(await fsp.readFile(path.join(temp,'update-diagnostics.json'),'utf8'));
    assert.equal(diagnostic.stage,'HELPER_STARTING');
    assert.match(diagnostic.error,/No handshake/);
    assert.equal(portableLaunches,0);
    assert.equal((await resumed.check()).phase,'ready','Retain verified ZIP after launch failure');
    helperFails=false;
    assert.equal((await resumed.install()).phase,'installing');
    assert.equal(portableLaunches,1);
    assert.equal(path.basename(portableRequest.archive),zipName);
    assert.equal(portableRequest.sha256,digest);
    assert.equal(portableRequest.parentPid,12345);
    assert.equal(quits,2);
    const { claimAppliedPortableUpdate }=load('src/desktop-electron/updates/update-receipt.ts');
    const receiptDir=path.join(temp,'receipt-test');
    await fsp.mkdir(receiptDir);
    const receiptExe="C:\\Games\\Ta7ady\\Ta7ady ElGeel.exe";
    const receiptLog=path.join(receiptDir,'portable-update.log');
    const now=Date.parse('2026-12-02T20:00:00Z');
    const line='2026-12-02T19:59:59.0000000Z Applied v2.0.8 at C:\\Games\\Ta7ady';
    assert.equal(await claimAppliedPortableUpdate(receiptDir,receiptExe,'2.0.8',now),undefined);
    await fsp.writeFile(receiptLog,line+'\n');
    assert.equal(await claimAppliedPortableUpdate(receiptDir,receiptExe,'2.0.7',now),undefined);
    assert.equal(await claimAppliedPortableUpdate(receiptDir,"C:\\Other\\Ta7ady ElGeel.exe",'2.0.8',now),undefined);
    assert.equal(await claimAppliedPortableUpdate(receiptDir,receiptExe,'2.0.8',now+48*3600000),undefined);
    await fsp.writeFile(receiptLog,line+'\n2026-12-02T20:00:00Z Update failed\n');
    assert.equal(await claimAppliedPortableUpdate(receiptDir,receiptExe,'2.0.8',now),undefined);
    await fsp.writeFile(receiptLog,'\uFEFF'+line+'\r\n');
    assert.equal(await claimAppliedPortableUpdate(receiptDir,receiptExe,'2.0.8',now),'2.0.8');
    assert.equal(await claimAppliedPortableUpdate(receiptDir,receiptExe,'2.0.8',now),undefined);
    const actual=load('src/desktop-electron/updates/portable-update.ts');
    const sampleDir=path.join(temp,'edition-test');
    await fsp.mkdir(path.join(sampleDir,'resources'),{recursive:true});
    const exe=path.join(sampleDir,'Ta7ady ElGeel.exe');
    assert.equal(await actual.detectDistribution(exe),'portable');
    await fsp.writeFile(path.join(sampleDir,'resources','ta7ady-installed.flag'),'installed');
    assert.equal(await actual.detectDistribution(exe),'setup');
    await fsp.unlink(path.join(sampleDir,'resources','ta7ady-installed.flag'));
    await fsp.writeFile(path.join(sampleDir,'Uninstall Ta7ady ElGeel.exe'),'uninstaller');
    assert.equal(await actual.detectDistribution(exe),'setup');
    const request={exe:"C:\\Games\\لعبة 'اختبار'\\Ta7ady ElGeel.exe",archive:"C:\\Temp\\"+zipName,
      userData:"C:\\Users\\test\\AppData\\Roaming\\Ta7ady ElGeel",sha256:digest,version:'2.0.5',parentPid:123};
    const command=actual.portableUpdateCommand(request,'C:\\Windows');
    assert.equal(command.file,'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe');
    const script=Buffer.from(command.args.at(-1),'base64').toString('utf16le');
    assert(script.includes('SHA256]::Create()') && script.includes('Archive checksum mismatch')&&script.includes('Directory]::Move')&&script.includes('WaitForExit'));
    assert(!script.includes(request.exe),'Paths must be encoded as data');
    assert.throws(()=>actual.portableUpdateCommand({...request,archive:'C:\\Temp\\setup.exe'},'C:\\Windows'));
    // Parse the real PowerShell program on Windows without running it or touching an installed game.
    if(process.platform==='win32'){
      const scriptPath=path.join(temp,'portable-helper-parse.ps1'); await fsp.writeFile(scriptPath,'\uFEFF'+script,'utf8');
      const result=require('node:child_process').spawnSync(command.file,['-NoProfile','-NonInteractive','-Command',
        '$tokens=$null; $errors=$null; [System.Management.Automation.Language.Parser]::ParseFile($env:TA7ADY_PARSE_SCRIPT,[ref]$tokens,[ref]$errors) | Out-Null; if ($errors.Count) { $errors | Out-String | Write-Error; exit 1 }'],
        {encoding:'utf8',env:{...process.env,TA7ADY_PARSE_SCRIPT:scriptPath}});
      assert.equal(result.status,0,result.stderr||String(result.error||''));

      // Execute the real helper against an isolated fixture (never against the installed game).
      const fixture=path.join(temp,'portable-fixture'), payload=path.join(temp,'portable-new');
      const data=path.join(temp,'fixture-data'), portableZip=path.join(temp,'fixture-portable.zip');
      const fixtureExe=path.join(fixture,'Ta7ady ElGeel.exe');
      for (const dir of [fixture,payload]) {
        await fsp.mkdir(path.join(dir,'resources'),{recursive:true});
        await fsp.writeFile(path.join(dir,'resources','app.asar'),dir===fixture?'OLD':'NEW');
        for(const name of ['icudtl.dat','ffmpeg.dll','chrome_100_percent.pak']) await fsp.writeFile(path.join(dir,name),dir===fixture?'old':'new');
        await fsp.copyFile(path.join(process.env.SystemRoot,'System32','whoami.exe'),path.join(dir,'Ta7ady ElGeel.exe'));
      }
      await fsp.writeFile(path.join(fixture,'my-notes.txt'),'do not touch');
      await fsp.mkdir(path.join(fixture,'my-files'));
      await fsp.writeFile(path.join(fixture,'my-files','saved.txt'),'keep');
      await fsp.mkdir(data);await fsp.writeFile(path.join(data,'settings.json'),'preserved');
      const childProcess=require('node:child_process');
      const archived=childProcess.spawnSync(command.file,['-NoProfile','-NonInteractive','-Command',
        "Compress-Archive -Path (Join-Path $env:TA7ADY_FIXTURE_PAYLOAD '*') -DestinationPath $env:TA7ADY_FIXTURE_ZIP -ErrorAction Stop"],
        {encoding:'utf8',timeout:30000,env:{...process.env,TA7ADY_FIXTURE_PAYLOAD:payload,TA7ADY_FIXTURE_ZIP:portableZip}});
      assert.equal(archived.status,0,archived.stderr||String(archived.error||''));
      // Exercise production launcher from a separate process that really exits,
      // not merely a synchronous PowerShell invocation from a surviving test.
      const modules=path.join(temp,'launcher-modules'); await fsp.mkdir(modules);
      await fsp.writeFile(path.join(modules,'package.json'),'{"type":"commonjs"}');
      for(const name of ['portable-update','portable-launch']){
        const compiled=ts.transpileModule(read('src/desktop-electron/updates/'+name+'.ts'),{
          compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}
        }).outputText;
        await fsp.writeFile(path.join(modules,name+'.js'),compiled);
      }
      const requestPath=path.join(modules,'request.json');
      await fsp.writeFile(requestPath,JSON.stringify({exe:fixtureExe,archive:portableZip,
        sha256:createHash('sha256').update(await fsp.readFile(portableZip)).digest('hex'),
        version:'2.0.7',sourceVersion:'2.0.6',userData:data,temp}));
      const runner=path.join(modules,'run.cjs');
      await fsp.writeFile(runner,"const {preparePortableUpdate}=require('./portable-launch.js'); const r=require('./request.json'); (async()=>{const h=await preparePortableUpdate({...r,parentPid:process.pid},r.temp); await h.commit();})().catch(e=>{console.error(e);process.exitCode=1;});");
      const applied=childProcess.spawnSync(process.execPath,[runner],{encoding:'utf8',timeout:40000,windowsHide:true,env:{...process.env,TA7ADY_UPDATE_TEST:'1'}});
      const logPath=path.join(data,'portable-update-launch.log');
      assert.equal(applied.status,0,[String(applied.error||''),applied.stdout,applied.stderr,await fsp.readFile(logPath,'utf8').catch(()=>'(no launcher log)')].join('\n'));
      assert.match(await fsp.readFile(logPath,'utf8'),/Helper acknowledged startup/);
      const end=Date.now()+120000;
      let helperLog='';
      while(Date.now()<end){
        helperLog=await fsp.readFile(path.join(data,'portable-update.log'),'utf8').catch(()=>'');
        if(helperLog.includes('Applied v2.0.7') && !fs.existsSync(portableZip)) break;
        await new Promise(resolve=>setTimeout(resolve,250));
      }
      assert.match(helperLog,/Applied v2\.0\.7/,await fsp.readFile(logPath,'utf8')+'\n'+helperLog);
      assert(!fs.existsSync(portableZip),'Helper must finish after its original parent exits');
      const stages=(await fsp.readFile(path.join(data,'update-diagnostics.log'),'utf8')).trim().split(/\r?\n/).map(line=>JSON.parse(line).stage);
      for(const stage of ['HELPER_STARTED','HELPER_READY','WAITING_FOR_GAME_EXIT','GAME_CLOSED','CHECKSUM_VERIFIED','FILES_EXTRACTED','FILES_REPLACED','GAME_RESTARTED']) assert(stages.includes(stage),'Missing stage '+stage);
      assert.equal(await fsp.readFile(path.join(fixture,'resources','app.asar'),'utf8'),'NEW');
      assert.equal(await fsp.readFile(path.join(fixture,'my-notes.txt'),'utf8'),'do not touch');
      assert.equal(await fsp.readFile(path.join(fixture,'my-files','saved.txt'),'utf8'),'keep');
      assert.equal(await fsp.readFile(path.join(data,'settings.json'),'utf8'),'preserved');
      assert.equal(await actual.detectDistribution(fixtureExe),'portable');
      const backups=(await fsp.readdir(temp)).filter(name=>name.startsWith('portable-fixture.backup-'));
      assert.equal(backups.length,1);
      assert.equal(await fsp.readFile(path.join(temp,backups[0],'resources','app.asar'),'utf8'),'OLD');
      assert.match(await fsp.readFile(path.join(data,'portable-update.log'),'utf8'),/Applied v2\.0\.7/);
      assert.equal(await claimAppliedPortableUpdate(data,fixtureExe,'2.0.7'),'2.0.7',JSON.stringify({helperLog,fixtureExe,realFixture:await fsp.realpath(fixture),now:new Date().toISOString()}));
      assert.equal(await claimAppliedPortableUpdate(data,fixtureExe,'2.0.7'),undefined);
      console.log('Windows integration PASS: actual ZIP extracted and applied at original path; backup and user files preserved.');

    }
    console.log('Desktop updater PASS: trusted release/redirects, offline, tamper rejection, session guard, separate ZIP and Setup paths, portable helper validation.');
  } catch (error) {
    // Preserve the actual assertion even if the relaunched Windows process still
    // holds a handle on the disposable fixture directory during cleanup.
    console.error('Updater assertion failed:', error);
    throw error;
  } finally {
    await fsp.rm(temp, { recursive: true, force: true, maxRetries: 30, retryDelay: 200 });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
