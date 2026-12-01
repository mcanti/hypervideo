import { useState, useEffect, useRef } from 'react';
import { useTranslation } from '../i18n/useTranslation.jsx';
import styles from './Generator.module.css';
import { scheduleDraft, flushDraft, readPendingDraft } from './projectDraft.js';
import { initialState, sameForm, versionForm } from './versionForm.js';
import VideoSettingsDialog from '../components/VideoSettingsDialog.jsx';
import NarrationSettings from '../components/NarrationSettings.jsx';
import { useVideoStatus } from '../hooks/useVideoStatus.js';
import NarrationEditor from '../components/NarrationEditor.jsx';
import ScriptSummary from '../components/ScriptSummary.jsx';
import CompareVersions from '../components/CompareVersions.jsx';
import SceneEditor from '../components/SceneEditor.jsx';
import MentionTextarea from '../components/MentionTextarea.jsx';
import SourceVideoBox from '../components/SourceVideoBox.jsx';
import YouTubeDialog from '../components/YouTubeDialog.jsx';
import { sourceOf, looseLinkOf } from '../sourceVideo.js';
import PreviewStage from '../components/PreviewStage.jsx';
import VersionList, { versionKind, versionNumber } from '../components/VersionList.jsx';
import Modal from '../components/Modal.jsx';

// ── Lucide Icons ──
import {
  Sparkles, Settings, X, Loader, Monitor, Dices,
  PenLine, Images, Wand2, AudioLines, History,
} from 'lucide-react';

const STATUS_MODE = { generating: 'generating', rendering: 'rendering', composition_ready: 'preview_composition', ready: 'preview', failed: 'error' };
const TABS = [['brief', PenLine], ['media', Images], ['adjust', Wand2], ['narration', AudioLines], ['versions', History]];
// Without a project there is nothing to hold materials or versions.
const STANDALONE_TABS = TABS.filter(([name]) => name === 'brief' || name === 'narration');
const IN_PROGRESS = ['generating', 'rendering'];

const assetIdsIn = text => [...new Set([...text.matchAll(/@\[([^\]]+)\]\(([0-9a-f-]{36})\)/gi)].map(match => match[2]))];

async function send(url, body) {
  const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const data = await response.json();
  if (response.ok === false || data.error) throw new Error(data.error || 'Solicitarea nu a putut fi finalizată.');
  return data;
}

