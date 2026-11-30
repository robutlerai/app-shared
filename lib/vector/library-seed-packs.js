/**
 * library-seed-packs.js — the FLAGSHIP community libraries, as data.
 *
 * Seeding a library is publishing pack blobs through the ordinary library
 * flow: the blob goes to public CAS (`host.content.export`) and a small index
 * row goes to app KV (`robutler/library-publish`). Nothing here is a special
 * case — an installed pack from this file is indistinguishable from one a
 * user published, which is the point: the seed content is a worked example of
 * what the community tooling can produce.
 *
 * The packs deliberately lean on machinery that already exists, so they stay
 * small and stay LIVE: screentones are `gen` patterns (parametric, resolution
 * free, re-tunable after install), theme tokens are variable sets with MODES
 * (switch mode = retheme the whole deck), brushes are art-brush definitions
 * the stroke renderer already knows how to warp.
 *
 * Re-runnable: `seedLibraries(host, { only, share })` publishes every pack and
 * returns a per-pack result. Publishing the same pack twice creates a second
 * index row, so pass `existing` (from library-list) to skip what is there.
 */

// ---------------------------------------------------------------- swatches --
// `swatches` packs are { name, groups:[{ name, colors:[{ n, c }] }] }.

const MANGA_INK = {
  name: 'Manga ink + tone', groups: [
    { name: 'sumi ramp', colors: [
      { n: 'sumi-100', c: '#101014' }, { n: 'sumi-80', c: '#33333b' }, { n: 'sumi-60', c: '#5a5a64' },
      { n: 'sumi-40', c: '#8b8b95' }, { n: 'sumi-20', c: '#c2c2c9' }, { n: 'sumi-10', c: '#e3e3e8' },
      { n: 'paper', c: '#fafaf7' },
    ] },
    { name: 'accents', colors: [
      { n: 'blush', c: '#e86a73' }, { n: 'indigo', c: '#3d4a8a' }, { n: 'sakura', c: '#f4c6cf' },
      { n: 'gold', c: '#d9a441' },
    ] },
  ],
};

const COMIC_POP = {
  name: 'Comic pop', groups: [
    { name: 'ink + paper', colors: [
      { n: 'ink', c: '#141414' }, { n: 'warm-ink', c: '#2b2118' }, { n: 'paper', c: '#f7f1df' }, { n: 'aged-paper', c: '#efe3bd' },
    ] },
    { name: 'heroes', colors: [
      { n: 'hero-red', c: '#d7263d' }, { n: 'hero-blue', c: '#1b6ca8' }, { n: 'hero-yellow', c: '#f7c948' }, { n: 'sidekick-green', c: '#2e933c' },
    ] },
    { name: 'ben-day tints', colors: [
      { n: 'dot-cyan', c: '#59c1e8' }, { n: 'dot-magenta', c: '#ef6eb5' }, { n: 'dot-flesh', c: '#f6c9a0' }, { n: 'dot-shadow', c: '#7469b6' },
    ] },
  ],
};

const DECK_NEUTRALS = {
  name: 'Deck neutrals + accents', groups: [
    { name: 'light', colors: [
      { n: 'bg', c: '#ffffff' }, { n: 'surface', c: '#f4f5f7' }, { n: 'line', c: '#e3e6ea' },
      { n: 'ink', c: '#12151a' }, { n: 'muted', c: '#5d6672' },
    ] },
    { name: 'dark', colors: [
      { n: 'bg', c: '#0e1116' }, { n: 'surface', c: '#171b22' }, { n: 'line', c: '#262c36' },
      { n: 'ink', c: '#f2f4f7' }, { n: 'muted', c: '#9aa4b2' },
    ] },
    { name: 'accents', colors: [
      { n: 'violet', c: '#7c5cff' }, { n: 'teal', c: '#12a594' }, { n: 'amber', c: '#f0a202' },
      { n: 'rose', c: '#e0396a' }, { n: 'sky', c: '#3b82f6' },
    ] },
  ],
};

