/**
 * library-component-builders.js — the seeded COMPONENTS, authored as code.
 *
 * A component pack is an `exportComponent` package: a node subtree plus the
 * variable definitions it references. Rather than ship those packages as
 * hand-written JSON (unreadable, and impossible to fix), each component is
 * BUILT here through the ordinary command surface — the same calls a user or
 * an agent would make — then exported and published. Editing a balloon means
 * editing geometry in this file, not patching a blob.
 *
 * Two rules make the results feel designed rather than generated:
 *
 *  1. COLOURS ARE VARIABLES ($ink / $bg / $accent / $muted). exportComponent
 *     bundles the definitions, so an installed component rethemes with the
 *     document's mode instead of dragging a hardcoded palette in with it.
 *  2. TEXT IS A COMPONENT PROPERTY, so a copy is edited from the Instance
 *     panel and never has to be detached to change its words.
 *
 * Each builder returns the root node id. `buildAndExport` runs one, exports
 * the package, then deletes the scaffolding it made — authoring leaves the
 * document exactly as it found it.
 */

import { BALLOON_STYLES } from './balloon-geom.js';

// ---------------------------------------------------------------- helpers --

const T = (s) => String(s == null ? '' : s);

/** Rounded-rect path (used where a shape node would not carry the right
 *  corner behaviour under auto-layout). */
const roundRectD = (w, h, r) => {
  const k = Math.min(r, w / 2, h / 2);
  return `M${k} 0H${w - k}A${k} ${k} 0 0 1 ${w} ${k}V${h - k}A${k} ${k} 0 0 1 ${w - k} ${h}H${k}A${k} ${k} 0 0 1 0 ${h - k}V${k}A${k} ${k} 0 0 1 ${k} 0Z`;
};

// -------------------------------------------------------------- balloons ---
// Comic/manga lettering. Body + tail + centred text, with the text exposed as
// a component property so copies are edited in place.

/** style name → the outline balloon-geom draws, and how heavy its line is. */
const BALLOON_KIND = { burst: 'burst', radio: 'zigzag', wobble: 'wobble' };
const BALLOON_WEIGHT = { whisper: 1.6, wobble: 2 };

async function balloon(api, { name, style, w = 260, h = 150, text, at }) {
  const ids = [];
  const kind = BALLOON_KIND[style] || 'oval';
  const noTail = style === 'thought';
  // A thought balloon has bubbles instead of a tail, so its body fills the
  // whole box; every other balloon leaves the bottom of the box to the tail.
  const bd = noTail ? { x: 0, y: 0, w: 1, h: 1 } : BALLOON_STYLES[kind].body;
  // `w`/`h` describe the BODY, the way a balloon is actually specified — the
  // node box is whatever holds it plus its tail.
  const bw = w / bd.w, bh = h / bd.h;
  const wgt = BALLOON_WEIGHT[style] || 3;
  const body = await api('addBalloon', {
    style: kind, x: at.x, y: at.y, w: bw, h: bh, name: 'Body', body: bd,
    tailOn: !noTail, tailX: 0.24, tailY: 1,
    fill: '$balloon-paper', stroke: '$balloon-ink', strokeWidth: wgt,
  });
  if (body.error) return body;
  ids.push(body.id);
  if (style === 'whisper') await api('setStyle', { id: body.id, strokes: [{ color: '$balloon-ink', weight: 1.6, dash: '6 5' }] });

  if (noTail) {
    // trailing bubbles instead of a tail
    for (const [i, s] of [[0, 26], [1, 17], [2, 10]]) {
      const b = await api('addShape', { shape: 'ellipse', name: 'Bubble ' + (i + 1),
        x: at.x + w * 0.22 - i * 18, y: at.y + h + 10 + i * 22, w: s, h: s * 0.86,
        fill: '$balloon-paper', stroke: '$balloon-ink', strokeWidth: 2.4 });
      if (b && b.id) ids.push(b.id);
    }
  }

  // the words sit in the BODY, not in the box the tail also lives in
  const label = await api('addText', {
    text: T(text), x: at.x + bw * bd.x + w * 0.14, y: at.y + bh * bd.y + h * 0.30, w: w * 0.72,
    fontSize: style === 'burst' ? 22 : 18, fontWeight: style === 'burst' ? 800 : 600,
    align: 'center', color: '$balloon-ink', name: 'Words',
  });
  if (label && label.id) ids.push(label.id);

  const g = await api('groupNodes', { ids });
  const root = (g && g.id) || body.id;
  await api('setName', { id: root, name }); // groupNodes does not take a name
  return { id: root, textId: label && label.id };
}

// ---------------------------------------------------------- deck layouts ---
// Slide layouts as auto-layout frames: the point is that they RESIZE and
// retheme, so they are frames with a layout + variable-bound paint, not
// pictures of slides.

/**
 * A PLATE: a 1280x720 frame with NO auto-layout, for elements that place
 * their own parts. `slide()` gives its frame a layout column, which reflows
 * absolutely-positioned children — the deck elements built on it collapsed
 * into a stack of overlapping text.
 */
// The plot rectangle of a 1280x720 deck plate, as fractions of the plate: a
// point control declares it as its `box` and the rules map the same value over
// the same rectangle, so the knob always sits on the mark it moves.
const PLOT_BOX = { x: 300 / 1280, y: 176 / 720, w: 900 / 1280, h: 404 / 720 };

async function plate(api, { name, at, w = 1280, h = 720, build }) {
  const f = await api('addFrame', { x: at.x, y: at.y, w, h, name, fill: '$bg' });
  if (f.error) return f;
  const made = await build(f.id);
  return { id: f.id, textId: made && made.textId };
}
/** One title line, one footnote line, on the shared grid. */
const deckTitle = async (api, fid, text) => {
  const r = await api('addText', { text, parent: fid, x: 80, y: 72, w: 1000, fontSize: 52, fontWeight: 800, color: '$ink', name: 'Title' });
  return r && r.id;
};
const deckNote = (api, fid, text) =>
  api('addText', { text, parent: fid, x: 80, y: 636, w: 1000, fontSize: 19, color: '$dim', name: 'Note' });

async function slide(api, { name, at, w = 1280, h = 720, build }) {
  const f = await api('addFrame', { x: at.x, y: at.y, w, h, name, fill: '$bg' });
  if (f.error) return f;
  await api('setLayout', { id: f.id, dir: 'col', gap: 24, pad: [72, 88, 72, 88], justify: 'center', align: 'start' });
  const made = await build(f.id);
  return { id: f.id, textId: made && made.textId };
}

// ------------------------------------------------------------- the specs ---
/**
 * Every seeded component: { lib, name, desc, build(api, at) }.
 * `build` returns { id, textId? } — textId becomes the "Words"/"Title" text
 * property so instances stay editable.
 */
/**
 * Onomatopoeia as a COMPONENT: one text node carrying the whole look, so the
 * word is an editable property and the style survives editing it. Five
 * registers, matched to the Sound effect script's presets.
 */
const SFX_STYLES = {
  impact: { family: 'Archivo Black', weight: 400, size: 130, out: 0.09, shadow: 0.055, depth: 5, caps: true, fill: '#ffe600', tilt: -8 },
  scream: { family: 'Anton', weight: 400, size: 150, out: 0.11, shadow: 0.07, depth: 7, caps: true, fill: '#ff2d2d', tilt: -12 },
  electric: { family: 'Anton', weight: 400, size: 120, out: 0.075, shadow: 0.04, depth: 4, caps: true, fill: '#5ee7ff', tilt: 6 },
  soft: { family: 'Baloo 2', weight: 700, size: 100, out: 0.05, shadow: 0.03, depth: 2, caps: false, fill: '#ffd4e8', tilt: -4 },
  whisper: { family: 'Caveat', weight: 600, size: 92, out: 0.03, shadow: 0, depth: 0, caps: false, fill: '#e9e4dd', tilt: -2 },
};
/** The stacked offsets that give comic lettering its weight, as EFFECTS on a
 *  single text node — so the word stays one editable object. */
