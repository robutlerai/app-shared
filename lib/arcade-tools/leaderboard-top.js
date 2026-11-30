/**
 * leaderboard-top — public readout of the calling app's leaderboard.
 * See submit-score.js for the shared-registration story (system agent +
 * publisher's dedicated agent) and the PII rule.
 */
const MAX_LIMIT = 100;

export default async function leaderboardTop(ctx) {
  const args = ((ctx && ctx.request && ctx.request.body) || {}).args || {};
  const limit = typeof args.limit === 'number' && isFinite(args.limit)
    ? Math.max(1, Math.min(MAX_LIMIT, Math.round(args.limit))) : 25;
  const slug = (typeof args.board === 'string' ? args.board : '')
    .toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 24);
  const key = slug ? 'board:' + slug : 'board';
  try {
    const kv = ctx.kv.at('app');
    const board = (await kv.get(key)) || { entries: [] };
    const entries = (Array.isArray(board.entries) ? board.entries : [])
      .slice(0, limit)
      // PII rule: never expose the dedupe uid — app scope reads are public.
      .map(function (e) { return { name: e.n, score: e.s, t: e.t }; });
    return ok({ ok: true, entries: entries, total: (board.entries || []).length });
  } catch (_e) {
    return ok({ ok: true, entries: [], total: 0 });
  }
}

function ok(obj) {
  return { status: 200, headers: { 'content-type': 'application/json' }, body: JSON.stringify(obj) };
}
