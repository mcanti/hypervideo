import fs from 'node:fs/promises';
import { createReadStream, createWriteStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { studioRead, studioWrite, studioRoot, projectDir, now, isLinkAsset } from './studio-store.js';
import { findVideoLink } from './source-video.js';
import { sourceSettings } from './youtube-assets.js';
import { getDb, saveAndClose } from './video-db.js';
import { detectMedia } from './media-import.js';
import { stockCredit } from './stock-library.js';

// Versions are ordered and numbered by creation time, so it must survive a round trip.
const originalDate = (value, fallback) => typeof value === 'string' && !Number.isNaN(Date.parse(value)) ? new Date(value).toISOString() : fallback;
// Where a moment cut from a source video came from.
const footageOrigin = source => source && typeof source.title === 'string' ? {
  url: /^https:\/\/www\.youtube\.com\/watch\?v=[\w-]{11}$/.test(source.url || '') ? source.url : null,
  title: source.title.slice(0, 200), author: String(source.author || '').slice(0, 120),
  start: Number(source.start) || 0, end: Number(source.end) || 0, idea: String(source.idea || '').slice(0, 400),
} : null;
// A YouTube material has no file: only its address and choices are carried over.
const linkedVideo = asset => {
  const url = findVideoLink(asset.youtube?.url)?.url;
  if (!url) throw problem(400,'Invalid archive asset.');
  let choices;
  try { choices = sourceSettings(asset.youtube); } catch { throw problem(400,'Invalid archive asset.'); }
  return { url, author: String(asset.youtube.author || '').slice(0, 120), ...choices };
};
const siteOrigin = site => typeof site?.host === 'string' && /^https?:\/\//i.test(site.pageUrl || '') ? {host:site.host.slice(0,200),pageUrl:site.pageUrl.slice(0,2048)} : null;

/*
 * Archive (.www2video), version 2: the magic line, the manifest length (8 bytes,
 * big endian), the JSON manifest, then every distinct file content once. Versions
 * keep identical copies of their materials, so most paths share a content.
 * Version 1 (a single JSON document with base64 files) can still be imported.
 */
export const TRANSFER_LIMIT = 4 * 1024 * 1024 * 1024;
const LEGACY_LIMIT = 100 * 1024 * 1024;
const LEGACY_UPLOAD = 140 * 1024 * 1024;
const MANIFEST_LIMIT = 50 * 1024 * 1024;
const MAGIC = Buffer.from('WWW2VIDEO2\n');
const HASH = /^[0-9a-f]{64}$/;
export const TRANSFER_MIME = 'application/vnd.www2video.project+json';
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const problem = (status, message) => Object.assign(new Error(message), {status});
const videoFields = ['prompt','status','progress','quality','source_url','brand_colors','error','created_at','updated_at','tts_text','tts_voice'];
function rows(db, sql, args=[]) { const s=db.prepare(sql); try { s.bind(args); const out=[]; while(s.step()) out.push(s.getAsObject()); return out; } finally {s.free();} }
const safePath = p => typeof p === 'string' && p.length <= 1024 && !p.includes('\\') && !p.includes('\0') && !path.posix.isAbsolute(p) && p.split('/').every(part=>part && part !== '.' && part !== '..');
const safeId = id => typeof id === 'string' && uuid.test(id);
const pickVideo = video => Object.fromEntries(videoFields.map(key=>[key,video[key] ?? null]));

async function filesIn(dir, prefix, out, budget, skip = () => false) {
  let entries;
  try { entries=await fs.readdir(dir,{withFileTypes:true}); } catch(err) { if(err.code==='ENOENT') return; throw err; }
  for (const entry of entries) {
    const source=path.join(dir,entry.name), target=`${prefix}/${entry.name}`;
    if (!safePath(target)) throw problem(400,'Project contains an invalid file path.');
    if (entry.isSymbolicLink()) throw problem(400,'Project contains a symbolic link.');
    if (skip(target)) continue;
    if (entry.isDirectory()) await filesIn(source,target,out,budget,skip);
    else if (entry.isFile()) await addFile(source,target,out,budget);
    else throw problem(400,'Unsupported project file.');
  }
}
const hashStream = async stream => { const hash=createHash('sha256'); for await (const chunk of stream) hash.update(chunk); return hash.digest('hex'); };
/** Register a file under its archive path; identical contents are counted once. */
async function addFile(source,target,out,budget) {
  if (Object.hasOwn(out,target)) throw problem(400,'Duplicate project file.');
  const info=await fs.lstat(source);
  if (!info.isFile() || info.isSymbolicLink()) throw problem(400,'Unsupported project file.');
  budget.count += 1;
  if (budget.count>10000) throw problem(413,'Proiectul are prea multe fișiere pentru export.');
  const hash=await hashStream(createReadStream(source));
  if (!budget.blobs.has(hash)) {
    budget.size += info.size;
    if (budget.size>TRANSFER_LIMIT) throw problem(413,'Backup-ul proiectului depășește 4 GB.');
    budget.blobs.set(hash,{source,size:info.size});
  }
  out[target]=hash;
}

async function writeArchive(output, manifest, blobs) {
  const json=Buffer.from(JSON.stringify(manifest)), length=Buffer.alloc(8);
  length.writeBigUInt64BE(BigInt(json.length));
  await fs.writeFile(output,Buffer.concat([MAGIC,length,json]),{flag:'wx'});
  for (const blob of blobs.values()) await pipeline(createReadStream(blob.source),createWriteStream(output,{flags:'a'}));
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
    const files={}, budget={size:0,count:0,blobs:new Map()}, videos={};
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
        // With a script the voice can be generated again; a recording without one cannot.
        const scripted=await fs.access(path.join(video.composition_path,'narration-script.json')).then(()=>true,()=>false);
        const audio=`${root}/composition/audio`;
        const generated=target=>target===`${root}/composition/.hyperframes` || (scripted && (target===`${audio}/narration.wav` || target===`${audio}/segments`));
        await filesIn(video.composition_path,`${root}/composition`,files,budget,generated);
        if (!files[`${root}/composition/index.html`]) throw problem(409,'A composition is missing.');
        entry.composition=true;
        if (video.tts_path) {
          const relative=path.relative(video.composition_path,video.tts_path).split(path.sep).join('/');
          if (safePath(relative) && Object.hasOwn(files,`${root}/composition/${relative}`)) entry.tts=relative;
          else if (!scripted) { entry.tts='audio/exported-narration'; await addFile(video.tts_path,`${root}/composition/${entry.tts}`,files,budget); }
        }
        // The MP4 is rendered again from the composition.
        if (entry.status==='ready') { entry.status='composition_ready'; entry.progress=JSON.stringify({step:'composition_ready',message:'Importat; randează din nou pentru MP4.',pct:45}); }
      } else if (video.render_path) { await addFile(video.render_path,`${root}/render.mp4`,files,budget); entry.render=true; }
      videos[version.id]=entry;
    }
    const manifest={format:'www2video-project',version:2,project:snapshot.project,assets:snapshot.assets,versions:snapshot.versions,videos,files,
      blobs:[...budget.blobs].map(([hash,blob])=>({hash,size:blob.size}))};
    // The archive is built while the project is locked, then sent without the lock.
    await fs.mkdir(studioRoot(),{recursive:true});
    const output=path.join(studioRoot(),`.export-${randomUUID()}.tmp`);
    try { await writeArchive(output,manifest,budget.blobs); }
    catch(err) { await fs.rm(output,{force:true}); throw err; }
    return {path:output,size:(await fs.stat(output)).size};
  } finally {db.close();}
}

