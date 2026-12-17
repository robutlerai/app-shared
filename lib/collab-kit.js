/**
 * Shared collab widget kit — the board's PROVEN multiplayer/document/header/
 * comments stack, lifted out of collab-board and parameterized so any canvas
 * widget (vector-editor, future apps) reuses it instead of re-implementing.
 *
 * `createCollabKit(env, cfg)` wires onto an EXISTING Yjs doc + Hocuspocus
 * provider (deps injected — the kit imports nothing, so the caller's esm.sh
 * `?deps` pinning stays the single source of one-React/one-Yjs truth):
 *
 *   env = { React, html, Y, ydoc, provider, tok }
 *   cfg = {
 *     mime,            // document mime ('application/vnd.robutler.*+json')
 *     noun,            // 'board' | 'design' — copy in UI strings
 *     defaultName,     // save name fallback
 *     projectSnapshot, // () => string (JSON)
 *     applySnapshot,   // (parsed) => void | false — merge (cold-seed); false = refused, nothing applied
 *     restoreSnapshot, // (parsed) => void — replace (version restore)
 *     isEmpty,         // () => bool — cold-seed check after first sync
 *     observeTargets,  // [Y.AbstractType] — edits that mark the doc dirty
 *     useTransform,    // hook → [tx, ty, zoom] (world→screen affine)
 *     screenToWorld,   // ({x,y} client) → {x,y} world (pin placement)
 *     exportItems,     // [{ label, run }] — ⋯ menu export entries
 *     menuExtra,       // optional (close) => vdom — extra ⋯ menu items
 *     commentsMenu,    // true, or () => bool read at every draw: the topbar's comment list (a function lets an
 *                      // app hide the list while it has no comments, e.g. () => kit.cthreads.size > 0)
 *   }
 *
 * Returns { me, aw, Avatar, Icon, genId, u8ToB64, useAwareness, peerStates,
 *   queueCur, setPresence, publishViewport, useFollowViewport, meta,
 *   roomContentId, getDocInfo, getSaveState, saveListeners, initDocumentMode,
 *   Topbar, Cursors, Reactions, StampLayer, Comments }.
 *
 * The shared `meta` map carries the document name; `cthreads`/`cmsgs` carry
 * comments — both schema-compatible with collab-board (same map names), and
 * deliberately OUTSIDE any UndoManager (Cmd-Z edits content, not discussion).
 * collab-board itself still runs its inline copy (zero-risk; migrating it onto
 * this kit is a separate, optional step).
 */

// Share/copy links must use the REAL app origin. Inside the cross-origin widget
// sandbox `location.origin` is the opaque string 'null' (so links became
// "null/w/<id>"); the host pushes the app origin into host.workspace.appUrl
// (widget-bridge __ready__). Falls back to a sane location.origin off-sandbox.
function appBaseUrl() {
  try {
    const a = window.host && window.host.workspace && window.host.workspace.appUrl;
    if (a && typeof a === 'string') return a.replace(/\/+$/, '');
  } catch (_) {}
  const o = (typeof location !== 'undefined' && location.origin) || '';
  return o && o !== 'null' ? o : '';
}

/**
 * ISLAND-WRITE GUARD: may this session write a checkpoint of the live doc?
 *
 * A session with a collab provider that has NEVER synced is an ISLAND — its
 * local Y.Doc never received the room's real state (dead /collab route, WS
 * blocked, auth storm). Its projection of the document is empty-or-partial,
 * and checkpointing it would overwrite the saved file + version history with
 * island content. Provider-less sessions (local/offline mode by design) have
 * no room to diverge from and may checkpoint freely.
 *
 * Pure + exported for tests.
 */
export function shouldDeferCheckpoint(hasProvider, everSynced) {
  return !!hasProvider && !everSynced;
}

/**
 * May this session run the debounced checkpoint scheduler for a document?
 *
 * Historically this was `docInfo.owned` — a strict creator comparison — so an
 * INVITED EDITOR never checkpointed: their edits lived in the CRDT room but no
 * saved revision was ever written, and a cold reopen re-seeded from a snapshot
 * that did not exist. That is how a document edited only through a share link
 * reaches zero version history and has nothing to restore when its room loses
 * content. `canWrite` mirrors the server's own checkpoint authorization (owner
 * OR canModifyContent); `owned` remains the fallback for older hosts that do
 * not send it yet, and still gates owner-only chrome like Restore.
 *
 * Pure + exported for tests.
 */
export function canCheckpoint(docInfo) {
  if (!docInfo) return false;
  return docInfo.canWrite == null ? !!docInfo.owned : !!docInfo.canWrite;
}

/**
 * SYNC GATE state machine (pure + exported for tests).
 *
 * The companion to shouldDeferCheckpoint. That guard stops an island session
 * from OVERWRITING the saved file; this one stops it from ACCEPTING EDITS in
 * the first place. Both are needed: refusing to save an island still loses the
 * user's typing on reload, because a Y.Doc that never synced has no durable
 * home (there is no local IndexedDB persistence anywhere in the widget stack).
 *
 *   local      no provider at all — offline-by-design, editing is safe
 *   connecting a provider exists and has never synced (yet)
 *   stalled    still never synced after `stallMs` — surface a retry
 *   synced     the room's real state has arrived at least once; editing is safe
 *   offline    synced earlier, connection since dropped — editing stays safe
 *              (Yjs buffers locally and replays the update log on reconnect)
 *
 * The critical asymmetry: 'offline' is reachable ONLY after a real sync, so the
 * "your edits are kept and will sync later" promise is true whenever we show
 * it. Before first sync we say the opposite, because it is the opposite.
 */
export function nextGateState({ hasProvider, everSynced, connected, stalled, hasLocalStore }) {
  if (!hasProvider) return 'local';
  if (everSynced) return connected ? 'synced' : 'offline';
  // Not synced THIS session, but a local store (y-indexeddb) is loaded, so the
  // user is working from the copy on their device and edits are durable. That
  // is a different promise from 'offline' (which implies we reached the room
  // already), so it gets its own state and its own copy.
  if (hasLocalStore) return 'cached';
  return stalled ? 'stalled' : 'connecting';
}

/**
 * True when the editing surface may accept user input without risking loss.
 *
 * The single rule: edits are allowed iff they have a DURABLE HOME — either the
 * synced room, or a loaded local store. 'connecting'/'stalled' have neither.
 */
export function gateAllowsEditing(state) {
  return state === 'local' || state === 'synced' || state === 'offline' || state === 'cached';
}

/**
 * THE ROOM REFUSED THIS DOCUMENT (S-727 / S-729, 2026-11-18). The collab pod refuses a document update it will not
 * apply, by name, and closes the socket with 4413: `Collab:TooManyRootTypes` and `Collab:UndecodableUpdate` (the
 * root-type budget, lib/collab/root-budget.ts) and `Collab:PendingTooLarge` (the pending-update budget,
 * lib/collab/pending-budget.ts). Before this, nothing in the browser handled it: the provider reconnected with
 * backoff and sent the same document again, forever. Now the provider is stopped (no reconnect loop), the local copy
 * is left as it is, and the person is told once, in plain words.
 *
 * Two signals reach the tab, in this order: Hocuspocus's protocol Close message (the provider reports it as a
 * `close` with code 1000 and the refusal's NAME as the reason), then the socket's own close with code 4413. Either one
 * stops the provider. Stopping on the first matters: the provider's own close handler has already queued its
 * reconnect by the time a listener sees the socket close, so after that a later `status` event is caught too.
 */
export const ROOM_REFUSAL_CODE = 4413;
const ROOM_REFUSAL_REASON = /^Collab:(TooManyRootTypes|UndecodableUpdate|PendingTooLarge)$/;

/** True for a close event (or a `{ event }` payload) that means the room refused this document. Pure, for tests. */
export function isRoomRefusal(payload) {
  const ev = payload && payload.event ? payload.event : payload;
  if (!ev) return false;
  return ev.code === ROOM_REFUSAL_CODE || ROOM_REFUSAL_REASON.test(String(ev.reason || ''));
}

/** The sentence a person sees. No technical words: they did nothing wrong, and their copy is safe. */
export const ROOM_REFUSED_TEXT = 'This document stopped syncing because a change in it is too large to share. Your copy on this device is kept.';

/**
 * Stop `provider` for good when the room refuses the document, and call `onRefused` once. Returns `isStopped()`.
 * Exported for tests and for apps that build their own provider without the kit.
 */
export function stopOnRoomRefusal(provider, onRefused) {
  let stopped = false;
  const stop = () => { try { provider.disconnect && provider.disconnect(); } catch (_) {} };
  const onClose = (payload) => {
    if (stopped || !isRoomRefusal(payload)) return;
    stopped = true;
    stop();
    try { onRefused && onRefused(); } catch (_) {}
  };
  if (provider && provider.on) {
    try { provider.on('close', onClose); } catch (_) {}
    // A reconnect the provider queued before we stopped it: put it down again as soon as it starts.
    try { provider.on('status', (e) => { if (stopped && e && e.status && e.status !== 'disconnected') stop(); }); } catch (_) {}
    const ws = provider.configuration && provider.configuration.websocketProvider;
    if (ws && ws !== provider && ws.on) { try { ws.on('close', onClose); } catch (_) {} }
  }
  return () => stopped;
}

/**
 * NO SAVE CARRIES SOMEONE ELSE'S GAP (S-729 fix round, 2026-11-18, verify M1). Yjs's `encodeStateAsUpdate` appends the
 * structs and deletes a document holds back for a clock gap. A tab that received a writer's gap kept it, saved it in
 * every checkpoint's `yjsState` and snapshot, and a cold seed of that revision put it back into a fresh room. The pod
 * no longer hands pending out (its documents are flagged in the patched yjs), and as defence in depth a tab drops its
 * pending before it encodes a save once it is over the pod's own bound (32 KiB, lib/collab/pending-budget.ts): an
 * honest tab's own gap is a few hundred bytes and closes at the next sync, and the room resends anything it needs.
 */
export const MAX_TAB_PENDING_BYTES = 32 * 1024;
/** Drop `doc`'s pending structs and deletes when together they pass MAX_TAB_PENDING_BYTES. Returns true if dropped. */
export function dropPendingOverBudget(doc) {
  try {
    const st = doc && doc.store;
    if (!st) return false;
    const size = (st.pendingStructs ? st.pendingStructs.update.byteLength : 0) + (st.pendingDs ? st.pendingDs.byteLength : 0);
    if (size <= MAX_TAB_PENDING_BYTES) return false;
    st.pendingStructs = null;
    st.pendingDs = null;
    return true;
  } catch (_) { return false; }
}

/**
 * Observable sync gate around a Hocuspocus provider.
 *
 * `whenSynced()` NEVER resolves on a timer — that was the defect behind the
 * "document open but collab not connected" reports. The old `waitSynced` gave
 * up after 4s and let boot continue as if synced, so a client whose room never
 * arrived (dead route, 502 funnel, WS blocked, backgrounded tab with throttled
 * timers, rate-limited token mint) mounted an editable editor over an EMPTY
 * local doc. Everything typed into it was discarded on the next reload, and the
 * cold-seed path could additionally duplicate content when the room finally
 * merged in. A gate that stays shut is recoverable; a gate that lies is not.
 */
export function createSyncGate(provider, opts = {}) {
  const stallMs = opts.stallMs == null ? 8000 : opts.stallMs;
  const hasProvider = !!provider;
  let everSynced = !!(provider && (provider.synced || provider.isSynced));
  let connected = everSynced;
  let stalled = false;
  let hasLocalStore = !!opts.hasLocalStore;
  let state = nextGateState({ hasProvider, everSynced, connected, stalled, hasLocalStore });
  const listeners = new Set();
  const waiters = [];

  const emit = () => {
    const next = nextGateState({ hasProvider, everSynced, connected, stalled, hasLocalStore });
    if (next === state) return;
    state = next;
    listeners.forEach((fn) => { try { fn(state); } catch (_) {} });
  };
  const onSynced = () => {
    everSynced = true; connected = true; stalled = false;
    if (stallTimer) { clearTimeout(stallTimer); stallTimer = null; }
    emit();
    while (waiters.length) { const w = waiters.shift(); try { w(); } catch (_) {} }
  };
  let stallTimer = null;
  if (hasProvider && !everSynced) {
    stallTimer = setTimeout(() => { stallTimer = null; if (!everSynced) { stalled = true; emit(); } }, stallMs);
    try { provider.on('synced', onSynced); } catch (_) {}
    try {
      provider.on('status', (e) => {
        const s = e && e.status;
        if (s === 'connected') connected = true;
        else if (s === 'disconnected') connected = false;
        emit();
      });
    } catch (_) {}
  } else if (hasProvider) {
    try { provider.on('status', (e) => { const s = e && e.status; if (s) { connected = s === 'connected'; emit(); } }); } catch (_) {}
  }

  return {
    get state() { return state; },
    get everSynced() { return everSynced; },
    canEdit: () => gateAllowsEditing(state),
    /** The offline layer resolves asynchronously; it reports its result here. */
    setLocalStore(v) { hasLocalStore = !!v; emit(); },
    subscribe(fn) { listeners.add(fn); try { fn(state); } catch (_) {} return () => listeners.delete(fn); },
    /** Resolves on the FIRST real sync. Resolves immediately with no provider. */
    whenSynced() {
      if (!hasProvider || everSynced) return Promise.resolve();
      return new Promise((res) => waiters.push(res));
    },
    /** Nudge a stalled provider (user pressed Retry). */
    retry() {
      stalled = false; emit();
      try { provider && provider.connect && provider.connect(); } catch (_) {}
      if (hasProvider && !everSynced && !stallTimer) {
        stallTimer = setTimeout(() => { stallTimer = null; if (!everSynced) { stalled = true; emit(); } }, stallMs);
      }
    },
    destroy() { listeners.clear(); if (stallTimer) clearTimeout(stallTimer); },
  };
}

