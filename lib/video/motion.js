/**
 * motion.js: the motion and easing ARITHMETIC for the video apps. video-editor
 * and its video-3d fork import it from one pin so the applier in each cannot
 * drift the way their byte-copied handlers did. It implements the motion half
 * of the agent motion design reference (docs/internal/architecture, 2026-09-03)
 * and the critique appended to it. Where the two disagree the critique wins,
 * and each such place says so inline.
 *
 *   CURVES / EASES       the named curve set (section 4.5), by source and by role
 *   easeFor              role x feel -> curve: the default the applier stamps
 *   isFrontLoaded        the machine test for enter and move curves
 *   isBackLoaded         the mirror test for exit curves
 *   classifyKeys         which segment of a track ENTERS, EXITS, MOVES or HOLDS
 *   planStagger          per-index delays under the stagger budget (section 4.4)
 *   splitPropertyPlan    a preset as per-property windows, curves and the
 *                        distance-law duration (P2)
 *
 * Why this exists: the applier loop is the largest single tell in an
 * agent-drafted scene (cause 1 in the diagnosis). Every preset track without
 * an explicit ease inherited easeInOut, the symmetric curve every design
 * system rejects; exits were time-reversed entrances so pop's easeOut
 * DECELERATED into the exit; durations were a constant 400 to 500 ms
 * regardless of travel; every element shared t = 0; and one curve covered
 * opacity, position and scale alike, which is the "boxes sliding on rails"
 * read. Each of those is arithmetic the applier can do without the agent
 * knowing, so the arithmetic lives here rather than in two forked handlers.
 *
 * Pure: no DOM, no imports, unit-tested under tests/unit (the video motion
 * suite) against the exact code that ships. The path is not spelled out
 * because the bundler reads a widgets path string in a code file as an asset
 * the closure must contain.
 *
 * Every input is hostile: presets, keyframes and options arrive from the
 * agent command surface, which is user space. Nothing here throws on bad
 * input; it returns null, an empty result, or the safe default.
 */

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

// Caps on hostile sizes. A track with a million keys or a stagger over ten
// thousand ids is not a scene, it is a payload; the caps keep every loop here
// bounded without changing the answer for anything a real scene contains.
const MAX_KEYS = 4096;
const MAX_TRACKS = 16;
const MAX_STAGGER_N = 4096;

// ------------------------------------------------------------- curves ----

const curve = (x1, y1, x2, y2) => Object.freeze([x1, y1, x2, y2]);

/**
 * Published cubic-bezier control points, keyed by SOURCE. These are the
 * systems' own numbers (Material 3 motion tokens, Material 1 legacy curves,
 * Carbon productive and expressive, Atlassian ease-out bold, the back-out
 * pair) and are not tuned; tune by choosing, never by editing a value. Each
 * array is frozen so a caller cannot poison the table; easeFor and
 * resolveEase hand out copies.
 */
export const CURVES = Object.freeze({
  m3Standard: curve(0.2, 0, 0, 1),
  m3StandardDecelerate: curve(0, 0, 0, 1),
  m3StandardAccelerate: curve(0.3, 0, 1, 1),
  m3EmphasizedDecelerate: curve(0.05, 0.7, 0.1, 1),
  m3EmphasizedAccelerate: curve(0.3, 0, 0.8, 0.15),
  m1Decelerate: curve(0, 0, 0.2, 1),
  m1Accelerate: curve(0.4, 0, 1, 1),
  m1Sharp: curve(0.4, 0, 0.6, 1),
  carbonProductiveEntrance: curve(0, 0, 0.38, 0.9),
  carbonProductiveExit: curve(0.2, 0, 1, 0.9),
  carbonProductiveStandard: curve(0.2, 0, 0.38, 0.9),
  carbonExpressiveEntrance: curve(0, 0, 0.3, 1),
  carbonExpressiveExit: curve(0.4, 0.14, 1, 1),
  carbonExpressiveStandard: curve(0.4, 0.14, 0.3, 1),
  atlassianEaseOutBold: curve(0, 0.4, 0, 1),
  backOut: curve(0.34, 1.56, 0.64, 1),
  backOutSoft: curve(0.34, 1.3, 0.64, 1),
  linear: curve(0, 0, 1, 1),
});

/**
 * The same curves keyed by ROLE, using the section 4.5 token names without
 * the `ease.` prefix (so `{ease.move-soft}` resolves by stripping the
 * reference syntax). The source names are spread in as well so either
 * vocabulary resolves through one table.
 *
 * `enter-long` is not in the spec table: the critique observes that M3
 * emphasized-decelerate reaches most of its travel in the first ~15% of time,
 * which at the 480 to 900 ms narrative durations of the distance law is a
 * snap followed by half a second of creep (M3 specifies it for 400 to 600 ms
 * UI container transforms). Carbon's expressive entrance is the curve it
 * asks for above 500 ms; easeFor applies that gate.
 *
 * `emphasis` is the single-curve hero move (Carbon expressive standard, the
 * table's `move-expressive`). Material's two-segment emphasized spline is not
 * one bezier; EMPHASIZED and emphasizedKeys carry it as two keys.
 */
