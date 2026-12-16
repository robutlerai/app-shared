/**
 * The chat parts for app frames: places, texts and limits.
 *
 * WHY THIS FILE. A discussion of a project is drawn by the app in its own frame, and every app must agree with the
 * server on what a place is, how long a text may be, and how a text is cut into the three things that may be drawn
 * from it: words, a place, a mention. That agreement is this one file, so an app never writes its own grammar.
 *
 * PURE. No DOM, no fetch, no timer, no import. It runs under node as it runs in a frame, so the server side and the
 * tests read the same regular expressions (a test compares them with the server's).
 *
 * HOSTILE INPUT BOTH WAYS. An app's places come from files other people wrote, and a text comes from anybody who may
 * write in the project. Nothing here trusts a shape: every function takes `unknown` and answers a closed value.
 */

/** A place: `p1~kind~field~field`. Only letters that pass unchanged through a query, a fragment and a path step. */
export const PLACE_RE = /^p1~[a-z]{1,24}(~[A-Za-z0-9._-]+)*$/;
/** A group key: the app's own (a cell, a sheet, a page), fixed when the thread is made. The app escapes or hashes an id with other characters. */
export const GROUP_RE = /^[A-Za-z0-9._-]{1,128}$/;
/** The app's own id of a note, unique per project and app. The same id sent twice answers the first note. */
export const CLIENT_ID_RE = /^[A-Za-z0-9._-]{8,64}$/;
/** A stored place: a target of a thread, a place in a text. A place is ASCII, so bytes are characters. */
export const PLACE_MAX_BYTES = 1500;
/** The whole `#place=...` fragment of an address. */
export const LINK_PLACE_MAX = 512;
/** That cap counts the six characters of `place=`, so the place inside a link is at most this long. */
export const LINK_PLACE_VALUE_MAX = LINK_PLACE_MAX - 'place='.length;
/** Characters of a text after cleaning, the places in it counted as written. */
export const TEXT_MAX = 2000;
/** Places in one text. */
export const TEXT_PLACES_MAX = 16;
/** Targets of one thread. */
export const TARGETS_MAX = 16;
/** The limits as `discussion.info` answers them and as the server enforces them. */
export const LIMITS = Object.freeze({
  text: TEXT_MAX, targets: TARGETS_MAX, places: TEXT_PLACES_MAX, placeBytes: PLACE_MAX_BYTES, groupBytes: 128, groups: 1000,
  threads: 400, notes: 200, project: 20000, sendsPerMinute: 20, moveThreads: 5000, moveNotes: 50000, moveRows: 200,
});
/** One line of plain text a chip shows for a place. */
export const CHIP_NAME_MAX = 120;

/** A place the host would store. */
export function isPlace(s) {
  return typeof s === 'string' && s.length <= PLACE_MAX_BYTES && PLACE_RE.test(s);
}

/** A place that also fits an address. A longer one has no link: it is refused in words, never cut. */
export function isLinkPlace(s) {
  return isPlace(s) && s.length <= LINK_PLACE_VALUE_MAX;
}

export function isGroup(s) {
  return typeof s === 'string' && GROUP_RE.test(s);
}

export function isClientId(s) {
  return typeof s === 'string' && CLIENT_ID_RE.test(s);
}

/** The kind of a place (`part`, `cell`, `page`), or null. */
export function placeKind(s) {
  return isPlace(s) ? s.split('~')[1] : null;
}

/** The fields after the kind, or null. What they mean is the app's. */
export function placeFields(s) {
  return isPlace(s) ? s.split('~').slice(2) : null;
}

