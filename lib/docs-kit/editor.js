/**
 * Editor core — Tiptap v3 wired to the collab Y.Doc.
 *
 * All identity-critical packages (tiptap / prosemirror-* / yjs / y-tiptap)
 * arrive through the page's IMPORT MAP as bare specifiers — that map is the
 * single-instance mechanism (esm.sh `?deps` pinning does not converge
 * multi-package stacks; the spike proved the map does).
 *
 * Exports:
 *   buildExtensions(opts)      — the schema (GFM + rich extras), ±collab
 *   createEditor(opts)         — live collaborative editor bound to the fragment
 *   mdToJson / jsonToMd        — markdown ⇄ PM-JSON via a hidden scratch editor
 *   applyMarkdownToFragment    — cold-seed / restore: md → Y.XmlFragment
 *   fragmentIsEmpty            — isEmpty() for the document layer
 *   splitFrontmatter / joinFrontmatter — YAML header stash (agent files keep
 *                                their metadata; styles/references ride here)
 */
import { Editor, Extension } from '@tiptap/core';
import { Plugin, PluginKey, TextSelection, NodeSelection, Selection } from 'prosemirror-state';
import { Decoration, DecorationSet } from 'prosemirror-view';
import StarterKit from '@tiptap/starter-kit';
import { Markdown } from '@tiptap/markdown';
import { Collaboration } from '@tiptap/extension-collaboration';
import { CollaborationCaret } from '@tiptap/extension-collaboration-caret';
import { Table, TableRow, TableHeader, TableCell, renderTableToMarkdown } from '@tiptap/extension-table';
import { tableNeedsHtml, tableToHtml } from './table-md.js';
import { ParagraphMd } from './paragraph-md.js';
import { TaskList, TaskItem } from '@tiptap/extension-list';
import Image from '@tiptap/extension-image';
import { CodeBlockLowlight } from '@tiptap/extension-code-block-lowlight';
import { Placeholder, CharacterCount } from '@tiptap/extensions';
import { TextStyle, Color, FontFamily, FontSize } from '@tiptap/extension-text-style';
import { Highlight } from '@tiptap/extension-highlight';
import { TextAlign } from '@tiptap/extension-text-align';
import { createLowlight, common } from 'lowlight';
import { Figure, PageBreak, ParaNumber, DomainNumber, CrossRef, Citation, TableCaption, CodeCaption, openListingCaption, SecLabelChips, NumberingWatcher, ObjectDblClick, EqNumber, HeadingNumber, CalloutDecorations } from './academic.js';
import { FootnoteRef, FootnoteDef } from './footnotes.js';
import { MarginNote } from './margin-note.js';
import { InlineMath, BlockMathLabeled, mathClickHandler } from './math.js';
import { cleanPastedHtml, looksLikeMarkdown } from './paste.js';
import { SuggIns, SuggDel, criticToHtml } from './suggest.js';
import { prosemirrorJSONToYXmlFragment, yXmlFragmentToProsemirrorJSON } from '@tiptap/y-tiptap';

const lowlight = createLowlight(common);

/**
 * Code blocks with a LANGUAGE PICKER (GitLab-style inline node tools): the
 * fence language (```python) drives highlighting; "auto" lets lowlight
 * detect across the registered grammars. The select lives in the block's
 * top-right corner, visible on hover/focus.
 */
