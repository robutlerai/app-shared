/**
 * `ChatSource`: the one way a chat part gets data, and `memorySource`, the same interface over data in memory.
 *
 * WHY A SOURCE. A part never talks to the host. It is handed a source, so the same thread part can be drawn in an
 * app's frame (over `host.discussion.*`, `frameSource`), in a page of the portal, and in a test.
 *
 * WHY memorySource IS STRICT. Tests, demo pages and an app's first days run on it. If it were kinder than the
 * server, an app would be written against the kindness. So it answers every call with the server's checks in the
 * server's order, refuses from the closed list only, and holds the server's rules:
 *   - threads belong to the app that began them: another app's thread is `not_found`, and is in no list or count;
 *   - an `@word` that matches no reader stays words; `mention_refused` (with `who`) only for a real account that
 *     may not read the project; `@agent` is never resolved and never refused;
 *   - `clientId` is `^[A-Za-z0-9._-]{8,64}$`, and the same id answers the first note again with `repeated: true`;
 *   - rows of a move carry `for` and `byAgent`;
 *   - `add` takes `threadId` (the app's own id of the thread); every call that names a thread accepts `{ origin }`
 *     in place of `{ thread }`;
 *   - `mark` is answered only: a request that carries one is not read;
 *   - `move { step: 'begin' }` answers `too_many` above 5,000 threads, before anything is written.
 * A refusal is an ANSWER, `{ ok: false, code }`, never a throw. A failed read is `not_available`, never an
 * empty list.
 *
 * No timers and no fetch. Pushes of `watch` go out in a microtask after the answer, as a socket would deliver them
 * after the call returned. Every answer is a copy: a part cannot change the store by changing what it was given.
 *
 * `frameSource(host, { store? })`, further down, is the same interface over the real bridge.
 */
import { cleanText, isClientId, isGroup, isPlace, LIMITS, placesIn } from './pieces.js';

/** The closed list. A source answers no other code. */
export const CODES = Object.freeze([
  'no_session', 'not_readable', 'needs_read', 'needs_write', 'forbidden_owner', 'forbidden_org', 'view_only',
  'home_file', 'moving', 'app_too_old', 'bad_text', 'bad_place', 'bad_group', 'bad_cursor', 'bad_id', 'too_many',
  'not_found', 'not_yours', 'mention_refused', 'rate_limited', 'not_available',
]);

/** Which limit a `too_many` names. */
export const LIMIT_NAMES = Object.freeze(['text', 'targets', 'places', 'groups', 'threads', 'notes', 'project']);

export { LIMITS };

/** True for `{ ok: false, code }` with a code of the list. Anything else a part treats as `not_available`. */
export function isRefusal(a) {
  return !!a && typeof a === 'object' && a.ok === false && CODES.includes(a.code);
}

const copy = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
const refuse = (code, more) => ({ ok: false, code, ...(more || {}) });
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const CURSOR_RE = /^m1\.(\d{1,9})$/;
const HANDLE_IN_TEXT = /(^|[^A-Za-z0-9_@./-])@([A-Za-z0-9][A-Za-z0-9_-]{0,63})/g;

/** The key of a client id: ids are unique per (project, app), never per project. */
const clientKey = (app, id) => `${app}\n${id}`;

