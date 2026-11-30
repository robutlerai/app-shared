/**
 * smart-guides.js: ONE snapping engine for the design canvases (vector editor,
 * video editor, video 3D). Pure and DOM-free so vitest imports it directly (the
 * vector-editor unit tests, smart-guides.test.ts), plus two htm renderers for
 * what it returns. Keep slash-widgets paths out of this prose: the bundle
 * closure scanner reads comments too and fails on one that is not a real file.
 *
 * WHY (2026-09-17): the notes and whiteboard apps snap in a way that feels
 * right, and the design apps did not. Their engine is BlockSuite's edgeless
 * SnapOverlay (notes/vendor/blocksuite/affine/gfx/pointer/src/snap/). Vector
 * snapped only a SINGLE node's move, only to TOP-LEVEL boxes (so a shape inside
 * a slide never snapped to its neighbours), resize snapped to the grid and
 * nothing else, and neither app knew about equal spacing. This is a port of
 * that overlay's behaviour, generalised so move, resize, draw and crop all go
 * through the same code:
 *
 *  - CANDIDATES come from two bands through the moving box: a ROW (its vertical
 *    extent, across the viewport) and a COLUMN (its horizontal extent, down the
 *    viewport). A box sitting diagonally away is never a reason to jump, which
 *    is most of why BlockSuite's guides feel calm instead of twitchy.
 *  - ALIGNMENT tries nine pairings per axis (edge to edge, centre to centre and
 *    the four edge/centre crossings). Nearest wins inside SNAP_SCREEN_PX.
 *  - EQUAL SPACING is tried only on an axis alignment did not claim (alignment
 *    wins, as in BlockSuite): centred between two neighbours, or continuing
 *    their gap on either side. The whole chain of equal gaps is drawn, each
 *    with its value, the way Figma labels spacing.
 *
 * Deliberate departures from the BlockSuite source:
 *  - a guide spans EVERY box aligned at that coordinate, not just the one that
 *    won the snap (Figma draws it that way, and it is what tells you three
 *    things line up rather than two);
 *  - vertical distribution is symmetric with horizontal (upstream sorts the
 *    column by X and compares maxY with minX, so its vertical chains misfire);
 *  - spacing only pairs boxes that are strictly apart on the axis and marked
 *    as siblings (`sib !== false`), so a container and its own children never
 *    read as "equally spaced".
 *
 * Coordinates are world units. Thresholds arrive in SCREEN px and are divided
 * by the zoom here, so every caller gets the same feel at every zoom.
 */

/**
 * @typedef {{ x: number, y: number, w: number, h: number, sib?: boolean }} SnapRect
 * @typedef {{ d: number, pos: number, ruler?: boolean }} SnapHit
 * @typedef {{ axis: 'x' | 'y', pos: number, full?: boolean, x1?: number, y1?: number, x2?: number, y2?: number }} SnapLine
 * @typedef {{ axis: 'x' | 'y', gap: number, x1: number, y1: number, x2: number, y2: number }} SnapGap
 * @typedef {{ lines: SnapLine[], gaps: SnapGap[] }} SnapGuides
 */

export const SNAP_SCREEN_PX = 8;
/** Figma shows the pixel grid from 400% zoom and closer. */
export const PIXEL_GRID_MIN_ZOOM = 4;
/** Spacing is O(n²) in the band; BlockSuite caps the candidates the same way. */
const SPACING_MAX_CANDIDATES = 160;

const vals = (r, axis) => (axis === 'x' ? [r.x, r.x + r.w / 2, r.x + r.w] : [r.y, r.y + r.h / 2, r.y + r.h]);
// 0 = min edge, 1 = centre, 2 = max edge. 'e' edge↔edge, 'c' centre↔centre,
// 'x' an edge against a centre (needs both preference toggles on).
const kindOf = (mi, ri) => (mi === 1 && ri === 1 ? 'c' : mi !== 1 && ri !== 1 ? 'e' : 'x');
const allowed = (kind, o) => (kind === 'e' ? o.edges : kind === 'c' ? o.centers : o.edges && o.centers);

function opts(o = {}) {
  const zoom = o.zoom > 0 ? o.zoom : 1;
  const px = o.threshold > 0 ? o.threshold : SNAP_SCREEN_PX;
  return {
    zoom,
    t: px / zoom,
    // "already aligned" for drawing: half a screen pixel, never looser than half a world unit
    eps: Math.min(0.5, 0.5 / zoom),
    edges: o.edges !== false,
    centers: o.centers !== false,
    spacing: o.spacing !== false,
    rulers: Array.isArray(o.rulers) ? o.rulers : [],
    view: o.view || null,
  };
}

const overlaps = (a, b) => a.x <= b.x + b.w && a.x + a.w >= b.x && a.y <= b.y + b.h && a.y + a.h >= b.y;

/**
 * The BlockSuite candidate bands (_updateAlignCandidates): `row` holds the boxes
 * crossing the moving box's vertical extent, `col` the ones crossing its
 * horizontal extent, `all` their union. `view` (a world rect) drops what is
 * off-screen, since a guide to something you cannot see is noise.
 */
