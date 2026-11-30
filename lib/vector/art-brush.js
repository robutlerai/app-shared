/**
 * art-brush.js — VECTOR ART BRUSHES: artwork applied to any path's stroke,
 * non-destructively. Three types:
 *   art     — one artwork RIBBON-WARPED along the whole path (what Illustrator
 *             actually does: guide-local (u, v) → pointAt(s(u)) + normal·v·k,
 *             which is why its art brushes shear on tight curves)
 *   pattern — the tile repeated along the path (rigid instances)
 *   scatter — stamps at intervals with seeded jitter (mulberry32, fixed draw
 *             order — the order is WIRE FORMAT: reordering re-renders every
 *             existing document differently)
 *
 * A brush definition (packs are untrusted community JSON — display lists
 * only, validated here):
 *   { id, name, type, box: { w, h }, guide?: { x0, y0, x1, y1 },
 *     art?: { paths }, tiles?: { mid, start?, end? }, stamps?: [ {paths} ],
 *     defaults?: { scale, spacing, colorize } }
 * The stroke references it: stroke.brush = '<pack>/<id>', stroke.brushOpts =
 * { scale, spacing, seed, colorize, flip, align, jitter }.
 * box.h maps to stroke.weight × scale — weight drives brush size.
 *
 * Output contract (render + expand call the SAME functions — one source of
 * truth): brushStrokeSpecs(contours, def, opts, weight, color) →
 * [{ d, fill, fillRule, stroke, sw, op, transform? }] node-local drawables.
 */

import { arcSampler, parsePathD } from './brush-geom.js';
import { validateDisplayPath } from './patterns.js';
import { mulberry32 } from './fx-scripts.js';

const MAX_INSTANCES = 400;   // per stroke; spacing inflates to fit above this
const MAX_WARP_SEGS = 4000;  // art-brush warped cubic budget per artwork path
const MAX_TURN = Math.PI / 90; // ≤2° of path turning per warped sub-segment
const MAX_SUBDIV = 192;      // per artwork segment; MAX_WARP_SEGS still caps the total

// ------------------------------------------------------------ validate ----
function validArtwork(a) {
  if (!a || !Array.isArray(a.paths) || !a.paths.length || a.paths.length > 96) throw new Error('artwork needs 1-96 paths (grain-heavy brushes like chalk and spray live near the top)');
  return { paths: a.paths.map(validateDisplayPath) };
}
export function validateBrushDef(def) {
  if (!def || typeof def !== 'object') throw new Error('brush must be an object');
  if (typeof def.id !== 'string' || !/^[a-z0-9][\w-]{0,39}$/i.test(def.id)) throw new Error('bad brush id');
  const type = ['art', 'pattern', 'scatter'].includes(def.type) ? def.type : 'art';
  const bw = Math.max(1, Math.min(2048, +(def.box && def.box.w) || 100));
  const bh = Math.max(1, Math.min(512, +(def.box && def.box.h) || 20));
  const out = { id: def.id, name: String(def.name || def.id).slice(0, 60), type, box: { w: bw, h: bh } };
  if (type === 'art') out.art = validArtwork(def.art || (def.tiles && def.tiles.mid) || def.stamps && def.stamps[0]);
  else if (type === 'pattern') out.tiles = { mid: validArtwork((def.tiles && def.tiles.mid) || def.art) };
  else out.stamps = (def.stamps && def.stamps.length ? def.stamps : [def.art]).slice(0, 8).map(validArtwork);
  if (def.defaults && typeof def.defaults === 'object') out.defaults = def.defaults;
  // rev: bumped on every redefine under the SAME id (live brush editing) — the
  // render cache keys on it, or an updated def would serve stale strokes
  if (def.rev != null && isFinite(+def.rev)) out.rev = +def.rev;
  return out;
}