async function validateArchive(archive, source) {
  if (!archive || archive.format!=='www2video-project' || ![1,2].includes(archive.version) || !archive.project || typeof archive.project.name!=='string' || archive.project.name.length>200 || !Array.isArray(archive.assets) || !Array.isArray(archive.versions) || !archive.videos || !archive.files || Array.isArray(archive.files) || typeof archive.files!=='object' || archive.assets.length>1000 || archive.versions.length>1000) throw problem(400,'Invalid project archive.');
  const assetIds=new Set(), versionIds=new Set(), videoIds=new Set();
  for (const asset of archive.assets) {
    if (!safeId(asset.id) || assetIds.has(asset.id) || typeof asset.name!=='string' || asset.name.length>200 || !['image','video','audio','youtube'].includes(asset.kind) || !/^[-\w.+]+\/[-\w.+]+$/.test(asset.mime || '')) throw problem(400,'Invalid archive asset.');
    if (isLinkAsset(asset)) linkedVideo(asset);
    assetIds.add(asset.id);
  }
  for (const version of archive.versions) {
    if (!safeId(version.id) || versionIds.has(version.id) || typeof version.prompt!=='string' || version.prompt.length>100000 || !Array.isArray(version.assets) || version.assets.length>100 || version.assets.some(a=>!safeId(a.id) || typeof a.name!=='string' || !['image','video','audio'].includes(a.kind) || !/^[-\w.+]+\/[-\w.+]+$/.test(a.mime || '')) || (version.videoId && videoIds.has(version.videoId))) throw problem(400,'Invalid archive version.');
    versionIds.add(version.id);
    if(version.videoId) videoIds.add(version.videoId);
  }
  for (const version of archive.versions) if ((version.parentId && !versionIds.has(version.parentId)) || (version.videoId && (!safeId(version.videoId) || !archive.videos[version.id]))) throw problem(400,'Invalid archive version relationship.');
  const names=Object.keys(archive.files); if (names.length>10000) throw problem(413,'Too many archive files.');
  for (const file of names) {
    if (!safePath(file) || !/^(?:assets\/|versions\/)/.test(file)) throw problem(400,'Invalid archive file.');
    const parts=file.split('/');
    if (parts[0]==='assets' && (parts.length!==2 || !assetIds.has(parts[1]))) throw problem(400,'Invalid asset path.');
    if (parts[0]==='versions' && (!versionIds.has(parts[1]) || !['assets','composition','render.mp4'].includes(parts[2]) || (parts[2]==='render.mp4' ? parts.length!==3 : parts.length<4))) throw problem(400,'Invalid version path.');
    if (parts[0]==='versions' && parts[2]==='assets' && (parts.length!==4 || !archive.versions.find(v=>v.id===parts[1]).assets.some(a=>a.id===parts[3]))) throw problem(400,'Invalid snapshot path.');
  }
  for (const asset of archive.assets) {
    if (isLinkAsset(asset)) continue;
    if (!source.has(`assets/${asset.id}`)) throw problem(400,'Asset file missing.');
    const type=detectMedia(await source.head(`assets/${asset.id}`)); if (!type || type.mime!==asset.mime || type.kind!==asset.kind) throw problem(400,'Asset content does not match its type.');
  }
  for (const version of archive.versions) {
    for (const asset of version.assets) {
      const file=`versions/${version.id}/assets/${asset.id}`; if (!source.has(file)) throw problem(400,'Snapshot file missing.');
      const type=detectMedia(await source.head(file)); if (!type || type.mime!==asset.mime || type.kind!==asset.kind) throw problem(400,'Snapshot content does not match its type.');
    }
    const video=archive.videos[version.id];
    if (!video) continue;
    if (!['ready','composition_ready','failed'].includes(video.status) || typeof video.prompt!=='string' || video.prompt.length>100000 || (video.status==='composition_ready' && !video.composition) || (video.status==='ready' && !video.render) || (video.tts && (!safePath(video.tts) || !Object.hasOwn(archive.files,`versions/${version.id}/composition/${video.tts}`))) || (video.composition && !Object.hasOwn(archive.files,`versions/${version.id}/composition/index.html`)) || (video.render && !Object.hasOwn(archive.files,`versions/${version.id}/render.mp4`))) throw problem(400,'Invalid video artifact.');
  }
  return archive;
}

