/**
 * The materials a brief asks for in words: those of the project it names or
 * describes ("all that start with …"), and new ones it asks to be searched on
 * Pexels. Mentions with @ are handled by the version itself.
 */
import { GoogleGenerativeAI } from '@google/generative-ai';
import { studioRead, isLinkAsset } from './studio-store.js';
import { gatherStock } from './creative.js';

const MODEL = 'gemini-3.5-flash';
const MAX_LISTED = 400, MAX_FROM_PROJECT = 40, MAX_PER_SEARCH = 12, MAX_FROM_STOCK = 20, MAX_SEARCHES = 5;
// Without materials of its own, only a brief that speaks of searching needs the question.
const SEARCH_WORDS = /pexels|stock|internet|c[aă]ut|g[aă]s(?:i|e[sș]te)|desc[aă]rc|search|find|download|fetch/i;
const mentionedIds = text => new Set([...String(text).matchAll(/@\[[^\]]*\]\(([0-9a-f-]+)\)/gi)].map(match => match[1]));
const clean = (value, max) => typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '';
const fold = value => String(value).normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();

// What is known about a material besides its name.
const noteOf = asset => asset.source?.idea ? `moment from a video: ${clean(asset.source.idea, 80)}`
  : asset.site ? `from the website ${asset.site.host}` : asset.stock ? `stock from ${asset.stock.provider}` : '';

/** Every material matching a name pattern, so that long series are not cut short. */
export function matchPattern(library, pattern) {
  const limit = Math.round(Number(pattern?.limit)) || 0;
  const start = fold(clean(pattern?.startsWith, 200)), part = fold(clean(pattern?.contains, 200));
  if (start.length < 2 && part.length < 2) return [];
  const matches = library.filter(asset => (!pattern.kind || asset.kind === pattern.kind) && fold(asset.name).startsWith(start) && fold(asset.name).includes(part));
  // A brief that says how many it wants gets that many.
  return limit > 0 ? matches.slice(0, limit) : matches;
}

/** Ask which materials the brief means: `{ assets, stock, missing }`. */
export async function planMaterials({ brief, library, stockAvailable }) {
  const listed = library.slice(0, MAX_LISTED);
  const model = new GoogleGenerativeAI(process.env.GEMINI_API_KEY).getGenerativeModel({ model: MODEL, generationConfig: { responseMimeType: 'application/json', temperature: 0 } }, { timeout: 90_000 });
  const result = await model.generateContent([
    { text: `You prepare the materials of a video before it is composed. Return JSON only:
{"numbers":[],"namePatterns":[{"startsWith":"","contains":"","kind":"","limit":0}],"stock":[{"type":"image or video","query":"","count":1,"purpose":""}],"missing":""}
Rules:
- "numbers": the project materials the brief asks to use: by name or part of a name, by kind ("my videos"), by what their name or note says they show ("the photos with the team"), or clearly referred to ("our logo"). If the brief does not ask for project materials, leave it empty. Materials written as @[name](id) are already handled.
- List only materials that are to appear in the video: never those the brief asks to remove, or to replace with others.
- "namePatterns": when the brief names materials by how their name starts or what it contains, copy that text here as well, so that none is left out. "kind" is image, video, audio or empty. "limit": how many of them the brief wants, if it says a number; otherwise 0.
- When the brief says how many materials to show, do not choose more than that.
- "stock": only when the brief asks to search for, find or download new images or video (for example on Pexels or from stock). Give short, concrete, visual search queries in English, how many results each needs (count, at most ${MAX_PER_SEARCH}) and where the brief uses them. Describing a look, even as "stock style", is not asking to search; neither is asking to use materials the project has.
- "missing": if the brief asks for project materials and none fit, say which in one short sentence in the language of the brief; otherwise empty.` },
    { text: `Project materials (number | kind | name | note):\n${listed.map((asset, index) => `${index + 1} | ${asset.kind} | ${clean(asset.name, 90)} | ${noteOf(asset)}`).join('\n') || '(none)'}\n\nNew materials can be searched: ${stockAvailable ? 'yes' : 'no'}\n\nBrief:\n"""\n${String(brief).slice(0, 12000)}\n"""` },
  ]);
  const data = JSON.parse(result.response.text().trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, ''));
  const chosen = new Set((Array.isArray(data.numbers) ? data.numbers : []).map(number => listed[Number(number) - 1]).filter(Boolean));
  for (const pattern of Array.isArray(data.namePatterns) ? data.namePatterns : []) {
    const matches = matchPattern(library, pattern);
    // A limited pattern decides alone which of its matches are used.
    if (Number(pattern.limit) > 0) for (const asset of matchPattern(library, { ...pattern, limit: 0 })) chosen.delete(asset);
    for (const asset of matches) chosen.add(asset);
  }
  let room = MAX_FROM_STOCK;
  const stock = (Array.isArray(data.stock) ? data.stock : []).filter(item => ['image', 'video'].includes(item?.type) && clean(item.query, 100)).slice(0, MAX_SEARCHES).map(item => {
    const count = Math.min(room, MAX_PER_SEARCH, Math.max(1, Math.round(Number(item.count)) || 1));
    room -= count;
    return { type: item.type, query: clean(item.query, 100), purpose: clean(item.purpose, 400), count };
  }).filter(item => item.count > 0);
  return { assets: [...chosen], stock, missing: clean(data.missing, 300) };
}

/**
 * Find the materials a brief asks for and download the searched ones. Returns
 * them with what could not be done; `skip` are ids the version already has.
 */
export async function materialsForBrief({ projectId, brief, skip = [], orientation = '', onSearch }) {
  const mentioned = mentionedIds(brief), have = new Set([...skip, ...mentioned]);
  const library = (await studioRead(data => data.assets.filter(asset => asset.projectId === projectId && !isLinkAsset(asset))))
    // Newest last, in name order, so numbered series stay together.
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  const open = library.filter(asset => !have.has(asset.id));
  if (!open.length && !SEARCH_WORDS.test(brief)) return { assets: [], found: [], problems: [] };
  const stockAvailable = !!process.env.PEXELS_API_KEY;
  const plan = await planMaterials({ brief, library: open, stockAvailable });
  const problems = [];
  let assets = plan.assets;
  if (assets.length > MAX_FROM_PROJECT) {
    problems.push(`Brief-ul cere ${assets.length} materiale; se folosesc primele ${MAX_FROM_PROJECT}.`);
    assets = assets.slice(0, MAX_FROM_PROJECT);
  }
  if (plan.missing) problems.push(`Nu am găsit în „Materiale”: ${plan.missing}`);
  let found = [];
  if (plan.stock.length && !stockAvailable) problems.push('Căutarea pe Pexels nu este configurată (lipsește PEXELS_API_KEY).');
  else if (plan.stock.length) {
    await onSearch?.(plan.stock);
    found = await gatherStock(projectId, plan.stock, { concept: String(brief).slice(0, 1500), orientation });
    const wanted = plan.stock.reduce((sum, item) => sum + item.count, 0);
    if (found.length < wanted) problems.push(`Pe Pexels am găsit ${found.length} din ${wanted} materiale potrivite.`);
  }
  return { assets, found, problems };
}
