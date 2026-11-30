/**
 * arcade-lobby — the JOIN SURFACE shared by the collab-rail arcade games
 * (multisnake, bombers, edge-invaders).
 *
 * WHY THIS IS A NEW MODULE AND NOT MORE OF arcade-net.js
 * `?v=` is a CACHE KEY, not a version selector, so any edit to a shared module
 * forces its pin to move at EVERY import site in the same commit or clients run
 * a skewed mix. arcade-net.js is pinned `?v=2` by multisnake, bombers,
 * edge-invaders and vsblocks and `?v=8` by tank-arena: already divergent, so an
 * edit there means renumbering all five to one number and reseeding two apps
 * (tank-arena, on the game-rooms rail, and vsblocks) for code they never call.
 * arcade-net is also deliberately netcode only (connection, host election,
 * presence, directory) and its pure exports run node-side under
 * `pnpm test:widgets`; a clipboard and DOM surface changes its character. This
 * module is imported at `?v=1` by exactly three games, so it carries zero skew
 * risk today.
 *
 * WHY IT IS NOT AN IMPORT OF shared/game-lobby.js
 * That module (the board games' lobby) exports the same primitives and asks, at
 * its line 152, for the arcade games to share them. It is also 953 lines built
 * around a two-seat board-game lobby with seats, sticky rooms, CSS injection and
 * presence toasts, and the auto-bundler flattens a module WHOLE into every
 * bundle that references it. Three arcade bundles would carry all of it for the
 * ~60 lines below, and the arcade fleet would be welded to game-lobby's `?v=5`
 * pin so a later board-game bump silently strands the arcade copy. The intended
 * end state is one `shared/invite-kit.js` collapsing both in a single 7-site
 * bump once this surface has settled; until then the duplication is deliberate
 * and both copies are kept behaviourally identical (see arcade-lobby.test.mjs).
 *
 * Node-safe at module scope (no window/document reads outside functions) so the
 * pure parts run under `pnpm test:widgets`.
 */

export const LUCIDE = {
  copy: '<rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  globe: '<circle cx="12" cy="12" r="10"/><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20"/><path d="M2 12h20"/>',
  lock: '<rect width="18" height="11" x="3" y="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
  trophy: '<path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6"/><path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18"/><path d="M4 22h16"/><path d="M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22"/><path d="M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22"/><path d="M18 2H6v7a6 6 0 0 0 12 0V2Z"/>',
  'log-out': '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" x2="9" y1="12" y2="12"/>',
};

export const svg = (name, size) =>
  '<svg width="' + (size || 14) + '" height="' + (size || 14) + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'
  + (LUCIDE[name] || '') + '</svg>';

export const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

/**
 * The SAME code shape the collab token mint enforces
 * (the collab get-token route's parseRoomScopeId) and the rooms
 * service enforces (apps/game-rooms/src/room.ts). Checked here so a typo is a
 * hint in the lobby the player is already looking at, never a 400 rendered as a
 * raw server string. Before 2026-09-06 the entire client-side validation in all
 * three games was `if (c)`: an empty field was a literal no-op with no message,
 * no focus change and no console line, so a typo and a dead button looked
 * identical.
 */
export const CODE_RE = /^[A-Z0-9]{4,12}$/;

