import { useEffect, useRef, useState } from 'react';
import { AudioLines, Captions, Plus, Trash2 } from 'lucide-react';
import styles from './NarrationEditor.module.css';

async function api(url, options) {
  const res = await fetch(url, options); const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Operațiunea a eșuat');
  return data;
}
const json = value => ({method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(value)});

function anchorTimes(anchors,words,clips) {
  const times = new Map(); let offset = 0;
  for (const clip of clips) {
    if (clip.type === 'silence') { offset += Number(clip.duration); continue; }
    for (const word of words) if (word.id && word.start >= clip.start && word.end <= clip.end && word.end > word.start) {
      const list = times.get(word.id) || [];
      list.push({start:offset+word.start-clip.start,end:offset+word.end-clip.start}); times.set(word.id,list);
    }
    offset += clip.end - clip.start;
  }
  return anchors.map(anchor=>{
    const word = times.get(anchor.wordId)?.[anchor.occurrence];
    return {...anchor,lastTime:word ? Math.round(word[anchor.wordEdge]*1000)/1000 : anchor.lastTime,unresolved:!word};
  });
}

function Waveform({ src }) {
  const canvas = useRef(null);
  useEffect(() => {
    if (!src) return;
    const controller = new AbortController(); let context;
    (async () => {
      try {
        const response = await fetch(src, {signal:controller.signal});
        if (!response.ok) return;
        const buffer = await response.arrayBuffer();
        const AudioContext = window.AudioContext || window.webkitAudioContext;
        if (!AudioContext || controller.signal.aborted) return;
        context = new AudioContext(); const audio = await context.decodeAudioData(buffer);
        const el = canvas.current; if (!el || controller.signal.aborted) return;
        const ctx = el.getContext('2d'), samples = audio.getChannelData(0), width = el.width, height = el.height;
        ctx.clearRect(0, 0, width, height); ctx.fillStyle = '#8170ed';
        for (let x=0; x<width; x+=2) {
          const from = Math.floor(x * samples.length / width), to = Math.max(from + 1, Math.floor((x+2)*samples.length/width));
          let max = 0; for (let i=from;i<to;i++) max = Math.max(max, Math.abs(samples[i]));
          const amplitude = Math.max(1, max * height * .45); ctx.fillRect(x,height/2-amplitude,1,amplitude*2);
        }
      } catch (err) { if (err.name !== 'AbortError') console.warn('Waveform unavailable'); }
    })();
    return () => { controller.abort(); context?.close(); };
  }, [src]);
  return <canvas ref={canvas} width={700} height={80} className={styles.waveform} aria-label="Forma de undă a narării originale"/>;
}

