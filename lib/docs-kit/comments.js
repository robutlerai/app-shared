/**
 * Text-anchored comments — Google-Docs-style margin threads over the kit's
 * comments CRDT (`cthreads`/`cmsgs`; replies, resolve, delete inherited).
 *
 * Anchoring: each thread stores a Y.RelativePosition PAIR (survives arbitrary
 * concurrent edits by CRDT construction) + a TextQuoteSelector-style fallback
 * (quote + pre/suf context) used to RE-anchor after version restore or md
 * re-import (which rebuild the fragment and kill relative positions).
 *
 * Highlights are DECORATIONS, never marks — comments cannot leak into the
 * saved markdown.
 */
import { Extension } from '@tiptap/core';
import { scrollDocTo } from './ui.js';
import { Plugin, PluginKey } from 'prosemirror-state';
import { Decoration, DecorationSet } from 'prosemirror-view';
import {
  ySyncPluginKey,
  absolutePositionToRelativePosition,
  relativePositionToAbsolutePosition,
} from '@tiptap/y-tiptap';

export const commentsKey = new PluginKey('docComments');

/* ------------------------------------------------------------ anchors ---- */

function syncState(editor) {
  try { return ySyncPluginKey.getState(editor.state); } catch (_) { return null; }
}

/** Absolute doc position → JSON-encoded Y.RelativePosition. */
export function encodeAnchor(editor, Y, pos) {
  const ys = syncState(editor);
  if (!ys || !ys.binding) return null;
  try {
    const rel = absolutePositionToRelativePosition(pos, ys.type, ys.binding.mapping);
    return rel ? JSON.stringify(rel) : null;
  } catch (_) { return null; }
}

/** JSON-encoded Y.RelativePosition → absolute doc position (null if gone). */
export function decodeAnchor(editor, Y, ydoc, json) {
  if (!json) return null;
  const ys = syncState(editor);
  if (!ys || !ys.binding) return null;
  try {
    const rel = Y.createRelativePositionFromJSON(JSON.parse(json));
    const abs = relativePositionToAbsolutePosition(ydoc, ys.type, rel, ys.binding.mapping);
    return typeof abs === 'number' ? abs : null;
  } catch (_) { return null; }
}

/** Thread → { from, to } in the current doc (clamped, ordered), or null. */
export function threadRange(editor, Y, ydoc, t) {
  if (!t || t.kind !== 'text') return null;
  let from = decodeAnchor(editor, Y, ydoc, t.a);
  let to = decodeAnchor(editor, Y, ydoc, t.b);
  if (from == null || to == null) return null;
  if (from > to) { const tmp = from; from = to; to = tmp; }
  const max = editor.state.doc.content.size;
  from = Math.max(0, Math.min(from, max));
  to = Math.max(0, Math.min(to, max));
  if (from === to) return null;
  return { from, to };
}

/* ----------------------------------------------------- thread creation --- */

const meRef = (kit) => ({ id: kit.me.id, name: kit.me.displayName, color: kit.me.color, avatar: kit.me.avatar });

/**
 * Create a text thread from the current selection. Returns the thread id
 * (the first message is added separately by the draft composer).
 */
/**
 * Inline atoms rendered into quote/search text — math, citations and refs
 * must not VANISH from a comment quote. reanchorByQuote flattens with the
 * SAME function so a quote captured over an atom still finds its text.
 */
function inlineLeafText(node) {
  const t = node.type.name;
  if (t === 'inlineMath') return '$' + ((node.attrs && node.attrs.latex) || '') + '$';
  if (t === 'citation') return '[@' + (((node.attrs && node.attrs.keys) || []).map((k) => k.key).join('; @')) + ']';
  if (t === 'crossRef') return '@' + ((node.attrs && node.attrs.target) || '');
  if (t === 'footnoteRef') return '[^]';
  return '';
}

export function addTextThread(editor, kit, Y, ydoc, by) {
  const { from, to, empty } = editor.state.selection;
  if (empty) return null;
  const a = encodeAnchor(editor, Y, from);
  const b = encodeAnchor(editor, Y, to);
  if (!a || !b) return null;
  const quote = editor.state.doc.textBetween(from, to, ' ', inlineLeafText).slice(0, 200);
  const pre = editor.state.doc.textBetween(Math.max(0, from - 32), from, ' ', inlineLeafText);
  const suf = editor.state.doc.textBetween(to, Math.min(editor.state.doc.content.size, to + 32), ' ', inlineLeafText);
  const id = kit.genId('th');
  // `by` overrides the author — an agent-dispatched comment attributes to the
  // agent, not the human whose tab executes the command.
  ydoc.transact(() => {
    kit.cthreads.set(id, { id, kind: 'text', a, b, quote, pre, suf, resolved: false, by: by || meRef(kit), ts: Date.now() });
  });
  return id;
}

/**
 * Seed a text-anchored thread (with a pre-baked discussion) on the FIRST
 * occurrence of `phrase`. Used by the demo doc to SHOW comments + a discussion,
 * not just describe them. Anchors by relative position AND quote/pre/suf, so it
 * survives the fragment rebuild; the caller follows with reanchorByQuote +
 * pokeHighlights once the editor has synced. Returns the thread id (or null).
 */
export function seedTextThread(editor, kit, Y, ydoc, { phrase, resolved = false, messages = [] }) {
  let range = null;
  editor.state.doc.descendants((node, pos) => {
    if (range) return false;
    if (!node.isText) return true;
    const i = node.text.indexOf(phrase);
    if (i >= 0) { range = { from: pos + i, to: pos + i + phrase.length }; return false; }
    return true;
  });
  if (!range) return null;
  const { from, to } = range;
  const size = editor.state.doc.content.size;
  const a = encodeAnchor(editor, Y, from);
  const b = encodeAnchor(editor, Y, to);
  const quote = editor.state.doc.textBetween(from, to, ' ', inlineLeafText).slice(0, 200);
  const pre = editor.state.doc.textBetween(Math.max(0, from - 32), from, ' ', inlineLeafText);
  const suf = editor.state.doc.textBetween(to, Math.min(size, to + 32), ' ', inlineLeafText);
  const first = messages[0] || {};
  const id = kit.genId('th');
  ydoc.transact(() => {
    kit.cthreads.set(id, { id, kind: 'text', a, b, quote, pre, suf, resolved, by: first.by || meRef(kit), ts: first.ts || Date.now() });
    messages.forEach((m) => {
      const mid = kit.genId('cm');
      kit.cmsgs.set(mid, { id: mid, threadId: id, by: m.by || meRef(kit), text: m.text || '', ts: m.ts || Date.now(), reactions: m.reactions || {} });
    });
  });
  return id;
}

/** All messages of a thread, oldest first (kit doesn't export this). */
export function threadMsgs(kit, id) {
  const out = [];
  kit.cmsgs.forEach((m) => { if (m.threadId === id) out.push(m); });
  return out.sort((a, b) => a.ts - b.ts);
}

/** Compact relative timestamp ("now" · "5m" · "3h" · "2d" · "4w" · "6mo" · "1y"). */
export function relTime(ts) {
  if (!ts) return '';
  const s = Math.floor((Date.now() - ts) / 1000);
  if (s < 45) return 'now';
  const m = Math.floor(s / 60); if (m < 60) return m + 'm';
  const h = Math.floor(m / 60); if (h < 24) return h + 'h';
  const d = Math.floor(h / 24); if (d < 7) return d + 'd';
  const w = Math.floor(d / 7); if (w < 5) return w + 'w';
  const mo = Math.floor(d / 30); if (mo < 12) return mo + 'mo';
  return Math.floor(d / 365) + 'y';
}


