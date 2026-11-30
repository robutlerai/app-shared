/**
 * Formatting toolbar (row 2) — Google-Docs-style controls over the live
 * Tiptap editor. Pure render helper: the App re-renders it on every editor
 * transaction, so active states track the selection.
 */

const I = {
  undo: '<path d="M3 7v6h6"/><path d="M21 17a9 9 0 0 0-9-9 9 9 0 0 0-6 2.3L3 13"/>',
  redo: '<path d="M21 7v6h-6"/><path d="M3 17a9 9 0 0 1 9-9 9 9 0 0 1 6 2.3l3 2.7"/>',
  bold: '<path d="M6 12h9a4 4 0 0 1 0 8H7a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h7a4 4 0 0 1 0 8"/>',
  suggest: '<path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z"/><path d="m15 5 4 4"/>',
  italic: '<line x1="19" x2="10" y1="4" y2="4"/><line x1="14" x2="5" y1="20" y2="20"/><line x1="15" x2="9" y1="4" y2="20"/>',
  underline: '<path d="M6 4v6a6 6 0 0 0 12 0V4"/><line x1="4" x2="20" y1="20" y2="20"/>',
  strike: '<path d="M16 4H9a3 3 0 0 0-2.83 4"/><path d="M14 12a4 4 0 0 1 0 8H6"/><line x1="4" x2="20" y1="12" y2="12"/>',
  code: '<polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/>',
  hilite: '<path d="m9 11-6 6v3h9l3-3"/><path d="m22 12-4.6 4.6a2 2 0 0 1-2.8 0l-5.2-5.2a2 2 0 0 1 0-2.8L14 4"/>',
  ul: '<line x1="8" x2="21" y1="6" y2="6"/><line x1="8" x2="21" y1="12" y2="12"/><line x1="8" x2="21" y1="18" y2="18"/><line x1="3" x2="3.01" y1="6" y2="6"/><line x1="3" x2="3.01" y1="12" y2="12"/><line x1="3" x2="3.01" y1="18" y2="18"/>',
  ol: '<line x1="10" x2="21" y1="6" y2="6"/><line x1="10" x2="21" y1="12" y2="12"/><line x1="10" x2="21" y1="18" y2="18"/><path d="M4 6h1v4"/><path d="M4 10h2"/><path d="M6 18H4c0-1 2-2 2-3s-1-1.5-2-1"/>',
  task: '<rect x="3" y="5" width="6" height="6" rx="1"/><path d="m3 17 2 2 4-4"/><line x1="13" x2="21" y1="6" y2="6"/><line x1="13" x2="21" y1="12" y2="12"/><line x1="13" x2="21" y1="18" y2="18"/>',
  quote: '<path d="M16 3a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2 1 1 0 0 1 1 1v1a2 2 0 0 1-2 2 1 1 0 0 0-1 1v2a1 1 0 0 0 1 1 6 6 0 0 0 6-6V5a2 2 0 0 0-2-2z"/><path d="M5 3a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2 1 1 0 0 1 1 1v1a2 2 0 0 1-2 2 1 1 0 0 0-1 1v2a1 1 0 0 0 1 1 6 6 0 0 0 6-6V5a2 2 0 0 0-2-2z"/>',
  codeblock: '<path d="M10 9.5 8 12l2 2.5"/><path d="m14 9.5 2 2.5-2 2.5"/><rect width="18" height="18" x="3" y="3" rx="2"/>',
  hr: '<line x1="3" x2="21" y1="12" y2="12"/>',
  link: '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>',
  table: '<path d="M12 3v18"/><rect width="18" height="18" x="3" y="3" rx="2"/><path d="M3 9h18"/><path d="M3 15h18"/>',
  image: '<rect width="18" height="18" x="3" y="3" rx="2" ry="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/>',
  comment: '<path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/>',
  alignL: '<line x1="21" x2="3" y1="6" y2="6"/><line x1="15" x2="3" y1="12" y2="12"/><line x1="17" x2="3" y1="18" y2="18"/>',
  alignC: '<line x1="21" x2="3" y1="6" y2="6"/><line x1="17" x2="7" y1="12" y2="12"/><line x1="19" x2="5" y1="18" y2="18"/>',
  alignR: '<line x1="21" x2="3" y1="6" y2="6"/><line x1="21" x2="9" y1="12" y2="12"/><line x1="21" x2="7" y1="18" y2="18"/>',
  alignJ: '<line x1="21" x2="3" y1="6" y2="6"/><line x1="21" x2="3" y1="12" y2="12"/><line x1="21" x2="3" y1="18" y2="18"/>',
  math: '<path d="M5 4h14"/><path d="m7 20 10-16"/><path d="M13 14l6 6"/><path d="M19 14l-6 6"/>',
  plus: '<path d="M5 12h14"/><path d="M12 5v14"/>',
  eye: '<path d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0"/><circle cx="12" cy="12" r="3"/>',
  sliders: '<line x1="21" x2="14" y1="4" y2="4"/><line x1="10" x2="3" y1="4" y2="4"/><line x1="21" x2="12" y1="12" y2="12"/><line x1="8" x2="3" y1="12" y2="12"/><line x1="21" x2="16" y1="20" y2="20"/><line x1="12" x2="3" y1="20" y2="20"/><line x1="14" x2="14" y1="2" y2="6"/><line x1="8" x2="8" y1="10" y2="14"/><line x1="16" x2="16" y1="18" y2="22"/>',
};

