/**
 * slide-styles.js — the STYLE LIBRARIES behind the generators.
 *
 * Three tables, all pure data, all reachable from the script sandbox as
 * `api.fx.slideStyles` / `api.fx.pageStyles` / `api.fx.motionStyles`:
 *
 *   SLIDE_STYLES  presentation looks (Deck starter, Pitch deck)
 *   PAGE_STYLES   comic and manga page layouts (Comic page)
 *   MOTION_STYLES entrance choreography (Slide motion)
 *
 * They are DATA, not code, for two reasons: a generator script is a string in
 * a sandbox (it cannot import), and a look people like has to be
 * reproducible — the same id must always draw the same slide. Adding a style
 * means adding a row here; the drawing routine in the script never changes.
 *
 * Each slide recipe is interpreted by the deck scripts:
 *   bg/ink/muted     the palette (accent comes from the user's colour param)
 *   pad              side margin, in 1920x1080 units
 *   align            'left' | 'center'
 *   kicker/title/body  { size, weight, family, track, caps, color, top, maxW }
 *   deco             ordered list of decoration primitives, drawn BEHIND the
 *                    text: rule · numeral · bar · blob · photo · grid ·
 *                    prompt · footer · card
 * `color` is a token: 'ink' | 'muted' | 'accent' | 'bg' | a literal hex.
 */