/** A source over a fixture. Its fields and the handles of `memory` are told in index.d.ts (`Fixture`, `MemorySource`), which no thread loads. */
export function memorySource(fixture) {
  const fx = isObj(fixture) ? fixture : {};
  const appId = typeof fx.appId === 'string' ? fx.appId : 'app';
  const apps = { [appId]: typeof fx.appName === 'string' ? fx.appName : 'App', ...(isObj(fx.apps) ? fx.apps : {}) };
  const now = typeof fx.now === 'function' ? fx.now : () => Date.now();
  const s = {
    me: fx.me === undefined ? { id: 'me', name: 'You', avatarUrl: null, kind: 'person', handle: 'me' } : copy(fx.me),
    owner: fx.owner === true,
    people: Array.isArray(fx.people) ? copy(fx.people) : [],
    outsiders: Array.isArray(fx.outsiders) ? copy(fx.outsiders) : [],
    home: fx.home === 'file' ? 'file' : 'chat',
    moving: fx.moving === true,
    mayRead: fx.mayRead !== false,
    mayWrite: fx.mayWrite !== false,
    canAsk: { read: !(fx.canAsk && fx.canAsk.read === false), write: !(fx.canAsk && fx.canAsk.write === false) },
    why: CODES.includes(fx.why) ? fx.why : null,
    locale: typeof fx.locale === 'string' ? fx.locale : 'en',
    knowsMoved: fx.knowsMoved !== false,
    threads: [],
    byClient: new Map(),
    seq: 0,
    mark: 0,
    sends: [],
    move: null,
  };
  const always = new Map();
  const once = new Map();
  const watches = new Set();

  const iso = (ms) => new Date(ms).toISOString();
  const nextId = (p) => `${p}${(++s.seq).toString(36).padStart(6, '0')}`;
  const person = (p) => (p ? { id: p.id, name: p.name, avatarUrl: p.avatarUrl ?? null, kind: p.kind === 'agent' ? 'agent' : 'person' } : null);
  const author = (by) => (by && by.kind === 'file' ? { id: null, name: String(by.name || ''), kind: 'file' } : person(by));
  const sameAuthor = (by) => !!s.me && !!by && by.kind !== 'file' && by.id === s.me.id;

  for (const t of Array.isArray(fx.threads) ? fx.threads : []) {
    if (!isObj(t) || !Array.isArray(t.notes) || !t.notes.length) continue;
    const thread = {
      id: typeof t.id === 'string' ? t.id : nextId('t'),
      appId: typeof t.appId === 'string' ? t.appId : appId,
      grp: String(t.grp ?? 'all'),
      targets: (Array.isArray(t.targets) ? t.targets : []).map((place, ord) => (isObj(place) ? { ord, place: place.place, was: place.was ?? null, setAt: place.setAt ?? null } : { ord, place, was: null, setAt: null })),
      done: t.done === true,
      doneBy: t.done === true ? person(t.doneBy) : null,
      doneAt: t.done === true ? (t.doneAt ?? null) : null,
      origin: typeof t.origin === 'string' ? t.origin : null,
      follows: t.follows === true,
      unread: Number(t.unread) || 0,
      notes: [],
    };
    for (const n of t.notes) {
      if (!isObj(n)) continue;
      const note = {
        id: typeof n.id === 'string' ? n.id : nextId('n'),
        by: copy(n.by) ?? null,
        at: typeof n.at === 'string' ? n.at : iso(now()),
        text: typeof n.text === 'string' ? n.text : '',
        appId: typeof n.appId === 'string' ? n.appId : thread.appId,
        byAgent: n.byAgent === true,
        moved: n.moved === true,
        rev: n.rev ?? null,
        origin: typeof n.origin === 'string' ? n.origin : null,
        reactions: Array.isArray(n.reactions) ? copy(n.reactions) : [],
        mentions: Array.isArray(n.mentions) ? copy(n.mentions) : resolved(n.text),
        for: n.for ?? null,
      };
      thread.notes.push(note);
      if (typeof n.clientId === 'string') s.byClient.set(clientKey(note.appId, n.clientId), { thread: thread.id, note: note.id });
    }
    if (thread.notes.length) s.threads.push(thread);
  }

  /** The handles of a text. `@agent` is reserved: never one. */
  function handlesIn(text) {
    return Array.from(String(text || '').matchAll(HANDLE_IN_TEXT), (m) => m[2]).filter((h) => h.toLowerCase() !== 'agent');
  }
  function accountOf(list, h) {
    return list.find((p) => String(p.handle || '').toLowerCase() === h.toLowerCase());
  }

  /** The handles of a text that name a reader. */
  function resolved(text) {
    return [...new Set(handlesIn(text).filter((h) => accountOf(s.people, h)))];
  }

  /** The names of real accounts a text mentions that may not read the project, or []. */
  function refusedMentions(text) {
    const out = handlesIn(text).map((h) => !accountOf(s.people, h) && accountOf(s.outsiders, h));
    return [...new Set(out.filter(Boolean).map((p) => String(p.name)))];
  }

  // `here`: the note was written through the app that is asking. Only the source can say that (an app
  // must not be able to hide the mark of ANOTHER app); the parts leave "via <app>" out on exactly these notes.
  const viaOf = (id) => ({ appId: id, name: String(apps[id] ?? 'App'), ...(id === appId ? { here: true } : {}) });
  // a note's `origin` is answered to the app that gave it only, as the server does.
  const noteOut = (t, n) => ({
    id: n.id, thread: t.id, by: author(n.by), at: n.at, text: n.text, places: placesIn(n.text), via: viaOf(n.appId),
    byAgent: n.byAgent, moved: n.moved, mine: sameAuthor(n.by), rev: n.rev, origin: n.appId === appId ? n.origin : null, reactions: copy(n.reactions),
    mentions: copy(n.mentions), ...(n.for ? { for: n.for } : {}),
  });
  const threadOut = (t) => {
    const last = t.notes[t.notes.length - 1];
    return {
      id: t.id, grp: t.grp, targets: copy(t.targets), done: t.done, doneBy: copy(t.doneBy), doneAt: t.doneAt,
      first: noteOut(t, t.notes[0]), notes: t.notes.length, lastAt: last.at, lastBy: author(last.by), follows: t.follows,
      unread: t.unread, origin: t.origin,
    };
  };
  const mine = () => s.threads.filter((t) => t.appId === appId);
  const markOf = () => `k${s.mark}`;

  function emit(push) {
    const sent = copy(push);
    for (const fn of Array.from(watches)) {
      queueMicrotask(() => {
        if (!watches.has(fn)) return;
        try {
          fn(copy(sent));
        } catch {
          /* a watcher's fault is its own: the other watchers still get the push */
        }
      });
    }
  }
  const changed = (thread, change) => {
    s.mark += 1;
    emit({ type: 'thread', thread, change, mark: markOf() });
  };

  /** A refusal set from outside, for this call or for every call. */
  function forced(call) {
    for (const key of [call, '*']) {
      if (once.has(key)) {
        const r = once.get(key);
        once.delete(key);
        return copy(r);
      }
      if (always.has(key)) return copy(always.get(key));
    }
    return null;
  }
  const asRefusal = (r) => (typeof r === 'string' ? refuse(r) : isObj(r) ? { ...r, ok: false } : null);

  /** The first no, in the order the server answers. */
  function readGate() {
    if (!s.me) return refuse('no_session');
    if (!s.mayRead) return refuse(s.why || (s.canAsk.read ? 'needs_read' : 'not_readable'));
    if (s.home === 'file') return refuse('home_file');
    return null;
  }
  function writeGate() {
    const r = readGate();
    if (r) return r;
    if (!s.mayWrite) return refuse(s.why || (s.canAsk.write ? 'needs_write' : 'view_only'));
    if (s.moving) return refuse('moving');
    return null;
  }

  /** The thread a call names by `thread` or by `origin`. Another app's thread is not found. */
  function find(q) {
    const byOrigin = typeof q.thread !== 'string' && typeof q.origin === 'string';
    const key = byOrigin ? q.origin : q.thread;
    if (typeof key !== 'string' || !key || key.length > 128) return refuse('bad_id');
    const t = mine().find((x) => (byOrigin ? x.origin === key : x.id === key));
    return t || refuse('not_found');
  }

  function groupsOf(q) {
    if (q.all === true) return null;
    if (!Array.isArray(q.groups) || q.groups.length < 1) return refuse('bad_group');
    if (q.groups.length > LIMITS.groups) return refuse('too_many', { limit: 'groups' });
    if (!q.groups.every(isGroup)) return refuse('bad_group');
    return new Set(q.groups);
  }

  function page(list, q, max, dflt) {
    let from = 0;
    if (q.cursor !== undefined && q.cursor !== null) {
      const m = typeof q.cursor === 'string' && q.cursor.length <= 200 ? CURSOR_RE.exec(q.cursor) : null;
      if (!m) return refuse('bad_cursor');
      from = Number(m[1]);
    }
    const limit = Math.max(1, Math.min(max, Number.isInteger(q.limit) ? q.limit : dflt));
    const slice = list.slice(from, from + limit);
    return { slice, next: from + limit < list.length ? `m1.${from + limit}` : null };
  }

  const newestFirst = (a, b) => (a.notes[a.notes.length - 1].at < b.notes[b.notes.length - 1].at ? 1 : -1);

  /** A text as `add` and `answer` check it, in the server's order. */
  function checkText(raw) {
    if (typeof raw !== 'string') return refuse('bad_text');
    const text = cleanText(raw);
    if (!text) return refuse('bad_text');
    if (Array.from(text).length > LIMITS.text) return refuse('too_many', { limit: 'text' });
    if (placesIn(text).length > LIMITS.places) return refuse('too_many', { limit: 'places' });
    const who = refusedMentions(text);
    if (who.length) return refuse('mention_refused', { who });
    return text;
  }

  function rate() {
    const t = now();
    s.sends = s.sends.filter((x) => t - x < 60000);
    if (s.sends.length >= LIMITS.sendsPerMinute) return refuse('rate_limited', { retryAfterMs: Math.max(1, 60000 - (t - s.sends[0])) });
    s.sends.push(t);
    return null;
  }

  /**
   * A client id is one PER (project, app). The same id sent by another app is a new note of that app, and the look-up
   * goes through `mine()`, so it can never answer with another app's thread.
   */
  function repeated(clientId) {
    const hit = s.byClient.get(clientKey(appId, clientId));
    if (!hit) return null;
    const t = mine().find((x) => x.id === hit.thread);
    const n = t && t.notes.find((x) => x.id === hit.note);
    return t && n ? { ok: true, thread: threadOut(t), note: noteOut(t, n), repeated: true } : null;
  }

  /**
   * `origin` IS THE `clientId`, as the server writes it: so a note whose answer was lost can be seen to be in the
   * thread.
   */
  function write(t, text, a) {
    const note = {
      id: nextId('n'), by: copy(s.me), at: iso(now()), text, appId, byAgent: a.byAgent === true, moved: false, rev: null,
      origin: a.clientId, reactions: [], mentions: resolved(text), for: null,
    };
    t.notes.push(note);
    s.byClient.set(clientKey(appId, a.clientId), { thread: t.id, note: note.id });
    return note;
  }

  async function call(name, q, run) {
    const f = forced(name);
    if (f) return f;
    if (q !== undefined && !isObj(q)) return refuse('bad_id');
    return copy(run(q || {}));
  }

  const source = {
    info: () =>
      call('info', {}, () => ({
        ok: true, v: 1, home: s.home, moving: s.moving, mayRead: !!s.me && s.mayRead, mayWrite: !!s.me && s.mayRead && s.mayWrite,
        canAsk: { read: !!s.me && s.canAsk.read, write: !!s.me && s.canAsk.write },
        why: !s.me ? 'no_session' : s.mayRead ? (s.mayWrite ? null : s.why || (s.canAsk.write ? 'needs_write' : 'view_only')) : s.why || (s.canAsk.read ? 'needs_read' : 'not_readable'),
        locale: s.locale, me: s.me && { ...person(s.me), handle: s.me.handle }, limits: LIMITS,
      })),

    ask: (what) =>
      call('ask', what, (q) => {
        if (!s.me) return { ok: true, read: false, write: false, decided: 'forbidden' };
        const before = { r: s.mayRead, w: s.mayWrite };
        const wantsRead = q.read === true || q.write === true;
        if ((wantsRead && !s.mayRead && !s.canAsk.read) || (q.write === true && !s.mayWrite && !s.canAsk.write)) return { ok: true, read: s.mayRead, write: s.mayRead && s.mayWrite, decided: 'forbidden' };
        if (wantsRead) s.mayRead = true;
        if (q.write === true) s.mayWrite = true;
        const now_ = before.r !== s.mayRead || before.w !== s.mayWrite;
        if (now_) emit({ type: 'access', mayRead: s.mayRead, mayWrite: s.mayRead && s.mayWrite });
        return { ok: true, read: s.mayRead, write: s.mayRead && s.mayWrite, decided: now_ ? 'now' : 'before' };
      }),

    open: (query) =>
      call('open', query, (q) => {
        const gate = readGate();
        if (gate) return gate;
        const groups = groupsOf(q);
        if (groups && groups.ok === false) return groups;
        const all = mine().filter((t) => !groups || groups.has(t.grp));
        const open = all.filter((t) => !t.done).sort(newestFirst);
        const p = page(open, q, 100, 50);
        if (p.ok === false) return p;
        const byGroup = {};
        for (const t of open) byGroup[t.grp] = (byGroup[t.grp] || 0) + 1;
        return { ok: true, count: { open: open.length, done: all.length - open.length }, byGroup, threads: p.slice.map(threadOut), next: p.next, mark: markOf() };
      }),

    list: (query) =>
      call('list', query, (q) => {
        const gate = readGate();
        if (gate) return gate;
        if (!['done', 'open', 'all'].includes(q.state)) return refuse('bad_id');
        const groups = q.all === true || q.groups === undefined ? null : groupsOf(q);
        if (groups && groups.ok === false) return groups;
        const list = mine()
          .filter((t) => !groups || groups.has(t.grp))
          .filter((t) => q.state === 'all' || t.done === (q.state === 'done'))
          .filter((t) => q.mine !== true || t.notes.some((n) => sameAuthor(n.by)))
          .sort(newestFirst);
        const p = page(list, q, 50, 50);
        if (p.ok === false) return p;
        return { ok: true, threads: p.slice.map(threadOut), next: p.next };
      }),

    thread: (query) =>
      call('thread', query, (q) => {
        const gate = readGate();
        if (gate) return gate;
        const t = find(q);
        if (t.ok === false) return t;
        const limit = Math.max(1, Math.min(50, Number.isInteger(q.limit) ? q.limit : 50));
        let end = t.notes.length;
        if (q.before !== undefined && q.before !== null) {
          const m = typeof q.before === 'string' && q.before.length <= 200 ? CURSOR_RE.exec(q.before) : null;
          if (!m) return refuse('bad_cursor');
          end = Math.min(end, Number(m[1]));
        }
        const start = Math.max(0, end - limit);
        t.unread = 0;
        return { ok: true, thread: threadOut(t), notes: t.notes.slice(start, end).map((n) => noteOut(t, n)), prev: start > 0 ? `m1.${start}` : null };
      }),

    /** Pushes for as long as the answer is not called. Not a promise: a part must be able to stop it in `destroy`. */
    watch(fn) {
      if (typeof fn !== 'function') return () => {};
      watches.add(fn);
      return () => {
        watches.delete(fn);
      };
    },

    add: (args) =>
      call('add', args, (a) => {
        const gate = writeGate();
        if (gate) return gate;
        if (!isClientId(a.clientId)) return refuse('bad_id');
        if (a.threadId !== undefined && !isClientId(a.threadId)) return refuse('bad_id');
        if (!isGroup(a.grp)) return refuse('bad_group');
        if (!Array.isArray(a.targets) || a.targets.length < 1) return refuse('bad_place');
        if (a.targets.length > LIMITS.targets) return refuse('too_many', { limit: 'targets' });
        if (!a.targets.every(isPlace)) return refuse('bad_place');
        const text = checkText(a.text);
        if (typeof text !== 'string') return text;
        const again = repeated(a.clientId);
        if (again) return again;
        if (a.threadId !== undefined && mine().some((t) => t.origin === a.threadId)) return refuse('bad_id');
        if (mine().filter((t) => t.grp === a.grp && !t.done).length >= LIMITS.threads) return refuse('too_many', { limit: 'threads' });
        if (s.threads.length >= LIMITS.project) return refuse('too_many', { limit: 'project' });
        const limited = rate();
        if (limited) return limited;
        const t = {
          id: nextId('t'), appId, grp: a.grp, targets: a.targets.map((place, ord) => ({ ord, place, was: null, setAt: null })),
          done: false, doneBy: null, doneAt: null, origin: a.threadId ?? null, follows: true, unread: 0, notes: [],
        };
        s.threads.push(t);
        const note = write(t, text, a);
        changed(t.id, 'added');
        return { ok: true, thread: threadOut(t), note: noteOut(t, note), repeated: false };
      }),

    answer: (args) =>
      call('answer', args, (a) => {
        const gate = writeGate();
        if (gate) return gate;
        if (!isClientId(a.clientId)) return refuse('bad_id');
        const t = find(a);
        if (t.ok === false) return t;
        const text = checkText(a.text);
        if (typeof text !== 'string') return text;
        const again = repeated(a.clientId);
        if (again) return again;
        if (t.notes.length >= LIMITS.notes) return refuse('too_many', { limit: 'notes' });
        const limited = rate();
        if (limited) return limited;
        const reopened = t.done;
        if (reopened) Object.assign(t, { done: false, doneBy: null, doneAt: null });
        const note = write(t, text, a);
        t.follows = true;
        changed(t.id, reopened ? 'reopened' : 'note');
        return { ok: true, thread: threadOut(t), note: noteOut(t, note), repeated: false };
      }),

    setDone: (args) =>
      call('setDone', args, (a) => {
        const gate = writeGate();
        if (gate) return gate;
        const t = find(a);
        if (t.ok === false) return t;
        if (typeof a.done !== 'boolean') return refuse('bad_id');
        if (t.done !== a.done) {
          const limited = rate();
          if (limited) return limited;
          Object.assign(t, a.done ? { done: true, doneBy: person(s.me), doneAt: iso(now()) } : { done: false, doneBy: null, doneAt: null });
          changed(t.id, a.done ? 'done' : 'reopened');
        }
        return { ok: true, thread: threadOut(t) };
      }),

    remove: (args) =>
      call('remove', args, (a) => {
        const gate = writeGate();
        if (gate) return gate;
        const t = find(a);
        if (t.ok === false) return t;
        let n = null;
        if (a.note !== undefined) {
          if (typeof a.note !== 'string' || !a.note || a.note.length > 128) return refuse('bad_id');
          n = t.notes.find((x) => x.id === a.note);
          if (!n) return refuse('not_found');
          if (!sameAuthor(n.by)) return refuse('not_yours');
        }
        const whole = !n || t.notes.length === 1;
        if (whole && !t.notes.every((x) => sameAuthor(x.by))) return refuse('not_yours');
        const limited = rate();
        if (limited) return limited;
        if (whole) s.threads.splice(s.threads.indexOf(t), 1);
        else t.notes.splice(t.notes.indexOf(n), 1);
        changed(t.id, whole ? 'removed' : 'note');
        return { ok: true, removed: whole ? 'thread' : 'note' };
      }),

    setPlace: (args) =>
      call('setPlace', args, (a) => {
        const gate = writeGate();
        if (gate) return gate;
        const t = find(a);
        if (t.ok === false) return t;
        if (!Number.isInteger(a.ord) || a.ord < 0 || a.ord > 15 || !t.targets[a.ord]) return refuse('bad_id');
        if (!isPlace(a.place)) return refuse('bad_place');
        const limited = rate();
        if (limited) return limited;
        const target = t.targets[a.ord];
        if (target.place !== a.place) {
          Object.assign(target, { was: target.place, place: a.place, setAt: iso(now()) });
          changed(t.id, 'place');
        }
        return { ok: true, thread: threadOut(t) };
      }),

    /**
     * The move of threads from the project's file. Not a call of ChatSource; it is here so that an app can be written
     * and tested against it. Owner only: anybody else gets `not_yours`.
     */
    move: (args) =>
      call('move', args, (a) => {
        if (!s.me) return refuse('no_session');
        if (!s.owner) return refuse('not_yours');
        if (a.step === 'begin') {
          if (!s.knowsMoved) return refuse('app_too_old');
          if (!Number.isInteger(a.threads) || a.threads < 0 || !Number.isInteger(a.notes) || a.notes < 0) return refuse('bad_id');
          if (a.threads > LIMITS.moveThreads || a.notes > LIMITS.moveNotes) return refuse('too_many');
          if (s.home === 'chat') return { ok: true, moveId: s.move ? s.move.id : nextId('mv') };
          s.move = { id: nextId('mv') };
          s.moving = true;
          return { ok: true, moveId: s.move.id };
        }
        if (typeof a.moveId !== 'string' || a.moveId.length > 128) return refuse('bad_id');
        if (a.step === 'end' && s.home === 'chat' && !s.moving) return { ok: true, home: 'chat' };
        if (!s.move || s.move.id !== a.moveId) return refuse('not_found');
        if (a.step === 'cancel') {
          s.move = null;
          s.moving = false;
          return { ok: true, home: s.home };
        }
        if (a.step === 'end') {
          s.home = 'chat';
          s.moving = false;
          emit({ type: 'moved' });
          return { ok: true, home: 'chat' };
        }
        if (a.step !== 'rows') return refuse('bad_id');
        if (!Array.isArray(a.threads)) return refuse('bad_id');
        if (a.threads.length > LIMITS.moveRows) return refuse('too_many');
        const out = { ok: true, written: { threads: 0, notes: 0 }, skipped: { threads: 0, notes: 0 }, refused: [] };
        for (const row of a.threads) {
          const id = isObj(row) && typeof row.id === 'string' ? row.id : '';
          const bad = (code) => out.refused.push({ id: id.slice(0, 64), code });
          if (!isClientId(id)) { bad('bad_id'); continue; }
          if (!isGroup(row.grp)) { bad('bad_group'); continue; }
          if (!Array.isArray(row.targets) || row.targets.length < 1 || row.targets.length > LIMITS.targets || !row.targets.every(isPlace)) { bad('bad_place'); continue; }
          if (!Array.isArray(row.notes) || !row.notes.length) { bad('bad_text'); continue; }
          if (row.notes.length > LIMITS.notes) { bad('too_many'); continue; }
          const texts = row.notes.map((n) => (isObj(n) && isClientId(n.id) && isObj(n.by) && Number.isFinite(n.at) ? cleanText(n.text) : ''));
          if (texts.some((t) => !t || Array.from(t).length > LIMITS.text || placesIn(t).length > LIMITS.places)) { bad('bad_text'); continue; }
          let t = mine().find((x) => x.origin === id);
          if (t) out.skipped.threads += 1;
          else {
            t = { id: nextId('t'), appId, grp: row.grp, targets: row.targets.map((place, ord) => ({ ord, place, was: null, setAt: null })), done: row.done === true, doneBy: null, doneAt: null, origin: id, follows: false, unread: 0, notes: [] };
            s.threads.push(t);
            out.written.threads += 1;
          }
          let floor = t.notes.length ? Date.parse(t.notes[t.notes.length - 1].at) : 0;
          row.notes.forEach((n, i) => {
            if (t.notes.some((x) => x.origin === n.id)) { out.skipped.notes += 1; return; }
            const reader = typeof n.by.id === 'string' ? [s.me, ...s.people].find((p) => p && p.id === n.by.id) : null;
            const at = Math.max(floor + 1, Math.min(now(), Math.max(Date.UTC(2020, 0, 1), n.at)));
            floor = at;
            t.notes.push({
              id: nextId('n'), by: reader ? copy(reader) : { id: null, name: cleanText(String(n.by.name ?? '')).slice(0, 80), kind: 'file' },
              at: iso(at), text: texts[i], appId, byAgent: n.byAgent === true, moved: true, rev: null, origin: n.id, reactions: [], mentions: [],
              for: typeof n.for === 'string' ? n.for : null,
            });
            out.written.notes += 1;
          });
        }
        return out;
      }),
  };

  source.memory = {
    refuse(name, r) {
      if (r == null) always.delete(name);
      else always.set(name, asRefusal(r));
    },
    refuseOnce(name, r) {
      once.set(name, asRefusal(r));
    },
    push(p) {
      emit(p);
    },
    set(patch) {
      const before = `${s.mayRead}/${s.mayWrite}`;
      for (const key of ['mayRead', 'mayWrite', 'moving', 'owner', 'knowsMoved']) if (typeof patch[key] === 'boolean') s[key] = patch[key];
      if (patch.home === 'file' || patch.home === 'chat') s.home = patch.home;
      if ('me' in patch) s.me = copy(patch.me);
      if ('why' in patch) s.why = CODES.includes(patch.why) ? patch.why : null;
      if (isObj(patch.canAsk)) s.canAsk = { read: patch.canAsk.read !== false, write: patch.canAsk.write !== false };
      if (before !== `${s.mayRead}/${s.mayWrite}`) emit({ type: 'access', mayRead: s.mayRead, mayWrite: s.mayRead && s.mayWrite });
    },
    state() {
      return copy({ threads: s.threads, home: s.home, moving: s.moving, mayRead: s.mayRead, mayWrite: s.mayWrite });
    },
    get watchers() {
      return watches.size;
    },
  };
  return source;
}

