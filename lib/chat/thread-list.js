/**
 * The threads of a project, or of some of its groups, as a list.
 *
 * One row a thread: the first place as a chip, the first note in one or two lines, who wrote last and when, the
 * number of notes, done or open. Above: the count of open threads and the filter Open, Done, All.
 *
 * WHAT IT ASKS. `open` for the open threads and the counts (the first page carries them), `list` for Done and All.
 * It reads again on every push of the watch that says something changed; a push carries no words, so nothing is
 * drawn from one.
 *
 * WHAT IT NEVER DOES.
 *   - Take a failure for "empty": `not_available`, a throw or no answer keeps the rows that are drawn and says
 *     "Not connected". An app that strips its pins on an empty answer must never get one from a failure, so
 *     `onCount` is not called then either.
 *   - Show a count or a name before a yes to read: a refusal clears the rows. `not_readable` shows nothing at all
 *     (one answer for every reason, and no hint which one). `needs_read` offers the one press that raises
 *     the host's own dialog (`ask`); the decision is never this part's.
 *   - Draw a card of its own: `tile: true` asks for the tile.
 *   - Draw an answer that is older than a right taken back. The `access` push with
 *     `mayRead: false` clears the rows AND turns the generation (`turn`), so a read that was already on its way
 *     is dropped, and so is a queued read.
 */
import { attr, clear, el, fill, icon } from './dom.js';
import { forgetChips, placeChip, wordsOf } from './chip.js';
import { authorName } from './message.js';
import { idAttr, isGroup, isoOf, isPlace } from './pieces.js';
import { fmt, plural, refusalText, timeText } from './texts.js';

const FILTERS = ['open', 'done', 'all'];

