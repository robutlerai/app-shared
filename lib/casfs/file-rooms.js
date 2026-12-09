// file-rooms.js: the client side of a CASFS file's live room (ADR 0069 section 5c, phase P1c, 2026-11-17).
//
// A FILE IS THE RECORD; ITS ROOM IS THE LIVE LAYER. A registered file (collab-bindings.js) opened for editing joins
// the Yjs room `file:<projectId>/<fileId>`. What makes the edits part of the project is a CHECKPOINT: a client in
// the room serialises the file with its binding and commits it, together with the room's Yjs state blob, as ONE
// commit (`cas.commit` with `rooms`). The collab pod never runs a binding, so only a client can write a file.
//
// This module is that client. Like collab-kit.js it wires onto a Y.Doc and a provider the app already has, and it
// imports no Yjs, no React and no provider of its own: the app hands them in, because a Y.Doc only merges with types
// from the SAME Yjs instance its provider uses. It is also the binding module of every first-party `whole` format
// (collab-bindings.js `HOOK`): the app's own serialiser is the `exportFile` it hands to `trackFileRoom`.
//
// WHY IT IS NOT INSIDE collab-kit.js OR collab-boot.js. Both are pinned by `?v=` at every import site, including
// the compiled office apps and the EDA app; a change there is a sweep over files this phase must not touch, and a
// recompile of four apps. A file room needs none of the kit's chrome (the topbar, the document picker), so the hook
// lives here and an app, or the kit later, calls it.
//
// THE RULES IT ENFORCES (ADR 0063 section 9 as amended, ADR 0069 section 5c "Triggers" and "Who checkpoints"):
//   - Only a window with its OWN edits checkpoints. An idle viewer never saves: a Yjs transaction counts only when it
//     is local to this document (never one applied from the provider).
//   - Never before the room's first sync. A starter document must not be committed over a real file.
//   - When: 10 s after a pause in the edits, at most 60 s apart while they keep coming, at least 20 s apart, and at
//     once on leave and when the page unloads.
//   - Rooms of ONE project that are due in the same window share ONE commit: a cross-file change is one history
//     entry, and one compare-and-swap of the head instead of a race between its files.
//   - Tokens are five minutes and single use. `openFileRoom` hands the provider a mint closure: the boot token
//     rides once, and every reconnect mints a fresh one (collab-boot.js has the incident that taught this).
//   - A refusal is final for this open. `Cas:BindingMismatch` (from the token route, from the provider's
//     `authenticationFailed`, or as the socket's 4403 close) means the room was created with another binding: the
//     caller opens the file read-only or as a plain file. The provider is stopped, never left retrying.
//   - AN OLD COLLAB POD IS "UNSUPPORTED" (fix round M4, 2026-11-17). The collab pod rolls apart from the portal, so
//     a portal that offers file rooms can meet a pod that does not know `file:` names. Such a pod refuses with a
//     REASONLESS permission-denied (no `Cas:` or `Collab:` code at all), which the provider would retry, re-minting,
//     forever. So three such refusals IN A ROW (a reasonless or a bare 'permission-denied' `authenticationFailed`,
//     with no successful authentication or sync between them) stop the open as `Collab:ScopeUnsupported`, and the
//     caller falls back to a plain file. The same count and the same recognition as the EDA app's
//     shared/file-room.js, so both clients behave alike. A pod switched off by `COLLAB_FILE_ROOMS` says
//     `Collab:ScopeUnsupported` by name and stops it at once.
//
// TWO WINDOWS, ONE FILE. Both checkpoint the same path, so the second commit loses the head's compare-and-swap and
// merges by path (tree.js). For a path whose file is in a room THIS window is checkpointing, the merge takes this
// window's bytes: both windows serialise the same Y.Doc, and the room, not the file, is where their edits meet. The
// room is then checkpointed once more after the spacing, so an edit that was still on the wire is in the file too.
// A path that is NOT a room's file and changed on both sides is still `Cas:PathConflict`, named, never resolved here.

