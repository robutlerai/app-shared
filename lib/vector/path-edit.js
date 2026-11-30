/**
 * Point-editing rules for paths, shared by the vector editor and the video
 * editors' point editing. Pure functions over the pathops anchor model
 * (`{x, y, inX, inY, outX, outY, type}`, handles RELATIVE to their point).
 *
 * Written 2026-09-18 after a pen and point-editing audit against Figma and
 * Illustrator (docs/internal/architecture/vector-figma-parity.md §9). What it
 * pins down, and what was wrong before:
 *
 * - HANDLE MIRRORING is per point: 'none' (a corner, each handle moves on its
 *   own), 'angle' (the other handle stays opposite but keeps its own length)
 *   and 'angleLength' (the other handle is the exact opposite), Figma's three
 *   modes. A point's mode comes from its stored type first and its geometry
 *   second. Before: every non-corner point copied angle AND length, so the
 *   smooth points that booleans, conversions and segment splits leave behind
 *   (unequal or single handles) reshaped the neighbouring edge on the first
 *   touch; ⌥ saved the point as smooth, so the next plain drag linked the pair
 *   again; and a segment bend turned its corner points smooth.
 * - REVERSING a path swaps each point's in and out handles. The old ⌘J negated
 *   them, which bends every reversed curve the wrong way.
 * - CUTTING right next to an existing point cuts AT that point instead of
 *   adding a duplicate beside it.
 * - DELETING points either opens the path there (Delete: the points go with
 *   their segments, Figma and Illustrator) or heals it (⇧Delete and the
 *   delete-point tool: the neighbours reconnect through a curve fitted to the
 *   removed stretch, Figma's "delete and heal").
 */

import { bezPoint, splitSegment } from './pathops.js';

/** @typedef {{x:number, y:number, inX?:number, inY?:number, outX?:number, outY?:number, type?:string}} Anchor */
/** @typedef {'none'|'angle'|'angleLength'} Mirror */
/** @typedef {{anchors: Anchor[], closed: boolean}} Run */

// two handles within 3° of a straight line still read as one tangent
const COLLINEAR_COS = Math.cos((3 * Math.PI) / 180);
const TINY = 1e-6;

const lenIn = (a) => Math.hypot(a.inX || 0, a.inY || 0);
const lenOut = (a) => Math.hypot(a.outX || 0, a.outY || 0);

/**
 * How a point's handles move together. The stored type decides when it can
 * (corner = none, smooth = angle, symmetric = angle and length); the geometry
 * overrides it when the handles no longer share a tangent (a kink never
 * mirrors), and decides alone for untyped points.
 * @param {Anchor} a
 * @returns {Mirror}
 */
export function mirrorOf(a) {
  if (!a || a.type === 'corner') return 'none';
  const typed = a.type === 'symmetric' ? 'angleLength' : a.type === 'smooth' ? 'angle' : null;
  const il = lenIn(a), ol = lenOut(a);
  if (il < TINY || ol < TINY) return typed || 'none';
  const cos = -((a.inX || 0) * (a.outX || 0) + (a.inY || 0) * (a.outY || 0)) / (il * ol);
  if (cos < COLLINEAR_COS) return 'none';
  if (typed) return typed;
  return Math.abs(il - ol) <= Math.max(0.5, 0.01 * Math.max(il, ol)) ? 'angleLength' : 'angle';
}

/**
 * The stored type for a mirroring mode.
 * @param {Mirror} m
 * @returns {'corner'|'smooth'|'symmetric'}
 */
export const typeOfMirror = (m) => (m === 'none' ? 'corner' : m === 'angle' ? 'smooth' : 'symmetric');

/**
 * Set one handle to (vx, vy) and let the other follow the point's mirroring.
 * Pass the mode read at DRAG START: re-reading it every move lets an untyped
 * point flip between 'angle' and 'angleLength' as the lengths cross.
 * @param {Anchor} a
 * @param {'in'|'out'} which
 * @param {number} vx
 * @param {number} vy
 * @param {Mirror} [mode]
 * @returns {Anchor}
 */
export function setHandle(a, which, vx, vy, mode = mirrorOf(a)) {
  const out = which === 'out';
  const p = out ? { ...a, outX: vx, outY: vy } : { ...a, inX: vx, inY: vy };
  if (mode === 'none') return p;
  if (mode === 'angleLength') {
    if (out) { p.inX = -vx; p.inY = -vy; } else { p.outX = -vx; p.outY = -vy; }
    return p;
  }
  const L = Math.hypot(vx, vy), oL = out ? lenIn(a) : lenOut(a);
  if (L < TINY || oL < TINY) return p;
  const k = -oL / L;
  if (out) { p.inX = vx * k; p.inY = vy * k; } else { p.outX = vx * k; p.outY = vy * k; }
  return p;
}

