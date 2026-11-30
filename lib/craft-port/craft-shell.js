/*
 * craft-port: the shared shell for apps compiled from the Craft family of Rust editors (upstream:
 * the storytold GitHub organisation, MIT OR Apache-2.0). One module boots any of them the same way,
 * so a port is a folder of compiled output plus a 60-line app.js, never a fork of this file.
 *
 * WHY ONE SHELL (owner, 2026-11-10: "all ports will share the same port logic to connect to our
 * backend"). Every upstream web build is an egui canvas driven by one wasm module, with the same two
 * contracts: `craft-web-host` (DOM CustomEvents on the canvas: `<app>:ready`, `<app>:open`,
 * `<app>:save`, `<app>:dirty`, `<app>:failed`) and `craft-web-api` (`window.<app>.execute`,
 * `.request`, `.commands`, `.docInspect`, `.uiInspect`, `.screenshot`). This shell owns the four
 * seams a Robutler app needs and maps them onto those contracts:
 *
 *   1. BOOT. The wasm-bindgen glue is imported from the app folder and started on a canvas this
 *      shell creates (`id="<app>_canvas"`, `data-host="page"`). The sandbox serves the app as a
 *      `srcdoc` document, which has no query string, so the upstream flags (`control`, `webgl`,
 *      `author=`) travel on the canvas as `data-query` (a one-function upstream patch, see the
 *      recipe). Listeners are attached BEFORE `init`: the app announces `ready` while `init` is
 *      still running.
 *   2. DOCUMENTS. The engine's native file (`.figcraft`, `.gridcraft`, ...) is the document body.
 *      It rides the house document rail unchanged: a Yjs map `craft` {bytes (base64), name, ext,
 *      rev} inside the project room, `host.documents` checkpoints through the shared collab-kit
 *      (Save, Save as, Open, version history, share, presence avatars in the kit chrome), and the
 *      snapshot the kit saves is JSON {v, app, name, ext, bytes}. A peer's save is observed on the
 *      map and reopened in the engine (document-level sharing; live co-editing is per-app Rust
 *      work and out of this shell). Without a room (standalone, detached dev host) the bytes stay
 *      in memory and Save exports to the library.
 *   3. SAVES. The engine never downloads: in page-host mode every file it would download arrives as
 *      `<app>:save`. A file whose name carries the app's native extension is the document and is
 *      stored; anything else (PNG, SVG, PDF, a `.fig` copy) is an export and goes to the library
 *      through `host.content.export`. Unsaved engine edits (`<app>:dirty`) are flushed into the
 *      document by asking the engine to save (`file.save` over the command API) after a short
 *      debounce, so the kit's checkpoint always has fresh bytes.
 *      CASFS MODE (`cfg.cas`, Tracks first, owner 2026-11-12): an engine whose native file is a zip of
 *      separate parts keeps it as a CASFS project tree instead (craft-cas.js). Once the window is bound to
 *      its project folder (the first Save), every pull commits only the parts whose bytes changed, the room
 *      carries the root hash (`head`) in place of the bytes, peers rebuild the zip from the tree, and a
 *      checkpoint's snapshot is {v: 2, app, name, ext, head}, kept past the retention plan (`host.cas.keep`).
 *      Before the first Save the bytes ride the room as above. Version 1 snapshots still open.
 *   4. AGENT COMMANDS. The upstream registries hold 200 to 650 commands each; `widget.json` is
 *      capped at 64 KB and an agent surface that size is unusable. This shell registers a CURATED
 *      shared set (SHARED_COMMANDS below) that forwards to the command API, and the app adds a few
 *      verbs of its own. `run` reaches every upstream command by id, `listCommands` lists them, so
 *      nothing is lost; the declared set stays small. Every name registered here is a literal so
 *      the parity gate (scripts/check-widget-command-parity.ts) sees it: each app's `<meta>` must
 *      declare SHARED_COMMANDS plus its own, which recipe/write-meta.mjs writes.
 *
 * Apps are untrusted user space (CLAUDE.md): nothing here reaches a portal internal; every call
 * goes over the SDK bridge, and bytes from the engine or a peer are treated as hostile input
 * (size-capped before they are handed on).
 *
 * This module has no DOM access at import time, so recipe/write-meta.mjs can import it under Node
 * to write the `<meta>` declaration from SHARED_COMMANDS.
 */

/** Cache-buster of the shared collab modules this shell loads. Bump with every sweep (CLAUDE.md). */
const COLLAB_BOOT = new URL('../collab-boot.js', import.meta.url).href;

/** The largest document or import the shell hands the engine (bytes). Upstream refuses over 512 MB; a
 * Yjs map holding base64 of a file this big is already past what the room should carry. */
export const MAX_DOC_BYTES = 64 * 1024 * 1024;

/** CASFS mode: the room no longer carries the bytes, so a document may be larger (a Tracks bundle is up to 1 GiB
 * upstream; the command API hands the shell base64, and a string much past this is a browser's limit). */
export const MAX_CAS_DOC_BYTES = 256 * 1024 * 1024;
/** CASFS mode: pulls are committed after this quiet time, so a burst of edits is one commit (cas.commit is rate limited). */
const CAS_COMMIT_DEBOUNCE_MS = 1500;
const CRAFT_CAS = new URL('./craft-cas.js', import.meta.url).href;

/** How long an engine edit may sit unsaved before the shell asks the engine to save (ms). */
const FLUSH_DEBOUNCE_MS = 900;
/** How long to wait for `window.<app>` after `<app>:ready` (ms). */
const API_TIMEOUT_MS = 10000;

/**
 * The curated agent surface every Craft port shares. Keys are the command names handlers are
 * registered under (literals below); values are the `<meta>` declarations.
 */
