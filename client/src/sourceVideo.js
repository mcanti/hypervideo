/** Which video a brief asks to be summarised; keep in step with the server (source-video.js). */
const YOUTUBE = /https?:\/\/(?:(?:www\.|m\.|music\.)?youtube\.com\/(?:watch\?(?:[^\s#]*?&)?v=|shorts\/|live\/)|youtu\.be\/)([A-Za-z0-9_-]{11})(?![A-Za-z0-9_-])[^\s)\]"'<>]*/i;
const SUMMARY_WORDS = /\b(sumar|sumariz\w*|rezumat|rezum[aă]\w*|recap\w*|summar(?:y|ise|ize)\w*)(?![\p{L}])/iu;

/** The first YouTube video linked in a text: what was written and its canonical address. */
export function youtubeLink(text = '') {
  const match = YOUTUBE.exec(text);
  return match ? { found: match[0], id: match[1], url: `https://www.youtube.com/watch?v=${match[1]}` } : null;
}

/** A link written in a brief that asks for a summary, although it is not yet a material. */
export const looseLinkOf = text => SUMMARY_WORDS.test(text) ? youtubeLink(text) : null;

/** `{key, link}` for a mentioned YouTube material, `{key, asset}` for an uploaded clip to summarise, or null. */
export function sourceOf(text = '', assets = []) {
  const mentioned = [...text.matchAll(/@\[[^\]]*\]\(([0-9a-f-]+)\)/gi)].map(match => match[1]);
  for (const id of mentioned) {
    const link = (assets || []).find(item => item.id === id && item.kind === 'youtube');
    if (link) return { key: id, link };
  }
  if (!SUMMARY_WORDS.test(text)) return null;
  const asset = (assets || []).find(item => item.kind === 'video' && mentioned.includes(item.id));
  return asset ? { key: asset.id, asset } : null;
}

/** The choices of a new summary; the rights confirmation starts ticked. */
export const SOURCE_DEFAULTS = { rights: true, narration: true, duration: 60, from: '', to: '', frames: 100 };

export const isTime = value => !value.trim() || /^\s*((\d+:)?\d{1,3}:[0-5]?\d|\d+)\s*$/.test(value);
const seconds = value => value.trim().split(':').reduce((total, part) => total * 60 + Number(part), 0);
/** Both ends readable, and the end after the start. */
export const validInterval = (from, to) => isTime(from) && isTime(to) && (!to.trim() || seconds(to) > seconds(from));

/** One line describing the choices of a summary. */
export const describeSource = ({ duration, narration, from, to, frames }) => [`${duration} s`, narration ? 'cu narațiune' : 'fără narațiune',
  from || to ? `intervalul ${from || '00:00'}–${to || 'final'}` : 'tot videoclipul', `${frames} cadre`].join(' · ');