/**
 * Unit chord through a point's neighbours (an open path's end uses its one
 * neighbour) and the default handle length for a bare point: a quarter of
 * the chord, at least 14 (the long-standing "Make smooth" length).
 * @param {Anchor[]} anchors
 * @param {number} i
 * @param {boolean} closed
 * @returns {{x:number, y:number, len:number} | null}
 */
function chordAt(anchors, i, closed) {
  const n = anchors.length; if (n < 2) return null;
  const a = anchors[i];
  const prev = i > 0 ? anchors[i - 1] : (closed ? anchors[n - 1] : a);
  const next = i < n - 1 ? anchors[i + 1] : (closed ? anchors[0] : a);
  const vx = next.x - prev.x, vy = next.y - prev.y, L = Math.hypot(vx, vy);
  if (L < TINY) return null;
  return { x: vx / L, y: vy / L, len: Math.max(14, L / 4) };
}

/**
 * Distance from point i to its neighbour on one side (-1 = the previous
 * point, 1 = the next), 0 at an open path's end.
 * @param {Anchor[]} anchors
 * @param {number} i
 * @param {boolean} closed
 * @param {-1|1} dir
 * @returns {number}
 */
function sideLen(anchors, i, closed, dir) {
  const n = anchors.length, j = i + dir;
  const b = j < 0 ? (closed ? anchors[n - 1] : null) : j >= n ? (closed ? anchors[0] : null) : anchors[j];
  const a = anchors[i];
  return b && b !== a ? Math.hypot(b.x - a.x, b.y - a.y) : 0;
}

/**
 * The three-way mirroring setting for selected points, shown to people as
 * the point TYPE (Corner / Smooth / Symmetric). 'none' only unlinks the
 * handles (they stay where they are). The linked modes line the handles up
 * on one tangent, the average of the two directions, and 'angleLength' also
 * evens out their lengths. A bare point gets a handle pair along the chord
 * through its neighbours, and 'angle' pulls a retracted handle opposite a
 * live one out to a third of its own segment (Inkscape's rule): a smooth
 * point needs both, and before 2026-09-19 "Smooth" on a one-handle point
 * changed nothing you could see.
 * @param {Anchor[]} anchors
 * @param {number[]} idxs
 * @param {Mirror} mode
 * @param {boolean} closed
 * @returns {Anchor[]}
 */
export function applyMirror(anchors, idxs, mode, closed) {
  const out = anchors.slice();
  const type = typeOfMirror(mode);
  for (const i of idxs) {
    const a = out[i]; if (!a) continue;
    if (mode === 'none') { out[i] = { ...a, type }; continue; }
    let li = lenIn(a), lo = lenOut(a);
    let ux = 0, uy = 0;
    if (lo > TINY) { ux += (a.outX || 0) / lo; uy += (a.outY || 0) / lo; }
    if (li > TINY) { ux -= (a.inX || 0) / li; uy -= (a.inY || 0) / li; }
    let ul = Math.hypot(ux, uy);
    if (ul < TINY) {
      // bare, or the two handles folded onto each other: use the chord
      const c = chordAt(out, i, closed);
      if (!c) { out[i] = { ...a, type }; continue; }
      ux = c.x; uy = c.y; ul = 1;
      if (li < TINY && lo < TINY) li = lo = c.len;
    }
    ux /= ul; uy /= ul;
    if (mode === 'angle') {
      if (li < TINY && lo > TINY) li = sideLen(out, i, closed, -1) / 3;
      else if (lo < TINY && li > TINY) lo = sideLen(out, i, closed, 1) / 3;
    }
    if (mode === 'angleLength') { const m = li > TINY && lo > TINY ? (li + lo) / 2 : Math.max(li, lo); li = lo = m; }
    out[i] = { ...a, type, outX: ux * lo, outY: uy * lo, inX: -ux * li, inY: -uy * li };
  }
  return out;
}

/**
 * Corner / smooth conversion: Remove handles (corner), the convert
 * tool, a double-click on a point. Corner retracts both handles. Smooth
 * keeps the outgoing handle and mirrors it, or pulls a pair out along the
 * neighbour chord when the point has none.
 * @param {Anchor[]} anchors
 * @param {number[]} idxs
 * @param {'corner'|'smooth'} kind
 * @param {boolean} closed
 * @returns {Anchor[]}
 */