const CodeBlockLanged = CodeBlockLowlight.extend({
  addNodeView() {
    const LANGS = lowlight.listLanguages().sort();
    return ({ node, editor, getPos }) => {
      const dom = document.createElement('pre');
      const code = document.createElement('code');
      const pick = document.createElement('select');
      pick.className = 'cb-lang';
      pick.contentEditable = 'false';
      pick.innerHTML = '<option value="">auto</option>' + LANGS.map((l) => `<option value="${l}">${l}</option>`).join('');
      pick.addEventListener('mousedown', (e) => e.stopPropagation());
      pick.addEventListener('change', () => {
        if (typeof getPos !== 'function') return;
        const lang = pick.value || null;
        editor.chain().command(({ tr }) => {
          const n = tr.doc.nodeAt(getPos());
          if (!n) return false;
          tr.setNodeMarkup(getPos(), undefined, { ...n.attrs, language: lang });
          return true;
        }).run();
      });
      // Add / edit a numbered listing caption (parallels figure & table captions).
      const cap = document.createElement('button');
      cap.className = 'cb-cap';
      cap.type = 'button';
      cap.contentEditable = 'false';
      cap.title = 'Add or edit a listing caption (Listing N) — referenceable with @lst:';
      cap.addEventListener('mousedown', (e) => e.preventDefault());
      cap.addEventListener('click', (e) => {
        e.preventDefault();
        if (typeof getPos === 'function' && editor.isEditable) openListingCaption({ editor, getPos, anchor: cap });
      });
      const tools = document.createElement('div');
      tools.className = 'cb-tools';
      tools.contentEditable = 'false';
      tools.append(cap, pick);
      dom.append(tools, code);
      const render = (n) => {
        const lang = n.attrs.language || '';
        code.className = lang ? 'language-' + lang : '';
        // Select the matching option; an unknown/alias language (e.g. a fence
        // ```js when lowlight registers it as "javascript") has no option, which
        // would leave the <select> blank — fall back to the "auto" option (value
        // '') so it reads "auto" rather than empty.
        pick.value = lang;
        if (pick.value !== lang) pick.value = '';
        // reflect whether this listing already has a caption
        let has = false;
        try {
          const p = typeof getPos === 'function' ? getPos() : null;
          const after = p != null ? editor.state.doc.nodeAt(p + n.nodeSize) : null;
          has = !!(after && after.type.name === 'codeCaption');
        } catch (_) {}
        cap.textContent = has ? 'caption' : '+ caption';
        cap.classList.toggle('has', has);
      };
      render(node);
      return {
        dom,
        contentDOM: code,
        update: (n) => { if (n.type.name !== this.name) return false; render(n); return true; },
        // clicks on the tools must not re-enter ProseMirror
        ignoreMutation: (m) => m.target === tools || tools.contains(m.target),
      };
    };
  },
});

export const FRAGMENT = 'prosemirror';

/* ------------------------------------------------------------- marks ----- */

/**
 * textStyle has no built-in markdown serialization (color/font/size silently
 * dropped) — render it as an inline HTML span; `Markdown.configure({html:true})`
 * parses spans back into the mark (verified in the spike).
 */
const TextStyleMd = TextStyle.extend({
  renderMarkdown(mark, h) {
    const a = (mark && mark.attrs) || {};
    const st = [];
    if (a.color) st.push(`color:${a.color}`);
    if (a.backgroundColor) st.push(`background-color:${a.backgroundColor}`);
    if (a.fontFamily) st.push(`font-family:${a.fontFamily}`);
    if (a.fontSize) st.push(`font-size:${a.fontSize}`);
    if (a.lineHeight) st.push(`line-height:${a.lineHeight}`);
    const inner = h.renderChildren(mark);
    return st.length ? `<span style="${st.join(';')}">${inner}</span>` : inner;
  },
});

/**
 * Highlight had NO markdown serialization: a key term marked in the editor
 * rendered on screen and vanished on save. It travels as inline `<mark>` —
 * the same proven route textStyle uses for colour, since
 * `Markdown.configure({ html: true })` parses inline HTML back into marks.
 */
const HighlightMd = Highlight.extend({
  parseHTML() { return [{ tag: 'mark' }]; },
  renderMarkdown(mark, h) {
    const inner = h.renderChildren(mark);
    const color = mark && mark.attrs && mark.attrs.color;
    return color ? `<mark style="background-color:${color}">${inner}</mark>` : `<mark>${inner}</mark>`;
  },
}).configure({ multicolor: true });

