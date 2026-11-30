/*
 * OFFLINE PERSISTENCE for collab widgets (y-indexeddb, with safety rails).
 *
 * Why this exists: a Y.Doc lives in TAB MEMORY. Before this module, edits made
 * while disconnected survived only as long as the tab stayed open — a reload
 * dropped them silently. `createSyncGate` (collab-kit.js) closed the *silent*
 * part by refusing to accept edits with nowhere durable to put them; this
 * module gives them somewhere durable to go, so the gate can open offline.
 *
 * WHY IT IS NOT JUST `new IndexeddbPersistence(name, ydoc)`
 * ---------------------------------------------------------
 * Attaching a local store straight to the live doc is the standard snippet and
 * it is what most apps ship. It is also how you resurrect deleted content: Yjs
 * has NO notion of "this local copy is obsolete". It merges whatever it finds.
 * A store holding a stale copy of a document that was since edited (or restored
 * from a version) will merge that copy back in, and the user watches text they
 * deleted reappear. Indistinguishable, to the CRDT, from a legitimate offline
 * edit. The failure is silent and permanent-looking, exactly the family in
 * reference_collab_sync_gate.
 *
 * So the local store is loaded into a STAGING doc first, and only merged into
 * the live doc after the room has synced and we know what actually diverged:
 *
 *   1. load IndexedDB → staging doc (never the live doc)
 *   2. connect the provider, await a REAL room sync (the gate)
 *   3. diff staging against the live doc by STATE-VECTOR CONTAINMENT
 *      (not diffUpdate — it counts the stored delete set as missing history and
 *      reports divergence for healthy docs; see reference_collab_refusing_to_persist)
 *   4. nothing local-only → discard staging, attach for ongoing persistence
 *   5. local-only content → CHECKPOINT THE SERVER STATE FIRST (a restore point
 *      that predates the merge), then merge, then attach
 *   6. local-only content older than `maxAgeMs` → do NOT auto-merge. A large
 *      stale merge into a doc someone else restructured is the one genuinely
 *      unrecoverable outcome; the copy is kept and offered as a separate
 *      document instead.
 *
 * Convergence itself is not the risk — CRDT merge is deterministic and both
 * sides always agree. Intent preservation is: concurrent edits to one sentence
 * interleave per character, and damage scales with how long the doc diverged.
 * That is what the age bound and the pre-merge checkpoint are protecting.
 *
 * IndexedDB is a durable CACHE, not a guarantee: browsers evict it under
 * storage pressure (Safari/ITP has cleared it after ~7 days idle), private
 * windows may not persist at all, and quota errors surface as failed writes.
 * Callers must not promise more than "saved on this device".
 *
 * THE ROOT-TYPE BUDGET (S-727, 2026-11-18). The merge applies bytes from outside the room to the live, listened
 * document, and Yjs pays a scan of `doc.share` per root-named item it encodes (yjs-root-guard.js). A copy over the
 * budget (it could only hold one if a crafted update reached this device before the collab pod refused them) is not
 * merged: `reconcile` answers `refused` and PARKS it in a sibling database, as a stale copy is parked, so nothing this
 * device kept is lost; the live store is cleared only once the copy is parked, and a copy that cannot be parked keeps
 * the store closed for the session, so `attach()` does not load it into the live document. A legit document holds a
 * handful of roots. The store's own load into
 * the staging document is y-indexeddb's and has no hook before it applies; the pod is what keeps such bytes out.
 */
import { TOO_MANY_ROOT_TYPES, checkDoc, checkUpdateForDoc } from './yjs-root-guard.js';

/** localStorage key: when this room first had unsynced local edits. */
const sinceKey = (name) => 'collab:offline:since:' + name;

/** Sibling database holding a copy this device kept but never merged. */
const keptPrefix = (name) => name + ':kept:';

/**
 * Never let a blocked IndexedDB request hang a boot. `deleteDatabase` stays
 * PENDING for as long as another tab holds the same store open, and these calls
 * sit on the path between "room synced" and "editing allowed".
 */
