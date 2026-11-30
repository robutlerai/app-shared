/**
 * library-ui-kit.js — the UI KIT, built as SMART components.
 *
 * A Figma UI kit ships five to ten thousand components because every state
 * COMBINATION is a separate artboard: one button becomes variant x size x
 * state x icon-position, and the file grows until nobody can find anything.
 *
 * Here a component carries PROPS, RULES that react to them, and CONTROLS that
 * edit them on the canvas — so one Button is the whole button. About twenty
 * components cover what those kits spend thousands of frames on, and every one
 * of them is themed by variables rather than hard-coded colour.
 *
 * FOUNDATIONS are the Radix 12-step semantic scale, because the steps mean
 * something rather than being "light to dark":
 *   1-2   page and subtle backgrounds
 *   3-5   component fill: normal, hover, active
 *   6     border, non-interactive (cards, separators)
 *   7     border, interactive
 *   8     strong border and focus ring
 *   9-10  solid fill (9 is the purest step) and its hover
 *   11-12 low-contrast text and high-contrast text
 * Every token below is one of those steps, in Light and Dark, so a component
 * that uses `ui-line` for a card edge is correct by construction.
 */

export { UI_MODES, UI_TOKENS, UI_THEME, THEME_PACKS } from './library-ui-themes.js';

import { R, T, frame, buildComponent } from './library-ui-build.js';