/** Presentation looks. Each is a recognisable school, not a colour swap. */
export const SLIDE_STYLES = [
  {
    // Swiss / International Typographic. The rule the old version broke: a
    // display face is set at 10x the body, not 3x, with leading under 1.0 and
    // NEGATIVE tracking. The numeral is type-as-image, cropped by the edge.
    id: 'editorial', name: 'Editorial', dark: false,
    bg: '#ffffff', ink: '#0c0d10', muted: '#7a7f8a', pad: 110, align: 'left',
    kicker: { size: 20, weight: 700, family: 'Inter', track: 0.24, caps: true, color: 'accent', top: 112 },
    title: { size: 250, weight: 600, family: 'Fraunces', lead: 0.88, track: -0.035, color: 'ink', top: 210, maxW: 1560 },
    body: { size: 24, weight: 400, family: 'Inter', track: 0.06, color: 'muted', top: 900, maxW: 720, lead: 1.5 },
    deco: [
      // x is bounded by 1920 - width: past that the units digit is cropped and
      // every slide shows the same leading zero (read as a bug, not a crop)
      { t: 'numeral', x: 900, y: -180, size: 900, color: 'accent', op: 0.1, family: 'Fraunces', weight: 600 },
      { t: 'rule', y: 176, x: 110, w: 1700, weight: 2, color: 'ink', op: 1 },
      { t: 'rule', y: 872, x: 110, w: 620, weight: 2, color: 'accent', op: 1 },
    ],
  },
  {
    // Keynote. One line, as large as the frame will take, and silence.
    id: 'keynote', name: 'Keynote', dark: true,
    bg: '#000000', ink: '#ffffff', muted: '#8a8f9c', pad: 120, align: 'center',
    kicker: { size: 22, weight: 600, family: 'Inter', track: 0.4, caps: true, color: 'accent', top: 250 },
    title: { size: 300, weight: 700, family: 'Albert Sans', lead: 0.86, track: -0.04, color: 'ink', top: 340, maxW: 1680 },
    body: { size: 28, weight: 400, family: 'Inter', track: 0.08, color: 'muted', top: 900, maxW: 1000, lead: 1.4 },
    deco: [{ t: 'panel', x: 0, y: 1050, w: 1920, h: 30, color: 'accent' }],
  },
  {
    // Hero: a full-bleed plate, a scrim, and the line sitting on the floor of
    // the frame. Type big enough to be read from the back of the room.
    id: 'hero', name: 'Hero image', dark: true,
    bg: '#0a0a0a', ink: '#ffffff', muted: '#cfcfcf', pad: 110, align: 'left',
    kicker: { size: 20, weight: 700, family: 'Inter', track: 0.3, caps: true, color: 'accent', top: 560 },
    title: { size: 240, weight: 800, family: 'Inter Tight', lead: 0.9, track: -0.04, color: 'ink', top: 620, maxW: 1700 },
    body: { size: 26, weight: 400, family: 'Inter', track: 0.06, color: 'muted', top: 960, maxW: 1000, lead: 1.4 },
    deco: [
      { t: 'photo', x: 0, y: 0, w: 1920, h: 1080, color: 'accent' },
      { t: 'bg2', x: 0, y: 380, w: 1920, h: 700, grad: 'linear', angle: 180, stops: [[0, '#00000000'], [1, '#000000']] },
    ],
  },
  {
    // Poster: type IS the image. One word, cropped by two edges, and a caption
    // small enough that the scale contrast does all the work. Armin Hofmann.
    id: 'poster', name: 'Poster', dark: true,
    bg: '#101010', ink: '#f5f2ea', muted: '#8d887c', pad: 96, align: 'left',
    kicker: { size: 19, weight: 700, family: 'Archivo', track: 0.34, caps: true, color: 'accent', top: 96 },
    title: { size: 400, weight: 900, family: 'Archivo', lead: 0.82, track: -0.05, color: 'ink', top: 200, maxW: 2100 },
    body: { size: 22, weight: 400, family: 'Archivo', track: 0.1, color: 'muted', top: 950, maxW: 620, lead: 1.5 },
    deco: [{ t: 'panel', x: 0, y: 0, w: 26, h: 1080, color: 'accent' }],
  },
  {
    // Duotone: two inks and nothing else. The plate is the composition; the
    // headline is knocked out of it.
    id: 'duotone', name: 'Duotone', dark: true,
    bg: '#12123a', ink: '#f6ff4d', muted: '#9fa4e8', pad: 110, align: 'left',
    kicker: { size: 20, weight: 700, family: 'Space Grotesk', track: 0.3, caps: true, color: 'ink', top: 120 },
    title: { size: 260, weight: 700, family: 'Space Grotesk', lead: 0.88, track: -0.045, color: 'ink', top: 250, maxW: 1600 },
    body: { size: 25, weight: 400, family: 'Space Grotesk', track: 0.06, color: 'muted', top: 900, maxW: 900, lead: 1.45 },
    deco: [
      { t: 'shape', shape: 'ellipse', x: 1120, y: -260, w: 1100, h: 1100, color: 'accent', op: 1 },
      { t: 'shape', shape: 'ellipse', x: 1240, y: 420, w: 760, h: 760, color: 'ink', op: 0.9 },
      { t: 'pattern', ref: 'gen/benday', x: 1120, y: -260, w: 1100, h: 1340, ink: 'bg', scale: 2.2, op: 0.5 },
    ],
  },
  {
    // The one deliberately quiet style: a working consulting deck where the
    // finding is the headline. Even here the accent owns a full-height rail.
    id: 'consulting', name: 'Consulting', dark: false,
    bg: '#ffffff', ink: '#0b1626', muted: '#5b6472', pad: 148, align: 'left',
    kicker: { size: 17, weight: 700, family: 'Inter', track: 0.2, caps: true, color: 'accent', top: 96 },
    title: { size: 118, weight: 700, family: 'Inter Tight', lead: 1.02, track: -0.03, color: 'ink', top: 150, maxW: 1520 },
    body: { size: 25, weight: 400, family: 'Inter', color: 'muted', top: 470, maxW: 900, lead: 1.55 },
    deco: [
      { t: 'panel', x: 0, y: 0, w: 56, h: 1080, color: 'accent' },
      { t: 'rule', y: 430, x: 148, w: 1620, weight: 3, color: 'ink', op: 0.16 },
      { t: 'rule', y: 966, x: 148, w: 1620, weight: 1, color: 'ink', op: 0.12 },
      { t: 'footer', y: 992, size: 17, color: 'muted' },
    ],
  },
  {
    // Dark product page: the bloom is a light source now, not a smudge, and
    // the headline is the size of the product name on a launch page.
    id: 'product', name: 'Product', dark: true,
    bg: '#07080d', ink: '#f4f6fb', muted: '#8e97ab', pad: 120, align: 'left',
    kicker: { size: 19, weight: 500, family: 'JetBrains Mono', track: 0.18, caps: true, color: 'accent', top: 130 },
    title: { size: 200, weight: 800, family: 'Plus Jakarta Sans', lead: 0.92, track: -0.04, color: 'ink', top: 210, maxW: 1500 },
    body: { size: 27, weight: 400, family: 'Inter', color: 'muted', top: 880, maxW: 900, lead: 1.5 },
    deco: [
      { t: 'blob', x: 1080, y: -340, w: 1300, h: 1300, color: 'accent', op: 0.4 },
      { t: 'numeral', x: 1440, y: 640, size: 420, color: 'ink', outline: 3, op: 0.35, family: 'Plus Jakarta Sans', weight: 800 },
      { t: 'panel', x: 120, y: 830, w: 160, h: 6, color: 'accent' },
    ],
  },
  {
    // Bento. The grid is the point, so the type lives INSIDE the cards — but
    // the metric is set at poster scale, which is what makes the grid sing.
    id: 'bento', name: 'Bento grid', dark: false,
    bg: '#0e0f13', ink: '#12141a', muted: '#6b7080', pad: 140, align: 'left',
    kicker: { size: 17, weight: 700, family: 'Inter', track: 0.2, caps: true, color: 'accent', top: 150 },
    title: { size: 118, weight: 700, family: 'Inter Tight', lead: 0.98, track: -0.035, color: 'ink', top: 210, maxW: 780 },
    body: { size: 23, weight: 400, family: 'Inter', color: 'muted', top: 742, maxW: 1560, lead: 1.5 },
    deco: [
      { t: 'card', x: 96, y: 96, w: 940, h: 520, r: 30, color: '#ffffff', op: 1 },
      { t: 'card', x: 1064, y: 96, w: 760, h: 260, r: 30, color: 'accent', op: 1 },
      { t: 'card', x: 1064, y: 380, w: 760, h: 236, r: 30, color: '#ffffff', op: 1 },
      { t: 'card', x: 96, y: 640, w: 1728, h: 344, r: 30, color: '#ffffff', op: 1 },
      { t: 'text', x: 1108, y: 130, size: 15, weight: 700, track: 0.2, caps: true, color: '#ffffff', s: 'Metric' },
      { t: 'text', x: 1100, y: 150, size: 190, weight: 800, family: 'Inter Tight', track: -0.04, color: '#ffffff', s: '78%' },
      { t: 'text', x: 1108, y: 420, size: 15, weight: 700, track: 0.2, caps: true, color: 'muted', s: 'Detail' },
      { t: 'text', x: 1108, y: 460, size: 21, weight: 500, color: 'muted', s: 'Add the supporting stat here.' },
      { t: 'text', x: 140, y: 692, size: 15, weight: 700, track: 0.2, caps: true, color: 'accent', s: 'Notes' },
    ],
  },
  {
    // Glass: a frosted sheet over a colour field that is doing real work.
    id: 'glass', name: 'Glass', dark: true,
    bg: '#0b0630', ink: '#ffffff', muted: '#cfd3f2', pad: 200, align: 'left',
    kicker: { size: 19, weight: 600, family: 'Inter', track: 0.3, caps: true, color: 'ink', top: 300 },
    title: { size: 190, weight: 700, family: 'Plus Jakarta Sans', lead: 0.92, track: -0.04, color: 'ink', top: 372, maxW: 1420 },
    body: { size: 24, weight: 400, family: 'Inter', color: 'muted', top: 730, maxW: 1000, lead: 1.5 },
    deco: [
      { t: 'bg', grad: 'linear', angle: 140, stops: [[0, '#3d0b8f'], [0.5, 'accent'], [1, '#04122e']] },
      { t: 'shape', shape: 'ellipse', x: 1150, y: 540, w: 780, h: 780, color: '#ffffff', op: 0.2 },
      { t: 'shape', shape: 'ellipse', x: -220, y: -280, w: 900, h: 900, color: '#ffffff', op: 0.1 },
      { t: 'card', x: 150, y: 250, w: 1620, h: 590, r: 40, color: '#ffffff', op: 0.13, glass: true },
    ],
  },
  {
    // Vivid gradient. The whole frame is the artwork; the words are cut out of
    // it at 320px and the leading is tighter than the cap height.
    id: 'gradient', name: 'Gradient', dark: true,
    bg: '#ff2d95', ink: '#ffffff', muted: '#ffe3ea', pad: 110, align: 'left',
    kicker: { size: 21, weight: 800, family: 'Archivo', track: 0.3, caps: true, color: 'ink', top: 120 },
    title: { size: 320, weight: 900, family: 'Archivo', lead: 0.84, track: -0.05, color: 'ink', top: 240, maxW: 1750 },
    body: { size: 27, weight: 600, family: 'Inter', color: 'muted', top: 930, maxW: 900, lead: 1.35 },
    deco: [{ t: 'bg', grad: 'linear', angle: 125, stops: [[0, 'accent'], [0.5, '#ff7a3d'], [1, '#ffd166']] }],
  },
  {
    // Neon: the grid is a floor, the rings are a light, and the type is the
    // thing on the stage.
    id: 'neon', name: 'Neon', dark: true,
    bg: '#01030a', ink: '#eaf6ff', muted: '#7f93ad', pad: 118, align: 'left',
    kicker: { size: 19, weight: 500, family: 'Space Grotesk', track: 0.36, caps: true, color: 'accent', top: 140 },
    title: { size: 220, weight: 700, family: 'Space Grotesk', lead: 0.9, track: -0.045, color: 'ink', top: 220, maxW: 1500 },
    body: { size: 24, weight: 400, family: 'Inter', color: 'muted', top: 900, maxW: 900, lead: 1.5 },
    deco: [
      { t: 'pattern', ref: 'gen/grid', x: 0, y: 640, w: 1920, h: 440, ink: 'accent', scale: 3.4, op: 0.3 },
      { t: 'shape', shape: 'ellipse', x: 1260, y: 130, w: 640, h: 640, color: 'accent', op: 0.9, ring: 4 },
      { t: 'shape', shape: 'ellipse', x: 1380, y: 250, w: 400, h: 400, color: 'accent', op: 0.5, ring: 2 },
      { t: 'blob', x: 1340, y: 210, w: 480, h: 480, color: 'accent', op: 0.45 },
    ],
  },
  {
    // Y2K.
    id: 'y2k', name: 'Y2K', dark: true,
    bg: '#07021a', ink: '#ffffff', muted: '#c4b6ff', pad: 110, align: 'center',
    kicker: { size: 21, weight: 700, family: 'Space Grotesk', track: 0.6, caps: true, color: 'accent', top: 200 },
    title: { size: 290, weight: 700, family: 'Space Grotesk', lead: 0.84, track: -0.045, color: 'ink', top: 280, maxW: 1720 },
    body: { size: 25, weight: 400, family: 'Space Grotesk', track: 0.1, color: 'muted', top: 880, maxW: 900, lead: 1.5 },
    deco: [
      { t: 'bg', grad: 'linear', angle: 180, stops: [[0, '#07021a'], [0.58, '#3a0b6b'], [1, 'accent']] },
      { t: 'pattern', ref: 'gen/grid', x: 0, y: 660, w: 1920, h: 420, ink: '#ff5fe0', scale: 2.6, op: 0.7 },
      { t: 'shape', shape: 'ellipse', x: 600, y: 480, w: 720, h: 720, color: 'accent', op: 0.4 },
    ],
  },
  {
    // Brutalist: the accent IS the page. Slab type at 300, a numeral that runs
    // off two edges, and a rule heavy enough to be a wall.
    id: 'brutal', name: 'Brutalist', dark: false,
    bg: '#f2f0e9', ink: '#0a0a0a', muted: '#2a2a26', pad: 96, align: 'left',
    kicker: { size: 21, weight: 400, family: 'Archivo Black', track: 0.26, caps: true, color: 'bg', top: 96, chip: true },
    title: { size: 300, weight: 400, family: 'Archivo Black', lead: 0.82, track: -0.045, color: 'ink', top: 210, maxW: 1780 },
    body: { size: 25, weight: 600, family: 'Inter', color: 'ink', top: 930, x: 740, maxW: 1080, lead: 1.4 },
    deco: [
      { t: 'panel', x: 0, y: 0, w: 1920, h: 1080, color: 'accent' },
      { t: 'panel', x: 0, y: 168, w: 1920, h: 720, color: 'bg' },
      { t: 'numeral', x: -110, y: 700, size: 620, color: 'ink', op: 1, family: 'Archivo Black', weight: 400 },
      { t: 'rule', y: 888, x: 0, w: 1920, weight: 14, color: 'ink', op: 1 },
    ],
  },
  {
    // Maximalist. Every shape got bigger and the type got louder, because a
    // polite maximalist slide is just a busy one.
    id: 'maximal', name: 'Maximalist', dark: false,
    bg: '#fff3d6', ink: '#111111', muted: '#4a4030', pad: 100, align: 'left',
    kicker: { size: 21, weight: 400, family: 'Archivo Black', track: 0.2, caps: true, color: 'bg', top: 96, chip: true, round: 999 },
    title: { size: 280, weight: 400, family: 'Anton', lead: 0.84, track: -0.03, color: 'ink', top: 190, maxW: 1740 },
    body: { size: 26, weight: 700, family: 'Inter', color: 'muted', top: 940, maxW: 820, lead: 1.35 },
    deco: [
      { t: 'shape', shape: 'ellipse', x: 1220, y: -120, w: 700, h: 700, color: 'accent', op: 1 },
      { t: 'shape', shape: 'polygon', x: 1080, y: 520, w: 460, h: 460, color: '#2ec4b6', op: 1 },
      { t: 'shape', shape: 'rect', x: 1500, y: 640, w: 400, h: 400, color: '#e71d36', op: 1 },
      { t: 'shape', shape: 'star', x: 820, y: 760, w: 300, h: 300, color: '#011627', op: 1 },
      { t: 'band', x: -100, y: 560, w: 2200, h: 56, color: '#011627', skew: -120, op: 1 },
    ],
  },
  {
    // Memphis.
    id: 'memphis', name: 'Memphis', dark: false,
    bg: '#fdf6ec', ink: '#141414', muted: '#4d4a45', pad: 104, align: 'left',
    kicker: { size: 20, weight: 700, family: 'Poppins', track: 0.18, caps: true, color: 'bg', top: 104, chip: true, round: 999 },
    title: { size: 250, weight: 800, family: 'Poppins', lead: 0.88, track: -0.04, color: 'ink', top: 200, maxW: 1560 },
    body: { size: 25, weight: 600, family: 'Poppins', color: 'muted', top: 930, maxW: 800, lead: 1.4 },
    deco: [
      { t: 'pattern', ref: 'gen/dots', x: 1080, y: 40, w: 840, h: 520, ink: '#2ec4b6', scale: 3.2, op: 1 },
      { t: 'wobble', x: 1080, y: 700, w: 780, amp: 44, weight: 20, color: '#ff477e' },
      { t: 'shape', shape: 'polygon', x: 1480, y: 800, w: 300, h: 300, color: '#ffd166', op: 1 },
      { t: 'shape', shape: 'ellipse', x: 1040, y: 860, w: 200, h: 200, color: '#3a86ff', op: 1 },
    ],
  },
  {
    // Bauhaus: the primaries are the composition, at the size the school drew
    // them — a circle that owns a third of the page.
    id: 'bauhaus', name: 'Bauhaus', dark: false,
    bg: '#f3efe6', ink: '#111111', muted: '#4c4a44', pad: 104, align: 'left',
    kicker: { size: 19, weight: 700, family: 'Archivo', track: 0.28, caps: true, color: 'ink', top: 112 },
    title: { size: 240, weight: 800, family: 'Archivo', lead: 0.86, track: -0.04, color: 'ink', top: 200, maxW: 1400 },
    body: { size: 25, weight: 400, family: 'Inter', color: 'muted', top: 930, maxW: 820, lead: 1.4 },
    deco: [
      { t: 'shape', shape: 'ellipse', x: 1210, y: 40, w: 660, h: 660, color: '#e63946', op: 1 },
      { t: 'shape', shape: 'rect', x: 1210, y: 700, w: 330, h: 330, color: '#f4a300', op: 1 },
      { t: 'shape', shape: 'polygon', x: 1540, y: 700, w: 330, h: 330, color: '#1d3aa8', op: 1 },
      { t: 'panel', x: 0, y: 176, w: 1150, h: 16, color: 'ink' },
    ],
  },
  {
    // Art deco. Restraint is the style, so the scale lives in the frame rules
    // and the letterspacing rather than in a 300px headline.
    id: 'deco', name: 'Art deco', dark: true,
    bg: '#0a0807', ink: '#f2e4c4', muted: '#a4906a', pad: 180, align: 'center',
    kicker: { size: 19, weight: 400, family: 'Cormorant', track: 0.6, caps: true, color: 'accent', top: 220 },
    title: { size: 150, weight: 600, family: 'Cormorant', lead: 1.0, track: -0.01, color: 'ink', top: 320, maxW: 1560 },
    body: { size: 24, weight: 400, family: 'Cormorant', track: 0.1, color: 'muted', top: 720, maxW: 1000, lead: 1.6 },
    deco: [
      { t: 'panel', x: 0, y: 0, w: 1920, h: 10, color: 'accent' },
      { t: 'panel', x: 0, y: 1070, w: 1920, h: 10, color: 'accent' },
      { t: 'rule', y: 172, x: 180, w: 1560, weight: 4, color: 'accent', op: 1 },
      { t: 'rule', y: 186, x: 180, w: 1560, weight: 1, color: 'accent', op: 0.7 },
      { t: 'rule', y: 858, x: 180, w: 1560, weight: 1, color: 'accent', op: 0.7 },
      { t: 'rule', y: 872, x: 180, w: 1560, weight: 4, color: 'accent', op: 1 },
      { t: 'shape', shape: 'polygon', x: 890, y: 900, w: 140, h: 84, color: 'accent', op: 1 },
    ],
  },
  {
    // Retro print: the halftone is a field, not a corner stamp.
    id: 'retro', name: 'Retro print', dark: false,
    bg: '#f4e9d8', ink: '#2b1a12', muted: '#6d5744', pad: 108, align: 'left',
    kicker: { size: 19, weight: 700, family: 'Inter', track: 0.3, caps: true, color: 'accent', top: 112 },
    title: { size: 230, weight: 400, family: 'Alfa Slab One', lead: 0.9, track: -0.03, color: 'ink', top: 200, maxW: 1560 },
    body: { size: 24, weight: 400, family: 'Bitter', color: 'muted', top: 920, maxW: 840, lead: 1.5 },
    deco: [
      { t: 'pattern', ref: 'gen/benday', x: 980, y: 0, w: 940, h: 1080, ink: 'accent', scale: 2.6, op: 0.85 },
      { t: 'rule', y: 176, x: 108, w: 1704, weight: 8, color: 'ink', op: 1 },
      { t: 'rule', y: 194, x: 108, w: 1704, weight: 3, color: 'ink', op: 1 },
      { t: 'rule', y: 880, x: 108, w: 700, weight: 8, color: 'accent', op: 1 },
    ],
  },
  {
    // Risograph: the two inks overlap in the middle of the frame, and the
    // misregistration is the whole charm.
    id: 'riso', name: 'Risograph', dark: false,
    bg: '#f5f1e6', ink: '#141414', muted: '#5a5648', pad: 108, align: 'left',
    kicker: { size: 19, weight: 700, family: 'Archivo', track: 0.24, caps: true, color: 'accent', top: 116 },
    title: { size: 230, weight: 800, family: 'Archivo', lead: 0.88, track: -0.04, color: 'ink', top: 200, maxW: 1520 },
    body: { size: 24, weight: 400, family: 'Inter', color: 'muted', top: 920, maxW: 840, lead: 1.5 },
    deco: [
      { t: 'shape', shape: 'ellipse', x: 1120, y: 90, w: 760, h: 760, color: 'accent', op: 0.9 },
      { t: 'shape', shape: 'ellipse', x: 1174, y: 140, w: 760, h: 760, color: '#0f6fd1', op: 0.6 },
      { t: 'pattern', ref: 'gen/speckle', x: 0, y: 0, w: 1920, h: 1080, ink: 'ink', scale: 1.4, op: 0.16 },
    ],
  },
  {
    // Soft: warm and rounded, but at scale — the blob is a sun, not a smudge.
    id: 'soft', name: 'Soft', dark: false,
    bg: '#f7f4ef', ink: '#1a1712', muted: '#6d675e', pad: 120, align: 'left',
    kicker: { size: 19, weight: 700, family: 'DM Sans', track: 0.2, caps: true, color: 'bg', top: 118, chip: true },
    title: { size: 210, weight: 700, family: 'DM Sans', lead: 0.92, track: -0.04, color: 'ink', top: 200, maxW: 1400 },
    body: { size: 26, weight: 400, family: 'DM Sans', color: 'muted', top: 800, maxW: 900, lead: 1.5 },
    deco: [
      { t: 'blob', x: 1140, y: 260, w: 940, h: 940, color: 'accent', op: 0.4 },
      { t: 'card', x: 104, y: 760, w: 1060, h: 210, r: 40, color: '#ffffff', op: 0.85 },
    ],
  },
  {
    // Magazine: the plate takes half the spread and the display serif runs
    // right up to it.
    id: 'magazine', name: 'Magazine', dark: false,
    bg: '#fbfaf8', ink: '#0f0f0f', muted: '#5e5a55', pad: 104, align: 'left', padR: 940,
    kicker: { size: 19, weight: 700, family: 'Inter', track: 0.3, caps: true, color: 'accent', top: 120 },
    title: { size: 190, weight: 600, family: 'Playfair Display', lead: 0.9, track: -0.035, color: 'ink', top: 200, maxW: 880 },
    body: { size: 23, weight: 400, family: 'Inter', color: 'muted', top: 860, maxW: 780, lead: 1.6 },
    deco: [
      { t: 'photo', x: 1000, y: 0, w: 920, h: 1080, color: 'accent' },
      { t: 'rule', y: 172, x: 104, w: 380, weight: 4, color: 'accent', op: 1 },
    ],
  },
  {
    // Hand drawn: the wobble and the arrow scale with the type, or the page
    // reads as a neat page with a doodle on it.
    id: 'sketch', name: 'Hand drawn', dark: false,
    bg: '#fffdf7', ink: '#17150f', muted: '#5f584c', pad: 118, align: 'left',
    kicker: { size: 38, weight: 700, family: 'Caveat', track: 0, caps: false, color: 'accent', top: 118 },
    title: { size: 210, weight: 600, family: 'Fraunces', lead: 0.9, track: -0.035, color: 'ink', top: 200, maxW: 1440 },
    body: { size: 25, weight: 400, family: 'Inter', color: 'muted', top: 920, maxW: 860, lead: 1.5 },
    deco: [
      { t: 'wobble', x: 118, y: 560, w: 900, amp: 14, weight: 12, color: 'accent' },
      { t: 'arrow', x: 1350, y: 300, w: 420, h: 380, weight: 8, color: 'ink' },
      { t: 'wobble', x: 118, y: 880, w: 420, amp: 7, weight: 5, color: 'ink' },
    ],
  },
  {
    // Split screen: the field takes nearly half the frame and carries a
    // numeral at 520.
    id: 'split', name: 'Split screen', dark: false,
    bg: '#ffffff', ink: '#0b0d12', muted: '#616a78', pad: 900, padR: 100, align: 'left',
    kicker: { size: 18, weight: 700, family: 'Inter', track: 0.22, caps: true, color: 'accent', top: 200 },
    title: { size: 150, weight: 700, family: 'Manrope', lead: 0.94, track: -0.04, color: 'ink', top: 260, maxW: 920 },
    body: { size: 24, weight: 400, family: 'Inter', color: 'muted', top: 800, maxW: 880, lead: 1.55 },
    deco: [
      { t: 'panel', x: 0, y: 0, w: 820, h: 1080, color: 'accent' },
      { t: 'numeral', x: 60, y: 460, size: 520, color: '#ffffff', op: 0.32, family: 'Manrope', weight: 800 },
      { t: 'text', x: 96, y: 180, size: 20, weight: 700, track: 0.3, caps: true, color: '#ffffff', s: 'Chapter' },
    ],
  },
  {
    // Mono: one hue for the whole frame, one ink, and a numeral at 780 that
    // runs off the right edge.
    id: 'mono', name: 'Monotone', dark: false,
    bg: '#dfe6ea', ink: '#0e1a22', muted: '#4e5f6b', pad: 110, align: 'left',
    kicker: { size: 19, weight: 700, family: 'Space Grotesk', track: 0.3, caps: true, color: 'ink', top: 120 },
    title: { size: 250, weight: 700, family: 'Space Grotesk', lead: 0.88, track: -0.045, color: 'ink', top: 210, maxW: 1500 },
    body: { size: 25, weight: 400, family: 'Inter', color: 'muted', top: 920, maxW: 860, lead: 1.5 },
    deco: [
      { t: 'numeral', x: 1080, y: 60, size: 780, color: 'ink', outline: 6, family: 'Space Grotesk', weight: 700 },
      { t: 'panel', x: 0, y: 178, w: 1920, h: 4, color: 'ink' },
    ],
  },
  {
    // Broken grid: the band cuts the frame and the headline sits across the
    // cut, which is the whole trick.
    id: 'broken', name: 'Broken grid', dark: false,
    bg: '#faf7f2', ink: '#131210', muted: '#5d574d', pad: 110, align: 'left',
    kicker: { size: 19, weight: 700, family: 'Inter', track: 0.24, caps: true, color: 'bg', top: 250, chip: true },
    title: { size: 260, weight: 600, family: 'Epilogue', lead: 0.88, track: -0.045, color: 'ink', top: 330, maxW: 1620 },
    body: { size: 24, weight: 400, family: 'Inter', color: 'muted', top: 920, maxW: 760, lead: 1.5 },
    deco: [
      { t: 'band', x: -120, y: 180, w: 2300, h: 460, color: 'accent', skew: -150, op: 0.9 },
      { t: 'band', x: -120, y: 760, w: 2300, h: 34, color: 'ink', skew: -150, op: 1 },
      { t: 'shape', shape: 'rect', x: 1420, y: 700, w: 500, h: 380, color: 'ink', op: 1 },
    ],
  },
  {
    // Terminal.
    id: 'terminal', name: 'Terminal', dark: true,
    bg: '#03040a', ink: '#d8f5e3', muted: '#5f7f70', pad: 110, align: 'left',
    kicker: { size: 20, weight: 500, family: 'JetBrains Mono', track: 0.1, caps: false, color: 'accent', top: 140, prefix: '$ ' },
    title: { size: 170, weight: 800, family: 'JetBrains Mono', lead: 0.98, track: -0.05, color: 'ink', top: 220, maxW: 1700 },
    body: { size: 23, weight: 400, family: 'JetBrains Mono', color: 'muted', top: 900, maxW: 1000, lead: 1.6 },
    deco: [
      { t: 'grid', step: 64, color: 'ink', op: 0.07 },
      { t: 'panel', x: 110, y: 960, w: 30, h: 52, color: 'accent' },
    ],
  },
];

