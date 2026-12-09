/*
 * file-room.js (2026-11-17, ADR 0069 section 5c and 5d, phase P6): ONE YJS ROOM PER OPEN FILE, THE TRANSPORT ONLY.
 *
 * Why this module exists. REDA kept one room for a whole project and wrote the whole model through it; ADR 0069 gives
 * every open file its own room, `file:<projectId>/<fileId>`, so two people in two cells never share a merge and one
 * file's edits never travel with the project. The socket rules a room needs were already written once, for a page's
 * room (eda/doc-room.mjs, patterned on notes/src/platform/rooms.ts and collab-boot.js). They are generalised here so a
 * page room and a file room run the same code, and any other app can open a file room without copying them again.
 *
 * What it knows: sockets, tokens, sync, the offline store, who may write and when. What it does NOT know: what a file
 * holds. The caller owns the binding (how bytes become Yjs types and back) and passes `seed`, `empty` and `onRemote`.
 * Nothing is imported: `Y`, `Provider` and `offline` are injected, because other apps have no import map for a bare
 * `yjs`, a second Yjs instance silently breaks `instanceof` inside Yjs, and the module must run under Node for tests.
 *
 * The rules, each one a past incident:
 *   - ONE SOCKET PER ROOM, a few held. The least recently used room is flushed and closed past `held`.
 *   - THE MINT CLOSURE. A collab token is 5 minutes and single use: the boot token rides once, and every reconnect
 *     mints a fresh one through `o.mint()`. Concurrent reconnects share one mint. A failed mint hands back the last
 *     token, never a throw, so the provider's own retry loop keeps going (a provider that replays its boot token dies
 *     for good on the first reconnect).
 *   - NOTHING IS WRITTEN BEFORE THE ROOM HAS ANSWERED (S-679). `write()` before the first sync throws Room:NotSynced
 *     and the caller queues. A seed before sync is the same bug: the stored file goes in a second time under another
 *     client id and every object shows twice when the link comes back.
 *   - AN EMPTY ROOM IS SEEDED ONCE. Only the lowest client id present seeds; the others wait 1.6 s and look again.
 *   - THE OFFLINE STORE IS STAGED (collab-offline.js): merged only after a real sync, never straight into the live
 *     document, which is how deleted content comes back.
 *   - A READER NEVER WRITES. A reader token, or a binding refusal (Cas:BindingMismatch from the mint, from the
 *     provider's authenticationFailed, or as close code 4403), leaves the room `readonly`: `write()` refuses and the
 *     file saves by its ordinary checkpoint.
 *   - A ROOM REFUSAL ENDS THE ROOM (S-727, S-729). Close code 4413 (Collab:TooManyRootTypes, Collab:UndecodableUpdate,
 *     Collab:PendingTooLarge)
 *     leaves the room `readonly` with that reason and stops the reconnect loop, so a refused document is never re-sent.
 *   - `edited` is true only for this window's own changes. A seed, a remote update, a base update (a commit made
 *     outside the room) and the checkpoint's own meta write do not count, so an idle viewer never commits.
 *
 * Room meta. `ydoc.getMap('meta')` holds { base, commit, by, at }: the file hash the room's state equals at its last
 * checkpoint. `markCheckpointed` writes it and clears `edited` in one transaction (ADR 5c: "the checkpoint writes the
 * new pointer into the room in the same step").
 *
 * Apps are untrusted and so are peers: everything read from a room is another client's words. This module passes
 * updates through; the binding that reads them validates.
 */
