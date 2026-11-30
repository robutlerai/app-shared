/**
 * sketch-import.js — Sketch .sketch → node specs (the placeFigSpecs tree
 * contract, shared with fig-import).
 *
 * A .sketch file is a ZIP of JSON: document.json + pages/<id>.json, with an
 * OFFICIAL maintained schema (@sketch-hq/sketch-file-format) — the friendliest
 * of the foreign formats. Geometry maps almost 1:1 onto our anchor model:
 * each layer's `points` are curvePoints `{ point, curveFrom, curveTo,
 * hasCurveFrom, hasCurveTo }` where every coordinate is a "{x, y}" string
 * NORMALIZED 0..1 to the layer frame, `curveFrom` is the outgoing control and
 * `curveTo` the incoming one, both ABSOLUTE — so our relative handles are
 * (curveFrom − point) × frame and (curveTo − point) × frame.
 *
 * Mapped: artboard/group → frame, rectangle → rect (cornerRadius from the
 * first point), oval → ellipse, shapePath/polygon/star/triangle → path,
 * text → text, solid fills/borders + linear gradients. Skipped (counted):
 * bitmaps (no embedded-image lift yet), symbol instances, boolean shapeGroup
 * internals beyond stacking children.
 */

let pakoPromise = null;
const pako = () => (pakoPromise || (pakoPromise = import('https://esm.sh/pako@2.1.0').then((m) => m.default || m)));

/** Minimal ZIP reader (local-header walk, stored/deflate) — same approach as
 *  fig-import's canvas.fig extraction. Returns Map<name, Uint8Array>. */
async function unzip(bytes) {
  const P = await pako();
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const ascii = (o, n) => String.fromCharCode(...bytes.slice(o, o + n));
  const out = new Map();
  let p = 0;
  while (p + 30 <= bytes.length && dv.getUint32(p, true) === 0x04034b50) {
    const flags = dv.getUint16(p + 6, true);
    const method = dv.getUint16(p + 8, true);
    const compSize = dv.getUint32(p + 18, true);
    const nameLen = dv.getUint16(p + 26, true);
    const extraLen = dv.getUint16(p + 28, true);
    const name = ascii(p + 30, nameLen);
    const dataStart = p + 30 + nameLen + extraLen;
    if ((flags & 8) && !compSize) throw new Error('streamed ZIP entries are not supported — re-save the file');
    const data = bytes.slice(dataStart, dataStart + compSize);
    out.set(name, method === 8 ? P.inflateRaw(data) : data);
    p = dataStart + compSize;
  }
  if (!out.size) throw new Error('not a ZIP (no local headers)');
  return out;
}

const td = new TextDecoder();
const pt = (s) => { // "{0.5, 0.25}" → { x, y }
  const m = /\{\s*([-\d.eE]+)\s*,\s*([-\d.eE]+)\s*\}/.exec(String(s || ''));
  return m ? { x: +m[1], y: +m[2] } : { x: 0, y: 0 };
};
const hex2 = (v) => Math.round(Math.max(0, Math.min(1, v || 0)) * 255).toString(16).padStart(2, '0');
const col = (c) => (c ? '#' + hex2(c.red) + hex2(c.green) + hex2(c.blue) : '#888888');
const alpha = (c) => (c && c.alpha != null ? c.alpha : 1);

const fillsOf = (style) => (style && style.fills ? style.fills : [])
  .filter((f) => f.isEnabled !== false)
  .map((f) => {
    if (f.fillType === 1 && f.gradient && (f.gradient.stops || []).length >= 2) {
      const g = f.gradient;
      const from = pt(g.from), to = pt(g.to);
      const angle = ((Math.atan2(to.y - from.y, to.x - from.x) * 180 / Math.PI) + 90 + 360) % 360;
      return {
        type: g.gradientType === 1 ? 'radial' : 'linear',
        stops: g.stops.map((s) => ({ offset: s.position || 0, color: col(s.color), opacity: alpha(s.color) })),
        angle,
      };
    }
    if (f.fillType === 0 || f.fillType == null) return { type: 'solid', color: col(f.color), opacity: alpha(f.color) };
    return null;
  }).filter(Boolean);

const strokesOf = (style) => (style && style.borders ? style.borders : [])
  .filter((b) => b.isEnabled !== false && (b.fillType === 0 || b.fillType == null))
  .map((b) => ({ color: col(b.color), weight: b.thickness || 1, opacity: alpha(b.color) }));

