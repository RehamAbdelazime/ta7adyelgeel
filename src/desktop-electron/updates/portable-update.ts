import { lstat } from 'node:fs/promises';
import path from 'node:path';
import type { UpdateDistribution } from './update-release.js';

/** Never infer an installed edition from its name or location alone.
 * An extracted ZIP has neither the NSIS marker nor the NSIS uninstaller. */
export async function detectDistribution(exe: string): Promise<UpdateDistribution> {
  const root = path.dirname(exe);
  for (const marker of ['resources/ta7ady-installed.flag', 'Uninstall Ta7ady ElGeel.exe']) {
    try {
      const st = await lstat(path.join(root, marker));
      if (st.isFile() && !st.isSymbolicLink()) return 'setup';
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }
  return 'portable';
}

type PortableRequest = {
  exe: string; archive: string; sha256: string; version: string;
  userData: string; parentPid: number;
  controlDir?: string;
  sourceVersion?: string;
};

// All paths come from the trusted main process, not from the renderer or release notes.
// Stage on the same volume, replace application entries at the original path,
// and retain originals in a sibling backup. Unrelated root entries stay in place.
const SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$root = [IO.Path]::GetFullPath([IO.Path]::GetDirectoryName($cfg.exe))
$parent = [IO.Directory]::GetParent($root)
$stage = $null
$backup = $null
$movedOld = New-Object 'System.Collections.Generic.List[string]'
$movedNew = New-Object 'System.Collections.Generic.List[string]'
$mayRestart = $false
$rollbackOk = $true
$step = 'HELPER_STARTED'
function Write-Diagnostic([string]$stage, [string]$message = '') {
  try {
    $record = @{ version = $cfg.version; sourceVersion = $cfg.sourceVersion; stage = $stage; time = [DateTime]::UtcNow.ToString('o') }
    if ($message) { $record.error = $message }
    $json = ConvertTo-Json -InputObject $record -Compress
    [IO.Directory]::CreateDirectory($cfg.userData) | Out-Null
    [IO.File]::AppendAllText((Join-Path $cfg.userData 'update-diagnostics.log'), $json + [Environment]::NewLine)
    [IO.File]::WriteAllText((Join-Path $cfg.userData 'update-diagnostics.json'), $json)
  } catch {}
}
Write-Diagnostic $step
try {
  if ($null -eq $parent -or [IO.Path]::GetFileName($cfg.exe) -ne 'Ta7ady ElGeel.exe') { throw 'Unsafe application directory.' }
  if ($cfg.controlDir) {
    $step = 'HELPER_READY'
    Write-Diagnostic $step
    [IO.File]::WriteAllText((Join-Path $cfg.controlDir 'ready'), 'ready')
    $deadline = [DateTime]::UtcNow.AddSeconds(60)
    while (-not [IO.File]::Exists((Join-Path $cfg.controlDir 'apply'))) {
      if ([IO.File]::Exists((Join-Path $cfg.controlDir 'cancel'))) { exit 0 }
      if ([DateTime]::UtcNow -gt $deadline) { throw 'Game did not authorize update.' }
      Start-Sleep -Milliseconds 100
    }
  }
  if ($cfg.controlDir -and [IO.File]::Exists((Join-Path $cfg.controlDir 'cancel'))) { exit 0 }
  $step = 'WAITING_FOR_GAME_EXIT'
  Write-Diagnostic $step
  $running = Get-Process -Id ([int]$cfg.parentPid) -ErrorAction SilentlyContinue
  if ($null -ne $running) { if (-not $running.WaitForExit(90000)) { throw 'Game did not exit.' } }
  $mayRestart = $true
  # Wait for Electron renderer/GPU processes using the same executable to exit.
  $deadline = [DateTime]::UtcNow.AddSeconds(30)
  do {
    $remaining = @(Get-Process -Name 'Ta7ady ElGeel' -ErrorAction SilentlyContinue | Where-Object {
      try { $_.Path -and [IO.Path]::GetFullPath($_.Path).Equals($cfg.exe,[StringComparison]::OrdinalIgnoreCase) } catch { $false }
    })
    if ($remaining.Count -eq 0) { break }
    if ([DateTime]::UtcNow -gt $deadline) { throw 'Game processes still hold the application files.' }
    Start-Sleep -Milliseconds 250
  } while ($true)
  Write-Diagnostic 'GAME_CLOSED'
  $step = 'CHECKSUM_VERIFYING'
  if ((Get-Item -LiteralPath $root).Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Application directory is a link.' }
  if ((Get-Item -LiteralPath $parent.FullName).Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Parent directory is a link.' }
  if (Test-Path -LiteralPath (Join-Path $root 'resources\ta7ady-installed.flag')) { throw 'Installed copy must not use the portable updater.' }
  if (Test-Path -LiteralPath (Join-Path $root 'Uninstall Ta7ady ElGeel.exe')) { throw 'Installed copy must not use the portable updater.' }
  # Use the built-in .NET SHA256 implementation; no PowerShell module discovery.
  $sha = [System.Security.Cryptography.SHA256]::Create()
  $stream = [IO.File]::OpenRead($cfg.archive)
  try {
    $actualHash = [BitConverter]::ToString($sha.ComputeHash($stream)).Replace('-','').ToLowerInvariant()
  } finally {
    $stream.Dispose()
    $sha.Dispose()
  }
  if ($actualHash -ne $cfg.sha256) { throw 'Archive checksum mismatch.' }
  Write-Diagnostic 'CHECKSUM_VERIFIED'
  $step = 'EXTRACTING_FILES'
  Write-Diagnostic $step
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  $suffix = [Guid]::NewGuid().ToString('N').Substring(0,12)
  $stage = Join-Path $parent.FullName ('.ta7ady-stage-' + $suffix)
  [IO.Directory]::CreateDirectory($stage) | Out-Null
  $stagePrefix = $stage.TrimEnd('\') + '\'
  $zip = [IO.Compression.ZipFile]::OpenRead($cfg.archive)
  try {
    $total = [int64]0
    $names = New-Object -TypeName 'System.Collections.Generic.HashSet[string]' -ArgumentList ([StringComparer]::OrdinalIgnoreCase)
    if ($zip.Entries.Count -gt 20000) { throw 'Too many archive entries.' }
    foreach ($entry in $zip.Entries) {
      $name = $entry.FullName.Replace('\','/')
      if ($name.StartsWith('/') -or $name.Contains(':') -or $name -match '(^|/)\.\.?(/|$)' -or $name -match '[<>|?*"]') { throw 'Unsafe archive path.' }
      foreach ($segment in $name.TrimEnd('/').Split('/')) {
        if ([string]::IsNullOrEmpty($segment) -or $segment.EndsWith('.') -or $segment.EndsWith(' ') -or $segment -match '^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(\.|$)' -or $segment -match '[\x00-\x1f]') { throw 'Invalid Windows archive filename.' }
      }
      $target = [IO.Path]::GetFullPath((Join-Path $stage $name))
      if (-not $target.StartsWith($stagePrefix,[StringComparison]::OrdinalIgnoreCase)) { throw 'Archive path escapes staging folder.' }
      if (-not $names.Add($target.TrimEnd('\'))) { throw 'Duplicate archive path.' }
      if ((($entry.ExternalAttributes -shr 16) -band 0xF000) -eq 0xA000 -or ($entry.ExternalAttributes -band 0x400)) { throw 'Archive contains a link.' }
      $total += $entry.Length
      if ($total -gt 3221225472) { throw 'Archive exceeds expanded size limit.' }
      if ($name.EndsWith('/')) { [IO.Directory]::CreateDirectory($target) | Out-Null; continue }
      [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($target)) | Out-Null
      [IO.Compression.ZipFileExtensions]::ExtractToFile($entry,$target,$false)
    }
  } finally { $zip.Dispose() }
  $apps = @(Get-ChildItem -LiteralPath $stage -Filter 'Ta7ady ElGeel.exe' -Recurse -File)
  if ($apps.Count -ne 1) { throw 'Expected one portable executable.' }
  $newRoot = $apps[0].Directory.FullName
  if ($newRoot -ne $stage -and $apps[0].Directory.Parent.FullName -ne $stage) { throw 'Unexpected archive structure.' }
  foreach ($required in @('resources\app.asar','icudtl.dat','ffmpeg.dll','chrome_100_percent.pak')) {
    if (-not (Test-Path -LiteralPath (Join-Path $newRoot $required) -PathType Leaf)) { throw 'Incomplete portable archive.' }
  }
  foreach ($forbidden in @('resources\ta7ady-installed.flag','Uninstall Ta7ady ElGeel.exe')) {
    if (Test-Path -LiteralPath (Join-Path $newRoot $forbidden)) { throw 'Archive is not a portable package.' }
  }
  Write-Diagnostic 'FILES_EXTRACTED'
  $step = 'REPLACING_FILES'
  Write-Diagnostic $step
  # Never silently launch a sibling copy: old shortcuts must still work.
  # Only names shipped by the verified application are replaced. Preserve other
  # root entries (documents, ZIPs, shortcuts, logs, etc.) at their exact path.
  if (-not (Test-Path -LiteralPath (Join-Path $root 'resources\app.asar') -PathType Leaf)) { throw 'Not an extracted game directory.' }
  $dataPath = [IO.Path]::GetFullPath($cfg.userData)
  $entries = @(Get-ChildItem -LiteralPath $newRoot -Force)
  foreach ($entry in $entries) {
    $target = Join-Path $root $entry.Name
    if ($dataPath.Equals($target,[StringComparison]::OrdinalIgnoreCase) -or $dataPath.StartsWith($target.TrimEnd('\')+'\',[StringComparison]::OrdinalIgnoreCase)) { throw 'Application data overlaps a runtime entry.' }
    if (Test-Path -LiteralPath $target) {
      $old = Get-Item -LiteralPath $target -Force
      if (($old.Attributes -band [IO.FileAttributes]::ReparsePoint) -or ($old.PSIsContainer -ne $entry.PSIsContainer)) { throw 'Unsafe existing runtime entry.' }
    }
  }
  $backup = $root + '.backup-' + $suffix
  [IO.Directory]::CreateDirectory($backup) | Out-Null
  # Move each existing runtime entry rather than the entire directory, which
  # may be held open by Explorer or contain files that belong to the user.
  # Put the executable last, so ordinary launch cannot start a partially copied app.
  $entries = @($entries | Sort-Object @{Expression={if ($_.Name -eq 'Ta7ady ElGeel.exe') { 1 } else { 0 }}})
  function Move-Entry([string]$from, [string]$to) {
    for ($attempt=0; $attempt -lt 20; $attempt++) {
      try {
        if ([IO.Directory]::Exists($from)) { [IO.Directory]::Move($from,$to) }
        else { [IO.File]::Move($from,$to) }
        return
      } catch {
        if ($attempt -eq 19) { throw }
        Start-Sleep -Milliseconds 250
      }
    }
  }
  # First remove the old executable so it cannot start during the swap.
  $oldOrder = @($entries | Sort-Object @{Expression={if ($_.Name -eq 'Ta7ady ElGeel.exe') { 0 } else { 1 }}})
  foreach ($entry in $oldOrder) {
    $target = Join-Path $root $entry.Name
    if (Test-Path -LiteralPath $target) {
      Move-Entry $target (Join-Path $backup $entry.Name)
      $movedOld.Add($entry.Name)
    }
  }
  foreach ($entry in $entries) {
    Move-Entry $entry.FullName (Join-Path $root $entry.Name)
    $movedNew.Add($entry.Name)
  }
  Write-Diagnostic 'FILES_REPLACED'
  $step = 'RESTARTING_GAME'
  Write-Diagnostic $step
  Start-Process -FilePath $cfg.exe -WorkingDirectory $root -ErrorAction Stop
  Write-Diagnostic 'GAME_RESTARTED'
  try {
    [IO.Directory]::CreateDirectory($cfg.userData) | Out-Null
    [IO.File]::AppendAllText((Join-Path $cfg.userData 'portable-update.log'), ([DateTime]::UtcNow.ToString('o') + ' Applied v' + $cfg.version + ' at ' + $root + [Environment]::NewLine))
  } catch {}
  if ($null -ne $stage -and (Test-Path -LiteralPath $stage)) { Remove-Item -LiteralPath $stage -Recurse -Force -ErrorAction SilentlyContinue }
  Remove-Item -LiteralPath $cfg.archive -Force -ErrorAction SilentlyContinue
} catch {
  $failure = $_.Exception.Message
  try {
    if ($movedNew.Count -gt 0) {
      $failed = $root + '.failed-' + $suffix
      [IO.Directory]::CreateDirectory($failed) | Out-Null
      foreach ($name in $movedNew) { Move-Entry (Join-Path $root $name) (Join-Path $failed $name) }
    }
    foreach ($name in $movedOld) { Move-Entry (Join-Path $backup $name) (Join-Path $root $name) }
  } catch { $rollbackOk = $false; $failure += ' Rollback failed; original files remain at ' + $backup }
  try {
    [IO.Directory]::CreateDirectory($cfg.userData) | Out-Null
    [IO.File]::AppendAllText((Join-Path $cfg.userData 'portable-update.log'), ([DateTime]::UtcNow.ToString('o') + ' ' + $failure + [Environment]::NewLine))
  } catch {}
  Write-Diagnostic $step $failure
  # Do not leave a blocking dialog in a detached helper or headless test.
  [Console]::Error.WriteLine('Portable update failed: ' + $failure)
  if ([Environment]::UserInteractive -and $env:TA7ADY_UPDATE_TEST -ne '1') {
    try {
      $shell = New-Object -ComObject WScript.Shell
      $shell.Popup('Portable update failed. '+$failure,8,'Ta7ady ElGeel',16) | Out-Null
    } catch {}
  }
  if ($mayRestart -and $rollbackOk -and (Test-Path -LiteralPath $cfg.exe -PathType Leaf)) {
    Start-Process -FilePath $cfg.exe -WorkingDirectory $root -ErrorAction SilentlyContinue
  }
  exit 1
}
`;

export function portableUpdateCommand(request: PortableRequest, systemRoot = process.env.SystemRoot): { file: string; args: string[] } {
  if (!systemRoot || !path.win32.isAbsolute(systemRoot) ||
      !/^[a-f0-9]{64}$/.test(request.sha256) || !/^\d+\.\d+\.\d+$/.test(request.version) ||
      !Number.isSafeInteger(request.parentPid) || request.parentPid <= 0 ||
      ![request.exe, request.archive, request.userData].every(p => path.win32.isAbsolute(p)) ||
      path.win32.basename(request.exe) !== 'Ta7ady ElGeel.exe' ||
      !request.archive.toLowerCase().endsWith('-portable.zip')) throw new Error('Invalid portable update request');
  // JSON is base64-encoded as data, so quotes/Unicode in paths cannot inject PowerShell.
  const payload = Buffer.from(JSON.stringify(request), 'utf8').toString('base64');
  const prefix = "$cfg = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('" + payload + "')) | ConvertFrom-Json\n";
  const encoded = Buffer.from(prefix + SCRIPT, 'utf16le').toString('base64');
  return { file: path.win32.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
    args: ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', encoded] };
}