export function snapBands(box, refs, t, view) {
  const x0 = box.x - t, x1 = box.x + box.w + t, y0 = box.y - t, y1 = box.y + box.h + t;
  const row = [], col = [], all = [];
  for (const r of refs || []) {
    if (!r || !isFinite(r.x) || !isFinite(r.y) || !(r.w >= 0) || !(r.h >= 0)) continue;
    if (view && !overlaps(r, view)) continue;
    const inRow = r.y <= y1 && r.y + r.h >= y0;
    const inCol = r.x <= x1 && r.x + r.w >= x0;
    if (inRow) row.push(r);
    if (inCol) col.push(r);
    if (inRow || inCol) all.push(r);
  }
  return { row, col, all };
}

/** Nearest alignment for the moving values `ms` ([min, centre, max] indices in
 *  `which`) against the refs and the ruler guides of one axis. */
function nearest(ms, which, refs, rulers, axis, o) {
  /** @type {SnapHit | null} */
  let best = null;
  for (const r of refs) {
    const v = vals(r, axis);
    for (const mi of which) {
      for (let ri = 0; ri < 3; ri++) {
        if (!allowed(kindOf(mi, ri), o)) continue;
        const d = v[ri] - ms[mi];
        if (Math.abs(d) <= o.t && (!best || Math.abs(d) < Math.abs(best.d) - 1e-9)) best = { d, pos: v[ri] };
      }
    }
  }
  for (const g of rulers) {
    if (!g || g.axis !== axis || !isFinite(g.pos)) continue;
    for (const mi of which) {
      const d = g.pos - ms[mi];
      if (Math.abs(d) <= o.t && (!best || Math.abs(d) < Math.abs(best.d) - 1e-9)) best = { d, pos: g.pos, ruler: true };
    }
  }
  return best;
}

/** Guide lines for a box ALREADY in place: one per moving value that lines up
 *  with at least one ref, spanning the box and every ref aligned there. */
function alignLines(box, which, refs, rulers, axis, o) {
  const out = [];
  const ms = vals(box, axis);
  const seen = new Set();
  for (const mi of which) {
    const P = ms[mi];
    const key = Math.round(P / o.eps);
    if (seen.has(key)) continue;
    let lo = axis === 'x' ? box.y : box.x;
    let hi = axis === 'x' ? box.y + box.h : box.x + box.w;
    let hit = false;
    for (const r of refs) {
      const v = vals(r, axis);
      for (let ri = 0; ri < 3; ri++) {
        if (!allowed(kindOf(mi, ri), o) || Math.abs(v[ri] - P) > o.eps) continue;
        hit = true;
        lo = Math.min(lo, axis === 'x' ? r.y : r.x);
        hi = Math.max(hi, axis === 'x' ? r.y + r.h : r.x + r.w);
        break;
      }
    }
    const ruler = rulers.some((g) => g && g.axis === axis && Math.abs(g.pos - P) <= o.eps);
    if (!hit && !ruler) continue;
    seen.add(key);
    if (ruler && !hit) out.push({ axis, pos: P, full: true });
    else out.push(axis === 'x' ? { axis, pos: P, x1: P, y1: lo, x2: P, y2: hi } : { axis, pos: P, x1: lo, y1: P, x2: hi, y2: P });
  }
  return out;
}

/**
 * EQUAL SPACING along `axis` for a box of length L centred at `mc`. Pairs two
 * sibling boxes that share the band and sit strictly apart, and tries the three
 * BlockSuite positions: centred in their gap (when it fits), or continuing the
 * gap before the first / after the second. Nearest wins; ties go to the pair
 * whose centres are closer on average (upstream's aveDis tie-break).
 */
function bestSpacing(box, band, axis, o) {
  const lo = (r) => (axis === 'x' ? r.x : r.y);
  const len = (r) => (axis === 'x' ? r.w : r.h);
  const cross = (a, b) => (axis === 'x' ? a.y <= b.y + b.h && a.y + a.h >= b.y : a.x <= b.x + b.w && a.x + a.w >= b.x);
  const L = len(box), mc = lo(box) + L / 2;
  const list = band.filter((r) => r.sib !== false);
  if (list.length < 2 || list.length > SPACING_MAX_CANDIDATES) return null;
  list.sort((a, b) => lo(a) - lo(b));
  let best = null;
  for (let i = 0; i < list.length; i++) {
    for (let j = i + 1; j < list.length; j++) {
      const a = list[i], b = list[j];
      const g = lo(b) - (lo(a) + len(a));
      if (!(g > 0) || !cross(a, b)) continue;
      const ave = (c) => (Math.abs(lo(a) + len(a) / 2 - c) + Math.abs(lo(b) + len(b) / 2 - c)) / 2;
      const tryC = (c, kind, gap) => {
        const d = c - mc;
        if (Math.abs(d) > o.t) return;
        const av = ave(c);
        if (!best || Math.abs(d) < Math.abs(best.d) - 1e-9 || (Math.abs(Math.abs(d) - Math.abs(best.d)) <= 1e-9 && av < best.ave)) {
          best = { d, kind, a, b, gap, ave: av };
        }
      };
      if (g > L) tryC((lo(a) + len(a) + lo(b)) / 2, 'between', (g - L) / 2);
      tryC(lo(a) - g - L / 2, 'before', g);
      tryC(lo(b) + len(b) + g + L / 2, 'after', g);
    }
  }
  if (!best) return null;
  return { ...best, list, lo, len, cross };
}

/** The dimension markers for a spacing snap, walking the chain outwards while
 *  the next neighbour keeps the same gap. `moved` is the box after the snap. */
