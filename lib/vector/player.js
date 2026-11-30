/**
 * Motion player — WAAPI playback of the interaction model (motion.js) over the
 * rendered SVG.
 *
 * TRANSFORM COMPOSITION (the one rule everything here obeys): per SVG2, a CSS
 * `transform` OVERRIDES the element's `transform` ATTRIBUTE, so a keyframe
 * that only writes the delta would teleport the node to its parent's origin.
 * Parsing the attribute string back is fragile (`translate(a b)` / `rotate(r
 * cx cy)` grammar), so every keyframe instead composes the BASE read from
 * `getComputedStyle(el).transform` — computed style resolves the attribute to
 * a `matrix(...)` (or 'none') when no CSS transform is set. CSS transform
 * lists apply left-to-right, so:
 *   - enter/slide deltas go FIRST: `translate(...) <baseMatrix>` — the delta
 *     acts in the PARENT coordinate space (what a "slides in from below"
 *     effect wants);
 *   - scale-about-center effects go LAST: `<baseMatrix> scale(...)` — the
 *     delta acts in LOCAL space, with `transform-box: fill-box` +
 *     `transform-origin: center` set on the element for the duration (and
 *     restored after).
 *
 * Every interaction compiles (motion.js compileInteraction) to a merged delta
 * keyframe pair + timing + response actions; the player composes the pair and
 * fires the actions. Animations NEVER write the Yjs doc: WAAPI with
 * `fill: 'both'` during playback, then cancel() on finish/interruption so
 * computed style returns to doc truth. prefers-reduced-motion collapses
 * everything to instant and skips hover/draw-on entirely.
 */

import { easingCss, buildEnterPlan, matchSmart, frameRelBox, compileInteraction, interactionsFor } from './motion.js';

const MAX_ANIMATED = 40; // beyond this, enter effects snap (perf floor on huge frames)