/**
 * `frameSource(host, { store?, timeoutMs?, now? })`: the ChatSource of an app's frame, over `host.discussion.*`.
 *
 * WHAT A PART MUST NEVER SEE. The host answers a refusal as `{ ok: false, code }`, but it also THROWS (`timeout`,
 * `rate_limited`, `service_unavailable`, `internal`, `invalid_args`), and a parent that is gone answers nothing at
 * all. Here each becomes an answer of the closed list, so no part has a throw to catch:
 *   - a throw, a missing answer, an answer that is no object or carries an unknown code: `not_available`;
 *   - no answer within `timeoutMs` (30 s; not for `ask` and `move`, which wait for a person at a dialog): the same;
 *   - a thrown `invalid_args`: `bad_id`.
 * A FAILED READ IS NEVER "EMPTY". It is `not_available`, and when the same question was answered before it carries
 * `stale: { answer, at }`, the last good answer and its time. The page cache (120 answers, in memory only: other
 * people's words are never written into the app's store) is emptied the moment the right to read goes.
 *
 * `rate_limited` IS HONOURED. Sends over the limit are ANSWERED with `retryAfterMs`; a reading call over its limit
 * is THROWN without a number (5 s is assumed). Until then the host is not asked again: the call is answered here
 * with what is left to wait. Sends share one wait, each reading call has its own, as the server counts them.
 *
 * ONE WATCH for every part that is mounted (the host keeps one a frame: a second would replace the first), opened
 * with the first watcher, closed with the last, and tried again after a good read or a yes. An answer of `ask` that
 * changed something is also said as an `access` push: a frame without a watch hears none from the host.
 *
 * NOTES THAT WERE NOT SENT. A send answered `not_available` (a throw, a timeout, nothing) may have been written:
 * only the answer is lost. The note is kept under its OWN id, the `clientId` of the draft, and answered as
 * `{ ok: false, code: 'not_available', unsent: true, note }`. The thread part shows it "Not sent" with "Send again";
 * `sendAgain(clientId)` sends the same words under the same id, and the server answers a note it already has with
 * `repeated: true`, so it can never be doubled. Only a press sends again, never a timer.
 *
 * ONE NOTE IS ONE ROW. A note is answered with `origin`, the id it was sent under,
 * so every good read is looked through (`seen`): a note that is `mine` and has the id of a send on its way or of a
 * kept note IS WRITTEN. The send is answered at once as the server answers the same id again (`repeated: true`); a
 * kept note is dropped and the watchers hear `{ type: 'thread', ..., sent: clientId }`. `mine`, because an id is the
 * app's: another person's note under it must not hide this person's words.
 *
 * With `store` (`{ get(key), set(key, value) }`, the app's, for example over `host.kv`) they survive a reload: one
 * key, `chat.unsent.v1`, a JSON text, read back as hostile: every field is checked against the grammar again,
 * at most 50 notes. THE STORE MUST BE THE PROJECT'S OWN: a frame is never told which project it shows. Every write
 * reads it first, because two tabs, or the next person signed in, would else write over notes they had not read: only
 * the notes this frame kept or ended are added or taken out, only those of the person who is here, the rest stays as
 * it was. A read that failed is no empty store. Nor is null by itself: `host.kv.get` says it for a refused read (401,
 * 403, 404, 409) too and a frame cannot tell, so it is believed when `info` then names a person and the next read is
 * null again; until then the note stays in the page only. LIMIT: two tabs that write in the same moment can still
 * lose one of the two changes, the store has no compare.
 *
 * WHOSE A KEPT NOTE IS. The person's who was known when send was PRESSED, not when the wait ended;
 * it is shown to and sent for nobody else. A send begun before any `info` answered is the first answered person's;
 * one begun while nobody is signed in is not kept: the box keeps the words. In an outage the host answers a closed
 * `info` without a person (`why: 'not_available'`): that forgets nobody.
 *
 * Extra to ChatSource: `unsent(q?)`, `sendAgain(clientId)`, `drop(clientId)`, `origins(q)`, `move(q)`.
 */
