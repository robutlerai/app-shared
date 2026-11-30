/**
 * brush-geom.js — the pure path-geometry layer art brushes stand on:
 * a SYNCHRONOUS `d` parser (renderNode is sync; Paper.js is an async import
 * and can never sit on the render path), per-node contour extraction, and an
 * arc-length sampler with tangent frames.
 *
 * Everything here is a pure function of its inputs — no zoom, no time, no
 * randomness — because brush output must render byte-identical on every CRDT
 * client and in every export. Tolerances are module constants for the same
 * reason (deriving them from view state would make the doc render
 * differently per client).
 */

// ---------------------------------------------------------- d parsing ----
/**
 * Parse an SVG path `d` into contours [{ anchors, closed }] — anchors in the
 * scene model ({x, y, inX, inY, outX, outY}). Handles M L H V C S Q T A Z
 * (upper+lower); arcs convert endpoint→center → cubics (≤90° each), which is
 * MANDATORY: SHAPE_FN.terminator and .cylinder emit `A` commands, so skipping
 * arc support silently no-ops brushes on those shapes.
 */
export function parsePathD(d) {
  const toks = String(d || '').match(/[MmLlHhVvCcSsQqTtAaZz]|-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi) || [];
  const contours = [];
  let cur = null; // { pts: [{x,y,c1?,c2?}] } — absolute cubic chain
  let x = 0, y = 0, sx = 0, sy = 0;
  let prevC = null, prevQ = null; // reflection points for S/T
  let i = 0;
  const num = () => { const v = parseFloat(toks[i++]); return Number.isFinite(v) ? v : 0; };
  const open = () => { cur = { pts: [{ x, y }], closed: false }; contours.push(cur); };
  const lineTo = (nx, ny) => { if (!cur) open(); cur.pts.push({ x: nx, y: ny }); x = nx; y = ny; prevC = prevQ = null; };
  const cubicTo = (x1, y1, x2, y2, nx, ny) => { if (!cur) open(); cur.pts.push({ x: nx, y: ny, c1: { x: x1, y: y1 }, c2: { x: x2, y: y2 } }); prevC = { x: x2, y: y2 }; prevQ = null; x = nx; y = ny; };
  const quadTo = (qx, qy, nx, ny) => { cubicTo(x + (2 / 3) * (qx - x), y + (2 / 3) * (qy - y), nx + (2 / 3) * (qx - nx), ny + (2 / 3) * (qy - ny), nx, ny); prevQ = { x: qx, y: qy }; };
  const arcTo = (rx, ry, rot, laf, sf, nx, ny) => {
    // endpoint → center parameterization (SVG F.6.5), split into ≤90° cubics
    rx = Math.abs(rx); ry = Math.abs(ry);
    if (!rx || !ry || (x === nx && y === ny)) { lineTo(nx, ny); return; }
    const phi = (rot * Math.PI) / 180, cph = Math.cos(phi), sph = Math.sin(phi);
    const dx2 = (x - nx) / 2, dy2 = (y - ny) / 2;
    const x1 = cph * dx2 + sph * dy2, y1 = -sph * dx2 + cph * dy2;
    let l = (x1 * x1) / (rx * rx) + (y1 * y1) / (ry * ry);
    if (l > 1) { const s = Math.sqrt(l); rx *= s; ry *= s; }
    const sign = laf === sf ? -1 : 1;
    const sq = Math.max(0, (rx * rx * ry * ry - rx * rx * y1 * y1 - ry * ry * x1 * x1) / (rx * rx * y1 * y1 + ry * ry * x1 * x1));
    const co = sign * Math.sqrt(sq);
    const cx1 = (co * rx * y1) / ry, cy1 = (-co * ry * x1) / rx;
    const cx = cph * cx1 - sph * cy1 + (x + nx) / 2, cy = sph * cx1 + cph * cy1 + (y + ny) / 2;
    const ang = (ux, uy, vx, vy) => {
      const dot = ux * vx + uy * vy, len = Math.hypot(ux, uy) * Math.hypot(vx, vy);
      let a = Math.acos(Math.max(-1, Math.min(1, dot / len)));
      if (ux * vy - uy * vx < 0) a = -a;
      return a;
    };
    const th1 = ang(1, 0, (x1 - cx1) / rx, (y1 - cy1) / ry);
    let dth = ang((x1 - cx1) / rx, (y1 - cy1) / ry, (-x1 - cx1) / rx, (-y1 - cy1) / ry);
    if (!sf && dth > 0) dth -= Math.PI * 2;
    if (sf && dth < 0) dth += Math.PI * 2;
    const segs = Math.max(1, Math.ceil(Math.abs(dth) / (Math.PI / 2)));
    const delta = dth / segs;
    const k = (4 / 3) * Math.tan(delta / 4);
    let th = th1;
    for (let s9 = 0; s9 < segs; s9++) {
      const c0 = Math.cos(th), s0 = Math.sin(th);
      const c1 = Math.cos(th + delta), s1 = Math.sin(th + delta);
      const p0 = { x: cx + rx * (cph * c0) - ry * (sph * s0), y: cy + rx * (sph * c0) + ry * (cph * s0) };
      const p3 = { x: cx + rx * (cph * c1) - ry * (sph * s1), y: cy + rx * (sph * c1) + ry * (cph * s1) };
      const d0 = { x: -rx * (cph * s0) - ry * (sph * c0), y: -rx * (sph * s0) + ry * (cph * c0) };
      const d1 = { x: -rx * (cph * s1) - ry * (sph * c1), y: -rx * (sph * s1) + ry * (cph * c1) };
      cubicTo(p0.x + k * d0.x, p0.y + k * d0.y, p3.x - k * d1.x, p3.y - k * d1.y, p3.x, p3.y);
      th += delta;
    }
  };
  let cmd = null;
  while (i < toks.length) {
    const t = toks[i];
    if (/[a-zA-Z]/.test(t)) { cmd = t; i++; if (cmd === 'Z' || cmd === 'z') { if (cur) { cur.closed = true; x = sx; y = sy; cur = null; } continue; } }
    const rel = cmd === cmd.toLowerCase();
    switch (cmd.toUpperCase()) {
      case 'M': { const nx = num() + (rel ? x : 0), ny = num() + (rel ? y : 0); x = nx; y = ny; sx = nx; sy = ny; cur = null; open(); cmd = rel ? 'l' : 'L'; break; }
      case 'L': lineTo(num() + (rel ? x : 0), num() + (rel ? y : 0)); break;
      case 'H': lineTo(num() + (rel ? x : 0), y); break;
      case 'V': lineTo(x, num() + (rel ? y : 0)); break;
      case 'C': { const a1 = num() + (rel ? x : 0), b1 = num() + (rel ? y : 0), a2 = num() + (rel ? x : 0), b2 = num() + (rel ? y : 0), nx = num() + (rel ? x : 0), ny = num() + (rel ? y : 0); cubicTo(a1, b1, a2, b2, nx, ny); break; }
      case 'S': { const rx9 = prevC ? 2 * x - prevC.x : x, ry9 = prevC ? 2 * y - prevC.y : y; const a2 = num() + (rel ? x : 0), b2 = num() + (rel ? y : 0), nx = num() + (rel ? x : 0), ny = num() + (rel ? y : 0); cubicTo(rx9, ry9, a2, b2, nx, ny); break; }
      case 'Q': { const qx = num() + (rel ? x : 0), qy = num() + (rel ? y : 0), nx = num() + (rel ? x : 0), ny = num() + (rel ? y : 0); quadTo(qx, qy, nx, ny); break; }
      case 'T': { const qx = prevQ ? 2 * x - prevQ.x : x, qy = prevQ ? 2 * y - prevQ.y : y; quadTo(qx, qy, num() + (rel ? x : 0), num() + (rel ? y : 0)); break; }
      case 'A': { const rx9 = num(), ry9 = num(), rot = num(), laf = num() ? 1 : 0, sf = num() ? 1 : 0; arcTo(rx9, ry9, rot, laf, sf, num() + (rel ? x : 0), num() + (rel ? y : 0)); break; }
      default: i++; break;
    }
  }
  // cubic chains → scene anchors (handles relative)
  return contours.filter((c) => c.pts.length >= 2).map((c) => {
    const anchors = c.pts.map((p, j) => {
      const a = { x: p.x, y: p.y };
      const next = c.pts[j + 1] || (c.closed ? c.pts[0] : null);
      if (p.c2) { a.inX = p.c2.x - p.x; a.inY = p.c2.y - p.y; }
      if (next && next.c1) { a.outX = next.c1.x - p.x; a.outY = next.c1.y - p.y; }
      if (a.inX || a.inY || a.outX || a.outY) a.type = 'smooth';
      return a;
    });
    // closed chains whose first point carries the closing segment's c2
    if (c.closed && c.pts[0].c2) { anchors[0].inX = c.pts[0].c2.x - c.pts[0].x; anchors[0].inY = c.pts[0].c2.y - c.pts[0].y; }
    return { anchors, closed: !!c.closed };
  });
}

