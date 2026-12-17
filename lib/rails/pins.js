/**
 * The pin layer: comments as pins on a canvas, a page or a sheet (TEAM-CHAT unit E0, 2026-12-15; PLAN-editors
 * "What is common", item 3).
 *
 * WHAT IT IS. The kit's pin drawing, lifted out and put on the chat rails. Six editors pin comments to a place (a
 * region of a PDF page, a cell, a slide, a shape, a clip). Each knows two things nobody else can: where a place is
 * on screen now (`rectOf`), and which place is under a point (`placeAt`). Everything else is the same for all of
 * them and is here: the pin, its count, the popover with the thread (the chat parts' thread in its small form),
 * dragging a pin to a new place, placing a new one, asking for the app's right to read.
 *
 * WHY A READER CAN COMMENT NOW. The old pins were records in the live document, and a reader's room is read only.
 * These pins are threads of the project's discussion: writing one touches no document, so the only question is the
 * person's right to write in the discussion, which the host answers.
 *
 * NOTHING FROM DATA BECOMES MARKUP OR STYLE. Nodes come from the chat parts' `el` and `icon`. The only style values
 * set here are numbers this file computed (positions in px) and a colour computed from a hash of an id.
 *
 * A PLACE IS HOSTILE INPUT. A thread may carry a place another window, another version or a hand-written call made.
 * `rectOf` is the app's and must answer null for anything it does not recognise; a pin without a rectangle is not
 * drawn. A thread is fixed to its group: a drag that ends in another group is not taken.
 */
import { attr, clear, el, icon, initialsOf, isGroup, isPlace, mountThread } from '../chat/index.js';
import { linkButton } from './places.js';
import { say } from './texts.js';

const POP_W = 280;
const NUDGE = 6;
const DRAG_PX = 4;

const okRect = (r) => !!r && typeof r === 'object' && [r.x, r.y, r.w, r.h].every((n) => typeof n === 'number' && Number.isFinite(n));

