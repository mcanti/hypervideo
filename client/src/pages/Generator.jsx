import { useState, useEffect, useRef, useCallback } from 'react';
import { useTranslation } from '../i18n/useTranslation.jsx';
import styles from './Generator.module.css';
import { scheduleDraft, flushDraft, readPendingDraft } from './projectDraft.js';
import NarrationEditor from '../components/NarrationEditor.jsx';
import CompareVersions from '../components/CompareVersions.jsx';

// ── Lucide Icons ──
import {
  Sparkles, Settings, Play, Pause, RotateCcw, Download, Copy, Check,
  X, ChevronDown, Clock, Bug, Maximize2, ExternalLink, Trash2,
  Volume2, Subtitles, Globe, Languages, Loader, AlertCircle,
  CheckCircle, Eye, Plus, FileText, Monitor,
} from 'lucide-react';

const API = '';
const LS_KEY = 'www2video_history';

/* ========== HOOKS ========== */

function usePollStatus(videoId, onReady) {
  const [status, setStatus] = useState(null);

  useEffect(() => {
    if (!videoId) return;
    let cancelled = false;
    let timer;

    const poll = async () => {
      try {
        const res = await fetch(`${API}/api/video/${videoId}/status`);
        const data = await res.json();
        if (cancelled) return;
        setStatus(data);

        if (data.status === 'ready' || data.status === 'failed' || data.status === 'composition_ready') {
          if (onReady) onReady(data);
          if (data.status === 'ready' || data.status === 'failed') return;
        }
        timer = setTimeout(poll, 1500);
      } catch {
        if (!cancelled) timer = setTimeout(poll, 3000);
      }
    };

    poll();
    return () => { cancelled = true; clearTimeout(timer); };
  }, [videoId]);

  return status;
}

/* ========== HISTORY UTILS ========== */

function loadHistory() {
  try { return JSON.parse(localStorage.getItem(LS_KEY) || '[]'); }
  catch { return []; }
}

function saveToHistory(v) {
  const list = loadHistory().filter(item => item.id !== v.id);
  list.unshift({
    id: v.id, prompt: v.prompt, status: v.status, duration: v.duration || 10,
    width: v.width || 1280, height: v.height || 720, audioPrompt: v.audioPrompt || '',
    useAudio: v.useAudio || false, useSubtitles: v.useSubtitles || false,
    voiceName: v.voiceName || 'Kore', useWebsite: v.useWebsite || false,
    sourceUrl: v.sourceUrl || '', created_at: v.created_at || new Date().toISOString(),
  });
  localStorage.setItem(LS_KEY, JSON.stringify(list.slice(0, 20)));
}

/* ========== CONSTANTS ========== */

const GEMINI_VOICES = [
  { name: 'Kore', label: 'Female / Firm, strong, authoritative yet approachable' },
  { name: 'Aoede', label: 'Female / Breezy, light and airy, melodic' },
  { name: 'Autonoe', label: 'Female / Bright, clear and optimistic' },
  { name: 'Callirrhoe', label: 'Female / Easy-going, relaxed and natural' },
  { name: 'Despina', label: 'Female / Smooth, polished and flowing' },
  { name: 'Erinome', label: 'Female / Clear, crisp and precise' },
  { name: 'Gacrux', label: 'Female / Mature, warm and seasoned' },
  { name: 'Laomedeia', label: 'Female / Upbeat, energetic and lively' },
  { name: 'Leda', label: 'Female / Youthful, fresh and friendly' },
  { name: 'Pulcherrima', label: 'Female / Forward, direct and confident' },
  { name: 'Sadachbia', label: 'Female / Lively, spirited and bright' },
  { name: 'Schedar', label: 'Female / Even, balanced and steady' },
  { name: 'Sulafat', label: 'Female / Warm, gentle and reassuring' },
  { name: 'Umbriel', label: 'Female / Easy-going, casual and natural' },
  { name: 'Vindemiatrix', label: 'Female / Gentle, soft and calming' },
  { name: 'Zephyr', label: 'Female / Bright, clear and fresh' },
  { name: 'Achernar', label: 'Female / Soft, gentle and soothing' },
  { name: 'Puck', label: 'Male / Upbeat, lively and energetic' },
  { name: 'Charon', label: 'Male / Informative, calm and professional' },
  { name: 'Fenrir', label: 'Male / Excitable, dynamic and expressive' },
  { name: 'Alnilam', label: 'Male / Firm, strong and grounded' },
  { name: 'Orus', label: 'Male / Firm, solid and confident' },
  { name: 'Algenib', label: 'Male / Gravelly, rich and textured' },
  { name: 'Algieba', label: 'Male / Smooth, mellow and flowing' },
  { name: 'Achird', label: 'Male / Friendly, warm and approachable' },
  { name: 'Enceladus', label: 'Male / Breathy, intimate and close' },
  { name: 'Iapetus', label: 'Male / Clear, crisp and articulate' },
  { name: 'Rasalgethi', label: 'Male / Informative, educational and precise' },
  { name: 'Sadaltager', label: 'Male / Knowledgeable, authoritative yet approachable' },
  { name: 'Zubenelgenubi', label: 'Male / Casual, laid-back and conversational' },
];

const RESOLUTIONS = [
  { value: '1280x720', label: '1280×720 (HD)' },
  { value: '1920x1080', label: '1920×1080 (Full HD)' },
  { value: '2560x1440', label: '2560×1440 (2K)' },
  { value: '720x1280', label: '720×1280 (Reels)' },
  { value: '1080x1920', label: '1080×1920 (Full Reels)' },
  { value: '1080x1080', label: '1080×1080 (Square)' },
];

/* ========== HELPERS ========== */

