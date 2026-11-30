/**
 * Paper surface — the Typst-typeset view of the document.
 *
 * Split view: WYSIWYG editor left, typeset pages right. Re-typesets
 * idle-debounced after edits (typst.ts wasm — lazy-loaded from jsdelivr on
 * first open, browser-cached after). PDF export compiles the same source —
 * what you preview IS the PDF. A machine-managed `layoutCache` block (page
 * count) is written back to the frontmatter after each compile.
 */
import { exportTypst, TEMPLATES } from './typst.js';
import { applySuggestionsToJson } from './suggest.js';
import { bootTypst, CJK_SCRIPTS } from './typst-boot.js';
import { resolveFormat } from './schema.js';
import { GOOGLE_FONTS } from '../fonts.js';

/* --------------------------------------------------------------- fonts --- */

/** Which CJK scripts a document (body + frontmatter strings) is written in. */
export function cjkScriptsIn(pmJson, fm) {
  let text = '';
  try { text = JSON.stringify(pmJson || null) + JSON.stringify(fm || null); } catch (_) { return []; }
  const keys = CJK_SCRIPTS.filter((s) => s.test.test(text)).map((s) => s.key);
  return keys.includes('jp') || keys.includes('kr') ? keys.filter((k) => k !== 'zh') : keys;
}

/** Human-readable note for the status line while a font set downloads. */
export function fontLoadLabel(keys) {
  const names = CJK_SCRIPTS.filter((s) => keys.includes(s.key)).map((s) => s.label);
  return names.length ? `Loading ${names.join(' + ')} fonts…` : null;
}

/* -------------------------------------------------------------- fonts (D5) */

// Families the engine already carries (its own book + the preloaded Tinos).
const ENGINE_BUILTIN_FAMILIES = new Set([
  'Tinos', 'Times New Roman', 'Libertinus Serif', 'Libertinus Sans',
  'New Computer Modern', 'New Computer Modern Math', 'DejaVu Sans Mono',
  'serif', 'sans', 'mono',
]);

/**
 * D5: TTF urls for every family the document's RESOLVED style table declares
 * that the catalog can serve (@expo-google-fonts publishes real TTFs for the
 * Google Fonts set; the fontsource woff2 the editor uses is unreadable by
 * Typst's book). These join the engine cache key — declaring a new family
 * rebuilds the engine, exactly like a new CJK script.
 */
const SINGLE_WEIGHT_FAMILIES = new Set(['Archivo Black', 'Anton', 'Bebas Neue', 'Pacifico', 'Syne Tactile']);
// Newer @expo-google-fonts releases nest TTFs under weight directories; the
// flat root path 404s for these families (a 404 poisons the family load, so
// the exact path matters — verified against the CDN, not assumed).
const EXPO_TTF_PATH_OVERRIDES = {
  'Syne Tactile': ['400Regular/SyneTactile_400Regular.ttf'],
  // Syne's display weight is the 800 — a 700 substitute is visibly wider at
  // headline sizes (the newsletter title wrapped where the original fit).
  'Syne': ['Syne_400Regular.ttf', 'Syne_700Bold.ttf', 'Syne_800ExtraBold.ttf'],
};

/**
 * Per-FAMILY sources (regular + bold where the family ships one). The Typst
 * engine only needs a flat url list; the Word export needs to know which face
 * belongs to which family so it can embed them under the right name.
 * @returns {{ family: string, regular: string|null, bold: string|null }[]}
 */
export function declaredFontSources(fm) {
  const out = [];
  try {
    const { resolved } = resolveFormat({ fm: fm || {}, templates: TEMPLATES });
    const fams = new Set();
    for (const [k, v] of Object.entries(resolved)) {
      if (!/^style\..+\.font$/.test(k) || !Array.isArray(v)) continue;
      for (const f of v) if (!ENGINE_BUILTIN_FAMILIES.has(f)) fams.add(f);
    }
    for (const fam of fams) {
      const slug = GOOGLE_FONTS[fam];
      if (!slug) continue;
      const base = `https://cdn.jsdelivr.net/npm/@expo-google-fonts/${slug}/`;
      const override = EXPO_TTF_PATH_OVERRIDES[fam];
      if (override) {
        const reg = override.find((u) => /400Regular/.test(u)) || override[0];
        const bold = override.find((u) => /700Bold|800ExtraBold/.test(u)) || null;
        out.push({ family: fam, regular: base + reg, bold: bold ? base + bold : null });
        continue;
      }
      const pascal = fam.replace(/[^A-Za-z0-9]+/g, '');
      out.push({
        family: fam,
        regular: `${base}${pascal}_400Regular.ttf`,
        bold: SINGLE_WEIGHT_FAMILIES.has(fam) ? null : `${base}${pascal}_700Bold.ttf`,
      });
    }
  } catch (_) { /* font escalation is best-effort */ }
  return out;
}

