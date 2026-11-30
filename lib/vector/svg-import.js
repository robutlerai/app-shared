/**
 * svg-import.js — SVG markup → editable scene-path specs.
 *
 * Paper.js does the heavy lifting: importSVG resolves CSS/presentation
 * styles, bakes transforms into coordinates, and expands shapes + arcs
 * into cubic beziers — exactly the anchor model scene `path` nodes use
 * ({x, y, inX, inY, outX, outY} with handles relative to the point).
 *
 * Mapping contract: a rasterized <img> maps the SVG VIEWBOX onto the
 * node box, so the converter must reproduce that exact mapping for the
 * swap to be pixel-stable. We strip width/height/viewBox before import
 * (so Paper applies NO root normalization of its own) and apply the
 * viewBox→target transform ourselves — deterministic on every input.
 *
 * Converted since 2026-07: gradients (full stops → linear/radial fills),
 * <text> (→ kind:'text' specs), rasters (→ kind:'image' specs). Still
 * skipped: clip masks (geometry-only).
 */

let paperPromise = null;
/** Lazy singleton Paper.js scope (headless — 1×1 canvas). Kept local so
 *  this module has zero imports (no cross-file cache-version coupling). */
function getPaper() {
  if (!paperPromise) {
    paperPromise = import('https://esm.sh/paper@0.12.18').then((m) => {
      const paper = m.default || m;
      const scope = new paper.PaperScope();
      scope.setup(new scope.Size(1, 1));
      return scope;
    });
  }
  return paperPromise;
}

const MAX_PATHS = 1500;
const RASTER_TIMEOUT_MS = 8000;

/**
 * Why an import produced nothing, in words a designer can act on, or null when
 * there is no specific reason to give.
 *
 * "Nothing happened" is unfixable from the outside, and the commonest cause has
 * an exact remedy: an Illustrator export that LINKS its images instead of
 * embedding them leaves a .svg that is only a pointer to files we were never
 * handed. Name them.
 */
export function emptyImportReason(skipped) {
  const sk = skipped || {};
  if (sk.linked) {
    const names = [...new Set(sk.linkedNames || [])].slice(0, 3).join(', ');
    const many = sk.linked > 1;
    return 'this file links its image' + (many ? 's' : '') + (names ? ' (' + names + ')' : '')
      + ' instead of including ' + (many ? 'them' : 'it') + ', so there is nothing to place. Re-export it with images embedded.';
  }
  if (sk.image) return 'the images in this file could not be read, and there is no other artwork in it.';
  if (sk.text) return 'this file contains only text, which imports as text nodes, and nothing was placeable.';
  return null;
}

/**
 * A clipped raster → a PNG carrying the clip in its ALPHA.
 *
 * THE FALLBACK, not the preference. With `masks: true` the clip comes across as
 * a real path node plus `mask` on the image, which stays editable and leaves the
 * photo whole; baking is for callers whose renderer has no node mask (the video
 * apps) and for a clip with no usable outline. Baked pixels cannot be reshaped
 * or released, and the un-clipped photo is gone.
 *
 * `visit` can intersect a clip with PATH children, but a Raster has no geometry
 * to intersect, so a clipped photo used to arrive as its full rectangle,
 * covering whatever it was cut out of. The clip outline and the raster's box are
 * both in the same (already baked) space, so the path only needs moving to the
 * image's origin and scaling to its pixel grid.
 *
 * Returns null when it cannot be done — a cross-origin image taints the canvas
 * and `toDataURL` throws — and the caller then reports the clip as dropped
 * rather than shipping a wrong picture silently.
 */
function bakeRasterClip(paper, item, clip) {
  try {
    if (typeof document === 'undefined' || typeof Path2D === 'undefined') return null;
    const b = item.bounds;
    const el = item.getElement ? item.getElement() : item.image;
    if (!el || !(b.width > 0) || !(b.height > 0)) return null;
    const pw = el.naturalWidth || el.width || Math.round(b.width);
    const ph = el.naturalHeight || el.height || Math.round(b.height);
    if (!(pw > 0) || !(ph > 0)) return null;
    const cl = clip.clone({ insert: false });
    cl.translate(new paper.Point(-b.x, -b.y));
    const d = cl.pathData;
    try { cl.remove(); } catch (_) {}
    if (!d) return null;
    const cv = document.createElement('canvas');
    cv.width = pw; cv.height = ph;
    const ctx = cv.getContext('2d');
    ctx.save();
    // clip in the raster's own pixel grid, then draw at 1:1 — the clip region is
    // fixed in canvas space once set, so resetting the transform is safe
    ctx.scale(pw / b.width, ph / b.height);
    ctx.clip(new Path2D(d), clip.clockwise === false ? 'evenodd' : 'nonzero');
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(el, 0, 0, pw, ph);
    ctx.restore();
    return cv.toDataURL('image/png');
  } catch (_) { return null; }
}

