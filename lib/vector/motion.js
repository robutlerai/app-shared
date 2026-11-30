/**
 * Motion — pure model for vector-editor enter/exit effects, slide transitions
 * and smart-animate matching.
 *
 * Everything here is data-in/data-out: no DOM, no Yjs, no WAAPI. Presets are
 * BUILDERS that return delta descriptors ({dx, dy, scale, blur, clip,
 * opacity}) rather than CSS strings, because the player must compose every
 * keyframe with the element's BASE transform (CSS `transform` overrides the
 * SVG `transform` ATTRIBUTE per SVG2, so a naive keyframe would teleport the
 * node to the origin). Keeping presets abstract also keeps them testable and
 * lets validateMotion enumerate them. The player (player.js) owns all
 * composition and playback; this module is shared by the player, the
 * inspector and the agent commands.
 *
 * Coordinate model mirrors scene.js: child x/y are LOCAL to the parent and
 * ancestors only translate, so a node's world top-left is the plain sum up
 * the parent chain.
 */

/** Named easings (CSS strings — consumed by WAAPI `easing`). */
export const EASINGS = {
  linear: 'linear',
  easeIn: 'cubic-bezier(0.4, 0, 1, 1)',
  easeOut: 'cubic-bezier(0, 0, 0.2, 1)',
  easeInOut: 'cubic-bezier(0.4, 0, 0.2, 1)',
  pop: 'cubic-bezier(0.34, 1.56, 0.64, 1)',
  soft: 'cubic-bezier(0.25, 0.1, 0.25, 1)',
};

/** Easing name or [x1,y1,x2,y2] array -> CSS easing string (unknown -> easeOut). */
export function easingCss(e) {
  if (Array.isArray(e) && e.length === 4 && e.every((v) => typeof v === 'number' && isFinite(v))) {
    return `cubic-bezier(${e.join(', ')})`;
  }
  return EASINGS[e] || EASINGS.easeOut;
}

const DIST = 24; // default travel distance (px / world units)

/**
 * Enter presets. Each builder takes the normalized spec ({distance, ...}) and
 * returns { frames: [start, settled], needsOriginCenter?, easing? }:
 *   - frames are DELTA descriptors; the settled frame must be the identity
 *     (dx/dy 0, scale 1, opacity 1, blur 0, open clip) so cancelling the
 *     animation lands exactly on doc truth.
 *   - needsOriginCenter: the player must scale about the node's own centre
 *     (transform-box: fill-box + transform-origin: center for the duration).
 *   - easing: preset-preferred easing, used when the author set none.
 * `draw-on` is a marker ({ drawOn: true }) — the player implements it with
 * getTotalLength()/stroke-dash keyframes on path leaves, which has no
 * delta-descriptor equivalent.
 */
export const ENTER_PRESETS = {
  // --- fades (a drift + fade) ---
  'fade': () => ({ frames: [{ opacity: 0 }, { opacity: 1 }] }),
  'fade-up': (s) => ({ frames: [{ opacity: 0, dy: +d(s) }, { opacity: 1, dy: 0 }] }),
  'fade-down': (s) => ({ frames: [{ opacity: 0, dy: -d(s) }, { opacity: 1, dy: 0 }] }),
  'fade-left': (s) => ({ frames: [{ opacity: 0, dx: +d(s) }, { opacity: 1, dx: 0 }] }),
  'fade-right': (s) => ({ frames: [{ opacity: 0, dx: -d(s) }, { opacity: 1, dx: 0 }] }),
  // --- slides (travel only, full opacity) ---
  'slide-up': (s) => ({ frames: [{ dy: +d(s) * 2 }, { dy: 0 }] }),
  'slide-down': (s) => ({ frames: [{ dy: -d(s) * 2 }, { dy: 0 }] }),
  'slide-left': (s) => ({ frames: [{ dx: +d(s) * 2 }, { dx: 0 }] }),
  'slide-right': (s) => ({ frames: [{ dx: -d(s) * 2 }, { dx: 0 }] }),
  // --- scale family ---
  'scale-in': () => ({ frames: [{ opacity: 0, scale: 0.85 }, { opacity: 1, scale: 1 }], needsOriginCenter: true }),
  'grow': () => ({ frames: [{ opacity: 0, scale: 0.5 }, { opacity: 1, scale: 1 }], needsOriginCenter: true }),
  'expand': () => ({ frames: [{ opacity: 0, scale: 0.01 }, { opacity: 1, scale: 1 }], needsOriginCenter: true, easing: 'easeOut' }),
  'pop': () => ({ frames: [{ opacity: 0, scale: 0.6 }, { opacity: 1, scale: 1 }], needsOriginCenter: true, easing: 'pop' }),
  'bounce-in': () => ({ frames: [{ opacity: 0, scale: 0.3 }, { opacity: 1, scale: 1 }], needsOriginCenter: true, easing: 'pop' }),
  'zoom-in': () => ({ frames: [{ opacity: 0, scale: 1.15 }, { opacity: 1, scale: 1 }], needsOriginCenter: true }),
  'zoom-blur': () => ({ frames: [{ opacity: 0, scale: 1.3, blur: 6 }, { opacity: 1, scale: 1, blur: 0 }], needsOriginCenter: true }),
  // --- drop / rise with overshoot ---
  'drop-in': (s) => ({ frames: [{ opacity: 0, dy: -d(s) * 3 }, { opacity: 1, dy: 0 }], easing: 'pop' }),
  'rise-in': (s) => ({ frames: [{ opacity: 0, dy: +d(s) * 3 }, { opacity: 1, dy: 0 }], easing: 'pop' }),
  // --- rotation ---
  'rotate-in': () => ({ frames: [{ opacity: 0, rot: -12, scale: 0.9 }, { opacity: 1, rot: 0, scale: 1 }], needsOriginCenter: true }),
  'spin-in': () => ({ frames: [{ opacity: 0, rot: -180, scale: 0.6 }, { opacity: 1, rot: 0, scale: 1 }], needsOriginCenter: true, easing: 'easeOut' }),
  'swing-in': () => ({ frames: [{ opacity: 0, rot: 10 }, { opacity: 1, rot: 0 }], needsOriginCenter: true, easing: 'pop' }),
  // --- flip (2D squash reads as a card flip) ---
  'flip-x': () => ({ frames: [{ opacity: 0, sy: 0 }, { opacity: 1, sy: 1 }], needsOriginCenter: true, easing: 'easeOut' }),
  'flip-y': () => ({ frames: [{ opacity: 0, sx: 0 }, { opacity: 1, sx: 1 }], needsOriginCenter: true, easing: 'easeOut' }),
  // --- blur ---
  'blur-in': () => ({ frames: [{ opacity: 0, blur: 8 }, { opacity: 1, blur: 0 }] }),
  'blur-up': (s) => ({ frames: [{ opacity: 0, blur: 8, dy: +d(s) }, { opacity: 1, blur: 0, dy: 0 }] }),
  // --- clip reveals ---
  'wipe': () => ({ frames: [{ clip: 'inset(0 100% 0 0)' }, { clip: 'inset(0 0 0 0)' }] }),
  'wipe-left': () => ({ frames: [{ clip: 'inset(0 0 0 100%)' }, { clip: 'inset(0 0 0 0)' }] }),
  'wipe-down': () => ({ frames: [{ clip: 'inset(100% 0 0 0)' }, { clip: 'inset(0 0 0 0)' }] }),
  'wipe-up': () => ({ frames: [{ clip: 'inset(0 0 100% 0)' }, { clip: 'inset(0 0 0 0)' }] }),
  'iris': () => ({ frames: [{ clip: 'circle(0%)' }, { clip: 'circle(140%)' }], easing: 'easeOut' }),
  'reveal-center': () => ({ frames: [{ clip: 'inset(0 50% 0 50%)' }, { clip: 'inset(0 0 0 0)' }] }),
  // --- vector-native: stroke draws itself on ---
  'draw-on': () => ({ drawOn: true }),
};

