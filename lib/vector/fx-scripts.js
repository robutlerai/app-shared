/**
 * fx-scripts.js — GEOMETRY EFFECT scripts + the pure math they run on.
 *
 * The Illustrator warp/distort family (arc…twist, pucker & bloat…zigzag)
 * shipped as EFFECT SCRIPTS: ordinary sandbox scripts (forkable, publishable,
 * installable) whose code is ~10 lines because the heavy math lives here and
 * reaches the sandbox as `api.fx` (injected via createScripting helpers).
 *
 * Every function is PURE — anchors in, anchors out, seeded randomness only
 * (mulberry32) — so a pathFx stack recomputed from its stored base renders
 * byte-identical on every CRDT client. No zoom, no Date, no Math.random.
 *
 * Two families, two mechanisms:
 *   WARPS   — bbox envelope maps (u,v)→(x,y). Anchors AND handles map through
 *             the envelope after `subdivide` (a straight edge crossing a
 *             bulge must gain the points to bend — splitSegment/de Casteljau).
 *   DISTORT — per-anchor operations (radial pull, seeded jitter, midpoint
 *             zigzag). No envelope, no subdivision unless the op inserts
 *             points itself.
 *
 * An effect script's CONTRACT (what makes it stackable in node.pathFx):
 * mutate ONLY args.id via api.cmd('setPath'), read via api.cmd('getNode'),
 * and be a pure function of (current anchors, params). The pathFx driver
 * restores the stored base and replays the enabled stack in order.
 */

import { splitSegment, pathBBox, bezPoint } from './pathops.js';

