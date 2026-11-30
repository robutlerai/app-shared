/**
 * image-trace.js — raster → editable vector paths (Live/Image Trace).
 *
 * imagetracerjs (MIT, pure JS) does colour quantization + multi-layer path
 * tracing and emits SVG markup, which then flows through the app's EXISTING
 * svg-import pipeline (svgToPathSpecs → path specs → scene nodes) — trace
 * output is ordinary editable geometry, not a special node type.
 *
 * The tracer runs in a BLOB WORKER: a full-res photo is seconds of
 * main-thread work and would freeze the tab. The input is downsampled to
 * MAX_DIM first (tracing detail above that only produces noise paths), and
 * the OUTPUT is bounded by the svg-import cap (MAX_PATHS 1500) plus
 * `pathomit` here, so a photo can't flood the document with micro-paths.
 *
 * CSP fit (static widget baseline): the worker itself is `blob:`
 * (worker-src 'self' blob:) and importScripts pulls the UMD tracer from
 * jsdelivr under `script-src … https:`.
 */

const TRACER_URL = 'https://cdn.jsdelivr.net/npm/imagetracerjs@1.2.6/imagetracer_v1.2.6.js';
const MAX_DIM = 1600; // benchmarked: downsampling below input size is the top fidelity killer

let workerPromise = null;
function getWorker() {
  if (!workerPromise) {
    const src = [
      "importScripts('" + TRACER_URL + "');",
      'self.onmessage = (e) => {',
      '  const { seq, imgd, options } = e.data;',
      '  try {',
      '    const svg = ImageTracer.imagedataToSVG(imgd, options);',
      '    self.postMessage({ seq, svg });',
      '  } catch (err) { self.postMessage({ seq, error: String((err && err.message) || err) }); }',
      '};',
    ].join('\n');
    workerPromise = Promise.resolve(new Worker(URL.createObjectURL(new Blob([src], { type: 'text/javascript' }))));
  }
  return workerPromise;
}

let seq = 0;
const pending = new Map();

/** ImageData → SVG markup, off the main thread. */
export async function traceImageData(imgd, options = {}) {
  const worker = await getWorker();
  if (!worker.__wired) {
    worker.__wired = true;
    worker.onmessage = (e) => {
      const p = pending.get(e.data.seq);
      if (!p) return;
      pending.delete(e.data.seq);
      e.data.error ? p.reject(new Error(e.data.error)) : p.resolve(e.data.svg);
    };
    worker.onerror = (e) => { // importScripts failure lands here, not per-job
      for (const p of pending.values()) p.reject(new Error('trace worker failed: ' + (e.message || 'script load blocked')));
      pending.clear();
    };
  }
  const id = ++seq;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    worker.postMessage({ seq: id, imgd, options });
    setTimeout(() => { if (pending.delete(id)) reject(new Error('trace timed out (20s)')); }, 20000);
  });
}

/** Preset knobs → imagetracerjs options. mode: color | grayscale | blackwhite. */
export function traceOptions({ mode = 'color', colors = 8, smoothing = 1, minArea = 8 } = {}) {
  const n = Math.max(2, Math.min(32, colors | 0));
  const sm = Math.max(0, Math.min(4, +smoothing || 0));
  return {
    numberofcolors: mode === 'blackwhite' ? 2 : n,
    colorsampling: mode === 'blackwhite' ? 0 : 2,
    ...(mode === 'grayscale' ? { colorsampling: 0 } : {}),
    // BENCHMARKED (svg→raster→trace→raster pixel error): ltres/qtres 0.1 with
    // linefilter OFF is ~3× more faithful than the old defaults (0.23 vs 0.65
    // mean luma error); the size cost is absorbed by the post-trace curve-fit
    // in traceImage. Smoothing walks toward tolerant+filtered for organic art.
    ltres: 0.1 + sm * 0.45, qtres: 0.1 + sm * 0.45,
    pathomit: Math.max(0, minArea | 0),    // drop micro-paths at the source
    colorquantcycles: 5,                   // better palette convergence
    mincolorratio: 0,
    blurradius: sm > 2 ? sm - 2 : 0, blurdelta: 20,
    strokewidth: 0, linefilter: sm >= 1,
    roundcoords: 2, viewbox: true, desc: false,
  };
}

/**
 * Load an image URL (same-origin /api/content, data:, or https CORS), draw it
 * downsampled, return ImageData. Throws with a plain message when the source
 * cannot be read (CORS-tainted, broken).
 */