import { bindingClaim, fileRoomName, fileScopeId } from './collab-bindings.js';

export const CHECKPOINT_TIMING = Object.freeze({ pauseMs: 10_000, maxApartMs: 60_000, minApartMs: 20_000 });

export const BINDING_MISMATCH = 'Cas:BindingMismatch';
export const BINDING_MISMATCH_CLOSE_CODE = 4403;
/** The codes that mean "no room for this open": fall back to a plain file (or read-only for a mismatch). */
export const FILE_ROOM_REFUSALS = Object.freeze([BINDING_MISMATCH, 'Cas:NotFound', 'Collab:ScopeUnsupported']);

const b64 = (u8) => {
  let s = '';
  for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
  return btoa(s);
};

/** How many reasonless refusals in a row mean "this collab pod has no file rooms" (the same as shared/file-room.js). */
export const UNSUPPORTED_AFTER_REFUSALS = 3;
/**
 * [CASFS-ROOMS] (2026-12-08) ...and only within this window (the same as shared/file-room.js). A re-mint that fails is asked again with a
 * jittered, capped backoff; when it still has no token the provider gets the last one back, which the pod refuses as a replay, and that
 * refusal is not counted. Before this, a token service that did not answer for three reconnects (a portal redeploy, a reconnect storm past
 * the mint rate limit) read as a pod without the file scope, and the open stopped as `Collab:ScopeUnsupported`. The pod names its token
 * refusals since the same change (`token_replay`, `token_expired`, ...), so a bare one is an old pod's.
 */
export const UNSUPPORTED_WINDOW_MS = 60_000;
export const MINT_RETRY = Object.freeze({ tries: 4, baseMs: 500, capMs: 8000 });

/** A refusal that names nothing: what a pod that does not know the `file:` scope answers. */
export function isReasonlessRefusal(d) {
  const reason = d && typeof d.reason === 'string' ? d.reason.trim() : '';
  return reason === '' || reason === 'permission-denied';
}

/** The refusal code an error or a close event carries, or null. */
export function refusalOf(e) {
  if (!e) return null;
  if (e.code === BINDING_MISMATCH_CLOSE_CODE) return BINDING_MISMATCH;
  for (const c of FILE_ROOM_REFUSALS) {
    if (e.code === c || e.reason === c) return c;
    if (typeof e.message === 'string' && e.message.indexOf(c) === 0) return c;
  }
  return null;
}

// ── The scheduler: when a project's rooms checkpoint ──────────────────────────

/**
 * One per window and project. `commit(rooms)` writes ONE commit for the rooms it is given and resolves when the
 * head has moved; a rejection keeps those rooms dirty for the next attempt.
 *
 *   const s = createCheckpointScheduler({ commit });
 *   s.track(room)            room: { fileId, isSynced() }
 *   s.edited(room)           a LOCAL edit happened in this room
 *   s.synced(room)           the room's first sync completed
 *   await s.leave(room)      checkpoint what is due, then forget the room
 *   await s.flush('unload')  checkpoint now, whatever the spacing
 *
 * @param {{
 *   commit: (rooms: any[]) => Promise<any>,
 *   timing?: { pauseMs: number, maxApartMs: number, minApartMs: number },
 *   now?: () => number,
 *   setTimer?: (f: () => void, ms: number) => any,
 *   clearTimer?: (t: any) => void,
 *   onError?: ((e: any, rooms: any[]) => void) | null,
 *   onCommitted?: ((out: any, rooms: any[]) => void) | null,
 * }} options
 */
