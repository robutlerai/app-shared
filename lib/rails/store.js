/**
 * The rail's store: a project's discussion in the shape an editor already works with (TEAM-CHAT unit E0,
 * 2026-12-15; PLAN-editors "What is common", item 6).
 *
 * WHY. Every editor on the shared kit reads comments as records `{ id, resolved, by, ts, nodeId }` in a map and
 * replies as `{ id, threadId, by, text, ts }` in a second one. When a project's comments live in Chat, the same
 * editor code should keep reading the same shape. `railStore` answers that shape from `host.discussion.*` (through
 * the chat parts' `ChatSource`), keeps it fresh from the watch, and turns the editor's four writes into calls.
 *
 * THE AUTHOR IS NEVER AN ARGUMENT. No call here takes who wrote a note: the host stamps the signed-in person.
 *
 * A FAILED READ IS NEVER "NO COMMENTS". `state()` says `ok` only after a read answered. An editor that removes
 * anchors for threads it cannot find (Notes does) must wait for `ok`; `threads()` after a failure holds what the
 * last good read held, and `state()` is then `stale`, or `failed` when there never was one.
 *
 * READING MARKS NOTHING. The list comes from `discussion.open` and `discussion.list`, which mark nothing read.
 * Only `load(threadId)`, which an editor calls when a person opens a thread, reads the notes (and so marks it read).
 *
 * THE LIVE LIST IS SMALL, THE WHOLE LIST IS ASKED FOR (r2, Writer's ask F7). The live list holds every open thread
 * and the newest done ones, and is redrawn on every push. A caller that needs EVERY done thread (Writer's "Download
 * as Word with comments") asks `readAll({ done: true })`, which walks the pages and says whether it saw them all
 * (`complete`): never a silent cut.
 *
 * A REFUSAL IS SAID, NOT HIDDEN (r2, Writer's ask F8). `load` answers the notes it has, as the kit needs; a caller
 * that must honour the host's `retryAfterMs` asks `loadAnswer`, which answers the refusal itself. `onError` gets the
 * thread id as its second argument for every call about one thread.
 *
 * ONE APP, SEVERAL DOCUMENTS IN ONE PROJECT (r2, review F4). A discussion is per project and app; a project can hold
 * two documents of the same app. `keep(grp)` is the app's word on which groups are this document's: threads of other
 * groups are never in this store, so one document's pins never show on another.
 */
import { frameSource, isClientId, isGroup, isPlace, isRefusal, newClientId } from '../chat/index.js';
import { railTexts } from './texts.js';

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const refusal = (code) => ({ ok: false, code });
const safe = async (fn) => {
  try {
    const a = await fn();
    return isObj(a) && (a.ok === true || isRefusal(a)) ? a : refusal('not_available');
  } catch {
    return refusal('not_available');
  }
};

/** A stable colour for a person, from their id. Made here from a number, never taken from data. */
export function colorOf(id) {
  let h = 0;
  for (const ch of String(id == null ? '' : id).slice(0, 200)) h = (h * 31 + ch.codePointAt(0)) % 360;
  return `hsl(${h} 55% 45%)`;
}

const byOf = (author) => {
  const a = isObj(author) ? author : {};
  const id = typeof a.id === 'string' ? a.id : null;
  const name = typeof a.name === 'string' ? a.name.slice(0, 120) : '';
  return { id, name, color: colorOf(id || name), avatar: null, agent: a.kind === 'agent', file: a.kind === 'file' };
};
const msOf = (iso) => {
  const t = Date.parse(typeof iso === 'string' ? iso : '');
  return Number.isFinite(t) ? t : 0;
};

/** A thread of the discussion as the kit's record. */
export function recordOf(thread) {
  const t = isObj(thread) ? thread : {};
  const first = isObj(t.first) ? t.first : {};
  const places = Array.isArray(t.targets) ? t.targets.map((x) => (isObj(x) ? x.place : null)).filter(isPlace) : [];
  return {
    id: String(t.id),
    rail: true,
    grp: typeof t.grp === 'string' ? t.grp : '',
    place: places[0] || '',
    places,
    resolved: t.done === true,
    by: byOf(first.by),
    ts: msOf(first.at),
    count: Number.isInteger(t.notes) ? t.notes : 1,
    unread: Number.isInteger(t.unread) ? t.unread : 0,
    text: typeof first.text === 'string' ? first.text : '',
    mine: first.mine === true,
    origin: typeof t.origin === 'string' ? t.origin : null,
    thread: t,
  };
}

