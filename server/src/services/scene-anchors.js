/** Scene timing anchors refer to stable word IDs in the original recording. */
const attr = (tag, name) => tag.match(new RegExp(`(?:^|\\s)${name}\\s*=\\s*["']([^"']*)["']`, 'i'))?.[1];
const tagPattern = /<section\b[^>]*>/gi;

export function readScenes(html) {
  return [...html.matchAll(tagPattern)].map(match => {
    const tag = match[0], id = attr(tag,'id'), classes = attr(tag,'class')?.split(/\s+/) || [];
    const start = Number(attr(tag,'data-start')), duration = Number(attr(tag,'data-duration'));
    if (!id || !/^[A-Za-z][\w-]{0,100}$/.test(id) || !classes.includes('clip') || attr(tag,'data-start') == null || attr(tag,'data-duration') == null || !Number.isFinite(start) || !Number.isFinite(duration) || start < 0 || duration <= 0) return null;
    return {id,start,end:start+duration};
  }).filter(Boolean);
}

function wordOccurrences(words, clips) {
  const occurrences = new Map(); let offset = 0;
  for (const clip of clips) {
    if (clip.type === 'silence') { offset += clip.duration; continue; }
    for (const word of words) if (word.start >= clip.start && word.end <= clip.end && word.end > word.start) {
      const list = occurrences.get(word.id) || [];
      list.push({start:offset+word.start-clip.start,end:offset+word.end-clip.start}); occurrences.set(word.id,list);
    }
    offset += clip.end-clip.start;
  }
  return occurrences;
}

export function resolveSceneAnchors(scenes, anchors, words, clips) {
  if (!Array.isArray(anchors) || anchors.length > scenes.length * 2) throw new Error('Invalid scene anchors.');
  if (new Set(scenes.map(scene=>scene.id)).size !== scenes.length) throw new Error('Scene IDs must be unique.');
  const occurrences = wordOccurrences(words,clips), seen = new Set(), ids = new Set(scenes.map(scene=>scene.id));
  const result = anchors.map(anchor=>{
    const key = `${anchor.sceneId}:${anchor.sceneEdge}`;
    if (!ids.has(anchor.sceneId) || !['start','end'].includes(anchor.sceneEdge) || !['start','end'].includes(anchor.wordEdge) || typeof anchor.wordId !== 'string' || !/^[a-zA-Z0-9-]{1,80}$/.test(anchor.wordId) || !Number.isInteger(anchor.occurrence) || anchor.occurrence < 0 || anchor.occurrence > 499 || !Number.isFinite(Number(anchor.lastTime)) || Number(anchor.lastTime) < 0 || Number(anchor.lastTime) > 3600 || seen.has(key)) throw new Error('Invalid scene anchor.');
    seen.add(key);
    const word = occurrences.get(anchor.wordId)?.[anchor.occurrence];
    const lastTime = word ? Math.round(word[anchor.wordEdge]*1000)/1000 : Number(anchor.lastTime);
    return {sceneId:anchor.sceneId,sceneEdge:anchor.sceneEdge,wordId:anchor.wordId,wordEdge:anchor.wordEdge,occurrence:anchor.occurrence,lastTime,unresolved:!word};
  });
  const updated = scenes.map(scene=>{
    const start = result.find(a=>a.sceneId===scene.id && a.sceneEdge==='start')?.lastTime ?? scene.start;
    const end = result.find(a=>a.sceneId===scene.id && a.sceneEdge==='end')?.lastTime ?? scene.end;
    if (end <= start) throw new Error(`Scene ${scene.id} must end after it starts.`);
    return {...scene,start,end,delta:start-scene.start};
  });
  return {anchors:result,scenes:updated};
}

/** Update clip metadata and shift simple scene-only tweens after timeline creation.
 * Mixed targets and non-element timeline children are intentionally untouched. */
export function applySceneAnchors(html, originalScenes, updatedScenes) {
  const byId = new Map(updatedScenes.map(scene=>[scene.id,scene]));
  html = html.replace(tagPattern,tag=>{
    const scene = byId.get(attr(tag,'id')); if (!scene || !attr(tag,'class')?.split(/\s+/).includes('clip')) return tag;
    return tag.replace(/\bdata-start\s*=\s*["'][^"']*["']/i,`data-start="${scene.start}"`).replace(/\bdata-duration\s*=\s*["'][^"']*["']/i,`data-duration="${Math.round((scene.end-scene.start)*1000)/1000}"`);
  });
  const root = html.match(/<div\b(?=[^>]*\bid=["']root["'])[^>]*>/i);
  if (root) {
    const duration = attr(root[0],'data-duration');
    const maxEnd = Math.max(0,...updatedScenes.map(scene=>scene.end));
    if (duration != null && Number.isFinite(Number(duration)) && maxEnd > Number(duration)) html = html.replace(root[0],root[0].replace(/\bdata-duration\s*=\s*["'][^"']*["']/i,`data-duration="${Math.ceil(maxEnd)}"`));
  }
  const shifts = Object.fromEntries(updatedScenes.filter(s=>s.delta).map(s=>[s.id,Math.round(s.delta*1000)/1000]));
  if (Object.keys(shifts).length) {
    const script = `<script>(function(){var root=document.querySelector('[data-composition-id]'),id=root&&root.getAttribute('data-composition-id'),t=id&&window.__timelines&&window.__timelines[id],shifts=${JSON.stringify(shifts)};if(!t||!t.getChildren)return;t.getChildren(false,true,false).forEach(function(child){if(!child.targets||!child.startTime)return;var targets=child.targets(),scene=null;if(!targets.length)return;for(var i=0;i<targets.length;i++){var el=targets[i];if(!el||!el.closest)return;var node=el.closest('section.clip');if(!node)return;if(scene&&scene!==node.id)return;scene=node.id;}if(shifts[scene])child.startTime(child.startTime()+shifts[scene]);});})();</script>`;
    if (!/<\/body>/i.test(html)) throw new Error('Composition body is missing.');
    html = html.replace(/<\/body>/i, `${script}\n</body>`);
  }
  return html;
}
