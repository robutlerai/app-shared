// collab-bindings.js: which CASFS files can be edited live, and with what (ADR 0069 section 5c, phase P1c, 2026-11-17).
//
// WHY A REGISTRY. A file in a project is the record; a Yjs room is only its live layer. Whether a file may have a
// room at all, and which code turns the file into a Y.Doc and back, is decided per MEDIA TYPE, never per app: two
// apps that open the same file must meet in one room with one binding, or they would write two different documents
// into one Y.Doc. So the platform keeps one table (FIRST_PARTY_BINDINGS), an app may declare more for its own types
// (`collabTypes`), and every room records the binding it was created with (lib/casfs/room-binding.ts). A client whose
// binding differs is refused (`Cas:BindingMismatch`) and opens the file read-only or as a plain file.
//
// THE SAME TABLE AND THE SAME RULES LIVE IN lib/casfs/collab-bindings.ts (the token route, the commit, the pod's
// fallback). tests/unit/casfs/p1c-collab-bindings.test.ts holds the two to each other, entry by entry and lookup by
// lookup, so a change to one without the other fails there.
//
// THE THREE KINDS (r10).
//   whole     the room holds the entire file as a Y.Doc; a checkpoint writes the file serialised from it.
//   custom    the room holds a pointer to a base plus the edits over it; the app's own handler runs in ITS frame.
//   presence  cursors and selection only; the room never carries document state and a checkpoint writes nothing.
//
// AN APP'S DECLARATION IS HOSTILE INPUT. `collabTypes` comes from an app's `<meta name="robutler:widget">`
// declaration (which the seed puts in the app row's metadata) or its `widget.json`. It is read through ONE helper,
// `collabTypesOf`, which keeps only entries of the exact shape: a plain media type, one of the three kinds, a module
// path INSIDE the app's own bundle (relative, no `..`, no scheme, no backslash), a short export name. Anything else
// is dropped, never repaired, so a bad declaration means "plain files", not an error an app could turn into a probe.
// An app's declaration counts only for media types the platform does not register, or for a file that app created
// (`opts.createdByApp`, which only the host may say; the server never honours it for a registered type because
// nothing in a manifest says who created a file).
//
// REDA's types are NOT here. They are declared by the EDA app itself (contract, section 1).
//
// Node-free and import-free on purpose: the token route's twin is a port of this file, and an app frame, the host
// page and a Worker all load it as is.

export const BINDING_KINDS = ['whole', 'custom', 'presence'];

export const BINDING_LIMITS = {
  maxCollabTypes: 32,
  maxMediaTypeChars: 255,
  maxBindingPathChars: 256,
  maxExportChars: 64,
  maxBindingIdChars: 400,
  maxVersion: 1_000_000,
  /** A manifest file id (lib/casfs/core.ts `checkDirManifest`). */
  maxFileIdChars: 40,
};

// The module every first-party `whole` format is bound with: the file-room hook, to which the app hands its own
// serialiser (the same function its collab kit already calls `projectSnapshot`). Plain text has a binding of its
// own, because no app owns that format.
const HOOK = new URL('./file-rooms.js', import.meta.url).href;

const fp = (mediaType, name, exp, binding = HOOK) => Object.freeze({
  mediaType, kind: 'whole', bindingId: 'robutler/' + name, bindingVersion: 1, binding, export: exp, merge: null,
});

/** What the platform registers. P1c: Docs, Notes, Sheets, Slides, the Whiteboard and plain text. No REDA type. */
export const FIRST_PARTY_BINDINGS = Object.freeze([
  fp('application/vnd.robutler.docs+json', 'docs', 'robutler.docs+json'),
  fp('application/vnd.robutler.note+json', 'notes', 'robutler.note+json'),
  fp('application/vnd.robutler.note-workspace+json', 'notes', 'robutler.note-workspace+json'),
  fp('application/vnd.robutler.sheets+json', 'sheets', 'robutler.sheets+json'),
  fp('application/vnd.robutler.slides+json', 'slides', 'robutler.slides+json'),
  fp('application/vnd.robutler.board+json', 'whiteboard', 'robutler.board+json'),
  fp('text/plain', 'text', 'text/plain; charset=utf-8', new URL('./bindings/text.js', import.meta.url).href),
]);