/** Player-facing copy. Agent-facing strings live in each game's command surface. */
export const S = {
  codeLabel: 'Room code · share to invite friends',
  copy: 'Copy link',
  copyCode: 'Copy code',
  copied: 'Link copied',
  copiedCode: 'Code copied',
  copyFailed: 'Select the code and copy it',
  badCode: 'A room code is 4 to 12 letters and digits.',
  joinFailed: 'Could not join that room. Check the code and try again.',
  joinDenied: 'You do not have access to this game.',
  joinBusy: 'Too many tries just now. Give it a moment and join again.',
  joinOffline: 'Playing together is unavailable right now. You can still play solo.',
  authFailed: 'Could not open that room. Go back and try the code again.',
  connecting: 'Connecting…',
  connectingSlow: 'Still connecting. Leave to go back to the lobby.',
  // Honest in BOTH readings, so it is safe to show on a correct join too: on
  // this rail a wrong-but-well-formed code cannot fail (the mint checks the
  // code's SHAPE, access and login, never that the room exists, and Hocuspocus
  // materialises the empty document on connect), so a typo lands you in a real
  // empty room that looks exactly like a friend who has not arrived yet.
  emptyRoom: 'Nobody here yet. If you typed a code, check it with your friend, or send them yours.',
  listConnecting: 'Looking for open games…',
  listUnavailable: 'Cannot reach the games list right now. A room code still works.',
  listEmpty: 'No open games yet. Hit Play to host one.',
  leave: 'Leave',
  publicRoom: 'Public room',
  privateRoom: 'Private room',
};

/** Trim + uppercase, then accept only what the service accepts. null = reject. */
export function normCode(v) {
  const c = typeof v === 'string' ? v.trim().toUpperCase() : '';
  return CODE_RE.test(c) ? c : null;
}

/**
 * The most natural way to answer "join with a code" is to paste the whole invite
 * link, not to retype characters out of the middle of it. That failed SILENTLY
 * and landed the player somewhere real: `maxlength="5"` clipped
 * `https://host/w/<id>#room=QUQ72` down to `https`, the handler uppercased it to
 * `HTTPS`, and CODE_RE accepts that as a well-formed 5-character code, so the
 * player joined a global room named HTTPS and saw an empty arena that looked
 * exactly like a friend who had not arrived (2026-09-06 two-account test, first
 * verified on the board games). Widening the field alone does NOT fix it: at 12
 * the link becomes `HTTPSMACB`, also valid. Pull `room=<CODE>` out of the text
 * FIRST, and only strip when there is no fragment.
 */
export function extractCode(raw) {
  const s = typeof raw === 'string' ? raw : '';
  const m = /room=([A-Za-z0-9]{4,12})/i.exec(s);
  if (m) return m[1].toUpperCase();
  return s.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12);
}

/**
 * A failed join in plain language. The bridge composes `${err.code}: ${message}`
 * (widget-bridge.tsx) and the SDK rethrows it verbatim, so without this the
 * player was shown `invalid_args: room scopeId must be "<contentId>:<CODE>"`
 * under the heading "Offline" while being perfectly online. Keep the raw string
 * for console.debug only.
 */
export function joinHint(err) {
  const raw = String((err && (err.message || err.code)) || '');
  const head = raw.split(':')[0].trim().toLowerCase();
  if (head === 'permission' || head === 'forbidden' || head === 'unauthorized') return S.joinDenied;
  if (head === 'rate_limited') return S.joinBusy;
  if (head === 'invalid_args' || head === 'bad_request' || head === 'not_found') return S.badCode;
  if (head === 'service_unavailable' || head === 'unavailable') return S.joinOffline;
  return S.joinFailed;
}

/**
 * What the directory advertisement should say this room's state is.
 *
 * The games carry three durable states: 'lobby', 'playing' and 'over'. The ads
 * used to map anything that was not 'lobby' to 'playing', and 'over' only
 * returns to 'lobby' through the agent-facing `restart` command, so a room that
 * finished ONE round advertised as "in round" forever: its row rendered with a
 * disabled Join button and quickPick (which filters on state === 'lobby')
 * refused to send "Play now" there either. That is the single largest reason a
 * live room never appeared as joinable in the 2026-09-06 test.
 */
export function adState(gameState) { return gameState === 'playing' ? 'playing' : 'lobby'; }

/** Today's join rule, unchanged: a waiting room with a free slot. */
export function roomJoinable(r) { return !!r && r.state === 'lobby' && (r.players | 0) < (r.max | 0); }

