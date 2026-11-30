/**
 * balloon-geom.js — a comic balloon as ONE closed outline.
 *
 * A balloon drawn as a body plus a separate tail is always two shapes glued
 * together: there is a seam where the outlines cross, the fill double-paints,
 * and moving the tail slides its mouth off the body. Unioning them by hand in
 * the editor gives the right answer, so this module computes that union
 * directly — the tail is SPLICED INTO the body's own contour, between the two
 * points where it meets it, and the result is a single closed path.
 *
 * Because it is a pure function of the node's fields, the outline is recomputed
 * whenever any of them changes: dragging the tail's tip re-splices the contour
 * live, and crossing the balloon's centre line flips the tail's hook without
 * any second copy of the geometry to hide.
 *
 *   node.balloon = { style, body: {x,y,w,h}, spread, curve, ...styleParams }
 *   node.tailX / node.tailY  — the tip, in fractions of the node's box
 *   node.tailOn              — false draws the body alone
 *
 * `body` is in fractions of the node's box too, and it sits in the TOP of that
 * box: the box covers the whole balloon, tail included, so the selection
 * frame, resize and the on-canvas handle all agree with what is painted.
 */

const TAU = Math.PI * 2;

/** Per-style defaults. `body` leaves room under the ellipse for the tail. */
export const BALLOON_STYLES = {
  oval:   { body: { x: 0, y: 0, w: 1, h: 0.77 }, spread: 0.40, curve: 0.22 },
  burst:  { body: { x: 0, y: 0, w: 1, h: 0.80 }, spread: 0.26, curve: 0, spikes: 14, jag: 0.26 },
  zigzag: { body: { x: 0, y: 0, w: 1, h: 0.80 }, spread: 0.26, curve: 0, teeth: 20, depth: 0.1 },
  // the breathing outline swells past its own ellipse, so the ellipse is inset
  // by the amplitude — otherwise the balloon spills out of its own box
  wobble: { body: { x: 0.03, y: 0.03, w: 0.94, h: 0.72 }, spread: 0.38, curve: 0.3, lobes: 7, amp: 0.06 },
};

const norm = (a) => { let v = a % TAU; if (v < 0) v += TAU; return v; };

/**
 * An elliptical arc from a0 to a1 (increasing) as anchors with real cubic
 * handles — four segments per turn, which is exact to within a fraction of a
 * pixel. Sampling it into a polygon instead is what makes a "smooth" balloon
 * show facets when you zoom in.
 */
function ellipseArc(cx, cy, rx, ry, a0, a1) {
  const span = a1 - a0;
  const n = Math.max(1, Math.ceil(Math.abs(span) / (Math.PI / 2)));
  const d = span / n;
  const k = (4 / 3) * Math.tan(d / 4);
  const out = [];
  for (let i = 0; i <= n; i++) {
    const a = a0 + d * i;
    const tx = -Math.sin(a) * rx * k, ty = Math.cos(a) * ry * k;
    out.push({
      x: cx + Math.cos(a) * rx, y: cy + Math.sin(a) * ry,
      inX: -tx, inY: -ty, outX: tx, outY: ty, type: 'smooth',
    });
  }
  return out;
}

/** Radius multiplier for the jagged / breathing styles, at a grid index. */
function kAt(style, P, i) {
  if (style === 'wobble') return 1 + Math.sin((-Math.PI / 2 + i * (TAU / gridN(style, P))) * (P.lobes || 7)) * (P.amp || 0.06);
  return i % 2 ? 1 - (style === 'burst' ? (P.jag || 0.26) : (P.depth || 0.1)) : 1;
}
function gridN(style, P) {
  if (style === 'wobble') return 120;
  return 2 * (style === 'burst' ? (P.spikes || 14) : (P.teeth || 20));
}
/** Exact multiplier at an arbitrary angle — used for the two points where the
 *  tail meets the body, which never land on the grid. */
function kExact(style, P, a) {
  if (style === 'wobble') return 1 + Math.sin(a * (P.lobes || 7)) * (P.amp || 0.06);
  return 1; // a spike's mouth sits on the outer envelope
}

/** Straight-segment samples of a jagged outline from a0 to a1 (increasing). */
function polyArc(style, P, cx, cy, rx, ry, a0, a1) {
  const N = gridN(style, P), step = TAU / N, base = -Math.PI / 2;
  const pt = (a, k) => ({ x: cx + Math.cos(a) * rx * k, y: cy + Math.sin(a) * ry * k });
  const out = [pt(a0, kExact(style, P, a0))];
  // grid indices strictly inside the arc
  const i0 = Math.ceil((a0 - base) / step + 1e-9);
  const i1 = Math.floor((a1 - base) / step - 1e-9);
  for (let i = i0; i <= i1; i++) out.push(pt(base + i * step, kAt(style, P, ((i % N) + N) % N)));
  out.push(pt(a1, kExact(style, P, a1)));
  return out;
}

