/**
 * shared/video/gif-encoder.js — animated GIF encoding for the video export.
 *
 * WHY HAND-WRITTEN (2026-09-18, GIF export for Video Studio). A GIF of a
 * motion composition is mostly a still picture with one thing moving, and a
 * writer that stores every frame as a full, freshly quantized canvas gets
 * that case wrong twice: the file is many times larger than it needs to be,
 * and a still background shimmers because each frame's palette maps it to a
 * slightly different color. This encoder is built around that case:
 *
 *   1. FRAME DIFFERENCING. After the first frame, a frame stores only the
 *      bounding rectangle of the pixels that changed, and inside it every
 *      pixel that did not change is the transparent index over the retained
 *      previous picture (disposal 1, "do not dispose"). A still pixel is
 *      never re-quantized, so it cannot shimmer. "Changed" is measured
 *      against the SOURCE color the pixel had when it was last written (not
 *      the previous frame), so slow drift is bounded by `tolerance` instead
 *      of accumulating, and decoder noise in footage does not force a full
 *      rewrite of every frame. A frame with nothing changed is folded into
 *      the previous frame's delay rather than written.
 *   2. EXACT PALETTES FOR FLAT ART. Each frame gets its own local color
 *      table built from ITS changed pixels only. When those hold at most 256
 *      distinct colors (255 when the frame also needs a transparent index)
 *      they are kept bit for bit. Past that the picture is quantized with a
 *      variance-minimizing median cut over the exact colors; a frame of
 *      footage with too many colors to list falls back to 6-bit and then
 *      5-bit color cells, each weighted at the true mean of its pixels.
 *   3. HONEST TIMING. GIF delays are hundredths of a second, so most frame
 *      rates are not representable per frame. gifDelays rounds the running
 *      total (15 fps is 7, 6, 7, ... hundredths), which keeps the file exactly
 *      as long as the exported window. GIF_MAX_FPS is 50 because browsers
 *      replace a delay under 2 hundredths with 10, a 5x slowdown.
 *
 * Pure JS with no DOM, so the same file runs in the app and under vitest,
 * where the output is decoded by an independent decoder (sharp/libvips).
 *
 * Input frames are RGBA (getImageData layout). GIF has no partial alpha, so a
 * pixel that is not opaque is composited over black, the same picture the
 * MP4 export produces from a canvas with holes in it.
 */

/** Browsers slow any delay under 2 hundredths of a second down to 10. */
export const GIF_MAX_FPS = 50;

/**
 * Per-frame delays, in hundredths of a second, for `frameCount` frames at
 * `fps`. Each delay is the difference of the ROUNDED running total, so the
 * sum is round(frameCount * 100 / fps) and the file keeps the timeline's
 * length instead of drifting by up to half a hundredth per frame.
 */
export function gifDelays(frameCount, fps) {
  const f = Math.min(GIF_MAX_FPS, Math.max(1, Number(fps) || 1));
  const n = Math.max(0, Math.floor(frameCount));
  const out = new Array(n);
  let prev = 0;
  for (let i = 0; i < n; i++) {
    const next = Math.round(((i + 1) * 100) / f);
    out[i] = Math.max(2, next - prev);
    prev = next;
  }
  return out;
}

// Color distance weights (a cheap perceptual approximation: green matters
// most, then blue, then red at the dark end the house style lives in). Used
// both to choose the palette and to map pixels onto it, so the two agree.
const WR = 2, WG = 4, WB = 3;

// One frame's color list: open addressing, keys are packed 0xRRGGBB colors
// (masked to 6 or 5 bits per channel at the coarser levels).
const HSIZE = 1 << 16;
const HMASK = HSIZE - 1;
const MAX_ENTRIES = HSIZE >> 1; // keeps the load factor at or under 0.5
const MAX_SIDE = 65535;         // GIF dimensions are 16-bit

