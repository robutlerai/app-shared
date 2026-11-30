/**
 * Math UX — equation editing with a LIVE KaTeX preview (no more typing
 * blind), click-to-edit on existing math, and display-equation labels
 * (`$$…$$ {#eq:x}` in markdown) that feed the numbering walk.
 */
import { InlineMath, BlockMath } from '@tiptap/extension-mathematics';
import katex from 'katex';

/** BlockMath + a `label` attr with md round-trip: `$$…$$ {#eq:x}`. */
export const BlockMathLabeled = BlockMath.extend({
  addAttributes() {
    return {
      ...(this.parent ? this.parent() : {}),
      label: {
        default: null,
        parseHTML: (el) => el.getAttribute('data-eq-label') || null,
        renderHTML: (attrs) => (attrs.label ? { 'data-eq-label': attrs.label } : {}),
      },
    };
  },
  parseMarkdown: (t) => ({ type: 'blockMath', attrs: { latex: t.latex, label: t.label || null } }),
  renderMarkdown: (node) => {
    const a = node.attrs || {};
    return ['$$', a.latex || '', '$$' + (a.label ? ` {#eq:${a.label}}` : '')].join('\n');
  },
  markdownTokenizer: {
    name: 'blockMath',
    level: 'block',
    start: (t) => t.indexOf('$$'),
    tokenize: (t) => {
      const m = t.match(/^\$\$([^$]+)\$\$(?:[ \t]*\{#eq[:-]([A-Za-z0-9_-]+)\})?/);
      if (!m) return undefined;
      return { type: 'blockMath', raw: m[0], latex: m[1].trim(), label: m[2] || null };
    },
  },
});

export { InlineMath };

/* ---------------------------------------------------------- click hook --- */

// editor.js configures the math nodes with this handler at schema-build time
// (before any editor exists); app.js installs the actual popover opener.
let editHandler = null;
export function setMathEditHandler(fn) { editHandler = fn; }
export function mathClickHandler(node, pos) { if (editHandler) editHandler(node, pos); }

/* ------------------------------------------------------------- popover --- */

const escAttr = (s) => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');

/** Below-the-object placement (or above if it won't fit) — mirrors academic.js
 * so the equation dialog lands exactly like the figure/table one. */
function placePopover(pop, r) {
  const pad = 8, pw = pop.offsetWidth, ph = pop.offsetHeight;
  const left = Math.max(pad, Math.min(r.left, innerWidth - pw - pad));
  let top;
  if (r.bottom + pad + ph <= innerHeight - pad) top = r.bottom + pad;
  else if (r.top - pad - ph >= pad) top = r.top - pad - ph;
  else top = Math.max(pad, innerHeight - ph - pad);
  pop.style.left = left + 'px';
  pop.style.top = top + 'px';
}

const genEqLabel = () => 'eq' + Math.random().toString(36).slice(2, 6);

/**
 * The equation popover: textarea + live preview + error line + a Type select
 * (Inline / Display (numbered) / Display (not numbered)) + label. "Display
 * (numbered)" autogenerates a label; clearing that label drops to "not
 * numbered". `pos`/`node` given → edit mode.
 */
export function openMathPopover({ editor, anchor, node = null, pos = null }) {
  document.querySelectorAll('.math-pop').forEach((el) => el.remove());
  const editing = node != null && pos != null;
  // mode: 'inline' | 'display-num' (labelled → numbered) | 'display-unnum'
  let mode = editing
    ? (node.type.name === 'inlineMath' ? 'inline' : (node.attrs.label ? 'display-num' : 'display-unnum'))
    : 'display-num';
  let label = (editing && node.attrs.label) || '';
  const initialTex = editing ? node.attrs.latex || '' : '';

  const pop = document.createElement('div');
  pop.className = 'ui-pop math-pop';
  pop.innerHTML = `
    <div class="ui-pop-title">${editing ? 'Edit equation' : 'Equation'}</div>
    <label class="ui-field"><span>LaTeX</span>
      <textarea class="math-tex" spellcheck="false" placeholder="a^2 + b^2 = c^2">${escAttr(initialTex)}</textarea></label>
    <div class="math-preview"></div>
    <div class="math-error" hidden></div>
    <div class="dsp-row"><span>Type</span>
      <select class="dsp-sel" name="kind">
        <option value="inline">Inline</option>
        <option value="display-num">Display (numbered)</option>
        <option value="display-unnum">Display (not numbered)</option>
      </select></div>
    <label class="ui-field math-label-field"><span>Label (for @eq:… references)</span>
      <input class="math-label" autocomplete="off" spellcheck="false" placeholder="eq:…" /></label>
    <div class="ui-pop-actions">
      ${editing ? '<button class="ui-btn danger" data-act="delete">Delete</button>' : ''}
      <span class="spacer"></span>
      <button class="ui-btn" data-act="cancel">Cancel</button>
      <button class="ui-btn primary" data-act="ok">${editing ? 'Save' : 'Insert'}</button>
    </div>`;
  document.body.appendChild(pop);
  // same below-the-object placement as the figure/table options dialog
  const r = anchor && anchor.getBoundingClientRect ? anchor.getBoundingClientRect()
    : { left: (anchor && anchor.left) || innerWidth / 2 - 160, right: (anchor && anchor.left) || 0, top: (anchor && anchor.top) || 120, bottom: (anchor && anchor.bottom) || 130 };
  placePopover(pop, r);

  const tex = pop.querySelector('.math-tex');
  const preview = pop.querySelector('.math-preview');
  const errEl = pop.querySelector('.math-error');
  const labelIn = pop.querySelector('.math-label');
  const labelField = pop.querySelector('.math-label-field');
  const kindSel = pop.querySelector('[name="kind"]');
  labelIn.value = label;
  kindSel.value = mode;

  let closed = false;
  const close = () => { if (!closed) { closed = true; pop.remove(); document.removeEventListener('pointerdown', onDown, true); } };
  const onDown = (e) => { if (!pop.contains(e.target)) close(); };
  setTimeout(() => document.addEventListener('pointerdown', onDown, true), 20);

  const paint = () => {
    labelField.style.display = mode === 'display-num' ? '' : 'none';
    const dm = mode !== 'inline';
    const src = tex.value.trim();
    if (!src) { preview.innerHTML = '<span class="cite-note">Preview appears as you type.</span>'; errEl.hidden = true; return; }
    try {
      katex.render(src, preview, { displayMode: dm, throwOnError: true });
      errEl.hidden = true;
    } catch (e) {
      try { katex.render(src, preview, { displayMode: dm, throwOnError: false }); } catch (_) { preview.textContent = src; }
      errEl.hidden = false;
      errEl.textContent = String((e && e.message) || e).replace(/^KaTeX parse error:\s*/, '');
    }
  };
  // entering "numbered" with no label → autogenerate one
  const applyMode = () => {
    if (mode === 'display-num' && !labelIn.value.trim()) labelIn.value = genEqLabel();
    kindSel.value = mode;
    paint();
  };
  tex.addEventListener('input', paint);
  kindSel.addEventListener('change', () => { mode = kindSel.value; applyMode(); });
  // deleting the autogenerated label drops the equation to "not numbered"
  labelIn.addEventListener('input', () => {
    if (mode === 'display-num' && !labelIn.value.trim()) { mode = 'display-unnum'; kindSel.value = mode; paint(); }
  });

  const commit = () => {
    const latex = tex.value.trim();
    if (!latex) { close(); return; }
    const isBlock = mode !== 'inline';
    const lbl = mode === 'display-num' ? (labelIn.value.trim().replace(/^eq:/, '') || genEqLabel()) : null;
    if (editing) {
      const sameKind = (node.type.name === 'blockMath') === isBlock;
      const attrs = isBlock ? { latex, label: lbl } : { latex };
      if (sameKind) {
        editor.view.dispatch(editor.state.tr.setNodeMarkup(pos, undefined, attrs));
        editor.commands.focus();
      } else {
        // kind switched — replace the node
        const type = editor.schema.nodes[isBlock ? 'blockMath' : 'inlineMath'];
        editor.view.dispatch(editor.state.tr.replaceWith(pos, pos + node.nodeSize, type.create(attrs)));
        editor.commands.focus();
      }
    } else if (isBlock) {
      editor.chain().focus().insertContent({ type: 'blockMath', attrs: { latex, label: lbl } }).run();
    } else {
      editor.chain().focus().insertInlineMath({ latex }).run();
    }
    close();
  };
  pop.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Escape') close();
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey || e.target === labelIn)) { e.preventDefault(); commit(); }
  });
  pop.querySelector('[data-act="ok"]').addEventListener('click', commit);
  pop.querySelector('[data-act="cancel"]').addEventListener('click', close);
  const del = pop.querySelector('[data-act="delete"]');
  if (del) del.addEventListener('click', () => {
    editor.view.dispatch(editor.state.tr.delete(pos, pos + node.nodeSize));
    editor.commands.focus();
    close();
  });
  applyMode(); // autogenerate the label up-front for a new numbered equation
  setTimeout(() => tex.focus(), 10);
}
