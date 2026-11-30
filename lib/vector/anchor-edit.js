/**
 * Anchor (vertex) editing — the shared core of the vector stack's path
 * editor: rotation baking, ink-aware anchor access/patching, anchor-type
 * ops, segment bend/insert math hooks, and the overlay renderer (anchor
 * squares, bezier handles, ink spine guide).
 *
 * The POINTER LADDER stays per-editor (each editor owns its drag engine);
 * this module supplies everything the ladder calls:
 *
 *   editAnchorsOf(n)                       — spine for ink, anchors otherwise
 *   makePatchEdit({scene, onFinalize})     — ink-aware live/finalize writes
 *   bakeRotation({scene}, id)              — anchors absorb node rotation
 *   exitNormalize({scene}, id)             — re-fit bounds on exit
 *   setAnchorTypes({scene}, id, idxs, kind, patchEdit)
 *   createAnchorOverlay({React, html})     — the edit-mode SVG overlay
 */

import { normalizeAnchors, bezPoint } from './pathops.js';
import { strokeOutline, spineSamples, spineOf, ensureFreehand } from './ink-brush.js';
import { convertAnchors } from './path-edit.js';

export { spineOf };

/** Vertex editing operates on the node's anchors — or, for INK strokes, on
 *  their SPINE (the outline regenerates live; brushes stay brushes). */
export const editAnchorsOf = (n) => (n.ink ? spineOf(n) : n.anchors) || [];

/** Anchors absorb the node's rotation so vertex edits happen unrotated. */
export function bakeRotation({ scene }, id) {
  const n = scene.readNode(id);
  if (!n || !n.rotation || !n.anchors || !n.anchors.length) return;
  const rad = n.rotation * Math.PI / 180, cx = n.w / 2, cy = n.h / 2;
  const cos = Math.cos(rad), sin = Math.sin(rad);
  const rotP = (x, y) => ({ x: cx + (x - cx) * cos - (y - cy) * sin, y: cy + (x - cx) * sin + (y - cy) * cos });
  const rotV = (x, y) => ({ x: x * cos - y * sin, y: x * sin + y * cos });
  const anchors = n.anchors.map((a) => { const p = rotP(a.x, a.y); const i = rotV(a.inX || 0, a.inY || 0); const o = rotV(a.outX || 0, a.outY || 0); return { ...a, x: p.x, y: p.y, inX: i.x, inY: i.y, outX: o.x, outY: o.y }; });
  const norm = normalizeAnchors(anchors, n.closed);
  scene.patchNode(id, { anchors: norm.anchors, rotation: 0, x: n.x + norm.dx, y: n.y + norm.dy, w: norm.w, h: norm.h });
}

/**
 * Ink-aware anchor writes. Mid-drag keeps the node origin fixed (no
 * renormalize → no frame jumps); `finalize` renormalizes (and re-outlines
 * ink from the spine). `onFinalize(id, anchors)` fires after a finalizing
 * write — the video editor hooks anchor auto-keys there.
 */
export function makePatchEdit({ scene, onFinalize, onNormalized }) {
  ensureFreehand(); // warm the sync outline path before the first live drag
  // A finalizing write and what the host hangs off it (the video's
  // auto-keys, one per changed point) are ONE undo step: every captured
  // write seals its own, so a keyed segment drag took three ⌘Z presses, the
  // first two changing nothing visible (2026-09-19). Nested holds collapse.
  return function patchEdit(id, newAnchors, { finalize } = {}) {
    const release = finalize && scene.undo && scene.undo.hold ? scene.undo.hold() : null;
    try { patchEditNow(id, newAnchors, finalize); } finally { if (release) release(); }
  };
  function patchEditNow(id, newAnchors, finalize) {
    const n = scene.readNode(id); if (!n) return;
    if (n.ink) {
      const outlinePts = newAnchors.length >= 2 ? spineSamples(newAnchors) : null;
      if (!outlinePts) return;
      const ol = strokeOutline(outlinePts, n.ink.brush, n.ink.width);
      if (!ol) return; // freehand still loading — skip this frame
      const outline = ol.map(([x, y]) => ({ x, y, inX: 0, inY: 0, outX: 0, outY: 0, type: 'corner' }));
      if (finalize) {
        const norm = normalizeAnchors(outline, true);
        const spine = newAnchors.map((a) => ({ ...a, x: a.x - norm.dx, y: a.y - norm.dy }));
        scene.patchNode(id, { anchors: norm.anchors, x: n.x + norm.dx, y: n.y + norm.dy, w: norm.w, h: norm.h, closed: true, ink: { ...n.ink, spine } });
        // local coords rebased by (dx,dy) — hosts with keyframed anchors
        // must rebase the key VALUES too or animation jumps
        if (onNormalized && (Math.abs(norm.dx) > 0.001 || Math.abs(norm.dy) > 0.001)) onNormalized(id, norm.dx, norm.dy);
      } else {
        scene.patchNode(id, { anchors: outline, ink: { ...n.ink, spine: newAnchors } }, { capture: false });
      }
    } else {
      scene.patchNode(id, { anchors: newAnchors }, finalize ? {} : { capture: false });
    }
    if (finalize && onFinalize) onFinalize(id, newAnchors);
  }
}

