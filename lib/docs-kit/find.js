/**
 * Find & replace — prosemirror-search (the maintainer's decoration-based
 * module) + a rail-panel UI. Replaces are ordinary transactions: collab-safe,
 * and they route through the suggesting interceptor automatically.
 *
 * The panel LISTS every match with a context snippet (click to jump), not just
 * a count — the active match (the current selection) is highlighted and kept in
 * view as you navigate with ↑/↓ or ⏎.
 */
import { Extension } from '@tiptap/core';
import { search, SearchQuery, setSearchState, findNext, findPrev, replaceNext, replaceAll } from 'prosemirror-search';
import { TextSelection } from 'prosemirror-state';
import { scrollDocTo } from './ui.js';

export const FindExtension = Extension.create({
  name: 'docsFind',
  addProseMirrorPlugins() { return [search()]; },
});

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Flatten the doc to text with a position map, then regex-scan → match ranges
 * (doc positions, so each row can jump) + a context snippet for each hit.
 * Capped so a pathological query can't lock the panel up.
 */
function collectMatches(editor, q, cs, limit = 1000) {
  const doc = editor.state.doc;
  let text = '';
  const posAt = []; // posAt[i] = doc position of text[i]
  doc.descendants((node, pos) => {
    if (node.isText) {
      const t = node.text || '';
      for (let i = 0; i < t.length; i++) posAt.push(pos + i);
      text += t;
    } else if (node.isBlock && text.length && text[text.length - 1] !== '\n') {
      posAt.push(pos); text += '\n';
    }
    return true;
  });
  const out = [];
  let re;
  try { re = new RegExp(escapeRe(q), cs ? 'g' : 'gi'); } catch (_) { return out; }
  let m;
  while ((m = re.exec(text)) && out.length < limit) {
    const i = m.index;
    const len = m[0].length || 1;
    if (i >= posAt.length) break;
    const from = posAt[i];
    const to = (posAt[Math.min(i + len - 1, posAt.length - 1)] || from) + 1;
    const s = Math.max(0, i - 30);
    const e = Math.min(text.length, i + len + 30);
    out.push({
      from, to,
      pre: (s > 0 ? '…' : '') + text.slice(s, i),
      hit: m[0],
      suf: text.slice(i + len, e) + (e < text.length ? '…' : ''),
    });
    if (re.lastIndex <= i) re.lastIndex = i + 1; // zero-width guard
  }
  return out;
}

// Module-scope component: a STABLE type across App re-renders (an inline
// definition would remount — and wipe the query — on every transaction).
function FindPanelImpl({ React, html, editor }) {
  const { useState, useEffect, useRef } = React;
  const [q, setQ] = useState('');
  const [rep, setRep] = useState('');
  const [cs, setCs] = useState(false);
  const [, force] = useState(0);
  const inputRef = useRef(null);
  const listRef = useRef(null);

  const apply = (nq, nrep, ncs) => {
    if (!editor) return;
    try {
      editor.view.dispatch(setSearchState(editor.state.tr, new SearchQuery({ search: nq, caseSensitive: ncs, replace: nrep })));
    } catch (_) {}
  };
  useEffect(() => { apply(q, rep, cs); }, [q, rep, cs]);
  // clear highlights when the panel closes
  useEffect(() => () => { if (editor) try { editor.view.dispatch(setSearchState(editor.state.tr, new SearchQuery({ search: '' }))); } catch (_) {} }, []);
  useEffect(() => { if (inputRef.current) setTimeout(() => inputRef.current.focus(), 30); }, []);

  const matches = (editor && q) ? collectMatches(editor, q, cs) : [];
  const count = matches.length;
  // active = the match the selection currently sits in (drives ↑/↓ highlight)
  let active = -1;
  if (editor && count) {
    const f = editor.state.selection.from;
    active = matches.findIndex((mm) => f >= mm.from && f < mm.to);
  }
  // keep the active row visible as you navigate
  useEffect(() => {
    if (listRef.current) {
      const el = listRef.current.querySelector('.find-hit.sel');
      if (el && el.scrollIntoView) el.scrollIntoView({ block: 'nearest' });
    }
  });

  const scrollToSel = () => {
    try {
      const dom = editor.view.domAtPos(editor.state.selection.from);
      scrollDocTo(dom.node.nodeType === 1 ? dom.node : dom.node.parentElement, { behavior: 'auto' });
    } catch (_) {}
  };
  const jumpTo = (mm) => {
    if (!editor) return;
    try {
      const tr = editor.state.tr.setSelection(TextSelection.create(editor.state.doc, mm.from, mm.to)).scrollIntoView();
      editor.view.dispatch(tr);
      scrollToSel();
    } catch (_) {}
    force((v) => v + 1);
  };
  const run = (cmd) => {
    if (!editor || !q) return;
    try { cmd(editor.state, editor.view.dispatch); } catch (_) {}
    scrollToSel();
    force((v) => v + 1);
  };
  const onKey = (e) => {
    e.stopPropagation();
    if (e.key === 'Enter') { e.preventDefault(); run(e.shiftKey ? findPrev : findNext); }
  };

  if (!editor) return html`<div class="rp-empty">Loading…</div>`;
  return html`
    <div class="find-row">
      <input ref=${inputRef} class="find-in" placeholder="Find…" value=${q}
        onInput=${(e) => setQ(e.target.value)} onKeyDown=${onKey} />
      <button class=${'sb-btn' + (cs ? ' on' : '')} title="Match case" onClick=${() => setCs((v) => !v)}>Aa</button>
    </div>
    <div class="find-row find-nav">
      <div class="find-count">${q ? `${count.toLocaleString()} match${count === 1 ? '' : 'es'}${active >= 0 ? ` · ${active + 1}/${count}` : ''}` : ''}</div>
      <span class="spacer"></span>
      <button class="ui-btn" disabled=${!count} onClick=${() => run(findPrev)} title="Previous (⇧⏎)">↑</button>
      <button class="ui-btn" disabled=${!count} onClick=${() => run(findNext)} title="Next (⏎)">↓</button>
    </div>
    ${count ? html`<div class="find-list" ref=${listRef}>
      ${matches.map((mm, i) => html`<button key=${i + ':' + mm.from} class=${'find-hit' + (i === active ? ' sel' : '')} onMouseDown=${(e) => e.preventDefault()} onClick=${() => jumpTo(mm)}>
        <span class="find-hit-ctx">${mm.pre}<mark>${mm.hit}</mark>${mm.suf}</span>
      </button>`)}
    </div>` : (q ? html`<div class="rp-empty">No matches</div>` : null)}
    <div class="find-row">
      <input class="find-in" placeholder="Replace with…" value=${rep}
        onInput=${(e) => setRep(e.target.value)} onKeyDown=${(e) => e.stopPropagation()} />
    </div>
    <div class="find-row">
      <button class="ui-btn" disabled=${!count} onClick=${() => run(replaceNext)}>Replace</button>
      <button class="ui-btn" disabled=${!count} onClick=${() => run(replaceAll)}>Replace all</button>
    </div>`;
}

export function createFindPanel({ React, html, editor }) {
  return html`<${FindPanelImpl} React=${React} html=${html} editor=${editor} />`;
}
