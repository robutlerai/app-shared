/**
 * pdf-import.js — .ai / .pdf → editable vector paths.
 *
 * Every .ai since Illustrator 9 IS a PDF (when saved with "Create PDF
 * Compatible File"), so one importer unlocks both. pdf.js (Apache-2.0 — the
 * only permissive engine; every off-the-shelf PDF→SVG path is AGPL) parses
 * the file and hands us the page OPERATOR LIST; a small graphics-state
 * machine walks it (CTM, save/restore, colors, clip, alpha) and emits plain
 * SVG paths, which flow through the app's EXISTING svg-import pipeline
 * (svgToPathSpecs) — imported art is ordinary editable geometry.
 *
 * THE SHAPE OF REAL FILES: a gradient-filled shape is almost never a filled
 * path. Illustrator (and Acrobat, and Inkscape) writes it as the shape used
 * as a CLIPPING path followed by `sh` — `W n … sh`. A walker that only
 * understands `f`/`S` therefore drops the entire illustration and keeps the
 * handful of flat-filled scraps, which is exactly the "I imported a 1000px
 * artwork and got one tiny element" bug. So: clips are tracked as graphics
 * state, and `sh` is realized as the current clip outline filled with the
 * shading's gradient. Shadings used as a fill COLOUR (`scn` over a Pattern
 * colour space) get the same treatment on the painted path.
 *
 * Runs in a BLOB WORKER like image-trace.js: parsing is seconds of work on
 * big files. pdf.js normally spawns its own worker; importScripts'ing the
 * pdf.worker build into the SAME scope makes its fake-worker path find
 * `globalThis.pdfjsWorker` and run inline — no nested cross-origin Worker.
 *
 * CSP fit (static widget baseline): the worker is `blob:` (worker-src
 * 'self' blob:) and importScripts pulls the legacy UMD builds from jsdelivr
 * under `script-src … https:` — the exact pattern image-trace.js ships.
 *
 * Embedded RASTERS come across too. pdf.js hands the decoded pixels down the
 * same object channel as the shadings (even in operator-list mode, so no page
 * render is needed); they are re-encoded and placed as `<image>`, which
 * svg-import already turns into image nodes. An image XObject is drawn into
 * the UNIT SQUARE through the CTM with its own y axis reversed, so placement
 * is `ctm ∘ [1/w 0 0 -1/h 0 1]` — no guessing at scale. A photo cropped to a
 * shape (`W n` + `Do`) has that clip BAKED INTO ITS ALPHA, because the scene
 * has no arbitrary-path mask and an unclipped photo would cover the art it was
 * cut out of.
 *
 * Honest limits (reported, never silent): text runs are counted and skipped;
 * stencil masks (`paintImageMaskXObject` — bilevel scans, knockout art) are
 * counted, not drawn; mesh shadings (Illustrator freeform gradients, PDF types
 * 4-7) have no SVG equivalent and flatten to their mean colour; clips bound
 * `sh` but are NOT applied to ordinary filled paths, so art relying on a clip
 * to hide overhang can bleed; blend modes and soft masks are dropped (constant
 * alpha is kept); hidden optional-content layers import as visible. Pre-v9 .ai
 * is PostScript and a .ai saved without PDF compatibility has no PDF content —
 * both throw with a plain message.
 */

const PDF_URL = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/legacy/build/pdf.min.js';
const PDF_WORKER_URL = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/legacy/build/pdf.worker.min.js';
const MAX_PAGES = 3;
const MAX_ELS = 1500; // svg-import caps at MAX_PATHS anyway; stop the walk early
// A raster past this is downscaled, never dropped: a 300-dpi scan runs ~8 MP a
// page and its base64 would be tens of megabytes living in the CRDT doc.
const MAX_IMG_PX = 4e6;

/**
 * pdf.js image data → RGBA pixels, or null if the shape is not one we know.
 * `kind` is its ImageKind enum: 1 = GRAYSCALE_1BPP (packed bits, SET = white,
 * each ROW padded to a whole byte), 2 = RGB_24BPP, 3 = RGBA_32BPP. An image
 * carrying a soft mask already arrives as RGBA with the mask composited into
 * alpha, so there is nothing further to apply.
 */
export function imageRgba(img) {
  if (!img) return null;
  const w = img.width | 0, h = img.height | 0;
  const src = img.data;
  if (!(w > 0) || !(h > 0) || !src || !src.length) return null;
  const n = w * h;
  const out = new Uint8ClampedArray(n * 4);
  if (img.kind === 3 || (!img.kind && src.length >= n * 4)) {
    out.set(src.subarray ? src.subarray(0, n * 4) : src.slice(0, n * 4));
  } else if (img.kind === 2 || (!img.kind && src.length >= n * 3)) {
    for (let i = 0, j = 0; i < n; i++, j += 3) {
      out[i * 4] = src[j]; out[i * 4 + 1] = src[j + 1]; out[i * 4 + 2] = src[j + 2]; out[i * 4 + 3] = 255;
    }
  } else if (img.kind === 1) {
    const stride = (w + 7) >> 3;
    if (src.length < stride * h) return null;
    for (let y = 0; y < h; y++) {
      const row = y * stride;
      for (let x = 0; x < w; x++) {
        const v = ((src[row + (x >> 3)] >> (7 - (x & 7))) & 1) ? 255 : 0;
        const o = (y * w + x) * 4;
        out[o] = v; out[o + 1] = v; out[o + 2] = v; out[o + 3] = 255;
      }
    }
  } else return null;
  return { w, h, rgba: out };
}

/**
 * A pdf.js image → a data URL, downscaled past MAX_IMG_PX.
 *
 * TWO INPUT SHAPES, and assuming either one alone means importing nothing:
 * where the environment has OffscreenCanvas (any browser — including the blob
 * worker this runs in) pdf.js decodes to an `ImageBitmap` and leaves `data`
 * NULL; where it does not (Node, and for inline images and masks) it hands over
 * raw `{kind, data}` pixels.
 *
 * A fully opaque image goes to JPEG and anything with alpha to PNG: on a photo
 * page that is the difference between a 200 KB import and a 6 MB one, and art
 * that needs transparency still keeps it.
 */