/** Exit presets — first frame is the identity (the node exits FROM doc truth). */
export const EXIT_PRESETS = {
  'fade': () => ({ frames: [{ opacity: 1 }, { opacity: 0 }] }),
  'fade-up': (s) => ({ frames: [{ opacity: 1, dy: 0 }, { opacity: 0, dy: -d(s) }] }),
  'fade-down': (s) => ({ frames: [{ opacity: 1, dy: 0 }, { opacity: 0, dy: +d(s) }] }),
  'fade-left': (s) => ({ frames: [{ opacity: 1, dx: 0 }, { opacity: 0, dx: -d(s) }] }),
  'fade-right': (s) => ({ frames: [{ opacity: 1, dx: 0 }, { opacity: 0, dx: +d(s) }] }),
  'slide-up': (s) => ({ frames: [{ dy: 0 }, { dy: -d(s) * 2 }] }),
  'slide-down': (s) => ({ frames: [{ dy: 0 }, { dy: +d(s) * 2 }] }),
  'scale-out': () => ({ frames: [{ opacity: 1, scale: 1 }, { opacity: 0, scale: 0.9 }], needsOriginCenter: true }),
  'collapse': () => ({ frames: [{ opacity: 1, scale: 1 }, { opacity: 0, scale: 0.01 }], needsOriginCenter: true, easing: 'easeIn' }),
  'zoom-out': () => ({ frames: [{ opacity: 1, scale: 1 }, { opacity: 0, scale: 1.1 }], needsOriginCenter: true }),
  'spin-out': () => ({ frames: [{ opacity: 1, rot: 0, scale: 1 }, { opacity: 0, rot: 180, scale: 0.6 }], needsOriginCenter: true }),
  'flip-out': () => ({ frames: [{ opacity: 1, sy: 1 }, { opacity: 0, sy: 0 }], needsOriginCenter: true }),
  'blur-out': () => ({ frames: [{ opacity: 1, blur: 0 }, { opacity: 0, blur: 8 }] }),
  'drop-out': (s) => ({ frames: [{ opacity: 1, dy: 0 }, { opacity: 0, dy: +d(s) * 3 }], easing: 'easeIn' }),
};

const d = (s) => { const v = s && Number(s.distance); return isFinite(v) && v > 0 ? v : DIST; };

/**
 * Hover presets — the `to` state a node animates toward on pointer-over (and
 * reverses on pointer-out) in the player. Props: scale, dx, dy, rot, opacity,
 * brightness (filter), shadow (0 none | 1 lift | 2 glow). A named preset is
 * the common path; `motion.hover.to` can still override any prop for a custom
 * feel. All are one-shot (forward on enter, reverse on leave) — no loops.
 */
export const HOVER_PRESETS = {
  'grow': { to: { scale: 1.06 } },
  'shrink': { to: { scale: 0.94 } },
  'pop': { to: { scale: 1.12 }, easing: 'pop' },
  'zoom': { to: { scale: 1.2 } },
  'press': { to: { scale: 0.95 } },
  'jump': { to: { dy: -8 }, easing: 'pop' },
  'lift': { to: { dy: -4, shadow: 1 } },
  'float': { to: { dy: -3 } },
  'rise': { to: { dy: -6 } },
  'nudge-right': { to: { dx: 4 } },
  'nudge-left': { to: { dx: -4 } },
  'tilt': { to: { rot: 4 } },
  'tilt-left': { to: { rot: -4 } },
  'rotate': { to: { rot: 10 } },
  'wobble': { to: { rot: 3, scale: 1.03 }, easing: 'pop' },
  'glow': { to: { shadow: 2 } },
  'brighten': { to: { brightness: 1.15 } },
  'dim': { to: { opacity: 0.6 } },
  'fade': { to: { opacity: 0.8 } },
  'grow-glow': { to: { scale: 1.05, shadow: 2 } },
  'lift-pop': { to: { dy: -5, scale: 1.04, shadow: 1 }, easing: 'pop' },
};

/** Resolve a hover spec (preset and/or custom `to`) to its effective `to`. */
export function resolveHover(spec) {
  if (!spec || typeof spec !== 'object') return null;
  const p = spec.preset && HOVER_PRESETS[spec.preset];
  const to = { ...((p && p.to) || {}), ...(spec.to || {}) };
  if (!Object.keys(to).length) return null;
  return { to, durMs: spec.durMs || (p && p.durMs) || 150, easing: spec.easing || (p && p.easing) || 'easeOut' };
}

