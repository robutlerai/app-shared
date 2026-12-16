/**
 * A place, drawn as a chip.
 *
 * WHAT A PLACE MEANS IS THE APP'S. A part never asks the host about a place: it asks the app's `chipOf(place)` for a
 * name, a kind, a state and a mark, and tells the app's `onPlace(place)` when the chip is pressed (the APP goes
 * there). The address itself is never shown.
 *
 * `chipOf` IS UNTRUSTED TOO. It answers with names taken from files other people wrote. Every field is checked and
 * drawn as text: a name is one line of at most 120 characters, a state outside the four is `unclear`, a mark is a
 * lucide name of icons.js or path data and nothing else, and a `chipOf` that throws or never fits is `unclear`,
 * never a blank and never an error on the page.
 *
 * States: `found` the name in the accent colour; `lost` struck out, "No longer there", not pressable; `changed` and
 * `unclear` with a small warning mark and a sentence as the title (the app's own under `note`, else ours).
 *
 * One answer per place and `chipOf` is kept for as long as a part lives (a thread with twenty notes about one part
 * asks once). A part forgets them when it reads again (`forgetChips`).
 */
import { attr, el, fill, icon } from './dom.js';
import { PLACE_ICON } from './icons.js';
import { CHIP_NAME_MAX, firstWords, isPlace, placesIn } from './pieces.js';
import { fmt } from './texts.js';

const STATES = new Set(['found', 'changed', 'lost', 'unclear']);
const cache = new WeakMap();

/** Drop what `chipOf` answered before, so the next chip asks again. */
export function forgetChips(chipOf) {
  if (typeof chipOf === 'function') cache.delete(chipOf);
}

const oneLine = (v, max) => Array.from(typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '').slice(0, max).join('');

/** What the app says about a place, checked. Never rejects. */
export function askChip(chipOf, place) {
  const unclear = { name: '', kind: '', state: 'unclear', icon: null, note: '' };
  if (typeof chipOf !== 'function' || !isPlace(place)) return Promise.resolve(unclear);
  let known = cache.get(chipOf);
  if (!known) cache.set(chipOf, (known = new Map()));
  if (known.has(place)) return known.get(place);
  const asked = Promise.resolve()
    .then(() => chipOf(place))
    .then((a) => {
      if (!a || typeof a !== 'object') return unclear;
      return {
        name: oneLine(a.name, CHIP_NAME_MAX),
        kind: oneLine(a.kind, 40),
        state: STATES.has(a.state) ? a.state : 'unclear',
        icon: typeof a.icon === 'string' ? a.icon : null,
        note: oneLine(a.note, 200),
      };
    })
    .catch(() => unclear);
  known.set(place, asked);
  return asked;
}

/**
 * The chip of one place: a button with the mark of its kind and its name. `opts`: `chipOf`, `onPlace`, `texts`,
 * and `still: true` for a chip that is not pressable (inside the composer, where a press must place the caret).
 */
export function placeChip(place, opts) {
  const o = opts || {};
  const name = el('span', { class: 'rc-chip-name' });
  const node = el('button', { type: 'button', class: 'rc-chip', 'data-state': 'unclear', 'aria-busy': 'true', 'data-place': isPlace(place) ? place : null }, icon(PLACE_ICON), name);
  if (o.still) {
    attr(node, 'tabindex', '-1');
    attr(node, 'contenteditable', 'false');
  }
  let state = 'unclear';
  node.addEventListener('click', (e) => {
    e.preventDefault();
    if (o.still || state === 'lost' || !isPlace(place) || typeof o.onPlace !== 'function') return;
    try {
      o.onPlace(place);
    } catch {
      /* the app's own fault stays the app's */
    }
  });
  askChip(o.chipOf, place).then((a) => {
    state = a.state;
    const words = a.name || fmt(o.texts, a.state === 'lost' ? 'chip.lost' : 'chip.unnamed');
    const title = a.state === 'lost' ? fmt(o.texts, 'chip.lost') : a.state === 'changed' ? a.note || fmt(o.texts, 'chip.changed') : a.state === 'unclear' ? a.note || fmt(o.texts, 'chip.unclear') : null;
    fill(name, words);
    fill(node, icon(a.icon, { fallback: PLACE_ICON }), name, a.state === 'changed' || a.state === 'unclear' ? el('span', { class: 'rc-chip-warn' }, icon('triangle-alert')) : null);
    attr(node, 'data-state', a.state);
    attr(node, 'aria-busy', null);
    attr(node, 'title', title);
    attr(node, 'aria-label', title ? `${words}. ${title}` : null);
    attr(node, 'disabled', a.state === 'lost' && !o.still);
  });
  return node;
}

/**
 * The first words of a note with every place read as the words of its chip. Answers at once with what can be said
 * without the app (`now`: a place is an ellipsis, never a blank and never an address) and later with the app's
 * names (`then`). Never rejects.
 */
export function wordsOf(text, max, opts) {
  const o = opts || {};
  const places = [...new Set(placesIn(typeof text === 'string' ? text : ''))].slice(0, 16);
  const now = firstWords(text, max, () => '\u2026');
  if (!places.length) return { now, then: Promise.resolve(now) };
  const then = Promise.all(places.map((p) => askChip(o.chipOf, p))).then((answers) => {
    const names = new Map(places.map((p, i) => [p, answers[i].name || fmt(o.texts, answers[i].state === 'lost' ? 'chip.lost' : 'chip.unnamed')]));
    return firstWords(text, max, (p) => names.get(p) || '\u2026');
  });
  return { now, then };
}
