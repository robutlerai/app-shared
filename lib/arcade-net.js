/**
 * arcade-net — shared realtime-arcade netcode for the Robutler mini-games.
 *
 * The CODE-LOBBY model (same as robongus): `host.collab.room(contentId)` is the
 * room base; `.join(code)` mints a room-scoped token, so players share a game by
 * CODE (New = random code, Join = enter a code, Play = a default code) rather
 * than being stuck to one workspace-wide room. Falls back to a solo stub when
 * there is no collab/workspace so every game is still playable standalone.
 *
 * Used by: multisnake, bombers, edge-invaders, vsblocks. Each game owns its sim,
 * render, lobby UI and (for host-authoritative games) its ~15-line host loop;
 * this module owns the connection + host election + presence, which is the part
 * that must be identical across games.
 */

const PALETTE = ['#39d98a', '#58a6ff', '#c084fc', '#f0b429', '#ff8fab', '#22d3ee', '#fb923c', '#a3e635'];
export function pickColor(id) { let h = 0; const s = String(id); for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0; return PALETTE[h % PALETTE.length]; }

function userName(host) {
  try { const u = host.user && host.user.current && host.user.current(); return (u && (u.name || u.displayName)) || 'Player'; } catch (_) { return 'Player'; }
}

function roomBase(host) { return (host.workspace && host.workspace.contentId) || null; }

/** A shareable lobby code (delegates to the room helper; local fallback if absent). */
export function generateCode(host, n = 4) {
  try { const b = roomBase(host); if (b && host.collab) { const api = host.collab.room(b); if (api.generateCode) return api.generateCode(n); } } catch (_) {}
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; let s = ''; for (let i = 0; i < n; i++) s += A[Math.floor(Math.random() * A.length)]; return s;
}

/**
 * Connect to a room by code. Resolves to a connection:
 *   { online, ydoc, provider, awareness, gmap, meId, myName, myColor, roomCode }
 * or a SOLO stub ({ online:false, meId:'solo', ... }) when collab is unavailable.
 * `gmapName` is the durable Y.Map name (default 'game').
 */
export async function connectRoom(host, code, { gmapName = 'game', deeplink = true } = {}) {
  const base = roomBase(host);
  const myName = userName(host);
  if (!base || !host.collab) return { online: false, meId: 'solo', myName, myColor: pickColor('solo'), roomCode: 'solo' };
  const roomApi = host.collab.room(base);
  const tok = await roomApi.join(code);
  const Y = await import('yjs');
  const { HocuspocusProvider } = await import('@hocuspocus/provider');
  const ydoc = new Y.Doc();
  // Collab JWTs are SHORT-LIVED (5 min) and SINGLE-USE (jti replay guard), and
  // the pod hard-disconnects at exp — so a provider that reuses its boot-time
  // token dies permanently on the first reconnect (token_expired loop). Mint a
  // FRESH token per connection attempt; throttle so reconnect backoff bursts
  // can't storm the per-user mint rate limit.
  // Boot token rides exactly once; every later attempt mints FRESH with
  // in-flight dedup. (The old ">5s throttle" version replayed the consumed
  // boot token during fast reconnect storms — ~1-2s Hocuspocus backoff lands
  // inside the window — locking the client out with token_replay.) On mint
  // failure return the LAST token, never throw: a sendToken() throw stalls
  // the attempt until the pod's 30s idle timeout.
  const mintState = { boot: tok.token, last: tok.token, inflight: null };
  // `dead` guards against a torn-down provider that keeps trying to reconnect:
  // if HocuspocusProvider fires one more auth attempt after destroy(), freshToken
  // returns without a NEW mint. Without this, leave→create cycles leave zombie
  // providers each re-minting on their own backoff, and a handful of them storm
  // the 20-joins/min per-user limit → the next real create can't get a token.
  let dead = false;
  const freshToken = () => {
    if (dead) return mintState.last;
    if (mintState.boot) { const t = mintState.boot; mintState.boot = null; return t; }
    if (!mintState.inflight) {
      mintState.inflight = roomApi.join(code)
        .then((t) => { if (t && t.token) mintState.last = t.token; return mintState.last; })
        .catch(() => mintState.last)
        .finally(() => { mintState.inflight = null; });
    }
    return mintState.inflight;
  };
  const provider = new HocuspocusProvider({ url: tok.wsUrl, name: tok.roomId, token: freshToken, document: ydoc });
  const awareness = provider.awareness;
  const meId = String(awareness.clientID);
  const myColor = pickColor(meId);
  awareness.setLocalStateField('user', { id: meId, name: myName, color: myColor });
  const rc = String(tok.roomId || '').split(':').pop() || code;
  // Publish the room into the fullscreen/share deep-link so a `/w/<id>` open
  // rejoins THIS room instead of booting a fresh lobby (host.workspace.params.room).
  try { if (deeplink && host.workspace && host.workspace.setDeeplink) host.workspace.setDeeplink('room=' + rc); } catch (_) {}
  // Full teardown: stop token minting FIRST (so no reconnect re-mints), then
  // destroy the provider (closes the WS + kills its reconnect timers), then the
  // doc. Callers MUST use this on leave instead of poking provider/ydoc directly.
  const destroy = () => {
    dead = true;
    try { if (provider.disconnect) provider.disconnect(); } catch (_) {}
    try { if (provider.destroy) provider.destroy(); } catch (_) {}
    try { ydoc.destroy(); } catch (_) {}
  };
  return { online: true, Y, ydoc, provider, awareness, gmap: ydoc.getMap(gmapName), meId, myName, myColor, roomCode: rc, destroy };
}