/** Growable byte buffer. */
function createWriter(cap) {
  let buf = new Uint8Array(cap);
  let n = 0;
  const ensure = (k) => {
    if (n + k <= buf.length) return;
    let size = buf.length * 2;
    while (size < n + k) size *= 2;
    const next = new Uint8Array(size);
    next.set(buf.subarray(0, n));
    buf = next;
  };
  return {
    byte(v) { ensure(1); buf[n++] = v; },
    u16(v) { ensure(2); buf[n++] = v & 255; buf[n++] = (v >>> 8) & 255; },
    bytes(a) { ensure(a.length); buf.set(a, n); n += a.length; },
    ascii(s) { ensure(s.length); for (let i = 0; i < s.length; i++) buf[n++] = s.charCodeAt(i); },
    /** A copy of what was written; the writer is empty afterwards. */
    take() { const out = buf.slice(0, n); n = 0; return out; },
  };
}

/**
 * Variable-width LZW as GIF specifies it, packed into 255-byte sub-blocks.
 * The string table is a trie in one typed array (4096 codes x 256 symbols,
 * 0 = no child); a reset zeroes only the slots that were used.
 */
function createLzw() {
  const table = new Int16Array(4096 << 8);
  const used = new Int32Array(4096);
  let nUsed = 0;
  const block = new Uint8Array(255);
  const clearTable = () => { for (let i = 0; i < nUsed; i++) table[used[i]] = 0; nUsed = 0; };

  return function encode(w, idx, len, minCodeSize) {
    w.byte(minCodeSize);
    const clear = 1 << minCodeSize;
    const eoi = clear + 1;
    let codeSize = minCodeSize + 1;
    let next = eoi + 1;
    let acc = 0, bits = 0, bn = 0;
    const emit = (code) => {
      acc |= code << bits;
      bits += codeSize;
      while (bits >= 8) {
        block[bn++] = acc & 255;
        acc >>>= 8;
        bits -= 8;
        if (bn === 255) { w.byte(255); w.bytes(block); bn = 0; }
      }
    };
    clearTable();
    emit(clear);
    let prefix = idx[0];
    for (let i = 1; i < len; i++) {
      const k = idx[i];
      const key = (prefix << 8) | k;
      const c = table[key];
      if (c !== 0) { prefix = c; continue; }
      emit(prefix);
      if (next === 4096) {
        // table full: restart it (the decoder stops adding at 4096 and
        // reads this clear at 12 bits, the width both sides are at)
        emit(clear);
        clearTable();
        codeSize = minCodeSize + 1;
        next = eoi + 1;
      } else {
        // widen BEFORE assigning the first code that needs the extra bit:
        // the decoder, one entry behind, widens right after it adds that
        // same entry, so both switch on the same code
        if (next >= 1 << codeSize) codeSize++;
        table[key] = next++;
        used[nUsed++] = key;
      }
      prefix = k;
    }
    emit(prefix);
    // Reading that last code, the decoder adds one more entry (unless the
    // code opened a fresh table, where `next` cannot reach the boundary)
    // and widens if it filled the width. EOI has to be written at the width
    // it will be read at, or a strict decoder reads garbage for it.
    if (next >= 1 << codeSize && codeSize < 12) codeSize++;
    emit(eoi);
    if (bits > 0) {
      block[bn++] = acc & 255;
      if (bn === 255) { w.byte(255); w.bytes(block); bn = 0; }
    }
    if (bn > 0) { w.byte(bn); w.bytes(block.subarray(0, bn)); }
    w.byte(0); // block terminator
    clearTable();
  };
}

/**
 * createGifEncoder({ width, height, loop = true, tolerance = 2 })
 *   addFrame(rgba, delayCs)  one RGBA frame (width*height*4 bytes) shown for
 *                            delayCs hundredths of a second
 *   finish() -> Uint8Array[] the file, in order (hand to `new Blob`)
 *   stats()  -> { inputFrames, frames, bytes }
 *
 * `loop: false` plays once (the NETSCAPE looping block is omitted: a loop
 * count of 1 plays TWICE in most browsers). `tolerance` is the largest
 * per-channel change (0..255) that still counts as "unchanged"; 0 makes the
 * differencing exact.
 */
