import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { studioRead, studioWrite, studioRoot, projectDir, now } from './studio-store.js';
import { getDb, saveAndClose } from './video-db.js';
import { detectMedia } from './media-import.js';
import { stockCredit } from './stock-library.js';

const siteOrigin = site => typeof site?.host === 'string' && /^https?:\/\//i.test(site.pageUrl || '') ? {host:site.host.slice(0,200),pageUrl:site.pageUrl.slice(0,2048)} : null;

export const TRANSFER_LIMIT = 100 * 1024 * 1024;
export const TRANSFER_MIME = 'application/vnd.www2video.project+json';
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const problem = (status, message) => Object.assign(new Error(message), {status});
const videoFields = ['prompt','status','progress','quality','source_url','brand_colors','error','created_at','updated_at','tts_text','tts_voice'];
function rows(db, sql, args=[]) { const s=db.prepare(sql); try { s.bind(args); const out=[]; while(s.step()) out.push(s.getAsObject()); return out; } finally {s.free();} }
const safePath = p => typeof p === 'string' && p.length <= 1024 && !p.includes('\\') && !p.includes('\0') && !path.posix.isAbsolute(p) && p.split('/').every(part=>part && part !== '.' && part !== '..');
const safeId = id => typeof id === 'string' && uuid.test(id);
const pickVideo = video => Object.fromEntries(videoFields.map(key=>[key,video[key] ?? null]));

async function filesIn(dir, prefix, out, budget) {
  let entries;
  try { entries=await fs.readdir(dir,{withFileTypes:true}); } catch(err) { if(err.code==='ENOENT') return; throw err; }
  for (const entry of entries) {
    const source=path.join(dir,entry.name), target=`${prefix}/${entry.name}`;
    if (!safePath(target)) throw problem(400,'Project contains an invalid file path.');
    if (entry.isSymbolicLink()) throw problem(400,'Project contains a symbolic link.');
    if (entry.isDirectory()) await filesIn(source,target,out,budget);
    else if (entry.isFile()) await addFile(source,target,out,budget);
    else throw problem(400,'Unsupported project file.');
  }
}
async function addFile(source,target,out,budget) {
  if (Object.hasOwn(out,target)) throw problem(400,'Duplicate project file.');
  const info=await fs.lstat(source);
  if (!info.isFile() || info.isSymbolicLink()) throw problem(400,'Unsupported project file.');
  budget.size += info.size;
  budget.count = (budget.count || 0) + 1;
  if (budget.size>TRANSFER_LIMIT || budget.count>10000) throw problem(413,'Project backup exceeds the limit.');
  out[target]=(await fs.readFile(source)).toString('base64');
}

export async function exportProject(projectId) {
  if (!safeId(projectId)) throw problem(404,'Project not found.');
  const snapshot=await studioRead(data=>{
    const project=data.projects.find(p=>p.id===projectId);
    return project && structuredClone({project,assets:data.assets.filter(a=>a.projectId===projectId),versions:data.versions.filter(v=>v.projectId===projectId)});
  });
  if (!snapshot) throw problem(404,'Project not found.');
  const db=await getDb();
  try {
    const files={}, budget={size:0}, videos={};
    await filesIn(path.join(projectDir(projectId),'assets'),'assets',files,budget);
    for (const version of snapshot.versions) {
      if (!safeId(version.id) || !Array.isArray(version.assets)) throw problem(400,'Invalid project version.');
      const root=`versions/${version.id}`;
      await filesIn(path.join(projectDir(projectId),'versions',version.id,'assets'),`${root}/assets`,files,budget);
      if (!version.videoId) continue;
      const video=rows(db,'SELECT * FROM videos WHERE id = ?',[version.videoId])[0];
      if (!video || !['ready','composition_ready','failed'].includes(video.status)) throw problem(409,'Wait for project operations to finish before exporting.');
      const entry=pickVideo(video); entry.id=version.videoId;
      if (video.composition_path) {
        await filesIn(video.composition_path,`${root}/composition`,files,budget);
        if (!files[`${root}/composition/index.html`]) throw problem(409,'A composition is missing.');
        entry.composition=true;
        if (video.tts_path) {
          const relative=path.relative(video.composition_path,video.tts_path).split(path.sep).join('/');
          if (safePath(relative) && Object.hasOwn(files,`${root}/composition/${relative}`)) entry.tts=relative;
          else { entry.tts='audio/exported-narration'; await addFile(video.tts_path,`${root}/composition/${entry.tts}`,files,budget); }
        }
      }
      if (video.render_path) { await addFile(video.render_path,`${root}/render.mp4`,files,budget); entry.render=true; }
      videos[version.id]=entry;
    }
    return {format:'www2video-project',version:1,project:snapshot.project,assets:snapshot.assets,versions:snapshot.versions,videos,files};
  } finally {db.close();}
}