function spacingGaps(sp, moved, axis, o) {
  const { lo, len, cross, list } = sp;
  const hi = (r) => lo(r) + len(r);
  const tol = Math.max(o.eps, 1e-6);
  const seg = (a, b) => {
    // a sits before b on the axis; the marker runs through their shared band
    const cs = axis === 'x' ? [a.y, a.y + a.h, b.y, b.y + b.h] : [a.x, a.x + a.w, b.x, b.x + b.w];
    cs.sort((p, q) => p - q);
    const c = (cs[1] + cs[2]) / 2;
    const p1 = hi(a), p2 = lo(b);
    return axis === 'x'
      ? { axis, gap: p2 - p1, x1: p1, y1: c, x2: p2, y2: c }
      : { axis, gap: p2 - p1, x1: c, y1: p1, x2: c, y2: p2 };
  };
  let chain;
  if (sp.kind === 'between') chain = [sp.a, moved, sp.b];
  else if (sp.kind === 'before') chain = [moved, sp.a, sp.b];
  else chain = [sp.a, sp.b, moved];
  const s = sp.gap;
  // extend left/up, then right/down, through boxes at the same gap
  let first = chain[0];
  for (;;) {
    const prev = list.find((r) => r !== first && !chain.includes(r) && Math.abs(hi(r) - (lo(first) - s)) <= tol && cross(r, first));
    if (!prev) break;
    chain.unshift(prev); first = prev;
  }
  let last = chain[chain.length - 1];
  for (;;) {
    const next = list.find((r) => r !== last && !chain.includes(r) && Math.abs(lo(r) - (hi(last) + s)) <= tol && cross(r, last));
    if (!next) break;
    chain.push(next); last = next;
  }
  const out = [];
  for (let i = 0; i + 1 < chain.length; i++) out.push(seg(chain[i], chain[i + 1]));
  return out;
}

/**
 * Snap a MOVING box (a whole selection moves as its union box).
 * `refs`: candidate boxes `{ x, y, w, h, sib? }` in world units, the moving
 * subtree already excluded. Options: `zoom`, `threshold` (screen px),
 * `edges` / `centers` / `spacing` (preference toggles), `rulers`
 * (`[{ axis, pos }]` infinite guides), `view` (visible world rect), `axes`
 * ('x' | 'y' when a Shift-constrained drag may only move along one axis).
 * Returns the delta to ADD to the box, and the guides to draw at the result.
 */
/** @returns {{ dx: number, dy: number, guides: SnapGuides }} */
export function snapMove(box, refs, options) {
  const o = opts(options);
  // `axes: 'x' | 'y'` = only that axis may move (a Shift-constrained drag)
  const axes = options && options.axes ? options.axes : 'xy';
  const onX = axes.includes('x'), onY = axes.includes('y');
  const bands = snapBands(box, refs, o.t, o.view);
  const bx = onX ? nearest(vals(box, 'x'), [0, 1, 2], bands.all, o.rulers, 'x', o) : null;
  const by = onY ? nearest(vals(box, 'y'), [0, 1, 2], bands.all, o.rulers, 'y', o) : null;
  let dx = bx ? bx.d : 0, dy = by ? by.d : 0;
  // Equal spacing only where alignment found nothing (alignment wins).
  const spX = onX && !bx && o.spacing ? bestSpacing({ ...box, y: box.y + dy }, bands.row, 'x', o) : null;
  if (spX) dx = spX.d;
  const spY = onY && !by && o.spacing ? bestSpacing({ ...box, x: box.x + dx }, bands.col, 'y', o) : null;
  if (spY) dy = spY.d;
  const moved = { ...box, x: box.x + dx, y: box.y + dy };
  // Draw against the bands at the RESULT, so a guide never points at a box the
  // snap just moved away from.
  const fin = snapBands(moved, refs, o.t, o.view);
  const lines = [
    ...(spX || !onX ? [] : alignLines(moved, [0, 1, 2], fin.all, o.rulers, 'x', o)),
    ...(spY || !onY ? [] : alignLines(moved, [0, 1, 2], fin.all, o.rulers, 'y', o)),
  ];
  const gaps = [...(spX ? spacingGaps(spX, moved, 'x', o) : []), ...(spY ? spacingGaps(spY, moved, 'y', o) : [])];
  return { dx, dy, guides: { lines, gaps } };
}

/** Which edges a resize handle moves: -1 = min edge, 1 = max edge, 0 = none. */
export function handleEdges(handle) {
  const h = String(handle || '');
  return { x: h.includes('e') ? 1 : h.includes('w') ? -1 : 0, y: h.includes('s') ? 1 : h.includes('n') ? -1 : 0 };
}

/**
 * Snap the EDGES a resize moves. `box` is the live (unsnapped) box; `handle`
 * is one of n s e w ne nw se sw. Returns the nearest candidate per moving axis
 * (`x` / `y`: `{ d, pos }` or null, d = the delta to add to that EDGE), so an
 * aspect-locked caller can pick one axis and derive the other. `axes: 'x'|'y'`
 * limits the search to one axis.
 */
