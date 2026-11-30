/**
 * Margin notes — an IN-FLOW block node (the code-block model, not an
 * absolutely-positioned aside): in the editor it renders as a distinct margin
 * card in the document flow; only the TYPESET output places it in the page
 * margin (Typst `#place` into the outer margin, LaTeX `\marginpar`). That
 * split is deliberate: it needs no second layout column, no collision packer,
 * and it cannot fight the comment gutter.
 *
 * Content: paragraphs AND images (bare `image`/`docFigure` nodes) — a margin
 * figure renders unnumbered in the margin, never consuming the Figure counter.
 *
 * Markdown storage (the file format) is an HTML block — see renderMarkdown.
 */
import { Node } from '@tiptap/core';

const escAttr = (s) => String(s == null ? '' : s)
  .replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export const MarginNote = Node.create({
  name: 'marginNote',
  group: 'block',
  // `block+` rather than an explicit (paragraph | image | docFigure) list:
  // paragraphs AND images both satisfy it, and a narrower expression makes the
  // node unconstructable the moment a caller nests anything else.
  content: 'block+',
  defining: true,
  parseHTML() { return [{ tag: 'aside[data-margin-note]' }]; },
  renderHTML() { return ['aside', { 'data-margin-note': '', class: 'margin-note' }, 0]; },
  // ── markdown storage ───────────────────────────────────────────────────
  // An HTML BLOCK, not a custom `:::` fence. The fence needs a marked block
  // extension, and a custom block token silently falls back to empty
  // paragraphs here (verified live: footnotes' inline tokenizer registers,
  // a block fence does not). `Markdown.configure({ html: true })` is already
  // on and parseHTML/renderHTML are first-class — the same route textStyle
  // uses for colour/font. So the file carries:
  //
  //   <aside data-margin-note><p>The note.</p><img src="…" alt="…"></aside>
  //
  // which parses back through parseHTML into paragraphs + images, images
  // included. Round-trip is what matters: markdown IS the storage format, so
  // a representation that does not parse back is a node that dies on save.
  renderMarkdown(node, h) {
    // The serializer hands us PLAIN JSON (child.type is a STRING, there is no
    // textContent) plus helpers — pinned by the unit test.
    const parts = [];
    for (const child of (node && node.content) || []) {
      const t = typeof child.type === 'string' ? child.type : (child.type && child.type.name);
      if (t === 'image' || t === 'docFigure') {
        const a = child.attrs || {};
        parts.push(`<img src="${escAttr(a.src || '')}" alt="${escAttr(a.alt || a.caption || '')}">`);
      } else {
        const inner = h && h.renderChild ? String(h.renderChild(child) || '').trim() : '';
        if (inner) parts.push(`<p>${inner}</p>`);
      }
    }
    return `<aside data-margin-note>${parts.join('')}</aside>\n\n`;
  },
});

/** Insert an empty margin note after the current block, caret inside. */
export function insertMarginNote(editor) {
  const { $from } = editor.state.selection;
  const after = $from.after($from.depth > 0 ? 1 : undefined);
  editor.chain().focus()
    .insertContentAt(Math.min(after, editor.state.doc.content.size), {
      type: 'marginNote',
      content: [{ type: 'paragraph' }],
    })
    .run();
}
