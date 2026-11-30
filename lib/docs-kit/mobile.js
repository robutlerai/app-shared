/**
 * Mobile chrome — the narrow-widget (≤560px) shell. The desktop chrome keeps
 * three homes (left rail, toolbar row, statusbar); a phone has room for two
 * bars, so the rail and statusbar collapse into a bottom bar of destinations
 * (Outline · Find · Review · Preview · More) and every rail panel opens as a
 * bottom sheet instead of a side panel. While the editor has focus the bar
 * swaps for a horizontally scrollable format strip (the toolbar's essentials),
 * and its Aa button opens a Text style sheet. app.js owns the `narrow` state
 * (a ResizeObserver on the root, mirrored as [data-narrow] for the CSS);
 * these are render helpers in the createRail/createToolbar mould.
 */

import { linkFlow, insertFlow } from './toolbar.js';
import { applyBlockStyle, currentBlockStyle } from './academic.js';

// lucide paths — bar destinations reuse the rail's exact icons so the two
// chromes read as the same features, not different apps.
const I = {
  outline: '<line x1="3" y1="6" x2="13" y2="6"/><line x1="3" y1="12" x2="17" y2="12"/><line x1="3" y1="18" x2="11" y2="18"/>',
  find: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
  review: '<path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/>',
  eye: '<path d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0"/><circle cx="12" cy="12" r="3"/>',
  more: '<circle cx="5" cy="12" r="1.7" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.7" fill="currentColor" stroke="none"/><circle cx="19" cy="12" r="1.7" fill="currentColor" stroke="none"/>',
  references: '<path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1 0-5H20"/>',
  document: '<line x1="21" x2="14" y1="4" y2="4"/><line x1="10" x2="3" y1="4" y2="4"/><line x1="21" x2="12" y1="12" y2="12"/><line x1="8" x2="3" y1="12" y2="12"/><line x1="21" x2="16" y1="20" y2="20"/><line x1="12" x2="3" y1="20" y2="20"/><line x1="14" x2="14" y1="2" y2="6"/><line x1="8" x2="8" y1="10" y2="14"/><line x1="16" x2="16" y1="18" y2="22"/>',
  history: '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l4 2"/>',
  bold: '<path d="M6 12h9a4 4 0 0 1 0 8H7a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h7a4 4 0 0 1 0 8"/>',
  italic: '<line x1="19" x2="10" y1="4" y2="4"/><line x1="14" x2="5" y1="20" y2="20"/><line x1="15" x2="9" y1="4" y2="20"/>',
  underline: '<path d="M6 4v6a6 6 0 0 0 12 0V4"/><line x1="4" x2="20" y1="20" y2="20"/>',
  strike: '<path d="M16 4H9a3 3 0 0 0-2.83 4"/><path d="M14 12a4 4 0 0 1 0 8H6"/><line x1="4" x2="20" y1="12" y2="12"/>',
  hilite: '<path d="m9 11-6 6v3h9l3-3"/><path d="m22 12-4.6 4.6a2 2 0 0 1-2.8 0l-5.2-5.2a2 2 0 0 1 0-2.8L14 4"/>',
  code: '<polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/>',
  ul: '<line x1="8" x2="21" y1="6" y2="6"/><line x1="8" x2="21" y1="12" y2="12"/><line x1="8" x2="21" y1="18" y2="18"/><line x1="3" x2="3.01" y1="6" y2="6"/><line x1="3" x2="3.01" y1="12" y2="12"/><line x1="3" x2="3.01" y1="18" y2="18"/>',
  ol: '<line x1="10" x2="21" y1="6" y2="6"/><line x1="10" x2="21" y1="12" y2="12"/><line x1="10" x2="21" y1="18" y2="18"/><path d="M4 6h1v4"/><path d="M4 10h2"/><path d="M6 18H4c0-1 2-2 2-3s-1-1.5-2-1"/>',
  task: '<rect x="3" y="5" width="6" height="6" rx="1"/><path d="m3 17 2 2 4-4"/><line x1="13" x2="21" y1="6" y2="6"/><line x1="13" x2="21" y1="12" y2="12"/><line x1="13" x2="21" y1="18" y2="18"/>',
  link: '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>',
  plus: '<path d="M5 12h14"/><path d="M12 5v14"/>',
  undo: '<path d="M3 7v6h6"/><path d="M21 17a9 9 0 0 0-9-9 9 9 0 0 0-6 2.3L3 13"/>',
  redo: '<path d="M21 7v6h-6"/><path d="M3 17a9 9 0 0 1 9-9 9 9 0 0 1 6 2.3l3 2.7"/>',
  chevD: '<path d="m6 9 6 6 6-6"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/>',
  moon: '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>',
  auto: '<circle cx="12" cy="12" r="9"/><path d="M12 3a9 9 0 0 0 0 18Z" fill="currentColor" stroke="none"/>',
  type: '<polyline points="4 7 4 4 20 4 20 7"/><line x1="9" x2="15" y1="20" y2="20"/><line x1="12" x2="12" y1="4" y2="20"/>',
};

