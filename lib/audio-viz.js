/**
 * Standalone audio bar-spectrum visualizer (Plan v3-03).
 *
 * Frequency-bar renderer matching the post audio player's look
 * (`components/post-media.tsx` drawSpectrogram): exponential frequency
 * mapping, rounded bars, smooth decay. Importable as an ES module from any
 * widget — no SDK dependency.
 *
 *   import { createBarVisualizer } from './audio-viz.js';
 *   const viz = createBarVisualizer(canvas, analyserNode, { color: '#2ecc71' });
 *   // ... later
 *   viz.stop();
 */

export function createBarVisualizer(canvas, analyser, opts = {}) {
  const ctx = canvas.getContext('2d');
  const barCount = opts.barCount ?? 28;
  const color = opts.color ?? '#2ecc71';
  const gap = opts.gap ?? 2;
  const freq = new Uint8Array(analyser.frequencyBinCount);
  const peaks = new Float32Array(barCount);
  let raf = 0;
  let stopped = false;

  function draw() {
    if (stopped) return;
    analyser.getByteFrequencyData(freq);

    const dpr = window.devicePixelRatio || 1;
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
      canvas.width = w * dpr;
      canvas.height = h * dpr;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const barWidth = (w - gap * (barCount - 1)) / barCount;
    for (let i = 0; i < barCount; i++) {
      // Exponential bin mapping concentrates detail in the vocal range,
      // matching post-media.tsx's `Math.pow(i / barCount, 1.5)`.
      const t = Math.pow(i / barCount, 1.5);
      const bin = Math.min(freq.length - 1, Math.floor(t * freq.length));
      const target = freq[bin] / 255;
      // Smooth decay so bars fall gently rather than flicker.
      peaks[i] = Math.max(target, peaks[i] * 0.86);
      const barH = Math.max(2, peaks[i] * h);
      const x = i * (barWidth + gap);
      const y = h - barH;
      ctx.fillStyle = color;
      const r = Math.min(barWidth / 2, 3);
      roundRect(ctx, x, y, barWidth, barH, r);
      ctx.fill();
    }
    raf = requestAnimationFrame(draw);
  }

  raf = requestAnimationFrame(draw);

  return {
    stop() {
      stopped = true;
      cancelAnimationFrame(raf);
    },
  };
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
