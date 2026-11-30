/**
 * shared/video/engine-compositor.js — the dumb rasterizer.
 *
 * ONE file for every host (video-editor, video-3d, the review player) — was
 * two byte-identical app-local copies. Zero app-relative dependencies; every
 * importer must pin the SAME `?v`.
 *
 * `drawFrame(ctx, ops, sources, opts)` paints a planFrame() op list onto any
 * 2D context (preview canvas OR export OffscreenCanvas — the same code path,
 * which is what makes the editor WYSIWYG). It draws whatever `sources`
 * resolves: preview resolves video elements and leaves overlays/captions to
 * the DOM/SVG layers (returns null); export resolves EVERYTHING to bitmaps.
 *
 * Stays 2D-canvas for v1 — the planner/rasterizer split means a WebGL
 * rasterizer can replace this file without touching the plan format.
 */

let FILTER_OK = null;
function filterSupported(ctx) {
  if (FILTER_OK !== null) return FILTER_OK;
  try { ctx.filter = 'blur(1px)'; FILTER_OK = ctx.filter !== 'none' && ctx.filter !== ''; ctx.filter = 'none'; }
  catch (_) { FILTER_OK = false; }
  return FILTER_OK;
}

// ---- CANVAS effects (noise / sci-fi glitch / wave / chroma key) -----------
// Per-pixel and compositing passes the CSS filter string can't express.
// They run on reusable scratch canvases at the op's DEVICE size, in both the
// preview canvas and the export OffscreenCanvas (same code = WYSIWYG).

const mkCanvas = (w, h) => {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h);
  const c = document.createElement('canvas'); c.width = w; c.height = h; return c;
};
let scratchA = null, scratchB = null, noiseTile = null;
const scratch = (which, w, h) => {
  let c = which === 0 ? scratchA : scratchB;
  if (!c || c.width < w || c.height < h) {
    c = mkCanvas(Math.max(w, 64), Math.max(h, 64));
    if (which === 0) scratchA = c; else scratchB = c;
  }
  return c;
};
function getNoiseTile() {
  if (noiseTile) return noiseTile;
  const N = 160;
  noiseTile = mkCanvas(N, N);
  const nctx = noiseTile.getContext('2d');
  const img = nctx.createImageData(N, N);
  for (let i = 0; i < img.data.length; i += 4) {
    const v = (Math.random() * 255) | 0;
    img.data[i] = v; img.data[i + 1] = v; img.data[i + 2] = v; img.data[i + 3] = 255;
  }
  nctx.putImageData(img, 0, 0);
  return noiseTile;
}
const hash01 = (n) => { const s = Math.sin(n * 127.1) * 43758.5453; return s - Math.floor(s); };
const hexRgb = (hex) => {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || '').trim());
  const v = m ? parseInt(m[1], 16) : 0x00b140;
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
};

