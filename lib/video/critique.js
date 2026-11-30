/**
 * critique.js: the deterministic design lint and the role-typed composition
 * recipes for the video apps. video-editor and video-3d import it from ONE
 * pin so the two forks cannot drift (they byte-copied their motion handlers
 * and did, see the wheel module's history, 2026-09-03).
 *
 * WHY A GRAPH LINT AND NOT A RENDER. The motion design reference (docs,
 * internal architecture, agent motion design reference) measured where
 * agent-drafted scenes read as generated: every track on one ease, every
 * element starting at t = 0, one duration regardless of travel, text at pure
 * white on pure black, type off the scale and under the phone floor, boxes
 * outside title safe. All of that is decidable from nodes, clips and keyframe
 * tracks without a pixel, and a violation LIST gets fixed where a paragraph
 * of guidance gets paraphrased. The rules that need pixels (contrast over
 * footage, real ink, hue arc through a gradient) are NOT silently passed:
 * they come back under `unverified` so an agent that trusts this result and
 * skips exportFrame knows exactly what it did not check (the critique
 * appended to the reference insisted on that, and it is right: an empty
 * violation list over white type on a bright clip would train agents to skip
 * the render).
 *
 * WHY PATCHES AND NOT MUTATION. The applier's contract is stamp and free: a
 * person tweaks keys after a preset lands. autofix therefore returns a patch
 * list the caller applies through its own command path so every fix lands in
 * undo, and any track holding a key tagged `by: 'user'` is never patched.
 *
 * WHY SEEDED RECIPE SELECTION. Fixed examples become the new median (the
 * reference cites 67.4% vs 78.2% novelty); a recipe drawn from a seed varies
 * the arrangement across pieces while the placement rules stay professional.
 * The seed comes from the harness or the beat, never from the model.
 *
 * SPEC VS CRITIQUE. Where the reference's proposal and its appended critique
 * disagree, the critique wins and the comment at the site says why:
 *   - enter and exit are classified by VALUE (opacity from 0, scale from
 *     below 1, position from outside the frame), never by key position;
 *   - the long-entrance default is Carbon's expressive entrance, carried here
 *     as `enter-long`, not the Material emphasized curve that snaps then
 *     creeps at narrative durations;
 *   - the last key's ease is a dead field (ease names the segment leaving a
 *     key), so it is never linted or patched;
 *   - ink, accent area and hue family are box ESTIMATES and are labelled so;
 *   - recipes are expressed over the grid tokens so 9:16 and 1:1 are derived,
 *     and every role runs a shrink ladder so a long headline never overflows.
 *
 * Pure: no DOM, no imports. Unit tested against this exact file (the critique
 * suite under tests, unit, widgets). The path is not spelled out because the
 * bundler reads any widgets path string in a code file as an asset to ship.
 *
 * Every input is untrusted: apps run in user space, and an agent can hand
 * this a scene with a million nodes, NaN geometry, a 2 MB string for an id,
 * or an ease array of Infinity. Nothing here throws on bad input; it drops
 * the bad piece and lints the rest.
 */

// ------------------------------------------------------------ hostile input

const MAX_ID = 128;
const MAX_TEXT = 4000;
const MAX_NODES = 4000;
const MAX_TRACKS = 20000;
const MAX_KEYS = 512;

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const num = (v, d = 0) => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : d;
  if (typeof v === 'string' && v.trim() !== '') { const n = +v; return Number.isFinite(n) ? n : d; }
  return d;
};
const str = (v, max = MAX_TEXT) => (typeof v === 'string' ? (v.length > max ? v.slice(0, max) : v) : '');
const idOf = (v) => {
  const s = typeof v === 'string' ? v : (typeof v === 'number' && Number.isFinite(v) ? String(v) : '');
  return s.length > MAX_ID ? s.slice(0, MAX_ID) : s;
};
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const round8 = (v) => Math.round(v / 8) * 8;
const r1 = (v) => Math.round(v * 10) / 10;
const listOf = (v) => (Array.isArray(v) ? v : isObj(v) ? Object.keys(v).map((k) => (isObj(v[k]) && v[k].id == null ? { ...v[k], id: k } : v[k])) : []);

// ------------------------------------------------------------------- tokens
// Section 4 of the reference, for a 1080-tall frame. Everything scales with
// `unit(frame)` so a 4K or portrait frame linted against the same rules.

export const TYPE_SCALE = Object.freeze({
  caption: 24, label: 32, body: 48, 'title-sm': 72, title: 112, display: 160, 'display-lg': 240, hero: 320,
});
const SCALE_STEPS = Object.freeze(Object.keys(TYPE_SCALE));
export const CAP_RATIO = 0.70;
/** ISO 9241-303 floor for 16:9 on a phone, as cap height over frame height. */
export const PHONE_CAP_FLOOR = 0.042;
/** The reference's TV delivery floor, in px at 1080p. */
export const TV_FLOOR_PX = 32;
/** space.1..16; index 0 is unused so `SPACE[5]` is space.5 = 16. */
export const SPACE = Object.freeze([0, 2, 4, 8, 12, 16, 24, 32, 40, 48, 64, 80, 96, 160, 192, 256, 320]);
export const DURATION = Object.freeze({
  flip: 80, quick: 160, move: 280, exit: 320, enter: 480, dim: 700, reveal: 800, 'hold-min': 1000, ambient: 8000,
});
export const STAGGER = Object.freeze({ tight: 24, normal: 60, loose: 120, line: 140, word: 80, budget: 500 });
/**
 * The spread rule: max over min non-hold duration ACROSS the elements of a
 * scene must reach this. 1.5, not the reference's 1.6: the distance law
 * defines exit = enter / 1.5 exactly (durationFor, and the motion module's
 * lawFor), so a scene of law-timed enter and exit pairs measures 1.5 and the
 * applier's own canonical output must pass its own lint (review,
 * 2026-09-04). The tokens module carries the same number as STAGGER.spreadMin
 * and the suite pins the two together.
 */
export const DURATION_SPREAD_MIN = 1.5;
/** Ink band the reference measured on professional cards, as a fraction of frame area. */
export const INK_BAND = Object.freeze({ lo: 0.01, hi: 0.03, textCardMax: 0.05, imageCardMax: 0.12 });
export const ACCENT_BAND = Object.freeze({ lo: 0.02, hi: 0.12 });
/** OKLCH chroma at or above which a fill counts as a saturated hue (tinted neutrals sit near 0.012 to 0.04). */
export const SATURATED_CHROMA = 0.08;
/** Two saturated fills within this many degrees are one hue family. */
export const HUE_FAMILY_DEG = 30;
/** A minority second hue is tolerated only as a complement near 165 degrees away. */
export const COMPLEMENT_DEG = Object.freeze({ centre: 165, tol: 25 });
export const MAX_TYPE_SIZES = 3;
export const MAX_VOICES = 4;

/**
 * Section 4.5 as cubic-bezier arrays. `enter-long` is NOT in the reference's
 * table: its critique (section 1, P1) showed the Material emphasized
 * decelerate reaches most of its travel in the first ~15% of time, which at
 * the 480 to 900 ms narrative durations is a snap followed by creep, and
 * named Carbon's expressive entrance (0, 0, 0.3, 1) as the default above
 * 500 ms. `enter-soft` keeps the table's Material 1 value so a tokens module
 * built from the table agrees with this one; the fix path draws `enter-long`.
 */
export const EASE_TOKENS = Object.freeze({
  enter: [0.05, 0.7, 0.1, 1],
  'enter-soft': [0, 0, 0.2, 1],
  'enter-long': [0, 0, 0.3, 1],
  exit: [0.3, 0, 0.8, 0.15],
  'exit-soft': [0.4, 0, 1, 1],
  move: [0.2, 0, 0, 1],
  'move-soft': [0.2, 0, 0.38, 0.9],
  'move-expressive': [0.4, 0.14, 0.3, 1],
  sharp: [0.4, 0, 0.6, 1],
  arrive: [0, 0.4, 0, 1],
  overshoot: [0.34, 1.56, 0.64, 1],
  'overshoot-soft': [0.34, 1.3, 0.64, 1],
  linear: [0, 0, 1, 1],
});
const LEGACY_BEZ = Object.freeze({ easeIn: [0.42, 0, 1, 1], easeOut: [0, 0, 0.58, 1], easeInOut: [0.42, 0, 0.58, 1] });
/** Enter above this duration takes `enter-long` (see EASE_TOKENS). */
export const LONG_ENTER_MS = 500;

const SPATIAL_PROPS = new Set(['x', 'y', 'w', 'h', 'rotation', 'scl', 'sclX', 'sclY']);
const SCALE_PROPS = new Set(['scl', 'sclX', 'sclY']);
const POS_PROPS = new Set(['x', 'y']);
const COLOR_PROPS = /^(fill|stroke|fill\.(ink|bg)|effects\.\d{1,2}\.color)$/;
const TEXT_TYPES = new Set(['text', 'caption']);
const SHAPE_TYPES = new Set(['rect', 'ellipse', 'polygon', 'star', 'cross', 'frame', 'path', 'line']);
const PIXEL_TYPES = new Set(['image', 'media', 'video']);

// -------------------------------------------------------------------- type
// Section 4.2 derived properties. Both formulas are the reference's; the
// worked values in its table (24 -> 1.38, 320 -> -0.026) are asserted in the
// suite so a transcription slip cannot survive.

export function lineHeightFor(px, singleLineDisplay = false) {
  const p = Math.max(1, num(px, 16));
  if (singleLineDisplay) return 1;
  return r3(clamp(1.50 - 0.21 * Math.log2(p / 16), 1.10, 1.60));
}
export function letterSpacingFor(px) {
  const p = Math.max(1, num(px, 16));
  return r3(clamp(0.020 - 0.0135 * Math.log(p / 11), -0.03, 0.015));
}
const r3 = (v) => Math.round(v * 1000) / 1000;

/** Frame scale unit: 1 at 1080p in any orientation. */
export const unitOf = (frame) => Math.max(0.05, Math.min(num(frame.w, 1920), num(frame.h, 1080)) / 1080);

/**
 * Cap-height floor in px for a delivery target. The phone floor is a share of
 * the DISPLAY height, and a portrait frame fills the phone, so its floor is
 * taken against the 16:9 height the same phone would show (w * 9 / 16), not
 * the tall frame's own height; otherwise a 9:16 frame demands a 115 px face.
 */
export function capFloorPx(frame, target) {
  const W = num(frame.w, 1920), H = num(frame.h, 1080);
  const displayH = W >= H ? H : W * 9 / 16;
  if (target === 'phone') return PHONE_CAP_FLOOR * displayH;
  return TV_FLOOR_PX * CAP_RATIO * unitOf(frame);
}

/**
 * Roles the reference's own type table ships under the phone floor ("no" in
 * its phone-safe column) and the step each holds to on TV: a kicker is a
 * label, a caption or credit keeps the 24 px allowance.
 */
const TV_ROLE_FLOOR = Object.freeze({ kicker: 'label', caption: 'caption', credit: 'caption' });

/**
 * THE type floor, with one owner. Cap-height floor in px for a text `role`
 * under a delivery `target` on `frame`:
 *   phone  the ISO floor for every role; a phone piece has no furniture
 *          exemption (the table calls caption, label and body not phone-safe);
 *   tv     the 32 px TV floor, with the reference's 24 px allowance for a
 *          declared caption or credit;
 *   both   the phone floor for the roles that carry the message (headline,
 *          subhead, stat, body, anything undeclared) and the TV floors for
 *          the furniture the reference itself sets under the phone floor
 *          (kicker at label, caption and credit at caption).
 * composeCard floors every shrink ladder here and ruleType measures against
 * the same number, so the composer cannot emit type its own lint rejects.
 * Before this the composer read `both` as permissive and the lint read it as
 * `phone`: seven of the eight recipes emitted a role under the floor with no
 * warning and the lint condemned it (review, 2026-09-04).
 */
export function typeFloorPx(frame, target, role) {
  const t = target === 'phone' || target === 'tv' ? target : 'both';
  const r = typeof role === 'string' && Object.prototype.hasOwnProperty.call(TV_ROLE_FLOOR, role) ? TV_ROLE_FLOOR[role] : null;
  if (t === 'phone') return capFloorPx(frame, 'phone');
  if (r === 'caption') return TYPE_SCALE.caption * CAP_RATIO * unitOf(frame);
  if (t === 'tv' || r) return capFloorPx(frame, 'tv');
  return capFloorPx(frame, 'phone');
}

/** The smallest scale step whose cap height clears typeFloorPx, as { name, px } for this frame. */
export function typeFloorStep(frame, target, role) {
  return stepAtLeast(typeFloorPx(frame, target, role) / CAP_RATIO, unitOf(frame));
}

/** Smallest scale step at or above `px` (the top step when nothing is). */
export function stepAtLeast(px, unit = 1) {
  for (const name of SCALE_STEPS) { const v = TYPE_SCALE[name] * unit; if (v >= px - 1e-6) return { name, px: v }; }
  return { name: 'hero', px: TYPE_SCALE.hero * unit };
}

/** Nearest scale step (in px for this frame) and its token name. */
export function nearestScaleStep(px, unit = 1) {
  let best = null;
  for (const name of SCALE_STEPS) {
    const v = TYPE_SCALE[name] * unit;
    if (!best || Math.abs(v - px) < Math.abs(best.px - px)) best = { name, px: v };
  }
  return best;
}

// ------------------------------------------------------------------ colour
// Colour science the app does not have anywhere else (the critique noted the
// repo holds only hex regexes and a CMYK helper). sRGB <-> OKLCH after Bjorn
// Ottosson, and APCA-W3 0.1.9 for Lc; both are checked in the suite against
// published reference values, not against themselves.

const HEX_RE = /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i;

export function parseHex(hex) {
  if (typeof hex !== 'string' || !HEX_RE.test(hex)) return null;
  let h = hex.slice(1);
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  const n = parseInt(h.slice(0, 6), 16);
  const a = h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1;
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255, a };
}
const toLin = (c) => { const v = c / 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
const fromLin = (v) => { const c = v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055; return clamp(Math.round(c * 255), 0, 255); };
const hex2 = (v) => v.toString(16).padStart(2, '0');

export function rgbToOklch({ r, g, b }) {
  const R = toLin(r), G = toLin(g), B = toLin(b);
  const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B);
  const m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B);
  const s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B);
  const L = 0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s;
  const a = 1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s;
  const bb = 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s;
  const C = Math.hypot(a, bb);
  let H = (Math.atan2(bb, a) * 180) / Math.PI;
  if (H < 0) H += 360;
  return { L, C, H: C < 1e-4 ? 0 : H };
}
function oklchToRgbRaw(L, C, H) {
  const hr = (H * Math.PI) / 180;
  const a = C * Math.cos(hr), b = C * Math.sin(hr);
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.2914855480 * b;
  const l = l_ ** 3, m = m_ ** 3, s = s_ ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s,
  ];
}
const inGamut = (c) => c.every((v) => v >= -1e-4 && v <= 1 + 1e-4);
/** OKLCH to hex, reducing chroma until the colour is inside sRGB (keeps L and H, which is what a role step needs). */
export function oklchToHex(L, C, H) {
  const l = clamp(num(L), 0, 1);
  let c = Math.max(0, num(C)), h = num(H);
  let rgb = oklchToRgbRaw(l, c, h);
  if (!inGamut(rgb)) {
    let lo = 0, hi = c;
    for (let i = 0; i < 16; i++) {
      const mid = (lo + hi) / 2;
      if (inGamut(oklchToRgbRaw(l, mid, h))) lo = mid; else hi = mid;
    }
    c = lo;
    rgb = oklchToRgbRaw(l, c, h);
  }
  return `#${rgb.map((v) => hex2(fromLin(clamp(v, 0, 1)))).join('')}`;
}

