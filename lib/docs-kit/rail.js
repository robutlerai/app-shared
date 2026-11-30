/**
 * Left rail — icon column + the single open panel (Overleaf-style chrome).
 * The rail is dumb: app.js passes `items` ({ k, title, icon, shortcut,
 * body() }); one panel is open at a time (`panel` / `setPanel`). Icons are
 * always visible (no hover-only chrome); tooltips teach the shortcuts.
 */

const RAIL_ICONS = {
  outline: '<line x1="3" y1="6" x2="13" y2="6"/><line x1="3" y1="12" x2="17" y2="12"/><line x1="3" y1="18" x2="11" y2="18"/>',
  find: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
  review: '<path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/>',
  references: '<path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1 0-5H20"/>',
  document: '<line x1="21" x2="14" y1="4" y2="4"/><line x1="10" x2="3" y1="4" y2="4"/><line x1="21" x2="12" y1="12" y2="12"/><line x1="8" x2="3" y1="12" y2="12"/><line x1="21" x2="16" y1="20" y2="20"/><line x1="12" x2="3" y1="20" y2="20"/><line x1="14" x2="14" y1="2" y2="6"/><line x1="8" x2="8" y1="10" y2="14"/><line x1="16" x2="16" y1="18" y2="22"/>',
  history: '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l4 2"/>',
};

const VH_PENCIL = '<path d="M11.5 3.5a1.6 1.6 0 0 1 2.3 2.3L6.2 13.4l-3.2.9.9-3.2z" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"/>';
const VH_DOTS = '<circle cx="8" cy="3.1" r="1.35"/><circle cx="8" cy="8" r="1.35"/><circle cx="8" cy="12.9" r="1.35"/>';
const VH_HIST = '<path d="M2.7 8a5.3 5.3 0 1 0 1.7-3.9" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"/><path d="M2.5 3.9v2.7h2.7" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"/><path d="M8 5.4V8l1.9 1.1" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"/>';
const VH_SPARK = '<path d="M8 2.4l1.05 2.55L11.6 6l-2.55 1.05L8 9.6 6.95 7.05 4.4 6l2.55-1.05z" fill="currentColor"/>';

/**
 * History panel body — the same documents.revisions/getRevision/restore flow
 * as the kit Topbar's overlay, hosted in the rail. `onRestore(version)` is
 * app.js's restoreFromSnapshot pipeline (shared with cfg.restoreSnapshot).
 */
