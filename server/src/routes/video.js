import { Router } from 'express';
import { createEngine, HyperFramesEngine } from '../services/hyperframes.js';
import { normalizeCompositionDuration, readCompositionDuration } from '../services/composition-duration.js';
import { composeFromPrompt, extractDesignTokens, generateTTS, generateSubtitles } from '../services/composer.js';
import { fetchRenderedDOM, extractBrandTokens } from '../services/website-scraper.js';
import { getCachedTTS, cacheTTS } from '../services/tts-cache.js';
import { rateLimitGenerate, acquireSlot, finishGeneration } from '../middleware/rateLimit.js';
import { getEnabledProviders, searchStockVideos, searchAllProviders } from '../services/stock-video.js';
import path from 'path';
import fs from 'fs/promises';
import { existsSync } from 'fs';
import { getDb, saveAndClose } from '../services/video-db.js';
import { GoogleGenerativeAI } from '@google/generative-ai';
import { createPipelineVersion, getPipelineVersion, discardPipelineVersion, materializeVersionAssets, resolveMentions, reviseVersion, mediaPath } from '../services/version-pipeline.js';
import { projectDir, studioRead, studioRoot, isLinkAsset } from '../services/studio-store.js';
import { adjustComposition } from '../services/composition-adjust.js';
import { verifyThree } from '../services/three-check.js';
import { annotate } from '../services/element-editor.js';
import { prepareComposition, withPreviewRuntime, previewPage, COMPOSITION_POLICY } from '../services/composition-prepare.js';
import { repairComposition } from '../services/composition-repair.js';
import { stripWatermark } from '../services/watermark.js';
import { videoChanges } from '../services/video-events.js';
import { rewriteBrief, planSurprise, gatherStock, surpriseBrief, useMaterials } from '../services/creative.js';
import { saveSiteMaterials } from '../services/site-materials.js';
import { describeScenes } from '../services/scene-editor.js';
import { videoFileName } from '../services/download-name.js';
import { renderOptions, resolutionPreset } from '../services/render-options.js';
import { chooseDirection, findDirection } from '../services/art-direction.js';
import { materialsForBrief } from '../services/brief-materials.js';
import { repairMissingMedia } from '../services/composition-media.js';
import { correctComposition } from '../services/engine/repair.js';
import { createJob, useTools } from '../services/engine/job.js';
import { nextProgress } from '../services/progress-log.js';
import { engineModels } from '../services/engine/gemini.js';
import { COMPOSER_MODEL } from '../services/models.js';
import { adjustWithTools } from '../services/engine/adjust.js';
import { composeWithTools, checkAndFix } from '../services/engine/generate.js';
import { planSurpriseWithTools, briefWithMaterials } from '../services/engine/surprise.js';
import { validateComposition } from '../services/engine/validate.js';
import { visualCheck } from '../services/engine/visual.js';
import { readSettings } from '../services/settings-store.js';
import { publicAddress, downloadMedia } from '../services/media-import.js';
import { findVideoLink, findVideoAsset, findLinkAsset, asksForSummary, withoutVideoLinks, analysisChoices } from '../services/source-video.js';
import { videoInfo } from '../services/youtube-assets.js';
import { prepareSummary, summaryPrompt } from '../services/source-summary.js';
import { writeScript, applyNarration, readScript, ensureNarration } from '../services/narration-script.js';

const router = Router();

const PROJECTS_DIR = process.env.PROJECTS_DIR || path.resolve('/app/server/data', 'projects');

function queryOne(db, sql, params = []) {
  const stmt = db.prepare(sql);
  stmt.bind(params);
  let row = null;
  if (stmt.step()) row = stmt.getAsObject();
  stmt.free();
  return row;
}

async function updateProgress(videoId, step, message, pct) {
  try {
    const db = await getDb();
    const progress = JSON.stringify(nextProgress(queryOne(db, 'SELECT progress FROM videos WHERE id = ?', [videoId])?.progress, { step, message, pct }));
    db.run('UPDATE videos SET progress = ?, updated_at = datetime(\'now\') WHERE id = ?', [progress, videoId]);
    await saveAndClose(db);
  } catch {}
}

// Keep the reservation for the entire background operation, not merely for the
// HTTP request that starts it. Queued jobs retain their durable video record.
async function runQueued(videoId, operation) {
  const markFailed = async err => {
    try {
      const db = await getDb();
      db.run("UPDATE videos SET status = 'failed', error = ?, progress = ?, updated_at = datetime('now') WHERE id = ?", [err.message, JSON.stringify({step:'failed',message:err.message,pct:0}), videoId]);
      await saveAndClose(db);
    } catch (dbError) { console.error('[queue] Unable to mark failed job:', dbError.message); }
  };
  try {
    await acquireSlot();
  } catch (err) {
    await markFailed(err);
    return;
  }
  try { await operation(); }
  catch (err) { await markFailed(err); }
  finally { finishGeneration(); }
}

async function updateDebug(videoId, info) {
  try {
    const db = await getDb();
    // Read existing debug_info and merge (use prepare, not exec — exec ignores params)
    let existing = {};
    try {
      const stmt = db.prepare('SELECT debug_info FROM videos WHERE id = ?');
      stmt.bind([videoId]);
      if (stmt.step()) {
        existing = JSON.parse(stmt.getAsObject().debug_info || '{}');
      }
      stmt.free();
    } catch (e) {
      console.error('[updateDebug] read error:', e.message);
    }
    const merged = { ...existing, ...info, _updated: new Date().toISOString() };
    db.run('UPDATE videos SET debug_info = ?, updated_at = datetime(\'now\') WHERE id = ?', [JSON.stringify(merged), videoId]);
    await saveAndClose(db);
  } catch (e) {
    console.error('[updateDebug] error:', e.message);
  }
}

// POST /api/video/generate
router.post('/prompt-assist', async (req, res) => {
  const { prompt, audience = '', style = '', goal = '', duration = 10 } = req.body || {};
  if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 12000) {
    return res.status(400).json({ error: 'A prompt of up to 12000 characters is required.' });
  }
  if (!process.env.GEMINI_API_KEY) return res.status(503).json({ error: 'GEMINI_API_KEY is not configured.' });
  try {
    const model = new GoogleGenerativeAI(process.env.GEMINI_API_KEY).getGenerativeModel({ model: 'gemini-3.5-flash' });
    const result = await model.generateContent(`You are a video creative director. Rewrite the user's idea into a clear, actionable brief for an animated video composition. Preserve their intent and language, avoid inventing factual claims, and specify visual direction, scene progression, on-screen text, motion and ending. Preserve every asset reference of the form @[name](id) exactly as written, including its ID. Return only the improved brief, no markdown fences.\nLanguage: write the brief in the language of the idea; the video is in the language the idea asks for, if it names one.\nDuration: ${Math.min(120, Math.max(1, Number(duration) || 10))} seconds\nAudience: ${String(audience).slice(0, 500)}\nVisual style: ${String(style).slice(0, 500)}\nGoal: ${String(goal).slice(0, 500)}\nIdea: ${prompt}`);
    const suggestion = result.response.text().trim();
    const mentions = [...prompt.matchAll(/@\[[^\]]+\]\([0-9a-f-]{36}\)/gi)].map(match => match[0]);
    if (mentions.some(mention => !suggestion.includes(mention))) return res.status(502).json({ error: 'The assistant changed a media reference. Please try again.' });
    res.json({ prompt: suggestion });
  } catch (err) {
    console.error('[prompt-assist]', err.message);
    res.status(502).json({ error: 'Prompt assistant is unavailable. Please try again.' });
  }
});

router.post('/storyboard', async (req, res) => {
  const { prompt, duration = 10 } = req.body || {};
  if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 12000) return res.status(400).json({error:'A valid brief is required.'});
  if (!process.env.GEMINI_API_KEY) return res.status(503).json({error:'GEMINI_API_KEY is not configured.'});
  try {
    const model = new GoogleGenerativeAI(process.env.GEMINI_API_KEY).getGenerativeModel({model:'gemini-3.5-flash'});
    const result = await model.generateContent(`Create a concise storyboard for a ${Math.min(120,Math.max(1,Number(duration)||10))}-second HyperFrames composition from this brief. Preserve any asset mentions @[name](id) exactly. Return JSON only: an array of 1 to 8 objects with "title", "description", and "duration" in seconds. Use the language of the brief. The durations should add up to the total. Brief:\n${prompt}`);
    const raw = result.response.text().trim().replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,'');
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed) || !parsed.length || parsed.length > 8 || parsed.some(scene => typeof scene.title !== 'string' || typeof scene.description !== 'string' || !Number.isFinite(Number(scene.duration)) || Number(scene.duration) <= 0)) throw new Error('Invalid storyboard');
    res.json({scenes:parsed.map(scene => ({title:scene.title.slice(0,200),description:scene.description.slice(0,2000),duration:Number(scene.duration)}))});
  } catch (err) { console.error('[storyboard]',err.message); res.status(502).json({error:'Storyboard unavailable. Please try again.'}); }
});