const BLOCKS = [
  { v: 'p', label: 'Normal text' },
  { v: 'h1', label: 'Heading 1' },
  { v: 'h2', label: 'Heading 2' },
  { v: 'h3', label: 'Heading 3' },
  { v: 'h4', label: 'Heading 4' },
];

import { promptPopover, menuPopover } from './ui.js';
import { applyBlockStyle, currentBlockStyle } from './academic.js';

/** Insert/edit a link via an anchored popover (prompt() is sandbox-blocked). */
async function linkFlow(editor, anchorEl) {
  const prev = (editor.getAttributes('link') || {}).href || '';
  const res = await promptPopover({
    anchor: anchorEl, title: prev ? 'Edit link' : 'Insert link',
    fields: [{ name: 'url', label: 'URL', value: prev, placeholder: 'https://…' }],
    submitLabel: 'Apply',
    danger: prev ? { label: 'Remove', value: '__remove' } : null,
  });
  if (!res) return;
  const ch = editor.chain().focus();
  if (res.action === '__remove' || !res.values.url) ch.unsetLink().run();
  else if (editor.state.selection.empty && !prev) {
    // nothing selected → insert linked text the user can rename
    ch.insertContent({ type: 'text', text: 'link', marks: [{ type: 'link', attrs: { href: res.values.url } }] }).run();
  } else {
    ch.extendMarkRange('link').setLink({ href: res.values.url }).run();
  }
}

/** Insert a numbered figure — by URL, from this project's media, or upload (drag/paste works too). */
async function figureFlow(editor, anchorEl) {
  const res = await promptPopover({
    anchor: anchorEl, title: 'Insert figure',
    fields: [
      { name: 'src', label: 'Image URL', placeholder: 'https://…/figure.png' },
      { name: 'caption', label: 'Caption', placeholder: 'What does it show?' },
    ],
    submitLabel: 'Insert',
    extra: [
      { label: 'From this project…', value: '__library' },
      { label: 'Upload…', value: '__upload' },
    ],
  });
  if (!res) return;
  if (res.action === '__upload') {
    import('./upload.js').then((u) => u.pickAndUpload(editor));
    return;
  }
  if (res.action === '__library') {
    await pickProjectImage(editor, anchorEl);
    return;
  }
  if (!res.values.src) return;
  insertFigure(editor, res.values.src, res.values.caption || '');
}

function insertFigure(editor, src, caption) {
  const label = 'fig' + Math.random().toString(36).slice(2, 7);
  editor.chain().focus().insertContent({ type: 'docFigure', attrs: { src, caption: caption || '', label } }).run();
}

/** ADR-0022: reuse an image ALREADY in this project's folder (paste/drop/upload
 *  store images there name-addressed). `host.content.list()` is project-scoped. */