/**
 * Comic and manga page layouts. `rows` is the column count PER ROW (that
 * irregularity is most of what separates a shonen page from a grid), and
 * `weights` are relative row heights. `insets` are fractional overlay panels
 * for splash pages. Sizes are in page units; the page frame carries them.
 */
export const PAGE_STYLES = [
  {
    // Shonen action: an establishing splash, then rows that break up, slanted
    // gutters throughout, heavy ink weight.
    id: 'shonen', name: 'Shonen action', page: [1240, 1754], paper: '#fbfaf6',
    margin: 34, gutter: 14, border: 5, slant: 20, jitter: 0.22,
    rows: [1, 2, 3, 2], weights: [1.5, 1, 0.9, 1.1],
  },
  {
    // Shojo: tall, airy, delicate keylines and wide white gutters; a small
    // inset floats over the last panel the way a reaction shot does.
    id: 'shojo', name: 'Shojo', page: [1240, 1754], paper: '#fffdfb',
    margin: 56, gutter: 34, border: 1.5, slant: 7, jitter: 0.3,
    rows: [2, 1, 2, 1], weights: [1.2, 0.85, 1, 1.05],
    insets: [{ x: 0.58, y: 0.7, w: 0.3, h: 0.18 }],
  },
  {
    // Seinen: dense, even, tight gutters and thick borders — the page reads
    // as a wall of story rather than a sequence of moments.
    id: 'seinen', name: 'Seinen', page: [1240, 1754], paper: '#f6f5f1',
    margin: 28, gutter: 10, border: 3.5, slant: 0, jitter: 0,
    rows: [3, 3, 2, 3], weights: [1, 1, 1.15, 1],
  },
  {
    // Yonkoma: the four-panel gag strip, one column, read top to bottom.
    id: 'yonkoma', name: '4-koma strip', page: [620, 1754], paper: '#ffffff',
    margin: 30, gutter: 20, border: 3, slant: 0, jitter: 0,
    rows: [1, 1, 1, 1], weights: [1, 1, 1, 1],
  },
  {
    // American comic book: the regular grid Kirby and everyone after him used
    // as the baseline to break.
    id: 'western', name: 'Western grid', page: [1275, 1950], paper: '#fffdf5',
    margin: 52, gutter: 20, border: 4, slant: 0, jitter: 0.08,
    rows: [3, 3, 2], weights: [1, 1, 1.25],
  },
  {
    // Newspaper daily: one wide row, four beats, small and horizontal.
    id: 'strip', name: 'Newspaper strip', page: [1800, 520], paper: '#fffef9',
    margin: 18, gutter: 12, border: 3, slant: 0, jitter: 0,
    rows: [4], weights: [1],
  },
  {
    // Splash: one full-bleed panel carrying the beat, with two small insets
    // dropped over it.
    id: 'splash', name: 'Splash page', page: [1240, 1754], paper: '#f9f8f4',
    margin: 24, gutter: 12, border: 5, slant: 0, jitter: 0,
    rows: [1], weights: [1],
    insets: [{ x: 0.05, y: 0.62, w: 0.3, h: 0.22 }, { x: 0.62, y: 0.72, w: 0.33, h: 0.22 }],
  },
  {
    // Webtoon: a vertical scroll, full width, no borders — the gutter is the
    // pacing device and the page is very tall.
    id: 'webtoon', name: 'Webtoon scroll', page: [900, 4200], paper: '#ffffff',
    margin: 0, gutter: 46, border: 0, slant: 0, jitter: 0,
    rows: [1, 1, 1, 1, 1, 1], weights: [1, 0.72, 1.25, 0.85, 1.1, 0.95],
  },
  {
    // Ligne claire: the Franco-Belgian album page. A uniform grid, even
    // hairline borders, generous white, nothing dramatic — the clarity IS the
    // style, and it is what Tintin and every album after it is set in.
    id: 'clearline', name: 'Ligne claire', page: [1240, 1754], paper: '#fffef9',
    margin: 60, gutter: 22, border: 2, slant: 0, jitter: 0,
    rows: [2, 2, 2, 2], weights: [1, 1, 1, 1],
  },
  {
    // Double-page spread: one wide canvas across the gutter, with a fold line
    // marked. The format big reveals are drawn for.
    id: 'spread', name: 'Double spread', page: [2480, 1754], paper: '#fbfaf6',
    margin: 30, gutter: 16, border: 4, slant: 0, jitter: 0.15,
    rows: [1, 3], weights: [2.1, 1], fold: true,
  },
  {
    // Gekiga: the dramatic, cinematic register — wide letterbox panels stacked
    // like film frames, tight gutters, heavy ink.
    id: 'gekiga', name: 'Gekiga cinematic', page: [1240, 1754], paper: '#f3f1ea',
    margin: 40, gutter: 12, border: 4, slant: 0, jitter: 0,
    rows: [1, 1, 2, 1, 1], weights: [1.35, 0.8, 1.1, 0.8, 1.35],
  },
  {
    // Sunday page: a banner title tier, then wide story tiers. The newspaper
    // format the whole medium grew up inside.
    id: 'sunday', name: 'Sunday page', page: [1400, 2000], paper: '#fffdf4',
    margin: 44, gutter: 16, border: 3, slant: 0, jitter: 0.12,
    rows: [1, 3, 2, 3], weights: [0.55, 1, 1.15, 1],
  },
  {
    // Noir: irregular tiers on a BLACK page, so the gutters read as ink. The
    // format crime comics and horror anthologies are set in.
    id: 'noir', name: 'Noir', page: [1240, 1754], paper: '#0c0c0e',
    margin: 26, gutter: 18, border: 0, slant: 6, jitter: 0.28,
    rows: [2, 1, 3, 2], weights: [1.2, 0.9, 1, 1.1],
  },
];

