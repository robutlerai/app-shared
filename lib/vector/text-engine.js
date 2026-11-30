/**
 * Text engine — the publishing-grade text plumbing:
 *
 *  · Google Fonts loader (Fontsource builds on jsdelivr — already in the
 *    widget's CSP). Each face is fetched as an ArrayBuffer and registered via
 *    `FontFace`, so NO `font-src` CSP is needed; the buffers are kept so the
 *    SVG exporter can embed `@font-face` data-URLs for pixel-true exports.
 *  · Rich-text RUNS: `node.rich = [{t, b, i, u, st, c, fs}]` — structured
 *    style spans (Figma-style style runs) serialized from a contentEditable
 *    editor and rendered back as sanitized-by-construction HTML.
 *  · Text-flow measurement (linked text boxes): word-level fit splitting via
 *    an offscreen measuring div.
 */

// ------------------------------------------------------------- fonts ----

// Font loading lives in the SHARED loader now (docs widget uses it too);
// re-exported here so existing imports keep working.
export { GOOGLE_FONTS, ensureFont, ensureFontWeight, fontWeights, nearestWeight, WEIGHT_LABELS, exportFontCss, hasCjk, CJK_FALLBACK, isCjkFamily } from '../fonts.js';
import { GOOGLE_FONTS as GF, hasCjk as _hasCjk, CJK_FALLBACK as _CJK, isCjkFamily as _isCjk } from '../fonts.js';

/**
 * Google fonts referenced by a scene's nodes (for doc-open preloading, and for
 * the @font-face CSS the exporters embed).
 *
 * CJK rides along implicitly: no Latin family in the catalog has kana or
 * hanzi, so a document with Japanese text renders it from whatever the OS
 * supplies (Hiragino here, Yu Gothic there, nothing in a PDF). Reporting the
 * CJK fallback whenever the scene actually contains CJK makes that text a
 * real, embeddable webfont everywhere it matters — same glyphs on screen, in
 * the SVG/PNG exports, and in the PDF outliner.
 */
export function fontsInUse(nodes) {
  const used = new Set();
  let cjk = false;
  for (const id in nodes) {
    const n = nodes[id];
    const f = n.fontFamily;
    if (f && GF[f]) used.add(f);
    if (!cjk && _hasCjk(n.text)) cjk = true;
    for (const r of n.rich || []) {
      if (r.ff && GF[r.ff]) used.add(r.ff);
      if (!cjk && _hasCjk(r.t)) cjk = true;
    }
  }
  if (cjk && ![...used].some(_isCjk)) used.add(_CJK);
  return [...used];
}

// --------------------------------------------------------- rich runs ----

export const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/**
 * Style runs → safe HTML (built from escaped text — nothing user-raw).
 * `paragraphs` (display + measurement) wraps each '\n'-separated PARAGRAPH in a
 * <p> carrying the paragraph-spacing margin (--psp) — a bare <br> can't hold a
 * margin, which is why paragraph spacing did nothing. Default OFF keeps the
 * inline <br> form the contentEditable seed round-trips through (domToRuns).
 */