const POOL = new Map() // key -> Room, in use order (the first is the least recently used)
const QUIET = new Set(['seed', 'remote', 'base', 'file', 'checkpoint']) // origins that are not this person's edit
export const REFUSED = 'Cas:BindingMismatch'
/* S-727: the pod's close for a document over the root-type budget (code and reasons as lib/collab/root-budget.ts names them) */
const ROOT_CLOSE = 4413, TOO_MANY_ROOTS = 'Collab:TooManyRootTypes'
const ROOT_REFUSALS = new Set([TOO_MANY_ROOTS, 'Collab:UndecodableUpdate', 'Collab:PendingTooLarge']) // S-729 adds the pending-update budget
const DENIED_MAX = 3 // reasonless permission-denied answers in a row before a pod is taken to lack the file scope
/* [CASFS-ROOMS] (2026-12-08) A TOKEN SERVICE THAT DID NOT ANSWER IS NOT A POD WITHOUT THE FILE SCOPE. Until then a re-mint that failed (the
   portal mid-redeploy, or a reconnect storm past the mint rate limit) handed the provider '' as its token; the pod refused the empty token with
   no reason (apps/collab/auth.ts threw `missing_token`, and Hocuspocus answers a reasonless throw with "permission-denied"); three of those in a
   row were read as an old pod, and the caller switched every file room of the window off until a reload, while saves went on landing without
   their rooms. Reproduced on a synthetic project in eda/file-rooms-app.test.mjs (44). Now: a failed mint is asked again with a jittered,
   capped backoff; if it still has no token, the provider gets '' and the denial that follows is not counted; and only DENIED_MAX reasonless
   denials within DENIED_WINDOW_MS count (the pod names its token refusals since the same change, so a bare one is an old pod's). */
const DENIED_WINDOW_MS = 60000
const MINT_RETRY = { tries: 4, baseMs: 500, capMs: 8000 }
const codeOf = (e) => { const c = e && (e.code || e.reason); if (typeof c === 'string' && /^[A-Za-z]+:[A-Za-z]+$/.test(c)) return c; const m = /\b(Cas|Collab|Room):[A-Za-z]+\b/.exec(String((e && e.message) || e || '')); return m ? m[0] : null }
const err = (code, msg) => Object.assign(new Error(code + ': ' + msg), { code })

/*
 * o: {
 *   key            the caller's name for the room (the pool key)
 *   name           the document name, used when the token names none
 *   mint()         -> Promise<{ token, wsUrl, roomId?, role? }>; null or absent: a local room with no socket
 *   Y, Provider    the caller's Yjs and Hocuspocus provider class (injected)
 *   offline        collab-offline.js or a stand-in ({ createOfflineLayer, hardenProvider? }); optional
 *   ydoc           an existing document to use (a page room brings its own); default: a new one
 *   held           how many rooms stay open (default 8); pool: false keeps this room out of the pool (the caller holds it),
 *                  pool: a Map is the caller's own pool (its rooms count against its own limit, not the page's)
 *   syncWaitMs     how long to wait for the first sync (default 6000)
 *   empty(ydoc)    is the room unseeded?   seed(ydoc): write the stored file into it (origin 'seed')
 *   keepWaiting()  after syncWaitMs: true keeps waiting for the real sync (the default whenever there is a seed)
 *   onSettle(room, state)   once, before the first state is said (a page room seeds here by its own rule)
 *   onRemote(ydoc, tr)      a peer's update, after the room settled
 *   onState(state, detail)  connecting, live, offline, readonly, local
 *   onProvider(provider)    the provider, as soon as it exists (for the caller's own listeners)
 *   checkpoint()   the offline merge's checkpoint;  onFlush(room): the caller's save before the room closes
 *   label          the word the offline layer uses in its notices
 *   mintRetry      { tries, baseMs, capMs } for a re-mint that failed (default MINT_RETRY); deniedWindowMs (default DENIED_WINDOW_MS)
 * }
 */
