/**
 * Vector path math: pure bezier helpers (unit-tested) + Paper.js-backed
 * boolean operations (lazy-loaded from esm.sh on first use — Paper is ~200KB,
 * so it must not weigh down the editor's boot).
 *
 * Anchor model (scene.js `path` nodes): `{x, y, inX, inY, outX, outY, type}`
 * with handles RELATIVE to the on-curve point — identical to Paper.js segments
 * (point/handleIn/handleOut), so conversion is direct (no `d` parsing).
 */

// ---------------------------------------------------------------- pure ----

/** Point on the cubic segment from anchor a to anchor b at t. */
export function bezPoint(a, b, t) {
  const p0x = a.x, p0y = a.y;
  const p1x = a.x + (a.outX || 0), p1y = a.y + (a.outY || 0);
  const p2x = b.x + (b.inX || 0), p2y = b.y + (b.inY || 0);
  const p3x = b.x, p3y = b.y;
  const u = 1 - t;
  return {
    x: u * u * u * p0x + 3 * u * u * t * p1x + 3 * u * t * t * p2x + t * t * t * p3x,
    y: u * u * u * p0y + 3 * u * u * t * p1y + 3 * u * t * t * p2y + t * t * t * p3y,
  };
}

/**
 * De Casteljau split of the segment a→b at t. Returns `{ aOut, mid, bIn }`:
 * new OUT handle for a, the inserted mid anchor (with both handles), and the
 * new IN handle for b — so the two halves exactly re-compose the original.
 */
export function splitSegment(a, b, t) {
  const p0 = { x: a.x, y: a.y };
  const p1 = { x: a.x + (a.outX || 0), y: a.y + (a.outY || 0) };
  const p2 = { x: b.x + (b.inX || 0), y: b.y + (b.inY || 0) };
  const p3 = { x: b.x, y: b.y };
  const lerp = (u, v) => ({ x: u.x + (v.x - u.x) * t, y: u.y + (v.y - u.y) * t });
  const q0 = lerp(p0, p1), q1 = lerp(p1, p2), q2 = lerp(p2, p3);
  const r0 = lerp(q0, q1), r1 = lerp(q1, q2);
  const m = lerp(r0, r1);
  return {
    aOut: { outX: q0.x - p0.x, outY: q0.y - p0.y },
    mid: { x: m.x, y: m.y, inX: r0.x - m.x, inY: r0.y - m.y, outX: r1.x - m.x, outY: r1.y - m.y, type: 'smooth' },
    bIn: { inX: q2.x - p3.x, inY: q2.y - p3.y },
  };
}

/** Nearest (segIndex, t, dist) on the path to a point — by sampling. */
export function nearestOnPath(anchors, closed, pt, samples = 24) {
  let best = null;
  const segs = anchors.length - (closed ? 0 : 1);
  for (let i = 0; i < segs; i++) {
    const a = anchors[i], b = anchors[(i + 1) % anchors.length];
    for (let s = 0; s <= samples; s++) {
      const t = s / samples;
      const p = bezPoint(a, b, t);
      const d = Math.hypot(p.x - pt.x, p.y - pt.y);
      if (!best || d < best.dist) best = { seg: i, t, dist: d };
    }
  }
  return best;
}

/** Approximate bbox of a bezier path (samples each segment). */
export function pathBBox(anchors, closed, samples = 40) {
  if (!anchors || !anchors.length) return { x: 0, y: 0, w: 0, h: 0 };
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const see = (p) => { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); };
  see(anchors[0]);
  const segs = anchors.length - (closed ? 0 : 1);
  for (let i = 0; i < segs; i++) {
    const a = anchors[i], b = anchors[(i + 1) % anchors.length];
    for (let s = 1; s <= samples; s++) see(bezPoint(a, b, s / samples));
  }
  return { x: x0, y: y0, w: Math.max(x1 - x0, 0.01), h: Math.max(y1 - y0, 0.01) };
}

/**
 * Shift anchors so the path's bbox starts at (0,0); returns
 * `{ anchors, dx, dy, w, h }` — the node moves by (dx,dy) to compensate.
 * Used after pen-commit and node-edit so the selection bbox hugs the path.
 */
