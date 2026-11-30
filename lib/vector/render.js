/**
 * Vector-editor renderer — pure scene-node → SVG helpers.
 *
 * The tree (from scene.buildTree) renders to nested `<g transform>` (one per
 * node) with leaf shape elements at local origin. Each `<g>` carries `data-id`
 * for DOM hit-testing. Fills: solid + linear/radial gradients (per-node `<defs>`
 * inline in the node's `<g>` — legal SVG, keeps the renderer diff-local).
 * Effects: a single drop-shadow per node via `filter: drop-shadow(...)` (CSS
 * filter — no SVG `<filter>` plumbing needed). Paths render from bezier
 * `anchors`; a boolean-op result that needs subpath holes carries a raw `d`
 * (fill-rule evenodd) instead. Stroke-only leaves (line / open path) get a
 * transparent fat twin path so they're clickable. No React state here — app.js
 * owns viewport/selection/overlay; this module just builds elements given htm's
 * `html`.
 */

import { balloonOutline } from './balloon-geom.js';

/**
 * A balloon path draws itself from its parameters, not from stored anchors:
 * the tail is spliced into the body's contour, so a tail that moves reshapes
 * ONE outline instead of sliding a second shape over a seam. The anchors on
 * the node are kept in step (bbox, boolean ops and export all read them) but
 * the parameters are the source of truth.
 */
export function balloonSync(node) {
  if (!node || !node.balloon) return node;
  const anchors = balloonOutline(node);
  return anchors.length ? { ...node, anchors, closed: true, d: null, holes: null } : node;
}

/** Per-node transform: place at local (x,y), rotate around the node's centre. */
export function nodeTransform(n) {
  const r = n.rotation || 0;
  return r ? `translate(${n.x} ${n.y}) rotate(${r} ${n.w / 2} ${n.h / 2})` : `translate(${n.x} ${n.y})`;
}

/** SVG path `d` from bezier anchors (handles are relative to the on-curve pt). */
export function pathD(anchors, closed) {
  if (!anchors || !anchors.length) return '';
  let d = `M ${rnd(anchors[0].x)} ${rnd(anchors[0].y)}`;
  for (let i = 1; i < anchors.length; i++) {
    const p = anchors[i - 1], c = anchors[i];
    d += seg(p, c);
  }
  if (closed && anchors.length > 1) d += seg(anchors[anchors.length - 1], anchors[0], true) + ' Z';
  return d;
}
/** Combined even-odd path data for a compound group's direct path children,
 *  each translated into the GROUP's local space (child x/y offset applied). */
export function compoundPathD(node) {
  return (node.children || [])
    .filter((c) => c.type === 'path' && c.visible !== false && c.anchors && c.anchors.length)
    .map((c) => pathD(c.anchors.map((a) => ({ ...a, x: (a.x || 0) + (c.x || 0), y: (a.y || 0) + (c.y || 0) })), c.closed))
    .join(' ');
}
const rnd = (v) => Math.round((v || 0) * 100) / 100;
function seg(p, c) {
  // Straight segment when neither side has a handle → `L` (keeps `d` small).
  if (!p.outX && !p.outY && !c.inX && !c.inY) return ` L ${rnd(c.x)} ${rnd(c.y)}`;
  return ` C ${rnd(p.x + (p.outX || 0))} ${rnd(p.y + (p.outY || 0))} ${rnd(c.x + (c.inX || 0))} ${rnd(c.y + (c.inY || 0))} ${rnd(c.x)} ${rnd(c.y)}`;
}

/** Regular polygon / star vertex list (as {x,y} pairs), inscribed in the bbox. */
export function polyVerts(node) {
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
export function polyPoints(node) { return polyVerts(node).map((p) => `${p.x.toFixed(2)},${p.y.toFixed(2)}`).join(' '); }

// Flowchart/algo shapes — the collab-board's PROVEN catalog, ported verbatim.
// Each path is computed from the node's ACTUAL w/h so curves stay correct
// (terminator ends are true semicircles, the cylinder ellipse + document wave
// keep their aspect) and the shape fills the bounding box. The cylinder body
// is a single silhouette (no fill-winding hole); its front-rim seam is a
// separate stroke-only path (CYL_SEAM).
const I = 1.25; // half stroke — inset so a ~2.5px stroke stays inside the box
export const SHAPE_FN = {
  diamond: (w, h) => `M${w / 2} ${I} L${w - I} ${h / 2} L${w / 2} ${h - I} L${I} ${h / 2} Z`,
  data: (w, h) => { const s = Math.min(w * 0.22, h * 0.5); return `M${s} ${I} H${w - I} L${w - s} ${h - I} H${I} Z`; },
  terminator: (w, h) => { const r = Math.min(h / 2, w / 2) - I; return `M${I + r} ${I} H${w - I - r} A${r} ${r} 0 0 1 ${w - I - r} ${h - I} H${I + r} A${r} ${r} 0 0 1 ${I + r} ${I} Z`; },
  document: (w, h) => { const b = h - I, a = Math.min(h * 0.14, 22); return `M${I} ${I} H${w - I} V${b - a} C ${w * 0.8} ${b + a * 0.4} ${w * 0.66} ${b - a} ${w * 0.5} ${b - a * 0.4} C ${w * 0.34} ${b} ${w * 0.2} ${b - a} ${I} ${b - a * 0.3} Z`; },
  hexagon: (w, h) => { const c = Math.min(w * 0.25, h * 0.5); return `M${c} ${I} H${w - c} L${w - I} ${h / 2} L${w - c} ${h - I} H${c} L${I} ${h / 2} Z`; },
  cylinder: (w, h) => { const ry = cylRy(w, h), rx = w / 2 - I; return `M${I} ${ry} A${rx} ${ry} 0 0 1 ${w - I} ${ry} V${h - ry} A${rx} ${ry} 0 0 1 ${I} ${h - ry} Z`; },
  triangle: (w, h) => `M${w / 2} ${I} L${w - I} ${h - I} H${I} Z`,
  // Plus / cross — arms centred, equal visual thickness (min-dim based so it
  // stays a true plus when the box is non-square). Fills the bounding box.
  cross: (w, h) => { const t = Math.min(w, h) * 0.38, x0 = I, x1 = (w - t) / 2, x2 = (w + t) / 2, x3 = w - I, y0 = I, y1 = (h - t) / 2, y2 = (h + t) / 2, y3 = h - I; return `M${x1} ${y0} H${x2} V${y1} H${x3} V${y2} H${x2} V${y3} H${x1} V${y2} H${x0} V${y1} H${x1} Z`; },
};

/** Straight-line arrowhead at the far end (tip at w,h; barbs point back to 0,0). */
export function lineArrowHead(w, h, size) {
  const ang = Math.atan2(h, w), a1 = ang + Math.PI - 0.42, a2 = ang + Math.PI + 0.42;
  const px = (a) => (w + Math.cos(a) * size).toFixed(2), py = (a) => (h + Math.sin(a) * size).toFixed(2);
  return `M${w} ${h} L${px(a1)} ${py(a1)} L${px(a2)} ${py(a2)} Z`;
}
const cylRy = (w, h) => Math.min(h * 0.16, w * 0.35);
export const CYL_SEAM = (w, h) => { const ry = cylRy(w, h), rx = w / 2 - I; return `M${I} ${ry} A${rx} ${ry} 0 0 0 ${w - I} ${ry}`; };

/**
 * Rounded-rect path with PER-CORNER radii [tl,tr,br,bl] + corner smoothing
 * 0..1 (squircle). smooth 0 ≈ circular arc (cubic k=0.552); smoothing extends
 * the straight-edge cut d beyond r and pushes the handles toward the vertex,
 * approaching a superellipse. Radii are clamped so adjacent corners never
 * overlap mid-edge.
 */
export function roundedRectD(w, h, radii, smooth) {
  const cs = Math.max(0, Math.min(1, +smooth || 0));
  let [tl, tr, br, bl] = (radii || []).map((v) => Math.max(0, +v || 0));
  // clamp pairs sharing an edge
  const fit = (a, b, len) => { const s = a + b; return s > len ? [a * len / s, b * len / s] : [a, b]; };
  [tl, tr] = fit(tl, tr, w); [bl, br] = fit(bl, br, w);
  [tl, bl] = fit(tl, bl, h); [tr, br] = fit(tr, br, h);
  const k = 0.552 + 0.448 * cs;          // handle reach toward the vertex
  const ext = 1 + cs;                     // straight-edge cut distance = r * ext
  const d = (r, m) => Math.min(r * ext, m); // cut, bounded by half the edge
  const dTL = d(tl, Math.min(w, h) / 2), dTR = d(tr, Math.min(w, h) / 2);
  const dBR = d(br, Math.min(w, h) / 2), dBL = d(bl, Math.min(w, h) / 2);
  const c = (r, cut) => cut * k * (r > 0 ? 1 : 0);
  let p = `M ${dTL} 0`;
  p += ` L ${w - dTR} 0`;
  if (tr > 0) p += ` C ${w - dTR + c(tr, dTR)} 0 ${w} ${dTR - c(tr, dTR)} ${w} ${dTR}`;
  p += ` L ${w} ${h - dBR}`;
  if (br > 0) p += ` C ${w} ${h - dBR + c(br, dBR)} ${w - dBR + c(br, dBR)} ${h} ${w - dBR} ${h}`;
  p += ` L ${dBL} ${h}`;
  if (bl > 0) p += ` C ${dBL - c(bl, dBL)} ${h} 0 ${h - dBL + c(bl, dBL)} 0 ${h - dBL}`;
  p += ` L 0 ${dTL}`;
  if (tl > 0) p += ` C 0 ${dTL - c(tl, dTL)} ${dTL - c(tl, dTL)} 0 ${dTL} 0`;
  return p + ' Z';
}

/** rect/frame geometry: plain <rect rx> unless per-corner radii or smoothing
 *  demand a path. Returns { tag, geom }. */
export function rectGeomOf(node) {
  // SVG clamps a rect's rx to w/2 and ry to h/2 INDEPENDENTLY, so a pill
  // radius (999) on a 280x8 bar becomes a 140x4 ellipse — a lens, not a pill.
  // Clamp to half the SHORT side here and every "fully rounded" shape is a
  // true pill at any aspect ratio. The document keeps the author's number;
  // this is a paint-time clamp only.
  const cap = Math.max(0, Math.min(+node.w || 0, +node.h || 0) / 2);
  const clamp = (v) => Math.min(Math.max(0, +v || 0), cap);
  const rr = Array.isArray(node.cornerRadii) && node.cornerRadii.some((v) => v > 0) ? node.cornerRadii.map(clamp) : null;
  const cs = +node.cornerSmooth || 0;
  const r = clamp(node.cornerRadius);
  if (rr || (cs > 0 && r > 0)) {
    return { tag: 'path', geom: { d: roundedRectD(node.w, node.h, rr || [r, r, r, r], cs) } };
  }
  return { tag: 'rect', geom: { x: 0, y: 0, width: node.w, height: node.h, rx: r } };
}

// VARIABLES: colors stored as '$name' resolve at RENDER time through a
// host-provided resolver (mode switching re-renders — write-time resolution
// would bake one mode's value into the doc). Same pattern as setMediaResolver.
let varResolver = null;
export function setVarResolver(fn) { varResolver = fn; }
// Soft-proof hook (CMYK print preview): when set, every color that funnels
// through rcol is remapped after $var resolution. Exports must disable it —
// the proof is a viewing aid, never document or export truth.
let proofFn = null;
export function setProofTransform(fn) { proofFn = fn; }
// OUTLINE (wireframe) mode — ⌘Y: geometry only, no paint. Implemented at the
// paint-RESOLUTION layer so every consumer neutralizes at once: fills resolve
// to none, every stroke list collapses to one hairline (non-scaling, so it
// stays 1px at any zoom), shadows/glass return null. Exports must disable it
// (withFullRender does) — it is a viewing aid, never document or export truth.
let outlineMode = false;
export function setOutlineMode(on) { outlineMode = !!on; }
export const isOutlineMode = () => outlineMode;
// PATTERN fills resolve their tile through a host-provided resolver
// (patterns.js resolveTile over built-ins ⊕ doc ⊕ installed packs) — same
// injection idiom as setVarResolver. Missing ref → solid ink, never nothing.
let patternResolver = null;
export function setPatternResolver(fn) { patternResolver = fn; }
// ART BRUSHES: a stroke with `brush` set resolves through the host —
// (node, stroke) → drawable specs [{ d, fill, fillRule, stroke, sw, op,
// transform? }] in node-local coords (art-brush.brushStrokeSpecs; the host
// owns caching + pack lookup). Injected like every other resolver so this
// module stays import-cycle-free. Colors in specs still route through rcol
// here, so $variables and the CMYK proof keep working on brushed strokes.
let brushResolver = null;
export function setBrushResolver(fn) { brushResolver = fn; }
function brushedEls(html, node, rawBrushed) {
  if (!brushResolver || outlineMode) return [];
  const els = [];
  for (let i = 0; i < rawBrushed.length; i++) {
    const s = rawBrushed[i];
    let specs = null;
    try { specs = brushResolver(node, s); } catch (_) { specs = null; }
    if (!specs || !specs.length) continue;
    els.push(html`<g key=${'br' + i} opacity=${s.opacity == null ? 1 : s.opacity}>
      ${specs.map((sp, j) => html`<path key=${j} d=${sp.d} transform=${sp.transform || undefined}
        fill=${sp.fill === 'none' ? 'none' : (rcol(sp.fill, node) || '#1f2430')}
        fill-rule=${sp.fillRule || 'nonzero'}
        stroke=${sp.stroke === 'none' ? 'none' : (rcol(sp.stroke, node) || 'none')}
        stroke-width=${sp.sw || 0} opacity=${sp.op == null ? 1 : sp.op} />`)}
    </g>`);
  }
  return els;
}
// paint LOD: 1 while a gradient point / pattern param is being scrubbed —
// freeform gradients rasterize at 64px instead of 256px. Never doc state.
let paintLod = 0;
export function setPaintLod(n) { paintLod = n | 0; }
const OUTLINE_COLOR = '#7d879c';
const outlineStroke = () => ({ stroke: OUTLINE_COLOR, 'stroke-width': 1, 'vector-effect': 'non-scaling-stroke' });
// TYPE in the wireframe (owner, 2026-10-10): a thin black line around each
// glyph and no fill. Until then type was the one thing outline view left
// painted: it kept its own colour, so white copy on a dark card (whose fill the
// wireframe had just removed) vanished and coloured copy read as artwork.
// Type is HTML inside a <foreignObject> on its main path, where
// `vector-effect` does not exist, so the line is kept thin by dividing by the
// zoom the host publishes as `--ve-zoom` on its stage element (the vector app
// does; a host that publishes nothing gets 1px in document units). The same
// width is used on the SVG <text> paths so both read alike.
const OUTLINE_TEXT_COLOR = '#000';
const OUTLINE_TEXT_W = 'calc(1px / var(--ve-zoom, 1))';
/** Label CSS for the <foreignObject> path. `-webkit-text-fill-color` rather
 *  than `color: transparent`: rich runs carry their own inline `color`, which
 *  would win over an inherited one, while fill colour and stroke colour are
 *  inherited as set here. `color` stays black for underlines and list marks. */
const outlineTextCss = () => ({ color: OUTLINE_TEXT_COLOR, WebkitTextFillColor: 'transparent', WebkitTextStrokeWidth: OUTLINE_TEXT_W, WebkitTextStrokeColor: OUTLINE_TEXT_COLOR });
/** The same look for an SVG <text>: spread AFTER the paint attributes. */
const outlineTextSvg = () => ({ fill: 'none', stroke: OUTLINE_TEXT_COLOR, 'paint-order': 'normal', style: { strokeWidth: OUTLINE_TEXT_W } });
/** Wireframe stand-in for raster content: the box plus its diagonals. */
const crossedBox = (html, node) => html`<g>
  <rect x="0" y="0" width=${node.w} height=${node.h} fill="none" ...${outlineStroke()} />
  <line x1="0" y1="0" x2=${node.w} y2=${node.h} ...${outlineStroke()} />
  <line x1=${node.w} y1="0" x2="0" y2=${node.h} ...${outlineStroke()} />
</g>`;
const rcol = (c, node) => {
  const v = (typeof c === 'string' && c[0] === '$' && varResolver) ? (varResolver(c, node) || '#888888') : c;
  return (proofFn && typeof v === 'string' && v[0] === '#') ? proofFn(v) : v;
};

// ------------------------------------------------------------- fills ----
/** Sanitize a node id into a CSS-safe defs id. */
const safeId = (id) => String(id).replace(/[^a-zA-Z0-9_-]/g, '_');

// ---- angular / diamond gradients: SVG has no conic paint server, so both
// rasterize once to a 256px canvas data-URI (cached by param hash) and paint
// through an objectBoundingBox <pattern>. Raster-in-vector keeps SVG export
// self-contained and pixel-identical to the canvas.
const _gradRaster = new Map(); // key → data URI (LRU-ish, capped)
const _hexRgba = (hex, a) => {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex || '');
  const [r, g, b] = m ? [parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16)] : [136, 136, 136];
  return `rgba(${r},${g},${b},${a == null ? 1 : a})`;
};
function rasterGradientUrl(f) {
  if (typeof document === 'undefined') return null;
  const stops = (f.stops && f.stops.length ? f.stops : [{ offset: 0, color: '#ffffff' }, { offset: 1, color: '#9747ff' }])
    .slice().sort((a, b) => a.offset - b.offset);
  const key = f.type + '|' + (f.angle || 0) + '|' + (f.cx == null ? 0.5 : f.cx) + '|' + (f.cy == null ? 0.5 : f.cy)
    + '|' + stops.map((s) => `${s.offset}:${s.color}:${s.opacity == null ? 1 : s.opacity}`).join(',');
  if (_gradRaster.has(key)) return _gradRaster.get(key);
  const S = 256;
  const cv = document.createElement('canvas'); cv.width = S; cv.height = S;
  const ctx = cv.getContext('2d');
  if (!ctx) return null;
  if (f.type === 'angular' && ctx.createConicGradient) {
    const g = ctx.createConicGradient(((f.angle == null ? 0 : f.angle) - 90) * Math.PI / 180, S * (f.cx == null ? 0.5 : f.cx), S * (f.cy == null ? 0.5 : f.cy));
    for (const s of stops) g.addColorStop(Math.max(0, Math.min(1, s.offset)), _hexRgba(s.color, s.opacity));
    ctx.fillStyle = g; ctx.fillRect(0, 0, S, S);
  } else {
    // diamond: L1 distance from the centre, normalized so offset 1 reaches the
    // nearest edge midpoint — iso-lines are the rotated square Figma draws.
    const cx = S * (f.cx == null ? 0.5 : f.cx), cy = S * (f.cy == null ? 0.5 : f.cy);
    const span = Math.max(cx, S - cx) + Math.max(cy, S - cy);
    const img = ctx.createImageData(S, S);
    const rgba = stops.map((s) => { const m = /^#?(..)(..)(..)$/.exec((s.color || '#888888').replace('#', '')); return { o: s.offset, r: parseInt(m ? m[1] : '88', 16), g: parseInt(m ? m[2] : '88', 16), b: parseInt(m ? m[3] : '88', 16), a: 255 * (s.opacity == null ? 1 : s.opacity) }; });
    const at = (t) => {
      if (t <= rgba[0].o) return rgba[0];
      for (let i = 1; i < rgba.length; i++) if (t <= rgba[i].o) {
        const a = rgba[i - 1], b = rgba[i], k = (t - a.o) / Math.max(1e-6, b.o - a.o);
        return { r: a.r + (b.r - a.r) * k, g: a.g + (b.g - a.g) * k, b: a.b + (b.b - a.b) * k, a: a.a + (b.a - a.a) * k };
      }
      return rgba[rgba.length - 1];
    };
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const c = at(Math.min(1, (Math.abs(x - cx) + Math.abs(y - cy)) / (span / 2)));
      const p = (y * S + x) * 4;
      img.data[p] = c.r; img.data[p + 1] = c.g; img.data[p + 2] = c.b; img.data[p + 3] = c.a;
    }
    ctx.putImageData(img, 0, 0);
  }
  const url = cv.toDataURL('image/png');
  if (_gradRaster.size > 50) _gradRaster.delete(_gradRaster.keys().next().value);
  _gradRaster.set(key, url);
  return url;
}

// ---- FREEFORM gradient: N colour points anywhere on the shape, blended by
// inverse-distance weighting — SVG has no such paint server, so it rasterizes
// exactly like angular/diamond (cached canvas → objectBoundingBox pattern).
const _freeRaster = new Map();
function rasterFreeformUrl(f) {
  if (typeof document === 'undefined') return null;
  const pts = (f.points || []).filter((p) => p && isFinite(+p.x) && isFinite(+p.y)).slice(0, 16);
  if (pts.length < 2) return null;
  const S = paintLod ? 64 : 256;
  const key = S + '|' + pts.map((p) => `${p.x},${p.y},${p.color},${p.opacity == null ? 1 : p.opacity}`).join(';');
  if (_freeRaster.has(key)) return _freeRaster.get(key);
  const cv = document.createElement('canvas'); cv.width = S; cv.height = S;
  const ctx = cv.getContext('2d');
  if (!ctx) return null;
  const cols = pts.map((p) => {
    const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(p.color || '#888888');
    return {
      x: Math.max(0, Math.min(1, +p.x)) * S, y: Math.max(0, Math.min(1, +p.y)) * S,
      r: m ? parseInt(m[1], 16) : 136, g: m ? parseInt(m[2], 16) : 136, b: m ? parseInt(m[3], 16) : 136,
      a: 255 * (p.opacity == null ? 1 : p.opacity),
    };
  });
  const img = ctx.createImageData(S, S);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    let wr = 0, wg = 0, wb = 0, wa = 0, wt = 0;
    for (const c of cols) {
      const d2 = (x - c.x) * (x - c.x) + (y - c.y) * (y - c.y);
      const w9 = 1 / (d2 * d2 / (S * S) + 1e-4); // IDW^2 — tight, Figma-like falloff
      wr += c.r * w9; wg += c.g * w9; wb += c.b * w9; wa += c.a * w9; wt += w9;
    }
    const p9 = (y * S + x) * 4;
    img.data[p9] = wr / wt; img.data[p9 + 1] = wg / wt; img.data[p9 + 2] = wb / wt; img.data[p9 + 3] = wa / wt;
  }
  ctx.putImageData(img, 0, 0);
  const url = cv.toDataURL('image/png');
  if (_freeRaster.size > 40) _freeRaster.delete(_freeRaster.keys().next().value);
  _freeRaster.set(key, url);
  return url;
}

