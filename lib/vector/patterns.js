/**
 * patterns.js — PATTERN FILLS: the tile model, generator sandbox, built-in
 * generators, and the AutoCAD .pat hatch importer.
 *
 * A pattern definition:
 *   { id, name, box: { w, h },
 *     source: { kind: 'vector', paths: [DisplayPath] }
 *           | { kind: 'raster', src: 'data:image/…' }
 *           | { kind: 'gen', script: '<generator id>', params: {…} } }
 *
 * DisplayPath = { d, fill, fillRule?, stroke?, sw?, op?, tint? } — a FLAT
 * DISPLAY LIST, never raw SVG markup. Packs are untrusted community content;
 * a display list has no escape hatch by construction (no <script>, no
 * external href, no CSS url()). `tint: true` paths recolor from the fill's
 * ink at render time.
 *
 * GENERATORS are pure functions `(params) => { w, h, paths }` — deliberately
 * NOT the command-script sandbox: they need no command access and must be
 * safe to evaluate during render. Same Function-shadow jail (globals blanked)
 * with nothing but Math reachable; results cached by (script, params) hash.
 *
 * The paint layer referencing a pattern (on node.fills[]):
 *   { type: 'pattern', ref: '<pack>/<id>', scale, rotation, offsetX, offsetY,
 *     stagger, ink, bg, opacity }
 */