/**
 * APCA-W3 0.1.9 lightness contrast. Positive for dark text on a light ground,
 * negative for light on dark; callers compare |Lc|. Reference pairs from the
 * apca-w3 README are asserted in the suite (#888 on #fff = 63.06 and so on).
 */
export function apcaLc(textHex, bgHex) {
  const t = parseHex(textHex), g = parseHex(bgHex);
  if (!t || !g) return null;
  const Y = (c) => 0.2126729 * Math.pow(c.r / 255, 2.4) + 0.7151522 * Math.pow(c.g / 255, 2.4) + 0.0721750 * Math.pow(c.b / 255, 2.4);
  const sc = (y) => (y > 0.022 ? y : y + Math.pow(0.022 - y, 1.414));
  const yt = sc(Y(t)), yb = sc(Y(g));
  if (Math.abs(yb - yt) < 0.0005) return 0;
  let out;
  if (yb > yt) {
    const sapc = (Math.pow(yb, 0.56) - Math.pow(yt, 0.57)) * 1.14;
    out = sapc < 0.1 ? 0 : sapc - 0.027;
  } else {
    const sapc = (Math.pow(yb, 0.65) - Math.pow(yt, 0.62)) * 1.14;
    out = sapc > -0.1 ? 0 : sapc + 0.027;
  }
  return out * 100;
}

/** Lc a text node must reach against its ground: 60 under 72 px, 45 at 72 px and up (APCA's large-text tiers). */
export function requiredLc(fontPx, unit = 1) {
  return fontPx < 72 * unit ? 60 : 45;
}

// ------------------------------------------------------------------ easing

/** Cubic-bezier y at x on the unit square (CSS timing-function semantics), the same solver anim.js runs. */
export function bezierY(x1, y1, x2, y2, x) {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const cx = 3 * x1, bx = 3 * (x2 - x1) - cx, ax = 1 - cx - bx;
  const cy = 3 * y1, by = 3 * (y2 - y1) - cy, ay = 1 - cy - by;
  const xAt = (u) => ((ax * u + bx) * u + cx) * u;
  const dxAt = (u) => (3 * ax * u + 2 * bx) * u + cx;
  let u = x;
  for (let i = 0; i < 6; i++) {
    const err = xAt(u) - x;
    if (Math.abs(err) < 1e-5) break;
    const d = dxAt(u);
    if (Math.abs(d) < 1e-6) break;
    u -= err / d;
  }
  if (u < 0 || u > 1) {
    let lo = 0, hi = 1;
    for (let i = 0; i < 24; i++) { u = (lo + hi) / 2; if (xAt(u) < x) lo = u; else hi = u; }
  }
  return ((ay * u + by) * u + cy) * u;
}

/**
 * Resolve an ease as the engine would: legacy names, section 4.5 token names,
 * a `{ease.name}` reference, or a four-number array (x in [0,1], y finite).
 * Anything else is `null`, which the engine would coerce to easeInOut today.
 */
export function resolveEase(ease) {
  if (ease == null || ease === 'linear') return { kind: 'linear', name: 'linear' };
  if (ease === 'hold') return { kind: 'hold', name: 'hold' };
  if (typeof ease === 'string') {
    const name = ease.startsWith('{ease.') && ease.endsWith('}') ? ease.slice(6, -1) : ease;
    if (LEGACY_BEZ[name]) return { kind: 'bezier', name, b: LEGACY_BEZ[name] };
    if (name === 'linear') return { kind: 'linear', name: 'linear' };
    if (EASE_TOKENS[name]) return name === 'linear' ? { kind: 'linear', name } : { kind: 'bezier', name, b: EASE_TOKENS[name] };
    return null;
  }
  if (Array.isArray(ease) && ease.length === 4) {
    const b = ease.map((v) => num(v, NaN));
    if (b.some((v) => !Number.isFinite(v))) return null;
    if (b[0] < 0 || b[0] > 1 || b[2] < 0 || b[2] > 1) return null;
    if (Math.abs(b[1]) > 4 || Math.abs(b[3]) > 4) return null;
    const name = tokenNameOf(b);
    if (b[0] === 0 && b[1] === 0 && b[2] === 1 && b[3] === 1) return { kind: 'linear', name: 'linear' };
    return { kind: 'bezier', name, b };
  }
  return null;
}
function tokenNameOf(b) {
  for (const k in EASE_TOKENS) { const t = EASE_TOKENS[k]; if (t.every((v, i) => Math.abs(v - b[i]) < 1e-6)) return k; }
  for (const k in LEGACY_BEZ) { const t = LEGACY_BEZ[k]; if (t.every((v, i) => Math.abs(v - b[i]) < 1e-6)) return k; }
  return null;
}

/**
 * Shape class of a curve from its midpoint: a decelerating (ease-out) curve
 * has covered more than half its travel at half time, an accelerating one
 * less, a symmetric one exactly half. Classifying by shape rather than by
 * name is what lets a hand-typed array be linted like a token.
 *   'linear' | 'hold' | 'in' | 'out' | 'symmetric' | null (unresolvable)
 */
export function easeClass(ease) {
  const r = resolveEase(ease);
  if (!r) return null;
  if (r.kind !== 'bezier') return r.kind;
  const mid = bezierY(r.b[0], r.b[1], r.b[2], r.b[3], 0.5);
  if (mid > 0.56) return 'out';
  if (mid < 0.44) return 'in';
  return 'symmetric';
}
const sameEase = (a, b) => {
  const ra = resolveEase(a), rb = resolveEase(b);
  if (!ra || !rb) return ra === rb;
  if (ra.kind !== rb.kind) return false;
  if (ra.kind !== 'bezier') return true;
  return ra.b.every((v, i) => Math.abs(v - rb.b[i]) < 1e-6);
};

// ------------------------------------------------------------ distance law
// Section 4.4. `d` in px for moves, the linear scale ratio (max/min) for
// scale tracks (the reference says sqrt of the area ratio, which is the same
// number). Exit is enter over 1.5.

export function durationFor(kind, d, unit = 1) {
  const x = Math.max(0, num(d)) / (500 * unit);
  if (kind === 'scale') return Math.round(clamp(480 * Math.sqrt(Math.max(1, num(d, 1))), 240, 900));
  if (kind === 'move') return Math.round(clamp(280 * Math.sqrt(x), 120, 600));
  if (kind === 'exit') return Math.round(clamp(480 * Math.sqrt(x), 240, 900) / 1.5);
  return Math.round(clamp(480 * Math.sqrt(x), 240, 900));
}

// ---------------------------------------------------------- normalisation

function normaliseKeys(keys) {
  if (!Array.isArray(keys)) return [];
  const out = [];
  for (let i = 0; i < keys.length && out.length < MAX_KEYS; i++) {
    const k = keys[i];
    if (!isObj(k)) continue;
    const t = num(k.t, NaN);
    if (!Number.isFinite(t) || t < 0) continue;
    let v = k.v;
    if (typeof v === 'string') { if (!HEX_RE.test(v)) continue; v = v.toLowerCase(); } else if (typeof v === 'number') { if (!Number.isFinite(v)) continue; } else if (!isObj(v)) continue;
    const key = { t: Math.round(t), v, ease: k.ease === undefined ? undefined : k.ease };
    if (k.by === 'user' || k.by === 'preset' || k.by === 'agent') key.by = k.by;
    out.push(key);
  }
  out.sort((a, b) => a.t - b.t);
  return out;
}

function fillColorOf(node) {
  const fills = Array.isArray(node.fills) ? node.fills : [];
  for (let i = fills.length - 1; i >= 0; i--) {
    const f = fills[i];
    if (!isObj(f)) continue;
    const type = f.type || 'solid';
    if (type !== 'solid') return { kind: type, color: null, opacity: 1 };
    const c = parseHex(f.color);
    if (!c) continue;
    const op = clamp(num(f.opacity, 1), 0, 1) * c.a;
    if (op <= 0) continue;
    return { kind: 'solid', color: `#${hex2(c.r)}${hex2(c.g)}${hex2(c.b)}`, opacity: op };
  }
  if (typeof node.fill === 'string') {
    const c = parseHex(node.fill);
    if (c) return { kind: 'solid', color: `#${hex2(c.r)}${hex2(c.g)}${hex2(c.b)}`, opacity: c.a };
  }
  return null;
}

/**
 * Read an untrusted scene into flat, bounded structures. Node geometry is
 * local to the parent in the vector scene, so world positions are summed up
 * the parent chain (cycles are cut at depth 64). The frame follows
 * engine-frame-plan's stageRect: `opts.frame`, else `meta.stageFrameId`, else
 * the first stage node, else the meta size at the origin.
 */
export function normaliseScene(scene, opts = {}) {
  const s = isObj(scene) ? scene : {};
  const meta = isObj(s.meta) ? s.meta : {};
  const rawNodes = listOf(s.nodes).slice(0, MAX_NODES);
  const truncated = { nodes: listOf(s.nodes).length > MAX_NODES, tracks: false };
  const byId = new Map();
  for (const n of rawNodes) {
    if (!isObj(n)) continue;
    const id = idOf(n.id);
    if (!id || byId.has(id)) continue;
    byId.set(id, n);
  }
  const worldOf = (id) => {
    let x = 0, y = 0, cur = byId.get(id), depth = 0;
    const seen = new Set();
    while (cur && depth++ < 64) {
      x += num(cur.x); y += num(cur.y);
      const p = idOf(cur.parent);
      if (!p || seen.has(p)) break;
      seen.add(p);
      cur = byId.get(p);
    }
    return { x, y };
  };
  const nodes = [];
  let order = 0;
  for (const [id, n] of byId) {
    const type = str(n.type, 32) || 'rect';
    const w = Math.max(0, num(n.w)), h = Math.max(0, num(n.h));
    const wp = worldOf(id);
    const parentOff = { x: wp.x - num(n.x), y: wp.y - num(n.y) };
    const fill = fillColorOf(n);
    const node = {
      id, type, order: order++, name: str(n.name, 200), parent: idOf(n.parent) || null,
      x: num(n.x), y: num(n.y), w, h, wx: wp.x, wy: wp.y, parentOff,
      rotation: num(n.rotation), opacity: clamp(num(n.opacity, 1), 0, 1), visible: n.visible !== false,
      fill, role: str(n.role, 32) || null, motion: str(n.motion, 32) || null,
      text: TEXT_TYPES.has(type) ? str(n.text) : '',
      fontSize: Math.max(0, num(n.fontSize, TEXT_TYPES.has(type) ? 24 : 0)),
      fontWeight: num(n.fontWeight, 400), lineHeight: num(n.lineHeight, 1.3), letterSpacing: num(n.letterSpacing),
      align: n.align === 'center' || n.align === 'right' ? n.align : 'left', caps: n.textCase === 'uppercase',
      fontFamily: str(n.fontFamily, 120),
      isText: TEXT_TYPES.has(type), isShape: SHAPE_TYPES.has(type), isPixels: PIXEL_TYPES.has(type),
      isStage: type === 'stage', isGroup: type === 'group',
    };
    nodes.push(node);
  }
  const nodeById = new Map(nodes.map((n) => [n.id, n]));
  let frame = null;
  if (isObj(opts.frame)) frame = { x: num(opts.frame.x), y: num(opts.frame.y), w: Math.max(1, num(opts.frame.w, 1920)), h: Math.max(1, num(opts.frame.h, 1080)) };
  else {
    const sid = idOf(meta.stageFrameId);
    const stage = (sid && nodeById.get(sid)) || nodes.find((n) => n.isStage);
    frame = stage
      ? { x: stage.wx, y: stage.wy, w: Math.max(1, stage.w || num(meta.width, 1920)), h: Math.max(1, stage.h || num(meta.height, 1080)) }
      : { x: 0, y: 0, w: Math.max(1, num(meta.width, 1920)), h: Math.max(1, num(meta.height, 1080)) };
  }
  const clips = new Map();
  for (const c of listOf(s.clips)) {
    if (!isObj(c)) continue;
    const id = idOf(c.id);
    if (!id || !nodeById.has(id)) continue;
    const tStart = Math.max(0, num(c.tStart)), dur = Math.max(0, num(c.dur));
    clips.set(id, { id, tStart, dur, end: tStart + dur });
  }
  const tracks = [];
  const rawTracks = listOf(s.anims);
  truncated.tracks = rawTracks.length > MAX_TRACKS;
  for (const a of rawTracks.slice(0, MAX_TRACKS)) {
    if (!isObj(a)) continue;
    let nodeId = idOf(a.nodeId), prop = str(a.prop, 64);
    if ((!nodeId || !prop) && typeof a.id === 'string') {
      const i = a.id.indexOf(':');
      if (i > 0) { nodeId = nodeId || idOf(a.id.slice(0, i)); prop = prop || str(a.id.slice(i + 1), 64); }
    }
    if (!nodeId || !prop || !nodeById.has(nodeId)) continue;
    const keys = normaliseKeys(a.keys);
    if (keys.length < 1) continue;
    tracks.push({ nodeId, prop, keys, anchor: a.anchor === 'start' || a.anchor === 'end' || a.anchor === 'center' ? a.anchor : null, userOwned: keys.some((k) => k.by === 'user') });
  }
  const bgHex = (() => { const c = parseHex(meta.bg); return c ? `#${hex2(c.r)}${hex2(c.g)}${hex2(c.b)}` : '#101014'; })();
  const target = opts.target === 'phone' || opts.target === 'tv' || opts.target === 'both' ? opts.target : (meta.target === 'phone' || meta.target === 'tv' ? meta.target : 'both');
  return { meta, frame, unit: unitOf(frame), nodes, nodeById, clips, tracks, bg: bgHex, target, truncated, durationMs: Math.max(0, num(meta.durationMs)), measure: typeof opts.measure === 'function' ? opts.measure : null };
}

// --------------------------------------------------------------- segments

const rectOf = (n) => ({ x: n.wx, y: n.wy, w: n.w, h: n.h });
const overlaps = (a, b) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
const fullyOutside = (r, f) => !overlaps(r, f);
const areaIn = (r, f) => {
  const x0 = Math.max(r.x, f.x), y0 = Math.max(r.y, f.y), x1 = Math.min(r.x + r.w, f.x + f.w), y1 = Math.min(r.y + r.h, f.y + f.h);
  return Math.max(0, x1 - x0) * Math.max(0, y1 - y0);
};

/**
 * Per node: every evaluated segment with its role. Roles come from VALUES
 * (the critique's rule, not the proposal's key-position rule, because a
 * punch-in keys scale mid-clip on a visible element and a position rule
 * would tag that an entrance): opacity rising from 0, scale rising from
 * below 1, or position arriving from outside the frame opens an enter
 * window; the mirrors open an exit window; any other segment on the same
 * node that overlaps a window shares its role (so a zoom preset's 1.3 to 1
 * scale, or a spin's rotation, is an enter because the opacity beside it
 * is), and everything else is a move. A segment between two EQUAL values is
 * a hold whatever ease it carries (the curve is inert), the same reading the
 * motion module's classifyKeys gives it; without that a fade in, hold, fade
 * out on one opacity track counted its held middle as a four-second "move",
 * which passed the spread rule by accident and flagged linear-spatial on a
 * held x (review, 2026-09-04).
 */