/** One fill → { paint, opacity, defs }. `idx` keeps gradient def ids unique per layer. */
function paintOf(f, node, idx, html) {
  if (f.type === 'pattern') {
    const fo = f.opacity == null ? 1 : f.opacity;
    const ink = rcol(f.ink, node) || '#1f2430';
    // ink/bg carry their OWN alpha (the fill's opacity dims the whole tile —
    // a translucent ink over an opaque background is a different look, and the
    // classic screentone-over-flat-colour trick needs exactly that)
    const inkA = f.inkOpacity == null ? 1 : Math.max(0, Math.min(1, +f.inkOpacity));
    const bgA = f.bgOpacity == null ? 1 : Math.max(0, Math.min(1, +f.bgOpacity));
    const tile = patternResolver ? patternResolver(f.ref, f.genParams) : null;
    if (!tile || !(tile.paths || tile.src)) return { paint: ink, opacity: fo, defs: null }; // uninstalled pack → solid ink
    const gid = `pat-${safeId(node.id)}${idx ? '-' + idx : ''}`;
    const sc = f.scale > 0 ? f.scale : 1;
    const tw = Math.max(0.5, tile.w * sc), th = Math.max(0.5, tile.h * sc);
    const stag = Math.max(0, Math.min(1, +f.stagger || 0));
    const H = stag ? th * 2 : th;
    const bg = f.bg ? rcol(f.bg, node) : null;
    const cell = (dx, dy, k) => tile.src
      ? html`<image key=${k} href=${tile.src} x=${dx} y=${dy} width=${tw} height=${th} preserveAspectRatio="none" />`
      : html`<g key=${k} transform=${`translate(${dx} ${dy}) scale(${sc})`}>
          ${tile.paths.map((p, i) => html`<path key=${i} d=${p.d}
            fill=${p.fill == null ? 'none' : (p.tint ? ink : (rcol(p.fill, node) || '#1f2430'))}
            fill-rule=${p.fillRule || 'nonzero'}
            fill-opacity=${p.tint ? inkA : 1}
            stroke=${p.stroke ? (p.tint ? ink : (rcol(p.stroke, node) || '#1f2430')) : 'none'}
            stroke-opacity=${p.tint ? inkA : 1}
            stroke-width=${p.sw || 0} opacity=${p.op == null ? 1 : p.op} />`)}
        </g>`;
    const tf = [`translate(${f.offsetX || 0} ${f.offsetY || 0})`, f.rotation ? `rotate(${f.rotation})` : null].filter(Boolean).join(' ');
    const defs = html`<defs><pattern id=${gid} patternUnits="userSpaceOnUse" x="0" y="0" width=${tw} height=${H} patternTransform=${tf}>
      ${bg ? html`<rect x="0" y="0" width=${tw} height=${H} fill=${bg} fill-opacity=${bgA} />` : null}
      ${cell(0, 0, 'a')}
      ${stag ? [cell(tw * stag, th, 'b'), cell(tw * stag - tw, th, 'c')] : null}
    </pattern></defs>`;
    return { paint: `url(#${gid})`, opacity: fo, defs };
  }
  if (f.type === 'freeform') {
    const gid = `free-${safeId(node.id)}${idx ? '-' + idx : ''}`;
    const url = rasterFreeformUrl(f);
    if (!url) { const p0 = f.points && f.points[0]; return { paint: (p0 && rcol(p0.color, node)) || '#cccccc', opacity: f.opacity == null ? 1 : f.opacity, defs: null }; }
    const defs = html`<defs><pattern id=${gid} patternUnits="objectBoundingBox" patternContentUnits="objectBoundingBox" width="1" height="1"><image href=${url} width="1" height="1" preserveAspectRatio="none" /></pattern></defs>`;
    return { paint: `url(#${gid})`, opacity: f.opacity == null ? 1 : f.opacity, defs };
  }
  if (f.type === 'angular' || f.type === 'diamond') {
    const gid = `grad-${safeId(node.id)}${idx ? '-' + idx : ''}`;
    const url = rasterGradientUrl(f);
    if (!url) { const s0 = f.stops && f.stops[0]; return { paint: (s0 && s0.color) || '#cccccc', opacity: f.opacity == null ? 1 : f.opacity, defs: null }; }
    const defs = html`<defs><pattern id=${gid} patternUnits="objectBoundingBox" patternContentUnits="objectBoundingBox" width="1" height="1"><image href=${url} width="1" height="1" preserveAspectRatio="none" /></pattern></defs>`;
    return { paint: `url(#${gid})`, opacity: f.opacity == null ? 1 : f.opacity, defs };
  }
  if (f.type === 'image' && f.src) {
    // IMAGE FILL as a paint layer: userSpace pattern sized to the node box so
    // cover/contain aspect math is real. mode: fill(cover) | fit(contain) |
    // tile(scale = tile size as a fraction of the box width).
    const gid = `imgf-${safeId(node.id)}${idx ? '-' + idx : ''}`;
    const w = Math.max(1, node.w || 1), h = Math.max(1, node.h || 1);
    const tile = f.mode === 'tile';
    const tw = tile ? Math.max(4, w * (f.scale || 0.25)) : w;
    const th = tile ? tw : h;
    const par = f.mode === 'fit' ? 'xMidYMid meet' : 'xMidYMid slice';
    const defs = html`<defs><pattern id=${gid} patternUnits="userSpaceOnUse" x="0" y="0" width=${tw} height=${th}>
      <image href=${f.src} x="0" y="0" width=${tw} height=${th} preserveAspectRatio=${par} />
    </pattern></defs>`;
    return { paint: `url(#${gid})`, opacity: f.opacity == null ? 1 : f.opacity, defs };
  }
  if (f.type === 'linear' || f.type === 'radial') {
    const gid = `grad-${safeId(node.id)}${idx ? '-' + idx : ''}`;
    const stops = (f.stops && f.stops.length ? f.stops : [{ offset: 0, color: '#ffffff' }, { offset: 1, color: '#9747ff' }])
      .map((s, i) => html`<stop key=${i} offset=${(s.offset * 100) + '%'} stop-color=${rcol(s.color, node)} stop-opacity=${s.opacity == null ? 1 : s.opacity} />`);
    const defs = f.type === 'linear'
      ? (() => { const a = ((f.angle == null ? 90 : f.angle) - 90) * Math.PI / 180; const x = Math.cos(a) / 2, y = Math.sin(a) / 2; return html`<defs><linearGradient id=${gid} x1=${0.5 - x} y1=${0.5 - y} x2=${0.5 + x} y2=${0.5 + y}>${stops}</linearGradient></defs>`; })()
      : html`<defs><radialGradient id=${gid} cx=${f.cx == null ? 0.5 : f.cx} cy=${f.cy == null ? 0.5 : f.cy} r=${f.r == null ? 0.5 : f.r}>${stops}</radialGradient></defs>`;
    return { paint: `url(#${gid})`, opacity: f.opacity == null ? 1 : f.opacity, defs };
  }
  return { paint: rcol(f.color, node) || '#cccccc', opacity: f.opacity == null ? 1 : f.opacity, defs: null };
}

/** ALL visible fills, bottom→top (array order). Each entry { paint, opacity, defs }. */
export function resolveFills(node, html) {
  if (outlineMode) return []; // wireframe: geometry only
  return (node.fills || []).filter((f) => f && f.visible !== false).map((f, i) => paintOf(f, node, i, html));
}

/**
 * First visible fill → { paint, opacity, defs } (legacy single-paint API —
 * text, glass frames and compound groups still paint one layer).
 */
export function resolveFill(node, html) {
  return resolveFills(node, html)[0] || { paint: 'none', opacity: 1, defs: null };
}

/** ALL visible strokes → attr objects (each stroke fully independent). */
export function strokeList(node) {
  if (outlineMode) return [outlineStroke()]; // wireframe: exactly one hairline
  return (node.strokes || []).filter((s) => s && s.visible !== false).map((s, i) => strokeAttrsOf(s, node, i));
}

/** First visible stroke → SVG stroke attrs (legacy single-stroke API). */
export function strokeProps(node) {
  if (outlineMode) return outlineStroke();
  const s = (node.strokes || []).filter((x) => x && x.visible !== false)[0];
  return s ? strokeAttrsOf(s, node) : { stroke: 'none' };
}

/** One stroke → SVG stroke attrs. Arrow markers ride on the FIRST stroke of
 *  lines and open paths (ids are per node, defs from arrowDefsFor). */