// ---------------------------------------------------------------- rng ----
/** Deterministic uint32 PRNG — the doc is a CRDT; every client must agree. */
export function mulberry32(seed) {
  let t = seed >>> 0;
  return () => {
    t = (t + 0x6D2B79F5) >>> 0;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------------------------------------------------------- subdivide ----
/** Split every segment into `n` equal-t pieces (curve shape preserved via
 *  repeated de Casteljau) so an envelope map has enough points to actually
 *  bend straight edges. Original anchors keep their identity (and land at
 *  stride `n` in the result — zigzag leans on that). */
export function subdivide(anchors, closed, n = 3) {
  if (!Array.isArray(anchors) || anchors.length < 2 || n <= 1) return (anchors || []).map((a) => ({ ...a }));
  const src = anchors.map((a) => ({ ...a }));
  const segs = closed ? src.length : src.length - 1;
  const out = [];
  for (let i = 0; i < segs; i++) {
    const a = src[i], b = src[(i + 1) % src.length];
    let curA = a;
    const curB = { ...b }; // its in-handle shrinks split by split
    const mids = [];
    for (let k = n; k > 1; k--) {
      const s = splitSegment(curA, curB, 1 / k); // equal-t partition of the remainder
      curA.outX = s.aOut.outX; curA.outY = s.aOut.outY;
      curB.inX = s.bIn.inX; curB.inY = s.bIn.inY;
      mids.push(s.mid);
      curA = s.mid;
    }
    b.inX = curB.inX; b.inY = curB.inY; // final shortened in-handle sticks
    out.push(a, ...mids);
  }
  if (!closed) out.push(src[src.length - 1]);
  return out;
}

// -------------------------------------------------------------- warps ----
/** Map anchors + handles through fn(x, y) → {x, y} (absolute coords). */
export function mapAnchors(anchors, fn) {
  return anchors.map((a) => {
    const p = fn(a.x, a.y);
    const o = { ...a, x: p.x, y: p.y };
    if (a.outX || a.outY) { const h = fn(a.x + (a.outX || 0), a.y + (a.outY || 0)); o.outX = h.x - p.x; o.outY = h.y - p.y; }
    if (a.inX || a.inY) { const h = fn(a.x + (a.inX || 0), a.y + (a.inY || 0)); o.inX = h.x - p.x; o.inY = h.y - p.y; }
    return o;
  });
}

/** Wrap a (u,v)→{du,dv} displacement (normalized bbox space) into an
 *  absolute-coords mapper for mapAnchors. */
const uvMap = (box, disp) => (x, y) => {
  const w = Math.max(1e-6, box.w), h = Math.max(1e-6, box.h);
  const u = (x - (box.x || 0)) / w, v = (y - (box.y || 0)) / h;
  const d = disp(u, v);
  return { x: (box.x || 0) + (d.u == null ? u + (d.du || 0) : d.u) * w, y: (box.y || 0) + (d.v == null ? v + (d.dv || 0) : d.v) * h };
};

/** The 12 warp presets. `b` = bend, −1..1. Each returns (u,v)→disp. */
export const WARPS = {
  // bend the whole box along a circular arc (the classic Arc/Arch look)
  arc: (b) => (u, v) => {
    if (Math.abs(b) < 1e-4) return { du: 0, dv: 0 };
    const th = (u - 0.5) * b * Math.PI;             // fan angle
    const R = 1 / (b * Math.PI);                    // arc radius (box units)
    return { u: 0.5 + (R - v + 0.5) * Math.sin(th), v: 0.5 + R - (R - v + 0.5) * Math.cos(th) };
  },
  arch: (b) => (u, v) => ({ du: 0, dv: -b * 4 * u * (1 - u) * 0.5 }),
  arcLower: (b) => (u, v) => ({ du: 0, dv: b * 4 * u * (1 - u) * 0.5 * v }),
  arcUpper: (b) => (u, v) => ({ du: 0, dv: -b * 4 * u * (1 - u) * 0.5 * (1 - v) }),
  bulge: (b) => (u, v) => ({ du: 0, dv: (v - 0.5) * b * 4 * u * (1 - u) }),
  shell: (b) => (u, v) => ({ du: 0, dv: (v - 0.5) * b * (u - 0.5) * 2 }),
  flag: (b) => (u, v) => ({ du: 0, dv: b * 0.35 * Math.sin(2 * Math.PI * u) }),
  wave: (b) => (u, v) => ({ du: 0, dv: b * 0.35 * Math.sin(2 * Math.PI * u + Math.PI * v) }),
  fish: (b) => (u, v) => ({ du: 0, dv: (v - 0.5) * b * (4 * u * (1 - u) * 1.2 - u * 0.6) }),
  rise: (b) => (u, v) => ({ du: 0, dv: -b * (u - 0.5) }),
  fisheye: (b) => (u, v) => {
    const dx = u - 0.5, dy = v - 0.5;
    const r = Math.min(1, Math.hypot(dx, dy) * 2);
    const s = 1 + b * (1 - r) * 0.8;
    return { u: 0.5 + dx * s, v: 0.5 + dy * s };
  },
  inflate: (b) => (u, v) => ({ u: 0.5 + (u - 0.5) * (1 + b * 4 * v * (1 - v) * 0.5), v: 0.5 + (v - 0.5) * (1 + b * 4 * u * (1 - u) * 0.5) }),
  squeeze: (b) => (u, v) => ({ du: 0, v: 0.5 + (v - 0.5) * (1 - b * 4 * u * (1 - u) * 0.6) }),
  twist: (b) => (u, v) => {
    const dx = u - 0.5, dy = v - 0.5;
    const r = Math.hypot(dx, dy) * 2;
    const th = b * Math.PI * (1 - Math.min(1, r));   // twirl: strongest at center
    const c = Math.cos(th), s = Math.sin(th);
    return { u: 0.5 + dx * c - dy * s, v: 0.5 + dx * s + dy * c };
  },
};

/**
 * Handle-less SMOOTH anchors (the midpoints `subdivide` inserts on straight
 * segments) get collinear thirds-length tangent handles before a nonlinear
 * map. On the straight source this changes nothing visually (collinear
 * handles on a line ARE the line) — but once the envelope bends the handles,
 * the curve turns smoothly instead of kinking at every inserted vertex.
 * True corners (type corner/undefined) stay sharp, as they should.
 */
export function synthTangents(anchors, closed) {
  const N = anchors.length;
  return anchors.map((a, i) => {
    if (a.type !== 'smooth' || a.inX || a.inY || a.outX || a.outY) return { ...a };
    if (!closed && (i === 0 || i === N - 1)) return { ...a };
    const prev = anchors[(i - 1 + N) % N], next = anchors[(i + 1) % N];
    const tx = next.x - prev.x, ty = next.y - prev.y;
    const L = Math.hypot(tx, ty) || 1;
    const k = Math.min(Math.hypot(a.x - prev.x, a.y - prev.y), Math.hypot(next.x - a.x, next.y - a.y)) / 3;
    return { ...a, outX: (tx / L) * k, outY: (ty / L) * k, inX: (-tx / L) * k, inY: (-ty / L) * k };
  });
}

/** Apply a named warp over an explicit box (defaults to the path bbox). */
export function warpAnchors(anchors, closed, name, bend, box) {
  const w = WARPS[name];
  if (!w) return anchors;
  const bb = box || pathBBox(anchors, closed);
  return mapAnchors(synthTangents(anchors, closed), uvMap(bb, w(Math.max(-1, Math.min(1, bend)))));
}

// ------------------------------------------------------------ distort ----
export const DISTORT = {
  /** amount −1..1. Bloat (>0): anchors pull IN, handles balloon OUT along the
   *  tangent → petals. Pucker (<0): anchors push OUT, handles pull IN →
   *  spikes. Handle-less anchors (polygons/stars — the classic input) get
   *  tangent handles synthesized from their neighbours, or nothing happens. */
  puckerBloat(anchors, closed, amount) {
    const bb = pathBBox(anchors, closed);
    const cx = bb.x + bb.w / 2, cy = bb.y + bb.h / 2;
    const k = Math.max(-1, Math.min(1, amount));
    const N = anchors.length;
    const scaleFrom = (px, py, f) => ({ x: cx + (px - cx) * f, y: cy + (py - cy) * f });
    return anchors.map((a, i) => {
      const p = scaleFrom(a.x, a.y, 1 - k * 0.6); // anchors: in for bloat, out for pucker
      const o = { ...a, x: p.x, y: p.y, type: 'smooth' };
      // handles: absolute positions scale the OPPOSITE way
      const fH = 1 + k * 0.9;
      let outX = a.outX || 0, outY = a.outY || 0, inX = a.inX || 0, inY = a.inY || 0;
      if (!outX && !outY && !inX && !inY) {
        // synthesize tangent handles so flat polygons pucker/bloat too
        const prev = anchors[(i - 1 + N) % N], next = anchors[(i + 1) % N];
        const tx = (next.x - prev.x) * 0.25, ty = (next.y - prev.y) * 0.25;
        outX = tx; outY = ty; inX = -tx; inY = -ty;
      }
      const ho = scaleFrom(a.x + outX, a.y + outY, fH);
      const hi = scaleFrom(a.x + inX, a.y + inY, fH);
      o.outX = ho.x - p.x; o.outY = ho.y - p.y;
      o.inX = hi.x - p.x; o.inY = hi.y - p.y;
      return o;
    });
  },
  /** size px, detail = extra points per segment, seed. Corner jitter. */
  roughen(anchors, closed, size, detail, seed) {
    const pts = subdivide(anchors.map((a) => ({ ...a })), closed, Math.max(1, Math.round(detail)));
    const rnd = mulberry32(seed);
    return pts.map((a) => {
      const ang = rnd() * Math.PI * 2, d = rnd() * size;
      return { x: a.x + Math.cos(ang) * d, y: a.y + Math.sin(ang) * d, type: 'corner' };
    });
  },
  /** smooth random displacement of anchors AND handles (keeps curve character). */
  tweak(anchors, closed, size, seed) {
    const rnd = mulberry32(seed);
    return anchors.map((a) => {
      const j = () => (rnd() - 0.5) * 2 * size;
      const o = { ...a, x: a.x + j(), y: a.y + j() };
      if (a.outX || a.outY) { o.outX = (a.outX || 0) + j() * 0.6; o.outY = (a.outY || 0) + j() * 0.6; }
      if (a.inX || a.inY) { o.inX = (a.inX || 0) + j() * 0.6; o.inY = (a.inY || 0) + j() * 0.6; }
      return o;
    });
  },
  /** angle deg: twirl anchors about the bbox center, strongest at the center. */
  twist(anchors, closed, angle) {
    anchors = synthTangents(anchors, closed); // subdivided mids turn smoothly
    const bb = pathBBox(anchors, closed);
    const cx = bb.x + bb.w / 2, cy = bb.y + bb.h / 2;
    const maxR = Math.max(1e-6, Math.hypot(bb.w, bb.h) / 2);
    return mapAnchors(anchors, (x, y) => {
      const dx = x - cx, dy = y - cy;
      const th = (angle * Math.PI / 180) * (1 - Math.min(1, Math.hypot(dx, dy) / maxR));
      const c = Math.cos(th), s = Math.sin(th);
      return { x: cx + dx * c - dy * s, y: cy + dx * s + dy * c };
    });
  },
  /** size px, ridges per segment, smooth: alternate midpoints ± the segment
   *  normal. Corner mode = straight spikes (handles dropped); smooth mode =
   *  waves (catmull-rom-ish handles synthesized over the zigzagged points). */
  zigzag(anchors, closed, size, ridges, smooth) {
    const n = Math.max(1, Math.round(ridges));
    const stride = n + 1; // subdivide(n+1 pieces) → originals land at i % stride === 0
    const pts = subdivide(anchors.map((a) => ({ ...a })), closed, stride);
    let flip = 1;
    const zig = pts.map((a, i) => {
      if (i % stride === 0) return { x: a.x, y: a.y }; // originals stay put
      const prev = pts[(i - 1 + pts.length) % pts.length], next = pts[(i + 1) % pts.length];
      const tx = next.x - prev.x, ty = next.y - prev.y;
      const L = Math.hypot(tx, ty) || 1;
      const off = (flip = -flip) * size;
      return { x: a.x - (ty / L) * off, y: a.y + (tx / L) * off };
    });
    if (!smooth) return zig.map((p) => ({ ...p, type: 'corner' }));
    const N = zig.length;
    return zig.map((p, i) => {
      const prev = zig[(i - 1 + N) % N], next = zig[(i + 1) % N];
      const open9 = !closed && (i === 0 || i === N - 1);
      const tx = open9 ? 0 : (next.x - prev.x) * 0.25, ty = open9 ? 0 : (next.y - prev.y) * 0.25;
      return { ...p, type: 'smooth', outX: tx, outY: ty, inX: -tx, inY: -ty };
    });
  },
};

// ------------------------------------------------------- path sampling ----
/** `count` points evenly spaced BY ARC LENGTH along the path, each with a
 *  unit tangent — scatter-along-path and future pattern-along-path feed on
 *  this. Local coords in, [{ x, y, tx, ty }] out. */
export function samplePath(anchors, closed, count = 10) {
  if (!Array.isArray(anchors) || anchors.length < 2 || count < 1) return [];
  const segs = closed ? anchors.length : anchors.length - 1;
  const DENS = 24; // flatten density per segment
  const pts = [];
  for (let i = 0; i < segs; i++) {
    const a = anchors[i], b = anchors[(i + 1) % anchors.length];
    for (let t = 0; t < DENS; t++) pts.push(bezPoint(a, b, t / DENS));
  }
  pts.push(closed ? { ...pts[0] } : { x: anchors[anchors.length - 1].x, y: anchors[anchors.length - 1].y });
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y));
  const total = cum[cum.length - 1] || 1;
  const out = [];
  for (let k = 0; k < count; k++) {
    // closed: spread over the whole loop; open: include both endpoints
    const s = closed ? (k / count) * total : (count === 1 ? 0 : (k / (count - 1)) * total);
    let lo = 0, hi = cum.length - 1;
    while (lo < hi) { const m = (lo + hi) >> 1; if (cum[m] < s) lo = m + 1; else hi = m; }
    const i = Math.max(1, lo);
    const f = (s - cum[i - 1]) / Math.max(1e-6, cum[i] - cum[i - 1]);
    const x = pts[i - 1].x + (pts[i].x - pts[i - 1].x) * f;
    const y = pts[i - 1].y + (pts[i].y - pts[i - 1].y) * f;
    const tx0 = pts[i].x - pts[i - 1].x, ty0 = pts[i].y - pts[i - 1].y;
    const L = Math.hypot(tx0, ty0) || 1;
    out.push({ x, y, tx: tx0 / L, ty: ty0 / L });
  }
  return out;
}