/** Render message text with @mention tokens tinted (purple + semibold). */
const renderMsgText = (html, text) => {
  const parts = String(text || '').split(/(@\w+)/g);
  if (parts.length === 1) return text;
  return parts.map((p, i) => (p.startsWith('@') ? html`<span key=${i} class="cmt-mention-tok">${p}</span>` : p));
};
/** Truncate to n chars with an ellipsis. */
const ellipsize = (s, n) => { s = s || ''; return s.length > n ? s.slice(0, n) + '…' : s; };

/* ------------------------------------------------------- re-anchoring ---- */

/**
 * Re-anchor threads whose relative positions died (restore / re-import):
 * exact quote search, disambiguated by pre/suf context. Writes fresh anchors
 * back to the CRDT. Returns the number of threads re-anchored.
 */
/** The document flattened the way quotes are captured: text + atom leaf text
 *  + one space per block boundary, with a position map (textBetween offsets
 *  are not doc positions). */
function flattenDoc(editor) {
  const doc = editor.state.doc;
  let text = ''; const posAt = []; // posAt[i] = doc position of text[i]
  doc.descendants((node, pos) => {
    if (node.isText) {
      for (let i = 0; i < node.text.length; i++) { posAt.push(pos + i); }
      text += node.text;
    } else if (node.isInline && node.isAtom) {
      // same leaf text the quotes capture — every char maps to the atom's pos
      const lt = inlineLeafText(node);
      for (let i = 0; i < lt.length; i++) posAt.push(pos);
      text += lt;
    } else if (node.isBlock && text.length && text[text.length - 1] !== ' ') {
      posAt.push(pos); text += ' ';
    }
    return true;
  });
  return { text, posAt };
}

/** Best occurrence of a quote in the flattened text (pre/suf break ties), as
 *  { from, to } doc positions — or null when the quote is gone. */
function findQuote({ text, posAt }, t) {
  if (!t || !t.quote) return null;
  const cands = [];
  let idx = text.indexOf(t.quote);
  while (idx !== -1 && cands.length < 50) { cands.push(idx); idx = text.indexOf(t.quote, idx + 1); }
  if (!cands.length) return null;
  const score = (i) => {
    let s = 0;
    if (t.pre) { const got = text.slice(Math.max(0, i - t.pre.length), i); s += got === t.pre ? 2 : (got.endsWith(t.pre.slice(-8)) ? 1 : 0); }
    if (t.suf) { const got = text.slice(i + t.quote.length, i + t.quote.length + t.suf.length); s += got === t.suf ? 2 : (got.startsWith(t.suf.slice(0, 8)) ? 1 : 0); }
    return s;
  };
  cands.sort((x, y2) => score(y2) - score(x));
  const best = cands[0];
  const from = posAt[best];
  const last = Math.min(best + t.quote.length - 1, posAt.length - 1);
  return { from, to: posAt[last] + 1 };
}

/**
 * Re-anchor threads whose relative positions died (restore / re-import):
 * exact quote search, disambiguated by pre/suf context. Writes fresh anchors
 * back to the CRDT. Returns the number of threads re-anchored.
 */
export function reanchorByQuote(editor, kit, Y, ydoc) {
  const flat = flattenDoc(editor);
  let fixed = 0;
  kit.cthreads.forEach((t, id) => {
    if (!t || t.kind !== 'text' || !t.quote) return;
    if (threadRange(editor, Y, ydoc, t)) return; // still anchored
    const hit = findQuote(flat, t);
    if (!hit) return;
    const a = encodeAnchor(editor, Y, hit.from);
    const b = encodeAnchor(editor, Y, hit.to);
    if (a && b) { ydoc.transact(() => kit.cthreads.set(id, { ...t, a, b })); fixed++; }
  });
  return fixed;
}

/**
 * Seed a thread from a QUOTE (an imported Word comment): the quote/pre/suf
 * were captured over the same flattening, so the anchor is found the way a
 * restored thread is re-anchored — across marks and atoms, not inside one
 * text node as seedTextThread searches. Returns the thread id, or null when
 * the quote is not in the document.
 */
export function seedTextThreadByQuote(editor, kit, Y, ydoc, { quote, pre, suf, resolved = false, messages = [] }) {
  const hit = findQuote(flattenDoc(editor), { quote, pre, suf });
  if (!hit) return null;
  const a = encodeAnchor(editor, Y, hit.from);
  const b = encodeAnchor(editor, Y, hit.to);
  if (!a || !b) return null;
  const first = messages[0] || {};
  const id = kit.genId('th');
  ydoc.transact(() => {
    kit.cthreads.set(id, { id, kind: 'text', a, b, quote: String(quote).slice(0, 200), pre: pre || '', suf: suf || '', resolved: !!resolved, by: first.by || meRef(kit), ts: first.ts || Date.now() });
    messages.forEach((m) => {
      const mid = kit.genId('cm');
      kit.cmsgs.set(mid, { id: mid, threadId: id, by: m.by || meRef(kit), text: m.text || '', ts: m.ts || Date.now(), reactions: m.reactions || {} });
    });
  });
  return id;
}

/* ------------------------------------------------------- decorations ----- */

/**
 * Highlight extension — inline decorations over every anchored, unresolved
 * thread. Rebuilt on doc changes and on a `commentsKey` poke (thread CRDT
 * changes). `opts.getThreads()` returns [{id, t}]; `opts.onClick(id)`.
 */
export function createCommentHighlights({ Y, ydoc, getThreads, getActive, onClick }) {
  return Extension.create({
    name: 'commentHighlights',
    addProseMirrorPlugins() {
      const editor = this.editor;
      const build = (doc) => {
        const decos = [];
        const active = getActive();
        const max = doc.content.size;
        for (const { id, t } of getThreads()) {
          if (t.resolved) continue;
          const r = threadRange(editor, Y, ydoc, t);
          if (!r || r.to > max) continue;
          decos.push(Decoration.inline(r.from, r.to, {
            class: 'cmt-hl' + (active === id ? ' active' : ''),
            'data-thread': id,
          }));
        }
        return DecorationSet.create(doc, decos);
      };
      return [
        new Plugin({
          key: commentsKey,
          state: {
            init: () => DecorationSet.empty,
            // EDITS: map existing decorations through the transaction (they
            // shift with the text exactly like the CRDT anchors do).
            // POKES (thread changes / restore / active switch): rebuild from
            // anchors against the NEW doc.
            apply: (tr, old, _oldState, newState) => {
              if (tr.getMeta(commentsKey)) return build(newState.doc);
              if (tr.docChanged) return old.map(tr.mapping, tr.doc);
              return old;
            },
          },
          props: {
            decorations(state) { return commentsKey.getState(state); },
            handleClickOn(view, pos, node, nodePos, event) {
              const el = event.target && event.target.closest && event.target.closest('.cmt-hl');
              if (el && el.dataset.thread) { onClick(el.dataset.thread); return false; }
              return false;
            },
          },
        }),
      ];
    },
  });
}

/** Poke the plugin to rebuild decorations (thread CRDT changed). */
export function pokeHighlights(editor) {
  if (!editor) return;
  try { editor.view.dispatch(editor.state.tr.setMeta(commentsKey, true)); } catch (_) {}
}

/* ---------------------------------------------------------- review panel - */

/**
 * Review panel body (rail) — every text thread in one list: open threads
 * first, resolved behind a toggle. Click scrolls the anchor into view and
 * activates the margin card. This is also the only comments surface at
 * narrow widths, where the margin collapses.
 */