/** @returns {{ x: SnapHit | null, y: SnapHit | null }} */
export function snapResize(box, handle, refs, options) {
  const o = opts(options);
  const e = handleEdges(handle);
  const axes = options && options.axes ? options.axes : 'xy';
  const bands = snapBands(box, refs, o.t, o.view);
  /** @type {{ x: SnapHit | null, y: SnapHit | null }} */
  const res = { x: null, y: null };
  if (e.x && axes.includes('x')) res.x = nearest(vals(box, 'x'), [e.x > 0 ? 2 : 0], bands.all, o.rulers, 'x', o);
  if (e.y && axes.includes('y')) res.y = nearest(vals(box, 'y'), [e.y > 0 ? 2 : 0], bands.all, o.rulers, 'y', o);
  return res;
}

/** Guide lines for the moving edges of a resized box that is already in place. */
/** @returns {SnapGuides} */
export function resizeLines(box, handle, refs, options) {
  const o = opts(options);
  const e = handleEdges(handle);
  const axes = options && options.axes ? options.axes : 'xy';
  const bands = snapBands(box, refs, o.t, o.view);
  const lines = [];
  if (e.x && axes.includes('x')) lines.push(...alignLines(box, [e.x > 0 ? 2 : 0], bands.all, o.rulers, 'x', o));
  if (e.y && axes.includes('y')) lines.push(...alignLines(box, [e.y > 0 ? 2 : 0], bands.all, o.rulers, 'y', o));
  return { lines, gaps: [] };
}

/** A box dragged by `handle` through (dx, dy), each moving edge stopping at
 *  `min` from its opposite edge. The one resize formula every caller shares.
 *  `centered` = ⌥ (Figma): the opposite edge mirrors the dragged one, so the
 *  box grows or shrinks about its centre. */
export function resizeRect(b, handle, dx, dy, min = 1, centered = false) {
  const e = handleEdges(handle);
  let x = b.x, y = b.y, w = b.w, h = b.h;
  if (centered) {
    if (e.x) { w = Math.max(min, b.w + 2 * e.x * dx); x = b.x + (b.w - w) / 2; }
    if (e.y) { h = Math.max(min, b.h + 2 * e.y * dy); y = b.y + (b.h - h) / 2; }
    return { x, y, w, h };
  }
  if (e.x > 0) w = Math.max(min, b.w + dx);
  if (e.x < 0) { w = Math.max(min, b.w - dx); x = b.x + b.w - w; }
  if (e.y > 0) h = Math.max(min, b.h + dy);
  if (e.y < 0) { h = Math.max(min, b.h - dy); y = b.y + b.h - h; }
  return { x, y, w, h };
}

/** Shift the MOVING edges of a box by (dx, dy), keeping `min` size. With
 *  `centered` the opposite edges move the other way (the centre holds). */
export function moveEdges(b, handle, dx, dy, min = 1, centered = false) {
  const e = handleEdges(handle);
  let x = b.x, y = b.y, w = b.w, h = b.h;
  if (centered) {
    if (dx && e.x) { const nw = Math.max(min, w + 2 * e.x * dx); x += (w - nw) / 2; w = nw; }
    if (dy && e.y) { const nh = Math.max(min, h + 2 * e.y * dy); y += (h - nh) / 2; h = nh; }
    return { x, y, w, h };
  }
  if (dx && e.x > 0) w = Math.max(min, w + dx);
  if (dx && e.x < 0) { const nx = Math.min(x + dx, x + w - min); w = x + w - nx; x = nx; }
  if (dy && e.y > 0) h = Math.max(min, h + dy);
  if (dy && e.y < 0) { const ny = Math.min(y + dy, y + h - min); h = y + h - ny; y = ny; }
  return { x, y, w, h };
}

/** Move each MOVING edge to `fn(edge)` (a grid, whole pixels): the snap every
 *  lattice shares. With `centered` the opposite edge mirrors it. */
export function edgesTo(b, handle, fn, min = 1, centered = false) {
  const e = handleEdges(handle);
  const R = b.x + b.w, B = b.y + b.h;
  const dx = e.x > 0 ? fn(R) - R : e.x < 0 ? fn(b.x) - b.x : 0;
  const dy = e.y > 0 ? fn(B) - B : e.y < 0 ? fn(b.y) - b.y : 0;
  return moveEdges(b, handle, dx, dy, min, centered);
}

/** Round the MOVING edges to whole pixels (Snap to pixel grid). */
export function pixelEdges(b, handle, min = 1, centered = false) {
  return edgesTo(b, handle, Math.round, min, centered);
}

// ------------------------------------------------------------------ crop ----
// ⌘-drag on an image edge CROPS (Figma): the CONTENT box, the whole picture, is
// frozen for the gesture and only the visible window moves over it, so the
// picture never shifts. `crop` = { l, t, r, b } insets from the window to the
// content box, in the node's own px. The video editor's media crop uses the
// same shape, which is why the helpers live here.

export function isCropped(c) { return !!(c && (c.l || c.t || c.r || c.b)); }

/** World content box of a window with crop insets. */
export function cropContent(win, crop) {
  const c = crop || {};
  const l = +c.l || 0, t = +c.t || 0, r = +c.r || 0, b = +c.b || 0;
  return { x: win.x - l, y: win.y - t, w: win.w + l + r, h: win.h + t + b };
}

/** Where an UNCROPPED picture paints inside its box: cover (slice) or contain
 *  (meet), centred. Unknown natural size = the box itself. */