function strokeAttrsOf(s, node, ix = 0) {
  const p = { stroke: rcol(s.color, node) || '#1f2430', 'stroke-width': s.weight != null ? s.weight : 1 };
  if (s.opacity != null && s.opacity < 1) p['stroke-opacity'] = s.opacity; // highlighter/marker
  const w = p['stroke-width'];
  if (s.style === 'dashed') p['stroke-dasharray'] = `${w * 4} ${w * 3}`;
  else if (s.style === 'dotted') p['stroke-dasharray'] = `${Math.max(1, w)} ${w * 2.5}`;
  else if (s.dash && s.dash.length) p['stroke-dasharray'] = s.dash.join(' ');
  if (s.cap) p['stroke-linecap'] = s.cap;
  if (s.join) p['stroke-linejoin'] = s.join;
  if (s.miterLimit != null && isFinite(+s.miterLimit)) p['stroke-miterlimit'] = Math.max(1, +s.miterLimit);
  return p;
}

// Markers ride a TRANSPARENT full-geometry twin, never the visible stroke:
// the visible path is end-TRIMMED so it stops at the head's base, and a
// marker on it would be dragged back with the trim — the twin keeps every
// head exactly on the true vertex.
function arrowCarrierEl(node, html) {
  const s = (node.strokes || []).filter((x) => x && x.visible !== false && !x.brush)[0];
  if (!s || (!s.arrowStart && !s.arrowEnd)) return null;
  const sid = safeId(node.id);
  const p = { fill: 'none', stroke: 'transparent', 'stroke-width': s.weight != null ? s.weight : 1 };
  if (s.arrowStart) p['marker-start'] = `url(#vam-${sid}-s)`;
  if (s.arrowEnd) p['marker-end'] = `url(#vam-${sid}-e)`;
  if (node.type === 'line') return html`<line x1="0" y1="0" x2=${node.w} y2=${node.h} ...${p} />`;
  return html`<path d=${arrowCarrierD(node.anchors) || pathD(node.anchors, node.closed)} ...${p} />`;
}

/**
 * The carrier for arrowheads: a 4-point polyline whose first and last
 * segments run along the path's TRUE end tangents.
 *
 * `orient="auto"` takes its angle from the first/last segment of whatever it
 * is attached to, and the real `d` hands it degenerate cases all the time —
 * a cubic whose first control point sits ON the start anchor (one side has a
 * handle, the other doesn't), or a first segment of near-zero length. The
 * angle a renderer picks there is not something to rely on, and the result is
 * an arrowhead pointing sideways. Computing the tangent ourselves removes the
 * guesswork; the carrier is transparent, so only its two ends matter and the
 * heads still land exactly on the end vertices.
 */
function arrowCarrierD(A) {
  if (!A || A.length < 2) return null;
  const dir = (dx, dy) => { const L = Math.hypot(dx, dy); return L > 1e-6 ? { x: dx / L, y: dy / L } : null; };
  const a0 = A[0], an = A[A.length - 1];
  // walk past coincident anchors: a zero-length first segment has no direction
  let a1 = null; for (let i = 1; i < A.length; i++) if (Math.hypot(A[i].x - a0.x, A[i].y - a0.y) > 1e-6) { a1 = A[i]; break; }
  let ap = null; for (let i = A.length - 2; i >= 0; i--) if (Math.hypot(an.x - A[i].x, an.y - A[i].y) > 1e-6) { ap = A[i]; break; }
  if (!a1 || !ap) return null;
  const t0 = dir(a0.outX || 0, a0.outY || 0)
    || dir((a1.x + (a1.inX || 0)) - a0.x, (a1.y + (a1.inY || 0)) - a0.y)
    || dir(a1.x - a0.x, a1.y - a0.y);
  const t1 = dir(-(an.inX || 0), -(an.inY || 0))
    || dir(an.x - (ap.x + (ap.outX || 0)), an.y - (ap.y + (ap.outY || 0)))
    || dir(an.x - ap.x, an.y - ap.y);
  if (!t0 || !t1) return null;
  const k = 1; // stub length: direction is all a marker reads off it
  return `M${rnd(a0.x)} ${rnd(a0.y)}L${rnd(a0.x + t0.x * k)} ${rnd(a0.y + t0.y * k)}`
    + `L${rnd(an.x - t1.x * k)} ${rnd(an.y - t1.y * k)}L${rnd(an.x)} ${rnd(an.y)}`;
}

// ---- stroke ARROWHEADS: marker defs whose refX sits ON THE GLYPH TIP, so an
// arrow tip lands exactly on the end vertex (the marker body extends backward
// over the line end). markerUnits=strokeWidth keeps them scaling with weight.
const arrowsApply = (node) => node.type === 'line' || (node.type === 'path' && !node.closed && !node.d);
// ref = tip x (tip-on-vertex placement), back = trailing edge x ('beyond'
// placement puts THIS on the vertex so the stroke ends exactly there)
const ARROW_GLYPHS = {
  // ref = the glyph's FORWARD extent (its tip side) so "tip on point" works
  // for every shape: the whole glyph sits behind the vertex, touching it,
  // and the stroke trims to `back`. 'out' placement anchors `back` instead.
  arrow: { ref: 10.5, back: 2, refY: 6, el: (html, c) => html`<path d="M2 2L10.5 6L2 10" fill="none" stroke=${c} stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />` },
  triangle: { ref: 11, back: 1, refY: 6, el: (html, c) => html`<path d="M1 1L11 6L1 11Z" fill=${c} stroke="none" />` },
  stealth: { ref: 11, back: 1, refY: 6, el: (html, c) => html`<path d="M1 1L11 6L1 11L4.2 6Z" fill=${c} stroke="none" />` },
  circle: { ref: 10.5, back: 1.5, refY: 6, el: (html, c) => html`<circle cx="6" cy="6" r="4.5" fill=${c} stroke="none" />` },
  ring: { ref: 10, back: 2, refY: 6, el: (html, c) => html`<circle cx="6" cy="6" r="4" fill="none" stroke=${c} stroke-width="1.8" />` },
  square: { ref: 10.5, back: 1.5, refY: 6, el: (html, c) => html`<path d="M1.5 1.5H10.5V10.5H1.5Z" fill=${c} stroke="none" />` },
  bar: { ref: 7, back: 5, refY: 6, el: (html, c) => html`<path d="M6 1L6 11" fill="none" stroke=${c} stroke-width="2" stroke-linecap="round" />` },
  diamond: { ref: 11, back: 1, refY: 6, el: (html, c) => html`<path d="M6 1L11 6L6 11L1 6Z" fill=${c} stroke="none" />` },
};
export function arrowDefsFor(node, html) {
  if (outlineMode || !arrowsApply(node)) return null;
  const s = (node.strokes || []).filter((x) => x && x.visible !== false && !x.brush)[0];
  if (!s || (!s.arrowStart && !s.arrowEnd)) return null;
  const sid = safeId(node.id);
  const color = rcol(s.color, node) || '#1f2430';
  const mw = Math.max(3, 6 * Math.max(0.25, Math.min(4, +(s.arrowSize || 1))));
  // placement: 'tip' (default) and 'in' anchor the GLYPH TIP on the vertex
  // (tip trims the stroke, in lets it run underneath); 'out' anchors the BACK
  // edge — nudged 0.6 units INTO the stroke end or antialiasing shows a seam
  const beyond = s.arrowPlace === 'out';
  const mk = (kind, which) => {
    const g = ARROW_GLYPHS[kind];
    if (!g) return null;
    return html`<marker key=${which} id=${'vam-' + sid + '-' + which} viewBox="0 0 12 12" refX=${beyond ? g.back + 0.6 : g.ref} refY=${g.refY}
      markerWidth=${mw} markerHeight=${mw} markerUnits="strokeWidth" orient=${which === 's' ? 'auto-start-reverse' : 'auto'}>${g.el(html, color)}</marker>`;
  };
  return html`<defs>${s.arrowStart ? mk(s.arrowStart, 's') : null}${s.arrowEnd ? mk(s.arrowEnd, 'e') : null}</defs>`;
}
// Tip-on-vertex placement: the stroke must STOP at the head's base or it pokes
// through open glyphs (the classic V-arrow artifact) — trim the rendered
// geometry (display only, never the stored anchors) by the head's back-to-tip
// length along the end tangent. Only tipped glyphs need it; centred/filled
// ones (circle, bar, diamond) cover the line end by construction.
export function arrowTrimLens(node) {
  const s = (node.strokes || []).filter((x) => x && x.visible !== false && !x.brush)[0];
  // 'out' (head beyond the point) and 'in' (head overlapping a full-length
  // stroke) never trim — only the default tip placement stops the stroke
  if (!s || s.arrowPlace === 'out' || s.arrowPlace === 'in' || (!s.arrowStart && !s.arrowEnd)) return null;
  const wgt = s.weight != null ? +s.weight : 1;
  // floor 3 marker units: a head thinner than ~3× the stroke reads as the
  // stroke poking through it — tiny percentages clamp up instead
  const mw = Math.max(3, 6 * Math.max(0.25, Math.min(4, +(s.arrowSize || 1))));
  // full head length minus a real overlap INTO the glyph — antialiasing at
  // low zoom turns a sub-pixel seam into a visible gap. The overlap scales
  // with weight but never eats a small head whole (cap at 40% of its length).
  const len = (kind) => {
    const g = ARROW_GLYPHS[kind]; if (!g) return 0;
    const full = ((g.ref - g.back) / 12) * mw * wgt;
    return Math.max(0, full - Math.min(Math.max(1, wgt * 0.4), full * 0.4));
  };
  const a = s.arrowStart ? len(s.arrowStart) : 0, b = s.arrowEnd ? len(s.arrowEnd) : 0;
  return (a || b) ? { start: a, end: b } : null;
}
const _alerp = (p, q, t) => ({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t });
const _asegPts = (a, b) => [{ x: a.x, y: a.y }, { x: a.x + (a.outX || 0), y: a.y + (a.outY || 0) }, { x: b.x + (b.inX || 0), y: b.y + (b.inY || 0) }, { x: b.x, y: b.y }];
const _abezAt = (p, t) => { const u = 1 - t; return {
  x: u * u * u * p[0].x + 3 * u * u * t * p[1].x + 3 * u * t * t * p[2].x + t * t * t * p[3].x,
  y: u * u * u * p[0].y + 3 * u * u * t * p[1].y + 3 * u * t * t * p[2].y + t * t * t * p[3].y,
}; };
const _asegLen = (p) => { let L = 0, prev = p[0]; for (let i = 1; i <= 16; i++) { const q = _abezAt(p, i / 16); L += Math.hypot(q.x - prev.x, q.y - prev.y); prev = q; } return L; };
const _asplit = (p, t) => { // de Casteljau → [left4, right4]
  const q0 = _alerp(p[0], p[1], t), q1 = _alerp(p[1], p[2], t), q2 = _alerp(p[2], p[3], t);
  const r0 = _alerp(q0, q1, t), r1 = _alerp(q1, q2, t), m = _alerp(r0, r1, t);
  return [[p[0], q0, r0, m], [m, r1, q2, p[3]]];
};
/** Trim by ARC LENGTH, consuming whole segments when the head is longer than
 *  the last one — a long head on a short final segment must keep walking back
 *  or the stroke pokes past it. */
export function trimAnchorsEnds(anchors, tr) {
  let A = anchors.map((a) => ({ ...a }));
  let rem = tr.end || 0;
  while (rem > 0.5 && A.length >= 2) {
    const a = A[A.length - 2], b = A[A.length - 1];
    const p = _asegPts(a, b);
    const L = _asegLen(p);
    if (rem >= L - 0.5 && A.length > 2) { A.pop(); rem -= L; continue; }
    // sample back from the end; INTERPOLATE inside the crossing step (flooring
    // to the sample over-trimmed by up to 1/16 of a segment = a visible gap)
    let acc = 0, prev = p[3], tcut = 0.03;
    for (let i = 15; i >= 0; i--) {
      const q = _abezAt(p, i / 16);
      const step = Math.hypot(q.x - prev.x, q.y - prev.y);
      if (acc + step >= rem) { const f = (rem - acc) / Math.max(0.001, step); tcut = Math.max(0.03, (i + 1 - f) / 16); break; }
      acc += step; prev = q;
    }
    const L4 = _asplit(p, tcut)[0];
    a.outX = L4[1].x - L4[0].x; a.outY = L4[1].y - L4[0].y;
    A[A.length - 1] = { ...b, x: L4[3].x, y: L4[3].y, inX: L4[2].x - L4[3].x, inY: L4[2].y - L4[3].y };
    rem = 0;
  }
  rem = tr.start || 0;
  while (rem > 0.5 && A.length >= 2) {
    const a = A[0], b = A[1];
    const p = _asegPts(a, b);
    const L = _asegLen(p);
    if (rem >= L - 0.5 && A.length > 2) { A.shift(); rem -= L; continue; }
    let acc = 0, prev = p[0], tcut = 0.97;
    for (let i = 1; i <= 16; i++) {
      const q = _abezAt(p, i / 16);
      const step = Math.hypot(q.x - prev.x, q.y - prev.y);
      if (acc + step >= rem) { const f = (rem - acc) / Math.max(0.001, step); tcut = Math.min(0.97, (i - 1 + f) / 16); break; }
      acc += step; prev = q;
    }
    const R4 = _asplit(p, tcut)[1];
    A[0] = { ...a, x: R4[0].x, y: R4[0].y, outX: R4[1].x - R4[0].x, outY: R4[1].y - R4[0].y };
    A[1] = { ...b, inX: R4[2].x - b.x, inY: R4[2].y - b.y };
    rem = 0;
  }
  return A;
}


/**
 * Stack every paint layer over one geometry: fills bottom→top, then strokes.
 * ≤1 fill and ≤1 stroke emits the exact legacy single-element markup (the
 * overwhelmingly common case — no DOM-shape change, no perf regression).
 * Returns { el, defs: [] }.
 */
// A transparent, deliberately fat stroke over the same geometry: invisible,
// but it is what the pointer actually lands on in wireframe mode. Scaled by
// vector-effect so the grab area stays constant on screen at any zoom.
function outlineHit(html, tag, geom) {
  return html`<${tag} ...${geom} fill="none" stroke="transparent" stroke-width="10"
    vector-effect="non-scaling-stroke" stroke-linejoin="round" stroke-linecap="round" />`;
}

