import { app } from 'electron';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { UpdateState } from '../bridge-contract.js';
import { allowedDownloadUrl, parseRelease, parseTestReleases, RELEASE_API, TEST_RELEASE_API, TEST_CHANNEL, type ReleaseCandidate, type UpdateDistribution } from './update-release.js';
import { detectDistribution } from './portable-update.js';
import { preparePortableUpdate } from './portable-launch.js';
import { claimAppliedPortableUpdate } from './update-receipt.js';
import { recordDiagnostic, readDiagnostic } from './update-diagnostics.js';

const CHECK_TIMEOUT = 15_000;
const DOWNLOAD_TIMEOUT = 45 * 60_000;

export class UpdateService {
  private state: UpdateState = { currentVersion: app.getVersion(), phase: 'idle' };
  private release: ReleaseCandidate | null = null;
  private staged: { directory: string; file: string } | null = null;
  private busy = false;
  private distribution: UpdateDistribution | undefined;
  private sessionActive = false;
  constructor(private readonly notify: (state: UpdateState) => void) {}

  private async diagnostic(stage: string, error?: unknown): Promise<void> {
    const message = error === undefined ? undefined : String(error).slice(0, 2000);
    if (message) this.state = { ...this.state, failure: { stage, message } };
    await recordDiagnostic(app.getPath('userData'), {
      version: this.release?.version ?? app.getVersion(), sourceVersion: app.getVersion(), stage,
      ...(message ? { error: message } : {}),
    });
  }

  async initialize(): Promise<void> {
    if (!app.isPackaged || process.platform !== 'win32') return;
    try {
      if (await detectDistribution(app.getPath('exe')) !== 'portable') return;
      const previous = await readDiagnostic(app.getPath('userData'));
      if (previous && previous.sourceVersion === app.getVersion() && previous.version !== app.getVersion() && previous.error) {
        this.state = { ...this.state, failure: { stage: previous.stage, message: previous.error } };
      }
      const claim = () => claimAppliedPortableUpdate(app.getPath('userData'), app.getPath('exe'), app.getVersion());
      const appliedVersion = await claim();
      if (appliedVersion) this.state = { ...this.state, appliedVersion };
      else {
        // v2.0.7 writes its receipt immediately after launching this process.
        // Retry briefly without delaying startup or requiring a second launch.
        void (async () => {
          for (let attempt = 0; attempt < 6; attempt++) {
            await new Promise(resolve => setTimeout(resolve, 250));
            const version = await claim();
            if (version) {
              this.state = { ...this.state, appliedVersion: version };
              this.notify(this.getState());
              break;
            }
          }
        })().catch(() => undefined);
      }
    } catch { /* A missing receipt must never prevent the game from starting. */ }
  }

  getState(): UpdateState { return { ...this.state }; }

  setSessionActive(active: boolean): void { this.sessionActive = active; }

  private set(phase: UpdateState['phase'], percent?: number): UpdateState {
    this.state = {
      currentVersion: app.getVersion(), phase, distribution: this.distribution,
      ...(this.state.appliedVersion ? { appliedVersion: this.state.appliedVersion } : {}),
      ...(this.state.failure ? { failure: this.state.failure } : {}),
      ...(this.release ? { version: this.release.version, notes: this.release.notes } : {}),
      ...(percent === undefined ? {} : { percent }),
    };
    this.notify(this.getState());
    return this.getState();
  }

  private async verifyFile(file: string, release: ReleaseCandidate): Promise<boolean> {
    try {
      const stat = await fs.lstat(file);
      if (!stat.isFile() || stat.isSymbolicLink() || stat.size !== release.size) return false;
      const hash = createHash('sha256');
      for await (const chunk of createReadStream(file)) hash.update(chunk);
      return hash.digest('hex') === release.sha256;
    } catch { return false; }
  }

  /** Reuse an already verified download if the player closed before applying it.
   * Old v2.0.5/v2.0.6 temp folders are compatible. Never trust a cached file name alone. */
  private async findStaged(release: ReleaseCandidate): Promise<{ directory: string; file: string } | null> {
    const temp = app.getPath('temp');
    const entries = await fs.readdir(temp, { withFileTypes: true }).catch(() => []);
    for (const entry of entries.filter(e => e.isDirectory() && /^ta7ady-update-[a-zA-Z0-9]+$/.test(e.name)).slice(-100)) {
      const directory = path.join(temp, entry.name);
      const file = path.join(directory, release.name);
      if (await this.verifyFile(file, release)) return { directory, file };
    }
    return null;
  }

  private async clearStaged(): Promise<void> {
    const old = this.staged;
    this.staged = null;
    if (old) {
      await fs.unlink(old.file).catch(() => undefined);
      await fs.rmdir(old.directory).catch(() => undefined);
    }
  }

