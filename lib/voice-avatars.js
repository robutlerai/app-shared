/**
 * voice-avatars.js — a shared, swappable library of voice "faces" / effects.
 *
 * Importable ES module (served ACAO:* from /widgets/shared). Every voice widget
 * mounts ONE visualizer from this registry and can offer a picker to switch.
 * All entries share ONE interface so they're interchangeable + reusable by any
 * voice agent:
 *
 *   const v = createAvatar('orb', container, opts);
 *   v.setState('idle'|'connecting'|'listening'|'thinking'|'speaking'|'error');
 *   v.setAnalyser(webAudioAnalyserNode);   // live amplitude (mic or TTS)
 *   v.setLevel(0..1);                       // …or manual
 *   v.setAvatar(url);                       // optional (image/GLB), best-effort
 *   v.destroy();
 *
 * NO avatar-SaaS dependency — every option is a self-contained code-drawn effect
 * (canvas 2D), a procedural 3D scene (blob3d), or a VRM humanoid loaded from a
 * self-hostable .vrm (the VRoid ecosystem; NOT a hosted avatar API). 2D effects
 * are dependency-free + 60fps everywhere; 3D effects dynamic-import Three.js from
 * jsdelivr and gracefully fall back (VRM → blob3d → orb) on WebGL/asset failure.
 */

import { createVoiceOrb } from './voice-orb.js';

// Per-state palette (hue triad + motion). Shared by the 2D effects.
const TONE = {
  idle:       { hues: [220, 265, 200], speed: 0.10, energy: 0.30, sat: 55 },
  connecting: { hues: [200, 230, 270], speed: 0.55, energy: 0.34, sat: 62 },
  listening:  { hues: [155, 185, 205], speed: 0.35, energy: 0.42, sat: 82 },
  thinking:   { hues: [260, 290, 220], speed: 0.95, energy: 0.36, sat: 72 },
  speaking:   { hues: [305, 25, 200],  speed: 0.55, energy: 0.50, sat: 92 },
  error:      { hues: [0, 12, 350],    speed: 0.20, energy: 0.30, sat: 78 },
};
const lerp = (a, b, t) => a + (b - a) * t;

// ---- shared lip-sync: envelope (A) + spectral pseudo-visemes (B) + phoneme
//      timeline (C) ------------------------------------------------------------
// The old `readLevel` averaged dB-scaled `getByteFrequencyData` over a tiny
// divisor, so voiced speech saturated to ~1 and the mouth pinned OPEN. Instead
// we take TIME-DOMAIN RMS, gate the noise floor, normalize against a decaying
// rolling peak (AGC — adapts to each voice's loudness), gamma-curve it, and
// smooth with a fast attack / faster release so the mouth CLOSES between words.
function makeMouth() { return { level: 0, peak: 0.06, td: null, fd: null, tl: [], cur: null, curStart: 0 }; }
const MOUTH_FLOOR = 0.015;
function computeMouth(analyser, m) {
  const n = analyser.fftSize;
  if (!m.td || m.td.length !== n) m.td = new Uint8Array(n);
  analyser.getByteTimeDomainData(m.td);
  let sum = 0; for (let i = 0; i < n; i++) { const v = (m.td[i] - 128) / 128; sum += v * v; }
  let r = Math.sqrt(sum / n);
  r = r > MOUTH_FLOOR ? r - MOUTH_FLOOR : 0;                 // noise gate
  m.peak = Math.max(r, m.peak * 0.992);                      // rolling-peak AGC
  const norm = m.peak > 0.012 ? Math.min(1, r / m.peak) : 0;
  const target = Math.pow(norm, 0.7);                        // gamma
  m.level += (target - m.level) * (target > m.level ? 0.6 : 0.25);
  return m.level;
}
// Coarse low/mid/high band ratios → a vowel-ish viseme mix (no phoneme model).
function blendVisemes(analyser, m, level) {
  const bins = analyser.frequencyBinCount;
  if (!m.fd || m.fd.length !== bins) m.fd = new Uint8Array(bins);
  analyser.getByteFrequencyData(m.fd);
  const top = Math.min(bins, 256), a = Math.floor(top * 0.15), b = Math.floor(top * 0.5);
  let lo = 0, mid = 0, hi = 0;
  for (let i = 0; i < top; i++) { const e = m.fd[i] / 255; if (i < a) lo += e; else if (i < b) mid += e; else hi += e; }
  lo /= (a || 1); mid /= ((b - a) || 1); hi /= ((top - b) || 1);
  const t = lo + mid + hi + 1e-6;
  return { aa: level * (lo / t) * 1.5, oh: level * (lo / t) * 0.8, ou: level * (mid / t) * 1.2, ih: level * (hi / t) * 1.2, ee: level * (hi / t) * 0.8 };
}
// Phoneme-accurate visemes: a queued {phonemes,durationMs} chunk (from Kokoro),
// stepped in time; magnitude still from the envelope. Returns null when no
// timeline is active so callers fall back to blendVisemes.
const VOWEL_VISEME = { a: 'aa', 'ɑ': 'aa', 'ʌ': 'aa', 'æ': 'aa', e: 'ee', 'ɛ': 'ee', i: 'ih', 'ɪ': 'ih', o: 'oh', 'ɔ': 'oh', u: 'ou', 'ʊ': 'ou' };
function timelineViseme(m, level) {
  const now = performance.now();
  if (!m.cur && m.tl.length) { m.cur = m.tl.shift(); m.curStart = now; }
  if (!m.cur) return null;
  const s = m.cur.phonemes || '';
  const frac = m.cur.durationMs > 0 ? (now - m.curStart) / m.cur.durationMs : 1;
  if (frac >= 1 || !s.length) { m.cur = null; return { aa: level * 0.4 }; }
  const ch = s[Math.min(s.length - 1, Math.floor(frac * s.length))];
  const key = VOWEL_VISEME[ch] || VOWEL_VISEME[(ch || '').toLowerCase()];
  const v = { aa: 0, ih: 0, ou: 0, ee: 0, oh: 0 };
  if (key) v[key] = level; else v.aa = level * 0.18; // consonant/closure → mostly closed
  return v;
}

