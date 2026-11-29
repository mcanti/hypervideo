/** Free stock media: Pexels for video and images, Openverse for audio. */
const PEXELS = 'https://api.pexels.com';
const OPENVERSE = 'https://api.openverse.org/v1';
const TYPES = ['video', 'image', 'audio'];
const ORIENTATIONS = ['landscape', 'portrait', 'square'];
// Openverse sources whose files download directly. Jamendo is music, Freesound sound effects.
const AUDIO_SOURCES = { all: 'jamendo,freesound', music: 'jamendo', effects: 'freesound' };
const PAGE_SIZE = { pexels: 24, openverse: 20 };

const problem = (status, message) => Object.assign(new Error(message), { status, expose: true });

async function getJson(url, service, headers = {}) {
  let response;
  try { response = await fetch(url, { headers: { 'User-Agent': 'www2video', ...headers }, signal: AbortSignal.timeout(15000) }); }
  catch { throw problem(502, `${service} nu răspunde. Încearcă din nou.`); }
  if (response.status === 429) throw problem(429, `Limita gratuită ${service} a fost atinsă. Încearcă mai târziu.`);
  if (response.status === 401 || response.status === 403) throw problem(503, `${service} a respins cererea. Verifică cheia API din .env.`);
  if (response.status === 404) throw problem(404, 'Materialul nu mai există.');
  if (!response.ok) throw problem(502, `${service} a răspuns cu eroarea ${response.status}.`);
  return response.json();
}

function pexels(path) {
  if (!process.env.PEXELS_API_KEY) throw problem(503, 'Adaugă PEXELS_API_KEY în .env și repornește containerul API.');
  return getJson(`${PEXELS}${path}`, 'Pexels', { Authorization: process.env.PEXELS_API_KEY });
}

const pexelsCredit = { provider: 'Pexels', license: 'Pexels License', licenseUrl: 'https://www.pexels.com/license/' };

function fromPexelsVideo(video) {
  const files = (video.video_files || []).filter(file => file.file_type === 'video/mp4' && file.link && file.width && file.height)
    .sort((a, b) => a.width * a.height - b.width * b.height);
  if (!files.length) return null;
  // The largest file up to Full HD keeps downloads small without losing quality.
  const best = files.filter(file => Math.max(file.width, file.height) <= 1920).at(-1) || files[0];
  const preview = files.find(file => Math.max(file.width, file.height) >= 640) || best;
  const author = video.user?.name || 'Pexels';
  return { ...pexelsCredit, id: String(video.id), type: 'video', title: '', width: best.width, height: best.height, duration: video.duration, thumbnail: video.image, preview: preview.link, download: best.link, author, authorUrl: video.user?.url || null, pageUrl: video.url, attribution: `Video: ${author} / Pexels — ${video.url}` };
}

function fromPexelsPhoto(photo) {
  if (!photo.src?.original) return null;
  const scale = Math.min(1, 1920 / Math.max(photo.width, photo.height));
  const author = photo.photographer || 'Pexels';
  return { ...pexelsCredit, id: String(photo.id), type: 'image', title: photo.alt || '', width: Math.round(photo.width * scale), height: Math.round(photo.height * scale), thumbnail: photo.src.medium, preview: photo.src.large, download: `${photo.src.original}?auto=compress&cs=tinysrgb&fit=max&w=1920&h=1920`, author, authorUrl: photo.photographer_url || null, pageUrl: photo.url, attribution: `Foto: ${author} / Pexels — ${photo.url}` };
}

function fromOpenverse(item) {
  if (!item.url || !['cc0', 'by'].includes(item.license)) return null;
  const license = item.license === 'cc0' ? 'CC0' : `CC BY ${item.license_version || ''}`.trim();
  const author = item.creator || 'Autor necunoscut';
  return { provider: 'Openverse', id: item.id, type: 'audio', title: item.title || 'Audio', duration: item.duration ? Math.round(item.duration / 1000) : null, preview: item.url, download: item.url, author, authorUrl: item.creator_url || null, pageUrl: item.foreign_landing_url || null, license, licenseUrl: item.license_url || null, attribution: item.attribution || `${item.title} — ${author} (${license})` };
}

export async function searchStock({ type, query, page = 1, orientation = '', audio = 'all', locale = 'ro' }) {
  const term = typeof query === 'string' ? query.trim() : '';
  const number = Number(page);
  if (!TYPES.includes(type) || !term || term.length > 100 || !Number.isInteger(number) || number < 1 || number > 100 || (orientation && !ORIENTATIONS.includes(orientation)) || !Object.hasOwn(AUDIO_SOURCES, audio)) throw problem(400, 'Căutare invalidă.');
  if (type === 'audio') {
    const params = new URLSearchParams({ q: term, license: 'cc0,by', source: AUDIO_SOURCES[audio], page: String(number), page_size: String(PAGE_SIZE.openverse) });
    const data = await getJson(`${OPENVERSE}/audio/?${params}`, 'Openverse');
    return { items: (data.results || []).map(fromOpenverse).filter(Boolean), page: number, hasMore: number < data.page_count };
  }
  const params = new URLSearchParams({ query: term, page: String(number), per_page: String(PAGE_SIZE.pexels), locale: locale === 'en' ? 'en-US' : 'ro-RO' });
  if (orientation) params.set('orientation', orientation);
  const data = await pexels(`${type === 'video' ? '/videos/search' : '/v1/search'}?${params}`);
  const items = type === 'video' ? (data.videos || []).map(fromPexelsVideo) : (data.photos || []).map(fromPexelsPhoto);
  return { items: items.filter(Boolean), page: number, hasMore: !!data.next_page };
}

/** Look an item up again by ID, so the server never downloads a client-chosen URL. */
export async function getStockItem(type, id) {
  const valid = type === 'audio' ? /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i : /^\d{1,15}$/;
  if (!TYPES.includes(type) || typeof id !== 'string' || !valid.test(id)) throw problem(400, 'Material invalid.');
  const item = type === 'audio' ? fromOpenverse(await getJson(`${OPENVERSE}/audio/${id}/`, 'Openverse'))
    : type === 'video' ? fromPexelsVideo(await pexels(`/videos/videos/${id}`)) : fromPexelsPhoto(await pexels(`/v1/photos/${id}`));
  if (!item) throw problem(404, 'Materialul nu are un fișier utilizabil.');
  return item;
}

const text = (value, max) => typeof value === 'string' ? value.slice(0, max) : null;
const link = value => typeof value === 'string' && value.length <= 2048 && /^https?:\/\//i.test(value) ? value : null;

/** The credit data stored with an asset; also used to sanitise imported archives. */
export function stockCredit(item) {
  if (!item || typeof item !== 'object' || !TYPES.includes(item.type) || !['Pexels', 'Openverse'].includes(item.provider) || !text(item.id, 40)) return null;
  return { id: text(item.id, 40), type: item.type, provider: item.provider, author: text(item.author, 200), authorUrl: link(item.authorUrl), pageUrl: link(item.pageUrl), license: text(item.license, 60), licenseUrl: link(item.licenseUrl), attribution: text(item.attribution, 1000) };
}

/** A readable asset name for the @ picker, without characters that break mentions. */
export function stockAssetName(item, query, extension) {
  const subject = item.type === 'audio' ? item.title : (typeof query === 'string' && query.trim()) || item.title || item.type;
  const owner = item.type === 'audio' ? item.author : `${item.provider} ${item.id}`;
  return `${subject.slice(0, 60)} - ${owner.slice(0, 40)}`.replace(/[[\]()\\/\r\n]+/g, ' ').trim() + extension;
}
