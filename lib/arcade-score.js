/**
 * arcade-score — shared leaderboard client for the Robutler mini-games.
 *
 * Thin wrapper over the generic APP-SCOPE leaderboard fns (ADR-0023):
 * `submit-score` / `leaderboard-top`. Invoked UNPREFIXED so the widget fn
 * route dispatches to the app's OWN host agent — the publisher's dedicated
 * agent for a published/remixed game (its boards live in the publisher's
 * store), falling back to the @robutler registrations for canonical system
 * mounts. The fn-host partitions boards by the CALLING widget's verified
 * app id, so every game gets its own board with zero configuration; the
 * optional `board` slug separates modes within a game (e.g. 'versus' vs
 * 'coop'). Scores validate server-side.
 *
 * Degrades to a silent no-op wherever the app scope can't resolve — solo
 * play, the static /widgets/ dev path, or standalone /w/ share mounts
 * (share items carry no bundle refId) — so games never gate on it.
 */

function userName(host) {
  try { const u = host.user && host.user.current && host.user.current(); return (u && (u.name || u.displayName)) || 'Player'; } catch (_) { return 'Player'; }
}

/** Leaderboard handle for this widget mount. All methods never throw. */
export function leaderboard(host, { board = '' } = {}) {
  const canTry = !!(host && host.fn && host.fn.invoke);

  /** Submit a score. Resolves { ok, rank?, total?, improved? }. */
  async function submit(score, { name } = {}) {
    if (!canTry) return { ok: false };
    try {
      const res = await host.fn.invoke('submit-score', {
        name: name || userName(host),
        score,
        board: board || undefined,
      });
      return res && res.ok ? res : { ok: false };
    } catch (_) { return { ok: false }; }
  }

  /** Top entries: [{ name, score, t }]. Resolves [] when unavailable. */
  async function top({ limit = 10 } = {}) {
    if (!canTry) return [];
    try {
      const res = await host.fn.invoke('leaderboard-top', { limit, board: board || undefined });
      return res && res.ok && Array.isArray(res.entries) ? res.entries : [];
    } catch (_) { return []; }
  }

  return { submit, top, myName: () => userName(host) };
}

/**
 * Render a compact top-list into an overlay element (all games use DOM
 * overlays). Self-styled so it drops into any of the neon overlays; pass
 * `highlight` (a name) to mark the caller's fresh entry, and `rank` to show
 * a "you placed #N" line even when outside the visible top.
 */
export function renderBoard(el, entries, { title = 'Top players', highlight = '', rank = 0, total = 0 } = {}) {
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  let html = `<div style="font-size:11px;letter-spacing:.12em;text-transform:uppercase;opacity:.65;margin:10px 0 4px">${esc(title)}</div>`;
  if (!entries.length) {
    html += `<div style="opacity:.5;font-size:12px">No scores yet. Set the first one.</div>`;
  } else {
    html += '<div style="display:grid;grid-template-columns:auto 1fr auto;gap:2px 10px;font-size:12px;text-align:left;max-width:230px;margin:0 auto">';
    entries.forEach((e, i) => {
      const me = highlight && e.name === highlight;
      const st = me ? 'color:#f0b429;font-weight:700' : 'opacity:.85';
      html += `<span style="${st};opacity:.55">${i + 1}</span><span style="${st};overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(e.name)}</span><span style="${st};font-variant-numeric:tabular-nums">${e.score}</span>`;
    });
    html += '</div>';
  }
  if (rank > 0) html += `<div style="font-size:12px;color:#f0b429;margin-top:6px">You placed #${rank}${total ? ` of ${total}` : ''}</div>`;
  el.innerHTML = html;
}