export default function NarrationEditor({projectId, version, assets = [], onApplied}) {
  const [data,setData] = useState(null), [error,setError] = useState(''), [busy,setBusy] = useState(false);
  const [undoStack,setUndoStack] = useState([]), [redoStack,setRedoStack] = useState([]);
  const [tab,setTab] = useState('audio');
  const [timingDirty,setTimingDirty] = useState(false);
  const [confirmMissing,setConfirmMissing] = useState(false), [confirmAnimation,setConfirmAnimation] = useState(false);
  const [sourceAssetId,setSourceAssetId] = useState('');
  const base = `/api/narration/${projectId}/${version.id}`;
  useEffect(() => { let active=true; setData(null); setError(''); setTimingDirty(false); setUndoStack([]); setRedoStack([]); api(`${base}${sourceAssetId ? `?sourceAssetId=${encodeURIComponent(sourceAssetId)}` : ''}`).then(value=>{if(active){setData(value);setTab(value.audioUrl ? 'audio' : 'subtitles');}}).catch(err=>{if(active)setError(err.message);}); return ()=>{active=false;}; }, [base, sourceAssetId]);
  function change(next) {
    const old = anchorTimes(data.anchors || [],data.words,data.clips);
    const incoming = (next.anchors || []).map(anchor => { const previous = old.find(a=>a.sceneId===anchor.sceneId && a.sceneEdge===anchor.sceneEdge && a.wordId===anchor.wordId && a.occurrence===anchor.occurrence); return previous ? {...anchor,lastTime:previous.lastTime} : anchor; });
    next = {...next,anchors:anchorTimes(incoming,next.words,next.clips)};
    setConfirmMissing(false); setConfirmAnimation(false); setUndoStack(prev=>[...prev.slice(-49),data]); setRedoStack([]); setData(next);
  }
  function update(key,value) { if (key === 'clips' && data.cues.length) setTimingDirty(true); change({...data,[key]:value}); }
  function updateItem(key,index,field,value) { if (key === 'clips' && data.cues.length) setTimingDirty(true); change({...data,[key]:data[key].map((item,i)=>i===index ? {...item,[field]:value} : item)}); }
  function undo() { if (!undoStack.length) return; const next=undoStack.at(-1); if (JSON.stringify(data.clips)!==JSON.stringify(next.clips) && next.cues.length) setTimingDirty(true); setConfirmMissing(false); setConfirmAnimation(false); setRedoStack(prev=>[...prev,data]); setData(next); setUndoStack(prev=>prev.slice(0,-1)); }
  function redo() { if (!redoStack.length) return; const next=redoStack.at(-1); if (JSON.stringify(data.clips)!==JSON.stringify(next.clips) && next.cues.length) setTimingDirty(true); setConfirmMissing(false); setConfirmAnimation(false); setUndoStack(prev=>[...prev,data]); setData(next); setRedoStack(prev=>prev.slice(0,-1)); }
  function splitCue(index) {
    const cue = data.cues[index], parts = cue.text.trim().split(/\s+/), midpoint = Math.ceil(parts.length / 2);
    if (parts.length < 2 || cue.end <= cue.start) return;
    const time = Math.round(((cue.start + cue.end) / 2) * 1000) / 1000;
    update('cues', [...data.cues.slice(0,index), {...cue,end:time,text:parts.slice(0,midpoint).join(' ')}, {...cue,start:time,text:parts.slice(midpoint).join(' ')}, ...data.cues.slice(index+1)]);
  }
  function mergeCue(index) {
    const first = data.cues[index], second = data.cues[index+1]; if (!second) return;
    update('cues', [...data.cues.slice(0,index), {start:first.start,end:Math.max(first.end,second.end),text:`${first.text} ${second.text}`.trim()}, ...data.cues.slice(index+2)]);
  }
  async function align() {
    try {setBusy(true);setError('');const result=await api(`${base}/align`,json({transcript:data.transcript,language:'ro',clips:data.clips,...(sourceAssetId ? {sourceAssetId} : {})}));change({...data,words:result.words,cues:result.cues});setTimingDirty(false);setTab('subtitles');}
    catch(err){setError(err.message);}finally{setBusy(false);}
  }
  async function apply() {
    try {setBusy(true);setError('');const result=await api(`${base}/apply`,json({transcript:data.transcript,clips:data.clips,words:data.words,cues:data.cues,style:data.style,anchors:data.anchors || [],acknowledgeMissingAnchors:confirmMissing,acknowledgeAnimationLimits:confirmAnimation,...(sourceAssetId ? {sourceAssetId} : {})}));onApplied(result);}
    catch(err){setError(err.message);}finally{setBusy(false);}
  }
  async function recalculate() {
    try { setBusy(true); setError(''); const result = await api(`${base}/recalculate`,json({clips:data.clips,words:data.words,...(sourceAssetId ? {sourceAssetId} : {})})); change({...data,cues:result.cues}); setTimingDirty(false); setTab('subtitles'); }
    catch(err) { setError(err.message); } finally { setBusy(false); }
  }
  const sourcePicker = assets.some(asset=>asset.kind === 'audio') && <label className={styles.sourcePicker}>Sursă audio <select value={sourceAssetId} onChange={e=>setSourceAssetId(e.target.value)}><option value="">Nararea versiunii</option>{assets.filter(asset=>asset.kind === 'audio').map(asset=><option key={asset.id} value={asset.id}>{asset.name}</option>)}</select></label>;
  if (!data) return <section className={styles.panel}><strong>Narare și subtitrări</strong>{sourcePicker}<p>{error || 'Se încarcă…'}</p></section>;
  const anchors = anchorTimes(data.anchors || [],data.words,data.clips);
  const missingAnchors = anchors.some(anchor=>anchor.unresolved);
  const movingAnchors = anchors.some(anchor=>{ const scene=(data.scenes || []).find(item=>item.id === anchor.sceneId); return scene && Math.abs(anchor.lastTime-scene[anchor.sceneEdge]) > 0.001; });
  function setAnchor(scene,sceneEdge,wordId) {
    const remaining = (data.anchors || []).filter(a=>a.sceneId!==scene.id || a.sceneEdge!==sceneEdge);
    update('anchors',wordId ? [...remaining,{sceneId:scene.id,sceneEdge,wordId,wordEdge:'start',occurrence:0,lastTime:scene[sceneEdge]}] : remaining);
  }
  function editAnchor(sceneId,sceneEdge,field,value) { update('anchors',(data.anchors || []).map(anchor=>anchor.sceneId===sceneId && anchor.sceneEdge===sceneEdge ? {...anchor,[field]:value} : anchor)); }
  return <section className={styles.panel}>
    <div className={styles.heading}><div><span>POST-PRODUCȚIE</span><h3>Subtitrări și montaj audio</h3></div><button type="button" onClick={apply} disabled={busy || timingDirty || (missingAnchors && !confirmMissing) || (movingAnchors && !confirmAnimation)}>Creează versiune</button></div>
    <p className={styles.note}>Modificările creează o versiune nouă. Versiunea curentă și materialele ei rămân intacte.</p>
    {sourcePicker}
    <div className={styles.tabs}><button className={tab==='audio'?styles.selected:''} onClick={()=>setTab('audio')}><AudioLines size={15}/> Narare</button><button className={tab==='subtitles'?styles.selected:''} onClick={()=>setTab('subtitles')}><Captions size={15}/> Subtitrări</button></div>
    <div className={styles.history}><button type="button" disabled={!undoStack.length} onClick={undo}>Anulează</button><button type="button" disabled={!redoStack.length} onClick={redo}>Refă</button></div>
    {error && <p role="alert" className={styles.error}>{error}</p>}
    {missingAnchors && <div className={styles.warning}>Unele ancore nu mai au cuvântul în secvența audio. Se păstrează ultimul timp cunoscut. <label><input type="checkbox" checked={confirmMissing} onChange={e=>setConfirmMissing(e.target.checked)}/> Am verificat timpii ancorați lipsă</label></div>}
    {movingAnchors && <div className={styles.warning}>Tween-urile GSAP cu ținte exclusiv în scenă sunt mutate odată cu începutul ei. Animațiile imbricate, cu ținte mixte sau fără ținte identificabile rămân neschimbate și necesită verificare manuală. <label><input type="checkbox" checked={confirmAnimation} onChange={e=>setConfirmAnimation(e.target.checked)}/> Voi verifica animațiile în previzualizare</label></div>}
    {timingDirty && <div className={styles.warning}>Audio-ul s-a schimbat. Recalculează subtitrările din cuvinte sau corectează manual timpii. Recalcularea regrupează textul. {data.words.length > 0 && <button type="button" disabled={busy} onClick={recalculate}>Recalculează</button>} <button type="button" onClick={()=>{setTab('subtitles'); setTimingDirty(false);}}>Am verificat timpii</button></div>}
    {tab==='audio' && !data.audioUrl ? <div className={styles.editor}><p>Nu există narare separată pentru această versiune. Poți adăuga subtitrări manual, fără a modifica sunetul videoclipului.</p></div> : tab==='audio' ? <div className={styles.editor}>
      {data.audioUrl ? <><Waveform src={data.audioUrl}/><audio controls src={data.audioUrl} className={styles.audio}/><small>Redarea de mai sus este sursa originală. Modificările se aplică la crearea versiunii.</small></> : <p>Nu există narare audio pentru această versiune.</p>}
      <label>Transcriere pentru sincronizare (nu schimbă vocea)<textarea value={data.transcript || ''} onChange={e=>update('transcript',e.target.value)} rows={3}/></label>
      <button className={styles.secondary} onClick={align} disabled={busy || !data.audioUrl || !data.transcript?.trim()}>Sincronizează cuvintele cu audio</button>
      <div className={styles.rowHeader}><strong>Secvențe audio</strong><button className={styles.secondary} onClick={()=>update('clips',[...data.clips,{type:'silence',duration:1}])}><Plus size={14}/> Pauză</button></div>
      <small>Orele segmentelor se referă la sursa originală. Adaugă segmente pentru a păstra părți diferite ale înregistrării.</small>
      {data.clips.map((clip,i)=><div className={styles.clip} key={i}>{clip.type==='silence' ? <><strong>Pauză</strong><label>Durată <input type="number" min="0.01" step="0.1" value={clip.duration} onChange={e=>updateItem('clips',i,'duration',Number(e.target.value))}/> s</label></> : <><strong>Audio</strong><label>De la <input type="number" min="0" step="0.1" value={clip.start} onChange={e=>updateItem('clips',i,'start',Number(e.target.value))}/></label><label>Până la <input type="number" min="0" step="0.1" value={clip.end} onChange={e=>updateItem('clips',i,'end',Number(e.target.value))}/></label><label>Volum <input type="number" min="0" max="2" step="0.1" value={clip.volume ?? 1} onChange={e=>updateItem('clips',i,'volume',Number(e.target.value))}/></label></>}<button type="button" aria-label={`Inserează pauză după secvența ${i+1}`} onClick={()=>update('clips',[...data.clips.slice(0,i+1),{type:'silence',duration:1},...data.clips.slice(i+1)])}>+ pauză</button><button aria-label="Elimină secvența" onClick={()=>update('clips',data.clips.filter((_,n)=>n!==i))}><Trash2 size={14}/></button></div>)}
      <button className={styles.secondary} disabled={!data.audioUrl} onClick={()=>update('clips',[...data.clips,{type:'source',start:0,end:data.sourceDuration,volume:1}])}><Plus size={14}/> Segment din sursă</button>
      {data.words.length > 0 && <details><summary>Cuvinte sincronizate ({data.words.length})</summary><div className={styles.words}>{data.words.map((word,i)=><div className={styles.word} key={i}><input aria-label={`Cuvânt ${i+1}`} value={word.text} onChange={e=>updateItem('words',i,'text',e.target.value)}/><input aria-label={`Început cuvânt ${i+1}`} type="number" step="0.01" value={word.start} onChange={e=>updateItem('words',i,'start',Number(e.target.value))}/><input aria-label={`Sfârșit cuvânt ${i+1}`} type="number" step="0.01" value={word.end} onChange={e=>updateItem('words',i,'end',Number(e.target.value))}/>{Number.isFinite(word.confidence) && <small className={word.confidence < .65 ? styles.warning : ''}>Încredere: {Math.round(word.confidence * 100)}%{word.confidence < .65 ? ' · verifică' : ''}</small>}</div>)}</div></details>}
      {(data.scenes || []).length > 0 && <details><summary>Ancorează scenele la narare</summary><small>Leagă începutul sau sfârșitul unei scene de începutul sau sfârșitul unui cuvânt. Sincronizează mai întâi cuvintele.</small>{data.scenes.map(scene=><div key={scene.id} className={styles.cue}><strong>{scene.id}</strong>{['start','end'].map(edge=>{const anchor=anchors.find(a=>a.sceneId===scene.id && a.sceneEdge===edge);return <div key={edge}><label>{edge==='start'?'Început scenă':'Sfârșit scenă'}<select value={anchor?.wordId || ''} onChange={e=>setAnchor(scene,edge,e.target.value)}><option value="">Timp fix ({scene[edge]}s)</option>{data.words.map((word,i)=><option key={word.id || i} value={word.id}>{i+1}. {word.text} ({word.start}s)</option>)}{anchor?.unresolved && !data.words.some(word=>word.id===anchor.wordId) && <option value={anchor.wordId}>Cuvânt indisponibil</option>}</select></label>{anchor && <><label>Margine cuvânt<select value={anchor.wordEdge} onChange={e=>editAnchor(scene.id,edge,'wordEdge',e.target.value)}><option value="start">Început</option><option value="end">Sfârșit</option></select></label><label>Apariție în audio<input type="number" min="1" max="500" value={anchor.occurrence+1} onChange={e=>editAnchor(scene.id,edge,'occurrence',Math.max(0,Number(e.target.value)-1))}/></label><small>{anchor.unresolved ? 'Lipsă; ultimul timp: ' : 'Timp calculat: '}{anchor.lastTime}s</small></>}</div>})}</div>)}</details>}
    </div> : <div className={styles.editor}>
      <div className={styles.styleGrid}><label>Culoare <input type="color" value={data.style.color || '#ffffff'} onChange={e=>update('style',{...data.style,color:e.target.value})}/></label><label>Dimensiune <input type="number" min="12" max="120" value={data.style.fontSize || 36} onChange={e=>update('style',{...data.style,fontSize:Number(e.target.value)})}/></label><label>Margine jos (%) <input type="number" min="0" max="80" value={data.style.bottom ?? 8} onChange={e=>update('style',{...data.style,bottom:Number(e.target.value)})}/></label><label>Font <select value={data.style.fontFamily || 'Arial'} onChange={e=>update('style',{...data.style,fontFamily:e.target.value})}>{['Arial','Georgia','Verdana','Tahoma','Trebuchet MS'].map(font=><option key={font}>{font}</option>)}</select></label><label>Fundal <input type="color" value={data.style.backgroundColor || '#000000'} onChange={e=>update('style',{...data.style,backgroundColor:e.target.value})}/></label><label>Opacitate <input type="number" min="0" max="1" step="0.1" value={data.style.backgroundOpacity ?? 0.6} onChange={e=>update('style',{...data.style,backgroundOpacity:Number(e.target.value)})}/></label></div>
      <div className={styles.styleGrid}><label>Culoare umbră <input type="color" value={data.style.outlineColor || '#000000'} onChange={e=>update('style',{...data.style,outlineColor:e.target.value})}/></label><label>Rânduri maxime <select value={data.style.maxLines ?? 2} onChange={e=>update('style',{...data.style,maxLines:Number(e.target.value)})}>{[1,2,3].map(n=><option key={n} value={n}>{n}</option>)}</select></label><label>Animație <select value={data.style.animation || 'none'} onChange={e=>update('style',{...data.style,animation:e.target.value})}><option value="none">Instant</option><option value="fade">Estompare</option></select></label><label>Culoare cuvânt <input type="color" value={data.style.highlightColor || '#ffd966'} onChange={e=>update('style',{...data.style,highlightColor:e.target.value})}/></label></div>
      <label><span><input type="checkbox" disabled={!data.audioUrl} checked={data.style.highlightWords === true && !!data.audioUrl} onChange={e=>update('style',{...data.style,highlightWords:e.target.checked})}/> Evidențiază cuvântul rostit</span><small>Funcționează pentru segmentele al căror text corespunde cuvintelor aliniate.</small></label>
      {Number(data.style.bottom ?? 8) < 10 && <small className={styles.warning}>Subtitrarea este aproape de marginea imaginii și poate fi acoperită sau decupată pe unele platforme. Verifică ghidul de zonă sigură în previzualizare.</small>}
      <div className={styles.rowHeader}><strong>Segmente</strong><button className={styles.secondary} onClick={()=>update('cues',[...data.cues,{start:0,end:1,text:''}])}><Plus size={14}/> Adaugă</button></div>
      {!data.cues.length && <p>Sincronizează nararea sau adaugă manual segmente.</p>}
      {data.cues.map((cue,i)=><div className={styles.cue} key={i}><div><label>De la <input type="number" min="0" step="0.01" value={cue.start} onChange={e=>updateItem('cues',i,'start',Number(e.target.value))}/></label><label>Până la <input type="number" min="0" step="0.01" value={cue.end} onChange={e=>updateItem('cues',i,'end',Number(e.target.value))}/></label><button aria-label="Elimină subtitrarea" onClick={()=>update('cues',data.cues.filter((_,n)=>n!==i))}><Trash2 size={14}/></button></div><textarea aria-label={`Text subtitrare ${i+1}`} value={cue.text} onChange={e=>updateItem('cues',i,'text',e.target.value)} rows={2}/><div className={styles.cueActions}><button type="button" onClick={()=>splitCue(i)}>Împarte</button><button type="button" disabled={i===data.cues.length-1} onClick={()=>mergeCue(i)}>Unește cu următoarea</button></div>{(cue.end<=cue.start || cue.end-cue.start<0.5 || cue.text.length>84 || (i>0 && cue.start<data.cues[i-1].end)) && <small className={styles.warning}>Verifică durata, lungimea textului sau suprapunerea.</small>}</div>)}
      <div className={styles.exports}><a href={`${base}/subtitles.srt`}>Descarcă SRT salvat</a><a href={`${base}/subtitles.vtt`}>Descarcă VTT salvat</a></div>
    </div>}
  </section>;
}
