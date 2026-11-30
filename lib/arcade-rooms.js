/**
 * arcade-rooms — the SERVER-AUTHORITATIVE connection facade for the arcade
 * games (bombers first; edge-invaders and multisnake follow onto this same
 * file).
 *
 * WHAT IT REPLACES
 * arcade-net.js gave each game a Yjs document plus awareness and left the game
 * to elect one CLIENT to run the sim and broadcast snapshots. This module hands
 * back a connection with the SAME read surface (`gmap` / `awareness` / `el` /
 * `ydoc.transact` / `destroy`) so a game's paint and input paths survive the
 * move, while the sim itself runs in the room module the platform ticks
 * (ADR-0030, `host.rooms`). Nobody is a host: `el.isHost()` is false for every
 * seat and the module gates who may start a round.
 *
 * WHY A FACADE RATHER THAN host.rooms DIRECTLY
 * Three games read the same six keys, latch the same movement input, ring the
 * same fx events and render from the same sim-shaped snapshot. Written once
 * here, each game's diff is its config plus its call sites; written three times
 * it is three chances to get the wire shape wrong.
 *
 * FIVE THINGS THIS FILE EXISTS TO GET RIGHT
 * 1. `host.rooms.join()` resolves NULL for every failure reason and never
 *    throws (sdk.v2.js). All three games route failures through
 *    `try { connect } catch (e) { leaveRoom(joinHint(e)) }`, so a null handle
 *    wired straight through would make the whole join-failure surface built on
 *    2026-09-06 unreachable. connectArcadeRoom THROWS, with a message head
 *    arcade-lobby's joinHint() understands.
 * 2. Intents are per-tick EVENTS, but movement was awareness state: a tick with
 *    no fresh message must keep the last input. Continuous input is latched at
 *    20 Hz and re-latched server-side; DISCRETE actions (a bomb, a shot) get
 *    their own zero-payload intent, because a latched counter left high from the
 *    previous round reads as a press on tick 0.
 * 3. A collection the client renders from a POOL addressed by array index (the
 *    3D scenes do this for bombs, blasts, bullets) must arrive in a stable
 *    order. The wire is a map, and map key order is not sim push order, so
 *    `arrays` collections are keyed by a monotonic NUMBER server-side and sorted
 *    numerically here.
 * 4. `rn.seatId` CHANGES on a reconnect (`$rejoined`). `conn.meId` is a getter,
 *    never a captured value, and the latch is re-armed so the new seat sends its
 *    current input within one interval.
 * 5. Solo play is a real offline mode again. `soloConn` runs the game's OWN room
 *    module on a browser interval, so solo and online share one rule set and
 *    solo needs no login, no socket and no server. Before this, "Solo" joined a
 *    live shared room named SOLO scoped to the app's catalog row, so two people
 *    practising alone landed in one another's game.
 *
 * PIN DISCIPLINE. `/widgets/shared/*` is served immutable for a year and `?v=`
 * is a CACHE KEY, not a version selector. This file is imported at `?v=1` by
 * bombers alone today; when Edge Invaders and Multisnake arrive they import the
 * same number, and any later EDIT here moves the pin at every site then present
 * in the same change, or clients run a skewed mix of two copies.
 *
 * Node-safe at module scope (no window/document reads outside functions) so the
 * pure parts run under `pnpm test:widgets`.
 */

/* ------------------------------------------------------------------ */
/* Identity + deeplink                                                 */
/* ------------------------------------------------------------------ */

const PALETTE = ['#39d98a', '#58a6ff', '#c084fc', '#f0b429', '#ff8fab', '#22d3ee', '#fb923c', '#a3e635'];

/** Deterministic per-id colour, for a game with no palette of its own. */
export function pickColor(id) {
  let h = 0; const s = String(id);
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return PALETTE[h % PALETTE.length];
}

/** The room code carried in the fullscreen / share deeplink, if any. */
export function deeplinkRoom(host) {
  try { return (host && host.workspace && host.workspace.params && host.workspace.params.room) || null; } catch (_) { return null; }
}

/**
 * Clear the deeplink. The handle clears its own on leave(), so this is for the
 * two paths that never got a handle: a FAILED join, and solo play.
 */
export function clearDeeplink(host) {
  try { if (host && host.workspace && host.workspace.setDeeplink) host.workspace.setDeeplink(null); } catch (_) {}
}