/**
 * The open-games list, in THREE states rather than one. Asserting "No open games
 * yet" while the directory is still connecting (or is unreachable) is a lie the
 * player cannot tell from the truth: directory() swallows every failure into an
 * offline stub whose list() returns [] forever.
 * status: 'connecting' | 'ready' | 'unavailable'
 */
export function roomListHtml(rooms, status) {
  if (status === 'unavailable') return '<p class="dim">' + esc(S.listUnavailable) + '</p>';
  const list = rooms || [];
  if (!list.length) return '<p class="dim">' + esc(status === 'ready' ? S.listEmpty : S.listConnecting) + '</p>';
  return list.map((r) =>
    '<div class="lobby-row"><span class="dim">' + esc(r.host) + ' · ' + (r.players | 0) + '/' + (r.max | 0)
    + (r.state === 'lobby' ? '' : ' · in round') + '</span>'
    + '<button class="ghost" data-code="' + esc(r.code) + '"' + (roomJoinable(r) ? '' : ' disabled') + '>Join</button></div>'
  ).join('');
}

/** A signature for the list, so a 4 s poll does not rebuild identical markup. */
export function roomListKey(rooms, status) {
  return status + '|' + (rooms || []).map((r) => r.code + ':' + r.players + ':' + r.state).join(',');
}

/* ------------------------------------------------------------------ */
/* Invite: what goes on the clipboard, and how it fails visibly       */
/* ------------------------------------------------------------------ */

/**
 * Whether a LINK is obtainable on this mount, decided BEFORE the button is
 * labelled. tank-arena renders "Copy link" unconditionally and only discovers
 * afterwards that it had nothing but the code (app.js:373 vs :439), so it can
 * promise a link and deliver a code.
 */
export function canInvite(host) {
  try {
    if (host && typeof host.shareLink === 'function') return true;
    const W = host && host.workspace;
    return !!(W && W.appUrl && W.contentId);
  } catch (_) { return false; }
}

/**
 * The one-click join link: host.shareLink() first (it already carries the
 * Layer-1 deeplink fragment written by arcade-net's setDeeplink('room=' + rc)),
 * else the canonical /w/<contentId>. The `#room=CODE` fragment is appended
 * either way, so the link is a JOIN link and not merely a link to the app.
 */
export async function inviteUrl(host, code) {
  const c = normCode(code);
  let url = '';
  try {
    if (host && typeof host.shareLink === 'function') {
      const r = await host.shareLink();
      if (r && r.url) url = String(r.url);
    }
  } catch (_) {}
  if (!url) {
    const W = host && host.workspace;
    const app = W && W.appUrl, id = W && W.contentId;
    if (app && id) url = String(app).replace(/\/+$/, '') + '/w/' + encodeURIComponent(String(id));
  }
  if (!url) return null;
  if (c) {
    const i = url.indexOf('#');
    const head = i >= 0 ? url.slice(0, i) : url;
    const params = new URLSearchParams(i >= 0 ? url.slice(i + 1) : '');
    params.set('room', c);
    url = head + '#' + params.toString();
  }
  return url;
}

/** Clipboard write with the execCommand fallback (a sandboxed frame may deny the async API). */
// The async clipboard API can HANG in a sandboxed frame: not reject, not
// resolve, just never settle (a browser test watched navigator.clipboard
// readText pin the renderer for 45s in this same sandbox). An unguarded
// `await` on it therefore never reaches the execCommand fallback and never
// reports a result, so the button sits on "Copy link" forever and reads as
// dead. That is exactly what a two-account pass found in all three arcade
// games on 2026-09-06. Race it, and treat "did not settle" as failure so the
// synchronous fallback still gets its turn.
const CLIP_TIMEOUT_MS = 1200;
function withTimeout(p, ms) {
  return Promise.race([
    Promise.resolve(p).then(() => true, () => false),
    new Promise((resolve) => setTimeout(() => resolve(false), ms)),
  ]);
}