/** Render `src` through the op's canvas effects; returns {canvas,w,h}. */
function applyCanvasFx(src, op, sw, sh) {
  sw = Math.max(2, Math.min(4096, Math.round(sw)));
  sh = Math.max(2, Math.min(4096, Math.round(sh)));
  let curIdx = 0;
  let cur = scratch(0, sw, sh);
  let cctx = cur.getContext('2d');
  const reset = (c2) => {
    c2.setTransform(1, 0, 0, 1, 0, 0);
    c2.globalAlpha = 1;
    c2.globalCompositeOperation = 'source-over';
    c2.clearRect(0, 0, sw, sh);
  };
  reset(cctx);
  try { cctx.drawImage(src, 0, 0, sw, sh); } catch (_) { return null; }
  // ping-pong between the two scratches for the passes that re-draw
  const swap = () => {
    curIdx = 1 - curIdx;
    const next = scratch(curIdx, sw, sh);
    const nctx = next.getContext('2d');
    reset(nctx);
    return [next, nctx];
  };
  const t = op.fxT || 0;
  for (const e of op.fxc) {
    const p = e.params || {};
    if (e.type === 'noise') {
      const amt = Math.max(0, Math.min(1, p.amount == null ? 0.35 : p.amount));
      if (amt <= 0) continue;
      const tile = getNoiseTile();
      const ox = Math.floor(hash01(Math.floor(t / 33) + 1) * 160);
      const oy = Math.floor(hash01(Math.floor(t / 33) + 7) * 160);
      cctx.save();
      cctx.globalAlpha = amt * 0.45;
      cctx.globalCompositeOperation = 'source-atop'; // grain stays inside the content alpha
      for (let y = -oy; y < sh; y += 160) for (let x = -ox; x < sw; x += 160) cctx.drawImage(tile, x, y);
      cctx.restore();
    } else if (e.type === 'scifi') {
      const amt = Math.max(0, Math.min(1, p.amount == null ? 0.5 : p.amount));
      const scan = Math.max(0, Math.min(1, p.scan == null ? 0.4 : p.scan));
      const frame = Math.floor(t / 80);
      const prev = cur;
      const [next, nctx] = swap();
      // RGB-ish split: two ghosts offset horizontally under the main pass
      const split = Math.round(amt * 4 * (0.5 + hash01(frame)));
      if (split > 0) {
        nctx.globalAlpha = 0.5;
        nctx.drawImage(prev, -split, 0);
        nctx.drawImage(prev, split, 0);
        nctx.globalAlpha = 1;
      }
      nctx.drawImage(prev, 0, 0);
      // glitch slices: a few rows shifted, re-rolled every 80ms
      const slices = Math.round(amt * 4);
      for (let i = 0; i < slices; i++) {
        if (hash01(frame * 13 + i * 3) < 0.45) continue; // intermittent
        const gy = Math.floor(hash01(frame * 7 + i) * sh);
        const gh = Math.max(2, Math.floor(hash01(frame * 5 + i * 11) * sh * 0.06));
        const gdx = Math.round((hash01(frame * 3 + i * 17) - 0.5) * amt * sw * 0.12);
        nctx.drawImage(prev, 0, gy, sw, gh, gdx, gy, sw, gh);
      }
      if (scan > 0) {
        nctx.save();
        nctx.globalCompositeOperation = 'source-atop';
        nctx.fillStyle = `rgba(0,0,0,${0.22 * scan})`;
        for (let y = frame % 3; y < sh; y += 3) nctx.fillRect(0, y, sw, 1);
        nctx.restore();
      }
      cur = next; cctx = nctx;
    } else if (e.type === 'wave') {
      const amp = (p.amp == null ? 12 : p.amp) * (sw / Math.max(1, op.rect.w)); // world→device
      const freq = Math.max(1, p.freq == null ? 8 : p.freq);
      const speed = p.speed == null ? 1 : p.speed;
      if (amp > 0.25) {
        const prev = cur;
        const [next, nctx] = swap();
        const step = 3;
        for (let y = 0; y < sh; y += step) {
          const dx = Math.sin((y / sh) * freq * Math.PI * 2 + t * 0.002 * Math.PI * speed) * amp;
          nctx.drawImage(prev, 0, y, sw, step, dx, y, sw, step);
        }
        cur = next; cctx = nctx;
      }
    } else if (e.type === 'chroma') {
      const [kr, kg, kb] = hexRgb(p.keyColor);
      const thr = (p.threshold == null ? 0.32 : p.threshold) * 441.7;
      const sm = Math.max(1, (p.smooth == null ? 0.08 : p.smooth) * 441.7);
      try {
        const img = cctx.getImageData(0, 0, sw, sh);
        const d = img.data;
        for (let i = 0; i < d.length; i += 4) {
          const dr = d[i] - kr, dg = d[i + 1] - kg, db = d[i + 2] - kb;
          const dist = Math.sqrt(dr * dr + dg * dg + db * db);
          if (dist < thr) d[i + 3] = 0;
          else if (dist < thr + sm) d[i + 3] = Math.round(d[i + 3] * ((dist - thr) / sm));
        }
        cctx.putImageData(img, 0, 0);
      } catch (_) { /* tainted canvas — skip keying */ }
    } else if (e.type === 'vignette') {
      const amt = Math.max(0, Math.min(1, p.amount == null ? 0.4 : p.amount));
      const soft = Math.max(0, Math.min(1, p.softness == null ? 0.6 : p.softness));
      if (amt > 0) {
        const cx = sw / 2, cy = sh / 2, R = Math.hypot(cx, cy);
        const g = cctx.createRadialGradient(cx, cy, R * (0.9 - soft * 0.65), cx, cy, R);
        g.addColorStop(0, 'rgba(0,0,0,0)');
        g.addColorStop(1, `rgba(0,0,0,${amt})`);
        cctx.save();
        cctx.globalCompositeOperation = 'source-atop'; // darken within content alpha
        cctx.fillStyle = g;
        cctx.fillRect(0, 0, sw, sh);
        cctx.restore();
      }
    } else if (e.type === 'scanlines') {
      const it = Math.max(0, Math.min(1, p.intensity == null ? 0.45 : p.intensity));
      const sp = Math.max(2, Math.round((p.spacing == null ? 3 : p.spacing) * (sh / Math.max(1, op.rect.h))));
      if (it > 0) {
        cctx.save();
        cctx.globalCompositeOperation = 'source-atop';
        cctx.fillStyle = `rgba(0,0,0,${0.5 * it})`;
        for (let y = 0; y < sh; y += sp) cctx.fillRect(0, y, sw, Math.max(1, Math.floor(sp / 2)));
        cctx.restore();
      }
    } else if (e.type === 'temperature') {
      const tw = Math.max(-1, Math.min(1, p.temp == null ? 0 : p.temp));
      if (tw !== 0) {
        const rG = 1 + 0.35 * tw, bG = 1 - 0.35 * tw;
        try {
          const img = cctx.getImageData(0, 0, sw, sh); const d = img.data;
          for (let i = 0; i < d.length; i += 4) { d[i] = Math.min(255, d[i] * rG); d[i + 2] = Math.min(255, d[i + 2] * bG); }
          cctx.putImageData(img, 0, 0);
        } catch (_) {}
      }
    } else if (e.type === 'duotone') {
      const [sr, sg, sb] = hexRgb(p.shadow || '#11163a');
      const [hr, hg, hb] = hexRgb(p.highlight || '#ff5ea8');
      try {
        const img = cctx.getImageData(0, 0, sw, sh); const d = img.data;
        for (let i = 0; i < d.length; i += 4) {
          const l = (0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]) / 255;
          d[i] = sr + (hr - sr) * l; d[i + 1] = sg + (hg - sg) * l; d[i + 2] = sb + (hb - sb) * l;
        }
        cctx.putImageData(img, 0, 0);
      } catch (_) {}
    } else if (e.type === 'chromaticAberration') {
      const amt = Math.max(0, Math.min(1, p.amount == null ? 0.5 : p.amount));
      const off = Math.round(amt * sw * 0.012);
      if (off > 0) {
        try {
          const img = cctx.getImageData(0, 0, sw, sh);
          const s = img.data;
          const out = cctx.createImageData(sw, sh);
          const o = out.data;
          for (let y = 0; y < sh; y++) {
            const row = y * sw;
            for (let x = 0; x < sw; x++) {
              const i = (row + x) * 4;
              const xr = x + off < sw ? x + off : sw - 1;
              const xb = x - off >= 0 ? x - off : 0;
              o[i] = s[(row + xr) * 4];           // R shifted right
              o[i + 1] = s[i + 1];                // G centered
              o[i + 2] = s[(row + xb) * 4 + 2];   // B shifted left
              o[i + 3] = s[i + 3];                // alpha centered
            }
          }
          cctx.putImageData(out, 0, 0);
        } catch (_) {}
      }
    } else if (e.type === 'sharpen') {
      const a = Math.max(0, Math.min(1, p.amount == null ? 0.5 : p.amount));
      if (a > 0) {
        try {
          const img = cctx.getImageData(0, 0, sw, sh);
          const s = img.data;
          const out = cctx.createImageData(sw, sh);
          const o = out.data;
          const at = (x, y) => ((y < 0 ? 0 : y >= sh ? sh - 1 : y) * sw + (x < 0 ? 0 : x >= sw ? sw - 1 : x)) * 4;
          const k = 1 + 4 * a;
          for (let y = 0; y < sh; y++) {
            for (let x = 0; x < sw; x++) {
              const i = (y * sw + x) * 4;
              const l = at(x - 1, y), r = at(x + 1, y), u = at(x, y - 1), dn = at(x, y + 1);
              for (let c = 0; c < 3; c++) {
                const v = k * s[i + c] - a * (s[l + c] + s[r + c] + s[u + c] + s[dn + c]);
                o[i + c] = v < 0 ? 0 : v > 255 ? 255 : v;
              }
              o[i + 3] = s[i + 3];
            }
          }
          cctx.putImageData(out, 0, 0);
        } catch (_) {}
      }
    } else if (e.type === 'bloom') {
      const amt = Math.max(0, Math.min(1, p.amount == null ? 0.45 : p.amount));
      const thr = Math.max(0, Math.min(1, p.threshold == null ? 0.6 : p.threshold));
      if (amt > 0) {
        const prev = cur;
        const [next, nctx] = swap();
        nctx.drawImage(prev, 0, 0); // base
        nctx.save();
        nctx.globalCompositeOperation = 'lighter'; // additive glow
        nctx.globalAlpha = amt;
        if (filterSupported(nctx)) nctx.filter = `blur(${Math.max(1, Math.round(sw * 0.012))}px) brightness(${1 + amt * 0.5}) contrast(${1 + thr})`;
        nctx.drawImage(prev, 0, 0);
        if (filterSupported(nctx)) nctx.filter = 'none';
        nctx.restore();
        cur = next; cctx = nctx;
      }
    } else if (e.type === 'pixelate') {
      const px = Math.max(2, p.size == null ? 12 : p.size);
      const block = Math.max(2, px * (sw / Math.max(1, op.rect.w))); // world→device
      const dw = Math.max(1, Math.round(sw / block)), dh = Math.max(1, Math.round(sh / block));
      const prev = cur;
      const [tmp, tctx] = swap();
      tctx.imageSmoothingEnabled = false;
      tctx.drawImage(prev, 0, 0, sw, sh, 0, 0, dw, dh); // downscale
      const [next, nctx] = swap();
      nctx.imageSmoothingEnabled = false;
      nctx.drawImage(tmp, 0, 0, dw, dh, 0, 0, sw, sh); // upscale (blocky)
      cur = next; cctx = nctx;
    }
  }
  return { canvas: cur, w: sw, h: sh };
}

