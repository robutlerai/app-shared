/**
 * maps-save — community map ingest for grid-based arcade apps.
 *
 * One implementation, two registration surfaces (same story as
 * submit-score.js): seeded on @robutler for canonical system mounts, and
 * bundle-declared so a published/remixed app runs it on the PUBLISHER's
 * dedicated agent — community maps then live in the publisher's store.
 *
 * Storage (app-scope KV, partitioned per calling app):
 *   'maps'                → { items: [meta] }   published index (no grids)
 *   'map:<slug>'          → meta + grid          published map body
 *   'mapdi:<uid>'         → { items: [meta] }   caller's draft index
 *   'mapd:<uid>:<slug>'   → meta + grid          draft body
 * Ratings/plays live in sibling rows (maprate/maprx/mapplays) written by
 * maps-rate / maps-played — write-sets stay disjoint so concurrent
 * publish + rate can't clobber each other.
 *
 * Ownership: entries record the author uid (u) server-side. Edits/removal
 * of a published map: the author, or the APP PUBLISHER (verified
 * `ctx.source.widget.appOwnerId` claim) — the publisher curates the app's
 * official/default map set and moderates the community shelf. `official`
 * is honored only for the publisher; official maps surface in the app's
 * default map picker (and may shadow a built-in style by name).
 */
const MAX_PUBLISHED = 200;
const MAX_DRAFTS = 20;
const MAX_NAME = 24;
const MAX_DESC = 200;
const MAX_ROWS = 40;
const MAX_COLS = 48;
const MAX_GRID_CHARS = 4096;
// Tiles + author placement markers (P spawn, 1/2 team spawns, D/E team bases).
const TILE_RE = /^[.BSUWCXYRPDE12]*$/;
const BIOMES = ['island', 'land'];
const MODES = ['versus', 'lms', 'team', 'ctf', 'defense'];
// Authored scenery apron around the arena (renderer-only): band width 6 on
// each side, chars R rock / U plants / S crystal / W water.
const DECOR_M = 6;
const DECOR_RE = /^[.RUSW]*$/;