export function declaredFontUrls(fm) {
  const urls = [];
  try {
    const { resolved } = resolveFormat({ fm: fm || {}, templates: TEMPLATES });
    const fams = new Set();
    for (const [k, v] of Object.entries(resolved)) {
      if (!/^style\..+\.font$/.test(k) || !Array.isArray(v)) continue;
      for (const f of v) if (!ENGINE_BUILTIN_FAMILIES.has(f)) fams.add(f);
    }
    for (const fam of fams) {
      const slug = GOOGLE_FONTS[fam];
      if (!slug) continue; // web-safe picks (Georgia…) have no TTF source — documented fallback
      const override = EXPO_TTF_PATH_OVERRIDES[fam];
      if (override) {
        for (const rel of override) urls.push(`https://cdn.jsdelivr.net/npm/@expo-google-fonts/${slug}/${rel}`);
        continue;
      }
      const pascal = fam.replace(/[^A-Za-z0-9]+/g, '');
      urls.push(`https://cdn.jsdelivr.net/npm/@expo-google-fonts/${slug}/${pascal}_400Regular.ttf`);
      // single-weight display faces ship NO 700Bold file — requesting one
      // 404s and (observed live) can poison the family's load entirely
      if (!SINGLE_WEIGHT_FAMILIES.has(fam)) {
        urls.push(`https://cdn.jsdelivr.net/npm/@expo-google-fonts/${slug}/${pascal}_700Bold.ttf`);
      }
    }
  } catch (_) { /* font escalation is best-effort */ }
  return urls;
}

/* ------------------------------------------------------------- vendor ---- */

// Vendored Typst packages, shadowed into the compiler's virtual FS whenever
// the generated source imports them (document-format-schema.md: pinned by
// construction, offline compile path, no package resolver). One fetch per
// session — the file ships in the widget's own folder/bundle.
let marginaliaBytes = null;
export async function vendorShadows(source) {
  if (!source || !source.includes('#import "/marginalia.typ"')) return [];
  if (!marginaliaBytes) {
    const resp = await fetch(new URL('./vendor/marginalia.typ', import.meta.url));
    if (!resp.ok) throw new Error('vendored marginalia fetch failed: http ' + resp.status);
    marginaliaBytes = new Uint8Array(await resp.arrayBuffer());
  }
  return [{ path: '/marginalia.typ', data: marginaliaBytes }];
}

/** The vendored source itself — the .typ DOWNLOAD inlines it in place of the
 *  import line so the exported file stays self-contained. */
export async function inlineVendoredTypst(source) {
  const importLine = '#import "/marginalia.typ": note as __mnote, setup as __mnsetup, wideblock as __mnwide';
  if (!source.includes(importLine)) return source;
  const shadows = await vendorShadows(source);
  const text = new TextDecoder().decode(shadows[0].data);
  return source.replace(importLine, `${text}\n#let __mnote = note\n#let __mnsetup = setup\n#let __mnwide = wideblock`);
}

/* -------------------------------------------------------------- engine --- */

// { scripts: Set<string>, promise } — the live compiler and the CJK scripts it
// was built with. A snippet instance seals its use() providers at the first
// compile, so picking up a newly needed face means building a fresh instance
// (below) rather than mutating this one.
let engine = null;

/**
 * The compiler, built with (at least) the CJK scripts in `need`. Adding a
 * script rebuilds it — the font book is fixed at the first compile — so the
 * shadowed FS is repopulated by the caller on the next compile anyway.
 * Returns { $typst, booting: string[] } where booting lists the scripts whose
 * faces are being fetched by this call.
 */
function ensureTypst(need, fontUrls) {
  const want = new Set(need || []);
  const wantF = new Set(fontUrls || []);
  if (engine && [...want].every((k) => engine.scripts.has(k))
    && [...wantF].every((u) => engine.fonts.has(u))) return { $typst: engine.promise, booting: [] };
  const fresh = [...want].filter((k) => !engine || !engine.scripts.has(k));
  const scripts = new Set([...(engine ? engine.scripts : []), ...want]);
  const fonts = new Set([...(engine ? engine.fonts : []), ...wantF]);
  const next = { scripts, fonts, promise: bootTypst(scripts, [...fonts]) };
  engine = next;
  // a failed boot must not stay cached as the engine (unless already replaced)
  next.promise.catch(() => { if (engine === next) engine = null; });
  return { $typst: next.promise, booting: fresh };
}

/* ---------------------------------------------------- compile supervisor --- */
/*
 * D1: the compiler runs in a WORKER so a pathological source is bounded by
 * worker.terminate() — the only real bound, since the wasm compile holds its
 * thread (a resolved Promise.race would stop nothing). Port of the shipped
 * watchdog shape (eda/js-cells.js): ONE queue for every compile in the
 * widget (preview, check, pdf, print — closes the concurrent shadow/compile
 * interleaving on a shared engine), a soft phase that reports "still
 * typesetting", a hard phase that terminates and respawns lazily, and a
 * per-session fallback to the in-thread engine when Worker construction
 * itself fails (the old behaviour, minus the bound).
 */
const SOFT_MS = 10000;
const HARD_MS = 60000;

const sup = {
  worker: null,
  mode: 'worker', // 'worker' | 'inline' (fallback, sticky per session)
  seq: 0,
  inflight: null, // { id, resolve, reject, hardTimer, softTimer }
  queue: [],
};

function supSpawn() {
  if (sup.worker) return sup.worker;
  const w = new Worker(new URL('./typst-worker.js', import.meta.url), { type: 'module' });
  w.onmessage = (ev) => {
    const d = ev.data || {};
    if (!sup.inflight || d.id !== sup.inflight.id) return;
    const job = supSettle();
    if (d.ok) job.resolve(d);
    else job.reject(new Error(d.error || 'compile failed'));
  };
  w.onerror = () => {
    // construction-adjacent failure (module load, CSP): fall back for the
    // session rather than looping
    const job = supSettle();
    try { w.terminate(); } catch (_) {}
    sup.worker = null;
    sup.mode = 'inline';
    if (job) job.reject(new Error('__worker_unavailable__'));
  };
  sup.worker = w;
  return w;
}

function supSettle() {
  const job = sup.inflight;
  if (job) {
    clearTimeout(job.hardTimer);
    clearTimeout(job.softTimer);
    sup.inflight = null;
  }
  supPump();
  return job;
}

