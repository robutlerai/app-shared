/**
 * arcade-fx — shared render-layer "juice" kit for the Robutler mini-games.
 *
 * Everything here is presentation: sprite atlas blitting, pooled particles,
 * trauma screen-shake, hitstop, micro-tweens, floating score text and a
 * fetch+decodeAudioData sound manager (works under the sandbox CSP without a
 * `media` opt-in, and lets us pitch-randomize and layer). Game SIMS stay pure
 * and asset-free — only the per-game render code imports this module.
 *
 * Used by: bombers, edge-invaders, tictactoe (+ the tic-tac-toe derivatives).
 * Import with a version query and bump it in EVERY importer on change:
 *   import('./arcade-fx.js')
 */

/** Users who ask for reduced motion get zero shake/confetti and short tweens. */
export function reducedMotion() {
  try { return matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (_) { return false; }
}

/* ------------------------------------------------------------------ */
/* Sprite atlas                                                        */
/* ------------------------------------------------------------------ */

/**
 * Load `<base>/atlas.png` + `<base>/atlas.json` (frames: { name: {x,y,w,h} }).
 * Returns { frames, ready, draw }. draw() blits a frame CENTERED on (x, y):
 *   draw(ctx, name, x, y, { w, h, scale, rot, alpha, flipX })
 * w/h override the drawn size (defaults to frame size × scale).
 */
export async function loadAtlas(base) {
  const clean = String(base).replace(/\/$/, '');
  const meta = await (await fetch(`${clean}/atlas.json`)).json();
  const img = new Image();
  img.src = `${clean}/atlas.png`;
  await img.decode();
  const frames = meta.frames || {};
  function draw(ctx, name, x, y, o = {}) {
    const f = frames[name];
    if (!f) return;
    const s = o.scale || 1;
    const w = o.w || f.w * s, h = o.h || f.h * s;
    const plain = !o.rot && !o.flipX && o.alpha === undefined;
    if (plain) { ctx.drawImage(img, f.x, f.y, f.w, f.h, x - w / 2, y - h / 2, w, h); return; }
    ctx.save();
    if (o.alpha !== undefined) ctx.globalAlpha = o.alpha;
    ctx.translate(x, y);
    if (o.rot) ctx.rotate(o.rot);
    if (o.flipX) ctx.scale(-1, 1);
    ctx.drawImage(img, f.x, f.y, f.w, f.h, -w / 2, -h / 2, w, h);
    ctx.restore();
  }
  return { frames, img, draw };
}

/* ------------------------------------------------------------------ */
/* Easing + micro-tweens                                               */
/* ------------------------------------------------------------------ */

export const ease = {
  linear: (t) => t,
  outQuad: (t) => t * (2 - t),
  outCubic: (t) => 1 - Math.pow(1 - t, 3),
  inCubic: (t) => t * t * t,
  outBack: (t) => { const c = 1.70158; const u = t - 1; return 1 + (c + 1) * u * u * u + c * u * u; },
};

/**
 * Tiny tween runner. add({ dur, ease, update(t), done }) → cancel().
 * `update` receives the EASED 0..1 progress; drive whatever you like from it.
 * Reduced motion cuts durations to 30% so state changes still read as changes.
 */
export function makeTweens() {
  const list = [];
  const shortMotion = reducedMotion();
  function add(t) {
    const tw = { el: 0, dur: Math.max(1, (t.dur || 200) * (shortMotion ? 0.3 : 1)), ease: t.ease || ease.outCubic, update: t.update, done: t.done, dead: false };
    list.push(tw);
    return () => { tw.dead = true; };
  }
  function update(dtMs) {
    for (let i = list.length - 1; i >= 0; i--) {
      const t = list[i];
      if (!t.dead) {
        t.el += dtMs;
        const p = Math.min(1, t.el / t.dur);
        try { t.update && t.update(t.ease(p)); } catch (_) {}
        if (p >= 1) { t.dead = true; try { t.done && t.done(); } catch (_) {} }
      }
      if (t.dead) list.splice(i, 1);
    }
  }
  return { add, update, get size() { return list.length; } };
}

/* ------------------------------------------------------------------ */
/* Trauma screen-shake + hitstop                                       */
/* ------------------------------------------------------------------ */

/**
 * Trauma model: add() accumulates trauma in [0,1]; displayed magnitude is
 * trauma² so small hits barely register and big ones slam. Smooth noise is
 * sampled at ~20 Hz and lerped, giving a rumble rather than a jitter.
 * offset() → { x, y, rot } — apply as ONE canvas transform before drawing.
 */
export function makeShake({ maxPx = 6, maxRot = 0.03, decay = 1.6 } = {}) {
  const off = reducedMotion();
  let trauma = 0, t = 0;
  let a = [0, 0, 0], b = [0, 0, 0]; // noise lattice: previous + next sample
  const resample = () => { a = b; b = [Math.random() * 2 - 1, Math.random() * 2 - 1, Math.random() * 2 - 1]; };
  function add(amount) { if (!off) trauma = Math.min(1, trauma + amount); }
  function update(dtMs) {
    const dt = dtMs / 1000;
    trauma = Math.max(0, trauma - decay * dt);
    t += dtMs;
    if (t >= 50) { t -= 50; resample(); }
  }
  function offset() {
    if (trauma <= 0) return { x: 0, y: 0, rot: 0 };
    const m = trauma * trauma, k = t / 50;
    const n = (i) => a[i] + (b[i] - a[i]) * k;
    return { x: n(0) * maxPx * m, y: n(1) * maxPx * m, rot: n(2) * maxRot * m };
  }
  return { add, update, offset, get trauma() { return trauma; } };
}

/**
 * Hitstop: freeze the SIM for a beat on big moments; never block rAF —
 * particles/tweens keep animating over the frozen frame. Host loop guard:
 *   if (fx.stop.active()) return;  // skip this sim tick
 */
export function makeHitstop() {
  let until = 0;
  return {
    hit(ms) { until = Math.max(until, performance.now() + ms); },
    active: () => performance.now() < until,
  };
}

/* ------------------------------------------------------------------ */
/* Pooled particles                                                    */
/* ------------------------------------------------------------------ */

/**
 * Fixed-pool particle system (no allocation after boot, no per-particle
 * save/restore). Two draw passes: normal, then additive ('lighter') for glow.
 * spawn(opts) is the primitive; burst/confetti/trail are the presets games
 * actually call. Sprites (via an atlas draw fn) and flat shapes both work.
 */
export function makeParticles({ max = 512 } = {}) {
  const pool = Array.from({ length: max }, () => ({ on: false }));
  const noConfetti = reducedMotion();
  let cursor = 0;
  function spawn(o) {
    const p = pool[cursor];
    cursor = (cursor + 1) % max;
    p.on = true;
    p.x = o.x; p.y = o.y;
    p.vx = o.vx || 0; p.vy = o.vy || 0;
    p.g = o.g || 0; p.drag = o.drag || 0;
    p.ttl = o.ttl || 500; p.el = 0;
    p.size = o.size || 3; p.shrink = o.shrink !== false;
    p.color = o.color || '#fff';
    p.sprite = o.sprite || null;
    p.rot = o.rot || 0; p.vr = o.vr || 0;
    p.add = !!o.add; p.rect = !!o.rect; p.sway = o.sway || 0;
  }
  function burst(x, y, { n = 12, color = '#fff', speed = 90, size = 3, ttl = 450, add = true, sprite = null, g = 0 } = {}) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, v = speed * (0.35 + Math.random() * 0.65);
      spawn({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, size: size * (0.6 + Math.random() * 0.8), ttl: ttl * (0.7 + Math.random() * 0.6), color, add, sprite, drag: 2.2, g });
    }
  }
  function confetti(x, y, { n = 60, colors = ['#39d98a', '#58a6ff', '#c084fc', '#f0b429', '#ff8fab'], speed = 160 } = {}) {
    if (noConfetti) return;
    for (let i = 0; i < n; i++) {
      const a = -Math.PI / 2 + (Math.random() - 0.5) * 1.6, v = speed * (0.4 + Math.random());
      spawn({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, g: 260, drag: 0.6, ttl: 1200 + Math.random() * 800, size: 3 + Math.random() * 3, color: colors[i % colors.length], rect: true, rot: Math.random() * Math.PI, vr: (Math.random() - 0.5) * 10, sway: 40, shrink: false });
    }
  }
  function trail(x, y, { color = '#fff', size = 2, ttl = 250, add = true } = {}) {
    spawn({ x, y, vx: (Math.random() - 0.5) * 14, vy: (Math.random() - 0.5) * 14, size, ttl, color, add, drag: 1.5 });
  }
  function update(dtMs) {
    const dt = dtMs / 1000;
    for (const p of pool) {
      if (!p.on) continue;
      p.el += dtMs;
      if (p.el >= p.ttl) { p.on = false; continue; }
      const k = Math.max(0, 1 - p.drag * dt);
      p.vx *= k; p.vy *= k;
      p.vy += p.g * dt;
      if (p.sway) p.vx += Math.sin((p.el / 1000) * 9 + p.y) * p.sway * dt;
      p.x += p.vx * dt; p.y += p.vy * dt;
      p.rot += p.vr * dt;
    }
  }
  function drawPass(ctx, atlasDraw, additive) {
    for (const p of pool) {
      if (!p.on || p.add !== additive) continue;
      const life = 1 - p.el / p.ttl;
      const s = p.shrink ? p.size * life : p.size;
      if (p.sprite && atlasDraw) { atlasDraw(ctx, p.sprite, p.x, p.y, { w: s * 2, h: s * 2, rot: p.rot, alpha: life }); continue; }
      ctx.globalAlpha = life;
      ctx.fillStyle = p.color;
      if (p.rect) {
        ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.rot); ctx.fillRect(-s / 2, -s, s, s * 2); ctx.restore();
      } else {
        ctx.fillRect(p.x - s / 2, p.y - s / 2, s, s);
      }
    }
    ctx.globalAlpha = 1;
  }
  function draw(ctx, atlasDraw) {
    drawPass(ctx, atlasDraw, false);
    const prev = ctx.globalCompositeOperation;
    ctx.globalCompositeOperation = 'lighter';
    drawPass(ctx, atlasDraw, true);
    ctx.globalCompositeOperation = prev;
  }
  return { spawn, burst, confetti, trail, update, draw };
}