export function createCheckpointScheduler({ commit, timing = CHECKPOINT_TIMING, now = () => Date.now(), setTimer = (f, ms) => setTimeout(f, ms), clearTimer = (t) => clearTimeout(t), onError = null, onCommitted = null } = {}) {
  if (typeof commit !== 'function') throw new Error('createCheckpointScheduler: commit(rooms) is required');
  const tracked = new Map(); // fileId -> { room, dirty, firstDirtyAt, lastEditAt }
  let lastCommitAt = -Infinity;
  let inflight = null;
  let timer = null;
  let timerAt = 0;
  let disposed = false;

  const due = () => [...tracked.values()].filter((t) => t.dirty && t.room.isSynced());

  function schedule() {
    if (disposed || inflight) return;
    const ready = due();
    if (!ready.length) { if (timer !== null) { clearTimer(timer); timer = null; } return; }
    let at = Infinity;
    for (const t of ready) at = Math.min(at, t.lastEditAt + timing.pauseMs, t.firstDirtyAt + timing.maxApartMs);
    at = Math.max(at, lastCommitAt + timing.minApartMs);
    if (timer !== null && timerAt === at) return;
    if (timer !== null) clearTimer(timer);
    timerAt = at;
    // A failed commit has told `onError` and left its rooms dirty; the rejection itself has no other listener here.
    timer = setTimer(() => { timer = null; run(false).catch(() => {}); }, Math.max(0, at - now()));
  }

  async function run(force) {
    if (disposed) return null;
    if (inflight) { await inflight.catch(() => {}); if (!force) { schedule(); return null; } }
    const batch = due();
    if (!batch.length) return null;
    if (!force && now() < lastCommitAt + timing.minApartMs) { schedule(); return null; }
    if (timer !== null) { clearTimer(timer); timer = null; }
    // Taken now: an edit that arrives while the commit is in flight makes the room dirty again, for the next one.
    const taken = batch.map((t) => ({ t, firstDirtyAt: t.firstDirtyAt, lastEditAt: t.lastEditAt }));
    for (const t of batch) t.dirty = false;
    lastCommitAt = now();
    const p = (async () => {
      try {
        const out = await commit(batch.map((t) => t.room));
        // A room whose file was merged against another window's checkpoint is written once more after the spacing.
        for (const id of (out && out.again) || []) { const t = tracked.get(id); if (t && !t.dirty) { t.dirty = true; t.firstDirtyAt = t.lastEditAt = now(); } }
        if (onCommitted) { try { onCommitted(out, batch.map((t) => t.room)); } catch (_) {} }
        return out;
      } catch (e) {
        // Nothing landed: the rooms are as dirty as they were (an edit made meanwhile keeps its own, later, times).
        for (const k of taken) if (!k.t.dirty) { k.t.dirty = true; k.t.firstDirtyAt = k.firstDirtyAt; k.t.lastEditAt = k.lastEditAt; }
        if (onError) { try { onError(e, batch.map((t) => t.room)); } catch (_) {} }
        throw e;
      }
    })();
    inflight = p;
    try { return await p; } finally { if (inflight === p) inflight = null; schedule(); }
  }

  return {
    track(room) {
      if (!room || typeof room.fileId !== 'string' || typeof room.isSynced !== 'function') throw new Error('track(room): room is { fileId, isSynced() }');
      if (!tracked.has(room.fileId)) tracked.set(room.fileId, { room, dirty: false, firstDirtyAt: 0, lastEditAt: 0 });
    },
    edited(room) {
      const t = tracked.get(room.fileId);
      if (!t || disposed) return;
      const n = now();
      if (!t.dirty) { t.dirty = true; t.firstDirtyAt = n; }
      t.lastEditAt = n;
      schedule();
    },
    synced(room) { if (tracked.has(room.fileId)) schedule(); },
    /** Checkpoint now whatever is dirty and synced, whatever the spacing (leave, unload). Never rejects. */
    async flush() { try { return await run(true); } catch (_) { return null; } },
    /** Leave: the room's own edits are checkpointed (with whatever else is due), then it is forgotten. */
    async leave(room) {
      const t = tracked.get(room.fileId);
      if (t && t.dirty && t.room.isSynced()) { try { await run(true); } catch (_) {} }
      tracked.delete(room.fileId);
      schedule();
    },
    dirty: () => [...tracked.values()].filter((t) => t.dirty).map((t) => t.room.fileId),
    dispose() { disposed = true; if (timer !== null) clearTimer(timer); timer = null; tracked.clear(); },
  };
}

