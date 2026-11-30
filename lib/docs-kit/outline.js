import { scrollDocTo } from './ui.js';
import { headingMarks } from './schema.js';

/**
 * Outline — heading TOC, rendered as a rail-panel body (rail.js owns the
 * panel chrome). Headings are read from the live doc on each render (the App
 * re-renders on editor transactions); click scrolls the heading into view.
 */
export function createOutlinePanel({ html, editor }) {
  if (!editor) return html`<div class="rp-empty">Loading…</div>`;
  const heads = [];
  editor.state.doc.descendants((node, pos) => {
    if (node.type.name === 'heading') {
      // markers are addressing, not title text; {.unlisted} opts out entirely
      const m = headingMarks(node.textContent || '');
      if (!m.unlisted) heads.push({ level: node.attrs.level, text: m.title || '(untitled)', pos });
    }
    return node.type.name !== 'heading';
  });
  const jump = (h) => {
    try {
      const dom = editor.view.nodeDOM(h.pos);
      scrollDocTo(dom, { block: 'start' });
      editor.chain().focus().setTextSelection(h.pos + 1).run();
    } catch (_) {}
  };
  if (!heads.length) {
    return html`<div class="rp-empty">Headings you add appear here. Type <b>#</b> + space at the start of a line for a heading.</div>`;
  }
  // caret-based spy: the active section is the last heading at/before the caret
  const caret = editor.state.selection.from;
  let activeIdx = -1;
  for (let i = 0; i < heads.length; i++) { if (heads[i].pos <= caret) activeIdx = i; else break; }
  return heads.map((h, i) => html`<button key=${i} class=${'outline-row' + (i === activeIdx ? ' on' : '')}
    style=${{ paddingLeft: 10 + (h.level - 1) * 13 + 'px', fontWeight: h.level === 1 ? 600 : 400 }}
    onClick=${() => jump(h)}>${h.text}</button>`);
}