/**
 * Shared 2D scaffold: canvas + rAF + DPR + smoothed level/state. `drawFn` gets
 * ({ ctx, w, h, cx, cy, R, level, t, tone, hue }). Returns the common interface.
 */
function make2D(container, drawFn, opts = {}) {
  const canvas = document.createElement('canvas');
  canvas.style.width = '100%'; canvas.style.height = '100%'; canvas.style.display = 'block';
  container.innerHTML = ''; container.appendChild(canvas);
  const ctx = canvas.getContext('2d');
  let analyser = null, freq = null, manual = 0, level = 0, t = 0, raf = 0, dead = false;
  let stateName = 'idle';
  const tone = { ...TONE.idle };
  let hueShift = 0;

  const mouth = makeMouth();
  function readLevel() { return analyser ? computeMouth(analyser, mouth) : manual; }
  let last = performance.now();
  function frame(now) {
    if (dead) return;
    const dt = Math.min(0.05, (now - last) / 1000); last = now; t += dt;
    const target = TONE[stateName] || TONE.idle;
    const k = 1 - Math.pow(0.002, dt);
    tone.speed = lerp(tone.speed, target.speed, k); tone.energy = lerp(tone.energy, target.energy, k); tone.sat = lerp(tone.sat, target.sat, k);
    tone.hues = target.hues;
    const lv = Math.max(0, Math.min(1, readLevel()));
    level = lv > level ? lerp(level, lv, 0.5) : lerp(level, lv, 0.08);
    hueShift = (hueShift + dt * (6 + tone.speed * 22)) % 360;

    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = canvas.clientWidth || 240, h = canvas.clientHeight || 240;
    if (canvas.width !== w * dpr || canvas.height !== h * dpr) { canvas.width = w * dpr; canvas.height = h * dpr; }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, w, h);
    const hue = (i) => (tone.hues[i % tone.hues.length] + hueShift) % 360;
    drawFn({ ctx, w, h, cx: w / 2, cy: h / 2, R: Math.min(w, h) / 2, level, t, tone, hue });
    raf = requestAnimationFrame(frame);
  }
  raf = requestAnimationFrame(frame);
  return {
    setState(s) { if (TONE[s]) stateName = s; },
    setAnalyser(node) { analyser = node || null; if (!node) freq = null; },
    setLevel(v) { manual = Math.max(0, Math.min(1, v || 0)); },
    setAvatar() { /* 2D effects are code-drawn; no external avatar */ },
    destroy() { dead = true; cancelAnimationFrame(raf); },
  };
}

// ---- 2D effect: AURORA — drifting gradient blobs (calm, premium) -----------
function aurora(container) {
  const blobs = Array.from({ length: 4 }, (_, i) => ({ a: Math.random() * 6.28, sp: 0.2 + i * 0.12, r: 0.3 + i * 0.08 }));
  return make2D(container, ({ ctx, w, h, cx, cy, R, level, t, tone, hue }) => {
    ctx.globalCompositeOperation = 'lighter';
    blobs.forEach((b, i) => {
      const dist = R * (b.r + level * 0.25) * (0.6 + 0.4 * Math.sin(t * b.sp + i));
      const x = cx + Math.cos(b.a + t * b.sp) * dist, y = cy + Math.sin(b.a * 1.3 + t * b.sp * 0.8) * dist;
      const rad = R * (0.55 + level * 0.4);
      const g = ctx.createRadialGradient(x, y, 0, x, y, rad);
      g.addColorStop(0, `hsla(${hue(i)}, ${tone.sat}%, 62%, ${0.4 + level * 0.4})`);
      g.addColorStop(1, 'hsla(0,0%,0%,0)');
      ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
    });
    ctx.globalCompositeOperation = 'source-over';
  });
}

// ---- 2D effect: BARS — radial frequency ring (techy equalizer) -------------
function bars(container) {
  let analyserRef = null;
  const inst = make2D(container, ({ ctx, cx, cy, R, level, t, tone, hue }) => {
    const N = 64; const inner = R * 0.42;
    const data = inst._freq;
    // Per-bar temporal smoothing — the analyser runs a low smoothingTimeConstant
    // (responsive lip-sync), so raw FFT magnitudes strobe frame-to-frame. Easing
    // each bar toward its target keeps the ring fluid instead of jerky.
    if (!inst._bars) inst._bars = new Float32Array(N);
    ctx.lineCap = 'round';
    for (let i = 0; i < N; i++) {
      const raw = data ? data[Math.floor((i / N) * Math.min(data.length, 96))] / 255 : (0.3 + 0.3 * Math.sin(t * 1.3 + i)) * (0.4 + level);
      inst._bars[i] += (raw - inst._bars[i]) * 0.14;
      const v = inst._bars[i];
      const len = inner * (0.12 + v * 0.95);
      // Slow, gentle rotation (was *0.6 — too fast/jerky).
      const a = (i / N) * Math.PI * 2 + t * tone.speed * 0.12;
      const x0 = cx + Math.cos(a) * inner, y0 = cy + Math.sin(a) * inner;
      const x1 = cx + Math.cos(a) * (inner + len), y1 = cy + Math.sin(a) * (inner + len);
      ctx.strokeStyle = `hsla(${hue(0) + (i / N) * 120}, ${tone.sat}%, 62%, 0.95)`;
      ctx.lineWidth = R * 0.022; ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
    }
    // soft core
    const core = ctx.createRadialGradient(cx, cy, 0, cx, cy, inner);
    core.addColorStop(0, `hsla(${hue(0)}, ${tone.sat}%, 75%, ${0.5 + level * 0.4})`);
    core.addColorStop(1, 'hsla(0,0%,0%,0)');
    ctx.fillStyle = core; ctx.beginPath(); ctx.arc(cx, cy, inner, 0, 6.29); ctx.fill();
  });
  const origAttach = inst.setAnalyser;
  inst.setAnalyser = (node) => { analyserRef = node; origAttach(node); inst._freq = node ? new Uint8Array(node.frequencyBinCount) : null; };
  // keep _freq filled
  const tick = () => { if (analyserRef && inst._freq) analyserRef.getByteFrequencyData(inst._freq); requestAnimationFrame(tick); };
  requestAnimationFrame(tick);
  return inst;
}