/**
 * A GFM pipe table is one line per row: it cannot express a merged cell, and
 * it cannot hold a list or a second paragraph inside one. Such a table is
 * stored as an HTML block instead (see table-md.js) — `Markdown` is
 * configured with `html: true`, so the schema's own `td[colspan]` parse rules
 * read it straight back. Plain tables keep the pipe syntax they had, so no
 * existing document changes shape.
 *
 * Without this a merged table lost its merges AND every following cell
 * shifted left, putting the numbers under the wrong headings.
 */
const TableMd = Table.extend({
  renderMarkdown(node, h) {
    return tableNeedsHtml(node) ? tableToHtml(node) : renderTableToMarkdown(node, h);
  },
});

/* ---------------------------------------------------- markdown paste ----- */

/**
 * Pastes whose PLAIN TEXT looks like markdown source parse as markdown (rich),
 * instead of landing as literal `# Title` / `**bold**` text. This is a
 * markdown-NATIVE editor: when `text/plain` carries markdown syntax it IS the
 * source of truth, so we parse it even when the clipboard also has a "rich"
 * HTML flavor — many apps render the same markdown into HTML alongside the
 * source, and that rendering loses md-specific structure (footnotes, math,
 * citations, exact heading levels). Genuinely-rich pastes (Google Docs, Word,
 * web pages) carry PLAIN words in `text/plain` → `looksLikeMarkdown` is false →
 * they fall through to the cleanPastedHtml HTML path. Suggesting mode keeps its
 * tracked plain insert (app.js mirrors the toggle into editor.storage.docsSuggest).
 */
const MarkdownPaste = Extension.create({
  name: 'docsMarkdownPaste',
  addProseMirrorPlugins() {
    const editor = this.editor;
    return [
      new Plugin({
        key: new PluginKey('docsMdPaste'),
        props: {
          handlePaste(view, event) {
            const sugg = editor.storage.docsSuggest;
            if (sugg && sugg.current) return false; // suggest plugin owns pastes
            const cb = event.clipboardData;
            if (!cb) return false;
            const text = cb.getData('text/plain');
            if (!text || !looksLikeMarkdown(text)) return false;
            try {
              const json = mdToJson(text);
              let content = (json && json.content) || [];
              if (!content.length) return false;
              // a single paragraph splices inline (no forced block split)
              if (content.length === 1 && content[0].type === 'paragraph') {
                content = content[0].content || [];
                if (!content.length) return false;
              }
              editor.commands.insertContent(content);
              return true;
            } catch (_) { return false; }
          },
        },
      }),
    ];
  },
});

/* ----------------------------------------------- selection over tables ---- */

/** Innermost table around $pos → { from, to } (doc positions), or null. */
const tableSpanAt = ($pos) => {
  for (let d = $pos.depth; d > 0; d--) if ($pos.node(d).type.name === 'table') return { from: $pos.before(d), to: $pos.after(d) };
  return null;
};
/** Nearest valid text position stepping outward from a doc-level pos, or null. */
const escapeText = (doc, pos, dir) => {
  const s = Selection.findFrom(doc.resolve(pos), dir, true);
  return s ? s.$head : null;
};

/* ----------------------------------------- selection reversal memory ----- */

/**
 * The table/object flows below SNAP selections (whole-table sweep, atom hop,
 * object grow), which breaks the native invariant that the opposite
 * Shift-arrow undoes the last step. Every snap records { before, after, dir };
 * the opposite arrow, finding the selection still exactly at `after`, restores
 * `before` — same endpoints AND same selection type, so a cell selection comes
 * back as cells and an object selection as the purple object. A stale top
 * (anything else moved the selection since) clears the stack lazily.
 */
const SEL_STACK = new WeakMap(); // Editor → [{ before, after, dir }]