export function fitRect(box, natW, natH, mode) {
  if (!(natW > 0 && natH > 0) || !(box.w > 0 && box.h > 0)) return { x: box.x, y: box.y, w: box.w, h: box.h };
  const s = mode === 'contain' ? Math.min(box.w / natW, box.h / natH) : Math.max(box.w / natW, box.h / natH);
  const w = natW * s, h = natH * s;
  return { x: box.x + (box.w - w) / 2, y: box.y + (box.h - h) / 2, w, h };
}

/** Limit the MOVING edges of a crop window to the content box. An edge that
 *  started outside the picture (a contain-fitted image) may stay where it was
 *  but not travel further out. */
export function clampToContent(win, start, content, handle, min = 1) {
  const e = handleEdges(handle);
  let L = win.x, T = win.y, R = win.x + win.w, B = win.y + win.h;
  if (e.x < 0) L = Math.max(Math.min(content.x, start.x), Math.min(L, R - min));
  if (e.x > 0) R = Math.min(Math.max(content.x + content.w, start.x + start.w), Math.max(R, L + min));
  if (e.y < 0) T = Math.max(Math.min(content.y, start.y), Math.min(T, B - min));
  if (e.y > 0) B = Math.min(Math.max(content.y + content.h, start.y + start.h), Math.max(B, T + min));
  return { x: L, y: T, w: R - L, h: B - T };
}

/** clampToContent for a ⌥ (centred) crop, where BOTH edges of each dragged
 *  axis move: each side stops at the picture on its own. */
export function clampBothToContent(win, start, content, handle, min = 1) {
  const e = handleEdges(handle);
  let r = win;
  if (e.x) { r = clampToContent(r, start, content, 'e', min); r = clampToContent(r, start, content, 'w', min); }
  if (e.y) { r = clampToContent(r, start, content, 's', min); r = clampToContent(r, start, content, 'n', min); }
  return r;
}

/** Crop insets of a window over a content box (null when nothing is hidden). */
export function insetsOf(win, content, prec = 100) {
  const r = (v) => Math.round(v * prec) / prec;
  const c = {
    l: r(win.x - content.x), t: r(win.y - content.y),
    r: r(content.x + content.w - (win.x + win.w)), b: r(content.y + content.h - (win.y + win.h)),
  };
  return isCropped(c) ? c : null;
}

// ---------------------------------------------------------------- point ----

/**
 * Snap ONE POINT: a pen click, a dragged path point, a dragged handle tip
 * (moved here from the vector editor's pen on 2026-09-18 so point editing in
 * both editors snaps, and the video pen snaps at all). In priority order:
 *  1. a POINT target (a path vertex, a box corner or centre, the draft's own
 *     points), because a point pins both coordinates and is what the eye was
 *     going for;
 *  2. the nearest point ON a curve (`onCurve`, supplied by the host);
 *  3. an AXIS: box edges and centres, then ruler guides; an axis nothing
 *     claimed falls back to the grid, else to whole pixels.
 * `shift` constrains to 0 / 45 / 90° from `from` instead; `free` (⌘ / Ctrl)
 * turns all of it off. `exclude` holds the vertex keys and box ids that must
 * not attract (what is being dragged, the path whose box is changing).
 * @param {{x:number, y:number}} p raw world point
 * @param {{boxes: Array<SnapRect & {id?: string}>, pts: Array<{x:number, y:number, key?: string, id?: string}>}} cands
 * @param {{zoom?: number, threshold?: number, free?: boolean, shift?: boolean, from?: {x:number, y:number} | null,
 *   own?: Array<{x:number, y:number}>, exclude?: Set<string> | null, objects?: boolean, edges?: boolean, centers?: boolean,
 *   rulers?: Array<{axis: 'x' | 'y', pos: number}>, grid?: number, pixel?: boolean,
 *   onCurve?: ((q: {x:number, y:number}) => ({x:number, y:number} | null)) | null}} [o]
 * @returns {{x:number, y:number, guides: SnapLine[], hit: {x:number, y:number, curve: boolean} | null}}
 */
