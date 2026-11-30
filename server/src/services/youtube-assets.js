/** YouTube videos kept among a project's materials, with the choices for summarising them. */
import { randomUUID } from 'node:crypto';
import { studioRead, studioWrite, now, isLinkAsset } from './studio-store.js';
import { findVideoLink, analysisChoices } from './source-video.js';

const problem = (status, message) => Object.assign(new Error(message), { status, expose: true });
const time = value => typeof value === 'string' ? value.trim().slice(0, 12) : '';

/** The saved choices. A wrong interval is refused here, not at generation time. */
export function sourceSettings(input) {
  const duration = Math.round(Number(input?.duration)) || 60;
  const settings = { rights: input?.rights === true, narration: input?.narration !== false, duration: Math.min(120, Math.max(30, duration)),
    from: time(input?.from), to: time(input?.to) };
  settings.frames = analysisChoices({ ...settings, frames: input?.frames }).maxFrames;
  return settings;
}

/** Title and channel, from YouTube's public embed information. */
export async function videoInfo(url) {
  let response;
  try { response = await fetch(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(url)}`, { signal: AbortSignal.timeout(10000) }); }
  catch { throw problem(502, 'YouTube nu răspunde.'); }
  if (!response.ok) throw problem(404, 'Videoclipul nu este disponibil public.');
  const body = await response.json().catch(() => ({}));
  return { title: String(body.title || '').slice(0, 200), author: String(body.author_name || '').slice(0, 120) };
}

/** Add a video to the materials once; adding it again only saves the new choices. */
export async function addYouTubeAsset(projectId, input, choices) {
  const link = findVideoLink(input);
  if (!link) throw problem(400, 'Link video YouTube invalid.');
  const settings = sourceSettings(choices);
  const saved = data => data.assets.find(asset => asset.projectId === projectId && isLinkAsset(asset) && asset.youtube.url === link.url);
  const exists = await studioRead(data => data.projects.some(item => item.id === projectId) && { asset: saved(data) });
  if (!exists) throw problem(404, 'Project not found');
  const info = exists.asset ? null : await videoInfo(link.url);
  return studioWrite(data => {
    const project = data.projects.find(item => item.id === projectId);
    if (!project) throw problem(404, 'Project not found');
    project.updatedAt = now();
    const asset = saved(data);
    if (asset) { Object.assign(asset.youtube, settings); return { asset, created: false }; }
    const created = { id: randomUUID(), projectId, name: info?.title || `YouTube ${link.id}`, kind: 'youtube', mime: 'text/uri-list', size: 0, sourceUrl: link.url, createdAt: now(),
      youtube: { url: link.url, author: info?.author || '', ...settings } };
    data.assets.push(created);
    return { asset: created, created: true };
  });
}