/* ------------------------------------------------------------------ */
/* Floating text (score popups, combo callouts)                        */
/* ------------------------------------------------------------------ */

export function makeFloaters({ font = 'bold 11px sans-serif' } = {}) {
  const list = [];
  function add(x, y, text, { color = '#fff', ttl = 700, size = 0 } = {}) {
    list.push({ x, y, text, color, ttl, el: 0, size });
    if (list.length > 24) list.shift();
  }
  function update(dtMs) {
    for (let i = list.length - 1; i >= 0; i--) {
      const f = list[i];
      f.el += dtMs; f.y -= dtMs * 0.03;
      if (f.el >= f.ttl) list.splice(i, 1);
    }
  }
  function draw(ctx) {
    for (const f of list) {
      ctx.globalAlpha = Math.max(0, 1 - f.el / f.ttl);
      ctx.font = f.size ? `bold ${f.size}px ${font.split('px')[1] || 'sans-serif'}` : font;
      ctx.fillStyle = f.color;
      ctx.textAlign = 'center';
      ctx.fillText(f.text, f.x, f.y);
    }
    ctx.globalAlpha = 1;
    ctx.textAlign = 'left';
  }
  return { add, update, draw };
}

/* ------------------------------------------------------------------ */
/* Sound                                                               */
/* ------------------------------------------------------------------ */