export function convertAnchors(anchors, idxs, kind, closed) {
  const out = anchors.slice();
  for (const i of idxs) {
    const a = out[i]; if (!a) continue;
    if (kind === 'corner') { out[i] = { ...a, type: 'corner', inX: 0, inY: 0, outX: 0, outY: 0 }; continue; }
    let ox = a.outX || 0, oy = a.outY || 0;
    if (!ox && !oy) {
      if (a.inX || a.inY) { ox = -(a.inX || 0); oy = -(a.inY || 0); }
      else {
        const c = chordAt(out, i, closed);
        if (!c) continue;
        ox = c.x * c.len; oy = c.y * c.len;
      }
    }
    out[i] = { ...a, type: 'symmetric', outX: ox, outY: oy, inX: -ox, inY: -oy };
  }
  return out;
}

/**
 * The point double-click: a point with no handles gets a smooth pair, a
 * point with any handle loses them (Illustrator's convert-point click).
 * @param {Anchor[]} anchors
 * @param {number} i
 * @param {boolean} closed
 * @returns {Anchor[]}
 */
export function toggleAnchor(anchors, i, closed) {
  const a = anchors[i]; if (!a) return anchors;
  const bare = !a.inX && !a.inY && !a.outX && !a.outY;
  return convertAnchors(anchors, [i], bare ? 'smooth' : 'corner', closed);
}

/**
 * Bend the segment a0 → b0 so the curve passes through the pointer: moving
 * B(t) by Δ with equal handle deltas δ on both ends gives ΔB = 3t(1−t)·δ, so
 * δ = Δ / (3t(1−t)). Each end then applies its own mirroring to its far
 * handle, so a smooth end stays smooth and a corner stays a corner.
 * @param {Anchor} a0
 * @param {Anchor} b0
 * @param {number} dx
 * @param {number} dy
 * @param {number} t
 * @returns {{a: Anchor, b: Anchor}}
 */
export function bendSegment(a0, b0, dx, dy, t) {
  const tt = Math.min(0.9, Math.max(0.1, t));
  const f = 1 / (3 * tt * (1 - tt));
  return {
    a: setHandle(a0, 'out', (a0.outX || 0) + dx * f, (a0.outY || 0) + dy * f, mirrorOf(a0)),
    b: setHandle(b0, 'in', (b0.inX || 0) + dx * f, (b0.inY || 0) + dy * f, mirrorOf(b0)),
  };
}

/**
 * Reverse a run of points. The curve through them is unchanged: each
 * point's incoming handle becomes its outgoing one and vice versa.
 * @param {Anchor[]} arr
 * @returns {Anchor[]}
 */
export function reverseAnchors(arr) {
  return arr.slice().reverse().map((p) => ({ ...p, inX: p.outX || 0, inY: p.outY || 0, outX: p.inX || 0, outY: p.inY || 0 }));
}

/**
 * The type a point should carry from its handle geometry alone.
 * @param {Anchor} a
 * @returns {'corner'|'smooth'|'symmetric'}
 */
export function typeFromHandles(a) {
  return typeOfMirror(mirrorOf({ ...a, type: undefined }));
}

/**
 * Join two runs end to start (A's last point meets B's first). Points within
 * `merge` of each other become one point, keeping A's incoming and B's
 * outgoing handle; otherwise a straight segment joins them. When the far
 * ends then coincide the result closes.
 * @param {Anchor[]} A
 * @param {Anchor[]} B
 * @param {{merge?: number}} [opts]
 * @returns {Run}
 */
export function joinRuns(A, B, { merge = 0.5 } = {}) {
  const end = A[A.length - 1], start = B[0];
  let anchors;
  if (Math.hypot(end.x - start.x, end.y - start.y) <= merge) {
    const j = { ...end, outX: start.outX || 0, outY: start.outY || 0 };
    anchors = A.slice(0, -1).concat([{ ...j, type: typeFromHandles(j) }], B.slice(1));
  } else {
    anchors = A.concat(B);
  }
  return closeIfMet(anchors, merge);
}

/**
 * Close a run whose two ends sit on the same spot: the last point merges
 * into the first, which takes over its incoming handle.
 * @param {Anchor[]} anchors
 * @param {number} [merge]
 * @returns {Run}
 */