export const TRANSITIONS = ['none', 'fade', 'slide-l', 'slide-r', 'slide-u', 'slide-d', 'push-l', 'push-r', 'push-u', 'push-d', 'zoom', 'smart'];

export const DEFAULT_TRANSITION = { type: 'fade', durMs: 300, easing: 'easeInOut' };

// A reverse-edge transition replays with its travel direction mirrored so
// "back" feels like undoing "forward" (zoom flips via the `backwards` flag).
const FLIP = { 'slide-l': 'slide-r', 'slide-r': 'slide-l', 'slide-u': 'slide-d', 'slide-d': 'slide-u', 'push-l': 'push-r', 'push-r': 'push-l', 'push-u': 'push-d', 'push-d': 'push-u' };

/**
 * Transition for the fromId -> toId navigation. Precedence: the flow edge's
 * own `transition` > docDefaults.defaultTransition > DEFAULT_TRANSITION.
 * With no forward edge, a REVERSE edge (toId -> fromId, i.e. we are walking
 * the deck backwards) supplies its transition direction-flipped and marks
 * `backwards` so symmetric types (zoom) can invert too.
 */
export function resolveTransition(fromId, toId, nodes, docDefaults) {
  const base = { ...DEFAULT_TRANSITION, ...((docDefaults && docDefaults.defaultTransition) || null) };
  let fwd = null, rev = null;
  for (const id in nodes) {
    const e = nodes[id];
    if (!e || e.type !== 'edge' || !e.transition) continue;
    if (e.meta && e.meta.flow === false) continue;
    if (e.source === fromId && e.target === toId) fwd = fwd || e;
    else if (e.source === toId && e.target === fromId) rev = rev || e;
  }
  if (fwd) {
    const t = { ...base, ...fwd.transition };
    return { type: t.type, durMs: t.durMs, easing: t.easing, backwards: false };
  }
  if (rev) {
    const t = { ...base, ...rev.transition };
    return { type: FLIP[t.type] || t.type, durMs: t.durMs, easing: t.easing, backwards: true };
  }
  return { type: base.type, durMs: base.durMs, easing: base.easing, backwards: false };
}

/** World top-left: sum of local x/y up the parent chain (cycle-guarded). */
export function worldTopLeftOf(id, nodes) {
  let x = 0, y = 0;
  const seen = new Set();
  let cur = nodes[id];
  while (cur && cur.id != null && !seen.has(cur.id)) {
    seen.add(cur.id);
    x += cur.x || 0; y += cur.y || 0;
    cur = cur.parent != null ? nodes[cur.parent] : null;
  }
  return { x, y };
}

/** Node's box relative to a frame's world top-left (for FLIP deltas). */
export function frameRelBox(id, frameId, nodes) {
  const nw = worldTopLeftOf(id, nodes), fw = worldTopLeftOf(frameId, nodes);
  const n = nodes[id] || {};
  return { x: nw.x - fw.x, y: nw.y - fw.y, w: n.w || 0, h: n.h || 0, rotation: n.rotation || 0 };
}

// Descendants of a root in deterministic z-order (numeric `order`, id tiebreak),
// any depth, edges excluded (they are annotations, never rendered content).
function descendantsOf(rootId, nodes) {
  const kids = new Map();
  for (const id in nodes) {
    const n = nodes[id];
    if (!n || n.type === 'edge' || n.parent == null) continue;
    if (!kids.has(n.parent)) kids.set(n.parent, []);
    kids.get(n.parent).push(n);
  }
  for (const list of kids.values()) list.sort((a, b) => ((a.order || 0) - (b.order || 0)) || (a.id < b.id ? -1 : 1));
  const out = [];
  const seen = new Set([rootId]);
  const walk = (pid) => {
    for (const n of kids.get(pid) || []) {
      if (seen.has(n.id)) continue; // corrupt parent cycles must not hang the player
      seen.add(n.id);
      out.push(n);
      walk(n.id);
    }
  };
  walk(rootId);
  return out;
}

/**
 * Smart-animate matching between two frames' descendants (any depth, the
 * frames themselves excluded). Precedence:
 *   1. equal `meta.motionKey` — the explicit authoring handle; first node per
 *      key per side in z-order wins so accidental duplicates stay stable;
 *   2. exact trimmed `name`, but only when that name appears EXACTLY ONCE in
 *      each frame (dups are ambiguous — better no tween than a wrong one).
 * Empty names never match. Unmatched nodes fall out as enterOnly / exitOnly.
 */
export function matchSmart(fromFrameId, toFrameId, nodes) {
  const from = descendantsOf(fromFrameId, nodes);
  const to = descendantsOf(toFrameId, nodes);
  const usedFrom = new Set(), usedTo = new Set();
  const pairs = [];

  const keyed = (list) => {
    const m = new Map();
    for (const n of list) {
      const k = n.meta && n.meta.motionKey;
      if (k != null && k !== '' && !m.has(k)) m.set(k, n);
    }
    return m;
  };
  const kFrom = keyed(from), kTo = keyed(to);
  for (const [k, a] of kFrom) {
    const b = kTo.get(k);
    if (b) { pairs.push({ fromId: a.id, toId: b.id }); usedFrom.add(a.id); usedTo.add(b.id); }
  }

  const named = (list, used) => {
    const count = new Map(), first = new Map();
    for (const n of list) {
      if (used.has(n.id)) continue;
      const name = typeof n.name === 'string' ? n.name.trim() : '';
      if (!name) continue;
      count.set(name, (count.get(name) || 0) + 1);
      if (!first.has(name)) first.set(name, n);
    }
    return { count, first };
  };
  const nFrom = named(from, usedFrom), nTo = named(to, usedTo);
  for (const [name, a] of nFrom.first) {
    if (nFrom.count.get(name) !== 1 || nTo.count.get(name) !== 1) continue;
    const b = nTo.first.get(name);
    if (b) { pairs.push({ fromId: a.id, toId: b.id }); usedFrom.add(a.id); usedTo.add(b.id); }
  }

  return {
    pairs,
    enterOnly: to.filter((n) => !usedTo.has(n.id)).map((n) => n.id),
    exitOnly: from.filter((n) => !usedFrom.has(n.id)).map((n) => n.id),
  };
}