const IDB_OP_MS = 4000;
const withTimeout = (p, ms, label) => Promise.race([
  Promise.resolve(p),
  new Promise((_r, rej) => setTimeout(() => rej(new Error('timed out: ' + label)), ms)),
]);

/**
 * What to tell someone whose offline work was too old to merge. Plain, factual,
 * and it leads with the fact that nothing was thrown away.
 */
export function keptNotice(ageMs) {
  const days = ageMs != null ? Math.max(1, Math.round(ageMs / 86400000)) : null;
  return 'Changes saved on this device' + (days ? ' about ' + days + (days === 1 ? ' day' : ' days') + ' ago' : '')
    + ' were kept aside instead of merged, so they cannot overwrite newer work. Nothing was deleted.';
}

/**
 * Which clients does `stagingSv` know about beyond `liveSv`?
 *
 * State-vector containment, deliberately: `Y.diffUpdate` counts the stored
 * DELETE SET as missing history and reports divergence for perfectly healthy
 * documents, which is what once froze rooms read-only.
 *
 * Pure + exported for tests.
 */
export function localOnlyClients(stagingSv, liveSv) {
  const out = [];
  stagingSv.forEach((clock, client) => {
    if ((liveSv.get(client) || 0) < clock) out.push(client);
  });
  return out;
}

/**
 * What should happen to a loaded local store?
 *
 *   'none'  — nothing local-only; the server already has everything
 *   'merge' — local-only edits within the age bound; checkpoint then merge
 *   'stale' — local-only edits older than the bound; keep, do not auto-merge
 *
 * Pure + exported for tests.
 */
export function classifyOfflineState({ hasLocalOnly, ageMs, maxAgeMs }) {
  if (!hasLocalOnly) return 'none';
  if (ageMs != null && maxAgeMs != null && ageMs > maxAgeMs) return 'stale';
  return 'merge';
}

/** Load y-indexeddb through the page import map so Yjs stays ONE instance.
 *
 * RETRY ONCE, LATE: in the widget sandbox (about:srcdoc) the first dynamic
 * import can race the import map's registration and fail with "Failed to
 * resolve module specifier" even though the map is present and the SAME
 * import resolves moments later (verified live 2026-08-30 in the notes
 * widget: boot-time fail, console-time success, one clean map in head).
 * Every collab widget was silently losing its offline store to this race —
 * the "offline store dies silently" pattern. One deferred retry closes it;
 * the warning only fires when the retry fails too. */
async function loadIdb() {
  const attempt = async () => {
    const m = await import('y-indexeddb');
    return m.IndexeddbPersistence || (m.default && m.default.IndexeddbPersistence) || null;
  };
  try {
    return await attempt();
  } catch (first) {
    try {
      if (document.readyState !== 'complete') {
        await new Promise((r) => window.addEventListener('load', r, { once: true }));
      }
      await new Promise((r) => setTimeout(r, 250));
      const idb = await attempt();
      console.warn('[collab-offline] y-indexeddb resolved on retry (import-map registration race)');
      return idb;
    } catch (e) {
      console.warn('[collab-offline] y-indexeddb unavailable after retry:', e && e.message, '(first:', first && first.message, ')');
      return null;
    }
  }
}

/** IndexedDB is absent in some contexts (private windows, locked-down embeds). */
function idbAvailable() {
  try { return typeof indexedDB !== 'undefined' && !!indexedDB; } catch (_) { return false; }
}

