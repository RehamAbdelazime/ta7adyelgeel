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
    // Windows PowerShell can exit before executing a command under Node's
    // DETACHED_PROCESS flag (nodejs/node#51018). Launch a normal PowerShell
    // broker, then use Windows Start-Process for an independent worker.
    const workerOut = path.join(controlDir, 'worker.stdout.log');
    const workerErr = path.join(controlDir, 'worker.stderr.log');
    const brokerData = Buffer.from(JSON.stringify({
      exe: command.file, args: '-NoLogo -NoProfile -NonInteractive -EncodedCommand ' + Buffer.from(bootstrap, 'utf16le').toString('base64'),
      stdout: workerOut, stderr: workerErr, pidFile: path.join(controlDir, 'worker.pid'),
    }), 'utf8').toString('base64');
    const broker = "$ErrorActionPreference='Stop'; try { " +
      "$cfg=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('" + brokerData + "')) | ConvertFrom-Json; " +
      "$p=Start-Process -FilePath $cfg.exe -ArgumentList $cfg.args -WindowStyle Minimized " +
      "-RedirectStandardOutput $cfg.stdout -RedirectStandardError $cfg.stderr -PassThru -ErrorAction Stop; " +
      "[IO.File]::WriteAllText($cfg.pidFile,[string]$p.Id); exit 0 " +
      "} catch { [Console]::Error.WriteLine($_.ToString()); exit 1 }";
    await log.appendFile(new Date().toISOString() + ' HELPER_STARTING v' + request.version + '\n');
    child = spawn(command.file, ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand',
      Buffer.from(broker, 'utf16le').toString('base64')], {
      cwd: temp, detached: false, stdio: ['ignore', log.fd, log.fd], shell: false, windowsHide: true,
    });
    child.on('error', error => { failure = error; });
    child.on('exit', (code, signal) => {
      if (code !== 0) failure = new Error('Helper broker exited: ' + (code ?? signal));
    });
    const started = Date.now();
    for (;;) {
      if (failure) throw failure;
      if (await fs.readFile(path.join(controlDir, 'ready'), 'utf8').catch(() => '') === 'ready') break;
      const pid = Number(await fs.readFile(path.join(controlDir, 'worker.pid'), 'utf8').catch(() => ''));
      if (Number.isSafeInteger(pid) && pid > 0) {
        try { process.kill(pid, 0); } catch (error) {
          if ((error as NodeJS.ErrnoException).code === 'ESRCH') throw new Error('Portable worker exited before acknowledging startup');
        }
      }
      if (Date.now() - started >= timeout) throw new Error('Portable helper did not acknowledge startup');
      await delay(100);
    }
    if (failure) throw failure;
    await log.appendFile(new Date().toISOString() + ' Helper acknowledged startup\n');
    return {
      commit: async () => {
        if (failure) throw failure;
        await fs.writeFile(path.join(controlDir, 'apply'), 'apply', { flag: 'wx' });
      },
      cancel: () => { void fs.writeFile(path.join(controlDir, 'cancel'), 'cancel').catch(() => undefined); },
    };
  } catch (error) {
    child?.kill();
    await fs.writeFile(path.join(controlDir, 'cancel'), 'cancel').catch(() => undefined);
    const output = await fs.readFile(path.join(controlDir, 'worker.stderr.log'), 'utf8').catch(() => '');
    await log.appendFile(new Date().toISOString() + ' Launch failed: ' + String(error) + '\n' + output.slice(-4000) + '\n').catch(() => undefined);
    throw error;
  } finally { await log.close(); }
}
