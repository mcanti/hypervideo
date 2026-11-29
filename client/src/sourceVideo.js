/** Which video a brief asks to be summarised; keep in step with the server (source-video.js). */
const YOUTUBE = /https?:\/\/(?:(?:www\.|m\.|music\.)?youtube\.com\/(?:watch\?(?:[^\s#]*?&)?v=|shorts\/|live\/)|youtu\.be\/)([A-Za-z0-9_-]{11})(?![A-Za-z0-9_-])/i;
const SUMMARY_WORDS = /\b(sumar|sumariz\w*|rezumat|rezum[aă]\w*|recap\w*|summar(?:y|ise|ize)\w*)(?![\p{L}])/iu;

/** `{key, url}` for a YouTube link, `{key, asset}` for an uploaded clip to summarise, or null. */
export function sourceOf(text = '', assets = []) {
  const link = YOUTUBE.exec(text);
  if (link) return { key: link[1], url: `https://www.youtube.com/watch?v=${link[1]}` };
  if (!SUMMARY_WORDS.test(text)) return null;
  const mentioned = [...text.matchAll(/@\[[^\]]*\]\(([0-9a-f-]+)\)/gi)].map(match => match[1]);
  const asset = (assets || []).find(item => item.kind === 'video' && mentioned.includes(item.id));
  return asset ? { key: asset.id, asset } : null;
}
