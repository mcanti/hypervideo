// Serialize saves for each project: a slow older request must never overwrite a
// newer draft. The queue survives Generator unmounts while navigating projects.
const drafts = new Map();
const draftKey = id => `www2video_pending_draft_${id}`;
export function readPendingDraft(id) {
  if (!id) return null;
  try {
    const value = JSON.parse(localStorage.getItem(draftKey(id)) || 'null');
    return value && !Array.isArray(value) && typeof value.brief === 'string' && value.settings && typeof value.settings === 'object' && !Array.isArray(value.settings) ? value : null;
  } catch { return null; }
}
const entryFor = id => {
  if (!drafts.has(id)) drafts.set(id, { chain:Promise.resolve(), timer:null, revision:0, saved:0, enqueued:0, body:null, notify:()=>{} });
  return drafts.get(id);
};

export function scheduleDraft(id, draft, notify) {
  const entry = entryFor(id);
  entry.body = JSON.stringify(draft); entry.revision++; entry.notify = notify;
  // Preserve an unsent draft across page unloads or interrupted requests.
  try { localStorage.setItem(draftKey(id), entry.body); } catch {}
  clearTimeout(entry.timer); notify('Se salvează…');
  entry.timer = setTimeout(() => { entry.timer = null; flushDraft(id).catch(() => {}); },700);
}

export function flushDraft(id, { keepalive = false } = {}) {
  const entry = drafts.get(id);
  if (!entry) return Promise.resolve();
  clearTimeout(entry.timer); entry.timer = null;
  const revision = entry.revision;
  if (revision <= entry.saved || revision <= entry.enqueued) return entry.chain;
  const body = entry.body;
  entry.enqueued = revision;
  const send = entry.chain.catch(() => {}).then(async () => {
    const response = await fetch(`/api/projects/${encodeURIComponent(id)}`, {method:'PATCH',headers:{'Content-Type':'application/json'},body,keepalive});
    if (!response.ok) throw new Error('Salvarea a eșuat');
    entry.saved = Math.max(entry.saved,revision);
    try { if (localStorage.getItem(draftKey(id)) === body) localStorage.removeItem(draftKey(id)); } catch {}
    if (entry.revision === revision) entry.notify('Salvat');
  });
  entry.chain = send.catch(err => {
    if (entry.enqueued === revision) entry.enqueued = entry.saved;
    if (entry.revision === revision) entry.notify('Salvarea a eșuat');
    throw err;
  });
  return entry.chain;
}