// ---- 2D effect: PULSE — minimalist concentric rings ------------------------
function pulse(container) {
  return make2D(container, ({ ctx, cx, cy, R, level, t, tone, hue }) => {
    const rings = 4;
    for (let i = 0; i < rings; i++) {
      const phase = (t * (0.16 + tone.speed * 0.6) + i / rings) % 1;
      const r = R * (0.2 + phase * 0.78);
      ctx.beginPath(); ctx.arc(cx, cy, r, 0, 6.29);
      ctx.strokeStyle = `hsla(${hue(i)}, ${tone.sat}%, 62%, ${(1 - phase) * (0.4 + level * 0.5)})`;
      ctx.lineWidth = R * 0.02 * (1 + level); ctx.stroke();
    }
    const cr = R * (0.18 + level * 0.16);
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, cr);
    g.addColorStop(0, `hsla(${hue(0)}, ${tone.sat}%, 92%, 0.98)`); g.addColorStop(1, `hsla(${hue(2)}, ${tone.sat}%, 55%, 0.7)`);
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(cx, cy, cr, 0, 6.29); ctx.fill();
  });
}

// ---- 2D effect: FACE — a friendly character (reactive mouth/eyes) ----------
function face(container) {
  let blink = 0, nextBlink = 2;
  return make2D(container, ({ ctx, cx, cy, R, level, t, tone, hue }) => {
    // head
    const hg = ctx.createRadialGradient(cx - R * 0.2, cy - R * 0.25, R * 0.1, cx, cy, R * 0.78);
    hg.addColorStop(0, `hsla(${hue(0)}, ${tone.sat}%, 70%, 1)`); hg.addColorStop(1, `hsla(${hue(2)}, ${tone.sat}%, 48%, 1)`);
    ctx.fillStyle = hg; ctx.beginPath(); ctx.arc(cx, cy, R * 0.72, 0, 6.29); ctx.fill();
    // eyes (blink)
    if (t > nextBlink) { blink = Math.min(1, blink + 0.2); if (blink >= 1) { nextBlink = t + 1.5 + Math.random() * 3; } }
    else blink = Math.max(0, blink - 0.25);
    const eyeY = cy - R * 0.12, ex = R * 0.26, eh = R * 0.13 * (1 - blink);
    ctx.fillStyle = 'rgba(20,20,30,0.92)';
    for (const sx of [-1, 1]) { ctx.beginPath(); ctx.ellipse(cx + sx * ex, eyeY, R * 0.08, Math.max(1, eh), 0, 0, 6.29); ctx.fill(); }
    // mouth — opens with amplitude
    const mw = R * 0.34, mh = R * (0.04 + level * 0.34);
    ctx.fillStyle = 'rgba(20,20,30,0.9)'; ctx.beginPath(); ctx.ellipse(cx, cy + R * 0.26, mw / 2, mh / 2, 0, 0, 6.29); ctx.fill();
    // halo glow
    const glow = ctx.createRadialGradient(cx, cy, R * 0.7, cx, cy, R);
    glow.addColorStop(0, `hsla(${hue(1)}, ${tone.sat}%, 60%, ${level * 0.5})`); glow.addColorStop(1, 'hsla(0,0%,0%,0)');
    ctx.fillStyle = glow; ctx.beginPath(); ctx.arc(cx, cy, R, 0, 6.29); ctx.fill();
  });
}