export async function imageDataFromSrc(src, maxDim = MAX_DIM) {
  let bitmap;
  try {
    const r = await fetch(src, { mode: 'cors' });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    bitmap = await createImageBitmap(await r.blob());
  } catch (e) {
    throw new Error('could not read the image (' + ((e && e.message) || 'blocked') + ') — non-CORS remote images cannot be traced');
  }
  const k = Math.min(1, maxDim / Math.max(bitmap.width, bitmap.height));
  const w = Math.max(1, Math.round(bitmap.width * k)), h = Math.max(1, Math.round(bitmap.height * k));
  const cv = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(w, h) : Object.assign(document.createElement('canvas'), { width: w, height: h });
  cv.width = w; cv.height = h;
  const ctx = cv.getContext('2d');
  ctx.drawImage(bitmap, 0, 0, w, h);
  try { bitmap.close(); } catch (_) {}
  return ctx.getImageData(0, 0, w, h);
}

// ---------------------------------------------------------------- vtracer --
// visioncortex vtracer (MIT OR Apache-2.0), the PRIMARY engine. Benchmarked
// (fixture svg → raster 800px → trace → raster → mean-luma error): vtracer
// 0.57 err / 43ms / 10 paths vs imagetracerjs 2.06 / 96ms / 295 paths — 3.6×
// more faithful, whole-shape paths instead of speckle fragments, no post
// curve-fit needed. imagetracerjs stays as the fallback whenever wasm can't
// load or compile (CSP without wasm eval, offline, panic).
const VTRACER_BASE = 'https://cdn.jsdelivr.net/npm/@visioncortex/vtracer@1.0.0-alpha.1/pkg/';
let vtracerPromise = null;
function getVtracer() {
  if (!vtracerPromise) {
    vtracerPromise = (async () => {
      const [glue, wasmBuf] = await Promise.all([
        fetch(VTRACER_BASE + 'vtracer_wasm.js').then((r) => { if (!r.ok) throw new Error('vtracer glue HTTP ' + r.status); return r.text(); }),
        fetch(VTRACER_BASE + 'vtracer_wasm_bg.wasm').then((r) => { if (!r.ok) throw new Error('vtracer wasm HTTP ' + r.status); return r.arrayBuffer(); }),
      ]);
      const wasmBytes = new Uint8Array(wasmBuf);
      // The published glue is wasm-bindgen's NODE target — node-specific only
      // in its loading tail, so a 3-module require shim runs it in the
      // browser: fs.readFileSync answers with the fetched wasm bytes.
      const req = (name) => {
        if (name === 'fs') return { readFileSync: () => wasmBytes };
        if (name === 'path') return { join: () => 'vtracer_wasm_bg.wasm' };
        if (name === 'util') return { TextDecoder, TextEncoder };
        throw new Error('vtracer glue asked for ' + name);
      };
      const mod = { exports: {} };
      new Function('require', 'module', 'exports', '__dirname', glue)(req, mod, mod.exports, '.');
      if (typeof mod.exports.vectorize_rgba !== 'function') throw new Error('vtracer exports missing');
      return mod.exports;
    })();
    vtracerPromise.catch(() => { vtracerPromise = null; }); // transient failures retry next call
  }
  return vtracerPromise;
}

/** UI knobs → vtracer options. camelCase is LOAD-BEARING: snake_case keys are
 *  silently ignored by the serde layer (verified empirically). */
export function vtracerOptions({ mode = 'color', colors = 8, smoothing = 1, minArea = 8 } = {}) {
  const n = Math.max(2, Math.min(32, colors | 0));
  const sm = Math.max(0, Math.min(4, +smoothing || 0));
  return {
    colorMode: mode === 'blackwhite' ? 'binary' : 'color',
    hierarchical: 'stacked',
    mode: 'spline',
    filterSpeckle: Math.max(1, Math.min(16, Math.round(Math.sqrt(Math.max(1, minArea | 0))))),
    colorPrecision: Math.max(2, Math.min(8, Math.round(Math.log2(n)) + 1)),
    layerDifference: Math.max(8, Math.min(64, Math.round(96 / n) + 8)),
    cornerThreshold: 20 + sm * 30,
    spliceThreshold: 30 + sm * 15,
    lengthThreshold: 4, maxIterations: 10, pathPrecision: 2,
  };
}

// vtracer has no grayscale mode — desaturate the pixels instead
const toGray = (imgd) => { const d = imgd.data; for (let i = 0; i < d.length; i += 4) { const l = (0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]) | 0; d[i] = d[i + 1] = d[i + 2] = l; } return imgd; };

