/**
 * shared/video/shell.js — the editor frame for the video apps.
 *
 * FIXED EDGE PANELS (the vector-editor "Redesign A" model): a left icon-tab
 * panel and a right inspector flank the stage, both collapsing to a 44px rail.
 * They stop ABOVE the timeline dock, so the timeline stays full-width and its
 * left column (the object tree) keeps aligning 1:1 with its lanes — that
 * alignment is load-bearing in tl-tree.js. This replaces the older floating
 * `.ve-float` overlays, which covered the stage; in a video tool the stage IS
 * the deliverable, so panels must not sit on top of it.
 *
 * Extracted from the two byte-identical `ui-shell.js` copies in video-editor
 * and video-3d. App-local pieces (the icon set, the shortcut table) are passed
 * in rather than imported, so this file has no app-relative dependencies.
 *
 * Per the shared-module rule: it carries its OWN styles (see below), because
 * `/widgets/shared/*` is one file for every host and must never rely on CSS a
 * particular app happens to have.
 */

// ---- SELF-CONTAINED LAYOUT STYLES ------------------------------------------
// Class selectors injected FIRST in <head>: specificity 0-1-0 beats bare
// element resets, while any app rule (same specificity, later in the cascade)
// still wins. Colours resolve through the host theme tokens.
(function injectShellStyles() {
  try {
    if (typeof document === 'undefined' || document.getElementById('__ve2-shell-css')) return;
    const st = document.createElement('style');
    st.id = '__ve2-shell-css';
    st.textContent = `
.ve2-viewport{display:flex;flex-direction:row;align-items:stretch}
/* The preview pane ships position:absolute;inset:0. An absolutely positioned
   child does not participate in flex layout, so the panels would silently order
   around it and the stage would cover them. Force it into flow. */
.ve2-viewport>.pv{position:relative;inset:auto;flex:1 1 auto;min-width:0}
.ve2-side{display:flex;flex-direction:column;flex:none;min-height:0;background:var(--panel,#fff);z-index:12}
.ve2-side.left{width:252px;border-right:1px solid var(--line2,var(--line,rgba(0,0,0,.08)))}
.ve2-side.right{width:280px;border-left:1px solid var(--line2,var(--line,rgba(0,0,0,.08)))}
.ve2-side.rail{width:44px}
.ve2-sidetabs{display:flex;align-items:center;gap:2px;height:38px;padding:0 6px;flex:none;border-bottom:1px solid var(--line2,var(--line,rgba(0,0,0,.08)))}
.ve2-side.rail .ve2-sidetabs{flex-direction:column;height:auto;gap:8px;padding:10px 0 0;border-bottom:none}
.ve2-sidetab{position:relative;width:30px;height:30px;flex:none;display:grid;place-items:center;border:none;background:transparent;border-radius:8px;color:var(--muted,#6b7280);cursor:pointer}
.ve2-sidetab:hover{background:var(--soft,rgba(0,0,0,.05));color:var(--txt,#1f2430)}
.ve2-sidetab.on{background:rgba(151,71,255,.16);color:var(--accent,#9747ff)}
.ve2-sidetab.clps{margin-left:auto}
.ve2-sidetab.clps.lead{margin-left:2px;margin-right:0}
.ve2-sidetab.push{margin-left:auto}
.ve2-side.rail .ve2-sidetab.push{margin-left:0}
.ve2-side.rail .ve2-sidetab.clps{margin-left:0;margin-top:auto;margin-bottom:8px}
.ve2-sidetitle{margin-left:auto;padding-right:8px;display:inline-flex;align-items:center;color:var(--muted,#6b7280)}
.ve2-sidetitle.lead{margin-left:2px;margin-right:auto;padding-right:0}
.ve2-sidetitle svg{display:block}
.ve2-sidebody{position:relative;flex:1 1 auto;min-height:0;overflow-y:auto;display:flex;flex-direction:column;scrollbar-width:thin;scrollbar-color:rgba(128,128,128,.35) transparent;scrollbar-gutter:stable}
.ve2-sidebody::-webkit-scrollbar{width:6px}
.ve2-sidebody::-webkit-scrollbar-track{background:transparent}
.ve2-sidebody::-webkit-scrollbar-thumb{background:rgba(128,128,128,.35);border-radius:3px}
.ve2-sidebody>.lib{min-height:0;height:100%}
.ve2-tabbadge{position:absolute;top:-2px;right:-2px;min-width:15px;height:15px;padding:0 4px;border-radius:999px;background:var(--accent,#9747ff);color:#fff;font:700 9px Inter,system-ui,sans-serif;display:grid;place-items:center;pointer-events:none}
.ve2-sideempty{padding:18px 14px;color:var(--muted,#6b7280);font-size:12px;line-height:1.5}
/* a tab whose feature is LIVE (a take in progress) — red, gently pulsing */
/* a LIVE take outranks the active-tab tint: raise specificity so '.on' (also
   0-2-0, and defined earlier) cannot win when Record is the open tab. */
.ve2-sidetab.live,.ve2-sidetab.on.live,.ve2-sidetab.live:hover{color:#ef4444}
.ve2-sidetab.live::after,.ve2-sidetab.on.live::after{content:'';position:absolute;inset:0;border-radius:8px;background:#ef4444;opacity:.18;animation:ve2pulse 1.4s ease-in-out infinite;pointer-events:none}
@keyframes ve2pulse{0%,100%{opacity:.10;transform:scale(.86)}50%{opacity:.30;transform:scale(1)}}
/* pop-out: a floating, draggable, resizable window hosting a panel */
.ve2-pop{position:absolute;z-index:40;display:flex;flex-direction:column;min-width:260px;min-height:200px;background:var(--panel,#fff);border:1px solid var(--line,rgba(0,0,0,.12));border-radius:14px;box-shadow:var(--shadow,0 8px 28px rgba(0,0,0,.2));overflow:hidden;resize:both}
.ve2-pophead{flex:none;display:flex;align-items:center;gap:6px;height:32px;padding:0 6px 0 10px;cursor:grab;border-bottom:1px solid var(--line2,var(--line,rgba(0,0,0,.08)));font:600 11px Inter,system-ui,sans-serif;color:var(--muted,#6b7280);user-select:none}
.ve2-pophead:active{cursor:grabbing}
.ve2-popbody{flex:1 1 auto;min-height:0;overflow:auto}
/* docked footer (the zoom cluster) — outside the scrolling body, like vector's */
.ve2-sidefoot{flex:none;display:flex;align-items:center;gap:1px;padding:5px 7px;border-top:1px solid var(--line2,var(--line,rgba(0,0,0,.08)))}
.ve2-side.rail .ve2-sidefoot{display:none}
.ve2-z11{flex:none;height:24px;padding:0 6px;border:none;background:transparent;border-radius:6px;color:var(--muted,#6b7280);font:700 10px ui-monospace,monospace;cursor:pointer}
.ve2-z11:hover{background:var(--soft,rgba(0,0,0,.05));color:var(--txt,#1f2430)}
.ve2-zdiv{flex:1 1 auto}
`;
    document.head.insertBefore(st, document.head.firstChild);
  } catch (_) { /* non-DOM host (tests) — styles are cosmetic, never fatal */ }
})();

