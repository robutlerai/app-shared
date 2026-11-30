/**
 * Prompt-free UI primitives — sandboxed iframes silently swallow
 * window.prompt/alert/confirm (no `allow-modals`), so every input flow uses
 * these in-DOM popovers/dialogs instead. Pure DOM (no React): the flows are
 * imperative and ephemeral, same pattern as the slash menu.
 */

let openEl = null;

/** Popover/toast mount root. Embedders that render the editor inside a
 *  fullscreen/overlay container stamp `data-docskit-root` on it so floating
 *  UI (popovers, toasts) stacks INSIDE that container instead of body —
 *  otherwise a fullscreened host swallows them. Default: document.body. */
const popRoot = () => document.querySelector('[data-docskit-root]') || document.body;

function closeOpen() { if (openEl) { openEl.remove(); openEl = null; document.removeEventListener('pointerdown', onDocDown, true); } }
function onDocDown(e) { if (openEl && !openEl.contains(e.target)) closeOpen(); }

/**
 * Anchored form popover. fields: [{ name, label, value?, placeholder?, type? }].
 * Resolves with { values } on submit, null on dismiss. `extra` appends
 * action buttons: [{ label, value }] — resolves { action, values }.
 */
export function promptPopover({ anchor, title, fields, submitLabel = 'OK', extra = [], danger }) {
  return new Promise((resolve) => {
    closeOpen();
    const pop = document.createElement('div');
    pop.className = 'ui-pop';
    pop.innerHTML = `
      ${title ? `<div class="ui-pop-title">${title}</div>` : ''}
      ${(fields || []).map((f) => `
        <label class="ui-field"><span>${f.label || ''}</span>
          <input name="${f.name}" type="${f.type || 'text'}" placeholder="${f.placeholder || ''}" autocomplete="off" spellcheck="false" />
        </label>`).join('')}
      <div class="ui-pop-actions">
        ${danger ? `<button class="ui-btn danger" data-act="${danger.value}">${danger.label}</button>` : ''}
        <span class="spacer"></span>
        ${extra.map((x) => `<button class="ui-btn" data-act="${x.value}">${x.label}</button>`).join('')}
        <button class="ui-btn primary" data-act="__submit">${submitLabel}</button>
      </div>`;
    popRoot().appendChild(pop);
    openEl = pop;
    // position near the anchor rect, clamped to the viewport
    const r = anchor && anchor.getBoundingClientRect ? anchor.getBoundingClientRect() : anchor || { left: innerWidth / 2 - 130, bottom: 120, top: 100 };
    pop.style.left = Math.max(8, Math.min(r.left, innerWidth - pop.offsetWidth - 8)) + 'px';
    pop.style.top = Math.min(r.bottom + 8, innerHeight - pop.offsetHeight - 8) + 'px';
    (fields || []).forEach((f) => { const inp = pop.querySelector(`input[name="${f.name}"]`); if (inp && f.value != null) inp.value = f.value; });
    const first = pop.querySelector('input');
    if (first) setTimeout(() => { first.focus(); first.select(); }, 10);
    const values = () => Object.fromEntries([...pop.querySelectorAll('input')].map((i) => [i.name, i.value]));
    const done = (result) => { closeOpen(); resolve(result); };
    pop.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter' && e.target.tagName === 'INPUT') done({ action: '__submit', values: values() });
      if (e.key === 'Escape') done(null);
    });
    pop.addEventListener('click', (e) => {
      const b = e.target.closest('[data-act]');
      if (b) done({ action: b.dataset.act, values: values() });
    });
    setTimeout(() => document.addEventListener('pointerdown', onDocDown, true), 20);
  });
}

