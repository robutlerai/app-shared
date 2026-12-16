/**
 * The margin layer: comment cards packed beside a column of text (TEAM-CHAT unit E0, 2026-12-15; PLAN-editors
 * "What is common", item 4).
 *
 * WHY. Writer, Docs and Notes each carry their own copy of the same arithmetic: a card wants to sit at the height
 * of the words it is about, two cards must not overlap, and the card a person opened must stay exactly beside its
 * words while its neighbours give way. `packCards` is that arithmetic once, pure, and `mountMargin` draws the cards
 * with the chat parts: a closed card is the first note in two lines, the open card is the thread in its small form.
 *
 * The editor keeps what only it can know: where a place is (`topOf`), the highlight of the words, and which
 * threads belong in this column (`filter`). A place it does not recognise answers null and gets no card.
 */
import { attr, clear, el, isGroup, isPlace, messageRow, mountThread, plural } from '../chat/index.js';
import { linkButton } from './places.js';

/**
 * Tops for cards that each want `top` and are `height` tall. In the order of their wanted tops, never overlapping,
 * `gap` apart. Without an active card the first stays (not above `min`) and the rest are pushed down. With one, it
 * keeps its own top; the cards above it are pushed up, the ones below it down.
 */
export function packCards(items, opts) {
  const o = opts && typeof opts === 'object' ? opts : {};
  const gap = Number.isFinite(o.gap) ? o.gap : 8;
  const min = Number.isFinite(o.min) ? o.min : 0;
  const list = (Array.isArray(items) ? items : [])
    .filter((x) => x && typeof x.id === 'string' && Number.isFinite(x.top) && Number.isFinite(x.height))
    .map((x, i) => ({ id: x.id, want: x.top, h: Math.max(0, x.height), i }))
    .sort((a, b) => a.want - b.want || a.i - b.i);
  const at = typeof o.active === 'string' ? list.findIndex((x) => x.id === o.active) : -1;
  const tops = new Array(list.length);
  if (at < 0) {
    let floor = min;
    list.forEach((x, i) => {
      tops[i] = Math.max(x.want, floor);
      floor = tops[i] + x.h + gap;
    });
  } else {
    tops[at] = list[at].want;
    let ceil = tops[at] - gap;
    for (let i = at - 1; i >= 0; i -= 1) {
      tops[i] = Math.min(list[i].want, ceil - list[i].h);
      ceil = tops[i] - gap;
    }
    let floor = tops[at] + list[at].h + gap;
    for (let i = at + 1; i < list.length; i += 1) {
      tops[i] = Math.max(list[i].want, floor);
      floor = tops[i] + list[i].h + gap;
    }
  }
  return list.map((x, i) => ({ id: x.id, top: tops[i] }));
}

const CLOSED_H = 64;

