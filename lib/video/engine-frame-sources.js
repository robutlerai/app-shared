/**
 * shared/video/engine-frame-sources.js — the preview frame pool.
 *
 * ONE file for every host (video-editor, video-3d, the review player) — was
 * two byte-identical app-local copies. Zero app-relative dependencies; every
 * importer must pin the SAME `?v`.
 *
 * One hidden <video> per ACTIVE video clip (two clips on the same asset get
 * two elements — both sides of a transition are visible at once), drawn to
 * the compositor canvas each tick. Elements are slaved to the transport
 * clock with the proven drift policy (media-sync.js heritage):
 *   > 80ms  → hard reseek      20–80ms → playbackRate nudge ±2%      else 1×
 * Scrubbing/shuttle uses seek-chaining (never issue a new currentTime until
 * `seeked` fires; coalesce to the latest target). Pool is LRU-capped.
 */

const MAX_ELEMENTS = 8;

export function createFrameSources({ resolveUrl, onAudioElement }) {
  // clipId → { el, assetId, url, pendingSeek, wantSec, lastUsed }
  const pool = new Map();

  function ensure(clipId, assetId) {
    let s = pool.get(clipId);
    if (s && s.assetId === assetId) return s;
    if (s) drop(clipId);
    const el = document.createElement('video');
    el.crossOrigin = 'anonymous';
    el.playsInline = true;
    el.preload = 'auto';
    el.muted = true; // unmuted by the audio graph once routed
    s = { el, assetId, url: null, pendingSeek: false, wantSec: null, lastUsed: performance.now() };
    el.addEventListener('seeked', () => {
      s.pendingSeek = false;
      if (s.wantSec != null && Math.abs(el.currentTime - s.wantSec) > 0.02) {
        const w = s.wantSec; s.wantSec = null; seekTo(s, w);
      } else s.wantSec = null;
    });
    pool.set(clipId, s);
    const url = resolveUrl(assetId);
    if (url && typeof url.then === 'function') url.then((u) => { if (pool.get(clipId) === s && u) { s.url = u; el.src = u; } }).catch(() => {});
    else if (url) { s.url = url; el.src = url; }
    evict();
    if (onAudioElement) onAudioElement(el, clipId);
    return s;
  }

  function seekTo(s, sec) {
    if (s.pendingSeek) { s.wantSec = sec; return; }
    s.pendingSeek = true;
    try { s.el.currentTime = sec; } catch (_) { s.pendingSeek = false; }
  }

  function evict() {
    if (pool.size <= MAX_ELEMENTS) return;
    const rows = [...pool.entries()].sort((a, b) => a[1].lastUsed - b[1].lastUsed);
    while (rows.length > MAX_ELEMENTS) {
      const [cid] = rows.shift();
      drop(cid);
    }
  }

  function drop(clipId) {
    const s = pool.get(clipId);
    if (!s) return;
    try { s.el.pause(); s.el.removeAttribute('src'); s.el.load(); } catch (_) {}
    pool.delete(clipId);
  }

  /**
   * One sync tick. items: [{ clipId, assetId, mediaTimeMs, rate }] for every
   * video op in this frame's plan (rate = clip.speed × transport rate when
   * playing forward at element-playable speeds, else 0 → scrub mode).
   */
  function sync(items, { playing }) {
    const live = new Set(items.map((i) => i.clipId));
    for (const [cid, s] of pool) {
      if (!live.has(cid) && !s.el.paused) s.el.pause();
    }
    for (const it of items) {
      const s = ensure(it.clipId, it.assetId);
      s.lastUsed = performance.now();
      const el = s.el;
      if (!el.src) continue;
      const expected = it.mediaTimeMs / 1000;
      const playable = playing && it.rate > 0.0625 && it.rate <= 16;
      if (playable) {
        const drift = el.currentTime - expected;
        if (Math.abs(drift) > 0.08) {
          seekTo(s, expected);
          el.playbackRate = clampRate(it.rate);
        } else if (Math.abs(drift) > 0.02) {
          el.playbackRate = clampRate(it.rate * (drift > 0 ? 0.98 : 1.02));
        } else {
          el.playbackRate = clampRate(it.rate);
        }
        if (el.paused) { const p = el.play(); if (p && p.catch) p.catch(() => {}); }
      } else {
        if (!el.paused) el.pause();
        if (Math.abs(el.currentTime - expected) > 0.02) seekTo(s, expected);
      }
    }
  }

  /** Warm elements for clips that start within the lookahead. */
  function prewarm(list) {
    for (const it of list) {
      const s = ensure(it.clipId, it.assetId);
      s.lastUsed = performance.now();
      if (s.el.src && Math.abs(s.el.currentTime - it.mediaTimeMs / 1000) > 0.05 && !s.pendingSeek) {
        seekTo(s, it.mediaTimeMs / 1000);
      }
    }
  }

  /** FrameSourceMap for the compositor: a drawable source or null. */
  function get(clipId) {
    const s = pool.get(clipId);
    if (!s || !s.el.src || s.el.readyState < 2) return null;
    return s.el;
  }

  const elements = () => [...pool.values()].map((s) => s.el);

  function dispose() { for (const cid of [...pool.keys()]) drop(cid); }

  return { sync, prewarm, get, drop, elements, dispose, _pool: pool };
}

const clampRate = (r) => Math.max(0.0625, Math.min(16, r));
