import { useEffect, useState } from 'react';
import { Check, Loader, Plus, Search } from 'lucide-react';
import Modal from './Modal.jsx';
import styles from './StockBrowser.module.css';

const TYPES = [['video', 'Video'], ['image', 'Imagini'], ['audio', 'Audio']];
const ORIENTATIONS = [['', 'Orice orientare'], ['landscape', 'Orizontal'], ['portrait', 'Vertical'], ['square', 'Pătrat']];
const AUDIO_KINDS = [['all', 'Muzică și efecte'], ['music', 'Doar muzică'], ['effects', 'Doar efecte sonore']];
const length = seconds => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

export const orientationFor = (width, height) => width > height ? 'landscape' : width < height ? 'portrait' : width ? 'square' : '';

function Preview({ item }) {
  const [playing, setPlaying] = useState(false);
  if (item.type === 'audio') return <audio controls preload="none" src={item.preview} aria-label={`Ascultă ${item.title}`} />;
  if (item.type === 'image') return <div className={styles.visual}><img src={item.thumbnail} alt={item.title} loading="lazy" /></div>;
  return <div className={styles.visual} onMouseEnter={() => setPlaying(true)} onMouseLeave={() => setPlaying(false)}>
    {playing ? <video src={item.preview} poster={item.thumbnail} muted autoPlay loop playsInline />
      : <button type="button" onClick={() => setPlaying(true)} aria-label={`Previzualizează video de ${item.author}`}><img src={item.thumbnail} alt="" loading="lazy" /></button>}
    <span>{length(item.duration)}</span>
  </div>;
}

/** Search free stock media and copy a result into the project library. */
export default function StockBrowser({ projectId, assets, defaultOrientation = '', language = 'ro', onAdded, onClose }) {
  const [type, setType] = useState('video');
  const [text, setText] = useState('');
  const [orientation, setOrientation] = useState(defaultOrientation);
  const [audio, setAudio] = useState('all');
  const [search, setSearch] = useState(null);
  const [result, setResult] = useState({ items: [], hasMore: false });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [adding, setAdding] = useState([]);
  const added = new Set(assets.filter(asset => asset.stock).map(asset => `${asset.stock.type}:${asset.stock.id}`));

  // A new object is a new search; "more" keeps the object's terms and raises the page.
  const run = changes => {
    const next = { type, query: text.trim(), orientation, audio, page: 1, ...changes };
    if (next.query) setSearch(next);
  };

  useEffect(() => {
    if (!search) return;
    const controller = new AbortController();
    setLoading(true); setError('');
    if (search.page === 1) setResult({ items: [], hasMore: false });
    const params = new URLSearchParams({ type: search.type, query: search.query, page: String(search.page), locale: language });
    if (search.type === 'audio') params.set('audio', search.audio);
    else if (search.orientation) params.set('orientation', search.orientation);
    fetch(`/api/stock/search?${params}`, { signal: controller.signal }).then(async response => {
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || 'Căutarea a eșuat.');
      setResult(current => {
        const known = new Set(current.items.map(item => item.id));
        const items = search.page === 1 ? body.items : [...current.items, ...body.items.filter(item => !known.has(item.id))];
        return { items, hasMore: body.hasMore, done: true };
      });
      setLoading(false);
    }).catch(err => { if (err.name !== 'AbortError') { setError(err.message); setLoading(false); } });
    return () => controller.abort();
  }, [search, language]);

  const add = async item => {
    const key = `${item.type}:${item.id}`;
    setAdding(current => [...current, key]); setError('');
    try {
      const response = await fetch(`/api/projects/${projectId}/assets/stock`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ type: item.type, id: item.id, query: search.query }) });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || 'Materialul nu a putut fi adăugat.');
      await onAdded(body);
    } catch (err) { setError(err.message); }
    finally { setAdding(current => current.filter(value => value !== key)); }
  };

  const items = search?.type === type ? result.items : [];

  return (
    <Modal wide title="Caută materiale stock gratuite" onClose={onClose}>
      <div className={styles.toolbar}>
        <div className={styles.types} role="group" aria-label="Tip material">
          {TYPES.map(([value, label]) => <button type="button" key={value} aria-pressed={type === value} onClick={() => { setType(value); run({ type: value }); }}>{label}</button>)}
        </div>
        <form className={styles.search} onSubmit={event => { event.preventDefault(); run(); }}>
          <Search size={16} />
          <input value={text} onChange={event => setText(event.target.value)} maxLength={100} aria-label="Termen de căutare" placeholder={type === 'audio' ? 'ex. piano, whoosh, office (în engleză)' : 'ex. șantier, birou, studenți'} />
          <button type="submit" disabled={!text.trim()}>Caută</button>
        </form>
        {type === 'audio'
          ? <select aria-label="Fel audio" value={audio} onChange={event => { setAudio(event.target.value); run({ audio: event.target.value }); }}>{AUDIO_KINDS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>
          : <select aria-label="Orientare" value={orientation} onChange={event => { setOrientation(event.target.value); run({ orientation: event.target.value }); }}>{ORIENTATIONS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>}
      </div>
      <div className={styles.results}>
        {error && <p className={styles.error} role="alert">{error}</p>}
        {!search && <p className={styles.message}>Scrie un termen și apasă Caută.</p>}
        {search && !loading && !error && result.done && !items.length && <p className={styles.message}>Niciun rezultat. {type === 'audio' ? 'Încearcă un singur cuvânt, în engleză.' : 'Încearcă alt termen.'}</p>}
        <ul className={type === 'audio' ? styles.list : styles.grid}>
          {items.map(item => {
            const key = `${item.type}:${item.id}`, busy = adding.includes(key), done = added.has(key);
            return <li key={key}>
              <Preview item={item} />
              <div className={styles.info}>
                {item.type === 'audio' && <strong title={item.title}>{item.title}</strong>}
                <a href={item.pageUrl || item.authorUrl} target="_blank" rel="noreferrer">{item.author}</a>
                <small>{item.type === 'audio' ? `${item.license}${item.duration ? ` · ${length(item.duration)}` : ''}` : `${item.width}×${item.height}`}</small>
              </div>
              <button type="button" className={styles.add} disabled={busy || done} onClick={() => add(item)}>
                {done ? <><Check size={14} /> Adăugat</> : busy ? <><Loader size={14} className={styles.spin} /> Se descarcă…</> : <><Plus size={14} /> Adaugă în materiale</>}
              </button>
            </li>;
          })}
        </ul>
        {loading && <p className={styles.message} role="status"><Loader size={18} className={styles.spin} /> Se caută…</p>}
        {!loading && items.length > 0 && result.hasMore && <button type="button" className={styles.more} onClick={() => setSearch(current => ({ ...current, page: current.page + 1 }))}>Mai multe rezultate</button>}
      </div>
      <footer className={styles.footer}>
        {type === 'audio'
          ? <>Audio prin <a href="https://openverse.org" target="_blank" rel="noreferrer">Openverse</a> (CC0 și CC BY). La CC BY menționează autorul. Verifică licența pe pagina piesei înainte de publicare.</>
          : <>Video și imagini oferite de <a href="https://www.pexels.com" target="_blank" rel="noreferrer">Pexels</a>. Pentru rezultate relevante scrie cu diacritice sau în engleză.</>}
      </footer>
    </Modal>
  );
}
