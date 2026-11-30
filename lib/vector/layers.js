/**
 * Layers panel (left) — the scene tree, top-of-stack first (Figma order).
 *
 * Select (click / shift-click), inline rename (double-click), visibility +
 * lock toggles, and HTML5 drag to REORDER and REPARENT: drop on a row's upper/
 * lower third = before/after that sibling (order via `orderBetween` — one node
 * write, no renumber storm); drop on a container's middle = into it (coords
 * rebaked by `scene.reparent` so the node stays put on canvas).
 */

import { orderBetween } from './scene.js';

export function createLayers({ React, html, scene }) {
  const { useState, useEffect, useRef } = React;

  // Lucide icon paths (MIT) — the layers tree renders real SVGs, not unicode
  // glyphs (design review). `svg(path)` wraps a path set in a 16px lucide frame.
  const P = {
    frame: '<line x1="22" x2="2" y1="6" y2="6"/><line x1="22" x2="2" y1="18" y2="18"/><line x1="6" x2="6" y1="2" y2="22"/><line x1="18" x2="18" y1="2" y2="22"/>',
    group: '<path d="M3 7V5a2 2 0 0 1 2-2h2"/><path d="M17 3h2a2 2 0 0 1 2 2v2"/><path d="M21 17v2a2 2 0 0 1-2 2h-2"/><path d="M7 21H5a2 2 0 0 1-2-2v-2"/><rect width="7" height="7" x="8.5" y="8.5" rx="1"/>',
    rect: '<rect width="18" height="18" x="3" y="3" rx="2"/>',
    ellipse: '<circle cx="12" cy="12" r="9"/>',
    line: '<line x1="5" y1="19" x2="19" y2="5"/>',
    polygon: '<path d="M12 2.5 21 9.4l-3.5 10.8h-11L3 9.4z"/>',
    star: '<polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/>',
    text: '<path d="M17 6.1H3"/><path d="M21 12.1H3"/><path d="M15.1 18H3"/>',
    path: '<path d="M12 19l7-7 3 3-7 7-3-3z"/><path d="M18 13l-1.5-7.5L2 2l3.5 14.5L13 18l5-5z"/><path d="M2 2l7.586 7.586"/><circle cx="11" cy="11" r="2"/>',
    image: '<rect width="18" height="18" x="3" y="3" rx="2" ry="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/>',
    diamond: '<path d="M2.7 10.3a2.41 2.41 0 0 0 0 3.41l7.59 7.59a2.41 2.41 0 0 0 3.41 0l7.59-7.59a2.41 2.41 0 0 0 0-3.41L13.7 2.71a2.41 2.41 0 0 0-3.41 0Z"/>',
    triangle: '<path d="M13.73 4a2 2 0 0 0-3.46 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/>',
    cross: '<path d="M18 3a2 2 0 0 1 2 2v2a2 2 0 0 1-2 2h-2v2a2 2 0 0 1-2 2h-2v2a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2v-2H4a2 2 0 0 1-2-2v-2a2 2 0 0 1 2-2h2V8a2 2 0 0 1 2-2h2V4a2 2 0 0 1 2-2Z"/>',
    hexagon: '<path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/>',
    cylinder: '<ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M3 5v14a9 3 0 0 0 18 0V5"/>',
    edge: '<line x1="5" y1="12" x2="19" y2="12"/><polyline points="12 5 19 12 12 19"/>',
    // component (filled diamond grid, lucide component) + instance (hollow diamond)
    component: '<path d="M15.536 11.293a1 1 0 0 0 0 1.414l2.376 2.377a1 1 0 0 0 1.414 0l2.377-2.377a1 1 0 0 0 0-1.414l-2.377-2.377a1 1 0 0 0-1.414 0z"/><path d="M2.297 11.293a1 1 0 0 0 0 1.414l2.377 2.377a1 1 0 0 0 1.414 0l2.377-2.377a1 1 0 0 0 0-1.414L6.088 8.916a1 1 0 0 0-1.414 0z"/><path d="M8.916 17.912a1 1 0 0 0 0 1.415l2.377 2.376a1 1 0 0 0 1.414 0l2.377-2.376a1 1 0 0 0 0-1.415l-2.377-2.376a1 1 0 0 0-1.414 0z"/><path d="M8.916 4.674a1 1 0 0 0 0 1.414l2.377 2.376a1 1 0 0 0 1.414 0l2.377-2.376a1 1 0 0 0 0-1.414l-2.377-2.377a1 1 0 0 0-1.414 0z"/>',
    instance: '<path d="M2.7 10.3a2.41 2.41 0 0 0 0 3.41l7.59 7.59a2.41 2.41 0 0 0 3.41 0l7.59-7.59a2.41 2.41 0 0 0 0-3.41L13.7 2.71a2.41 2.41 0 0 0-3.41 0Z"/>',
    // lucide lock / lock-open / eye / eye-off — for the row action buttons
    lock: '<rect width="18" height="11" x="3" y="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
    lockOpen: '<rect width="18" height="11" x="3" y="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 9.9-1"/>',
    pin: '<path d="M12 17v5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"/>',
    eye: '<path d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0"/><circle cx="12" cy="12" r="3"/>',
    eyeOff: '<path d="M10.733 5.076a10.744 10.744 0 0 1 11.205 6.575 1 1 0 0 1 0 .696 10.747 10.747 0 0 1-1.444 2.49"/><path d="M14.084 14.158a3 3 0 0 1-4.242-4.242"/><path d="M17.479 17.499a10.75 10.75 0 0 1-15.417-5.151 1 1 0 0 1 0-.696 10.75 10.75 0 0 1 4.446-5.143"/><path d="m2 2 20 20"/>',
  };
  const svg = (paths) => html`<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" dangerouslySetInnerHTML=${{ __html: paths || '' }} />`;
  const ICON = P; // node-type key → lucide path set

  return function Layers({ sel, setSel, edit , topFilter }) {
    const [, force] = useState(0);
    const [renaming, setRenaming] = useState(null); // node id being renamed
    const [toggled, setToggled] = useState(() => new Set()); // containers flipped from their default open/closed
    // Groups (e.g. released SVG art) start COLLAPSED so the hierarchy is tidy;
    // frames stay open so workspace structure is visible.
    const defaultOpen = (n) => n.type !== 'group';
    const [drop, setDrop] = useState(null); // { id, pos: 'before'|'after'|'inside' }
    const dragId = useRef(null);
    const lastClick = useRef(null); // anchor row for shift-range selection
    const treeRef = useRef(null);
    useEffect(() => { const on = () => force((v) => v + 1); scene.nodes.observeDeep(on); return () => scene.nodes.unobserveDeep(on); }, []);

    // AUTO-REVEAL: a canvas selection scrolls its row into view + flashes it
    // (ancestors are already forced open below). Skip when the click came from
    // the panel itself (the row is under the pointer — a scroll would fight it).
    const selKey = [...(sel || [])].join(',');
    useEffect(() => {
      const root = treeRef.current;
      if (!root || !sel || sel.size !== 1) return;
      const row = root.querySelector('[data-lid="' + CSS.escape([...sel][0]) + '"]');
      if (!row || row.matches(':hover')) return;
      row.scrollIntoView({ block: 'nearest' });
      row.classList.add('flash');
      const t = setTimeout(() => row.classList.remove('flash'), 700);
      return () => clearTimeout(t);
    }, [selKey]);

    const tree0 = scene.tree();
    const tree = topFilter ? tree0.filter(topFilter) : tree0;
    const byId = scene.allNodes();

    // Highlight = current selection PLUS any path being vertex-edited, so the
    // active object is always reflected in the tree. Every ancestor of a
    // highlighted node is forced OPEN so its row is visible (Figma reveals the
    // selection). The ancestor walk is bounded + try/caught so a malformed
    // parent chain can never spin or crash the render (regression 2026-07-10).
    const hi = new Set([...(sel || []), ...(edit || [])]);
    const revealed = new Set();
    try {
      hi.forEach((id) => { let p = byId[id] && byId[id].parent, g = 0; while (p && !revealed.has(p) && g++ < 5000) { revealed.add(p); p = byId[p] && byId[p].parent; } });
    } catch (_) { revealed.clear(); }
    const isOpen = (n) => revealed.has(n.id) || (toggled.has(n.id) ? !defaultOpen(n) : defaultOpen(n));

    // Flat list of visible rows in on-screen order (top-of-stack first), so
    // shift-click can select an inclusive range like a file list.
    const flatVisible = [];
    (function walk(nodes) { [...nodes].reverse().forEach((n) => { flatVisible.push(n.id); if (n.children && n.children.length) walk(n.children); }); })(tree);

    const isDescendant = (maybeChild, ancestor) => {
      let p = byId[maybeChild] && byId[maybeChild].parent;
      while (p) { if (p === ancestor) return true; p = byId[p] && byId[p].parent; }
      return false;
    };

    const onDrop = (target, pos) => {
      const src = dragId.current; dragId.current = null; setDrop(null);
      if (!src || src === target || isDescendant(target, src)) return;
      const t = byId[target]; if (!t) return;
      if (pos === 'inside') { scene.reparent(src, target); return; }
      // Visual list shows HIGHEST order first → "before" (visually above the
      // target) = order ABOVE target; "after" = order below it.
      const sibs = scene.childrenOf(t.parent ?? null).filter((s) => s.id !== src);
      const i = sibs.findIndex((s) => s.id === target);
      let order;
      if (pos === 'before') { const above = sibs[i + 1]; order = orderBetween(t.order, above ? above.order : null); }
      else { const below = sibs[i - 1]; order = orderBetween(below ? below.order : null, t.order); }
      scene.reparent(src, t.parent ?? null, order);
    };

    const rowFor = (n, depth) => {
      const isContainer = n.type === 'frame' || n.type === 'group';
      const d = drop && drop.id === n.id ? drop.pos : null;
      return html`
        <div key=${n.id}>
          <div class=${'ve-lrow' + (hi.has(n.id) ? ' on' : '') + (d ? ' drop-' + d : '')}
            data-lid=${n.id}
            style=${{ paddingLeft: 8 + depth * 14 + 'px' }}
            draggable=${renaming !== n.id}
            onDragStart=${(e) => { dragId.current = n.id; e.dataTransfer.effectAllowed = 'move'; }}
            onDragOver=${(e) => {
              e.preventDefault();
              const r = e.currentTarget.getBoundingClientRect();
              const frac = (e.clientY - r.top) / r.height;
              const pos = isContainer && frac > 0.3 && frac < 0.7 ? 'inside' : frac < 0.5 ? 'before' : 'after';
              setDrop((p) => (p && p.id === n.id && p.pos === pos) ? p : { id: n.id, pos });
            }}
            onDragLeave=${() => setDrop((p) => p && p.id === n.id ? null : p)}
            onDrop=${(e) => { e.preventDefault(); onDrop(n.id, drop && drop.id === n.id ? drop.pos : 'before'); }}
            onClick=${(e) => {
              const id = n.id;
              // Shift-click = inclusive range from the anchor row to this one.
              if (e.shiftKey && lastClick.current && lastClick.current !== id) {
                const a = flatVisible.indexOf(lastClick.current), b = flatVisible.indexOf(id);
                if (a !== -1 && b !== -1) {
                  const [lo, hi] = a < b ? [a, b] : [b, a];
                  const next = new Set(sel);
                  flatVisible.slice(lo, hi + 1).forEach((x) => next.add(x));
                  setSel(next);
                  return;
                }
              }
              // Cmd/Ctrl-click = toggle this row; plain click = select only it.
              if (e.metaKey || e.ctrlKey) {
                const next = new Set(sel);
                next.has(id) ? next.delete(id) : next.add(id);
                setSel(next); lastClick.current = id;
                return;
              }
              setSel(new Set([id])); lastClick.current = id;
            }}
            onDoubleClick=${() => setRenaming(n.id)}>
            ${isContainer && n.children && n.children.length
              ? html`<span class=${'ve-lcaret' + (isOpen(n) ? '' : ' closed')} onClick=${(e) => { e.stopPropagation(); setToggled((s) => { const ns = new Set(s); ns.has(n.id) ? ns.delete(n.id) : ns.add(n.id); return ns; }); }}>▾</span>`
              : html`<span class="ve-lcaret empty"></span>`}
            <span class=${'ve-licon' + (n.component || n.type === 'instance' ? ' comp' : '')}>${svg(n.component ? ICON.component : ICON[n.type] || ICON.rect)}</span>
            ${renaming === n.id
              ? html`<input class="ve-lrename" defaultValue=${n.name || ''} autoFocus
                  onKeyDown=${(e) => { e.stopPropagation(); if (e.key === 'Enter' || e.key === 'Escape') { if (e.key === 'Enter') scene.patchNode(n.id, { name: e.target.value }); setRenaming(null); } }}
                  onBlur=${(e) => { scene.patchNode(n.id, { name: e.target.value }); setRenaming(null); }}
                  onClick=${(e) => e.stopPropagation()} />`
              : html`<span class=${'ve-lname' + (n.visible === false ? ' off' : '')}>${n.name || n.type}</span>`}
            ${/* THREE lock states, one button cycle: unlocked → PINNED (the
                 node stays put, its contents remain editable — ⌘L) → LOCKED
                 (nothing inside moves + the frame stops capturing drops —
                 ⌘⇧L) → unlocked. */ null}
            <button class=${'ve-lbtn' + (n.locked || n.pinned ? ' show' : '')}
              title=${n.locked ? 'Locked — nothing inside moves (click to unlock)' : n.pinned ? 'Pinned — stays put, contents editable (click to lock fully)' : 'Pin in place (click again to lock fully)'}
              onClick=${(e) => { e.stopPropagation(); scene.patchNode(n.id, n.locked ? { locked: false, pinned: false } : n.pinned ? { pinned: false, locked: true } : { pinned: true, locked: false }); }}>
              ${svg(n.locked ? ICON.lock : n.pinned ? ICON.pin : ICON.lockOpen)}</button>
            <button class=${'ve-lbtn' + (n.visible === false ? ' show' : '')} title=${n.visible === false ? 'Show' : 'Hide'} onClick=${(e) => { e.stopPropagation(); scene.patchNode(n.id, { visible: n.visible === false }); }}>${svg(n.visible === false ? ICON.eyeOff : ICON.eye)}</button>
          </div>
          ${n.children && n.children.length && isOpen(n) ? [...n.children].reverse().map((c) => rowFor(c, depth + 1)) : null}
        </div>`;
    };

    return html`<div class="ve-ltree" ref=${treeRef} onDragEnd=${() => { dragId.current = null; setDrop(null); }}>
      ${tree.length === 0 ? html`<div class="ve-empty">No layers yet — draw something.</div>` : null}
      ${[...tree].reverse().map((n) => rowFor(n, 0))}
    </div>`;
  };
}
