/**
 * voice-orb.js — the shared voice "halo orb" for all voice widgets.
 *
 * A single audio-reactive orb that replaces bar visualizers + 2D/3D faces:
 *   - a rotating conic-gradient RAINBOW HALO ring (the "halo")
 *   - a soft outer glow that pulses with audio amplitude
 *   - the agent's avatar (or a gradient core) breathing in the center
 *   - state-driven behaviour: idle · connecting · listening · thinking · speaking
 *
 * Pure Canvas2D — no WebGL, no CDN, no deps — so it's reliable everywhere and
 * importable from any sandboxed widget (served ACAO:* from /widgets/shared).
 * Inspired by ElevenLabs Orb / voiceorb / Codrops audio-visualizer patterns.
 *
 *   import { createVoiceOrb } from './voice-orb.js';
 *   const orb = createVoiceOrb(canvasEl, { avatarUrl, hueBase });
 *   orb.setState('listening');
 *   orb.setAnalyser(webAudioAnalyserNode);   // live amplitude from mic / output
 *   // or orb.setLevel(0..1) for manual amplitude
 *   orb.destroy();
 */

const STATE_TONE = {
  // hueShift biases the rainbow toward a mood; sat/light tune the core glow.
  idle:       { speed: 0.10, floor: 0.06, sat: 0.35, rainbow: 0.45 },
  connecting: { speed: 0.55, floor: 0.18, sat: 0.6,  rainbow: 0.6  },
  listening:  { speed: 0.22, floor: 0.10, sat: 0.9,  rainbow: 0.7, accent: 150 }, // green-ish
  thinking:   { speed: 0.9,  floor: 0.30, sat: 0.8,  rainbow: 0.85 },
  speaking:   { speed: 0.4,  floor: 0.14, sat: 1.0,  rainbow: 1.0 },
};

