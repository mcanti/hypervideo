import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { isLinkAsset, studioWrite, projectDir, assetFile, now } from './studio-store.js';
import { getDb, saveAndClose } from './video-db.js';

function findVideo(db, id) {
  const stmt = db.prepare('SELECT * FROM videos WHERE id = ?');
  try { stmt.bind([id]); return stmt.step() ? stmt.getAsObject() : null; } finally { stmt.free(); }
}

/** Clone every snapshot and video workspace. Asset IDs are scoped to projects,
 * so preserving them keeps mentions and relative media paths valid. */
export async function duplicateProject(projectId, name = '') {
  return studioWrite(async data => {
    const original = data.projects.find(p => p.id === projectId);
    if (!original) return null;
    const timestamp = now(), id = randomUUID();
    const copy = {...structuredClone(original), id, name:name || `${original.name} (copy)`, archived:false, createdAt:timestamp, updatedAt:timestamp};
    const assets = data.assets.filter(a=>a.projectId === projectId);
    const versions = data.versions.filter(v=>v.projectId === projectId);
    const versionIds = new Map(versions.map(v=>[v.id,randomUUID()]));
    const videoIds = new Map(versions.filter(v=>v.videoId).map(v=>[v.videoId,randomUUID()]));
    const db = await getDb();
    try {
      for (const asset of assets.filter(item => !isLinkAsset(item))) {
        const dest = assetFile(id,asset.id); await fs.mkdir(path.dirname(dest),{recursive:true});
        await fs.copyFile(assetFile(projectId,asset.id),dest);
      }
      for (const version of versions) {
        const dir = path.join(projectDir(id),'versions',versionIds.get(version.id));
        for (const asset of version.assets) {
          const dest = path.join(dir,'assets',asset.id); await fs.mkdir(path.dirname(dest),{recursive:true});
          await fs.copyFile(path.join(projectDir(projectId),'versions',version.id,'assets',asset.id),dest);
        }
        if (!version.videoId) continue;
        const video = findVideo(db,version.videoId);
        if (!video || !['ready','composition_ready','failed'].includes(video.status)) throw Object.assign(new Error('Wait for project operations to finish before duplicating.'),{status:409});
        let composition = null, render = null, tts = null;
        if (video.composition_path) {
          composition = path.join(dir,'composition'); await fs.mkdir(dir,{recursive:true});
          await fs.cp(video.composition_path,composition,{recursive:true,errorOnExist:true});
          if (video.tts_path) {
            const rel = path.relative(video.composition_path,video.tts_path);
            if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) tts = path.join(composition,rel);
            else { tts = path.join(composition,'audio','copied-narration.wav'); await fs.mkdir(path.dirname(tts),{recursive:true}); await fs.copyFile(video.tts_path,tts); }
          }
        }
        if (video.render_path) { await fs.mkdir(dir,{recursive:true}); render = path.join(dir,'render.mp4'); await fs.copyFile(video.render_path,render); }
        db.run(`INSERT INTO videos (id,prompt,status,progress,quality,composition_path,render_path,tts_path,image_paths,source_url,brand_colors,error,created_at,updated_at,debug_info,tts_text,tts_voice,logo_path) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          [videoIds.get(version.videoId),video.prompt,video.status,video.progress,video.quality,composition,render,tts,video.image_paths,video.source_url,video.brand_colors,video.error,video.created_at,timestamp,video.debug_info,video.tts_text,video.tts_voice,video.logo_path]);
      }
      await saveAndClose(db);
      data.projects.push(copy);
      data.assets.push(...assets.map(a=>({...a,projectId:id})));
      data.versions.push(...versions.map(v=>({...v,id:versionIds.get(v.id),projectId:id,videoId:v.videoId ? videoIds.get(v.videoId) : null,parentId:v.parentId ? versionIds.get(v.parentId) : null})));
      return copy;
    } catch (err) { db.close(); await fs.rm(projectDir(id),{recursive:true,force:true}); throw err; }
  });
}