/** The room code carried in the fullscreen/share deep-link, if any — so a game
 *  can auto-rejoin on boot instead of showing the lobby. */
export function deeplinkRoom(host) {
  try { return (host && host.workspace && host.workspace.params && host.workspace.params.room) || null; } catch (_) { return null; }
}
/** Clear the deep-link (e.g. on Leave/Solo) so a later fullscreen doesn't rejoin a dead room. */
export function clearDeeplink(host) {
  try { if (host && host.workspace && host.workspace.setDeeplink) host.workspace.setDeeplink(null); } catch (_) {}
}

/**
 * Host election + presence helpers over a connection. The HOST is the room
 * OWNER (the creator, who stamps `gmap.owner` = their clientID) while present;
 * otherwise the peer with the lowest awareness clientID. The host runs the
 * authoritative sim + owns the lobby controls; peers render its broadcast. On
 * owner/host leave the next-lowest clientID takes over (migration). Rooms that
 * never set `owner` keep the pure lowest-clientID behaviour (back-compat).
 */
export function election(conn) {
  const { online, awareness, meId, gmap } = conn;
  function presentPeers() {
    if (!online) return [meId];
    const ids = [];
    awareness.getStates().forEach((s, cid) => { if (s && s.user) ids.push(String(cid)); });
    if (!ids.includes(meId)) ids.push(meId);
    ids.sort((a, b) => Number(a) - Number(b));
    // A present owner hosts regardless of clientID order; stale owners (left
    // the room) fall through to lowest-clientID election.
    try {
      const owner = gmap && gmap.get('owner');
      if (owner != null && ids.includes(String(owner))) {
        const o = String(owner);
        return [o, ...ids.filter((x) => x !== o)];
      }
    } catch (_) { /* gmap not ready — use clientID order */ }
    return ids;
  }
  function peerUser(id, roster) {
    if (id === conn.meId) return { name: conn.myName, color: conn.myColor };
    if (online) { let o = null; awareness.getStates().forEach((s, cid) => { if (String(cid) === id && s && s.user) o = s.user; }); if (o) return o; }
    const r = roster && roster[id]; return { name: (r && r.name) || 'P', color: (r && r.color) || pickColor(id) };
  }
  return { presentPeers, isHost: () => presentPeers()[0] === meId, peerUser };
}

/* ------------------------------------------------------------------ */
/* Public-lobby directory (Among-Us-style "Find a Game", 2026-07-03)  */
/* ------------------------------------------------------------------ */

/**
 * Pure selection over a directory snapshot (exported for tests).
 * entries: { CODE: { host, players, max, state, t } } — `t` is the
 * advertiser's last heartbeat; anything stale is treated as dead.
 * Waiting lobbies sort first, fuller lobbies first (closest to starting).
 *
 * freshMs must survive Chrome's intensive throttling: a HIDDEN host tab
 * gets one timer wake per minute, so its 5 s heartbeat degrades to ~60 s.
 * Cleanly closed rooms still vanish instantly (pagehide → withdraw); only
 * a crashed host lingers for up to this window.
 */