const icon = (html, k, size = 20) => html`<svg viewBox="0 0 24 24" width=${size} height=${size} fill="none"
  stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"
  dangerouslySetInnerHTML=${{ __html: I[k] || '' }} />`;

/**
 * Bottom bar — five destinations. `panel` mirrors the rail's panel state, so
 * flipping between narrow and wide keeps the same panel open in whichever
 * chrome renders next.
 */
export function createMobileBar({ html, panel, setPanel, paperOpen, onPaper, moreOpen, onMore, badge }) {
  const Tab = (k, label, on, onClick, b) => html`<button key=${k} class=${'mbar-tab' + (on ? ' on' : '')}
    aria-label=${label} onClick=${onClick}>
    ${icon(html, k)}<span>${label}</span>
    ${b ? html`<span class="rail-badge">${b > 99 ? '99+' : b}</span>` : null}
  </button>`;
  const toggle = (k) => () => setPanel(panel === k ? null : k);
  return html`<div class="mbar">
    ${Tab('outline', 'Outline', panel === 'outline', toggle('outline'))}
    ${Tab('find', 'Find', panel === 'find', toggle('find'))}
    ${Tab('review', 'Review', panel === 'review', toggle('review'), badge)}
    ${Tab('eye', 'Preview', paperOpen, onPaper)}
    ${Tab('more', 'More', moreOpen, onMore)}
  </div>`;
}

/**
 * Bottom sheet — half height by default; drag or tap the grab handle for
 * full height; drag down (or the backdrop, or ✕) closes. Holds one rail
 * panel's body unchanged, so the panels never fork per form factor.
 */
function MSheetImpl({ React, html, title, onClose, children }) {
  const { useState, useRef } = React;
  const [tall, setTall] = useState(false);
  const drag = useRef(null);
  const down = (e) => {
    if (e.target.closest('button')) return;
    drag.current = { y: e.clientY };
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch (_) {}
  };
  const up = (e) => {
    const d = drag.current; drag.current = null;
    if (!d) return;
    const dy = e.clientY - d.y;
    if (dy <= -36) setTall(true);
    else if (dy >= 36) { if (tall) setTall(false); else onClose(); }
    else if (Math.abs(dy) < 8) setTall(!tall);
  };
  return html`<div class="msheet-wrap" onClick=${(e) => { if (e.target === e.currentTarget) onClose(); }}>
    <div class=${'msheet' + (tall ? ' tall' : '')}>
      <div class="msheet-grabzone" onPointerDown=${down} onPointerUp=${up}>
        <div class="msheet-grab"></div>
        <div class="msheet-head">${title}<span class="spacer"></span>
          <button class="rp-x" title="Close" onClick=${onClose}>✕</button>
        </div>
      </div>
      <div class="msheet-body">${children}</div>
    </div>
  </div>`;
}
export function createMobileSheet(props) {
  return props.html`<${MSheetImpl} ...${props} />`;
}