export function richToHtml(runs, scale = 1, paragraphs = false) {
  const styleOf = (r) => {
    const st = [];
    // numeric per-run weight (`w`) wins; `b` stays the legacy bold flag.
    // Without `w`, Light/ExtraLight applied to a SELECTION quantized to
    // bold-or-not at commit and silently reverted to the base weight.
    if (r.w) st.push('font-weight:' + (parseInt(r.w, 10) || 400));
    else if (r.b) st.push('font-weight:700');
    if (r.i) st.push('font-style:italic');
    const deco = [r.u ? 'underline' : '', r.st ? 'line-through' : ''].filter(Boolean).join(' ');
    if (deco) st.push(`text-decoration:${deco}`);
    if (r.c && /^#[0-9a-fA-F]{3,8}$/.test(r.c)) st.push(`color:${r.c}`);
    if (r.fs) st.push(`font-size:${r.fs * scale}px`);
    if (r.ff) st.push(`font-family:'${String(r.ff).replace(/['"<>]/g, '')}'`);
    // per-run text stroke ({c,w}; w:0 = explicit none overriding the box)
    if (r.sk) st.push(`-webkit-text-stroke:${(+r.sk.w || 0) * scale}px ${/^#[0-9a-fA-F]{3,8}$/.test(r.sk.c || '') ? r.sk.c : 'rgba(0,0,0,0)'}`);
    return st;
  };
  const wrap = (r, bodyHtml) => {
    const st = styleOf(r);
    const sidAttr = r.sid ? ` data-sid="${String(r.sid).replace(/[^\w-]/g, '')}"` : '';
    return (st.length || r.sid) ? `<span${sidAttr} style="${st.join(';')}">${bodyHtml}</span>` : bodyHtml;
  };
  if (!paragraphs) {
    return (runs || []).map((r) => wrap(r, esc(r.t == null ? '' : r.t).replace(/\n/g, '<br/>'))).join('');
  }
  // paragraph mode: split runs on '\n' into <p> blocks (runs straddling a
  // newline are split across paragraphs); each <p> but the last carries --psp.
  const paras = [''];
  for (const r of (runs || [])) {
    String(r.t == null ? '' : r.t).split('\n').forEach((seg, i) => {
      if (i > 0) paras.push('');
      if (seg !== '') paras[paras.length - 1] += wrap(r, esc(seg));
    });
  }
  const last = paras.length - 1;
  return paras.map((p, i) => `<p style="margin:0 0 ${i === last ? '0' : 'var(--psp,0.15em)'}">${p || '<br/>'}</p>`).join('');
}

const LIST_LINE = /^[ \t]*(?:[-*+][ \t]|\d+\.[ \t])/m;
/**
 * Fill a measurer element with the SAME markup render.js draws for a label, so
 * measurement matches the render: rich → paragraph HTML; a plain TEXT node →
 * single-run paragraph HTML (so paragraph spacing measures); a markdown LIST or
 * a non-text (shape) label → plain text.
 */
export function setLabelContent(el, node, text) {
  if (node.rich && node.rich.length) el.innerHTML = richToHtml(node.rich, 1, true);
  else if (node.type === 'text' && !LIST_LINE.test(String(text == null ? '' : text))) el.innerHTML = richToHtml([{ t: String(text == null ? '' : text) }], 1, true);
  else el.textContent = String(text || ' ') || ' ';
}

const rgbToHex = (rgb) => {
  const m = String(rgb).match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
  if (!m) return null;
  return '#' + [m[1], m[2], m[3]].map((v) => (+v).toString(16).padStart(2, '0')).join('');
};

/**
 * Serialize a contentEditable DOM back into style runs. Styles are read
 * RELATIVE to the node's base (base weight/color produce unstyled runs).
 */
export function domToRuns(root, base) {
  const runs = [];
  const baseColor = (base.colorHex || rgbToHex(base.color || '') || '#1f2430').toLowerCase();
  const push = (t, style) => {
    if (!t) return;
    const last = runs[runs.length - 1];
    const key = JSON.stringify({ ...style });
    if (last && last._k === key) { last.t += t; return; }
    runs.push({ t, ...style, _k: key });
  };
  const walk = (el) => {
    for (const ch of el.childNodes) {
      if (ch.nodeType === 3) {
        const ps = ch.parentElement ? getComputedStyle(ch.parentElement) : null;
        const style = {};
        if (ps) {
          // weight RELATIVE to the base: 700 keeps the legacy `b` flag (the
          // minibar Bold toggle), anything else lands as a numeric `w` — so a
          // Light/Medium/Black selection survives the commit round-trip.
          const cw9 = parseInt(ps.fontWeight, 10) || 400;
          const bw9 = base.weight || 400;
          if (cw9 !== bw9) { if (cw9 === 700) style.b = 1; else style.w = cw9; }
          if (ps.fontStyle === 'italic') style.i = 1;
          if (ps.textDecorationLine.includes('underline')) style.u = 1;
          if (ps.textDecorationLine.includes('line-through')) style.st = 1;
          const c = rgbToHex(ps.color);
          if (c && c.toLowerCase() !== baseColor) style.c = c;
          // per-range SIZE (normalize editor zoom back to world units)
          if (base.fontPx) {
            const px = parseFloat(ps.fontSize);
            if (px && Math.abs(px - base.fontPx) > 0.5) style.fs = Math.round(px / (base.z || 1));
          }
          // per-range FONT
          if (base.family) {
            const fam = (ps.fontFamily.split(',')[0] || '').replace(/['"]/g, '').trim();
            const bfam = (String(base.family).split(',')[0] || '').replace(/['"]/g, '').trim();
            if (fam && fam.toLowerCase() !== bfam.toLowerCase()) style.ff = fam;
          }
          // per-range TEXT STROKE (delta vs the box's stroke; 0 = explicit none)
          const swPx = parseFloat(ps.webkitTextStrokeWidth) || 0;
          const bswPx = base.strokePx || 0;
          const swC = swPx > 0 ? (rgbToHex(ps.webkitTextStrokeColor) || '#000000') : null;
          if (Math.abs(swPx - bswPx) > 0.05 || (swPx > 0 && bswPx > 0 && swC && base.strokeHex && swC.toLowerCase() !== String(base.strokeHex).toLowerCase())) {
            style.sk = swPx > 0 ? { w: Math.round((swPx / (base.z || 1)) * 100) / 100, c: swC } : { w: 0 };
          }
        }
        // per-range named text style id (survives the edit round-trip)
        const sidEl = ch.parentElement && ch.parentElement.closest && ch.parentElement.closest('[data-sid]');
        if (sidEl && sidEl.dataset && sidEl.dataset.sid) style.sid = sidEl.dataset.sid;
        push(ch.nodeValue, style);
      } else if (ch.nodeName === 'BR') {
        push('\n', {});
      } else if (ch.nodeType === 1) {
        // block elements BREAK the line BEFORE their content — contentEditable
        // renders "first line<div>second</div>" and the old after-the-fact
        // break lost the first paragraph boundary, merging everything into
        // one (visibly wrong once hyphenation wraps it as a single flow)
        const isBlock = /^(DIV|P|H[1-6]|LI|PRE|BLOCKQUOTE)$/i.test(ch.nodeName);
        if (isBlock && runs.length && !runs[runs.length - 1].t.endsWith('\n')) push('\n', {});
        walk(ch);
      }
    }
  };
  walk(root);
  runs.forEach((r) => delete r._k);
  // merge trailing whitespace-only runs into neighbours
  return runs.filter((r) => r.t !== '');
}

/** True when runs carry any styling beyond plain text. A named-style tag
 *  (`sid`) counts even with zero prop deltas — dropping it would silently
 *  detach the run from its text style on the next commit. */
export const runsAreRich = (runs) => (runs || []).some((r) => r.b || r.w || r.i || r.u || r.st || r.c || r.fs || r.ff || r.sid || r.sk);

export const runsToPlain = (runs) => (runs || []).map((r) => r.t).join('');

// ---------------------------------------------------------- text flow ----

let measureEl = null;
const measurer = () => {
  if (!measureEl) {
    measureEl = document.createElement('div');
    measureEl.style.cssText = 'position:fixed;left:-9999px;top:0;visibility:hidden;box-sizing:border-box;word-break:break-word;white-space:pre-wrap;';
    document.body.appendChild(measureEl);
  }
  return measureEl;
};

/**
 * Word-level overflow split for linked text boxes: how much of `text` fits a
 * `w×h` box with the node's typography? Returns { fit, rest }.
 */
export function measureFit(text, node, w, h) {
  const el = measurer();
  el.style.width = Math.max(10, w - 16) + 'px';
  el.style.fontSize = (node.fontSize || 18) + 'px';
  el.style.lineHeight = String(node.lineHeight || 1.3);
  el.style.fontWeight = String(node.fontWeight || 400);
  el.style.fontFamily = node.fontFamily || "Inter, 'Noto Sans JP', system-ui, sans-serif";
  el.style.letterSpacing = (node.letterSpacing || 0) + 'px';
  // THE RENDERER UPPERCASES WITH CSS, so a measurement that skips
  // text-transform under-measures caps by ~15% — the string wraps to more
  // lines than the fit believed and spills out of the box.
  el.style.textTransform = node.textCase || 'none';
  const limit = Math.max(10, h - 16);
  const words = String(text).split(/(\s+)/); // keep separators
  el.textContent = text;
  if (el.scrollHeight <= limit) return { fit: text, rest: '' };
  let lo = 0, hi = words.length;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    el.textContent = words.slice(0, mid).join('');
    if (el.scrollHeight <= limit) lo = mid; else hi = mid - 1;
  }
  return { fit: words.slice(0, lo).join('').replace(/\s+$/, ''), rest: words.slice(lo).join('').replace(/^\s+/, '') };
}

/**
 * TEXT BOX PADDING → `[t, r, b, l]`. Layered like auto-layout pad: legacy
 * `textPad` (uniform) → `textPadX`/`textPadY` (axes) → `textPadT/R/B/L`
 * (per-side overrides). ONE resolver for render, measurement and the editor —
 * never read the raw fields anywhere else.
 */
export function textPads(node) {
  const base = node.textPad == null ? 8 : node.textPad;
  const px = node.textPadX != null ? node.textPadX : base;
  const py = node.textPadY != null ? node.textPadY : base;
  return [
    node.textPadT != null ? node.textPadT : py,
    node.textPadR != null ? node.textPadR : px,
    node.textPadB != null ? node.textPadB : py,
    node.textPadL != null ? node.textPadL : px,
  ];
}

/**
 * AUTO-HEIGHT measurement: content height at a FIXED width (wrapping) — for
 * re-hugging when the sizing mode or text changes outside the editor.
 */
export function measureWrapHeight(text, node, w) {
  const el = measurer();
  const [pt, pr, pb, pl] = textPads(node);
  el.style.width = Math.max(10, w - pl - pr) + 'px';
  el.style.whiteSpace = 'pre-wrap';
  el.style.fontSize = (node.fontSize || 24) + 'px';
  el.style.lineHeight = String(node.lineHeight || 1.3);
  el.style.fontWeight = String(node.fontWeight || 400);
  el.style.fontFamily = node.fontFamily ? `'${node.fontFamily}', Inter, 'Noto Sans JP', system-ui, sans-serif` : "Inter, 'Noto Sans JP', system-ui, sans-serif";
  el.style.letterSpacing = (node.letterSpacing || 0) + 'px';
  // THE RENDERER UPPERCASES WITH CSS, so a measurement that skips
  // text-transform under-measures caps by ~15% — the string wraps to more
  // lines than the fit believed and spills out of the box.
  el.style.textTransform = node.textCase || 'none';
  el.style.setProperty('--psp', node.paragraphSpacing != null ? node.paragraphSpacing + 'px' : '0.15em');
  // Measure the SAME markup the renderer draws (incl. <p> paragraph spacing) so
  // the box hugs it: rich → paragraphs; a plain TEXT node → single-run
  // paragraphs; a list or non-text label → plain text.
  setLabelContent(el, node, text);
  const h = Math.ceil(el.getBoundingClientRect().height) + pt + pb;
  el.textContent = '';
  return h;
}

/**
 * CLAMP to N wrapped lines: word-level binary search for the longest prefix of
 * `text` that fits `maxLines` lines at width `w` (with the node's typography),
 * appending an ellipsis when truncated. Reuses the offscreen measurer + the same
 * padding model as measureWrapHeight. Returns the (possibly truncated) string;
 * returns `text` unchanged when it already fits. `w` is the box width (px).
 */
export function clampLines(text, node, w, maxLines) {
  const n = Math.max(1, Math.floor(maxLines) || 1);
  const el = measurer();
  const [, pr, , pl] = textPads(node);
  el.style.width = Math.max(10, w - pl - pr) + 'px';
  el.style.whiteSpace = 'pre-wrap';
  el.style.fontSize = (node.fontSize || 24) + 'px';
  const lineH = (node.lineHeight || 1.3);
  el.style.lineHeight = String(lineH);
  el.style.fontWeight = String(node.fontWeight || 400);
  el.style.fontFamily = node.fontFamily ? `'${node.fontFamily}', Inter, 'Noto Sans JP', system-ui, sans-serif` : "Inter, 'Noto Sans JP', system-ui, sans-serif";
  el.style.letterSpacing = (node.letterSpacing || 0) + 'px';
  // THE RENDERER UPPERCASES WITH CSS, so a measurement that skips
  // text-transform under-measures caps by ~15% — the string wraps to more
  // lines than the fit believed and spills out of the box.
  el.style.textTransform = node.textCase || 'none';
  const lineHpx = (node.fontSize || 24) * lineH;
  const limit = lineHpx * n + lineHpx * 0.5; // allow half-line slack for rounding
  const fits = (s) => { el.textContent = s || ' '; return el.getBoundingClientRect().height <= limit; };
  if (fits(text)) { el.style.width = '10px'; return text; }
  const words = String(text).split(/(\s+)/); // keep separators
  let lo = 0, hi = words.length;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (fits(words.slice(0, mid).join('') + '…')) lo = mid; else hi = mid - 1;
  }
  el.style.width = '10px';
  const kept = words.slice(0, lo).join('').replace(/\s+$/, '');
  return (kept ? kept : String(text).slice(0, 1)) + '…';
}

/**
 * AUTO-WIDTH measurement: the box hugs the text (no wrapping) — Figma's
 * auto-width text resize mode. Returns { w, h } incl. padding.
 */
export function measureAutoSize(text, node) {
  const el = measurer();
  const [pt, pr, pb, pl] = textPads(node);
  el.style.width = 'max-content';
  el.style.whiteSpace = 'pre';
  el.style.fontSize = (node.fontSize || 24) + 'px';
  el.style.lineHeight = String(node.lineHeight || 1.3);
  el.style.fontWeight = String(node.fontWeight || 400);
  el.style.fontFamily = node.fontFamily ? `'${node.fontFamily}', Inter, 'Noto Sans JP', system-ui, sans-serif` : "Inter, 'Noto Sans JP', system-ui, sans-serif";
  el.style.letterSpacing = (node.letterSpacing || 0) + 'px';
  // THE RENDERER UPPERCASES WITH CSS, so a measurement that skips
  // text-transform under-measures caps by ~15% — the string wraps to more
  // lines than the fit believed and spills out of the box.
  el.style.textTransform = node.textCase || 'none';
  el.style.setProperty('--psp', node.paragraphSpacing != null ? node.paragraphSpacing + 'px' : '0.15em');
  // Measure the SAME markup the renderer draws (rich/plain paragraphs incl. --psp).
  setLabelContent(el, node, text);
  const r = el.getBoundingClientRect();
  el.style.width = '10px'; el.style.whiteSpace = 'pre-wrap'; el.textContent = ''; // restore + clear for measureFit
  return { w: Math.ceil(r.width) + pl + pr, h: Math.ceil(r.height) + pt + pb };
}
