/**
 * rooms-net: the shared client kit for authoritative game rooms (ADR-0030).
 *
 * WHAT THIS FILE IS. The ENGINE half of the rooms client: the fleet-pinned
 * @colyseus/sdk import (one version for every app: the module-skew lesson),
 * the dial, the self-healing handle, and the two render-policy
 * helpers (createPredictor, createInterpolator). Authors speak the platform
 * vocabulary (rooms, intents, channels, effects); the engine is named only
 * here.
 *
 * WHAT IS NOT HERE ANY MORE, AND WHY. Endpoint discovery, the `app` id, the
 * token mint and argument validation live in the SDK as `host.rooms`
 * (sdk.v2.js), which imports this module at a pinned `?v=`:
 *
 * (Prose in this file must not spell an absolute widgets-directory path with
 * a file extension: the bundle flattener scans the whole text of every
 * flattened module, comments included, for asset references, and fails the
 * closure on one that is not on disk. Found the hard way by the auto-bundle
 * unit test on 2026-09-06.)
 *
 *   const rn = await host.rooms.join({ room: 'arena', code, name, options });
 *
 * Joining costs a collab room JWT and those are 5-minute SINGLE-USE, so the
 * token has to be a CLOSURE called on every (re)connect, never a value. Three
 * apps hand-rolled that and two got it wrong (2026-09-05 audit: robongus
 * minted once at boot and survived reconnects only because this kit happened
 * to prefer re-minting over the caller's token; elaisium read both its bearer
 * and its endpoint from URL params). `openRoom` therefore takes `mint` and a
 * resolved `endpoint` and nothing credential-shaped, and `host.rooms` owns
 * both. None of that is containment: this module stays publicly importable
 * (ACAO *, next.config.ts) and shares the app's realm, so an app can always
 * dial the service itself with a token it minted through host.collab. It is a
 * correctness boundary (token lifecycle) and a confused-deputy guard (trusted
 * code never carries a credential to a destination the app picked).
 *
 * WHY THE ENGINE STAYS IN APP SPACE rather than inside the SDK IIFE:
 *   - the socket opens in the APP's document, so the APP's CSP governs it
 *     (the sandbox CSP builder, sandbox-csp.ts under lib/widgets, adds `wss:`
 *     only when the manifest declares `collab`; the engine itself is now
 *     same-origin, see SDK_URL). Burying the import in
 *     the SDK would turn a manifest omission into a CSP violation inside
 *     "trusted" code the author cannot see or fix.
 *   - decodeState / createPredictor are imported AS AN ES MODULE by 18 Node
 *     call sites (apps/game-rooms/scripts/it-*.mjs, the loadgen worker, the
 *     vitest predictor gate collected by root `pnpm test`). sdk.v2.js is a
 *     classic-script IIFE with no exports and can never serve an `import`.
 *
 * EXPORTS AND THEIR STABILITY
 *   decodeState(json, ownOverlay)       FROZEN name and signature (Node callers).
 *   createPredictor(rn, opts)           FROZEN name and signature (Node callers).
 *   createInterpolator(rn, opts)        the buffered-lerp view, lifted off the
 *                                       handle (where it went unused 3/3).
 *   openRoom({ endpoint, mint, ... })   engine entry; REJECTS with a reason.
 *   refusalOf(err) / RELEASE_MISMATCH   names the one refusal apps branch on.
 *   listRooms({ ops, app })             listings against a resolved ops base.
 *   joinGameRoom / listGameRooms        DEPRECATED compat shims, one wave.
 *
 * `?v=` DISCIPLINE. The shared modules directory is served immutable for a
 * year. The SDK's KIT_URL pin and every remaining direct importer (elaisium, bundles not
 * yet reseeded onto host.rooms) must move to the same number in the same edit
 * as any change here, or one document loads two copies of this module.
 */

