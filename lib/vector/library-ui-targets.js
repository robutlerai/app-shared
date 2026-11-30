/**
 * library-ui-targets.js — DESIGN TARGETS: the frames a UI is drawn against.
 *
 * There are two halves to "give me an iPhone artboard", and they want
 * different answers:
 *
 *   the CANVAS   a correctly sized rectangle, one click, no library, no
 *                chrome in the way. That is `FRAME_PRESETS` in slides.js —
 *                `addFrame({ preset: 'iphone-16-pro' })`.
 *   the CHROME   the bezel, the dynamic island, the browser tab strip: what
 *                you wrap the design in to present it. That is this file.
 *
 * Every one of these is a SLOT component. You drop your screen design inside
 * an instance and the hardware wraps it, so the same artwork can be shown in a
 * phone, a tablet or a browser without being redrawn — and one `device` prop
 * moves it between an iPhone and a Galaxy.
 *
 * Sizes are LOGICAL points (CSS px at 1x), the units you lay out against.
 * Hardware colours are literal, not tokens: a phone is graphite whichever
 * theme your app is in. Browser chrome IS themed, because it stands in for a
 * real surface in the mock.
 */

import { R, T, frame, buildComponent } from './library-ui-build.js';

// hardware, not theme
const CASE = '#1c1c1e';
const CASE_EDGE = '#3a3a3e';
const GLASS = '#000000';

/**
 * NO CAPTION STRIP. A label parked under the device made the component box
 * taller than the hardware, so centring the box did not centre the phone, and
 * it repeated what the picker already says. The size a designer needs while
 * working is the SCREEN's, and that belongs on the screen: the placeholder
 * reads "402 x 874" and steps aside the moment the slot is filled.
 */

/**
 * REAL DEVICE GEOMETRY, in logical points.
 *
 * A uniform bezel and one shared corner radius is what a mockup looks like
 * when nobody checked: a modern iPhone has a ~10pt uniform bezel and a 55pt
 * display radius, a Galaxy is tighter and less round, and an SE is a flat
 * rectangle with a forehead and a chin. `safe` is the safe-area inset, which
 * is the number that actually stops a design putting a button under the home
 * indicator.
 *
 *   size     logical points (CSS px at 1x)
 *   r        DISPLAY corner radius; the body radius is r + the side bezel
 *   bezel    [top, side, bottom]
 *   safe     [top, bottom] inset
 *   cut      island | punch | none  (the SE has a home button instead)
 *
 * Sources: Apple's published safe areas per model; Android's own figures
 * for the other two (48dp status bar in portrait, 24dp gesture navigation
 * bar, which is what `safe` carries for the Pixel and the Galaxy). The Dynamic Island's compact size is not published as a
 * point value; 125 x 37 at 11pt from the top is the figure design kits agree
 * on and is what is used here.
 */
export const DEVICES = {
  'iphone-16-pro': { name: 'iPhone 16 Pro', w: 402, h: 874, r: 55, bezel: [10, 10, 10], safe: [62, 34], cut: 'island' },
  'iphone-16-pro-max': { name: 'iPhone 16 Pro Max', w: 440, h: 956, r: 55, bezel: [10, 10, 10], safe: [62, 34], cut: 'island' },
  'iphone-16': { name: 'iPhone 16', w: 393, h: 852, r: 55, bezel: [10, 10, 10], safe: [59, 34], cut: 'island' },
  'iphone-16-plus': { name: 'iPhone 16 Plus', w: 430, h: 932, r: 55, bezel: [10, 10, 10], safe: [59, 34], cut: 'island' },
  // the SE is a different machine: flat display, a forehead and a chin
  'iphone-se': { name: 'iPhone SE', w: 375, h: 667, r: 0, bezel: [62, 14, 68], safe: [20, 0], cut: 'none' },
  'pixel-9': { name: 'Pixel 9', w: 412, h: 923, r: 42, bezel: [10, 10, 10], safe: [48, 24], cut: 'punch' },
  'galaxy-s24': { name: 'Galaxy S24', w: 360, h: 780, r: 38, bezel: [8, 8, 8], safe: [48, 24], cut: 'punch' },
};