// --------------------------------------------------------- built-ins -----
const B = (id, name, type, w, h, paths, defaults) => ({ id, name, type, box: { w, h }, [type === 'art' ? 'art' : type === 'pattern' ? 'tiles' : 'stamps']: type === 'pattern' ? { mid: { paths } } : type === 'scatter' ? [{ paths }] : { paths }, ...(defaults ? { defaults } : {}) });
export const BUILTIN_BRUSHES = [
  B('taper', 'Tapered', 'art', 200, 20, [
    { d: 'M0 10C40 4 90 2 120 2C170 2 200 8 200 10C200 12 170 18 120 18C90 18 40 16 0 10Z', fill: '#1f2430', tint: true },
  ]),
  B('calligraphy', 'Calligraphy', 'art', 200, 16, [
    { d: 'M0 14C30 12 70 2 120 2C160 2 190 4 200 2C196 8 160 10 120 10C70 10 30 16 0 14Z', fill: '#1f2430', tint: true },
  ]),
  B('doubleline', 'Double line', 'art', 200, 12, [
    { d: 'M0 1H200V3H0Z', fill: '#1f2430', tint: true },
    { d: 'M0 9H200V11H0Z', fill: '#1f2430', tint: true },
  ]),
  B('dashes', 'Dashes', 'pattern', 24, 6, [
    { d: 'M2 2H16V4H2Z', fill: '#1f2430', tint: true },
  ]),
  B('waves', 'Waves', 'pattern', 24, 10, [
    { d: 'M0 5C6 1 6 1 12 5C18 9 18 9 24 5', fill: null, stroke: '#1f2430', sw: 1.6, tint: true },
  ]),
  B('footsteps', 'Dots', 'scatter', 8, 8, [
    { d: 'M1 4a3 3 0 1 0 6 0a3 3 0 1 0 -6 0Z', fill: '#1f2430', tint: true },
  ], { spacing: 1.6 }),
  B('stars', 'Sparkles', 'scatter', 12, 12, [
    { d: 'M6 0L7.4 4.6L12 6L7.4 7.4L6 12L4.6 7.4L0 6L4.6 4.6Z', fill: '#1f2430', tint: true },
  ], { spacing: 1.8, jitter: { size: 0.3, rot: 40, offset: 0.4 } }),
  B('arrow', 'Arrow', 'art', 200, 16, [
    { d: 'M0 7H176V9H0Z M172 1L200 8L172 15L178 8Z', fill: '#1f2430', fillRule: 'evenodd', tint: true },
  ]),
  B('ribbon', 'Ribbon', 'art', 200, 24, [
    { d: 'M0 4C60 0 140 0 200 4L192 12L200 20C140 24 60 24 0 20L8 12Z', fill: '#1f2430', tint: true },
    { d: 'M0 4C60 0 140 0 200 4L192 12C140 9 60 9 0 12Z', fill: '#ffffff', op: 0.25 },
  ]),
  B('railroad', 'Railroad', 'pattern', 16, 12, [
    { d: 'M0 5H16 M0 7H16', fill: null, stroke: '#1f2430', sw: 1, tint: true },
    { d: 'M8 0V12', fill: null, stroke: '#1f2430', sw: 1.6, tint: true },
  ]),
  B('chain', 'Chain', 'pattern', 22, 10, [
    { d: 'M1 5a5 4 0 1 0 12 0a5 4 0 1 0 -12 0Z M4 5a2.4 1.8 0 1 0 6 0a2.4 1.8 0 1 0 -6 0Z', fill: '#1f2430', fillRule: 'evenodd', tint: true },
  ]),
  B('zigzagline', 'Zig zag', 'pattern', 16, 10, [
    { d: 'M0 8L8 2L16 8', fill: null, stroke: '#1f2430', sw: 1.8, tint: true },
  ]),
  B('leaves', 'Leaves', 'scatter', 14, 10, [
    { d: 'M0 9C2 3 8 0 14 1C13 6 8 10 2 10Z M3 8C6 6 9 4 12 2', fill: '#1f2430', fillRule: 'evenodd', tint: true },
  ], { spacing: 1.4, jitter: { size: 0.25, rot: 55, offset: 0.5 } }),
  B('confetti', 'Confetti', 'scatter', 8, 8, [
    { d: 'M1 1H7V7H1Z', fill: '#e4002b' },
  ], { spacing: 1.5, jitter: { size: 0.4, rot: 180, offset: 0.9 } }),
  B('hearts', 'Hearts', 'scatter', 12, 11, [
    { d: 'M6 11C2 8 0 5.5 0 3.4C0 1.5 1.5 0 3.2 0C4.4 0 5.5 0.7 6 1.8C6.5 0.7 7.6 0 8.8 0C10.5 0 12 1.5 12 3.4C12 5.5 10 8 6 11Z', fill: '#1f2430', tint: true },
  ], { spacing: 1.6, jitter: { size: 0.3, rot: 25, offset: 0.4 } }),
];
// confetti keeps its own colour on purpose (no tint) — a party brush that
// stays red whatever the stroke colour; everything else follows the stroke.

