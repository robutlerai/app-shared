/**
 * Template-shelf operations composed from the library client's primitives
 * (put / promote / remove / list) — rename, keep-a-copy, stop sharing, edit
 * definition, and binding a shelf template by name into the TEMPLATES table.
 *
 * Pure module: no imports, no window at module scope. Everything host-bound
 * arrives injected (`shelf`, `read`), so the composition logic is unit-tested
 * in Node while the widget passes the real client.
 */

/** The slug a template binds under: `template: departmental-newsletter`.
 *  MUST match the library fn's own key slugging so names round-trip. */
export function slugName(s) {
  return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48);
}

/** Default entry-blob reader (public CAS by cid). Injectable for tests. */
export async function readEntryData(entry) {
  const blob = await window.host.content.readPublic(entry.c);
  if (!blob) throw new Error('file not available');
  return JSON.parse(await blob.text());
}

const err = (r, fallback) => (r && r.error) || (r && r.ok === false ? fallback : null);

/** Put someone else's shared template on MY shelf (private), payload intact. */
export async function keepCopy(shelf, entry, read = readEntryData) {
  try {
    const data = await read(entry);
    const r = await shelf.put('template', entry.n, data, entry.l || 'Templates', false, entry.d || '');
    return err(r, 'could not save a copy') ? { error: err(r, 'could not save a copy') } : { ok: true, key: r.key || r.k };
  } catch (e) { return { error: String((e && e.message) || e) }; }
}

/** Republish under the new name, re-share if the old entry was shared, then
 *  remove the old key — create-before-delete, so a failure never loses the
 *  template. Installed-copy records keep working (they pin the blob cid). */
export async function renameEntry(shelf, entry, newName, read = readEntryData) {
  const name = String(newName || '').trim();
  if (!name) return { error: 'give the template a name' };
  if (slugName(name) === slugName(entry.n)) return { ok: true, key: entry.k, unchanged: true };
  try {
    const data = await read(entry);
    const r = await shelf.put('template', name, data, entry.l || 'Templates', false, entry.d || '');
    const e1 = err(r, 'could not save under the new name');
    if (e1) return { error: e1 };
    if (!entry.p) {
      const p = await shelf.promote({ k: r.key || r.k });
      const e2 = err(p, 'renamed privately; sharing the new name failed');
      if (e2) return { error: e2 };
    }
    const d = await shelf.remove(entry);
    const e3 = err(d, 'renamed, but the old entry is still listed');
    if (e3) return { error: e3 };
    return { ok: true, key: r.key || r.k };
  } catch (e) { return { error: String((e && e.message) || e) }; }
}

/** Take a shared entry of mine back to private: private copy first, then
 *  remove the shared row. */
export async function stopSharing(shelf, entry, read = readEntryData) {
  if (entry.p) return { ok: true, unchanged: true };
  try {
    const data = await read(entry);
    const r = await shelf.put('template', entry.n, data, entry.l || 'Templates', false, entry.d || '');
    const e1 = err(r, 'could not keep a private copy');
    if (e1) return { error: e1 };
    const d = await shelf.remove(entry);
    const e2 = err(d, 'kept privately, but it is still shared');
    if (e2) return { error: e2 };
    return { ok: true, key: r.key || r.k };
  } catch (e) { return { error: String((e && e.message) || e) }; }
}

/** Replace the entry's key set (Edit definition). Same name → same slug, so
 *  the put updates in place; a shared entry is re-shared. The page picture is
 *  kept as it was — it re-bakes on the next save from a live document. */
export async function saveDefinition(shelf, entry, keys, read = readEntryData) {
  if (!keys || typeof keys !== 'object' || Array.isArray(keys)) return { error: 'the definition must be a set of keys' };
  try {
    const data = await read(entry);
    const r = await shelf.put('template', entry.n, { ...data, keys }, entry.l || 'Templates', false, entry.d || '');
    const e1 = err(r, 'could not save the definition');
    if (e1) return { error: e1 };
    if (!entry.p) {
      const p = await shelf.promote({ k: r.key || r.k });
      const e2 = err(p, 'saved privately; re-sharing failed');
      if (e2) return { error: e2 };
    }
    return { ok: true, key: r.key || r.k };
  } catch (e) { return { error: String((e && e.message) || e) }; }
}

/**
 * `template: <name>` binding: resolve a non-builtin template name through the
 * shelf and REGISTER it into the live TEMPLATES table as a derived entry
 * (its own keys over its `template` base, exactly like a venue variant).
 * `publish.listed: false` keeps it out of the picker's family cards;
 * `publish.family: '__custom'` lights the Custom card for bound documents.
 * Every resolver (editor, typeset, exports, fonts) shares the one mutated
 * table, so registration is process-wide by construction.
 */
export async function ensureShelfTemplate(shelf, TEMPLATES, name, read = readEntryData) {
  const slug = String(name || '');
  if (!slug) return { ok: false };
  if (TEMPLATES[slug]) return { ok: true, existing: true };
  let items;
  try { items = await shelf.list(); } catch (_e) { return { ok: false }; }
  const hit = (items || [])
    .filter((e) => e && e.y === 'template' && slugName(e.n) === slug)
    .sort((a, b) => (a.p ? 0 : 1) - (b.p ? 0 : 1))[0]; // mine beats shared on a name clash
  if (!hit) return { ok: false, notFound: true };
  try {
    const data = await read(hit);
    if (!data || !data.keys || typeof data.keys !== 'object') return { ok: false };
    TEMPLATES[slug] = {
      ...data.keys,
      'publish.family': '__custom',
      'publish.listed': false,
      'publish.name': hit.n,
    };
    return { ok: true, entry: hit };
  } catch (_e) { return { ok: false }; }
}
