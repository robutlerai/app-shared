/**
 * Slides — pure derivation of a presentation from the scene graph.
 *
 * A SLIDE is a top-level frame that participates in the flow graph. A FLOW
 * EDGE is any `type:'edge'` node whose source AND target are both top-level
 * frames (an edge with `meta.flow === false` opts out — annotation arrows).
 * Presentation order is derived, never stored: agents and users link frames
 * with ordinary connectors and the deck follows. With NO flow edges at all,
 * every top-level non-variant frame joins in reading order, so any multi
 * frame doc is instantly presentable.
 *
 * VARIANT frames (node meta `variantOf: <baseFrameId>`) are design options
 * for a slide. They never join the deck order; the viewer walks them with
 * up/down. Pure module: no DOM, no Yjs — takes a plain `{ id: node }` map
 * (the shape `scene.allNodes()` returns) so it is unit-testable and shared
 * between the viewer, the player and the agent commands.
 */

/**
 * Frame size presets (world units = px).
 *
 * THE one preset list. The Design panel, the canvas size pill, the Frame
 * tool's panel, the deck-wide slide size and the agent `preset` / `size`
 * arguments all read it. (Until 2026-09-19 the inspector carried a second
 * list that disagreed with this one: its "Slide 16:9" was 1280x720 while new
 * slides were 1920x1080.) Keys are wire values: agents pass them and
 * `slideshow.size` stores them, so never rename one; add a new key instead.
 *
 * Decks and paper first, then the UI DESIGN TARGETS. Device sizes are LOGICAL
 * points (CSS px at 1x), which is what you lay out against, never the
 * hardware pixel count. Paper is 96 dpi CSS px, the unit the PDF export uses.
 * Breakpoints are the Tailwind scale because that is what most of the web is
 * actually built to.
 */
export const FRAME_PRESETS = {
  // decks
  '16:9': { w: 1920, h: 1080, label: 'Slide 16:9' },
  '4:3': { w: 1600, h: 1200, label: 'Slide 4:3' },
  'square': { w: 1080, h: 1080, label: 'Square' },
  'story': { w: 1080, h: 1920, label: 'Story' },
  // paper
  'a4': { w: 794, h: 1123, label: 'A4' },
  'a3': { w: 1123, h: 1587, label: 'A3' },
  'a5': { w: 559, h: 794, label: 'A5' },
  'letter': { w: 816, h: 1056, label: 'Letter' },
  'legal': { w: 816, h: 1344, label: 'Legal' },
  // phones
  'iphone-16-pro': { w: 402, h: 874, label: 'iPhone 16 Pro' },
  'iphone-16-pro-max': { w: 440, h: 956, label: 'iPhone 16 Pro Max' },
  'iphone-16': { w: 393, h: 852, label: 'iPhone 16' },
  'iphone-16-plus': { w: 430, h: 932, label: 'iPhone 16 Plus' },
  'iphone-se': { w: 375, h: 667, label: 'iPhone SE' },
  'pixel-9': { w: 412, h: 923, label: 'Pixel 9' },
  'galaxy-s24': { w: 360, h: 780, label: 'Galaxy S24' },
  // the width most mobile web traffic actually arrives at
  'mobile': { w: 360, h: 800, label: 'Mobile' },
  // tablets
  'ipad-pro-11': { w: 834, h: 1210, label: 'iPad Pro 11' },
  'ipad-pro-13': { w: 1024, h: 1366, label: 'iPad Pro 13' },
  'ipad': { w: 820, h: 1180, label: 'iPad' },
  'ipad-mini': { w: 744, h: 1133, label: 'iPad mini' },
  'tablet': { w: 768, h: 1024, label: 'Tablet' },
  // desktop and laptop
  'desktop': { w: 1440, h: 900, label: 'Desktop' },
  'desktop-hd': { w: 1920, h: 1080, label: 'Desktop HD' },
  'laptop': { w: 1280, h: 800, label: 'Laptop' },
  'macbook-14': { w: 1512, h: 982, label: 'MacBook Pro 14' },
  'macbook-air': { w: 1280, h: 832, label: 'MacBook Air 13' },
  // Tailwind breakpoints, so a responsive board is one command per column
  'bp-sm': { w: 640, h: 900, label: 'sm 640' },
  'bp-md': { w: 768, h: 1000, label: 'md 768' },
  'bp-lg': { w: 1024, h: 900, label: 'lg 1024' },
  'bp-xl': { w: 1280, h: 900, label: 'xl 1280' },
  'bp-2xl': { w: 1536, h: 960, label: '2xl 1536' },
  // watch
  'watch-45': { w: 396, h: 484, label: 'Apple Watch 45mm' },
};