function validateArchive(archive) {
  if (!archive || archive.format!=='www2video-project' || archive.version!==1 || !archive.project || typeof archive.project.name!=='string' || archive.project.name.length>200 || !Array.isArray(archive.assets) || !Array.isArray(archive.versions) || !archive.videos || !archive.files || Array.isArray(archive.files) || typeof archive.files!=='object' || archive.assets.length>1000 || archive.versions.length>1000) throw problem(400,'Invalid project archive.');
  const assetIds=new Set(), versionIds=new Set(), videoIds=new Set();
  for (const asset of archive.assets) {
    if (!safeId(asset.id) || assetIds.has(asset.id) || typeof asset.name!=='string' || asset.name.length>200 || !['image','video','audio'].includes(asset.kind) || !/^[-\w.+]+\/[-\w.+]+$/.test(asset.mime || '')) throw problem(400,'Invalid archive asset.');
    assetIds.add(asset.id);
  }
  for (const version of archive.versions) {
    if (!safeId(version.id) || versionIds.has(version.id) || typeof version.prompt!=='string' || version.prompt.length>100000 || !Array.isArray(version.assets) || version.assets.length>100 || version.assets.some(a=>!safeId(a.id) || typeof a.name!=='string' || !['image','video','audio'].includes(a.kind) || !/^[-\w.+]+\/[-\w.+]+$/.test(a.mime || '')) || (version.videoId && videoIds.has(version.videoId))) throw problem(400,'Invalid archive version.');
    versionIds.add(version.id);
    if(version.videoId) videoIds.add(version.videoId);
  }
  for (const version of archive.versions) if ((version.parentId && !versionIds.has(version.parentId)) || (version.videoId && (!safeId(version.videoId) || !archive.videos[version.id]))) throw problem(400,'Invalid archive version relationship.');
  const fileEntries=Object.entries(archive.files); if (fileEntries.length>10000) throw problem(413,'Too many archive files.');
  let bytes=0;
  for (const [file,encoded] of fileEntries) {
    if (!safePath(file) || !/^(?:assets\/|versions\/)/.test(file) || typeof encoded!=='string' || encoded.length%4!==0 || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(encoded)) throw problem(400,'Invalid archive file.');
    bytes += encoded.length * 3 / 4; if (bytes>TRANSFER_LIMIT) throw problem(413,'Project backup exceeds the limit.');
    const parts=file.split('/');
    if (parts[0]==='assets' && (parts.length!==2 || !assetIds.has(parts[1]))) throw problem(400,'Invalid asset path.');
    if (parts[0]==='versions' && (!versionIds.has(parts[1]) || !['assets','composition','render.mp4'].includes(parts[2]) || (parts[2]==='render.mp4' ? parts.length!==3 : parts.length<4))) throw problem(400,'Invalid version path.');
    if (parts[0]==='versions' && parts[2]==='assets' && (parts.length!==4 || !archive.versions.find(v=>v.id===parts[1]).assets.some(a=>a.id===parts[3]))) throw problem(400,'Invalid snapshot path.');
  }
  for (const asset of archive.assets) {
    const encoded=archive.files[`assets/${asset.id}`]; if (!encoded) throw problem(400,'Asset file missing.');
    const type=detectMedia(Buffer.from(encoded,'base64')); if (!type || type.mime!==asset.mime || type.kind!==asset.kind) throw problem(400,'Asset content does not match its type.');
  }
  for (const version of archive.versions) {
    for (const asset of version.assets) {
      const encoded=archive.files[`versions/${version.id}/assets/${asset.id}`]; if (!encoded) throw problem(400,'Snapshot file missing.');
      const type=detectMedia(Buffer.from(encoded,'base64')); if (!type || type.mime!==asset.mime || type.kind!==asset.kind) throw problem(400,'Snapshot content does not match its type.');
    }
    const video=archive.videos[version.id];
    if (!video) continue;
    if (!['ready','composition_ready','failed'].includes(video.status) || typeof video.prompt!=='string' || video.prompt.length>100000 || (video.status==='composition_ready' && !video.composition) || (video.status==='ready' && !video.render) || (video.tts && (!safePath(video.tts) || !Object.hasOwn(archive.files,`versions/${version.id}/composition/${video.tts}`))) || (video.composition && !Object.hasOwn(archive.files,`versions/${version.id}/composition/index.html`)) || (video.render && !Object.hasOwn(archive.files,`versions/${version.id}/render.mp4`))) throw problem(400,'Invalid video artifact.');
  }
  return archive;
}

