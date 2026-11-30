/**
 * submit-score — generic APP-SCOPE leaderboard ingest (ADR-0023 Phase 4).
 *
 * Lives in /widgets/shared/arcade-tools so ONE implementation serves both
 * registration surfaces:
 *   - seeded on the @robutler system agent (seed-widget-projections) for
 *     canonical system-widget mounts, and
 *   - declared as a bundle tool (widget.json) so a PUBLISHED/remixed app
 *     stamps it onto the publisher's dedicated agent — that app's boards
 *     then live in the publisher's own store, quota'd + billed to them.
 *
 * The fn-host partitions by the CALLING widget's verified app id
 * (`app:<refId>`), so every widget type gets its own board with zero
 * configuration. Direct /api/agents calls carry no widget claims and are
 * denied by the KV gate (fail-closed).
 *
 * PII rule: app scope is effectively public — entries store a sanitized
 * display name + score only. The signed-in user id is kept for best-score
 * dedupe but NEVER returned by leaderboard-top.
 */
const MAX_ENTRIES = 100;
const MAX_NAME = 24;
const MAX_SCORE = 1e9;

export default async function submitScore(ctx) {
  const args = ((ctx && ctx.request && ctx.request.body) || {}).args || {};
  const name = (typeof args.name === 'string' ? args.name : 'anon')
    .replace(/[^\P{C}]/gu, '').trim().slice(0, MAX_NAME) || 'anon';
  const score = typeof args.score === 'number' && isFinite(args.score)
    ? Math.max(0, Math.min(MAX_SCORE, Math.round(args.score))) : null;
  if (score === null) return ok({ ok: false, error: 'score must be a finite number' });

  // Optional named board (e.g. per game mode): 'board:<slug>'. Omitted →
  // the original 'board' key, so pre-existing boards keep working.
  const slug = (typeof args.board === 'string' ? args.board : '')
    .toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 24);
  const key = slug ? 'board:' + slug : 'board';

  // Signed-in callers keep one entry (their best); anon entries append.
  const uid = (ctx && ctx.auth && (ctx.auth.userId || ctx.auth.user_id)) || null;

  try {
    const kv = ctx.kv.at('app');
    const board = (await kv.get(key)) || { entries: [] };
    let entries = Array.isArray(board.entries) ? board.entries : [];
    if (uid) {
      const mine = entries.find(function (e) { return e.uid === uid; });
      if (mine && mine.s >= score) {
        return ok({ ok: true, rank: rankOf(entries, mine.s), total: entries.length, improved: false });
      }
      entries = entries.filter(function (e) { return e.uid !== uid; });
    }
    entries.push({ n: name, s: score, t: Date.now(), uid: uid || undefined });
    entries.sort(function (a, b) { return b.s - a.s; });
    entries = entries.slice(0, MAX_ENTRIES);
    await kv.put(key, { entries: entries });
    return ok({ ok: true, rank: rankOf(entries, score), total: entries.length, improved: true });
  } catch (_e) {
    // No widget context (direct agent call) or scope not granted.
    return ok({ ok: false, error: 'leaderboard unavailable outside a widget' });
  }
}

function rankOf(entries, score) {
  for (let i = 0; i < entries.length; i++) if (entries[i].s <= score) return i + 1;
  return entries.length;
}

function ok(obj) {
  return { status: 200, headers: { 'content-type': 'application/json' }, body: JSON.stringify(obj) };
}