/*
 * THE ENGINE IS SERVED BY US, SAME ORIGIN (owner decision 2026-12-01, the night
 * before the game demo). It used to be imported from esm.sh at run time; on the
 * dev readiness walk that import timed out once and the room never opened, and
 * a third-party CDN failing mid-demo was the worst risk on the list. The file is
 * @colyseus/sdk 0.18.2 bundled with what its browser entry reaches, built from
 * registry-verified tarballs (vendor/colyseus-sdk-0.18.2: NOTICE, LICENSE and
 * PROVENANCE beside it), immutable like this module. FOLLOW-UP after the demo:
 * move it to the library route (npm/@colyseus/sdk and its dependencies vendored
 * per environment, reached by bare name through the frame's import map), as
 * yjs and three went. Until then it is a shared-library PEER (the portal's
 * shared-lib-peers module) and allowlisted in the bundle flattener (its
 * auto-bundle module), so it stays ONE url per tab.
 */
const SDK_URL = '@colyseus/sdk';
/** The error a join rejects with when the engine cannot load. Named, and never followed by another source. */
export const ENGINE_UNAVAILABLE = 'rooms_engine_unavailable';
/**
 * The code a join rejects with when the room runs another release of the app than this window does (2026-12-04).
 * Every release of an app keeps its own link, a window can stay on an old one, and a room runs the build it was
 * created on, so the room service refuses a join from another build with the message
 * `release_mismatch room=<12 hex> yours=<12 hex>` (apps/game-rooms/src/release-gate.ts; the root is the one the
 * portal signed into the room token, never one this module states). `refusalOf` gives that refusal a name an app can
 * branch on: `err.code === 'release_mismatch'`, with `err.room` and `err.yours` the two short roots.
 */
export const RELEASE_MISMATCH = 'release_mismatch';
const RELEASE_MISMATCH_RE = /^release_mismatch(?: room=([0-9a-f]{1,64}) yours=([0-9a-f]{1,64}))?(?:\s|$)/;

/** A join failure, named when the service named it; every other error is returned as it came. */
export function refusalOf(e) {
  const msg = e && typeof e.message === 'string' ? e.message : '';
  const m = RELEASE_MISMATCH_RE.exec(msg);
  if (!m) return e;
  const err = new Error(msg);
  err.code = RELEASE_MISMATCH;
  err.room = m[1] || null;
  err.yours = m[2] || null;
  return err;
}
const JSON_MARK = '\u0001';
const MAX_LISTENERS = 64;

let sdkPromise = null;
function loadSdk() {
  if (!sdkPromise) {
    // A failed import is NOT latched: a transient network error on the first
    // join must not poison every later attempt in this document. A CSP
    // violation fails the same way every time; the message names the fix.
    // An absolute path resolves against this module's own origin, the frame's, so the image's copy of this module and
    // a copy a bundle carries reach the one engine; the shared library's build turns it into the bare `@colyseus/sdk`
    // its import map resolves. No other source is tried: a failure is the named error below.
    sdkPromise = import(/* @vite-ignore */ SDK_URL).catch((e) => {
      sdkPromise = null;
      const err = new Error(
        ENGINE_UNAVAILABLE + ': the game room engine could not load (' + (e && e.message ? e.message : String(e)) + ')',
      );
      err.code = ENGINE_UNAVAILABLE;
      throw err;
    });
  }
  return sdkPromise;
}

/** Decode one generic entity {n:{},s:{}} into a plain object. */
function decodeEnt(ent) {
  const out = {};
  if (ent.n) for (const k of Object.keys(ent.n)) out[k] = ent.n[k];
  if (ent.s) {
    for (const k of Object.keys(ent.s)) {
      const v = ent.s[k];
      out[k] = typeof v === 'string' && v.startsWith(JSON_MARK) ? safeParse(v.slice(1)) : v;
    }
  }
  return out;
}

function safeParse(s) {
  try { return JSON.parse(s); } catch { return null; }
}

/** RootState.toJSON() -> plain author-shaped state. */
export function decodeState(json, ownOverlay) {
  const out = {};
  const ss = json.ss || {};
  for (const k of Object.keys(json.ns || {})) out[k] = json.ns[k];
  for (const k of Object.keys(ss)) {
    const v = ss[k];
    out[k] = typeof v === 'string' && v.startsWith(JSON_MARK) ? safeParse(v.slice(1)) : v;
  }
  const cols = json.cols || {};
  for (const c of Object.keys(cols)) {
    const entMap = cols[c]?.e || {};
    const col = {};
    for (const id of Object.keys(entMap)) col[id] = decodeEnt(entMap[id]);
    out[c] = col;
  }
  if (ownOverlay) {
    for (const key of Object.keys(ownOverlay)) {
      const [c, id] = key.split('\u001f');
      if (!out[c]) out[c] = {};
      out[c][id] = ownOverlay[key];
    }
  }
  return out;
}

