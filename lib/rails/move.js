/**
 * The move of an editor's comments out of the document into the project's discussion (TEAM-CHAT unit E0,
 * 2026-12-15; PLAN-editors "The move", CONTRACT-discussions 2.6).
 *
 * WHAT HAPPENS. The project's owner presses once. The host shows its own confirmation. The comments of the document
 * (`cthreads`, `cmsgs`) are handed to the host in bulk under THEIR OWN IDS, the host switches the project to Chat,
 * and the document gets one mark, `meta.movedTo`. The old maps stay where they are, frozen, read by nobody.
 *
 * WHY THE IDS. The host keeps every id an app gave. A row that is there already is skipped, so every step can be
 * sent again after a fault, a second window that moves the same document writes nothing twice, and a window that
 * was open during the move can send what it wrote meanwhile by the same ids without doubling anything.
 *
 * WHO WROTE WHAT: A NAME, NEVER AN ACCOUNT (lead, E0 r2, 2026-12-15). Each row carries only the NAME the document
 * recorded, and every moved note shows in Chat as "From the file: <name>", the same as Writer's. The document's
 * records are written by anybody who can edit it: an account id taken from them would let an editor plant a note
 * that Chat then shows as another reader's own message (the host takes `by.id` as the sender for anybody who reads
 * the project, CONTRACT 2.6). So no `by.id` leaves this file. The account id in a record is read for one thing
 * only, inside this window: which of the person's own notes the once-only offer may send for them (`newerOf`).
 *
 * TOO LONG IS CUT, NEVER LEFT BEHIND (r2, review F1). The kit's composer has no cap and the host refuses a note above
 * `LIMITS.text`. A refused thread would sit in the frozen maps, which nobody reads, so a long note is cut to the
 * limit with a trailing "…" instead.
 *
 * THE MARK IS THE DOCUMENT'S WORD THAT ITS COMMENTS ARE ELSEWHERE. Every window that has the document open sees it
 * arrive (it is part of the live document), stops writing comments into the document, and asks the host again.
 *
 * THE ONCE-ONLY OFFER. A window that was open while the move ran, or that wrote while it was offline, may hold
 * comments of its own person that never reached Chat. `offerNewer` finds them, asks the person once (and remembers
 * that it asked, per move), and sends them under their own ids. What reached Chat is the HOST's word (`origins`),
 * never a clock (r2, review F3): a note's time is the writer's clock and the move's is the mover's, so a window that
 * ran behind, or wrote offline, would otherwise keep its notes in the frozen file for good.
 *
 * WHAT THE OFFER SENDS: THE FILE'S WORDS, SHOWN FIRST, UNDER "From the file" (E0 r2 follow-up, 2026-12-16). The
 * account id in a record is the word of whoever wrote the record, and anybody who can edit the document can write
 * one naming another reader. Before this, that reader's window asked "You wrote 1 comment here. Send it to Chat?"
 * without the words, and a yes posted them as the reader's own message. Now the question shows every note it would
 * send, exactly as it would be sent, and each one goes as "From the file: <name>" followed by the file's words (the
 * same fixed English line as every moved note and Writer's import), with every `@` quieted so nothing in the file
 * mentions anybody in the reader's name. A reader who presses Send posts a labelled quote of the file, never words
 * that read as their own. `askNewer` refuses to ask (answers no) when it has no words to show.
 *
 * ONE PROJECT, SEVERAL DOCUMENTS (r2, review F4). A project's home is the project's, not the document's. When the
 * host answers that the project is in Chat already while THIS document's comments are not there, the move writes no
 * mark: that would freeze comments nobody moved. It answers `moved_elsewhere`, and the comments stay in the file.
 */
import { LIMITS, cleanText, el, fmt, isClientId, isGroup, isPlace } from '../chat/index.js';
import { sayCount } from './texts.js';

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ROWS_PER_CALL = 200;
const BYTES_PER_CALL = 700000;
/** How many threads the once-only offer asks the host about, at most (one `origins` read each). */
const CHECKS_MAX = 200;

/** A note's words as the host takes them: cleaned, trimmed, and cut to `LIMITS.text` with a trailing "…". */
export function noteText(raw) {
  const text = typeof raw === 'string' ? cleanText(raw).trim() : '';
  const chars = Array.from(text);
  return chars.length > LIMITS.text ? `${chars.slice(0, LIMITS.text - 1).join('').trimEnd()}…` : text;
}