export const EASES = Object.freeze({
  enter: CURVES.m3EmphasizedDecelerate,
  'enter-soft': CURVES.m1Decelerate,
  'enter-long': CURVES.carbonExpressiveEntrance,
  exit: CURVES.m3EmphasizedAccelerate,
  'exit-soft': CURVES.m1Accelerate,
  move: CURVES.m3Standard,
  'move-soft': CURVES.carbonProductiveStandard,
  'move-expressive': CURVES.carbonExpressiveStandard,
  emphasis: CURVES.carbonExpressiveStandard,
  sharp: CURVES.m1Sharp,
  arrive: CURVES.atlassianEaseOutBold,
  overshoot: CURVES.backOut,
  'overshoot-soft': CURVES.backOutSoft,
  linear: CURVES.linear,
  ...CURVES,
});

/**
 * Material 3 emphasized, normalised to two segments: at 16.7% of the time
 * the value is 40% of the travel, the first segment on emphasized-accelerate
 * and the second on emphasized-decelerate. That is the published spline
 * expressed with the multi-key tracks the engine already samples, so it
 * needs no evaluator change.
 */
export const EMPHASIZED = Object.freeze({
  atFrac: 1 / 6,
  valueFrac: 0.4,
  first: CURVES.m3EmphasizedAccelerate,
  second: CURVES.m3EmphasizedDecelerate,
});

/** The two-key emphasized track from `from` to `to` over `durMs`, as
 *  `[{ atMs, v, ease }]` relative to the segment start. */
export function emphasizedKeys(from, to, durMs) {
  const a = num(from), b = num(to), d = num(durMs);
  if (a === null || b === null || d === null || d <= 0) return null;
  return [
    { atMs: 0, v: a, ease: EMPHASIZED.first.slice() },
    { atMs: Math.round(d * EMPHASIZED.atFrac), v: a + (b - a) * EMPHASIZED.valueFrac, ease: EMPHASIZED.second.slice() },
    { atMs: Math.round(d), v: b, ease: 'linear' },
  ];
}

// The engine's own names. They pass through resolveEase unchanged because the
// engine evaluates them natively and `hold` is not a bezier at all.
const LEGACY = new Set(['linear', 'hold', 'easeIn', 'easeOut', 'easeInOut']);

/**
 * Bound on the y control points. The spec says y is unbounded because
 * overshoot needs y > 1, and the engine will evaluate any number; but a
 * curve from user space with y = 1e9 sends a position track into orbit for
 * one frame and an opacity track far outside [0, 1]. The band admits every
 * published overshoot (back-out is 1.56) and every anticipation curve, and
 * refuses payloads. This is a hostile-input cap, not a design choice.
 */
const Y_MIN = -1, Y_MAX = 2;

function validCurve(arr) {
  if (!Array.isArray(arr) || arr.length !== 4) return null;
  // Array.from materialises holes as undefined. `arr.map` and `.some` both
  // SKIP holes, so `[0.2, , 0.8, 1]` (a double comma in an agent script) and
  // `new Array(4)` passed every check below and reached the bezier solver,
  // which wrote NaN into the keyframe track and the shared doc (review,
  // 2026-09-04). Every consumer of a curve goes through here.
  const c = Array.from(arr).map(num);
  if (c.some((v) => v === null)) return null;
  if (c[0] < 0 || c[0] > 1 || c[2] < 0 || c[2] > 1) return null;
  if (c[1] < Y_MIN || c[1] > Y_MAX || c[3] < Y_MIN || c[3] > Y_MAX) return null;
  return c;
}

const kebab = (s) => s.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();

/**
 * The P1 validator: what the set-keyframe handler should accept in place of
 * its five-name whitelist. Returns one of the five legacy names unchanged, a
 * fresh `[x1, y1, x2, y2]` for a token (`enter`, `enterSoft`, `move-soft`,
 * `{ease.exit}`, a source name such as `m3Standard`) or a valid array, and
 * null for anything else. Null means "fall back to the classified default",
 * never "fall back to easeInOut".
 */
export function resolveEase(input) {
  if (Array.isArray(input)) return validCurve(input);
  if (typeof input !== 'string' || input.length > 48) return null;
  let s = input.trim();
  if (LEGACY.has(s)) return s;
  s = s.replace(/^\{(.*)\}$/, '$1').replace(/^ease\./, '');
  if (!/^[A-Za-z][A-Za-z0-9-]*$/.test(s)) return null;
  const hit = (own(EASES, s) && EASES[s]) || (own(EASES, kebab(s)) && EASES[kebab(s)]);
  return hit ? hit.slice() : null;
}

// ------------------------------------------------------ the shape tests ----

