import fs from 'node:fs/promises';
import path from 'node:path';

export type UpdateDiagnostic = { version: string; sourceVersion: string; stage: string; error?: string };
const fileName = 'update-diagnostics.json';
const logName = 'update-diagnostics.log';

/** Local-only diagnostic record: no tokens, request headers or game data. */
export async function recordDiagnostic(userData: string, entry: UpdateDiagnostic): Promise<void> {
  try {
    await fs.mkdir(userData, { recursive: true });
    const record = { ...entry, time: new Date().toISOString() };
    await fs.appendFile(path.join(userData, logName), JSON.stringify(record) + '\n');
    await fs.writeFile(path.join(userData, fileName), JSON.stringify(record), 'utf8');
  } catch { /* Diagnostics never change the outcome of an update. */ }
}

export async function readDiagnostic(userData: string): Promise<UpdateDiagnostic | undefined> {
  try {
    const file = path.join(userData, fileName);
    if ((await fs.stat(file)).size > 16384) return;
    const data = JSON.parse((await fs.readFile(file, 'utf8')).replace(/^\uFEFF/, ''));
    if (!data || typeof data.stage !== 'string' || typeof data.version !== 'string' ||
      typeof data.sourceVersion !== 'string' || !/^\d+\.\d+\.\d+$/.test(data.version)) return;
    return { stage: data.stage.slice(0, 80), version: data.version, sourceVersion: data.sourceVersion,
      ...(typeof data.error === 'string' ? { error: data.error.slice(0, 2000) } : {}) };
  } catch { return; }
}
