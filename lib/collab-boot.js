/*
 * Shared collab BOOT harness for VANILLA (non-React) project widgets —
 * deck / tracker / guitarro. The collab-kit (collab-kit.js) is React, but these
 * widgets own a vanilla body; this helper bridges the two:
 *
 *   1. loads the collab runtime (React + htm + Yjs + Hocuspocus from esm.sh —
 *      one Yjs instance, shared with the kit so CRDT identity holds);
 *   2. opens an EXISTING `<base>:<code>` room token into a Y.Doc + provider;
 *   3. builds the kit with the widget's cfg (mime / projectSnapshot / … ) and
 *      supplies the document-linking glue (onLinkDocument / onUnlinkDocument =
 *      remember the room per canvas item + reload, exactly like docs/index.html);
 *   4. mounts the kit's React Topbar into a host element (this is ALSO what
 *      populates kit.file.* for ⌘S/⌘O), leaving the widget body vanilla.
 *
 * The widget supplies a cfg whose applySnapshot/restoreSnapshot/projectSnapshot
 * read+write ITS Yjs types, plus observeTargets so checkpoints fire on edits.
 *
 *   const c = await bootCollab(tok, { instanceId, linkKey, header, cfg });
 *   const c = await bootCollab(tok, { ..., room: { ydoc, provider }, cfg: { ..., fileRoom } });   // a project file
 *   await c.ready;                 // document mode resolved AND the room synced (never on a timer)
 *   // c = { kit, ydoc, Y, provider, react, ready, mountChrome }
 *
 * `cfg` may be an object OR a factory `({ ydoc, Y }) => cfg` — use the factory
 * when the cfg needs the Yjs types it builds on (projectSnapshot reads them,
 * observeTargets lists them), since the doc is created HERE.
 *
 * The room a fresh instance should JOIN (scratch vs a saved/linked document) is
 * decided in the widget's index.html before app boot — use linkedRoomKey() to
 * read the per-item link there.
 */
import { createCollabKit } from './collab-kit.js';

/** localStorage key holding the document room a canvas item is linked to. */
export function linkedRoomKey(linkKey, itemId) { return linkKey + ':linkedRoom:' + itemId; }
/** localStorage flag: the next boot of this item should start a BLANK scratch. */
export function blankOnBootKey(linkKey, itemId) { return linkKey + ':blankOnBoot:' + itemId; }

let _runtime = null;
/** Load (once) React + htm + Yjs + Hocuspocus. Yjs is a single shared instance. */
export async function loadCollabRuntime() {
  if (_runtime) return _runtime;
  const Rns = await import('https://esm.sh/react@18.3.1');
  const React = Rns.default || Rns;
  const { createRoot } = await import('https://esm.sh/react-dom@18.3.1/client?deps=react@18.3.1');
  const html = (await import('https://esm.sh/htm@3')).default.bind(React.createElement);
  const Y = await import('yjs');
  const { HocuspocusProvider } = await import(
    '@hocuspocus/provider'
  );
  _runtime = { React, createRoot, html, Y, HocuspocusProvider };
  return _runtime;
}