/**
 * Tolerance for the loadedness tests. The spec's test is `x2 < 1 - x1`; in
 * floating point `1 - 0.42` is 0.5800000000000001, so CSS ease-in-out
 * (0.42, 0, 0.58, 1) would PASS the literal comparison, and it is the exact
 * curve the test exists to reject. Comparing x1 + x2 against 1 with a margin
 * makes every symmetric curve fail as intended.
 */
const LOAD_EPS = 1e-6;

/**
 * Front-loaded: the curve does most of its work early (x1 + x2 < 1). This is
 * the property every entrance and on-screen move needs; ease-in-out and
 * ease-in fail it, every decelerate curve passes.
 */
export function isFrontLoaded(c) {
  const v = validCurve(c);
  return !!v && v[0] + v[2] < 1 - LOAD_EPS;
}

/**
 * Back-loaded: the mirror (x1 + x2 > 1), which is what an EXIT needs. The
 * spec claims every non-linear curve in its table passes the front-loaded
 * test; that is false for its own exit, exit-soft and sharp, and it must be:
 * an accelerate curve is the time reversal of a decelerate curve, so its
 * control points sum above 1 by construction. An exit that passed the
 * front-loaded test would decelerate into the exit, which is cause 1.
 */
export function isBackLoaded(c) {
  const v = validCurve(c);
  return !!v && v[0] + v[2] > 1 + LOAD_EPS;
}

/**
 * The guard: null when `c` fits `role`, else a short reason. Enters, moves
 * and emphasis must be front-loaded; exits must be back-loaded and may not
 * overshoot (an exit that overshoots pulls the object back on screen before
 * it leaves).
 */
export function flagCurve(c, role = 'enter') {
  const v = validCurve(c);
  if (!v) return 'not a cubic-bezier: expected [x1, y1, x2, y2] with x in [0, 1]';
  const r = roleOf(role);
  if (r === 'exit') {
    if (v[1] > 1 || v[3] > 1) return 'exit curve overshoots (y above 1); overshoot is for entrances only';
    if (!isBackLoaded(v)) return 'exit curve is not back-loaded (x1 + x2 must be above 1)';
    return null;
  }
  if (!isFrontLoaded(v)) return `${r} curve is not front-loaded (x1 + x2 must be under 1)`;
  return null;
}

// --------------------------------------------------------------- easeFor ----

const ROLE_ALIAS = Object.freeze({
  enter: 'enter', in: 'enter', entrance: 'enter',
  exit: 'exit', out: 'exit',
  move: 'move',
  emphasis: 'emphasis', emphasized: 'emphasis', hero: 'emphasis',
});
const roleOf = (role) => (typeof role === 'string' && own(ROLE_ALIAS, role) ? ROLE_ALIAS[role] : 'move');

/**
 * Role x feel. `smooth`, `snappy` and `bouncy` are the P2 feels (M3 tokens
 * with no overshoot; the arrive curve and a shorter duration; overshoot on
 * entrances only). `productive` and `expressive` are Carbon's pair for
 * callers who want that vocabulary (dense informational motion versus hero
 * motion). Exits never overshoot under any feel: the exit column is the same
 * accelerate family everywhere.
 */
const FEELS = Object.freeze({
  smooth: { enter: 'enter', exit: 'exit', move: 'move', emphasis: 'move-expressive' },
  snappy: { enter: 'arrive', exit: 'exit', move: 'move', emphasis: 'move-expressive' },
  bouncy: { enter: 'overshoot', exit: 'exit', move: 'overshoot-soft', emphasis: 'overshoot' },
  productive: { enter: 'carbonProductiveEntrance', exit: 'carbonProductiveExit', move: 'carbonProductiveStandard', emphasis: 'carbonExpressiveStandard' },
  expressive: { enter: 'carbonExpressiveEntrance', exit: 'carbonExpressiveExit', move: 'carbonExpressiveStandard', emphasis: 'carbonExpressiveStandard' },
});
const feelOf = (feel) => (typeof feel === 'string' && own(FEELS, feel) ? feel : 'smooth');

/** Above this entrance length the smooth feel swaps to Carbon's expressive
 *  entrance (the critique's correction, see EASES). */
export const LONG_ENTER_MS = 500;

const SPATIAL_PROP = /^(x|y|w|h|rotation|scl|sclX|sclY)$|^effects\.\d{1,2}\.(x|y)$/;
/** Overshoot and anticipation only make sense on a property with a spatial
 *  reading. Opacity past 1 and a colour channel past 255 are clamp artefacts,
 *  not motion. */
export const isSpatialProp = (prop) => typeof prop === 'string' && SPATIAL_PROP.test(prop);

/**
 * The curve for `role` under `feel`. Unknown roles resolve to `move` (a
 * decelerating standard curve never jolts a visible element; the enter curve
 * can) and unknown feels to `smooth`, so the default is always a good one.
 * Options: `durMs` (the segment length, for the long-entrance gate), `prop`
 * (refuses overshoot on non-spatial tracks), `text` (the soft overshoot for
 * type, about 5% instead of 10%). Returns a fresh array every call.
 */