export function snapPoint(p, cands, o = {}) {
  let x = p.x, y = p.y;
  if (o.shift && o.from) {
    const dx = x - o.from.x, dy = y - o.from.y;
    const a = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
    const L = Math.hypot(dx, dy);
    return { x: o.from.x + Math.cos(a) * L, y: o.from.y + Math.sin(a) * L, guides: [], hit: null };
  }
  if (o.free) return { x, y, guides: [], hit: null };
  const R = (o.threshold || SNAP_SCREEN_PX) / (o.zoom || 1);
  const ex = o.exclude || null;
  const objects = o.objects !== false;
  const boxes = (cands && cands.boxes) || [], pts = (cands && cands.pts) || [];
  /** @type {{x:number, y:number, d:number, curve?: boolean} | null} */
  let best = null;
  if (objects) {
    for (const q of pts) {
      if (ex && ((q.key && ex.has(q.key)) || (q.id && ex.has(q.id)))) continue;
      const d = Math.hypot(q.x - x, q.y - y);
      if (d <= R && (!best || d < best.d)) best = { x: q.x, y: q.y, d };
    }
    for (const q of o.own || []) { const d = Math.hypot(q.x - x, q.y - y); if (d <= R && (!best || d < best.d)) best = { x: q.x, y: q.y, d }; }
    if (!best && o.onCurve) {
      const c = o.onCurve({ x, y });
      if (c && Math.hypot(c.x - x, c.y - y) <= R) best = { x: c.x, y: c.y, d: 0, curve: true };
    }
  }
  if (best) return { x: best.x, y: best.y, guides: [], hit: { x: best.x, y: best.y, curve: !!best.curve } };
  /** @type {SnapLine[]} */
  const guides = [];
  /** @type {{d:number, pos:number, b?: SnapRect, full?: boolean} | null} */
  let bx = null;
  /** @type {{d:number, pos:number, b?: SnapRect, full?: boolean} | null} */
  let by = null;
  if (objects) {
    const edges = o.edges !== false, centers = o.centers !== false;
    for (const b of boxes) {
      if (ex && b.id && ex.has(b.id)) continue;
      const xs = [], ys = [];
      if (edges) { xs.push(b.x, b.x + b.w); ys.push(b.y, b.y + b.h); }
      if (centers) { xs.push(b.x + b.w / 2); ys.push(b.y + b.h / 2); }
      for (const v of xs) { const d = v - x; if (Math.abs(d) <= R && (!bx || Math.abs(d) < Math.abs(bx.d))) bx = { d, pos: v, b }; }
      for (const v of ys) { const d = v - y; if (Math.abs(d) <= R && (!by || Math.abs(d) < Math.abs(by.d))) by = { d, pos: v, b }; }
    }
  }
  for (const gd of o.rulers || []) {
    if (gd.axis === 'x') { const d = gd.pos - x; if (Math.abs(d) <= R && (!bx || Math.abs(d) < Math.abs(bx.d))) bx = { d, pos: gd.pos, full: true }; }
    else { const d = gd.pos - y; if (Math.abs(d) <= R && (!by || Math.abs(d) < Math.abs(by.d))) by = { d, pos: gd.pos, full: true }; }
  }
  // guide lines in the snapMove format (ruler hits run full length)
  if (bx) { x = bx.pos; guides.push(bx.full || !bx.b ? { axis: 'x', pos: bx.pos, full: true } : { axis: 'x', pos: bx.pos, x1: bx.pos, y1: Math.min(y, bx.b.y), x2: bx.pos, y2: Math.max(y, bx.b.y + bx.b.h) }); }
  if (by) { y = by.pos; guides.push(by.full || !by.b ? { axis: 'y', pos: by.pos, full: true } : { axis: 'y', pos: by.pos, x1: Math.min(x, by.b.x), y1: by.pos, x2: Math.max(x, by.b.x + by.b.w), y2: by.pos }); }
  if (o.grid && o.grid > 0) {
    if (!bx) x = Math.round(x / o.grid) * o.grid;
    if (!by) y = Math.round(y / o.grid) * o.grid;
  } else if (o.pixel !== false) {
    if (!bx) x = Math.round(x);
    if (!by) y = Math.round(y);
  }
  return { x, y, guides, hit: null };
}

// ------------------------------------------------------------ selection ----

/** Does a box TOUCH a rect (marquee): any overlap, edges included. Figma's
 *  drag-select picks every layer the marquee touches, not only the ones it
 *  swallows whole. */
export function rectTouches(b, m) {
  return b.x <= m.x + m.w && b.x + b.w >= m.x && b.y <= m.y + m.h && b.y + b.h >= m.y;
}

/** Does a box TOUCH a lasso polygon: a box corner inside the polygon, a
 *  polygon vertex inside the box, or an edge of one crossing an edge of the
 *  other. The lasso follows the marquee's touch rule. */
export function rectTouchesPolygon(b, poly) {
  if (!b || !poly || poly.length < 3) return false;
  const inPoly = (px, py) => {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const xi = poly[i].x, yi = poly[i].y, xj = poly[j].x, yj = poly[j].y;
      if ((yi > py) !== (yj > py) && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  };
  const corners = [[b.x, b.y], [b.x + b.w, b.y], [b.x + b.w, b.y + b.h], [b.x, b.y + b.h]];
  if (corners.some(([x, y]) => inPoly(x, y))) return true;
  if (poly.some((p) => p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h)) return true;
  const cross = (a, c, d, e) => {
    const o = (p, q, r) => Math.sign((q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x));
    return o(a, c, d) !== o(a, c, e) && o(d, e, a) !== o(d, e, c);
  };
  const edges = corners.map((c, i) => [{ x: c[0], y: c[1] }, { x: corners[(i + 1) % 4][0], y: corners[(i + 1) % 4][1] }]);
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    for (const [a, c] of edges) if (cross(a, c, poly[j], poly[i])) return true;
  }
  return false;
}

// -------------------------------------------------------------- measure ----

/**
 * ⌥-HOVER MEASURING (Figma): the distances between the selection box `s` and
 * the hovered box `t`, bounds to bounds.
 *  - apart on an axis: one line across the gap between the facing edges;
 *  - overlapping on BOTH axes (containment included, the "hover the parent
 *    frame" case): the offsets between matching edges, left to left, right to
 *    right, top to top, bottom to bottom;
 *  - apart on one axis only: just that gap (side by side reads as one number).
 * A gap line runs through the band the two boxes share, or level with the
 * selection's centre when they share none, and then a dashed extension runs
 * from the hovered box's nearest edge to the line so it visibly lands on it.
 * Returns `{ lines: [{ x1, y1, x2, y2, value }], dashes: [{ x1, y1, x2, y2 }],
 * target }`; zero-length measurements are dropped.
 */
