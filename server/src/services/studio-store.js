import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { acquireFileLease } from './file-lease.js';

// Studio metadata and maintenance share the same interprocess lease. When
// both stores are needed, acquire studio before the video database.
export const studioRoot = () => path.resolve(process.env.STUDIO_DIR || '/app/server/data/studio');
let queue = Promise.resolve();
const empty = () => ({ schemaVersion: 1, projects: [], assets: [], versions: [] });
async function read() {
  try {
    const data = JSON.parse(await fs.readFile(path.join(studioRoot(), 'studio.json'), 'utf8'));
    if (!Array.isArray(data.projects) || !Array.isArray(data.assets) || !Array.isArray(data.versions)) throw new Error('Invalid studio database');
    return data;
  } catch (err) {
    if (err.code === 'ENOENT') return empty();
    throw err;
  }
}
export function studioRead(fn) {
  return queue.then(async () => {
    const release = await acquireFileLease(path.join(studioRoot(), 'studio.json'));
    try { return await fn(await read()); } finally { release(); }
  });
}
export function studioWrite(fn) {
  const operation = queue.then(async () => {
    const release = await acquireFileLease(path.join(studioRoot(), 'studio.json'));
    try {
    const data = await read();
    const result = await fn(data);
    await fs.mkdir(studioRoot(), { recursive: true });
    const target = path.join(studioRoot(), 'studio.json');
    const temp = `${target}.${randomUUID()}.tmp`;
    try {
      await fs.writeFile(temp, JSON.stringify(data), { flag: 'wx' });
      await fs.rename(temp, target);
    } finally { await fs.rm(temp, { force: true }); }
    return result;
    } finally { release(); }
  });
  queue = operation.catch(() => {});
  return operation;
}
/** A material that is only a link (a YouTube video to summarise): it has no file. */
export const isLinkAsset = asset => asset?.kind === 'youtube';
export function projectDir(projectId) { return path.join(studioRoot(), 'projects', projectId); }
export function assetFile(projectId, assetId) { return path.join(projectDir(projectId), 'assets', assetId); }
export const now = () => new Date().toISOString();