// ---- 3D effect: BLOB3D — noise-displaced sphere + Fresnel (voiceorb-style) --
async function blob3d(container, opts) {
  const THREE = await import(/* @vite-ignore */ 'https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.js');
  const w = container.clientWidth || 260, h = container.clientHeight || 260;
  const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true });
  renderer.setPixelRatio(Math.min(2, devicePixelRatio || 1)); renderer.setSize(w, h);
  container.innerHTML = ''; container.appendChild(renderer.domElement);
  Object.assign(renderer.domElement.style, { width: '100%', height: '100%', display: 'block' });
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(50, w / h, 0.1, 100); camera.position.z = 3.1;
  const uniforms = { uTime: { value: 0 }, uLevel: { value: 0 }, uHue: { value: 0.6 } };
  const geo = new THREE.IcosahedronGeometry(1, 48);
  const mat = new THREE.ShaderMaterial({
    uniforms, transparent: true,
    vertexShader: `
      uniform float uTime; uniform float uLevel; varying float vN; varying vec3 vNormalW;
      // cheap 3D noise (iq-style hash gradient)
      vec3 hash3(vec3 p){ p=vec3(dot(p,vec3(127.1,311.7,74.7)),dot(p,vec3(269.5,183.3,246.1)),dot(p,vec3(113.5,271.9,124.6))); return -1.+2.*fract(sin(p)*43758.5453123); }
      float noise(vec3 p){ vec3 i=floor(p),f=fract(p); vec3 u=f*f*(3.-2.*f);
        return mix(mix(mix(dot(hash3(i+vec3(0,0,0)),f-vec3(0,0,0)),dot(hash3(i+vec3(1,0,0)),f-vec3(1,0,0)),u.x),
                       mix(dot(hash3(i+vec3(0,1,0)),f-vec3(0,1,0)),dot(hash3(i+vec3(1,1,0)),f-vec3(1,1,0)),u.x),u.y),
                   mix(mix(dot(hash3(i+vec3(0,0,1)),f-vec3(0,0,1)),dot(hash3(i+vec3(1,0,1)),f-vec3(1,0,1)),u.x),
                       mix(dot(hash3(i+vec3(0,1,1)),f-vec3(0,1,1)),dot(hash3(i+vec3(1,1,1)),f-vec3(1,1,1)),u.x),u.y),u.z); }
      void main(){ float n=noise(normal*1.6+uTime*0.4); float disp=1.+ n*(0.18+uLevel*0.5);
        vNormalW=normalize(mat3(modelViewMatrix)*normal); vN=n;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position*disp,1.); }`,
    fragmentShader: `
      uniform float uHue; uniform float uLevel; varying float vN; varying vec3 vNormalW;
      vec3 hsl2rgb(vec3 c){ vec3 k=mod(c.x*6.+vec3(0.,4.,2.),6.); vec3 rgb=clamp(min(k,4.-k),0.,1.); return c.z+c.y*(rgb-.5)*(1.-abs(2.*c.z-1.)); }
      void main(){ float fres=pow(1.-abs(vNormalW.z),2.2);
        vec3 col=hsl2rgb(vec3(fract(uHue+vN*0.15+uLevel*0.1),0.85,0.55+0.2*fres));
        gl_FragColor=vec4(col,0.55+fres*0.45); }`,
  });
  const mesh = new THREE.Mesh(geo, mat); scene.add(mesh);
  let analyser = null, freq = null, manual = 0, level = 0, raf = 0, dead = false, hue = 0.6, speed = 0.3;
  const STATE_HUE = { idle: 0.62, connecting: 0.6, listening: 0.45, thinking: 0.75, speaking: 0.92, error: 0.0 };
  const mouth = makeMouth();
  function readLevel() { return analyser ? computeMouth(analyser, mouth) : manual; }
  const clock = new THREE.Clock();
  function loop() {
    if (dead) return;
    const lv = readLevel(); level = lv > level ? lerp(level, lv, 0.5) : lerp(level, lv, 0.08);
    uniforms.uTime.value = clock.getElapsedTime(); uniforms.uLevel.value = level; uniforms.uHue.value = lerp(uniforms.uHue.value, hue, 0.05);
    mesh.rotation.y += 0.003 + speed * 0.01 + level * 0.02; mesh.rotation.x += 0.0015;
    renderer.render(scene, camera); raf = requestAnimationFrame(loop);
  }
  raf = requestAnimationFrame(loop);
  const onResize = () => { const ww = container.clientWidth || 260, hh = container.clientHeight || 260; renderer.setSize(ww, hh); camera.aspect = ww / hh; camera.updateProjectionMatrix(); };
  window.addEventListener('resize', onResize);
  return {
    setState(s) { hue = STATE_HUE[s] ?? 0.62; speed = (TONE[s] || TONE.idle).speed; },
    setAnalyser(node) { analyser = node || null; if (!node) freq = null; },
    setLevel(v) { manual = Math.max(0, Math.min(1, v || 0)); },
    setAvatar() {},
    destroy() { dead = true; cancelAnimationFrame(raf); window.removeEventListener('resize', onResize); try { renderer.dispose(); geo.dispose(); mat.dispose(); } catch {} },
  };
}

// ---- 3D effect: VRM — VRoid humanoid via @pixiv/three-vrm, audio-driven lip-sync
//
// Replaces the old Ready Player Me / TalkingHead path: RPM wound down ALL public
// services on 2026-01-31 (Netflix acquisition), so every `*.readyplayer.me` GLB
// host is permanently dead (ERR_NAME_NOT_RESOLVED). VRM is an open, living
// glTF-based avatar format (VRoid ecosystem) with NO avatar-SaaS dependency.
//
// Avatar sourcing (in order of preference):
//   1. opts.avatarUrl — a self-hosted .vrm under /widgets/shared/avatars/
//      (served ACAO:* + CORP cross-origin, so it loads in the opaque-origin
//      iframe). THIS is the production path — own the asset, depend on nobody.
//   2. DEFAULT_VRM — a CC-licensed sample shipped in the pixiv/three-vrm repo,
//      served via jsdelivr-over-GitHub (immutable, GitHub-backed; far more
//      durable than any avatar API). Used until a self-hosted .vrm is dropped in.
//
// Lip-sync is analyser-driven (no special speak() path): the widget feeds the
// TTS output AnalyserNode via setAnalyser(), and we map the amplitude envelope
// onto the standard VRM `aa` vowel expression. Degrades VRM → blob3d → orb.
const VRM_THREE = 'https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.js';
const VRM_ADDONS = 'https://cdn.jsdelivr.net/npm/three@0.170.0/examples/jsm/';
const VRM_LIB = 'https://cdn.jsdelivr.net/npm/@pixiv/three-vrm@3.5.3/lib/three-vrm.module.js';
const DEFAULT_VRM = 'https://cdn.jsdelivr.net/gh/pixiv/three-vrm@v3.5.3/packages/three-vrm/examples/models/VRM1_Constraint_Twist_Sample.vrm';

