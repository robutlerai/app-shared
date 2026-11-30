/**
 * viseme-utils.js — Plan v3-03 standalone module.
 *
 * Lipsync helper: maps an audio source (an `AudioBuffer` or a
 * `MediaStream`) to a sequence of viseme events suitable for driving
 * a CSS-animated mouth avatar. "Viseme" = the visible mouth shape
 * that corresponds to a phoneme (e.g. AA for "father", E for "bed").
 *
 * No SDK dependency. ES module. Use from any widget, including
 * community widgets that have nothing to do with Plan 1:
 *
 *   import { audioToVisemes, applyVisemesToElement } from './viseme-utils.js';
 *
 * Public surface
 * --------------
 *   - VISEME_INVENTORY        — string[] of the 14 supported visemes
 *   - audioToVisemes(source, opts) — async iterable of viseme events
 *   - applyVisemesToElement(el, source, opts) — drives DOM attribute updates
 *
 * Approach: WebAudio `AnalyserNode` produces an FFT every ~25 ms;
 * spectral centroid + low-band energy + high-band energy map to a
 * coarse viseme. This is intentionally heuristic — for production
 * lipsync the host should run a forced-aligner (e.g.
 * `@huggingface/transformers` phoneme model). The heuristic exists
 * so widgets get *some* mouth animation without per-widget model
 * downloads.
 *
 * The viseme inventory tracks the 14-viseme set documented by
 * Disney's animation research paper (cf. plan brief). The mapping
 * function is exposed as `mapSpectrumToViseme` so tests can pin
 * known spectra to expected outputs.
 */

/** The 14-viseme inventory. Order is stable; tests pin against this. */
export const VISEME_INVENTORY = Object.freeze([
  'sil', // silence / closed mouth
  'PP',  // bilabials: p, b, m
  'FF',  // labiodentals: f, v
  'TH',  // dentals: th
  'DD',  // alveolars (stop): t, d, n
  'kk',  // velars: k, g
  'CH',  // post-alveolars: ch, j, sh
  'SS',  // sibilants: s, z
  'nn',  // alveolar nasal: n, l
  'RR',  // rhotic: r
  'aa',  // open: aa (father)
  'E',   // mid-front: e (bed)
  'I',   // close-front: i (sit)
  'O',   // mid-back rounded: o (boat)
]);

const SILENCE_THRESHOLD = 0.01;
const DEFAULT_FRAME_MS = 25;

/**
 * Map a single FFT frame to a viseme. Inputs are the magnitude
 * spectrum (Uint8Array from `AnalyserNode.getByteFrequencyData`) and
 * the sample rate. Pure function — safe to call from any context.
 */
export function mapSpectrumToViseme(spectrum, sampleRate) {
  const n = spectrum.length;
  if (n === 0) return { viseme: 'sil', weight: 0 };

  let sum = 0;
  let weightedSum = 0;
  let lowEnergy = 0;
  let midEnergy = 0;
  let highEnergy = 0;
  const nyquist = sampleRate / 2;
  const lowCut = Math.floor((300 / nyquist) * n);
  const midCut = Math.floor((2000 / nyquist) * n);

  for (let i = 0; i < n; i++) {
    const mag = spectrum[i] / 255;
    sum += mag;
    weightedSum += i * mag;
    if (i < lowCut) lowEnergy += mag;
    else if (i < midCut) midEnergy += mag;
    else highEnergy += mag;
  }

  const avg = sum / n;
  if (avg < SILENCE_THRESHOLD) return { viseme: 'sil', weight: 0 };

  // Spectral centroid (normalised 0..1) — proxy for vowel front/back.
  const centroid = sum > 0 ? weightedSum / (sum * n) : 0;

  // Heuristic mapping. Crude but stable: it returns a coherent viseme
  // for a given (centroid, low/mid/high split) tuple. See the test
  // matrix for the cases that pin this.
  let viseme = 'aa';
  if (highEnergy > lowEnergy * 1.5 && highEnergy > midEnergy) {
    // High-frequency dominant — sibilants / fricatives.
    if (centroid > 0.4) viseme = 'SS';
    else viseme = 'FF';
  } else if (centroid > 0.35) {
    // Mid-high centroid — close-front vowels.
    viseme = 'I';
  } else if (centroid > 0.22) {
    // Mid centroid — mid-front vowels.
    viseme = 'E';
  } else if (lowEnergy > midEnergy * 1.2) {
    // Low-dominant — rounded back vowels.
    viseme = 'O';
  } else if (lowEnergy > 0 && midEnergy < lowEnergy * 0.4) {
    // Transient low energy — bilabial stops.
    viseme = 'PP';
  } else {
    viseme = 'aa';
  }

  // Weight = clipped average energy (0..1) — drives CSS opacity / scale.
  const weight = Math.min(1, avg * 3);
  return { viseme, weight };
}

