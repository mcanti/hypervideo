import { useEffect, useRef, useState } from 'react';
import { AlertCircle, Check, Copy, Download, ExternalLink, Film, Loader, Monitor, RotateCcw } from 'lucide-react';
import { useTranslation } from '../i18n/useTranslation.jsx';
import RenderButton from './RenderButton.jsx';
import AiReport from './AiReport.jsx';
import styles from './PreviewStage.module.css';

const fmtTime = seconds => `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;
const SAFE_MARGIN = 0.1;
const WARNING_LABELS = { audio: 'preview.audio_missing', '3d': 'preview.three_problem', render: 'preview.render_failed', materials: 'preview.materials_problem', quality: 'preview.quality_problem' };
const PROGRESS_LABELS = { fetching_website: 'progress.extracting', generating_composition: 'progress.generating_content', generating_audio: 'progress.generating_audio' };

/** True when visible text crosses the safe-area guide inside the composition. */
function textOutsideSafeArea(player) {
  const doc = player?.iframeElement?.contentDocument;
  const root = doc?.querySelector('[data-composition-id]');
  const bounds = root?.getBoundingClientRect();
  if (!bounds?.width || !bounds.height) return false;
  const left = bounds.left + bounds.width * SAFE_MARGIN, right = bounds.right - bounds.width * SAFE_MARGIN;
  const top = bounds.top + bounds.height * SAFE_MARGIN, bottom = bounds.bottom - bounds.height * SAFE_MARGIN;
  return [...root.querySelectorAll('h1,h2,h3,h4,p,span')].some(element => {
    if (!element.textContent.trim() || element.closest('#www2video-watermark')) return false;
    for (let node = element; node && node !== root; node = node.parentElement) {
      const style = doc.defaultView.getComputedStyle(node);
      if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) return false;
    }
    const rect = element.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0 && (rect.left < left || rect.right > right || rect.top < top || rect.bottom > bottom);
  });
}

/** The output side of the workspace: actions, player, messages and scene strip. */
const number = value => Number(value).toLocaleString('ro-RO');

/** The materials picked from the brief's words, so the choice can be checked. */
function ChosenMaterials({ project = [], stock = [] }) {
  if (!project.length && !stock.length) return null;
  return <details className={styles.narration}>
    <summary>Materiale alese din brief · {[project.length && `${project.length} din proiect`, stock.length && `${stock.length} noi de pe Pexels`].filter(Boolean).join(', ')}</summary>
    <p>{[...project, ...stock].join('\n')}</p>
  </details>;
}

/** What the analysis of a source video used. */
function Consumption({ frames, frameLimit, transcriptCharacters, tokens, downloadedMB, transcribedOn, part }) {
  const time = seconds => fmtTime(Math.floor(seconds));
  return <details className={styles.narration}>
    <summary>Analiza sursei · {tokens?.total != null ? `${number(tokens.total)} tokeni Gemini` : `${frames} cadre`}</summary>
    <p>{[`${frames} cadre trimise (limita ${frameLimit})`,
      transcriptCharacters ? `transcript local de ${number(transcriptCharacters)} caractere${transcribedOn ? ` (${transcribedOn === 'cuda' ? 'GPU' : 'CPU'})` : ''}` : 'fără sunet transcris',
      tokens?.input != null && `intrare ${number(tokens.input)} tokeni${tokens.images != null ? `, din care imagini ${number(tokens.images)}` : ''}`,
      downloadedMB ? `descărcat ${number(downloadedMB)} MB` : 'nimic descărcat',
      part && `interval ${time(part.start)}–${time(part.end)}`].filter(Boolean).join(' · ')}. Videoclipul original nu a fost trimis către AI.</p>
  </details>;
}

export default function PreviewStage({ videoId, mode, status, error, formSize, settingsRevision, startingRender, onRender, onEditScene, onError }) {
  const { t } = useTranslation();
  const playerRef = useRef(null);
  const [scenes, setScenes] = useState([]);
  const [size, setSize] = useState(null);
  // The MP4 may be larger than the composition, whose size the render options start from.
  const [compositionSize, setCompositionSize] = useState(null);
  const [safeArea, setSafeArea] = useState(false);
  const [safeWarning, setSafeWarning] = useState(false);
  const [copied, setCopied] = useState(false);
  const isComposition = mode === 'preview_composition', isVideo = mode === 'preview';
  const hasPreview = isComposition || isVideo;

  useEffect(() => { setSize(null); setCompositionSize(null); }, [videoId]);

  // Scene list and real frame size come from the composition itself.
  useEffect(() => {
    if (!videoId || !hasPreview) { setScenes([]); return; }
    const controller = new AbortController();
    fetch(`/api/video/${videoId}/composition`, { signal: controller.signal }).then(response => response.ok ? response.text() : '').then(html => {
      if (!html) return;
      const doc = new DOMParser().parseFromString(html, 'text/html');
      const root = doc.querySelector('[data-composition-id]');
      const width = Number(root?.getAttribute('data-width')), height = Number(root?.getAttribute('data-height'));
      if (width > 0 && height > 0) { setSize(current => current || { width, height }); setCompositionSize({ width, height }); }
      // textContent would glue together words that a line break separates.
      doc.querySelectorAll('br').forEach(element => element.replaceWith(' '));
      setScenes([...doc.querySelectorAll('#root > .clip')].map((element, index) => ({
        id: element.id || `scene-${index}`,
        start: Number(element.getAttribute('data-start')),
        duration: Number(element.getAttribute('data-duration')),
        title: element.querySelector('h1,h2,h3')?.textContent?.replace(/\s+/g, ' ').trim().slice(0, 60) || `Scena ${index + 1}`,
      })).filter(scene => Number.isFinite(scene.start) && Number.isFinite(scene.duration)));
    }).catch(err => { if (err.name !== 'AbortError') setScenes([]); });
    return () => controller.abort();
  }, [videoId, hasPreview]);

  useEffect(() => {
    const player = playerRef.current;
    if (!player) return;
    const failed = () => onError(t('preview.error_player'));
    player.addEventListener('error', failed);
    return () => player.removeEventListener('error', failed);
  }, [isComposition, videoId]);

  useEffect(() => {
    if (!safeArea || !isComposition) { setSafeWarning(false); return; }
    const check = () => { try { setSafeWarning(textOutsideSafeArea(playerRef.current)); } catch { setSafeWarning(false); } };
    check();
    const timer = setInterval(check, 1000);
    return () => clearInterval(timer);
  }, [safeArea, isComposition, videoId]);

  const download = () => {
    const link = document.createElement('a');
    link.href = `/api/video/${videoId}/download`;
    // The server names the file after the project, version and date.
    link.download = '';
    document.body.appendChild(link); link.click(); link.remove();
  };
  const copyUrl = () => {
    navigator.clipboard.writeText(`${window.location.origin}/api/video/${videoId}/download`);
    setCopied(true); setTimeout(() => setCopied(false), 2000);
  };

  const frame = size || formSize;
  const warnings = status?.warnings || [];
  const progress = status?.progress;
  const safeOverlay = safeArea && <div className={styles.safeOverlay} aria-label="Ghid zonă sigură" />;
  const title = isVideo ? 'Previzualizare MP4' : isComposition ? t('preview.composition_title') : 'Previzualizare';

  return (
    <section className={styles.stage} aria-label="Previzualizare">
      <header className={styles.bar}>
        <div className={styles.title}><strong>{title}</strong>{hasPreview && <small>{frame.width}×{frame.height}</small>}</div>
        <div className={styles.actions}>
          {isComposition && <RenderButton size={compositionSize || formSize} busy={startingRender} onRender={onRender}><Film size={14} /> {t('actions.render_mp4')}</RenderButton>}
          {isVideo && <>
            <button type="button" className={styles.primary} onClick={download}><Download size={14} /> {t('actions.download_mp4')}</button>
            <button type="button" className={styles.button} onClick={copyUrl}>{copied ? <><Check size={14} /> {t('actions.copied')}</> : <><Copy size={14} /> {t('actions.copy_url')}</>}</button>
            <RenderButton secondary size={compositionSize || formSize} busy={startingRender} title={t('actions.render_again_hint')} onRender={onRender}><RotateCcw size={14} /> {t('actions.render_again')}</RenderButton>
          </>}
          {hasPreview && <button type="button" className={styles.button} onClick={() => setSafeArea(!safeArea)} aria-pressed={safeArea}>Zonă sigură</button>}
          {hasPreview && <button type="button" className={styles.button} onClick={() => window.open(`/api/video/${videoId}/preview`, '_blank')} title={t('preview.open_new_tab')}><ExternalLink size={14} /> Preview</button>}
        </div>
      </header>

      <div className={styles.viewport}>
        {mode === 'idle' && <div className={styles.placeholder}><Monitor size={34} /><p>Previzualizarea apare aici după generare.</p></div>}
        {mode === 'loading' && <div className={styles.placeholder} role="status"><Loader size={28} className={styles.spin} /><p>Se încarcă…</p></div>}
        {(mode === 'generating' || mode === 'rendering') && <div className={styles.placeholder} role="status">
          <Loader size={32} className={styles.spin} />
          <p>{mode === 'rendering' ? progress?.message || t('preview.rendering') : PROGRESS_LABELS[progress?.step] ? t(PROGRESS_LABELS[progress.step]) : progress?.message || t('progress.waiting')}</p>
          <progress max="100" value={progress?.pct || 0} aria-label="Progres" />
          {mode === 'rendering' && <small>{progress?.pct || 0}% · Poți închide pagina: randarea continuă pe server.</small>}
        </div>}
        {mode === 'error' && <div className={styles.placeholder} role="alert"><AlertCircle size={30} /><p>{status?.error || t('error.generation_failed')}</p></div>}
        {hasPreview && <div className={styles.frame} style={{ '--ratio': frame.width / frame.height }}>
          {isComposition
            ? <hyperframes-player ref={playerRef} src={`/api/video/${videoId}/composition?v=${settingsRevision}`} controls class={styles.media} />
            : <video key={videoId} className={styles.media} src={`/api/video/${videoId}/download`} controls preload="metadata"
              onLoadedMetadata={event => { const { videoWidth: width, videoHeight: height } = event.target; if (width && height) setSize({ width, height }); }} />}
          {safeOverlay}
        </div>}
      </div>

      <div className={styles.details}>
        {error && <div className={styles.error} role="alert"><AlertCircle size={16} /><span>{error}</span></div>}
        {hasPreview && warnings.map(warning => <div className={styles.warning} role="status" key={warning.type}><AlertCircle size={16} /><span><b>{t(WARNING_LABELS[warning.type] || WARNING_LABELS.audio)}</b> {warning.message}</span></div>)}
        {hasPreview && status?.debugInfo?.art_direction && <p className={styles.direction}>Direcție vizuală: <b>{status.debugInfo.art_direction}</b></p>}
        {hasPreview && status?.debugInfo?.brief_materials && <ChosenMaterials {...status.debugInfo.brief_materials} />}
        {hasPreview && status?.debugInfo?.source_video?.consumption && <Consumption {...status.debugInfo.source_video.consumption} />}
        {hasPreview && status?.debugInfo?.ai && <AiReport {...status.debugInfo.ai} />}
        {safeArea && safeWarning && <p className={styles.warning} role="status">Textul vizibil depășește ghidul de zonă sigură și poate fi acoperit sau decupat.</p>}
        {scenes.length > 0 && <div className={styles.scenes}>
          <div className={styles.scenesHeader}><strong>Scene</strong><button type="button" className={styles.button} onClick={() => onEditScene(scenes[0].id)}><Film size={14} /> Editează în timeline</button></div>
          <div className={styles.sceneList}>{scenes.map((scene, index) => <button key={`${scene.id}-${index}`} type="button" title="Deschide în editor" onClick={() => onEditScene(scene.id)}>
            <span>{String(index + 1).padStart(2, '0')}</span><b>{scene.title}</b><small>{fmtTime(scene.start)} · {scene.duration}s</small>
          </button>)}</div>
        </div>}
        {hasPreview && status?.tts_text && <details className={styles.narration}>
          <summary>{t('preview.narration')} · {t('preview.voice')}: {status.tts_voice}</summary>
          <p>{status.tts_text}</p>
        </details>}
      </div>
    </section>
  );
}