/** A place from a kind and fields, or null when the result is not one. Never repaired. */
export function makePlace(kind, fields) {
  if (typeof kind !== 'string' || (fields != null && !Array.isArray(fields))) return null;
  const list = fields || [];
  // a field with `~` in it would quietly become two fields
  if (!list.every((f) => typeof f === 'string' && /^[A-Za-z0-9._-]+$/.test(f))) return null;
  const place = ['p1', kind, ...list].join('~');
  return isPlace(place) ? place : null;
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

/**
 * Bytes as one field (base64url without padding: only letters of `field`). It is for apps with no escape of their
 * own: an app that has one keeps to it for everything, a quote too, because the two can clash.
 */
export function b64urlField(bytes) {
  if (!(bytes instanceof Uint8Array)) return null;
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i];
    const b = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const c = i + 2 < bytes.length ? bytes[i + 2] : 0;
    out += B64[a >> 2] + B64[((a & 3) << 4) | (b >> 4)];
    if (i + 1 < bytes.length) out += B64[((b & 15) << 2) | (c >> 6)];
    if (i + 2 < bytes.length) out += B64[c & 63];
  }
  return out;
}

/** The bytes of a field written by `b64urlField`, or null. */
export function bytesOfField(s) {
  if (typeof s !== 'string' || !/^[A-Za-z0-9_-]*$/.test(s) || s.length % 4 === 1) return null;
  const out = new Uint8Array(Math.floor((s.length * 3) / 4));
  let n = 0;
  for (let i = 0; i < s.length; i += 4) {
    const v = [0, 1, 2, 3].map((k) => (i + k < s.length ? B64.indexOf(s[i + k]) : 0));
    const left = s.length - i;
    out[n++] = (v[0] << 2) | (v[1] >> 4);
    if (left > 2) out[n++] = ((v[1] & 15) << 4) | (v[2] >> 2);
    if (left > 3) out[n++] = ((v[2] & 3) << 6) | v[3];
  }
  return out;
}

/**
 * A text as it is counted and sent: a string, line ends as `\n`, no control character but the line end, a tab as a
 * space, no more than two line ends in a row, nothing but words at either end. Anything that is not a string is ''.
 * Direction marks stay: they are letters of some languages, and the parts isolate every text they draw
 * (`unicode-bidi: isolate` in css.js), so an override cannot turn the words beside it.
 */
export function cleanText(s) {
  if (typeof s !== 'string') return '';
  return s
    .replace(/\r\n?/g, '\n')
    .replace(/\t/g, ' ')
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029]/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** `[place]` in a text, and `@handle` at the start or after something that is not part of a word or an address. */
const TOKEN_RE = /\[(p1~[a-z]{1,24}(?:~[A-Za-z0-9._-]+)*)\]|(^|[^A-Za-z0-9_@./-])@([A-Za-z0-9][A-Za-z0-9_-]{0,63})/g;

/**
 * A text cut into what may be drawn from it. Nothing else exists: an address is words, markup is words.
 * A mention here is only a CANDIDATE (`@word`): whether it names a reader is the server's answer, so a part
 * draws it as a mention only when the note says it was resolved, and as words otherwise.
 */
export function piecesOf(text) {
  const src = typeof text === 'string' ? text : '';
  const out = [];
  let words = '';
  let last = 0;
  const flush = () => {
    if (words) out.push({ type: 'text', text: words });
    words = '';
  };
  TOKEN_RE.lastIndex = 0;
  for (let m = TOKEN_RE.exec(src); m; m = TOKEN_RE.exec(src)) {
    words += src.slice(last, m.index);
    if (m[1] !== undefined) {
      if (m[1].length <= PLACE_MAX_BYTES) {
        flush();
        out.push({ type: 'place', place: m[1] });
      } else words += m[0];
    } else {
      words += m[2];
      flush();
      out.push({ type: 'mention', handle: m[3] });
    }
    last = m.index + m[0].length;
  }
  words += src.slice(last);
  flush();
  return out;
}