// ── The commit: one for every room it is given ────────────────────────────────

/**
 * `commit(rooms)` for a scheduler, over a tree.js `Project` of the instance's own CASFS project.
 *
 *   project     an open Project (tree.js) whose `platform` backend is the bridge (backends.js `BridgeBackend`)
 *   call        the SDK's bridge call: (op, args, transfer?) => Promise
 *   handle      the handle `cas.open` answered
 *   projectId   the project's id
 *   Y           the app's Yjs
 * Each room is `{ fileId, ydoc, exportFile(), mediaType?, path? }`. Answers `{ root, rooms, again, skipped? }`: the
 * head, the `rooms` map the commit carried, the file ids whose path was merged against another checkpoint, and
 * `skipped` when there was nothing to commit (no byte changed and no room moved since its last checkpoint).
 *
 * @param {{ project: any, call: (op: string, args: any, transfer?: any[]) => Promise<any>, handle: string, projectId: string, Y: any, message?: string }} options
 * @returns {(rooms: any[]) => Promise<{ root: string, rooms: Record<string, { room: string, stateVector: string, snapshot: string }>, again: string[], skipped?: boolean }>}
 */
export function createRoomCommitter({ project, call, handle, projectId, Y, message = 'Checkpoint of live edits' }) {
  if (!project || typeof call !== 'function' || !Y) throw new Error('createRoomCommitter: project, call and Y are required');

  // A file is found by its id: a rename by anyone keeps the id and moves the path.
  async function pathOf(room) {
    if (room.path) {
      try { const st = await project.stat(room.path); if (st && st.type === 'file' && st.id === room.fileId) return room.path; } catch (_) {}
    }
    for (const [p, e] of await project.flatten()) if (e.type === 'file' && e.id === room.fileId) { room.path = p; return p; }
    const err = new Error(`Cas:NotFound: the project has no file with the id ${room.fileId}`); err.code = 'Cas:NotFound'; throw err;
  }

  return async function commit(rooms) {
    const entries = {};
    const paths = new Map(); // path -> fileId
    for (const room of rooms) {
      const path = await pathOf(room);
      // The state first, then the file from the same document, in one turn: the export is never older than the state.
      const state = Y.encodeStateAsUpdate(room.ydoc);
      const vector = Y.encodeStateVector(room.ydoc);
      const bytes = await room.exportFile();
      if (!(bytes instanceof Uint8Array)) throw new Error('exportFile() answers the file as a Uint8Array');
      // The Yjs blob goes up like any blob (`cas.put`), which is what makes it this project's for the commit.
      const snapshot = await project.platform.put(state);
      const before = await project.stat(path);
      await project.write(path, bytes, { mediaType: room.mediaType || before.mediaType || 'application/octet-stream' });
      entries[room.fileId] = { room: fileRoomName(projectId, room.fileId), stateVector: b64(vector), snapshot };
      paths.set(path, room.fileId);
    }
    // Nothing to say: no file's bytes changed and every room is where its last checkpoint left it (the second pass
    // after a merge, an edit that was undone). A commit here would only repeat the last one.
    if ((await project.writeTree()) === project.baseRoot && rooms.every((room) => room.checkpointed === entries[room.fileId].stateVector)) {
      return { root: project.baseRoot, rooms: entries, again: [], skipped: true };
    }
    const heads = {
      swap: async (_pid, base, next) => {
        const r = await call('cas.commit', { handle, base: base ?? null, root: next, message, rooms: entries });
        return r && r.ok === false ? { ok: false, current: r.current ?? null } : { ok: true };
      },
    };
    const again = new Set();
    const root = await project.commit({
      heads,
      projectId,
      // A room's own file, changed on both sides: this window's serialisation of the shared document (see the top).
      merge: (p, sides) => {
        const id = paths.get(p);
        if (!id || !sides.mine) return null;
        again.add(id);
        return { entry: sides.mine };
      },
    });
    for (const room of rooms) room.checkpointed = entries[room.fileId].stateVector;
    return { root, rooms: entries, again: [...again] };
  };
}