/**
 * Format strip — replaces the bottom bar while the editor has focus (the
 * on-screen keyboard is up). The essentials of the toolbar, horizontally
 * scrollable; the pinned chevron gives the keyboard back. Buttons keep the
 * selection via the same mousedown-preventDefault the toolbar uses.
 */
export function createFormatStrip({ html, editor, onAa, onComment, getDocBlocks, onDismiss }) {
  const ch = () => editor.chain().focus();
  const B = (k, title, run, active, disabled) => html`<button class=${'tbb' + (active ? ' on' : '')}
    title=${title} disabled=${!!disabled} onMouseDown=${(e) => e.preventDefault()} onClick=${run}>${icon(html, k, 18)}</button>`;
  const Sep = () => html`<span class="tbsep"></span>`;
  return html`<div class="mstrip-wrap">
    <div class="mstrip">
      <button class="tbb mstrip-aa" title="Text style" onMouseDown=${(e) => e.preventDefault()} onClick=${onAa}>Aa</button>
      <${Sep} />
      ${B('bold', 'Bold', () => ch().toggleBold().run(), editor.isActive('bold'))}
      ${B('italic', 'Italic', () => ch().toggleItalic().run(), editor.isActive('italic'))}
      ${B('underline', 'Underline', () => ch().toggleUnderline().run(), editor.isActive('underline'))}
      ${B('strike', 'Strikethrough', () => ch().toggleStrike().run(), editor.isActive('strike'))}
      <${Sep} />
      ${B('ul', 'Bullet list', () => ch().toggleBulletList().run(), editor.isActive('bulletList'))}
      ${B('ol', 'Numbered list', () => ch().toggleOrderedList().run(), editor.isActive('orderedList'))}
      ${B('task', 'Task list', () => ch().toggleTaskList().run(), editor.isActive('taskList'))}
      <${Sep} />
      ${B('link', 'Link', (e) => linkFlow(editor, e.currentTarget), editor.isActive('link'))}
      ${onComment ? B('review', 'Comment', () => onComment(), false) : null}
      <button class="tbb" title="Insert" onMouseDown=${(e) => e.preventDefault()}
        onClick=${(e) => insertFlow(editor, e.currentTarget, onComment, getDocBlocks)}>${icon(html, 'plus', 18)}</button>
      <${Sep} />
      ${B('undo', 'Undo', () => ch().undo().run(), false, !editor.can().undo())}
      ${B('redo', 'Redo', () => ch().redo().run(), false, !editor.can().redo())}
    </div>
    <div class="mstrip-end">
      <button class="tbb" title="Hide the keyboard" onClick=${onDismiss}>${icon(html, 'chevD', 18)}</button>
    </div>
  </div>`;
}

/**
 * Text style sheet body (behind the strip's Aa) — the toolbar's block
 * dropdown, marks and lists as thumb-sized chips. Template-declared blocks
 * (Abstract, Quick Lab…) appear under their own label, exactly the set the
 * desktop dropdown offers.
 */
