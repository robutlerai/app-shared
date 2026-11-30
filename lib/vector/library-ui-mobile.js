/**
 * library-ui-mobile.js — the MOBILE APP kit.
 *
 * Phone screens are not desktop screens at a smaller size: the geometry is
 * different (a status bar you do not control, a nav bar with a back affordance,
 * a tab bar pinned to the bottom, rows that run edge to edge, a sheet that
 * slides up). So this is its own set of components rather than a narrower
 * version of the base kit.
 *
 * It shares the same theme tokens, which is the point: the Material pack makes
 * these read as Android and the Radix or Glass pack makes them read as neither,
 * without a second copy of anything.
 */

import { R, T, frame, buildComponent } from './library-ui-build.js';

/**
 * REAL iOS METRICS, in points. These are the numbers a mock is wrong without:
 * a 44pt status bar is an iPhone 8, and a tab bar without the 34pt home
 * indicator area puts your buttons under the gesture bar.
 *
 *   W      iPhone 16 width, which matches the `iphone-16` frame preset
 *   STATUS 54pt on every Dynamic Island iPhone (the safe-area top inset is
 *          59 on the 16 and 62 on the 16 Pro, which is 5-8pt more)
 *   NAV    44pt standard, 96pt with a large title
 *   TAB    49pt of bar plus the 34pt home indicator area = 83pt
 */
const W = 393;
const STATUS = 54, SAFE_TOP = 59, NAV = 44, NAV_LARGE = 96, TAB = 49, HOME = 34;
const INDICATOR_W = 134, INDICATOR_H = 5;