let sharedCtx = null;
function audioCtx() {
  if (!sharedCtx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    sharedCtx = new AC();
    // Autoplay policy: contexts start suspended until a user gesture.
    const unlock = () => { try { sharedCtx.resume(); } catch (_) {} };
    addEventListener('pointerdown', unlock, { passive: true });
    addEventListener('keydown', unlock);
  }
  return sharedCtx;
}

/**
 * SFX manager over fetch + decodeAudioData (sandbox CSP allows connect-src
 * 'self'; no `media` opt-in or <audio> element needed — and buffers let us
 * pitch-randomize and layer). names: { hit: './assets/sfx/hit.mp3', ... }.
 * Decodes lazily in the background; play() before decode is a silent no-op.
 *
 *   sfx.play('hit')                          // ±10% pitch wobble by default
 *   sfx.play('boom1', { thump: true })       // + 70 Hz sine body underneath
 *   sfx.muted = true                         // user toggle
 */
export function makeSfx(names, { volume = 0.5 } = {}) {
  const buffers = new Map();
  const api = { muted: false, volume };
  const ctx = audioCtx();
  if (ctx) {
    for (const [name, url] of Object.entries(names)) {
      fetch(url)
        .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(String(r.status)))))
        .then((ab) => ctx.decodeAudioData(ab))
        .then((buf) => buffers.set(name, buf))
        .catch(() => {});
    }
  }
  api.play = (name, { rate, vol = 1, thump = false } = {}) => {
    if (api.muted || !ctx) return;
    // A suspended context means the unlock gesture hasn't landed yet — kick a
    // resume and still schedule the sound (it plays the moment audio starts)
    // instead of silently dropping everything until some later interaction.
    if (ctx.state !== 'running') { try { ctx.resume(); } catch (_) {} }
    const buf = buffers.get(name);
    if (!buf) return;
    try {
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.playbackRate.value = rate !== undefined ? rate : 0.9 + Math.random() * 0.2;
      const g = ctx.createGain();
      g.gain.value = api.volume * vol;
      src.connect(g).connect(ctx.destination);
      src.start();
      if (thump) {
        const o = ctx.createOscillator(), og = ctx.createGain();
        o.type = 'sine';
        o.frequency.value = 60 + Math.random() * 40;
        const t = ctx.currentTime;
        og.gain.setValueAtTime(api.volume * vol * 0.9, t);
        og.gain.exponentialRampToValueAtTime(0.0001, t + 0.28);
        o.connect(og).connect(ctx.destination);
        o.start(t); o.stop(t + 0.3);
      }
    } catch (_) {}
  };
  return api;
}

/* ------------------------------------------------------------------ */
/* Bundle: one call wires the usual set up                             */
/* ------------------------------------------------------------------ */

/**
 * Convenience aggregate for the common case. update(dtMs) once per frame,
 * then draw particles/floaters yourself in the right z-order.
 */
export function makeFx(opts = {}) {
  return {
    tweens: makeTweens(),
    shake: makeShake(opts.shake),
    stop: makeHitstop(),
    particles: makeParticles(opts.particles),
    floaters: makeFloaters(opts.floaters),
    update(dtMs) { this.tweens.update(dtMs); this.shake.update(dtMs); this.particles.update(dtMs); this.floaters.update(dtMs); },
  };
}