/**
 * FLAT-ART PREPROCESS — the fix for "traced card looks muddy". A 2-color
 * card (ink on a flat background) rasterizes with anti-aliased edges, and
 * every AA blend band becomes its own one-off layer (measured: 96 distinct
 * fills on a 2-color card). Snapping each pixel to the nearest DOMINANT
 * color collapses the halos before the tracer ever sees them.
 * Photo guard: when the top-K colors cover < 88% of pixels the image is
 * genuinely rich — leave it untouched.
 */
function dominantPalette(imgd, k) {
  const d = imgd.data, n = d.length, total = n / 4;
  const bins = new Map(); // 4-bit-per-channel histogram
  for (let i = 0; i < n; i += 4) {
    const key = ((d[i] >> 4) << 8) | ((d[i + 1] >> 4) << 4) | (d[i + 2] >> 4);
    const b = bins.get(key);
    if (b) { b.c++; b.r += d[i]; b.g += d[i + 1]; b.b += d[i + 2]; }
    else bins.set(key, { c: 1, r: d[i], g: d[i + 1], b: d[i + 2] });
  }
  const sorted = [...bins.values()].sort((a, b) => b.c - a.c);
  const top = sorted.slice(0, Math.max(2, Math.min(32, k | 0)));
  const covered = top.reduce((s, b) => s + b.c, 0);
  // BLEND REJECTION: an anti-aliasing shade sits ON the line segment between
  // two real colors in RGB space (on text-heavy art each AA tier easily
  // clears any share threshold — 6 of 8 "colors" on a 2-color card were AA).
  // Accept candidates by share, skipping any that lies within ~28 units of
  // the segment between two already-accepted colors; snapping then folds the
  // whole halo back into the real inks.
  const segDist = (p, a, b) => {
    const abx = b[0] - a[0], aby = b[1] - a[1], abz = b[2] - a[2];
    const apx = p[0] - a[0], apy = p[1] - a[1], apz = p[2] - a[2];
    const len2 = abx * abx + aby * aby + abz * abz || 1;
    const t = Math.max(0, Math.min(1, (apx * abx + apy * aby + apz * abz) / len2));
    const dx = apx - t * abx, dy = apy - t * aby, dz = apz - t * abz;
    return Math.sqrt(dx * dx + dy * dy + dz * dz);
  };
  const pal = [];
  for (const b of top) {
    if (pal.length >= Math.max(2, Math.min(32, k | 0))) break;
    const p = [Math.round(b.r / b.c), Math.round(b.g / b.c), Math.round(b.b / b.c)];
    let isBlend = false;
    for (let i = 0; i < pal.length && !isBlend; i++) for (let j = i + 1; j < pal.length && !isBlend; j++) {
      if (segDist(p, pal[i], pal[j]) < 28) isBlend = true;
    }
    if (!isBlend) pal.push(p);
  }
  return { coverage: covered / total, pal };
}
/**
 * POSTERIZE palette for rich art (photos, gradients, illustrations) — k-means
 * over the pixels, seeded by the histogram modes. vtracer's own colour mode
 * cannot handle continuous tone at all: a smooth gradient traces to ONE path
 * (measured, at every colorPrecision/layerDifference setting) because there
 * are no hard edges to cut on. Quantizing first gives it the hard edges it
 * needs, and the user's Colours slider becomes exactly what it says.
 * Centroids are computed on a strided sample so a 1600px input stays fast.
 */