async function pickProjectImage(editor, anchorEl) {
  let items = [];
  try {
    const H = window.host;
    const files = H && H.content && H.content.list ? await H.content.list() : [];
    items = (files || [])
      .filter((f) => /^image\//.test(f.mime || ''))
      .map((f) => ({ label: f.name, value: f.name }));
  } catch (_) { /* ephemeral / no project */ }
  if (!items.length) {
    try { const { toast } = await import('./ui.js'); toast('No images in this project yet — paste, drop, or Upload one.'); } catch (_) {}
    return;
  }
  const name = await menuPopover({ anchor: anchorEl, title: 'Project images', items });
  if (!name) return;
  insertFigure(editor, 'content://' + name, '');
}

/** Insert math — live-preview popover (math.js). */
async function mathFlow(editor, anchorEl) {
  const { openMathPopover } = await import('./math.js');
  openMathPopover({ editor, anchor: anchorEl });
}

/** Table actions menu (add/delete rows & columns) when inside a table. */
async function tableFlow(editor, anchorEl) {
  if (!editor.isActive('table')) {
    editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run();
    return;
  }
  const v = await menuPopover({
    anchor: anchorEl, title: 'Table',
    items: [
      { label: 'Add row below', value: 'rowAfter', hint: '⏎' },
      { label: 'Add row above', value: 'rowBefore' },
      { label: 'Add column right', value: 'colAfter' },
      { label: 'Add column left', value: 'colBefore' },
      '-',
      { label: 'Caption & placement…', value: 'caption', hint: '@tbl:…' },
      '-',
      { label: 'Delete row', value: 'delRow' },
      { label: 'Delete column', value: 'delCol' },
      { label: 'Toggle header row', value: 'header' },
      '-',
      { label: 'Delete table', value: 'delTable' },
    ],
  });
  if (!v) return;
  if (v === 'caption' || v === 'delTable') {
    const m = await import('./academic.js');
    const tablePos = m.currentTablePos(editor);
    if (tablePos == null) return;
    if (v === 'caption') m.openTableOptions({ editor, tablePos, anchor: anchorEl });
    else m.deleteTableAt(editor, tablePos);
    return;
  }
  const ch = editor.chain().focus();
  ({ rowAfter: () => ch.addRowAfter(), rowBefore: () => ch.addRowBefore(),
     colAfter: () => ch.addColumnAfter(), colBefore: () => ch.addColumnBefore(),
     delRow: () => ch.deleteRow(), delCol: () => ch.deleteColumn(),
     header: () => ch.toggleHeaderRow() }[v])().run();
}

export { linkFlow, figureFlow, mathFlow, tableFlow };

/** Insert ▾ — one home for everything block-shaped (kills toolbar scroll). */
async function insertFlow(editor, anchorEl, onComment, getDocBlocks) {
  // Front-matter blocks the ACTIVE template understands (abstract always;
  // a book adds Dedication/Epigraph, a patent Inventors) — typed in the
  // document, placed by the typeset output.
  const fmEntries = (typeof getDocBlocks === 'function' ? getDocBlocks() : [])
    .map((b) => ({ label: b.label, value: 'docblock:' + b.label, hint: '## ' + b.label }));
  const v = await menuPopover({
    anchor: anchorEl, title: 'Insert',
    items: [
      { label: 'Link', value: 'link', hint: '[…](…)' },
      { label: 'Figure (image + caption)', value: 'figure', hint: '![…](…)' },
      { label: 'Table', value: 'table', hint: '3 × 3' },
      { label: 'Equation', value: 'math', hint: '$$ … $$' },
      { label: 'Footnote', value: 'footnote', hint: '[^1]' },
      { label: 'Margin note', value: 'margin', hint: ':::margin' },
      ...(onComment ? [{ label: 'Comment', value: 'comment', hint: '⌘⌥M' }] : []),
      ...(fmEntries.length ? ['-', ...fmEntries] : []),
      '-',
      { label: 'Quote', value: 'quote', hint: '> ' },
      { label: 'Code block', value: 'codeblock', hint: '```' },
      { label: 'Divider', value: 'hr', hint: '---' },
    ],
  });
  if (!v) return;
  if (v.startsWith('docblock:')) {
    // Front matter is ordinary markdown: a `## Abstract` section (the
    // typeset output places its content wherever the template says).
    const label = v.slice('docblock:'.length);
    const { $from } = editor.state.selection;
    const after = $from.after($from.depth > 0 ? 1 : undefined);
    editor.chain().focus().insertContentAt(Math.min(after, editor.state.doc.content.size), [
      { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: label }] },
      { type: 'paragraph' },
    ]).run();
    return;
  }
  const ch = () => editor.chain().focus();
  if (v === 'link') linkFlow(editor, anchorEl);
  else if (v === 'figure') figureFlow(editor, anchorEl);
  else if (v === 'table') tableFlow(editor, anchorEl);
  else if (v === 'math') mathFlow(editor, anchorEl);
  else if (v === 'footnote') import('./footnotes.js').then((f) => f.insertFootnote(editor));
  else if (v === 'margin') import('./margin-note.js').then((m) => m.insertMarginNote(editor));
  else if (v === 'comment') onComment();
  else if (v === 'quote') ch().toggleBlockquote().run();
  else if (v === 'codeblock') ch().toggleCodeBlock().run();
  else if (v === 'hr') ch().setHorizontalRule().run();
}