// Selectable VRM characters for the in-widget picker. All are CC-licensed
// official VRM samples pinned to immutable refs (jsdelivr-over-GitHub — durable,
// not an avatar API). To add your own: drop a .vrm under
// public/widgets/shared/avatars/ (served ACAO:* + CORP cross-origin) and add an
// entry with `url: '/widgets/shared/avatars/<file>.vrm'`.
const VRM_SAMPLES = 'https://cdn.jsdelivr.net/gh/vrm-c/vrm-specification@3942748efbc803b258e288e0f6c993c6bb96cebf/samples';
// CC0 VRoid sample characters (madjin/vrm-samples, pinned to an immutable
// commit). Same stylized-anime lineage as "Mira"; jsdelivr-over-GitHub so
// there's no avatar API dependency. CC0 = no attribution required.
const VROID = 'https://cdn.jsdelivr.net/gh/madjin/vrm-samples@e16eb187100149a315ad92c3c9968f1d5baa6c7d';
// `gender` ('f'|'m') lets the widget auto-match the 3D avatar to the agent's
// voice gender (until the user explicitly picks one).
export const VRM_AVATARS = [
  { id: 'mira',     label: 'Mira',     url: DEFAULT_VRM, gender: 'f' },
  { id: 'seed',     label: 'Seed-san', url: `${VRM_SAMPLES}/Seed-san/vrm/Seed-san.vrm`, gender: 'f' },
  { id: 'avatar-a', label: 'Akari',    url: `${VROID}/vroid/stable/AvatarSample_A.vrm`, gender: 'f' },
  { id: 'avatar-b', label: 'Kenta',    url: `${VROID}/vroid/stable/AvatarSample_B.vrm`, gender: 'm' },
  { id: 'avatar-c', label: 'Sora',     url: `${VROID}/vroid/stable/AvatarSample_C.vrm`, gender: 'm' },
  { id: 'victoria', label: 'Victoria', url: `${VROID}/vroid/beta/Victoria_Rubin.vrm`, gender: 'f' },
  { id: 'shino',    label: 'Shino',    url: `${VROID}/vroid/beta/Sendagaya_Shino.vrm`, gender: 'f' },
  { id: 'vivi',     label: 'Vivi',     url: `${VROID}/vroid/beta/Vivi.vrm`, gender: 'f' },
];

// three-vrm imports the bare specifiers `three` + `three/addons/*`; an importmap
// must exist before the dynamic import resolves them. Inject once. (Maps `three`
// to the SAME URL blob3d loads, so the module is deduped — one THREE instance.)
function ensureThreeImportmap() {
  if (document.querySelector('script[type="importmap"]')) return;
  const im = document.createElement('script');
  im.type = 'importmap'; im.id = 'vrm-importmap';
  im.textContent = JSON.stringify({ imports: { three: VRM_THREE, 'three/addons/': VRM_ADDONS } });
  document.head.appendChild(im);
}
// Inject eagerly on module load so the map is registered before ANY three.js
// dynamic import — a map added after a module has already loaded is ignored by
// the browser, which would break the bare `three` specifier three-vrm needs.
ensureThreeImportmap();