export function easeFor(role, feel = 'smooth', opts = {}) {
  const r = roleOf(role), f = feelOf(feel);
  const o = opts && typeof opts === 'object' ? opts : {};
  let name = FEELS[f][r];
  if (name.startsWith('overshoot')) {
    if (o.prop != null && !isSpatialProp(o.prop)) name = FEELS.smooth[r];
    else if (o.text) name = 'overshoot-soft';
  }
  if (f === 'smooth' && r === 'enter' && num(o.durMs) !== null && o.durMs > LONG_ENTER_MS) name = 'enter-long';
  return EASES[name].slice();
}

// ---------------------------------------------------------- classifyKeys ----

/**
 * How close a key must sit to a clip edge to count as being ON it. Keys and
 * clip edges are integer ms and anchored keys ride the edge exactly; 1 ms is
 * upsertKey's own dedupe epsilon.
 */
export const EDGE_TOL_MS = 1;

/** Opacity at or under this is "not there". */
const AWAY_OPACITY = 0.001;

/**
 * Normalise a clip span. Accepts the app's clip shape `{ tStart, dur }`,
 * `{ start, end }`, or `[start, end]`; null for anything else.
 */
export function spanOf(clipSpan) {
  if (!clipSpan || typeof clipSpan !== 'object') return null;
  let start, end;
  if (Array.isArray(clipSpan)) { start = num(clipSpan[0]); end = num(clipSpan[1]); }
  else if (num(clipSpan.tStart) !== null && num(clipSpan.dur) !== null) { start = clipSpan.tStart; end = clipSpan.tStart + clipSpan.dur; }
  else { start = num(clipSpan.start); end = num(clipSpan.end); }
  if (start === null || end === null || end < start) return null;
  return { start, end };
}

/**
 * Is `v` an "away" value for `prop`: the object is not on screen at it?
 * true / false when decidable, null when the property has no such notion or
 * the geometry needed to decide is missing. This is the critique's rule
 * (classify by value, not by position): opacity at 0, a scale below 1, or an
 * x / y that puts the whole box outside the stage rect. `opts.box` is the
 * node's `{ w, h }`, `opts.stage` the stage rect `{ x, y, w, h }`.
 */
export function isAwayValue(prop, v, opts = {}) {
  const o = opts && typeof opts === 'object' ? opts : {};
  const n = num(v);
  if (prop === 'opacity') return n === null ? null : n <= AWAY_OPACITY;
  if (prop === 'scl' || prop === 'sclX' || prop === 'sclY') return n === null ? null : n < 1 - 1e-6;
  if (prop === 'x' || prop === 'y') {
    const box = o.box, stage = o.stage;
    if (n === null || !box || !stage || typeof box !== 'object' || typeof stage !== 'object') return null;
    const size = num(prop === 'x' ? box.w : box.h);
    const s0 = num(prop === 'x' ? stage.x : stage.y);
    const sLen = num(prop === 'x' ? stage.w : stage.h);
    if (size === null || s0 === null || sLen === null) return null;
    return n + size <= s0 || n >= s0 + sLen;
  }
  return null;
}

const sameValue = (a, b) => a === b || (typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) < 1e-9);

/**
 * Per-key roles for one property track: `'enter' | 'exit' | 'move' | 'hold'
 * | 'none'`, aligned to the INPUT index so a caller writes
 * `keys[i].ease = easeFor(roles[i])` in place. The engine's `ease` names the
 * segment LEAVING a key, so the role at index i describes the segment from
 * key i to the next key in time order, and the last key is `'none'`: its
 * ease is a dead field the sampler never reads. The spec's P1 rule ("last key
 * resolves to exit") tagged that dead field; the exit curve belongs on the
 * second-to-last key, which is where this puts it.
 *
 * Decision order per segment, following the critique rather than the spec:
 *   1. equal values: `hold` (the curve is inert either way)
 *   2. by VALUE when `opts.prop` has an away notion and the geometry is
 *      present (see isAwayValue): away -> present is `enter`, present ->
 *      away is `exit`, else `move`. This is what keeps a punch-in (scale 1 to
 *      1.4 on an element already on screen) off the enter curve.
 *   3. by POSITION otherwise, conservatively: the first segment is `enter`
 *      only when it starts on the clip's start edge, the last is `exit` only
 *      when it ends on the clip's end edge, everything else is `move`.
 *      Without a span the spec's literal rule applies (first enters, last
 *      exits) because there is nothing better to go on.
 * A lone key has no segment yet, but at the moment the first key is set it
 * is also the last, so it gets the role it will have once a second key
 * arrives; the applier re-resolves on every upsert.
 *
 * `opts`: `{ prop, box, stage }`. Unsorted input is classified in time order
 * and reported by input index; entries without a finite `t` are `'none'`.
 */
