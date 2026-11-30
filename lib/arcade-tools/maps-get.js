/**
 * maps-get — fetch one map body (metadata + grid).
 *
 * Published maps ('map:<slug>') are readable by anyone in the app.
 * Draft bodies ('mapd:<uid>:<slug>') only by their author. The author
 * uid is stripped from the response (own:true replaces it).
 */
export default async function mapsGet(ctx) {
  const args = ((ctx && ctx.request && ctx.request.body) || {}).args || {};
  const uid = (ctx && ctx.auth && (ctx.auth.userId || ctx.auth.user_id)) || null;
  const key = typeof args.key === 'string' ? args.key : '';
  const isDraft = key.indexOf('mapd:') === 0;
  if (!/^map:[a-z0-9-]{1,32}$/.test(key) && !isDraft) return ok({ ok: false, error: 'bad key' });
  if (isDraft && (!uid || key.indexOf('mapd:' + uid + ':') !== 0)) {
    return ok({ ok: false, error: 'not your draft' });
  }
  try {
    const kv = ctx.kv.at('app');
    const row = await kv.get(key);
    if (!row || !Array.isArray(row.grid)) return ok({ ok: false, error: 'not found' });
    return ok({
      ok: true,
      entry: {
        k: row.k, n: row.n, d: row.d, a: row.a, p: row.p, w: row.w, h: row.h,
        b: row.b, m: row.m, e: row.e, o: row.o ? 1 : 0, t: row.t, grid: row.grid,
        decor: Array.isArray(row.decor) ? row.decor : undefined,
        own: uid && row.u === uid ? true : undefined,
      },
    });
  } catch (_e) {
    return ok({ ok: false, error: 'maps unavailable outside a widget' });
  }
}

function ok(obj) {
  return { status: 200, headers: { 'content-type': 'application/json' }, body: JSON.stringify(obj) };
}