export function measureBoxes(s, t) {
  const lines = [], dashes = [];
  if (!s || !t) return { lines, dashes, target: t || null };
  const sR = s.x + s.w, sB = s.y + s.h, tR = t.x + t.w, tB = t.y + t.h;
  const apartX = sR <= t.x || tR <= s.x;
  const apartY = sB <= t.y || tB <= s.y;
  const ovY = !apartY, ovX = !apartX;
  const midY = ovY ? (Math.max(s.y, t.y) + Math.min(sB, tB)) / 2 : s.y + s.h / 2;
  const midX = ovX ? (Math.max(s.x, t.x) + Math.min(sR, tR)) / 2 : s.x + s.w / 2;
  const push = (x1, y1, x2, y2) => {
    const value = Math.abs(x2 - x1) + Math.abs(y2 - y1);
    if (value > 1e-6) lines.push({ x1, y1, x2, y2, value });
  };
  if (apartX) {
    const a = sR <= t.x ? sR : tR, b = sR <= t.x ? t.x : s.x;
    push(a, midY, b, midY);
    if (!ovY) {
      const ex = sR <= t.x ? t.x : tR;
      dashes.push({ x1: ex, y1: midY < t.y ? t.y : tB, x2: ex, y2: midY });
    }
  }
  if (apartY) {
    const a = sB <= t.y ? sB : tB, b = sB <= t.y ? t.y : s.y;
    push(midX, a, midX, b);
    if (!ovX) {
      const ey = sB <= t.y ? t.y : tB;
      dashes.push({ x1: midX < t.x ? t.x : tR, y1: ey, x2: midX, y2: ey });
    }
  }
  if (ovX && ovY) {
    push(Math.min(s.x, t.x), midY, Math.max(s.x, t.x), midY);
    push(Math.min(sR, tR), midY, Math.max(sR, tR), midY);
    push(midX, Math.min(s.y, t.y), midX, Math.max(s.y, t.y));
    push(midX, Math.min(sB, tB), midX, Math.max(sB, tB));
  }
  return { lines, dashes, target: t };
}

// ------------------------------------------------------------- rendering ----

const fmtGap = (v) => (Math.abs(v - Math.round(v)) < 0.05 ? String(Math.round(v)) : v.toFixed(1));

/**
 * Draw a snap result in SCREEN space. `W2S` maps a world point to the overlay
 * svg's coordinates. Alignment lines are solid hairlines; equal-spacing gaps
 * are dimension markers (a line with end bars) carrying the gap value in a
 * pill. `color` stays each app's existing guide colour; `format(v)` lets the
 * vector editor print the gap in its display units.
 */
export function renderSnapGuides(html, guides, W2S, options = {}) {
  if (!guides || (!(guides.lines && guides.lines.length) && !(guides.gaps && guides.gaps.length))) return null;
  const col = options.color || '#FF4D8F';
  const fmt = options.format || fmtGap;
  const els = [];
  (guides.lines || []).forEach((ln, i) => {
    if (ln.full) {
      if (ln.axis === 'x') { const x = W2S({ x: ln.pos, y: 0 }).x; els.push(html`<line key=${'sgf' + i} x1=${x} y1="0" x2=${x} y2="100%" stroke=${col} stroke-width="1" shape-rendering="crispEdges" />`); }
      else { const y = W2S({ x: 0, y: ln.pos }).y; els.push(html`<line key=${'sgf' + i} x1="0" y1=${y} x2="100%" y2=${y} stroke=${col} stroke-width="1" shape-rendering="crispEdges" />`); }
      return;
    }
    const a = W2S({ x: ln.x1, y: ln.y1 }), b = W2S({ x: ln.x2, y: ln.y2 });
    els.push(html`<line key=${'sgl' + i} x1=${a.x} y1=${a.y} x2=${b.x} y2=${b.y} stroke=${col} stroke-width="1" shape-rendering="crispEdges" />`);
  });
  (guides.gaps || []).forEach((gp, i) => {
    const a = W2S({ x: gp.x1, y: gp.y1 }), b = W2S({ x: gp.x2, y: gp.y2 });
    const horiz = gp.axis === 'x';
    const BAR = 4;
    const label = fmt(gp.gap);
    const tw = label.length * 6.2 + 10;
    // a gap shorter on screen than its own label keeps the marker only: the
    // pill would sit on the object's corner handles (zoomed-out canvases)
    const showLabel = Math.hypot(b.x - a.x, b.y - a.y) >= Math.min(tw, 24);
    const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
    // the pill sits just below a horizontal gap / right of a vertical one
    const px = horiz ? mx - tw / 2 : mx + 6, py = horiz ? my + 6 : my - 8.5;
    els.push(html`<g key=${'sgg' + i}>
      <line x1=${a.x} y1=${a.y} x2=${b.x} y2=${b.y} stroke=${col} stroke-width="1" shape-rendering="crispEdges" />
      ${horiz
        ? html`<path d=${`M ${a.x} ${a.y - BAR} V ${a.y + BAR} M ${b.x} ${b.y - BAR} V ${b.y + BAR}`} stroke=${col} stroke-width="1" fill="none" shape-rendering="crispEdges" />`
        : html`<path d=${`M ${a.x - BAR} ${a.y} H ${a.x + BAR} M ${b.x - BAR} ${b.y} H ${b.x + BAR}`} stroke=${col} stroke-width="1" fill="none" shape-rendering="crispEdges" />`}
      ${showLabel ? html`<rect x=${px} y=${py} width=${tw} height="17" rx="4" fill=${col} />
      <text x=${px + tw / 2} y=${py + 12} text-anchor="middle" font-size="10.5" font-weight="600" fill="#fff" font-family="Inter, system-ui, sans-serif">${label}</text>` : null}
    </g>`);
  });
  return html`<g class="snap-guides" pointer-events="none" style=${{ pointerEvents: 'none' }}>${els}</g>`;
}