export function mountThreadList(into, opts) {
  let o = { ...(opts || {}) };
  let dead = false;
  let filter = FILTERS.includes(o.state) ? o.state : 'open';
  let threads = [];
  let next = null;
  let counts = null;
  let loading = false;
  let again = false;
  let turn = 0;
  let taken = 0; // how often the right to read was taken back

  const count = el('span', { class: 'rc-count' });
  const buttons = FILTERS.map((f) => el('button', { type: 'button', 'data-filter': f, on: { click: () => setFilter(f) } }));
  const filters = el('div', { class: 'rc-filter', role: 'group' }, buttons);
  const rows = el('ul', { class: 'rc-rows', role: 'list' });
  const status = el('div', { class: 'rc-line rc-status', role: 'status', 'aria-live': 'polite', hidden: true });
  const more = el('button', { type: 'button', class: 'rc-link rc-more', hidden: true, on: { click: () => load(false) } });
  const head = el('div', { class: 'rc-list-head' }, count, filters);
  const root = el('div', { class: 'rc rc-list' }, head, el('div', { class: 'rc-scroll' }, rows, status, more));

  const call = async (fn) => {
    try {
      const a = await fn();
      return a && typeof a === 'object' ? a : { ok: false, code: 'not_available' };
    } catch {
      return { ok: false, code: 'not_available' };
    }
  };
  const scope = () => (o.groups === 'all' ? { all: true } : { groups: Array.isArray(o.groups) ? o.groups.filter(isGroup) : [] });
  const chipOpts = () => ({ chipOf: o.chipOf, onPlace: o.onPlace, texts: o.texts });

  function say(sentence, tone, action) {
    attr(status, 'hidden', !sentence);
    attr(status, 'data-tone', tone || null);
    fill(status, sentence || '', action || null);
  }

  function dress() {
    attr(root, 'data-size', o.size === 'small' ? 'small' : 'full');
    attr(root, 'class', `rc rc-list${o.tile === true ? ' rc-tile' : ''}`);
    attr(filters, 'aria-label', fmt(o.texts, 'list.filter'));
    attr(rows, 'aria-label', fmt(o.texts, 'list.label'));
    buttons.forEach((b, i) => {
      fill(b, fmt(o.texts, `list.${FILTERS[i]}`));
      attr(b, 'aria-pressed', String(FILTERS[i] === filter));
    });
    fill(count, counts ? plural(o.texts, 'list.count', counts.open) : '');
    fill(more, fmt(o.texts, 'list.more'));
    attr(more, 'hidden', !next);
  }

  function row(t) {
    const firstNote = t.first && typeof t.first === 'object' ? t.first : {};
    const place = (Array.isArray(t.targets) ? t.targets : []).map((x) => x && x.place).find(isPlace);
    const unread = Number(t.unread) > 0;
    // a place in the first words reads as its chip does, first as an ellipsis, then by the app's name
    const said = wordsOf(firstNote.text, 160, chipOpts());
    const text = el('span', { class: 'rc-row-text', dir: 'auto' }, said.now || fmt(o.texts, 'list.noWords'));
    said.then.then((w) => {
      if (!dead && w && w !== said.now) fill(text, w);
    });
    const open = el(
      'button',
      { type: 'button', class: 'rc-row-open', on: { click: () => typeof o.onOpen === 'function' && o.onOpen(t.id) } },
      text,
      el('span', { class: 'rc-row-meta' }, el('span', { class: 'rc-name', dir: 'auto' }, authorName(t.lastBy, o.texts)), el('time', { class: 'rc-time', datetime: isoOf(t.lastAt) }, timeText(o.texts, t.lastAt, o.now)), el('span', null, plural(o.texts, 'list.note', Number(t.notes) || 0))),
    );
    return el(
      'li',
      { class: 'rc-row', 'data-thread': idAttr(t.id), 'data-unread': unread ? '1' : null },
      el(
        'div',
        { class: 'rc-row-top' },
        place ? placeChip(place, chipOpts()) : null,
        unread ? el('span', { class: 'rc-dot', role: 'img', 'aria-label': fmt(o.texts, 'list.unread') }) : null,
        t.done === true ? el('span', { class: 'rc-row-state', 'data-done': '1' }, icon('check'), fmt(o.texts, 'list.stateDone')) : null,
      ),
      open,
    );
  }

  function draw() {
    fill(rows, threads.map(row));
    dress();
  }

  function shut() {
    threads = [];
    next = null;
    counts = null;
    clear(rows);
    dress();
  }

  /** A right taken back: nothing stays, and nothing that was asked before this moment may draw. */
  function revoke() {
    turn += 1;
    taken += 1;
    again = false;
    shut();
    say('');
  }

  async function allow() {
    const at = taken;
    const a = await call(() => o.source.ask({ read: true }));
    if (dead || at !== taken) return;
    if (a.ok === true && a.read === true) load(true);
  }

  /** Read the first page again (`reset`), or the next one. What is drawn stays until the answer is here. */
  async function load(reset) {
    if (dead) return;
    if (loading) {
      again = again || reset;
      return;
    }
    const sc = scope();
    if (sc.groups && !sc.groups.length) {
      counts = { open: 0, done: 0 };
      threads = [];
      next = null;
      draw();
      say(fmt(o.texts, `list.empty.${filter}`));
      return;
    }
    loading = true;
    const mine = ++turn;
    const cursor = reset ? {} : { cursor: next };
    const listed = filter === 'open' ? null : call(() => o.source.list({ state: filter, ...sc, limit: 50, ...cursor }));
    const opened = filter === 'open' ? call(() => o.source.open({ ...sc, limit: 50, ...cursor })) : reset ? call(() => o.source.open({ ...sc, limit: 1 })) : null;
    const [a, c] = await Promise.all([listed || opened, opened]);
    loading = false;
    if (dead) return;
    if (mine === turn) {
      if (a.ok === true && Array.isArray(a.threads)) {
        if (c && c.ok === true && c.count) {
          counts = { open: Number(c.count.open) || 0, done: Number(c.count.done) || 0 };
          if (typeof o.onCount === 'function') o.onCount({ ...counts });
        }
        const known = new Set(reset ? [] : threads.map((t) => t.id));
        threads = [...(reset ? [] : threads), ...a.threads.filter((t) => t && typeof t === 'object' && !known.has(t.id))];
        next = typeof a.next === 'string' ? a.next : null;
        draw();
        say(threads.length ? '' : fmt(o.texts, `list.empty.${filter}`));
      } else if (a.code === 'not_readable') {
        shut();
        say('');
      } else if (a.code === 'needs_read') {
        shut();
        say(refusalText(o.texts, a), null, el('button', { type: 'button', class: 'rc-btn', on: { click: allow } }, fmt(o.texts, 'list.allow')));
      } else if (['no_session', 'forbidden_owner', 'forbidden_org', 'home_file', 'bad_group', 'too_many'].includes(a.code)) {
        shut();
        say(refusalText(o.texts, a));
      } else {
        // not_available and everything unknown: the rows stay, and nobody is told "empty". With no rows yet, the
        // source's last good answer to the same question is drawn, and the line says from when it is.
        const old = a.stale && a.stale.answer && a.stale.answer.ok === true && Array.isArray(a.stale.answer.threads) ? a.stale : null;
        if (old && reset && !threads.length) {
          threads = old.answer.threads.filter((t) => t && typeof t === 'object');
          draw();
        }
        const from = old ? timeText(o.texts, old.at, o.now) : '';
        say(from ? fmt(o.texts, 'state.stale', { time: from }) : fmt(o.texts, 'state.notConnected'), 'warn', el('button', { type: 'button', class: 'rc-btn', on: { click: () => load(true) } }, fmt(o.texts, 'state.retry')));
      }
    }
    if (again) {
      again = false;
      load(true);
    }
  }

  function setFilter(f) {
    if (dead || !FILTERS.includes(f) || f === filter) return;
    filter = f;
    dress();
    load(true);
  }

  function onPush(p) {
    if (dead || !p || typeof p !== 'object') return;
    if (p.type === 'access' && p.mayRead === false) {
      revoke();
    } else if (p.type === 'access' || p.type === 'thread' || p.type === 'resync' || p.type === 'moved') {
      forgetChips(o.chipOf);
      load(true);
    }
  }

  const unwatch = typeof o.source.watch === 'function' ? o.source.watch(onPush) : null;
  dress();
  into.appendChild(root);
  load(true);

  return {
    update(nextOpts) {
      if (dead) return;
      const n = nextOpts || {};
      o = { ...o, ...n };
      if (FILTERS.includes(n.state)) filter = n.state;
      forgetChips(o.chipOf);
      if ('groups' in n || 'state' in n || 'source' in n) load(true);
      else draw();
    },
    destroy() {
      if (dead) return;
      dead = true;
      if (typeof unwatch === 'function') unwatch();
      if (root.parentNode) root.parentNode.removeChild(root);
    },
    /** Read again now (the app knows something the watch does not). */
    reload: () => load(true),
  };
}