export function createVoiceOrb(canvas, opts = {}) {
  const ctx = canvas.getContext('2d');
  let analyser = null;
  let freq = null;
  let manualLevel = 0;
  let level = 0;          // smoothed amplitude 0..1
  let angle = 0;          // halo rotation
  let state = 'idle';
  let raf = 0;
  let stopped = false;
  let avatar = null;

  if (opts.avatarUrl) {
    avatar = new Image();
    avatar.crossOrigin = 'anonymous';
    avatar.onerror = () => { avatar = null; };
    avatar.src = opts.avatarUrl;
  }

  function readLevel() {
    if (analyser) {
      if (!freq || freq.length !== analyser.frequencyBinCount) {
        freq = new Uint8Array(analyser.frequencyBinCount);
      }
      analyser.getByteFrequencyData(freq);
      let sum = 0;
      for (let i = 0; i < freq.length; i++) sum += freq[i];
      return Math.min(1, sum / freq.length / 96);
    }
    return manualLevel;
  }

  function draw(t) {
    if (stopped) return;
    const tone = STATE_TONE[state] || STATE_TONE.idle;
    const target = Math.max(tone.floor, readLevel());
    // Asymmetric smoothing: snappy attack, gentle decay.
    level += (target - level) * (target > level ? 0.35 : 0.08);
    angle += tone.speed * 0.02;

    const dpr = window.devicePixelRatio || 1;
    const w = canvas.clientWidth || 240;
    const h = canvas.clientHeight || 240;
    if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
      canvas.width = w * dpr; canvas.height = h * dpr;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const cx = w / 2, cy = h / 2;
    // Draw the orb at ~20% of the canvas so it sits centered with padding around it
    // (not edge-to-edge) and the ring + glow + shadow stay well inside the canvas —
    // so nothing is clipped by the viewport even at peak amplitude.
    const base = Math.min(Math.min(w, h) * 0.20, 110);
    const pulse = base * (1 + level * 0.28);

    // 1) Outer glow — soft radial, alpha tracks amplitude. Cap the outer radius to
    // the inscribed circle so the glow fully fades to transparent BEFORE the square
    // canvas edge; otherwise (high amplitude) the corners keep glow alpha and the
    // orb looks box-bounded.
    const glowOuter = Math.min(pulse * 2.4, Math.min(w, h) * 0.46);
    const glow = ctx.createRadialGradient(cx, cy, pulse * 0.4, cx, cy, glowOuter);
    const accent = tone.accent;
    const glowHue = accent ?? ((angle * 40) % 360);
    glow.addColorStop(0, `hsla(${glowHue}, 90%, 60%, ${0.22 + level * 0.5})`);
    glow.addColorStop(1, 'hsla(0,0%,0%,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, w, h);

    // 2) Rainbow halo ring — conic gradient, rotating, thickness ∝ amplitude.
    const ringR = pulse * 1.35;
    const ringW = Math.max(3, base * (0.10 + level * 0.22));
    let ring;
    if (typeof ctx.createConicGradient === 'function') {
      ring = ctx.createConicGradient(angle, cx, cy);
      const mix = tone.rainbow; // 0 = mono accent, 1 = full spectrum
      for (let i = 0; i <= 6; i++) {
        const hue = accent != null
          ? accent + (i / 6) * 80 * mix - 40 * mix
          : (i / 6) * 360;
        ring.addColorStop(i / 6, `hsla(${hue}, ${Math.round(tone.sat * 100)}%, 62%, 0.95)`);
      }
    } else {
      ring = `hsla(${glowHue}, ${Math.round(tone.sat * 100)}%, 62%, 0.9)`;
    }
    ctx.beginPath();
    ctx.arc(cx, cy, ringR, 0, Math.PI * 2);
    ctx.lineWidth = ringW;
    ctx.strokeStyle = ring;
    ctx.shadowColor = `hsla(${glowHue}, 90%, 60%, 0.9)`;
    // Bound the blur to the orb size so the ring's halo never spills past the canvas.
    ctx.shadowBlur = Math.min(18 + level * 40, base * 0.45);
    ctx.stroke();
    ctx.shadowBlur = 0;

    // 3) Core — agent avatar clipped to a circle, breathing; gradient fallback.
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, pulse, 0, Math.PI * 2);
    ctx.closePath();
    ctx.clip();
    if (avatar && avatar.complete && avatar.naturalWidth) {
      const d = pulse * 2;
      ctx.drawImage(avatar, cx - pulse, cy - pulse, d, d);
      // subtle tint so the avatar reads as part of the orb
      ctx.fillStyle = `hsla(${glowHue}, 80%, 55%, ${0.12 + level * 0.18})`;
      ctx.fillRect(cx - pulse, cy - pulse, d, d);
    } else {
      const core = ctx.createRadialGradient(cx - pulse * 0.3, cy - pulse * 0.3, pulse * 0.1, cx, cy, pulse);
      core.addColorStop(0, `hsla(${(glowHue + 30) % 360}, 95%, 72%, 0.95)`);
      core.addColorStop(1, `hsla(${glowHue}, 85%, 45%, 0.95)`);
      ctx.fillStyle = core;
      ctx.fillRect(cx - pulse, cy - pulse, pulse * 2, pulse * 2);
    }
    ctx.restore();

    // 4) Rim highlight for depth.
    ctx.beginPath();
    ctx.arc(cx, cy, pulse, 0, Math.PI * 2);
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = 'rgba(255,255,255,0.25)';
    ctx.stroke();

    raf = requestAnimationFrame(draw);
  }
  raf = requestAnimationFrame(draw);

  return {
    setState(s) { if (STATE_TONE[s]) state = s; },
    /** Drive amplitude from a live Web Audio AnalyserNode (mic or output). */
    setAnalyser(node) { analyser = node || null; if (!node) freq = null; },
    /** Manual amplitude 0..1 (when no analyser is wired). */
    setLevel(v) { manualLevel = Math.max(0, Math.min(1, v || 0)); },
    setAvatar(url) {
      if (!url) { avatar = null; return; }
      const img = new Image(); img.crossOrigin = 'anonymous';
      img.onload = () => { avatar = img; }; img.onerror = () => {};
      img.src = url;
    },
    destroy() { stopped = true; cancelAnimationFrame(raf); },
  };
}