export function closeIfMet(anchors, merge = 0.5) {
  const f = anchors[0], l = anchors[anchors.length - 1];
  if (anchors.length > 2 && Math.hypot(f.x - l.x, f.y - l.y) <= merge) {
    const j = { ...f, inX: l.inX || 0, inY: l.inY || 0 };
    return { anchors: [{ ...j, type: typeFromHandles(j) }, ...anchors.slice(1, -1)], closed: true };
  }
  return { anchors, closed: false };
}

/**
 * Close an open run: merge the ends when they coincide, else add the
 * closing segment (straight, from the handles the ends already have).
 * @param {Anchor[]} anchors
 * @param {number} [merge]
 * @returns {Run}
 */
export function closeRun(anchors, merge = 0.5) {
  const r = closeIfMet(anchors, merge);
  return r.closed ? r : { anchors, closed: anchors.length > 2 };
}

/**
 * Cut a path at (seg, t). A cut within `snap` of an existing point cuts AT
 * that point instead of adding a duplicate beside it. A closed path opens at
 * the cut (one run, both ends on the cut point); an open path splits in two.
 * Returns null when there is nothing to cut (an open path's own end).
 * @param {Anchor[]} anchors
 * @param {boolean} closed
 * @param {number} seg
 * @param {number} t
 * @param {number} [snap]
 * @returns {Run[] | null}
 */
export function cutPath(anchors, closed, seg, t, snap = 0.5) {
  const n = anchors.length; if (n < 2) return null;
  const ib = (seg + 1) % n;
  const a = anchors[seg], b = anchors[ib];
  if (!a || !b) return null;
  const p = bezPoint(a, b, t);
  const work = anchors.slice();
  let at;
  if (Math.hypot(p.x - a.x, p.y - a.y) <= snap) at = seg;
  else if (Math.hypot(p.x - b.x, p.y - b.y) <= snap) at = ib;
  else {
    const sp = splitSegment(a, b, t);
    work[seg] = { ...a, ...sp.aOut };
    work[ib] = { ...b, ...sp.bIn };
    work.splice(seg + 1, 0, sp.mid);
    at = seg + 1;
  }
  if (closed) return [{ anchors: work.slice(at).concat(work.slice(0, at), [{ ...work[at] }]), closed: false }];
  if (at <= 0 || at >= work.length - 1) return null;
  return [{ anchors: work.slice(0, at + 1), closed: false }, { anchors: work.slice(at), closed: false }];
}

/**
 * The pen's "click the last point": retract its outgoing handle so the next
 * segment leaves it straight (Illustrator), keeping the incoming one.
 * @param {Anchor} a
 * @returns {Anchor}
 */
export function dropOutHandle(a) {
  return { ...a, outX: 0, outY: 0, type: 'corner' };
}

/**
 * Move a segment: both of its points travel by (dx, dy) with their handles,
 * so the segment keeps its shape (Figma's plain segment drag).
 * @param {Anchor} a0
 * @param {Anchor} b0
 * @param {number} dx
 * @param {number} dy
 * @returns {{a: Anchor, b: Anchor}}
 */
export function moveSegment(a0, b0, dx, dy) {
  return { a: { ...a0, x: a0.x + dx, y: a0.y + dy }, b: { ...b0, x: b0.x + dx, y: b0.y + dy } };
}

/**
 * The nearest point ON a path to `pt`: coarse samples, then a golden-section
 * refinement around the best one. Sampling alone reads a press right on a
 * long segment as far away when it falls between two samples (a 500px
 * segment sampled 24 times has samples 21px apart), which made point
 * editing miss segments the pointer was plainly on.
 * @param {Anchor[]} anchors
 * @param {boolean} closed
 * @param {{x:number, y:number}} pt
 * @param {number} [samples]
 * @returns {{seg:number, t:number, dist:number, x:number, y:number} | null}
 */