const sfxExtrude = (R) => {
  if (!R.shadow || !R.depth) return [];
  // A DENSE stack, not five big jumps: the copies are real geometry, so
  // stepping about a point apart fuses them into a solid slab instead of a
  // visible staircase down the diagonal edges.
  const total = Math.max(2, R.size * R.shadow * 0.5 * R.depth);
  const n = Math.min(28, Math.max(4, Math.round(total / 1.1)));
  const out = [];
  for (let k = 1; k <= n; k++) {
    const d = (total * k) / n;
    out.push({ type: 'shadow', x: Math.round(d * 10) / 10, y: Math.round(d * 10) / 10, blur: 0, color: '#101014' });
  }
  return out.reverse();
};
async function sfx(api, { name, style, text, at }) {
  const R = SFX_STYLES[style] || SFX_STYLES.impact;
  const r = await api('addText', {
    text: T(text), x: at.x, y: at.y, fontSize: R.size, fontWeight: R.weight, fontFamily: R.family,
    color: R.fill, textCase: R.caps ? 'uppercase' : 'none',
    letterSpacing: R.caps ? Math.round(R.size * 0.02) : 0, name: 'Word',
  });
  if (!r || !r.id) return r;
  const out = Math.round(R.size * R.out);
  await api('setStyle', { id: r.id,
    strokes: out ? [{ color: '$balloon-ink', weight: out, join: 'round' }] : [],
    effects: sfxExtrude(R) });
  if (R.tilt) await api('setTransform', { id: r.id, rotation: R.tilt });
  // WRAP IT: a text prop targets a DESCENDANT, so a bare text node as the
  // component root can carry no editable word at all — which is why every
  // SFX component shipped with zero props.
  const g = await api('groupNodes', { ids: [r.id] });
  const root = (g && g.id) || r.id;
  await api('setName', { id: root, name });
  return { id: root, textId: r.id, base: R };
}


// ---------------------------------------------------- shared interfaces ---
// Every seeded component gets the same treatment as the UI kits: the things
// you actually retype or nudge are PROPS, driven by on-canvas CONTROLS.

/**
 * words + size + the pointer you can hide. A balloon has EITHER a tail
 * (speech, shout, whisper, radio, wavering) OR trailing bubbles (thought),
 * never both, so the interface is generated per KIND — a shared rule set
 * referencing the other one is dead weight the renderer silently drops.
 */
const balloonInterface = (style, base, kind = 'tail') => {
  const bubbles = kind === 'bubbles';
  const bd = bubbles ? { h: 1 } : BALLOON_STYLES[BALLOON_KIND[style] || 'oval'].body;
  const props = [
    { name: 'words', type: 'text', target: 'Words' },
    { name: 'size', type: 'text', default: 'md' },
    { name: 'tail', type: 'boolean', default: true },
  ];
  const rules = [
    { when: '$size == "sm"', set: { 'Words.fontSize': Math.round(base * 0.78) } },
    { when: '$size == "lg"', set: { 'Words.fontSize': Math.round(base * 1.3) } },
  ];
  const controls = [
    { prop: 'words', type: 'text', at: 'bottom' },
    { prop: 'size', type: 'segment', at: 'top', options: ['sm', 'md', 'lg'] },
    { prop: 'tail', type: 'toggle', at: 'top-right' },
  ];
  if (bubbles) {
    const hide = { 'Bubble 1.visible': false, 'Bubble 2.visible': false, 'Bubble 3.visible': false };
    const show = { 'Bubble 1.visible': true, 'Bubble 2.visible': true, 'Bubble 3.visible': true };
    rules.push({ when: '!$tail', set: hide }, { when: '$tail', set: show });
  } else {
    // The tip is a POINT, so it moves the way you would move a tail: pick it
    // up and put it where the speaker is. The outline is recomputed around
    // it, so there is nothing to keep aligned and nothing to union — and the
    // hook follows the side of centre it lands on, which is the flip.
    props.push({ name: 'tailX', type: 'number', default: 0.24 });
    props.push({ name: 'tailY', type: 'number', default: 1 });
    rules.push(
      { set: { 'Body.tailX': '=$tailX', 'Body.tailY': '=$tailY' } },
      { when: '!$tail', set: { 'Body.tailOn': false } });
    controls.push({ prop: 'tailX', propY: 'tailY', type: 'point', label: 'Tail',
      min: 0.05, max: 0.95, minY: Math.round((bd.h + 0.06) * 100) / 100, maxY: 1 });
  }
  return { props, rules, controls };
};

/** the word, its size and its tilt — the three things you retune on lettering */
const sfxInterface = (style) => {
  const R = SFX_STYLES[style] || SFX_STYLES.impact;
  return {
    props: [
      { name: 'words', type: 'text', target: 'Word' },
      { name: 'size', type: 'text', default: 'md' },
      { name: 'tilt', type: 'number', default: R.tilt },
    ],
    rules: [
      { set: { 'Word.rotation': '=$tilt' } },
      { when: '$size == "sm"', set: { 'Word.fontSize': Math.round(R.size * 0.62) } },
      { when: '$size == "lg"', set: { 'Word.fontSize': Math.round(R.size * 1.45) } },
    ],
    controls: [
      { prop: 'words', type: 'text', at: 'bottom' },
      { prop: 'size', type: 'segment', at: 'top', options: ['sm', 'md', 'lg'] },
      { prop: 'tilt', type: 'handle', axis: 'x', min: -30, max: 30, track: { x1: 0.15, y1: 0.86, x2: 0.85, y2: 0.86 } },
    ],
  };
};