  async check(): Promise<UpdateState> {
    if (this.busy || this.state.phase === 'ready' || this.state.phase === 'installing') return this.getState();
    if (!app.isPackaged || process.platform !== 'win32' || process.arch !== 'x64') return this.set('unsupported');
    this.busy = true;
    this.release = null;
    this.set('checking');
    try {
      const response = await fetch(TEST_CHANNEL ? TEST_RELEASE_API : RELEASE_API, {
        headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Ta7ady-ElGeel-Updater', 'X-GitHub-Api-Version': '2022-11-28' },
        redirect: 'error', signal: AbortSignal.timeout(CHECK_TIMEOUT),
      });
      if (!response.ok) throw new Error('Release check failed: ' + response.status);
      this.distribution = await detectDistribution(app.getPath('exe'));
      const metadata = await response.json();
      this.release = TEST_CHANNEL ? parseTestReleases(metadata, app.getVersion(), this.distribution) : parseRelease(metadata, app.getVersion(), this.distribution);
      if (this.release) {
        this.staged = await this.findStaged(this.release);
        if (this.staged) return this.set('ready', 100);
      }
      return this.set(this.release ? 'available' : 'current');
    } catch (error) {
      console.warn('[updates] check failed', error);
      await this.diagnostic('CHECK_FAILED', error);
      return this.set('error');
    } finally { this.busy = false; }
  }

  private async downloadResponse(url: string, signal: AbortSignal): Promise<Response> {
    for (let hop = 0; hop < 5; hop++) {
      if (!allowedDownloadUrl(url)) throw new Error('Untrusted update URL');
      const response = await fetch(url, { redirect: 'manual', signal, headers: { 'User-Agent': 'Ta7ady-ElGeel-Updater' } });
      if ([301, 302, 303, 307, 308].includes(response.status)) {
        const target = response.headers.get('location');
        await response.body?.cancel();
        if (!target) throw new Error('Missing redirect location');
        url = new URL(target, url).href;
        continue;
      }
      if (!response.ok || !response.body) throw new Error('Installer download failed: ' + response.status);
      return response;
    }
    throw new Error('Too many download redirects');
  }

  async download(): Promise<UpdateState> {
    if (this.busy || !this.release || this.state.phase !== 'available') return this.getState();
    const release = this.release;
    this.busy = true;
    this.state = { ...this.state, failure: undefined };
    this.set('downloading', 0);
    await this.diagnostic('DOWNLOAD_STARTED');
    let directory: string | null = null;
    try {
      await this.clearStaged();
      directory = await fs.mkdtemp(path.join(app.getPath('temp'), 'ta7ady-update-'));
      const file = path.join(directory, release.name);
      const response = await this.downloadResponse(release.url, AbortSignal.timeout(DOWNLOAD_TIMEOUT));
      const reader = response.body!.getReader();
      const hash = createHash('sha256');
      const handle = await fs.open(file, 'wx');
      let received = 0, shown = 0;
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          received += value.byteLength;
          if (received > release.size) throw new Error('Installer exceeds expected size');
          hash.update(value);
          await handle.writeFile(value);
          const next = Math.min(99, Math.floor(received * 100 / release.size));
          if (next > shown) { shown = next; this.set('downloading', next); }
        }
      } finally {
        await reader.cancel().catch(() => undefined);
        await handle.close();
      }
      await this.diagnostic('DOWNLOAD_COMPLETED');
      if (received !== release.size || hash.digest('hex') !== release.sha256) throw new Error('Installer integrity check failed');
      await this.diagnostic('CHECKSUM_VERIFIED');
      this.staged = { directory, file };
      return this.set('ready', 100);
    } catch (error) {
      if (directory) await fs.rm(directory, { recursive: true, force: true }).catch(() => undefined);
      console.warn('[updates] download failed', error);
      await this.diagnostic('DOWNLOAD_FAILED', error);
      return this.set('error');
    } finally { this.busy = false; }
  }

  async install(): Promise<UpdateState> {
    if (this.sessionActive || this.busy || !this.release || !this.staged || this.state.phase !== 'ready') return this.getState();
    this.busy = true;
    const { file } = this.staged;
    this.state = { ...this.state, failure: undefined };
    this.set('installing');
    let verified = false;
    let stage = 'CHECKSUM_VERIFYING';
    try {
      // Recheck the staged package immediately before applying it.
      if (!await this.verifyFile(file, this.release)) throw new Error('Staged update changed');
      verified = true;
      await this.diagnostic('CHECKSUM_VERIFIED');
      stage = 'HELPER_STARTING';
      if (this.sessionActive) return this.set('ready', 100);
      if (this.release.distribution === 'portable') {
        const helper = await preparePortableUpdate({ exe: app.getPath('exe'), archive: file, sha256: this.release.sha256,
          version: this.release.version, sourceVersion: app.getVersion(), userData: app.getPath('userData'), parentPid: process.pid }, app.getPath('temp'));
        stage = 'HELPER_READY';
        try {
          if (this.sessionActive) { helper.cancel(); return this.set('ready', 100); }
          await this.diagnostic('HELPER_READY');
          stage = 'SHUTDOWN_REQUESTED';
          await this.diagnostic(stage);
          await helper.commit();
        } catch (error) { helper.cancel(); throw error; }
      } else {
        await new Promise<void>((resolve, reject) => {
          const child = spawn(file, [], { cwd: app.getPath('temp'), detached: true, stdio: 'ignore', shell: false, windowsHide: true });
          child.once('error', reject);
          child.once('spawn', () => { child.unref(); resolve(); });
        });
      }
      // The chosen distribution never changes. The portable helper waits for exit,
      // validates/extracts the ZIP, replaces runtime files at the same path and restarts.
      // Never install on ordinary app exit or without the explicit button.
      app.quit();
      return this.getState();
    } catch (error) {
      console.warn('[updates] install failed', error);
      await this.diagnostic(stage, error);
      if (!verified) await this.clearStaged();
      return this.set('error');
    } finally { this.busy = false; }
  }
}
