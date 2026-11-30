/**
 * arcade-room — the room-module helper the arcade games share.
 *
 * THIS FILE IS COPIED, NOT IMPORTED. A room module's import graph is fetched
 * from `<moduleBase>/<app>/` and resolved by the service's own resolver, which
 * rejects bare specifiers and throws "import escapes the app bundle" on a `..`
 * that walks past the app root. A cross-app `../../shared/...` import is
 * therefore impossible by construction, so every app on this rail carries a
 * byte-identical copy at `<app>/rooms/arcade-room.mjs`.
 *
 * The copies are held identical by apps/game-rooms/tests/rooms-modules.test.ts,
 * which is in the root `pnpm test` gate. That test is the ONLY control: the
 * loader strips `?v=` cache busters, so the usual pin discipline catches
 * nothing here, and three copies with no guard drift into three subtly
 * different games.
 *
 * The canonical original lives at public/widgets/shared/rooms-server/ and is
 * imported by nothing at runtime, so the widget bundler never sweeps it into an
 * app bundle. Edit the original, then re-copy.
 *
 * WHAT IS IN HERE is exactly the five things that are mechanical, easy to get
 * subtly wrong, and identical for every arcade game.
 */

/* ------------------------------------------------------------------ */
/* 1. Keyed collections                                                */
/* ------------------------------------------------------------------ */

/**
 * The wire delta-encodes only top-level `{ id: { field } }` maps; an array
 * becomes ONE JSON string re-shipped whole on any change. The sims push bombs,
 * blasts and bullets onto arrays with no id of their own, so the conversion
 * happens at the state boundary.
 *
 * Two rules the keys must obey, both learned the hard way:
 *
 *  - STABLE for the entity's life. A positional key ("x,y") looks tempting and
 *    is wrong: a kicked bomb changes cell every tick, so the entity would be
 *    deleted and recreated each tick (no delta win at all) and the renderer's
 *    per-entity glide would reset. Two overlapping explosions also put two
 *    blasts on one cell, and collapsing them changes who gets credited for a
 *    kill.
 *  - NUMERIC and monotonic. The client rebuilds a collection by iterating the
 *    map's keys, and the 3D scenes address bomb and blast meshes by ARRAY
 *    INDEX, so the order must be creation order or meshes swap pool slots
 *    between ticks and slide across the board. Ascending numeric keys give
 *    exactly that, on both sides.
 *
 * Identity survives one step call (the sims mutate in place and filter), which
 * is all `toSim` needs: it rebuilds the object-to-key map from the state at the
 * top of every step, so a rehydrated checkpoint (parsed fresh from JSON, all
 * identity gone) is handled with no special case.
 *
 * The key is also STAMPED onto the entity as `id`, because the client gets an
 * unordered map and a renderer that pools meshes needs to recognise the same
 * entity between frames. The sims never read it.
 */
export function toSim(state, spec) {
  const sim = { ...state };
  const ids = new Map();
  for (const col of spec.arrays) {
    const src = state[col] || {};
    const list = [];
    for (const k of numericKeys(src)) { const e = src[k]; list.push(e); ids.set(e, k); }
    sim[col] = list;
  }
  sim.__ids = ids;
  sim.fx = []; // fx never rides the state: it ships as a broadcast effect
  return sim;
}

/** Project the mutated sim back into wire-shaped state. */
export function fromSim(state, sim, spec) {
  const next = { ...state, ...sim };
  let n = (state.nextId | 0) || 1;
  for (const col of spec.arrays) {
    const out = {};
    for (const e of sim[col] || []) {
      let k = sim.__ids ? sim.__ids.get(e) : undefined;
      if (k == null) k = String(n++);
      if (e.id !== k) e.id = k;
      out[k] = e;
    }
    next[col] = out;
  }
  next.nextId = n;
  delete next.__ids;
  delete next.fx;
  normalizeNulls(next, spec.nullable || []);
  return next;
}

function numericKeys(obj) {
  const keys = Object.keys(obj);
  keys.sort((a, b) => (Number(a) - Number(b)) || (a < b ? -1 : a > b ? 1 : 0));
  return keys;
}

/**
 * 2. The root-scalar null landmine.
 *
 * A root scalar reset to `null` KEEPS ITS PREVIOUS VALUE on the wire forever:
 * the sync marks the key as seen and then writes nothing for null, so the
 * deletion sweep never clears it. A round-over card would name the previous
 * round's winner. Publish an empty string instead; the client facade maps the
 * empty sentinel back to null on read, so the games' `if (winner)` checks are
 * untouched.
 */
export function normalizeNulls(state, keys) {
  for (const k of keys) if (state[k] === null || state[k] === undefined) state[k] = '';
}

/* ------------------------------------------------------------------ */
/* 3. Input: a latch plus per-press edge counters                      */
/* ------------------------------------------------------------------ */

/**
 * Intents are per-tick EVENTS and the network batches them, so a movement
 * stream arrives in bursts with empty ticks between. Continuous input is
 * LATCHED in server-only state (a tick with no fresh intent keeps the last
 * one), which is exactly what the awareness field it replaces did.
 *
 * A discrete action gets its own zero-payload intent and its counter is
 * synthesized HERE. That is the fix, not a preference: the sims edge-trigger a
 * bomb on `inp.bomb > p.lastBomb` and reset `lastBomb` to 0 every round, so a
 * LATCHED counter left high from the previous round reads as a press on tick 0
 * and everyone who bombed last round detonates at their own spawn. The client
 * papered over that three separate ways; none of them can reach a server latch.
 * A counter that lives here is reset with the round and no press can exist that
 * was not sent during it.
 *
 * Returns the non-latched requests this tick, so the module's phase machine can
 * act on them.
 */
