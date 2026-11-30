/**
 * pdf-export.js — the SVG→PDF preparation pass, shared by every widget on the
 * vector stack. It turns one frame's live DOM into an SVG that svg2pdf can
 * convert FAITHFULLY, by removing the two things svg2pdf gets wrong:
 *
 *  1. TEXT. svg2pdf can only address the 14 PDF standard fonts, so it matches
 *     `font-family` to Helvetica/Times/Courier and writes the string's raw
 *     bytes. For anything outside WinAnsi that is not a substitution, it is
 *     CORRUPTION: a Japanese deck exported as `0½0Õ0È0¦0§0¢` — the UTF-16
 *     code units of ソフトウェア read as Latin-1. So every <text> is replaced
 *     by real glyph OUTLINES here (opentype.js over the same webfont binary
 *     the canvas renders with). Any script, any weight, exactly the glyphs on
 *     screen, no font embedding needed at all.
 *
 *  2. EFFECTS PDF HAS NO OPERATOR FOR. Layer blur, drop shadows, inner
 *     shadows and group masks are CSS/SVG filters; svg2pdf silently drops
 *     them, which is why the deck's soft glow orbs came out as hard-edged
 *     ellipses. Each filtered element is rasterized ON ITS OWN, in place, at
 *     its own bounding box, and swapped for an <image> — so the effect
 *     survives, z-order survives, and everything around it stays vector.
 *
 * The result is a hybrid: vector (and print-scalable) wherever PDF can
 * express the artwork, raster only where it genuinely cannot. Frames the pass
 * cannot make honest — text in a font with no downloadable binary, for
 * instance — report back as "rasterize the whole page" rather than shipping
 * something that looks right in a thumbnail and is wrong up close.
 */

import { inlineLabels, inlineSvgText } from './export-core.js';
import { GOOGLE_FONTS, fontWoffUrl, nearestWeight, fallbackFamiliesFor } from '../fonts.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const XLINK_NS = 'http://www.w3.org/1999/xlink';

// ------------------------------------------------------------- fonts ----

let _otLib = null;
function opentypeLib() {
  if (!_otLib) {
    _otLib = import('https://esm.sh/opentype.js@1.3.4')
      .then((m) => m.default || m)
      .catch((e) => { console.warn('[pdf] opentype.js unavailable — text cannot be outlined', e); return null; });
  }
  return _otLib;
}

const _fontCache = new Map(); // 'Family:weight' → Promise<opentype.Font | null>
// RESOLVED faces only. A prewarm still in flight is present in `_fontCache`
// but is not usable yet, so "is this export going to wait on fonts?" has to
// ask this set — otherwise a warm-but-unfinished load reports the page as
// ready and the label lies about what the pause is.
const _fontReady = new Set();

/**
 * Parsed font for one (family, weight). Fontsource's `.woff` is WOFF1 — plain
 * zlib-compressed SFNT — which opentype.js inflates itself; it rejects WOFF2,
 * which is why the loader resolves the `.woff` sibling rather than reusing the
 * `.woff2` buffer already in memory for rendering.
 */
function loadFont(family, weight) {
  const key = family + ':' + weight;
  if (_fontCache.has(key)) return _fontCache.get(key);
  const p = (async () => {
    if (!GOOGLE_FONTS[family]) return null;
    const [ot, url] = await Promise.all([opentypeLib(), fontWoffUrl(family, weight)]);
    if (!ot || !url) return null;
    try {
      const buf = await (await fetch(url)).arrayBuffer();
      return ot.parse(buf);
    } catch (e) { console.warn('[pdf] could not parse', key, e); return null; }
  })();
  _fontCache.set(key, p);
  p.then(() => _fontReady.add(key), () => _fontReady.add(key));
  return p;
}

/**
 * Start fetching and parsing the faces an export will need, without waiting.
 * The first page otherwise pays for the whole type library in one blocking
 * stretch — a CJK face is a 1.4 MB download that opentype parses
 * synchronously, which is most of the freeze at the start of an export.
 * Called when a vector PDF is chosen, so it overlaps the seconds the user
 * spends in the dialog. Everything is cached, so a wasted warm costs nothing.
 */
export function prewarmOutlineFonts(families, weights = [400, 700]) {
  for (const f of families || []) {
    if (!GOOGLE_FONTS[f]) continue;
    for (const w of new Set((weights || []).map((x) => nearestWeight(f, +x || 400)))) loadFont(f, w);
  }
}