function posterizePalette(imgd, k) {
  const d = imgd.data, n = d.length;
  const K = Math.max(2, Math.min(32, k | 0));
  const bins = new Map();
  for (let i = 0; i < n; i += 4) {
    const key = ((d[i] >> 3) << 10) | ((d[i + 1] >> 3) << 5) | (d[i + 2] >> 3);
    const b = bins.get(key);
    if (b) { b.c++; b.r += d[i]; b.g += d[i + 1]; b.b += d[i + 2]; } else bins.set(key, { c: 1, r: d[i], g: d[i + 1], b: d[i + 2] });
  }
  // seed: the most populous bins, spread apart so seeds do not cluster in one
  // region of the histogram (plain top-K on a photo returns 8 near-identical skin tones)
  const modes = [...bins.values()].sort((a, b) => b.c - a.c).map((b) => [Math.round(b.r / b.c), Math.round(b.g / b.c), Math.round(b.b / b.c)]);
  const pal = [];
  for (const m of modes) {
    if (pal.length >= K) break;
    let far = true;
    for (const p of pal) { const dr = m[0] - p[0], dg = m[1] - p[1], db = m[2] - p[2]; if (dr * dr + dg * dg + db * db < 900) { far = false; break; } }
    if (far) pal.push(m);
  }
  while (pal.length < Math.min(K, modes.length)) pal.push(modes[pal.length]);
  // Lloyd iterations on a strided sample
  const stride = Math.max(4, Math.round(Math.sqrt(n / 4 / 40000)) * 4) * 4;
  for (let it = 0; it < 6; it++) {
    const acc = pal.map(() => [0, 0, 0, 0]);
    for (let i = 0; i < n; i += stride) {
      let best = 0, bd = Infinity;
      for (let j = 0; j < pal.length; j++) { const t = pal[j], dr = d[i] - t[0], dg = d[i + 1] - t[1], db = d[i + 2] - t[2]; const q = dr * dr + dg * dg + db * db; if (q < bd) { bd = q; best = j; } }
      const a = acc[best]; a[0] += d[i]; a[1] += d[i + 1]; a[2] += d[i + 2]; a[3]++;
    }
    for (let j = 0; j < pal.length; j++) if (acc[j][3]) pal[j] = [Math.round(acc[j][0] / acc[j][3]), Math.round(acc[j][1] / acc[j][3]), Math.round(acc[j][2] / acc[j][3])];
  }
  return pal;
}

function snapToPalette(imgd, pal) {
  const d = imgd.data, n = d.length;
  for (let i = 0; i < n; i += 4) {
    let best = 0, bd = Infinity;
    for (let j = 0; j < pal.length; j++) {
      const t = pal[j], dr = d[i] - t[0], dg = d[i + 1] - t[1], db = d[i + 2] - t[2];
      const dist = dr * dr + dg * dg + db * db;
      if (dist < bd) { bd = dist; best = j; }
    }
    const t = pal[best]; d[i] = t[0]; d[i + 1] = t[1]; d[i + 2] = t[2];
  }
}

/**
 * FLAT-ART TRACER: one crisp BINARY trace per palette color, stacked over a
 * background rect. vtracer's color mode re-clusters regions and AVERAGES
 * their colors — on text-heavy flat art (hundreds of tiny glyph regions)
 * that invented 159 fills from an 8-color input. Binary mode has no color
 * stage at all, so each layer comes out exact and crisp; layers stack in
 * descending-coverage order (fine detail paints last, on top). The bg rect
 * underneath also swallows any hairline seams between adjacent layers.
 */
function traceFlatLayers(vt, imgd, pal, opts) {
  const W = imgd.width, H = imgd.height, d = imgd.data;
  const key = (r, g, b) => (r << 16) | (g << 8) | b;
  const idxOf = new Map(pal.map((p, i) => [key(p[0], p[1], p[2]), i]));
  const counts = new Array(pal.length).fill(0);
  const idx = new Uint8Array(W * H);
  for (let i = 0, p = 0; i < d.length; i += 4, p++) { const j = idxOf.get(key(d[i], d[i + 1], d[i + 2])); idx[p] = j == null ? 0 : j; counts[idx[p]]++; }
  const bg = counts.indexOf(Math.max(...counts));
  const hex = (p) => '#' + p.map((v) => v.toString(16).padStart(2, '0')).join('');
  const sm = Math.max(0, Math.min(4, +opts.smoothing || 0));
  // one notch below the color-mode speckle: the ×4 superresolution makes the
  // same source detail 16× larger, so a lower filter keeps thin serifs and
  // dots on i/j while costing fewer paths than no filtering (measured: ×4
  // speckle 2 and speckle 1 both score 0.978, but speckle 2 emits 574 paths
  // against 980)
  const speckle = Math.max(1, Math.min(16, Math.round(Math.sqrt(Math.max(1, (opts.minArea == null ? 8 : opts.minArea) | 0))) - 1));
  const layers = pal.map((p, i) => ({ i, n: counts[i] })).filter((l) => l.i !== bg && l.n > 0).sort((a, b) => b.n - a.n);
  let body = `<rect width="${W}" height="${H}" fill="${hex(pal[bg])}"/>`;
  const mask = new Uint8Array(W * H * 4);
  for (const l of layers) {
    mask.fill(255);
    for (let p = 0; p < idx.length; p++) if (idx[p] === l.i) { const o = p * 4; mask[o] = mask[o + 1] = mask[o + 2] = 0; }
    const svg = vt.vectorize_rgba(mask, W, H, {
      colorMode: 'binary', mode: 'spline', filterSpeckle: speckle,
      cornerThreshold: 20 + sm * 30, spliceThreshold: 30 + sm * 15,
      lengthThreshold: 4, maxIterations: 10, pathPrecision: 2,
    });
    body += svg.replace(/^[\s\S]*?<svg[^>]*>/, '').replace(/<\/svg>[\s\S]*$/, '').replace(/fill="#000000"/g, `fill="${hex(pal[l.i])}"`);
  }
  return `<svg version="1.1" xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${body}</svg>`;
}

