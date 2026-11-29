/**
 * Deterministic fixes for structures the HyperFrames renderer rejects. Applied
 * after generation and again before preview/render, so older versions heal too.
 */
import { parseHtml, findRoot, classList, isInside, setAttribute, splice } from './composition-html.js';
import { ensureAnimationScripts, healRetiming } from './timeline-scripts.js';

const MEDIA = new Set(['video', 'img', 'audio']);
const close = (a, b) => Math.abs(a - b) < 0.05;

export function sceneElements(elements) {
  const root = findRoot(elements);
  if (!root) return [];
  return elements.filter(element => element.parent === root && element.attrs.id && classList(element).includes('clip')
    && !MEDIA.has(element.tag) && Number(element.attrs['data-start']) >= 0 && Number(element.attrs['data-duration']) > 0);
}

/** A <div> before the root makes the linter treat it as the composition root. */
function replaceBackgroundFallback(html) {
  const pattern = /<div id="bg-fallback" style="position:fixed;inset:0;background:(#[0-9a-fA-F]{3,8});z-index:-1;"><\/div>\n?/;
  const color = html.match(pattern)?.[1];
  if (!color) return html;
  const style = `<style id="www2video-page-background">html,body{margin:0;background:${color};}</style>\n`;
  return html.replace(pattern, '').replace(/<\/head>/i, () => `${style}</head>`);
}

const fillsParent = style => /position\s*:\s*absolute/i.test(style)
  && (/(?:^|;)\s*inset\s*:\s*0/i.test(style) || (/(?:^|;)\s*width\s*:\s*100%/i.test(style) && /(?:^|;)\s*height\s*:\s*100%/i.test(style)));

/**
 * The renderer only owns playback for a <video> that is not nested in a timed
 * element. Full-bleed background videos move to the stage, behind their scene.
 */
function hoistBackgroundVideos(html) {
  const { elements } = parseHtml(html);
  const edits = [], usedIds = new Set(elements.map(element => element.attrs.id).filter(Boolean));
  for (const scene of sceneElements(elements)) {
    const videos = elements.filter(element => element.tag === 'video' && element !== scene && isInside(element, scene) && fillsParent(element.attrs.style || ''));
    if (!videos.length) continue;
    const moved = videos.map((video, index) => {
      edits.push({ start: video.start, end: video.end, text: '' });
      let id = video.attrs.id || `${scene.attrs.id}-video-${index}`;
      if (!video.attrs.id) { while (usedIds.has(id)) id += '-x'; usedIds.add(id); }
      let tag = html.slice(video.start, video.openEnd).replace(/\sautoplay(?:\s*=\s*(?:"[^"]*"|'[^']*'))?(?=[\s/>])/i, '');
      const style = `${(video.attrs.style || '').replace(/(^|;)\s*z-index\s*:[^;]*/gi, '$1').replace(/;?\s*$/, '')};z-index:0`;
      for (const [name, value] of Object.entries({ id, 'data-scene': scene.attrs.id, 'data-start': scene.attrs['data-start'], 'data-duration': scene.attrs['data-duration'], 'data-track-index': index ? 20 + index : 0, style })) tag = setAttribute(tag, name, value);
      if (!('muted' in video.attrs)) tag = setAttribute(tag, 'muted', '');
      return tag + html.slice(video.openEnd, video.end);
    });
    // An opaque scene background would now hide the footage underneath.
    const sceneTag = html.slice(scene.start, scene.openEnd);
    const sceneStyle = `${(scene.attrs.style || '').replace(/;?\s*$/, '')};background:transparent`.replace(/^;/, '');
    edits.push({ start: scene.start, end: scene.openEnd, text: `${moved.join('\n')}\n${setAttribute(sceneTag, 'style', sceneStyle)}` });
  }
  return edits.length ? splice(html, edits) : html;
}

/** Keep stage-level visuals tied to their scene and give timed media a stable ID. */
function syncStageMedia(html) {
  const { elements } = parseHtml(html);
  const root = findRoot(elements);
  if (!root) return html;
  const scenes = sceneElements(elements);
  const usedIds = new Set(elements.map(element => element.attrs.id).filter(Boolean));
  const edits = [];
  let counter = 0;
  for (const element of elements) {
    if (!MEDIA.has(element.tag)) continue;
    const original = html.slice(element.start, element.openEnd);
    let tag = original;
    if (element.tag !== 'img' && 'data-start' in element.attrs && !element.attrs.id) {
      let id; do { id = `media-${counter++}`; } while (usedIds.has(id));
      usedIds.add(id); tag = setAttribute(tag, 'id', id);
    }
    if (element.tag !== 'audio' && element.parent === root && 'data-start' in element.attrs) {
      const owner = scenes.find(scene => scene.attrs.id === element.attrs['data-scene'])
        || scenes.find(scene => close(Number(scene.attrs['data-start']), Number(element.attrs['data-start'])) && close(Number(scene.attrs['data-duration']), Number(element.attrs['data-duration'])));
      if (owner) for (const [name, value] of [['data-scene', owner.attrs.id], ['data-start', owner.attrs['data-start']], ['data-duration', owner.attrs['data-duration']]]) {
        if (element.attrs[name] !== value) tag = setAttribute(tag, name, value);
      }
    }
    if (tag !== original) edits.push({ start: element.start, end: element.openEnd, text: tag });
  }
  return edits.length ? splice(html, edits) : html;
}

export function repairComposition(html) {
  return ensureAnimationScripts(healRetiming(syncStageMedia(hoistBackgroundVideos(replaceBackgroundFallback(html)))));
}
