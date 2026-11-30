/**
 * shared/video/clock.js — the Clock contract + the proxy-video clock.
 *
 * A Clock is what the review player renders against:
 *
 *   { timeMs():number, playing():boolean, rate():number,
 *     play(rate?), pause(), toggle(), seek(ms), setRate(r),
 *     stepFrame(dir), shuttle(dir), onTick(cb)→unsub, dispose() }
 *
 * TWO implementations, deliberately not one:
 *  - LIVE project playback → `createTransport` (shared/video/
 *    engine-transport.js) already satisfies this shape structurally. It MUST
 *    be the master there: audio mixes in its AudioContext, and the frame pool
 *    slaves every <video> to it with the drift policy.
 *  - PROXY playback (one MP4 review render) → `createElementClock(el)` below.
 *    A lone media element must be the MASTER, never a slave — slaving it to a
 *    free-running transport would reintroduce the ±2% playbackRate wobble and
 *    periodic hard reseeks the drift policy exists to hide, for zero benefit.
 *
 * The element clock reads `el.currentTime` on a rAF loop (plus a 300ms
 * interval so a backgrounded tab keeps ticking, mirroring the transport) and
 * forwards intents to the element. J/K/L shuttle: forward rates map onto
 * `playbackRate`; REVERSE shuttle is emulated by stepped seeks, media
 * elements cannot play backwards.
 */

/** Wrap one HTMLVideoElement as the master Clock for proxy playback. */
export function createElementClock(el, { getFps } = {}) {
  const fps = () => Math.max(1, (getFps && getFps()) || 30);
  const tickCbs = new Set();
  let raf = 0;
  let interval = 0;
  let shuttleRate = 1;   // signed J/K/L stack; negative = reverse (seek-emulated)
  let revTimer = 0;

  const timeMs = () => (el.currentTime || 0) * 1000;
  const playing = () => !!(el && !el.paused && !el.ended);

  const fire = () => { const t = timeMs(), p = playing(); tickCbs.forEach((cb) => { try { cb(t, p); } catch (_) {} }); };
  const loop = () => { fire(); raf = requestAnimationFrame(loop); };

  const stopReverse = () => { if (revTimer) { clearInterval(revTimer); revTimer = 0; } };

  const play = (rate) => {
    stopReverse();
    shuttleRate = rate !== undefined ? rate : 1;
    if (shuttleRate > 0) {
      // media elements clamp playbackRate; 16x is the practical ceiling
      try { el.playbackRate = Math.min(16, shuttleRate); } catch (_) {}
      el.play().catch(() => {});
    } else if (shuttleRate < 0) {
      // reverse: pause and walk currentTime backwards in frame-ish steps
      el.pause();
      const stepS = Math.abs(shuttleRate) / fps();
      revTimer = setInterval(() => {
        const nx = Math.max(0, el.currentTime - stepS * (fps() / 10));
        el.currentTime = nx;
        if (nx <= 0) pause();
      }, 100);
    }
  };
  const pause = () => { stopReverse(); shuttleRate = 1; try { el.playbackRate = 1; } catch (_) {} el.pause(); };
  const toggle = () => (playing() || revTimer ? pause() : play(1));
  const seek = (ms) => {
    const f = fps();
    const q = Math.round((Math.max(0, ms) / 1000) * f) / f; // frame-quantized
    el.currentTime = q;
    if (!playing()) fire(); // paused seek still refreshes the UI
  };
  const stepFrame = (dir) => { pause(); seek(timeMs() + (dir >= 0 ? 1 : -1) * (1000 / fps())); };
  const shuttle = (dir) => {
    // J/K/L stacking ±1/2/4/8, mirroring engine-transport
    const cur = revTimer ? shuttleRate : (playing() ? shuttleRate : 0);
    let next;
    if (dir > 0) next = cur <= 0 ? 1 : Math.min(8, cur * 2);
    else next = cur >= 0 ? -1 : Math.max(-8, cur * 2);
    play(next);
  };

  raf = requestAnimationFrame(loop);
  interval = setInterval(fire, 300); // backgrounded-tab heartbeat

  return {
    timeMs, playing,
    rate: () => (playing() || revTimer ? shuttleRate : 1),
    play, pause, toggle, seek, setRate: (r) => { if (playing()) play(r); else shuttleRate = r; },
    stepFrame, shuttle,
    onTick: (cb) => { tickCbs.add(cb); return () => tickCbs.delete(cb); },
    dispose: () => { cancelAnimationFrame(raf); clearInterval(interval); stopReverse(); tickCbs.clear(); },
  };
}

/**
 * Adapt a `createTransport` instance to the Clock read shape. The transport
 * exposes `timeMs`/`playing`/`rate` as VALUES refreshed per tick in some call
 * sites and as getters in others; normalize to callables so the player can
 * treat both clocks identically.
 */
export function transportClock(transport) {
  return {
    timeMs: () => transport.timeMs,
    playing: () => transport.playing,
    rate: () => transport.rate,
    play: (r) => transport.play(r),
    pause: () => transport.pause(),
    toggle: () => transport.toggle(),
    seek: (ms) => transport.seek(ms),
    setRate: (r) => transport.setRate(r),
    stepFrame: (d) => transport.stepFrame(d),
    shuttle: (d) => transport.shuttle(d),
    onTick: (cb) => transport.onTick(cb),
    dispose: () => { try { transport.dispose(); } catch (_) {} },
  };
}