export function nearestPoint(anchors, closed, pt, samples = 24) {
  const n = anchors.length; if (n < 2) return null;
  const segs = n - (closed ? 0 : 1);
  const d2 = (a, b, t) => { const p = bezPoint(a, b, t); const dx = p.x - pt.x, dy = p.y - pt.y; return dx * dx + dy * dy; };
  let seg = 0, t0 = 0, v0 = Infinity;
  for (let i = 0; i < segs; i++) {
    const a = anchors[i], b = anchors[(i + 1) % n];
    for (let s = 0; s <= samples; s++) { const t = s / samples; const v = d2(a, b, t); if (v < v0) { v0 = v; seg = i; t0 = t; } }
  }
  const a = anchors[seg], b = anchors[(seg + 1) % n];
  const G = (Math.sqrt(5) - 1) / 2;
  let lo = Math.max(0, t0 - 1 / samples), hi = Math.min(1, t0 + 1 / samples);
  let x1 = hi - G * (hi - lo), x2 = lo + G * (hi - lo), f1 = d2(a, b, x1), f2 = d2(a, b, x2);
  for (let k = 0; k < 30; k++) {
    if (f1 < f2) { hi = x2; x2 = x1; f2 = f1; x1 = hi - G * (hi - lo); f1 = d2(a, b, x1); }
    else { lo = x1; x1 = x2; f1 = f2; x2 = lo + G * (hi - lo); f2 = d2(a, b, x2); }
  }
  const tr = (lo + hi) / 2;
  const t = d2(a, b, tr) < v0 ? tr : t0;
  const p = bezPoint(a, b, t);
  return { seg, t, dist: Math.hypot(p.x - pt.x, p.y - pt.y), x: p.x, y: p.y };
}

/**
 * What a press in point editing is ON, by distance rather than by which
 * element sits under the pointer: a point (within `point` px), a handle tip
 * of a selected point (`handle` px) or a segment (`seg` px plus half the
 * stroke). A point wins over a segment always, and over a handle unless the
 * handle is the nearer target and the press is not on the point itself.
 * Reaches are SCREEN px; `zoom` converts. Paths are
 * `{ id, anchors, closed, wtl: {x,y}, halfWidth, selected: Set<index>,
 * handles: Set<"i:in"|"i:out"> }`: the handles on screen are both handles of
 * a selected point plus the two handles that shape a selected segment.
 * @param {{x:number, y:number}} wpt world point
 * @param {Array<{id:string, anchors:Anchor[], closed:boolean, wtl:{x:number,y:number}, halfWidth?:number, selected?:Set<number>, handles?:Set<string>}>} paths
 * @param {{zoom?:number, point?:number, handle?:number, seg?:number}} [o]
 * @returns {({kind:'point', id:string, i:number, d:number} | {kind:'handle', id:string, i:number, which:'in'|'out', d:number} | {kind:'seg', id:string, seg:number, t:number, d:number}) | null}
 */
export function editHit(wpt, paths, o = {}) {
  const z = o.zoom || 1, RP = o.point || 10, RH = o.handle || 8, RS = o.seg || 8;
  /** @type {{kind:'point', id:string, i:number, d:number} | null} */
  let pt = null;
  /** @type {{kind:'handle', id:string, i:number, which:'in'|'out', d:number} | null} */
  let hd = null;
  /** @type {{kind:'seg', id:string, seg:number, t:number, d:number} | null} */
  let sg = null;
  for (const P of paths) {
    const A = P.anchors || [];
    const lx = wpt.x - P.wtl.x, ly = wpt.y - P.wtl.y;
    A.forEach((a, i) => {
      const d = Math.hypot(a.x - lx, a.y - ly) * z;
      if (d <= RP && (!pt || d < pt.d)) pt = { kind: 'point', id: P.id, i, d };
      const allH = !!(P.selected && P.selected.has(i));
      if (allH || (P.handles && (P.handles.has(i + ':in') || P.handles.has(i + ':out')))) {
        for (const which of /** @type {Array<'in'|'out'>} */ (['in', 'out'])) {
          if (!allH && !(P.handles && P.handles.has(i + ':' + which))) continue;
          const vx = (which === 'in' ? a.inX : a.outX) || 0, vy = (which === 'in' ? a.inY : a.outY) || 0;
          if (!vx && !vy) continue;
          const dh = Math.hypot(a.x + vx - lx, a.y + vy - ly) * z;
          if (dh <= RH && (!hd || dh < hd.d)) hd = { kind: 'handle', id: P.id, i, which, d: dh };
        }
      }
    });
    if (A.length > 1) {
      const near = nearestPoint(A, !!P.closed, { x: lx, y: ly });
      if (near) {
        const d = near.dist * z;
        if (d <= RS + (P.halfWidth || 0) * z && (!sg || d < sg.d)) sg = { kind: 'seg', id: P.id, seg: near.seg, t: near.t, d };
      }
    }
  }
  if (hd && (!pt || (hd.d < pt.d && pt.d > 4))) return hd;
  return pt || sg || null;
}

/**
 * Sample the stretch of path from point i to point j (walking forward, j
 * may wrap on a closed path) as a polyline, `per` samples per segment.
 * @param {Anchor[]} A
 * @param {number} i
 * @param {number} j
 * @param {number} [per]
 * @returns {{x:number, y:number}[]}
 */
