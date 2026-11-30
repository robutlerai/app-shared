/**
 * library-ui-dashboard.js — the DASHBOARD kit.
 *
 * The base kit covers the controls a form is made of. This one covers the
 * thing people actually build with them: a screen that reports numbers. Same
 * contract — every component carries props, rules and on-canvas controls, and
 * names roles rather than colours, so every theme pack reskins it too.
 *
 * The interesting part is that the DATA is a prop. A sparkline's shape is
 * seven numbers driving seven bar heights through rules, a donut's arc is one
 * number, a bar chart's columns scale off one series. So a designer retypes a
 * number on the canvas instead of redrawing a picture of a chart.
 */

import { R, T, frame, buildComponent } from './library-ui-build.js';

/** `v * k` as a rule expression, clamped by the caller's geometry. */
const scale = (prop, k, min = 0) => '=' + (min ? '(' : '') + '$' + prop + ' * ' + k + (min ? ' + ' + min + ')' : '');

export const DASH_SPECS = [
  {
    name: 'Stat tile', desc: 'One number with its label and its movement. The arrow and the colour follow the sign.',
    props: [
      { name: 'label', type: 'text', default: 'Monthly revenue', target: 'Label' },
      { name: 'value', type: 'text', default: '£248,320', target: 'Value' },
      { name: 'delta', type: 'number', default: 12.4 },
      { name: 'caption', type: 'text', default: 'vs last month', target: 'Caption' },
    ],
    rules: [
      { set: { 'Change.text': '=($delta > 0 ? "+" : "") + $delta + "%"' } },
      { when: '$delta > 0', set: { 'Change.fill': '$ui-success-text', 'Pill.fill': '$ui-success-soft', 'Arrow.rotation': 0 } },
      { when: '$delta < 0', set: { 'Change.fill': '$ui-danger-text', 'Pill.fill': '$ui-danger-soft', 'Arrow.rotation': 180 } },
      { when: '$delta == 0', set: { 'Change.fill': '$ui-text-low', 'Pill.fill': '$ui-fill', 'Arrow.visible': false } },
    ],
    controls: [
      { prop: 'delta', type: 'handle', axis: 'x', min: -50, max: 50, track: { x1: 0.07, y1: 0.72, x2: 0.93, y2: 0.72 } },
      { prop: 'value', type: 'text', at: 'bottom' },
    ],
    build: async (api, at) => {
      const f = await R(api, { x: at.x, y: at.y, w: 260, h: 116, fill: '$ui-bg', r: '$ui-radius-lg', stroke: '$ui-line', sw: 1, lift: true, name: 'Stat tile' });
      await T(api, { parent: f.id, x: 18, y: 16, w: 224, text: 'Monthly revenue', size: 12, weight: 600, color: '$ui-text-low', track: 0.4, name: 'Label' });
      await T(api, { parent: f.id, x: 18, y: 36, w: 224, text: '£248,320', size: 30, weight: 700, color: '$ui-text', name: 'Value' });
      await R(api, { parent: f.id, x: 18, y: 80, w: 74, h: 22, fill: '$ui-success-soft', r: 999, name: 'Pill' });
      await api('addPath', { parent: f.id, x: 27, y: 87, closed: true, anchors: [{ x: 4, y: 0 }, { x: 8, y: 7 }, { x: 0, y: 7 }],
        fill: '$ui-success-text', stroke: 'none', name: 'Arrow' });
      await T(api, { parent: f.id, x: 40, y: 84, w: 48, text: '+12.4%', size: 12, weight: 700, color: '$ui-success-text', name: 'Change' });
      await T(api, { parent: f.id, x: 100, y: 84, w: 142, text: 'vs last month', size: 12, weight: 400, color: '$ui-text-low', name: 'Caption' });
      return f.id;
    },
  },
  {
    name: 'Sparkline', desc: 'Seven values, seven bars. Retype a number and the shape changes.',
    props: [
      { name: 'a', type: 'number', default: 30 }, { name: 'b', type: 'number', default: 46 },
      { name: 'c', type: 'number', default: 38 }, { name: 'd', type: 'number', default: 62 },
      { name: 'e', type: 'number', default: 55 }, { name: 'f', type: 'number', default: 78 },
      { name: 'g', type: 'number', default: 92 },
      { name: 'tone', type: 'text', default: 'accent' },
    ],
    // a bar grows UP from the baseline, so height and y move together
    rules: (() => {
      const keys = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];
      const out = [{ set: Object.fromEntries(keys.flatMap((k, i) => [
        ['Bar ' + (i + 1) + '.h', scale(k, 0.56)],
        ['Bar ' + (i + 1) + '.y', '=56 - $' + k + ' * 0.56'],
      ])) }];
      for (const [tone, col] of [['success', '$ui-success'], ['danger', '$ui-danger'], ['warning', '$ui-warning']]) {
        out.push({ when: '$tone == "' + tone + '"', set: Object.fromEntries(keys.map((k, i) => ['Bar ' + (i + 1) + '.fill', col])) });
      }
      return out;
    })(),
    controls: [
      { prop: 'g', type: 'handle', axis: 'y', min: 100, max: 0, track: { x1: 0.93, y1: 0, x2: 0.93, y2: 1 } },
      { prop: 'tone', type: 'segment', at: 'bottom', options: ['accent', 'success', 'warning', 'danger'] },
    ],
    build: async (api, at) => {
      const f = await frame(api, at, 196, 56, 'Sparkline');
      const vals = [30, 46, 38, 62, 55, 78, 92];
      for (let i = 0; i < 7; i++) {
        const h = Math.round(vals[i] * 0.56);
        await R(api, { parent: f.id, x: i * 28, y: 56 - h, w: 18, h, fill: '$ui-accent', r: 3, name: 'Bar ' + (i + 1) });
      }
      return f.id;
    },
  },
  {
    name: 'Gauge', desc: 'One percentage as a ring of twelve ticks. The lit ticks and the readout follow the number.',
    props: [
      { name: 'value', type: 'number', default: 68 },
      { name: 'label', type: 'text', default: 'of quota', target: 'Caption' },
    ],
    // A rule can set a scalar field, never sweep an arc, so the ring is
    // TWELVE ticks and the rules light them one at a time. That is also what
    // makes it readable at a glance: you can count the ticks.
    rules: (() => {
      const out = [{ set: { 'Readout.text': '=$value + "%"' } }];
      // one pair per tick: lit past its threshold, unlit before it
      for (let i = 1; i <= 12; i++) {
        const need = Math.round(((i - 1) / 12) * 100);
        out.push({ when: '$value > ' + need, set: { ['Tick ' + i + '.fill']: '$ui-accent' } });
        out.push({ when: '$value <= ' + need, set: { ['Tick ' + i + '.fill']: '$ui-fill' } });
      }
      // the band lives in the readout colour rather than in 36 more rules
      out.push({ when: '$value < 34', set: { 'Readout.fill': '$ui-danger-text' } });
      out.push({ when: '$value >= 34 && $value < 67', set: { 'Readout.fill': '$ui-warning-text' } });
      out.push({ when: '$value >= 67', set: { 'Readout.fill': '$ui-success-text' } });
      return out;
    })(),
    controls: [{ prop: 'value', type: 'handle', axis: 'x', min: 0, max: 100, track: { x1: 0.12, y1: 0.8, x2: 0.88, y2: 0.8 } }],
    build: async (api, at) => {
      const f = await frame(api, at, 124, 146, 'Gauge');
      // radial BARS, not dots: each one points at the centre, which is what
      // makes a ring of twelve read as a dial rather than a dot cloud
      const cx = 62, cy = 62, rad = 48, tw = 5, th = 16;
      for (let i = 0; i < 12; i++) {
        // start at the top and go clockwise, the way a dial reads
        const a = (i / 12) * Math.PI * 2 - Math.PI / 2;
        const x = cx + Math.cos(a) * rad, y = cy + Math.sin(a) * rad;
        await R(api, { parent: f.id, x: Math.round(x - tw / 2), y: Math.round(y - th / 2), w: tw, h: th, r: 2.5,
          fill: i < 8 ? '$ui-accent' : '$ui-fill', rotation: Math.round((i / 12) * 360), name: 'Tick ' + (i + 1) });
      }
      await T(api, { parent: f.id, x: 22, y: 50, w: 80, text: '68%', size: 22, weight: 700, color: '$ui-text', align: 'center', name: 'Readout' });
      await T(api, { parent: f.id, x: 0, y: 128, w: 124, text: 'of quota', size: 12, weight: 400, color: '$ui-text-low', align: 'center', name: 'Caption' });
      return f.id;
    },
  },
  {
    name: 'Bar chart', desc: 'Five columns, an axis and a title. The columns are numbers, not artwork.',
    props: [
      { name: 'title', type: 'text', default: 'Revenue by region', target: 'Title' },
      { name: 'a', type: 'number', default: 72 }, { name: 'b', type: 'number', default: 48 },
      { name: 'c', type: 'number', default: 91 }, { name: 'd', type: 'number', default: 36 },
      { name: 'e', type: 'number', default: 63 },
      { name: 'highlight', type: 'number', default: 3 },
    ],
    rules: (() => {
      const keys = ['a', 'b', 'c', 'd', 'e'];
      const out = [{ set: Object.fromEntries(keys.flatMap((k, i) => [
        ['Col ' + (i + 1) + '.h', scale(k, 1.4)],
        ['Col ' + (i + 1) + '.y', '=176 - $' + k + ' * 1.4'],
        ['Col ' + (i + 1) + '.fill', '$ui-fill-active'],
      ])) }];
      for (let i = 1; i <= 5; i++) out.push({ when: '$highlight == ' + i, set: { ['Col ' + i + '.fill']: '$ui-accent' } });
      return out;
    })(),
    controls: [{ prop: 'highlight', type: 'segment', at: 'top', options: ['1', '2', '3', '4', '5'] }],
    build: async (api, at) => {
      const f = await frame(api, at, 320, 200, 'Bar chart');
      await T(api, { parent: f.id, x: 0, y: 0, w: 320, text: 'Revenue by region', size: 13, weight: 700, color: '$ui-text', name: 'Title' });
      const vals = [72, 48, 91, 36, 63];
      for (let i = 0; i < 5; i++) {
        const h = Math.round(vals[i] * 1.4);
        await R(api, { parent: f.id, x: 8 + i * 62, y: 176 - h, w: 42, h, fill: '$ui-fill-active', r: 4, name: 'Col ' + (i + 1) });
      }
      await R(api, { parent: f.id, x: 0, y: 177, w: 320, h: 1, fill: '$ui-line', name: 'Axis' });
      await T(api, { parent: f.id, x: 0, y: 184, w: 320, text: 'Q1   Q2   Q3   Q4   Q5', size: 11, weight: 400, color: '$ui-text-low', align: 'center', name: 'Ticks' });
      return f.id;
    },
  },
  {
    name: 'Filter bar', desc: 'A search field and three chips. The active chip is a prop, not a duplicate.',
    props: [
      { name: 'query', type: 'text', default: 'Search invoices', target: 'Query' },
      { name: 'active', type: 'number', default: 1 },
      { name: 'count', type: 'text', default: '128 results', target: 'Count' },
    ],
    rules: (() => {
      const out = [{ set: { 'Chip 1.fill': '$ui-fill', 'Chip 2.fill': '$ui-fill', 'Chip 3.fill': '$ui-fill',
        'Chip 1 label.fill': '$ui-text-low', 'Chip 2 label.fill': '$ui-text-low', 'Chip 3 label.fill': '$ui-text-low' } }];
      for (let i = 1; i <= 3; i++) out.push({ when: '$active == ' + i, set: { ['Chip ' + i + '.fill']: '$ui-accent-soft', ['Chip ' + i + ' label.fill']: '$ui-accent-text' } });
      return out;
    })(),
    controls: [{ prop: 'active', type: 'segment', at: 'top', options: ['1', '2', '3'] }, { prop: 'query', type: 'text', at: 'bottom' }],
    build: async (api, at) => {
      const f = await frame(api, at, 460, 62, 'Filter bar');
      const q = await R(api, { parent: f.id, x: 0, y: 0, w: 200, h: 36, fill: '$ui-bg', r: '$ui-radius', stroke: '$ui-line-int', sw: 1, name: 'Search' });
      await T(api, { parent: q.id, x: 12, y: 10, w: 176, text: 'Search invoices', size: 13, weight: 400, color: '$ui-text-low', name: 'Query' });
      const labels = ['All', 'Open', 'Overdue'];
      for (let i = 0; i < 3; i++) {
        await R(api, { parent: f.id, x: 212 + i * 74, y: 4, w: 68, h: 28, fill: '$ui-fill', r: 999, name: 'Chip ' + (i + 1) });
        await T(api, { parent: f.id, x: 212 + i * 74, y: 11, w: 68, text: labels[i], size: 12, weight: 600, color: '$ui-text-low', align: 'center', name: 'Chip ' + (i + 1) + ' label' });
      }
      await T(api, { parent: f.id, x: 300, y: 44, w: 160, text: '128 results', size: 12, weight: 400, color: '$ui-text-low', align: 'right', name: 'Count' });
      return f.id;
    },
  },
  {
    name: 'Date range', desc: 'A range and the presets beside it. One prop says which preset is on.',
    props: [
      { name: 'range', type: 'text', default: '1 Jun to 30 Jun', target: 'Range' },
      { name: 'preset', type: 'number', default: 2 },
    ],
    rules: (() => {
      const out = [{ set: { 'P1.fill': '$ui-text-low', 'P2.fill': '$ui-text-low', 'P3.fill': '$ui-text-low', 'Marker.visible': true } }];
      const xs = [0, 44, 96];
      for (let i = 1; i <= 3; i++) out.push({ when: '$preset == ' + i, set: { ['P' + i + '.fill']: '$ui-accent-text', 'Marker.x': 210 + xs[i - 1], 'Marker.w': [36, 44, 52][i - 1] } });
      return out;
    })(),
    controls: [{ prop: 'preset', type: 'segment', at: 'top', options: ['1', '2', '3'] }],
    build: async (api, at) => {
      const f = await frame(api, at, 360, 40, 'Date range');
      const b = await R(api, { parent: f.id, x: 0, y: 0, w: 196, h: 36, fill: '$ui-bg', r: '$ui-radius', stroke: '$ui-line-int', sw: 1, name: 'Box' });
      await R(api, { parent: b.id, x: 12, y: 11, w: 13, h: 13, fill: '$ui-text-low', r: 2, name: 'Glyph' });
      await T(api, { parent: b.id, x: 34, y: 10, w: 150, text: '1 Jun to 30 Jun', size: 13, weight: 500, color: '$ui-text', name: 'Range' });
      const names = ['7d', '30d', '12mo'];
      const xs = [210, 254, 306];
      for (let i = 0; i < 3; i++) {
        await T(api, { parent: f.id, x: xs[i], y: 10, w: [36, 44, 52][i], text: names[i], size: 12, weight: 600, color: '$ui-text-low', align: 'center', name: 'P' + (i + 1) });
      }
      await R(api, { parent: f.id, x: 254, y: 30, w: 44, h: 2, fill: '$ui-accent', r: 2, name: 'Marker' });
      return f.id;
    },
  },
  {
    name: 'Data table', desc: 'A header that knows which column is sorted, and four rows that stripe themselves.',
    props: [
      { name: 'sort', type: 'number', default: 3 },
      { name: 'descending', type: 'boolean', default: true },
      { name: 'zebra', type: 'boolean', default: true },
    ],
    rules: (() => {
      const out = [
        { set: { 'H1.fill': '$ui-text-low', 'H2.fill': '$ui-text-low', 'H3.fill': '$ui-text-low' } },
        { when: '$zebra', set: { 'Row 2.fill': '$ui-bg-subtle', 'Row 4.fill': '$ui-bg-subtle' } },
        { when: '!$zebra', set: { 'Row 2.fill': '$ui-bg', 'Row 4.fill': '$ui-bg' } },
        { when: '$descending', set: { 'Caret.rotation': 0 } },
        { when: '!$descending', set: { 'Caret.rotation': 180 } },
      ];
      const xs = [96, 250, 380];
      for (let i = 1; i <= 3; i++) out.push({ when: '$sort == ' + i, set: { ['H' + i + '.fill']: '$ui-text', 'Caret.x': xs[i - 1], 'Caret.visible': true } });
      return out;
    })(),
    controls: [
      { prop: 'sort', type: 'segment', at: 'top', options: ['1', '2', '3'] },
      { prop: 'descending', type: 'toggle', at: 'top-right' },
      { prop: 'zebra', type: 'toggle', at: 'bottom' },
    ],
    build: async (api, at) => {
      const f = await frame(api, at, 440, 196, 'Data table');
      await R(api, { parent: f.id, x: 0, y: 0, w: 440, h: 34, fill: '$ui-fill', name: 'Head' });
      const heads = ['Client', 'Owner', 'Amount'];
      const hx = [16, 170, 300];
      for (let i = 0; i < 3; i++) await T(api, { parent: f.id, x: hx[i], y: 10, w: 120, text: heads[i], size: 12, weight: 700, color: '$ui-text-low', track: 0.3, name: 'H' + (i + 1) });
      await api('addPath', { parent: f.id, x: 380, y: 15, closed: true, anchors: [{ x: 0, y: 0 }, { x: 8, y: 0 }, { x: 4, y: 6 }], fill: '$ui-text', stroke: 'none', name: 'Caret' });
      const rows = [['Northwind', 'A. Lovelace', '£12,400'], ['Contoso', 'G. Hopper', '£8,900'], ['Initech', 'K. Johnson', '£24,150'], ['Umbrella', 'A. Turing', '£3,720']];
      for (let r = 0; r < 4; r++) {
        const y = 34 + r * 40;
        await R(api, { parent: f.id, x: 0, y, w: 440, h: 40, fill: r % 2 ? '$ui-bg-subtle' : '$ui-bg', name: 'Row ' + (r + 1) });
        for (let c = 0; c < 3; c++) {
          await T(api, { parent: f.id, x: hx[c], y: y + 13, w: 130, text: rows[r][c], size: 13, weight: c === 2 ? 600 : 400, color: c === 0 ? '$ui-text' : '$ui-text-low', name: 'R' + (r + 1) + 'C' + (c + 1) });
        }
        await R(api, { parent: f.id, x: 0, y: y + 39, w: 440, h: 1, fill: '$ui-line', name: 'Rule ' + (r + 1) });
      }
      return f.id;
    },
  },
  {
    name: 'Legend', desc: 'Four series with their swatches. Dim the ones that are switched off.',
    props: [
      { name: 's1', type: 'text', default: 'Direct', target: 'L1' },
      { name: 's2', type: 'text', default: 'Referral', target: 'L2' },
      { name: 's3', type: 'text', default: 'Organic', target: 'L3' },
      { name: 's4', type: 'text', default: 'Paid', target: 'L4' },
      { name: 'shown', type: 'number', default: 4 },
    ],
    rules: (() => {
      const out = [];
      for (let n = 1; n <= 4; n++) {
        out.push({ when: '$shown < ' + n, set: { ['Item ' + n + '.opacity']: 0.3 } });
        out.push({ when: '$shown >= ' + n, set: { ['Item ' + n + '.opacity']: 1 } });
      }
      return out;
    })(),
    controls: [{ prop: 'shown', type: 'segment', at: 'top', options: ['1', '2', '3', '4'] }],
    build: async (api, at) => {
      const f = await frame(api, at, 340, 24, 'Legend');
      const names = ['Direct', 'Referral', 'Organic', 'Paid'];
      const cols = ['$ui-accent', '$ui-success', '$ui-warning', '$ui-danger'];
      for (let i = 0; i < 4; i++) {
        const g = await R(api, { parent: f.id, x: i * 86, y: 0, w: 82, h: 20, fill: 'none', name: 'Item ' + (i + 1) });
        await R(api, { parent: g.id, shape: 'ellipse', x: 0, y: 5, w: 10, h: 10, fill: cols[i], name: 'Dot ' + (i + 1) });
        await T(api, { parent: g.id, x: 16, y: 2, w: 66, text: names[i], size: 12, weight: 500, color: '$ui-text-low', name: 'L' + (i + 1) });
      }
      return f.id;
    },
  },
];

export const buildDashComponent = buildComponent;
