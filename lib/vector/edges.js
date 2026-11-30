/**
 * edges.js — connector ("edge") geometry shared by the vector and video
 * editors. Edges are `type:'edge'` nodes ({source, target, color, line,
 * shape, arrowStart/arrowEnd, sourceSide/targetSide}); geometry is COMPUTED
 * from the endpoints' live world boxes every render/frame, so edges follow
 * their shapes — including animated ones.
 *
 * `boxOf(id)` abstracts the host: the vector editor passes static world
 * boxes, the video planner passes time-SAMPLED boxes.
 */

export const EDGE_COLORS = ['#1f2430', '#9aa0aa', '#ef4444', '#f59e0b', '#eab308', '#22c55e', '#14b8a6', '#3b82f6', '#6366f1', '#9747ff', '#ec4899'];

export const EDGE_SIDES = ['n', 's', 'e', 'w'];
const NORM = { n: { x: 0, y: -1 }, s: { x: 0, y: 1 }, e: { x: 1, y: 0 }, w: { x: -1, y: 0 } };
export const OPP_SIDE = { n: 's', s: 'n', e: 'w', w: 'e' };

export const sidePoint = (b, side) =>
  side === 'n' ? { x: b.x + b.w / 2, y: b.y } :
  side === 's' ? { x: b.x + b.w / 2, y: b.y + b.h } :
  side === 'w' ? { x: b.x, y: b.y + b.h / 2 } :
  { x: b.x + b.w, y: b.y + b.h / 2 };

export function edgeGeom(e, boxOf) {
  const s = boxOf(e.source), t = boxOf(e.target);
  if (!s || !t) return null;
  const sc = { x: s.x + s.w / 2, y: s.y + s.h / 2 }, tc = { x: t.x + t.w / 2, y: t.y + t.h / 2 };
  // Per-end attachment: a LOCKED side (sourceSide/targetSide) sticks to that
  // connector point; AUTO picks the side facing the other shape.
  const pick = (from, to) => Math.abs(to.x - from.x) >= Math.abs(to.y - from.y) ? (to.x > from.x ? 'e' : 'w') : (to.y > from.y ? 's' : 'n');
  const sSide = e.sourceSide || pick(sc, tc);
  const tSide = e.targetSide || pick(tc, sc);
  const p1 = sidePoint(s, sSide), p2 = sidePoint(t, tSide);
  const dist = Math.hypot(p2.x - p1.x, p2.y - p1.y);
  const off = Math.max(36, dist / 2.5);
  const c1 = { x: p1.x + NORM[sSide].x * off, y: p1.y + NORM[sSide].y * off };
  const c2 = { x: p2.x + NORM[tSide].x * off, y: p2.y + NORM[tSide].y * off };
  const shape = e.shape || 'smooth';
  if (shape === 'line') {
    const mid = { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 };
    return { p1, p2, c1, c2, mid, d: `M ${p1.x} ${p1.y} L ${p2.x} ${p2.y}`, aFrom1: p2, aFrom2: p1, pts: [p1, p2], sSide, tSide };
  }
  if (shape === 'elbow') {
    const sH = sSide === 'e' || sSide === 'w', tH = tSide === 'e' || tSide === 'w';
    let pts;
    if (sH && tH) { const mx = (p1.x + p2.x) / 2; pts = [p1, { x: mx, y: p1.y }, { x: mx, y: p2.y }, p2]; }
    else if (!sH && !tH) { const my = (p1.y + p2.y) / 2; pts = [p1, { x: p1.x, y: my }, { x: p2.x, y: my }, p2]; }
    else if (sH && !tH) pts = [p1, { x: p2.x, y: p1.y }, p2];
    else pts = [p1, { x: p1.x, y: p2.y }, p2];
    const mi = (pts.length - 1) >> 1;
    const mid = { x: (pts[mi].x + pts[mi + 1].x) / 2, y: (pts[mi].y + pts[mi + 1].y) / 2 };
    return { p1, p2, c1, c2, mid, d: 'M ' + pts.map((p) => `${p.x} ${p.y}`).join(' L '), aFrom1: pts[1], aFrom2: pts[pts.length - 2], pts, sSide, tSide };
  }
  const mid = { x: (p1.x + 3 * c1.x + 3 * c2.x + p2.x) / 8, y: (p1.y + 3 * c1.y + 3 * c2.y + p2.y) / 8 };
  // pts: a coarse polyline of the bezier for hit-testing
  const bez = (u) => {
    const m = 1 - u;
    return {
      x: m * m * m * p1.x + 3 * m * m * u * c1.x + 3 * m * u * u * c2.x + u * u * u * p2.x,
      y: m * m * m * p1.y + 3 * m * m * u * c1.y + 3 * m * u * u * c2.y + u * u * u * p2.y,
    };
  };
  const pts = [];
  for (let i = 0; i <= 16; i++) pts.push(bez(i / 16));
  return { p1, p2, c1, c2, mid, d: `M ${p1.x} ${p1.y} C ${c1.x} ${c1.y} ${c2.x} ${c2.y} ${p2.x} ${p2.y}`, aFrom1: c1, aFrom2: c2, pts, sSide, tSide };
}

/**
 * The edge's route as ORDINARY PATH ANCHORS (world space).
 *
 * This is the whole point of the connector's design: an edge OWNS the binding
 * (source, target, sides) and nothing else. Its geometry is a contour like any
 * other, so strokes, dashes, arrowheads, brushes, width profiles and effects
 * are the same machinery a path uses — a connector never needs its own thinner
 * copy of any of them.
 */
export function edgeAnchors(g, shape) {
  if (!g) return [];
  if (shape === 'line') return [{ x: g.p1.x, y: g.p1.y }, { x: g.p2.x, y: g.p2.y }];
  if (shape === 'elbow') return (g.pts || [g.p1, g.p2]).map((p) => ({ x: p.x, y: p.y }));
  // smooth: one cubic, expressed as the two anchors' handles
  return [
    { x: g.p1.x, y: g.p1.y, outX: g.c1.x - g.p1.x, outY: g.c1.y - g.p1.y, type: 'smooth' },
    { x: g.p2.x, y: g.p2.y, inX: g.c2.x - g.p2.x, inY: g.c2.y - g.p2.y, type: 'smooth' },
  ];
}

export const arrowHead = (tip, from, size = 9) => {
  const a = Math.atan2(tip.y - from.y, tip.x - from.x);
  const l = { x: tip.x - size * Math.cos(a - 0.46), y: tip.y - size * Math.sin(a - 0.46) };
  const r = { x: tip.x - size * Math.cos(a + 0.46), y: tip.y - size * Math.sin(a + 0.46) };
  return `M ${l.x} ${l.y} L ${tip.x} ${tip.y} L ${r.x} ${r.y}`;
};
export const arrowHeadFill = (tip, from, size = 10) => arrowHead(tip, from, size) + ' Z';

/** Distance from a point to a polyline (edge hit-testing). */
export function distToPolyline(p, pts) {
  let best = Infinity;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], b = pts[i + 1];
    const vx = b.x - a.x, vy = b.y - a.y;
    const len2 = vx * vx + vy * vy || 1;
    const u = Math.max(0, Math.min(1, ((p.x - a.x) * vx + (p.y - a.y) * vy) / len2));
    const dx = p.x - (a.x + u * vx), dy = p.y - (a.y + u * vy);
    const d = Math.hypot(dx, dy);
    if (d < best) best = d;
  }
  return best;
}