const pushSnap = (editor, before, after, dir) => {
  let st = SEL_STACK.get(editor);
  if (!st) { st = []; SEL_STACK.set(editor, st); }
  const a = after.toJSON();
  const top = st[st.length - 1];
  // a drag re-snapping to the same swept state keeps its FIRST pre-entry point
  if (top && JSON.stringify(top.after) === JSON.stringify(a)) return;
  st.push({ before: before.toJSON(), after: a, dir });
  if (st.length > 32) st.shift();
};

const popSnap = (editor, dir) => {
  const st = SEL_STACK.get(editor);
  if (!st || !st.length) return false;
  const { state } = editor;
  const top = st[st.length - 1];
  let after = null;
  try { after = Selection.fromJSON(state.doc, top.after); } catch (_) { /* doc changed */ }
  if (!after || !state.selection.eq(after)) { st.length = 0; return false; }
  if (top.dir === dir) return false; // same direction — keep growing
  let before = null;
  try { before = Selection.fromJSON(state.doc, top.before); } catch (_) { st.pop(); return false; }
  st.pop();
  editor.view.dispatch(state.tr.setSelection(before).scrollIntoView());
  return true;
};

/** Exact-reversal handler — must run BEFORE the flows below (priority). */
const SelectionReversal = Extension.create({
  name: 'selectionReversal',
  priority: 1000,
  addKeyboardShortcuts() {
    return {
      'Shift-ArrowDown': () => popSnap(this.editor, 1),
      'Shift-ArrowUp': () => popSnap(this.editor, -1),
      'Shift-ArrowRight': () => popSnap(this.editor, 1),
      'Shift-ArrowLeft': () => popSnap(this.editor, -1),
    };
  },
});

/**
 * Selections and tables, Google-Docs-grade:
 *  1. A TEXT selection may never PARTIALLY cover a table (prosemirror-tables
 *     only normalizes ranges inside one table). Whenever an endpoint crosses a
 *     table boundary — Shift-arrows, mouse drag, anything — snap it outward so
 *     the whole table rides the selection.
 *  2. Shift-Down/Up at a table's edge row extends OUT of the table: the
 *     selection becomes the whole table (endpoints in the neighbour blocks),
 *     and the next Shift-arrow keeps growing past it. Inner rows keep the
 *     native cell-selection growth.
 */
