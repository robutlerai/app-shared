/**
 * Auto Layout solver — PURE functions only (no Yjs, no DOM): fully unit-
 * testable, and deterministic so every collaborating client computes the
 * SAME patches from the same document state (the engine's convergence
 * contract — see app.js layout effect).
 *
 * Model (Figma parity):
 *   frame.layout = { mode:'h'|'v', gap:number|'auto', pad:[t,r,b,l],
 *                    alignMain, alignCross: 'start'|'center'|'end',
 *                    wrap:bool (h only), gapRow:number }
 *   frame.sizeW / sizeH = 'hug'|'fixed'      — per-axis frame sizing
 *   child.growW / growH = 'fixed'|'fill'|N   — 'fill'/true == weight 1; a
 *                                              NUMBER is a flex ratio (2 vs 1
 *                                              splits leftover 2:1); 0/'fixed' off
 *   child.minW/maxW/minH/maxH = number       — clamp the solved size on that axis
 *   child.ignoreLayout  = true               — absolute within the frame
 *
 * Rules: fill is honored only when the frame's size on that axis is FIXED
 * (hug+fill → fill treated as fixed — Figma's resolution); gap:'auto' /
 * alignMain 'auto'|'evenly'|'around' distribute leftover main space and demote
 * fill-main; wrap is greedy row breaking; hug ignores ignoreLayout/hidden
 * children; an EMPTY layout frame keeps its size. min/max clamp every child.
 */

export const EPS = 0.01;
const round2 = (v) => Math.round(v * 100) / 100;

export function defaultLayout(partial = {}) {
  return {
    mode: 'v', gap: 10, pad: [10, 10, 10, 10],
    alignMain: 'start', alignCross: 'start',
    wrap: false, gapRow: 10,
    ...partial,
  };
}

/** Flow children of a layout frame: visible, non-edge, non-absolute — sorted
 *  by (order, id), the same tiebreak the scene tree uses. */
export function flowChildren(frameId, byId, kids) {
  const out = [];
  // `kids` (parent -> [childId], built once per solve) turns what was a scan of
  // the WHOLE document per frame per pass into a lookup. Without it a file with
  // many frames costs O(frames x nodes) on every edit.
  const ids = kids ? kids.get(frameId) : null;
  const push = (n) => {
    if (!n || n.type === 'edge' || n.visible === false || n.ignoreLayout) return;
    out.push(n);
  };
  if (ids) for (const id of ids) push(byId[id]);
  else for (const id in byId) { const n = byId[id]; if (n.parent === frameId) push(n); }
  out.sort((a, b) => (a.order || 0) - (b.order || 0) || (a.id < b.id ? -1 : 1));
  return out;
}

/** The ids under `roots` (each root plus its whole subtree) — the set a scoped
 *  solve or text reconcile is allowed to touch. */
export function scopeIds(byId, roots) {
  const kids = childIndex(byId);
  const out = [];
  const seen = new Set();
  const stack = [...roots];
  while (stack.length) {
    const id = stack.pop();
    if (seen.has(id) || !byId[id]) continue;
    seen.add(id); out.push(id);
    const cl = kids.get(id); if (cl) for (const c of cl) stack.push(c);
  }
  return out;
}

/** parent id -> child ids. Built from one pass and reused for the whole solve;
 *  child IDS rather than nodes, so the same index serves both the input map and
 *  the solver's working copies. */
export function childIndex(byId) {
  const kids = new Map();
  for (const id in byId) {
    const p = byId[id].parent ?? null;
    if (p == null) continue;
    const list = kids.get(p);
    if (list) list.push(id); else kids.set(p, [id]);
  }
  return kids;
}

