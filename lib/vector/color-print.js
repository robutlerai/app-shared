/**
 * Print color (CMYK) — device-formula conversions for instant readouts plus
 * an ICC-accurate path (jsColorEngine + Coated GRACoL 2006) that loads
 * lazily; every API degrades to the device math until the engine is ready.
 *
 * CMYK values are 0..1 fractions throughout this module's API. The scene
 * stays RGB-canonical: an authored CMYK color lives as a `cmyk:[c,m,y,k]`
 * sidecar on the paint object next to its hex, so exact ink values survive
 * to the print PDF export instead of being re-derived from RGB.
 */

export const hexToRgb = (hex) => {
  let h = String(hex || '').replace('#', '');
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  if (!/^[0-9a-fA-F]{6}$/.test(h)) return null;
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
};
export const rgbToHex = (rgb) => '#' + rgb.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
const clamp01 = (v) => Math.max(0, Math.min(1, +v || 0));

/** Device-formula RGB -> CMYK (no profile; fine for readouts, not proofs). */
export function rgbToCmykNaive(hex) {
  const rgb = hexToRgb(hex); if (!rgb) return [0, 0, 0, 1];
  const [r, g, b] = rgb.map((v) => v / 255);
  const k = 1 - Math.max(r, g, b);
  if (k >= 1) return [0, 0, 0, 1];
  return [(1 - r - k) / (1 - k), (1 - g - k) / (1 - k), (1 - b - k) / (1 - k), k].map(clamp01);
}

/** Device-formula CMYK -> RGB hex. */
export function cmykToRgbNaive(cmyk) {
  const [c, m, y, k] = (cmyk || []).map(clamp01);
  return rgbToHex([255 * (1 - c) * (1 - k), 255 * (1 - m) * (1 - k), 255 * (1 - y) * (1 - k)]);
}

// ---- ICC engine (lazy) --------------------------------------------------
// Loaded on demand: jscolorengine from esm.sh + the Coated GRACoL 2006
// profile, which ships beside this module (jsdelivr fallback covers a bundle
// that dropped the .icc asset). `icc` is null until ready, false after a
// failed load so we never retry-loop.
//
// The profile lives in shared/vector, not in an app (2026-12-09). It used to
// sit in the Vector Design app's folder, reached by a relative and an
// absolute path into it; once Vector Design moved to its own repository
// those paths named nothing, and the app bundler throws on an absolute
// /widgets/ reference with no file behind it, which would have broken every
// app that imports this module. Resolved against this module's own URL, it is
// found wherever the module is served: the portal's /widgets/shared/, a shared
// library release, or an app bundle (the closure follows the relative path).
let icc = null;
let iccLoading = null;

const PROFILE_URLS = [
  new URL('./CoatedGRACoL2006.icc', import.meta.url).href,
  'https://cdn.jsdelivr.net/gh/glennwilton/jsColorEngine@main/samples/profiles/CoatedGRACoL2006.icc',
];

export function iccReady() { return !!icc; }

export function ensureIcc() {
  if (icc) return Promise.resolve(true);
  if (icc === false) return Promise.resolve(false);
  if (!iccLoading) iccLoading = (async () => {
    try {
      const m = await import('https://esm.sh/jscolorengine@1.4.4');
      const { Profile, Transform, eIntent } = m.default && m.default.Profile ? m.default : m;
      let prof = null;
      for (const u of PROFILE_URLS) {
        try {
          const r = await fetch(u); if (!r.ok) continue;
          const p = new Profile();
          p.loadBinary(new Uint8Array(await r.arrayBuffer()));
          if (p.loaded !== false) { prof = p; break; }
        } catch (_) { /* next source */ }
      }
      if (!prof) throw new Error('no profile source');
      const toCmyk = new Transform({ dataFormat: 'int8' });
      toCmyk.create('*srgb', prof, eIntent.relative);
      const toRgb = new Transform({ dataFormat: 'int8' });
      toRgb.create(prof, '*srgb', eIntent.relative);
      // smoke: a transform that returns garbage is worse than the fallback
      const t = toCmyk.transform([255, 0, 0]);
      if (!Array.isArray(t) || t.length !== 4) throw new Error('bad transform output');
      icc = { toCmyk, toRgb };
      proofCache.clear();
      return true;
    } catch (e) {
      console.warn('[cmyk] ICC engine unavailable, device formulas in use', e);
      icc = false;
      return false;
    }
  })();
  return iccLoading;
}