export default async function mapsSave(ctx) {
  const args = ((ctx && ctx.request && ctx.request.body) || {}).args || {};
  const uid = (ctx && ctx.auth && (ctx.auth.userId || ctx.auth.user_id)) || null;
  if (!uid) return ok({ ok: false, error: 'sign in to save maps' });
  const appOwnerId = (ctx && ctx.source && ctx.source.widget && ctx.source.widget.appOwnerId) || null;
  const isAppOwner = !!appOwnerId && uid === appOwnerId;

  try {
    const kv = ctx.kv.at('app');

    if (typeof args.remove === 'string') return removeMap(kv, uid, isAppOwner, args.remove);
    // Fast path: the app publisher pins/unpins an EXISTING map as official
    // without resubmitting its grid.
    if (args.setOfficial && typeof args.setOfficial === 'object') {
      if (!isAppOwner) return ok({ ok: false, error: 'only the app publisher curates official maps' });
      const k3 = String(args.setOfficial.key || '');
      if (k3.indexOf('map:') !== 0) return ok({ ok: false, error: 'bad key' });
      const flag = args.setOfficial.official === true ? 1 : 0;
      const idx3 = (await kv.get('maps')) || { items: [] };
      const items3 = Array.isArray(idx3.items) ? idx3.items : [];
      const entry3 = items3.find(function (e) { return e.k === k3; });
      if (!entry3) return ok({ ok: false, error: 'not found' });
      entry3.o = flag;
      await kv.put('maps', { items: items3 });
      const body3 = await kv.get(k3);
      if (body3) { body3.o = flag; await kv.put(k3, body3); }
      return ok({ ok: true, key: k3, official: flag === 1 });
    }

    // ---- validate the submission --------------------------------------
    const name = (typeof args.name === 'string' ? args.name : '')
      .replace(/[^\P{C}]/gu, '').trim().slice(0, MAX_NAME);
    if (!name) return ok({ ok: false, error: 'name required' });
    const desc = (typeof args.desc === 'string' ? args.desc : '')
      .replace(/[^\P{C}]/gu, '').trim().slice(0, MAX_DESC);
    const author = (typeof args.author === 'string' ? args.author : '')
      .replace(/[^\P{C}]/gu, '').trim().slice(0, MAX_NAME);
    const players = Math.max(2, Math.min(8, Math.round(Number(args.players)) || 6));
    const grid = normalizeGrid(args.grid);
    if (!grid.ok) return ok({ ok: false, error: grid.error });
    const decor = normalizeDecor(args.decor, grid.w, grid.h);
    if (!decor.ok) return ok({ ok: false, error: decor.error });
    // horizon: far-ridge/spire density levels (0..3) + arrangement seed
    const envIn = args.env && typeof args.env === 'object' ? args.env : null;
    const lvl = function (v, dflt) { const n = Math.round(Number(v)); return n >= 0 && n <= 3 ? n : dflt; };
    const envMeta = envIn ? { r: lvl(envIn.ridge, 2), s: lvl(envIn.spires, 2), x: (Number(envIn.seed) || 0) >>> 0 } : null;

    const slug = slugOf(typeof args.slug === 'string' && args.slug ? args.slug : name);
    if (!slug) return ok({ ok: false, error: 'name yields an empty slug' });
    // biome/mode: omitted args PRESERVE what a prior version stored (an
    // explicit '' clears mode back to "any"); fresh maps default to 'land'.
    const biome = BIOMES.indexOf(args.biome) >= 0 ? args.biome : null;
    const gameMode = MODES.indexOf(args.mode) >= 0 ? args.mode : (args.mode === '' ? '' : null);
    const official = args.official === true && isAppOwner;
    const entryMeta = {
      n: name, d: desc || undefined, a: author || undefined, u: uid,
      p: players, w: grid.w, h: grid.h,
      b: biome === null ? 'land' : biome, m: gameMode || undefined,
      e: envMeta || undefined,
      o: official ? 1 : 0, t: Date.now(),
    };

    // ---- draft save (publish !== true) --------------------------------
    if (args.publish !== true) {
      const dkey = 'mapd:' + uid + ':' + slug;
      const row = 'mapdi:' + uid;
      const idx = (await kv.get(row)) || { items: [] };
      let items = Array.isArray(idx.items) ? idx.items : [];
      const existing = items.some(function (e) { return e.k === dkey; });
      if (!existing && items.length >= MAX_DRAFTS) {
        return ok({ ok: false, error: 'draft shelf full (' + MAX_DRAFTS + ')' });
      }
      items = items.filter(function (e) { return e.k !== dkey; });
      items.unshift(Object.assign({ k: dkey }, entryMeta));
      await kv.put(dkey, Object.assign({ k: dkey, grid: grid.rows, decor: decor.rows || undefined }, entryMeta));
      await kv.put(row, { items: items });
      return ok({ ok: true, key: dkey, draft: true });
    }

    // ---- publish -------------------------------------------------------
    const key = 'map:' + slug;
    const idx = (await kv.get('maps')) || { items: [] };
    let items = Array.isArray(idx.items) ? idx.items : [];
    const prior = items.find(function (e) { return e.k === key; });
    if (prior && prior.u !== uid && !isAppOwner) {
      return ok({ ok: false, error: 'a map with this name exists and is not yours' });
    }
    if (!prior && items.length >= MAX_PUBLISHED) {
      return ok({ ok: false, error: 'community shelf full (' + MAX_PUBLISHED + ' maps)' });
    }
    // The publisher editing someone else's map keeps THEIR authorship.
    if (prior && prior.u !== uid) { entryMeta.u = prior.u; entryMeta.a = prior.a; }
    // Omitted metadata inherits the prior version's values.
    if (prior && biome === null) entryMeta.b = prior.b || 'land';
    if (prior && gameMode === null) entryMeta.m = prior.m;
    if (prior && !envMeta) entryMeta.e = prior.e;
    // Only the publisher moves the official flag. An author republishing a
    // map the publisher pinned keeps it pinned (and can't self-pin: see
    // `official` above); a publisher edit without an explicit flag keeps
    // the prior state too.
    if (prior && (!isAppOwner || args.official === undefined)) entryMeta.o = prior.o ? 1 : 0;
    items = items.filter(function (e) { return e.k !== key; });
    items.unshift(Object.assign({ k: key }, entryMeta));
    await kv.put(key, Object.assign({ k: key, grid: grid.rows, decor: decor.rows || undefined }, entryMeta));
    await kv.put('maps', { items: items });
    // Publishing from a draft consumes the draft.
    if (typeof args.draft === 'string' && args.draft.indexOf('mapd:' + uid + ':') === 0) {
      const row = 'mapdi:' + uid;
      const didx = (await kv.get(row)) || { items: [] };
      await kv.put(row, { items: (didx.items || []).filter(function (e) { return e.k !== args.draft; }) });
      try { await kv.delete(args.draft); } catch (_e2) { /* body row is orphan-safe */ }
    }
    return ok({ ok: true, key: key, official: entryMeta.o === 1 });
  } catch (_e) {
    return ok({ ok: false, error: 'maps unavailable outside a widget' });
  }
}