export const COMPONENT_SPECS = [
  // --- Manga / Comics -----------------------------------------------------
  { lib: 'Comics + Manga', name: 'Speech balloon', prop: 'words', ...balloonInterface('speech', 18), desc: 'Classic rounded balloon with a curved tail. The words are an editable property.',
    build: (api, at) => balloon(api, { name: 'Speech balloon', style: 'speech', text: 'What did you just say?', at }) },
  { lib: 'Comics + Manga', name: 'Shout balloon', prop: 'words', ...balloonInterface('burst', 22), desc: 'Jagged burst for shouting, impacts and sound effects.',
    build: (api, at) => balloon(api, { name: 'Shout balloon', style: 'burst', w: 300, h: 190, text: 'NO WAY!', at }) },
  { lib: 'Comics + Manga', name: 'Thought balloon', prop: 'words', ...balloonInterface('thought', 18, 'bubbles'), desc: 'Cloud balloon with trailing bubbles for inner monologue.',
    build: (api, at) => balloon(api, { name: 'Thought balloon', style: 'thought', text: 'I should have stayed home…', at }) },
  { lib: 'Comics + Manga', name: 'Whisper balloon', prop: 'words', ...balloonInterface('whisper', 18), desc: 'Dashed outline for whispers and asides.',
    build: (api, at) => balloon(api, { name: 'Whisper balloon', style: 'whisper', w: 230, h: 130, text: '(psst… over here)', at }) },
  { lib: 'Comics + Manga', name: 'Radio balloon', prop: 'words', ...balloonInterface('radio', 18), desc: 'Electric zigzag outline for radio, telephone and television dialogue.',
    build: (api, at) => balloon(api, { name: 'Radio balloon', style: 'radio', w: 280, h: 150, text: 'Do you copy?', at }) },
  { lib: 'Comics + Manga', name: 'Wavering balloon', prop: 'words', ...balloonInterface('wobble', 18), desc: 'A breathing, unsteady outline for weak, spectral or frightened speech.',
    build: (api, at) => balloon(api, { name: 'Wavering balloon', style: 'wobble', w: 270, h: 150, text: 'i... i cannot...', at }) },
  { lib: 'Comics + Manga', name: 'Impact SFX', prop: 'words', ...sfxInterface('impact'), desc: 'KRAKOOM lettering: heavy slab caps, thick outline, hard drop shadow.',
    build: (api, at) => sfx(api, { name: 'Impact SFX', style: 'impact', text: 'KRAKOOM', at }) },
  { lib: 'Comics + Manga', name: 'Scream SFX', prop: 'words', ...sfxInterface('scream'), desc: 'The loudest register: condensed caps, heavier outline, steeper tilt.',
    build: (api, at) => sfx(api, { name: 'Scream SFX', style: 'scream', text: 'AAAAAH!', at }) },
  { lib: 'Comics + Manga', name: 'Electric SFX', prop: 'words', ...sfxInterface('electric'), desc: 'Crackle and static: cold fill, tight outline, leaning the other way.',
    build: (api, at) => sfx(api, { name: 'Electric SFX', style: 'electric', text: 'BZZZT', at }) },
  { lib: 'Comics + Manga', name: 'Soft SFX', prop: 'words', ...sfxInterface('soft'), desc: 'Rounded and gentle, for a thud, a rustle or a heartbeat.',
    build: (api, at) => sfx(api, { name: 'Soft SFX', style: 'soft', text: 'doki doki', at }) },
  { lib: 'Comics + Manga', name: 'Whisper SFX', prop: 'words', ...sfxInterface('whisper'), desc: 'Hand-lettered and quiet: no shadow, a hairline outline.',
    build: (api, at) => sfx(api, { name: 'Whisper SFX', style: 'whisper', text: 'shhh...', at }) },
  { lib: 'Comics + Manga', name: 'Caption box', prop: 'words', desc: 'Narration box for the corner of a panel.',
    props: [
      { name: 'words', type: 'text', target: 'Words' },
      { name: 'size', type: 'text', default: 'md' },
    ],
    rules: [
      { when: '$size == "sm"', set: { 'Words.fontSize': 14, 'Box.h': 76 } },
      { when: '$size == "lg"', set: { 'Words.fontSize': 22, 'Box.h': 124 } },
    ],
    controls: [
      { prop: 'words', type: 'text', at: 'bottom' },
      { prop: 'size', type: 'segment', at: 'top', options: ['sm', 'md', 'lg'] },
    ],
    build: async (api, at) => {
      const box = await api('addShape', { shape: 'rect', x: at.x, y: at.y, w: 340, h: 96, cornerRadius: 4, name: 'Box', fill: '$balloon-paper', stroke: '$balloon-ink', strokeWidth: 2.4 });
      const tx = await api('addText', { text: 'Later that night, the city went quiet.', x: at.x + 18, y: at.y + 24, w: 304, fontSize: 17, color: '$balloon-ink', name: 'Words' });
      const g = await api('groupNodes', { ids: [box.id, tx.id] });
      if (g && g.id) await api('setName', { id: g.id, name: 'Caption box' });
      return { id: (g && g.id) || box.id, textId: tx.id };
    } },

  // --- Presentation Templates --------------------------------------------
  { lib: 'Presentation Templates', name: 'Title slide', prop: 'title', desc: 'Opening slide: oversized title, supporting line, accent rule. Auto-layout, theme-bound.',
    props: [
      { name: 'title', type: 'text', target: 'Title' },
      { name: 'subtitle', type: 'text', target: 'Subtitle' },
      { name: 'rule', type: 'boolean', default: true },
      { name: 'scale', type: 'text', default: 'md' },
    ],
    rules: [
      { when: '!$rule', set: { 'Rule.visible': false } },
      { when: '$rule', set: { 'Rule.visible': true } },
      { when: '$scale == "sm"', set: { 'Title.fontSize': 56, 'Subtitle.fontSize': 21 } },
      { when: '$scale == "lg"', set: { 'Title.fontSize': 104, 'Subtitle.fontSize': 28 } },
    ],
    controls: [
      { prop: 'title', type: 'text', at: 'top' },
      { prop: 'scale', type: 'segment', at: 'bottom', options: ['sm', 'md', 'lg'] },
      { prop: 'rule', type: 'toggle', at: 'top-right' },
    ],
    build: (api, at) => slide(api, { name: 'Title slide', at, build: async (fid) => {
      const rule = await api('addShape', { shape: 'rect', x: 0, y: 0, w: 96, h: 8, parent: fid, name: 'Rule', fill: '$accent' });
      const t = await api('addText', { text: 'A title that earns the room', parent: fid, w: 940, fontSize: 76, fontWeight: 800, color: '$ink', name: 'Title' });
      await api('addText', { text: 'The one sentence underneath that makes it concrete.', parent: fid, w: 820, fontSize: 24, color: '$dim', name: 'Subtitle' });
      return { textId: t.id };
    } }) },
  { lib: 'Presentation Templates', name: 'Section divider', prop: 'title', desc: 'Full-bleed accent panel that breaks a deck into chapters.',
    props: [
      { name: 'title', type: 'text', target: 'Title' },
      { name: 'number', type: 'text', target: 'Number' },
      { name: 'showNumber', type: 'boolean', default: true },
    ],
    rules: [
      { when: '!$showNumber', set: { 'Number.visible': false } },
      { when: '$showNumber', set: { 'Number.visible': true } },
    ],
    controls: [
      { prop: 'title', type: 'text', at: 'top' },
      { prop: 'number', type: 'text', at: 'bottom' },
      { prop: 'showNumber', type: 'toggle', at: 'top-right' },
    ],
    build: (api, at) => slide(api, { name: 'Section divider', at, build: async (fid) => {
      await api('setStyle', { id: fid, fills: [{ type: 'solid', color: '$accent' }] });
      const n = await api('addText', { text: '02', parent: fid, w: 300, fontSize: 28, fontWeight: 800, color: '$bg', name: 'Number' });
      const t = await api('addText', { text: 'How it works', parent: fid, w: 940, fontSize: 64, fontWeight: 800, color: '$bg', name: 'Title' });
      return { textId: t.id };
    } }) },
  { lib: 'Presentation Templates', name: 'Two column', prop: 'title', desc: 'Text on the left, room for a visual on the right. Both columns hug the layout.',
    props: [
      { name: 'title', type: 'text', target: 'Title' },
      { name: 'body', type: 'text', target: 'Body' },
      { name: 'media', type: 'boolean', default: true },
    ],
    rules: [
      { when: '!$media', set: { 'Media.visible': false } },
      { when: '$media', set: { 'Media.visible': true } },
    ],
    controls: [
      { prop: 'title', type: 'text', at: 'top' },
      { prop: 'body', type: 'text', at: 'bottom' },
      { prop: 'media', type: 'toggle', at: 'top-right' },
    ],
    build: (api, at) => slide(api, { name: 'Two column', at, build: async (fid) => {
      const row = await api('addFrame', { parent: fid, x: 0, y: 0, w: 1104, h: 460, name: 'Row', fill: 'none' });
      await api('setLayout', { id: row.id, dir: 'row', gap: 56, align: 'start' });
      const left = await api('addFrame', { parent: row.id, x: 0, y: 0, w: 520, h: 400, name: 'Copy', fill: 'none' });
      await api('setLayout', { id: left.id, dir: 'col', gap: 18 });
      const t = await api('addText', { text: 'What changes for you', parent: left.id, w: 500, fontSize: 44, fontWeight: 800, color: '$ink', name: 'Title' });
      await api('addText', { text: 'Two or three lines of plain explanation. Short enough to read from the back row.', parent: left.id, w: 500, fontSize: 21, color: '$dim', name: 'Body' });
      const media = await api('addShape', { shape: 'rect', parent: row.id, x: 0, y: 0, w: 520, h: 380, cornerRadius: 16, name: 'Media', fill: '$surface' });
      return { textId: t.id };
    } }) },
  { lib: 'Presentation Templates', name: 'Quote', prop: 'title', desc: 'Pull quote with attribution, sized to be read out loud.',
    props: [
      { name: 'title', type: 'text', target: 'Words' },
      { name: 'attribution', type: 'text', target: 'Attribution' },
      { name: 'scale', type: 'text', default: 'md' },
    ],
    rules: [
      { when: '$scale == "sm"', set: { 'Words.fontSize': 34 } },
      { when: '$scale == "lg"', set: { 'Words.fontSize': 62 } },
    ],
    controls: [
      { prop: 'title', type: 'text', at: 'top' },
      { prop: 'attribution', type: 'text', at: 'bottom' },
      { prop: 'scale', type: 'segment', at: 'top-right', options: ['sm', 'md', 'lg'] },
    ],
    build: (api, at) => slide(api, { name: 'Quote', at, build: async (fid) => {
      const t = await api('addText', { text: '“We stopped arguing about the design once we could click it.”', parent: fid, w: 980, fontSize: 46, fontWeight: 700, color: '$ink', name: 'Words' });
      await api('addText', { text: 'Head of Design, a company you know', parent: fid, w: 620, fontSize: 20, color: '$dim', name: 'Attribution' });
      return { textId: t.id };
    } }) },
  // ---- deck building blocks -------------------------------------------
  // A deck element is NOT a slide layout: `slide()` gives its frame an
  // auto-layout column, which reflows absolutely-placed children on top of
  // each other. These sit on a PLATE — a plain 1280x720 frame — and use one
  // grid: 80pt margins, the title on the top line, the content band between
  // 176 and 616, the footnote on the baseline. Type is sized for a slide seen
  // from the back of a room, not for a thumbnail.
  { lib: 'Presentation Templates', name: 'Market sizing', prop: 'title',
    desc: 'TAM, SAM and SOM as nested rings, proportional bars, or three plain columns. The market slide, parametric.',
    props: [
      { name: 'title', type: 'text', target: 'Title' },
      { name: 'tam', type: 'text', target: 'TAM value' },
      { name: 'sam', type: 'text', target: 'SAM value' },
      { name: 'som', type: 'text', target: 'SOM value' },
      { name: 'note', type: 'text', target: 'Note' },
      { name: 'layout', type: 'text', default: 'rings' },
    ],
    rules: [
      { when: '$layout == "rings"', set: {
        'Ring TAM.visible': true, 'Ring SAM.visible': true, 'Ring SOM.visible': true,
        'TAM ring label.visible': true, 'SAM ring label.visible': true, 'SOM caption.visible': true,
        'Bar TAM.visible': false, 'Bar SAM.visible': false, 'Bar SOM.visible': false,
        'TAM row.x': 80, 'SAM row.x': 80, 'SOM row.x': 80,
        'TAM row.y': 196, 'SAM row.y': 338, 'SOM row.y': 480 } },
      { when: '$layout == "bars"', set: {
        'Ring TAM.visible': false, 'Ring SAM.visible': false, 'Ring SOM.visible': false,
        'TAM ring label.visible': false, 'SAM ring label.visible': false, 'SOM caption.visible': false,
        'Bar TAM.visible': true, 'Bar SAM.visible': true, 'Bar SOM.visible': true,
        'TAM row.x': 80, 'SAM row.x': 80, 'SOM row.x': 80,
        'TAM row.y': 196, 'SAM row.y': 338, 'SOM row.y': 480 } },
      { when: '$layout == "columns"', set: {
        'Ring TAM.visible': false, 'Ring SAM.visible': false, 'Ring SOM.visible': false,
        'TAM ring label.visible': false, 'SAM ring label.visible': false, 'SOM caption.visible': false,
        'Bar TAM.visible': false, 'Bar SAM.visible': false, 'Bar SOM.visible': false,
        'TAM row.x': 80, 'SAM row.x': 453, 'SOM row.x': 826,
        'TAM row.y': 280, 'SAM row.y': 280, 'SOM row.y': 280 } },
    ],
    controls: [
      { prop: 'title', type: 'text', at: 'top' },
      { prop: 'layout', type: 'segment', at: 'top-right', options: ['rings', 'bars', 'columns'] },
      { prop: 'note', type: 'text', at: 'bottom' },
    ],
    build: (api, at) => plate(api, { name: 'Market sizing', at, build: async (fid) => {
      const t = await deckTitle(api, fid, 'Who pays, and how many exist');
      // nested rings, biggest first, so the smaller ones paint on top
      const rings = [['TAM', 800, 186, 420], ['SAM', 874, 260, 272], ['SOM', 936, 322, 148]];
      for (const [tag, x, y, d] of rings) {
        await api('addShape', { shape: 'ellipse', parent: fid, x, y, w: d, h: d, name: 'Ring ' + tag,
          fill: tag === 'TAM' ? '$muted' : tag === 'SOM' ? '$accent' : 'none',
          stroke: tag === 'SAM' ? '$accent' : undefined, strokeWidth: tag === 'SAM' ? 4 : undefined });
      }
      await api('addText', { text: 'TAM', parent: fid, x: 800, y: 200, w: 420, fontSize: 17, fontWeight: 700, color: '$dim', align: 'center', name: 'TAM ring label' });
      await api('addText', { text: 'SAM', parent: fid, x: 874, y: 274, w: 272, fontSize: 17, fontWeight: 700, color: '$accent', align: 'center', name: 'SAM ring label' });
      await api('addText', { text: 'SOM', parent: fid, x: 936, y: 384, w: 148, fontSize: 22, fontWeight: 800, color: '$bg', align: 'center', name: 'SOM caption' });
      const rows = [['TAM', '$42B', 'Every team with the problem', 700], ['SAM', '$6.4B', 'Reachable with this product today', 396], ['SOM', '$310M', 'Winnable in three years', 175]];
      for (let i = 0; i < rows.length; i++) {
        const [tag, val, note, bw] = rows[i], ry = 196 + i * 142;
        // one FRAME per row, so a layout rule moves the whole row at once
        const row = await api('addFrame', { parent: fid, x: 80, y: ry, w: 350, h: 132, name: tag + ' row', fill: 'none' });
        await api('addText', { text: tag, parent: row.id, x: 0, y: 0, w: 120, fontSize: 19, fontWeight: 700, color: '$accent', letterSpacing: 1.2, name: tag + ' tag' });
        await api('addText', { text: val, parent: row.id, x: 0, y: 28, w: 340, fontSize: 58, fontWeight: 800, color: '$ink', name: tag + ' value' });
        await api('addText', { text: note, parent: row.id, x: 0, y: 106, w: 340, fontSize: 18, color: '$dim', name: tag + ' note' });
        await api('addShape', { shape: 'rect', parent: fid, x: 500, y: ry + 22, w: bw, h: 86, cornerRadius: 10, fill: '$accent', name: 'Bar ' + tag, visible: false });
      }
      await deckNote(api, fid, 'Bottom-up: 210,000 teams at $1,480 a year');
      return { textId: t };
    } }) },

  { lib: 'Presentation Templates', name: 'Positioning matrix', prop: 'title',
    desc: 'The 2x2 every strategy deck needs. Drag yourself and each rival straight onto the plot; the axes, the quadrant labels and the count of rivals are all editable.',
    props: [
      { name: 'title', type: 'text', target: 'Title' },
      { name: 'xAxis', type: 'text', target: 'X label' },
      { name: 'yAxis', type: 'text', target: 'Y label' },
      { name: 'axisNote', type: 'text', target: 'Axis note' },
      { name: 'you', type: 'text', target: 'You label' },
      { name: 'note', type: 'text', target: 'Note' },
      { name: 'q1', type: 'text', target: 'Quad 1' },
      { name: 'q2', type: 'text', target: 'Quad 2' },
      { name: 'q3', type: 'text', target: 'Quad 3' },
      { name: 'q4', type: 'text', target: 'Quad 4' },
      { name: 'r1', type: 'text', target: 'Rival 1 label' },
      { name: 'r2', type: 'text', target: 'Rival 2 label' },
      { name: 'r3', type: 'text', target: 'Rival 3 label' },
      { name: 'x', type: 'number', default: 0.72 },
      { name: 'y', type: 'number', default: 0.24 },
      { name: 'r1x', type: 'number', default: 0.09 }, { name: 'r1y', type: 'number', default: 0.68 },
      { name: 'r2x', type: 'number', default: 0.24 }, { name: 'r2y', type: 'number', default: 0.18 },
      { name: 'r3x', type: 'number', default: 0.6 }, { name: 'r3y', type: 'number', default: 0.77 },
      { name: 'rivals', type: 'number', default: 3 },
      { name: 'quadrants', type: 'boolean', default: true },
    ],
    // Every position is expressed over the PLOT (x 300..1200, y 176..580), the
    // same rectangle the point controls declare as their box — so the knob you
    // grab and the dot it moves are the same place on screen.
    rules: [
      { set: { 'You halo.x': '=$x * 900 + 268', 'You halo.y': '=$y * 404 + 144',
        'You.x': '=$x * 900 + 280', 'You.y': '=$y * 404 + 156',
        'You label.x': '=$x * 900 + 336', 'You label.y': '=$y * 404 + 164' } },
      { set: { 'Rival 1 dot.x': '=$r1x * 900 + 290', 'Rival 1 dot.y': '=$r1y * 404 + 166',
        'Rival 1 label.x': '=$r1x * 900 + 320', 'Rival 1 label.y': '=$r1y * 404 + 169' } },
      { set: { 'Rival 2 dot.x': '=$r2x * 900 + 290', 'Rival 2 dot.y': '=$r2y * 404 + 166',
        'Rival 2 label.x': '=$r2x * 900 + 320', 'Rival 2 label.y': '=$r2y * 404 + 169' } },
      { set: { 'Rival 3 dot.x': '=$r3x * 900 + 290', 'Rival 3 dot.y': '=$r3y * 404 + 166',
        'Rival 3 label.x': '=$r3x * 900 + 320', 'Rival 3 label.y': '=$r3y * 404 + 169' } },
      { when: '$rivals < 3', set: { 'Rival 3 dot.visible': false, 'Rival 3 label.visible': false } },
      { when: '$rivals >= 3', set: { 'Rival 3 dot.visible': true, 'Rival 3 label.visible': true } },
      { when: '$rivals < 2', set: { 'Rival 2 dot.visible': false, 'Rival 2 label.visible': false } },
      { when: '$rivals >= 2', set: { 'Rival 2 dot.visible': true, 'Rival 2 label.visible': true } },
      { when: '$rivals < 1', set: { 'Rival 1 dot.visible': false, 'Rival 1 label.visible': false } },
      { when: '$rivals >= 1', set: { 'Rival 1 dot.visible': true, 'Rival 1 label.visible': true } },
      { when: '!$quadrants', set: { 'Quad 1.visible': false, 'Quad 2.visible': false, 'Quad 3.visible': false, 'Quad 4.visible': false } },
      { when: '$quadrants', set: { 'Quad 1.visible': true, 'Quad 2.visible': true, 'Quad 3.visible': true, 'Quad 4.visible': true } },
    ],
    controls: [
      { prop: 'title', type: 'text', at: 'top' },
      { prop: 'x', propY: 'y', type: 'point', label: 'You', box: PLOT_BOX, min: 0.02, max: 0.96, minY: 0.03, maxY: 0.94 },
      { prop: 'r1x', propY: 'r1y', type: 'point', label: 'Rival 1', box: PLOT_BOX, showWhen: '$rivals >= 1', min: 0.02, max: 0.96, minY: 0.03, maxY: 0.94 },
      { prop: 'r2x', propY: 'r2y', type: 'point', label: 'Rival 2', box: PLOT_BOX, showWhen: '$rivals >= 2', min: 0.02, max: 0.96, minY: 0.03, maxY: 0.94 },
      { prop: 'r3x', propY: 'r3y', type: 'point', label: 'Rival 3', box: PLOT_BOX, showWhen: '$rivals >= 3', min: 0.02, max: 0.96, minY: 0.03, maxY: 0.94 },
      { prop: 'rivals', type: 'segment', at: 'bottom', options: ['0', '1', '2', '3'] },
      { prop: 'quadrants', type: 'toggle', at: 'top-right' },
    ],
    build: (api, at) => plate(api, { name: 'Positioning matrix', at, build: async (fid) => {
      const t = await deckTitle(api, fid, 'Where we sit');
      await api('addShape', { shape: 'rect', parent: fid, x: 300, y: 176, w: 900, h: 404, cornerRadius: 14, fill: '$muted', name: 'Plot' });
      await api('addShape', { shape: 'rect', parent: fid, x: 300, y: 378, w: 900, h: 2, fill: '$bg', name: 'Mid x' });
      await api('addShape', { shape: 'rect', parent: fid, x: 749, y: 176, w: 2, h: 404, fill: '$bg', name: 'Mid y' });
      const quads = [['Fast, but shallow', 324, 196, 'left'], ['Where we win', 976, 196, 'right'], ['Legacy', 324, 534, 'left'], ['Deep, but hard to adopt', 976, 534, 'right']];
      for (let i = 0; i < quads.length; i++) {
        const [label, qx, qy, al] = quads[i];
        await api('addText', { text: label, parent: fid, x: al === 'right' ? qx - 200 : qx, y: qy, w: 200,
          fontSize: 16, fontWeight: 700, color: '$dim', align: al, letterSpacing: 0.4, name: 'Quad ' + (i + 1) });
      }
      await api('addText', { text: 'Depth of automation', parent: fid, x: 300, y: 596, w: 520, fontSize: 19, fontWeight: 600, color: '$dim', name: 'X label' });
      await api('addText', { text: 'Ease of adoption', parent: fid, x: 80, y: 176, w: 200, fontSize: 19, fontWeight: 600, color: '$dim', name: 'Y label' });
      // an editable prop, so it can be rewritten or emptied from the inspector
      await api('addText', { text: 'Both axes rise to the right and down. Say why they are the two that decide the category.', parent: fid, x: 80, y: 220, w: 190, fontSize: 16, lineHeight: 1.5, color: '$dim', name: 'Axis note' });
      const rivals = [['Incumbent A', 371, 441], ['Incumbent B', 506, 239], ['DIY', 830, 477]];
      for (let i = 0; i < rivals.length; i++) {
        const [nm, x, y] = rivals[i];
        await api('addShape', { shape: 'ellipse', parent: fid, x, y, w: 20, h: 20, fill: '$dim', name: 'Rival ' + (i + 1) + ' dot' });
        await api('addText', { text: nm, parent: fid, x: x + 30, y: y - 3, w: 220, fontSize: 17, fontWeight: 600, color: '$ink', name: 'Rival ' + (i + 1) + ' label' });
      }
      await api('addShape', { shape: 'ellipse', parent: fid, x: 868, y: 269, w: 64, h: 64, fill: '$bg', name: 'You halo' });
      await api('addShape', { shape: 'ellipse', parent: fid, x: 880, y: 281, w: 40, h: 40, fill: '$accent', name: 'You' });
      await api('addText', { text: 'Us', parent: fid, x: 936, y: 291, w: 220, fontSize: 24, fontWeight: 800, color: '$ink', name: 'You label' });
      await deckNote(api, fid, 'Pick axes a customer would use, not ones that flatter the product.');
      return { textId: t };
    } }) },

  { lib: 'Presentation Templates', name: 'Comparison table', prop: 'title',
    desc: 'You against the alternatives, one capability per column. Your row carries the accent so the answer is readable from the back of the room.',
    props: [
      { name: 'title', type: 'text', target: 'Title' },
      { name: 'us', type: 'text', target: 'Name 1' },
      { name: 'rival1', type: 'text', target: 'Name 2' },
      { name: 'rival2', type: 'text', target: 'Name 3' },
      { name: 'rival3', type: 'text', target: 'Name 4' },
      { name: 'note', type: 'text', target: 'Note' },
      { name: 'rows', type: 'number', default: 4 },
    ],
    rules: [
      { when: '$rows < 4', set: { 'Row 4.visible': false, 'Name 4.visible': false, 'Mark 4-1.visible': false, 'Mark 4-2.visible': false, 'Mark 4-3.visible': false } },
      { when: '$rows >= 4', set: { 'Row 4.visible': true, 'Name 4.visible': true, 'Mark 4-1.visible': true, 'Mark 4-2.visible': true, 'Mark 4-3.visible': true } },
      { when: '$rows < 3', set: { 'Row 3.visible': false, 'Name 3.visible': false, 'Mark 3-1.visible': false, 'Mark 3-2.visible': false, 'Mark 3-3.visible': false } },
      { when: '$rows >= 3', set: { 'Row 3.visible': true, 'Name 3.visible': true, 'Mark 3-1.visible': true, 'Mark 3-2.visible': true, 'Mark 3-3.visible': true } },
    ],
    controls: [
      { prop: 'title', type: 'text', at: 'top' },
      { prop: 'rows', type: 'segment', at: 'top-right', options: ['2', '3', '4'] },
    ],
    build: (api, at) => plate(api, { name: 'Comparison table', at, build: async (fid) => {
      const t = await deckTitle(api, fid, 'Why they cannot follow');
      const cols = ['Self-serve', 'Real-time', 'Open API'];
      const NAME = 460, CW = 220, X0 = 80, Y0 = 240, RH = 96;
      for (let c = 0; c < cols.length; c++) {
        await api('addText', { text: cols[c], parent: fid, x: X0 + NAME + c * CW, y: Y0 - 46, w: CW - 20, fontSize: 18, fontWeight: 700, color: '$dim', align: 'center', letterSpacing: 0.6, name: 'Col ' + (c + 1) });
      }
      await api('addShape', { shape: 'rect', parent: fid, x: X0, y: Y0 - 14, w: NAME + cols.length * CW, h: 2, fill: '$muted', name: 'Head rule' });
      const rows = [['Us', 1, 1, 1], ['Incumbent A', 0, 0, 1], ['Incumbent B', 1, 0, 0], ['DIY and spreadsheets', 1, 0, 0]];
      for (let r = 0; r < rows.length; r++) {
        const y = Y0 + r * RH, us = r === 0;
        await api('addShape', { shape: 'rect', parent: fid, x: X0, y, w: NAME + cols.length * CW, h: RH - 12, cornerRadius: 12, fill: us ? '$accent' : '$muted', name: 'Row ' + (r + 1) });
        await api('addText', { text: rows[r][0], parent: fid, x: X0 + 28, y: y + 24, w: NAME - 50, fontSize: 27, fontWeight: us ? 800 : 600, color: us ? '$bg' : '$ink', name: 'Name ' + (r + 1) });
        for (let c = 0; c < cols.length; c++) {
          const yes = !!rows[r][c + 1];
          // '-' not '.': a rule key is a dot-path, so a dot in a layer name
          // splits it and the rule addresses a layer that does not exist
          await api('addText', { text: yes ? '●' : '—', parent: fid, x: X0 + NAME + c * CW, y: y + 22, w: CW - 20, fontSize: 30, align: 'center',
            color: us ? '$bg' : yes ? '$accent' : '$dim', name: 'Mark ' + (r + 1) + '-' + (c + 1) });
        }
      }
      await deckNote(api, fid, 'Be generous about them and specific about you.');
      return { textId: t };
    } }) },

  { lib: 'Presentation Templates', name: 'Funnel', prop: 'title',
    desc: 'Four stages narrowing to the number that matters, with the drop-off between each one called out.',
    props: [
      { name: 'title', type: 'text', target: 'Title' },
      { name: 'a', type: 'text', target: 'Stage 1 value' },
      { name: 'b', type: 'text', target: 'Stage 2 value' },
      { name: 'c', type: 'text', target: 'Stage 3 value' },
      { name: 'd', type: 'text', target: 'Stage 4 value' },
      { name: 'note', type: 'text', target: 'Note' },
      { name: 'rates', type: 'boolean', default: true },
    ],
    rules: [
      { when: '!$rates', set: { 'Rate 1.visible': false, 'Rate 2.visible': false, 'Rate 3.visible': false, 'Drop 1.visible': false, 'Drop 2.visible': false, 'Drop 3.visible': false } },
      { when: '$rates', set: { 'Rate 1.visible': true, 'Rate 2.visible': true, 'Rate 3.visible': true, 'Drop 1.visible': true, 'Drop 2.visible': true, 'Drop 3.visible': true } },
    ],
    controls: [{ prop: 'title', type: 'text', at: 'top' }, { prop: 'rates', type: 'toggle', at: 'top-right' }, { prop: 'note', type: 'text', at: 'bottom' }],
    build: (api, at) => plate(api, { name: 'Funnel', at, build: async (fid) => {
      const t = await deckTitle(api, fid, 'From visit to paid');
      // bars centred on x=590, so the widest still leaves a gutter for the rates
      const rows = [['Visitors', '48,000', 1020], ['Signed up', '7,200', 760], ['Activated', '2,900', 510], ['Paying', '640', 290]];
      const rates = [['15%', 'sign up'], ['40%', 'activate'], ['22%', 'convert']];
      for (let i = 0; i < rows.length; i++) {
        const [nm, val, bw] = rows[i], y = 184 + i * 116, bx = 590 - bw / 2;
        await api('addShape', { shape: 'rect', parent: fid, x: bx, y, w: bw, h: 88, cornerRadius: 10, fill: '$accent', name: 'Stage ' + (i + 1) });
        await api('addText', { text: nm, parent: fid, x: bx + 28, y: y + 30, w: 300, fontSize: 24, fontWeight: 600, color: '$bg', name: 'Stage ' + (i + 1) + ' name' });
        await api('addText', { text: val, parent: fid, x: bx + bw - 260, y: y + 24, w: 232, fontSize: 34, fontWeight: 800, color: '$bg', align: 'right', name: 'Stage ' + (i + 1) + ' value' });
        if (i < 3) {
          await api('addText', { text: rates[i][0], parent: fid, x: 1120, y: y + 78, w: 100, fontSize: 24, fontWeight: 800, color: '$accent', name: 'Rate ' + (i + 1) });
          await api('addText', { text: rates[i][1], parent: fid, x: 1120, y: y + 110, w: 100, fontSize: 15, color: '$dim', name: 'Drop ' + (i + 1) });
        }
      }
      await deckNote(api, fid, 'Last 90 days, new accounts only. One number per stage.');
      return { textId: t };
    } }) },

  { lib: 'Presentation Templates', name: 'Roadmap', prop: 'title',
    desc: 'Four quarters on one rail with the current one marked, and a card of commitments under each.',
    props: [
      { name: 'title', type: 'text', target: 'Title' },
      { name: 'q1', type: 'text', target: 'Milestone 1' },
      { name: 'q2', type: 'text', target: 'Milestone 2' },
      { name: 'q3', type: 'text', target: 'Milestone 3' },
      { name: 'q4', type: 'text', target: 'Milestone 4' },
      { name: 'note', type: 'text', target: 'Note' },
      { name: 'now', type: 'number', default: 2 },
    ],
    rules: [
      { when: '$now == 1', set: { 'Dot 1.fill': '$accent', 'Dot 2.fill': '$muted', 'Dot 3.fill': '$muted', 'Dot 4.fill': '$muted', 'Progress.w': 8 } },
      { when: '$now == 2', set: { 'Dot 1.fill': '$accent', 'Dot 2.fill': '$accent', 'Dot 3.fill': '$muted', 'Dot 4.fill': '$muted', 'Progress.w': 288 } },
      { when: '$now == 3', set: { 'Dot 1.fill': '$accent', 'Dot 2.fill': '$accent', 'Dot 3.fill': '$accent', 'Dot 4.fill': '$muted', 'Progress.w': 576 } },
      { when: '$now == 4', set: { 'Dot 1.fill': '$accent', 'Dot 2.fill': '$accent', 'Dot 3.fill': '$accent', 'Dot 4.fill': '$accent', 'Progress.w': 864 } },
    ],
    controls: [{ prop: 'title', type: 'text', at: 'top' }, { prop: 'now', type: 'segment', at: 'bottom', options: ['1', '2', '3', '4'] }],
    build: (api, at) => plate(api, { name: 'Roadmap', at, build: async (fid) => {
      const t = await deckTitle(api, fid, 'The next four quarters');
      await api('addShape', { shape: 'rect', parent: fid, x: 208, y: 265, w: 864, h: 6, fill: '$muted', name: 'Line' });
      await api('addShape', { shape: 'rect', parent: fid, x: 208, y: 265, w: 288, h: 6, fill: '$accent', name: 'Progress' });
      const qs = [
        ['Q1', 'Private beta with ten teams', ['Onboarding in a day', 'Weekly partner calls', 'First integration live']],
        ['Q2', 'Self-serve signup opens', ['Card and invoice billing', 'Usage limits and alerts', 'Public API reference']],
        ['Q3', 'Enterprise controls ship', ['SSO and directory sync', 'Audit log and retention', 'Security review passed']],
        ['Q4', 'Second region live', ['Data residency in the EU', 'Regional failover tested', 'Two support timezones']],
      ];
      for (let i = 0; i < qs.length; i++) {
        const x = 80 + i * 288, cx = x + 128;
        await api('addText', { text: qs[i][0], parent: fid, x, y: 200, w: 256, fontSize: 32, fontWeight: 800, color: '$ink', align: 'center', name: 'Quarter ' + (i + 1) });
        await api('addShape', { shape: 'ellipse', parent: fid, x: cx - 17, y: 251, w: 34, h: 34, fill: i < 2 ? '$accent' : '$muted', name: 'Dot ' + (i + 1) });
        const card = await api('addFrame', { parent: fid, x, y: 312, w: 256, h: 292, name: 'Quarter card ' + (i + 1), fill: '$muted', cornerRadius: 14 });
        await api('addText', { text: qs[i][1], parent: card.id, x: 24, y: 28, w: 208, fontSize: 22, fontWeight: 700, lineHeight: 1.25, color: '$ink', name: 'Milestone ' + (i + 1) });
        for (let b = 0; b < 3; b++) {
          await api('addShape', { shape: 'ellipse', parent: card.id, x: 24, y: 140 + b * 44, w: 7, h: 7, fill: '$accent', name: 'Tick ' + (i + 1) + '-' + (b + 1) });
          await api('addText', { text: qs[i][2][b], parent: card.id, x: 42, y: 132 + b * 44, w: 198, fontSize: 16, lineHeight: 1.35, color: '$dim', name: 'Detail ' + (i + 1) + '-' + (b + 1) });
        }
      }
      await deckNote(api, fid, 'Dates are commitments. Anything without an owner does not belong here.');
      return { textId: t };
    } }) },

  { lib: 'Presentation Templates', name: 'Process flow', prop: 'title',
    desc: 'Two or three steps with connectors: the how it works slide, without redrawing arrows every time.',
    props: [
      { name: 'title', type: 'text', target: 'Title' },
      { name: 'a', type: 'text', target: 'Step 1' },
      { name: 'b', type: 'text', target: 'Step 2' },
      { name: 'c', type: 'text', target: 'Step 3' },
      { name: 'note', type: 'text', target: 'Note' },
      { name: 'steps', type: 'number', default: 3 },
    ],
    rules: [
      { when: '$steps < 3', set: { 'Card 3.visible': false, 'Arrow 2.visible': false, 'Card 1.x': 273, 'Card 2.x': 660, 'Arrow 1.x': 621 } },
      { when: '$steps >= 3', set: { 'Card 3.visible': true, 'Arrow 2.visible': true, 'Card 1.x': 80, 'Card 2.x': 467, 'Arrow 1.x': 428 } },
    ],
    controls: [{ prop: 'title', type: 'text', at: 'top' }, { prop: 'steps', type: 'segment', at: 'top-right', options: ['2', '3'] }, { prop: 'note', type: 'text', at: 'bottom' }],
    build: (api, at) => plate(api, { name: 'Process flow', at, build: async (fid) => {
      const t = await deckTitle(api, fid, 'How it works');
      const steps = [
        ['Connect', 'One click, no migration', ['Read-only to start', 'Live in about five minutes', 'Nothing to install']],
        ['Automate', 'The busywork runs itself', ['Rules you can read', 'Every change is reversible', 'Runs on your schedule']],
        ['Ship', 'Hours back, every week', ['One place to review', 'Exports to your stack', 'Audit trail included']],
      ];
      for (let i = 0; i < steps.length; i++) {
        const x = 80 + i * 387;
        // a FRAME, not a bare rect: a rule moves the card and its contents at once
        const card = await api('addFrame', { parent: fid, x, y: 196, w: 346, h: 408, name: 'Card ' + (i + 1), fill: '$muted', cornerRadius: 18 });
        await api('addShape', { shape: 'ellipse', parent: card.id, x: 36, y: 40, w: 56, h: 56, fill: '$accent', name: 'Bullet ' + (i + 1) });
        await api('addText', { text: String(i + 1), parent: card.id, x: 36, y: 54, w: 56, fontSize: 26, fontWeight: 800, color: '$bg', align: 'center', name: 'Number ' + (i + 1) });
        await api('addText', { text: steps[i][0], parent: card.id, x: 36, y: 132, w: 274, fontSize: 36, fontWeight: 700, color: '$ink', name: 'Step ' + (i + 1) });
        await api('addText', { text: steps[i][1], parent: card.id, x: 36, y: 190, w: 274, fontSize: 20, lineHeight: 1.4, color: '$ink', name: 'Detail ' + (i + 1) });
        await api('addShape', { shape: 'rect', parent: card.id, x: 36, y: 262, w: 274, h: 2, fill: '$bg', name: 'Rule ' + (i + 1) });
        for (let b = 0; b < 3; b++) {
          await api('addShape', { shape: 'ellipse', parent: card.id, x: 36, y: 296 + b * 42, w: 7, h: 7, fill: '$accent', name: 'Tick ' + (i + 1) + '-' + (b + 1) });
          await api('addText', { text: steps[i][2][b], parent: card.id, x: 54, y: 288 + b * 42, w: 256, fontSize: 17, color: '$dim', name: 'Fine ' + (i + 1) + '-' + (b + 1) });
        }
        if (i < steps.length - 1) await api('addText', { text: '→', parent: fid, x: 428 + i * 387, y: 380, w: 40, fontSize: 34, color: '$accent', align: 'center', name: 'Arrow ' + (i + 1) });
      }
      await deckNote(api, fid, 'Three steps at most. If it needs four, the product is doing too much.');
      return { textId: t };
    } }) },

  { lib: 'Presentation Templates', name: 'Pricing tiers', prop: 'title',
    desc: 'Three plans with one recommended. The highlight moves with a switch, so the deck and the pricing page can agree.',
    props: [
      { name: 'title', type: 'text', target: 'Title' },
      { name: 'p1', type: 'text', target: 'Price 1' },
      { name: 'p2', type: 'text', target: 'Price 2' },
      { name: 'p3', type: 'text', target: 'Price 3' },
      { name: 'note', type: 'text', target: 'Note' },
      { name: 'best', type: 'number', default: 2 },
    ],
    rules: [
      { when: '$best == 1', set: { 'Ring 1.visible': true, 'Ring 2.visible': false, 'Ring 3.visible': false, 'Badge.x': 96, 'Badge label.x': 96,
        'CTA 1.fill': '$accent', 'CTA 2.fill': '$bg', 'CTA 3.fill': '$bg', 'CTA label 1.fill': '$bg', 'CTA label 2.fill': '$ink', 'CTA label 3.fill': '$ink' } },
      { when: '$best == 2', set: { 'Ring 1.visible': false, 'Ring 2.visible': true, 'Ring 3.visible': false, 'Badge.x': 483, 'Badge label.x': 483,
        'CTA 1.fill': '$bg', 'CTA 2.fill': '$accent', 'CTA 3.fill': '$bg', 'CTA label 1.fill': '$ink', 'CTA label 2.fill': '$bg', 'CTA label 3.fill': '$ink' } },
      { when: '$best == 3', set: { 'Ring 1.visible': false, 'Ring 2.visible': false, 'Ring 3.visible': true, 'Badge.x': 870, 'Badge label.x': 870,
        'CTA 1.fill': '$bg', 'CTA 2.fill': '$bg', 'CTA 3.fill': '$accent', 'CTA label 1.fill': '$ink', 'CTA label 2.fill': '$ink', 'CTA label 3.fill': '$bg' } },
    ],
    controls: [{ prop: 'title', type: 'text', at: 'top' }, { prop: 'best', type: 'segment', at: 'bottom', options: ['1', '2', '3'] }],
    build: (api, at) => plate(api, { name: 'Pricing tiers', at, build: async (fid) => {
      const t = await deckTitle(api, fid, 'Simple pricing');
      const plans = [
        ['Starter', '$0', 'Up to 3 people', ['Unlimited projects', 'Community support', '30 days of history', 'Single workspace'], 'Start free'],
        ['Team', '$1,480', 'Per team, per year', ['Everything in Starter', 'Roles and permissions', 'One year of history', 'Email support'], 'Start a trial'],
        ['Scale', 'Custom', 'Controls and SSO', ['Everything in Team', 'SSO and directory sync', 'Audit log and residency', 'Named support contact'], 'Talk to sales'],
      ];
      for (let i = 0; i < plans.length; i++) {
        const x = 80 + i * 387;
        const card = await api('addFrame', { parent: fid, x, y: 202, w: 346, h: 402, name: 'Tier ' + (i + 1), fill: '$muted', cornerRadius: 18 });
        await api('addText', { text: plans[i][0], parent: card.id, x: 32, y: 28, w: 282, fontSize: 21, fontWeight: 700, color: '$dim', letterSpacing: 0.8, name: 'Plan ' + (i + 1) });
        await api('addText', { text: plans[i][1], parent: card.id, x: 32, y: 58, w: 282, fontSize: 52, fontWeight: 800, color: '$ink', name: 'Price ' + (i + 1) });
        await api('addText', { text: plans[i][2], parent: card.id, x: 32, y: 128, w: 282, fontSize: 18, color: '$dim', name: 'Terms ' + (i + 1) });
        await api('addShape', { shape: 'rect', parent: card.id, x: 32, y: 168, w: 282, h: 2, fill: '$bg', name: 'Divider ' + (i + 1) });
        for (let f = 0; f < 4; f++) {
          await api('addShape', { shape: 'ellipse', parent: card.id, x: 32, y: 202 + f * 36, w: 7, h: 7, fill: '$accent', name: 'Dot ' + (i + 1) + '-' + (f + 1) });
          await api('addText', { text: plans[i][3][f], parent: card.id, x: 50, y: 194 + f * 36, w: 264, fontSize: 17, color: '$dim', name: 'Feature ' + (i + 1) + '-' + (f + 1) });
        }
        await api('addShape', { shape: 'rect', parent: card.id, x: 32, y: 344, w: 282, h: 50, cornerRadius: 25, fill: i === 1 ? '$accent' : '$bg', name: 'CTA ' + (i + 1) });
        await api('addText', { text: plans[i][4], parent: card.id, x: 32, y: 358, w: 282, fontSize: 18, fontWeight: 700, align: 'center', color: i === 1 ? '$bg' : '$ink', name: 'CTA label ' + (i + 1) });
        await api('addShape', { shape: 'rect', parent: fid, x: x - 3, y: 199, w: 352, h: 408, cornerRadius: 21, fill: 'none', stroke: '$accent', strokeWidth: 3, name: 'Ring ' + (i + 1), visible: i === 1 });
      }
      await api('addShape', { shape: 'rect', parent: fid, x: 483, y: 178, w: 140, h: 32, cornerRadius: 16, fill: '$accent', name: 'Badge' });
      await api('addText', { text: 'Most chosen', parent: fid, x: 483, y: 186, w: 140, fontSize: 16, fontWeight: 700, color: '$bg', align: 'center', name: 'Badge label' });
      await deckNote(api, fid, 'Name the plan you want them to pick, and say why it is that one.');
      return { textId: t };
    } }) },

  { lib: 'Presentation Templates', name: 'Metric row', prop: 'title', desc: 'Three headline numbers in a row, each figure its own editable text.',
    props: [
      { name: 'title', type: 'text', target: 'Title' },
      { name: 'a', type: 'text', target: 'Figure 1' },
      { name: 'b', type: 'text', target: 'Figure 2' },
      { name: 'c', type: 'text', target: 'Figure 3' },
      { name: 'shown', type: 'number', default: 3 },
    ],
    rules: [
      { when: '$shown < 3', set: { 'Cell 3.visible': false } },
      { when: '$shown >= 3', set: { 'Cell 3.visible': true } },
      { when: '$shown < 2', set: { 'Cell 2.visible': false } },
      { when: '$shown >= 2', set: { 'Cell 2.visible': true } },
    ],
    controls: [
      { prop: 'title', type: 'text', at: 'top' },
      { prop: 'shown', type: 'segment', at: 'top-right', options: ['1', '2', '3'] },
    ],
    build: (api, at) => slide(api, { name: 'Metric row', at, build: async (fid) => {
      const t = await api('addText', { text: 'Traction', parent: fid, w: 700, fontSize: 44, fontWeight: 800, color: '$ink', name: 'Title' });
      const row = await api('addFrame', { parent: fid, x: 0, y: 0, w: 1104, h: 260, name: 'Metrics', fill: 'none' });
      await api('setLayout', { id: row.id, dir: 'row', gap: 40, justify: 'between' });
      const cells = [['3.4×', 'year on year'], ['82%', 'weekly retention'], ['$1.2M', 'annual run rate']];
      for (let i = 0; i < cells.length; i++) {
        const [big, small] = cells[i];
        // NUMBERED names: three layers called "Figure" meant a rule or a prop
        // could only ever address the first one
        const cell = await api('addFrame', { parent: row.id, x: 0, y: 0, w: 330, h: 190, name: 'Cell ' + (i + 1), fill: '$surface', cornerRadius: 18 });
        await api('setLayout', { id: cell.id, dir: 'col', gap: 8, pad: [32, 32, 32, 32], justify: 'center' });
        await api('addText', { text: big, parent: cell.id, w: 260, fontSize: 56, fontWeight: 800, color: '$accent', name: 'Figure ' + (i + 1) });
        await api('addText', { text: small, parent: cell.id, w: 260, fontSize: 18, color: '$dim', name: 'Label ' + (i + 1) });
      }
      return { textId: t.id };
    } }) },
];