const INVESTOR = {
  name: 'Investor clean', groups: [
    { name: 'base', colors: [
      { n: 'bg', c: '#fbfbfd' }, { n: 'ink', c: '#0b0d12' }, { n: 'muted', c: '#616b7a' }, { n: 'line', c: '#dfe3e9' },
    ] },
    { name: 'data', colors: [
      { n: 'series-1', c: '#2f6df6' }, { n: 'series-2', c: '#12a594' }, { n: 'series-3', c: '#f0a202' },
      { n: 'series-4', c: '#8b5cf6' }, { n: 'series-5', c: '#e0396a' }, { n: 'grid', c: '#eceff3' },
    ] },
  ],
};

// ---------------------------------------------------------------- patterns --
// `gen` patterns stay PARAMETRIC after install: every knob the generator
// declares shows up as a slider on the fill, so one screentone covers a whole
// family of pitches instead of shipping twelve frozen tiles.

const P = (id, name, script, params, w = 64, h = 64) => ({ id, name, box: { w, h }, source: { kind: 'gen', script, params } });

const SCREENTONES = {
  name: 'Screentones', patterns: Object.fromEntries([
    P('tone-fine', 'Tone 60 (fine)', 'benday', { size: 2, gap: 5, stagger: 50 }),
    P('tone-mid', 'Tone 40 (mid)', 'benday', { size: 3, gap: 8, stagger: 50 }),
    P('tone-coarse', 'Tone 20 (coarse)', 'benday', { size: 5, gap: 13, stagger: 50 }),
    P('tone-grad', 'Gradient tone', 'halftone', { cell: 9, bias: 55 }),
    P('tone-noise', 'Noise tone', 'stipple', { density: 42, size: 1.6, vary: 70, seed: 11 }),
    P('tone-sand', 'Sand grain', 'speckle', { density: 60, size: 1.2, vary: 80, seed: 5 }),
    P('tone-hatch', 'Hatching', 'crosshatch', { gap: 7, line: 0.9 }),
    P('tone-lines', 'Ink lines', 'printlines', { gap: 6, thick: 1.4, jitter: 55, skip: 18, seed: 9 }),
  ].map((p) => [p.id, p])),
};

const DECK_TEXTURES = {
  name: 'Deck backgrounds', patterns: Object.fromEntries([
    P('deck-grid', 'Blueprint grid', 'grid', { cell: 32, line: 1 }),
    P('deck-dots', 'Dot field', 'dots', { size: 2, gap: 26, jitter: 0, sizeJitter: 0, seed: 7 }),
    P('deck-dots-soft', 'Scattered dots', 'dots', { size: 2, gap: 22, jitter: 45, sizeJitter: 35, seed: 3 }),
    P('deck-diag', 'Diagonal rule', 'crosshatch', { gap: 22, line: 0.8 }),
    P('deck-halftone', 'Halftone fade', 'halftone', { cell: 14, bias: 35 }),
  ].map((p) => [p.id, p])),
};

// ----------------------------------------------------------------- brushes --
// Art brushes are ribbon-warped artwork: the `art.paths` outline is stretched
// along whatever path it is applied to, so one definition inks any stroke.
// These are hand-shaped silhouettes, not Brush-maker output, so the pressure
// character reads correctly at any weight.

const A = (id, name, w, h, d, defaults) => ({ id, name, type: 'art', box: { w, h }, art: { paths: [{ d, fill: '#1f2430', tint: true }] }, ...(defaults ? { defaults } : {}) });

