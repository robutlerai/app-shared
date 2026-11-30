/**
 * maps-rate — 1..5 star vote on a published community map.
 *
 * One vote per signed-in user (revote replaces). Authors MAY rate their
 * own map: it's one visible vote among many (the count shows), and the
 * shelf is curated by the publisher anyway — a self-vote ban only
 * confused people. Votes live in 'maprate:<slug>' (capped); the tiny
 * 'maprx' aggregate ({ slug: { n, s } }) is what maps-list joins, so
 * listing never fans out over vote rows. Write-set is disjoint from
 * maps-save's (index/body rows) so concurrent rate + publish don't
 * clobber.
 */
const MAX_VOTERS = 800;

export default async function mapsRate(ctx) {
  const args = ((ctx && ctx.request && ctx.request.body) || {}).args || {};
  const uid = (ctx && ctx.auth && (ctx.auth.userId || ctx.auth.user_id)) || null;
  if (!uid) return ok({ ok: false, error: 'sign in to rate' });
  const key = typeof args.key === 'string' ? args.key : '';
  if (!/^map:[a-z0-9-]{1,32}$/.test(key)) return ok({ ok: false, error: 'bad key' });
  const slug = key.slice('map:'.length);
  const stars = Math.round(Number(args.stars));
  if (!(stars >= 1 && stars <= 5)) return ok({ ok: false, error: 'stars must be 1..5' });
  try {
    const kv = ctx.kv.at('app');
    const idx = (await kv.get('maps')) || { items: [] };
    const entry = (Array.isArray(idx.items) ? idx.items : []).find(function (e) { return e.k === key; });
    if (!entry) return ok({ ok: false, error: 'not found' });
    const row = (await kv.get('maprate:' + slug)) || { v: {} };
    const votes = row.v && typeof row.v === 'object' ? row.v : {};
    if (!(uid in votes) && Object.keys(votes).length >= MAX_VOTERS) {
      return ok({ ok: false, error: 'rating is full for this map' });
    }
    votes[uid] = stars;
    await kv.put('maprate:' + slug, { v: votes });
    let n = 0, s = 0;
    for (const k2 in votes) { n++; s += votes[k2]; }
    const rx = (await kv.get('maprx')) || {};
    rx[slug] = { n: n, s: s };
    await kv.put('maprx', rx);
    return ok({ ok: true, key: key, mine: stars, r: { n: n, avg: Math.round((s / n) * 10) / 10 } });
  } catch (_e) {
    return ok({ ok: false, error: 'maps unavailable outside a widget' });
  }
}

function ok(obj) {
  return { status: 200, headers: { 'content-type': 'application/json' }, body: JSON.stringify(obj) };
}