/**
 * Opt-in client prediction with server-ack replay (the reconciler pattern,
 * adapted to latch-semantics rooms).
 *
 * The game supplies a deterministic `step(pose, input, dtSec, state)` for its
 * OWN entity (ideally the same wasm core the server runs) and a `self(state)`
 * extractor whose entity carries `seq` = the input seq last latched by the
 * sim. Each render frame the pose integrates the live input immediately; on
 * every snapshot the pose is REBUILT from the authoritative entity plus a
 * duration-weighted replay of the not-yet-acked input timeline, and the
 * visual difference decays over `smoothMs` (hard snap beyond `snapDist`).
 * Corrections therefore re-simulate forward instead of dragging the player
 * backward: no rubber-banding.
 *
 *   const pr = createPredictor(rn, {
 *     inputType: 'input',
 *     self: (s) => s.bots && s.bots[rn.seatId],
 *     step: (pose, input, dt, state) => { ...mutate pose.x/y... },
 *     fields: ['x', 'y'],
 *   });
 *   pr.send({ mv: { x: 1, y: 0 } });   // stamps seq, buffers, sends intent
 *   pr.frame(dtSec);                   // once per render frame
 *   const pose = pr.pose();            // render THIS, not the raw snapshot
 *
 * Reached from an app as `rn.predict(opts)` on a host.rooms handle. The
 * export name and signature are FROZEN: apps/game-rooms/tests/predictor.test.ts
 * imports it by filesystem path with a fake `rn` whose onSnap returns nothing,
 * so the unsubscribe below is used only when the real handle hands one back.
 */
export function createPredictor(rn, { inputType, self, step, fields = ['x', 'y'], smoothMs = 90, snapDist = 3, maxBuffer = 64 }) {
  let seq = 0;
  const timeline = []; // {seq, input, t}
  let current = null;
  let renderPose = null;
  const off = {};
  for (const f of fields) off[f] = 0;
  let lastState = null;
  let active = true;

  const readPose = (ent) => {
    const p = {};
    for (const f of fields) p[f] = ent[f] || 0;
    return p;
  };

  const unsub = rn.onSnap((state) => {
    if (!active) return;
    lastState = state;
    const ent = self(state);
    if (!ent) { renderPose = null; return; }
    const ack = ent.seq | 0;
    while (timeline.length && timeline[0].seq <= ack) timeline.shift();
    const pose = readPose(ent);
    const now = Date.now();
    for (let i = 0; i < timeline.length; i++) {
      const cur = timeline[i];
      const until = i + 1 < timeline.length ? timeline[i + 1].t : now;
      const dt = Math.min(0.4, Math.max(0, (until - cur.t) / 1000));
      if (dt > 0) step(pose, cur.input, dt, state);
    }
    if (renderPose) {
      const visual = {};
      let err2 = 0;
      for (const f of fields) {
        visual[f] = renderPose[f] + off[f];
        const d = visual[f] - pose[f];
        off[f] = d;
        err2 += d * d;
      }
      if (Math.sqrt(err2) > snapDist) for (const f of fields) off[f] = 0;
    }
    renderPose = pose;
  });

  return {
    send(input) {
      const stamped = { ...input, seq: ++seq };
      timeline.push({ seq, input, t: Date.now() });
      if (timeline.length > maxBuffer) timeline.shift();
      current = input;
      rn.sendIntent(inputType, stamped);
    },
    frame(dtSec) {
      if (!renderPose || !lastState) return;
      if (current) step(renderPose, current, Math.min(0.1, dtSec), lastState);
      const k = Math.exp(-(dtSec * 1000) / Math.max(1, smoothMs));
      for (const f of fields) off[f] *= k;
    },
    pose() {
      if (!renderPose) return null;
      const p = {};
      for (const f of fields) p[f] = renderPose[f] + off[f];
      return p;
    },
    stop() { active = false; if (typeof unsub === 'function') unsub(); },
  };
}