/** RGB hex -> CMYK 0..1 (ICC when ready, device formula until then). */
export function rgbToCmyk(hex) {
  if (icc) {
    const rgb = hexToRgb(hex);
    if (rgb) { try { return icc.toCmyk.transform(rgb).map((v) => clamp01(v / 255)); } catch (_) {} }
  }
  return rgbToCmykNaive(hex);
}

/** CMYK 0..1 -> RGB hex (ICC when ready, device formula until then). */
export function cmykToRgb(cmyk) {
  if (icc) {
    try { return rgbToHex(icc.toRgb.transform((cmyk || []).map((v) => Math.round(clamp01(v) * 255)))); } catch (_) {}
  }
  return cmykToRgbNaive(cmyk);
}

// ---- soft proofing ------------------------------------------------------
// sRGB -> CMYK -> sRGB round trip through the profile: shows on screen what
// survives the press. Identity until the engine is ready (a device-formula
// round trip is lossless, so proofing without ICC would show nothing).
const proofCache = new Map();

export function proofHex(hex) {
  if (!icc || typeof hex !== 'string' || hex[0] !== '#') return hex;
  const key = hex.toLowerCase();
  let out = proofCache.get(key);
  if (out) return out;
  try {
    const rgb = hexToRgb(key); if (!rgb) return hex;
    out = rgbToHex(icc.toRgb.transform(icc.toCmyk.transform(rgb)));
  } catch (_) { out = hex; }
  if (proofCache.size > 4000) proofCache.clear();
  proofCache.set(key, out);
  return out;
}

export function clearProofCache() { proofCache.clear(); }

// ---- CMYK literals ------------------------------------------------------
// Variable values (and color-field input) can hold ink directly:
// "C0 M20 Y100 K0" (spaces optional) or "cmyk(0, 20, 100, 0)" — percents.
export function parseCmykLiteral(s) {
  if (typeof s !== 'string') return null;
  const t = s.trim();
  const m = /^C\s*([\d.]+)\s*M\s*([\d.]+)\s*Y\s*([\d.]+)\s*K\s*([\d.]+)$/i.exec(t)
    || /^cmyk\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)\s*\)$/i.exec(t);
  if (!m) return null;
  const v = m.slice(1, 5).map(Number);
  if (v.some((x) => !isFinite(x) || x < 0 || x > 100)) return null;
  return v.map((x) => x / 100);
}

/** Canonical literal for storage/display: "C0 M20 Y100 K0" (percents). */
export function fmtCmykLiteral(cmyk) {
  const p = (v) => String(Math.round(clamp01(v) * 1000) / 10);
  return 'C' + p(cmyk[0]) + ' M' + p(cmyk[1]) + ' Y' + p(cmyk[2]) + ' K' + p(cmyk[3]);
}

