/**
 * Minimal, offset-preserving HTML scanner for generated compositions. Edits are
 * applied as string splices so scripts, styles and formatting stay untouched.
 */
const TOKEN = /<!--[\s\S]*?-->|<(script|style)\b(?:[^>"']|"[^"]*"|'[^']*')*>[\s\S]*?<\/\1\s*>|<![^>]*>|<\/([a-zA-Z][\w:-]*)\s*>|<([a-zA-Z][\w:-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/gi;
export const VOID = new Set(['area','base','br','col','embed','hr','img','input','link','meta','source','track','wbr']);
const ATTR = /([^\s"'<>\/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>]+)))?/g;

function parseAttributes(source) {
  const attrs = {};
  for (const match of source.matchAll(ATTR)) attrs[match[1].toLowerCase()] ??= match[2] ?? match[3] ?? match[4] ?? '';
  return attrs;
}

/** Returns elements (document order) and the text runs between tags. */
export function parseHtml(html) {
  const elements = [], texts = [], stack = [];
  let cursor = 0;
  const addText = end => {
    if (end > cursor && stack.length && html.slice(cursor, end).trim()) texts.push({ start: cursor, end, parent: stack.at(-1) });
  };
  for (const match of html.matchAll(TOKEN)) {
    addText(match.index);
    cursor = match.index + match[0].length;
    const [, , closing, opening, rawAttrs] = match;
    if (closing) {
      const name = closing.toLowerCase();
      const index = stack.findLastIndex(element => element.tag === name);
      if (index < 0) continue;
      const element = stack[index];
      element.closeStart = match.index; element.end = cursor;
      stack.length = index;
    } else if (opening) {
      const tag = opening.toLowerCase();
      const element = { tag, attrs: parseAttributes(rawAttrs), start: match.index, openEnd: cursor, closeStart: cursor, end: cursor, parent: stack.at(-1) || null };
      elements.push(element);
      if (!VOID.has(tag) && !rawAttrs.trimEnd().endsWith('/')) stack.push(element);
    }
  }
  return { elements, texts };
}

export const findRoot = elements => elements.find(element => 'data-composition-id' in element.attrs) || null;
export const classList = element => (element.attrs.class || '').split(/\s+/).filter(Boolean);
export const isInside = (node, ancestor) => { for (let current = node; current; current = current.parent) if (current === ancestor) return true; return false; };

/** Set (or add) an attribute on an opening tag string. */
export function setAttribute(tag, name, value) {
  const pattern = new RegExp(`(\\s)${name}(?:\\s*=\\s*(?:"[^"]*"|'[^']*'|[^\\s"'<>]+))?(?=[\\s/>])`, 'i');
  const next = `${name}="${String(value).replace(/&/g, '&amp;').replace(/"/g, '&quot;')}"`;
  if (pattern.test(tag)) return tag.replace(pattern, (_match, space) => `${space}${next}`);
  return tag.replace(/\s*\/?>$/, tail => ` ${next}${tail}`);
}

/** Remove an attribute from an opening tag string. */
export const removeAttribute = (tag, name) => tag.replace(new RegExp(`\\s+${name}(?:\\s*=\\s*(?:"[^"]*"|'[^']*'|[^\\s"'<>]+))?(?=[\\s/>])`, 'gi'), '');

/** Apply non-overlapping {start,end,text} replacements. */
export function splice(html, edits) {
  return [...edits].sort((a, b) => b.start - a.start).reduce((out, edit) => out.slice(0, edit.start) + edit.text + out.slice(edit.end), html);
}

/** Insert markup as the last child of the composition root (or before </body>). */
export function insertIntoRoot(html, snippet) {
  const root = findRoot(parseHtml(html).elements);
  if (root && root.end > root.openEnd) return `${html.slice(0, root.closeStart)}${snippet}\n${html.slice(root.closeStart)}`;
  return html.replace(/<\/body>/i, () => `${snippet}\n</body>`);
}