async function encodeImageData(img, clip) {
  if (!img || typeof OffscreenCanvas === 'undefined') return null;
  let sw = 0, sh = 0, paint = null;
  if (img.bitmap) {
    sw = img.bitmap.width || (img.width | 0);
    sh = img.bitmap.height || (img.height | 0);
    paint = (cv) => { cv.getContext('2d').drawImage(img.bitmap, 0, 0, cv.width, cv.height); };
  } else {
    const px = imageRgba(img);
    if (!px || typeof ImageData === 'undefined') return null;
    sw = px.w; sh = px.h;
    paint = (cv) => {
      const full = new OffscreenCanvas(px.w, px.h);
      full.getContext('2d').putImageData(new ImageData(px.rgba, px.w, px.h), 0, 0);
      cv.getContext('2d').drawImage(full, 0, 0, cv.width, cv.height);
    };
  }
  if (!(sw > 0) || !(sh > 0)) return null;
  let tw = sw, th = sh;
  if (sw * sh > MAX_IMG_PX) {
    const s = Math.sqrt(MAX_IMG_PX / (sw * sh));
    tw = Math.max(1, Math.round(sw * s)); th = Math.max(1, Math.round(sh * s));
  }
  const cv = new OffscreenCanvas(tw, th);
  const ctx = cv.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  // A CLIPPED image (the usual way a photo is cropped to a shape) has to carry
  // that shape in its ALPHA: the scene has no arbitrary-path mask, and leaving
  // the clip off paints the photo over everything drawn before it. The clip
  // outline is in device space, so it comes back to pixels through the inverse
  // of the placement matrix; the clip region is fixed in canvas space once set,
  // so the transform can be reset before drawing.
  let clipped = false;
  if (clip && clip.inv && typeof Path2D !== 'undefined') {
    try {
      ctx.save();
      ctx.setTransform(tw / sw, 0, 0, th / sh, 0, 0);
      ctx.transform(clip.inv[0], clip.inv[1], clip.inv[2], clip.inv[3], clip.inv[4], clip.inv[5]);
      ctx.clip(new Path2D(clip.d), clip.rule === 'evenodd' ? 'evenodd' : 'nonzero');
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      paint(cv);
      ctx.restore();
      clipped = true;
    } catch (_) { ctx.restore(); clipped = false; }
  }
  if (!clipped) paint(cv);
  let opaque = true, anyPaint = false;
  try {
    const d = ctx.getImageData(0, 0, tw, th).data;
    for (let i = 3; i < d.length; i += 4) {
      if (d[i] !== 255) opaque = false; else anyPaint = true;
      if (d[i] !== 0) anyPaint = true;
      if (!opaque && anyPaint) break;
    }
  } catch (_) { opaque = false; anyPaint = true; } // unreadable → assume alpha
  // A clip that cut everything away means we misread it — an invisible image is
  // a worse answer than an unclipped one, so fall back rather than ship blank.
  if (clipped && !anyPaint) {
    ctx.clearRect(0, 0, tw, th);
    paint(cv);
    opaque = false;
  }
  const blob = await cv.convertToBlob(opaque ? { type: 'image/jpeg', quality: 0.85 } : { type: 'image/png' });
  const u8 = new Uint8Array(await blob.arrayBuffer());
  // chunked, not `Uint8Array.from(str, fn)`: that allocates a JS string per
  // byte and is a measured memory bomb on multi-megabyte inputs
  let s = '';
  for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
  return 'data:' + (blob.type || 'image/png') + ';base64,' + btoa(s);
}

/**
 * One page's operator list → SVG markup, in device (viewport) coordinates.
 * Exported and fully self-contained so it can be unit-tested against a
 * synthetic op list AND stringified into the worker blob below — the tests
 * exercise the exact bytes that ship.
 *
 * `vp` needs { transform, width, height }; `OPS` is pdf.js's runtime opcode
 * table (the token numbering differs across versions — compare, never
 * hardcode); `resolveObj(id)` looks a shading IR or image up by the cache key
 * pdf.js puts in the operator list (see irOf); `encodeImage` overrides the
 * pixels→data-URL step (the default needs OffscreenCanvas, so tests inject a
 * stub). Returns { svg, w, h, els, text, images, meshes, shadings, truncated }.
 */