function sampleStretch(A, i, j, per = 16) {
  const n = A.length, pts = [{ x: A[i].x, y: A[i].y }];
  for (let k = i; k !== j; k = (k + 1) % n) {
    const a = A[k], b = A[(k + 1) % n];
    for (let s = 1; s <= per; s++) pts.push(bezPoint(a, b, s / per));
  }
  return pts;
}

/**
 * One cubic from p0 to p3 fitted to the samples: least squares on the two
 * handle lengths with their directions fixed by the tangents t0 / t3, then a
 * few Newton reparameterization rounds (Schneider's fit, the one Paper's
 * simplify uses per segment). Returns the two handle vectors.
 */
function fitCubic(pts, t0, t3) {
  const n = pts.length, p0 = pts[0], p3 = pts[n - 1];
  const chord = Math.hypot(p3.x - p0.x, p3.y - p0.y);
  const floor = chord * 1e-6;
  // chord-length parameters to start from
  let u = [0];
  for (let k = 1; k < n; k++) u.push(u[k - 1] + Math.hypot(pts[k].x - pts[k - 1].x, pts[k].y - pts[k - 1].y));
  const total = u[n - 1] || 1;
  u = u.map((v) => v / total);
  const solve = () => {
    let c00 = 0, c01 = 0, c11 = 0, x0 = 0, x1 = 0;
    for (let k = 0; k < n; k++) {
      const t = u[k], s = 1 - t;
      const b0 = s * s * s, b1 = 3 * s * s * t, b2 = 3 * s * t * t, b3 = t * t * t;
      const ax = t0.x * b1, ay = t0.y * b1, bx = t3.x * b2, by = t3.y * b2;
      c00 += ax * ax + ay * ay; c01 += ax * bx + ay * by; c11 += bx * bx + by * by;
      const rx = pts[k].x - (p0.x * (b0 + b1) + p3.x * (b2 + b3));
      const ry = pts[k].y - (p0.y * (b0 + b1) + p3.y * (b2 + b3));
      x0 += ax * rx + ay * ry; x1 += bx * rx + by * ry;
    }
    const det = c00 * c11 - c01 * c01;
    return det ? [(x0 * c11 - x1 * c01) / det, (c00 * x1 - c01 * x0) / det] : [0, 0];
  };
  let [l0, l3] = solve();
  for (let it = 0; it < 6 && l0 > floor && l3 > floor; it++) {
    // move each sample's parameter to its nearest point on the current fit
    const q1 = { x: p0.x + t0.x * l0, y: p0.y + t0.y * l0 }, q2 = { x: p3.x + t3.x * l3, y: p3.y + t3.y * l3 };
    u = u.map((t, k) => {
      const s = 1 - t, P = pts[k];
      const qx = s * s * s * p0.x + 3 * s * s * t * q1.x + 3 * s * t * t * q2.x + t * t * t * p3.x;
      const qy = s * s * s * p0.y + 3 * s * s * t * q1.y + 3 * s * t * t * q2.y + t * t * t * p3.y;
      const d1x = 3 * (s * s * (q1.x - p0.x) + 2 * s * t * (q2.x - q1.x) + t * t * (p3.x - q2.x));
      const d1y = 3 * (s * s * (q1.y - p0.y) + 2 * s * t * (q2.y - q1.y) + t * t * (p3.y - q2.y));
      const d2x = 6 * (s * (q2.x - 2 * q1.x + p0.x) + t * (p3.x - 2 * q2.x + q1.x));
      const d2y = 6 * (s * (q2.y - 2 * q1.y + p0.y) + t * (p3.y - 2 * q2.y + q1.y));
      const ex = qx - P.x, ey = qy - P.y;
      const den = d1x * d1x + d1y * d1y + ex * d2x + ey * d2y;
      return den ? Math.min(1, Math.max(0, t - (ex * d1x + ey * d1y) / den)) : t;
    });
    [l0, l3] = solve();
  }
  // degenerate or backwards fit: fall back to a third of the chord (Paper's rule)
  if (!(l0 > floor) || !(l3 > floor)) l0 = l3 = chord / 3;
  return { out: { x: t0.x * l0, y: t0.y * l0 }, in: { x: t3.x * l3, y: t3.y * l3 } };
}