const sameValue = (a, b) => a === b || (typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) < 1e-9);
/** Longest counter-move that reads as a wind-up (the applier's is 80 ms). */
const ANTICIPATE_MAX_MS = 120;
export function segmentsOf(N) {
  const perNode = new Map();
  for (const tr of N.tracks) {
    if (!perNode.has(tr.nodeId)) perNode.set(tr.nodeId, []);
    perNode.get(tr.nodeId).push(tr);
  }
  const out = [];
  for (const [nodeId, trs] of perNode) {
    const node = N.nodeById.get(nodeId);
    const segs = [];
    for (const tr of trs) {
      for (let i = 0; i < tr.keys.length - 1; i++) {
        const k0 = tr.keys[i], k1 = tr.keys[i + 1];
        if (k1.t <= k0.t) continue;
        const r = resolveEase(k0.ease);
        const held = (r && r.kind === 'hold') || sameValue(k0.v, k1.v);
        // `resolved` is recorded SEPARATELY from easeKind. Collapsing an
        // equal-value segment to 'hold' is right for the shape rules (a held x
        // on linear is not a linear-motion defect), but it also swallowed
        // motion.unknown-ease: a typo'd ease name on a held segment reported
        // clean, and a typo is exactly what that rule exists to catch.
        segs.push({ nodeId, prop: tr.prop, track: tr, index: i, t0: k0.t, t1: k1.t, dur: k1.t - k0.t, v0: k0.v, v1: k1.v, ease: k0.ease, easeKind: held ? 'hold' : r ? r.kind : 'unresolved', resolved: r !== null, cls: easeClass(k0.ease), role: 'move', userOwned: tr.userOwned });
      }
    }
    const enters = [], exits = [];
    for (const s of segs) {
      if (s.easeKind === 'hold') continue;
      const a = typeof s.v0 === 'number' ? s.v0 : NaN, b = typeof s.v1 === 'number' ? s.v1 : NaN;
      if (!Number.isFinite(a) || !Number.isFinite(b)) continue;
      if (s.prop === 'opacity') {
        if (a <= 0.02 && b > a) enters.push(s); else if (b <= 0.02 && a > b) exits.push(s);
      } else if (SCALE_PROPS.has(s.prop)) {
        if (a < 0.999 && b > a) enters.push(s); else if (b < 0.999 && a > b) exits.push(s);
      } else if (POS_PROPS.has(s.prop) && node) {
        const at = (v) => (s.prop === 'x' ? { x: node.parentOff.x + v, y: node.wy, w: node.w, h: node.h } : { x: node.wx, y: node.parentOff.y + v, w: node.w, h: node.h });
        const outA = fullyOutside(at(a), N.frame), outB = fullyOutside(at(b), N.frame);
        if (outA && !outB) enters.push(s); else if (!outA && outB) exits.push(s);
      }
    }
    const inWin = (s, list) => list.reduce((acc, w) => acc + Math.max(0, Math.min(s.t1, w.t1) - Math.max(s.t0, w.t0)), 0);
    for (const s of segs) {
      if (s.easeKind === 'hold') { s.role = 'hold'; continue; }
      const e = inWin(s, enters), x = inWin(s, exits);
      s.role = e === 0 && x === 0 ? 'move' : e >= x ? 'enter' : 'exit';
    }
    // Anticipation: a short counter-move that opens an enter window (the
    // applier's snappy feel winds up 10% away over 80 ms before the main
    // travel) accelerates BY DESIGN, so it is tagged rather than read as an
    // entrance on the wrong curve. The round-trip suite caught the applier's
    // own output failing motion.enter-curve here (2026-09-04).
    for (const s of segs) {
      if (s.role !== 'enter' || s.dur > ANTICIPATE_MAX_MS) continue;
      const next = segs.find((q) => q.track === s.track && q.index === s.index + 1);
      if (!next || next.role !== 'enter' || typeof s.v0 !== 'number' || typeof s.v1 !== 'number' || typeof next.v1 !== 'number') continue;
      if (Math.abs(s.v1 - next.v1) > Math.abs(s.v0 - next.v1)) s.role = 'anticipate';
    }
    out.push(...segs);
  }
  return out;
}

const isExempt = (node, kind) => {
  if (!node) return false;
  const m = node.motion;
  if (kind === 'linear') return m === 'loader' || m === 'marquee' || m === 'progress';
  if (kind === 'rotation') return m === 'hinge' || m === 'flip';
  return false;
};

/** The curve the reference wants for a segment of this role and length. */
export function preferredEase(role, dur) {
  if (role === 'exit') return { name: 'exit', b: EASE_TOKENS.exit };
  if (role === 'enter') return dur > LONG_ENTER_MS ? { name: 'enter-long', b: EASE_TOKENS['enter-long'] } : { name: 'enter', b: EASE_TOKENS.enter };
  return { name: 'move', b: EASE_TOKENS.move };
}

// ------------------------------------------------------------- text sizing
// Glyph model without a font: average advance 0.55 em (0.68 in caps), word
// space 0.28 em, cap height 0.70 em, ascent 0.93 em, descent 0.24 em. The
// composition path accepts `opts.measure(text, px, style)` so an app with
// opentype metrics loaded can replace the estimate with real widths.

/**
 * How far the glyph model below can be from a real layout. Used as the slack
 * on `type.overflow` when no real measurer is supplied, so the rule only fires
 * on an overhang the model is actually sure about.
 */
export const GLYPH_MODEL_ERROR = 0.06;

export const GLYPH = Object.freeze({ advance: 0.55, capsAdvance: 0.68, space: 0.28, cap: CAP_RATIO, ascent: 0.93, descent: 0.24, inkPerChar: 0.13, inkPerCharBold: 0.16 });

export function estimateTextWidth(text, px, style = {}) {
  const { letterSpacing = 0, caps = false, measure = null } = style || {};
  const t = str(text);
  // Hand the measurer the WHOLE style, not a two-key copy of it. Weight and
  // family change a string's width by more than the glyph model's own error,
  // so an app with real metrics needs them; rebuilding { letterSpacing, caps }
  // here threw them away and made a real measurer no better than the estimate.
  if (typeof measure === 'function') { const w = num(measure(t, px, style), NaN); if (Number.isFinite(w) && w >= 0) return w; }
  let w = 0;
  for (const ch of t) w += ch === ' ' ? GLYPH.space * px : (caps ? GLYPH.capsAdvance : GLYPH.advance) * px + letterSpacing * px;
  return w;
}

/** Greedy word wrap on the estimate; returns the line strings. */
export function wrapLines(text, px, budget, style = {}) {
  const words = str(text).split(/\s+/).filter(Boolean);
  const lines = [];
  let cur = '';
  for (const w of words) {
    const cand = cur ? `${cur} ${w}` : w;
    if (cur && estimateTextWidth(cand, px, style) > budget) { lines.push(cur); cur = w; } else cur = cand;
  }
  if (cur) lines.push(cur);
  return lines.length ? lines : [''];
}

// ------------------------------------------------------------------ rules

const finding = (rule, severity, message, extra = {}) => ({ rule, severity, message, ...extra });
const nodeLabel = (n) => (n && n.name ? `"${n.name}"` : n ? n.id : 'object');
const keysPatch = (tr, keys) => ({ id: tr.nodeId, kind: 'keys', prop: tr.prop, value: keys });
const nodePatch = (id, prop, value) => ({ id, kind: 'node', prop, value });

function cloneKeys(keys) { return keys.map((k) => ({ ...k })); }

/** Ease fixes: per segment, retag the leaving key's ease with the role curve. */
function easeFixFor(seg) {
  if (seg.userOwned) return null;
  const want = preferredEase(seg.role, seg.dur);
  const keys = cloneKeys(seg.track.keys);
  keys[seg.index].ease = want.b.slice();
  return { patches: [keysPatch(seg.track, keys)], safe: true, note: `ease.${want.name} on the ${seg.role} segment` };
}

function ruleEases(N, segs) {
  const out = [];
  for (const s of segs) {
    if (s.role === 'hold') continue;
    const node = N.nodeById.get(s.nodeId);
    if (s.easeKind === 'linear' && SPATIAL_PROPS.has(s.prop) && !isExempt(node, 'linear')) {
      out.push(finding('motion.linear-spatial', 'critical', `Linear easing on the ${s.prop} track of ${nodeLabel(node)} at ${s.t0} ms. Motion at constant speed reads as mechanical; loaders, marquees and live progress are the only exemptions (mark them with motion: 'loader', 'marquee' or 'progress').`, { nodeId: s.nodeId, prop: s.prop, atMs: s.t0, fix: easeFixFor(s) }));
      continue;
    }
    if (s.resolved === false) {
      out.push(finding('motion.unknown-ease', 'high', `The ${s.prop} track of ${nodeLabel(node)} at ${s.t0} ms carries an ease the engine cannot read, so it falls back to the symmetric curve.`, { nodeId: s.nodeId, prop: s.prop, atMs: s.t0, fix: easeFixFor(s) }));
      continue;
    }
    if (s.role === 'anticipate') continue; // a wind-up accelerates on purpose
    if (s.role === 'enter' && (s.cls === 'symmetric' || s.cls === 'in')) {
      out.push(finding('motion.enter-curve', 'high', `${nodeLabel(node)} enters on ${s.cls === 'in' ? 'an accelerating' : 'a symmetric'} curve (${s.prop} at ${s.t0} ms). An entrance decelerates into place.`, { nodeId: s.nodeId, prop: s.prop, atMs: s.t0, fix: easeFixFor(s) }));
    } else if (s.role === 'exit' && s.cls === 'out') {
      out.push(finding('motion.exit-curve', 'high', `${nodeLabel(node)} exits on a decelerating curve (${s.prop} at ${s.t0} ms). An exit accelerates away; a time-reversed entrance is the tell.`, { nodeId: s.nodeId, prop: s.prop, atMs: s.t0, fix: easeFixFor(s) }));
    }
  }
  return out;
}

function ruleUniformEase(N, segs) {
  const live = segs.filter((s) => s.role !== 'hold' && s.role !== 'anticipate' && s.easeKind !== 'unresolved');
  if (live.length < 3) return [];
  const nodesTouched = new Set(live.map((s) => s.nodeId));
  if (nodesTouched.size < 2) return [];
  // The tell is ONE curve across roles (entrances, exits and moves all on
  // it). A scene of entrances only, all on the enter curve, is not that, even
  // when one of them runs long enough to prefer enter-long.
  if (new Set(live.map((s) => s.role)).size < 2) return [];
  if (!live.every((s) => sameEase(s.ease, live[0].ease))) return [];
  const changes = live.filter((s) => !s.userOwned && !sameEase(s.ease, preferredEase(s.role, s.dur).b));
  if (!changes.length) return [];
  const byTrack = new Map();
  for (const s of changes) {
    const k = `${s.nodeId}:${s.prop}`;
    if (!byTrack.has(k)) byTrack.set(k, { track: s.track, keys: cloneKeys(s.track.keys) });
    byTrack.get(k).keys[s.index].ease = preferredEase(s.role, s.dur).b.slice();
  }
  const r = resolveEase(live[0].ease);
  return [finding('motion.uniform-ease', 'high', `Every animated segment across ${nodesTouched.size} objects shares one curve (${r && r.name ? r.name : 'the same bezier'}). Entrances, exits and moves each take their own curve.`, {
    nodeIds: [...nodesTouched],
    fix: { patches: [...byTrack.values()].map((v) => keysPatch(v.track, v.keys)), safe: true, note: 'reclassify each segment as enter, exit or move and set its curve' },
  })];
}

/** First animated moment per node: the start of its earliest enter window, else its earliest key. */
function startsOf(segs) {
  const m = new Map();
  for (const s of segs) {
    if (s.role === 'hold') continue;
    const cur = m.get(s.nodeId);
    const rank = (r) => (r === 'enter' || r === 'anticipate' ? 0 : 1);
    if (!cur || rank(s.role) < rank(cur.role) || (rank(s.role) === rank(cur.role) && s.t0 < cur.t)) m.set(s.nodeId, { t: s.t0, role: s.role });
  }
  return m;
}

function ruleSharedStart(N, segs) {
  const starts = startsOf(segs);
  const groups = new Map();
  for (const [id, s] of starts) {
    const bucket = Math.round(s.t / 8) * 8;
    if (!groups.has(bucket)) groups.set(bucket, []);
    groups.get(bucket).push(id);
  }
  const out = [];
  let worst = 0;
  for (const [t, ids] of groups) {
    worst = Math.max(worst, ids.length);
    if (ids.length <= 2) continue;
    const ordered = ids.map((id) => N.nodeById.get(id)).filter(Boolean).sort((a, b) => (a.wy - b.wy) || (a.wx - b.wx));
    const step = Math.min(STAGGER.normal, Math.floor(STAGGER.budget / Math.max(1, ordered.length - 1)));
    const patches = [];
    let safe = true;
    ordered.forEach((node, i) => {
      if (i === 0) return;
      const shift = step * i;
      const trs = N.tracks.filter((tr) => tr.nodeId === node.id);
      const clip = N.clips.get(node.id);
      const windowEnd = Math.max(...segs.filter((s) => s.nodeId === node.id && s.t0 === starts.get(node.id).t).map((s) => s.t1), t);
      for (const tr of trs) {
        if (tr.userOwned) { safe = false; continue; }
        const keys = cloneKeys(tr.keys);
        let touched = false;
        for (let k = 0; k < keys.length; k++) {
          if (keys[k].t >= t && keys[k].t <= windowEnd) {
            const nt = keys[k].t + shift;
            if ((keys[k + 1] && keys[k + 1].t > windowEnd && nt >= keys[k + 1].t) || (clip && nt > clip.end)) { safe = false; break; }
            keys[k].t = nt; touched = true;
          }
        }
        if (touched) patches.push(keysPatch(tr, keys));
      }
    });
    out.push(finding('motion.shared-start', 'high', `${ids.length} objects start moving at the same instant (${t} ms). A shared start is the loop's default, not a decision; stagger by ${step} ms in reading order.`, {
      nodeIds: ordered.map((n) => n.id), atMs: t,
      fix: patches.length ? { patches, safe, note: `stagger ${step} ms top-to-bottom, left-to-right, inside the ${STAGGER.budget} ms budget` } : null,
    }));
  }
  return { findings: out, sharedT0: worst };
}

/** Travel of a segment in px (position), scale ratio (scale), or null (not spatial). */
function travelOf(s, N) {
  const a = typeof s.v0 === 'number' ? s.v0 : NaN, b = typeof s.v1 === 'number' ? s.v1 : NaN;
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  if (POS_PROPS.has(s.prop)) return { kind: 'move', d: Math.abs(b - a) };
  if (SCALE_PROPS.has(s.prop)) return { kind: 'scale', d: Math.max(a, b) / Math.max(1e-3, Math.min(a, b)) };
  if (s.prop === 'rotation') { const node = N.nodeById.get(s.nodeId); const r = node ? Math.hypot(node.w, node.h) / 2 : 100; return { kind: 'move', d: (Math.abs(b - a) * Math.PI / 180) * r }; }
  return null;
}

/**
 * Retime one node's enter or exit window by the distance law: the spatial
 * segment sets the travel duration, opacity completes at 60% of it on an
 * enter (and runs the last 60% on an exit, the mirror), scale runs from 30%
 * to 100%. Returns key patches, or null when nothing spatial gives a distance.
 */