export async function pageToSvg(vp, opList, OPS, resolveObj, encodeImage) {
  const r2 = (v) => Math.round(v * 100) / 100;
  const c01 = (v) => Math.max(0, Math.min(1, v));
  const mul = (a, b) => [
    a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1],
    a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3],
    a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5],
  ];
  const ap = (m, x, y) => ({ x: m[0] * x + m[2] * y + m[4], y: m[1] * x + m[3] * y + m[5] });
  const scaleOf = (m) => Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) || 1;
  const hex = (r, g, b) => '#' + [r, g, b].map((v) => ('0' + Math.max(0, Math.min(255, Math.round(v))).toString(16)).slice(-2)).join('');
  const m6 = (v) => (v && v.length === 6 ? Array.prototype.slice.call(v) : null);
  // Paper's SVG importer has NO `fill-opacity` / `stop-opacity` in its
  // attribute table, so constant alpha MUST ride inside the colour itself or
  // it is silently dropped. Paper's Color parser accepts rgba().
  const withA = (css, a) => {
    // pdf.js pads a non-extended shading with 'transparent' stops. Paper reads
    // named colours through a canvas pixel and DROPS their alpha, which would
    // turn those into black — spell the transparency out.
    if (css === 'transparent') return 'rgba(0,0,0,0)';
    if (!(a < 1)) return css || '#000000';
    const s = String(css == null ? '#000000' : css);
    let r = 0, g = 0, b = 0, m;
    if ((m = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(s))) {
      r = parseInt(m[1] + m[1], 16); g = parseInt(m[2] + m[2], 16); b = parseInt(m[3] + m[3], 16);
    } else if ((m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(s))) {
      r = parseInt(m[1], 16); g = parseInt(m[2], 16); b = parseInt(m[3], 16);
    } else if ((m = /^rgba?\(([^)]+)\)/i.exec(s))) {
      const p = s.slice(m[0].indexOf('(') + 1).split(/[,\s/]+/).map(Number);
      r = p[0] | 0; g = p[1] | 0; b = p[2] | 0;
    } else return s;
    return 'rgba(' + r + ',' + g + ',' + b + ',' + (Math.round(c01(a) * 1000) / 1000) + ')';
  };

  const mkState = () => ({
    ctm: Array.prototype.slice.call(vp.transform), fill: '#000000', stroke: '#000000', lw: 1,
    fillA: 1, strokeA: 1, groupA: 1, clip: null, fillGrad: null, strokeGrad: null,
  });
  let st = mkState();
  const stack = [];
  const gSave = () => stack.push(Object.assign({}, st, { ctm: st.ctm.slice() }));
  const gRestore = () => { const p = stack.pop(); if (p) st = p; };

  let path = []; // [{c:'M'|'L',x,y} | {c:'C',x1,y1,x2,y2,x,y} | {c:'Z'}]
  let cx = 0, cy = 0; // current point during construction
  let pendingClip = null; // 'nonzero' | 'evenodd' — set by W/W*, applied at the paint op
  const els = [];
  const defs = [];
  let gseq = 0;
  let text = 0, images = 0, meshes = 0, shadings = 0, truncated = false;
  // TEXT state — just enough of the Tm/Tlm machinery to know WHERE each show
  // op starts and what fill it paints with. The glyphs themselves come from
  // pdf.js getTextContent (reliable unicode + run merging); these runs exist
  // so the caller can zip a COLOUR onto each of its items by position — the
  // one thing getTextContent does not carry.
  let tm = [1, 0, 0, 1, 0, 0], tlm = [1, 0, 0, 1, 0, 0], leading = 0;
  const textRuns = [];

  const dOf = (m) => {
    let d = '';
    let hasMove = false;
    for (const c of path) {
      if (c.c === 'M') { const p = ap(m, c.x, c.y); d += 'M' + r2(p.x) + ' ' + r2(p.y); hasMove = true; }
      else if (c.c === 'L') { const p = ap(m, c.x, c.y); d += 'L' + r2(p.x) + ' ' + r2(p.y); }
      else if (c.c === 'C') {
        const p1 = ap(m, c.x1, c.y1), p2 = ap(m, c.x2, c.y2), p = ap(m, c.x, c.y);
        d += 'C' + r2(p1.x) + ' ' + r2(p1.y) + ' ' + r2(p2.x) + ' ' + r2(p2.y) + ' ' + r2(p.x) + ' ' + r2(p.y);
      } else d += 'Z';
    }
    return hasMove ? d : '';
  };

  const base = () => Array.prototype.slice.call(vp.transform);
  const isShadingIR = (ir) => Array.isArray(ir) && (ir[0] === 'RadialAxial' || ir[0] === 'Mesh');
  // pdf.js does NOT put the shading itself in the operator list: it sends the
  // IR down its object channel and passes the cache key (`pattern_p0_1`), so
  // an importer that reads args[0] as the shading sees a string and silently
  // drops every gradient. `resolveObj` is that lookup; an inline IR is still
  // accepted so a future build that passes one keeps working.
  const irOf = (v) => (typeof v === 'string' ? (resolveObj ? resolveObj(v) : null) : v);
  // A shading used as a fill COLOUR lives in pattern space — the pattern's own
  // /Matrix times the page's base transform, NOT the CTM at fill time.
  const shadingArg = (a) => {
    if (a[0] === 'Shading') { const ir = irOf(a[1]); return isShadingIR(ir) ? { ir, m: mul(base(), m6(a[2]) || [1, 0, 0, 1, 0, 0]) } : null; }
    const ir = irOf(a[0]);
    return isShadingIR(ir) ? { ir, m: base() } : null;
  };

  /** pdf.js shading IR + the matrix its coordinates live in → an SVG paint
   *  string (a url(#…) gradient, or a flat colour for meshes). */
  const gradPaint = (ir, m, alpha) => {
    if (!Array.isArray(ir)) return null;
    if (ir[0] === 'RadialAxial') {
      const type = ir[1], cs = ir[3];
      let p0 = ir[4], p1 = ir[5], r0 = +ir[6] || 0, r1 = +ir[7] || 0;
      if (!Array.isArray(cs) || cs.length < 2 || !p0 || !p1) return null;
      let a = ap(m, p0[0], p0[1]), b = ap(m, p1[0], p1[1]);
      let stops = cs;
      // SVG's radialGradient has ONE circle plus a focal point, so the larger
      // PDF circle must be the outer one; swap (and mirror the stops) if the
      // shading was authored inside-out.
      if (type === 'radial' && r0 > r1) {
        const t = a; a = b; b = t;
        const tr = r0; r0 = r1; r1 = tr;
        stops = cs.slice().reverse().map((s) => [1 - c01(+s[0]), s[1]]);
      }
      const body = stops.map((s) => '<stop offset="' + r2(c01(+s[0])) + '" stop-color="' + withA(s[1], alpha) + '"/>').join('');
      if (!body) return null;
      const id = 'pg' + (++gseq);
      if (type === 'radial') {
        defs.push('<radialGradient id="' + id + '" gradientUnits="userSpaceOnUse" cx="' + r2(b.x) + '" cy="' + r2(b.y)
          + '" r="' + r2(Math.max(0.01, r1 * scaleOf(m))) + '" fx="' + r2(a.x) + '" fy="' + r2(a.y) + '">' + body + '</radialGradient>');
      } else {
        defs.push('<linearGradient id="' + id + '" gradientUnits="userSpaceOnUse" x1="' + r2(a.x) + '" y1="' + r2(a.y)
          + '" x2="' + r2(b.x) + '" y2="' + r2(b.y) + '">' + body + '</linearGradient>');
      }
      return 'url(#' + id + ')';
    }
    if (ir[0] === 'Mesh') {
      // types 4-7 (freeform/lattice/coons/tensor) have no SVG equivalent —
      // average the mesh colours so the shape still reads, and report it.
      // IR is ['Mesh', shadingType, coords, colors, …]: the colours are [3].
      const c = ir[3];
      if (c && c.length >= 3) {
        let r = 0, g = 0, b = 0, n = 0;
        for (let i = 0; i + 2 < c.length; i += 3) { r += c[i]; g += c[i + 1]; b += c[i + 2]; n++; }
        meshes++;
        return withA(hex(r / n, g / n, b / n), alpha);
      }
    }
    return null;
  };

  const fillPaint = () => {
    const a = c01(st.fillA * st.groupA);
    return (st.fillGrad && gradPaint(st.fillGrad.ir, st.fillGrad.m, a)) || withA(st.fill, a);
  };
  const strokePaint = () => {
    const a = c01(st.strokeA * st.groupA);
    return (st.strokeGrad && gradPaint(st.strokeGrad.ir, st.strokeGrad.m, a)) || withA(st.stroke, a);
  };
  const pushPath = (d, fill, stroke, rule, lw) => {
    if (els.length >= MAX_ELS) { truncated = true; return; }
    els.push('<path d="' + d + '" fill="' + fill + '"'
      + (rule === 'evenodd' ? ' fill-rule="evenodd"' : '')
      + ' stroke="' + stroke + '"'
      + (stroke !== 'none' ? ' stroke-width="' + r2(Math.max(0.1, lw)) + '"' : '') + '/>');
  };

  const paint = (mode, rule, closeFirst) => {
    if (closeFirst) path.push({ c: 'Z' });
    if (!path.length) return;
    const d = dOf(st.ctm);
    if (d) pushPath(d, mode !== 's' ? fillPaint() : 'none', mode !== 'f' ? strokePaint() : 'none', rule, st.lw * scaleOf(st.ctm));
  };
  // W/W* take effect AFTER the painting operator that follows them, so the
  // clip is banked once the path is done being painted. Nested clips keep the
  // INNERMOST: intersecting two arbitrary outlines needs boolean ops the
  // worker has no access to, and the inner one is what bounds the paint.
  const bankClip = () => {
    if (!pendingClip) return;
    if (path.length) { const d = dOf(st.ctm); if (d) st.clip = { d, rule: pendingClip }; }
    pendingClip = null;
  };
  const applyPaint = (fn) => {
    if (fn === OPS.fill) paint('f', 'nonzero');
    else if (fn === OPS.eoFill) paint('f', 'evenodd');
    else if (fn === OPS.stroke) paint('s');
    else if (fn === OPS.closeStroke) paint('s', null, true);
    else if (fn === OPS.fillStroke) paint('fs', 'nonzero');
    else if (fn === OPS.eoFillStroke) paint('fs', 'evenodd');
    else if (fn === OPS.closeFillStroke) paint('fs', 'nonzero', true);
    else if (fn === OPS.closeEOFillStroke) paint('fs', 'evenodd', true);
    bankClip(); // endPath (`n`) lands here too: pure clip carrier, paints nothing
    path = [];
  };

  // decode constructPath sub-ops against the runtime OPS table
  const construct = (subOps, co) => {
    let i = 0;
    for (const op of subOps) {
      if (op === OPS.moveTo) { cx = co[i]; cy = co[i + 1]; i += 2; path.push({ c: 'M', x: cx, y: cy }); }
      else if (op === OPS.lineTo) { cx = co[i]; cy = co[i + 1]; i += 2; path.push({ c: 'L', x: cx, y: cy }); }
      else if (op === OPS.curveTo) { path.push({ c: 'C', x1: co[i], y1: co[i + 1], x2: co[i + 2], y2: co[i + 3], x: co[i + 4], y: co[i + 5] }); cx = co[i + 4]; cy = co[i + 5]; i += 6; }
      else if (op === OPS.curveTo2) { path.push({ c: 'C', x1: cx, y1: cy, x2: co[i], y2: co[i + 1], x: co[i + 2], y: co[i + 3] }); cx = co[i + 2]; cy = co[i + 3]; i += 4; }
      else if (op === OPS.curveTo3) { path.push({ c: 'C', x1: co[i], y1: co[i + 1], x2: co[i + 2], y2: co[i + 3], x: co[i + 2], y: co[i + 3] }); cx = co[i + 2]; cy = co[i + 3]; i += 4; }
      else if (op === OPS.closePath) path.push({ c: 'Z' });
      else if (op === OPS.rectangle) {
        const x = co[i], y = co[i + 1], w = co[i + 2], h = co[i + 3]; i += 4;
        path.push({ c: 'M', x, y }, { c: 'L', x: x + w, y }, { c: 'L', x: x + w, y: y + h }, { c: 'L', x, y: y + h }, { c: 'Z' });
        cx = x; cy = y;
      }
    }
  };
  // pdf.js ≥4 packs the sub-ops INTO the coordinate buffers (one array per
  // subpath: code, coords…, code, coords…, with 0=move 1=line 2=curve
  // 3=close) and folds the terminating paint operator into constructPath's
  // first argument. ≤3 emits [subOps[], coords[]] plus a separate paint op.
  // Decode both so moving the CDN pin cannot silently break the import.
  const constructPacked = (bufs) => {
    for (const b of (bufs || [])) {
      let i = 0;
      while (i < b.length) {
        const op = b[i++];
        if (op === 0) { cx = b[i]; cy = b[i + 1]; i += 2; path.push({ c: 'M', x: cx, y: cy }); }
        else if (op === 1) { cx = b[i]; cy = b[i + 1]; i += 2; path.push({ c: 'L', x: cx, y: cy }); }
        else if (op === 2) { path.push({ c: 'C', x1: b[i], y1: b[i + 1], x2: b[i + 2], y2: b[i + 3], x: b[i + 4], y: b[i + 5] }); cx = b[i + 4]; cy = b[i + 5]; i += 6; }
        else if (op === 3) path.push({ c: 'Z' });
        else break; // unknown encoding: stop rather than emit garbage geometry
      }
    }
  };

  // matrix entries need real precision — an image placement matrix carries
  // 1/width terms that r2 (2 decimals) would round straight to zero
  const mf = (v) => (Math.abs(v) < 1e-7 ? 0 : +v.toFixed(7));
  // 2×3 affine inverse, for taking a device-space clip back into image pixels
  const inv6 = (m) => {
    const det = m[0] * m[3] - m[1] * m[2];
    if (!det || !isFinite(det)) return null;
    return [m[3] / det, -m[1] / det, -m[2] / det, m[0] / det,
      (m[2] * m[5] - m[3] * m[4]) / det, (m[1] * m[4] - m[0] * m[5]) / det];
  };
  const enc = encodeImage || encodeImageData;
  const imgCache = new Map(); // the same XObject is often stamped many times
  /**
   * An image operand (a cache key, or inline data) → a data URL, or null.
   * The clip is part of the cache identity: one XObject stamped through two
   * different clips is two different pictures.
   */
  const imageHref = async (arg, data, clip) => {
    const key = typeof arg === 'string' ? (arg + '|' + (clip ? clip.rule + clip.d : '')) : null;
    if (key && imgCache.has(key)) return imgCache.get(key);
    let href = null;
    try { href = await enc(data, clip); } catch (_) { href = null; }
    if (key) imgCache.set(key, href);
    return href;
  };

  const gray = (g) => hex(g * 255, g * 255, g * 255);
  const cmyk = (c, m, y, k) => hex(255 * (1 - Math.min(1, c + k)), 255 * (1 - Math.min(1, m + k)), 255 * (1 - Math.min(1, y + k)));
  // ≤3 passes the r,g,b components; ≥4 hands over a ready CSS colour string
  const rgbArg = (a) => (typeof a[0] === 'string' ? a[0] : hex(a[0], a[1], a[2]));
  const has = (name) => OPS[name] != null;

  for (let k = 0; k < opList.fnArray.length; k++) {
    const fn = opList.fnArray[k], args = opList.argsArray[k] || [];
    if (fn === OPS.save) gSave();
    else if (fn === OPS.restore) gRestore();
    else if (fn === OPS.transform) st.ctm = mul(st.ctm, Array.prototype.slice.call(args));
    else if (fn === OPS.constructPath) {
      if (typeof args[0] === 'number') { constructPacked(args[1]); applyPaint(args[0]); }
      else construct(args[0], args[1]);
    } else if (fn === OPS.clip) pendingClip = 'nonzero';
    else if (has('eoClip') && fn === OPS.eoClip) pendingClip = 'evenodd';
    else if (fn === OPS.setLineWidth) st.lw = +args[0] || 1;
    else if (fn === OPS.setFillRGBColor) { st.fill = rgbArg(args); st.fillGrad = null; }
    else if (fn === OPS.setStrokeRGBColor) { st.stroke = rgbArg(args); st.strokeGrad = null; }
    else if (has('setFillGray') && fn === OPS.setFillGray) { st.fill = gray(+args[0]); st.fillGrad = null; }
    else if (has('setStrokeGray') && fn === OPS.setStrokeGray) { st.stroke = gray(+args[0]); st.strokeGrad = null; }
    else if (has('setFillCMYKColor') && fn === OPS.setFillCMYKColor) { st.fill = cmyk(+args[0], +args[1], +args[2], +args[3]); st.fillGrad = null; }
    else if (has('setStrokeCMYKColor') && fn === OPS.setStrokeCMYKColor) { st.stroke = cmyk(+args[0], +args[1], +args[2], +args[3]); st.strokeGrad = null; }
    // `scn` over a Pattern colour space: a shading pattern becomes a gradient
    // on whatever path is painted next; a tiling pattern is not an IR we
    // understand, so the previous flat colour stands.
    else if (has('setFillColorN') && fn === OPS.setFillColorN) st.fillGrad = shadingArg(args);
    else if (has('setStrokeColorN') && fn === OPS.setStrokeColorN) st.strokeGrad = shadingArg(args);
    // `sh` — the shading covers the CURRENT CLIP (the whole page when unset).
    // This is where gradient-heavy art actually keeps its geometry.
    else if (has('shadingFill') && fn === OPS.shadingFill) {
      const p = gradPaint(irOf(args[0]), st.ctm, c01(st.fillA * st.groupA));
      if (!p) { shadings++; continue; }
      const g = st.clip || { d: 'M0 0L' + r2(vp.width) + ' 0L' + r2(vp.width) + ' ' + r2(vp.height) + 'L0 ' + r2(vp.height) + 'Z', rule: 'nonzero' };
      pushPath(g.d, p, 'none', g.rule, 0);
    } else if (has('setGState') && fn === OPS.setGState) {
      for (const kv of (args[0] || [])) {
        if (!kv) continue;
        if (kv[0] === 'ca' && isFinite(+kv[1])) st.fillA = c01(+kv[1]);
        else if (kv[0] === 'CA' && isFinite(+kv[1])) st.strokeA = c01(+kv[1]);
        else if (kv[0] === 'LW' && isFinite(+kv[1])) st.lw = +kv[1] || 1;
      }
    }
    // A form XObject's ops are INLINED between these two, and the renderer
    // treats Begin as save+transform(/Matrix) and End as restore. Ignoring
    // them leaks the form's CTM and clip into everything drawn after it.
    else if (has('paintFormXObjectBegin') && fn === OPS.paintFormXObjectBegin) {
      gSave();
      const m = m6(args[0]);
      if (m) st.ctm = mul(st.ctm, m);
    } else if (has('paintFormXObjectEnd') && fn === OPS.paintFormXObjectEnd) gRestore();
    // Transparency group: save+transform, and the group's constant alpha
    // multiplies its contents (which start from a reset ca/CA).
    else if (has('beginGroup') && fn === OPS.beginGroup) {
      gSave();
      const m = m6(args[0] && args[0].matrix);
      if (m) st.ctm = mul(st.ctm, m);
      st.groupA = c01(st.groupA * st.fillA);
      st.fillA = 1; st.strokeA = 1;
    } else if (has('endGroup') && fn === OPS.endGroup) gRestore();
    else if (has('beginText') && fn === OPS.beginText) { tm = [1, 0, 0, 1, 0, 0]; tlm = [1, 0, 0, 1, 0, 0]; }
    else if (has('setTextMatrix') && fn === OPS.setTextMatrix) { const m = m6(args) || [+args[0] || 1, +args[1] || 0, +args[2] || 0, +args[3] || 1, +args[4] || 0, +args[5] || 0]; tm = m.slice(); tlm = m.slice(); }
    else if (has('setLeading') && fn === OPS.setLeading) leading = +args[0] || 0;
    else if (has('moveText') && fn === OPS.moveText) { tlm = mul(tlm, [1, 0, 0, 1, +args[0] || 0, +args[1] || 0]); tm = tlm.slice(); }
    else if (has('setLeadingMoveText') && fn === OPS.setLeadingMoveText) { leading = -(+args[1] || 0); tlm = mul(tlm, [1, 0, 0, 1, +args[0] || 0, +args[1] || 0]); tm = tlm.slice(); }
    else if (has('nextLine') && fn === OPS.nextLine) { tlm = mul(tlm, [1, 0, 0, 1, 0, -leading]); tm = tlm.slice(); }
    else if (fn === OPS.showText || (has('showSpacedText') && fn === OPS.showSpacedText)) {
      text++;
      // run START in device coords + the paint state at show time
      const p = ap(mul(st.ctm, tm), 0, 0);
      if (textRuns.length < 4000) textRuns.push({ x: r2(p.x), y: r2(p.y), fill: st.fill, a: c01(st.fillA * st.groupA) });
    }
    // An image XObject is painted into the UNIT SQUARE through the CTM, and its
    // own y axis runs downward, so the pixels→device matrix is
    // ctm ∘ [1/w 0 0 -1/h 0 1]. Emitting the <image> at its natural pixel size
    // makes that mapping exact regardless of what the encoder downscaled to.
    else if (fn === OPS.paintImageXObject || fn === OPS.paintInlineImageXObject || (has('paintJpegXObject') && fn === OPS.paintJpegXObject)) {
      const arg = args[0];
      const dat = typeof arg === 'string' ? (resolveObj ? resolveObj(arg) : null) : arg;
      const iw = dat ? (dat.width | 0) : 0, ih = dat ? (dat.height | 0) : 0;
      if (!(iw > 0) || !(ih > 0)) { images++; continue; }
      const T = mul(st.ctm, [1 / iw, 0, 0, -1 / ih, 0, 1]);
      const inv = st.clip ? inv6(T) : null;
      const href = await imageHref(arg, dat, inv ? { d: st.clip.d, rule: st.clip.rule, inv } : null);
      if (!href) { images++; continue; }
      if (els.length >= MAX_ELS) { truncated = true; continue; }
      const a = c01(st.fillA * st.groupA);
      els.push('<g transform="matrix(' + T.map(mf).join(' ') + ')"' + (a < 1 ? ' opacity="' + (Math.round(a * 1000) / 1000) + '"' : '') + '>'
        + '<image x="0" y="0" width="' + iw + '" height="' + ih + '" preserveAspectRatio="none"'
        + ' href="' + href + '" xlink:href="' + href + '"/></g>');
    } else if (fn === OPS.paintImageMaskXObject) images++; // stencil mask: counted, not drawn
    else if (fn === OPS.endPath || fn === OPS.fill || fn === OPS.eoFill || fn === OPS.stroke || fn === OPS.closeStroke
      || fn === OPS.fillStroke || fn === OPS.eoFillStroke || fn === OPS.closeFillStroke || fn === OPS.closeEOFillStroke) applyPaint(fn);
  }

  const w = r2(vp.width), h = r2(vp.height);
  return {
    // xlink is declared unconditionally: svg-import parses as strict XML, where
    // an undeclared prefix is a hard parse error, and Paper reads a raster's
    // source from the XLINK-namespaced href specifically.
    svg: '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 ' + w + ' ' + h + '" width="' + w + '" height="' + h + '">'
      + (defs.length ? '<defs>' + defs.join('') + '</defs>' : '') + els.join('') + '</svg>',
    w, h, els: els.length, text, textRuns, images, meshes, shadings, truncated,
  };
}