/** `"Poppins", Inter, 'Noto Sans JP', sans-serif` → ['Poppins','Inter','Noto Sans JP',…] */
function familyStack(css) {
  return String(css || '').split(',')
    .map((s) => s.trim().replace(/^["']|["']$/g, ''))
    .filter(Boolean);
}

/**
 * Every catalog font a stack could resolve to, loaded and ordered as the
 * browser would consult them. Per-CHARACTER fallback then mirrors what the
 * canvas actually did: Latin from the document's font, kana and kanji from
 * the CJK family sitting behind it in the same stack.
 *
 * `exact` is false when the stack LEADS with a family that is not in the
 * catalog — a system stack such as `Georgia, 'Times New Roman', serif`. The
 * renderer appends Inter to every stack, so outlining those would quietly
 * redraw a serif document in a sans face at serif spacing. Better to leave
 * that text for svg2pdf, which at least substitutes a serif for a serif.
 */
async function stackFonts(familyCss, weight) {
  const all = familyStack(familyCss);
  const names = all.filter((n) => GOOGLE_FONTS[n]);
  const fonts = await Promise.all(names.map((n) => loadFont(n, nearestWeight(n, weight))));
  return { fonts: fonts.filter(Boolean), exact: !!all.length && !!GOOGLE_FONTS[all[0]] };
}

// ------------------------------------------------------- text outlines ----

const isSpace = (ch) => ch === ' ' || ch === '\t' || ch === '\u00a0' || ch === '\u3000';

/**
 * One <text> → a <path> of glyph outlines (plus decoration rules). Returns
 * false when no font in the stack can draw the string, so the caller can
 * decide what to do instead of silently dropping the text.
 */
function outlineOne(textEl, fonts, { italic }) {
  const str = textEl.textContent || '';
  if (!str.trim() || !fonts.length) return !str.trim();
  const size = parseFloat(textEl.getAttribute('font-size')) || 16;
  const ls = parseFloat(textEl.getAttribute('letter-spacing')) || 0;
  const x0 = parseFloat(textEl.getAttribute('x')) || 0;
  // `data-baseline` is the browser's own baseline (export-core measures it);
  // without it the text came from somewhere else and the font's ascender is
  // the best available estimate.
  const bl = textEl.hasAttribute('data-baseline')
    ? parseFloat(textEl.getAttribute('data-baseline'))
    : (parseFloat(textEl.getAttribute('y')) || 0) + size * (fonts[0].ascender / fonts[0].unitsPerEm);

  // `data-xs` is the pen position the BROWSER used for each character. When
  // it is there, every glyph lands exactly where the canvas drew it and the
  // font's own advances (and letter-spacing, already baked into those
  // positions) are never consulted — no drift can accumulate along a line.
  const xs = (textEl.getAttribute('data-xs') || '').split(/\s+/).filter((s) => s !== '').map(Number);
  const chars = [...str];
  const exact = xs.length === chars.length;

  let d = '', x = x0, prev = null, prevFont = null, drew = false, missed = false;
  chars.forEach((ch, i) => {
    // pick the first font in the stack that actually HAS this character —
    // glyph index 0 is .notdef, i.e. the browser would have fallen through
    const font = fonts.find((f) => f.charToGlyphIndex(ch) > 0) || fonts[0];
    const glyph = font.charToGlyph(ch);
    if (exact) x = xs[i];
    else if (font === prevFont && prev && font.getKerningValue) {
      x += (font.getKerningValue(prev, glyph) / font.unitsPerEm) * size;
    }
    if (!isSpace(ch)) {
      if (font.charToGlyphIndex(ch) > 0) {
        const seg = glyph.getPath(x, bl, size).toPathData(2);
        if (seg) { d += seg; drew = true; }
      } else missed = missed || ch;
    }
    if (!exact) x += ((glyph.advanceWidth || 0) / font.unitsPerEm) * size + ls;
    else x = xs[i] + ((glyph.advanceWidth || 0) / font.unitsPerEm) * size;
    prev = glyph; prevFont = font;
  });
  // A character no available font can draw must NOT be quietly left out —
  // dropping it is the one failure a reader cannot see and cannot recover
  // from. Report the whole run as un-outlinable and let the caller choose
  // between svg2pdf and rasterizing the page.
  if (missed) { console.warn('[pdf] no font has', JSON.stringify(missed), 'for', JSON.stringify(str.slice(0, 24))); return false; }

  const g = document.createElementNS(SVG_NS, 'g');
  const fill = textEl.getAttribute('fill') || '#000';
  if (d) {
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', d);
    path.setAttribute('fill', fill);
    // TrueType winds a glyph's counters (the hole in an "o", every kanji
    // enclosure) OPPOSITE to its outer contour, which is exactly what nonzero
    // reads as a hole — and it is what keeps counters open once many glyphs
    // are merged into one path.
    path.setAttribute('fill-rule', 'nonzero');
    const op = textEl.getAttribute('fill-opacity');
    if (op) path.setAttribute('fill-opacity', op);
    g.appendChild(path);
  }
  // underline / strike: real rules, sized from the font's own post table
  const deco = textEl.getAttribute('text-decoration') || '';
  if (d && /underline|line-through/.test(deco)) {
    const f0 = fonts[0];
    const post = (f0.tables && f0.tables.post) || {};
    const thick = Math.max(0.5, ((post.underlineThickness || f0.unitsPerEm * 0.05) / f0.unitsPerEm) * size);
    const mk = (yy) => {
      const r = document.createElementNS(SVG_NS, 'rect');
      r.setAttribute('x', x0.toFixed(2)); r.setAttribute('y', (yy - thick / 2).toFixed(2));
      r.setAttribute('width', Math.max(0, x - ls - x0).toFixed(2)); r.setAttribute('height', thick.toFixed(2));
      r.setAttribute('fill', fill);
      g.appendChild(r);
    };
    if (/underline/.test(deco)) mk(bl - ((post.underlinePosition || -f0.unitsPerEm * 0.1) / f0.unitsPerEm) * size);
    if (/line-through/.test(deco)) mk(bl - size * 0.3);
  }
  // No italic face is fetched (the loader only pulls `-normal` builds), so
  // slant the outlines the way a browser synthesizes an oblique.
  if (italic) {
    const t = Math.tan(12 * Math.PI / 180);
    g.setAttribute('transform', `matrix(1 0 ${-t} 1 ${(bl * t).toFixed(3)} 0)`);
  }
  textEl.parentNode.replaceChild(g, textEl);
  return true;
}

/**
 * Outline every <text> under `root`. Returns the elements that could NOT be
 * outlined — the caller decides whether they are harmless (plain Latin that
 * svg2pdf can still set in a standard font) or fatal (anything else).
 */
async function outlineText(root, onProgress) {
  const texts = [...root.querySelectorAll('text')];
  if (!texts.length) return [];
  // <textPath> lays glyphs along a curve; that is a layout this pass does not
  // reproduce, so those are left for svg2pdf rather than placed wrongly.
  const doable = texts.filter((t) => !t.querySelector('textPath') && !t.querySelector('tspan'));
  const stacks = new Map();
  for (const t of doable) {
    const fam = t.getAttribute('font-family') || '';
    const wt = parseInt(t.getAttribute('font-weight'), 10) || 400;
    const key = fam + '|' + wt;
    if (!stacks.has(key)) stacks.set(key, { fam, wt });
  }
  // The first page pays for the whole type library — a Japanese face is a
  // 1.4 MB download that opentype then parses synchronously. Say so, rather
  // than letting several seconds pass under a "page 1 of 12" that looks stuck.
  const cold = [...stacks.values()].some(({ fam, wt }) => familyStack(fam)
    .filter((nm) => GOOGLE_FONTS[nm])
    .some((nm) => !_fontReady.has(nm + ':' + nearestWeight(nm, wt))));
  if (cold) onProgress({ phase: 'fonts' });
  const resolved = new Map();
  for (const [key, { fam, wt }] of stacks) resolved.set(key, await stackFonts(fam, wt));

  // SCRIPT COVERAGE, independent of the render stack.
  //
  // Reading a fallback face out of `font-family` assumes the renderer put it
  // there — which makes outlining hostage to a doc authored before that, or to
  // a host still serving a cached render.js. And some characters were never in
  // the stack at all: the OS quietly supplies arrows, bullets and check marks
  // from a symbol face nothing here can embed. Either way the failure is
  // total — `no font has "ソ"`, `no font has "→"` — and the page gets
  // flattened. So resolve coverage the way a browser resolves system fallback:
  // find the characters no stack font can draw, and fetch the catalog family
  // for each one's script.
  // what each stack still cannot draw
  const gaps = new Map(); // stack key → Set of characters
  for (const t of doable) {
    const wt = parseInt(t.getAttribute('font-weight'), 10) || 400;
    const key = (t.getAttribute('font-family') || '') + '|' + wt;
    const { fonts = [] } = resolved.get(key) || {};
    for (const ch of new Set(t.textContent || '')) {
      if (isSpace(ch) || fonts.some((f) => f.charToGlyphIndex(ch) > 0)) continue;
      if (!fallbackFamiliesFor(ch).length) continue;
      if (!gaps.has(key)) gaps.set(key, new Set());
      gaps.get(key).add(ch);
    }
  }
  if (gaps.size) {
    const fbCache = new Map(); // 'family:weight' → font | null
    const getFallback = async (family, wt) => {
      const fk = family + ':' + nearestWeight(family, wt);
      if (!fbCache.has(fk)) fbCache.set(fk, await loadFont(family, nearestWeight(family, wt)));
      return fbCache.get(fk);
    };
    const candidates = new Set();
    for (const [key, chars] of gaps) {
      const wt = parseInt(key.slice(key.lastIndexOf('|') + 1), 10) || 400;
      for (const ch of chars) for (const fam of fallbackFamiliesFor(ch)) candidates.add(fam + ':' + nearestWeight(fam, wt));
    }
    if ([...candidates].some((fk) => !_fontReady.has(fk))) onProgress({ phase: 'fonts' });
    for (const [key, chars] of gaps) {
      const rec = resolved.get(key);
      if (!rec) continue;
      const wt = parseInt(key.slice(key.lastIndexOf('|') + 1), 10) || 400;
      for (const ch of chars) {
        // a fallback added for an earlier character may already cover this one
        if (rec.fonts.some((f) => f.charToGlyphIndex(ch) > 0)) continue;
        for (const family of fallbackFamiliesFor(ch)) {
          const f = await getFallback(family, wt);
          // CHECK the glyph rather than trusting the range table — the two
          // symbol faces overlap unevenly, and a wrong guess would silently
          // flatten the page again
          if (f && f.charToGlyphIndex(ch) > 0) { rec.fonts = [...rec.fonts, f]; break; }
        }
      }
    }
  }

  const failed = [];
  for (const t of texts) {
    if (!doable.includes(t)) { failed.push(t); continue; }
    const fam = t.getAttribute('font-family') || '';
    const wt = parseInt(t.getAttribute('font-weight'), 10) || 400;
    const { fonts = [], exact } = resolved.get(fam + '|' + wt) || {};
    const italic = (t.getAttribute('font-style') || '') === 'italic';
    if (!exact || !outlineOne(t, fonts, { italic })) failed.push(t);
  }
  mergeGradientRuns(root);
  return failed;
}

/**
 * Fuse the glyph paths of one gradient-filled string back into a single path.
 * An SVG gradient is `objectBoundingBox`-relative, so leaving one path per run
 * would restart the ramp at every word instead of sweeping the whole line.
 */
function mergeGradientRuns(root) {
  for (const g of root.querySelectorAll('[data-ve-merge]')) {
    g.removeAttribute('data-ve-merge');
    const byFill = new Map();
    for (const p of g.querySelectorAll('path')) {
      const f = p.getAttribute('fill') || '';
      if (!byFill.has(f)) byFill.set(f, []);
      byFill.get(f).push(p);
    }
    for (const list of byFill.values()) {
      if (list.length < 2) continue;
      list[0].setAttribute('d', list.map((p) => p.getAttribute('d') || '').join(''));
      for (let i = 1; i < list.length; i++) list[i].remove();
    }
  }
}

// ------------------------------------------------------ image normalize ----

/**
 * jsPDF can embed exactly two raster formats: PNG and JPEG. Everything else
 * takes its "other formats" path — WEBP goes through a bundled, half-ported JS
 * decoder (its plane filters are literal `alert("todo:…")` stubs) and comes
 * back out of its JS JPEGEncoder with the alpha plane decoded at block
 * resolution and flattened to BLACK. The app stores pasted photos as
 * `data:image/webp` (the ~4KB paste budget), so every avatar exported as a
 * hard-edged black-cornered chunk ("pixelated circles"). The browser decodes
 * webp natively and losslessly, so re-encode through a canvas into a PNG data
 * URL — jsPDF then splits the smooth alpha into a proper SMask, same as the
 * effect layers. Remote hrefs are inlined the same way when CORS permits;
 * svg2pdf otherwise guesses their format from the URL's "file extension"
 * (`/api/content/…` has none) and silently drops the image.
 */
async function normalizeImages(root) {
  for (const el of root.querySelectorAll('image')) {
    const href = el.getAttribute('href') || el.getAttributeNS(XLINK_NS, 'href') || '';
    if (!href || /^data:image\/(png|jpe?g)[;,]/i.test(href)) continue;
    try {
      const img = new Image();
      if (!href.startsWith('data:') && !href.startsWith('blob:')) img.crossOrigin = 'anonymous';
      await new Promise((res, rej) => { img.onload = res; img.onerror = () => rej(new Error('image load failed')); img.src = href; });
      const w = img.naturalWidth || img.width, h = img.naturalHeight || img.height;
      if (!w || !h) continue;
      const cv = document.createElement('canvas');
      cv.width = w; cv.height = h;
      cv.getContext('2d').drawImage(img, 0, 0);
      const png = cv.toDataURL('image/png'); // throws on a tainted canvas → catch keeps the original
      el.setAttribute('href', png);
      el.setAttributeNS(XLINK_NS, 'xlink:href', png);
    } catch (e) {
      console.warn('[pdf] could not re-encode an image for embedding — leaving its href as-is', href.slice(0, 64), e);
    }
  }
}

// ------------------------------------------------- effect rasterization ----

/**
 * Does PDF have any way to draw this element? Filters (layer blur, drop and
 * inner shadows), masks and non-normal blend modes have no PDF operator, and
 * svg2pdf drops them without a word — a blurred glow orb becomes a hard
 * ellipse, and a group mask disappears entirely, letting the masked paint
 * cover the whole group.
 */
function needsRaster(el, fading) {
  const st = el.getAttribute('style') || '';
  if (/(^|[;\s])filter\s*:\s*(?!none)/.test(st)) return true;
  if (/backdrop-filter\s*:\s*(?!none)/.test(st)) return true;
  if (/mix-blend-mode\s*:\s*(?!normal)/.test(st)) return true;
  if (el.hasAttribute('filter')) return true;
  if (el.hasAttribute('mask')) return true;
  // …and the ones that arrive from a STYLESHEET. Node masks and blend modes are
  // applied by a rule in the app's fx <style> (`#world [data-id=…]{clip-path:…}`),
  // which lives OUTSIDE the frame this pass clones — so svg2pdf never sees them
  // and the node exported unmasked and un-blended, silently. Reading the
  // computed value catches those; the `styleRuleOnly` test is what keeps a
  // FRAME's own clip out of it, since that is a real `clip-path` ATTRIBUTE which
  // svg2pdf converts correctly and rasterizing every frame would flatten the
  // whole page into one image.
  if (styleRuleOnly(el, 'clip-path', 'clipPath', 'none')) return true;
  if (styleRuleOnly(el, 'mask', 'maskImage', 'none')) return true;
  if (styleRuleOnly(el, null, 'mixBlendMode', 'normal')) return true;
  if (fading && fading.size) {
    const ref = (v) => { const m = /url\(["']?#([^)"']+)/.exec(v || ''); return m ? m[1] : null; };
    for (const id of [ref(el.getAttribute('fill')), ref(el.getAttribute('stroke')),
      ref((/(?:^|[;\s])(?:fill|stroke)\s*:\s*(url\([^)]*\))/.exec(st) || [])[1])]) {
      if (id && fading.has(id)) return true;
    }
  }
  return false;
}

/**
 * Is `jsProp` in force ONLY because a stylesheet rule says so?
 *
 * The distinction decides whether svg2pdf can see an effect at all. An
 * attribute or an inline style travels with the cloned element; a rule in a
 * separate <style> does not, and its selector would not match inside the
 * exported fragment even if it did. Anything in that second category has to be
 * rasterized or it vanishes without a word.
 *
 * `attrName` is the presentation attribute to exclude (null when the property
 * has none, like mix-blend-mode).
 */
export function styleRuleOnly(el, attrName, jsProp, noneValue) {
  try {
    if (attrName && el.hasAttribute && el.hasAttribute(attrName)) return false;
    const inline = el.style && el.style[jsProp];
    if (inline && inline !== noneValue) return false;
    if (typeof getComputedStyle !== 'function') return false;
    const cs = getComputedStyle(el);
    const v = cs && cs[jsProp];
    return !!v && v !== noneValue && v !== 'auto';
  } catch (_) { return false; }
}

/**
 * Gradient ids whose stops do NOT share one alpha.
 *
 * A PDF shading has no per-stop alpha at all. svg2pdf collapses the stops into
 * ONE constant graphics-state opacity — and its "is there any transparency"
 * test is `if (opacity && opacity !== 1)`, so `stop-opacity="0"` is FALSY and
 * counts as absent. The canonical soft glow (a colour fading to transparent)
 * therefore exports as a hard, fully OPAQUE disc, and a mixed ramp exports at
 * one flat averaged alpha. A uniform alpha survives the collapse correctly;
 * anything else has to be rasterized like any other effect PDF cannot draw.
 */
export function fadingGradientIds(svgEl) {
  const out = new Set();
  let nodes = [];
  try { nodes = svgEl.querySelectorAll('linearGradient, radialGradient'); } catch (_) { return out; }
  for (const g of nodes) {
    const id = g.getAttribute('id');
    if (!id) continue;
    const a = [...g.querySelectorAll('stop')].map((s) => {
      const v = s.getAttribute('stop-opacity') || (s.style && s.style.stopOpacity) || '1';
      const n = parseFloat(v);
      return isFinite(n) ? n : 1;
    });
    if (a.length && a.some((v) => v < 1) && !a.every((v) => v === a[0])) out.add(id);
  }
  return out;
}

/**
 * How far a filter BLEEDS past the geometry, and how soft the element's own
 * paint is (both in user units).
 *
 * These are two different things and conflating them wrecked avatars: a
 * `drop-shadow` does NOT blur the element — it draws the sharp element over a
 * blurred copy of its alpha — so its radius says nothing about how finely the
 * layer must be sampled. Only a LAYER blur (and a backdrop blur) softens the
 * content itself. `pad` therefore takes the bleed of both; `blur`, which
 * doubles as the RESOLUTION budget, takes only the ones that soften.
 *
 * PARSING: Chrome re-serializes an inline `drop-shadow` COLOUR-FIRST
 * (`drop-shadow(rgba(0, 0, 0, 0.5) 0px 4px 12px)`) however it was authored, so
 * the lengths cannot be read positionally from the raw text — strip the colour
 * functions first, then take the lengths in order. Reading them positionally
 * silently yielded blur 0 / pad 4, which cropped every glow to a hard-edged
 * square stub around its own box.
 */
export function filterMetrics(el) {
  const raw = (el.getAttribute('style') || '');
  // The SVG canvas now carries its effects in ONE <filter> (WebKit ignores CSS
  // filter functions on SVG), so the numbers can't be scraped out of a
  // drop-shadow string any more — render.js publishes them directly. Falls
  // through to the CSS parsing below for HTML surfaces that still use it.
  const declared = /--fx-pad:\s*(-?[\d.]+)/.exec(raw);
  if (declared) {
    const b = parseFloat((/--fx-blur:\s*(-?[\d.]+)/.exec(raw) || [0, 0])[1]) || 0;
    return { pad: (parseFloat(declared[1]) || 0) + 4, blur: Math.abs(b) };
  }
  // colour functions carry parens and digits — remove them before measuring
  const st = raw.replace(/\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color|color-mix)\([^()]*\)/gi, ' ');
  let pad = 0, blur = 0;
  for (const m of st.matchAll(/(?:^|[\s(])blur\(\s*(-?[\d.]+)px\s*\)/g)) {
    const b = Math.abs(parseFloat(m[1])) || 0;
    blur = Math.max(blur, b);
    pad = Math.max(pad, b * 3);
  }
  for (const m of st.matchAll(/drop-shadow\(([^()]*)\)/g)) {
    const n = (m[1].match(/-?[\d.]+px/g) || []).map(parseFloat);
    const dx = n[0] || 0, dy = n[1] || 0, b = Math.abs(n[2] || 0);
    pad = Math.max(pad, b * 3 + Math.max(Math.abs(dx), Math.abs(dy)));
  }
  // an SVG <filter> ref carries its own region; render.js sizes those at 140%
  if (el.hasAttribute('filter') && !pad) pad = 24;
  return { pad: pad + 4, blur };
}

// A layer this big is not worth its bytes: two glow orbs sampled at full 2×
// once produced a 31 MB PDF. Past the cap the scale eases off rather than the
// layer being dropped or hard-cropped.
const MAX_LAYER_PX = 4e6;

/**
 * Sampling density for one effect layer: full for crisp art, less as it blurs.
 * A blurred layer genuinely carries no detail finer than its radius, so
 * sampling it finer only stores noise — but that only holds for content the
 * filter actually softened (see filterMetrics).
 */
export function layerScale(blur, scale, w, h) {
  let s = blur > 8 ? Math.max(0.15, Math.min(scale, (scale * 8) / blur)) : scale;
  const px = Math.max(1, w) * Math.max(1, h) * s * s;
  if (px > MAX_LAYER_PX) s *= Math.sqrt(MAX_LAYER_PX / px);
  return s;
}

/** SVG string → transparent PNG data-URL (the whole-frame path fills white). */
function rasterLayer(svgString, w, h, scale) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(new Blob([svgString], { type: 'image/svg+xml' }));
    const img = new Image();
    img.onload = () => {
      const cv = document.createElement('canvas');
      cv.width = Math.max(1, Math.round(w * scale)); cv.height = Math.max(1, Math.round(h * scale));
      const ctx = cv.getContext('2d');
      ctx.drawImage(img, 0, 0, cv.width, cv.height);
      URL.revokeObjectURL(url);
      try { resolve(cv.toDataURL('image/png')); } catch (e) { reject(e); }
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('layer rasterize failed')); };
    img.src = url;
  });
}

const MARK = 'data-ve-pdfr';

/**
 * Geometry of every filtered element, measured on the LIVE tree (a detached
 * clone has neither a CTM nor a bbox) and tagged so the same elements can be
 * found again in the clone after `inlineLabels` has restructured it.
 *
 * Two matrices per element, both relative to the frame's inner space — the
 * space the clone's root sits in once its own transform is stripped:
 *   `own`    maps the element's user space,        used to draw the raster
 *   `parent` maps the space the <image> replacing it will live in
 */
function markFiltered(frameG, fading) {
  const marks = [];
  let base;
  try { base = frameG.getScreenCTM().inverse(); } catch (_) { return marks; }
  let k = 0;
  for (const el of frameG.querySelectorAll('*')) {
    if (!needsRaster(el, fading) || el.closest(`[${MARK}]`)) continue;
    let own, parent, bb;
    try {
      own = base.multiply(el.getScreenCTM());
      parent = base.multiply(el.parentNode.getScreenCTM());
      bb = el.getBBox();
    } catch (_) { continue; }
    if (!bb || !bb.width || !bb.height) continue;
    // frame-space bbox = the element's own bbox through `own`, corner by
    // corner (rotation and skew make the naive x/y/w/h transform wrong)
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [px, py] of [[bb.x, bb.y], [bb.x + bb.width, bb.y], [bb.x, bb.y + bb.height], [bb.x + bb.width, bb.y + bb.height]]) {
      const p = new DOMPoint(px, py).matrixTransform(own);
      x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y);
    }
    const fm = filterMetrics(el);
    const zoom = Math.sqrt(Math.abs(own.a * own.d - own.b * own.c) || 1);
    const pad = fm.pad * zoom;
    el.setAttribute(MARK, String(k));
    marks.push({
      key: String(k), parent, blur: fm.blur * zoom,
      rect: { x: x0 - pad, y: y0 - pad, w: (x1 - x0) + pad * 2, h: (y1 - y0) + pad * 2 },
    });
    k++;
  }
  return marks;
}

