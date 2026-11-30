/**
 * Content exchange envelope — ADR-0028 v1.
 *
 * ONE shape for moving a fragment of one app's document into another app
 * with provenance: a pinned REFERENCE (contentId + selector + version)
 * plus ranked BAKED REPRESENTATIONS produced by the source app at copy
 * time (only the running app can render itself; the envelope must stay
 * usable even if the source never runs again).
 *
 * v1 transport is the agent rail (workspace_widgets_invoke: source app's
 * exportExchange → target app's paste-exchange) — the ADR's host-stash /
 * clipboard-nonce path for human copy-paste layers on later without
 * changing this shape. Pin-by-default: `source.version` always identifies
 * the state the reps were rendered from; targets store the source and
 * refresh EXPLICITLY (never live).
 */

export const EXCHANGE_V = 1;

/** Build a validated envelope. Throws on a malformed source/reps. */
export function makeEnvelope({ source, reps }) {
  if (!source || typeof source !== 'object') throw new Error('exchange: source required');
  if (!source.selector || typeof source.selector !== 'object' || !source.selector.type) {
    throw new Error('exchange: source.selector { type, … } required');
  }
  if (!source.version || typeof source.version !== 'object') {
    throw new Error('exchange: source.version required (pin-by-default)');
  }
  const rr = (Array.isArray(reps) ? reps : []).filter(
    (r) => r && typeof r.kind === 'string' && typeof r.data === 'string' && r.data.length,
  );
  if (!rr.length) throw new Error('exchange: at least one rep required');
  return { v: EXCHANGE_V, kind: 'robutler-exchange', source: { ...source }, reps: rr };
}

/** Structural check for a received envelope (agents hand these around as JSON). */
export function isEnvelope(v) {
  return !!(
    v &&
    typeof v === 'object' &&
    v.kind === 'robutler-exchange' &&
    v.v === EXCHANGE_V &&
    v.source &&
    typeof v.source === 'object' &&
    v.source.selector &&
    typeof v.source.selector === 'object' &&
    Array.isArray(v.reps) &&
    v.reps.some((r) => r && typeof r.kind === 'string' && typeof r.data === 'string')
  );
}

/** Highest-preference rep the target accepts. `accepts` is ordered. */
export function pickRep(envelope, accepts) {
  for (const kind of accepts) {
    const r = envelope.reps.find((x) => x && x.kind === kind && x.data);
    if (r) return r;
  }
  return null;
}