export const TABLETS = {
  'ipad-pro-11': { name: 'iPad Pro 11', w: 834, h: 1210, r: 18, bezel: 22, safe: [24, 20] },
  'ipad-pro-13': { name: 'iPad Pro 13', w: 1024, h: 1366, r: 18, bezel: 24, safe: [24, 20] },
  'ipad': { name: 'iPad', w: 820, h: 1180, r: 18, bezel: 26, safe: [24, 20] },
  'ipad-mini': { name: 'iPad mini', w: 744, h: 1133, r: 18, bezel: 20, safe: [24, 20] },
};

const ISLAND_W = 125, ISLAND_H = 37, ISLAND_TOP = 11;
const INDICATOR_W = 134, INDICATOR_H = 5;
/** safe-area guides sit in from the edge so they clear the display corner */
const GUIDE_INSET = 12;

export const TARGET_SPECS = [
  {
    name: 'Phone', desc: 'A phone to present a screen in, with the real bezel, corner radius and safe area of each model. One prop moves it between iPhone, Pixel and Galaxy.',
    slot: 'Screen',
    props: [
      { name: 'device', type: 'text', default: 'iphone-16-pro' },
      { name: 'bezel', type: 'boolean', default: true },
      { name: 'safeArea', type: 'boolean', default: false },
    ],
    // every device brings its OWN bezel, radius, cutout and safe area
    rules: (() => {
      const out = [];
      for (const [k, d] of Object.entries(DEVICES)) {
        const [bt, bs, bb] = d.bezel;
        const bw = d.w + bs * 2, bh = d.h + bt + bb;
        out.push({ when: '$device == "' + k + '"', set: {
          'Phone.w': bw, 'Phone.h': bh,
          'Body.w': bw, 'Body.h': bh, 'Body.cornerRadius': d.r + bs,
          'Screen.x': bs, 'Screen.y': bt, 'Screen.w': d.w, 'Screen.h': d.h, 'Screen.cornerRadius': d.r,
          // the cutout: an island, a punch-hole, or a home button and earpiece
          'Island.visible': d.cut === 'island',
          'Island.x': Math.round(bs + (d.w - ISLAND_W) / 2), 'Island.y': bt + ISLAND_TOP,
          'Punch.visible': d.cut === 'punch',
          'Punch.x': Math.round(bs + d.w / 2 - 6), 'Punch.y': bt + 12,
          'Home.visible': d.cut === 'none',
          'Home.x': Math.round(bw / 2 - 22), 'Home.y': bh - bb + 12,
          'Earpiece.visible': d.cut === 'none',
          'Earpiece.x': Math.round(bw / 2 - 30), 'Earpiece.y': Math.round(bt / 2) - 3,
          'Indicator.visible': d.safe[1] >= 24,
          'Indicator.x': Math.round(bs + (d.w - INDICATOR_W) / 2),
          'Indicator.y': bh - bb - Math.round(d.safe[1] / 2) - 2,
          // the safe area, which is the number that stops a button landing
          // under the home indicator
          // the guides are BOUNDARY RULES, not boxes: a safe-area box is
          // rectangular and would spill out of a 55pt display corner
          'Safe top.y': d.safe[0], 'Safe top.w': d.w - GUIDE_INSET * 2,
          'Safe bottom.y': d.h - d.safe[1], 'Safe bottom.w': d.w - GUIDE_INSET * 2,
          'Hint.w': d.w, 'Hint.y': Math.round(d.h / 2) - 12,
          'Hint.text': d.w + ' \u00d7 ' + d.h,
        } });
      }
      out.push({ when: '!$safeArea', set: { 'Safe top.visible': false, 'Safe bottom.visible': false } });
      out.push({ when: '$safeArea', set: { 'Safe top.visible': true, 'Safe bottom.visible': true } });
      // no bezel: the shell disappears and you are left with a clean artboard
      out.push({ when: '!$bezel', set: { 'Body.fill': 'none', 'Island.visible': false, 'Punch.visible': false,
        'Indicator.visible': false, 'Home.visible': false, 'Earpiece.visible': false } });
      return out;
    })(),
    controls: [
      { prop: 'device', type: 'select', at: 'top', options: Object.keys(DEVICES) },
      { prop: 'bezel', type: 'toggle', at: 'top-right' },
      { prop: 'safeArea', type: 'toggle', at: 'bottom-right' },
    ],
    build: async (api, at) => {
      const d = DEVICES['iphone-16-pro'];
      const [bt, bs, bb] = d.bezel;
      const bw = d.w + bs * 2, bh = d.h + bt + bb;
      // the ROOT is a transparent wrapper: the caption has to live INSIDE the
      // component box, or it hangs outside the selection and outside the
      // rounded shell
      const f = await frame(api, { x: at.x, y: at.y }, bw, bh, 'Phone', 'none');
      // the body radius is the DISPLAY radius plus the bezel, so the two nest
      const b = await R(api, { parent: f.id, x: 0, y: 0, w: bw, h: bh, fill: CASE, r: d.r + bs, stroke: CASE_EDGE, sw: 1, fixedStroke: true, lift: true, name: 'Body' });
      const sc = await R(api, { parent: b.id, x: bs, y: bt, w: d.w, h: d.h, fill: '$ui-bg', r: d.r, name: 'Screen' });
      // placeholder content: it steps aside the moment the instance is filled
      await T(api, { parent: sc.id, x: 0, y: Math.round(d.h / 2) - 12, w: d.w, text: d.w + ' \u00d7 ' + d.h, size: 15, weight: 600, color: '$ui-text-low', align: 'center', name: 'Hint' });
      await R(api, { parent: sc.id, x: GUIDE_INSET, y: d.safe[0], w: d.w - GUIDE_INSET * 2, h: 1, fill: '$ui-accent', hidden: true, name: 'Safe top' });
      await R(api, { parent: sc.id, x: GUIDE_INSET, y: d.h - d.safe[1], w: d.w - GUIDE_INSET * 2, h: 1, fill: '$ui-accent', hidden: true, name: 'Safe bottom' });
      await R(api, { parent: b.id, x: Math.round(bs + (d.w - ISLAND_W) / 2), y: bt + ISLAND_TOP, w: ISLAND_W, h: ISLAND_H, fill: GLASS, r: 999, name: 'Island' });
      await R(api, { parent: b.id, shape: 'ellipse', x: Math.round(bs + d.w / 2 - 6), y: bt + 12, w: 12, h: 12, fill: GLASS, hidden: true, name: 'Punch' });
      await R(api, { parent: b.id, shape: 'ellipse', x: Math.round(bw / 2 - 22), y: bh - bb + 12, w: 44, h: 44, fill: 'none', stroke: '#54545a', sw: 2, fixedStroke: true, hidden: true, name: 'Home' });
      await R(api, { parent: b.id, x: Math.round(bw / 2 - 30), y: Math.round(bt / 2) - 3, w: 60, h: 6, fill: '#3a3a3e', r: 999, hidden: true, name: 'Earpiece' });
      await R(api, { parent: b.id, x: Math.round(bs + (d.w - INDICATOR_W) / 2), y: bh - bb - Math.round(d.safe[1] / 2) - 2, w: INDICATOR_W, h: INDICATOR_H, fill: '#8e8e93', r: 999, name: 'Indicator' });
      return f.id;
    },
  },
  {
    name: 'Tablet', desc: 'An iPad body with the real bezel and 18pt display radius. Portrait or landscape from one prop.',
    slot: 'Screen',
    props: [
      { name: 'device', type: 'text', default: 'ipad-pro-11' },
      { name: 'landscape', type: 'boolean', default: false },
    ],
    rules: (() => {
      const out = [];
      for (const [k, d] of Object.entries(TABLETS)) {
        const bz = d.bezel, bw = d.w + bz * 2, bh = d.h + bz * 2;
        const common = { 'Body.cornerRadius': d.r + bz, 'Screen.cornerRadius': d.r, 'Screen.x': bz, 'Screen.y': bz };
        out.push({ when: '$device == "' + k + '" && !$landscape', set: { ...common,
          'Tablet.w': bw, 'Tablet.h': bh, 'Body.w': bw, 'Body.h': bh, 'Screen.w': d.w, 'Screen.h': d.h,
          'Camera.x': Math.round(bw / 2 - 4), 'Camera.y': Math.round(bz / 2) - 4,
          'Hint.w': d.w, 'Hint.y': Math.round(d.h / 2) - 12, 'Hint.text': d.w + ' \u00d7 ' + d.h } });
        out.push({ when: '$device == "' + k + '" && $landscape', set: { ...common,
          'Tablet.w': bh, 'Tablet.h': bw, 'Body.w': bh, 'Body.h': bw, 'Screen.w': d.h, 'Screen.h': d.w,
          // the camera lives on the LONG edge in landscape, which is the whole
          // point of where Apple moved it
          'Camera.x': Math.round(bz / 2) - 4, 'Camera.y': Math.round(bw / 2 - 4),
          'Hint.w': d.h, 'Hint.y': Math.round(d.w / 2) - 12, 'Hint.text': d.h + ' \u00d7 ' + d.w } });
      }
      return out;
    })(),
    controls: [
      { prop: 'device', type: 'select', at: 'top', options: Object.keys(TABLETS) },
      { prop: 'landscape', type: 'toggle', at: 'top-right' },
    ],
    build: async (api, at) => {
      const d = TABLETS['ipad-pro-11'];
      const bz = d.bezel, bw = d.w + bz * 2, bh = d.h + bz * 2;
      const f = await frame(api, { x: at.x, y: at.y }, bw, bh, 'Tablet', 'none');
      const b = await R(api, { parent: f.id, x: 0, y: 0, w: bw, h: bh, fill: CASE, r: d.r + bz, stroke: CASE_EDGE, sw: 1, fixedStroke: true, lift: true, name: 'Body' });
      const sc = await R(api, { parent: b.id, x: bz, y: bz, w: d.w, h: d.h, fill: '$ui-bg', r: d.r, name: 'Screen' });
      await T(api, { parent: sc.id, x: 0, y: Math.round(d.h / 2) - 12, w: d.w, text: d.w + ' \u00d7 ' + d.h, size: 17, weight: 600, color: '$ui-text-low', align: 'center', name: 'Hint' });
      await R(api, { parent: b.id, shape: 'ellipse', x: Math.round(bw / 2 - 4), y: Math.round(bz / 2) - 4, w: 8, h: 8, fill: GLASS, name: 'Camera' });
      return f.id;
    },
  },
  {
    name: 'Browser', desc: 'A browser window with a tab, an address bar and a slot for the page. Mac or Windows controls, any viewport width.',
    slot: 'Page',
    props: [
      { name: 'url', type: 'text', default: 'robutler.ai/design', target: 'Url' },
      { name: 'title', type: 'text', default: 'Design', target: 'Tab label' },
      { name: 'size', type: 'text', default: 'desktop' },
      { name: 'platform', type: 'text', default: 'mac' },
    ],
    rules: (() => {
      const S = { 'desktop': [1440, 900], 'laptop': [1280, 800], 'bp-lg': [1024, 900], 'bp-md': [768, 1000] };
      const CH = 76;                                  // the chrome strip height
      const out = [];
      for (const [k, [w, h]] of Object.entries(S)) {
        out.push({ when: '$size == "' + k + '"', set: {
          'Browser.w': w, 'Browser.h': h + CH,
          'Window.w': w, 'Window.h': h + CH,
          'Page.w': w, 'Page.h': h,
          'Address.w': w - 220, 'Url.w': w - 244,
          'Hint.w': w, 'Hint.y': Math.round(h / 2) - 12, 'Hint.text': w + ' \u00d7 ' + h,
          'Win controls.x': w - 96,
        } });
      }
      out.push({ when: '$platform == "mac"', set: { 'Dot 1.visible': true, 'Dot 2.visible': true, 'Dot 3.visible': true, 'Win controls.opacity': 0 } });
      out.push({ when: '$platform == "windows"', set: { 'Dot 1.visible': false, 'Dot 2.visible': false, 'Dot 3.visible': false, 'Win controls.opacity': 1 } });
      out.push({ when: '$platform == "none"', set: { 'Dot 1.visible': false, 'Dot 2.visible': false, 'Dot 3.visible': false, 'Win controls.opacity': 0,
        'Tab.visible': false, 'Tab label.visible': false } });
      return out;
    })(),
    controls: [
      { prop: 'size', type: 'segment', at: 'top', options: ['desktop', 'laptop', 'bp-lg', 'bp-md'] },
      { prop: 'platform', type: 'segment', at: 'bottom', options: ['mac', 'windows', 'none'] },
      { prop: 'url', type: 'text', at: 'bottom-right' },
    ],
    build: async (api, at) => {
      const w = 1440, h = 900, CH = 76;
      // the ROOT is the chrome: a separate bar child would square off the
      // window's rounded top corners the moment a theme rounds them hard
      const f = await frame(api, { x: at.x, y: at.y }, w, CH + h, 'Browser', 'none');
      const win = await R(api, { parent: f.id, x: 0, y: 0, w, h: CH + h, fill: '$ui-fill', r: '$ui-radius-lg', stroke: '$ui-line', sw: 1, lift: true, name: 'Window' });
      const dots = ['#ff5f57', '#febc2e', '#28c840'];
      for (let i = 0; i < 3; i++) {
        await R(api, { parent: win.id, shape: 'ellipse', x: 18 + i * 20, y: 15, w: 12, h: 12, fill: dots[i], name: 'Dot ' + (i + 1) });
      }
      const wc = await T(api, { parent: win.id, x: w - 96, y: 12, w: 72, text: '—  ▢  ✕', size: 13, weight: 500, color: '$ui-text-low', align: 'right', name: 'Win controls' });
      await api('setStyle', { id: wc.id, opacity: 0 });
      await R(api, { parent: win.id, x: 96, y: 8, w: 216, h: 34, fill: '$ui-bg', r: 8, name: 'Tab' });
      await T(api, { parent: win.id, x: 112, y: 17, w: 184, text: 'Design', size: 12, weight: 600, color: '$ui-text', name: 'Tab label' });
      await R(api, { parent: win.id, x: 110, y: 50, w: w - 220, h: 20, fill: '$ui-bg', r: 999, name: 'Address' });
      await T(api, { parent: win.id, x: 122, y: 52, w: w - 244, text: 'robutler.ai/design', size: 11, weight: 500, color: '$ui-text-low', name: 'Url' });
      // the page nests exactly: same radius as the window, inset 0
      const p = await R(api, { parent: win.id, x: 0, y: CH, w, h, fill: '$ui-bg', r: '$ui-radius-lg', name: 'Page' });
      await T(api, { parent: p.id, x: 0, y: Math.round(h / 2) - 12, w, text: w + ' \u00d7 ' + h, size: 17, weight: 600, color: '$ui-text-low', align: 'center', name: 'Hint' });
      return f.id;
    },
  },
  {
    name: 'Breakpoints', desc: 'A labelled scale to park above a responsive set. The marker shows which width you are designing at.',
    props: [{ name: 'active', type: 'number', default: 3 }],
    rules: (() => {
      const XS = [0, 640, 768, 1024, 1280, 1536];
      const out = [{ set: Object.fromEntries([1, 2, 3, 4, 5].flatMap((i) => [
        ['Tick ' + i + '.fill', '$ui-line-strong'], ['Label ' + i + '.fill', '$ui-text-low'],
      ])) }];
      for (let i = 1; i <= 5; i++) {
        out.push({ when: '$active == ' + i, set: {
          ['Tick ' + i + '.fill']: '$ui-accent', ['Label ' + i + '.fill']: '$ui-accent-text',
          'Marker.w': XS[i], 'Marker.visible': true,
        } });
      }
      return out;
    })(),
    controls: [{ prop: 'active', type: 'segment', at: 'top', options: ['1', '2', '3', '4', '5'] }],
    build: async (api, at) => {
      const W = 1536;
      const f = await frame(api, at, W, 46, 'Breakpoints');
      await R(api, { parent: f.id, x: 0, y: 30, w: W, h: 2, fill: '$ui-fill-active', name: 'Rule' });
      await R(api, { parent: f.id, x: 0, y: 30, w: 1024, h: 2, fill: '$ui-accent', name: 'Marker' });
      const bp = [['sm', 640], ['md', 768], ['lg', 1024], ['xl', 1280], ['2xl', 1536]];
      for (let i = 0; i < bp.length; i++) {
        const [name, x] = bp[i];
        await R(api, { parent: f.id, x: Math.min(x, W - 2), y: 24, w: 2, h: 14, fill: '$ui-line-strong', name: 'Tick ' + (i + 1) });
        await T(api, { parent: f.id, x: Math.max(0, Math.min(x - 44, W - 88)), y: 4, w: 88, text: name + ' ' + x, size: 11, weight: 700, color: '$ui-text-low', align: 'center', track: 0.3, name: 'Label ' + (i + 1) });
      }
      return f.id;
    },
  },
];

export const buildTargetComponent = buildComponent;