const num = (v, dflt) => { const n = Number(v); return isFinite(n) ? n : dflt; };
const clampNum = (v, lo, hi, dflt) => Math.min(hi, Math.max(lo, num(v, dflt)));

// Normalize an author-written enter spec to what the player consumes.
// Preset-preferred easing (pop) applies only when the author set none.
function normalizeEnter(spec, delayOverride) {
  const preset = spec && ENTER_PRESETS[spec.preset] ? spec.preset : 'fade';
  const built = ENTER_PRESETS[preset]({});
  return {
    preset,
    durMs: clampNum(spec && spec.durMs, 0, 10000, 400),
    delayMs: delayOverride != null ? delayOverride : clampNum(spec && spec.delayMs, 0, 10000, 0),
    easing: (spec && spec.easing != null) ? spec.easing : (built.easing || 'easeOut'),
    distance: clampNum(spec && spec.distance, 0, 10000, DIST),
  };
}

/**
 * Ordered enter plan for a frame: every descendant (any depth) with an ENTER
 * interaction, plus STAGGER propagation — a container (frame/group) whose enter
 * carries `stagger` does not animate itself; instead its DIRECT children
 * WITHOUT their own enter inherit the container's compiled interaction with
 * delay = container delay + index * stagger (index = z-order position among
 * the propagated children). Children with their own enter keep it untouched.
 * Hidden nodes never enter. Entries are { nodeId, compiled } (compiled =
 * compileInteraction output) sorted by effective delayMs (stable) so the
 * player can cap animated-node count on the earliest N. Reads both the new
 * interactions[] shape and legacy motion.enter via normalizeMotion.
 */
export function buildEnterPlan(frameId, nodes, _docDefaults) {
  const entries = [];
  const kids = new Map();
  for (const id in nodes) {
    const n = nodes[id];
    if (!n || n.type === 'edge' || n.parent == null) continue;
    if (!kids.has(n.parent)) kids.set(n.parent, []);
    kids.get(n.parent).push(n);
  }
  for (const list of kids.values()) list.sort((a, b) => ((a.order || 0) - (b.order || 0)) || (a.id < b.id ? -1 : 1));

  const enterOf = (n) => { const l = interactionsFor(n, 'enter'); return l.length ? compileInteraction(l[0]) : null; };
  const hasEnter = (n) => interactionsFor(n, 'enter').length > 0;
  const playable = (c) => c && (c.frames || c.drawOn); // media-only enter has neither

  const seen = new Set([frameId]);
  const cascade = (containerId, compiled) => {
    const baseDelay = compiled.delayMs; let i = 0;
    for (const c of kids.get(containerId) || []) {
      if (c.visible === false || hasEnter(c)) continue; // own enter wins in the walk
      seen.add(c.id);
      entries.push({ nodeId: c.id, compiled: { ...compiled, delayMs: baseDelay + i * compiled.stagger, stagger: 0 } });
      i++;
    }
  };
  const walk = (pid) => {
    for (const n of kids.get(pid) || []) {
      if (seen.has(n.id)) continue;
      seen.add(n.id);
      if (n.visible === false) continue; // hidden subtree: nothing enters
      const c = enterOf(n);
      const isContainer = n.type === 'frame' || n.type === 'group';
      if (c && isContainer && c.stagger > 0) cascade(n.id, c);
      else if (playable(c)) entries.push({ nodeId: n.id, compiled: c });
      walk(n.id);
    }
  };
  // The SLIDE frame's OWN enter+stagger cascades to its direct children (the
  // common case: set a staggered enter on the slide, its content flows in).
  const topC = nodes[frameId] ? enterOf(nodes[frameId]) : null;
  if (topC && topC.stagger > 0) cascade(frameId, topC);
  walk(frameId);
  entries.sort((a, b) => a.compiled.delayMs - b.compiled.delayMs); // stable: ties keep tree order
  return entries;
}

// ===================== INTERACTION MODEL =====================
// A node's motion is a LIST of interactions. Each pairs one TRIGGER with a
// STACK of atomic EFFECTS (which COMPOSE into a single delta keyframe pair)
// plus optional response actions. This supersedes the fixed enter/exit/hover/
// click SLOTS: stacking fade+scale+move+rotate is now several effects in one
// interaction, and scroll/proximity/signal are just other trigger kinds.
// Legacy slot-shaped motion migrates on read (normalizeMotion), so old docs
// and setMotion(enter:{...}) keep working. The player owns playback; this
// module only compiles interactions to the delta descriptors it consumes.

export const TRIGGER_KINDS = {
  enter:     { label: 'On enter',     category: 'in',     glyph: 'log-in',        hint: 'Plays when this element appears' },
  exit:      { label: 'On exit',      category: 'out',    glyph: 'log-out',       hint: 'Plays when this element leaves' },
  hover:     { label: 'On hover',     category: 'state',  glyph: 'mouse-pointer', hint: 'While the pointer is over this element' },
  press:     { label: 'On press',     category: 'pulse',  glyph: 'pointer',       hint: 'A quick press feedback on this element' },
  click:     { label: 'On click',     category: 'act',    glyph: 'hand',          hint: 'When this element is clicked' },
  drag:      { label: 'Draggable',    category: 'manip',  glyph: 'move',          hint: 'Drag this element in the player' },
  carousel:  { label: 'Carousel',     category: 'manip',  glyph: 'gallery-horizontal-end', hint: 'Its children swipe and snap like a carousel' },
  proximity: { label: 'Pointer near', category: 'drive',  glyph: 'radius',        hint: 'Shifts with the cursor for depth (parallax)' },
  scroll:    { label: 'On scroll',    category: 'scroll', glyph: 'mouse',         hint: 'As the viewer scrolls through the slide' },
  event:     { label: 'On event',     category: 'event',  glyph: 'radio',         hint: 'When another element sends this event' },
};