export const LAYOUT_KEY = 've-layout-v2';
// a fresh instance opens both panels; a saved layout in kv overrides these.
// `leftTab` is which left-panel tab was last open.
const DEFAULTS = { libOpen: true, inspOpen: true, tlH: 250, leftTab: 'media', rightTab: 'props' };

export async function loadLayout() {
  try {
    const v = await window.host.kv.get(LAYOUT_KEY);
    return { ...DEFAULTS, ...(v || {}) };
  } catch (_) { return { ...DEFAULTS }; }
}

export function createShell({ React, html, Icon, shortcutGroups = [] }) {
  const { useRef, useEffect, useState } = React;

  // ---------------------------------------------------------- toasts ----
  function Toasts({ items }) {
    return html`<div class="toasts">
      ${items.map((t) => html`<div key=${t.id} class="toast">${t.msg}</div>`)}
    </div>`;
  }

  // ----------------------------------------------------- context menu ----
  function ContextMenu({ menu, close }) {
    const ref = useRef(null);
    const subRef = useRef(null);
    const [sub, setSub] = useState(null); // { key, items, x, y } — open FLYOUT submenu
    useEffect(() => { setSub(null); }, [menu]);
    useEffect(() => {
      if (!menu) return;
      // a click outside BOTH the menu and its open flyout closes it
      const onDown = (e) => {
        const t = e.target;
        if (ref.current && ref.current.contains(t)) return;
        if (subRef.current && subRef.current.contains(t)) return;
        close();
      };
      // Esc closes the menu (or its flyout) and ENDS there. React closes the
      // menu between two listeners of a real keypress, so a listener after
      // this one could no longer tell a menu had been open: Esc in point
      // editing also left point editing, and the app's own Esc went back to
      // Select or deselected (2026-09-19)
      const onKey = (e) => {
        if (e.key !== 'Escape') return;
        e.stopPropagation(); e.stopImmediatePropagation();
        if (sub) setSub(null); else close();
      };
      window.addEventListener('pointerdown', onDown, true);
      window.addEventListener('keydown', onKey, true);
      return () => { window.removeEventListener('pointerdown', onDown, true); window.removeEventListener('keydown', onKey, true); };
    }, [menu, sub]);
    useEffect(() => {
      const el = ref.current;
      if (!el || !menu) return;
      const r = el.getBoundingClientRect();
      if (menu.x + r.width > window.innerWidth - 8) el.style.left = Math.max(8, window.innerWidth - r.width - 8) + 'px';
      if (menu.y + r.height > window.innerHeight - 8) el.style.top = Math.max(8, window.innerHeight - r.height - 8) + 'px';
    }, [menu]);
    if (!menu) return null;
    const run = (it) => { close(); it.run && it.run(); };
    // open a submenu to the side of its parent button (flip left / clamp
    // vertically so long lists never overflow the viewport — the .ctxmenu
    // backdrop-filter is a containing block, so the flyout is a SIBLING)
    const SUB_W = 210;
    const openSub = (e, i, items) => {
      const r = e.currentTarget.getBoundingClientRect();
      let x = r.right - 2;
      if (x + SUB_W > window.innerWidth - 8) x = Math.max(8, r.left - SUB_W + 2);
      const estH = items.length * 31 + 14;
      let y = r.top - 6;
      if (y + estH > window.innerHeight - 8) y = Math.max(8, window.innerHeight - estH - 8);
      setSub({ key: i, items, x, y });
    };
    const renderBtn = (it, i, onClick) => html`<button key=${i} class=${(it.items ? 'ctx-sub' : '') + (it.danger ? ' danger' : '') + (sub && it.items && sub.key === i ? ' open' : '')} onClick=${onClick}>
      ${it.icon ? html`<${Icon} name=${it.icon} size=${14} />` : null}
      ${it.label}${it.items ? html`<span class="ctx-kbd">▸</span>` : it.kbd ? html`<span class="ctx-kbd">${it.kbd}</span>` : null}
    </button>`;
    return html`<${React.Fragment}>
      <div class="ctxmenu" ref=${ref} style=${{ left: menu.x + 'px', top: menu.y + 'px', position: 'fixed' }}>
        ${menu.items.map((it, i) => it.sep
          ? html`<div key=${i} class="ctx-sep"></div>`
          : it.items
          ? renderBtn(it, i, (e) => openSub(e, i, it.items))
          : renderBtn(it, i, () => run(it)))}
      </div>
      ${sub ? html`<div class="ctxmenu" ref=${subRef} style=${{ left: sub.x + 'px', top: sub.y + 'px', position: 'fixed' }}>
        ${sub.items.map((s, j) => renderBtn(s, j, () => run(s)))}
      </div>` : null}
    <//>`;
  }

  // ------------------------------------------------- shortcut overlay ----
  function ShortcutOverlay({ open, onClose }) {
    if (!open) return null;
    return html`<div class="sc-overlay" onPointerDown=${(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div class="sc">
        <div class="sc-head">Keyboard shortcuts<span class="spacer"></span>
          <button class="icon-btn" onClick=${onClose}><${Icon} name="x" size=${15} /></button>
        </div>
        <div class="sc-cols">
          ${shortcutGroups.map((g) => html`<div key=${g.title} class="sc-group">
            <div class="sc-title">${g.title}</div>
            ${g.rows.map(([k, d]) => html`<div key=${k} class="sc-row"><kbd>${k}</kbd><span>${d}</span></div>`)}
          </div>`)}
        </div>
      </div>
    </div>`;
  }

  // ------------------------------------------------------------ shell ----
  /**
   * `leftPanels` is an ordered list of `{ key, label, icon, node, badge? }`.
   * Only entries carrying a `node` get a tab, so an app can light tabs up as
   * their content is wired without this file changing.
   */
  /** Draggable + resizable floating window (CSS `resize` does the sizing). */
  function PopOut({ title, onClose, children }) {
    const ref = useRef(null);
    const [pos, setPos] = useState({ x: 96, y: 72 });
    const drag = (e) => {
      if (e.target.closest('button')) return;
      e.preventDefault();
      const sx = e.clientX, sy = e.clientY, p0 = pos;
      const move = (ev) => setPos({ x: Math.max(0, p0.x + ev.clientX - sx), y: Math.max(0, p0.y + ev.clientY - sy) });
      const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
      window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
    };
    return html`<div class="ve2-pop" ref=${ref} style=${{ left: pos.x + 'px', top: pos.y + 'px', width: '340px', height: '460px' }}>
      <div class="ve2-pophead" onPointerDown=${drag}>
        <span style=${{ flex: 1 }}>${title}</span>
        <button class="ve2-sidetab" title="Dock back into the panel" onClick=${onClose}><${Icon} name="minimize" size=${13} /></button>
      </div>
      <div class="ve2-popbody">${children}</div>
    </div>`;
  }

  function Shell({ layout, persist, topbar, viewport, leftPanels = [], rightPanels = [], sidefoot, timeline, overlays, popOut, tlHeight }) {
    const dragTl = (e) => {
      e.preventDefault();
      const y0 = e.clientY;
      const orig = layout.tlH;
      const move = (ev) => persist({ ...layout, tlH: Math.max(120, Math.min(Math.round(window.innerHeight * 0.7), orig - (ev.clientY - y0))) });
      const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
    };

    const tabs = leftPanels.filter((p) => p && p.node);
    const activeKey = tabs.some((t) => t.key === layout.leftTab) ? layout.leftTab : (tabs[0] && tabs[0].key);
    const active = tabs.find((t) => t.key === activeKey);
    const openLeft = !!layout.libOpen;
    // clicking the ACTIVE tab collapses the panel; clicking another switches to
    // it (and re-opens a railed panel) — the same affordance as vector's rail.
    const pickTab = (key) => persist(
      openLeft && key === activeKey
        ? { ...layout, libOpen: false }
        : { ...layout, libOpen: true, leftTab: key },
    );

    return html`<div class="ve2-root">
      ${topbar}
      <div class="ve2-viewport">
        ${tabs.length ? html`<div class=${'ve2-side left' + (openLeft ? '' : ' rail')}>
          <div class="ve2-sidetabs">
            ${tabs.map((t) => html`<button key=${t.key} class=${'ve2-sidetab' + (openLeft && t.key === activeKey ? ' on' : '') + (t.live ? ' live' : '')}
              title=${t.label} onClick=${() => pickTab(t.key)}>
              <${Icon} name=${t.icon} size=${16} />
              ${/* the count is only worth showing when the panel is RAILED — with
                    the panel open you are looking straight at the items. */
                !openLeft && t.badge ? html`<span class="ve2-tabbadge">${t.badge}</span>` : null}
            </button>`)}
            <button class="ve2-sidetab clps" title=${openLeft ? 'Collapse panel' : 'Expand panel'}
              onClick=${() => persist({ ...layout, libOpen: !openLeft })}>
              <${Icon} name=${openLeft ? 'chevronsLeft' : 'chevronsRight'} size=${14} />
            </button>
          </div>
          ${openLeft && active ? html`<div class="ve2-sidebody">${active.node}</div>` : null}
        </div>` : null}
        ${viewport}
        ${popOut ? html`<${PopOut} title=${popOut.title} onClose=${popOut.onClose}>${popOut.node}<//>` : null}
        ${rightPanels.length ? (() => {
          const rTabs = rightPanels.filter((p) => p && p.node);
          const rActive = rTabs.some((t) => t.key === layout.rightTab) ? layout.rightTab : (rTabs[rTabs.length - 1] && rTabs[rTabs.length - 1].key);
          const pickRight = (key) => persist(
            layout.inspOpen && key === rActive
              ? { ...layout, inspOpen: false }
              : { ...layout, inspOpen: true, rightTab: key },
          );
          return html`<div class=${'ve2-side right' + (layout.inspOpen ? '' : ' rail')}>
            <div class="ve2-sidetabs">
              ${/* collapse chevron INNER-left; tab icons right-aligned with the
                   LAST entry (Properties) outermost — per design review. */ ''}
              <button class="ve2-sidetab clps lead" title=${layout.inspOpen ? 'Collapse panel' : 'Expand panel'}
                onClick=${() => persist({ ...layout, inspOpen: !layout.inspOpen })}>
                <${Icon} name=${layout.inspOpen ? 'chevronsRight' : 'chevronsLeft'} size=${14} />
              </button>
              ${rTabs.map((t, i) => html`<button key=${t.key}
                class=${'ve2-sidetab' + (layout.inspOpen && t.key === rActive ? ' on' : '') + (i === 0 ? ' push' : '')}
                title=${t.label} onClick=${() => pickRight(t.key)}>
                <${Icon} name=${t.icon} size=${16} />
              </button>`)}
            </div>
            ${/* every right panel stays MOUNTED (hidden, not unmounted) so a
                 running export never aborts because Properties was opened. */ ''}
            ${rTabs.map((t) => html`<div key=${t.key} class="ve2-sidebody"
              style=${{ display: layout.inspOpen && t.key === rActive ? '' : 'none' }}>${t.node}</div>`)}
            ${layout.inspOpen && sidefoot ? html`<div class="ve2-sidefoot">${sidefoot}</div>` : null}
          </div>`;
        })() : null}
      </div>
      <div class="ve2-hgutter" onPointerDown=${dragTl}></div>
      <div class="ve2-tl" style=${{ height: (tlHeight != null ? tlHeight : layout.tlH) + 'px' }}>${timeline}</div>
      ${overlays}
    </div>`;
  }

  return { Shell, Toasts, ContextMenu, ShortcutOverlay, Icon, LAYOUT_KEY };
}
