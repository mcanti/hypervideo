import { useState } from 'react';
import styles from './CompareVersions.module.css';

export default function CompareVersions({ versions, embedded = false }) {
  const available = versions.filter(version => version.videoId);
  const [open,setOpen] = useState(false), [left,setLeft] = useState(''), [right,setRight] = useState('');
  if (available.length < 2) return null;
  const first = available.find(v=>v.id === left) || available[0];
  const second = available.find(v=>v.id === right) || available[1];
  const select = (value, change, label) => <label>{label}<select value={value.id} onChange={e=>change(e.target.value)}>{available.map(v=><option key={v.id} value={v.id}>v{v.number ?? versions.length - versions.indexOf(v)}. {(v.instruction || v.prompt).slice(0,55)}</option>)}</select></label>;
  return <section className={embedded ? styles.embedded : styles.panel}>{!embedded && <button className={styles.toggle} onClick={()=>setOpen(!open)} aria-expanded={open}>Compară versiuni {open ? '−' : '+'}</button>}{(open || embedded) && <div className={styles.grid}>{[[first,setLeft,'Versiunea A'],[second,setRight,'Versiunea B']].map(([version,change,label])=><div key={label}>{select(version,change,label)}<hyperframes-player aria-label={`Previzualizare ${label}`} src={`/api/video/${version.videoId}/composition`} style={{aspectRatio:`${version.settings?.width || 16}/${version.settings?.height || 9}`}} controls /><p>{version.instruction || version.prompt}</p></div>)}</div>}</section>;
}