// Width profiles as point lists: [{ u (0..1 along the path), w (x weight) }].
// The Stroke panel's Width curve edits exactly these, so a library brush opens
// in the editor already shaped the way its author inked it.
const WP = {
  gpen: [{ u: 0, w: 0.12 }, { u: 0.18, w: 0.85 }, { u: 0.42, w: 1.15 }, { u: 0.78, w: 0.6 }, { u: 1, w: 0.08 }],
  maru: [{ u: 0, w: 0.7 }, { u: 0.5, w: 1 }, { u: 1, w: 0.7 }],
  fude: [{ u: 0, w: 0.55 }, { u: 0.22, w: 1.3 }, { u: 0.6, w: 0.9 }, { u: 1, w: 0.06 }],
  dry: [{ u: 0, w: 0.8 }, { u: 0.35, w: 1.1 }, { u: 0.7, w: 0.75 }, { u: 1, w: 0.95 }],
};

const MANGA_BRUSHES = {
  name: 'Manga inking', brushes: Object.fromEntries([
    // G-pen: thin entry, belly at ~40%, whip-thin exit — the shape that makes
    // manga line art read as hand-inked
    A('g-pen', 'G-pen', 200, 24, 'M0 12 C 26 5.4, 52 2.2, 80 2 C 116 1.8, 152 5.4, 200 11.6 C 152 17.8, 116 21.4, 80 21.2 C 52 21, 26 18, 0 12 Z', { profile: WP.gpen }),
    // maru (mapping) pen: near-uniform hairline with the faintest swell
    A('maru', 'Maru liner', 200, 12, 'M0 6 C 40 4.4, 80 3.7, 120 3.7 C 160 3.7, 180 4.4, 200 5.4 C 180 7, 160 7.7, 120 7.7 C 80 7.7, 40 7.2, 0 6 Z', { profile: WP.maru }),
    // brush pen: heavy belly, long tapered release
    A('fude', 'Brush pen', 220, 40, 'M0 20 C 18 8, 44 2, 74 2 C 118 2, 160 9, 220 18 C 160 27, 118 36, 74 36 C 44 36, 18 30, 0 20 Z', { profile: WP.fude }),
    // dry brush: split-hair chatter, drawn as parallel slivers
    { id: 'dry-brush', name: 'Dry brush', type: 'art', box: { w: 200, h: 26 },
      art: { paths: [
        { d: 'M0 6 C 50 3, 110 2.4, 200 4 C 110 7, 50 8, 0 6 Z', fill: '#1f2430', tint: true },
        { d: 'M6 13 C 60 11, 120 10.6, 196 12 C 120 14.6, 60 15, 6 13 Z', fill: '#1f2430', tint: true },
        { d: 'M2 20 C 44 18.4, 104 18, 188 19.4 C 104 22, 44 22.4, 2 20 Z', fill: '#1f2430', tint: true },
      ] }, defaults: { profile: WP.dry } },
  ].map((b) => [b.id, b])),
};

// Comics inking: a heavier, flatter hand than the manga set. Hero line for
// figure outlines, feather for shading wedges, marker for flat blacks, and a
// rough contour for weathered panel edges.
const COMIC_BRUSHES = {
  name: 'Comic inking', brushes: Object.fromEntries([
    A('hero-line', 'Hero line', 200, 26, 'M0 13 C 30 6, 62 3, 96 3 C 138 3, 172 6.5, 200 12 C 172 19, 138 23, 96 23 C 62 23, 30 20, 0 13 Z',
      { profile: [{ u: 0, w: 0.25 }, { u: 0.5, w: 1.2 }, { u: 1, w: 0.25 }] }),
    A('feather', 'Feather', 200, 18, 'M0 9 C 44 5.5, 96 3.6, 200 2.6 C 96 8.4, 44 10.8, 0 9 Z',
      { profile: [{ u: 0, w: 1.35 }, { u: 0.45, w: 0.7 }, { u: 1, w: 0.05 }] }),
    A('flat-marker', 'Flat marker', 200, 30, 'M0 4 H200 V26 H0 Z',
      { profile: [{ u: 0, w: 1 }, { u: 0.06, w: 1 }, { u: 0.94, w: 1 }, { u: 1, w: 1 }] }),
    { id: 'rough-edge', name: 'Rough edge', type: 'art', box: { w: 200, h: 20 },
      art: { paths: [
        { d: 'M0 10 C 22 6.4, 40 8.6, 62 6 C 88 3, 104 9.4, 128 6.6 C 152 3.8, 176 9, 200 7 C 176 13.6, 152 10.8, 128 13.4 C 104 16, 88 10.6, 62 13.6 C 40 16.2, 22 13.8, 0 10 Z', fill: '#1f2430', tint: true },
      ] }, defaults: { profile: [{ u: 0, w: 0.6 }, { u: 0.3, w: 1.1 }, { u: 0.62, w: 0.8 }, { u: 1, w: 1.05 }] } },
  ].map((b) => [b.id, b])),
};