/** The video a brief asks to be summarised: a YouTube material, or an uploaded clip. */
async function sourceVideoOf(prompt, projectId) {
  const assets = projectId ? await studioRead(data => data.assets.filter(item => item.projectId === projectId)) : [];
  const linked = findLinkAsset(prompt, assets);
  if (linked) return { url: linked.youtube.url, assetId: linked.id, settings: linked.youtube };
  const asset = findVideoAsset(prompt, assets);
  if (asset) return { assetId: asset.id };
  // Without the video itself, the "summary" of a bare link would be invented.
  if (findVideoLink(prompt) && asksForSummary(prompt)) throw Object.assign(new Error('Pentru un video-sumar, adaugă linkul YouTube în „Materiale” și menționează-l în brief cu @.'), { status: 400 });
  return null;
}

const orientationOf = (width, height) => !width || !height ? '' : width > height ? 'landscape' : width < height ? 'portrait' : 'square';

/**
 * Materials a brief or an adjustment asks for in words, and those it asks to be
 * searched: they join the version. A failure here only leaves a warning.
 */
async function addBriefMaterials(videoId, version, text, orientation, pct) {
  await updateProgress(videoId, 'choosing_materials', '🗂️ Se aleg materialele cerute...', pct);
  try {
    const { assets, found, problems } = await materialsForBrief({ projectId: version.projectId, brief: text, skip: version.assets.map(asset => asset.id), orientation,
      onSearch: searches => updateProgress(videoId, 'searching_materials', `🔎 Caut pe Pexels: ${searches.map(item => item.query).join(', ')}`.slice(0, 200), pct + 1) });
    const wanted = [...assets.map(asset => ({ id: asset.id, name: asset.name })), ...found.map(({ asset, purpose }) => ({ id: asset.id, name: asset.name, purpose }))];
    const next = wanted.length ? await reviseVersion(version, { assetIds: wanted.map(item => item.id) }) : version;
    if (wanted.length || problems.length) await updateDebug(videoId, { brief_materials: { project: assets.map(asset => asset.name), stock: found.map(entry => entry.asset.name) } });
    return { version: next, wanted, problems: [...problems] };
  } catch (e) {
    console.warn('[materials] could not choose:', e.message);
    return { version, wanted: [], problems: [`Materialele cerute nu au putut fi alese: ${e.message.slice(0, 200)}`] };
  }
}

/** Tell the model which paths the asked materials have. */
function materialsSection(wanted, assets) {
  const lines = wanted.map(item => ({ ...item, asset: assets.find(asset => asset.id === item.id) })).filter(item => item.asset)
    .map(({ asset, purpose }) => `- ${asset.name} (${asset.kind}): ${asset.path}${purpose ? ` — ${purpose}` : ''}`);
  return lines.length ? `\n\n## Materials chosen for this request\nThe request asks for these ${lines.length} materials. Show every one of them, each clearly visible:\n${lines.join('\n')}` : '';
}

function unusedProblem(left, wanted) {
  const unused = (left || []).filter(asset => wanted.some(item => item.id === asset.id));
  return unused.length ? [`${unused.length} materiale cerute nu au ajuns în video: ${unused.map(asset => asset.name).join(', ')}`.slice(0, 600)] : [];
}

/** The look at the frames is optional: it is turned on in the general settings. */
async function lookIfAsked(videoId, options, pct) {
  const enabled = await readSettings().then(settings => settings.ai.visualCheck, () => false);
  return enabled ? visualCheck({ ...options, onProgress: message => updateProgress(videoId, 'ai_working', message.slice(0, 200), pct) }) : options.problems;
}

/** Narration lengthens scenes, so the result is checked once more before it is reported. */
async function reportJob(videoId, engine, made, problems) {
  try {
    // Narration may have made the video longer; the planned length no longer holds.
    const { duration, ...constraints } = made.constraints;
    const final = (await validateComposition({ engine, ...constraints, runtime: false })).problems;
    const all = [...new Map([...problems.filter(item => item.code === 'runtime_error'), ...final].map(item => [item.message, item])).values()];
    const left = [...made.plan.notes, ...all.map(item => item.message)];
    await updateDebug(videoId, { ai: await made.job.close(made.version, all), ...(left.length ? { quality_error: left.join(' · ').slice(0, 600) } : {}) });
  } catch (err) { console.warn('[engine] the result could not be reported:', err.message); }
}

/** The adjustment made with tools; what could not be fixed is shown as warnings. */
async function adjustAgent(videoId, { engine, original, version, parentVersion, orientation }) {
  const job = createJob();
  const recap = await sourceVideoOf(parentVersion.prompt, version.projectId).then(Boolean, () => true);
  await updateProgress(videoId, 'ai_working', `🤖 AI (${engineModels().planner}) analizează compoziția și cererea...`, 10);
  let pct = 10;
  const result = await adjustWithTools({ engine, original, version, parentVersion, orientation, recap, job,
    onProgress: message => updateProgress(videoId, 'ai_working', message.slice(0, 200), pct = Math.min(30, pct + 2)) });
  const problems = result.changed ? await lookIfAsked(videoId, { engine, problems: result.problems, job }, 32) : result.problems;
  const left = problems.map(item => item.message);
  if (!result.changed) left.unshift(`Compoziția nu a fost modificată${result.summary ? `: ${result.summary}` : '.'}`);
  await updateDebug(videoId, { ai: { ...await job.close(result.version, problems), summary: result.summary }, ...(left.length ? { quality_error: left.join(' · ').slice(0, 600) } : {}) });
  return result.version;
}

const countScenes = html => { try { return describeScenes(html).scenes.length; } catch { return 0; } };

/** What the validator finds goes back to the model once; what stays is shown. */
async function checkQuality(videoId, engine, prompt, assets, pct) {
  try {
    await updateProgress(videoId, 'validating', '🔍 Verific compoziția: lint, fișiere lipsă, scripturi...', pct);
    const left = await correctComposition({ engine, prompt, assets,
      onStart: problems => updateProgress(videoId, 'fixing', `🛠️ Corectez cu AI ${problems.length === 1 ? 'o problemă' : `${problems.length} probleme`}: ${problems[0].message}`.slice(0, 200), pct) });
    if (left.length) await updateDebug(videoId, { quality_error: left.map(item => item.message).join(' · ').slice(0, 600) });
  } catch (err) { console.warn('[quality] check failed:', err.message); }
}

/** Files the composition names but does not have are replaced, or reported. */
async function checkMedia(videoId, workDir, prompt, assets, pct) {
  try {
    const left = await repairMissingMedia({ file: path.join(workDir, 'index.html'), prompt, assets,
      onRetry: () => updateProgress(videoId, 'placing_materials', '🖼️ Se înlocuiesc fișierele care lipsesc...', pct) });
    return left.length ? [`${left.length} fișiere din video nu există și vor apărea goale: ${left.join(', ')}`.slice(0, 600)] : [];
  } catch (e) {
    console.warn('[materials] could not check the media:', e.message);
    return [`Nu s-au putut înlocui fișierele lipsă: ${e.message.slice(0, 200)}`];
  }
}

/** YouTube materials of a project. They have no file, so versions do not list them. */
const linkedVideos = projectId => studioRead(data => data.assets.filter(asset => asset.projectId === projectId && isLinkAsset(asset)));

/** The art directions of a project's videos, newest first, each once. */
const recentDirections = projectId => studioRead(data => [...new Set(data.versions.filter(version => version.projectId === projectId)
  .sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map(version => version.settings?.artDirection).filter(Boolean))]);

// The title shown before a video is added, from YouTube's public embed information.
router.get('/source-info', async (req, res) => {
  const link = findVideoLink(req.query.url);
  if (!link) return res.status(400).json({ error: 'Link video invalid.' });
  try { res.json(await videoInfo(link.url)); }
  catch (err) { res.status(err.status || 502).json({ error: err.message }); }
});

