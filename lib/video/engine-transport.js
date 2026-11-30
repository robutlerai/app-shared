/**
 * shared/video/engine-transport.js — the master clock for the video apps.
 *
 * ONE file for every host (video-editor, video-3d, the review player) — was
 * two byte-identical app-local copies. Per the shared-module rule it has zero
 * app-relative dependencies; every importer must pin the SAME `?v`.
 *
 * `AudioContext.currentTime` is authoritative while playing (audio is mixed
 * in the same context, so it is sample-locked by construction; video elements
 * are slaved to this clock by engine-frame-sources with the proven drift
 * policy). Falls back to performance.now() when audio is unavailable.
 *
 * Supports J/K/L shuttle (rate stacking ±1/2/4/8 — negative rates scrub),
 * frame stepping, a loop region, and wrap-at-end. One rAF loop fires every
 * onTick subscriber with the current time; UI playhead/compositor hang off it.
 *
 * This module also defines the app-wide `Clock` contract (see shared/video/
 * clock.js): `{ timeMs, playing, rate, play, pause, seek, onTick }` — the
 * structural subset of a transport that the review player renders against.
 * The transport is the LIVE clock (it must be, WebAudio is the arbiter); a
 * proxy `<video>` is wrapped by `createElementClock` instead, because a lone
 * media element should be the master, never a slave.
 */

export function createTransport({ getDurationMs, getFps }) {
  let actx = null;
  let playing = false;
  let baseMs = 0;     // timeline ms at the last play()/seek()
  let epoch = 0;      // clock seconds at the last play()/seek()
  let rate = 1;
  let loop = { inMs: null, outMs: null };
  const tickCbs = new Set();
  let raf = 0;

  const clockSec = () => (actx ? actx.currentTime : performance.now() / 1000);

  const ensureCtx = () => {
    if (actx) return actx;
    try {
      actx = new (window.AudioContext || window.webkitAudioContext)();
    } catch (_) { /* perf clock fallback */ }
    return actx;
  };

  const now = () => {
    if (!playing) return baseMs;
    return baseMs + (clockSec() - epoch) * 1000 * rate;
  };

  const frameMs = () => 1000 / (getFps() || 30);

  function fire() {
    const t = current();
    for (const cb of tickCbs) { try { cb(t, playing); } catch (_) {} }
  }

  /** Current time with loop/wrap applied (and state rebased when it wraps). */
  function current() {
    let t = now();
    const dur = Math.max(1, getDurationMs() || 1);
    const { inMs, outMs } = loop;
    if (playing) {
      if (inMs != null && outMs != null && outMs > inMs) {
        if (rate > 0 && t >= outMs) { baseMs = inMs; epoch = clockSec(); t = inMs; }
        if (rate < 0 && t <= inMs) { baseMs = outMs; epoch = clockSec(); t = outMs; }
      } else if (rate > 0 && t >= dur) {
        baseMs = 0; epoch = clockSec(); t = 0; // wrap and keep rolling
      } else if (rate < 0 && t <= 0) {
        baseMs = 0; epoch = clockSec(); t = 0; rate = 1; playing = false;
      }
    }
    return Math.max(0, Math.min(dur, t));
  }

  let bgTimer = 0;
  function startLoop() {
    if (raf) return;
    const step = () => { raf = requestAnimationFrame(step); fire(); };
    raf = requestAnimationFrame(step);
    // hidden pages suspend rAF entirely — a coarse interval keeps seeks,
    // presence and the audio clock honest while backgrounded
    if (!bgTimer) bgTimer = setInterval(() => { if (typeof document !== 'undefined' && document.hidden) fire(); }, 300);
  }
  function stopLoop() {
    if (raf) { cancelAnimationFrame(raf); raf = 0; }
    if (bgTimer) { clearInterval(bgTimer); bgTimer = 0; }
  }

  function play(r = 1) {
    ensureCtx();
    if (actx && actx.state === 'suspended') actx.resume().catch(() => {});
    baseMs = current();
    epoch = clockSec();
    rate = r || 1;
    playing = true;
    fire();
  }

  function pause() {
    baseMs = current();
    playing = false;
    rate = 1;
    fire();
  }

  const toggle = () => (playing ? pause() : play(1));

  function seek(ms) {
    const dur = Math.max(1, getDurationMs() || 1);
    // the time cursor always lands on a frame boundary (1-frame min step)
    const q = frameMs();
    baseMs = Math.max(0, Math.min(dur, Math.round(ms / q) * q));
    epoch = clockSec();
    fire();
  }

  /** Change the playback rate WITHOUT a time jump (rebase). Follow-mode nudges
   *  the clock into sync with this instead of hard-seeking — a small rate
   *  delta is smooth (no audio/video re-seek glitch). No ctx churn vs play(). */
  function setRate(r) {
    baseMs = current();
    epoch = clockSec();
    rate = r || 1;
    fire();
  }

  function stepFrame(dir) {
    if (playing) pause();
    const q = frameMs();
    seek(Math.round((baseMs + dir * q) / q) * q);
  }

  /** J/L shuttle press: stack 1→2→4→8 in `dir`; opposite direction resets to ±1. */
  function shuttle(dir) {
    const want = dir > 0 ? 1 : -1;
    let r;
    if (!playing || Math.sign(rate) !== want) r = want;
    else r = Math.abs(rate) >= 8 ? want * 8 : rate * 2;
    play(r);
  }

  return {
    get timeMs() { return current(); },
    get playing() { return playing; },
    get rate() { return rate; },
    get audioContext() { return ensureCtx(); },
    play, pause, toggle, seek, setRate, stepFrame, shuttle,
    setLoop(inMs, outMs) { loop = { inMs, outMs }; fire(); },
    getLoop: () => ({ ...loop }),
    /** True while playing within `aheadMs` (wall-clock) of the wrap point
     *  (loop out or composition end) — the audio graph pre-fades on this
     *  so the rewind jump never cuts mid-waveform. */
    nearWrap(aheadMs = 45) {
      if (!playing) return false;
      const dur = Math.max(1, getDurationMs() || 1);
      const { inMs, outMs } = loop;
      const looping = inMs != null && outMs != null && outMs > inMs;
      const t = now(); // raw clock time — pre-wrap
      if (rate > 0) {
        const boundary = looping ? outMs : dur;
        return boundary - t < aheadMs * Math.max(1, rate);
      }
      if (rate < 0 && looping) return t - inMs < aheadMs * Math.max(1, -rate);
      return false;
    },
    // The rAF loop runs CONTINUOUSLY while anyone listens (the preview must
    // repaint when paused too — sources finish loading async); `playing`
    // only gates time progression.
    onTick(cb) { tickCbs.add(cb); startLoop(); return () => { tickCbs.delete(cb); if (!tickCbs.size) stopLoop(); }; },
    /** Resume audio on a user gesture (autoplay policy). */
    unlock() { if (ensureCtx() && actx.state === 'suspended') actx.resume().catch(() => {}); },
    dispose() { stopLoop(); tickCbs.clear(); if (actx) actx.close().catch(() => {}); actx = null; },
  };
}