function retimeWindow(N, segs, nodeId, role) {
  const mine = segs.filter((s) => s.nodeId === nodeId && s.role === role);
  if (!mine.length || mine.some((s) => s.userOwned)) return null;
  const t0 = Math.min(...mine.map((s) => s.t0)), t1 = Math.max(...mine.map((s) => s.t1));
  let travel = null;
  for (const s of mine) {
    const tv = travelOf(s, N);
    if (!tv) continue;
    const ms = tv.kind === 'scale' ? durationFor('scale', tv.d) : durationFor(role === 'exit' ? 'exit' : role === 'enter' ? 'enter' : 'move', tv.d, N.unit);
    if (!travel || ms > travel.ms) travel = { ms, tv };
  }
  if (!travel) return null;
  let D = travel.ms;
  if (role === 'exit' && travel.tv.kind === 'scale') D = Math.round(D / 1.5);
  const clip = N.clips.get(nodeId);
  const anchorEnd = role === 'exit' && clip ? clip.end : null;
  const start = anchorEnd != null ? anchorEnd - D : t0;
  if (start < 0 || (clip && start < clip.tStart) || (clip && start + D > clip.end)) return null;
  const byTrack = new Map();
  for (const s of mine) {
    const k = `${s.nodeId}:${s.prop}`;
    if (!byTrack.has(k)) byTrack.set(k, { track: s.track, keys: cloneKeys(s.track.keys), segs: [] });
    byTrack.get(k).segs.push(s);
  }
  const patches = [];
  for (const { track, keys, segs: ss } of byTrack.values()) {
    for (const s of ss) {
      let a = start, b = start + D;
      if (s.prop === 'opacity') { if (role === 'exit') a = start + Math.round(0.4 * D); else b = start + Math.round(0.6 * D); }
      else if (SCALE_PROPS.has(s.prop) && role === 'enter' && travel.tv.kind !== 'scale') a = start + Math.round(0.3 * D);
      const prev = keys[s.index - 1], next = keys[s.index + 2];
      if ((prev && a <= prev.t) || (next && b >= next.t)) return null;
      keys[s.index].t = a; keys[s.index + 1].t = b;
    }
    patches.push(keysPatch(track, keys));
  }
  return { patches, span: [start, start + D], t0, t1 };
}

/**
 * Duration follows distance: the longest live segment must be at least
 * DURATION_SPREAD_MIN times the shortest, measured ACROSS elements. A scene
 * whose live segments all sit on one node is exempt: the rule is about
 * variety between elements, and one node's enter plus exit is the law's own
 * pair (review, 2026-09-04). The comparison is made on the one-decimal number
 * the metric reports, so a 1.497 from rounded key times is the 1.5 the
 * reply shows rather than a finding the reply contradicts. When no segment
 * yields a travel the lint cannot retime anything, so the finding is medium
 * with no fix instead of an unactionable high.
 */
function ruleDurationSpread(N, segs) {
  const live = segs.filter((s) => s.role !== 'hold' && s.role !== 'anticipate' && s.dur > 0);
  const durs = live.map((s) => s.dur);
  const distinct = new Set(durs).size;
  if (durs.length < 2) return { findings: [], spread: durs.length ? 1 : 0, distinct };
  const max = Math.max(...durs), min = Math.min(...durs);
  const spread = max / min;
  if (r1(spread) >= DURATION_SPREAD_MIN) return { findings: [], spread: r1(spread), distinct };
  if (new Set(live.map((s) => s.nodeId)).size < 2) return { findings: [], spread: r1(spread), distinct };
  const travels = live.map((s) => travelOf(s, N)).filter((t) => t && t.kind === 'move').map((t) => t.d);
  // Deliberately NOT exempted when nothing travels. Review proposed returning
  // no finding here on the grounds that the distance law cannot differentiate
  // segments that do not move. But several elements entering on identical
  // durations IS the uniformity tell this rule exists to catch, and a human can
  // clear it by varying the timing or letting something travel. The rule
  // reports it at medium with a null fix instead: honest that the tool cannot
  // resolve it, rather than silent about a real defect.
  const travelNote = travels.length > 1 && Math.max(...travels) > 0 ? ` while travel runs from ${Math.round(Math.min(...travels))} to ${Math.round(Math.max(...travels))} px` : '';
  const patches = [];
  const seen = new Set();
  let safe = true;
  for (const s of live) {
    if (s.role !== 'enter' && s.role !== 'exit') continue;
    const k = `${s.nodeId}:${s.role}`;
    if (seen.has(k)) continue;
    seen.add(k);
    const r = retimeWindow(N, segs, s.nodeId, s.role);
    if (r) patches.push(...r.patches); else if (segs.some((q) => q.nodeId === s.nodeId && q.userOwned)) safe = false;
  }
  const fixable = patches.length > 0;
  return {
    findings: [finding('motion.duration-spread', fixable ? 'high' : 'medium', `Every segment runs ${min === max ? `${min} ms` : `${min} to ${max} ms`}${travelNote}. Duration follows distance: a long slide takes longer than a short one, and the longest should be at least ${DURATION_SPREAD_MIN}x the shortest.${fixable ? '' : ' No segment here has a travel to retime by, so vary the durations by hand (an exit at enter / 1.5, a longer window on the element that moves further).'}`, {
      nodeIds: [...new Set(live.map((s) => s.nodeId))],
      fix: fixable ? { patches, safe, note: 'retime enter and exit windows by the distance law (opacity at 60% of travel, scale from 30%)' } : null,
    })],
    spread: r1(spread), distinct,
  };
}

function ruleVoices(N, segs) {
  const spans = new Map();
  for (const s of segs) {
    if (s.role === 'hold') continue;
    if (!spans.has(s.nodeId)) spans.set(s.nodeId, []);
    spans.get(s.nodeId).push([s.t0, s.t1]);
  }
  const events = [];
  for (const [id, list] of spans) {
    list.sort((a, b) => a[0] - b[0]);
    let cur = null;
    for (const [a, b] of list) {
      if (cur && a <= cur[1]) cur[1] = Math.max(cur[1], b); else { cur = [a, b]; events.push({ t: a, d: 1, id }); events.push({ t: b, d: -1, id }); }
    }
  }
  events.sort((a, b) => (a.t - b.t) || (a.d - b.d));
  let live = 0, worst = 0, at = 0;
  for (const e of events) { live += e.d; if (live > worst) { worst = live; at = e.t; } }
  if (worst <= MAX_VOICES) return [];
  return [finding('motion.voice-count', 'high', `${worst} objects move independently at ${at} ms. Past ${MAX_VOICES} voices the eye cannot follow any of them; hold some still or cut.`, { atMs: at })];
}

/** Reading-speed hold: after the entrance completes, before the exit begins. */
function ruleTextHold(N, segs) {
  const out = [];
  for (const node of N.nodes) {
    if (!node.isText || !node.text.trim()) continue;
    const clip = N.clips.get(node.id);
    if (!clip || clip.dur <= 0) continue;
    const mine = segs.filter((s) => s.nodeId === node.id);
    const enterEnd = Math.max(clip.tStart, ...mine.filter((s) => s.role === 'enter').map((s) => s.t1));
    const exitStart = Math.min(clip.end, ...mine.filter((s) => s.role === 'exit').map((s) => s.t0));
    const hold = exitStart - enterEnd;
    const chars = node.text.replace(/\s+/g, ' ').trim().length;
    const need = Math.max(DURATION['hold-min'], Math.round((chars / 17) * 1000));
    if (hold >= need) continue;
    const deficit = need - hold;
    const patches = [{ id: node.id, kind: 'clip', prop: 'dur', value: clip.dur + deficit }];
    let safe = true;
    for (const tr of N.tracks.filter((t) => t.nodeId === node.id)) {
      if (tr.anchor === 'end') continue;
      if (!mine.some((s) => s.track === tr && s.role === 'exit')) continue;
      if (tr.userOwned) { safe = false; continue; }
      const keys = cloneKeys(tr.keys).map((k) => (k.t >= exitStart ? { ...k, t: k.t + deficit } : k));
      patches.push(keysPatch(tr, keys));
    }
    out.push(finding('motion.text-hold', 'high', `${nodeLabel(node)} (${chars} characters) is readable for ${Math.max(0, hold)} ms; it needs ${need} ms after its entrance settles and before its exit begins.`, {
      nodeId: node.id, fix: { patches, safe, note: `extend the clip by ${deficit} ms; exit tracks anchored to the clip end follow the trim` },
    }));
  }
  return out;
}

// ---- type

/**
 * A fix that changes a text size must change the box with it. A fontSize
 * patch alone left a 41 px box under a 72 px face: the kicker's glyphs ran
 * 36 px into the subhead below and the re-lint called the overlapping card
 * clean (review, 2026-09-04). The box is re-measured with the glyph model at
 * the new size: the wrap width is kept unless one line no longer fits it,
 * the height follows the wrapped line count, and a centred or right-aligned
 * box keeps its alignment edge. A box that only shrinks is left as it is.
 * The fix is `safe` only when the grown box stays inside title safe and
 * clear of every other visible text box; a stack it would run into needs
 * recomposing, which is composeCard's job or a person's, so autofix leaves
 * it alone and the note says why.
 */
function typeSizeFix(N, node, px2, note) {
  const patches = [nodePatch(node.id, 'fontSize', px2)];
  const px = node.fontSize;
  if (!(px > 0) || !(node.h > 0) || px2 === px) return { patches, safe: true, note };
  const lh = node.lineHeight > 0 ? node.lineHeight : lineHeightFor(px2);
  const style = styleOf(node, N); // same measurer the overflow rule uses, so the two agree
  const lines = wrapLines(node.text, px2, Math.max(1, node.w), style);
  const widest = Math.max(...lines.map((l) => estimateTextWidth(l, px2, style)));
  const w2 = Math.max(node.w, Math.ceil(widest)), h2 = Math.max(node.h, Math.round(lines.length * lh * px2));
  if (w2 === node.w && h2 === node.h) return { patches, safe: true, note };
  const dx = node.align === 'center' ? Math.round((node.w - w2) / 2) : node.align === 'right' ? node.w - w2 : 0;
  if (h2 !== node.h) patches.push(nodePatch(node.id, 'h', h2));
  if (w2 !== node.w) patches.push(nodePatch(node.id, 'w', w2));
  if (dx) patches.push(nodePatch(node.id, 'x', Math.round(node.x + dx)));
  const r2 = { x: node.wx + dx, y: node.wy, w: w2, h: h2 };
  const { title } = safeRects(N.frame);
  const inside = r2.x >= title.x && r2.y >= title.y && r2.x + r2.w <= title.x + title.w && r2.y + r2.h <= title.y + title.h;
  const collides = N.nodes.some((o) => o !== node && o.isText && o.visible && o.w > 0 && o.h > 0 && overlaps(r2, rectOf(o)));
  const safe = inside && !collides;
  return { patches, safe, note: safe ? note : `${note}; the box grows to ${w2} x ${h2} and would ${collides ? 'overlap a neighbouring text box' : 'cross title safe'}, so the stack needs recomposing` };
}

/**
 * A BOX NARROWER THAN ITS TEXT SILENTLY TRUNCATES. The renderer clips a text
 * node to its own box and does NOT wrap, so a string wider than `w` loses its
 * tail with no error anywhere: the launch film shipped "[MAKER] GETS CREDI"
 * and "[Founder na" past a green lint, an exportFrame reporting `missing: []`
 * and `clipped: 0`, and a human reading the object graph (2026-09-05).
 * Nothing else in the toolchain could catch it. `clipped` counts objects
 * killed by a clipRect, never text overrunning its own box, and every other
 * type rule asks how BIG the text is, never whether it FITS. The giveaway on
 * screen is that the cut lands mid-word, which a wrap never does.
 */
function typeOverflowFix(N, node, needW) {
  const w2 = Math.ceil(needW);
  const patches = [nodePatch(node.id, 'w', w2)];
  // A centred or right-aligned box keeps its alignment edge, same as typeSizeFix.
  const dx = node.align === 'center' ? Math.round((node.w - w2) / 2) : node.align === 'right' ? node.w - w2 : 0;
  if (dx) patches.push(nodePatch(node.id, 'x', Math.round(node.x + dx)));
  const r2 = { x: node.wx + dx, y: node.wy, w: w2, h: node.h };
  const { title } = safeRects(N.frame);
  const inside = r2.x >= title.x && r2.y >= title.y && r2.x + r2.w <= title.x + title.w && r2.y + r2.h <= title.y + title.h;
  const collides = N.nodes.some((o) => o !== node && o.isText && o.visible && o.w > 0 && o.h > 0 && overlaps(r2, rectOf(o)));
  const safe = inside && !collides;
  return {
    patches, safe,
    note: safe
      ? `widen the box to ${w2} px so the whole string renders`
      : `the box needs ${w2} px and would ${collides ? 'overlap a neighbouring text box' : 'cross title safe'}, so the card needs recomposing or the copy needs cutting`,
  };
}

/** Style bag for the glyph model / real measurer, from a normalised node. */
function styleOf(node, N) {
  const ls = node.fontSize > 0 ? node.letterSpacing / node.fontSize : 0; // the node stores px, the model takes em
  return { letterSpacing: Number.isFinite(ls) ? ls : 0, caps: node.caps, weight: node.fontWeight, family: node.fontFamily, measure: N.measure };
}

function ruleType(N) {
  const out = [];
  const phoneFloor = capFloorPx(N.frame, 'phone');
  const sizesByCard = new Map();
  for (const node of N.nodes) {
    if (!node.isText || !node.visible) continue;
    const px = node.fontSize;
    const cap = px * CAP_RATIO;
    const capPct = r1((cap / N.frame.h) * 100);
    // FIT before SIZE: a truncated string is a broken frame, not a taste
    // question, so it outranks every other type finding on the node.
    if (node.w > 0 && str(node.text)) {
      const style = styleOf(node, N);
      const widest = Math.max(...str(node.text).split('\n').map((l) => estimateTextWidth(l, px, style)));
      // NEVER CLAIM MORE CONFIDENCE THAN THE MEASUREMENT SUPPORTS. With a real
      // measurer wired in (the app passes canvas metrics) a single grid unit is
      // the right tolerance. With the fallback glyph model it is not: the model
      // carries a few percent of error, so a 4% overhang is indistinguishable
      // from a rounding artefact and reporting it `critical` would be a false
      // alarm on work that renders fine. The defects this rule exists to catch
      // ran 30% and 47% over, far outside either band.
      const estimated = !N.measure;
      const slack = estimated ? Math.max(N.unit, widest * GLYPH_MODEL_ERROR) : N.unit;
      if (widest > node.w + slack) {
        out.push(finding('type.overflow', 'critical', `${nodeLabel(node)} needs about ${Math.ceil(widest)} px at ${px} px but its box is ${Math.round(node.w)} px wide. The renderer clips text to its box and does not wrap, so the last ${Math.ceil(widest - node.w)} px are cut off on screen, mid-word.`, {
          nodeId: node.id, estimated, fix: typeOverflowFix(N, node, widest),
        }));
      }
    }
    // One floor for the composer and the lint: typeFloorPx, by target and role.
    const floor = typeFloorPx(N.frame, N.target, node.role);
    const floorStep = typeFloorStep(N.frame, N.target, node.role);
    if (cap < floor - 1e-6) {
      const onPhoneFloor = Math.abs(floor - phoneFloor) < 1e-6;
      const message = onPhoneFloor
        ? `${nodeLabel(node)} at ${px} px has a cap height of ${capPct}% of the frame; a phone needs ${(PHONE_CAP_FLOOR * 100).toFixed(1)}% (${Math.ceil(floor / CAP_RATIO)} px and up). Size to ${floorStep.name} (${Math.round(floorStep.px)} px), declare it a kicker, caption or credit to hold it to the TV floor, or keep the piece for TV and desktop.`
        : `${nodeLabel(node)} at ${px} px is under the ${Math.round(floor / CAP_RATIO)} px TV floor${node.role ? ` for a ${node.role}` : ''}. Size to ${floorStep.name} (${Math.round(floorStep.px)} px).`;
      out.push(finding('type.legibility-floor', 'medium', message, { nodeId: node.id, fix: typeSizeFix(N, node, Math.round(floorStep.px), `type.scale.${floorStep.name}`) }));
    }
    const near = nearestScaleStep(px, N.unit);
    if (Math.abs(near.px - px) > 2 * N.unit) {
      // never snap a size DOWN through the floor the rule above holds it to
      const snap = near.px * CAP_RATIO < floor - 1e-6 ? floorStep : near;
      out.push(finding('type.off-scale', 'medium', `${nodeLabel(node)} is set at ${px} px, which is not on the type scale; the nearest step is ${near.name} (${Math.round(near.px)} px)${snap !== near ? `, which sits under the floor, so ${snap.name} (${Math.round(snap.px)} px)` : ''}.`, {
        nodeId: node.id, fix: typeSizeFix(N, node, Math.round(snap.px), `type.scale.${snap.name}`),
      }));
    }
    const card = node.parent || '';
    if (!sizesByCard.has(card)) sizesByCard.set(card, new Map());
    const m = sizesByCard.get(card);
    const key = Math.round(px);
    if (!m.has(key)) m.set(key, []);
    m.get(key).push(node.id);
  }
  for (const [card, m] of sizesByCard) {
    if (m.size <= MAX_TYPE_SIZES) continue;
    const sizes = [...m.keys()].sort((a, b) => b - a);
    out.push(finding('type.too-many-sizes', 'medium', `${m.size} distinct type sizes on one card (${sizes.join(', ')} px); three levels is the ceiling. Merge the closest pair.`, {
      nodeIds: [...m.values()].flat(), card: card || null,
    }));
  }
  return out;
}