/** The text a list of pieces stands for. `textOf(piecesOf(t)) === t` for every string. */
export function textOf(pieces) {
  if (!Array.isArray(pieces)) return '';
  let out = '';
  for (const p of pieces) {
    if (!p || typeof p !== 'object') continue;
    if (p.type === 'text' && typeof p.text === 'string') out += p.text;
    else if (p.type === 'place' && isPlace(p.place)) out += `[${p.place}]`;
    else if (p.type === 'mention' && typeof p.handle === 'string') out += `@${p.handle}`;
  }
  return out;
}

/** The places written in a text, in order, as the server lists them in a note. */
export function placesIn(text) {
  return piecesOf(text).filter((p) => p.type === 'place').map((p) => p.place);
}

/**
 * The place a pasted address names, or null. Only the fragment is read (`#place=<place>`, the portal's own link
 * form), never the host or the path: which project and which app is the frame's, never an address's. The app
 * checks the place again when it opens one, and a place of another project is simply not found there.
 */
export function placeOfAddress(s) {
  if (typeof s !== 'string' || s.length > 1024 || !/^https?:\/\/[^\s#]+#place=/.test(s)) return null;
  const frag = s.slice(s.indexOf('#') + 1);
  if (frag.length > LINK_PLACE_MAX) return null;
  const place = frag.slice('place='.length);
  return isLinkPlace(place) ? place : null;
}

/**
 * An id as it may stand in a `data-` attribute (a note, a thread), or null. Ids are the host's or the app's, so
 * hostile like everything else: an attribute is inert, but an app that selects by it must not meet a surprise.
 */
export function idAttr(v) {
  return typeof v === 'string' && /^[A-Za-z0-9._:-]{1,128}$/.test(v) ? v : null;
}

/** A time as ISO text for a `datetime` attribute, or null when it is not a time. */
export function isoOf(v) {
  const d = new Date(typeof v === 'string' || typeof v === 'number' ? v : NaN);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

/**
 * The first words of a text on one line, for a title or a row. A place is never shown as its address: it reads as
 * the label `labelOf(place)` answers (the words of its chip; chip.js `wordsOf` asks the app for them). Without a
 * label a place is left out, and the rest can read as broken text ("Is within its limit, and what about ?"), so
 * give one wherever a person reads the result.
 */
export function firstWords(text, max = 80, labelOf) {
  const label = (place) => {
    const l = typeof labelOf === 'function' ? labelOf(place) : '';
    return typeof l === 'string' && l.trim() ? l : ' ';
  };
  const words = piecesOf(text)
    .map((p) => (p.type === 'text' ? p.text : p.type === 'mention' ? `@${p.handle}` : label(p.place)))
    .join('')
    .replace(/\s+/g, ' ')
    .trim();
  const chars = Array.from(words);
  return chars.length <= max ? words : `${chars.slice(0, max - 1).join('').trimEnd()}\u2026`;
}

/**
 * The first sentence of words that are already on one line, a full stop left off: the title of a thread
 * ("Connector change for rev C"). Words without a sentence end stay whole.
 */
export function firstSentence(words) {
  const w = typeof words === 'string' ? words : '';
  const m = /^.{3,}?[.!?](?=\s|$)/u.exec(w);
  return m ? m[0].replace(/\.$/, '') : w;
}

/**
 * How much room to add under the last note so that a thread opened at its newest note does not begin with the tail
 * of a note cut by the top edge (a lone reaction pill under the head). `rows` are the
 * notes as `{ top, bottom }` inside the scrolled content, `top` is the edge. A tail of at most `tail` pixels is
 * pushed out, in steps of 8 (css.js has one rule a step: no style is ever set from code); a note that shows more
 * than that is simply a note read from its middle, and gets no room.
 */
export function tailGap(rows, top, tail = 48) {
  for (const r of Array.isArray(rows) ? rows : []) {
    if (!r || !(r.top < top && r.bottom > top)) continue;
    const seen = r.bottom - top;
    return seen <= tail ? Math.min(Math.ceil(tail / 8), Math.ceil(seen / 8)) : 0;
  }
  return 0;
}
