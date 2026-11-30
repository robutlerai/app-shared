/**
 * maps-list — community map index readout for the calling app.
 *
 * Returns published maps (metadata only, no grids) joined with star
 * aggregates ('maprx') and play counts ('mapplays'), plus the CALLER's
 * private drafts. Author user ids stay server-side — entries surface
 * `own:true` for the caller's rows instead. `isAppOwner` tells the client
 * whether to show publisher curation controls (official maps, moderation).
 */
export default async function mapsList(ctx) {
  const uid = (ctx && ctx.auth && (ctx.auth.userId || ctx.auth.user_id)) || null;
  const appOwnerId = (ctx && ctx.source && ctx.source.widget && ctx.source.widget.appOwnerId) || null;
  const isAppOwner = !!uid && uid === appOwnerId;
  try {
    const kv = ctx.kv.at('app');
    const idx = (await kv.get('maps')) || { items: [] };
    const rx = (await kv.get('maprx')) || {};
    const plays = (await kv.get('mapplays')) || {};
    const pub = function (e) {
      const slug = String(e.k || '').slice('map:'.length);
      const agg = rx[slug];
      return {
        k: e.k, n: e.n, d: e.d, a: e.a, p: e.p, w: e.w, h: e.h, b: e.b, m: e.m, e: e.e, o: e.o ? 1 : 0, t: e.t,
        plays: typeof plays[slug] === 'number' ? plays[slug] : 0,
        r: agg && agg.n > 0 ? { n: agg.n, avg: Math.round((agg.s / agg.n) * 10) / 10 } : null,
        own: uid && e.u === uid ? true : undefined,
      };
    };
    const items = (Array.isArray(idx.items) ? idx.items : []).map(pub);
    let drafts = [];
    if (uid) {
      const didx = (await kv.get('mapdi:' + uid)) || { items: [] };
      drafts = (Array.isArray(didx.items) ? didx.items : []).map(function (e) {
        return { k: e.k, n: e.n, d: e.d, a: e.a, p: e.p, w: e.w, h: e.h, b: e.b, m: e.m, t: e.t, draft: true, own: true };
      });
    }
    return ok({ ok: true, items: items, drafts: drafts, isAppOwner: isAppOwner });
  } catch (_e) {
    return ok({ ok: true, items: [], drafts: [], isAppOwner: false });
  }
}

function ok(obj) {
  return { status: 200, headers: { 'content-type': 'application/json' }, body: JSON.stringify(obj) };
}