/** A shareable lobby code in the shared alphabet (no O/0/I/1 confusion). */
export function generateCode(host, n = 5) {
  try { if (host && host.rooms && host.rooms.generateCode) return host.rooms.generateCode(n); } catch (_) {}
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let s = '';
  for (let i = 0; i < n; i++) s += A[Math.floor(Math.random() * A.length)];
  return s;
}

/** The sentinel the games use for offline practice. Never a server room. */
export const SOLO = 'SOLO';

/* ------------------------------------------------------------------ */
/* Snapshot shaping                                                    */
/* ------------------------------------------------------------------ */

/**
 * `arrays` collections ride the wire as maps keyed by a monotonic NUMBER
 * assigned by the room module, and come back here as a plain object. Sorting on
 * the numeric key restores creation order, which is what an index-addressed
 * mesh pool needs: without it a bomb and a blast can swap pool slots between
 * ticks and the already-visible mesh glides across the board.
 */
function orderedValues(col) {
  const keys = Object.keys(col || {});
  keys.sort((a, b) => (Number(a) - Number(b)) || (a < b ? -1 : a > b ? 1 : 0));
  const out = [];
  for (const k of keys) out.push(col[k]);
  return out;
}

/**
 * Rebuild the sim-shaped object the renderers expect from the wire-shaped
 * snapshot, per the game's `shape` config:
 *   keyed   collections passed through as-is (already `{ id: {...} }`)
 *   arrays  collections turned back into ordered arrays
 *   scalars root keys whose EMPTY sentinel maps back to null on read
 *
 * The empty sentinel is not cosmetic. A root scalar reset to `null` keeps its
 * previous value on the wire forever (state-sync marks the key seen and then
 * writes nothing, so the deletion sweep skips it), so the modules publish `''`
 * and the mapping back to null happens here, where the games' `if (winner)`
 * reads are already written.
 */
function shapeSnapshot(raw, shape, fxRing) {
  const s = raw || {};
  const out = { ...s };
  for (const col of shape.arrays || []) out[col] = orderedValues(s[col]);
  for (const col of shape.keyed || []) out[col] = s[col] || {};
  const scalars = shape.scalars || {};
  for (const k of Object.keys(scalars)) if (s[k] === scalars[k] || s[k] == null) out[k] = null;
  if (fxRing) out.fx = fxRing;
  return out;
}

/* ------------------------------------------------------------------ */
/* The connection facade                                               */
/* ------------------------------------------------------------------ */

/**
 * Build the shared surface over an input/output pair. `io` is either a
 * `host.rooms` handle (online) or the in-browser solo driver; both expose
 * `snapshot()`, `send(type, payload)` and a live `seatId`.
 */