export const SHARED_COMMANDS = {
  getDoc: {
    description: 'The open document as JSON: pages, the layer tree (compact outline by default), styles and the selection.',
    args: { depth: 'number? (tree depth, default 3)', outline: 'boolean? (default true: compact tree; false: full properties)' },
    returns: '{ document }',
  },
  getNode: {
    description: 'One layer or node by id, with its properties.',
    args: { id: 'number|string', depth: 'number?' },
    returns: '{ node }',
  },
  listCommands: {
    description: 'Every engine command: id, label, menu, shortcut and its parameter documentation. Filter by a substring of the id or label.',
    args: { filter: 'string?' },
    returns: '{ commands: [{ id, label, params, menu, shortcut, undoable }] }',
  },
  run: {
    description: 'Run one engine command by id with its parameters (the same ids listCommands returns). Dialogs never open; a parameter the command does not take is an error naming the ones it does.',
    args: { command: 'string', params: 'object?' },
    returns: 'the command result',
  },
  batch: {
    description: 'Run several engine commands as one undo step, all or nothing. A step may name itself with "as" and later steps refer to its result with {"$ref": name}.',
    args: { commands: '[{ command, params?, as? }]', label: 'string?' },
    returns: 'the batch result',
  },
  undo: { description: 'Undo the last edit.' },
  redo: { description: 'Redo the last undone edit.' },
  screenshot: {
    description: 'A PNG of the page or of layers, as base64.',
    args: { ids: 'number[]?', scale: 'number?', maxSize: 'number? (default 1600)' },
    returns: '{ data (base64 PNG), width?, height? }',
  },
  inspectUi: { description: 'The tool, view, panels and status of the editor.', returns: '{ ui }' },
  save: {
    description: 'Flush the editor state into the document and checkpoint it (a version in the document history).',
    returns: '{ saved: boolean, bytes: number, docId?: string }',
  },
  open: {
    description: 'Open a file from the library in the editor: a document in the native format or a format the app imports.',
    args: { contentId: 'string', name: 'string?' },
    returns: '{ opened: true, name }',
  },
  newDocument: { description: 'Start a new, empty document.', returns: '{ ok: true }' },
};

/** Inline lucide SVG for the shell's own chrome (never emoji, never another icon set). */
export const LUCIDE = {
  loader: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2v4"/><path d="m16.2 7.8 2.9-2.9"/><path d="M18 12h4"/><path d="m16.2 16.2 2.9 2.9"/><path d="M12 18v4"/><path d="m4.9 19.1 2.9-2.9"/><path d="M2 12h4"/><path d="m4.9 4.9 2.9 2.9"/></svg>',
  alert: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/></svg>',
  save: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15.2 3a2 2 0 0 1 1.4.6l3.8 3.8a2 2 0 0 1 .6 1.4V19a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z"/><path d="M17 21v-7a1 1 0 0 0-1-1H8a1 1 0 0 0-1 1v7"/><path d="M7 3v4a1 1 0 0 0 1 1h7"/></svg>',
  folderOpen: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 14 1.5-2.9A2 2 0 0 1 9.24 10H20a2 2 0 0 1 1.94 2.5l-1.54 6a2 2 0 0 1-1.95 1.5H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H18a2 2 0 0 1 2 2v2"/></svg>',
};

/**
 * The engine profile: how the shell asks an engine for the few things it needs (pull the native file,
 * list and close tabs, open bytes, export, theme, rename). The Craft engines share the host and page
 * contracts but NOT one command vocabulary: FigCraft has `file.saveAs {data}` + `file.markSaved`, a
 * `doc.list` of tabs and `file.export {format}`; GridCraft has `file.saveBytes {format}`, a
 * `window.list` and `file.exportPdf`. Grid (2026-11-10) was the first port that did not speak the
 * FigCraft dialect, so the dialect moved here as the DEFAULTS and an app overrides the operations its
 * engine names differently (`cfg.engine` in its app.js). Every operation takes the page API first.
 * `null` for an operation means the engine has none (the shell then says so or degrades).
 */
export const ENGINE_DEFAULTS = {
  /** The engine's native file as base64, marked saved in the engine; null when there is none. */
  async pull(api) {
    const r = await api.execute('file.saveAs', { data: true });
    if (!r || typeof r.data !== 'string' || !r.data) return null;
    try { await api.execute('file.markSaved', {}); } catch (_) {}
    return r.data;
  },
  /** The open tabs: [{ id, index, active, dirty }]. */
  async list(api) {
    const l = await api.execute('doc.list', {});
    return Array.isArray(l) ? l.map((d) => ({ id: d.id, index: d.index, active: !!d.active, dirty: !!d.dirty })) : [];
  },
  openBytes: (api, data, name) => api.execute('file.open', { data, name }),
  close: (api, tab) => api.execute('file.close', { index: tab.index, force: true }),
  newDoc: (api) => api.execute('file.new', {}),
  undo: (api) => api.execute('edit.undo', {}),
  redo: (api) => api.execute('edit.redo', {}),
  /** Render `format` (selection, else page): { data (base64), warnings? }. */
  async exportBytes(api, format, p) {
    const r = await api.execute('file.export', { format, ...p });
    return { data: r && (r.data || r.base64), warnings: r && r.warnings };
  },
  theme: (api, theme) => api.request('ui.set', { theme }),
  /** The document's display name (no extension) reaches the engine's tab. */
  rename: (api, name) => api.execute('file.rename', { name }),
  getDoc: (api, a) => api.request('document.inspect', { depth: a.depth ?? 3, outline: a.outline !== false }),
  getNode: (api, a) => api.request('node.get', { id: a.id, depth: a.depth ?? 1 }),
  batch: (api, a) => api.execute('command.batch', { commands: Array.isArray(a.commands) ? a.commands : [], label: a.label }),
  screenshot: (api, a) => { const p = {}; if (a.ids) p.ids = a.ids; if (a.scale) p.scale = a.scale; p.maxSize = a.maxSize || 1600; return api.screenshot(p); },
};

const b64 = {
  encode(u8) {
    let s = '';
    const CH = 0x8000;
    for (let i = 0; i < u8.length; i += CH) s += String.fromCharCode.apply(null, u8.subarray(i, i + CH));
    return btoa(s);
  },
  decode(str) {
    const bin = atob(str);
    const u8 = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    return u8;
  },
};