/** Preset keys grouped for a picker, in the order a designer scans them. */
export const PRESET_GROUPS = [
  { name: 'Slides', keys: ['16:9', '4:3', 'square', 'story'] },
  { name: 'Paper', keys: ['a4', 'a3', 'a5', 'letter', 'legal'] },
  { name: 'Phone', keys: ['iphone-16-pro', 'iphone-16-pro-max', 'iphone-16', 'iphone-16-plus', 'iphone-se', 'pixel-9', 'galaxy-s24', 'mobile'] },
  { name: 'Tablet', keys: ['ipad-pro-11', 'ipad-pro-13', 'ipad', 'ipad-mini', 'tablet'] },
  { name: 'Desktop', keys: ['desktop', 'desktop-hd', 'laptop', 'macbook-14', 'macbook-air'] },
  { name: 'Breakpoint', keys: ['bp-sm', 'bp-md', 'bp-lg', 'bp-xl', 'bp-2xl'] },
  { name: 'Watch', keys: ['watch-45'] },
];

/** What a person reads for a preset key ("Slide 16:9", "iPhone 16 Pro"). */
export const presetLabel = (key) => (FRAME_PRESETS[key] && FRAME_PRESETS[key].label) || String(key);

/**
 * The preset a frame of `w` x `h` currently IS, so a picker can show it
 * instead of resetting to a placeholder after every pick.
 * Returns `{ key, turned }` or null (a custom size). `turned` = the frame is
 * the preset rotated a quarter turn (a landscape phone, a portrait slide).
 * Half a pixel of slack absorbs the float a resize leaves behind. Groups are
 * scanned in picker order, so when two presets share a size (Slide 16:9 and
 * Desktop HD are both 1920x1080) the one listed first wins.
 */
export function matchPreset(w, h) {
  const near = (a, b) => Math.abs((+a || 0) - b) <= 0.5;
  for (const g of PRESET_GROUPS) {
    for (const key of g.keys) {
      const p = FRAME_PRESETS[key];
      if (!p) continue;
      if (near(w, p.w) && near(h, p.h)) return { key, turned: false };
      if (p.w !== p.h && near(w, p.h) && near(h, p.w)) return { key, turned: true };
    }
  }
  return null;
}

/** 'portrait' | 'landscape' | 'square' for a box. */
export const orientationOf = (w, h) => (Math.abs((+w || 0) - (+h || 0)) <= 0.5 ? 'square' : (+w || 0) > (+h || 0) ? 'landscape' : 'portrait');

// meta.noSlide OPTS a frame OUT of the deck (filmstrip "remove from slides"):
// the frame stays on the canvas and is offered back through `unlinked`.
const isSlideFrame = (n) => n && n.type === 'frame' && n.parent == null && !(n.meta && (n.meta.variantOf || n.meta.noSlide));
const isVariantFrame = (n) => n && n.type === 'frame' && n.meta && n.meta.variantOf;

/** Reading order: y-bucketed rows (tolerance = half the median height), then x. */
export function readingOrder(frames) {
  if (!frames.length) return [];
  const hs = frames.map((f) => f.h || 0).sort((a, b) => a - b);
  const tol = Math.max(40, (hs[Math.floor(hs.length / 2)] || 0) / 2);
  const sorted = [...frames].sort((a, b) => (a.y || 0) - (b.y || 0));
  const rows = [];
  for (const f of sorted) {
    const row = rows.length && (f.y || 0) - rows[rows.length - 1].y <= tol ? rows[rows.length - 1] : null;
    if (row) row.items.push(f);
    else rows.push({ y: f.y || 0, items: [f] });
  }
  const out = [];
  for (const row of rows) { row.items.sort((a, b) => (a.x || 0) - (b.x || 0)); out.push(...row.items); }
  return out;
}

/**
 * Derive the deck from the scene.
 * @param nodes    plain map { id: node } (scene.allNodes() shape)
 * @param settings the doc slideshow settings ({ start? } is all we read)
 * @returns { start, order: [frameId], unlinked: [frameId], variantsBySlide: Map<baseId, [variantNode]> }
 */