/**
 * Build one spec, turn it into a component with an editable text property,
 * export the package, then remove the scaffolding.
 * `api(name, args)` runs a widget command and returns its result.
 */
export async function ensureBalloonVars(api) {
  // Balloons ship their OWN paper/ink rather than borrowing a deck's $bg/$ink:
  // in a dark-themed document the deck tokens invert the balloon (dark bubble,
  // light letters), which is not what a comic balloon should default to.
  // exportComponent bundles whatever the subtree references, so these travel
  // with the component and stay re-themable afterwards.
  await api('defineVariable', { name: 'balloon-paper', values: { default: '#ffffff' } });
  await api('defineVariable', { name: 'balloon-ink', values: { default: '#101014' } });
}

/**
 * The DECK tokens the presentation components paint with.
 *
 * exportComponent bundles only the variables the subtree actually references
 * AND that exist in the building document — so seeding from a document that
 * never installed the deck theme published components whose $ink/$bg/$accent
 * resolved to nothing, and every one of them placed as a flat grey box. The
 * seeder defines them first, exactly as balloons do with their own paper and
 * ink, and the definitions then travel inside each package.
 *
 * Values match the Deck theme pack's Light mode; a document that installs the
 * full theme gets all five modes and these are overwritten by the merge.
 */
export async function ensureDeckVars(api) {
  await api('defineVariable', { name: 'bg', values: { default: '#ffffff' } });
  await api('defineVariable', { name: 'ink', values: { default: '#12151a' } });
  await api('defineVariable', { name: 'muted', values: { default: '#e3e6ea' } });
  // $muted is a SURFACE tint. Secondary TEXT needs its own token, or every
  // caption in these components paints light grey on light grey.
  await api('defineVariable', { name: 'dim', values: { default: '#6b7280' } });
  await api('defineVariable', { name: 'accent', values: { default: '#7c5cff' } });
}