/** Re-fit the node bounds to its anchors when leaving vertex mode. */
export function exitNormalize({ scene }, id, patchEdit, onNormalized) {
  const n = scene.readNode(id); if (!n) return;
  if (n.ink) {
    const spine = spineOf(n);
    if (spine && spine.length >= 2 && patchEdit) patchEdit(id, spine, { finalize: true });
    return;
  }
  if (n.anchors && n.anchors.length) {
    const norm = normalizeAnchors(n.anchors, n.closed);
    if (Math.abs(norm.dx) > 0.01 || Math.abs(norm.dy) > 0.01 || Math.abs(norm.w - n.w) > 0.01 || Math.abs(norm.h - n.h) > 0.01) {
      scene.patchNode(id, { anchors: norm.anchors, x: n.x + norm.dx, y: n.y + norm.dy, w: norm.w, h: norm.h });
      if (onNormalized && (Math.abs(norm.dx) > 0.001 || Math.abs(norm.dy) > 0.001)) onNormalized(id, norm.dx, norm.dy);
    }
  }
}

/** Make the selected anchors corner / smooth (tangent inferred when bare).
 *  The rules live in path-edit.js (convertAnchors): an open path's end takes
 *  its tangent from its one neighbour, and a point with only an incoming
 *  handle mirrors that instead of collapsing to nothing. */
export function setAnchorTypes({ scene }, id, idxs, kind, patchEdit) {
  const n = scene.readNode(id); if (!n) return;
  const A = editAnchorsOf(n);
  if (!A.length) return;
  const anchors = convertAnchors(A, idxs, kind, n.ink ? false : !!n.closed);
  if (patchEdit) patchEdit(id, anchors, { finalize: true });
  else scene.patchNode(id, { anchors });
}

/**
 * The edit-mode overlay: anchor squares (drag-select aware), bezier handle
 * pairs for selected anchors, the dashed spine guide for ink. All hit
 * targets carry data-anchor / data-bezhandle for the host's pointer ladder.
 * Props: { node, wtl {x,y}, W2S, selAnchors:Set, onToggleType(i, anchor) }
 */
export function createAnchorOverlay({ React, html }) {
  // `handles` (optional Set of "i:in" / "i:out"): handles on screen besides
  // both of every selected point's, i.e. the two that shape a selected
  // segment. A retracted (zero-length) handle is not drawn: it sat on its
  // point and covered it.
  return function AnchorOverlay({ node, wtl, W2S, selAnchors, onToggleType, handles }) {
    const n = node;
    if (!n) return null;
    const A = editAnchorsOf(n);
    if (!A.length) return null;
    const pts = A.map((a) => W2S({ x: wtl.x + a.x, y: wtl.y + a.y }));
    const spineGuide = n.ink ? (() => {
      let dd = `M ${pts[0].x} ${pts[0].y}`;
      for (let i = 1; i < pts.length; i++) {
        const p = A[i - 1], c = A[i];
        const cp1 = W2S({ x: wtl.x + p.x + (p.outX || 0), y: wtl.y + p.y + (p.outY || 0) });
        const cp2 = W2S({ x: wtl.x + c.x + (c.inX || 0), y: wtl.y + c.y + (c.inY || 0) });
        dd += ` C ${cp1.x} ${cp1.y} ${cp2.x} ${cp2.y} ${pts[i].x} ${pts[i].y}`;
      }
      return html`<path d=${dd} fill="none" stroke="#9747ff" stroke-width="1" stroke-dasharray="3 3" opacity="0.7" />`;
    })() : null;
    return html`<g class="edit-overlay">
      ${spineGuide}
      ${A.map((a, i) => {
        const all = selAnchors.has(i);
        const sides = ['in', 'out'].filter((w) => all || (handles && handles.has(i + ':' + w)));
        if (!sides.length) return null;
        const p = pts[i];
        return html`<g key=${'h' + i}>${sides.map((w) => {
          const vx = a[w + 'X'] || 0, vy = a[w + 'Y'] || 0;
          if (!vx && !vy) return null;
          const h = W2S({ x: wtl.x + a.x + vx, y: wtl.y + a.y + vy });
          return html`<g key=${w}>
            <line x1=${p.x} y1=${p.y} x2=${h.x} y2=${h.y} stroke="#9747ff" stroke-width="1" />
            <circle data-bezhandle=${i + ':' + w} cx=${h.x} cy=${h.y} r="4" fill="#fff" stroke="#9747ff" stroke-width="1.5" />
          </g>`;
        })}</g>`;
      })}
      ${A.map((a, i) => html`<rect key=${'a' + i} data-anchor=${i} x=${pts[i].x - 4} y=${pts[i].y - 4} width="8" height="8" rx="1.5"
        fill=${selAnchors.has(i) ? '#9747ff' : '#fff'} stroke="#9747ff" stroke-width="1.5" style=${{ cursor: 'move' }}
        onDoubleClick=${(e) => { e.stopPropagation(); onToggleType && onToggleType(i, a); }} />`)}
    </g>`;
  };
}

export { bezPoint };
