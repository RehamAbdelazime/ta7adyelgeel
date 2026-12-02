import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';

const LOG_LIMIT = 64 * 1024;
const MAX_AGE = 24 * 60 * 60 * 1000;

/** A receipt from the existing portable helper is valid only for the exact
 * running version and executable directory, and is claimed once. */
export async function claimAppliedPortableUpdate(userData: string, exe: string, version: string, now = Date.now()): Promise<string | undefined> {
  if (!/^\d+\.\d+\.\d+$/.test(version) || !path.win32.isAbsolute(exe)) return;
  try {
    const log = await fs.open(path.join(userData, 'portable-update.log'), 'r');
    let content: string;
    try {
      const { size } = await log.stat();
      const buffer = Buffer.alloc(Math.min(size, LOG_LIMIT));
      const { bytesRead } = await log.read(buffer, 0, buffer.length, Math.max(0, size - LOG_LIMIT));
      content = buffer.subarray(0, bytesRead).toString('utf8');
    } finally { await log.close(); }
    const canonical = async (directory: string) => path.win32.normalize(await fs.realpath(directory).catch(() => directory)).toLowerCase();
    const root = await canonical(path.win32.dirname(exe));
    const line = content.replace(/^\uFEFF/, '').split(/\r?\n/).map(s => s.trim()).filter(Boolean).at(-1);
    if (!line) return;
    const match = /^(\S+) Applied v(\d+\.\d+\.\d+) at (.+)$/.exec(line);
    if (!match || match[2] !== version || await canonical(match[3]) !== root) return;
    const timestamp = Date.parse(match[1].replace(/\.(\d{3})\d+(?=Z$)/, '.$1'));
    if (!Number.isFinite(timestamp) || timestamp > now + 60_000 || now - timestamp > MAX_AGE) return;
    // The helper wrote its success log after launching the replacement executable.
    // Exclusive creation prevents a second notification on later launches.
    const key = createHash('sha256').update(root + '\0' + version + '\0' + match[1]).digest('hex');
    const marker = await fs.open(path.join(userData, 'update-shown-' + key + '.flag'), 'wx');
    await marker.close();
    return version;
  } catch { return; }
}
