import { Router } from 'express';
import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { getDb, saveAndClose } from '../services/video-db.js';
import { projectDir, studioRead } from '../services/studio-store.js';
import { createPipelineVersion, discardPipelineVersion } from '../services/version-pipeline.js';
import { normalizeCompositionDuration } from '../services/composition-duration.js';
import { prepareComposition, withPreviewRuntime } from '../services/composition-prepare.js';
import { describeScenes, applySceneEdits } from '../services/scene-editor.js';
import { normalizeScript, readScript, writeScript, applyNarration, draftNarration, scriptWithAudio, scriptText } from '../services/narration-script.js';
import { reviseVersion } from '../services/version-pipeline.js';

const router = Router();
const wrap = fn => (req, res, next) => Promise.resolve(fn(req, res)).catch(next);
const fail = (status, message) => Object.assign(new Error(message), { status });

async function load(videoId) {
  const db = await getDb();
  let video = null;
  try {
    const statement = db.prepare('SELECT * FROM videos WHERE id = ?');
    try { statement.bind([videoId]); if (statement.step()) video = statement.getAsObject(); } finally { statement.free(); }
  } finally { db.close(); }
  if (!video) throw fail(404, 'Video not found.');
  if (!video.composition_path || !['ready', 'composition_ready'].includes(video.status)) throw fail(409, 'Composition is not ready.');
  const html = normalizeCompositionDuration(await fs.readFile(path.join(video.composition_path, 'index.html'), 'utf8'));
  return { video, html };
}

router.get('/:videoId', wrap(async (req, res) => {
  const { video, html } = await load(req.params.videoId);
  const script = await readScript(video.composition_path);
  res.json({
    ...describeScenes(html),
    voice: video.tts_voice || 'Kore',
    script: script ? await scriptWithAudio(script, video.composition_path) : null,
    // Narration made before scripts existed; it may mix delivery notes with spoken words.
    narrationText: script ? '' : video.tts_text || '',
    hasSubtitles: html.includes('<!-- narration-subtitles:start -->'),
  });
}));

// Propose a script from the existing narration text or from the brief; nothing is saved.
router.post('/:videoId/script', wrap(async (req, res) => {
  const { video, html } = await load(req.params.videoId);
  const source = req.body?.source === 'existing' ? video.tts_text || '' : '';
  res.json(await writeScript({ brief: video.prompt, scenes: describeScenes(html).scenes, source, voice: video.tts_voice || 'Kore' }));
}));

// Unsaved preview. The base URL keeps relative media paths working in srcdoc.
router.post('/:videoId/draft', wrap(async (req, res) => {
  const { video, html } = await load(req.params.videoId);
  let edited = applySceneEdits(html, req.body).html;
  const script = req.body?.narration ? normalizeScript(req.body.narration) : await readScript(video.composition_path);
  if (script) edited = await draftNarration(edited, script);
  const draft = withPreviewRuntime(await prepareComposition(edited));
  res.json({ html: draft.replace(/<head\b[^>]*>/i, head => `${head}<base href="/api/video/${video.id}/">`) });
}));

// Saving creates a new version; the edited one is never modified.
router.post('/:videoId/apply', wrap(async (req, res) => {
  const { video, html } = await load(req.params.videoId);
  const result = applySceneEdits(html, req.body);
  const narration = req.body?.narration ? normalizeScript(req.body.narration) : null;
  if (!result.timingChanged && !result.textChanged && !narration) throw fail(400, 'There is nothing to save.');
  const parent = await studioRead(data => data.versions.find(version => version.videoId === video.id) || null);
  const videoId = randomUUID();
  let version = null, workDir = null;
  try {
    if (parent) {
      const duration = result.duration ? Math.min(Math.max(Math.round(result.duration), 1), 120) : null;
      version = await createPipelineVersion({ projectId: parent.projectId, videoId, parentId: parent.id, prompt: parent.prompt, instruction: result.timingChanged || result.textChanged ? 'Editare scene' : 'Editare narare', settings: { ...parent.settings, ...(duration ? { duration } : {}) } });
      workDir = path.join(projectDir(parent.projectId), 'versions', version.id, 'composition');
    } else workDir = path.join(path.dirname(video.composition_path), videoId);
    await fs.mkdir(path.dirname(workDir), { recursive: true });
    await fs.cp(video.composition_path, workDir, { recursive: true, errorOnExist: true });
    await fs.writeFile(path.join(workDir, 'index.html'), result.html);
    // A script follows its scenes, so the audio is rebuilt when either changes.
    const script = narration || (result.timingChanged ? await readScript(workDir) : null);
    const spoken = script ? await applyNarration({ workDir, html: result.html, script }) : null;
    // Word anchors would override the timing chosen here on the next narration edit.
    const statePath = path.join(workDir, 'narration-edit.json');
    if (result.timingChanged && !spoken) {
      try { const state = JSON.parse(await fs.readFile(statePath, 'utf8')); await fs.writeFile(statePath, JSON.stringify({ ...state, anchors: [] })); }
      catch (err) { if (err.code !== 'ENOENT') throw err; }
    }
    const relative = video.tts_path ? path.relative(video.composition_path, video.tts_path) : null;
    const inherited = relative && !relative.startsWith('..') && !path.isAbsolute(relative) ? path.join(workDir, relative) : null;
    const ttsPath = spoken ? (spoken.duration ? path.join(workDir, 'audio', 'narration.wav') : null) : inherited;
    const ttsText = spoken ? spoken.text : video.tts_text || '';
    const ttsVoice = spoken ? spoken.script.voice : video.tts_voice || 'Kore';
    if (spoken && version) {
      version = await reviseVersion(version, { settings: { ...version.settings, useAudio: !!spoken.duration, audioPrompt: spoken.text, narrationStyle: spoken.script.style, voiceName: ttsVoice } });
    }
    const progress = JSON.stringify({ step: 'composition_ready', message: 'Scene actualizate', pct: 45 });
    const db = await getDb();
    try {
      db.run(`INSERT INTO videos (id,prompt,status,quality,composition_path,tts_path,tts_text,tts_voice,source_url,progress) VALUES (?,?,'composition_ready',?,?,?,?,?,?,?)`,
        [videoId, video.prompt, video.quality || 'draft', workDir, ttsPath, ttsText, ttsVoice, video.source_url || '', progress]);
      await saveAndClose(db);
    } catch (err) { db.close(); throw err; }
    res.status(201).json({ videoId, versionId: version?.id || null, status: 'composition_ready' });
  } catch (err) {
    if (version) await discardPipelineVersion(version);
    else if (workDir) await fs.rm(workDir, { recursive: true, force: true });
    throw err;
  }
}));

router.use((err, _req, res, next) => { if (err.status && (err.status < 500 || err.expose)) return res.status(err.status).json({ error: err.message }); next(err); });
export default router;
