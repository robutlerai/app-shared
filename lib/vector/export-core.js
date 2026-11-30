/**
 * Export core — serialization half of the vector export pipeline, shared by
 * every widget built on the vector stack (vector-editor, video-editor). The
 * live SVG world `<g>` IS the document, so SVG export is a serialize of that
 * subtree wrapped in a standalone `<svg>`; rasterization draws the same SVG
 * string through an <img> → canvas. Download/PDF wrappers live per-widget.
 */

const SVG_NS = 'http://www.w3.org/2000/svg';

/**
 * Canvas ceilings for rasterization. A browser refuses (or silently blanks)
 * canvases past a per-axis size and a total-area budget, so BOTH have to be
 * respected — and respected UNIFORMLY. Clamping width and height separately
 * squashes the image: a 12-slide deck row is ~25000×1080, so an independent
 * per-axis clamp shrank X by 6× and Y not at all. `fitScale` returns ONE
 * factor for both axes, so the aspect ratio always survives.
 */
const MAX_DIM = 16384;
const MAX_AREA = 64e6; // ~256 MB of RGBA backing store
export function fitScale(w, h, scale = 2) {
  const W = Math.max(1, w || 1), H = Math.max(1, h || 1);
  return Math.min(scale, MAX_DIM / W, MAX_DIM / H, Math.sqrt(MAX_AREA / (W * H)));
}

/**
 * Replace every <foreignObject> label in `clone` with measured SVG <text>
 * lines from the corresponding LIVE foreignObject. Two reasons:
 *  1. foreignObject TAINTS canvases → PNG/PDF/video rasterization throws.
 *  2. most SVG viewers outside browsers don't render foreignObject at all.
 * Word rects are read from the live DOM (Range.getBoundingClientRect) and
 * mapped into the foreignObject's local space via the inverse screen CTM, so
 * wrapping/justify/rich runs export exactly as rendered.
 */