/**
 * Paragraph detection over stitched text LINES (device coords, y down).
 * Consecutive lines merge into one BLOCK when they read as one paragraph:
 * same face/size/colour, left-aligned to the same x, unrotated, and a
 * uniform baseline rhythm in the [0.95em, 2.05em] band. Annotates each line
 * with `block` (shared id) and `lh` (leading ÷ font size) IN PLACE and
 * returns the array — emission stays per-line; the svg-import side re-joins
 * a block into ONE multi-line text node. Exported for unit tests and
 * injected into the worker blob (self-contained: no module-scope names).
 */
export function assignTextBlocks(lines) {
  let bseq = 0;
  let cur = null; // { id, x, fs, font, col, lastY, gap, count }
  for (const L of lines) {
    const rotated = Math.abs(L.sin || 0) > 0.02;
    const gap = cur ? L.y - cur.lastY : 0;
    const fits = cur && !rotated
      && L.font === cur.font && Math.abs(L.fs - cur.fs) < 0.5
      && (L.col || '') === (cur.col || '')
      && Math.abs(L.x - cur.x) <= Math.max(1, L.fs * 0.15)
      && gap >= L.fs * 0.95 && gap <= L.fs * 2.05
      && (cur.count < 2 || Math.abs(gap - cur.gap) <= Math.max(0.75, L.fs * 0.08));
    if (fits) {
      L.block = cur.id; L.lh = Math.round((gap / L.fs) * 100) / 100;
      cur.lastY = L.y; cur.gap = gap; cur.count++;
      // backfill the block's first line with the settled leading
      if (cur.count === 2 && cur.first) { cur.first.block = cur.id; cur.first.lh = L.lh; }
    } else if (!rotated) {
      cur = { id: 'b' + (++bseq), x: L.x, fs: L.fs, font: L.font, col: L.col || '', lastY: L.y, gap: 0, count: 1, first: L };
    } else cur = null;
  }
  return lines;
}