export function deriveSlides(nodes, settings = {}) {
  const frames = [];
  const variantsBySlide = new Map();
  const edgesOut = new Map(); // frameId -> [targetFrameId]
  const inDeg = new Map();

  for (const id in nodes) {
    const n = nodes[id];
    if (isSlideFrame(n)) { frames.push(n); if (!inDeg.has(n.id)) inDeg.set(n.id, 0); }
    else if (isVariantFrame(n)) {
      const base = n.meta.variantOf;
      if (!variantsBySlide.has(base)) variantsBySlide.set(base, []);
      variantsBySlide.get(base).push(n);
    }
  }
  const excluded = [];
  for (const id in nodes) {
    const n = nodes[id];
    if (n && n.type === 'frame' && n.parent == null && n.meta && n.meta.noSlide && !n.meta.variantOf) excluded.push(n.id);
  }
  const frameIds = new Set(frames.map((f) => f.id));
  for (const id in nodes) {
    const e = nodes[id];
    if (!e || e.type !== 'edge') continue;
    if (e.meta && e.meta.flow === false) continue;
    if (!frameIds.has(e.source) || !frameIds.has(e.target) || e.source === e.target) continue;
    if (!edgesOut.has(e.source)) edgesOut.set(e.source, []);
    edgesOut.get(e.source).push(e.target);
    inDeg.set(e.target, (inDeg.get(e.target) || 0) + 1);
  }
  // variant lanes stacked top-to-bottom in the base slide's column
  for (const list of variantsBySlide.values()) list.sort((a, b) => (a.y || 0) - (b.y || 0));

  const hasEdges = edgesOut.size > 0;
  if (!hasEdges) {
    // Reading-order fallback IMPORTS top frames that LOOK like slides: big
    // enough to present and roughly slide-shaped (portrait story cards through
    // wide 2:1). Tiny helper frames and extreme strips stay canvas-only. If
    // the filter leaves fewer than 2, keep every frame (small docs still work).
    const slideish = frames.filter((f) => {
      const w = f.w || 0, h = f.h || 0; if (w < 320 || h < 180) return false;
      const ar = w / h; return ar >= 0.45 && ar <= 2.4;
    });
    const pool = slideish.length >= 2 ? slideish : frames;
    const order = readingOrder(pool).map((f) => f.id);
    const orderSet = new Set(order);
    return { start: settings.start && orderSet.has(settings.start) ? settings.start : (order[0] || null), order, unlinked: [...frames.map((f) => f.id).filter((id) => !orderSet.has(id)), ...excluded], variantsBySlide, mode: 'reading' };
  }

  const byId = {}; for (const f of frames) byId[f.id] = f;
  const topLeft = (a, b) => ((byId[a].y || 0) - (byId[b].y || 0)) || ((byId[a].x || 0) - (byId[b].x || 0)) || (a < b ? -1 : 1);
  // start: explicit setting, else a source frame (no inbound, has outbound),
  // else (all cyclic) the topmost-leftmost frame with any outbound edge
  let start = settings.start && frameIds.has(settings.start) ? settings.start : null;
  if (!start) {
    const sources = frames.filter((f) => (inDeg.get(f.id) || 0) === 0 && edgesOut.has(f.id)).map((f) => f.id).sort(topLeft);
    start = sources[0] || frames.filter((f) => edgesOut.has(f.id)).map((f) => f.id).sort(topLeft)[0] || null;
  }

  const order = [];
  const visited = new Set();
  const walk = (id) => {
    if (!id || visited.has(id)) return;
    visited.add(id);
    order.push(id);
    // branches follow reading order of their targets (deterministic)
    const outs = (edgesOut.get(id) || []).filter((t) => !visited.has(t));
    outs.sort((a, b) => readingOrder([byId[a], byId[b]])[0].id === a ? -1 : 1);
    for (const t of outs) walk(t);
  };
  walk(start);

  const unlinked = [...frames.map((f) => f.id).filter((id) => !visited.has(id)), ...excluded];
  return { start, order, unlinked, variantsBySlide, mode: 'flow' };
}

/** A slide the presentation SKIPS (the filmstrip's eye toggle, PowerPoint's "Hide Slide"). */
export const isHiddenSlide = (n) => !!(n && n.meta && n.meta.skip);

/**
 * The frames that become PDF PAGES, in order.
 *
 * This is the DECK as the filmstrip shows it — flow order when the deck uses
 * flow edges, reading order otherwise — minus the slides hidden from the
 * presentation. Exporting raw top-level frames instead ignores every one of
 * those decisions: hidden slides come back, frames taken out of the deck
 * (meta.noSlide) and design variants (meta.variantOf) become pages, and helper
 * frames land as pages of their own (one real deck exported a 195x15pt page
 * between two slides).
 *
 * With no deck at all, every top-level frame is a page in reading order, so a
 * plain multi-frame document still exports whole.
 *
 * `nodes` must ALREADY be page-scoped by the caller: a PDF of the page you are
 * looking at should not pull in frames from another page.
 */
export function deckPages(nodes, settings = {}) {
  let order = [];
  try { order = deriveSlides(nodes, settings).order || []; } catch (_) { order = []; }
  if (order.length) return order.map((id) => nodes[id]).filter((n) => n && !isHiddenSlide(n));
  return readingOrder(Object.values(nodes).filter((n) => n && n.type === 'frame' && (n.parent ?? null) == null && !isHiddenSlide(n)));
}