export const DRAG_AXES = ['x', 'y', 'both'];

export const NAV_ACTIONS = ['goto', 'next', 'back'];
export const MEDIA_ACTIONS = ['play', 'pause', 'toggle'];

// Effect primitives. `anim` effects contribute a DELTA (the affected /
// non-rest state); the player composes it against the base transform and the
// trigger CATEGORY decides direction (in: affected->identity, out:
// identity->affected, state/drive: identity<->affected). `act` effects fire
// once on click/press triggers. `center` scales about the node's own centre.
export const EFFECT_TYPES = {
  fade:   { anim: true, label: 'Fade',        glyph: 'contrast' },
  move:   { anim: true, label: 'Move',        glyph: 'move' },
  scale:  { anim: true, label: 'Scale',       glyph: 'maximize-2', center: true },
  rotate: { anim: true, label: 'Rotate',      glyph: 'rotate-cw',  center: true },
  blur:   { anim: true, label: 'Blur',        glyph: 'droplet' },
  bright: { anim: true, label: 'Brighten',    glyph: 'sun' },
  glow:   { anim: true, label: 'Glow',        glyph: 'sparkles' },
  wipe:   { anim: true, label: 'Wipe',        glyph: 'scissors' },
  draw:   { anim: true, label: 'Draw on',     glyph: 'pen-tool', drawOn: true },
  nav:    { act: true,  label: 'Go to slide', glyph: 'arrow-right' },
  url:    { act: true,  label: 'Open link',   glyph: 'external-link' },
  media:  { act: true,  label: 'Play media',  glyph: 'play-circle' },
  // RUN SCRIPT: the escape hatch for behaviour a delta cannot express — add a
  // row, fetch something, rearrange children. EVENT-TRIGGERED by construction:
  // it fires once on the gesture, on ONE peer, which is why an async, document
  // MUTATING script is safe here and would not be inside a render.
  script: { act: true,  label: 'Run script',  glyph: 'code' },
  toggle: { act: true,  label: 'Toggle show', glyph: 'eye' },
  emit:   { act: true,  label: 'Send event',  glyph: 'radio' },
  replay: { act: true,  label: 'Replay',      glyph: 'rotate-ccw' },
  // Interactive components: switch which VARIANT an instance shows. Click =
  // sticky toggle; hover/press = held while active, reverting after. Player
  // state only — the document is never written, so it plays in shared links.
  variant: { act: true, label: 'Switch variant', glyph: 'component' },
};

const WIPE_CLIPS = {
  right: 'inset(0 100% 0 0)', left: 'inset(0 0 0 100%)',
  down: 'inset(100% 0 0 0)', up: 'inset(0 0 100% 0)',
  iris: 'circle(0%)', center: 'inset(0 50% 0 50%)',
};

// One anim effect -> its affected-state delta.
function effectDelta(e) {
  switch (e.type) {
    case 'fade':   return { opacity: clampNum(e.opacity, 0, 1, 0) };
    case 'move':   { if (e.dx == null && e.dy == null) return { dy: DIST }; const d = {}; if (e.dx != null) d.dx = num(e.dx, 0); if (e.dy != null) d.dy = num(e.dy, 0); return d; }
    case 'scale':  return (e.sx != null || e.sy != null) ? { sx: clampNum(e.sx, 0.01, 10, 1), sy: clampNum(e.sy, 0.01, 10, 1) } : { scale: clampNum(e.scale, 0.01, 10, 0.85) };
    case 'rotate': return { rot: clampNum(e.deg, -1080, 1080, -12) };
    case 'blur':   return { blur: clampNum(e.px, 0, 100, 8) };
    case 'bright': return { brightness: clampNum(e.amount, 0, 4, 1.15) };
    case 'glow':   return { shadow: e.strong ? 2 : 1 };
    case 'wipe':   return { clip: (typeof e.clip === 'string' && e.clip) || WIPE_CLIPS[e.dir] || WIPE_CLIPS.right };
    default:       return null;
  }
}

// Identity frame covering exactly the channels present in `affected` (so
// composeKeyframes only tweens what an effect touched; cancel lands on truth).
function identityFor(affected) {
  const id = {};
  if ('opacity' in affected) id.opacity = 1;
  if ('dx' in affected) id.dx = 0;
  if ('dy' in affected) id.dy = 0;
  if ('scale' in affected) id.scale = 1;
  if ('sx' in affected) id.sx = 1;
  if ('sy' in affected) id.sy = 1;
  if ('rot' in affected) id.rot = 0;
  if ('blur' in affected) id.blur = 0;
  if ('brightness' in affected) id.brightness = 1;
  if ('shadow' in affected) id.shadow = 0;
  if ('clip' in affected) id.clip = 'inset(0 0 0 0)';
  return id;
}

function compileAction(e) {
  switch (e.type) {
    case 'nav':    return { do: 'nav', action: NAV_ACTIONS.indexOf(e.action) >= 0 ? e.action : 'goto', target: e.target != null ? String(e.target) : null, transition: e.transition != null ? String(e.transition) : null };
    case 'url':    return { do: 'url', href: String(e.href != null ? e.href : (e.target != null ? e.target : '')) };
    case 'media':  return { do: 'media', action: MEDIA_ACTIONS.indexOf(e.action) >= 0 ? e.action : 'toggle', target: e.target != null ? String(e.target) : null };
    case 'toggle': return { do: 'toggle', target: e.target != null ? String(e.target) : null };
    case 'emit':   return { do: 'emit', event: String(e.event != null ? e.event : (e.signal != null ? e.signal : '')) };
    case 'script': return { do: 'script', name: String(e.name != null ? e.name : ''), args: (e.args && typeof e.args === 'object') ? e.args : null };
    case 'replay': return { do: 'replay' };
    case 'variant': return { do: 'variant', axis: String(e.axis || 'state'), value: String(e.value != null ? e.value : ''), target: e.target != null ? String(e.target) : null };
    default:       return null;
  }
}