router.post('/generate', rateLimitGenerate, async (req, res) => {
  let pendingVersion = null;
  try {
    const { prompt } = req.body;
    let { options = {} } = req.body;
    if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 100000 || !options || typeof options !== 'object' || Array.isArray(options)) {
      return res.status(400).json({ error: 'Prompt is required' });
    }
    if (options.mediaUrls !== undefined && (!Array.isArray(options.mediaUrls) || options.mediaUrls.length > 10 || options.mediaUrls.some(value => {
      try { return typeof value !== 'string' || value.length > 2048 || !['http:', 'https:'].includes(new URL(value).protocol); } catch { return true; }
    }))) return res.status(400).json({ error: 'mediaUrls must contain at most 10 valid HTTP(S) URLs.' });

    const videoId = crypto.randomUUID();
    const quality = options.quality || 'draft';
    const sourceVideo = await sourceVideoOf(prompt, options.projectId);
    // A YouTube material carries its own choices; for an uploaded clip they come with the request.
    const chosen = sourceVideo?.settings;
    if (sourceVideo && (chosen ? chosen.rights : options.sourceRights) !== true) return res.status(400).json({ error: 'Confirmă că ai dreptul să folosești secvențe din videoclipul sursă.' });
    const choices = sourceVideo ? analysisChoices(chosen || { from: options.sourceFrom, to: options.sourceTo, frames: options.sourceFrames }) : null;
    // The narration of a recap is written from the source, never from an earlier script.
    if (chosen) options = { ...options, duration: chosen.duration, useAudio: chosen.narration, audioPrompt: '' };
    // A recap needs room for its points.
    const duration = Math.min(Math.max(parseInt(options.duration) || 10, sourceVideo ? 30 : 1), 120);
    const audioPrompt = options.audioPrompt || '';
    const sourceUrl = options.sourceUrl || '';
    const initialProgress = JSON.stringify({ step: 'queued', message: 'In queue...', pct: 0 });

    // Chosen here, not by the request, and kept with the version.
    const direction = chooseDirection({ style: options.artStyle, ownLook: !!(String(options.creativeStyle || '').trim() || sourceUrl),
      recent: options.projectId ? await recentDirections(options.projectId) : [] });
    options = { ...options, artDirection: direction?.id || null };

    const voiceName = options.voiceName || 'Kore';
    let version = null;
    if (options.projectId) {
      version = await createPipelineVersion({ projectId: options.projectId, videoId, prompt, settings: { ...options, duration }, assetIds: options.assetIds || [] });
      pendingVersion = version;
    } else if (options.assetIds?.length) {
      return res.status(400).json({ error: 'A project is required for assets.' });
    }

    const db = await getDb();

    if (sourceUrl) {
      db.run(`INSERT INTO videos (id, prompt, quality, status, source_url, progress, tts_voice) VALUES (?, ?, ?, 'generating', ?, ?, ?)`,
        [videoId, prompt, quality, sourceUrl, initialProgress, voiceName]);
    } else {
      db.run(`INSERT INTO videos (id, prompt, quality, status, progress, tts_voice) VALUES (?, ?, ?, 'generating', ?, ?)`,
        [videoId, prompt, quality, initialProgress, voiceName]);
    }
    await saveAndClose(db);
    pendingVersion = null;

    void runQueued(videoId, () => generateInBackground(videoId, prompt, { ...options, duration, audioPrompt, sourceUrl, sourceVideo: sourceVideo && { ...sourceVideo, ...choices }, tts_voice: voiceName, version, chooseMaterials: true }));

    res.status(202).json({
      videoId,
      ...(version ? { versionId: version.id } : {}),
      status: 'generating',
      progress: { step: 'queued', message: 'In queue...', pct: 0 },
    });
  } catch (err) {
    if (pendingVersion) await discardPipelineVersion(pendingVersion).catch(() => {});
    console.error('[generate] error:', err);
    res.status(err.status || 500).json({ error: err.message });
  }
});

// Adjust creates a new version and workspace; the parent composition is never changed.
router.post('/:id/adjust', rateLimitGenerate, async (req, res) => {
  let pendingVersion = null;
  try {
    const { projectId, parentVersionId, instruction, assetIds = [] } = req.body || {};
    if (typeof instruction !== 'string' || !instruction.trim() || instruction.length > 100000) return res.status(400).json({ error: 'An adjustment instruction is required.' });
    const parentVersion = await getPipelineVersion(projectId, parentVersionId);
    if (!parentVersion || parentVersion.videoId !== req.params.id) return res.status(404).json({ error: 'Parent version not found.' });
    const db = await getDb();
    const parent = queryOne(db, 'SELECT * FROM videos WHERE id = ?', [req.params.id]);
    db.close();
    if (!parent || !['ready', 'composition_ready'].includes(parent.status) || !parent.composition_path) return res.status(409).json({ error: 'Parent composition is not ready.' });
    try { await fs.access(path.join(parent.composition_path, 'index.html')); }
    catch { return res.status(409).json({ error: 'Parent composition is missing.' }); }
    const videoId = crypto.randomUUID();
    const version = await createPipelineVersion({ projectId, videoId, parentId: parentVersionId, prompt: parentVersion.prompt, instruction: instruction.trim(), settings: parentVersion.settings, assetIds });
    pendingVersion = version;
    const childDb = await getDb();
    const initialProgress = JSON.stringify({ step:'queued', message:'In queue...', pct:0 });
    childDb.run(`INSERT INTO videos (id, prompt, quality, status, source_url, progress, tts_text, tts_voice) VALUES (?, ?, ?, 'generating', ?, ?, ?, ?)`, [videoId, parentVersion.prompt, parent.quality || 'draft', parent.source_url || '', initialProgress, parent.tts_text || '', parent.tts_voice || 'Kore']);
    await saveAndClose(childDb);
    pendingVersion = null;
    void runQueued(videoId, () => adjustInBackground(videoId, parent, parentVersion, version));
    res.status(202).json({ videoId, versionId:version.id, status:'generating', progress:{ step:'queued', message:'In queue...', pct:0 } });
  } catch (err) {
    if (pendingVersion) await discardPipelineVersion(pendingVersion).catch(() => {});
    res.status(err.status || 500).json({ error: err.message });
  }
});

async function adjustInBackground(videoId, parent, parentVersion, version) {
  const workDir = path.join(projectDir(version.projectId), 'versions', version.id, 'composition');
  try {
    await updateProgress(videoId, 'initializing', 'Se pregătește o versiune nouă...', 5);
    await fs.mkdir(path.dirname(workDir), {recursive:true});
    await fs.cp(parent.composition_path, workDir, {recursive:true, errorOnExist:true});
    const original = stripWatermark(await fs.readFile(path.join(workDir, 'index.html'), 'utf8'));
    const frame = describeScenes(original);
    const engine = new HyperFramesEngine(workDir);
    if (useTools('ADJUST')) {
      version = await adjustAgent(videoId, { engine, original, version, parentVersion, orientation: orientationOf(frame.width, frame.height) });
    } else {
    // Materials the adjustment asks for in words join the version before it is applied.
    const asked = await addBriefMaterials(videoId, version, version.instruction, orientationOf(frame.width, frame.height), 8);
    version = asked.version;
    const problems = asked.problems;
    const assets = await materializeVersionAssets(version, workDir);
    await updateProgress(videoId, 'generating_composition', `✏️ AI (${COMPOSER_MODEL}) rescrie compoziția cu ajustarea cerută. Durează de obicei 30–120 s.`, 15);
    const instruction = resolveMentions(version.instruction, assets) + materialsSection(asked.wanted, assets);
    const revised = await adjustComposition({ html: original, prompt: resolveMentions(parentVersion.prompt, assets), instruction, assets, threeMode: version.settings?.threeD });
    const file = path.join(workDir, 'index.html');
    await fs.writeFile(file, repairComposition(normalizeCompositionDuration(revised, undefined, readCompositionDuration(original))), 'utf8');
    if (asked.wanted.length) {
      try {
        const left = await useMaterials({ file, prompt: instruction, assets, required: assets.filter(asset => asked.wanted.some(item => item.id === asset.id)),
          onRetry: () => updateProgress(videoId, 'placing_materials', '🎞️ Se adaugă materialele cerute în scene...', 22) });
        problems.push(...unusedProblem(left, asked.wanted));
      } catch (e) { console.warn('[adjust] Could not place the asked materials:', e.message); }
    }
    problems.push(...await checkMedia(videoId, workDir, instruction, assets, 24));
    if (problems.length) await updateDebug(videoId, { materials_error: problems.join(' · ') });
    await checkThree(videoId, engine, resolveMentions(parentVersion.prompt, assets), assets, 25);
    await checkQuality(videoId, engine, instruction, assets, 30);
    }
    await updateProgress(videoId, 'updating_brief', '📝 Actualizez brief-ul versiunii...', 35);
    let brief;
    try { brief = await rewriteBrief({ brief: parentVersion.prompt, instruction: version.instruction, assets: [...version.assets, ...await linkedVideos(version.projectId)] }); }
    catch (err) {
      console.warn('[adjust] brief rewrite failed:', err.message);
      brief = `${parentVersion.prompt}\n\nAjustare: ${version.instruction}`;
    }
    const duration = Math.round(readCompositionDuration(await fs.readFile(path.join(workDir, 'index.html'), 'utf8')) || 0);
    await reviseVersion(version, { prompt: brief, settings: { ...version.settings, ...(duration ? { duration: Math.min(duration, 120) } : {}) } });
    const script = await readScript(workDir);
    if (script) {
      try { await applyNarration({ workDir, html: await fs.readFile(path.join(workDir, 'index.html'), 'utf8'), script }); }
      catch (err) { console.warn('[adjust] narration could not be rebuilt:', err.message); }
    }
    const lint = await engine.lint();
    await updateDebug(videoId, { lint, parentVideoId:parent.id, parentVersionId:parentVersion.id });

    const db = await getDb();
    const progress = JSON.stringify({ step:'composition_ready', message:'Versiune pregătită pentru previzualizare', pct:45 });
    const parentTts = parent.tts_path ? path.relative(parent.composition_path, parent.tts_path) : null;
    const ttsPath = parentTts && !parentTts.startsWith('..') && !path.isAbsolute(parentTts) ? path.join(workDir, parentTts) : null;
    db.run("UPDATE videos SET status = 'composition_ready', prompt = ?, composition_path = ?, tts_path = ?, progress = ?, updated_at = datetime('now') WHERE id = ?", [brief, workDir, ttsPath, progress, videoId]);
    await saveAndClose(db);
  } catch (err) {
    try {
      const db = await getDb();
      db.run("UPDATE videos SET status = 'failed', error = ?, progress = ?, updated_at = datetime('now') WHERE id = ?", [err.message, JSON.stringify({step:'failed', message:err.message, pct:0}), videoId]);
      await saveAndClose(db);
    } catch {}
  }
}