export function openFileRoom (o) {
  const pool = o.pool === false ? null : o.pool instanceof Map ? o.pool : POOL // a caller that holds many rooms of its own (one project's files) brings its own pool, so its limit is its own
  if (pool) { const have = pool.get(o.key); if (have && !have.destroyed) { pool.delete(o.key); pool.set(o.key, have); have.o = o; return have.ready.then(() => have) } }
  const Y = o.Y, ydoc = o.ydoc || new Y.Doc()
  const R = { key: o.key, o, ydoc, awareness: null, provider: null, state: 'connecting', role: null, synced: false, settled: false, waiting: false, edited: false, destroyed: false, name: o.name || null }
  const say = (s, d) => { R.state = s; try { if (R.o.onState) R.o.onState(s, d) } catch (_) {} }
  R.say = say
  const onUpdate = (u, origin, d, tr) => {
    if (tr && tr.local) { if (!QUIET.has(origin)) R.edited = true; return }
    if (R.settled && !QUIET.has(origin)) { try { if (R.o.onRemote) R.o.onRemote(ydoc, tr) } catch (_) {} }
  }
  ydoc.on('update', onUpdate)
  const readonly = () => R.state === 'readonly' || R.role === 'reader' || !!R.o.readOnly
  R.write = (fn, origin) => {
    if (R.destroyed) throw err('Room:Closed', 'the room is closed')
    if (readonly()) throw err('Room:ReadOnly', 'this window may read the file, not write it')
    if (!R.synced && R.state !== 'local') throw err('Room:NotSynced', 'the room has not answered yet, so nothing is written into it')
    return ydoc.transact(fn, origin === undefined ? 'local' : origin)
  }
  R.stateVector = () => Y.encodeStateVector(ydoc)
  R.encodeState = () => Y.encodeStateAsUpdate(ydoc)
  R.meta = () => { const m = ydoc.getMap('meta'), out = {}; for (const k of ['base', 'commit', 'by', 'at']) { const v = m.get(k); if (typeof v === 'string') out[k] = v.slice(0, 200) } return out }
  /* the checkpoint's pointer and the end of "edited", in one step: a window that dies between the two would either
     commit twice or lose the fact that its edits are saved */
  R.markCheckpointed = (meta) => {
    if (!R.synced || readonly()) { R.edited = false; return false }
    ydoc.transact(() => { const m = ydoc.getMap('meta'); for (const k of ['base', 'commit', 'by', 'at']) if (meta && typeof meta[k] === 'string') m.set(k, meta[k].slice(0, 200)) }, 'checkpoint')
    R.edited = false; return true
  }
  R.leader = () => { const aw = R.awareness; if (!aw || !aw.getStates) return true; let min = ydoc.clientID; for (const c of aw.getStates().keys()) if (c < min) min = c; return min === ydoc.clientID }
  R.flush = () => { try { return R.o.onFlush ? R.o.onFlush(R) : undefined } catch (_) { return undefined } }
  R.destroy = () => { if (R.destroyed) return; R.destroyed = true; try { ydoc.off('update', onUpdate) } catch (_) {} try { if (R.provider) R.provider.destroy() } catch (_) {} if (!o.ydoc) { try { ydoc.destroy() } catch (_) {} } if (pool && pool.get(R.key) === R) pool.delete(R.key) }
  const seedNow = () => { try { if (R.o.seed && !R.destroyed && (!R.o.empty || R.o.empty(ydoc))) { R.o.seed(ydoc); return true } } catch (e) { say(R.state, { error: String((e && e.message) || e) }) } return false }
  const settle = async (st, synced) => {
    if (R.settled) { say(st); return }
    /* a seed goes in only after a real sync (or in a room with no socket at all), and only from one client */
    if (R.o.seed && (synced || st === 'local') && st !== 'readonly') { if (R.leader()) seedNow(); else { await new Promise((r) => setTimeout(r, R.o.seedWaitMs || 1600)); seedNow() } }
    try { if (R.o.onSettle) R.o.onSettle(R, st) } catch (_) {}
    R.settled = true; say(st)
  }
  const refuse = async (why) => { R.role = 'reader'; try { if (R.provider) R.provider.destroy() } catch (_) {} R.provider = null; if (!R.settled) await settle('readonly'); say('readonly', { refused: why }); try { if (R.unwait) R.unwait() } catch (_) {} }
  R.ready = (async () => {
    if (!o.mint) { await settle('local'); return }
    let tok = null
    try { tok = await o.mint() } catch (e) { if (codeOf(e) === REFUSED) { await refuse(REFUSED); return } say('offline', { error: String((e && e.message) || e), code: codeOf(e) }); await settle('offline'); return }
    if (!tok || !tok.token) { say('offline', { error: 'no token' }); await settle('offline'); return }
    R.role = tok.role || null; const name = tok.roomId || o.name; R.name = name
    let layer = null; const OL = o.offline || null
    try { if (OL && OL.createOfflineLayer) layer = await OL.createOfflineLayer({ Y, name, ydoc, enabled: tok.role !== 'reader' }) } catch (e) { try { console.warn('[file-room] no local store:', e && e.message) } catch (_) {} }
    /* [P6-FIX F9] `last` is a token a re-mint gave and no connect has used yet; it starts empty, so a failed first re-mint hands back '' (the
       provider fails that connect and asks again), never the boot token a second time: the pod refuses a replayed token */
    /* [CASFS-ROOMS] `blank`: the last token handed to the provider was '' because no mint answered; the refusal it earns is not a pod's word */
    const M = { boot: tok.token, last: null, inflight: null, blank: false }
    const RT = Object.assign({}, MINT_RETRY, o.mintRetry || {})
    const took = (t) => { M.last = t.token; if (t.role && t.role !== R.role) { R.role = t.role; if (R.settled) say(t.role === 'reader' ? 'readonly' : R.state === 'readonly' ? 'live' : R.state) } }
    const fresh = () => {
      if (M.boot) { const t = M.boot; M.boot = null; M.blank = false; return t }
      if (!M.inflight) {
        M.inflight = (async () => {
          for (let i = 0; i < Math.max(1, RT.tries); i++) {
            if (i) { const d = Math.min(RT.capMs, RT.baseMs * Math.pow(2, i - 1)); await new Promise((r) => setTimeout(r, d / 2 + Math.random() * (d / 2))) }
            if (R.destroyed || R.state === 'readonly') break
            try { const t = await o.mint(); if (t && t.token) { took(t); break } } catch (e) { if (codeOf(e) === REFUSED) { refuse(REFUSED); break } }
          }
          const r = M.last; M.last = null; M.blank = !r; return r || ''
        })().finally(() => { M.inflight = null })
      }
      return M.inflight
    }
    let prov = null
    try { prov = new o.Provider({ url: tok.wsUrl, name, token: fresh, document: ydoc }) } catch (e) { say('offline', { error: String((e && e.message) || e) }); await settle('offline'); return }
    R.provider = prov; R.awareness = prov.awareness || null
    try { if (OL && OL.hardenProvider) OL.hardenProvider(prov, o.label || 'file', () => say('offline', { dead: true })) } catch (_) {}
    try { if (o.onProvider) o.onProvider(prov, R) } catch (_) {}
    prov.on('status', (e) => { if (!R.settled || R.state === 'readonly') return; if (e && e.status === 'disconnected') say('offline'); else if (e && e.status === 'connected' && R.synced) say('live') })
    /* P1c's refusal (CONTRACT.md section 6, Q7): authenticationFailed with the reason, then close code 4403 with the same string */
    /* [P6-FIX OLDPOD] An old collab pod knows no `file:` scope and answers a reasonless permission-denied. That is "this pod
       does not do file rooms", not a refusal of this file: after DENIED_MAX of them in a row the room stops asking, goes readonly
       (the file saves by checkpoint, as a plain file) and tells the caller through onUnsupported so it stops opening rooms.
       Matches P1c's own client rule (APPS-CASFS, 2026-11-17). A reasoned refusal or a real sync resets the count. */
    prov.on('authenticationFailed', (e) => {
      if (codeOf(e) === REFUSED || (e && e.reason === REFUSED)) { refuse(REFUSED); return }
      if (e && (e.reason === 'Collab:ScopeUnsupported' || codeOf(e) === 'Collab:ScopeUnsupported')) { if (o.label === 'file') { refuse('Collab:ScopeUnsupported'); try { if (o.onUnsupported) o.onUnsupported() } catch (_) {} } return } // P1c dark: the pod names it (CONTRACT.md section 8)
      const why = e && typeof e.reason === 'string' ? e.reason : ''
      if (o.label !== 'file' || (why && why !== 'permission-denied')) return // only a `file:` room can meet a pod that lacks its scope; page rooms keep today's behaviour
      if (M.blank) { M.blank = false; return } // [CASFS-ROOMS] the provider sent '' because no mint answered: the pod refused an empty token, not the scope
      const now = Date.now(), win = o.deniedWindowMs == null ? DENIED_WINDOW_MS : o.deniedWindowMs
      R.deniedAt = (R.deniedAt || []).filter((t) => now - t < win); R.deniedAt.push(now); R.denied = R.deniedAt.length // [CASFS-ROOMS] only denials close together count
      if (R.denied >= DENIED_MAX) { refuse('Collab:ScopeUnsupported'); try { if (o.onUnsupported) o.onUnsupported() } catch (_) {} }
    })
    /* [S-727] (2026-11-18) A ROOM THE POD REFUSED FOR ITS ROOT TYPES IS NOT RECONNECTED. The collab pod closes 4413 with
       Collab:TooManyRootTypes or Collab:UndecodableUpdate when an update (this window's, or the stored state) crosses the root-type
       budget (lib/collab/root-budget.ts). The provider's own loop would reconnect and send the same document again, refused again,
       forever. So it is a refusal: the socket is dropped, the room goes readonly with the reason (the caller says the room is not
       available and the file saves by its ordinary checkpoint), and nothing is re-sent. */
    prov.on('close', (e) => {
      const ev = (e && e.event) || e; if (!ev) return
      if (ev.code === 4403 || ev.reason === REFUSED) { refuse(REFUSED); return }
      if (ev.code === ROOT_CLOSE || ROOT_REFUSALS.has(ev.reason)) refuse(ROOT_REFUSALS.has(ev.reason) ? ev.reason : TOO_MANY_ROOTS)
    })
    await new Promise((res) => {
      const keep = () => { try { return R.o.keepWaiting ? !!R.o.keepWaiting() : !!R.o.seed } catch (_) { return false } }
      const wait = setTimeout(() => { if (R.settled) return res(); if (keep()) { R.waiting = true; return } settle('offline').then(res) }, o.syncWaitMs || 6000)
      R.unwait = () => { clearTimeout(wait); res() } // a refusal or a close ends the wait
      prov.on('synced', async () => {
        clearTimeout(wait); if (R.destroyed) return res(); const first = !R.synced; R.synced = true; R.waiting = false
        if (first) { try { if (layer) { await layer.reconcile({ checkpoint: async () => { try { if (R.o.checkpoint) await R.o.checkpoint() } catch (_) {} } }); layer.attach() } } catch (e) { try { console.warn('[file-room] offline merge:', e && e.message) } catch (_) {} } }
        R.denied = 0; R.deniedAt = []; await settle(R.role === 'reader' ? 'readonly' : 'live', true); try { if (R.o.onSynced) R.o.onSynced(R) } catch (_) {} res()
      })
    })
  })()
  { const d0 = R.destroy; R.destroy = () => { try { if (R.unwait) R.unwait() } catch (_) {} d0() } }
  if (pool) { pool.set(o.key, R); const held = Math.max(1, o.held || 8); for (const [k, old] of [...pool]) { if (pool.size <= held) break; if (old === R) continue; try { old.flush() } catch (_) {} old.destroy(); pool.delete(k) } }
  return R.ready.then(() => R)
}
export const heldRooms = () => [...POOL.keys()]
export const roomOf = (key) => POOL.get(key) || null
export const closeAll = () => { for (const r of [...POOL.values()]) { try { r.flush() } catch (_) {} try { r.destroy() } catch (_) {} } POOL.clear() }
export default { openFileRoom, heldRooms, roomOf, closeAll, REFUSED }
