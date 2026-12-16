/**
 * THE ONE MODULE OF THE CHAT PARTS THAT MAKES NODES.
 *
 * WHY ONE. The parts run inside an app's frame and draw what other people wrote: notes, names, the names an app
 * gives its places. Apps are untrusted and so is every text. If text could ever become markup, one note could act
 * as the reader inside the app (press, read the project, write as them). So text reaches the document in exactly one
 * way, a text node, and nodes are made in exactly one place, here. Every other module of the folder asks this one.
 * A guard test reads the folder and fails when another module makes a node, and when any module (this one too)
 * names one of the calls that parse a string as markup.
 *
 * WHAT `el` REFUSES, by throwing, because a refusal that passes quietly would be found by an attacker first:
 *   - a tag outside TAGS (no `a`, `img`, `iframe`, `script`, `style`, `form`, `input`, `object`, `svg` by hand);
 *   - an attribute outside the closed list below: no `href`, `src`, `style`, no document of a frame, no `on...` of any spelling.
 * Listeners are functions given under `on`, added with addEventListener. A child that is a string becomes a text
 * node. Nothing is ever read back from data as a tag or an attribute NAME.
 *
 * The style sheets are the package's own constants (css.js, agent-css.js) and enter through `putSheet`, the only
 * maker of a `style` element; `putCss` and `putAgentCss` are its two callers and take no text from theirs.
 */
import { chatCss } from './css.js';
import { iconPaths } from './icons.js';

// The second row is for an agent's answer and its steps (blocks.js and steps.js): lists, one table, code.
const TAGS = new Set([
  'div', 'span', 'p', 'button', 'ul', 'li', 'h2', 'h3', 'time', 's', 'strong',
  'ol', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'pre', 'code',
]);
const ATTRS = new Set(['class', 'title', 'role', 'tabindex', 'type', 'dir', 'lang', 'datetime', 'contenteditable', 'spellcheck', 'enterkeyhint', 'inputmode', 'scope']);
const BOOLS = new Set(['disabled', 'hidden']);
const SVG_NS = 'http://www.w3.org/2000/svg';
const ATTR_NAME = /^(aria|data)-[a-z][a-z0-9-]*$/;

function put(node, child) {
  if (child == null || child === false) return;
  if (Array.isArray(child)) {
    for (const c of child) put(node, c);
    return;
  }
  if (typeof child === 'string' || typeof child === 'number') {
    node.appendChild(node.ownerDocument.createTextNode(String(child)));
    return;
  }
  if (typeof child === 'object' && typeof child.nodeType === 'number') {
    node.appendChild(child);
    return;
  }
  throw new Error('chat parts: a child must be a node or text');
}

function docOf(props) {
  return (props && props.doc) || globalThis.document;
}

/** Set one attribute of the closed list on a node this module made. Throws for any other. */
export function attr(node, name, value) {
  if (BOOLS.has(name)) {
    if (value) node.setAttribute(name, '');
    else node.removeAttribute(name);
    return;
  }
  if (!ATTRS.has(name) && !ATTR_NAME.test(name)) throw new Error(`chat parts: attribute ${String(name).slice(0, 40)} is not allowed`);
  if (value == null || value === false) node.removeAttribute(name);
  else node.setAttribute(name, String(value));
}

/**
 * An element. `props`: attributes of the closed list, `on: { click(e) {} }` for listeners, `doc` for another
 * document (a frame's). Children: nodes, strings (text nodes), arrays of them; null and false are skipped.
 */
export function el(tag, props, ...children) {
  if (!TAGS.has(tag)) throw new Error(`chat parts: tag ${String(tag).slice(0, 40)} is not allowed`);
  const node = docOf(props).createElement(tag);
  if (props) {
    for (const key of Object.keys(props)) {
      if (key === 'doc') continue;
      if (key === 'on') {
        const on = props.on;
        if (!on || typeof on !== 'object') throw new Error('chat parts: listeners are given as { type: function }');
        for (const type of Object.keys(on)) {
          // a string here would be code as text: the one thing this module exists to refuse
          if (typeof on[type] !== 'function') throw new Error('chat parts: a listener must be a function');
          node.addEventListener(type, on[type]);
        }
        continue;
      }
      attr(node, key, props[key]);
    }
  }
  put(node, children);
  return node;
}

/** A text node. The only way words reach the document. */
export function text(s, doc) {
  return (doc || globalThis.document).createTextNode(typeof s === 'string' ? s : s == null ? '' : String(s));
}

/** Take every child out of a node. */
export function clear(node) {
  while (node && node.firstChild) node.removeChild(node.firstChild);
  return node;
}

/** Replace a node's children. */
export function fill(node, ...children) {
  clear(node);
  put(node, children);
  return node;
}

/** Nodes side by side without a parent of their own (blocks.js answers one). Children as for `el`. */
export function frag(doc, ...children) {
  const node = (doc || globalThis.document).createDocumentFragment();
  put(node, children);
  return node;
}

/**
 * A lucide mark, or an app's own path data, as an inline SVG. Size and colour come from the style sheet (`.rc-i`,
 * currentColor). It is decoration: hidden from a screen reader, the control beside it carries the words.
 */
export function icon(name, opts) {
  const doc = (opts && opts.doc) || globalThis.document;
  const svg = doc.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('class', 'rc-i');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  for (const d of iconPaths(name, opts && opts.fallback)) {
    const path = doc.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', d);
    svg.appendChild(path);
  }
  return svg;
}

/**
 * Put the parts' style sheet into a document or a shadow root, once. The app calls it (or writes `chatCss` into a
 * sheet of its own) before it mounts a part; importing the package adds nothing by itself.
 */
export function putCss(root) {
  return putSheet(root, '1', chatCss);
}

/**
 * One sheet of the PACKAGE, once per `mark`. Called by `putCss` above and by agent-css.js `putAgentCss` with their
 * own constants and by nobody else (a guard test reads every caller): a sheet is never made from data, because a
 * rule written by somebody else could hide the "via" of a note or read what is on the screen.
 */
export function putSheet(root, mark, css) {
  const target = root || globalThis.document;
  const doc = target.ownerDocument || target;
  const into = target.head || target;
  for (const s of Array.from(into.children || [])) if (s.getAttribute && s.getAttribute('data-rc-css') === mark) return s;
  const style = doc.createElement('style');
  style.setAttribute('data-rc-css', mark);
  style.appendChild(doc.createTextNode(css));
  into.appendChild(style);
  return style;
}
