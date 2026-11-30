/**
 * Academic layer — Pandoc-convention figures, cross-references and citations:
 *
 *   ![Caption](src){#fig:label placement=top span=all}   figure with label
 *   @fig:label  @tbl:x  @eq:x  @sec:x                    cross-reference
 *   [@key] / [@key, p. 3] / [@a; @b]                     citation
 *   references: [ …CSL-JSON… ] in the YAML frontmatter    bibliography data
 *
 * Numbers are COMPUTED (never stored): `computeNumbering` walks the doc in
 * order; crossref/figure NodeViews render live numbers. The references
 * section is generated below the editor. Citation formatting ships two
 * built-in styles (numeric / author-year) — CSL-grade output comes from the
 * Typst paper mode.
 */
import { Node, Extension } from '@tiptap/core';
import { scrollDocTo } from './ui.js';
import { headingMarks, headingMarkRanges, calloutKindOf, calloutConfig, scopePrefix, withBlockMarker } from './schema.js';
import { Plugin, PluginKey } from 'prosemirror-state';
import { Decoration, DecorationSet } from 'prosemirror-view';

/* ------------------------------------------------------------- figure ---- */

const ATTR_RE = /\{#fig[:-]([A-Za-z0-9_-]+)((?:\s+[a-z]+=[^\s}]+)*)\}/;

export const Figure = Node.create({
  name: 'docFigure',
  group: 'block',
  atom: true,
  draggable: true,
  addAttributes() {
    return {
      src: { default: '' },
      caption: { default: '' },
      // A textbook figure is "Figure 1-2 / Salt Marsh Experiment / caption…":
      // the TITLE is its own line above the caption prose, so it is its own
      // attribute rather than a convention buried in the caption string.
      title: { default: '' },
      label: { default: null },
      placement: { default: null }, // top | bottom | page (float intent)
      span: { default: null },      // all → full-width in multi-col layouts
      width: { default: null },     // 60% | 8cm | … (column-relative or absolute)
      // span=edge art: the band's depth, and the colour of the field it sits
      // on (a textbook runs a tinted zone behind a plate, bleeding off the page)
      height: { default: null },
      tint: { default: null },
      // dissolve the plate's inner edge into the paper over this distance
      fade: { default: null },
      // below (default) | above | margin
      captionPos: { default: null },
    };
  },
  // Serialize EVERY attr onto the <figure> element and read them back: the
  // clipboard's HTML flavor is what a cross-document paste parses, and
  // without getAttrs a copied figure lost its src/label/width/placement
  // (attribute defaults read the figure element, where src never lived).
  // External <figure><img> markup still yields a usable figure via the
  // img/figcaption fallbacks.
  parseHTML() {
    return [{
      tag: 'figure[data-doc-figure]',
      getAttrs: (el) => {
        const img = el.querySelector('img');
        const cap = el.querySelector('figcaption');
        return {
          src: el.getAttribute('data-src') || (img && img.getAttribute('src')) || '',
          caption: el.getAttribute('data-caption') ?? ((cap && cap.textContent) || ''),
          title: el.getAttribute('data-title') || '',
          label: el.getAttribute('data-label') || null,
          placement: el.getAttribute('data-placement') || null,
          span: el.getAttribute('data-span') || null,
          width: el.getAttribute('data-width') || null,
          height: el.getAttribute('data-height') || null,
          tint: el.getAttribute('data-tint') || null,
          fade: el.getAttribute('data-fade') || null,
          captionPos: el.getAttribute('data-caption-pos') || null,
        };
      },
    }];
  },
  renderHTML({ node }) {
    const a = node.attrs;
    const attrs = { 'data-doc-figure': '', 'data-label': a.label || '', 'data-src': a.src || '', 'data-caption': a.caption || '' };
    if (a.title) attrs['data-title'] = a.title;
    if (a.placement) attrs['data-placement'] = a.placement;
    if (a.span) attrs['data-span'] = a.span;
    if (a.width) attrs['data-width'] = a.width;
    if (a.height) attrs['data-height'] = a.height;
    if (a.tint) attrs['data-tint'] = a.tint;
    if (a.fade) attrs['data-fade'] = a.fade;
    if (a.captionPos) attrs['data-caption-pos'] = a.captionPos;
    return ['figure', attrs,
      ['img', { src: a.src, alt: a.caption }],
      ['figcaption', {}, a.caption || ''],
    ];
  },
  addNodeView() {
    return ({ node, editor, getPos }) => {
      const dom = document.createElement('figure');
      dom.dataset.docFigure = '';
      const img = document.createElement('img');
      const cap = document.createElement('figcaption');
      const num = document.createElement('b');
      const ttl = document.createElement('b');
      ttl.className = 'fig-title';
      const captext = document.createElement('span');
      cap.append(num, ttl, captext);
      dom.append(img, cap);
      const render = (n) => {
        const src = n.attrs.src || '';
        if (src.startsWith('content://')) {
          // content:// is not a fetchable scheme — assigning it to a live img
          // src fires a dead-on-arrival load (CSP-violation noise in the logs)
          // and clobbers the blob URL the resolver swapped in on every node
          // update. Stash the ref instead; installContentImgResolver swaps it.
          if (img.dataset.contentSrc !== src) {
            img.dataset.contentSrc = src;
            img.removeAttribute('src');
          }
        } else {
          delete img.dataset.contentSrc;
          if (img.getAttribute('src') !== src) img.src = src;
        }
        const numbering = editor.storage.docNumbering || {};
        const no = n.attrs.label && numbering['fig:' + n.attrs.label];
        // The word in front of the number is per document kind. A patent numbers its
        // views "FIG. n" (37 CFR 1.84(u)) and has no figure captions at all, the views
        // being described under "Brief description of the drawings" - so the label
        // rendered here IS the view number and must read exactly as the prose and the
        // cross-references do. Printing "Figure 1." there instead put a second, differently
        // spelled label under a drawing that already carried its own.
        num.textContent = figureNumLabel(editor, no);
        // "Figure 1-2" / "Salt Marsh Experiment" / caption — the title is its
        // own line, as a textbook prints it
        ttl.textContent = n.attrs.title || '';
        ttl.style.display = n.attrs.title ? '' : 'none';
        captext.textContent = n.attrs.caption || '';
        // caption line shows iff there's a caption, a title OR a number
        cap.style.display = (n.attrs.caption || n.attrs.title || n.attrs.label) ? '' : 'none';
        dom.dataset.label = n.attrs.label || '';
        img.style.width = /^\d+(\.\d+)?(%|cm|mm|in|pt|px)$/.test(n.attrs.width || '') ? n.attrs.width : '';
      };
      render(node);
      dom.addEventListener('dblclick', (e) => {
        if (!editor.isEditable) return;
        e.preventDefault();
        openFigureOptions({ editor, getPos, anchor: dom, exchange: window.__docsExchange });
      });
      dom.title = 'Double-click for options · or the ⋮⋮ block menu';
      return { dom, update: (n) => { if (n.type.name !== 'docFigure') return false; render(n); return true; } };
    };
  },
  // ---- markdown: ![caption](src){#fig:label placement=top} ----
  markdownTokenizer: {
    name: 'docFigure',
    level: 'block',
    start(src) { const m = src.match(/!\[/); return m ? m.index : -1; },
    tokenize(src) {
      // values may be QUOTED, so a title with spaces survives the round trip
      const m = /^!\[([^\]]*)\]\(([^)\s]+)\)\{#fig[:-]([A-Za-z0-9_-]+)((?:\s+[a-z]+=(?:"[^"]*"|[^\s}]+))*)\}/.exec(src);
      if (!m) return undefined;
      const opts = {};
      const ATTR = /([a-z]+)=(?:"([^"]*)"|([^\s}]+))/g;
      let a;
      while ((a = ATTR.exec(m[4] || ''))) opts[a[1]] = a[2] !== undefined ? a[2] : a[3];
      return {
        type: 'docFigure', raw: m[0], caption: m[1], src: m[2], label: m[3], title: opts.title || '',
        placement: opts.placement || null, span: opts.span || null, width: opts.width || null,
        height: opts.height || null, tint: opts.tint || null, fade: opts.fade || null,
        captionPos: opts.caption || null,
      };
    },
  },
  parseMarkdown(token) {
    return { type: 'docFigure', attrs: { src: token.src, caption: token.caption, title: token.title || '', label: token.label, placement: token.placement, span: token.span, width: token.width, height: token.height, tint: token.tint, fade: token.fade, captionPos: token.captionPos } };
  },
  renderMarkdown(node) {
    const a = node.attrs || {};
    let attrs = `{#fig:${a.label || 'fig'}`;
    if (a.title) attrs += ` title="${String(a.title).replace(/"/g, '')}"`;
    if (a.placement) attrs += ` placement=${a.placement}`;
    if (a.span) attrs += ` span=${a.span}`;
    if (a.width) attrs += ` width=${a.width}`;
    if (a.height) attrs += ` height=${a.height}`;
    if (a.tint) attrs += ` tint=${a.tint}`;
    if (a.fade) attrs += ` fade=${a.fade}`;
    if (a.captionPos) attrs += ` caption=${a.captionPos}`;
    attrs += '}';
    return `![${a.caption || ''}](${a.src})${attrs}\n\n`;
  },
});

/* ----------------------------------------------------- figure options ---- */

