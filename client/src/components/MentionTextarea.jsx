import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import styles from './MentionTextarea.module.css';

const QUERY = /(?:^|\s)@([^\s@[\]]*)$/;
const MIRRORED = ['boxSizing','paddingTop','paddingRight','paddingBottom','paddingLeft','borderTopWidth','borderRightWidth','borderBottomWidth','borderLeftWidth','fontFamily','fontSize','fontWeight','fontStyle','letterSpacing','lineHeight','textTransform','textIndent','wordSpacing','tabSize'];
const LIST_WIDTH = 300, LIST_HEIGHT = 240;

/** Screen position of a character, measured on an off-screen copy of the textarea. */
function caretPosition(textarea, index) {
  const style = getComputedStyle(textarea);
  const mirror = document.createElement('div');
  for (const property of MIRRORED) mirror.style[property] = style[property];
  const borders = (parseFloat(style.borderLeftWidth) || 0) + (parseFloat(style.borderRightWidth) || 0);
  Object.assign(mirror.style, { position: 'absolute', visibility: 'hidden', top: '0', left: '-9999px', whiteSpace: 'pre-wrap', overflowWrap: 'break-word', borderStyle: 'solid', width: `${textarea.clientWidth + borders}px` });
  mirror.textContent = textarea.value.slice(0, index);
  const marker = document.createElement('span');
  marker.textContent = textarea.value.slice(index) || '.';
  mirror.append(marker);
  document.body.append(mirror);
  const box = textarea.getBoundingClientRect();
  const line = parseFloat(style.lineHeight) || (parseFloat(style.fontSize) || 14) * 1.4;
  const top = box.top + marker.offsetTop + (parseFloat(style.borderTopWidth) || 0) - textarea.scrollTop;
  const left = box.left + marker.offsetLeft - textarea.scrollLeft;
  mirror.remove();
  // Keep the list attached to the visible part of a scrolled textarea.
  return { top: Math.min(Math.max(top, box.top), Math.max(box.top, box.bottom - line)), left, line };
}

function listStyle({ top, left, line }) {
  const below = top + line + 4;
  const fits = below + LIST_HEIGHT <= window.innerHeight || top < LIST_HEIGHT;
  return {
    left: Math.max(8, Math.min(left, window.innerWidth - LIST_WIDTH - 8)),
    ...(fits ? { top: below } : { bottom: window.innerHeight - top + 4 }),
  };
}

/** A textarea whose "@" asset picker opens next to the text being typed. */
export default function MentionTextarea({ value, onChange, assets = null, listLabel = 'Materiale proiect', ...props }) {
  const textarea = useRef(null);
  const nextCaret = useRef(null);
  const [mention, setMention] = useState(null);
  const [active, setActive] = useState(0);
  const [position, setPosition] = useState(null);
  const matches = mention && assets ? assets.filter(asset => asset.name.toLowerCase().includes(mention.query)) : [];
  const selected = Math.min(active, Math.max(0, matches.length - 1));

  const detect = element => {
    if (!assets) return;
    const caret = element.selectionStart;
    const match = element.value.slice(0, caret).match(QUERY);
    const next = match ? { query: match[1].toLowerCase(), start: caret - match[1].length - 1 } : null;
    if (next?.query !== mention?.query || next?.start !== mention?.start) setActive(0);
    setMention(next);
  };

  useLayoutEffect(() => {
    if (nextCaret.current === null) return;
    textarea.current.setSelectionRange(nextCaret.current, nextCaret.current);
    nextCaret.current = null;
  }, [value]);

  useLayoutEffect(() => {
    if (!mention) return;
    const place = () => setPosition(listStyle(caretPosition(textarea.current, mention.start)));
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => { window.removeEventListener('resize', place); window.removeEventListener('scroll', place, true); };
  }, [mention?.start, mention?.query, value]);

  useEffect(() => { document.getElementById(`mention-${matches[selected]?.id}`)?.scrollIntoView?.({ block: 'nearest' }); }, [selected, mention?.query]);

  const insert = asset => {
    const element = textarea.current;
    const caret = element.selectionStart ?? value.length;
    const token = `@[${asset.name.replace(/[[\]]/g, '')}](${asset.id}) `;
    nextCaret.current = mention.start + token.length;
    onChange(value.slice(0, mention.start) + token + value.slice(Math.max(caret, mention.start)));
    setMention(null); element.focus();
  };

  const onKeyDown = event => {
    if (!mention) return;
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setMention(null); return; }
    if (!matches.length) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      setActive((selected + (event.key === 'ArrowDown' ? 1 : matches.length - 1)) % matches.length);
    } else if (event.key === 'Enter' || event.key === 'Tab') { event.preventDefault(); insert(matches[selected]); }
  };

  return <>
    <textarea {...props} ref={textarea} value={value}
      onChange={event => { onChange(event.target.value); detect(event.target); }}
      onKeyDown={onKeyDown}
      onKeyUp={event => { if (!['ArrowDown', 'ArrowUp', 'Enter', 'Tab', 'Escape'].includes(event.key)) detect(event.target); }}
      onClick={event => detect(event.target)}
      onBlur={() => setMention(null)}
      aria-activedescendant={mention && matches[selected] ? `mention-${matches[selected].id}` : undefined}
    />
    {mention && assets && createPortal(
      // Pressing inside the list must not blur the textarea.
      <div className={styles.list} role="listbox" aria-label={listLabel} style={position || undefined} onMouseDown={event => event.preventDefault()}>
        {matches.map((asset, index) => <button type="button" role="option" id={`mention-${asset.id}`} aria-selected={index === selected} key={asset.id} onMouseEnter={() => setActive(index)} onClick={() => insert(asset)}>
          {asset.kind === 'image' && asset.url ? <img src={asset.url} alt="" /> : <span>{asset.kind}</span>}
          <b>{asset.name}</b>
        </button>)}
        {!matches.length && <p>{assets.length ? 'Nu există materiale potrivite.' : 'Adaugă materiale în tab-ul „Materiale”.'}</p>}
      </div>, document.body)}
  </>;
}