function el(tag, attrs, html) {
  const e = document.createElement(tag);
  for (const k in attrs || {}) {
    if (k === 'class') e.className = attrs[k];
    else e.setAttribute(k, attrs[k]);
  }
  if (html != null) e.innerHTML = html;
  return e;
}

/** Bytes of any `ArrayBuffer`/view the engine or a peer hands over, size-capped. Hostile input. */
function toBytes(x, cap = MAX_DOC_BYTES) {
  let u8 = null;
  if (x instanceof ArrayBuffer) u8 = new Uint8Array(x);
  else if (x && ArrayBuffer.isView(x)) u8 = new Uint8Array(x.buffer, x.byteOffset, x.byteLength);
  if (!u8) throw new Error('not bytes');
  if (u8.byteLength > cap) throw new Error('file too large');
  return u8;
}

function safeName(name, fallback) {
  const s = String(name || '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '').trim().slice(0, 200);
  return s || fallback;
}

/**
 * Mount a Craft port into `cfg.root` (default `#craft`, else `<body>`).
 *
 * cfg: {
 *   app: 'figcraft',                         upstream app id: canvas `<app>_canvas`, events `<app>:*`, `window.<app>`
 *   name: 'Frames',                          our app name (title, default document name)
 *   icon: '<svg …>',                         inline lucide SVG for the loading card
 *   glue: './frames-web.js?v=N',             wasm-bindgen glue in the app folder (pinned)
 *   wasm: './frames-web_bg.wasm?v=N',        the module (pinned; the same number as the glue)
 *   mime: 'application/vnd.robutler.frames+json', the document mime of the house rail
 *   noun: 'design', defaultName: 'Untitled design',
 *   nativeExt: '.figcraft',                  the engine's own file extension: a save with it is the document
 *   importMimes: [...], importExts: [...],   library files the engine opens (hand-off from the kit's Open)
 *   commands: { name: { run(args, api) } },  app verbs beyond SHARED_COMMANDS (declared in the app's meta)
 *   exports: [{ label, format }],             kit menu export items (`file.export` formats the engine renders)
 *   query: 'control',                        upstream query flags for the canvas (`control` is required)
 *   dev: boolean                             log the engine's events
 * }
 * Returns the shell handle: { api(), bytes(), open(bytes, name), flush(), kit, ydoc }.
 */
export async function mountCraftApp(cfg) {
  const host = window.host || null;
  const app = cfg.app;
  const EV = (k) => `${app}:${k}`;
  const log = (...a) => { if (cfg.dev) console.info(`[${cfg.name}]`, ...a); };
  const root = cfg.root || document.getElementById('craft') || document.body;
  root.classList.add('cp');
  const E = { ...ENGINE_DEFAULTS, ...(cfg.engine || {}) };

  // ---- DOM: our bar (kit chrome mounts on the left), the stage, the state card --------------
  const bar = el('div', { class: 'cp-bar' });
  const kitHost = el('div', { id: 'collabbar', class: 'ckit' });
  const fallback = el('div', { class: 'cp-fallback' });
  const fbTitle = el('span', { class: 'cp-title' }, `${cfg.icon || ''}<b>${cfg.name}</b>`);
  const fbName = el('span', { class: 'cp-docname' }, cfg.defaultName || '');
  const fbStatus = el('span', { class: 'cp-status' }, '');
  const fbSave = el('button', { class: 'cp-btn', type: 'button', title: 'Save to my files' }, `${LUCIDE.save}<span>Save</span>`);
  const fbOpen = el('button', { class: 'cp-btn', type: 'button', title: 'Open a file' }, `${LUCIDE.folderOpen}<span>Open</span>`);
  fallback.append(fbTitle, fbName, fbStatus, el('span', { class: 'cp-sp' }), fbOpen, fbSave);
  bar.append(kitHost, fallback);
  const stage = el('div', { class: 'cp-stage' });
  const canvas = el('canvas', { id: `${app}_canvas`, 'data-host': 'page' });
  const card = el('div', { class: 'cp-card', id: 'cp-card' }, `<span class="cp-ic cp-spin">${LUCIDE.loader}</span><p>Loading ${cfg.name}</p>`);
  stage.append(canvas, card);
  root.append(bar, stage);

  const setCard = (html) => { if (html == null) { card.hidden = true; } else { card.hidden = false; card.innerHTML = html; } };
  const failed = (msg) => setCard(`<span class="cp-ic cp-warn">${LUCIDE.alert}</span><p>${msg}</p>`);
  const setStatus = (s) => { fbStatus.textContent = s || ''; };

  // ---- host context: theme, author, standalone -------------------------------------------
  let W = {};
  try { if (host && host.ready) await host.ready(); W = (host && host.workspace) || {}; } catch (_) {}
  const theme = (W && W.theme === 'dark') || (!W.theme && matchMedia && matchMedia('(prefers-color-scheme: dark)').matches) ? 'dark' : 'light';
  document.documentElement.dataset.theme = theme;
  const user = (W && W.user) || null;
  const author = user ? String(user.displayName || user.name || user.username || '').slice(0, 80) : '';
  const flags = [cfg.query || 'control'];
  if (author) flags.push('author=' + encodeURIComponent(author));
  // `webgl` forces the WebGL2 backend. A headless browser exposes navigator.gpu but its adapter request
  // returns nothing (SwiftShader), so a test harness sets window.__craftForceWebgl from an init script.
  if (cfg.webgl || window.__craftForceWebgl) flags.push('webgl');
  canvas.setAttribute('data-query', flags.join('&'));

  // ---- engine state --------------------------------------------------------------------------
  let api = null;               // window.<app> once installed
  let engineReady = false;
  let docBytes = null;          // Uint8Array of the engine's native file, or null
  let docName = cfg.defaultName || cfg.name;
  let docExt = cfg.nativeExt;
  let pendingOpen = null;       // { name, bytes } waiting for ready
  let flushTimer = null;
  let flushWaiters = [];        // resolvers of flush() calls
  let lastRemoteRev = 0;
  let ymap = null, ydoc = null, kit = null, Y = null, provider = null;
  let shownUid = null;          // the engine's id of the tab that shows the room's document
  // CASFS mode (cfg.cas): the project tree of the window's folder, once bound.
  const casMode = !!cfg.cas;
  const docCap = () => (casMode ? MAX_CAS_DOC_BYTES : MAX_DOC_BYTES);
  let cas = null, casOpening = null, casHead = null, casTimer = null;

  const readyWaiters = [];
  const whenReady = () => (engineReady ? Promise.resolve() : new Promise((r) => readyWaiters.push(r)));

  function dispatchOpen(name, bytes) {
    const u8 = toBytes(bytes, docCap());
    canvas.dispatchEvent(new CustomEvent(EV('open'), { detail: { name: safeName(name, 'file' + (cfg.nativeExt || '')), bytes: u8 } }));
  }

  /** Give the engine a document: now if it is up, else as soon as it says ready. */
  function openInEngine(name, bytes) {
    if (!engineReady) { pendingOpen = { name, bytes }; return; }
    dispatchOpen(name, bytes);
  }

  /**
   * Show a NEW state of the room's document (a peer's save, a version restore) in the tab that shows
   * the old one. The open event always adds a tab, so a document saved by a peer five times left five
   * tabs (walk of 2026-11-10: one more tab per peer save). Here the bytes open over the command API and
   * the tab they replace is closed, unless it holds unsaved edits (they are never thrown away; the
   * person then sees both).
   */
  async function replaceInEngine(name, u8) {
    if (!engineReady || !api) { openInEngine(name, u8); return; }
    const list = async () => { if (!E.list) return []; try { return await E.list(api); } catch (_) { return []; } };
    const before = await list();
    const old = before.find((d) => d.id === shownUid) || before.find((d) => d.active) || null;
    try { await E.openBytes(api, b64.encode(u8), safeName(name, 'file' + (cfg.nativeExt || ''))); }
    catch (e) { log('open bytes', e && e.message); dispatchOpen(name, u8); return; }
    const after = await list();
    const now = after.find((d) => d.active);
    if (now) shownUid = now.id;
    // The reopened tab takes the document's name as people see it (the kit's), not the name stored with the
    // bytes: a rename does not rewrite the stored bytes, so without this an Open after a rename showed the old
    // name in the engine tab (Grid walk, 2026-11-10).
    if (E.rename) { try { await E.rename(api, stripExt(shownName())); } catch (e) { log('rename', e && e.message); } }
    if (old && now && old.id !== now.id && !old.dirty) {
      const cur = after.find((d) => d.id === old.id);
      if (cur && E.close) { try { await E.close(api, cur); } catch (e) { log('close tab', e && e.message); } }
    }
  }

  /** The document changed (an engine save, a peer, a version restore): remember it, publish it. */
  // The document's display name never carries the engine's extension (people see "Untitled design",
  // the engine and the room see "Untitled design.figcraft").
  const stripExt = (n) => { const m = /\.[A-Za-z0-9]+$/.exec(n || ''); return m && cfg.nativeExt && m[0].toLowerCase() === cfg.nativeExt ? n.slice(0, -m[0].length) : (n || ''); };
  const withExt = (n) => (cfg.nativeExt && !String(n).toLowerCase().endsWith(cfg.nativeExt) ? n + cfg.nativeExt : n);
  const sameBytes = (a, b) => { if (!a || !b || a.byteLength !== b.byteLength) return false; for (let i = 0; i < a.byteLength; i++) if (a[i] !== b[i]) return false; return true; };
  function setDocument(u8, name, { fromRemote = false, force = false } = {}) {
    // Identical bytes (a pull with no edit since the last one, which every press in the kit bar makes)
    // move nothing: a new `rev` would mark the kit dirty and turn a Save with no change into a version.
    // `force`: a restore or a cold seed already put the bytes in `docBytes` and must still reach the room
    // (before 2026-11-12 both passed the same array back in, matched this guard and never published).
    if (!force && !fromRemote && sameBytes(u8, docBytes) && (!name || stripExt(name) === docName)) { for (const r of flushWaiters.splice(0)) r(true); return; }
    docBytes = u8;
    if (name) { const m = /\.[A-Za-z0-9]+$/.exec(name); if (m) docExt = m[0].toLowerCase(); docName = stripExt(name); }
    fbName.textContent = docName;
    if (ymap && !fromRemote) {
      if (casMode) casSoon();
      else publishBytes(u8);
    }
    for (const r of flushWaiters.splice(0)) r(true);
  }
  function publishBytes(u8) {
    if (u8.byteLength > MAX_DOC_BYTES) { log('document too large for the room', u8.byteLength); return; }
    ydoc.transact(() => {
      ymap.set('bytes', b64.encode(u8));
      ymap.delete('head');
      ymap.set('name', docName);
      ymap.set('ext', docExt);
      ymap.set('rev', (Number(ymap.get('rev')) || 0) + 1);
    }, 'craft-local');
    lastRemoteRev = Number(ymap.get('rev')) || 0;
  }

  // ---- CASFS mode -------------------------------------------------------------------------------
  /** Say a project-files failure where the person looks (the kit's toast, else the status line): never only a log. */
  function casFailed(what, e) {
    const msg = `Could not ${what} the project files: ${String((e && e.message) || e)}`;
    // Always to the console too (not only in dev): a failure here is a defect someone has to find.
    try { console.warn(`[${cfg.name}] ${msg}`, e && e.code ? `(${e.code})` : ''); } catch (_) {}
    if (kit && typeof kit.toast === 'function') { try { kit.toast(msg); } catch (_) {} }
    else setStatus(msg);
  }
  /** The window's CASFS project; `create` makes the bound folder one. null while the window is not bound (before the first Save). */
  async function ensureCas(create) {
    if (cas) return cas;
    if (casOpening) { const d = await casOpening; if (d || !create) return d; }
    casOpening = (async () => {
      try {
        const m = await import(CRAFT_CAS);
        const d = await m.openCasDoc(host, { create });
        if (d) cas = d;
        return d;
      } catch (e) {
        // Not bound yet: the document lives in the room until the first Save binds the window to its folder.
        if (e && e.code === 'not_found') return null;
        throw e;
      } finally { casOpening = null; }
    })();
    return casOpening;
  }
  /** Commit now (a Save is about to checkpoint the room's head). */
  function casNow() { if (casTimer) { clearTimeout(casTimer); casTimer = null; } return casCommit().catch(() => null); }
  function casSoon(ms = CAS_COMMIT_DEBOUNCE_MS) {
    if (casTimer) clearTimeout(casTimer);
    casTimer = setTimeout(() => { casTimer = null; casCommit().catch(() => {}); }, ms);
  }
  /** Commit the engine's container to the project and point the room at the new head. Before the first Save, the bytes ride the room. */
  async function casCommit() {
    const u8 = docBytes;
    if (!u8 || !ymap) return null;
    let d;
    // On a failure the person is told (casFailed) and the room still gets the bytes, so the people in the document keep
    // seeing each other's work; the next pull tries the project again.
    try { d = await ensureCas(true); } catch (e) { casFailed('save to', e); publishBytes(u8); return null; }
    if (!d) { publishBytes(u8); return null; }
    let r;
    try { r = await d.commitZip(u8); } catch (e) { casFailed('save to', e); publishBytes(u8); return null; }
    if (r.head && (r.head !== ymap.get('head') || ymap.get('bytes'))) publishHead(r.head);
    // The merge kept a peer's change this engine does not show: reopen the merged state, or the next save writes over it.
    if (r.theirs) await loadHead(r.head);
    return r.head;
  }
  function publishHead(head) {
    casHead = head;
    ydoc.transact(() => {
      ymap.delete('bytes');
      ymap.set('head', head);
      ymap.set('name', docName);
      ymap.set('ext', docExt);
      ymap.set('rev', (Number(ymap.get('rev')) || 0) + 1);
    }, 'craft-local');
    lastRemoteRev = Number(ymap.get('rev')) || 0;
  }
  /** Open the project tree at `head` in the engine (a peer's save, a version restore, the room's document at boot). */
  async function loadHead(head, { toEngine = true } = {}) {
    let d;
    try { d = await ensureCas(false); } catch (e) { casFailed('open', e); return false; }
    if (!d) { casFailed('open', new Error('this window is not linked to the project folder')); return false; }
    let z;
    try { z = await d.zipAt(head); } catch (e) { casFailed('open', e); return false; }
    if (z.byteLength > docCap()) { casFailed('open', new Error('the session is larger than this app opens')); return false; }
    casHead = head; docBytes = z;
    if (toEngine) await replaceInEngine(withExt(docName), z).catch(() => {});
    return true;
  }

  async function exportFile(name, u8) {
    const mime = guessMime(name);
    const blob = new Blob([u8], { type: mime });
    if (host && host.content && typeof host.content.export === 'function') {
      try {
        await host.content.export(blob, { name, mime });
        // With the kit bar up the fallback status line is hidden, so the confirmation is the kit's toast.
        const msg = `Saved ${name} to your files`;
        if (kit && typeof kit.toast === 'function') { try { kit.toast(msg); } catch (_) {} }
        else { setStatus(msg); setTimeout(() => setStatus(''), 2500); }
        return;
      }
      catch (e) { log('export failed', e && e.message); }
    }
    const a = el('a', { href: URL.createObjectURL(blob), download: name });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }

  /** The name people see: the kit's document name once the document is saved, else the shell's. */
  const shownName = () => { try { const n = ydoc && ydoc.getMap('meta').get('name'); if (n) return String(n); } catch (_) {} return docName; };

  /** Render the selection (else the page) in `format` through the engine and put the file in the library. */
  async function exportAs(format, opts = {}) {
    const a = api || await whenReady().then(() => api);
    if (!a) throw new Error('the editor is still starting');
    const p = { scale: opts.scale || 1 };
    if (Array.isArray(opts.ids) && opts.ids.length) p.ids = opts.ids;
    const r = await E.exportBytes(a, format, p);
    const data = r && r.data;
    if (typeof data !== 'string' || !data) throw new Error('nothing to export');
    const u8 = b64.decode(data);
    if (u8.byteLength > MAX_DOC_BYTES) throw new Error('file too large');
    const name = safeName(opts.name, `${shownName() || cfg.defaultName || 'export'}.${format}`);
    await exportFile(name, u8);
    return { data, format, name, warnings: r && r.warnings };
  }

  // Listeners BEFORE init (the app says ready while init still runs).
  canvas.addEventListener(EV('ready'), async (e) => {
    log('ready', e.detail);
    engineReady = true;
    setCard(null);
    for (const r of readyWaiters.splice(0)) r();
    api = await waitForApi();
    if (api && E.theme) { try { await E.theme(api, theme); } catch (_) {} }
    if (pendingOpen) { const p = pendingOpen; pendingOpen = null; try { await replaceInEngine(p.name, toBytes(p.bytes, docCap())); } catch (err) { failed(String(err && err.message || err)); } }
    // A blank document only when the engine shows none: some engines start their host mode empty
    // (FigCraft), others with a blank workbook already (GridCraft), and a second blank one is clutter.
    else if (!docBytes && api) {
      let tabs = []; try { tabs = E.list ? await E.list(api) : []; } catch (_) {}
      if (!tabs.length) { try { await E.newDoc(api); } catch (_) {} }
    }
  });
  canvas.addEventListener(EV('save'), (e) => {
    const d = e.detail || {};
    let u8; try { u8 = toBytes(d.bytes, docCap()); } catch (err) { log('save refused', err.message); return; }
    const name = safeName(d.name, docName);
    const isDoc = cfg.nativeExt && name.toLowerCase().endsWith(cfg.nativeExt);
    log('save', name, u8.byteLength, 'saveAs', d.saveAs, isDoc ? 'document' : 'export');
    if (isDoc) {
      setDocument(u8, name);
      // An engine save is a person's Save (Cmd+S on the canvas, the engine's File menu): the bytes alone
      // only move the room, so the kit is asked to save too, which is what makes a version (a checkpoint
      // on a saved document, the Save dialog on a fresh one). Walk of 2026-11-10: Cmd+S made no version.
      // The shell's own pulls (flush) use `file.saveAs {data}` and never arrive here.
      // `saveAs` is not followed: the engine marks a save of a document the host opened by command (a
      // peer's reopen, a restore) as a Save As, and a person pressing Cmd+S means Save.
      // CASFS mode: the checkpoint names the room's head, so the commit lands first.
      const kitSave = () => { if (kit && kit.file && typeof kit.file.save === 'function') { try { Promise.resolve(kit.file.save()).catch(() => {}); } catch (_) {} } };
      if (casMode) casNow().finally(kitSave); else kitSave();
    } else exportFile(name, u8);
  });
  canvas.addEventListener(EV('dirty'), (e) => {
    const dirty = !!(e.detail && e.detail.dirty);
    log('dirty', dirty);
    if (dirty) scheduleFlush();
  });
  canvas.addEventListener(EV('failed'), (e) => {
    const msg = (e.detail && e.detail.error) || 'The editor could not start.';
    failed(`${msg}<br><small>A browser with WebGPU or WebGL2 is required.</small>`);
  });

  function waitForApi() {
    return new Promise((resolve) => {
      const t0 = Date.now();
      (function poll() {
        const a = window[app];
        if (a && typeof a.execute === 'function') return resolve(a);
        if (Date.now() - t0 > API_TIMEOUT_MS) { log('command API never installed; is `control` in data-query?'); return resolve(null); }
        setTimeout(poll, 50);
      })();
    });
  }

  function scheduleFlush() {
    if (flushTimer) clearTimeout(flushTimer);
    flushTimer = setTimeout(() => { flushTimer = null; flush().catch(() => {}); }, FLUSH_DEBOUNCE_MS);
  }
  /** Pull the engine's native file into the document; resolves true when bytes arrived. */
  async function flush() {
    if (!api) return false;
    // `file.saveAs {data: true}` answers the file as base64 (`{name, bytes, data}`) for the caller to
    // deliver; a path would be a browser-side file write ("no file system in the browser"), and a
    // plain `file.save` on a never-saved document is a dialog request, which programmatic calls drop
    // (walk of 2026-11-10 21:27). `file.markSaved` then clears the unsaved state, exactly as the
    // engine's own download path does once a download was delivered.
    // The profile's `pull` does both steps (Grid: `file.saveBytes {markSaved}` in one).
    let data;
    try { data = await E.pull(api); } catch (e) { log('pull', e && e.message); return false; }
    if (typeof data !== 'string' || !data) return false;
    let u8; try { u8 = b64.decode(data); } catch (_) { return false; }
    if (u8.byteLength > docCap()) { log('document too large', u8.byteLength); return false; }
    setDocument(u8, withExt(docName));
    return true;
  }

  // ---- the document rail (collab-kit over the project room) ------------------------------------
  const isSha = (h) => typeof h === 'string' && /^[0-9a-f]{64}$/.test(h);
  // CASFS mode, once the room carries a head: the checkpoint names the root and keeps it past the retention plan (a version a
  // person can restore must not lose its bytes after 30 days). Version 1 (the bytes) before the first Save, and in every other app.
  const snapshot = () => {
    const head = casMode && ymap && ymap.get('head');
    if (isSha(head)) {
      if (cas) cas.keep(head, null).catch((e) => log('keep version', e && e.message));
      return JSON.stringify({ v: 2, app, name: docName, ext: docExt, head });
    }
    // The first Save of a CASFS-mode document binds the window to its folder; commit once that has happened.
    if (casMode && !cas) setTimeout(() => casSoon(0), 2500);
    return JSON.stringify({ v: 1, app, name: docName, ext: docExt, bytes: docBytes ? b64.encode(docBytes) : '' });
  };
  /** A checkpoint's snapshot into the shell (and the engine). Resolves true when it held a document. */
  async function applySnapshotJson(s, { toEngine = true } = {}) {
    let j; try { j = JSON.parse(s || '{}'); } catch (_) { return false; }
    if (!j) return false;
    if (isSha(j.head)) {
      if (!casMode) return false;
      docName = stripExt(safeName(j.name, docName)); docExt = j.ext || docExt; fbName.textContent = docName;
      return loadHead(j.head, { toEngine });
    }
    if (typeof j.bytes !== 'string' || !j.bytes) return false;
    const u8 = b64.decode(j.bytes);
    if (u8.byteLength > docCap()) return false;
    docBytes = u8; docName = stripExt(safeName(j.name, docName)); docExt = j.ext || docExt; fbName.textContent = docName;
    if (toEngine) replaceInEngine(withExt(docName), u8).catch(() => {});
    return true;
  }

  async function readLibraryBytes(id) {
    if (host && host.content && typeof host.content.read === 'function') {
      const blob = await host.content.read(id);
      if (blob) return toBytes(await blob.arrayBuffer(), docCap());
    }
    const base = (W && W.appUrl) || '';
    const r = await fetch(`${base}/api/content/${encodeURIComponent(id)}`, { credentials: 'include' });
    if (!r.ok) throw new Error(`could not read file (${r.status})`);
    return toBytes(await r.arrayBuffer(), docCap());
  }

  async function openLibraryFile(id, name) {
    const u8 = await readLibraryBytes(id);
    const n = safeName(name, 'file');
    openInEngine(n, u8);
    return { opened: true, name: n };
  }

  const collabPossible = !!(W && W.contentId && host && host.collab && typeof host.collab.room === 'function' && !W.detached);
  let bootedStandalone = false;
  function bootStandalone() {
    if (bootedStandalone || kit) return;
    bootedStandalone = true;
    fallback.hidden = false;
    setStatus('');
    fbSave.onclick = async () => { await flush(); if (docBytes) await exportFile(docName, docBytes); };
    fbOpen.onclick = async () => {
      if (!(host && host.content && host.content.pick)) return;
      const picked = await host.content.pick({ multi: false, kinds: ['file'] });
      const p = picked && picked[0];
      if (p && p.id) { try { await openLibraryFile(p.id, p.name); } catch (e) { setStatus(e.message); } }
    };
  }

  async function bootCollab(tok, instanceId) {
    let CB;
    try { CB = await import(COLLAB_BOOT); } catch (e) { log('collab runtime failed', e && e.message); return false; }
    const kitCfg = (ctx) => {
      ydoc = ctx.ydoc; Y = ctx.Y; ymap = ydoc.getMap('craft');
      return {
        mime: cfg.mime, noun: cfg.noun || 'document', defaultName: cfg.defaultName || cfg.name,
        projectSnapshot: snapshot,
        // Cold-seed an empty room from the saved snapshot; a room that already holds a document wins.
        applySnapshot: (s) => { if (ymap.get('bytes') || ymap.get('head')) return; applySnapshotJson(s, { toEngine: false }).then((ok) => { if (ok && docBytes) setDocument(docBytes, docName, { force: true }); }); },
        // Version restore replaces the document and reopens it in the engine.
        // CASFS mode: the restored tree is committed over the CURRENT head (cas.restoring), not merged against it, or the
        // newer head's files would win back every path the restore changed.
        restoreSnapshot: (s) => { applySnapshotJson(s).then((ok) => { if (ok && docBytes) { if (cas) cas.restoring = true; setDocument(docBytes, docName, { force: true }); } }); },
        isEmpty: () => !ymap.get('bytes') && !ymap.get('head'),
        observeTargets: [ymap],
        blankDocument: () => { ydoc.transact(() => { ymap.delete('bytes'); ymap.delete('head'); ymap.set('rev', (Number(ymap.get('rev')) || 0) + 1); }, 'craft-local'); docBytes = null; casHead = null; if (api) Promise.resolve(E.newDoc(api)).catch(() => {}); },
        importMimes: cfg.importMimes || [],
        // "Export as PNG" and friends (cfg.exports): the engine renders the selection, else the page, and the
        // file lands in the library through the same path as the engine's own export.
        exportItems: (cfg.exports || []).map((x) => ({ label: x.label, run: () => { exportAs(x.format).catch((e) => log('export failed', e && e.message)); } })),
        onOpenFile: async ({ id, name }) => { await openLibraryFile(id, name); },
      };
    };
    let c;
    try { c = await CB.bootCollab(tok, { instanceId, linkKey: cfg.linkKey || app, header: kitHost, cfg: kitCfg }); }
    catch (e) { log('collab boot failed', e && e.message); return false; }
    kit = c.kit; provider = c.provider || null;
    await c.ready;
    // The room's document, if it has one, goes to the engine; a peer's later save is reopened.
    const fromRoom = () => {
      const head = casMode ? ymap.get('head') : null;
      if (isSha(head)) {
        if (head === casHead) return;
        docName = stripExt(safeName(ymap.get('name'), docName)); docExt = ymap.get('ext') || docExt; fbName.textContent = docName;
        lastRemoteRev = Number(ymap.get('rev')) || 0;
        loadHead(head).catch(() => {});
        return;
      }
      const s = ymap.get('bytes');
      if (!s) return;
      const u8 = b64.decode(s);
      if (u8.byteLength > MAX_DOC_BYTES) return;
      docBytes = u8; docName = stripExt(safeName(ymap.get('name'), docName)); docExt = ymap.get('ext') || docExt; fbName.textContent = docName;
      lastRemoteRev = Number(ymap.get('rev')) || 0;
      replaceInEngine(withExt(docName), u8).catch(() => {});
    };
    fromRoom();
    ymap.observe((_e, tx) => {
      if (tx.origin === 'craft-local') return;
      const rev = Number(ymap.get('rev')) || 0;
      if (rev === lastRemoteRev) return;
      fromRoom();
    });
    try { c.mountChrome(); } catch (_) {}
    followKitName();
    // The kit's Save takes the snapshot from the bytes the shell already holds, and those follow an engine
    // edit only after the dirty debounce. A press anywhere in the kit bar (the menu, the title) pulls the
    // engine's bytes NOW, so a Save chosen within the debounce never checkpoints the previous state.
    kitHost.addEventListener('pointerdown', () => { if (flushTimer) { clearTimeout(flushTimer); flushTimer = null; } flush().then(() => { if (casMode) return casNow(); }).catch(() => {}); }, true);
    fallback.hidden = true;
    return true;
  }

  /**
   * A rename in the kit bar (or by a peer) reaches the engine's own tab. Walk of 2026-11-10 (Frames): the
   * document was renamed in our bar and the engine tab kept saying "Untitled design". The kit keeps the
   * name in the room's `meta` map; the shell follows it into its own name (so the next pull stores the
   * bytes under it) and asks the engine to rename its tab (`E.rename`). An engine with no rename command
   * gets the name on its next open instead.
   */
  let appliedName = null;
  function followKitName() {
    let meta; try { meta = ydoc && ydoc.getMap('meta'); } catch (_) { return; }
    if (!meta) return;
    const apply = async () => {
      const n = String(meta.get('name') || '').trim();
      if (!n || n === appliedName) return;
      appliedName = n;
      docName = stripExt(safeName(n, docName)); fbName.textContent = docName;
      // The room's copy carries the name too, so a peer or a later Open starts from it.
      if (ymap && (ymap.get('bytes') || ymap.get('head')) && ymap.get('name') !== docName) { try { ydoc.transact(() => { ymap.set('name', docName); }, 'craft-local'); } catch (_) {} }
      if (!E.rename) return;
      try { await whenReady(); const a = api || await waitForApi(); if (a) await E.rename(a, docName); }
      catch (e) { log('rename', e && e.message); }
    };
    try { meta.observe(() => { apply(); }); } catch (_) {}
    apply();
  }

  // ---- agent commands: the shared set (literals, for the parity gate) + the app's verbs ------
  const needApi = () => { if (!api) throw new Error('the editor is still starting'); return api; };
  const H = (name, fn) => { if (host && host.commands && host.commands.handle) host.commands.handle(name, async (args) => fn(args || {})); };
  const needOp = (k) => { if (!E[k]) throw new Error(`${cfg.name} has no ${k}; use run with an engine command (listCommands)`); return E[k]; };
  H('getDoc', async (a) => ({ document: await needOp('getDoc')(needApi(), a) }));
  H('getNode', async (a) => ({ node: await needOp('getNode')(needApi(), a) }));
  H('listCommands', async (a) => {
    const all = await needApi().commands();
    const f = String(a.filter || '').toLowerCase();
    const list = (Array.isArray(all) ? all : (all && all.commands) || []).filter((c) => !f || String(c.id || '').toLowerCase().includes(f) || String(c.label || '').toLowerCase().includes(f));
    return { commands: list.map((c) => ({ id: c.id, label: c.label, params: c.params, menu: c.menu, shortcut: c.shortcut, undoable: c.undoable })) };
  });
  H('run', async (a) => { if (typeof a.command !== 'string') throw new Error('command is required'); return needApi().execute(a.command, a.params || {}); });
  H('batch', async (a) => needOp('batch')(needApi(), a));
  H('undo', async () => needOp('undo')(needApi()));
  H('redo', async () => needOp('redo')(needApi()));
  H('screenshot', async (a) => needOp('screenshot')(needApi(), a));
  H('inspectUi', async () => ({ ui: await needApi().uiInspect({}) }));
  H('save', async () => {
    const ok = await flush();
    if (casMode) await casNow();
    let docId = null;
    if (kit && kit.file && typeof kit.file.save === 'function') { try { const r = await kit.file.save(); docId = (r && r.id) || null; } catch (_) {} }
    return { saved: !!ok, bytes: docBytes ? docBytes.byteLength : 0, docId };
  });
  H('open', async (a) => { if (!a.contentId) throw new Error('contentId is required'); return openLibraryFile(String(a.contentId), a.name); });
  H('newDocument', async () => { await E.newDoc(needApi()); return { ok: true }; });
  const shellApi = {
    api: () => api, bytes: () => docBytes, name: () => shownName(),
    open: openInEngine, flush, export: exportFile, exportAs, openLibraryFile, engine: E,
    get kit() { return kit; }, get ydoc() { return ydoc; }, get Y() { return Y; }, get provider() { return provider; },
    // CASFS mode (test surface): the room's head, the project, and whether the head holds the engine's current container.
    casState: async () => {
      const room = ymap ? { head: ymap.get('head') || null, bytes: !!ymap.get('bytes') } : null;
      if (!casMode) return { mode: false, room };
      const out = { mode: true, room, head: casHead, projectId: cas ? cas.projectId : null };
      if (cas && room && room.head && docBytes) { try { out.verify = await cas.verify(room.head, docBytes); } catch (e) { out.verifyError = String(e && e.message || e); } }
      return out;
    },
  };
  for (const [name, spec] of Object.entries(cfg.commands || {})) {
    if (spec && typeof spec.run === 'function') H(name, (args) => spec.run(args, needApi(), shellApi));
  }

  // ---- boot the engine, then the rail -------------------------------------------------------
  (async () => {
    // One retry on a network failure: a 25 to 30 MB engine download aborted mid-body ("WebAssembly compilation
    // aborted: Network error: Response body loading was aborted") left the window on the failure card for good
    // (Grid walk, 2026-11-10, a workspace loading several engines at once). A second try is what a person would do.
    const boot = async () => { const mod = await import(cfg.glue); await mod.default({ module_or_path: cfg.wasm }); };
    try {
      try { await boot(); }
      catch (e) {
        if (!/network|abort|fetch|load/i.test(String(e && e.message || e)) || engineReady) throw e;
        log('engine download failed, retrying', e && e.message);
        setCard(`<span class="cp-ic cp-spin">${LUCIDE.loader}</span><p>Loading ${cfg.name}</p>`);
        await new Promise((r) => setTimeout(r, 1500));
        await boot();
      }
    } catch (e) {
      failed(`The editor could not load.<br><small>${String(e && e.message || e).replace(/</g, '&lt;')}</small>`);
      return;
    }
  })();

  if (collabPossible) {
    const itemId = W.itemId || W.contentId;
    let linked = null; try { linked = localStorage.getItem(`${cfg.linkKey || app}:linkedRoom:${itemId}`); } catch (_) {}
    const join = async (roomBase, code) => bootCollab(await host.collab.room(roomBase).join(code), itemId);
    let live = false;
    try { live = await (linked ? join(linked, 'MAIN') : join(W.contentId, W.roomCode || 'MAIN')); }
    catch (e) {
      if (linked) { try { localStorage.removeItem(`${cfg.linkKey || app}:linkedRoom:${itemId}`); } catch (_) {} try { live = await join(W.contentId, W.roomCode || 'MAIN'); } catch (_) {} }
      if (!live) log('collab unavailable, standalone:', e && e.message);
    }
    if (!live) bootStandalone();
  } else {
    bootStandalone();
  }

  // "Open in <app>" on a raw library file: the host names the file this fresh instance imports.
  if (W && W.importContentId) { openLibraryFile(W.importContentId).catch((e) => setStatus(e.message)); }

  await whenReady();
  return shellApi;
}

function guessMime(name) {
  const ext = (/\.[A-Za-z0-9]+$/.exec(name || '') || [''])[0].toLowerCase();
  return ({
    '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml',
    '.pdf': 'application/pdf', '.json': 'application/json', '.xml': 'application/xml', '.zip': 'application/zip',
    '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', '.csv': 'text/csv',
    '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    '.dxf': 'image/vnd.dxf', '.dwg': 'image/vnd.dwg', '.wav': 'audio/wav', '.mp3': 'audio/mpeg',
  })[ext] || 'application/octet-stream';
}