// ── A room on a Y.Doc the app holds ───────────────────────────────────────────

/**
 * Tell a scheduler about a room's own edits and its first sync. `provider` is the room's provider (or anything with
 * `isSynced`/`synced` and `on('synced')`); `whenSynced` may be given instead. Answers the room object the scheduler
 * and the committer use, plus `leave()`.
 *
 * @param {{ scheduler: any, ydoc: any, provider?: any, whenSynced?: Promise<any> | null, fileId: string, exportFile: () => Uint8Array | Promise<Uint8Array>, mediaType?: string | null, path?: string | null }} options
 * @returns {{ fileId: string, ydoc: any, exportFile: () => Uint8Array | Promise<Uint8Array>, mediaType: string | null, path: string | null, isSynced: () => boolean, leave: () => Promise<void>, checkpointed?: string }}
 */
export function trackFileRoom({ scheduler, ydoc, provider = null, whenSynced = null, fileId, exportFile, mediaType = null, path = null }) {
  if (!scheduler || !ydoc || typeof exportFile !== 'function') throw new Error('trackFileRoom: scheduler, ydoc and exportFile are required');
  let synced = !!(provider && (provider.isSynced === true || provider.synced === true));
  /** @type {ReturnType<typeof trackFileRoom>} */
  const room = { fileId, ydoc, exportFile, mediaType, path, isSynced: () => synced, leave: async () => {} };
  const markSynced = () => { if (!synced) { synced = true; scheduler.synced(room); } };
  // Only a transaction made HERE is an own edit: what the provider applies is someone else's.
  const onUpdate = (_update, _origin, _doc, tr) => { if (tr && tr.local) scheduler.edited(room); };
  ydoc.on('update', onUpdate);
  if (provider && typeof provider.on === 'function') provider.on('synced', markSynced);
  if (whenSynced && typeof whenSynced.then === 'function') whenSynced.then(markSynced, () => {});
  scheduler.track(room);
  room.leave = async () => {
    try { await scheduler.leave(room); } finally {
      ydoc.off('update', onUpdate);
      if (provider && typeof provider.off === 'function') provider.off('synced', markSynced);
    }
  };
  return room;
}

/**
 * Checkpoint when the page goes away. Best effort: what does not land is the pod's fallback to keep.
 *
 * @param {{ flush: () => Promise<any> }} scheduler
 * @param {any} [target]
 */
export function flushOnUnload(scheduler, target = typeof window !== 'undefined' ? window : null) {
  if (!target || typeof target.addEventListener !== 'function') return () => {};
  const go = () => { void scheduler.flush(); };
  target.addEventListener('pagehide', go);
  return () => target.removeEventListener('pagehide', go);
}

// ── Joining the room ──────────────────────────────────────────────────────────

/**
 * Join `file:<projectId>/<fileId>` with `binding` (from `lookupBinding`).
 *
 *   Provider   the app's HocuspocusProvider class
 *   getToken   (scope, scopeId, { binding }) => token  (`host.collab.getToken`)
 *   ydoc       the Y.Doc to bind (made by the app, with ITS Yjs)
 *
 * Resolves `{ name, role, provider, ydoc, whenSynced, refused, destroy }`. `refused` resolves with the refusal code
 * if the room turns this client away later (a mismatch found at connect); it never rejects. Rejects, with `code`
 * set, when the first mint is refused: there is then no provider at all.
 *
 * @param {{ Provider: any, getToken: (scope: string, scopeId: string, opts: { binding: any }) => Promise<any>, ydoc: any, projectId: string, fileId: string, binding: any, providerOptions?: any, mintRetry?: { tries: number, baseMs: number, capMs: number }, windowMs?: number }} options
 */