export function pickRooms(entries, nowMs, { freshMs = 75000 } = {}) {
  const out = [];
  for (const code of Object.keys(entries || {})) {
    const e = entries[code];
    if (!e || typeof e.t !== 'number' || nowMs - e.t > freshMs) continue;
    out.push({
      code,
      host: (e.host && String(e.host).slice(0, 24)) || 'Player',
      players: Math.max(0, e.players | 0),
      max: Math.max(1, e.max | 0 || 4),
      state: e.state === 'lobby' ? 'lobby' : 'playing',
      mode: e.mode || null, // optional per-game metadata (e.g. tank-arena's game mode + map)
      map: e.map || null,
      joinable: e.joinable !== false, // can players join mid-match (replace a bot)? default true
    });
  }
  out.sort((a, b) =>
    ((a.state === 'lobby' ? 0 : 1) - (b.state === 'lobby' ? 0 : 1)) || (b.players - a.players) || (a.code < b.code ? -1 : 1));
  return out;
}

/** Best joinable public room right now, or null (→ caller creates one). */
export function quickPick(entries, nowMs) {
  const open = pickRooms(entries, nowMs).filter((r) => r.state === 'lobby' && r.players < r.max);
  return open.length ? open[0].code : null;
}

/**
 * The directory itself: one well-known room per widget (`LOBBIES`) whose
 * Y.Map `rooms` holds advertisements for open PUBLIC games. Hosts
 * advertise with a ~5 s heartbeat; browsers subscribe to render a live
 * "Find a Game" list. Private rooms simply never advertise — the code +
 * token mechanics are unchanged. Zero backend: same trust model as the
 * game docs themselves.
 */
export async function directory(host) {
  let conn;
  try { conn = await connectRoom(host, 'LOBBIES', { gmapName: 'rooms', deeplink: false }); } catch (_) { conn = { online: false }; }
  if (!conn.online) {
    return { online: false, list: () => [], subscribe: () => () => {}, advertise: () => () => {}, withdraw: () => {}, quickJoin: () => null };
  }
  const rooms = conn.gmap;
  const HEARTBEAT_MS = 5000;
  const PRUNE_MS = 180000; // hard-dead entries: anyone may sweep them (must exceed freshMs + a throttled beat)
  const beats = new Map(); // code → interval

  const snapshot = () => { const o = {}; rooms.forEach((e, k) => { o[k] = e; }); return o; };
  const prune = () => { try { const now = Date.now(); rooms.forEach((e, k) => { if (!e || typeof e.t !== 'number' || now - e.t > PRUNE_MS) rooms.delete(k); }); } catch (_) {} };
  const list = () => pickRooms(snapshot(), Date.now());

  function subscribe(cb) {
    const fire = () => { try { cb(list()); } catch (_) {} };
    rooms.observe(fire);
    const iv = setInterval(fire, 4000); // staleness decays without an event
    fire();
    return () => { try { rooms.unobserve(fire); } catch (_) {} clearInterval(iv); };
  }

  function withdraw(code) {
    const iv = beats.get(code);
    if (iv) { clearInterval(iv); beats.delete(code); }
    try { rooms.delete(code); } catch (_) {}
  }

  /** Advertise a room. `getInfo()` is re-read on every heartbeat so player
   *  count / state stay live. Returns a stop function. */
  function advertise(code, getInfo) {
    if (beats.has(code)) withdraw(code);
    const push = () => {
      try {
        const i = getInfo() || {};
        rooms.set(code, { host: i.host, players: i.players, max: i.max, state: i.state, mode: i.mode, map: i.map, joinable: i.joinable, t: Date.now() });
      } catch (_) {}
      prune();
    };
    push();
    beats.set(code, setInterval(push, HEARTBEAT_MS));
    return () => withdraw(code);
  }

  addEventListener('pagehide', () => { for (const code of [...beats.keys()]) withdraw(code); });

  return { online: true, list, subscribe, advertise, withdraw, quickJoin: () => quickPick(snapshot(), Date.now()) };
}