function paintedGeom(html, node, tag, geom, opts = {}) {
  const fills = resolveFills(node, html);
  const allRaw = (node.strokes || []).filter((s) => s && s.visible !== false);
  // BRUSHED strokes leave the plain-stroke pipeline entirely: no dash/cap/
  // join, and NEVER the inside/outside clip+mask machinery (it would clip
  // the artwork). They come back as elements appended after the strokes.
  const rawBrushed = brushResolver && !outlineMode ? allRaw.filter((s) => s.brush) : [];
  const rawStrokes = rawBrushed.length ? allRaw.filter((s) => !s.brush) : allRaw;
  const strokes = outlineMode ? strokeList(node) : rawStrokes.map((s, i) => strokeAttrsOf(s, node, i));
  const brushEls = rawBrushed.length ? brushedEls(html, node, rawBrushed) : [];
  // Stroke ALIGNMENT (inside/outside) needs a closed silhouette to clip
  // against: draw at 2× weight, then keep only the inner half (clipPath of the
  // geometry) or the outer half (mask that blacks out the interior).
  const alignable = !!opts.closed;
  const anyAlign = !outlineMode && alignable && rawStrokes.some((s) => s.align === 'inside' || s.align === 'outside');
  if (fills.length <= 1 && strokes.length <= 1 && !anyAlign && !brushEls.length) {
    const { paint, opacity: fo, defs } = fills[0] || { paint: 'none', opacity: 1, defs: null };
    const sp = strokes[0] || { stroke: 'none' };
    const el0 = html`<${tag} ...${geom} fill=${paint} fill-opacity=${fo} ...${sp} />`;
    // WIREFRAME HIT TARGET: outline mode paints fill:none + a hairline, so the
    // interior stops answering elementFromPoint and the only thing left to hit
    // is a 1px line. Pair every outlined shape with a transparent fat stroke
    // along the SAME geometry, so hovering near the line selects it.
    return { el: outlineMode ? html`<g>${el0}${outlineHit(html, tag, geom)}</g>` : el0, defs: defs ? [defs] : [] };
  }
  const sid = safeId(node.id);
  const defs = fills.map((f) => f.defs).filter(Boolean);
  if (anyAlign) {
    const outs = rawStrokes.filter((s) => s.align === 'outside');
    if (rawStrokes.some((s) => s.align === 'inside')) {
      defs.push(html`<defs><clipPath id=${'pgin-' + sid}><${tag} ...${geom} /></clipPath></defs>`);
    }
    if (outs.length) {
      // mask region: node box + the widest outside stroke (plus curve slack)
      const m = Math.max(...outs.map((s) => (s.weight != null ? s.weight : 1))) * 2 + 8;
      const bw = (node.w || 0) + m * 2, bh = (node.h || 0) + m * 2;
      defs.push(html`<defs><mask id=${'pgout-' + sid} maskUnits="userSpaceOnUse" x=${-m} y=${-m} width=${bw} height=${bh}>
        <rect x=${-m} y=${-m} width=${bw} height=${bh} fill="#ffffff" />
        <${tag} ...${geom} fill="#000000" stroke="none" />
      </mask></defs>`);
    }
  }
  const els = [
    ...fills.map((f, i) => html`<${tag} key=${'f' + i} ...${geom} fill=${f.paint} fill-opacity=${f.opacity} stroke="none" />`),
    ...strokes.map((sp, i) => {
      const raw = rawStrokes[i] || {};
      const al = alignable ? raw.align : null;
      const w2 = (raw.weight != null ? raw.weight : 1) * 2;
      if (al === 'inside') return html`<${tag} key=${'s' + i} ...${geom} fill="none" ...${sp} stroke-width=${w2} clip-path=${'url(#pgin-' + sid + ')'} />`;
      if (al === 'outside') return html`<${tag} key=${'s' + i} ...${geom} fill="none" ...${sp} stroke-width=${w2} mask=${'url(#pgout-' + sid + ')'} />`;
      return html`<${tag} key=${'s' + i} ...${geom} fill="none" ...${sp} />`;
    }),
    ...brushEls, // brushed strokes paint ON TOP of plain strokes, in stack order
    ...(outlineMode ? [outlineHit(html, tag, geom)] : []), // wireframe grab area
  ];
  return { el: html`<g>${els}</g>`, defs };
}

const isHardShadow = (e) => e && e.type === 'shadow' && e.visible !== false && !(+e.blur > 0.5);
const visibleShadows = (node, cap) => (node.effects || []).filter((x) => x && x.type === 'shadow' && x.visible !== false).slice(0, cap || 8);

/**
 * Drop shadows → one CSS filter string (null when none).
 *
 * `mode: 'soft'` leaves the ZERO-BLUR ones out, because a CSS filter is
 * RASTERISED: zoom in and a hard offset shadow turns into visible stair-steps
 * (comic-book extrude lettering and a brutalist theme's hard block are made of
 * these). Those are drawn as real geometry instead — see `hardShadowEls`.
 */
export function shadowFilter(node, mode) {
  if (outlineMode) return null; // wireframe: no effects
  const list = visibleShadows(node, 8).filter((e) => (mode === 'soft' ? !isHardShadow(e) : true));
  if (!list.length) return null;
  return list.map((e) => `drop-shadow(${e.x || 0}px ${e.y || 0}px ${e.blur || 0}px ${e.color || 'rgba(0,0,0,.25)'})`).join(' ');
}
// ^ CSS form, kept for HTML surfaces only (a <div>, a foreignObject label) —
// the SVG canvas goes through effectsFilterDef instead, because WebKit ignores
// CSS filter functions on SVG elements entirely.

/**
 * A zero-blur shadow is the silhouette moved, nothing more — so paint it as a
 * COPY OF THE GEOMETRY, tinted and offset. Pure vector, so it stays razor
 * sharp at any zoom, where the filter version stair-steps. Deepest first, so
 * the stack reads as an extrude.
 */
export function hardShadowEls(node, html, flowText, leaf) {
  if (outlineMode) return null;
  // geometry, not filter passes: a dense stack is affordable and is what
  // turns a stepped extrude into a solid slab
  const list = visibleShadows(node, 32).filter(isHardShadow);
  if (!list.length) return null;
  return list.map((e, i) => {
    const col = e.color || 'rgba(0,0,0,.25)';
    const ghost = {
      ...node, effects: [], blur: null, backdropBlur: null, glass: null, opacity: 1,
      fills: [{ type: 'solid', color: col }],
      strokes: (node.strokes || []).map((s) => ({ ...s, color: col })),
    };
    return html`<g key=${'hs' + i} transform=${`translate(${e.x || 0} ${e.y || 0})`} style=${{ pointerEvents: 'none' }}>${leaf(ghost, html, flowText)}</g>`;
  });
}

/**
 * THE WHOLE EFFECT STACK AS ONE SVG <filter> — inner shadows, then drop
 * shadows, then layer blur, in the order a CSS filter list would apply them.
 *
 * Why not CSS: `filter: drop-shadow(...)` on an SVG element paints in Chrome
 * and paints NOTHING in WebKit. Verified against real engines — every CSS
 * filter FUNCTION on an `<svg><g>` is ignored by Safari (a plain drop-shadow,
 * a chain of two, one mixed with url(), and `blur()` alike), while a `<filter>`
 * referenced by url() renders identically in both. So the shadows a designer
 * placed in Chrome simply were not there in Safari — and layer blur with them.
 *
 * `feDropShadow` chains exactly like the CSS function does: each takes the
 * previous result, so shadow N shadows everything painted so far. CSS blur
 * RADIUS is twice the Gaussian stdDeviation, hence the halving.
 *
 * The region has to be sized by hand: an SVG filter clips to it (default
 * -10%..120% of the bbox), where CSS drop-shadow never clips. `fxPad` is the
 * bleed in user units; it also travels to the PDF exporter, which needs the
 * same number to know how much room to leave around the rasterised layer.
 */
export function effectsFilterDef(node, html, { softOnly }) {
  if (outlineMode) return null; // wireframe: no effects
  const inner = (node.effects || []).filter((x) => x && x.type === 'inner' && x.visible !== false).slice(0, 8);
  const drops = visibleShadows(node, 8).filter((e) => (softOnly ? !isHardShadow(e) : true));
  const blurPx = (node.blur != null && +node.blur > 0) ? +node.blur : 0;
  if (!inner.length && !drops.length && !blurPx) return null;

  const fid = `vefx-${safeId(node.id)}`;
  const parts = [];
  let src = 'SourceGraphic';

  inner.forEach((e, i) => {
    parts.push(html`<${Fragment2} key=${'i' + i}>
      <feOffset in="SourceAlpha" dx=${e.x || 0} dy=${e.y || 0} result=${'o' + i} />
      <feGaussianBlur in=${'o' + i} stdDeviation=${Math.max(0, e.blur || 0) / 2} result=${'b' + i} />
      <feComposite operator="out" in="SourceAlpha" in2=${'b' + i} result=${'rim' + i} />
      <feFlood flood-color=${e.color || 'rgba(0,0,0,.35)'} result=${'c' + i} />
      <feComposite operator="in" in=${'c' + i} in2=${'rim' + i} result=${'sh' + i} />
    <//>`);
  });
  if (inner.length) {
    parts.push(html`<feMerge key="im" result="inned">
      <feMergeNode in="SourceGraphic" />
      ${inner.map((_, i) => html`<feMergeNode key=${i} in=${'sh' + i} />`)}
    </feMerge>`);
    src = 'inned';
  }
  drops.forEach((e, i) => {
    const out = 'ds' + i;
    parts.push(html`<feDropShadow key=${'d' + i} in=${src} dx=${e.x || 0} dy=${e.y || 0}
      stdDeviation=${Math.max(0, e.blur || 0) / 2} flood-color=${e.color || 'rgba(0,0,0,.25)'} result=${out} />`);
    src = out;
  });
  if (blurPx) { parts.push(html`<feGaussianBlur key="lb" in=${src} stdDeviation=${blurPx / 2} result="lbl" />`); src = 'lbl'; }

  // bleed: the furthest any pass can push paint outside the geometry
  let fxPad = 0;
  for (const e of drops) fxPad = Math.max(fxPad, Math.max(Math.abs(e.x || 0), Math.abs(e.y || 0)) + Math.abs(e.blur || 0) * 1.5);
  for (const e of inner) fxPad = Math.max(fxPad, 1); // inner shadows stay inside
  if (blurPx) fxPad = Math.max(fxPad, blurPx * 3);
  // …as a fraction of the box, because objectBoundingBox units survive any
  // transform on the element (userSpaceOnUse would not)
  const w = Math.max(1, +node.w || 1), h = Math.max(1, +node.h || 1);
  const pct = (m, size) => Math.min(400, Math.ceil((m / size) * 100) + 2);
  const mx = pct(fxPad, w), my = pct(fxPad, h);
  const def = html`<defs><filter id=${fid} x=${-mx + '%'} y=${-my + '%'} width=${100 + mx * 2 + '%'} height=${100 + my * 2 + '%'}
    color-interpolation-filters="sRGB">${parts}</filter></defs>`;
  return { def, url: `url(#${fid})`, fxPad, blurPx };
}

/**
 * INNER shadows (max 8) → an SVG <filter> def + its url. CSS drop-shadow()
 * cannot paint inward, so each inner shadow is: offset+blur the alpha, punch
 * it out of the silhouette (composite out), tint, and merge over the source.
 */
export function innerShadowDef(node, html) {
  if (outlineMode) return null; // wireframe: no effects
  const list = (node.effects || []).filter((x) => x.type === 'inner' && x.visible !== false).slice(0, 8);
  if (!list.length) return null;
  const fid = `veins-${safeId(node.id)}`;
  const chains = list.map((e, i) => html`<${Fragment2} key=${i}>
    <feOffset in="SourceAlpha" dx=${e.x || 0} dy=${e.y || 0} result=${'o' + i} />
    <feGaussianBlur in=${'o' + i} stdDeviation=${Math.max(0, e.blur || 0) / 2} result=${'b' + i} />
    <feComposite operator="out" in="SourceAlpha" in2=${'b' + i} result=${'rim' + i} />
    <feFlood flood-color=${e.color || 'rgba(0,0,0,.35)'} result=${'c' + i} />
    <feComposite operator="in" in=${'c' + i} in2=${'rim' + i} result=${'sh' + i} />
  <//>`);
  const def = html`<defs><filter id=${fid} x="-20%" y="-20%" width="140%" height="140%" color-interpolation-filters="sRGB">
    ${chains}
    <feMerge>
      <feMergeNode in="SourceGraphic" />
      ${list.map((_, i) => html`<feMergeNode key=${i} in=${'sh' + i} />`)}
    </feMerge>
  </filter></defs>`;
  return { def, url: `url(#${fid})` };
}
// htm needs a component reference for fragments in this file's scope.
const Fragment2 = ({ children }) => children;