function makeConn(io, cfg, meta) {
  const shape = cfg.shape || {};
  const fxKeep = typeof shape.fx === 'number' ? shape.fx : 0;
  const fxRing = fxKeep ? [] : null;
  const gmapCbs = [], awarenessCbs = [];
  let watchKey = '';

  // ---- input latch -------------------------------------------------------
  // 20 Hz against the manifest's 30/s allowance, gated on a dirty flag, so a
  // held key costs one message per change and not one per frame. Deliberately
  // NOT derived from tickHz: a latch at exactly one tick period leaves the
  // worst-case input a whole tick stale, and one number keeps this file free of
  // per-game timing.
  const latch = cfg.input && cfg.input.latch ? cfg.input.latch : {};
  const pending = {};
  let seq = 0, dirty = false;
  const sendLatched = () => {
    if (!dirty) return;
    dirty = false;
    const msg = {};
    for (const k of Object.keys(latch)) {
      const spec = latch[k];
      const v = pending[k];
      // An explicit ZERO is the stop signal. `null` cannot travel: the manifest
      // schema rejects null for an object-typed property, and the modules map
      // the zero vector back to "no input" before the sim sees it.
      msg[spec.field || k] = v == null ? spec.zero : v;
    }
    if (cfg.input.seq !== false) msg.seq = ++seq;
    io.send(cfg.input.intent || 'input', msg);
  };
  const sendTimer = setInterval(sendLatched, (cfg.input && cfg.input.hz ? 1000 / cfg.input.hz : 50));

  const setInput = (field, value) => {
    if (!latch[field]) return;
    pending[field] = value;
    dirty = true;
  };

  // ---- snapshot ----------------------------------------------------------
  let raw = io.snapshot() || {};
  const onSnapshot = (s) => {
    raw = s || {};
    const keys = cfg.watchKeys || ['phase', 'winner'];
    let key = '';
    for (const k of keys) key += '|' + String(raw[k] == null ? '' : raw[k]);
    key += '|' + Object.keys(raw.roster || {}).sort().join(',');
    if (key === watchKey) return;
    watchKey = key;
    for (const cb of gmapCbs.slice()) { try { cb(); } catch (_) {} }
    for (const cb of awarenessCbs.slice()) { try { cb(); } catch (_) {} }
  };
  const onEffect = (p) => {
    if (fxRing && p && p.kind === 'fx' && Array.isArray(p.events)) {
      // Re-ring the broadcast so each game's existing consumeFx dedupe (which
      // only ever looked at `e.t` against the last seen tick) works unchanged.
      // Capped to match the sim's own FX_KEEP, so the ring behaves as it did
      // when it rode inside the state.
      for (const e of p.events) fxRing.push({ ...e, t: p.tick });
      if (fxRing.length > fxKeep) fxRing.splice(0, fxRing.length - fxKeep);
    }
    if (p && p.kind === '$rejoined') {
      // Re-seated in place after a service bounce. Identity follows io.seatId
      // live, but the new seat has sent nothing yet: re-arm the latch so the
      // next interval re-states the current input instead of standing still.
      dirty = true;
      for (const cb of gmapCbs.slice()) { try { cb(); } catch (_) {} }
    }
  };

  // ---- gmap: read projection + write routing -----------------------------
  // Optimistic echo for a toggle: `setopts` costs a round trip, and a control
  // that does not move for 100 ms reads as broken. The echo is dropped the
  // moment the snapshot agrees, so a REFUSED setopts (a round in progress)
  // settles back to the truth rather than lying.
  const echo = {};
  const project = (k) => {
    const p = cfg.gmap && cfg.gmap[k];
    return p ? p(raw) : undefined;
  };
  const gmap = {
    get(k) {
      if (k in echo) {
        const live = project(k);
        if (live === echo[k]) delete echo[k];
        else return echo[k];
      }
      return project(k);
    },
    has(k) { return !!(cfg.gmap && cfg.gmap[k]); },
    set(k, v) {
      const rule = cfg.set && cfg.set[k];
      if (!rule || rule === 'ignore') return;      // server-owned: silently dropped
      if (rule.restart) { io.send('restart', {}); return; }
      if (rule.intent) {
        const payload = {};
        payload[rule.field || k] = v;
        if (rule.echo !== false) echo[k] = v;
        io.send(rule.intent, payload);
      }
    },
    observe(cb) { gmapCbs.push(cb); },
    unobserve(cb) { const i = gmapCbs.indexOf(cb); if (i > -1) gmapCbs.splice(i, 1); },
  };

  // ---- awareness shim ----------------------------------------------------
  // No peer awareness exists here (the server owns presence), but the games
  // read their OWN fields back, and one of them paints a results screen from
  // getLocalState(). Every field is echoed locally; latch fields also feed the
  // 20 Hz sender.
  const localState = {};
  const awareness = {
    setLocalStateField(k, v) { localState[k] = v; setInput(k, v); },
    getLocalState() { return localState; },
    getStates() { return new Map(); },
    on(ev, cb) { if (ev === 'change') awarenessCbs.push(cb); },
    off(ev, cb) { const i = awarenessCbs.indexOf(cb); if (i > -1) awarenessCbs.splice(i, 1); },
  };

  const el = {
    isHost: () => meta.solo === true, // authority is server-side; only solo "hosts"
    presentPeers: () => Object.keys(raw.roster || {}),
    peerUser: (id, roster) => ({
      name: (roster && roster[id] && roster[id].name) || (raw.roster && raw.roster[id] && raw.roster[id].name) || 'Player',
      color: (roster && roster[id] && roster[id].color) || pickColor(id),
    }),
  };

  const snapSim = () => {
    if (cfg.ready && !cfg.ready(raw)) return null;
    return shapeSnapshot(raw, shape, fxRing);
  };

  const conn = {
    online: meta.online,
    roomsMode: true,
    solo: meta.solo === true,
    get meId() { return io.seatId; },
    myName: meta.name,
    myColor: pickColor(io.seatId),
    roomCode: meta.code,
    rn: meta.rn || null,
    get stepMs() { return (raw && raw.stepMs) || meta.stepMs || 100; },
    snapshot: () => raw,
    snapSim,
    gmap,
    awareness,
    el,
    ydoc: { transact: (f) => { try { f(); } catch (_) {} }, getMap: () => gmap },
    /** Latch one continuous input field (movement). */
    input: setInput,
    /** One DISCRETE action this instant: its own intent, no payload, no latch. */
    edge: (type) => io.send(type, {}),
    /** Escape hatch for a game-specific intent (multisnake's discrete steer). */
    intent: (type, payload) => io.send(type, payload || {}),
    start: (opts) => io.send('start', opts || {}),
    restart: () => io.send('restart', {}),
    setOpts: (o) => io.send('setopts', o || {}),
    onRoomEnd: (cb) => { meta.onEnd(cb); },
    destroy: () => { clearInterval(sendTimer); meta.dispose(); },
  };
  meta.wire({ onSnapshot, onEffect });
  return conn;
}

