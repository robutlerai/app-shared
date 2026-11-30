/**
 * scripts-panel.js — the SCRIPTS tab, shared: vector-editor's card design for
 * any host that carries a `createScripting` instance.
 *
 * A script is a card: name + built-in tag + Run (with spinner), description,
 * typed param rows (collapsed by default past the first run), and an inline
 * result line. Everything else — running a library copy, publishing, deleting
 * — lives in the whole-card RIGHT-CLICK menu, exactly like vector: no
 * per-card icon buttons to decode.
 *
 * Param types: number · string · boolean · color · range (slider, min/max/
 * step) · select (options) · node / nodes (object picker, filled from the
 * canvas selection via the injected `cmd`).
 *
 * LIVE PREVIEW (optional, host-gated): when the host injects `previewKit`
 * ({ begin, restore, seal }) a card gains a Live toggle. While on, every
 * param change restores the pre-preview snapshot and re-runs the script with
 * `preview: true` (the runner skips its trailing undo seal), rAF-coalesced —
 * the whole scrub + Apply collapses into ONE undo step, the same contract as
 * the simplify/smooth sliders. Scripts that CREATE or DELETE nodes cannot be
 * previewed (restore() reports it; the toggle turns itself off).
 *
 * Injected: `scripting` (createScripting), optional `library` (createLibrary,
 * enables the Add-to-library submenu), `onMessage` for toasts, optional
 * `cmd(name, args)` (host command bridge — node pickers), optional
 * `previewKit`. Styles are the module's own floor (vector's class names,
 * head-first so host rules win); the card MENU classes (`ve-cardmenu`/
 * `ve-cm-*`) come from the shared inspector's sheet, which every host of
 * this panel also loads.
 */