// "Surprise me": a new version with a different creative approach to the same goal.
router.post('/:id/surprise', rateLimitGenerate, async (req, res) => {
  let pendingVersion = null;
  try {
    const { projectId, parentVersionId } = req.body || {};
    const parentVersion = await getPipelineVersion(projectId, parentVersionId);
    if (!parentVersion || parentVersion.videoId !== req.params.id) return res.status(404).json({ error: 'Parent version not found.' });
    if (!process.env.GEMINI_API_KEY) return res.status(503).json({ error: 'GEMINI_API_KEY is not configured.' });
    const parent = await findVideo(req.params.id);
    if (!parent || !['ready', 'composition_ready'].includes(parent.status) || !parent.composition_path) return res.status(409).json({ error: 'Parent composition is not ready.' });
    const videoId = crypto.randomUUID();
    const version = await createPipelineVersion({ projectId, videoId, parentId: parentVersionId, prompt: parentVersion.prompt, instruction: 'Surprinde-mă', settings: parentVersion.settings });
    pendingVersion = version;
    const db = await getDb();
    db.run(`INSERT INTO videos (id, prompt, quality, status, source_url, progress, tts_voice) VALUES (?, ?, ?, 'generating', ?, ?, ?)`,
      [videoId, parentVersion.prompt, parent.quality || 'draft', parent.source_url || '', JSON.stringify({ step: 'queued', message: 'In queue...', pct: 0 }), parent.tts_voice || 'Kore']);
    await saveAndClose(db);
    pendingVersion = null;
    void runQueued(videoId, () => surpriseInBackground(videoId, parent, parentVersion, version));
    res.status(202).json({ videoId, versionId: version.id, status: 'generating' });
  } catch (err) {
    if (pendingVersion) await discardPipelineVersion(pendingVersion).catch(() => {});
    res.status(err.status || 500).json({ error: err.message });
  }
});

/** The new concept brings its own look; only a direction picked by the person stays. */
const surpriseSettings = (settings, { duration, composition, useAudio, narration }) => ({ ...settings, duration, width: composition.width, height: composition.height, useAudio, audioPrompt: narration,
  artDirection: chooseDirection({ style: settings.artStyle, ownLook: true })?.id || null });

/** Record the new concept on the version and its video. */
async function applySurprise(videoId, version, { brief, next, plan, parentVersion, stock, assetIds = [] }) {
  const revised = await reviseVersion(version, { prompt: brief, instruction: `Surprinde-mă: ${plan.concept}. ${plan.changes}`, settings: next, assetIds });
  const db = await getDb();
  db.run('UPDATE videos SET prompt = ? WHERE id = ?', [brief, videoId]);
  await saveAndClose(db);
  await updateDebug(videoId, { surprise: { intent: plan.intent, concept: plan.concept, stock }, parentVersionId: parentVersion.id });
  return revised;
}

// Failures before generation are reported by runQueued; generation reports its own.
async function surpriseInBackground(videoId, parent, parentVersion, version) {
  await updateProgress(videoId, 'surprise_analysis', '✨ Analizez scopul videoclipului...', 4);
  const html = await fs.readFile(path.join(parent.composition_path, 'index.html'), 'utf8');
  const composition = describeScenes(normalizeCompositionDuration(html));
  const settings = parentVersion.settings || {};
  const duration = Math.min(Math.max(parseInt(settings.duration, 10) || Math.round(composition.duration) || 10, 1), 120);
  const useAudio = !!(settings.useAudio || settings.audioPrompt);
  const direction = [settings.audience && `Audience: ${settings.audience}`, settings.creativeStyle && `Visual style: ${settings.creativeStyle}`, settings.creativeGoal && `Goal: ${settings.creativeGoal}`].filter(Boolean).join('. ');
  if (useTools('SURPRISE')) {
    const job = createJob();
    const recap = await sourceVideoOf(parentVersion.prompt, version.projectId).then(Boolean, () => true);
    let pct = 5;
    const planned = await planSurpriseWithTools({ version, brief: direction ? `${parentVersion.prompt}\n\n${direction}` : parentVersion.prompt, composition, duration, narration: useAudio, recap, threeD: settings.threeD, job,
      onProgress: message => updateProgress(videoId, 'surprise_analysis', message.slice(0, 200), pct = Math.min(9, pct + 1)) });
    const { plan } = planned;
    const brief = briefWithMaterials(plan.brief, [...planned.version.assets, ...await linkedVideos(version.projectId)], planned.added);
    const next = surpriseSettings(settings, { duration, composition, useAudio, narration: plan.narration });
    const stock = planned.added.filter(entry => entry.asset.stock).map(entry => ({ type: entry.asset.kind, name: entry.asset.name, purpose: entry.purpose }));
    const revised = await applySurprise(videoId, planned.version, { brief, next, plan, parentVersion, stock });
    await generateInBackground(videoId, brief, { ...next, quality: parent.quality || 'draft', version: revised, plan, job, tts_voice: parent.tts_voice || 'Kore', voiceName: next.voiceName || parent.tts_voice || 'Kore' });
    return;
  }
  const plan = await planSurprise({ brief: direction ? `${parentVersion.prompt}\n\n${direction}` : parentVersion.prompt, scenes: composition.scenes, assets: version.assets, duration,
    width: composition.width, height: composition.height, narration: useAudio, stockAvailable: !!process.env.PEXELS_API_KEY });
  if (plan.stock.length) await updateProgress(videoId, 'surprise_stock', `✨ ${plan.concept}: aleg materiale de pe Pexels...`, 7);
  const orientation = composition.width > composition.height ? 'landscape' : composition.width < composition.height ? 'portrait' : 'square';
  const added = await gatherStock(version.projectId, plan.stock, { concept: `${plan.concept}. ${plan.intent}`, orientation });
  const brief = surpriseBrief(plan.brief, [...version.assets, ...await linkedVideos(version.projectId)], added);
  const next = surpriseSettings(settings, { duration, composition, useAudio, narration: plan.narration });
  const revised = await applySurprise(videoId, version, { brief, next, plan, parentVersion, stock: plan.stock, assetIds: added.map(entry => entry.asset.id) });
  await generateInBackground(videoId, brief, { ...next, quality: parent.quality || 'draft', useStockVideo: false, version: revised, requiredAssetIds: added.map(entry => entry.asset.id), tts_voice: parent.tts_voice || 'Kore', voiceName: next.voiceName || parent.tts_voice || 'Kore' });
  if (!added.length) return;
  // Say which new materials are really on screen.
  const finished = await fs.readFile(path.join(projectDir(version.projectId), 'versions', version.id, 'composition', 'index.html'), 'utf8').catch(() => '');
  if (!finished) return;
  const unused = added.filter(entry => !finished.includes(mediaPath(entry.asset)));
  const names = list => list.map(entry => entry.asset.name).join(', ');
  const used = added.filter(entry => !unused.includes(entry));
  await reviseVersion(revised, { instruction: `Surprinde-mă: ${plan.concept}. ${plan.changes}${used.length ? ` Materiale noi folosite: ${names(used)}.` : ''}${unused.length ? ` Descărcate, dar nefolosite: ${names(unused)}.` : ''}` });
}