// ---- colour and density

/** Ground behind a text box: topmost solid shape (or frame) covering the box centre, else the scene bg. */
function groundFor(node, N) {
  const cx = node.wx + node.w / 2, cy = node.wy + node.h / 2;
  let best = null;
  for (const o of N.nodes) {
    if (o === node || o.isText || o.isStage || o.isGroup || !o.visible || o.order > node.order) continue;
    const r = rectOf(o);
    if (cx < r.x || cx > r.x + r.w || cy < r.y || cy > r.y + r.h) continue;
    if (o.isPixels) { best = { kind: 'media', node: o }; continue; }
    if (!o.fill) continue;
    if (o.fill.kind !== 'solid') { best = { kind: o.fill.kind, node: o }; continue; }
    if (o.fill.opacity * o.opacity < 0.9) { best = { kind: 'translucent', node: o }; continue; }
    best = { kind: 'solid', color: o.fill.color, node: o };
  }
  return best || { kind: 'solid', color: N.bg, node: null };
}

/** Nudge a text colour's OKLCH lightness by 0.02 toward the passing side until Lc passes; null when the ramp's end step still fails. */
function contrastNudge(textHex, groundHex, needLc) {
  const t = parseHex(textHex);
  if (!t) return null;
  const lch = rgbToOklch(t);
  const g = rgbToOklch(parseHex(groundHex));
  const lighter = g.L < 0.5;
  const cap = lighter ? 0.94 : 0.24;
  let L = lch.L;
  for (let i = 0; i < 60; i++) {
    L = lighter ? Math.min(cap, L + 0.02) : Math.max(cap, L - 0.02);
    const hex = oklchToHex(L, lch.C, lch.H);
    if (Math.abs(apcaLc(hex, groundHex)) >= needLc) return hex;
    if (L === cap) break;
  }
  return null;
}

const isPureWhite = (hex) => hex === '#ffffff';
const isPureBlack = (hex) => hex === '#000000';

/** The tint hue for a fixed neutral: the accent's hue if the scene has one, else the engine's own near-black (#101014, hue about 270). */
function tintHueOf(N) {
  const sat = N.nodes.map((n) => n.fill).filter((f) => f && f.kind === 'solid').map((f) => rgbToOklch(parseHex(f.color))).filter((c) => c.C >= SATURATED_CHROMA);
  if (sat.length) return sat.sort((a, b) => b.C - a.C)[0].H;
  const bg = rgbToOklch(parseHex(N.bg));
  return bg.C > 0.004 ? bg.H : 270;
}

function ruleColour(N) {
  const out = [], unverified = [];
  const frameArea = N.frame.w * N.frame.h;
  const F = N.frame;
  const hasPixels = N.nodes.some((n) => n.isPixels && n.visible && areaIn(rectOf(n), F) > 0);
  const nonSolid = N.nodes.filter((n) => n.visible && n.fill && n.fill.kind !== 'solid' && areaIn(rectOf(n), F) > 0);
  const tintHue = tintHueOf(N);
  const neutralC = 0.012 + 0.03 * 0.2;
  // contrast
  for (const node of N.nodes) {
    if (!node.isText || !node.visible || !node.fill || node.fill.kind !== 'solid') continue;
    const g = groundFor(node, N);
    if (g.kind !== 'solid') { unverified.push({ rule: 'color.contrast', ids: [node.id], why: `backdrop is ${g.kind}` }); continue; }
    const lc = apcaLc(node.fill.color, g.color);
    const need = requiredLc(node.fontSize, N.unit);
    if (Math.abs(lc) < need) {
      const fixHex = contrastNudge(node.fill.color, g.color, need);
      out.push(finding('color.contrast', 'critical', `${nodeLabel(node)} reads at Lc ${Math.round(Math.abs(lc))} against ${g.node ? nodeLabel(g.node) : 'the ground'}; ${node.fontSize} px text needs Lc ${need}.`, {
        nodeId: node.id, lc: Math.round(Math.abs(lc)), fix: fixHex ? { patches: [nodePatch(node.id, 'fill', fixHex)], safe: true, note: 'step the text lightness toward the passing side, hue and chroma kept' } : null,
      }));
    }
    if (isPureWhite(node.fill.color)) {
      const hex = oklchToHex(0.94, neutralC, tintHue);
      out.push(finding('color.pure-white-text', 'medium', `${nodeLabel(node)} is pure white. Title type in professional work sits at neutral step 12, a tinted near-white that stays inside broadcast range.`, {
        nodeId: node.id, fix: { patches: [nodePatch(node.id, 'fill', hex)], safe: true, note: 'color.role.text-primary (neutral step 12)' },
      }));
    }
  }
  // ground
  const grounds = N.nodes.filter((n) => n.visible && !n.isText && !n.isStage && n.fill && n.fill.kind === 'solid' && areaIn(rectOf(n), F) >= 0.9 * frameArea);
  const blackGround = grounds.find((n) => isPureBlack(n.fill.color));
  if (blackGround || (isPureBlack(N.bg) && !grounds.length)) {
    const hex = oklchToHex(0.15, neutralC, tintHue);
    const id = blackGround ? blackGround.id : null;
    out.push(finding('color.pure-black-ground', 'medium', `The ground is pure black. Use neutral step 1, a tinted near-black, so the greys are not grey and the blacks stay inside broadcast range.`, {
      nodeId: id, fix: { patches: [id ? nodePatch(id, 'fill', hex) : { id: null, kind: 'meta', prop: 'bg', value: hex }], safe: true, note: 'color.role.bg (neutral step 1)' },
    }));
  }
  // hue families and accent area (box estimates)
  const sat = [];
  for (const n of N.nodes) {
    if (!n.visible || n.isStage || n.isGroup || !n.fill || n.fill.kind !== 'solid') continue;
    const a = areaIn(rectOf(n), F);
    if (a <= 0 || a >= 0.9 * frameArea) continue;
    const c = rgbToOklch(parseHex(n.fill.color));
    if (c.C < SATURATED_CHROMA) continue;
    const ink = n.isText ? textInk(n) : a * (n.type === 'ellipse' ? Math.PI / 4 : 1);
    sat.push({ node: n, H: c.H, area: Math.min(a, ink) * n.fill.opacity * n.opacity });
  }
  const families = [];
  for (const s of sat.sort((a, b) => b.area - a.area)) {
    const fam = families.find((f) => hueDist(f.H, s.H) <= HUE_FAMILY_DEG);
    if (fam) { fam.area += s.area; fam.ids.push(s.node.id); } else families.push({ H: s.H, area: s.area, ids: [s.node.id] });
  }
  families.sort((a, b) => b.area - a.area);
  const accentPct = r1((sat.reduce((acc, s) => acc + s.area, 0) / frameArea) * 100);
  let hueArc = 0;
  if (families.length > 1) {
    const hs = families.map((f) => f.H).sort((a, b) => a - b);
    let gap = 0;
    for (let i = 0; i < hs.length; i++) gap = Math.max(gap, ((hs[(i + 1) % hs.length] - hs[i] + 360) % 360) || 360);
    hueArc = Math.round(360 - gap);
  }
  const extra = families.slice(1).filter((f) => !(Math.abs(hueDist(f.H, families[0].H) - COMPLEMENT_DEG.centre) <= COMPLEMENT_DEG.tol && f.area < families[0].area));
  if (extra.length) {
    const patches = [];
    for (const f of extra) for (const id of f.ids) {
      const n = N.nodeById.get(id);
      const c = rgbToOklch(parseHex(n.fill.color));
      patches.push(nodePatch(id, 'fill', oklchToHex(c.L, c.C, families[0].H)));
    }
    out.push(finding('color.hue-families', 'high', `${families.length} saturated hue families in the frame (hues ${families.map((f) => Math.round(f.H)).join(', ')} degrees). One accent is found at a glance, two are searched for; a second hue works only as a smaller complement about 165 degrees away.`, {
      nodeIds: extra.flatMap((f) => f.ids), estimated: true,
      fix: { patches, safe: false, note: 'rotate the minority hues onto the dominant family, lightness and chroma kept' },
    }));
  }
  // The floor is measured on SHAPE area only: an accent-coloured kicker is
  // the canonical professional card and its glyph ink is well under 2% by
  // construction, so counting text toward the floor would flag every one.
  const satShapes = sat.filter((s) => !s.node.isText);
  const shapePct = r1((satShapes.reduce((acc, s) => acc + s.area, 0) / frameArea) * 100);
  if (sat.length && accentPct > ACCENT_BAND.hi * 100) {
    out.push(finding('color.accent-area', 'high', `Saturated colour covers about ${accentPct}% of the frame; the accent band is ${ACCENT_BAND.lo * 100} to ${ACCENT_BAND.hi * 100}%. Above it the accent stops being one.`, { nodeIds: sat.map((s) => s.node.id), estimated: true }));
  } else if (satShapes.length && shapePct < ACCENT_BAND.lo * 100) {
    out.push(finding('color.accent-area', 'medium', `Saturated shapes cover about ${shapePct}% of the frame, under the ${ACCENT_BAND.lo * 100}% floor of the accent band; too small to register as the accent (accent text does not count toward the floor).`, { nodeIds: satShapes.map((s) => s.node.id), estimated: true }));
  }
  if (hasPixels || nonSolid.length) {
    const why = hasPixels ? 'the frame holds image or video pixels' : `a ${nonSolid[0].fill.kind} fill is in the frame`;
    unverified.push({ rule: 'color.hue-families', ids: [], why }, { rule: 'color.accent-area', ids: [], why });
  }
  return { findings: out, unverified, accentPct, hueArcDeg: hueArc, hasPixels: hasPixels || nonSolid.length > 0 };
}
const hueDist = (a, b) => { const d = Math.abs(a - b) % 360; return d > 180 ? 360 - d : d; };

function textInk(n) {
  const chars = n.text.replace(/\s+/g, '').length;
  return chars * n.fontSize * n.fontSize * (n.fontWeight >= 600 ? GLYPH.inkPerCharBold : GLYPH.inkPerChar);
}

function ruleInk(N, hasPixels) {
  const F = N.frame, frameArea = F.w * F.h;
  let ink = 0;
  for (const n of N.nodes) {
    if (!n.visible || n.isStage || n.isGroup || n.isPixels) continue;
    const a = areaIn(rectOf(n), F);
    if (a <= 0 || a >= 0.9 * frameArea) continue;
    if (n.isText) { if (n.fill && n.fill.kind === 'solid') ink += Math.min(a, textInk(n)) * n.fill.opacity * n.opacity; continue; }
    if (!n.fill) continue;
    const shapeArea = n.type === 'ellipse' ? a * Math.PI / 4 : a;
    ink += shapeArea * (n.fill.kind === 'solid' ? n.fill.opacity : 1) * n.opacity;
  }
  const inkPct = r1((ink / frameArea) * 100);
  const limit = (hasPixels ? INK_BAND.imageCardMax : INK_BAND.textCardMax) * 100;
  const findings = [];
  if (inkPct > limit) {
    findings.push(finding('density.ink', 'high', `About ${inkPct}% of the frame is ink; professional cards measure ${INK_BAND.lo * 100} to ${INK_BAND.hi * 100}% and the ceiling is ${limit}% ${hasPixels ? 'with an image' : 'on a text card'}. Cut copy, shrink shapes or split the card.`, { estimated: true }));
  }
  return { findings, inkPct };
}

// ---- layout

/** Title safe (90%) and action safe (93%) insets, snapped to the 8 px grid: 96 x 56 and 64 x 40 at 1080p. */
export function safeRects(frame) {
  const tx = round8(frame.w * 0.05), ty = round8(frame.h * 0.05);
  const ax = round8(frame.w * 0.035), ay = round8(frame.h * 0.035);
  return {
    title: { x: frame.x + tx, y: frame.y + ty, w: frame.w - 2 * tx, h: frame.h - 2 * ty },
    action: { x: frame.x + ax, y: frame.y + ay, w: frame.w - 2 * ax, h: frame.h - 2 * ay },
  };
}

function ruleLayout(N) {
  const out = [];
  const { title } = safeRects(N.frame);
  let breaches = 0;
  for (const n of N.nodes) {
    if (!n.visible || n.isStage || n.isGroup) continue;
    const r = rectOf(n);
    if (r.w <= 0 || r.h <= 0) continue;
    if (fullyOutside(r, N.frame)) {
      breaches++;
      out.push(finding('layout.outside-frame', 'critical', `${nodeLabel(n)} sits entirely outside the frame at rest (${Math.round(r.x)}, ${Math.round(r.y)}); nothing of it will be seen.`, { nodeId: n.id }));
      continue;
    }
    if (!n.isText) continue;
    const inside = r.x >= title.x && r.y >= title.y && r.x + r.w <= title.x + title.w && r.y + r.h <= title.y + title.h;
    if (inside) continue;
    breaches++;
    const fits = r.w <= title.w && r.h <= title.h;
    const nx = clamp(r.x, title.x, title.x + title.w - r.w), ny = clamp(r.y, title.y, title.y + title.h - r.h);
    const patches = [];
    if (fits) {
      if (nx !== r.x) patches.push(nodePatch(n.id, 'x', Math.round(n.x + (nx - r.x))));
      if (ny !== r.y) patches.push(nodePatch(n.id, 'y', Math.round(n.y + (ny - r.y))));
    }
    out.push(finding('layout.title-safe', 'critical', `${nodeLabel(n)} crosses title safe (the inner 90%); a phone crop or a TV overscan will cut it.`, {
      nodeId: n.id, fix: patches.length ? { patches, safe: true, note: 'nudge the box inside title safe' } : null,
    }));
  }
  return { findings: out, breaches };
}

function ruleRotation(N) {
  const out = [];
  for (const n of N.nodes) {
    if (!n.visible || !(n.isText || n.type === 'rect')) continue;
    if (Math.abs(n.rotation) > 3 && !isExempt(n, 'rotation')) {
      out.push(finding('layout.rotation', 'medium', `${nodeLabel(n)} is rotated ${r1(n.rotation)} degrees. A tilted rectangle or line of type reads as accidental unless it hinges or flips (motion: 'hinge' or 'flip').`, {
        nodeId: n.id, fix: { patches: [nodePatch(n.id, 'rotation', 0)], safe: true, note: 'square it' },
      }));
    }
  }
  return out;
}

// ----------------------------------------------------------------- critique

const SEVERITY_RANK = { critical: 0, high: 1, medium: 2 };