export default function Generator({ project = null, projectTitle = null, projectActions = null, assetsPanel = null, onProjectRefresh = () => {}, settingsRevision = 0, debugOpen = false, onDebugClose = () => {} }) {
  const { t, lang } = useTranslation();
  const versions = project?.versions || [];
  const [initial] = useState(() => {
    const draft = readPendingDraft(project?.id) || {brief:project?.brief || '',settings:project?.settings || {}};
    return { ...initialState(draft, versions), settings: draft.settings };
  });

  /* ---- Brief and settings: the working copy of one version (baseId) ---- */
  const [form, setForm] = useState(initial.form);
  const [baseId, setBaseId] = useState(initial.base?.id || null);
  const change = (key, value) => setForm(current => ({ ...current, [key]: value }));
  const { brief: prompt, audience, creativeStyle, creativeGoal, duration, width, height, useAudio, voiceName } = form;
  const setPrompt = value => change('brief', value);
  const base = versions.find(version => version.id === baseId) || null;
  const modified = !!base && !sameForm(form, versionForm(base));
  const numberOf = version => versionNumber(version, versions);
  // Unsent edits of versions the user has moved away from.
  const stash = useRef(new Map());
  const [saveState, setSaveState] = useState('');
  const [assisting, setAssisting] = useState(false);
  const [suggestion, setSuggestion] = useState('');
  const [assistError, setAssistError] = useState('');
  const [storyboard, setStoryboard] = useState([]);
  const [storyboarding, setStoryboarding] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  // `{url, found}` to add a video written in the brief, `{asset}` to change one.
  const [youtubeDialog, setYoutubeDialog] = useState(null);

  /* ---- Current video ---- */
  const [videoId, setVideoId] = useState(initial.base?.videoId || null);
  const [status, resubscribe] = useVideoStatus(videoId);
  const [pending, setPending] = useState(false);
  const [startingRender, setStartingRender] = useState(false);
  const [error, setError] = useState('');
  const mode = pending ? 'generating' : !videoId ? 'idle' : STATUS_MODE[status?.status] || 'loading';
  const isBusy = mode === 'generating' || mode === 'rendering';

  /* ---- Workspace ---- */
  const [tab, setTab] = useState('brief');
  const [narrationOpened, setNarrationOpened] = useState(false);
  const [adjustment, setAdjustment] = useState('');
  const [editor, setEditor] = useState(null);
  const [comparing, setComparing] = useState(false);
  const [debugHtml, setDebugHtml] = useState('');
  const [showDetails, setShowDetails] = useState(false);
  const isDebug = window.location.search.includes('debug=true');

  const tabs = project ? TABS : STANDALONE_TABS;
  const currentVersion = versions.find(version => version.videoId && version.videoId === videoId) || null;
  const versionReady = !!currentVersion && ['preview', 'preview_composition', 'rendering'].includes(mode);

  const latestDraft = useRef(null);
  const { brief: draftBrief, ...draftSettings } = form;
  latestDraft.current = { brief: draftBrief, settings: { ...initial.settings, ...draftSettings, draftVersionId: baseId, draftDirty: modified } };

  // Keep project saves ordered and flush before navigation, duplication or export.
  useEffect(() => {
    if (!project) return;
    const flush = () => { flushDraft(project.id, {keepalive:true}).catch(() => {}); };
    window.addEventListener('pagehide', flush);
    return () => { window.removeEventListener('pagehide', flush); flush(); };
  }, [project?.id]);

  useEffect(() => {
    if (!project) return;
    scheduleDraft(project.id, latestDraft.current, setSaveState);
  }, [project?.id, form, baseId, modified]);

  // A job may rewrite its version's brief and settings. The form follows the
  // version it was loaded from, unless the user has typed something since.
  const synced = useRef(initial.base ? { id: initial.base.id, form: versionForm(initial.base) } : null);
  useEffect(() => {
    if (!base) return;
    const next = versionForm(base), previous = synced.current;
    if (previous?.id === base.id && !sameForm(previous.form, next) && sameForm(form, previous.form)) setForm(next);
    synced.current = { id: base.id, form: next };
  }, [project?.versions, baseId]);

  useEffect(() => {
    if (!debugOpen || !videoId || (mode !== 'preview' && mode !== 'preview_composition')) return;
    (async () => {
      try {
        const res = await fetch(`/api/video/${videoId}/composition`);
        if (res.ok) setDebugHtml(await res.text());
      } catch {}
    })();
  }, [videoId, mode, debugOpen]);

  const refreshProject = () => { if (project) Promise.resolve(onProjectRefresh()).catch(err => setError(err.message)); };
  const showVideo = id => { setError(''); setDebugHtml(''); setVideoId(id); };
  const openTab = name => { setTab(name); if (name === 'narration') setNarrationOpened(true); };
  const onTabKey = event => {
    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    if (!step) return;
    const index = (tabs.findIndex(([name]) => name === tab) + step + tabs.length) % tabs.length;
    openTab(tabs[index][0]);
    event.currentTarget.children[index].focus();
  };

  /* ---- Versions ---- */
  const loadVersion = version => {
    if (version.id === baseId) return;
    if (modified) stash.current.set(baseId, form); else stash.current.delete(baseId);
    // Remember what was loaded, so a newer copy of the version can replace it.
    synced.current = { id: version.id, form: versionForm(version) };
    setForm(stash.current.get(version.id) || synced.current.form); setBaseId(version.id);
    setSuggestion(''); setStoryboard([]);
  };
  const openVersion = version => { showVideo(version.videoId); loadVersion(version); refreshProject(); };

  // Anything that finishes while it is on screen may have changed the project.
  const seen = useRef({});
  useEffect(() => {
    if (!status) return;
    const before = seen.current;
    seen.current = { videoId: status.videoId, status: status.status };
    if (before.videoId === status.videoId && IN_PROGRESS.includes(before.status) && !IN_PROGRESS.includes(status.status)) refreshProject();
  }, [status?.videoId, status?.status]);

  // When a job finishes, the brief and settings switch to the version it created:
  // an adjustment or a surprise rewrites them on the server.
  const job = useRef(null);
  const latest = useRef(null);
  latest.current = { form, videoId };
  const followJob = (id, keepDraft) => {
    job.current = { videoId: id, form, keep: keepDraft && modified ? { id: baseId, form } : null };
  };
  useEffect(() => {
    const finished = job.current;
    if (!finished || status?.videoId !== finished.videoId || !['composition_ready', 'ready'].includes(status.status)) return;
    job.current = null;
    Promise.resolve(onProjectRefresh()).then(next => {
      const version = next?.versions?.find(item => item.videoId === finished.videoId);
      if (!version || latest.current.videoId !== finished.videoId) return;
      if (finished.keep) stash.current.set(finished.keep.id, finished.keep.form);
      // Edits typed while the job ran are kept and show as changes to the new version.
      if (sameForm(latest.current.form, finished.form)) setForm(versionForm(version));
      setBaseId(version.id);
    }).catch(err => setError(err.message));
  }, [status?.videoId, status?.status]);

  const handleDeleteVersion = async version => {
    if (!window.confirm(`Ștergi definitiv versiunea v${numberOf(version)}, cu videoclipul ei? Materialele proiectului rămân.`)) return;
    setError('');
    try {
      const response = await fetch(`/api/projects/${project.id}/versions/${version.id}`, { method: 'DELETE' });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Versiunea nu a putut fi ștearsă.');
      stash.current.delete(version.id);
      const next = versions.find(item => item.id !== version.id && item.videoId) || null;
      if (videoId === version.videoId) showVideo(next?.videoId || null);
      if (baseId === version.id) {
        // Unsent edits are kept; otherwise the form follows the version now shown.
        if (next && !modified) {
          synced.current = { id: next.id, form: versionForm(next) };
          setForm(synced.current.form);
        }
        setBaseId(next?.id || null);
      }
      refreshProject();
    } catch (err) { setError(err.message); }
  };

  /* ---- Actions ---- */
  const handleAssist = async () => {
    setAssisting(true); setAssistError(''); setSuggestion('');
    try {
      const data = await send('/api/video/prompt-assist', { prompt, audience, style: creativeStyle, goal: creativeGoal, duration });
      setSuggestion(data.prompt);
    } catch (err) { setAssistError(err.message); }
    finally { setAssisting(false); }
  };

  const handleStoryboard = async () => {
    setStoryboarding(true); setAssistError('');
    try { setStoryboard((await send('/api/video/storyboard', {prompt,duration})).scenes); }
    catch (err) { setAssistError(err.message); } finally { setStoryboarding(false); }
  };

  /** Start a job that produces a new video and follow it. */
  const startJob = async (url, body, { onStarted, keepDraft = false } = {}) => {
    setPending(true); setError('');
    try {
      const data = await send(url, body);
      followJob(data.videoId, keepDraft); showVideo(data.videoId); onStarted?.(); refreshProject();
    } catch (err) { setError(err.message); }
    finally { setPending(false); }
  };

  // A mentioned YouTube material, or a clip to summarise, turns the generation into a recap.
  const source = project ? sourceOf(prompt, project.assets) : null;
  // A bare link would give an invented summary: it has to be a material first.
  const looseLink = project && !source ? looseLinkOf(prompt) : null;
  const rightsMissing = !!source && (source.link ? source.link.youtube.rights !== true : form.sourceDeclinedFor === source.key);
  const blocked = rightsMissing || !!looseLink;

  // The link written in the brief becomes a mention of the new material.
  const handleVideoSaved = async asset => {
    const added = youtubeDialog;
    setYoutubeDialog(null);
    await onProjectRefresh();
    // A function, so a "$" in the video's title stays as it is.
    if (added?.found) setForm(current => ({ ...current, brief: current.brief.replace(added.found, () => `@[${asset.name.replace(/[[\]]/g, '')}](${asset.id})`) }));
  };

  const handleGenerate = () => {
    const text = prompt.trim();
    if (!text || blocked) return;
    // The version stores these options, so its brief and settings can be reopened.
    const options = { quality: 'draft', audience, creativeStyle, creativeGoal, duration: Number(duration) || 10, width, height, useAudio, voiceName,
      useWebsite: form.useWebsite, threeD: form.threeD, brandColor: form.brandColor, brandFont: form.brandFont, brandColors: [form.brandColor].filter(Boolean), brandFonts: [form.brandFont].filter(Boolean), artStyle: form.artStyle };
    if (project) { options.projectId = project.id; options.assetIds = assetIdsIn(text); }
    if (source?.link) {
      // The server reads the choices from the material; these keep the version's settings in step.
      Object.assign(options, { duration: source.link.youtube.duration, useAudio: source.link.youtube.narration });
    } else if (source) {
      Object.assign(options, { sourceRights: true, summaryNarration: form.summaryNarration,
        summaryDuration: Number(form.summaryDuration) || 60, duration: Math.max(30, Number(form.summaryDuration) || 60), useAudio: form.summaryNarration,
        sourceFrom: form.sourceFrom.trim(), sourceTo: form.sourceTo.trim(), sourceFrames: form.sourceFrames });
    }
    // The narration of a recap is written from the source, not from an earlier script.
    if (options.useAudio && !source && form.audioPrompt.trim()) options.audioPrompt = form.audioPrompt.trim();
    if (options.useAudio && form.narrationStyle.trim()) options.narrationStyle = form.narrationStyle.trim();
    if (form.useWebsite && form.sourceUrl.trim()) options.sourceUrl = form.sourceUrl.trim();
    startJob('/api/video/generate', { prompt: text, options });
  };

  const handleAdjust = () => {
    if (!currentVersion || !adjustment.trim()) return;
    startJob(`/api/video/${currentVersion.videoId}/adjust`,
      { projectId: project.id, parentVersionId: currentVersion.id, instruction: adjustment, assetIds: assetIdsIn(adjustment) },
      { onStarted: () => setAdjustment(''), keepDraft: true });
  };

  const handleSurprise = () => {
    if (!currentVersion) return;
    startJob(`/api/video/${currentVersion.videoId}/surprise`, { projectId: project.id, parentVersionId: currentVersion.id }, { keepDraft: true });
  };

  // Without options the server renders with its defaults.
  const handleRender = async options => {
    if (!videoId) return;
    setError(''); setStartingRender(true);
    try { await send(`/api/video/${videoId}/render`, options); resubscribe(); }
    catch (err) { setError(err.message); }
    finally { setStartingRender(false); }
  };

  const handleNewVersion = result => { setEditor(null); followJob(result.videoId, true); showVideo(result.videoId); refreshProject(); };

  const briefPanel = <>
    {isDebug && (
      <div className={styles.debugQuickPanel}>
        <span>{t('debug.title')}</span>
        <button type="button" onClick={() => setForm(current => ({ ...current, brief: t('lumi.prompt'), duration: 10, useAudio: true, audioPrompt: t('lumi.narration'), useWebsite: true, sourceUrl: 'https://lumi.bot' }))} className={styles.btnOutlineSm}>
          {t('debug.load_defaults')}
        </button>
      </div>
    )}
    {base && <div className={modified ? styles.modified : styles.baseInfo} role="status">
      {modified ? <><span>Modificat față de v{numberOf(base)}. „Generează script” creează o versiune nouă.</span><button type="button" onClick={() => { stash.current.delete(base.id); setForm(versionForm(base)); }}>Revino la v{numberOf(base)}</button></>
        : <span>Brief-ul și setările versiunii v{numberOf(base)} · {versionKind(base)}</span>}
    </div>}
    <div className={styles.heading}><h2>{lang === 'ro' ? 'Ce vrei să creezi?' : 'What will you create?'}</h2><span className={styles.saveState}>{project ? saveState : ''}</span></div>
    <MentionTextarea
      value={prompt}
      onChange={setPrompt}
      assets={project?.assets || null}
      placeholder={t('form.prompt_placeholder')}
      aria-label="Brief"
      rows={7}
      className={styles.promptTextarea}
    />
    {project && <span className={styles.helpText}>{lang === 'ro' ? 'Scrie @ pentru un material sau descrie-l: „un colaj cu imaginile care încep cu …”. Poți cere și „caută imagini potrivite pe Pexels”.' : 'Type @ to insert an asset, or describe it: “a collage of the images starting with …”. You can also ask to “search Pexels for fitting images”.'}</span>}
    {source && <SourceVideoBox source={source} form={form} onChange={change} onEdit={() => setYoutubeDialog({ asset: source.link })} />}
    {looseLink && <div className={styles.suggestion} role="status"><span className={styles.helpText}>Ca să faci un sumar, linkul YouTube trebuie să fie în „Materiale”.</span>
      <div><button type="button" className={styles.assistButton} onClick={() => setYoutubeDialog(looseLink)}>Adaugă în materiale</button></div></div>}
    <div className={styles.assistRow}>
      <button type="button" className={styles.assistButton} onClick={handleAssist} disabled={!prompt.trim() || assisting}><Sparkles size={15} /> {assisting ? (lang === 'ro' ? 'Se pregătește…' : 'Creating…') : (lang === 'ro' ? 'Îmbunătățește cu AI' : 'Improve with AI')}</button>
      <button type="button" className={styles.assistButton} onClick={handleStoryboard} disabled={!prompt.trim() || storyboarding}><Monitor size={15} /> {storyboarding ? 'Se pregătește storyboard-ul…' : 'Propune storyboard'}</button>
    </div>
    {assistError && <p role="alert" className={styles.assistError}>{assistError}</p>}
    {suggestion && <div className={styles.suggestion}><strong>{lang === 'ro' ? 'Propunere AI' : 'AI suggestion'}</strong><textarea aria-label={lang === 'ro' ? 'Propunere AI' : 'AI suggestion'} value={suggestion} onChange={e => setSuggestion(e.target.value)} rows={6} className={styles.textareaSm} /><div><button type="button" className={styles.assistButton} onClick={() => { setPrompt(suggestion); setSuggestion(''); }}>{lang === 'ro' ? 'Folosește propunerea' : 'Use suggestion'}</button> <button type="button" className={styles.btnGhostSm} onClick={() => setSuggestion('')}>{lang === 'ro' ? 'Renunță' : 'Dismiss'}</button></div></div>}
    {storyboard.length > 0 && <div className={styles.suggestion}><strong>Storyboard propus</strong><span className={styles.helpText}>Editează scenele înainte să le adaugi în brief. Durată totală: {storyboard.reduce((sum,s)=>sum+(Number(s.duration)||0),0)} / {duration} sec.</span>{storyboard.map((scene,index)=><div className={styles.storyScene} key={index}><input className={styles.input} aria-label={`Titlu scenă ${index+1}`} value={scene.title} onChange={e=>setStoryboard(storyboard.map((item,i)=>i===index?{...item,title:e.target.value}:item))}/><input className={styles.inputSm} aria-label={`Durată scenă ${index+1}`} type="number" min="0.1" step="0.1" value={scene.duration} onChange={e=>setStoryboard(storyboard.map((item,i)=>i===index?{...item,duration:e.target.value}:item))}/><textarea className={styles.textareaSm} aria-label={`Descriere scenă ${index+1}`} rows={2} value={scene.description} onChange={e=>setStoryboard(storyboard.map((item,i)=>i===index?{...item,description:e.target.value}:item))}/></div>)}<div><button type="button" className={styles.assistButton} onClick={()=>{setPrompt(`${prompt}\n\nStoryboard:\n${storyboard.map((s,i)=>`${i+1}. ${s.title} (${s.duration}s): ${s.description}`).join('\n')}`);setStoryboard([]);}}>Adaugă în brief</button> <button type="button" className={styles.btnGhostSm} onClick={()=>setStoryboard([])}>Renunță</button></div></div>}
  </>;

  const openedLabel = currentVersion && <p className={styles.openedVersion}>Versiunea deschisă: <b>v{numberOf(currentVersion)} · {versionKind(currentVersion)}</b></p>;
  const working = mode === 'generating' && <p className={styles.emptyPanel}>Se creează versiunea nouă. Urmărește progresul în previzualizare.</p>;
  const panels = {
    brief: briefPanel,
    media: assetsPanel,
    adjust: versionReady ? <>
      {openedLabel}
      <MentionTextarea value={adjustment} onChange={setAdjustment} assets={project?.assets} listLabel="Materiale pentru ajustare" className={styles.textareaSm} aria-label="Ce dorești să modifici?" placeholder="Ce dorești să modifici? Scrie @ pentru un material." rows={6} />
      <p className={styles.helpText}>AI modifică versiunea deschisă și salvează rezultatul ca versiune nouă, cu brief-ul actualizat.</p>
      <button type="button" className={styles.btnGenerate} disabled={!adjustment.trim() || isBusy} onClick={handleAdjust}><Wand2 size={16} /> Aplică ajustarea</button>
      <div className={styles.surprise}>
        <button type="button" onClick={handleSurprise} disabled={isBusy}><Dices size={17} /> Surprinde-mă</button>
        <p>AI deduce scopul videoclipului și propune o abordare diferită, eventual cu materiale noi de pe Pexels. Versiunea deschisă rămâne neschimbată.</p>
      </div>
      {currentVersion.instruction && <div className={styles.changes}><strong>Ce s-a schimbat în această versiune</strong><p>{currentVersion.instruction}</p></div>}
    </> : working || <p className={styles.emptyPanel}>Deschide o versiune gata din „Versiuni” pentru a o ajusta cu AI.</p>,
    narration: <>
      <NarrationSettings form={form} onChange={change} />
      {narrationOpened && versionReady
        ? <>{openedLabel}<ScriptSummary key={`script-${currentVersion.id}`} videoId={currentVersion.videoId} onEdit={() => setEditor({ narration: true })} /><NarrationEditor key={currentVersion.id} projectId={project.id} version={currentVersion} assets={project.assets} onApplied={handleNewVersion} /></>
        : project && (working || <p className={styles.emptyPanel}>Deschide o versiune gata din „Versiuni” pentru a-i edita narațiunea și subtitrările.</p>)}
    </>,
    versions: <VersionList versions={versions} currentVideoId={videoId}
      onOpen={openVersion}
      onAdjust={version => { openVersion(version); openTab('adjust'); }}
      onCompare={() => setComparing(true)} onDelete={handleDeleteVersion} />,
  };
  const tabCount = { media: project?.assets.length, versions: versions.length };

  return (
    <div className={styles.root}>
      {!project && <header className={styles.header}><h1>{t('header.title')}</h1><span>{t('header.subtitle')}</span></header>}
      <div className={styles.projectBar}>
        {projectTitle}
        <button type="button" className={styles.settingsChip} onClick={() => setSettingsOpen(true)}>
          <Settings size={15} /><span>{t('sections.settings')}</span>
          <small>{duration || 10}s · {width}×{height}</small>
        </button>
        {projectActions}
      </div>
      <div className={styles.workspace}>
        <div className={styles.toolPanel}>
          <div className={styles.tabList} role="tablist" aria-label="Zone de lucru" onKeyDown={onTabKey}>
            {tabs.map(([name, Icon]) => <button type="button" role="tab" key={name} id={`tab-${name}`} aria-controls={`panel-${name}`} aria-selected={tab === name} tabIndex={tab === name ? 0 : -1} onClick={() => openTab(name)}>
              <Icon size={17} /><span>{t(`tabs.${name}`)}</span>{tabCount[name] > 0 && <em>{tabCount[name]}</em>}
            </button>)}
          </div>
          {/* Panels stay mounted so unsaved edits survive switching tabs. */}
          {tabs.map(([name]) => <div className={styles.tabPanel} key={name} id={`panel-${name}`} role="tabpanel" aria-labelledby={`tab-${name}`} hidden={tab !== name}>{panels[name]}</div>)}
          {(tab === 'brief' || tab === 'narration') && <div className={styles.tabFooter}>
            {rightsMissing && !isBusy && <p className={styles.helpText}>Pentru video-sumar, bifează {source.link ? 'în „Setări video”' : 'în tab-ul „Brief”'} că ai dreptul să folosești secvențe din video.</p>}
            <button type="button" onClick={handleGenerate} disabled={isBusy || !prompt.trim() || blocked} className={styles.btnGenerate}>
              {isBusy ? <><Loader size={18} className={styles.btnSpin} /> {t(mode === 'rendering' ? 'form.rendering' : 'form.generating')}</> : <><Sparkles size={18} /> {videoId ? t('actions.generate_new') : t('form.generate')}</>}
            </button>
          </div>}
        </div>

        <PreviewStage videoId={videoId} mode={mode} status={status} error={error} formSize={{ width, height }} settingsRevision={settingsRevision}
          startingRender={startingRender} onRender={handleRender} onEditScene={sceneId => setEditor({ sceneId })} onError={setError} />
      </div>

      {youtubeDialog && <YouTubeDialog projectId={project.id} url={youtubeDialog.url} asset={youtubeDialog.asset} onSaved={handleVideoSaved} onClose={() => setYoutubeDialog(null)} />}

      {debugOpen && (
        <aside className={styles.debugPanel} aria-label={t('debug.panel_title')}>
          <div className={styles.debugPanelHeader}>
            <span className={styles.debugPanelTitle}>{t('debug.panel_title')}</span>
            <button type="button" onClick={onDebugClose} className={styles.btnGhostSm} aria-label={t('debug.close')}>
              <X size={16} />
            </button>
          </div>
          <div className={styles.debugPanelBody}>
            {videoId ? (
              <>
                <div className={styles.debugRow}><span>{t('debug.video_id')}</span><code>{videoId}</code></div>
                <div className={styles.debugRow}><span>{t('debug.mode')}</span><code>{mode}</code></div>
                {status && (
                  <div className={styles.debugSection}>
                    <div className={styles.debugSectionTitle}>{t('debug.status')}</div>
                    <pre className={styles.debugPre}>{JSON.stringify(status, null, 2)}</pre>
                  </div>
                )}
                {debugHtml && (
                  <div className={styles.debugSection}>
                    <div className={styles.debugSectionTitle}>{t('debug.composition_html')}</div>
                    <button type="button" onClick={() => setShowDetails(prev => !prev)} className={styles.btnGhostSm}>
                      {showDetails ? t('debug.hide_html') : t('debug.show_html')} ({Math.round(debugHtml.length / 1024)} KB)
                    </button>
                    {showDetails && <pre className={styles.debugCode}>{debugHtml}</pre>}
                  </div>
                )}
              </>
            ) : (
              <p className={styles.debugEmpty}>{t('debug.empty')}</p>
            )}
          </div>
        </aside>
      )}
      {settingsOpen && <VideoSettingsDialog form={form} onChange={change} versionLabel={base ? `setările versiunii v${numberOf(base)}` : ''} onClose={() => setSettingsOpen(false)} />}
      {comparing && <Modal wide title="Compară versiuni" onClose={() => setComparing(false)}><CompareVersions versions={versions} embedded /></Modal>}
      {editor && videoId && <SceneEditor videoId={videoId} initialSceneId={editor.sceneId} focusNarration={editor.narration} onClose={() => setEditor(null)} onSaved={handleNewVersion} />}
    </div>
  );
}