// ---- print PDF: recolor gradient shadings to DeviceCMYK -----------------
// jsPDF hardcodes /DeviceRGB shadings with an UNCOMPRESSED ASCIIHex sampled
// function (RRGGBB per sample), so the honest native-CMYK path is a
// post-generation rewrite: swap the shading color space, re-encode each
// sample through `inkOf` (4 bytes), fix Range/Decode/Length, then rebuild
// the xref table since object offsets shift. Pure string -> string; returns
// null when the input does not look like the expected single-xref jsPDF
// output (caller keeps the RGB original).
export function recolorShadingsToCmyk(raw, inkOf) {
  try {
    const sx = raw.lastIndexOf('startxref');
    if (sx < 0) return null;
    const xrefPos = parseInt(raw.slice(sx + 9, sx + 32).trim(), 10);
    const head = /^xref\s+0 (\d+)\s*\n/.exec(raw.slice(xrefPos, xrefPos + 64));
    if (!head) return null;
    const count = +head[1];
    let p = xrefPos + head[0].length;
    const entries = [];
    for (let i = 0; i < count; i++) { const ln = raw.substr(p, 20); entries.push({ id: i, off: parseInt(ln.slice(0, 10), 10), type: ln[17] }); p += 20; }
    const trailerText = raw.slice(p, sx); // "trailer\n<<...>>\n" verbatim
    const live = entries.filter((e) => e.type === 'n' && e.off > 0).sort((a, b) => a.off - b.off);
    if (!live.length) return null;
    const header = raw.slice(0, live[0].off);
    const parts = live.map((e, i) => ({ id: e.id, text: raw.slice(e.off, i + 1 < live.length ? live[i + 1].off : xrefPos) }));
    // A shading's COLOR SPACE and its function's SAMPLES have to move together:
    // a /DeviceCMYK shading fed by a 3-component function is a malformed PDF
    // (poppler: "function with wrong output size") and the gradient renders
    // wrong. The two rewrites used to be independent loops, so anything that
    // made a function unreadable — jsPDF's `compress` option flate-wraps the
    // sample stream, for one — left the colorspace swapped and the gradient
    // broken. Re-encode FIRST, and only convert the shadings that succeeded.
    const wanted = new Map(); // funcId → [shading part, …]
    for (const part of parts) {
      if (!part.text.includes('/ShadingType') || !part.text.includes('/ColorSpace /DeviceRGB')) continue;
      const fm = /\/Function (\d+) 0 R/.exec(part.text);
      if (!fm) continue;
      const id = +fm[1];
      if (!wanted.has(id)) wanted.set(id, []);
      wanted.get(id).push(part);
    }
    if (!wanted.size) return null; // no gradients: nothing to do
    const converted = new Set();
    for (const part of parts) {
      if (!wanted.has(part.id)) continue;
      const sm = /stream\n([\s\S]*?)\nendstream/.exec(part.text);
      if (!sm) continue;
      const hex = sm[1].trim();
      if (!/^[0-9a-fA-F]+$/.test(hex) || hex.length % 6) continue;
      let enc = '';
      for (let i = 0; i < hex.length; i += 6) {
        const ink = inkOf('#' + hex.slice(i, i + 6).toLowerCase()) || [0, 0, 0, 1];
        enc += ink.map((v) => Math.round(clamp01(v) * 255).toString(16).padStart(2, '0')).join('');
      }
      part.text = part.text
        .replace(/\/Range \[[^\]]*\]/, '/Range [0.0 1.0 0.0 1.0 0.0 1.0 0.0 1.0]')
        .replace(/\/Decode \[[^\]]*\]/, '/Decode [0.0 1.0 0.0 1.0 0.0 1.0 0.0 1.0]')
        .replace(/\/Length \d+/, '/Length ' + enc.length)
        .replace(sm[1], enc);
      converted.add(part.id);
    }
    let touched = false;
    for (const [id, shadings] of wanted) {
      if (!converted.has(id)) continue; // function unreadable → leave it RGB
      for (const part of shadings) {
        part.text = part.text.replace('/ColorSpace /DeviceRGB', '/ColorSpace /DeviceCMYK');
        touched = true;
      }
    }
    if (!touched) return null; // nothing safely convertible
    let body = header;
    const newOff = new Map();
    for (const part of parts) { newOff.set(part.id, body.length); body += part.text; }
    let xref = 'xref\n0 ' + count + '\n0000000000 65535 f \n';
    for (let i = 1; i < count; i++) {
      const off = newOff.get(i);
      xref += off != null ? String(off).padStart(10, '0') + ' 00000 n \n' : '0000000000 00000 f \n';
    }
    return body + xref + trailerText + 'startxref\n' + body.length + '\n%%EOF';
  } catch (_) { return null; }
}