// Gradient text renders LIVE via CSS (`background:<grad>; background-clip:text;
// color:transparent` — render.js). getComputedStyle then reports color as
// transparent, so a naive fill=color export is INVISIBLE. Parse the CSS gradient
// back into an SVG paint server so exported/rasterized text keeps its gradient.
let _egSeq = 0;
function cssGradientToSvgDef(startEl) {
  // The gradient CSS sits on an ANCESTOR (.ve-label) with background-clip:text;
  // `color:transparent` inherits down to the text node's parent but `background`
  // does NOT — so walk UP to find the gradient-bearing element.
  let ps = null;
  for (let el = startEl, i = 0; el && i < 6; i++, el = el.parentElement) {
    const s = getComputedStyle(el);
    if ((s.webkitBackgroundClip === 'text' || s.backgroundClip === 'text') && /(linear|radial)-gradient\(/.test(s.backgroundImage || '')) { ps = s; break; }
  }
  if (!ps) return null;
  const bg = ps.backgroundImage || '';
  const radial = /radial-gradient/.test(bg);
  const inner = bg.slice(bg.indexOf('(') + 1, bg.lastIndexOf(')'));
  const parts = []; let depth = 0, cur = '';
  for (const ch of inner) { if (ch === '(') depth++; else if (ch === ')') depth--; if (ch === ',' && depth === 0) { parts.push(cur.trim()); cur = ''; } else cur += ch; }
  if (cur.trim()) parts.push(cur.trim());
  let angle = 180, first = 0;
  if (!radial) {
    const p0 = parts[0] || '';
    if (/deg\s*$/.test(p0)) { angle = parseFloat(p0); first = 1; }
    else if (/^to\s/.test(p0)) { const d = p0.replace(/^to\s+/, ''); angle = { top: 0, right: 90, bottom: 180, left: 270 }[d] != null ? { top: 0, right: 90, bottom: 180, left: 270 }[d] : 180; first = 1; }
  } else if (parts[0] && !/(rgb|hsl|#)/.test(parts[0])) { first = 1; }
  const stops = parts.slice(first).map((s) => {
    const mm = s.match(/^(.*?)(?:\s+([\d.]+)%)?$/);
    return { color: ((mm && mm[1]) || s).trim(), pos: (mm && mm[2] != null) ? +mm[2] / 100 : null };
  }).filter((st) => st.color);
  if (stops.length < 2) return null;
  stops.forEach((st, i) => { if (st.pos == null) st.pos = i / (stops.length - 1); });
  const id = 'egt' + (_egSeq++);
  let el;
  if (radial) {
    el = document.createElementNS(SVG_NS, 'radialGradient');
    el.setAttribute('cx', '0.5'); el.setAttribute('cy', '0.5'); el.setAttribute('r', '0.5');
  } else {
    const a = (angle - 90) * Math.PI / 180; const x = Math.cos(a) / 2, y = Math.sin(a) / 2;
    el = document.createElementNS(SVG_NS, 'linearGradient');
    el.setAttribute('x1', (0.5 - x).toFixed(4)); el.setAttribute('y1', (0.5 - y).toFixed(4));
    el.setAttribute('x2', (0.5 + x).toFixed(4)); el.setAttribute('y2', (0.5 + y).toFixed(4));
  }
  el.setAttribute('id', id);
  for (const st of stops) { const s = document.createElementNS(SVG_NS, 'stop'); s.setAttribute('offset', st.pos.toFixed(4)); s.setAttribute('stop-color', st.color); el.appendChild(s); }
  return { fill: `url(#${id})`, def: el };
}

/**
 * Ascent the BROWSER used to lay this text out, read back from canvas (whose
 * font metrics come from the same font object as layout). Needed because a
 * Range rect gives the top of the text box, while glyph outlines are placed on
 * the BASELINE — and deriving that offset from the font file's own ascender
 * drifts (a browser may use win, typo, or hhea metrics depending on the face).
 * Measuring it instead means the outliner never guesses.
 */
let _mctx = null;
function ascentOf(ps) {
  const size = parseFloat(ps.fontSize) || 16;
  try {
    if (!_mctx) _mctx = document.createElement('canvas').getContext('2d');
    _mctx.font = `${ps.fontStyle && ps.fontStyle !== 'normal' ? ps.fontStyle + ' ' : ''}${ps.fontWeight} ${ps.fontSize} ${ps.fontFamily}`;
    const m = _mctx.measureText('Mg');
    if (m && isFinite(m.fontBoundingBoxAscent) && m.fontBoundingBoxAscent > 0) return m.fontBoundingBoxAscent;
  } catch (_) {}
  return size * 0.8;
}

/**
 * Walk the LIVE text nodes under `root` and emit measured <text> into `g`.
 * Shared by the foreignObject path (HTML labels, painted via `color`) and the
 * native-SVG path (gradient and plain <text>, painted via `fill`) — both need
 * the same answer: where the browser actually put every glyph.
 *
 * `perWord` emits one <text> per RUN (a stretch of non-space characters on one
 * visual line) at its own measured origin, plus `data-baseline` and a
 * `data-xs` pen position per character. The default per-LINE form re-joins
 * words with a single space, which is fine for a browser (it re-lays the line
 * out) but useless to the PDF outliner: it has to place every glyph itself.
 */
function emitMeasuredText(root, g, toLocal, { perWord = false, paintProp = 'color', cssGradients = false } = {}) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let tn;
  while ((tn = walker.nextNode())) {
    const sVal = tn.nodeValue;
    if (!sVal || !sVal.trim() || !tn.parentElement) continue;
    const ps = getComputedStyle(tn.parentElement);
    // CSS gradient text → SVG paint server (else color:transparent = invisible)
    const grad = cssGradients ? cssGradientToSvgDef(tn.parentElement) : null;
    if (grad) { let gd = g.querySelector('defs'); if (!gd) { gd = document.createElementNS(SVG_NS, 'defs'); g.insertBefore(gd, g.firstChild); } gd.appendChild(grad.def); }
    // `text-decoration` DRAWS on descendants but does not INHERIT as a computed
    // value, so reading it off the text node's own parent reported `none` and
    // every underline vanished from every export. Walk up to whoever set it.
    let deco = '';
    for (let el = tn.parentElement; el && el !== root.parentElement; el = el.parentElement) {
      const dl = getComputedStyle(el).textDecorationLine;
      if (dl && dl !== 'none') { deco = dl; break; }
    }
    const asc = perWord ? ascentOf(ps) : 0;
    const emit = (str, left, top, xs) => {
      const p0 = toLocal(left, top);
      const t = document.createElementNS(SVG_NS, 'text');
      t.setAttribute('x', p0.x.toFixed(2));
      t.setAttribute('y', p0.y.toFixed(2));
      t.setAttribute('dominant-baseline', 'text-before-edge');
      t.setAttribute('font-family', ps.fontFamily);
      t.setAttribute('font-size', ps.fontSize);
      t.setAttribute('font-weight', ps.fontWeight);
      if (ps.fontStyle !== 'normal') t.setAttribute('font-style', ps.fontStyle);
      if (ps.letterSpacing && ps.letterSpacing !== 'normal') t.setAttribute('letter-spacing', ps.letterSpacing);
      if (deco) t.setAttribute('text-decoration', deco);
      t.setAttribute('fill', grad ? grad.fill : (ps[paintProp] || ps.color));
      if (perWord) {
        // `asc` is in LOCAL units (computed font-size ignores the canvas zoom
        // transform), while `top` is a CLIENT coordinate — so the ascent must
        // be added AFTER mapping, or the baseline lands asc/zoom below the top
        // and every glyph run sinks in proportion to its font size.
        t.setAttribute('data-baseline', (p0.y + asc).toFixed(2));
        if (xs) t.setAttribute('data-xs', xs.join(' '));
      }
      t.textContent = str;
      g.appendChild(t);
    };
    /**
     * Emit `[from, to)` measuring CHARACTER by character, splitting wherever
     * the browser moved to a new line. `\S+` treats a whole Japanese sentence
     * as one "word" (CJK has no spaces), and a Range spanning a soft line
     * break reports the UNION of its line fragments — so a wrapped run
     * collapsed onto the first line's origin and overran the box. Character
     * rects break at the real boundaries and, as a bonus, hand the PDF
     * outliner each glyph's exact pen position.
     */
    const perChar = (from, to) => {
      let run = null;
      const flush = () => { if (run && run.text) emit(run.text, run.left, run.top, run.xs); run = null; };
      for (let i = from; i < to;) {
        const cp = sVal.codePointAt(i);
        const len = cp > 0xffff ? 2 : 1;
        const ch = sVal.slice(i, i + len);
        i += len;
        if (/\s/.test(ch)) { flush(); continue; } // spacing stays the browser's
        const r = document.createRange();
        r.setStart(tn, i - len); r.setEnd(tn, i);
        const rect = r.getBoundingClientRect();
        if (!rect.width && !rect.height) continue;
        const key = Math.round(rect.top);
        if (!run || run.key !== key) { flush(); run = { key, left: rect.left, top: rect.top, text: '', xs: [] }; }
        run.text += ch;
        run.xs.push(+toLocal(rect.left, rect.top).x.toFixed(2));
      }
      flush();
    };
    if (perWord) { perChar(0, sVal.length); continue; }
    // Cheap path: one measurement per word, words grouped into visual lines.
    // A word that WRAPPED reports more than one client rect — only those pay
    // for per-character measurement, so ordinary prose costs what it always did.
    const lines = new Map();
    const re = /\S+/g; let m;
    while ((m = re.exec(sVal))) {
      const r = document.createRange();
      r.setStart(tn, m.index); r.setEnd(tn, m.index + m[0].length);
      if (r.getClientRects().length > 1) { perChar(m.index, m.index + m[0].length); continue; }
      const rect = r.getBoundingClientRect();
      if (!rect.width) continue;
      const key = Math.round(rect.top);
      if (!lines.has(key)) lines.set(key, { left: rect.left, top: rect.top, words: [] });
      const L = lines.get(key);
      L.left = Math.min(L.left, rect.left); L.words.push(m[0]);
    }
    for (const L of lines.values()) emit(L.words.join(' '), L.left, L.top);
  }
}

/** Inverse screen CTM of the space `el` sits in, as a client→local mapper. */
function localMapper(el) {
  try {
    const inv = el.getScreenCTM().inverse();
    return (x, y) => new DOMPoint(x, y).matrixTransform(inv);
  } catch (_) { return null; }
}

export function inlineLabels(liveScope, cloneScope, { perWord = false } = {}) {
  const liveFOs = [...liveScope.querySelectorAll('foreignObject')];
  const cloneFOs = [...cloneScope.querySelectorAll('foreignObject')];
  liveFOs.forEach((fo, i) => {
    const cfo = cloneFOs[i];
    if (!cfo || !cfo.parentNode) return;
    const g = document.createElementNS(SVG_NS, 'g');
    const toLocal = localMapper(fo);
    if (toLocal) emitMeasuredText(fo, g, toLocal, { perWord, paintProp: 'color', cssGradients: true });
    cfo.parentNode.replaceChild(g, cfo);
  });
}

/**
 * The SVG-text counterpart of `inlineLabels`, for the PDF path only.
 *
 * Not every label is a foreignObject: GRADIENT-filled text renders as a real
 * `<text fill="url(#…)">` with per-line and per-run `<tspan>`s (that is the
 * only way the gradient clips to the glyphs). Those are re-measured into flat
 * runs the outliner can consume — otherwise a single gradient headline sent
 * the whole page down the raster fallback.
 *
 * A paint-server fill is `objectBoundingBox`-relative by default, so splitting
 * one string into many elements would restart the gradient on every run. The
 * wrapper is tagged `data-ve-merge` and the outliner fuses the glyph paths
 * back into ONE path, restoring a single continuous gradient across the line.
 */
export function inlineSvgText(liveScope, cloneScope) {
  const live = [...liveScope.querySelectorAll('text')];
  const clones = [...cloneScope.querySelectorAll('text')];
  live.forEach((tx, i) => {
    const ctx = clones[i];
    if (!ctx || !ctx.parentNode) return;
    if (tx.querySelector('textPath')) return; // glyphs on a curve: not this pass
    const g = document.createElementNS(SVG_NS, 'g');
    const toLocal = localMapper(tx.parentNode);
    if (!toLocal) return;
    emitMeasuredText(tx, g, toLocal, { perWord: true, paintProp: 'fill' });
    if (/^url\(/.test(getComputedStyle(tx).fill || '')) g.setAttribute('data-ve-merge', '1');
    ctx.parentNode.replaceChild(g, ctx);
  });
}

/** Standalone SVG string from the live world group (`<g id="world">`). */
export function exportSvgString(svgEl, fontCss) {
  const world = svgEl.querySelector('#world');
  if (!world) return null;
  let bb;
  try { bb = world.getBBox(); } catch (_) { return null; }
  if (!bb.width || !bb.height) return null;
  const pad = 8;
  const clone = world.cloneNode(true);
  clone.removeAttribute('transform'); // strip pan/zoom — export in world coords
  inlineLabels(world, clone); // foreignObject → portable (and raster-safe) <text>
  const xml = new XMLSerializer().serializeToString(clone);
  // embedded @font-face data-URLs → text renders pixel-true everywhere
  const style = fontCss ? `<defs><style>${fontCss}</style></defs>` : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${bb.x - pad} ${bb.y - pad} ${bb.width + pad * 2} ${bb.height + pad * 2}" width="${Math.ceil(bb.width + pad * 2)}" height="${Math.ceil(bb.height + pad * 2)}" font-family="Inter, 'Noto Sans JP', system-ui, sans-serif">${style}${xml}</svg>`;
}

/** Whole-canvas PNG as a Blob (no download) — for host.content exports. */
export function exportPngBlob(svgEl, fontCss, scale = 2) {
  const str = exportSvgString(svgEl, fontCss);
  if (!str) return Promise.resolve(null);
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(new Blob([str], { type: 'image/svg+xml' }));
    const img = new Image();
    img.onload = () => {
      const cv = document.createElement('canvas');
      const k = fitScale(img.width, img.height, scale);
      cv.width = Math.max(1, Math.round(img.width * k)); cv.height = Math.max(1, Math.round(img.height * k));
      const ctx = cv.getContext('2d');
      ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, cv.width, cv.height);
      ctx.drawImage(img, 0, 0, cv.width, cv.height);
      URL.revokeObjectURL(url);
      cv.toBlob((b) => (b ? resolve(b) : reject(new Error('png encode failed'))), 'image/png');
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('rasterize failed')); };
    img.src = url;
  });
}