/**
 * The smoothness primitive, as a peer of createPredictor: the latest state
 * with every top-level entity collection's numeric `fields` lerped `delay` ms
 * in the past BETWEEN two buffered snapshots (never chasing the newest
 * sample). Call `state()` every render frame instead of `rn.snapshot()` and
 * remote motion is smooth at any patch cadence. Entities present in only one
 * snapshot pass through unlerped (spawn/teleport pop is correct).
 *
 * Pass the fields your entities actually move on; the default list matches
 * none of the shipped games exactly (tank lerps x/y/dir/aim for hulls and
 * x/y for shells). One interpolator per field set: `host.rooms` memoizes them
 * behind `rn.interpolated(opts)` so a per-frame call costs no subscription.
 *
 *   const view = createInterpolator(rn, { fields: ['x', 'y'] });
 *   draw(view.state());          // per frame
 *   view.stop();                 // on teardown
 */
export function createInterpolator(rn, { delay = 160, fields = ['x', 'y', 'dir', 'aim', 'h'], depth = 10 } = {}) {
  const ring = []; // { t, s }, oldest first
  const unsub = rn.onSnap((state) => {
    ring.push({ t: Date.now(), s: state });
    if (ring.length > depth) ring.shift();
  });
  return {
    state() {
      if (!ring.length) return typeof rn.snapshot === 'function' ? rn.snapshot() : null;
      if (ring.length < 2) return ring[ring.length - 1].s;
      const rt = Date.now() - delay;
      let a = ring[0], b = ring[ring.length - 1];
      for (let i = 0; i < ring.length - 1; i++) {
        if (ring[i].t <= rt && ring[i + 1].t >= rt) { a = ring[i]; b = ring[i + 1]; break; }
      }
      if (b.t <= rt) return b.s;
      if (a.t >= rt) return a.s;
      const f = (rt - a.t) / Math.max(1, b.t - a.t);
      const out = { ...b.s };
      for (const col of Object.keys(b.s)) {
        const bv = b.s[col], av = a.s[col];
        if (!bv || typeof bv !== 'object' || Array.isArray(bv) || !av || typeof av !== 'object') continue;
        const ids = Object.keys(bv);
        if (!ids.length || !bv[ids[0]] || typeof bv[ids[0]] !== 'object' || Array.isArray(bv[ids[0]])) continue;
        const colOut = {};
        for (const id of ids) {
          const be = bv[id], ae = av[id];
          if (!ae) { colOut[id] = be; continue; }
          const e = { ...be };
          for (const k of fields) {
            if (typeof ae[k] === 'number' && typeof be[k] === 'number') e[k] = ae[k] + (be[k] - ae[k]) * f;
          }
          colOut[id] = e;
        }
        out[col] = colOut;
      }
      return out;
    },
    stop() { ring.length = 0; if (typeof unsub === 'function') unsub(); },
  };
}

/**
 * A capped listener set whose `add` returns an unsubscribe. The old handle's
 * `onSnap: (cb) => snapCbs.push(cb)` grew forever and returned the array
 * length, so an app subscribing from a render loop turned every snapshot into
 * an unbounded synchronous fan-out. Emit iterates a copy so a listener that
 * unsubscribes mid-emit cannot make its neighbour get skipped.
 */
function listenerSet(kind) {
  const cbs = [];
  return {
    add(cb) {
      if (typeof cb !== 'function') throw new TypeError('rooms-net: ' + kind + ' listener must be a function');
      if (cbs.length >= MAX_LISTENERS) throw new Error('rooms-net: too many ' + kind + ' listeners (' + MAX_LISTENERS + ')');
      cbs.push(cb);
      return () => { const i = cbs.indexOf(cb); if (i > -1) cbs.splice(i, 1); };
    },
    emit(x) {
      const list = cbs.slice();
      for (const cb of list) { try { cb(x); } catch { /* the listener's problem; keep going */ } }
    },
  };
}

