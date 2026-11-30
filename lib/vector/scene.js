/**
 * Vector-editor scene graph — a Yjs nested tree.
 *
 * `nodes` is a FLAT `Y.Map<id, Y.Map>`: every node (frame/group/shape/path/
 * text/image) is its OWN sub-`Y.Map` so two users editing different props of the
 * same node merge field-by-field (NOT the board's whole-object replace, which is
 * fine for sticky notes but would clobber inspector edits here). The tree is
 * reconstructed from each node's `parent` (id|null) + numeric `order` (sibling
 * sort key, ties broken by id). `path` geometry (`anchors`) is the ONE field
 * kept as a plain-array replace — drag-heavy, so one undo step per committed edit.
 *
 * The pure helpers (orderBetween / buildTree / worldTopLeft) are exported for
 * unit tests; `createScene({ Y, ydoc, clientId })` wires them onto a doc.
 */

// ---------------------------------------------------------------- pure ----

/**
 * A numeric `order` strictly between two siblings (null = no neighbour that
 * side). Reorder/reparent = ONE node write (no renumber storms). Concurrent
 * same-gap inserts collide on the value → resolved by the id tiebreak in sorts.
 * (Float precision exhausts after ~50 inserts in the same gap → the scene
 * auto-renormalizes the run to integers on the next order write; see
 * `needsOrderRenorm` / `maybeRenormOrders`.)
 */
export function orderBetween(before, after) {
  if (before == null && after == null) return 0;
  if (before == null) return after - 1;
  if (after == null) return before + 1;
  return (before + after) / 2;
}

/** True if `n`'s parent chain reaches the root without a cycle or dangling ref. */
export function chainOk(n, byId) {
  const seen = new Set();
  let cur = n;
  while (cur && cur.parent != null) {
    if (seen.has(cur.id)) return false; // cycle
    seen.add(cur.id);
    cur = byId[cur.parent];
    if (!cur) return false; // dangling parent
  }
  return true;
}

/**
 * The TOPMOST members of a selection: any id that has an ANCESTOR also in the
 * selection is dropped.
 *
 * A move applies its delta to each selected node's own x/y, and moving a
 * container already carries its whole subtree. So a selection holding BOTH a
 * group and something inside it moved the inner node TWICE — it ran away at
 * double speed and the group's internal layout tore apart (found live:
 * dragging a callout group together with its own underline; the underline
 * outran the numeral and the two came apart). Filtering to the topmost is what
 * "move the selection" has always meant, and it is what every editor does.
 *
 * Pure and order-preserving. Guarded against cycles and dangling parents: an
 * id whose chain cannot be walked is treated as topmost, because nothing
 * proves an ancestor of it is selected, and a node that is silently refused a
 * move is a worse failure than one that moves once.
 */
export function topmostIds(ids, byId) {
  const set = ids instanceof Set ? ids : new Set(ids);
  const out = [];
  for (const id of set) {
    let cur = byId[id];
    let covered = false;
    for (let hops = 0; cur && cur.parent != null && hops < 64; hops++) {
      // a chain that walks back to the node itself is a CYCLE, i.e. corrupt
      // data. Treat the node as topmost: moving it once is recoverable,
      // silently refusing to move a selected node is not.
      if (cur.parent === id) break;
      if (set.has(cur.parent)) { covered = true; break; }
      cur = byId[cur.parent];
    }
    if (!covered) out.push(id);
  }
  return out;
}