/** The files of a version 1 archive, held as base64 inside the document. */
function legacySource(archive) {
  let bytes=0;
  for (const encoded of Object.values(archive.files || {})) {
    if (typeof encoded!=='string' || encoded.length%4!==0 || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(encoded)) throw problem(400,'Invalid archive file.');
    bytes += encoded.length * 3 / 4; if (bytes>LEGACY_LIMIT) throw problem(413,'Project backup exceeds the limit.');
  }
  const read=file=>Buffer.from(archive.files[file],'base64');
  return { has:file=>Object.hasOwn(archive.files,file), head:async file=>read(file), extract:async(file,dest)=>fs.writeFile(dest,read(file),{flag:'wx'}) };
}

async function readAt(handle, length, position) {
  const buffer=Buffer.alloc(length);
  const {bytesRead}=await handle.read(buffer,0,length,position);
  if (bytesRead!==length) throw problem(400,'Invalid project archive.');
  return buffer;
}

/** The manifest and files of a version 2 archive; every content is verified. */
async function binarySource(file, handle, total) {
  const length=Number((await readAt(handle,8,MAGIC.length)).readBigUInt64BE());
  if (length<2 || length>MANIFEST_LIMIT || MAGIC.length+8+length>total) throw problem(400,'Invalid project archive.');
  let manifest;
  try { manifest=JSON.parse((await readAt(handle,length,MAGIC.length+8)).toString('utf8')); } catch { throw problem(400,'Invalid project archive.'); }
  if (manifest?.version!==2 || !Array.isArray(manifest.blobs) || manifest.blobs.length>10000 || !manifest.files || typeof manifest.files!=='object') throw problem(400,'Invalid project archive.');
  const blobs=new Map(); let offset=MAGIC.length+8+length;
  for (const blob of manifest.blobs) {
    if (!HASH.test(blob?.hash || '') || blobs.has(blob.hash) || !Number.isSafeInteger(blob.size) || blob.size<0 || offset+blob.size>total) throw problem(400,'Invalid archive content.');
    blobs.set(blob.hash,{start:offset,size:blob.size}); offset+=blob.size;
  }
  if (offset!==total) throw problem(400,'The project archive is incomplete or damaged.');
  const stream=({start,size})=>createReadStream(file,{start,end:start+size-1});
  for (const [hash,blob] of blobs) if ((blob.size ? await hashStream(stream(blob)) : createHash('sha256').digest('hex'))!==hash) throw problem(400,'The project archive is damaged.');
  if (Object.values(manifest.files).some(hash=>!blobs.has(hash))) throw problem(400,'Invalid archive content.');
  const blobOf=name=>blobs.get(manifest.files[name]);
  return { manifest, source: {
    has:name=>Object.hasOwn(manifest.files,name),
    head:async name=>readAt(handle,Math.min(4096,blobOf(name).size),blobOf(name).start),
    extract:async(name,dest)=>blobOf(name).size ? pipeline(stream(blobOf(name)),createWriteStream(dest,{flags:'wx'})) : fs.writeFile(dest,'',{flag:'wx'}),
  } };
}