// axis accessors: main/cross getters for 'h' vs 'v'
const AXES = {
  h: { mPos: 'x', mSize: 'w', cPos: 'y', cSize: 'h', padM: (p) => [p[3], p[1]], padC: (p) => [p[0], p[2]], growM: 'growW', growC: 'growH', sizeM: 'sizeW', sizeC: 'sizeH', minM: 'minW', maxM: 'maxW', minC: 'minH', maxC: 'maxH' },
  v: { mPos: 'y', mSize: 'h', cPos: 'x', cSize: 'w', padM: (p) => [p[0], p[2]], padC: (p) => [p[3], p[1]], growM: 'growH', growC: 'growW', sizeM: 'sizeH', sizeC: 'sizeW', minM: 'minH', maxM: 'maxH', minC: 'minW', maxC: 'maxW' },
};

/** Grow WEIGHT for a child on an axis: 'fill'/true == 1, a positive number is
 *  a flex ratio, anything else (0/'fixed'/undefined) == 0 (no grow). */
const growWeight = (v) => {
  if (v === 'fill' || v === true) return 1;
  const n = Number(v);
  return isFinite(n) && n > 0 ? n : 0;
};
/** Clamp `v` into [min, max] when those props are finite numbers. */
const clampSize = (v, mn, mx) => {
  let out = v;
  if (mn != null && isFinite(+mn)) out = Math.max(out, +mn);
  if (mx != null && isFinite(+mx)) out = Math.min(out, +mx);
  return Math.max(1, out);
};

/**
 * CONSTRAINTS — pin/stretch/center/scale for NON-flow children when their
 * frame resizes. Applied ONCE at the local edit source (inspector field, drag
 * handle, setTransform): deltas are not idempotent, so unlike the auto-layout
 * solver this must never run as a derived/observer pass on every peer.
 *
 * child.constraints = { h: 'left'|'right'|'both'|'center'|'scale',
 *                       v: 'top'|'bottom'|'both'|'center'|'scale' }
 * Missing/unknown → left/top (the pre-constraints behavior: child stays put).
 * Returns { id: {x?,y?,w?,h?} } patches for the children.
 */
export function constraintPatches(children, oldW, oldH, newW, newH) {
  const out = {};
  const dW = newW - oldW, dH = newH - oldH;
  if (!dW && !dH) return out;
  const sx = oldW > 0 ? newW / oldW : 1, sy = oldH > 0 ? newH / oldH : 1;
  for (const c of children || []) {
    const cn = c.constraints || {};
    const p = {};
    if (dW) {
      const h = cn.h || 'left';
      if (h === 'right') p.x = round2((c.x || 0) + dW);
      else if (h === 'both') p.w = round2(Math.max(1, (c.w || 0) + dW));
      else if (h === 'center') p.x = round2((c.x || 0) + dW / 2);
      else if (h === 'scale') { p.x = round2((c.x || 0) * sx); p.w = round2(Math.max(1, (c.w || 0) * sx)); }
    }
    if (dH) {
      const v = cn.v || 'top';
      if (v === 'bottom') p.y = round2((c.y || 0) + dH);
      else if (v === 'both') p.h = round2(Math.max(1, (c.h || 0) + dH));
      else if (v === 'center') p.y = round2((c.y || 0) + dH / 2);
      else if (v === 'scale') { p.y = round2((c.y || 0) * sy); p.h = round2(Math.max(1, (c.h || 0) * sy)); }
    }
    if (Object.keys(p).length) out[c.id] = p;
  }
  return out;
}

/**
 * Solve ONE frame. Returns fully-resolved local geometry:
 *   { w, h, children: { id: {x, y, w, h} } }
 * `children` is the ordered flow-children array (pass flowChildren output).
 */