/** Check the 3D scenes of a new composition; what could not be corrected is shown as a warning. */
async function checkThree(videoId, engine, prompt, assets, pct) {
  try {
    const problems = await verifyThree({ engine, prompt, assets,
      onStart: () => updateProgress(videoId, 'checking_3d', '🧊 Verific scenele 3D rulând video-ul în browser (până la 3 min)...', pct),
      onFix: problems => updateProgress(videoId, 'fixing_3d', `🧊 Corectez scenele 3D cu AI: ${problems?.[0] || ''}`.slice(0, 200), pct) });
    if (problems.length) await updateDebug(videoId, { three_error: problems.join(' · ') });
  } catch (err) { console.warn('[three] check failed:', err.message); }
}

/** Generate a missing voice (imported versions) and remember where it is. */
async function restoreVoice(videoId, compositionPath) {
  const file = await ensureNarration(compositionPath);
  if (!file) return;
  const db = await getDb();
  db.run('UPDATE videos SET tts_path = ? WHERE id = ?', [file, videoId]);
  await saveAndClose(db);
  await updateDebug(videoId, { audio_error: null });
}

/** The public view of a video row, shared by the status and events routes. */
function statusPayload(video) {
  let progress = { step: video.status, message: '', pct: 0 };
  try { progress = JSON.parse(video.progress || '{}'); } catch {}
  let debugInfo = null;
  try { debugInfo = JSON.parse(video.debug_info || '{}'); } catch {}
  const viewable = video.status === 'composition_ready' || video.status === 'ready';
  return {
    videoId: video.id,
    status: video.status,
    progress,
    debugInfo,
    prompt: video.prompt,
    tts_text: video.tts_text || '',
    tts_voice: video.tts_voice || 'Kore',
    previewUrl: viewable ? `/api/video/${video.id}/preview` : null,
    compositionUrl: viewable ? `/api/video/${video.id}/composition` : null,
    downloadUrl: video.status === 'ready' ? `/api/video/${video.id}/download` : null,
    error: video.error,
    warnings: [['render', viewable ? video.error : null], ['audio', debugInfo?.audio_error], ['3d', debugInfo?.three_error], ['materials', debugInfo?.materials_error], ['quality', debugInfo?.quality_error]]
      .filter(([, message]) => message).map(([type, message]) => ({ type, message })),
    createdAt: video.created_at,
  };
}

async function findVideo(id) {
  const db = await getDb();
  try { return queryOne(db, 'SELECT * FROM videos WHERE id = ?', [id]); }
  finally { db.close(); }
}

