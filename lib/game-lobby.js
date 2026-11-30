/*
 * Shared JOIN SURFACE for the turn-based board games that live on the collab
 * (Yjs) rail: nom-tac-toe, quantum-tictactoe, tictactoe. Owns only what
 * collab-boot.js does not: WHICH room to join, the lobby card, the invite link,
 * and the two seats. It never opens a connection. The game still calls
 * host.collab.room(base).join(code) and hands the token to CB.bootCollab.
 *
 * WHY THIS EXISTS (2026-09-05, "we both pressed Open and never met").
 * All three games joined `host.workspace.roomCode || 'MAIN'`. roomCode is
 * HOST-decided: a fresh canvas instance gets a per-item scratch code and a
 * /w/<catalog> mount gets a sticky random per-browser code, so two people who
 * both opened the game landed in two different documents BY CONSTRUCTION. The
 * invite button then called host.shareLink(), which is null for exactly these
 * mounts (an unsaved catalog scratch has no shareable content), and fell back
 * to location.href, which inside the bundle's srcdoc iframe is `about:srcdoc`.
 * Seats were dealt by sorting raw Yjs clientIDs: roles swapped on reload, a
 * low-id third viewer displaced an incumbent, and `myRole === null` doubled as
 * "hot-seat", so losing the opponent for one awareness tick handed the
 * survivor BOTH sides of the board.
 *
 * What this module does instead:
 *
 *   resolveRoom   the `#room=CODE` deeplink (host.workspace.params.room, pushed
 *                 by the host because the sandbox cannot read the parent hash)
 *                 is the ONLY code it returns; everything else is null, which
 *                 means "show the menu". The sticky per-contentId room in
 *                 localStorage comes back separately as `last` and the menu
 *                 offers it as "Rejoin CODE"; it never auto-joins (see the
 *                 block above resolveRoom). NEVER host.workspace.roomCode.
 *   inviteUrl     host.shareLink() when the host has one (sharer-attributed
 *                 /w/<code>), else host.workspace.appUrl + '/w/' + contentId
 *                 (appUrl exists because location.origin is the string 'null'
 *                 in the sandbox), and ALWAYS carrying `#room=CODE`.
 *   createSeats   ydoc.getMap('seats'), ONE KEY PER SEAT -> { uid, name, color,
 *                 at }. One key per seat is what kills the last-writer-wins
 *                 clobber of a single-value slot table. `uid` is
 *                 tok.identity.id, the server-minted user id, stable across
 *                 reloads and devices, which alone fixes role swap. The claim
 *                 is deterministic: adopt the seat whose uid is mine (a read,
 *                 never a race), else set the lowest EMPTY seat in one
 *                 transaction, else spectate. Every observe re-runs it; a lost
 *                 race reads uid !== mine and falls through to the next seat.
 *                 No timers in the claim path. Vacancy is presence-based with
 *                 ZERO heartbeat writes: a held seat whose holder has been
 *                 absent from awareness for a continuous 90 s (sized like
 *                 arcade-net's 75 s freshMs against hidden-tab throttling)
 *                 becomes claimable through "Take this seat". It is never
 *                 auto-deleted, so a returning player re-adopts their seat.
 *   mountLobby    TWO surfaces and the rule that picks between them (see the
 *                 block comment above it). The card renders INTO the game's
 *                 existing .lobbycard, below its own .lwordmark / .ltag, in the
 *                 tank-arena lobby vocabulary (.joincode / .code-in / .subbtn /
 *                 .roomcode-wrap / .wait-chip). The strip renders into the
 *                 game's own status bar. A live board is NEVER covered.
 *
 * TRUST MODEL, stated honestly: a room token grants WRITER to everyone who
 * holds the code (the collab get-token route under app/api: "the room code is
 * the capability"). Seat integrity is cooperative and app-enforced; a hostile
 * client can write any seat key. That is fine for a two-player board game
 * between friends. It is NOT access control and must never be described as
 * such.
 *
 * NOTE for editors: the auto-bundler scans every `/widgets/<path>.<ext>`
 * literal in this file, comments included, and refuses to bundle when the
 * path is not a real file under public/widgets. Do not cite portal source
 * paths that contain a `/widgets/` segment here.
 *
 * Strings ship inline (STRINGS) with a per-game `strings` override; en.json is
 * portal chrome only. Icons are inline lucide paths (LUCIDE). No emoji.
 *
 * Imported as the literal new URL('./game-lobby.js', import.meta.url).href so the
 * auto-bundler flattens it into each game's bundle. `?v=` is a cache key, not a
 * version selector: bump it at EVERY import site in the same edit, or two
 * copies of this module load into one fleet.
 *
 * Node-safe at module scope (no window/document reads outside functions) so the
 * pure parts run under `pnpm test:widgets`.
 */

export const LUCIDE = {
  copy: '<rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  key: '<path d="M2.586 17.414A2 2 0 0 0 2 18.828V21a1 1 0 0 0 1 1h3a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h1a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h.172a2 2 0 0 0 1.414-.586l.814-.814a6.5 6.5 0 1 0-4-4z"/><circle cx="16.5" cy="7.5" r=".5" fill="currentColor"/>',
  users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
  link: '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>',
  'user-plus': '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><line x1="19" x2="19" y1="8" y2="14"/><line x1="22" x2="16" y1="11" y2="11"/>',
  play: '<polygon points="6 3 20 12 6 21 6 3"/>',
  'log-out': '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" x2="9" y1="12" y2="12"/>',
  'log-in': '<path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4"/><polyline points="10 17 15 12 10 7"/><line x1="15" x2="3" y1="12" y2="12"/>',
  x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
};

// The same code shape the mint route and the room service enforce
// (get-token/route.ts, apps/game-rooms/src/room.ts). Checked here so a typo
// is a lobby hint, not a 400 from the token mint.
const CODE_RE = /^[A-Z0-9]{4,12}$/;
// No O/0/I/1 confusion; identical to host.collab.room().generateCode's alphabet.
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const CODE_LEN = 5;
const STICKY_PREFIX = 'game-lobby:room:';
const SEP = '<span class="sep">·</span>';

const STRINGS = {
  friend: 'Play with a friend',
  // The remembered room on the menu. {code} is the room code, {ago} the age of
  // the remembered join ("5 min ago"), so a player can tell a match they were
  // just in from a room they last saw three days ago before choosing it.
  rejoin: 'Rejoin {code}',
  rejoinSolo: 'Resume practice',
  joinCode: 'Join with a code',
  join: 'Join',
  solo: 'Play both sides',
  codePlaceholder: 'ROOM CODE',
  chooseHint: 'A private room for two. Share the code or the link with a friend.',
  badCode: 'A room code is 4 to 12 letters and digits.',
  joinFailed: 'Could not join that room. Check the code and try again.',
  copy: 'Copy link',
  copyCode: 'Copy code',
  copied: 'Link copied',
  copiedCode: 'Code copied',
  copyFailed: 'Select the code and copy it',
  invite: 'Copy invite',
  you: 'you',
  open: 'open',
  away: 'away',
  take: 'Take this seat',
  leave: 'Leave',
  close: 'Close',
  connecting: 'Connecting to the room',
  connectingSlow: 'Still connecting. Leave to go back to the menu.',
  waiting: 'Send the code or the link. Your friend drops straight in.',
  // Toast templates for presence changes mid-match; {name} is the seat holder.
  joined: '{name} joined',
  left: '{name} left',
  wentAway: '{name} stepped away',
  back: '{name} is back',
};