/**
 * Compile one interaction into what the player consumes: a merged delta
 * keyframe pair (or null for action-only interactions), timing, and any
 * response actions. Effects stack by channel union; the trigger category sets
 * play direction and reversibility.
 */
export function compileInteraction(ix) {
  const kind = (ix && ix.trigger && ix.trigger.kind) || 'enter';
  const cat = (TRIGGER_KINDS[kind] || {}).category || 'in';
  const affected = {};
  let center = false, drawOn = false;
  const actions = [];
  for (const e of (ix && ix.effects) || []) {
    const def = EFFECT_TYPES[e.type];
    if (!def) continue;
    if (def.drawOn) drawOn = true;
    else if (def.anim) { const d = effectDelta(e); if (d) { Object.assign(affected, d); if (def.center) center = true; } }
    else if (def.act) { const a = compileAction(e); if (a) actions.push(a); }
  }
  const hasDelta = Object.keys(affected).length > 0;
  let frames = null;
  if (hasDelta) {
    const id = identityFor(affected);
    const scrollOnce = cat === 'scroll' && ((ix && ix.trigger && ix.trigger.mode) !== 'scrub');
    // in / scroll-once (reveal): affected -> identity. out: identity -> affected.
    // state / drive / scroll-scrub: identity <-> affected (reversible/driven).
    frames = (cat === 'out') ? [id, affected] : (cat === 'in' || scrollOnce) ? [affected, id] : [id, affected];
  }
  return {
    kind, category: cat, frames, center, drawOn, actions,
    durMs: clampNum(ix && ix.durMs, 0, 20000, cat === 'out' ? 300 : cat === 'state' ? 160 : 400),
    delayMs: clampNum(ix && ix.delayMs, 0, 20000, 0),
    easing: (ix && ix.easing) || (cat === 'out' ? 'easeIn' : 'easeOut'),
    stagger: clampNum(ix && ix.stagger, 0, 4000, 0),
    amount: clampNum(ix && ix.amount, 0, 1, 0.2), // proximity depth
    reversible: cat === 'state' || cat === 'drive',
    eventName: kind === 'event' && ix && ix.trigger ? String(ix.trigger.name || '') : null,
  };
}

// ----- preset MACROS: expand a preset name to an effect stack (used to
// migrate legacy motion and to seed the inspector "add effect" menu). Derived
// from the existing preset builders so every preset is available as a macro
// with no parallel table to maintain.
function affectedToEffects(src) {
  const effects = [];
  if (src.opacity != null) effects.push({ type: 'fade', opacity: src.opacity });
  if (src.dx || src.dy) { const m = { type: 'move' }; if (src.dx) m.dx = src.dx; if (src.dy) m.dy = src.dy; effects.push(m); }
  if (src.sx != null || src.sy != null) effects.push({ type: 'scale', sx: src.sx != null ? src.sx : 1, sy: src.sy != null ? src.sy : 1 });
  else if (src.scale != null) effects.push({ type: 'scale', scale: src.scale });
  if (src.rot != null) effects.push({ type: 'rotate', deg: src.rot });
  if (src.blur != null) effects.push({ type: 'blur', px: src.blur });
  if (src.clip != null) effects.push({ type: 'wipe', clip: src.clip });
  return effects;
}
export function presetToEffects(name, kind) {
  const P = kind === 'exit' ? EXIT_PRESETS : ENTER_PRESETS;
  const built = (P[name] || P.fade)({});
  if (built.drawOn) return { effects: [{ type: 'draw' }], easing: built.easing };
  const src = kind === 'exit' ? built.frames[1] : built.frames[0]; // the affected endpoint
  return { effects: affectedToEffects(src), easing: built.easing };
}
export function hoverPresetToEffects(name) {
  const p = HOVER_PRESETS[name];
  if (!p) return { effects: [] };
  const to = p.to, effects = [];
  if (to.opacity != null) effects.push({ type: 'fade', opacity: to.opacity });
  if (to.dx || to.dy) effects.push({ type: 'move', dx: to.dx || 0, dy: to.dy || 0 });
  if (to.scale != null) effects.push({ type: 'scale', scale: to.scale });
  if (to.rot != null) effects.push({ type: 'rotate', deg: to.rot });
  if (to.brightness != null) effects.push({ type: 'bright', amount: to.brightness });
  if (to.shadow != null) effects.push({ type: 'glow', strong: to.shadow >= 2 });
  return { effects, easing: p.easing };
}

// ----- legacy slot -> interaction migration -----
function legacyEnterExit(kind, spec) {
  const P = kind === 'exit' ? EXIT_PRESETS : ENTER_PRESETS;
  const name = spec && P[spec.preset] ? spec.preset : 'fade';
  const { effects, easing } = presetToEffects(name, kind);
  if (spec && spec.distance != null && isFinite(Number(spec.distance)) && Number(spec.distance) !== DIST) {
    const k = Number(spec.distance) / DIST;
    for (const e of effects) if (e.type === 'move') { e.dx = (e.dx || 0) * k; e.dy = (e.dy || 0) * k; }
  }
  const ix = { trigger: { kind }, effects, easing: (spec && spec.easing) || easing };
  if (spec && spec.durMs != null) ix.durMs = spec.durMs;
  if (spec && spec.delayMs != null) ix.delayMs = spec.delayMs;
  if (kind === 'enter' && spec && spec.stagger != null) ix.stagger = spec.stagger;
  return ix;
}
function legacyHover(spec) {
  const rh = resolveHover(spec) || { to: {}, durMs: 150, easing: 'easeOut' };
  const to = rh.to, effects = [];
  if (to.opacity != null) effects.push({ type: 'fade', opacity: to.opacity });
  if (to.dx || to.dy) effects.push({ type: 'move', dx: to.dx || 0, dy: to.dy || 0 });
  if (to.scale != null) effects.push({ type: 'scale', scale: to.scale });
  if (to.rot != null) effects.push({ type: 'rotate', deg: to.rot });
  if (to.brightness != null) effects.push({ type: 'bright', amount: to.brightness });
  if (to.shadow != null) effects.push({ type: 'glow', strong: to.shadow >= 2 });
  return { trigger: { kind: 'hover' }, effects, durMs: rh.durMs, easing: rh.easing };
}
function legacyClick(spec) {
  const a = spec && spec.action, effects = [];
  if (a === 'goto' || a === 'next' || a === 'back') effects.push({ type: 'nav', action: a, target: spec.target });
  else if (a === 'url') effects.push({ type: 'url', href: spec.target });
  else if (a === 'play' || a === 'pause') effects.push({ type: 'media', action: a, target: spec.target });
  else if (a === 'toggle') effects.push({ type: 'toggle', target: spec.target });
  else if (a === 'replay') effects.push({ type: 'replay' });
  return { trigger: { kind: 'click' }, effects };
}