export function mountMargin(into, opts) {
  let o = { ...(opts || {}) };
  let dead = false;
  let open = null; // thread id or { new: { grp, place } }
  let part = null;
  let partOf = null;
  const cards = new Map(); // id -> node
  const root = el('div', { class: 'rr-margin' });
  into.appendChild(root);

  const texts = () => (o.rail && o.rail.texts) || o.texts || null;
  const topOf = (place) => {
    if (!isPlace(place) || typeof o.topOf !== 'function') return null;
    try {
      const t = o.topOf(place);
      return typeof t === 'number' && Number.isFinite(t) ? t : null;
    } catch {
      return null;
    }
  };
  const openId = () => (typeof open === 'string' ? open : null);
  const NEW = 'rr:new';

  function closePart() {
    if (part) {
      try {
        part.destroy();
      } catch {
        /* gone already */
      }
    }
    part = null;
    partOf = null;
  }

  function setOpen(next) {
    const was = openId();
    open = next;
    if (typeof o.onActive === 'function' && was !== openId()) {
      try {
        o.onActive(openId());
      } catch {
        /* the app's own handler */
      }
    }
    render();
  }

  function openCard(node, key, thread, place) {
    const body = el('div', { class: 'rr-open rc' });
    node.appendChild(body);
    partOf = key;
    part = mountThread(body, {
      source: o.rail.source,
      texts: texts(),
      size: 'small',
      chipOf: o.chipOf,
      onPlace: (p) => {
        if (typeof o.onPlace === 'function' && isPlace(p)) o.onPlace(p);
      },
      thread,
      onClose: () => setOpen(null),
      onSent: (sent) => {
        const id = sent && typeof sent.thread === 'string' ? sent.thread : null;
        o.store.reload();
        if (id && typeof open !== 'string') setOpen(id);
        else layout();
      },
      ...(typeof o.people === 'function' ? { people: o.people } : { at: false }),
    });
    if (typeof o.linkOf === 'function' && place) node.appendChild(el('div', { class: 'rr-bar' }, linkButton({ texts: texts(), onCopy: () => o.linkOf(place) })));
  }

  function render() {
    if (dead) return;
    closePart();
    clear(root);
    cards.clear();
    const width = Number.isFinite(o.width) ? o.width : 270;
    const make = (id, isOpen, done) => {
      const node = el('div', { class: 'rr-card', 'data-card': id, 'data-open': isOpen ? '1' : null, 'data-done': done ? '1' : null });
      node.style.width = `${width}px`;
      cards.set(id, node);
      root.appendChild(node);
      return node;
    };
    if (o.rail && o.rail.mayRead) {
      for (const rec of o.store.threads()) {
        if (rec.draft) continue;
        if (typeof o.filter === 'function' && !o.filter(rec)) continue;
        const isOpen = openId() === rec.id;
        if (rec.resolved && o.showDone !== true && !isOpen) continue;
        if (topOf(rec.place) == null) continue;
        const node = make(rec.id, isOpen, rec.resolved);
        if (isOpen) openCard(node, rec.id, rec.id, rec.place);
        else {
          const first = rec.thread && rec.thread.first ? rec.thread.first : { text: rec.text };
          const row = messageRow(first, { texts: texts(), chipOf: o.chipOf, onPlace: () => {}, size: 'small', me: o.rail.me });
          node.appendChild(el('button', { type: 'button', class: 'rr-closed', on: { click: () => setOpen(rec.id) } }, row));
          if (rec.count > 1) node.appendChild(el('div', { class: 'rr-count' }, plural(texts(), 'thread.reply', rec.count - 1)));
        }
      }
    }
    if (open && typeof open !== 'string' && topOf(open.new.place) != null) {
      const node = make(NEW, true, false);
      openCard(node, NEW, { new: { grp: open.new.grp, targets: [open.new.place] } }, open.new.place);
    }
    layout();
  }

  function layout() {
    if (dead) return;
    const items = [];
    for (const [id, node] of cards) {
      const rec = id === NEW ? null : o.store.get(id);
      const place = id === NEW ? (open && typeof open !== 'string' ? open.new.place : null) : rec ? rec.place : null;
      const top = topOf(place);
      if (top == null) {
        attr(node, 'hidden', true);
        continue;
      }
      attr(node, 'hidden', false);
      items.push({ id, top, height: node.offsetHeight || CLOSED_H });
    }
    const active = typeof open === 'string' ? open : open ? NEW : null;
    for (const p of packCards(items, { gap: 8, active: cards.has(active) ? active : null })) cards.get(p.id).style.top = `${Math.round(p.top)}px`;
  }

  let unsub = o.store.subscribe(render);
  render();

  return {
    update(next) {
      const store = o.store;
      o = { ...o, ...(next || {}) };
      if (o.store !== store) {
        unsub();
        unsub = o.store.subscribe(render);
      }
      render();
    },
    layout,
    open(id) {
      const rec = typeof id === 'string' ? o.store.get(id) : null;
      setOpen(rec ? rec.id : null);
    },
    opened: openId,
    begin(a) {
      if (!a || !isGroup(a.grp) || !isPlace(a.place)) return false;
      setOpen({ new: { grp: a.grp, place: a.place } });
      return true;
    },
    destroy() {
      dead = true;
      unsub();
      closePart();
      root.remove();
    },
  };
}