(function injectScriptsPanelStyles() {
  try {
    if (typeof document === 'undefined' || document.getElementById('__ve-scripts-css')) return;
    const st = document.createElement('style');
    st.id = '__ve-scripts-css';
    st.textContent = `
.ve-scripts-one{padding:0;gap:0}
.ve-scripts-one .ve-script{border:none;background:transparent}
.ve-scripts{padding:8px 10px;gap:8px;display:flex;flex-direction:column;min-height:0;overflow-y:auto;position:relative;scrollbar-width:thin;scrollbar-color:rgba(128,128,128,.35) transparent;scrollbar-gutter:stable}
.ve-script{border:1px solid var(--line,rgba(0,0,0,.08));border-radius:10px;padding:9px 10px;display:flex;flex-direction:column;gap:6px;background:var(--soft,rgba(0,0,0,.03))}
.ve-script-h{display:flex;align-items:center;gap:8px;cursor:pointer}
.ve-script-name{flex:1;font-size:12px;font-weight:700;color:var(--txt,#2a2e3a);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ve-script-tag{font-size:8.5px;font-weight:800;color:var(--muted,#9aa0aa);background:var(--soft,rgba(0,0,0,.06));border-radius:999px;padding:2px 7px;text-transform:uppercase;letter-spacing:.04em}
.ve-script-run{display:inline-flex;align-items:center;gap:4px;border:none;border-radius:7px;padding:4px 10px;cursor:pointer;background:rgba(151,71,255,.12);color:var(--accent,#6d28d9);font:600 11px Inter,system-ui,sans-serif}
.ve-script-run:hover{background:rgba(151,71,255,.2)}
.ve-script-run:disabled{opacity:.5;cursor:default}
.ve-script-desc{font-size:11px;color:var(--muted,#6b7080);line-height:1.35}
.ve-script-param{display:flex;align-items:center;gap:8px;font-size:11px;color:var(--txt,#4a4e5c)}
.ve-script-param>span{flex:0 0 34%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--muted,#6b7080)}
.ve-script-param input[type="text"],.ve-script-param input[type="number"]{flex:1;min-width:0;border:1px solid var(--line,rgba(0,0,0,.1));border-radius:7px;padding:4px 7px;font:inherit;font-size:11px;background:var(--panel,#fff);color:var(--txt,#1f2430);outline:none}
.ve-script-param input:focus{border-color:rgba(151,71,255,.5)}
.ve-script-param input[type="color"]{width:34px;height:22px;border:1px solid var(--line,rgba(0,0,0,.1));border-radius:6px;padding:1px;background:var(--panel,#fff)}
.ve-script-param input[type="range"]{flex:1;min-width:0;accent-color:var(--accent,#9747ff)}
.ve-script-param select{flex:1;min-width:0;border:1px solid var(--line,rgba(0,0,0,.1));border-radius:7px;padding:3px 6px;font:inherit;font-size:11px;background:var(--panel,#fff);color:var(--txt,#1f2430)}
.ve-script-rv{flex:0 0 34px;text-align:right;font-variant-numeric:tabular-nums;color:var(--muted,#6b7080);font-size:10.5px}
.ve-script-pick{flex:1;display:flex;align-items:center;gap:6px;min-width:0}
.ve-script-pick i{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-style:normal;font-size:10.5px;color:var(--muted,#6b7080)}
.ve-script-pick button{border:1px solid var(--line,rgba(0,0,0,.1));border-radius:6px;padding:3px 8px;background:var(--panel,#fff);color:var(--txt,#4a4e5c);font:600 10px Inter,system-ui,sans-serif;cursor:pointer}
.ve-script-pick button:hover{border-color:rgba(151,71,255,.5)}
.ve-script-foot{display:flex;align-items:center;gap:6px;margin-top:2px}
.ve-script-runmin{padding:4px 7px}
.ve-script-cancel{border:1px solid var(--line,rgba(0,0,0,.1));border-radius:7px;padding:4px 10px;background:var(--panel,#fff);color:var(--muted,#6b7080);font:600 11px Inter,system-ui,sans-serif;cursor:pointer}
.ve-script-cancel:hover{color:#c9584f;border-color:rgba(200,60,60,.4)}
.ve-script-live{display:inline-flex;align-items:center;gap:4px;border:1px solid var(--line,rgba(0,0,0,.1));border-radius:7px;padding:3px 8px;cursor:pointer;background:var(--panel,#fff);color:var(--muted,#6b7080);font:600 10px Inter,system-ui,sans-serif}
.ve-script-live.on{border-color:rgba(151,71,255,.55);color:var(--accent,#6d28d9);background:rgba(151,71,255,.1)}
.ve-script-out{display:flex;align-items:center;gap:6px;font-size:10.5px;color:#3f9e4d;background:rgba(60,160,60,.08);border-radius:6px;padding:4px 8px;overflow:hidden}
.ve-script-out.err{color:#c9584f;background:rgba(200,60,60,.08)}
.ve-script-out .ve-script-ops{margin-left:auto;color:var(--muted,#9aa0aa)}
.ve-scriptsec{display:flex;align-items:center;gap:7px;width:100%;padding:7px 8px;border:0;border-radius:8px;background:transparent;cursor:pointer;font:800 10px Inter,system-ui,sans-serif;letter-spacing:.06em;text-transform:uppercase;color:var(--muted,#9aa0aa)}
.ve-scriptsec:hover{background:var(--soft,rgba(0,0,0,.04));color:var(--txt,#2a2e3a)}
.ve-scriptsec.open{color:var(--txt,#2a2e3a)}
.ve-scriptsec-chev{display:inline-flex;flex:0 0 auto}
.ve-scriptsec-n{flex:1;text-align:left}
.ve-scriptsec-c{flex:0 0 auto;font-weight:700;font-size:9.5px;color:var(--muted,#9aa0aa);background:var(--soft,rgba(0,0,0,.06));border-radius:999px;padding:1px 6px;letter-spacing:0}
.ve-scripthint{font-size:11px;color:var(--muted,#6b7080);line-height:1.45;padding:2px 4px}
.ve-spin{display:inline-block;width:10px;height:10px;border:2px solid rgba(151,71,255,.3);border-top-color:var(--accent,#9747ff);border-radius:999px;animation:vesspin .7s linear infinite}
@keyframes vesspin{to{transform:rotate(360deg)}}
`;
    document.head.insertBefore(st, document.head.firstChild);
  } catch (_) { /* non-DOM host (tests) */ }
})();

const PLAY = '<svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="6 3 20 12 6 21 6 3"/></svg>';
const CHEV = (open) => '<svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="' + (open ? '6 9 12 15 18 9' : '9 6 15 12 9 18') + '"/></svg>';

/** Promote a menu into the browser TOP LAYER (Popover API) so no host
 *  stacking context — canvas rulers, transformed panels — can paint over it.
 *  z-index can't guarantee that across engines; the top layer can. Fixed
 *  positioning + high z stays as the fallback for engines without popover. */
export const openAsPopover = (el) => {
  if (el && el.showPopover && !el.matches(':popover-open')) {
    try { el.showPopover(); } catch (_) { /* keep the fixed fallback */ }
  }
};