// --------------------------------------------------------- helpers -------
const artworkContours = (art) => art.paths.map((p) => ({ p, contours: parsePathD(p.d) }));

/** paint attrs for one display path (tint → the stroke's colour). */
const paintOfPath = (p, color) => ({
  fill: p.fill == null ? 'none' : (p.tint ? color : p.fill),
  ...(p.fillRule === 'evenodd' ? { fillRule: 'evenodd' } : {}),
  stroke: p.stroke ? (p.tint ? color : p.stroke) : 'none',
  sw: p.sw || 0,
  op: p.op == null ? 1 : p.op,
});

export const anchorsToD = (anchors, closed) => {
  let d = '';
  anchors.forEach((a, i) => {
    if (!i) { d += `M${a.x.toFixed(2)} ${a.y.toFixed(2)}`; return; }
    const prev = anchors[i - 1];
    d += `C${(prev.x + (prev.outX || 0)).toFixed(2)} ${(prev.y + (prev.outY || 0)).toFixed(2)} ${(a.x + (a.inX || 0)).toFixed(2)} ${(a.y + (a.inY || 0)).toFixed(2)} ${a.x.toFixed(2)} ${a.y.toFixed(2)}`;
  });
  if (closed && anchors.length > 1) {
    const last = anchors[anchors.length - 1], first = anchors[0];
    d += `C${(last.x + (last.outX || 0)).toFixed(2)} ${(last.y + (last.outY || 0)).toFixed(2)} ${(first.x + (first.inX || 0)).toFixed(2)} ${(first.y + (first.inY || 0)).toFixed(2)} ${first.x.toFixed(2)} ${first.y.toFixed(2)}Z`;
  }
  return d;
};

// -------------------------------------------------------------- ART ------
/**
 * Ribbon warp: express every artwork cubic in guide-local (u = fraction along
 * the guide, v = px offset across it), subdivide until each sub-segment spans
 * ≤3° of path turning, then map control points through
 *   warp(u, v) = pointAt(u·total) + normal(u·total) · v · k
 * Mapping controls directly is visually exact at this granularity.
 */
// ------------------------------------------------------- width profiles ---
/**
 * VARIABLE WIDTH PROFILE — how thick the brush is at each point ALONG the
 * path, the way pen pressure works. Two shapes are accepted:
 *   'both'                       a preset name (below)
 *   [{ u: 0, w: 0.1 }, ...]      a point list: u = 0..1 along the path,
 *                                w = 0..2 x the stroke weight
 * The point list is WIRE FORMAT (documents store what the curve editor
 * produces), so the interpolation here must stay stable: monotone cubic
 * (Fritsch-Carlson), which passes through every point and never overshoots
 * into a negative width between two dragged handles.
 */
export const PROFILE_PRESETS = {
  even: [{ u: 0, w: 1 }, { u: 1, w: 1 }],
  in: [{ u: 0, w: 0.08 }, { u: 0.45, w: 1 }, { u: 1, w: 1 }],
  out: [{ u: 0, w: 1 }, { u: 0.55, w: 1 }, { u: 1, w: 0.08 }],
  both: [{ u: 0, w: 0.1 }, { u: 0.5, w: 1 }, { u: 1, w: 0.1 }],
  belly: [{ u: 0, w: 0.45 }, { u: 0.5, w: 1.35 }, { u: 1, w: 0.45 }],
  waist: [{ u: 0, w: 1.25 }, { u: 0.5, w: 0.3 }, { u: 1, w: 1.25 }],
  leaf: [{ u: 0, w: 0.05 }, { u: 0.32, w: 1.3 }, { u: 1, w: 0.05 }],
  pulse: [{ u: 0, w: 0.4 }, { u: 0.25, w: 1.25 }, { u: 0.5, w: 0.4 }, { u: 0.75, w: 1.25 }, { u: 1, w: 0.4 }],
};
PROFILE_PRESETS.none = PROFILE_PRESETS.even; // pre-editor documents say 'none'

