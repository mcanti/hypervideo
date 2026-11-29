import { validateCues } from './subtitle-timeline.js';

const escapeHtml = text => text.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;').replace(/\n/g,'<br>');
const color = (value, fallback) => typeof value === 'string' && /^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(value) ? value : fallback;

export function normalizeStyle(value = {}) {
  const fontSize = Number(value.fontSize ?? 36), bottom = Number(value.bottom ?? 8), backgroundOpacity = Number(value.backgroundOpacity ?? 0.65), maxLines = Number(value.maxLines ?? 2);
  if (!Number.isFinite(fontSize) || fontSize < 12 || fontSize > 120 || !Number.isFinite(bottom) || bottom < 0 || bottom > 80 || !Number.isFinite(backgroundOpacity) || backgroundOpacity < 0 || backgroundOpacity > 1 || !Number.isInteger(maxLines) || maxLines < 1 || maxLines > 3) throw new Error('Invalid subtitle style.');
  const fonts = ['Arial','Georgia','Verdana','Tahoma','Trebuchet MS'];
  return {fontSize, bottom, backgroundOpacity, maxLines, animation:value.animation === 'fade' ? 'fade' : 'none', fontFamily:fonts.includes(value.fontFamily) ? value.fontFamily : 'Arial', color:color(value.color,'#ffffff'), backgroundColor:color(value.backgroundColor,'#000000'), outlineColor:color(value.outlineColor,'#000000'), highlightWords:value.highlightWords === true, highlightColor:color(value.highlightColor,'#ffd966')};
}

/** Replace generated overlays with deterministic timeline-controlled subtitle cues. */
export function applySubtitleComposition(html, cues, style, audioDuration, words = [], { preserveLastSceneEnd = false, addNarration = true } = {}) {
  const cleanCues = validateCues(cues), look = normalizeStyle(style);
  html = html.replace(/<!-- narration-subtitles:start -->[\s\S]*?<!-- narration-subtitles:end -->/g, '');
  html = html.replace(/<div id="sub-\d+" class="sub-overlay"[^>]*>[\s\S]*?<\/div>\s*/g, '');
  html = html.replace(/window\.__timelines\["main"\]\.to\("#sub-\d+",\s*\{[^}]*\},\s*[\d.]+\);/g, '');
  const opacityHex = Math.round(look.backgroundOpacity * 255).toString(16).padStart(2,'0');
  const bg = look.backgroundColor.slice(0,7) + opacityHex;
  const timedWords = [];
  const nodes = cleanCues.map((cue,i) => {
    const inCue = words.filter(word => word.start >= cue.start - 0.001 && word.end <= cue.end + 0.001 && word.end > word.start);
    const matches = look.highlightWords && inCue.length && inCue.map(word=>word.text.trim()).join(' ').replace(/\s+/g,' ') === cue.text.trim().replace(/\s+/g,' ');
    const content = matches ? inCue.map((word,j) => { timedWords.push({id:`narration-word-${i}-${j}`,start:word.start,end:word.end}); return `<span id="narration-word-${i}-${j}">${escapeHtml(word.text.trim())}</span>`; }).join(' ') : escapeHtml(cue.text);
    return `<div id="narration-cue-${i}" style="position:absolute;left:50%;bottom:${look.bottom}%;transform:translateX(-50%);max-width:85%;text-align:center;font-family:${look.fontFamily},sans-serif;font-size:${look.fontSize}px;color:${look.color};background:${bg};padding:6px 14px;border-radius:6px;text-shadow:0 2px 4px ${look.outlineColor};display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:${look.maxLines};overflow:hidden;opacity:0;z-index:9999;pointer-events:none">${content}</div>`;
  }).join('\n');
  const animations = cleanCues.map((cue,i) => {
    if (look.animation !== 'fade') return `tl.set('#narration-cue-${i}',{opacity:1},${cue.start});tl.set('#narration-cue-${i}',{opacity:0},${cue.end});`;
    const fade = Math.min(.2, (cue.end - cue.start) / 2);
    return `tl.fromTo('#narration-cue-${i}',{opacity:0},{opacity:1,duration:${fade}},${cue.start});tl.to('#narration-cue-${i}',{opacity:0,duration:${fade}},${cue.end - fade});`;
  }).join('') + timedWords.map(word=>`tl.set('#${word.id}',{color:'${look.highlightColor}'},${word.start});tl.set('#${word.id}',{color:'${look.color}'},${word.end});`).join('');
  const block = `<!-- narration-subtitles:start -->\n${nodes}\n<script>(function(){var root=document.querySelector('[data-composition-id]'),id=root&&root.getAttribute('data-composition-id'),tl=id&&window.__timelines&&window.__timelines[id];if(tl){${animations}}})();</script>\n<!-- narration-subtitles:end -->`;
  if (!/<\/body>/i.test(html)) throw new Error('Composition body is missing.');
  html = html.replace(/<\/body>/i, `${block}\n</body>`);
  if (addNarration) {
    const audioTag = `<audio id="narration" src="audio/narration.wav" data-start="0" data-duration="${audioDuration}" data-track-index="10" data-volume="1"></audio>`;
    if (/<audio\b[^>]*\bid=["']narration["'][^>]*>[\s\S]*?<\/audio>/i.test(html)) html = html.replace(/<audio\b[^>]*\bid=["']narration["'][^>]*>[\s\S]*?<\/audio>/i, audioTag);
    else html = html.replace(/<\/body>/i, `${audioTag}\n</body>`);
  }
  // Extend the composition and last scene when pauses make narration longer.
  const root = html.match(/<[a-z][\w:-]*\b(?=[^>]*\bdata-composition-id\s*=)[^>]*>/i) || html.match(/<div\b(?=[^>]*\bid=["']root["'])[^>]*>/i);
  if (root) {
    const duration = root[0].match(/data-duration=["']([\d.]+)["']/i);
    if (duration && audioDuration > Number(duration[1])) {
      html = html.replace(root[0], root[0].replace(duration[0], `data-duration="${Math.ceil(audioDuration)}"`));
      const scenes = [...html.matchAll(/<section\b(?=[^>]*\bclass=["'][^"']*\bclip\b)[^>]*>/gi)];
      const last = scenes.at(-1);
      if (last && !preserveLastSceneEnd) {
        const start = last[0].match(/data-start=["']([\d.]+)["']/i), length = last[0].match(/data-duration=["']([\d.]+)["']/i);
        if (start && length) html = html.slice(0,last.index) + last[0].replace(length[0], `data-duration="${Math.max(Number(length[1]), Math.ceil(audioDuration) - Number(start[1]))}"`) + html.slice(last.index + last[0].length);
      }
    }
  }
  return html;
}