export async function openFileRoom({ Provider, getToken, ydoc, projectId, fileId, binding, providerOptions = {}, mintRetry = MINT_RETRY, windowMs = UNSUPPORTED_WINDOW_MS }) {
  if (!Provider || typeof getToken !== 'function' || !ydoc || !binding) throw new Error('openFileRoom: Provider, getToken, ydoc and binding are required');
  const scopeId = fileScopeId(projectId, fileId);
  const claim = bindingClaim(binding);
  const mintOnce = () => getToken('file', scopeId, { binding: claim });
  let first;
  try {
    first = await mintOnce();
  } catch (e) {
    const code = refusalOf(e);
    if (code) { const err = new Error(code + ': the file has no room for this open'); err.code = code; throw err; }
    throw e;
  }
  let provider = null;
  let refuse;
  const refused = new Promise((resolve) => { refuse = resolve; });
  let over = false;
  const stop = (code) => {
    if (over) return;
    over = true;
    try { if (provider) provider.destroy(); } catch (_) {}
    refuse(code);
  };
  // The boot token rides once; every later attempt mints fresh, one mint at a time. A mint that fails for a reason
  // that is not a refusal hands back the last token: it fails fast as a replay and the provider backs off.
  // `stale`: the token handed last is one a connect already used, because no mint answered ([CASFS-ROOMS], see UNSUPPORTED_WINDOW_MS).
  const mint = { boot: first.token, last: first.token, inflight: null, stale: false };
  const token = () => {
    if (mint.boot) { const t = mint.boot; mint.boot = null; mint.stale = false; return t; }
    if (!mint.inflight) {
      mint.inflight = (async () => {
        for (let i = 0; i < Math.max(1, mintRetry.tries); i++) {
          if (i) { const d = Math.min(mintRetry.capMs, mintRetry.baseMs * 2 ** (i - 1)); await new Promise((r) => setTimeout(r, d / 2 + Math.random() * (d / 2))); }
          if (over) break;
          try { const t = await mintOnce(); if (t && t.token) { mint.last = t.token; mint.stale = false; return mint.last; } }
          catch (e) { const code = refusalOf(e); if (code) { stop(code); break; } }
        }
        mint.stale = true;
        return mint.last;
      })().finally(() => { mint.inflight = null; });
    }
    return mint.inflight;
  };
  let syncedResolve;
  const whenSynced = new Promise((resolve) => { syncedResolve = resolve; });
  // Reasonless refusals in a row (file top, "AN OLD COLLAB POD"), within `windowMs`; any successful authentication or sync resets it.
  let reasonless = [];
  provider = new Provider({
    ...providerOptions,
    url: first.wsUrl,
    name: fileRoomName(projectId, fileId),
    token,
    document: ydoc,
    onAuthenticated: (...a) => { reasonless = []; if (providerOptions.onAuthenticated) providerOptions.onAuthenticated(...a); },
    onSynced: (...a) => { reasonless = []; syncedResolve(); if (providerOptions.onSynced) providerOptions.onSynced(...a); },
    onAuthenticationFailed: (d) => {
      const code = refusalOf(d);
      if (code) stop(code);
      else if (isReasonlessRefusal(d)) {
        if (mint.stale) mint.stale = false; // the provider replayed a used token because no mint answered: the pod refused the replay, not the scope
        else { const now = Date.now(); reasonless = reasonless.filter((t) => now - t < windowMs); reasonless.push(now); if (reasonless.length >= UNSUPPORTED_AFTER_REFUSALS) stop('Collab:ScopeUnsupported'); }
      }
      if (providerOptions.onAuthenticationFailed) providerOptions.onAuthenticationFailed(d);
    },
    onClose: (d) => { const code = refusalOf(d && d.event); if (code) stop(code); if (providerOptions.onClose) providerOptions.onClose(d); },
  });
  return {
    name: fileRoomName(projectId, fileId),
    role: first.role || 'reader',
    provider,
    ydoc,
    whenSynced,
    refused,
    destroy: () => { over = true; try { provider.destroy(); } catch (_) {} },
  };
}