export const MOBILE_SPECS = [
  {
    name: 'Phone frame', desc: 'The canvas every other mobile component sits on, with a home indicator.',
    props: [
      { name: 'dark', type: 'boolean', default: false },
      { name: 'title', type: 'text', default: 'Screen', target: 'Title' },
    ],
    rules: [
      { when: '$dark', set: { 'Phone frame.fill': '$ui-text', 'Title.fill': '$ui-bg', 'Indicator.fill': '$ui-bg' } },
      { when: '!$dark', set: { 'Phone frame.fill': '$ui-bg', 'Title.fill': '$ui-text-low', 'Indicator.fill': '$ui-line-strong' } },
    ],
    controls: [{ prop: 'dark', type: 'toggle', at: 'top-right' }, { prop: 'title', type: 'text', at: 'top' }],
    build: async (api, at) => {
      const f = await R(api, { x: at.x, y: at.y, w: W, h: 852, fill: '$ui-bg', r: '$ui-radius-lg', stroke: '$ui-line', sw: 1, lift: true, name: 'Phone frame' });
      await T(api, { parent: f.id, x: 0, y: 410, w: W, text: 'Screen', size: 13, weight: 500, color: '$ui-text-low', align: 'center', name: 'Title' });
      // the indicator sits in the middle of the 34pt home area, not on the edge
      await R(api, { parent: f.id, x: Math.round((W - INDICATOR_W) / 2), y: 852 - Math.round(HOME / 2) - 2, w: INDICATOR_W, h: INDICATOR_H, fill: '$ui-line-strong', r: 999, name: 'Indicator' });
      return f.id;
    },
  },
  {
    name: 'Status bar', desc: 'Time, signal and battery. Light or dark ink from one prop.',
    props: [
      { name: 'time', type: 'text', default: '9:41', target: 'Time' },
      { name: 'dark', type: 'boolean', default: false },
      { name: 'battery', type: 'number', default: 74 },
    ],
    rules: [
      { set: { 'Charge.w': '=$battery * 0.21' } },
      { when: '$dark', set: { 'Time.fill': '$ui-bg', 'Cell.fill': '$ui-bg', 'Wifi.fill': '$ui-bg', 'Shell.stroke': '$ui-bg', 'Charge.fill': '$ui-bg' } },
      { when: '!$dark', set: { 'Time.fill': '$ui-text', 'Cell.fill': '$ui-text', 'Wifi.fill': '$ui-text', 'Shell.stroke': '$ui-text', 'Charge.fill': '$ui-text' } },
      { when: '$battery <= 20', set: { 'Charge.fill': '$ui-danger' } },
    ],
    controls: [
      { prop: 'dark', type: 'toggle', at: 'top-right' },
      { prop: 'battery', type: 'handle', axis: 'x', min: 0, max: 100, track: { x1: 0.72, y1: 0.52, x2: 0.95, y2: 0.52 } },
    ],
    build: async (api, at) => {
      const f = await frame(api, at, W, STATUS, 'Status bar');
      // the clock sits on the display's vertical centre line, ~19pt down
      await T(api, { parent: f.id, x: 30, y: 18, w: 60, text: '9:41', size: 15, weight: 600, color: '$ui-text', name: 'Time' });
      await R(api, { parent: f.id, x: W - 96, y: 22, w: 17, h: 11, fill: '$ui-text', r: 2, name: 'Cell' });
      await R(api, { parent: f.id, x: W - 73, y: 22, w: 16, h: 11, fill: '$ui-text', r: 2, name: 'Wifi' });
      await R(api, { parent: f.id, x: W - 50, y: 21, w: 25, h: 13, fill: 'none', r: 4, stroke: '$ui-text', sw: 1, name: 'Shell' });
      await R(api, { parent: f.id, x: W - 48, y: 23, w: 15, h: 9, fill: '$ui-text', r: 2, name: 'Charge' });
      return f.id;
    },
  },
  {
    name: 'Nav bar', desc: 'A title with a back affordance and an action. Large title is one prop away.',
    props: [
      { name: 'title', type: 'text', default: 'Inbox', target: 'Title' },
      { name: 'action', type: 'text', default: 'Edit', target: 'Action' },
      { name: 'large', type: 'boolean', default: false },
      { name: 'back', type: 'boolean', default: true },
    ],
    rules: [
      { when: '$large', set: { 'Title.fontSize': 34, 'Title.x': 20, 'Title.y': 48, 'Nav bar.h': NAV_LARGE, 'Title.w': 280, 'Hairline.y': NAV_LARGE - 1 } },
      { when: '!$large', set: { 'Title.fontSize': 17, 'Title.x': 95, 'Title.y': 12, 'Nav bar.h': NAV, 'Title.w': 200, 'Hairline.y': NAV - 1 } },
      { when: '!$back', set: { 'Back.visible': false, 'Back label.visible': false } },
      { when: '$back', set: { 'Back.visible': true, 'Back label.visible': true } },
    ],
    controls: [
      { prop: 'large', type: 'toggle', at: 'top' },
      { prop: 'back', type: 'toggle', at: 'top-right' },
      { prop: 'title', type: 'text', at: 'bottom' },
    ],
    build: async (api, at) => {
      const f = await R(api, { x: at.x, y: at.y, w: W, h: NAV, fill: '$ui-bg', name: 'Nav bar' });
      await api('addPath', { parent: f.id, x: 20, y: 15, closed: false, anchors: [{ x: 8, y: 0 }, { x: 0, y: 7 }, { x: 8, y: 14 }],
        fill: 'none', stroke: '$ui-accent', strokeWidth: 2, name: 'Back' });
      await T(api, { parent: f.id, x: 34, y: 13, w: 56, text: 'Back', size: 15, weight: 500, color: '$ui-accent-text', name: 'Back label' });
      await T(api, { parent: f.id, x: 95, y: 12, w: 200, text: 'Inbox', size: 17, weight: 600, color: '$ui-text', align: 'center', name: 'Title' });
      await T(api, { parent: f.id, x: W - 78, y: 13, w: 58, text: 'Edit', size: 15, weight: 500, color: '$ui-accent-text', align: 'right', name: 'Action' });
      await R(api, { parent: f.id, x: 0, y: NAV - 1, w: W, h: 1, fill: '$ui-line', name: 'Hairline' });
      return f.id;
    },
  },
  {
    name: 'Tab bar', desc: 'Four tabs pinned to the bottom. The selected one is a number, not four artboards.',
    props: [
      { name: 'selected', type: 'number', default: 1 },
      { name: 'badge', type: 'text', default: '3', target: 'Badge count' },
      { name: 'showBadge', type: 'boolean', default: true },
    ],
    rules: (() => {
      const out = [{ set: Object.fromEntries([1, 2, 3, 4].flatMap((i) => [
        ['Icon ' + i + '.fill', '$ui-fill-active'], ['Label ' + i + '.fill', '$ui-text-low'],
      ])) }];
      for (let i = 1; i <= 4; i++) out.push({ when: '$selected == ' + i, set: { ['Icon ' + i + '.fill']: '$ui-accent', ['Label ' + i + '.fill']: '$ui-accent-text' } });
      out.push({ when: '!$showBadge', set: { 'Badge.visible': false, 'Badge count.visible': false } });
      out.push({ when: '$showBadge', set: { 'Badge.visible': true, 'Badge count.visible': true } });
      return out;
    })(),
    controls: [
      { prop: 'selected', type: 'segment', at: 'top', options: ['1', '2', '3', '4'] },
      { prop: 'showBadge', type: 'toggle', at: 'top-right' },
    ],
    build: async (api, at) => {
      const f = await R(api, { x: at.x, y: at.y, w: W, h: TAB + HOME, fill: '$ui-bg', name: 'Tab bar' });
      await R(api, { parent: f.id, x: 0, y: 0, w: W, h: 1, fill: '$ui-line', name: 'Hairline' });
      const names = ['Home', 'Search', 'Alerts', 'You'];
      for (let i = 0; i < 4; i++) {
        const cx = Math.round(W / 8 + i * (W / 4));
        await R(api, { parent: f.id, x: cx - 12, y: 8, w: 24, h: 24, r: 7, fill: i === 0 ? '$ui-accent' : '$ui-fill-active', name: 'Icon ' + (i + 1) });
        await T(api, { parent: f.id, x: cx - 40, y: 34, w: 80, text: names[i], size: 10, weight: 500, color: i === 0 ? '$ui-accent-text' : '$ui-text-low', align: 'center', name: 'Label ' + (i + 1) });
      }
      await R(api, { parent: f.id, shape: 'ellipse', x: Math.round(W / 8 + 2 * (W / 4)) + 6, y: 4, w: 18, h: 18, fill: '$ui-danger', name: 'Badge' });
      await T(api, { parent: f.id, x: Math.round(W / 8 + 2 * (W / 4)) + 6, y: 7, w: 18, text: '3', size: 10, weight: 700, color: '$ui-on-solid', align: 'center', name: 'Badge count' });
      // the 34pt home area is PART of the tab bar: leave it out and every
      // button ends up under the gesture bar
      await R(api, { parent: f.id, x: Math.round((W - INDICATOR_W) / 2), y: TAB + Math.round(HOME / 2) - 2, w: INDICATOR_W, h: INDICATOR_H, fill: '$ui-text', r: 999, name: 'Indicator' });
      return f.id;
    },
  },
  {
    name: 'List row', desc: 'An inset row with a leading glyph, two lines and a chevron. Every state is a prop.',
    props: [
      { name: 'title', type: 'text', default: 'Ada Lovelace', target: 'Title' },
      { name: 'subtitle', type: 'text', default: 'Sent you the analytical engine notes', target: 'Subtitle' },
      { name: 'meta', type: 'text', default: '09:41', target: 'Meta' },
      { name: 'unread', type: 'boolean', default: true },
      { name: 'pressed', type: 'boolean', default: false },
    ],
    rules: [
      { when: '$unread', set: { 'Unread.visible': true, 'Title.fontWeight': 700 } },
      { when: '!$unread', set: { 'Unread.visible': false, 'Title.fontWeight': 500 } },
      { when: '$pressed', set: { 'List row.fill': '$ui-fill' } },
      { when: '!$pressed', set: { 'List row.fill': '$ui-bg' } },
    ],
    controls: [
      { prop: 'unread', type: 'toggle', at: 'top' },
      { prop: 'pressed', type: 'toggle', at: 'top-right' },
      { prop: 'title', type: 'text', at: 'bottom' },
    ],
    build: async (api, at) => {
      const f = await R(api, { x: at.x, y: at.y, w: W, h: 76, fill: '$ui-bg', name: 'List row' });
      await R(api, { parent: f.id, shape: 'ellipse', x: 6, y: 32, w: 8, h: 8, fill: '$ui-accent', name: 'Unread' });
      await R(api, { parent: f.id, shape: 'ellipse', x: 22, y: 16, w: 44, h: 44, fill: '$ui-accent-soft', name: 'Glyph' });
      await T(api, { parent: f.id, x: 78, y: 18, w: 210, text: 'Ada Lovelace', size: 15, weight: 700, color: '$ui-text', name: 'Title' });
      await T(api, { parent: f.id, x: 78, y: 39, w: 240, text: 'Sent you the analytical engine notes', size: 13, weight: 400, color: '$ui-text-low', name: 'Subtitle' });
      await T(api, { parent: f.id, x: 300, y: 18, w: 56, text: '09:41', size: 12, weight: 400, color: '$ui-text-low', align: 'right', name: 'Meta' });
      await api('addPath', { parent: f.id, x: 366, y: 32, closed: false, anchors: [{ x: 0, y: 0 }, { x: 6, y: 6 }, { x: 0, y: 12 }],
        fill: 'none', stroke: '$ui-line-strong', strokeWidth: 2, name: 'Chevron' });
      await R(api, { parent: f.id, x: 78, y: 75, w: 312, h: 1, fill: '$ui-line', name: 'Hairline' });
      return f.id;
    },
  },
  {
    name: 'Segmented control', desc: 'Three segments and a sliding thumb. The thumb moves because a rule moves it.',
    props: [
      { name: 'a', type: 'text', default: 'All', target: 'S1' },
      { name: 'b', type: 'text', default: 'Unread', target: 'S2' },
      { name: 'c', type: 'text', default: 'Flagged', target: 'S3' },
      { name: 'selected', type: 'number', default: 1 },
    ],
    rules: (() => {
      const out = [{ set: { 'S1.fill': '$ui-text-low', 'S2.fill': '$ui-text-low', 'S3.fill': '$ui-text-low' } }];
      for (let i = 1; i <= 3; i++) out.push({ when: '$selected == ' + i, set: { 'Thumb.x': 3 + (i - 1) * 114, ['S' + i + '.fill']: '$ui-text' } });
      return out;
    })(),
    controls: [{ prop: 'selected', type: 'segment', at: 'top', options: ['1', '2', '3'] }],
    build: async (api, at) => {
      const f = await R(api, { x: at.x, y: at.y, w: 348, h: 38, fill: '$ui-fill', r: 999, name: 'Segmented control' });
      await R(api, { parent: f.id, x: 3, y: 3, w: 114, h: 32, fill: '$ui-bg', r: 999, lift: true, name: 'Thumb' });
      const labels = ['All', 'Unread', 'Flagged'];
      for (let i = 0; i < 3; i++) {
        await T(api, { parent: f.id, x: 3 + i * 114, y: 11, w: 114, text: labels[i], size: 13, weight: 600, color: i === 0 ? '$ui-text' : '$ui-text-low', align: 'center', name: 'S' + (i + 1) });
      }
      return f.id;
    },
  },
  {
    name: 'Sheet', desc: 'A bottom sheet with a grabber and two actions. Half height or full from one prop.',
    props: [
      { name: 'title', type: 'text', default: 'Share this note', target: 'Title' },
      { name: 'body', type: 'text', default: 'Anyone with the link can read it.', target: 'Body' },
      { name: 'confirm', type: 'text', default: 'Copy link', target: 'Confirm label' },
      { name: 'tall', type: 'boolean', default: false },
    ],
    rules: [
      { when: '$tall', set: { 'Sheet.h': 420, 'Sheet.y': 0 } },
      { when: '!$tall', set: { 'Sheet.h': 260, 'Sheet.y': 0 } },
    ],
    controls: [{ prop: 'tall', type: 'toggle', at: 'top-right' }, { prop: 'title', type: 'text', at: 'bottom' }],
    build: async (api, at) => {
      const f = await R(api, { x: at.x, y: at.y, w: W, h: 260, fill: '$ui-bg', r: '$ui-radius-lg', stroke: '$ui-line', sw: 1, lift: true, name: 'Sheet' });
      await R(api, { parent: f.id, x: 171, y: 10, w: 48, h: 5, fill: '$ui-line-strong', r: 999, name: 'Grabber' });
      await T(api, { parent: f.id, x: 24, y: 32, w: 342, text: 'Share this note', size: 19, weight: 700, color: '$ui-text', name: 'Title' });
      await T(api, { parent: f.id, x: 24, y: 62, w: 342, text: 'Anyone with the link can read it.', size: 14, weight: 400, color: '$ui-text-low', name: 'Body' });
      await R(api, { parent: f.id, x: 24, y: 108, w: 342, h: 50, fill: '$ui-accent', r: '$ui-radius', name: 'Confirm' });
      await T(api, { parent: f.id, x: 24, y: 124, w: 342, text: 'Copy link', size: 15, weight: 600, color: '$ui-on-solid', align: 'center', name: 'Confirm label' });
      await R(api, { parent: f.id, x: 24, y: 168, w: 342, h: 50, fill: '$ui-fill', r: '$ui-radius', name: 'Cancel' });
      await T(api, { parent: f.id, x: 24, y: 184, w: 342, text: 'Not now', size: 15, weight: 600, color: '$ui-text', align: 'center', name: 'Cancel label' });
      return f.id;
    },
  },
  {
    name: 'Action button', desc: 'The floating action button, in three sizes, with an optional label.',
    props: [
      { name: 'label', type: 'text', default: 'New', target: 'Label' },
      { name: 'extended', type: 'boolean', default: true },
      { name: 'size', type: 'text', default: 'md' },
      { name: 'tone', type: 'text', default: 'accent' },
    ],
    rules: [
      { when: '$extended', set: { 'Action button.w': 132, 'Label.visible': true, 'Plus.x': 22, 'Plus bar.x': 22 } },
      { when: '!$extended', set: { 'Action button.w': 56, 'Label.visible': false, 'Plus.x': 20, 'Plus bar.x': 20 } },
      { when: '$size == "sm"', set: { 'Action button.h': 44, 'Plus.y': 15, 'Plus bar.y': 15, 'Label.y': 13 } },
      { when: '$size == "lg"', set: { 'Action button.h': 68, 'Plus.y': 27, 'Plus bar.y': 27, 'Label.y': 25 } },
      { when: '$tone == "danger"', set: { 'Action button.fill': '$ui-danger' } },
      { when: '$tone == "accent"', set: { 'Action button.fill': '$ui-accent' } },
    ],
    controls: [
      { prop: 'extended', type: 'toggle', at: 'top' },
      { prop: 'size', type: 'segment', at: 'bottom', options: ['sm', 'md', 'lg'] },
      { prop: 'tone', type: 'segment', at: 'top-right', options: ['accent', 'danger'] },
    ],
    build: async (api, at) => {
      const f = await R(api, { x: at.x, y: at.y, w: 132, h: 56, fill: '$ui-accent', r: '$ui-radius-lg', lift: true, name: 'Action button' });
      await api('addPath', { parent: f.id, x: 22, y: 21, closed: false, anchors: [{ x: 0, y: 7 }, { x: 14, y: 7 }],
        fill: 'none', stroke: '$ui-on-solid', strokeWidth: 2.4, name: 'Plus' });
      await api('addPath', { parent: f.id, x: 22, y: 21, closed: false, anchors: [{ x: 7, y: 0 }, { x: 7, y: 14 }],
        fill: 'none', stroke: '$ui-on-solid', strokeWidth: 2.4, name: 'Plus bar' });
      await T(api, { parent: f.id, x: 44, y: 19, w: 78, text: 'New', size: 15, weight: 600, color: '$ui-on-solid', name: 'Label' });
      return f.id;
    },
  },
];

export const buildMobileComponent = buildComponent;
