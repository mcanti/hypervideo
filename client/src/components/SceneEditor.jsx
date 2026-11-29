import { useEffect, useMemo, useRef, useState } from 'react';
import { Play, Pause, ZoomIn, ZoomOut, ArrowLeft, ArrowRight, Film, Image, Volume2, Mic, Plus, Sparkles } from 'lucide-react';
import Modal from './Modal.jsx';
import styles from './SceneEditor.module.css';
import { MIN_DURATION, MAX_DURATION, clampDuration, layoutScenes, moveItem } from './sceneTimeline.js';
import LineInspector from './LineInspector.jsx';
import { anchorAt, fittedDurations, isFresh, openScript, placeLines, scriptPayload, scriptSignature, signature, voiceOf } from './narrationLines.js';

const seconds = value => `${(Math.round(value * 10) / 10).toFixed(1)}s`;
const textLabel = tag => /^h[1-6]$/.test(tag) ? 'Titlu' : tag === 'p' ? 'Paragraf' : 'Text';
const MEDIA = { video: [Film, 'Video'], image: [Image, 'Imagine'], audio: [Volume2, 'Audio'] };

async function request(url, body, signal) {
  const response = await fetch(url, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal } : { signal });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Solicitarea nu a putut fi finalizată.');
  return data;
}

/** Follow a drag until the pointer is released, even outside the element. */
function trackPointer(onMove, onEnd) {
  const finish = () => {
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', finish);
    window.removeEventListener('pointercancel', finish);
    onEnd?.();
  };
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', finish);
  window.addEventListener('pointercancel', finish);
}