// ------------------------------------------------------------ validate ----
const D_RE = /^[MmLlHhVvCcSsQqTtAaZz0-9eE,.\-+\s]+$/;
const COLOR_RE = /^(#[0-9a-fA-F]{3,8}|\$[\w-]{1,40})$/;
const BAD_RE = /:\/\/|url\(|<|javascript:/i;

/** One display path — throws with a reason on hostile/garbage input. */
export function validateDisplayPath(p) {
  if (!p || typeof p !== 'object') throw new Error('path must be an object');
  if (typeof p.d !== 'string' || !p.d.trim() || p.d.length > 20000 || !D_RE.test(p.d)) throw new Error('bad path data');
  for (const k of ['fill', 'stroke']) {
    if (p[k] != null && (typeof p[k] !== 'string' || !COLOR_RE.test(p[k]))) throw new Error('bad ' + k + ' color');
  }
  for (const k of Object.keys(p)) {
    if (!['d', 'fill', 'fillRule', 'stroke', 'sw', 'op', 'tint'].includes(k)) throw new Error('unknown key ' + k);
    if (typeof p[k] === 'string' && BAD_RE.test(p[k])) throw new Error('hostile content in ' + k);
  }
  return {
    d: p.d,
    fill: p.fill != null ? p.fill : (p.stroke ? null : '#1f2430'),
    ...(p.fillRule === 'evenodd' ? { fillRule: 'evenodd' } : {}),
    ...(p.stroke ? { stroke: p.stroke, sw: Math.max(0.05, Math.min(64, +p.sw || 1)) } : {}),
    ...(p.op != null ? { op: Math.max(0, Math.min(1, +p.op)) } : {}),
    ...(p.tint ? { tint: true } : {}),
  };
}

/** One pattern definition (see header). Throws on invalid. */
export function validatePatternDef(def) {
  if (!def || typeof def !== 'object') throw new Error('pattern must be an object');
  if (typeof def.id !== 'string' || !/^[a-z0-9][\w-]{0,39}$/i.test(def.id)) throw new Error('bad pattern id');
  const name = String(def.name || def.id).slice(0, 60);
  const bw = Math.max(1, Math.min(2048, +(def.box && def.box.w) || 64));
  const bh = Math.max(1, Math.min(2048, +(def.box && def.box.h) || 64));
  const s = def.source || {};
  let source;
  if (s.kind === 'vector') {
    if (!Array.isArray(s.paths) || !s.paths.length || s.paths.length > 64) throw new Error('vector tile needs 1-64 paths');
    source = { kind: 'vector', paths: s.paths.map(validateDisplayPath) };
  } else if (s.kind === 'raster') {
    if (typeof s.src !== 'string' || !/^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(s.src) || s.src.length > 400000) throw new Error('raster tile must be a data: image ≤300KB');
    source = { kind: 'raster', src: s.src };
  } else if (s.kind === 'gen') {
    if (typeof s.script !== 'string' || s.script.length > 60) throw new Error('gen needs a generator id');
    source = { kind: 'gen', script: s.script, params: s.params && typeof s.params === 'object' ? s.params : {} };
  } else throw new Error('source.kind must be vector | raster | gen');
  return { id: def.id, name, box: { w: bw, h: bh }, source };
}

// ----------------------------------------------------------- generators ----
// A generator: { id, name, params: [{key,label,type,min,max,step,default}],
// code: 'function BODY receiving (params) returning { w, h, paths }' }.
// Built-ins keep code as real functions; user generators arrive as strings
// and run through the same jail.
const jail = (code) => {
  // the scripting.js Function-shadow sandbox, minus api (generators are pure)
  // eslint-disable-next-line no-new-func
  return new Function(
    'params',
    'window', 'document', 'globalThis', 'self', 'top', 'parent', 'frames',
    'localStorage', 'sessionStorage', 'indexedDB', 'fetch', 'XMLHttpRequest',
    'WebSocket', 'Worker', 'importScripts', 'Function', 'host', 'Date',
    '"use strict"; return (() => {\n' + code + '\n})();'
  );
};

const _genCache = new Map(); // hash → { w, h, paths }
export function hash32(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(36);
}

/** Run a generator (built-in fn or user code string) → validated tile. */
export function runGenerator(gen, params) {
  const key = (gen.id || hash32(gen.code || '')) + '|' + JSON.stringify(params || {});
  if (_genCache.has(key)) return _genCache.get(key);
  let out;
  try {
    out = typeof gen.fn === 'function' ? gen.fn(params || {}) : jail(gen.code)(params || {});
  } catch (e) { out = null; }
  let tile = null;
  if (out && Array.isArray(out.paths)) {
    try {
      tile = {
        w: Math.max(1, Math.min(2048, +out.w || 64)), h: Math.max(1, Math.min(2048, +out.h || 64)),
        paths: out.paths.slice(0, 64).map(validateDisplayPath),
      };
    } catch (_) { tile = null; }
  }
  if (_genCache.size > 100) _genCache.delete(_genCache.keys().next().value);
  _genCache.set(key, tile);
  return tile;
}

const P = (key, label, min, max, step, dflt) => ({ key, label, type: 'range', min, max, step, default: dflt });
// seeded PRNG for generator randomness — parameters, never Math.random, so
// every client and every export rasterizes the same tile
const rng32 = (seed) => {
  let t = seed >>> 0;
  return () => {
    t = (t + 0x6D2B79F5) >>> 0;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
};
const dotD = (cx, cy, r) => `M${(cx - r).toFixed(2)} ${cy.toFixed(2)}a${r.toFixed(2)} ${r.toFixed(2)} 0 1 0 ${(r * 2).toFixed(2)} 0a${r.toFixed(2)} ${r.toFixed(2)} 0 1 0 ${(-r * 2).toFixed(2)} 0Z`;

/** The shipped generators — each ~15 lines of pure geometry. `tint: true`
 *  everywhere so the ink/bg colors on the fill drive the look. */
export const GENERATORS = [
  { id: 'stripes', name: 'Stripes', params: [P('width', 'Stripe', 1, 40, 1, 8), P('gap', 'Gap', 0, 60, 1, 8)],
    fn: ({ width = 8, gap = 8 }) => { const w = Math.max(2, width + gap); return { w, h: 8, paths: [{ d: `M0 0H${width}V8H0Z`, fill: '#1f2430', tint: true }] }; } },
  { id: 'checks', name: 'Checks', params: [P('size', 'Size', 2, 64, 1, 12)],
    fn: ({ size = 12 }) => { const s = size; return { w: s * 2, h: s * 2, paths: [{ d: `M0 0H${s}V${s}H0Z M${s} ${s}H${s * 2}V${s * 2}H${s}Z`, fill: '#1f2430', fillRule: 'evenodd', tint: true }] }; } },
  { id: 'grid', name: 'Grid', params: [P('cell', 'Cell', 4, 80, 1, 20), P('line', 'Line', 1, 8, 0.5, 1)],
    fn: ({ cell = 20, line = 1 }) => ({ w: cell, h: cell, paths: [{ d: `M0 0H${cell} M0 0V${cell}`, fill: null, stroke: '#1f2430', sw: line, tint: true }] }) },
  { id: 'dots', name: 'Dots', params: [P('size', 'Dot', 1, 24, 1, 4), P('gap', 'Gap', 2, 60, 1, 14), P('jitter', 'Position', 0, 100, 1, 0), P('sizeJitter', 'Size vary', 0, 100, 1, 0), P('seed', 'Seed', 1, 99, 1, 7)],
    fn: ({ size = 4, gap = 14, jitter = 0, sizeJitter = 0, seed = 7 }) => {
      const r = size / 2, j = (jitter / 100) * gap * 0.45, sj = sizeJitter / 100;
      if (!j && !sj) { const c = gap; return { w: c, h: c, paths: [{ d: dotD(c / 2, c / 2, r), fill: '#1f2430', tint: true }] }; }
      // Jitter needs a LARGE tile (8×8 cells) or the wobble repeats obviously —
      // an SVG pattern is always a repeating tile (true non-repetition would
      // mean per-node full-area paths, breaking the pure tile resolver), so a
      // long period + seamless edges is the honest fix. Draw order is FIXED
      // (2 position draws + 1 size draw per dot) — it is the wire format:
      // every client and export must see identical dots.
      const cells = 8, c = gap * cells, rnd = rng32(seed);
      let d = '';
      for (let gy = 0; gy < cells; gy++) for (let gx = 0; gx < cells; gx++) {
        const cx = gx * gap + gap / 2 + (rnd() - 0.5) * 2 * j;
        const cy = gy * gap + gap / 2 + (rnd() - 0.5) * 2 * j;
        const rr = Math.max(0.3, r * (1 - sj * 0.4 + rnd() * sj * 0.8));
        // toroidal wrap: a dot poking past a tile edge is redrawn on the
        // opposite side, so tiles join seamlessly instead of clipping circles
        const xs = [cx]; if (cx - rr < 0) xs.push(cx + c); else if (cx + rr > c) xs.push(cx - c);
        const ys = [cy]; if (cy - rr < 0) ys.push(cy + c); else if (cy + rr > c) ys.push(cy - c);
        for (const X of xs) for (const Y of ys) d += dotD(X, Y, rr);
      }
      return { w: c, h: c, paths: [{ d, fill: '#1f2430', tint: true }] };
    } },
  { id: 'speckle', name: 'Speckle', params: [P('density', 'Density', 4, 80, 1, 24), P('size', 'Size', 1, 10, 0.5, 2.5), P('vary', 'Vary', 0, 100, 1, 60), P('seed', 'Seed', 1, 99, 1, 7)],
    fn: ({ density = 24, size = 2.5, vary = 60, seed = 7 }) => {
      const S = 96, rnd = rng32(seed);
      let d = '';
      for (let i = 0; i < Math.min(120, density); i++) {
        const cx = rnd() * S, cy = rnd() * S, rr = Math.max(0.4, size * (1 - (vary / 100) * rnd()));
        // toroidal wrap (see dots): specks crossing a tile edge reappear on the
        // opposite side so the tile joins seamlessly instead of clipping
        const xs = [cx]; if (cx - rr < 0) xs.push(cx + S); else if (cx + rr > S) xs.push(cx - S);
        const ys = [cy]; if (cy - rr < 0) ys.push(cy + S); else if (cy + rr > S) ys.push(cy - S);
        for (const X of xs) for (const Y of ys) d += dotD(X, Y, rr);
      }
      return { w: S, h: S, paths: [{ d, fill: '#1f2430', tint: true }] };
    } },
  { id: 'crosshatch', name: 'Crosshatch', params: [P('gap', 'Gap', 3, 40, 1, 10), P('line', 'Line', 0.5, 6, 0.5, 1)],
    fn: ({ gap = 10, line = 1 }) => ({ w: gap, h: gap, paths: [{ d: `M0 0L${gap} ${gap} M${gap} 0L0 ${gap}`, fill: null, stroke: '#1f2430', sw: line, tint: true }] }) },
  { id: 'chevron', name: 'Chevron', params: [P('width', 'Width', 6, 80, 1, 24), P('height', 'Height', 3, 40, 1, 10), P('line', 'Line', 1, 10, 0.5, 3)],
    fn: ({ width = 24, height = 10, line = 3 }) => ({ w: width, h: height * 2, paths: [{ d: `M0 ${height}L${width / 2} 0L${width} ${height} M0 ${height * 2}L${width / 2} ${height}L${width} ${height * 2}`, fill: null, stroke: '#1f2430', sw: line, tint: true }] }) },
  { id: 'herringbone', name: 'Herringbone', params: [P('brick', 'Brick', 8, 80, 1, 24), P('line', 'Line', 0.5, 6, 0.5, 1.5)],
    fn: ({ brick = 24, line = 1.5 }) => { const b = brick, h = b / 2; return { w: b, h: b, paths: [{ d: `M0 0L${h} ${h}L0 ${b} M${h} ${h}L${b} 0 M${h} ${h}L${b} ${b}`, fill: null, stroke: '#1f2430', sw: line, tint: true }] }; } },
  { id: 'scales', name: 'Scales', params: [P('size', 'Scale', 8, 80, 1, 24)],
    fn: ({ size = 24 }) => { const s = size, r = s / 2; return { w: s, h: r, paths: [{ d: `M0 ${r}a${r} ${r} 0 0 1 ${s} 0 M${-r} 0a${r} ${r} 0 0 1 ${s} 0 M${r} 0a${r} ${r} 0 0 1 ${s} 0`, fill: null, stroke: '#1f2430', sw: 1.5, tint: true }] }; } },
  { id: 'hexagons', name: 'Hexagons', params: [P('size', 'Size', 6, 60, 1, 16), P('line', 'Line', 0.5, 5, 0.5, 1)],
    fn: ({ size = 16, line = 1 }) => {
      const s = size, w = s * Math.sqrt(3), h = s * 1.5;
      const hx = (cx, cy) => { let d = ''; for (let i = 0; i < 6; i++) { const a = Math.PI / 6 + i * Math.PI / 3; d += (i ? 'L' : 'M') + (cx + Math.cos(a) * s).toFixed(2) + ' ' + (cy + Math.sin(a) * s).toFixed(2); } return d + 'Z'; };
      return { w, h, paths: [{ d: hx(0, 0) + hx(w, 0) + hx(w / 2, h) + hx(-w / 2, h) + hx(w * 1.5, h), fill: null, stroke: '#1f2430', sw: line, tint: true }] };
    } },
  // ---- 1950s PRINT STYLES: the retro-print texture family (lines with
  // thickness jitter and ink skip, squiggle noise, ben-day dots, stipple).
  // All seeded + toroidal like dots, so tiles join seamlessly.
  { id: 'printlines', name: 'Print lines', params: [P('gap', 'Gap', 3, 30, 1, 7), P('thick', 'Thick', 0.5, 6, 0.5, 2), P('jitter', 'Jitter', 0, 100, 1, 45), P('smooth', 'Smooth', 0, 100, 1, 45), P('skip', 'Ink skip', 0, 100, 1, 20), P('seed', 'Seed', 1, 99, 1, 7)],
    fn: ({ gap = 7, thick = 2, jitter = 45, smooth = 45, skip = 20, seed = 7 }) => {
      // Each ink run is a RIBBON: sample a centreline and a half-thickness
      // along it, then draw the top edge out and the bottom edge back.
      // `smooth` does two things at once, which is what the eye reads as one
      // quality: it lengthens the moving average over the sampled wobble
      // (rolling relief instead of per-segment steps) and it curves the joins
      // (Catmull-Rom → cubics) instead of stepping them. At 0 the run is the
      // old hard-edged blocky strip; at 100 it is a continuous brush line.
      const rows = 8, W = 96, c = gap * rows, rnd = rng32(seed);
      const sm = Math.max(0, Math.min(100, smooth)) / 100;
      const jit = Math.max(0, Math.min(100, jitter)) / 100;
      const step = 3 + (1 - sm) * 9;                 // sample spacing along x
      const win = Math.round(sm * 4);                // moving-average half-width
      const avg = (arr, i) => { let t = 0, n = 0; for (let k = -win; k <= win; k++) { const j = i + k; if (j >= 0 && j < arr.length) { t += arr[j]; n++; } } return t / (n || 1); };
      const pt = (x, y) => x.toFixed(2) + ' ' + y.toFixed(2);
      // Catmull-Rom through the sampled edge, as cubics (sm scales the tangents
      // so 0 = polyline)
      const edge = (pts, first) => {
        let out = (first ? 'M' : 'L') + pt(pts[0].x, pts[0].y);
        for (let i = 0; i < pts.length - 1; i++) {
          const p0 = pts[i - 1] || pts[i], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2] || pts[i + 1];
          if (sm <= 0.001) { out += 'L' + pt(p2.x, p2.y); continue; }
          const k = sm / 6;
          out += 'C' + pt(p1.x + (p2.x - p0.x) * k, p1.y + (p2.y - p0.y) * k)
            + ' ' + pt(p2.x - (p3.x - p1.x) * k, p2.y - (p3.y - p1.y) * k) + ' ' + pt(p2.x, p2.y);
        }
        return out;
      };
      let d = '';
      for (let r = 0; r < rows; r++) {
        const y0 = r * gap + gap / 2;
        let x = 0;
        while (x < W) {
          const run = 6 + rnd() * 22;
          const skipHere = rnd() < (skip / 100) * 0.8;
          if (!skipHere) {
            const x1 = Math.min(W, x + run);
            const n = Math.max(2, Math.ceil((x1 - x) / step) + 1);
            const wob = [], th = [];
            for (let i = 0; i < n; i++) {
              wob.push((rnd() - 0.5) * jit * gap * 0.6);
              th.push(Math.max(0.3, thick * (1 - jit * 0.6 + rnd() * jit * 1.2)));
            }
            const top = [], bot = [];
            for (let i = 0; i < n; i++) {
              const px = x + ((x1 - x) * i) / (n - 1);
              const cy = y0 + avg(wob, i), h = avg(th, i) / 2;
              top.push({ x: px, y: cy - h }); bot.unshift({ x: px, y: cy + h });
            }
            d += edge(top, true) + edge(bot, false) + 'Z';
          }
          x += run + (skipHere ? 2 + rnd() * 6 : 0);
        }
      }
      return { w: W, h: c, paths: [{ d, fill: '#1f2430', tint: true }] };
    } },
  { id: 'vermicelli', name: 'Squiggle', params: [P('density', 'Worms', 4, 40, 1, 16), P('size', 'Size', 4, 20, 1, 9), P('thick', 'Thick', 0.5, 5, 0.5, 1.8), P('seed', 'Seed', 1, 99, 1, 7)],
    fn: ({ density = 16, size = 9, thick = 1.8, seed = 7 }) => {
      // short random-walk worms — the classic vermicelli/mimeo noise texture
      const S = 96, rnd = rng32(seed);
      let d = '';
      for (let i = 0; i < Math.min(48, density); i++) {
        let x = rnd() * S, y = rnd() * S, a = rnd() * 6.28;
        d += `M${x.toFixed(1)} ${y.toFixed(1)}`;
        const steps = 2 + Math.round(rnd() * 3);
        for (let k = 0; k < steps; k++) {
          a += (rnd() - 0.5) * 2.6;
          const nx = x + Math.cos(a) * size, ny = y + Math.sin(a) * size;
          const cx = x + Math.cos(a + (rnd() - 0.5)) * size * 0.6, cy = y + Math.sin(a + (rnd() - 0.5)) * size * 0.6;
          d += `Q${cx.toFixed(1)} ${cy.toFixed(1)} ${nx.toFixed(1)} ${ny.toFixed(1)}`;
          x = nx; y = ny;
        }
      }
      return { w: S, h: S, paths: [{ d, fill: null, stroke: '#1f2430', sw: thick, tint: true }] };
    } },
  { id: 'benday', name: 'Ben-Day', params: [P('size', 'Dot', 1, 16, 0.5, 3), P('gap', 'Gap', 3, 30, 1, 8), P('stagger2', 'Stagger', 0, 100, 1, 50)],
    fn: ({ size = 3, gap = 8, stagger2 = 50 }) => {
      // the comics printing dot: crisp staggered rows; the offset row's dot
      // wraps toroidally so any stagger tiles seamlessly
      const r = size / 2, off = ((stagger2 / 100) * gap) % gap;
      const x2 = (gap / 2 + off) % gap;
      let d = dotD(gap / 2, gap / 2, r);
      const xs = [x2]; if (x2 - r < 0) xs.push(x2 + gap); else if (x2 + r > gap) xs.push(x2 - gap);
      for (const X of xs) d += dotD(X, gap * 1.5, r);
      return { w: gap, h: gap * 2, paths: [{ d, fill: '#1f2430', tint: true }] };
    } },
  { id: 'stipple', name: 'Stipple', params: [P('density', 'Density', 20, 200, 5, 90), P('size', 'Size', 0.4, 3, 0.1, 0.9), P('vary', 'Vary', 0, 100, 1, 70), P('seed', 'Seed', 1, 99, 1, 7)],
    fn: ({ density = 90, size = 0.9, vary = 70, seed = 7 }) => {
      // fine engraver stipple: many tiny dots, sizes power-law
      const S = 72, rnd = rng32(seed);
      let d = '';
      for (let i = 0; i < Math.min(220, density); i++) {
        const rr = Math.max(0.15, size * (1 - (vary / 100) * Math.pow(rnd(), 0.7)));
        const cx = rnd() * S, cy = rnd() * S;
        const xs = [cx]; if (cx - rr < 0) xs.push(cx + S); else if (cx + rr > S) xs.push(cx - S);
        const ys = [cy]; if (cy - rr < 0) ys.push(cy + S); else if (cy + rr > S) ys.push(cy - S);
        for (const X of xs) for (const Y of ys) d += dotD(X, Y, rr);
      }
      return { w: S, h: S, paths: [{ d, fill: '#1f2430', tint: true }] };
    } },
  { id: 'halftone', name: 'Halftone', params: [P('cell', 'Cell', 4, 30, 1, 10), P('bias', 'Bias', 0, 100, 1, 50)],
    fn: ({ cell = 10, bias = 50 }) => {
      const c = cell, k = bias / 100;
      const dot = (cx, cy, r) => `M${(cx - r).toFixed(2)} ${cy.toFixed(2)}a${r.toFixed(2)} ${r.toFixed(2)} 0 1 0 ${(r * 2).toFixed(2)} 0a${r.toFixed(2)} ${r.toFixed(2)} 0 1 0 ${(-r * 2).toFixed(2)} 0Z`;
      const r1 = c * 0.18 + c * 0.3 * k, r2 = c * 0.42 - c * 0.3 * k;
      return { w: c * 2, h: c * 2, paths: [{ d: dot(c / 2, c / 2, r1) + dot(c * 1.5, c * 1.5, r1) + dot(c * 1.5, c / 2, r2) + dot(c / 2, c * 1.5, r2), fill: '#1f2430', tint: true }] };
    } },
];
export const generatorById = (id) => GENERATORS.find((g) => g.id === id) || null;

// ------------------------------------------------------ AutoCAD .pat -----
/**
 * Parse AutoCAD/hatch `.pat` text → [{ name, desc, lines }] where each line
 * family is { angle°, x0, y0, dx, dy, dash: [len…] } (positive dash draws,
 * negative gaps, 0 → dot rendered as a short dash). The only genuinely open
 * VECTOR pattern standard; huge free architectural corpora exist.
 */
export function parsePat(text) {
  const out = [];
  let cur = null;
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.replace(/;.*$/, '').trim();
    if (!line) continue;
    if (line[0] === '*') {
      const m = /^\*([^,]+),?(.*)$/.exec(line);
      cur = { name: (m ? m[1] : 'pattern').trim().slice(0, 60), desc: (m && m[2] ? m[2] : '').trim().slice(0, 120), lines: [] };
      out.push(cur);
    } else if (cur) {
      const nums = line.split(',').map((v) => parseFloat(v)).filter((v) => Number.isFinite(v));
      if (nums.length >= 5 && cur.lines.length < 32) {
        cur.lines.push({ angle: nums[0], x0: nums[1], y0: nums[2], dx: nums[3], dy: nums[4], dash: nums.slice(5, 11) });
      }
    }
  }
  return out.filter((p) => p.lines.length);
}

/**
 * Bake one parsed .pat pattern into a vector tile (display list). The
 * pragmatic tiling from the plan: pick a bounded tile, overdraw one period
 * on every side, let <pattern> clip. `unit` scales AutoCAD units → px.
 */
export function patToTile(pat, { unit = 8 } = {}) {
  // tile size: the least common comfortable multiple of each family's
  // perpendicular spacing, capped — exactness matters less than seams rarely
  // landing inside the visible tile (we overdraw a full period each side).
  let tile = 16;
  for (const L of pat.lines) tile = Math.max(tile, Math.abs(L.dy || 1) * unit * 2);
  tile = Math.min(512, Math.ceil(tile));
  const paths = [];
  for (const L of pat.lines.slice(0, 16)) {
    const th = (L.angle * Math.PI) / 180;
    const ux = Math.cos(th), uy = Math.sin(th);        // along the family
    const px = -uy, py = ux;                            // perpendicular step
    const step = Math.max(0.5, Math.abs(L.dy || 1) * unit);
    const shift = (L.dx || 0) * unit;                   // along-line stagger per row
    const dash = (L.dash || []).map((v) => v * unit);
    const total = dash.reduce((s, v) => s + Math.abs(v), 0);
    const segs = [];
    const rows = Math.ceil((tile * 2.83) / step); // cover the rotated tile + overdraw
    for (let r = -rows; r <= rows; r++) {
      const bx = (L.x0 || 0) * unit + px * step * r + ux * shift * r;
      const by = (L.y0 || 0) * unit + py * step * r + uy * shift * r;
      const span = tile * 2.83;
      if (!total) {
        segs.push(`M${(bx - ux * span).toFixed(2)} ${(by - uy * span).toFixed(2)}L${(bx + ux * span).toFixed(2)} ${(by + uy * span).toFixed(2)}`);
      } else {
        let t = -span;
        let i = 0;
        while (t < span) {
          const len = Math.abs(dash[i % dash.length]) || unit * 0.15;
          if (dash[i % dash.length] >= 0) {
            const l2 = dash[i % dash.length] === 0 ? unit * 0.12 : len; // 0 = dot
            segs.push(`M${(bx + ux * t).toFixed(2)} ${(by + uy * t).toFixed(2)}L${(bx + ux * (t + l2)).toFixed(2)} ${(by + uy * (t + l2)).toFixed(2)}`);
          }
          t += len || unit * 0.15;
          i++;
        }
      }
      if (segs.length > 4000) break;
    }
    if (segs.length) paths.push({ d: segs.join(''), fill: null, stroke: '#1f2430', sw: Math.max(0.5, unit * 0.08), tint: true });
  }
  return { w: tile, h: tile, paths };
}

// ----------------------------------------------------------- resolve -----
/**
 * Resolve a pattern ref → concrete tile { w, h, paths | src }. `lookup` is
 * the host's asset resolver ('pack/id' → def) — built-in generators answer
 * 'gen/<id>' directly so the picker never opens empty.
 */
export function resolveTile(ref, lookup, params) {
  if (typeof ref !== 'string') return null;
  const def = (lookup && lookup(ref)) || null;
  if (def) {
    const s = def.source || {};
    if (s.kind === 'vector') return { w: def.box.w, h: def.box.h, paths: s.paths };
    if (s.kind === 'raster') return { w: def.box.w, h: def.box.h, src: s.src };
    if (s.kind === 'gen') {
      const g = generatorById(s.script);
      const t = g ? runGenerator(g, { ...(s.params || {}), ...(params || {}) }) : null;
      return t || null;
    }
    return null;
  }
  if (ref.startsWith('gen/')) {
    const g = generatorById(ref.slice(4));
    const t = g ? runGenerator(g, params || {}) : null;
    return t || null;
  }
  return null;
}
