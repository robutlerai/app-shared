/**
 * The marks the chat parts draw.
 *
 * Lucide only (no emoji, no other icon set), as path data, because a frame cannot import lucide-react and this
 * package has no dependency and no build step. Each mark is a list of path `d` strings on lucide's 24 by 24 grid;
 * circles and rounded boxes of the originals are written as paths so that ONE kind of node is ever made from this
 * table (dom.js `icon`). Stroke, width and caps are fixed there, never data.
 *
 * AN APP'S OWN MARK. `chipOf` may answer a lucide name from this table or its own path data. `iconPaths` lets the
 * second through only as path data: the command letters, digits, signs, dots, commas and spaces of an SVG `d`, at
 * most 4,000 characters. Anything else gets the neutral mark. A `d` cannot carry markup, a link or a script.
 *
 * REACTIONS. The server keeps one emoji per reaction, and the portal's own chat draws each as a lucide line icon.
 * The same six of its quick row are here; any other key gets the neutral smile, with the count beside it.
 */

const CIRCLE = 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0z';
const BOX = 'M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z';

export const ICONS = Object.freeze({
  x: ['M18 6 6 18', 'm6 6 12 12'],
  check: ['M20 6 9 17l-5-5'],
  plus: ['M5 12h14', 'M12 5v14'],
  'chevron-right': ['m9 18 6-6-6-6'],
  'chevron-down': ['m6 9 6 6 6-6'],
  send: ['M14.536 21.686a.5.5 0 0 0 .937-.024l6.5-19a.496.496 0 0 0-.635-.635l-19 6.5a.5.5 0 0 0-.024.937l7.93 3.18a2 2 0 0 1 1.112 1.11z', 'm21.854 2.147-10.94 10.939'],
  'at-sign': ['M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0z', 'M16 8v5a3 3 0 0 0 6 0v-1a10 10 0 1 0-4 8'],
  'message-square': ['M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z'],
  'circle-check': [CIRCLE, 'm9 12 2 2 4-4'],
  circle: [CIRCLE],
  'circle-help': [CIRCLE, 'M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3', 'M12 17h.01'],
  'rotate-ccw': ['M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8', 'M3 3v5h5'],
  'triangle-alert': ['m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3', 'M12 9v4', 'M12 17h.01'],
  'trash-2': ['M3 6h18', 'M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6', 'M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2', 'M10 11v6', 'M14 11v6'],
  hash: ['M4 9h16', 'M4 15h16', 'M10 3 8 21', 'M16 3l-2 18'],
  'map-pin': ['M20 10c0 4.993-5.539 10.193-7.399 11.799a1 1 0 0 1-1.202 0C9.539 20.193 4 14.993 4 10a8 8 0 0 1 16 0', 'M15 10a3 3 0 1 1-6 0 3 3 0 0 1 6 0z'],
  crosshair: [CIRCLE, 'M22 12h-4', 'M6 12H2', 'M12 6V2', 'M12 22v-4'],
  'file-text': ['M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z', 'M14 2v4a2 2 0 0 0 2 2h4', 'M10 9H8', 'M16 13H8', 'M16 17H8'],
  box: ['M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z', 'm3.3 7 8.7 5 8.7-5', 'M12 22V12'],
  'circuit-board': [BOX, 'M11 9h4a2 2 0 0 0 2-2V3', 'M11 9a2 2 0 1 1-4 0 2 2 0 0 1 4 0z', 'M7 21v-4a2 2 0 0 1 2-2h4', 'M17 15a2 2 0 1 1-4 0 2 2 0 0 1 4 0z'],
  table: [BOX, 'M12 3v18', 'M3 9h18', 'M3 15h18'],
  square: [BOX],
  image: [BOX, 'M11 9a2 2 0 1 1-4 0 2 2 0 0 1 4 0z', 'm21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21'],
  type: ['M12 4v16', 'M4 7V5a1 1 0 0 1 1-1h14a1 1 0 0 1 1 1v2', 'M9 20h6'],
  eye: ['M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0', 'M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0z'],
  'thumbs-up': ['M7 10v12', 'M15 5.88 14 10h5.83a2 2 0 0 1 1.92 2.56l-2.33 8A2 2 0 0 1 17.5 22H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h2.76a2 2 0 0 0 1.79-1.11L12 2a3.13 3.13 0 0 1 3 3.88Z'],
  heart: ['M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z'],
  'party-popper': ['M5.8 11.3 2 22l10.7-3.79', 'M4 3h.01', 'M22 8h.01', 'M15 2h.01', 'M22 20h.01', 'm22 2-2.24.75a2.9 2.9 0 0 0-1.96 3.12c.1.86-.57 1.63-1.45 1.63h-.38c-.86 0-1.6.6-1.76 1.44L14 10', 'm22 13-.82-.33c-.86-.34-1.82.2-1.98 1.11c-.11.7-.72 1.22-1.43 1.22H17', 'm11 2 .33.82c.34.86-.2 1.82-1.11 1.98C9.52 4.9 9 5.52 9 6.23V7', 'M11 13c1.93 1.93 2.83 4.17 2 5-.83.83-3.07-.07-5-2-1.93-1.93-2.83-4.17-2-5 .83-.83 3.07.07 5 2Z'],
  smile: [CIRCLE, 'M8 14s1.5 2 4 2 4-2 4-2', 'M9 9h.01', 'M15 9h.01'],
  'loader-circle': ['M21 12a9 9 0 1 1-6.219-8.56'],
  bot: ['M12 8V4H8', 'M6 8h12a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2z', 'M2 14h2', 'M20 14h2', 'M15 13v2', 'M9 13v2'],
});

/** The neutral mark of a place whose app named none. */
export const PLACE_ICON = 'map-pin';

const NAME_RE = /^[a-z][a-z0-9-]{0,40}$/;
const PATH_RE = /^[MmZzLlHhVvCcSsQqTtAaEe0-9\s,.+-]{1,4000}$/;

/** A string that is SVG path data and nothing else, or null. */
export function pathData(d) {
  return typeof d === 'string' && PATH_RE.test(d) && /^\s*[Mm]/.test(d) ? d : null;
}

/** The paths to draw for a lucide name of this table or for an app's own path data; the fallback's otherwise. */
export function iconPaths(nameOrPath, fallback = PLACE_ICON) {
  if (typeof nameOrPath === 'string') {
    if (NAME_RE.test(nameOrPath) && Object.prototype.hasOwnProperty.call(ICONS, nameOrPath)) return ICONS[nameOrPath];
    const d = pathData(nameOrPath);
    if (d) return [d];
  }
  return ICONS[fallback] || ICONS[PLACE_ICON];
}

const bare = (key) => key.replace(/\ufe0f/g, '');
const REACTION_ICONS = new Map([
  ['\u2705', 'check'],
  ['\u{1F440}', 'eye'],
  ['\u{1F44D}', 'thumbs-up'],
  ['\u2764', 'heart'],
  ['\u{1F389}', 'party-popper'],
  ['\u2753', 'circle-help'],
]);

/** The lucide name for a reaction key (one emoji as the server keeps it). */
export function reactionIcon(key) {
  return (typeof key === 'string' && REACTION_ICONS.get(bare(key))) || 'smile';
}