const normCode = (v) => { const c = typeof v === 'string' ? v.trim().toUpperCase() : ''; return CODE_RE.test(c) ? c : null; };

// The most natural way to answer "join with a code" is to paste the whole
// invite link, not to retype five characters out of the middle of it. That
// used to fail SILENTLY and land the player somewhere real: `maxlength="5"`
// clipped `https://host/w/<id>#room=QUQ72` down to `https`, the input filter
// uppercased it to `HTTPS`, and CODE_RE happily accepted that as a well-formed
// 5-character code, so the player joined a global room named HTTPS instead of
// their friend's room and saw an empty board that looked exactly like a friend
// who had not arrived yet (2026-09-06 browser verification). Pull `room=<CODE>`
// out of the text FIRST, fall back to stripping only when there is no
// fragment, and let the field hold a full 12 characters since that is what the
// service accepts and what S.badCode already promises the player.
// Exported because the arcade games' join inputs have the same defect and must
// share this one implementation rather than growing a fourth copy.
export function extractCode(raw) {
  const s = typeof raw === 'string' ? raw : '';
  const m = /room=([A-Za-z0-9]{4,12})/i.exec(s);
  if (m) return m[1].toUpperCase();
  return s.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12);
}
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
const svg = (name, size) => '<svg width="' + (size || 14) + '" height="' + (size || 14) + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (LUCIDE[name] || '') + '</svg>';

// ---- sticky room memory ------------------------------------------------------
// Keyed by contentId (the catalog row on both canvas and /w mounts), so every
// mount of the same game in this browser rejoins the room the player was last
// in. localStorage may be unreachable in a sandboxed frame; then the lobby
// simply shows on every boot.
function storageOf(opts) {
  try { if (opts && opts.storage) return opts.storage; return typeof localStorage !== 'undefined' ? localStorage : null; } catch (_) { return null; }
}
function readSticky(base, opts) {
  const s = storageOf(opts); if (!s || !base) return null;
  try {
    const raw = s.getItem(STICKY_PREFIX + base); if (!raw) return null;
    const j = JSON.parse(raw); const code = normCode(j && j.code);
    return code ? { code, solo: !!(j && j.solo), at: +(j && j.at) || 0 } : null;
  } catch (_) { return null; }
}
function writeSticky(base, code, solo, opts) {
  const s = storageOf(opts); if (!s || !base || !code) return;
  try { s.setItem(STICKY_PREFIX + base, JSON.stringify({ code, solo: !!solo, at: Date.now() })); } catch (_) {}
}
function clearSticky(base, opts) {
  const s = storageOf(opts); if (!s || !base) return;
  try { s.removeItem(STICKY_PREFIX + base); } catch (_) {}
}
function genCode(host, base) {
  try { const c = host && host.collab && host.collab.room && host.collab.room(base || '').generateCode(CODE_LEN); const n = normCode(c); if (n) return n; } catch (_) {}
  let out = ''; for (let i = 0; i < CODE_LEN; i++) out += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
  return out;
}

/**
 * Decide which room this mount should be in.
 *   -> { base, code, source, canShare, solo, last }
 * base      host.workspace.contentId, the room namespace (null = no collab host)
 * code      the room code to join NOW, or null to show the menu
 * source    'deeplink' | null
 * canShare  whether inviteUrl() can produce a link on this mount
 * solo      always false here (a deeplink is never a practice room); kept for
 *           callers that spread the result into a join
 * last      the remembered room, { code, solo, at } | null, for the menu's
 *           "Rejoin CODE" action. Informational: the game never joins it
 *
 * THE STALE-ROOM RULE (2026-09-06 browser test). This used to return the
 * sticky code as `code`, and every game joined it silently, so a player who
 * opened quantum cold landed straight in an ABANDONED room: a half-played
 * board, the opponent already `away`, no menu, and Leave the only way to a
 * fresh game. A dead board is indistinguishable from a live match until you
 * notice nobody is moving. Now:
 *
 *   - an explicit `#room=` deeplink ALWAYS joins. That is stated intent: the
 *     player followed an invite, or the host re-pushed the fragment on a
 *     refresh of the same page (standalone-widget mirrors setDeeplink into
 *     the URL hash for exactly that), so a mid-match reload still lands back
 *     in the match without a click;
 *   - the sticky room NEVER joins on its own. It is offered as the first
 *     action on the menu, "Rejoin CODE · 20 min ago", one click away, with
 *     "Play with a friend" right under it. The age is `at`, the time of the
 *     remembered join, so the player can tell their match from a room they
 *     last saw days ago before they pick it.
 *
 * Why not "resume when the sticky is recent"? `at` is the JOIN time, not last
 * activity: any window either throws a long live match back to the menu on a
 * reload (window too short) or silently resumes a room whose opponent left an
 * hour ago (window too long), and whether the room is dead is only knowable
 * after sync, which is after the join. A menu with the room offered has no
 * threshold to get wrong and the only silent join left is the explicit one.
 *
 * A deeplink join is still remembered as the sticky room (last room wins).
 * opts.storage injects a Storage-like object (tests); opts.remember=false
 * skips the sticky write.
 */
export function resolveRoom(host, opts) {
  opts = opts || {};
  const W = host && host.workspace;
  const base = (W && typeof W.contentId === 'string' && W.contentId) || null;
  const canShare = !!(base && ((W && W.appUrl) || (host && typeof host.shareLink === 'function')));
  if (!base) return { base: null, code: null, source: null, canShare: false, solo: false, last: null };
  const dl = normCode(W && W.params && W.params.room);
  if (dl) {
    if (opts.remember !== false) writeSticky(base, dl, false, opts);
    return { base, code: dl, source: 'deeplink', canShare, solo: false, last: readSticky(base, opts) };
  }
  return { base, code: null, source: null, canShare, solo: false, last: readSticky(base, opts) };
}

/**
 * Relative age of a timestamp for the Rejoin label: "just now", "5 min ago",
 * "3 h ago", "2 d ago". Pure; `now` is injectable for tests. Anything
 * unparseable (a sticky written before `at` existed) reads as '' so the
 * label simply has no age rather than "NaN ago".
 */
export function ago(at, now) {
  const t = +at; if (!t || !isFinite(t)) return '';
  const n = typeof now === 'number' ? now : Date.now();
  const s = Math.max(0, Math.round((n - t) / 1000));
  if (s < 60) return 'just now';
  const m = Math.round(s / 60); if (m < 60) return m + ' min ago';
  const h = Math.round(m / 60); if (h < 24) return h + ' h ago';
  return Math.round(h / 24) + ' d ago';
}

/**
 * The invite link for a room: `{ url, personal } | null`.
 * host.shareLink() first (a sharer-attributed /w/<code>, whenever the host
 * makes one available), else appUrl + '/w/' + contentId. Either way the URL
 * carries `#room=<CODE>` so the recipient boots straight into the room via
 * resolveRoom(). contentId is re-read on every call: the base moves if the
 * game is ever bound to a project folder. null when the mount has no host.
 */
