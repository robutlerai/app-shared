/**
 * design-tokens.js: the token substrate for the video apps (video-editor and
 * its video-3d fork), built from the agent motion design reference under
 * docs/internal/architecture. Colour ramps from one seed, the type scale with
 * its derived tracking and leading, the spacing and grid tables, the duration
 * tokens and the distance law.
 *
 * Why it exists as a pure module: the reference's own critique (section 0 and
 * section 4) found there is no OKLCH, gamut mapping, APCA or WCAG code anywhere
 * in the repo, colours are #rrggbb regexes throughout, and both forks would
 * otherwise carry byte-copied handlers that drift (the wheel incident of
 * 2026-09-03 was exactly that). No DOM, no imports, so vitest runs the code
 * that ships rather than a transcription of it. Both apps import this from a
 * single pin; bump the pin at every import site when it changes.
 *
 * Everything the palette side does is contrast by construction: "is this
 * readable" becomes "is the Lc at least 60", checked, not trusted, and the
 * result reports what it had to correct so a blind agent can see the palette
 * was nudged.
 *
 * Inputs arrive from agents and app code that are untrusted (apps run in user
 * space), so every entry point validates and rejects rather than coercing a
 * garbage seed into a garbage ramp.
 */

/**
 * @typedef {[number, number, number]} Triple
 * @typedef {{ L: number, C: number, H: number }} Oklch
 * @typedef {{ L: number, C: number, H: number, clamped: boolean }} ClampedOklch
 * @typedef {{ L: number, C: number, H: number, cTarget: number, clamped: boolean }} RampStep
 * @typedef {'dark' | 'light'} Mode
 * @typedef {{ mode?: Mode }} RampOptions
 * @typedef {{ mode?: Mode, accent2?: string | null }} PaletteOptions
 * @typedef {{ pair: string, role: string, metric: 'apca' | 'wcag', value: number, min: number, pass: boolean, nudges: number }} ContrastCheck
 * @typedef {{ ramp: string, step: number, role: string, from: string, to: string, fromL: number, toL: number, metric: 'apca' | 'wcag', min: number, value: number, nudges: number, pass: boolean }} Correction
 * @typedef {{ kind?: 'move' | 'enter' | 'exit', areaRatio?: number, fromScale?: number, toScale?: number }} DurationOptions
 */

/* ------------------------------------------------------------------------ */
/* sRGB <-> linear <-> OKLab <-> OKLCH                                        */
/* ------------------------------------------------------------------------ */

const HEX6 = /^#?([0-9a-f]{6})$/i;
const HEX3 = /^#?([0-9a-f]{3})$/i;

/**
 * Parse `#rrggbb` or `#rgb` (the leading # optional, case-insensitive) into
 * channels in 0..1. Anything else throws: a seed that is not a colour cannot
 * become a ramp, and a silent fallback to black would produce a plausible
 * looking palette for a typo, which is worse than an error.
 * @param {string} hex
 * @returns {Triple}
 */
export function hexToRgb(hex) {
  if (typeof hex !== 'string') throw new TypeError('colour must be a #rrggbb string');
  const s = hex.trim();
  let m = HEX6.exec(s);
  let h;
  if (m) h = m[1];
  else {
    m = HEX3.exec(s);
    if (!m) throw new TypeError(`colour must be #rrggbb, got ${JSON.stringify(hex).slice(0, 24)}`);
    h = m[1].split('').map((c) => c + c).join('');
  }
  const n = parseInt(h, 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

/**
 * Channels in 0..1 (clamped, then rounded to 8 bits) to lower-case `#rrggbb`.
 * @param {ArrayLike<number>} rgb
 */
export function rgbToHex(rgb) {
  let out = '#';
  for (let i = 0; i < 3; i++) {
    const v = Math.round(Math.min(1, Math.max(0, +rgb[i] || 0)) * 255);
    out += (v < 16 ? '0' : '') + v.toString(16);
  }
  return out;
}

/** IEC 61966-2-1 transfer, the piecewise form (not the 2.2 approximation). */
export function srgbToLinear(c) {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}
export function linearToSrgb(c) {
  return c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
}

/**
 * Ottosson's OKLab, the 2021 corrected sRGB matrices. Chosen over HSL and
 * CIELAB because its lightness axis is what the contrast maths and the ramp
 * tables assume: equal steps in L read as equal steps to the eye, so a
 * lightness table produces an even ramp instead of the mid-tone bunching
 * CIELAB gives on blues.
 * @param {ArrayLike<number>} rgb
 * @returns {Triple}
 */
export function linearRgbToOklab(rgb) {
  const r = rgb[0];
  const g = rgb[1];
  const b = rgb[2];
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s,
  ];
}

/**
 * @param {ArrayLike<number>} lab
 * @returns {Triple}
 */
export function oklabToLinearRgb(lab) {
  const L = lab[0];
  const a = lab[1];
  const b = lab[2];
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.2914855480 * b;
  const l = l_ * l_ * l_;
  const m = m_ * m_ * m_;
  const s = s_ * s_ * s_;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s,
  ];
}

/**
 * Hue in degrees, normalised to [0, 360). An achromatic colour reports hue 0
 * and chroma 0: the matrices leave a and b at about 1e-8 for a grey, which is
 * enough for atan2 to invent a hue (white came back at 89.88 degrees, inside
 * the yellow torsion band). Cutting at 1e-6 is still three orders below what
 * 8-bit quantisation can show. A grey seed therefore tints its neutrals
 * toward hue 0, which is warm; callers wanting a cool grey pass a tinted seed.
 * @param {ArrayLike<number>} lab
 * @returns {Oklch}
 */
export function oklabToOklch(lab) {
  const L = lab[0];
  const a = lab[1];
  const b = lab[2];
  let C = Math.hypot(a, b);
  if (C < 1e-6) C = 0;
  let H = C === 0 ? 0 : (Math.atan2(b, a) * 180) / Math.PI;
  if (H < 0) H += 360;
  if (H >= 360) H -= 360;
  return { L, C, H };
}

/**
 * @param {Oklch} lch
 * @returns {Triple}
 */