export function classifyKeys(keys, clipSpan, opts = {}) {
  if (!Array.isArray(keys)) return [];
  const o = opts && typeof opts === 'object' ? opts : {};
  const span = spanOf(clipSpan);
  const roles = new Array(keys.length).fill('none');
  const idx = [];
  for (let i = 0; i < keys.length && i < MAX_KEYS; i++) {
    const k = keys[i];
    if (k && typeof k === 'object' && num(k.t) !== null) idx.push(i);
  }
  idx.sort((a, b) => (keys[a].t - keys[b].t) || (a - b));
  const n = idx.length;
  if (!n) return roles;
  const atStart = (t) => !!span && Math.abs(t - span.start) <= EDGE_TOL_MS;
  const atEnd = (t) => !!span && Math.abs(t - span.end) <= EDGE_TOL_MS;
  const away = (v) => isAwayValue(o.prop, v, o);
  if (n === 1) {
    const k = keys[idx[0]];
    const a = away(k.v);
    roles[idx[0]] = a === null ? ((!span || atStart(k.t)) ? 'enter' : 'move') : (a ? 'enter' : 'move');
    return roles;
  }
  for (let s = 0; s < n - 1; s++) {
    const k0 = keys[idx[s]], k1 = keys[idx[s + 1]];
    let role;
    if (sameValue(k0.v, k1.v)) role = 'hold';
    else {
      const a0 = away(k0.v), a1 = away(k1.v);
      if (a0 !== null && a1 !== null) role = a0 && !a1 ? 'enter' : (!a0 && a1 ? 'exit' : 'move');
      else if (s === 0 && (!span || atStart(k0.t))) role = 'enter';
      else if (s === n - 2 && (!span || atEnd(k1.t))) role = 'exit';
      else role = 'move';
    }
    roles[idx[s]] = role;
  }
  return roles;
}

// ----------------------------------------------------------- planStagger ----

/** Section 4.4 stagger tokens, ms. */
export const STAGGER = Object.freeze({ tight: 24, normal: 60, loose: 120, line: 140, word: 80, budget: 500 });

const ORDERS = new Set(['sequential', 'reverse', 'centerOut']);

/**
 * Sequential start offsets for `n` elements, as `{ delays, stepMs, lastMs,
 * spanMs, capped, order, overlap }`.
 *
 * `stepMs` (alias `stagger`) is a token name or a number, default `normal`
 * (60). The budget is the spec's `N x stagger <= budget` with `maxMs`
 * (default `stagger.budget`, 500) as the cap, and `totalMs` is the shot the
 * whole run must end inside: with `itemMs` (the per-item duration) the last
 * element must still finish before `totalMs`, so a long list on a short shot
 * compresses instead of running past its cut. `capped` says the step was
 * reduced. Orders: `sequential`, `reverse`, `centerOut` (ranks fan out from
 * the middle). `byX` and `byY` are a sort of the ids before the call, then
 * `sequential`.
 *
 * `overlap` is the raw step over the per-item duration (null without
 * `itemMs`), advisory only. The spec's overlap rule (30 to 70% of the item)
 * is neither enforced nor reported as a pass/fail: no shipped stagger token
 * reaches 0.3 against any shipped duration token (`loose` 120 over the 480
 * enter is 0.25, the default `normal` is 0.125), so a boolean was false on
 * every real call and carried no signal (review, 2026-09-04). The token
 * values are deliberate; a caller who wants the band passes a numeric step.
 */
export function planStagger(n, opts = {}) {
  const o = opts && typeof opts === 'object' ? opts : {};
  const count = clamp(Math.floor(num(n) || 0), 0, MAX_STAGGER_N);
  const raw = o.stepMs != null ? o.stepMs : o.stagger;
  let step = typeof raw === 'string' && own(STAGGER, raw) && raw !== 'budget' ? STAGGER[raw]
    : num(raw) !== null ? clamp(raw, 0, 5000) : STAGGER.normal;
  const itemMs = num(o.itemMs) !== null && o.itemMs > 0 ? o.itemMs : null;
  let budget = num(o.maxMs) !== null ? Math.max(0, o.maxMs) : STAGGER.budget;
  if (num(o.totalMs) !== null) budget = Math.min(budget, Math.max(0, o.totalMs - (itemMs || 0)));
  let capped = false;
  if (count > 1 && count * step > budget) { step = budget / count; capped = true; }
  const order = typeof o.order === 'string' && ORDERS.has(o.order) ? o.order : 'sequential';
  const rank = (i) => order === 'reverse' ? count - 1 - i
    : order === 'centerOut' ? Math.floor(Math.abs(i - (count - 1) / 2)) : i;
  const delays = [];
  for (let i = 0; i < count; i++) delays.push(Math.round(step * rank(i)));
  const lastMs = delays.length ? Math.max(...delays) : 0;
  const overlap = itemMs ? step / itemMs : null;
  return { delays, stepMs: step, lastMs, spanMs: lastMs + (itemMs || 0), capped, order, overlap };
}