/**
 * Normalize any node.motion to { interactions: [...] }. Passes an already
 * interaction-shaped motion through clamping; otherwise migrates the legacy
 * enter/exit/hover/click/parallax/autoplay slots. Every interaction gets a
 * stable id so the inspector and agent commands can address it.
 */
export function normalizeMotion(m) {
  if (!m || typeof m !== 'object') return { interactions: [] };
  if (Array.isArray(m.interactions)) {
    const out = []; let i = 0;
    for (const raw of m.interactions) { const ix = clampInteraction(raw, i++); if (ix) out.push(ix); }
    return { interactions: out };
  }
  const list = [];
  if (m.enter) list.push(legacyEnterExit('enter', m.enter));
  if (m.exit) list.push(legacyEnterExit('exit', m.exit));
  if (m.hover) list.push(legacyHover(m.hover));
  if (m.click) list.push(legacyClick(m.click));
  if (m.parallax) list.push({ trigger: { kind: 'proximity' }, effects: [{ type: 'move', driven: true }], amount: clampNum(m.parallax, 0, 1, 0.2) });
  if (m.autoplay) list.push({ trigger: { kind: 'enter' }, effects: [{ type: 'media', action: 'play' }] });
  let i = 0;
  for (const x of list) x.id = 'ix' + (i++);
  return { interactions: list };
}

/** Compiled interactions of one kind for a node (reads either shape). */
export function interactionsFor(node, kind) {
  return normalizeMotion(node && node.motion).interactions.filter((ix) => (ix.trigger && ix.trigger.kind) === kind);
}

const EFFECT_RANGE = { opacity: [0, 1], dx: [-4000, 4000], dy: [-4000, 4000], scale: [0.01, 10], sx: [0.01, 10], sy: [0.01, 10], px: [0, 100], amount: [0, 4] };
function clampEffect(e) {
  if (!e || typeof e !== 'object' || !EFFECT_TYPES[e.type]) return null;
  const def = EFFECT_TYPES[e.type], out = { type: e.type };
  if (def.anim) {
    for (const k of ['opacity', 'dx', 'dy', 'scale', 'sx', 'sy', 'px', 'amount']) if (e[k] != null && EFFECT_RANGE[k]) out[k] = clampNum(e[k], EFFECT_RANGE[k][0], EFFECT_RANGE[k][1], 0);
    if (e.deg != null) out.deg = clampNum(e.deg, -1080, 1080, 0);
    if (e.dir != null) out.dir = String(e.dir);
    if (e.clip != null) out.clip = String(e.clip);
    if (e.strong) out.strong = true;
    if (e.driven) out.driven = true;
  } else {
    if (e.action != null) out.action = String(e.action);
    if (e.target != null) out.target = String(e.target);
    if (e.axis != null) out.axis = String(e.axis);
    if (e.value != null) out.value = String(e.value);
    if (e.transition != null) out.transition = String(e.transition);
    if (e.href != null) out.href = String(e.href);
    if (e.event != null) out.event = String(e.event); else if (e.signal != null) out.event = String(e.signal);
    if (e.name != null) out.name = String(e.name).slice(0, 60);
    if (e.args && typeof e.args === 'object' && !Array.isArray(e.args)) {
      // literals only: an arg map is data the author typed, never code
      const a9 = {}; let n9 = 0;
      for (const k9 in e.args) {
        if (n9++ >= 12) break;
        const v9 = e.args[k9];
        const t9 = typeof v9;
        if (t9 === 'string') a9[String(k9).slice(0, 40)] = v9.slice(0, 400);
        else if (t9 === 'number' || t9 === 'boolean') a9[String(k9).slice(0, 40)] = v9;
      }
      if (Object.keys(a9).length) out.args = a9;
    }
  }
  if (e.durMs != null) out.durMs = clampNum(e.durMs, 0, 20000, 400);
  if (e.delayMs != null) out.delayMs = clampNum(e.delayMs, 0, 20000, 0);
  if (e.easing != null) out.easing = String(e.easing);
  return out;
}
function clampInteraction(raw, idx) {
  if (!raw || typeof raw !== 'object') return null;
  // trigger may be a kind STRING ('exit') or an object ({ kind:'event', name })
  const rt = typeof raw.trigger === 'string' ? { kind: raw.trigger } : (raw.trigger || {});
  const kind = TRIGGER_KINDS[rt.kind] ? rt.kind : (TRIGGER_KINDS[raw.kind] ? raw.kind : 'enter');
  const trigger = { kind };
  if (kind === 'event' && rt.name != null) trigger.name = String(rt.name);
  if (kind === 'proximity' && rt.radius != null) trigger.radius = clampNum(rt.radius, 0, 5000, 0);
  if (kind === 'scroll') { trigger.mode = rt.mode === 'scrub' ? 'scrub' : 'once'; if (rt.start != null) trigger.start = clampNum(rt.start, 0, 1, 0); if (rt.end != null) trigger.end = clampNum(rt.end, 0, 1, 1); }
  if (kind === 'drag') { trigger.axis = DRAG_AXES.indexOf(rt.axis) >= 0 ? rt.axis : 'both'; if (rt.momentum) trigger.momentum = true; trigger.snap = rt.snap === 'none' ? 'none' : 'back'; if (rt.swipe) trigger.swipe = true; if (rt.bounds != null) trigger.bounds = clampNum(rt.bounds, 0, 20000, 0); }
  if (kind === 'carousel') { trigger.axis = rt.axis === 'y' ? 'y' : 'x'; if (rt.loop) trigger.loop = true; trigger.snap = rt.snap === 'none' ? 'none' : 'item'; }
  const effects = [];
  for (const e of Array.isArray(raw.effects) ? raw.effects : []) { const c = clampEffect(e); if (c) effects.push(c); }
  const ix = { id: raw.id != null ? String(raw.id) : ('ix' + idx), trigger, effects };
  if (raw.durMs != null) ix.durMs = clampNum(raw.durMs, 0, 20000, 400);
  if (raw.delayMs != null) ix.delayMs = clampNum(raw.delayMs, 0, 20000, 0);
  if (raw.easing != null) ix.easing = String(raw.easing);
  if (raw.stagger != null) ix.stagger = clampNum(raw.stagger, 0, 4000, 0);
  if (raw.amount != null) ix.amount = clampNum(raw.amount, 0, 1, 0.2);
  return ix;
}

