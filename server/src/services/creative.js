/** Gemini creative work: keeping briefs current and proposing new directions. */
import { GoogleGenerativeAI } from '@google/generative-ai';
import fs from 'node:fs/promises';
import { searchStock } from './stock-library.js';
import { adjustComposition } from './composition-adjust.js';
import { repairComposition } from './composition-repair.js';
import { importStockAsset } from './project-assets.js';

const MODEL = 'gemini-3.5-flash';
const MENTION = /@\[([^\]]*)\]\(([0-9a-f-]+)\)/gi;
const MAX_STOCK = 3, CANDIDATES = 6, MAX_BRIEF = 60000;

async function ask(parts, { json = false, temperature } = {}) {
  if (!process.env.GEMINI_API_KEY) throw new Error('GEMINI_API_KEY is not configured');
  const generationConfig = { ...(json ? { responseMimeType: 'application/json' } : {}), ...(temperature === undefined ? {} : { temperature }) };
  const model = new GoogleGenerativeAI(process.env.GEMINI_API_KEY).getGenerativeModel({ model: MODEL, generationConfig }, { timeout: 120_000 });
  const result = await model.generateContent(parts);
  const text = result.response.text().trim().replace(/^```(?:json|markdown)?\s*/i, '').replace(/\s*```$/, '');
  return json ? JSON.parse(text) : text;
}

/** Mentions of assets that do not exist become plain names, so versions stay valid. */
export function keepKnownMentions(text, assets) {
  const known = new Set(assets.map(asset => asset.id));
  return text.replace(MENTION, (match, name, id) => known.has(id) ? match : name);
}

const assetList = assets => assets.map(asset => `- @[${asset.name.replace(/[[\]]/g, '')}](${asset.id}) (${asset.kind})`).join('\n') || '(none)';

/** The brief of an adjusted version: the parent brief with the change worked in. */
export async function rewriteBrief({ brief, instruction, assets }) {
  const revised = await ask([
    { text: 'You maintain the creative brief of a video. Rewrite the brief so that it describes the video after the adjustment has been applied. Change only what the adjustment affects, including durations; keep every other sentence as it is, in the same language, and keep @[name](id) references unless the adjustment removes that material. Return only the brief, without commentary or code fences.' },
    { text: `Brief:\n${brief}\n\nAdjustment:\n${instruction}\n\nAvailable materials:\n${assetList(assets)}` },
  ], { temperature: 0.2 });
  if (!revised || revised.length > MAX_BRIEF) throw new Error('The rewritten brief is empty or too long.');
  return keepKnownMentions(revised, assets);
}

/** Infer what the video is for, then propose a clearly different, stronger version. */
export async function planSurprise({ brief, scenes, assets, duration, width, height, narration, stockAvailable }) {
  // The voice speaks about 1.9 Romanian words per second; leave room for pauses.
  const words = Math.max(8, Math.round(duration * 1.7));
  const plan = await ask([
    { text: `You are a senior creative director for short marketing videos built as animated HTML motion graphics with optional footage and images.
First work out the real intent of the current video: what it must achieve, for whom, and which action it asks for.
Then propose ONE considerably better alternative with a clearly different creative approach: another concept or hook, narrative structure, visual language, layout, pacing and copywriting. A polish of the current video is not enough.
Keep facts, names, web addresses, numbers, offers, legal references, the call to action, the language of the on-screen text, the duration and the format. Every factual statement on screen or spoken must come from the current brief or on-screen text. Never invent claims, figures or testimonials, and never add capabilities such as automatic, instant, free or guaranteed that the source does not state.
Materials: you may reuse existing ones, written exactly as @[name](id).${stockAvailable ? ` You may also request up to ${MAX_STOCK} new stock materials from Pexels where they make the concept clearly stronger. Queries are short, concrete, visual and in English.` : ' No new stock material is available, so return an empty "stock" list.'}
Return JSON only:
{"intent":"one sentence, in Romanian","concept":"short title of the new approach, in Romanian","changes":"two or three sentences in Romanian saying what is different and why it serves the intent","brief":"complete new brief in the language of the current brief, with a scene by scene breakdown and timings adding up to ${duration} seconds, including the exact on-screen text","narration":"${narration ? `voiceover script in the language of the on-screen text, at most ${words} words, only words to be spoken` : 'empty string'}","stock":[{"type":"video or image","query":"...","purpose":"which scene uses it and how"}]}` },
    { text: `Format: ${width}x${height}, ${duration} seconds. Voiceover: ${narration ? 'yes' : 'no'}.\n\nCurrent brief:\n${brief}\n\nOn-screen text of the current video, scene by scene:\n${scenes.map((scene, i) => `${i + 1}. (${scene.duration}s) ${scene.texts.map(text => text.value).join(' | ')}`).join('\n') || '(unavailable)'}\n\nExisting materials:\n${assetList(assets)}` },
  ], { json: true, temperature: 1 });
  const text = (value, max) => typeof value === 'string' ? value.trim().slice(0, max) : '';
  const result = {
    intent: text(plan.intent, 600), concept: text(plan.concept, 150), changes: text(plan.changes, 1200),
    brief: text(plan.brief, MAX_BRIEF), narration: narration ? text(plan.narration, 3000) : '',
    stock: (Array.isArray(plan.stock) && stockAvailable ? plan.stock : []).filter(item => ['video', 'image'].includes(item?.type) && text(item.query, 100))
      .slice(0, MAX_STOCK).map(item => ({ type: item.type, query: text(item.query, 100), purpose: text(item.purpose, 400) })),
  };
  if (!result.brief || !result.concept) throw new Error('AI nu a propus o variantă utilizabilă. Încearcă din nou.');
  return result;
}