const TableSelectFlow = Extension.create({
  name: 'tableSelectFlow',
  addKeyboardShortcuts() {
    const hop = (dir) => () => {
      const ed = this.editor;
      const { state } = ed;
      const sel = state.selection;
      const $h = sel.$headCell || sel.$head;
      const $a = sel.$anchorCell || sel.$anchor;
      const spanH = tableSpanAt($h), spanA = tableSpanAt($a);
      if (!spanH || !spanA || spanH.from !== spanA.from) return false; // not fully inside ONE table
      let rowDepth = 0;
      for (let d = $h.depth; d > 0; d--) if ($h.node(d).type.name === 'tableRow') { rowDepth = d; break; }
      if (!rowDepth) return false;
      const rowIndex = $h.index(rowDepth - 1), rows = $h.node(rowDepth - 1).childCount;
      if (dir > 0 ? rowIndex < rows - 1 : rowIndex > 0) return false; // not at the edge row
      const before = escapeText(state.doc, spanH.from, -1);
      const after = escapeText(state.doc, spanH.to, 1);
      const $a2 = dir > 0 ? before : after;
      const $h2 = dir > 0 ? after : before;
      if (!$a2 || !$h2) return false; // table at the doc edge — keep native behaviour
      const next = new TextSelection($a2, $h2);
      pushSnap(ed, sel, next, dir); // the reverse arrow restores the cells exactly
      ed.view.dispatch(state.tr.setSelection(next).scrollIntoView());
      return true;
    };
    return { 'Shift-ArrowDown': hop(1), 'Shift-ArrowUp': hop(-1) };
  },
  addProseMirrorPlugins() {
    const ext = this;
    return [new Plugin({
      key: new PluginKey('tableSelectFlow'),
      appendTransaction(trs, oldState, newState) {
        if (!trs.some((tr) => tr.selectionSet)) return null;
        const sel = newState.selection;
        if (!(sel instanceof TextSelection)) return null;
        const spanH = tableSpanAt(sel.$head), spanA = tableSpanAt(sel.$anchor);
        if ((!spanH && !spanA) || (spanH && spanA && spanH.from === spanA.from)) return null;
        const doc = newState.doc;
        const down = sel.head >= sel.anchor;
        // The HEAD snaps by MOVEMENT direction: extending pushes it PAST the
        // table (the whole table rides the selection); shrinking pulls it
        // BEFORE the table (the whole table drops in one step). Snapping by
        // selection orientation alone made shrinking impossible: every step
        // back re-entered the table and was pushed out the FAR side again.
        const oldHead = oldState.selection.head;
        const headMove = sel.head === oldHead ? (down ? 1 : -1) : (sel.head > oldHead ? 1 : -1);
        const $h2 = spanH ? escapeText(doc, headMove > 0 ? spanH.to : spanH.from, headMove) : sel.$head;
        const $a2 = spanA ? escapeText(doc, down ? spanA.from : spanA.to, down ? -1 : 1) : sel.$anchor;
        if (!$h2 || !$a2) return null; // no text beyond the table — leave as-is
        const next = new TextSelection($a2, $h2);
        if (next.eq(sel)) return null;
        // record pre-entry → swept so the reverse arrow restores it exactly
        try { pushSnap(ext.editor, oldState.selection, next, headMove); } catch (_) {}
        return newState.tr.setSelection(next);
      },
      props: {
        // A table fully inside a text selection reads as BLOCK-selected — the
        // same visual as a native cell selection — instead of text-highlighted
        // cell contents. One selection look for tables, however you got there.
        decorations(state) {
          const sel = state.selection;
          if (sel.empty || !(sel instanceof TextSelection)) return null;
          const decos = [];
          state.doc.nodesBetween(sel.from, sel.to, (node, pos) => {
            const covered = pos >= sel.from && pos + node.nodeSize <= sel.to;
            if (node.type.name === 'table') {
              if (covered) decos.push(Decoration.node(pos, pos + node.nodeSize, { class: 'tbl-swept' }));
              return false;
            }
            // block atoms (figures, equations) paint no native ::selection —
            // mark them with the object-select outline so a selection that
            // covers them SHOWS it
            if (covered && node.isBlock && node.isAtom) {
              decos.push(Decoration.node(pos, pos + node.nodeSize, { class: 'obj-swept' }));
              return false;
            }
            return true;
          });
          return decos.length ? DecorationSet.create(state.doc, decos) : null;
        },
      },
    })];
  },
});

/**
 * Growing a selection OUT of an object selection: with a figure/equation/table
 * selected as an object (single click), Shift-Down/Up extends into a text
 * range that KEEPS the object covered — the anchor rides the nearest text
 * position on the far side of the object. The browser default read the DOM
 * selection back as text-only and DROPPED the object, selecting just the
 * neighbouring paragraph (user-visible regression vs Google Docs/Word).
 */