/** A note as the kit's reply record. */
export function msgOf(note, threadId) {
  const n = isObj(note) ? note : {};
  return { id: String(n.id), threadId: String(threadId), by: byOf(n.by), text: typeof n.text === 'string' ? n.text : '', ts: msOf(n.at), reactions: {}, mine: n.mine === true, note: n };
}

const MAX_PAGES = 40;
const RELOAD_GAP_MS = 2500;

/** A refusal as a caller may read it: the code, and the host's wait when it gave one. */
const refusalOf = (a) => ({ ok: false, code: isObj(a) && typeof a.code === 'string' ? a.code : 'not_available', ...(isObj(a) && Number.isFinite(a.retryAfterMs) && a.retryAfterMs >= 0 ? { retryAfterMs: a.retryAfterMs } : {}) });

export function railStore(source, opts) {
  const o = isObj(opts) ? opts : {};
  let groups = o.groups === 'all' || !Array.isArray(o.groups) ? 'all' : o.groups.filter(isGroup).slice(0, 1000);
  const keep = (grp) => {
    if (typeof o.keep !== 'function') return true;
    try {
      return o.keep(grp) === true;
    } catch {
      return false;
    }
  };
  const subs = new Set();
  const threads = new Map(); // id -> record
  const notes = new Map(); // thread id -> RailMsg[] (all notes, after load)
  const drafts = new Map(); // draft id -> { id, grp, place, places, ts }
  const alias = new Map(); // draft id or origin -> thread id
  let state = 'loading';
  let dead = false;
  let unwatch = null;
  let reading = null;
  let again = false;
  let timer = null;
  let last = 0;
  const now = typeof o.now === 'function' ? o.now : () => Date.now();

  const tell = () => {
    for (const fn of Array.from(subs)) {
      try {
        fn();
      } catch {
        /* one listener never stops the others */
      }
    }
  };
  const seen = new Set(); // ids `readAll` answered: `loadAnswer` may read those too
  const failed = (r, threadId) => {
    if (typeof o.onError === 'function') {
      try {
        o.onError(r, typeof threadId === 'string' ? threadId : undefined);
      } catch {
        /* the app's own handler */
      }
    }
  };
  const idOf = (id) => (threads.has(id) ? id : alias.get(id) || id);
  const scope = () => (groups === 'all' ? { all: true } : { groups });

  const put = (thread) => {
    if (!isObj(thread) || typeof thread.id !== 'string') return null;
    const rec = recordOf(thread);
    if (!keep(rec.grp)) return null;
    threads.set(rec.id, rec);
    if (rec.origin) alias.set(rec.origin, rec.id);
    return rec;
  };

  async function readLive() {
    const found = new Map();
    let cursor = null;
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const a = await safe(() => source.open({ ...scope(), limit: 100, ...(cursor ? { cursor } : {}) }));
      if (!a.ok) return a;
      for (const t of Array.isArray(a.threads) ? a.threads : []) if (isObj(t) && typeof t.id === 'string') found.set(t.id, t);
      cursor = typeof a.next === 'string' && a.next ? a.next : null;
      if (!cursor) break;
    }
    // Done threads: the newest page only. An editor shows them on request, and a long history is Chat's to page.
    const d = await safe(() => source.list({ state: 'done', ...scope(), limit: 50 }));
    if (d.ok) for (const t of Array.isArray(d.threads) ? d.threads : []) if (isObj(t) && typeof t.id === 'string' && !found.has(t.id)) found.set(t.id, t);
    return { ok: true, found };
  }

  function reload() {
    if (dead) return Promise.resolve();
    if (reading) {
      again = true;
      return reading;
    }
    reading = (async () => {
      const a = await readLive();
      if (dead) return;
      last = now();
      if (a.ok) {
        threads.clear();
        for (const t of a.found.values()) put(t);
        for (const id of Array.from(notes.keys())) if (!threads.has(id)) notes.delete(id);
        state = 'ok';
      } else {
        // What was read stays. Never an empty list out of a failure.
        state = state === 'ok' || state === 'stale' ? 'stale' : 'failed';
        failed(a);
      }
      tell();
    })().finally(() => {
      reading = null;
      if (again && !dead) {
        again = false;
        soon();
      }
    });
    return reading;
  }

  /** Pushes come in bursts (a move, a busy thread): at most one read every few seconds. */
  function soon() {
    if (dead || timer) return;
    const wait = Math.max(0, RELOAD_GAP_MS - (now() - last));
    timer = setTimeout(() => {
      timer = null;
      reload();
    }, wait);
  }

  function onPush(push) {
    if (dead || !isObj(push)) return;
    if (push.type === 'thread') {
      if (push.change === 'removed' && typeof push.thread === 'string' && threads.delete(push.thread)) {
        notes.delete(push.thread);
        tell();
      }
      if (typeof push.thread === 'string') notes.delete(push.thread);
      soon();
    } else if (push.type === 'resync' || push.type === 'moved') soon();
    else if (push.type === 'access') {
      if (push.mayRead === false) {
        threads.clear();
        notes.clear();
        state = 'failed';
        tell();
      } else soon();
    }
  }

  try {
    unwatch = source.watch(onPush);
  } catch {
    unwatch = null;
  }
  const ready = reload();

  const draftRecord = (d) => ({
    id: d.id, rail: true, draft: true, grp: d.grp, place: d.place, places: d.places, resolved: false,
    by: { id: null, name: '', color: colorOf(d.id), avatar: null, agent: false, file: false }, ts: d.ts, count: 0, unread: 0, text: '', mine: true, origin: d.id, thread: null,
  });

  const api = {
    ready,
    state: () => state,
    threads() {
      const out = Array.from(threads.values()).sort((a, b) => a.ts - b.ts);
      for (const d of drafts.values()) out.push(draftRecord(d));
      return out;
    },
    get(id) {
      if (typeof id !== 'string') return null;
      const d = drafts.get(id);
      if (d) return draftRecord(d);
      return threads.get(idOf(id)) || null;
    },
    msgs(threadId) {
      const id = idOf(threadId);
      const all = notes.get(id);
      if (all) return all.slice();
      const rec = threads.get(id);
      return rec && rec.thread && isObj(rec.thread.first) ? [msgOf(rec.thread.first, id)] : [];
    },
    /**
     * The notes of a thread, or the host's refusal as it came (`code`, and `retryAfterMs` when the host gave one).
     * Newest page first (that is the one that marks the thread read), then earlier ones, 200 notes at most. A thread
     * of the live list or one `readAll` answered; any other id is `not_found` without a call.
     */
    async loadAnswer(threadId) {
      const id = idOf(threadId);
      if (!threads.has(id) && !seen.has(id)) return refusal('not_found');
      const out = [];
      let before = null;
      let bad = null;
      for (let page = 0; page < 4; page += 1) {
        const a = await safe(() => source.thread({ thread: id, limit: 50, ...(before ? { before } : {}) }));
        if (!a.ok) {
          bad = a;
          failed(a, id);
          break;
        }
        if (page === 0 && isObj(a.thread)) put(a.thread);
        out.unshift(...(Array.isArray(a.notes) ? a.notes : []).map((n) => msgOf(n, id)));
        before = typeof a.prev === 'string' && a.prev ? a.prev : null;
        if (!before) break;
      }
      if (out.length) notes.set(id, out);
      tell();
      return bad ? refusalOf(bad) : { ok: true, msgs: out.slice() };
    },
    /** The kit's read: what is loaded after the call, whatever the host answered (`loadAnswer` says the refusal). */
    async load(threadId) {
      const id = idOf(threadId);
      if (!threads.has(id)) return [];
      await api.loadAnswer(id);
      return api.msgs(id);
    },
    /**
     * EVERY thread of the store's groups in one state, page by page (40 pages at most: 2,000 done threads, 4,000
     * open ones). Answers `{ ok: true, threads, complete }`, `complete` false when the cap stopped the walk, or the
     * refusal. Nothing of it enters the live list.
     */
    async readAll(what) {
      const done = isObj(what) && what.done === true;
      const found = new Map();
      let cursor = null;
      let complete = false;
      for (let page = 0; page < MAX_PAGES; page += 1) {
        const q = { ...scope(), ...(done ? { state: 'done', limit: 50 } : { limit: 100 }), ...(cursor ? { cursor } : {}) };
        const a = await safe(() => (done ? source.list(q) : source.open(q)));
        if (!a.ok) {
          failed(a);
          return refusalOf(a);
        }
        for (const t of Array.isArray(a.threads) ? a.threads : []) {
          if (!isObj(t) || typeof t.id !== 'string' || found.has(t.id)) continue;
          const rec = recordOf(t);
          if (!keep(rec.grp) || (done && !rec.resolved)) continue;
          found.set(rec.id, rec);
        }
        cursor = typeof a.next === 'string' && a.next ? a.next : null;
        if (!cursor) {
          complete = true;
          break;
        }
      }
      for (const id of found.keys()) seen.add(id);
      return { ok: true, threads: Array.from(found.values()).sort((a, b) => a.ts - b.ts), complete };
    },
    subscribe(fn) {
      if (typeof fn !== 'function') return () => {};
      subs.add(fn);
      return () => subs.delete(fn);
    },
    begin(a) {
      const x = isObj(a) ? a : {};
      if (!isGroup(x.grp) || !isPlace(x.place) || !keep(x.grp)) return null;
      const places = [x.place, ...(Array.isArray(x.places) ? x.places.filter(isPlace) : [])].filter((p, i, all) => all.indexOf(p) === i).slice(0, 16);
      const id = isClientId(x.id) && !threads.has(x.id) && !alias.has(x.id) ? x.id : newClientId();
      drafts.set(id, { id, grp: x.grp, place: x.place, places, ts: now() });
      tell();
      return id;
    },
    /** Take a draft back (the person closed it without a word). */
    drop(id) {
      if (drafts.delete(id)) tell();
    },
    async say(threadId, text, more) {
      const words = typeof text === 'string' ? text.trim() : '';
      if (!words) return refusal('bad_text');
      const byAgent = isObj(more) && more.byAgent === true ? { byAgent: true } : {};
      const clientId = isObj(more) && isClientId(more.clientId) ? more.clientId : newClientId();
      const d = drafts.get(threadId);
      let a;
      if (d) {
        a = await safe(() => source.add({ grp: d.grp, targets: d.places, text: words, clientId, threadId: d.id, ...byAgent }));
        if (a.ok && isObj(a.thread)) {
          drafts.delete(d.id);
          alias.set(d.id, a.thread.id);
        }
      } else {
        const id = idOf(threadId);
        a = await safe(() => source.answer({ thread: id, text: words, clientId, ...byAgent }));
      }
      if (a.ok && isObj(a.thread)) {
        put(a.thread);
        notes.delete(a.thread.id);
      } else if (!a.ok) failed(a, threadId);
      tell();
      return a;
    },
    async setResolved(threadId, done) {
      const a = await safe(() => source.setDone({ thread: idOf(threadId), done: done === true }));
      if (a.ok && isObj(a.thread)) put(a.thread);
      else if (!a.ok) failed(a, threadId);
      tell();
      return a;
    },
    async remove(threadId, noteId) {
      if (drafts.has(threadId)) {
        api.drop(threadId);
        return { ok: true, removed: 'thread' };
      }
      const id = idOf(threadId);
      const a = await safe(() => source.remove({ thread: id, ...(typeof noteId === 'string' ? { note: noteId } : {}) }));
      if (a.ok) {
        notes.delete(id);
        if (a.removed === 'thread') threads.delete(id);
        else soon();
      } else failed(a, threadId);
      tell();
      return a;
    },
    async setPlace(threadId, place, ord) {
      if (!isPlace(place)) return refusal('bad_place');
      const d = drafts.get(threadId);
      if (d) {
        d.place = place;
        d.places = [place, ...d.places.slice(1)];
        tell();
        return { ok: true };
      }
      const a = await safe(() => source.setPlace({ thread: idOf(threadId), ord: Number.isInteger(ord) && ord >= 0 && ord <= 15 ? ord : 0, place }));
      if (a.ok && isObj(a.thread)) put(a.thread);
      else if (!a.ok) failed(a, threadId);
      tell();
      return a;
    },
    setGroups(next) {
      groups = next === 'all' || !Array.isArray(next) ? 'all' : next.filter(isGroup).slice(0, 1000);
      reload();
    },
    reload,
    destroy() {
      dead = true;
      clearTimeout(timer);
      timer = null;
      subs.clear();
      if (typeof unwatch === 'function') {
        try {
          unwatch();
        } catch {
          /* the source is gone */
        }
      }
    },
  };
  return api;
}