const sortSibs = (arr) =>
  arr.slice().sort((a, b) => (a.order - b.order) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

/**
 * True when any adjacent sibling gap can no longer host a strict midpoint —
 * i.e. the NEXT `orderBetween` insert there would collide (1-ULP gap) or two
 * siblings already tie. Checked proactively after every order write so the
 * run renormalizes BEFORE a collision ever lands in the doc.
 */
export function needsOrderRenorm(sibs) {
  const s = sortSibs(sibs);
  for (let i = 1; i < s.length; i++) {
    const a = s[i - 1].order, b = s[i].order;
    if (!(a < b)) return true; // tie or inversion — id tiebreak is deciding
    const mid = (a + b) / 2;
    if (!(mid > a && mid < b)) return true; // gap too small for one more insert
  }
  return false;
}

/** Patches renumbering a sibling run to integers 0..n-1, preserving visual order. */
export function renormOrderPatches(sibs) {
  const out = {};
  sortSibs(sibs).forEach((n, i) => { if (n.order !== i) out[n.id] = { order: i }; });
  return out;
}

/**
 * Reconstruct the tree from a flat `{id: node}` map → root-level nodes (each
 * with a sorted `.children` array). A node whose chain cycles or dangles is
 * re-rooted (read-time cycle guard — no CRDT-level constraint needed).
 */
export function buildTree(byId) {
  const kids = { root: [] };
  for (const n of Object.values(byId)) {
    const p = chainOk(n, byId) && n.parent != null ? n.parent : 'root';
    (kids[p] || (kids[p] = [])).push(n);
  }
  const attach = (n) => ({ ...n, children: sortSibs(kids[n.id] || []).map(attach) });
  return sortSibs(kids.root).map(attach);
}

/**
 * A node's world top-left (translation-only — sums local x/y up the chain). Used
 * to rebake local coords on reparent so a node stays put between unrotated
 * containers (the common case; rotated-parent rebake is a later refinement).
 */
export function worldTopLeft(id, byId) {
  let x = 0, y = 0, p = id;
  const seen = new Set();
  while (p != null && byId[p] && !seen.has(p)) {
    seen.add(p);
    x += byId[p].x || 0;
    y += byId[p].y || 0;
    p = byId[p].parent;
  }
  return { x, y };
}

/** Base fields for a new node of `type` (geometry is local to the parent). */
export function nodeDefaults(type) {
  const base = {
    type, parent: null, name: '', x: 0, y: 0, w: 100, h: 100, rotation: 0,
    visible: true, locked: false, opacity: 1, blend: 'normal',
    fills: [{ type: 'solid', color: '#c7ceea', opacity: 1 }],
    strokes: [], effects: [],
  };
  if (type === 'frame') return { ...base, name: 'Frame', w: 400, h: 300, clip: true, cornerRadius: 0, fills: [{ type: 'solid', color: '#ffffff', opacity: 1 }] };
  if (type === 'group') return { ...base, name: 'Group', fills: [] };
  if (type === 'rect') return { ...base, name: 'Rectangle', cornerRadius: 0 };
  if (type === 'ellipse') return { ...base, name: 'Ellipse' };
  if (type === 'line') return { ...base, name: 'Line', h: 0, fills: [], strokes: [{ color: '#1f2430', weight: 2 }] };
  if (type === 'polygon') return { ...base, name: 'Polygon', pointCount: 6 };
  if (type === 'cross') return { ...base, name: 'Cross' };
  if (type === 'star') return { ...base, name: 'Star', pointCount: 5, innerRadius: 0.4 };
  if (type === 'path') return { ...base, name: 'Path', closed: false, anchors: [], fills: [], strokes: [{ color: '#1f2430', weight: 2 }] };
  if (type === 'text') return { ...base, name: 'Text', w: 200, h: 48, text: 'Text', fontSize: 24, fontFamily: 'Inter', fontWeight: 400, align: 'left', valign: 'top', lineHeight: 1.3, letterSpacing: 0, sizing: 'auto', textPad: 8, fills: [{ type: 'solid', color: '#1f2430', opacity: 1 }] };
  if (type === 'image') return { ...base, name: 'Image', src: '', objectFit: 'cover', fills: [] };
  if (type === 'media') return { ...base, name: 'Media', assetId: null, objectFit: 'cover', fills: [], w: 480, h: 270 };
  return base;
}

// ------------------------------------------------------------- factory ----

export function createScene({ Y, ydoc, clientId, extraUndoTargets = [] }) {
  const nodes = ydoc.getMap('nodes');
  const meta = ydoc.getMap('meta');
  // Track only LOCAL (null-origin) edits to `nodes` and its nested sub-maps.
  // ignoreRemoteMapChanges: undo reverts a tracked key even when an UNTRACKED
  // origin (the auto-layout engine's derived-geometry writes, or a peer)
  // touched it since — without it, Yjs "protects" such content and undoing a
  // node creation that the engine reflowed becomes a silent no-op.
  // extraUndoTargets lets a widget put MORE shared types (e.g. the video
  // editor's timeline maps) into the SAME history, so node + timeline edits
  // interleave in one undo stack.
  // WHO MADE THIS EDIT. A scene write carries an origin so the undo layer can
  // tell the human's own edits from an agent's. Agents have real identities, so
  // each gets ONE stable origin object (collab-kit already recognises `.agent`
  // on an origin and skips contributor attribution for it).
  class AgentOrigin {
    constructor(actor) { this.agent = (actor && actor.id) || 'agent'; this.actor = actor || null; }
  }
  const agentOrigins = new Map(); // agent id → its ONE origin instance
  const agentUndos = new Map();   // agent id → that agent's own history
  const originFor = (actor) => {
    const key = (actor && actor.id) || 'agent';
    let o = agentOrigins.get(key);
    if (!o) {
      o = new AgentOrigin(actor);
      agentOrigins.set(key, o);
      // open its history NOW, before the first write lands (see agentUndoFor)
      agentUndos.set(key, new Y.UndoManager([nodes, ...extraUndoTargets], { trackedOrigins: new Set([o]), ignoreRemoteMapChanges: true }));
    }
    return o;
  };
  let writeOrigin = null; // null = this human, an AgentOrigin = that agent
  // The human's history tracks their OWN edits AND every agent edit made in
  // this tab: "an agent just changed my document" is exactly when you reach
  // for ⌘Z. Yjs matches a tracked origin by identity OR by constructor, so
  // listing the class covers every agent.
  const undo = new Y.UndoManager([nodes, ...extraUndoTargets], { trackedOrigins: new Set([null, AgentOrigin]), ignoreRemoteMapChanges: true });
  // An agent undoing its OWN work is a different stack: scoped to that one
  // agent's origin, so it can walk back what IT did without touching the
  // human's edits (or another agent's).
  //
  // Opened when the agent FIRST WRITES, not when something first asks for the
  // stack — a Y.UndoManager only sees transactions that happen after it is
  // constructed, so building it lazily on `agentUndo()` would hand the agent
  // an empty history of everything it had already done.
  const agentUndoFor = (actor) => {
    const o = originFor(actor);
    return agentUndos.get(o.agent);
  };
  // ONE USER ACTION = ONE UNDO STEP. Every mutation below seals its own step,
  // which is right for a direct edit and wrong for anything COMPOSITE: a
  // script that scales eight objects wrote eight steps, so ⌘Z put one object
  // back and left the other seven transformed — "undo doesn't go back to the
  // original state". `batch()` suspends the per-write seal for the duration of
  // a composite action and seals once at the end. Re-entrant (nested batches
  // collapse into the outermost), and a throw still seals.
  //
  // Suppressing the explicit seal is only HALF the job. Yjs starts a new stack
  // item on its own once `captureTimeout` (500ms) passes between writes, so a
  // gesture with any pause in it split anyway even though every write said
  // capture:false — ⌘Z after a slow Scale drag rewound to the pause, not to
  // the original size. A hold therefore also parks the timeout, and restores
  // it on release. (lib0 binds `Date.now` at import, so this clock is the real
  // one — the timeout can't be faked away in a test, only `lastChange` can.)
  let captureDepth = 0;
  let heldTimeout = null;
  // stopCapturing ITSELF is suppressed inside a hold. Callers sprinkle it at
  // the end of their own sub-steps (a resize's pointerup, a text-flow link),
  // and one of those firing mid-gesture would split the very step the hold
  // exists to keep whole. The hold's own release uses the raw method.
  const rawStop = undo.stopCapturing.bind(undo);
  undo.stopCapturing = () => { if (!captureDepth) rawStop(); };
  const sealStep = () => undo.stopCapturing();
  /** Begin a composite action; returns an idempotent release that seals it. */
  undo.hold = () => {
    if (captureDepth++ === 0) { heldTimeout = undo.captureTimeout; undo.captureTimeout = Infinity; }
    let released = false;
    return () => {
      if (released) return;           // pointerup + pointercancel both fire
      released = true;
      if (--captureDepth === 0) { undo.captureTimeout = heldTimeout; heldTimeout = null; rawStop(); }
    };
  };
  undo.batch = async (fn) => {
    const release = undo.hold();
    try { return await fn(); } finally { release(); }
  };

  let seq = 0;
  const newId = (type) => `${clientId || 'n'}-${(seq++).toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}-${type}`;

  const get = (id) => nodes.get(id);
  const readNode = (id) => { const n = nodes.get(id); return n ? n.toJSON() : null; };
  // allNodes() materializes EVERY node out of Yjs, and a single edit fans out
  // to a dozen callers (the render memo's parent walk, the variable-binding
  // sweep, every instance's main lookup, getScene...). On a big document that
  // was ~14ms each and it dominated the cost of typing one character into a
  // component prop. The snapshot is therefore shared for as long as it is
  // provably identical to the doc: any write to `nodes` drops it, and it never
  // outlives the current task, so nothing can read a stale tree.
  let _snap = null;
  const dropSnapshot = () => { _snap = null; };
  nodes.observeDeep(dropSnapshot);
  const allNodes = () => {
    if (_snap) return _snap;
    const out = {}; nodes.forEach((n, id) => { out[id] = n.toJSON(); });
    _snap = out;
    queueMicrotask(dropSnapshot);
    return out;
  };
  const tree = () => buildTree(allNodes());
  const childrenOf = (parentId) => { const out = []; nodes.forEach((n, id) => { if (n.get('parent') === parentId) out.push(readNode(id)); }); return sortSibs(out); };

  /** Highest+1 sibling order under `parentId` (append-on-top). */
  const topOrder = (parentId) => { const sibs = childrenOf(parentId); return sibs.length ? sibs[sibs.length - 1].order + 1 : 0; };

  // Renormalize a sibling run to integer orders once midpoint precision runs
  // out (~50 same-gap inserts). Untracked origin, same contract as the layout
  // engine: derived bookkeeping, never an undo step, peers just converge.
  const ORDER_RENORM = 'order-renorm';
  function maybeRenormOrders(parentId) {
    const sibs = childrenOf(parentId ?? null);
    if (sibs.length < 2 || !needsOrderRenorm(sibs)) return;
    applyPatches(renormOrderPatches(sibs), ORDER_RENORM);
  }

  function addNode(props = {}, { capture = true } = {}) {
    const type = props.type || 'rect';
    const id = props.id || newId(type);
    const data = { ...nodeDefaults(type), ...props, id, type };
    if (data.order == null) data.order = topOrder(data.parent ?? null);
    const ym = new Y.Map();
    // JSON-clone object/array values THROUGH THIS MODULE'S REALM: Yjs rejects
    // cross-realm objects (constructor identity check → "Unexpected content
    // type"), and a mid-loop throw used to leave a PARTIAL id-less node behind.
    // undefined values are dropped for the same reason.
    ydoc.transact(() => {
      for (const k in data) {
        const v = data[k];
        if (v === undefined) continue;
        ym.set(k, v && typeof v === 'object' ? JSON.parse(JSON.stringify(v)) : v);
      }
      nodes.set(id, ym);
    }, writeOrigin);
    maybeRenormOrders(data.parent ?? null);
    // capture:false lets a composite gesture (e.g. Shift+A wrap) group the
    // creation with its follow-up writes into ONE undo step
    if (capture) sealStep();
    return id;
  }

  /** Field-by-field patch (merges concurrent edits to OTHER fields). */
  function patchNode(id, patch, { capture = true } = {}) {
    const n = get(id); if (!n) return;
    ydoc.transact(() => { for (const k in patch) n.set(k, patch[k]); }, writeOrigin);
    // Only order writes can degenerate a run; skip the scan on the hot
    // x/y drag path.
    if ('order' in patch || 'parent' in patch) maybeRenormOrders(n.get('parent') ?? null);
    if (capture) sealStep();
  }

  // capture:false keeps the deletion INSIDE the caller's undo step, the same
  // escape hatch addNode/patchNode already have. A boolean op replaces its
  // operands with one path: that is a single user action, so the add and the
  // deletes must undo together — closing the step per delete left the result
  // orphaned on the canvas after the first ⌘Z.
  function removeNode(id, { capture = true } = {}) {
    const byId = allNodes();
    const doomed = [];
    const collect = (nid) => { doomed.push(nid); for (const c of Object.values(byId)) if (c.parent === nid) collect(c.id); };
    collect(id);
    ydoc.transact(() => { for (const nid of doomed) nodes.delete(nid); }, writeOrigin);
    if (capture) sealStep();
  }

  /** Reparent + rebake local coords so the node stays put (translation-only). */
  function reparent(id, newParent, order, { capture = true } = {}) {
    const byId = allNodes();
    if (!byId[id]) return;
    const wtl = worldTopLeft(id, byId);
    const pwtl = newParent != null ? worldTopLeft(newParent, byId) : { x: 0, y: 0 };
    patchNode(id, { parent: newParent ?? null, order: order != null ? order : topOrder(newParent ?? null), x: wtl.x - pwtl.x, y: wtl.y - pwtl.y }, { capture });
  }

  const reorder = (id, order) => patchNode(id, { order });

  /** Group a selection into a new `group` node (children rebaked relative to it). */
  function group(ids) {
    const byId = allNodes();
    const sel = ids.map((i) => byId[i]).filter(Boolean);
    if (sel.length < 1) return null;
    const parent = sel[0].parent ?? null;
    // group bounds = union of selection world top-lefts + sizes (axis-aligned)
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const s of sel) { const w = worldTopLeft(s.id, byId); minX = Math.min(minX, w.x); minY = Math.min(minY, w.y); maxX = Math.max(maxX, w.x + s.w); maxY = Math.max(maxY, w.y + s.h); }
    const pwtl = parent != null ? worldTopLeft(parent, byId) : { x: 0, y: 0 };
    const order = Math.min(...sel.map((s) => s.order));
    const gid = addNode({ type: 'group', parent, order, x: minX - pwtl.x, y: minY - pwtl.y, w: maxX - minX, h: maxY - minY });
    // reparent children into the group, ordered by their previous order. The
    // group's world top-left is (minX,minY), so each child's new LOCAL position
    // is its world top-left minus that origin (don't re-add the old local x/y).
    const ordered = sortSibs(sel);
    ydoc.transact(() => {
      ordered.forEach((s, i) => {
        const n = get(s.id); if (!n) return;
        const wtl = worldTopLeft(s.id, byId);
        n.set('parent', gid); n.set('order', i); n.set('x', wtl.x - minX); n.set('y', wtl.y - minY);
      });
    }, writeOrigin);
    sealStep();
    return gid;
  }

  function ungroup(id) {
    const byId = allNodes();
    const g = byId[id]; if (!g || (g.type !== 'group' && g.type !== 'frame')) return;
    const kids = childrenOf(id);
    const gp = g.parent ?? null;
    const pwtl = gp != null ? worldTopLeft(gp, byId) : { x: 0, y: 0 };
    ydoc.transact(() => {
      kids.forEach((k) => { const wtl = worldTopLeft(k.id, byId); const n = get(k.id); if (n) { n.set('parent', gp); n.set('x', wtl.x - pwtl.x); n.set('y', wtl.y - pwtl.y); } });
      nodes.delete(id);
    }, writeOrigin);
    sealStep();
  }

  /** Deep-duplicate a node + its descendants with fresh ids; returns new root id. */
  function duplicateNode(id, { dx = 12, dy = 12 } = {}) {
    const byId = allNodes();
    if (!byId[id]) return null;
    const idMap = {};
    const subtree = [];
    const collect = (nid) => { subtree.push(nid); for (const c of Object.values(byId)) if (c.parent === nid) collect(c.id); };
    collect(id);
    subtree.forEach((nid) => { idMap[nid] = newId(byId[nid].type); });
    let rootNew = null;
    ydoc.transact(() => {
      subtree.forEach((nid) => {
        const src = byId[nid];
        const copy = { ...src, id: idMap[nid], parent: nid === id ? src.parent : idMap[src.parent] };
        if (nid === id) { copy.x = (src.x || 0) + dx; copy.y = (src.y || 0) + dy; copy.order = topOrder(src.parent ?? null); rootNew = copy.id; }
        const ym = new Y.Map(); for (const k in copy) ym.set(k, copy[k]); nodes.set(copy.id, ym);
      });
    }, writeOrigin);
    sealStep();
    return rootNew;
  }

  // ---- document layer (snapshot for version history / cold-seed) ----
  function projectSnapshot() { return JSON.stringify({ nodes: allNodes(), meta: meta.toJSON() }); }
  function applySnapshot(snap) {
    const obj = typeof snap === 'string' ? JSON.parse(snap) : snap;
    ydoc.transact(() => {
      for (const [id, data] of Object.entries(obj.nodes || {})) { const ym = new Y.Map(); for (const k in data) ym.set(k, data[k]); nodes.set(id, ym); }
      for (const [k, v] of Object.entries(obj.meta || {})) meta.set(k, v);
    }, writeOrigin);
  }
  function restoreSnapshot(snap) {
    const obj = typeof snap === 'string' ? JSON.parse(snap) : snap;
    ydoc.transact(() => { nodes.clear(); applySnapshot(obj); }, writeOrigin);
  }

  /**
   * Batch-write computed patches in ONE transaction under a custom origin.
   * The auto-layout engine uses an UNTRACKED origin so derived geometry never
   * enters the undo history (undo restores sources; the engine re-derives).
   */
  function applyPatches(patchesById, origin) {
    ydoc.transact(() => {
      for (const id in patchesById) {
        const n = nodes.get(id); if (!n) continue;
        const p = patchesById[id];
        for (const k in p) n.set(k, p[k]);
      }
    }, origin);
  }

  return {
    // Heal entries whose stored object lost its `id` prop (partial writes from
    // a mid-transaction throw): re-stamp id = the map key so every command can
    // address the node again. Returns the repaired ids.
    repairNodeIds: () => {
      const fixed = [];
      ydoc.transact(() => {
        nodes.forEach((ym, key) => { if (ym && typeof ym.get === 'function' && ym.get('id') !== key) { ym.set('id', key); fixed.push(key); } });
      }, writeOrigin);
      if (fixed.length) sealStep();
      return fixed;
    },
    /**
     * Run `fn` with its scene writes attributed to `actor` ({ id, name } from a
     * command's ctx.actor; null/undefined = this human). Returns a restore
     * function rather than taking a callback so a SYNC command handler stays
     * sync — making every handler async would break the UI callers that read
     * `cmdBridge.run(...)`'s result immediately.
     */
    pushActor: (actor) => {
      const prev = writeOrigin;
      const o = actor ? originFor(actor) : null;
      writeOrigin = o;
      // The agent's OWN stack needs the same one-command-one-step treatment as
      // the human's: park its capture timeout for the duration, then seal. A
      // long command would otherwise split in the agent's history even while
      // staying a single step in the human's.
      const mine = o ? agentUndos.get(o.agent) : null;
      const mineTimeout = mine ? mine.captureTimeout : 0;
      if (mine) mine.captureTimeout = Infinity;
      let done = false;
      return () => {
        if (done) return;
        done = true;
        writeOrigin = prev;
        if (mine) { mine.captureTimeout = mineTimeout; mine.stopCapturing(); }
      };
    },
    /** That agent's OWN undo stack — its edits only. */
    agentUndo: agentUndoFor,
    nodes, meta, undo, newId,
    get, readNode, allNodes, tree, childrenOf, topOrder,
    addNode, patchNode, removeNode, reparent, reorder, group, ungroup, duplicateNode, applyPatches,
    worldTopLeft: (id) => worldTopLeft(id, allNodes()),
    projectSnapshot, applySnapshot, restoreSnapshot,
  };
}
