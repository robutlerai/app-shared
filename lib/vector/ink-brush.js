/**
 * Ink & brushes — the vector stack's freehand pipeline, shared by every
 * editor built on it (vector-editor, video-editor).
 *
 * A brushed stroke is a CLOSED FILLED PATH whose outline regenerates from an
 * editable SPINE (few smooth anchors, stored on `node.ink.spine` in node-
 * local coords) through perfect-freehand. Vertex editing operates on the
 * spine; `reBrush` re-inks any path with a different brush/width; `unInk`
 * collapses back to a plain stroked centerline path.
 */

import { simplifyAnchors, normalizeAnchors, bezPoint } from './pathops.js';

// Default ink colors are the vector-editor's (light canvas); dark-canvas
// editors pass their own color at the creation site.
export const BRUSHES = {
  pen: { label: 'Ink pen', size: 5, thinning: 0.6, smoothing: 0.5, streamline: 0.5, color: '#1f2430' },
  brush: { label: 'Brush (tapered)', size: 13, thinning: 0.75, smoothing: 0.6, streamline: 0.55, color: '#1f2430', taper: 28 },
  felt: { label: 'Felt marker', size: 11, thinning: 0.1, smoothing: 0.62, streamline: 0.45, color: '#1f2430' },
  highlight: { label: 'Highlighter', size: 22, thinning: 0, smoothing: 0.65, streamline: 0.5, color: '#ffd54a', opacity: 0.4 },
  // Constant-width, no taper — used by "Outline stroke" to fill a stroked path.
  uniform: { label: 'Uniform', size: 4, thinning: 0, smoothing: 0.3, streamline: 0.3, color: '#1f2430' },
};

/** Outline polygon → closed SVG path d. */
export const outlineD = (o) => (o && o.length ? 'M ' + o.map(([x, y]) => `${Math.round(x * 100) / 100} ${Math.round(y * 100) / 100}`).join(' L ') + ' Z' : '');

let fhP = null;
const freehand = () => (fhP || (fhP = import('https://esm.sh/perfect-freehand@1.2.0')));
let getStrokeSync = null; // populated after the first await — sync callers after that
export async function ensureFreehand() {
  if (!getStrokeSync) ({ getStroke: getStrokeSync } = await freehand());
  return getStrokeSync;
}

export const brushOpts = (b, width, simulate) => ({
  size: width || b.size, thinning: b.thinning, smoothing: b.smoothing, streamline: b.streamline,
  // real stylus pressure when present; velocity-simulated only for mouse/touch
  simulatePressure: simulate !== false,
  ...(b.taper ? { start: { taper: b.taper, cap: true }, end: { taper: b.taper, cap: true } } : {}),
});

/** Pressure-aware outline polygon for a point trail (SYNC — call
 *  ensureFreehand() once beforehand; live drags can't await). */
export function strokeOutline(pts, brushKey, width) {
  if (!getStrokeSync) return null;
  const real = pts.some((p) => p.p != null && Math.abs(p.p - 0.5) > 0.04);
  return getStrokeSync(pts.map((p) => [p.x, p.y, p.p == null ? 0.5 : p.p]), brushOpts(BRUSHES[brushKey] || BRUSHES.pen, width, !real));
}

/** Sample an OPEN spine (anchors) back into dense centerline points. */
export function spineSamples(spine) {
  const pts = [];
  for (let i = 0; i < spine.length - 1; i++) {
    const a = spine[i], b = spine[i + 1];
    for (let t = 0; t < 14; t++) pts.push({ ...bezPoint(a, b, t / 14), p: 0.5 });
  }
  const last = spine[spine.length - 1];
  pts.push({ x: last.x, y: last.y, p: 0.5 });
  return pts;
}

/** Legacy ink nodes stored raw `pts` — derive an editable spine on demand. */
export const spineOf = (n) => (n.ink && (n.ink.spine || (n.ink.pts || []).map((p) => ({ x: p.x, y: p.y, inX: 0, inY: 0, outX: 0, outY: 0, type: 'corner' })))) || null;