export function drawFrame(ctx, ops, sources, opts) {
  // ops are WORLD coords; `origin` is the crop rect's top-left (the stage —
  // or any export-target frame), `width/height` its world size, `scale`
  // world units → device px.
  const { width, height, bg, scale = 1, origin = { x: 0, y: 0 } } = opts;
  ctx.setTransform(scale, 0, 0, scale, -origin.x * scale, -origin.y * scale);
  ctx.globalAlpha = 1;
  if (filterSupported(ctx)) ctx.filter = 'none';
  if (bg == null || bg === 'transparent') {
    // workspace preview: the canvas floats over the dot-grid viewport
    ctx.clearRect(origin.x, origin.y, width, height);
  } else {
    ctx.fillStyle = bg;
    ctx.fillRect(origin.x, origin.y, width, height);
  }

  for (const op of ops) {
    if (op.kind === 'solid') {
      ctx.save();
      ctx.globalAlpha = op.alpha;
      ctx.fillStyle = op.color || '#000000';
      const r = op.rect || { x: 0, y: 0, w: width, h: height };
      ctx.fillRect(r.x, r.y, r.w, r.h);
      ctx.restore();
      continue;
    }
    if (op.kind === 'edgeline') {
      // connectors draw as live vector strokes — no raster, identical in
      // preview and export, crisp at any zoom
      ctx.save();
      if (op.clipRect) { ctx.beginPath(); ctx.rect(op.clipRect.x, op.clipRect.y, op.clipRect.w, op.clipRect.h); ctx.clip(); }
      ctx.globalAlpha = op.alpha;
      ctx.strokeStyle = op.color || '#9aa0aa';
      ctx.lineWidth = op.lineWidth || 2;
      ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      if (op.dash) ctx.setLineDash(op.dash);
      try {
        ctx.stroke(new Path2D(op.d));
        ctx.setLineDash([]);
        ctx.fillStyle = op.color || '#9aa0aa';
        for (const a of op.arrows || []) ctx.fill(new Path2D(a));
      } catch (_) {}
      ctx.restore();
      continue;
    }
    const src = sources.get(op.clipId, op);
    if (!src) continue; // source still loading (raster/video warm-up)
    ctx.save();
    if (op.clipRect) {
      ctx.beginPath();
      ctx.rect(op.clipRect.x, op.clipRect.y, op.clipRect.w, op.clipRect.h);
      ctx.clip();
    }
    if (op.maskD) {
      // shape mask (world coords): video clipped to a circle/path/etc —
      // Path2D accepts the SVG d directly, identical in preview and export
      try { ctx.clip(new Path2D(op.maskD)); } catch (_) {}
    }
    ctx.globalAlpha = op.alpha;
    if (op.filter && filterSupported(ctx)) ctx.filter = op.filter;
    const vis = op.rect;          // visible box (the crop window)
    const dr = op.drawRect || vis; // where the FULL source draws (== vis if no crop)
    const cropped = !!op.drawRect;
    const { x, y, w, h } = vis;
    // canvas effects render through a device-resolution scratch first (sized
    // to the CONTENT box so a cropped clip keeps full coverage)
    let drawSrc = src;
    if (op.fxc && op.fxc.length) {
      const fxd = applyCanvasFx(src, op, dr.w * scale, dr.h * scale);
      if (fxd) drawSrc = fxd.canvas;
    }
    try {
      if (op.rotation) {
        ctx.translate(x + w / 2, y + h / 2);
        ctx.rotate((op.rotation * Math.PI) / 180);
        if (cropped) { ctx.beginPath(); ctx.rect(-w / 2, -h / 2, w, h); ctx.clip(); } // crop window rotates with the clip
        const ox = dr.x - (x + w / 2), oy = dr.y - (y + h / 2);
        if (drawSrc !== src) ctx.drawImage(drawSrc, 0, 0, Math.round(dr.w * scale), Math.round(dr.h * scale), ox, oy, dr.w, dr.h);
        else ctx.drawImage(drawSrc, ox, oy, dr.w, dr.h);
      } else {
        if (cropped) { ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip(); }
        if (drawSrc !== src) ctx.drawImage(drawSrc, 0, 0, Math.round(dr.w * scale), Math.round(dr.h * scale), dr.x, dr.y, dr.w, dr.h);
        else ctx.drawImage(drawSrc, dr.x, dr.y, dr.w, dr.h);
      }
    } catch (_) { /* source mid-load */ }
    if (op.filter && filterSupported(ctx)) ctx.filter = 'none';
    ctx.restore();
  }
}

/** Has this browser's 2D canvas got filter support? (UI badge) */
export function canvasFilterSupported() {
  if (FILTER_OK !== null) return FILTER_OK;
  try {
    const c = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(1, 1) : document.createElement('canvas');
    return filterSupported(c.getContext('2d'));
  } catch (_) { return false; }
}