/** The line an offered note is sent under: fixed English, the same as the host's line for a moved note and Writer's. */
const FROM_FILE = 'From the file: ';

/**
 * A note of the file as the once-only offer sends it: "From the file: <name>", a new line, the file's words; every
 * `@` turned into the full-width sign so it mentions nobody; cut to `LIMITS.text` like every note.
 */
export function fromFileText(name, raw) {
  const who = (typeof name === 'string' ? cleanText(name).replace(/\n/g, ' ').trim().slice(0, 80) : '') || '?';
  const words = typeof raw === 'string' ? cleanText(raw).trim() : '';
  return noteText(`${FROM_FILE}${who}\n${words}`.replace(/@/g, '\uFF20'));
}

/** A document id as an id the host takes: the same text when it fits, else the same text with other signs as `_`. */
export function moveId(id) {
  const s = String(id == null ? '' : id);
  if (isClientId(s)) return s;
  const t = s.replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 64);
  return t.length >= 8 ? t : `${t}________`.slice(0, 8);
}

const each = (map, fn) => {
  if (map && typeof map.forEach === 'function') map.forEach((v, k) => fn(v, k));
};
const nameOf = (by) => {
  const n = isObj(by) && typeof by.name === 'string' ? cleanText(by.name).trim().slice(0, 80) : '';
  return n || '?';
};
const isAgent = (by) => isObj(by) && (by.agent === true || (typeof by.id === 'string' && /^agent[:_-]/i.test(by.id)));

/**
 * The document's comments as rows of `discussion.move { step: 'rows' }`. `placeOf(record)` is the app's: the place
 * and group of an old thread record, or null when it has none (it then stays in the document, counted in `left`).
 */
export function readFileComments(maps, opts) {
  const o = isObj(opts) ? opts : {};
  const m = isObj(maps) ? maps : {};
  const byThread = new Map();
  each(m.cmsgs, (msg, key) => {
    if (!isObj(msg) || typeof msg.threadId !== 'string') return;
    const text = noteText(msg.text);
    if (!text) return;
    const list = byThread.get(msg.threadId) || [];
    list.push({ raw: msg, id: moveId(msg.id || key), text, at: Number.isFinite(msg.ts) ? msg.ts : 0 });
    byThread.set(msg.threadId, list);
  });
  const threads = [];
  const left = [];
  let notes = 0;
  each(m.cthreads, (th, key) => {
    if (!isObj(th)) return;
    const id = String(th.id || key);
    let where = null;
    try {
      where = typeof o.placeOf === 'function' ? o.placeOf(th) : null;
    } catch {
      where = null;
    }
    if (!isObj(where) || !isGroup(where.grp) || !isPlace(where.place)) {
      left.push({ id, why: 'no_place' });
      return;
    }
    const msgs = (byThread.get(id) || []).sort((a, b) => a.at - b.at);
    if (!msgs.length) {
      // A pin nobody wrote under: Chat has no thread without a first note.
      left.push({ id, why: 'empty' });
      return;
    }
    notes += msgs.length;
    threads.push({
      id: moveId(id),
      grp: where.grp,
      targets: [where.place],
      done: th.resolved === true,
      ts: Number.isFinite(th.ts) ? th.ts : msgs[0].at,
      // A name only (see the top of the file). The account ids stay beside the row, for `newerOf`, and never leave.
      notes: msgs.map((x) => ({ id: x.id, by: { name: nameOf(x.raw.by) }, at: x.at, text: x.text, ...(isAgent(x.raw.by) ? { byAgent: true } : {}) })),
      authors: msgs.map((x) => (isObj(x.raw.by) && typeof x.raw.by.id === 'string' && UUID.test(x.raw.by.id) ? x.raw.by.id.toLowerCase() : null)),
    });
  });
  threads.sort((a, b) => a.ts - b.ts);
  return { threads, notes, left };
}

/** The row as the host takes it (without this file's own working fields). */
const rowOf = (t) => ({ id: t.id, grp: t.grp, targets: t.targets, done: t.done, notes: t.notes });

