/** Pure release validation. No renderer-controlled paths or URLs. */
export const RELEASE_REPOSITORY = 'RehamAbdelazime/ta7adyelgeel';
export const RELEASE_API = 'https://api.github.com/repos/' + RELEASE_REPOSITORY + '/releases/latest';
export const MAX_SETUP_BYTES = 1024 * 1024 * 1024;

export type UpdateDistribution = 'portable' | 'setup';

export type ReleaseCandidate = {
  distribution: UpdateDistribution;
  version: string;
  notes: string;
  url: string;
  name: string;
  size: number;
  sha256: string;
};

function versionParts(version: string): number[] | null {
  if (!/^(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})$/.test(version)) return null;
  return version.split('.').map(Number);
}

export function isNewerVersion(next: string, current: string): boolean {
  const a = versionParts(next), b = versionParts(current);
  if (!a || !b) return false;
  for (let i = 0; i < 3; i++) {
    if (a[i] !== b[i]) return a[i] > b[i];
  }
  return false;
}

export function parseRelease(value: unknown, current: string, distribution: UpdateDistribution): ReleaseCandidate | null {
  if (distribution !== 'portable' && distribution !== 'setup') throw new Error('Unknown update distribution');
  if (!value || typeof value !== 'object') throw new Error('Invalid release metadata');
  const release = value as Record<string, unknown>;
  if (release.draft !== false || release.prerelease !== false || typeof release.tag_name !== 'string') throw new Error('Invalid stable release');
  const version = release.tag_name.slice(1);
  if (!release.tag_name.startsWith('v') || !versionParts(version) || !versionParts(current)) throw new Error('Invalid version');
  if (!isNewerVersion(version, current)) return null;
  const name = 'Ta7ady-ElGeel-v' + version + '-win-x64-' + (distribution === 'portable' ? 'portable.zip' : 'setup.exe');
  const url = 'https://github.com/' + RELEASE_REPOSITORY + '/releases/download/v' + version + '/' + name;
  if (!Array.isArray(release.assets)) throw new Error('Missing release assets');
  const matches = release.assets.filter(a => a && a.name === name);
  if (matches.length !== 1) throw new Error('Missing or ambiguous installer');
  const asset = matches[0];
  if (asset.state !== 'uploaded' || asset.browser_download_url !== url || !Number.isSafeInteger(asset.size) ||
      asset.size < 1024 || asset.size > MAX_SETUP_BYTES || typeof asset.digest !== 'string' ||
      !/^sha256:[a-f0-9]{64}$/.test(asset.digest)) throw new Error('Installer integrity metadata is invalid');
  return { distribution, version, name, url, size: asset.size, sha256: asset.digest.slice(7), notes: typeof release.body === 'string' ? release.body.slice(0, 6000) : '' };
}

export function allowedDownloadUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && !u.username && !u.password && !u.port &&
      (u.hostname === 'github.com' || u.hostname === 'release-assets.githubusercontent.com' || u.hostname === 'objects.githubusercontent.com');
  } catch { return false; }
}