async function vrm(container, opts = {}) {
  let THREE, GLTFLoader, VRMLoaderPlugin, VRMUtils, gltf;
  try {
    ensureThreeImportmap();
    THREE = await import(/* @vite-ignore */ 'three');
    ({ GLTFLoader } = await import(/* @vite-ignore */ 'three/addons/loaders/GLTFLoader.js'));
    ({ VRMLoaderPlugin, VRMUtils } = await import(/* @vite-ignore */ VRM_LIB));
    const loader = new GLTFLoader();
    loader.register((parser) => new VRMLoaderPlugin(parser));
    gltf = await loader.loadAsync((opts && opts.avatarUrl) || DEFAULT_VRM);
  } catch (err) {
    console.warn('[voice-avatars] VRM init failed, falling back to blob3d:', err?.message || err);
    return blob3d(container, opts); // 3D pick stays 3D (blob3d → orb if no WebGL)
  }

  const avatar = gltf.userData.vrm;
  try { VRMUtils.removeUnnecessaryVertices?.(gltf.scene); VRMUtils.combineSkeletons?.(gltf.scene); } catch {}
  // VRM 0.x models (the VRoid samples) face +Z and so render BACKWARDS relative
  // to the VRM 1.0 sample (Mira). `rotateVRM0` flips 0.x to the 1.0 convention so
  // ALL avatars face the camera consistently — a no-op for VRM 1.0 (Mira).
  try { VRMUtils.rotateVRM0?.(avatar); } catch {}

  const w = container.clientWidth || 260, h = container.clientHeight || 260;
  const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true });
  renderer.setPixelRatio(Math.min(2, devicePixelRatio || 1)); renderer.setSize(w, h);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  container.innerHTML = ''; container.appendChild(renderer.domElement);
  Object.assign(renderer.domElement.style, { width: '100%', height: '100%', display: 'block', cursor: 'grab', touchAction: 'none' });

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(28, w / h, 0.1, 20);
  scene.add(new THREE.AmbientLight(0xffffff, 1.2));
  const key = new THREE.DirectionalLight(0xffffff, 2.0); key.position.set(1, 1.7, 1.5); scene.add(key);

  // NO manual 180° flip: three-vrm loads the model already facing +Z (the
  // camera). The earlier `rotation.y = Math.PI` is exactly what showed the back
  // of the head. A pivot group lets mouse-drag spin the avatar around the head.
  const pivot = new THREE.Group(); pivot.add(avatar.scene); scene.add(pivot);
  if (avatar.lookAt) avatar.lookAt.target = camera; // eyes keep contact while spun

  // Frame the camera on the actual head bone (avatars differ in height) and make
  // the pivot rotate ABOUT the head so dragging spins the bust in place.
  avatar.update(0); scene.updateMatrixWorld(true);
  let headY = 1.4;
  try {
    const hb = avatar.humanoid && (avatar.humanoid.getNormalizedBoneNode?.('head') || avatar.humanoid.getRawBoneNode?.('head'));
    if (hb) { const p = new THREE.Vector3(); hb.getWorldPosition(p); if (p.y > 0.5) headY = p.y; }
  } catch {}
  pivot.position.y = headY; avatar.scene.position.y = -headY; // pivot origin = head
  camera.position.set(0, headY - 0.02, 0.82);
  camera.lookAt(0, headY - 0.06, 0);

  // ---- natural rest pose ----
  // VRMs load in a T/A-pose (arms straight out). Pose the arm bones DOWN into a
  // relaxed rest pose, given a subtle idle sway in the loop so the body reads as
  // alive (like the face) rather than frozen. (left arm uses -z / right arm +z to
  // lower; flip the signs if a particular model raises its arms instead.)
  const H = avatar.humanoid;
  const bone = (n) => (H && H.getNormalizedBoneNode ? H.getNormalizedBoneNode(n) : null);
  const lUA = bone('leftUpperArm'), rUA = bone('rightUpperArm');
  const lLA = bone('leftLowerArm'), rLA = bone('rightLowerArm');
  // VRM 0.x rigs (the VRoid samples) are mirrored vs the VRM 1.0 normalized
  // convention once `rotateVRM0` faces them forward, so the arm-roll that
  // LOWERS arms on Mira (VRM 1.0) RAISES them on 0.x. Flip the roll sign for
  // 0.x so every avatar rests with arms down. (Mira → metaVersion '1', arms
  // already ok; VROID samples → '0', previously stuck hands-up.)
  const isVRM0 = !!(avatar.meta && (avatar.meta.metaVersion === '0' || avatar.meta.metaVersion === 0));
  const armRollSign = isVRM0 ? -1 : 1;

  // ---- mouse / touch drag to rotate ----
  const dom = renderer.domElement;
  let dragYaw = 0, dragPitch = 0, dragging = false, lastX = 0, lastY = 0;
  const onDown = (e) => { dragging = true; lastX = e.clientX; lastY = e.clientY; dom.style.cursor = 'grabbing'; try { dom.setPointerCapture(e.pointerId); } catch {} };
  const onMove = (e) => { if (!dragging) return; dragYaw += (e.clientX - lastX) * 0.011; dragPitch = Math.max(-0.4, Math.min(0.4, dragPitch + (e.clientY - lastY) * 0.006)); lastX = e.clientX; lastY = e.clientY; };
  const onUp = (e) => { dragging = false; dom.style.cursor = 'grab'; try { dom.releasePointerCapture(e.pointerId); } catch {} };
  dom.addEventListener('pointerdown', onDown);
  dom.addEventListener('pointermove', onMove);
  dom.addEventListener('pointerup', onUp);
  dom.addEventListener('pointercancel', onUp);

  let analyser = null, manual = 0, level = 0, raf = 0, dead = false;
  let blinkPhase = -1, nextBlink = performance.now() + 1200 + Math.random() * 2500;
  const clock = new THREE.Clock();
  const mouth = makeMouth();

  function loop() {
    if (dead) return;
    const dt = Math.min(0.05, clock.getDelta()), now = performance.now(), t = clock.elapsedTime;
    level = analyser ? computeMouth(analyser, mouth) : manual;
    const em = avatar.expressionManager;
    if (em) {
      // Phoneme timeline (tier C) when one is queued, else spectral pseudo-visemes
      // (tier B); magnitude from the envelope (tier A). Five standard VRM vowels.
      const vis = timelineViseme(mouth, level) || (analyser ? blendVisemes(analyser, mouth, level) : { aa: level });
      em.setValue('aa', Math.min(0.85, vis.aa || 0));
      em.setValue('ih', Math.min(0.5, vis.ih || 0));
      em.setValue('ou', Math.min(0.5, vis.ou || 0));
      em.setValue('ee', Math.min(0.5, vis.ee || 0));
      em.setValue('oh', Math.min(0.6, vis.oh || 0));
      if (blinkPhase < 0 && now > nextBlink) blinkPhase = 0;
      if (blinkPhase >= 0) {
        blinkPhase += dt * 6.5;
        em.setValue('blink', blinkPhase < 1 ? Math.sin(blinkPhase * Math.PI) : 0);
        if (blinkPhase >= 1) { blinkPhase = -1; nextBlink = now + 2000 + Math.random() * 4000; }
      }
    }
    // relaxed arms with a gentle idle sway (set every frame — humanoid.update
    // reads the normalized bones we pose here).
    const armSway = Math.sin(t * 0.8) * 0.03;
    if (lUA) lUA.rotation.set(0, 0, armRollSign * (-1.25 + armSway));
    if (rUA) rUA.rotation.set(0, 0, armRollSign * (1.25 - armSway));
    if (lLA) lLA.rotation.set(0, armRollSign * -0.12, armRollSign * -0.18);
    if (rLA) rLA.rotation.set(0, armRollSign * 0.12, armRollSign * 0.18);
    // drag rotation + gentle idle sway (idle pauses while the user is dragging)
    pivot.rotation.y = dragYaw + (dragging ? 0 : Math.sin(t * 0.5) * 0.04);
    pivot.rotation.x = dragPitch;
    avatar.scene.position.y = -headY + Math.sin(t * 1.3) * 0.004; // breathing
    avatar.update(dt);
    renderer.render(scene, camera);
    raf = requestAnimationFrame(loop);
  }
  raf = requestAnimationFrame(loop);
  const onResize = () => { const ww = container.clientWidth || 260, hh = container.clientHeight || 260; renderer.setSize(ww, hh); camera.aspect = ww / hh; camera.updateProjectionMatrix(); };
  window.addEventListener('resize', onResize);

  return {
    setState() {}, // VRM mood/emotion could map here later
    setAnalyser(node) { analyser = node || null; },
    setLevel(v) { manual = Math.max(0, Math.min(1, v || 0)); },
    // Phoneme-accurate lip-sync: the widget pushes each TTS chunk's phoneme
    // sequence + duration; the loop steps shapes through `timelineViseme`.
    speak(ev) { if (ev && ev.phonemes != null) mouth.tl.push({ phonemes: String(ev.phonemes), durationMs: ev.durationMs || 300 }); },
    setAvatar() {}, // swap needs a reload; widget recreates with a new opts.avatarUrl
    destroy() {
      dead = true; cancelAnimationFrame(raf); window.removeEventListener('resize', onResize);
      dom.removeEventListener('pointerdown', onDown); dom.removeEventListener('pointermove', onMove);
      dom.removeEventListener('pointerup', onUp); dom.removeEventListener('pointercancel', onUp);
      try { VRMUtils.deepDispose?.(avatar.scene); renderer.dispose(); } catch {}
    },
  };
}

// The orb wants a canvas inside the container (createVoiceOrb takes a canvas).
function makeOrb(container, opts) {
  container.innerHTML = '';
  const canvas = document.createElement('canvas');
  canvas.style.width = '100%'; canvas.style.height = '100%'; canvas.style.display = 'block';
  container.appendChild(canvas);
  return createVoiceOrb(canvas, opts || {});
}