/** Anchored MENU popover: items [{ label, value, hint?, on? (bool) }]. */
export function menuPopover({ anchor, items, title }) {
  return new Promise((resolve) => {
    closeOpen();
    const pop = document.createElement('div');
    pop.className = 'ui-pop ui-menu';
    pop.innerHTML = `${title ? `<div class="ui-pop-title">${title}</div>` : ''}
      ${items.map((it) => it === '-' ? '<div class="ui-sep"></div>' :
        `<button class="ui-row${it.on ? ' on' : ''}" data-v="${it.value}"><span>${it.label}</span>${it.hint ? `<span class="ui-hint">${it.hint}</span>` : ''}</button>`).join('')}`;
    popRoot().appendChild(pop);
    openEl = pop;
    const r = anchor && anchor.getBoundingClientRect ? anchor.getBoundingClientRect() : anchor;
    pop.style.left = Math.max(8, Math.min(r.left, innerWidth - pop.offsetWidth - 8)) + 'px';
    pop.style.top = Math.min(r.bottom + 6, innerHeight - pop.offsetHeight - 8) + 'px';
    const done = (v) => { closeOpen(); resolve(v); };
    pop.addEventListener('click', (e) => { const b = e.target.closest('[data-v]'); if (b) done(b.dataset.v); });
    pop.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Escape') done(null); });
    setTimeout(() => document.addEventListener('pointerdown', onDocDown, true), 20);
  });
}

/** Centered modal dialog; `render(body, close)` fills the body. */
export function openDialog({ title, render, width = 420 }) {
  closeOpen();
  const wrap = document.createElement('div');
  wrap.className = 'ui-dialog-wrap';
  wrap.innerHTML = `<div class="ui-dialog" style="width:${width}px">
    <div class="ui-dialog-head">${title}<span class="spacer"></span><button class="ui-x">✕</button></div>
    <div class="ui-dialog-body"></div></div>`;
  popRoot().appendChild(wrap);
  const close = () => wrap.remove();
  wrap.addEventListener('pointerdown', (e) => { if (e.target === wrap) close(); });
  wrap.querySelector('.ui-x').addEventListener('click', close);
  wrap.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Escape') close(); });
  render(wrap.querySelector('.ui-dialog-body'), close);
  return close;
}

/** Tiny toast (bottom center). */
export function toast(msg) {
  const t = document.createElement('div');
  t.className = 'ui-toast';
  t.textContent = msg;
  popRoot().appendChild(t);
  setTimeout(() => { t.style.opacity = '0'; setTimeout(() => t.remove(), 400); }, 2200);
}

/* ---------------------------------------------------- frame-safe scroll --- */

/**
 * Native scrollIntoView CROSSES same-origin iframe boundaries — inside the
 * portal canvas it drags the host page along and scrolls the widget chrome
 * out of view. These helpers scroll ONLY containers inside this document.
 */
export function scrollDocTo(el, opts = {}) {
  if (!el) return;
  const scroller = (el.closest && el.closest('.docs-scroller')) || document.querySelector('.docs-scroller');
  if (!scroller || !scroller.contains(el)) return;
  const er = el.getBoundingClientRect();
  const sr = scroller.getBoundingClientRect();
  const offset = (opts.block === 'start') ? 28 : Math.max(16, (sr.height - er.height) / 2);
  const top = Math.max(0, scroller.scrollTop + (er.top - sr.top) - offset);
  const from = scroller.scrollTop;
  const dist = top - from;
  if (Math.abs(dist) < 2) return;
  // Smooth glide with a STALL GUARD: rAF is throttled/paused in background
  // portal iframes, so a pure animation can hang mid-flight. Every frame
  // re-arms a short watchdog; if frames stop coming (or never start), the
  // watchdog jumps straight to the target — the scroll must always land.
  if (opts.instant) { scroller.scrollTop = top; return; }
  const dur = Math.min(450, 140 + Math.abs(dist) * 0.2);
  const t0 = performance.now();
  const ease = (x) => 1 - Math.pow(1 - x, 3);
  let done = false;
  let guard = 0;
  const finish = () => { if (!done) { done = true; clearTimeout(guard); scroller.scrollTop = top; } };
  const arm = () => { clearTimeout(guard); guard = setTimeout(finish, 150); };
  const step = (now) => {
    if (done) return;
    const k = Math.min(1, (now - t0) / dur);
    scroller.scrollTop = from + dist * ease(k);
    if (k >= 1) { done = true; clearTimeout(guard); return; }
    arm();
    requestAnimationFrame(step);
  };
  arm();
  requestAnimationFrame(step);
}

/** Keyboard-nav dropdowns: keep the selected row visible WITHIN the list. */
export function scrollNearestIn(container, el) {
  if (!container || !el) return;
  const c = container.getBoundingClientRect();
  const e = el.getBoundingClientRect();
  if (e.top < c.top) container.scrollTop += e.top - c.top;
  else if (e.bottom > c.bottom) container.scrollTop += e.bottom - c.bottom;
}