export const MAX_PROFILE_POINTS = 24;

/** Anything → a clean point list, or null for "no profile" (even width). */
export function normalizeProfile(p) {
  if (typeof p === 'string') { const pre = PROFILE_PRESETS[p]; return pre && p !== 'none' && p !== 'even' ? pre.map((q) => ({ ...q })) : null; }
  if (!Array.isArray(p) || p.length < 2) return null;
  const pts = p.filter((q) => q && isFinite(+q.u) && isFinite(+q.w))
    .map((q) => ({ u: Math.max(0, Math.min(1, +q.u)), w: Math.max(0, Math.min(2, +q.w)) }))
    .sort((a, b) => a.u - b.u)
    .slice(0, MAX_PROFILE_POINTS);
  if (pts.length < 2) return null;
  // the curve always spans the whole path: clamp the ends rather than
  // extrapolating past the first and last handle
  if (pts[0].u > 0) pts.unshift({ u: 0, w: pts[0].w });
  if (pts[pts.length - 1].u < 1) pts.push({ u: 1, w: pts[pts.length - 1].w });
  // strictly increasing u — coincident handles would divide by zero
  for (let i = 1; i < pts.length; i++) if (pts[i].u <= pts[i - 1].u) pts[i].u = Math.min(1, pts[i - 1].u + 1e-4);
  return pts;
}

/** Point list (or preset name) → a pure u ↦ width-multiplier function. */
export function profileFn(profile) {
  const pts = normalizeProfile(profile);
  if (!pts) return () => 1;
  const n = pts.length, xs = pts.map((q) => q.u), ys = pts.map((q) => q.w);
  const dx = [], m = [];
  for (let i = 0; i < n - 1; i++) { const d = Math.max(1e-6, xs[i + 1] - xs[i]); dx.push(d); m.push((ys[i + 1] - ys[i]) / d); }
  const t = [m[0]];
  for (let i = 1; i < n - 1; i++) {
    if (m[i - 1] * m[i] <= 0) { t.push(0); continue; }
    const c = dx[i - 1] + dx[i];
    t.push(3 * c / ((c + dx[i]) / m[i - 1] + (c + dx[i - 1]) / m[i]));
  }
  t.push(m[n - 2]);
  return (u) => {
    const x = Math.max(0, Math.min(1, u));
    let i = n - 2;
    for (let j = 0; j < n - 1; j++) if (x <= xs[j + 1]) { i = j; break; }
    const h = dx[i], s = (x - xs[i]) / h, s2 = s * s, s3 = s2 * s;
    const w = (2 * s3 - 3 * s2 + 1) * ys[i] + (s3 - 2 * s2 + s) * h * t[i]
      + (-2 * s3 + 3 * s2) * ys[i + 1] + (s3 - s2) * h * t[i + 1];
    return Math.max(0.02, Math.min(2, w));
  };
}

/** Widest point of a profile — bounding boxes have to allow for it. */
export function profilePeak(profile) {
  const pts = normalizeProfile(profile);
  if (!pts) return 1;
  const f = profileFn(pts);
  let mx = 0;
  for (let i = 0; i <= 32; i++) mx = Math.max(mx, f(i / 32));
  return mx;
}