export function drainIntents(state, intents, cfg) {
  if (!state._inputs) state._inputs = {};
  if (!state._edge) state._edge = {};
  const out = { start: null, opts: null, restart: false };
  for (const it of intents) {
    if (!it || typeof it.type !== 'string') continue;
    if (it.type === cfg.move && it.payload && typeof it.payload === 'object') {
      state._inputs[it.playerId] = it.payload;
    } else if (cfg.edge && cfg.edge.indexOf(it.type) > -1) {
      state._edge[it.playerId] = ((state._edge[it.playerId] | 0) + 1);
    } else if (it.type === 'start') {
      out.start = { by: it.playerId, ...(it.payload && typeof it.payload === 'object' ? it.payload : {}) };
    } else if (it.type === 'setopts') {
      // MERGED, never replaced: two seats can flip two different toggles inside
      // one tick, and the second payload carries only its own key.
      out.opts = { ...(out.opts || {}), ...(it.payload && typeof it.payload === 'object' ? it.payload : {}) };
    } else if (it.type === 'restart') {
      out.restart = true;
    }
  }
  return out;
}

/** Clear the edge counters. Call this wherever the sim resets `lastBomb`. */
export function resetEdges(state) { state._edge = {}; }

/**
 * A direction the sim can use. The manifest schema REFUSES null for an
 * object-typed property, so "stop" travels as the zero vector and is mapped
 * back to no-input here. Sending the zero vector through as a real direction
 * instead is not harmless: the sims treat any truthy `dir` as a move request,
 * and the walk-into-a-bomb branch would then charge a movement cooldown every
 * other tick to a player standing still on their own bomb.
 */
export function vec(d) {
  if (!d || typeof d !== 'object') return null;
  const x = clampUnit(d.x), y = clampUnit(d.y);
  if (!x && !y) return null;
  return { x, y };
}
function clampUnit(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return 0;
  return n > 0 ? 1 : n < 0 ? -1 : 0;
}

/* ------------------------------------------------------------------ */
/* 4. Seat identity across a reconnect                                 */
/* ------------------------------------------------------------------ */

/**
 * A reconnect is a fresh join with a NEW seat id while the dropped seat is
 * still held (its timeout leave() fires only when the reconnect window
 * expires), so for that whole window the module sees two seats for one person.
 * The token-verified `userId` is the same across both, so re-key the live rows
 * onto the new seat and delete the old ones.
 *
 * Without this your player stands frozen as an unowned entity while you watch
 * as an extra spectator, and then gets deleted when the old seat times out.
 * `leave()` must therefore also refuse to act on a seat that is no longer in
 * the roster, or the delayed timeout undoes the rebind.
 *
 * Returns the prior seat id, or null when this is a genuinely new player.
 */
export function rebindSeat(state, player, cols) {
  const roster = state.roster || {};
  let prior = null;
  for (const id of Object.keys(roster)) {
    if (id !== player.id && roster[id] && roster[id].uid && roster[id].uid === player.userId) { prior = id; break; }
  }
  if (!prior) return null;
  const nextRoster = { ...roster };
  nextRoster[player.id] = { ...roster[prior], name: player.name || roster[prior].name };
  delete nextRoster[prior];
  state.roster = nextRoster;
  for (const col of cols) {
    const c = state[col];
    if (!c || !c[prior]) continue;
    const moved = { ...c[prior] };
    if (moved.id !== undefined) moved.id = player.id;
    const nextCol = { ...c, [player.id]: moved };
    delete nextCol[prior];
    state[col] = nextCol;
  }
  if (state._inputs) { const i = { ...state._inputs }; i[player.id] = i[prior]; delete i[prior]; state._inputs = i; }
  if (state._edge) { const e = { ...state._edge }; e[player.id] = e[prior]; delete e[prior]; state._edge = e; }
  return prior;
}

/** The lowest free seat index, so colours stay put across joins and leaves. */
export function freeIndex(roster, max) {
  const taken = new Set();
  for (const id of Object.keys(roster || {})) taken.add(roster[id] && roster[id].idx);
  for (let i = 0; i < max; i++) if (!taken.has(i)) return i;
  return 0;
}

/* ------------------------------------------------------------------ */
/* 5. The lobby advertisement                                          */
/* ------------------------------------------------------------------ */

/**
 * `$lobby` is what puts this room in the matchmaker directory and therefore in
 * the games' open-games list. Only the first 8 keys survive and strings are
 * truncated, and a CHANGE writes matchmaker metadata, so nothing fast-moving
 * belongs in here: no tick, no clock, no score.
 *
 * `state` maps a finished round back to 'lobby'. A room that advertises
 * 'playing' forever renders with a disabled Join button and is skipped by
 * quick-join, which is the single largest reason a live room never looked
 * joinable. Declare `$lobby` as visibility "server" in the manifest: the
 * matchmaker reads it from the state before the sync runs, so it still works
 * and stops being shipped to every client on every change.
 */
export function publishLobby(state, cfg) {
  state.$lobby = {
    public: state.isPublic === true,
    state: state.phase === 'playing' ? 'playing' : 'lobby',
    host: String(state.hostName || '').slice(0, 24),
    players: Object.keys(state.roster || {}).length,
    max: cfg.max,
    mode: cfg.mode || '',
  };
}