// ------------------------------------------------------------- durations ----

/** Section 4.4 duration tokens, ms. Narrative motion, not interactive
 *  feedback, so the ceiling is editorial. */
export const DURATION = Object.freeze({
  flip: 80, quick: 160, move: 280, exit: 320, enter: 480, dim: 700, reveal: 800, holdMin: 1000, ambient: 8000,
});

/** The travel at which the duration tokens hold as written. */
export const REFERENCE_PX = 500;

function lawFor(role, f) {
  const r = roleOf(role);
  if (r === 'move') return clamp(DURATION.move * f, 120, 600);
  const enter = clamp(DURATION.enter * f, 240, 900);
  return r === 'exit' ? enter / 1.5 : enter;
}

/**
 * The distance law: `move = clamp(280 * sqrt(d / 500), 120, 600)`,
 * `enter = clamp(480 * sqrt(d / 500), 240, 900)`, `exit = enter / 1.5`. A
 * missing distance is the reference, so the tokens come back unchanged.
 * Unrounded; callers round once at the end.
 */
export function travelDuration(role, distancePx) {
  const d = num(distancePx) !== null && distancePx >= 0 ? distancePx : REFERENCE_PX;
  return lawFor(role, Math.sqrt(d / REFERENCE_PX));
}

/**
 * The same law for scale, with `sqrt(area ratio)` in place of `d / 500` as
 * the spec words it. The area ratio of a scale from a to b is (max/min)^2, so
 * its square root is the linear ratio and the law reads
 * `clamp(480 * sqrt(max / min), 240, 900)`. Ratios under 1 are inverted;
 * a zero factor is floored so a scale from 0 has a finite answer (the 900 ms
 * ceiling).
 */
export function scaleDuration(role, from, to) {
  const a = Math.max(Math.abs(num(from) === null ? 1 : from), 0.01);
  const b = Math.max(Math.abs(num(to) === null ? 1 : to), 0.01);
  const ratio = Math.max(a, b) / Math.min(a, b);
  return lawFor(role, Math.sqrt(ratio));
}

/**
 * Reading-speed hold: `max(1000 ms, chars / 17 per second)`. The critique's
 * first skipped item: a default, not a lint, because text leaving before it
 * can be read is the most common motion defect and this fixes it for every
 * existing call.
 */
export function holdMsForText(chars) {
  const c = Math.max(0, num(chars) === null ? 0 : chars);
  return Math.max(DURATION.holdMin, Math.round((c / 17) * 1000));
}

/**
 * Does `enter + hold + exit` fit the clip? The critique's budget object:
 * enter 480 + exit 320 + hold 1000 does not fit a 1500 ms clip, and the
 * applier must know that rather than silently truncating (`dur = min(durMs,
 * clip.dur)` was how the old loop hid it). `shortfallMs` is what the clip
 * needs to grow by, 0 when it fits.
 */
export function motionBudget({ enterMs = 0, exitMs = 0, holdMs = DURATION.holdMin, clipMs = 0 } = {}) {
  const e = Math.max(0, num(enterMs) || 0), x = Math.max(0, num(exitMs) || 0);
  const h = Math.max(0, num(holdMs) === null ? DURATION.holdMin : holdMs), c = Math.max(0, num(clipMs) || 0);
  const need = e + h + x;
  return { enterMs: e, holdMs: h, exitMs: x, clipMs: c, needMs: need, fits: need <= c, shortfallMs: Math.max(0, need - c) };
}

// ----------------------------------------------------- splitPropertyPlan ----

/**
 * The preset table, id-compatible with the engine's MOTION_PRESETS (the
 * suite pins the two together so an id the agent learned keeps meaning the
 * same motion). Labels are user-facing. There is deliberately no `durMs`
 * per preset: duration comes from the distance law, which is the point.
 */
export const PRESETS = Object.freeze({
  fade: { label: 'Fade', tracks: [{ prop: 'opacity', kind: 'mulBase', from: 0, to: 1 }] },
  pop: { label: 'Pop', tracks: [{ prop: 'opacity', kind: 'mulBase', from: 0, to: 1 }, { prop: 'scl', kind: 'abs', from: 0.6, to: 1 }] },
  zoom: { label: 'Zoom in', tracks: [{ prop: 'opacity', kind: 'mulBase', from: 0, to: 1 }, { prop: 'scl', kind: 'abs', from: 1.3, to: 1 }] },
  slideUp: { label: 'Slide up', tracks: [{ prop: 'opacity', kind: 'mulBase', from: 0, to: 1 }, { prop: 'y', kind: 'offFrac', from: 0.5, to: 0 }] },
  slideDown: { label: 'Slide down', tracks: [{ prop: 'opacity', kind: 'mulBase', from: 0, to: 1 }, { prop: 'y', kind: 'offFrac', from: -0.5, to: 0 }] },
  slideLeft: { label: 'Slide left', tracks: [{ prop: 'opacity', kind: 'mulBase', from: 0, to: 1 }, { prop: 'x', kind: 'offFrac', from: 0.5, to: 0 }] },
  slideRight: { label: 'Slide right', tracks: [{ prop: 'opacity', kind: 'mulBase', from: 0, to: 1 }, { prop: 'x', kind: 'offFrac', from: -0.5, to: 0 }] },
  spin: { label: 'Spin', tracks: [{ prop: 'opacity', kind: 'mulBase', from: 0, to: 1 }, { prop: 'rotation', kind: 'offAbs', from: -90, to: 0 }] },
});