export function createStylePanel({ html, editor, getDocBlocks }) {
  const ch = () => editor.chain().focus();
  const bound = currentBlockStyle(editor);
  const isH = (l) => editor.isActive('heading', { level: l });
  const unbind = () => { if (bound) applyBlockStyle(editor, null); };
  const paras = [
    { k: 'p', label: 'Normal text', on: !bound && !isH(1) && !isH(2) && !isH(3) && !editor.isActive('blockquote') && !editor.isActive('codeBlock'), run: () => { unbind(); ch().setParagraph().run(); } },
    { k: 'h1', label: 'Heading 1', on: !bound && isH(1), run: () => { unbind(); ch().toggleHeading({ level: 1 }).run(); } },
    { k: 'h2', label: 'Heading 2', on: !bound && isH(2), run: () => { unbind(); ch().toggleHeading({ level: 2 }).run(); } },
    { k: 'h3', label: 'Heading 3', on: !bound && isH(3), run: () => { unbind(); ch().toggleHeading({ level: 3 }).run(); } },
    { k: 'quote', label: 'Quote', on: editor.isActive('blockquote'), run: () => ch().toggleBlockquote().run() },
    { k: 'codeblock', label: 'Code block', on: editor.isActive('codeBlock'), run: () => ch().toggleCodeBlock().run() },
  ];
  const docBlocks = (typeof getDocBlocks === 'function' ? getDocBlocks() : []) || [];
  const Chip = (c) => html`<button key=${c.k} class=${'mstyle-chip' + (c.on ? ' on' : '')}
    onMouseDown=${(e) => e.preventDefault()} onClick=${c.run}>${c.label}</button>`;
  const Ic = (k, title, run, active) => html`<button class=${'mstyle-ic' + (active ? ' on' : '')} title=${title}
    onMouseDown=${(e) => e.preventDefault()} onClick=${run}>${icon(html, k, 19)}</button>`;
  return html`<div>
    <div class="mstyle-lbl">Paragraph</div>
    <div class="mstyle-grid">${paras.map(Chip)}</div>
    ${docBlocks.length ? html`
      <div class="mstyle-lbl">This template</div>
      <div class="mstyle-grid">${docBlocks.map((b) => Chip({ k: 'blk:' + b.name, label: b.label, on: bound === b.name,
        run: () => applyBlockStyle(editor, b.name, b.label) }))}</div>` : null}
    <div class="mstyle-lbl">Format</div>
    <div class="mstyle-row">
      ${Ic('bold', 'Bold', () => ch().toggleBold().run(), editor.isActive('bold'))}
      ${Ic('italic', 'Italic', () => ch().toggleItalic().run(), editor.isActive('italic'))}
      ${Ic('underline', 'Underline', () => ch().toggleUnderline().run(), editor.isActive('underline'))}
      ${Ic('strike', 'Strikethrough', () => ch().toggleStrike().run(), editor.isActive('strike'))}
      ${Ic('hilite', 'Highlight', () => ch().toggleHighlight({ color: '#fff3a0' }).run(), editor.isActive('highlight'))}
      ${Ic('code', 'Inline code', () => ch().toggleCode().run(), editor.isActive('code'))}
    </div>
    <div class="mstyle-lbl">Lists</div>
    <div class="mstyle-row">
      ${Ic('ul', 'Bullet list', () => ch().toggleBulletList().run(), editor.isActive('bulletList'))}
      ${Ic('ol', 'Numbered list', () => ch().toggleOrderedList().run(), editor.isActive('orderedList'))}
      ${Ic('task', 'Task list', () => ch().toggleTaskList().run(), editor.isActive('taskList'))}
    </div>
    <div class="mstyle-hint">Type <code>/</code> in the text for blocks · <code>@</code> to cross-reference</div>
  </div>`;
}

/**
 * More sheet body — the rail panels that didn't earn a bar slot, plus what
 * the statusbar carried (theme, word count). Focus/Typewriter/Zen stay
 * desktop-only: they are about arranging a large screen around the text.
 */
export function createMorePanel({ html, items, openPanel, theme, onTheme, words }) {
  const THEME_NEXT = { system: 'light', light: 'dark', dark: 'system' };
  const THEME_ICON = { system: 'auto', light: 'sun', dark: 'moon' };
  const THEME_VAL = { system: 'Match system', light: 'Light', dark: 'Dark' };
  return html`<div>
    ${items.map((it) => html`<button key=${it.k} class="mrow" onClick=${() => openPanel(it.k)}>
      ${icon(html, it.k, 18)}<span>${it.title}</span>
    </button>`)}
    <div class="mrow-div"></div>
    <button class="mrow" title="Theme, click to change" onClick=${() => onTheme(THEME_NEXT[theme] || 'system')}>
      ${icon(html, THEME_ICON[theme] || 'auto', 18)}<span>Theme</span>
      <span class="mrow-val">${THEME_VAL[theme] || THEME_VAL.system}</span>
    </button>
    <div class="mrow" role="note">
      ${icon(html, 'type', 18)}<span>Words</span>
      <span class="mrow-val">${(words || 0).toLocaleString()}</span>
    </div>
  </div>`;
}