/** Store an uploaded archive on disk, stopping as soon as it is too large. */
export async function receiveArchive(stream) {
  await fs.mkdir(studioRoot(),{recursive:true});
  const file=path.join(studioRoot(),`.upload-${randomUUID()}.tmp`);
  let size=0;
  const limit=new Transform({transform(chunk,_encoding,done) { size+=chunk.length; done(size>TRANSFER_LIMIT+MANIFEST_LIMIT ? problem(413,'Arhiva depășește 4 GB.') : null,chunk); }});
  try { await pipeline(stream,limit,createWriteStream(file,{flags:'wx'})); }
  catch(err) { await fs.rm(file,{force:true}); throw err; }
  return {file,size};
}

export async function importProjectFile(file) {
  const handle=await fs.open(file,'r');
  try {
    const {size}=await handle.stat();
    if (!size) throw problem(400,'Project archive is required.');
    const start=await readAt(handle,Math.min(MAGIC.length,size),0);
    if (start.equals(MAGIC)) {
      const {manifest,source}=await binarySource(file,handle,size);
      return await importArchive(manifest,source);
    }
    if (size>LEGACY_UPLOAD) throw problem(400,'Invalid project archive.');
    let archive; try { archive=JSON.parse(await fs.readFile(file,'utf8')); } catch { throw problem(400,'Invalid project archive.'); }
    if (archive?.version!==1) throw problem(400,'Invalid project archive.');
    return await importArchive(archive,legacySource(archive));
  } finally { await handle.close(); }
}

