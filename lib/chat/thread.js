/**
 * One thread: its head, its notes, the box to answer.
 *
 * From top to bottom: the title and a close mark, a mark to set it done or open it again, the first note, a thin
 * rule with "6 replies", the notes, "Reply" at the bottom.
 *
 * THE RULES IT KEEPS.
 *   - A failed read is never "empty". `not_available`, a throw or no answer keeps what is drawn and says
 *     "Not connected" with a way to try again. Only `not_found` (and a `removed` push) says the thread is gone.
 *   - A right taken back closes the part AT ONCE (the `access` push): the notes leave the document and the
 *     app's `onClose` is called. Nothing a person may no longer read stays on the screen.
 *   - Nobody's text becomes markup: every row is message.js over dom.js.
 *   - No card of its own: `tile: true` asks for the tile.
 *   - An answer older than the moment the part was shut never draws. `shut()` turns
 *     the generation `gen`; every read and every press that waits for the source (`load`, `loadEarlier`, `remove`,
 *     `toggleDone`, `boot`) checks it after the wait.
 *
 * THE HEAD: a small context row (the thread mark, the places the thread is about as
 * chips, the done mark, the close mark) and under it the title in bold = the first words of the thread, with a
 * place read as its chip's name. In an app's card (no `tile`) the first note stands right under it and says the
 * same words, so there the title is drawn only while the first note is not loaded. The group keeps its name.
 *
 * A NEW THREAD is the same part with `thread: { new: { grp, targets, threadId? } }`: the places as chips, no notes,
 * the box. The first send makes the thread and the part goes on as that thread.
 *
 * NOTES THAT WERE NOT SENT. A source that keeps them (`frameSource`: `unsent`,
 * `sendAgain`, `drop`) is asked with every read. They are drawn under the notes, marked "Not sent", each with
 * "Send again" (the same id goes out again, so the note can never be doubled) and "Discard". They are the
 * person's own words and stay on the screen while there is no connection; a right taken back takes them off the
 * screen like everything else (they stay kept: the right may come back).
 * ONE NOTE IS ONE ROW. The source stops keeping a note once a read shows it
 * (source.js); the part itself never draws a kept note under a note of the person with the same id (`origin`).
 * A new thread whose first note turns out to be written (a push with `sent`) goes on as that thread; what is in the
 * box goes along, and another kept note of the same new place stays on the screen.
 *
 * WHILE NOT CONNECTED. A failed read that carries `stale` (the source's last good answer to the same
 * question) is drawn when nothing is on the screen yet, and the line says from when it is. It is never drawn over
 * something newer, and a failure without it leaves the pane as it was: "Not connected", never "empty".
 *
 * The handle has `put(place)` and `setPicking(on)` of its box beside `{ update, destroy }`, because
 * the app that mounts a thread, not a box, still has to add chips from its canvas.
 */
import { attr, clear, el, fill, icon } from './dom.js';
import { askChip, forgetChips, placeChip, wordsOf } from './chip.js';
import { mountComposer } from './composer.js';
import { messageRow } from './message.js';
import { firstSentence, isPlace, placesIn, tailGap } from './pieces.js';
import { fmt, plural, refusalText, timeText } from './texts.js';

const GONE = new Set(['not_found']);
const SHUT = new Set(['no_session', 'not_readable', 'needs_read', 'forbidden_owner', 'forbidden_org', 'home_file']);