export function createPlayer({ doc }) {
  const live = new Set(); // { anim, cleanup } — everything cancellable at any moment
  const hovers = new Map(); // element -> { rec, prevCursor }

  const win = () => doc.defaultView || (typeof window !== 'undefined' ? window : null);

  /** Fresh each call: the user can toggle the OS setting mid-presentation. */
  const reduced = () => {
    const w = win();
    return !!(w && w.matchMedia && w.matchMedia('(prefers-reduced-motion: reduce)').matches);
  };

  const esc = (id) => (win() || {}).CSS ? win().CSS.escape(id) : String(id).replace(/"/g, '\\"');
  const nodeEl = (id) => { try { return doc.querySelector(`[data-id="${esc(id)}"]`); } catch (_) { return null; } };

  // '' when the attribute yields no transform; otherwise the resolved matrix.
  const baseCssOf = (el) => {
    const w = win();
    const t = w ? w.getComputedStyle(el).transform : 'none';
    if (t && t !== 'none') return t;
    // WebKit does NOT reflect the SVG `transform` ATTRIBUTE into computed
    // style (Blink does). Nodes are positioned by that attribute, and a WAAPI
    // CSS transform OVERRIDES it — so without this fallback every effect in
    // Safari composed against an empty base and played about the frame
    // origin: all animated elements piled at the top-left for the duration
    // (and held there once primeEnter pinned the start state). Read the
    // attribute matrix from the SVG DOM instead.
    try {
      if (el.transform && el.transform.baseVal && el.transform.baseVal.numberOfItems) {
        const c = el.transform.baseVal.consolidate();
        if (c) { const m = c.matrix; return `matrix(${m.a}, ${m.b}, ${m.c}, ${m.d}, ${m.e}, ${m.f})`; }
      }
    } catch (_) {}
    return '';
  };

  const deltaCss = (f) => {
    const parts = [];
    if (f.dx || f.dy) parts.push(`translate(${f.dx || 0}px, ${f.dy || 0}px)`);
    if (f.rot != null) parts.push(`rotate(${f.rot}deg)`);
    if (f.sx != null || f.sy != null) parts.push(`scale(${f.sx != null ? f.sx : 1}, ${f.sy != null ? f.sy : 1})`);
    else if (f.scale != null) parts.push(`scale(${f.scale})`);
    return parts.join(' ');
  };

  // Combined filter for the blur/brightness/shadow channels of a delta frame.
  const filterStr = (f) => {
    const parts = [];
    if (f.blur) parts.push(`blur(${f.blur}px)`);
    if (f.brightness != null && f.brightness !== 1) parts.push(`brightness(${f.brightness})`);
    if (f.shadow) parts.push(f.shadow >= 2 ? 'drop-shadow(0 0 9px rgba(139,92,246,.9))' : 'drop-shadow(0 6px 12px rgba(20,23,38,.28))');
    return parts.length ? parts.join(' ') : 'none';
  };

  // Delta descriptors (compiled interaction frames) -> WAAPI keyframes composed
  // with the element's base transform. Only channels any frame mentions are
  // emitted so unrelated computed values stay untouched.
  const composeKeyframes = (el, frames, originCenter) => {
    const base = baseCssOf(el);
    const anyT = frames.some((f) => f.dx || f.dy || f.scale != null || f.rot != null || f.sx != null || f.sy != null);
    const anyO = frames.some((f) => f.opacity != null);
    const anyF = frames.some((f) => f.blur != null || f.brightness != null || f.shadow != null);
    const anyC = frames.some((f) => f.clip != null);
    return frames.map((f) => {
      const kf = {};
      if (anyT) {
        const dlt = deltaCss(f);
        kf.transform = (originCenter ? `${base} ${dlt}` : `${dlt} ${base}`).trim() || 'none';
      }
      if (anyO) kf.opacity = f.opacity != null ? f.opacity : 1;
      if (anyF) kf.filter = filterStr(f);
      if (anyC) kf.clipPath = f.clip || 'inset(0 0 0 0)';
      return kf;
    });
  };

  // Scale-about-center needs fill-box/center for the duration; remember the
  // element's own inline values so unbinding restores author styling.
  const originCleanup = (el) => {
    const prevBox = el.style.transformBox, prevOrigin = el.style.transformOrigin;
    el.style.transformBox = 'fill-box';
    el.style.transformOrigin = 'center';
    return () => { el.style.transformBox = prevBox; el.style.transformOrigin = prevOrigin; };
  };

  const finishRec = (rec) => {
    if (!rec || !live.has(rec)) return;
    live.delete(rec);
    try { rec.anim.cancel(); } catch (_) { /* already gone */ }
    if (rec.cleanup) { try { rec.cleanup(); } catch (_) {} rec.cleanup = null; }
  };

  // Every animation flows through here so cancelAll()/interruption always
  // restores doc truth. Resolves on finish OR cancel. `persist` keeps the
  // finished animation applied (hover holds its state until pointerout).
  const run = (el, keyframes, timing, cleanup, persist) => {
    let anim;
    try { anim = el.animate(keyframes, { fill: 'both', ...timing }); }
    catch (_) { if (cleanup) cleanup(); return { done: Promise.resolve(), rec: null }; }
    const rec = { anim, cleanup: cleanup || null, el };
    live.add(rec);
    const done = anim.finished.catch(() => {}).then(() => { if (!persist) finishRec(rec); });
    return { done, rec };
  };

  const cancelAll = () => { for (const rec of [...live]) finishRec(rec); };

  // Cancel any live player animation on THIS element. Must run BEFORE
  // composeKeyframes reads the base transform (getComputedStyle) — a still-live
  // animation holds a mid-flight transform via fill:both, which would be
  // captured as the "base" and settle the new animation to the wrong place
  // (overlapping enters/hover, rapid re-navigation, re-render churn). Cancelling
  // first makes computed style report doc truth again.
  const clearEl = (el) => { for (const rec of [...live]) if (rec.el === el) finishRec(rec); };

  // ---- the core: play one COMPILED interaction on an element.
  const playCompiled = (el, compiled, opts = {}) => {
    if (!el || !compiled) return { done: Promise.resolve(), rec: null };
    clearEl(el); // drop any prior animation on el so the base reads doc-truth
    const timing = { duration: compiled.durMs, delay: opts.noDelay ? 0 : (compiled.delayMs || 0), easing: easingCss(compiled.easing) };
    if (compiled.drawOn) {
      // draw-on: dash each path stroke to full length and reel it in. Only path
      // leaves qualify (getTotalLength); a shapeless node falls back to fade.
      let started = 0; const waits = [];
      for (const p of el.querySelectorAll('path')) {
        let len = 0; try { len = p.getTotalLength(); } catch (_) { continue; }
        if (!len) continue;
        waits.push(run(p, [{ strokeDasharray: `${len}`, strokeDashoffset: len }, { strokeDasharray: `${len}`, strokeDashoffset: 0 }], timing).done);
        started++;
      }
      if (!started) waits.push(run(el, composeKeyframes(el, [{ opacity: 0 }, { opacity: 1 }], false), timing).done);
      return { done: Promise.all(waits).then(() => {}), rec: null };
    }
    let frames = compiled.frames;
    if (!frames) return { done: Promise.resolve(), rec: null };
    if (opts.reverse) frames = [frames[1], frames[0]];
    const cleanup = compiled.center ? originCleanup(el) : null;
    return run(el, composeKeyframes(el, frames, compiled.center), timing, cleanup, opts.persist);
  };

  /**
   * Play a frame's enter plan. Elements beyond MAX_ANIMATED (plan is sorted by
   * delay) snap instantly. Resolves when every started animation finished (or
   * was cancelled).
   */
  const playEnter = (frameId, nodes, docDefaults) => {
    if (reduced()) return Promise.resolve();
    const plan = buildEnterPlan(frameId, nodes, docDefaults);
    const waits = [];
    for (const { nodeId, compiled } of plan.slice(0, MAX_ANIMATED)) {
      const el = nodeEl(nodeId);
      if (el) waits.push(playCompiled(el, compiled).done);
    }
    return Promise.all(waits).then(() => {});
  };

  /**
   * Snap a frame's enter-animated elements to their FIRST keyframe and HOLD
   * (a persisted zero-length animation per element) without playing. Call at
   * the moment a slide SWAP begins: the enter itself is deferred until the
   * camera settles, and without the hold the slide paints fully static, the
   * effects then snap everything to its start state (visible vanish) and
   * animate in — the flicker. playEnter → playCompiled → clearEl cancels
   * each hold as it starts the real animation, and cancelAll (mode exit /
   * interruption) restores doc truth, so an abandoned hold never leaks past
   * the player. Same plan + cap as playEnter so the two stay in lockstep.
   */
  const primeEnter = (frameId, nodes, docDefaults) => {
    if (reduced()) return;
    const plan = buildEnterPlan(frameId, nodes, docDefaults);
    for (const { nodeId, compiled } of plan.slice(0, MAX_ANIMATED)) {
      const el = nodeEl(nodeId);
      if (!el || !compiled) continue;
      clearEl(el); // never stack holds; base must read doc truth
      if (compiled.drawOn) {
        // draw-on reveals stroke-by-stroke; hold the whole element hidden —
        // playCompiled's drawOn branch clearEl()s this hold before dashing.
        run(el, composeKeyframes(el, [{ opacity: 0 }, { opacity: 0 }], false), { duration: 0 }, null, true);
        continue;
      }
      const frames = compiled.frames;
      if (!frames) continue;
      const cleanup = compiled.center ? originCleanup(el) : null;
      run(el, composeKeyframes(el, [frames[0], frames[0]], compiled.center), { duration: 0 }, cleanup, true);
    }
  };

  // Play the EXIT interactions of a set of nodes (a slide leaving).
  const playExit = (nodeIds, nodes) => {
    if (reduced()) return Promise.resolve();
    const waits = [];
    for (const id of nodeIds.slice(0, MAX_ANIMATED)) {
      const n = nodes[id]; if (!n) continue;
      const list = interactionsFor(n, 'exit'); if (!list.length) continue;
      const el = nodeEl(id); if (!el) continue;
      waits.push(playCompiled(el, compileInteraction(list[0])).done);
    }
    return Promise.all(waits).then(() => {});
  };

  // Clone of the outgoing frame's rendered subtree (see transitionTo).
  const makeClone = (fromEl, toEl) => {
    const clone = fromEl.cloneNode(true);
    clone.removeAttribute('data-id');
    for (const c of clone.querySelectorAll('[data-id]')) c.removeAttribute('data-id');
    clone.setAttribute('data-motion-clone', '');
    clone.style.pointerEvents = 'none';
    clone.style.display = ''; clone.style.visibility = ''; clone.style.opacity = '';
    if (toEl && toEl.parentNode === fromEl.parentNode) fromEl.parentNode.insertBefore(clone, toEl);
    else fromEl.parentNode.appendChild(clone);
    return clone;
  };

  /**
   * Container-level transition between two top-level frame `<g data-id>` roots.
   * The outgoing frame is CLONED once into the same parent; the clone is
   * removed and every animation cancelled on completion. Missing elements
   * degrade to an instant swap.
   */
  const transitionTo = (fromFrameId, toFrameId, nodes, spec, opts) => {
    const t = spec || {};
    const fromEl = nodeEl(fromFrameId), toEl = nodeEl(toFrameId);
    if (!fromEl || !toEl || reduced() || t.type === 'none' || !(t.durMs > 0)) return Promise.resolve();

    const timing = { duration: t.durMs, easing: easingCss(t.easing) };
    const W = (nodes[toFrameId] && nodes[toFrameId].w) || 0;
    const H = (nodes[toFrameId] && nodes[toFrameId].h) || 0;
    const clone = makeClone(fromEl, toEl);
    const waits = [];
    const fadeIn = (el) => waits.push(run(el, composeKeyframes(el, [{ opacity: 0 }, { opacity: 1 }], false), timing).done);
    const cloneOut = (frames) => waits.push(run(clone, composeKeyframes(clone, frames, false), timing).done);
    const slideIn = (dx, dy) => waits.push(run(toEl, composeKeyframes(toEl, [{ dx, dy }, { dx: 0, dy: 0 }], false), timing).done);

    const FROM = { 'slide-l': [W, 0], 'slide-r': [-W, 0], 'slide-u': [0, H], 'slide-d': [0, -H], 'push-l': [W, 0], 'push-r': [-W, 0], 'push-u': [0, H], 'push-d': [0, -H] };

    if (t.type === 'fade') { cloneOut([{ opacity: 1 }, { opacity: 0 }]); fadeIn(toEl); }
    else if (FROM[t.type]) {
      const [dx, dy] = FROM[t.type];
      slideIn(dx, dy);
      if (t.type.indexOf('push-') === 0) cloneOut([{ dx: 0, dy: 0 }, { dx: -dx, dy: -dy }]);
    } else if (t.type === 'zoom') {
      const s = t.backwards ? 1.08 : 0.92;
      const cleanup = originCleanup(toEl);
      waits.push(run(toEl, composeKeyframes(toEl, [{ opacity: 0, scale: s }, { opacity: 1, scale: 1 }], true), timing, cleanup).done);
      cloneOut([{ opacity: 1 }, { opacity: 0 }]);
    } else if (t.type === 'smart') {
      const m = matchSmart(fromFrameId, toFrameId, nodes);
      for (const pair of m.pairs) {
        const el = nodeEl(pair.toId);
        if (!el) continue;
        const a = frameRelBox(pair.fromId, fromFrameId, nodes);
        const b = frameRelBox(pair.toId, toFrameId, nodes);
        const sx = b.w ? a.w / b.w : 1, sy = b.h ? a.h / b.h : 1;
        const dx = a.x - b.x, dy = a.y - b.y;
        if (!dx && !dy && sx === 1 && sy === 1) continue;
        const n = nodes[pair.toId] || {};
        const lx = n.x || 0, ly = n.y || 0;
        const base = baseCssOf(el);
        const start = (sx !== 1 || sy !== 1)
          ? `translate(${dx + lx}px, ${dy + ly}px) scale(${sx}, ${sy}) translate(${-lx}px, ${-ly}px) ${base}`
          : `translate(${dx}px, ${dy}px) ${base}`;
        waits.push(run(el, [{ transform: start.trim() }, { transform: base || 'none' }], timing).done);
      }
      for (const id of m.enterOnly) { const el = nodeEl(id); if (el) fadeIn(el); }
      cloneOut([{ opacity: 1 }, { opacity: 0 }]);
      fadeIn(toEl);
    } else {
      cloneOut([{ opacity: 1 }, { opacity: 0 }]); fadeIn(toEl);
    }

    return Promise.all(waits).then(() => { if (clone.parentNode) clone.parentNode.removeChild(clone); });
  };

  const stopHover = (el) => {
    const h = hovers.get(el);
    if (!h) return;
    hovers.delete(el);
    if (h.prevCursor != null) el.style.cursor = h.prevCursor;
    if (!h.rec || !live.has(h.rec)) return;
    // Reverse from wherever the forward play got to, then cancel to doc truth.
    try { h.rec.anim.reverse(); h.rec.anim.finished.catch(() => {}).then(() => finishRec(h.rec)); }
    catch (_) { finishRec(h.rec); }
  };

  // ---- PRESS: play the press interaction while the pointer is DOWN on the
  // node, reverse on release - the hover pattern with its own registry so a
  // node can carry both without the two fighting over one map entry.
  const presses = new Map();
  const pressTo = (el, node) => {
    if (!el || reduced() || presses.has(el)) return;
    const list = interactionsFor(node, 'press'); if (!list.length) return;
    const c = compileInteraction(list[0]);
    if (!c.frames) return;
    const r = playCompiled(el, c, { persist: true, noDelay: true });
    presses.set(el, { rec: r.rec });
  };
  const pressEnd = (el) => {
    const h = presses.get(el);
    if (!h) return;
    presses.delete(el);
    if (!h.rec || !live.has(h.rec)) return;
    try { h.rec.anim.reverse(); h.rec.anim.finished.catch(() => {}).then(() => finishRec(h.rec)); }
    catch (_) { finishRec(h.rec); }
  };

  // ---- click ACTIONS: dispatch a compiled interaction's response actions. The
  // player owns media/emit (DOM/signal side effects); navigation stays in the
  // app via handlers.onNav so doc/history semantics live there.
  const dispatchActions = (nodeId, actions, nodes, handlers) => {
    for (const a of actions || []) {
      if (a.do === 'media') mediaControl(a.target || nodeId, a.action);
      else if (a.do === 'emit') emitEvent(a.event, nodes, 0);
      else if (handlers && handlers.onNav) handlers.onNav(nodeId, a); // nav | url | toggle | replay
    }
  };

  /**
   * Delegated hover/press/click interactions on rootEl. Each event walks
   * `closest('[data-id]')` up to the nearest node with a hover/press/click
   * interaction (LIVE data via getNodes()). Returns unbind(). handlers.onNav
   * receives (nodeId, action) for nav-class actions; handlers.onTrack logs.
   */
  const bindInteractions = (rootEl, getNodes, handlers) => {
    const findMotionEl = (target) => {
      let el = target && target.closest ? target.closest('[data-id]') : null;
      const nodes = getNodes() || {};
      while (el) {
        const n = nodes[el.getAttribute('data-id')];
        if (n && (interactionsFor(n, 'hover').length || interactionsFor(n, 'press').length || interactionsFor(n, 'click').length)) return { el, n, nodes };
        el = el.parentElement ? el.parentElement.closest('[data-id]') : null;
      }
      return null;
    };
    const variantActs = (list) => { const out = []; for (const ix of list) for (const e of (ix.effects || [])) if (e && e.type === 'variant') out.push(e); return out; };
    const onOver = (ev) => {
      const hit = findMotionEl(ev.target);
      if (!hit || hovers.has(hit.el)) return;
      if (hit.el.contains(ev.relatedTarget)) return;
      const prevCursor = interactionsFor(hit.n, 'click').length ? hit.el.style.cursor : null;
      if (prevCursor != null) hit.el.style.cursor = 'pointer';
      hoverTo(hit.el, hit.n);
      // interactive components: a hover variant switch HOLDS while hovered
      const vfx = variantActs(interactionsFor(hit.n, 'hover'));
      if (vfx.length && handlers && handlers.onVariantHold) handlers.onVariantHold(hit.n.id, vfx, true);
      if (!hovers.has(hit.el)) hovers.set(hit.el, { rec: null, prevCursor });
      else if (prevCursor != null) hovers.get(hit.el).prevCursor = prevCursor;
      const h9 = hovers.get(hit.el); if (h9) { h9.vfx = vfx; h9.nodeId = hit.n.id; }
    };
    const onOut = (ev) => {
      const hit = findMotionEl(ev.target);
      if (!hit || !hovers.has(hit.el)) return;
      if (hit.el.contains(ev.relatedTarget)) return;
      const h9 = hovers.get(hit.el);
      if (h9 && h9.vfx && h9.vfx.length && handlers && handlers.onVariantHold) handlers.onVariantHold(h9.nodeId, h9.vfx, false);
      stopHover(hit.el);
    };
    const onDown = (ev) => {
      const hit = findMotionEl(ev.target);
      if (!hit || reduced()) return;
      const press = interactionsFor(hit.n, 'press');
      if (press.length) playCompiled(hit.el, compileInteraction(press[0]));
      else if (interactionsFor(hit.n, 'click').length) {
        const cleanup = originCleanup(hit.el);
        run(hit.el, composeKeyframes(hit.el, [{ scale: 1 }, { scale: 0.97 }, { scale: 1 }], true), { duration: 160, easing: easingCss('easeOut') }, cleanup);
      }
    };
    const onClick = (ev) => {
      const hit = findMotionEl(ev.target);
      if (!hit) return;
      const list = interactionsFor(hit.n, 'click'); if (!list.length) return;
      const actions = compileInteraction(list[0]).actions;
      dispatchActions(hit.n.id, actions, hit.nodes, handlers);
      if (handlers && handlers.onTrack) handlers.onTrack({ event: 'cta_click', nodeId: hit.n.id });
    };
    rootEl.addEventListener('pointerover', onOver);
    rootEl.addEventListener('pointerout', onOut);
    rootEl.addEventListener('pointerdown', onDown);
    rootEl.addEventListener('click', onClick);
    return () => {
      rootEl.removeEventListener('pointerover', onOver);
      rootEl.removeEventListener('pointerout', onOut);
      rootEl.removeEventListener('pointerdown', onDown);
      rootEl.removeEventListener('click', onClick);
      for (const el of [...hovers.keys()]) { const h = hovers.get(el); hovers.delete(el); if (h.prevCursor != null) el.style.cursor = h.prevCursor; if (h.rec) finishRec(h.rec); }
    };
  };

  // Public hover control for callers doing their OWN hit-testing (the slide
  // player's read-only shield hit-tests THROUGH itself). Pass the scene NODE;
  // its first hover interaction plays forward and holds until hoverEnd.
  const hoverTo = (el, node) => {
    if (!el || reduced() || hovers.has(el)) return;
    const list = interactionsFor(node, 'hover'); if (!list.length) return;
    const c = compileInteraction(list[0]);
    if (!c.frames) return;
    const r = playCompiled(el, c, { persist: true, noDelay: true });
    hovers.set(el, { rec: r.rec, prevCursor: null });
  };
  const hoverEnd = (el) => stopHover(el);

  // ---- MEDIA: control the pooled <video> a media node renders. play/pause are
  // player-only (the doc never changes).
  const mediaVideo = (id) => { try { return doc.querySelector(`[data-media-node="${esc(id)}"]`); } catch (_) { return null; } };
  const mediaControl = (id, action) => {
    const v = mediaVideo(id); if (!v) return false;
    try {
      if (action === 'pause') v.pause();
      else if (action === 'play') { v.muted = false; const p = v.play(); if (p && p.catch) p.catch(() => {}); }
      else if (action === 'toggle') { if (v.paused) { v.muted = false; const p = v.play(); if (p && p.catch) p.catch(() => {}); } else v.pause(); }
    } catch (_) {}
    return true;
  };
  const descendantOfFrame = (id, frameId, nodes) => { let p = nodes[id] && nodes[id].parent, g = 0; while (p != null && g++ < 5000) { if (p === frameId) return true; p = nodes[p] && nodes[p].parent; } return false; };

  // On slide ENTER: fire the enter interactions' ACTIONS for every descendant
  // (media play, signal emit). Animation enters are handled by playEnter.
  const runFrameEnterActions = (frameId, nodes) => {
    for (const id in nodes) {
      const n = nodes[id]; if (!n || !descendantOfFrame(id, frameId, nodes)) continue;
      for (const ix of interactionsFor(n, 'enter')) {
        const c = compileInteraction(ix);
        for (const a of c.actions) {
          if (a.do === 'media') mediaControl(a.target || id, a.action === 'pause' ? 'pause' : 'play');
          else if (a.do === 'emit') emitEvent(a.event, nodes, 0);
        }
      }
    }
  };
  const pauseFrameMedia = (frameId, nodes) => {
    for (const id in nodes) { const n = nodes[id]; if (n && n.type === 'media' && descendantOfFrame(id, frameId, nodes)) { const v = mediaVideo(id); if (v) { try { v.pause(); } catch (_) {} } } }
  };

  // ---- EVENTS: emitEvent(name) runs every node's matching `event` interaction —
  // its animation plays and its actions fire, so one element's click can drive
  // a fan-out of others. Depth-capped so an emit->emit cycle can't hang.
  const emitEvent = (name, nodes, depth) => {
    if (!name || (depth || 0) > 8 || !nodes) return;
    for (const id in nodes) {
      const n = nodes[id]; if (!n) continue;
      for (const ix of interactionsFor(n, 'event')) {
        const c = compileInteraction(ix);
        if (c.eventName !== name) continue;
        const el = nodeEl(id);
        if (el && c.frames) playCompiled(el, c);
        for (const a of c.actions) {
          if (a.do === 'media') mediaControl(a.target || id, a.action);
          else if (a.do === 'emit') emitEvent(a.event, nodes, (depth || 0) + 1);
        }
      }
    }
  };

  // ---- PARALLAX (proximity trigger): nodes with a `proximity` interaction
  // shift by a fraction (compiled.amount) of the driver offset (cursor in
  // present, scroll in scroll-mode). Player-only inline transform; cleared on
  // leave.
  const parallaxEls = new Map(); // el -> base transform snapshot
  const PARALLAX_RANGE = 36;
  const setParallax = (frameId, nodes, nx, ny) => {
    if (reduced()) return;
    for (const id in nodes) {
      const n = nodes[id]; if (!n || !descendantOfFrame(id, frameId, nodes)) continue;
      const prox = interactionsFor(n, 'proximity'); if (!prox.length) continue;
      const f = compileInteraction(prox[0]).amount || 0.2;
      const el = nodeEl(id); if (!el) continue;
      let base = parallaxEls.get(el); if (base == null) { base = baseCssOf(el); parallaxEls.set(el, base); }
      el.style.transform = `translate(${(nx * f * PARALLAX_RANGE).toFixed(2)}px, ${(ny * f * PARALLAX_RANGE).toFixed(2)}px) ${base}`.trim();
    }
  };
  const clearParallax = () => { for (const el of parallaxEls.keys()) { try { el.style.transform = ''; } catch (_) {} } parallaxEls.clear(); };

  // ---- LOCAL x/y of a node relative to its parent (for carousel step calc). ----
  const localPos = (id, nodes) => { const n = nodes[id] || {}; return { x: n.x || 0, y: n.y || 0 }; };
  const childrenOf = (pid, nodes) => Object.values(nodes)
    .filter((n) => n && n.type !== 'edge' && n.parent === pid)
    .sort((a, b) => ((a.order || 0) - (b.order || 0)) || (a.id < b.id ? -1 : 1));

  // ==== CAROUSEL: a container whose direct children form a swipeable strip.
  // Resting offset = -index*step along the axis; drag shifts the whole strip;
  // release snaps to the nearest child. Player-only inline transforms.
  const carouselIndex = new Map(); // containerId -> current index
  const carouselMeta = (containerId, nodes) => {
    const ix = interactionsFor(nodes[containerId], 'carousel')[0];
    const axis = (ix && ix.trigger && ix.trigger.axis === 'y') ? 'y' : 'x';
    const loop = !!(ix && ix.trigger && ix.trigger.loop);
    const kids = childrenOf(containerId, nodes);
    let step = 0;
    if (kids.length >= 2) { const a = localPos(kids[0].id, nodes), b = localPos(kids[1].id, nodes); step = Math.abs(axis === 'y' ? b.y - a.y : b.x - a.x); }
    if (!step) { const c = nodes[containerId] || {}; step = axis === 'y' ? (c.h || 1) : (c.w || 1); }
    return { axis, loop, kids, step, count: kids.length };
  };
  // Position the strip at `index` (+ live drag delta), inline & instant.
  const applyCarousel = (containerId, nodes, extra) => {
    const m = carouselMeta(containerId, nodes);
    const index = carouselIndex.get(containerId) || 0;
    const off = -index * m.step + (extra || 0);
    for (const k of m.kids) {
      const el = nodeEl(k.id); if (!el) continue;
      let base = parallaxEls.get(el); if (base == null) { base = baseCssOf(el); parallaxEls.set(el, base); }
      el.style.transform = (m.axis === 'y' ? `translate(0, ${off.toFixed(2)}px) ` : `translate(${off.toFixed(2)}px, 0) `) + base;
    }
    return m;
  };
  // Tween the strip to a new index (used by nav buttons and drag-release snap).
  const tweenCarousel = (containerId, nodes, newIndex, fromExtra) => {
    const m = carouselMeta(containerId, nodes);
    const oldIndex = carouselIndex.get(containerId) || 0;
    let idx = newIndex;
    if (m.loop && m.count) idx = ((idx % m.count) + m.count) % m.count;
    else idx = Math.max(0, Math.min(Math.max(0, m.count - 1), idx));
    carouselIndex.set(containerId, idx);
    const fromOff = -oldIndex * m.step + (fromExtra || 0);
    const toOff = -idx * m.step;
    const tr = (o) => (m.axis === 'y' ? `translate(0, ${o.toFixed(2)}px) ` : `translate(${o.toFixed(2)}px, 0) `);
    for (const k of m.kids) {
      const el = nodeEl(k.id); if (!el) continue;
      let base = parallaxEls.get(el); if (base == null) { base = baseCssOf(el); parallaxEls.set(el, base); }
      if (reduced()) { el.style.transform = tr(toOff) + base; continue; }
      const r = run(el, [{ transform: tr(fromOff) + base }, { transform: tr(toOff) + base }], { duration: 320, easing: easingCss('easeOut') }, null, true);
      if (r.rec) r.rec.anim.finished.catch(() => {}).then(() => { try { el.style.transform = tr(toOff) + base; finishRec(r.rec); } catch (_) {} });
    }
    return idx;
  };
  const carouselNav = (containerId, nodes, dir) => {
    if (!interactionsFor(nodes[containerId], 'carousel').length) return null;
    const cur = carouselIndex.get(containerId) || 0;
    return tweenCarousel(containerId, nodes, cur + (dir === 'prev' ? -1 : 1), 0);
  };

  // ==== DRAG: a `drag` node follows the pointer (axis-constrained); a
  // `carousel` container drags its strip. The app's present shield drives this
  // (dragStart/dragMove/dragEnd) since it hit-tests THROUGH itself.
  const SWIPE = 55; // px past which a swipe fires nav / advances the carousel
  let drag = null; // active session
  const dragStart = (node, nodes, x, y) => {
    if (!node) return false;
    const isCarousel = interactionsFor(node, 'carousel').length > 0;
    const dragIx = interactionsFor(node, 'drag')[0];
    if (!isCarousel && !dragIx) return false;
    const el = nodeEl(node.id); if (!el) return false;
    if (isCarousel) { drag = { kind: 'carousel', id: node.id, x0: x, y0: y, axis: carouselMeta(node.id, nodes).axis, moved: 0 }; }
    else {
      const t = dragIx.trigger || {};
      drag = { kind: 'drag', id: node.id, el, base: baseCssOf(el), x0: x, y0: y, axis: t.axis || 'both', snap: t.snap || 'back', swipe: !!t.swipe, bounds: t.bounds || 0, ix: dragIx, moved: 0, dx: 0, dy: 0 };
    }
    return true;
  };
  const clampAxis = (d, v) => (d.bounds ? Math.max(-d.bounds, Math.min(d.bounds, v)) : v);
  const dragMove = (x, y, nodes) => {
    if (!drag) return;
    let dx = drag.axis === 'y' ? 0 : x - drag.x0;
    let dy = drag.axis === 'x' ? 0 : y - drag.y0;
    drag.moved = Math.max(drag.moved, Math.abs(dx) + Math.abs(dy));
    if (drag.kind === 'carousel') { drag._extra = drag.axis === 'y' ? dy : dx; applyCarousel(drag.id, nodes, drag._extra); return; }
    dx = clampAxis(drag, dx); dy = clampAxis(drag, dy); drag.dx = dx; drag.dy = dy;
    drag.el.style.transform = `translate(${dx.toFixed(2)}px, ${dy.toFixed(2)}px) ${drag.base}`.trim();
  };
  // Returns { swiped, dir } so the app can run nav actions / track. moved<3 = a tap.
  const dragEnd = (nodes) => {
    const d = drag; drag = null;
    if (!d) return { moved: 0 };
    if (d.kind === 'carousel') {
      const m = carouselMeta(d.id, nodes);
      const cur = carouselIndex.get(d.id) || 0;
      const extra = d._extra || 0; // last live drag offset along the axis
      const idx = m.step ? Math.round(cur - extra / m.step) : cur;
      tweenCarousel(d.id, nodes, idx, extra);
      return { moved: d.moved, carousel: true };
    }
    const along = d.axis === 'y' ? d.dy : d.dx;
    const swiped = d.swipe && Math.abs(along) >= SWIPE;
    const dir = along < 0 ? 'next' : 'prev';
    if (swiped) { if (d.el) d.el.style.transform = ''; return { moved: d.moved, swiped: true, dir, ix: d.ix, id: d.id }; }
    if (d.snap === 'back' && d.el) {
      if (reduced()) { d.el.style.transform = ''; }
      else { const r = run(d.el, [{ transform: `translate(${d.dx}px, ${d.dy}px) ${d.base}`.trim() }, { transform: d.base || 'none' }], { duration: 240, easing: easingCss('pop') }); r.done.then(() => { try { d.el.style.transform = ''; } catch (_) {} }); }
    }
    return { moved: d.moved, id: d.id };
  };

  // ==== SCROLL: progress 0..1 through a slide drives scroll interactions.
  // `once` fires an enter-style reveal when progress crosses `start`; `scrub`
  // links effect time to progress (paused WAAPI, seek currentTime). Parallax =
  // a scrub interaction with a move effect. clearScroll resets everything.
  const scrubAnims = new Map(); // nodeId -> { anim, dur }
  const scrolledFired = new Set(); // nodeId keys of `once` interactions already played
  const setScroll = (frameId, nodes, progress) => {
    const p = Math.max(0, Math.min(1, progress || 0));
    for (const id in nodes) {
      const n = nodes[id]; if (!n || !descendantOfFrame(id, frameId, nodes)) continue;
      const list = interactionsFor(n, 'scroll'); if (!list.length) continue;
      const el = nodeEl(id); if (!el) continue;
      for (let k = 0; k < list.length; k++) {
        const ix = list[k], c = compileInteraction(ix); if (!c.frames) continue;
        const t = ix.trigger || {}; const start = t.start != null ? t.start : 0; const end = t.end != null ? t.end : 1;
        const key = id + ':' + k;
        if (t.mode === 'scrub') {
          if (reduced()) continue;
          let rec = scrubAnims.get(key);
          if (!rec) { const a = el.animate(composeKeyframes(el, c.frames, c.center), { duration: c.durMs || 1000, fill: 'both' }); a.pause(); rec = { anim: a, dur: c.durMs || 1000 }; scrubAnims.set(key, rec); }
          const lp = end > start ? Math.max(0, Math.min(1, (p - start) / (end - start))) : (p >= start ? 1 : 0);
          try { rec.anim.currentTime = lp * rec.dur; } catch (_) {}
        } else { // once
          if (p >= start && !scrolledFired.has(key)) { scrolledFired.add(key); if (!reduced()) playCompiled(el, c); }
          else if (p < start - 0.02 && scrolledFired.has(key)) { scrolledFired.delete(key); } // re-arm scrolling back up
        }
      }
    }
  };
  const clearScroll = () => {
    for (const { anim } of scrubAnims.values()) { try { anim.cancel(); } catch (_) {} }
    scrubAnims.clear(); scrolledFired.clear();
  };
  // Does this slide have any scroll interaction / carousel? (gates app handlers)
  const hasScroll = (frameId, nodes) => { for (const id in nodes) { const n = nodes[id]; if (n && descendantOfFrame(id, frameId, nodes) && interactionsFor(n, 'scroll').length) return true; } return false; };

  // ---- PREVIEW: play one interaction OBJECT (from the inspector) on a node.
  // State/drive previews play forward then auto-reverse so a hover reads; act-
  // only previews fire their media/emit side effects.
  const playInteraction = (nodeId, ixObj, nodes) => {
    const el = nodeEl(nodeId); if (!el) return Promise.resolve();
    const c = compileInteraction(ixObj);
    if (c.actions.length && !c.frames) { for (const a of c.actions) { if (a.do === 'media') mediaControl(a.target || nodeId, a.action); else if (a.do === 'emit') emitEvent(a.event, nodes || {}, 0); } return Promise.resolve(); }
    if (c.reversible && c.frames) {
      const r = playCompiled(el, c, { persist: true, noDelay: true });
      return new Promise((res) => { setTimeout(() => { try { if (r.rec) { r.rec.anim.reverse(); r.rec.anim.finished.catch(() => {}).then(() => finishRec(r.rec)); } } catch (_) { finishRec(r.rec); } res(); }, c.durMs + 400); });
    }
    return playCompiled(el, c, { noDelay: true }).done;
  };

  // Position every carousel in a slide at its current index (on slide enter).
  const applyCarousels = (frameId, nodes) => {
    for (const id in nodes) { const n = nodes[id]; if (n && descendantOfFrame(id, frameId, nodes) && interactionsFor(n, 'carousel').length) applyCarousel(id, nodes, 0); }
  };

  return {
    playEnter, primeEnter, playExit, transitionTo, bindInteractions, hoverTo, hoverEnd, pressTo, pressEnd,
    mediaControl, runFrameEnterActions, autoplayFrameMedia: runFrameEnterActions, pauseFrameMedia,
    setParallax, clearParallax, emitEvent, playInteraction, cancelAll, reduced,
    dragStart, dragMove, dragEnd, carouselNav, applyCarousel, applyCarousels,
    setScroll, clearScroll, hasScroll,
  };
}
