/** Adding media to a project library, from uploads, links or stock services. */
import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { studioRead, studioWrite, assetFile, now } from './studio-store.js';
import { detectMedia, downloadMedia } from './media-import.js';
import { getStockItem, stockAssetName, stockCredit } from './stock-library.js';

const STOCK_EXTENSIONS = { 'video/mp4': '.mp4', 'video/webm': '.webm', 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'audio/mpeg': '.mp3', 'audio/wav': '.wav', 'audio/ogg': '.ogg', 'audio/mp4': '.m4a' };
const problem = (status, message) => Object.assign(new Error(message), { status, expose: true });

export async function addAsset(projectId, name, buffer, sourceUrl, details = {}) {
  const media = detectMedia(buffer);
  if (!media) throw problem(400, 'Unsupported or invalid media file');
  const id = randomUUID();
  return studioWrite(async data => {
    const project = data.projects.find(item => item.id === projectId);
    if (!project) throw problem(404, 'Project not found');
    const file = assetFile(projectId, id);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, buffer, { flag: 'wx' });
    const cleanName = typeof name === 'string' ? name.trim().slice(0, 200) : '';
    const asset = { id, projectId, name: cleanName || `Asset ${id.slice(0, 8)}`, ...media, size: buffer.length, sourceUrl: sourceUrl || null, createdAt: now(), ...details };
    data.assets.push(asset); project.updatedAt = now(); return asset;
  });
}

/** Copy a stock item into the project once; later requests return the same asset. */
export async function importStockAsset(projectId, { type, id, query }) {
  const found = await studioRead(data => data.projects.some(item => item.id === projectId)
    ? { asset: data.assets.find(a => a.projectId === projectId && a.stock?.type === type && a.stock?.id === id) } : null);
  if (!found) throw problem(404, 'Project not found');
  if (found.asset) return { asset: found.asset, created: false };
  const item = await getStockItem(type, id);
  let buffer;
  try { buffer = await downloadMedia(item.download); }
  catch (err) { throw problem(502, `Fișierul nu a putut fi descărcat: ${err.message}`); }
  const media = detectMedia(buffer);
  if (media?.kind !== type) throw problem(502, 'Fișierul primit nu are formatul așteptat.');
  const asset = await addAsset(projectId, stockAssetName(item, query, STOCK_EXTENSIONS[media.mime] || ''), buffer, item.pageUrl, { stock: stockCredit(item) });
  return { asset, created: true };
}
