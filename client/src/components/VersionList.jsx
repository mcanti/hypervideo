import { Columns2, Trash2 } from 'lucide-react';
import styles from './VersionList.module.css';

const KINDS = { 'Editare scene': 'Editare scene', 'Editare narare': 'Editare narare', 'Editare narare și subtitrări': 'Narare și subtitrări' };

const SURPRISE = /^Surprinde-mă:?\s*/;
export const versionKind = version => !version.instruction ? 'Generare'
  : SURPRISE.test(version.instruction) ? 'Surprinde-mă' : KINDS[version.instruction] || 'Ajustare AI';
const summaryOf = (version, kind) => kind === 'Ajustare AI' ? version.instruction
  : (kind === 'Surprinde-mă' && version.instruction.replace(SURPRISE, '')) || version.prompt;
const dateLabel = value => value && !Number.isNaN(Date.parse(value))
  ? new Date(value).toLocaleString('ro-RO', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';

/** Versions arrive newest first. Older ones without a stored number are numbered by position. */
export const versionNumber = (version, versions) => version.number ?? versions.length - versions.indexOf(version);

export default function VersionList({ versions, currentVideoId, onOpen, onAdjust, onCompare, onDelete }) {
  return (
    <div className={styles.panel}>
      <div className={styles.header}>
        <strong>Versiuni proiect</strong>
        {versions.filter(version => version.videoId).length > 1 && <button type="button" onClick={onCompare}><Columns2 size={14} /> Compară</button>}
      </div>
      {!versions.length && <p className={styles.empty}>Prima compoziție va apărea aici.</p>}
      <ol className={styles.list}>
        {versions.map(version => {
          const current = !!version.videoId && version.videoId === currentVideoId;
          const kind = versionKind(version);
          return <li key={version.id} className={current ? styles.current : ''}>
            <button type="button" className={styles.open} disabled={!version.videoId} aria-current={current ? 'true' : undefined} onClick={() => onOpen(version)}>
              <span><b>v{versionNumber(version, versions)} · {kind}</b><small>{dateLabel(version.createdAt)}</small></span>
              <em>{summaryOf(version, kind)}</em>
            </button>
            <button type="button" className={styles.adjust} disabled={!version.videoId} onClick={() => onAdjust(version)}>Ajustează</button>
            <button type="button" className={styles.remove} onClick={() => onDelete(version)} aria-label={`Șterge v${versionNumber(version, versions)}`} title="Șterge versiunea"><Trash2 size={14} /></button>
          </li>;
        })}
      </ol>
    </div>
  );
}