/** Turn into ▾ — Notion-style block conversion for the current block. */
async function turnIntoFlow(editor, anchorEl) {
  const v = await menuPopover({
    anchor: anchorEl, title: 'Turn into',
    items: [
      { label: 'Text', value: 'p' },
      { label: 'Heading 1', value: 'h1', hint: '#' },
      { label: 'Heading 2', value: 'h2', hint: '##' },
      { label: 'Heading 3', value: 'h3', hint: '###' },
      '-',
      { label: 'Bullet list', value: 'ul', hint: '-' },
      { label: 'Numbered list', value: 'ol', hint: '1.' },
      { label: 'Task list', value: 'task', hint: '[ ]' },
      '-',
      { label: 'Quote', value: 'quote', hint: '>' },
      { label: 'Code block', value: 'code', hint: '```' },
    ],
  });
  if (!v) return;
  const ch = editor.chain().focus();
  ({ p: () => ch.setParagraph(),
     h1: () => ch.toggleHeading({ level: 1 }), h2: () => ch.toggleHeading({ level: 2 }), h3: () => ch.toggleHeading({ level: 3 }),
     ul: () => ch.toggleBulletList(), ol: () => ch.toggleOrderedList(), task: () => ch.toggleTaskList(),
     quote: () => ch.toggleBlockquote(), code: () => ch.toggleCodeBlock() }[v])().run();
}

export { insertFlow, turnIntoFlow };

/**
 * Selection bubble — B / I / U / link / comment floating above the selection.
 * Rendered inside .docs-canvas; coords from coordsAtPos relative to the canvas.
 */
export function createBubbleMenu({ html, editor, canvasEl, onComment }) {
  if (!editor || !canvasEl) return null;
  const sel = editor.state.selection;
  const { from, to, empty } = sel;
  if (empty || !editor.isFocused && !editor.view.hasFocus()) {
    // keep visible if focus just moved INTO the bubble (mousedown preventDefault keeps it)
    if (empty) return null;
  }
  if (editor.isActive('codeBlock')) return null;
  let a, b2;
  try { a = editor.view.coordsAtPos(from); b2 = editor.view.coordsAtPos(to); } catch (_) { return null; }
  const cr = canvasEl.getBoundingClientRect();
  let x = (a.left + b2.left) / 2 - cr.left;
  const y = Math.min(a.top, b2.top) - cr.top;
  // A selection hugging the canvas edge used to center the bubble PAST it
  // (translate(-50%) clipped half the menu). Clamp by the menu's half-width.
  const halfMenu = 150;
  if (cr.width > halfMenu * 2) x = Math.max(halfMenu, Math.min(cr.width - halfMenu, x));
  const Icon = (k) => html`<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" dangerouslySetInnerHTML=${{ __html: I[k] }} />`;
  const ch = () => editor.chain().focus();
  const B = (k, on, active, title) => html`<button class=${'bm-btn' + (active ? ' on' : '')} title=${title || ''}
    onMouseDown=${(e) => e.preventDefault()} onClick=${on}>${Icon(k)}</button>`;

  // Object selections (figure / table / equation, and the selectable:false
  // caption) are handled by the floating object bar — not the text bubble.
  if (sel.node && ['docFigure', 'blockMath', 'table', 'tableCaption'].includes(sel.node.type.name)) return null;

  const setLink = (e) => linkFlow(editor, e.currentTarget);
  return html`<div class="bubble-menu" style=${{ left: x + 'px', top: y + 'px' }}>
    ${onComment ? B('comment', onComment, false, 'Comment (⌘⌥M)') : null}
    <button class="bm-btn bm-turninto" title="Turn into…" onMouseDown=${(e) => e.preventDefault()}
      onClick=${(e) => turnIntoFlow(editor, e.currentTarget)}>¶<span class="bm-chev">▾</span></button>
    ${B('bold', () => ch().toggleBold().run(), editor.isActive('bold'), 'Bold (⌘B)')}
    ${B('italic', () => ch().toggleItalic().run(), editor.isActive('italic'), 'Italic (⌘I)')}
    ${B('underline', () => ch().toggleUnderline().run(), editor.isActive('underline'), 'Underline (⌘U)')}
    ${B('hilite', () => ch().toggleHighlight({ color: '#fff3a0' }).run(), editor.isActive('highlight'), 'Highlight')}
    ${B('link', (e) => setLink(e), editor.isActive('link'), 'Link')}
  </div>`;
}