// ------------------------------------------------------------- leaves ----
function leafEl(node, html, flowText) {
  const { paint, opacity: fo, defs } = resolveFill(node, html);
  const sp = strokeProps(node);
  const aDefs = arrowDefsFor(node, html); // stroke arrowheads (line / open path)
  const aCar = aDefs ? arrowCarrierEl(node, html) : null; // heads on the UNTRIMMED twin
  const wrap = (el, fat) => (defs || fat || aDefs) ? html`<g>${defs}${aDefs}${el}${aCar}${fat}</g>` : el;
  // Transparent fat twin for stroke-only leaves (line/open path) → clickable.
  const fatFor = (d) => html`<path d=${d} fill="none" stroke="transparent" stroke-width="12" />`;
  // Multi-paint wrapper: paintedGeom's own defs (one per gradient fill layer).
  const wrapPg = (pg, fat) => (pg.defs.length || fat || aDefs) ? html`<g>${pg.defs}${aDefs}${pg.el}${aCar}${fat}</g>` : pg.el;
  switch (node.type) {
    case 'rect':
    case 'frame':
    { const rg = rectGeomOf(node); return wrapPg(paintedGeom(html, node, rg.tag, rg.geom, { closed: true })); }
    case 'ellipse':
      return wrapPg(paintedGeom(html, node, 'ellipse', { cx: node.w / 2, cy: node.h / 2, rx: node.w / 2, ry: node.h / 2 }, { closed: true }));
    case 'line': {
      // lines bypass paintedGeom — give brushed strokes the same treatment
      const rawB = brushResolver && !outlineMode ? (node.strokes || []).filter((s) => s && s.visible !== false && s.brush) : [];
      if (rawB.length) {
        const bEls = brushedEls(node && html ? html : html, node, rawB);
        const plain = { ...node, strokes: (node.strokes || []).filter((s) => !(s && s.brush)) };
        const rest = plain.strokes.filter((s) => s && s.visible !== false).length ? leafEl(plain, html, flowText) : null;
        return html`<g>${rest}${bEls}</g>`;
      }
      const strokes = strokeList(node);
      // arrow trim on plain lines: pull each end back along the segment
      const trL = arrowTrimLens(node);
      let geom = { x1: 0, y1: 0, x2: node.w, y2: node.h };
      if (trL) {
        const L = Math.hypot(node.w, node.h) || 1, ux = node.w / L, uy = node.h / L;
        geom = { x1: trL.start * ux, y1: trL.start * uy, x2: node.w - trL.end * ux, y2: node.h - trL.end * uy };
      }
      const head = node.arrowEnd
        ? html`<path d=${lineArrowHead(node.w, node.h, Math.max(9, (sp['stroke-width'] || 2) * 3))} fill=${sp.stroke && sp.stroke !== 'none' ? sp.stroke : '#1f2430'} stroke="none" />`
        : null;
      const lines = strokes.length > 1
        ? strokes.map((st, i) => html`<line key=${'s' + i} ...${geom} ...${st} />`)
        : [html`<line ...${geom} ...${sp} />`];
      const line = (head || lines.length > 1) ? html`<g>${lines}${head}</g>` : lines[0];
      return wrap(line, fatFor(`M 0 0 L ${node.w} ${node.h}`));
    }
    case 'polygon':
    case 'star':
      return wrapPg(paintedGeom(html, node, 'polygon', { points: polyPoints(node) }, { closed: true }));
    case 'diamond': case 'data': case 'terminator': case 'document':
    case 'hexagon': case 'cylinder': case 'triangle': case 'cross': {
      const d = SHAPE_FN[node.type](node.w, node.h);
      const pg = paintedGeom(html, node, 'path', { d, 'stroke-linejoin': 'round' }, { closed: true });
      // Cylinder cap seam — only drawn when the node has a stroke (no gray default).
      const seam = (node.type === 'cylinder' && sp.stroke !== 'none')
        ? html`<path d=${CYL_SEAM(node.w, node.h)} fill="none" stroke=${sp.stroke} stroke-width=${sp['stroke-width'] || 2} />`
        : null;
      return html`<g>${pg.defs}${pg.el}${seam}</g>`;
    }
    case 'path': {
      // a balloon recomputes its contour from its own parameters (see balloonSync)
      if (node.balloon) node = balloonSync(node);
      // `holes`: extra closed subpaths kept from a compound SVG so its holes
      // (e.g. counters/eyes) survive when the outer contour becomes editable.
      const hasHoles = node.holes && node.holes.length;
      // arrowheads (tip-on-vertex): render a trimmed copy so the stroke stops
      // at the head's base — stored anchors are never touched
      const trA = arrowsApply(node) ? arrowTrimLens(node) : null;
      const anch9 = trA && node.anchors && node.anchors.length >= 2 ? trimAnchorsEnds(node.anchors, trA) : node.anchors;
      const d = node.d || (hasHoles
        ? pathD(anch9, node.closed) + ' ' + node.holes.map((h) => pathD(h.anchors, h.closed !== false)).join(' ')
        : pathD(anch9, node.closed));
      // evenodd ONLY for compound `d`/holes (real holes); anchors paths use
      // nonzero — otherwise ink-stroke caps that slightly self-intersect punch
      // hollow circles into the fill.
      const p = { d, fill: (node.closed || node.d || hasHoles) ? paint : 'none', 'fill-opacity': fo, 'fill-rule': (node.d || hasHoles) ? 'evenodd' : 'nonzero', ...sp };
      // TEXT ON A PATH — Illustrator-style type along the spine
      if (node.pathText || (pathTextEdit && pathTextEdit.id === node.id)) {
        const tpId = `tp-${safeId(node.id)}`;
        const fs9 = node.fontSize || 20;
        // alignment along the curve (reuses the node's `align` field) +
        // vertical side relative to the stroke
        // defaults MATCH the Typography UI: center along the curve, ABOVE it;
        // the v-align buttons (top/middle/bottom) map to above/on/below
        const align9 = node.align || 'center';
        const anchor9 = align9 === 'center' ? 'middle' : align9 === 'right' ? 'end' : 'start';
        const baseOff = align9 === 'center' ? 50 : align9 === 'right' ? 100 : 0;
        const off9 = Math.max(0, Math.min(100, baseOff + (node.pathTextOffset || 0)));
        const side9 = node.valign === 'middle' ? 'on' : node.valign === 'bottom' ? 'below' : 'above';
        const dy9 = side9 === 'below' ? fs9 * 1.05 : side9 === 'on' ? fs9 * 0.35 : -fs9 * 0.3;
        // pointer events ON — clicking the type itself selects/edits the path
        const tprops = { 'font-size': fs9, 'font-weight': node.fontWeight || 400, 'font-family': famCss(node.fontFamily), fill: node.textColor || (sp.stroke !== 'none' ? sp.stroke : '#1f2430'), 'letter-spacing': node.letterSpacing || 0, 'text-decoration': node.textDecoration || 'none', 'text-anchor': anchor9, dy: dy9, style: { textTransform: node.textCase || 'none', fontFeatureSettings: otFeatures(node), whiteSpace: 'pre' } };
        // wireframe: type on a path is a hairline with no fill like all other type (its own style is kept)
        if (outlineMode) { const o9 = outlineTextSvg(); Object.assign(tprops, o9, { style: { ...tprops.style, ...o9.style } }); }
        // live editing: split at the caret and draw a thin caret mark on-curve
        const editing9 = pathTextEdit && pathTextEdit.id === node.id;
        const txt9 = String(node.pathText || '');
        const caret9 = editing9 ? Math.max(0, Math.min(txt9.length, pathTextEdit.caret == null ? txt9.length : pathTextEdit.caret)) : -1;
        const body9 = editing9
          ? [txt9.slice(0, caret9), html`<tspan fill="#9747ff" font-weight="700">|</tspan>`, txt9.slice(caret9)]
          : txt9;
        return wrap(html`<g><path id=${tpId} ...${p} />
          <text ...${tprops}><textPath href=${'#' + tpId} startOffset=${off9 + '%'}>${body9}</textPath></text>
        </g>`, (!node.closed && !node.d) || paint === 'none' ? fatFor(d) : null);
      }
      // Open paths never fill — strip fills so the stack is stroke-only.
      const fillable = node.closed || node.d || hasHoles;
      const pg = paintedGeom(html, fillable ? node : { ...node, fills: [] }, 'path', { d, 'fill-rule': (node.d || hasHoles) ? 'evenodd' : 'nonzero' }, { closed: !!fillable });
      return wrapPg(pg, (!node.closed && !node.d) || paint === 'none' ? fatFor(d) : null);
    }
    case 'image': {
      if (outlineMode) return crossedBox(html, node); // wireframe: raster placeholder
      const par = node.objectFit === 'contain' ? 'xMidYMid meet' : 'xMidYMid slice';
      // CROP (⌘-drag an edge, Figma): the picture paints into its CONTENT box,
      // the node box grown by the hidden insets, and the node box clips it. The
      // content box is what a crop gesture holds still, so the picture never
      // moves while its window does. A real clip-path ATTRIBUTE, like a frame's,
      // so the PDF exporter carries it through svg2pdf instead of rasterizing.
      const c = node.crop;
      if (c && (c.l || c.t || c.r || c.b)) {
        const cid = `imgc-${safeId(node.id)}`;
        const l = +c.l || 0, t = +c.t || 0;
        return html`<g>
          <defs><clipPath id=${cid}><rect x="0" y="0" width=${node.w} height=${node.h} /></clipPath></defs>
          <image href=${node.src} x=${-l} y=${-t} width=${Math.max(1, node.w + l + (+c.r || 0))} height=${Math.max(1, node.h + t + (+c.b || 0))} preserveAspectRatio=${par} clip-path=${`url(#${cid})`} />
        </g>`;
      }
      return html`<image href=${node.src} x="0" y="0" width=${node.w} height=${node.h} preserveAspectRatio=${par} />`;
    }
    case 'media': {
      if (outlineMode) return crossedBox(html, node);
      const res = mediaResolver ? mediaResolver(node.assetId, node) : null;
      if (res && res.kind === 'video') {
        // Pooled <video>: key pins identity; the sync controller owns time.
        return html`<g>
          <rect x="0" y="0" width=${node.w} height=${node.h} fill="#000" />
          <foreignObject key=${'mv-' + node.id} x="0" y="0" width=${node.w} height=${node.h} style=${{ pointerEvents: 'none' }}>
            <video xmlns="http://www.w3.org/1999/xhtml" data-media-node=${node.id} data-asset=${node.assetId}
              src=${res.url} muted playsinline preload="auto"
              style=${{ width: '100%', height: '100%', objectFit: node.objectFit === 'contain' ? 'contain' : 'cover', display: 'block' }}></video>
          </foreignObject>
          <rect x="0" y="0" width=${node.w} height=${node.h} fill="transparent" stroke="none" />
        </g>`;
      }
      if (res && res.kind === 'image') {
        return html`<image href=${res.url} x="0" y="0" width=${node.w} height=${node.h} preserveAspectRatio=${node.objectFit === 'contain' ? 'xMidYMid meet' : 'xMidYMid slice'} />`;
      }
      // unresolved (asset still loading / audio-only): placeholder chip
      return html`<g>
        <rect x="0" y="0" width=${node.w} height=${node.h} rx="6" fill="#1c1c26" stroke="#3a3a48" />
        <text x=${node.w / 2} y=${node.h / 2} text-anchor="middle" dominant-baseline="middle" fill="#8d90a0" font-size="12">media</text>
      </g>`;
    }
    case 'text':
      return wrap(textEl(node, html, paint, flowText));
    default:
      return null;
  }
}

import { richToHtml, textPads, esc as escText } from './text-engine.js';
import { evalExpr } from './expr.js';

// Optional markdown renderer (board's snarkdown+sanitize), injected by app.js.
let labelMd = null;
// Live path-text editing state (app sets before each render): the caret is
// drawn ON the curve at the input's selection position.
let pathTextEdit = null; // { id, caret }
export function setPathTextEditing(st) { pathTextEdit = st; }
export const setLabelMd = (fn) => { labelMd = fn; };

/**
 * Media resolver — injected by widgets that support `type:'media'` nodes
 * (the video editor). Given an assetId returns `{ kind:'video'|'audio'|
 * 'image', url, poster? } | null`. Video renders as a <foreignObject>-wrapped
 * pooled <video> (data-asset/data-node attrs let the playback controller
 * drive currentTime imperatively — React never touches the element after
 * mount); without a resolver a media node renders as a placeholder box.
 */
let mediaResolver = null;
export const setMediaResolver = (fn) => { mediaResolver = fn; };
// The CJK face sits in FRONT of the OS stack on purpose. No Latin family in
// the catalog carries kana or hanzi, so without it Japanese text resolved to
// whatever the machine happened to ship — Hiragino here, Yu Gothic there, and
// NOTHING a PDF can embed. Its @font-face is pinned to the CJK code points
// (fonts.js CJK_RANGE), so it can only ever paint characters the document's
// real font cannot.
const LABEL_FONT = "Inter, 'Noto Sans JP', -apple-system, BlinkMacSystemFont, 'Segoe UI', system-ui, sans-serif";
// A stored fontFamily may be a single family ("Poppins") OR a full stack
// ("Georgia, 'Times New Roman', serif"). Only quote a bare single family — a
// stack already has commas and must NOT be wrapped (that produced invalid CSS
// so text silently fell back to Inter). Always append the base fallback.
export function famCss(ff) { return ff ? ((/[,'"]/.test(ff) ? ff : `'${ff}'`) + ', ' + LABEL_FONT) : LABEL_FONT; }
// OpenType toggles → font-feature-settings (ligatures on by default)
const otFeatures = (node) => {
  const parts = [];
  if (node.otLiga === false) parts.push('"liga" 0', '"clig" 0');
  if (node.otTnum) parts.push('"tnum" 1');
  return parts.length ? parts.join(', ') : 'normal';
};
// Vertical trim (Figma's leading-trim): strip the half-leading from the
// first/last lines by shrinking the block padding.
const vtrimPad = (node) => {
  const [pt, pr, pb, pl] = textPads(node);
  if (!node.vtrim) return `${pt}px ${pr}px ${pb}px ${pl}px`;
  const fs = node.fontSize || 18, lh = node.lineHeight || 1.3;
  const trim = Math.max(0, ((lh - 1) * fs) / 2 + fs * 0.08);
  return `${Math.max(0, pt - trim)}px ${pr}px ${Math.max(0, pb - trim)}px ${pl}px`;
};

/**
 * Board-style label INSIDE a shape (any leaf with a `text` field): centered by
 * default, h/v alignable, MARKDOWN-rendered (foreignObject) like the collab
 * board. Hidden while the node is being inline-edited.
 */
function shapeLabel(node, html, color, flowText) {
  const text = flowText !== undefined ? flowText : node.text;
  const hasRich = flowText === undefined && node.rich && node.rich.length;
  if (!hasRich && (text == null || text === '')) return null;
  if (labelMd || hasRich) {
    // precedence: structured RUNS → flow-split plain text → markdown. TEXT nodes
    // render in PARAGRAPH mode (each hard return is a <p> carrying --psp) so
    // paragraph spacing applies — in the editor every Enter is one '\n', which
    // snarkdown would turn into a <br> (no margin). A text node that IS a
    // markdown LIST keeps labelMd (bullets); shapes + flowing text keep theirs.
    const isTextList = node.type === 'text' && /^[ \t]*(?:[-*+][ \t]|\d+\.[ \t])/m.test(String(text == null ? '' : text));
    const mdHtml = hasRich ? richToHtml(node.rich, 1, true)
      : (node.type === 'text' && !isTextList) ? richToHtml([{ t: String(text == null ? '' : text) }], 1, true)
      : (flowText !== undefined ? escText(String(text)).replace(/\n/g, '<br/>') : labelMd(String(text)));
    if (mdHtml != null) {
      const fs2 = node.fontSize || 18;
      // TEXT nodes default to TOP (matching the editor + inspector, which both
      // treat text valign as 'top'); shapes default to middle. render.js used to
      // default text to 'middle' → text jumped center↔top between edit + display.
      const valign2 = node.valign || (node.type === 'text' ? 'top' : 'middle');
      // A HUGGING text box (auto / auto-h) has NO vertical slack, so valign is
      // moot — force TOP. Flexbox centering rounds (boxH − contentH)/2 to the
      // device-pixel grid, and that rounding jitters the whole block up/down as
      // the box scales continuously (the visible "line wiggle" during scale).
      const hugText = node.type === 'text' && (node.sizing || 'auto') !== 'fixed';
      const justify = (hugText || valign2 === 'top') ? 'flex-start' : valign2 === 'bottom' ? 'flex-end' : 'center';
      // Text color: explicit textColor wins; TEXT nodes with a GRADIENT fill
      // get Figma-style gradient type via background-clip.
      const solidIncoming = color && !String(color).startsWith('url(') ? color : null;
      // TEXT nodes: the FILL is the text color (Figma semantics — one knob).
      // Shapes: textColor styles the label independently of the shape fill.
      let colorCss = { color: rcol((node.type === 'text' ? (solidIncoming || node.textColor) : (node.textColor || solidIncoming)) || '#1f2430', node) };
      const f0 = (node.fills || [])[0];
      // A GRADIENT fill wins over textColor for TEXT (consistent with a solid
      // fill, which already overrides textColor above) — otherwise a legacy /
      // preset textColor silently blanks a gradient the user (or agent) set.
      if (node.type === 'text' && f0 && (f0.type === 'linear' || f0.type === 'radial') && f0.stops && f0.stops.length) {
        const stops = f0.stops.map((st) => `${rcol(st.color, node)} ${Math.round(st.offset * 100)}%`).join(', ');
        const grad = f0.type === 'linear' ? `linear-gradient(${f0.angle == null ? 90 : f0.angle}deg, ${stops})` : `radial-gradient(circle, ${stops})`;
        colorCss = { background: grad, WebkitBackgroundClip: 'text', backgroundClip: 'text', color: 'transparent' };
      }
      if (outlineMode) colorCss = outlineTextCss(); // wireframe: a hairline per glyph, no fill
      // WebKit ALWAYS clips <foreignObject> content to its viewport box —
      // `overflow: visible` is ignored (long-standing WebKit bug), while Blink
      // honors it. Auto-sizing text routinely runs a few px past its stored
      // box (cross-browser font-metric drift, async font swaps), so in Safari
      // paragraphs hard-clipped mid-line. Give NON-FIXED text an OVERSIZED
      // foreignObject viewport and keep the inner label at the node's REAL box
      // (explicit px, was 100%) so alignment math is unchanged — the label's
      // own overflow is visible in every engine, and fixed-sizing text keeps
      // its exact clipping box.
      const foW = hugText ? node.w + Math.max(240, Math.ceil(node.w * 0.5)) : node.w;
      const foH = hugText ? node.h + Math.max(360, Math.ceil(node.h)) : node.h;
      return html`<foreignObject x="0" y="0" width=${foW} height=${foH} style=${{ pointerEvents: 'none', overflow: hugText ? 'visible' : 'hidden' }}>
        <div xmlns="http://www.w3.org/1999/xhtml" class="ve-label" lang="en" style=${{ width: hugText ? node.w + 'px' : '100%', height: hugText ? node.h + 'px' : '100%', display: 'flex', flexDirection: 'column', justifyContent: justify, textAlign: node.align || 'center', padding: vtrimPad(node), boxSizing: 'border-box', whiteSpace: node.type === 'text' && (node.sizing || 'auto') === 'auto' ? 'pre' : 'normal', fontSize: fs2 + 'px', lineHeight: String(node.lineHeight || 1.3), fontWeight: String(node.fontWeight || 400), fontFamily: famCss(node.fontFamily), wordBreak: 'break-word', letterSpacing: (node.letterSpacing || 0) + 'px', textTransform: node.textCase || 'none', textDecoration: node.textDecoration || 'none', hyphens: node.hyphens ? 'auto' : 'manual', WebkitHyphens: node.hyphens ? 'auto' : 'manual', fontFeatureSettings: otFeatures(node), '--psp': (node.paragraphSpacing != null ? node.paragraphSpacing + 'px' : '0.15em'), ...colorCss, ...(!outlineMode && node.type === 'text' && node.strokes && node.strokes[0] && node.strokes[0].weight ? { WebkitTextStroke: node.strokes[0].weight + 'px ' + node.strokes[0].color } : {}) }}>
          <div class="ve-label-in" dangerouslySetInnerHTML=${{ __html: mdHtml }}></div>
        </div>
      </foreignObject>`;
    }
  }
  const lines = String(text).split('\n');
  const fs = node.fontSize || 18, lh = fs * (node.lineHeight || 1.3), pad = 8;
  const align = node.align || 'center';
  const anchor = align === 'center' ? 'middle' : align === 'right' ? 'end' : 'start';
  const ax = align === 'center' ? node.w / 2 : align === 'right' ? node.w - pad : pad;
  const totalH = lines.length * lh;
  const valign = node.valign || 'middle';
  const y0 = valign === 'top' ? pad + fs * 0.85
    : valign === 'bottom' ? Math.max(pad, node.h - pad - totalH) + fs * 0.85
    : Math.max(pad, (node.h - totalH) / 2) + fs * 0.85;
  const p = { fill: node.textColor || '#1f2430', 'font-family': node.fontFamily || LABEL_FONT, 'font-size': fs, 'font-weight': node.fontWeight || 400, 'text-anchor': anchor, 'pointer-events': 'none', ...(outlineMode ? outlineTextSvg() : {}) };
  return html`<text x=${ax} y=${y0} ...${p}>${lines.map((ln, i) => html`<tspan key=${i} x=${ax} dy=${i === 0 ? 0 : lh}>${ln === '' ? ' ' : ln}</tspan>`)}</text>`;
}

function textEl(node, html, paint, flowText) {
  // transparent hit target — labels are pointer-events:none, so without this
  // a text node could never be clicked, selected or MOVED
  const hit = html`<rect x="0" y="0" width=${node.w} height=${node.h} fill="transparent" stroke="none" />`;
  // TEXT nodes render markdown too (board parity) when the renderer is wired.
  // EXCEPTION: a GRADIENT fill (paint = "url(#…)") must render through the real
  // SVG <text fill="url()"> path below so it clips to the glyphs. The markdown
  // path paints gradients via CSS background-clip:text, which does NOT clip
  // inside an SVG <foreignObject> — it fills the box as a rectangle and blanks
  // on raster export. So skip the markdown path for a gradient fill when there
  // are no rich runs to preserve.
  const isGrad = typeof paint === 'string' && paint.indexOf('url(') === 0;
  const hasRich = node.rich && node.rich.length;
  // Foreign-object (markdown / rich / auto-wrap) path — but NOT for a gradient
  // fill. `background-clip:text` is unreliable inside an SVG <foreignObject>:
  // Safari paints the whole box instead of clipping to the glyphs (the gradient
  // shows as a rectangle behind the text). So ALL gradient text renders through
  // the SVG `<text fill="url()">` path below, which clips to the glyphs in every
  // browser. Rich runs are preserved there as per-run <tspan>s; the one feature
  // lost is auto-wrap (gradient text stays on the lines the author breaks).
  if ((labelMd || hasRich) && !isGrad) {
    const color = paint === 'none' ? '#1f2430' : paint;
    return html`<g>${hit}${shapeLabel({ ...node, text: node.text, valign: node.valign || 'top', align: node.align || 'left' }, html, color, flowText)}</g>`;
  }
  const fs = node.fontSize || 18, lh = fs * (node.lineHeight || 1.3);
  const anchor = node.align === 'center' ? 'middle' : node.align === 'right' ? 'end' : 'start';
  const ax = node.align === 'center' ? node.w / 2 : node.align === 'right' ? node.w : 0;
  const st0 = (node.strokes || [])[0];
  // Split rich runs (or plain text) into visual lines on '\n'. Every segment
  // shares the single text fill (the gradient), so the gradient runs continuous
  // across the whole string; per-run weight / italic / family / size stay.
  const srcRuns = hasRich ? node.rich : [{ t: node.text == null ? '' : String(node.text) }];
  const svgLines = [[]];
  for (const r of srcRuns) {
    const segs = String(r.t == null ? '' : r.t).split('\n');
    for (let li = 0; li < segs.length; li++) {
      if (li > 0) svgLines.push([]);
      if (segs[li]) svgLines[svgLines.length - 1].push({ t: segs[li], b: r.b, it: r.i, ff: r.ff, rfs: r.fs });
    }
  }
  const runAttrs = (rn) => {
    const a = {};
    if (rn.w) a['font-weight'] = parseInt(rn.w, 10) || 400;
    else if (rn.b) a['font-weight'] = 700;
    if (rn.it) a['font-style'] = 'italic';
    if (rn.ff) a['font-family'] = famCss(rn.ff);
    if (rn.rfs) a['font-size'] = rn.rfs;
    return a;
  };
  const p = { fill: paint === 'none' ? '#1f2430' : paint, 'font-family': famCss(node.fontFamily), 'font-size': fs, 'font-weight': node.fontWeight || 400, 'text-anchor': anchor, 'letter-spacing': node.letterSpacing || 0, ...(node.textDecoration && node.textDecoration !== 'none' ? { 'text-decoration': node.textDecoration } : {}), ...(st0 && st0.weight ? { stroke: rcol(st0.color, node), 'stroke-width': st0.weight, 'paint-order': 'stroke' } : {}), ...(outlineMode ? outlineTextSvg() : {}) };
  return html`<g><rect x="0" y="0" width=${node.w} height=${node.h} fill="transparent" stroke="none" />
    <text x=${ax} y=${fs * 0.85} ...${p}>${svgLines.map((segs, i) => html`<tspan key=${i} x=${ax} dy=${i === 0 ? 0 : lh}>${segs.length ? segs.map((rn, ri) => html`<tspan key=${ri} ...${runAttrs(rn)}>${rn.t}</tspan>`) : ' '}</tspan>`)}</text></g>`;
}

/** Frame background (drawn before children so children paint on top). */
/**
 * Normalize a node's glass material. `node.glass` is the full object; a bare
 * `node.backdropBlur` (legacy) maps to { frost }. Returns null when no glass.
 *   { frost, refraction, aberration, rim, saturation, brightness, style }
 *   frost      px  backdrop Gaussian blur (0..)
 *   refraction px  displacement scale — bends the backdrop (liquid glass)
 *   aberration px  extra per-channel scale split → RGB fringing at the warp
 *   rim        0..1 Fresnel-style edge light + sheen intensity
 *   saturation/brightness  backdrop color lift (glass is never neutral)
 *   style      'frosted' (fine organic noise) | 'liquid' (smooth large warp)
 */
export function glassOf(node) {
  if (outlineMode) return null; // wireframe: no materials
  const g = node.glass && typeof node.glass === 'object' ? node.glass : null;
  const bb = (node.backdropBlur != null && +node.backdropBlur > 0) ? +node.backdropBlur : 0;
  if (!g && !bb) return null;
  const num = (v, d) => (v != null && isFinite(+v) ? +v : d);
  return {
    frost: Math.max(0, num(g && g.frost, bb || 8)),
    refraction: Math.max(0, num(g && g.refraction, 0)),
    aberration: Math.max(0, num(g && g.aberration, 0)),
    rim: Math.max(0, Math.min(1, num(g && g.rim, 0))),
    saturation: Math.max(0, num(g && g.saturation, 1.15)),
    brightness: Math.max(0, num(g && g.brightness, 1.02)),
    style: (g && g.style) === 'liquid' ? 'liquid' : 'frosted',
  };
}

/** Channel-isolation matrices for the chromatic-aberration split. */
const CH_MTX = {
  r: '1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0',
  g: '0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0',
  b: '0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0',
};

/**
 * Markup string for one glass node's displacement filter. The def MUST live in
 * a hidden document-level <svg> (the app's syncGlassDefs mount) — Chromium
 * cannot resolve a backdrop-filter url() into the composited canvas SVG.
 * Refraction warps the backdrop (feTurbulence → feDisplacementMap); aberration
 * runs the warp per-channel at staggered scales and recombines additively
 * (lens fringing); frost is the closing Gaussian blur.
 */
export function glassFilterMarkup(nodeId, gl) {
  const sc = gl.refraction, ab = Math.min(gl.aberration, sc);
  if (!(sc > 0)) return '';
  const bf = gl.style === 'liquid' ? 0.004 : 0.012;
  const oct = gl.style === 'liquid' ? 1 : 2;
  const dm = (scale, res) => `<feDisplacementMap in="SourceGraphic" in2="n" scale="${scale}" xChannelSelector="R" yChannelSelector="G" result="${res}"/>`;
  let p = `<feTurbulence type="fractalNoise" baseFrequency="${bf}" numOctaves="${oct}" seed="7" result="n"/>`;
  if (ab > 0) {
    p += dm(sc + ab, 'dr') + `<feColorMatrix in="dr" type="matrix" values="${CH_MTX.r}" result="cr"/>`
      + dm(sc, 'dg') + `<feColorMatrix in="dg" type="matrix" values="${CH_MTX.g}" result="cg"/>`
      + dm(Math.max(0, sc - ab), 'db') + `<feColorMatrix in="db" type="matrix" values="${CH_MTX.b}" result="cb"/>`
      + '<feComposite in="cr" in2="cg" operator="arithmetic" k1="0" k2="1" k3="1" k4="0" result="crg"/>'
      + '<feComposite in="crg" in2="cb" operator="arithmetic" k1="0" k2="1" k3="1" k4="0" result="crgb"/>'
      + `<feGaussianBlur in="crgb" stdDeviation="${gl.frost}"/>`;
  } else {
    p += dm(sc, 'd') + `<feGaussianBlur in="d" stdDeviation="${gl.frost}"/>`;
  }
  return `<filter id="veglass-${safeId(nodeId)}" x="-25%" y="-25%" width="150%" height="150%" color-interpolation-filters="sRGB">${p}</filter>`;
}

function frameBg(node, html) {
  if (outlineMode) { const rg = rectGeomOf(node); return html`<${rg.tag} ...${rg.geom} fill="none" ...${outlineStroke()} />`; }
  const { paint, opacity: fo, defs } = resolveFill(node, html);
  // GLASS: real material, not just blur. The backdrop (scene painted behind the
  // frame) is warped by an feDisplacementMap driven by feTurbulence (refraction),
  // split per-channel for chromatic aberration, frosted with a Gaussian blur and
  // lifted with saturate/brightness — all as a backdrop-filter on an HTML layer
  // in a <foreignObject> (SVG rects can't backdrop-filter; SVG-filter-as-
  // backdrop-filter is Chromium — which the app targets — with a graceful
  // frost-only CSS fallback elsewhere). Rim + sheen fake the Fresnel edge.
  const gl = glassOf(node);
  if (gl) {
    // The fill's opacity goes into the BACKGROUND COLOR alpha only — putting it
    // on the div's `opacity` would dim the rim/sheen/border along with it (an 8%
    // fill rendered the whole glass essentially invisible).
    const fillCol = (typeof paint === 'string' && paint !== 'none' && paint.indexOf('url(') !== 0) ? paint : '#ffffff';
    const fa = Math.round(Math.max(0, Math.min(1, fo == null ? 1 : fo)) * 100);
    const solid = paint === 'none' ? 'transparent' : `color-mix(in srgb, ${fillCol} ${fa}%, transparent)`;
    const s0 = (node.strokes || [])[0];
    const fid = `veglass-${safeId(node.id)}`;
    const sc = gl.refraction;
    // The <filter> def is NOT emitted here: Chromium cannot resolve a
    // backdrop-filter url() whose filter lives INSIDE the composited canvas
    // SVG (verified empirically — the same filter in a hidden document-level
    // SVG works, including for a div inside a foreignObject). The app keeps
    // those defs in a body-level svg (glassFilterMarkup + app syncGlassDefs).
    const filt = null;
    const bfChain = [
      sc > 0 ? `url(#${fid})` : (gl.frost > 0 ? `blur(${gl.frost}px)` : null),
      gl.saturation !== 1 ? `saturate(${gl.saturation})` : null,
      gl.brightness !== 1 ? `brightness(${gl.brightness})` : null,
    ].filter(Boolean).join(' ');
    const rim = gl.rim;
    const rimShadow = rim > 0
      ? `inset 0 1px 1px rgba(255,255,255,${(0.5 * rim).toFixed(3)}), inset 0 -1px 1px rgba(255,255,255,${(0.14 * rim).toFixed(3)}), inset 0 0 12px rgba(255,255,255,${(0.10 * rim).toFixed(3)})`
      : undefined;
    const border = (s0 && s0.weight && s0.visible !== false)
      ? s0.weight + 'px solid ' + (s0.color || '#1f2430')
      : (rim > 0 ? `1px solid rgba(255,255,255,${(0.28 * rim).toFixed(3)})` : undefined);
    return html`<g>${defs}${filt}<foreignObject x="0" y="0" width=${node.w} height=${node.h} style=${{ pointerEvents: 'none' }}>
      <div xmlns="http://www.w3.org/1999/xhtml" style=${{ position: 'relative', width: '100%', height: '100%', boxSizing: 'border-box', borderRadius: (node.cornerRadius || 0) + 'px', background: solid, backdropFilter: bfChain || undefined, WebkitBackdropFilter: bfChain || undefined, ...(rimShadow ? { boxShadow: rimShadow } : {}), ...(border ? { border } : {}) }}>
        ${rim > 0 ? html`<div style=${{ position: 'absolute', inset: '0', borderRadius: 'inherit', pointerEvents: 'none', background: `linear-gradient(115deg, rgba(255,255,255,${(0.12 * rim).toFixed(3)}) 0%, rgba(255,255,255,0) 40%, rgba(255,255,255,0) 78%, rgba(255,255,255,${(0.06 * rim).toFixed(3)}) 100%)` }}></div>` : null}
      </div>
    </foreignObject></g>`;
  }
  const rg = rectGeomOf(node);
  const pg = paintedGeom(html, node, rg.tag, rg.geom, { closed: true });
  return html`<g>${pg.defs}${pg.el}</g>`;
}

/** CSS clip-path matching a leaf's silhouette (local px), null = full box. */
function leafClipCss(node) {
  if (node.type === 'ellipse') return 'ellipse(50% 50% at 50% 50%)';
  if (node.type === 'rect' || node.type === 'frame') {
    const rr = Array.isArray(node.cornerRadii) && node.cornerRadii.some((v) => v > 0) ? node.cornerRadii : null;
    if (rr) return `inset(0 round ${rr.map((v) => (v || 0) + 'px').join(' ')})`;
    const r = node.cornerRadius || 0;
    return r > 0 ? `inset(0 round ${r}px)` : null;
  }
  if (node.type === 'polygon' || node.type === 'star') {
    const pts = polyVerts(node).map((p) => `${(p.x / Math.max(1, node.w) * 100).toFixed(2)}% ${(p.y / Math.max(1, node.h) * 100).toFixed(2)}%`).join(', ');
    return `polygon(${pts})`;
  }
  if (SHAPE_FN[node.type]) return `path('${SHAPE_FN[node.type](node.w, node.h)}')`;
  if (node.type === 'path') { const d = node.d || pathD(node.anchors, true); return d ? `path('${d}')` : null; }
  return null;
}

// ---- COMPONENTS (F2): an instance node renders its MAIN's subtree DERIVED
// at render time — main edits propagate everywhere for free and the doc never
// duplicates children. Overrides are keyed by the STABLE RELATIVE ID PATH
// from the main root (c1id/c2id/...) so concurrent overrides on different
// descendants merge, and so component props can later reach inside slots.
// Derived children render LOCKED: pointer-events none + invisible to marquee,
// so clicking anywhere inside selects the INSTANCE (v1 interaction model).
let componentResolver = null; // (mainId) => tree node (with .children) | null
export function setComponentResolver(fn) { componentResolver = fn; }
// ⌘-held deep-hit: instance internals become hit-testable (synthetic ids) so
// a click can target ONE derived descendant for override editing.
let instanceDeepHit = false;
export function setInstanceDeepHit(v) { instanceDeepHit = !!v; }
// Interactive components: a transient per-instance variant override (player
// state, never the doc). The host resolves an instance node to an ALTERNATE
// main id while a trigger holds a different variant.
let instanceVariantResolver = null;
export function setInstanceVariantResolver(fn) { instanceVariantResolver = fn; }
const _instStack = [];
/**
 * Expand an instance against its main into a plain, inert node tree with the
 * instance's overrides applied. Exported because CANVAS renderers (video's
 * frame plan / compositor) must expand instances the same way the SVG renderer
 * does — otherwise an instance is invisible on canvas and in exports.
 */
/**
 * ON-CANVAS CONTROLS. A component main can declare
 *
 *   component.controls = [
 *     { prop: 'variant', type: 'segment', at: 'top' },
 *     { prop: 'label',   type: 'text',    at: 'bottom' },
 *     { prop: 'on',      type: 'toggle',  at: 'top-right' },
 *     { prop: 'value',   type: 'handle',  at: { x: 1, y: 0.5 }, min: 0, max: 100 },
 *   ]
 *
 * and the selected instance grows those controls on its own bounding box.
 * They introduce NO new state: `prop` names a component prop that already
 * exists, is already typed, already validated, and already feeds the rules —
 * a control is a third editor for the same value, next to the panel and the
 * rule. `type` defaults from the prop's type, so most rows are one field.
 *
 * `at` is a named edge anchor for chips, or a fractional bbox point for a
 * handle. Corners stay reserved for the resize handles.
 */
// `select` is the dropdown a segment becomes when there are too many options
// to sit side by side: five devices in a row is a control nobody can read.
// `point` is a bare knob that drags in TWO directions, driving a pair of props
// — the affordance for something that has a place rather than a level (a
// balloon's tail tip). It carries no track and no value bubble: a slider rail
// laid over artwork reads as part of the artwork.
const CONTROL_TYPES = new Set(['segment', 'select', 'toggle', 'text', 'color', 'handle', 'number', 'point']);
const CONTROL_ANCHORS = new Set(['top', 'bottom', 'left', 'right', 'top-right', 'top-left', 'bottom-right', 'bottom-left']);
const typeForProp = (def) => (!def ? null
  : def.type === 'boolean' ? 'toggle'
  : def.type === 'color' ? 'color'
  : def.type === 'number' ? 'handle'
  : (Array.isArray(def.options) && def.options.length) ? (def.options.length > 4 ? 'select' : 'segment') : 'text');

/**
 * Sanitize declared controls before they are stored on a main.
 *
 * This lives next to `componentControls` on purpose: the two have to agree
 * about which fields a control HAS. When they drifted apart — the writer
 * silently dropping `propY` while the reader required it — every balloon
 * shipped with a tail handle that could not be drawn, and nothing failed
 * loudly enough to notice. Returns `{ controls }` or `{ error }`.
 */
export function sanitizeControls(controls, defs) {
  if (controls == null || (Array.isArray(controls) && !controls.length)) return { controls: [] };
  if (!Array.isArray(controls)) return { error: 'controls must be an array of { prop, type?, at?, label?, options?, min?, max?, axis?, propY? }' };
  if (controls.length > 8) return { error: 'at most 8 controls — more than that is clutter, not power' };
  const out = [];
  for (const c of controls) {
    if (!c || !c.prop) return { error: 'each control needs a prop' };
    if (!defs[c.prop]) return { error: 'unknown prop ' + c.prop + ' — defineComponentProp first' };
    const o = { prop: String(c.prop) };
    if (c.type) o.type = String(c.type);
    if (c.label) o.label = String(c.label).slice(0, 24);
    if (c.at && typeof c.at === 'object') o.at = { x: +c.at.x, y: +c.at.y }; else if (c.at) o.at = String(c.at);
    // a SEGMENT is a row of buttons and stops being readable past a handful; a
    // SELECT is a dropdown and has room. The flat cap silently dropped the
    // seventh phone, so the Galaxy could not be picked at all.
    if (Array.isArray(c.options)) o.options = c.options.slice(0, c.type === 'select' ? 16 : 6).map((x) => String(x).slice(0, 20));
    if (c.min != null) o.min = +c.min;
    if (c.max != null) o.max = +c.max;
    if (c.axis) o.axis = c.axis === 'y' ? 'y' : 'x';
    // a POINT drags in two directions, so it names a second prop and that
    // prop's own range
    if (c.propY) {
      if (!defs[c.propY]) return { error: 'unknown prop ' + c.propY + ' — defineComponentProp first' };
      o.propY = String(c.propY);
      if (c.minY != null) o.minY = +c.minY;
      if (c.maxY != null) o.maxY = +c.maxY;
    }
    // SHOW WHEN: an expression over the instance's props. A knob for a part
    // the component is currently hiding is a handle that moves nothing, so it
    // has to disappear with the part it drives.
    if (c.showWhen) o.showWhen = String(c.showWhen).slice(0, 120);
    // BOX: the sub-rectangle a POINT lives in, in bbox fractions. A marker on
    // a chart moves inside the PLOT, not the whole slide, and the knob has to
    // land on the part the rule moves — without this the handle floated in the
    // margin while the dot it steers sat somewhere else entirely.
    if (c.box && typeof c.box === 'object') {
      const b9 = ['x', 'y', 'w', 'h'].map((k9) => +c.box[k9]);
      if (b9.every((v9) => isFinite(v9)) && b9[2] > 0 && b9[3] > 0) o.box = { x: b9[0], y: b9[1], w: b9[2], h: b9[3] };
    }
    // TRACK: two points in bbox fractions, so a handle can run anywhere
    // across (or outside) the box rather than only along an edge
    if (c.track && typeof c.track === 'object') {
      const t9 = ['x1', 'y1', 'x2', 'y2'].map((k9) => +c.track[k9]);
      if (t9.every((v9) => isFinite(v9))) o.track = { x1: t9[0], y1: t9[1], x2: t9[2], y2: t9[3] };
    }
    out.push(o);
  }
  return { controls: out };
}

/** The declared controls of `main`, resolved against its props and the
 *  instance's current values. Returns [] when there is nothing to draw. */
export function componentControls(main, inst) {
  const decl = (main && main.component && main.component.controls) || [];
  if (!Array.isArray(decl) || !decl.length) return [];
  const defs = (main.component && main.component.props) || {};
  const vals = (inst && inst.props) || {};
  const out = [];
  // the scope a `showWhen` reads: every prop by name, instance value or default
  const scope = {};
  for (const pn in defs) {
    const raw = vals[pn] !== undefined ? vals[pn] : (defs[pn] && defs[pn].default);
    if (raw !== undefined) scope[pn] = raw;
  }
  for (const c of decl.slice(0, 8)) {
    if (!c || !c.prop) continue;
    const def = defs[c.prop];
    if (!def) continue;                       // a control for a prop that no longer exists
    if (c.showWhen) {
      const on = evalExpr(String(c.showWhen), scope);
      // an expression that will not parse must not silently swallow the knob
      if (on !== undefined && !(on === true || (on !== false && on != null && on !== 0 && on !== ''))) continue;
    }
    const type = CONTROL_TYPES.has(c.type) ? c.type : typeForProp(def);
    if (!type) continue;
    // a point drives a SECOND prop for its other axis; without one it is just
    // a handle that happens to look round
    const propY = type === 'point' && c.propY && defs[c.propY] ? c.propY : null;
    if (type === 'point' && !propY) continue;
    out.push({
      prop: c.prop, type, def,
      ...(propY ? {
        propY,
        valueY: vals[propY] !== undefined ? vals[propY] : defs[propY].default,
        minY: isFinite(+c.minY) ? +c.minY : 0,
        maxY: isFinite(+c.maxY) ? +c.maxY : 1,
      } : {}),
      label: c.label || c.prop,
      options: Array.isArray(c.options) && c.options.length ? c.options : (Array.isArray(def.options) ? def.options : null),
      at: (c.at && typeof c.at === 'object' && isFinite(+c.at.x) && isFinite(+c.at.y))
        ? { x: Math.max(0, Math.min(1, +c.at.x)), y: Math.max(0, Math.min(1, +c.at.y)) }
        : (CONTROL_ANCHORS.has(c.at) ? c.at : 'bottom'),
      min: isFinite(+c.min) ? +c.min : 0,
      // a point works in BOX FRACTIONS, so its natural full range is 0..1
      max: isFinite(+c.max) ? +c.max : (type === 'point' ? 1 : 100),
      axis: c.axis === 'y' ? 'y' : 'x',
      // a two-point track in bbox fractions frees a handle from the edge
      track: (c.track && ['x1', 'y1', 'x2', 'y2'].every((k) => isFinite(+c.track[k])))
        ? { x1: +c.track.x1, y1: +c.track.y1, x2: +c.track.x2, y2: +c.track.y2 } : null,
      // the sub-rectangle a point moves within: the knob is drawn in it and
      // the pointer is read back through it, so the two cannot drift apart
      ...(c.box && isFinite(+c.box.x) && isFinite(+c.box.y) && +c.box.w > 0 && +c.box.h > 0
        ? { box: { x: +c.box.x, y: +c.box.y, w: +c.box.w, h: +c.box.h } } : {}),
      value: vals[c.prop] !== undefined ? vals[c.prop] : def.default,
    });
  }
  return out;
}

/** Fields a component RULE is allowed to set. Anything that changes what the
 *  instance looks like, nothing that changes what it IS (no parent, no id, no
 *  instanceOf, no component) — a rule from a library must not restructure the
 *  document. */
export const RULE_FIELDS = new Set(['visible', 'text', 'fill', 'stroke', 'opacity', 'x', 'y', 'w', 'h',
  'rotation', 'fontSize', 'fontWeight', 'cornerRadius', 'strokeWidth', 'letterSpacing', 'lineHeight', 'blend',
  // a balloon's tail: the tip, in fractions of the node's box, and whether it
  // is drawn at all. The outline is recomputed from them, so a rule reshapes
  // one closed path rather than moving a second shape over a seam.
  'tailX', 'tailY', 'tailOn']);

/** A dot-path of NAMES under the main ("badge.plate") → the id-path
 *  deriveInstanceTree keys its overrides by. Names are matched case-
 *  insensitively and the first match at each level wins, which is what
 *  someone writing `plate.fill` means. A name that is not a direct child
 *  falls back to a breadth-first search of the whole subtree, so a rule can
 *  say `value.opacity` without spelling out every wrapper between. */
function pathOfNames(main, names) {
  let node = main, path = '';
  let list = names;
  // A path may START with the component's own name ("plate.fill"), which is
  // how anyone naturally refers to the root — accept it and carry on from the
  // root rather than hunting for a child that does not exist.
  const rootName = String(main.name || (main.component && main.component.name) || '').trim().toLowerCase();
  if (list.length && rootName && String(list[0]).trim().toLowerCase() === rootName) list = list.slice(1);
  const nameOf = (n) => String((n && n.name) || '').trim().toLowerCase();
  for (const want of list) {
    const w = String(want).trim().toLowerCase();
    let kid = (node.children || []).find((c) => nameOf(c) === w);
    let sub = kid ? (path ? path + '/' + kid.id : kid.id) : null;
    if (!kid) {
      // breadth-first so the SHALLOWEST match wins, matching "first match at
      // each level" rather than diving into whichever branch comes first
      const q = (node.children || []).map((c) => ({ n: c, p: path ? path + '/' + c.id : c.id }));
      let guard = 0;
      while (q.length && guard++ < 400) {
        const cur = q.shift();
        if (nameOf(cur.n) === w) { kid = cur.n; sub = cur.p; break; }
        for (const c of cur.n.children || []) q.push({ n: c, p: cur.p + '/' + c.id });
      }
    }
    if (!kid) return null;
    path = sub;
    node = kid;
  }
  return path;
}

/**
 * SMART COMPONENTS. A main can carry
 *
 *   component.rules = [{ when: '$state == "error"',
 *                        set: { 'badge.visible': true, 'badge.plate.fill': '#e11d48' } }]
 *
 * `when` is an expression over the instance's props (plus anything the host
 * adds to the scope); each `set` key is a dot-path of node NAMES ending in a
 * field. A value may itself be an expression when written as `=...`, so a
 * label can read `'=$count > 99 ? "99+" : $count'`.
 *
 * Rules run in order, later ones winning, and the result is layered UNDER the
 * instance's explicit overrides — a person dragging a part always beats a
 * rule. A rule that fails to parse is skipped: a broken library component
 * should render, not explode.
 */
export function applyComponentRules(main, scope) {
  const rules = (main.component && main.component.rules) || [];
  const out = {};
  if (!Array.isArray(rules) || !rules.length) return out;
  for (const r of rules.slice(0, 64)) {
    if (!r || typeof r !== 'object' || !r.set || typeof r.set !== 'object') continue;
    if (r.when != null && r.when !== '') {
      const ok = evalExpr(String(r.when), scope);
      if (ok === undefined || !(ok === true || (ok !== false && ok != null && ok !== 0 && ok !== ''))) continue;
    }
    for (const key in r.set) {
      const parts = String(key).split('.').map((x) => x.trim()).filter(Boolean);
      if (parts.length < 1) continue;
      const field = parts.pop();
      if (!RULE_FIELDS.has(field)) continue;
      let path = parts.length ? pathOfNames(main, parts) : 'root';
      if (path == null) continue;
      // the root's own id-path is the empty string; clone() keys it 'root'
      if (path === '') path = 'root';
      let v = r.set[key];
      if (typeof v === 'string' && v[0] === '=') { v = evalExpr(v.slice(1), scope); if (v === undefined) continue; }
      const slot = out[path] = out[path] || {};
      // `visible` is stored as null-or-false everywhere else in the renderer
      if (field === 'visible') slot.visible = v ? null : false;
      else if (field === 'fill') slot.fills = (v === 'none' || v == null) ? [] : [{ type: 'solid', color: String(v) }];
      // stroke colour and weight both ride on strokes[0], which the clone
      // only has in hand at apply time — stash them and merge there
      else if (field === 'stroke') slot.__strokeColor = (v === 'none' || v == null) ? null : String(v);
      else if (field === 'strokeWidth') slot.__strokeWidth = +v;
      else if (field === 'text') slot.text = String(v);
      else slot[field] = v;
    }
  }
  return out;
}

export function deriveInstanceTree(main, inst, hasSlotContent) {
  const ovAll = inst.overrides && typeof inst.overrides === 'object' ? inst.overrides : {};
  // COMPONENT PROPS → synthesized per-path overrides. A prop declared on the
  // main targets a descendant PATH (boolean → visible, text → text); the
  // instance's value (or the default) lands there. Explicit per-path
  // overrides always win over prop-driven values.
  const propDefs = (main.component && main.component.props) || {};
  const propVals = inst.props && typeof inst.props === 'object' ? inst.props : {};
  const propOv = {};
  // LOCAL VARIABLES (number/text/boolean): a var-style prop's per-instance
  // value substitutes into every derived field bound to $name. (Colors need
  // no work here — they resolve at paint time through the scoped var resolver
  // via _instCtx. The main's own parts carry the DEFAULT via write-through.)
  const localVals = {};
  for (const pn in propDefs) {
    const def = propDefs[pn];
    if (def && !def.target && (def.type === 'number' || def.type === 'text' || def.type === 'boolean')) {
      const raw = propVals[pn] !== undefined ? propVals[pn] : def.default;
      if (def.type === 'number') { const v = +raw; if (isFinite(v)) localVals[pn] = v; }
      else if (def.type === 'boolean') localVals[pn] = !!raw;
      else if (raw != null) localVals[pn] = String(raw);
    }
    if (!def || !def.target) continue;
    const v = propVals[pn] !== undefined ? propVals[pn] : def.default;
    if (v === undefined) continue;
    const slot = propOv[def.target] = propOv[def.target] || {};
    if (def.type === 'boolean') slot.visible = !!v;
    else if (def.type === 'text') slot.text = String(v);
    else if (def.type === 'swap') slot.instanceOf = String(v); // target is a nested instance
  }
  // SMART-COMPONENT RULES see the same scope the local variables do: every
  // prop by name, whether or not it targets a part.
  const ruleScope = { ...localVals };
  for (const pn in propDefs) {
    if (ruleScope[pn] !== undefined) continue;
    const raw = propVals[pn] !== undefined ? propVals[pn] : (propDefs[pn] && propDefs[pn].default);
    if (raw !== undefined) ruleScope[pn] = raw;
  }
  const ruleOv = applyComponentRules(main, ruleScope);
  const clone = (n, path) => {
    const key = path || 'root';
    // order matters: rules sit UNDER prop targets, which sit under the
    // instance's own overrides — a person always beats a rule
    const ov = { ...(ruleOv[key] || {}), ...(propOv[key] || {}), ...(ovAll[key] && typeof ovAll[key] === 'object' ? ovAll[key] : {}) };
    if (ov.__strokeWidth != null || ov.__strokeColor !== undefined) {
      const sw9 = ov.__strokeWidth; delete ov.__strokeWidth;
      const sc9 = ov.__strokeColor; delete ov.__strokeColor;
      // a rule may paint a stroke onto a node that has none yet (a focus ring)
      const base9 = (n.strokes && n.strokes.length ? n.strokes : (sc9 ? [{ color: sc9, weight: 1 }] : null));
      if (base9) {
        ov.strokes = base9.map((x, i) => (i === 0
          ? { ...x, ...(isFinite(sw9) ? { weight: sw9 } : {}), ...(sc9 !== undefined && sc9 !== null ? { color: sc9 } : {}) }
          : x));
        if (sc9 === null) ov.strokes = [];
      }
    }
    let out = { ...n, ...ov, id: inst.id + ':' + key };
    // A tail moved by a rule reshapes the contour, so the derived copy carries
    // the new anchors — selection, export and detach all read them.
    if (out.balloon) out = balloonSync(out);
    if (out.varBinds && typeof out.varBinds === 'object') {
      for (const fld in out.varBinds) {
        const v = localVals[out.varBinds[fld]];
        if (v === undefined) continue;
        // explicit per-path overrides win over variable-driven values
        if (Object.prototype.hasOwnProperty.call(ov, fld === 'strokeWidth' ? 'strokes' : fld)) continue;
        // mirror applyVarBindings' field semantics; gap (needs a layout
        // re-solve the derived tree never gets) and fontFamily stay put
        if (fld === 'strokeWidth') { const s0 = out.strokes && out.strokes[0]; if (s0 && typeof v === 'number') { out.strokes = out.strokes.map((s, i) => i === 0 ? { ...s, weight: v } : s); } }
        else if (fld === 'text') out.text = String(v);
        else if (fld === 'visible') out.visible = v ? null : false;
        else if (fld !== 'gap' && fld !== 'fontFamily' && typeof v === 'number') out[fld] = v;
      }
    }
    // instance-context stamp: lets the host resolve per-frame modes (and any
    // ancestry question) against the INSTANCE's position in the doc, not the
    // main's — derived nodes never exist in the doc.
    out._instCtx = inst.id;
    // SLOT: the marked node's DEFAULT children are placeholders — they hide
    // once the instance carries its own content (real doc children).
    out.children = (n.slot && hasSlotContent) ? [] : (n.children || []).map((c) => clone(c, path ? path + '/' + c.id : c.id));
    if (!path) { out.x = 0; out.y = 0; out.component = undefined; }
    out.locked = !instanceDeepHit; // ⌘ held: internals hit-testable for override picks
    return out;
  };
  return clone(main, '');
}

/**
 * The slot's rectangle in the INSTANCE's own coordinates — where dropped
 * content is allowed to show. Walks the derived tree accumulating offsets,
 * because the slot is usually nested (a Screen inside a Body inside a Phone).
 * Returns null when there is no slot, or when it has no size to clip to.
 */
export function slotBoxOf(derived) {
  let found = null;
  (function walk(n, ox, oy) {
    if (found || !n) return;
    const x = ox + (n.x || 0), y = oy + (n.y || 0);
    if (n.slot && n.w > 0 && n.h > 0) {
      const r = Array.isArray(n.cornerRadius) ? Math.max(0, +n.cornerRadius[0] || 0) : Math.max(0, +n.cornerRadius || 0);
      found = { x, y, w: n.w, h: n.h, r: Math.min(r, n.w / 2, n.h / 2) };
      return;
    }
    for (const c of n.children || []) walk(c, x, y);
  })(derived, 0, 0);
  return found;
}

let clipSeq = 0;

/**
 * Render a scene-tree node (with `.children`) to an SVG `<g>`. Recursive.
 * `editingId` hides the text body of the node being edited inline.
 */
export function renderNode(node, html, editingId, flows) {
  if (node.visible === false) return null;
  if (node.type === 'edge') return null; // connectors render in the app's edges layer
  if (node.type === 'instance') {
    const altMainId = instanceVariantResolver ? instanceVariantResolver(node) : null;
    const main = componentResolver && (altMainId || node.instanceOf) ? componentResolver(altMainId || node.instanceOf) : null;
    const cyc = _instStack.includes(node.instanceOf) || _instStack.length > 6;
    if (!main || cyc) {
      // missing main (deleted / not yet synced) or a cycle: dashed ghost
      return html`<g key=${node.id} data-id=${node.id} transform=${nodeTransform(node)} opacity="0.7">
        <rect x="0" y="0" width=${node.w || 80} height=${node.h || 60} fill="rgba(151,71,255,0.05)" stroke="#9747ff" stroke-width="1.25" stroke-dasharray="4 3" rx="4" />
      </g>`;
    }
    _instStack.push(node.instanceOf);
    const slotKids = (node.children || []); // REAL doc children = slot content
    const derived = deriveInstanceTree(main, node, slotKids.length > 0);
    const body = renderNode(derived, html, editingId, flows);
    _instStack.pop();
    // SLOT CONTENT IS CLIPPED TO THE SLOT, the way a frame clips its children:
    // a screen design dropped into a phone must stop at the display, not run
    // out across the bezel.
    const slotRect = slotKids.length ? slotBoxOf(derived) : null;
    const clipId = slotRect ? `sc-${safeId(node.id)}` : null;
    const style = { pointerEvents: node.locked ? 'none' : 'visiblePainted' };
    // transparent hit plate over the inert derived body; the instance's REAL
    // children (slot content) render ABOVE the plate — normal editable nodes
    // with every tool, which is the whole point of this slot model.
    const kidsEl = slotKids.map((c) => renderNode(c, html, editingId, flows));
    return html`<g key=${node.id} data-id=${node.id} transform=${nodeTransform(node)} opacity=${node.opacity == null ? 1 : node.opacity} style=${style}>${body}${instanceDeepHit ? null : html`<rect class="ve-instplate" x="0" y="0" width=${node.w || (main && main.w) || 80} height=${node.h || (main && main.h) || 60} fill="transparent" stroke="none" />`}${slotRect
      ? [html`<defs key="scd"><clipPath id=${clipId}><rect x=${slotRect.x} y=${slotRect.y} width=${slotRect.w} height=${slotRect.h} rx=${slotRect.r} ry=${slotRect.r} /></clipPath></defs>`,
         html`<g key="sck" clip-path=${`url(#${clipId})`}>${kidsEl}</g>`]
      : kidsEl}</g>`;
  }
  const isContainer = node.type === 'frame' || node.type === 'group';
  const kids = (node.children || []).map((c) => renderNode(c, html, editingId, flows));
  // Inner shadows + drop shadows + layer blur, composed into ONE SVG filter:
  // the CSS equivalents render nothing at all in WebKit (see effectsFilterDef).
  const ins = effectsFilterDef(node, html, { softOnly: !isContainer });
  const style = { pointerEvents: node.locked ? 'none' : 'visiblePainted' };
  if (ins) {
    style.filter = ins.url;
    // the PDF exporter sizes its raster around this; it can no longer read the
    // numbers out of a CSS filter string, so hand them over directly
    style['--fx-pad'] = ins.fxPad;
    style['--fx-blur'] = ins.blurPx;
  }
  if (isContainer) {
    // Compound group: render its path children as ONE even-odd fill (so holes
    // such as letter counters survive) while keeping each child a transparent,
    // data-id'd hit target so every subpath stays selectable + editable.
    if (node.type === 'group' && node.compound) {
      const { paint, opacity: fo, defs } = resolveFill(node, html);
      const spc = strokeProps(node);
      const hits = (node.children || []).filter((c) => c.type === 'path' && c.visible !== false && c.anchors && c.anchors.length);
      return html`<g key=${node.id} data-id=${node.id} transform=${nodeTransform(node)} opacity=${node.opacity == null ? 1 : node.opacity} style=${style}>
        ${ins ? ins.def : null}
        ${defs}
        <path d=${compoundPathD(node)} fill=${paint} fill-opacity=${fo} fill-rule="evenodd" ...${spc} />
        ${hits.map((c) => html`<path key=${c.id} data-id=${c.id} transform=${nodeTransform(c)} d=${pathD(c.anchors, c.closed)} fill="transparent" stroke="transparent" stroke-width="8" style=${{ pointerEvents: c.locked ? 'none' : 'visiblePainted' }} />`)}
      </g>`;
    }
    const clipId = node.type === 'frame' && node.clip !== false ? `clip-${safeId(node.id)}-${clipSeq}` : null;
    // GROUP-SPANNING PAINT: fills on a GROUP node paint ONE gradient/color
    // across the whole group through the children's silhouette (alpha mask) —
    // "across group" mode; per-child fills stay untouched underneath. SVG
    // makes this native: one paint def over the children's local bbox.
    let groupPaint = null;
    if (node.type === 'group' && !node.compound && !outlineMode && Array.isArray(node.fills) && node.fills.length) {
      const ch = (node.children || []).filter((c) => c.visible !== false && c.type !== 'edge');
      if (ch.length) {
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        for (const c of ch) { x0 = Math.min(x0, c.x || 0); y0 = Math.min(y0, c.y || 0); x1 = Math.max(x1, (c.x || 0) + (c.w || 0)); y1 = Math.max(y1, (c.y || 0) + (c.h || 0)); }
        if (isFinite(x0) && x1 > x0 && y1 > y0) {
          const bboxNode = { ...node, x: 0, y: 0, w: x1 - x0, h: y1 - y0 };
          const rf = resolveFill(bboxNode, html);
          const mid = `grpm-${safeId(node.id)}-${clipSeq}`;
          // The paint spans FILLS only: the mask renders children with strokes
          // stripped (fill silhouette), and child STROKES are re-drawn above
          // the overlay so per-object strokes stay fully visible.
          const stripDeep = (nd, mut) => ({ ...mut(nd), children: (nd.children || []).map((c9) => stripDeep(c9, mut)) });
          const anyStroke = (nd) => (Array.isArray(nd.strokes) && nd.strokes.length > 0) || (nd.children || []).some(anyStroke);
          const maskKids = (node.children || []).map((c) => stripDeep(c, (m9) => ({ ...m9, strokes: [] })));
          const strokeKids = anyStroke(node) ? (node.children || []).map((c) => stripDeep(c, (m9) => ({ ...m9, fills: [], fill: null }))) : null;
          groupPaint = html`<g style=${{ pointerEvents: 'none' }}>
            ${rf.defs}
            <mask id=${mid} maskUnits="userSpaceOnUse" x=${x0} y=${y0} width=${x1 - x0} height=${y1 - y0} style=${{ maskType: 'alpha' }}>
              ${maskKids.map((c) => renderNode(c, html, editingId, flows))}
            </mask>
            <g transform=${`translate(${x0} ${y0})`} mask=${`url(#${mid})`}>
              <rect x="0" y="0" width=${x1 - x0} height=${y1 - y0} fill=${rf.paint} fill-opacity=${rf.opacity} />
            </g>
            ${strokeKids ? strokeKids.map((c) => renderNode(c, html, editingId, flows)) : null}
          </g>`;
        }
      }
    }
    return html`<g key=${node.id} data-id=${node.id} transform=${nodeTransform(node)} opacity=${node.opacity == null ? 1 : node.opacity} style=${style}>
      ${ins ? ins.def : null}
      ${node.type === 'frame' ? frameBg(node, html) : null}
      ${clipId ? (() => { const rg = rectGeomOf(node); return html`<clipPath id=${clipId}><${rg.tag} ...${rg.geom} /></clipPath>`; })() : null}
      ${clipId ? html`<g clip-path=${`url(#${clipId})`}>${kids}</g>` : kids}
      ${groupPaint}
    </g>`;
  }
  const flowText = flows && Object.prototype.hasOwnProperty.call(flows, node.id) ? flows[node.id] : undefined;
  const body = node.type === 'text' && node.id === editingId ? null : leafEl(node, html, flowText);
  // board-style in-shape label (any non-text leaf with `text`), hidden mid-edit
  const label = (node.type !== 'text' && node.type !== 'image' && node.type !== 'media' && node.id !== editingId) ? shapeLabel(node, html) : null;
  // SHAPES are containers too: children (a text box in a button, icons in a
  // badge) render on top of the shape's own paint, coords local like frames.
  // No clipping — the shape silhouette stays the visual, children may sit
  // anywhere the layout puts them.
  // GLASS on a leaf (any shape): a foreignObject div clipped to the node
  // silhouette carrying backdrop-filter. Refraction rides the same doc-level
  // filter def frames use (the app's computeFxDecor emits veglass-<id> for any
  // node) — the filter already includes the frost blur, so the CSS chain adds
  // blur only in the frost-only case. Rim/sheen stay frame-only (they assume a
  // rect silhouette).
  const gl0 = glassOf(node);
  let backdrop = null;
  if (gl0) {
    const chain = [gl0.refraction > 0 ? `url(#veglass-${safeId(node.id)})` : (gl0.frost > 0 ? `blur(${gl0.frost}px)` : null),
      gl0.saturation !== 1 ? `saturate(${gl0.saturation})` : null,
      gl0.brightness !== 1 ? `brightness(${gl0.brightness})` : null].filter(Boolean).join(' ');
    const clip = leafClipCss(node);
    if (chain) backdrop = html`<foreignObject x="0" y="0" width=${node.w} height=${node.h} style=${{ pointerEvents: 'none' }}>
      <div xmlns="http://www.w3.org/1999/xhtml" style=${{ width: '100%', height: '100%', ...(clip ? { clipPath: clip, WebkitClipPath: clip } : {}), backdropFilter: chain, WebkitBackdropFilter: chain }}></div>
    </foreignObject>`;
  }
  const hardSh = node.id === editingId ? null : hardShadowEls(node, html, flowText, leafEl);
  return html`<g key=${node.id} data-id=${node.id} transform=${nodeTransform(node)} opacity=${node.opacity == null ? 1 : node.opacity} style=${style}>${ins ? ins.def : null}${backdrop}${hardSh}${body}${label}${kids}</g>`;
}