const countOf = request => Math.max(1, request.count || 1);

export async function thumbnail(url) {
  const source = new URL(url);
  if (source.protocol !== 'https:' || source.hostname !== 'images.pexels.com') return null;
  const response = await fetch(`${source.origin}${source.pathname}?auto=compress&cs=tinysrgb&h=260`, { signal: AbortSignal.timeout(10000) });
  return response.ok ? Buffer.from(await response.arrayBuffer()).toString('base64') : null;
}

/** Let the model look at the candidates; search order alone is often off topic. */
async function chooseCandidates(concept, searches) {
  const parts = [{ text: `Choose footage for this video concept: ${concept}\nFor each request pick as many candidates as it asks for, those whose pictures fit best, best first; one pick per line of the answer, repeating the request number. Leave out what does not fit. Return JSON only: {"picks":[{"request":0,"id":"..."}]}` }];
  for (const [index, search] of searches.entries()) {
    parts.push({ text: `Request ${index} (${countOf(search.request)} needed): ${search.request.query} — ${search.request.purpose}` });
    const images = await Promise.all(search.items.map(item => thumbnail(item.thumbnail).catch(() => null)));
    search.items.forEach((item, i) => { if (images[i]) parts.push({ text: `Candidate id ${item.id}:` }, { inlineData: { mimeType: 'image/jpeg', data: images[i] } }); });
  }
  const { picks } = await ask(parts, { json: true, temperature: 0.1 });
  if (!Array.isArray(picks)) throw new Error('Invalid selection.');
  return searches.map((search, index) => {
    const wanted = countOf(search.request);
    const chosen = [...new Set(picks.filter(pick => Number(pick.request) === index).map(pick => search.items.find(item => item.id === String(pick.id))).filter(Boolean))];
    // A series that is a few short is completed in the order of the search.
    if (wanted > 1 && chosen.length) chosen.push(...search.items.filter(item => !chosen.includes(item)));
    return chosen.slice(0, wanted);
  });
}

/** Download the requested stock into the project. A failed request is skipped. */
export async function gatherStock(projectId, requests, { concept, orientation }) {
  const searches = (await Promise.all(requests.map(async request => {
    try {
      const { items } = await searchStock({ type: request.type, query: request.query, orientation, locale: 'en' });
      return items.length ? { request, items: items.slice(0, Math.max(CANDIDATES, countOf(request) + 4)) } : null;
    } catch (err) { console.warn('[surprise] stock search failed:', err.message); return null; }
  }))).filter(Boolean);
  if (!searches.length) return [];
  let chosen;
  try { chosen = await chooseCandidates(concept, searches); }
  catch (err) { console.warn('[stock] visual selection failed:', err.message); chosen = searches.map(search => search.items.slice(0, countOf(search.request))); }
  const added = [];
  for (const [index, items] of chosen.entries()) {
    const { request } = searches[index];
    for (const item of items) {
      if (added.some(entry => entry.asset.stock?.id === item.id)) continue;
      try { added.push({ asset: (await importStockAsset(projectId, { type: item.type, id: item.id, query: request.query })).asset, purpose: request.purpose }); }
      catch (err) { console.warn('[stock] download failed:', err.message); }
    }
  }
  return added;
}

/** The final brief: only valid references, followed by the newly downloaded media. */
export function surpriseBrief(brief, existing, added) {
  const clean = keepKnownMentions(brief, existing);
  if (!added.length) return clean;
  return `${clean}\n\nMateriale noi de pe Pexels (folosește-le în scenele indicate):\n${added.map(({ asset, purpose }) => `- @[${asset.name.replace(/[[\]]/g, '')}](${asset.id}) (${asset.kind}): ${purpose}`).join('\n')}`;
}

/** Ask once more for any required material the composition left out. */
export async function useMaterials({ file, prompt, assets, required, onRetry }) {
  const html = await fs.readFile(file, 'utf8');
  const missing = required.filter(asset => !html.includes(asset.path));
  if (!missing.length) return [];
  await onRetry?.();
  // Only places materials; 3D already in the composition is still described to the model.
  const revised = await adjustComposition({ html, prompt, assets, threeMode: 'off',
    instruction: `Show every one of these materials, clearly visible, in the scene it suits best: ${missing.map(asset => `${asset.name} (${asset.path})`).join('; ')}. A video is a direct child of #root before its scene, with id, data-start, data-duration and data-track-index.` });
  await fs.writeFile(file, repairComposition(revised));
  return required.filter(asset => !revised.includes(asset.path));
}