/**
 * Standalone SVG of ONE node's subtree (frame export). The node's `<g>` is
 * cloned with its outer translate stripped so content sits at (0,0) in a
 * `0 0 w h` viewBox (rotation is intentionally dropped — frames export
 * upright, like Figma).
 */
export function exportNodeSvgString(svgEl, nodeId, node, fontCss, opts = {}) {
  // A caller that hands us a null element gets `null` back, the same answer
  // as "the node is not in this tree". It used to throw "Cannot read
  // properties of null (reading 'querySelector')" from here, one line into a
  // shared module, which named neither the caller nor the node and read like
  // a compositor fault. Callers already treat null as 'serialize failed'.
  if (!svgEl) return null;
  const g = svgEl.querySelector(`#world [data-id="${CSS.escape(nodeId)}"]`);
  if (!g) return null;
  const clone = g.cloneNode(true);
  clone.removeAttribute('transform');
  inlineLabels(g, clone); // raster-safe + viewer-portable text
  const xml = new XMLSerializer().serializeToString(clone);
  // In-frame connectors (pipe-clean P1-2): edges paint on a root-level layer
  // (#world > .ve-edges), so a frame-subtree clone silently DROPPED every
  // connector between this frame's children — the canvas showed them, the
  // frame screenshot/export did not. The caller (which knows the scene graph)
  // passes the ids of edges whose endpoints both live under this frame plus
  // the frame's world origin; those edge groups are cloned in, rebased to
  // frame-local, AFTER the content so z-order matches the canvas.
  let edgeXml = '';
  const eids = Array.isArray(opts.includeEdgeIds) ? opts.includeEdgeIds : [];
  if (eids.length && opts.frameWorld) {
    for (const eid of eids) {
      const eg = svgEl.querySelector(`#world .ve-edges [data-id="${CSS.escape(eid)}"]`);
      if (!eg) continue;
      const ec = eg.cloneNode(true);
      inlineLabels(eg, ec);
      edgeXml += new XMLSerializer().serializeToString(ec);
    }
    if (edgeXml) edgeXml = `<g transform="translate(${-opts.frameWorld.x} ${-opts.frameWorld.y})">${edgeXml}</g>`;
  }
  // Gradient / clip fills on this frame's children reference `url(#id)` defs that
  // live at the #world ROOT (the decor-defs pass), NOT inside this node's <g> —
  // TEXT gradients especially. Without them a gradient fill renders INVISIBLE in
  // the standalone frame SVG. Pull the root-level <defs> in (per-node defs, which
  // live inside a [data-id] group, already ride along in the clone).
  let rootDefs = '';
  try {
    const world = svgEl.querySelector('#world');
    if (world) world.querySelectorAll('defs').forEach((d) => { if (!d.closest('[data-id]')) rootDefs += new XMLSerializer().serializeToString(d); });
  } catch (_) {}
  const w = Math.ceil(node.w), h = Math.ceil(node.h);
  const style = fontCss ? `<defs><style>${fontCss}</style></defs>` : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${node.w} ${node.h}" width="${w}" height="${h}" font-family="Inter, 'Noto Sans JP', system-ui, sans-serif">${style}${rootDefs}${xml}${edgeXml}</svg>`;
}