/**
 * SUPERRESOLUTION: small inputs (a pasted card, a small logo) are upscaled to
 * a working resolution before tracing, so glyph curves carry sub-pixel detail
 * instead of tracing lumpy 9px letterforms.
 *
 * BENCHMARKED against ground truth (vector fixture → 1× raster → trace →
 * compare at 4× zoom against the ORIGINAL vector at 4×, which is the only way
 * to see sub-pixel error): ×2 → 1.26 err, ×3 → 1.09, ×4 → 0.98, ×6 → 0.92.
 * Past ×4 the accuracy gain is marginal while paths double (980 → 2012), so
 * ×4 / 1400px is the knee of the curve. Reference: a plain 4× raster upscale
 * of the same input scores 1.87, so tracing is ~2× more faithful than the
 * bitmap it came from.
 */
function upscaleIfSmall(imgd, minDim = 1400, maxF = 4) {
  const m = Math.max(imgd.width, imgd.height);
  if (m >= minDim || typeof document === 'undefined') return imgd;
  const f = Math.min(maxF, minDim / m);
  const c1 = document.createElement('canvas'); c1.width = imgd.width; c1.height = imgd.height;
  c1.getContext('2d').putImageData(imgd, 0, 0);
  const c2 = document.createElement('canvas');
  c2.width = Math.round(imgd.width * f); c2.height = Math.round(imgd.height * f);
  const x2 = c2.getContext('2d');
  x2.imageSmoothingEnabled = true; x2.imageSmoothingQuality = 'high';
  x2.drawImage(c1, 0, 0, c2.width, c2.height);
  return x2.getImageData(0, 0, c2.width, c2.height);
}

/**
 * The whole pipeline: src → superresolution → quantize → per-colour binary
 * trace → { svg, engine }.
 *
 * ONE path for every input, differing only in how the palette is derived:
 * FLAT art (a card, a logo — top colours cover ≥88% of pixels) uses the
 * blend-rejecting dominant palette, so anti-aliasing folds back into the real
 * inks; RICH art (photos, gradients) uses a k-means posterize, because
 * vtracer's colour mode traces continuous tone to a SINGLE path (no hard
 * edges to cut on) and averages region colours on flat art. Quantizing first
 * is what gives it the edges it needs, in both cases.
 */
export async function traceImageSrc(src, opts = {}) {
  let imgd = await imageDataFromSrc(src, opts.maxDim);
  const nColors = opts.colors == null ? 8 : opts.colors;
  // ORDER MATTERS: the palette + flatness test come from the ORIGINAL pixels
  // (a smooth upscale widens the AA bands so much that the coverage guard
  // misreads flat art as a photo — measured on a 2-color card). Then upscale
  // smoothly and snap the interpolated pixels back to that clean palette:
  // crisp superresolution edges for small text and logos.
  const dom = opts.mode === 'blackwhite' ? null : dominantPalette(imgd, nColors);
  const flat = !!(dom && dom.coverage >= 0.88);
  imgd = upscaleIfSmall(imgd);
  if (opts.mode === 'grayscale') toGray(imgd);
  const pal = opts.mode === 'blackwhite' ? null : (flat ? dom.pal : posterizePalette(imgd, nColors));
  if (pal) snapToPalette(imgd, pal);
  try {
    const vt = await getVtracer();
    const svg = pal
      ? traceFlatLayers(vt, imgd, pal, opts)
      : vt.vectorize_rgba(new Uint8Array(imgd.data.buffer), imgd.width, imgd.height, vtracerOptions(opts));
    if (typeof svg === 'string' && svg.includes('<svg')) return { svg, engine: 'vtracer' };
    throw new Error('empty vtracer output');
  } catch (_) {
    const svg = await traceImageData(imgd, traceOptions(opts));
    return { svg, engine: 'imagetracer' };
  }
}