const ObjectSelectFlow = Extension.create({
  name: 'objectSelectFlow',
  addKeyboardShortcuts() {
    const grow = (dir) => {
      const ed = this.editor;
      const { state } = ed;
      const sel = state.selection;
      if (!(sel instanceof NodeSelection) || !sel.node.isBlock) return false;
      const doc = state.doc;
      const $head = escapeText(doc, dir > 0 ? sel.to : sel.from, dir);
      const $anchor = escapeText(doc, dir > 0 ? sel.from : sel.to, -dir);
      if (!$head || !$anchor) return false; // doc edge — keep native behaviour
      const next = new TextSelection($anchor, $head);
      pushSnap(ed, sel, next, dir); // reverse arrow returns to the object select
      ed.view.dispatch(state.tr.setSelection(next).scrollIntoView());
      return true;
    };
    // A text selection whose head sits at the edge of its textblock with a
    // block ATOM next (figure, equation): the browser cannot extend the DOM
    // selection across the NodeView — figures simply never got shift-selected.
    // Hop the head over the atom so it rides the selection like any block.
    const hopAtom = (dir, lineWise) => {
      const ed = this.editor;
      const { state, view } = ed;
      const sel = state.selection;
      if (!(sel instanceof TextSelection)) return false;
      const $head = sel.$head;
      let tb = 0;
      for (let d = $head.depth; d > 0; d--) if ($head.node(d).isTextblock) { tb = d; break; }
      if (!tb) return false;
      if (lineWise) {
        if (!view.endOfTextblock(dir > 0 ? 'down' : 'up')) return false; // still inside the textblock
      } else if (dir > 0 ? $head.parentOffset < $head.parent.content.size : $head.parentOffset > 0) {
        return false;
      }
      const boundary = dir > 0 ? $head.after(tb) : $head.before(tb);
      const $b = state.doc.resolve(boundary);
      const adj = dir > 0 ? $b.nodeAfter : $b.nodeBefore;
      if (!adj || !adj.isBlock || !adj.isAtom) return false; // tables/text — other flows
      const $h2 = escapeText(state.doc, dir > 0 ? boundary + adj.nodeSize : boundary - adj.nodeSize, dir);
      if (!$h2) return false; // atom at the doc edge
      const next = new TextSelection(sel.$anchor, $h2);
      pushSnap(ed, sel, next, dir);
      view.dispatch(state.tr.setSelection(next).scrollIntoView());
      return true;
    };
    return {
      'Shift-ArrowDown': () => grow(1) || hopAtom(1, true),
      'Shift-ArrowUp': () => grow(-1) || hopAtom(-1, true),
      'Shift-ArrowRight': () => grow(1) || hopAtom(1, false),
      'Shift-ArrowLeft': () => grow(-1) || hopAtom(-1, false),
    };
  },
});

/**
 * The document always ends in a paragraph (Notion/Google-Docs convention):
 * a caret home below a trailing figure/equation/table — and the far-side
 * textblock a TextSelection needs before a TAIL object can be shift-selected
 * at all. Runs on every transaction; the insert only fires when the last
 * node is not a textblock, so the steady-state cost is one lastChild check.
 */
const TrailingParagraph = Extension.create({
  name: 'docsTrailingParagraph',
  addProseMirrorPlugins() {
    return [new Plugin({
      key: new PluginKey('docsTrailingParagraph'),
      appendTransaction(trs, oldState, newState) {
        const last = newState.doc.lastChild;
        if (!last || last.isTextblock) return null;
        const type = newState.schema.nodes.paragraph;
        if (!type) return null;
        return newState.tr.insert(newState.doc.content.size, type.create());
      },
    })];
  },
});

/* --------------------------------------------------------- extensions ---- */