/** Codes of `info.why` under which the project still has its discussion in Chat, only this app or person lacks a yes. */
const CHAT_WITHOUT_READ = new Set(['needs_read', 'needs_write', 'forbidden_owner', 'forbidden_org', 'view_only']);

/**
 * Ask the host once where this project's comments live, and hold the answer.
 *
 * `home` is `chat` ONLY when the host said so in an answer. A refusal, a throw, a missing `host.discussion`, nobody
 * signed in, or "nothing here for you" all read `file`: the editor then keeps its own comments, exactly as an app
 * without the switch does. The other direction (taking a failure for "the comments are in Chat") would hide a
 * document's comments from the people who wrote them.
 *
 * A LATER FAILURE KEEPS THE LAST GOOD ANSWER (r2, review F5). Once the host said `chat`, a refresh that fails (a
 * timeout, a dropped bridge) does not turn the rail back to `file`: that would show the frozen maps of a moved
 * document and send new comments into them. The rail keeps what it was told and says `stale: true` until the host
 * answers again. Only an ANSWER moves the home.
 *
 * WHO SEES "MOVE" (r2, review F2). The move is the PROJECT owner's, and the host decides at the move itself
 * (`not_yours`). The entry is shown on the host's own word: `info.isProjectOwner` when the host gives it, else to
 * anybody who may write the discussion. Never by the WORKSPACE's owner, which is another person whenever a project
 * is opened in a workspace somebody else owns.
 */