// Module-scope component (stable type — an inline definition would remount,
// resetting the resolved-toggle and re-subscribing observers per render).
function ReviewListImpl({ React, html, kit, editor, Y, ydoc, active, setActive, collapsed, setCollapsed, expandAll, setExpandAll }) {
  const { useState, useEffect } = React;
  {
    const [showResolved, setShowResolved] = useState(false);
    const [expandedRow, setExpandedRow] = useState(null); // thread id with the full conversation open
    const [q, setQ] = useState('');
    const [mine, setMine] = useState(false);
    const [narrow, setNarrow] = useState(false);
    const [, force] = useState(0);
    useEffect(() => {
      const on = () => force((v) => v + 1);
      kit.cthreads.observe(on); kit.cmsgs.observe(on);
      if (kit.cvotes) kit.cvotes.observe(on);
      return () => { kit.cthreads.unobserve(on); kit.cmsgs.unobserve(on); if (kit.cvotes) kit.cvotes.unobserve(on); };
    }, []);
    // collapse/expand-all only makes sense in WIDE mode (it toggles gutter cards
    // ↔ dots); at narrow widths the margin is already all dots, so hide it.
    useEffect(() => {
      const sc = document.querySelector('.docs-scroller');
      if (!sc) return;
      const check = () => setNarrow(railMode(null));
      check();
      let ro;
      if (typeof ResizeObserver !== 'undefined') { ro = new ResizeObserver(() => requestAnimationFrame(check)); ro.observe(sc); }
      window.addEventListener('resize', check);
      return () => { if (ro) ro.disconnect(); window.removeEventListener('resize', check); };
    }, []);
    if (!editor) return html`<div class="rp-empty">Loading…</div>`;

    const rows = [];
    kit.cthreads.forEach((t, id) => { if (t && t.kind === 'text') rows.push({ id, t }); });
    // Most recent ACTIVITY first — a fresh reply bumps its thread to the top.
    const lastTs = (r) => { const ms = threadMsgs(kit, r.id); return ms.length ? (ms[ms.length - 1].ts || 0) : (r.t.ts || 0); };
    rows.sort((a, b) => lastTs(b) - lastTs(a));

    // filters: free-text search (quote + authors + every message) and "Mine"
    // (threads I started or replied to). Both apply to open AND resolved lists.
    const ql = q.trim().toLowerCase();
    const matches = (r) => {
      if (!ql) return true;
      const ms = threadMsgs(kit, r.id);
      const hay = ((r.t.quote || '') + ' ' + ((r.t.by && r.t.by.name) || '') + ' '
        + ms.map((m) => (m.text || '') + ' ' + ((m.by && m.by.name) || '')).join(' ')).toLowerCase();
      return hay.indexOf(ql) !== -1;
    };
    const involvesMe = (r) => (r.t.by && r.t.by.id === kit.me.id)
      || threadMsgs(kit, r.id).some((m) => m.by && m.by.id === kit.me.id);
    const keep = (r) => matches(r) && (!mine || involvesMe(r));
    const open = rows.filter((r) => !r.t.resolved && keep(r));
    const resolved = rows.filter((r) => r.t.resolved && keep(r));
    const totalOpen = rows.filter((r) => !r.t.resolved).length;

    const jump = (id, t) => {
      setActive(id);
      const r = threadRange(editor, Y, ydoc, t);
      if (!r) return;
      try {
        const dom = editor.view.domAtPos(r.from);
        const el = dom.node.nodeType === 1 ? dom.node : dom.node.parentElement;
        scrollDocTo(el);
      } catch (_) {}
    };

    const Row = ({ id, t }) => {
      const msgs = threadMsgs(kit, id);
      const last = msgs[msgs.length - 1];
      const by = (last && last.by) || t.by;
      const isOpen = expandedRow === id;
      // Click = expand the full conversation here (and scroll the doc to the
      // anchor when it still exists); click again collapses.
      const onRow = () => { setExpandedRow(isOpen ? null : id); if (!isOpen) jump(id, t); };
      const setResolved = (val) => {
        const cur = kit.cthreads.get(id);
        if (cur) ydoc.transact(() => kit.cthreads.set(id, { ...cur, resolved: val }));
        if (!val) { setExpandedRow(null); setActive(id); }
      };
      return html`<div class=${'rev-item' + (isOpen ? ' open' : '')}>
      <button class=${'rev-row' + (active === id ? ' on' : '') + (t.resolved ? ' resolved' : '')}
        onClick=${onRow}>
        <${kit.Avatar} u=${by} cls="rev-av" />
        <span class="rev-main">
          <span class="rev-who">${(by && by.name) || 'Someone'}<time class="rev-time">${relTime(last ? last.ts : t.ts)}</time></span>
          <span class="rev-quote">“${ellipsize(t.quote, 52)}”</span>
          ${!isOpen && last ? html`<span class="rev-snippet">${ellipsize(last.text, 80)}</span>` : null}
        </span>
        ${msgs.length > 1 ? html`<span class="rev-count">${msgs.length}</span>` : null}
      </button>
      ${isOpen ? html`<div class="rev-expand">
        ${msgs.map((m) => html`<div key=${m.id} class="rev-msg">
          <${kit.Avatar} u=${m.by} cls="rev-av sm" />
          <span class="rev-msg-main"><b>${(m.by && m.by.name) || 'Someone'}</b><time class="rev-time">${relTime(m.ts)}</time>
            <span class="rev-msg-text">${renderMsgText(html, m.text)}</span></span>
        </div>`)}
        <div class="rev-expand-acts">
          ${t.resolved
            ? html`<button class="rev-cta" onClick=${() => setResolved(false)}>Reopen discussion</button>`
            : html`<button class="rev-cta quiet" onClick=${() => setResolved(true)}>Resolve</button>`}
        </div>
      </div>` : null}
    </div>`;
    };

    if (!rows.length) {
      return html`<div class="rp-empty">No comments yet. Select text and press <b>⌘⌥M</b> (or use the toolbar) to start a discussion.</div>`;
    }

    // toolbar — count + search + Mine + collapse/expand-all (works in EVERY mode)
    const openIds = rows.filter((r) => !r.t.resolved).map((r) => r.id);
    const allCollapsed = openIds.length > 0 && openIds.every((id) => collapsed && collapsed.has(id));
    // are the open threads currently full cards? (narrow shows dots unless expandAll)
    const showingCards = !!expandAll || (!narrow && !allCollapsed);
    const toggleAll = () => {
      if (showingCards) { if (setExpandAll) setExpandAll(false); if (setCollapsed) setCollapsed(new Set(openIds)); }
      else { if (setExpandAll) setExpandAll(true); if (setCollapsed) setCollapsed(new Set()); }
    };
    return html`
      <div class="rev-tools">
        <div class="rev-search"><input autocomplete="off" data-1p-ignore data-lpignore="true"
          value=${q} placeholder="Search comments…" onInput=${(e) => setQ(e.target.value)} />
          ${q ? html`<button class="rev-search-x" title="Clear" onClick=${() => setQ('')}>✕</button>` : null}</div>
        <div class="rev-chips">
          <button class=${'rev-chip' + (mine ? ' on' : '')} onClick=${() => setMine((v) => !v)}>Mine</button>
          ${openIds.length ? html`<button class="rev-chip" title="Collapse or expand every comment in the margin"
            onClick=${toggleAll}>${showingCards ? 'Collapse all' : 'Expand all'}</button>` : null}
          <span class="rev-tally">${totalOpen} open</span>
        </div>
      </div>
      ${open.length ? open.map((r) => html`<${Row} key=${r.id} id=${r.id} t=${r.t} />`)
        : html`<div class="rp-empty">${ql || mine ? 'No matching open comments.' : 'No open comments.'}</div>`}
      ${resolved.length ? html`
        <button class="rev-toggle" onClick=${() => setShowResolved((v) => !v)}>
          ${showResolved ? '▾' : '▸'} Resolved (${resolved.length})
        </button>
        ${showResolved ? resolved.map((r) => html`<${Row} key=${r.id} id=${r.id} t=${r.t} />`) : null}` : null}`;
  }
}