export function solveFrame(frame, children) {
  const L = defaultLayout(frame.layout || {});
  const A = AXES[L.mode === 'h' ? 'h' : 'v'];
  const pad = Array.isArray(L.pad) && L.pad.length === 4 ? L.pad : [10, 10, 10, 10];
  const [pm0, pm1] = A.padM(pad);
  const [pc0, pc1] = A.padC(pad);
  const hugM = frame[A.sizeM] === 'hug';
  const hugC = frame[A.sizeC] === 'hug';
  const out = { w: frame.w, h: frame.h, children: {} };
  if (!children.length) return out; // empty frame: never collapse

  // gap:'auto' (space-between) and alignMain evenly|around distribute leftover
  // main-axis space themselves, so they own the leftover and demote fill-main.
  const distribute = L.gap === 'auto' ? 'between'
    : (L.alignMain === 'evenly' || L.alignMain === 'around') ? L.alignMain
    : (L.alignMain === 'auto') ? 'between' : null; // legacy alignMain:'auto' == between
  const spread = distribute != null;
  const gap = spread ? 0 : (Number(L.gap) || 0);
  // effective grow WEIGHT: honored only when the frame is FIXED on that axis and
  // no space-distribution owns the leftover. Cross-fill stretches to the row.
  // Main-axis fill weight reads the per-axis grow (growW/growH) OR the neutral
  // `growMain` a bare-number `grow:N` sets — so a bare number fills whichever
  // axis is THIS parent's main axis (flexbox flex-grow), never the cross axis.
  const fillWeightM = (c) => (!hugM && !spread) ? (growWeight(c[A.growM]) || growWeight(c.growMain)) : 0;
  const fillM = (c) => fillWeightM(c) > 0;
  const fillC = (c) => !hugC && growWeight(c[A.growC]) > 0;

  const wrap = L.mode === 'h' && L.wrap && !hugM;

  // ---- break into rows (single row unless wrapping) ----
  let rows;
  if (wrap) {
    const avail = frame[A.mSize] - pm0 - pm1;
    rows = [[]];
    let run = 0;
    for (const c of children) {
      const sz = c[A.mSize];
      const need = (rows[rows.length - 1].length ? run + gap : 0) + sz;
      if (rows[rows.length - 1].length && need > avail + EPS) { rows.push([c]); run = sz; }
      else { rows[rows.length - 1].push(c); run = need; }
    }
  } else {
    rows = [children];
  }

  // ---- per-row main sizes (WEIGHTED fill distribution + min/max), row cross
  // extents ----
  const gapRow = Number(L.gapRow) || 0;
  const rowSolved = rows.map((row) => {
    // WEIGHTED grow: leftover main space is split proportionally to each child's
    // grow weight ('fill'==1, or a numeric flex ratio). In wrap, rows break on
    // NATURAL sizes first, then each row's leftover feeds its own fills — so a
    // fill child stretches to finish out its row (the Figma behavior).
    const weightM = (c) => fillWeightM(c);
    const fills = row.filter((c) => weightM(c) > 0);
    const weightSum = fills.reduce((s, c) => s + weightM(c), 0);
    const fixedSum = row.reduce((s, c) => s + (weightM(c) > 0 ? 0 : clampSize(c[A.mSize], c[A.minM], c[A.maxM])), 0);
    const gapsTotal = gap * (row.length - 1);
    const availM = frame[A.mSize] - pm0 - pm1;
    const leftover = availM - fixedSum - gapsTotal;
    const perUnit = weightSum > 0 ? Math.max(1, leftover / weightSum) : 0;
    const mainSizes = row.map((c) =>
      weightM(c) > 0
        ? clampSize(perUnit * weightM(c), c[A.minM], c[A.maxM])
        : clampSize(c[A.mSize], c[A.minM], c[A.maxM]));
    const contentM = mainSizes.reduce((s, v) => s + v, 0) + gapsTotal;
    const rowCross = Math.max(...row.map((c) => c[A.cSize]));
    return { row, mainSizes, contentM, rowCross, fillsCount: fills.length };
  });

  // ---- frame size under hug ----
  const contentMmax = Math.max(...rowSolved.map((r) => r.contentM));
  const crossTotal = rowSolved.reduce((s, r) => s + r.rowCross, 0) + gapRow * (rowSolved.length - 1);
  const frameM = hugM ? pm0 + contentMmax + pm1 : frame[A.mSize];
  const frameC = hugC ? pc0 + crossTotal + pc1 : frame[A.cSize];
  out[A.mSize] = round2(frameM);
  out[A.cSize] = round2(frameC);

  // ---- place ----
  const availCrossAll = frameC - pc0 - pc1;
  let crossCursor = pc0;
  for (const R of rowSolved) {
    // row's cross extent: a single non-wrap row spans the full available cross
    const rowCrossExt = wrap ? R.rowCross : (hugC ? R.rowCross : availCrossAll);
    const availM = frameM - pm0 - pm1;
    const sizeSum = R.mainSizes.reduce((s, v) => s + v, 0);
    const freeM = availM - sizeSum; // leftover main space, gaps NOT yet applied
    const leftover = availM - R.contentM; // leftover after fixed gaps (align modes)
    let cursor = pm0;
    let spacing = gap;
    // SPACE-DISTRIBUTION modes own the leftover main space (no fills present):
    //   between = flush edges, gaps between only; evenly = equal gaps incl. ends;
    //   around  = half-gap at each end, full between (CSS space-around).
    if (spread && !R.fillsCount && R.row.length >= 1 && freeM > 0) {
      if (distribute === 'evenly') { const s = freeM / (R.row.length + 1); cursor += s; spacing = s; }
      else if (distribute === 'around') { const s = freeM / R.row.length; cursor += s / 2; spacing = s; }
      else spacing = R.row.length > 1 ? freeM / (R.row.length - 1) : 0; // between
    } else if (!R.fillsCount && leftover > 0) {
      cursor += L.alignMain === 'center' ? leftover / 2 : L.alignMain === 'end' ? leftover : 0;
    }
    // cumulative rounding on the main axis: sizes sum exactly
    let rawPos = cursor;
    R.row.forEach((c, i) => {
      const mSz = R.mainSizes[i];
      const p0 = round2(rawPos);
      const p1 = round2(rawPos + mSz);
      const g = { [A.mPos]: p0, [A.mSize]: round2(p1 - p0) };
      // cross — a fill-cross child stretches to the row, then min/max clamps it;
      // a fixed child keeps its size, likewise clamped.
      const stretch = fillC(c);
      const cSz = clampSize(stretch ? (wrap ? rowCrossExt : availCrossAll) : c[A.cSize], c[A.minC], c[A.maxC]);
      const free = rowCrossExt - cSz;
      const cOff = stretch ? 0 : (L.alignCross === 'center' ? free / 2 : L.alignCross === 'end' ? free : 0);
      g[A.cPos] = round2(crossCursor + Math.max(0, cOff));
      g[A.cSize] = round2(cSz);
      out.children[c.id] = { x: g.x, y: g.y, w: g.w, h: g.h };
      rawPos = rawPos + mSz + spacing;
    });
    crossCursor += rowCrossExt + gapRow;
  }
  return out;
}

