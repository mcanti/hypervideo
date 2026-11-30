import { Router, raw } from 'express';
import fs from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { studioRead, studioWrite, projectDir, assetFile, now, isLinkAsset } from '../services/studio-store.js';
import { addYouTubeAsset, sourceSettings } from '../services/youtube-assets.js';
import { downloadMedia, MAX_MEDIA_BYTES } from '../services/media-import.js';
import { addAsset, importStockAsset } from '../services/project-assets.js';
import { deleteVersion } from '../services/version-pipeline.js';
import { duplicateProject } from '../services/project-duplicate.js';
import { readSettings } from '../services/settings-store.js';
import { exportProject, importProjectFile, receiveArchive, importLegacyHistory, TRANSFER_MIME } from '../services/project-transfer.js';

const router = Router();
const wrap = fn => (req, res, next) => Promise.resolve(fn(req, res)).catch(next);
const validId = id => /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id);
const cleanName = value => typeof value === 'string' ? value.trim().slice(0, 200) : '';
const projectIn = (data, id) => validId(id) && data.projects.find(p => p.id === id);
const publicAsset = a => { const { storagePath, ...asset } = a; return { ...asset, url: isLinkAsset(a) ? a.youtube.url : `/api/projects/${a.projectId}/assets/${a.id}/file` }; };
const projectExists = (data, req, res) => { const p = projectIn(data, req.params.projectId); if (!p) res.status(404).json({ error: 'Project not found' }); return p; };

router.get('/', wrap(async (_req, res) => {
  res.json(await studioRead(data => data.projects.sort((a,b) => b.updatedAt.localeCompare(a.updatedAt))));
}));
router.post('/', wrap(async (req, res) => {
  const name = cleanName(req.body?.name);
  if (!name) return res.status(400).json({ error: 'Project name is required' });
  const { defaults } = await readSettings();
  const project = await studioWrite(data => {
    const timestamp = now(); const p = { id: randomUUID(), name, archived: false, brief: '', settings: { ...defaults }, createdAt: timestamp, updatedAt: timestamp };
    data.projects.push(p); return p;
  });
  res.status(201).json(project);
}));
// Backups use an explicit media type so the JSON parser does not consume large uploads.
router.post('/import-legacy', wrap(async (_req,res) => res.json(await importLegacyHistory())));
router.post('/import', wrap(async (req,res) => {
  if (!req.is(TRANSFER_MIME)) return res.status(400).json({error:'Project archive is required.'});
  const {file}=await receiveArchive(req);
  try { res.status(201).json(await importProjectFile(file)); }
  finally { await fs.rm(file,{force:true}); }
}));
router.get('/:projectId/export', wrap(async (req,res) => {
  const archive=await exportProject(req.params.projectId);
  res.set('Content-Type',TRANSFER_MIME);
  res.set('Content-Length',String(archive.size));
  res.set('Content-Disposition',`attachment; filename="www2video-${req.params.projectId}.www2video"`);
  try { await pipeline(createReadStream(archive.path),res); }
  catch (err) { console.warn('[export] download interrupted:', err.message); }
  finally { await fs.rm(archive.path,{force:true}); }
}));
router.get('/:projectId', wrap(async (req, res) => {
  const result = await studioRead(data => {
    const project = projectIn(data, req.params.projectId);
    return project && { ...project, assets: data.assets.filter(a => a.projectId === project.id).map(publicAsset), versions: data.versions.filter(v => v.projectId === project.id).sort((a,b) => b.createdAt.localeCompare(a.createdAt)) };
  });
  if (!result) return res.status(404).json({ error: 'Project not found' });
  res.json(result);
}));
router.patch('/:projectId', wrap(async (req, res) => {
  const { name, archived, brief, settings } = req.body || {};
  if ((name !== undefined && !cleanName(name)) || (archived !== undefined && typeof archived !== 'boolean') || (brief !== undefined && (typeof brief !== 'string' || brief.length > 100000)) || (settings !== undefined && (!settings || typeof settings !== 'object' || Array.isArray(settings)))) return res.status(400).json({ error: 'Invalid project fields' });
  const project = await studioWrite(data => {
    const p = projectIn(data, req.params.projectId); if (!p) return null;
    if (name !== undefined) p.name = cleanName(name);
    if (archived !== undefined) p.archived = archived;
    if (brief !== undefined) p.brief = brief;
    if (settings !== undefined) p.settings = settings;
    p.updatedAt = now(); return p;
  });
  if (!project) return res.status(404).json({ error: 'Project not found' });
  res.json(project);
}));
router.post('/:projectId/duplicate', wrap(async (req, res) => {
  const copy = await duplicateProject(req.params.projectId, cleanName(req.body?.name));
  if (!copy) return res.status(404).json({error:'Project not found'});
  res.status(201).json(copy);
}));
router.delete('/:projectId', wrap(async (req, res) => {
  const removed = await studioWrite(data => {
    if (!projectIn(data, req.params.projectId)) return false;
    data.projects = data.projects.filter(p => p.id !== req.params.projectId);
    data.assets = data.assets.filter(a => a.projectId !== req.params.projectId);
    data.versions = data.versions.filter(v => v.projectId !== req.params.projectId);
    return true;
  });
  if (!removed) return res.status(404).json({ error: 'Project not found' });
  await fs.rm(projectDir(req.params.projectId), { recursive: true, force: true });
  res.json({ ok: true });
}));