/**
 * Lint a scene graph. Returns { findings, metrics, unverified }.
 *   scene: { meta, nodes, clips, anims } as plain objects (maps or arrays)
 *   opts:  { target: 'phone' | 'tv' | 'both', frame?: {x,y,w,h}, scope?: id }
 * Findings are sorted critical first; each is
 *   { rule, severity, message, nodeId?, nodeIds?, atMs?, fix?: { patches, safe, note } }
 * and a patch is { id, kind: 'node' | 'keys' | 'clip' | 'meta', prop, value }.
 */
export function critique(scene, opts = {}) {
  const N = normaliseScene(scene, isObj(opts) ? opts : {});
  const scope = isObj(opts) ? idOf(opts.scope) : '';
  if (scope && scope !== 'all') {
    const keep = new Set();
    for (const n of N.nodes) {
      let cur = n, depth = 0;
      while (cur && depth++ < 64) { if (cur.id === scope) { keep.add(n.id); break; } cur = cur.parent ? N.nodeById.get(cur.parent) : null; }
    }
    N.nodes = N.nodes.filter((n) => keep.has(n.id));
    N.nodeById = new Map(N.nodes.map((n) => [n.id, n]));
    N.tracks = N.tracks.filter((t) => keep.has(t.nodeId));
  }
  const segs = segmentsOf(N);
  const findings = [];
  const unverified = [];
  findings.push(...ruleEases(N, segs));
  findings.push(...ruleUniformEase(N, segs));
  const shared = ruleSharedStart(N, segs);
  findings.push(...shared.findings);
  const spread = ruleDurationSpread(N, segs);
  findings.push(...spread.findings);
  findings.push(...ruleVoices(N, segs));
  findings.push(...ruleTextHold(N, segs));
  findings.push(...ruleType(N));
  const colour = ruleColour(N);
  findings.push(...colour.findings);
  unverified.push(...colour.unverified);
  const ink = ruleInk(N, colour.hasPixels);
  findings.push(...ink.findings);
  if (colour.hasPixels) unverified.push({ rule: 'density.ink', ids: [], why: 'ink over pixels needs the raster' });
  const layout = ruleLayout(N);
  findings.push(...layout.findings);
  findings.push(...ruleRotation(N));
  if (N.truncated.nodes || N.truncated.tracks) unverified.push({ rule: '*', ids: [], why: `scene truncated to ${MAX_NODES} objects and ${MAX_TRACKS} tracks` });
  findings.sort((a, b) => (SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity]) || a.rule.localeCompare(b.rule));
  return {
    findings,
    metrics: {
      inkPct: ink.inkPct, accentPct: colour.accentPct, hueArcDeg: colour.hueArcDeg,
      distinctDurations: spread.distinct, sharedT0: shared.sharedT0, durationSpread: spread.spread, safeBreaches: layout.breaches,
    },
    unverified,
  };
}

// ------------------------------------------------------------------ autofix

const FIX_ORDER = ['type.overflow', 'motion.linear-spatial', 'motion.unknown-ease', 'motion.enter-curve', 'motion.exit-curve', 'motion.uniform-ease', 'motion.shared-start', 'motion.duration-spread', 'motion.text-hold', 'layout.title-safe', 'layout.rotation', 'type.legibility-floor', 'type.off-scale', 'color.pure-black-ground', 'color.pure-white-text', 'color.contrast'];

function applyPatchesTo(scene, patches) {
  const s = scene;
  for (const p of patches) {
    if (p.kind === 'node') {
      const n = findNode(s, p.id);
      if (!n) continue;
      if (p.prop === 'fill') {
        if (Array.isArray(n.fills) && n.fills.length) { const last = n.fills.length - 1; n.fills[last] = { ...n.fills[last], color: p.value }; } else n.fills = [{ type: 'solid', color: p.value, opacity: 1 }];
      } else n[p.prop] = p.value;
    } else if (p.kind === 'keys') {
      const key = `${p.id}:${p.prop}`;
      if (Array.isArray(s.anims)) { const tr = s.anims.find((a) => isObj(a) && ((a.nodeId === p.id && a.prop === p.prop) || a.id === key)); if (tr) tr.keys = p.value; }
      else if (isObj(s.anims)) { if (!isObj(s.anims[key])) s.anims[key] = { nodeId: p.id, prop: p.prop, keys: [] }; s.anims[key].keys = p.value; }
    } else if (p.kind === 'clip') {
      const c = Array.isArray(s.clips) ? s.clips.find((x) => isObj(x) && x.id === p.id) : isObj(s.clips) ? s.clips[p.id] : null;
      if (c) c[p.prop] = p.value;
    } else if (p.kind === 'meta') {
      if (!isObj(s.meta)) s.meta = {};
      s.meta[p.prop] = p.value;
    }
  }
}
function findNode(s, id) {
  if (Array.isArray(s.nodes)) return s.nodes.find((n) => isObj(n) && idOf(n.id) === id) || null;
  if (isObj(s.nodes)) return isObj(s.nodes[id]) ? s.nodes[id] : null;
  return null;
}

/**
 * The patch list for every finding whose fix is unambiguous (`fix.safe`).
 * Fixes are RE-DERIVED in a fixed order on a private copy of the scene so two
 * fixes touching one track compose (an ease retag then a stagger shift on the
 * same keys) instead of the later one silently reverting the earlier. The
 * input scene is never mutated; the caller applies the patches through its
 * own command path so they land in undo. Accepts the critique result or its
 * findings array.
 */
export function autofix(scene, findings, opts = {}) {
  const list = Array.isArray(findings) ? findings : isObj(findings) && Array.isArray(findings.findings) ? findings.findings : [];
  const wanted = new Map();
  for (const f of list) {
    if (!isObj(f) || !f.fix || f.fix.safe !== true || !FIX_ORDER.includes(f.rule)) continue;
    if (!wanted.has(f.rule)) wanted.set(f.rule, []);
    wanted.get(f.rule).push(f);
  }
  if (!wanted.size) return [];
  let work;
  try { work = JSON.parse(JSON.stringify(scene)); } catch (_) { return []; }
  const applied = [];
  for (const rule of FIX_ORDER) {
    if (!wanted.has(rule)) continue;
    const res = critique(work, opts);
    const targets = new Set(wanted.get(rule).map((f) => `${f.nodeId || ''}|${f.prop || ''}|${f.atMs == null ? '' : f.atMs}`));
    for (const f of res.findings) {
      if (f.rule !== rule || !f.fix || f.fix.safe !== true) continue;
      const key = `${f.nodeId || ''}|${f.prop || ''}|${f.atMs == null ? '' : f.atMs}`;
      if (!targets.has(key) && !wanted.get(rule).some((w) => !w.nodeId)) continue;
      applyPatchesTo(work, f.fix.patches);
      applied.push(...f.fix.patches);
    }
  }
  const final = new Map();
  for (const p of applied) final.set(`${p.kind}|${p.id}|${p.prop}`, p);
  return [...final.values()];
}

// ------------------------------------------------------------- seeded draw

