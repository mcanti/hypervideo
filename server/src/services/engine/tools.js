/**
 * What the model can do to find footage for a video. It sees materials and stock
 * results under short ids (m1, s1), so it cannot invent files, and only the
 * server turns an id into a path in the video.
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { studioRead, assetFile, projectDir, isLinkAsset } from '../studio-store.js';
import { searchStock } from '../stock-library.js';
import { importStockAsset } from '../project-assets.js';
import { reviseVersion, materializeVersionAssets, mediaPath } from '../version-pipeline.js';
import { thumbnail } from '../creative.js';
import { contactSheet, sheetOrder } from './contact-sheet.js';

export const LIMITS = { searches: 5, perSearch: 12, viewed: 24, unrequested: 8, requested: 20, bytes: 150 * 1024 * 1024 };
const SEARCH_WORDS = /pexels|stock|openverse|internet|c[aă]ut|g[aă]s(?:i|e[sș]te)|desc[aă]rc|search|find|download|fetch/i;
const NO_STOCK = /f[aă]r[aă]\s+(?:stock|pexels|(?:imagini|materiale) (?:noi|de pe internet))|(?:doar|numai)\s+(?:cu\s+)?(?:materialele|imaginile|pozele|clipurile|fotografiile)\s+(?:mele|noastre|din materiale|încărcate)|no stock|only\s+(?:use\s+)?(?:my|our|the uploaded)\s+(?:materials|images|photos|clips)/i;

/** Whether new footage may be searched, and how many files may be downloaded. */
export function stockPolicy(request, { recap = false } = {}) {
  if (recap) return { allowed: false, limit: 0, reason: 'a summary uses only the footage of its source video' };
  if (NO_STOCK.test(request)) return { allowed: false, limit: 0, reason: 'the request asks for the project\'s own materials only' };
  if (!process.env.PEXELS_API_KEY) return { allowed: false, limit: 0, reason: 'Pexels is not configured' };
  const requested = SEARCH_WORDS.test(request);
  return { allowed: true, limit: requested ? LIMITS.requested : LIMITS.unrequested, requested };
}

const fold = value => String(value).normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
const clean = (value, max) => String(value || '').replace(/[\r\n|]+/g, ' ').trim().slice(0, max);
const originOf = asset => asset.source?.idea ? 'video_moment' : asset.site ? 'website' : asset.stock ? 'stock' : 'upload';
const noteOf = asset => asset.source?.idea ? `moment from a video: ${clean(asset.source.idea, 80)}` : asset.site ? `from the website ${asset.site.host}` : asset.stock ? `stock from ${asset.stock.provider}` : 'uploaded';

/**
 * The footage of one job. `version` gains the materials that are added; `workDir`
 * is where the composition lives.
 */