const depthOf = (id, byId) => {
  let d = 0, cur = byId[id], seen = new Set();
  while (cur && cur.parent != null && !seen.has(cur.id)) { seen.add(cur.id); d++; cur = byId[cur.parent]; }
  return d;
};

/**
 * GROUP HUG: a group's box is ALWAYS the union of its children (Figma) —
 * recomputed here so moving/resizing a child re-hugs the group instead of
 * leaving a stale box. The group's origin shifts to the union's top-left and
 * every child compensates, so nothing moves in world space. Skipped for
 * rotated groups (bbox math would lie) and empty groups.
 */
function hugGroup(group, byId, kids) {
  if ((group.rotation || 0) % 360 !== 0) return false;
  // A ROTATED child contributes its rotated AABB (extents about its center),
  // so the hug tracks the VISUAL bounds — with the stored box it would
  // disconnect from the render the moment anything inside is rotated.
  const extent = (c) => {
    const r = (c.rotation || 0) % 360;
    if (!r) return { x0: c.x, y0: c.y, x1: c.x + c.w, y1: c.y + c.h };
    const th = r * Math.PI / 180, cos = Math.abs(Math.cos(th)), sin = Math.abs(Math.sin(th));
    const hw = (c.w * cos + c.h * sin) / 2, hh = (c.w * sin + c.h * cos) / 2;
    const cx = c.x + c.w / 2, cy = c.y + c.h / 2;
    return { x0: cx - hw, y0: cy - hh, x1: cx + hw, y1: cy + hh };
  };
  const kidIds = kids ? (kids.get(group.id) || []) : Object.keys(byId);
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, count = 0;
  for (const id of kidIds) {
    const c = byId[id];
    if (!c || c.parent !== group.id || c.type === 'edge') continue;
    count++;
    const e = extent(c);
    x0 = Math.min(x0, e.x0); y0 = Math.min(y0, e.y0);
    x1 = Math.max(x1, e.x1); y1 = Math.max(y1, e.y1);
  }
  if (!count || !isFinite(x0)) return false;
  const dx = round2(x0), dy = round2(y0);
  const w = round2(x1 - x0), h = round2(y1 - y0);
  if (Math.abs(dx) <= EPS && Math.abs(dy) <= EPS && Math.abs(w - group.w) <= EPS && Math.abs(h - group.h) <= EPS) return false;
  group.x = round2(group.x + dx); group.y = round2(group.y + dy);
  group.w = Math.max(1, w); group.h = Math.max(1, h);
  for (const id of kidIds) {
    const c = byId[id];
    if (!c || c.parent !== group.id || c.type === 'edge') continue;
    c.x = round2(c.x - dx); c.y = round2(c.y - dy);
  }
  return true;
}