function supPump() {
  if (sup.inflight || !sup.queue.length) return;
  const next = sup.queue.shift();
  next.start();
}

/** Kill the current compile (watchdog overrun or an explicit user Stop). */
export function cancelTypeset(reason) {
  const job = sup.inflight;
  if (!job) return false;
  try { if (sup.worker) sup.worker.terminate(); } catch (_) {}
  sup.worker = null; // lazy respawn on the next job
  supSettle();
  job.reject(new Error(reason || 'typeset cancelled'));
  return true;
}

async function inlineRun(req) {
  // the pre-worker path, kept as the sticky fallback: bounded only by the
  // shadow-fetch deadlines, not by a terminate()
  const { $typst } = ensureTypst(req.scripts, req.fonts);
  const t = await $typst;
  for (const sh of req.shadows) await t.mapShadow(sh.path, sh.data instanceof Uint8Array ? sh.data : new Uint8Array(sh.data));
  if (req.op === 'pdf') {
    const pdf = await t.pdf({ mainContent: req.source });
    if (!pdf) throw new Error('PDF compile failed');
    return { pdf };
  }
  return { svg: await t.svg({ mainContent: req.source }) };
}

/**
 * Run one compile through the supervisor. `onSoft` fires once when the soft
 * deadline passes (the compile keeps running); the hard deadline terminates
 * the worker and rejects with a timeout error.
 */
function typstRun(req, { onSoft, hardMs = HARD_MS } = {}) {
  if (sup.mode === 'inline') return inlineRun(req);
  return new Promise((resolve, reject) => {
    const id = ++sup.seq;
    const start = () => {
      let w;
      try { w = supSpawn(); } catch (_) {
        sup.mode = 'inline';
        inlineRun(req).then(resolve, reject);
        return;
      }
      sup.inflight = {
        id,
        resolve,
        reject,
        softTimer: setTimeout(() => { try { onSoft && onSoft(); } catch (_) {} }, SOFT_MS),
        hardTimer: setTimeout(() => {
          cancelTypeset('typeset timed out after ' + Math.round(hardMs / 1000) + 's — the compiler was stopped; it restarts on the next edit');
        }, hardMs),
      };
      try {
        // ArrayBuffers are COPIED, not transferred: the image cache and the
        // bibtex bytes are reused by the next compile after a terminate()
        w.postMessage({ id, op: req.op, source: req.source, scripts: req.scripts, fonts: req.fonts, shadows: req.shadows });
      } catch (e) {
        supSettle();
        sup.mode = 'inline';
        inlineRun(req).then(resolve, reject);
      }
    };
    sup.queue.push({ start });
    supPump();
  }).catch((e) => {
    if (e && e.message === '__worker_unavailable__') return inlineRun(req);
    throw e;
  });
}

/* ------------------------------------------------------------- images ---- */

const imageCache = new Map(); // url → { path, data } | { failed: true }
let imageSeq = 0;

/** One deadline per URL — a hanging fetch used to wedge the pane PERMANENTLY
 *  before wasm ever ran (busyRef never released because the await never
 *  returned). The content:// branch is not a fetch, so it gets a race. */
const IMG_FETCH_MS = 15000;
const withDeadline = (promise, ms, what) => Promise.race([
  promise,
  new Promise((_, rej) => setTimeout(() => rej(new Error(what + ' timed out after ' + ms + 'ms')), ms)),
]);

/**
 * Fetch doc images (CORS permitting) → { images: Map(url → vfs path),
 * shadows: [{ path, data }] }. Engine-free: the SHADOWS are handed to the
 * supervisor per compile, so a terminated worker or a rebuilt engine is
 * repopulated by construction — the old one-call-site-per-artifact pattern
 * (four mapShadow sites, each missing the others' files) is gone.
 */
export async function fetchImages(pmJson, { signal } = {}) {
  const urls = [];
  const visit = (n) => {
    if (n.type === 'docFigure' && n.attrs && n.attrs.src) urls.push(n.attrs.src);
    if (n.type === 'image' && n.attrs && n.attrs.src) urls.push(n.attrs.src);
    (n.content || []).forEach(visit);
  };
  (pmJson.content || []).forEach(visit);
  const images = new Map();
  const shadows = [];
  const failures = [];
  for (const url of urls) {
    if (signal && signal.aborted) break;
    if (!imageCache.has(url)) {
      try {
        let buf, ext;
        const MIME_EXT = { 'image/png': 'png', 'image/jpeg': 'jpeg', 'image/gif': 'gif', 'image/svg+xml': 'svg', 'image/webp': 'webp' };
        if (url.startsWith('content://')) {
          // portal-stored upload — bytes come from the host, not fetch()
          const { resolveContent } = await import('./upload.js');
          const rec = await withDeadline(resolveContent(url.slice('content://'.length)), IMG_FETCH_MS, 'image ' + url.slice(0, 40));
          buf = new Uint8Array(await rec.blob.arrayBuffer());
          ext = MIME_EXT[rec.blob.type] || 'png';
        } else if (url.startsWith('data:')) {
          // data: URI — the format is in the MIME type, NOT a file extension.
          const mime = (url.match(/^data:([^;,]+)/) || [, ''])[1].toLowerCase();
          ext = MIME_EXT[mime] || 'png';
          const resp = await fetch(url, { signal });
          buf = new Uint8Array(await resp.arrayBuffer());
        } else {
          const resp = await fetch(url, { mode: 'cors', signal: signal || AbortSignal.timeout(IMG_FETCH_MS) });
          if (!resp.ok) throw new Error('http ' + resp.status);
          buf = new Uint8Array(await resp.arrayBuffer());
          ext = (url.split('?')[0].match(/\.(png|jpe?g|gif|svg|webp)$/i) || [, 'png'])[1].toLowerCase();
          if (ext === 'jpg') ext = 'jpeg';
        }
        const path = `/img${imageSeq++}.${ext}`;
        imageCache.set(url, { path, data: buf });
      } catch (e) {
        if (e && e.name === 'AbortError') throw e;
        imageCache.set(url, { failed: true });
      }
    }
    const rec = imageCache.get(url);
    if (rec && !rec.failed) { images.set(url, rec.path); shadows.push({ path: rec.path, data: rec.data }); }
    else if (rec && rec.failed) failures.push(url);
  }
  return { images, shadows, failures };
}