export function createReviewPanelList(props) {
  return props.html`<${ReviewListImpl} ...${props} />`;
}

/* ---------------------------------------------------------- margin UI ---- */

/**
 * Margin thread cards — Google-Docs-grade discussion gutter.
 *
 * Each open thread anchors to its text's vertical position; a greedy push-apart
 * keeps cards from overlapping and the ACTIVE thread pins exactly at its anchor
 * while neighbours relax away (animated via CSS).
 *
 * Three display states per thread:
 *   • compact — resting card: one author/snippet line + reply count. Click to open.
 *   • expanded — the active thread: full message list + reply composer.
 *   • dot — a minimized avatar pip (the `collapsed` set, or auto at narrow widths).
 *
 * Resolved threads leave the gutter entirely (they live in the Review panel).
 * The component re-anchors on every editor transaction (App re-render) AND on
 * its own resize observer, so cards track the text as it reflows / the widget
 * resizes — not just when threads change.
 */
const NARROW = 1180; // fallback only — matches the @container breakpoint in docs-kit.css

/** Rail mode, read back FROM the CSS instead of re-derived. The @container
 * query in docs-kit.css sets `--cmt-rail: 1` on .docs-canvas; that query is
 * the one truth for the gutter's width, so the renderer asks it rather than
 * duplicating the breakpoint. The old `clientWidth <= 1180` mirror could
 * disagree with the query (scrollbar width, zoom rounding, a stale resize
 * sample) and paint wide-mode cards into the 36px rail — the squished-
 * composer bug. Falls back to the width check while the canvas is unmounted. */
function railMode(canvasEl) {
  try {
    const el = (canvasEl && canvasEl.isConnected && canvasEl) || document.querySelector('.docs-canvas');
    if (el) return getComputedStyle(el).getPropertyValue('--cmt-rail').trim() === '1';
  } catch (_) { /* fall through */ }
  const sc = document.querySelector('.docs-scroller');
  return !!sc && sc.clientWidth <= NARROW;
}

/* small icon set (currentColor strokes) used across the margin chrome */
const ICONS = {
  minimize: '<path d="M4 8h8" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>',
  resolve: '<path d="M3.5 8.5l2.8 3 6.2-6.5" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>',
  trash: '<path d="M3 4.5h10M6.5 4V3h3v1M5 4.5l.6 8h4.8l.6-8" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/>',
  send: '<path d="M8 13V4M4.5 7.5L8 4l3.5 3.5" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>',
  pencil: '<path d="M11.1 2.9a1.55 1.55 0 0 1 2.2 2.2L6 12.4l-2.9.7.7-2.9z" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/>',
};

/* auto-grow a composer textarea to its content (the CSS max-height caps it and
   flips it to internal scroll). Doubles as a React ref callback (null-guarded).
   Empty → natural rows=1 height; 0-width (not laid out yet — cards measure in a
   hidden pass) → skip, or the wrapped placeholder ratchets a garbage height.
   scrollHeight excludes the borders (border-box), so add them back — a height
   set 2px short technically overflows and macOS paints a scrollbar gutter.
   overflow-y stays hidden below the cap; only a genuinely capped composer
   scrolls. */
const autoGrow = (el) => {
  if (!el || !el.style) return;
  if (!el.value) { el.style.height = ''; el.style.overflowY = 'hidden'; return; }
  if (!el.clientWidth) return;
  el.style.height = 'auto';
  const border = el.offsetHeight - el.clientHeight;
  const h = el.scrollHeight + border;
  const max = parseFloat(getComputedStyle(el).maxHeight) || Infinity;
  el.style.height = h + 'px';
  el.style.overflowY = h > max ? 'auto' : 'hidden';
};
const svgIcon = (html, name, sz) => html`<svg viewBox="0 0 16 16" width=${sz || 13} height=${sz || 13} aria-hidden="true"
  dangerouslySetInnerHTML=${{ __html: ICONS[name] }} />`;

// Module-scope STABLE component (an inline definition would get a fresh identity
// every App render and REMOUNT on each editor transaction — wiping the resize
// observer's width state and the half-typed reply input. The card/dot/draft
// renderers below are plain functions returning markup, NOT components, and the
// reply/draft text is lifted into this component's state, so the <input> nodes
// reconcile in place across re-renders and keep focus + caret while collaborators
// edit. See the docs-widget "stable type" invariant.)
const GAP = 8;            // vertical space between gutter items
const DOT_H = 32;         // a minimized pip's reserved height
const DRIFT_MAX = 140;    // a card pushed further than this from its line → demote to a dot
const CLUSTER_RANGE = 22; // dots whose anchors are within ~1 line merge into a pip
const COLLAPSE_AT = 6;    // a thread longer than this collapses its middle replies
const TAIL = 3;           // …showing the root + this many most-recent replies
const GROUP_WINDOW = 5 * 60 * 1000; // consecutive same-author msgs within 5min group under one header

