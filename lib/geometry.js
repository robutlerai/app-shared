/**
 * Collaborative Board — pure geometry: alignment, distribution, and smart-snap.
 *
 * Side-effect-free + dependency-free so the SAME module is imported BOTH by the
 * widget (`./geometry.js`, same-origin) AND by the unit tests. Mirrors the main
 * workspace's lib/workspace/{align,snap}.ts. The Yjs wiring in app.js is a thin
 * wrapper: read rects → call these → write the returned positions back.
 *
 * A "rect" is `{ id, x, y, w, h }` in flow coordinates.
 */

/**
 * Align rects to their shared bounding box. op ∈
 * left | center-h | right | top | center-v | bottom.
 * Returns `{ id: { x, y } }` (only the moved axis differs; rounded to 1px).
 *
 * @param {{ id: string, x: number, y: number, w: number, h: number }[]} rects
 * @param {string} op
 * @returns {Record<string, { x: number, y: number }>}
 */
export function alignPositions(rects, op) {
  const out = {};
  if (!rects.length) return out;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  rects.forEach((r) => { minX = Math.min(minX, r.x); minY = Math.min(minY, r.y); maxX = Math.max(maxX, r.x + r.w); maxY = Math.max(maxY, r.y + r.h); });
  rects.forEach((r) => {
    let nx = r.x, ny = r.y;
    if (op === 'left') nx = minX; else if (op === 'right') nx = maxX - r.w; else if (op === 'center-h') nx = (minX + maxX) / 2 - r.w / 2;
    else if (op === 'top') ny = minY; else if (op === 'bottom') ny = maxY - r.h; else if (op === 'center-v') ny = (minY + maxY) / 2 - r.h / 2;
    out[r.id] = { x: Math.round(nx), y: Math.round(ny) };
  });
  return out;
}

/**
 * Distribute rects evenly by CENTER along `axis` ('x' | 'y'). The outermost two
 * anchor; interior centers are spaced uniformly. Needs ≥3 rects to be meaningful
 * (returns the unchanged centers otherwise). Returns `{ id: { x, y } }`.
 *
 * @param {{ id: string, x: number, y: number, w: number, h: number }[]} rects
 * @param {'x'|'y'} axis
 * @returns {Record<string, { x: number, y: number }>}
 */
export function distributePositions(rects, axis) {
  const out = {};
  if (rects.length < 2) { rects.forEach((r) => { out[r.id] = { x: Math.round(r.x), y: Math.round(r.y) }; }); return out; }
  const center = (r) => axis === 'x' ? r.x + r.w / 2 : r.y + r.h / 2;
  const sorted = [...rects].sort((a, b) => center(a) - center(b));
  const startC = center(sorted[0]), endC = center(sorted[sorted.length - 1]), step = (endC - startC) / (sorted.length - 1);
  sorted.forEach((r, i) => {
    const nc = startC + step * i;
    out[r.id] = axis === 'x' ? { x: Math.round(nc - r.w / 2), y: Math.round(r.y) } : { x: Math.round(r.x), y: Math.round(nc - r.h / 2) };
  });
  return out;
}

/**
 * Smart-snap a moving rect `m = {x,y,w,h}` to the edges/centers of `others`
 * (array of `{x,y,w,h}`). Tests 5 vertical + 5 horizontal keypoint pairs per
 * candidate (L/R/center, plus the two touch pairs), picks the closest delta
 * within `threshold` on each axis independently. Returns the snapped
 * `{ x, y, guides }`; each guide is `{ axis, pos, start, end }` in flow coords.
 */