async function importArchive(archive, source) {
  await validateArchive(archive, source);
  const projectId=randomUUID(), versionIds=new Map(archive.versions.map(v=>[v.id,randomUUID()])), videoIds=new Map(archive.versions.filter(v=>v.videoId).map(v=>[v.id,randomUUID()]));
  const staging=path.join(studioRoot(),`.import-${randomUUID()}`), dest=projectDir(projectId);
  let committedVideoIds=[];
  try {
    for (const name of Object.keys(archive.files)) {
      const parts=name.split('/'); if (parts[0]==='versions') parts[1]=versionIds.get(parts[1]);
      const file=path.join(staging,...parts); await fs.mkdir(path.dirname(file),{recursive:true}); await source.extract(name,file);
    }
    const result=await studioWrite(async data=>{
      const timestamp=now(), project={id:projectId,name:`${archive.project.name} (import)`.slice(0,200),archived:false,brief:typeof archive.project.brief==='string' ? archive.project.brief.slice(0,100000) : '',settings:archive.project.settings && typeof archive.project.settings==='object' && !Array.isArray(archive.project.settings) ? archive.project.settings : {},createdAt:timestamp,updatedAt:timestamp,...(Number.isInteger(archive.project.lastVersionNumber) && archive.project.lastVersionNumber > 0 ? {lastVersionNumber:archive.project.lastVersionNumber} : {})};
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
      data.assets.push(...archive.assets.map(a=>isLinkAsset(a) ? {id:a.id,projectId,name:a.name,kind:a.kind,mime:'text/uri-list',size:0,sourceUrl:linkedVideo(a).url,createdAt:timestamp,youtube:linkedVideo(a)} : ({id:a.id,projectId,name:a.name,kind:a.kind,mime:a.mime,size:Number(a.size)||0,sourceUrl:null,createdAt:timestamp,...(stockCredit(a.stock) ? {stock:stockCredit(a.stock)} : {}),...(siteOrigin(a.site) ? {site:siteOrigin(a.site)} : {}),...(footageOrigin(a.source) ? {source:footageOrigin(a.source)} : {})})));
      data.versions.push(...archive.versions.map(v=>({...(Number.isInteger(v.number) && v.number > 0 ? {number:v.number} : {}),id:versionIds.get(v.id),projectId,parentId:v.parentId ? versionIds.get(v.parentId):null,prompt:v.prompt,instruction:typeof v.instruction==='string' ? v.instruction.slice(0,100000):'',settings:v.settings && typeof v.settings==='object' && !Array.isArray(v.settings) ? v.settings : {},videoId:v.videoId ? videoIds.get(v.id):null,assets:v.assets.map(a=>({id:a.id,name:a.name,mime:a.mime,kind:a.kind,size:Number(a.size)||0})),createdAt:originalDate(v.createdAt,timestamp)})));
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