/**
 * Open (join or create) an authoritative room. THE engine entry point.
 *
 *   endpoint   resolved ws(s):// URL of the rooms service. Named by the host
 *              (`rooms.config`), never derived from the page or an argument.
 *   mint       async () => token. Called inside connect() on the FIRST join
 *              and on EVERY rejoin. Tokens are single-use, so caching one is
 *              the bug this signature exists to make impossible.
 *   app, room, code, name, options
 *              join options, passed to the service verbatim; the service
 *              validates them (apps/game-rooms/src/room.ts, manifest.ts).
 *   timeoutMs  join deadline, default 6000. A room's FIRST create after a
 *              deploy pays module fetch + isolate boot + world generation;
 *              elaisium needed 12000 and read 5000 as an outage.
 *   resilient  self-healing handle: an unexpected drop (service restart, LB
 *              idle-kill, network blip) or a 20s snapshot stall on a VISIBLE
 *              tab triggers an in-place rejoin: same handle object, fresh
 *              seat, freshly minted token, backed-off retries forever. The
 *              caller keeps its captured `rn`, sees snapshots resume plus a
 *              `{ kind: '$rejoined', seat }` event, and `onEnd` then only
 *              means a REAL end (a server `end`; `leave()` never fires it).
 *
 * REJECTS with a reason on failure (no token, engine load, timeout, refusal)
 * so the caller can log something useful. The deprecated `joinGameRoom` shim
 * translates every rejection into `null`; `host.rooms.join` does too, except
 * for the one refusal an app must be able to tell apart: a room that runs
 * another release of the app rejects with `code: 'release_mismatch'`
 * (`refusalOf` above), and `host.rooms.join` passes that rejection on.
 */
/**
 * [ROOMS-NO-SEAT] (2026-11-26, garage multi-user pass: no rooms service in the namespace) A MATCHMAKE THAT ANSWERED NO SEAT
 * DIALS NOTHING. The Colyseus SDK (0.18.2, Client.createMatchMakeRequest) hands whatever the matchmake POST answered to
 * consumeSeatReservation, which opens `<endpoint>/<processId>/<roomId>?sessionId=` from it. Where /rooms-ops answers a 307 to
 * the workspace page instead of a seat, every field is missing and Tank Arena opened wss://.../rooms/undefined/undefined
 * ?sessionId=undefined after "Multiplayer is unavailable right now". A reservation without a roomId and a sessionId is now
 * refused by name before any socket: the join rejects, host.rooms.join answers null as it does for every other failure, and
 * the resilient rejoin keeps backing off. Pinned against the real SDK by the unit test named rooms-net-no-seat.
 */
export function guardSeat(client) {
  const consume = client && client.consumeSeatReservation;
  if (typeof consume !== 'function') return client;
  client.consumeSeatReservation = function (res, ...rest) {
    const seat = res && typeof res === 'object' && typeof res.roomId === 'string' && res.roomId !== '' && typeof res.sessionId === 'string' && res.sessionId !== '';
    if (!seat) return Promise.reject(new Error('rooms matchmake answered no seat: the rooms service did not answer here'));
    return consume.call(this, res, ...rest);
  };
  return client;
}

/**
 * [ROOMS-LATE-SEAT] (2026-12-07, APPS-OUT race probe on dev, 16 two-browser passes) A JOIN THAT MISSES ITS DEADLINE
 * GIVES ITS SEAT BACK, AND THE FIRST JOIN TRIES AGAIN. Two failures left a player silently alone:
 *   - a joiner's seat came at 18.3 s and its socket opened at 35.6 s, past the 12 s deadline: the join had already
 *     rejected ("rooms join timeout"), the SDK still connected, and that orphan socket held a seat nobody used until
 *     the room closed it (4002). Earlier probes saw such a room live 210 s for no one.
 *   - during a rooms-service rollout (one replica, readiness failing) the host's matchmake preflight came back
 *     without CORS headers ("Failed to fetch"), and the one attempt was the only one.
 * So `joinWithDeadline` leaves a room that arrives after its deadline, and `firstJoin` retries a TRANSIENT failure
 * (timeout, network, no seat, a 5xx) on a short backoff. A refusal (release_mismatch, a 4xx, a full room) is final.
 */
export const FIRST_JOIN_RETRY_MS = Object.freeze([2000, 5000, 10000]);
const TRANSIENT_RE = /rooms join timeout|failed to fetch|networkerror|network error|load failed|answered no seat|econn|socket hang up/i;

