/**
 * Place helpers of the rail (TEAM-CHAT unit E0, 2026-12-15; PLAN-editors "What is common", item 5).
 *
 * A place is `p1~kind~field~field` (CONTRACT-discussions 2.1): letters, digits and `._-` only, so it is a fragment
 * value unchanged. What the fields MEAN is the app's. This file only holds what every editor would otherwise write
 * again: numbers as fields, the link to a place, the copy, and the plumbing that hands an arriving place to the
 * app's own `openPlace`.
 *
 * HOSTILE BOTH WAYS. A place that arrives (a link somebody else wrote, a thread another window made) is data of a
 * stranger: `watchPlace` drops what is not a p1 place, and the app still checks every field against its own
 * document before it goes anywhere. Nothing here turns a place into markup, an address of another origin or a path.
 */
import { LINK_PLACE_VALUE_MAX, PLACE_MAX_BYTES, el, icon, isGroup, isLinkPlace, isPlace, makePlace, placeFields, placeKind } from '../chat/index.js';

import { say } from './texts.js';

export { LINK_PLACE_VALUE_MAX, PLACE_MAX_BYTES, isGroup, isLinkPlace, isPlace, makePlace, placeFields, placeKind };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FRAC = /^(0\.\d{1,5}|0|1|1\.0{1,5})$/;
const INT = /^(0|[1-9]\d{0,9})$/;

/** A fraction 0..1 as a field, five decimals, clamped. Not a number: null. */
export function fracField(n) {
  if (typeof n !== 'number' || !Number.isFinite(n)) return null;
  const c = Math.min(1, Math.max(0, n));
  const s = c.toFixed(5).replace(/0+$/, '').replace(/\.$/, '');
  return s === '' ? '0' : s;
}

/** Back from a field. Anything that `fracField` would not have written: null. */
export function fracOf(field) {
  if (typeof field !== 'string' || !FRAC.test(field)) return null;
  return Number(field);
}

/** A whole number from 0 to `max` as a field. */
export function intField(n, max = 1e9) {
  if (typeof n !== 'number' || !Number.isInteger(n) || n < 0 || n > max) return null;
  return String(n);
}

export function intOf(field, max = 1e9) {
  if (typeof field !== 'string' || !INT.test(field)) return null;
  const n = Number(field);
  return n <= max ? n : null;
}

/** The fields of `place` when it is a p1 place of `kind` with `min` to `max` fields; else null. */
export function readPlace(place, kind, min, max) {
  if (!isPlace(place) || placeKind(place) !== kind) return null;
  const f = placeFields(place);
  if (!f) return null;
  const hi = typeof max === 'number' ? max : min;
  return f.length >= min && f.length <= hi ? f : null;
}

/** `<base>/w/<contentId>#place=<place>`: ids only, never words. Null when the place has no link form. */
export function placeLink(base, contentId, place) {
  if (!isLinkPlace(place) || String(place).length > LINK_PLACE_VALUE_MAX) return null;
  if (typeof contentId !== 'string' || !UUID.test(contentId)) return null;
  let origin = '';
  if (typeof base === 'string' && base) {
    try {
      const u = new URL(base);
      if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
      origin = u.origin;
    } catch {
      return null;
    }
  }
  return `${origin}/w/${contentId.toLowerCase()}#place=${place}`;
}

async function writeClipboard(textValue) {
  const c = globalThis.navigator && globalThis.navigator.clipboard;
  if (!c || typeof c.writeText !== 'function') throw new Error('no clipboard');
  await c.writeText(textValue);
}

/**
 * Copy the link to a place. The content id and the origin are the host's (`host.workspace`), because inside the
 * sandbox `location.origin` is the word "null". Answers what happened; never throws.
 */
export async function copyPlaceLink(o) {
  const a = o && typeof o === 'object' ? o : {};
  const ws = a.host && a.host.workspace ? a.host.workspace : null;
  let contentId = a.contentId;
  let base = a.base;
  try {
    if (contentId == null && ws) contentId = ws.contentId;
    if (base == null && ws) base = ws.appUrl;
  } catch {
    /* a host without a workspace: the checks below answer */
  }
  if (typeof contentId !== 'string' || !UUID.test(contentId)) return { ok: false, why: 'no_content' };
  const url = placeLink(typeof base === 'string' ? base : '', contentId, a.place);
  if (!url) return { ok: false, why: 'no_link' };
  try {
    await (typeof a.write === 'function' ? a.write(url) : writeClipboard(url));
  } catch {
    return { ok: false, why: 'clipboard' };
  }
  return { ok: true, url };
}

const ANSWERS = new Set(['found', 'unclear', 'lost']);

/**
 * THE openPlace PLUMBING. The host hands a place to an app twice: in `host.workspace.params.place` when the window
 * opens on a link, and as a push `{ kind: 'arrival', params: { place } }` when a link finds the window already open
 * (lib/workspaces/arrival-push.ts). Both end in the app's one `openPlace(place)`, which answers found, unclear or
 * lost. A value that is not a p1 place never reaches the app. Answers its own stop.
 */
export function watchPlace(host, openPlace, opts) {
  const o = opts && typeof opts === 'object' ? opts : {};
  let stopped = false;
  const go = (value) => {
    if (stopped || !isPlace(value) || typeof openPlace !== 'function') return;
    Promise.resolve()
      .then(() => openPlace(value))
      .then((answer) => {
        if (typeof o.onAnswer === 'function') o.onAnswer(value, ANSWERS.has(answer) ? answer : 'unclear');
      })
      .catch(() => {
        if (typeof o.onAnswer === 'function') o.onAnswer(value, 'unclear');
      });
  };
  const ofParams = (params) => (params && typeof params === 'object' && !Array.isArray(params) ? params.place : null);
  try {
    go(ofParams(host && host.workspace && host.workspace.params));
  } catch {
    /* no workspace yet: the push below still arrives */
  }
  let off = null;
  try {
    if (host && typeof host.onMessage === 'function') {
      off = host.onMessage((push) => {
        if (push && typeof push === 'object' && push.kind === 'arrival') go(ofParams(push.params));
      });
    }
  } catch {
    off = null;
  }
  return () => {
    stopped = true;
    if (typeof off === 'function') {
      try {
        off();
      } catch {
        /* the host is gone */
      }
    }
  };
}

/** The "Copy link to this place" button. `onCopy` answers `{ ok }`; the button says what happened for two seconds. */
export function linkButton(o) {
  const a = o && typeof o === 'object' ? o : {};
  const label = el('span', { class: 'rr-link-words' }, say(a.texts, 'rail.copyLink'));
  const btn = el('button', { type: 'button', class: 'rr-link', title: say(a.texts, 'rail.copyLink') }, icon('map-pin'), label);
  let timer = null;
  btn.addEventListener('click', async () => {
    let ok = false;
    try {
      const r = typeof a.onCopy === 'function' ? await a.onCopy() : null;
      ok = !!(r && r.ok);
    } catch {
      ok = false;
    }
    label.textContent = say(a.texts, ok ? 'rail.copied' : 'rail.noLink');
    clearTimeout(timer);
    timer = setTimeout(() => {
      label.textContent = say(a.texts, 'rail.copyLink');
    }, 2000);
  });
  return btn;
}