export function computeSnap(m, others, threshold, opts) {
  const edges = !opts || opts.edges !== false, centers = !opts || opts.centers !== false;
  const mL = m.x, mR = m.x + m.w, mCx = m.x + m.w / 2, mT = m.y, mB = m.y + m.h, mCy = m.y + m.h / 2;
  let bestX = null, bestY = null;
  for (const c of others) {
    const cL = c.x, cR = c.x + c.w, cCx = c.x + c.w / 2, cT = c.y, cB = c.y + c.h, cCy = c.y + c.h / 2;
    const px = []; const py = [];
    if (edges) { px.push([mL, cL], [mR, cR], [mL, cR], [mR, cL]); py.push([mT, cT], [mB, cB], [mT, cB], [mB, cT]); }
    if (centers) { px.push([mCx, cCx]); py.push([mCy, cCy]); }
    px.forEach(([mv, cv]) => { const d = cv - mv; if (Math.abs(d) <= threshold && (!bestX || Math.abs(d) < Math.abs(bestX.d))) bestX = { d, pos: cv, c }; });
    py.forEach(([mv, cv]) => { const d = cv - mv; if (Math.abs(d) <= threshold && (!bestY || Math.abs(d) < Math.abs(bestY.d))) bestY = { d, pos: cv, c }; });
  }
  const guides = []; let x = m.x, y = m.y;
  if (bestX) { x = m.x + bestX.d; guides.push({ axis: 'x', pos: bestX.pos, start: Math.min(m.y, bestX.c.y), end: Math.max(m.y + m.h, bestX.c.y + bestX.c.h) }); }
  if (bestY) { y = m.y + bestY.d; guides.push({ axis: 'y', pos: bestY.pos, start: Math.min(m.x, bestY.c.x), end: Math.max(m.x + m.w, bestY.c.x + bestY.c.w) }); }
  return { x, y, guides };
}

/**
 * Snap a moving rect to RULER GUIDES (the infinite lines dragged off a ruler).
 * Each axis snaps independently on whichever of the three keypoints is nearest:
 * left / centre / right for a vertical guide, top / middle / bottom for a
 * horizontal one. Returns the DELTA to apply plus the guides that matched.
 *
 * Deltas, not a position, because the caller is accumulating dx/dy across
 * several snap passes — handing back an absolute x invites the caller to add
 * the drag distance twice, which is exactly the bug this replaced.
 */
export function snapToGuides(m, guides, threshold) {
  let dx = 0, dy = 0;
  const hits = [];
  if (!(threshold > 0) || !guides || !guides.length) return { dx, dy, hits };
  let bx = null, by = null;
  for (const gd of guides) {
    if (gd.axis === 'x') {
      for (const cand of [m.x, m.x + m.w / 2, m.x + m.w]) {
        const d = gd.pos - cand;
        if (Math.abs(d) < threshold && (!bx || Math.abs(d) < Math.abs(bx.d))) bx = { d, pos: gd.pos };
      }
    } else {
      for (const cand of [m.y, m.y + m.h / 2, m.y + m.h]) {
        const d = gd.pos - cand;
        if (Math.abs(d) < threshold && (!by || Math.abs(d) < Math.abs(by.d))) by = { d, pos: gd.pos };
      }
    }
  }
  if (bx) { dx = bx.d; hits.push({ axis: 'x', pos: bx.pos, start: -1e5, end: 1e5 }); }
  if (by) { dy = by.d; hits.push({ axis: 'y', pos: by.pos, start: -1e5, end: 1e5 }); }
  return { dx, dy, hits };
}