export function buildExtensions({ ydoc, provider, user, placeholder, fragment } = {}) {
  const exts = [
    StarterKit.configure({
      undoRedo: false, // y-undo (Collaboration) owns history; per-user undo
      codeBlock: false, // replaced by CodeBlockLowlight
      paragraph: false, // replaced by ParagraphMd: same node, list-marker-safe markdown
      link: { openOnClick: false, autolink: true },
    }),
    ParagraphMd,
    Markdown.configure({ html: true }),
    CodeBlockLanged.configure({ lowlight }),
    TaskList,
    TaskItem.configure({ nested: true }),
    // Resizable columns: drag widths persist as colwidth attrs (CRDT-synced) and
    // export to Typst as fr proportions. Markdown (GFM) round-trips still drop
    // widths — md source mode resets a table to auto columns.
    TableMd.configure({ resizable: true, lastColumnResizable: false }), TableRow, TableHeader, TableCell,
    SelectionReversal,
    TableSelectFlow,
    ObjectSelectFlow,
    TrailingParagraph,
    Image,
    Placeholder.configure({ placeholder: placeholder || 'Start writing. Type / for blocks, ⌘K for anything…' }),
    CharacterCount,
    TextStyleMd,
    Color,
    FontFamily,
    FontSize,
    HighlightMd,
    TextAlign.configure({ types: ['heading', 'paragraph'] }),
    // the Mathematics kit unbundled: block math gains a `label` attr
    // ({#eq:x} round-trip). Inline math edits on click; block math SELECTS on
    // click (→ object bar) and edits on double-click (ObjectDblClick).
    InlineMath.configure({ onClick: mathClickHandler }),
    BlockMathLabeled,
    Figure, PageBreak, ParaNumber, DomainNumber, CrossRef, Citation, TableCaption, CodeCaption, SecLabelChips, FootnoteRef, FootnoteDef, MarginNote, NumberingWatcher, ObjectDblClick, EqNumber, HeadingNumber, CalloutDecorations,
    SuggIns, SuggDel, MarkdownPaste,
  ];
  if (ydoc) exts.push(Collaboration.configure({ fragment: ydoc.getXmlFragment(fragment || FRAGMENT) }));
  if (provider) exts.push(CollaborationCaret.configure({ provider, user: user || { name: 'Anonymous', color: '#9747ff' } }));
  return exts;
}

/* ------------------------------------------------------- live editor ----- */

// Inline-level node types a slice may start with when the copy begins
// mid-paragraph — they need a paragraph wrapper before the md serializer.
const INLINE_TYPES = new Set(['text', 'inlineMath', 'citation', 'crossRef', 'footnoteRef', 'hardBreak']);

/**
 * Copied selection → markdown in `text/plain`. The default (textBetween)
 * DROPPED every atom — math, citations, footnote refs, table captions — and
 * flattened tables to newline soup, so a paste into any plain surface (email,
 * code editor, chat, an agent prompt) silently lost content. Markdown IS this
 * editor's file format: the plain flavor now round-trips through the same
 * serializer as Save/Export, and pasting back into a docs widget re-parses it
 * (MarkdownPaste). Rich targets (Docs/Word/Excel) keep reading `text/html`.
 * Any failure falls back to PM's default text ('' → textBetween).
 */
function sliceToMarkdown(slice) {
  const content = slice.content.toJSON();
  if (!content || !content.length) return '';
  let doc;
  if (content.every((n) => INLINE_TYPES.has(n.type))) doc = { type: 'doc', content: [{ type: 'paragraph', content }] };
  else if (content.every((n) => n.type === 'tableRow')) {
    // Pure in-table cell copies go out TAB-separated: Sheets/Excel/Numbers
    // paste TSV straight into cells (spreadsheet muscle memory — Google Docs
    // does the same); rich targets still read the text/html table flavor.
    const inline = (nodes) => (nodes || []).map((n) => {
      if (n.type === 'text') return n.text || '';
      if (n.type === 'inlineMath') return '$' + ((n.attrs && n.attrs.latex) || '') + '$';
      return '';
    }).join('');
    return content.map((row) => (row.content || [])
      .map((cell) => (cell.content || []).map((p) => inline(p.content)).join(' ').replace(/\t/g, ' ').trim())
      .join('\t')).join('\n');
  } else doc = { type: 'doc', content };
  return jsonToMd(doc).trim();
}