export function mountThread(into, opts) {
  let o = { ...(opts || {}) };
  let dead = false;
  let id = typeof o.thread === 'string' ? o.thread : null;
  let fresh = id ? null : o.thread && typeof o.thread === 'object' && o.thread.new && typeof o.thread.new === 'object' ? o.thread.new : null;
  let begun = fresh; // the place this pane began at: its kept notes stay in sight when the pane goes on as a thread
  let data = null; // { thread, notes, prev }
  let info = null;
  let composer = null;
  let loading = false;
  let again = false;
  let right = null; // what a push said of the rights while a read was on its way: newer than that read's answer
  let gone = false;
  let gen = 0; // turned by every shut(): an answer asked for before it never draws
  let waiting = []; // the person's notes that were not sent
  const owed = new Set(); // their ids: the app hears `onSent` when one shows up among the notes after all
  const told = new Set(); // and hears it once
  let blocks = null; // blocks.js, loaded when an agent's answer is first drawn
  let asked = false;

  const title = el('h2', { class: 'rc-title', dir: 'auto' });
  const doneBtn = el('button', { type: 'button', class: 'rc-mark rc-done', hidden: true });
  const closeBtn = el('button', { type: 'button', class: 'rc-mark rc-close' }, icon('x'));
  const moved = el('p', { class: 'rc-line rc-moved', hidden: true });
  const targets = el('div', { class: 'rc-targets', hidden: true });
  const earlier = el('button', { type: 'button', class: 'rc-link rc-earlier', hidden: true });
  const first = el('div', { class: 'rc-first', role: 'list' });
  const rule = el('div', { class: 'rc-rule', hidden: true });
  const notes = el('div', { class: 'rc-notes', role: 'list' });
  const unsent = el('div', { class: 'rc-notes rc-unsent', role: 'list', hidden: true });
  const status = el('div', { class: 'rc-line rc-status', role: 'status', 'aria-live': 'polite', hidden: true });
  const end = el('div', { class: 'rc-end', 'aria-hidden': 'true' });
  const scroll = el('div', { class: 'rc-scroll' }, moved, first, earlier, rule, notes, unsent, status, end);
  const foot = el('div', { class: 'rc-foot' });
  const ctx = el('div', { class: 'rc-ctx' }, el('span', { class: 'rc-ctx-mark', 'aria-hidden': 'true' }, icon('message-square')), targets, doneBtn, closeBtn);
  const root = el('div', { class: 'rc rc-thread', role: 'group' }, el('div', { class: 'rc-head' }, ctx, title), scroll, foot);

  const common = () => ({ source: o.source, texts: o.texts, size: o.size, chipOf: o.chipOf, onPlace: o.onPlace, me: info && info.me });
  const call = async (fn) => {
    try {
      const a = await fn();
      return a && typeof a === 'object' ? a : { ok: false, code: 'not_available' };
    } catch {
      return { ok: false, code: 'not_available' };
    }
  };

  function say(sentence, tone, retry) {
    attr(status, 'hidden', !sentence);
    attr(status, 'data-tone', tone || null);
    fill(status, sentence || '', sentence && retry ? el('button', { type: 'button', class: 'rc-btn', on: { click: () => load() } }, fmt(o.texts, 'state.retry')) : null);
  }

  function shut() {
    gen += 1;
    data = null;
    attr(end, 'data-gap', null);
    waiting = [];
    owed.clear();
    told.clear();
    for (const n of [first, notes, targets, unsent]) clear(n);
    for (const n of [moved, targets, earlier, rule, doneBtn, unsent]) attr(n, 'hidden', true);
    if (composer) composer.destroy();
    composer = null;
    clear(foot);
  }

  function dressHead() {
    attr(root, 'data-size', o.size === 'small' ? 'small' : 'full');
    attr(root, 'class', `rc rc-thread${o.tile === true ? ' rc-tile' : ''}`);
    attr(closeBtn, 'aria-label', fmt(o.texts, 'thread.close'));
    attr(closeBtn, 'title', fmt(o.texts, 'thread.close'));
    attr(earlier, 'hidden', !(data && data.prev));
    fill(earlier, fmt(o.texts, 'thread.earlier'));
    const t = data && data.thread;
    const places = t ? (Array.isArray(t.targets) ? t.targets.map((x) => x && x.place) : []) : fresh && Array.isArray(fresh.targets) ? fresh.targets : [];
    // the title is the thread's first words, a place in them read as its chip; never the chip alone
    const said = t ? wordsOf(t.first && t.first.text, 120, common()) : null;
    // a thread that is there but not read (loading, refused, not connected) has no name yet: no line, never "New thread"
    const name = (w) => firstSentence(w) || (id && !gone ? '' : fmt(o.texts, gone ? 'thread.gone' : 'thread.newTitle'));
    const put = (w) => {
      fill(title, name(w));
      attr(title, 'title', w ? name(w) : null);
      attr(root, 'aria-label', name(w) || null);
    };
    put(said ? said.now : '');
    attr(title, 'hidden', !!t && o.tile !== true && !data.prev);
    if (said) {
      const at = gen;
      said.then.then((w) => {
        if (!dead && at === gen && data && data.thread === t && w !== said.now) put(w);
      });
    }
    const canWrite = !!(info && info.mayWrite);
    // a reader who may not write still sees that a thread is done; the mark is then not pressable
    attr(doneBtn, 'hidden', !t || (!canWrite && t.done !== true));
    attr(doneBtn, 'disabled', !canWrite);
    if (t) {
      const label = !canWrite && t.done ? fmt(o.texts, 'list.stateDone') : fmt(o.texts, t.done ? 'thread.reopen' : 'thread.setDone');
      attr(doneBtn, 'aria-label', label);
      attr(doneBtn, 'title', t.done && t.doneBy && typeof t.doneBy.name === 'string' ? `${fmt(o.texts, 'thread.doneBy', { name: Array.from(t.doneBy.name).slice(0, 80).join('') })}. ${label}` : label);
      attr(doneBtn, 'aria-pressed', String(t.done === true));
      attr(doneBtn, 'data-done', t.done === true ? '1' : null);
      fill(doneBtn, icon('circle-check'));
    }
    clear(targets);
    for (const p of places.filter(isPlace).slice(0, 16)) targets.appendChild(placeChip(p, common()));
    attr(targets, 'hidden', !targets.firstChild);
  }

  function dressFoot() {
    const canWrite = !!(info && info.mayWrite) && (!!id || !!fresh) && !gone;
    if (!canWrite) {
      if (composer) composer.destroy();
      composer = null;
      // A reader without the right to write (`view_only`) gets words, never a box.
      fill(foot, info && info.mayRead && !info.mayWrite && !gone ? el('p', { class: 'rc-line rc-composer' }, refusalText(o.texts, { code: info.why === 'needs_write' ? 'needs_write' : 'view_only' })) : null);
      return;
    }
    const c = { ...common(), thread: id, new: id ? null : fresh, onUnsent, draftKey: id ? `t:${id}` : `n:${fresh.grp}:${Array.isArray(fresh.targets) ? fresh.targets[0] : ''}`, slot: o.slot, people: o.people, at: o.at, onPicking: o.onPicking, onSent, carry: true };
    if (composer) composer.update(c);
    else {
      clear(foot);
      composer = mountComposer(foot, c);
    }
  }

  function row(n) {
    return messageRow(n, { ...common(), blocks, onLink: o.onLink, onRemove: info && info.mayWrite ? remove : null });
  }

  /**
   * An agent's answer is in the thread: load what draws it, once, and draw again when it is here (a thread without an
   * agent never loads it). Until then, and if it cannot be loaded, the answer is words.
   */
  function wantBlocks(list) {
    if (asked || !list.some((n) => n && n.by && n.by.kind === 'agent')) return;
    asked = true;
    Promise.all([import('./blocks.js'), import('./agent-css.js')]).then(
      ([b, css]) => {
        if (dead) return;
        blocks = b;
        css.putAgentCssBeside(into);
        if (data) draw(false);
      },
      () => {},
    );
  }

  /** The source's kept notes for this thread, or for the thread that is being begun. Never a throw. */
  async function kept() {
    const out = [];
    for (const which of [id && { thread: id }, begun && { new: begun }]) {
      try {
        const list = which && typeof o.source.unsent === 'function' ? await o.source.unsent(which) : null;
        if (Array.isArray(list)) out.push(...list.filter((n) => n && typeof n === 'object' && typeof n.clientId === 'string'));
      } catch {
        /* none of these */
      }
    }
    return out.slice(0, 50);
  }

  function drawUnsent() {
    const by = info && info.me ? info.me : null;
    // one note, one row: what the thread shows as written is not drawn again as "Not sent"
    const have = new Set((data && Array.isArray(data.notes) ? data.notes : []).map((n) => (n && n.mine === true ? n.origin : null)));
    const list = waiting.filter((n) => !have.has(n.clientId));
    for (const n of waiting) owed.add(n.clientId);
    fill(unsent, list.map((n) => messageRow({ ...n, by: n.by || by }, { ...common(), unsent: { again: () => sendAgain(n), drop: () => drop(n) } })));
    attr(unsent, 'hidden', !list.length);
  }

  async function sendAgain(n) {
    const at = gen;
    const a = await call(() => o.source.sendAgain(n.clientId));
    if (dead || at !== gen) return;
    if (a.ok === true && a.note) {
      waiting = waiting.filter((x) => x.clientId !== n.clientId);
      drawUnsent();
      return onSent(a.note, a, n.clientId);
    }
    say(a.unsent === true ? fmt(o.texts, 'state.notConnected') : refusalText(o.texts, a), a.unsent === true ? 'warn' : 'danger');
    if (a.code === 'not_found') refreshUnsent();
  }

  async function drop(n) {
    const at = gen;
    owed.delete(n.clientId);
    await call(async () => ({ ok: await o.source.drop(n.clientId) }));
    if (!dead && at === gen) refreshUnsent();
  }

  async function refreshUnsent(stick) {
    const at = gen;
    const list = await kept();
    if (dead || at !== gen) return;
    waiting = list;
    drawUnsent();
    if (stick) toEnd();
  }

  /** The box handed a note to the source's keeping: it shows under the notes at once. */
  function onUnsent(n) {
    if (dead) return;
    // a read may show it written before it is ever drawn as kept: it is owed an `onSent` from now
    if (n && typeof n.clientId === 'string') owed.add(n.clientId);
    refreshUnsent(true);
  }

  function draw(stick) {
    const t = data.thread;
    const list = Array.isArray(data.notes) ? data.notes : [];
    const head = t.first && typeof t.first === 'object' ? t.first : list[0];
    const rest = list.filter((n) => n && head && n.id !== head.id);
    const wasMoved = (head && head.moved === true) || rest.some((n) => n.moved === true);
    attr(moved, 'hidden', !wasMoved);
    fill(moved, wasMoved ? fmt(o.texts, 'thread.moved') : '');
    fill(first, head ? row(head) : null);
    const replies = Math.max(0, (Number(t.notes) || 0) - 1);
    attr(rule, 'hidden', replies === 0);
    fill(rule, plural(o.texts, 'thread.reply', replies));
    fill(notes, rest.map(row));
    wantBlocks(list);
    drawUnsent();
    dressHead();
    dressFoot();
    // a kept note that is among the notes after all WAS sent: the app hears it once, as for any send
    for (const n of list) if (n && n.mine === true && owed.has(n.origin)) tell(n.origin, n);
    if (stick) {
      toEnd();
      // The chips get their names a moment later and the notes grow by them: go to the end again then, unless
      // the reader has moved meanwhile, or the newest note sits half under the box.
      const at = gen;
      const was = scroll.scrollTop;
      const places = [...new Set(list.flatMap((n) => placesIn(n && typeof n.text === 'string' ? n.text : '')))].slice(0, 64);
      if (places.length) {
        Promise.all(places.map((p) => askChip(o.chipOf, p))).then(() => {
          if (!dead && at === gen && scroll.scrollTop === was) toEnd();
        });
      }
    }
  }

  /**
   * Open at the newest note. When the top edge then cuts a note so that only its tail shows (a lone reaction pill
   * under the head), a little room is added under the last note and the view goes
   * down by it, so the first thing read is the start of a note.
   */
  function toEnd() {
    attr(end, 'data-gap', null);
    scroll.scrollTop = scroll.scrollHeight;
    const top = scroll.scrollTop;
    if (!(top > 0)) return;
    const rows = [...first.children, ...notes.children].map((n) => ({ top: n.offsetTop - scroll.offsetTop, bottom: n.offsetTop - scroll.offsetTop + n.offsetHeight }));
    const gap = tailGap(rows, top);
    if (gap > 0) {
      attr(end, 'data-gap', String(gap));
      scroll.scrollTop = scroll.scrollHeight;
    }
  }

  async function load() {
    if (dead || !id) return;
    if (loading) {
      again = true;
      return;
    }
    loading = true;
    right = null;
    // until the first answer the card has no title and no note: one soft block says that something comes
    attr(scroll, 'aria-busy', data ? null : 'true');
    const at = gen;
    const [i, a] = await Promise.all([call(() => o.source.info()), call(() => o.source.thread({ thread: id, limit: 50 }))]);
    // asked AFTER the read: a note that was handed to the source's keeping while the read was on its way is in it
    const mine = await kept();
    loading = false;
    attr(scroll, 'aria-busy', null);
    if (dead) return;
    if (at !== gen) {
      // shut while this read was on its way (a right taken back, another thread): the answer is not drawn
      if (again) {
        again = false;
        load();
      }
      return;
    }
    // an outage is a closed answer too (`not_available`): it takes nothing away that a good one gave
    if (i.ok === true && !(info && i.why === 'not_available')) info = i;
    else if (!info && i.stale && i.stale.answer && i.stale.answer.ok === true) info = i.stale.answer;
    if (info && right) info = { ...info, ...right };
    waiting = mine;
    if (a.ok === true && a.thread) {
      const atEnd = !data || scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight < 24;
      gone = false;
      data = { thread: a.thread, notes: Array.isArray(a.notes) ? a.notes : [], prev: typeof a.prev === 'string' ? a.prev : null };
      say('');
      draw(atEnd);
    } else if (GONE.has(a.code)) {
      gone = true;
      shut();
      dressHead();
      say(fmt(o.texts, 'thread.gone'));
    } else if (SHUT.has(a.code)) {
      shut();
      dressHead();
      say(refusalText(o.texts, a));
    } else {
      // not_available and everything unknown: what is drawn stays, and it is said that it may be old. With nothing
      // drawn yet, the source's last good answer is, and the line says from when it is.
      const old = a.stale && a.stale.answer && a.stale.answer.ok === true && a.stale.answer.thread ? a.stale : null;
      if (!data && old) {
        data = { thread: old.answer.thread, notes: Array.isArray(old.answer.notes) ? old.answer.notes : [], prev: null };
        draw(true);
      } else drawUnsent();
      const from = old ? timeText(o.texts, old.at, o.now) : '';
      say(from ? fmt(o.texts, 'state.stale', { time: from }) : fmt(o.texts, 'state.notConnected'), 'warn', true);
    }
    if (again) {
      again = false;
      load();
    }
  }

  async function loadEarlier() {
    if (dead || !data || !data.prev || loading) return;
    const at = gen;
    const a = await call(() => o.source.thread({ thread: id, before: data.prev, limit: 50 }));
    if (dead || at !== gen || !data) return;
    if (a.ok !== true) return say(a.code === 'not_available' ? fmt(o.texts, 'state.notConnected') : refusalText(o.texts, a), 'warn');
    const known = new Set(data.notes.map((n) => n.id));
    data.notes = [...(Array.isArray(a.notes) ? a.notes : []).filter((n) => n && !known.has(n.id)), ...data.notes];
    data.prev = typeof a.prev === 'string' ? a.prev : null;
    const from = scroll.scrollHeight;
    draw(false);
    scroll.scrollTop += scroll.scrollHeight - from;
  }

  /** The app hears of a note once, whoever finds it written first: the answer, a second press, or a read. */
  function tell(key, note) {
    if (key && told.has(key)) return;
    told.add(key);
    if (typeof o.onSent === 'function') o.onSent(note);
  }

  function onSent(note, answer, key) {
    if (dead) return;
    if (!id && answer && answer.thread && typeof answer.thread.id === 'string') {
      id = answer.thread.id;
      fresh = null;
      data = { thread: answer.thread, notes: [note], prev: null };
      draw(true);
    }
    const sent = gen;
    load().then(() => {
      if (!dead && sent === gen) toEnd();
    });
    tell(key || note.origin, note);
  }

  async function remove(note) {
    const at = gen;
    const a = await call(() => o.source.remove({ thread: id, note: note.id }));
    if (dead || at !== gen) return;
    if (a.ok !== true) return say(refusalText(o.texts, a), 'danger');
    if (a.removed === 'thread') close();
    else load();
  }

  async function toggleDone() {
    if (!data) return;
    const at = gen;
    const a = await call(() => o.source.setDone({ thread: id, done: !data.thread.done }));
    if (dead || at !== gen || !data) return;
    if (a.ok !== true || !a.thread) return say(refusalText(o.texts, a), 'danger');
    data.thread = a.thread;
    say('');
    dressHead();
  }

  function close() {
    if (typeof o.onClose === 'function') o.onClose();
  }

  function onPush(p) {
    if (dead || !p || typeof p !== 'object') return;
    if (p.type === 'access') {
      if (p.mayRead === false) {
        // a grant taken back, a right lost: nothing stays on the screen, and no read on its way comes back
        again = false;
        info = info ? { ...info, mayRead: false, mayWrite: false } : info;
        shut();
        dressHead();
        fill(title, '');
        close();
      } else {
        // a right taken back takes the box and the presses away now, not when the next read is through
        right = { mayRead: true, mayWrite: p.mayWrite === true };
        info = info ? { ...info, ...right } : info;
        if (data) draw(false);
        else if (!id) dressFoot();
        if (id) load();
        else boot();
      }
    } else if (p.type === 'thread' && id && p.thread === id) {
      if (p.change === 'removed') {
        gone = true;
        shut();
        dressHead();
        say(fmt(o.texts, 'thread.gone'));
      } else {
        forgetChips(o.chipOf);
        load();
      }
    } else if (p.type === 'thread' && !id && fresh && typeof p.sent === 'string' && typeof p.thread === 'string' && p.thread && waiting.some((n) => n.clientId === p.sent)) {
      // the first note of this new thread was written after all (its answer was lost): go on as that thread
      id = p.thread;
      fresh = null;
      waiting = [];
      load();
    } else if (p.type === 'moved' || p.type === 'resync') {
      if (id) load();
      else refreshUnsent();
    }
  }

  async function boot() {
    dressHead();
    if (id) return load();
    const at = gen;
    const i = await call(() => o.source.info());
    if (dead || at !== gen) return;
    if (i.ok === true) info = i;
    dressHead();
    dressFoot();
    refreshUnsent();
    if (i.ok !== true) say(fmt(o.texts, 'state.notConnected'), 'warn');
    else if (!i.mayRead) say(refusalText(o.texts, { code: i.why || 'not_readable' }));
    else say('');
  }

  closeBtn.addEventListener('click', close);
  doneBtn.addEventListener('click', toggleDone);
  earlier.addEventListener('click', loadEarlier);
  root.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !e.defaultPrevented) {
      e.preventDefault();
      close();
    }
  });

  const unwatch = typeof o.source.watch === 'function' ? o.source.watch(onPush) : null;
  into.appendChild(root);
  boot();

  return {
    update(next) {
      if (dead) return;
      const n = next || {};
      const was = id;
      o = { ...o, ...n };
      if ('thread' in n) {
        const nid = typeof n.thread === 'string' ? n.thread : null;
        const nfresh = nid ? null : n.thread && typeof n.thread === 'object' && n.thread.new ? n.thread.new : null;
        if (nid !== was || (!nid && nfresh)) {
          shut();
          gone = false;
          id = nid;
          fresh = begun = nfresh;
          say('');
          boot();
          return;
        }
      }
      forgetChips(o.chipOf);
      if (data) draw(false);
      else {
        dressHead();
        dressFoot();
      }
    },
    destroy() {
      if (dead) return;
      dead = true;
      if (typeof unwatch === 'function') unwatch();
      if (composer) composer.destroy();
      if (root.parentNode) root.parentNode.removeChild(root);
    },
    put: (p) => (composer ? composer.put(p) : false),
    setPicking: (on) => {
      if (composer) composer.setPicking(on);
    },
    focus: () => {
      if (composer) composer.focus();
    },
  };
}