// The pdf.js plumbing runs inside the worker. Kept as a real function (not a
// string) so it stays lintable; it is stringified into the blob below and must
// be fully self-contained (only PDF_URL/PDF_WORKER_URL/MAX_PAGES and the
// injected pageToSvg are in scope).
function workerMain() {
  /* global PDF_URL, PDF_WORKER_URL, MAX_PAGES, pageToSvg, importScripts */
  importScripts(PDF_URL, PDF_WORKER_URL);
  const lib = self.pdfjsLib || self['pdfjs-dist/build/pdf'];
  lib.GlobalWorkerOptions.workerSrc = PDF_WORKER_URL; // fake-worker path finds globalThis.pdfjsWorker

  self.onmessage = async (e) => {
    const { seq, buf, maxPages } = e.data;
    try {
      const doc = await lib.getDocument({ data: buf, isEvalSupported: false, disableFontFace: true, useSystemFonts: false }).promise;
      const nPages = Math.min(doc.numPages, maxPages || MAX_PAGES);
      const pages = [];
      const skipped = { text: 0, images: 0, meshes: 0, shadings: 0, truncated: false };
      for (let i = 1; i <= nPages; i++) {
        const page = await doc.getPage(i);
        // 96/72: PDF user units are POINTS; the canvas (and the PDF exporter —
        // jsPDF unit:'px' + px_scaling) treats world units as CSS PX at 96dpi.
        // Importing at scale 1 landed a 91mm-wide card as 68mm; this makes
        // physical sizes round-trip exactly.
        const vp = page.getViewport({ scale: 96 / 72 });
        const opList = await page.getOperatorList();
        // shading IRs arrive on pdf.js's object channel, keyed by the id the
        // operator list carries; both stores are settled by the time
        // getOperatorList resolves, but never throw if one is not.
        const resolveObj = (id) => {
          for (const store of [page.objs, page.commonObjs]) {
            try { if (store && store.has(id)) return store.get(id); } catch (_) {}
          }
          return null;
        };
        const out = await pageToSvg(vp, opList, lib.OPS, resolveObj);
        // TEXT: pdf.js getTextContent carries the glyphs (reliable unicode,
        // pre-merged runs) and their placement; the op walk above carries the
        // FILL each show op painted with (textRuns). Zip the two by position
        // and emit real <text> els — the svg-import pipeline downstream turns
        // those into EDITABLE text nodes instead of dropping every word.
        let textEls = '', textPlaced = 0, textDropped = 0;
        try {
          const tc = await page.getTextContent();
          const frag = [];
          for (const it of (tc.items || [])) {
            if (!it || typeof it.str !== 'string' || !it.str.trim()) continue;
            const M = lib.Util.transform(vp.transform, it.transform);
            const fs = Math.hypot(M[2], M[3]);
            if (!(fs > 0.5) || fs > 4000) { textDropped++; continue; }
            const hx = Math.hypot(M[0], M[1]) || 1;
            frag.push({ str: it.str, x: M[4], y: M[5], fs, adv: (+it.width || 0), font: String(it.fontName || ''), cos: M[0] / hx, sin: M[1] / hx });
          }
          // word-split PDFs emit one item per word — stitch same-baseline,
          // same-face neighbours back into lines (gap ≥ .18em reads as a space)
          frag.sort((a, b) => (Math.abs(a.y - b.y) > Math.max(a.fs, b.fs) * 0.4 ? a.y - b.y : a.x - b.x));
          const lines = [];
          for (const f9 of frag) {
            const L = lines[lines.length - 1];
            if (L && f9.font === L.font && Math.abs(f9.fs - L.fs) < 0.5 && Math.abs(f9.y - L.y) < L.fs * 0.4
              && f9.x >= L.xEnd - L.fs * 0.3 && f9.x <= L.xEnd + L.fs * 1.4) {
              const gap = f9.x - L.xEnd;
              L.str += (gap > L.fs * 0.18 && !/\s$/.test(L.str) && !/^\s/.test(f9.str) ? ' ' : '') + f9.str;
              L.xEnd = f9.x + f9.adv;
            } else lines.push({ str: f9.str, x: f9.x, y: f9.y, fs: f9.fs, font: f9.font, cos: f9.cos, sin: f9.sin, xEnd: f9.x + f9.adv });
          }
          const esc9 = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
          const r1 = (v) => Math.round(v * 100) / 100;
          const runs9 = out.textRuns || [];
          for (const L of lines) {
            let col = runs9.length ? null : '#000000', best = Infinity;
            for (const r9 of runs9) {
              const d9 = (r9.x - L.x) * (r9.x - L.x) + (r9.y - L.y) * (r9.y - L.y);
              if (d9 < best) { best = d9; col = r9.fill; }
            }
            L.col = col || '#000000';
          }
          // paragraph detection: tag lines that read as one block so the
          // svg-import side re-joins them into ONE multi-line text node
          assignTextBlocks(lines);
          for (const L of lines) {
            // the PDF-internal font ref resolves to the REAL face name
            // ("BCDEEE+Montserrat-Bold") — ship it; the app maps family +
            // weight (and italic) from it and loads the webfont when known
            let fam = '';
            try {
              const fo = page.commonObjs.has(L.font) ? page.commonObjs.get(L.font) : null;
              fam = String((fo && fo.name) || '').replace(/^[A-Z]{6}\+/, '');
            } catch (_) {}
            const attrs = ' font-size="' + r1(L.fs) + '"' + (fam ? ' font-family="' + esc9(fam) + '"' : '') + ' fill="' + L.col + '"'
              + (L.block ? ' data-block="' + L.block + '" data-lh="' + L.lh + '"' : '') + ' xml:space="preserve"';
            if (Math.abs(L.sin) > 0.02) {
              textEls += '<text transform="matrix(' + [r1(L.cos), r1(L.sin), r1(-L.sin), r1(L.cos), r1(L.x), r1(L.y)].join(' ') + ')" x="0" y="0"' + attrs + '>' + esc9(L.str) + '</text>';
            } else {
              textEls += '<text x="' + r1(L.x) + '" y="' + r1(L.y) + '"' + attrs + '>' + esc9(L.str) + '</text>';
            }
            textPlaced++;
          }
        } catch (_) { textDropped = out.text; }
        skipped.text += textPlaced ? textDropped : (textDropped || out.text);
        skipped.images += out.images;
        skipped.meshes += out.meshes; skipped.shadings += out.shadings;
        skipped.truncated = skipped.truncated || out.truncated;
        const svg9 = textEls ? out.svg.replace('</svg>', textEls + '</svg>') : out.svg;
        if (out.els || textPlaced) pages.push({ svg: svg9, w: out.w, h: out.h, els: out.els + textPlaced });
      }
      self.postMessage({ seq, pages, skipped, pageCount: doc.numPages });
      try { doc.destroy(); } catch (_) {}
    } catch (err) { self.postMessage({ seq, error: String((err && err.message) || err) }); }
  };
}