export function createCollabKit(env, cfg) {
  const { React, html, Y, ydoc, provider, tok } = env;
  const { useState, useEffect, useLayoutEffect, useRef, Fragment } = React;

  const me = tok.identity || { id: 'me', displayName: 'Guest', color: '#888' };
  // Read-only share viewer (view link → collab role 'reader'). Gates the
  // curate affordances (version naming etc.); invited EDITORS are not readers.
  const isReader = !!(tok && tok.role === 'reader');
  const aw = provider && provider.awareness;
  if (aw) aw.setLocalStateField('user', { id: me.id, name: me.displayName, color: me.color, avatar: me.avatar });
  // Clear our awareness on unload so a clean disconnect drops our cursor for
  // everyone else immediately (no lingering ghost).
  const clearAw = () => { try { aw && aw.setLocalState(null); } catch (_) {} };
  window.addEventListener('pagehide', clearAw);
  window.addEventListener('beforeunload', clearAw);

  // --------------------------------------------------------- agent activity ----
  // The command-interface analogue of a live cursor + an audit trail. The SDK
  // renders the LOCAL chip and fires `robutler:agentactivity`; here we (1) record
  // it PERSISTENTLY in the doc (a `__agentlog` Y.Array — syncs to peers, rides in
  // every snapshot, so the VERSION HISTORY attributes which agent did what), each
  // append tagged with a Yjs transaction ORIGIN `{agent}` for CRDT-level
  // provenance; and (2) relay it over ephemeral awareness so peers see the same
  // transient chip. (1) needs only a doc; (2) needs a live room.
  const AGENTLOG_CAP = 300;
  const agentLog = ydoc ? ydoc.getArray('__agentlog') : null;
  const recordAgentEntry = (entry) => {
    if (!agentLog) return;
    try {
      ydoc.transact(() => {
        agentLog.push([entry]);
        const over = agentLog.length - AGENTLOG_CAP;
        if (over > 0) agentLog.delete(0, over);
      }, { agent: entry.actor || true }); // tagged origin → CRDT provenance / "agent edits" filter
    } catch (_) {}
  };
  // ------------------------------------------------------- contributors ----
  // WHO has edited this doc — humans and agents — persisted IN the doc (a
  // `__contributors` Y.Map), so a face survives reloads and idle-TTL expiry:
  // an agent that wrote half the doc stays visible in the facepile after it
  // goes quiet. `__agentlog` stays the per-command audit trail; this is the
  // per-actor rollup the UI renders. All kit bookkeeping writes use the Yjs
  // origin 'ckit' so the human-edit detector below never counts them.
  const CONTRIB_CAP = 50;
  const CONTRIB_REFRESH_MS = 60_000;
  const contribMap = ydoc ? ydoc.getMap('__contributors') : null;
  // [OPEN-NO-CONTRIB] (2026-11-20, ADR69-P6 for the REDA coordinator; ADR69-WALK's decoded step 7 frames on dev: every room open sent the
  // room's name and the opener's own __contributors entry) OPENING A DOCUMENT IS NOT AN EDIT. The name adoption below wrote with the default
  // origin, so the human-edit detector counted it as this person editing and recorded them as a contributor on every open, and a cold room's
  // seed from its saved revision (the app's applySnapshot) did the same. While document mode is being entered nothing counts as an edit, and
  // the kit's own name writes carry its 'ckit' origin. A real edit after the open records the person as before.
  let docOpening = false;
  const touchContributor = (key, info) => {
    if (!contribMap || !key) return;
    try {
      const cur = contribMap.get(key);
      const now = Date.now();
      if (cur && now - (cur.lastTs || 0) < CONTRIB_REFRESH_MS) return; // throttle refreshes
      ydoc.transact(() => {
        contribMap.set(key, {
          name: (info && info.name) || 'Unknown',
          avatar: (info && info.avatar) || null,
          owner: (info && info.owner) || '',
          color: (info && info.color) || '',
          kind: (info && info.kind) === 'agent' ? 'agent' : 'user',
          firstTs: (cur && cur.firstTs) || now,
          lastTs: now,
          edits: ((cur && cur.edits) || 0) + 1,
        });
        if (contribMap.size > CONTRIB_CAP) {
          let oldK = null; let oldT = Infinity;
          contribMap.forEach((v, k) => { const t = (v && v.lastTs) || 0; if (t < oldT) { oldT = t; oldK = k; } });
          if (oldK) contribMap.delete(oldK);
        }
      }, 'ckit');
    } catch (_) {}
  };
  // Local HUMAN edits: any locally-originated doc transaction that is not kit
  // bookkeeping ('ckit') and not an agent append ({agent} origin from the log
  // above) counts as this user contributing. Remote peers record themselves on
  // their own client (tr.local false here), so nobody double-counts. Agent
  // command handlers run IN this tab and write with the default origin — while
  // any agent is mid-command (busy) the edit is the AGENT's, not the human's
  // (the :result listener credits it below); `agentWriting()` covers that.
  if (ydoc) {
    ydoc.on('afterTransaction', (tr) => {
      try {
        if (!tr.local) return;
        const o = tr.origin;
        if (o === 'ckit' || (o && o.agent)) return;
        if (docOpening) return; // [OPEN-NO-CONTRIB]
        if (!tr.changed || tr.changed.size === 0) return;
        if (agentWriting()) return;
        touchContributor('u:' + me.id, { name: me.displayName, avatar: me.avatar || null, color: me.color || '', kind: 'user' });
      } catch (_) {}
    });
  }

  // Pre-run: relay the transient ping to peers (chip on non-upgraded apps).
  // The PERSISTENT log entry is appended at RESULT time instead (below) so it
  // carries the outcome + the target ids the command actually touched.
  const onLocalAgent = (e) => {
    const d = (e && e.detail) || {};
    const entry = { actor: d.actor || null, cmd: d.cmd || '', ts: Date.now() };
    if (aw) { try { aw.setLocalStateField('agentActivity', entry); } catch (_) {} }
  };
  window.addEventListener('robutler:agentactivity', onLocalAgent);
  if (aw) {
    const seenAgent = new Map();
    aw.on('change', () => {
      try {
        aw.getStates().forEach((s, cid) => {
          if (cid === aw.clientID) return; // skip our own
          const a = s && s.agentActivity;
          if (a && a.ts && seenAgent.get(cid) !== a.ts) {
            seenAgent.set(cid, a.ts);
            if (typeof window.__robAgentActivity === 'function') window.__robAgentActivity(a.actor, a.cmd);
          }
        });
      } catch (_) {}
    });
    window.addEventListener('pagehide', () => { try { aw.setLocalStateField('agentActivity', null); } catch (_) {} });
  }

  // --------------------------------------------------- agent presence layer ----
  // FULL presence: the agent appears as a named participant — a cursor glyph +
  // status pill over the canvas, flash-highlights on the objects it touches,
  // and a bot-badged face in the topbar facepile. Synthesized CLIENT-SIDE in
  // the tab that executes the command (agent commands always run in a live
  // tab) and propagated to peers via the awareness field `agents`, so every
  // collaborator watches the same cursor. Driven by the SDK command events:
  //   robutler:agentactivity           pre-run   (busy status)
  //   robutler:agentactivity:result    settle    (cursor moves onto the result)
  //   robutler:agentactivity:progress  long ops  ("export · 43%")
  // App hooks (optional — without them the layer is status-pill-only):
  //   cfg.agentTarget(cmd, args, result) -> { ids?: string[], point?: {x,y}, label?: string } | null
  //   cfg.nodeRect(id) -> { x, y, w, h } WORLD rect | null   (resolved live at render)
  // Styles are INJECTED (not collab-kit.css): the presence layer must render
  // identically in apps that never link the kit stylesheet (vector/video/docs
  // style the kit chrome themselves). Unscoped on purpose — overlays mount in
  // app-owned containers, not under `.ckit`.
  (function injectAgentStyles() {
    try {
      if (document.getElementById('__ckit-agent-css')) return;
      const st = document.createElement('style');
      st.id = '__ckit-agent-css';
      st.textContent = [
        // AGENT PRESENCE CURSOR — a polished labeled pointer: a colored arrow
        // glyph + a rounded identity chip (avatar + name; agent color; soft
        // shadow). It shows WHO, never WHAT (no command text). JS drives the
        // transform with a springy tween, so NO CSS transition on transform
        // here (that would fight the rAF spring). `--ac` = agent color.
        // z-index: the presence layer sits ABOVE canvas content but BELOW the
        // app's floating panels / chrome (vector's `.ve-float` = 44, topbar 50,
        // comment threads 42, human cursors 8), so cursors + reveal boxes never
        // cover the UI the user is working in. All presence z-indexes stay in the
        // single digits (trail/hl 5 · trace 6 · cursor 7), just under the app UI.
        '.agent-cur{position:absolute;left:0;top:0;pointer-events:none;z-index:7;will-change:transform;filter:drop-shadow(0 2px 4px rgba(15,23,42,.28))}',
        '.agent-cur .agent-arrow{position:absolute;left:0;top:0;width:22px;height:22px;display:block;transform-origin:2px 2px;transition:transform .18s cubic-bezier(.34,1.56,.64,1)}',
        '.agent-cur.busy .agent-arrow{transform:scale(1.08)}',
        // The identity chip. Sits just off the pointer tip; rounded, agent-tinted
        // border, frosted white body, subtle lift. Avatar + name only.
        '.agent-cur .agent-chip{position:absolute;left:17px;top:15px;display:inline-flex;align-items:center;gap:6px;max-width:200px;height:24px;padding:0 9px 0 3px;border-radius:999px;background:#fff;border:1.5px solid var(--ac,#8b5cf6);box-shadow:0 3px 10px rgba(15,23,42,.16),0 1px 2px rgba(15,23,42,.1);white-space:nowrap;animation:ckit-chip-in .34s cubic-bezier(.34,1.56,.64,1) both}',
        '@keyframes ckit-chip-in{0%{opacity:0;transform:translate(-3px,-2px) scale(.86)}100%{opacity:1;transform:none}}',
        '.agent-cur .agent-chip .agent-av{width:18px;height:18px;border-radius:999px;object-fit:cover;background:var(--ac,#8b5cf6);border:0;box-shadow:none;display:block;flex:none}',
        '.agent-cur .agent-chip .agent-glyph{width:18px;height:18px;border-radius:999px;display:flex;align-items:center;justify-content:center;background:color-mix(in srgb,var(--ac,#8b5cf6) 16%,#fff);color:var(--ac,#8b5cf6);flex:none}',
        '.agent-cur .agent-chip .agent-nm{font:600 11px ui-sans-serif,system-ui,sans-serif;color:#1f2430;letter-spacing:-.1px;overflow:hidden;text-overflow:ellipsis;max-width:150px}',
        '.agent-cur .agent-chip .agent-own{color:#9aa0aa;font-weight:500}',
        // Minimal "working…" affordance: three-dot breathing when busy. WHO not
        // WHAT — no command, just a live signal that the agent is mid-action.
        '.agent-cur .agent-work{display:none;align-items:center;gap:2px;margin-left:1px;flex:none}',
        '.agent-cur.busy .agent-work{display:inline-flex}',
        '.agent-cur .agent-work i{width:3px;height:3px;border-radius:50%;background:var(--ac,#8b5cf6);display:block;animation:ckit-work-dot 1.1s ease-in-out infinite}',
        '.agent-cur .agent-work i:nth-child(2){animation-delay:.16s}',
        '.agent-cur .agent-work i:nth-child(3){animation-delay:.32s}',
        '@keyframes ckit-work-dot{0%,80%,100%{transform:scale(.55);opacity:.35}40%{transform:scale(1);opacity:1}}',
        // Motion trail: a short comet fade behind the pointer while it glides to a
        // new target. Kept faint + brief so it reads as "magical", not busy.
        '.agent-trail{position:absolute;left:0;top:0;width:8px;height:8px;border-radius:999px;pointer-events:none;z-index:5;background:radial-gradient(circle,var(--ac,#8b5cf6) 0%,transparent 70%);opacity:0;animation:ckit-trail 480ms ease-out forwards}',
        '@keyframes ckit-trail{0%{opacity:.5;transform:translate(-50%,-50%) scale(1)}100%{opacity:0;transform:translate(-50%,-50%) scale(.35)}}',
        '.comment-tether{position:absolute;left:0;top:0;width:100%;height:100%;pointer-events:none;overflow:visible;z-index:39}',
        '.comment-pin.anchored{box-shadow:0 0 0 2px #fff,0 0 0 3px var(--c),0 2px 8px rgba(0,0,0,.25)}',
        '@keyframes ckit-agent-pulse{0%,100%{transform:scale(.6);opacity:.5}50%{transform:scale(1);opacity:1}}',
        '.agent-hl{position:absolute;pointer-events:none;z-index:5;border:2px solid var(--ac,#8b5cf6);border-radius:4px;box-shadow:0 0 0 3px color-mix(in srgb,var(--ac,#8b5cf6) 25%,transparent);animation:ckit-agent-hl 2.4s ease-out forwards}',
        // poll (vote) card inside a comment thread — options fill by tally share
        '.ct-poll{display:flex;flex-direction:column;gap:4px;padding:8px 10px;border-bottom:1px solid rgba(20,23,38,.07)}',
        '.ct-poll-opt{position:relative;display:flex;align-items:center;gap:7px;height:28px;padding:0 9px;border-radius:8px;border:1px solid rgba(20,23,38,.1);background:#fff;overflow:hidden;cursor:pointer;font:500 12px ui-sans-serif,system-ui,sans-serif;color:#1f2430;text-align:left}',
        '.ct-poll-opt:hover{border-color:rgba(139,92,246,.5)}',
        '.ct-poll-opt.mine{border-color:#8b5cf6;box-shadow:0 0 0 1px rgba(139,92,246,.35)}',
        '.ct-poll-bar{position:absolute;left:0;top:0;bottom:0;background:rgba(139,92,246,.14);transition:width .25s ease;pointer-events:none}',
        '.ct-poll-key{position:relative;min-width:16px;font-weight:700;color:#8b5cf6}',
        '.ct-poll-label{position:relative;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
        '.ct-poll-count{position:relative;font-weight:600;color:#6b7280;font-variant-numeric:tabular-nums}',
        '@keyframes ckit-agent-hl{0%{opacity:0}12%{opacity:1}70%{opacity:.85}100%{opacity:0}}',
        // The facepile `.avatar` clips to a circle with `overflow:hidden`,
        // which would cut off the corner follow-eye badge. Round the IMG
        // instead so the avatar can show an unclipped badge (more specific
        // than the app's own `.avatar`/`.avatar img` rules, so it wins
        // regardless of load order). Agents carry NO permanent ring or dot:
        // "agent" identity lives in the avatar art + the menu tag, and the
        // ring is reserved for ACTIVITY / FOLLOW (see below).
        '.avatar.bot{position:relative;overflow:visible}',
        '.avatar.bot img{border-radius:999px}',
        '.agent-tag{font:700 9.5px ui-sans-serif,system-ui,sans-serif;letter-spacing:.04em;text-transform:uppercase;color:#8b5cf6;background:#f0eaff;padding:2px 6px;border-radius:999px}',
        // Past contributors (from the in-doc __contributors map): MUTED, not
        // transparent — desaturated + slightly dimmed solid faces read as
        // "away" without the messy see-through overlap look.
        '.avatar.contrib{filter:grayscale(.9) saturate(.5) brightness(.97)}',
        '.contrib-time{margin-left:auto;font:500 10.5px ui-sans-serif,system-ui,sans-serif;color:#9aa0aa;white-space:nowrap}',
        // The ring means WORKING or WATCHED — nothing else. ACTIVITY = a
        // pulsing purple ring (agents and humans alike) while they are
        // actively working; FOLLOW = a steady ring + an eye badge pinned to
        // the avatar's bottom-right corner (solid bg + border so it reads
        // over the ring). Idle faces — agents included — carry no ring or
        // dot; away participants are already dimmed via `.contrib`.
        '.avatar.busy{box-shadow:0 0 0 2px #8b5cf6,0 0 0 5px color-mix(in srgb,#8b5cf6 25%,transparent);animation:ckitBusyRing 1.6s ease-in-out infinite}',
        '@keyframes ckitBusyRing{50%{box-shadow:0 0 0 2px #8b5cf6,0 0 0 8px color-mix(in srgb,#8b5cf6 10%,transparent)}}',
        '.avatar.following{position:relative;overflow:visible;box-shadow:0 0 0 2px #8b5cf6}',
        '.avatar.following img{border-radius:999px}',
        '.avatar.following::after{content:"";position:absolute;right:-5px;bottom:-5px;width:14px;height:14px;border-radius:50%;background:#fff url("data:image/svg+xml,%3Csvg xmlns=\'http://www.w3.org/2000/svg\' viewBox=\'0 0 24 24\' fill=\'none\' stroke=\'%238b5cf6\' stroke-width=\'2.6\' stroke-linecap=\'round\' stroke-linejoin=\'round\'%3E%3Cpath d=\'M2 12s3.5-6.5 10-6.5S22 12 22 12s-3.5 6.5-10 6.5S2 12 2 12z\'/%3E%3Ccircle cx=\'12\' cy=\'12\' r=\'2.8\'/%3E%3C/svg%3E") center/9px 9px no-repeat;border:1.5px solid #e4e0f5;box-shadow:0 1px 3px rgba(15,23,42,.18);z-index:2;animation:none}',
        // Row follow toggle: a compact eye ICON button. Ghost when inactive,
        // purple-filled when following. The `.menu button.follow-eye` variant
        // outguns app-level `.menu button{width:100%}` rules by specificity.
        '.follow-eye,.menu button.follow-eye,.ckit .menu button.follow-eye{display:inline-flex;align-items:center;justify-content:center;width:28px;height:28px;flex:none;margin-left:auto;padding:0;border-radius:50%;background:transparent;color:#9aa0aa;border:1px solid transparent;cursor:pointer;transition:background .12s ease,color .12s ease}',
        '.follow-eye:hover,.menu button.follow-eye:hover{background:rgba(139,92,246,.1);color:#8b5cf6}',
        '.follow-eye.on,.menu button.follow-eye.on,.ckit .menu button.follow-eye.on{background:#8b5cf6;color:#fff;box-shadow:0 0 0 3px rgba(139,92,246,.18)}',
        // Presence rows: 2-line main (name + badge on top, activity below).
        '.user-row .user-main{flex:1;min-width:0;display:flex;flex-direction:column;gap:1px}',
        '.user-row .user-main .user-name{display:flex;align-items:center;gap:6px;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
        '.user-row .user-sub{font:500 10.5px ui-sans-serif,system-ui,sans-serif;color:#9aa0aa}',
        // Reveal trace — ONE look, deliberately simple (design directive): a
        // SOLID box the agent's cursor drags out from its top-left corner to
        // the bottom-right (scale grow, origin 0 0), holds while the content
        // fades in, then fades. No dashes, no bloom, no pulses, no per-node
        // boxes. `--gc` = green for created / amber for edited.
        '.agent-trace{position:absolute;pointer-events:none;z-index:6;overflow:visible}',
        '.agent-trace rect{stroke:var(--gc,#10d98a);stroke-width:2;fill:var(--gc,#10d98a);fill-opacity:.06;stroke-linejoin:round;transform-box:fill-box;transform-origin:0 0;animation:ckit-trace 1500ms cubic-bezier(.22,.9,.36,1) forwards}',
        '@keyframes ckit-trace{0%{transform:scale(.02,.02);opacity:1}33%{transform:scale(1,1);opacity:1}80%{transform:scale(1,1);opacity:1}100%{transform:scale(1,1);opacity:0}}',
        // Reduced motion: no scale grow — the box simply fades in/out in place.
        '@media (prefers-reduced-motion: reduce){.agent-trace rect{animation:ckit-trace-rm 700ms ease forwards}@keyframes ckit-trace-rm{0%{opacity:0;transform:none}20%{opacity:1}70%{opacity:1}100%{opacity:0}}}',
        // People-menu row: the per-user animation toggle.
        '.anim-row{display:flex;align-items:center;gap:8px;width:100%;background:none;border:0;cursor:pointer;font:inherit;color:inherit;text-align:left}',
        '.anim-row .anim-state{margin-left:auto;font:600 10.5px ui-sans-serif,system-ui,sans-serif;color:#9aa0aa}',
        '.anim-row.on .anim-state{color:#8b5cf6}',
        // VERSION HISTORY panel (docs-style; kit-owned so every app renders it
        // identically without per-app CSS): right-side sheet, avatar rows,
        // Restore/Name behind a per-row dots menu.
        '.ckvh-ov{position:fixed;inset:0;background:rgba(20,23,38,.25);z-index:60;display:flex;justify-content:flex-end}',
        '.ckvh-panel{width:320px;max-width:90%;height:100%;background:var(--panel,#fff);color:var(--txt,#1f2430);box-shadow:-4px 0 24px rgba(20,23,38,.15);display:flex;flex-direction:column;font:13px/1.4 ui-sans-serif,system-ui,sans-serif}',
        '.ckvh-head{display:flex;align-items:center;gap:8px;padding:13px 14px;border-bottom:1px solid var(--line,#e5e7ee);font:700 11px/1 ui-sans-serif,system-ui,sans-serif;letter-spacing:.08em;color:var(--muted,#6b7280)}',
        '.ckvh-x{font-size:14px;color:var(--muted,#6b7280);background:none;border:0;cursor:pointer;padding:4px 8px;border-radius:8px}',
        '.ckvh-x:hover{background:var(--soft,#f1f2f6)}',
        '.ckvh-list{overflow-y:auto;padding:6px;flex:1}',
        '.ckvh-empty{padding:22px 16px;color:var(--muted,#6b7280);font-size:13px;line-height:1.5}',
        '.ckvh-item{position:relative;display:flex;gap:10px;align-items:flex-start;padding:9px 10px;border-radius:10px}',
        '.ckvh-item:hover{background:var(--soft,#f1f2f6)}',
        '.ckvh-av{flex:0 0 20px;width:20px;height:20px;margin-top:1px;border-radius:50%;display:inline-flex;align-items:center;justify-content:center;font-size:9px;font-weight:700;background:var(--line,#e5e7ee);color:var(--muted,#6b7280);position:relative;overflow:hidden}',
        '.ckvh-av.agent{background:#f0eaff;color:#8b5cf6}',
        '.ckvh-av img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;border-radius:50%}',
        '.ckvh-main{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px}',
        '.ckvh-title{min-width:0;font-weight:600;font-size:12.5px;line-height:1.3;overflow-wrap:anywhere}',
        '.ckvh-title.dim{font-weight:500;color:var(--muted,#6b7280)}',
        '.ckvh-meta{display:flex;align-items:center;gap:5px;font-size:11px;color:var(--muted,#9aa0aa);min-width:0}',
        '.ckvh-dot{opacity:.7}',
        '.ckvh-tag{font-size:9px;font-weight:700;text-transform:uppercase;color:#8b5cf6;background:#f0eaff;padding:1px 6px;border-radius:6px}',
        '.ckvh-in{width:100%;font:inherit;font-size:12px;padding:3px 7px;border:1px solid var(--line,#d6d9e0);border-radius:7px;background:var(--panel,#fff);color:inherit;outline:none}',
        '.ckvh-in:focus{border-color:#8b5cf6}',
        '.ckvh-more{flex:0 0 auto;background:none;border:0;cursor:pointer;color:var(--muted,#9aa0aa);padding:3px;border-radius:7px;opacity:0;transition:opacity .12s}',
        '.ckvh-item:hover .ckvh-more,.ckvh-more[aria-expanded="true"]{opacity:1}',
        '.ckvh-more:hover{background:rgba(15,23,42,.08);color:var(--txt,#1f2430)}',
        '.ckvh-busy{flex:0 0 auto;font-size:11px;color:var(--muted,#9aa0aa)}',
        '.ckvh-mbk{position:fixed;inset:0;z-index:61}',
        '.ckvh-menu{position:absolute;right:8px;top:34px;z-index:62;background:var(--panel,#fff);border:1px solid var(--line,#e5e7ee);border-radius:10px;box-shadow:0 8px 28px rgba(20,23,38,.16);padding:4px;min-width:180px;display:flex;flex-direction:column}',
        '.ckvh-menu button{display:block;width:100%;text-align:left;background:none;border:0;cursor:pointer;font:inherit;font-size:12.5px;color:inherit;padding:7px 10px;border-radius:7px;white-space:nowrap}',
        '.ckvh-menu button:hover{background:var(--soft,#f1f2f6)}',
      ].join('\n');
      (document.head || document.documentElement).appendChild(st);
    } catch (_) {}
  })();
  const AGENT_TTL_MS = 10_000;
  // Read/navigation commands (both kebab and camelCase surfaces) — these never
  // make an agent a "contributor" and never trigger an edit-reveal animation.
  const AGENT_READ_CMD = /^(get|list)[-A-Z]|^find[A-Z]|^(guide|export|play|pause|seek|focus|checkpoint|batch-status)$|^export[A-Z]|^(scroll|zoom)-to$|^__/;
  const AGENT_COLORS = ['#8b5cf6', '#06b6d4', '#f59e0b', '#ec4899', '#10b981', '#6366f1'];
  const agentColor = (id) => { let h = 0; const s = String(id || 'agent'); for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return AGENT_COLORS[Math.abs(h) % AGENT_COLORS.length]; };
  const agentName = (actor) => (actor && (actor.name || actor.handle)) || 'Agent';
  // Whose agent it is (the human on whose behalf it drives). Disambiguates two
  // people running the SAME assistant — "Claude Code" from alice vs bob.
  const agentOwner = (actor) => (actor && actor.ownerName) || '';
  const agentKey = (actor) => (actor && (actor.id || actor.handle)) || 'agent';
  const liveAgents = new Map(); // key → { actor, color, status, cursor, targets, ts, busy }
  const agentListeners = new Set(); // AgentCursors re-render hooks (local slot changes)
  // TRUE while any agent command is mid-flight in THIS tab — its Yjs writes
  // carry the default origin, so the human-edit contributor detector defers.
  const agentWriting = () => { for (const a of liveAgents.values()) { if (a.busy) return true; } return false; };
  const publishAgents = () => {
    // Awareness payload is broadcast on every change — keep it tiny (≤3 agents,
    // ≤8 targets, short status) so presence never bloats the room traffic.
    const list = [...liveAgents.values()].slice(0, 3).map((a) => ({
      id: agentKey(a.actor), name: agentName(a.actor), owner: agentOwner(a.actor), avatar: a.actor.avatar || null,
      color: a.color, status: String(a.status || '').slice(0, 80), cursor: a.cursor || null,
      targets: (a.targets || []).slice(0, 8), adds: (a.adds || []).slice(0, 8), ts: a.ts, busy: !!a.busy,
      // last settled command + outcome — the reveal engine keys off these
      // (parsing them back out of the status string would be lossy).
      cmd: a.cmd || null, ok: a.ok !== false,
    }));
    if (aw) { try { aw.setLocalStateField('agents', list.length ? list : null); } catch (_) {} }
    agentListeners.forEach((fn) => { try { fn(); } catch (_) {} });
  };
  const touchAgent = (actor, patch) => {
    if (!actor) return;
    const key = agentKey(actor);
    const cur = liveAgents.get(key) || { actor, color: agentColor(key), targets: [], cursor: null };
    Object.assign(cur, patch, { actor, ts: Date.now() });
    liveAgents.set(key, cur);
    publishAgents();
  };
  // Default locator: commands conventionally return `{ id }` / `{ ids }` for
  // what they created and take `{ id }` / `{ ids }` args for what they edit —
  // so most apps get precise targeting with ZERO wiring. `cfg.agentTarget`
  // overrides for app-specific shapes (e.g. timeline times → "@ 2.4s" labels).
  const defaultTarget = (cmd, args, result) => {
    const ids = [];
    const pull = (o, depth) => {
      if (!o || typeof o !== 'object') return;
      if (typeof o.id === 'string') ids.push(o.id);
      if (typeof o.newId === 'string') ids.push(o.newId);
      if (Array.isArray(o.ids)) o.ids.forEach((x) => { if (typeof x === 'string') ids.push(x); });
      // batch verbs return { results: [stepResult, ...] } — pull each step's
      // ids too (one level), so batch-created objects highlight/reveal for
      // peers exactly like single-command ones.
      if (!depth && Array.isArray(o.results)) o.results.forEach((r) => pull(r, 1));
    };
    pull(result, 0);
    if (!ids.length) pull(args, 0);
    return ids.length ? { ids: [...new Set(ids)] } : null;
  };
  const locateTarget = (cmd, args, result) => {
    try {
      const t = cfg.agentTarget && cfg.agentTarget(cmd, args, result);
      if (t) return t;
    } catch (_) {}
    return defaultTarget(cmd, args, result);
  };
  const centerOf = (ids, point) => {
    if (point) return point;
    if (!cfg.nodeRect || !ids || !ids.length) return null;
    for (const id of ids) { try { const r = cfg.nodeRect(id); if (r) return { x: r.x + r.w / 2, y: r.y + r.h / 2 }; } catch (_) {} }
    return null;
  };
  // Union WORLD rect of many ids — the agent cursor "drags out" this box when
  // a command CREATES objects (presence draws the add, not just marks it).
  const unionRectOf = (idList) => {
    if (!cfg.nodeRect || !idList || !idList.length) return null;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    idList.forEach((id) => { try { const r = cfg.nodeRect(id); if (r) { x0 = Math.min(x0, r.x); y0 = Math.min(y0, r.y); x1 = Math.max(x1, r.x + r.w); y1 = Math.max(y1, r.y + r.h); } } catch (_) {} });
    return isFinite(x0) ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null;
  };
  // WHICH touched ids were CREATED (add/insert/duplicate…) vs EDITED — presence
  // draws a different bbox for each (green "materialize" vs amber "pulse"), the
  // git-diff mental model. A batch verb carries each step's `name` in its result
  // so per-object kind survives the id flatten; a single verb is classified by
  // its own name. Edits (setStyle, setText, move, patch…) match nothing → change.
  const ADD_CMD = /^(add|create|insert|place|duplicate|clone|paste|group|boolean)/i;
  // Verbs that START with "add" but MODIFY an existing object (they return that
  // object's id, not a new one) — a green "materialize" box on them would be a
  // lie. e.g. addInteraction patches motion onto a live node; addComment anchors
  // to one. These read as CHANGE.
  const NOT_ADD_CMD = /^(addInteraction|removeInteraction|addComment|addReply)/i;
  const isAddVerb = (name) => ADD_CMD.test(String(name || '')) && !NOT_ADD_CMD.test(String(name || ''));
  const addsFromResult = (cmd, result) => {
    const adds = new Set();
    const pull = (o) => {
      if (!o || typeof o !== 'object') return;
      if (typeof o.id === 'string') adds.add(o.id);
      if (typeof o.newId === 'string') adds.add(o.newId);
      if (Array.isArray(o.ids)) o.ids.forEach((x) => { if (typeof x === 'string') adds.add(x); });
    };
    if (result && Array.isArray(result.results)) {
      result.results.forEach((r) => { if (r && isAddVerb(r.name)) pull(r); });
    } else if (isAddVerb(cmd)) {
      pull(result);
    }
    return [...adds];
  };
  window.addEventListener('robutler:agentactivity', (e) => {
    const d = (e && e.detail) || {};
    if (!d.actor) return;
    const t = locateTarget(d.cmd, d.args, null);
    const at = centerOf(t && t.ids, t && t.point);
    touchAgent(d.actor, {
      busy: true,
      status: (d.cmd || '') + (t && t.label ? ' · ' + t.label : ''),
      ...(at ? { cursor: at } : {}),
    });
  });
  window.addEventListener('robutler:agentactivity:result', (e) => {
    const d = (e && e.detail) || {};
    if (!d.actor) return;
    const t = locateTarget(d.cmd, d.args, d.result);
    const ids = (t && t.ids) || [];
    const adds = d.ok ? addsFromResult(d.cmd, d.result) : [];
    const prev = liveAgents.get(agentKey(d.actor));
    // CREATED objects: the cursor DRAWS the addition — it lands on the new
    // group's top-left corner, then glides to the bottom-right while the
    // reveal bbox draws on (both ride awareness, so peers see the same
    // drag-out gesture). Edits keep the settle-on-center behavior.
    const addRect = d.ok && adds.length ? unionRectOf([...new Set([...ids, ...adds])]) : null;
    touchAgent(d.actor, {
      busy: false,
      status: (d.ok ? (d.cmd || '') : (d.cmd || '') + ' failed') + (t && t.label ? ' · ' + t.label : ''),
      cursor: (addRect ? { x: addRect.x, y: addRect.y } : null) || centerOf(ids, t && t.point) || (prev && prev.cursor) || null,
      // A batch (and any create) has no result.id for locateTarget to find, so
      // `ids` comes back empty and the reveal — which bails on empty targets —
      // never fires. Fold the created ids in so multi-element adds still reveal.
      targets: [...new Set([...ids, ...adds])],
      adds,
      cmd: d.cmd || '', ok: !!d.ok,
    });
    if (addRect) {
      const key9 = agentKey(d.actor);
      const ts9 = (liveAgents.get(key9) || {}).ts;
      setTimeout(() => {
        const cur = liveAgents.get(key9);
        // only finish the stroke if nothing newer moved this agent meanwhile
        if (cur && !cur.busy && cur.ts === ts9) touchAgent(d.actor, { cursor: { x: addRect.x + addRect.w, y: addRect.y + addRect.h } });
      }, 900);
    }
    // The persistent audit entry — outcome + touched ids ride every snapshot,
    // so version history attributes which agent did what, to which objects.
    recordAgentEntry({ actor: d.actor, cmd: d.cmd || '', ts: Date.now(), ok: !!d.ok, targets: ids.slice(0, 8) });
    // Successful WRITE commands roll the agent into the persistent
    // contributors map (reads/navigation don't make it a contributor).
    if (d.ok && !AGENT_READ_CMD.test(d.cmd || '')) {
      touchContributor('a:' + agentKey(d.actor), {
        name: agentName(d.actor), avatar: (d.actor && d.actor.avatar) || null,
        owner: agentOwner(d.actor), color: agentColor(agentKey(d.actor)), kind: 'agent',
      });
    }
  });
  window.addEventListener('robutler:agentactivity:progress', (e) => {
    const d = (e && e.detail) || {};
    if (!d.actor) return;
    touchAgent(d.actor, {
      busy: true,
      status: d.note || ((d.cmd || '') + (typeof d.pct === 'number' ? ' · ' + Math.round(d.pct * 100) + '%' : '…')),
    });
  });
  setInterval(() => {
    const now = Date.now(); let changed = false;
    liveAgents.forEach((a, k) => { if (now - a.ts > AGENT_TTL_MS && !a.busy) { liveAgents.delete(k); changed = true; } });
    if (changed) publishAgents();
  }, 3000);
  window.addEventListener('pagehide', () => { try { aw && aw.setLocalStateField('agents', null); } catch (_) {} });

  // One merged view of every live agent — the LOCAL driving tab's slots plus
  // peers' awareness `agents`, deduped by agent id (freshest ts wins). This is
  // the single source AgentCursors, the reveal engine, and follow-an-agent all
  // read, so the driving client and every peer see identical state.
  const mergedAgents = () => {
    const byId = new Map();
    liveAgents.forEach((a) => byId.set(agentKey(a.actor), {
      id: agentKey(a.actor), name: agentName(a.actor), owner: agentOwner(a.actor), avatar: a.actor.avatar || null,
      color: a.color, status: a.status, cursor: a.cursor, targets: a.targets || [], adds: a.adds || [], ts: a.ts, busy: !!a.busy,
      cmd: a.cmd || null, ok: a.ok !== false,
    }));
    if (aw) aw.getStates().forEach((s, cid) => {
      if (cid === aw.clientID) return;
      ((s && s.agents) || []).forEach((g) => {
        const prev = byId.get(g.id);
        if (!prev || (g.ts || 0) > (prev.ts || 0)) byId.set(g.id, g);
      });
    });
    return byId;
  };

  // -------------------------------------------------------- reveal engine ----
  // Fires an event when an agent SETTLES a command (busy → false with a fresh
  // ts) so apps can animate the edit "arriving" — typing into docs, a shape
  // drawing on in vector, a clip landing in video. Keyed off the merged agents
  // view (awareness-backed), NOT the executor-only window events, so every
  // viewer animates the same reveal. The Yjs write itself already landed
  // atomically; this layer is visual only (undo/sync untouched).
  const REVEAL_PREF_KEY = 'ckit:animateAgents';
  const revealPref = () => { try { return localStorage.getItem(REVEAL_PREF_KEY) !== '0'; } catch (_) { return true; } };
  const setRevealPref = (on) => { try { localStorage.setItem(REVEAL_PREF_KEY, on ? '1' : '0'); } catch (_) {} };
  const reducedMotion = () => { try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (_) { return false; } };
  const revealEnabled = () => revealPref() && !reducedMotion();
  const revealListeners = new Set();
  const revealSeen = new Map(); // agentId → { ts, targets:Set } (last settled state)
  const revealRecent = new Map(); // agentId → [emit timestamps] (pacing window)
  const revealScan = () => {
    mergedAgents().forEach((g, id) => {
      if (g.busy) return; // animate on settle, not on start
      const prev = revealSeen.get(id);
      const first = !prev;
      if (prev && (g.ts || 0) <= prev.ts) return;
      const prevSet = (prev && prev.targets) || new Set();
      const ids = (g.targets || []).filter((x) => typeof x === 'string');
      const newIds = ids.filter((x) => !prevSet.has(x));
      // `adds` = ids the command CREATED (classified from the verb name), which
      // is NOT the same as `newIds` (first-seen by this viewer). The trace look
      // keys off `adds` so an edit to a never-before-touched object still reads
      // as a change, not a create.
      const adds = (g.adds || []).filter((x) => typeof x === 'string');
      revealSeen.set(id, { ts: g.ts || 0, targets: new Set(ids) });
      if (first) return; // joining mid-session: record state, don't replay an old edit
      // Reads/navigation never reveal (their targets are what they LOOKED at),
      // and failed commands have nothing to show.
      if (!ids.length || g.ok === false || AGENT_READ_CMD.test(String(g.cmd || ''))) return;
      if (!revealListeners.size || !revealEnabled()) return;
      // Pacing: when a burst of commands lands (>3 in 4s) or the tab is
      // hidden, tell the app to SNAP (skip the animation; the standard
      // agent-hl flash still marks the edit).
      const now = Date.now();
      const recent = (revealRecent.get(id) || []).filter((t) => now - t < 4000);
      recent.push(now);
      revealRecent.set(id, recent);
      const snap = document.hidden || recent.length > 3;
      const ev = { agentId: id, name: g.name, color: g.color, ids, newIds, adds, ts: g.ts || now, snap };
      revealListeners.forEach((fn) => { try { fn(ev); } catch (_) {} });
    });
  };
  const onAgentReveal = (fn) => { revealListeners.add(fn); return () => revealListeners.delete(fn); };
  agentListeners.add(revealScan);
  if (aw) aw.on('change', revealScan);

  // ------------------------------------------------------------ identity ----
  // An agent with no avatar must NOT be seeded into the human generator — it
  // produced a stranger's face for Claude. /api/avatar has an `agent` style.
  const isBot = (u) => !!(u && (u.bot || u.agent || /^agent:/.test(String(u.id || ''))));
  const avatarSrc = (u) => (u && u.avatar)
    || ('/api/avatar?style=' + (isBot(u) ? 'agent' : 'human')
      + '&seed=' + encodeURIComponent((u && (u.name || u.id)) || 'guest'));
  // The user's image over a colored initial-letter fallback; if the image 404s
  // we hide it and the initial shows through.
  const Avatar = ({ u, cls, style }) => html`<span class=${'avatar ' + (cls || '')} style=${{ '--ac': (u && u.color) || '#9aa0aa', ...(style || {}) }} title=${(u && u.name) || ''}>
    <span class="avatar-i">${(((u && u.name) || '?').slice(0, 1)).toUpperCase()}</span>
    <img src=${avatarSrc(u)} alt="" onError=${(e) => { e.target.style.display = 'none'; }} />
  </span>`;

  // Lucide icon paths (MIT) — the subset the kit's chrome needs.
  const ICONS = {
    share: '<path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8"/><polyline points="16 6 12 2 8 6"/><line x1="12" y1="2" x2="12" y2="15"/>',
    share2: '<circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.59" y1="13.51" x2="15.42" y2="17.49"/><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"/>',
    grip: '<circle cx="9" cy="12" r="1"/><circle cx="9" cy="5" r="1"/><circle cx="9" cy="19" r="1"/><circle cx="15" cy="12" r="1"/><circle cx="15" cy="5" r="1"/><circle cx="15" cy="19" r="1"/>',
    link: '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>',
    chart: '<path d="M3 3v16a2 2 0 0 0 2 2h16"/><path d="M18 17V9"/><path d="M13 17V5"/><path d="M8 17v-3"/>',
    image: '<rect width="18" height="18" x="3" y="3" rx="2" ry="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/>',
    play: '<polygon points="6 3 20 12 6 21 6 3"/>',
    comment: '<path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/>',
    check: '<polyline points="20 6 9 17 4 12"/>',
    undo: '<path d="M3 7v6h6"/><path d="M21 17a9 9 0 0 0-9-9 9 9 0 0 0-6 2.3L3 13"/>',
    trash: '<path d="M3 6h18"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><line x1="10" x2="10" y1="11" y2="17"/><line x1="14" x2="14" y1="11" y2="17"/>',
    menu: '<line x1="4" x2="20" y1="6" y2="6"/><line x1="4" x2="20" y1="12" y2="12"/><line x1="4" x2="20" y1="18" y2="18"/>',
    eye: '<path d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0"/><circle cx="12" cy="12" r="3"/>',
    sparkles: '<path d="M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z"/><path d="M20 3v4"/><path d="M22 5h-4"/>',
  };
  const Icon = ({ k, size }) => html`<svg width=${size || 20} height=${size || 20} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" dangerouslySetInnerHTML=${{ __html: ICONS[k] || '' }} />`;

  let seq = 0;
  const genId = (p) => me.id.slice(0, 4) + '-' + Date.now().toString(36) + '-' + (seq++) + (p ? '-' + p : '');
  const u8ToB64 = (u8) => { let s = ''; const chunk = 0x8000; for (let i = 0; i < u8.length; i += chunk) s += String.fromCharCode.apply(null, u8.subarray(i, i + chunk)); return btoa(s); };

  // ----------------------------------------------------------- awareness ----
  function useAwareness() {
    const [, force] = useState(0);
    useEffect(() => { if (!aw) return; const on = () => force((v) => v + 1); aw.on('change', on); return () => aw.off('change', on); }, []);
    return aw;
  }
  const peerStates = () => { const out = []; if (aw) aw.getStates().forEach((s, cid) => { if (cid !== aw.clientID && s && s.user) out.push({ cid, ...s }); }); return out; };
  // throttle cursor → one publish per rAF
  let pendingCur = null;
  const fileApi = {}; // save/saveAs/open — Topbar registers, apps bind keys
  const flushCur = () => { if (!pendingCur || !aw) return; const p = (aw.getLocalState() || {}).presence || {}; aw.setLocalStateField('presence', { ...p, cursor: pendingCur }); pendingCur = null; };
  const queueCur = (c) => { const first = pendingCur == null; pendingCur = c; if (first) requestAnimationFrame(flushCur); };
  const setPresence = (patch) => { if (!aw) return; const p = (aw.getLocalState() || {}).presence || {}; aw.setLocalStateField('presence', { ...p, ...patch }); };
  // Follow-mode plumbing: every client publishes its viewport (when not
  // following); a follower applies the followed peer's published viewport.
  const publishViewport = (vp) => setPresence({ viewport: vp });
  function useFollowViewport(follow, apply) {
    useEffect(() => {
      if (!follow || !aw) return;
      // 'agent:*' ids are handled by useFollowAgent — this hook follows humans.
      if (String(follow).indexOf('agent:') === 0) return;
      const on = () => {
        let vp = null;
        aw.getStates().forEach((s) => { if (s && s.user && s.user.id === follow && s.presence && s.presence.viewport) vp = s.presence.viewport; });
        if (vp) apply(vp);
      };
      aw.on('change', on); on(); return () => aw.off('change', on);
    }, [follow]);
  }
  // Follow an AGENT: agents are not awareness peers with a published viewport —
  // their cursor/targets live in the `agents` field (world coords). A follower
  // watches the merged agents view and, on every settled command, gets a focus
  // event to drive its OWN viewport (each app decides how to frame it).
  //
  // Follow PERSISTS. Agents idle between commands (and the presence TTL sweeps
  // fast), so an idle timeout would drop follow exactly when the user is calmly
  // watching. There is NO auto-drop: following continues until the USER turns it
  // off (setFollow(null)) or breaks it with a manual pan/zoom (the app calls
  // breakFollow on gestures). `opts.onLost` is retained for back-compat but is
  // never fired on idle — presence gaps are normal, not "lost".
  function useFollowAgent(follow, onFocus, opts) {
    useEffect(() => {
      if (!follow || String(follow).indexOf('agent:') !== 0) return;
      const id = String(follow).slice(6);
      let lastTs = 0;
      const scan = () => {
        const g = mergedAgents().get(id);
        if (!g) return; // absent right now — just wait; follow holds through gaps
        if ((g.ts || 0) <= lastTs) return;
        lastTs = g.ts || 0;
        try { onFocus({ id, name: g.name, color: g.color, point: g.cursor || null, ids: g.targets || [], busy: !!g.busy, ts: g.ts }); } catch (_) {}
      };
      agentListeners.add(scan);
      if (aw) aw.on('change', scan);
      scan();
      return () => { agentListeners.delete(scan); if (aw) aw.off('change', scan); };
    }, [follow]);
  }
  // Persist the followed agent across reloads. The app writes the stored key on
  // every follow change (setStoredFollow); on boot `useRestoreFollow` re-engages
  // it the moment that agent shows up in the merged presence view. Combined with
  // the removed idle-drop, follow now survives a page reload and holds until the
  // user manually turns it off (which clears the key).
  const FOLLOW_KEY = 'ckit:followAgent';
  // Persistence store: the widget runs in a srcdoc sandbox whose origin is
  // OPAQUE ("null"), so localStorage is unavailable/ephemeral there — it does
  // NOT survive the iframe reload, which silently dropped follow-through-reload.
  // Persist via host.kv (item-scoped, survives reload) with localStorage kept as
  // a best-effort fallback. host.kv.get is async, so we prime a cache on boot
  // and re-read it in the restore scan once it lands.
  const hostKv = () => (window.host && window.host.kv) || null;
  let storedFollowCache = null;
  const getStoredFollow = () => {
    if (storedFollowCache) return storedFollowCache;
    try { return localStorage.getItem(FOLLOW_KEY) || null; } catch (_) { return null; }
  };
  const setStoredFollow = (followId) => {
    // Only agent follows persist (human follow is viewport-driven + transient).
    const val = (followId && String(followId).indexOf('agent:') === 0) ? String(followId).slice(6) : null;
    storedFollowCache = val;
    const kv = hostKv();
    try { if (kv) { if (val) kv.set(FOLLOW_KEY, val); else kv.set(FOLLOW_KEY, ''); } } catch (_) {}
    try { if (val) localStorage.setItem(FOLLOW_KEY, val); else localStorage.removeItem(FOLLOW_KEY); } catch (_) {}
  };
  // Prime the cache from host.kv on boot; when it lands, poke the agent
  // listeners so a pending useRestoreFollow re-checks with the loaded value.
  //
  // TIMING (the reload-reset bug): a bare kv.get at module load races the
  // host bridge — the sdk posts the rpc immediately, and if the host's
  // message listener isn't attached yet the frame is simply LOST and the
  // promise NEVER settles (no retry, no timeout). The srcdoc sandbox's
  // origin is opaque, so the localStorage fallback is dead too — net
  // effect: writes worked, the boot read silently never returned, and
  // follow "reset" on every reload. Gate the read on host.ready(), which
  // self-heals (it re-pings until the host answers) — once it resolves,
  // the bridge is provably attached and kv.get settles.
  (function primeStoredFollow() {
    const read = () => {
      if (storedFollowCache) return;
      const kv = hostKv();
      if (!kv) return;
      try {
        Promise.resolve(kv.get(FOLLOW_KEY)).then((v) => {
          if (typeof v === 'string' && v) { storedFollowCache = v; agentListeners.forEach((fn) => { try { fn(); } catch (_) {} }); }
        }).catch(() => {});
      } catch (_) {}
    };
    const arm = () => {
      const h = window.host;
      if (!h) return false;
      if (typeof h.ready === 'function') {
        try { Promise.resolve(h.ready()).then(read, read); } catch (_) { read(); }
      } else {
        read();
      }
      return true;
    };
    if (arm()) return;
    // The sdk script can load after this module — poll briefly for it.
    let tries = 0;
    const iv = setInterval(() => {
      tries += 1;
      if (arm() || tries > 40) clearInterval(iv);
    }, 250);
  })();
  // Re-engage a stored agent-follow once that agent is present. `follow` is the
  // app's current follow state, `setFollow` its setter. Runs while follow is OFF
  // and a stored id exists; stops as soon as it re-engages (or the user follows
  // someone else). Never fights a user who has since turned follow off manually
  // (that path clears the key via setStoredFollow(null) → nothing to restore).
  function useRestoreFollow(follow, setFollow) {
    useEffect(() => {
      if (follow) return; // already following something — nothing to restore
      let done = false;
      // Re-read the stored id INSIDE the scan (not once up front): host.kv loads
      // async, so the value may only become available a few frames after mount.
      const tryRestore = () => {
        if (done || follow) return;
        const want = getStoredFollow();
        if (!want) return;
        if (mergedAgents().has(want)) { done = true; try { setFollow('agent:' + want); } catch (_) {} }
      };
      agentListeners.add(tryRestore);
      if (aw) aw.on('change', tryRestore);
      tryRestore();
      return () => { agentListeners.delete(tryRestore); if (aw) aw.off('change', tryRestore); };
    }, [follow]);
  }

  // ----------------------------------------------------- shared doc state ----
  const meta = ydoc.getMap('meta');        // { name } — the file name
  const yThreads = ydoc.getMap('cthreads'); // comment pins
  const yMsgs = ydoc.getMap('cmsgs');       // comment replies
  // Poll votes, keyed '<threadId>:<userId>' — each voter writes ONLY their
  // own key, so concurrent votes never clobber each other (unlike updating
  // a votes object on the thread record, which would be last-writer-wins).
  const cvotes = ydoc.getMap('cvotes');

  // ---------------------------------------------------- [RAIL] comments in Chat ----
  // THE STORE SWITCH (TEAM-CHAT unit E0, 2026-12-15). An editor's comments live in the document's two maps above.
  // A project's discussion in Chat is where they belong: a reader can then comment (nothing is written into a
  // read-only room), a comment can be answered from Chat, and a link can point at the place it is about. The app
  // decides, per app: only one that passes `cfg.discussion` (with the rails module it loaded itself, since the kit
  // imports nothing) takes part. For every other app `disc` is null and NOTHING below this line differs from the
  // kit before the switch: `cthreads` and `cmsgs` ARE the document's maps, `Comments` is the old component, and
  // `host.discussion` is never called. The kit-switch test beside the tests of the rail holds that.
  //
  // With the switch on, the kit asks the host once (`connectRail`). While the project's comments are in the file
  // the fronts below hand every call to the document's maps. Once the host says they are in Chat, the same fronts
  // answer from the rail's store, in the old record shape, so code that only reads `kit.cthreads` keeps working.
  // A failure to ask is "in the file": a document's comments are never hidden because a call failed.
  const disc = cfg.discussion && typeof cfg.discussion === 'object' && cfg.discussion.rails ? cfg.discussion : null;
  const railState = { rail: null, store: null, unsub: null, fronts: new Set(), modeSubs: new Set() };
  const railOn = () => !!railState.store;
  const railFire = () => { railState.fronts.forEach((fn) => { try { fn(); } catch (_) {} }); };
  const railNodeId = (place) => { try { return (disc && typeof disc.nodeIdOf === 'function' && disc.nodeIdOf(place)) || null; } catch (_) { return null; } };
  const railPlaceOf = (rec) => { try { const w = disc && typeof disc.placeOf === 'function' ? disc.placeOf(rec) : null; return w && typeof w.grp === 'string' && typeof w.place === 'string' ? w : null; } catch (_) { return null; } };
  const railRecord = (r) => (r ? { ...r, nodeId: railNodeId(r.place), ox: 0, oy: 0 } : undefined);
  // The document says its comments were moved (`meta.movedTo`, written by the move): with the switch on, nothing
  // writes a comment into the document any more, whatever the host answered to this window.
  const fileFrozen = () => { try { return !!(disc && disc.rails.movedMark(meta)); } catch (_) { return false; } };
  const frozenSay = () => { try { toast(disc.rails.say(railState.rail && railState.rail.texts, 'rail.frozen')); } catch (_) {} };
  const railRefused = (a) => { if (a && a.ok === false) { try { toast(disc.rails.chat.refusalText(railState.rail && railState.rail.texts, a), { tone: 'error' }); } catch (_) {} } return a; };
  function mapFront(ymap, chat) {
    const fns = new Set();
    ymap.observe((...args) => { if (!railOn()) fns.forEach((fn) => { try { fn(...args); } catch (_) {} }); });
    railState.fronts.add(() => fns.forEach((fn) => { try { fn(); } catch (_) {} }));
    return {
      file: ymap,
      get: (k) => (railOn() ? chat.get(k) : ymap.get(k)),
      has: (k) => (railOn() ? chat.get(k) !== undefined : ymap.has(k)),
      forEach: (fn) => { if (railOn()) chat.list().forEach((v) => fn(v, v.id)); else ymap.forEach(fn); },
      set: (k, v) => { if (railOn()) chat.set(k, v); else if (fileFrozen()) frozenSay(); else ymap.set(k, v); },
      delete: (k) => { if (railOn()) chat.remove(k); else if (fileFrozen()) frozenSay(); else ymap.delete(k); },
      get size() { return railOn() ? chat.list().length : ymap.size; },
      observe: (fn) => { fns.add(fn); },
      unobserve: (fn) => { fns.delete(fn); },
      toJSON: () => { if (!railOn()) return ymap.toJSON(); const out = {}; chat.list().forEach((v) => { out[v.id] = v; }); return out; },
    };
  }
  const cthreads = disc ? mapFront(yThreads, {
    get: (k) => railRecord(railState.store.get(k) || undefined),
    list: () => railState.store.threads().filter((r) => !r.draft).map(railRecord),
    // The only write a thread record takes in Chat is a new place (an app re-anchoring its own pin).
    set: (k, v) => { const cur = railState.store.get(k); const w = railPlaceOf(v); if (cur && w && w.place !== cur.place && w.grp === cur.grp) railState.store.setPlace(cur.id, w.place).then(railRefused); },
    remove: (k) => { railState.store.remove(k).then(railRefused); },
  }) : yThreads;
  const cmsgs = disc ? mapFront(yMsgs, {
    get: (k) => { for (const r of railState.store.threads()) { const m = railState.store.msgs(r.id).find((x) => x.id === k); if (m) return m; } return undefined; },
    list: () => { const out = []; railState.store.threads().forEach((r) => { if (!r.draft) out.push(...railState.store.msgs(r.id)); }); return out; },
    set: () => {},
    remove: () => {},
  }) : yMsgs;
  // THIS DOCUMENT still holds comments nobody moved (r2, review F4): a comment with words in the document's own maps.
  const fileHasComments = () => { let any = false; yMsgs.forEach((m) => { if (!any && m && typeof m.threadId === 'string' && typeof m.text === 'string' && m.text.trim() && yThreads.has(m.threadId)) any = true; }); return any; };
  const railReady = disc ? (async () => {
    const R = disc.rails;
    const rail = await R.connectRail(typeof window !== 'undefined' ? window.host : null, disc.store ? { store: disc.store } : undefined);
    railState.rail = rail;
    let first = true;
    // The PROJECT's home is the host's; whether THIS document reads Chat is one more rule (review F4): a project can
    // hold two documents of one app, and after one of them moved, the other's own comments are still in its file.
    // It reads Chat when it carries the mark of a move, or when it has no comment of its own to lose.
    const apply = () => {
      const want = rail.home === 'chat' && (fileFrozen() || !fileHasComments());
      const changed = want !== !!railState.store;
      if (want && !railState.store) {
        let groups = 'all';
        try { if (typeof disc.groups === 'function') groups = disc.groups(); } catch (_) { groups = 'all'; }
        railState.store = R.railStore(rail.source, { groups, ...(typeof disc.keep === 'function' ? { keep: disc.keep } : {}) });
        railState.unsub = railState.store.subscribe(railFire);
      } else if (!want && railState.store) {
        try { railState.unsub && railState.unsub(); railState.store.destroy(); } catch (_) {}
        railState.store = null; railState.unsub = null;
      }
      if (!changed && !first) return;
      first = false;
      railFire();
      railState.modeSubs.forEach((fn) => { try { fn(); } catch (_) {} });
    };
    rail.onHome(apply);
    apply();
    // Another window moved the comments: the mark arrives with the document, and the host is asked again. A
    // document that syncs in later can bring comments of its own, or the mark: the rule above is read again.
    meta.observe(() => { if (rail.home !== 'chat' && fileFrozen()) rail.refresh(); else apply(); });
    yThreads.observe(() => { if (rail.home === 'chat') apply(); });
    yMsgs.observe(() => { if (rail.home === 'chat') apply(); });
    return rail;
  })().catch((e) => { console.warn('[ckit] the discussion could not be asked; comments stay in the document:', e && e.message); return null; }) : null;

  // --- Document mode (document-centric: auto-save + batched checkpoints) ---
  // The room itself is the continuous auto-save (collab pod → collab_room_docs).
  // On TOP of that, when this widget IS a saved document, the owner writes a
  // debounced CHECKPOINT (a content_versions snapshot) — NOT one per edit.
  // tok.roomId is "<scope>:<scopeId>"; for the room scope the scopeId is itself
  // "<contentId>:<CODE>" (e.g. "room:<folderId>:MAIN"). Recover the content id
  // the room persists to by stripping BOTH the scope prefix AND the trailing
  // room code — otherwise documents.info("room:<id>") never resolves and the
  // instance never enters document mode (no checkpoints; every Save re-CREATEs).
  const _rid = String(tok.roomId || '').replace(/^(room|workspace|item):/, '');
  const roomContentId = _rid.includes(':') ? _rid.slice(0, _rid.lastIndexOf(':')) : _rid;
  // The room CODE under the content id. A canonical `MAIN` room IS the saved
  // document; any OTHER code is a FRESH per-instance scratch room (the bridge
  // mints a unique code for a just-added widget instance — featured/search
  // "add app", catalog drop, etc.). A scratch instance must NOT adopt or
  // cold-start-seed from `roomContentId`'s document, even when that id happens
  // to be a published, content-bearing document someone added as an app:
  // added apps open EMPTY and load any demo content themselves (app-level).
  const roomCode = _rid.includes(':') ? _rid.slice(_rid.lastIndexOf(':') + 1) : 'MAIN';
  const isScratchRoom = !!roomCode && roomCode !== 'MAIN';
  let docInfo = null;
  let saveState = 'idle'; const saveListeners = new Set();
  /* The header shows NO save chip (see the note where it used to render), so
     a failed write has to speak for itself. Toast on the transition INTO
     error only - the retry timer flips through error repeatedly and nobody
     needs that once every 45 seconds. */
  let warnedSaveFail = false;
  const setSaveState = (s) => {
    saveState = s;
    if (s === 'error' && !warnedSaveFail) {
      warnedSaveFail = true;
      try { toast('Could not save to your files, retrying. Your collaborators already have these changes.', { tone: 'error' }); } catch (_) {}
    }
    if (s === 'saved') warnedSaveFail = false;
    saveListeners.forEach((fn) => { try { fn(s); } catch (_) {} });
  };
  // Has THIS session ever completed a room sync? A tab whose provider never
  // connected (dead /collab route, funnel outage, WS blocked) boots an ISLAND:
  // an empty local doc that looks like the real document. Any checkpoint from
  // an island would OVERWRITE the saved file + version history with island
  // content (near-miss observed 2026-07-25: dead ingress route → every /w/
  // tab an island; a 90s auto-checkpoint would have buried the real body).
  // `everSynced` gates all checkpoint writes — see shouldDeferCheckpoint.
  const gate = createSyncGate(provider, { stallMs: cfg.stallMs });
  const everSyncedNow = () => gate.everSynced;
  // S-727 / S-729: a room that refused this document (close 4413) stops the provider; the copy here stays. The
  // message is sticky: the connection indicator would otherwise read as "will sync later", which is no longer true.
  if (provider) stopOnRoomRefusal(provider, () => toast(ROOM_REFUSED_TEXT, { tone: 'error', sticky: true }));
  // NEVER resolves on a timer — see createSyncGate. Callers that must not act on
  // island state (cold-seed, blank-on-boot, first editor bind) await this.
  const waitSynced = () => gate.whenSynced();
  // The DOCUMENT this room persists to. Normally the room content id; when a
  // plain widget instance is first saved (doSave creates a document), the new
  // id is adopted here so version history and checkpoints attach to it —
  // previously they kept pointing at the never-saved room id (empty history).
  let savedDocId = roomContentId;
  // Pending debounced-checkpoint timer (kit scope so a manual Save can cancel a
  // queued auto-checkpoint and reset the dirty clock). `markSaved` is the single
  // "we are now in sync" transition — clears the timer + flips the indicator.
  let checkpointTimer = null;
  // The debounced checkpoint, hoisted so ⌘S (and anything else that wants to
  // stop waiting) can run it NOW instead of sitting out the 90s debounce.
  let checkpointNow = null;
  const markSaved = () => { if (checkpointTimer) { clearTimeout(checkpointTimer); checkpointTimer = null; } setSaveState('saved'); };

  // Owner-only debounced checkpoint scheduler (avoids every peer
  // checkpointing). Installed for existing documents at init, and lazily the
  // moment a fresh instance becomes a document via Save.
  let checkpointingInstalled = false;
  function installCheckpointing() {
    if (checkpointingInstalled) return;
    checkpointingInstalled = true;
    const D = window.host && window.host.documents;
    if (!D || !D.save) return;
    const checkpoint = async () => {
      checkpointTimer = null;
      if (!docInfo || !docInfo.isDocument) { setSaveState('idle'); return; } // identity was reset
      if (saveState !== 'dirty') return; // nothing changed since the last save
      // ISLAND GUARD (see shouldDeferCheckpoint): never checkpoint a doc this
      // session has not synced — stay dirty and retry, so a late reconnect
      // (provider auto-retries) checkpoints the REAL merged doc instead of
      // burying it under island content.
      if (shouldDeferCheckpoint(!!provider, everSyncedNow())) {
        checkpointTimer = setTimeout(() => { checkpoint(); }, 45000);
        return;
      }
      setSaveState('saving');
      try {
        await D.save({ docId: savedDocId, snapshot: (dropPendingOverBudget(ydoc), cfg.projectSnapshot()), yjsState: u8ToB64(Y.encodeStateAsUpdate(ydoc)), yjsStateVector: u8ToB64(Y.encodeStateVector(ydoc)), name: (meta.get('name') || cfg.defaultName), mime: cfg.mime });
        setSaveState('saved');
      } catch (_) {
        setSaveState('error');
        // The error banner says "retrying automatically" — honor it. Without
        // this, a transient 5xx window leaves the error chip up forever: the
        // scheduler only re-fires on the NEXT observed edit, so an idle tab
        // never recovers. The changes are still unsaved (that's what failed),
        // so flip back to dirty and retry on a timer.
        checkpointTimer = setTimeout(() => { setSaveState('dirty'); checkpoint(); }, 45000);
      }
    };
    checkpointNow = checkpoint;
    const schedule = () => { setSaveState('dirty'); if (checkpointTimer) clearTimeout(checkpointTimer); checkpointTimer = setTimeout(checkpoint, 90000); };
    // DEEP observe: text edits inside an XmlFragment (docs) and per-field
    // patches in nested node maps (vector) never fire a shallow observer.
    [...cfg.observeTargets, meta, yThreads, yMsgs, cvotes].forEach((m) => (m.observeDeep ? m.observeDeep(schedule) : m.observe(schedule)));
    window.addEventListener('beforeunload', () => { if (checkpointTimer && saveState === 'dirty') { clearTimeout(checkpointTimer); checkpoint(); } });
  }

  // Window-chrome TITLE sync: publish the document name to the HOST whenever
  // it changes (opening adopts a name via doc sync, Save names it, a rename
  // edits it, New clears it) so the host window stops showing the widget's
  // catalog name ("Vector Design") over an open "Seed Deck". Deduped — the
  // meta observer fires for every meta key, not just the name. Best-effort:
  // hosts without the op reject and the push is ignored.
  let lastPushedTitle;
  function pushHostTitle() {
    try {
      const H = window.host;
      if (!H || !H.workspace || typeof H.workspace.setTitle !== 'function') return;
      const name = (meta.get('name') || '').trim() || null;
      if (name === lastPushedTitle) return;
      lastPushedTitle = name;
      const p = H.workspace.setTitle(name);
      if (p && p.catch) p.catch(() => {});
    } catch (_) {}
  }
  try { meta.observe(() => pushHostTitle()); } catch (_) {}
  setTimeout(pushHostTitle, 0);

  const notifyOpened = () => {
    if (!cfg.onDocumentOpened) return;
    try { cfg.onDocumentOpened({ id: savedDocId, name: (meta.get('name') || '').trim() }); } catch (_) {}
  };

  // --------------------------------------------------------------- toast ----
  // A transient message every kit app can show. Apps run inside the HOST
  // chrome, which hides their own status line — so a failed print / export /
  // download had nowhere to report and read as "the button does nothing".
  // Mounted straight on <body> rather than through the app's render tree, so
  // it works the same in every app and in whatever dialog is open. `tone:
  // 'error'` holds longer, because a failure is worth reading twice.
  let toastEl = null;
  let toastTimer = null;
  function toast(message, opts) {
    const text = String(message == null ? '' : message).trim();
    if (!text) return;
    const error = !!(opts && opts.tone === 'error');
    try {
      if (!toastEl || !toastEl.isConnected) {
        toastEl = document.createElement('div');
        toastEl.className = 'ck-toast';
        // Announced, never focus-stealing: the message is incidental to
        // whatever the user just did.
        toastEl.setAttribute('role', 'status');
        toastEl.setAttribute('aria-live', 'polite');
        document.body.appendChild(toastEl);
      }
      toastEl.textContent = text;
      toastEl.dataset.tone = error ? 'error' : 'info';
      // Re-trigger the transition even when the previous message is still up.
      toastEl.classList.remove('ck-toast-on');
      void toastEl.offsetWidth;
      toastEl.classList.add('ck-toast-on');
      if (toastTimer) clearTimeout(toastTimer);
      toastTimer = null;
      if (opts && opts.sticky) return; // stays until the next message replaces it
      toastTimer = setTimeout(() => {
        toastTimer = null;
        if (toastEl) toastEl.classList.remove('ck-toast-on');
      }, error ? 6000 : 3500);
    } catch (_) { /* a message is never worth throwing over */ }
  }

  // ------------------------------------------------------ version history ----
  // Agent-facing version API (getHistory / getVersion / checkpoint). READ ops
  // work for anyone who can open the doc; `checkpoint` writes a NAMED version
  // of the CURRENT state (owner or write-granted collaborator — the route
  // gates it). RESTORE is deliberately NOT here: it is owner-only chrome, never
  // an agent action. All three no-op with a clear error until the project has
  // been saved once (no docId to address).
  const versions = {
    saved: () => !!(docInfo && docInfo.isDocument),
    /** Version history newest-first: { version, label, command, size, editedByName, createdAt }. */
    history: async () => {
      const D = window.host && window.host.documents;
      if (!D || !D.revisions) throw new Error('history unavailable');
      if (!versions.saved()) return [];
      return (await D.revisions(savedDocId)) || [];
    },
    /** One past version's snapshot body — for diffing / previewing an edit. */
    getVersion: async (version) => {
      const D = window.host && window.host.documents;
      if (!D || !D.getRevision) throw new Error('getVersion unavailable');
      if (!versions.saved()) throw new Error('save the project first — no version history yet');
      return await D.getRevision(savedDocId, version);
    },
    /** Write a NAMED checkpoint of the current state. Returns { version }. */
    checkpoint: async (label) => {
      const D = window.host && window.host.documents;
      if (!D || !D.save) throw new Error('checkpoint unavailable');
      if (!versions.saved()) throw new Error('save the project first before checkpointing');
      // ISLAND GUARD (see shouldDeferCheckpoint): an agent checkpointing a
      // never-synced doc would overwrite the real file with island content.
      if (shouldDeferCheckpoint(!!provider, everSyncedNow())) {
        throw new Error('document is not synced with the collab room yet — retry once the connection is up (checkpointing now could overwrite the saved document)');
      }
      const name = String(label || '').trim();
      if (!name) throw new Error('a checkpoint label is required');
      await D.save({
        docId: savedDocId,
        snapshot: (dropPendingOverBudget(ydoc), cfg.projectSnapshot()),
        yjsState: u8ToB64(Y.encodeStateAsUpdate(ydoc)),
        yjsStateVector: u8ToB64(Y.encodeStateVector(ydoc)),
        name: (meta.get('name') || cfg.defaultName),
        mime: cfg.mime,
        label: name.slice(0, 200),
      });
      if (typeof markSaved === 'function') { try { markSaved(); } catch (_) {} }
      const revs = await versions.history();
      return { ok: true, label: name, version: revs && revs.length ? revs[0].version : null };
    },
    /** Rename a checkpoint's label (null/empty clears it). Metadata only —
     *  the snapshot body is untouched. Owner or write grant (route-gated). */
    rename: async (version, label) => {
      const D = window.host && window.host.documents;
      if (!D || !D.renameRevision) throw new Error('rename unavailable');
      if (!versions.saved()) throw new Error('save the project first — no version history yet');
      const v = Number(version);
      if (!Number.isInteger(v) || v < 1) throw new Error('version must be a positive integer');
      return await D.renameRevision(savedDocId, v, label == null ? null : String(label));
    },
  };

  /** Open a document INTO this instance by content id (Open…, recents). */
  async function openDocById(id, name) {
    if (!id) return;
    const C = window.host && window.host.content;
    const D = window.host && window.host.documents;
    let info = null, text = null;
    try { if (D && D.info) info = await D.info(id); } catch (_) {}
    // A real DOCUMENT has its own collab room (<id>:MAIN). When the host widget
    // binds its room to the document (cfg.onLinkDocument), opening = re-pointing
    // the widget at that room (it reloads into it) so EVERYONE who opens this
    // document collaborates live — the collab doc is defined by the document,
    // not the widget instance. (A plain library file has no room → fall through
    // to an in-place import below.)
    // Bind to the PROJECT room base (info.openId = the project FOLDER for a
    // picked doc child / the folder itself), NOT the picked id — else a picked
    // `*.video` child would open its own empty room (ADR-0022).
    // A FOREIGN FORMAT THIS APP IMPORTS (cfg.importMimes) is handled FIRST,
    // ahead of every branch below. `isDocument` is decided by the MIME being a
    // registered document format — and a .docx IS one — so a Word file took
    // the `onLinkDocument` path here: the instance was re-pointed and renamed
    // after a file it never loaded, and the open document was lost. Importing
    // is the only thing "open a .docx" can honestly mean in a markdown app.
    if (cfg.onOpenFile && Array.isArray(cfg.importMimes) && info && info.mime
        && cfg.importMimes.includes(info.mime) && info.mime !== cfg.mime) {
      await cfg.onOpenFile({ id, mime: info.mime, name: info.name || name || '', text: null });
      return;
    }
    if (info && info.isDocument && cfg.onLinkDocument) {
      // Bind host.content to the project folder BEFORE the reload so the
      // re-pointed instance reads/writes shared media (ADR-0022). initDocumentMode
      // re-binds post-reload too; this is the immediate, pre-reload guarantee.
      //
      // [KIT-BIND] (2026-11-19, the dead-window hunt; ADR69-P6's builder found it beside REDA's own) A BIND THAT FAILS STOPS THE
      // OPEN. This swallowed the error and re-pointed the window anyway, so a refused or failed bind (a 403, a 503, offline) left
      // the canvas item naming the OLD project while the window reloaded into the NEW document's room: on reopen that window
      // showed "the room points at the files of another project". Now the open throws, nothing is re-pointed, and the window
      // stays on the project it holds; every caller (File, Open; Recent; the apps' own lists) catches and says the open failed.
      if (D && D.bind) {
        try { await D.bind(info.openId || id); }
        catch (e) { const err = new Error('could not open that document here: ' + String((e && e.message) || e || 'the workspace refused the move') + '. This window still holds its own document'); err.code = (e && e.code) || 'Doc:BindFailed'; throw err; }
      }
      cfg.onLinkDocument(info.openId || id, name); return;
    }
    // A picked row that is NOT a document and NOT something this app reads as
    // TEXT is a foreign FILE — a .docx, an image, a pdf. Reading it as text
    // and restoring it destroys the open document: the snapshot is binary
    // garbage, yet the title and the saved-document IDENTITY are adopted, so
    // the work that was open is stranded under a file that cannot hold it.
    // Hand it to the app to import (that is what `onOpenFile` is for) and
    // change NOTHING here; with no importer, refuse and say so.
    const foreign = info && !info.isDocument && info.mime
      && !/^text\//i.test(info.mime) && info.mime !== cfg.mime;
    if (foreign) {
      if (cfg.onOpenFile) {
        await cfg.onOpenFile({ id, mime: info.mime, name: info.name || name || '', text: null });
        return;
      }
      throw new Error('this app cannot open that kind of file');
    }
    // Resolve the body. A SAVED DOCUMENT (Save / recents) → its latest revision
    // snapshot (the SAME path version-history restore uses — proven). A plain
    // picked LIBRARY file → content.read (grant-gated; the pick just granted
    // it). NOT content.get — that only sees THIS widget's per-instance store,
    // so a user-library id 404s there (the "Open does nothing" bug).
    if (info && info.isDocument && D && D.revisions && D.getRevision) {
      try {
        const revs = await D.revisions(id);
        if (revs && revs.length) { const rev = await D.getRevision(id, revs[0].version); text = rev && rev.snapshot; }
      } catch (_) {}
    }
    if (text == null && C) {
      let blob = null;
      if (C.read) { try { blob = await C.read(id); } catch (_) {} }
      if (!blob && C.get) { try { blob = await C.get(id); } catch (_) {} }
      if (blob) text = await blob.text();
    }
    if (text == null) throw new Error('could not read the file');
    cfg.restoreSnapshot((cfg.parseSnapshot || JSON.parse)(text));
    if (name) meta.set('name', String(name).replace(/\.[a-z0-9]+$/i, ''));
    // adopt the opened document's identity — history + checkpoints follow
    savedDocId = id;
    docInfo = info;
    try { if (!docInfo && D && D.info) docInfo = await D.info(id); } catch (_) {}
    if (docInfo && canCheckpoint(docInfo)) installCheckpointing();
    setSaveState('saved');
    notifyOpened();
  }

  /**
   * TEXT of any content the viewer can access, for the `onOpenFile` hand-off.
   *
   * `documents.read` FIRST and deliberately: it is the only one with viewer
   * breadth. `content.get` reads this INSTANCE'S own store, `content.read`
   * needs a `content.pick` grant and `content.signedUrl` resolves only inside
   * the instance's project scope — none of which hold for a file opened
   * through the OS file handler or a `/w/<id>` link, so an app that reached
   * for one of those got null and silently imported nothing.
   */
  async function readOpenedFileText(id) {
    const H = window.host || {};
    try {
      const d = await H.documents?.read(id);
      if (d && typeof d.data === 'string') {
        const bin = atob(d.data);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        return new TextDecoder('utf-8').decode(bytes);
      }
    } catch (_) {}
    for (const fn of [H.content && H.content.read, H.content && H.content.get]) {
      if (!fn) continue;
      try {
        const blob = await fn.call(H.content, id);
        if (blob && blob.text) return await blob.text();
      } catch (_) {}
    }
    try {
      const s = await H.content?.signedUrl(id);
      if (s && s.url) return await (await fetch(s.url)).text();
    } catch (_) {}
    return null;
  }

  /** Hand an opened plain FILE to the app to import, exactly once. */
  async function handOffOpenedFile(info) {
    if (!cfg.onOpenFile || !info || !info.mime) return;
    try {
      const text = await readOpenedFileText(roomContentId);
      await cfg.onOpenFile({
        id: roomContentId,
        mime: info.mime,
        name: info.name || '',
        // Pre-read so every app does not re-derive a read chain of its own —
        // getting that wrong is what made these opens fail silently.
        text,
      });
    } catch (_) { /* an import failure must not take the boot down */ }
  }

  /* [S-679] (2026-11-13) initDocumentMode RESOLVES ONLY AFTER THE ROOM HAS SYNCED, on every path.
     It used to return early, before any waitSynced(), for a scratch room (every app window not yet
     saved as a document), for a host without documents.info, and for an info lookup that threw.
     collab-boot's `ready` is this promise, and the apps read `ready` as "the room's stored state is
     here": the EDA app logged "synced, roomEmpty:true", reported collaboration live and opened its
     write gate over an EMPTY project 26 s before the stored 6-cell project arrived (measured on the
     local cluster), and an edit in that window replaced the stored project (one map key, last writer
     wins). Guitar Tuner seeded its rig, the starter template seeded its list and Stride / CRM merged
     local drafts over the same empty doc. The provider's 'synced' event fires on the server's sync
     step 2 (an empty room answers it too), so "synced" here means "the stored state is applied, or
     the server has said there is none". A room that never syncs leaves this pending, which is the
     sync gate's rule: a gate that stays shut is recoverable, a gate that lies is not. */
  async function initDocumentMode() {
    try { await enterDocumentMode(); } finally { await waitSynced(); }
  }

  async function enterDocumentMode() {
    docOpening = true; // [OPEN-NO-CONTRIB]
    try { return await enterDocumentModeRun(); } finally { docOpening = false; }
  }
  async function enterDocumentModeRun() {
    // [KIT-FILE-ROOM] (2026-11-26, lane PROJECT-CONVERTERS; ADR 0069 section 5c) The document is a FILE of a CASFS
    // project, opened by the app as the file room `file:<projectId>/<fileId>` and handed in (collab-boot `opts.room`).
    // None of the rows-era document mode applies: no documents.info, no bind, no cold seed from saved versions (the app
    // seeds from the file) and no documents.save checkpointing, which would write a saved version over the move's
    // pointer. The app checkpoints into the project (shared/casfs/file-rooms.js); `cfg.fileRoom` says how to save now
    // and reports the save state.
    if (cfg.fileRoom) {
      docInfo = { isDocument: true, owned: true, id: cfg.fileRoom.projectId || roomContentId, fileRoom: true };
      if (typeof cfg.fileRoom.onState === 'function') {
        try { cfg.fileRoom.onState((st) => { if (st === 'saved' || st === 'dirty' || st === 'saving' || st === 'error') setSaveState(st); }); } catch (_) {}
      }
      setSaveState('saved');
      notifyOpened();
      return;
    }
    const D = window.host && window.host.documents;
    if (!D || !D.info) return;
    // Fresh per-instance scratch room → a brand-new blank instance. Never enter
    // document mode against `roomContentId`: no bind, no name adoption, and
    // crucially no cold-start seed from its revisions. The instance becomes a
    // real document only on first Save (which rebinds it to a `<folder>:MAIN`
    // room of its own).
    if (isScratchRoom) return;
    try { docInfo = await D.info(roomContentId); } catch (_) { return; }
    // A row that is NOT a document is a plain FILE the app was opened on (an
    // .svg handed to a design app, say). There is no snapshot to cold-start
    // from, so the app booted into an empty scene and the file was silently
    // never read. Hand it to the app instead, once, and let it import.
    if (!docInfo || !docInfo.isDocument) {
      if (cfg.onOpenFile && docInfo && docInfo.mime) {
        try {
          await waitSynced();
          if (cfg.isEmpty()) await handOffOpenedFile(docInfo);
        } catch (_) { /* an import failure must not take the boot down */ }
      }
      return;
    }
    // Scope host.content to the PROJECT FOLDER (ADR-0022): the room base
    // `roomContentId` IS the project folder for a bound document. Binding here
    // covers every entry into the doc room — open-reload, share, AND a second
    // instance booting directly into it — so media (figures/images) stored in
    // the project folder resolves for everyone, not just the instance that saved.
    try { if (D.bind) await D.bind(roomContentId); } catch (_) {}
    if (docInfo.name && !(meta.get('name') || '').trim()) ydoc.transact(() => meta.set('name', docInfo.name), 'ckit'); // [OPEN-NO-CONTRIB]
    // Cold-start: if the room arrived empty, seed it from the latest revision.
    await waitSynced();
    if (cfg.isEmpty()) {
      let seeded = false;
      // applySnapshot === false: the app REFUSED the saved body (S-729 fix round, verify m3). Not seeded, and no
      // checkpointing, or the first keystroke would save over a body never opened. The app told the person.
      let seedRefused = false;
      try {
        const revs = await D.revisions(savedDocId);
        if (revs && revs.length) {
          const rev = await D.getRevision(savedDocId, revs[0].version);
          if (cfg.applySnapshot((cfg.parseSnapshot || JSON.parse)(rev.snapshot)) === false) seedRefused = true;
          else seeded = true;
        }
      } catch (_) {}
      if (seedRefused) { notifyOpened(); return; }
      // Nothing to cold-start FROM: the row is a plain FILE whose mime merely
      // happens to be a registered document format (an uploaded .md/.txt, an
      // OS file-handler open). `isDocument` is decided by the MIME, not by
      // whether anything was ever saved, so such a file lands HERE instead of
      // the import branch above — and without this hand-off it opened blank
      // and its bytes were never read at all.
      if (!seeded && cfg.isEmpty()) await handOffOpenedFile(docInfo);
    }
    // Once synced (and cold-seeded), the HOST'S name is the truth: a Save-as
    // copy's room was seeded from the source doc, so meta.name can still say
    // the SOURCE'S name (older saves — the route rewrites it now). Adopting on
    // open heals those copies instead of showing (and checkpoint-renaming the
    // folder back to) the original's name.
    if (docInfo.name && docInfo.name.trim() && docInfo.name.trim() !== (meta.get('name') || '').trim()) {
      ydoc.transact(() => meta.set('name', docInfo.name.trim()), 'ckit'); // [OPEN-NO-CONTRIB]
    }
    setSaveState('saved');
    if (canCheckpoint(docInfo)) installCheckpointing();
    notifyOpened();
  }

  // ------------------------------------------------------------ comments ----
  const meRef = () => ({ id: me.id, name: me.displayName, color: me.color, avatar: me.avatar });
  // `by` overrides the author (agent-dispatched comments attribute to the
  // AGENT, not the human whose tab runs the command — else an agent's comment
  // lands under the user's name in a shared doc).
  // `extra` rides additive fields onto the thread record: `nodeId` anchors the
  // thread to an app object (survives pin drags), `poll { options: [{ key,
  // label, variantId? }] }` turns the thread into a VOTE — tallies live in
  // cvotes (one key per voter), never on the record itself.
  const addThread = (x, y, by, extra) => {
    if (railOn()) { // [RAIL] `by` is not read: the host stamps the author. A draft until its first words are sent.
      const w = railPlaceOf({ x, y, ...(extra && typeof extra === 'object' ? extra : {}) });
      return w ? railState.store.begin({ grp: w.grp, place: w.place }) : null;
    }
    if (fileFrozen()) { frozenSay(); return null; }
    const id = genId('th'); ydoc.transact(() => cthreads.set(id, { id, x: Math.round(x), y: Math.round(y), resolved: false, by: by || meRef(), ts: Date.now(), ...(extra && typeof extra === 'object' ? extra : {}) })); return id; };
  // Vote on a poll thread: each voter writes ONLY their own cvotes key, so
  // concurrent votes merge cleanly. Voting the same option again retracts it.
  const votePoll = (threadId, optionKey) => {
    const k = threadId + ':' + me.id;
    const cur = cvotes.get(k);
    ydoc.transact(() => { if (cur && cur.key === optionKey) cvotes.delete(k); else cvotes.set(k, { key: optionKey, by: meRef(), ts: Date.now() }); });
  };
  const pollTallies = (threadId) => {
    const tal = {}; const mine = cvotes.get(threadId + ':' + me.id);
    cvotes.forEach((v, key) => { if (String(key).startsWith(threadId + ':') && v && v.key) tal[v.key] = (tal[v.key] || 0) + 1; });
    return { tallies: tal, mine: (mine && mine.key) || null };
  };
  const addMsg = (threadId, text, by) => { const t = (text || '').trim(); if (!t) return;
    if (railOn()) { const cid = disc.rails.chat.newClientId(); railState.store.say(threadId, t, { clientId: cid }).then(railRefused); return cid; } // [RAIL] `by` is not read
    if (fileFrozen()) { frozenSay(); return; }
    const id = genId('cm'); ydoc.transact(() => cmsgs.set(id, { id, threadId, by: by || meRef(), text: t, ts: Date.now(), reactions: {} })); return id; };
  const toggleResolve = (id) => { const t = cthreads.get(id);
    if (railOn()) { if (t) railState.store.setResolved(id, !t.resolved).then(railRefused); return; }
    if (fileFrozen()) { frozenSay(); return; }
    if (t) ydoc.transact(() => cthreads.set(id, { ...t, resolved: !t.resolved })); };
  const deleteThread = (id) => railOn() ? void railState.store.remove(id).then(railRefused) : fileFrozen() ? frozenSay() : ydoc.transact(() => { cthreads.delete(id); cmsgs.forEach((m, mid) => { if (m.threadId === id) cmsgs.delete(mid); }); });
  const toggleMsgReaction = (mid, emoji) => { if (railOn()) return; if (fileFrozen()) { frozenSay(); return; } const m = cmsgs.get(mid); if (!m) return; const r = { ...(m.reactions || {}) }; const set = new Set(r[emoji] || []); set.has(me.id) ? set.delete(me.id) : set.add(me.id); const arr = [...set]; if (arr.length) r[emoji] = arr; else delete r[emoji]; ydoc.transact(() => cmsgs.set(mid, { ...m, reactions: r })); };
  const threadMsgs = (id) => { if (railOn()) return railState.store.msgs(id); const out = []; cmsgs.forEach((m) => { if (m.threadId === id) out.push(m); }); return out.sort((a, b) => a.ts - b.ts); };
  const threadCount = (id) => { if (railOn()) { const r = railState.store.get(id); return r ? r.count : 0; } let n = 0; cmsgs.forEach((m) => { if (m.threadId === id) n++; }); return n; };
  const threadFirst = (id) => threadMsgs(id)[0] || null; // the opening comment

  // A thread's world position (anchored pins follow their node; else stored x/y).
  const threadWorld = (th) => {
    if (th && th.rail && disc && typeof disc.rectOf === 'function') { try { const r = disc.rectOf(th.place); if (r) return { x: r.x + r.w, y: r.y }; } catch (_) {} }
    if (th && th.nodeId && cfg.nodeRect) { try { const r = cfg.nodeRect(th.nodeId); if (r) return { x: r.x + r.w + (th.ox || 0), y: r.y + (th.oy || 0) }; } catch (_) {} }
    return { x: (th && th.x) || 0, y: (th && th.y) || 0 };
  };
  // Open a thread from anywhere (e.g. the topbar comments list): pan to its pin
  // (cfg.focusWorld) and tell the on-canvas Comments layer to pop it open.
  const commentOpeners = new Set();
  const openComment = (id) => {
    const th = cthreads.get(id); if (!th) return;
    if (cfg.focusWorld) { const w = threadWorld(th); try { cfg.focusWorld(w.x, w.y); } catch (_) {} }
    commentOpeners.forEach((fn) => { try { fn(id); } catch (_) {} });
  };
  /**
   * OPEN A NEW COMMENT AT A PLACE, FROM OUTSIDE THE LAYER (unit S, 2026-12-16). The only way to begin a comment
   * used to be a press on the stage with the comment tool armed. An app with a button of its own (Presenter's "New
   * comment" on the whole slide) could not open the box at a place it already knows; it armed placing and asked the
   * person to press, which is one step too many and cannot name a place that is not a point.
   *
   * `where` is `{ grp, place }` (the rail's form) or a thread record's fields `{ x, y, nodeId? }` (the kit's old
   * form; with the switch on it goes through the app's `placeOf`, as `addThread` does). Answers true when a box
   * opened (or the host is asking the person for the right to write), false when it could not: a place the app
   * cannot name, a place with no rectangle on screen now, a document whose comments were moved, or no mounted
   * `Comments` layer to open it in. While the comments are in the file a thread record is made at once, as a press
   * with the tool does; in Chat nothing is written until the first words are sent.
   */
  const draftOpeners = new Set();
  const openDraftAt = (where) => {
    if (!where || typeof where !== 'object') return false;
    const named = typeof where.grp === 'string' && typeof where.place === 'string';
    if (railOn()) {
      const w = named ? { grp: where.grp, place: where.place } : railPlaceOf(where);
      if (!w) return false;
      let any = false;
      draftOpeners.forEach((fn) => { try { if (fn(w) === true) any = true; } catch (_) {} });
      return any;
    }
    if (fileFrozen()) { frozenSay(); return false; }
    if (!commentOpeners.size) return false;
    const nodeId = named ? railNodeId(where.place) : (typeof where.nodeId === 'string' && where.nodeId ? where.nodeId : null);
    if (named && !nodeId) return false;
    const x = Number.isFinite(where.x) ? where.x : 0; const y = Number.isFinite(where.y) ? where.y : 0;
    if (!nodeId && !(Number.isFinite(where.x) && Number.isFinite(where.y))) return false;
    const id = addThread(x, y, undefined, nodeId ? { nodeId } : undefined);
    if (!id) return false;
    openComment(id);
    return true;
  };
  // The topbar's comment list is on for `cfg.commentsMenu: true`, or for a function that says so NOW (read at every
  // draw). The kit read the flag as a constant, so an app whose comments are not there yet (a board that is not in
  // Chat) could not take the empty list away and hid the button with a rule of its own.
  const commentsMenuOn = () => { const v = cfg.commentsMenu; if (typeof v === 'function') { try { return !!v(); } catch (_) { return false; } } return !!v; };
  // The place of a list row, for its chip: only an app on the rail names places (`cfg.discussion.chipOf`).
  const rowPlace = (t) => {
    if (!disc || typeof disc.chipOf !== 'function' || !t) return null;
    if (t.rail && typeof t.place === 'string') return t.place;
    const w = railPlaceOf(t);
    return w ? w.place : null;
  };
  /**
   * The chip of a row's place: the chat parts' own chip (the app's name of the place, drawn as text, with the
   * parts' states for a place that changed or is gone), not pressable here because the whole row is the press.
   */
  function RowChip({ place }) {
    const ref = useRef(null);
    useEffect(() => {
      const into = ref.current; if (!into) return undefined;
      try {
        const R = disc.rails;
        R.putRailsCss(document);
        into.replaceChildren(R.chat.placeChip(place, { chipOf: disc.chipOf, texts: railState.rail && railState.rail.texts, still: true }));
      } catch (_) {}
      return () => { try { into.replaceChildren(); } catch (_) {} };
    }, [place]);
    return html`<span class="rc cm-place" ref=${ref}></span>`;
  }

  /** @mention tokens in message text render tinted (purple + semibold). */
  const renderMentionText = (text) => {
    const parts = String(text || '').split(/(@\w+)/g);
    if (parts.length === 1) return text;
    return parts.map((p, i) => (p.startsWith('@') ? html`<span key=${i} class="mention-tok">${p}</span>` : p));
  };

  // [RAIL] THE MOVE, offered to the project's owner in the comments list while the comments are still in the file.
  // Only with the switch on, only when the host answered that there IS a discussion for this person here, and never
  // to a reader of the room (the mark is written into the document). The host asks the person itself and decides
  // who the owner is; this is only whether the entry is shown.
  let railMoving = false;
  const railSay = (key, values) => { try { return disc.rails.say(railState.rail && railState.rail.texts, key, values); } catch (_) { return ''; } };
  const railMoveOffered = () => {
    const rail = railState.rail;
    if (!disc || !rail || isReader || rail.home !== 'file' || !rail.owner || fileFrozen()) return false;
    const info = rail.info;
    return !!info && info.ok === true && info.why !== 'not_readable' && info.why !== 'no_session';
  };
  async function railMove() {
    const rail = railState.rail;
    if (!rail || railMoving) return;
    railMoving = true;
    try {
      const R = disc.rails;
      const a = await R.moveToChat({ source: rail.source, maps: { cthreads: yThreads, cmsgs: yMsgs, cvotes }, meta, ydoc, placeOf: railPlaceOf, by: me.id,
        onProgress: (done, total) => toast(railSay('rail.moving', { done, total })) });
      if (a.ok) {
        const left = (a.refused ? a.refused.length : 0) + (a.left ? a.left.length : 0);
        toast(railSay('rail.moved') + (left ? ' ' + R.sayCount(rail.texts, 'rail.moveLeft', left) : ''));
        await rail.refresh();
      } else if (a.code === 'moved_elsewhere') {
        toast(railSay('rail.moveOther'), { tone: 'error' });
        await rail.refresh();
      } else if (a.code !== 'dismissed') {
        toast(a.code === 'not_available' ? railSay('rail.moveFailed') : R.chat.refusalText(rail.texts, a), { tone: 'error' });
      }
    } catch (e) {
      console.warn('[ckit] the move failed:', e && e.message);
      toast(railSay('rail.moveFailed'), { tone: 'error' });
    } finally {
      railMoving = false;
      railFire();
    }
  }
  // [RAIL] THE ONCE-ONLY OFFER: this window was open while the comments moved and holds newer ones of its person.
  let railOffered = false;
  function railOfferNewer() {
    const rail = railState.rail;
    if (!rail || railOffered || rail.home !== 'chat' || !rail.mayWrite || !fileFrozen()) return;
    railOffered = true;
    const R = disc.rails;
    try { R.putRailsCss(document); } catch (_) {}
    const local = { get: (k) => { try { return window.localStorage.getItem(k); } catch (_) { throw new Error('no store'); } }, set: (k, v) => { try { window.localStorage.setItem(k, v); } catch (_) { throw new Error('no store'); } } };
    R.offerNewer({ source: rail.source, maps: { cthreads: yThreads, cmsgs: yMsgs, cvotes }, meta, meId: me.id, placeOf: railPlaceOf, store: disc.store || local,
      ask: (count) => (typeof disc.askNewer === 'function' ? disc.askNewer(count) : R.askNewer(document, rail.texts, count)) })
      .then((r) => { if (r && r.sent && railState.store) railState.store.reload(); })
      .catch(() => {});
  }
  if (railReady) railReady.then((rail) => { if (rail) { railState.modeSubs.add(railOfferNewer); railOfferNewer(); } });

  /**
   * [RAIL] The pins of a project whose comments are in Chat: the rail's pin layer (plain DOM, the chat parts'
   * thread in a popover), mounted into one element of this tree. The kit gives it what only the kit knows: the
   * transform of the stage, and through the app's `cfg.discussion` where a place is.
   */
  function RailComments({ active, onDone }) {
    const tf = cfg.useTransform();
    const tfRef = useRef(tf); tfRef.current = tf;
    const intoRef = useRef(null);
    const pinsRef = useRef(null);
    const doneRef = useRef(onDone); doneRef.current = onDone;
    const store = railState.store;
    useEffect(() => {
      if (!intoRef.current || !store) return undefined;
      const R = disc.rails;
      try { R.putRailsCss(document); } catch (_) {}
      const worldRect = (place) => { try { if (typeof disc.rectOf === 'function') return disc.rectOf(place); const nid = railNodeId(place); return nid && cfg.nodeRect ? cfg.nodeRect(nid) : null; } catch (_) { return null; } };
      const h = R.mountPins(intoRef.current, {
        rail: railState.rail, store,
        rectOf: (place) => { const r = worldRect(place); if (!r) return null; const t = tfRef.current; return { x: r.x * t[2] + t[0], y: r.y * t[2] + t[1], w: (r.w || 0) * t[2], h: (r.h || 0) * t[2] }; },
        placeAt: (pt) => { if (typeof disc.placeAt === 'function') return disc.placeAt(pt); const w = cfg.screenToWorld({ x: pt.clientX, y: pt.clientY }); return railPlaceOf({ x: w.x, y: w.y }); },
        chipOf: typeof disc.chipOf === 'function' ? disc.chipOf : () => ({ name: '', kind: 'place', state: 'found' }),
        onPlace: (place) => { try { if (typeof disc.onPlace === 'function') disc.onPlace(place); } catch (_) {} },
        ...(typeof disc.linkOf === 'function' ? { linkOf: disc.linkOf } : {}),
        ...(typeof disc.people === 'function' ? { people: disc.people } : {}),
        ...(cfg.clearBounds ? { bounds: () => cfg.clearBounds() } : {}),
      });
      pinsRef.current = h;
      const opener = (id) => h.open(id);
      commentOpeners.add(opener);
      const drafter = (w) => h.begin(w);
      draftOpeners.add(drafter);
      return () => { commentOpeners.delete(opener); draftOpeners.delete(drafter); pinsRef.current = null; h.destroy(); };
    }, [store]);
    useEffect(() => { if (pinsRef.current) pinsRef.current.setPlacing(!!active, () => { if (doneRef.current) doneRef.current(); }); }, [active, store]);
    useEffect(() => { if (pinsRef.current) pinsRef.current.layout(); });
    return html`<div class="ck-rail-layer" ref=${intoRef} style=${{ position: 'absolute', left: 0, top: 0, width: '100%', height: '100%', pointerEvents: 'none' }}></div>`;
  }
  /** [RAIL] Which of the two layers: follows the host's answer, and a later move, without a reload. */
  function SwitchedComments(props) {
    const [, tick] = useState(0);
    useEffect(() => { const on = () => tick((v) => v + 1); railState.modeSubs.add(on); return () => { railState.modeSubs.delete(on); }; }, []);
    return railOn() ? html`<${RailComments} ...${props} />` : html`<${FileComments} ...${props} />`;
  }

  /** Figma-style comments: pinned threads + replies + reactions + @mentions. */
  function FileComments({ active, onDone }) {
    const tf = cfg.useTransform();
    const [, force] = useState(0);
    const [open, setOpen] = useState(null);
    const [draft, setDraft] = useState('');
    const [showResolved, setShowResolved] = useState(false);
    const [mentions, setMentions] = useState(null);
    // @mention autocompletes from people ON THIS DOCUMENT (awareness peers)
    // merged with the persistence layer's editor history (offline
    // collaborators + MCP agents — host.notifications.candidates). Picked
    // mentions NOTIFY on send via host.notifications.mention (in-app + push;
    // agent targets land in that client's MCP inbox).
    const mentionCandsRef = useRef(null); // null | 'pending' | { users, agents }
    // Fetched on FIRST '@' (not at mount — the doc binding the candidates
    // route scopes to settles later); refresh the open popover on resolve.
    const ensureMentionCands = () => {
      if (mentionCandsRef.current) return;
      mentionCandsRef.current = 'pending';
      const settle = (c) => {
        mentionCandsRef.current = c && typeof c === 'object' ? c : { users: [], agents: [] };
        setMentions((p) => (p ? { ...p, items: mentionItems(p.q || ''), sel: 0 } : p));
      };
      try {
        if (window.host && window.host.notifications && window.host.notifications.candidates) {
          window.host.notifications.candidates().then(settle).catch(() => settle(null));
        } else settle(null);
      } catch (_) { settle(null); }
    };
    const mentionItems = (q) => {
      const seen = new Set(); const items = [];
      const add = (u) => { if (u && u.id && !seen.has(u.id)) { seen.add(u.id); if (!q || (u.name || '').toLowerCase().includes(q)) items.push(u); } };
      if (aw) aw.getStates().forEach((st) => add(st && st.user));
      // The DOC'S OWN contributors map is the durable record of who has
      // edited here — the same data the facepile's "Contributed" list shows.
      // The candidates API reads the version chain, which is TRIMMED, so an
      // agent that last edited weeks ago ages out of it while its face is
      // still on the topbar. If it is worth showing as a contributor it is
      // worth mentioning. The target id for an agent is its CLIENT name
      // (v.name, not the display "name · owner") — that is what the mention
      // route matches against the version history to find its inbox.
      if (contribMap) contribMap.forEach((v, k) => {
        if (!v) return;
        if (v.kind === 'agent') add({ id: 'agent:' + v.name, name: v.owner ? v.name + ' · ' + v.owner : v.name, avatar: v.avatar, agent: true });
        else add({ id: k.slice(2), name: v.name, avatar: v.avatar });
      });
      const sc = mentionCandsRef.current;
      if (sc && typeof sc === 'object') {
        (sc.users || []).forEach((u) => add(u));
        (sc.agents || []).forEach((a) => add({ id: 'agent:' + a.name, name: a.name, avatar: a.avatar, agent: true }));
      }
      return items;
    };
    const pickedMentions = useRef(new Map()); // '@'-token → target id
    const onReplyInput = (val) => {
      setDraft(val);
      const m = val.match(/@(\w*)$/);
      if (!m) { setMentions(null); return; }
      ensureMentionCands();
      const q = (m[1] || '').toLowerCase();
      const items = mentionItems(q);
      setMentions(items.length ? { items, sel: 0, q } : null);
    };
    const pickMention = (u) => {
      const token = (u.name || 'someone').replace(/\s+/g, '');
      pickedMentions.current.set(token, u.id);
      setDraft((d) => d.replace(/@\w*$/, '@' + token + ' '));
      setMentions(null);
    };
    const notifyMentions = (text, threadId) => {
      try {
        const ids = new Set();
        pickedMentions.current.forEach((id, token) => { if (text.includes('@' + token)) ids.add(id); });
        if (!ids.size || !window.host || !window.host.notifications) return;
        window.host.notifications
          .mention({ targets: [...ids], snippet: text, docTitle: document.title || undefined, threadId })
          .catch(() => { /* revoked / offline — the comment itself landed */ });
      } catch (_) { /* best-effort */ }
    };
    useEffect(() => { const on = () => force((v) => v + 1); cthreads.observe(on); cmsgs.observe(on); return () => { cthreads.unobserve(on); cmsgs.unobserve(on); }; }, []);
    // Let openComment() (e.g. the topbar comments list) pop a thread open here.
    useEffect(() => { const fn = (id) => { const th = cthreads.get(id); setOpen(id); setDraft(''); if (th && th.resolved) setShowResolved(true); }; commentOpeners.add(fn); return () => commentOpeners.delete(fn); }, []);
    const threads = []; cthreads.forEach((t) => threads.push(t));
    const REACTS = ['👍', '❤️', '😂', '🎉'];
    const placePin = (e) => { e.stopPropagation(); const f = cfg.screenToWorld({ x: e.clientX, y: e.clientY }); const id = addThread(f.x, f.y); if (onDone) onDone(); setOpen(id); setDraft(''); };
    // Pins are draggable: a drag moves the thread; a plain click toggles it open.
    const drag = useRef(null);
    const pinDown = (th) => (ev) => { ev.stopPropagation(); try { ev.target.setPointerCapture(ev.pointerId); } catch (_) {} drag.current = { id: th.id, sx: ev.clientX, sy: ev.clientY, moved: false }; };
    const pinMove = (ev) => {
      const d = drag.current; if (!d) return;
      if (!d.moved && (Math.abs(ev.clientX - d.sx) > 3 || Math.abs(ev.clientY - d.sy) > 3)) d.moved = true;
      if (d.moved && !fileFrozen()) { const f = cfg.screenToWorld({ x: ev.clientX, y: ev.clientY }); const c = cthreads.get(d.id); if (c) ydoc.transact(() => cthreads.set(d.id, { ...c, x: Math.round(f.x), y: Math.round(f.y) })); }
    };
    const pinUp = (th) => () => { const d = drag.current; drag.current = null; if (d && !d.moved) { setOpen(open === th.id ? null : th.id); setDraft(''); } };
    const t = open ? cthreads.get(open) : null;
    // Node-anchored comments FOLLOW their element: resolve the pin from the
    // node's live world rect (top-right corner + stored micro-offset) so it
    // tracks moves/resizes; un-anchored pins keep their stored x/y.
    const pinWorld = (th) => {
      if (th && th.nodeId && cfg.nodeRect) {
        try { const r = cfg.nodeRect(th.nodeId); if (r) return { x: r.x + r.w + (th.ox || 0), y: r.y + (th.oy || 0), anchored: true, r }; } catch (_) {}
      }
      return { x: th ? th.x : 0, y: th ? th.y : 0, anchored: false, r: null };
    };
    return html`<${Fragment}>
      ${active ? html`<div class="comment-layer" onPointerDown=${placePin}></div>` : null}
      ${threads.length && !commentsMenuOn() ? html`<button class="comment-toggle" title="Next open comment. ⌥-click shows or hides resolved"
        onClick=${(e) => {
          // click CYCLES the open (unresolved) threads; ⌥-click keeps the
          // old show/hide-resolved toggle
          const unresolved = threads.filter((x) => !x.resolved);
          if (e.altKey || !unresolved.length) { setShowResolved((v) => !v); return; }
          const idx = unresolved.findIndex((x) => x.id === open);
          const next = unresolved[(idx + 1) % unresolved.length];
          setOpen(next.id); setDraft('');
        }}><${Icon} k="comment" size=${15} /> ${threads.filter((x) => !x.resolved).length}</button>` : null}
      ${/* anchored-comment tether: faint line from the node corner to its pin */ null}
      ${threads.filter((th) => (showResolved || !th.resolved)).map((th) => { const pw = pinWorld(th); return pw.anchored && (open === th.id) ? html`<svg key=${'tth' + th.id} class="comment-tether" style=${{ left: 0, top: 0 }}><line x1=${(pw.r.x + pw.r.w) * tf[2] + tf[0]} y1=${pw.r.y * tf[2] + tf[1]} x2=${pw.x * tf[2] + tf[0]} y2=${pw.y * tf[2] + tf[1]} stroke=${th.by.color} stroke-width="1.5" stroke-dasharray="3 3" opacity="0.6" /></svg>` : null; })}
      ${threads.filter((th) => showResolved || !th.resolved).map((th) => { const pw = pinWorld(th); return html`<div key=${th.id} class=${'comment-pin' + (th.resolved ? ' resolved' : '') + (open === th.id ? ' open' : '') + (pw.anchored ? ' anchored' : '')}
        style=${{ left: (pw.x * tf[2] + tf[0]) + 'px', top: (pw.y * tf[2] + tf[1]) + 'px', '--c': th.by.color }}
        title=${pw.anchored ? 'Anchored to a design element' : ''}
        onPointerDown=${pinDown(th)} onPointerMove=${pinMove} onPointerUp=${pinUp(th)}>
        ${(th.by.name || '?').slice(0, 1).toUpperCase()}${threadCount(th.id) ? html`<span class="badge">${threadCount(th.id)}</span>` : null}
      </div>`; })}
      ${t ? (() => {
        const tp = pinWorld(t); const psx = tp.x * tf[2] + tf[0], psy = tp.y * tf[2] + tf[1];
        const POPW = 300; const w = (typeof window !== 'undefined' && window.innerWidth) || 1200, h = (typeof window !== 'undefined' && window.innerHeight) || 800;
        // Keep the popover inside the CLEAR band (viewport minus side panels the
        // host reports via cfg.clearBounds) - open it to the LEFT of the pin when
        // the right side is tight, and clamp so it never sits under a panel.
        const cb = (cfg.clearBounds && cfg.clearBounds()) || { left: 8, right: w - 8, top: 8, bottom: h - 8 };
        const openLeft = psx + 20 + POPW > cb.right;
        let left = openLeft ? psx - POPW - 20 : psx + 20;
        left = Math.max(cb.left + 4, Math.min(left, cb.right - POPW - 4));
        let top = Math.max(cb.top + 4, Math.min(psy - 10, cb.bottom - 130));
        return html`<div class="comment-thread" style=${{ left: left + 'px', top: top + 'px' }} onPointerDown=${(e) => e.stopPropagation()}>
        <div class="ct-head">
          <span class="ct-title">${t.resolved ? 'Resolved' : 'Comment'}</span><span class="spacer"></span>
          <button title=${t.resolved ? 'Reopen' : 'Resolve'} onClick=${() => { toggleResolve(open); if (!t.resolved) setOpen(null); }}><${Icon} k=${t.resolved ? 'undo' : 'check'} size=${15} /></button>
          <button class="danger" title="Delete" onClick=${() => { deleteThread(open); setOpen(null); }}><${Icon} k="trash" size=${15} /></button>
          <button title="Close" onClick=${() => setOpen(null)}>✕</button>
        </div>
        ${t.poll && Array.isArray(t.poll.options) ? (() => {
          const { tallies, mine } = pollTallies(t.id);
          const total = Object.values(tallies).reduce((s, n) => s + n, 0);
          return html`<div class="ct-poll">
            ${t.poll.options.map((o) => { const n = tallies[o.key] || 0; return html`<button key=${o.key}
              class=${'ct-poll-opt' + (mine === o.key ? ' mine' : '')}
              title=${mine === o.key ? 'Tap to retract your vote' : 'Vote ' + o.key}
              onClick=${() => { votePoll(t.id, o.key); force((v) => v + 1); }}>
              <span class="ct-poll-bar" style=${{ width: (total ? Math.round((n / total) * 100) : 0) + '%' }}></span>
              <span class="ct-poll-key">${o.key}</span><span class="ct-poll-label">${o.label || ''}</span>
              <span class="ct-poll-count">${n}</span>
            </button>`; })}
          </div>`;
        })() : null}
        <div class="ct-msgs">
          ${threadMsgs(open).length === 0 ? html`<div class="ct-empty">No replies yet. Start the thread.</div>`
            : threadMsgs(open).map((m) => html`<div key=${m.id} class="ct-msg">
              <${Avatar} u=${m.by} cls="ct-av" />
              <div class="ct-body"><div class="ct-name">${m.by.name}</div><div class="ct-text">${renderMentionText(m.text)}</div>
                ${Object.keys(m.reactions || {}).length ? html`<div class="ct-reacts">
                  ${Object.entries(m.reactions || {}).map(([e, us]) => html`<button key=${e} class="ct-react on" onClick=${() => toggleMsgReaction(m.id, e)}>${e} ${us.length}</button>`)}
                </div>` : null}
                ${/* quick-react bar FLOATS on hover — never pushes the layout */ null}
                <div class="ct-addreacts">
                  ${REACTS.filter((e) => !(m.reactions && m.reactions[e])).map((e) => html`<button key=${'a' + e} onClick=${() => toggleMsgReaction(m.id, e)}>${e}</button>`)}
                </div>
              </div>
            </div>`)}
        </div>
        <div class="ct-compose">
          ${mentions ? html`<div class="mention-pop">${mentions.items.map((u, i) => html`<button key=${u.id}
            class=${'mention-item' + (i === (mentions.sel || 0) ? ' sel' : '')}
            onMouseDown=${(e) => e.preventDefault()}
            onMouseEnter=${() => setMentions((p) => (p ? { ...p, sel: i } : p))}
            onClick=${() => pickMention(u)}>
            <${Avatar} u=${u} cls="ct-av" />
            <span class="mention-name">${u.name}</span>${u.agent ? html`<span class="mention-handle">agent</span>` : u.id === me.id ? html`<span class="mention-handle">you</span>` : null}
          </button>`)}</div>` : null}
          <input value=${draft} placeholder="Reply… (@ to mention)" autoFocus
            onKeyDown=${(e) => {
              e.stopPropagation();
              if (mentions && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
                e.preventDefault();
                const d = e.key === 'ArrowDown' ? 1 : -1;
                setMentions((p) => (p ? { ...p, sel: ((p.sel || 0) + d + p.items.length) % p.items.length } : p));
                return;
              }
              if ((e.key === 'Enter' || e.key === 'Tab') && mentions) { e.preventDefault(); pickMention(mentions.items[mentions.sel || 0]); return; }
              if (e.key === 'Escape') setMentions(null);
              else if (e.key === 'Enter') { notifyMentions(draft, open); addMsg(open, draft); setDraft(''); }
            }}
            onChange=${(e) => onReplyInput(e.target.value)} />
          <button class="ct-send" onClick=${() => { notifyMentions(draft, open); addMsg(open, draft); setDraft(''); setMentions(null); }}>Send</button>
        </div>
      </div>`; })() : null}
    <//>`;
  }

  // ------------------------------------------------------------- cursors ----
  function Cursors() {
    const tf = cfg.useTransform();
    useAwareness();
    // One cursor per CLIENT (awareness cid) — so the same user's OTHER widget
    // instance shows its own live cursor too. Our own client is already
    // excluded by peerStates(); stale ghosts are handled by the unload clear.
    const byClient = new Map();
    peerStates().forEach((p) => { if (p.presence && p.presence.cursor && p.user) byClient.set(p.cid, p); });
    const items = [...byClient.values()].map((p) => {
      const c = p.presence.cursor, x = c.x * tf[2] + tf[0], y = c.y * tf[2] + tf[1];
      const chat = p.presence.chat && (Date.now() - p.presence.chat.ts < 6000) ? p.presence.chat.text : '';
      return html`<div class="cur" key=${p.cid} style=${{ transform: `translate(${x}px,${y}px)` }}>
        <svg width="18" height="18" viewBox="0 0 18 18"><path d="M2 2 L2 15 L6 11 L9 17 L11 16 L8 10 L14 10 Z" fill=${p.user.color} stroke="#0008" stroke-width="1"/></svg>
        <span class="lbl" style=${{ background: p.user.color }}>${p.user.name}</span>
        ${chat ? html`<div class="chat">${chat}</div>` : null}
      </div>`;
    });
    return html`<div class="ov" id="cursors">${items}</div>`;
  }

  // Agent participants over the canvas: bot-glyph cursor + name/status pill,
  // plus flash-highlight boxes on the objects the last command touched (rects
  // resolved LIVE through cfg.nodeRect so they track pans/zooms/edits). Renders
  // the LOCAL driving tab's agents AND peers' (awareness `agents`), deduped by
  // agent id (freshest wins). Mounting this sets __robAgentPresenceLayer,
  // which suppresses the SDK's corner chip — this replaces it.
  function AgentCursors() {
    const tf = cfg.useTransform ? cfg.useTransform() : null;
    useAwareness();
    const [, force] = useState(0);
    // Per-agent motion state, keyed by agent id: the live screen position (x,y),
    // its velocity, the target it is springing toward, and the DOM node we drive
    // imperatively. Persists across React re-renders (a ref) so the spring is
    // never reset by a data update — only the TARGET changes.
    const springs = useRef(new Map());
    const overlayRef = useRef(null);
    const rafRef = useRef(0);
    const reduce = reducedMotion();
    useEffect(() => {
      window.__robAgentPresenceLayer = true;
      const fn = () => force((v) => v + 1);
      agentListeners.add(fn);
      return () => {
        agentListeners.delete(fn); window.__robAgentPresenceLayer = false;
        cancelAnimationFrame(rafRef.current);
      };
    }, []);
    // The spring integrator. A critically-damped-ish spring with a touch of
    // overshoot gives the "magical, slightly anticipated" glide (Liveblocks:
    // springs carry momentum, unlike a fixed CSS transition). Frame-rate scaled.
    useEffect(() => {
      let last = performance.now();
      const K = 150;   // stiffness — higher = snappier arrival
      const D = 22;    // damping — tuned just under critical for a hair of spring
      const tick = (now) => {
        const dt = Math.min(0.05, (now - last) / 1000); last = now;
        const m = springs.current;
        m.forEach((s) => {
          if (!s.el) return;
          if (reduce) { s.x = s.tx; s.y = s.ty; }
          else {
            const ax = (s.tx - s.x) * K - s.vx * D;
            const ay = (s.ty - s.y) * K - s.vy * D;
            s.vx += ax * dt; s.vy += ay * dt;
            s.x += s.vx * dt; s.y += s.vy * dt;
          }
          s.el.style.transform = `translate(${s.x}px,${s.y}px)`;
        });
        rafRef.current = requestAnimationFrame(tick);
      };
      rafRef.current = requestAnimationFrame(tick);
      return () => cancelAnimationFrame(rafRef.current);
    }, [reduce]);
    if (!tf) return null;
    const byId = mergedAgents();
    const seen = new Set();
    const items = [];
    const trails = [];
    byId.forEach((g) => {
      seen.add(g.id);
      const rects = (g.targets || [])
        .map((id) => { try { return cfg.nodeRect ? cfg.nodeRect(id) : null; } catch (_) { return null; } })
        .filter(Boolean);
      rects.forEach((r, i) => items.push(html`<div class="agent-hl" key=${g.id + ':hl' + i}
        style=${{ left: (r.x * tf[2] + tf[0]) + 'px', top: (r.y * tf[2] + tf[1]) + 'px', width: Math.max(2, r.w * tf[2]) + 'px', height: Math.max(2, r.h * tf[2]) + 'px', '--ac': g.color }}></div>`));
      const cur = g.cursor || (rects[0] ? { x: rects[0].x + rects[0].w / 2, y: rects[0].y + rects[0].h / 2 } : null);
      if (!cur) return;
      // Update this agent's spring TARGET (screen space). Seed the live position
      // on first sight so a just-appeared cursor doesn't fly in from 0,0.
      const tx = cur.x * tf[2] + tf[0], ty = cur.y * tf[2] + tf[1];
      let s = springs.current.get(g.id);
      if (!s) { s = { x: tx, y: ty, vx: 0, vy: 0, tx, ty, el: null }; springs.current.set(g.id, s); }
      const jump = Math.hypot(tx - s.tx, ty - s.ty);
      s.tx = tx; s.ty = ty;
      // A meaningful hop spawns a couple of comet-trail dots along the path from
      // where the cursor is NOW to where it's heading — the "magical" streak.
      if (!reduce && jump > 40) {
        for (let k = 1; k <= 3; k++) {
          const f = k / 4;
          trails.push(html`<div class="agent-trail" key=${g.id + ':tr' + s.tx + ':' + k}
            style=${{ transform: `translate(${s.x + (tx - s.x) * f}px,${s.y + (ty - s.y) * f}px)`, '--ac': g.color, animationDelay: (k * 40) + 'ms' }}></div>`);
        }
      }
      const setEl = (el) => { const sp = springs.current.get(g.id); if (sp) sp.el = el; };
      items.push(html`<div class=${'agent-cur' + (g.busy ? ' busy' : '')} key=${g.id} ref=${setEl}
        style=${{ transform: `translate(${s.x}px,${s.y}px)`, '--ac': g.color }}>
        <svg class="agent-arrow" width="22" height="22" viewBox="0 0 22 22"><path d="M2 2 L2 17 L6.5 12.7 L9.6 19 L12 18 L8.9 11.9 L15.5 11.9 Z" fill=${g.color} stroke="#fff" stroke-width="1.4" stroke-linejoin="round"/></svg>
        <span class="agent-chip">
          ${g.avatar
            ? html`<img class="agent-av" src=${g.avatar} alt=${g.name} onError=${(e) => { e.target.style.display = 'none'; }} />`
            : html`<span class="agent-glyph"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12 8V4H8"/><rect width="16" height="12" x="4" y="8" rx="2"/><path d="M2 14h2"/><path d="M20 14h2"/><path d="M15 13v2"/><path d="M9 13v2"/></svg></span>`}
          <span class="agent-nm">${g.name}${g.owner ? html` <span class="agent-own">· ${g.owner}</span>` : ''}</span>
          ${g.busy ? html`<span class="agent-work"><i></i><i></i><i></i></span>` : ''}
        </span>
      </div>`);
    });
    // Drop springs for agents that vanished so the map never grows unbounded.
    springs.current.forEach((_, id) => { if (!seen.has(id)) springs.current.delete(id); });
    return html`<div class="ov" id="agent-cursors" ref=${overlayRef}>${trails}${items}</div>`;
  }

  // Animated edit reveal for CANVAS apps: on every settled agent write, a
  // bounding-box trace draws on around the touched objects (tracking live
  // pan/zoom via cfg.nodeRect), and NEW objects get an entrance animation on
  // their real DOM (WAAPI — persists through React re-renders, never a class
  // React owns). Apps opt in by mounting <kit.RevealTraces/> next to
  // AgentCursors; cfg hooks:
  //   cfg.revealNodeEl(id) -> Element | null   (a new object's DOM, polled ≤1s)
  //   cfg.revealEnter(el, ev, i)               (optional entrance override;
  //                                             default = 400ms opacity fade)
  // Docs animates through its caret plugin instead (text has no world rects).
  function RevealTraces() {
    const tf = cfg.useTransform ? cfg.useTransform() : null;
    const [traces, setTraces] = useState([]);
    // COALESCE bursts: an agent driving one object per command (addShape,
    // addShape, …) settles many reveals in quick succession — drawing a box +
    // fade PER command reads as per-element noise. Buffer reveals per agent
    // for a short window and emit ONE merged reveal (one union bbox, one
    // group entrance) — "the agent added this GROUP of things".
    //
    // CHOREOGRAPHY (the "agent confidently paints it" sequence): created
    // content is HIDDEN the moment it settles (same JS task as the doc write,
    // before the next paint — so it never pops in early), the cursor lands on
    // the box's top-left, the union bbox DRAG-DRAWS while the cursor glides
    // to the bottom-right, and only THEN the content fades in — revealed by
    // the box that was just drawn. One gesture: draw the container, fill it.
    const BOX_DRAW_MS = 500; // = the grow phase of ckit-trace (33% of 1500ms)
    const pendRef = useRef(new Map()); // agentId → { ev, timer, hidden, hiddenIds, failsafe, dead }
    const restoreHidden = (pend, animate) => {
      pend.dead = true;
      clearTimeout(pend.failsafe);
      pend.hidden.forEach((el, i) => {
        el.style.opacity = '';
        if (animate) {
          try {
            if (cfg.revealEnter) cfg.revealEnter(el, pend.ev, i);
            else el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 380, fill: 'backwards', easing: 'cubic-bezier(.22,.9,.36,1)' });
          } catch (_) {}
        }
      });
      pend.hidden = [];
    };
    const hideRoots = (pend, ids) => {
      if (!cfg.revealNodeEl || !ids || !ids.length) return;
      let roots = ids;
      // a created frame + its children hide/reveal as ONE root subtree
      if (cfg.revealRoots && roots.length > 1) { try { roots = cfg.revealRoots(roots) || roots; } catch (_) {} }
      roots.forEach((id) => {
        if (pend.hiddenIds.has(id)) return;
        pend.hiddenIds.add(id);
        const t0 = performance.now();
        const tryHide = () => {
          if (pend.dead) return;
          let el = null; try { el = cfg.revealNodeEl(id); } catch (_) {}
          if (el) { el.style.opacity = '0'; pend.hidden.push(el); return; }
          if (performance.now() - t0 < 900) requestAnimationFrame(tryHide); // not rendered yet
        };
        tryHide();
      });
    };
    useEffect(() => () => { pendRef.current.forEach((p) => { clearTimeout(p.timer); restoreHidden(p, false); }); }, []);
    const applyReveal = (pend) => {
        const ev = pend.ev;
        // Content reveal: hidden adds fade in AFTER the box finishes drawing
        // (the box reveals them). Snap pacing (bursts / hidden tab) restores
        // instantly — the box still marks the edit, nothing ever stays hidden.
        if (pend.hidden.length || !pend.dead) {
          if (ev.snap) restoreHidden(pend, false);
          else setTimeout(() => restoreHidden(pend, true), BOX_DRAW_MS);
        }
        const now = Date.now();
        // ONE union box per reveal — always, even for a single node. Green =
        // created, amber = edited (the git-diff mental model; the agent color
        // stays on the cursor). Simplicity is the design directive here: box
        // grows, content fades in, box fades — nothing else.
        const ids = ev.ids.slice(0, 12);
        const union = { key: ev.agentId + ':' + ev.ts, ids: [...ids], gc: ev.adds && ev.adds.length ? '#10d98a' : '#f5a623', t0: now };
        setTraces((ts) => [...ts.filter((t) => now - t.t0 < 1500), union]);
        setTimeout(() => setTraces((ts) => ts.filter((t) => Date.now() - t.t0 < 1500)), 1700);
    };
    useEffect(() => {
      return onAgentReveal((ev) => {
        const pend = pendRef.current;
        const cur = pend.get(ev.agentId);
        const uniq = (a) => [...new Set(a)];
        if (cur) {
          const m = cur.ev;
          m.ids = uniq([...m.ids, ...ev.ids]);
          m.newIds = uniq([...(m.newIds || []), ...(ev.newIds || [])]);
          m.adds = uniq([...(m.adds || []), ...(ev.adds || [])]);
          m.snap = m.snap || ev.snap;
          m.ts = ev.ts;
          if (!m.snap) hideRoots(cur, ev.adds || []);
          else restoreHidden(cur, false); // pacing flipped to snap mid-burst → show everything now
        } else {
          const entry = {
            ev: { ...ev, ids: [...ev.ids], newIds: [...(ev.newIds || [])], adds: [...(ev.adds || [])] },
            hidden: [], hiddenIds: new Set(), dead: false,
            timer: setTimeout(() => { const p = pend.get(ev.agentId); pend.delete(ev.agentId); if (p) applyReveal(p); }, 450),
            // whatever happens (skipped reveal, dropped frame, error), hidden
            // content force-restores — invisibility must never outlive ~3s
            failsafe: setTimeout(() => { const p = pend.get(ev.agentId); if (p && !p.dead) restoreHidden(p, false); }, 2800),
          };
          pend.set(ev.agentId, entry);
          if (!ev.snap) hideRoots(entry, ev.adds || []);
        }
      });
    }, []);
    if (!tf || !traces.length || !cfg.nodeRect) return null;
    // Resolve a trace to a live SCREEN rect: a single id, or the UNION of many.
    const screenRect = (t) => {
      const idList = t.ids || [t.id];
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      idList.forEach((id) => {
        let r = null; try { r = cfg.nodeRect(id); } catch (_) {}
        if (!r) return;
        x0 = Math.min(x0, r.x); y0 = Math.min(y0, r.y);
        x1 = Math.max(x1, r.x + r.w); y1 = Math.max(y1, r.y + r.h);
      });
      if (!isFinite(x0)) return null;
      return { x: x0 * tf[2] + tf[0], y: y0 * tf[2] + tf[1], w: Math.max(2, (x1 - x0) * tf[2]), h: Math.max(2, (y1 - y0) * tf[2]) };
    };
    const items = [];
    traces.forEach((t) => {
      const s = screenRect(t);
      if (!s) return;
      // ONE solid box, growing from its top-left corner (CSS scale, origin
      // 0 0) — the corner the agent's cursor is gliding toward. Nothing else.
      const pad = 6;
      items.push(html`<svg class="agent-trace" key=${t.key}
        style=${{ left: (s.x - pad) + 'px', top: (s.y - pad) + 'px', '--gc': t.gc }}
        width=${s.w + pad * 2} height=${s.h + pad * 2} viewBox=${'0 0 ' + (s.w + pad * 2) + ' ' + (s.h + pad * 2)}>
        <rect x=${pad - 1} y=${pad - 1} width=${s.w + 2} height=${s.h + 2} rx="6" />
      </svg>`);
    });
    return html`<div class="ov" id="agent-traces">${items}</div>`;
  }

  function Reactions() {
    const tf = cfg.useTransform();
    useAwareness();
    const [flying, setFlying] = useState([]);
    const seen = useRef(new Map());
    useEffect(() => {
      if (!aw) return;
      const on = () => {
        aw.getStates().forEach((s, cid) => {
          const r = s && s.presence && s.presence.reaction; if (!r) return;
          if (seen.current.get(cid) === r.ts) return;
          seen.current.set(cid, r.ts);
          const c = (s.presence && s.presence.cursor) || { x: 0, y: 0 };
          const id = cid + ':' + r.ts;
          setFlying((f) => [...f, { id, emoji: r.emoji, fx: r.x != null ? r.x : c.x, fy: r.y != null ? r.y : c.y }]);
          setTimeout(() => setFlying((f) => f.filter((x) => x.id !== id)), 1600);
        });
      };
      aw.on('change', on); return () => aw.off('change', on);
    }, []);
    return html`<div class="ov" id="reactions">${flying.map((r) => html`<div class="reaction" key=${r.id} style=${{ left: (r.fx * tf[2] + tf[0]) + 'px', top: (r.fy * tf[2] + tf[1]) + 'px' }}><span class="glyph">${r.emoji}</span></div>`)}</div>`;
  }

  // Emoji stamp: while armed, every canvas click drops the reaction — the
  // stamp STAYS armed for repeat use (Escape / re-click the emoji disarms).
  function StampLayer({ stamp, setStamp }) {
    if (!stamp) return null;
    const place = (e) => {
      e.stopPropagation();
      const f = cfg.screenToWorld({ x: e.clientX, y: e.clientY });
      setPresence({ reaction: { emoji: stamp, ts: Date.now(), x: Math.round(f.x), y: Math.round(f.y) } });
    };
    return html`<div class="stamp-layer" onPointerDown=${place}></div>`;
  }

  // -------------------------------------------------------------- topbar ----
  /**
   * The document header: file menu (save / open / version history / exports /
   * extras) · editable name · `center` slots caller chrome (e.g. tools) ·
   * comment list · presence/follow menu · the "::" handle (Share first).
   *
   * THE HANDLE (unit S, owner 2026-12-16: "The :: handle menu"). Share was a
   * labelled button at the top right. It now sits FIRST in the menu of a grip,
   * the same mark REDA 2 draws on every pane (two columns of dots, lucide
   * grip-vertical, 21 px), so a pane of an editor and a pane of REDA 2 are
   * handled the same way and the header keeps its width for the document. The
   * menu on the LEFT stays the file menu; Share never goes there.
   * `shareMenu` (an app's own share rows) takes the place of the kit's Share
   * and Copy link rows, first in the same menu.
   *
   * The handle's look is INJECTED, like the agent layer's: apps that never link
   * collab-kit.css (they style the kit's chrome themselves) must get the same
   * handle without a rule of their own. It takes the header's own colour.
   */
  (function injectHandleStyles() {
    try {
      if (document.getElementById('__ckit-handle-css')) return;
      const st = document.createElement('style');
      st.id = '__ckit-handle-css';
      st.textContent = [
        '.topbar .ck-grip{display:inline-grid;place-items:center;flex:none;box-sizing:border-box;width:21px;height:21px;margin:0;padding:0;border:0;border-radius:5px;background:none;color:inherit;opacity:.62;cursor:pointer;line-height:1}',
        '.topbar .ck-grip:hover,.topbar .ck-grip[aria-expanded="true"]{background:rgba(128,128,128,.2);opacity:1}',
        '.topbar .ck-grip:focus-visible{outline:2px solid currentColor;outline-offset:1px;opacity:1}',
        '.topbar .menu.ck-grip-menu{min-width:216px}',
        '.topbar .menu.ck-grip-menu button{display:flex;align-items:center;gap:9px;width:100%;text-align:start}',
        '.topbar .menu.ck-grip-menu button svg{flex:none;opacity:.78}',
        '.topbar .menu.ck-grip-menu .menu-note{max-width:236px}',
        // A finger needs more than 21 px.
        '@media (pointer:coarse){.topbar .ck-grip{width:32px;height:32px}}',
        // The place chip of a row in the comment list (the chat parts' chip, as a small filled label).
        '.topbar .cm-place{display:inline-flex;min-width:0;max-width:100%}',
        // It is a button inside `.menu`, and every app's `.menu button` rule makes those full-width blocks.
        '.topbar .menu .cm-place .rc-chip{display:inline-flex;width:auto;padding:1px 7px;border-radius:6px;background:var(--rc-accent-soft);font-size:11px;font-weight:500;cursor:inherit}',
      ].join('');
      document.head.appendChild(st);
    } catch (_) {}
  })();
  function Topbar({ stamp, setStamp, follow, setFollow, center, shareMenu }) {
    useAwareness();
    const [menu, setMenu] = useState(null); // null | 'users' | 'comments' | 'handle' | 'more'
    const [shareNote, setShareNote] = useState(null); // null | 'unsaved' | 'nohost': why Share did not open
    const [, forceMeta] = useState(0);
    const [nameEdit, setNameEdit] = useState(null);
    useEffect(() => { const on = () => forceMeta((v) => v + 1); meta.observe(on); return () => meta.unobserve(on); }, []);
    const docName = meta.get('name') || '';
    const [saveSt, setSaveSt] = useState(saveState);
    useEffect(() => { const fn = (s) => setSaveSt(s); saveListeners.add(fn); return () => saveListeners.delete(fn); }, []);
    // Comments menu (opt-in via cfg.commentsMenu): keep it live on thread/reply
    // changes and hold the list's open/all filter.
    const [, setCmtTick] = useState(0);
    const [cmtFilter, setCmtFilter] = useState('open'); // 'open' | 'all'
    useEffect(() => { if (!cfg.commentsMenu) return; const on = () => setCmtTick((v) => v + 1); cthreads.observe(on); cmsgs.observe(on); railState.modeSubs.add(on); return () => { cthreads.unobserve(on); cmsgs.unobserve(on); railState.modeSubs.delete(on); }; }, []);
    const isDoc = docInfo && docInfo.isDocument;
    const users = []; const seen = new Set();
    if (aw) aw.getStates().forEach((s) => { if (s && s.user && !seen.has(s.user.id)) { seen.add(s.user.id); users.push(s.user); } });
    // Agents driving any client's tab join the facepile as bot-badged
    // participants (awareness `agents` — includes our own local slot).
    if (aw) aw.getStates().forEach((s) => {
      ((s && s.agents) || []).forEach((g) => {
        const id = 'agent:' + g.id;
        if (!seen.has(id)) { seen.add(id); users.push({ id, name: g.owner ? g.name + ' · ' + g.owner : g.name, color: g.color, avatar: g.avatar, bot: true, busy: !!g.busy, ts: g.ts || 0 }); }
      });
    });
    // Most-recently-ACTING first (busy agents, then freshest activity) — the
    // pile leads with who is doing something right now; humans (no activity
    // ts) keep their awareness order after them. Stable sort.
    users.sort((a, b) => ((b.busy ? 1 : 0) - (a.busy ? 1 : 0)) || ((b.ts || 0) - (a.ts || 0)));
    // Past contributors (in-doc __contributors map) — everyone who edited but
    // is not here right now. They keep a dimmed face so an agent that wrote
    // half the doc does not vanish the moment it goes idle.
    const [, forceContrib] = useState(0);
    useEffect(() => {
      if (!contribMap) return;
      const on = () => forceContrib((v) => v + 1);
      contribMap.observe(on);
      return () => contribMap.unobserve(on);
    }, []);
    const contribs = [];
    if (contribMap) contribMap.forEach((v, k) => {
      if (!v) return;
      const liveId = v.kind === 'agent' ? 'agent:' + k.slice(2) : k.slice(2);
      if (seen.has(liveId)) return;
      contribs.push({
        id: liveId, key: k, kind: v.kind, lastTs: v.lastTs || 0, edits: v.edits || 0,
        name: v.kind === 'agent' && v.owner ? v.name + ' · ' + v.owner : v.name,
        color: v.color || '#9aa0aa', avatar: v.avatar,
      });
    });
    contribs.sort((a, b) => b.lastTs - a.lastTs);
    // Live faces fill the pile first; leftover slots show recent contributors.
    const pile = users.slice(0, 4);
    const pileContrib = contribs.slice(0, Math.max(0, 4 - pile.length));
    const pileMore = users.length + contribs.length - pile.length - pileContrib.length;
    // FLIP the pile on reorder: when the most-recent actor jumps to the front,
    // faces GLIDE to their new slot instead of teleporting.
    const pileBtnRef = useRef(null);
    const pilePrev = useRef(new Map());
    const pileKeys = [...pile.map((u) => 'u:' + u.id), ...pileContrib.map((c) => 'c:' + c.key)];
    useLayoutEffect(() => {
      const el = pileBtnRef.current; if (!el) return;
      // INTERRUPTIBLE FLIP with a TWO-COORDINATE gate.
      //
      // Interruption: getBoundingClientRect() includes a RUNNING animation's
      // transform, so re-measuring mid-glide (any re-render — an awareness
      // tick is enough) used to poison the stored positions and spawn a NEW
      // animation on top of the old one every render: stacked, endlessly
      // wobbling faces after any join/leave/reorder. So per face: measure
      // LIVE, cancel our previous glide (element snaps to true layout),
      // measure SETTLED, and start the new glide from live-minus-settled —
      // a seamless handoff, never a stack. Only WAAPI Animations are
      // cancelled (CSS animations like the busy ring are typed CSSAnimation).
      //
      // Gate: a face glides only when it moved BOTH within the pile (rel)
      // AND on screen (abs). A topbar-wide layout shift moves abs only (with
      // absolute-only FLIP these flew the width of the app); a join/leave
      // resizes the pile button itself, moving rel only (with relative-only
      // FLIP standing faces phantom-slid a slot); a genuine reorder moves
      // both. The clamp guards pathological reflows.
      const base = el.getBoundingClientRect().left;
      const avs = [...el.querySelectorAll(':scope > .avatar')];
      const cur = new Map();
      avs.forEach((a, i) => {
        if (!pileKeys[i]) return;
        const live = a.getBoundingClientRect().left;
        try { a.getAnimations().forEach((an) => { if (an.constructor && an.constructor.name === 'Animation') an.cancel(); }); } catch (_) {}
        const r = a.getBoundingClientRect();
        cur.set(pileKeys[i], { rel: r.left - base, abs: r.left, mid: live - r.left, el: a });
      });
      cur.forEach((v, k) => {
        const prev = pilePrev.current.get(k);
        const dRel = prev ? prev.rel - v.rel : 0;
        const dAbs = prev ? prev.abs - v.abs : 0;
        const gated = prev && Math.abs(dRel) > 2 && Math.abs(dAbs) > 2 && Math.abs(dAbs) < 300 ? dAbs : 0;
        const start = gated + v.mid; // layout delta + wherever the cancelled glide left it
        if (Math.abs(start) > 2 && Math.abs(start) < 300) {
          try { v.el.animate([{ transform: 'translateX(' + start + 'px)' }, { transform: 'translateX(0)' }], { duration: 280, easing: 'cubic-bezier(.22,.9,.36,1)' }); } catch (_) {}
        }
      });
      pilePrev.current = new Map([...cur].map(([k, v]) => [k, { rel: v.rel, abs: v.abs }]));
    });
    const relTime = (ts) => {
      const d = Date.now() - (ts || 0);
      if (d < 90_000) return 'just now';
      if (d < 3_600_000) return Math.round(d / 60_000) + 'm ago';
      if (d < 86_400_000) return Math.round(d / 3_600_000) + 'h ago';
      return Math.round(d / 86_400_000) + 'd ago';
    };
    // The name shown in the "Following" pill — live users first, then contributors.
    const followName = follow
      ? ((users.find((u) => u.id === follow) || contribs.find((c) => c.id === follow) || {}).name || 'agent')
      : null;
    const [animOn, setAnimOn] = useState(revealPref());
    const [saveMsg, setSaveMsg] = useState(null);
    // Copy to clipboard, robust inside a sandboxed iframe: prefer the async
    // Clipboard API (now delegated via the inner allow= policy), but if it
    // rejects (older policy / no user-gesture), fall back to the execCommand
    // textarea trick so "Copy link" still works — and never leak an uncaught
    // promise rejection to the console.
    const execCopy = (s) => {
      try {
        const ta = document.createElement('textarea');
        ta.value = s; ta.setAttribute('readonly', '');
        ta.style.cssText = 'position:fixed;top:0;left:0;opacity:0;pointer-events:none;';
        document.body.appendChild(ta); ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      } catch (_) {}
    };
    const copyTxt = (s) => {
      try {
        const p = navigator.clipboard && navigator.clipboard.writeText && navigator.clipboard.writeText(s);
        if (p && p.then) { p.catch(() => execCopy(s)); return; }
      } catch (_) {}
      execCopy(s);
    };
    // Share is PORTAL-GATED: a widget can only ASK — host.requestShare opens the
    // system Share dialog (trusted portal chrome; links + people + ACLs), and the
    // bridge targets this widget's OWN project id, ignoring anything we pass. What
    // the handle menu holds besides is only the standalone / unsaved fallback.
    // The HOST decides what is shareable, not us. The old gate here asked
    // `isDoc || (workspace.projectFolderId || workspace.contentId)` — and
    // `contentId` is ALWAYS set (it is the room base, which for an unsaved
    // draft is the APP's catalog row), so the gate was always true and an
    // unsaved document opened a share dialog for the app itself. The bridge
    // now answers `{ ok: false, reason: 'unsaved' }` for exactly that case;
    // anything not ok stays in the handle menu, which then says in one line to
    // save the document first, or that only the link can be copied here.
    //
    // That fallback menu USED TO carry a "Share with people" search box over
    // `host.discover`. It granted nothing: clicking a person copied the /w/
    // link and toasted "send it to @name", and its own footer admitted
    // "Direct invites/notifications need host support (coming soon)". To a
    // user it read as a people picker that refuses to pick — reported live
    // 2026-09-04 against Writer ("I can not select you"), and reproducible in
    // every collab-kit app, since an unsaved draft always lands here. Removed
    // rather than reworked: ACLs are portal-gated on purpose (only the system
    // Share dialog, on the owner's session, may mutate a grant), so a real
    // picker can never live inside an untrusted app surface. What is left is
    // the honest fallback: copy a link, or save the project to get one.
    const openShare = async () => {
      const H = window.host;
      if (H && typeof H.requestShare === 'function') {
        let res = null;
        try { res = await H.requestShare({}); } catch (_) {}
        if (res && res.ok) { setMenu(null); return; }
      }
      setShareNote(isDoc ? 'nohost' : 'unsaved');
      setMenu('handle');
    };
    // Version history (over documents.revisions/getRevision/restore) —
    // docs-style rows: real editor avatar · title (name or timestamp) ·
    // "who · when" meta, with Restore/Name behind a per-row ⋮ menu.
    const [vh, setVh] = useState(null);
    const openVh = async () => { setMenu(null); setVh({ revs: null }); try { setVh({ revs: await window.host.documents.revisions(savedDocId) }); } catch (_) { setVh({ revs: [] }); } };
    // Short forms for the row meta (same shapes as the docs History rail).
    const vhFmt = (iso) => { try { return new Date(iso).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }); } catch (_) { return iso; } };
    const vhRel = (iso) => {
      const t = Date.parse(iso); if (isNaN(t)) return '';
      const s = Math.floor((Date.now() - t) / 1000);
      if (s < 45) return 'now';
      const m9 = Math.floor(s / 60); if (m9 < 60) return m9 + 'm';
      const h9 = Math.floor(m9 / 60); if (h9 < 24) return h9 + 'h';
      const d9 = Math.floor(h9 / 24); if (d9 === 1) return 'yesterday'; if (d9 < 7) return d9 + 'd';
      const w9 = Math.floor(d9 / 7); if (w9 < 5) return w9 + 'w';
      try { return new Date(iso).toLocaleString(undefined, { month: 'short', day: 'numeric' }); } catch (_) { return d9 + 'd'; }
    };
    const vhInitials = (name) => (name || '?').trim().split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase();
    // Who made a revision. The avatar is always the real PERSON's (your own
    // kit identity for "You", the author's avatarUrl otherwise, a generated
    // face as fallback) — "You" is display copy, never an avatar seed.
    const vhWho = (r) => {
      if (r.editedVia) return { name: r.editedVia, agent: true };
      const isMe = me && r.editedBy && r.editedBy === me.id;
      const realName = isMe ? (me.displayName || r.editedByName || 'You') : (r.editedByName || 'Someone');
      const avatar = isMe
        ? avatarSrc({ avatar: me.avatar, name: me.displayName, id: me.id })
        : (r.editedByAvatar || avatarSrc({ name: r.editedByName || r.editedBy || 'someone' }));
      return { name: isMe ? 'You' : (r.editedByName || 'Someone'), realName, avatar, agent: false };
    };
    const restoreVersion = async (v) => {
      setVh((s) => ({ ...s, busy: v }));
      // A failed restore is said out loud (PORTAL-FILES-UX audit B3, 2026-10-26):
      // it used to be swallowed, so a person saw the panel close and assumed
      // the old version was back. Two steps, two messages: the document did
      // not change at all, or it changed here but the server's record of the
      // restore did not land (the room still saves the content as usual).
      let restored = false;
      try {
        const rev = await window.host.documents.getRevision(savedDocId, v);
        cfg.restoreSnapshot((cfg.parseSnapshot || JSON.parse)(rev.snapshot));
        restored = true;
        await window.host.documents.restore(savedDocId, v);
      } catch (_) {
        try {
          toast(restored
            ? 'The version is back in the document, but version history could not record the restore.'
            : 'Could not restore that version. Nothing changed.', { tone: 'error' });
        } catch (_e) {}
      }
      setVh(null);
    };
    // Rename a checkpoint in place (label metadata only; the route gates it to
    // owner / write grant). Optimistic: the row updates immediately, the write
    // is best-effort — reopening the panel re-reads the truth.
    const commitRename = (v, label) => {
      const name = (label || '').trim().slice(0, 200) || null;
      setVh((s) => (s ? { ...s, edit: null, revs: (s.revs || []).map((r) => (r.version === v ? { ...r, label: name } : r)) } : s));
      try { const D = window.host && window.host.documents; if (D && D.renameRevision) D.renameRevision(savedDocId, v, name).catch(() => {}); } catch (_) {}
    };
    // Save as a top-level document in the user's library + seed its MAIN room.
    // fileDlg: { mode: 'save' | 'open', name?, docs? } — sandboxed iframes
    // can't window.prompt, so Save as / Open render REAL kit dialogs.
    const [fileDlg, setFileDlg] = useState(null);
    const doSave = async (saveName, asNew, destParent) => {
      // [KIT-FILE-ROOM] Save in a project file is a checkpoint of the live room into the project, now.
      if (cfg.fileRoom && !asNew) {
        if (saveName) meta.set('name', String(saveName).trim().slice(0, 200));
        setSaveMsg('Saving…');
        try {
          await cfg.fileRoom.save();
          markSaved();
          setSaveMsg('Saved'); setTimeout(() => setSaveMsg(null), 2500);
        } catch (e) { console.error('[collab-kit] project save failed', e); setSaveState('error'); setSaveMsg('Save failed'); setTimeout(() => setSaveMsg(null), 3000); }
        return;
      }
      if (!window.host || !window.host.documents) { setSaveMsg('Save unavailable here'); setTimeout(() => setSaveMsg(null), 2500); return; }
      const isCheckpoint = !!(docInfo && docInfo.isDocument && !asNew);
      // A plain Save on an existing document is a CHECKPOINT — skip it when
      // nothing changed since the last save (saveState only reaches 'dirty'
      // after an observed edit). A rename still counts as a change.
      if (isCheckpoint && saveState !== 'dirty' && !(saveName && saveName !== (meta.get('name') || ''))) {
        setSaveMsg('No changes'); setTimeout(() => setSaveMsg(null), 1500);
        return;
      }
      setSaveMsg('Saving…');
      try {
        const args = {
          snapshot: (dropPendingOverBudget(ydoc), cfg.projectSnapshot()),
          yjsState: u8ToB64(Y.encodeStateAsUpdate(ydoc)),
          yjsStateVector: u8ToB64(Y.encodeStateVector(ydoc)),
          name: (saveName || meta.get('name') || '').trim() || cfg.defaultName, mime: cfg.mime,
        };
        // plain Save on an EXISTING document = checkpoint it, not a copy
        if (isCheckpoint) args.docId = savedDocId;
        // Save as on an EXISTING project = clone the whole FOLDER (doc + media)
        // into an independent owned copy (ADR-0022); refs stay valid by name, so
        // the copy diverges without losing its media.
        else if (asNew && docInfo && docInfo.isDocument) args.cloneFrom = savedDocId;
        // Opt-in FOLDERLESS create (cfg.standaloneSave): the first save of a fresh
        // instance writes a bare top-level file (no project folder), room
        // `<fileId>:MAIN`. Used by the code editor for lightweight per-file docs.
        else if (cfg.standaloneSave) args.standalone = true;
        if (destParent) args.parentId = destParent; // "Save a copy" destination folder (from the host dialog)
        const res = await window.host.documents.save(args);
        // Rename the CURRENT doc on a plain Save / first Save — but NOT when saving a COPY of an
        // EXISTING document: a copy gives its name to the new folder (server-side) and leaves the
        // original (which we stay on) untouched. A FRESH instance's first save arrives through the
        // save-as dialog too (asNew), but there is no original to protect — the typed name IS this
        // document's name. Without this the header stayed "Untitled <noun>" after the first save.
        const firstSave = !(docInfo && docInfo.isDocument);
        if (saveName && (!asNew || firstSave)) meta.set('name', args.name);
        // Only the FIRST Save (a fresh instance becoming a document) binds this instance to the new room.
        // "Save a copy" of an existing document does NOT adopt — you stay editing the original.
        const becameDoc = !!(res && res.id && !(docInfo && docInfo.isDocument));
        if (becameDoc && cfg.onLinkDocument) { cfg.onLinkDocument(res.id, args.name); return; }
        if (becameDoc) {
          savedDocId = res.id;
          docInfo = { ...(docInfo || {}), isDocument: true, owned: true, id: res.id };
          installCheckpointing();
          notifyOpened();
        }
        // In sync now — clear any queued auto-checkpoint + flip the header to
        // "All changes saved". A COPY leaves the original's saved/dirty state alone.
        const wasCopy = asNew && !becameDoc;
        if (!wasCopy) markSaved();
        // Post-save hook (additive, optional): apps use it to refresh their
        // document's share-card thumbnail (host.content.setShareCard) so
        // saved projects get real covers everywhere. Never blocks the save.
        if (!wasCopy && typeof cfg.onDocumentSaved === 'function') {
          try { cfg.onDocumentSaved((res && res.id) || (docInfo && docInfo.id) || null); } catch (_) {}
        }
        setSaveMsg(wasCopy ? 'Copy saved' : 'Saved'); setTimeout(() => setSaveMsg(null), 2500);
      } catch (e) { console.error('[collab-kit] save failed', e); setSaveMsg('Save failed'); setTimeout(() => setSaveMsg(null), 3000); }
    };
    // Save a copy → the HOST "Save to…" dialog (destination folder + name, default = the workspace); the
    // existing kit name-only dialog is the fallback when the host has no saveDialog.
    const openSaveAs = async () => {
      setMenu(null);
      const D = window.host && window.host.documents;
      // " copy" belongs on a copy OF A SAVED DOCUMENT. The FIRST save of a
      // fresh instance routes through here too, and prefilling
      // "Website Relaunch copy" for a project that has never been saved
      // reads like the dialog lost the original.
      const base = (meta.get('name') || '').trim() || cfg.defaultName;
      const dflt = isDoc ? base + ' copy' : base;
      if (D && D.saveDialog) {
        let dest = null;
        try { dest = await D.saveDialog({ defaultName: dflt }); } catch (_) {}
        if (!dest) return; // cancelled
        return doSave(dest.name, true, dest.parentId);
      }
      setFileDlg({ mode: 'save', name: dflt });
    };
    // Commit an inline title rename. For a SAVED document, checkpoint with the new name so it propagates
    // to the workspace folder (the host applies args.name on checkpoint); a fresh instance just sets the
    // in-memory name (no save). doSave handles meta.set('name'), so don't pre-set it (else the change-skip
    // guard sees no diff and never checkpoints).
    const commitName = (raw) => {
      const v = (raw || '').trim(); setNameEdit(null); if (!v) return;
      if (isDoc) doSave(v, false); else meta.set('name', v);
    };
    // expose file actions for host-app keyboard shortcuts (⌘S/⇧⌘S/⌘O)
    fileApi.save = () => { setMenu(null); return isDoc ? doSave() : openSaveAs(); };
    fileApi.saveAs = openSaveAs;
    fileApi.open = () => openOpen();
    // Open… goes through the HOST's picker dialog (portal chrome): the widget
    // never sees the user's library — only the document the user picks.
    // (host.documents.list was removed for exactly this reason.)
    const openOpen = async () => {
      setMenu(null);
      const C = window.host && window.host.content;
      if (!C || !C.pick) { setSaveMsg('Open needs the portal'); setTimeout(() => setSaveMsg(null), 2500); return; }
      try {
        const picked = await C.pick({ accept: [cfg.mime], kinds: ['file'] });
        const it = picked && picked[0];
        if (!it || !it.id) return;
        await openDocById(it.id, it.name);
      } catch (e) {
        console.warn('[collab-kit] open failed', e);
        setSaveMsg('Open failed'); setTimeout(() => setSaveMsg(null), 2500);
      }
    };
    // Arm the emoji stamp AND close the menu, so the next canvas click places it.
    const react = (emoji) => { setStamp(stamp === emoji ? null : emoji); setMenu(null); };
    // Any open topbar menu closes on an outside pointerdown (and Escape) —
    // without unfollowing or otherwise acting on the click.
    useEffect(() => {
      if (!menu) return;
      const onDown = (e) => { if (!e.target.closest || !e.target.closest('.menu-wrap')) setMenu(null); };
      const onKey = (e) => { if (e.key === 'Escape') setMenu(null); };
      document.addEventListener('pointerdown', onDown, true);
      document.addEventListener('keydown', onKey);
      return () => { document.removeEventListener('pointerdown', onDown, true); document.removeEventListener('keydown', onKey); };
    }, [menu]);
    return html`<div class="topbar">
      ${/* File-level actions (save, open, export, preferences) live LEFT, with
          the document title — that is where a menu bar puts "File", and it
          keeps them out of the right-side cluster (comments, presence, the
          handle with Share), which is collaboration, a different mental category. The dropdown is
          left-anchored inline because every app's .menu rule is right:0. */ ''}
      <div class="menu-wrap">
        <button class="tb-btn menu-btn" title="Menu: save, open, export, preferences" onClick=${() => setMenu((m) => m === 'more' ? null : 'more')}><${Icon} k="menu" size=${16} /></button>
        ${menu === 'more' ? html`<div class="menu" style=${{ left: 0, right: 'auto' }}>
          ${cfg.menuExtraTop ? cfg.menuExtraTop(() => setMenu(null)) : null}
          ${/* cfg.hideMenuItems gates individual rows ('save' / 'saveAs' /
              'open' / 'history') for apps whose document model does not live
              in the room yet (the office ports keep their base file IMMUTABLE
              and save through their own export flows — the kit's Save would
              mint a document row from a placeholder snapshot). Default shows
              everything, so existing consumers are unaffected. */ ''}
          ${(cfg.hideMenuItems || []).includes('save') ? null : html`<button onClick=${() => { setMenu(null); isDoc ? doSave() : openSaveAs(); }}>${saveMsg || 'Save'}<span class="menu-kbd">⌘S</span></button>`}
          ${(cfg.hideMenuItems || []).includes('saveAs') ? null : html`<button onClick=${openSaveAs}>Save a copy…<span class="menu-kbd">⇧⌘S</span></button>`}
          ${(cfg.hideMenuItems || []).includes('open') ? null : html`<button onClick=${openOpen}>Open<span class="menu-kbd">⌘O</span></button>`}
          ${isDoc && !cfg.fileRoom && !(cfg.hideMenuItems || []).includes('history') ? html`<button onClick=${openVh}>Version history</button>` : null}
          ${(cfg.exportItems || []).map((it) => html`<button key=${it.label} onClick=${() => { setMenu(null); it.run(); }}>${it.label}${it.kbd ? html`<span class="menu-kbd">${it.kbd}</span>` : null}</button>`)}
          ${cfg.menuExtra ? cfg.menuExtra(() => setMenu(null)) : null}
        </div>` : null}
      </div>
      ${nameEdit !== null
        ? html`<input class="board-name editing" value=${nameEdit} autoFocus onChange=${(e) => setNameEdit(e.target.value)}
            onKeyDown=${(e) => { e.stopPropagation(); if (e.key === 'Enter') { commitName(nameEdit); } else if (e.key === 'Escape') setNameEdit(null); }}
            onBlur=${() => commitName(nameEdit)} />`
        : html`<span class="board-name" title="Rename" onClick=${() => setNameEdit(docName)}>${docName || ('Untitled ' + cfg.noun)}</span>`}
      ${/* NOTHING while you are simply typing. `dirty` is the normal state of a
            document being edited — it lasts up to the 90s debounce — and the
            old "Unsaved changes" read as a warning about work that was in fact
            already shared with every collaborator the instant it was typed.
            Only the durable checkpoint lags, so speak up for the write itself
            (and loudly when it fails). */ ''}
      ${/* NO save chip at all. "All changes saved" is the steady state of
            every healthy document, so a permanent label carried no
            information while crowding the one row the app's own name and
            controls live on; `dirty` and `saving` are equally uninteresting
            while they last. The one state that MATTERS - the write that
            failed - is not silently dropped with it: it raises a toast (see
            setSaveState), which is louder than the chip ever was and does
            not squat on the header for the 99% of the time nothing is
            wrong. */ ''}
      ${isDoc && isReader ? html`<span class="savestate" title="You have view access to this document">View only</span>` : null}
      ${center || null}
      <span class="spacer"></span>

      ${commentsMenuOn() ? (() => {
        const list = []; cthreads.forEach((t) => list.push(t));
        list.sort((a, b) => (a.ts || 0) - (b.ts || 0));
        const openN = list.filter((t) => !t.resolved).length;
        const shown = cmtFilter === 'all' ? list : list.filter((t) => !t.resolved);
        return html`<div class="menu-wrap">
          <button class=${'tb-btn tb-comments' + (menu === 'comments' ? ' on' : '')} title="Comments"
            onClick=${() => setMenu((m) => m === 'comments' ? null : 'comments')}>
            <${Icon} k="comment" size=${15} />${openN ? html`<span class="tb-badge">${openN}</span>` : null}
          </button>
          ${menu === 'comments' ? html`<div class="menu comments-menu">
            <div class="cm-head">
              <span class="cm-title">Comments</span><span class="spacer"></span>
              <div class="cm-filter">
                <button class=${cmtFilter === 'open' ? 'on' : ''} onClick=${() => setCmtFilter('open')}>Open</button>
                <button class=${cmtFilter === 'all' ? 'on' : ''} onClick=${() => setCmtFilter('all')}>All</button>
              </div>
            </div>
            ${shown.length ? html`<div class="cm-list">${shown.map((t) => {
              const f = threadFirst(t.id); const replies = Math.max(0, threadCount(t.id) - 1);
              const by = (f && f.by) || t.by || {};
              const place = rowPlace(t);
              return html`<div key=${t.id} class=${'cm-row' + (t.resolved ? ' resolved' : '')}
                onClick=${() => { openComment(t.id); setMenu(null); }}>
                <${Avatar} u=${by} cls="av sm" />
                <div class="cm-main">
                  <div class="cm-rowhead"><span class="cm-name">${by.name || 'Someone'}</span><span class="cm-time">${relTime(f ? f.ts : t.ts)}</span></div>
                  <div class="cm-text">${t.poll ? 'Poll' : (f ? f.text : '(no text)')}</div>
                  <div class="cm-meta">
                    ${place ? html`<${RowChip} place=${place} />` : (t.nodeId ? html`<span class="cm-tag">On element</span>` : null)}
                    ${replies ? html`<span class="cm-tag">${replies} ${replies === 1 ? 'reply' : 'replies'}</span>` : null}
                    ${t.resolved ? html`<span class="cm-tag done">Resolved</span>` : null}
                  </div>
                </div>
                <div class="cm-actions" onClick=${(e) => e.stopPropagation()}>
                  <button title=${t.resolved ? 'Reopen' : 'Resolve'} onClick=${() => toggleResolve(t.id)}><${Icon} k=${t.resolved ? 'undo' : 'check'} size=${14} /></button>
                  <button class="danger" title="Delete comment" onClick=${() => deleteThread(t.id)}><${Icon} k="trash" size=${14} /></button>
                </div>
              </div>`;
            })}</div>` : html`<div class="cm-empty">${cmtFilter === 'open' ? 'No open comments. Pick the Comment tool (C) and click the canvas to add one.' : 'No comments yet.'}</div>`}
            ${railMoveOffered() ? html`<div class="cm-move" title=${railSay('rail.moveHint')} style=${{ padding: '8px 4px 2px', borderTop: '1px solid var(--line, rgba(128,128,128,.25))' }}>
              <button class="tb-btn" disabled=${railMoving} onClick=${() => { railMove(); }}><${Icon} k="comment" size=${14} /> ${railSay('rail.move')}</button>
            </div>` : null}
          </div>` : null}
        </div>` ;
      })() : null}

      <div class="menu-wrap">
        <button class="presence" ref=${pileBtnRef} title=${follow ? 'Following ' + followName : 'People here' + (cfg.reactions === false ? '' : ' · react')}
          onClick=${() => setMenu((m) => m === 'users' ? null : 'users')}>
          ${/* LEFT-over-RIGHT stacking (descending z): the leftmost = most
              recently acting face sits ON TOP, so its busy ring / follow eye
              is never covered by the neighbor. */ ''}
          ${pile.map((u, i) => html`<${Avatar} key=${u.id} u=${u} style=${{ zIndex: 40 - i }} cls=${'av' + (follow === u.id ? ' following' : '') + (u.bot ? ' bot' : '') + (u.busy ? ' busy' : '')} />`)}
          ${pileContrib.map((c, i) => html`<${Avatar} key=${c.key} u=${c} style=${{ zIndex: 40 - pile.length - i }} cls=${'av contrib' + (follow === c.id ? ' following' : '') + (c.kind === 'agent' ? ' bot' : '')} />`)}
          ${pileMore > 0 ? html`<span class="av more">+${pileMore}</span>` : null}
        </button>
        ${menu === 'users' ? html`<div class="menu users-menu">
          ${cfg.reactions === false ? null : html`<div class="menu-reacts" style=${{ display: 'flex', gap: '2px', padding: '2px 6px 8px', marginBottom: '4px', borderBottom: '1px solid rgba(128,128,128,.16)' }}>
            <div class="reactbar" title="Pick an emoji, then click the canvas to place it">${['👍', '❤️', '🎉', '😂', '🔥', '❓'].map((e) => html`<button key=${e} class=${stamp === e ? 'armed' : ''} onClick=${() => react(e)}>${e}</button>`)}</div>
          </div>`}
          <div class="menu-lbl">${users.length} here now</div>
          ${users.map((u) => html`<div key=${u.id} class="user-row">
            <${Avatar} u=${u} cls=${'av' + (u.bot ? ' bot' : '')} />
            <span class="user-name">${u.name}${u.id === me.id ? ' (you)' : ''}</span>
            ${u.bot ? html`<span class="agent-tag">agent</span>` : null}
            ${u.id !== me.id ? html`<button class=${'follow-eye' + (follow === u.id ? ' on' : '')}
              title=${follow === u.id ? 'Stop following' : 'Follow ' + (u.name || 'them')}
              onClick=${() => setFollow(follow === u.id ? null : u.id)}><${Icon} k="eye" size=${14} /></button>` : null}
          </div>`)}
          ${contribs.length ? html`<div class="menu-lbl">Contributed</div>
          ${contribs.slice(0, 8).map((c) => html`<div key=${c.key} class="user-row">
            <${Avatar} u=${c} cls=${'av contrib' + (follow === c.id ? ' following' : '') + (c.kind === 'agent' ? ' bot' : '')} />
            <span class="user-main">
              <span class="user-name">${c.name || (c.kind === 'agent' ? 'Agent' : 'Someone')}
                ${c.kind === 'agent' ? html`<span class="agent-tag">agent</span>` : null}</span>
              <span class="user-sub">last active ${relTime(c.lastTs)}</span>
            </span>
            ${c.id !== me.id ? html`<button class=${'follow-eye' + (follow === c.id ? ' on' : '')}
              title=${follow === c.id ? 'Stop following' : 'Follow ' + (c.name || 'agent')}
              onClick=${() => setFollow(follow === c.id ? null : c.id)}><${Icon} k="eye" size=${14} /></button>` : null}
          </div>`)}` : null}
          <div class="menu-sep"></div>
          <button class=${'user-row anim-row' + (animOn ? ' on' : '')} title="Play a short reveal animation when an assistant edits" onClick=${() => { const next = !animOn; setRevealPref(next); setAnimOn(next); }}>
            <${Icon} k="sparkles" size=${14} />
            <span class="user-name">Animate assistant edits</span>
            <span class="anim-state">${animOn ? 'On' : 'Off'}</span>
          </button>
        </div>` : null}
      </div>

      ${/* THE HANDLE: Share is its first row (see the note above Topbar). */ ''}
      <div class="menu-wrap ck-handle">
        <button type="button" class="ck-grip" title="Share and more" aria-label="Share and more" aria-haspopup="menu" aria-expanded=${menu === 'handle' ? 'true' : 'false'}
          onClick=${() => { setShareNote(null); setMenu((m) => (m === 'handle' ? null : 'handle')); }}><${Icon} k="grip" size=${15} /></button>
        ${menu === 'handle' ? html`<div class="menu share-menu ck-grip-menu" role="menu" aria-label="Share and more">
          ${shareMenu
            ? shareMenu.map((it) => html`<button key=${it.label} role="menuitem" onClick=${() => { setMenu(null); try { it.onClick && it.onClick(); } catch (_) {} }}>${it.icon ? html`<${Icon} k=${it.icon} size=${14} />` : null}<span>${it.label}</span></button>`)
            : html`<button role="menuitem" class="ck-share" onClick=${openShare}><${Icon} k="share2" size=${14} /><span>Share</span></button>
              ${isDoc ? html`<button role="menuitem" class="ck-copy-link" onClick=${() => { copyTxt(appBaseUrl() + '/w/' + roomContentId); setMenu(null); toast('Link copied'); }}><${Icon} k="link" size=${14} /><span>Copy ${cfg.noun} link</span></button>` : null}
              ${shareNote === 'unsaved' ? html`<div class="menu-note" role="status">Save this ${cfg.noun} to your files first, from the menu on the left. Then it can be shared.</div>` : null}
              ${shareNote === 'nohost' ? html`<div class="menu-note" role="status">Sharing is not available here. You can copy the link.</div>` : null}`}
        </div>` : null}
      </div>

      ${fileDlg ? html`<div class="vh-overlay" onClick=${() => setFileDlg(null)}>
        <div class="vh-panel" onClick=${(e) => e.stopPropagation()}>
          <div class="vh-head"><b>Save a copy</b><span class="spacer"></span><button class="vh-x" onClick=${() => setFileDlg(null)}>✕</button></div>
          <div class="fd-body">
            <input class="fd-name" autoFocus value=${fileDlg.name}
              onKeyDown=${(e) => { e.stopPropagation(); if (e.key === 'Enter') { setFileDlg(null); doSave(fileDlg.name, true); } if (e.key === 'Escape') setFileDlg(null); }}
              onChange=${(e) => setFileDlg({ ...fileDlg, name: e.target.value })} />
            <button class="fd-go" onClick=${() => { setFileDlg(null); doSave(fileDlg.name, true); }}>Save</button>
          </div>
        </div>
      </div>` : null}
      ${vh ? html`<div class="ckvh-ov" onClick=${() => setVh(null)}>
        <div class="ckvh-panel" onClick=${(e) => e.stopPropagation()}>
          <div class="ckvh-head">HISTORY<span class="spacer"></span><button class="ckvh-x" title="Close" onClick=${() => setVh(null)}>✕</button></div>
          <div class="ckvh-list">
          ${vh.revs === null ? html`<div class="ckvh-empty">Loading…</div>`
            : (!vh.revs.length ? html`<div class="ckvh-empty">No saved versions yet. Checkpoints are created automatically as you edit.</div>`
              : vh.revs.map((r) => {
                  const who = vhWho(r);
                  const editing = vh.edit === r.version;
                  const created = r.command === 'create';
                  const restored = /restore/.test(r.command || '');
                  return html`<div key=${r.version} class="ckvh-item" title=${r.editedByName ? 'Edited by ' + r.editedByName : undefined}>
                    <span class=${'ckvh-av' + (who.agent ? ' agent' : '')}>${who.agent
                      ? html`<svg viewBox="0 0 16 16" width="11" height="11" aria-hidden="true" dangerouslySetInnerHTML=${{ __html: '<path d="M8 2.4l1.05 2.55L11.6 6l-2.55 1.05L8 9.6 6.95 7.05 4.4 6l2.55-1.05z" fill="currentColor"/>' }} />`
                      : html`${vhInitials(who.realName)}${who.avatar ? html`<img src=${who.avatar} alt="" onError=${(e) => { e.target.style.display = 'none'; }} />` : null}`}</span>
                    <div class="ckvh-main">
                      ${editing
                        ? html`<input class="ckvh-in" autoFocus value=${vh.editVal ?? (r.label || '')} placeholder="Name this version"
                            onInput=${(e) => setVh((s) => (s ? { ...s, editVal: e.target.value } : s))}
                            onKeyDown=${(e) => { e.stopPropagation(); if (e.key === 'Enter') commitRename(r.version, e.target.value); if (e.key === 'Escape') setVh((s) => (s ? { ...s, edit: null } : s)); }}
                            onBlur=${(e) => commitRename(r.version, e.target.value)} />`
                        : html`<div class=${'ckvh-title' + (r.label ? '' : ' dim')} title=${r.label || undefined}>${r.label || vhFmt(r.createdAt)}</div>`}
                      <div class="ckvh-meta"><span>${who.name}</span><span class="ckvh-dot">·</span><span>${vhRel(r.createdAt)}</span>
                        ${created ? html`<span class="ckvh-tag">created</span>` : (restored ? html`<span class="ckvh-tag">restored</span>` : null)}</div>
                    </div>
                    ${vh.busy === r.version ? html`<span class="ckvh-busy">Restoring…</span>`
                      : (((docInfo && docInfo.owned) || !isReader) && !editing ? html`<button class="ckvh-more" aria-label="More actions" aria-expanded=${vh.menu === r.version}
                          onClick=${(e) => { e.stopPropagation(); setVh((s) => (s ? { ...s, menu: s.menu === r.version ? null : r.version } : s)); }}>
                          <svg viewBox="0 0 16 16" width="15" height="15" fill="currentColor" aria-hidden="true" dangerouslySetInnerHTML=${{ __html: '<circle cx="8" cy="3.1" r="1.35"/><circle cx="8" cy="8" r="1.35"/><circle cx="8" cy="12.9" r="1.35"/>' }} /></button>` : null)}
                    ${vh.menu === r.version ? html`
                      <div class="ckvh-mbk" onClick=${(e) => { e.stopPropagation(); setVh((s) => (s ? { ...s, menu: null } : s)); }}></div>
                      <div class="ckvh-menu" onClick=${(e) => e.stopPropagation()}>
                        ${docInfo && docInfo.owned ? html`<button onClick=${() => { setVh((s) => (s ? { ...s, menu: null } : s)); restoreVersion(r.version); }}>Restore this version</button>` : null}
                        <button onClick=${() => setVh((s) => (s ? { ...s, menu: null, edit: r.version, editVal: r.label || '' } : s))}>${r.label ? 'Rename this version' : 'Name this version'}</button>
                      </div>` : null}
                  </div>`;
                }))}
          </div>
        </div>
      </div>` : null}
    </div>`;
  }

  return {
    me, aw, avatarSrc, Avatar, Icon, genId, u8ToB64, isReader,
    useAwareness, peerStates, queueCur, setPresence, publishViewport, useFollowViewport,
    // Agent-activity viz: follow an agent's work, react to settled edits
    // (reveal animations), and read the persistent contributor rollup.
    useFollowAgent, useRestoreFollow, setStoredFollow, getStoredFollow, onAgentReveal, revealEnabled, mergedAgents,
    contributors: () => {
      const out = [];
      if (contribMap) contribMap.forEach((v, k) => { if (v) out.push({ key: k, ...v }); });
      return out.sort((a, b) => (b.lastTs || 0) - (a.lastTs || 0));
    },
    meta, cthreads, cmsgs, cvotes,
    // [RAIL] null without `cfg.discussion`. `rail`: a promise of the host's answer; `railStore()`: the store while
    // the project's comments are in Chat, else null; `fileMaps`: always the document's own maps (the move reads them).
    rail: railReady, railStore: () => railState.store, fileMaps: { cthreads: yThreads, cmsgs: yMsgs, cvotes },
    onRailMode: (fn) => { railState.modeSubs.add(fn); return () => railState.modeSubs.delete(fn); },
    /* Subscribe to "open this thread", fired by the topbar comments list.
       The canvas Comments layer registers itself the same way; an app that
       does NOT mount that layer (threads anchored to its own objects rather
       than to a canvas position) had no way to hear the click at all, so the
       menu row simply did nothing. Returns an unsubscribe. */
    onOpenComment: (fn) => { commentOpeners.add(fn); return () => commentOpeners.delete(fn); },
    // Open a NEW comment at a place the app names, without a press on the stage (see openDraftAt). `where` is
    // `{ grp, place }` or `{ x, y, nodeId? }`; true when the box opened.
    openDraftAt,
    // Pop a thread open programmatically (agent-created comments, the topbar
    // list) — pans to the pin via cfg.focusWorld and opens its popover.
    openComment,
    // Persistent agent-activity audit trail (in-doc, rides snapshots → version
    // history). `agentLog()` → [{actor,cmd,ts}]; `recordAgentEntry` lets a widget
    // log a richer entry (e.g. with a target) directly.
    agentLog: () => (agentLog ? agentLog.toArray() : []),
    recordAgentEntry,
    roomContentId, getDocId: () => savedDocId, getDocInfo: () => docInfo, getSaveState: () => saveState, saveListeners, initDocumentMode, openDocById,
    /** Checkpoint NOW rather than waiting out the debounce — what ⌘S should do
     *  in an autosaving app. No-op when there is nothing pending. */
    saveNow: async () => {
      if (checkpointTimer) { clearTimeout(checkpointTimer); checkpointTimer = null; }
      if (checkpointNow) await checkpointNow();
    },
    // The sync gate: apps read `gate.state` to render their connecting /
    // cannot-connect surface and MUST NOT accept edits while !gate.canEdit().
    gate,
    // Shareable /w/ link for a SAVED document (null until saved). copyLink
    // copies it to the clipboard (clipboard API with an execCommand fallback).
    shareLink: () => { try { return (docInfo && docInfo.isDocument && roomContentId) ? (appBaseUrl() + '/w/' + roomContentId) : null; } catch (_) { return null; } },
    copyLink: () => {
      let url = null; try { url = (docInfo && docInfo.isDocument && roomContentId) ? (appBaseUrl() + '/w/' + roomContentId) : null; } catch (_) {}
      if (!url) return null;
      try { const p = navigator.clipboard && navigator.clipboard.writeText && navigator.clipboard.writeText(url); if (p && p.then) p.catch(() => {}); }
      catch (_) { try { const ta = document.createElement('textarea'); ta.value = url; document.body.appendChild(ta); ta.select(); document.execCommand('copy'); document.body.removeChild(ta); } catch (_) {} }
      return url;
    },
    // "New document": detach from any adopted document. With room-binding
    // (cfg.onUnlinkDocument) the instance leaves the document's room and reloads
    // into a fresh blank scratch room; otherwise just drop the identity in place
    // (the next Save creates a fresh document).
    resetDocumentIdentity: () => {
      // Detaching from the document → unbind host.content back to a per-instance
      // scratch folder so the new blank doc doesn't write into the old project.
      try { const D = window.host && window.host.documents; if (D && D.unbind) D.unbind(); } catch (_) {}
      if (cfg.onUnlinkDocument) { cfg.onUnlinkDocument(); return; }
      savedDocId = roomContentId;
      docInfo = { isDocument: false };
      setSaveState('idle');
    },
    /** Transient message (see the toast section). `toast(msg, { tone: 'error' })`. */
    toast,
    addThread, addMsg, toggleResolve, deleteThread, votePoll, pollTallies,
    Topbar, Cursors, AgentCursors, RevealTraces, Reactions, StampLayer, Comments: disc ? SwitchedComments : FileComments,
    file: fileApi, // save/saveAs/open — registered by Topbar, for app shortcuts
    versions, // getHistory / getVersion / checkpoint — agent version-history surface
  };
}