export default function SceneEditor({ videoId, initialSceneId, focusNarration = false, onClose, onSaved }) {
  const [data, setData] = useState(null);
  const [order, setOrder] = useState([]);
  const [texts, setTexts] = useState({});
  const [selectedId, setSelectedId] = useState(initialSceneId);
  const [draft, setDraft] = useState(null);
  const [error, setError] = useState('');
  const [draftError, setDraftError] = useState('');
  const [saving, setSaving] = useState(false);
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [zoom, setZoom] = useState(60);
  const [player, setPlayer] = useState(null);
  const [script, setScript] = useState(null);
  const [lineId, setLineId] = useState(null);
  const [speaking, setSpeaking] = useState('');
  const sound = useRef(null);
  const timeRef = useRef(0);
  const trackRef = useRef(null);
  const scrollRef = useRef(null);

  const seek = value => {
    timeRef.current = value; setTime(value);
    if (typeof player?.seek === 'function') player.seek(value);
  };
  // Show a scene after its entrance animations have had time to run.
  const previewTime = (start, duration) => start + Math.max(0, Math.min(1.6, duration - 0.1));

  useEffect(() => {
    const controller = new AbortController();
    request(`/api/scenes/${videoId}`, null, controller.signal).then(result => {
      setData(result);
      setOrder(result.scenes.map(scene => ({ id: scene.id, duration: scene.duration })));
      setScript(openScript(result.script));
      if (focusNarration) setLineId(result.script?.segments[0]?.id || null);
      const first = result.scenes.find(scene => scene.id === initialSceneId) || result.scenes[0];
      if (!first) return;
      setSelectedId(first.id);
      timeRef.current = previewTime(first.start, first.duration); setTime(timeRef.current);
      const width = scrollRef.current?.clientWidth;
      if (width && result.duration) setZoom(Math.min(240, Math.max(20, (width - 40) / result.duration)));
    }).catch(err => { if (err.name !== 'AbortError') setError(err.message); });
    return () => controller.abort();
  }, [videoId, initialSceneId]);

  const byId = useMemo(() => new Map((data?.scenes || []).map(scene => [scene.id, scene])), [data]);
  const blocks = useMemo(() => data ? layoutScenes(data.scenes, order) : [], [data, order]);
  const total = blocks.length ? Math.max(...blocks.map(block => block.start + Number(block.duration))) : 0;
  const timingChanged = !!data && order.some((item, i) => item.id !== data.scenes[i].id || Number(item.duration) !== data.scenes[i].duration);
  const textEdits = Object.entries(texts).map(([key, value]) => {
    const split = key.lastIndexOf(':');
    const sceneId = key.slice(0, split), index = Number(key.slice(split + 1));
    return { sceneId, index, value, original: byId.get(sceneId)?.texts[index]?.value };
  }).filter(edit => edit.value !== edit.original);
  const lines = useMemo(() => placeLines(script, blocks), [script, blocks]);
  const originalScript = useMemo(() => scriptSignature(openScript(data?.script)), [data]);
  const scriptChanged = !!script && (data?.script ? scriptSignature(script) !== originalScript : script.segments.length > 0);
  const dirty = timingChanged || textEdits.length > 0 || scriptChanged;
  const emptyLine = !!script?.segments.some(line => !line.text.trim());
  const invalid = emptyLine || order.some(item => !(Number(item.duration) >= MIN_DURATION && Number(item.duration) <= MAX_DURATION));
  const payload = {
    ...(timingChanged ? { scenes: order.map(item => ({ id: item.id, duration: Number(item.duration) })) } : {}), texts: textEdits,
    ...(scriptChanged ? { narration: scriptPayload(script) } : {}),
  };
  const payloadKey = JSON.stringify(payload);
  // Newly generated audio changes the preview even when the saved data does not.
  const audioKey = script?.segments.map(line => line.key).join() || '';

  // Unsaved changes are previewed through a server-built draft.
  useEffect(() => {
    if (!dirty) { setDraft(null); setDraftError(''); return; }
    if (invalid) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      request(`/api/scenes/${videoId}/draft`, JSON.parse(payloadKey), controller.signal)
        .then(result => { setDraft(result.html); setDraftError(''); })
        .catch(err => { if (err.name !== 'AbortError') setDraftError(err.message); });
    }, 500);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [videoId, payloadKey, audioKey, dirty, invalid]);
  useEffect(() => () => sound.current?.pause(), []);

  useEffect(() => {
    if (!player) return;
    const onReady = () => { player.seek?.(timeRef.current); setPlaying(false); };
    const onTime = event => { const value = event.detail?.currentTime; if (Number.isFinite(value)) { timeRef.current = value; setTime(value); } };
    const onPlay = () => setPlaying(true), onStop = () => setPlaying(false);
    const events = { ready: onReady, timeupdate: onTime, play: onPlay, pause: onStop, ended: onStop };
    for (const [name, handler] of Object.entries(events)) player.addEventListener(name, handler);
    return () => { for (const [name, handler] of Object.entries(events)) player.removeEventListener(name, handler); };
  }, [player]);

  const setDuration = (id, value) => setOrder(current => current.map(item => item.id === id ? { ...item, duration: value } : item));
  const select = block => { setLineId(null); setSelectedId(block.id); setPlaying(false); player?.pause?.(); seek(previewTime(block.start, Number(block.duration))); };

  /* ---- Narration ---- */
  const editLine = (id, changes) => setScript(current => ({ ...current, segments: current.segments.map(line => line.id === id ? { ...line, ...changes } : line) }));
  const selectLine = item => { setLineId(item.line.id); player?.pause?.(); seek(item.start); };
  const addLine = sceneId => {
    const base = script || { voice: data.voice || 'Kore', style: '', segments: [] };
    const block = blocks.find(item => item.id === sceneId) || blocks[0];
    const own = placeLines(base, blocks).filter(item => item.line.sceneId === block?.id);
    const offset = own.length ? Math.round((own.at(-1).end - block.start + 0.1) * 10) / 10 : 0.2;
    const id = `line-${Date.now().toString(36)}-${base.segments.length}`;
    // Lines are kept in scene order so equal times stay predictable.
    const segments = [...base.segments, { id, sceneId: block?.id || null, offset, text: '', direction: '', key: null, spoken: null }];
    setScript({ ...base, segments }); setLineId(id);
  };
  const deleteLine = id => { setScript(current => ({ ...current, segments: current.segments.filter(line => line.id !== id) })); setLineId(null); };

  /** Generate the audio of a line if its words or delivery changed. */
  const generateLine = async line => {
    if (isFresh(script, line)) return line.key;
    const spoken = signature(script, line);
    const result = await request('/api/speech', { voice: voiceOf(script, line), style: script.style, direction: line.direction, text: line.text, ...(line.take ? { take: line.take } : {}) });
    editLine(line.id, { key: result.key, duration: result.duration, spoken });
    return result.key;
  };
  const listen = async line => {
    setSpeaking(line.id); setError('');
    try {
      const key = await generateLine(line);
      sound.current?.pause(); player?.pause?.();
      sound.current = new Audio(`/api/speech/${key}.wav`);
      sound.current.play()?.catch(() => {});
    } catch (err) { setError(err.message); }
    finally { setSpeaking(''); }
  };
  const retake = line => {
    const next = { ...line, take: (line.take || 0) + 1 };
    editLine(line.id, { take: next.take });
    listen(next);
  };
  const generateAll = async () => {
    setSpeaking('all'); setError('');
    try { for (const line of script.segments) if (line.text.trim()) await generateLine(line); }
    catch (err) { setError(err.message); }
    finally { setSpeaking(''); }
  };
  const proposeScript = async source => {
    setSpeaking(source); setError('');
    try {
      const proposed = openScript(await request(`/api/scenes/${videoId}/script`, { source }));
      setScript(proposed); setLineId(proposed.segments[0]?.id || null);
    } catch (err) { setError(err.message); }
    finally { setSpeaking(''); }
  };
  const fitScenes = () => setOrder(current => { const fitted = new Map(fittedDurations(lines, blocks).map(item => [item.id, item.duration])); return current.map(item => ({ ...item, duration: Math.min(MAX_DURATION, fitted.get(item.id) ?? item.duration) })); });
  const startLineDrag = (event, item) => {
    if (event.button > 0) return;
    const origin = event.clientX;
    setLineId(item.line.id);
    trackPointer(move => {
      if (Math.abs(move.clientX - origin) < 4) return;
      editLine(item.line.id, anchorAt(blocks, Math.max(0, item.start + (move.clientX - origin) / zoom)));
    });
  };

  const startResize = (event, block) => {
    event.preventDefault(); event.stopPropagation();
    setLineId(null); setSelectedId(block.id);
    const origin = event.clientX, initial = Number(block.duration);
    trackPointer(move => setDuration(block.id, clampDuration(initial + (move.clientX - origin) / zoom)));
  };
  const resizeByKey = (event, block) => {
    const direction = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    if (!direction) return;
    event.preventDefault();
    setDuration(block.id, clampDuration(Number(block.duration) + direction * (event.shiftKey ? 1 : 0.1)));
  };
  const startMove = (event, block) => {
    if (event.button > 0) return;
    const origin = event.clientX;
    let moved = false, current = order;
    trackPointer(move => {
      if (!data.timingEditable || (!moved && Math.abs(move.clientX - origin) < 6)) return;
      moved = true;
      const at = (move.clientX - trackRef.current.getBoundingClientRect().left) / zoom;
      const placed = layoutScenes(data.scenes, current);
      const from = current.findIndex(item => item.id === block.id);
      const over = placed.findIndex(item => at >= item.start && at < item.start + Number(item.duration));
      if (over < 0 || over === from) return;
      const middle = placed[over].start + Number(placed[over].duration) / 2;
      if (over > from ? at < middle : at > middle) return;
      current = moveItem(current, from, over); setOrder(current);
    });
    setLineId(null); setSelectedId(block.id);
  };
  const scrub = event => {
    const left = trackRef.current.getBoundingClientRect().left;
    const at = clientX => seek(Math.min(total, Math.max(0, (clientX - left) / zoom)));
    player?.pause?.(); at(event.clientX);
    trackPointer(move => at(move.clientX));
  };

  const togglePlay = () => {
    if (!player) return;
    if (playing) player.pause?.();
    else { if (timeRef.current >= total - 0.05) seek(0); player.play?.(); }
  };
  const close = () => { if (!saving && (!dirty || window.confirm('Renunți la modificările nesalvate?'))) onClose(); };
  const reset = () => { setOrder(data.scenes.map(scene => ({ id: scene.id, duration: scene.duration }))); setTexts({}); setScript(openScript(data.script)); setLineId(null); };
  const save = async () => {
    setSaving(true); setError('');
    try { onSaved(await request(`/api/scenes/${videoId}/apply`, payload)); }
    catch (err) { setError(err.message); setSaving(false); }
  };

  const selectedLine = lines.find(item => item.line.id === lineId);
  const narrationEnd = script ? Math.max(0, ...lines.map(item => item.end)) : data?.narrationDuration || 0;
  const cut = narrationEnd > total + 0.05;
  const overflowing = lines.some(item => item.overflow > 0.05);
  const index = blocks.findIndex(block => block.id === selectedId);
  const selected = byId.get(selectedId), selectedBlock = blocks[index];
  const tickStep = zoom >= 50 ? 1 : zoom >= 25 ? 2 : 5;
  const ticks = Array.from({ length: Math.floor(total / tickStep) + 1 }, (_, i) => i * tickStep);
  const width = Math.max(total, narrationEnd) * zoom + 40;

  return (
    <Modal wide title="Editor de scene și narare" onClose={close} actions={<>
      {dirty && <span className={styles.dirty}>Modificări nesalvate</span>}
      <button type="button" className={styles.button} onClick={reset} disabled={!dirty || saving}>Resetează</button>
      <button type="button" className={styles.primary} onClick={save} disabled={!dirty || invalid || saving || !!speaking}>{saving ? (scriptChanged ? 'Se generează vocea și se salvează…' : 'Se salvează…') : 'Salvează ca versiune nouă'}</button>
    </>}>
      {error && <p className={styles.error} role="alert">{error}</p>}
      {!data ? !error && <p className={styles.loading}>Se încarcă scenele…</p> : !data.scenes.length ? <p className={styles.loading}>Această compoziție nu are scene editabile.</p> : <div className={styles.editor}>
        <div className={styles.top}>
          <div className={styles.stage}>
            <div className={styles.frame} style={{ aspectRatio: `${data.width}/${data.height}` }}>
              <hyperframes-player key={draft ? 'draft' : 'saved'} ref={setPlayer} class={styles.player} {...(draft ? { srcdoc: draft } : { src: `/api/video/${videoId}/composition` })} />
            </div>
          </div>
          {selectedLine && <aside className={styles.inspector} aria-label="Proprietăți replică">
            <LineInspector script={script} item={selectedLine} position={lines.indexOf(selectedLine) + 1} count={lines.length}
              sceneNumber={blocks.findIndex(block => block.id === selectedLine.line.sceneId) + 1} busy={speaking === selectedLine.line.id}
              onChange={changes => editLine(selectedLine.line.id, changes)} onVoice={changes => setScript(current => ({ ...current, ...changes }))}
              onListen={() => listen(selectedLine.line)} onRetake={() => retake(selectedLine.line)} onDelete={() => deleteLine(selectedLine.line.id)} />
          </aside>}
          {!selectedLine && selected && selectedBlock && <aside className={styles.inspector} aria-label="Proprietăți scenă">
            <div className={styles.inspectorHeader}>
              <strong>Scena {index + 1} din {blocks.length}</strong>
              <div>
                <button type="button" className={styles.iconButton} aria-label="Mută scena mai devreme" disabled={!data.timingEditable || index === 0} onClick={() => setOrder(current => moveItem(current, index, index - 1))}><ArrowLeft size={14} /></button>
                <button type="button" className={styles.iconButton} aria-label="Mută scena mai târziu" disabled={!data.timingEditable || index === blocks.length - 1} onClick={() => setOrder(current => moveItem(current, index, index + 1))}><ArrowRight size={14} /></button>
              </div>
            </div>
            <label className={styles.field}><span>Durată (secunde)</span>
              <input type="number" min={MIN_DURATION} max={MAX_DURATION} step="0.1" disabled={!data.timingEditable} value={selectedBlock.duration} onChange={event => setDuration(selected.id, event.target.value)} />
            </label>
            <p className={styles.muted}>Începe la {seconds(selectedBlock.start)}, se termină la {seconds(selectedBlock.start + Number(selectedBlock.duration))}.</p>
            {!data.timingEditable && <p className={styles.note}>Scenele se suprapun în această compoziție: se pot edita doar textele.</p>}
            <h3>Texte</h3>
            {!selected.texts.length && <p className={styles.muted}>Scena nu conține text.</p>}
            {selected.texts.map(text => {
              const key = `${selected.id}:${text.index}`;
              const label = `${textLabel(text.tag)} ${text.index + 1}`;
              return <label className={styles.field} key={key}><span>{label}</span>
                <textarea rows={text.value.length > 60 ? 3 : 1} maxLength={2000} value={texts[key] ?? text.value} onChange={event => setTexts(current => ({ ...current, [key]: event.target.value }))} />
              </label>;
            })}
            <h3>Narațiune în această scenă</h3>
            {lines.filter(item => item.line.sceneId === selected.id).map(item => <button type="button" className={styles.lineLink} key={item.line.id} onClick={() => selectLine(item)}><Mic size={13} /><span>{item.line.text || 'Replică goală'}</span></button>)}
            {(script || !data.narrationDuration) && <button type="button" className={styles.button} onClick={() => addLine(selected.id)}><Plus size={14} /> Adaugă replică</button>}
            {selected.media.length > 0 && <>
              <h3>Materiale în scenă</h3>
              <ul className={styles.media}>{selected.media.map((item, i) => {
                const [Icon, label] = MEDIA[item.kind];
                const url = !item.src || /^(https?:|\/)/.test(item.src) ? item.src : `/api/video/${videoId}/${item.src}`;
                return <li key={i}>{item.kind === 'image' && url ? <img src={url} alt="" /> : <Icon size={16} />}<span>{label}</span><small title={item.src}>{item.src.split('/').pop()}</small></li>;
              })}</ul>
            </>}
          </aside>}
        </div>
        <div className={styles.timeline}>
          <div className={styles.transport}>
            <button type="button" className={styles.iconButton} onClick={togglePlay} aria-label={playing ? 'Pauză' : 'Redare'}>{playing ? <Pause size={15} /> : <Play size={15} />}</button>
            <span className={styles.time}>{seconds(time)} / {seconds(total)}</span>
            {draftError && <span className={styles.draftError}>{draftError}</span>}
            <span className={styles.hint}>Trage marginea dreaptă pentru durată. Trage scena pentru reordonare.</span>
            <button type="button" className={styles.iconButton} aria-label="Micșorează timeline" onClick={() => setZoom(value => Math.max(15, value / 1.35))}><ZoomOut size={15} /></button>
            <button type="button" className={styles.iconButton} aria-label="Mărește timeline" onClick={() => setZoom(value => Math.min(320, value * 1.35))}><ZoomIn size={15} /></button>
          </div>
          <div className={styles.scroll} ref={scrollRef}>
            <div className={styles.tracks} ref={trackRef} style={{ width }}>
              <div className={styles.ruler} onPointerDown={scrub}>{ticks.map(tick => <span key={tick} style={{ left: tick * zoom }}>{tick}s</span>)}</div>
              <div className={styles.videoTrack}>
                {blocks.map((block, i) => {
                  const scene = byId.get(block.id);
                  const title = texts[`${block.id}:${scene.texts.findIndex(text => text.value === scene.title)}`] ?? scene.title;
                  return <div key={block.id} className={`${styles.block} ${block.id === selectedId ? styles.selected : ''}`} style={{ left: block.start * zoom, width: Number(block.duration) * zoom }}>
                    <button type="button" className={styles.blockBody} aria-pressed={block.id === selectedId} aria-label={`Scena ${i + 1}: ${title || 'fără titlu'}`} onPointerDown={event => startMove(event, block)} onClick={() => select(block)}>
                      <b>{String(i + 1).padStart(2, '0')} · {title || 'Fără titlu'}</b>
                      <small>{seconds(Number(block.duration))}{scene.media.some(item => item.kind === 'video') ? ' · video' : ''}{scene.texts.length ? ` · ${scene.texts.length} texte` : ''}</small>
                    </button>
                    {data.timingEditable && <div className={styles.handle} role="slider" tabIndex={0} aria-label={`Durata scenei ${i + 1}`} aria-valuemin={MIN_DURATION} aria-valuemax={MAX_DURATION} aria-valuenow={Number(block.duration)} onPointerDown={event => startResize(event, block)} onKeyDown={event => resizeByKey(event, block)} />}
                  </div>;
                })}
              </div>
              {script ? <div className={styles.lineTrack} aria-label="Pista de narare">
                {lines.map((item, i) => <button type="button" key={item.line.id} aria-pressed={item.line.id === lineId} aria-label={`Replica ${i + 1}: ${item.line.text || 'goală'}`}
                  className={`${styles.line} ${item.fresh ? '' : styles.stale} ${item.overflow > 0.05 ? styles.overflow : ''}`}
                  style={{ left: item.start * zoom, width: Math.max(14, item.duration * zoom) }} title={item.line.text}
                  onPointerDown={event => startLineDrag(event, item)} onClick={() => selectLine(item)}><Mic size={11} /> {item.line.text || '…'}</button>)}
              </div> : data.narrationDuration > 0 && <div className={styles.audioTrack}><div className={cut ? styles.audioCut : styles.audio} style={{ width: data.narrationDuration * zoom }}><Volume2 size={12} /> Narațiune existentă · {seconds(data.narrationDuration)}</div></div>}
              <div className={styles.playhead} style={{ left: time * zoom }} />
            </div>
          </div>
          <div className={styles.narrationBar}>
            {!script && <>
              <span>{data.narrationDuration ? 'Narațiunea acestei versiuni nu are încă un script editabil.' : 'Versiunea nu are narațiune.'}</span>
              {data.narrationText && <button type="button" className={styles.barButton} disabled={!!speaking} onClick={() => proposeScript('existing')}><Sparkles size={13} /> {speaking === 'existing' ? 'Se pregătește…' : 'Script din textul actual'}</button>}
              <button type="button" className={styles.barButton} disabled={!!speaking} onClick={() => proposeScript('brief')}><Sparkles size={13} /> {speaking === 'brief' ? 'Se scrie…' : 'Scrie script nou cu AI'}</button>
              {!data.narrationDuration && <button type="button" className={styles.barButton} onClick={() => addLine(selectedId)}><Plus size={13} /> Scriu eu</button>}
            </>}
            {script && <>
              <span>Narațiune: {lines.length} replici, până la {seconds(narrationEnd)}.</span>
              <button type="button" className={styles.barButton} disabled={!!speaking} onClick={() => addLine(selectedId)}><Plus size={13} /> Replică</button>
              {lines.some(item => !item.fresh && item.line.text.trim()) && <button type="button" className={styles.barButton} disabled={!!speaking} onClick={generateAll}><Sparkles size={13} /> {speaking === 'all' ? 'Se generează…' : 'Generează toată vocea'}</button>}
              {overflowing && data.timingEditable && <button type="button" className={styles.barButton} onClick={fitScenes}>Potrivește scenele la narare</button>}
            </>}
          </div>
          {cut && <p className={styles.note} role="status">Narațiunea durează {seconds(narrationEnd)}, mai mult decât video-ul ({seconds(total)}). Finalul ei va fi tăiat.</p>}
          {scriptChanged && data.hasSubtitles && <p className={styles.note}>Subtitrările existente vor fi eliminate la salvare; resincronizează-le în tab-ul „Narare”.</p>}
          {emptyLine && <p className={styles.note}>Completează textul sau șterge replicile goale înainte de salvare.</p>}
        </div>
      </div>}
    </Modal>
  );
}