/**
 * The blob worker's whole source. Every module-scope name `pageToSvg` reaches
 * for has to be injected here — the blob has no access to this module — so this
 * is asserted in the unit tests rather than left to be discovered at runtime,
 * where a missing helper is a ReferenceError on the first page of every import.
 */
export function workerSource() {
  return 'const PDF_URL=' + JSON.stringify(PDF_URL) + ';const PDF_WORKER_URL=' + JSON.stringify(PDF_WORKER_URL)
    + ';const MAX_PAGES=' + MAX_PAGES + ';const MAX_ELS=' + MAX_ELS + ';const MAX_IMG_PX=' + MAX_IMG_PX
    + ';' + imageRgba.toString()
    + ';' + encodeImageData.toString()
    + ';' + pageToSvg.toString()
    + ';' + assignTextBlocks.toString().replace(/^export\s+/, '')
    + ';(' + workerMain.toString() + ')();';
}

let workerPromise = null;
function getWorker() {
  if (!workerPromise) {
    workerPromise = Promise.resolve(new Worker(URL.createObjectURL(new Blob([workerSource()], { type: 'text/javascript' }))));
  }
  return workerPromise;
}

/**
 * The ONE place the three host apps phrase what an import did not carry over,
 * so their toasts cannot drift apart. Returns '' when nothing was lost.
 */