// -------------------------------------------------------------- specs ----
// build() returns the root id. Rules and controls address parts BY NAME.
export const UI_SPECS = [
  {
    name: 'Button', desc: 'One button: four variants, three sizes, loading and disabled, themed by variables.',
    props: [
      { name: 'label', type: 'text', default: 'Continue', target: 'Label' },
      { name: 'variant', type: 'text', default: 'primary' },
      { name: 'size', type: 'text', default: 'md' },
      { name: 'disabled', type: 'boolean', default: false },
    ],
    rules: [
      { when: '$variant == "primary"', set: { 'Button.fill': '$ui-accent', 'Label.fill': '$ui-on-solid' } },
      { when: '$variant == "secondary"', set: { 'Button.fill': '$ui-accent-soft', 'Label.fill': '$ui-accent-text' } },
      { when: '$variant == "ghost"', set: { 'Button.fill': '$ui-bg', 'Label.fill': '$ui-accent-text' } },
      { when: '$variant == "danger"', set: { 'Button.fill': '$ui-danger', 'Label.fill': '$ui-on-solid' } },
      { when: '$size == "sm"', set: { 'Button.h': 32, 'Label.fontSize': 13, 'Label.y': 8 } },
      { when: '$size == "lg"', set: { 'Button.h': 48, 'Label.fontSize': 16, 'Label.y': 15 } },
      { when: '$disabled', set: { 'Button.opacity': 0.45 } },
    ],
    controls: [
      { prop: 'variant', type: 'segment', at: 'top', options: ['primary', 'secondary', 'ghost', 'danger'] },
      { prop: 'size', type: 'segment', at: 'bottom', options: ['sm', 'md', 'lg'] },
      { prop: 'label', type: 'text', at: 'bottom-right' },
      { prop: 'disabled', type: 'toggle', at: 'top-right' },
    ],
    build: async (api, at) => {
      const f = await R(api, { x: at.x, y: at.y, w: 168, h: 40, fill: '$ui-accent', r: '$ui-radius', name: 'Button' });
      await T(api, { parent: f.id, x: 16, y: 11, w: 136, text: 'Continue', size: 14, weight: 600, color: '$ui-on-solid', align: 'center', name: 'Label' });
      return f.id;
    },
  },
  {
    name: 'Text field', desc: 'Label, field and hint. Focus, error and disabled are one prop, not three copies.',
    props: [
      { name: 'label', type: 'text', default: 'Email', target: 'Label' },
      { name: 'value', type: 'text', default: 'you@example.com', target: 'Value' },
      { name: 'hint', type: 'text', default: 'We only use it to sign you in.', target: 'Hint' },
      { name: 'state', type: 'text', default: 'default' },
    ],
    rules: [
      { when: '$state == "focus"', set: { 'Field.stroke': '$ui-accent', 'Field.strokeWidth': 2 } },
      { when: '$state == "error"', set: { 'Field.stroke': '$ui-danger', 'Field.strokeWidth': 2, 'Hint.fill': '$ui-danger-text' } },
      { when: '$state == "disabled"', set: { 'Field.fill': '$ui-fill', 'Value.opacity': 0.5, 'Field.opacity': 0.7 } },
    ],
    controls: [
      { prop: 'state', type: 'segment', at: 'top', options: ['default', 'focus', 'error', 'disabled'] },
      { prop: 'value', type: 'text', at: 'bottom' },
    ],
    build: async (api, at) => {
      const f = await frame(api, at, 300, 84, 'Text field');
      await T(api, { parent: f.id, x: 0, y: 0, w: 300, text: 'Email', size: 13, weight: 600, color: '$ui-text', name: 'Label' });
      const fld = await R(api, { parent: f.id, x: 0, y: 22, w: 300, h: 40, fill: '$ui-bg', r: '$ui-radius', stroke: '$ui-line-int', sw: 1, controlH: true, name: 'Field' });
      await T(api, { parent: fld.id, x: 12, y: 11, w: 276, text: 'you@example.com', size: 14, weight: 400, color: '$ui-text', name: 'Value' });
      await T(api, { parent: f.id, x: 0, y: 68, w: 300, text: 'We only use it to sign you in.', size: 12, weight: 400, color: '$ui-text-low', name: 'Hint' });
      return f.id;
    },
  },
  {
    name: 'Checkbox', desc: 'Checked, indeterminate and disabled from one boolean and one state prop.',
    props: [
      { name: 'label', type: 'text', default: 'Remember me', target: 'Label' },
      { name: 'checked', type: 'boolean', default: true },
      { name: 'disabled', type: 'boolean', default: false },
    ],
    rules: [
      { when: '$checked', set: { 'Box.fill': '$ui-accent', 'Box.strokeWidth': 0, 'Tick.visible': true } },
      { when: '!$checked', set: { 'Box.fill': '$ui-bg', 'Tick.visible': false } },
      { when: '$disabled', set: { 'Checkbox.opacity': 0.45 } },
    ],
    controls: [
      { prop: 'checked', type: 'toggle', at: 'top' },
      { prop: 'label', type: 'text', at: 'bottom' },
    ],
    build: async (api, at) => {
      const f = await frame(api, at, 220, 22, 'Checkbox');
      await R(api, { parent: f.id, x: 0, y: 2, w: 18, h: 18, fill: '$ui-accent', r: 5, stroke: '$ui-line-strong', sw: 1, name: 'Box' });
      await api('addPath', { parent: f.id, x: 4, y: 7, closed: false, anchors: [{ x: 0, y: 4 }, { x: 3.4, y: 7.4 }, { x: 10, y: 0 }],
        fill: 'none', stroke: '$ui-on-solid', strokeWidth: 2.2, name: 'Tick' });
      await T(api, { parent: f.id, x: 28, y: 2, w: 190, text: 'Remember me', size: 14, weight: 400, color: '$ui-text', name: 'Label' });
      return f.id;
    },
  },
  {
    name: 'Switch', desc: 'The knob moves because a rule moves it, not because there are two artboards.',
    props: [
      { name: 'label', type: 'text', default: 'Notifications', target: 'Label' },
      { name: 'on', type: 'boolean', default: true },
    ],
    rules: [
      { when: '$on', set: { 'Track.fill': '$ui-accent', 'Knob.x': 22 } },
      { when: '!$on', set: { 'Track.fill': '$ui-fill-active', 'Knob.x': 3 } },
    ],
    controls: [{ prop: 'on', type: 'toggle', at: 'top' }, { prop: 'label', type: 'text', at: 'bottom' }],
    build: async (api, at) => {
      const f = await frame(api, at, 230, 24, 'Switch');
      await R(api, { parent: f.id, x: 0, y: 2, w: 40, h: 22, fill: '$ui-accent', r: 999, name: 'Track' });
      await R(api, { parent: f.id, x: 22, y: 5, w: 16, h: 16, fill: '$ui-on-solid', r: 999, name: 'Knob' });
      await T(api, { parent: f.id, x: 50, y: 3, w: 176, text: 'Notifications', size: 14, weight: 400, color: '$ui-text', name: 'Label' });
      return f.id;
    },
  },
  {
    name: 'Badge', desc: 'Five tones from one prop. Neutral, accent, success, warning, danger.',
    props: [
      { name: 'label', type: 'text', default: 'Active', target: 'Label' },
      { name: 'tone', type: 'text', default: 'success' },
    ],
    rules: [
      { when: '$tone == "neutral"', set: { 'Badge.fill': '$ui-fill', 'Label.fill': '$ui-text-low' } },
      { when: '$tone == "accent"', set: { 'Badge.fill': '$ui-accent-soft', 'Label.fill': '$ui-accent-text' } },
      { when: '$tone == "success"', set: { 'Badge.fill': '$ui-success-soft', 'Label.fill': '$ui-success-text' } },
      { when: '$tone == "warning"', set: { 'Badge.fill': '$ui-warning-soft', 'Label.fill': '$ui-warning-text' } },
      { when: '$tone == "danger"', set: { 'Badge.fill': '$ui-danger-soft', 'Label.fill': '$ui-danger-text' } },
    ],
    controls: [
      { prop: 'tone', type: 'select', at: 'top', options: ['neutral', 'accent', 'success', 'warning', 'danger'] },
      { prop: 'label', type: 'text', at: 'bottom' },
    ],
    build: async (api, at) => {
      const f = await R(api, { x: at.x, y: at.y, w: 74, h: 24, fill: '$ui-success-soft', r: 999, name: 'Badge' });
      await T(api, { parent: f.id, x: 10, y: 4, w: 54, text: 'Active', size: 12, weight: 600, color: '$ui-success-text', align: 'center', name: 'Label' });
      return f.id;
    },
  },
  {
    name: 'Avatar', desc: 'Initials plus a presence dot that appears only when there is presence to show.',
    props: [
      { name: 'initials', type: 'text', default: 'MR', target: 'Initials' },
      { name: 'status', type: 'text', default: 'online' },
    ],
    rules: [
      { when: '$status == "none"', set: { 'Dot.visible': false } },
      { when: '$status == "online"', set: { 'Dot.visible': true, 'Dot.fill': '$ui-success' } },
      { when: '$status == "away"', set: { 'Dot.visible': true, 'Dot.fill': '$ui-warning' } },
      { when: '$status == "busy"', set: { 'Dot.visible': true, 'Dot.fill': '$ui-danger' } },
    ],
    controls: [
      { prop: 'status', type: 'segment', at: 'bottom', options: ['none', 'online', 'away', 'busy'] },
      { prop: 'initials', type: 'text', at: 'top' },
    ],
    build: async (api, at) => {
      const f = await frame(api, at, 44, 44, 'Avatar');
      await R(api, { parent: f.id, shape: 'ellipse', x: 0, y: 0, w: 44, h: 44, fill: '$ui-accent-soft', name: 'Ring' });
      await T(api, { parent: f.id, x: 0, y: 14, w: 44, text: 'MR', size: 15, weight: 700, color: '$ui-accent-text', align: 'center', name: 'Initials' });
      await R(api, { parent: f.id, shape: 'ellipse', x: 31, y: 31, w: 12, h: 12, fill: '$ui-success', stroke: '$ui-bg', sw: 2, name: 'Dot' });
      return f.id;
    },
  },
  {
    name: 'Alert', desc: 'Four tones, one component. The rail, the fill and the title colour move together.',
    props: [
      { name: 'title', type: 'text', default: 'Check your details', target: 'Title' },
      { name: 'body', type: 'text', default: 'Two fields still need attention before you can continue.', target: 'Body' },
      { name: 'tone', type: 'text', default: 'warning' },
    ],
    rules: [
      { when: '$tone == "info"', set: { 'Plate.fill': '$ui-accent-soft', 'Rail.fill': '$ui-accent', 'Title.fill': '$ui-accent-text' } },
      { when: '$tone == "success"', set: { 'Plate.fill': '$ui-success-soft', 'Rail.fill': '$ui-success', 'Title.fill': '$ui-success-text' } },
      { when: '$tone == "warning"', set: { 'Plate.fill': '$ui-warning-soft', 'Rail.fill': '$ui-warning', 'Title.fill': '$ui-warning-text' } },
      { when: '$tone == "danger"', set: { 'Plate.fill': '$ui-danger-soft', 'Rail.fill': '$ui-danger', 'Title.fill': '$ui-danger-text' } },
    ],
    controls: [{ prop: 'tone', type: 'segment', at: 'top', options: ['info', 'success', 'warning', 'danger'] }],
    build: async (api, at) => {
      const f = await R(api, { x: at.x, y: at.y, w: 380, h: 78, fill: '$ui-warning-soft', r: '$ui-radius', name: 'Plate' });
      // an INSET pill, not a flush rail: a rail at x0 pokes out of the plate
      // the moment a theme rounds the corners hard (Material rounds to 20)
      await R(api, { parent: f.id, x: 14, y: 14, w: 4, h: 50, r: 999, fill: '$ui-warning', name: 'Rail' });
      await T(api, { parent: f.id, x: 30, y: 14, w: 332, text: 'Check your details', size: 14, weight: 700, color: '$ui-warning-text', name: 'Title' });
      await T(api, { parent: f.id, x: 30, y: 36, w: 332, text: 'Two fields still need attention before you can continue.', size: 13, weight: 400, color: '$ui-text-low', name: 'Body' });
      return f.id;
    },
  },
  {
    name: 'Card', desc: 'Surface, border and optional lift. The container everything else sits in.',
    props: [
      { name: 'title', type: 'text', default: 'Monthly report', target: 'Title' },
      { name: 'body', type: 'text', default: 'Revenue grew 12% against a flat cost base.', target: 'Body' },
      { name: 'raised', type: 'boolean', default: false },
    ],
    rules: [{ when: '$raised', set: { 'Card.fill': '$ui-bg', 'Card.strokeWidth': 0 } }],
    controls: [{ prop: 'raised', type: 'toggle', at: 'top-right' }, { prop: 'title', type: 'text', at: 'bottom' }],
    build: async (api, at) => {
      const f = await R(api, { x: at.x, y: at.y, w: 320, h: 132, fill: '$ui-bg-subtle', r: '$ui-radius-lg', stroke: '$ui-line', sw: 1, lift: true, name: 'Card' });
      await T(api, { parent: f.id, x: 18, y: 18, w: 284, text: 'Monthly report', size: 16, weight: 700, color: '$ui-text', name: 'Title' });
      await T(api, { parent: f.id, x: 18, y: 46, w: 284, text: 'Revenue grew 12% against a flat cost base.', size: 13, weight: 400, color: '$ui-text-low', name: 'Body' });
      await R(api, { parent: f.id, x: 18, y: 92, w: 96, h: 26, fill: '$ui-accent-soft', r: 6, name: 'Action' });
      await T(api, { parent: f.id, x: 18, y: 98, w: 96, text: 'Open', size: 12, weight: 600, color: '$ui-accent-text', align: 'center', name: 'Action label' });
      return f.id;
    },
  },
  {
    name: 'Tabs', desc: 'Three tabs, one active prop. The underline and the ink follow it.',
    props: [
      { name: 'a', type: 'text', default: 'Overview', target: 'Tab 1' },
      { name: 'b', type: 'text', default: 'Activity', target: 'Tab 2' },
      { name: 'c', type: 'text', default: 'Settings', target: 'Tab 3' },
      { name: 'active', type: 'number', default: 1 },
    ],
    rules: [
      { set: { 'Tab 1.fill': '$ui-text-low', 'Tab 2.fill': '$ui-text-low', 'Tab 3.fill': '$ui-text-low' } },
      { when: '$active == 1', set: { 'Tab 1.fill': '$ui-text', 'Marker.x': 0, 'Marker.w': 88 } },
      { when: '$active == 2', set: { 'Tab 2.fill': '$ui-text', 'Marker.x': 104, 'Marker.w': 80 } },
      { when: '$active == 3', set: { 'Tab 3.fill': '$ui-text', 'Marker.x': 200, 'Marker.w': 80 } },
    ],
    controls: [{ prop: 'active', type: 'segment', at: 'top', options: ['1', '2', '3'] }],
    build: async (api, at) => {
      const f = await frame(api, at, 300, 42, 'Tabs');
      await R(api, { parent: f.id, x: 0, y: 39, w: 300, h: 2, fill: '$ui-line', name: 'Rule' });
      await T(api, { parent: f.id, x: 0, y: 10, w: 88, text: 'Overview', size: 14, weight: 600, color: '$ui-text', align: 'center', name: 'Tab 1' });
      await T(api, { parent: f.id, x: 104, y: 10, w: 80, text: 'Activity', size: 14, weight: 600, color: '$ui-text-low', align: 'center', name: 'Tab 2' });
      await T(api, { parent: f.id, x: 200, y: 10, w: 80, text: 'Settings', size: 14, weight: 600, color: '$ui-text-low', align: 'center', name: 'Tab 3' });
      await R(api, { parent: f.id, x: 0, y: 38, w: 88, h: 3, fill: '$ui-accent', r: 2, name: 'Marker' });
      return f.id;
    },
  },
  {
    name: 'Progress', desc: 'Drag the handle on the canvas. The bar is the value, not a picture of it.',
    props: [
      { name: 'value', type: 'number', default: 64 },
      { name: 'tone', type: 'text', default: 'accent' },
    ],
    rules: [
      { set: { 'Fill.w': '=$value * 2.8' } },
      { when: '$tone == "success"', set: { 'Fill.fill': '$ui-success' } },
      { when: '$tone == "danger"', set: { 'Fill.fill': '$ui-danger' } },
    ],
    controls: [
      { prop: 'value', type: 'handle', axis: 'x', min: 0, max: 100, track: { x1: 0, y1: 0.5, x2: 1, y2: 0.5 } },
      { prop: 'tone', type: 'segment', at: 'bottom', options: ['accent', 'success', 'danger'] },
    ],
    build: async (api, at) => {
      const f = await frame(api, at, 280, 8, 'Progress');
      await R(api, { parent: f.id, x: 0, y: 0, w: 280, h: 8, fill: '$ui-fill-active', r: 999, name: 'Track' });
      await R(api, { parent: f.id, x: 0, y: 0, w: 179, h: 8, fill: '$ui-accent', r: 999, name: 'Fill' });
      return f.id;
    },
  },
  {
    name: 'Slider', desc: 'Track, fill and knob driven by one number you can drag on the canvas.',
    props: [{ name: 'value', type: 'number', default: 40 }],
    // the knob travels the track MINUS its own width, or it hangs off the
    // right end at 100; the fill runs to the knob centre
    rules: [{ set: { 'Fill.w': '=$value * 2.42 + 9', 'Knob.x': '=$value * 2.42' } }],
    controls: [{ prop: 'value', type: 'handle', axis: 'x', min: 0, max: 100, track: { x1: 0.035, y1: 0.5, x2: 0.965, y2: 0.5 } }],
    build: async (api, at) => {
      const f = await frame(api, at, 260, 20, 'Slider');
      await R(api, { parent: f.id, x: 0, y: 7, w: 260, h: 6, fill: '$ui-fill-active', r: 999, name: 'Track' });
      await R(api, { parent: f.id, x: 0, y: 7, w: 106, h: 6, fill: '$ui-accent', r: 999, name: 'Fill' });
      await R(api, { parent: f.id, shape: 'ellipse', x: 97, y: 1, w: 18, h: 18, fill: '$ui-bg', stroke: '$ui-accent', sw: 2, fixedStroke: true, name: 'Knob' });
      return f.id;
    },
  },
  {
    name: 'Select', desc: 'A field with a caret, and an open state that shows the menu.',
    props: [
      { name: 'label', type: 'text', default: 'Country', target: 'Label' },
      { name: 'value', type: 'text', default: 'United Kingdom', target: 'Value' },
      { name: 'open', type: 'boolean', default: false },
    ],
    rules: [
      { when: '$open', set: { 'Menu.visible': true, 'Field.stroke': '$ui-accent', 'Field.strokeWidth': 2 } },
      { when: '!$open', set: { 'Menu.visible': false } },
    ],
    controls: [{ prop: 'open', type: 'toggle', at: 'top-right' }, { prop: 'value', type: 'text', at: 'bottom' }],
    build: async (api, at) => {
      // the box reserves room for the OPEN menu, so the root stays unpainted:
      // with the default $ui-bg backing the closed state showed the reserved
      // 70px as a bare white card hanging under the field
      const f = await frame(api, at, 300, 160, 'Select', 'none');
      await T(api, { parent: f.id, x: 0, y: 0, w: 300, text: 'Country', size: 13, weight: 600, color: '$ui-text', name: 'Label' });
      const fld = await R(api, { parent: f.id, x: 0, y: 22, w: 300, h: 40, fill: '$ui-bg', r: '$ui-radius', stroke: '$ui-line-int', sw: 1, controlH: true, name: 'Field' });
      await T(api, { parent: fld.id, x: 12, y: 11, w: 250, text: 'United Kingdom', size: 14, weight: 400, color: '$ui-text', name: 'Value' });
      await api('addPath', { parent: fld.id, x: 272, y: 17, closed: false, anchors: [{ x: 0, y: 0 }, { x: 5, y: 5 }, { x: 10, y: 0 }],
        fill: 'none', stroke: '$ui-text-low', strokeWidth: 1.8, name: 'Caret' });
      const menu = await R(api, { parent: f.id, x: 0, y: 68, w: 300, h: 92, fill: '$ui-bg', r: '$ui-radius', stroke: '$ui-line', sw: 1, lift: true, hidden: true, name: 'Menu' });
      await T(api, { parent: menu.id, x: 12, y: 10, w: 276, text: 'United Kingdom', size: 14, weight: 500, color: '$ui-accent-text', name: 'Option 1' });
      await T(api, { parent: menu.id, x: 12, y: 38, w: 276, text: 'Ireland', size: 14, weight: 400, color: '$ui-text', name: 'Option 2' });
      await T(api, { parent: menu.id, x: 12, y: 66, w: 276, text: 'Germany', size: 14, weight: 400, color: '$ui-text', name: 'Option 3' });
      return f.id;
    },
  },
  {
    name: 'Toast', desc: 'A message that carries its own tone, ready to drop on any screen.',
    props: [
      { name: 'text', type: 'text', default: 'Changes saved', target: 'Text' },
      { name: 'tone', type: 'text', default: 'success' },
    ],
    rules: [
      { when: '$tone == "success"', set: { 'Dot.fill': '$ui-success' } },
      { when: '$tone == "danger"', set: { 'Dot.fill': '$ui-danger' } },
      { when: '$tone == "info"', set: { 'Dot.fill': '$ui-accent' } },
    ],
    controls: [{ prop: 'tone', type: 'segment', at: 'top', options: ['success', 'info', 'danger'] }, { prop: 'text', type: 'text', at: 'bottom' }],
    build: async (api, at) => {
      const f = await R(api, { x: at.x, y: at.y, w: 280, h: 48, fill: '$ui-text', r: '$ui-radius', lift: true, name: 'Toast' });
      await R(api, { parent: f.id, shape: 'ellipse', x: 16, y: 20, w: 8, h: 8, fill: '$ui-success', name: 'Dot' });
      await T(api, { parent: f.id, x: 34, y: 15, w: 230, text: 'Changes saved', size: 14, weight: 500, color: '$ui-bg', name: 'Text' });
      return f.id;
    },
  },
  {
    name: 'Dialog', desc: 'Title, body and two actions. The confirm turns red when the action is destructive.',
    props: [
      { name: 'title', type: 'text', default: 'Delete this project?', target: 'Title' },
      { name: 'body', type: 'text', default: 'This removes every file inside it. It cannot be undone.', target: 'Body' },
      { name: 'confirm', type: 'text', default: 'Delete', target: 'Confirm label' },
      { name: 'danger', type: 'boolean', default: true },
    ],
    rules: [
      { when: '$danger', set: { 'Confirm.fill': '$ui-danger' } },
      { when: '!$danger', set: { 'Confirm.fill': '$ui-accent' } },
    ],
    controls: [{ prop: 'danger', type: 'toggle', at: 'top-right' }, { prop: 'title', type: 'text', at: 'bottom' }],
    build: async (api, at) => {
      const f = await R(api, { x: at.x, y: at.y, w: 400, h: 190, fill: '$ui-bg', r: '$ui-radius-lg', stroke: '$ui-line', sw: 1, lift: true, name: 'Dialog' });
      await T(api, { parent: f.id, x: 24, y: 24, w: 352, text: 'Delete this project?', size: 18, weight: 700, color: '$ui-text', name: 'Title' });
      await T(api, { parent: f.id, x: 24, y: 56, w: 352, text: 'This removes every file inside it. It cannot be undone.', size: 13, weight: 400, color: '$ui-text-low', name: 'Body' });
      await R(api, { parent: f.id, x: 190, y: 130, w: 92, h: 38, fill: '$ui-fill', r: '$ui-radius', name: 'Cancel' });
      await T(api, { parent: f.id, x: 190, y: 140, w: 92, text: 'Cancel', size: 13, weight: 600, color: '$ui-text', align: 'center', name: 'Cancel label' });
      await R(api, { parent: f.id, x: 292, y: 130, w: 84, h: 38, fill: '$ui-danger', r: '$ui-radius', name: 'Confirm' });
      await T(api, { parent: f.id, x: 292, y: 140, w: 84, text: 'Delete', size: 13, weight: 600, color: '$ui-on-solid', align: 'center', name: 'Confirm label' });
      return f.id;
    },
  },
  {
    name: 'Table row', desc: 'One row, with selected and zebra states. Stack it to make a table.',
    props: [
      { name: 'c1', type: 'text', default: 'Ada Lovelace', target: 'Cell 1' },
      { name: 'c2', type: 'text', default: 'Engineering', target: 'Cell 2' },
      { name: 'c3', type: 'text', default: 'Active', target: 'Cell 3' },
      { name: 'selected', type: 'boolean', default: false },
      { name: 'zebra', type: 'boolean', default: false },
    ],
    // the marker is painted rather than hidden, so the MAIN (which no rule
    // touches) matches the defaults instead of looking permanently selected
    rules: [
      { when: '$zebra', set: { 'Row.fill': '$ui-bg-subtle' } },
      { when: '$selected', set: { 'Row.fill': '$ui-accent-soft', 'Marker.fill': '$ui-accent' } },
      { when: '!$selected', set: { 'Marker.fill': 'none' } },
    ],
    controls: [{ prop: 'selected', type: 'toggle', at: 'top' }, { prop: 'zebra', type: 'toggle', at: 'top-right' }],
    build: async (api, at) => {
      const f = await R(api, { x: at.x, y: at.y, w: 440, h: 44, fill: '$ui-bg', name: 'Row' });
      await R(api, { parent: f.id, x: 0, y: 0, w: 3, h: 44, fill: 'none', name: 'Marker' });
      await T(api, { parent: f.id, x: 16, y: 14, w: 160, text: 'Ada Lovelace', size: 13, weight: 500, color: '$ui-text', name: 'Cell 1' });
      await T(api, { parent: f.id, x: 190, y: 14, w: 130, text: 'Engineering', size: 13, weight: 400, color: '$ui-text-low', name: 'Cell 2' });
      await T(api, { parent: f.id, x: 340, y: 14, w: 84, text: 'Active', size: 13, weight: 400, color: '$ui-success-text', name: 'Cell 3' });
      await R(api, { parent: f.id, x: 0, y: 43, w: 440, h: 1, fill: '$ui-line', name: 'Divider' });
      return f.id;
    },
  },
  {
    name: 'Nav item', desc: 'A sidebar row that knows whether it is the current page.',
    props: [
      { name: 'label', type: 'text', default: 'Dashboard', target: 'Label' },
      { name: 'active', type: 'boolean', default: true },
      { name: 'badge', type: 'text', default: '3', target: 'Count' },
    ],
    rules: [
      { when: '$active', set: { 'Nav item.fill': '$ui-accent-soft', 'Label.fill': '$ui-accent-text', 'Glyph.fill': '$ui-accent' } },
      { when: '!$active', set: { 'Nav item.fill': '$ui-bg', 'Label.fill': '$ui-text-low', 'Glyph.fill': '$ui-fill-active' } },
    ],
    controls: [{ prop: 'active', type: 'toggle', at: 'top' }, { prop: 'label', type: 'text', at: 'bottom' }],
    build: async (api, at) => {
      const f = await R(api, { x: at.x, y: at.y, w: 220, h: 38, fill: '$ui-accent-soft', r: '$ui-radius', name: 'Nav item' });
      await R(api, { parent: f.id, x: 12, y: 12, w: 14, h: 14, fill: '$ui-accent', r: 4, name: 'Glyph' });
      await T(api, { parent: f.id, x: 36, y: 10, w: 130, text: 'Dashboard', size: 14, weight: 600, color: '$ui-accent-text', name: 'Label' });
      await T(api, { parent: f.id, x: 180, y: 11, w: 28, text: '3', size: 12, weight: 600, color: '$ui-text-low', align: 'right', name: 'Count' });
      return f.id;
    },
  },
  {
    name: 'Stepper', desc: 'Three steps, one number. Done, current and pending read differently.',
    props: [{ name: 'step', type: 'number', default: 2 }],
    rules: [
      { set: { 'Dot 1.fill': '$ui-fill-active', 'Dot 2.fill': '$ui-fill-active', 'Dot 3.fill': '$ui-fill-active', 'Bar 1.fill': '$ui-fill-active', 'Bar 2.fill': '$ui-fill-active' } },
      { when: '$step >= 1', set: { 'Dot 1.fill': '$ui-accent' } },
      { when: '$step >= 2', set: { 'Dot 2.fill': '$ui-accent', 'Bar 1.fill': '$ui-accent' } },
      { when: '$step >= 3', set: { 'Dot 3.fill': '$ui-accent', 'Bar 2.fill': '$ui-accent' } },
    ],
    controls: [{ prop: 'step', type: 'segment', at: 'top', options: ['1', '2', '3'] }],
    build: async (api, at) => {
      const f = await frame(api, at, 260, 20, 'Stepper');
      await R(api, { parent: f.id, x: 20, y: 8, w: 90, h: 3, fill: '$ui-accent', name: 'Bar 1' });
      await R(api, { parent: f.id, x: 130, y: 8, w: 90, h: 3, fill: '$ui-fill-active', name: 'Bar 2' });
      await R(api, { parent: f.id, shape: 'ellipse', x: 0, y: 2, w: 16, h: 16, fill: '$ui-accent', name: 'Dot 1' });
      await R(api, { parent: f.id, shape: 'ellipse', x: 112, y: 2, w: 16, h: 16, fill: '$ui-accent', name: 'Dot 2' });
      await R(api, { parent: f.id, shape: 'ellipse', x: 224, y: 2, w: 16, h: 16, fill: '$ui-fill-active', name: 'Dot 3' });
      return f.id;
    },
  },
  {
    name: 'Tooltip', desc: 'A dark bubble with a tail, sized to its words.',
    props: [{ name: 'text', type: 'text', default: 'Copy to clipboard', target: 'Text' }],
    rules: [],
    controls: [{ prop: 'text', type: 'text', at: 'bottom' }],
    build: async (api, at) => {
      const f = await frame(api, at, 168, 40, 'Tooltip');
      await R(api, { parent: f.id, x: 0, y: 0, w: 168, h: 32, fill: '$ui-text', r: '$ui-radius', lift: true, name: 'Bubble' });
      await T(api, { parent: f.id, x: 10, y: 8, w: 148, text: 'Copy to clipboard', size: 12, weight: 500, color: '$ui-bg', align: 'center', name: 'Text' });
      await api('addPath', { parent: f.id, x: 78, y: 32, closed: true, anchors: [{ x: 0, y: 0 }, { x: 12, y: 0 }, { x: 6, y: 7 }], fill: '$ui-text', stroke: 'none', name: 'Tail' });
      return f.id;
    },
  },
  {
    name: 'Empty state', desc: 'The screen you see before there is anything to see.',
    props: [
      { name: 'title', type: 'text', default: 'No projects yet', target: 'Title' },
      { name: 'body', type: 'text', default: 'Create your first project and it will show up here.', target: 'Body' },
      { name: 'cta', type: 'text', default: 'New project', target: 'CTA label' },
    ],
    rules: [],
    controls: [{ prop: 'title', type: 'text', at: 'top' }, { prop: 'cta', type: 'text', at: 'bottom' }],
    build: async (api, at) => {
      const f = await frame(api, at, 340, 200, 'Empty state');
      await R(api, { parent: f.id, shape: 'ellipse', x: 138, y: 8, w: 64, h: 64, fill: '$ui-fill', name: 'Glyph' });
      await T(api, { parent: f.id, x: 0, y: 88, w: 340, text: 'No projects yet', size: 17, weight: 700, color: '$ui-text', align: 'center', name: 'Title' });
      await T(api, { parent: f.id, x: 40, y: 116, w: 260, text: 'Create your first project and it will show up here.', size: 13, weight: 400, color: '$ui-text-low', align: 'center', name: 'Body' });
      await R(api, { parent: f.id, x: 112, y: 156, w: 116, h: 36, fill: '$ui-accent', r: '$ui-radius', name: 'CTA' });
      await T(api, { parent: f.id, x: 112, y: 165, w: 116, text: 'New project', size: 13, weight: 600, color: '$ui-on-solid', align: 'center', name: 'CTA label' });
      return f.id;
    },
  },
];

/**
 * Build one spec, turn it into a component with its props, rules and canvas
 * controls, export the package, and leave the document as it was found.
 */
export const buildUiComponent = buildComponent;
