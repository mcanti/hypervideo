import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { FolderPlus, Link, FolderOpen, Film, Archive, Copy, Plus, AlertCircle, Download, Upload, Settings, Pencil, Languages, Bug, Search, Check } from 'lucide-react';
import { useTranslation } from '../i18n/useTranslation.jsx';
import SettingsDialog from '../components/SettingsDialog.jsx';
import NewProjectDialog from '../components/NewProjectDialog.jsx';
import FileDropZone from '../components/FileDropZone.jsx';
import StockBrowser, { orientationFor } from '../components/StockBrowser.jsx';
import YouTubeDialog from '../components/YouTubeDialog.jsx';
import { youtubeLink, describeSource } from '../sourceVideo.js';
import Generator from './Generator.jsx';
import styles from './Studio.module.css';
import { flushDraft } from './projectDraft.js';
import { projectPath, slugOfPath, findBySlug } from '../projectSlug.js';

async function request(url, options) {
  const response = await fetch(url, options);
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Solicitarea nu a putut fi finalizată.');
  return data;
}
const json = (method, value) => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(value) });
// Matches the upload limit enforced by the server.
const MAX_UPLOAD_BYTES = 100 * 1024 * 1024;

export default function Studio() {
  const { t, lang, toggleLang } = useTranslation();
  const [debugOpen, setDebugOpen] = useState(() => window.location.search.includes('debug=true'));
  // Null until the list has arrived, so an address is not judged before that.
  const [list, setProjects] = useState(null);
  const projects = list || [];
  const { pathname, search } = useLocation();
  const navigate = useNavigate();
  const [project, setProject] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [navigating, setNavigating] = useState(false);
  const [snapshotting, setSnapshotting] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const [url, setUrl] = useState('');
  // `{url}` while a YouTube video is being added, `{asset}` while its choices are changed.
  const [video, setVideo] = useState(null);
  const [uploadStatus, setUploadStatus] = useState('');
  const [stockOpen, setStockOpen] = useState(false);
  const [creditsCopied, setCreditsCopied] = useState(false);
  const [creating, setCreating] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsRevision, setSettingsRevision] = useState(0);
  const activeProject = useRef(null);
  const navigation = useRef(0);
  const workspaceRef = useRef(null);
  useEffect(() => { if (workspaceRef.current) workspaceRef.current.inert = navigating || snapshotting; }, [project?.id, navigating, snapshotting]);
  const refreshProjects = useCallback(async () => { const next = await request('/api/projects'); setProjects(next); return next; }, []);
  // The project the address asks for, which may still be loading, and the slug it had.
  const requested = useRef(null);
  const resolved = useRef(null);
  // The address decides which project is open; choosing one only changes the address.
  const show = (id, from = projects, replace = false) => navigate({ pathname: projectPath(from, id), search }, { replace });
  const openProject = useCallback(async id => {
    const sequence = ++navigation.current;
    setNavigating(true);
    try {
      if (activeProject.current) await flushDraft(activeProject.current);
      const next = await request(`/api/projects/${id}`);
      if (sequence === navigation.current) { setError(''); setVideo(null); activeProject.current = id; setProject(next); }
    } finally { if (sequence === navigation.current) setNavigating(false); }
  }, []);
  const refreshProject = useCallback(async () => {
    const id = activeProject.current, sequence = navigation.current;
    if (!id) return;
    const next = await request(`/api/projects/${id}`);
    if (activeProject.current !== id || navigation.current !== sequence) return null;
    setProject(next);
    return next;
  }, []);
  useEffect(() => { refreshProjects().catch(e => setError(e.message)); }, [refreshProjects]);
  const slug = slugOfPath(pathname);
  useEffect(() => {
    if (!list) return;
    // Same address, new list: a renamed project moves to its new address.
    const seen = resolved.current;
    if (seen && seen.slug === slug && seen.id === requested.current && list.some(item => item.id === seen.id)) {
      if (slugOfPath(projectPath(list, seen.id)) !== slug) {
        resolved.current = { id: seen.id, slug: slugOfPath(projectPath(list, seen.id)) };
        show(seen.id, list, true);
      }
      return;
    }
    const target = slug ? findBySlug(list, slug) : null;
    resolved.current = target && { id: target.id, slug };
    if (slug && !target) {
      setError(`Proiectul „${slug}” nu există.`);
      show(requested.current, list, true);
    } else if (target && target.id !== requested.current) {
      requested.current = target.id;
      if (target.archived) setShowArchived(true);
      openProject(target.id).catch(e => {
        if (requested.current !== target.id) return;
        // Back to the project that is still on screen.
        setError(e.message);
        requested.current = activeProject.current;
        show(activeProject.current, list, true);
      });
    } else if (!slug && requested.current) {
      requested.current = null;
      const sequence = ++navigation.current, left = activeProject.current;
      Promise.resolve(left && flushDraft(left)).then(() => {
        if (sequence !== navigation.current) return;
        activeProject.current = null; setProject(null); setVideo(null); setStockOpen(false); setNavigating(false);
      }).catch(e => setError(e.message));
    }
  }, [slug, list]);
  // Errors stay in the dialog, so the typed name is not lost.
  async function createProject(name) {
    const item = await request('/api/projects', json('POST', { name }));
    setCreating(false);
    try { show(item.id, await refreshProjects()); }
    catch (e) { setError(e.message); }
  }

  // One failed file does not stop the others; all failures are reported together.
  async function uploadFiles(files) {
    const id = project.id, failed = [];
    setBusy(true); setError('');
    for (const [index, file] of files.entries()) {
      setUploadStatus(`Se încarcă ${index + 1} din ${files.length}: ${file.name}`);
      try {
        if (file.size > MAX_UPLOAD_BYTES) throw new Error('depășește 100 MB');
        await request(`/api/projects/${id}/assets/upload?name=${encodeURIComponent(file.name)}`, { method:'POST', headers:{'Content-Type':'application/octet-stream'}, body:file });
        await refreshProject();
      } catch (e) { failed.push(`${file.name} (${e.message})`); }
    }
    setUploadStatus(''); setBusy(false);
    if (failed.length) setError(`Nu s-au încărcat: ${failed.join(', ')}`);
  }
  async function importUrl(event) {
    event.preventDefault(); if (!url.trim()) return;
    // A YouTube video is not downloaded now: first the summary is set up.
    const link = youtubeLink(url.trim());
    if (link) { setError(''); setVideo({ url: link.url }); return; }
    try { setBusy(true); setError(''); await request(`/api/projects/${project.id}/assets/import`, json('POST', { url: url.trim() })); setUrl(''); await refreshProject(); }
    catch (e) { setError(e.message); } finally { setBusy(false); }
  }
  async function updateProject(values) {
    try { await request(`/api/projects/${project.id}`, json('PATCH', values)); await refreshProjects(); await refreshProject(); }
    catch (e) { setError(e.message); }
  }
  async function duplicate() {
    try { setSnapshotting(true); await flushDraft(project.id); const copy = await request(`/api/projects/${project.id}/duplicate`, {method:'POST'}); show(copy.id, await refreshProjects()); }
    catch(e) { setError(e.message); } finally { setSnapshotting(false); }
  }
  async function exportProject(event) {
    event.preventDefault();
    try {
      setSnapshotting(true);
      await flushDraft(project.id);
      const response = await fetch(`/api/projects/${encodeURIComponent(project.id)}/export`);
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw new Error(body.error ? `Exportul proiectului a eșuat: ${body.error}` : 'Exportul proiectului a eșuat.');
      }
      const objectUrl = URL.createObjectURL(await response.blob());
      const link = document.createElement('a'); link.href = objectUrl;
      link.download = `${project.name.replace(/[\\/:*?"<>|]/g, '_')}.www2video`;
      document.body.appendChild(link); link.click(); link.remove();
      setTimeout(() => URL.revokeObjectURL(objectUrl), 0);
    } catch(e) { setError(e.message); } finally { setSnapshotting(false); }
  }
  async function importLegacy() {
    try { setBusy(true); setError(''); const result=await request('/api/projects/import-legacy',{method:'POST'}); const next=await refreshProjects(); if (result.projectId) show(result.projectId, next); if (result.skipped?.length) setError(`${result.skipped.length} elemente din istoric nu au putut fi importate.`); }
    catch(e) { setError(e.message); } finally { setBusy(false); }
  }
  async function importProject(event) {
    const file=event.target.files?.[0]; event.target.value=''; if (!file) return;
    try { setBusy(true); setError(''); const result=await request('/api/projects/import',{method:'POST',headers:{'Content-Type':'application/vnd.www2video.project+json'},body:file}); show(result.id, await refreshProjects()); }
    catch(e) { setError(e.message); } finally { setBusy(false); }
  }
  async function renameProject() {
    const nextName = window.prompt('Noul nume al proiectului', project.name);
    if (nextName?.trim() && nextName.trim() !== project.name) await updateProject({ name:nextName.trim() });
  }
  async function renameAsset(asset) {
    const nextName = window.prompt('Noul nume al materialului', asset.name);
    if (!nextName?.trim() || nextName.trim() === asset.name) return;
    try { await request(`/api/projects/${project.id}/assets/${asset.id}`, json('PATCH', { name:nextName.trim() })); await refreshProject(); }
    catch(e) { setError(e.message); }
  }
  async function removeAsset(asset) {
    if (!window.confirm(`Elimini „${asset.name}” din bibliotecă? Copiile folosite în versiunile existente se păstrează.`)) return;
    try { await request(`/api/projects/${project.id}/assets/${asset.id}`, {method:'DELETE'}); await refreshProject(); }
    catch(e) { setError(e.message); }
  }
  // CC BY media must credit its author wherever the video is published.
  const credits = (project?.assets || []).filter(asset => asset.stock?.attribution).map(asset => asset.stock.attribution);
  async function copyCredits() {
    try { await navigator.clipboard.writeText(credits.join('\n')); setCreditsCopied(true); setTimeout(() => setCreditsCopied(false), 2000); }
    catch { setError('Creditele nu au putut fi copiate.'); }
  }
  const assetsPanel = project && <FileDropZone className={styles.assets} onFiles={uploadFiles} accept="image/*,video/*,audio/*" disabled={busy} status={uploadStatus} hint="sau apasă pentru a alege · imagini, video, audio · maximum 100 MB pe fișier" header={<div className={styles.assetsHeading}><h2>Materiale <span>{project.assets.length}</span></h2></div>}>
    <button type="button" className={styles.stockButton} onClick={()=>setStockOpen(true)}><Search size={15}/> Caută video, imagini și audio gratuite</button>
    <p>Scrie @ în brief pentru a referenția un material. Pentru un video-sumar, adaugă aici linkul YouTube și menționează-l în brief.</p>
    <form onSubmit={importUrl} className={styles.importRow}><Link size={15}/><input value={url} onChange={e=>setUrl(e.target.value)} placeholder="Link YouTube sau link direct către un material" aria-label="Link material"/><button disabled={busy || !url.trim()}>Importă</button></form>
    {project.assets.length > 0 ? <ul className={styles.assetList}>{project.assets.map(asset=><li className={styles.asset} key={asset.id}>{asset.kind === 'image' ? <img src={asset.url} alt="" /> : asset.kind === 'video' ? <video src={`${asset.url}#t=0.1`} muted preload="metadata" /> : <span>{asset.kind === 'youtube' ? 'YT' : 'AUD'}</span>}<div className={styles.assetName}><strong title={asset.name}>{asset.name}</strong>{asset.youtube && <small title={describeSource(asset.youtube)}>{describeSource(asset.youtube)}</small>}{asset.stock && <a href={asset.stock.pageUrl || undefined} target="_blank" rel="noreferrer">{asset.stock.provider === 'Pexels' ? 'Pexels' : asset.stock.license} · {asset.stock.author}</a>}{asset.site && <a href={asset.site.pageUrl} target="_blank" rel="noreferrer">De pe site · {asset.site.host}</a>}{asset.source && <a href={asset.source.url ? `${asset.source.url}&t=${Math.floor(asset.source.start)}s` : undefined} target="_blank" rel="noreferrer" title={asset.source.idea}>Din „{asset.source.title}” · {Math.floor(asset.source.start / 60)}:{String(Math.floor(asset.source.start % 60)).padStart(2, '0')}</a>}</div>{asset.youtube && <button type="button" onClick={()=>setVideo({ asset })} aria-label={`Setări sumar ${asset.name}`} title="Setările video-sumarului"><Settings size={14}/></button>}<a href={asset.url} target="_blank" rel="noreferrer">Deschide</a><button type="button" onClick={()=>renameAsset(asset)} aria-label={`Redenumește ${asset.name}`}>✎</button><button type="button" onClick={()=>removeAsset(asset)} aria-label={`Elimină ${asset.name}`}>×</button></li>)}</ul> : <p>Niciun material încă.</p>}
    {credits.length > 0 && <button type="button" className={styles.creditsButton} onClick={copyCredits}>{creditsCopied ? <Check size={14}/> : <Copy size={14}/>} {creditsCopied ? 'Credite copiate' : `Copiază creditele (${credits.length})`}</button>}
  </FileDropZone>;
  return <div className={styles.shell}>
    <header className={styles.topbar}>
      <div className={styles.brand}><span className={styles.brandIcon}><Film size={17}/></span><strong>www2video</strong></div>
      <div className={styles.topActions}>
        <button type="button" onClick={()=>setSettingsOpen(true)}><Settings size={15}/> Setări generale</button>
        <button type="button" onClick={toggleLang} title={lang === 'ro' ? 'English' : 'Română'}><Languages size={15}/> {t('header.lang_toggle')}</button>
        <button type="button" onClick={()=>setDebugOpen(value=>!value)} aria-pressed={debugOpen && !!project} disabled={!project} title={project ? t('header.debug_show') : 'Deschide un proiect pentru debug'}><Bug size={15}/> Debug</button>
      </div>
    </header>
    <div className={styles.body}>
      <aside className={styles.sidebar}>
        <div className={styles.sectionTitle}><span>PROIECTE</span><button type="button" onClick={()=>setCreating(true)} aria-label="Proiect nou" title="Proiect nou"><Plus size={16}/></button></div>
        <div className={styles.projectList}>
          {projects.filter(p => showArchived || !p.archived).map(p => <button key={p.id} className={`${styles.projectButton} ${project?.id === p.id ? styles.active : ''}`} onClick={() => show(p.id)}><span className={styles.projectMark}>{p.name.slice(0,1).toUpperCase()}</span><span>{p.name}</span>{p.archived && <Archive size={13}/>}</button>)}
          {!projects.length && <p className={styles.muted}>Apasă + pentru a crea primul proiect.</p>}
        </div>
        <div className={styles.sidebarFooter}>
          <button className={styles.sideAction} onClick={()=>setShowArchived(!showArchived)}><Archive size={14}/> {showArchived ? 'Ascunde arhivatele' : 'Afișează arhivatele'}</button>
          <button className={styles.sideAction} disabled={busy} onClick={importLegacy}><FolderOpen size={14}/> Importă istoricul vechi</button>
          <label className={styles.sideAction}><Upload size={14}/> Importă proiect <input type="file" accept=".www2video,application/vnd.www2video.project+json" disabled={busy} onChange={importProject}/></label>
        </div>
      </aside>
      <div className={styles.content} aria-busy={navigating || snapshotting}>
        {error && <div className={styles.error} role="alert"><AlertCircle size={16}/>{error}<button onClick={()=>setError('')}>×</button></div>}
        {!project ? <div className={styles.empty}><div className={styles.emptyIcon}><FolderPlus size={28}/></div><span className={styles.kicker}>CREATIVE WORKSPACE</span><h1>Ideile tale merită<br/>un spațiu al lor.</h1><p>Creează un proiect pentru a organiza materialele, brief-ul și versiunile video într-un singur loc.</p><button type="button" className={styles.emptyAction} onClick={()=>setCreating(true)}><Plus size={15}/> Proiect nou</button></div> : <fieldset ref={workspaceRef} className={styles.workspace} disabled={navigating || snapshotting}>
          <Generator key={project.id} project={project} assetsPanel={assetsPanel}
            projectTitle={<div className={styles.projectName}><h1 title={project.name}>{project.name}</h1><button type="button" onClick={renameProject} aria-label="Redenumește proiectul" title="Redenumește proiectul"><Pencil size={14}/></button>{project.archived && <span>Arhivat</span>}</div>}
            projectActions={<div className={styles.actions}><button type="button" onClick={duplicate}><Copy size={14}/> Duplică</button><a href={`/api/projects/${project.id}/export`} onClick={exportProject}><Download size={14}/> Exportă</a><button type="button" onClick={()=>updateProject({archived:!project.archived})}><Archive size={14}/> {project.archived ? 'Dezarhivează' : 'Arhivează'}</button></div>}
            onProjectRefresh={refreshProject} settingsRevision={settingsRevision} debugOpen={debugOpen} onDebugClose={()=>setDebugOpen(false)}/>
        </fieldset>}
      </div>
    </div>
    {stockOpen && project && <StockBrowser key={project.id} projectId={project.id} assets={project.assets} language={lang}
      defaultOrientation={orientationFor(project.settings?.width, project.settings?.height)} onAdded={refreshProject} onClose={()=>setStockOpen(false)}/>}
    {video && project && <YouTubeDialog projectId={project.id} url={video.url} asset={video.asset}
      onSaved={async () => { setVideo(null); setUrl(''); await refreshProject().catch(e => setError(e.message)); }} onClose={()=>setVideo(null)}/>}
    {creating && <NewProjectDialog onCreate={createProject} onClose={()=>setCreating(false)}/>}
    {settingsOpen && <SettingsDialog onClose={()=>setSettingsOpen(false)} onSaved={()=>{ setSettingsRevision(value=>value+1); setSettingsOpen(false); }}/>}
  </div>;
}