export function mountPins(into, opts) {
  let o = { ...(opts || {}) };
  let dead = false;
  let open = null; // a thread id, or { new: { grp, place } }
  let placing = false;
  let onPlaced = null;
  let part = null; // the mounted thread part
  let partOf = null; // what it shows
  let drag = null;
  let note = '';
  let noteTimer = null;
  const doc = into.ownerDocument;

  const hint = el('div', { class: 'rr-hint', hidden: true, role: 'status' });
  const region = el('div', { class: 'rr-region', hidden: true });
  const pins = el('div', { class: 'rr-pin-list' });
  const allow = el('button', { type: 'button', class: 'rr-allow', hidden: true });
  const popBody = el('div', { class: 'rr-pop-body rc' });
  const popSay = el('span', { class: 'rr-say', role: 'status' });
  const popBar = el('div', { class: 'rr-bar', hidden: true });
  const pop = el('div', { class: 'rr-pop', hidden: true }, popBody, popBar);
  const root = el('div', { class: 'rr rr-pins' }, hint, region, pins, allow, pop);
  into.appendChild(root);

  const texts = () => (o.rail && o.rail.texts) || o.texts || null;
  const rectOf = (place) => {
    if (!isPlace(place) || typeof o.rectOf !== 'function') return null;
    try {
      const r = o.rectOf(place);
      return okRect(r) ? r : null;
    } catch {
      return null;
    }
  };
  const hit = (ev) => {
    if (typeof o.placeAt !== 'function') return null;
    try {
      const h = o.placeAt({ clientX: ev.clientX, clientY: ev.clientY });
      return h && typeof h === 'object' && isGroup(h.grp) && isPlace(h.place) ? { grp: h.grp, place: h.place } : null;
    } catch {
      return null;
    }
  };
  const pinPoint = (r) => ({ x: r.x + r.w + NUDGE, y: r.y });
  const openId = () => (typeof open === 'string' ? open : null);
  const openPlace = () => {
    if (!open) return null;
    if (typeof open === 'string') {
      const rec = o.store.get(open);
      return rec ? rec.place : null;
    }
    return open.new.place;
  };

  function tell(sentence) {
    note = sentence || '';
    popSay.textContent = note;
    clearTimeout(noteTimer);
    if (note) noteTimer = setTimeout(() => tell(''), 4000);
  }

  function closePart() {
    if (part) {
      try {
        part.destroy();
      } catch {
        /* the part is gone already */
      }
    }
    part = null;
    partOf = null;
    clear(popBody);
  }

  function setOpen(next) {
    const was = openId();
    open = next;
    if (typeof o.onOpen === 'function' && was !== openId()) {
      try {
        o.onOpen(openId());
      } catch {
        /* the app's own handler */
      }
    }
    render();
  }

  function mountPart() {
    const key = typeof open === 'string' ? open : open ? `new:${open.new.grp}:${open.new.place}` : null;
    if (key === partOf) return;
    closePart();
    if (!open) return;
    partOf = key;
    const thread = typeof open === 'string' ? open : { new: { grp: open.new.grp, targets: [open.new.place] } };
    part = mountThread(popBody, {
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
        if (id && typeof open !== 'string') {
          // The pane goes on as that thread (the part did so itself); the pin layer follows without a second mount.
          open = id;
          partOf = id;
          if (typeof o.onOpen === 'function') o.onOpen(id);
          render();
        }
      },
      ...(typeof o.people === 'function' ? { people: o.people } : { at: false }),
    });
  }

  /** Where the popover and the hint may sit, in the layer's own coordinates. */
  function boundsNow() {
    let b = null;
    try {
      b = typeof o.bounds === 'function' ? o.bounds() : null;
    } catch {
      b = null;
    }
    if (!b || ![b.left, b.right, b.top, b.bottom].every(Number.isFinite)) b = { left: 0, right: Math.max(into.clientWidth, POP_W + 16), top: 0, bottom: Math.max(into.clientHeight, 200) };
    return b;
  }

  function layoutPop() {
    const place = openPlace();
    const r = place ? rectOf(place) : null;
    attr(pop, 'hidden', !open || !r);
    attr(region, 'hidden', !open || !r || !(r.w > 1 && r.h > 1));
    if (!open || !r) return;
    if (r.w > 1 && r.h > 1) {
      region.style.left = `${r.x}px`;
      region.style.top = `${r.y}px`;
      region.style.width = `${r.w}px`;
      region.style.height = `${r.h}px`;
    }
    const p = pinPoint(r);
    const b = boundsNow();
    let left = p.x + 20 + POP_W > b.right ? p.x - POP_W - 34 : p.x + 20;
    left = Math.max(b.left + 4, Math.min(left, b.right - POP_W - 4));
    const top = Math.max(b.top + 4, Math.min(p.y - 30, b.bottom - 160));
    pop.style.left = `${Math.round(left)}px`;
    pop.style.top = `${Math.round(top)}px`;
    pop.style.maxHeight = `${Math.max(160, Math.round(b.bottom - top - 4))}px`;
  }

  function pinNode(rec, r, isNew) {
    const p = pinPoint(r);
    const name = rec ? rec.by.name : '';
    const btn = el('button', {
      type: 'button',
      class: 'rr-pin',
      'data-thread': rec ? rec.id : null,
      'data-open': rec && openId() === rec.id ? '1' : isNew ? '1' : null,
      'data-done': rec && rec.resolved ? '1' : null,
      'data-new': isNew ? '1' : null,
      'aria-label': isNew ? say(texts(), 'rail.newPin') : say(texts(), 'rail.pinBy', { name }),
      title: isNew ? say(texts(), 'rail.newPin') : say(texts(), 'rail.pinBy', { name }),
    }, isNew ? icon('plus') : initialsOf(name).slice(0, 1) || icon('message-square'), rec && rec.count > 1 ? el('span', { class: 'rr-badge' }, String(Math.min(rec.count, 99))) : null);
    btn.style.left = `${Math.round(p.x)}px`;
    btn.style.top = `${Math.round(p.y)}px`;
    if (rec) btn.style.setProperty('--rr-c', rec.by.color);
    return btn;
  }

  function render() {
    if (dead) return;
    const rail = o.rail;
    const info = rail && rail.info && rail.info.ok === true ? rail.info : null;
    const canAskRead = !!info && !rail.mayRead && info.why === 'needs_read' && !!info.canAsk && info.canAsk.read === true;
    attr(allow, 'hidden', !canAskRead);
    if (canAskRead) {
      clear(allow);
      allow.appendChild(icon('message-square'));
      allow.appendChild(doc.createTextNode(say(texts(), 'rail.allow')));
    }
    attr(hint, 'hidden', !placing);
    if (placing) {
      hint.textContent = say(texts(), 'rail.placing');
      const b = boundsNow();
      hint.style.left = `${Math.round(b.left + 8)}px`;
      hint.style.top = `${Math.round(b.top + 8)}px`;
    }

    clear(pins);
    if (rail && rail.mayRead) {
      for (const rec of o.store.threads()) {
        if (rec.draft) continue;
        if (rec.resolved && o.showDone !== true && openId() !== rec.id) continue;
        const r = rectOf(rec.place);
        if (!r) continue;
        pins.appendChild(pinNode(rec, r, false));
      }
    }
    if (open && typeof open !== 'string') {
      const r = rectOf(open.new.place);
      if (r) pins.appendChild(pinNode(null, r, true));
    }
    if (typeof open === 'string' && o.store.state() === 'ok' && !o.store.get(open)) {
      open = null; // the thread was removed elsewhere
    }
    mountPart();
    clear(popBar);
    const place = openPlace();
    const link = place && typeof o.linkOf === 'function' ? linkButton({ texts: texts(), onCopy: () => o.linkOf(place) }) : null;
    if (link) popBar.appendChild(link);
    popBar.appendChild(popSay);
    attr(popBar, 'hidden', !link && !note);
    layoutPop();
  }

  // ---- placing a new pin ----
  // No overlay element: an editor's stage scrolls, zooms and is transformed, and an overlay sized to "the layer"
  // covers the wrong box in half of them. While placing, the next press anywhere in the document is asked of the
  // app (`placeAt`); a press that is on no place (a toolbar, a menu) passes through untouched.
  const onPlacePress = async (ev) => {
    if (!placing || dead) return;
    if (ev.target && typeof ev.target.closest === 'function' && ev.target.closest('.rr-pop, .rr-pin')) return;
    const h = hit(ev);
    if (!h) return;
    ev.stopPropagation();
    ev.preventDefault();
    const done = onPlaced;
    placing = false;
    onPlaced = null;
    if (o.rail && !o.rail.mayWrite) {
      // The press is still fresh: the host's own dialog may be raised from it.
      const yes = await o.rail.ask({ write: true });
      if (dead) return;
      if (!yes) {
        tell(say(texts(), 'rail.viewOnly'));
        if (typeof done === 'function') done();
        render();
        return;
      }
    }
    if (typeof done === 'function') done();
    setOpen({ new: h });
  };
  doc.addEventListener('pointerdown', onPlacePress, true);

  allow.addEventListener('click', async () => {
    const yes = await o.rail.ask({ read: true });
    if (dead) return;
    if (yes) await o.store.reload();
    render();
  });

  // ---- pins: a press opens, a drag moves ----
  const pinOf = (target) => (target && typeof target.closest === 'function' ? target.closest('.rr-pin') : null);
  pins.addEventListener('pointerdown', (ev) => {
    const btn = pinOf(ev.target);
    if (!btn) return;
    ev.stopPropagation();
    const id = btn.getAttribute('data-thread');
    const rec = id ? o.store.get(id) : null;
    const may = !!rec && rec.mine && !!o.rail && o.rail.mayWrite && typeof o.placeAt === 'function';
    drag = { id, btn, sx: ev.clientX, sy: ev.clientY, moved: false, may, left: btn.style.left, top: btn.style.top };
    try {
      btn.setPointerCapture(ev.pointerId);
    } catch {
      /* no capture in this browser: the drag ends on the layer's pointerup */
    }
  });
  pins.addEventListener('pointermove', (ev) => {
    const d = drag;
    if (!d || !d.may) return;
    if (!d.moved && Math.abs(ev.clientX - d.sx) < DRAG_PX && Math.abs(ev.clientY - d.sy) < DRAG_PX) return;
    d.moved = true;
    attr(d.btn, 'data-drag', '1');
    d.btn.style.left = `${Math.round(parseFloat(d.left) + ev.clientX - d.sx)}px`;
    d.btn.style.top = `${Math.round(parseFloat(d.top) + ev.clientY - d.sy)}px`;
  });
  const endDrag = async (ev) => {
    const d = drag;
    drag = null;
    if (!d) return;
    if (!d.moved) {
      if (d.id) setOpen(openId() === d.id ? null : d.id);
      return;
    }
    const rec = o.store.get(d.id);
    const h = hit(ev);
    if (!rec || !h || h.grp !== rec.grp) {
      if (h && rec) tell(say(texts(), 'rail.otherGroup'));
      render(); // back where it was
      return;
    }
    await o.store.setPlace(d.id, h.place, 0);
    render();
  };
  pins.addEventListener('pointerup', endDrag);
  pins.addEventListener('pointercancel', () => {
    drag = null;
    render();
  });
  pins.addEventListener('click', (ev) => {
    // Keyboard and assistive presses arrive as a click without pointer events.
    if (ev.detail !== 0) return;
    const btn = pinOf(ev.target);
    const id = btn ? btn.getAttribute('data-thread') : null;
    if (id) setOpen(openId() === id ? null : id);
  });

  const onKey = (ev) => {
    if (ev.key !== 'Escape') return;
    if (placing) {
      const done = onPlaced;
      placing = false;
      onPlaced = null;
      if (typeof done === 'function') done();
      render();
    }
  };
  doc.addEventListener('keydown', onKey);
  pop.addEventListener('pointerdown', (ev) => ev.stopPropagation());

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
      closePart();
      render();
    },
    layout() {
      if (dead) return;
      // Rectangles moved (zoom, a re-render of the page): pins are cheap, the open thread part is not touched.
      const keep = partOf;
      render();
      if (keep !== partOf) layoutPop();
    },
    open(id) {
      setOpen(typeof id === 'string' && id ? (o.store.get(id) ? o.store.get(id).id : id) : null);
    },
    opened: openId,
    /**
     * A new thread at a place the APP names (a button of its own: "New comment" on the whole slide), without a
     * press on the stage. The same checks as a press: a place or a group that is not one is refused, and so is a
     * place with no rectangle now (nothing would be drawn: the app shows the place first). A person who may not
     * write yet is asked by the host first, as for a press. True when the draft opened or the host is being asked.
     */
    begin(a) {
      if (dead || !a || typeof a !== 'object' || !isGroup(a.grp) || !isPlace(a.place) || !rectOf(a.place)) return false;
      const h = { grp: a.grp, place: a.place };
      const done = onPlaced;
      placing = false;
      onPlaced = null;
      if (typeof done === 'function') done();
      if (o.rail && !o.rail.mayWrite) {
        Promise.resolve()
          .then(() => o.rail.ask({ write: true }))
          .then((yes) => {
            if (dead) return;
            if (yes) setOpen({ new: h });
            else {
              tell(say(texts(), 'rail.viewOnly'));
              render();
            }
          })
          .catch(() => {});
        return true;
      }
      setOpen({ new: h });
      return true;
    },
    setPlacing(on, done) {
      placing = on === true;
      onPlaced = placing && typeof done === 'function' ? done : null;
      render();
    },
    destroy() {
      dead = true;
      clearTimeout(noteTimer);
      unsub();
      doc.removeEventListener('keydown', onKey);
      doc.removeEventListener('pointerdown', onPlacePress, true);
      closePart();
      root.remove();
    },
  };
}