/**
 * Make a y-indexeddb provider fail QUIETLY and VISIBLY instead of throwing on
 * every edit for the rest of the session.
 *
 * y-indexeddb writes from inside a Yjs `update` OBSERVER, via lib0
 * `idb.transact` → `db.transaction()`, which throws SYNCHRONOUSLY on a
 * connection the browser has closed under us — eviction, "clear site data", a
 * `deleteDatabase` blocked by another tab, a frozen background tab reclaimed.
 * It guards its write on `this.db` being set but NEVER clears that handle when
 * the connection dies, so from the first failure onward every single update
 * throws: out of `Y.applyUpdate`, into y-protocols' `readSyncStep2` catch
 * ("Caught error while handling a Yjs update"), and on to `window.onerror` as a
 * bare cross-origin "Script error." with no stack. Yjs keeps going (lib0's
 * callAll finishes the remaining observers in a `finally`), so the document is
 * fine — but local persistence is dead, silently, while this layer still
 * reports `ready`. That is exactly the lie the note() contract above exists to
 * prevent.
 *
 * Two guards, because the causes differ:
 *   - `versionchange` → close on purpose, which is what the spec asks for and
 *     what stops the browser force-closing us mid-write.
 *   - `close` → the abnormal case; the connection is already gone.
 * Plus the write itself is wrapped, so ANY cause (quota, a deleted store) ends
 * as one warning and a detached provider rather than an exception per keystroke.
 */
export function hardenProvider(prov, label, onDead) {
  if (!prov) return;
  let dead = false;
  const die = (why) => {
    if (dead) return;
    dead = true;
    console.warn('[collab-offline] local store lost —', why, '(' + label + ')');
    try { prov.destroy(); } catch (_) {} // detaches the update observer
    try { onDead(why); } catch (_) {}
  };
  // Never let a store write reach Yjs as an exception. Patching the observer is
  // deliberate: it is the only place the throw can originate, and a version
  // whose internals moved simply keeps the platform-event guards below.
  const orig = prov._storeUpdate;
  if (typeof orig === 'function') {
    prov._storeUpdate = (update, origin) => {
      try { return orig.call(prov, update, origin); } catch (e) {
        die((e && e.name ? e.name + ': ' : '') + ((e && e.message) || 'store write failed'));
        return undefined;
      }
    };
    // it was registered in the constructor — swap the live listener too
    try { prov.doc.off('update', orig); prov.doc.on('update', prov._storeUpdate); } catch (_) {}
  }
  Promise.resolve(prov._db).then((db) => {
    if (!db || typeof db.addEventListener !== 'function') return;
    db.addEventListener('versionchange', () => { try { db.close(); } catch (_) {} die('another tab replaced the local store'); });
    db.addEventListener('close', () => die('the browser closed the local store'));
  }).catch(() => {});
}

/**
 * Create the offline layer for a room.
 *
 *   const off = await createOfflineLayer({ Y, name: tok.roomId, ydoc });
 *   // off.hasLocalStore → may the gate open before the room syncs?
 *   await gate.whenSynced();
 *   const r = await off.reconcile({ checkpoint });   // merge / stale / none / refused (S-727)
 *   off.attach();                                    // ongoing persistence
 *
 * `enabled: false` (a read-only share viewer, whose writes the pod drops
 * anyway) short-circuits to an inert layer — persisting a viewer's local edits
 * would just be a private copy that can never reach the room.
 */