/**
 * Join (or create) an authoritative room and wrap it.
 *
 * THROWS on failure, with a message head arcade-lobby's joinHint() maps to
 * player copy. `host.rooms.join()` resolves null for every reason at once
 * (service down, bad code, refused seat, room full), so the best this layer can
 * do is separate "the service is not reachable from this mount" from everything
 * else. Naming the actual reason needs a reason channel on the SDK join; until
 * then a refused seat and a dead pod read the same, which is a real step back
 * from what the previous rail could say.
 */
export async function connectArcadeRoom(host, code, { room, name, options, config, timeoutMs = 12000 } = {}) {
  if (!host || !host.rooms) throw new Error('service_unavailable: this app has no rooms transport');
  const rn = await host.rooms.join({ room, code, name, options: options || {}, timeoutMs });
  if (!rn) {
    let up = false;
    try { up = await host.rooms.available(); } catch (_) { up = false; }
    throw new Error(up ? 'join_failed: the room did not accept this join' : 'service_unavailable: rooms endpoint unavailable');
  }
  // `room=<CODE>` so maximize, fullscreen and share links restore the room; the
  // handle clears it again on leave().
  try { rn.setDeeplink(); } catch (_) {}
  const unsubs = [];
  let endCb = null;
  return makeConn(
    {
      get seatId() { return rn.seatId; },
      snapshot: () => rn.snapshot(),
      send: (type, payload) => rn.sendIntent(type, payload),
    },
    config,
    {
      online: true,
      solo: false,
      name,
      code,
      rn,
      stepMs: config.tickHz ? Math.round(1000 / config.tickHz) : 100,
      wire: ({ onSnapshot, onEffect }) => {
        unsubs.push(rn.onSnap(onSnapshot));
        unsubs.push(rn.onEvent(onEffect));
        unsubs.push(rn.onEnd((m) => { if (endCb) endCb(m); }));
      },
      onEnd: (cb) => { endCb = cb; },
      dispose: () => {
        for (const u of unsubs) { try { u(); } catch (_) {} }
        try { rn.leave(); } catch (_) {}
      },
    },
  );
}

/**
 * Offline practice: the game's OWN room module, ticked in this browser.
 *
 * `mod` is the app's `rooms/<name>.rooms.mjs` namespace. The module contract is
 * small and browser-compatible on purpose (initialState / join / step / leave /
 * dispose, pure, no imports outside the app folder, no timers), so one rule set
 * serves both transports and solo cannot drift from online. It needs no login,
 * no socket and no service.
 */
export function soloConn(mod, { name = 'You', options = {}, config, stepMs } = {}) {
  const ms = stepMs || (config.tickHz ? Math.round(1000 / config.tickHz) : 100);
  const seatId = 'solo';
  let state = mod.initialState({ ...options, seed: (Math.random() * 0xffffffff) >>> 0, baseMs: Date.now(), dtMs: ms, maxStateBytes: 262144, maxPlayers: 4, room: config.room, code: SOLO });
  if (mod.join) {
    const out = mod.join(state, { id: seatId, name, userId: seatId });
    if (out && out.state) state = out.state; else if (out && out.accept !== false) state = out;
  }
  let tick = 0;
  const queue = [];
  let onSnapshot = null, onEffect = null;
  const timer = setInterval(() => {
    const slice = queue.splice(0, queue.length);
    let out;
    try { out = mod.step(state, slice, ms / 1000); } catch (e) { try { console.debug('[arcade-rooms] solo step failed', e); } catch (_) {} return; }
    if (!out) return;
    state = out.state !== undefined ? out.state : out;
    tick++;
    if (onEffect && Array.isArray(out.effects)) {
      for (const e of out.effects) if (e && e.op === 'broadcast') onEffect(e.payload);
    }
    if (onSnapshot) onSnapshot(state);
  }, ms);
  return makeConn(
    {
      seatId,
      snapshot: () => state,
      send: (type, payload) => { queue.push({ type, playerId: seatId, payload: payload || {} }); },
    },
    config,
    {
      online: false,
      solo: true,
      name,
      code: SOLO,
      stepMs: ms,
      wire: (h) => { onSnapshot = h.onSnapshot; onEffect = h.onEffect; },
      onEnd: () => {},
      dispose: () => { clearInterval(timer); onSnapshot = null; onEffect = null; },
    },
  );
}