// ------------------------------------------------------------- variables ----
// THE DECK WOW: theme tokens with MODES. Install the set, switch the document
// mode, and every layer bound to $bg/$ink/$accent rethemes at once — five
// curated looks from one deck.

const THEME_MODES = ['Light', 'Dark', 'Warm', 'Bold', 'Editorial'];
const tok = (type, [a, b, c, d, e]) => ({ $type: type, $value: a, $extensions: { modes: { Light: a, Dark: b, Warm: c, Bold: d, Editorial: e } } });

const DECK_THEME = {
  modes: THEME_MODES,
  tokens: {
    bg: tok('color', ['#ffffff', '#0e1116', '#fdf6ec', '#12103a', '#f7f4ef']),
    surface: tok('color', ['#f4f5f7', '#171b22', '#f6ebd9', '#1d1a55', '#ece7de']),
    ink: tok('color', ['#12151a', '#f2f4f7', '#2c2114', '#ffffff', '#1a1a1a']),
    muted: tok('color', ['#5d6672', '#9aa4b2', '#7a6550', '#b9b4e6', '#6b675f']),
    accent: tok('color', ['#7c5cff', '#8b7bff', '#c2703d', '#ffd166', '#b03a2e']),
    line: tok('color', ['#e3e6ea', '#262c36', '#e6d7bf', '#332e6b', '#ded8cd']),
    'radius-card': tok('number', [16, 16, 20, 8, 2]),
    'gap-block': tok('number', [24, 24, 28, 20, 32]),
    'title-size': tok('number', [56, 56, 54, 64, 50]),
    'body-size': tok('number', [20, 20, 20, 22, 19]),
  },
};

const PITCH_THEME = {
  modes: ['Clean', 'Dark', 'Bold'],
  tokens: {
    bg: { $type: 'color', $value: '#fbfbfd', $extensions: { modes: { Clean: '#fbfbfd', Dark: '#0b0d12', Bold: '#0d2b4e' } } },
    ink: { $type: 'color', $value: '#0b0d12', $extensions: { modes: { Clean: '#0b0d12', Dark: '#f5f7fa', Bold: '#ffffff' } } },
    muted: { $type: 'color', $value: '#616b7a', $extensions: { modes: { Clean: '#616b7a', Dark: '#98a2b3', Bold: '#a7c4e2' } } },
    accent: { $type: 'color', $value: '#2f6df6', $extensions: { modes: { Clean: '#2f6df6', Dark: '#5b8dff', Bold: '#ffc94a' } } },
    'series-1': { $type: 'color', $value: '#2f6df6', $extensions: { modes: { Clean: '#2f6df6', Dark: '#5b8dff', Bold: '#ffc94a' } } },
    'series-2': { $type: 'color', $value: '#12a594', $extensions: { modes: { Clean: '#12a594', Dark: '#2fd4c0', Bold: '#63e6be' } } },
    'series-3': { $type: 'color', $value: '#f0a202', $extensions: { modes: { Clean: '#f0a202', Dark: '#ffbe3d', Bold: '#ff8fab' } } },
    'chart-h': { $type: 'number', $value: 220, $extensions: { modes: { Clean: 220, Dark: 220, Bold: 240 } } },
  },
};