/** Rasterize one SVG string → PNG data-URL (white background). */
export function svgToPngDataUrl(svgString, w, h, scale = 2) {
  return svgToImageDataUrl(svgString, w, h, scale);
}

/**
 * Rasterize one SVG string → data-URL, white background.
 *
 * `image/jpeg` exists for the PRINT PDF: that path cannot flate-compress its
 * streams (the CMYK shading rewrite needs them readable), so a PNG page went
 * in as ~18 MB of raw samples and a deck's worth of them exhausted the tab.
 * JPEG rides into the PDF as DCTDecode, already compressed, whatever the
 * document's stream settings are.
 */
export function svgToImageDataUrl(svgString, w, h, scale = 2, mime = 'image/png', quality) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(new Blob([svgString], { type: 'image/svg+xml' }));
    const img = new Image();
    img.onload = () => {
      const cv = document.createElement('canvas');
      const k = fitScale(w, h, scale);
      cv.width = Math.max(1, Math.round(w * k)); cv.height = Math.max(1, Math.round(h * k));
      const ctx = cv.getContext('2d');
      ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, cv.width, cv.height);
      ctx.drawImage(img, 0, 0, cv.width, cv.height);
      URL.revokeObjectURL(url);
      try { resolve(cv.toDataURL(mime, quality)); } catch (e) { reject(e); }
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('rasterize failed')); };
    img.src = url;
  });
}
