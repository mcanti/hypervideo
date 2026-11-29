/**
 * Make duration explicit on the HyperFrames composition root and make the
 * registered GSAP timeline last at least that long. HyperFrames render uses
 * the root duration; the preview also needs a timeline long enough to seek.
 *
 * For new generation, requestedDuration enforces the user's chosen duration.
 * Otherwise a declared root duration wins; legacy documents infer it from clips.
 */
const marker = /\n<!-- www2video-duration:start -->[\s\S]*?<!-- www2video-duration:end -->\n/gi;
const attr = (tag, name) => tag.match(new RegExp(`(?:^|\\s)${name}\\s*=\\s*["']([^"']*)["']`, 'i'))?.[1];
const positive = value => { const n = Number(value); return Number.isFinite(n) && n > 0 && n <= 3600 ? n : null; };
const maskNonMarkup = html => html.replace(/<!--[\s\S]*?-->|<script\b[^>]*>[\s\S]*?<\/script\s*>|<style\b[^>]*>[\s\S]*?<\/style\s*>/gi, match => ' '.repeat(match.length));

export function normalizeCompositionDuration(input, requestedDuration, fallbackDuration) {
  if (typeof input !== 'string') throw new TypeError('Composition must be HTML.');
  const html = input.replace(marker, '');
  const clean = maskNonMarkup(html);
  const root = /<[a-z][\w:-]*\b(?=[^>]*\bdata-composition-id\s*=)[^>]*>/i.exec(clean);
  if (!root || !/<\/body\s*>/i.test(clean)) return html;
  const originalTag = html.slice(root.index, root.index + root[0].length);
  const compositionId = attr(originalTag, 'data-composition-id');
  if (!compositionId) return html;
  let duration = positive(requestedDuration) || positive(attr(originalTag, 'data-duration'));
  if (!duration) {
    let end = 0;
    for (const match of clean.matchAll(/<[a-z][\w:-]*\b[^>]*>/gi)) {
      if (match.index === root.index) continue;
      const startRaw = attr(match[0], 'data-start'), lengthRaw = attr(match[0], 'data-duration');
      if (startRaw == null || lengthRaw == null) continue;
      const start = Number(startRaw), length = positive(lengthRaw);
      if (Number.isFinite(start) && start >= 0 && length && start + length <= 3600) end = Math.max(end, start + length);
    }
    duration = positive(Math.max(end, positive(fallbackDuration) || 0));
  }
  if (!duration) return html;
  const hasDuration = /\sdata-duration\s*=\s*["'][^"']*["']/i.test(originalTag);
  const newTag = hasDuration
    ? originalTag.replace(/\sdata-duration\s*=\s*["'][^"']*["']/i, ` data-duration="${duration}"`)
    : originalTag.replace(/\s*\/?>$/, tail => ` data-duration="${duration}"${tail}`);
  const withDuration = html.slice(0, root.index) + newTag + html.slice(root.index + originalTag.length);
  const block = `\n<!-- www2video-duration:start -->\n<script>(function(){var root=document.querySelector('[data-composition-id]'),id=root&&root.getAttribute('data-composition-id'),tl=id&&window.__timelines&&window.__timelines[id],duration=root&&Number(root.getAttribute('data-duration'));if(tl&&typeof tl.duration==='function'&&typeof tl.set==='function'&&Number.isFinite(duration)&&duration>0&&tl.duration()<duration){tl.set({}, {}, duration);}})();</script>\n<!-- www2video-duration:end -->\n`;
  const closingBody = /<\/body\s*>/i.exec(maskNonMarkup(withDuration));
  if (!closingBody) return withDuration;
  return withDuration.slice(0, closingBody.index) + block + withDuration.slice(closingBody.index);
}

/** Read a declared duration, or infer one for an unnormalized legacy file. */
export function readCompositionDuration(html) {
  const normalized = normalizeCompositionDuration(html);
  const root = /<[a-z][\w:-]*\b(?=[^>]*\bdata-composition-id\s*=)[^>]*>/i.exec(maskNonMarkup(normalized));
  return root ? positive(attr(root[0], 'data-duration')) : null;
}
