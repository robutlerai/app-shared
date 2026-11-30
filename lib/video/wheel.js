/**
 * wheel.js — the ONE wheel convention for the video apps' canvas and
 * timeline. video-editor and video-3d import it from a single pin so the two
 * cannot drift the way their byte-copied handlers did (2026-09-03: the canvas
 * zoomed on a plain wheel, the timeline zoomed on a plain wheel, both read
 * only altKey and neither read deltaMode, so a Firefox notch felt dead).
 *
 *   wheel                scroll (a trackpad swipe carries both axes)
 *   shift + wheel        scroll sideways
 *   cmd / ctrl + wheel   zoom, anchored at the pointer
 *
 * A trackpad pinch reaches the page as a wheel with ctrlKey set (Chromium and
 * Firefox synthesise it that way), so pinch, cmd-wheel (macOS) and ctrl-wheel
 * (Windows, Linux) all land on the SAME branch with the same arithmetic.
 * There is deliberately no second zoom path for a "real" ctrl key: one test
 * asserts pinch and cmd-wheel produce the identical factor.
 *
 * Pure: no DOM, unit-tested under tests/unit (the video-editor wheel suite).
 * The path is not spelled out because the bundler reads any `/widgets/...`
 * string in a code file as an asset the closure must contain.
 */

/**
 * A wheel delta in CSS px. Firefox reports a mouse notch in LINES and a page
 * scroll in PAGES, so a raw delta is not comparable across browsers: a 3-line
 * notch fed to a px-tuned gain is a 3px nudge. 16px per line matches
 * vector-editor and stride; a page is the surface's own height.
 */
export function wheelPx(delta, deltaMode, pagePx = 600) {
  const d = +delta || 0;
  if (deltaMode === 1) return d * 16;                 // DOM_DELTA_LINE
  if (deltaMode === 2) return d * (+pagePx || 600);   // DOM_DELTA_PAGE
  return d;
}

/** exp(-px * gain): about ×0.95 per trackpad tick, the timeline's old feel. */
export const WHEEL_ZOOM_GAIN = 0.01;
/**
 * Per-event cap, applied in LOG space so it is exactly symmetric: a mouse
 * notch (100px on Windows) cannot jump the scale, a pinch stream stays
 * snappy, and in-then-out multiplies to 1 instead of creeping.
 */
export const WHEEL_STEP_MAX = Math.log(1.25);

/**
 * Read one wheel event into the convention: { kind, dx, dy, factor }.
 *   kind    'zoom' | 'scroll-h' | 'scroll-v'
 *   dx, dy  scroll deltas in px. Shift re-routes a vertical notch sideways
 *           when the browser has not already done so (Chrome and Safari
 *           deliver shift-wheel as deltaX; Firefox on Windows does not).
 *   factor  multiplicative zoom step, 1 unless zooming; wheel up (negative
 *           deltaY) zooms in.
 * `pagePx` is the surface height, used only for page-mode deltas.
 */
export function readWheel(e, pagePx) {
  const mode = e.deltaMode || 0;
  let dx = wheelPx(e.deltaX, mode, pagePx);
  let dy = wheelPx(e.deltaY, mode, pagePx);
  if (e.ctrlKey || e.metaKey) {
    const x = Math.max(-WHEEL_STEP_MAX, Math.min(WHEEL_STEP_MAX, -dy * WHEEL_ZOOM_GAIN));
    return { kind: 'zoom', dx: 0, dy: 0, factor: Math.exp(x) };
  }
  if (e.shiftKey) {
    if (dx === 0) { dx = dy; dy = 0; }
    return { kind: 'scroll-h', dx, dy, factor: 1 };
  }
  return { kind: Math.abs(dx) > Math.abs(dy) ? 'scroll-h' : 'scroll-v', dx, dy, factor: 1 };
}

/**
 * World-point-under-cursor zoom, PAN form (the canvas: screen = world·zoom +
 * pan). Keeps the world coordinate at screen offset `s` fixed while the scale
 * goes z → nz. This is the formula the canvas, vector-editor's stage and the
 * eda sheets already use (`s - wx·nz`); do not write another.
 */
export const zoomPan = (s, pan, z, nz) => s - ((s - pan) / z) * nz;

/**
 * The same lock in SCROLLER form (the timeline: screen = world·scale −
 * scroll). `s` is measured from the scrolled content's origin, i.e. the
 * track area's left edge (clientX − rect.left − HEADS_W).
 * Identity: zoomScroll(s, sl, z, nz) === −zoomPan(s, −sl, z, nz).
 */
export const zoomScroll = (s, scroll, z, nz) => ((s + scroll) / z) * nz - s;

/**
 * PAGE ZOOM GUARD + WEBKIT PINCH, installed once per app.
 *
 * Two jobs that have to live together because they are the same gesture seen
 * two ways. A trackpad pinch over a PANEL (not the canvas) reaches the page as
 * a ctrl-wheel that nothing consumes, so the browser zooms the whole editor
 * document and every pane jumps at once; video-editor had a guard for that,
 * video-3d had none, and promoting cmd-wheel to THE zoom gesture put that
 * divergence on the primary path (2026-09-03).
 *
 * The second job is WebKit. Chromium and Firefox synthesise a ctrl-wheel for a
 * pinch, which readWheel already turns into a zoom. Safari does not: it
 * dispatches gesturestart/gesturechange/gestureend. Swallowing those without
 * converting them left Safari with no pinch zoom while the cheatsheet promised
 * one, which reads as broken rather than absent.
 *
 * `el` is the viewport (multi-touch is swallowed there, not document-wide, so
 * ordinary page gestures outside the app still work). `onPinch(k, x, y)` gets
 * a multiplicative step and the pointer, matching zoomAt. Returns a teardown.
 */
export function installPageZoomGuard(el, onPinch) {
  if (!el) return () => {};
  const doc = el.ownerDocument || document;
  const tm = (ev) => { if (ev.touches && ev.touches.length > 1) ev.preventDefault(); };
  const wh = (ev) => { if (ev.ctrlKey || ev.metaKey) ev.preventDefault(); };
  let scale = 1;
  const gs = (ev) => { ev.preventDefault(); scale = ev.scale || 1; };
  const gc = (ev) => {
    ev.preventDefault();
    const s = ev.scale || 1;
    if (!scale) { scale = s; return; }
    const k = s / scale;
    scale = s;
    if (onPinch && isFinite(k) && k > 0 && k !== 1) onPinch(k, ev.clientX, ev.clientY);
  };
  const ge = (ev) => { ev.preventDefault(); scale = 1; };
  el.addEventListener('touchmove', tm, { passive: false });
  el.addEventListener('touchstart', tm, { passive: false });
  doc.addEventListener('wheel', wh, { passive: false });
  doc.addEventListener('gesturestart', gs, { passive: false });
  doc.addEventListener('gesturechange', gc, { passive: false });
  doc.addEventListener('gestureend', ge, { passive: false });
  return () => {
    try {
      el.removeEventListener('touchmove', tm); el.removeEventListener('touchstart', tm);
      doc.removeEventListener('wheel', wh);
      doc.removeEventListener('gesturestart', gs); doc.removeEventListener('gesturechange', gc); doc.removeEventListener('gestureend', ge);
    } catch (_) {}
  };
}
