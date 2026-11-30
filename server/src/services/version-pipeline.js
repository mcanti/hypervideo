import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { isLinkAsset, studioRead, studioWrite, projectDir, assetFile, now } from './studio-store.js';
import { getDb, saveAndClose } from './video-db.js';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const EXTENSIONS = { 'image/png':'.png', 'image/jpeg':'.jpg', 'image/gif':'.gif', 'image/webp':'.webp', 'video/mp4':'.mp4', 'video/webm':'.webm', 'audio/wav':'.wav', 'audio/ogg':'.ogg', 'audio/mpeg':'.mp3', 'audio/mp4':'.m4a' };
const problem = (status, message) => Object.assign(new Error(message), { status });
export const mediaPath = asset => `media/${asset.id}${EXTENSIONS[asset.mime] || ''}`;

/**
 * Give every version a permanent number, so deleting one does not rename the
 * others. Returns the highest number ever used in the project.
 */
function numberVersions(project, versions) {
  let highest = project.lastVersionNumber || 0;
  for (const version of [...versions].sort((a, b) => a.createdAt.localeCompare(b.createdAt))) {
    version.number ??= highest + 1;
    highest = Math.max(highest, version.number);
  }
  project.lastVersionNumber = highest;
  return highest;
}

/** Create a durable asset snapshot; child versions inherit the parent snapshot. */
export async function createPipelineVersion({ projectId, videoId, prompt, settings = {}, assetIds = [], parentId = null, instruction = '' }) {
  if (!uuid.test(projectId || '') || !uuid.test(videoId || '') || !Array.isArray(assetIds) || assetIds.length > 100 || assetIds.some(id => !uuid.test(id))) throw problem(400, 'Invalid project or asset IDs');
  return studioWrite(async data => {
    const project = data.projects.find(p => p.id === projectId);
    if (!project) throw problem(404, 'Project not found');
    const parent = parentId && data.versions.find(v => v.id === parentId && v.projectId === projectId);
    if (parentId && !parent) throw problem(404, 'Parent version not found');
    const inherited = parent?.assets || [];
    const assets = [...inherited];
    for (const id of new Set(assetIds)) {
      if (assets.some(a => a.id === id)) continue;
      const asset = data.assets.find(a => a.id === id && a.projectId === projectId);
      if (!asset) throw problem(400, 'Referenced asset not found');
      // A linked video has no file to keep; only the mention refers to it.
      if (!isLinkAsset(asset)) assets.push({id: asset.id, name: asset.name, mime: asset.mime, kind: asset.kind, size: asset.size});
    }
    // Every explicit mention must resolve to a snapshot asset, even if the client forgot an ID.
    const isLink = id => data.assets.some(a => a.id === id && a.projectId === projectId && isLinkAsset(a))
      // The parent's brief was checked when it was made; its link may have been removed since.
      || !!parent?.prompt.includes(`](${id})`);
    for (const match of `${prompt}\n${instruction}`.matchAll(/@\[[^\]]*\]\(([0-9a-f-]+)\)/gi)) {
      if (!assets.some(a => a.id === match[1]) && !isLink(match[1])) throw problem(400, 'A referenced asset is missing from the project');
    }
    const id = randomUUID();
    const dir = path.join(projectDir(projectId), 'versions', id, 'assets');
    try {
      if (assets.length) await fs.mkdir(dir, {recursive:true});
      for (const asset of assets) {
        const fromParent = inherited.some(a => a.id === asset.id);
        const source = fromParent ? path.join(projectDir(projectId), 'versions', parentId, 'assets', asset.id) : assetFile(projectId, asset.id);
        await fs.copyFile(source, path.join(dir, asset.id));
      }
    } catch (err) { await fs.rm(path.dirname(dir), {recursive:true, force:true}); throw err; }
    const number = numberVersions(project, data.versions.filter(v => v.projectId === projectId)) + 1;
    const version = { id, projectId, parentId, prompt, instruction, settings, videoId, assets, number, createdAt:now() };
    project.lastVersionNumber = number;
    data.versions.push(version); project.updatedAt = now();
    return version;
  });
}
/** Finish a version whose brief, settings or materials are decided by its job. */
export async function reviseVersion(version, { prompt, instruction, settings, assetIds = [] }) {
  return studioWrite(async data => {
    const stored = data.versions.find(v => v.id === version.id && v.projectId === version.projectId);
    if (!stored) throw problem(404, 'Version not found');
    const dir = path.join(projectDir(version.projectId), 'versions', version.id, 'assets');
    const assets = [...stored.assets];
    for (const id of new Set(assetIds)) {
      if (assets.some(a => a.id === id)) continue;
      const asset = data.assets.find(a => a.id === id && a.projectId === version.projectId);
      if (!asset) throw problem(400, 'Referenced asset not found');
      if (isLinkAsset(asset)) continue;
      await fs.mkdir(dir, {recursive:true});
      await fs.copyFile(assetFile(version.projectId, id), path.join(dir, id));
      assets.push({id: asset.id, name: asset.name, mime: asset.mime, kind: asset.kind, size: asset.size});
    }
    Object.assign(stored, { assets }, prompt === undefined ? {} : { prompt }, instruction === undefined ? {} : { instruction }, settings === undefined ? {} : { settings });
    return structuredClone(stored);
  });
}
export async function getPipelineVersion(projectId, versionId) {
  if (!uuid.test(projectId || '') || !uuid.test(versionId || '')) return null;
  return studioRead(data => data.versions.find(v => v.id === versionId && v.projectId === projectId) || null);
}
export async function discardPipelineVersion(version) {
  await studioWrite(data => { data.versions = data.versions.filter(v => v.id !== version.id || v.projectId !== version.projectId); });
  await fs.rm(path.join(projectDir(version.projectId), 'versions', version.id), { recursive:true, force:true });
}
/** Delete one version and its video files. Versions made from it stay usable. */
export async function deleteVersion(projectId, versionId) {
  const removed = await studioWrite(async data => {
    const project = data.projects.find(p => p.id === projectId);
    const version = project && data.versions.find(v => v.id === versionId && v.projectId === projectId);
    if (!version) throw problem(404, 'Versiunea nu a fost găsită.');
    const siblings = data.versions.filter(v => v.projectId === projectId);
    const children = siblings.filter(v => v.parentId === version.id);
    const db = await getDb();
    try {
      // A queued child still has to copy this composition.
      for (const item of [version, ...children]) {
        if (!item.videoId) continue;
        const statement = db.prepare('SELECT status FROM videos WHERE id = ?');
        let status;
        try { statement.bind([item.videoId]); if (statement.step()) status = statement.getAsObject().status; } finally { statement.free(); }
        if (status === 'generating' || status === 'rendering') throw problem(409, 'Așteaptă să se termine generarea sau randarea înainte de ștergere.');
      }
      if (version.videoId) db.run('DELETE FROM videos WHERE id = ?', [version.videoId]);
      await saveAndClose(db);
    } catch (err) { db.close(); throw err; }
    numberVersions(project, siblings);
    for (const child of children) child.parentId = version.parentId;
    data.versions = data.versions.filter(v => v !== version);
    project.updatedAt = now();
    return version;
  });
  await fs.rm(path.join(projectDir(removed.projectId), 'versions', removed.id), { recursive: true, force: true });
}
export async function materializeVersionAssets(version, workDir) {
  if (!version.assets.length) return [];
  await fs.mkdir(path.join(workDir, 'media'), {recursive:true});
  for (const asset of version.assets) await fs.copyFile(path.join(projectDir(version.projectId), 'versions', version.id, 'assets', asset.id), path.join(workDir, mediaPath(asset)));
  return version.assets.map(asset => ({ ...asset, path: mediaPath(asset) }));
}
export function resolveMentions(text, assets) {
  return text.replace(/@\[([^\]]*)\]\(([0-9a-f-]+)\)/gi, (match, name, id) => {
    const asset = assets.find(item => item.id === id);
    return asset ? `${name} (${mediaPath(asset)})` : match;
  });
}