export async function copyText(text) {
  const t = String(text == null ? '' : text);
  if (!t) return false;
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard && navigator.clipboard.writeText) {
      if (await withTimeout(navigator.clipboard.writeText(t), CLIP_TIMEOUT_MS)) return true;
    }
  } catch (_) {}
  try {
    if (typeof document === 'undefined') return false;
    const ta = document.createElement('textarea');
    ta.value = t; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return !!ok;
  } catch (_) { return false; }
}

/** The button's label for each of the three states, chosen from canShare up front. */
export function copyLabel(state, canShare) {
  if (state === 'copied') return canShare ? S.copied : S.copiedCode;
  if (state === 'failed') return S.copyFailed;
  return canShare ? S.copy : S.copyCode;
}

/** The panel block: label, the code itself (user-select:all), and one copy control. */
export function codeBlockHtml(code, { canShare = false, copyState = 'idle', label = S.codeLabel } = {}) {
  return '<div class="roomcode-wrap"><div class="roomcode-label">' + esc(label) + '</div>'
    + '<div class="roomcode-row"><span class="roomcode">' + esc(code) + '</span>'
    + '<button class="subbtn' + (copyState === 'failed' ? ' bad' : '') + '" type="button" data-act="copy">'
    + svg(copyState === 'copied' ? 'check' : 'copy', 14) + esc(copyLabel(copyState, canShare)) + '</button></div></div>';
}

/**
 * The compact header control, reachable DURING a match. Once a round starts the
 * waiting panel is gone, which is precisely when a friend asks for the code.
 */
export function headerCodeHtml(code, { canShare = false, copyState = 'idle' } = {}) {
  return '<span class="rcode">room ' + esc(code) + '</span>'
    + '<button class="icon-btn" type="button" data-act="copy" title="' + esc(copyLabel(copyState, canShare)) + '">'
    + svg(copyState === 'copied' ? 'check' : 'copy', 13) + '</button>';
}

/**
 * Run one copy. `onState` is called with 'copied' or 'failed' and then 'idle'
 * after the hold. A DENIED clipboard must say so: tank-arena reverts to its
 * starting label on failure, which reads exactly like a dead button. Failure
 * holds longer than success because it has something to read.
 */
export async function runCopy({ host, code, canShare, onState }) {
  const set = (s) => { try { if (onState) onState(s); } catch (_) {} };
  let text = code;
  // Same hazard as the clipboard call below: inviteUrl awaits host.shareLink(),
  // a postMessage RPC across the sandbox boundary that can fail to settle. Cap
  // it and fall back to the bare code, which is always copyable, rather than
  // leaving the button stuck mid-await with no feedback.
  if (canShare) {
    try {
      const url = await Promise.race([
        Promise.resolve(inviteUrl(host, code)).catch(() => null),
        new Promise((resolve) => setTimeout(() => resolve(null), CLIP_TIMEOUT_MS)),
      ]);
      text = url || code;
    } catch (_) { text = code; }
  }
  const ok = await copyText(text);
  set(ok ? 'copied' : 'failed');
  const ms = ok ? 1600 : 2600;
  return new Promise((resolve) => setTimeout(() => { set('idle'); resolve(ok); }, ms));
}

/**
 * Repaint a container only when what it should show actually changed, so a
 * per-frame paint loop (multisnake and bombers repaint on rAF) cannot wipe the
 * copy confirmation inside its own hold window.
 */
export function paintInto(node, key, html, onCopy) {
  if (!node) return;
  if (node.dataset.alk === key) return;
  node.dataset.alk = key;
  node.innerHTML = html;
  const b = node.querySelector('[data-act="copy"]');
  if (b && onCopy) b.onclick = onCopy;
}

/* ------------------------------------------------------------------ */
/* Join input + hints                                                  */
/* ------------------------------------------------------------------ */

export function setHint(node, msg) {
  if (!node) return;
  node.textContent = msg || '';
  node.style.display = msg ? '' : 'none';
}