export function oklchToOklab({ L, C, H }) {
  const rad = (H * Math.PI) / 180;
  return [L, C * Math.cos(rad), C * Math.sin(rad)];
}

/**
 * @param {Oklch} lch
 * @returns {Triple}
 */
export function oklchToLinearRgb(lch) {
  return oklabToLinearRgb(oklchToOklab(lch));
}

/**
 * @param {string} hex
 * @returns {Oklch}
 */
export function hexToOklch(hex) {
  return oklabToOklch(linearRgbToOklab(hexToRgb(hex).map(srgbToLinear)));
}

/**
 * OKLCH to hex WITHOUT gamut mapping: channels outside 0..1 are clipped per
 * channel by rgbToHex. Callers building ramps go through clampChroma first;
 * this is the last mile only.
 * @param {Oklch} lch
 */
export function oklchToHex(lch) {
  return rgbToHex(oklchToLinearRgb(lch).map(linearToSrgb));
}

/**
 * The gamut test tolerance sits at 1e-6 in LINEAR space: an 8-bit channel is
 * 1/255 = 0.0039 in sRGB, so this is far below what quantisation can see, and
 * a seed that came in as #rrggbb round-trips as in-gamut instead of being
 * "clamped" by floating point noise (which would report a spurious `clamped`
 * on step 9 of every ramp).
 */
const GAMUT_EPS = 1e-6;

/** @param {Oklch} lch */
export function inGamut(lch) {
  const rgb = oklchToLinearRgb(lch);
  for (let i = 0; i < 3; i++) {
    const v = rgb[i];
    if (!(v >= -GAMUT_EPS && v <= 1 + GAMUT_EPS)) return false;
  }
  return true;
}

/**
 * Gamut mapping by chroma reduction at constant L and H: bisect C down until
 * the colour is representable. Reducing chroma (rather than clipping channels)
 * is what keeps a ramp's lightness ladder intact; channel clipping shifts
 * both L and H and produces the flat spots the ramp exists to avoid. 32
 * bisection rounds resolve C to under 1e-9 of the input.
 * @param {Oklch} lch
 * @returns {ClampedOklch}
 */
export function clampChroma(lch) {
  const L = Math.min(1, Math.max(0, +lch.L || 0));
  const H = +lch.H || 0;
  const C = Math.max(0, +lch.C || 0);
  if (L <= 0) return { L: 0, C: 0, H, clamped: C > 0 };
  if (L >= 1) return { L: 1, C: 0, H, clamped: C > 0 };
  if (inGamut({ L, C, H })) return { L, C, H, clamped: false };
  let lo = 0;
  let hi = C;
  for (let i = 0; i < 32; i++) {
    const mid = (lo + hi) / 2;
    if (inGamut({ L, C: mid, H })) lo = mid; else hi = mid;
  }
  return { L, C: lo, H, clamped: true };
}

/**
 * Largest sRGB-representable chroma at this L and H (sRGB never exceeds 0.4).
 * @param {number} L
 * @param {number} H
 */
export function maxChroma(L, H) {
  return clampChroma({ L, C: 0.5, H }).C;
}

/* ------------------------------------------------------------------------ */
/* Contrast: APCA Lc and WCAG 2 ratio                                        */
/* ------------------------------------------------------------------------ */

/**
 * APCA (SAPC-4g, the 0.1.9 constants). Polarity matters: light text on a dark
 * ground reports NEGATIVE Lc, so callers threshold on the absolute value. The
 * luminance here uses the plain 2.4 power APCA specifies, not the sRGB
 * piecewise curve, on purpose: mixing the two moves black-on-white by about
 * half an Lc, and the thresholds in the reference were set on APCA's own Y.
 */
const APCA = {
  rco: 0.2126729, gco: 0.7151522, bco: 0.0721750, trc: 2.4,
  blkThrs: 0.022, blkClmp: 1.414,
  sclBoW: 1.14, sclWoB: 1.14,
  loBoWoffset: 0.027, loWoBoffset: 0.027,
  loClip: 0.1, deltaYmin: 0.0005,
  normBG: 0.56, normTXT: 0.57, revTXT: 0.62, revBG: 0.65,
};

/** @param {string} hex */
export function apcaY(hex) {
  const [r, g, b] = hexToRgb(hex);
  return APCA.rco * Math.pow(r, APCA.trc) + APCA.gco * Math.pow(g, APCA.trc) + APCA.bco * Math.pow(b, APCA.trc);
}

/**
 * @param {string} textHex
 * @param {string} bgHex
 */
export function apcaLc(textHex, bgHex) {
  const soft = (y) => (y > APCA.blkThrs ? y : y + Math.pow(APCA.blkThrs - y, APCA.blkClmp));
  const yTxt = soft(apcaY(textHex));
  const yBg = soft(apcaY(bgHex));
  if (Math.abs(yBg - yTxt) < APCA.deltaYmin) return 0;
  let sapc;
  if (yBg > yTxt) {
    sapc = (Math.pow(yBg, APCA.normBG) - Math.pow(yTxt, APCA.normTXT)) * APCA.sclBoW;
    return sapc < APCA.loClip ? 0 : (sapc - APCA.loBoWoffset) * 100;
  }
  sapc = (Math.pow(yBg, APCA.revBG) - Math.pow(yTxt, APCA.revTXT)) * APCA.sclWoB;
  return sapc > -APCA.loClip ? 0 : (sapc + APCA.loWoBoffset) * 100;
}

/**
 * WCAG 2.x relative luminance (piecewise sRGB, Rec. 709 weights).
 * @param {string} hex
 */
