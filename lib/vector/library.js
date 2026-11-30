/**
 * library.js — the shared CID-backed asset library.
 *
 * Architecture (unchanged from vector-editor, just no longer app-local): a
 * published entry's BLOB goes to CAS as a public content row via
 * `host.content.export`, and the app-scope KV keeps only a small index row
 * `{ k, y: kind, n: name, a: author, c: cid, z: size, l: library }`. Nothing
 * large ever lives in KV, and installing is a public CAS read by cid.
 *
 * Kind handling is INJECTED, because what "a component" or "a variable set"
 * means is app-specific: pass `kinds = { component: { pack, unpack }, vars: …,
 * script: … }`. A kind that is absent simply cannot be published or installed,
 * which is how a host opts out of what it does not support.
 *
 * `installs` are recorded per-document (`meta.libInstalls`) so the UI can show
 * an Update badge when an entry is republished under a new cid.
 */

const slug = (s) => String(s || 'item').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32) || 'item';
const DRAFTS_KEY = 've:libDrafts';

/**
 * Publishing is public, so an entry is credited to the account's handle and
 * never to the profile name (which is usually the person's real first and last
 * name). Callers that override `author` are held to the same rule.
 */
export function publisherHandle() {
  try {
    const u = (window.host && window.host.user && window.host.user.current && window.host.user.current()) || {};
    const h = u.username && String(u.username).trim();
    return h ? '@' + h.replace(/^@/, '') : 'anon';
  } catch (_) { return 'anon'; }
}

export function createLibrary({ metaGet, metaSet, author = publisherHandle, kinds = {} }) {
  let namesCache = [];

  const draftsGet = () => { try { return JSON.parse(localStorage.getItem(DRAFTS_KEY) || '[]'); } catch (_) { return []; } };
  const draftsAdd = (nm) => {
    try {
      const ds = draftsGet();
      if (!ds.includes(nm)) { ds.push(nm); localStorage.setItem(DRAFTS_KEY, JSON.stringify(ds.slice(0, 20))); }
    } catch (_) {}
  };

  /** The library is only usable inside the portal — it needs fns + public CAS. */
  const on = () => !!(window.host && window.host.fn && window.host.fn.invoke
    && window.host.content && window.host.content.export && window.host.content.readPublic);

  const names = () => {
    const seen = new Set(); const out = [];
    ['Shared', ...namesCache, ...draftsGet()].forEach((n) => {
      const k = String(n || '').trim(); if (!k) return;
      const lk = k.toLowerCase();
      if (!seen.has(lk)) { seen.add(lk); out.push(k); }
    });
    return out;
  };

  // PRIVATE-BY-DEFAULT: a plain save lands on the caller's private shelf —
  // only they see it in list(). `share: true` (or promote() later) makes it
  // visible to everyone using the app. The blob itself is an unlisted public
  // CAS row either way (the cid is unguessable); "private" is the INDEX.
  const put = async (kind, name, obj, libName, share = false, desc = '') => {
    try {
      const json = JSON.stringify(obj);
      if (json.length > 512 * 1024) return { error: 'too large to publish (512KB)' };
      const exp = await window.host.content.export(json, { name: slug(name) + '.' + kind + '.json', mime: 'application/json', visibility: 'public' });
      if (!exp || !exp.id) return { error: 'could not store the file' };
      const res = await window.host.fn.invoke('robutler/library-publish', { name, kind, cid: exp.id, size: json.length, author: author(), lib: libName || 'Shared', share: !!share, desc: String(desc || '').slice(0, 140) || undefined });
      return res && res.ok ? res : { error: (res && res.error) || 'publish failed' };
    } catch (e) {
      // surface the REAL failure — the old blanket message ("needs the app to
      // run inside the portal") hid auth/policy errors and misled everyone.
      return { error: 'publish failed: ' + String((e && e.message) || e) };
    }
  };

  /** Move one of MY private entries into the app-shared index. */
  const promote = async (entry) => {
    try {
      const res = await window.host.fn.invoke('robutler/library-publish', { promote: entry.k });
      return res && res.ok ? res : { error: (res && res.error) || 'publish failed' };
    } catch (e) { return { error: String((e && e.message) || e) }; }
  };

  /** Delete my private entry, or a shared entry I published. */
  const remove = async (entry) => {
    try {
      const res = await window.host.fn.invoke('robutler/library-publish', { remove: entry.k });
      return res && res.ok ? res : { error: (res && res.error) || 'remove failed' };
    } catch (e) { return { error: String((e && e.message) || e) }; }
  };

  /** 1-5 stars on a LIBRARY (by display name); revote replaces. */
  const rate = async (libName, stars) => {
    try {
      const res = await window.host.fn.invoke('robutler/library-rate', { lib: libName || 'Shared', stars });
      return res && res.ok ? res : { error: (res && res.error) || 'rating failed' };
    } catch (e) { return { error: String((e && e.message) || e) }; }
  };

  let ratingsCache = {}; // libSlug -> { n, avg }, refreshed by list()
  const libSlug = (s) => String(s || 'Shared').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24) || 'shared';
  const list = async () => {
    try {
      const r = await window.host.fn.invoke('robutler/library-list', {});
      const items = r && r.ok && Array.isArray(r.items) ? r.items : [];
      namesCache = [...new Set(items.map((it) => it.l || 'Shared'))];
      ratingsCache = (r && r.ratings && typeof r.ratings === 'object') ? r.ratings : {};
      return items;
    } catch (_) { return []; }
  };
  /** Last-fetched per-library star aggregate for a display name. */
  const ratingOf = (libName) => ratingsCache[libSlug(libName)];

  const installsGet = () => { const r = metaGet('libInstalls'); return r && typeof r === 'object' ? r : {}; };
  const noteInstall = (entry) => {
    const r = { ...installsGet() };
    r[entry.k] = { c: entry.c, t: Date.now() };
    metaSet('libInstalls', r);
  };

  /** Publish whatever `kinds[kind].pack(ref)` returns for this app. */
  const publish = async (kind, ref, libName) => {
    const h = kinds[kind];
    if (!h || !h.pack) return { error: 'this app cannot publish ' + kind };
    const packed = await h.pack(ref);
    if (!packed || packed.error) return { error: (packed && packed.error) || 'nothing to publish' };
    return put(kind, packed.name || kind, packed.data, libName, false, packed.desc || '');
  };

  const install = async (entry, at) => {
    const h = kinds[entry.y];
    if (!h || !h.unpack) return { error: 'this app cannot install ' + entry.y };
    try {
      const blob = await window.host.content.readPublic(entry.c);
      if (!blob) return { error: 'file not available' };
      const data = JSON.parse(await blob.text());
      const res = await h.unpack(data, at);
      if (res && !res.error) noteInstall(entry);
      return res || { ok: true };
    } catch (e) { return { error: String((e && e.message) || e) }; }
  };

  /** Entries whose cid moved on since this doc installed them. */
  const staleCount = (items) => {
    const rec = installsGet();
    return (items || []).filter((e) => rec[e.k] && rec[e.k].c !== e.c).length;
  };

  return { on, names, draftsAdd, list, put, publish, promote, remove, rate, ratingOf, install, installsGet, staleCount, kinds };
}