// --------------------------------------------------------------- the packs --
/** Every pack: { lib, kind, name, desc, data } — `data` is exactly what the
 *  matching `kinds[kind].unpack` expects on install. */
export const SEED_PACKS = [
  // --- Comics + Manga ----------------------------------------------------
  // ONE library, for the same reason Pitch Deck lives with the templates
  // (below): manga and comics are two traditions of one discipline, and they
  // were 5/7 byte-identical — the same screentones and the same four scripts
  // shipped twice, so lettering one page meant installing two libraries.
  // What actually differs is the INK and the BRUSH FEEL, so both of those are
  // kept, side by side, and everything shared is published once.
  { lib: 'Comics + Manga', kind: 'swatches', name: 'Manga ink + tone', desc: 'Seven-step sumi ramp plus accent inks, matched to the screentones.', data: { swatches: MANGA_INK } },
  { lib: 'Comics + Manga', kind: 'swatches', name: 'Comic pop', desc: 'Newsprint ink and paper, hero primaries, ben-day tints.', data: { swatches: COMIC_POP } },
  { lib: 'Comics + Manga', kind: 'brushes', name: 'Manga inking', desc: 'G-pen, maru liner, brush pen and dry brush as pressure-shaped art brushes.', data: { name: 'Manga inking', brushes: MANGA_BRUSHES.brushes } },
  { lib: 'Comics + Manga', kind: 'brushes', name: 'Comic inking', desc: 'Hero line, feather, flat marker and rough edge, each with its own pressure curve.', data: { name: 'Comic inking', brushes: COMIC_BRUSHES.brushes } },
  { lib: 'Comics + Manga', kind: 'patterns', name: 'Screentones', desc: 'Ben-day tones at classic pitches, gradient, noise, hatching, all parametric.', data: { name: 'Screentones', patterns: SCREENTONES.patterns } },

  // --- Presentation Templates -------------------------------------------
  { lib: 'Presentation Templates', kind: 'vars', name: 'Deck theme (5 modes)', desc: 'bg/surface/ink/muted/accent plus type and radius scales. Switch mode to retheme the whole deck.', data: DECK_THEME },
  { lib: 'Presentation Templates', kind: 'swatches', name: 'Deck neutrals + accents', desc: 'Light and dark neutral ramps with five accent hues.', data: { swatches: DECK_NEUTRALS } },
  { lib: 'Presentation Templates', kind: 'patterns', name: 'Deck backgrounds', desc: 'Restrained grids, dot fields and halftone fades for slide backgrounds.', data: { name: 'Deck backgrounds', patterns: DECK_TEXTURES.patterns } },

  // --- scripts (code resolved from the app's built-in registry at seed
  //     time — never duplicated here, so a fix to a built-in ships onward) ---
  { lib: 'Presentation Templates', kind: 'script', fromBuiltin: 'Deck starter', name: 'Deck starter', desc: 'A run of slides in one of 26 presentation styles, from Swiss editorial and keynote minimal to bento, glass, brutalist and terminal.' },
  { lib: 'Presentation Templates', kind: 'script', fromBuiltin: 'Slide motion', name: 'Slide motion', desc: 'Reads the selected slide and choreographs an entrance for its headline, eyebrow, body and pictures.' },
  { lib: 'Presentation Templates', kind: 'script', fromBuiltin: 'Pitch deck', name: 'Pitch deck', desc: 'The canonical ten-slide fundraise arc, composed: problem cards, a why-now timeline, TAM/SAM/SOM rings, a competitor table, a traction chart, unit economics and a use-of-funds ask. Any of the 26 styles.' },
  { lib: 'Comics + Manga', kind: 'script', fromBuiltin: 'Comic page', name: 'Comic page', desc: 'Comic and manga page layouts, from a shonen action page to a webtoon scroll. Lands in the Slides tab.' },
  { lib: 'Comics + Manga', kind: 'script', fromBuiltin: 'Speed lines', name: 'Speed lines', desc: 'Focus lines, motion streaks, impact flash: the four ways a page shows speed.' },
  { lib: 'Comics + Manga', kind: 'script', fromBuiltin: 'Panel borders', name: 'Panel borders', desc: 'Wavy for a flashback, jagged for shock, doubled for emphasis, none to bleed.' },
  { lib: 'Comics + Manga', kind: 'script', fromBuiltin: 'Sound effect', name: 'Sound effect', desc: 'Onomatopoeia as outlined display lettering with a drop shadow and a tilt.' },

  // Investor palettes live WITH the templates: one presentation library, not
  // two that overlap. A pitch is a presentation with a specific job, not a
  // separate discipline — splitting them meant installing two libraries to get
  // one deck, and the same Slide motion script shipped twice.
  { lib: 'Presentation Templates', kind: 'vars', name: 'Investor theme (3 modes)', desc: 'Investor-clean palette with a five-series data ramp and chart sizing.', data: PITCH_THEME },
  { lib: 'Presentation Templates', kind: 'swatches', name: 'Investor clean', desc: 'Neutral base plus a colour-blind-safe five-series data ramp.', data: { swatches: INVESTOR } },
];