const SENDS = ['add', 'answer', 'setDone', 'remove', 'setPlace'];
const READ_GONE = new Set(['no_session', 'not_readable', 'needs_read', 'forbidden_owner', 'forbidden_org', 'home_file']);
const UNSENT_KEY = 'chat.unsent.v1';
const UNSENT_MAX = 50;
const CACHE_MAX = 120;
const RETRY_MS = 5000;
const WAIT_MAX_MS = 3600000;
const idOk = (v) => typeof v === 'string' && v.length > 0 && v.length <= 128;

/** A kept note as it may be believed: rebuilt field by field, or null. Used for a new one and for the store's. */
function keptNote(x) {
  // a time no Date can hold would make `noteOf` throw and hide every kept note
  if (!isObj(x) || !isClientId(x.id) || !isObj(x.args) || !(x.at > 0 && x.at < 8.64e15)) return null;
  const a = x.args;
  const text = typeof a.text === 'string' ? cleanText(a.text) : '';
  if (!text || Array.from(text).length > LIMITS.text) return null;
  const args = { text, clientId: x.id, ...(a.byAgent === true ? { byAgent: true } : {}) };
  if (x.call === 'add') {
    if (!isGroup(a.grp) || !Array.isArray(a.targets) || a.targets.length < 1 || a.targets.length > LIMITS.targets || !a.targets.every(isPlace)) return null;
    if (a.threadId !== undefined && !isClientId(a.threadId)) return null;
    Object.assign(args, { grp: a.grp, targets: a.targets.slice(), ...(a.threadId ? { threadId: a.threadId } : {}) });
  } else if (x.call === 'answer') {
    if (idOk(a.thread)) args.thread = a.thread;
    else if (isClientId(a.origin)) args.origin = a.origin;
    else return null;
  } else return null;
  return { id: x.id, call: x.call, args, at: x.at, who: idOk(x.who) ? x.who : null };
}