/**
 * Sanitise as the player types AND on paste. Paste needs its own handler: the
 * browser applies `maxlength` BEFORE the `input` event fires, so by the time an
 * input-only sanitiser runs the invite link has already been chopped and no
 * longer contains `room=`.
 */
export function bindCodeInput(input, onSubmit) {
  if (!input) return;
  input.addEventListener('input', () => { const v = extractCode(input.value); if (v !== input.value) input.value = v; });
  input.addEventListener('paste', (ev) => {
    let raw = '';
    try { raw = ((ev.clipboardData || (typeof window !== 'undefined' && window.clipboardData)) || { getData: () => '' }).getData('text') || ''; } catch (_) { return; }
    if (!raw) return;
    ev.preventDefault();
    input.value = extractCode(raw);
  });
  if (onSubmit) input.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); onSubmit(); } });
}

/* ------------------------------------------------------------------ */
/* Directory: retry, and a state the list can tell the truth about     */
/* ------------------------------------------------------------------ */

/**
 * arcade-net's directory() converts EVERY failure into an offline stub whose
 * list() returns [] and whose advertise() is a no-op. It was resolved exactly
 * once per mount, so a client that lost the race (contentId not yet resolved, a
 * 429 from the 20-joins/min mint limiter, an esm.sh import hiccup) was blind for
 * the life of the mount, silently never advertised its own room, and still told
 * the player there were no open games. Bounded backoff, and the caller is told
 * which of the three states it is in.
 *
 * Deliberately small: ADR-0030 moves this fleet onto the game-rooms rail, where
 * the service owns listings, so the Yjs directory plumbing is throwaway. What
 * survives that migration is the presentation (roomListHtml's three states) and
 * the joinability mapping (adState).
 */
export async function openDirectory(net, host, { onStatus, attempts = 4, baseDelayMs = 1500, sleep } = {}) {
  const wait = sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
  const say = (s) => { try { if (onStatus) onStatus(s); } catch (_) {} };
  say('connecting');
  for (let i = 0; i < attempts; i++) {
    let d = null;
    try { d = await net.directory(host); } catch (_) { d = null; }
    if (d && d.online) { say('ready'); return d; }
    if (i < attempts - 1) await wait(baseDelayMs * Math.pow(2, i));
  }
  say('unavailable');
  return null;
}

/**
 * "Joined" means SYNCED, not "the token minted". connectRoom() returns as soon
 * as the token is minted and the provider is constructed; HocuspocusProvider
 * does not await its socket. So a rejected token or a dead collab pod produced
 * NO error at all: the game painted its ordinary alone-in-the-room screen and
 * the player waited forever. Returns a dispose function.
 */
export function watchRoom(conn, { onSynced, onAuthFailed, onSlow, slowMs = 8000 } = {}) {
  let done = false, timer = null;
  const p = conn && conn.provider;
  const finish = (fn, arg) => {
    if (done) return;
    done = true;
    if (timer) { clearTimeout(timer); timer = null; }
    try { if (fn) fn(arg); } catch (_) {}
  };
  if (!p) { // the SOLO stub has no provider and nothing to wait for
    const t = setTimeout(() => finish(onSynced), 0);
    return () => { done = true; clearTimeout(t); };
  }
  const synced = () => finish(onSynced);
  const failed = (e) => finish(onAuthFailed, e);
  try { if (p.isSynced === true || p.synced === true) setTimeout(synced, 0); } catch (_) {}
  try { p.on('synced', synced); } catch (_) {}
  try { p.on('authenticationFailed', failed); } catch (_) {}
  timer = setTimeout(() => { timer = null; if (!done) { try { if (onSlow) onSlow(); } catch (_) {} } }, slowMs);
  return () => {
    done = true;
    if (timer) { clearTimeout(timer); timer = null; }
    try { if (p.off) { p.off('synced', synced); p.off('authenticationFailed', failed); } } catch (_) {}
  };
}