function fmtTime(seconds) {
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

const canInteract = (s) => s === 'ready' || s === 'failed' || s === 'composition_ready';

const stepGroups = {
  'queued': -1, 'initializing': 0, 'initialized': 0,
  'generating_composition': 1, 'composition_ai': 1, 'composition_done': 1,
  'generating_audio': 1, 'audio_done': 1, 'audio_skip': 1,
  'writing_composition': 2, 'validating': 3, 'lint_warning': 3, 'validated': 3,
  'composition_ready': 3, 'rendering_video': 4, 'finalizing': 5,
  'fetching_website': 0, 'extracting_identity': 1, 'saving_identity': 2,
  'ready': 6, 'failed': 6,
};

/* ========== STATUS ICON ========== */

const StatusIcon = ({ status }) => {
  if (status === 'ready') return <CheckCircle size={16} className={styles.iconGreen} />;
  if (status === 'composition_ready') return <Eye size={16} className={styles.iconPurple} />;
  if (status === 'failed') return <AlertCircle size={16} className={styles.iconRed} />;
  return <Loader size={16} className={styles.iconSpin} />;
};

/* ========== MAIN COMPONENT ========== */

export default function Generator({ project = null, onProjectRefresh = () => {} }) {
  const { t, lang, toggleLang } = useTranslation();
  const [initialDraft] = useState(() => readPendingDraft(project?.id) || {brief:project?.brief || '',settings:project?.settings || {}});

  /* ---- State ---- */
  const [prompt, setPrompt] = useState(initialDraft.brief);
  const [mentionQuery, setMentionQuery] = useState(null);
  const [mentionStart, setMentionStart] = useState(0);
  const promptRef = useRef(null);
  const [parentVersion, setParentVersion] = useState(null);
  const [adjustment, setAdjustment] = useState('');
  const [adjustMention, setAdjustMention] = useState(null);
  const adjustRef = useRef(null);
  const [saveState, setSaveState] = useState('');
  const [audience, setAudience] = useState(initialDraft.settings.audience || '');
  const [creativeStyle, setCreativeStyle] = useState(initialDraft.settings.creativeStyle || '');
  const [creativeGoal, setCreativeGoal] = useState(initialDraft.settings.creativeGoal || '');
  const [brandColor, setBrandColor] = useState(initialDraft.settings.brandColor || '#7667e8');
  const [brandFont, setBrandFont] = useState(initialDraft.settings.brandFont || 'Arial');
  const [assisting, setAssisting] = useState(false);
  const [suggestion, setSuggestion] = useState('');
  const [assistError, setAssistError] = useState('');
  const [storyboard, setStoryboard] = useState([]);
  const [storyboarding, setStoryboarding] = useState(false);
  const [url, setUrl] = useState(initialDraft.settings.sourceUrl || '');
  const [duration, setDuration] = useState(initialDraft.settings.duration ?? 10);
  const [width, setWidth] = useState(initialDraft.settings.width ?? 1280);
  const [height, setHeight] = useState(initialDraft.settings.height ?? 720);
  const [useWebsite, setUseWebsite] = useState(initialDraft.settings.useWebsite ?? false);
  const [useAudio, setUseAudio] = useState(initialDraft.settings.useAudio ?? false);
  const [useSubtitles, setUseSubtitles] = useState(initialDraft.settings.useSubtitles ?? false);
  const [audioPrompt, setAudioPrompt] = useState(initialDraft.settings.audioPrompt ?? '');
  const [voiceName, setVoiceName] = useState(initialDraft.settings.voiceName ?? 'Kore');
  const [videoId, setVideoId] = useState(null);
  const [mode, setMode] = useState('idle');
  const [history, setHistory] = useState(loadHistory);
  const [error, setError] = useState('');
  const [historyStatus, setHistoryStatus] = useState(null);
  const [debugOpen, setDebugOpen] = useState(false);
  const [debugHtml, setDebugHtml] = useState('');
  const [showDetails, setShowDetails] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [historyExpanded, setHistoryExpanded] = useState(false);
  const previewRef = useRef(null);
  const playerRef = useRef(null);
  const [previewExpanded, setPreviewExpanded] = useState(false);
  const [playerReady, setPlayerReady] = useState(false);
  const [playerDuration, setPlayerDuration] = useState(0);
  const [scenes, setScenes] = useState([]);
  const [showSafeArea, setShowSafeArea] = useState(false);
  const [safeWarning, setSafeWarning] = useState(false);

  /* ---- Stock video state ---- */
  const [useStockVideo, setUseStockVideo] = useState(false);
  const [stockProvider, setStockProvider] = useState('pexels');
  const [stockApiKeys, setStockApiKeys] = useState({});
  const [stockSearchQuery, setStockSearchQuery] = useState('');
  const [stockSearchResults, setStockSearchResults] = useState([]);
  const [stockSearchError, setStockSearchError] = useState('');
  const [stockSearching, setStockSearching] = useState(false);
  const [selectedStockUrl, setSelectedStockUrl] = useState('');

  /* ---- Video custom controls ---- */
  const [videoPlaying, setVideoPlaying] = useState(false);
  const [videoCurrentTime, setVideoCurrentTime] = useState(0);
  const [videoDuration, setVideoDuration] = useState(0);

  /* ── SINGLE collapsible settings section ── */
  const [settingsOpen, setSettingsOpen] = useState(false);
  const latestDraft = useRef(null);
  latestDraft.current = { brief:prompt, settings:{...initialDraft.settings,duration,width,height,useWebsite,useAudio,useSubtitles,audioPrompt,voiceName,sourceUrl:url,brandColor,brandFont,audience,creativeStyle,creativeGoal} };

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
  }, [project?.id, prompt, duration, width, height, useWebsite, useAudio, useSubtitles, audioPrompt, voiceName, url, brandColor, brandFont, audience, creativeStyle, creativeGoal]);

  const assetIdsIn = text => [...new Set([...text.matchAll(/@\[([^\]]+)\]\(([0-9a-f-]{36})\)/gi)].map(match => match[2]))];
  const handlePromptChange = event => {
    const value = event.target.value; const caret = event.target.selectionStart;
    setPrompt(value);
    const match = value.slice(0, caret).match(/(?:^|\s)@([^\s@\[\]]*)$/);
    if (match && project) { setMentionQuery(match[1].toLowerCase()); setMentionStart(caret - match[1].length - 1); }
    else setMentionQuery(null);
  };
  const insertMention = asset => {
    const caret = promptRef.current?.selectionStart ?? prompt.length;
    const token = `@[${asset.name.replace(/[\[\]]/g, '')}](${asset.id})`;
    setPrompt(prompt.slice(0, mentionStart) + token + ' ' + prompt.slice(caret));
    setMentionQuery(null); promptRef.current?.focus();
  };
  const handleAdjustmentChange = event => {
    const value = event.target.value, caret = event.target.selectionStart;
    setAdjustment(value);
    const match = value.slice(0, caret).match(/(?:^|\s)@([^\s@\[\]]*)$/);
    setAdjustMention(match ? { query:match[1].toLowerCase(), start:caret - match[1].length - 1 } : null);
  };
  const insertAdjustMention = asset => {
    const caret = adjustRef.current?.selectionStart ?? adjustment.length;
    const token = `@[${asset.name.replace(/[\[\]]/g, '')}](${asset.id})`;
    setAdjustment(adjustment.slice(0, adjustMention.start) + token + ' ' + adjustment.slice(caret));
    setAdjustMention(null); adjustRef.current?.focus();
  };

  const isDebug = window.location.search.includes('debug=true');

  /* ---- Polling callback ---- */
  const handlePollReady = (data) => {
    if (data.status === 'composition_ready' || data.status === 'ready' || data.status === 'failed') {
      const list = loadHistory();
      const idx = list.findIndex(item => item.id === videoId);
      if (idx !== -1 && list[idx].status !== 'ready' && list[idx].status !== 'failed') {
        list[idx].status = data.status;
        localStorage.setItem(LS_KEY, JSON.stringify(list.slice(0, 20)));
        setHistory(loadHistory());
      }
    }
    if (data.status === 'composition_ready') setMode('preview_composition');
    else if (data.status === 'ready') setMode('preview');
    else if (data.status === 'failed') { setError(data.error || t('error.generation_failed')); setMode('error'); }
  };

  const status = usePollStatus(
    (mode === 'generating' || mode === 'rendering' || mode === 'preview_composition') ? videoId : null,
    handlePollReady
  );

  /* ---- Fetch debug HTML ---- */
  useEffect(() => {
    if (!videoId || (mode !== 'preview' && mode !== 'preview_composition')) return;
    if (!debugOpen && !isDebug) return;
    (async () => {
      try {
        const res = await fetch(`${API}/api/video/${videoId}/preview`);
        if (res.ok) setDebugHtml(await res.text());
      } catch {}
    })();
  }, [videoId, mode, debugOpen, isDebug]);

  /* ---- Load history video ---- */
  const loadHistoryVideo = async (v) => {
    setVideoId(v.id);
    if (v.status === 'generating') setMode('generating');
    else setMode(v.status === 'composition_ready' ? 'preview_composition' : 'preview');
    setPrompt(v.prompt || '');
    setDuration(v.duration || 10); setWidth(v.width || 1280); setHeight(v.height || 720);
    setUseAudio(v.useAudio || false); setUseSubtitles(v.useSubtitles || false);
    setAudioPrompt(v.audioPrompt || ''); setVoiceName(v.voiceName || 'Kore');
    setUseWebsite(v.useWebsite || false); setUrl(v.sourceUrl || '');
    setUseStockVideo(v.useStockVideo || false); setStockProvider(v.stockProvider || 'pexels');
    setStockSearchQuery(v.stockSearchQuery || ''); setSelectedStockUrl(v.selectedStockUrl || '');
    setHistoryStatus(null); setError(''); setHistoryExpanded(false);
    try {
      const res = await fetch(`${API}/api/video/${v.id}/status`);
      const data = await res.json();
      setHistoryStatus(data);
      if (data.tts_text) { setUseAudio(true); setAudioPrompt(data.tts_text); }
      if (data.tts_voice) setVoiceName(data.tts_voice);
    } catch {}
  };

  const handleDeleteHistory = async (e, id) => {
    e.stopPropagation(); e.preventDefault();
    try { await fetch(`${API}/api/video/${id}`, { method: 'DELETE' }); } catch {}
    const list = loadHistory().filter(item => item.id !== id);
    localStorage.setItem(LS_KEY, JSON.stringify(list));
    setHistory(loadHistory());
  };

  /* ---- Stock video search ---- */
  const handleStockSearch = async () => {
    const q = stockSearchQuery.trim();
    if (!q) return;
    setStockSearching(true);
    setStockSearchError('');
    setStockSearchResults([]);
    try {
      const res = await fetch(`${API}/api/video/stock/search`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          query: q,
          provider: stockProvider,
          per_page: 15,
          min_duration: 3,
        }),
      });
      const data = await res.json();
      if (data.error) {
        setStockSearchError(data.error);
      } else if (data.items && data.items.length > 0) {
        setStockSearchResults(data.items);
        // Auto-select first result
        setSelectedStockUrl(data.items[0].url);
      } else {
        setStockSearchError(t('form.stock_no_results'));
      }
    } catch (err) {
      setStockSearchError(err.message);
    } finally {
      setStockSearching(false);
    }
  };

  /* ---- Generate ---- */
  const handleAssist = async () => {
    setAssisting(true); setAssistError(''); setSuggestion('');
    try {
      const res = await fetch(`${API}/api/video/prompt-assist`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt, audience, style: creativeStyle, goal: creativeGoal, duration, language: lang }),
      });
      const data = await res.json();
      if (!res.ok || data.error) throw new Error(data.error || 'Assistant unavailable');
      setSuggestion(data.prompt);
    } catch (err) { setAssistError(err.message); }
    finally { setAssisting(false); }
  };

  const handleStoryboard = async () => {
    setStoryboarding(true); setAssistError('');
    try {
      const res = await fetch(`${API}/api/video/storyboard`, {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({prompt,duration})});
      const data = await res.json(); if (!res.ok || data.error) throw new Error(data.error || 'Storyboard unavailable');
      setStoryboard(data.scenes);
    } catch (err) { setAssistError(err.message); } finally { setStoryboarding(false); }
  };

  const handleGenerate = async () => {
    const text = prompt.trim();
    if (!text) return;
    setVideoId(null); setMode('generating'); setError(''); setDebugHtml('');
    const options = { quality: 'draft', duration, width, height, useAudio, useSubtitles, voiceName };
    options.brandColors = [brandColor]; options.brandFonts = [brandFont];
    if (project) { options.projectId = project.id; options.assetIds = assetIdsIn(text); }
    if (audioPrompt.trim()) options.audioPrompt = audioPrompt.trim();
    if (useWebsite && url.trim()) options.sourceUrl = url.trim();
    if (useStockVideo && selectedStockUrl) {
      options.stockVideoUrl = selectedStockUrl;
      options.stockProvider = stockProvider;
    }
    try {
      const res = await fetch(`${API}/api/video/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: text, options }),
      });
      const data = await res.json();
      if (data.error) { setError(data.error); setMode('error'); return; }
      setVideoId(data.videoId);
      if (project) Promise.resolve(onProjectRefresh()).catch(err => setError(err.message));
      saveToHistory({ id: data.videoId, prompt: text, status: 'generating', duration, width, height, useAudio, useSubtitles, audioPrompt: audioPrompt.trim(), voiceName, useWebsite, sourceUrl: url.trim(), useStockVideo, stockProvider, stockSearchQuery: stockSearchQuery.trim(), selectedStockUrl, created_at: new Date().toISOString() });
      setHistory(loadHistory());
    } catch (err) { setError(err.message); setMode('error'); }
  };

  const handleAdjust = async () => {
    if (!project || !parentVersion?.videoId || !adjustment.trim()) return;
    setMode('generating'); setError('');
    try {
      const response = await fetch(`/api/video/${parentVersion.videoId}/adjust`, {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({projectId:project.id,parentVersionId:parentVersion.id,instruction:adjustment,assetIds:assetIdsIn(adjustment)})});
      const data = await response.json();
      if (!response.ok || data.error) throw new Error(data.error || 'Adjust failed');
      setVideoId(data.videoId); setAdjustment(''); setParentVersion(null); Promise.resolve(onProjectRefresh()).catch(err => setError(err.message));
    } catch (err) { setError(err.message); setMode('error'); }
  };

  const handleRenderMP4 = async () => {
    if (!videoId) return;
    setMode('rendering'); setError('');
    try {
      const res = await fetch(`${API}/api/video/${videoId}/render`, { method: 'POST' });
      const data = await res.json();
      if (data.error) { setError(data.error); setMode('preview_composition'); return; }
    } catch (err) { setError(err.message); setMode('preview_composition'); }
  };

  const handleDownload = () => {
    if (!videoId) return;
    const a = document.createElement('a');
    a.href = `${API}/api/video/${videoId}/download`;
    a.download = `www2video-${videoId.slice(0, 8)}.mp4`;
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
  };

  const handleRegenerate = () => { setVideoId(null); handleGenerate(); };

  /* ---- Video controls ---- */
  const handleVideoPlayPause = useCallback(() => {
    const video = previewRef.current;
    if (!video) return;
    if (video.paused) { video.play(); setVideoPlaying(true); }
    else { video.pause(); setVideoPlaying(false); }
  }, []);

  const handleVideoRestart = useCallback(() => {
    const video = previewRef.current;
    if (!video) return;
    video.currentTime = 0; setVideoCurrentTime(0);
    video.play(); setVideoPlaying(true);
  }, []);

  const handleVideoTimeUpdate = useCallback(() => {
    const video = previewRef.current;
    if (!video) return;
    setVideoCurrentTime(video.currentTime);
  }, []);

  const handleVideoLoadedMetadata = useCallback(() => {
    const video = previewRef.current;
    if (!video) return;
    setVideoDuration(video.duration);
  }, []);

  useEffect(() => {
    const video = previewRef.current;
    if (!video) return;
    setVideoPlaying(!video.paused);
    setVideoCurrentTime(video.currentTime || 0);
    setVideoDuration(video.duration || 0);
  }, [mode, videoId]);

  useEffect(() => {
    if (!videoId || !['preview','preview_composition'].includes(mode)) { setScenes([]); return; }
    const controller = new AbortController();
    fetch(`/api/video/${videoId}/composition`,{signal:controller.signal}).then(res=>res.ok ? res.text() : '').then(html=>{
      if (!html) return;
      const doc = new DOMParser().parseFromString(html,'text/html');
      const found = [...doc.querySelectorAll('#root > .clip')].map((el,index)=>({id:el.id || `scene-${index}`,start:Number(el.getAttribute('data-start')),duration:Number(el.getAttribute('data-duration')),title:el.querySelector('h1,h2,h3')?.textContent?.trim().slice(0,60) || `Scena ${index+1}`})).filter(scene=>Number.isFinite(scene.start) && Number.isFinite(scene.duration));
      setScenes(found);
    }).catch(err=>{if (err.name !== 'AbortError') setScenes([]);});
    return ()=>controller.abort();
  },[videoId,mode]);

  const seekScene = (time) => {
    if (mode === 'preview' && previewRef.current) previewRef.current.currentTime = time;
    else if (typeof playerRef.current?.seek === 'function') playerRef.current.seek(time);
  };

  useEffect(() => {
    if (!showSafeArea || mode !== 'preview_composition') { setSafeWarning(false); return; }
    const check = () => {
      try {
        const doc = playerRef.current?.iframeElement?.contentDocument;
        const root = doc?.querySelector('[data-composition-id]');
        if (!root) { setSafeWarning(false); return; }
        const bounds = root.getBoundingClientRect();
        if (!bounds.width || !bounds.height) { setSafeWarning(false); return; }
        const left = bounds.left + bounds.width * .1, right = bounds.right - bounds.width * .1;
        const top = bounds.top + bounds.height * .1, bottom = bounds.bottom - bounds.height * .1;
        const risky = [...root.querySelectorAll('h1,h2,h3,h4,p,span')].some(el => {
          if (!el.textContent.trim()) return false;
          for (let node = el; node && node !== root; node = node.parentElement) {
            const style = doc.defaultView.getComputedStyle(node);
            if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) return false;
          }
          const rect = el.getBoundingClientRect();
          return rect.width > 0 && rect.height > 0 && (rect.left < left || rect.right > right || rect.top < top || rect.bottom > bottom);
        });
        setSafeWarning(risky);
      } catch { setSafeWarning(false); }
    };
    check(); const timer = setInterval(check, 1000); return () => clearInterval(timer);
  }, [showSafeArea, mode, videoId]);

  /* ---- HyperFrames player events ---- */
  useEffect(() => {
    const player = playerRef.current;
    if (!player) return;
    const onReady = (e) => { setPlayerReady(true); setPlayerDuration(e.detail?.duration || 0); };
    const onError = () => { setError(t('preview.error_player')); };
    player.addEventListener('ready', onReady);
    player.addEventListener('error', onError);
    setPlayerReady(false); setPlayerDuration(0);
    return () => { player.removeEventListener('ready', onReady); player.removeEventListener('error', onError); };
  }, [mode, videoId]);

  /* ---- Derived state ---- */
  const isGenerating = mode === 'generating' || mode === 'rendering';
  const showBottomBar = mode === 'preview' || mode === 'preview_composition';

  /* ---- Timeline steps ---- */
  const timelineSteps = [
    { step: 'initializing', key: 'progress.preparing' },
    { step: 'generating_composition', key: 'progress.content' },
    { step: 'writing_composition', key: 'progress.saving' },
    { step: 'validating', key: 'progress.validating' },
    { step: 'rendering_video', key: 'progress.video' },
    { step: 'finalizing', key: 'progress.finalizing' },
  ];

  return (
    <div className={styles.app}>
      {/* ══════ HEADER ══════ */}
      <header className={styles.header}>
        {!project && <img src="/assets/logo-inv.png" className={styles.logo} alt="Cognitum" />}
        <div className={styles.headerTitleGroup}>
          {project ? <span className={styles.eyebrow}>EDITOR / HYPERFRAMES</span> : <><h1 className={styles.title}>{t('header.title')}</h1><span className={styles.subtitle}>{t('header.subtitle')}</span></>}
        </div>
        <div className={styles.headerActions}>
          <button onClick={toggleLang} className={styles.iconBtn} title={lang === 'ro' ? 'English' : 'Română'}>
            <Languages size={18} />
            <span style={{ fontSize: 11, fontWeight: 600 }}>{t('header.lang_toggle')}</span>
          </button>
          <button
            onClick={() => setDebugOpen(!debugOpen)}
            className={`${styles.iconBtn} ${debugOpen ? styles.iconBtnActive : ''}`}
            title={debugOpen ? t('header.debug_hide') : t('header.debug_show')}
          >
            <Bug size={18} />
          </button>
          {isDebug && <span className={styles.debugBadge}>DEBUG</span>}
        </div>
      </header>

      <main className={styles.main}>
        {/* ══════ DEBUG QUICK-LOAD ══════ */}
        {isDebug && (
          <div className={styles.debugQuickPanel}>
            <span>{t('debug.title')}</span>
            <button onClick={() => {
              setPrompt(t('lumi.prompt')); setDuration(10);
              setUseAudio(true); setAudioPrompt(t('lumi.narration'));
              setUseWebsite(true); setUrl('https://lumi.bot');
            }} className={styles.btnOutlineSm}>
              {t('debug.load_defaults')}
            </button>
          </div>
        )}

        {/* ══════ DEBUG INFO PANEL ══════ */}
        {debugOpen && (
          <div className={styles.debugPanel}>
            <div className={styles.debugPanelHeader}>
              <span className={styles.debugPanelTitle}>{t('debug.panel_title')}</span>
              <button onClick={() => setDebugOpen(false)} className={styles.btnGhostSm} aria-label={t('debug.close')}>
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
                      <button onClick={() => setShowDetails(prev => !prev)} className={styles.btnGhostSm}>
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
          </div>
        )}

        {/* ══════ TWO-COLUMN LAYOUT ══════ */}
        <div className={styles.layout}>
          {/* ═══ LEFT: FORM ═══ */}
          <div className={styles.formPanel}>
            {/* ── Prompt (always visible) ── */}
            <div className={styles.studioHeading}>
              <div><span className={styles.eyebrow}>CREATIVE STUDIO / 01</span><h2>{lang === 'ro' ? 'Ce vrei să creezi?' : 'What will you create?'}</h2><p>{lang === 'ro' ? 'Pornește de la o idee. Construiește un brief cu ajutorul AI.' : 'Start with an idea. Build a creative brief with AI.'}</p></div>
              <Sparkles size={21} />
            </div>
            <textarea
              ref={promptRef}
              value={prompt}
              onChange={handlePromptChange}
              placeholder={t('form.prompt_placeholder')}
              rows={5}
              className={styles.promptTextarea}
            />
            {project && <span className={styles.saveState}>{saveState}</span>}
            {mentionQuery !== null && <div className={styles.mentionList} role="listbox" aria-label="Materiale proiect">{project.assets.filter(a => a.name.toLowerCase().includes(mentionQuery)).map(asset => <button type="button" role="option" aria-selected="false" key={asset.id} onMouseDown={event => event.preventDefault()} onClick={() => insertMention(asset)}><span>{asset.kind}</span> {asset.name}</button>)}{!project.assets.some(a => a.name.toLowerCase().includes(mentionQuery)) && <span>Nu există materiale potrivite.</span>}</div>}
            <div className={styles.briefGrid}>
              <input aria-label={lang === 'ro' ? 'Public țintă' : 'Target audience'} value={audience} onChange={e => setAudience(e.target.value)} placeholder={lang === 'ro' ? 'Public țintă' : 'Target audience'} className={styles.input} />
              <input aria-label={lang === 'ro' ? 'Stil vizual' : 'Visual style'} value={creativeStyle} onChange={e => setCreativeStyle(e.target.value)} placeholder={lang === 'ro' ? 'Stil vizual' : 'Visual style'} className={styles.input} />
              <input aria-label={lang === 'ro' ? 'Obiectiv' : 'Goal'} value={creativeGoal} onChange={e => setCreativeGoal(e.target.value)} placeholder={lang === 'ro' ? 'Obiectiv / mesaj' : 'Goal / message'} className={styles.input} />
            </div>
            <button type="button" className={styles.assistButton} onClick={handleAssist} disabled={!prompt.trim() || assisting}><Sparkles size={15} /> {assisting ? (lang === 'ro' ? 'Se pregătește…' : 'Creating…') : (lang === 'ro' ? 'Îmbunătățește promptul cu AI' : 'Improve prompt with AI')}</button>
            <button type="button" className={styles.assistButton} onClick={handleStoryboard} disabled={!prompt.trim() || storyboarding}><Monitor size={15} /> {storyboarding ? 'Se pregătește storyboard-ul…' : 'Propune un storyboard'}</button>
            {assistError && <p role="alert" className={styles.assistError}>{assistError}</p>}
            {suggestion && <div className={styles.suggestion}><strong>{lang === 'ro' ? 'Propunere AI' : 'AI suggestion'}</strong><textarea aria-label={lang === 'ro' ? 'Propunere AI' : 'AI suggestion'} value={suggestion} onChange={e => setSuggestion(e.target.value)} rows={6} className={styles.textareaSm} /><div><button type="button" className={styles.assistButton} onClick={() => { setPrompt(suggestion); setSuggestion(''); }}>{lang === 'ro' ? 'Folosește propunerea' : 'Use suggestion'}</button> <button type="button" className={styles.btnGhostSm} onClick={() => setSuggestion('')}>{lang === 'ro' ? 'Renunță' : 'Dismiss'}</button></div></div>}
            {storyboard.length > 0 && <div className={styles.suggestion}><strong>Storyboard propus</strong><span className={styles.helpText}>Editează scenele înainte să le adaugi în brief. Durată totală: {storyboard.reduce((sum,s)=>sum+(Number(s.duration)||0),0)} / {duration} sec.</span>{storyboard.map((scene,index)=><div className={styles.storyScene} key={index}><input className={styles.input} aria-label={`Titlu scenă ${index+1}`} value={scene.title} onChange={e=>setStoryboard(storyboard.map((item,i)=>i===index?{...item,title:e.target.value}:item))}/><input className={styles.inputSm} aria-label={`Durată scenă ${index+1}`} type="number" min="0.1" step="0.1" value={scene.duration} onChange={e=>setStoryboard(storyboard.map((item,i)=>i===index?{...item,duration:e.target.value}:item))}/><textarea className={styles.textareaSm} aria-label={`Descriere scenă ${index+1}`} rows={2} value={scene.description} onChange={e=>setStoryboard(storyboard.map((item,i)=>i===index?{...item,description:e.target.value}:item))}/></div>)}<div><button type="button" className={styles.assistButton} onClick={()=>{setPrompt(`${prompt}\n\nStoryboard:\n${storyboard.map((s,i)=>`${i+1}. ${s.title} (${s.duration}s): ${s.description}`).join('\n')}`);setStoryboard([]);}}>Adaugă în brief</button> <button type="button" className={styles.btnGhostSm} onClick={()=>setStoryboard([])}>Renunță</button></div></div>}


            {/* ── SINGLE collapsible SETTINGS section ── */}
            <button
              onClick={() => setSettingsOpen(!settingsOpen)}
              className={`${styles.settingsToggle} ${settingsOpen ? styles.settingsToggleOpen : ''}`}
              aria-expanded={settingsOpen}
            >
              <Settings size={16} />
              <span>{t('sections.settings')}</span>
              <ChevronDown size={16} className={`${styles.chevron} ${settingsOpen ? styles.chevronOpen : ''}`} />
            </button>

            {settingsOpen && (
              <div className={styles.settingsBody}>
                {/* Duration + Resolution */}
                <div className={styles.fieldRow}>
                  <div className={styles.fieldSm}>
                    <label className={styles.fieldLabel}>{t('form.duration_label')}</label>
                    <input type="text" inputMode="numeric" value={duration}
                      onChange={e => { const v = e.target.value; if (v === '' || /^\d+$/.test(v)) { const n = parseInt(v, 10); if (n >= 1 && n <= 120) setDuration(n); else if (v === '') setDuration(''); } }}
                      onBlur={e => { const n = parseInt(e.target.value, 10); if (isNaN(n) || n < 1) setDuration(10); else if (n > 120) setDuration(120); else setDuration(n); }}
                      className={styles.inputSm}
                    />
                  </div>
                  <div className={styles.fieldGrow}>
                    <label className={styles.fieldLabel}>{t('form.resolution_label')}</label>
                    <select value={`${width}x${height}`}
                      onChange={e => { const [w, h] = e.target.value.split('x').map(Number); setWidth(w); setHeight(h); }}
                      className={styles.select}
                    >
                      {RESOLUTIONS.map(r => <option key={r.value} value={r.value}>{r.label}</option>)}
                    </select>
                  </div>
                </div>

                <div className={styles.divider} />

                <div className={styles.fieldRow}><div className={styles.fieldSm}><label className={styles.fieldLabel} htmlFor="brand-color">Culoare proiect</label><input id="brand-color" type="color" value={brandColor} onChange={e=>setBrandColor(e.target.value)} /></div><div className={styles.fieldGrow}><label className={styles.fieldLabel} htmlFor="brand-font">Font proiect</label><select id="brand-font" value={brandFont} onChange={e=>setBrandFont(e.target.value)} className={styles.select}>{['Arial','Georgia','Verdana','Tahoma','Trebuchet MS'].map(font=><option key={font}>{font}</option>)}</select></div></div>

                <div className={styles.divider} />

                {/* Audio */}
                <label className={styles.checkRow}>
                  <input type="checkbox" checked={useAudio} onChange={e => setUseAudio(e.target.checked)} className={styles.checkbox} />
                  <Volume2 size={16} className={styles.checkIcon} />
                  <span>{t('form.audio_narration')}</span>
                </label>
                {useAudio && (
                  <div className={styles.conditionalFields}>
                    <textarea value={audioPrompt} onChange={e => setAudioPrompt(e.target.value)}
                      placeholder={t('form.audio_placeholder')} rows={2}
                      className={styles.textareaSm}
                    />
                    <label className={styles.fieldLabel}>{t('form.voice_label')}</label>
                    <select value={voiceName} onChange={e => setVoiceName(e.target.value)} className={styles.select}>
                      {GEMINI_VOICES.map(v => <option key={v.name} value={v.name}>{v.label}</option>)}
                    </select>
                  </div>
                )}

                <div className={styles.divider} />

                {/* Website */}
                <label className={styles.checkRow}>
                  <input type="checkbox" checked={useWebsite} onChange={e => setUseWebsite(e.target.checked)} className={styles.checkbox} />
                  <Globe size={16} className={styles.checkIcon} />
                  <span>{t('form.website_extract')}</span>
                </label>
                {useWebsite && (
                  <div className={styles.conditionalFields}>
                    <label className={styles.fieldLabel}>{t('form.website_url_label')}</label>
                    <input type="text" value={url} onChange={e => setUrl(e.target.value)}
                      placeholder={t('form.website_url_placeholder')}
                      className={styles.input}
                    />
                  </div>
                )}

                {/* Subtitles */}
                <div className={styles.checkRow}><Subtitles size={16} className={styles.checkIcon} /><span>Subtitrările se configurează în editorul versiunii, după generare.</span></div>

                <div className={styles.divider} />

                {/* Stock Video */}
                <label className={styles.checkRow}>
                  <input type="checkbox" checked={useStockVideo} onChange={e => setUseStockVideo(e.target.checked)} className={styles.checkbox} />
                  <Monitor size={16} className={styles.checkIcon} />
                  <span>{t('form.stock_video')}</span>
                </label>
                {useStockVideo && (
                  <div className={styles.conditionalFields}>
                    <label className={styles.fieldLabel}>{t('form.stock_provider_label')}</label>
                    <select value={stockProvider} onChange={e => setStockProvider(e.target.value)} className={styles.select}>
                      <option value="pexels">Pexels</option>
                      <option value="pixabay">Pixabay</option>
                      <option value="coverr">Coverr</option>
                    </select>
                    <label className={styles.fieldLabel}>{t('form.stock_api_key_label')}</label>
                    <input type="password" value={stockApiKeys[stockProvider] || ''}
                      onChange={e => setStockApiKeys(prev => ({ ...prev, [stockProvider]: e.target.value }))}
                      placeholder={t('form.stock_api_key_placeholder')}
                      className={styles.input}
                    />
                    {stockProvider === 'pixabay' && (
                      <span className={styles.helpText}>{t('form.stock_pixabay_hint')}</span>
                    )}
                    {stockProvider === 'coverr' && (
                      <span className={styles.helpText}>{t('form.stock_coverr_hint')}</span>
                    )}
                    {stockProvider === 'pexels' && (
                      <span className={styles.helpText}>{t('form.stock_pexels_hint')}</span>
                    )}
                  </div>
                )}

                <div className={styles.divider} />

                {/* Stock Video search (visible when stock video is enabled) */}
                {useStockVideo && (
                  <div className={styles.stockSearchSection}>
                    <label className={styles.fieldLabel}>{t('form.stock_search_label')}</label>
                    <div className={styles.stockSearchRow}>
                      <input type="text" value={stockSearchQuery}
                        onChange={e => setStockSearchQuery(e.target.value)}
                        placeholder={t('form.stock_search_placeholder')}
                        className={styles.input}
                        onKeyDown={e => { if (e.key === 'Enter') handleStockSearch(); }}
                      />
                      <button onClick={handleStockSearch} disabled={stockSearching || !stockSearchQuery.trim()}
                        className={styles.btnOutlineSm}>
                        {stockSearching ? t('form.searching') : t('form.search')}
                      </button>
                    </div>
                    {stockSearchResults.length > 0 && (
                      <div className={styles.stockResultsBox}>
                        {stockSearchResults.map((item, idx) => (
                          <div key={idx}
                            className={`${styles.stockResultItem} ${selectedStockUrl === item.url ? styles.stockResultSelected : ''}`}
                            onClick={() => setSelectedStockUrl(item.url)}
                          >
                            {item.thumbnail && (
                              <img src={item.thumbnail} alt="" className={styles.stockThumb} />
                            )}
                            <div className={styles.stockResultInfo}>
                              <span className={styles.stockResultDuration}>{item.duration}s</span>
                              <span className={styles.stockResultRes}>{item.width}×{item.height}</span>
                              {item.user && <span className={styles.stockResultUser}>© {item.user}</span>}
                            </div>
                            <input type="radio" checked={selectedStockUrl === item.url}
                              onChange={() => setSelectedStockUrl(item.url)}
                              className={styles.stockRadio}
                            />
                          </div>
                        ))}
                      </div>
                    )}
                    {stockSearchError && (
                      <span className={styles.stockError}>{stockSearchError}</span>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Generate Button (when idle/generating — no bottom bar) */}
            {!showBottomBar && (
              <button onClick={handleGenerate} disabled={isGenerating || !prompt.trim()} className={styles.btnGenerate}>
                {isGenerating ? <><Loader size={18} className={styles.btnSpin} /> {t('form.generating')}</> : <><Sparkles size={18} /> {t('form.generate')}</>}
              </button>
            )}
          </div>

          {/* ═══ RIGHT: OUTPUT ═══ */}
          <div className={styles.outputPanel}>
            {project && <div className={styles.versionPanel}><div className={styles.versionHeader}><strong>Versiuni proiect</strong><span>{project.versions.length}</span></div>{project.versions.length === 0 ? <p>Prima compoziție va apărea aici.</p> : project.versions.map(version => <div className={styles.versionRow} key={version.id}><button type="button" onClick={async () => { try { const response = await fetch(`/api/video/${version.videoId}/status`); const data = await response.json(); if (!response.ok) throw new Error(data.error); setVideoId(version.videoId); setMode(data.status === 'ready' ? 'preview' : data.status === 'composition_ready' ? 'preview_composition' : 'generating'); setHistoryStatus(data); setParentVersion(version); } catch (err) { setError(err.message); } }} disabled={!version.videoId}><strong>{version.instruction ? 'Adjust' : 'Generare'}</strong><span>{version.instruction || version.prompt}</span></button><button type="button" disabled={!version.videoId} onClick={() => setParentVersion(version)}>Adjust</button></div>)}{parentVersion && <div className={styles.adjustPanel}><strong>Continuă de la versiunea selectată</strong><p>{parentVersion.instruction || parentVersion.prompt}</p><textarea ref={adjustRef} className={styles.textareaSm} value={adjustment} onChange={handleAdjustmentChange} placeholder="Ce dorești să modifici?" rows={3}/>{adjustMention && <div className={styles.mentionList} role="listbox" aria-label="Materiale pentru ajustare">{project.assets.filter(a => a.name.toLowerCase().includes(adjustMention.query)).map(asset => <button type="button" role="option" aria-selected="false" key={asset.id} onMouseDown={event => event.preventDefault()} onClick={() => insertAdjustMention(asset)}><span>{asset.kind}</span> {asset.name}</button>)}</div>}<button type="button" className={styles.assistButton} disabled={!adjustment.trim() || isGenerating} onClick={handleAdjust}>Aplică ajustarea</button><button type="button" className={styles.btnGhostSm} onClick={()=>setParentVersion(null)}>Renunță</button></div>}</div>}
            {project && parentVersion && <NarrationEditor projectId={project.id} version={parentVersion} assets={project.assets} onApplied={result => { setVideoId(result.videoId); setMode(result.status === 'composition_ready' ? 'preview_composition' : 'generating'); setParentVersion(null); Promise.resolve(onProjectRefresh()).catch(err => setError(err.message)); }} />}
            {project && <CompareVersions versions={project.versions} />}
            {scenes.length > 0 && <div className={styles.scenePanel}><strong>Scene</strong><div>{scenes.map((scene,index)=><button key={`${scene.id}-${index}`} type="button" onClick={()=>seekScene(scene.start)}><span>{String(index+1).padStart(2,'0')}</span><b>{scene.title}</b><small>{fmtTime(scene.start)} · {scene.duration}s</small></button>)}</div></div>}
            {/* ── History ── */}
            {history.length > 0 && (
              <div className={styles.historyPanel}>
                <button className={styles.historyToggle} onClick={() => setHistoryExpanded(!historyExpanded)} aria-expanded={historyExpanded}>
                  <Clock size={16} />
                  <span className={styles.historyToggleTitle}>{t('history.title')}</span>
                  <span className={styles.historyBadge}>{history.length}</span>
                  <ChevronDown size={14} className={`${styles.chevron} ${historyExpanded ? styles.chevronOpen : ''}`} />
                </button>
                {historyExpanded && (
                  <div className={styles.historyList}>
                    {history.map(v => (
                      <div key={v.id} onClick={() => loadHistoryVideo(v)}
                        className={canInteract(v.status) ? styles.historyItem : styles.historyItemDisabled}
                      >
                        <StatusIcon status={v.status} />
                        <span className={styles.historyItemText}>
                          {v.prompt.length > 48 ? v.prompt.slice(0, 48) + '…' : v.prompt}
                        </span>
                        <button onClick={(e) => handleDeleteHistory(e, v.id)}
                          className={styles.historyDelete} title={t('history.delete')}
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* ── Generating ── */}
            {mode === 'generating' && (
              <div className={styles.statusCard}>
                <Loader size={32} className={styles.spinnerIcon} />
                <p className={styles.statusText}>
                  {status?.progress?.step === 'fetching_website' ? t('progress.extracting')
                    : status?.progress?.step === 'generating_composition' ? t('progress.generating_content')
                    : status?.progress?.step === 'generating_audio' ? t('progress.generating_audio')
                    : status?.progress?.message || t('progress.waiting')}
                </p>
                <div className={styles.progressDots}>
                  {timelineSteps.slice(0, 4).map((s, i) => {
                    const currentStep = status?.progress?.step ? (stepGroups[status.progress.step] ?? -1) : -1;
                    return <div key={s.step}
                      className={`${styles.dot} ${currentStep > i ? styles.dotDone : currentStep === i ? styles.dotActive : ''}`}
                    />;
                  })}
                </div>
              </div>
            )}

            {/* ── Composition Preview ── */}
            {mode === 'preview_composition' && videoId && (
              <div className={styles.previewCard}>
                <div className={styles.previewHeader}>
                  <Eye size={16} />
                  <span className={styles.previewTitle}>{t('preview.composition_title')}</span>
                  <span className={styles.previewRes}>{width}×{height}</span>
                  <div className={styles.spacer} />
                  <button type="button" onClick={()=>setShowSafeArea(!showSafeArea)} className={styles.btnGhostSm} aria-pressed={showSafeArea}>Zonă sigură</button>
                  <button onClick={() => setPreviewExpanded(!previewExpanded)} className={styles.btnIconSm}>
                    <Maximize2 size={14} />
                  </button>
                  <button onClick={() => window.open(`${API}/api/video/${videoId}/composition`, '_blank')} className={styles.btnIconSm} title={t('preview.open_new_tab')}>
                    <ExternalLink size={14} />
                  </button>
                </div>
                {historyStatus && (historyStatus.tts_text || historyStatus.tts_voice) && (
                  <div className={styles.metaBar}>
                    {historyStatus.tts_text && <span><b>{t('preview.narration')}:</b> {historyStatus.tts_text}</span>}
                    {historyStatus.tts_voice && <span><b>{t('preview.voice')}:</b> {historyStatus.tts_voice}</span>}
                  </div>
                )}
                <div className={previewExpanded ? styles.playerExpanded : styles.playerBox}>
                  <div className={styles.safeStage}><hyperframes-player
                    ref={playerRef}
                    src={`${API}/api/video/${videoId}/composition`}
                    controls
                    className={styles.player}
                    style={{ aspectRatio: previewExpanded ? undefined : `${width}/${height}` }}
                  />{showSafeArea && <div className={styles.safeOverlay} aria-label="Ghid zonă sigură"/>}</div>
                </div>
                {showSafeArea && safeWarning && <p className={styles.safeWarning} role="status">Textul vizibil depășește ghidul de zonă sigură și poate fi acoperit sau decupat.</p>}
              </div>
            )}

            {/* ── Rendering ── */}
            {mode === 'rendering' && (
              <div className={styles.statusCard}>
                <Loader size={32} className={styles.spinnerIcon} style={{ color: 'var(--color-green-500)' }} />
                <p className={styles.statusText}>{t('preview.rendering')}</p>
                <div className={styles.progressBar}><div className={styles.progressFill} /></div>
              </div>
            )}

            {/* ── MP4 Preview ── */}
            {mode === 'preview' && videoId && (
              <div className={styles.previewCard}>
                <div className={styles.previewHeader}><span className={styles.previewTitle}>Previzualizare MP4</span><div className={styles.spacer}/><button type="button" onClick={()=>setShowSafeArea(!showSafeArea)} className={styles.btnGhostSm} aria-pressed={showSafeArea}>Zonă sigură</button></div>
                {historyStatus && (historyStatus.tts_text || historyStatus.tts_voice) && (
                  <div className={styles.metaBar}>
                    {historyStatus.tts_text && <span><b>{t('preview.narration')}:</b> {historyStatus.tts_text}</span>}
                    {historyStatus.tts_voice && <span><b>{t('preview.voice')}:</b> {historyStatus.tts_voice}</span>}
                  </div>
                )}
                <div className={styles.safeStage}><video ref={previewRef} className={styles.video}
                  style={{ aspectRatio: `${width}/${height}` }}
                  onTimeUpdate={handleVideoTimeUpdate}
                  onLoadedMetadata={handleVideoLoadedMetadata}
                  onPlay={() => setVideoPlaying(true)}
                  onPause={() => setVideoPlaying(false)}
                >
                  <source src={`${API}/api/video/${videoId}/download`} type="video/mp4" />
                </video>{showSafeArea && <div className={styles.safeOverlay} aria-label="Ghid zonă sigură"/>}</div>
                <div className={styles.videoControls}>
                  <button onClick={handleVideoPlayPause} className={styles.videoCtrlBtn} aria-label={videoPlaying ? t('actions.pause') : t('actions.play')}>
                    {videoPlaying ? <Pause size={18} /> : <Play size={18} />}
                  </button>
                  <button onClick={handleVideoRestart} className={styles.videoCtrlBtn} aria-label={t('actions.restart')}>
                    <RotateCcw size={18} />
                  </button>
                  <span className={styles.videoTime}>{fmtTime(videoCurrentTime)} / {fmtTime(videoDuration || duration)}</span>
                </div>
              </div>
            )}

            {/* ── Error ── */}
            {error && (
              <div className={styles.errorBox}>
                <AlertCircle size={16} />
                <span>{error}</span>
              </div>
            )}
          </div>
        </div>
      </main>

      {/* ══════ FIXED BOTTOM BAR ══════ */}
      {showBottomBar && (
        <>
          <div className={styles.bottomBar}>
            <div className={styles.bottomBarInner}>
              <button onClick={handleGenerate} disabled={isGenerating || !prompt.trim()} className={styles.btnGenerate} style={{ flex: 1 }}>
                {isGenerating ? <><Loader size={18} className={styles.btnSpin} /> {t('form.generating')}</> : <><Sparkles size={18} /> {t('actions.generate_new')}</>}
              </button>
              {mode === 'preview' && (
                <button onClick={handleDownload} className={styles.btnSuccess} style={{ flex: 1 }}>
                  <Download size={18} /> {t('actions.download_mp4')}
                </button>
              )}
              {mode === 'preview' && (
                <button onClick={() => {
                  navigator.clipboard.writeText(`${window.location.origin}/api/video/${videoId}/download`);
                  setCopiedUrl(true); setTimeout(() => setCopiedUrl(false), 2000);
                }} className={styles.btnOutline} style={{ flex: 1 }}>
                  {copiedUrl ? <><Check size={18} /> {t('actions.copied')}</> : <><Copy size={18} /> {t('actions.copy_url')}</>}
                </button>
              )}
              {mode === 'preview_composition' && (
                <>
                  <button onClick={handleRenderMP4} className={styles.btnSuccess} style={{ flex: 1 }}>
                    <Download size={18} /> {t('actions.download_mp4')}
                  </button>
                  <button onClick={handleRegenerate} className={styles.btnOutline} style={{ flex: 1 }}>
                    <RotateCcw size={18} /> {t('actions.regenerate')}
                  </button>
                </>
              )}
            </div>
          </div>
          <div className={styles.bottomBarSpacer} />
        </>
      )}
    </div>
  );
}