function warpArtwork(sampler, def, weight, scale, flipY, color, profile) {
  const k = (weight * scale) / def.box.h;         // across-path scale
  const prof = profileFn(profile);
  const guideLen = def.box.w;
  const out = [];
  for (const { p, contours } of artworkContours(def.art)) {
    let dOut = '';
    let budget = MAX_WARP_SEGS;
    for (const c of contours) {
      const local = c.anchors.map((a) => ({
        u: a.x / guideLen,
        v: (a.y - def.box.h / 2) * (flipY ? -1 : 1) * k,
        inU: (a.inX || 0) / guideLen, inV: (a.inY || 0) * (flipY ? -1 : 1) * k,
        outU: (a.outX || 0) / guideLen, outV: (a.outY || 0) * (flipY ? -1 : 1) * k,
      }));
      const smoothWin = Math.min(sampler.total / 6, (def.box.h * k) * 0.7); // soft corner fillets
      const W = (u, v) => {
        const u9 = Math.max(0, Math.min(1, u));
        const f = sampler.frameAt(u9 * sampler.total, smoothWin);
        const pv = v * prof(u9);
        return { x: f.x + f.nx * pv, y: f.y + f.ny * pv };
      };
      const segs = c.closed ? local.length : local.length - 1;
      const pieces = [];
      for (let i = 0; i < segs && budget > 0; i++) {
        const a = local[i], b = local[(i + 1) % local.length];
        // Subdivide by whichever demands MORE pieces: the path turning the
        // sub-segment spans, or its length along the guide. This was a min(),
        // which let a segment crossing a sharp bend keep the coarse
        // length-based count — the ribbon then cut the corner (visible kinks,
        // ink drifting off the path) exactly where it needed the most detail.
        const du = Math.abs(b.u - a.u);
        const f0 = sampler.frameAt(a.u * sampler.total), f1 = sampler.frameAt(b.u * sampler.total);
        const turn = Math.abs(Math.atan2(f0.tx * f1.ty - f0.ty * f1.tx, f0.tx * f1.tx + f0.ty * f1.ty));
        const n = Math.max(1, Math.min(MAX_SUBDIV, Math.max(Math.ceil(turn / MAX_TURN), Math.ceil(du * 40))));
        for (let s9 = 0; s9 < n; s9++) {
          const t0 = s9 / n, t1 = (s9 + 1) / n;
          // de Casteljau split of the guide-local cubic to [t0, t1]
          const cub = cubicSlice(a, b, t0, t1);
          pieces.push(cub);
          budget--;
          if (budget <= 0) break;
        }
      }
      // map each piece's controls through W and emit
      let started = false;
      for (const s9 of pieces) {
        const P0 = W(s9[0].u, s9[0].v), P1 = W(s9[1].u, s9[1].v), P2 = W(s9[2].u, s9[2].v), P3 = W(s9[3].u, s9[3].v);
        if (!started) { dOut += `M${P0.x.toFixed(2)} ${P0.y.toFixed(2)}`; started = true; }
        dOut += `C${P1.x.toFixed(2)} ${P1.y.toFixed(2)} ${P2.x.toFixed(2)} ${P2.y.toFixed(2)} ${P3.x.toFixed(2)} ${P3.y.toFixed(2)}`;
      }
      if (c.closed && started) dOut += 'Z';
      // separate subpaths per contour: reset the pen
      started = false;
    }
    if (dOut) out.push({ d: dOut, ...paintOfPath(p, color) });
  }
  return out;
}

/** guide-local cubic between anchors a→b restricted to [t0, t1]. Returns 4
 *  control points in (u, v). */
function cubicSlice(a, b, t0, t1) {
  const p0 = { u: a.u, v: a.v }, p1 = { u: a.u + a.outU, v: a.v + a.outV };
  const p2 = { u: b.u + b.inU, v: b.v + b.inV }, p3 = { u: b.u, v: b.v };
  const lerp = (P, Q, t) => ({ u: P.u + (Q.u - P.u) * t, v: P.v + (Q.v - P.v) * t });
  const at = (t) => { // point + derivative controls via repeated de Casteljau
    const q0 = lerp(p0, p1, t), q1 = lerp(p1, p2, t), q2 = lerp(p2, p3, t);
    const r0 = lerp(q0, q1, t), r1 = lerp(q1, q2, t);
    return { p: lerp(r0, r1, t), r0, r1 };
  };
  const A = at(t0), B9 = at(t1);
  const dt = (t1 - t0) / 3;
  // Hermite-style: tangents from the de Casteljau frame
  const tan0 = { u: (A.r1.u - A.r0.u) * 3, v: (A.r1.v - A.r0.v) * 3 };
  const tan1 = { u: (B9.r1.u - B9.r0.u) * 3, v: (B9.r1.v - B9.r0.v) * 3 };
  return [
    A.p,
    { u: A.p.u + tan0.u * dt, v: A.p.v + tan0.v * dt },
    { u: B9.p.u - tan1.u * dt, v: B9.p.v - tan1.v * dt },
    B9.p,
  ];
}