const escA = (s) => String(s || '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

/** Place a popover BELOW its anchor object (or above if it won't fit) — never
 * overlapping the object, and identical wherever it's opened from (the object
 * bar's ✎, a double-click, the ⋮⋮ menu). Left-aligns to the object. */
/* --------------------------------------------------------- page break ---- */
// `\pagebreak` on its own line — a first-class sheet break. Editor shows a
// dashed rule with a chip (selectable, deletable); the Typst export emits
// #pagebreak(); the browser-print path breaks via CSS (.docs-pagebreak).
export const PageBreak = Node.create({
  name: 'pageBreak',
  group: 'block',
  atom: true,
  selectable: true,
  parseHTML() { return [{ tag: 'div[data-page-break]' }]; },
  renderHTML() {
    return ['div', { 'data-page-break': '', class: 'docs-pagebreak' },
      ['span', { class: 'docs-pagebreak-chip' }, 'page break']];
  },
  markdownTokenizer: {
    name: 'pageBreak',
    level: 'block',
    start(src) { return src.indexOf('\\pagebreak'); },
    tokenize(src) {
      const m = /^\\pagebreak[ \t]*(?:\n+|$)/.exec(src);
      if (!m) return undefined;
      return { type: 'pageBreak', raw: m[0] };
    },
  },
  parseMarkdown() { return { type: 'pageBreak' }; },
  renderMarkdown() { return '\\pagebreak\n\n'; },
});

export function placePopover(pop, r) {
  const pad = 8, pw = pop.offsetWidth, ph = pop.offsetHeight;
  const left = Math.max(pad, Math.min(r.left, innerWidth - pw - pad));
  let top;
  if (r.bottom + pad + ph <= innerHeight - pad) top = r.bottom + pad;       // below the object
  else if (r.top - pad - ph >= pad) top = r.top - pad - ph;                 // above the object
  else top = Math.max(pad, innerHeight - ph - pad);                         // last resort
  pop.style.left = left + 'px';
  pop.style.top = top + 'px';
}

/**
 * The one options form shared by figures, tables and (a sibling of) equations:
 * caption, label (@ref), placement (top/bottom/own-page) and full-width span.
 * Pure UI — reads `values`, calls `onSave(next)` with the new attrs. `showWidth`
 * adds the figure-only Width field. Keeps all three objects visually identical.
 */
function buildOptionsPopover({ anchor, title, ref, showWidth, hideFloat, hideCaption, values, onSave, extraRows, extraSave, extraAction, noFocus, onReady }) {
  document.querySelectorAll('.fig-pop').forEach((el) => el.remove());
  const a = values || {};
  const pop = document.createElement('div');
  pop.className = 'ui-pop fig-pop';
  pop.innerHTML = `
    <div class="ui-pop-title">${title}</div>
    ${hideCaption || ref !== 'fig' ? '' : `<label class="ui-field"><span>Title (the bold line above the caption)</span><input name="title" value="${escA(a.title)}" autocomplete="off" /></label>`}
    ${hideCaption ? '' : `<label class="ui-field"><span>Caption${ref === 'fig' ? ' (empty = no caption)' : ''}</span><input name="caption" value="${escA(a.caption)}" autocomplete="off" /></label>
    <label class="ui-field"><span>Label (for @${ref}:… references)</span><input name="label" value="${escA(a.label)}" autocomplete="off" spellcheck="false" /></label>`}
    ${showWidth ? `<label class="ui-field"><span>Width (60% of column · 8cm · empty = default)</span>
      <input name="width" value="${escA(a.width)}" autocomplete="off" spellcheck="false" placeholder="90%" /></label>` : ''}
    ${extraRows || ''}
    ${hideFloat ? '' : `<div class="dsp-row"><span>Place</span>
      <select class="dsp-sel" name="placement">
        <option value="">auto</option>
        <option value="top"${a.placement === 'top' ? ' selected' : ''}>top of page</option>
        <option value="bottom"${a.placement === 'bottom' ? ' selected' : ''}>bottom of page</option>
        <option value="page"${a.placement === 'page' ? ' selected' : ''}>own page</option>
        <option value="margin"${a.placement === 'margin' ? ' selected' : ''}>in the margin</option>
      </select></div>
    <div class="dsp-row"><span>Span</span>
      <select class="dsp-sel" name="span">
        <option value="">column</option>
        <option value="all"${a.span === 'all' ? ' selected' : ''}>both columns</option>
        <option value="wide"${a.span === 'wide' ? ' selected' : ''}>text + margin</option>
      </select></div>`}
    <div class="ui-pop-actions">
      ${extraAction ? `<button class="ui-btn" data-act="extra" style="color:var(--accent,#9747ff)">${escA(extraAction.label)}</button>` : ''}
      <span class="spacer"></span>
      <button class="ui-btn" data-act="cancel">Cancel</button>
      <button class="ui-btn primary" data-act="save">Save</button></div>`;
  document.body.appendChild(pop);
  placePopover(pop, anchor.getBoundingClientRect());
  if (onReady) { try { onReady(pop); } catch (_) {} }
  let closed = false;
  const close = () => { if (!closed) { closed = true; pop.remove(); document.removeEventListener('pointerdown', onDown, true); } };
  const onDown = (e) => { if (!pop.contains(e.target)) close(); };
  setTimeout(() => document.addEventListener('pointerdown', onDown, true), 20);
  const save = () => {
    const placeEl = pop.querySelector('[name="placement"]');
    const spanEl = pop.querySelector('[name="span"]');
    const capEl = pop.querySelector('[name="caption"]'), labEl = pop.querySelector('[name="label"]');
    const next = {
      placement: placeEl ? (placeEl.value || null) : null,
      span: spanEl ? (spanEl.value || null) : null,
    };
    if (capEl) next.caption = capEl.value;
    const titleEl = pop.querySelector('[name="title"]');
    if (titleEl) next.title = titleEl.value;
    if (labEl) next.label = labEl.value.trim().replace(new RegExp('^' + ref + '[:-]'), '') || null;
    const widthEl = pop.querySelector('[name="width"]');
    if (widthEl) { const w = widthEl.value.trim(); next.width = /^\d+(\.\d+)?(%|cm|mm|in|pt|px)$/.test(w) ? w : null; }
    if (extraSave) { try { Object.assign(next, extraSave(pop) || {}); } catch (_) {} }
    onSave(next);
    close();
  };
  pop.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Escape') close(); if (e.key === 'Enter' && e.target.tagName === 'INPUT') save(); });
  pop.querySelector('[data-act="save"]').addEventListener('click', save);
  pop.querySelector('[data-act="cancel"]').addEventListener('click', close);
  const extraBtn = pop.querySelector('[data-act="extra"]');
  if (extraBtn && extraAction) extraBtn.addEventListener('click', () => { close(); try { extraAction.onClick(); } catch (_) {} });
  // noFocus: opened as a side-effect (table-body dblclick) — the caret must
  // stay where the user is working; the popup's inputs focus on click.
  if (!noFocus) setTimeout(() => { const i = pop.querySelector('input'); if (i) { i.focus(); i.select(); } }, 10);
}

export function openFigureOptions({ editor, getPos, anchor, exchange }) {
  if (typeof getPos !== 'function') return;
  const pos = getPos();
  const node = editor.state.doc.nodeAt(pos);
  if (!node || node.type.name !== 'docFigure') return;
  // ADR-0028 provenance section — shown only for figures that came in through
  // the exchange rail. Mirrors the design-element popover's source + update
  // mode, plus a REVISION picker over the bakes this figure has had (the
  // document's own history holds them all).
  const lbl = node.attrs.label || '';
  const info = exchange && lbl ? exchange.info(lbl) : null;
  let extraRows = '';
  if (info && info.source) {
    const t = info.source.title || info.source.selector?.id || 'source';
    const when = info.source.version && info.source.version.at
      ? new Date(info.source.version.at).toLocaleString() : '';
    extraRows += `<div class="dsp-row" style="opacity:.85"><span>Source</span>`
      + `<code style="font:11px ui-monospace,monospace;color:var(--accent,#9747ff)">${escA(info.source.app || 'app')} · ${escA(t)}</code></div>`;
    // The door BACK to the drawing. Provenance told you where the artwork came
    // from but gave you no way to reach it, so the only route to a fix was to
    // find the design by hand. Opens the source document in whichever app
    // handles it; the figure updates on the next refresh from that app.
    if (info.source.contentId) {
      extraRows += `<div class="dsp-row"><span>Artwork</span>`
        + `<button type="button" class="ui-btn" name="xopen" data-cid="${escA(info.source.contentId)}">Edit in ${escA(info.source.app || 'source app')}</button></div>`;
    }
    extraRows += `<div class="dsp-row"><span>Updates</span><select class="dsp-sel" name="xfrozen">`
      + `<option value="0"${info.frozen ? '' : ' selected'}>Allowed</option>`
      + `<option value="1"${info.frozen ? ' selected' : ''}>Locked to this revision</option>`
      + `</select></div>`;
    extraRows += `<div class="dsp-row"><span>Revision</span><select class="dsp-sel" name="xrev">`
      + `<option value="">Current${when ? ' · ' + escA(when) : ''}</option>`
      + `<option value="" disabled>loading earlier revisions…</option>`
      + `</select></div>`;
  }
  buildOptionsPopover({
    anchor, title: 'Figure', ref: 'fig', showWidth: true, values: node.attrs,
    extraRows,
    extraSave: (pop) => {
      const fz = pop.querySelector('[name="xfrozen"]');
      if (fz && exchange && lbl) exchange.setFrozen(lbl, fz.value === '1');
      const rv = pop.querySelector('[name="xrev"]');
      if (rv && rv.value && rv.value !== '__load' && exchange && lbl) exchange.revert(lbl, Number(rv.value));
      return {};
    },
    onReady: (pop) => {
      // "Edit in …" opens the source document in whatever app handles its mime
      // (/w/<id> → resolveContentHandler), so it needs no library grant: the
      // figure already carries the id it was baked from.
      const ob = pop && pop.querySelector('[name="xopen"]');
      if (ob) {
        ob.addEventListener('click', (ev) => {
          ev.preventDefault();
          const cid = ob.getAttribute('data-cid');
          if (!cid) return;
          try { window.host.ui.openLink('/w/' + encodeURIComponent(cid)); } catch (_) { /* host absent */ }
        });
      }
      // Auto-populate: the revision list comes from THIS document's own
      // history (every paste/refresh landed a revision carrying that bake), so
      // no source app has to be open — and there is nothing for the user to
      // click. Async so the popover paints immediately.
      const rv = pop && pop.querySelector('[name="xrev"]');
      if (!rv || !exchange || !lbl) return;
      void (async () => {
        let list = null;
        try { list = await exchange.versions(lbl); } catch (_) { /* keep 'Current' */ }
        if (!rv.isConnected) return;
        rv.querySelectorAll('option[disabled]').forEach((o) => o.remove());
        const bakes = (list && list.bakes) || [];
        for (const b of bakes) {
          const o = document.createElement('option');
          o.value = String(b.version);
          o.textContent = `rev ${b.version}${b.label ? ' · ' + b.label : ''}${b.createdAt ? ' · ' + new Date(b.createdAt).toLocaleDateString() : ''}`;
          rv.appendChild(o);
        }
        if (!bakes.length) {
          const o = document.createElement('option');
          o.value = ''; o.disabled = true;
          o.textContent = (list && list.error) ? String(list.error) : 'no earlier revisions yet';
          rv.appendChild(o);
        }
      })();
    },
    onSave: (next) => editor.chain().command(({ tr }) => {
      const n = tr.doc.nodeAt(pos);
      if (!n) return false;
      tr.setNodeMarkup(pos, undefined, { ...n.attrs, ...next });
      return true;
    }).run(),
  });
}

/**
 * Options dialog for a DESIGN element (designRef / designTable / designFigure) — the SAME popover chrome as
 * a native figure/table (caption · label · width · span) PLUS an entity section: source, the 3-way update
 * mode (live-auto · live-manual · frozen) and, for inline value refs, a number format. This is what gives
 * inserted design elements parity with native objects.
 */
export function openDesignOptions({ editor, getPos, anchor }) {
  if (typeof getPos !== 'function') return;
  const pos = getPos();
  const node = editor.state.doc.nodeAt(pos);
  if (!node) return;
  const nm = node.type.name;
  if (nm !== 'designRef' && nm !== 'designTable' && nm !== 'designFigure') return;
  const a = node.attrs;
  const src = a.key || a.name || (a.kind ? (a.kind + (a.target ? ' · ' + a.target : '')) : '');
  const modeNow = a.mode || 'live';
  const srcRow = `<div class="dsp-row" style="opacity:.85"><span>Source</span><code style="font:11px ui-monospace,monospace;color:var(--accent,#9747ff)">${escA(src)}</code></div>`;
  const modeRow = `<div class="dsp-row"><span>Updates</span><select class="dsp-sel" name="dmode">
      <option value="live"${modeNow === 'live' ? ' selected' : ''}>Live · auto (tracks the design)</option>
      <option value="manual"${modeNow === 'manual' ? ' selected' : ''}>Live · manual (refresh on demand)</option>
      ${nm !== 'designRef' ? `<option value="frozen"${modeNow === 'frozen' ? ' selected' : ''}>Frozen (snapshot)</option>` : ''}
    </select></div>`;
  const fmtRow = nm === 'designRef' ? `<div class="dsp-row"><span>Format</span><select class="dsp-sel" name="dfmt">
      <option value="">auto</option><option value="pct1"${a.format === 'pct1' ? ' selected' : ''}>95.0%</option>
      <option value="fit2"${a.format === 'fit2' ? ' selected' : ''}>0.02 FIT</option><option value="sig3"${a.format === 'sig3' ? ' selected' : ''}>3 sig-figs</option></select></div>` : '';
  // P2 CROPS — a design FIGURE of a schematic/IC can pick a render style + value visibility + a crop region. These
  // make it a frozen styled/cropped snapshot (re-captured on save / region pick). Plain full-view figures stay live.
  const isFig = nm === 'designFigure', styleable = isFig && (a.kind === 'schematic' || a.kind === 'ic');
  const STY = (window.__eda && window.__eda.STYLES) || {};
  const styleRow = styleable ? `<div class="dsp-row"><span>Style</span><select class="dsp-sel" name="dstyle"><option value="">As shown</option>${Object.keys(STY).map((k) => `<option value="${k}"${a.style === k ? ' selected' : ''}>${escA(STY[k].label || k)}</option>`).join('')}</select></div>` : '';
  const valsRow = styleable ? `<div class="dsp-row"><span>Values</span><select class="dsp-sel" name="dshowvals"><option value="">As shown</option><option value="1"${a.showVals === true ? ' selected' : ''}>Show</option><option value="0"${a.showVals === false ? ' selected' : ''}>Hide</option></select></div>` : '';
  const cropRow = isFig ? `<div class="dsp-row"><span>Crop</span><select class="dsp-sel" name="dcrop"><option value="">${a.region ? 'Region (set)' : 'Full view'}</option>${a.region ? '<option value="full">Clear → full view</option>' : ''}</select></div>` : '';
  buildOptionsPopover({
    anchor,
    title: nm === 'designFigure' ? 'Design figure' : nm === 'designTable' ? 'Design table' : 'Live value',
    ref: nm === 'designTable' ? 'tbl' : 'fig',
    showWidth: nm === 'designFigure',
    hideCaption: nm === 'designRef',
    hideFloat: nm !== 'designFigure',
    values: a,
    extraRows: srcRow + modeRow + fmtRow + styleRow + valsRow + cropRow,
    extraAction: nm === 'designTable'
      // Unlink a design table → a plain, editable native markdown table (drops the live link; the table data stays).
      ? { label: 'Unlink → editable table', onClick: () => { try { window.__eda._unlinkDesignTable(editor, pos); } catch (_) {} } }
      : isFig ? { label: a.region ? 'Re-crop region…' : 'Set crop region…', onClick: () => { try { window.__eda._figurePickRegion(editor, pos); } catch (_) {} } } : null,
    extraSave: (pop) => { const o = {}; const m = pop.querySelector('[name="dmode"]'); if (m) o.mode = m.value; const f = pop.querySelector('[name="dfmt"]'); if (f) o.format = f.value || null; const st = pop.querySelector('[name="dstyle"]'); if (st) o.style = st.value || null; const sv = pop.querySelector('[name="dshowvals"]'); if (sv) o.showVals = sv.value === '' ? null : sv.value === '1'; const cr = pop.querySelector('[name="dcrop"]'); if (cr && cr.value === 'full') o.region = null; return o; },
    onSave: (next) => {
      editor.chain().command(({ tr }) => { const n = tr.doc.nodeAt(pos); if (!n) return false; tr.setNodeMarkup(pos, undefined, { ...n.attrs, ...next }); return true; }).run();
      // a styled/cropped figure is a frozen snapshot → re-capture so the style/value/region change actually shows.
      if (isFig) { const n2 = editor.state.doc.nodeAt(pos), b = n2 && n2.attrs; if (b && (b.style || b.showVals != null || b.region)) { try { window.__eda._recaptureDesignFigure(editor, pos); } catch (_) {} } }
    },
  });
}

/** The table that a caption belongs to is its immediate previous sibling. */
export function tablePosForCaption(editor, capPos) {
  const $cap = editor.state.doc.resolve(capPos);
  const before = $cap.nodeBefore;
  return before && before.type.name === 'table' ? capPos - before.nodeSize : null;
}

/** Position of the table the selection is currently inside (or null). */
export function currentTablePos(editor) {
  const { $from } = editor.state.selection;
  for (let d = $from.depth; d > 0; d--) if ($from.node(d).type.name === 'table') return $from.before(d);
  return null;
}

/** Delete a table AND the caption that belongs to it (no orphan captions). */
export function deleteTableAt(editor, tablePos) {
  const tbl = editor.state.doc.nodeAt(tablePos);
  if (!tbl || tbl.type.name !== 'table') return false;
  let end = tablePos + tbl.nodeSize;
  const cap = editor.state.doc.nodeAt(end);
  if (cap && cap.type.name === 'tableCaption') end += cap.nodeSize;
  editor.chain().focus().command(({ tr }) => { tr.delete(tablePos, end); return true; }).run();
  return true;
}

/**
 * Double-click a block equation → its options dialog (single click just selects
 * it, which surfaces the object bar). Figures/captions get the same from their
 * own NodeView dblclick listeners; this covers blockMath, whose NodeView is
 * owned by @tiptap/extension-mathematics.
 */
export const ObjectDblClick = Extension.create({
  name: 'objectDblClick',
  addProseMirrorPlugins() {
    const editor = this.editor;
    return [new Plugin({
      key: new PluginKey('objectDblClick'),
      props: {
        handleDoubleClickOn(view, pos, node, nodePos) {
          if (!editor.isEditable || !node) return false;
          if (node.type.name === 'blockMath') {
            const dom = view.nodeDOM(nodePos);
            import('./math.js').then((m) => m.openMathPopover({ editor, node, pos: nodePos, anchor: dom }));
            return true;
          }
          if (node.type.name === 'table') {
            // Double-click the table body still surfaces the options popup, but
            // WITHOUT claiming the event or focus: returning false lets the
            // native word double-click select the word under the cursor, and
            // noFocus keeps the caret in the cell (the popup's inputs focus on
            // click). Stealing focus here made word-selection in tables
            // impossible.
            openTableOptions({ editor, tablePos: nodePos, anchor: view.nodeDOM(nodePos), noFocus: true });
            return false;
          }
          return false;
        },
      },
    })];
  },
});

/**
 * Table + caption behave as ONE object: this finds the caption that follows the
 * table at `tablePos` and edits it — or CREATES one on save (so there's never a
 * second caption and the table never sprouts an independent menu). Reachable
 * from the table object bubble, the ⋮⋮ menu, the table-bar and caption dblclick.
 */
export function openTableOptions({ editor, tablePos, anchor, noFocus }) {
  const table = editor.state.doc.nodeAt(tablePos);
  if (!table || table.type.name !== 'table') return;
  const capPos = tablePos + table.nodeSize;
  const capNode = editor.state.doc.nodeAt(capPos);
  const hasCap = capNode && capNode.type.name === 'tableCaption';
  buildOptionsPopover({
    anchor, title: 'Table', ref: 'tbl', showWidth: false, noFocus,
    values: hasCap ? capNode.attrs : { caption: '', label: null, placement: null, span: null },
    onSave: (next) => editor.chain().command(({ tr }) => {
      const tbl = tr.doc.nodeAt(tablePos);
      if (!tbl || tbl.type.name !== 'table') return false;
      const cp = tablePos + tbl.nodeSize;
      const cn = tr.doc.nodeAt(cp);
      if (cn && cn.type.name === 'tableCaption') {
        tr.setNodeMarkup(cp, undefined, { ...cn.attrs, ...next });
      } else if (next.caption || next.label || next.placement || next.span) {
        // first caption — auto-label like figures so it numbers cleanly
        const label = next.label || ('tbl' + Math.random().toString(36).slice(2, 6));
        tr.insert(cp, editor.schema.nodes.tableCaption.create({ ...next, label }));
      }
      return true;
    }).run(),
  });
}

/* ------------------------------------------------------- table caption --- */

/**
 * Pandoc-convention table caption: a `: Caption {#tbl:label}` line directly
 * AFTER a table. Numbering binds the label to the most recent table in the
 * walk; exports wrap the preceding table in #figure / \begin{table}.
 */
export const TableCaption = Node.create({
  name: 'tableCaption',
  group: 'block',
  atom: true,
  selectable: false, // the caption belongs to its table — never an object on its own
  addAttributes() {
    return {
      caption: { default: '' },
      label: { default: null },
      placement: { default: null }, // top | bottom | page (float intent)
      span: { default: null },      // all → full-width in multi-col layouts
    };
  },
  parseHTML() { return [{ tag: 'div[data-tbl-caption]' }]; },
  renderHTML({ node }) {
    return ['div', { 'data-tbl-caption': '', 'data-label': node.attrs.label || '' }, node.attrs.caption || ''];
  },
  addNodeView() {
    return ({ node, editor, getPos }) => {
      const dom = document.createElement('div');
      dom.dataset.tblCaption = '';
      dom.className = 'tbl-caption';
      const num = document.createElement('b');
      const captext = document.createElement('span');
      dom.append(num, captext);
      const render = (n) => {
        const numbering = editor.storage.docNumbering || {};
        const no = n.attrs.label && numbering['tbl:' + n.attrs.label];
        num.textContent = no ? `Table ${no}. ` : '';
        captext.textContent = n.attrs.caption || '';
        dom.style.display = (n.attrs.caption || n.attrs.label) ? '' : 'none';
        dom.dataset.label = n.attrs.label || '';
      };
      render(node);
      dom.title = 'Double-click for caption, label & placement · or the ⋮⋮ block menu';
      // the caption belongs to its table — clicking it selects the table so the
      // table bar appears (and double-click still opens the options dialog)
      dom.addEventListener('click', (e) => {
        if (!editor.isEditable || typeof getPos !== 'function') return;
        const tablePos = tablePosForCaption(editor, getPos());
        if (tablePos != null) editor.chain().setNodeSelection(tablePos).run();
      });
      dom.addEventListener('dblclick', (e) => {
        if (!editor.isEditable || typeof getPos !== 'function') return;
        e.preventDefault();
        const tablePos = tablePosForCaption(editor, getPos());
        if (tablePos != null) openTableOptions({ editor, tablePos, anchor: dom });
      });
      return { dom, update: (n) => { if (n.type.name !== 'tableCaption') return false; render(n); return true; } };
    };
  },
  markdownTokenizer: {
    name: 'tableCaption',
    level: 'block',
    start(src) { const m = src.match(/^:[ \t]/m); return m ? m.index : -1; },
    tokenize(src) {
      const m = /^:[ \t]+(.*?)[ \t]*\{#tbl[:-]([A-Za-z0-9_-]+)((?:\s+[a-z]+=[^\s}]+)*)\}[ \t]*(?:\n+|$)/.exec(src);
      if (!m) return undefined;
      const opts = {};
      for (const kv of (m[3] || '').trim().split(/\s+/).filter(Boolean)) { const [k, v] = kv.split('='); opts[k] = v; }
      return { type: 'tableCaption', raw: m[0], caption: m[1], label: m[2], placement: opts.placement || null, span: opts.span || null };
    },
  },
  parseMarkdown(token) {
    return { type: 'tableCaption', attrs: { caption: token.caption, label: token.label, placement: token.placement || null, span: token.span || null } };
  },
  renderMarkdown(node) {
    const a = node.attrs || {};
    let attrs = `{#tbl:${a.label || 'tbl'}`;
    if (a.placement) attrs += ` placement=${a.placement}`;
    if (a.span) attrs += ` span=${a.span}`;
    attrs += '}';
    return `: ${a.caption || ''} ${attrs}\n\n`;
  },
});

/**
 * Listing caption — same Pandoc convention as tables, for fenced CODE blocks:
 * a `: Caption {#lst:label}` line directly AFTER a code fence. Numbers as
 * "Listing N"; export wraps the preceding code block in a Typst #figure(raw).
 */
export const CodeCaption = Node.create({
  name: 'codeCaption',
  group: 'block',
  atom: true,
  selectable: false, // the caption belongs to its listing
  addAttributes() { return { caption: { default: '' }, label: { default: null } }; },
  parseHTML() { return [{ tag: 'div[data-lst-caption]' }]; },
  renderHTML({ node }) {
    return ['div', { 'data-lst-caption': '', 'data-label': node.attrs.label || '' }, node.attrs.caption || ''];
  },
  addNodeView() {
    return ({ node, editor, getPos }) => {
      const dom = document.createElement('div');
      dom.dataset.lstCaption = '';
      dom.className = 'lst-caption';
      const num = document.createElement('b');
      const captext = document.createElement('span');
      dom.append(num, captext);
      const render = (n) => {
        const numbering = editor.storage.docNumbering || {};
        const no = n.attrs.label && numbering['lst:' + n.attrs.label];
        num.textContent = no ? `Listing ${no}. ` : '';
        captext.textContent = n.attrs.caption || '';
        dom.style.display = (n.attrs.caption || n.attrs.label) ? '' : 'none';
        dom.dataset.label = n.attrs.label || '';
      };
      render(node);
      dom.title = 'Double-click to edit the listing caption & label';
      dom.addEventListener('dblclick', (e) => {
        if (!editor.isEditable || typeof getPos !== 'function') return;
        e.preventDefault();
        const codePos = codePosForCaption(editor, getPos());
        if (codePos != null) openListingCaption({ editor, getPos: () => codePos, anchor: dom });
      });
      return { dom, update: (n) => { if (n.type.name !== 'codeCaption') return false; render(n); return true; } };
    };
  },
  markdownTokenizer: {
    name: 'codeCaption',
    level: 'block',
    start(src) { const m = src.match(/^:[ \t]/m); return m ? m.index : -1; },
    tokenize(src) {
      const m = /^:[ \t]+(.*?)[ \t]*\{#lst[:-]([A-Za-z0-9_-]+)\}[ \t]*(?:\n+|$)/.exec(src);
      if (!m) return undefined;
      return { type: 'codeCaption', raw: m[0], caption: m[1], label: m[2] };
    },
  },
  parseMarkdown(token) { return { type: 'codeCaption', attrs: { caption: token.caption, label: token.label } }; },
  renderMarkdown(node) {
    const a = node.attrs || {};
    return `: ${a.caption || ''} {#lst:${a.label || 'lst'}}\n\n`;
  },
});

/** The code block a listing caption belongs to is its immediate previous sibling. */
export function codePosForCaption(editor, capPos) {
  const $cap = editor.state.doc.resolve(capPos);
  const before = $cap.nodeBefore;
  return before && before.type.name === 'codeBlock' ? capPos - before.nodeSize : null;
}

/**
 * Add or edit the caption of the code block at `getPos()`. Opens the shared
 * caption/label popover; on save, updates an existing trailing codeCaption or
 * inserts a new one right after the code block.
 */
export function openListingCaption({ editor, getPos, anchor }) {
  if (typeof getPos !== 'function') return;
  const pos = getPos();
  const code = editor.state.doc.nodeAt(pos);
  if (!code || code.type.name !== 'codeBlock') return;
  const afterPos = pos + code.nodeSize;
  const existing = editor.state.doc.nodeAt(afterPos);
  const hasCap = existing && existing.type.name === 'codeCaption';
  buildOptionsPopover({
    anchor, title: 'Listing', ref: 'lst', showWidth: false, hideFloat: true,
    values: hasCap ? existing.attrs : { caption: '', label: null },
    onSave: (next) => editor.chain().command(({ tr }) => {
      const attrs = { caption: next.caption || '', label: next.label || null };
      const cp = pos + (tr.doc.nodeAt(pos) || code).nodeSize;
      const cn = tr.doc.nodeAt(cp);
      if (cn && cn.type.name === 'codeCaption') tr.setNodeMarkup(cp, undefined, attrs);
      else tr.insert(cp, editor.schema.nodes.codeCaption.create(attrs));
      return true;
    }).focus().run(),
  });
}

/* ----------------------------------------------------------- crossref ---- */

/** Slug a heading's text → a stable-ish `sec:` label so EVERY section is
 *  referenceable (@sec:slug) and listable in the @ menu — no literal {#sec:}
 *  label required. An explicit {#sec:label} still wins (and survives renames). */
export const slugifySection = (s) =>
  String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'section';

/** A heading's display title with its {#sec:label} / {-} markers stripped. */
const sectionTitle = (raw) => headingMarks(raw).title;

/** The open-kind-set @ref tokenizer (exported for tests). Builtin kinds accept
 *  Quarto's dash separator; custom registry kinds are colon-only so colon-less
 *  prose handles (@author, emails) never tokenize. */
export const CROSSREF_TOKENIZER = {
  name: 'crossRef',
  level: 'inline',
  start(src) { const m = src.match(/@(?:[a-z][a-z0-9-]*:[A-Za-z0-9_-]|(?:fig|tbl|eq|sec|lst)-[A-Za-z0-9_-])/); return m ? m.index : -1; },
  tokenize(src) {
    // Quarto writes @fig-label; our canonical form is @fig:label —
    // accept both FOR THE BUILTIN KINDS, normalizing the separator to a colon.
    const m = /^@((?:fig|tbl|eq|sec|lst))[:-]([A-Za-z0-9_-]+)/.exec(src);
    if (m) return { type: 'crossRef', raw: m[0], target: m[1] + ':' + m[2] };
    // Custom numbering-domain kinds (claim, req, ...): any @kind:label
    // tokenizes - unknown kinds render as the visible unresolved chip
    // rather than vanishing into prose.
    const g = /^@([a-z][a-z0-9-]*):([A-Za-z0-9_-]+)/.exec(src);
    if (g) return { type: 'crossRef', raw: g[0], target: g[1] + ':' + g[2] };
    return undefined;
  },
};

export const CrossRef = Node.create({
  name: 'crossRef',
  group: 'inline',
  inline: true,
  atom: true,
  addAttributes() { return { target: { default: '' } }; }, // e.g. "fig:perf"
  parseHTML() { return [{ tag: 'span[data-crossref]' }]; },
  renderHTML({ node }) { return ['span', { 'data-crossref': node.attrs.target }, `@${node.attrs.target}`]; },
  addNodeView() {
    return ({ node, editor }) => {
      const dom = document.createElement('span');
      dom.className = 'crossref';
      let cur = node;
      const render = (n) => {
        cur = n;
        const numbering = editor.storage.docNumbering || {};
        const no = numbering[n.attrs.target];
        const kind = (n.attrs.target || '').split(':')[0];
        const word = crossrefWord(editor, kind);
        dom.textContent = no ? `${word} ${no}` : `@${n.attrs.target}`;
        dom.classList.toggle('unresolved', !no);
        dom.dataset.target = n.attrs.target;
      };
      render(node);
      // navigate by walking the DOC (DOM attrs don't exist for eq/sec targets)
      dom.addEventListener('click', () => {
        const target = (cur.attrs.target || '');
        const sep = target.indexOf(':');
        const kind = target.slice(0, sep);
        const label = target.slice(sep + 1);
        let pos = null;
        editor.state.doc.descendants((n, p) => {
          if (pos != null) return false;
          if (kind === 'fig' && n.type.name === 'docFigure' && n.attrs.label === label) pos = p;
          else if (kind === 'tbl' && n.type.name === 'tableCaption' && n.attrs.label === label) pos = p;
          else if (kind === 'lst' && n.type.name === 'codeCaption' && n.attrs.label === label) pos = p;
          else if (kind === 'eq' && n.type.name === 'blockMath' && n.attrs.label === label) pos = p;
          else if (kind === 'sec' && n.type.name === 'heading') {
            const hm = headingMarks(n.textContent || '');
            if (hm.label === label || slugifySection(hm.title) === label) pos = p;
          }
          return true;
        });
        if (pos == null) return;
        try {
          const el = editor.view.nodeDOM(pos);
          const node2 = el && el.nodeType === 1 ? el : (el && el.parentElement);
          if (node2) {
            scrollDocTo(node2);
            node2.classList.add('xref-flash');
            setTimeout(() => node2.classList.remove('xref-flash'), 2200);
          }
        } catch (_) {}
      });
      return { dom, update: (n) => { if (n.type.name !== 'crossRef') return false; render(n); return true; } };
    };
  },
  markdownTokenizer: CROSSREF_TOKENIZER,
  parseMarkdown(token) { return { type: 'crossRef', attrs: { target: token.target } }; },
  renderMarkdown(node) { return `@${node.attrs.target}`; },
});

/* ----------------------------------------------------------- citation ---- */

/**
 * Pandoc citations, both shapes:
 *   parenthetical  [see @doe14, p. 3; @smith20]   mode 'p'
 *   narrative      @doe14 [p. 3]                  mode 'n'
 * keys: [{ key, prefix, locator }] — locator is free text (incl. any suffix).
 */
const CITE_KEY_RE = /^[A-Za-z][A-Za-z0-9_-]*$/;

/** "see @doe14, p. 3" → { key, prefix, locator } | null. */
function parseCiteSegment(seg) {
  const m = /^(.*?)@([A-Za-z][A-Za-z0-9_-]*)\s*(?:,\s*(.*))?$/.exec(seg.trim());
  if (!m || !CITE_KEY_RE.test(m[2])) return null;
  return { key: m[2], prefix: m[1].trim() || null, locator: (m[3] || '').trim() || null };
}

export const Citation = Node.create({
  name: 'citation',
  group: 'inline',
  inline: true,
  atom: true,
  addAttributes() {
    return {
      keys: { default: [] },  // [{ key, prefix, locator }]
      mode: { default: 'p' }, // 'p' parenthetical | 'n' narrative
    };
  },
  parseHTML() { return [{ tag: 'span[data-citation]' }]; },
  renderHTML({ node }) {
    const raw = (node.attrs.keys || []).map((k) => '@' + k.key + (k.locator ? ', ' + k.locator : '')).join('; ');
    return ['span', { 'data-citation': '' }, `[${raw}]`];
  },
  addNodeView() {
    return ({ node, editor, getPos }) => {
      const dom = document.createElement('span');
      dom.className = 'citation';
      let cur = node;
      const render = (n) => {
        cur = n;
        const fmt = editor.storage.docCitations; // set by app: (keys, mode) => string
        const valid = editor.storage.docCiteValid; // set by app: (keys) => bool
        dom.dataset.keys = JSON.stringify(n.attrs.keys || []);
        dom.dataset.mode = n.attrs.mode || 'p';
        dom.textContent = fmt ? fmt(n.attrs.keys || [], n.attrs.mode) : '[' + (n.attrs.keys || []).map((k) => '@' + k.key).join('; ') + ']';
        dom.classList.toggle('unresolved', !!valid && !valid(n.attrs.keys || []));
      };
      render(node);
      dom.title = 'Click to edit this citation';
      dom.addEventListener('click', () => {
        const hook = editor.storage.docCitationEdit; // set by citations.js
        if (hook && typeof getPos === 'function') hook(getPos(), cur, dom);
      });
      return { dom, update: (n) => { if (n.type.name !== 'citation') return false; render(n); return true; } };
    };
  },
  markdownTokenizer: {
    name: 'citation',
    level: 'inline',
    start(src) {
      const a = src.search(/\[[^\]]*@[A-Za-z]/);
      const b = src.search(/@[A-Za-z]/);
      if (a === -1) return b;
      return b === -1 ? a : Math.min(a, b);
    },
    tokenize(src) {
      // parenthetical — but never a markdown link's [text](url)
      let m = /^\[([^\]]*@[A-Za-z][^\]]*)\](?!\()/.exec(src);
      if (m) {
        const keys = m[1].split(';').map(parseCiteSegment).filter(Boolean);
        if (keys.length && keys.length === m[1].split(';').length) {
          return { type: 'citation', raw: m[0], keys, mode: 'p' };
        }
      }
      // narrative @key [locator] — excludes crossref prefixes; the dot
      // lookahead rejects email/domain shapes (@example.com), and the colon
      // lookahead leaves EVERY @kind:label to the crossref tokenizer (the
      // numbering-domain registry is open, so the kind set is not enumerable
      // here; a citation key is never followed by a colon). The (?![A-Za-z0-9_-])
      // guard forces the key MAXIMAL first - without it the engine backtracks
      // past the lookaheads (@claim:base would cite key "clai", @example.com
      // key "exampl").
      m = /^@(?!(?:fig|tbl|eq|sec|lst)[:-])([A-Za-z][A-Za-z0-9_-]*)(?![A-Za-z0-9_-])(?!\.[A-Za-z])(?!:[A-Za-z0-9_])(?:[ \t]\[([^\]]+)\])?/.exec(src);
      if (m) {
        return { type: 'citation', raw: m[0], keys: [{ key: m[1], prefix: null, locator: m[2] || null }], mode: 'n' };
      }
      return undefined;
    },
  },
  parseMarkdown(token) { return { type: 'citation', attrs: { keys: token.keys, mode: token.mode || 'p' } }; },
  renderMarkdown(node) {
    const keys = node.attrs.keys || [];
    if (node.attrs.mode === 'n' && keys.length) {
      const k = keys[0];
      return `@${k.key}${k.locator ? ` [${k.locator}]` : ''}`;
    }
    const raw = keys.map((k) => `${k.prefix ? k.prefix + ' ' : ''}@${k.key}${k.locator ? ', ' + k.locator : ''}`).join('; ');
    return `[${raw}]`;
  },
});

/* ----------------------------------------------------------- numbering --- */

/**
 * Walk the doc in order → { 'fig:label': 1, 'tbl:label': 1, 'eq:label': 2,
 * 'sec:label': '2.1', __citeOrder: [keys…] }. Stored on editor.storage so
 * NodeViews read live numbers; call after transactions (cheap walk).
 */
/** The shallowest heading level present (so a doc that starts at H2 still
 * numbers its top sections 1, 2, 3 — not 0.1, 0.2). 1 when there are none. */
export function headingMinLevel(doc) {
  let min = 0;
  doc.descendants((n) => { if (n.type.name === 'heading') min = min ? Math.min(min, n.attrs.level) : n.attrs.level; return true; });
  return min || 1;
}

/**
 * Front matter typed as markdown must number the way the TYPESET output does,
 * on BOTH editor paths (computeNumbering feeds @refs and the outline;
 * HeadingNumber paints the visible chips). One walk, two callers — a second
 * private counter is exactly how the numbers diverged before (editor showed
 * "2 Authors / 3 Abstract / 4 Markdown-native", the page showed CHAPTER 2).
 *
 * Skips: the promoted document title (solitary first heading at the
 * shallowest level, when no frontmatter title) and any top-level heading
 * whose text is a claimed front-matter section name. Returns
 * { titleNode, base, skip(node, lvl) }.
 */
export function frontMatterWalk(doc, storage) {
  const fmx = (storage && storage.docFrontMatter) || {};
  const names = fmx.names || null;
  // ONE rule: a leading `#` IS the title (see schema.docTitleFromDoc). No
  // solitary-level test, no frontmatter condition — the numbers must not
  // change meaning as the author types.
  const first = doc.firstChild;
  const titleNode = first && first.type.name === 'heading' && first.attrs.level === 1
    && (first.textContent || '').trim() ? first : null;
  let base;
  if (titleNode) {
    let min = 99;
    doc.forEach((n) => { if (n.type.name === 'heading' && n !== titleNode) min = Math.min(min, n.attrs.level); });
    base = min === 99 ? 1 : min;
  } else {
    base = headingMinLevel(doc);
  }
  const blockNames = fmx.blockNames || null;
  const labelMatch = fmx.labelMatch !== false;
  // claimed = this heading feeds a template block. The marker binds at ANY
  // level; a heading whose text IS the block's name binds when name matching
  // is on. MUST mirror schema.extractFrontMatter exactly, or the editor's
  // numbers drift from the typeset page.
  const claimed = (node) => {
    const marks = headingMarks(node.textContent || '');
    if (marks.block) return !!(blockNames && blockNames.has(marks.block));
    if (!labelMatch || !names) return false;
    return names.has(marks.title.trim().toLowerCase());
  };
  const skip = (node, lvl) => {
    if (node === titleNode) return true;
    if (lvl < 1) return false;
    return claimed(node);
  };
  // Claimed-section position ranges: everything inside them stays OUT of
  // numbering (the typeset extracts those sections, so a figure there must
  // not consume an editor number the paper never shows).
  const skipRanges = [];
  // nothing claimable → nothing to range over (and fake test docs have no
  // forEach — the old code skipped them via the same nothing-claimable path)
  if ((names || blockNames) && typeof doc.forEach === 'function') {
    let open = null;
    let openLvl = 0;
    let pos = 0;
    doc.forEach((n) => {
      const isHead = n.type.name === 'heading';
      const lvl = isHead ? n.attrs.level : 0;
      // a claimed section runs to the next heading at its level or shallower,
      // or to a `:::` terminator (which belongs to the section)
      if (open != null && isHead && lvl <= openLvl) { skipRanges.push([open, pos]); open = null; }
      if (open != null && isTerminatorNode(n)) { skipRanges.push([open, pos + n.nodeSize]); open = null; }
      else if (open == null && isHead && n !== titleNode && claimed(n)) { open = pos; openLvl = lvl; }
      pos += n.nodeSize;
    });
    if (open != null) skipRanges.push([open, pos]);
  }
  const inSkipRange = (pos) => skipRanges.some(([a, b]) => pos >= a && pos < b);
  return { titleNode, base, skip, inSkipRange };
}

/** The resolved format the editor mirrors (template switch keeps it fresh). */
const fmtOf = (editor) => (editor && editor.storage && editor.storage.docFrontMatter && editor.storage.docFrontMatter.format) || {};

export function computeNumbering(editor) {
  const counters = { fig: 0, tbl: 0, eq: 0, lst: 0 };
  const domains = editor.storage.docNumberingDomains || {};
  const domainKinds = Object.keys(domains).filter((k) => !BUILTIN_NUM_KINDS.has(k));
  const secStack = [];
  // Per-chapter counters ("Figure 1-2"). The editor MUST apply the same rule
  // as the typeset page: the chip a writer sees while editing and the number
  // the PDF prints are the same claim, and a divergence here is the exact bug
  // the numbering registry exists to prevent.
  const fmt = fmtOf(editor);
  const scopeOf = (kind) => ((domains[kind] && domains[kind].scope) || 'document');
  const scoped = (kind, n) => {
    const scope = scopeOf(kind);
    if (scope === 'document') return n;
    const prefix = scopePrefix(secStack, scope, fmt);
    if (!prefix) return n;
    const d = domains[kind] || {};
    const sep = d.scopeSeparator != null ? String(d.scopeSeparator) : '-';
    return prefix + sep + n;
  };
  // a scoped counter restarts inside each chapter, so the reset has to happen
  // as the walk crosses the heading that owns the scope
  const resetScoped = (lvl) => {
    for (const kind of ['fig', 'tbl', 'eq', 'lst']) {
      const scope = scopeOf(kind);
      if (scope === 'document') continue;
      if ((scope === 'section' ? 2 : 1) === lvl) {
        const st = domains[kind] && typeof domains[kind].start === 'number' ? Math.round(domains[kind].start) : 1;
        counters[kind] = st - 1;
      }
    }
  };
  const fw = frontMatterWalk(editor.state.doc, editor.storage);
  const baseLvl = fw.base;
  const map = {};
  const citeOrder = [];
  const sections = []; // [{ slug, title, number }] for the @ menu
  const objects = []; // [{ target, kind, number, caption }] labeled figs/tbls/lsts/eqs for the @ menu
  const addObj = (kind, label, number, caption) => objects.push({ target: kind + ':' + label, kind, number, caption: caption || '' });
  editor.state.doc.descendants((node, pos) => {
    if (fw.inSkipRange && fw.inSkipRange(pos)) return false; // front matter: never numbered
    if (node.type.name === 'docFigure' || node.type.name === 'designFigure') {
      // numbered iff it has a caption OR a label; nothing → unnumbered. Design figures share the Figure sequence.
      if (node.attrs.caption || node.attrs.label) {
        counters.fig++;
        const no = scoped('fig', counters.fig);
        if (node.attrs.label) { map['fig:' + node.attrs.label] = no; addObj('fig', node.attrs.label, no, node.attrs.caption); }
      }
    } else if (node.type.name === 'tableCaption' || node.type.name === 'designTable') {
      // the table is numbered through its caption (caption OR label present). Design tables share the Table sequence.
      if (node.attrs.caption || node.attrs.label) {
        counters.tbl++;
        const no = scoped('tbl', counters.tbl);
        if (node.attrs.label) { map['tbl:' + node.attrs.label] = no; addObj('tbl', node.attrs.label, no, node.attrs.caption); }
      }
    } else if (node.type.name === 'codeCaption') {
      // the listing is numbered through its caption (caption OR label present)
      if (node.attrs.caption || node.attrs.label) {
        counters.lst++;
        const no = scoped('lst', counters.lst);
        if (node.attrs.label) { map['lst:' + node.attrs.label] = no; addObj('lst', node.attrs.label, no, node.attrs.caption); }
      }
    } else if (node.type.name === 'blockMath') {
      // display equations are numbered only when labelled
      if (node.attrs.label) {
        counters.eq++;
        const no = scoped('eq', counters.eq);
        map['eq:' + node.attrs.label] = no;
        addObj('eq', node.attrs.label, no, '');
      }
    } else if (node.type.name === 'footnoteRef') {
      counters.fn = (counters.fn || 0) + 1;
      if (node.attrs.id && map['fn:' + node.attrs.id] == null) map['fn:' + node.attrs.id] = counters.fn;
      else counters.fn--; // repeated ref to the same note keeps its number
    } else if (node.type.name === 'heading') {
      const lvl = node.attrs.level - baseLvl + 1; // depth relative to the top heading
      if (fw.skip(node, lvl)) return; // title / front matter: consumes no number
      const hm = headingMarks(node.textContent || '');
      // a heading that OPENS A BOX is consumed by every renderer, so it must
      // take no section number here either — otherwise the chip a writer sees
      // and the number the page prints are one apart for the rest of the doc
      const fmm = editor.storage.docFrontMatter || {};
      if (calloutKindOf(hm, fmm.callouts || {}, { labelMatch: fmm.labelMatch !== false })) return;
      const runIn = Number((fmtOf(editor) || {})['headings.runInFrom']) || 0;
      if (runIn > 0 && lvl >= runIn) return; // a run-in opens a paragraph, unnumbered
      if (hm.unnumbered) {
        // still referenceable by @sec: — it just resolves to its title
        const t = hm.title;
        let sl = hm.label || slugifySection(t);
        if (!hm.label) { let s2 = sl, i = 2; while (sections.some((x) => x.slug === s2)) s2 = sl + '-' + i++; sl = s2; }
        sections.push({ slug: sl, title: t || 'Section', number: '' });
        return;
      }
      if (lvl >= 1) {
        while (secStack.length < lvl) secStack.push(0);
        secStack.length = lvl;
        secStack[lvl - 1] = (secStack[lvl - 1] || 0) + 1;
        resetScoped(lvl);
        const number = secStack.join('.');
        const explicit = hm.label;
        const title = hm.title;
        // explicit {#sec:label} wins; otherwise auto-slug the title so every
        // heading is referenceable + appears in the @ menu (by its title).
        let slug = explicit || slugifySection(title);
        if (!explicit) { let s = slug, i = 2; while (sections.some((x) => x.slug === s)) s = slug + '-' + i++; slug = s; }
        map['sec:' + slug] = number;
        sections.push({ slug, title: title || ('Section ' + number), number });
      }
    } else if (node.type.name === 'citation') {
      for (const k of node.attrs.keys || []) if (!citeOrder.includes(k.key)) citeOrder.push(k.key);
    } else if (node.type.name === 'paragraph' && domainKinds.length) {
      // custom numbering domains (frontmatter/template `numbering:` registry):
      // a paragraph carrying literal "{#kind:label}" - the same convention
      // headings use for {#sec:label} - is a member of that domain; its number
      // is its position among members. One membership per paragraph per kind.
      const text = node.textContent || '';
      if (text.indexOf('{#') >= 0) {
        const seen = new Set();
        let dm; DOMAIN_ANCHOR_RE.lastIndex = 0;
        while ((dm = DOMAIN_ANCHOR_RE.exec(text))) {
          const kind = dm[1];
          if (!domainKinds.includes(kind) || seen.has(kind)) continue;
          seen.add(kind);
          counters[kind] = (counters[kind] || 0) + 1;
          map[kind + ':' + dm[2]] = counters[kind];
          addObj(kind, dm[2], counters[kind], text.replace(DOMAIN_ANCHOR_RE, '').trim().slice(0, 80));
        }
      }
    }
    return true;
  });
  map.__citeOrder = citeOrder;
  editor.storage.docNumbering = map;
  editor.storage.docSections = sections;
  editor.storage.docObjects = objects;
  return map;
}

/** PM-node form of schema.isBlockTerminator: a paragraph holding only ":::". */
const isTerminatorNode = (n) => n && n.type && n.type.name === 'paragraph' && (n.textContent || '').trim() === ':::';

const headNumKey = new PluginKey('docHeadingNumber');

/** Section numbers for the EDITOR view (the "Number headings" toggle adds
 * `data-number-sections`; docs.css renders `attr(data-secno)`). Numbered by
 * depth RELATIVE to the shallowest heading present — so a doc whose top
 * sections are H2 still reads 1, 1.1, 2 … rather than 0.1, 0.2. A node
 * decoration sets `data-secno`; computeNumbering uses the same rule for @sec. */
export const HeadingNumber = Extension.create({
  name: 'docHeadingNumber',
  addProseMirrorPlugins() {
    const ed = this.editor;
    const build = (doc) => {
      const fw = frontMatterWalk(doc, ed && ed.storage);
      const base = fw.base;
      const stack = [];
      const decos = [];
      doc.descendants((node, pos) => {
        // A claimed section's skip range OPENS at its own heading, so the
        // heading must be tested before the range or it is swallowed by it and
        // never marked (the mark rendered zero times until this was reordered).
        const heading = node.type.name === 'heading';
        if (!heading && fw.inSkipRange && fw.inSkipRange(pos)) return false; // inside front matter
        if (!heading) return true;
        const lvl = node.attrs.level - base + 1;
        if (lvl < 1) return true;
        if (fw.skip(node, lvl)) {
          // claimed front matter (## Abstract, ## Dedication): no number, and
          // marked so it reads as metadata rather than as a body section
          if (node !== fw.titleNode) decos.push(Decoration.node(pos, pos + node.nodeSize, { 'data-frontblock': '' }));
          return true;
        }
        if (fw.inSkipRange && fw.inSkipRange(pos)) return true; // a subhead inside front matter
        const hmarks = headingMarks(node.textContent || '');
        const fmm2 = (ed && ed.storage && ed.storage.docFrontMatter) || {};
        if (calloutKindOf(hmarks, fmm2.callouts || {}, { labelMatch: fmm2.labelMatch !== false })) return true;
        const runIn = Number((fmtOf(ed) || {})['headings.runInFrom']) || 0;
        if (runIn > 0 && lvl >= runIn) return true; // run-in: no number on the page either
        if (hmarks.unnumbered) return true; // {-}
        while (stack.length < lvl) stack.push(0);
        stack.length = lvl;
        stack[lvl - 1] = (stack[lvl - 1] || 0) + 1;
        decos.push(Decoration.node(pos, pos + node.nodeSize, { 'data-secno': stack.join('.') }));
        return true;
      });
      return DecorationSet.create(doc, decos);
    };
    return [new Plugin({
      key: headNumKey,
      state: {
        init: (_, { doc }) => build(doc),
        // a TEMPLATE switch changes which sections are front matter without
        // touching the doc — refreshHeadingNumbers() pokes a rebuild
        apply: (tr, old) => (tr.docChanged || tr.getMeta(headNumKey) ? build(tr.doc) : old),
      },
      props: { decorations(state) { return headNumKey.getState(state); } },
    })];
  },
});

/** Rebuild the visible heading chips after the resolved format changed.
 *  Call ONLY from the format-change path: dispatching from a transaction
 *  handler would loop. */
export function refreshHeadingNumbers(editor) {
  if (!editor || !editor.view) return;
  editor.view.dispatch(editor.state.tr.setMeta(headNumKey, 'rebuild'));
}


/* ------------------------------------------------------------- callouts --- */

const calloutKey = new PluginKey('docCallouts');

/**
 * The editor's view of a callout. A box is a MARKED SECTION (`{.quick-lab}` on
 * a heading, body until the next heading at that level or shallower), so there
 * is no node to style — the box is drawn with per-block decorations sharing
 * one palette, which is also why it survives collaborative editing untouched:
 * every peer derives it from the document plus their own template.
 *
 * ProseMirror has no decoration that wraps a RANGE of siblings, so the box is
 * built from a title block plus body blocks that share a fill and a rule, with
 * the first and last rounding the ends.
 */
export const CalloutDecorations = Extension.create({
  name: 'docCallouts',
  addKeyboardShortcuts() {
    return { Enter: () => calloutEnterEscape(this.editor) };
  },
  addProseMirrorPlugins() {
    const ed = this.editor;
    const build = (doc) => {
      const fmm = (ed && ed.storage && ed.storage.docFrontMatter) || {};
      const kinds = fmm.callouts || null;
      const lm = { labelMatch: fmm.labelMatch !== false };
      const decos = [];
      if (kinds && Object.keys(kinds).length) {
        const tops = [];
        doc.forEach((node, offset) => tops.push({ node, pos: offset }));
        for (let i = 0; i < tops.length; i++) {
          const { node, pos } = tops[i];
          if (node.type.name !== 'heading') continue;
          const marks = headingMarks(node.textContent || '');
          const kind = calloutKindOf(marks, kinds, lm);
          if (!kind) continue;
          const lvl = node.attrs.level || 1;
          let j = i + 1;
          let term = -1;
          while (j < tops.length) {
            if (tops[j].node.type.name === 'heading' && (tops[j].node.attrs.level || 1) <= lvl) break;
            if (isTerminatorNode(tops[j].node)) { term = j; j++; break; }
            j++;
          }
          const last = j - 1;
          decos.push(Decoration.node(pos, pos + node.nodeSize, {
            class: 'docs-callout docs-callout-title docs-callout-first' + (last === i ? ' docs-callout-last' : ''),
            'data-callout': kind,
          }));
          for (let k = i + 1; k < j; k++) {
            const end = k === term ? ' docs-callout-end' : '';
            decos.push(Decoration.node(tops[k].pos, tops[k].pos + tops[k].node.nodeSize, {
              class: 'docs-callout' + (k === last ? ' docs-callout-last' : '') + end,
              'data-callout': kind,
            }));
          }
          i = j - 1;
        }
      }
      return DecorationSet.create(doc, decos);
    };
    return [new Plugin({
      key: calloutKey,
      state: {
        init: (_, { doc }) => build(doc),
        // a TEMPLATE switch changes which kinds exist without touching the doc
        apply: (tr, old) => (tr.docChanged || tr.getMeta(calloutKey) ? build(tr.doc) : old),
      },
      props: { decorations(state) { return calloutKey.getState(state); } },
    })];
  },
});

/** Is this document position inside a callout body (before its end)? */
function calloutRangeAt(editor, pos) {
  const fmm = (editor.storage && editor.storage.docFrontMatter) || {};
  const kinds = fmm.callouts || {};
  if (!Object.keys(kinds).length) return null;
  const lm = { labelMatch: fmm.labelMatch !== false };
  const tops = [];
  editor.state.doc.forEach((node, offset) => tops.push({ node, pos: offset }));
  for (let i = 0; i < tops.length; i++) {
    const { node, pos: p } = tops[i];
    if (node.type.name !== 'heading') continue;
    const kind = calloutKindOf(headingMarks(node.textContent || ''), kinds, lm);
    if (!kind) continue;
    const lvl = node.attrs.level || 1;
    let j = i + 1;
    while (j < tops.length) {
      if (tops[j].node.type.name === 'heading' && (tops[j].node.attrs.level || 1) <= lvl) break;
      if (isTerminatorNode(tops[j].node)) break;
      j++;
    }
    const from = p;
    const to = j < tops.length ? tops[j].pos : editor.state.doc.content.size;
    if (pos > from && pos <= to) return { from, to, kind };
    i = j - 1;
  }
  return null;
}

/**
 * Enter on an EMPTY paragraph inside a box closes the box: the paragraph
 * becomes the `:::` terminator and the caret lands on a fresh line outside.
 * This is the answer to "how do I leave the box" — the box otherwise runs to
 * the next heading, and Enter alone just added lines inside it (found live).
 */
export function calloutEnterEscape(editor) {
  const { selection } = editor.state;
  if (!selection.empty) return false;
  const $from = selection.$from;
  if ($from.parent.type.name !== 'paragraph' || $from.parent.content.size !== 0) return false;
  if (!calloutRangeAt(editor, $from.pos)) return false;
  return editor.chain()
    .insertContentAt($from.pos, ':::')
    .insertContentAt($from.pos + 4, { type: 'paragraph' })
    .setTextSelection($from.pos + 5)
    .run();
}

/**
 * The styles dropdown's write path: bind (or unbind) the heading at the caret
 * to a named block by editing its text — choosing "Abstract" in the toolbar
 * and typing `{:::abstract}` are the same edit, so the file stays plain.
 * A caret on a paragraph promotes it to a level-3 heading first (its text
 * becomes the box title); an empty paragraph gets the block's label.
 */
export function applyBlockStyle(editor, name, label) {
  const { $from } = editor.state.selection;
  let depth = $from.depth;
  while (depth > 0 && !['heading', 'paragraph'].includes($from.node(depth).type.name)) depth--;
  if (depth === 0) return false;
  const node = $from.node(depth);
  const start = $from.start(depth);
  const endPos = start + node.content.size;
  if (node.type.name === 'paragraph') {
    if (name == null) return false;
    const text = withBlockMarker((node.textContent || '').trim() || label || name, name);
    return editor.chain().focus()
      .setTextSelection({ from: start, to: endPos })
      .setHeading({ level: 3 })
      .insertContentAt({ from: start, to: endPos }, text)
      .run();
  }
  const next = withBlockMarker(node.textContent || '', name);
  const chain = editor.chain().focus();
  if (next === (node.textContent || '')) return true;
  if (node.content.size === 0) return chain.insertContentAt(start, next).run();
  return chain.insertContentAt({ from: start, to: endPos }, next).run();
}

/** The block the caret's heading binds to, for the dropdown's current value. */
export function currentBlockStyle(editor) {
  const fmm = (editor.storage && editor.storage.docFrontMatter) || {};
  const { $from } = editor.state.selection;
  for (let d = $from.depth; d > 0; d--) {
    const node = $from.node(d);
    if (node.type.name !== 'heading') continue;
    const marks = headingMarks(node.textContent || '');
    const kinds = fmm.callouts || {};
    const kind = calloutKindOf(marks, kinds, { labelMatch: fmm.labelMatch !== false });
    if (kind) return kind;
    if (marks.block) return marks.block; // a front-matter binding (abstract…)
    if (fmm.labelMatch !== false && fmm.names
      && fmm.names.has(marks.title.trim().toLowerCase())) {
      // bound by NAME: resolve the label back to its block name
      for (const b of fmm.blockLabels || []) {
        if (b.label.trim().toLowerCase() === marks.title.trim().toLowerCase()) return b.name;
      }
    }
    return '';
  }
  return '';
}

/** Repaint the boxes after the resolved format changed (template switch). */
export function refreshCallouts(editor) {
  if (!editor || !editor.view) return;
  editor.view.dispatch(editor.state.tr.setMeta(calloutKey, 'rebuild'));
}

/* ------------------------------------------------- patent ¶ numbering ---- */
// Editor-side [0001] markers for the patent template, using the SAME rule as
// the Typst export (description paragraphs only; suspended inside Claims /
// Abstract / Drawings) so the writer sees the numbers counsel will cite —
// rather than discovering them at export. Purely decorative: nothing is
// written into the document.
const paraNumKey = new PluginKey('docParaNumber');
/** Domain-member numbering in the EDITOR: a paragraph anchored into a custom
 *  numbering domain shows its derived number as a leading chip (claims: "1.")
 *  and its literal {#kind:label} anchor as a muted inline chip, so the anchor
 *  reads as addressing rather than prose. Numbers here MUST agree with
 *  computeNumbering and with the Typst export - all three walk members in
 *  document order. Same decoration pattern as ParaNumber below. */
export const DomainNumber = Extension.create({
  name: 'docDomainNumber',
  addProseMirrorPlugins() {
    const ext = this;
    const build = (doc) => {
      const editor = ext.editor;
      const domains = (editor && editor.storage && editor.storage.docNumberingDomains) || {};
      const kinds = Object.keys(domains).filter((k) => !BUILTIN_NUM_KINDS.has(k));
      if (!kinds.length) return DecorationSet.empty;
      const counters = {};
      const decos = [];
      doc.descendants((node, pos) => {
        if (node.type.name !== 'paragraph') return;
        const text = node.textContent || '';
        if (text.indexOf('{#') < 0) return;
        const seen = new Set();
        const nums = {};   // kind:label -> rendered number, for anchor placement
        let m; DOMAIN_ANCHOR_RE.lastIndex = 0;
        while ((m = DOMAIN_ANCHOR_RE.exec(text))) {
          const kind = m[1];
          if (!kinds.includes(kind) || seen.has(kind)) continue;
          seen.add(kind);
          counters[kind] = (counters[kind] || 0) + 1;
          const d = domains[kind];
          if (!d || !d.block) continue;
          const num = String(d.block).replace('n', String(counters[kind]));
          // numberAt 'head' (default) numbers the block; 'anchor' renders the
          // number where the anchor is written (widget beside the chip below).
          if (d.numberAt === 'anchor') nums[kind + ':' + m[2]] = num;
          else decos.push(Decoration.node(pos, pos + node.nodeSize, { 'data-domain-num': num }));
        }
        // Anchor chips need REAL document positions: textContent flattens inline
        // atoms (a crossRef occupies one position but contributes no characters),
        // so regex offsets over the joined text drift by one per atom - live
        // symptom: the chip on "{#claim:origin}" lost its closing brace once a
        // "claim 1" reference preceded it. Walk the text children instead.
        node.forEach((child, offset) => {
          if (!child.isText || !child.text || child.text.indexOf('{#') < 0) return;
          let cm; DOMAIN_ANCHOR_RE.lastIndex = 0;
          while ((cm = DOMAIN_ANCHOR_RE.exec(child.text))) {
            if (!kinds.includes(cm[1])) continue;
            const from = pos + 1 + offset + cm.index;
            const num = nums[cm[1] + ':' + cm[2]];
            if (num) {
              // anchor placement: show the number exactly where it will render,
              // and KEEP the chip visible - hiding it would make a mistyped
              // label uneditable and invisible.
              decos.push(Decoration.widget(from, () => {
                const el = document.createElement('span');
                el.className = 'doc-domain-num-inline';
                el.textContent = num;
                return el;
              }, { side: -1 }));
            }
            decos.push(Decoration.inline(from, from + cm[0].length, { class: 'doc-domain-anchor' }));
          }
        });
      });
      return DecorationSet.create(doc, decos);
    };
    return [new Plugin({
      key: new PluginKey('docDomainNumber'),
      state: {
        init: (_, { doc }) => build(doc),
        apply: (tr, old) => (tr.docChanged || tr.getMeta('domainNumbers') ? build(tr.doc) : old),
      },
      props: { decorations(state) { return this.getState(state); } },
    })];
  },
});

export const ParaNumber = Extension.create({
  name: 'docParaNumber',
  addProseMirrorPlugins() {
    const build = (doc) => {
      // opt-in per document; the flag is set from frontmatter by the app
      if (!document.documentElement.hasAttribute('data-para-numbers')) {
        return DecorationSet.empty;
      }
      let n = 0, suspended = false;
      const decos = [];
      doc.forEach((node, offset) => {
        if (node.type.name === 'heading') {
          if ((node.attrs.level || 1) <= 2) {
            suspended = /^(claims|abstract|drawings)$/i.test(node.textContent.trim());
          }
          return;
        }
        if (node.type.name !== 'paragraph' || suspended) return;
        if (!node.textContent.trim()) return;
        n += 1;
        decos.push(Decoration.node(offset, offset + node.nodeSize, {
          'data-pnum': '[' + String(n).padStart(4, '0') + ']',
        }));
      });
      return DecorationSet.create(doc, decos);
    };
    return [new Plugin({
      key: paraNumKey,
      state: {
        init: (_, { doc }) => build(doc),
        // rebuild on doc change AND on the app's template toggle (a meta tick)
        apply: (tr, old) => (tr.docChanged || tr.getMeta('paraNumbers') ? build(tr.doc) : old),
      },
      props: { decorations(state) { return paraNumKey.getState(state); } },
    })];
  },
});

/* ------------------------------------------------------------ bibtex ----- */

/** Minimal BibTeX → CSL-JSON-ish. Handles the common fields of common types. */
export function parseBibtex(text) {
  const out = [];
  const entryRe = /@(\w+)\s*\{\s*([^,\s]+)\s*,/g;
  let m;
  while ((m = entryRe.exec(text))) {
    const type = m[1].toLowerCase();
    const id = m[2];
    // body: balanced-brace scan from after the match
    let i = entryRe.lastIndex, depth = 1, body = '';
    while (i < text.length && depth > 0) {
      const c = text[i];
      if (c === '{') depth++;
      else if (c === '}') { depth--; if (!depth) break; }
      body += c; i++;
    }
    entryRe.lastIndex = i;
    const fields = {};
    const fieldRe = /(\w+)\s*=\s*(?:\{((?:[^{}]|\{[^{}]*\})*)\}|"([^"]*)"|(\d+))\s*,?/g;
    let fm2;
    while ((fm2 = fieldRe.exec(body))) {
      fields[fm2[1].toLowerCase()] = (fm2[2] ?? fm2[3] ?? fm2[4] ?? '').replace(/[{}]/g, '').replace(/\s+/g, ' ').trim();
    }
    const authors = (fields.author || '').split(/\s+and\s+/i).filter(Boolean).map((a) => {
      const comma = a.indexOf(',');
      if (comma !== -1) return { family: a.slice(0, comma).trim(), given: a.slice(comma + 1).trim() };
      const parts = a.trim().split(/\s+/);
      return { family: parts.pop() || '', given: parts.join(' ') };
    });
    const item = {
      id,
      type: { article: 'article-journal', inproceedings: 'paper-conference', book: 'book', misc: 'document', techreport: 'report', phdthesis: 'thesis' }[type] || 'document',
      title: fields.title || '',
      author: authors,
      issued: fields.year ? { 'date-parts': [[parseInt(fields.year, 10)]] } : undefined,
      'container-title': fields.journal || fields.booktitle || undefined,
      volume: fields.volume || undefined,
      page: fields.pages || undefined,
      DOI: fields.doi || undefined,
      URL: fields.url || undefined,
      publisher: fields.publisher || undefined,
    };
    Object.keys(item).forEach((k) => { if (item[k] === undefined) delete item[k]; });
    out.push(item);
  }
  return out;
}

/* ------------------------------------------------- citation formatting ---- */

const fam = (a) => (a && a[0] && a[0].family) || 'Anon';
const year = (r) => (r.issued && r.issued['date-parts'] && r.issued['date-parts'][0][0]) || 'n.d.';

/** In-editor approximations; Typst CSL is the camera-ready path. */
export function formatCitation(keys, refs, style, citeOrder, mode) {
  const byId = Object.fromEntries((refs || []).map((r) => [r.id, r]));
  const narrative = mode === 'n' && keys.length;
  if (style === 'author-year') {
    if (narrative) {
      const { key, locator } = keys[0];
      const r = byId[key];
      if (!r) return key + '?';
      return `${fam(r.author)} (${year(r)}${locator ? ', ' + locator : ''})`;
    }
    const parts = keys.map(({ key, prefix, locator }) => {
      const r = byId[key];
      if (!r) return key + '?';
      return `${prefix ? prefix + ' ' : ''}${fam(r.author)}, ${year(r)}${locator ? ', ' + locator : ''}`;
    });
    return `(${parts.join('; ')})`;
  }
  // numeric: order of first appearance in the doc
  const order = citeOrder || [];
  const no = (key) => { const i = order.indexOf(key); return i === -1 ? '?' : String(i + 1); };
  if (narrative) {
    const { key, locator } = keys[0];
    const r = byId[key];
    return `${r ? fam(r.author) : key} [${no(key)}${locator ? ', ' + locator : ''}]`;
  }
  // "; " only when a locator makes ", " ambiguous: [1, 2] vs [1, p. 3; 2]
  const parts = keys.map(({ key, locator }) => no(key) + (locator ? ', ' + locator : ''));
  return `[${parts.join(keys.some((k) => k.locator) ? '; ' : ', ')}]`;
}

/** The references list, ordered per style. Returns [{ no, r, text }]. */
export function formatReferences(refs, style, citeOrder) {
  const used = (citeOrder || []).map((id) => (refs || []).find((r) => r.id === id)).filter(Boolean);
  const rest = (refs || []).filter((r) => !(citeOrder || []).includes(r.id));
  const list = style === 'author-year'
    ? [...used, ...rest].sort((a, b) => fam(a.author).localeCompare(fam(b.author)))
    : [...used, ...rest];
  return list.map((r, i) => {
    const authors = (r.author || []).map((a) => `${a.family}${a.given ? ', ' + a.given[0] + '.' : ''}`).join(', ');
    const bits = [authors, `(${year(r)})`, r.title, r['container-title'], r.volume, r.page ? 'pp. ' + r.page : null, r.DOI ? 'doi:' + r.DOI : null]
      .filter(Boolean).join('. ').replace(/\.\./g, '.');
    return { no: i + 1, r, text: bits + '.' };
  });
}

/* ----------------------------------------------- numbering live-update ---- */

/**
 * NodeViews only re-render when THEIR node changes — numbers live outside the
 * nodes, so after recomputing we repaint crossref/citation/figure text
 * directly in the DOM (cheap, idempotent).
 */
/** Kinds the built-in academic machinery owns; frontmatter may override their
 *  presentation (word) but custom membership scanning skips them. Mirrors
 *  BUILTIN_KINDS in typst.js - the two passes must agree. */
const BUILTIN_NUM_KINDS = new Set(['fig', 'tbl', 'eq', 'sec', 'lst', 'fn']);
/** Literal-text domain anchor {#kind:label}; same convention as {#sec:label}. */
const DOMAIN_ANCHOR_RE = /\{#([a-z][a-z0-9-]*):([A-Za-z0-9_-]+)\}/g;

/**
 * The word printed in front of a figure number. A patent numbers its views
 * "FIG. n" (37 CFR 1.84(u)); everything else says "Figure n". FOUR places used to
 * spell this independently - the figure NodeView, the cross-reference NodeView,
 * and both repaint passes - so setting it in one of them was silently undone by
 * the next repaint. Read it here and nowhere else.
 */
export const figureWord = (editor) => {
  const d = editor && editor.storage && editor.storage.docNumberingDomains;
  return (d && d.fig && d.fig.word) || null;
};

/** Caption prefix for a figure number: "FIG. 3" for a patent, "Figure 3. " otherwise. */
export const figureNumLabel = (editor, no) => {
  if (!no) return '';
  const sup = figureWord(editor);
  return sup ? `${sup} ${no}` : `Figure ${no}. `;
};

/** The supplement word map used by cross-references, patent-aware for figures. */
export const crossrefWord = (editor, kind) => {
  const d = editor && editor.storage && editor.storage.docNumberingDomains;
  const word = d && d[kind] && d[kind].word;
  if (word != null) return word;
  // Storage is seeded from resolveDomains (layer-0 defaults -> template -> doc), so
  // this only runs before the first frontmatter pass. Values MUST match
  // BUILTIN_WORDS in typst.js or the editor would flash a different word than
  // the PDF - the divergence this table was consolidated to remove.
  return { fig: 'Figure', tbl: 'Table', eq: 'Eq.', sec: '§', lst: 'Listing' }[kind] || '';
};

export function repaintAcademic(editor) {
  const numbering = editor.storage.docNumbering || {};
  const fmt = editor.storage.docCitations;
  const root = editor.view.dom;
  root.querySelectorAll('.crossref').forEach((el) => {
    const target = el.dataset.target || '';
    const no = numbering[target];
    const word = crossrefWord(editor, target.split(':')[0]);
    el.textContent = no ? `${word} ${no}` : `@${target}`;
    el.classList.toggle('unresolved', !no);
  });
  const citeValid = editor.storage.docCiteValid;
  root.querySelectorAll('.citation').forEach((el) => {
    let keys = [];
    try { keys = JSON.parse(el.dataset.keys || '[]'); } catch (_) {}
    if (fmt) el.textContent = fmt(keys, el.dataset.mode || 'p');
    el.classList.toggle('unresolved', !!citeValid && !citeValid(keys));
  });
  root.querySelectorAll('figure[data-doc-figure], figure[data-design-fig]').forEach((el) => {
    const label = el.dataset.label;
    const no = label && numbering['fig:' + label];
    const b = el.querySelector('figcaption b');
    if (b) b.textContent = figureNumLabel(editor, no);
  });
  root.querySelectorAll('[data-tbl-caption]').forEach((el) => {
    const label = el.dataset.label;
    const no = label && numbering['tbl:' + label];
    const b = el.querySelector('b');
    if (b) b.textContent = no ? `Table ${no}. ` : '';
  });
  root.querySelectorAll('.design-table[data-design-table]').forEach((el) => {
    const label = el.dataset.label;
    const no = label && numbering['tbl:' + label];
    const b = el.querySelector('.design-tbl-cap b');
    if (b) b.textContent = no ? `Table ${no}. ` : '';
  });
  root.querySelectorAll('[data-lst-caption]').forEach((el) => {
    const label = el.dataset.label;
    const no = label && numbering['lst:' + label];
    const b = el.querySelector('b');
    if (b) b.textContent = no ? `Listing ${no}. ` : '';
  });
  root.querySelectorAll('.fn-ref').forEach((el) => {
    const no = numbering['fn:' + el.dataset.fnref];
    el.textContent = no ? String(no) : '?';
    el.classList.toggle('unresolved', !no);
  });
  root.querySelectorAll('.fn-def-marker').forEach((el) => {
    const no = numbering['fn:' + el.dataset.fnId];
    el.textContent = (no || '?') + '. ';
  });
}

/* ------------------------------------------------------ sec label chips -- */

const secChipsKey = new PluginKey('docSecChips');

/** Renders literal `{#sec:x}` heading text as a subtle chip (not raw text). */
export const SecLabelChips = Extension.create({
  name: 'secLabelChips',
  addProseMirrorPlugins() {
    const build = (doc) => {
      const decos = [];
      doc.descendants((node, pos) => {
        if (node.type.name !== 'heading') return true;
        node.forEach((child, offset) => {
          if (!child.isText || !child.text) return;
          // every marker form: {#sec:label}, {-}, {.unlisted}
          for (const rg of headingMarkRanges(child.text)) {
            const from = pos + 1 + offset + rg.from;
            decos.push(Decoration.inline(from, from + (rg.to - rg.from), { class: 'sec-chip' }));
          }
        });
        return false;
      });
      return DecorationSet.create(doc, decos);
    };
    return [
      new Plugin({
        key: secChipsKey,
        state: {
          init: (_, state) => build(state.doc),
          apply: (tr, old, _o, newState) => (tr.docChanged ? build(newState.doc) : old),
        },
        props: { decorations(state) { return secChipsKey.getState(state); } },
      }),
    ];
  },
});

/* ----------------------------------------------------------- problems ---- */

/**
 * Document lint: unresolved crossrefs, unknown cite keys, and the Quarto
 * coupling (section refs while section numbering is off). Footnote orphans
 * join from footnotes.js. Returns [{ kind, text, pos|null }].
 */
export function collectProblems(editor, refs, fm) {
  if (!editor) return [];
  const problems = [];
  const numbering = editor.storage.docNumbering || {};
  const refIds = new Set((refs || []).map((r) => r.id));
  let secRefUsed = false;
  const fnRefs = new Map(); const fnDefs = new Map();
  editor.state.doc.descendants((node, pos) => {
    if (node.type.name === 'crossRef') {
      const t = node.attrs.target || '';
      if (t.startsWith('sec:')) secRefUsed = true;
      if (!numbering[t]) problems.push({ kind: 'crossref', text: `Unresolved reference @${t}`, pos });
    } else if (node.type.name === 'citation') {
      for (const k of node.attrs.keys || []) {
        if (!refIds.has(k.key)) problems.push({ kind: 'cite', text: `Unknown citation key @${k.key}`, pos });
      }
    } else if (node.type.name === 'footnoteRef') {
      if (!fnRefs.has(node.attrs.id)) fnRefs.set(node.attrs.id, pos);
    } else if (node.type.name === 'footnoteDef') {
      if (!fnDefs.has(node.attrs.id)) fnDefs.set(node.attrs.id, pos);
    } else if (node.type.name === 'heading') {
      // A class marker this template does not know is REPORTED, never silently
      // dropped: `{.quick-lab}` on a template with no such box, or a typo like
      // `{.unnumbred}`, used to disappear from the heading and do nothing.
      const fmp = editor.storage.docFrontMatter || {};
      const kinds = fmp.callouts || {};
      const known = fmp.blockNames || new Set();
      const hm2 = headingMarks(node.textContent || '');
      if (hm2.block && !kinds[hm2.block] && !known.has(hm2.block)) {
        problems.push({ kind: 'heading', text: `This template has no ":::${hm2.block}" block, so the marker does nothing`, pos });
      }
      for (const c of hm2.classes) {
        if (c !== 'unnumbered' && c !== 'unlisted') {
          problems.push({ kind: 'heading', text: `"{.${c}}" is not a block marker — write ":::${c}" to bind a block`, pos });
        }
      }
    }
    return true;
  });
  for (const [id, pos] of fnRefs) {
    if (!fnDefs.has(id)) problems.push({ kind: 'footnote', text: `Footnote [^${id}] has no definition`, pos });
  }
  for (const [id, pos] of fnDefs) {
    if (!fnRefs.has(id)) problems.push({ kind: 'footnote', text: `Footnote definition [^${id}] is never referenced`, pos });
  }
  if (secRefUsed && !(fm && fm.numberSections)) {
    problems.push({ kind: 'setting', text: 'Section references are used but section numbering is off. Enable it in Document setup so readers see the numbers.', pos: null });
  }
  return problems;
}

/** Recompute numbering after each transaction (cheap) + repaint views. */
export const NumberingWatcher = Extension.create({
  name: 'docNumberingWatcher',
  onTransaction({ transaction }) {
    if (transaction.docChanged) { computeNumbering(this.editor); repaintAcademic(this.editor); }
  },
  onCreate() { computeNumbering(this.editor); setTimeout(() => repaintAcademic(this.editor), 30); },
  addProseMirrorPlugins() {
    return [new Plugin({
      key: new PluginKey('docAutoLabel'),
      // a figure/table caption implies a number → it needs a label to carry it
      // (and to be @-referenceable). Autofill one when caption is set but label
      // is empty, so "caption ⇒ label" always holds for the numbering above.
      appendTransaction(trs, oldState, newState) {
        if (!trs.some((t) => t.docChanged)) return null;
        let tr = null;
        newState.doc.descendants((node, pos) => {
          if ((node.type.name === 'docFigure' || node.type.name === 'designFigure' || node.type.name === 'tableCaption' || node.type.name === 'designTable')
              && node.attrs.caption && !node.attrs.label) {
            const ref = (node.type.name === 'tableCaption' || node.type.name === 'designTable') ? 'tbl' : 'fig';
            tr = tr || newState.tr;
            tr.setNodeMarkup(pos, undefined, { ...node.attrs, label: ref + Math.random().toString(36).slice(2, 6) });
          }
          return true;
        });
        return tr;
      },
    })];
  },
});

const eqNumKey = new PluginKey('docEqNum');

/** Equation numbers: display equations show "(N)" ONLY when labelled, numbered
 * by order among labelled equations (matches computeNumbering for @eq:… refs).
 * A node decoration tags the block-math DOM with `.eq-numbered` + `data-eq-no`;
 * docs.css renders the number from there. */
export const EqNumber = Extension.create({
  name: 'docEqNumber',
  addProseMirrorPlugins() {
    const build = (doc) => {
      const decos = [];
      let n = 0;
      doc.descendants((node, pos) => {
        if (node.type.name === 'blockMath' && node.attrs.label) {
          n++;
          decos.push(Decoration.node(pos, pos + node.nodeSize, { class: 'eq-numbered', 'data-eq-no': String(n) }));
        }
        return true;
      });
      return DecorationSet.create(doc, decos);
    };
    return [new Plugin({
      key: eqNumKey,
      state: {
        init: (_, { doc }) => build(doc),
        apply: (tr, old) => (tr.docChanged ? build(tr.doc) : old),
      },
      props: { decorations(state) { return eqNumKey.getState(state); } },
    })];
  },
});