// ------------------------------------------------------------ assembly ----

/**
 * EVERY <defs> inside the frame. A rasterized element usually references a
 * paint its own NODE defines (render.js emits each node's gradient/pattern defs
 * as a sibling inside that node's <g>), and serializing the element alone
 * leaves `fill="url(#grad-x)"` dangling — the layer then rasterizes to nothing
 * at all, which is worse than the effect it was meant to preserve.
 */
function frameDefsOf(root) {
  let out = '';
  try { root.querySelectorAll('defs').forEach((d) => { out += new XMLSerializer().serializeToString(d); }); } catch (_) {}
  return out;
}

/** Root-level <defs> (gradients, clip paths) that a frame's children reference. */
function rootDefsOf(svgEl) {
  let out = '';
  try {
    const world = svgEl.querySelector('#world');
    if (world) world.querySelectorAll('defs').forEach((d) => { if (!d.closest('[data-id]')) out += new XMLSerializer().serializeToString(d); });
  } catch (_) {}
  return out;
}

/**
 * One frame → an SVG string svg2pdf can convert without losing anything, or
 * `null` when the frame cannot be represented honestly and the caller should
 * rasterize the whole page instead.
 *
 * `fontCss` is embedded only for the raster layers (they go through an <img>,
 * which needs the faces); the vector half no longer references fonts at all.
 */