export async function bootCollab(tok, opts = {}) {
  const { instanceId, linkKey, header } = opts;
  const rt = await loadCollabRuntime();
  const { React, createRoot, html, Y, HocuspocusProvider } = rt;

  // [KIT-FILE-ROOM] (2026-11-26) `opts.room = { ydoc, provider }`: a room the app already opened, a CASFS file room
  // (`file:<projectId>/<fileId>`) through shared/casfs/file-rooms.js `openFileRoom`, whose own mint closure re-mints
  // every reconnect WITH the file binding. This harness then makes no provider of its own and mints nothing: the
  // `room`-scope closure below would drop the binding, and the token route refuses a file room without one.
  const given = opts.room && opts.room.ydoc ? opts.room : null;
  const ydoc = given ? given.ydoc : new Y.Doc();
  let provider = given ? (given.provider || null) : null;
  // Collab JWTs are SHORT-LIVED (5 min) and SINGLE-USE (jti replay guard) — a provider that
  // replays its boot-time token dies PERMANENTLY on the first reconnect (token_replay loop;
  // the widget silently sits on its blank boot seed forever). The boot token rides exactly
  // once; every later connection attempt mints FRESH via host.collab.getToken, with in-flight
  // dedup (mint rate is bounded by the provider's reconnect backoff). On a mint failure we
  // return the LAST token rather than throw — a throw inside the provider's sendToken()
  // stalls the attempt until the pod's 30s idle timeout, while a replay-rejected token fails
  // fast into the next backoff attempt. NOTE the (scope, scopeId) split: tok.roomId is the
  // Hocuspocus DOCUMENT NAME `<scope>:<scopeId>` — the earlier version passed the whole
  // roomId as scopeId ('room' scope doubled the prefix), so every re-mint 400'd server-side
  // and reconnects replayed the consumed boot token forever.
  const _mint = { boot: tok.token || 'dev', last: tok.token || 'dev', inflight: null };
  const _ridx = String(tok.roomId || '').indexOf(':');
  const _scope = _ridx > 0 ? String(tok.roomId).slice(0, _ridx) : null;
  const _scopeId = _ridx > 0 ? String(tok.roomId).slice(_ridx + 1) : null;
  const freshToken = () => {
    if (_mint.boot) { const t = _mint.boot; _mint.boot = null; return t; }
    const C = typeof window !== 'undefined' && window.host && window.host.collab;
    if (!C || !C.getToken || !_scope) return _mint.last;
    if (!_mint.inflight) {
      _mint.inflight = C.getToken(_scope, _scopeId)
        .then((t) => { if (t && t.token) _mint.last = t.token; return _mint.last; })
        .catch(() => _mint.last)
        .finally(() => { _mint.inflight = null; });
    }
    return _mint.inflight;
  };
  if (!given) {
    try {
      provider = new HocuspocusProvider({ url: tok.wsUrl, name: tok.roomId, token: freshToken, document: ydoc });
    } catch (e) { console.warn('[collab-boot] provider offline:', e && e.message); }
  }

  // cfg may need the Yjs types it builds on — resolve it with the doc in hand.
  const cfg = typeof opts.cfg === 'function' ? opts.cfg({ ydoc, Y }) : (opts.cfg || {});
  const lk = (id) => linkedRoomKey(linkKey, id);
  const bk = (id) => blankOnBootKey(linkKey, id);

  const kit = createCollabKit({ React, html, Y, ydoc, provider, tok }, Object.assign({
    // Document = the collab room, not the widget instance: opening/saving a
    // document re-points THIS instance's room at <docId>:MAIN (remembered per
    // canvas item) and reloads into it — everyone who opens it edits live.
    onLinkDocument: (id) => {
      try { if (instanceId) localStorage.setItem(lk(instanceId), id); } catch (_) {}
      location.reload();
    },
    onUnlinkDocument: () => {
      try {
        if (instanceId) { localStorage.removeItem(lk(instanceId)); localStorage.setItem(bk(instanceId), '1'); }
      } catch (_) {}
      location.reload();
    },
    // Vanilla widgets have no canvas affine — kit overlays default to identity.
    useTransform: cfg.useTransform || (() => [0, 0, 1]),
    screenToWorld: cfg.screenToWorld || ((s) => ({ x: s.x, y: s.y })),
  }, cfg));

  // Mount the kit's React header chrome. `center` injects the widget's own
  // controls between the name and the reactbar. Rendering the Topbar also
  // registers kit.file.{save,saveAs,open} for keyboard shortcuts.
  let chromeRoot = null;
  function mountChrome(center) {
    if (!header || chromeRoot) return;
    header.classList.add('ckit');
    chromeRoot = createRoot(header);
    function Chrome() {
      const [stamp, setStamp] = React.useState(null);
      const [follow, setFollow] = React.useState(null);
      return html`<${kit.Topbar} stamp=${stamp} setStamp=${setStamp} follow=${follow} setFollow=${setFollow}
        center=${typeof center === 'function' ? center({ React, html }) : (center || null)} />`;
    }
    chromeRoot.render(html`<${Chrome} />`);
  }

  // Enter document mode (idempotent), then honor a pending "New → blank" request.
  // [S-679] (2026-11-13) `ready` MEANS SYNCED: it resolves only once the room's stored state has been applied
  // (or the server has answered that there is none). initDocumentMode now waits on every path; the explicit
  // gate wait below states the contract here too, so a consumer never has to re-derive it. Until this date a
  // scratch room (every unsaved window) resolved `ready` before the provider synced, and the apps that read
  // it as "the room is here" (the EDA app, Guitar Tuner, Stride, CRM, the starter template, the craft shell)
  // saw an empty room, seeded or merged over it, and replaced the stored project.
  const ready = (async () => {
    try { await kit.initDocumentMode(); } catch (_) {}
    try { if (kit.gate && kit.gate.whenSynced) await kit.gate.whenSynced(); } catch (_) {}
    try {
      if (instanceId && localStorage.getItem(bk(instanceId))) {
        localStorage.removeItem(bk(instanceId));
        // NEVER blank a room that already holds a document. `onUnlinkDocument` clears only the CLIENT-side
        // link (localStorage) and then reloads, but room resolution uses the SERVER-side link — so the
        // instance can rejoin the very document it thought it had unlinked, still carrying this flag. Blanking
        // then pushes the empty starter over a real design, and because the kit's cold-seed is gated on
        // `isEmpty()`, the saved revision can never restore afterwards: the loss is permanent.
        // A blank request is only ever valid for a room with nothing in it.
        const roomEmpty = typeof cfg.isEmpty === 'function' ? !!cfg.isEmpty() : true;
        if (!roomEmpty) {
          console.warn('[collab] blank-on-boot IGNORED — this room already holds a document');
        } else if (typeof cfg.blankDocument === 'function') {
          cfg.blankDocument();
        }
      }
    } catch (_) {}
  })();

  return { kit, ydoc, Y, provider, react: rt, ready, mountChrome };
}