export function normalizeAnchors(anchors, closed) {
  const bb = pathBBox(anchors, closed);
  return {
    anchors: anchors.map((a) => ({ ...a, x: a.x - bb.x, y: a.y - bb.y })),
    dx: bb.x, dy: bb.y, w: bb.w, h: bb.h,
  };
}

// -------------------------------------------------------------- paper ----

let paperPromise = null;
/** Lazy singleton Paper.js scope (headless — 1×1 canvas). */
function getPaper() {
  if (!paperPromise) {
    paperPromise = import('https://esm.sh/paper@0.12.18').then((m) => {
      const paper = m.default || m;
      const scope = new paper.PaperScope();
      scope.setup(new scope.Size(1, 1));
      return scope;
    });
  }
  return paperPromise;
}

// Board flowchart shapes (render.js SHAPE_FN) resolve to paper via their
// computed path data — keeps booleans/convert working for the whole catalog.
import { SHAPE_FN } from './render.js';
import { balloonOutline } from './balloon-geom.js';

/** Build a paper.Path for a scene node, in WORLD coordinates. */
function toPaperItem(paper, node, wtl) {
  let p;
  if (node.type === 'rect' || node.type === 'frame') {
    p = new paper.Path.Rectangle({ point: [0, 0], size: [node.w, node.h], radius: node.cornerRadius || 0 });
  } else if (node.type === 'ellipse') {
    p = new paper.Path.Ellipse({ point: [0, 0], size: [node.w, node.h] });
  } else if (SHAPE_FN[node.type]) {
    p = new paper.Path(SHAPE_FN[node.type](node.w, node.h));
  } else if (node.type === 'polygon' || node.type === 'star') {
    // Build from the same verts the renderer draws.
    const verts = polyVertsLocal(node);
    p = new paper.Path({ segments: verts.map((v) => [v.x, v.y]), closed: true });
  } else if (node.type === 'path') {
    if (node.d) { p = new paper.CompoundPath(node.d); }
    else {
      // a balloon's contour comes from its parameters, so a boolean op or a
      // flatten sees the tail exactly where it is painted
      const anch = node.balloon ? balloonOutline(node) : (node.anchors || []);
      p = new paper.Path({
        segments: anch.map((a) => new paper.Segment(
          new paper.Point(a.x, a.y), new paper.Point(a.inX || 0, a.inY || 0), new paper.Point(a.outX || 0, a.outY || 0),
        )),
        closed: !!node.closed,
      });
    }
  } else {
    return null; // line/text/image are not boolean-able
  }
  if (node.rotation) p.rotate(node.rotation, new paper.Point(node.w / 2, node.h / 2));
  p.translate(new paper.Point(wtl.x, wtl.y));
  return p;
}

// local copy of render.polyVerts (avoid a cross-module import cycle)
function polyVertsLocal(node) {
  const { w, h, type, pointCount = 3, innerRadius = 0.4 } = node;
  const cx = w / 2, cy = h / 2, rx = w / 2, ry = h / 2, pts = [];
  const n = Math.max(3, pointCount | 0);
  if (type === 'star') {
    for (let i = 0; i < n * 2; i++) { const a = -Math.PI / 2 + (i * Math.PI) / n; const r = i % 2 ? innerRadius : 1; pts.push({ x: cx + Math.cos(a) * rx * r, y: cy + Math.sin(a) * ry * r }); }
  } else {
    for (let i = 0; i < n; i++) { const a = -Math.PI / 2 + (i * 2 * Math.PI) / n; pts.push({ x: cx + Math.cos(a) * rx, y: cy + Math.sin(a) * ry }); }
  }
  return pts;
}

/**
 * Boolean op over ≥2 scene nodes (with their world top-lefts). `op` is one of
 * 'unite' | 'subtract' | 'intersect' | 'exclude'. Returns world-space props for
 * a replacement `path` node: `{ x, y, w, h, closed, anchors }` for a simple
 * result, or `{ ..., d }` when the result is a compound path (holes).
 * Returns null if fewer than 2 operands are convertible.
 */