// ------------------------------------------------------------ contours ----
const KAPPA = 0.5522847498307933;

/** Every paintable node type → contours [{ anchors, closed }] in NODE-LOCAL
 *  coords. `shapeFn` = render.SHAPE_FN (injected: no import cycle). */
export function contoursOf(node, shapeFn) {
  const w = Math.max(1, node.w || 1), h = Math.max(1, node.h || 1);
  const t = node.type;
  if (t === 'path') {
    if (Array.isArray(node.anchors) && node.anchors.length >= 2) {
      const main = { anchors: node.anchors, closed: !!node.closed };
      const holes = (node.holes || []).filter((h9) => h9 && h9.anchors && h9.anchors.length >= 2).map((h9) => ({ anchors: h9.anchors, closed: h9.closed !== false }));
      return [main, ...holes];
    }
    if (node.d) return parsePathD(node.d);
    return [];
  }
  if (t === 'line') return [{ anchors: [{ x: 0, y: 0 }, { x: w, y: h }], closed: false }];
  if (t === 'rect' || t === 'frame') {
    const r = Math.max(0, Math.min(node.cornerRadius || 0, Math.min(w, h) / 2));
    if (!r) return [{ anchors: [{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: h }, { x: 0, y: h }], closed: true }];
    const k = r * (1 - KAPPA);
    return [{ closed: true, anchors: [
      { x: r, y: 0 }, { x: w - r, y: 0, outX: r * KAPPA, outY: 0 }, { x: w, y: r, inX: 0, inY: -r * KAPPA },
      { x: w, y: h - r, outX: 0, outY: r * KAPPA }, { x: w - r, y: h, inX: r * KAPPA, inY: 0 },
      { x: r, y: h, outX: -r * KAPPA, outY: 0 }, { x: 0, y: h - r, inX: 0, inY: r * KAPPA },
      { x: 0, y: r, outX: 0, outY: -r * KAPPA }, { x: r, y: 0, inX: -r * KAPPA, inY: 0 },
    ].map((a) => (a.inX || a.outX || a.inY || a.outY ? { ...a, type: 'smooth' } : a)) }];
  }
  if (t === 'ellipse') {
    const rx = w / 2, ry = h / 2, kx = rx * KAPPA, ky = ry * KAPPA;
    return [{ closed: true, anchors: [
      { x: rx, y: 0, inX: -kx, inY: 0, outX: kx, outY: 0, type: 'smooth' },
      { x: w, y: ry, inX: 0, inY: -ky, outX: 0, outY: ky, type: 'smooth' },
      { x: rx, y: h, inX: kx, inY: 0, outX: -kx, outY: 0, type: 'smooth' },
      { x: 0, y: ry, inX: 0, inY: ky, outX: 0, outY: -ky, type: 'smooth' },
    ] }];
  }
  if (t === 'polygon' || t === 'star') {
    const n = Math.max(3, node.pointCount | 0 || 3), inner = node.innerRadius == null ? 0.4 : node.innerRadius;
    const cx = w / 2, cy = h / 2, pts = [];
    if (t === 'star') for (let i = 0; i < n * 2; i++) { const a = -Math.PI / 2 + (i * Math.PI) / n; const r = i % 2 ? inner : 1; pts.push({ x: cx + Math.cos(a) * cx * r, y: cy + Math.sin(a) * cy * r }); }
    else for (let i = 0; i < n; i++) { const a = -Math.PI / 2 + (i * 2 * Math.PI) / n; pts.push({ x: cx + Math.cos(a) * cx, y: cy + Math.sin(a) * cy }); }
    return [{ anchors: pts, closed: true }];
  }
  if (shapeFn && shapeFn[t]) return parsePathD(shapeFn[t](w, h));
  return [];
}