export async function importProject(archive) {
  validateArchive(archive);
  const projectId=randomUUID(), versionIds=new Map(archive.versions.map(v=>[v.id,randomUUID()])), videoIds=new Map(archive.versions.filter(v=>v.videoId).map(v=>[v.id,randomUUID()]));
  const staging=path.join(studioRoot(),`.import-${randomUUID()}`), dest=projectDir(projectId);
  let committedVideoIds=[];
  try {
    for (const [name,encoded] of Object.entries(archive.files)) {
      const parts=name.split('/'); if (parts[0]==='versions') parts[1]=versionIds.get(parts[1]);
      const file=path.join(staging,...parts); await fs.mkdir(path.dirname(file),{recursive:true}); await fs.writeFile(file,Buffer.from(encoded,'base64'),{flag:'wx'});
    }
    const result=await studioWrite(async data=>{
      const timestamp=now(), project={id:projectId,name:`${archive.project.name} (import)`.slice(0,200),archived:false,brief:typeof archive.project.brief==='string' ? archive.project.brief.slice(0,100000) : '',settings:archive.project.settings && typeof archive.project.settings==='object' && !Array.isArray(archive.project.settings) ? archive.project.settings : {},createdAt:timestamp,updatedAt:timestamp};
      await fs.mkdir(path.dirname(dest),{recursive:true}); await fs.mkdir(staging,{recursive:true}); await fs.rename(staging,dest);
      const db=await getDb();
      try {
        for(const old of archive.versions) {
          if(!old.videoId) continue;
          const item=archive.videos[old.id], dir=path.join(dest,'versions',versionIds.get(old.id));
          const composition=item.composition ? path.join(dir,'composition') : null;
          const tts=item.tts && composition ? path.join(composition,...item.tts.split('/')) : null;
          const render=item.render ? path.join(dir,'render.mp4') : null;
          const columns=['id',...videoFields,'composition_path','render_path','tts_path'];
          const values=[videoIds.get(old.id),...videoFields.map(k=>item[k] ?? null),composition,render,tts];
          db.run(`INSERT INTO videos (${columns.join(',')}) VALUES (${columns.map(()=>'?').join(',')})`,values);
        }
        await saveAndClose(db); committedVideoIds=[...videoIds.values()];
      } catch(err) {db.close(); throw err;}
      data.projects.push(project);
      data.assets.push(...archive.assets.map(a=>({id:a.id,projectId,name:a.name,kind:a.kind,mime:a.mime,size:Number(a.size)||0,sourceUrl:null,createdAt:timestamp,...(stockCredit(a.stock) ? {stock:stockCredit(a.stock)} : {}),...(siteOrigin(a.site) ? {site:siteOrigin(a.site)} : {})})));
      data.versions.push(...archive.versions.map(v=>({...(Number.isInteger(v.number) && v.number > 0 ? {number:v.number} : {}),id:versionIds.get(v.id),projectId,parentId:v.parentId ? versionIds.get(v.parentId):null,prompt:v.prompt,instruction:typeof v.instruction==='string' ? v.instruction.slice(0,100000):'',settings:v.settings && typeof v.settings==='object' && !Array.isArray(v.settings) ? v.settings : {},videoId:v.videoId ? videoIds.get(v.id):null,assets:v.assets.map(a=>({id:a.id,name:a.name,mime:a.mime,kind:a.kind,size:Number(a.size)||0})),createdAt:timestamp})));
      return project;
    });
    return result;
  } catch(err) {
    await fs.rm(staging,{recursive:true,force:true}); await fs.rm(dest,{recursive:true,force:true});
    if(committedVideoIds.length) { const db=await getDb(); try { for(const id of committedVideoIds) db.run('DELETE FROM videos WHERE id=?',[id]); await saveAndClose(db); } catch(e) {db.close(); throw e;} }
    throw err;
  }
}