const TRACK_KINDS = new Set(['mulBase', 'abs', 'offFrac', 'offAbs']);
const PRESET_PROP = /^(x|y|w|h|rotation|opacity|scl|sclX|sclY|blur)$/;

/**
 * Per-property windows as fractions of the travel duration (P2: "so nothing
 * shares a start and an end"): on an entrance opacity completes at 60% of
 * the travel and scale runs from 30% to 100%. The exit row is the time
 * mirror, which P2 leaves implicit: the object starts shrinking at once and
 * is still fully visible while it begins to leave, then fades over the last
 * 60%. A preset whose only track is opacity has no travel to be shorter
 * than, so its opacity runs the full window.
 */
export const WINDOWS = Object.freeze({
  enter: Object.freeze({ position: [0, 1], rotation: [0, 1], scale: [0.3, 1], opacity: [0, 0.6], other: [0, 1] }),
  exit: Object.freeze({ position: [0, 1], rotation: [0, 1], scale: [0, 0.7], opacity: [0.4, 1], other: [0, 1] }),
});

/** Snappy anticipation: a 10% counter-move (the middle of P2's 5 to 15%)
 *  over the first 80 ms, on entrances longer than 250 ms. */
const ANTICIPATE = Object.freeze({ frac: 0.1, ms: 80, minDurMs: 250 });

const propClass = (p) => (p === 'opacity' ? 'opacity'
  : (p === 'x' || p === 'y') ? 'position'
    : /^scl/.test(p) ? 'scale'
      : p === 'rotation' ? 'rotation' : 'other');

function cleanPreset(preset) {
  let id = 'custom', src = preset;
  if (typeof preset === 'string') {
    if (!own(PRESETS, preset)) return null;
    id = preset; src = PRESETS[preset];
  }
  if (!src || typeof src !== 'object' || !Array.isArray(src.tracks)) return null;
  const tracks = [], seen = new Set();
  for (const tr of src.tracks.slice(0, MAX_TRACKS)) {
    if (!tr || typeof tr !== 'object' || typeof tr.prop !== 'string') continue;
    const prop = tr.prop;
    if (!PRESET_PROP.test(prop) || seen.has(prop) || !TRACK_KINDS.has(tr.kind)) continue;
    const from = num(tr.from), to = num(tr.to);
    if (from === null || to === null) continue;
    seen.add(prop);
    tracks.push({ prop, kind: tr.kind, from, to });
  }
  if (!tracks.length) return null;
  return { id, label: typeof src.label === 'string' ? src.label.slice(0, 40) : id, tracks };
}

/** Pixels a track moves the object, or null when it is not a distance. */
function trackTravelPx(tr, sizePx) {
  const delta = Math.abs(tr.to - tr.from);
  const cls = propClass(tr.prop);
  if (cls === 'position') {
    if (tr.kind === 'offAbs' || tr.kind === 'abs') return delta;
    if (tr.kind === 'offFrac') return sizePx === null ? null : delta * sizePx;
    return null;
  }
  // Rotation as arc length at the half-size radius: a 90 degree spin of a
  // 400 px box carries its corner about 314 px, and that is what the eye
  // tracks.
  if (cls === 'rotation') return sizePx === null ? null : (delta * Math.PI / 180) * (sizePx / 2);
  return null;
}