// Module-scope component (stable type — an inline definition would remount
// and re-fetch the revision list on every App re-render).
function HistoryPanelImpl({ React, html, kit, onRestore }) {
  const { useState, useEffect } = React;
  {
    const [revs, setRevs] = useState(null);
    const [busy, setBusy] = useState(null);
    const [edit, setEdit] = useState(null); // { v, val } — inline checkpoint rename
    const [menuV, setMenuV] = useState(null); // version whose ⋯ menu is open
    const docId = kit.getDocId ? kit.getDocId() : kit.roomContentId;
    useEffect(() => {
      let on = true;
      const fetchRevs = async () => {
        try {
          const r = await window.host.documents.revisions(docId);
          if (on) setRevs(Array.isArray(r) ? r : []);
        } catch (_) { if (on) setRevs([]); }
      };
      fetchRevs();
      // a landed save/checkpoint adds a revision — refresh without reopening
      const onSave = (s) => { if (s === 'saved') fetchRevs(); };
      kit.saveListeners.add(onSave);
      return () => { on = false; kit.saveListeners.delete(onSave); };
    }, [docId]);
    const info = kit.getDocInfo && kit.getDocInfo();
    const owned = !!(info && info.owned);
    // Invited EDITORS get the ⋮ menu too (the rename route accepts owner OR a
    // write grant); only "Restore" stays owner-only — mirroring the server.
    // Read-only share viewers (role 'reader') see the list, no menu.
    const canCurate = owned || !kit.isReader;
    // Absolute stamp used AS the title for auto-saves ("Jul 21, 4:02 PM").
    const fmtTime = (iso) => { try { return new Date(iso).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }); } catch (_) { return iso; } };
    // Relative "when" for the meta line — timestamps are tertiary, so keep them
    // short ("now" · "5m" · "2h" · "yesterday" · "3d" · "2w"), falling back to a
    // month/day label for anything older.
    const relTime = (iso) => {
      const t = Date.parse(iso); if (isNaN(t)) return '';
      const s = Math.floor((Date.now() - t) / 1000);
      if (s < 45) return 'now';
      const m = Math.floor(s / 60); if (m < 60) return m + 'm';
      const h = Math.floor(m / 60); if (h < 24) return h + 'h';
      const d = Math.floor(h / 24); if (d === 1) return 'yesterday'; if (d < 7) return d + 'd';
      const w = Math.floor(d / 7); if (w < 5) return w + 'w';
      try { return new Date(iso).toLocaleString(undefined, { month: 'short', day: 'numeric' }); } catch (_) { return d + 'd'; }
    };
    // Who made a revision: an agent (editedVia) shows a sparkle chip + its name;
    // your own edits read "You"; everyone else, their name + initials. The
    // AVATAR is always the real person's (your own kit identity for "You",
    // the author's avatarUrl otherwise, a generated face as fallback) — the
    // meta label "You" is display copy only, never an avatar seed (the old
    // initials('You') rendered every own row as a bogus "Y" chip).
    const whoOf = (r) => {
      if (r.editedVia) return { name: r.editedVia, agent: true };
      const isMe = kit.me && r.editedBy && r.editedBy === kit.me.id;
      const realName = isMe ? ((kit.me && kit.me.displayName) || r.editedByName || 'You') : (r.editedByName || 'Someone');
      const avatar = isMe
        ? kit.avatarSrc({ avatar: kit.me.avatar, name: kit.me.displayName, id: kit.me.id })
        : (r.editedByAvatar || (kit.avatarSrc ? kit.avatarSrc({ name: r.editedByName || r.editedBy || 'someone' }) : null));
      return { name: isMe ? 'You' : (r.editedByName || 'Someone'), realName, avatar, agent: false };
    };
    const initials = (name) => (name || '?').trim().split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase();
    const restore = async (v) => {
      setBusy(v);
      try { await onRestore(v); } catch (_) {}
      setBusy(null);
    };
    // Rename a checkpoint in place (label metadata only; the route gates it to
    // owner / write grant). Optimistic — same semantics as the kit overlay.
    const commitRename = (v, label) => {
      const name = (label || '').trim().slice(0, 200) || null;
      setEdit(null);
      setRevs((rs) => (rs || []).map((r) => (r.version === v ? { ...r, label: name } : r)));
      try { const D = window.host && window.host.documents; if (D && D.renameRevision) D.renameRevision(docId, v, name).catch(() => {}); } catch (_) {}
    };
    if (revs === null) return html`<div class="rp-empty">Loading…</div>`;
    if (!revs.length) {
      const isDoc = !!(info && info.isDocument);
      return html`<div class="rp-empty">${isDoc
        ? 'No saved versions yet. Checkpoints are created automatically as you edit.'
        : 'Versions appear once this is saved as a document — use Save in the ⋯ menu.'}</div>`;
    }
    // Scannable rows: editor avatar · title (name, or the timestamp for an
    // auto-save) · "who · when". Restore + Rename hide in a ⋯ menu (Google Docs /
    // Figma) so no row is a wall of buttons. Distinct from the kit topbar
    // overlay's `.vh-row`.
    const icon = (path, sz, fill) => html`<svg viewBox="0 0 16 16" width=${sz} height=${sz} fill=${fill || 'none'} aria-hidden="true" dangerouslySetInnerHTML=${{ __html: path }} />`;
    return revs.map((r) => {
      const editing = edit && edit.v === r.version;
      const who = whoOf(r);
      const created = r.command === 'create';
      return html`<div key=${r.version} class="vh-item" title=${r.editedByName ? 'Edited by ' + r.editedByName : undefined}>
        <span class=${'vh-av ' + (who.agent ? 'agent' : 'you')}>${who.agent
          ? icon(VH_SPARK, 11, 'currentColor')
          : html`${initials(who.realName)}${who.avatar ? html`<img src=${who.avatar} alt="" onError=${(e) => { e.target.style.display = 'none'; }} />` : null}`}</span>
        <div class="vh-main">
          ${editing
            ? html`<input class="vh-name-in" autoFocus value=${edit.val} placeholder="Name this version"
                onInput=${(e) => setEdit({ v: r.version, val: e.target.value })}
                onKeyDown=${(e) => { e.stopPropagation(); if (e.key === 'Enter') commitRename(r.version, e.target.value); if (e.key === 'Escape') setEdit(null); }}
                onBlur=${(e) => commitRename(r.version, e.target.value)} />`
            : html`<div class=${'vh-title' + (r.label ? '' : ' dim')} title=${r.label || undefined}>${r.label || fmtTime(r.createdAt)}</div>`}
          <div class="vh-meta">
            <span>${who.name}</span><span class="vh-mid">·</span><span>${relTime(r.createdAt)}</span>
            ${created ? html`<span class="vh-tag">created</span>` : null}
          </div>
        </div>
        ${busy === r.version ? html`<span class="vh-busy">Restoring…</span>`
          : (canCurate && !editing ? html`<button class="vh-more" aria-label="More actions" aria-expanded=${menuV === r.version}
              onClick=${(e) => { e.stopPropagation(); setMenuV(menuV === r.version ? null : r.version); }}>${icon(VH_DOTS, 15, 'currentColor')}</button>` : null)}
        ${menuV === r.version ? html`
          <div class="vh-menu-backdrop" onClick=${() => setMenuV(null)}></div>
          <div class="vh-menu" onClick=${(e) => e.stopPropagation()}>
            ${owned ? html`<button onClick=${() => { setMenuV(null); restore(r.version); }}>${icon(VH_HIST, 14)}Restore this version</button>` : null}
            <button onClick=${() => { setMenuV(null); setEdit({ v: r.version, val: r.label || '' }); }}>${icon(VH_PENCIL, 14)}${r.label ? 'Rename' : 'Name this version'}</button>
          </div>` : null}
      </div>`;
    });
  }
}