/** `meta.movedTo` of a document, or null. Anything that is not the mark's shape is no mark. */
export function movedMark(meta) {
  let v = null;
  try {
    v = meta && typeof meta.get === 'function' ? meta.get('movedTo') : null;
  } catch {
    v = null;
  }
  if (!isObj(v) || v.v !== 1 || !Number.isFinite(v.at)) return null;
  return { v: 1, at: v.at, from: Number.isFinite(v.from) ? v.from : v.at, by: typeof v.by === 'string' ? v.by : '', moveId: typeof v.moveId === 'string' ? v.moveId : '' };
}

function writeMark(o, mark) {
  const set = () => o.meta.set('movedTo', mark);
  if (o.ydoc && typeof o.ydoc.transact === 'function') o.ydoc.transact(set, 'ckit');
  else set();
}

/**
 * Move the document's comments. Call it from the owner's press (the host's confirmation needs one). Answers what was
 * written, skipped and refused, or `{ ok: false, code }` and then NOTHING was changed in the document: a move that
 * stopped half way can simply be pressed again.
 */
export async function moveToChat(opts) {
  const o = isObj(opts) ? opts : {};
  const source = o.source;
  const now = typeof o.now === 'function' ? o.now : () => Date.now();
  const call = async (a) => {
    try {
      const r = await source.move(a);
      return isObj(r) ? r : { ok: false, code: 'not_available' };
    } catch {
      return { ok: false, code: 'not_available' };
    }
  };
  if (!source || typeof source.move !== 'function' || !o.meta || typeof o.meta.set !== 'function') return { ok: false, code: 'not_available' };
  const read = readFileComments(o.maps, { placeOf: o.placeOf });
  if (read.threads.length > LIMITS.moveThreads || read.notes > LIMITS.moveNotes) return { ok: false, code: 'too_many' };
  const from = now();
  const begun = await call({ step: 'begin', threads: read.threads.length, notes: read.notes });
  if (begun.ok !== true) return { ok: false, code: typeof begun.code === 'string' ? begun.code : 'not_available' };
  const by = typeof o.by === 'string' ? o.by : '';
  if (typeof begun.moveId !== 'string' || !begun.moveId) {
    if (begun.home === 'chat') {
      // The PROJECT is in Chat already. The mark is only this document's when its comments are there too: another
      // window moved this same document (its first thread is known to the host), or it has nothing to move. Any
      // other answer means another document of the project was moved (review F4): no mark, the comments stay.
      const ours = !read.threads.length || (await knownThread(source, read.threads[0].id));
      if (!ours) return { ok: false, code: 'moved_elsewhere' };
      if (!movedMark(o.meta)) writeMark(o, { v: 1, at: now(), from, by, moveId: '' });
      return { ok: true, written: { threads: 0, notes: 0 }, skipped: { threads: 0, notes: 0 }, refused: [], left: read.left, already: true };
    }
    return { ok: false, code: 'dismissed', decided: typeof begun.decided === 'string' ? begun.decided : 'dismissed' };
  }
  const total = read.threads.length;
  const sum = { written: { threads: 0, notes: 0 }, skipped: { threads: 0, notes: 0 }, refused: [] };
  let done = 0;
  let chunk = [];
  let bytes = 0;
  const send = async () => {
    if (!chunk.length) return null;
    const a = await call({ step: 'rows', moveId: begun.moveId, threads: chunk });
    if (a.ok !== true) return a;
    for (const k of ['written', 'skipped']) {
      if (isObj(a[k])) {
        sum[k].threads += Number.isInteger(a[k].threads) ? a[k].threads : 0;
        sum[k].notes += Number.isInteger(a[k].notes) ? a[k].notes : 0;
      }
    }
    if (Array.isArray(a.refused)) for (const r of a.refused) if (isObj(r) && typeof r.id === 'string') sum.refused.push({ id: r.id, code: typeof r.code === 'string' ? r.code : 'not_available' });
    done += chunk.length;
    chunk = [];
    bytes = 0;
    if (typeof o.onProgress === 'function') o.onProgress(done, total);
    return null;
  };
  for (const t of read.threads) {
    const row = rowOf(t);
    const size = JSON.stringify(row).length * 2;
    if (chunk.length >= ROWS_PER_CALL || (chunk.length && bytes + size > BYTES_PER_CALL)) {
      const bad = await send();
      if (bad) return { ok: false, code: typeof bad.code === 'string' ? bad.code : 'not_available' };
    }
    chunk.push(row);
    bytes += size;
  }
  const bad = await send();
  if (bad) return { ok: false, code: typeof bad.code === 'string' ? bad.code : 'not_available' };
  const end = await call({ step: 'end', moveId: begun.moveId });
  if (end.ok !== true) return { ok: false, code: typeof end.code === 'string' ? end.code : 'not_available' };
  writeMark(o, { v: 1, at: now(), from, by, moveId: begun.moveId });
  return { ok: true, ...sum, left: read.left };
}

