import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { portableUpdateCommand } from './portable-update.js';

type Request = Parameters<typeof portableUpdateCommand>[0];
type Prepared = { commit: () => Promise<void>; cancel: () => void };
const delay = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

/** Never close the game until the detached helper explicitly acknowledges.
 * Preserve the downloaded package and log startup/exit errors for diagnosis. */
export async function preparePortableUpdate(request: Request, temp: string, timeout = 15_000): Promise<Prepared> {
  const controlDir = await fs.mkdtemp(path.join(temp, 'ta7ady-helper-'));
  await fs.mkdir(request.userData, { recursive: true });
  const log = await fs.open(path.join(request.userData, 'portable-update-launch.log'), 'a');
  let child: ReturnType<typeof spawn> | undefined;
  let failure: Error | undefined;
  try {
    const command = portableUpdateCommand({ ...request, controlDir });
    const script = Buffer.from(command.args.at(-1)!, 'base64').toString('utf16le');
    const scriptPath = path.join(controlDir, 'helper.txt');
    await fs.writeFile(scriptPath, script, { flag: 'wx', encoding: 'utf8' });
    const digest = createHash('sha256').update(script, 'utf8').digest('hex');
    const data = Buffer.from(scriptPath, 'utf8').toString('base64');
    // Short command line; verify the locally generated helper text before running it.
    // No execution policy override.
    const bootstrap = "$ErrorActionPreference='Stop'; try { " +
      "$p=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('" + data + "')); " +
      "$bytes=[IO.File]::ReadAllBytes($p); $sha=[Security.Cryptography.SHA256]::Create(); " +
      "$hash=[BitConverter]::ToString($sha.ComputeHash($bytes)).Replace('-','').ToLowerInvariant(); $sha.Dispose(); " +
      "if($hash -ne '" + digest + "'){throw 'Helper checksum mismatch.'}; " +
      "[Console]::WriteLine('Helper bootstrap started'); & ([ScriptBlock]::Create([Text.Encoding]::UTF8.GetString($bytes))) " +
      "} catch { [Console]::Error.WriteLine($_.ToString()); exit 1 }";
    await log.appendFile(new Date().toISOString() + ' Starting portable update v' + request.version + '\n');
    child = spawn(command.file, ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand',
      Buffer.from(bootstrap, 'utf16le').toString('base64')], {
      cwd: temp, detached: true, stdio: ['ignore', log.fd, log.fd], shell: false, windowsHide: true,
    });
    child.on('error', error => { failure = error; });
    child.on('exit', (code, signal) => { failure = new Error('Helper exited before authorization: ' + (code ?? signal)); });
    const started = Date.now();
    for (;;) {
      if (failure) throw failure;
      if (await fs.readFile(path.join(controlDir, 'ready'), 'utf8').catch(() => '') === 'ready') break;
      if (Date.now() - started >= timeout) throw new Error('Portable helper did not acknowledge startup');
      await delay(100);
    }
    if (failure) throw failure;
    await log.appendFile(new Date().toISOString() + ' Helper acknowledged startup\n');
    const running = child;
    return {
      commit: async () => {
        if (failure) throw failure;
        await fs.writeFile(path.join(controlDir, 'apply'), 'apply', { flag: 'wx' });
        running.unref();
      },
      cancel: () => { running.kill(); },
    };
  } catch (error) {
    child?.kill();
    await log.appendFile(new Date().toISOString() + ' Launch failed: ' + String(error) + '\n').catch(() => undefined);
    throw error;
  } finally { await log.close(); }
}