export async function connectRail(host, opts) {
  const o = isObj(opts) ? opts : {};
  const source = o.source || frameSource(host, o.store ? { store: o.store } : undefined);
  const subs = new Set();
  let info = refusal('not_available');
  let texts = null;
  let answered = false; // the host answered `info` at least once
  const rail = {
    home: 'file',
    info,
    source,
    texts: null,
    mayRead: false,
    mayWrite: false,
    me: null,
    owner: false,
    stale: false,
    onHome(fn) {
      if (typeof fn !== 'function') return () => {};
      subs.add(fn);
      return () => subs.delete(fn);
    },
    async ask(what) {
      const a = await safe(() => source.ask(isObj(what) ? what : { read: true }));
      await rail.refresh();
      return !!(a.ok && ((what && what.write ? a.write : a.read) === true));
    },
    async refresh() {
      const was = rail.home;
      const a = await safe(() => source.info());
      if (a.ok !== true && answered) {
        // Not an answer: what the host said last stands (see above).
        rail.stale = true;
        return;
      }
      info = a;
      rail.info = info;
      const ok = info.ok === true;
      answered = answered || ok;
      rail.stale = false;
      rail.mayRead = ok && info.mayRead === true;
      rail.mayWrite = ok && info.mayWrite === true;
      rail.me = ok && isObj(info.me) ? info.me : null;
      rail.home = ok && info.home === 'chat' && (rail.mayRead || CHAT_WITHOUT_READ.has(info.why)) ? 'chat' : 'file';
      rail.owner = ok && (typeof info.isProjectOwner === 'boolean' ? info.isProjectOwner : rail.mayWrite);
      if (!texts || (ok && typeof info.locale === 'string' && texts.$locale !== info.locale)) {
        try {
          texts = await railTexts(ok && typeof info.locale === 'string' ? info.locale : o.locale || 'en');
        } catch {
          texts = texts || (await railTexts('en'));
        }
        rail.texts = texts;
      }
      if (was !== rail.home) {
        for (const fn of Array.from(subs)) {
          try {
            fn(rail.home);
          } catch {
            /* one listener never stops the others */
          }
        }
      }
    },
  };
  await rail.refresh();
  return rail;
}