const MEDIA_RE = /^[a-z0-9][a-z0-9!#$&^_.+-]{0,126}\/[a-z0-9][a-z0-9!#$&^_.+-]{0,126}$/;
const WIDGET_TYPE_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const PATH_SEG_RE = /^[A-Za-z0-9._-]{1,128}$/;
const EXPORT_RE = /^[\x21-\x7e][\x20-\x7e]{0,63}$/;
const MERGE_RE = /^[a-z0-9][a-z0-9._/-]{0,63}$/;
const FIRST_PARTY_ID_RE = /^robutler\/[a-z0-9][a-z0-9-]{0,39}$/;

const isObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const isVersion = (v) => typeof v === 'number' && Number.isSafeInteger(v) && v >= 1 && v <= BINDING_LIMITS.maxVersion;

/** A media type as the registry keys it: lower case, parameters dropped. '' when it is not a media type. */
export function normMediaType(v) {
  if (typeof v !== 'string' || v.length > BINDING_LIMITS.maxMediaTypeChars) return '';
  const base = v.split(';')[0].trim().toLowerCase();
  return MEDIA_RE.test(base) ? base : '';
}

/** A module path inside an app's own bundle, in canonical form, or '' (hostile input). */
export function bundlePath(v) {
  if (typeof v !== 'string' || v.length === 0 || v.length > BINDING_LIMITS.maxBindingPathChars) return '';
  const segs = v.split('/');
  for (const s of segs) if (!PATH_SEG_RE.test(s) || s === '.' || s === '..') return '';
  if (!/\.m?js$/.test(segs[segs.length - 1])) return '';
  return segs.join('/');
}

function firstParty(mediaType) {
  for (const b of FIRST_PARTY_BINDINGS) if (b.mediaType === mediaType) return b;
  return null;
}

/** True when the platform itself registers this media type. */
export function isFirstPartyType(mediaType) {
  return !!firstParty(normMediaType(mediaType));
}

/**
 * THE ONE READER of an app's `collabTypes` (contract Q4). `source` is what the caller holds about the app:
 *   { widgetType, metadata?, widgetJson? }
 * `metadata` is the app row's metadata (where the `<meta name="robutler:widget">` declaration lands at seed, and
 * where a published bundle keeps a snapshot of its `widget.json`); `widgetJson` is a parsed `widget.json` when the
 * caller already read one. The row's own declaration wins over a manifest. Answers validated declarations, each
 * stamped with the app's `widgetType`; never throws.
 */
export function collabTypesOf(source) {
  if (!isObject(source)) return [];
  const widgetType = typeof source.widgetType === 'string' && WIDGET_TYPE_RE.test(source.widgetType) ? source.widgetType : '';
  if (!widgetType) return [];
  const meta = isObject(source.metadata) ? source.metadata : null;
  const snap = meta && isObject(meta.bundle) && isObject(meta.bundle.manifestSnapshot) ? meta.bundle.manifestSnapshot : null;
  const json = isObject(source.widgetJson) ? source.widgetJson : null;
  let raw = null;
  for (const c of [meta, json, snap]) {
    if (c && Array.isArray(c.collabTypes)) { raw = c.collabTypes; break; }
  }
  if (!raw) return [];
  const out = [];
  const seen = new Set();
  for (const d of raw.slice(0, BINDING_LIMITS.maxCollabTypes)) {
    if (!isObject(d)) continue;
    if (Object.keys(d).some((k) => !['mediaType', 'kind', 'binding', 'export', 'version', 'merge'].includes(k))) continue;
    const mediaType = normMediaType(d.mediaType);
    if (!mediaType || seen.has(mediaType)) continue;
    if (!BINDING_KINDS.includes(d.kind)) continue;
    const presence = d.kind === 'presence';
    // A presence room runs no handler and writes no file, so it may name neither.
    const binding = d.binding === undefined && presence ? 'presence' : bundlePath(d.binding);
    if (!binding) continue;
    const exp = d.export === undefined && presence ? null : (typeof d.export === 'string' && EXPORT_RE.test(d.export) ? d.export : '');
    if (exp === '') continue;
    if (d.version !== undefined && !isVersion(d.version)) continue;
    if (d.merge !== undefined && d.merge !== null && !(typeof d.merge === 'string' && MERGE_RE.test(d.merge))) continue;
    seen.add(mediaType);
    out.push({ mediaType, kind: d.kind, binding, export: exp, version: d.version === undefined ? 1 : d.version, merge: d.merge === undefined ? null : d.merge, widgetType });
  }
  return out;
}

function fromDeclaration(d, widgetTypeHint) {
  if (!isObject(d)) return null;
  const widgetType = typeof d.widgetType === 'string' && WIDGET_TYPE_RE.test(d.widgetType) ? d.widgetType : (typeof widgetTypeHint === 'string' && WIDGET_TYPE_RE.test(widgetTypeHint) ? widgetTypeHint : '');
  if (!widgetType) return null;
  // Through the one reader again: a caller may hand raw declarations, and nothing unchecked becomes a binding.
  const [v] = collabTypesOf({ widgetType, metadata: { collabTypes: [{ mediaType: d.mediaType, kind: d.kind, ...(d.binding === undefined || (d.kind === 'presence' && d.binding === 'presence') ? {} : { binding: d.binding }), ...(d.export === undefined || d.export === null ? {} : { export: d.export }), ...(d.version === undefined ? {} : { version: d.version }), ...(d.merge === undefined || d.merge === null ? {} : { merge: d.merge }) }] } });
  if (!v) return null;
  const bindingId = 'app:' + widgetType + '/' + v.binding;
  if (bindingId.length > BINDING_LIMITS.maxBindingIdChars) return null;
  return { mediaType: v.mediaType, kind: v.kind, bindingId, bindingVersion: v.version, binding: v.binding, export: v.export, merge: v.merge };
}

/**
 * The binding of a media type, or null: a plain file (no room, saves by compare-and-swap).
 *
 *   lookupBinding(mediaType, appCollabTypes?, opts?)
 *     -> { mediaType, kind, bindingId, bindingVersion, binding, export, merge } | null
 *
 * Order: the opening app's own declaration, then the platform's, then null. The app's declaration is honoured only
 * for a media type the platform does not register, or when `opts.createdByApp` is true (the file was created by that
 * app). `opts.widgetType` names the app when the declarations do not carry it (`collabTypesOf` stamps it).
 */
export function lookupBinding(mediaType, appCollabTypes, opts) {
  const mt = normMediaType(mediaType);
  if (!mt) return null;
  const platform = firstParty(mt);
  const o = isObject(opts) ? opts : {};
  if (Array.isArray(appCollabTypes) && (!platform || o.createdByApp === true)) {
    for (const d of appCollabTypes.slice(0, BINDING_LIMITS.maxCollabTypes)) {
      if (!isObject(d) || normMediaType(d.mediaType) !== mt) continue;
      const b = fromDeclaration(d, o.widgetType);
      if (b) return b;
      break; // one declaration per media type: a bad one is not skipped in favour of a later one
    }
  }
  return platform ? { ...platform } : null;
}

/** What a room records and a token carries: `{ mediaType, kind, bindingId, bindingVersion }`. */
export function bindingRecord(b) {
  return { mediaType: b.mediaType, kind: b.kind, bindingId: b.bindingId, bindingVersion: b.bindingVersion };
}

/** What a client sends with a token request: `{ mediaType, bindingId, bindingVersion }`. */
export function bindingClaim(b) {
  return { mediaType: b.mediaType, bindingId: b.bindingId, bindingVersion: b.bindingVersion };
}

/** A claim from the wire, checked as hostile input. Null when it is not one. */
export function checkBindingClaim(raw) {
  if (!isObject(raw)) return null;
  if (Object.keys(raw).some((k) => !['mediaType', 'bindingId', 'bindingVersion', 'kind'].includes(k))) return null;
  const mediaType = normMediaType(raw.mediaType);
  if (!mediaType || mediaType !== raw.mediaType) return null;
  if (typeof raw.bindingId !== 'string' || raw.bindingId.length > BINDING_LIMITS.maxBindingIdChars) return null;
  if (!FIRST_PARTY_ID_RE.test(raw.bindingId)) {
    const m = /^app:([^/]+)\/(.+)$/.exec(raw.bindingId);
    if (!m || !WIDGET_TYPE_RE.test(m[1]) || !(m[2] === 'presence' || bundlePath(m[2]) === m[2])) return null;
  }
  if (!isVersion(raw.bindingVersion)) return null;
  if (raw.kind !== undefined && !BINDING_KINDS.includes(raw.kind)) return null;
  return { mediaType, bindingId: raw.bindingId, bindingVersion: raw.bindingVersion };
}

/** The app a claimed binding id names (`app:<widgetType>/...`), or null for a platform binding. */
export function claimWidgetType(bindingId) {
  const m = typeof bindingId === 'string' ? /^app:([^/]+)\//.exec(bindingId) : null;
  return m && WIDGET_TYPE_RE.test(m[1]) ? m[1] : null;
}

/**
 * The full binding a claim stands for, decided by the side that does NOT trust the claimant (the token route): the
 * platform's binding when the media type is registered, else the named app's own declaration for that media type.
 * Null when the claim names anything else, which the caller answers as `Cas:BindingMismatch`.
 */
export function resolveBindingClaim(claim, appCollabTypes) {
  const c = checkBindingClaim(claim);
  if (!c) return null;
  const b = lookupBinding(c.mediaType, appCollabTypes, { widgetType: claimWidgetType(c.bindingId) || undefined });
  if (!b || b.bindingId !== c.bindingId || b.bindingVersion !== c.bindingVersion) return null;
  return b;
}

/** True when two records (or a record and a claim's resolved binding) name one binding. */
export function sameBinding(a, b) {
  return isObject(a) && isObject(b) && a.mediaType === b.mediaType && a.kind === b.kind && a.bindingId === b.bindingId && a.bindingVersion === b.bindingVersion;
}

/** A stored record, checked (the room's persisted metadata is read back through this). Null when it is not one. */
export function checkBindingRecord(raw) {
  if (!isObject(raw) || !BINDING_KINDS.includes(raw.kind)) return null;
  const c = checkBindingClaim({ mediaType: raw.mediaType, bindingId: raw.bindingId, bindingVersion: raw.bindingVersion });
  return c ? { mediaType: c.mediaType, kind: raw.kind, bindingId: c.bindingId, bindingVersion: c.bindingVersion } : null;
}

// ── The document name of a file's room (contract section 2) ───────────────────

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const FILE_ID_RE = /^[a-z0-9]{1,40}$/;

/** `<projectId>/<fileId>`: the scope id of a `file` room. Throws on anything else: a room is never named by a path. */
export function fileScopeId(projectId, fileId) {
  const p = typeof projectId === 'string' ? projectId.toLowerCase() : '';
  if (!UUID_RE.test(p) || typeof fileId !== 'string' || !FILE_ID_RE.test(fileId)) throw new Error('a file room is named by a project id and a manifest file id');
  return p + '/' + fileId;
}

/** `file:<projectId>/<fileId>`: the document name. */
export function fileRoomName(projectId, fileId) {
  return 'file:' + fileScopeId(projectId, fileId);
}

/** `{ projectId, fileId }` of a `file` scope id (`<projectId>/<fileId>`), or null. */
export function parseFileScopeId(scopeId) {
  if (typeof scopeId !== 'string' || scopeId.length > 36 + 1 + BINDING_LIMITS.maxFileIdChars) return null;
  const i = scopeId.indexOf('/');
  if (i !== 36) return null;
  const projectId = scopeId.slice(0, i);
  const fileId = scopeId.slice(i + 1);
  return UUID_RE.test(projectId) && FILE_ID_RE.test(fileId) ? { projectId, fileId } : null;
}

/** `{ projectId, fileId }` of a document name `file:<projectId>/<fileId>`, or null. */
export function parseFileRoomName(name) {
  return typeof name === 'string' && name.startsWith('file:') ? parseFileScopeId(name.slice(5)) : null;
}