export async function createSession({ version, workDir = null, orientation = '', policy = { allowed: false, limit: 0 }, exclude = [], trace, onProgress }) {
  const projectId = version.projectId;
  const own = await studioRead(data => data.assets.filter(asset => asset.projectId === projectId && !isLinkAsset(asset)));
  // A material removed from the library is still part of the version.
  const library = [...own, ...version.assets.filter(asset => !own.some(item => item.id === asset.id))]
    .filter(asset => !exclude.includes(asset.id))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  const materials = new Map(library.map((asset, index) => [`m${index + 1}`, asset]));
  const keyOf = id => [...materials].find(([, asset]) => asset.id === id)?.[0];
  const candidates = new Map(), added = new Map();
  let current = version, searches = 0, downloaded = 0, bytes = 0;

  const line = key => {
    const asset = materials.get(key), used = current.assets.some(item => item.id === asset.id);
    return `${key} | ${asset.kind} | ${clean(asset.name, 90)} | ${noteOf(asset)}${used ? ` | in the video as ${mediaPath(asset)}` : ''}`;
  };
  const fileOf = asset => own.some(item => item.id === asset.id) ? assetFile(projectId, asset.id) : path.join(projectDir(projectId), 'versions', current.id, 'assets', asset.id);
  const known = ids => {
    const unknown = ids.filter(id => !materials.has(id) && !candidates.has(id));
    if (unknown.length) throw new Error(`Unknown ids: ${unknown.join(', ')}. Use ids returned by search_materials or search_stock.`);
  };

  /** Download chosen stock, join everything to the version and give the paths. */
  async function add(ids, reason = '') {
    known(ids);
    const wanted = [...new Set(ids)], fresh = wanted.filter(id => candidates.has(id) && !candidates.get(id).key);
    if (downloaded + fresh.length > policy.limit) throw new Error(`At most ${policy.limit} new files may be downloaded for this video; ${downloaded} already are.`);
    for (const id of fresh) {
      const item = candidates.get(id);
      await onProgress?.(`⬇️ Descarc de pe ${item.type === 'audio' ? 'Openverse' : 'Pexels'}: ${item.query}`);
      const { asset } = await importStockAsset(projectId, { type: item.type, id: item.id, query: item.query });
      bytes += asset.size || 0; downloaded++;
      const key = keyOf(asset.id) || `m${materials.size + 1}`;
      materials.set(key, asset); if (!own.some(other => other.id === asset.id)) own.push(asset);
      item.key = key;
      trace?.material({ id: asset.id, name: asset.name, origin: asset.stock?.provider || 'stock', reason: clean(reason || item.query, 160) });
      if (bytes > LIMITS.bytes) throw new Error('The new files are too large together; choose fewer or shorter videos.');
    }
    const assets = wanted.map(id => materials.get(candidates.get(id)?.key || id));
    current = await reviseVersion(current, { assetIds: assets.map(asset => asset.id) });
    if (workDir) await materializeVersionAssets(current, workDir);
    return wanted.map((id, index) => {
      const asset = assets[index], entry = { id, asset, path: mediaPath(asset) };
      added.set(asset.id, entry);
      if (!candidates.has(id)) trace?.material({ id: asset.id, name: asset.name, origin: originOf(asset) === 'upload' ? 'Materiale' : originOf(asset), ...(reason ? { reason: clean(reason, 160) } : {}) });
      return entry;
    });
  }

  const tools = {
    search_materials: {
      description: 'List the materials of this project. All filters are optional and combine; names are matched ignoring case and accents. Returns ids (m1…), kind, name and origin.',
      parameters: { type: 'object', properties: {
        name_starts_with: { type: 'string' }, name_contains: { type: 'string' }, kind: { type: 'string', enum: ['image', 'video', 'audio'] },
        origin: { type: 'string', enum: ['upload', 'stock', 'website', 'video_moment'] }, offset: { type: 'integer' } } },
      run: async ({ name_starts_with: start = '', name_contains: part = '', kind, origin, offset = 0 }) => {
        const found = [...materials].filter(([, asset]) => (!kind || asset.kind === kind) && (!origin || originOf(asset) === origin) && fold(asset.name).startsWith(fold(start)) && fold(asset.name).includes(fold(part))).map(([key]) => key);
        const page = found.slice(Math.max(0, offset), Math.max(0, offset) + 100);
        return { text: `${found.length} materials match${found.length > page.length ? `; showing ${page.length} from ${Math.max(0, offset)}` : ''}.\n${page.map(line).join('\n')}` };
      },
    },
    view_materials: {
      description: `Look at the pictures of up to ${LIMITS.viewed} materials (images and videos) in one sheet, to choose by what they show.`,
      parameters: { type: 'object', required: ['ids'], properties: { ids: { type: 'array', items: { type: 'string' } } } },
      run: async ({ ids }) => {
        const chosen = [...new Set(ids)].slice(0, LIMITS.viewed);
        known(chosen);
        const visual = chosen.filter(id => materials.get(id) && materials.get(id).kind !== 'audio');
        if (!visual.length) return { text: 'None of these have a picture.' };
        const image = await contactSheet(visual.map(id => ({ file: fileOf(materials.get(id)), video: materials.get(id).kind === 'video' })));
        return { text: `The sheet shows, ${sheetOrder(visual)}.`, image };
      },
    },
    search_stock: {
      description: `Search free footage on Pexels (image, video) or sounds on Openverse (audio). Give a short, concrete, visual query in English. Returns candidates (s1…) and a sheet of their pictures. A candidate is downloaded only when you use its id.`,
      parameters: { type: 'object', required: ['type', 'query'], properties: { type: { type: 'string', enum: ['image', 'video', 'audio'] }, query: { type: 'string' }, count: { type: 'integer' } } },
      run: async ({ type, query, count = 8 }) => {
        if (!policy.allowed) throw new Error(`Searching new footage is turned off: ${policy.reason}.`);
        if (searches >= LIMITS.searches) throw new Error(`All ${LIMITS.searches} searches are used. Choose among the results you have.`);
        searches++;
        await onProgress?.(`🔎 Caut ${type === 'audio' ? 'sunete' : 'pe Pexels'}: ${query}`);
        const { items } = await searchStock({ type, query: query.slice(0, 100), orientation: type === 'audio' ? '' : orientation, locale: 'en' });
        const found = items.slice(0, Math.min(LIMITS.perSearch, Math.max(1, count))).map(item => {
          const existing = [...materials].find(([, asset]) => asset.stock?.id === item.id && asset.stock?.type === type)?.[0];
          const again = [...candidates].find(([, other]) => other.id === item.id && other.type === type)?.[0];
          const key = again || `s${candidates.size + 1}`;
          candidates.set(key, { ...item, type, query: query.slice(0, 100), key: existing });
          return key;
        });
        if (!found.length) return { text: 'Nothing found. Try other words.' };
        const lines = found.map(key => { const item = candidates.get(key); return `${key} | ${item.width ? `${item.width}x${item.height}` : 'audio'}${item.duration ? ` | ${item.duration} s` : ''} | ${clean(item.title, 100) || '-'} | by ${clean(item.author, 40)}${item.key ? ` | already in the materials as ${item.key}` : ''}`; });
        if (type === 'audio') return { text: lines.join('\n') };
        const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'stock-'));
        try {
          const files = await Promise.all(found.map(async (key, index) => {
            const file = path.join(dir, `${index}.jpg`);
            const data = await thumbnail(candidates.get(key).thumbnail).catch(() => null);
            if (data) await fs.writeFile(file, Buffer.from(data, 'base64'));
            return { file };
          }));
          return { text: `${lines.join('\n')}\nThe sheet shows, ${sheetOrder(found)}.`, image: await contactSheet(files) };
        } finally { await fs.rm(dir, { recursive: true, force: true }); }
      },
    },
  };

  return {
    tools, add, known,
    get version() { return current; },
    searchAllowed: policy.allowed,
    kind: id => materials.get(candidates.get(id)?.key || id)?.kind || candidates.get(id)?.type,
    keyOf,
    /** Everything added during the job. */
    added: () => [...added.values()],
    count: () => materials.size,
    /** The library in the request itself when it is small, otherwise how to look through it. */
    overview: (limit = 80) => !materials.size ? 'The project has no materials.'
      : materials.size <= limit ? `Project materials (${materials.size}):\n${[...materials.keys()].map(line).join('\n')}`
        : `The project has ${materials.size} materials; look through them with search_materials.`,
    stockNote: () => policy.allowed ? `You may search for new footage (at most ${policy.limit} files downloaded).${policy.requested ? '' : ' Do so only where it clearly makes the video better; the person did not ask for it.'}` : `No new footage may be searched: ${policy.reason}.`,
  };
}