export async function buildFramePdfSvg(svgEl, frame, { fontCss = '', scale = 2, onProgress = () => {}, edgeOpts } = {}) {
  const frameG = svgEl.querySelector(`#world [data-id="${CSS.escape(frame.id)}"]`);
  if (!frameG) return null;

  // 1. measure + tag the filtered elements on the LIVE tree, clone, untag.
  //    A gradient that fades to transparent counts as un-drawable too — PDF
  //    shadings have no per-stop alpha (see fadingGradientIds).
  const marks = markFiltered(frameG, fadingGradientIds(svgEl));
  const clone = frameG.cloneNode(true);
  clone.removeAttribute('transform'); // export in frame-local coords
  frameG.querySelectorAll(`[${MARK}]`).forEach((e) => e.removeAttribute(MARK));

  // 2. every label — native SVG <text> (how gradient-filled text renders) and
  //    HTML in a foreignObject → <text> carrying each glyph's origin. SVG
  //    FIRST: both passes pair live and clone elements by index, and
  //    `inlineLabels` mints new <text> that would poison the second pairing.
  inlineSvgText(frameG, clone);
  inlineLabels(frameG, clone, { perWord: true });

  const rootDefs = rootDefsOf(svgEl) + frameDefsOf(clone);
  const fontDefs = fontCss ? `<defs><style>${fontCss}</style></defs>` : '';

  // 3. filtered subtrees → in-place <image> layers
  for (const mk of marks) {
    const el = clone.querySelector(`[${MARK}="${mk.key}"]`);
    if (!el) continue;
    el.removeAttribute(MARK);
    const { x, y, w, h } = mk.rect;
    if (!(w > 0 && h > 0)) continue;
    try {
      const m = mk.parent;
      const inner = new XMLSerializer().serializeToString(el);
      // the embedded faces are megabytes — only a layer that still carries
      // <text> (one under an effect, so not outlined) actually needs them
      const svg = `<svg xmlns="${SVG_NS}" xmlns:xlink="${XLINK_NS}" viewBox="${x} ${y} ${w} ${h}" width="${Math.ceil(w)}" height="${Math.ceil(h)}">`
        + (inner.includes('<text') ? fontDefs : '') + rootDefs
        + `<g transform="matrix(${m.a} ${m.b} ${m.c} ${m.d} ${m.e} ${m.f})">${inner}</g></svg>`;
      const png = await rasterLayer(svg, w, h, layerScale(mk.blur, scale, w, h));
      const img = document.createElementNS(SVG_NS, 'image');
      // the <image> stands where the element stood, so its coordinates are in
      // the PARENT's space — undo `parent` to place a frame-space rect there
      const inv = m.inverse();
      img.setAttribute('transform', `matrix(${inv.a} ${inv.b} ${inv.c} ${inv.d} ${inv.e} ${inv.f})`);
      img.setAttribute('x', x); img.setAttribute('y', y);
      img.setAttribute('width', w); img.setAttribute('height', h);
      img.setAttribute('href', png);
      img.setAttributeNS(XLINK_NS, 'xlink:href', png);
      el.parentNode.replaceChild(img, el);
    } catch (e) {
      console.warn('[pdf] could not rasterize an effect layer — leaving it flat', e);
    }
  }

  // 4. image formats jsPDF cannot embed (webp above all) → PNG data URLs
  await normalizeImages(clone);

  // 5. text → glyph outlines
  let failed = [];
  try { failed = await outlineText(clone, onProgress); } catch (e) { console.warn('[pdf] outlining failed', e); return null; }
  // Text left as <text> goes to svg2pdf, which can only set the PDF standard
  // fonts. That is a tolerable SUBSTITUTION for Latin-1 and pure corruption
  // for anything else, so a page with un-outlinable non-Latin text is sent
  // back for whole-page rasterization instead.
  for (const t of failed) {
    if (/[^\u0000-\u00ff]/.test(t.textContent || '')) {
      console.warn('[pdf] frame has text no available font can outline — rasterizing the page', (t.textContent || '').slice(0, 24));
      return null;
    }
  }

  const xml = new XMLSerializer().serializeToString(clone);
  const w = Math.ceil(frame.w), h = Math.ceil(frame.h);
  // In-frame connectors ride along (pipe-clean P1-2), rebased frame-local —
  // same contract as exportNodeSvgString.
  let edgeXml = '';
  const eids = edgeOpts && Array.isArray(edgeOpts.includeEdgeIds) ? edgeOpts.includeEdgeIds : [];
  if (eids.length && edgeOpts.frameWorld) {
    for (const eid of eids) {
      const eg = svgEl.querySelector(`#world .ve-edges [data-id="${CSS.escape(eid)}"]`);
      if (!eg) continue;
      edgeXml += new XMLSerializer().serializeToString(eg.cloneNode(true));
    }
    if (edgeXml) edgeXml = `<g transform="translate(${-edgeOpts.frameWorld.x} ${-edgeOpts.frameWorld.y})">${edgeXml}</g>`;
  }
  return `<svg xmlns="${SVG_NS}" xmlns:xlink="${XLINK_NS}" viewBox="0 0 ${frame.w} ${frame.h}" width="${w}" height="${h}">${rootDefs}${xml}${edgeXml}</svg>`;
}