// ------------------------------------------------------------- sampler ----
const FLAT_TOL = 0.25; // node units — a CONSTANT, never zoom-derived (purity)

function flattenSeg(a, b, out) {
  // adaptive de Casteljau flatten: subdivide until the control polygon hugs
  // the chord within FLAT_TOL
  const p0x = a.x, p0y = a.y, p3x = b.x, p3y = b.y;
  const p1x = a.x + (a.outX || 0), p1y = a.y + (a.outY || 0);
  const p2x = b.x + (b.inX || 0), p2y = b.y + (b.inY || 0);
  const rec = (x0, y0, x1, y1, x2, y2, x3, y3, depth) => {
    const dx = x3 - x0, dy = y3 - y0;
    const d1 = Math.abs((x1 - x3) * dy - (y1 - y3) * dx);
    const d2 = Math.abs((x2 - x3) * dy - (y2 - y3) * dx);
    if (depth > 16 || (d1 + d2) * (d1 + d2) <= FLAT_TOL * FLAT_TOL * (dx * dx + dy * dy)) { out.push({ x: x3, y: y3 }); return; }
    const mid = (u, v) => (u + v) / 2;
    const q0x = mid(x0, x1), q0y = mid(y0, y1), q1x = mid(x1, x2), q1y = mid(y1, y2), q2x = mid(x2, x3), q2y = mid(y2, y3);
    const r0x = mid(q0x, q1x), r0y = mid(q0y, q1y), r1x = mid(q1x, q2x), r1y = mid(q1y, q2y);
    const mx = mid(r0x, r1x), my = mid(r0y, r1y);
    rec(x0, y0, q0x, q0y, r0x, r0y, mx, my, depth + 1);
    rec(mx, my, r1x, r1y, q2x, q2y, x3, y3, depth + 1);
  };
  if (!a.outX && !a.outY && !b.inX && !b.inY) { out.push({ x: p3x, y: p3y }); return; }
  rec(p0x, p0y, p1x, p1y, p2x, p2y, p3x, p3y, 0);
}