/** Unit tangent leaving point k toward k+1 (its out handle, else the chord). */
function tangentOut(A, k, n) {
  const a = A[k], b = A[(k + 1) % n];
  let x = a.outX || 0, y = a.outY || 0;
  if (Math.hypot(x, y) < TINY) { x = (b.x + (b.inX || 0)) - a.x; y = (b.y + (b.inY || 0)) - a.y; }
  if (Math.hypot(x, y) < TINY) { x = b.x - a.x; y = b.y - a.y; }
  const L = Math.hypot(x, y) || 1;
  return { x: x / L, y: y / L };
}
/** Unit tangent arriving at point k from k−1, pointing back along the curve (its in handle). */
function tangentIn(A, k, n) {
  const a = A[k], b = A[(k - 1 + n) % n];
  let x = a.inX || 0, y = a.inY || 0;
  if (Math.hypot(x, y) < TINY) { x = (b.x + (b.outX || 0)) - a.x; y = (b.y + (b.outY || 0)) - a.y; }
  if (Math.hypot(x, y) < TINY) { x = b.x - a.x; y = b.y - a.y; }
  const L = Math.hypot(x, y) || 1;
  return { x: x / L, y: y / L };
}

/**
 * Delete points and HEAL: each run of removed points is replaced by one
 * curve from the surviving neighbours, fitted to the stretch it replaces
 * (Figma's ⇧Delete, the delete-point tool). Keeps at least `min` points
 * (2 open, 3 closed); returns null when that would not be met.
 * @param {Anchor[]} A
 * @param {boolean} closed
 * @param {number[]} idxs
 * @returns {Anchor[] | null}
 */
export function healDelete(A, closed, idxs) {
  const n = A.length;
  const gone = new Set(idxs.filter((i) => i >= 0 && i < n));
  const min = closed ? 3 : 2;
  if (!gone.size || n - gone.size < min) return null;
  const out = A.map((a) => ({ ...a }));
  const keep = [];
  for (let i = 0; i < n; i++) if (!gone.has(i)) keep.push(i);
  // every gap between consecutive survivors that swallowed points gets one fitted curve
  const pairs = [];
  for (let k = 0; k < keep.length - 1; k++) pairs.push([keep[k], keep[k + 1]]);
  if (closed) pairs.push([keep[keep.length - 1], keep[0]]);
  for (const [i, j] of pairs) {
    const span = (j - i + n) % n;
    if (span <= 1) continue; // nothing removed between them
    // a stretch of straight segments stays straight: a polygon that loses a
    // vertex is a polygon with one vertex fewer, not a bulge
    let straight = true;
    for (let k = i; k !== j && straight; k = (k + 1) % n) straight = lenOut(A[k]) < TINY && lenIn(A[(k + 1) % n]) < TINY;
    if (straight) continue;
    const pts = sampleStretch(A, i, j);
    const fit = fitCubic(pts, tangentOut(A, i, n), tangentIn(A, j, n));
    out[i] = { ...out[i], outX: fit.out.x, outY: fit.out.y };
    out[j] = { ...out[j], inX: fit.in.x, inY: fit.in.y };
  }
  // an open path losing an END just gets shorter: the new end keeps its own handles
  return keep.map((k) => out[k]);
}

/**
 * Delete SEGMENTS (select a segment, Delete; Figma and Illustrator): the
 * path opens where each segment was. Segment i runs from point i to point
 * i+1; a closed path's closing segment is n−1. Runs shorter than two points
 * disappear.
 * @param {Anchor[]} A
 * @param {boolean} closed
 * @param {number[]} segs
 * @returns {Anchor[][]}
 */
export function deleteSegments(A, closed, segs) {
  const n = A.length;
  const cut = new Set(segs.filter((i) => i >= 0 && i < (closed ? n : n - 1)));
  if (!cut.size) return [A.slice()];
  const runs = [];
  if (closed) {
    // walk from the point right after a removed segment, all the way round
    const s0 = [...cut][0];
    let cur = [];
    for (let k = 1; k <= n; k++) {
      const i = (s0 + k) % n;
      cur.push(A[i]);
      if (cut.has(i)) { runs.push(cur); cur = []; }
    }
    if (cur.length) runs.push(cur);
  } else {
    let cur = [A[0]];
    for (let i = 0; i < n - 1; i++) {
      if (cut.has(i)) { runs.push(cur); cur = [A[i + 1]]; } else cur.push(A[i + 1]);
    }
    runs.push(cur);
  }
  return runs.filter((r) => r.length >= 2);
}