export async function booleanOp(op, nodes, wtls) {
  const paper = await getPaper();
  const items = [];
  for (let i = 0; i < nodes.length; i++) {
    const it = toPaperItem(paper, nodes[i], wtls[i]);
    if (it) items.push(it);
  }
  if (items.length < 2) { items.forEach((i) => i.remove()); return null; }
  let acc = items[0];
  for (let i = 1; i < items.length; i++) {
    const next = acc[op](items[i], { insert: false });
    if (acc !== items[0]) acc.remove();
    acc = next;
  }
  const b = acc.bounds;
  const out = { x: b.x, y: b.y, w: Math.max(b.width, 0.01), h: Math.max(b.height, 0.01), closed: true };
  acc.translate(new paper.Point(-b.x, -b.y)); // localize geometry to (0,0)
  if (acc.className === 'CompoundPath' || (acc.children && acc.children.length > 1)) {
    out.d = acc.pathData;
    out.anchors = [];
  } else {
    const path = acc.className === 'CompoundPath' ? acc.children[0] : acc;
    out.anchors = path.segments.map((s) => ({
      x: s.point.x, y: s.point.y,
      inX: s.handleIn.x, inY: s.handleIn.y, outX: s.handleOut.x, outY: s.handleOut.y,
      type: (s.handleIn.isZero() && s.handleOut.isZero()) ? 'corner' : 'smooth',
    }));
    out.closed = !!path.closed;
    out.d = null;
  }
  items.forEach((i) => { try { i.remove(); } catch (_) {} });
  try { acc.remove(); } catch (_) {}
  return out;
}

/**
 * Convert a primitive (rect/ellipse/polygon/star/frame) to editable path
 * anchors in LOCAL coordinates. Returns `{ anchors, closed }` or null.
 */
export async function toAnchors(node) {
  const paper = await getPaper();
  const it = toPaperItem(paper, { ...node, rotation: 0 }, { x: 0, y: 0 });
  if (!it) return null;
  const segAnchors = (path) => path.segments.map((s) => ({
    x: s.point.x, y: s.point.y,
    inX: s.handleIn.x, inY: s.handleIn.y, outX: s.handleOut.x, outY: s.handleOut.y,
    type: (s.handleIn.isZero() && s.handleOut.isZero()) ? 'corner' : 'smooth',
  }));
  let anchors, closed, holes = null;
  if (it.className === 'CompoundPath') {
    // Keep EVERY subpath: the largest-area one is the outer (editable) contour,
    // the rest become `holes` so the shape's counters survive editing.
    const kids = (it.children || []).filter((c) => c.segments && c.segments.length);
    kids.sort((a, b) => Math.abs(b.area) - Math.abs(a.area));
    anchors = segAnchors(kids[0]);
    closed = !!kids[0].closed;
    if (kids.length > 1) holes = kids.slice(1).map((c) => ({ anchors: segAnchors(c), closed: c.closed !== false }));
  } else {
    anchors = segAnchors(it);
    closed = !!it.closed;
  }
  try { it.remove(); } catch (_) {}
  return { anchors, closed, holes };
}

/**
 * OFFSET a path by `delta` px (positive = outward on a clockwise contour).
 * paperjs-offset (MIT) does the real curve offsetting with joins; when the
 * CDN import fails (offline harness) we fall back to a flatten → per-point
 * normal offset → simplify pipeline — coarser joins, same topology. Local
 * coords in, local anchors out.
 */