/**
 * Arc-length sampler over one contour. Returns
 * { total, closed, pointAt(s), frameAt(s) → {x, y, tx, ty, nx, ny} }.
 */
export function arcSampler(contour) {
  const { anchors, closed } = contour;
  const pts = [{ x: anchors[0].x, y: anchors[0].y }];
  const segs = closed ? anchors.length : anchors.length - 1;
  for (let i = 0; i < segs; i++) flattenSeg(anchors[i], anchors[(i + 1) % anchors.length], pts);
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y));
  const total = cum[cum.length - 1] || 1e-6;
  const locate = (s) => {
    let s9 = closed ? ((s % total) + total) % total : Math.max(0, Math.min(total, s));
    let lo = 0, hi = cum.length - 1;
    while (lo < hi) { const m = (lo + hi) >> 1; if (cum[m] < s9) lo = m + 1; else hi = m; }
    const i = Math.max(1, lo);
    const f = (s9 - cum[i - 1]) / Math.max(1e-9, cum[i] - cum[i - 1]);
    return { i, f };
  };
  const pointAt = (s) => {
    const { i, f } = locate(s);
    return { x: pts[i - 1].x + (pts[i].x - pts[i - 1].x) * f, y: pts[i - 1].y + (pts[i].y - pts[i - 1].y) * f };
  };
  const eps0 = Math.max(0.25, total / 4000);
  /** unit tangent from a tight central difference — the TRUE direction at s. */
  const tanAt = (s) => {
    const a = pointAt(s - eps0), b = pointAt(s + eps0);
    const L = Math.hypot(b.x - a.x, b.y - a.y) || 1e-9;
    return { x: (b.x - a.x) / L, y: (b.y - a.y) / L };
  };
  const frameAt = (s, win) => {
    const p = pointAt(s);
    const w = Math.max(0, (win || 0));
    if (w <= eps0) { const t = tanAt(s); return { x: p.x, y: p.y, tx: t.x, ty: t.y, nx: -t.y, ny: t.x }; }
    // `win` widens the frame (art brushes pass ~the brush width) so it TURNS
    // smoothly around corner anchors instead of folding hard: the ribbon gets
    // a soft fillet where the path has a sharp point.
    //
    // Averaging UNIT TANGENTS across the window, not one chord across it: on a
    // curve a chord under-rotates (it measures the secant, not the tangent),
    // which tilted the normal and slid the whole ribbon off a curved path —
    // worse the heavier the stroke, since the window scales with weight. With
    // unit tangents the deviations either side of s cancel on any smooth arc,
    // and only a real corner blends.
    let sx = 0, sy = 0;
    const K = 2;
    for (let i = -K; i <= K; i++) { const t = tanAt(s + (i / K) * w); sx += t.x; sy += t.y; }
    const L = Math.hypot(sx, sy);
    const t = L > 1e-6 ? { x: sx / L, y: sy / L } : tanAt(s);
    return { x: p.x, y: p.y, tx: t.x, ty: t.y, nx: -t.y, ny: t.x };
  };
  return { total, closed, pointAt, frameAt };
}
