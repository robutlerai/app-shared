/**
 * library-ui-themes.js — THEME PACKS for the UI kit.
 *
 * The kit's components never name a colour, a radius, a typeface or an
 * elevation. They name a ROLE (`$ui-accent`, `$ui-radius`, `$ui-font-family`,
 * `$ui-elev-blur`), and every role has a value per MODE. So a design system is
 * a column in this table, not a second set of components: the same Button is
 * a Radix button, a Carbon button, a Material button or a brutalist button
 * depending on one `setVariableMode` call.
 *
 * That is the part a conventional UI kit cannot do. Four systems means four
 * libraries and four copies of every component; here it means four columns.
 *
 * Each pack is "in the style of" the system it is named after, built from the
 * published palettes and shape scales. Material Components and Carbon are
 * Apache-2.0 and shadcn/ui is MIT, so this is fair ground; the typefaces are
 * the closest families we can actually serve (Apple's SF is not licensed for
 * redistribution, so nothing here pretends to be it).
 */

export const UI_MODES = [
  'Light',        // shadcn / Radix, the kit's home ground
  'Dark',
  'Carbon',       // IBM Carbon: zero radius, sharp, functional
  'Carbon-dark',
  'Material',     // Material 3: pill controls, tonal surfaces, elevation
  'Material-dark',
  'Brutalist',    // neo-brutalist: black rules, hard offset shadow, flat colour
  'Glass',        // translucent surfaces, big radii, soft light
];

/**
 * One row per token. `v` lists a value per mode IN THE ORDER ABOVE, which
 * keeps a row readable as "what does this role look like in each system".
 */