let offsetLibPromise = null;
export async function offsetAnchors(anchors, closed, delta, { join = 'round' } = {}) {
  const paper = await getPaper();
  const p = new paper.Path({
    segments: anchors.map((a) => new paper.Segment(new paper.Point(a.x, a.y), new paper.Point(a.inX || 0, a.inY || 0), new paper.Point(a.outX || 0, a.outY || 0))),
    closed,
  });
  const seg = (path) => path.segments.map((s) => ({
    x: s.point.x, y: s.point.y,
    inX: s.handleIn.x, inY: s.handleIn.y, outX: s.handleOut.x, outY: s.handleOut.y,
    type: (s.handleIn.isZero() && s.handleOut.isZero()) ? 'corner' : 'smooth',
  }));
  let out = null;
  try {
    if (!offsetLibPromise) offsetLibPromise = import('https://esm.sh/paperjs-offset@1.0.8');
    const mod = await offsetLibPromise;
    const PaperOffset = mod.PaperOffset || mod.default;
    const off = PaperOffset.offset(p, delta, { join, insert: false });
    const path = off.className === 'CompoundPath'
      ? (off.children || []).slice().sort((a, b) => Math.abs(b.area) - Math.abs(a.area))[0]
      : off;
    if (path && path.segments && path.segments.length >= 2) out = { anchors: seg(path), closed: !!path.closed };
    try { off.remove(); } catch (_) {}
  } catch (_) { /* CDN unavailable → fallback below */ }
  if (!out) {
    // FALLBACK: dense flatten, walk each sample out along its normal, refit.
    const flat = p.clone({ insert: false });
    try { flat.flatten(1); } catch (_) {}
    const pts = flat.segments.map((s) => s.point);
    const N = pts.length;
    if (N >= 2) {
      const moved = pts.map((pt, i) => {
        const prev = pts[(i - 1 + N) % N], next = pts[(i + 1) % N];
        const tx = next.x - prev.x, ty = next.y - prev.y;
        const L = Math.hypot(tx, ty) || 1;
        return { x: pt.x - (ty / L) * delta, y: pt.y + (tx / L) * delta };
      });
      const fp = new paper.Path({ segments: moved.map((m) => [m.x, m.y]), closed });
      try { fp.simplify(1.5); } catch (_) {}
      out = { anchors: seg(fp), closed };
      try { fp.remove(); } catch (_) {}
    }
    try { flat.remove(); } catch (_) {}
  }
  try { p.remove(); } catch (_) {}
  return out;
}

/** Smooth/simplify a hand-drawn path (Paper's fit-curve). Local coords. */
export async function simplifyAnchors(anchors, closed, tolerance = 2.5) {
  const paper = await getPaper();
  const p = new paper.Path({
    segments: anchors.map((a) => new paper.Segment(new paper.Point(a.x, a.y), new paper.Point(a.inX || 0, a.inY || 0), new paper.Point(a.outX || 0, a.outY || 0))),
    closed,
  });
  p.simplify(tolerance);
  const out = p.segments.map((s) => ({
    x: s.point.x, y: s.point.y,
    inX: s.handleIn.x, inY: s.handleIn.y, outX: s.handleOut.x, outY: s.handleOut.y,
    type: (s.handleIn.isZero() && s.handleOut.isZero()) ? 'corner' : 'smooth',
  }));
  try { p.remove(); } catch (_) {}
  return out;
}

/**
 * SMOOTH the bends WITHOUT removing points (unlike simplify). Paper.smooth()
 * fits continuous handles through the existing anchors; we then LERP each
 * anchor's handles from its ORIGINAL to the fully-smoothed value by `strength`
 * (0..1) so the slider is a real continuum: 0 = untouched, 1 = fully rounded.
 * Point positions never move. Local coords.
 */
export async function smoothAnchors(anchors, closed, strength = 1) {
  const paper = await getPaper();
  const p = new paper.Path({
    segments: anchors.map((a) => new paper.Segment(new paper.Point(a.x, a.y), new paper.Point(a.inX || 0, a.inY || 0), new paper.Point(a.outX || 0, a.outY || 0))),
    closed,
  });
  const orig = p.segments.map((s) => ({ ix: s.handleIn.x, iy: s.handleIn.y, ox: s.handleOut.x, oy: s.handleOut.y }));
  try { p.smooth({ type: 'catmull-rom', factor: 0.5 }); } catch (_) { try { p.smooth(); } catch (__) {} }
  const t = Math.max(0, Math.min(1, strength));
  const out = p.segments.map((s, i) => {
    const o = orig[i];
    const ix = o.ix + (s.handleIn.x - o.ix) * t, iy = o.iy + (s.handleIn.y - o.iy) * t;
    const ox = o.ox + (s.handleOut.x - o.ox) * t, oy = o.oy + (s.handleOut.y - o.oy) * t;
    return {
      x: s.point.x, y: s.point.y, inX: ix, inY: iy, outX: ox, outY: oy,
      type: (Math.abs(ix) < 0.01 && Math.abs(iy) < 0.01 && Math.abs(ox) < 0.01 && Math.abs(oy) < 0.01) ? 'corner' : 'smooth',
    };
  });
  try { p.remove(); } catch (_) {}
  return out;
}