// Snap the EDGES being dragged during a RESIZE to other shapes' edges/centres.
// `live` = current rect, `start` = rect at resize-start (tells which edges
// moved), `others` = the other rects. Returns { rect, guides } — only the moved
// edges snap (within `threshold`), keeping a min size. Mirrors computeSnap but
// for resize, where the dragged edges (not the position) move.
export function computeResizeSnap(live, start, others, threshold) {
  const movedL = Math.abs(live.x - start.x) > 0.5;
  const movedR = Math.abs((live.x + live.w) - (start.x + start.w)) > 0.5;
  const movedT = Math.abs(live.y - start.y) > 0.5;
  const movedB = Math.abs((live.y + live.h) - (start.y + start.h)) > 0.5;
  const vx = [], hy = [];
  for (const c of others) {
    vx.push({ v: c.x, c }, { v: c.x + c.w, c }, { v: c.x + c.w / 2, c });
    hy.push({ v: c.y, c }, { v: c.y + c.h, c }, { v: c.y + c.h / 2, c });
  }
  const nearest = (val, cands) => { let best = null; for (const cd of cands) { const d = cd.v - val; if (Math.abs(d) <= threshold && (!best || Math.abs(d) < Math.abs(best.d))) best = { d, pos: cd.v, c: cd.c }; } return best; };
  let x = live.x, y = live.y, w = live.w, h = live.h;
  const guides = [];
  const MIN = 24;
  if (movedR) { const b = nearest(x + w, vx); if (b && w + b.d >= MIN) { w += b.d; guides.push({ axis: 'x', pos: b.pos, start: Math.min(y, b.c.y), end: Math.max(y + h, b.c.y + b.c.h) }); } }
  if (movedL) { const b = nearest(x, vx); if (b && (x + w) - (x + b.d) >= MIN) { x += b.d; w -= b.d; guides.push({ axis: 'x', pos: b.pos, start: Math.min(y, b.c.y), end: Math.max(y + h, b.c.y + b.c.h) }); } }
  if (movedB) { const b = nearest(y + h, hy); if (b && h + b.d >= MIN) { h += b.d; guides.push({ axis: 'y', pos: b.pos, start: Math.min(x, b.c.x), end: Math.max(x + w, b.c.x + b.c.w) }); } }
  if (movedT) { const b = nearest(y, hy); if (b && (y + h) - (y + b.d) >= MIN) { y += b.d; h -= b.d; guides.push({ axis: 'y', pos: b.pos, start: Math.min(x, b.c.x), end: Math.max(x + w, b.c.x + b.c.w) }); } }
  return { rect: { x, y, w, h }, guides };
}

// ----------------------------------------------------------------- lasso ----

/** Ray-cast point-in-polygon (even-odd) — handles concave and
 *  self-intersecting lassos the way selection tools are expected to. */
export function pointInPolygon(pt, poly) {
  if (!poly || poly.length < 3) return false;
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x, yi = poly[i].y, xj = poly[j].x, yj = poly[j].y;
    if ((yi > pt.y) !== (yj > pt.y) && pt.x < ((xj - xi) * (pt.y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Full-containment test for lasso select: every corner of the rect inside
 *  the polygon AND no polygon edge crossing the rect — the same "entirely
 *  surrounded" contract the marquee uses, generalized to a free shape. */
export function boxInPolygon(box, poly) {
  if (!poly || poly.length < 3) return false;
  const corners = [
    { x: box.x, y: box.y }, { x: box.x + box.w, y: box.y },
    { x: box.x + box.w, y: box.y + box.h }, { x: box.x, y: box.y + box.h },
  ];
  if (!corners.every((c) => pointInPolygon(c, poly))) return false;
  // corner containment alone misses a polygon edge slicing THROUGH the box
  const segX = (a, b, x) => { // segment a-b crosses vertical line at x → y of crossing
    if ((a.x < x) === (b.x < x)) return null;
    return a.y + ((x - a.x) * (b.y - a.y)) / (b.x - a.x);
  };
  const segY = (a, b, y) => {
    if ((a.y < y) === (b.y < y)) return null;
    return a.x + ((y - a.y) * (b.x - a.x)) / (b.y - a.y);
  };
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[j], b = poly[i];
    let v = segX(a, b, box.x); if (v != null && v > box.y && v < box.y + box.h) return false;
    v = segX(a, b, box.x + box.w); if (v != null && v > box.y && v < box.y + box.h) return false;
    v = segY(a, b, box.y); if (v != null && v > box.x && v < box.x + box.w) return false;
    v = segY(a, b, box.y + box.h); if (v != null && v > box.x && v < box.x + box.w) return false;
  }
  return true;
}