/** Import existing standalone videos without moving or modifying legacy files. */
export async function importLegacyHistory() {
  const createdDirs=[], createdVideoIds=[];
  try {
    return await studioWrite(async data=>{
      const db=await getDb();
      try {
        const already=new Set(data.versions.map(v=>v.legacyVideoId).filter(Boolean));
        const bound=new Set(data.versions.map(v=>v.videoId).filter(Boolean));
        const videos=rows(db,'SELECT * FROM videos ORDER BY created_at');
        const candidates=videos.filter(v=>!already.has(v.id) && !bound.has(v.id) && ['ready','composition_ready','failed'].includes(v.status) && safeId(v.id));
        const skipped=videos.filter(v=>!already.has(v.id) && !bound.has(v.id) && !candidates.includes(v)).map(v=>({id:v.id,reason:'Video not finished or invalid ID.'}));
        let project=data.projects.find(p=>p.legacyImport === true);
        if (!candidates.length) { db.close(); return {projectId:project?.id || null,imported:0,skipped}; }
        if (!project) { const timestamp=now(); project={id:randomUUID(),name:'Istoric importat',archived:false,brief:'',settings:{},legacyImport:true,createdAt:timestamp,updatedAt:timestamp}; data.projects.push(project); }
        for (const video of candidates) {
          const versionId=randomUUID(), videoId=randomUUID(), dir=path.join(projectDir(project.id),'versions',versionId);
          let composition=null, render=null, tts=null;
          try {
            if ((video.status==='ready' && !video.render_path) || (video.status==='composition_ready' && !video.composition_path)) throw new Error('Required artifact missing');
            await fs.mkdir(dir,{recursive:true}); createdDirs.push(dir);
            if (video.composition_path) {
              composition=path.join(dir,'composition'); await fs.cp(video.composition_path,composition,{recursive:true,errorOnExist:true});
              if (video.tts_path) {
                const relative=path.relative(video.composition_path,video.tts_path);
                if (relative && !relative.startsWith('..') && !path.isAbsolute(relative)) tts=path.join(composition,relative);
                else { tts=path.join(composition,'audio','imported-narration'); await fs.mkdir(path.dirname(tts),{recursive:true}); await fs.copyFile(video.tts_path,tts); }
                await fs.access(tts);
              }
            }
            if (video.render_path) {render=path.join(dir,'render.mp4'); await fs.copyFile(video.render_path,render);}
          } catch(err) {
            await fs.rm(dir,{recursive:true,force:true}); createdDirs.pop(); skipped.push({id:video.id,reason:'A legacy artifact is missing or unreadable.'}); continue;
          }
          const columns=['id',...videoFields,'composition_path','render_path','tts_path'];
          db.run(`INSERT INTO videos (${columns.join(',')}) VALUES (${columns.map(()=>'?').join(',')})`,[videoId,...videoFields.map(k=>video[k] ?? null),composition,render,tts]);
          createdVideoIds.push(videoId);
          data.versions.push({id:versionId,projectId:project.id,parentId:null,prompt:video.prompt,instruction:'',settings:{quality:video.quality || 'draft',sourceUrl:video.source_url || ''},videoId,assets:[],legacyVideoId:video.id,createdAt:video.created_at || now()});
        }
        project.updatedAt=now(); await saveAndClose(db);
        return {projectId:project.id,imported:createdVideoIds.length,skipped};
      } catch(err) {db.close();throw err;}
    });
  } catch(err) {
    for (const dir of createdDirs) await fs.rm(dir,{recursive:true,force:true});
    if(createdVideoIds.length) { const db=await getDb(); try { for(const id of createdVideoIds) db.run('DELETE FROM videos WHERE id=?',[id]); await saveAndClose(db); } catch(e) {db.close(); throw e;} }
    throw err;
  }
}
