import { Router } from 'express';
import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { getDb, saveAndClose } from '../services/video-db.js';
import { projectDir, assetFile, studioRead } from '../services/studio-store.js';
import { createPipelineVersion, getPipelineVersion, discardPipelineVersion } from '../services/version-pipeline.js';
import { validateTimeline, renderNarration, mapWordsToTimeline } from '../services/narration-timeline.js';
import { alignNarration } from '../services/narration-alignment.js';
import { groupWords, validateCues, formatSubtitles } from '../services/subtitle-timeline.js';
import { applySubtitleComposition, normalizeStyle } from '../services/subtitle-composition.js';
import { normalizeCompositionDuration } from '../services/composition-duration.js';
import { readScenes, resolveSceneAnchors, applySceneAnchors } from '../services/scene-anchors.js';

const router = Router();
const exec = promisify(execFile);
const wrap = fn => (req,res,next) => Promise.resolve(fn(req,res)).catch(next);
const fail = (status,message) => Object.assign(new Error(message),{status});
const durationOf = async file => {
  const {stdout} = await exec('ffprobe',['-v','error','-show_entries','format=duration','-of','default=noprint_wrappers=1:nokey=1',file],{timeout:15000});
  const seconds = Number(stdout); if (!Number.isFinite(seconds) || seconds <= 0 || seconds > 3600) throw fail(400,'Audio duration is invalid or exceeds one hour.');
  return seconds;
};
function row(db, sql, params) { const s = db.prepare(sql); try { s.bind(params); return s.step() ? s.getAsObject() : null; } finally { s.free(); } }
function validWords(words, duration) {
  if (!Array.isArray(words) || words.length > 30000) throw fail(400,'Invalid aligned words.');
  const ids = new Set();
  return words.map(w => {
    const start = Number(w.start), end = Number(w.end);
    if (typeof w.text !== 'string' || !w.text.trim() || w.text.length > 200 || !Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start || end > duration + 0.001) throw fail(400,'Invalid aligned word.');
    const id = w.id ?? randomUUID();
    if (typeof id !== 'string' || !/^[a-zA-Z0-9-]{1,80}$/.test(id) || ids.has(id)) throw fail(400,'Invalid aligned word ID.');
    ids.add(id);
    const word = {id,text:w.text, start, end};
    if (Number.isFinite(w.confidence)) word.confidence = w.confidence;
    return word;
  });
}
async function load(projectId, versionId, sourceAssetId) {
  const version = await getPipelineVersion(projectId, versionId);
  if (!version?.videoId) throw fail(404,'Version not found.');
  const db = await getDb(); let video;
  try { video = row(db,'SELECT * FROM videos WHERE id = ?',[version.videoId]); } finally { db.close(); }
  if (!video?.composition_path || !['ready','composition_ready'].includes(video.status)) throw fail(409,'Composition is not ready.');
  let state = null;
  try { state = JSON.parse(await fs.readFile(path.join(video.composition_path,'narration-edit.json'),'utf8')); } catch (err) { if (err.code !== 'ENOENT') throw err; }
  const sceneState = state;
  let audioPath, mime = 'audio/wav';
  if (sourceAssetId) {
    const asset = await studioRead(data => data.assets.find(a=>a.id === sourceAssetId && a.projectId === projectId && a.kind === 'audio'));
    if (!asset) throw fail(404,'Audio asset not found.');
    audioPath = assetFile(projectId,asset.id); mime = asset.mime;
    state = null; // Choosing a different source starts a new edit.
  } else if (state?.sourceFile === 'audio/source-audio') {
    audioPath = path.join(video.composition_path,'audio','source-audio'); mime = state.sourceMime || mime;
  } else audioPath = video.tts_path;
  const html = await fs.readFile(path.join(video.composition_path,'index.html'),'utf8');
  const scenes = readScenes(html);
  let sourceDuration, clips;
  if (audioPath) {
    try { await fs.access(audioPath); } catch { throw fail(404,'Narration audio is missing.'); }
    sourceDuration = await durationOf(audioPath);
    clips = state?.clips || [{type:'source',start:0,end:sourceDuration,volume:1}];
  } else {
    // A composition can have sound in a video element without a separate
    // narration track. Use its own duration; never synthesize an audio source.
    const root = html.match(/<div\b(?=[^>]*\bdata-composition-id\s*=)[^>]*>/i)?.[0] || '';
    const declared = Number(root.match(/\bdata-duration\s*=\s*["']([\d.]+)["']/i)?.[1]);
    sourceDuration = Number.isFinite(declared) && declared > 0 ? declared : Math.max(0,...scenes.map(scene=>scene.end));
    if (!Number.isFinite(sourceDuration) || sourceDuration <= 0 || sourceDuration > 3600) throw fail(409,'Composition duration is unavailable or invalid.');
    clips = [];
  }
  return { version,video,state,sceneState,scenes,audioPath,mime,sourceDuration,clips,transcript:state?.transcript ?? video.tts_text ?? '' };
}
function cleanCueInput(cues) { try { return validateCues(cues); } catch(err) { throw fail(400,err.message); } }
function cleanStyle(style) { try { return normalizeStyle(style); } catch(err) { throw fail(400,err.message); } }

router.get('/:projectId/:versionId', wrap(async (req,res) => {
  const data = await load(req.params.projectId,req.params.versionId,req.query.sourceAssetId);
  const base = `/api/narration/${req.params.projectId}/${req.params.versionId}`;
  res.json({transcript:data.transcript,audioUrl:data.audioPath ? `${base}/audio${req.query.sourceAssetId ? `?sourceAssetId=${encodeURIComponent(req.query.sourceAssetId)}` : ''}` : null,sourceDuration:data.sourceDuration,clips:data.clips,words:validWords(data.state?.words || [],data.sourceDuration),cues:data.state?.cues || [],style:data.state?.style || normalizeStyle(),scenes:data.scenes,anchors:data.sceneState?.anchors || [],subtitleUrls:{srt:`${base}/subtitles.srt`,vtt:`${base}/subtitles.vtt`}});
}));
router.get('/:projectId/:versionId/audio',wrap(async (req,res) => {
  const data = await load(req.params.projectId,req.params.versionId,req.query.sourceAssetId);
  if (!data.audioPath) throw fail(404,'This version has no narration.');
  res.type(data.mime).sendFile(path.resolve(data.audioPath));
}));
router.post('/:projectId/:versionId/align',wrap(async (req,res) => {
  const data = await load(req.params.projectId,req.params.versionId,req.body?.sourceAssetId);
  if (!data.audioPath) throw fail(400,'A narration audio source is required for alignment.');
  const transcript = req.body?.transcript ?? data.transcript, language = req.body?.language || undefined;
  if (typeof transcript !== 'string' || !transcript.trim() || transcript.length > 30000 || (language !== undefined && !/^[a-z]{2,3}$/.test(language))) throw fail(400,'Invalid transcript or language.');
  let clips;
  try { clips = validateTimeline(req.body?.clips || data.clips,data.sourceDuration); } catch (err) { throw fail(400,err.message); }
  let words;
  try { words = validWords(await alignNarration({audioPath:data.audioPath,transcript,language}),data.sourceDuration); }
  catch (err) { if (err.status) throw err; throw fail(503,`Word alignment unavailable: ${err.message}`); }
  res.json({words,cues:groupWords(mapWordsToTimeline(words,clips)).map(({start,end,text})=>({start,end,text}))});
}));
router.post('/:projectId/:versionId/recalculate',wrap(async (req,res) => {
  const data = await load(req.params.projectId,req.params.versionId,req.body?.sourceAssetId);
  if (!data.audioPath) throw fail(400,'A narration audio source is required to recalculate subtitles.');
  let clips;
  try { clips = validateTimeline(req.body?.clips || data.clips,data.sourceDuration); } catch (err) { throw fail(400,err.message); }
  const words = validWords(req.body?.words ?? data.state?.words ?? [],data.sourceDuration);
  if (!words.length) throw fail(400,'Align words before recalculating subtitles.');
  res.json({cues:groupWords(mapWordsToTimeline(words,clips)).map(({start,end,text})=>({start,end,text}))});
}));
router.post('/:projectId/:versionId/resolve-anchors',wrap(async(req,res)=>{
  const data = await load(req.params.projectId,req.params.versionId,req.body?.sourceAssetId);
  try {
    const clips=data.audioPath ? validateTimeline(req.body?.clips || data.clips,data.sourceDuration) : [];
    const words=validWords(req.body?.words ?? data.state?.words ?? [],data.sourceDuration);
    res.json(resolveSceneAnchors(data.scenes,req.body?.anchors ?? data.sceneState?.anchors ?? [],words,clips));
  } catch(err) { throw fail(400,err.message); }
}));
router.get('/:projectId/:versionId/subtitles.:format',wrap(async(req,res)=>{
  if (!['srt','vtt'].includes(req.params.format)) throw fail(404,'Unsupported subtitle format.');
  const data = await load(req.params.projectId,req.params.versionId);
  if (!data.state) throw fail(404,'No saved subtitles.');
  res.set('Content-Type',req.params.format === 'vtt' ? 'text/vtt; charset=utf-8' : 'application/x-subrip; charset=utf-8');
  res.send(formatSubtitles(data.state.cues,req.params.format));
}));
router.post('/:projectId/:versionId/apply',wrap(async (req,res) => {
  const data = await load(req.params.projectId,req.params.versionId,req.body?.sourceAssetId);
  const {transcript = data.transcript, words = data.state?.words || [], style = data.state?.style || {}} = req.body || {};
  if (typeof transcript !== 'string' || transcript.length > 30000) throw fail(400,'Invalid transcript.');
  let clips;
  try {
    if (!data.audioPath && ((req.body?.clips?.length || 0) > 0 || (words?.length || 0) > 0)) throw new Error('Audio edits require a narration source.');
    clips = data.audioPath ? validateTimeline(req.body?.clips || data.clips,data.sourceDuration) : [];
  } catch(err) { throw fail(400,err.message); }
  const validatedWords = validWords(words,data.sourceDuration);
  let sceneTiming;
  try { sceneTiming = resolveSceneAnchors(data.scenes,req.body?.anchors ?? data.sceneState?.anchors ?? [],validatedWords,clips); }
  catch(err) { throw fail(400,err.message); }
  if (sceneTiming.anchors.some(anchor=>anchor.unresolved) && req.body?.acknowledgeMissingAnchors !== true) throw fail(409,'Some scene anchors are missing. Review them or confirm their last known times.');
  if (sceneTiming.scenes.some(scene=>scene.delta) && req.body?.acknowledgeAnimationLimits !== true) throw fail(409,'Scene-only tweens are shifted; mixed or nested animations require manual review.');
  const cues = cleanCueInput(req.body?.cues ?? groupWords(mapWordsToTimeline(validatedWords,clips)).map(({start,end,text})=>({start,end,text})));
  const normalizedStyle = cleanStyle(style);
  const outputDuration = data.audioPath ? clips.reduce((sum,clip)=>sum+(clip.type === 'silence' ? clip.duration : clip.end - clip.start),0) : data.sourceDuration;
  if (cues.some(cue => cue.end > outputDuration + 0.001)) throw fail(400,'Subtitle timing exceeds available duration.');
  let version;
  try {
    const videoId = randomUUID();
    version = await createPipelineVersion({projectId:req.params.projectId,videoId,parentId:data.version.id,prompt:data.version.prompt,instruction:'Editare narare și subtitrări',settings:data.version.settings,assetIds:req.body?.sourceAssetId ? [req.body.sourceAssetId] : []});
    const workDir = path.join(projectDir(req.params.projectId),'versions',version.id,'composition');
    await fs.cp(data.video.composition_path,workDir,{recursive:true,errorOnExist:true});
    let output = null;
    if (data.audioPath) {
      await fs.mkdir(path.join(workDir,'audio'),{recursive:true});
      const source = path.join(workDir,'audio','source-audio');
      // When editing an existing child, source already exists in the copy; keep it unchanged.
      if (path.resolve(data.audioPath) !== path.resolve(source)) await fs.copyFile(data.audioPath,source);
      output = path.join(workDir,'audio','narration.wav');
      await renderNarration(source,output,clips,data.sourceDuration);
    }
    const htmlPath = path.join(workDir,'index.html');
    const originalHtml = await fs.readFile(htmlPath,'utf8');
    const movedHtml = applySceneAnchors(normalizeCompositionDuration(originalHtml),data.scenes,sceneTiming.scenes);
    const html = applySubtitleComposition(movedHtml,cues,normalizedStyle,outputDuration,mapWordsToTimeline(validatedWords,clips),{addNarration:!!data.audioPath,preserveLastSceneEnd:sceneTiming.anchors.some(anchor=>anchor.sceneId===data.scenes.at(-1)?.id && anchor.sceneEdge==='end')});
    await fs.writeFile(htmlPath,normalizeCompositionDuration(html));
    // This editor changes the recording itself, so a copied script would be wrong.
    await fs.rm(path.join(workDir,'narration-script.json'),{force:true});
    await fs.writeFile(path.join(workDir,'narration-edit.json'),JSON.stringify({sourceFile:data.audioPath ? 'audio/source-audio' : null,sourceMime:data.audioPath ? data.mime : null,transcript,clips,words:validatedWords,cues,style:normalizedStyle,anchors:sceneTiming.anchors}));
    const progress = JSON.stringify({step:'composition_ready',message:'Narare și subtitrări pregătite',pct:45});
    const db = await getDb();
    try {
      db.run(`INSERT INTO videos (id,prompt,status,quality,composition_path,tts_path,tts_text,tts_voice,source_url,progress) VALUES (?,?,'composition_ready',?,?,?,?,?,?,?)`,[videoId,data.version.prompt,data.video.quality || 'draft',workDir,output,transcript,data.video.tts_voice || 'Kore',data.video.source_url || '',progress]);
      await saveAndClose(db);
    } catch(err) { db.close(); throw err; }
    res.status(201).json({videoId,versionId:version.id,status:'composition_ready'});
  } catch(err) { if (version) await discardPipelineVersion(version); throw err; }
}));
router.use((err,_req,res,next)=>{ if (err.status && err.status < 600) return res.status(err.status).json({error:err.message}); next(err); });
export default router;