export function relativeLuminance(hex) {
  const [r, g, b] = hexToRgb(hex).map(srgbToLinear);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/**
 * WCAG 2.x contrast ratio, order-independent, 1..21.
 * @param {string} aHex
 * @param {string} bHex
 */
export function wcagRatio(aHex, bHex) {
  const a = relativeLuminance(aHex);
  const b = relativeLuminance(bHex);
  const hi = Math.max(a, b);
  const lo = Math.min(a, b);
  return (hi + 0.05) / (lo + 0.05);
}

/* ------------------------------------------------------------------------ */
/* Ramps                                                                     */
/* ------------------------------------------------------------------------ */

/** Reference 4.1 step 2. Index 0 is step 1. */
export const LIGHTNESS = Object.freeze({
  dark: Object.freeze([0.15, 0.18, 0.22, 0.26, 0.30, 0.35, 0.42, 0.52, 0.62, 0.68, 0.78, 0.94]),
  light: Object.freeze([0.99, 0.97, 0.94, 0.91, 0.87, 0.82, 0.75, 0.66, 0.58, 0.53, 0.45, 0.24]),
});

export const RAMP_STEPS = 12;
/** The accent step: the chroma bell peaks here and the roles read accent from it. */
export const ACCENT_STEP = 9;
/** How far (in L) a seed may sit from step 9 and still be pulled onto it. */
export const ANCHOR_WINDOW = 0.08;
export const CHROMA_BELL_WIDTH = 3.2;
/**
 * Hue torsion: the TOTAL hue arc across the twelve steps, in degrees. 15
 * generally, more in the yellow band (a yellow that darkens without turning
 * toward orange goes olive). The reference's formula divides T by three
 * steps, which made a 12-step ramp sweep 11 * T / 3, 165 degrees for its 45
 * degree yellow value: amber ramps ran through plum and maroon and a card
 * built from three steps of one generated ramp tripped the design lint's own
 * one-hue-family rule (review, 2026-09-04). Here T is the arc the name says,
 * divided by the ramp span, and HUE_ARC_MAX_DEG clamps it so no generated
 * ramp can hold two steps further apart in hue than the lint's family band.
 */
export const TORSION_DEG = 15;
export const TORSION_YELLOW_DEG = 30;
export const YELLOW_BAND = Object.freeze([60, 110]);
/**
 * The widest hue arc a ramp may span. Equal to the design lint's
 * HUE_FAMILY_DEG (two saturated fills within this many degrees are one hue
 * family); the critique suite pins the two constants to each other, since
 * this module imports nothing.
 */
export const HUE_ARC_MAX_DEG = 30;
/** Neutral tint: chroma = NEUTRAL_CHROMA_BASE + NEUTRAL_CHROMA_GAIN * Cmax. */
export const NEUTRAL_CHROMA_BASE = 0.012;
export const NEUTRAL_CHROMA_GAIN = 0.03;

/** @type {Mode[]} */
const MODES = ['dark', 'light'];

/**
 * @param {RampOptions | PaletteOptions | undefined} opts
 * @returns {Mode}
 */
function readMode(opts) {
  const mode = opts && opts.mode !== undefined ? opts.mode : 'dark';
  if (!MODES.includes(mode)) throw new RangeError(`mode must be 'dark' or 'light', got ${JSON.stringify(mode).slice(0, 24)}`);
  return mode;
}

/**
 * @param {number} step
 * @param {number} [peak]
 */
export function chromaBell(step, peak = ACCENT_STEP) {
  const x = (step - peak) / CHROMA_BELL_WIDTH;
  return Math.exp(-x * x);
}

/** The total hue arc for a seed hue, clamped to the one-hue-family band. @param {number} hue */
export function torsionFor(hue) {
  const t = hue >= YELLOW_BAND[0] && hue <= YELLOW_BAND[1] ? TORSION_YELLOW_DEG : TORSION_DEG;
  return Math.min(HUE_ARC_MAX_DEG, t);
}

/**
 * The lightness table for one palette, anchored on the seed (reference 4.1
 * step 2). Two cases:
 *
 *  - Seed L within ANCHOR_WINDOW of step 9: the table moves so step 9 IS the
 *    seed's lightness. The reference says "shift the whole table", but a rigid
 *    shift pushes the light table's top three steps past white (0.99 + 0.08)
 *    and a clamp would collapse them into one value, which is a flat spot,
 *    the very tell the ramp exists to avoid. So the shift is full at step 9
 *    and tapers linearly to zero at steps 1 and 12: the seed lands exactly on
 *    the accent, and the ground and text extremes that the contrast checks
 *    were tuned on stay where the table put them. Worst case (0.08 either
 *    way, both tables) every step stays strictly monotonic.
 *
 *  - Otherwise the seed anchors at the step nearest its lightness and the
 *    table is kept as printed. The seed is NOT dragged to the middle: a navy
 *    brand becomes a tinted ground with a brighter blue accent, and a pastel
 *    brand keeps its accent at step 9 with the pastel further up. Which step
 *    the seed anchored to is reported so a caller can say where the brand
 *    colour lives.
 * @param {Mode} mode
 * @param {number} seedL
 * @returns {{ table: number[], anchorStep: number, shift: number }}
 */
export function anchorLightness(mode, seedL) {
  const base = LIGHTNESS[mode];
  const d = seedL - base[ACCENT_STEP - 1];
  // 1e-9 slack: a seed exactly 0.08 from step 9 computes as 0.08000000000000007
  // and would fall out of its own window.
  if (Math.abs(d) <= ANCHOR_WINDOW + 1e-9) {
    const table = base.map((v, idx) => {
      const step = idx + 1;
      const w = step <= ACCENT_STEP ? (step - 1) / (ACCENT_STEP - 1) : (RAMP_STEPS - step) / (RAMP_STEPS - ACCENT_STEP);
      return v + d * w;
    });
    return { table, anchorStep: ACCENT_STEP, shift: d };
  }
  let anchorStep = 1;
  let best = Infinity;
  for (let i = 0; i < base.length; i++) {
    const e = Math.abs(base[i] - seedL);
    if (e < best) { best = e; anchorStep = i + 1; }
  }
  return { table: base.slice(), anchorStep, shift: 0 };
}

function normHue(h) {
  let x = h % 360;
  if (x < 0) x += 360;
  return x;
}

/**
 * Build one twelve-step ramp record. `neutral: true` swaps the chroma bell for
 * the flat tint of reference step 5; everything else (lightness table, hue,
 * anchoring) is shared with the brand ramp so step i of both ramps sit at the
 * same lightness and a role can move between them without a jump.
 *
 * Chroma bell (step 3) and hue torsion (step 4), and where they centre:
 *
 *  - The bell peaks at step 9 whatever the anchor. The role table calls
 *    accent "the highest chroma step", and moving the peak to a far anchor
 *    (a navy seed at step 6) would leave the accent at a fifth of the seed's
 *    chroma, a grey-blue nobody would pick as a highlight.
 *  - The torsion centres on the ANCHOR, so the seed's own hue is exact where
 *    the seed lives and drifts away from it in both directions. The reference
 *    writes (i - 9) because that is the anchor in the common case. T is spread
 *    over the ramp SPAN (eleven intervals), so the arc from step 1 to step 12
 *    is T wherever the anchor sits, never more (see TORSION_DEG).
 *  - Direction: the reference's formula is written for the dark table, where
 *    a higher step is lighter, and its stated intent is "rotating toward
 *    orange as the ramp darkens". In light mode a higher step is darker, so
 *    the sign flips; without that a yellow seed in light mode would rotate
 *    toward green as it darkens, the opposite of the rule.
 *
 * Cmax is the seed's own chroma and each step is gamut-clamped at its own
 * lightness, so a saturated seed still fades cleanly at the ends instead of
 * pinning several steps to the gamut wall.
 * @param {Oklch} seed
 * @param {Mode} mode
 * @param {{ table: number[], anchorStep: number, shift: number }} anchored
 * @param {{ neutral?: boolean }} [flags]
 */
function buildRamp(seed, mode, anchored, { neutral = false } = {}) {
  const { table, anchorStep, shift } = anchored;
  const cmax = seed.C;
  const T = torsionFor(seed.H);
  const dir = mode === 'dark' ? 1 : -1;
  const neutralC = NEUTRAL_CHROMA_BASE + NEUTRAL_CHROMA_GAIN * cmax;
  /** @type {RampStep[]} */
  const oklch = [];
  /** @type {string[]} */
  const steps = [];
  for (let i = 0; i < RAMP_STEPS; i++) {
    const step = i + 1;
    const L = table[i];
    const H = neutral ? seed.H : normHue(seed.H + (dir * T * (step - anchorStep)) / (RAMP_STEPS - 1));
    const cTarget = neutral ? neutralC : cmax * chromaBell(step);
    const c = clampChroma({ L, C: cTarget, H });
    oklch.push({ L: c.L, C: c.C, H: c.H, cTarget, clamped: c.clamped });
    steps.push(oklchToHex(c));
  }
  return {
    mode,
    neutral,
    seed: { ...seed },
    anchorStep,
    shift,
    exact: !neutral && anchorStep === ACCENT_STEP,
    cmax,
    torsion: neutral ? 0 : dir * T,
    lightness: table,
    oklch,
    steps,
  };
}

/** @param {string} seedHex */
function seedOf(seedHex) {
  return hexToOklch(seedHex);
}

/**
 * Twelve `#rrggbb` steps of the brand ramp for a seed. For the full record
 * (per-step OKLCH, anchor step, shift, clamp flags) use rampOf.
 * @param {string} seedHex
 * @param {RampOptions} [opts]
 */
export function makeRamp(seedHex, opts) {
  return rampOf(seedHex, opts).steps;
}

/**
 * @param {string} seedHex
 * @param {RampOptions} [opts]
 */
export function rampOf(seedHex, opts) {
  const mode = readMode(opts);
  const seed = seedOf(seedHex);
  return buildRamp(seed, mode, anchorLightness(mode, seed.L));
}

/**
 * Twelve tinted neutrals for the seed (reference 4.1 step 5).
 * @param {string} seedHex
 * @param {RampOptions} [opts]
 */
export function makeNeutralRamp(seedHex, opts) {
  return neutralRampOf(seedHex, opts).steps;
}

/**
 * @param {string} seedHex
 * @param {RampOptions} [opts]
 */
export function neutralRampOf(seedHex, opts) {
  const mode = readMode(opts);
  const seed = seedOf(seedHex);
  return buildRamp(seed, mode, anchorLightness(mode, seed.L), { neutral: true });
}

/* ------------------------------------------------------------------------ */
/* Palette: roles + verification                                             */
/* ------------------------------------------------------------------------ */

/** Reference 4.1 role table. Values are [ramp, step]. */
export const ROLE_MAP = Object.freeze({
  bg: ['neutral', 1],
  surface: ['neutral', 2],
  'surface-raised': ['neutral', 3],
  'border-subtle': ['neutral', 6],
  border: ['neutral', 7],
  'text-muted': ['neutral', 10],
  'text-secondary': ['neutral', 11],
  'text-primary': ['neutral', 12],
  accent: ['brand', 9],
  'accent-hover': ['brand', 10],
  'accent-text': ['brand', 11],
});

/** Reference 4.1 step 6, in the order it lists them. */
export const CONTRAST_RULES = Object.freeze([
  Object.freeze({ role: 'text-primary', ramp: 'neutral', step: 12, metric: 'apca', min: 90 }),
  Object.freeze({ role: 'text-secondary', ramp: 'neutral', step: 11, metric: 'apca', min: 60 }),
  Object.freeze({ role: 'accent-text', ramp: 'brand', step: 11, metric: 'apca', min: 60 }),
  Object.freeze({ role: 'accent', ramp: 'brand', step: 9, metric: 'wcag', min: 3 }),
]);

export const ON_ACCENT_MIN_RATIO = 4.5;
export const NUDGE_L = 0.02;
/**
 * 20 nudges is 0.4 of the lightness axis. A step that has not passed by then
 * is not going to (the ground itself is the problem), and an unbounded loop
 * on a hostile seed is a hang in the app's command handler.
 */
export const MAX_NUDGES = 20;
/**
 * Nudge bounds. The ceiling is the light table's own top step: a lower one
 * (0.985 was tried) made "lighter" step BACKWARDS from 0.99 and stall. L 0.99
 * at tint chroma is not #ffffff, and 0.02 is not #000000, so the "never pure"
 * rules on bg and text-primary hold at both ends.
 */
const L_FLOOR = 0.02;
const L_CEIL = 0.99;

/**
 * One nudge of NUDGE_L in direction `dir`, clamped to the bounds; null when
 * the bound is already reached, so a loop cannot spin on a step that has no
 * room left (a capped value equal to or behind the current one).
 */
/**
 * @param {number} L
 * @param {number} dir
 */
function stepL(L, dir) {
  const next = Math.min(L_CEIL, Math.max(L_FLOOR, L + NUDGE_L * dir));
  if (dir > 0 ? next <= L : next >= L) return null;
  return next;
}

/**
 * @param {'apca' | 'wcag'} metric
 * @param {string} fgHex
 * @param {string} bgHex
 */
function measure(metric, fgHex, bgHex) {
  return metric === 'apca' ? Math.abs(apcaLc(fgHex, bgHex)) : wcagRatio(fgHex, bgHex);
}

/**
 * @param {ReturnType<typeof buildRamp>} ramp
 * @param {number} idx
 * @param {number} L
 */
function restep(ramp, idx, L) {
  const prev = ramp.oklch[idx];
  const c = clampChroma({ L, C: prev.cTarget, H: prev.H });
  ramp.oklch[idx] = { L: c.L, C: c.C, H: c.H, cTarget: prev.cTarget, clamped: c.clamped };
  ramp.steps[idx] = oklchToHex(c);
}

/**
 * Reference 4.1 step 6: verify, do not trust. Each rule is measured against
 * neutral.1 (the ground); on failure the FAILING step moves NUDGE_L in L
 * toward the passing side (lighter on a dark ground, darker on a light one),
 * keeping its hue and its bell chroma target (re-clamped at the new
 * lightness, so lightening a clamped blue regains chroma the gamut now
 * allows), then re-checks. The ground never moves: every other role is
 * measured against it, so nudging it would invalidate passed checks.
 *
 * Mutates the ramp records it is given and returns the checks plus a list of
 * every correction, so the caller can see the palette was adjusted rather
 * than trusting a green result.
 * @param {ReturnType<typeof buildRamp>} brand
 * @param {ReturnType<typeof buildRamp>} neutral
 * @param {Mode} mode
 * @returns {{ checks: ContrastCheck[], corrections: Correction[] }}
 */
export function verifyPalette(brand, neutral, mode) {
  if (!MODES.includes(mode)) throw new RangeError('verifyPalette: mode must be dark or light');
  const dir = mode === 'dark' ? 1 : -1;
  const ramps = { brand, neutral };
  const bg = () => neutral.steps[0];
  /** @type {ContrastCheck[]} */
  const checks = [];
  /** @type {Correction[]} */
  const corrections = [];
  for (const rule of CONTRAST_RULES) {
    const ramp = ramps[rule.ramp];
    const idx = rule.step - 1;
    const from = ramp.steps[idx];
    const fromL = ramp.oklch[idx].L;
    let value = measure(rule.metric, ramp.steps[idx], bg());
    let nudges = 0;
    while (value < rule.min && nudges < MAX_NUDGES) {
      const nextL = stepL(ramp.oklch[idx].L, dir);
      if (nextL === null) break;
      restep(ramp, idx, nextL);
      nudges++;
      value = measure(rule.metric, ramp.steps[idx], bg());
    }
    const pass = value >= rule.min;
    checks.push({
      pair: `${rule.ramp}.${rule.step}/neutral.1`,
      role: rule.role,
      metric: rule.metric,
      value: round(value, 2),
      min: rule.min,
      pass,
      nudges,
    });
    if (nudges > 0) {
      corrections.push({
        ramp: rule.ramp,
        step: rule.step,
        role: rule.role,
        from,
        to: ramp.steps[idx],
        fromL: round(fromL, 4),
        toL: round(ramp.oklch[idx].L, 4),
        metric: rule.metric,
        min: rule.min,
        value: round(value, 2),
        nudges,
        pass,
      });
    }
  }
  return { checks, corrections };
}

/**
 * on-accent: neutral.1 or neutral.12, whichever passes 4.5:1 against the
 * accent; when both pass the higher ratio wins.
 *
 * The reference's rule has no branch for neither passing, and in light mode
 * that is the common case, not the edge: an accent near L 0.6 sits close to
 * the WCAG crossover luminance (about Y 0.18), where near-white reaches 4.1
 * and the table's darkest neutral (L 0.24) reaches 3.9. Blue, amber and green
 * seeds all landed there. Rather than fail every light palette, on-accent is
 * DERIVED from the better candidate: its lightness moves away from the accent
 * in NUDGE_L steps (darker for the dark candidate, lighter for the light one)
 * until the ratio passes, and the move is reported as a correction with ramp
 * 'derived'. The accent itself never moves; it has just passed its own 3:1
 * check against the ground and is the brand colour.
 * @param {string} accentHex
 * @param {ReturnType<typeof buildRamp>} neutral
 * @returns {{ hex: string, step: number, check: ContrastCheck, correction: Correction | null }}
 */
export function pickOnAccent(accentHex, neutral) {
  const accentL = hexToOklch(accentHex).L;
  /** @param {number} idx */
  const attempt = (idx) => {
    let lch = neutral.oklch[idx];
    let hex = neutral.steps[idx];
    let value = wcagRatio(accentHex, hex);
    // Away from the accent in lightness. Step index says nothing about which
    // way that is: neutral.1 is the dark end in dark mode and the light end
    // in light mode.
    const dir = lch.L < accentL ? -1 : 1;
    let nudges = 0;
    while (value < ON_ACCENT_MIN_RATIO && nudges < MAX_NUDGES) {
      const nextL = stepL(lch.L, dir);
      if (nextL === null) break;
      const c = clampChroma({ L: nextL, C: lch.cTarget, H: lch.H });
      lch = { L: c.L, C: c.C, H: c.H, cTarget: lch.cTarget, clamped: c.clamped };
      hex = oklchToHex(c);
      nudges++;
      value = wcagRatio(accentHex, hex);
    }
    return { idx, hex, L: lch.L, value, nudges, pass: value >= ON_ACCENT_MIN_RATIO };
  };
  // Both extremes are tried because either can run out of room: the light
  // end has none in light mode (the table already starts at 0.99) and a red
  // accent never reaches 4.5:1 against black (its own luminance is too low)
  // while near-white gets there in two steps. Fewest nudges wins among the
  // passing candidates, so an untouched extreme beats a derived one; with no
  // passing candidate the higher ratio is returned and the check says so.
  const a = attempt(0);
  const b = attempt(RAMP_STEPS - 1);
  let pick;
  if (a.pass && b.pass) pick = a.nudges !== b.nudges ? (a.nudges < b.nudges ? a : b) : (a.value >= b.value ? a : b);
  else if (a.pass || b.pass) pick = a.pass ? a : b;
  else pick = a.value >= b.value ? a : b;
  /** @type {ContrastCheck} */
  const check = {
    pair: `on-accent/brand.${ACCENT_STEP}`,
    role: 'on-accent',
    metric: 'wcag',
    value: round(pick.value, 2),
    min: ON_ACCENT_MIN_RATIO,
    pass: pick.pass,
    nudges: pick.nudges,
  };
  /** @type {Correction | null} */
  const correction = pick.nudges > 0 ? {
    ramp: 'derived',
    step: pick.idx + 1,
    role: 'on-accent',
    from: neutral.steps[pick.idx],
    to: pick.hex,
    fromL: round(neutral.oklch[pick.idx].L, 4),
    toL: round(pick.L, 4),
    metric: 'wcag',
    min: ON_ACCENT_MIN_RATIO,
    value: round(pick.value, 2),
    nudges: pick.nudges,
    pass: pick.pass,
  } : null;
  return { hex: pick.hex, step: pick.idx + 1, check, correction };
}

/**
 * One brand colour in, the role map out (reference 4.1), resolved to hex,
 * verified, with the ramps it drew from and everything it had to correct.
 * `accent2` is an optional second seed for the minority complement; it gets
 * a ramp and no role (the roles are one hue family on purpose).
 * @param {string} seedHex
 * @param {PaletteOptions} [opts]
 */
export function makePalette(seedHex, opts) {
  const mode = readMode(opts);
  const seed = seedOf(seedHex);
  const anchored = anchorLightness(mode, seed.L);
  const brand = buildRamp(seed, mode, anchored);
  const neutral = buildRamp(seed, mode, anchored, { neutral: true });
  const { checks, corrections } = verifyPalette(brand, neutral, mode);
  /** @type {{ brand: string[], neutral: string[], accent2?: string[] }} */
  const ramps = { brand: brand.steps, neutral: neutral.steps };
  /** @type {{ brand: ReturnType<typeof buildRamp>, neutral: ReturnType<typeof buildRamp>, accent2?: ReturnType<typeof buildRamp> }} */
  const records = { brand, neutral };
  if (opts && opts.accent2 !== undefined && opts.accent2 !== null) {
    const seed2 = seedOf(opts.accent2);
    const a2 = buildRamp(seed2, mode, anchorLightness(mode, seed2.L));
    ramps.accent2 = a2.steps;
    records.accent2 = a2;
  }
  /** @type {Record<string, string>} */
  const roles = {};
  for (const [role, [ramp, step]] of Object.entries(ROLE_MAP)) roles[role] = ramps[/** @type {'brand' | 'neutral'} */ (ramp)][step - 1];
  const on = pickOnAccent(roles.accent, neutral);
  roles['on-accent'] = on.hex;
  checks.push(on.check);
  if (on.correction) corrections.push(on.correction);
  return {
    mode,
    seed: rgbToHex(hexToRgb(seedHex)),
    seedOklch: { L: round(seed.L, 4), C: round(seed.C, 4), H: round(seed.H, 2) },
    anchorStep: anchored.anchorStep,
    shift: round(anchored.shift, 4),
    roles,
    ramps,
    records,
    checks,
    corrections,
    pass: checks.every((c) => c.pass),
  };
}

/**
 * @param {number} v
 * @param {number} places
 */
function round(v, places) {
  const k = Math.pow(10, places);
  return Math.round(v * k) / k;
}

/* ------------------------------------------------------------------------ */
/* Type (reference 4.2)                                                      */
/* ------------------------------------------------------------------------ */

export const FRAME = Object.freeze({ w: 1920, h: 1080 });
/** Cap height as a fraction of font size; the table assumes 0.70. */
export const CAP_RATIO = 0.70;
/**
 * ISO 9241-303 legibility floor for a 16:9 frame watched in portrait on a
 * phone, as cap height over frame height. Below it the text is decoration.
 */
export const PHONE_CAP_FLOOR_PCT = 4.2;

/** @type {Array<[string, number, 'no' | 'marginal' | 'yes', string]>} */
const TYPE_ROWS = [
  ['caption', 24, 'no', 'credits, captions on TV or desktop'],
  ['label', 32, 'no', 'kicker, role label'],
  ['body', 48, 'marginal', 'body, subhead on TV'],
  ['title-sm', 72, 'yes', 'subhead, name'],
  ['title', 112, 'yes', 'headline'],
  ['display', 160, 'yes', 'stat, short headline'],
  ['display-lg', 240, 'yes', 'single-word title'],
  ['hero', 320, 'yes', 'full-bleed lockup, once per piece'],
];

/**
 * The scale for a 1080-tall frame: about a perfect fifth, snapped to the 8 px
 * grid. `capPct` is what the reference prints (one decimal); `capFrac` is the
 * exact figure the `phoneSafe` flag is judged on, so a step the table calls
 * "marginal" (body at 3.1%) reads false against the 4.2% floor rather than
 * being rounded into safety.
 */
export const TYPE_SCALE = Object.freeze(TYPE_ROWS.map(([token, px, phone, role]) => {
  const capFrac = (px * CAP_RATIO) / FRAME.h;
  return Object.freeze({
    token,
    px,
    capFrac,
    capPct: round(capFrac * 100, 1),
    phoneSafe: capFrac * 100 >= PHONE_CAP_FLOOR_PCT,
    phone,
    role,
  });
}));

/** @param {string} token */
export function typeStep(token) {
  return TYPE_SCALE.find((s) => s.token === token) || null;
}

/**
 * @param {unknown} px
 * @param {string} who
 */
function readPx(px, who) {
  const n = +px;
  if (!Number.isFinite(n) || n <= 0) throw new RangeError(`${who}: px must be a positive number`);
  return n;
}

/**
 * lineHeight = clamp(1.10, 1.50 - 0.21 * log2(px / 16), 1.60) for multi-line
 * text; a single-line display lockup is 1.00 and centres on cap height (that
 * centring is the layout's job, not this function's).
 * @param {number} px
 * @param {{ singleLine?: boolean }} [opts]
 */
export function lineHeightFor(px, opts) {
  const n = readPx(px, 'lineHeightFor');
  if (opts && opts.singleLine) return 1.0;
  const v = 1.5 - 0.21 * Math.log2(n / 16);
  return Math.min(1.6, Math.max(1.1, v));
}

/** Kicker override from the reference: caps, +0.12 em, weight 500. */
export const KICKER = Object.freeze({ letterSpacing: 0.12, caps: true, weight: 500 });

/**
 * letterSpacing (em, for faces without an optical-size axis)
 *   = clamp(-0.03, 0.020 - 0.0135 * ln(px / 11), 0.015)
 * Tighter as it grows, the one rule every type system agrees on. The kicker
 * override wins outright because a tracked-out caps label is a different
 * object from body text at the same size.
 * @param {number} px
 * @param {{ kicker?: boolean }} [opts]
 */
export function letterSpacingFor(px, opts) {
  const n = readPx(px, 'letterSpacingFor');
  if (opts && opts.kicker) return KICKER.letterSpacing;
  const v = 0.02 - 0.0135 * Math.log(n / 11);
  return Math.min(0.015, Math.max(-0.03, v));
}

/** 400, 500, 700 only; never below 400 to de-emphasise (use a colour role). */
export const WEIGHTS = Object.freeze([400, 500, 700]);

/** Cap a text block at 66 characters, about 1320 px at body size. */
export const MEASURE = Object.freeze({ chars: 66, pxAtBody: 1320 });

/** Hierarchy rule carried as numbers: adjacent levels two scale steps apart, three levels per card. */
export const HIERARCHY = Object.freeze({ minStepGap: 2, minRatio: 1.5, maxLevelsPerCard: 3 });

/** The base style set the reference ships per look, resolved through typeStyleFor. */
export const TEXT_STYLES = Object.freeze({
  hero: Object.freeze({ scale: 'display-lg', weight: 700, color: 'text-primary', singleLine: true }),
  headline: Object.freeze({ scale: 'title', weight: 700, color: 'text-primary' }),
  subhead: Object.freeze({ scale: 'title-sm', weight: 400, color: 'text-secondary' }),
  body: Object.freeze({ scale: 'body', weight: 400, color: 'text-secondary' }),
  stat: Object.freeze({ scale: 'display', weight: 700, color: 'accent-text' }),
  kicker: Object.freeze({ scale: 'label', weight: 500, color: 'accent-text', kicker: true }),
  caption: Object.freeze({ scale: 'caption', weight: 400, color: 'text-muted', tvOnly: true }),
});

/**
 * A base style resolved to numbers: px, lineHeight, letterSpacing, caps, weight, colour role.
 * @param {string} name
 */
export function typeStyleFor(name) {
  const st = /** @type {Record<string, { scale: string, weight: number, color: string, singleLine?: boolean, kicker?: boolean, tvOnly?: boolean }>} */ (TEXT_STYLES)[name];
  if (!st) throw new RangeError(`typeStyleFor: unknown style ${JSON.stringify(String(name)).slice(0, 24)}`);
  const step = typeStep(st.scale);
  if (!step) throw new RangeError(`typeStyleFor: ${name} names an unknown scale step`);
  return {
    name,
    scale: st.scale,
    px: step.px,
    weight: st.weight,
    color: st.color,
    lineHeight: lineHeightFor(step.px, { singleLine: !!st.singleLine }),
    letterSpacing: letterSpacingFor(step.px, { kicker: !!st.kicker }),
    caps: !!st.kicker,
    phoneSafe: step.phoneSafe,
  };
}

/* ------------------------------------------------------------------------ */
/* Spacing and grid (reference 4.3)                                          */
/* ------------------------------------------------------------------------ */

/** space.1..16; index 0 is space.1. 14..16 are frame-scale gaps. */
export const SPACE = Object.freeze([2, 4, 8, 12, 16, 24, 32, 40, 48, 64, 80, 96, 160, 192, 256, 320]);

/** @param {number} n */
export function space(n) {
  const i = +n;
  if (!Number.isInteger(i) || i < 1 || i > SPACE.length) throw new RangeError(`space: token 1..${SPACE.length}`);
  return SPACE[i - 1];
}

/**
 * Column left edges are derived, not listed, so the arithmetic (margin +
 * (column + gutter) * (n - 1)) is the single source and the twelve numbers
 * the reference prints are a test, not a table.
 */
/** @param {{ columns: number, margin: number, gutter: number, column: number }} grid */
function colLeft(grid) {
  return /** @param {number} n */ (n) => {
    const i = +n;
    if (!Number.isInteger(i) || i < 1 || i > grid.columns) throw new RangeError(`column 1..${grid.columns}`);
    return grid.margin + (grid.column + grid.gutter) * (i - 1);
  };
}

const grid16x9 = {
  frame: { w: 1920, h: 1080 },
  columns: 12, margin: 96, gutter: 48, column: 100,
  baseline: 8,
  yAnchors: Object.freeze({ quarter: 272, forty: 432, raisedCentre: 496, sixty: 648, lowerThird: 840 }),
  yAnchorFrac: Object.freeze({ quarter: 0.25, forty: 0.40, raisedCentre: 0.46, sixty: 0.60, lowerThird: 0.78 }),
};
const grid9x16 = {
  frame: { w: 1080, h: 1920 },
  columns: 6, margin: 64, gutter: 32, column: 132,
  baseline: 8,
  usableBand: Object.freeze({ top: 220, bottom: 1436, chromeTop: 220, chromeBottom: 484 }),
  centreFrac: 0.45,
};
const grid1x1 = {
  frame: { w: 1080, h: 1080 },
  columns: 8, margin: 64, gutter: 32, column: 91,
  baseline: 8,
};

export const GRID = Object.freeze({
  '16x9': Object.freeze({ ...grid16x9, colLeft: colLeft(grid16x9) }),
  '9x16': Object.freeze({ ...grid9x16, colLeft: colLeft(grid9x16) }),
  '1x1': Object.freeze({ ...grid1x1, colLeft: colLeft(grid1x1) }),
});

/** Title safe holds every text element; action safe is what motion may exit. */
export const SAFE = Object.freeze({
  title: Object.freeze({ frac: 0.90, insetX: 96, insetY: 56 }),
  action: Object.freeze({ frac: 0.93, insetX: 64, insetY: 40 }),
});

/** Intra-group gap at most space.5, inter-group at least space.7, factor two minimum. */
export const PROXIMITY = Object.freeze({ intraMax: SPACE[4], interMin: SPACE[6], factorMin: 2 });

/* ------------------------------------------------------------------------ */
/* Duration (reference 4.4)                                                  */
/* ------------------------------------------------------------------------ */

export const DURATION = Object.freeze({
  flip: 80,
  quick: 160,
  move: 280,
  exit: 320,
  enter: 480,
  dim: 700,
  reveal: 800,
  holdMin: 1000,
  ambient: 8000,
});

export const STAGGER = Object.freeze({
  tight: 24,
  normal: 60,
  loose: 120,
  line: 140,
  word: 80,
  budget: 500,
  /** stagger must be 30 to 70% of the per-item duration */
  overlap: Object.freeze([0.3, 0.7]),
  /** max / min non-hold duration across the elements of a scene: 1.5, the
   *  distance law's own enter to exit ratio, so a scene of law-timed pairs
   *  passes by construction (the lint's DURATION_SPREAD_MIN; pinned equal). */
  spreadMin: 1.5,
});

/** The 500 px reference travel that the move and enter tokens are quoted at. */
export const REFERENCE_TRAVEL_PX = 500;
/** An element entering from off its resting spot travels half its own size. */
export const OFF_FRAC = 0.5;

export const DISTANCE_LAW = Object.freeze({
  move: Object.freeze({ base: DURATION.move, min: 120, max: 600 }),
  enter: Object.freeze({ base: DURATION.enter, min: 240, max: 900 }),
  exit: Object.freeze({ base: DURATION.enter / 1.5, min: 240 / 1.5, max: 900 / 1.5 }),
});

/**
 * Per-item stagger for a run of `count` peers: the token value, shrunk so
 * count * stagger never exceeds the 500 ms budget (a twelve-item list at
 * `normal` would otherwise take 720 ms to start).
 * @param {number} count
 * @param {number} [ms]
 */
export function staggerFor(count, ms = STAGGER.normal) {
  const n = Math.max(1, Math.floor(+count) || 1);
  const s = Number.isFinite(+ms) && +ms >= 0 ? +ms : STAGGER.normal;
  return Math.min(s, STAGGER.budget / n);
}

/**
 * The distance law. Duration scales with travel because a constant 400 ms
 * reads as one speed for everything (the single loudest motion tell):
 *
 *   move  : clamp(280 * sqrt(d / 500), 120, 600)
 *   enter : clamp(480 * sqrt(d / 500), 240, 900)
 *   exit  : enter / 1.5
 *   scale : the same law with sqrt(area ratio) in place of d / 500
 *
 * Size enters two ways. With no usable distance the travel is OFF_FRAC of
 * `sizePx` (the applier's convention: a slide-in starts half a box away), so
 * a 1600 px hero takes about 2.5x longer than a 100 px badge, which is the
 * ratio the critique asked to be checked rather than trusted (the badge sits
 * on the floor, the hero at 607 ms). With `areaRatio` (or `fromScale` and
 * `toScale`, uniform) the travel term is sqrt of the ratio, larger over
 * smaller, so a pop from 0.8 to 1.0 is 1.25 and a pop from nothing is capped
 * by the ceiling rather than running away.
 *
 * Hostile input: a non-numeric or negative distance with no size falls back
 * to the reference travel, so the result is the token value, never NaN.
 * @param {number} [distancePx]
 * @param {number} [sizePx]
 * @param {DurationOptions} [opts]
 */
export function DURATION_FOR(distancePx, sizePx, opts) {
  const kind = opts && opts.kind ? opts.kind : 'move';
  const law = DISTANCE_LAW[/** @type {'move' | 'enter' | 'exit'} */ (kind)];
  if (!law) throw new RangeError(`DURATION_FOR: kind must be move, enter or exit`);
  let x;
  const ratio = scaleRatio(opts);
  if (ratio !== null) {
    x = Math.sqrt(ratio);
  } else {
    let d = +distancePx;
    if (!Number.isFinite(d) || d < 0) {
      const s = +sizePx;
      d = Number.isFinite(s) && s > 0 ? s * OFF_FRAC : REFERENCE_TRAVEL_PX;
    }
    x = d / REFERENCE_TRAVEL_PX;
  }
  const v = law.base * Math.sqrt(x);
  return Math.min(law.max, Math.max(law.min, v));
}

export const durationFor = DURATION_FOR;

/** @param {DurationOptions | undefined} opts */
function scaleRatio(opts) {
  if (!opts) return null;
  if (opts.areaRatio !== undefined) {
    const r = +opts.areaRatio;
    if (!Number.isFinite(r) || r <= 0) return null;
    return r >= 1 ? r : 1 / r;
  }
  if (opts.fromScale !== undefined || opts.toScale !== undefined) {
    const a = Math.max(0.05, +opts.fromScale || 0);
    const b = Math.max(0.05, +opts.toScale || 0);
    const lin = Math.max(a, b) / Math.min(a, b);
    return lin * lin;
  }
  return null;
}
