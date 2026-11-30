/**
 * maps-played — bump a published map's play counter.
 *
 * Called once per round start by the match HOST client. The counter is a
 * fun popularity stat, not billing — approximate by design (no per-user
 * dedupe). Only slugs present in the published index count, so the row
 * stays bounded by the shelf cap.
 */
export default async function mapsPlayed(ctx) {
  const args = ((ctx && ctx.request && ctx.request.body) || {}).args || {};
  const key = typeof args.key === 'string' ? args.key : '';
  if (!/^map:[a-z0-9-]{1,32}$/.test(key)) return ok({ ok: false, error: 'bad key' });
  const slug = key.slice('map:'.length);
  try {
    const kv = ctx.kv.at('app');
    const idx = (await kv.get('maps')) || { items: [] };
    if (!(Array.isArray(idx.items) ? idx.items : []).some(function (e) { return e.k === key; })) {
      return ok({ ok: false, error: 'not found' });
    }
    const plays = (await kv.get('mapplays')) || {};
    plays[slug] = (typeof plays[slug] === 'number' ? plays[slug] : 0) + 1;
    await kv.put('mapplays', plays);
    return ok({ ok: true, key: key, plays: plays[slug] });
  } catch (_e) {
    return ok({ ok: false, error: 'maps unavailable outside a widget' });
  }
}

function ok(obj) {
  return { status: 200, headers: { 'content-type': 'application/json' }, body: JSON.stringify(obj) };
}