/**
 * Solve every layout frame + every group (hug), deepest-first (inner hug
 * results feed outer frames in the same pass), iterated to a fixed point
 * (≤3 passes). Returns only the fields that actually changed (|Δ| > EPS).
 *
 * SCOPE. Layout only ever flows along `parent`: a frame reads its own children
 * and a hug propagates up its own ancestors. Nothing crosses between two
 * TOP-LEVEL trees. So a caller that knows which trees an edit touched can pass
 * `roots` and this solves, copies and diffs only those — the difference
 * between paying for the whole file on every pointermove and paying for the one
 * artboard under the cursor. Omit `roots` for the whole document (a structural
 * change, a reparent, or a first pass, where the affected set is not knowable).
 */
export function solveAll(byId, { roots = null } = {}) {
  const kids = childIndex(byId);
  // the ids in scope: each named root plus everything beneath it
  let scoped = null;
  if (roots && (roots.size || roots.length)) {
    scoped = [];
    const stack = [...roots];
    const seen = new Set();
    while (stack.length) {
      const id = stack.pop();
      if (seen.has(id) || !byId[id]) continue;
      seen.add(id); scoped.push(id);
      const cl = kids.get(id); if (cl) for (const c of cl) stack.push(c);
    }
  }
  // working copy (shallow per-node — we only touch geometry fields)
  const work = {};
  if (scoped) for (const id of scoped) work[id] = { ...byId[id], id };
  else for (const id in byId) work[id] = { ...byId[id], id };
  const frames = Object.keys(work)
    // any layout-bearing container solves like a frame — SHAPES with a
    // layout are containers too (a rect/ellipse button holding its label);
    // groups hug, text/edges never contain.
    .filter((id) => (work[id].layout && work[id].type !== 'group' && work[id].type !== 'edge' && work[id].type !== 'text') || work[id].type === 'group')
    .map((id) => ({ id, depth: depthOf(id, work) }))
    .sort((a, b) => b.depth - a.depth || (a.id < b.id ? -1 : 1));

  let passes = 0;
  for (; passes < 3; passes++) {
    let changed = false;
    for (const { id } of frames) {
      const f = work[id];
      if (f.type === 'group') { if (hugGroup(f, work, kids)) changed = true; continue; }
      const res = solveFrame(f, flowChildren(id, work, kids));
      if (Math.abs(res.w - f.w) > EPS) { f.w = res.w; changed = true; }
      if (Math.abs(res.h - f.h) > EPS) { f.h = res.h; changed = true; }
      for (const cid in res.children) {
        const c = work[cid], g = res.children[cid];
        for (const k of ['x', 'y', 'w', 'h']) {
          if (Math.abs(g[k] - c[k]) > EPS) { c[k] = g[k]; changed = true; }
        }
      }
    }
    if (!changed) break;
  }

  // diff vs input
  const patches = {};
  for (const id in work) {
    const a = byId[id], b = work[id];
    let p = null;
    for (const k of ['x', 'y', 'w', 'h']) {
      if (Math.abs((b[k] || 0) - (a[k] || 0)) > EPS) { (p = p || {})[k] = b[k]; }
    }
    if (p) patches[id] = p;
  }
  return { patches, passes: passes + 1 };
}