// -------------------------------------------------- PATTERN / SCATTER ----
function layoutInstances(sampler, def, opts, weight) {
  const scale = (weight * (opts.scale || 1)) / def.box.h; // uniform — tiles never shear
  const prof = profileFn(opts.profile);
  const step0 = Math.max(1e-3, def.box.w * scale * (opts.spacing || 1));
  let n = Math.max(1, Math.floor(sampler.total / step0));
  if (n > MAX_INSTANCES) n = MAX_INSTANCES; // spacing inflates to fit
  const step = sampler.closed ? sampler.total / n : sampler.total / Math.max(1, n);
  const rnd = mulberry32((opts.seed || 1) >>> 0);
  const jit = opts.jitter || {};
  const out = [];
  for (let i = 0; i < n; i++) {
    // FIXED DRAW ORDER (wire format): dS, dSize, dRot, dOff, stampIx
    const dS = (rnd() - 0.5) * (jit.spacing || 0) * step;
    const dSize = 1 + (rnd() - 0.5) * 2 * (jit.size || 0);
    const dRot = (rnd() - 0.5) * 2 * (jit.rot || 0);
    const dOff = (rnd() - 0.5) * 2 * (jit.offset || 0) * weight;
    const stampIx = Math.floor(rnd() * 8);
    const s = sampler.closed ? i * step + dS : Math.min(sampler.total, i * step + step / 2 + dS);
    const f = sampler.frameAt(s, Math.min(sampler.total / 8, def.box.w * scale * 0.4));
    const rot = Math.atan2(f.ty, f.tx) * 180 / Math.PI + dRot;
    // The width profile thins a PATTERN brush across the path only (scaling it
    // along the path too would tear gaps between tiles that are meant to
    // touch), and scales a SCATTER stamp uniformly — a smaller stamp is what
    // "less pressure" looks like for stamped media.
    const pw = prof(sampler.total ? s / sampler.total : 0);
    const base = Math.max(0.05, scale * dSize);
    out.push({
      x: f.x + f.nx * dOff, y: f.y + f.ny * dOff,
      rot, scale: def.type === 'scatter' ? Math.max(0.02, base * pw) : base,
      scaleY: Math.max(0.02, base * pw), stampIx,
    });
  }
  return out;
}

// ----------------------------------------------------------- the API -----
/**
 * The single source of truth for both RENDER and EXPAND:
 * contours (node-local) + def + stroke fields → drawable specs
 * [{ d, fill, fillRule, stroke, sw, op, transform? }].
 */
export function brushStrokeSpecs(contours, def, opts0, weight, color) {
  // A definition ships DEFAULTS (spacing, jitter, width profile) — the shape
  // its author tuned it for. They are the base; whatever the stroke sets wins.
  const opts = def.defaults ? { ...def.defaults, ...opts0 } : (opts0 || {});
  const specs = [];
  for (const c of contours) {
    if (!c.anchors || c.anchors.length < 2) continue;
    const sampler = arcSampler(c);
    if (def.type === 'art') {
      specs.push(...warpArtwork(sampler, def, Math.max(0.1, weight), opts.scale || 1, !!(opts.flip && opts.flip.y), color, opts.profile));
    } else {
      const art = def.type === 'pattern' ? [def.tiles.mid] : def.stamps;
      const instances = layoutInstances(sampler, def, opts, Math.max(0.1, weight));
      for (const inst of instances) {
        const stamp = art[inst.stampIx % art.length];
        const tf = `translate(${inst.x.toFixed(2)} ${inst.y.toFixed(2)}) rotate(${inst.rot.toFixed(2)}) scale(${inst.scale.toFixed(4)} ${(inst.scaleY == null ? inst.scale : inst.scaleY).toFixed(4)}) translate(${(-def.box.w / 2).toFixed(2)} ${(-def.box.h / 2).toFixed(2)})`;
        for (const p of stamp.paths) specs.push({ d: p.d, ...paintOfPath(p, color), transform: tf });
      }
    }
  }
  return specs;
}