export function createGifEncoder({ width, height, loop = true, tolerance = 2 } = {}) {
  const W = Math.floor(width), H = Math.floor(height);
  if (!(W >= 1 && W <= MAX_SIDE && H >= 1 && H <= MAX_SIDE)) {
    throw new Error('GIF size must be 1..' + MAX_SIDE + ' pixels a side, got ' + width + 'x' + height);
  }
  const tol = Math.max(0, Math.min(255, Math.floor(Number(tolerance) || 0)));
  const N = W * H;

  const cur = new Int32Array(N);      // this frame, packed 0xRRGGBB
  const shown = new Int32Array(N);    // source color of what is displayed
  const changed = new Uint8Array(N);
  const slotOf = new Int32Array(N);   // pixel -> color-list slot (this frame)
  const indices = new Uint8Array(N);

  // color list (one frame)
  const hKey = new Int32Array(HSIZE).fill(-1);
  const hCount = new Float64Array(HSIZE);
  const hR = new Float64Array(HSIZE), hG = new Float64Array(HSIZE), hB = new Float64Array(HSIZE);
  const hIndex = new Uint8Array(HSIZE);
  const slots = new Int32Array(MAX_ENTRIES);
  let nSlots = 0;

  // entries (distinct colors) and the median-cut boxes over them
  const eR = new Float64Array(MAX_ENTRIES), eG = new Float64Array(MAX_ENTRIES), eB = new Float64Array(MAX_ENTRIES);
  const eW = new Float64Array(MAX_ENTRIES);
  const order = new Int32Array(MAX_ENTRIES);
  const eBox = new Uint8Array(MAX_ENTRIES);
  const bStart = new Int32Array(256), bEnd = new Int32Array(256);
  const bErr = new Float64Array(256);
  const hW = new Float64Array(256), hSR = new Float64Array(256), hSG = new Float64Array(256), hSB = new Float64Array(256);
  const pal = new Float64Array(256 * 3);

  const lzw = createLzw();
  const frameW = createWriter(1 << 16);
  const chunks = [];
  let pending = null;       // the last frame's bytes: its delay is final only once the next frame is known
  let pendingDelay = 0;
  let inputFrames = 0, frames = 0, bytes = 0;
  let finished = false;

  // ---- header: GIF89a + logical screen (no global table; every frame
  // carries its own) + the looping block
  {
    const hw = createWriter(64);
    hw.ascii('GIF89a');
    hw.u16(W); hw.u16(H);
    hw.byte(0x70); // no global color table, 8-bit color resolution
    hw.byte(0);    // background index
    hw.byte(0);    // square pixels
    if (loop) {
      hw.byte(0x21); hw.byte(0xff); hw.byte(11); hw.ascii('NETSCAPE2.0');
      hw.byte(3); hw.byte(1); hw.u16(0); hw.byte(0); // loop count 0 = forever
    }
    const head = hw.take();
    chunks.push(head);
    bytes += head.length;
  }

  function resetList() {
    for (let i = 0; i < nSlots; i++) hKey[slots[i]] = -1;
    nSlots = 0;
  }

  /** List the distinct colors of the changed pixels in the rect at one
   *  precision (`drop` low bits per channel). false when they overflow. */
  function collect(x0, y0, x1, y1, drop) {
    resetList();
    const m = (0xff << drop) & 0xff;
    const mask = (m << 16) | (m << 8) | m;
    for (let y = y0; y <= y1; y++) {
      for (let p = y * W + x0, e = y * W + x1; p <= e; p++) {
        if (!changed[p]) continue;
        const c = cur[p];
        const key = c & mask;
        let h = Math.imul(key, 0x9e3779b1) >>> 16;
        while (hKey[h] !== -1 && hKey[h] !== key) h = (h + 1) & HMASK;
        if (hKey[h] === -1) {
          if (nSlots === MAX_ENTRIES) return false;
          hKey[h] = key;
          hCount[h] = 0; hR[h] = 0; hG[h] = 0; hB[h] = 0;
          slots[nSlots++] = h;
        }
        hCount[h] += 1;
        if (drop) { hR[h] += (c >>> 16) & 255; hG[h] += (c >>> 8) & 255; hB[h] += c & 255; }
        slotOf[p] = h;
      }
    }
    for (let i = 0; i < nSlots; i++) {
      const h = slots[i];
      const w = hCount[h];
      if (drop) { eR[i] = hR[h] / w; eG[i] = hG[h] / w; eB[i] = hB[h] / w; }
      else { const k = hKey[h]; eR[i] = (k >>> 16) & 255; eG[i] = (k >>> 8) & 255; eB[i] = k & 255; }
      eW[i] = w;
    }
    return true;
  }

  const boxError = (s, e) => {
    let w = 0, r = 0, g = 0, b = 0, rr = 0, gg = 0, bb = 0;
    for (let j = s; j < e; j++) {
      const i = order[j], wi = eW[i];
      const ri = eR[i], gi = eG[i], bi = eB[i];
      w += wi; r += wi * ri; g += wi * gi; b += wi * bi;
      rr += wi * ri * ri; gg += wi * gi * gi; bb += wi * bi * bi;
    }
    return WR * (rr - (r * r) / w) + WG * (gg - (g * g) / w) + WB * (bb - (b * b) / w);
  };

  /** Split box `b` into b (low side) and `nb` (high side) along whichever
   *  channel and cut removes the most squared error (Wu's criterion, on the
   *  exact entries rather than a coarse cube). */
  function splitBox(b, nb) {
    const s = bStart[b], e = bEnd[b];
    let bestGain = -Infinity, bestAxis = -1, bestCut = -1;
    for (let axis = 0; axis < 3; axis++) {
      const val = axis === 0 ? eR : axis === 1 ? eG : eB;
      hW.fill(0); hSR.fill(0); hSG.fill(0); hSB.fill(0);
      let lo = 255, hi = 0, tw = 0, tr = 0, tg = 0, tb = 0;
      for (let j = s; j < e; j++) {
        const i = order[j], v = val[i] | 0, wi = eW[i];
        hW[v] += wi; hSR[v] += wi * eR[i]; hSG[v] += wi * eG[i]; hSB[v] += wi * eB[i];
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }
      if (lo === hi) continue;
      for (let v = lo; v <= hi; v++) { tw += hW[v]; tr += hSR[v]; tg += hSG[v]; tb += hSB[v]; }
      let lw = 0, lr = 0, lg = 0, lb = 0;
      for (let v = lo; v < hi; v++) {
        lw += hW[v]; lr += hSR[v]; lg += hSG[v]; lb += hSB[v];
        if (lw === 0) continue;
        const rw = tw - lw;
        if (rw <= 0) break;
        const rr = tr - lr, rg = tg - lg, rb = tb - lb;
        const gain = (WR * lr * lr + WG * lg * lg + WB * lb * lb) / lw + (WR * rr * rr + WG * rg * rg + WB * rb * rb) / rw;
        if (gain > bestGain) { bestGain = gain; bestAxis = axis; bestCut = v; }
      }
    }
    if (bestAxis < 0) return false;
    const val = bestAxis === 0 ? eR : bestAxis === 1 ? eG : eB;
    let i = s, j = e - 1;
    while (i <= j) {
      if ((val[order[i]] | 0) <= bestCut) i++;
      else { const t = order[i]; order[i] = order[j]; order[j] = t; j--; }
    }
    bStart[nb] = i; bEnd[nb] = e; bEnd[b] = i;
    bErr[b] = boxError(s, i);
    bErr[nb] = boxError(i, e);
    return true;
  }

  /** Build the palette (into `pal`) for entries 0..n-1 and give every listed
   *  slot its palette index. Returns the palette size. */
  function buildPalette(n, maxColors) {
    if (n <= maxColors) {
      for (let i = 0; i < n; i++) {
        pal[i * 3] = Math.round(eR[i]); pal[i * 3 + 1] = Math.round(eG[i]); pal[i * 3 + 2] = Math.round(eB[i]);
        hIndex[slots[i]] = i;
      }
      return n;
    }
    for (let i = 0; i < n; i++) order[i] = i;
    bStart[0] = 0; bEnd[0] = n; bErr[0] = boxError(0, n);
    let nb = 1;
    while (nb < maxColors) {
      let b = -1, worst = 0;
      for (let k = 0; k < nb; k++) {
        if (bEnd[k] - bStart[k] > 1 && bErr[k] > worst) { worst = bErr[k]; b = k; }
      }
      if (b < 0 || !splitBox(b, nb)) break;
      nb++;
    }
    for (let k = 0; k < nb; k++) {
      let w = 0, r = 0, g = 0, bl = 0;
      for (let j = bStart[k]; j < bEnd[k]; j++) {
        const i = order[j], wi = eW[i];
        w += wi; r += wi * eR[i]; g += wi * eG[i]; bl += wi * eB[i];
        eBox[i] = k;
      }
      pal[k * 3] = Math.round(r / w); pal[k * 3 + 1] = Math.round(g / w); pal[k * 3 + 2] = Math.round(bl / w);
    }
    // nearest palette color per entry (a box's mean is not always the
    // nearest color for an entry near its edge); the entry's own box is the
    // starting bound, so most of the scan exits on the first channel
    for (let i = 0; i < n; i++) {
      const r = eR[i], g = eG[i], bl = eB[i];
      let best = eBox[i];
      let dr = r - pal[best * 3], dg = g - pal[best * 3 + 1], db = bl - pal[best * 3 + 2];
      let bestD = WR * dr * dr + WG * dg * dg + WB * db * db;
      for (let k = 0; k < nb && bestD > 0; k++) {
        dr = r - pal[k * 3];
        let d = WR * dr * dr;
        if (d >= bestD) continue;
        dg = g - pal[k * 3 + 1];
        d += WG * dg * dg;
        if (d >= bestD) continue;
        db = bl - pal[k * 3 + 2];
        d += WB * db * db;
        if (d < bestD) { bestD = d; best = k; }
      }
      hIndex[slots[i]] = best;
    }
    return nb;
  }

  function flushPending() {
    if (!pending) return;
    const d = Math.max(2, Math.min(65535, Math.round(pendingDelay)));
    pending[4] = d & 255; pending[5] = (d >>> 8) & 255; // GCE delay field
    chunks.push(pending);
    bytes += pending.length;
    frames += 1;
    pending = null;
  }

  function addFrame(rgba, delayCs) {
    if (finished) throw new Error('GIF already finished');
    if (!rgba || rgba.length !== N * 4) throw new Error('frame must be ' + W + 'x' + H + ' RGBA (' + (N * 4) + ' bytes)');
    const delay = Math.max(0, Number(delayCs) || 0);
    const first = inputFrames === 0;
    inputFrames += 1;

    for (let p = 0, i = 0; p < N; p++, i += 4) {
      let r = rgba[i], g = rgba[i + 1], b = rgba[i + 2];
      const a = rgba[i + 3];
      if (a !== 255) { r = ((r * a + 127) / 255) | 0; g = ((g * a + 127) / 255) | 0; b = ((b * a + 127) / 255) | 0; }
      cur[p] = (r << 16) | (g << 8) | b;
    }

    // ---- what changed, and its bounding rect
    let x0 = W, y0 = H, x1 = -1, y1 = -1;
    if (first) {
      changed.fill(1);
      x0 = 0; y0 = 0; x1 = W - 1; y1 = H - 1;
    } else {
      for (let y = 0, p = 0; y < H; y++) {
        for (let x = 0; x < W; x++, p++) {
          const a = cur[p], s = shown[p];
          let ch = 0;
          if (a !== s) {
            if (tol === 0) ch = 1;
            else {
              const dr = ((a >>> 16) & 255) - ((s >>> 16) & 255);
              const dg = ((a >>> 8) & 255) - ((s >>> 8) & 255);
              const db = (a & 255) - (s & 255);
              ch = (dr > tol || -dr > tol || dg > tol || -dg > tol || db > tol || -db > tol) ? 1 : 0;
            }
          }
          changed[p] = ch;
          if (ch) {
            if (x < x0) x0 = x;
            if (x > x1) x1 = x;
            if (y < y0) y0 = y;
            y1 = y;
          }
        }
      }
      if (x1 < 0) { pendingDelay += delay; return; } // nothing moved: hold the last frame longer
    }

    // ---- palette: the rect's changed pixels, one precision at a time
    const rw = x1 - x0 + 1, rh = y1 - y0 + 1;
    let keep = 0;
    if (!first) {
      for (let y = y0; y <= y1 && !keep; y++) {
        for (let p = y * W + x0, e = y * W + x1; p <= e; p++) { if (!changed[p]) { keep = 1; break; } }
      }
    }
    const maxColors = keep ? 255 : 256;
    let listed = collect(x0, y0, x1, y1, 0);
    if (!listed) listed = collect(x0, y0, x1, y1, 2);
    if (!listed) collect(x0, y0, x1, y1, 3); // 32768 cells at most: always fits
    const nColors = buildPalette(nSlots, maxColors);
    const trans = keep ? nColors : -1;
    const used = nColors + (keep ? 1 : 0);
    let tableBits = 1;
    while ((1 << tableBits) < used) tableBits++;
    const tableSize = 1 << tableBits;

    // ---- indices, row by row over the rect
    let k = 0;
    for (let y = y0; y <= y1; y++) {
      for (let p = y * W + x0, e = y * W + x1; p <= e; p++) {
        indices[k++] = changed[p] ? hIndex[slotOf[p]] : trans;
      }
    }

    // ---- this frame's bytes: GCE, image descriptor, local table, LZW data
    const w = frameW;
    w.byte(0x21); w.byte(0xf9); w.byte(4);
    w.byte((1 << 2) | (keep ? 1 : 0)); // disposal 1 (keep), transparency flag
    w.u16(0);                           // delay: patched once the next frame is known
    w.byte(keep ? trans : 0);
    w.byte(0);
    w.byte(0x2c);
    w.u16(x0); w.u16(y0); w.u16(rw); w.u16(rh);
    w.byte(0x80 | (tableBits - 1)); // local color table, not interlaced
    for (let i = 0; i < tableSize; i++) {
      if (i < nColors) { w.byte(pal[i * 3]); w.byte(pal[i * 3 + 1]); w.byte(pal[i * 3 + 2]); }
      else { w.byte(0); w.byte(0); w.byte(0); }
    }
    lzw(w, indices, k, Math.max(2, tableBits));

    flushPending();
    pending = w.take();
    pendingDelay = delay;

    for (let y = y0; y <= y1; y++) {
      for (let p = y * W + x0, e = y * W + x1; p <= e; p++) { if (changed[p]) shown[p] = cur[p]; }
    }
  }

  function finish() {
    if (finished) throw new Error('GIF already finished');
    if (!inputFrames) throw new Error('GIF has no frames');
    flushPending();
    chunks.push(Uint8Array.of(0x3b));
    bytes += 1;
    finished = true;
    return chunks;
  }

  return {
    addFrame,
    finish,
    stats: () => ({ inputFrames, frames: frames + (pending ? 1 : 0), bytes: bytes + (pending ? pending.length : 0) }),
  };
}
