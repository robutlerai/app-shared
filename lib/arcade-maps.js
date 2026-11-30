/**
 * arcade-maps — shared community-maps client for grid-based mini-games.
 *
 * Thin wrapper over the app-scope maps fns (`maps-save` / `maps-list` /
 * `maps-get` / `maps-rate` / `maps-played`). Invoked UNPREFIXED so the
 * widget fn route dispatches to the app's OWN host agent — the
 * publisher's dedicated agent for a published/remixed game (its map shelf
 * lives in the publisher's store), falling back to the @robutler
 * registrations for canonical system mounts.
 *
 * Degrades to a silent no-op wherever the app scope can't resolve — solo
 * play, the static /widgets/ dev path — so games never gate on it.
 *
 * Entry shapes (server-authoritative, see arcade-tools/maps-*.js):
 *   list()  → { items:[{ k,n,d,a,p,w,h,o,t, plays, r:{n,avg}|null, own? }],
 *               drafts:[{ k,n,d,p,w,h,t, own:true }], isAppOwner }
 *   get(k)  → { k,n,d,a,p,w,h,o,t, grid:[row], own? } | null
 */

export function communityMaps(host) {
  const canTry = !!(host && host.fn && host.fn.invoke);
  const call = async (name, args) => {
    if (!canTry) return null;
    try { return await host.fn.invoke(name, args || {}); } catch (_) { return null; }
  };

  return {
    available: () => canTry,

    /** Published shelf + caller's drafts. Never throws. */
    async list() {
      const res = await call('maps-list');
      return res && res.ok
        ? { items: res.items || [], drafts: res.drafts || [], isAppOwner: !!res.isAppOwner }
        : { items: [], drafts: [], isAppOwner: false };
    },

    /** One map body (grid included) by key. Null when unavailable. */
    async get(key) {
      const res = await call('maps-get', { key });
      return res && res.ok ? res.entry : null;
    },

    /**
     * Save a map. opts: { name, desc, players, grid, slug?, publish?,
     * official?, draft? (draft key consumed on publish), author? }.
     * Resolves { ok, key?, draft?, official?, error? }.
     */
    async save(opts) {
      const res = await call('maps-save', opts);
      return res || { ok: false, error: 'unavailable' };
    },

    /** Remove a published map ('map:*', author/publisher) or own draft. */
    async remove(key) {
      const res = await call('maps-save', { remove: key });
      return res || { ok: false, error: 'unavailable' };
    },

    /** App publisher only: pin/unpin a published map as official. */
    async setOfficial(key, official) {
      const res = await call('maps-save', { setOfficial: { key, official: !!official } });
      return res || { ok: false, error: 'unavailable' };
    },

    /** Rate 1..5. Resolves { ok, r?: { n, avg }, error? }. */
    async rate(key, stars) {
      const res = await call('maps-rate', { key, stars });
      return res || { ok: false, error: 'unavailable' };
    },

    /** Host-only: count a round start on this map. Fire-and-forget. */
    played(key) {
      call('maps-played', { key });
    },
  };
}