/**
 * Entrance choreography for a slide's contents. `roles` maps the classified
 * role (kicker / title / body / media / deco) to an enter preset; `step` is
 * the delay added per element in reading order.
 */
export const MOTION_STYLES = [
  {
    id: 'cascade', name: 'Cascade', dur: 520, step: 90, easing: 'easeOut', distance: 40,
    roles: { kicker: 'fade-up', title: 'fade-up', body: 'fade-up', media: 'scale-in', deco: 'fade' },
  },
  {
    id: 'subtle', name: 'Subtle', dur: 420, step: 60, easing: 'easeOut', distance: 18,
    roles: { kicker: 'fade', title: 'fade-up', body: 'fade', media: 'fade', deco: 'fade' },
  },
  {
    id: 'punch', name: 'Punch', dur: 380, step: 70, easing: 'pop', distance: 60,
    roles: { kicker: 'drop-in', title: 'pop', body: 'rise-in', media: 'zoom-in', deco: 'scale-in' },
  },
  {
    id: 'cinematic', name: 'Cinematic', dur: 900, step: 160, easing: 'easeOut', distance: 30,
    roles: { kicker: 'blur-in', title: 'blur-up', body: 'fade-up', media: 'zoom-blur', deco: 'fade' },
  },
  {
    id: 'reveal', name: 'Reveal', dur: 640, step: 110, easing: 'easeOut', distance: 24,
    roles: { kicker: 'wipe', title: 'wipe', body: 'reveal-center', media: 'iris', deco: 'fade' },
  },
  {
    id: 'kinetic', name: 'Kinetic', dur: 400, step: 60, easing: 'pop', distance: 90,
    // alternates left/right per element in reading order (the script flips it)
    roles: { kicker: 'slide-left', title: 'slide-right', body: 'slide-left', media: 'slide-right', deco: 'fade' },
    alternate: true,
  },
];

export const slideStyle = (id) => SLIDE_STYLES.find((s) => s.id === id) || SLIDE_STYLES[0];
export const pageStyle = (id) => PAGE_STYLES.find((s) => s.id === id) || PAGE_STYLES[0];
export const motionStyle = (id) => MOTION_STYLES.find((s) => s.id === id) || MOTION_STYLES[0];

/**
 * PALETTE + VOICE VARIANTS.
 *
 * A style is a layout school; it is not one colour scheme. Editorial on white
 * paper and editorial on midnight are the same typography doing very different
 * work, and shipping only the first is what makes a style library feel like
 * one template in twenty-six colours. A variant may repaint (bg / ink / muted
 * / accent) AND change the voice: display size, caps, tracking, and how much
 * decoration is drawn (`quiet` keeps only the first deco element, `loud`
 * keeps all of it and turns the headline up).
 *
 *   styleWith('editorial', 'midnight')  ->  a full style row, ready to draw
 */