export async function createOfflineLayer({ Y, name, ydoc, maxAgeMs = 7 * 24 * 60 * 60 * 1000, enabled = true, onBroken = null }) {
  // The inert layer must answer the WHOLE surface, or a caller that went inert
  // crashes on the one call it makes when something has gone wrong.
  const inert = {
    hasLocalStore: false, available: false, broken: false,
    reconcile: async () => ({ action: 'none' }),
    attach: () => {},
    markDirty: () => {},
    discardLocal: async () => {},
    exportLocalUpdate: () => null,
    keptCopies: async () => [],
    readKeptCopy: async () => null,
    destroy: () => {},
  };
  // Going inert must never be silent: "offline edits are durable" is a promise
  // the UI makes on this layer's behalf, so a layer that quietly did nothing
  // would make the app lie. Say which precondition failed.
  // Also published on `window.__collabOffline` because widget console output is
  // not reachable from the embedding page (the app runs in a nested srcdoc
  // frame), and "why is there no local store?" is the first question anyone
  // debugging offline behaviour will ask.
  const note = (state, why) => { try { window.__collabOffline = { state, why, name }; } catch (_) {} };
  const off = (why) => { console.warn('[collab-offline] no local store —', why); note('inert', why); return inert; };
  if (!enabled) return off('disabled for this session (read-only viewer)');
  if (!name) return off('no room name (tok.roomId missing)');
  if (!idbAvailable()) return off('IndexedDB unavailable in this context');
  const Idb = await loadIdb();
  if (!Idb) return off('y-indexeddb failed to load (check the page import map)');

  // ---- 1. load the store into a STAGING doc, never the live one ------------
  let staging = new Y.Doc();
  let stagingDb = null;
  try {
    stagingDb = new Idb(name, staging);
    hardenProvider(stagingDb, 'staging', () => {});
    await stagingDb.whenSynced;
  } catch (e) {
    console.warn('[collab-offline] local store load failed:', e && e.message);
    try { staging.destroy(); } catch (_) {}
    return inert;
  }
  // An empty store is the first-ever visit: nothing to reconcile, and the gate
  // must still wait for the room (there is no local copy to show).
  const hasLocalStore = Y.encodeStateVector(staging).length > 1
    && Y.decodeStateVector(Y.encodeStateVector(staging)).size > 0;
  note('ready', hasLocalStore ? 'local store loaded' : 'first visit, store is empty');

  let liveDb = null;
  let blocked = null; // S-727: why a refused copy that could not be parked keeps the store closed
  const layer = {
    available: true,
    hasLocalStore,
    /** True once the local store died mid-session (see hardenProvider). */
    broken: false,

    /** Record that this room has unsynced local edits (starts the age clock). */
    markDirty() {
      try { if (!localStorage.getItem(sinceKey(name))) localStorage.setItem(sinceKey(name), String(Date.now())); } catch (_) {}
    },

    /**
     * Decide what to do with the staged copy. Call AFTER a real room sync.
     * `checkpoint` is an async () => any that writes a server restore point;
     * it is invoked ONLY when there is genuinely something to merge.
     */
    async reconcile({ checkpoint } = {}) {
      if (!staging) return { action: 'none' };
      // S-727 (file header): a copy over the root-type budget is never merged. It is PARKED, like a stale copy, so
      // nothing this device kept is thrown away, and the live store is cleared only once the copy exists elsewhere. If
      // it cannot be parked it stays where it is and this session does not attach it (attach() would load it into the
      // live document).
      const refuse = async (why, update) => {
        console.warn('[collab-offline] ' + TOO_MANY_ROOT_TYPES + ': the local copy is not merged: ' + why);
        let keptAs = null, cleared = false;
        try { keptAs = await this._park(update || Y.encodeStateAsUpdate(staging, Y.encodeStateVector(ydoc))); } catch (_) { keptAs = null; }
        if (keptAs) {
          try {
            const db = stagingDb;
            stagingDb = null;
            if (db) await withTimeout(db.clearData(), IDB_OP_MS, 'clear the local store');
            cleared = true;
          } catch (e) {
            console.warn('[collab-offline] kept the refused copy but could not clear the local store:', e && e.message);
          }
          if (cleared) { try { localStorage.removeItem(sinceKey(name)); } catch (_) {} }
        }
        if (!cleared) blocked = why;
        this._clearStaging();
        return { action: 'refused', code: TOO_MANY_ROOT_TYPES, why, keptAs, cleared };
      };
      const own = checkDoc(Y, staging);
      if (!own.ok) return refuse(own.why);
      const liveSv = Y.decodeStateVector(Y.encodeStateVector(ydoc));
      const stagingSv = Y.decodeStateVector(Y.encodeStateVector(staging));
      const extra = localOnlyClients(stagingSv, liveSv);

      let since = null;
      try { since = Number(localStorage.getItem(sinceKey(name))) || null; } catch (_) {}
      const ageMs = since ? Date.now() - since : null;
      const action = classifyOfflineState({ hasLocalOnly: extra.length > 0, ageMs, maxAgeMs });

      if (action === 'none') {
        try { localStorage.removeItem(sinceKey(name)); } catch (_) {}
        this._clearStaging();
        return { action };
      }
      if (action === 'stale') {
        // Keep the bytes so the caller can offer them as a SEPARATE document.
        // Merging a long-diverged copy into a doc that moved on is the one
        // outcome no checkpoint really rescues, because the damage is
        // interleaved into the text rather than layered on top of it.
        //
        // But keeping them WHERE THEY ARE is what leaked: the age clock is only
        // reset on merge, so the same copy is re-classified stale every session
        // (same warning, forever), the store carries both copies and grows, and
        // y-indexeddb's periodic squash eventually folds the refused content
        // into the persisted state — where it is indistinguishable from real
        // history and one lost guard away from the resurrection this whole
        // module exists to prevent. So move it OUT to a sibling database and let
        // the live store start clean.
        const update = Y.encodeStateAsUpdate(staging, Y.encodeStateVector(ydoc));
        const keptAs = await this._park(update);
        let cleared = false;
        if (keptAs) {
          // Only now is it safe to drop the original: the copy exists elsewhere.
          try {
            const db = stagingDb;
            stagingDb = null;
            if (db) await withTimeout(db.clearData(), IDB_OP_MS, 'clear the local store');
            cleared = true;
          } catch (e) {
            console.warn('[collab-offline] kept the copy but could not clear the local store:', e && e.message);
          }
          // Reset the clock ONLY on a real clear. Otherwise the copy is still in
          // the live store and must keep being treated as unmerged.
          if (cleared) { try { localStorage.removeItem(sinceKey(name)); } catch (_) {} }
        }
        console.warn('[collab-offline] local copy is older than the merge window — NOT auto-merging'
          + (keptAs ? '; kept as ' + keptAs : '; COULD NOT keep it, leaving it in place'));
        this._clearStaging();
        return { action, ageMs, update, keptAs, cleared };
      }

      // 'merge' — restore point FIRST, then converge.
      let checkpointed = false;
      if (typeof checkpoint === 'function') {
        try { await checkpoint(); checkpointed = true; } catch (e) {
          console.warn('[collab-offline] pre-merge checkpoint failed:', e && e.message);
        }
      }
      try {
        const update = Y.encodeStateAsUpdate(staging, Y.encodeStateVector(ydoc));
        const fits = checkUpdateForDoc(Y, ydoc, update);
        if (!fits.ok) return refuse(fits.why, update);
        Y.applyUpdate(ydoc, update, 'offline-merge');
      } catch (e) {
        console.warn('[collab-offline] merge failed:', e && e.message);
        return { action: 'error', checkpointed };
      }
      try { localStorage.removeItem(sinceKey(name)); } catch (_) {}
      this._clearStaging();
      return { action, checkpointed, clients: extra.length };
    },

    /**
     * Write `update` into its own database so it survives clearing the live
     * store. Returns the database name, or null if it could not be written —
     * in which case the caller MUST NOT clear the original, because the copy it
     * was about to replace would be the only one.
     */
    async _park(update) {
      const kept = keptPrefix(name) + new Date().toISOString().replace(/[:.]/g, '-');
      let doc = null, db = null;
      try {
        doc = new Y.Doc();
        Y.applyUpdate(doc, update, 'park');
        db = new Idb(kept, doc);
        hardenProvider(db, 'kept', () => {});
        await withTimeout(db.whenSynced, IDB_OP_MS, 'keep the local copy');
      } catch (e) {
        console.warn('[collab-offline] could not keep the local copy:', e && e.message);
        try { if (db) db.destroy(); } catch (_) {}
        try { if (doc) doc.destroy(); } catch (_) {}
        return null;
      }
      try { db.destroy(); } catch (_) {}
      try { doc.destroy(); } catch (_) {}
      return kept;
    },

    /**
     * Databases holding copies this device kept but never merged, newest first.
     * `indexedDB.databases()` is unavailable on Firefox, which reports none —
     * the copies are still there, just not enumerable.
     */
    async keptCopies() {
      try {
        if (typeof indexedDB.databases !== 'function') return [];
        const all = await indexedDB.databases();
        return all.map((d) => d && d.name).filter((n) => n && n.indexOf(keptPrefix(name)) === 0).sort().reverse();
      } catch (_) { return []; }
    },

    /**
     * The Yjs update bytes of a kept copy, so a caller can finally honour the
     * "offered as a separate document" half of the contract.
     */
    async readKeptCopy(dbName) {
      if (!dbName || dbName.indexOf(keptPrefix(name)) !== 0) return null;
      let doc = null, db = null;
      try {
        doc = new Y.Doc();
        db = new Idb(dbName, doc);
        await withTimeout(db.whenSynced, IDB_OP_MS, 'read the kept copy');
        return Y.encodeStateAsUpdate(doc);
      } catch (e) {
        console.warn('[collab-offline] could not read the kept copy:', e && e.message);
        return null;
      } finally {
        try { if (db) db.destroy(); } catch (_) {}
        try { if (doc) doc.destroy(); } catch (_) {}
      }
    },

    /** Bytes of the staged copy the live doc lacks (stale flow / diagnostics). */
    exportLocalUpdate() {
      if (!staging) return null;
      try { return Y.encodeStateAsUpdate(staging, Y.encodeStateVector(ydoc)); } catch (_) { return null; }
    },

    /** Begin ongoing persistence of the LIVE doc. Safe to call once. */
    attach() {
      if (liveDb) return;
      if (blocked) {
        // S-727: the store still holds a copy that was refused and could not be parked; opening it would load it.
        layer.broken = true;
        note('broken', 'local copy refused: ' + blocked);
        if (typeof onBroken === 'function') { try { onBroken('local copy refused'); } catch (_) {} }
        return;
      }
      this._clearStaging();
      try {
        liveDb = new Idb(name, ydoc);
        hardenProvider(liveDb, 'live', (why) => {
          liveDb = null;
          layer.broken = true;
          // The gate promised durability on this layer's behalf; it has to hear
          // that the promise no longer holds.
          note('broken', why);
          if (typeof onBroken === 'function') onBroken(why);
        });
      } catch (e) {
        liveDb = null;
        layer.broken = true;
        note('broken', (e && e.message) || 'attach failed');
        console.warn('[collab-offline] could not attach local store:', e && e.message);
        if (typeof onBroken === 'function') { try { onBroken((e && e.message) || 'attach failed'); } catch (_) {} }
      }
    },

    /**
     * Drop this device's local store and start over from the server: the
     * "resync from scratch" escape hatch, and how a caller finishes with a kept
     * copy once the user has saved or refused it.
     *
     * Re-attaching afterwards is the point. The old version cleared `liveDb` and
     * left it null, so the document carried on with NO local persistence and no
     * indication of it, which is the same silent lie as an inert layer.
     * `keptToo: true` also removes the kept copies, so "discard" can actually
     * mean discard.
     */
    async discardLocal({ keptToo = false } = {}) {
      try { localStorage.removeItem(sinceKey(name)); } catch (_) {}
      const wasAttached = !!liveDb;
      const db = liveDb || stagingDb;
      liveDb = null;
      this._clearStaging();
      try {
        if (db) await withTimeout(db.clearData(), IDB_OP_MS, 'discard the local store');
      } catch (e) {
        console.warn('[collab-offline] could not discard the local store:', e && e.message);
      }
      if (keptToo) {
        for (const nm of await this.keptCopies()) {
          try { await withTimeout(new Promise((res, rej) => { const r = indexedDB.deleteDatabase(nm); r.onsuccess = res; r.onerror = rej; r.onblocked = res; }), IDB_OP_MS, 'delete ' + nm); } catch (_) {}
        }
      }
      // A doc that was persisting must not quietly stop.
      if (wasAttached) this.attach();
    },

    _clearStaging() {
      try { if (stagingDb) { stagingDb.destroy(); stagingDb = null; } } catch (_) {}
      try { if (staging) { staging.destroy(); staging = null; } } catch (_) {}
    },

    destroy() {
      this._clearStaging();
      try { if (liveDb) { liveDb.destroy(); liveDb = null; } } catch (_) {}
    },
  };
  return layer;
}