/** Does the host hold a thread under this app's own id. Only a yes is a yes. */
async function knownThread(source, id) {
  if (!source || typeof source.origins !== 'function') return false;
  try {
    const a = await source.origins({ origin: id });
    return isObj(a) && a.ok === true;
  } catch {
    return false;
  }
}

/**
 * What THIS person wrote into the document that MAY not be in Chat: whole threads they began, and their replies in
 * threads somebody else began. Only their own: a window can only send as the person who is signed in, and everybody
 * else's window does the same. No clock decides (see the top of the file); the host's `origins` does, in
 * `offerNewer`. Pure: nothing is asked here.
 */
export function newerOf(maps, meta, meId, placeOf) {
  const mark = movedMark(meta);
  if (!mark || typeof meId !== 'string' || !meId) return { threads: [], replies: [], count: 0 };
  const me = meId.toLowerCase();
  const read = readFileComments(maps, { placeOf });
  const threads = [];
  const replies = [];
  for (const t of read.threads) {
    const mineAt = (i) => t.authors[i] === me;
    if (mineAt(0)) {
      threads.push({ ...t, notes: t.notes.filter((_, i) => mineAt(i)), authors: t.authors.filter((_, i) => mineAt(i)) });
      continue;
    }
    t.notes.forEach((n, i) => {
      if (mineAt(i)) replies.push({ thread: t.id, note: n });
    });
  }
  return { threads, replies, count: threads.reduce((s, t) => s + t.notes.length, 0) + replies.length };
}

/** A short, stable print of the candidates, so a window that found nothing to send does not ask the host again. */
function printOf(found) {
  const ids = [...found.threads.flatMap((t) => t.notes.map((n) => `${t.id}/${n.id}`)), ...found.replies.map((r) => `${r.thread}/${r.note.id}`)].sort();
  let h = 2166136261;
  for (const ch of ids.join('|')) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0;
  return `${ids.length}.${h.toString(36)}`;
}

/**
 * The candidates the host does not hold: one `origins` read per thread (at most CHECKS_MAX). A thread the host does
 * not know (`not_found`) is sent whole when this person began it; a reply in a thread the host does not know cannot
 * be sent and is left. Any other answer is "cannot tell": that thread is left this time, and `complete` is false.
 */
async function unsentOf(source, found) {
  const out = { threads: [], replies: [], count: 0, complete: true };
  if (!source || typeof source.origins !== 'function') return { ...out, complete: false };
  const byThread = new Map();
  for (const t of found.threads) byThread.set(t.id, { began: t, notes: t.notes.slice() });
  for (const r of found.replies) {
    const e = byThread.get(r.thread) || { began: null, notes: [] };
    e.notes.push(r.note);
    byThread.set(r.thread, e);
  }
  let checks = 0;
  for (const [id, e] of byThread) {
    if (checks >= CHECKS_MAX) {
      out.complete = false;
      break;
    }
    checks += 1;
    let a;
    try {
      a = await source.origins({ origin: id });
    } catch {
      a = null;
    }
    if (isObj(a) && a.ok === true) {
      const known = new Set([...(Array.isArray(a.origins) ? a.origins : []), ...(Array.isArray(a.removed) ? a.removed : [])]);
      for (const n of e.notes) if (!known.has(n.id)) out.replies.push({ thread: id, note: n });
    } else if (isObj(a) && a.code === 'not_found') {
      if (e.began) out.threads.push({ ...e.began, notes: e.notes });
    } else {
      out.complete = false;
      if (isObj(a) && a.code === 'rate_limited') break;
    }
  }
  out.count = out.threads.reduce((s, t) => s + t.notes.length, 0) + out.replies.length;
  return out;
}

/** The words of the offer being asked right now, for `askNewer` when the app's `ask` passes the count only. */
let asking = null;