/* ------------------------------------------------------ error parsing ---- */

/**
 * typst.ts throws Rust debug strings like
 *   [SourceDiagnostic { severity: Error, span: Span(…), message: "unknown
 *   variable: ot", trace: [], hints: ["…"] }]
 * Parse them into readable diagnostics and best-effort locate the document
 * block that produced each (token search over the generated source + the
 * serializer's line map).
 */
export function parseTypstDiagnostics(raw, source, map) {
  const out = [];
  const s = String((raw && raw.message) || raw || '');
  const diagRe = /SourceDiagnostic\s*\{\s*severity:\s*(\w+)[\s\S]*?message:\s*"((?:[^"\\]|\\.)*)"(?:[\s\S]*?hints:\s*\[([\s\S]*?)\])?\s*\}/g;
  let m;
  while ((m = diagRe.exec(s))) {
    const message = m[2].replace(/\\"/g, '"');
    const hints = m[3] ? [...m[3].matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((h) => h[1].replace(/\\"/g, '"')) : [];
    out.push({ severity: m[1], message, hints, block: locateBlock(message, source, map) });
  }
  if (!out.length) out.push({ severity: 'Error', message: s.slice(0, 400), hints: [], block: null });
  return out;
}

function locateBlock(message, source, map) {
  if (!source || !map || !map.length) return null;
  const tok = (message.match(/(?:variable|function|field|label|module)\s*:?\s*`?([A-Za-z][\w.:-]*)/) || message.match(/`([^`]+)`/) || [])[1];
  if (!tok || tok.length < 2) return null;
  const needle = new RegExp('(^|[^\\w])' + tok.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '($|[^\\w])');
  const lines = source.split('\n');
  for (let i = 0; i < lines.length; i++) {
    if (!needle.test(lines[i])) continue;
    const lineNo = i + 1;
    let best = null;
    for (const e of map) { if (e.line <= lineNo) best = e.block; else break; }
    return best;
  }
  return null;
}

/* -------------------------------------------------------------- pane ----- */

// Module-scope component: a STABLE type across App re-renders. An inline
// definition remounts the pane on EVERY transaction/selection change —
// restarting compiles and flickering the rendered pages on each keystroke.
function PaneImpl({ React, html, kit, getEditor, getDocJson, getFrontmatter, getRefs, registerPoke, onPages, onJumpToBlock, onJumpToIssue }) {
  const { useState, useEffect, useRef } = React;
  {
    const [state, setState] = useState('loading'); // loading | typesetting | fresh | error
    const [note, setNote] = useState(null); // font download in flight
    const [errors, setErrors] = useState([]);
    const [warnings, setWarnings] = useState([]);
    const hostRef = useRef(null);
    // Preview zoom — pinch (touch), trackpad pinch (ctrl/⌘ wheel), double-tap.
    // The COMMITTED zoom is width-based (the svg relays out crisp and native
    // scrolling is the pan); DURING a gesture the wrap rides a compositor
    // transform so the page stays glued to the fingers — scale around the
    // MOVING midpoint is zoom and pan in one (the standard pinch transform;
    // anchoring at each event's midpoint without translating is what made the
    // first cut feel like ice). On release the gesture commits back to width
    // + scroll and the transform clears, so the page re-rasterizes sharp.
    // rect() is VISUAL and offset*/scroll* are LAYOUT: all math here uses
    // layout metrics captured at gesture start, never the transformed rect.
    const paneRef = useRef(null);
    const zoomRef = useRef(1);
    const gestRef = useRef(null); // live gesture, null between
    const wrapEl = () => (hostRef.current && hostRef.current.firstChild) || null;
    const beginGesture = (mx, my) => {
      const pane = paneRef.current;
      const wrap = wrapEl();
      if (!pane || !wrap) return null;
      const z0 = zoomRef.current;
      const scroll0 = { l: pane.scrollLeft, t: pane.scrollTop };
      const off = { l: wrap.offsetLeft, t: wrap.offsetTop };
      const g = {
        wrap, z0, scroll0, off,
        wrapW: wrap.offsetWidth, wrapH: wrap.offsetHeight,
        // scroll extent at s=1 — the wrap is the only child that scales, so
        // the extent grows by exactly the wrap's own growth
        contentW: pane.scrollWidth, contentH: pane.scrollHeight,
        paneW: pane.clientWidth, paneH: pane.clientHeight,
        // the content point (layout px) under the anchor — glued from here on
        c: { x: scroll0.l + mx - off.l, y: scroll0.t + my - off.t },
        s: 1, tx: 0, ty: 0,
      };
      wrap.style.willChange = 'transform';
      gestRef.current = g;
      return g;
    };
    const moveGesture = (g, s, mx, my) => {
      // scale clamped so the committed zoom stays in [1, 5]
      g.s = Math.min(5 / g.z0, Math.max(1 / g.z0, s));
      // glue: the anchored content point must sit under (mx,my) at scale s.
      // From m = off − scroll0 + T + s·c, solve for the translate T:
      let tx = mx - g.off.l + g.scroll0.l - g.s * g.c.x;
      let ty = my - g.off.t + g.scroll0.t - g.s * g.c.y;
      // keep the equivalent scroll (scroll0 − T) inside the scrollable range —
      // hard edges during the gesture instead of a snap at release
      const maxX = Math.max(0, g.contentW - g.wrapW + g.wrapW * g.s - g.paneW);
      const maxY = Math.max(0, g.contentH - g.wrapH + g.wrapH * g.s - g.paneH);
      tx = Math.min(g.scroll0.l, Math.max(g.scroll0.l - maxX, tx));
      ty = Math.min(g.scroll0.t, Math.max(g.scroll0.t - maxY, ty));
      g.tx = tx; g.ty = ty;
      g.wrap.style.transformOrigin = '0 0';
      g.wrap.style.transform = 'translate(' + tx + 'px, ' + ty + 'px) scale(' + g.s + ')';
    };
    const endGesture = () => {
      const g = gestRef.current;
      if (!g) return;
      gestRef.current = null;
      const pane = paneRef.current;
      // a recompile swapped the wrap mid-gesture: nothing to commit — the
      // rebuild already laid out at the committed zoom
      if (!pane || wrapEl() !== g.wrap) return;
      const z = Math.min(5, Math.max(1, g.z0 * g.s));
      zoomRef.current = z;
      g.wrap.style.transform = '';
      g.wrap.style.willChange = '';
      g.wrap.style.width = (z * 100) + '%';
      // transform-origin 0 0 ⇒ committed layout = gesture frame shifted by T,
      // so the scroll that keeps every point in place is exactly scroll0 − T
      pane.scrollLeft = g.scroll0.l - g.tx;
      pane.scrollTop = g.scroll0.t - g.ty;
    };
    // double-tap: the same machinery driven by a clock instead of fingers
    const animateTo = (zTarget, mx, my) => {
      const g = gestRef.current || beginGesture(mx, my);
      if (!g) return;
      const from = g.s;
      const to = Math.min(5 / g.z0, Math.max(1 / g.z0, zTarget / g.z0));
      const t0 = performance.now();
      const D = 180;
      const step = (now) => {
        if (gestRef.current !== g) return; // a real gesture took over
        const k = Math.min(1, (now - t0) / D);
        const e = 1 - Math.pow(1 - k, 3); // easeOutCubic
        moveGesture(g, from + (to - from) * e, mx, my);
        if (k < 1) requestAnimationFrame(step);
        else endGesture();
      };
      requestAnimationFrame(step);
    };
    useEffect(() => {
      const pane = paneRef.current;
      if (!pane) return;
      let pinchD = 0;
      let wheelTimer = null;
      let lastTap = 0;
      const dist = (a, b) => Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
      const paneXY = (cx, cy) => {
        const r = pane.getBoundingClientRect();
        return [cx - r.left, cy - r.top];
      };
      const onTouchStart = (e) => {
        if (e.touches.length !== 2) return;
        if (wheelTimer) { clearTimeout(wheelTimer); wheelTimer = null; endGesture(); }
        const [a, b] = [e.touches[0], e.touches[1]];
        const [mx, my] = paneXY((a.clientX + b.clientX) / 2, (a.clientY + b.clientY) / 2);
        pinchD = dist(a, b);
        beginGesture(mx, my);
      };
      const onTouchMove = (e) => {
        const g = gestRef.current;
        if (e.touches.length !== 2 || !g || !pinchD) return;
        // a native pan already in flight makes the event non-cancelable;
        // fighting it would double every movement — stand down for that frame
        if (!e.cancelable) return;
        e.preventDefault();
        const [a, b] = [e.touches[0], e.touches[1]];
        const d = dist(a, b);
        const [mx, my] = paneXY((a.clientX + b.clientX) / 2, (a.clientY + b.clientY) / 2);
        // INCREMENTAL scale, rebased every move: identical to the finger ratio
        // while unclamped, and at the clamp the baseline keeps tracking the
        // fingers so reversing responds on the very next move
        moveGesture(g, g.s * (d / pinchD), mx, my);
        pinchD = d;
      };
      const onTouchEnd = (e) => {
        if (e.touches.length < 2 && gestRef.current) { pinchD = 0; endGesture(); }
        // double-tap on the pages: animate between fit width and readable
        if (e.changedTouches.length === 1 && e.touches.length === 0) {
          const t = e.changedTouches[0];
          const el = t.target && t.target.closest ? t.target.closest('.paper-pages') : null;
          const now = Date.now();
          if (el && now - lastTap < 300) {
            const [mx, my] = paneXY(t.clientX, t.clientY);
            animateTo(zoomRef.current > 1.05 ? 1 : 2.2, mx, my);
            lastTap = 0;
          } else lastTap = el ? now : 0;
        }
      };
      const onWheel = (e) => {
        if (!e.ctrlKey && !e.metaKey) return; // plain wheel = native scroll
        e.preventDefault();
        const [mx, my] = paneXY(e.clientX, e.clientY);
        const g = gestRef.current || beginGesture(mx, my);
        if (!g) return;
        // fresh anchor per event (desktop convention): whatever sits under
        // the cursor RIGHT NOW stays put, wherever the cursor has wandered
        g.c = {
          x: (g.scroll0.l + mx - g.off.l - g.tx) / g.s,
          y: (g.scroll0.t + my - g.off.t - g.ty) / g.s,
        };
        moveGesture(g, g.s * Math.exp(-e.deltaY * 0.009), mx, my);
        if (wheelTimer) clearTimeout(wheelTimer);
        wheelTimer = setTimeout(() => { wheelTimer = null; endGesture(); }, 140);
      };
      // Safari's proprietary gesture events would page-zoom the frame itself
      const eatGesture = (e) => e.preventDefault();
      pane.addEventListener('touchstart', onTouchStart, { passive: true });
      pane.addEventListener('touchmove', onTouchMove, { passive: false });
      pane.addEventListener('touchend', onTouchEnd, { passive: true });
      pane.addEventListener('touchcancel', onTouchEnd, { passive: true });
      pane.addEventListener('wheel', onWheel, { passive: false });
      pane.addEventListener('gesturestart', eatGesture);
      pane.addEventListener('gesturechange', eatGesture);
      return () => {
        pane.removeEventListener('touchstart', onTouchStart);
        pane.removeEventListener('touchmove', onTouchMove);
        pane.removeEventListener('touchend', onTouchEnd);
        pane.removeEventListener('touchcancel', onTouchEnd);
        pane.removeEventListener('wheel', onWheel);
        pane.removeEventListener('gesturestart', eatGesture);
        pane.removeEventListener('gesturechange', eatGesture);
      };
    }, []);
    const lastCompileRef = useRef(null);
    const timerRef = useRef(null);
    const busyRef = useRef(false);
    const queuedRef = useRef(false);
    const abortRef = useRef(null); // aborts the image fetches on unmount

    const compile = async () => {
      const editor = getEditor();
      if (!editor || !hostRef.current) return;
      if (busyRef.current) { queuedRef.current = true; return; }
      busyRef.current = true;
      setState((s) => (s === 'loading' ? 'loading' : 'typesetting')); // real compile begins
      try {
        const fm = await getFrontmatter();
        const refs = getRefs();
        // the paper IS the camera-ready artifact — render as-if-accepted. The
        // source of truth is getDocJson (live editor, or the markdown buffer
        // while MD source mode is on); fall back to the editor directly.
        const pmJson = getDocJson ? getDocJson() : applySuggestionsToJson(editor.getJSON());
        if (!pmJson) { busyRef.current = false; if (queuedRef.current) { queuedRef.current = false; schedule(); } return; }
        if (abortRef.current) abortRef.current.abort();
        const ac = new AbortController();
        abortRef.current = ac;
        const scripts = cjkScriptsIn(pmJson, fm);
        const fonts = declaredFontUrls(fm);
        const { images, shadows, failures } = await fetchImages(pmJson, { signal: ac.signal });
        const { source, bibtex, map, warnings: warns } = exportTypst(pmJson, fm, refs, { images, withMap: true });
        lastCompileRef.current = { source, map };
        // A blocked/offline image used to degrade to a grey box SILENTLY —
        // same failure class as an unresolved reference, same surface.
        setWarnings([...(warns || []), ...(failures || []).map((u) => ({
          text: `Image could not be fetched (blocked or offline): ${u.length > 60 ? u.slice(0, 57) + '…' : u} — upload or paste it so it stores durably`,
          kind: 'image', url: u,
        }))]);
        if (bibtex != null) shadows.push({ path: '/refs.bib', data: new TextEncoder().encode(bibtex) });
        shadows.push(...await vendorShadows(source));
        const { svg } = await typstRun(
          { op: 'svg', source, scripts, fonts, shadows },
          { onSoft: () => setNote('Still typesetting — long documents and pathological sources take a while…') },
        );
        const pages = (svg.match(/class="typst-page"/g) || []).length || 1;
        if (hostRef.current) {
          // one svg holds ALL pages stacked — wrap it and overlay gap bands at
          // page boundaries (percentage tops track responsive scaling)
          hostRef.current.innerHTML = `<div class="paper-svgwrap">${svg}</div>`;
          const wrap = hostRef.current.firstChild;
          if (zoomRef.current !== 1) wrap.style.width = (zoomRef.current * 100) + '%';
          const svgEl = wrap.querySelector('svg');
          if (svgEl) { svgEl.style.width = '100%'; svgEl.style.height = 'auto'; svgEl.style.display = 'block'; }
          for (let i = 1; i < pages; i++) {
            const sep = document.createElement('div');
            sep.className = 'paper-pagebreak';
            sep.style.top = (i * 100 / pages) + '%';
            wrap.appendChild(sep);
          }
        }
        // page count → layoutCache (machine-managed hint in the frontmatter)
        if (onPages) onPages(pages);
        setState('fresh'); setErrors([]);
      } catch (e) {
        const last = lastCompileRef.current || {};
        setState('error');
        setErrors(parseTypstDiagnostics(e, last.source, last.map));
      } finally {
        setNote(null);
        busyRef.current = false;
        if (queuedRef.current) { queuedRef.current = false; schedule(); }
      }
    };
    const schedule = () => {
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(compile, 900);
    };

    useEffect(() => {
      const editor = getEditor();
      compile();
      const onUpd = () => schedule(); // status flips only when the compile fires
      if (editor) editor.on('update', onUpd);
      const onMeta = () => schedule();
      kit.meta.observe(onMeta);
      // MD source mode freezes the live editor; the source editor pokes here so
      // the preview recompiles from the markdown buffer as the user types.
      if (registerPoke) registerPoke(() => schedule());
      return () => {
        if (editor) editor.off('update', onUpd); kit.meta.unobserve(onMeta);
        if (registerPoke) registerPoke(null);
        if (timerRef.current) clearTimeout(timerRef.current);
        if (abortRef.current) abortRef.current.abort();
      };
    }, []);

    return html`<div class="paper-pane" ref=${paneRef}>
      <div class="paper-status">
        ${note || (state === 'loading' ? 'Loading typesetting engine…' : state === 'typesetting' ? 'Typesetting…' : state === 'error' ? 'Typeset failed' : 'Typeset · up to date')}
        ${state === 'typesetting' || state === 'loading' ? html`<button class="paper-stop" title="Stop this typeset (the compiler restarts on the next edit)"
          onClick=${() => cancelTypeset('typeset stopped')}>Stop</button>` : null}
      </div>
      ${state !== 'error' && warnings.length ? html`<div class="paper-warn">
        <b>Typeset with ${warnings.length} issue${warnings.length === 1 ? '' : 's'}</b>
        ${warnings.slice(0, 4).map((w, i) => html`<button key=${i} class="paper-warn-row" title="Show in document"
          onClick=${() => onJumpToIssue && onJumpToIssue(w)}>${w.text} →</button>`)}
        ${warnings.length > 4 ? html`<div class="paper-warn-more">+ ${warnings.length - 4} more — see Problems in the References panel</div>` : null}
      </div>` : null}
      ${state === 'error' ? html`<div class="paper-errors">
        ${errors.map((er, i) => html`<div key=${i} class="paper-err">
          <div class="paper-err-msg">${er.message}</div>
          ${er.hints.map((h, j) => html`<div key=${j} class="paper-err-hint">${h}</div>`)}
          ${er.block != null && onJumpToBlock
            ? html`<button class="paper-err-jump" onClick=${() => onJumpToBlock(er.block)}>Show in document →</button>`
            : null}
        </div>`)}
      </div>` : null}
      <div class="paper-pages" ref=${hostRef}></div>
    </div>`;
  }
}

export function createPaperPane(props) {
  return props.html`<${PaneImpl} ...${props} />`;
}

/* ---------------------------------------------------------- PDF export --- */

/**
 * Compile the document exactly as the preview does and report what broke, without
 * rendering anything. This exists because a bad edit could take the typeset preview
 * down ("Typeset failed: unclosed delimiter") while every other agent-facing read -
 * get-doc, get-outline, export - looked perfectly healthy, so nothing an agent could
 * call would notice. Same pipeline as exportPdf/the preview pane: same pmJson, same
 * images, same template, so a pass here means the PDF compiles.
 * Returns { ok, errors: [{ severity, message, hints, block }], source }.
 */
export async function typesetCheck({ editor, fm, refs, docJson }) {
  const pmJson = docJson || applySuggestionsToJson(editor.getJSON());
  const scripts = cjkScriptsIn(pmJson, fm);
  const fonts = declaredFontUrls(fm);
  const { images, shadows } = await fetchImages(pmJson, {});
  const { source, bibtex, map } = exportTypst(pmJson, fm, refs, { images, withMap: true });
  if (bibtex != null) shadows.push({ path: '/refs.bib', data: new TextEncoder().encode(bibtex) });
  shadows.push(...await vendorShadows(source));
  try {
    const { svg } = await typstRun({ op: 'svg', source, scripts, fonts, shadows }, {});
    if (!svg) return { ok: false, errors: [{ severity: 'Error', message: 'compile produced no output', hints: [], block: null }], source };
    return { ok: true, errors: [], source };
  } catch (e) {
    return { ok: false, errors: parseTypstDiagnostics(e, source, map), source };
  }
}

/** Compile the document and hand back the stacked-pages SVG (the preview's
 *  own render) — the template shelf rasterizes page 1 into its thumbnail. */
export async function renderTypesetSvg({ editor, fm, refs, docJson }) {
  const pmJson = docJson || applySuggestionsToJson(editor.getJSON());
  const scripts = cjkScriptsIn(pmJson, fm);
  const fonts = declaredFontUrls(fm);
  const { images, shadows } = await fetchImages(pmJson, {});
  const { source, bibtex } = exportTypst(pmJson, fm, refs, { images });
  if (bibtex != null) shadows.push({ path: '/refs.bib', data: new TextEncoder().encode(bibtex) });
  shadows.push(...await vendorShadows(source));
  const { svg } = await typstRun({ op: 'svg', source, scripts, fonts, shadows }, {});
  return { svg: svg || '' };
}

/** The PDF bytes, with no side effect. Split out of exportPdf so an AGENT can
 *  obtain the typeset document (`render`) instead of only a human being able to
 *  trigger a download — there was no way to look at the output from outside. */
export async function buildPdf({ editor, fm, refs, docJson }) {
  const pmJson = docJson || applySuggestionsToJson(editor.getJSON());
  const scripts = cjkScriptsIn(pmJson, fm);
  const fonts = declaredFontUrls(fm);
  const { images, shadows } = await fetchImages(pmJson, {});
  const { source, bibtex } = exportTypst(pmJson, fm, refs, { images });
  if (bibtex != null) shadows.push({ path: '/refs.bib', data: new TextEncoder().encode(bibtex) });
  shadows.push(...await vendorShadows(source));
  const { pdf } = await typstRun({ op: 'pdf', source, scripts, fonts, shadows }, { hardMs: 120000 });
  if (!pdf) throw new Error('PDF compile failed');
  return pdf;
}

export async function exportPdf({ editor, fm, refs, name }) {
  const pdf = await buildPdf({ editor, fm, refs });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([pdf], { type: 'application/pdf' }));
  a.download = (name || 'document') + '.pdf'; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  return pdf.length;
}

/* ------------------------------------------------------------- printing --- */

/**
 * Print the typeset paper INTO A POPUP the caller opened synchronously in
 * the click handler. The popup is the only sandbox-proof print vehicle: the
 * canvas tier deliberately withholds `allow-modals` (window.print() is
 * silently swallowed), and it must be opened BEFORE the compile — transient
 * user activation expires after a few seconds, so a popup opened after a
 * slow typeset gets popup-blocked.
 *
 * Layout: each page is a fixed-size clipped window onto ONE blob-url SVG,
 * offset by its page index — one decode, no DOM duplication, no reliance on
 * the browser fragmenting a tall image at exact page boundaries. Typst lays
 * out in pt and typst.ts keeps the viewBox in those units, so viewBox
 * width/pages give the physical @page size directly.
 */
export async function printPaper({ editor, fm, refs, docJson, popup }) {
  if (!popup || popup.closed) throw new Error('printing is blocked here — allow pop-ups for this site and try again');
  const pmJson = docJson || applySuggestionsToJson(editor.getJSON());
  const scripts = cjkScriptsIn(pmJson, fm);
  const fonts = declaredFontUrls(fm);
  const { images, shadows } = await fetchImages(pmJson, {});
  const { source, bibtex } = exportTypst(pmJson, fm, refs, { images });
  if (bibtex != null) shadows.push({ path: '/refs.bib', data: new TextEncoder().encode(bibtex) });
  shadows.push(...await vendorShadows(source));
  const { svg: raw } = await typstRun({ op: 'svg', source, scripts, fonts, shadows }, { hardMs: 120000 });
  if (!raw) throw new Error('typeset produced no pages');
  // The compiler's SVG is written for INLINE injection (the preview pane uses
  // innerHTML): it can carry HTML-only entities — `&nbsp;` in text runs — and
  // lean on the HTML parser's leniency. An <img> blob is parsed as STANDALONE
  // XML, where `&nbsp;` is undefined: the whole image errored and every page
  // printed BLANK. Round-trip through the HTML parser and XMLSerializer to
  // get well-formed standalone markup (literal chars, explicit namespaces).
  const svg = toStandaloneSvg(raw);
  const probeDoc = new DOMParser().parseFromString(svg, 'image/svg+xml');
  const probe = probeDoc.documentElement;
  if (!probe || probe.nodeName === 'parsererror' || probeDoc.querySelector('parsererror')) {
    throw new Error('typeset page markup is not printable');
  }
  const vb = (probe.getAttribute('viewBox') || '').trim().split(/\s+/).map(Number);
  const pages = Math.max(1, (raw.match(/class="typst-page"/g) || []).length);
  const pageW = vb[2] || parseFloat(probe.getAttribute('width')) || 612;
  const pageH = (vb[3] || parseFloat(probe.getAttribute('height')) || 792 * pages) / pages;
  printPagesInto(popup, { svg, pages, pageW, pageH });
  return pages;
}

/** Inline-flavored SVG markup → well-formed STANDALONE SVG (for <img>/blob). */
function toStandaloneSvg(rawMarkup) {
  try {
    const host = document.createElement('div');
    host.innerHTML = rawMarkup; // HTML parser: tolerant of &nbsp; and friends
    const el = host.querySelector('svg');
    return el ? new XMLSerializer().serializeToString(el) : rawMarkup;
  } catch (_) {
    return rawMarkup;
  }
}

/**
 * window.print(), reporting whether the browser actually took it. A blocked
 * (sandboxed) call fires no `beforeprint` and returns immediately — every
 * engine fires beforeprint synchronously before showing the dialog.
 */
// Moved to /widgets/shared/print-kit.js so the docs and pdf apps share ONE
// implementation; re-exported here to keep this module's public surface.
// `popupPrintAvailable` rides along because callers that open their own print
// popup must ask it first: on a cross-origin isolated page `window.open`
// returns null and leaves an orphan tab behind.
export { tryNativePrint, popupPrintAvailable } from '../print-kit.js';

/** Typeset pages → the given popup window, which prints itself once loaded. */
function printPagesInto(w, { svg, pages, pageW, pageH }) {
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  const pagesHtml = Array.from({ length: pages }, (_, i) =>
    `<div class="print-page"><img src="${url}" alt="Page ${i + 1}" style="top: ${-i * pageH}pt"></div>`).join('');
  w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>Print</title>
<style>@page { size: ${pageW}pt ${pageH}pt; margin: 0; } html, body { margin: 0; }
.print-page { position: relative; overflow: hidden; width: ${pageW}pt; height: ${pageH}pt; break-after: page; }
.print-page:last-child { break-after: auto; }
.print-page img { position: absolute; left: 0; display: block; width: ${pageW}pt; }</style></head><body>${pagesHtml}</body></html>`);
  w.document.close();
  let fired = false;
  const go = () => {
    if (fired) return; fired = true;
    try { w.focus(); w.print(); } catch (_) {}
  };
  const imgs = [...w.document.images];
  Promise.all(imgs.map((im) => new Promise((res) => {
    if (im.complete && im.naturalWidth > 0) return res();
    im.addEventListener('load', res, { once: true });
    im.addEventListener('error', res, { once: true });
    setTimeout(res, 3000);
  }))).then(() => setTimeout(go, 120));
  w.addEventListener('afterprint', () => { try { URL.revokeObjectURL(url); w.close(); } catch (_) {} });
  setTimeout(() => { try { URL.revokeObjectURL(url); } catch (_) {} }, 300000); // failsafe
}

export { TEMPLATES };