export async function buildAndExport(api, spec, at) {
  const made = await spec.build(api, at);
  if (!made || made.error || !made.id) return { error: (made && made.error) || 'build failed' };
  const mk = await api('createComponent', { id: made.id });
  if (mk && mk.error) return { error: 'createComponent: ' + mk.error };
  // Layers are addressed BY NAME, the same contract the UI kits use, so a
  // spec declares props/rules/controls without knowing any ids.
  const scene = await api('getScene');
  const byName = {};
  (function walk(pid) {
    for (const k of scene.nodes.filter((n) => n.parent === pid)) {
      if (k.name && byName[k.name] == null) byName[k.name] = k.id;
      walk(k.id);
    }
  })(made.id);
  for (const p of (spec.props || [])) {
    const args = { componentId: made.id, name: p.name, type: p.type || 'text', defaultValue: p.default };
    // `made.textId` stays supported so a builder can point at a layer it made
    const tid = p.target ? byName[p.target] : (p.name === spec.prop ? made.textId : null);
    if (tid) args.target = tid;
    const r = await api('defineComponentProp', args);
    if (r && r.error) return { error: 'prop ' + p.name + ': ' + r.error };
  }
  if (spec.rules && spec.rules.length) {
    const r = await api('setComponentRules', { id: made.id, rules: spec.rules });
    if (r && r.error) return { error: 'rules: ' + r.error };
  }
  if (spec.controls && spec.controls.length) {
    const r = await api('setComponentControls', { id: made.id, controls: spec.controls });
    if (r && r.error) return { error: 'controls: ' + r.error };
  }
  const ex = await api('exportComponent', { id: made.id });
  if (!ex || ex.error || !ex.package) return { error: (ex && ex.error) || 'export failed' };
  await api('deleteNode', { id: made.id }); // authoring leaves no residue
  return { package: ex.package };
}