/** Validate + clamp an interactions[] array (agent-facing). */
export function validateInteractions(list) {
  if (!Array.isArray(list)) return { ok: false, error: 'interactions must be an array' };
  const out = []; let i = 0;
  for (const raw of list) { const ix = clampInteraction(raw, i++); if (ix) out.push(ix); }
  return { ok: true, interactions: out };
}

const CLICK_ACTIONS = ['goto', 'next', 'back', 'url', 'toggle', 'replay', 'play', 'pause'];

/**
 * Shape-check + clamp a node.motion object before it is written to the doc.
 * Unknown presets/actions are rejected (the inspector and agent commands
 * surface the error string); numeric fields clamp instead of failing so
 * sloppy agent input still produces something playable. A `null` slot passes
 * through untouched — that is the "clear this effect" write.
 */
export function validateMotion(m) {
  if (m == null) return { ok: true, motion: null };
  if (typeof m !== 'object' || Array.isArray(m)) return { ok: false, error: 'motion must be an object' };
  // Interaction shape is authoritative when present: validate + clamp the list.
  if ('interactions' in m) {
    const v = validateInteractions(m.interactions);
    if (!v.ok) return { ok: false, error: v.error };
    return { ok: true, motion: v.interactions.length ? { interactions: v.interactions } : null };
  }
  const out = {};

  for (const slot of ['enter', 'exit']) {
    if (!(slot in m)) continue;
    const s = m[slot];
    if (s === null) { out[slot] = null; continue; }
    if (typeof s !== 'object') return { ok: false, error: `motion.${slot} must be an object or null` };
    const presets = slot === 'enter' ? ENTER_PRESETS : EXIT_PRESETS;
    if (!presets[s.preset]) return { ok: false, error: `unknown ${slot} preset: ${s.preset}` };
    const v = { preset: s.preset, durMs: clampNum(s.durMs, 0, 10000, 400), delayMs: clampNum(s.delayMs, 0, 10000, 0) };
    if (s.easing != null) v.easing = s.easing;
    if (s.distance != null) v.distance = clampNum(s.distance, 0, 10000, DIST);
    if (slot === 'enter' && s.stagger != null) v.stagger = clampNum(s.stagger, 0, 2000, 0);
    out[slot] = v;
  }

  if ('hover' in m) {
    const h = m.hover;
    if (h === null) out.hover = null;
    else if (typeof h !== 'object') return { ok: false, error: 'motion.hover must be an object or null' };
    else if (!h.preset && !(h.to && typeof h.to === 'object')) return { ok: false, error: 'motion.hover needs a preset or a `to` object' };
    else {
      if (h.preset != null && !HOVER_PRESETS[h.preset]) return { ok: false, error: `unknown hover preset: ${h.preset}` };
      out.hover = { durMs: clampNum(h.durMs, 0, 10000, 150) };
      if (h.preset) out.hover.preset = h.preset;
      if (h.easing != null) out.hover.easing = h.easing;
      if (h.to && typeof h.to === 'object') {
        const t = h.to, to = {};
        if (t.scale != null) to.scale = clampNum(t.scale, 0.05, 10, 1);
        if (t.opacity != null) to.opacity = clampNum(t.opacity, 0, 1, 1);
        if (t.dx != null) to.dx = clampNum(t.dx, -1000, 1000, 0);
        if (t.dy != null) to.dy = clampNum(t.dy, -1000, 1000, 0);
        if (t.rot != null) to.rot = clampNum(t.rot, -360, 360, 0);
        if (t.brightness != null) to.brightness = clampNum(t.brightness, 0, 4, 1);
        if (t.shadow != null) to.shadow = clampNum(t.shadow, 0, 2, 0);
        if (Object.keys(to).length) out.hover.to = to;
      }
    }
  }

  if ('click' in m) {
    const c = m.click;
    if (c === null) out.click = null;
    else if (typeof c !== 'object' || CLICK_ACTIONS.indexOf(c.action) < 0) return { ok: false, error: `click.action must be one of ${CLICK_ACTIONS.join('|')}` };
    else {
      out.click = { action: c.action };
      if (c.target != null) out.click.target = String(c.target);
    }
  }

  // autoplay: a media node plays when its slide becomes active (paused on leave)
  if ('autoplay' in m) { if (m.autoplay === null) out.autoplay = null; else out.autoplay = !!m.autoplay; }
  // parallax: cursor/scroll depth factor (0 none .. ~0.4 strong)
  if ('parallax' in m) { if (m.parallax === null) out.parallax = null; else out.parallax = clampNum(m.parallax, 0, 1, 0) || null; }

  return { ok: true, motion: out };
}

/** Shape-check + clamp an edge/doc transition object (null clears). */
export function validateTransition(t) {
  if (t == null) return { ok: true, transition: null };
  if (typeof t !== 'object' || Array.isArray(t)) return { ok: false, error: 'transition must be an object' };
  if (TRANSITIONS.indexOf(t.type) < 0) return { ok: false, error: `unknown transition type: ${t.type}` };
  const out = { type: t.type, durMs: clampNum(t.durMs, 0, 5000, DEFAULT_TRANSITION.durMs) };
  out.easing = t.easing != null ? t.easing : DEFAULT_TRANSITION.easing;
  return { ok: true, transition: out };
}