/**
 * Insertion slot for a frame-local point: where a dragged/dropped/new child
 * lands in the flow. Returns { index, order, indicator:{x1,y1,x2,y2} }
 * (indicator in frame-local coords). `orderBetweenFn` = scene's orderBetween.
 */
export function orderForPoint(frame, children, localPt, orderBetweenFn) {
  const L = defaultLayout(frame.layout || {});
  const A = AXES[L.mode === 'h' ? 'h' : 'v'];
  const p = localPt[A.mPos];
  let index = children.length;
  for (let i = 0; i < children.length; i++) {
    const c = children[i];
    if (p < c[A.mPos] + c[A.mSize] / 2) { index = i; break; }
  }
  const before = index > 0 ? children[index - 1] : null;
  const after = index < children.length ? children[index] : null;
  const order = orderBetweenFn(before ? before.order : null, after ? after.order : null);
  // indicator: a line in the gap at the insertion slot, spanning the cross axis
  const pad = Array.isArray(L.pad) && L.pad.length === 4 ? L.pad : [10, 10, 10, 10];
  const [pc0] = A.padC(pad);
  const mLine = after
    ? after[A.mPos] - 2
    : before ? before[A.mPos] + before[A.mSize] + 2 : A.padM(pad)[0];
  const c0 = before || after ? Math.min(...children.map((c) => c[A.cPos])) : pc0;
  const cExt = before || after ? Math.max(...children.map((c) => c[A.cPos] + c[A.cSize])) : pc0 + 40;
  const ind = L.mode === 'h'
    ? { x1: mLine, y1: c0, x2: mLine, y2: cExt }
    : { x1: c0, y1: mLine, x2: cExt, y2: mLine };
  return { index, order, indicator: ind };
}

/**
 * Infer a layout from the CURRENT arrangement (Shift+A): row vs stack from
 * the dominant spread of child centers, gap from the median edge distance.
 */
export function inferLayout(children) {
  if (children.length < 2) return defaultLayout({ mode: 'v' });
  const cx = children.map((c) => c.x + c.w / 2), cy = children.map((c) => c.y + c.h / 2);
  const spread = (vs) => Math.max(...vs) - Math.min(...vs);
  const mode = spread(cx) >= spread(cy) ? 'h' : 'v';
  const A = AXES[mode];
  const sorted = [...children].sort((a, b) => a[A.mPos] - b[A.mPos]);
  const gaps = [];
  for (let i = 1; i < sorted.length; i++) gaps.push(sorted[i][A.mPos] - (sorted[i - 1][A.mPos] + sorted[i - 1][A.mSize]));
  gaps.sort((a, b) => a - b);
  const median = gaps.length ? gaps[Math.floor(gaps.length / 2)] : 10;
  return defaultLayout({ mode, gap: Math.max(0, Math.round(median)) });
}