export function createEditor({ element, ydoc, provider, user, onTransaction, extra, fragment, editable }) {
  const editor = new Editor({
    element,
    // A share-link VIEWER holds a collab `reader` token and the pod DROPS their
    // doc writes. Leaving the surface editable let them type a whole paragraph
    // that propagated to nobody and vanished on reload, while the header
    // cheerfully read "All changes saved". Read-only is the honest surface.
    editable: editable !== false,
    extensions: [...buildExtensions({ ydoc, provider, user, fragment }), ...(extra || [])],
    editorProps: {
      attributes: { class: 'tiptap', spellcheck: 'true' },
      transformPastedHTML: cleanPastedHtml,
      clipboardTextSerializer: (slice) => { try { return sliceToMarkdown(slice); } catch (_) { return ''; } },
    },
  });
  if (onTransaction) editor.on('transaction', onTransaction);
  return editor;
}

/* ----------------------------------------------- markdown ⇄ documents ---- */

let scratch = null;
/** Hidden, non-collab editor with the IDENTICAL schema — md⇄JSON converter. */
function scratchEditor() {
  if (scratch) return scratch;
  const el = document.createElement('div');
  el.style.cssText = 'position:fixed;left:-9999px;top:0;width:600px;visibility:hidden;';
  document.body.appendChild(el);
  scratch = new Editor({ element: el, extensions: buildExtensions({}), editable: false });
  return scratch;
}

export function mdToJson(md) {
  const ed = scratchEditor();
  // CriticMarkup (pending suggestions) → inline HTML before the md parser
  ed.commands.setContent(criticToHtml(md), { contentType: 'markdown', emitUpdate: false });
  return ed.getJSON();
}

export function jsonToMd(json) {
  const ed = scratchEditor();
  ed.commands.setContent(json, { emitUpdate: false });
  return ed.getMarkdown();
}

/** External HTML (e.g. a docx→html conversion) → markdown via the shared
 * schema, so an imported document round-trips into our markdown file model. */
export function htmlToMd(html) {
  const ed = scratchEditor();
  ed.commands.setContent(String(html || ''), { contentType: 'html', emitUpdate: false });
  return ed.getMarkdown();
}

/**
 * Write a markdown body into the collab fragment (cold-seed before the live
 * editor exists, or version restore while it runs — y-tiptap maps the change
 * into the live view). One transaction → one undo step / one sync burst.
 */
export function applyMarkdownToFragment(md, ydoc) {
  const json = mdToJson(md || '');
  const fragment = ydoc.getXmlFragment(FRAGMENT);
  const schema = scratchEditor().schema;
  ydoc.transact(() => {
    if (fragment.length) fragment.delete(0, fragment.length);
    prosemirrorJSONToYXmlFragment(schema, json, fragment);
  });
}

/** Current fragment → markdown (works with or without a live editor). */
export function fragmentToMd(ydoc) {
  const fragment = ydoc.getXmlFragment(FRAGMENT);
  if (fragment.length === 0) return '';
  try { return jsonToMd(yXmlFragmentToProsemirrorJSON(fragment)); } catch (_) { return ''; }
}

export const fragmentIsEmpty = (ydoc) => {
  const fragment = ydoc.getXmlFragment(FRAGMENT);
  if (fragment.length === 0) return true;
  // a single empty paragraph (what an idle editor writes) still counts as empty
  if (fragment.length === 1) {
    const first = fragment.get(0);
    return !!first && first.nodeName === 'paragraph' && first.length === 0;
  }
  return false;
};

/* ----------------------------------------------------- frontmatter ------- */

const FM_RE = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/;

/** `--- … ---` header → { fm, body } (fm = raw YAML text or null). */
export function splitFrontmatter(md) {
  const m = FM_RE.exec(md || '');
  if (!m) return { fm: null, body: md || '' };
  return { fm: m[1], body: (md || '').slice(m[0].length) };
}

export function joinFrontmatter(fm, body) {
  const b = body == null ? '' : body;
  if (!fm) return b;
  return `---\n${fm}\n---\n\n${b.replace(/^\n+/, '')}`;
}