async function removeMap(kv, uid, isAppOwner, key) {
  if (key.indexOf('mapd:' + uid + ':') === 0) {
    const row = 'mapdi:' + uid;
    const idx = (await kv.get(row)) || { items: [] };
    await kv.put(row, { items: (idx.items || []).filter(function (e) { return e.k !== key; }) });
    try { await kv.delete(key); } catch (_e) { /* index is authoritative */ }
    return ok({ ok: true, removed: key });
  }
  if (key.indexOf('map:') === 0) {
    const idx = (await kv.get('maps')) || { items: [] };
    const items = Array.isArray(idx.items) ? idx.items : [];
    const entry = items.find(function (e) { return e.k === key; });
    if (!entry) return ok({ ok: false, error: 'not found' });
    if (entry.u !== uid && !isAppOwner) return ok({ ok: false, error: 'only the author or the app publisher can remove it' });
    await kv.put('maps', { items: items.filter(function (e) { return e.k !== key; }) });
    try { await kv.delete(key); } catch (_e) { /* index is authoritative */ }
    return ok({ ok: true, removed: key });
  }
  return ok({ ok: false, error: 'bad key' });
}

/** Uppercase, char-check and size-check a submitted grid (string[]). */
function normalizeGrid(raw) {
  if (!Array.isArray(raw) || raw.length < 5) return { ok: false, error: 'grid must be an array of at least 5 rows' };
  if (raw.length > MAX_ROWS) return { ok: false, error: 'grid too tall (max ' + MAX_ROWS + ' rows)' };
  const rows = [];
  let total = 0;
  const w = String(raw[0] || '').length;
  if (w < 5 || w > MAX_COLS) return { ok: false, error: 'grid rows must be 5..' + MAX_COLS + ' chars' };
  for (let i = 0; i < raw.length; i++) {
    const row = String(raw[i] || '').toUpperCase();
    if (row.length !== w) return { ok: false, error: 'all grid rows must be the same length' };
    if (!TILE_RE.test(row)) return { ok: false, error: 'grid may only use . B S U W C X Y R' };
    total += row.length;
    rows.push(row);
  }
  if (total > MAX_GRID_CHARS) return { ok: false, error: 'grid too large' };
  return { ok: true, rows: rows, w: w, h: rows.length };
}

/** Optional scenery apron: rows of exactly (h + 2*DECOR_M) x (w + 2*DECOR_M),
 *  chars .RUSW. The arena window inside the band is blanked (scenery never
 *  overlaps gameplay tiles). Absent/empty → { ok, rows: null }. */
function normalizeDecor(raw, w, h) {
  if (raw == null) return { ok: true, rows: null };
  if (!Array.isArray(raw)) return { ok: false, error: 'decor must be an array of rows' };
  const dw = w + DECOR_M * 2, dh = h + DECOR_M * 2;
  if (raw.length !== dh) return { ok: false, error: 'decor must be ' + dh + ' rows for this arena' };
  const rows = [];
  let any = false;
  for (let y = 0; y < dh; y++) {
    let row = String(raw[y] || '').toUpperCase();
    if (row.length !== dw) return { ok: false, error: 'decor rows must be ' + dw + ' chars' };
    if (!DECOR_RE.test(row)) return { ok: false, error: 'decor may only use . R U S W' };
    if (y >= DECOR_M && y < DECOR_M + h) {
      row = row.slice(0, DECOR_M) + '.'.repeat(w) + row.slice(DECOR_M + w);
    }
    if (/[RUSW]/.test(row)) any = true;
    rows.push(row);
  }
  return { ok: true, rows: any ? rows : null };
}

function slugOf(s) {
  return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32);
}

function ok(obj) {
  return { status: 200, headers: { 'content-type': 'application/json' }, body: JSON.stringify(obj) };
}