const slug = (s) => String(s || 'item').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32) || 'item';

/**
 * Publish every pack (or a subset) through the ordinary library flow.
 * `host` is the widget host bridge. Returns [{ lib, kind, name, ok, error }].
 * Pass `existing` (rows from robutler/library-list) to skip already-seeded
 * entries — publishing twice would create duplicate index rows.
 */
export async function seedLibraries(host, { only = null, share = true, author = 'robutler', existing = [], packs = SEED_PACKS, builtinScripts = [] } = {}) {
  const have = new Set((existing || []).map((e) => (e.l || '') + '|' + (e.y || '') + '|' + (e.n || '')));
  const out = [];
  for (const p of packs) {
    if (only && !(Array.isArray(only) ? only : [only]).includes(p.lib)) continue;
    if (have.has(p.lib + '|' + p.kind + '|' + p.name)) { out.push({ ...p, skipped: 'already published' }); continue; }
    try {
      let data = p.data;
      if (p.fromBuiltin) {
        const b = (builtinScripts || []).find((x) => x && x.name === p.fromBuiltin);
        if (!b) { out.push({ lib: p.lib, kind: p.kind, name: p.name, error: 'built-in script not found: ' + p.fromBuiltin }); continue; }
        data = { script: { name: p.name, description: p.desc || b.description, params: b.params || [], code: b.code, live: !!b.live, effect: !!b.effect, section: b.section || '' } };
      }
      const json = JSON.stringify(data);
      if (json.length > 512 * 1024) { out.push({ lib: p.lib, kind: p.kind, name: p.name, error: 'over the 512KB pack cap' }); continue; }
      const exp = await host.content.export(json, { name: slug(p.name) + '.' + p.kind + '.json', mime: 'application/json', visibility: 'public' });
      if (!exp || !exp.id) { out.push({ lib: p.lib, kind: p.kind, name: p.name, error: 'CAS export failed' }); continue; }
      const res = await host.fn.invoke('robutler/library-publish', {
        name: p.name, kind: p.kind, cid: exp.id, size: json.length,
        author, lib: p.lib, share: !!share, desc: p.desc,
      });
      out.push({ lib: p.lib, kind: p.kind, name: p.name, ok: !!(res && res.ok), error: res && res.ok ? undefined : ((res && res.error) || 'publish failed'), kb: Math.round(json.length / 1024) });
    } catch (e) {
      out.push({ lib: p.lib, kind: p.kind, name: p.name, error: String((e && e.message) || e).slice(0, 140) });
    }
  }
  return out;
}