/** curvePoints (normalized) → anchors in frame-local px. */
function anchorsFromPoints(points, w, h) {
  return (points || []).map((cp) => {
    const p = pt(cp.point);
    const a = { x: p.x * w, y: p.y * h };
    if (cp.hasCurveFrom) { const f = pt(cp.curveFrom); const ox = (f.x - p.x) * w, oy = (f.y - p.y) * h; if (ox || oy) { a.outX = ox; a.outY = oy; } }
    if (cp.hasCurveTo) { const t = pt(cp.curveTo); const ix = (t.x - p.x) * w, iy = (t.y - p.y) * h; if (ix || iy) { a.inX = ix; a.inY = iy; } }
    a.type = (a.inX || a.inY || a.outX || a.outY) ? 'smooth' : 'corner';
    return a;
  });
}

/**
 * .sketch bytes → { specs, skipped }. Tree of placeFigSpecs-compatible specs;
 * top level = every artboard (and stray layer) across all pages, offset as
 * they were on their pages.
 */
export async function sketchToSpecs(bytesOrBuffer) {
  const bytes = bytesOrBuffer instanceof Uint8Array ? bytesOrBuffer : new Uint8Array(bytesOrBuffer);
  const files = await unzip(bytes);
  const pages = [...files.keys()].filter((k) => /^pages\/.+\.json$/.test(k));
  if (!pages.length) throw new Error('no pages/*.json — not a .sketch document');
  let skipped = 0;

  const toSpec = (layer) => {
    if (!layer || layer.isVisible === false) return null;
    const cls = String(layer._class || '');
    const fr = layer.frame || {};
    const w = Math.max(1, fr.width || 1), h = Math.max(1, fr.height || 1);
    const base = {
      name: layer.name || null, x: fr.x || 0, y: fr.y || 0, w, h,
      fills: fillsOf(layer.style), strokes: strokesOf(layer.style),
      ...(layer.style && layer.style.contextSettings && layer.style.contextSettings.opacity != null && layer.style.contextSettings.opacity < 1
        ? { opacity: layer.style.contextSettings.opacity } : {}),
      children: (layer.layers || []).map(toSpec).filter(Boolean),
    };
    if (cls === 'artboard' || cls === 'symbolMaster') return { ...base, kind: 'frame', fills: base.fills.length ? base.fills : [{ type: 'solid', color: '#ffffff', opacity: 1 }] };
    if (cls === 'group' || cls === 'shapeGroup') return { ...base, kind: 'frame', clip: false, fills: [], strokes: [] };
    if (cls === 'rectangle') {
      const cr = layer.points && layer.points[0] && layer.points[0].cornerRadius;
      return { ...base, kind: 'rect', ...(cr ? { cornerRadius: cr } : {}) };
    }
    if (cls === 'oval') return { ...base, kind: 'ellipse' };
    if (cls === 'shapePath' || cls === 'polygon' || cls === 'star' || cls === 'triangle') {
      const anchors = anchorsFromPoints(layer.points, w, h);
      if (anchors.length >= 2) return { ...base, kind: 'path', anchors, closed: layer.isClosed !== false, fills: layer.isClosed !== false ? base.fills : [] };
      skipped++; return null;
    }
    if (cls === 'text') {
      const as = layer.attributedString || {};
      const attr0 = (as.attributes && as.attributes[0] && as.attributes[0].attributes) || {};
      const fd = (attr0.MSAttributedStringFontAttribute && attr0.MSAttributedStringFontAttribute.attributes) || {};
      return {
        ...base, kind: 'text', text: String(as.string || layer.name || ''),
        fontSize: fd.size || 14, fontFamily: fd.name || null,
        fills: base.fills.length ? base.fills : (attr0.MSAttributedStringColorAttribute ? [{ type: 'solid', color: col(attr0.MSAttributedStringColorAttribute), opacity: alpha(attr0.MSAttributedStringColorAttribute) }] : []),
      };
    }
    skipped++; // bitmap, symbolInstance, slice, …
    return null;
  };

  const specs = [];
  for (const key of pages) {
    let page;
    try { page = JSON.parse(td.decode(files.get(key))); } catch (_) { continue; }
    for (const layer of page.layers || []) { const s = toSpec(layer); if (s) specs.push(s); }
  }
  if (!specs.length) throw new Error('nothing importable in this .sketch (bitmaps and symbols are not supported yet)');
  return { specs, skipped };
}