function MarginImpl({ React, html, kit, editor, Y, ydoc, canvasEl, active, setActive, draft, setDraft, collapsed, setCollapsed, expandAll, setExpandAll }) {
  const { useState, useEffect, useRef } = React;
  const [, force] = useState(0);
  const [, setWidth] = useState(0);            // scroller inline-size → re-render on resize (mode itself comes from railMode)
  const [replies, setReplies] = useState({});  // threadId → in-progress reply text
  const [draftText, setDraftText] = useState('');
  const [openCluster, setOpenCluster] = useState(null); // cluster key with its popover open
  const [expandedFull, setExpandedFull] = useState(() => new Set()); // threads showing ALL replies
  const [mpop, setMpop] = useState(null); // @mention popover: { key, items } (one composer at a time)
  const [editingMsg, setEditingMsg] = useState(null); // message id being edited inline (own messages)
  const [editText, setEditText] = useState('');
  const pickedMentions = useRef(new Map()); // '@'-token → { id, name } picked this session
  const heights = useRef(new Map());
  const marginRef = useRef(null);

  useEffect(() => {
    const on = () => force((v) => v + 1);
    kit.cthreads.observe(on); kit.cmsgs.observe(on);
    if (kit.cvotes) kit.cvotes.observe(on);
    return () => { kit.cthreads.unobserve(on); kit.cmsgs.unobserve(on); if (kit.cvotes) kit.cvotes.unobserve(on); };
  }, []);
  // Re-anchor on layout change: the scroller resizing (panel/paper-pane open,
  // widget resize) reflows the text WITHOUT a doc transaction, so without this
  // the cards would drift. coordsAtPos is read fresh on each render.
  useEffect(() => {
    const scroller = canvasEl && canvasEl.parentElement;
    const tick = () => {
      const w = scroller ? scroller.clientWidth : 0;
      setWidth((prev) => (prev === w ? prev : w));
      force((v) => v + 1);
    };
    tick();
    let ro;
    if (scroller && typeof ResizeObserver !== 'undefined') { ro = new ResizeObserver(() => requestAnimationFrame(tick)); ro.observe(scroller); }
    window.addEventListener('resize', tick);
    return () => { if (ro) ro.disconnect(); window.removeEventListener('resize', tick); };
  }, [canvasEl]);
  // a fresh draft starts empty (the previous one was cleared on submit/cancel)
  useEffect(() => { if (!draft) setDraftText(''); }, [draft]);
  // switching threads closes any open cluster popover + recollapses long threads
  useEffect(() => { setOpenCluster(null); setExpandedFull(new Set()); }, [active]);
  // RECIPROCAL LINK: hovering the highlighted TEXT lifts its margin card/dot.
  // Done imperatively (no React re-render) — toggles `.peek` on the matching
  // gutter element as the pointer crosses `.cmt-hl` spans.
  useEffect(() => {
    const dom = editor && editor.view && editor.view.dom;
    if (!dom) return;
    let cur = null;
    const peek = (id, on) => { try { (marginRef.current || document).querySelectorAll('[data-thread="' + id + '"]').forEach((el) => el.classList.toggle('peek', on)); } catch (_) {} };
    const onMove = (e) => {
      const hl = e.target && e.target.closest && e.target.closest('.cmt-hl');
      const id = (hl && hl.dataset.thread) || null;
      if (id === cur) return;
      if (cur) peek(cur, false);
      cur = id;
      if (cur) peek(cur, true);
    };
    const onLeave = () => { if (cur) { peek(cur, false); cur = null; } };
    dom.addEventListener('mousemove', onMove);
    dom.addEventListener('mouseleave', onLeave);
    return () => { dom.removeEventListener('mousemove', onMove); dom.removeEventListener('mouseleave', onLeave); };
  }, [editor]);

  if (!editor || !canvasEl) return null;
  const cr = canvasEl.getBoundingClientRect();
  // anchor vertical positions to the MARGIN column's top (its content-box),
  // falling back to the canvas top for the very first paint
  const baseTop = marginRef.current ? marginRef.current.getBoundingClientRect().top : cr.top;
  // `width` (resize-observed) is only the re-render trigger; the MODE comes
  // from the container query itself so layout and render can never split.
  const narrow = railMode(canvasEl);
  const collSet = collapsed || new Set();
  const setMinimized = (id, val) => {
    if (!setCollapsed) return;
    if (val && setExpandAll) setExpandAll(false); // minimizing one exits "expand all"
    setCollapsed((prev) => { const n = new Set(prev); if (val) n.add(id); else n.delete(id); return n; });
  };
  const topOf = (from) => { try { return editor.view.coordsAtPos(from).top - baseTop; } catch (_) { return 0; } };
  const mine = (by) => by && by.id === kit.me.id;
  // ---- @mentions: autocomplete from awareness peers (people ON this doc)
  // MERGED with the persistence layer's editor history (host candidates:
  // offline collaborators + MCP agents that edited — mention an agent and it
  // lands in that client's MCP inbox). Picked names → target ids, and a host
  // ping (in-app + web push) on send. The host re-checks doc access per
  // target, so this is UX not security.
  const serverCands = useRef(null); // null=unfetched | 'pending' | { users, agents }
  // Fetched ON FIRST '@' (not at mount): the project binding the candidates
  // route scopes to settles AFTER the margin mounts, so a mount-time fetch
  // reads the wrong scope and silently drops agents from the picker. When the
  // fetch resolves with a popover open, recompute its items in place.
  const ensureCands = () => {
    if (serverCands.current) return;
    serverCands.current = 'pending';
    const settle = (c) => {
      serverCands.current = c && typeof c === 'object' ? c : { users: [], agents: [] };
      setMpop((p) => (p ? { ...p, items: mentionCandidates(p.q || ''), sel: 0 } : p));
    };
    try {
      if (window.host && window.host.notifications && window.host.notifications.candidates) {
        window.host.notifications.candidates().then(settle).catch(() => settle(null));
      } else settle(null);
    } catch (_) { settle(null); }
  };
  const mentionCandidates = (q) => {
    const seen = new Set(); const out = [];
    const add = (u) => { if (u && u.id && !seen.has(u.id)) { seen.add(u.id); if (!q || (u.name || '').toLowerCase().includes(q)) out.push(u); } };
    const aw = kit.aw;
    if (aw) aw.getStates().forEach((st) => add(st && st.user));
    const sc = serverCands.current;
    if (sc && typeof sc === 'object') {
      (sc.users || []).forEach((u) => add(u));
      (sc.agents || []).forEach((a) => add({ id: 'agent:' + a.name, name: a.name, avatar: a.avatar, agent: true }));
    }
    return out;
  };
  const composeInput = (key, v, onChange) => {
    onChange(v);
    const m = v.match(/@(\w*)$/);
    if (!m) { setMpop((p) => (p && p.key === key ? null : p)); return; }
    ensureCands();
    const q = (m[1] || '').toLowerCase();
    const items = mentionCandidates(q);
    setMpop(items.length ? { key, items, sel: 0, q } : null);
  };
  const pickMention = (key, u, value, onChange) => {
    const token = (u.name || 'someone').replace(/\s+/g, '');
    pickedMentions.current.set(token, { id: u.id, name: u.name });
    onChange(value.replace(/@\w*$/, '@' + token + ' '));
    setMpop(null);
  };
  const notifyMentions = (text, threadId) => {
    try {
      const ids = new Set();
      pickedMentions.current.forEach((u, token) => { if (text.includes('@' + token)) ids.add(u.id); });
      if (!ids.size || !window.host || !window.host.notifications) return;
      window.host.notifications
        .mention({ targets: [...ids], snippet: text, docTitle: document.title || undefined, threadId })
        .catch(() => { /* revoked / offline — the comment itself still landed */ });
    } catch (_) { /* best-effort */ }
  };

  const setReply = (id, v) => setReplies((p) => ({ ...p, [id]: v }));
  const sendReply = (id) => { const v = (replies[id] || '').trim(); if (v) { kit.addMsg(id, v); notifyMentions(v, id); setReply(id, ''); } };
  const sendDraft = () => {
    const v = draftText.trim();
    if (!v) { setDraft(null); return; }
    const id = addTextThread(editor, kit, Y, ydoc);
    if (id) { kit.addMsg(id, v); notifyMentions(v, id); setActive(id); }
    setDraft(null);
  };
  const openThread = (id) => { setMinimized(id, false); setActive(id); setDraft(null); setOpenCluster(null); };
  // RECIPROCAL LINK (other direction): hovering a card/dot/pip brightens its
  // anchored text. Toggle the highlight class imperatively.
  const hoverText = (ids, on) => { try { const dom = editor.view.dom; ids.forEach((id) => dom.querySelectorAll('.cmt-hl[data-thread="' + id + '"]').forEach((el) => el.classList.toggle('cmt-hl-hover', on))); } catch (_) {} };

  // collect OPEN threads: anchored (with top) / unanchored. resolved threads
  // are intentionally excluded — they live in the Review panel.
  const anchored = []; const orphans = [];
  kit.cthreads.forEach((t, id) => {
    if (!t || t.kind !== 'text' || t.resolved) return;
    const r = threadRange(editor, Y, ydoc, t);
    if (r) anchored.push({ id, t, top: topOf(r.from), from: r.from });
    else orphans.push({ id, t });
  });
  if (draft) {
    const dtop = draft.from != null && draft.from >= 0 ? topOf(draft.from) : (draft.top || 0);
    anchored.push({ id: '__draft', t: null, top: dtop, from: draft.from != null ? draft.from : -1 });
  }
  anchored.sort((x, y2) => x.top - y2.top || x.from - y2.from);

  // ---------------------------------------------------------- layout ----
  // DENSITY MODEL. Cards are roomy; when too many crowd a region they would
  // either overlap or drift far from their line. So:
  //   1. group the gutter into UNITS — a card, a dot, or a CLUSTER of dots
  //      whose anchors sit within ~1 line of each other (a "5 here" pip);
  //   2. pack units top-down (no overlap), then any card that still drifts
  //      past DRIFT_MAX is demoted to a dot and the pass repeats — so dense
  //      regions collapse to pips while sparse comments stay full cards;
  //   3. the active/draft thread pins exactly at its line.
  // The gutter's min-height is set to the packed bottom (below) so an
  // overflowing stack stays scroll-reachable — a comment is never lost.
  const cardH = (id) => (id === '__draft' ? (heights.current.get(id) || 92) : (heights.current.get(id) || 78));
  const forcedDot = new Set(); // threads demoted to a pip by density
  // expandAll (user chose "Expand all") forces full cards even in narrow / when
  // density would otherwise demote them; cards overflow LEFT over the page.
  const isDotMode = (id) => id !== active && id !== '__draft' && !expandAll && (narrow || collSet.has(id) || forcedDot.has(id));

  const buildUnits = () => {
    const units = [];
    let k = 0;
    while (k < anchored.length) {
      const a = anchored[k];
      const anchor = Math.max(a.top, 0);
      if (a.id === '__draft') { units.push({ key: '__draft', kind: 'draft', anchor, h: cardH('__draft'), ids: ['__draft'], a }); k++; continue; }
      if (a.id === active) { units.push({ key: a.id, kind: 'active', anchor, h: cardH(a.id), ids: [a.id], a }); k++; continue; }
      // gather a SAME-LINE group (anchors within ~1 line) regardless of mode —
      // you can't show several roomy cards on one line, so they always cluster.
      const members = [a];
      while (k + 1 < anchored.length) {
        const b = anchored[k + 1];
        if (b.id === active || b.id === '__draft') break;
        if (Math.max(b.top, 0) - anchor > CLUSTER_RANGE) break;
        members.push(b); k++;
      }
      k++;
      if (members.length > 1) units.push({ key: 'cl-' + a.id, kind: 'cluster', anchor, h: DOT_H, ids: members.map((m) => m.id), members });
      else if (isDotMode(a.id)) units.push({ key: a.id, kind: 'dot', anchor, h: DOT_H, ids: [a.id], a });
      else units.push({ key: a.id, kind: 'card', anchor, h: cardH(a.id), ids: [a.id], a });
    }
    return units;
  };
  const packUnits = (units) => { let cursor = -Infinity; for (const u of units) { u.top = Math.max(u.anchor, cursor); cursor = u.top + u.h + GAP; } };

  let units = buildUnits(); packUnits(units);
  if (!expandAll) {
    for (let iter = 0; iter < 30; iter++) {
      let changed = false;
      for (const u of units) { if (u.kind === 'card' && (u.top - u.anchor) > DRIFT_MAX) { forcedDot.add(u.ids[0]); changed = true; } }
      if (!changed) break;
      units = buildUnits(); packUnits(units);
    }
  }
  // active/draft pins at its line; earlier units relax upward.
  const pinKind = draft ? 'draft' : 'active';
  const pinIdx = units.findIndex((u) => u.kind === pinKind);
  if (pinIdx >= 0 && units[pinIdx].top > units[pinIdx].anchor) {
    units[pinIdx].top = units[pinIdx].anchor;
    let limit = units[pinIdx].top;
    for (let i = pinIdx - 1; i >= 0; i--) { const u = units[i]; const maxTop = limit - u.h - GAP; if (u.top > maxTop) u.top = maxTop; limit = u.top; }
  }
  const contentBottom = units.reduce((m, u) => Math.max(m, u.top + u.h), 0);

  const measur = (id) => (el) => {
    if (!el) return;
    const h = el.offsetHeight; const prev = heights.current.get(id);
    if (prev === undefined || Math.abs(prev - h) > 1) { heights.current.set(id, h); force((v) => v + 1); }
  };

  // ---- plain render helpers (NOT components — no per-card hooks/remounts) ----
  const actsRow = (id, t, expanded) => html`<div class="cmt-acts">
    ${expanded ? html`<button class="cmt-act" title="Minimize" onClick=${(e) => { e.stopPropagation(); setMinimized(id, true); if (active === id) setActive(null); }}>${svgIcon(html, 'minimize')}</button>` : null}
    <button class="cmt-act" title="Resolve" onClick=${(e) => { e.stopPropagation(); kit.toggleResolve(id); if (active === id) setActive(null); }}>${svgIcon(html, 'resolve')}</button>
    ${mine(t.by) ? html`<button class="cmt-act cmt-act-danger" title="Delete thread" onClick=${(e) => { e.stopPropagation(); kit.deleteThread(id); if (active === id) setActive(null); }}>${svgIcon(html, 'trash')}</button>` : null}
  </div>`;

  // ---- poll chips: one-click vote, click again to retract, live tallies.
  // Votes are per-voter keys in kit.cvotes (CRDT-safe); a resolved thread
  // freezes voting and crowns the leading option.
  const pollRow = (id, t) => {
    if (!t.poll || !Array.isArray(t.poll.options) || !kit.cvotes) return null;
    const byKey = new Map();
    kit.cvotes.forEach((v) => {
      if (v && v.threadId === id && v.key) {
        if (!byKey.has(v.key)) byKey.set(v.key, []);
        byKey.get(v.key).push(v.by || {});
      }
    });
    const mine = (kit.cvotes.get(id + ':' + kit.me.id) || {}).key || null;
    const closed = !!t.resolved;
    const top = Math.max(0, ...[...byKey.values()].map((l) => l.length));
    const vote = (key) => {
      if (closed) return;
      const vk = id + ':' + kit.me.id;
      if (mine === key) kit.cvotes.delete(vk);
      else kit.cvotes.set(vk, { threadId: id, by: meRef(kit), key, ts: Date.now() });
    };
    // Voters render as AVATARS on the chip (not bare numbers): up to 3 faces,
    // then a +N spill; the full name list rides the tooltip.
    const MAX_FACES = 3;
    return html`<div class="cmt-poll">
      ${t.poll.options.map((o) => {
        const voters = byKey.get(o.key) || [];
        const win = closed && voters.length > 0 && voters.length === top;
        const faces = voters.slice(0, MAX_FACES);
        const spill = voters.length - faces.length;
        return html`<button key=${o.key}
          class=${'cmt-poll-opt' + (mine === o.key ? ' mine' : '') + (win ? ' win' : '') + (closed ? ' closed' : '')}
          title=${voters.length ? voters.map((u) => u.name || 'Someone').join(', ') : 'No votes yet — click to vote'}
          onClick=${(e) => { e.stopPropagation(); vote(o.key); }}>
          <span class="cmt-poll-main">
            <span class="cmt-poll-key">${o.key}</span>
            <span class="cmt-poll-label">${o.label}</span>
            <span class="cmt-poll-meta">
              ${o.recommended ? html`<span class="cmt-poll-rec">Recommended</span>` : null}
              ${voters.length ? html`<span class="cmt-poll-faces">
                ${faces.map((u, i) => html`<${kit.Avatar} key=${(u.id || i) + ''} u=${u} cls="cmt-poll-av" />`)}
                ${spill > 0 ? html`<span class="cmt-poll-spill">+${spill}</span>` : null}
              </span>` : null}
            </span>
          </span>
          ${o.detail ? html`<span class="cmt-poll-detail">${o.detail}</span>` : null}
        </button>`;
      })}
      ${closed ? html`<div class="cmt-poll-closed">Voting closed</div>` : null}
    </div>`;
  };

  // per-message edit/delete (own messages only). Editing swaps the text for an
  // inline composer. The ROOT message offers Edit only — deleting the root is
  // the thread-level Delete in the card header (one affordance, no accidental
  // thread nukes from what looks like a single-message action).
  const saveMsgEdit = (mid) => {
    const v = editText.trim();
    const cur = kit.cmsgs.get(mid);
    if (!v || !cur) { setEditingMsg(null); return; }
    if (v !== cur.text) ydoc.transact(() => kit.cmsgs.set(mid, { ...cur, text: v, edited: true }));
    setEditingMsg(null);
  };
  const msgEditor = (m) => html`<div class="cmt-compose cmt-msg-edit">
    <textarea autoFocus rows="1" autocomplete="off" data-1p-ignore data-lpignore="true"
      value=${editText} ref=${(el) => autoGrow(el)}
      onInput=${(e) => { autoGrow(e.target); setEditText(e.target.value); }}
      onKeyDown=${(e) => {
        e.stopPropagation();
        if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); saveMsgEdit(m.id); }
        if (e.key === 'Escape') { e.preventDefault(); setEditingMsg(null); }
      }} />
    <button class="cmt-send" title="Save (Enter)" disabled=${!editText.trim()} onClick=${() => saveMsgEdit(m.id)}>${svgIcon(html, 'resolve', 13)}</button>
  </div>`;
  const msgActs = (m, isRoot) => (mine(m.by) && editingMsg !== m.id ? html`<div class="cmt-msg-acts">
    <button class="cmt-act" title="Edit" onClick=${(e) => { e.stopPropagation(); setEditingMsg(m.id); setEditText(m.text || ''); }}>${svgIcon(html, 'pencil', 12)}</button>
    ${!isRoot ? html`<button class="cmt-act cmt-act-danger" title="Delete reply" onClick=${(e) => { e.stopPropagation(); ydoc.transact(() => kit.cmsgs.delete(m.id)); }}>${svgIcon(html, 'trash', 12)}</button>` : null}
  </div>` : null);
  const msgBody = (m) => (editingMsg === m.id ? msgEditor(m)
    : html`<div class="cmt-msg-text">${renderMsgText(html, m.text)}${m.edited ? html`<span class="cmt-edited">(edited)</span>` : null}</div>`);
  // a message row. `cont` = a continuation of the previous message by the SAME
  // author within GROUP_WINDOW → drop the repeated avatar/name/time and tuck the
  // text under the same header (Slack/iMessage grouping; less repetition).
  const msgRow = (m, cont, isRoot) => (cont
    ? html`<div key=${m.id} class="cmt-msg cmt-cont">${msgActs(m, isRoot)}${msgBody(m)}</div>`
    : html`<div key=${m.id} class="cmt-msg">
      ${msgActs(m, isRoot)}
      <${kit.Avatar} u=${m.by} cls="cmt-msg-av" />
      <div class="cmt-msg-main">
        <div class="cmt-msg-top"><b style=${{ color: m.by && m.by.color }}>${(m.by && m.by.name) || 'Someone'}</b><time class="cmt-time">${relTime(m.ts)}</time></div>
        ${msgBody(m)}
      </div>
    </div>`);
  // render a message list, grouping consecutive same-author messages
  const renderMsgs = (list, rootId) => list.map((m, i) => {
    const p = list[i - 1];
    const cont = !!p && p.by && m.by && p.by.id === m.by.id && (m.ts - p.ts) >= 0 && (m.ts - p.ts) < GROUP_WINDOW;
    return msgRow(m, cont, m.id === rootId);
  });

  // onBlurEmpty (draft only): clicking away from an EMPTY new-comment composer
  // discards it — a half-started comment shouldn't linger if you change your
  // mind (Google-Docs behaviour). Guarded so focus moving WITHIN the card (the
  // Send button) doesn't dismiss it, and typed text is never discarded.
  // NOT AN AUTOFILL TARGET (`autocomplete="off"` + the password-manager opt-outs
  // on every composer below): a comment box is free prose, but macOS/Safari
  // AutoFill heuristically offers a fresh one-time code ("Fill code … From Mail")
  // in any focused text field. A comment is SHARED, collaborative content — one
  // mis-accepted suggestion publishes a 2FA code to everyone on the document.
  const composeRow = (key, value, onChange, onSend, onEscape, ph, onBlurEmpty) => {
    const pop = mpop && mpop.key === key ? mpop : null;
    const sel = pop ? Math.min(pop.sel || 0, pop.items.length - 1) : 0;
    return html`<div class="cmt-compose" onClick=${(e) => e.stopPropagation()}>
    ${pop ? html`<div class="cmt-mention-pop" role="listbox">${pop.items.map((u, i) => html`<button key=${u.id}
        class=${'cmt-mention-item' + (i === sel ? ' sel' : '')} role="option" aria-selected=${i === sel}
        onMouseDown=${(e) => e.preventDefault() /* keep input focus */}
        onMouseEnter=${() => setMpop((p) => (p && p.key === key ? { ...p, sel: i } : p))}
        onClick=${() => pickMention(key, u, value, onChange)}>
        <${kit.Avatar} u=${u} cls="cmt-msg-av" />
        <span>${u.name || 'Someone'}</span>
        ${u.agent ? html`<span class="cmt-mention-you">agent</span>` : kit.me && u.id === kit.me.id ? html`<span class="cmt-mention-you">you</span>` : null}
      </button>`)}</div>` : null}
    <textarea autoFocus rows="1" autocomplete="off" data-1p-ignore data-lpignore="true"
      value=${value} placeholder=${ph} ref=${(el) => autoGrow(el)}
      onInput=${(e) => { autoGrow(e.target); composeInput(key, e.target.value, onChange); }}
      onKeyDown=${(e) => {
        e.stopPropagation();
        if (pop && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
          e.preventDefault();
          const d = e.key === 'ArrowDown' ? 1 : -1;
          setMpop((p) => (p && p.key === key ? { ...p, sel: (sel + d + p.items.length) % p.items.length } : p));
          return;
        }
        if ((e.key === 'Enter' || e.key === 'Tab') && pop) { e.preventDefault(); pickMention(key, pop.items[sel], value, onChange); return; }
        // Enter posts; Shift+Enter falls through to the textarea's newline
        if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); onSend(); return; }
        if (e.key === 'Escape') { if (pop) setMpop(null); else onEscape(); }
      }}
      onBlur=${onBlurEmpty ? (e) => {
        if (value.trim()) return;
        const card = e.currentTarget.closest('.cmt-card');
        if (card && e.relatedTarget && card.contains(e.relatedTarget)) return;
        onBlurEmpty();
      } : undefined} />
    <button class="cmt-send" title=${ph} disabled=${!value.trim()} onClick=${onSend}>${svgIcon(html, 'send', 14)}</button>
  </div>`;
  };

  // resting card — first message + reply count; click anywhere to expand.
  const compactCard = (u) => {
    const id = u.a.id, t = u.a.t;
    const msgs = threadMsgs(kit, id);
    const root = msgs[0] || { by: t.by, text: '', ts: t.ts };
    const extra = msgs.length - 1;
    return html`<div key=${id} data-thread=${id} class="cmt-card cmt-compact" ref=${measur(id)} style=${{ top: u.top + 'px' }}
      onMouseEnter=${() => hoverText([id], true)} onMouseLeave=${() => hoverText([id], false)}
      onClick=${() => openThread(id)}>
      ${actsRow(id, t, false)}
      <div class="cmt-msg">
        <${kit.Avatar} u=${root.by} cls="cmt-msg-av" />
        <div class="cmt-msg-main">
          <div class="cmt-msg-top"><b style=${{ color: root.by && root.by.color }}>${(root.by && root.by.name) || 'Someone'}</b><time class="cmt-time">${relTime(root.ts)}</time></div>
          <div class="cmt-msg-text cmt-clamp">${renderMsgText(html, root.text)}</div>
        </div>
      </div>
      ${t.poll ? html`<div class="cmt-more">Poll · click to vote</div>` : null}
      ${extra > 0 ? html`<div class="cmt-more">${extra} ${extra === 1 ? 'reply' : 'replies'}</div>` : null}
    </div>`;
  };

  // expanded (active) card — full thread + composer. A long discussion scrolls
  // INSIDE the card (the message list is the scroll region; header + composer
  // stay pinned) and collapses its middle until "View N earlier replies".
  const expandedCard = (u) => {
    const id = u.a.id, t = u.a.t;
    const msgs = threadMsgs(kit, id);
    const collapsed = msgs.length > COLLAPSE_AT && !expandedFull.has(id);
    const hidden = collapsed ? msgs.length - 1 - TAIL : 0;
    const shown = collapsed ? null : msgs;
    return html`<div key=${id} data-thread=${id} class="cmt-card active" ref=${measur(id)} style=${{ top: u.top + 'px' }}
      onMouseEnter=${() => hoverText([id], true)} onMouseLeave=${() => hoverText([id], false)}
      onClick=${(e) => e.stopPropagation()}>
      ${actsRow(id, t, true)}
      ${t.quote ? html`<div class="cmt-anchor" title=${t.quote}>${ellipsize(t.quote, 60)}</div>` : null}
      <div class="cmt-msgs">
        ${collapsed ? html`
          ${renderMsgs([msgs[0]], msgs[0] && msgs[0].id)}
          <button class="cmt-earlier" onClick=${(e) => { e.stopPropagation(); setExpandedFull((s) => new Set(s).add(id)); }}>
            View ${hidden} earlier ${hidden === 1 ? 'reply' : 'replies'}</button>
          ${renderMsgs(msgs.slice(msgs.length - TAIL), msgs[0] && msgs[0].id)}`
          : renderMsgs(shown, msgs[0] && msgs[0].id)}
      </div>
      ${pollRow(id, t)}
      ${composeRow(id, replies[id] || '', (v) => setReply(id, v), () => sendReply(id), () => setActive(null), 'Reply… (@ to mention)')}
    </div>`;
  };

  // minimized thread → an avatar pip at its anchor; click to expand.
  const dotPip = (u) => {
    const id = u.a.id, t = u.a.t;
    const msgs = threadMsgs(kit, id);
    const root = msgs[0] || { by: t.by, text: '' };
    return html`<button key=${id} data-thread=${id} class="cmt-dot" style=${{ top: u.top + 'px' }}
      title=${((root.by && root.by.name) || 'Comment') + ': ' + ellipsize(root.text || t.quote, 70)}
      onMouseEnter=${() => hoverText([id], true)} onMouseLeave=${() => hoverText([id], false)}
      onClick=${(e) => { e.stopPropagation(); openThread(id); }}>
      <${kit.Avatar} u=${root.by} cls="cmt-dot-av" />
      ${msgs.length > 1 ? html`<span class="cmt-dot-n">${msgs.length}</span>` : null}
    </button>`;
  };

  // CLUSTER pip — N threads anchored to ~the same line. Click → a popover list.
  const clusterPip = (u) => {
    const open = openCluster === u.key;
    const first = u.members[0];
    const firstRoot = threadMsgs(kit, first.id)[0] || { by: first.t.by };
    return html`<div key=${u.key} class="cmt-clusterwrap" style=${{ top: u.top + 'px' }}>
      <button class=${'cmt-dot cmt-cluster' + (open ? ' open' : '')} data-thread=${u.ids.join(' ')}
        title=${u.members.length + ' comments on this line'}
        onMouseEnter=${() => hoverText(u.ids, true)} onMouseLeave=${() => hoverText(u.ids, false)}
        onClick=${(e) => { e.stopPropagation(); setOpenCluster(open ? null : u.key); }}>
        <${kit.Avatar} u=${firstRoot.by} cls="cmt-dot-av" />
        <span class="cmt-dot-n">${u.members.length}</span>
      </button>
      ${open ? html`<div class="cmt-cluster-pop" onClick=${(e) => e.stopPropagation()}>
        <div class="cmt-cluster-head">${u.members.length} comments here</div>
        <div class="cmt-cluster-list">
          ${u.members.map(({ id, t }) => {
            const m0 = threadMsgs(kit, id)[0] || { by: t.by, text: '', ts: t.ts };
            const n = threadMsgs(kit, id).length;
            return html`<button key=${id} class="cmt-cluster-row"
              onMouseEnter=${() => hoverText([id], true)} onMouseLeave=${() => hoverText([id], false)}
              onClick=${() => openThread(id)}>
              <${kit.Avatar} u=${m0.by} cls="cmt-msg-av" />
              <div class="cmt-msg-main">
                <div class="cmt-msg-top"><b style=${{ color: m0.by && m0.by.color }}>${(m0.by && m0.by.name) || 'Someone'}</b><time class="cmt-time">${relTime(m0.ts)}</time>${n > 1 ? html`<span class="cmt-row-n">${n}</span>` : null}</div>
                <div class="cmt-msg-text cmt-clamp">${m0.text}</div>
              </div></button>`;
          })}
        </div>
      </div>` : null}
    </div>`;
  };

  const draftCard = (u) => html`<div key="__draft" class="cmt-card active draft" ref=${measur('__draft')} style=${{ top: u.top + 'px' }}>
    <div class="cmt-msg">
      <${kit.Avatar} u=${meRef(kit)} cls="cmt-msg-av" />
      <div class="cmt-msg-main"><div class="cmt-msg-top"><b>${kit.me.displayName}</b></div></div>
    </div>
    ${composeRow('draft', draftText, setDraftText, sendDraft, () => setDraft(null), 'Comment… (@ to mention)', () => setDraft(null))}
  </div>`;

  const renderUnit = (u) => (u.kind === 'draft' ? draftCard(u)
    : u.kind === 'active' ? expandedCard(u)
      : u.kind === 'cluster' ? clusterPip(u)
        : u.kind === 'dot' ? dotPip(u)
          : compactCard(u));

  return html`<div class=${'docs-margin' + (narrow ? ' cmt-rail' : '')} ref=${marginRef}
    style=${{ minHeight: contentBottom ? (contentBottom + 24) + 'px' : undefined }}
    onClick=${() => { if (openCluster) setOpenCluster(null); }}>
    ${units.map(renderUnit)}
    ${orphans.length ? html`<div class="cmt-orphans">
      <div class="cmt-orphans-head">Unanchored (${orphans.length}) — their text was edited away</div>
      ${orphans.map(({ id, t }) => html`<div key=${id} class="cmt-orphan-wrap">
        <span class="cmt-orphan-badge">unanchored</span>
        ${active === id
          ? expandedCard({ kind: 'active', a: { id, t }, top: 0 })
          : compactCard({ kind: 'card', a: { id, t }, top: 0 })}
      </div>`)}
    </div>` : null}
  </div>`;
}

export function createCommentsMargin(props) {
  return props.html`<${MarginImpl} ...${props} />`;
}