/**
 * Ambient BACKGROUND halo — a soft, full-bleed radial glow that breathes gently
 * and blooms with its analyser level. Intended to sit BEHIND the avatar and be
 * driven by the *mic* (so the user sees their own voice react) while the avatar
 * itself reacts only to the agent's audio. Shares the common visualizer
 * interface (setState / setAnalyser / setLevel / destroy).
 */
export function createBgHalo(container, opts = {}) {
  const canvas = document.createElement('canvas');
  canvas.style.cssText = 'width:100%;height:100%;display:block';
  container.innerHTML = ''; container.appendChild(canvas);
  const ctx = canvas.getContext('2d');
  let analyser = null, freq = null, manual = 0, level = 0, t = 0, raf = 0, dead = false;
  let hue = 210, hueTarget = 210;
  const HUE = { idle: 210, connecting: 205, listening: 150, thinking: 270, speaking: 320, error: 0 };
  function size() {
    const r = canvas.getBoundingClientRect(), dpr = Math.min(2, devicePixelRatio || 1);
    canvas.width = Math.max(1, Math.round((r.width || 260) * dpr));
    canvas.height = Math.max(1, Math.round((r.height || 260) * dpr));
  }
  size();
  function readLevel() {
    if (analyser) {
      if (!freq || freq.length !== analyser.frequencyBinCount) freq = new Uint8Array(analyser.frequencyBinCount);
      analyser.getByteFrequencyData(freq);
      let s = 0; const n = Math.min(freq.length, 48); for (let i = 0; i < n; i++) s += freq[i];
      return Math.min(1, s / n / 110);
    }
    return manual;
  }
  let last = performance.now();
  function frame(now) {
    if (dead) return;
    const dt = Math.min(0.05, (now - last) / 1000); last = now; t += dt;
    const lv = readLevel(); level = lv > level ? lerp(level, lv, 0.5) : lerp(level, lv, 0.06);
    hue = lerp(hue, hueTarget, 0.04);
    const w = canvas.width, h = canvas.height; ctx.clearRect(0, 0, w, h);
    const cx = w / 2, cy = h * 0.46, base = Math.min(w, h) * 0.5;
    const R = base * (0.72 + 0.12 * Math.sin(t * 0.8) + level * 0.55);
    const a = 0.08 + level * 0.5;
    const g = ctx.createRadialGradient(cx, cy, R * 0.08, cx, cy, R);
    g.addColorStop(0, `hsla(${hue},92%,64%,${a})`);
    g.addColorStop(0.5, `hsla(${(hue + 45) % 360},88%,56%,${a * 0.45})`);
    g.addColorStop(1, 'hsla(0,0%,0%,0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
    raf = requestAnimationFrame(frame);
  }
  raf = requestAnimationFrame(frame);
  const onResize = size; window.addEventListener('resize', onResize);
  return {
    setState(s) { hueTarget = HUE[s] ?? 210; },
    setAnalyser(node) { analyser = node || null; if (!node) freq = null; },
    setLevel(v) { manual = Math.max(0, Math.min(1, v || 0)); },
    setAvatar() {},
    destroy() { dead = true; cancelAnimationFrame(raf); window.removeEventListener('resize', onResize); },
  };
}

// ---- registry --------------------------------------------------------------
export const VOICE_AVATARS = [
  // `avatarCore` + `coreFraction`: render the agent's avatar as a circular core
  // sized to this effect's inner circle (orb / bars / pulse). aurora + face are
  // their own visuals — no avatar overlay.
  { id: 'orb',         label: 'Orb',     kind: '2d', avatarCore: true, coreFraction: 0.46, create: (c, o) => makeOrb(c, o) },
  { id: 'aurora',      label: 'Aurora',  kind: '2d', create: (c) => aurora(c) },
  { id: 'bars',        label: 'Bars',    kind: '2d', avatarCore: true, coreFraction: 0.30, create: (c) => bars(c) },
  { id: 'pulse',       label: 'Pulse',   kind: '2d', avatarCore: true, coreFraction: 0.40, create: (c) => pulse(c) },
  { id: 'face',        label: 'Face',    kind: '2d', create: (c) => face(c) },
  { id: 'blob3d',      label: '3D Blob',   kind: '3d', create: (c, o) => blob3d(c, o) },
  { id: 'vrm',         label: '3D Avatar', kind: '3d', create: (c, o) => vrm(c, o) },
];

const BY_ID = Object.fromEntries(VOICE_AVATARS.map((a) => [a.id, a]));

/**
 * Create a visualizer by id into `container`. Async-safe: 3D entries return a
 * Promise; we wrap so callers always get a synchronous handle that proxies once
 * the real one resolves, and falls back to the orb on any failure.
 */
export function createAvatar(id, container, opts = {}) {
  const entry = BY_ID[id] || BY_ID.orb;
  let real = null; const queue = [];
  const proxy = {
    setState: (s) => (real ? real.setState(s) : queue.push(['setState', s])),
    setAnalyser: (n) => (real ? real.setAnalyser(n) : queue.push(['setAnalyser', n])),
    setLevel: (v) => (real ? real.setLevel(v) : queue.push(['setLevel', v])),
    // For avatar-core faces (orb/bars/pulse), setAvatar(url) (re)mounts the
    // agent-avatar core overlay. 3D faces proxy to the renderer (VRM swap);
    // aurora/face ignore it.
    setAvatar: (u) => {
      if (entry.avatarCore) { if (typeof u === 'string' && u) mountAvatarCore(container, u, entry.coreFraction); return; }
      if (entry.kind === '2d') return;
      return real ? (real.setAvatar && real.setAvatar(u)) : queue.push(['setAvatar', u]);
    },
    speak: (a) => (real ? (real.speak && real.speak(a)) : queue.push(['speak', a])),
    destroy: () => (real ? real.destroy() : (real = { destroy() {} })),
  };
  // The 2D/abstract faces (orb / aurora / bars / pulse) can carry the agent's
  // avatar as a circular centerpiece, with the effect animating around it. The
  // 3D faces (blob3d / vrm) ARE the avatar, so they skip it.
  const wantsCore = entry.avatarCore && !!opts.image;
  Promise.resolve()
    .then(() => entry.create(container, opts))
    .then((inst) => { real = inst; for (const [m, a] of queue) inst[m] && inst[m](a); if (wantsCore) mountAvatarCore(container, opts.image, entry.coreFraction); })
    .catch((err) => {
      console.warn(`[voice-avatars] "${id}" failed, falling back to orb:`, err?.message || err);
      real = makeOrb(container, opts); for (const [m, a] of queue) real[m] && real[m](a);
      if (opts.image) mountAvatarCore(container, opts.image, BY_ID.orb.coreFraction);
    });
  return proxy;
}

/**
 * Overlay the agent's avatar as a circular core inside a 2D visualizer's
 * container (the effect animates around it). DOM overlay so it works uniformly
 * across orb / bars / pulse without each renderer knowing about it. Degrades
 * silently if the image fails to load.
 */
function mountAvatarCore(container, imageUrl, fraction) {
  if (!imageUrl) return;
  // One core at a time (setAvatar may be called again on reconnect / swap).
  const existing = container.querySelector('img[data-avatar-core]');
  if (existing) { if (existing._ro) try { existing._ro.disconnect(); } catch {} existing.remove(); }
  try {
    if (getComputedStyle(container).position === 'static') container.style.position = 'relative';
  } catch { /* SSR / detached — ignore */ }
  const f = fraction || 0.42;
  const img = document.createElement('img');
  img.alt = '';
  img.decoding = 'async';
  img.dataset.avatarCore = '1';
  img.style.cssText =
    'position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);' +
    'border-radius:50%;object-fit:cover;pointer-events:none;z-index:2;' +
    'box-shadow:0 0 0 2px rgba(255,255,255,0.18),0 6px 24px rgba(0,0,0,0.35);' +
    'opacity:0;transition:opacity 0.4s ease';
  // Size to the effect's INNER circle = a fraction of the container's SMALLER
  // side (so a wide/tall container still yields a correctly-scaled circle, not
  // an oversized one). Kept in sync on resize.
  const sizeIt = () => {
    const d = Math.round(Math.min(container.clientWidth || 0, container.clientHeight || 0) * f);
    if (d > 0) { img.style.width = d + 'px'; img.style.height = d + 'px'; }
  };
  sizeIt();
  img.onload = () => { img.style.opacity = '1'; };
  img.onerror = () => { if (img._ro) try { img._ro.disconnect(); } catch {} img.remove(); };
  img.src = imageUrl;
  container.appendChild(img);
  try { const ro = new ResizeObserver(sizeIt); ro.observe(container); img._ro = ro; } catch { /* no RO — fixed size */ }
}

/**
 * Render a compact avatar picker into `container`. Two stacked, horizontally
 * scrollable chip rows:
 *   1. the effect/face (Orb … 3D Avatar) — calls `onSelect(id)`, highlights `value`.
 *   2. a VRM character sub-row, shown ONLY while the '3D Avatar' effect is
 *      active — calls `onSelectVrm({id,label,url})`, highlights `vrmValue` (id).
 */
export function mountAvatarPicker(container, { value, onSelect, vrmValue, onSelectVrm } = {}) {
  container.innerHTML = '';
  container.style.cssText = 'display:flex;flex-direction:column;gap:.3em;align-items:center;width:100%';
  // Wrap to multiple lines instead of horizontal scroll — a single scrolling row
  // overflowed (clipped) both edges of the settings panel. flex-wrap keeps every
  // chip visible within the panel width.
  const rowCss = 'display:flex;gap:.3em;flex-wrap:wrap;justify-content:center;padding:.15em .1em;max-width:100%';
  const row1 = document.createElement('div'); row1.style.cssText = rowCss;
  const row2 = document.createElement('div'); row2.style.cssText = rowCss; // VRM characters
  container.append(row1, row2);

  const chipBase = 'font:inherit;font-size:.7em;font-weight:600;padding:.34em .82em;border-radius:999px;cursor:pointer;white-space:nowrap;color:inherit;transition:opacity .15s,background .15s,border-color .15s;border:1px solid ';
  const idle = chipBase + 'color-mix(in srgb,currentColor 14%,transparent);background:color-mix(in srgb,currentColor 4%,transparent);opacity:.6';
  const active = chipBase + 'color-mix(in srgb,currentColor 45%,transparent);background:color-mix(in srgb,currentColor 16%,transparent);opacity:1';

  let cur = value;
  const updateVrmRow = () => { row2.style.display = cur === 'vrm' ? 'flex' : 'none'; };

  const btns = {};
  for (const a of VOICE_AVATARS) {
    const b = document.createElement('button');
    b.textContent = a.label; b.dataset.id = a.id;
    b.style.cssText = a.id === value ? active : idle;
    b.addEventListener('click', () => {
      cur = a.id;
      Object.values(btns).forEach((x) => { x.style.cssText = idle; });
      b.style.cssText = active;
      updateVrmRow();
      onSelect && onSelect(a.id);
    });
    btns[a.id] = b; row1.appendChild(b);
  }

  const vbtns = {};
  for (const v of VRM_AVATARS) {
    const b = document.createElement('button');
    b.textContent = v.label; b.dataset.id = v.id;
    b.style.cssText = v.id === (vrmValue || VRM_AVATARS[0].id) ? active : idle;
    b.addEventListener('click', () => {
      Object.values(vbtns).forEach((x) => { x.style.cssText = idle; });
      b.style.cssText = active;
      onSelectVrm && onSelectVrm(v);
    });
    vbtns[v.id] = b; row2.appendChild(b);
  }
  updateVrmRow();

  return { set(id) { btns[id]?.click(); }, setVrm(id) { vbtns[id]?.click(); } };
}
