/*
 * READ-ONLY (viewer) enforcement for collab widgets.
 *
 * `host.collab` mints a token whose `role` is `reader` whenever the viewer
 * cannot write the underlying content — a view-only share link, most commonly.
 * The collab pod DROPS a reader's doc writes but still delivers presence and
 * awareness, so from inside the app a reader's session looks completely
 * healthy: peers appear, cursors move, the editor accepts input.
 *
 * That combination is a data-loss trap. A reader who is allowed to type edits a
 * LOCAL-ONLY doc: nothing reaches the room, nobody sees it, and it is gone on
 * reload. Observed 2026-07-25 — a collaborator typed a full paragraph into a
 * shared document, the header read "All changes saved" the whole time, and the
 * text vanished on the next load.
 *
 * Every collab app must therefore do two things, and this module is the shared
 * implementation of both so they are worded and behave identically:
 *
 *   1. NEUTRALISE its write surface  → blockWrites(api, [...methods])
 *   2. SAY WHY                       → READER_NOTICE / mountReaderBanner (a
 *                                       closable card; the kit topbar's "View
 *                                       only" chip is the persistent cue)
 *
 * Blocking is an explicit method list rather than anything clever: a guard that
 * silently misses a mutation path is worse than no guard, because it looks like
 * it works. Listing the methods makes the coverage auditable.
 */

/** True when this session's collab token is a read-only viewer. */
export function isReaderToken(tok) {
  return !!(tok && tok.role === 'reader');
}

/**
 * The ONE wording every app uses. Plain language: no "role", no "token", no
 * "CRDT" — the viewer only needs to know they cannot edit and what to do next.
 */
export const READER_NOTICE =
  'You have view access, so changes can’t be saved here. Ask the owner for edit access to make changes.';

/**
 * Replace the named methods with no-ops that report instead of mutating.
 *
 * Returns the SAME object (apps hold references to it), so this is a mutation
 * of the api surface, not a wrapper you have to thread through. `onBlocked` is
 * called with the attempted method name the first time and on every attempt
 * after, so callers can surface a toast without tracking state themselves.
 */
export function blockWrites(api, methods, onBlocked) {
  if (!api || !Array.isArray(methods)) return api;
  for (const name of methods) {
    if (typeof api[name] !== 'function') continue;
    api[name] = function blocked() {
      try { onBlocked && onBlocked(name); } catch (_) {}
      return undefined;
    };
  }
  return api;
}

/**
 * Neutralise LOCAL writes to shared Yjs types (the chokepoint for canvas apps,
 * which mutate `Y.Map` / `Y.Array` directly rather than through a model api).
 *
 * Shadows the mutating methods on the given INSTANCES. Remote updates and merges
 * are unaffected: the provider and `Y.applyUpdate` write through Yjs internals,
 * not these methods. So a reader still receives everything live, still cold-seeds,
 * still reconciles an offline store — they just cannot originate a change.
 *
 * Pass the same types the app observes for its document state.
 */
export function freezeYTypes(types, onBlocked) {
  const MUTATORS = ['set', 'delete', 'clear', 'insert', 'push', 'unshift', 'applyDelta', 'deleteRange'];
  for (const t of types || []) {
    if (!t) continue;
    for (const m of MUTATORS) {
      if (typeof t[m] !== 'function') continue;
      Object.defineProperty(t, m, {
        configurable: true,
        writable: true,
        value: function blocked() { try { onBlocked && onBlocked(m); } catch (_) {} return undefined; },
      });
    }
  }
  return types;
}

// lucide eye / info / x, inline (bundles carry no icon font).
const NOTICE_ICONS = {
  eye: '<path d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0"/><circle cx="12" cy="12" r="3"/>',
  info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/>',
  x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
};
const svg = (paths, size) =>
  '<svg xmlns="http://www.w3.org/2000/svg" width="' + size + '" height="' + size + '" viewBox="0 0 24 24" fill="none" ' +
  'stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + paths + '</svg>';

/** Session memory of a closed notice. Throws on an opaque sandbox origin: then it simply shows again next load. */
function noticeKey(className, text) { return 'collab-notice-closed:' + className + ':' + text; }
function wasClosed(key) { try { return !!window.sessionStorage.getItem(key); } catch (_) { return false; } }
function rememberClosed(key) { try { window.sessionStorage.setItem(key, '1'); } catch (_) {} }