export function createHistoryPanel(props) {
  return props.html`<${HistoryPanelImpl} ...${props} />`;
}

export function createRail({ html, items, panel, setPanel }) {
  const Icon = (k) => html`<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor"
    stroke-width="2" stroke-linecap="round" stroke-linejoin="round" dangerouslySetInnerHTML=${{ __html: RAIL_ICONS[k] || '' }} />`;
  const active = items.find((it) => it.k === panel) || null;
  return html`
    <div class="rail">
      ${items.map((it) => html`<button key=${it.k} class=${'rail-btn' + (panel === it.k ? ' on' : '')}
        title=${it.title + (it.shortcut ? ' (' + it.shortcut + ')' : '')} aria-label=${it.title}
        onClick=${() => setPanel(panel === it.k ? null : it.k)}>${Icon(it.k)}
        ${it.badge ? html`<span class="rail-badge">${it.badge > 99 ? '99+' : it.badge}</span>` : null}</button>`)}
    </div>
    ${active ? html`<div class="rail-panel">
      <div class="rp-head">${active.title.toUpperCase()}<span class="spacer"></span>
        <button class="rp-x" title="Close" onClick=${() => setPanel(null)}>✕</button>
      </div>
      <div class="rp-body">${active.body()}</div>
    </div>` : null}`;
}