router.post('/:projectId/assets/upload', raw({ type: 'application/octet-stream', limit: MAX_MEDIA_BYTES }), wrap(async (req, res) => {
  if (!Buffer.isBuffer(req.body) || !req.body.length) return res.status(400).json({ error: 'Send media as application/octet-stream' });
  res.status(201).json(publicAsset(await addAsset(req.params.projectId, req.query.name, req.body)));
}));
router.post('/:projectId/assets/import', wrap(async (req, res) => {
  if (!await studioRead(data => !!projectIn(data, req.params.projectId))) return res.status(404).json({ error: 'Project not found' });
  if (typeof req.body?.url !== 'string' || req.body.url.length > 2048) return res.status(400).json({ error: 'A valid URL is required' });
  try {
    const buffer = await downloadMedia(req.body.url);
    res.status(201).json(publicAsset(await addAsset(req.params.projectId, req.body.name, buffer, req.body.url)));
  } catch (err) { res.status(err.status || 400).json({ error: err.message }); }
}));
router.post('/:projectId/assets/youtube', wrap(async (req, res) => {
  const { asset, created } = await addYouTubeAsset(req.params.projectId, req.body?.url, req.body?.settings);
  res.status(created ? 201 : 200).json(publicAsset(asset));
}));
router.post('/:projectId/assets/stock', wrap(async (req, res) => {
  const { asset, created } = await importStockAsset(req.params.projectId, req.body || {});
  res.status(created ? 201 : 200).json(publicAsset(asset));
}));
router.get('/:projectId/assets', wrap(async (req,res) => {
  const result = await studioRead(data => projectIn(data, req.params.projectId) ? data.assets.filter(a => a.projectId === req.params.projectId).map(publicAsset) : null);
  if (!result) return res.status(404).json({error:'Project not found'}); res.json(result);
}));
router.get('/:projectId/assets/:assetId/file', wrap(async (req, res) => {
  const asset = await studioRead(data => projectIn(data, req.params.projectId) && data.assets.find(a => a.id === req.params.assetId && a.projectId === req.params.projectId));
  if (!asset || isLinkAsset(asset)) return res.status(404).json({ error: 'Asset not found' });
  res.set({ 'Content-Type': asset.mime, 'X-Content-Type-Options': 'nosniff' });
  res.sendFile(assetFile(asset.projectId, asset.id));
}));
router.patch('/:projectId/assets/:assetId', wrap(async (req, res) => {
  const name = cleanName(req.body?.name), choices = req.body?.youtube;
  if (!name && choices === undefined) return res.status(400).json({ error: 'Asset name is required' });
  const settings = choices === undefined ? null : sourceSettings(choices);
  const asset = await studioWrite(data => {
    if (!projectIn(data, req.params.projectId)) return null;
    const item = data.assets.find(a => a.id === req.params.assetId && a.projectId === req.params.projectId); if (!item || (settings && !isLinkAsset(item))) return null;
    if (name) item.name = name;
    if (settings) Object.assign(item.youtube, settings);
    return publicAsset(item);
  });
  if (!asset) return res.status(404).json({ error: 'Asset not found' }); res.json(asset);
}));
router.delete('/:projectId/assets/:assetId', wrap(async (req, res) => {
  const removed = await studioWrite(data => {
    if (!projectIn(data, req.params.projectId)) return false;
    const index = data.assets.findIndex(a => a.id === req.params.assetId && a.projectId === req.params.projectId);
    if (index < 0) return false; data.assets.splice(index, 1); return true;
  });
  if (!removed) return res.status(404).json({ error: 'Asset not found' });
  await fs.rm(assetFile(req.params.projectId, req.params.assetId), { force: true }); res.json({ ok: true });
}));