// GET /api/video/:id/status
router.get('/:id/status', async (req, res) => {
  try {
    const video = await findVideo(req.params.id);
    if (!video) return res.status(404).json({ error: 'Video not found' });
    res.json(statusPayload(video));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/video/:id/events — Server-Sent Events: the current status, then every change.
router.get('/:id/events', async (req, res) => {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.flushHeaders();
  let closed = false, sending = false, changed = false, last = '';
  const send = async () => {
    if (sending) { changed = true; return; }
    sending = true;
    try {
      do {
        changed = false;
        const video = await findVideo(req.params.id);
        if (closed) return;
        if (!video) { res.write('event: gone\ndata: {}\n\n'); return; }
        const data = JSON.stringify(statusPayload(video));
        if (data !== last) { last = data; res.write(`data: ${data}\n\n`); }
      } while (changed);
    } catch (err) {
      console.error('[events]', err.message);
    } finally { sending = false; }
  };
  // Keeps proxies from closing a quiet stream during long renders.
  const heartbeat = setInterval(() => res.write(': keep-alive\n\n'), 25000);
  videoChanges.on('saved', send);
  res.on('close', () => { closed = true; clearInterval(heartbeat); videoChanges.off('saved', send); });
  await send();
});

// GET /api/video/:id/preview — the video preview as a page of its own
router.get('/:id/preview', async (req, res) => {
  try {
    const video = await findVideo(req.params.id);
    if (!video) return res.status(404).json({ error: 'Not found' });
    if (video.status !== 'composition_ready' && video.status !== 'ready') {
      return res.status(400).json({ error: 'Preview not available yet' });
    }
    if (!video.composition_path) return res.status(400).json({ error: 'No composition path' });
    const { width, height } = describeScenes(await fs.readFile(path.join(video.composition_path, 'index.html'), 'utf-8'));
    res.type('html').send(previewPage({ source: `/api/video/${video.id}/composition`, width, height }));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/video/:id/composition — serves raw composition HTML (no injected preview script)
// Used by <hyperframes-player> which has its own timeline discovery
router.get('/:id/composition', async (req, res) => {
  try {
    // Opened as a page, the raw composition has no controls; show the player instead.
    if (req.get('sec-fetch-dest') === 'document') return res.redirect(`/api/video/${encodeURIComponent(req.params.id)}/preview`);
    const db = await getDb();
    const video = queryOne(db, 'SELECT * FROM videos WHERE id = ?', [req.params.id]);
    db.close();

    if (!video) return res.status(404).json({ error: 'Not found' });
    if (video.status !== 'composition_ready' && video.status !== 'ready') {
      return res.status(400).json({ error: 'Composition not available yet' });
    }
    if (!video.composition_path) return res.status(400).json({ error: 'No composition path' });

    // A preview without its voice is still useful; the reason is shown with the status.
    try { await restoreVoice(video.id, video.composition_path); }
    catch (err) {
      console.warn('[composition] voice not restored:', err.message);
      await updateDebug(video.id, { audio_error: err.message });
    }
    const htmlPath = path.join(video.composition_path, 'index.html');
    const prepared = await prepareComposition(await fs.readFile(htmlPath, 'utf-8'));
    // The editor selects elements in the picture by their edit ids.
    const html = withPreviewRuntime(req.query.edit ? annotate(prepared) : prepared);

    res.set({ 'Content-Type': 'text/html', 'Content-Security-Policy': COMPOSITION_POLICY });
    res.send(html);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Serve only known media directories within the immutable composition workspace.
router.get('/:id/:folder/:file', async (req, res, next) => {
  try {
    if (!['assets', 'media', 'audio', 'stock'].includes(req.params.folder)) return next();
    const db = await getDb();
    const video = queryOne(db, 'SELECT * FROM videos WHERE id = ?', [req.params.id]);
    db.close();

    if (!video || !video.composition_path) {
      return res.status(404).json({ error: 'Not found' });
    }

    const folderPath = path.resolve(video.composition_path, req.params.folder);
    const filePath = path.resolve(folderPath, req.params.file);
    if (!filePath.startsWith(folderPath + path.sep)) {
      return res.status(403).json({ error: 'Forbidden' });
    }

    res.sendFile(filePath, (err) => {
      // Players abort media requests while seeking; replying twice would crash the server.
      if (err && !res.headersSent) res.status(404).json({ error: 'File not found' });
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/video/:id/render — trigger MP4 render from existing composition
// Starts render in background, returns immediately
router.post('/:id/render', async (req, res) => {
  try {
    const db = await getDb();
    const video = queryOne(db, 'SELECT * FROM videos WHERE id = ?', [req.params.id]);
    if (!video) { db.close(); return res.status(404).json({ error: 'Not found' }); }
    // A finished video can be rendered again, e.g. after changing the watermark.
    if (video.status !== 'composition_ready' && video.status !== 'ready') {
      db.close();
      return res.status(400).json({ error: `Cannot render: current status is '${video.status}'. Expected 'composition_ready' or 'ready'.` });
    }
    if (!video.composition_path) { db.close(); return res.status(400).json({ error: 'No composition path' }); }

    let options;
    try {
      options = renderOptions(req.body, video.quality);
      if (options.scale > 1) options.resolution = resolutionPreset(await fs.readFile(path.join(video.composition_path, 'index.html'), 'utf8'), options.scale);
    } catch (err) { db.close(); return res.status(err.status || 500).json({ error: err.message }); }

    const initial = { step: 'rendering_video', message: '🎬 Se pregătește randarea...', pct: 2 };
    const renderProgress = JSON.stringify(initial);

    // The status check and transition share one database lease, so two render
    // requests cannot both start work for the same composition.
    db.run("UPDATE videos SET status = 'rendering', error = NULL, progress = ?, updated_at = datetime('now') WHERE id = ?", [renderProgress, video.id]);
    await saveAndClose(db);

    // Start render in background
    renderInBackground(video.id, video.composition_path, options);

    res.status(202).json({ videoId: video.id, status: 'rendering', progress: initial });
  } catch (err) {
    console.error('[render] error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

/** What the renderer reports, in words for the progress screen. */
function renderMessage(step) {
  const frame = /(streaming|capturing|encoding) frame (\d+)\/(\d+)/i.exec(step);
  if (frame) return `${/encoding/i.test(frame[1]) ? '📦 Se codează' : '🎬 Se randează'} cadrul ${frame[2]} din ${frame[3]}`;
  return /assembl|complete|mux|final/i.test(step) ? '📦 Se finalizează...' : '🎬 Se pregătește randarea...';
}

/**
 * A failed render leaves the composition as it was, so it can be tried again;
 * an earlier MP4 of the same version stays available.
 */
async function renderFailed(videoId, message) {
  const db = await getDb();
  const video = queryOne(db, 'SELECT render_path FROM videos WHERE id = ?', [videoId]);
  const status = video?.render_path && existsSync(video.render_path) ? 'ready' : 'composition_ready';
  db.run("UPDATE videos SET status = ?, error = ?, progress = ?, updated_at = datetime('now') WHERE id = ?",
    [status, message, JSON.stringify({ step: 'render_failed', message: 'Randarea nu a reușit.', pct: status === 'ready' ? 100 : 45 }), videoId]);
  await saveAndClose(db);
}

// Background render — takes existing composition and renders MP4
async function renderInBackground(videoId, compositionPath, { quality, fps, scale, resolution }) {
  try {
    const { HyperFramesEngine } = await import('../services/hyperframes.js');
    const engine = new HyperFramesEngine(compositionPath);

    // Rendering without a voice that should be there would be a silent failure.
    try { await restoreVoice(videoId, compositionPath); }
    catch (err) { throw new Error(`Vocea nu a putut fi generată: ${err.message}`); }
    // Progress writes are spaced out and kept in order, ahead of the final state.
    let writing = Promise.resolve(), shown = '', shownAt = 0;
    const onProgress = ({ percent, step }) => {
      const message = renderMessage(step);
      if (message === shown || Date.now() - shownAt < 2000) return;
      shown = message; shownAt = Date.now();
      writing = writing.then(() => updateProgress(videoId, 'rendering_video', message, percent));
    };
    const renderResult = await engine.render({ quality, fps, resolution, onProgress });
    await writing;

    if (!renderResult.ok) throw new Error(renderResult.error || 'Render failed');

    await updateProgress(videoId, 'finalizing', '📦 Se finalizează...', 99);
    await updateDebug(videoId, { lint: await engine.lint() });
    let renderPath = renderResult.outputPath;
    if (path.resolve(compositionPath).startsWith(studioRoot() + path.sep)) {
      renderPath = path.join(path.dirname(compositionPath), 'render.mp4');
      await fs.copyFile(renderResult.outputPath, renderPath);
    }
    await updateDebug(videoId, { render: { ok: true, path: renderPath, fps, quality, scale } });
    const db = await getDb();
    db.run("UPDATE videos SET status = 'ready', render_path = ?, progress = ?, updated_at = datetime('now') WHERE id = ?",
      [renderPath, JSON.stringify({ step: 'ready', message: '✅ Video gata!', pct: 100 }), videoId]);
    await saveAndClose(db);
  } catch (err) {
    console.error('[render] failed:', err.message);
    try { await renderFailed(videoId, err.message); }
    catch (inner) { console.error('[render] the failure could not be saved:', inner.message); }
  }
}

// GET /api/video/:id/download
router.get('/:id/download', async (req, res) => {
  try {
    const db = await getDb();
    const video = queryOne(db, 'SELECT * FROM videos WHERE id = ?', [req.params.id]);
    db.close();

    if (!video) return res.status(404).json({ error: 'Not found' });
    if (video.status !== 'ready') return res.status(400).json({ error: 'Video not ready yet' });
    if (!video.render_path || !existsSync(video.render_path)) {
      return res.status(404).json({ error: 'Render file not found' });
    }

    res.download(video.render_path, await videoFileName(video));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// DELETE /api/video/:id
router.delete('/:id', async (req, res) => {
  try {
    if (await studioRead(data => data.versions.some(version => version.videoId === req.params.id))) {
      return res.status(409).json({ error: 'This video belongs to a saved project version.' });
    }
    const db = await getDb();
    const video = queryOne(db, 'SELECT * FROM videos WHERE id = ?', [req.params.id]);

    if (!video) {
      db.close();
      return res.status(404).json({ error: 'Video not found' });
    }

    // Delete composition files from disk
    if (video.composition_path) {
      try {
        await fs.rm(video.composition_path, { recursive: true, force: true });
      } catch (e) {
        console.warn(`[delete] Could not remove composition_path: ${video.composition_path}`, e.message);
      }
    }

    // Delete render file from disk
    if (video.render_path) {
      try {
        await fs.rm(video.render_path, { force: true });
      } catch (e) {
        console.warn(`[delete] Could not remove render_path: ${video.render_path}`, e.message);
      }
    }

    // Delete TTS file from disk
    if (video.tts_path) {
      try {
        await fs.rm(video.tts_path, { force: true });
      } catch (e) {
        console.warn(`[delete] Could not remove tts_path: ${video.tts_path}`, e.message);
      }
    }

    // Delete from DB
    db.run('DELETE FROM videos WHERE id = ?', [req.params.id]);
    await saveAndClose(db);

    res.json({ ok: true });
  } catch (err) {
    console.error('[delete] error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// POST /api/video/tts
router.post('/tts', async (req, res) => {
  try {
    const { text } = req.body;
    if (!text) return res.status(400).json({ error: 'Text is required' });

    const result = await generateTTS(text);
    if (result instanceof ArrayBuffer || result instanceof Buffer) {
      res.set('Content-Type', 'audio/mpeg');
      res.send(Buffer.from(result));
    } else {
      res.json({ text: result.text || result });
    }
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/video/subtitles
router.post('/subtitles', async (req, res) => {
  try {
    const { text } = req.body;
    if (!text) return res.status(400).json({ error: 'Text is required' });

    const vtt = await generateSubtitles(text);
    res.set('Content-Type', 'text/vtt');
    res.send(vtt);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Background generation with detailed progress
async function generateInBackground(videoId, prompt, options) {
  try {
    const duration = options.duration || 10;
    const audioPrompt = options.audioPrompt || '';

    // --- Website scraping (optional, when sourceUrl is provided) ---
    let brandColors = null;
    let brandFonts = null;
    let websiteName = null;
    let themeColor = null;
    let enrichedPrompt = prompt;
    let fetchedFaviconUrl = null;
    let fetchedGoogleFontsUrls = [];
    let logoBuffer = null;
    let siteAssetIds = [];

    if (options.sourceUrl) {
      await updateProgress(videoId, 'fetching_website', `🌐 Se preia site-ul ${options.sourceUrl}`.slice(0, 200), 1);
      let renderedHTML = '';
      try {
        // Only public addresses are opened, so a link cannot reach the server's own network.
        await publicAddress(options.sourceUrl);
        try { renderedHTML = await fetchRenderedDOM(options.sourceUrl); }
        catch { renderedHTML = (await downloadMedia(options.sourceUrl, { redirects: 3, accept: 'text/html' })).toString('utf8'); }
      } catch (e) { console.warn('[generate] Could not read the website:', e.message); }

      await updateProgress(videoId, 'extracting_identity', '🎨 Se extrage identitatea vizuală...', 2);
      const tokens = extractBrandTokens(renderedHTML, options.sourceUrl);
      themeColor = tokens.themeColor || (tokens.colors.length > 0 ? tokens.colors[0] : null);
      brandColors = tokens.colors;
      brandFonts = tokens.fonts;
      fetchedFaviconUrl = tokens.faviconUrl;
      fetchedGoogleFontsUrls = tokens.googleFontsUrls || [];

      if (options.version) {
        await updateProgress(videoId, 'saving_identity', '🖼️ Se salvează materialele de pe site...', 3);
        try {
          const materials = await saveSiteMaterials(options.version.projectId, renderedHTML, options.sourceUrl);
          if (materials.length) {
            siteAssetIds = materials.map(asset => asset.id);
            options.version = await reviseVersion(options.version, { assetIds: siteAssetIds });
          }
          await updateDebug(videoId, { site_materials: materials.length });
          await updateProgress(videoId, 'saving_identity', `🖼️ ${materials.length} materiale salvate de pe site`, 4);
        } catch (e) { console.warn('[generate] Could not save website materials:', e.message); }
      }

      // Download site logo for later injection
      logoBuffer = null;
      if (tokens.logoUrl) {
        try {
          logoBuffer = await downloadMedia(tokens.logoUrl, { redirects: 3 });
        } catch (e) {
          console.warn('[generate] Could not download site logo:', e.message);
        }
      }

      if (tokens.title) {
        enrichedPrompt = `Create a promotional video for: ${tokens.title} (${options.sourceUrl})\n\n${enrichedPrompt}`;
      }
      if (tokens.description) {
        enrichedPrompt += `\n\nAbout: ${tokens.description}`;
      }
      websiteName = tokens.title || new URL(options.sourceUrl).hostname;

      // Save brand colors to DB immediately
      const dbBrand = await getDb();
      dbBrand.run('UPDATE videos SET brand_colors = ? WHERE id = ?', [JSON.stringify(tokens.colors), videoId]);
      await saveAndClose(dbBrand);
    }

    // A recap first gets its facts and footage from the source video. Without them
    // the result would be invented, so a failure here stops the generation.
    let summary = null;
    if (options.sourceVideo && options.version) {
      const { projectId, id: versionId, assets: versionAssets } = options.version;
      const uploaded = versionAssets.find(asset => asset.id === options.sourceVideo.assetId);
      const source = options.sourceVideo.url ? { url: options.sourceVideo.url }
        : uploaded && { asset: uploaded, file: path.join(projectDir(projectId), 'versions', versionId, 'assets', uploaded.id) };
      if (!source) throw new Error('Videoclipul sursă lipsește din versiune.');
      summary = await prepareSummary({ projectId, source, brief: prompt, seconds: duration, range: options.sourceVideo.range, maxFrames: options.sourceVideo.maxFrames,
        onProgress: (message, pct) => updateProgress(videoId, 'source_video', message, pct) });
      const footage = summary.moments.map(moment => moment.asset.id);
      options.version = await reviseVersion(options.version, { assetIds: footage });
      options.requiredAssetIds = [...(options.requiredAssetIds || []), ...footage];
      // Neither the source's mention nor any web address reaches the composition.
      const brief = withoutVideoLinks(enrichedPrompt, '(videoul sursă)').replace(/@\[([^\]]*)\]\(([0-9a-f-]+)\)/gi,
        (mention, name, id) => id === options.sourceVideo.assetId ? '(videoul sursă)' : versionAssets.some(asset => asset.id === id) ? mention : name);
      enrichedPrompt = `${brief}\n\n${summaryPrompt(summary)}`;
      await updateDebug(videoId, { source_video: { url: summary.url, title: summary.title, consumption: summary.consumption, moments: summary.moments.map(({ idea, kind, start, end }) => ({ idea, kind, start, end })) } });
    }

    // With tools, the model chooses materials and footage itself while it plans.
    const agent = !!options.version && (!!options.plan || useTools('GENERATE'));
    let wanted = [], materialProblems = [];
    if (!agent && options.chooseMaterials && options.version) {
      const asked = await addBriefMaterials(videoId, options.version, prompt, orientationOf(options.width, options.height), 6);
      ({ version: options.version, wanted, problems: materialProblems } = asked);
      if (wanted.length) options.requiredAssetIds = [...(options.requiredAssetIds || []), ...wanted.map(item => item.id)];
    }

    await updateProgress(videoId, 'initializing', '📁 Se pregătește proiectul...', 8);
    if (!options.version) await fs.mkdir(PROJECTS_DIR, { recursive: true });

    const workspace = options.version
      ? (() => { const workDir = path.join(projectDir(options.version.projectId), 'versions', options.version.id, 'composition'); return { workDir, engine: new HyperFramesEngine(workDir) }; })()
      : await createEngine(PROJECTS_DIR);
    const { engine, workDir } = workspace;

    // Save site logo to disk
    let brandLogoPath = null;
    if (logoBuffer) {
      try {
        const assetsDir = path.join(workDir, 'assets');
        await fs.mkdir(assetsDir, { recursive: true });
        brandLogoPath = path.join(assetsDir, 'logo-site.png');
        await fs.writeFile(brandLogoPath, logoBuffer);
        console.log(`[generate] Site logo saved: ${brandLogoPath}`);
      } catch (e) {
        console.warn('[generate] Could not save site logo to disk:', e.message);
      }
    }

    // Download favicon to workDir for injection into composition
    let faviconPath = null;
    if (fetchedFaviconUrl) {
      try {
        const faviconBuffer = await downloadMedia(fetchedFaviconUrl, { redirects: 3 });
        faviconPath = path.join(workDir, 'favicon.ico');
        await fs.writeFile(faviconPath, faviconBuffer);
        console.log(`[generate] Favicon saved: ${faviconPath}`);
      } catch (e) {
        console.warn('[generate] Could not download favicon:', e.message);
      }
    }

    if (!agent) await updateProgress(videoId, 'generating_composition', '🤖 Pregătesc compoziția...', 10);
    await engine.init('blank');
    // The whole source video is not offered to the composition, only its chosen moments.
    let projectAssets = (options.version ? await materializeVersionAssets(options.version, workDir) : [])
      .filter(asset => !summary || asset.id !== options.sourceVideo.assetId);
    if (!agent) await updateProgress(videoId, 'composition_ai', `📚 ${projectAssets.length} materiale disponibile pentru compoziție`, 12);

    // ── Stock video search (optional) ──
    let stockVideos = [];
    if (!agent && options.useStockVideo) {
      await updateProgress(videoId, 'searching_stock', '🎬 Se caută videouri stock...', 12);
      try {
        const { findStockVideos } = await import('../services/stock-video.js');
        const stockDir = path.join(workDir, 'stock');
        const narrationForTerms = audioPrompt || '';
        const result = await findStockVideos(enrichedPrompt, narrationForTerms, {
          maxVideos: 3,
          download: true,
          downloadDir: stockDir,
        });
        stockVideos = result.videos;
        if (stockVideos.length > 0) {
          console.log(`[generate] Found ${stockVideos.length} stock videos for composition`);
          await updateDebug(videoId, { stock_videos_found: stockVideos.length, stock_terms: null });
        } else {
          console.log('[generate] No stock videos found, continuing without');
          await updateDebug(videoId, { stock_videos_found: 0 });
        }
      } catch (e) {
        console.warn('[generate] Stock video search failed (non-fatal):', e.message);
        await updateDebug(videoId, { stock_video_error: e.message });
      }
    }

    const compositionOptions = { ...options, duration, siteAssetIds };
    if (projectAssets.length) {
      compositionOptions.projectAssets = projectAssets;
      enrichedPrompt = resolveMentions(enrichedPrompt, projectAssets);
    }
    enrichedPrompt += materialsSection(wanted, projectAssets);
    if (brandColors) compositionOptions.brandColors = brandColors;
    if (brandFonts) compositionOptions.brandFonts = brandFonts;
    if (websiteName) compositionOptions.websiteName = websiteName;
    if (themeColor) compositionOptions.themeColor = themeColor;
    if (brandLogoPath) compositionOptions.brandLogoRelPath = 'assets/logo-site.png';
    if (stockVideos.length > 0) compositionOptions.stockVideos = stockVideos;

    const look = findDirection(options.artDirection);
    if (look) await updateDebug(videoId, { art_direction: look.label });
    const writing = three3d => updateProgress(videoId, 'composition_ai', `✍️ AI (${COMPOSER_MODEL}) scrie compoziția de ${duration} s${three3d ? ' cu scene 3D' : ''}. Durează de obicei 30–120 s.`, 15);
    compositionOptions.onThree = agent ? undefined : async three => {
      if (three.use3d) await updateDebug(videoId, { three_skills: three.skills });
      await writing(three.use3d);
    };
    compositionOptions.onRetry = attempt => updateProgress(videoId, 'composition_ai', `⏳ Gemini este ocupat; reîncerc (${attempt + 1} din 3)...`, 16);
    let made = null, html;
    if (agent) {
      const job = options.job || createJob();
      let pct = 12;
      made = await composeWithTools({ version: options.version, prompt: enrichedPrompt, workDir, plan: options.plan, job, recap: !!summary,
        options: { ...compositionOptions, direction: look?.brief }, required: options.requiredAssetIds || [], exclude: summary && options.sourceVideo.assetId ? [options.sourceVideo.assetId] : [],
        onProgress: message => updateProgress(videoId, 'ai_working', message.slice(0, 200), pct = Math.min(29, pct + 2)) });
      made.job = job;
      options.version = made.version;
      projectAssets = made.assets;
      html = made.html;
      if (made.plan.use3d) await updateDebug(videoId, { three_skills: made.plan.skills });
    } else {
      if (compositionOptions.threeD !== 'off') await updateProgress(videoId, 'composition_ai', '🧊 AI stabilește dacă sunt necesare scene 3D...', 13);
      else await writing(false);
      html = await composeFromPrompt(enrichedPrompt, compositionOptions);
    }
    await updateDebug(videoId, { composition_html: html.substring(0, 5000) });
    await updateProgress(videoId, 'composition_done', `✅ Compoziția primită: ${countScenes(html)} scene, ${Math.round(html.length / 1000)} mii de caractere`, 30);

    // Inject Google Fonts links and favicon into <head> before writing
    let injectedHtml = html;
    const headInjections = [];

    // Add Google Fonts <link> tags
    if (fetchedGoogleFontsUrls.length > 0) {
      for (const gfUrl of fetchedGoogleFontsUrls) {
        headInjections.push(`  <link href="${gfUrl}" rel="stylesheet">`);
      }
    }

    // Add favicon <link> if we downloaded it
    if (faviconPath) {
      headInjections.push('  <link rel="icon" href="favicon.ico">');
    }

    if (headInjections.length > 0) {
      injectedHtml = injectedHtml.replace(
        '</head>',
        `${headInjections.join('\n')}\n</head>`
      );
    }

    await engine.writeComposition(injectedHtml, { duration });
    await updateProgress(videoId, 'writing_composition', '💾 Se salvează...', 33);

    let engineProblems = [];
    if (made) {
      engineProblems = await checkAndFix({ engine, constraints: made.constraints, plan: made.plan, job: made.job, threeD: options.threeD,
        onProgress: message => updateProgress(videoId, 'ai_working', message.slice(0, 200), 33) });
      engineProblems = await lookIfAsked(videoId, { engine, constraints: made.constraints, problems: engineProblems, threeMode: made.plan.use3d ? 'on' : 'off', job: made.job }, 33);
    } else {
    // Materials fetched for this version must end up in it.
    if (options.requiredAssetIds?.length) {
      const required = projectAssets.filter(asset => options.requiredAssetIds.includes(asset.id));
      try {
        const left = await useMaterials({ file: path.join(workDir, 'index.html'), prompt: enrichedPrompt, assets: projectAssets, required,
          onRetry: () => updateProgress(videoId, 'placing_materials', '🎞️ Se adaugă materialele noi în scene...', 33) });
        materialProblems.push(...unusedProblem(left, wanted));
      } catch (e) { console.warn('[generate] Could not place the new materials:', e.message); }
    }
    materialProblems.push(...await checkMedia(videoId, workDir, enrichedPrompt, projectAssets, 33));
    if (materialProblems.length) await updateDebug(videoId, { materials_error: materialProblems.join(' · ') });
    await checkThree(videoId, engine, enrichedPrompt, projectAssets, 33);
    await checkQuality(videoId, engine, enrichedPrompt, projectAssets, 33);
    }

    // Narration: first the exact spoken lines and how to say them, then their audio.
    if (audioPrompt.trim() || options.useAudio) {
      try {
        await updateProgress(videoId, 'generating_audio', '🎙️ Se scrie textul narării...', 34);
        const compositionHtml = await fs.readFile(path.join(workDir, 'index.html'), 'utf-8');
        const script = await writeScript({ brief: enrichedPrompt, scenes: describeScenes(compositionHtml).scenes, source: audioPrompt, style: options.narrationStyle || '', voice: options.voiceName || 'Kore' });
        // Scenes grow where a line needs more time than the scene has.
        const spoken = await applyNarration({ workDir, html: compositionHtml, script, fitScenes: true,
          onProgress: (done, total) => updateProgress(videoId, 'generating_audio', `🎵 Se generează vocea: replica ${done} din ${total}`, 35 + Math.round(done / total * 3)) });
        const dbNarration = await getDb();
        dbNarration.run('UPDATE videos SET tts_text = ?, tts_path = ?, tts_voice = ? WHERE id = ?', [spoken.text, path.join(workDir, 'audio', 'narration.wav'), spoken.script.voice, videoId]);
        await saveAndClose(dbNarration);
        await updateDebug(videoId, { audio_duration: spoken.duration, duration_requested: duration, video_duration: spoken.videoDuration });
        if (options.version) {
          await reviseVersion(options.version, { settings: { ...options.version.settings, useAudio: true, audioPrompt: spoken.text, narrationStyle: spoken.script.style, duration: Math.min(120, Math.max(1, Math.round(spoken.videoDuration || duration))) } });
        }
        await updateProgress(videoId, 'audio_done', '🎵 Audio generat', 38);
      } catch (e) {
        console.error('[generate] narration error:', e.message);
        await updateDebug(videoId, { audio_error: e.message });
        await updateProgress(videoId, 'audio_skip', '⚠️ Audio indisponibil momentan', 38);
      }
    }

    // Subtitles require alignment against the actual recording. They are created
    // in the narration editor after alignment, never estimated from text length.

    if (made) await reportJob(videoId, engine, made, engineProblems);

    // Save composition path
    const db = await getDb();
    db.run('UPDATE videos SET composition_path = ?, logo_path = ? WHERE id = ?', [workDir, brandLogoPath, videoId]);
    await saveAndClose(db);

    await updateProgress(videoId, 'validating', '🔍 Se validează conținutul...', 40);
    const lintResult = await engine.lint();
    await updateDebug(videoId, { lint: lintResult });
    if (!lintResult.ok) {
      await updateProgress(videoId, 'lint_warning', '⚠️ Mici ajustări (se continuă oricum)', 42);
    } else {
      await updateProgress(videoId, 'validated', '✅ Conținut validat', 45);
    }

    // --- STOP HERE — composition is ready, user previews first ---
    // Composition, TTS, subtitles are all saved in workDir
    // Now set status to 'composition_ready' instead of rendering MP4 immediately

    // Save final composition metadata
    const dbReady = await getDb();

    // Save composition path, tts_path, in workDir path
    let debugMerged = {};
    try {
      const s2 = dbReady.prepare('SELECT debug_info FROM videos WHERE id = ?');
      s2.bind([videoId]);
      if (s2.step()) debugMerged = JSON.parse(s2.getAsObject().debug_info || '{}');
      s2.free();
    } catch {}
    debugMerged.composition_done = { workDir };
    debugMerged._updated = new Date().toISOString();

    const readyProgress = JSON.stringify({ step: 'composition_ready', message: '✅ Conținut gata — verifică previzualizarea', pct: 45 });
    dbReady.run(
      `UPDATE videos SET status = 'composition_ready', composition_path = ?, logo_path = ?, progress = ?, debug_info = ?, updated_at = datetime('now') WHERE id = ?`,
      [workDir, brandLogoPath, readyProgress, JSON.stringify(debugMerged), videoId]
    );
    await saveAndClose(dbReady);

    console.log(`[generate] Composition ready for ${videoId}, waiting for user to trigger render`);
  } catch (err) {
    try {
      const failProgress = JSON.stringify({ step: 'failed', message: err.message, pct: 0 });
      const db = await getDb();
      db.run(`UPDATE videos SET status = 'failed', error = ?, progress = ?, updated_at = datetime('now') WHERE id = ?`,
        [err.message, failProgress, videoId]);
      await saveAndClose(db);
    } catch {}
  }
}

// ═══════════════════════════════════════════════════════════
// Stock Video Search endpoints
// ═══════════════════════════════════════════════════════════

// GET /api/video/stock/providers — list configured providers
router.get('/stock/providers', (req, res) => {
  const providers = getEnabledProviders();
  res.json({ providers });
});

// POST /api/video/stock/search — search stock video
router.post('/stock/search', async (req, res) => {
  try {
    const { query, provider: providerId, per_page, min_duration } = req.body;
    if (!query || !query.trim()) {
      return res.status(400).json({ error: 'Query is required' });
    }

    let result;
    if (providerId && providerId !== 'all') {
      result = await searchStockVideos(providerId, query.trim(), {
        perPage: per_page,
        minDuration: min_duration,
      });
    } else {
      result = await searchAllProviders(query.trim(), {
        perPage: per_page,
        minDuration: min_duration,
      });
    }

    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

export { generateInBackground };
export default router;