/**
 * P2, the applier's arithmetic: a preset (an id from PRESETS or a preset
 * object) turned into per-property tracks with SPLIT windows and curves and
 * a duration from the distance law rather than a constant.
 *
 * `opts`:
 *   kind        'enter' | 'exit' (default enter); exits are the time mirror
 *               with exit curves, never a reversed entrance
 *   distancePx  travel of the position track; derived from `sizePx` and the
 *               track's fraction when absent; the reference (500) when both
 *               are absent so the duration tokens come back as written
 *   sizePx      the node's dimension along the travel axis (also the radius
 *               reference for rotation)
 *   feel        'smooth' | 'snappy' | 'bouncy' | 'productive' | 'expressive'
 *   durMs       explicit override of the law
 *   text        true for type (soft overshoot under bouncy)
 *
 * Returns null for an unknown or empty preset, else
 *   { preset, label, kind, feel, durMs, anchor, travelPx, tracks: [{ prop,
 *     kind, from, to, role, ease, window, startMs, endMs, keys }] }
 * where `keys` is `[{ atMs, v, ease }]` in time order relative to the window
 * start (`anchor` says which clip edge that is: enters start at the clip
 * start, exits end at the clip end so absolute t = clipEnd - durMs + atMs).
 * `v` is in the preset's own units; the applier maps it through the track
 * kind against the node's base value exactly as before. The last key's ease
 * is `'linear'` because the engine never reads it and the old stamp wrote
 * that, so re-stamping a scene does not churn every track.
 *
 * Curves: position, rotation and scale take the role curve under the feel
 * (easeFor). A two-axis slide gets its arc for free, x on `move` and y on the
 * role curve, as P2 describes. Opacity takes the quiet role curve
 * (`enter-soft` / `exit-soft`, Material 1 decelerate and accelerate) rather
 * than the emphasized pair: the emphasized entrance puts 70% of the value in
 * the first 5% of time, which on a 288 ms fade is a pop, and a fade wants to
 * be felt, not seen. Under the Carbon feels opacity takes Carbon's own
 * entrance and exit. Overshoot never lands on opacity or on an exit.
 */
export function splitPropertyPlan(preset, opts = {}) {
  const o = opts && typeof opts === 'object' ? opts : {};
  const p = cleanPreset(preset);
  if (!p) return null;
  const kind = roleOf(o.kind) === 'exit' ? 'exit' : 'enter';
  const feel = feelOf(o.feel);
  const text = !!o.text || o.nodeType === 'text' || o.nodeType === 'caption';
  const sizePx = num(o.sizePx) !== null && o.sizePx > 0 ? o.sizePx : null;
  const givenPx = num(o.distancePx) !== null && o.distancePx >= 0 ? o.distancePx : null;

  // The window is set by the longest spatial travel; the others fit inside.
  let lawMs = null, travelPx = null;
  for (const tr of p.tracks) {
    const cls = propClass(tr.prop);
    let ms = null;
    if (cls === 'position') {
      const px = givenPx !== null ? givenPx : trackTravelPx(tr, sizePx);
      if (travelPx === null || (px !== null && px > travelPx)) travelPx = px;
      ms = travelDuration(kind, px);
    } else if (cls === 'rotation') {
      ms = travelDuration(kind, givenPx !== null ? givenPx : trackTravelPx(tr, sizePx));
    } else if (cls === 'scale') {
      ms = scaleDuration(kind, tr.from, tr.to);
    }
    if (ms !== null && (lawMs === null || ms > lawMs)) lawMs = ms;
  }
  if (lawMs === null) lawMs = kind === 'exit' ? DURATION.exit : DURATION.enter;
  if (feel === 'snappy') lawMs *= 0.8;
  const durMs = num(o.durMs) !== null && o.durMs > 0 ? Math.round(clamp(o.durMs, DURATION.flip, 60000)) : Math.round(lawMs);

  const hasSpatial = p.tracks.some((t) => propClass(t.prop) !== 'opacity');
  const twoAxis = p.tracks.some((t) => t.prop === 'x') && p.tracks.some((t) => t.prop === 'y');
  const win = WINDOWS[kind];
  const carbon = feel === 'productive' || feel === 'expressive';
  const tracks = p.tracks.map((tr) => {
    const cls = propClass(tr.prop);
    const [f0, f1] = cls === 'opacity' && !hasSpatial ? [0, 1] : win[cls];
    const startMs = Math.round(f0 * durMs), endMs = Math.round(f1 * durMs);
    const from = kind === 'exit' ? tr.to : tr.from, to = kind === 'exit' ? tr.from : tr.to;
    let role = kind, ease;
    if (cls === 'opacity') {
      ease = carbon ? easeFor(kind, feel, { prop: tr.prop }) : EASES[kind === 'enter' ? 'enter-soft' : 'exit-soft'].slice();
    } else {
      if (twoAxis && tr.prop === 'x') role = 'move';
      ease = easeFor(role, feel, { prop: tr.prop, durMs: endMs - startMs, text });
    }
    let keys;
    const anticipate = kind === 'enter' && feel === 'snappy' && (cls === 'position' || cls === 'rotation')
      && endMs - startMs > ANTICIPATE.minDurMs;
    if (anticipate) {
      keys = [
        { atMs: startMs, v: from, ease: EASES.exit.slice() },
        { atMs: startMs + ANTICIPATE.ms, v: from + (from - to) * ANTICIPATE.frac, ease },
        { atMs: endMs, v: to, ease: 'linear' },
      ];
    } else {
      keys = [{ atMs: startMs, v: from, ease }, { atMs: endMs, v: to, ease: 'linear' }];
    }
    return { prop: tr.prop, kind: tr.kind, from, to, role, ease, window: [f0, f1], startMs, endMs, keys };
  });

  return {
    preset: p.id, label: p.label, kind, feel, durMs, anchor: kind === 'exit' ? 'end' : 'start', travelPx, tracks,
  };
}