/** Sample ANY path's centerline (for brushing a non-ink path). */
export function samplePathSpine(n) {
  const A = n.anchors || []; if (A.length < 2) return null;
  const pts = [];
  const segs = A.length - (n.closed ? 0 : 1);
  for (let i = 0; i < segs; i++) {
    const a = A[i], b = A[(i + 1) % A.length];
    for (let t = 0; t < 16; t++) pts.push({ ...bezPoint(a, b, t / 16), p: 0.5 });
  }
  if (!n.closed) pts.push({ x: A[A.length - 1].x, y: A[A.length - 1].y, p: 0.5 });
  else pts.push({ x: A[0].x, y: A[0].y, p: 0.5 });
  return pts;
}

/**
 * Freehand trail → { norm (outline anchors+bounds), spine } ready for a
 * path node. `z` is the view zoom (simplify tolerance is screen-relative).
 */
export async function inkOutlineToNode(pts, brushKey, z, width) {
  if (pts.length < 2) return null;
  await ensureFreehand();
  const outline = strokeOutline(pts, brushKey, width);
  if (!outline || outline.length < 3) return null;
  let anchors = outline.map(([x, y]) => ({ x, y, inX: 0, inY: 0, outX: 0, outY: 0, type: 'corner' }));
  try { anchors = await simplifyAnchors(anchors, true, 1.2 / Math.max(z, 0.25)); } catch (_) { /* raw outline fallback */ }
  const norm = normalizeAnchors(anchors, true);
  let spine = pts.map((p) => ({ x: p.x, y: p.y, inX: 0, inY: 0, outX: 0, outY: 0, type: 'corner' }));
  try { spine = await simplifyAnchors(spine, false, 2.5 / Math.max(z, 0.25)); } catch (_) { /* polyline fallback */ }
  spine = spine.map((a) => ({ ...a, x: Math.round((a.x - norm.dx) * 10) / 10, y: Math.round((a.y - norm.dy) * 10) / 10 }));
  return { norm, spine };
}

/** Scene-bound brush ops: re-ink / un-ink one node. */
export function createBrushOps({ scene }) {
  async function reBrush(id, brushKey, width) {
    const n = scene.readNode(id); if (!n || n.type !== 'path' || n.d) return;
    const b = BRUSHES[brushKey] || BRUSHES.pen;
    const spine = n.ink ? spineOf(n) : null;
    const pts = spine && spine.length >= 2 ? spineSamples(spine) : samplePathSpine(n);
    if (!pts) return;
    const w = width || (n.ink && n.ink.width) || b.size;
    const r = await inkOutlineToNode(pts, brushKey, 1, w);
    if (!r) return;
    const keepColor = n.ink && n.fills && n.fills[0] && n.fills[0].color;
    const color = keepColor || (n.strokes && n.strokes[0] && n.strokes[0].color) || b.color;
    scene.patchNode(id, {
      anchors: r.norm.anchors, x: n.x + r.norm.dx, y: n.y + r.norm.dy, w: r.norm.w, h: r.norm.h, closed: true,
      fills: [{ type: 'solid', color, opacity: b.opacity == null ? 1 : b.opacity }], strokes: [],
      ink: { brush: brushKey, width: w, spine: r.spine }, name: n.ink ? n.name : (n.name || 'Ink'),
    });
  }

  function unInk(id) {
    const n = scene.readNode(id); if (!n || !n.ink) return;
    const spine = spineOf(n); if (!spine || spine.length < 2) return;
    const norm = normalizeAnchors(spine, false);
    const color = (n.fills && n.fills[0] && n.fills[0].color) || '#e8e9ee';
    scene.patchNode(id, {
      anchors: norm.anchors, x: n.x + norm.dx, y: n.y + norm.dy, w: norm.w, h: norm.h, closed: false,
      fills: [], strokes: [{ color, weight: Math.max(1, Math.round((n.ink.width || 5) / 2)), cap: 'round', join: 'round' }],
      ink: null,
    });
  }

  return { reBrush, unInk };
}