/**
 * Yield viseme events from an audio source. Returns an `AsyncIterable`
 * so the caller can `for await (const v of audioToVisemes(stream))`.
 *
 * @param {AudioBuffer|MediaStream} source
 * @param {{ frameMs?: number, fftSize?: number, ac?: AudioContext, signal?: AbortSignal }} [opts]
 */
export async function* audioToVisemes(source, opts = {}) {
  const frameMs = opts.frameMs ?? DEFAULT_FRAME_MS;
  const fftSize = opts.fftSize ?? 256;
  const AC = opts.ac ?? new (globalThis.AudioContext || globalThis.webkitAudioContext)();
  const analyser = AC.createAnalyser();
  analyser.fftSize = fftSize;
  analyser.smoothingTimeConstant = 0.4;
  const spectrum = new Uint8Array(analyser.frequencyBinCount);
  const sampleRate = AC.sampleRate;

  let node;
  let cleanup = () => {};

  if (typeof MediaStream !== 'undefined' && source instanceof MediaStream) {
    node = AC.createMediaStreamSource(source);
    node.connect(analyser);
    cleanup = () => {
      try { node.disconnect(); } catch { /* ignore */ }
    };
  } else if (source && typeof source.getChannelData === 'function') {
    // AudioBuffer path.
    const buf = AC.createBufferSource();
    buf.buffer = source;
    buf.connect(analyser);
    buf.start(0);
    node = buf;
    cleanup = () => {
      try { buf.stop(); } catch { /* ignore */ }
      try { buf.disconnect(); } catch { /* ignore */ }
    };
  } else {
    throw new TypeError('audioToVisemes: source must be an AudioBuffer or MediaStream');
  }

  const startMs = performance.now();
  const aborted = () => opts.signal?.aborted === true;
  try {
    while (!aborted()) {
      analyser.getByteFrequencyData(spectrum);
      const t = performance.now() - startMs;
      const { viseme, weight } = mapSpectrumToViseme(spectrum, sampleRate);
      yield { viseme, weight, startMs: t, endMs: t + frameMs };
      await new Promise((r) => setTimeout(r, frameMs));
    }
  } finally {
    cleanup();
  }
}

/**
 * Drive a DOM element's `data-viseme` / `data-viseme-weight`
 * attributes from an audio source. CSS targets these to morph an
 * avatar (e.g. `[data-viseme="aa"] .mouth { transform: scaleY(1.4); }`).
 *
 * Returns an AbortController so the caller can stop the pump.
 *
 * @param {HTMLElement} element
 * @param {AudioBuffer|MediaStream} source
 * @param {{ frameMs?: number, fftSize?: number, ac?: AudioContext }} [opts]
 */
export function applyVisemesToElement(element, source, opts = {}) {
  if (!(element instanceof HTMLElement) && !(element instanceof SVGElement)) {
    throw new TypeError('applyVisemesToElement: element must be HTMLElement or SVGElement');
  }
  const ac = new AbortController();
  (async () => {
    try {
      for await (const ev of audioToVisemes(source, { ...opts, signal: ac.signal })) {
        if (ac.signal.aborted) break;
        element.setAttribute('data-viseme', ev.viseme);
        element.setAttribute('data-viseme-weight', ev.weight.toFixed(2));
      }
    } catch (err) {
      // Don't crash the host widget on transient audio errors — log
      // and let the element fall back to the `sil` viseme.
      console.warn('[viseme-utils] applyVisemesToElement aborted:', err);
      element.setAttribute('data-viseme', 'sil');
      element.setAttribute('data-viseme-weight', '0');
    }
  })();
  return ac;
}