/** True for a join failure another attempt may cure; false for a refusal. */
export function isTransientJoinError(e) {
  if (!e) return false;
  if (e.code === RELEASE_MISMATCH) return false;
  if (typeof e.code === 'number' && e.code >= 500 && e.code <= 504) return true;
  return TRANSIENT_RE.test(typeof e.message === 'string' ? e.message : String(e));
}

/** Race a join against its deadline; a room that resolves after the deadline is left at once (its seat freed). */
export async function joinWithDeadline(joinP, timeoutMs) {
  let timer = null;
  let late = false;
  try {
    return await Promise.race([
      joinP,
      new Promise((_, rej) => { timer = setTimeout(() => { late = true; rej(new Error('rooms join timeout')); }, timeoutMs); }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
    if (late) {
      Promise.resolve(joinP).then((inst) => {
        try { console.warn('[rooms-net] a join arrived after its deadline; leaving that room'); } catch { /* fine */ }
        try { inst && typeof inst.leave === 'function' && inst.leave(true); } catch { /* already gone */ }
      }, () => { /* it failed on its own: nothing holds a seat */ });
    }
  }
}

/** The first join: `connect` once, then again after each delay while the failure is transient. */
export async function firstJoin(connect, delays = FIRST_JOIN_RETRY_MS, sleep = (ms) => new Promise((res) => setTimeout(res, ms))) {
  for (let i = 0; ; i++) {
    try {
      return await connect();
    } catch (e) {
      if (i >= delays.length || !isTransientJoinError(e)) throw e;
      try { console.warn('[rooms-net] join failed (' + (e && e.message ? e.message : e) + '), trying again'); } catch { /* fine */ }
      await sleep(delays[i]);
    }
  }
}

export async function openRoom({ endpoint, mint, app, room, code, name, options, timeoutMs = 6000, resilient = false }) {
  if (typeof endpoint !== 'string' || !endpoint) throw new Error('rooms endpoint required');
  if (typeof mint !== 'function') throw new Error('rooms mint closure required');
  if (typeof app !== 'string' || !app) throw new Error('rooms app id required');
  if (typeof room !== 'string' || !room) throw new Error('rooms room name required');
  if (typeof code !== 'string' || !code) throw new Error('rooms code required');

  const connect = async () => {
    const tok = await mint();
    if (typeof tok !== 'string' || !tok) throw new Error('no rooms token');
    const { Client } = await loadSdk();
    const client = guardSeat(new Client(endpoint));
    const joinP = client.joinOrCreate('room', {
      app, room, code, token: tok,
      name: name || undefined,
      options: options || {},
    });
    try {
      return await joinWithDeadline(joinP, timeoutMs);
    } catch (e) {
      throw refusalOf(e);
    }
  };
  let r = await firstJoin(connect);

  const snap = listenerSet('snap');
  const ev = listenerSet('event');
  const own = listenerSet('own');
  const ch = listenerSet('channel');
  const end = listenerSet('end');
  const ownOverlay = {}; // `${col}\u001f${id}` -> data
  let initMsg = null;
  let ended = false;
  let lastSnapAt = 0; // liveness clock for the stall detector below

  const emitSnap = () => {
    lastSnapAt = Date.now();
    snap.emit(decodeState(r.state.toJSON(), ownOverlay));
  };

  let rejoining = false;
  const wire = (inst) => {
    inst.onMessage('init', (m) => { initMsg = m; if (m?.own) for (const d of m.own) applyOwn(d); });
    inst.onMessage('own', (d) => { applyOwn(d); own.emit(d); emitSnap(); });
    inst.onMessage('e', (payload) => ev.emit(payload));
    inst.onMessage('#', (msg) => ch.emit(msg));
    inst.onMessage('end', (m) => { ended = true; end.emit(m); });
    inst.onStateChange(() => emitSnap());
    inst.onLeave(() => {
      if (inst !== r || ended) return; // a stale instance, or a real end
      if (resilient) rejoin('dropped');
      else end.emit({ reason: 'left' });
    });
  };
  wire(r);

  async function rejoin(why) {
    if (rejoining || ended) return;
    rejoining = true;
    try { console.warn('[rooms-net] room lost (' + why + '), rejoining ' + app + '/' + code); } catch { /* fine */ }
    for (let attempt = 0; !ended; attempt++) {
      await new Promise((res) => setTimeout(res, Math.min(20000, 1500 * Math.pow(2, attempt))));
      if (ended) break;
      try {
        // connect() calls mint() again: a fresh single-use token every attempt
        const next = await connect();
        // per-seat owner overlays died with the old seat; the fresh init/own
        // messages rebuild them for the NEW seat
        for (const k of Object.keys(ownOverlay)) delete ownOverlay[k];
        initMsg = null;
        r = next;
        wire(next);
        emitSnap();
        ev.emit({ kind: '$rejoined', seat: next.sessionId });
        try { console.log('[rooms-net] rejoined ' + app + '/' + code + ' seat ' + next.sessionId); } catch { /* fine */ }
        break;
      } catch (e) {
        // The room came back on ANOTHER release (the service restarted and the app had released meanwhile): no retry
        // can ever seat this window, so this is a real end, with the name the app can act on.
        if (e && e.code === RELEASE_MISMATCH) {
          ended = true;
          end.emit({ reason: RELEASE_MISMATCH, room: e.room, yours: e.yours });
          break;
        }
        /* otherwise the service is still down: keep backing off */
      }
    }
    rejoining = false;
  }

  // snapshot liveness: a VISIBLE tab whose snapshots stall for 20s is holding
  // a zombie socket (LB half-close, suspended service). Force it.
  const liveTimer = resilient ? setInterval(() => {
    if (ended) { clearInterval(liveTimer); return; }
    if (rejoining || !lastSnapAt) return;
    if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
    if (Date.now() - lastSnapAt < 20000) return;
    try { r.leave(true); } catch { /* already dead */ }
    rejoin('stalled');
  }, 5000) : null;

  function applyOwn(d) {
    if (!d || !d.col) return;
    const key = d.col + '\u001f' + d.id;
    if (d.data === null) delete ownOverlay[key];
    else ownOverlay[key] = d.data;
  }

  return {
    get seatId() { return r.sessionId; },
    get roomId() { return r.roomId; },
    code,
    get initInfo() { return initMsg; },
    snapshot: () => decodeState(r.state.toJSON(), ownOverlay),
    sendIntent: (type, payload) => { try { r.send(type, payload); } catch { /* dropped */ } },
    ping: (cb) => { try { r.ping ? r.ping(cb) : cb && cb(-1); } catch { cb && cb(-1); } },
    publish: (channel, data) => { try { r.send('#' + channel, data); } catch { /* dropped */ } },
    // each returns an unsubscribe; each caps at MAX_LISTENERS
    onSnap: snap.add,
    onEvent: ev.add,
    onOwn: own.add,
    onChannel: ch.add,
    onEnd: end.add,
    leave: () => { ended = true; if (liveTimer) clearInterval(liveTimer); try { r.leave(true); } catch { /* gone */ } }, // voluntary: never fires onEnd
  };
}

/**
 * Public rooms of `app` from the service matchmaker (the Yjs lobby
 * directory's replacement): rooms publish a `$lobby` state scalar and appear
 * here with that metadata merged over `{ roomId, clients, maxClients, app,
 * room, code, public }`; rooms without one stay private. `ops` is the
 * resolved ops base (from `rooms.config`). Resolves [] on any failure; a
 * listing has no reason worth surfacing.
 */
export async function listRooms({ ops, app } = {}) {
  if (typeof ops !== 'string' || !ops) return [];
  try {
    const res = await fetch(ops.replace(/\/$/, '') + '/listings?app=' + encodeURIComponent(app || ''), {
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) return [];
    const rows = await res.json();
    return Array.isArray(rows) ? rows : [];
  } catch (_) {
    return [];
  }
}

// ---------------------------------------------------------------------------
// DEPRECATED compatibility rail. Everything below exists for ONE wave: app
// bundles seeded before the SDK carried host.rooms (tank-arena, robongus,
// elaisium at `?v=9`) and the `?roomsDev=` / `?rooms=` / `?roomsOps=` dev
// harness, which has no host to mint from. New code joins through
// host.rooms.join() and never touches these. Delete when elaisium migrates
// (rooms-plan decision 8.1).
// ---------------------------------------------------------------------------

/**
 * The page origin, sandbox-proof: inside a srcdoc widget iframe
 * `location.origin` is "null" and `location.host` is empty, but the sandbox
 * sets a <base> tag, so document.baseURI carries the real portal origin.
 */
function pageOrigin() {
  try {
    if (typeof location !== 'undefined' && /^https?:$/.test(location.protocol) && location.host) return location.origin;
  } catch (_) { /* opaque */ }
  try { return new URL(document.baseURI).origin; } catch (_) { return ''; }
}

/**
 * App-document endpoint discovery, compat path only (host.rooms asks the host
 * over `rooms.config` instead). On the production apps apex the sandbox
 * origin serves only /api/*, so path-derived endpoints would 404;
 * /api/widgets/rooms/config is reachable everywhere and answers with the
 * absolute URLs. Same-origin defaults cover dev and path-routed setups when
 * the route is missing.
 */
let cfgP = null;
function roomsConfig() {
  if (!cfgP) {
    cfgP = (async () => {
      const fallback = { url: pageOrigin().replace(/^http/, 'ws') + '/rooms', ops: pageOrigin() + '/rooms-ops' };
      // an https page can NEVER dial ws:// or fetch http:// (mixed content);
      // if a proxy-blinded server hands us plain schemes, upgrade them here
      const secure = pageOrigin().startsWith('https:');
      const hard = (u) => (secure && typeof u === 'string' ? u.replace(/^ws:\/\//, 'wss://').replace(/^http:\/\//, 'https://') : u);
      try {
        const res = await fetch(pageOrigin() + '/api/widgets/rooms/config', { signal: AbortSignal.timeout(4000), credentials: 'omit' });
        if (!res.ok) return fallback;
        const j = await res.json();
        return {
          url: typeof j.url === 'string' ? hard(j.url) : fallback.url,
          ops: typeof j.ops === 'string' ? hard(j.ops) : fallback.ops,
        };
      } catch (_) {
        return fallback;
      }
    })();
  }
  return cfgP;
}

/**
 * Resolve the rooms endpoint for the compat path: an explicit `url`, else the
 * `?rooms=<url>` dev-harness query param, else the portal's answer.
 */
async function resolveEndpoint(url) {
  if (url) return url;
  try {
    const q = new URLSearchParams(location.search).get('rooms');
    if (q && q.length > 1) return q;
  } catch { /* no location */ }
  return (await roomsConfig()).url;
}

/**
 * @deprecated Use `host.rooms.list()`. Compat shim over `listRooms` keeping
 * the old discovery chain (`url` argument, `?roomsOps=`, portal config).
 */
export async function listGameRooms({ app, url } = {}) {
  try {
    let base = url;
    if (!base) {
      try {
        const q = new URLSearchParams(location.search).get('roomsOps');
        if (q) base = q;
      } catch (_) { /* no location */ }
    }
    if (!base) base = (await roomsConfig()).ops;
    return await listRooms({ ops: base, app });
  } catch (_) {
    return [];
  }
}

/**
 * @deprecated Use `host.rooms.join()`. Compat shim over `openRoom` with the
 * old signature and the old null-on-failure contract.
 *
 * ORDERING IS LOAD-BEARING: mint through host.collab FIRST and fall back to
 * the caller's static `token` only when no mint is possible. Room tokens are
 * 5-minute SINGLE-USE. robongus mints once at boot and passes that token here
 * (net/rooms-adapter.js); it survives service bounces ONLY because this shim
 * re-mints on every (re)connect and ignores the stale token it was handed.
 * Flip the preference and robongus dies on its first reconnect, minutes later
 * and nowhere near the change. The static token exists for the dev rail
 * (`dev:<user>` bearers with contentId 'dev'), which has no host to mint from.
 */
export async function joinGameRoom({ host, contentId, code, app, room, name, options, url, token, timeoutMs = 6000, resilient = false }) {
  try {
    const endpoint = await resolveEndpoint(url);
    const mint = async () => {
      if (host?.collab?.room && contentId && contentId !== 'dev') {
        try {
          const minted = await host.collab.room(contentId).join(code);
          if (minted?.token) return minted.token;
        } catch { /* fall through to the static token */ }
      }
      return token;
    };
    return await openRoom({ endpoint, mint, app, room, code, name, options, timeoutMs, resilient });
  } catch (e) {
    console.warn('[rooms-net] join failed:', e?.message || e);
    return null;
  }
}