/** The whole body contour, no tail. */
function fullBody(style, P, cx, cy, rx, ry) {
  if (style === 'oval') {
    const a = ellipseArc(cx, cy, rx, ry, -Math.PI / 2, -Math.PI / 2 + TAU);
    a.pop(); // the closing anchor duplicates the first
    return a;
  }
  const N = gridN(style, P), step = TAU / N, base = -Math.PI / 2, out = [];
  for (let i = 0; i < N; i++) {
    const a = base + i * step, k = kAt(style, P, i);
    out.push({ x: cx + Math.cos(a) * rx * k, y: cy + Math.sin(a) * ry * k });
  }
  return out;
}

/**
 * The balloon's outline as one closed anchor list, in the node's local
 * coordinates. Returns `[]` when the node carries no balloon.
 */
export function balloonOutline(node) {
  if (!node || !node.balloon) return [];
  const w = Math.max(1, +node.w || 1), h = Math.max(1, +node.h || 1);
  const B = node.balloon || {};
  const style = BALLOON_STYLES[B.style] ? B.style : 'oval';
  const D = BALLOON_STYLES[style];
  const P = { ...D, ...B };
  const bd = P.body || D.body;
  const bx = (+bd.x || 0) * w, by = (+bd.y || 0) * h;
  const bw = Math.max(1, (bd.w == null ? 1 : +bd.w) * w), bh = Math.max(1, (bd.h == null ? 1 : +bd.h) * h);
  const rx = bw / 2, ry = bh / 2, cx = bx + rx, cy = by + ry;

  const tip = { x: (node.tailX == null ? 0.24 : +node.tailX) * w, y: (node.tailY == null ? 1 : +node.tailY) * h };
  // A tip inside the body has no tail to draw — the two meeting points would
  // collapse onto each other and the splice would fold the contour inside out.
  const inside = ((tip.x - cx) / rx) ** 2 + ((tip.y - cy) / ry) ** 2 < 1.02;
  if (node.tailOn === false || inside) return fullBody(style, P, cx, cy, rx, ry);

  // Where the tail meets the body: symmetric about the direction of the tip,
  // measured in the ellipse's own normalised space so the mouth stays the same
  // width all the way round a non-circular balloon.
  const th = Math.atan2((tip.y - cy) / ry, (tip.x - cx) / rx);
  const sp = Math.max(0.08, Math.min(1.2, +P.spread || 0.4));
  const a0 = th + sp, a1 = th - sp + TAU;      // the LONG way round, so the
  const arc = style === 'oval'                  // mouth is the part left out
    ? ellipseArc(cx, cy, rx, ry, a0, a1)
    : polyArc(style, P, cx, cy, rx, ry, a0, a1);

  // The two edges of the tail, bent the same way so it reads as a hooked horn
  // rather than a triangle. The hook follows the side the tip is on, which is
  // what makes dragging the tip across the centre line flip the tail.
  const A = arc[0], Z = arc[arc.length - 1];
  const hook = (tip.x < cx ? 1 : -1) * Math.max(0, Math.min(1, +P.curve || 0));
  const T = { x: tip.x, y: tip.y, type: hook ? 'smooth' : 'corner' };
  if (hook) {
    const bend = (p, q) => {
      const dx = q.x - p.x, dy = q.y - p.y, L = Math.hypot(dx, dy) || 1;
      const nx = -dy / L, ny = dx / L;              // left normal of the chord
      const off = L * hook * 0.34;
      p.outX = dx * 0.34 + nx * off; p.outY = dy * 0.34 + ny * off;
      q.inX = -dx * 0.34 + nx * off; q.inY = -dy * 0.34 + ny * off;
    };
    bend(Z, T);   // body → tip
    bend(T, A);   // tip → body
  } else {
    Z.outX = Z.outY = 0; A.inX = A.inY = 0;
  }
  arc.push(T);
  return arc;
}

/** True when this node draws itself from balloon parameters. */
export const isBalloon = (n) => !!(n && n.balloon && n.type === 'path');

/** Fields a rule / an instance may drive on a balloon. */
export const BALLOON_FIELDS = ['tailX', 'tailY', 'tailOn'];
