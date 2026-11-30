/**
 * Image bytes for the Word export — the browser half of renderDocx.
 *
 * renderDocx is a pure module (it runs under Node in the tests), so anything
 * that needs a DOM lives here: fetching every source through the shared image
 * cache, measuring intrinsic pixel size, and RASTERIZING SVG. Word only
 * learned to read SVG in 2016 and still wants a raster fallback beside it, so
 * a vector source becomes a high-resolution PNG on the way into the package —
 * the one place in the pipeline where a vector is flattened, and only because
 * the format demands it (the typeset PDF keeps SVG as vectors).
 *
 * SVG NEVER goes through createImageBitmap: Chrome rejects an SVG blob there
 * (and a document whose figures are all SVG then exported with no figures at
 * all — found live). Vectors decode through an <img>, sized explicitly from
 * their width/height or viewBox, because an SVG with no intrinsic size draws
 * as zero pixels.
 */
import { fetchImages, declaredFontSources } from './paper.js';
import { svgIntrinsicSize } from './render-docx.js';

/** Raster width for a rasterized vector, so it stays crisp in print. */
const SVG_TARGET_PX = 1600;

/** Decode through an <img> element — the only path SVG survives. */
async function decodeEl(blob) {
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    await new Promise((res, rej) => {
      img.onload = res;
      img.onerror = () => rej(new Error('decode failed'));
      img.src = url;
    });
    // decode() settles the layout so naturalWidth is trustworthy
    if (img.decode) { try { await img.decode(); } catch (_e) { /* onload already fired */ } }
    return { el: img, w: img.naturalWidth || img.width, h: img.naturalHeight || img.height };
  } finally { setTimeout(() => URL.revokeObjectURL(url), 0); }
}

/** Draw a decoded source onto a canvas and return PNG bytes. */
async function toPng(src, w, h) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(w));
  canvas.height = Math.max(1, Math.round(h));
  const g = canvas.getContext('2d');
  g.drawImage(src.bitmap || src.el, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise((res) => canvas.toBlob(res, 'image/png'));
  return new Uint8Array(await blob.arrayBuffer());
}

/** An SVG the browser will actually draw: intrinsic width/height guaranteed. */
function sizedSvgBlob(data) {
  const text = new TextDecoder().decode(data);
  const { w, h } = svgIntrinsicSize(text);
  let out = text;
  if (!/<svg[^>]*\swidth\s*=/i.test(text) || !/<svg[^>]*\sheight\s*=/i.test(text)) {
    out = text.replace(/<svg\b/i, `<svg width="${w}" height="${h}"`);
  }
  return { blob: new Blob([out], { type: 'image/svg+xml' }), w, h };
}

/**
 * @returns Map(src → { data: Uint8Array, ext: 'png'|'jpeg'|…, w, h })
 * Sources that cannot be fetched or decoded are simply absent — renderDocx
 * reports them as dropped rather than writing a broken relationship.
 */
export async function prepareDocxImages(pmJson) {
  const out = new Map();
  let fetched;
  try { fetched = await fetchImages(pmJson, {}); } catch (_e) { return out; }
  const { images, shadows } = fetched;
  const bytesByPath = new Map((shadows || []).map((s) => [s.path, s.data]));
  for (const [src, path] of images) {
    const data = bytesByPath.get(path);
    if (!data) continue;
    const ext = (String(path).split('.').pop() || 'png').toLowerCase();
    try {
      if (ext === 'svg') {
        const { blob, w, h } = sizedSvgBlob(data);
        const dec = await decodeEl(blob);
        const natW = dec.w || w;
        const natH = dec.h || h;
        const scale = natW ? SVG_TARGET_PX / natW : 1;
        const png = await toPng(dec, natW * scale, natH * scale);
        out.set(src, { data: png, ext: 'png', w: Math.round(natW * scale), h: Math.round(natH * scale) });
      } else {
        const blob = new Blob([data], { type: `image/${ext === 'jpg' ? 'jpeg' : ext}` });
        let w = 0; let h = 0;
        if (typeof createImageBitmap === 'function') {
          try { const bm = await createImageBitmap(blob); w = bm.width; h = bm.height; } catch (_e) { /* fall through */ }
        }
        if (!w) { const dec = await decodeEl(blob); w = dec.w; h = dec.h; }
        out.set(src, { data, ext: ext === 'jpg' ? 'jpeg' : ext, w, h });
      }
    } catch (_e) { /* undecodable source — reported by renderDocx as dropped */ }
  }
  return out;
}

/**
 * The TTF bytes for every family the document's styles declare, so the export
 * can carry its faces instead of merely naming them. Same catalog the typeset
 * engine loads from; a face that will not download is simply left out (the
 * style still names it, and Word substitutes as it always did).
 * @returns {{ family, regular: Uint8Array, bold: Uint8Array|null }[]}
 */
export async function prepareDocxFonts(fm) {
  const out = [];
  let sources = [];
  try { sources = declaredFontSources(fm) || []; } catch (_e) { return out; }
  const grab = async (url) => {
    if (!url) return null;
    try {
      const r = await fetch(url);
      if (!r.ok) return null;
      const buf = new Uint8Array(await r.arrayBuffer());
      // a 404 page or an HTML redirect is not a font
      return buf.length > 1024 ? buf : null;
    } catch (_e) { return null; }
  };
  for (const src of sources) {
    const regular = await grab(src.regular);
    if (!regular) continue;
    out.push({ family: src.family, regular, bold: await grab(src.bold) });
  }
  return out;
}