/**
 * Parse SVG text into flat path specs scaled to a target box.
 * Returns `{ specs, skipped, w, h }`; each spec is
 * `{ x, y, w, h, anchors, closed, d, fills, strokes, opacity, name }`
 * with x/y relative to the target box top-left, anchors local to (x,y).
 * Simple subpaths come back as editable `anchors`; compound paths
 * (holes) keep a localized `d` — same convention as pathops.booleanOp.
 */
export async function svgToPathSpecs(svgText, { targetW, targetH, masks = false } = {}) {
  const doc = new DOMParser().parseFromString(svgText, 'image/svg+xml');
  const svgEl = doc.documentElement;
  if (!svgEl || svgEl.nodeName.toLowerCase() !== 'svg') throw new Error('not an SVG document');

  // the frame a raster <img> would map onto the node box: viewBox if
  // present, else the width/height attributes, else content bounds
  const vbAttr = (svgEl.getAttribute('viewBox') || '').trim().split(/[\s,]+/).map(parseFloat);
  const vb = vbAttr.length === 4 && vbAttr.every(Number.isFinite) && vbAttr[2] > 0 && vbAttr[3] > 0
    ? { x: vbAttr[0], y: vbAttr[1], w: vbAttr[2], h: vbAttr[3] } : null;
  const attrSize = (a) => { const n = parseFloat(svgEl.getAttribute(a)); return Number.isFinite(n) && n > 0 ? n : null; };
  const attrW = attrSize('width'), attrH = attrSize('height');
  svgEl.removeAttribute('width'); svgEl.removeAttribute('height'); svgEl.removeAttribute('viewBox');
  // SVG spec: a rect with only rx (or only ry) mirrors it to the other
  // axis — Paper treats the missing one as 0 and squares those corners
  for (const r of doc.querySelectorAll('rect')) {
    const rx = r.getAttribute('rx'), ry = r.getAttribute('ry');
    if (rx != null && ry == null) r.setAttribute('ry', rx);
    else if (ry != null && rx == null) r.setAttribute('rx', ry);
  }
  // <use>/<symbol>: Paper's importSVG drops them, so EXPAND in the DOM first —
  // clone the referent inline wrapped in a <g> carrying the use's transform +
  // x/y offset. Bounded depth (nested uses) and count (stamp floods).
  for (let depth = 0; depth < 4; depth++) {
    const uses = [...doc.querySelectorAll('use')].slice(0, 400);
    if (!uses.length) break;
    for (const u of uses) {
      const href = u.getAttribute('href') || u.getAttribute('xlink:href') || '';
      const ref = /^#/.test(href) ? doc.getElementById(href.slice(1)) : null;
      if (!ref) { u.remove(); continue; }
      const g = doc.createElementNS('http://www.w3.org/2000/svg', 'g');
      const x = parseFloat(u.getAttribute('x')) || 0, y = parseFloat(u.getAttribute('y')) || 0;
      const tf = [u.getAttribute('transform'), (x || y) ? `translate(${x} ${y})` : null].filter(Boolean).join(' ');
      if (tf) g.setAttribute('transform', tf);
      for (const a of ['fill', 'stroke', 'stroke-width', 'opacity', 'style', 'class']) { const v = u.getAttribute(a); if (v != null) g.setAttribute(a, v); }
      if (ref.nodeName.toLowerCase() === 'symbol') {
        // a symbol renders like a group (viewBox mapping ignored — rare in art)
        for (const c of [...ref.childNodes]) g.appendChild(c.cloneNode(true));
      } else g.appendChild(ref.cloneNode(true));
      u.replaceWith(g);
    }
  }

  // MULTI-TSPAN <text> — the exact shape Illustrator/Inkscape exports write
  // for multi-line text — is Paper's weakest spot: it concatenates every
  // tspan into ONE PointText with no line breaks at position (0,0). Explode
  // LINE tspans (each with its own x/y/dy) into sibling <text> elements that
  // inherit the parent's attributes, so every line imports as a correctly
  // placed, correctly styled text node. Same-line STYLE-RUN tspans (no
  // position of their own) are left for Paper (content survives; the run
  // styling flattens to the parent's — an honest limit).
  for (const t of [...doc.querySelectorAll('text')]) {
    const spans = [...t.children].filter((c) => c.localName === 'tspan');
    if (!spans.length) continue;
    const positioned = spans.filter((s) => s.hasAttribute('x') || s.hasAttribute('y') || s.hasAttribute('dy'));
    const ownText = [...t.childNodes].some((n) => n.nodeType === 3 && n.nodeValue.trim());
    if (ownText || positioned.length !== spans.length) continue;
    let curY = parseFloat(t.getAttribute('y')) || 0;
    let curX = parseFloat(t.getAttribute('x')) || 0;
    for (const s of spans) {
      if (s.hasAttribute('y')) curY = parseFloat(s.getAttribute('y')) || 0;
      else if (s.hasAttribute('dy')) curY += parseFloat(s.getAttribute('dy')) || 0;
      if (s.hasAttribute('x')) curX = parseFloat(s.getAttribute('x')) || 0;
      const nt = doc.createElementNS('http://www.w3.org/2000/svg', 'text');
      for (const a of [...t.attributes]) nt.setAttribute(a.name, a.value);
      for (const a of [...s.attributes]) { if (a.name !== 'dy') nt.setAttribute(a.name, a.value); }
      nt.setAttribute('x', String(curX)); nt.setAttribute('y', String(curY));
      nt.textContent = s.textContent;
      t.parentNode.insertBefore(nt, t);
    }
    t.remove();
  }

  // TEXT META SIDE CHANNEL — everything Paper's importer drops on the floor:
  // same-line STYLE-RUN tspans (→ rich runs), the paragraph tags the PDF
  // importer writes (data-block/data-lh), and element-level italic. Collected
  // per <text> in document order and matched back to PointText items by
  // whitespace-stripped content (Paper visits in the same order; duplicate
  // strings consume entries in order).
  const textMeta = [];
  const normKey = (s) => String(s || '').replace(/\s+/g, '');
  const runStyleOf = (el, inh) => {
    const st9 = (el.getAttribute && (el.getAttribute('style') || '')) || '';
    const attr = (n2) => (el.getAttribute && el.getAttribute(n2)) || (st9.match(new RegExp(n2 + '\\s*:\\s*([^;]+)')) || [])[1] || null;
    const w9 = attr('font-weight');
    return {
      c: attr('fill') || inh.c || null,
      b: w9 ? (/bold/i.test(w9) || parseInt(w9, 10) >= 600) : inh.b,
      w: w9 && !isNaN(parseInt(w9, 10)) ? parseInt(w9, 10) : inh.w || null,
      i: /italic|oblique/i.test(attr('font-style') || '') || inh.i,
      u: /underline/.test(attr('text-decoration') || '') || inh.u,
      fs: parseFloat(attr('font-size')) || inh.fs || null,
      ff: attr('font-family') || inh.ff || null,
    };
  };
  for (const t of [...doc.querySelectorAll('text')]) {
    const base = runStyleOf(t, {});
    const kids = [...t.childNodes];
    const styleSpans = kids.filter((n2) => n2.nodeType === 1 && n2.localName === 'tspan');
    let runs = null;
    if (styleSpans.length) {
      // style-run tspans (position-carrying ones were exploded above)
      runs = [];
      const walk = (node, sty) => {
        for (const n2 of [...node.childNodes]) {
          if (n2.nodeType === 3) { if (n2.nodeValue) runs.push({ t: n2.nodeValue, ...sty }); }
          else if (n2.nodeType === 1 && n2.localName === 'tspan') walk(n2, runStyleOf(n2, sty));
        }
      };
      walk(t, base);
      if (!runs.some((r2) => r2.b || r2.i || r2.u || (r2.c && r2.c !== base.c) || (r2.fs && r2.fs !== base.fs) || (r2.ff && r2.ff !== base.ff))) runs = null;
    }
    textMeta.push({
      key: normKey(t.textContent),
      runs,
      italic: !!base.i,
      block: t.getAttribute('data-block') || null,
      lh: parseFloat(t.getAttribute('data-lh')) || null,
    });
  }
  const takeMeta = (content) => {
    const k = normKey(content);
    const i2 = textMeta.findIndex((m2) => m2.key === k);
    return i2 >= 0 ? textMeta.splice(i2, 1)[0] : null;
  };

  const paper = await getPaper();
  const root = paper.project.importSVG(new XMLSerializer().serializeToString(svgEl), { expandShapes: true, insert: false });
  if (!root) throw new Error('SVG import produced nothing');

  // RASTERS ARE POSITIONED LATE. Paper's SVG importer sets an <image>'s size
  // and top-left inside a `load` handler, so measuring straight after importSVG
  // gives every raster its NATURAL pixel size centred on the origin (a 1×1
  // sliver in the corner for a typical data URL), and the frame transform below
  // would land on a matrix Paper had not finished building.
  //
  // `raster.loaded` is NOT the signal: Paper emits `load` from a setTimeout even
  // when the image decoded immediately (a cached data URL), so a raster can read
  // as loaded while its importer handler is still queued. Yield a macrotask in
  // every case — ours is queued after Paper's, so its handler always wins.
  // importSVG's own `onLoad` does not help either: that fires when the SVG
  // SOURCE is parsed, not when the images are ready.
  const rasters = [];
  const findRasters = (it) => {
    if (!it) return;
    if (it.className === 'Raster') rasters.push(it);
    for (const c of (it.children || [])) findRasters(c);
  };
  findRasters(root);
  if (rasters.length) {
    await Promise.all(rasters.map((r) => new Promise((res) => {
      let done = false;
      const fin = () => { if (done) return; done = true; setTimeout(res, 0); };
      if (r.loaded) fin();
      else {
        r.on('load', fin); r.on('error', fin);
        setTimeout(fin, RASTER_TIMEOUT_MS); // a broken href must not hang the import
      }
    })));
  }

  const frame = vb
    || (attrW && attrH ? { x: 0, y: 0, w: attrW, h: attrH } : null)
    || { x: root.bounds.x, y: root.bounds.y, w: Math.max(root.bounds.width, 1e-6), h: Math.max(root.bounds.height, 1e-6) };
  const sx = targetW > 0 ? targetW / frame.w : 1;
  const sy = targetH > 0 ? targetH / frame.h : 1;
  root.translate(new paper.Point(-frame.x, -frame.y));
  root.scale(sx, sy, new paper.Point(0, 0));
  // Paper bakes transforms into GEOMETRY but never into strokeWidth —
  // scale strokes by hand so they keep their visual weight
  const strokeScale = (Math.abs(sx) + Math.abs(sy)) / 2;

  const specs = [];
  const skipped = { text: 0, image: 0, other: 0 };

  const colorOf = (c) => {
    if (!c) return null;
    try {
      if (c.type === 'gradient') {
        const st = c.gradient && c.gradient.stops && c.gradient.stops[0];
        const cc = st && st.color;
        return cc ? { css: cc.toCSS(true), alpha: cc.alpha == null ? 1 : cc.alpha } : null;
      }
      return { css: c.toCSS(true), alpha: c.alpha == null ? 1 : c.alpha };
    } catch (_) { return null; }
  };
  // FULL gradient mapping (stops, angle, radial center) — no more
  // first-stop flattening. Coordinates land as fractions of the item box.
  const gradFillOf = (c, item) => {
    try {
      const g = c.gradient;
      const b = item.bounds;
      const stops = (g.stops || []).map((st, i, arr) => ({
        offset: st.offset != null ? st.offset : (arr.length > 1 ? i / (arr.length - 1) : 0),
        color: st.color ? st.color.toCSS(true) : '#888888',
        opacity: st.color && st.color.alpha != null ? st.color.alpha : 1,
      }));
      if (stops.length < 2) return null;
      const o = c.origin, d9 = c.destination;
      if (g.radial) {
        const out = { type: 'radial', stops };
        if (o && b.width > 0 && b.height > 0) {
          out.cx = Math.max(0, Math.min(1, (o.x - b.x) / b.width));
          out.cy = Math.max(0, Math.min(1, (o.y - b.y) / b.height));
          if (d9) out.r = Math.max(0.01, Math.min(2, Math.hypot(d9.x - o.x, d9.y - o.y) / Math.max(b.width, b.height)));
        }
        return out;
      }
      const ang = o && d9 ? (Math.atan2(d9.y - o.y, d9.x - o.x) * 180 / Math.PI + 90) : 90;
      return { type: 'linear', angle: ((Math.round(ang) % 360) + 360) % 360, stops };
    } catch (_) { return null; }
  };
  const styleOf = (item) => {
    let fills = [];
    if (item.fillColor && item.fillColor.type === 'gradient') {
      const gf = gradFillOf(item.fillColor, item);
      if (gf) fills = [gf];
    }
    if (!fills.length) {
      const f = colorOf(item.fillColor);
      if (f) fills = [{ type: 'solid', color: f.css, opacity: f.alpha }];
    }
    const s = colorOf(item.strokeColor);
    return {
      fills,
      strokes: s ? [{ color: s.css, weight: Math.max(0.1, (item.strokeWidth || 1) * strokeScale) }] : [],
      opacity: item.opacity == null ? 1 : item.opacity,
    };
  };
  // A clip outline as a spec of its own, so it can be imported as a real node
  // and referenced as a mask. Unpainted on purpose (fills/strokes empty): a mask
  // shape is a silhouette, not artwork, and `emit` would have refused it for
  // exactly that reason — hence its own builder rather than reusing emit().
  let maskSeq = 0;
  const clipSpec = (clipItem) => {
    try {
      const b = clipItem.bounds;
      if (!(b.width > 0 || b.height > 0)) return null;
      const base = { name: 'Mask', x: b.x, y: b.y, w: Math.max(b.width, 0.01), h: Math.max(b.height, 0.01), fills: [], strokes: [], opacity: 1 };
      if (clipItem.className === 'CompoundPath') {
        const cl = clipItem.clone({ insert: false });
        cl.translate(new paper.Point(-b.x, -b.y));
        const d = cl.pathData;
        try { cl.remove(); } catch (_) {}
        return d ? { ...base, anchors: [], closed: true, d } : null;
      }
      if (clipItem.segments && clipItem.segments.length >= 2) {
        return { ...base, anchors: segsToAnchors(clipItem, b), closed: true, d: null };
      }
      return null;
    } catch (_) { return null; }
  };
  const segsToAnchors = (path, b) => path.segments.map((s) => ({
    x: s.point.x - b.x, y: s.point.y - b.y,
    inX: s.handleIn.x, inY: s.handleIn.y, outX: s.handleOut.x, outY: s.handleOut.y,
    type: (s.handleIn.isZero() && s.handleOut.isZero()) ? 'corner' : 'smooth',
  }));
  const emit = (item, geom) => {
    const st = styleOf(item);
    if (!st.fills.length && !st.strokes.length) return;
    const b = item.bounds;
    if (!(b.width > 0 || b.height > 0)) return;
    specs.push({
      x: b.x, y: b.y, w: Math.max(b.width, 0.01), h: Math.max(b.height, 0.01),
      name: item.name || null, ...st, ...geom(b),
    });
  };

  // CLIPPED GROUPS: a group whose first child is the clip mask used to drop
  // the mask and leak the full geometry (the top cause of "my file imported
  // wrong"). Now the clip is APPLIED: every path child is boolean-intersected
  // with the clip shape; non-path content (text, rasters) passes through
  // un-clipped and is counted.
  const clipApply = (clip, item) => {
    try {
      const c = item.intersect(clip, { insert: false });
      if (c && (c.segments ? c.segments.length >= 2 : (c.children || []).length)) return c;
      if (c) c.remove();
      return null; // fully outside the clip
    } catch (_) { return item; } // intersect failed → keep unclipped (best effort)
  };
  const visit = (item, clip) => {
    if (!item || item.visible === false || specs.length >= MAX_PATHS) return;
    if (item.clipMask) return; // clip geometry is not paint
    const cls = item.className;
    if (cls === 'Group' || cls === 'Layer') {
      const kids = item.children || [];
      const clipChild = kids.find((c) => c.clipMask && (c.className === 'Path' || c.className === 'CompoundPath' || c.className === 'Shape'));
      let clip9 = clip;
      if (clipChild) {
        let cp = clipChild.className === 'Shape' ? clipChild.toPath(false) : clipChild;
        clip9 = clip ? (() => { try { return clip.intersect(cp, { insert: false }); } catch (_) { return cp; } })() : cp;
      }
      kids.forEach((k) => visit(k, clip9));
      return;
    }
    if (clip && (cls === 'Path' || cls === 'CompoundPath')) {
      const clipped = clipApply(clip, item);
      if (!clipped) return;
      if (clipped !== item) { visit(clipped, null); try { clipped.remove(); } catch (_) {} return; }
      // fall through: intersect failed, emit unclipped
    } else if (clip && cls === 'PointText') {
      skipped.clipped = (skipped.clipped || 0) + 1; // passes through un-clipped
    } // a clipped Raster is handled in its own branch below: the clip is BAKED
    if (cls === 'Shape') { const p = item.toPath(false); if (p) { visit(p, clip); p.remove(); } return; }
    if (cls === 'PointText') {
      // ROTATED text: Paper keeps the transform on the item (text never bakes
      // into path data). Detect a similarity rotation, un-rotate about the
      // item's own centre to read the TRUE box, and carry the angle — the
      // node model rotates about the box centre, so placement round-trips.
      let rot9 = 0;
      try {
        const mtx = item.matrix;
        if (mtx && (Math.abs(mtx.b) > 0.001 || Math.abs(mtx.c) > 0.001)) {
          const a1 = Math.atan2(mtx.b, mtx.a), a2 = Math.atan2(-mtx.c, mtx.d);
          if (Math.abs(a1 - a2) < 0.03) { rot9 = Math.round(a1 * (180 / Math.PI) * 100) / 100; item.rotate(-rot9); }
        }
      } catch (_) {}
      const b = item.bounds;
      const f = colorOf(item.fillColor);
      const meta = takeMeta(item.content);
      // Paper's leading is absolute px — carry it as a ratio so multi-line
      // text keeps the SOURCE line rhythm instead of our 1.3 default.
      const lh9 = (meta && meta.lh) || (item.leading && item.fontSize ? Math.max(0.8, Math.min(3, item.leading / item.fontSize)) : null);
      const rich9 = meta && meta.runs
        ? meta.runs.map((r2) => ({
            t: r2.t,
            ...(r2.w ? { w: r2.w } : {}),
            ...(r2.b ? { b: 1 } : {}), ...(r2.i ? { i: 1 } : {}), ...(r2.u ? { u: 1 } : {}),
            ...(r2.c && (!f || r2.c !== f.css) ? { c: r2.c } : {}),
            ...(r2.fs && Math.abs(r2.fs - (item.fontSize || 16)) > 0.1 ? { fs: Math.max(2, r2.fs * strokeScale) } : {}),
            ...(r2.ff && r2.ff !== item.fontFamily ? { ff: r2.ff } : {}),
          }))
        : null;
      specs.push({
        kind: 'text', x: b.x, y: b.y, w: Math.max(b.width, 4), h: Math.max(b.height, 4),
        text: String(item.content || ''), fontSize: Math.max(4, (item.fontSize || 16) * strokeScale),
        fontFamily: item.fontFamily || null, fontWeight: /bold/i.test(String(item.fontWeight || '')) ? 700 : (parseInt(item.fontWeight, 10) || 400),
        ...(lh9 ? { lineHeight: Math.round(lh9 * 100) / 100 } : {}),
        ...(rot9 ? { rotation: rot9 } : {}),
        ...(rich9 ? { rich: rich9 } : {}),
        ...(meta && meta.italic ? { italic: true } : {}),
        ...(meta && meta.block ? { block: meta.block } : {}),
        color: f ? f.css : '#1f2430', name: item.name || null,
      });
      return;
    }
    if (cls === 'Raster') {
      // An unloaded raster has NO size and sits at the origin, so emitting one
      // would plant a 1×1 sliver in the corner of the import — count it instead.
      const b = item.bounds;
      let src9 = null;
      try { src9 = typeof item.source === 'string' ? item.source : item.toDataURL(); } catch (_) {}
      const embedded = !!src9 && /^data:image\//.test(src9);
      const remote = !!src9 && /^https:\/\//.test(src9);
      // An <image> pointing at a FILE BESIDE THE SVG ("waterx.png") is the most
      // common broken export: Illustrator's "Link" rather than "Embed". We only
      // ever receive the .svg itself, so those pixels are not here and never
      // will be. Record the NAME so the caller can say which file is missing —
      // an art layer that vanishes without a word is unfixable from the outside.
      if (!embedded && !remote) {
        skipped.linked = (skipped.linked || 0) + 1;
        try {
          const nm = String(src9 || '').split(/[?#]/)[0].split('/').pop();
          if (nm) (skipped.linkedNames = skipped.linkedNames || []).push(decodeURIComponent(nm));
        } catch (_) {}
        return;
      }
      if (item.loaded === false || !(b.width > 0 && b.height > 0)) { skipped.image++; return; }
      // A clipped raster used to pass through UNCLIPPED: a photo cropped to a
      // silhouette arrived as the whole rectangle, covering the art around it.
      //
      // Preferred repair is an EDITABLE one — the clip outline becomes a real
      // path node and the image carries `mask`, so the silhouette can be
      // reshaped or released afterwards and the photo stays whole. Only callers
      // whose renderer understands a node mask ask for it (`masks: true`);
      // everyone else gets the clip baked into the alpha, which looks right but
      // is final.
      const img9 = { kind: 'image', x: b.x, y: b.y, w: Math.max(b.width, 1), h: Math.max(b.height, 1), src: src9, name: item.name || null };
      if (clip) {
        const cs9 = masks ? clipSpec(clip) : null;
        if (cs9) {
          const key = 'mask' + (++maskSeq);
          cs9.maskKey = key;   // "I am the shape"
          img9.maskRef = key;  // "...that clips me"
          specs.push(cs9);     // under the content, per the mask convention
        } else {
          const baked = bakeRasterClip(paper, item, clip);
          if (baked) img9.src = baked;
          else skipped.clipped = (skipped.clipped || 0) + 1;
        }
      }
      specs.push(img9);
      return;
    }
    if (cls === 'Path') {
      if (item.segments && item.segments.length >= 2) {
        // SVG fill semantics auto-close a subpath, so an OPEN path that is
        // fill-only (a fill, no visible stroke) still paints its interior in
        // the browser — but our tessellator gives an open path zero area and
        // it renders invisible (the Robutler R glyph vanished). Close it so
        // the fill survives. A visible stroke means a deliberate open stroke
        // (arrow/line) and is left open.
        const s = styleOf(item);
        const fillOnlyOpen = !item.closed && s.fills.length && !s.strokes.length;
        emit(item, (b) => ({ anchors: segsToAnchors(item, b), closed: fillOnlyOpen ? true : !!item.closed, d: null }));
      }
      return;
    }
    if (cls === 'CompoundPath') {
      emit(item, (b) => {
        const cl = item.clone({ insert: false });
        cl.translate(new paper.Point(-b.x, -b.y));
        const d = cl.pathData;
        cl.remove();
        return { anchors: [], closed: true, d };
      });
      return;
    }
    skipped.other++;
  };
  visit(root);
  try { root.remove(); } catch (_) {}

  // PARAGRAPH RE-JOIN: line specs the PDF importer tagged as one block become
  // ONE multi-line text node (\n-joined, the block's own leading) instead of
  // a node per line — matching how the text was authored.
  const byBlock = new Map();
  for (const s9 of specs) { if (s9.kind === 'text' && s9.block) { const l9 = byBlock.get(s9.block) || []; l9.push(s9); byBlock.set(s9.block, l9); } }
  for (const [, group] of byBlock) {
    if (group.length < 2) continue;
    group.sort((a9, b9) => a9.y - b9.y);
    const first = group[0], last = group[group.length - 1];
    first.text = group.map((s9) => s9.text).join('\n');
    first.w = Math.max(...group.map((s9) => s9.w));
    first.h = Math.max(first.h, last.y + last.h - first.y);
    if (!first.lineHeight && group[1].lineHeight) first.lineHeight = group[1].lineHeight;
    for (let i9 = 1; i9 < group.length; i9++) { const at9 = specs.indexOf(group[i9]); if (at9 >= 0) specs.splice(at9, 1); }
  }
  for (const s9 of specs) delete s9.block;

  return { specs, skipped, w: frame.w * sx, h: frame.h * sy };
}