export function createScriptsPanel({ React, html, scripting, library = null, onMessage = () => {}, cmd = null, previewKit = null }) {
  const { useState, useRef, useEffect, Fragment } = React;

  // `only` renders exactly ONE script's card — the library panel mounts this
  // so an installed library script shows the SAME card (params, Live, Run,
  // output) as the Scripts tab, instead of a second, drifting rendition.
  return function ScriptsPanel({ only = null } = {}) {
    const [vals, setVals] = useState({});   // scriptId -> { key: value }
    const [out, setOut] = useState({});     // scriptId -> { busy } | { err } | { out, ops }
    const [open, setOpen] = useState({});   // scriptId -> params expanded
    const [live, setLive] = useState({});   // scriptId -> live preview on
    const busyRef = useRef(false);          // a preview pass is in flight
    const pendRef = useRef(null);           // the pass asked for while busy
    const costRef = useRef({});             // scriptId -> last pass duration
    const [menu, setMenu] = useState(null); // { id, x, y } — whole-card context menu
    // Sections start CLOSED: the tab then opens on a short list of section
    // names with the "where do scripts come from" line in plain view, instead
    // of a wall of cards that buries it.
    const [secOpen, setSecOpen] = useState({});
    const [, bump] = useState(0);
    // preview gesture state (refs — no re-render per scrub frame)
    const armedRef = useRef(null);          // scriptId with an open preview snapshot
    const rafRef = useRef(0);
    // Panel unmounts mid-scrub (tab switch) → keep what's on canvas and SEAL,
    // so the open preview can't merge into the user's next edit's undo step.
    useEffect(() => () => {
      clearTimeout(rafRef.current);   // a timeout now, not a rAF (see queuePreview)
      if (armedRef.current && previewKit) { previewKit.seal(); armedRef.current = null; }
    }, []);
    if (!scripting) return null;

    const list = only ? scripting.allScripts().filter((s9) => s9.name === only) : scripting.allScripts();
    const argsFor = (s, v) => {
      const args = {};
      (s.params || []).forEach((p) => {
        const raw = v[p.key] !== undefined ? v[p.key] : p.default;
        args[p.key] = (p.type === 'number' || p.type === 'range') ? (+raw || 0) : p.type === 'boolean' ? !!raw : raw == null ? '' : raw;
      });
      return args;
    };

    const endPreview = (sid, keep) => {
      if (armedRef.current !== sid || !previewKit) return;
      if (!keep) previewKit.restore();
      previewKit.seal();
      armedRef.current = null;
    };

    const run = async (s) => {
      const v = vals[s.id] || {};
      if (armedRef.current === s.id) { // Live scrub in flight → Apply = seal what's on canvas
        endPreview(s.id, true);
        setOut((m) => ({ ...m, [s.id]: { out: 'Applied' } }));
        return;
      }
      setOut((m) => ({ ...m, [s.id]: { busy: true } }));
      const r = await scripting.handlers.run({ script: s.code, args: argsFor(s, v), maxMs: 15000, revertOnError: true });
      setOut((m) => ({ ...m, [s.id]: (r && (r.error || r.ok === false))
        ? { err: (r && r.error) || 'failed' }
        : { out: r && r.result != null ? String(typeof r.result === 'string' ? r.result : JSON.stringify(r.result)).slice(0, 4000) : 'Done', ops: r && r.ops } }));
    };

    // One preview pass: restore the snapshot (or take it), re-run with
    // preview:true. SELF-PACED by the caller (see queuePreview).
    const preview = async (s) => {
      if (!previewKit) return;
      if (busyRef.current) { pendRef.current = s; return; }   // never overlap passes
      busyRef.current = true;
      const t0 = Date.now();
      if (armedRef.current && armedRef.current !== s.id) endPreview(armedRef.current, true);
      if (armedRef.current !== s.id) {
        if (!previewKit.begin()) return;
        armedRef.current = s.id;
      } else {
        const st = previewKit.restore();
        if (st === false) { // a node vanished mid-preview — bail out cleanly
          setLive((m) => ({ ...m, [s.id]: false })); armedRef.current = null; previewKit.seal();
          onMessage('Live preview stopped: this script deletes objects'); return;
        }
      }
      const v = vals[s.id] || {};
      const r = await scripting.handlers.run({ script: s.code, args: argsFor(s, v), maxMs: 4000, preview: true });
      if (r && (r.error || r.ok === false)) {
        previewKit.restore();
        setOut((m) => ({ ...m, [s.id]: { err: (r && r.error) || 'failed' } }));
      }
      // NOTE: generators are previewable too — `restore()` removes the nodes a
      // preview pass created, so each pass starts from the same clean state.
      // (This used to bail out with "use Run instead", which left the created
      // nodes deleted AND the selection pointing at them.)
      // How long a pass COSTS is how often it may run: a 6-shape effect keeps
      // feeling instant, a ten-slide generator stops queueing a full rebuild
      // per animation frame.
      costRef.current[s.id] = Date.now() - t0;
      busyRef.current = false;
      const again = pendRef.current;
      if (again) { pendRef.current = null; queuePreview(again); }
    };
    // SELF-PACING. A rAF is 16ms; a deck generator takes seconds, so an
    // rAF-coalesced live preview queued a whole new deck every frame of a
    // slider drag and the app locked up. Wait at least as long as the last
    // pass took (capped), and never start one while another is running.
    const queuePreview = (s) => {
      if (!live[s.id] || !previewKit) return;
      const cost = costRef.current[s.id] || 0;
      const wait = Math.max(16, Math.min(1500, cost));
      clearTimeout(rafRef.current);
      rafRef.current = setTimeout(() => { preview(s); }, wait);
    };

    const setVal = (s, key, v, scrub) => {
      setVals((m) => ({ ...m, [s.id]: { ...(m[s.id] || {}), [key]: v } }));
      if (scrub !== false) queuePreview(s);
    };

    const pickFromSelection = async (s, p) => {
      if (!cmd) return;
      const r = await Promise.resolve(cmd('getSelection', {}));
      const ids = (r && r.ids) || [];
      if (!ids.length) { onMessage('Select something on the canvas first'); return; }
      setVal(s, p.key, p.type === 'node' ? ids[0] : ids);
    };
    const pickLabel = (p, v) => {
      if (v == null || v === '') return p.type === 'node' ? 'none' : 'none';
      const ids = Array.isArray(v) ? v : [v];
      if (!cmd) return ids.length + ' object' + (ids.length > 1 ? 's' : '');
      const first = cmd('getNode', { id: ids[0] });
      const nm = (first && first.node && (first.node.name || first.node.type)) || ids[0];
      return ids.length > 1 ? nm + ' +' + (ids.length - 1) : nm;
    };

    // The menu is position:FIXED at viewport coords — anchoring it inside the
    // scrolling panel let it grow the scrollHeight (layout jumped) and stack
    // under later siblings. Height is estimated for the bottom clamp.
    const openMenu = (e, s) => {
      e.preventDefault();
      const libs = library && library.on() ? library.names().length : 0;
      const estH = 42 + (libs ? 26 + libs * 30 : 0) + (s.builtin ? 0 : 40) + 8;
      setMenu({
        id: s.id,
        x: Math.max(6, Math.min(e.clientX, window.innerWidth - 196)),
        y: Math.max(6, Math.min(e.clientY + 4, window.innerHeight - estH)),
      });
    };

    const paramRow = (s, p, v) => {
      const cur = v[p.key] !== undefined ? v[p.key] : p.default;
      let ctl;
      if (p.type === 'boolean') ctl = html`<input type="checkbox" checked=${!!cur} onChange=${(e) => setVal(s, p.key, e.target.checked)} />`;
      else if (p.type === 'color') ctl = html`<input type="color" value=${cur || '#9747ff'} onInput=${(e) => setVal(s, p.key, e.target.value)} />`;
      else if (p.type === 'range') ctl = html`<${Fragment}>
        <input type="range" min=${p.min ?? 0} max=${p.max ?? 100} step=${p.step ?? 1} value=${cur ?? p.min ?? 0}
          onInput=${(e) => setVal(s, p.key, +e.target.value)} />
        <span class="ve-script-rv">${cur ?? p.min ?? 0}</span>
      <//>`;
      else if (p.type === 'select') ctl = html`<select value=${cur ?? (p.options && p.options[0]) ?? ''} onChange=${(e) => setVal(s, p.key, e.target.value)}>
        ${(p.options || []).map((o) => html`<option key=${o} value=${o}>${o}</option>`)}
      </select>`;
      else if (p.type === 'node' || p.type === 'nodes') ctl = html`<span class="ve-script-pick">
        <i title=${Array.isArray(cur) ? cur.join(', ') : (cur || '')}>${pickLabel(p, cur)}</i>
        <button onClick=${() => pickFromSelection(s, p)}>Use selection</button>
      </span>`;
      else ctl = html`<input type=${p.type === 'number' ? 'number' : 'text'} value=${cur != null ? cur : ''} onKeyDown=${(e) => e.stopPropagation()} onInput=${(e) => setVal(s, p.key, e.target.value)} />`;
      // number labels SCRUB (drag left/right), like every inspector field
      const scrub = p.type === 'number' ? {
        style: { cursor: 'ew-resize' },
        onPointerDown: (e) => {
          e.preventDefault();
          const x0 = e.clientX, v0 = +(cur != null ? cur : 0) || 0;
          const mv = (ev) => setVal(s, p.key, Math.round(v0 + (ev.clientX - x0) / 2));
          const up = () => { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); };
          window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up);
        },
      } : {};
      return html`<label key=${p.key} class="ve-script-param"><span title=${p.type === 'number' ? (p.key + ': drag to change') : p.key} ...${scrub}>${p.label || p.key}</span>${ctl}</label>`;
    };

    // group by section: builtin sections first in a fixed order, then any
    // custom sections, then the user's own uncategorized scripts
    const ORDER = ['Create', 'Edit', 'Select', 'Images', 'Print', 'Effects'];
    // legacy section names from older docs and published scripts fold into Edit
    const secOf = (s) => { const k = s.section || (s.builtin ? 'More' : 'My scripts'); return k === 'Arrange' || k === 'Paths' ? 'Edit' : k; };
    const secs = [];
    for (const s of list) { const k = secOf(s); if (!secs.includes(k)) secs.push(k); }
    secs.sort((a, b) => {
      const ia = ORDER.indexOf(a), ib = ORDER.indexOf(b);
      if (ia >= 0 && ib >= 0) return ia - ib;
      if (ia >= 0) return -1;
      if (ib >= 0) return 1;
      if (a === 'My scripts') return 1;
      if (b === 'My scripts') return -1;
      return a.localeCompare(b);
    });
    return html`<div class=${'ve-scripts' + (only ? ' ve-scripts-one' : '')}>
      ${secs.map((sec) => { const secIn = list.filter((s9) => secOf(s9) === sec); const secIsOpen = only || !!secOpen[sec]; return html`<${Fragment} key=${'sec-' + sec}>
      ${only ? null : html`<button class=${'ve-scriptsec' + (secIsOpen ? ' open' : '')} onClick=${() => setSecOpen((m) => ({ ...m, [sec]: !m[sec] }))}>
        <span class="ve-scriptsec-chev" dangerouslySetInnerHTML=${{ __html: CHEV(secIsOpen) }}></span>
        <span class="ve-scriptsec-n">${sec}</span>
        <span class="ve-scriptsec-c">${secIn.length}</span>
      </button>`}
      ${!secIsOpen ? null : secIn.map((s) => {
        const v = vals[s.id] || {};
        const o = out[s.id];
        const nP = (s.params || []).length;
        // In `only` mode the card IS the answer to a click, so it opens with
        // its inputs showing rather than making the reader open it again.
        const isOpen = only ? open[s.id] !== false : !!open[s.id];
        const isLive = !!live[s.id];
        const armed = armedRef.current === s.id;
        // Live preview is only offered where it can work: effect scripts and
        // scripts that opt in with live:true (they must only MODIFY objects).
        const liveOk = !!previewKit && nP > 0 && (s.effect === true || s.live === true);
        // COLLAPSED header stays minimal so the NAME always has room:
        // chevron + name + an icon-only run button. Everything else appears
        // only when the card is open.
        return html`<div key=${s.id} class="ve-script" onContextMenu=${(e) => openMenu(e, s)}>
          <div class="ve-script-h" onClick=${() => (nP || s.description) && setOpen((m) => ({ ...m, [s.id]: !isOpen }))}>
            ${nP || s.description ? html`<span style=${{ color: 'var(--muted,#9aa0aa)', display: 'inline-flex', flex: '0 0 auto' }} dangerouslySetInnerHTML=${{ __html: CHEV(isOpen) }}></span>` : null}
            <span class="ve-script-name" title=${s.name + ' (right-click for more)'}>${s.name}</span>
            <button class="ve-script-run ve-script-runmin" title="Run with the current settings (one undo step)" disabled=${!!(o && o.busy)}
              onClick=${(e) => { e.stopPropagation(); run(s); }}>
              ${o && o.busy ? html`<span class="ve-spin"></span>` : html`<span dangerouslySetInnerHTML=${{ __html: PLAY }}></span>`}
            </button>
          </div>
          ${isOpen && s.description ? html`<div class="ve-script-desc">${s.description}</div>` : null}
          ${isOpen ? (s.params || []).filter((p) => !p.when || Object.entries(p.when).every(([k9, want9]) => {
            const cur9 = v[k9] !== undefined ? v[k9] : ((s.params.find((q9) => q9.key === k9) || {}).default);
            return String(cur9) === String(want9);
          })).map((p) => paramRow(s, p, v)) : null}
          ${isOpen ? html`<div class="ve-script-foot">
            ${liveOk ? html`<button class=${'ve-script-live' + (isLive ? ' on' : '')}
              title="Preview on every change; Apply commits everything as one undo step"
              onClick=${() => { const on = !isLive; setLive((m) => ({ ...m, [s.id]: on })); if (!on) endPreview(s.id, true); else preview(s); }}>Live</button>` : null}
            <span class="spacer" style=${{ flex: 1 }}></span>
            ${armed ? html`<button class="ve-script-cancel" title="Put everything back the way it was" onClick=${() => { endPreview(s.id, false); setLive((m) => ({ ...m, [s.id]: false })); setOut((m) => ({ ...m, [s.id]: { out: 'Reverted' } })); }}>Cancel</button>` : null}
            <button class="ve-script-run" disabled=${!!(o && o.busy)} title=${armed ? 'Keep what you see (one undo step)' : 'Run this script (one undo step)'} onClick=${() => run(s)}>
              ${o && o.busy ? html`<span class="ve-spin"></span>Running` : html`<span dangerouslySetInnerHTML=${{ __html: PLAY }}></span>${armed ? 'Apply' : 'Run'}`}
            </button>
          </div>` : null}
          ${o && !o.busy ? html`<div class=${'ve-script-out' + (o.err ? ' err' : '')} title=${o.err || ''}>${o.err ? o.err : o.out}${o.ops ? html`<span class="ve-script-ops">${o.ops} ops</span>` : null}</div>` : null}
        </div>`;
      })}
      <//>`; })}
      ${only ? null : html`<div class="ve-scripthint">Need something else? Ask your agent to write it, or install a community library from the Library tab. Right-click a card to share yours.</div>`}
      ${menu ? (() => {
        const s = list.find((x) => x.id === menu.id);
        if (!s) return null;
        const close = () => setMenu(null);
        return html`<${Fragment}>
          <div class="ve-cm-bd" style=${{ position: 'fixed', zIndex: 999 }} onClick=${close} onContextMenu=${(e) => { e.preventDefault(); close(); }}></div>
          <div class="ve-cardmenu" popover="manual" ref=${openAsPopover}
            style=${{ position: 'fixed', zIndex: 1000, inset: 'auto', margin: 0, left: menu.x + 'px', top: menu.y + 'px' }}>
            <button class="ve-cm-item" onClick=${() => { close(); run(s); }}>Run</button>
            ${library && library.on() ? html`<${Fragment}>
              <div class="ve-cm-sep">Add to library</div>
              ${library.names().map((l) => html`<button key=${l} class="ve-cm-item" onClick=${async () => { close(); const r = await library.publish('script', s, l); onMessage(r && r.error ? r.error : r && r.priv ? 'Saved to ' + l + ' — private until you publish it from the Library tab' : 'Added to ' + l); }}>${l}</button>`)}
            <//>` : null}
            ${!s.builtin ? html`<${Fragment}>
              <div class="ve-cm-sep"></div>
              <button class="ve-cm-item" title="Effect scripts appear in the inspector's Effects \u2b06 menu and replay non-destructively on a path (they must only modify args.id via setPath)"
                onClick=${() => { close(); scripting.handlers.defineScript({ name: s.name, description: s.description, params: s.params, code: s.code, effect: !s.effect }); onMessage(s.effect ? 'Removed from the Effects menu' : 'Now available in Effects \u002b on any path'); bump((x) => x + 1); }}>
                ${s.effect ? 'Remove from Effects menu' : 'Use as effect (Effects \u002b)'}
              </button>
              <button class="ve-cm-item danger" onClick=${() => { close(); scripting.handlers.deleteScript({ id: s.id }); bump((x) => x + 1); }}>Delete script</button>
            <//>` : null}
          </div>
        <//>`;
      })() : null}
    </div>`;
  };
}