/* ------------------------------------------------------------------ */
/* Directory: the open-games list, backed by the service matchmaker    */
/* ------------------------------------------------------------------ */

/**
 * Pure shaping of matchmaker rows into the shape arcade-lobby's roomListHtml
 * renders (exported for tests). Rows arrive with players/max already
 * normalized over the engine's clients/maxClients, plus whatever the room
 * published in `$lobby`.
 *
 * The `over` to `lobby` clamp is applied here as well as in the module. A
 * running room keeps its pinned module bytes for its whole life, so for one
 * match after a deploy the fleet is mixed and a room on the older bytes can
 * still advertise a finished round as "in round" forever, which is exactly the
 * state that made a live room look unjoinable.
 */
export function pickRooms(rows, room) {
  const out = [];
  for (const r of rows || []) {
    if (!r || typeof r !== 'object') continue;
    if (room && r.room && r.room !== room) continue;
    const code = typeof r.code === 'string' ? r.code : '';
    if (!code) continue;
    out.push({
      code,
      host: (r.host && String(r.host).slice(0, 24)) || 'Player',
      players: Math.max(0, r.players | 0),
      max: Math.max(1, (r.max | 0) || 4),
      state: r.state === 'playing' ? 'playing' : 'lobby',
      mode: r.mode || null,
      joinable: r.joinable !== false,
    });
  }
  out.sort((a, b) =>
    ((a.state === 'lobby' ? 0 : 1) - (b.state === 'lobby' ? 0 : 1))
    || (b.players - a.players)
    || (a.code < b.code ? -1 : 1));
  return out;
}

/** Best joinable public room right now, or null so the caller hosts one. */
export function quickPick(rows, room) {
  const open = pickRooms(rows, room).filter((r) => r.state === 'lobby' && r.players < r.max);
  return open.length ? open[0].code : null;
}

const OFFLINE_DIR = {
  online: false,
  list: () => [],
  subscribe: () => () => {},
  advertise: () => () => {},
  withdraw: () => {},
  quickJoin: () => null,
};

/**
 * The open-games directory, shaped exactly like arcade-net's so
 * `arcade-lobby.openDirectory(arcadeRooms, host)` and its bounded retry work
 * against it unchanged. The service owns listings now, so `advertise` is a
 * no-op: a room appears the moment its module publishes `$lobby`, and vanishes
 * when the room disposes, with no client heartbeat to miss.
 *
 * KNOWN LIMIT, stated because the list is supposed to tell the truth:
 * `host.rooms.list()` resolves `[]` for a failed fetch and for an empty
 * directory alike, so `available()` (bridge present, endpoint and app id named)
 * is the only signal separating "unreachable" from "nothing open". A service
 * that is configured but down therefore still reads as "No open games yet".
 * Closing that needs a failure channel on the SDK listing.
 */
export async function directory(host, { room, pollMs = 4000 } = {}) {
  if (!host || !host.rooms) return OFFLINE_DIR;
  let up = false;
  try { up = await host.rooms.available(); } catch (_) { up = false; }
  if (!up) return OFFLINE_DIR;

  let rows = [];
  const subs = [];
  let timer = null;
  const refresh = async () => {
    let next = [];
    try { next = await host.rooms.list(); } catch (_) { next = []; }
    rows = pickRooms(next, room);
    for (const cb of subs.slice()) { try { cb(rows); } catch (_) {} }
  };
  // One fetch up front so quickJoin() has an answer on the first click, which
  // happens well before any subscriber exists.
  await refresh();

  return {
    online: true,
    list: () => rows,
    subscribe(cb) {
      subs.push(cb);
      if (!timer) timer = setInterval(refresh, pollMs);
      try { cb(rows); } catch (_) {}
      void refresh();
      return () => {
        const i = subs.indexOf(cb);
        if (i > -1) subs.splice(i, 1);
        if (!subs.length && timer) { clearInterval(timer); timer = null; }
      };
    },
    advertise: () => () => {},   // the ROOM publishes $lobby; no client heartbeat
    withdraw: () => {},
    quickJoin: () => quickPick(rows, room),
  };
}