export function importNotes(out) {
  const s = (out && out.skipped) || {};
  const n = (v, one) => v + ' ' + one + (v === 1 ? '' : 's');
  const notes = [];
  if (s.text) notes.push('skipped ' + n(s.text, 'text run'));
  if (s.images) notes.push('skipped ' + n(s.images, 'image'));
  if (s.meshes) notes.push('flattened ' + n(s.meshes, 'mesh gradient'));
  if (s.shadings) notes.push('dropped ' + n(s.shadings, 'gradient'));
  if (out && out.pageCount > out.pages.length) notes.push('skipped ' + n(out.pageCount - out.pages.length, 'more page'));
  return notes.join(', ');
}

let seq = 0;
const pending = new Map();

/**
 * ArrayBuffer of a .pdf / PDF-compatible .ai → per-page SVG markup.
 * Returns { pages: [{ svg, w, h, els }], skipped: { text, images, meshes,
 * shadings, truncated }, pageCount }.
 * Throws with a plain message for PostScript-era or non-PDF-compatible .ai.
 */
export async function pdfToSvgPages(buf, { maxPages = MAX_PAGES } = {}) {
  // sniff: a PDF-compatible file has %PDF in the head; pre-v9 .ai is PostScript
  const head = new Uint8Array(buf.slice(0, 1400));
  let hs = '';
  for (let i = 0; i < head.length; i++) hs += String.fromCharCode(head[i]);
  if (!hs.includes('%PDF')) {
    if (hs.includes('%!PS')) throw new Error('this file is PostScript-era (pre-Illustrator 9); re-save it as PDF or SVG');
    throw new Error('no PDF content found; in Illustrator re-save with "Create PDF Compatible File" checked, or export as SVG');
  }
  const worker = await getWorker();
  if (!worker.__wired) {
    worker.__wired = true;
    worker.onmessage = (e) => {
      const p = pending.get(e.data.seq);
      if (!p) return;
      pending.delete(e.data.seq);
      e.data.error ? p.reject(new Error(e.data.error)) : p.resolve(e.data);
    };
    worker.onerror = (e) => {
      for (const p of pending.values()) p.reject(new Error('PDF worker failed: ' + (e.message || 'script load blocked')));
      pending.clear();
    };
  }
  const id = ++seq;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    worker.postMessage({ seq: id, buf, maxPages }, [buf]);
    setTimeout(() => { if (pending.delete(id)) reject(new Error('PDF parse timed out (45s)')); }, 45000);
  });
}