/**
 * Delete a MIXED selection of points and segments in one go (points and
 * segments are separate selections, 2026-09-19). Without `heal` a removed
 * point takes its segments with it and removed segments open the path; what
 * is left falls into runs of connected points. With `heal` the removed
 * segments still open the path, but removed POINTS heal inside their run
 * (the neighbours reconnect through a fitted curve); a closed path that only
 * loses healed points stays closed. A heal that would leave too few points
 * falls back to removing the points with their segments. Runs shorter than
 * two points disappear.
 * @param {Anchor[]} A
 * @param {boolean} closed
 * @param {number[]} pointIdxs
 * @param {number[]} segIdxs
 * @param {boolean} [heal]
 * @returns {{runs: Anchor[][], closed: boolean}}
 */
export function deleteParts(A, closed, pointIdxs, segIdxs, heal = false) {
  const n = A.length;
  const P = new Set(pointIdxs.filter((i) => i >= 0 && i < n));
  const S = new Set(segIdxs.filter((i) => i >= 0 && i < (closed ? n : n - 1)));
  if (!P.size && !S.size) return { runs: [A.slice()], closed };
  if (heal) {
    if (!S.size) {
      const h = healDelete(A, closed, [...P]);
      if (h) return { runs: [h], closed };
    } else {
      // open at the removed segments, then heal each run's removed points
      const out = [];
      for (const ids of segmentRuns(n, closed, S)) {
        const run = ids.map((k) => A[k]);
        const loc = [];
        ids.forEach((k, j) => { if (P.has(k)) loc.push(j); });
        if (!loc.length) { if (run.length >= 2) out.push(run); continue; }
        const h = healDelete(run, false, loc);
        const rest = h || run.filter((_, j) => !loc.includes(j));
        if (rest.length >= 2) out.push(rest);
      }
      return { runs: out, closed: false };
    }
  }
  const keptPt = (i) => !P.has(i);
  const keptSeg = (i) => !S.has(i) && keptPt(i) && keptPt((i + 1) % n);
  const runs = [];
  let cur = [];
  if (closed) {
    let b = -1;
    for (let i = 0; i < n; i++) if (!keptSeg(i)) { b = i; break; }
    if (b < 0) return { runs: [A.slice()], closed: true };
    for (let k = 1; k <= n; k++) {
      const i = (b + k) % n;
      if (keptPt(i)) cur.push(A[i]);
      if (!keptSeg(i)) { if (cur.length) runs.push(cur); cur = []; }
    }
    if (cur.length) runs.push(cur);
  } else {
    for (let i = 0; i < n; i++) {
      if (keptPt(i)) cur.push(A[i]);
      if (i === n - 1 || !keptSeg(i)) { if (cur.length) runs.push(cur); cur = []; }
    }
  }
  return { runs: runs.filter((r) => r.length >= 2), closed: false };
}

/** The index runs a path falls into when the segments in S are removed. */
function segmentRuns(n, closed, S) {
  const runs = [];
  let cur = [];
  if (closed) {
    const s0 = [...S][0];
    for (let k = 1; k <= n; k++) {
      const i = (s0 + k) % n;
      cur.push(i);
      if (S.has(i)) { runs.push(cur); cur = []; }
    }
    if (cur.length) runs.push(cur);
  } else {
    cur = [0];
    for (let i = 0; i < n - 1; i++) {
      if (S.has(i)) { runs.push(cur); cur = [i + 1]; } else cur.push(i + 1);
    }
    runs.push(cur);
  }
  return runs;
}

/**
 * Delete points and OPEN the path there: the points go together with the
 * segments touching them (Figma's Delete, Illustrator's). A closed path
 * opens into one run; an open path can fall into several. Runs shorter than
 * two points disappear.
 * @param {Anchor[]} A
 * @param {boolean} closed
 * @param {number[]} idxs
 * @returns {Anchor[][]}
 */
export function deleteSplit(A, closed, idxs) {
  const n = A.length;
  const gone = new Set(idxs.filter((i) => i >= 0 && i < n));
  if (!gone.size) return [A.slice()];
  const runs = [];
  let cur = [];
  if (closed) {
    // start right after a removed point so every run is contiguous
    const first = [...gone][0];
    for (let s = 1; s <= n; s++) {
      const k = (first + s) % n;
      if (gone.has(k)) { if (cur.length) runs.push(cur); cur = []; } else cur.push(A[k]);
    }
    if (cur.length) runs.push(cur);
  } else {
    for (let k = 0; k < n; k++) {
      if (gone.has(k)) { if (cur.length) runs.push(cur); cur = []; } else cur.push(A[k]);
    }
    if (cur.length) runs.push(cur);
  }
  return runs.filter((r) => r.length >= 2);
}
