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
};

// All paths come from the trusted main process, not from the renderer or release notes.
// The verified ZIP is extracted into a new sibling staging directory. Original app
// files are kept as a backup. Unexpected content is never overwritten: if the user
// extracted into a shared folder, launch a new sibling portable copy instead.
const SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$root = [IO.Path]::GetFullPath([IO.Path]::GetDirectoryName($cfg.exe))
$parent = [IO.Directory]::GetParent($root)
$stage = $null
$backup = $null
$promoted = $false
$oldMoved = $false
$mayRestart = $false
try {
  if ($null -eq $parent -or [IO.Path]::GetFileName($cfg.exe) -ne 'Ta7ady ElGeel.exe') { throw 'Unsafe application directory.' }
  $running = Get-Process -Id ([int]$cfg.parentPid) -ErrorAction SilentlyContinue
  if ($null -ne $running) { if (-not $running.WaitForExit(90000)) { throw 'Game did not exit.' } }
  $mayRestart = $true
  if ((Get-Item -LiteralPath $root).Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Application directory is a link.' }
  if ((Get-Item -LiteralPath $parent.FullName).Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Parent directory is a link.' }
  if (Test-Path -LiteralPath (Join-Path $root 'resources\ta7ady-installed.flag')) { throw 'Installed copy must not use the portable updater.' }
  if (Test-Path -LiteralPath (Join-Path $root 'Uninstall Ta7ady ElGeel.exe')) { throw 'Installed copy must not use the portable updater.' }
  if ((Get-FileHash -LiteralPath $cfg.archive -Algorithm SHA256).Hash.ToLowerInvariant() -ne $cfg.sha256) { throw 'Archive checksum mismatch.' }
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
  # Do not move a shared user directory or application-local user data.
  $oldNames = @(Get-ChildItem -LiteralPath $root -Force | ForEach-Object { $_.Name })
  $newNames = @(Get-ChildItem -LiteralPath $newRoot -Force | ForEach-Object { $_.Name })
  $extras = @($oldNames | Where-Object { $_ -notin $newNames })
  $dataPath = [IO.Path]::GetFullPath($cfg.userData)
  $localData = $dataPath.Equals($root,[StringComparison]::OrdinalIgnoreCase) -or $dataPath.StartsWith($root.TrimEnd('\')+'\',[StringComparison]::OrdinalIgnoreCase)
  if ($extras.Count -eq 0 -and -not $localData -and (Test-Path -LiteralPath (Join-Path $root 'resources\app.asar') -PathType Leaf)) {
    $backup = $root + '.backup-' + $suffix
    [IO.Directory]::Move($root,$backup)
    $oldMoved = $true
    [IO.Directory]::Move($newRoot,$root)
    $promoted = $true
    $destination = $root
  } else {
    # Shared folders keep their exact contents. No setup, registry or shortcuts.
    $destination = Join-Path $parent.FullName ('Ta7ady-ElGeel-v' + $cfg.version + '-portable-' + $suffix)
    [IO.Directory]::Move($newRoot,$destination)
  }
  Start-Process -FilePath (Join-Path $destination 'Ta7ady ElGeel.exe') -WorkingDirectory $destination -ErrorAction Stop
  if ($null -ne $stage -and (Test-Path -LiteralPath $stage)) { Remove-Item -LiteralPath $stage -Recurse -Force -ErrorAction SilentlyContinue }
  Remove-Item -LiteralPath $cfg.archive -Force -ErrorAction SilentlyContinue
} catch {
  $failure = $_.Exception.Message
  try {
    if ($oldMoved) {
      if ($promoted -and (Test-Path -LiteralPath $root)) { [IO.Directory]::Move($root,$root+'.failed-'+$suffix) }
      if (-not (Test-Path -LiteralPath $root)) { [IO.Directory]::Move($backup,$root) }
    }
  } catch { $failure += ' Rollback failed; original files remain at ' + $backup }
  try {
    Add-Type -AssemblyName System.Windows.Forms
    [Windows.Forms.MessageBox]::Show('Portable update failed. '+$failure,'Ta7ady ElGeel') | Out-Null
  } catch {}
  if ($mayRestart -and (Test-Path -LiteralPath $cfg.exe -PathType Leaf)) {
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
