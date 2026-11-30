/**
 * Footnotes — markdown `[^id]` refs + `[^id]: text` definitions.
 *
 * Definitions are REAL nodes at the end of the document (they live in the
 * shared Y.XmlFragment, so collaboration and comments inside footnotes work
 * for free). Refs render their computed number (numbering walk); clicking a
 * ref jumps to its definition and the marker jumps back (Quarto's
 * bottom-of-document model — no second EditorView, no popover editor).
 *
 * MVP scope (documented): definitions are single-paragraph; inline MARKS in
 * definitions serialize out to markdown but parse back as plain text.
 */
import { Node } from '@tiptap/core';
import { scrollDocTo } from './ui.js';

const scrollToEl = (el) => scrollDocTo(el);

export const FootnoteRef = Node.create({
  name: 'footnoteRef',
  group: 'inline',
  inline: true,
  atom: true,
  addAttributes() { return { id: { default: '' } }; },
  parseHTML() { return [{ tag: 'sup[data-fnref]' }]; },
  renderHTML({ node }) { return ['sup', { 'data-fnref': node.attrs.id }, `[${node.attrs.id}]`]; },
  addNodeView() {
    return ({ node, editor }) => {
      const dom = document.createElement('sup');
      dom.className = 'fn-ref';
      const render = (n) => {
        const numbering = editor.storage.docNumbering || {};
        const no = numbering['fn:' + n.attrs.id];
        dom.textContent = no ? String(no) : '?';
        dom.dataset.fnref = n.attrs.id;
        dom.classList.toggle('unresolved', !no);
      };
      render(node);
      dom.title = 'Footnote: click to jump to the text';
      dom.addEventListener('click', () => {
        scrollToEl(editor.view.dom.querySelector(`[data-fndef="${node.attrs.id}"]`));
      });
      return { dom, update: (n) => { if (n.type.name !== 'footnoteRef') return false; render(n); return true; } };
    };
  },
  markdownTokenizer: {
    name: 'footnoteRef',
    level: 'inline',
    start(src) { const m = src.match(/\[\^/); return m ? m.index : -1; },
    tokenize(src) {
      // the DEF form `[^id]: …` is block-level and never reaches inline scan
      const m = /^\[\^([A-Za-z0-9_-]+)\](?!:)/.exec(src);
      if (!m) return undefined;
      return { type: 'footnoteRef', raw: m[0], id: m[1] };
    },
  },
  parseMarkdown(token) { return { type: 'footnoteRef', attrs: { id: token.id } }; },
  renderMarkdown(node) { return `[^${node.attrs.id}]`; },
});

export const FootnoteDef = Node.create({
  name: 'footnoteDef',
  group: 'block',
  content: 'inline*',
  defining: true,
  addAttributes() { return { id: { default: '' } }; },
  parseHTML() { return [{ tag: 'div[data-fndef]' }]; },
  renderHTML({ node }) { return ['div', { 'data-fndef': node.attrs.id, class: 'fn-def' }, 0]; },
  addNodeView() {
    return ({ node, editor }) => {
      const dom = document.createElement('div');
      dom.className = 'fn-def';
      const marker = document.createElement('span');
      marker.className = 'fn-def-marker';
      marker.contentEditable = 'false';
      const contentDOM = document.createElement('span');
      contentDOM.className = 'fn-def-text';
      dom.append(marker, contentDOM);
      const render = (n) => {
        const numbering = editor.storage.docNumbering || {};
        const no = numbering['fn:' + n.attrs.id];
        marker.textContent = (no ? no : '?') + '. ';
        marker.dataset.fnId = n.attrs.id;
        dom.dataset.fndef = n.attrs.id;
      };
      render(node);
      marker.title = 'Click to jump back to the reference';
      marker.addEventListener('click', () => {
        scrollToEl(editor.view.dom.querySelector(`sup[data-fnref="${node.attrs.id}"]`));
      });
      return { dom, contentDOM, update: (n) => { if (n.type.name !== 'footnoteDef') return false; render(n); return true; } };
    };
  },
  markdownTokenizer: {
    name: 'footnoteDef',
    level: 'block',
    start(src) { const m = src.match(/^\[\^/m); return m ? m.index : -1; },
    tokenize(src) {
      const m = /^\[\^([A-Za-z0-9_-]+)\]:[ \t]+(.*)(?:\n+|$)/.exec(src);
      if (!m) return undefined;
      return { type: 'footnoteDef', raw: m[0], id: m[1], text: m[2] };
    },
  },
  parseMarkdown(token) {
    return {
      type: 'footnoteDef',
      attrs: { id: token.id },
      content: token.text ? [{ type: 'text', text: token.text }] : [],
    };
  },
  renderMarkdown(node, h) {
    const inner = h && h.renderChildren ? h.renderChildren(node) : (node.textContent || '');
    return `[^${node.attrs.id}]: ${inner}\n\n`;
  },
});

/* ----------------------------------------------------------- insertion --- */

/** Insert a ref at the caret + an empty definition at the document end, and
 * move the caret into the definition. */
export function insertFootnote(editor) {
  const ids = new Set();
  editor.state.doc.descendants((n) => {
    if (n.type.name === 'footnoteRef' || n.type.name === 'footnoteDef') ids.add(n.attrs.id);
    return true;
  });
  let i = 1;
  while (ids.has('fn' + i)) i++;
  const id = 'fn' + i;
  editor.chain().focus().insertContent({ type: 'footnoteRef', attrs: { id } }).run();
  editor.chain().insertContentAt(editor.state.doc.content.size, { type: 'footnoteDef', attrs: { id } }).run();
  // caret into the new definition
  let defPos = null;
  editor.state.doc.descendants((n, pos) => {
    if (n.type.name === 'footnoteDef' && n.attrs.id === id) { defPos = pos; return false; }
    return true;
  });
  if (defPos != null) {
    editor.chain().focus().setTextSelection(defPos + 1).run();
    try { scrollToEl(editor.view.dom.querySelector(`[data-fndef="${id}"]`)); } catch (_) {}
  }
}

/* -------------------------------------------------------------- export ---- */

/** id → definition content (PM inline nodes) for the export pre-passes. */
export function footnoteDefs(pmJson) {
  const defs = new Map();
  const visit = (n) => {
    if (n.type === 'footnoteDef' && n.attrs && n.attrs.id) defs.set(n.attrs.id, n.content || []);
    (n.content || []).forEach(visit);
  };
  ((pmJson && pmJson.content) || []).forEach(visit);
  return defs;
}