export async function inviteUrl(host, code) {
  const W = host && host.workspace;
  const c = normCode(code);
  let url = '', personal = false;
  try {
    if (host && typeof host.shareLink === 'function') {
      const r = await host.shareLink();
      if (r && r.url) { url = String(r.url); personal = !!r.personal; }
    }
  } catch (_) {}
  if (!url) {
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
  return { url, personal };
}

/** Clipboard write with the execCommand fallback (the sandbox may deny the async API). */
export async function copyText(text) {
  const t = String(text == null ? '' : text);
  if (!t) return false;
  try {
    // The async clipboard API can HANG in a sandboxed frame: not reject, not
    // resolve, just never settle. An unguarded await never reaches the
    // execCommand fallback below and never reports a result, so the button sits
    // on its idle label forever and reads as dead. That is what a two-account
    // pass found in the arcade lobbies on 2026-09-06; this module shares the
    // pattern and only escaped by luck of focus. Race it, and treat "did not
    // settle" as failure so the synchronous fallback still gets its turn.
    if (typeof navigator !== 'undefined' && navigator.clipboard && navigator.clipboard.writeText) {
      const wrote = await Promise.race([
        Promise.resolve(navigator.clipboard.writeText(t)).then(() => true, () => false),
        new Promise((resolve) => setTimeout(() => resolve(false), 1200)),
      ]);
      if (wrote) return true;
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

// ---- seats ---------------------------------------------------------------------
/**
 * createSeats({ ydoc, aw, me }, { ids, solo, vacancyMs, tickMs, auto, now })
 *   -> { mine(), get(id), all(), claim(id), leave(), on(cb), mode(), dispose() }
 *
 * ydoc  the room's Y.Doc (seats live in ydoc.getMap('seats'))
 * aw    the provider's awareness (presence); may be null offline
 * me    { id, displayName | name, color } from tok.identity (collab-kit's `me`)
 * ids   seat ids in claim order, e.g. ['A','B'] or ['X','O']
 * solo  this room was opened as "Practice on your own": while the other seat
 *       is EMPTY, mode() is 'hotseat' and the holder plays both sides
 *
 * mode(): 'seated' | 'hotseat' | 'spectator'. Replaces the overloaded
 * `myRole === null`, so a peer blip can never hand the survivor both sides
 * and a spectator can never move.
 *
 * Rows from all(): { id, uid, name, color, at, mine, present, vacant, empty,
 * claimable }. `present` is "some awareness state carries this uid" (I am
 * present by definition). `vacant` is held-but-absent for vacancyMs. The
 * auto-claim takes EMPTY seats only; a vacant seat is offered through
 * claim(id) ("Take this seat"), a deliberate act, so a reload never costs a
 * player their seat while a spectator is watching. Explicit leave() deletes
 * the key. There is no pagehide delete: collab-kit already clears the whole
 * awareness state on pagehide, which is what makes the seat count as absent.
 *
 * Presence: the holder sets awareness `presence.seat` for observability; the
 * vacancy check itself keys on `user.id`, the field collab-kit always sets.
 */
export function createSeats(ctx, opts) {
  ctx = ctx || {}; opts = opts || {};
  const ydoc = ctx.ydoc;
  if (!ydoc || typeof ydoc.getMap !== 'function') throw new TypeError('createSeats: ctx.ydoc (Y.Doc) required');
  const aw = ctx.aw || null;
  const me = ctx.me || {};
  const uid = me.id != null && me.id !== '' ? String(me.id) : '';
  const myName = String(me.displayName || me.name || '');
  const myColor = String(me.color || '');
  const ids = (Array.isArray(opts.ids) && opts.ids.length ? opts.ids : ['A', 'B']).map(String);
  const vacancyMs = typeof opts.vacancyMs === 'number' ? opts.vacancyMs : 90000;
  const tickMs = typeof opts.tickMs === 'number' ? opts.tickMs : 5000;
  const now = typeof opts.now === 'function' ? opts.now : () => Date.now();
  const seats = ydoc.getMap(opts.mapName || 'seats');
  const solo = !!opts.solo;
  let auto = opts.auto !== false;
  let held = null;       // the seat id whose uid is mine, as READ from the doc
  let left = false;      // explicit leave(): no auto re-claim until claim() or reload
  let busy = false;      // re-entrancy guard: seats.set fires observe synchronously
  // THE SYNC GATE. A Y.Doc that has not synced yet is EMPTY, so every seat reads
  // as unclaimed and the auto-claim below cheerfully takes the FIRST one. That is
  // not theoretical: on 2026-09-06 a two-account browser test watched a reloading
  // player B come back as seat A, evict the host into "Watching", and wipe the
  // board, and watched a joiner take the host's X in quantum. One bug, both
  // symptoms. So a WRITE waits for the room's real state to arrive; a READ never
  // does, because adopting a seat that already carries my uid is always safe and
  // is what makes a reload land back where it belongs.
  //
  // ctx.gate is the collab-kit sync gate (kit.gate). Its whenSynced() NEVER
  // resolves on a timer, deliberately: a gate that stays shut is recoverable, a
  // gate that lies is not. With no gate supplied we assume synced, so the
  // node test and any offline/solo use behave as before.
  let synced = !ctx.gate;
  if (ctx.gate && typeof ctx.gate.whenSynced === 'function') {
    Promise.resolve(ctx.gate.whenSynced()).then(() => { synced = true; reconcile(); }).catch(() => {});
  }
  let lastSig = '';
  const lastSeen = {};   // seat id -> ms the holder was last seen present (or first observed)
  const lastUid = {};    // seat id -> uid the lastSeen clock belongs to
  const cbs = [];

  const read = (id) => { const v = seats.get(id); return v && typeof v === 'object' && v.uid != null && v.uid !== '' ? v : null; };
  const presentUids = () => {
    const set = new Set(); if (uid) set.add(uid);
    if (aw) { try { aw.getStates().forEach((s) => { if (s && s.user && s.user.id != null) set.add(String(s.user.id)); }); } catch (_) {} }
    return set;
  };
  function rows() {
    const present = presentUids(); const t = now();
    return ids.map((id) => {
      const s = read(id);
      if (!s) { delete lastSeen[id]; delete lastUid[id]; return { id, uid: null, name: '', color: '', at: 0, mine: false, present: false, vacant: false, empty: true, claimable: true }; }
      const suid = String(s.uid);
      const mine = !!uid && suid === uid;
      const isPresent = present.has(suid);
      // The absence clock belongs to ONE holder: a new uid in the seat restarts it,
      // and it starts at first sight, so a newcomer waits the full window too.
      if (lastUid[id] !== suid || lastSeen[id] == null || isPresent) { lastSeen[id] = t; lastUid[id] = suid; }
      const vacant = !isPresent && (t - lastSeen[id]) >= vacancyMs;
      return { id, uid: suid, name: String(s.name || ''), color: String(s.color || ''), at: +s.at || 0, mine, present: isPresent, vacant, empty: false, claimable: mine || vacant };
    });
  }
  const write = (id) => { ydoc.transact(() => { seats.set(id, { uid, name: myName, color: myColor, at: now() }); }); };
  function publishPresence() {
    if (!aw) return;
    try {
      const p = (aw.getLocalState() || {}).presence || {};
      if ((p.seat || null) !== (held || null)) aw.setLocalStateField('presence', Object.assign({}, p, { seat: held || null }));
    } catch (_) {}
  }
  function mode() {
    if (!held) return 'spectator';
    if (solo) { const other = rows().find((r) => r.id !== held); if (other && other.empty) return 'hotseat'; }
    return 'seated';
  }
  function snapshot() { const rs = rows(); return { mine: held, mode: mode(), seats: rs, filled: rs.filter((r) => !r.empty && !r.vacant).length }; }
  function emit(force) {
    const snap = snapshot();
    const sig = snap.mode + '|' + snap.seats.map((r) => [r.uid, r.name, r.mine, r.present, r.vacant].join(',')).join(';');
    if (!force && sig === lastSig) return;
    lastSig = sig;
    for (const cb of cbs.slice()) { try { cb(snap); } catch (_) {} }
  }
  // THE claim. A read first (adopt my own uid wherever it sits), then one
  // transaction on the lowest empty seat, else spectate. Deterministic: the
  // observe this write triggers re-runs it, and if a concurrent writer won the
  // key, the re-run reads uid !== mine and takes the next empty seat.
  function reconcile() {
    if (busy) return;
    busy = true;
    try {
      const rs = rows();
      const mineRow = rs.find((r) => r.mine);
      // Adopting my own seat is a READ and needs no gate: it is exactly how a
      // reload gets its seat back once the room arrives.
      if (mineRow) held = mineRow.id;
      // Taking an EMPTY seat is a write, and an unsynced doc reports every seat
      // empty. Wait. reconcile() re-runs when the gate opens and when the seats
      // map changes, so nothing is lost by not claiming now.
      else if (auto && !left && uid && synced) { const empty = rs.find((r) => r.empty); if (empty) { write(empty.id); held = empty.id; } else held = null; }
      else held = null;
    } finally { busy = false; }
    publishPresence();
    emit(false);
  }
  /**
   * Take seat `id` (a vacant seat, or my own). With no id: re-arm the auto
   * claim (after a leave()). Refuses a seat someone present holds, and a second
   * seat when I already hold one. Returns whether I hold a seat afterwards.
   */
  function claim(id) {
    if (!uid) return false;
    // Same gate as the auto-claim: before the room arrives every seat LOOKS
    // free, so an explicit "take this seat" would evict whoever really holds it.
    // Re-arming auto is still allowed, since reconcile() re-runs when the gate opens.
    if (!synced && id != null) return false;
    left = false; auto = true;
    if (id == null) { reconcile(); return !!held; }
    const r = rows().find((x) => x.id === String(id));
    if (!r || !r.claimable) return false;
    if (held && held !== r.id) return false;
    if (!r.mine) write(r.id);
    reconcile();
    return held === r.id;
  }
  /** Release my seat (deletes the key) and stop auto-claiming. */
  function leave() {
    left = true;
    const h = held;
    if (h) { try { ydoc.transact(() => { const s = read(h); if (s && String(s.uid) === uid) seats.delete(h); }); } catch (_) {} }
    held = null;
    publishPresence();
    emit(true);
  }
  const onAw = () => reconcile();
  const onObs = () => reconcile();
  try { seats.observe(onObs); } catch (_) {}
  if (aw) { try { aw.on('change', onAw); } catch (_) {} }
  // A local READ-ONLY clock so the 90 s vacancy rule surfaces without a doc
  // change to observe. It writes nothing; emit() dedupes unchanged snapshots.
  let timer = setInterval(() => emit(false), tickMs);
  if (timer && typeof timer.unref === 'function') timer.unref();
  function dispose() {
    if (timer) { clearInterval(timer); timer = null; }
    try { seats.unobserve(onObs); } catch (_) {}
    if (aw) { try { aw.off('change', onAw); } catch (_) {} }
    cbs.length = 0;
  }
  reconcile();
  return {
    mine: () => held,
    get: (id) => rows().find((r) => r.id === String(id)) || null,
    all: rows,
    claim,
    leave,
    on: (cb) => { if (typeof cb !== 'function') return () => {}; cbs.push(cb); try { cb(snapshot()); } catch (_) {} return () => { const i = cbs.indexOf(cb); if (i > -1) cbs.splice(i, 1); }; },
    mode,
    dispose,
  };
}

// ---- lobby UI ----------------------------------------------------------------
/*
 * TWO SURFACES, and this module, not the game, decides which one is on screen.
 *
 * WHY (2026-09-06, the "who will ever want to play it" screenshot). The card
 * used to open on every transition into "a seat is empty OR vacant", and every
 * game folded both into one `waiting` flag. `vacant` is a held seat whose
 * holder has been absent from awareness for 90 s, which in a TURN game is the
 * opponent thinking in another tab. So a normal pause dropped a near-opaque
 * sheet over a match in progress: the wordmark, the first-run rules blurb, the
 * room code, two seat rows in the same cyan, "Your opponent has stepped away",
 * and a button labelled "Show the board" as the only way back to the player's
 * own game. Tank Arena cannot have this bug because its lobby is the
 * not-playing STATE of the screen, not a panel that can appear over a match,
 * and a presence change mid-match is a short pointer-events:none banner.
 * Board games get the same structure here:
 *
 *   card   the overlay (cfg.overlay || el.closest('.lobby')). Shown ONLY when
 *          there is nothing to play, decided by surfaceFor():
 *            choose      no room chosen yet (also after a failed join)
 *            connecting  a join in flight; Leave is the exit, and after 8 s the
 *                        hint says so
 *            waiting     seated, the other seat has NEVER been filled and the
 *                        board is untouched (`live` false). Shown ONCE per join.
 *                        Escape or the close control dismisses it, and any later
 *                        return to waiting (the opponent left, Next game on an
 *                        empty board) is strip-only. There is no "Show the board":
 *                        the board is never hidden while it holds a game.
 *          The rules blurb (.ltag) is hidden on the room cards; it belongs to
 *          the choose view and the game's own How to play.
 *   strip  cfg.strip, the game's own status bar, in EVERY in-room state: one
 *          chip per seat in the SIDE's colour (cfg.seatColor, the token the board
 *          paints with, never the awareness avatar colour, which is one of five
 *          and collided in the screenshot), `away` while the holder is absent,
 *          `open` plus Copy invite when a seat is free, Take this seat for a
 *          spectator, the room code with copy, and Leave. It adds no height:
 *          it replaces the "live · you are X" console line.
 *   toast  a transient pointer-events:none line over the board for presence
 *          changes ("<name> joined / left / stepped away / is back"). The board
 *          never moves and never stops taking clicks.
 */
const CSS = [
  '.glob{display:flex;flex-direction:column;align-items:stretch;gap:.6em;width:100%}',
  '.glob .btn{display:inline-flex;align-items:center;justify-content:center;gap:.45em}',
  '.glob .btn svg{flex:0 0 auto}',
  '.glob .btn.big{width:100%}',
  // the age on the Rejoin button: same ink as the button, quieter weight
  '.glob .btn .ago{font:600 11px system-ui,sans-serif;opacity:.7;white-space:nowrap}',
  '.glob .btn .ago .sep{margin-right:.35em}',
  '.glob .joincode{display:flex;gap:.3em;width:100%}',
  '.glob .joincode[hidden]{display:none}',
  '.glob .code-in{flex:1 1 auto;min-width:0;text-transform:uppercase;letter-spacing:.14em;font:700 14px ui-monospace,monospace;text-align:center;padding:.5em .3em;border-radius:.5em;border:1px solid var(--line,rgba(255,255,255,.14));background:rgba(255,255,255,.05);color:inherit}',
  '.glob .code-in:focus{outline:none;border-color:var(--accent,#57d98a)}',
  '.glob .subbtn,.glob-strip .subbtn{display:inline-flex;align-items:center;justify-content:center;gap:.35em;padding:.52em .7em;border-radius:.5em;border:1px solid var(--line,rgba(255,255,255,.12));background:var(--panel,rgba(255,255,255,.03));color:var(--txt,#cdd3e0);font:600 12px system-ui,sans-serif;cursor:pointer;white-space:nowrap;transition:border-color .2s,color .2s}',
  '.glob .subbtn:hover,.glob-strip .subbtn:hover{border-color:rgba(255,255,255,.3)}',
  '.glob .subbtn:disabled{opacity:.5;cursor:default}',
  '.glob .subbtn svg,.glob-strip .subbtn svg{opacity:.75}',
  '.glob .roomcode-wrap{display:flex;flex-direction:column;gap:.35em;align-items:center}',
  '.glob .roomcode-row{display:flex;align-items:center;justify-content:center;gap:.5em}',
  '.glob .roomcode{font:800 28px ui-monospace,monospace;letter-spacing:.22em;color:var(--txt,#fff);background:rgba(87,217,138,.08);border:1px dashed var(--accent,#57d98a);border-radius:.5em;padding:.1em .28em .1em .5em;user-select:all}',
  '.glob .wait-players{display:flex;flex-direction:column;gap:.4em;width:100%}',
  '.glob .wait-chip{display:flex;align-items:center;justify-content:space-between;gap:.5em;font:600 12px system-ui,sans-serif;padding:.35em .45em .35em .7em;border-radius:999px;background:rgba(255,255,255,.06);text-align:left;min-height:2.3em}',
  '.glob .wait-chip .who{display:inline-flex;align-items:center;gap:.4em;min-width:0}',
  '.glob .wait-chip .sep{opacity:.45}',
  '.glob .wait-chip .sub{font-weight:500;color:var(--muted,#8b93a5)}',
  '.glob .wait-chip .dot{width:8px;height:8px;border-radius:50%;flex:0 0 auto}',
  '.glob .wait-chip.open{color:var(--muted,#8b93a5)}',
  '.glob .wait-chip.open .dot{background:transparent!important;border:1px dashed currentColor;opacity:.6}',
  '.glob .wait-chip.mine{background:rgba(87,217,138,.12)}',
  '.glob .subrow{display:flex;gap:.4em;width:100%;justify-content:center}',
  '.glob .lhint{margin:.2em 0 0}',
  '.lobby.glob-room .ltag{display:none}',
  '.lobby .glob-close{position:absolute;top:10px;right:12px;background:none;border:0;padding:4px;color:var(--txt,#fff);opacity:.55;cursor:pointer;display:flex}',
  '.lobby .glob-close:hover{opacity:1}',
  '.lobby .glob-close[hidden]{display:none}',
  // the in-room strip (rendered into the game's status bar)
  // Compact rows: at tictactoe's 360px the roster and the code cluster wrap onto
  // two lines, and the frame there is filled to the pixel, so the second row must
  // cost as little height as it can or Leave is the thing that gets clipped.
  '.glob-strip{display:flex;align-items:center;gap:.7em;flex-wrap:wrap;row-gap:.2em;line-height:1.35}',
  '.glob-strip .gchip{display:inline-flex;align-items:center;gap:.35em;font-weight:600;color:var(--txt,#e8edf3);white-space:nowrap}',
  '.glob-strip .gchip.open,.glob-strip .gchip.away{color:var(--muted,#8b93a5)}',
  '.glob-strip .gchip .dot{width:8px;height:8px;border-radius:50%;flex:0 0 auto}',
  '.glob-strip .gchip.away .dot{opacity:.3}',
  '.glob-strip .gchip.open .dot{background:transparent!important;border:1px dashed currentColor;opacity:.6}',
  '.glob-strip .gchip .sep{opacity:.45}',
  '.glob-strip .gchip .sub{font-weight:500}',
  '.glob-strip .gright{margin-left:auto;display:inline-flex;align-items:center;gap:.35em}',
  '.glob-strip .gcode{font:700 12px ui-monospace,monospace;letter-spacing:.12em;color:var(--txt,#e8edf3);user-select:all}',
  '.glob-strip .gbtn{background:none;border:0;padding:2px;color:inherit;opacity:.6;cursor:pointer;display:inline-flex;align-items:center}',
  '.glob-strip .gbtn:hover{opacity:1}',
  '.glob-strip .subbtn{padding:.22em .55em;font-size:11px}',
  // The presence toast. It used to be a translucent grey pill at 44% height,
  // i.e. grey-on-grey ON TOP OF THE PIECES (on nom-tac-toe it sat on the chips,
  // 2026-09-06 browser test). Now an opaque panel with a real border and full
  // text ink, hung from the bottom edge of the game's header over the score
  // line, clear of the playing surface in all three games at every frame size.
  // Still pointer-events:none: the board never stops taking clicks.
  '.glob-toast{position:fixed;left:50%;top:50px;transform:translateX(-50%);z-index:40;pointer-events:none;display:inline-flex;align-items:center;gap:.5em;padding:.5em 1em;border-radius:999px;background:var(--panel,#1b2028);border:1px solid rgba(255,255,255,.16);box-shadow:0 8px 24px rgba(0,0,0,.5),0 0 0 1px rgba(0,0,0,.6);color:var(--txt,#e8edf3);font:600 13px system-ui,sans-serif;opacity:0;transition:opacity .25s;white-space:nowrap;max-width:min(90vw,26em);overflow:hidden;text-overflow:ellipsis}',
  '.glob-toast.on{opacity:1}',
].join('\n');

function injectCss(doc) {
  if (!doc || !doc.head || doc.getElementById('game-lobby-css')) return;
  const st = doc.createElement('style'); st.id = 'game-lobby-css'; st.textContent = CSS; doc.head.appendChild(st);
}

/**
 * Which surface a lobby state calls for: 'choose' | 'connecting' | 'waiting' |
 * 'room'. Only the first three may put the card on screen; 'room' is strip-only.
 * Pure and exported so the guard test can pin the incident down: a vacant seat,
 * an empty seat on a live board, a spectator with a seat to take, and hotseat
 * are all 'room'. `live` is the game's "the board has been touched" flag.
 */
export function surfaceFor(st) {
  if (!st || st.view !== 'room') return 'choose';
  if (st.busy) return 'connecting';
  if (st.mode === 'seated' && !st.live && Array.isArray(st.seats) && st.seats.some((r) => r && r.empty && !r.mine)) return 'waiting';
  return 'room';
}

const fmt = (tpl, value) => String(tpl || '').replace(/\{(name|code)\}/, value);
/**
 * The presence changes between two seat snapshots, as toast lines. Only the
 * OTHER seats are announced (nobody needs to be told about themselves), and
 * only real changes: a seat filled, a seat given up, a holder dropping out of
 * awareness or coming back, or a seat changing hands. Pure; exported for tests.
 */
export function presenceEvents(prev, cur, strings) {
  const S = Object.assign({}, STRINGS, strings || {});
  const out = [];
  if (!Array.isArray(prev) || !Array.isArray(cur)) return out;
  const byId = new Map(prev.map((r) => [r.id, r]));
  for (const c of cur) {
    const p = byId.get(c.id);
    if (!p || c.mine) continue;
    const name = c.name || c.id;
    if (p.empty && !c.empty) out.push(fmt(S.joined, name));
    else if (!p.empty && c.empty) { if (!p.mine) out.push(fmt(S.left, p.name || p.id)); }
    else if (!p.empty && !c.empty) {
      if (p.uid !== c.uid) out.push(fmt(S.joined, name));
      else if (p.present && !c.present) out.push(fmt(S.wentAway, name));
      else if (!p.present && c.present) out.push(fmt(S.back, name));
    }
  }
  return out;
}

// How long a presence toast stays up. Longer than the copy-confirm flash: a
// player reading the board, not the pill, needs the extra second to catch
// "Bob stepped away" (the 1.6 s dwell was doing all the work and missing).
const PRESENCE_TOAST_MS = 2800;

/**
 * mountLobby(el, cfg) -> { setState(patch), open(), close(), announce(text, ms), state, strings }
 *
 * el    the container INSIDE the game's .lobbycard (its wordmark and tagline
 *       stay above). The card overlay is cfg.overlay || el.closest('.lobby'),
 *       toggled via the game's `.off` class.
 * cfg   { host, base, seats: ['A','B'],
 *         seatLabel?: (id) => string,
 *         seatColor?: { A: 'var(--a)', ... } | (id) => string,   the BOARD's colour per side
 *         strip?: element,                  the game's status bar; owned by the lobby while in a room
 *         canShare, strings?,
 *         onJoin(code, { solo, source }),   the game mints + boots collab
 *         onTake(seatId),                   "Take this seat"
 *         onLeave() }                       after the sticky room is forgotten
 *
 * setState({ view, code, seats, mode, busy, error, canShare, live }) repaints.
 * Games send `live` (board touched) from their render, and the seat snapshot
 * from createSeats.on. open() re-applies the rule (it cannot force the card
 * over a live board); close() dismisses the card the way Escape does.
 *
 * The overlay also carries the current surface as a class, `glob-choose` /
 * `glob-connecting` / `glob-waiting` / `glob-room`, so a game's own CSS can
 * treat the menu differently from the pre-match card: the games paint the
 * choose and connecting scrims opaque, because the score, the turn line and
 * "Next game" bleeding through a blurred menu read as leftovers of a game that
 * does not exist yet (2026-09-06 browser test), while the waiting card keeps
 * the light scrim over the untouched board the player is about to play on.
 */
export function mountLobby(el, cfg) {
  cfg = cfg || {};
  if (!el) throw new TypeError('mountLobby: container element required');
  const doc = el.ownerDocument || (typeof document !== 'undefined' ? document : null);
  const host = cfg.host || (typeof window !== 'undefined' ? window.host : null);
  const overlay = cfg.overlay || (typeof el.closest === 'function' ? el.closest('.lobby') : null);
  const strip = cfg.strip || null;
  const stripHome = strip ? strip.innerHTML : '';
  const S = Object.assign({}, STRINGS, cfg.strings || {});
  const seatIds = (Array.isArray(cfg.seats) && cfg.seats.length ? cfg.seats : ['A', 'B']).map(String);
  const seatLabel = typeof cfg.seatLabel === 'function' ? cfg.seatLabel : (id) => id;
  const seatColor = (r) => {
    let c = '';
    try { c = typeof cfg.seatColor === 'function' ? cfg.seatColor(r.id) : (cfg.seatColor && cfg.seatColor[r.id]); } catch (_) {}
    return String(c || r.color || '#888');
  };
  injectCss(doc);
  el.classList.add('glob');
  const st = { view: 'choose', code: null, seats: [], mode: 'spectator', busy: false, error: '', live: false, copied: '', codeOpen: false, codeValue: '', canShare: !!cfg.canShare, slow: false,
    // The remembered room, offered on the menu as "Rejoin CODE". Read here, not
    // handed in: the lobby owns the sticky key (it writes and clears it).
    last: readSticky(cfg.base) };
  let copyTimer = null, slowTimer = null, toastTimer = null;
  let joinSolo = false;     // the join in flight was "Play both sides" (remembered with the room)
  let remembered = false;   // the join in flight has been written as the sticky room
  let dismissed = false;    // Escape / close on the connecting or waiting card
  let cardShown = false;    // the waiting card has had its one showing this join
  let waitingCard = false;  // the waiting card is the open surface right now
  let lastSurface = null;
  let prevSeats = null;     // last seat snapshot, for presence toasts
  let lastCode = '', lastSource = '';
  let sig = '';

  // The close control lives on the overlay itself, not in the card, so it sits
  // in the corner like every dismiss in the product. Hidden on the choose view,
  // where there is nothing to go back to.
  let closeBtn = null;
  if (overlay && doc) {
    closeBtn = doc.createElement('button');
    closeBtn.type = 'button'; closeBtn.className = 'glob-close'; closeBtn.hidden = true;
    closeBtn.title = S.close; closeBtn.setAttribute('aria-label', S.close);
    closeBtn.innerHTML = svg('x', 16);
    closeBtn.addEventListener('click', () => dismiss());
    overlay.appendChild(closeBtn);
  }

  const dot = (color) => '<span class="dot" style="background:' + esc(color || '#888') + '"></span>';
  const copyLabel = (base) => st.copied === 'link' ? svg('check', 13) + esc(S.copied)
    : st.copied === 'code' ? svg('check', 13) + esc(S.copiedCode)
    : st.copied === 'fail' ? esc(S.copyFailed)
    : svg('copy', 13) + esc(base);
  function chooseHtml() {
    const dis = st.busy ? ' disabled' : '';
    // The remembered room is the first action and the primary one: it is the
    // reason the room was remembered at all. It is an OFFER, never a silent
    // join, and "Play with a friend" sits right under it for a fresh game.
    const last = st.last && st.last.code ? st.last : null;
    const age = last ? ago(last.at) : '';
    const rejoin = last
      ? '<button class="btn big" data-act="rejoin"' + dis + '>' + svg('log-in', 15) + esc(fmt(last.solo ? S.rejoinSolo : S.rejoin, last.code)) + (age ? '<span class="ago">' + SEP + esc(age) + '</span>' : '') + '</button>'
      : '';
    return rejoin
      + '<button class="btn ' + (last ? 'ghost wide' : 'big') + '" data-act="friend"' + dis + '>' + svg('user-plus', last ? 14 : 15) + esc(S.friend) + '</button>'
      + '<button class="btn ghost wide" data-act="code"' + dis + '>' + svg('key', 14) + esc(S.joinCode) + '</button>'
      + '<div class="joincode"' + (st.codeOpen ? '' : ' hidden') + '><input class="code-in" maxlength="12" value="' + esc(st.codeValue) + '" placeholder="' + esc(S.codePlaceholder) + '" spellcheck="false" autocapitalize="characters" autocomplete="off" aria-label="' + esc(S.codePlaceholder) + '"><button class="subbtn" data-act="join"' + dis + '>' + svg('key', 13) + esc(S.join) + '</button></div>'
      + '<button class="btn ghost wide" data-act="solo"' + dis + '>' + svg('play', 14) + esc(S.solo) + '</button>'
      + '<p class="lhint">' + esc(st.busy ? S.connecting : (st.error || S.chooseHint)) + '</p>';
  }
  // One chip: dot in the side's colour, the side label, the holder's name, then
  // `you` or `away`. Parts are joined so a nameless holder never reads "you · you".
  const chipParts = (r, sub) => [ '<b>' + esc(seatLabel(r.id)) + '</b>', r.name ? esc(r.name) : '', sub ? '<span class="sub">' + esc(sub) + '</span>' : '' ].filter(Boolean).join(SEP);
  function cardChip(r) {
    if (r.empty) return '<div class="wait-chip open"><span class="who">' + dot('') + chipParts(r, S.open) + '</span></div>';
    return '<div class="wait-chip' + (r.mine ? ' mine' : '') + '"><span class="who">' + dot(seatColor(r)) + chipParts(r, r.mine ? S.you : (!r.present ? S.away : '')) + '</span></div>';
  }
  // The room card: connecting (code + one line + Leave) or waiting (code + copy,
  // one chip per seat, one line, Leave). No rules blurb, no room-code label, no
  // "Show the board".
  function cardRoomHtml(surface) {
    const code = '<div class="roomcode-wrap"><div class="roomcode-row"><span class="roomcode">' + esc(st.code || '') + '</span>'
      + (surface === 'connecting' ? '' : '<button class="subbtn" data-act="copy"' + (st.code ? '' : ' disabled') + '>' + copyLabel(st.canShare ? S.copy : S.copyCode) + '</button>')
      + '</div></div>';
    const leave = '<div class="subrow"><button class="subbtn" data-act="leave">' + svg('log-out', 13) + esc(S.leave) + '</button></div>';
    if (surface === 'connecting') return code + '<p class="lhint">' + esc(st.error || (st.slow ? S.connectingSlow : S.connecting)) + '</p>' + leave;
    const rows = st.seats && st.seats.length ? st.seats : seatIds.map((id) => ({ id, empty: true }));
    return code + '<div class="wait-players">' + rows.map(cardChip).join('') + '</div>'
      + '<p class="lhint">' + esc(st.error || S.waiting) + '</p>' + leave;
  }
  // The strip: roster in side colours, one action where one applies, code, Leave.
  function stripHtml() {
    const spectator = st.mode === 'spectator';
    let inviteShown = false;
    const chips = st.seats.map((r) => {
      let cls = 'gchip', body, act = '';
      if (r.empty) {
        cls += ' open'; body = '<span class="dot"></span>' + chipParts(r, S.open);
        // The seated player's one action against a free seat: invite someone into it.
        if (!spectator && !inviteShown && st.code) { inviteShown = true; act = '<button class="subbtn" data-act="copy">' + copyLabel(S.invite) + '</button>'; }
      } else {
        body = dot(seatColor(r)) + chipParts(r, r.mine ? S.you : (!r.present ? S.away : ''));
        if (r.mine) cls += ' mine'; else if (!r.present) cls += ' away';
      }
      // A spectator's one action: take a seat that is free or has gone vacant.
      if (spectator && r.claimable && !r.mine) act = '<button class="subbtn" data-act="take" data-seat="' + esc(r.id) + '">' + svg('user-plus', 11) + esc(S.take) + '</button>';
      return '<span class="' + cls + '">' + body + '</span>' + act;
    }).join('');
    const copyBtn = inviteShown ? '' : '<button class="gbtn" data-act="copy" title="' + esc(st.copied === 'fail' ? S.copyFailed : (st.canShare ? S.copy : S.copyCode)) + '">' + (st.copied && st.copied !== 'fail' ? svg('check', 13) : svg('copy', 13)) + '</button>';
    return chips + '<span class="gright"><span class="gcode">' + esc(st.code || '') + '</span>' + copyBtn
      + '<button class="gbtn" data-act="leave" title="' + esc(S.leave) + '">' + svg('log-out', 13) + '</button></span>';
  }

  // THE RULE, applied in one place. Every setState ends here; no caller can put
  // the card over a live board because no caller chooses the surface.
  function apply() {
    const surface = surfaceFor(st);
    if (surface !== lastSurface) {
      if (surface === 'waiting') { waitingCard = !cardShown && !dismissed; cardShown = true; }
      else waitingCard = false;
      lastSurface = surface;
    }
    const cardOpen = surface === 'choose' || (!dismissed && (surface === 'connecting' || (surface === 'waiting' && waitingCard)));
    const inRoom = st.view === 'room';
    // Keep a half-typed code across repaints (the badCode hint used to wipe it).
    const typed = el.querySelector && el.querySelector('.code-in');
    if (typed) st.codeValue = typed.value;
    const key = JSON.stringify([surface, cardOpen, inRoom, st.code, st.mode, st.error, st.copied, st.codeOpen, st.canShare, st.slow, st.busy,
      st.last && st.last.code, st.last && st.last.solo,
      (st.seats || []).map((r) => [r.id, r.uid, r.name, r.mine, r.present, r.vacant, r.empty, r.claimable])]);
    if (key === sig) return;
    sig = key;
    if (overlay) {
      overlay.classList.toggle('off', !cardOpen); overlay.classList.toggle('glob-room', inRoom);
      for (const sf of ['choose', 'connecting', 'waiting']) overlay.classList.toggle('glob-' + sf, surface === sf);
    }
    if (closeBtn) closeBtn.hidden = !(cardOpen && surface !== 'choose');
    el.innerHTML = inRoom ? cardRoomHtml(surface) : chooseHtml();
    if (strip) {
      const own = inRoom && !st.busy;
      strip.classList.toggle('glob-strip', own);
      strip.innerHTML = own ? stripHtml() : stripHome;
    }
  }
  function resetJoin() { dismissed = false; cardShown = false; waitingCard = false; lastSurface = null; prevSeats = null; st.slow = false; }
  function armSlow() {
    if (slowTimer) { clearTimeout(slowTimer); slowTimer = null; }
    st.slow = false;
    if (st.busy) slowTimer = setTimeout(() => { slowTimer = null; if (st.busy) { st.slow = true; apply(); } }, 8000);
  }
  function announce(text, ms) {
    if (!doc || !doc.body || !text) return;
    let t = doc.getElementById('glob-toast');
    if (!t) { t = doc.createElement('div'); t.id = 'glob-toast'; t.className = 'glob-toast'; t.setAttribute('aria-live', 'polite'); doc.body.appendChild(t); }
    t.textContent = String(text); t.classList.add('on');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toastTimer = null; t.classList.remove('on'); }, typeof ms === 'number' && ms > 0 ? ms : 1600);
  }
  function setState(patch) {
    patch = patch || {};
    const prevCode = st.code;
    if (patch.view === 'choose' && st.view !== 'choose') resetJoin();
    if (Array.isArray(patch.seats)) {
      // Announce presence changes only once the room is live on screen, never
      // for the first snapshot (that is the room as found, not a change).
      if (prevSeats && st.view === 'room' && !st.busy) { const ev = presenceEvents(prevSeats, patch.seats, S); if (ev.length) announce(ev.join(' · '), PRESENCE_TOAST_MS); }
      prevSeats = patch.seats.map((r) => Object.assign({}, r));
    }
    Object.assign(st, patch);
    // Remember the room when the join has SUCCEEDED (first non-busy in-room
    // snapshot), not when it was attempted. begin() used to write the sticky
    // before minting, so a mistyped code or a dead room became the remembered
    // room and, under the old auto-join, the room every later boot silently
    // fell into. Now a failed join leaves the previous memory alone and the
    // menu never offers to rejoin a room the player was never in.
    if (st.view === 'room' && !st.busy && st.code && !remembered) {
      remembered = true;
      writeSticky(cfg.base, st.code, joinSolo);
      st.last = readSticky(cfg.base) || { code: st.code, solo: joinSolo, at: Date.now() };
    }
    // A failed join lands back on the choose view with the code field open and
    // the code still in it, so "try again" is one keypress, not a retype.
    if (patch.view === 'choose' && st.error && prevCode && lastSource !== 'create' && lastSource !== 'solo' && lastSource !== 'rejoin') { st.codeOpen = true; st.codeValue = prevCode; }
    if ('busy' in patch) armSlow();
    apply();
  }
  function dismiss() { dismissed = true; waitingCard = false; sig = ''; apply(); }
  function begin(code, o) {
    if (st.busy) return;
    // The sticky is written in setState once the room is actually reached.
    joinSolo = !!(o && o.solo); remembered = false;
    lastCode = code; lastSource = (o && o.source) || '';
    resetJoin();
    Object.assign(st, { view: 'room', code, busy: true, error: '', seats: [], live: false, mode: 'spectator', copied: '' });
    armSlow();
    apply();
    try { if (typeof cfg.onJoin === 'function') cfg.onJoin(code, o); } catch (e) { setState({ view: 'choose', busy: false, error: S.joinFailed }); }
  }

  async function onClick(ev) {
    const b = ev.target && ev.target.closest ? ev.target.closest('[data-act]') : null;
    if (!b || b.disabled) return;
    if (!(el.contains(b) || (strip && strip.contains(b)))) return;
    const act = b.getAttribute('data-act');
    if (act === 'friend') begin(genCode(host, cfg.base), { solo: false, source: 'create' });
    else if (act === 'rejoin') { if (st.last && st.last.code) begin(st.last.code, { solo: !!st.last.solo, source: 'rejoin' }); }
    else if (act === 'solo') begin(genCode(host, cfg.base), { solo: true, source: 'solo' });
    else if (act === 'code') {
      st.codeOpen = !st.codeOpen; st.error = ''; sig = ''; apply();
      const inp = el.querySelector('.code-in'); if (st.codeOpen && inp) inp.focus();
    } else if (act === 'join') {
      const inp = el.querySelector('.code-in');
      const code = normCode(inp && inp.value);
      if (!code) { st.error = S.badCode; sig = ''; apply(); const i2 = el.querySelector('.code-in'); if (i2) i2.focus(); return; }
      begin(code, { solo: false, source: 'code' });
    } else if (act === 'copy') {
      const r = st.canShare ? await inviteUrl(host, st.code) : null;
      const ok = await copyText(r ? r.url : st.code);
      // A denied clipboard must not look like a success: say so, and the code
      // itself is user-select:all so a manual copy still works.
      st.copied = ok ? (r ? 'link' : 'code') : 'fail'; apply();
      if (copyTimer) clearTimeout(copyTimer);
      copyTimer = setTimeout(() => { copyTimer = null; st.copied = ''; if (el.isConnected) apply(); }, ok ? 1600 : 2600);
    } else if (act === 'take') {
      try { if (typeof cfg.onTake === 'function') cfg.onTake(b.getAttribute('data-seat')); } catch (_) {}
    } else if (act === 'leave') {
      clearSticky(cfg.base); st.last = null;
      // Clear the DEEPLINK too, not just the sticky key. resolveRoom reads
      // `#room=` first and re-writes the sticky from it, so clearing one and not
      // the other welded the player to the room: Leave rejoined it, and so did
      // every fresh load, with no route back to the menu short of deleting a
      // localStorage key by hand (two-account test, 2026-09-06). Combined with a
      // bad join that is a trap, since the room you cannot leave is the wrong one.
      try { const W = cfg.host && cfg.host.workspace; if (W && typeof W.setDeeplink === 'function') W.setDeeplink(null); } catch (_) {}
      try { if (typeof cfg.onLeave === 'function') cfg.onLeave(); } catch (_) {}
    }
  }
  el.addEventListener('click', onClick);
  if (strip) strip.addEventListener('click', onClick);
  el.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Enter' || !ev.target || !ev.target.classList || !ev.target.classList.contains('code-in')) return;
    const j = el.querySelector('[data-act="join"]'); if (j) j.click();
  });
  if (doc) doc.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Escape' || !overlay || overlay.classList.contains('off') || surfaceFor(st) === 'choose') return;
    dismiss();
  });
  el.addEventListener('input', (ev) => {
    const t = ev.target; if (!t || !t.classList || !t.classList.contains('code-in')) return;
    const v = extractCode(t.value); if (v !== t.value) t.value = v;
  });
  // Paste needs its OWN handler: the browser applies `maxlength` BEFORE the
  // `input` event fires, so by the time the sanitizer above runs the invite link
  // has already been chopped to the field width and no longer contains `room=`.
  // That is why widening the field did not fix this: at maxlength 5 a pasted link
  // became `HTTPS`, at 12 it became `HTTPSMACB`, and both are VALID 4-to-12 codes,
  // so the client silently joined a junk room and sat on "Connecting to the room"
  // forever (two-account test, 2026-09-06). Read the untruncated string off the
  // clipboard event instead, and extract the code from that.
  el.addEventListener('paste', (ev) => {
    const t = ev.target; if (!t || !t.classList || !t.classList.contains('code-in')) return;
    let raw = '';
    try { raw = ((ev.clipboardData || (typeof window !== 'undefined' && window.clipboardData)) || { getData: () => '' }).getData('text') || ''; } catch (_) { return; }
    if (!raw) return;
    ev.preventDefault();
    t.value = extractCode(raw);
  });

  apply();
  return { setState, open: apply, close: dismiss, announce, get state() { return st; }, strings: S };
}