/**
 * Mount a persistent notice (the read-only notice, or an app's own, e.g. the
 * "showing the copy on this device" one) into a vanilla app shell.
 *
 * A small CARD at the bottom left that the person can CLOSE, never a strip
 * across the top. The strip it replaces was fixed to the top of the frame,
 * full width, above everything and click-through, so it sat on every app's
 * topbar (document title, the View only chip, faces, Share) and could not be
 * dismissed (reported on a view-only Writer document, 2026-09-18). Google Docs
 * says "View only" in its toolbar and Word puts a message bar in the layout;
 * neither covers the controls. Here the kit topbar's "View only" chip is the
 * persistent cue, and this card says why, once: closing it is remembered for
 * the session (per notice text), so a reload does not bring it back.
 *
 * Several notices stack in one column. Apps whose bottom edge is busy (sheet
 * tabs, a timeline) can lift the column with `--collab-notice-bottom` on
 * :root. Idempotent per className: calling it twice does not stack copies.
 */
export function mountReaderBanner(container, text, className = 'collab-reader-banner') {
  if (!container) return null;
  const doc = container.ownerDocument || document;
  if (doc.querySelector('.' + className)) return null;
  const message = text || READER_NOTICE;
  const key = noticeKey(className, message);
  if (wasClosed(key)) return null;

  let stack = doc.querySelector('.collab-notice-stack');
  if (!stack) {
    stack = doc.createElement('div');
    stack.className = 'collab-notice-stack';
    stack.style.cssText = [
      'position:fixed', 'left:16px', 'bottom:var(--collab-notice-bottom,44px)', 'z-index:60',
      'display:flex', 'flex-direction:column', 'gap:8px', 'align-items:flex-start',
      'max-width:min(380px,calc(100vw - 32px))', 'pointer-events:none',
    ].join(';');
    container.appendChild(stack);
  }

  const el = doc.createElement('div');
  el.className = className + ' collab-notice';
  el.setAttribute('role', 'status');
  el.style.cssText = [
    'display:flex', 'align-items:flex-start', 'gap:10px', 'pointer-events:auto',
    'padding:9px 8px 9px 12px', 'border-radius:10px', 'border:1px solid #f1dca6',
    'background-color:#fff8e6', 'color:#6b4e05', 'box-shadow:0 6px 20px rgba(20,23,38,.14)',
    'font-family:system-ui,-apple-system,sans-serif', 'font-size:12.5px', 'font-weight:500',
    'line-height:1.45', 'text-align:left',
  ].join(';');

  const icon = doc.createElement('span');
  icon.style.cssText = 'flex:none;display:inline-flex;margin-top:1px';
  icon.innerHTML = svg(className === 'collab-reader-banner' ? NOTICE_ICONS.eye : NOTICE_ICONS.info, 16);

  const msg = doc.createElement('span');
  msg.className = 'collab-notice-text';
  msg.style.cssText = 'flex:1;min-width:0';
  msg.textContent = message;

  const close = doc.createElement('button');
  close.type = 'button';
  close.className = 'collab-notice-close';
  close.setAttribute('aria-label', 'Dismiss');
  close.title = 'Dismiss';
  close.style.cssText = [
    'flex:none', 'display:inline-flex', 'align-items:center', 'justify-content:center',
    'width:22px', 'height:22px', 'margin:-2px 0 0', 'padding:0', 'border:0', 'border-radius:6px',
    'background-color:transparent', 'color:inherit', 'cursor:pointer', 'opacity:.75',
  ].join(';');
  close.innerHTML = svg(NOTICE_ICONS.x, 14);
  close.addEventListener('click', () => {
    rememberClosed(key);
    el.remove();
    if (!stack.childElementCount) stack.remove();
  });

  el.append(icon, msg, close);
  stack.appendChild(el);
  return el;
}

/**
 * One-line toast for a blocked write attempt, so a reader who clicks around
 * gets an answer at the moment they try rather than only from the banner.
 * Throttled — a drag can fire hundreds of blocked calls a second.
 */
export function createBlockedToast(container, text) {
  let node = null;
  let until = 0;
  return function show() {
    const now = Date.now();
    if (now < until) return;
    until = now + 2500;
    if (!node) {
      node = document.createElement('div');
      node.className = 'collab-reader-toast';
      node.style.cssText = [
        'position:fixed', 'bottom:18px', 'left:50%', 'transform:translateX(-50%)',
        'z-index:60', 'padding:7px 14px', 'border-radius:10px',
        'font:600 12px/1.4 system-ui,sans-serif', 'background:rgba(20,20,20,.9)',
        'color:#fff', 'pointer-events:none', 'transition:opacity .2s', 'max-width:80%',
      ].join(';');
      (container || document.body).appendChild(node);
    }
    node.textContent = text || READER_NOTICE;
    node.style.opacity = '1';
    setTimeout(() => { if (node) node.style.opacity = '0'; }, 2200);
  };
}