export function createToolbar({ React, html, editor, paperOpen, onPaper, suggesting, onSuggest, mdMode, onMdMode, onComment, getDocBlocks }) {
  const Icon = (k, size = 17) => html`<svg viewBox="0 0 24 24" width=${size} height=${size} fill="none"
    stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"
    dangerouslySetInnerHTML=${{ __html: I[k] }} />`;
  const B = (k, title, on, active, disabled) => html`<button class=${'tbb' + (active ? ' on' : '')}
    title=${title} disabled=${!!disabled} onMouseDown=${(e) => e.preventDefault()} onClick=${(e) => on(e)}>${Icon(k)}</button>`;
  const Sep = () => html`<span class="tbsep"></span>`;

  if (!editor) {
    return html`<div class="docs-toolbar"><span style=${{ color: 'var(--muted)', fontSize: '12px', padding: '0 6px' }}>Loading editor…</span></div>`;
  }
  const ch = () => editor.chain().focus();

  // The dropdown speaks the template's language too: below the heading levels
  // sit the blocks this template declares (Abstract, Quick Lab, Theorem…).
  // Picking one binds the current section — under the hood it writes the
  // `{:::name}` marker into the heading, so the file stays plain markdown.
  const docBlocks = (typeof getDocBlocks === 'function' ? getDocBlocks() : []) || [];
  const bound = currentBlockStyle(editor);
  const block = bound ? 'blk:' + bound
    : editor.isActive('heading', { level: 1 }) ? 'h1'
      : editor.isActive('heading', { level: 2 }) ? 'h2'
        : editor.isActive('heading', { level: 3 }) ? 'h3'
          : editor.isActive('heading', { level: 4 }) ? 'h4' : 'p';
  const setBlock = (v) => {
    if (v.startsWith('blk:')) {
      const name = v.slice(4);
      const row = docBlocks.find((b) => b.name === name) || {};
      applyBlockStyle(editor, name, row.label || name);
      return;
    }
    // choosing a PLAIN style on a bound heading unbinds it first
    if (bound) applyBlockStyle(editor, null);
    if (v === 'p') ch().setParagraph().run();
    else ch().toggleHeading({ level: parseInt(v[1], 10) }).run();
  };

  const align = ['left', 'center', 'right', 'justify'].find((a) => editor.isActive({ textAlign: a })) || 'left';
  const alignIcon = { left: 'alignL', center: 'alignC', right: 'alignR', justify: 'alignJ' }[align];
  const cycleAlign = () => {
    const order = ['left', 'center', 'right', 'justify'];
    ch().setTextAlign(order[(order.indexOf(align) + 1) % 4]).run();
  };

  const color = (editor.getAttributes('textStyle') || {}).color || '#1f2430';

  const tableBtn = (e) => tableFlow(editor, e.currentTarget);

  return html`<div class="docs-toolbar">
    ${B('undo', 'Undo (⌘Z)', () => ch().undo().run(), false, !editor.can().undo())}
    ${B('redo', 'Redo (⇧⌘Z)', () => ch().redo().run(), false, !editor.can().redo())}
    <${Sep} />
    <select class="tbsel" value=${block} title="Paragraph style" onChange=${(e) => setBlock(e.target.value)}>
      ${BLOCKS.map((b) => html`<option key=${b.v} value=${b.v}>${b.label}</option>`)}
      ${docBlocks.length ? html`<optgroup label="This template">
        ${docBlocks.map((b) => html`<option key=${'blk:' + b.name} value=${'blk:' + b.name}>${b.label}</option>`)}
      </optgroup>` : null}
    </select>
    <${Sep} />
    ${B('bold', 'Bold (⌘B)', () => ch().toggleBold().run(), editor.isActive('bold'))}
    ${B('italic', 'Italic (⌘I)', () => ch().toggleItalic().run(), editor.isActive('italic'))}
    ${B('underline', 'Underline (⌘U)', () => ch().toggleUnderline().run(), editor.isActive('underline'))}
    ${B('strike', 'Strikethrough', () => ch().toggleStrike().run(), editor.isActive('strike'))}
    ${B('code', 'Inline code', () => ch().toggleCode().run(), editor.isActive('code'))}
    <label class="tbb tb-color" title="Text color" onMouseDown=${(e) => { /* keep selection */ }}>
      <span style=${{ fontWeight: 700, fontFamily: 'Georgia, serif' }}>A</span>
      <span class="tb-swatch" style=${{ background: color }}></span>
      <input type="color" value=${color} style=${{ position: 'absolute', inset: 0, opacity: 0, cursor: 'pointer' }}
        onInput=${(e) => ch().setColor(e.target.value).run()} />
    </label>
    ${B('hilite', 'Highlight', () => ch().toggleHighlight({ color: '#fff3a0' }).run(), editor.isActive('highlight'))}
    ${B(alignIcon, 'Alignment: ' + align + ' (click to cycle)', cycleAlign, align !== 'left')}
    <${Sep} />
    ${B('ul', 'Bullet list', () => ch().toggleBulletList().run(), editor.isActive('bulletList'))}
    ${B('ol', 'Numbered list', () => ch().toggleOrderedList().run(), editor.isActive('orderedList'))}
    ${B('task', 'Task list', () => ch().toggleTaskList().run(), editor.isActive('taskList'))}
    <${Sep} />
    <button class="tbb tb-insert" title="Insert — link, figure, table, equation… (also type /)"
      onMouseDown=${(e) => e.preventDefault()} onClick=${(e) => insertFlow(editor, e.currentTarget, onComment, getDocBlocks)}>
      ${Icon('plus')}<span class="tb-insert-lbl">Insert</span>
    </button>
    ${editor.isActive('table') ? B('table', 'Table options…', tableBtn, true) : null}
    <span class="spacer"></span>
    ${onMdMode ? html`<button class=${'tbb tb-mdmode' + (mdMode ? ' on' : '')}
      title=${mdMode ? 'Back to rich editing — applies your source changes' : 'Edit the markdown source'}
      onMouseDown=${(e) => e.preventDefault()} onClick=${() => onMdMode()}>
      <span class="tb-md-label">MD</span>
    </button>` : null}
    ${onSuggest ? html`<button class=${'tbb tb-suggest' + (suggesting ? ' on' : '')}
      title=${suggesting ? 'Suggesting — your edits are proposals others accept or reject' : 'Switch to suggesting mode (tracked changes)'}
      onMouseDown=${(e) => e.preventDefault()} onClick=${() => onSuggest()}>
      ${Icon('suggest', 15)}<span class="tb-insert-lbl">${suggesting ? 'Suggesting' : 'Editing'}</span>
    </button>` : null}
    ${onPaper ? html`<button class=${'tbb tb-preview' + (paperOpen ? ' on' : '')}
      title=${paperOpen ? 'Close the typeset preview' : 'Typeset preview — the paper as it prints'}
      onMouseDown=${(e) => e.preventDefault()} onClick=${() => onPaper()}>
      ${Icon('eye', 15)}<span class="tb-insert-lbl">Preview</span>
    </button>` : null}
  </div>`;
}