/**
 * Draw a measureBoxes result in SCREEN space: the hovered box outlined, solid
 * measurement lines with the distance in a pill at their middle, dashed
 * extensions. Figma's measure colour is a fixed red; `format(v)` lets the
 * vector editor print the value in its display units.
 */
export function renderMeasure(html, m, W2S, options = {}) {
  if (!m || !m.target) return null;
  const col = options.color || '#F24822';
  const fmt = options.format || fmtGap;
  const t = m.target;
  const a0 = W2S({ x: t.x, y: t.y }), b0 = W2S({ x: t.x + t.w, y: t.y + t.h });
  const els = [html`<rect key="mt" x=${a0.x} y=${a0.y} width=${Math.max(0, b0.x - a0.x)} height=${Math.max(0, b0.y - a0.y)} fill="none" stroke=${col} stroke-width="1" shape-rendering="crispEdges" />`];
  (m.dashes || []).forEach((d, i) => {
    const a = W2S({ x: d.x1, y: d.y1 }), b = W2S({ x: d.x2, y: d.y2 });
    els.push(html`<line key=${'md' + i} x1=${a.x} y1=${a.y} x2=${b.x} y2=${b.y} stroke=${col} stroke-width="1" stroke-dasharray="3 3" />`);
  });
  (m.lines || []).forEach((ln, i) => {
    const a = W2S({ x: ln.x1, y: ln.y1 }), b = W2S({ x: ln.x2, y: ln.y2 });
    const label = fmt(ln.value);
    const tw = label.length * 6.2 + 10;
    const horiz = Math.abs(b.y - a.y) < Math.abs(b.x - a.x);
    const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
    const px = horiz ? mx - tw / 2 : mx + 6, py = horiz ? my + 6 : my - 8.5;
    els.push(html`<g key=${'ml' + i}>
      <line x1=${a.x} y1=${a.y} x2=${b.x} y2=${b.y} stroke=${col} stroke-width="1" shape-rendering="crispEdges" />
      <rect x=${px} y=${py} width=${tw} height="17" rx="4" fill=${col} />
      <text x=${px + tw / 2} y=${py + 12} text-anchor="middle" font-size="10.5" font-weight="600" fill="#fff" font-family="Inter, system-ui, sans-serif">${label}</text>
    </g>`);
  });
  return html`<g class="measure-guides" pointer-events="none" style=${{ pointerEvents: 'none' }}>${els}</g>`;
}

/**
 * The PIXEL GRID (Figma): hairlines on every whole world pixel, drawn over the
 * content from PIXEL_GRID_MIN_ZOOM up and fading in toward 800% so the switch
 * on is not a jolt. Screen-space pattern whose period is one world pixel,
 * anchored at the pan offset. `id` must be unique within the document.
 */
export function renderPixelGrid(html, view, options = {}) {
  const z = view && view.zoom > 0 ? view.zoom : 1;
  if (z < PIXEL_GRID_MIN_ZOOM) return null;
  const id = options.id || 'px-grid';
  const color = options.color || 'rgba(128,128,128,0.32)';
  const alpha = Math.min(1, 0.5 + (z - PIXEL_GRID_MIN_ZOOM) / 8);
  const W = +options.width || 0, H = +options.height || 0;
  const panX = view.panX || 0, panY = view.panY || 0;
  // One path of hairlines, each placed on a whole device pixel. A pattern tile
  // at a FRACTIONAL zoom (412%, 437%) rasterises unevenly: every few cells a
  // line doubles up or vanishes. Needs the overlay size; without it (or on an
  // absurdly large one) the pattern below is the fallback.
  if (W > 0 && H > 0 && (W + H) / z < 4000) {
    let d = '';
    for (let k = Math.ceil(-panX / z), k1 = Math.floor((W - panX) / z); k <= k1; k++) d += `M${Math.round(k * z + panX) + 0.5} 0V${H}`;
    for (let k = Math.ceil(-panY / z), k1 = Math.floor((H - panY) / z); k <= k1; k++) d += `M0 ${Math.round(k * z + panY) + 0.5}H${W}`;
    return html`<g class="pixel-grid" pointer-events="none" style=${{ pointerEvents: 'none' }} opacity=${alpha}>
      <path d=${d} fill="none" stroke=${color} stroke-width="1" />
    </g>`;
  }
  const mod = (v) => ((v % z) + z) % z;
  const ox = mod(panX), oy = mod(panY);
  return html`<g class="pixel-grid" pointer-events="none" style=${{ pointerEvents: 'none' }} opacity=${alpha}>
    <defs><pattern id=${id} patternUnits="userSpaceOnUse" x=${ox} y=${oy} width=${z} height=${z}>
      <path d=${`M ${z} 0.5 H 0.5 V ${z}`} fill="none" stroke=${color} stroke-width="1" shape-rendering="crispEdges" />
    </pattern></defs>
    <rect x="0" y="0" width="100%" height="100%" fill=${`url(#${id})`} />
  </g>`;
}