// A version stores a snapshot, including copies of each referenced asset. It is
// immutable through this API; future adjustments create children instead.
router.post('/:projectId/versions', wrap(async (req, res) => {
  const { prompt, parentId = null, assetIds = [], settings = {}, videoId = null, instruction = '' } = req.body || {};
  if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 100000 || !Array.isArray(assetIds) || assetIds.length > 100 || new Set(assetIds).size !== assetIds.length || !settings || typeof settings !== 'object' || Array.isArray(settings) || typeof instruction !== 'string' || instruction.length > 100000 || (videoId !== null && !validId(videoId))) return res.status(400).json({ error: 'Invalid version fields' });
  const result = await studioWrite(async data => {
    const project = projectIn(data, req.params.projectId); if (!project) return { error: 'Project not found', status: 404 };
    if (parentId !== null && !data.versions.some(v => v.id === parentId && v.projectId === project.id)) return { error: 'Parent version not found', status: 404 };
    const assets = assetIds.map(id => data.assets.find(a => a.id === id && a.projectId === project.id));
    if (assets.some(a => !a)) return { error: 'Referenced asset not found', status: 400 };
    const id = randomUUID(); const snapshotDir = path.join(projectDir(project.id), 'versions', id, 'assets');
    try {
      const files = assets.filter(a => !isLinkAsset(a));
      if (files.length) await fs.mkdir(snapshotDir, { recursive: true });
      for (const asset of files) await fs.copyFile(assetFile(project.id, asset.id), path.join(snapshotDir, asset.id));
    } catch (err) { await fs.rm(path.dirname(snapshotDir), { recursive: true, force: true }); throw err; }
    const version = { id, projectId: project.id, parentId, prompt, instruction, settings, videoId, assets: assets.filter(a => !isLinkAsset(a)).map(a => ({ id: a.id, name: a.name, mime: a.mime, kind: a.kind, size: a.size })), createdAt: now() };
    data.versions.push(version); project.updatedAt = now(); return { version };
  });
  if (result.error) return res.status(result.status).json({ error: result.error }); res.status(201).json(result.version);
}));
router.delete('/:projectId/versions/:versionId', wrap(async (req, res) => {
  await deleteVersion(req.params.projectId, req.params.versionId);
  res.json({ ok: true });
}));
router.get('/:projectId/versions', wrap(async (req, res) => {
  const result = await studioRead(data => projectIn(data, req.params.projectId) ? data.versions.filter(v => v.projectId === req.params.projectId).sort((a,b) => b.createdAt.localeCompare(a.createdAt)) : null);
  if (!result) return res.status(404).json({error:'Project not found'}); res.json(result);
}));
router.get('/:projectId/versions/:versionId/assets/:assetId', wrap(async (req, res) => {
  const asset = await studioRead(data => data.versions.find(v => v.projectId === req.params.projectId && v.id === req.params.versionId)?.assets.find(a => a.id === req.params.assetId));
  if (!asset || !validId(req.params.projectId) || !validId(req.params.versionId) || !validId(req.params.assetId)) return res.status(404).json({error:'Asset not found'});
  res.set({ 'Content-Type': asset.mime, 'X-Content-Type-Options': 'nosniff' });
  res.sendFile(path.join(projectDir(req.params.projectId), 'versions', req.params.versionId, 'assets', req.params.assetId));
}));

// Errors from upload/import validation are client errors; unexpected errors go
// through the application error handler without leaking filesystem details.
router.use((err, _req, res, next) => { if (err.status && (err.status < 500 || err.expose)) return res.status(err.status).json({error: err.message}); next(err); });
export default router;