export const STYLE_VARIANTS = {
  editorial: [
    { id: 'paper', name: 'Paper' },
    { id: 'midnight', name: 'Midnight', dark: true, bg: '#0b0d12', ink: '#f4f2ec', muted: '#8b90a0' },
    { id: 'sand', name: 'Sand', bg: '#efe7d8', ink: '#221d16', muted: '#7b6f5c' },
    { id: 'loud', name: 'Broadsheet', title: { size: 340, weight: 800, caps: true, track: -0.05 }, kicker: { size: 22 } },
  ],
  poster: [
    { id: 'noir', name: 'Noir' },
    { id: 'chalk', name: 'Chalk', dark: false, bg: '#f2f0e9', ink: '#111111', muted: '#6a675e' },
    { id: 'blood', name: 'Blood', bg: '#2a0a0a', ink: '#ffe9e0', muted: '#b08a80' },
    { id: 'quiet', name: 'Quiet', title: { size: 220, weight: 500, track: -0.02 }, kicker: { caps: false, track: 0.1 } },
  ],
  duotone: [
    { id: 'indigo', name: 'Indigo' },
    { id: 'forest', name: 'Forest', bg: '#08251c', ink: '#c9ff5e', muted: '#7fae94' },
    { id: 'ember', name: 'Ember', bg: '#22110b', ink: '#ffb03a', muted: '#c08a63' },
    { id: 'paperback', name: 'Paperback', dark: false, bg: '#f4efe4', ink: '#16161a', muted: '#6c6a63' },
  ],
  glass: [
    { id: 'violet', name: 'Violet' },
    { id: 'lagoon', name: 'Lagoon', bg: '#04222e', muted: '#a9d6e5' },
    { id: 'rose', name: 'Rose', bg: '#2a0c1e', muted: '#f0c8dc' },
    { id: 'frost', name: 'Frost', dark: false, bg: '#eef2fb', ink: '#0e1626', muted: '#5b6a7a' },
  ],
  gradient: [
    { id: 'sunset', name: 'Sunset' },
    { id: 'citrus', name: 'Citrus', bg: '#ff9f1c', muted: '#fff3d6' },
    { id: 'deepsea', name: 'Deep sea', bg: '#0b1d51', ink: '#eaf4ff', muted: '#9bb8de' },
    { id: 'loud', name: 'Shout', title: { size: 400, caps: true, weight: 900, track: -0.055 } },
  ],
  neon: [
    { id: 'cyan', name: 'Cyan' },
    { id: 'acid', name: 'Acid', ink: '#eaffd8', muted: '#93b07f' },
    { id: 'magenta', name: 'Magenta', ink: '#ffe6fb', muted: '#b083a8' },
    { id: 'daylight', name: 'Daylight', dark: false, bg: '#f2f5f8', ink: '#0a1016', muted: '#5a6b7a' },
  ],
  bauhaus: [
    { id: 'primary', name: 'Primary' },
    { id: 'ink', name: 'Ink', dark: true, bg: '#141414', ink: '#f3efe6', muted: '#9a968c' },
    { id: 'blueprint', name: 'Blueprint', bg: '#0d2b56', ink: '#eaf1ff', muted: '#93aed4', dark: true },
    { id: 'loud', name: 'Manifesto', title: { size: 320, caps: true, weight: 800 } },
  ],
  retro: [
    { id: 'newsprint', name: 'Newsprint' },
    { id: 'mint', name: 'Mint', bg: '#e6f2e8', ink: '#14261b', muted: '#5c7a66' },
    { id: 'midnight', name: 'Late edition', dark: true, bg: '#161213', ink: '#f4e9d8', muted: '#a08d78' },
    { id: 'quiet', name: 'Quiet', quiet: true, title: { size: 170 } },
  ],
  terminal: [
    { id: 'green', name: 'Green' },
    { id: 'amber', name: 'Amber', ink: '#ffd28a', muted: '#8a6f45' },
    { id: 'ice', name: 'Ice', ink: '#d7ecff', muted: '#5f7f9a' },
    { id: 'paperterm', name: 'Print out', dark: false, bg: '#f4f4ef', ink: '#12140f', muted: '#63685c' },
  ],
};

/** Merge a variant onto its style. Unknown ids return the base style. */
export function styleWith(styleId, variantId) {
  const base = slideStyle(styleId);
  const v = (STYLE_VARIANTS[base.id] || []).find((q) => q.id === variantId);
  if (!v || v.id === (STYLE_VARIANTS[base.id] || [])[0].id) return base;
  const out = { ...base };
  for (const k of ['bg', 'ink', 'muted', 'dark', 'pad', 'align']) if (v[k] !== undefined) out[k] = v[k];
  for (const k of ['kicker', 'title', 'body']) if (v[k]) out[k] = { ...base[k], ...v[k] };
  // level of DETAIL is part of the voice, not a colour: quiet keeps the first
  // decoration only, loud keeps everything
  if (v.quiet && Array.isArray(base.deco)) out.deco = base.deco.slice(0, 1);
  return out;
}

/** Variant ids a style offers, for a picker. Always at least ['default']. */
export const variantsOf = (styleId) => (STYLE_VARIANTS[slideStyle(styleId).id] || []).map((v) => v.id);

// ------------------------------------------------------- slide renderer ----
/**
 * THE ONE slide renderer, shared by every deck generator.
 *
 * It used to live twice, as string code pasted into 'Deck starter' and
 * 'Pitch deck (10 slides)' — and the pitch copy silently rotted: it never
 * learned bg gradients, patterns, shapes, bands, glass cards or the
 * shrink-to-fit headline ceiling, so eighteen of the twenty-six styles lost
 * their look the moment they were used through the pitch script, and a long
 * headline overflowed the frame. A generator script is a string in a sandbox
 * and cannot import — but it CAN call helpers, so the interpreter lives here
 * as real code and both scripts call `api.fx.drawDeckSlide(api.cmd, ...)`.
 * The `cmd` passed in is the SCRIPT'S OWN sandboxed command surface, so
 * trust, scope and budgets apply exactly as if the script drew every piece
 * itself.
 */
/** #rrggbb blend, so a card can tint itself against ANY style's background
 *  without spending a second command on an opacity pass. */
export function mixHex(a, b, t) {
  const p = (h) => { const v = String(h || '#000000').replace('#', ''); const q = v.length === 3 ? v.split('').map((c) => c + c).join('') : v; return [parseInt(q.slice(0, 2), 16) || 0, parseInt(q.slice(2, 4), 16) || 0, parseInt(q.slice(4, 6), 16) || 0]; };
  const [r1, g1, b1] = p(a), [r2, g2, b2] = p(b);
  const m = (u, v) => Math.round(u + (v - u) * Math.max(0, Math.min(1, t))).toString(16).padStart(2, '0');
  return '#' + m(r1, r2) + m(g1, g2) + m(b1, b2);
}

/**
 * The shared painter: every primitive both deck generators draw, bound to one
 * style + accent. Returned as plain functions so a generator can compose its
 * own layout instead of being limited to kicker/headline/body.
 */