const ROWS = [
  // ---------------------------------------------------------- surfaces ----
  //                       Light      Dark       Carbon     Carbon-dk  Material   Material-dk Brutalist  Glass
  ['ui-bg', 'color', ['#fcfcfd', '#111113', '#ffffff', '#161616', '#fef7ff', '#141218', '#fffdf5', '#ffffffcc']],
  ['ui-bg-subtle', 'color', ['#f9f9fb', '#18191b', '#f4f4f4', '#262626', '#f7f2fa', '#1d1b20', '#fff8e1', '#ffffff99']],
  ['ui-fill', 'color', ['#f0f0f3', '#212225', '#e0e0e0', '#393939', '#e7e0ec', '#2b2930', '#ffe14d', '#ffffff73']],
  ['ui-fill-hover', 'color', ['#e8e8ec', '#272a2d', '#d1d1d1', '#4c4c4c', '#ded5e6', '#36343b', '#ffd400', '#ffffff8c']],
  ['ui-fill-active', 'color', ['#e0e1e6', '#2e3135', '#c6c6c6', '#525252', '#d5cbdf', '#413f46', '#f5c400', '#ffffffa6']],
  // ------------------------------------------------------------ lines ----
  ['ui-line', 'color', ['#d9d9e0', '#363a3f', '#e0e0e0', '#393939', '#cac4d0', '#49454f', '#111111', '#ffffff4d']],
  ['ui-line-int', 'color', ['#cdced6', '#43484e', '#8d8d8d', '#6f6f6f', '#79747e', '#938f99', '#111111', '#ffffff66']],
  ['ui-line-strong', 'color', ['#b9bbc6', '#5a6169', '#525252', '#a8a8a8', '#49454f', '#cac4d0', '#111111', '#ffffff8c']],
  // ------------------------------------------------------------- text ----
  ['ui-text-low', 'color', ['#60646c', '#b0b4ba', '#525252', '#c6c6c6', '#49454f', '#cac4d0', '#3d3a2e', '#3f4652']],
  ['ui-text', 'color', ['#1c2024', '#edeef0', '#161616', '#f4f4f4', '#1d1b20', '#e6e0e9', '#111111', '#10151c']],
  // ----------------------------------------------------------- accent ----
  ['ui-accent-soft', 'color', ['#f5f2ff', '#291f43', '#d0e2ff', '#001d6c', '#eaddff', '#4f378b', '#c6f34d', '#e7ddffcc']],
  ['ui-accent-line', 'color', ['#d7cff9', '#4c3e89', '#a6c8ff', '#0043ce', '#d0bcff', '#6750a4', '#d8d2bc', '#c9b6ff']],
  ['ui-accent', 'color', ['#6e56cf', '#6e56cf', '#0f62fe', '#4589ff', '#6750a4', '#d0bcff', '#111111', '#7c5cff']],
  ['ui-accent-hover', 'color', ['#654dc4', '#7c66dc', '#0353e9', '#0f62fe', '#5b4392', '#c0aaf0', '#000000', '#6d4df0']],
  ['ui-accent-text', 'color', ['#6550b9', '#b1a9ff', '#0043ce', '#78a9ff', '#6750a4', '#d0bcff', '#111111', '#5a3fd6']],
  // ------------------------------------------------------------ roles ----
  ['ui-danger-soft', 'color', ['#ffefef', '#3b1219', '#fff1f1', '#520408', '#f9dedc', '#601410', '#ff7a5c', '#ffe0dccc']],
  ['ui-danger', 'color', ['#e5484d', '#e5484d', '#da1e28', '#fa4d56', '#b3261e', '#f2b8b5', '#e02f00', '#e5484d']],
  ['ui-danger-text', 'color', ['#ce2c31', '#ff9592', '#a2191f', '#ff8389', '#b3261e', '#f2b8b5', '#4d0f00', '#b3222a']],
  ['ui-success-soft', 'color', ['#e9f9ee', '#0f291e', '#defbe6', '#022d0d', '#dcf2e3', '#0d2a1b', '#8ef06a', '#dcf7e6cc']],
  ['ui-success', 'color', ['#30a46c', '#30a46c', '#24a148', '#198038', '#146c2e', '#7cd992', '#12a150', '#30a46c']],
  ['ui-success-text', 'color', ['#186a45', '#3dd68c', '#0e6027', '#42be65', '#146c2e', '#7cd992', '#14532d', '#177a4c']],
  ['ui-warning-soft', 'color', ['#fff4d5', '#302008', '#fcf4d6', '#302400', '#fff0d4', '#3a2c00', '#fff0a8', '#fff3d6cc']],
  ['ui-warning', 'color', ['#ffc53d', '#ffc53d', '#f1c21b', '#f1c21b', '#e8a800', '#f2cf6a', '#ffd400', '#ffc53d']],
  ['ui-warning-text', 'color', ['#8a5000', '#ffca16', '#684e00', '#f1c21b', '#7a5900', '#f2cf6a', '#5c4600', '#8a5a00']],
  // -------------------------------------------------- ink on a solid ----
  ['ui-on-solid', 'color', ['#ffffff', '#ffffff', '#ffffff', '#ffffff', '#ffffff', '#381e72', '#ffffff', '#ffffff']],
  ['ui-on-warning', 'color', ['#4a2900', '#3a2000', '#161616', '#161616', '#3a2c00', '#3a2c00', '#111111', '#4a2900']],
  // ------------------------------------------------------------ shape ----
  // Carbon is square by doctrine; Material 3 rounds hard; brutalism is square
  // with a hard edge; glass goes soft and large.
  ['ui-radius', 'number', [8, 8, 0, 0, 20, 20, 0, 16]],
  ['ui-radius-lg', 'number', [14, 14, 0, 0, 28, 28, 0, 26]],
  ['ui-border', 'number', [1, 1, 1, 1, 0, 0, 3, 1]],
  ['ui-control-h', 'number', [40, 40, 48, 48, 40, 40, 44, 44]],
  // ------------------------------------------------------- elevation ----
  // A theme moves every surface from flat to lifted without any component
  // knowing which theme it is in. Brutalism uses the same three fields for a
  // HARD offset block: no blur, full opacity, 4px down and across.
  ['ui-elev-x', 'number', [0, 0, 0, 0, 0, 0, 5, 0]],
  ['ui-elev-y', 'number', [1, 1, 0, 0, 3, 3, 5, 8]],
  ['ui-elev-blur', 'number', [3, 3, 0, 0, 10, 10, 0, 28]],
  ['ui-shadow', 'color', ['#0e121b14', '#00000066', '#00000000', '#00000000', '#00000029', '#00000066', '#111111ff', '#2b1a5c26']],
  // ---------------------------------------------------------- typeface ----
  // The closest families we can actually serve. Carbon wants IBM Plex Sans and
  // Material wants Roboto; only one of those is in the font set, so Carbon
  // borrows the nearest grotesque.
  ['ui-font-family', 'string', ['Inter', 'Inter', 'DMSans', 'DMSans', 'Roboto', 'Roboto', 'SpaceGrotesk', 'Inter']],
];

/** DTCG-shaped token table: `$value` is the first mode, the rest ride along. */
export const UI_TOKENS = Object.fromEntries(ROWS.map(([name, type, vals]) => [name, {
  $type: type,
  $value: vals[0],
  $extensions: { modes: Object.fromEntries(UI_MODES.map((m, i) => [m, vals[i]])) },
}]));

export const UI_THEME = { modes: UI_MODES, tokens: UI_TOKENS };

/** What the library panel shows about each pack. */
export const THEME_PACKS = [
  { mode: 'Light', pair: 'Dark', name: 'Radix', desc: 'The shadcn and Radix look: violet accent, 8px radius, a hairline border, almost no lift.' },
  { mode: 'Carbon', pair: 'Carbon-dark', name: 'Carbon', desc: 'IBM Carbon in spirit: square corners, IBM blue, taller controls, no shadow at all.' },
  { mode: 'Material', pair: 'Material-dark', name: 'Material', desc: 'Material 3 in spirit: pill controls, tonal surfaces, no borders, real elevation.' },
  { mode: 'Brutalist', pair: null, name: 'Brutalist', desc: 'Neo-brutalist: 3px black rules, a hard offset shadow, flat yellow and lime.' },
  { mode: 'Glass', pair: null, name: 'Glass', desc: 'Translucent surfaces, large radii and a wide soft shadow.' },
];