export function frameSource(host, opts) {
  const d = host && typeof host === 'object' && host.discussion && typeof host.discussion === 'object' ? host.discussion : {};
  const o = isObj(opts) ? opts : {};
  const now = typeof o.now === 'function' ? o.now : () => Date.now();
  const store = o.store && typeof o.store.get === 'function' && typeof o.store.set === 'function' ? o.store : null;
  const timeoutMs = Number.isFinite(o.timeoutMs) && o.timeoutMs > 0 ? o.timeoutMs : 30000;
  const cache = new Map(); // question -> { a, at }: the last good answer, shown with its age while not connected
  const waits = new Map(); // 'send' or a reading call -> the time before which the host is not asked again
  const watchers = new Set();
  let live = null; // the one watch of this frame: { stop? }
  let me; // undefined until an `info` answered; null: nobody is signed in
  let first; // what the first answered `info` said of it
  let kept = []; // notes that were not sent
  const own = new Set(); // ids kept in this frame: only these are added to the store
  const gone = new Set(); // ids sent or dropped in this frame: never taken from the store again
  let loaded = !store; // the store of the person who is here was read
  let syncing = null; // a read and write of the store on its way
  let opened = null; // the wait for the first one
  let late = false; // that wait is over
  let dirty = false; // a change is not in the store yet
  const flying = new Map(); // clientId -> { done, a }: the send on its way, answered when a read shows its note

  const uid = () => (me ? me.id : me);

  /** What a throw of the bridge means, as an answer. */
  const thrown = (e) => {
    const code = e && typeof e === 'object' ? e.code : null;
    return code === 'rate_limited' ? refuse('rate_limited') : code === 'invalid_args' ? refuse('bad_id') : refuse('not_available');
  };
  const shaped = (a) => (isObj(a) && (a.ok === true || isRefusal(a)) ? a : refuse('not_available'));

  /** `p`, or null when it takes longer than `ms`. The timer never outlives the answer. */
  const within = (p, ms) => {
    let timer = null;
    return Promise.race([p, new Promise((done) => (timer = setTimeout(done, ms, null)))]).finally(() => clearTimeout(timer));
  };

  /** One call of the host, always answered. `ms`: give up after it; `late(answer)`: what came after giving up. */
  async function ask(name, q, ms, late) {
    const gate = SENDS.includes(name) ? 'send' : name;
    const left = (waits.get(gate) || 0) - now();
    if (left > 0) return refuse('rate_limited', { retryAfterMs: left });
    let p;
    try {
      p = Promise.resolve(typeof d[name] === 'function' ? d[name](q) : null).then(shaped, thrown);
    } catch (e) {
      p = Promise.resolve(thrown(e));
    }
    let a = await (ms > 0 ? within(p, ms) : p);
    if (a === null) {
      if (late) p.then(late);
      a = refuse('not_available');
    }
    if (a.code === 'rate_limited') {
      const wait = Number.isFinite(a.retryAfterMs) && a.retryAfterMs > 0 ? Math.min(a.retryAfterMs, WAIT_MAX_MS) : RETRY_MS;
      a = { ...a, retryAfterMs: wait };
      waits.set(gate, now() + wait);
    }
    if (name === 'info' && a.ok === true && (isObj(a.me) || a.why !== 'not_available')) {
      const was = uid();
      me = isObj(a.me) && idOk(a.me.id) ? a.me : null;
      if (store && first !== undefined && uid() !== was) {
        loaded = false; // another person, another store
        dirty = true;
      }
      if (first === undefined) {
        first = me;
        // kept while nobody was known yet: this person's
        if (me && kept.some((r) => !r.who)) {
          for (const r of kept) r.who = r.who || me.id;
          save();
        }
      }
    }
    return a;
  }

  /** A reading call. Good: remembered. Failed: `not_available` with the last good answer, never an empty one. */
  async function reading(name, q) {
    let key = name;
    try {
      key = `${name}\n${JSON.stringify(q ?? {})}`;
    } catch {
      return refuse('bad_id');
    }
    const a = await ask(name, q, timeoutMs);
    if (a.ok === true) {
      cache.delete(key);
      cache.set(key, { a: copy(a), at: now() });
      if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
      arm();
      if (dirty) save();
      seen(a);
      return a;
    }
    if (a.code === 'not_available' || a.code === 'rate_limited') {
      const hit = cache.get(key);
      return hit ? { ...a, stale: { answer: copy(hit.a), at: new Date(hit.at).toISOString() } } : a;
    }
    // the right to read is gone, or the thing is: nothing old may be shown for it
    if (READ_GONE.has(a.code)) cache.clear();
    else cache.delete(key);
    return a;
  }

  function emit(push) {
    for (const fn of Array.from(watchers)) {
      try {
        fn(copy(push));
      } catch {
        /* a watcher's fault is its own */
      }
    }
  }
  function onPush(push) {
    if (!isObj(push)) return;
    if (push.type === 'access' && push.mayRead !== true) cache.clear();
    emit(push);
  }
  function arm() {
    if (live || !watchers.size || typeof d.watch !== 'function') return;
    const mine = (live = {});
    const lost = () => {
      if (live === mine) live = null;
    };
    let p;
    try {
      p = Promise.resolve(d.watch(onPush));
    } catch {
      return lost();
    }
    p.then((a) => {
      if (!isObj(a) || a.ok !== true || typeof a.stop !== 'function') return lost();
      if (live === mine) mine.stop = a.stop;
      else end(a.stop); // the last watcher left while the watch was being opened
    }, lost);
  }
  function end(stop) {
    try {
      Promise.resolve(stop()).catch(() => {});
    } catch {
      /* the watch is the host's to forget */
    }
  }

  // ---- notes that were not sent ----
  /** The notes of the store this frame does not know yet, read as hostile. True when there were any. */
  function take(rows) {
    const n = kept.length;
    for (const x of rows.slice(0, UNSENT_MAX)) {
      const r = keptNote(x);
      // a note of the store that names no writer is nobody's to see or to send
      if (r && r.who && !gone.has(r.id) && !kept.some((k) => k.id === r.id)) kept.push(r);
    }
    const more = kept.length > n;
    kept.sort((a, b) => a.at - b.at);
    // what was read before the store answered may already hold one of them
    for (const hit of Array.from(cache.values())) seen(hit.a);
    return more;
  }
  /** A call of the store, as `{ v }`; null, so a throw at `.v`, after four host calls' time: a store that never answers must not hold every later save. */
  const held = (p) => within(Promise.resolve(p).then((v) => ({ v })), 4 * timeoutMs);
  /** Read the store, merge, write what changed (the header): one at a time, never a throw. */
  function sync() {
    return (syncing = syncing || (async () => {
      await null;
      try {
        for (let sure = false; ; ) {
          const who = uid();
          dirty = false;
          const raw = (await held(store.get(UNSENT_KEY))).v;
          if (uid() !== who) continue; // it may be the store of either
          let rows = raw;
          try {
            if (typeof raw === 'string') rows = JSON.parse(raw);
          } catch {
            /* no list */
          }
          if (!Array.isArray(rows)) rows = [];
          loaded = raw != null || !!who;
          if (take(rows) && late) emit({ type: 'resync' });
          const mine = (x) => isObj(x) && !!who && x.who === who;
          const next = rows.filter((x) => !(mine(x) && gone.has(x.id)));
          next.push(...kept.filter((r) => mine(r) && own.has(r.id) && !rows.some((x) => mine(x) && x.id === r.id)));
          if (JSON.stringify(next) !== JSON.stringify(rows)) {
            if (raw == null && !sure) {
              // empty, or refused: only with a person confirmed to be here is a second null believed
              if (!isObj((await ask('info', {}, timeoutMs)).me)) throw raw;
              sure = true;
              continue;
            }
            const put = Promise.resolve(store.set(UNSENT_KEY, JSON.stringify(next)));
            const done = await held(put);
            if (!done) put.then(save, () => {}); // given up: if it lands after all it is an old list, so write once more
            done.v;
          }
          if (!dirty) break;
        }
      } catch {
        dirty = true; // tried again after the next good read of the host
      }
      syncing = null;
    })());
  }
  /** Only the first read is waited for, and no longer than a host call: no store holds a send. */
  function ready() {
    const p = loaded ? null : sync();
    return (opened = opened || within(Promise.resolve(p), timeoutMs).then(() => void (late = true)));
  }
  function save() {
    dirty = true;
    if (store) sync();
  }
  const noteOf = (r, by) => ({
    id: `unsent:${r.id}`, clientId: r.id, thread: r.args.thread ?? null, by: copy(by) ?? null, at: new Date(r.at).toISOString(), text: r.args.text,
    places: placesIn(r.args.text), via: null, byAgent: r.args.byAgent === true, moved: false, mine: true, rev: null, origin: null,
    reactions: [], mentions: [], unsent: true,
  });
  function forget(at) {
    gone.add(kept.splice(at, 1)[0].id);
    save();
  }
  /** A note was written after all (an answer, late too, or a read): not kept any more. `thread`: tell the watchers. */
  function settle(id, thread) {
    const at = kept.findIndex((r) => r.id === id);
    if (at < 0) return;
    forget(at);
    if (idOk(thread)) emit({ type: 'thread', thread, change: 'note', mark: '', sent: id });
  }
  /** A good read, looked through for notes of ours that the server holds (the header: one note is one row). */
  function seen(a) {
    if (!flying.size && !kept.length) return;
    const has = (t, n) => {
      if (!isObj(t) || !idOk(t.id) || !isObj(n) || n.mine !== true || !isClientId(n.origin)) return;
      const fly = flying.get(n.origin);
      if (fly && !fly.a) fly.done((fly.a = { ok: true, thread: copy(t), note: copy(n), repeated: true }));
      settle(n.origin, t.id);
    };
    if (isObj(a.thread)) for (const n of Array.isArray(a.notes) ? a.notes : []) has(a.thread, n);
    for (const t of Array.isArray(a.threads) ? a.threads : []) if (isObj(t)) has(t, t.first);
  }
  // closed when the reader is not known. No writer: kept in this page before any `info` answered, shown until one does
  const mineToSee = (r) => (r.who ? !!me && r.who === me.id : me === undefined);

  async function sending(name, a, record) {
    const by = me;
    if (by === undefined) ask('info', {}, timeoutMs); // a lost note should have its writer
    await ready();
    const id = isObj(a) && isClientId(a.clientId) ? a.clientId : null;
    if (!id) return ask(name, a, timeoutMs);
    // an answer in the very turn the wait is given up has `landed`
    let landed = null;
    const late = (x) => {
      if (x.ok !== true) return;
      landed = x;
      settle(id, isObj(x.thread) ? x.thread.id : null);
    };
    // the send, or a read that shows its note (`seen`), whichever is first
    const fly = { a: null };
    const shown = new Promise((done) => (fly.done = done));
    if (!flying.has(id)) flying.set(id, fly);
    let out = await Promise.race([ask(name, a, timeoutMs, late), shown]);
    if (flying.get(id) === fly) flying.delete(id);
    out = fly.a || out; // seen in the turn the send failed: seen wins
    if (out.ok === true) {
      settle(id);
      return out;
    }
    if (landed) return landed;
    if (out.code !== 'not_available') return out; // a refusal in words: nothing was written, the box keeps the text
    let r = record || kept.find((x) => x.id === id);
    const who = by === undefined ? first : by;
    if (!r) {
      r = keptNote({ id, call: name, args: a, at: now(), who: who && who.id });
      // nobody's, or full: the box keeps the text
      if (!r || who === null || kept.length >= UNSENT_MAX) return out;
      kept.push(r);
      own.add(id);
      gone.delete(id);
      save();
    }
    return { ...out, unsent: true, note: noteOf(r, who) };
  }

  const pending = new Map(); // clientId -> the send on its way: a second press joins it
  const source = {
    info: () => reading('info', {}),
    async ask(what) {
      const a = await ask('ask', isObj(what) ? what : {}, 0);
      if (a.ok === true && a.decided === 'now') {
        if (a.read !== true) cache.clear();
        emit({ type: 'access', mayRead: a.read === true, mayWrite: a.write === true });
      }
      if (a.ok === true && a.read === true) arm();
      return a;
    },
    open: (q) => reading('open', q),
    list: (q) => reading('list', q),
    thread: (q) => reading('thread', q),
    origins: (q) => ask('origins', typeof q === 'string' ? { thread: q } : q, timeoutMs),
    watch(fn) {
      if (typeof fn !== 'function') return () => {};
      watchers.add(fn);
      arm();
      return () => {
        watchers.delete(fn);
        if (watchers.size) return;
        const w = live;
        live = null;
        if (w && w.stop) end(w.stop);
      };
    },
    add: (a) => sending('add', a),
    answer: (a) => sending('answer', a),
    setDone: (a) => ask('setDone', a, timeoutMs),
    remove: (a) => ask('remove', a, timeoutMs),
    setPlace: (a) => ask('setPlace', a, timeoutMs),
    move: (a) => ask('move', a, isObj(a) && a.step === 'begin' ? 0 : timeoutMs),

    /**
     * The notes of this person that were not sent: all of them, or those of `{ thread }`, `{ origin }` or
     * `{ new: { grp, targets } }` (a thread that does not exist yet). Note-shaped, with `unsent: true` and `clientId`.
     */
    async unsent(q) {
      await ready();
      const w = isObj(q) ? q : null;
      const fresh = w && isObj(w.new) ? w.new : null;
      return kept
        .filter(mineToSee)
        .filter((r) => !w || (fresh ? r.call === 'add' && r.args.grp === fresh.grp && r.args.targets[0] === (Array.isArray(fresh.targets) ? fresh.targets[0] : undefined) : r.call === 'answer' && ((idOk(w.thread) && r.args.thread === w.thread) || (idOk(w.origin) && r.args.origin === w.origin))))
        .map((r) => noteOf(r, me));
    },
    /** Send a kept note again under its own id. The server answers a note it has with `repeated: true`: never two. */
    async sendAgain(clientId) {
      await ready();
      const r = kept.find((x) => x.id === clientId);
      if (!r) return refuse('not_found');
      if (!mineToSee(r)) return refuse('not_yours');
      if (!pending.has(r.id)) pending.set(r.id, sending(r.call, r.args, r).finally(() => pending.delete(r.id)));
      return pending.get(r.id);
    },
    /** Forget a kept note (the person's own choice). True when there was one. */
    async drop(clientId) {
      await ready();
      const at = kept.findIndex((x) => x.id === clientId && mineToSee(x));
      if (at < 0) return false;
      forget(at);
      return true;
    },
  };
  return source;
}