export function deckPainter(cmd, ST, AC, i = 0, n = 1) {
  const W = 1920, H = 1080;
  const col = (t) => t === 'ink' ? ST.ink : t === 'muted' ? ST.muted : t === 'accent' ? AC : t === 'bg' ? ST.bg : (t || ST.ink);
  const mid = ST.align === 'center';
  const addT = async (fid, spec, text, fitH, nm) => {
    if (!spec || !text) return null;
    const padR = ST.padR == null ? ST.pad : ST.padR; // split styles indent one side only
    const w = mid ? (W - ST.pad - padR) : Math.min(spec.maxW || 1400, W - ST.pad - padR);
    // Display sizes are a CEILING, not a promise: a two-word headline gets
    // the full 300px, a real sentence steps down to fit the space it owns.
    const fit9 = fitH ? { h: fitH, fit: 'shrink', maxFontSize: spec.size, minFontSize: Math.max(20, Math.round(spec.size * 0.3)) } : {};
    const r = await cmd('addText', { parent: fid, x: spec.x != null ? spec.x : ST.pad, y: spec.top, w,
      text: (spec.prefix || '') + text, fontSize: spec.size, fontWeight: spec.weight || 400,
      fontFamily: spec.family || 'Inter', color: col(spec.color), align: mid ? 'center' : 'left',
      lineHeight: spec.lead || 1.35,
      letterSpacing: spec.track ? Math.round(spec.size * spec.track * 10) / 10 : 0,
      textCase: spec.caps ? 'uppercase' : 'none', name: nm || 'Text', ...fit9 });
    return r && r.id;
  };
  const addChip = async (fid, spec, text) => {
    if (!spec || !text) return null;
    // width from the string, the face AND the tracking: 'SECTION 1' in a
    // letterspaced Archivo Black is half again as wide as plain Inter, and
    // the old estimate wrapped the chip into two lines
    const perChar = spec.size * (0.72 + (spec.track || 0));
    const cw = Math.round(String(text).length * perChar + 40), ch = Math.round(spec.size * 2.1);
    const bg = await cmd('addShape', { shape: 'rect', parent: fid, x: ST.pad, y: spec.top, w: cw, h: ch, fill: AC, cornerRadius: spec.round == null ? 6 : spec.round, name: 'Eyebrow chip' });
    await cmd('addText', { parent: fid, x: ST.pad + 17, y: spec.top + Math.round(ch * 0.28), w: cw - 34,
      text, fontSize: spec.size, fontWeight: spec.weight || 600, fontFamily: spec.family || 'Inter',
      color: col(spec.color), letterSpacing: spec.track ? Math.round(spec.size * spec.track * 10) / 10 : 0,
      textCase: spec.caps ? 'uppercase' : 'none', name: 'Eyebrow' });
    return bg && bg.id;
  };
  // seeded, so the same slide always wobbles the same way
  const rng = (s) => () => { s |= 0; s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const drawDeco = async (fid) => {
    for (const dd of (ST.deco || [])) {
      if (dd.t === 'rule' || dd.t === 'bar' || dd.t === 'panel') {
        const r = await cmd('addShape', { shape: 'rect', parent: fid, x: dd.x == null ? 0 : dd.x, y: dd.y, w: dd.w, h: dd.h || dd.weight || 2, fill: col(dd.color), name: dd.t === 'rule' ? 'Rule' : dd.t === 'bar' ? 'Accent bar' : 'Panel' });
        if (dd.op != null && dd.op < 1) await cmd('setStyle', { id: r.id, opacity: dd.op });
      } else if (dd.t === 'card') {
        const r = await cmd('addShape', { shape: 'rect', parent: fid, x: dd.x, y: dd.y, w: dd.w, h: dd.h, fill: dd.color === 'accent' ? AC : dd.color, cornerRadius: dd.r || 20, name: 'Card' });
        if (dd.glass) await cmd('setStyle', { id: r.id, opacity: dd.op == null ? 1 : dd.op, backdropBlur: 26, strokes: [{ color: '#ffffff', weight: 1.5 }] });
        else if (dd.op != null) await cmd('setStyle', { id: r.id, opacity: dd.op });
      } else if (dd.t === 'blob') {
        const r = await cmd('addShape', { shape: 'ellipse', parent: fid, x: dd.x, y: dd.y, w: dd.w, h: dd.h, fill: col(dd.color), name: 'Glow' });
        await cmd('setStyle', { id: r.id, opacity: dd.op == null ? 0.2 : dd.op, blur: 140 });
      } else if (dd.t === 'photo') {
        const r = await cmd('addShape', { shape: 'rect', parent: fid, x: dd.x, y: dd.y, w: dd.w, h: dd.h, fill: col(dd.color), name: 'Image slot' });
        await cmd('setStyle', { id: r.id, opacity: 0.18 });
        // hint at the TOP of the plate: on a full-bleed hero the bottom-left
        // corner is where the headline and body live
        await cmd('addText', { parent: fid, x: dd.x + 44, y: dd.y + 40, w: dd.w - 88, text: 'Drop an image here', fontSize: 21, fontFamily: 'Inter', color: ST.muted, align: 'right', name: 'Image hint' });
      } else if (dd.t === 'grid') {
        const r = await cmd('addShape', { shape: 'rect', parent: fid, x: 0, y: 0, w: W, h: H, fill: '#000000', name: 'Grid' });
        await cmd('setStyle', { id: r.id, fills: [{ type: 'pattern', ref: 'gen/grid', ink: col(dd.color), scale: Math.round((dd.step || 64) / 24 * 100) / 100 }], opacity: dd.op == null ? 0.06 : dd.op });
      } else if (dd.t === 'bg' || dd.t === 'bg2') {
        const full = dd.t === 'bg';
        const stops = dd.stops.map((q) => ({ offset: q[0], color: q[1] === 'accent' ? AC : (/^#/.test(q[1]) ? q[1] : col(q[1])) }));
        const r = await cmd('addShape', { shape: 'rect', parent: fid, x: full ? 0 : dd.x, y: full ? 0 : dd.y, w: full ? W : dd.w, h: full ? H : dd.h, fill: '#000000', name: full ? 'Background' : 'Scrim' });
        await cmd('setStyle', { id: r.id, fills: [{ type: dd.grad || 'linear', angle: dd.angle == null ? (full ? 120 : 180) : dd.angle, stops }] });
      } else if (dd.t === 'pattern') {
        const r = await cmd('addShape', { shape: 'rect', parent: fid, x: dd.x || 0, y: dd.y || 0, w: dd.w || W, h: dd.h || H, fill: '#000000', name: 'Pattern' });
        await cmd('setStyle', { id: r.id, fills: [{ type: 'pattern', ref: dd.ref, ink: col(dd.ink), scale: dd.scale || 1 }], opacity: dd.op == null ? 0.1 : dd.op });
      } else if (dd.t === 'shape') {
        const r = await cmd('addShape', { shape: dd.shape || 'rect', parent: fid, x: dd.x, y: dd.y, w: dd.w, h: dd.h,
          fill: dd.ring ? 'none' : col(dd.color), stroke: dd.ring ? col(dd.color) : undefined, strokeWidth: dd.ring || undefined, name: 'Shape' });
        if (dd.op != null && dd.op < 1) await cmd('setStyle', { id: r.id, opacity: dd.op });
      } else if (dd.t === 'band') {
        const sk = dd.skew || 0;
        const an = [{ x: 0, y: 0 }, { x: dd.w, y: sk }, { x: dd.w, y: sk + dd.h }, { x: 0, y: dd.h }];
        const r = await cmd('addPath', { parent: fid, x: dd.x, y: dd.y, closed: true, anchors: an, fill: col(dd.color), stroke: 'none', name: 'Band' });
        if (dd.op != null && dd.op < 1) await cmd('setStyle', { id: r.id, opacity: dd.op });
      } else if (dd.t === 'wobble') {
        const rn = rng(7 + i * 13), n9 = 7, an = [];
        for (let k = 0; k <= n9; k++) an.push({ x: (dd.w * k) / n9, y: (rn() - 0.5) * 2 * (dd.amp || 5), type: 'smooth' });
        await cmd('addPath', { parent: fid, x: dd.x, y: dd.y, closed: false, anchors: an, fill: 'none', stroke: col(dd.color), strokeWidth: dd.weight || 4, name: 'Underline' });
      } else if (dd.t === 'arrow') {
        const an = [{ x: 0, y: 0, outX: dd.w * 0.4, outY: dd.h * 0.1 }, { x: dd.w * 0.62, y: dd.h * 0.52, inX: -dd.w * 0.2, inY: -dd.h * 0.28, outX: dd.w * 0.2, outY: dd.h * 0.28 }, { x: dd.w, y: dd.h }];
        const a1 = await cmd('addPath', { parent: fid, x: dd.x, y: dd.y, closed: false, anchors: an, fill: 'none', stroke: col(dd.color), strokeWidth: dd.weight || 4, name: 'Arrow' });
        await cmd('setStyle', { id: a1.id, strokes: [{ color: col(dd.color), weight: dd.weight || 4, arrowEnd: 'arrow', arrowSize: 1.4 }] });
      } else if (dd.t === 'text') {
        const r = await cmd('addText', { parent: fid, x: dd.x, y: dd.y, text: dd.s, name: 'Label', fontSize: dd.size,
          fontWeight: dd.weight || 400, fontFamily: dd.family || 'Inter', color: col(dd.color),
          letterSpacing: dd.track ? Math.round(dd.size * dd.track * 10) / 10 : 0, textCase: dd.caps ? 'uppercase' : 'none' });
        if (dd.op != null && dd.op < 1) await cmd('setStyle', { id: r.id, opacity: dd.op });
      } else if (dd.t === 'numeral') {
        const r = await cmd('addText', { parent: fid, x: dd.x, y: dd.y, text: (i + 1 < 10 ? '0' : '') + (i + 1), fontSize: dd.size, fontWeight: dd.weight || 500, fontFamily: dd.family || 'Inter', color: dd.outline ? 'none' : col(dd.color), name: 'Numeral' });
        if (dd.outline) await cmd('setStyle', { id: r.id, strokes: [{ color: col(dd.color), weight: dd.outline }] });
        if (dd.op != null && dd.op < 1) await cmd('setStyle', { id: r.id, opacity: dd.op });
      } else if (dd.t === 'dot') {
        await cmd('addShape', { shape: 'ellipse', parent: fid, x: dd.x - dd.r, y: dd.y - dd.r, w: dd.r * 2, h: dd.r * 2, fill: col(dd.color), name: 'Dot' });
      } else if (dd.t === 'footer') {
        await cmd('addText', { parent: fid, x: ST.pad, y: dd.y, w: 900, text: 'Source: add yours', fontSize: dd.size, fontFamily: 'Inter', color: col(dd.color), name: 'Source' });
        await cmd('addText', { parent: fid, x: W - ST.pad - 220, y: dd.y, w: 220, text: (i + 1) + ' / ' + n, fontSize: dd.size, fontFamily: 'Inter', color: col(dd.color), align: 'right', name: 'Page number' });
      } else if (dd.t === 'prompt') {
        await cmd('addText', { parent: fid, x: dd.x == null ? ST.pad : dd.x, y: dd.y, w: dd.w || 900, text: dd.s || 'Add your point here', fontSize: dd.size || 20, fontFamily: 'Inter', color: col(dd.color || 'muted'), name: 'Prompt' });
      }
    }
  };
  return { W, H, col, mid, addT, addChip, drawDeco, rng };
}

export async function drawDeckSlide(cmd, ST, AC, { i = 0, n = 1, x = 0, y = 0, kicker, title, body, name } = {}) {
  const P = deckPainter(cmd, ST, AC, i, n);
  const f = await cmd('addFrame', { x, y, w: P.W, h: P.H, fill: ST.bg, name: name || ('Slide ' + (i + 1)) });
  await P.drawDeco(f.id);
  if (ST.kicker && ST.kicker.chip) await P.addChip(f.id, ST.kicker, kicker); else await P.addT(f.id, ST.kicker, kicker, 0, 'Eyebrow');
  // the headline owns everything between itself and the body
  const room = Math.max(120, (ST.body && ST.body.top ? ST.body.top : P.H - 80) - ST.title.top - 30);
  await P.addT(f.id, ST.title, title, room, 'Headline');
  await P.addT(f.id, ST.body, body, 0, 'Body');
  return f.id;
}

// -------------------------------------------------------- pitch layouts ----
/**
 * A CONTENT slide is not a title slide.
 *
 * The deck styles are tuned for one line of display type in an empty frame:
 * a 300px headline, a numeral bleeding off two edges, bento cards owning the
 * right half. Put a competitor table under that and it is a collision, not a
 * design. So the pitch generator draws its own backdrop per style — the same
 * personality (Swiss rules, riso circles, a neon floor, a terminal grid),
 * moved to the EDGES so the middle of the frame is free for real content.
 * Anything not listed here falls back to a quiet edge treatment.
 */
export const PITCH_BACKDROP = {
  editorial: [
    // NB every rule here clears y=176, where the content headline starts
    { t: 'rule', y: 140, x: 110, w: 1700, weight: 2, color: 'ink', op: 1 },
    { t: 'numeral', x: 1390, y: -150, size: 460, color: 'accent', op: 0.1, family: 'Fraunces', weight: 600 },
    { t: 'rule', y: 1002, x: 110, w: 1700, weight: 1, color: 'ink', op: 0.18 },
  ],
  poster: [
    { t: 'panel', x: 0, y: 0, w: 26, h: 1080, color: 'accent' },
    { t: 'numeral', x: 1660, y: 862, size: 200, color: 'ink', op: 0.22, family: 'Archivo', weight: 900 },
  ],
  duotone: [
    { t: 'shape', shape: 'ellipse', x: 1520, y: -300, w: 860, h: 860, color: 'accent', op: 1 },
    { t: 'pattern', ref: 'gen/benday', x: 1520, y: -300, w: 860, h: 900, ink: 'bg', scale: 2.2, op: 0.45 },
    { t: 'panel', x: 0, y: 1064, w: 1920, h: 16, color: 'accent' },
  ],
  glass: [
    { t: 'bg', grad: 'linear', angle: 140, stops: [[0, '#3d0b8f'], [0.55, 'accent'], [1, '#04122e']] },
    { t: 'shape', shape: 'ellipse', x: 1420, y: 620, w: 720, h: 720, color: '#ffffff', op: 0.16 },
    { t: 'shape', shape: 'ellipse', x: -260, y: -300, w: 820, h: 820, color: '#ffffff', op: 0.09 },
  ],
  gradient: [
    { t: 'bg', grad: 'linear', angle: 125, stops: [[0, 'accent'], [0.55, '#ff7a3d'], [1, '#ffd166']] },
  ],
  neon: [
    { t: 'pattern', ref: 'gen/grid', x: 0, y: 880, w: 1920, h: 200, ink: 'accent', scale: 3.4, op: 0.32 },
    { t: 'shape', shape: 'ellipse', x: 1540, y: 90, w: 420, h: 420, color: 'accent', op: 0.85, ring: 3 },
    { t: 'blob', x: 1600, y: 150, w: 300, h: 300, color: 'accent', op: 0.4 },
  ],
  bauhaus: [
    { t: 'shape', shape: 'ellipse', x: 1610, y: 60, w: 250, h: 250, color: '#e63946', op: 1 },
    { t: 'shape', shape: 'polygon', x: 1610, y: 800, w: 250, h: 250, color: '#1d3aa8', op: 1 },
    { t: 'panel', x: 0, y: 132, w: 1150, h: 12, color: 'ink' },
  ],
  retro: [
    { t: 'pattern', ref: 'gen/benday', x: 1620, y: 0, w: 300, h: 1080, ink: 'accent', scale: 2.6, op: 0.8 },
    { t: 'rule', y: 128, x: 108, w: 1440, weight: 7, color: 'ink', op: 1 },
    { t: 'rule', y: 144, x: 108, w: 1440, weight: 3, color: 'ink', op: 1 },
  ],
  terminal: [
    { t: 'grid', step: 64, color: 'ink', op: 0.07 },
    { t: 'panel', x: 110, y: 1002, w: 26, h: 44, color: 'accent' },
  ],
};
const QUIET_BACKDROP = [{ t: 'panel', x: 0, y: 0, w: 14, h: 1080, color: 'accent' }];

/** The ten slides, as CONTENT rather than three strings. */
export const PITCH_SLIDES = (co) => [
  { k: co, h: 'One line on what ' + co + ' does.', kind: 'purpose',
    b: 'The sentence a stranger repeats correctly.' },
  { k: 'The problem', h: 'What is broken today.', kind: 'pains',
    b: 'Who hurts, how often, and what it costs them.',
    items: [['73%', 'of teams still do this by hand'], ['4.5 hrs', 'lost per person, every week'], ['$1.2M', 'a year for a 200-person company']] },
  { k: 'The solution', h: 'What you built.', kind: 'flow',
    b: 'The shortest honest description of the product.',
    items: [['Connect', 'One click, no migration'], ['Automate', 'The busywork runs itself'], ['Ship', 'Hours back, every week']] },
  { k: 'Why now', h: 'The window just opened.', kind: 'timeline',
    b: 'The shift that made this possible.',
    items: [['2019', 'Cost fell 10x'], ['2023', 'Behaviour shifted'], ['2026', 'Rules caught up']] },
  { k: 'Market', h: 'Who pays, and how many exist.', kind: 'market',
    b: 'Bottom-up: 210,000 teams x $1,480 a year.',
    items: [['TAM', '$42B', 'Everyone with the problem'], ['SAM', '$6.4B', 'Reachable with this product'], ['SOM', '$310M', 'Winnable in three years']] },
  { k: 'Product', h: 'Show it working.', kind: 'product',
    b: 'Screens or a demo path, not adjectives.',
    items: [['Connect your stack', 'Two minutes, no engineer'], ['Watch it run', 'Every rule, every night'], ['Prove the hours', 'The report leadership asks for']] },
  { k: 'Competition', h: 'Why they cannot follow.', kind: 'compete',
    b: 'Be generous about them and specific about you.',
    cols: ['Self-serve', 'Real-time', 'Open API', 'Priced per team'],
    rows: [[co, 1, 1, 1, 1], ['Incumbent A', 0, 0, 1, 0], ['Incumbent B', 1, 0, 0, 0], ['DIY / spreadsheets', 1, 0, 0, 1]] },
  { k: 'Traction', h: 'Proof people want it.', kind: 'traction',
    b: 'Lead with the strongest honest number.',
    bars: [12, 18, 24, 31, 44, 58, 79, 104],
    items: [['$104k', 'MRR, up 8.7x this year'], ['131%', 'net revenue retention'], ['5 mo', 'CAC payback']] },
  { k: 'Business model', h: 'How the money works.', kind: 'model',
    b: 'Price, margin, and the motion that repeats.',
    items: [['Price', '$1,480 per team, per year'], ['Gross margin', '82%'], ['CAC', '$3,100 blended'], ['LTV : CAC', '4.7 : 1']] },
  { k: 'The ask', h: 'What you are raising.', kind: 'ask',
    b: 'Amount, runway, and the milestones it reaches.',
    items: [['Engineering', 45], ['Go to market', 35], ['Operations', 20]],
    team: [['AL', 'Ada Lovelace', 'CEO · shipped this twice'], ['GH', 'Grace Hopper', 'CTO · built the first one'], ['KJ', 'Katherine J.', 'Design · ex-Figma']] },
];

/**
 * One pitch slide, composed. Each `kind` is its own layout — a market slide
 * is concentric rings, a competition slide is a real comparison table, an ask
 * is a use-of-funds bar over a team strip. They share the style's palette,
 * typefaces and backdrop, so nine styles give nine decks that are recognisably
 * different rather than nine colourways of the same page.
 */
export async function drawPitchSlide(cmd, ST, AC, { i = 0, n = 10, x = 0, y = 0, S, name } = {}) {
  const W = 1920, H = 1080;
  const P = deckPainter(cmd, ST, AC, i, n);
  const col = P.col;
  const pad = Math.max(96, Math.min(ST.pad || 110, 150));
  // QUEUE, then flush through `batch`: every step here is an independent
  // create, and batch coalesces a chunk into ONE Yjs transaction (one render
  // pass instead of ~80). Drawn one command at a time a composed slide took
  // seconds; batched it is one round trip per 60 shapes.
  const Q = [];
  const push = (name, args) => { Q.push({ name, args }); };
  const flush = async () => {
    while (Q.length) {
      const chunk = Q.splice(0, 60);
      const r = await cmd('batch', { steps: chunk });
      if (r && r.error) return r;
    }
    return null;
  };
  const dark = !!ST.dark;
  const panel = mixHex(ST.bg, ST.ink, dark ? 0.10 : 0.045);
  const linec = mixHex(ST.bg, ST.ink, dark ? 0.24 : 0.14);
  const disp = ST.title.family || 'Inter';
  const bodyFam = (ST.body && ST.body.family) || 'Inter';
  const f = await cmd('addFrame', { x, y, w: W, h: H, fill: ST.bg, name: name || ('pitch-' + (i + 1)) });
  const F = f.id;

  // ---- backdrop: the style's personality, kept to the edges. Drawn through
  // the ordinary deco interpreter (it needs setStyle passes for gradients and
  // patterns, which the queue does not model), then the composed content goes
  // through the batch queue below.
  const back = { ...ST, deco: (PITCH_BACKDROP[ST.id] || QUIET_BACKDROP) };
  await deckPainter(cmd, back, AC, i, n).drawDeco(F);

  // ---- shared helpers (pure layout, one command each)
  const T = (o) => push('addText', { parent: F, fontFamily: o.fam || bodyFam, fontWeight: o.w || 400,
    color: o.c || col('ink'), align: o.align || 'left', name: o.name || 'Text',
    letterSpacing: o.track ? Math.round(o.size * o.track * 10) / 10 : 0,
    textCase: o.caps ? 'uppercase' : 'none', lineHeight: o.lead || 1.35,
    x: o.x, y: o.y, w: o.w2, text: o.s, fontSize: o.size });
  const R = (o) => push('addShape', { shape: o.shape || 'rect', parent: F, x: o.x, y: o.y, w: o.w2, h: o.h,
    fill: o.fill == null ? 'none' : o.fill, stroke: o.stroke, strokeWidth: o.sw,
    cornerRadius: o.r == null ? 0 : o.r, name: o.name || 'Shape' });

  // ---- the running head: eyebrow + a headline sized for a slide with content
  const headTop = 176, contentTop = 400;
  if (S.kind !== 'purpose') {
    T({ x: pad, y: 92, w2: 900, s: S.k, size: 18, w: 700, track: 0.22, caps: true, c: col('accent'), fam: bodyFam, name: 'Eyebrow' });
    push('addText', { parent: F, x: pad, y: headTop, w: 1360, text: S.h, name: 'Headline',
      fontFamily: disp, fontWeight: ST.title.weight || 700, color: col('ink'), align: 'left',
      fontSize: Math.min(ST.title.size, 96), lineHeight: Math.max(0.94, ST.title.lead || 1),
      letterSpacing: Math.round(Math.min(ST.title.size, 96) * (ST.title.track || 0) * 10) / 10,
      h: 180, fit: 'shrink', maxFontSize: Math.min(ST.title.size, 96), minFontSize: 40 });
    T({ x: pad, y: 328, w2: 1100, s: S.b, size: 24, c: col('muted'), lead: 1.45, name: 'Body' });
  }

  // ---- per-kind composition
  if (S.kind === 'purpose') {
    T({ x: pad, y: 300, w2: 900, s: S.k, size: 22, w: 700, track: 0.3, caps: true, c: col('accent'), name: 'Company' });
    push('addText', { parent: F, x: pad, y: 372, w: 1500, text: S.h, name: 'Headline',
      fontFamily: disp, fontWeight: ST.title.weight || 700, color: col('ink'),
      fontSize: ST.title.size, lineHeight: ST.title.lead || 0.92,
      letterSpacing: Math.round(ST.title.size * (ST.title.track || 0) * 10) / 10,
      h: 420, fit: 'shrink', maxFontSize: ST.title.size, minFontSize: 60 });
    R({ x: pad, y: 852, w2: 120, h: 6, fill: col('accent'), name: 'Rule' });
    T({ x: pad, y: 892, w2: 1100, s: S.b, size: 26, c: col('muted'), lead: 1.45, name: 'Body' });
    T({ x: pad, y: 986, w2: 1400, s: 'Founder name  ·  you@company.com  ·  Seed round', size: 19, c: col('muted'), name: 'Contact' });
  } else if (S.kind === 'pains' || S.kind === 'flow' || S.kind === 'product') {
    // three columns; a flow gets connectors, pains get oversized figures
    const gap = 40, x0 = pad, cw = Math.floor((W - pad * 2 - gap * 2) / 3), cardH = 560;
    for (let k = 0; k < 3; k++) {
      const cx = x0 + k * (cw + gap);
      R({ x: cx, y: contentTop, w2: cw, h: cardH, fill: panel, r: 20, name: 'Card ' + (k + 1) });
      const [a, b] = S.items[k];
      if (S.kind === 'pains') {
        T({ x: cx + 44, y: contentTop + 76, w2: cw - 88, s: a, size: 116, w: 800, fam: disp, c: col('accent'), lead: 1, name: 'Figure ' + (k + 1) });
        T({ x: cx + 44, y: contentTop + 250, w2: cw - 88, s: b, size: 28, c: col('ink'), lead: 1.45, name: 'Label ' + (k + 1) });
      } else {
        R({ x: cx + 44, y: contentTop + 52, w2: 60, h: 60, fill: col('accent'), r: 30, name: 'Step dot ' + (k + 1) });
        T({ x: cx + 44, y: contentTop + 66, w2: 60, s: String(k + 1), size: 30, w: 800, c: ST.bg, align: 'center', fam: disp, name: 'Step no ' + (k + 1) });
        T({ x: cx + 44, y: contentTop + 156, w2: cw - 88, s: a, size: 44, w: 700, fam: disp, c: col('ink'), lead: 1.15, name: 'Step ' + (k + 1) });
        T({ x: cx + 44, y: contentTop + 232, w2: cw - 88, s: b, size: 24, c: col('muted'), lead: 1.45, name: 'Note ' + (k + 1) });
        if (S.kind === 'product') {
          R({ x: cx + 44, y: contentTop + 320, w2: cw - 88, h: 190, fill: mixHex(ST.bg, ST.ink, dark ? 0.16 : 0.07), r: 14, name: 'Screen slot ' + (k + 1) });
          T({ x: cx + 44, y: contentTop + 402, w2: cw - 88, s: 'Drop a screen here', size: 19, c: col('muted'), align: 'center', name: 'Slot hint ' + (k + 1) });
        }
      }
      if (S.kind === 'flow' && k < 2) T({ x: cx + cw + 2, y: contentTop + 250, w2: 36, s: '→', size: 38, c: col('accent'), align: 'center', name: 'Arrow' });
    }
  } else if (S.kind === 'timeline') {
    const y0 = contentTop + 210, span = W - pad * 2, stepx = Math.floor(span / 3);
    R({ x: pad, y: y0, w2: span, h: 4, fill: linec, name: 'Timeline' });
    for (let k = 0; k < 3; k++) {
      const cx = pad + k * stepx;
      R({ x: cx, y: y0 - 18, w2: 40, h: 40, fill: col('accent'), r: 20, name: 'Marker ' + (k + 1) });
      T({ x: cx, y: y0 - 168, w2: stepx - 60, s: S.items[k][0], size: 88, w: 800, fam: disp, c: col('ink'), lead: 1, name: 'Year ' + (k + 1) });
      T({ x: cx, y: y0 + 74, w2: stepx - 80, s: S.items[k][1], size: 30, c: col('muted'), lead: 1.4, name: 'Shift ' + (k + 1) });
    }
  } else if (S.kind === 'market') {
    // concentric rings: the only honest way to draw TAM / SAM / SOM
    const cx = 1350, cy = 700, sizes = [520, 350, 195];
    for (let k = 0; k < 3; k++) {
      const d = sizes[k];
      R({ shape: 'ellipse', x: cx - d / 2, y: cy - d / 2, w2: d, h: d, name: 'Ring ' + (k + 1),
        fill: k === 2 ? col('accent') : 'none', stroke: k === 2 ? undefined : col('accent'), sw: k === 2 ? undefined : 3 });
    }
    T({ x: cx - 90, y: cy - 26, w2: 180, s: 'SOM', size: 30, w: 800, fam: disp, c: ST.bg, align: 'center', name: 'SOM label' });
    for (let k = 0; k < 3; k++) {
      const [tag, val, note] = S.items[k];
      const ry = contentTop + 30 + k * 176;
      T({ x: pad, y: ry, w2: 130, s: tag, size: 22, w: 700, track: 0.16, caps: true, c: col('accent'), name: tag });
      T({ x: pad + 150, y: ry - 20, w2: 300, s: val, size: 76, w: 800, fam: disp, c: col('ink'), lead: 1, name: tag + ' value' });
      T({ x: pad, y: ry + 76, w2: 460, s: note, size: 24, c: col('muted'), lead: 1.4, name: tag + ' note' });
    }
  } else if (S.kind === 'compete') {
    const x0 = pad, tw = W - pad * 2, nameW = 520, cw = Math.floor((tw - nameW) / S.cols.length), rowH = 116;
    const y0 = contentTop + 60;
    for (let c = 0; c < S.cols.length; c++) {
      T({ x: x0 + nameW + c * cw, y: y0 - 50, w2: cw - 20, s: S.cols[c], size: 19, w: 700, track: 0.12, caps: true, c: col('muted'), align: 'center', name: 'Col ' + (c + 1) });
    }
    for (let r = 0; r < S.rows.length; r++) {
      const row = S.rows[r], ry = y0 + r * rowH, us = r === 0;
      R({ x: x0, y: ry, w2: tw, h: rowH - 12, fill: us ? col('accent') : panel, r: 14, name: 'Row ' + (r + 1) });
      T({ x: x0 + 34, y: ry + 32, w2: nameW - 50, s: row[0], size: 32, w: us ? 800 : 600, fam: us ? disp : bodyFam, c: us ? ST.bg : col('ink'), name: 'Name ' + (r + 1) });
      for (let c = 0; c < S.cols.length; c++) {
        T({ x: x0 + nameW + c * cw, y: ry + 28, w2: cw - 20, s: row[c + 1] ? '●' : '—', size: 34,
          c: us ? ST.bg : (row[c + 1] ? col('accent') : col('muted')), align: 'center', name: 'Cell ' + (r + 1) + '.' + (c + 1) });
      }
    }
  } else if (S.kind === 'traction') {
    const bx = pad, by = contentTop, bw = 1020, bh = 520;
    const max = Math.max(...S.bars), step = Math.floor(bw / S.bars.length);
    R({ x: bx, y: by + bh, w2: bw, h: 3, fill: linec, name: 'Axis' });
    for (let k = 0; k < S.bars.length; k++) {
      const hgt = Math.round((S.bars[k] / max) * bh);
      R({ x: bx + k * step, y: by + bh - hgt, w2: step - 16, h: hgt, r: 8, name: 'Bar ' + (k + 1),
        fill: k === S.bars.length - 1 ? col('accent') : mixHex(ST.bg, col('accent'), dark ? 0.34 : 0.28) });
    }
    T({ x: bx, y: by + bh + 26, w2: 500, s: 'Q1 last year  →  today', size: 21, c: col('muted'), name: 'Axis label' });
    for (let k = 0; k < 3; k++) {
      const ty = contentTop + 20 + k * 180;
      T({ x: 1290, y: ty, w2: 560, s: S.items[k][0], size: 84, w: 800, fam: disp, c: k === 0 ? col('accent') : col('ink'), lead: 1, name: 'KPI ' + (k + 1) });
      T({ x: 1290, y: ty + 104, w2: 560, s: S.items[k][1], size: 24, c: col('muted'), name: 'KPI note ' + (k + 1) });
    }
  } else if (S.kind === 'model') {
    for (let k = 0; k < S.items.length; k++) {
      const ry = contentTop + k * 148;
      R({ x: pad, y: ry + 116, w2: W - pad * 2, h: 1, fill: linec, name: 'Divider ' + (k + 1) });
      T({ x: pad, y: ry + 34, w2: 520, s: S.items[k][0], size: 28, w: 600, c: col('muted'), name: 'Metric ' + (k + 1) });
      T({ x: pad + 560, y: ry, w2: 1100, s: S.items[k][1], size: 68, w: 800, fam: disp, c: k === 3 ? col('accent') : col('ink'), lead: 1, name: 'Value ' + (k + 1) });
    }
  } else if (S.kind === 'ask') {
    T({ x: pad, y: contentTop - 10, w2: 1000, s: '$4.5M seed', size: 148, w: 800, fam: disp, c: col('accent'), lead: 1, name: 'Amount' });
    T({ x: pad, y: contentTop + 176, w2: 1000, s: '24 months of runway to $5M ARR', size: 30, c: col('muted'), name: 'Runway' });
    // use of funds: one stacked bar, labelled underneath
    const bx = pad, by = contentTop + 300, bw = 980;
    let off = 0;
    for (let k = 0; k < S.items.length; k++) {
      const seg = Math.round((S.items[k][1] / 100) * bw);
      R({ x: bx + off, y: by, w2: seg - 8, h: 46, r: 10, name: 'Fund ' + (k + 1),
        fill: k === 0 ? col('accent') : mixHex(ST.bg, col('accent'), dark ? 0.4 - k * 0.12 : 0.34 - k * 0.1) });
      T({ x: bx + off, y: by + 68, w2: 340, s: S.items[k][0] + '  ' + S.items[k][1] + '%', size: 22, c: col('muted'), name: 'Fund label ' + (k + 1) });
      off += seg;
    }
    for (let k = 0; k < S.team.length; k++) {
      const ty = contentTop + 20 + k * 168;
      R({ shape: 'ellipse', x: 1300, y: ty, w2: 92, h: 92, fill: mixHex(ST.bg, col('accent'), 0.3), name: 'Avatar ' + (k + 1) });
      T({ x: 1300, y: ty + 28, w2: 92, s: S.team[k][0], size: 30, w: 700, c: col('accent'), align: 'center', name: 'Initials ' + (k + 1) });
      T({ x: 1422, y: ty + 14, w2: 420, s: S.team[k][1], size: 32, w: 700, fam: disp, c: col('ink'), name: 'Member ' + (k + 1) });
      T({ x: 1422, y: ty + 60, w2: 420, s: S.team[k][2], size: 22, c: col('muted'), lead: 1.35, name: 'Role ' + (k + 1) });
    }
  }
  await flush();
  return F;
}