// The sandbox helper bundle — reaches scripts as `api.fx`.
export const FX_HELPERS = Object.freeze({
  subdivide, mapAnchors, warpAnchors, warps: WARPS, distort: DISTORT, rng: mulberry32, bbox: pathBBox, samplePath,
  // aliases so scripts can use the documented names directly
  mulberry32, synthTangents,
});

// ----------------------------------------------------- effect scripts ----
// The shared preamble every effect script starts with: resolve the target
// (args.id when driven by the pathFx stack, else the selection — so running
// one from the Scripts tab does a one-shot apply), read the path.
const PRE = [
  "const ids = args.id ? [args.id] : (await api.cmd('getSelection')).ids;",
  "if (!ids.length) return 'select a path first';",
  "let done = 0;",
  "for (const id of ids) {",
  "  const n = (await api.cmd('getNode', { id })).node;",
  "  if (!n || !n.anchors) continue;",
].join('\n');
const POST = [
  "  await api.cmd('setPath', { id, anchors: out, closed: n.closed });",
  "  done++;",
  "}",
  "return done ? undefined : 'no paths in the selection (right-click a shape → Convert to path)';",
].join('\n');

export const FX_SCRIPTS = [
  // Affine transform as a STACKABLE effect (Illustrator: Distort & Transform →
  // Transform). Pure per-anchor math about the bbox centre; handles are
  // relative vectors so they scale-then-rotate linearly. The path stays
  // editable and several Transform rows compose.
  {
    id: 'fx-transform',
    section: 'Effects',
    name: 'Transform',
    description: 'Move, scale and rotate as a non-destructive effect. Stack several to compose; the path stays editable.',
    effect: true,
    params: [
      { key: 'scaleX', label: 'Scale X', type: 'range', min: 10, max: 300, step: 1, default: 100 },
      { key: 'scaleY', label: 'Scale Y', type: 'range', min: 10, max: 300, step: 1, default: 100 },
      { key: 'rotate', label: 'Rotate', type: 'range', min: -180, max: 180, step: 1, default: 0 },
      { key: 'moveX', label: 'Move X', type: 'range', min: -200, max: 200, step: 1, default: 0 },
      { key: 'moveY', label: 'Move Y', type: 'range', min: -200, max: 200, step: 1, default: 0 },
    ],
    code: [
      PRE,
      "  const sx = (args.scaleX == null ? 100 : args.scaleX) / 100, sy = (args.scaleY == null ? 100 : args.scaleY) / 100;",
      "  const th = (args.rotate || 0) * Math.PI / 180, cs = Math.cos(th), sn = Math.sin(th);",
      "  const cx = (n.w || 0) / 2, cy = (n.h || 0) / 2, dx = args.moveX || 0, dy = args.moveY || 0;",
      "  const rv = (vx, vy) => ({ x: (vx * sx) * cs - (vy * sy) * sn, y: (vx * sx) * sn + (vy * sy) * cs });",
      "  const out = n.anchors.map((a) => {",
      "    const x1 = (a.x - cx) * sx, y1 = (a.y - cy) * sy;",
      "    const o = { ...a, x: cx + x1 * cs - y1 * sn + dx, y: cy + x1 * sn + y1 * cs + dy };",
      "    if (a.inX != null || a.inY != null) { const v = rv(a.inX || 0, a.inY || 0); o.inX = v.x; o.inY = v.y; }",
      "    if (a.outX != null || a.outY != null) { const v = rv(a.outX || 0, a.outY || 0); o.outX = v.x; o.outY = v.y; }",
      "    return o;",
      "  });",
      POST,
    ].join('\n'),
  },
  // ONE Warp effect with a style dropdown (all 14 envelopes) — several Warp
  // rows can still be STACKED for compound bends.
  {
    id: 'fx-warp',
    section: 'Effects',
    name: 'Warp',
    description: 'Bend the shape through an envelope: arc, flag, wave, fisheye, twist and more. Pick a style, dial the bend. Stack several for compound bends.',
    effect: true,
    params: [
      { key: 'preset', label: 'Style', type: 'select', options: ['arc', 'arch', 'arc lower', 'arc upper', 'bulge', 'shell', 'flag', 'wave', 'fish', 'rise', 'fisheye', 'inflate', 'squeeze', 'twist'], default: 'arc' },
      { key: 'bend', label: 'Bend', type: 'range', min: -100, max: 100, step: 1, default: 50 },
      { key: 'detail', label: 'Detail', type: 'range', min: 1, max: 8, step: 1, default: 4 },
    ],
    code: [
      PRE,
      "  const key = String(args.preset || 'arc').replace(/ (.)/g, (m9, c9) => c9.toUpperCase());",
      "  const a = api.fx.subdivide(n.anchors, n.closed, Math.max(1, args.detail || 4));",
      "  const out = key === 'twist' ? api.fx.distort.twist(a, n.closed, (args.bend || 0) * 1.8) : api.fx.warpAnchors(a, n.closed, key, (args.bend || 0) / 100, { x: 0, y: 0, w: n.w, h: n.h });",
      POST,
    ].join('\n'),
  },
  {
    id: 'fx-pucker-bloat',
    section: 'Effects',
    name: 'Pucker & Bloat',
    description: 'Pull anchors toward the center with handles flaring out (pucker, negative) or the reverse (bloat, positive).',
    effect: true,
    params: [{ key: 'amount', label: 'Amount', type: 'range', min: -100, max: 100, step: 1, default: 30 }],
    code: [
      PRE,
      "  const out = api.fx.distort.puckerBloat(n.anchors, n.closed, (args.amount || 0) / 100);",
      POST,
    ].join('\n'),
  },
  {
    id: 'fx-roughen',
    section: 'Effects',
    name: 'Roughen',
    description: 'Seeded jagged jitter: adds points per segment then scatters them. Same seed, same result on every client.',
    effect: true,
    params: [
      { key: 'size', label: 'Size', type: 'range', min: 0, max: 40, step: 1, default: 4 },
      { key: 'detail', label: 'Detail', type: 'range', min: 1, max: 10, step: 1, default: 3 },
      { key: 'seed', label: 'Seed', type: 'number', default: 7 },
    ],
    code: [
      PRE,
      "  const out = api.fx.distort.roughen(n.anchors, n.closed, args.size || 0, args.detail || 3, args.seed || 7);",
      POST,
    ].join('\n'),
  },
  {
    id: 'fx-tweak',
    section: 'Effects',
    name: 'Tweak',
    description: 'Soft seeded displacement of points and handles: keeps the curve character, loosens the geometry.',
    effect: true,
    params: [
      { key: 'size', label: 'Size', type: 'range', min: 0, max: 40, step: 1, default: 6 },
      { key: 'seed', label: 'Seed', type: 'number', default: 7 },
    ],
    code: [
      PRE,
      "  const out = api.fx.distort.tweak(n.anchors, n.closed, args.size || 0, args.seed || 7);",
      POST,
    ].join('\n'),
  },
  {
    id: 'fx-zigzag',
    section: 'Effects',
    name: 'Zig Zag',
    description: 'Alternate ridges along every segment: corner spikes or smooth waves.',
    effect: true,
    params: [
      { key: 'size', label: 'Size', type: 'range', min: 1, max: 40, step: 1, default: 6 },
      { key: 'ridges', label: 'Ridges', type: 'range', min: 1, max: 10, step: 1, default: 3 },
      { key: 'smooth', label: 'Smooth', type: 'boolean', default: false },
    ],
    code: [
      PRE,
      "  const out = api.fx.distort.zigzag(n.anchors, n.closed, args.size || 6, args.ridges || 3, !!args.smooth);",
      POST,
    ].join('\n'),
  },
];