/**
 * The once-only offer. `store` is the app's own small store (`get`, `set`; for example over `host.kv`), `ask(count,
 * words)` the app's question to the person, which MUST show `words` (each note exactly as it would be sent). Asked at most once per move and person, whatever the answer. A window that
 * looked and found everything in Chat remembers what it looked at, and looks again only when the document holds a
 * note of this person it has not looked at (an offline window that comes back).
 */
export async function offerNewer(opts) {
  const o = isObj(opts) ? opts : {};
  const mark = movedMark(o.meta);
  if (!mark || !o.source || typeof o.meId !== 'string') return { offered: 0, sent: 0 };
  const found = newerOf(o.maps, o.meta, o.meId, o.placeOf);
  if (!found.count) return { offered: 0, sent: 0 };
  const key = `rails.newer.${mark.moveId || mark.at}.${o.meId}`;
  const print = printOf(found);
  try {
    if (o.store && (await o.store.get(key))) return { offered: 0, sent: 0 };
    if (o.store && (await o.store.get(`${key}.seen`)) === print) return { offered: 0, sent: 0 };
  } catch {
    return { offered: 0, sent: 0 }; // cannot remember that it asked: do not ask, rather than ask every time
  }
  const fresh = await unsentOf(o.source, found);
  if (!fresh.count) {
    try {
      if (o.store && fresh.complete) await o.store.set(`${key}.seen`, print);
    } catch {
      /* it looks again next time */
    }
    return { offered: 0, sent: 0 };
  }
  try {
    if (o.store) await o.store.set(key, '1');
  } catch {
    return { offered: 0, sent: 0 };
  }
  // What is shown is what is sent: the same strings, in the same order (see the top of the file).
  const said = (n) => fromFileText(n.by && n.by.name, n.text);
  const words = [...fresh.threads.flatMap((t) => t.notes.map(said)), ...fresh.replies.map((r) => said(r.note))];
  let yes = false;
  asking = words;
  try {
    yes = typeof o.ask === 'function' ? (await o.ask(fresh.count, words.slice())) === true : false;
  } catch {
    yes = false;
  } finally {
    asking = null;
  }
  if (!yes) return { offered: fresh.count, sent: 0 };
  let sent = 0;
  const ok = (a) => isObj(a) && a.ok === true;
  for (const t of fresh.threads) {
    const [first, ...rest] = t.notes;
    const a = await o.source.add({ grp: t.grp, targets: t.targets, text: said(first), clientId: first.id, threadId: t.id });
    if (!ok(a)) continue;
    sent += 1;
    for (const n of rest) if (ok(await o.source.answer({ origin: t.id, text: said(n), clientId: n.id }))) sent += 1;
  }
  for (const r of fresh.replies) if (ok(await o.source.answer({ origin: r.thread, text: said(r.note), clientId: r.note.id }))) sent += 1;
  return { offered: fresh.count, sent };
}

/**
 * The question of the once-only offer, as a small bar at the bottom of the app's own document: one sentence, every
 * note it would send exactly as it would be sent, and two buttons. Answers true for "Send", false for "Discard" or
 * when the bar cannot be drawn. With no words to show (none given and no offer being asked) it asks nothing and
 * answers false: a yes to words the person never saw is the hole this bar closes. A frame cannot use the browser's
 * own confirm (the sandbox has no modals), and the question is not the host's to ask.
 */
export function askNewer(doc, texts, count, words) {
  const list = (Array.isArray(words) ? words : asking || []).filter((w) => typeof w === 'string' && w);
  if (!list.length) return Promise.resolve(false);
  return new Promise((done) => {
    try {
      const d = doc || globalThis.document;
      const end = (yes) => {
        bar.remove();
        done(yes);
      };
      const bar = el(
        'div',
        { doc: d, class: 'rr-ask rc', role: 'group' },
        el('span', { doc: d, class: 'rr-ask-words' }, sayCount(texts, 'rail.newer', count)),
        el('ul', { doc: d, class: 'rr-ask-notes' }, ...list.map((w) => el('li', { doc: d, class: 'rr-ask-note' }, w))),
        el('button', { doc: d, type: 'button', class: 'rc-btn', 'data-act': 'send', on: { click: () => end(true) } }, fmt(texts, 'composer.send')),
        el('button', { doc: d, type: 'button', class: 'rc-btn', 'data-act': 'discard', on: { click: () => end(false) } }, fmt(texts, 'message.discard')),
      );
      d.body.appendChild(bar);
    } catch {
      done(false);
    }
  });
}