/** 32-bit hash of any seed (number, string, or anything stringifiable), FNV-1a. */
export function hashSeed(seed) {
  const s = typeof seed === 'number' && Number.isFinite(seed) ? String(seed) : typeof seed === 'string' ? seed.slice(0, 256) : JSON.stringify(seed === undefined ? null : seed).slice(0, 256);
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return h >>> 0;
}
/** mulberry32: small, deterministic, good enough for a weighted draw. */
export function rng(seed) {
  let a = hashSeed(seed);
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ------------------------------------------------------------------- grid

/**
 * Section 4.3 resolved for a frame. Anchors are derived from the grid, so a
 * 9:16 or 1:1 frame gets real columns rather than a hand-waved central third
 * (the critique's objection to the proposal's fixed 1080p pixels).
 */
export function gridFor(frame) {
  const W = num(frame.w, 1920), H = num(frame.h, 1080), X = num(frame.x), Y = num(frame.y);
  const u = unitOf(frame);
  const ar = W / H;
  const kind = ar < 0.8 ? '9x16' : ar < 1.25 ? '1x1' : '16x9';
  const spec = kind === '9x16' ? { columns: 6, margin: 64, gutter: 32 } : kind === '1x1' ? { columns: 8, margin: 64, gutter: 32 } : { columns: 12, margin: 96, gutter: 48 };
  const margin = round8(spec.margin * u), gutter = round8(spec.gutter * u);
  const column = (W - 2 * margin - (spec.columns - 1) * gutter) / spec.columns;
  const safe = safeRects(frame);
  // 9:16 chrome: 220 px of top chrome and 484 px of bottom chrome at 1080
  // wide (the reference's usable band, y 220..1436), not snapped so the
  // band matches the platform overlays it models rather than the 8 px grid.
  const band = kind === '9x16' ? { top: Y + Math.round(220 * u), bottom: Y + H - Math.round(484 * u) } : { top: safe.title.y, bottom: safe.title.y + safe.title.h };
  const colLeft = (n) => X + margin + (column + gutter) * (clamp(Math.round(n), 1, spec.columns) - 1);
  const colRight = (n) => colLeft(n) + column;
  /**
   * Map a 12-column index onto this grid by its left edge, half cases rounding
   * inward: col 2 of 12 must stay col 2 of 6 or the offset-grid recipe loses
   * the one-column indent that IS its identity on a portrait frame.
   */
  const col = (n12) => clamp(Math.round((n12 - 1) * spec.columns / 12) + 1, 1, spec.columns);
  const anchorY = (pct) => Y + round8(H * pct);
  const bandY = (pct) => Y + round8((band.top - Y) + (band.bottom - band.top) * pct);
  return { kind, W, H, X, Y, unit: u, columns: spec.columns, margin, gutter, column: Math.round(column), colLeft, colRight, col, anchorY, bandY, band, safe, centreY: kind === '9x16' ? Y + round8(H * 0.45) : anchorY(0.46) };
}

// ------------------------------------------------------------ compositions

const ROLE_ALIASES = Object.freeze({
  eyebrow: 'kicker', label: 'kicker', overline: 'kicker', role: 'kicker', kicker: 'kicker',
  headline: 'headline', title: 'headline', name: 'headline', quote: 'headline', statement: 'headline', primary: 'headline', a: 'headline',
  subhead: 'subhead', support: 'subhead', body: 'subhead', secondary: 'subhead', b: 'subhead', location: 'subhead',
  stat: 'stat', number: 'stat', kpi: 'stat', figure: 'stat',
  caption: 'caption', credit: 'caption', credits: 'caption', footnote: 'caption',
  mark: 'mark', logo: 'mark', icon: 'mark',
  field: 'field', image: 'field', media: 'field', picture: 'field', shape: 'field',
});
const TEXT_ROLES = ['kicker', 'headline', 'subhead', 'stat', 'caption'];

/** Section 4.2 base styles by role: scale step, weight, colour role, caps and tracking overrides. */
export const ROLE_STYLES = Object.freeze({
  hero: { scale: 'hero', weight: 700, colorRole: 'text-primary', lineHeight: 1 },
  headline: { scale: 'title', weight: 700, colorRole: 'text-primary' },
  subhead: { scale: 'title-sm', weight: 400, colorRole: 'text-secondary' },
  body: { scale: 'body', weight: 400, colorRole: 'text-secondary' },
  stat: { scale: 'display', weight: 700, colorRole: 'accent-text' },
  kicker: { scale: 'label', weight: 500, colorRole: 'accent-text', caps: true, letterSpacing: 0.12 },
  caption: { scale: 'caption', weight: 400, colorRole: 'text-muted' },
});

export function canonicalRoles(roles) {
  const out = {};
  if (!isObj(roles)) return out;
  for (const k of Object.keys(roles)) {
    const key = ROLE_ALIASES[String(k).toLowerCase()];
    if (!key || out[key] !== undefined) continue;
    const v = roles[k];
    if (v == null || v === false) continue;
    if (key === 'mark' || key === 'field') { out[key] = isObj(v) ? { ...v } : { present: true }; continue; }
    const text = typeof v === 'string' ? v : isObj(v) ? str(v.text) : typeof v === 'number' ? String(v) : '';
    if (!text.trim()) continue;
    out[key] = { text: str(text, 600), ...(isObj(v) ? { lines: num(v.lines, 0) || undefined } : {}) };
  }
  return out;
}

/**
 * Fit a role's text: start at the style's scale step and step down the scale
 * until the wrapped block fits its width budget within `maxLines`, stopping
 * at `floor`. The critique's content-fit point: fixed geometry tuned to
 * placeholder copy is exactly what makes a template look templated, and a
 * 40-character name at 72 px is 1440 px wide against a 1152 px budget.
 */
export function fitText(text, { start, floor, budget, maxLines = 1, unit = 1, caps = false, letterSpacing = null, measure = null }) {
  // Tolerate a reversed or unknown pair (an agent passing floor above start,
  // or a misspelt step): the ladder always has at least one rung.
  const iStart = SCALE_STEPS.indexOf(start), iFloor = SCALE_STEPS.indexOf(floor);
  const hi = iStart >= 0 ? iStart : iFloor >= 0 ? iFloor : SCALE_STEPS.indexOf('title-sm');
  const lo = iFloor >= 0 ? Math.min(iFloor, hi) : hi;
  const steps = SCALE_STEPS.slice(lo, hi + 1).reverse();
  const attempt = (name) => {
    const px = Math.round(TYPE_SCALE[name] * unit);
    const ls = letterSpacing == null ? letterSpacingFor(px) : letterSpacing;
    const lines = wrapLines(text, px, budget, { letterSpacing: ls, caps, measure });
    const widest = Math.max(...lines.map((l) => estimateTextWidth(l, px, { letterSpacing: ls, caps, measure })));
    return { scale: name, px, lines, letterSpacing: ls, width: widest, overflow: widest > budget || lines.length > maxLines, shrunk: name !== steps[0] };
  };
  let last = attempt(steps[0]);
  for (let i = 1; i < steps.length && last.overflow; i++) last = attempt(steps[i]);
  return last;
}

/**
 * Box for a block whose FIRST baseline sits at `baseline`: top is the line
 * box top, so a caller that keys the node's y and h lands the baseline where
 * the recipe says. `centreCap` instead places the block so its cap-height
 * extent is centred on `centreY` (optical centring: the em box carries
 * descender space, so metric centring sits type visibly low).
 */
function blockBox(px, lineHeight, lines, { baseline = null, centreY = null } = {}) {
  const lh = lineHeight, h = Math.round(lines * lh * px);
  const asc = px * ((lh - 1) / 2 + GLYPH.ascent);
  let first;
  if (centreY != null) {
    const capBlock = px * GLYPH.cap + (lines - 1) * lh * px;
    first = centreY - capBlock / 2 + px * GLYPH.cap;
  } else first = baseline;
  return { top: Math.round(first - asc), h, baseline: Math.round(first), lastBaseline: Math.round(first + (lines - 1) * lh * px) };
}

const gap = (n, u) => round8(SPACE[n] * u);

/**
 * The recipes of section 6. Each declares the roles it takes, the beat kinds
 * it weighs for, and `place(roles, ctx)` which returns concrete boxes per
 * role plus the accent anchor. `ctx` = { grid, unit, draw, opts, target }.
 */
export const COMPOSITIONS = Object.freeze({
  'hero-bleed': {
    id: 'hero-bleed', when: 'terminal beat, logo, one-word title',
    roles: { required: ['headline'], optional: ['mark'] }, kinds: { hook: 0.35, outro: 0.6 },
    oncePerPiece: true, inkMax: 0.05,
    place(R, ctx) {
      const { grid: g, unit: u } = ctx;
      const budget = Math.round(g.W * 0.65);
      const oneLine = ctx.fit('headline', R.headline.text, { start: 'hero', floor: 'hero', budget, maxLines: 1, unit: u, measure: ctx.measure, lineHeight: 1 });
      const fit = oneLine.overflow ? { ...ctx.fit('headline', R.headline.text, { start: 'display-lg', floor: 'title', budget, maxLines: 2, unit: u, measure: ctx.measure, lineHeight: 1 }), shrunk: true } : oneLine;
      const alone = !R.mark;
      const centreY = g.kind === '9x16' ? g.centreY : g.Y + round8(g.H * (alone ? 0.46 : 0.49));
      const box = blockBox(fit.px, 1, fit.lines.length, { centreY });
      const w = Math.min(budget, g.safe.title.w);
      const out = { headline: role('headline', fit, { x: Math.round(g.X + (g.W - w) / 2), y: box.top, w, h: box.h, align: 'center', lineHeight: 1, baseline: box.baseline, style: 'hero' }) };
      if (R.mark) { const m = markSize(u); out.mark = { x: Math.round(g.X + (g.W - m) / 2), y: box.top - gap(9, u) - m, w: m, h: m }; }
      return { anchors: out, accentAnchor: { x: g.X + g.W / 2, y: box.baseline }, accentRole: 'headline' };
    },
  },
  'lower-third-left': {
    id: 'lower-third-left', when: 'names, roles, locations',
    roles: { required: ['headline'], optional: ['kicker', 'subhead', 'mark'] }, kinds: { 'lower-third': 0.7 },
    place(R, ctx) {
      const { grid: g, unit: u } = ctx;
      const x = g.kind === '16x9' ? g.X + round8(g.W * 0.10) : g.colLeft(1);
      const budget = Math.min(Math.round(g.W * 0.6), g.safe.title.x + g.safe.title.w - x);
      const name = ctx.fit('headline', R.headline.text, { start: 'title-sm', floor: 'body', budget, maxLines: 1, unit: u, measure: ctx.measure });
      let bottomBaseline = g.kind === '9x16' ? g.bandY(0.78) : g.anchorY(0.78);
      const out = {};
      const stack = [];
      if (R.subhead) stack.push(['subhead', ctx.fit('subhead', R.subhead.text, { start: 'body', floor: 'caption', budget, maxLines: 1, unit: u, measure: ctx.measure })]);
      if (R.kicker) stack.push(['kicker', ctx.fit('kicker', R.kicker.text, { start: 'label', floor: 'caption', budget, maxLines: 1, unit: u, caps: true, letterSpacing: 0.12, measure: ctx.measure })]);
      let cursorTop = null;
      for (const [r, fit] of stack) {
        const lh = lineHeightFor(fit.px);
        const box = cursorTop == null ? blockBox(fit.px, lh, 1, { baseline: bottomBaseline }) : blockBox(fit.px, lh, 1, { baseline: 0 });
        const top = cursorTop == null ? box.top : cursorTop - gap(5, u) - box.h;
        out[r] = role(r, fit, { x, y: top, w: budget, h: box.h, align: 'left', lineHeight: lh, baseline: top + (box.baseline - box.top) });
        cursorTop = top;
      }
      const nlh = lineHeightFor(name.px);
      const nbox = cursorTop == null ? blockBox(name.px, nlh, 1, { baseline: bottomBaseline }) : blockBox(name.px, nlh, 1, { baseline: 0 });
      const ntop = cursorTop == null ? nbox.top : cursorTop - gap(5, u) - nbox.h;
      out.headline = role('headline', name, { x, y: ntop, w: budget, h: nbox.h, align: 'left', lineHeight: nlh, baseline: ntop + (nbox.baseline - nbox.top), style: 'subhead-name' });
      out.headline.fontWeight = 700;
      if (R.mark) { const m = markSize(u); out.mark = { x: g.safe.title.x, y: g.safe.title.y, w: m, h: m }; }
      const warnings = [];
      if (out.kicker && out.kicker.width > name.width) warnings.push('the role line is longer than the name; the name should carry 60 to 70% of the length');
      return { anchors: out, accentAnchor: { x, y: out.headline.baseline }, accentRole: 'headline', warnings };
    },
  },
  'centred-raised': {
    id: 'centred-raised', when: 'quote, single statement, credit run',
    roles: { required: ['headline'], optional: ['kicker', 'subhead', 'mark'] }, kinds: { statement: 0.5, credit: 0.2, outro: 0.4 },
    shareMax: 0.25,
    place(R, ctx) {
      const { grid: g, unit: u } = ctx;
      const budget = Math.min(Math.round(g.W * 0.6), g.safe.title.w);
      const head = ctx.fit('headline', R.headline.text, { start: 'title', floor: 'title-sm', budget, maxLines: 3, unit: u, measure: ctx.measure });
      const parts = [];
      if (R.kicker) parts.push({ r: 'kicker', fit: ctx.fit('kicker', R.kicker.text, { start: 'label', floor: 'caption', budget, maxLines: 1, unit: u, caps: true, letterSpacing: 0.12, measure: ctx.measure }), gapAfter: gap(5, u) });
      parts.push({ r: 'headline', fit: head, gapAfter: gap(7, u) });
      if (R.subhead) parts.push({ r: 'subhead', fit: ctx.fit('subhead', R.subhead.text, { start: 'title-sm', floor: 'body', budget, maxLines: 2, unit: u, measure: ctx.measure }), gapAfter: 0 });
      return stackCentred(parts, g, u, g.centreY, budget, R.mark);
    },
  },
  'split-third': {
    id: 'split-third', when: 'headline with image or shape field',
    roles: { required: ['headline', 'field'], optional: ['subhead', 'kicker', 'mark'] }, kinds: { hook: 0.35, statement: 0.3 },
    place(R, ctx) {
      const { grid: g, unit: u, draw } = ctx;
      const mirrored = ctx.opts.side ? ctx.opts.side === 'right' : draw() < 0.5;
      const lowAnchor = ctx.opts.anchor ? ctx.opts.anchor === 'low' : draw() < 0.5;
      let typeX, typeW, fieldX, fieldW;
      if (g.kind === '9x16') {
        typeX = g.colLeft(1); typeW = g.colRight(g.columns) - typeX; fieldX = typeX; fieldW = typeW;
      } else if (!mirrored) {
        typeX = g.colLeft(g.col(1)); typeW = g.colRight(g.col(4)) - typeX; fieldX = g.colLeft(g.col(6)); fieldW = g.colRight(g.columns) - fieldX;
      } else {
        typeX = g.colLeft(g.col(9)); typeW = g.colRight(g.columns) - typeX; fieldX = g.colLeft(1); fieldW = g.colRight(g.col(7)) - fieldX;
      }
      const head = ctx.fit('headline', R.headline.text, { start: 'title', floor: 'title-sm', budget: typeW, maxLines: 3, unit: u, measure: ctx.measure });
      const baseline = g.kind === '9x16' ? g.bandY(lowAnchor ? 0.6 : 0.4) : g.anchorY(lowAnchor ? 0.6 : 0.4);
      const out = {};
      const hlh = lineHeightFor(head.px);
      const hbox = blockBox(head.px, hlh, head.lines.length, { baseline });
      out.headline = role('headline', head, { x: typeX, y: hbox.top, w: typeW, h: hbox.h, align: 'left', lineHeight: hlh, baseline: hbox.baseline });
      if (R.kicker) {
        const k = ctx.fit('kicker', R.kicker.text, { start: 'label', floor: 'caption', budget: typeW, maxLines: 1, unit: u, caps: true, letterSpacing: 0.12, measure: ctx.measure });
        const klh = lineHeightFor(k.px), kb = blockBox(k.px, klh, 1, { baseline: 0 });
        const top = hbox.top - gap(5, u) - kb.h;
        out.kicker = role('kicker', k, { x: typeX, y: top, w: typeW, h: kb.h, align: 'left', lineHeight: klh, baseline: top + (kb.baseline - kb.top) });
      }
      if (R.subhead) {
        const s = ctx.fit('subhead', R.subhead.text, { start: 'title-sm', floor: 'body', budget: typeW, maxLines: 3, unit: u, measure: ctx.measure });
        const slh = lineHeightFor(s.px), sb = blockBox(s.px, slh, s.lines.length, { baseline: 0 });
        const top = hbox.top + hbox.h + gap(7, u);
        out.subhead = role('subhead', s, { x: typeX, y: top, w: typeW, h: sb.h, align: 'left', lineHeight: slh, baseline: top + (sb.baseline - sb.top) });
      }
      if (g.kind === '9x16') {
        const fieldTop = lowAnchor ? g.band.top : (out.subhead ? out.subhead.y + out.subhead.h : hbox.top + hbox.h) + gap(9, u);
        const fieldBottom = lowAnchor ? (out.kicker ? out.kicker.y : hbox.top) - gap(9, u) : g.band.bottom;
        out.field = { x: fieldX, y: fieldTop, w: fieldW, h: Math.max(0, fieldBottom - fieldTop) };
      } else out.field = { x: fieldX, y: g.safe.title.y, w: fieldW, h: g.safe.title.h };
      if (R.mark) { const m = markSize(u); out.mark = { x: mirrored ? g.safe.title.x + g.safe.title.w - m : g.safe.title.x, y: g.safe.title.y, w: m, h: m }; }
      return { anchors: out, accentAnchor: { x: typeX, y: hbox.baseline }, accentRole: 'headline', variant: { mirrored, anchor: lowAnchor ? 'low' : 'high' } };
    },
  },
  'offset-grid': {
    id: 'offset-grid', when: 'headline plus subhead, stat plus label',
    roles: { required: ['headline|stat'], optional: ['subhead', 'kicker', 'mark'] }, kinds: { hook: 0.3, stat: 0.4, statement: 0.3 },
    place(R, ctx) {
      const { grid: g, unit: u, draw } = ctx;
      const primaryRole = R.stat ? 'stat' : 'headline';
      const px1 = g.colLeft(g.col(2)), pRight = g.colRight(g.col(8));
      const pW = pRight - px1;
      const lowAnchor = ctx.opts.anchor ? ctx.opts.anchor === 'low' : draw() < 0.5;
      const baseline = g.kind === '9x16' ? g.bandY(lowAnchor ? 0.6 : 0.4) : g.anchorY(lowAnchor ? 0.6 : 0.4);
      const prim = primaryRole === 'stat'
        ? ctx.fit('stat', R.stat.text, { start: 'display', floor: 'title', budget: pW, maxLines: 1, unit: u, measure: ctx.measure })
        : ctx.fit('headline', R.headline.text, { start: 'title', floor: 'title-sm', budget: pW, maxLines: 2, unit: u, measure: ctx.measure });
      const plh = lineHeightFor(prim.px);
      const pbox = blockBox(prim.px, plh, prim.lines.length, { baseline });
      const out = {};
      out[primaryRole] = role(primaryRole, prim, { x: px1, y: pbox.top, w: pW, h: pbox.h, align: 'left', lineHeight: plh, baseline: pbox.baseline });
      if (R.kicker) {
        const k = ctx.fit('kicker', R.kicker.text, { start: 'label', floor: 'caption', budget: pW, maxLines: 1, unit: u, caps: true, letterSpacing: 0.12, measure: ctx.measure });
        const klh = lineHeightFor(k.px), kb = blockBox(k.px, klh, 1, { baseline: 0 });
        const top = pbox.top - gap(5, u) - kb.h;
        out.kicker = role('kicker', k, { x: px1, y: top, w: pW, h: kb.h, align: 'left', lineHeight: klh, baseline: top + (kb.baseline - kb.top) });
      }
      if (R.subhead) {
        const sx = g.colLeft(g.col(3));
        const sW = Math.min(round8(pW * 0.7), pRight - sx);
        const s = ctx.fit('subhead', R.subhead.text, { start: 'title-sm', floor: 'body', budget: sW, maxLines: 3, unit: u, measure: ctx.measure });
        const slh = lineHeightFor(s.px), sb = blockBox(s.px, slh, s.lines.length, { baseline: 0 });
        const top = pbox.top + pbox.h + gap(7, u);
        out.subhead = role('subhead', s, { x: sx, y: top, w: sW, h: sb.h, align: 'left', lineHeight: slh, baseline: top + (sb.baseline - sb.top) });
      }
      if (R.mark) { const m = markSize(u); out.mark = { x: g.safe.title.x + g.safe.title.w - m, y: g.safe.title.y, w: m, h: m }; }
      return { anchors: out, accentAnchor: { x: px1, y: pbox.baseline }, accentRole: primaryRole, variant: { anchor: lowAnchor ? 'low' : 'high' } };
    },
  },
  'corner-diagonal': {
    id: 'corner-diagonal', when: 'paired credits, versus cards',
    roles: { required: ['headline', 'subhead'], optional: ['mark'] }, kinds: { credit: 0.3, 'lower-third': 0.3 },
    landscapeOnly: true,
    place(R, ctx) {
      const { grid: g, unit: u, draw } = ctx;
      const track = 0.08 + Math.round(draw() * 4) * 0.01;
      const budget = Math.round(g.W * 0.45);
      const A = ctx.fit('headline', R.headline.text, { start: 'title-sm', floor: 'body', budget, maxLines: 1, unit: u, caps: true, letterSpacing: track, measure: ctx.measure });
      const B = ctx.fit('subhead', R.subhead.text, { start: 'title-sm', floor: 'body', budget, maxLines: 1, unit: u, caps: true, letterSpacing: track, measure: ctx.measure });
      const alh = lineHeightFor(A.px), blh = lineHeightFor(B.px);
      const rightEdge = g.safe.title.x + g.safe.title.w;
      const aBase = g.Y + round8(g.H * 0.39), bBase = g.anchorY(0.78);
      const abox = blockBox(A.px, alh, 1, { baseline: aBase }), bbox = blockBox(B.px, blh, 1, { baseline: bBase });
      const bx = round8(g.safe.title.x + draw() * 58 * u);
      const out = {
        headline: role('headline', A, { x: rightEdge - budget, y: abox.top, w: budget, h: abox.h, align: 'right', lineHeight: alh, baseline: abox.baseline, style: 'subhead-name' }),
        subhead: role('subhead', B, { x: bx, y: bbox.top, w: budget, h: bbox.h, align: 'left', lineHeight: blh, baseline: bbox.baseline }),
      };
      out.headline.fontWeight = 700; out.headline.caps = true; out.subhead.caps = true;
      if (R.mark) { const m = markSize(u); out.mark = { x: g.safe.title.x, y: g.safe.title.y, w: m, h: m }; }
      return { anchors: out, accentAnchor: { x: rightEdge, y: abox.baseline }, accentRole: 'headline', variant: { tracking: r3(track) } };
    },
  },
  'held-negative-space': {
    id: 'held-negative-space', when: 'credits over footage, atmosphere cards',
    roles: { required: ['caption|subhead'], optional: ['mark'] }, kinds: { credit: 0.5 },
    tvOnly: true,
    place(R, ctx) {
      const { grid: g, unit: u, draw } = ctx;
      const text = (R.caption || R.subhead).text;
      const budget = round8(g.W * 0.21);
      const large = ctx.opts.size ? ctx.opts.size === 'body' : text.length <= 24;
      const fit = ctx.fit('caption', text, { start: large ? 'body' : 'caption', floor: 'caption', budget, maxLines: 4, unit: u, letterSpacing: 0.10, measure: ctx.measure });
      const quads = ['tl', 'tr', 'bl', 'br'];
      const quad = quads.includes(ctx.opts.quadrant) ? ctx.opts.quadrant : quads[Math.floor(draw() * 4)];
      const lh = lineHeightFor(fit.px);
      const box = blockBox(fit.px, lh, fit.lines.length, { baseline: 0 });
      const s = g.safe.title;
      const x = quad.endsWith('l') ? s.x : s.x + s.w - budget;
      const y = quad.startsWith('t') ? s.y : s.y + s.h - box.h;
      // Keyed as `caption` whichever input role fed it: the node the app writes
      // carries this key as its role, and the lint floors a caption at the
      // reference's 24 px allowance (typeFloorPx), which is what this card is.
      const key = 'caption';
      const out = { caption: role('caption', fit, { x, y, w: budget, h: box.h, align: quad.endsWith('l') ? 'left' : 'right', lineHeight: lh, baseline: y + (box.baseline - box.top), style: large ? 'body' : 'caption' }) };
      out[key].colorRole = 'text-secondary'; out[key].maxWhite = 0.9; out[key].minWhite = 0.42;
      if (R.mark) { const m = markSize(u); const mq = quad === 'tl' ? 'br' : 'tl'; out.mark = { x: mq === 'tl' ? s.x : s.x + s.w - m, y: mq === 'tl' ? s.y : s.y + s.h - m, w: m, h: m }; }
      return { anchors: out, accentAnchor: { x: quad.endsWith('l') ? x : x + budget, y: out[key].baseline }, accentRole: key, variant: { quadrant: quad }, emptyRegionMin: 0.4 };
    },
  },
  'stat-callout': {
    id: 'stat-callout', when: 'numbers, KPIs',
    roles: { required: ['stat'], optional: ['kicker', 'mark'] }, kinds: { stat: 0.6 },
    place(R, ctx) {
      const { grid: g, unit: u, draw } = ctx;
      const right = ctx.opts.col ? ctx.opts.col === 'right' : draw() < 0.5;
      const x = g.kind === '9x16' ? g.colLeft(1) : g.colLeft(g.col(right ? 9 : 2));
      const budget = g.safe.title.x + g.safe.title.w - x;
      const stat = ctx.fit('stat', R.stat.text, { start: 'display', floor: 'title', budget, maxLines: 1, unit: u, measure: ctx.measure });
      const baseline = g.kind === '9x16' ? g.centreY : g.anchorY(0.46);
      const slh = lineHeightFor(stat.px), sbox = blockBox(stat.px, slh, 1, { baseline });
      const out = { stat: role('stat', stat, { x, y: sbox.top, w: budget, h: sbox.h, align: 'left', lineHeight: slh, baseline: sbox.baseline }) };
      if (R.kicker) {
        const k = ctx.fit('kicker', R.kicker.text, { start: 'label', floor: 'caption', budget, maxLines: 1, unit: u, caps: true, letterSpacing: 0.12, measure: ctx.measure });
        const klh = lineHeightFor(k.px), kb = blockBox(k.px, klh, 1, { baseline: 0 });
        const top = sbox.top + sbox.h + gap(5, u);
        out.kicker = role('kicker', k, { x, y: top, w: budget, h: kb.h, align: 'left', lineHeight: klh, baseline: top + (kb.baseline - kb.top) });
      }
      if (R.mark) { const m = markSize(u); out.mark = { x: right ? g.safe.title.x : g.safe.title.x + g.safe.title.w - m, y: g.safe.title.y, w: m, h: m }; }
      return { anchors: out, accentAnchor: { x, y: sbox.baseline }, accentRole: 'stat', variant: { col: right ? 'right' : 'left' } };
    },
  },
});
export const RECIPE_IDS = Object.freeze(Object.keys(COMPOSITIONS));
export const BEAT_KINDS = Object.freeze(['hook', 'credit', 'stat', 'lower-third', 'statement', 'outro']);

const markSize = (u) => round8(96 * u);

function role(name, fit, box) {
  const style = ROLE_STYLES[box.style === 'hero' ? 'hero' : box.style === 'subhead-name' ? 'subhead' : box.style === 'body' ? 'body' : box.style === 'caption' ? 'caption' : name] || ROLE_STYLES.subhead;
  const out = {
    x: Math.round(box.x), y: Math.round(box.y), w: Math.round(box.w), h: Math.round(box.h),
    fontSize: fit.px, scale: fit.scale, fontWeight: style.weight, lineHeight: box.lineHeight, letterSpacing: r3(fit.letterSpacing),
    align: box.align, caps: !!style.caps, colorRole: style.colorRole, lines: fit.lines.length, text: fit.lines.join('\n'),
    baseline: Math.round(box.baseline), width: Math.round(fit.width), shrunk: fit.shrunk, overflow: fit.overflow, floor: fit.floor || null, textPad: 0,
  };
  return out;
}

/**
 * The placement context a recipe runs in. `fit` is fitText with the target's
 * type floor applied to BOTH ends of the ladder (typeFloorStep): the floor
 * step is lifted to it, and so is the start step when the recipe's own start
 * sits under it (a kicker starts at label; on a phone piece the floor is
 * title-sm and the ladder must begin there or the floor is a dead rung).
 * This is what makes the composer and ruleType agree by construction.
 */
function placeCtx(g, frame, target, draw, opts, measure) {
  const step = (name) => SCALE_STEPS.indexOf(name);
  const lift = (name, floorName) => (step(name) >= step(floorName) ? name : floorName);
  const fit = (roleName, text, o) => {
    const fl = typeFloorStep(frame, target, roleName).name;
    return { ...fitText(text, { ...o, unit: g.unit, measure, start: lift(o.start, fl), floor: lift(o.floor, fl) }), floor: fl };
  };
  return { grid: g, unit: g.unit, draw, opts, target, measure, fit };
}

function stackCentred(parts, g, u, centreY, budget, mark) {
  const boxes = parts.map((p) => ({ ...p, lh: p.r === 'headline' && p.fit.lines.length === 1 && p.fit.px >= TYPE_SCALE.display * u ? 1 : lineHeightFor(p.fit.px) }));
  for (const b of boxes) b.box = blockBox(b.fit.px, b.lh, b.fit.lines.length, { baseline: 0 });
  // cap-height extent of the whole stack, centred optically
  const capTopOff = (b) => (b.box.baseline - b.box.top) - b.fit.px * GLYPH.cap;
  let total = 0;
  boxes.forEach((b, i) => { total += (i === 0 ? b.box.h - capTopOff(b) : b.box.h) + (i < boxes.length - 1 ? b.gapAfter : 0); });
  const last = boxes[boxes.length - 1];
  total -= last.box.h - last.box.lastBaseline + last.box.top;
  let cursor = centreY - total / 2 - capTopOff(boxes[0]);
  const out = {};
  boxes.forEach((b, i) => {
    const top = Math.round(cursor);
    out[b.r] = role(b.r, b.fit, { x: Math.round(g.X + (g.W - budget) / 2), y: top, w: budget, h: b.box.h, align: 'center', lineHeight: b.lh, baseline: top + (b.box.baseline - b.box.top) });
    cursor += b.box.h + (i < boxes.length - 1 ? b.gapAfter : 0);
  });
  if (mark) { const m = markSize(u); out.mark = { x: Math.round(g.X + (g.W - m) / 2), y: out[boxes[0].r].y - gap(9, u) - m, w: m, h: m }; }
  return { anchors: out, accentAnchor: { x: g.X + g.W / 2, y: out.headline ? out.headline.baseline : centreY }, accentRole: 'headline' };
}

/** Whether a recipe takes exactly this role set: every required slot filled, nothing unplaceable. */
export function recipeAccepts(recipe, R) {
  const have = new Set(Object.keys(R));
  for (const req of recipe.roles.required) if (!req.split('|').some((r) => have.has(r))) return false;
  const allowed = new Set([...recipe.roles.required.flatMap((r) => r.split('|')), ...recipe.roles.optional]);
  for (const r of have) if (!allowed.has(r)) return false;
  return true;
}

/**
 * Seeded selection among the recipes that take these roles (section 6):
 *   1. filter by roles and by the beat kind's weight table (recipes the kind
 *      does not list get a small floor so a kind never empties the set);
 *   2. the previous card's recipe is excluded unless `run`;
 *   3. hero-bleed is removed once used, centred-raised once it holds 25% of cards;
 *   4. on a hard cut the candidate whose accent anchor is nearest the previous
 *      accent anchor is weighted 1.5x, so the eye does not return to centre;
 *   5. draw with the seed.
 * opts: { kind, previous, run, used: { recipeId: count }, cardCount, target, frame, prevAccent, hardCut }
 * Returns { recipe, candidates: [{ id, weight }], seed }.
 */
export function pickRecipe(roles, seed, opts = {}) {
  const R = canonicalRoles(roles);
  const o = isObj(opts) ? opts : {};
  const frame = isObj(o.frame) ? { x: num(o.frame.x), y: num(o.frame.y), w: Math.max(1, num(o.frame.w, 1920)), h: Math.max(1, num(o.frame.h, 1080)) } : { x: 0, y: 0, w: 1920, h: 1080 };
  const g = gridFor(frame);
  const target = o.target === 'phone' || o.target === 'tv' ? o.target : 'both';
  const kind = BEAT_KINDS.includes(o.kind) ? o.kind : null;
  const used = isObj(o.used) ? o.used : {};
  const cardCount = Math.max(0, num(o.cardCount));
  const previous = idOf(o.previous);
  let cands = RECIPE_IDS.filter((id) => recipeAccepts(COMPOSITIONS[id], R));
  cands = cands.filter((id) => !(COMPOSITIONS[id].landscapeOnly && g.kind === '9x16'));
  cands = cands.filter((id) => !(COMPOSITIONS[id].tvOnly && target === 'phone'));
  cands = cands.filter((id) => !(COMPOSITIONS[id].oncePerPiece && num(used[id]) > 0));
  cands = cands.filter((id) => !(COMPOSITIONS[id].shareMax && cardCount > 0 && num(used[id]) / cardCount >= COMPOSITIONS[id].shareMax));
  if (previous && !o.run && cands.length > 1) cands = cands.filter((id) => id !== previous);
  if (!cands.length) return { recipe: null, candidates: [], seed: hashSeed(seed) };
  const draw = rng(seed);
  const weighted = cands.map((id) => ({ id, weight: kind ? (COMPOSITIONS[id].kinds[kind] || 0.05) : 1 }));
  if (o.hardCut && isObj(o.prevAccent)) {
    // Each candidate is placed with a private draw so the anchor distance is
    // a property of the recipe, not of where the selection draw happens to be.
    let best = null;
    for (const c of weighted) {
      const placed = safePlace(COMPOSITIONS[c.id], R, placeCtx(g, frame, target, rng(`${hashSeed(seed)}:anchor`), {}, null));
      const d = placed && placed.accentAnchor ? Math.hypot(placed.accentAnchor.x - num(o.prevAccent.x), placed.accentAnchor.y - num(o.prevAccent.y)) : Infinity;
      if (!best || d < best.d) best = { c, d };
    }
    if (best && Number.isFinite(best.d)) best.c.weight *= 1.5;
  }
  const total = weighted.reduce((a, c) => a + c.weight, 0);
  let x = draw() * total;
  let pick = weighted[weighted.length - 1].id;
  for (const c of weighted) { x -= c.weight; if (x <= 0) { pick = c.id; break; } }
  return { recipe: pick, candidates: weighted.map((c) => ({ id: c.id, weight: r3(c.weight) })), seed: hashSeed(seed) };
}
function safePlace(recipe, R, ctx) { try { return recipe.place(R, ctx); } catch (_) { return null; } }

/**
 * Place text roles into a recipe. `recipeId` may be 'auto' (pickRecipe with
 * the same seed). opts: { seed, frame, target, measure, side, anchor, col,
 * quadrant, size, ...pickRecipe opts }. Returns
 *   { recipe, frame, grid, anchors: { role: { x, y, w, h, fontSize, ... } },
 *     accentAnchor, accentRole, variant, warnings, fit }
 * Every box is clamped into title safe; a box wider than title safe is shrunk
 * to it and reported. Every ladder is floored at the target's type floor
 * (typeFloorStep, the same number ruleType lints against), so a card this
 * returns at a target passes critique at that target; `fit[role].floor`
 * names the step. Positions are frame coordinates (the vector scene's world
 * coordinates when the frame is the stage).
 *
 * @returns {{ recipe: string | null, frame: { x: number, y: number, w: number, h: number },
 *   grid: Record<string, any>, anchors: Record<string, any>, accentAnchor: { x: number, y: number } | null,
 *   accentRole: string | null, variant: Record<string, any>, warnings: string[], fit: Record<string, any>, inkMax?: number }}
 */
export function composeCard(roles, recipeId, opts = {}) {
  const o = isObj(opts) ? opts : {};
  const R = canonicalRoles(roles);
  const frame = isObj(o.frame) ? { x: num(o.frame.x), y: num(o.frame.y), w: Math.max(1, num(o.frame.w, 1920)), h: Math.max(1, num(o.frame.h, 1080)) } : { x: 0, y: 0, w: 1920, h: 1080 };
  const g = gridFor(frame);
  const target = o.target === 'phone' || o.target === 'tv' ? o.target : 'both';
  const warnings = [];
  let id = typeof recipeId === 'string' ? recipeId : 'auto';
  if (id === 'auto' || !COMPOSITIONS[id]) {
    if (id !== 'auto') warnings.push(`unknown recipe "${id.slice(0, 40)}", chose one by seed`);
    const p = pickRecipe(R, o.seed, { ...o, frame, target });
    id = p.recipe;
    if (!id) return { recipe: null, frame, grid: g, anchors: {}, accentAnchor: null, accentRole: null, variant: {}, warnings: ['no recipe takes this role set'], fit: {} };
  }
  const recipe = COMPOSITIONS[id];
  if (!recipeAccepts(recipe, R)) warnings.push(`${id} does not take roles ${Object.keys(R).join(', ') || '(none)'}; unplaceable roles were dropped`);
  const RR = {};
  const allowed = new Set([...recipe.roles.required.flatMap((r) => r.split('|')), ...recipe.roles.optional]);
  for (const k of Object.keys(R)) if (allowed.has(k)) RR[k] = R[k];
  for (const req of recipe.roles.required) if (!req.split('|').some((r) => RR[r])) return { recipe: id, frame, grid: g, anchors: {}, accentAnchor: null, accentRole: null, variant: {}, warnings: [...warnings, `${id} needs ${req.replace('|', ' or ')}`], fit: {} };
  if (recipe.tvOnly && target === 'phone') warnings.push(`${id} is for TV and desktop delivery; its type is lifted to the phone floor, which crowds the card`);
  if (recipe.landscapeOnly && g.kind === '9x16') warnings.push(`${id} has no portrait variant; the pair is stacked`);
  const ctx = placeCtx(g, frame, target, rng(o.seed === undefined ? `${id}` : `${hashSeed(o.seed)}:${id}`), o, typeof o.measure === 'function' ? o.measure : null);
  const placed = recipe.place(RR, ctx);
  const s = g.safe.title;
  const fit = {};
  for (const r of Object.keys(placed.anchors)) {
    const a = placed.anchors[r];
    if (a.w > s.w) { warnings.push(`${r} is wider than title safe and was narrowed`); a.w = s.w; }
    if (a.h > s.h) a.h = s.h;
    const nx = clamp(a.x, s.x, s.x + s.w - a.w), ny = clamp(a.y, s.y, s.y + s.h - a.h);
    if (nx !== a.x || ny !== a.y) { if (a.baseline != null) a.baseline += ny - a.y; a.x = nx; a.y = ny; warnings.push(`${r} nudged inside title safe`); }
    if (TEXT_ROLES.includes(r) && a.overflow) warnings.push(`${r} still overflows at the smallest step of its ladder (${a.fontSize} px, the ${target} floor)`);
    if (a.fontSize) fit[r] = { fontSize: a.fontSize, scale: a.scale, lines: a.lines, shrunk: a.shrunk, overflow: a.overflow, floor: a.floor };
  }
  const out = { recipe: id, frame, grid: { kind: g.kind, columns: g.columns, margin: g.margin, gutter: g.gutter, column: g.column }, anchors: placed.anchors, accentAnchor: placed.accentAnchor, accentRole: placed.accentRole, variant: placed.variant || {}, warnings: [...warnings, ...(placed.warnings || [])], fit };
  if (recipe.inkMax) out.inkMax = recipe.inkMax;
  return out;
}
