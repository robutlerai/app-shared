/**
 * library-panel.js — the LIBRARY tab, shared: vector-editor's design, usable
 * by any host that carries a `createLibrary` instance.
 *
 * The panel is CONSUME-ONLY on purpose: search + one collapsible group per
 * library, items grouped by kind. Entries are DIRECTLY usable — Place a
 * component, Run a script, Apply a variable set — there is no per-entry
 * "Add/Added" install state: a library you can see is a library you can
 * use. (Scripts also get "Edit", which copies one into the Scripts tab.)
 * PUBLISHING lives where the things are made — the Components / Scripts /
 * Variables tabs — never here; mixing both directions into one panel is
 * exactly what reads as confusing.
 *
 * Injected: `library` (createLibrary), `runScriptOnce(scriptDef)` for the
 * script Run button, `onMessage(text)` for toasts. Styles are the module's
 * own floor (vector's class names, head-first so a host's rules still win).
 */

(function injectLibraryPanelStyles() {
  try {
    if (typeof document === 'undefined' || document.getElementById('__ve-libpanel-css')) return;
    const st = document.createElement('style');
    st.id = '__ve-libpanel-css';
    st.textContent = `
.ve-lib{padding:8px 10px;gap:2px;overflow-x:hidden;display:flex;flex-direction:column;min-height:0;overflow-y:auto;scrollbar-width:thin;scrollbar-color:rgba(128,128,128,.35) transparent;scrollbar-gutter:stable}
.ve-empty{padding:8px 14px;color:var(--muted,#6b7280);font-size:12px;line-height:1.5}
.ve-librow{display:flex;align-items:center;flex-wrap:wrap;gap:9px;padding:5px 8px;border-radius:8px;min-width:0}
.ve-librow-top{display:flex;flex-direction:column;gap:1px;flex:1;min-width:0}
.ve-librow .ve-libname{flex:1;min-width:0;font-size:11.5px;color:var(--txt,#2a2e3a)}
.ve-librow-meta{display:flex;align-items:center;gap:4px;flex:0 0 auto}
.ve-libmeta-sp{display:none}
.ve-libdesc{font-size:10px;color:var(--muted,#9aa0aa);line-height:1.3;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ve-librow:hover{background:var(--soft,rgba(0,0,0,.04))}
/* live preview cell: the pack renders ITSELF (colour strip, real tile, stroke)
   so the grid reads like the assets rather than like a file list */
.ve-libprev{flex:0 0 auto;width:26px;height:26px;border-radius:6px;overflow:hidden;box-shadow:inset 0 0 0 1px rgba(128,128,128,.18);background:var(--panel,#fff);display:flex;flex-direction:column}
.ve-libprev svg{display:block;width:100%;height:100%}
.ve-libprevwrap{position:relative;flex:0 0 auto;display:flex}
/* MAGNIFIER: scale the preview that is ALREADY rendered. Rendering a second
   copy doubled every generator run and renderNode walk — which is exactly the
   work that made zooming stutter while this panel was open. */
.ve-libprevwrap .ve-libprev{transition:transform .12s ease-out}
.ve-libprevwrap:hover .ve-libprev{transform:scale(4.6);transform-origin:left center;z-index:60;position:relative;box-shadow:var(--shadow,0 8px 24px rgba(0,0,0,.22))}
.ve-libprev .sw{flex:1;min-height:0}
.ve-libprev.glyph{align-items:center;justify-content:center;color:var(--muted,#b0b4be);background:transparent;box-shadow:inset 0 0 0 1px rgba(128,128,128,.14)}
.ve-libprev.glyph svg{width:15px;height:15px}
/* per-row actions stay quiet until hover; the primary CTA lives on the header */
.ve-librow .ve-libget.x,.ve-librow .ve-libget.pub{opacity:0;transition:opacity .1s}
.ve-librow:hover .ve-libget.x,.ve-librow:hover .ve-libget.pub,.ve-librow:focus-within .ve-libget.x{opacity:1}
.ve-libget.done{background:rgba(16,163,74,.12);color:#15803d}
/* the about block under an OPEN library title: what is inside, then the one
   action that applies to the whole library */
.ve-libgabout{display:flex;flex-direction:column;align-items:flex-start;gap:7px;padding:0 10px 9px 26px}
/* the ONE consent: shown the first time a library hands over a script */
.ve-libask{margin:8px 10px;padding:11px 12px;border:1px solid var(--border,rgba(0,0,0,.12));border-radius:10px;background:var(--soft,rgba(0,0,0,.03))}
.ve-libask-t{font-size:12px;font-weight:700;color:var(--txt,#1f2430);margin-bottom:4px}
.ve-libask-b{font-size:11px;line-height:1.45;color:var(--muted,#6b7080)}
.ve-libask-r{display:flex;justify-content:flex-end;gap:6px;margin-top:9px}
.ve-libask-no{border:1px solid var(--line,rgba(0,0,0,.12));background:transparent;color:var(--muted,#6b7080);border-radius:7px;padding:4px 10px;font:600 11px Inter,system-ui,sans-serif;cursor:pointer}
.ve-libask-yes{border:1px solid rgba(151,71,255,.45);background:rgba(151,71,255,.12);color:var(--accent,#6d28d9);border-radius:7px;padding:4px 12px;font:600 11px Inter,system-ui,sans-serif;cursor:pointer}
.ve-libgdesc{align-self:stretch;font-size:11px;line-height:1.45;color:var(--muted,#6b7080)}
.ve-libgall{flex:0 0 auto;border:1px solid var(--line,rgba(0,0,0,.12));border-radius:7px;padding:4px 10px;cursor:pointer;background:var(--panel,#fff);color:var(--accent,#6d28d9);font:600 10.5px Inter,system-ui,sans-serif;white-space:nowrap}
.ve-libgall:hover{background:rgba(151,71,255,.1);border-color:rgba(151,71,255,.45)}
.ve-libgall[disabled]{color:#15803d;background:transparent;border-color:transparent;cursor:default}
/* row actions live behind a … so a list of packs reads as a LIST, not as a
   wall of buttons; the row itself stays a single quiet line */
.ve-librow{position:relative}
.ve-libmore{display:inline-flex;align-items:center;justify-content:center;border:none;background:transparent;border-radius:6px;width:22px;height:22px;cursor:pointer;color:var(--muted,#9aa0aa);opacity:0;transition:opacity .12s}
.ve-librow:hover .ve-libmore,.ve-librow:focus-within .ve-libmore,.ve-libmore.on{opacity:1}
.ve-libmore:hover,.ve-libmore.on{background:var(--soft,rgba(0,0,0,.06));color:var(--txt,#2a2e3a)}
.ve-libtick{display:inline-flex;color:#2f9e63;opacity:.8}
/* fixed right-hand status column: ticks line up down the list instead of
   floating wherever the name happens to end */
.ve-libstat{flex:0 0 auto;width:22px;height:22px;display:flex;align-items:center;justify-content:flex-end;position:relative}
.ve-librow:hover .ve-libstat > *:not(.ve-libmore){opacity:0}
.ve-libmore{position:absolute;right:0;top:0}
.ve-librow{cursor:pointer}
.ve-librow.open{background:var(--soft,rgba(0,0,0,.04))}
.ve-libdet{flex:1 1 100%;width:100%;min-width:0;box-sizing:border-box;display:flex;flex-direction:column;gap:5px;padding:5px 2px 3px 35px}
.ve-libdettx{font-size:11px;line-height:1.45;color:var(--muted,#767b88);overflow-wrap:anywhere}
.ve-libdetlist{font-size:10.5px;line-height:1.4;color:var(--muted,#9aa0aa);min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ve-libdetlist b{color:var(--txt,#4a4e5c);font-weight:600}
.ve-libdetfoot{display:flex;align-items:center;gap:8px;min-width:0}
.ve-libcard{margin:2px -2px 0 -33px}
.ve-libdetby{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:10px;color:var(--muted,#b0b4be)}
.ve-libpop{position:absolute;right:6px;top:calc(100% - 6px);z-index:40;min-width:126px;background:var(--panel,#fff);border:1px solid var(--line,rgba(0,0,0,.08));border-radius:9px;padding:3px;box-shadow:var(--shadow,0 6px 20px rgba(0,0,0,.14));display:flex;flex-direction:column;gap:1px}
.ve-libpop button{border:none;background:transparent;text-align:left;padding:5px 9px;border-radius:6px;cursor:pointer;font:500 11px Inter,system-ui,sans-serif;color:var(--txt,#2a2e3a)}
.ve-libpop button:hover{background:var(--soft,rgba(0,0,0,.05))}
.ve-libpop button.danger{color:#b42318}
.ve-libpop button.danger:hover{background:rgba(180,35,24,.08)}
.ve-libpopbd{position:fixed;inset:0;z-index:39}
.ve-libkind{font-size:8.5px;font-weight:800;letter-spacing:.05em;text-transform:uppercase;color:var(--muted,#9aa0aa)}
.ve-libname{flex:1;font-size:12px;color:var(--txt,#2a2e3a);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ve-libby{font-size:10px;color:var(--muted,#9aa0aa);max-width:64px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ve-libget{border:none;border-radius:7px;padding:4px 10px;cursor:pointer;background:rgba(151,71,255,.12);color:var(--accent,#6d28d9);font:600 11px Inter,system-ui,sans-serif}
.ve-libget:hover{background:rgba(151,71,255,.2)}
.ve-libget.ghost{background:var(--soft,rgba(0,0,0,.05));color:var(--txt,#4a4e5c);margin-right:4px}
.ve-libget.upd{background:rgba(245,158,11,.16);color:#b45309}
.ve-libget.upd:hover{background:rgba(245,158,11,.28)}
.ve-libsec{font-size:9.5px;font-weight:700;color:var(--muted,#9aa0aa);padding:8px 9px 2px;text-transform:uppercase;letter-spacing:.05em}
.ve-libbar{display:flex;gap:6px;padding:2px 2px 6px}
.ve-libsearch{flex:1;min-width:0;border:1px solid var(--line,rgba(0,0,0,.1));border-radius:8px;padding:6px 9px;font:inherit;font-size:12px;outline:none;background:var(--panel,#fff);color:var(--txt,#1f2430)}
.ve-libsearch:focus{border-color:rgba(151,71,255,.5)}
.ve-libnew{border:none;background:rgba(151,71,255,.12);color:var(--accent,#6d28d9);border-radius:8px;width:30px;cursor:pointer;font-size:16px;font-weight:700}
.ve-libnew:hover{background:rgba(151,71,255,.2)}
.ve-libgrp{padding:2px 0}
.ve-libgrp + .ve-libgrp{border-top:1px solid var(--line2,var(--line,rgba(0,0,0,.05)))}
.ve-libghd{display:flex;align-items:center;gap:7px;padding-right:6px;position:relative}
/* library-level "..." — sits to the RIGHT of the star rating and, unlike the
   per-row one, is not absolutely positioned (the header is a flex row). It
   only renders for the library's owner, so it may as well stay visible. */
.ve-libgmore{position:static;opacity:.55;flex:0 0 auto}
.ve-libghd:hover .ve-libgmore,.ve-libgmore.on{opacity:1}
.ve-libgpop{top:calc(100% - 2px)}
.ve-libghead{display:flex;align-items:center;gap:6px;flex:1;min-width:0;border:none;background:transparent;padding:8px 6px 6px;cursor:pointer;font:inherit}
.ve-libghead:hover{background:var(--soft,rgba(0,0,0,.03));border-radius:8px}
.ve-libchev{font-size:10px;color:var(--muted,#9aa0aa);transition:transform .12s}
.ve-libchev.open{transform:rotate(90deg)}
.ve-libgname{flex:1;text-align:left;font-size:11.5px;font-weight:700;letter-spacing:.01em;color:var(--txt,#2a2e3a);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
/* an UNRATED library still shows its (empty) stars, faintly: the rating is
   part of a library's title, and a row that only appears on hover cannot be
   read or clicked by someone who does not know it is there */
.ve-librate{opacity:.45;transition:opacity .1s}
.ve-libghd:hover .ve-librate{opacity:1}
.ve-libsec{padding:6px 9px 1px}
.ve-libgcount{font-size:10px;font-weight:600;color:var(--muted,#b0b4be);font-variant-numeric:tabular-nums;min-width:12px;text-align:right}
.ve-libupd{margin-left:6px;font-size:8.5px;font-weight:800;color:#b45309;background:rgba(245,158,11,.15);border-radius:999px;padding:1px 6px;text-transform:uppercase;letter-spacing:.04em}
.ve-libpriv{font-size:8.5px;font-weight:800;color:var(--muted,#9aa0aa);background:var(--soft,rgba(0,0,0,.06));border:1px dashed var(--line,rgba(0,0,0,.15));border-radius:999px;padding:1px 7px;text-transform:uppercase;letter-spacing:.04em}
.ve-libget.pub{background:rgba(151,71,255,.18);color:var(--accent,#6d28d9)}
.ve-libget.x{padding:4px 6px}
.ve-stars{display:inline-flex;align-items:center;gap:1px;border:none;background:transparent;padding:0;cursor:pointer;color:var(--muted,#9aa0aa)}
.ve-stars.ro{cursor:default}
.ve-star{display:inline-flex;line-height:0}
.ve-star.on{color:#e0a83c}
.ve-stars:not(.ro) .ve-star:hover{color:#e0a83c}
.ve-starn{font-size:9.5px;color:var(--muted,#9aa0aa);margin-left:3px}
`;
    document.head.insertBefore(st, document.head.firstChild);
  } catch (_) { /* non-DOM host (tests) */ }
})();

const LU = (body, sz) => '<svg viewBox="0 0 24 24" width="' + (sz || 14) + '" height="' + (sz || 14) + '" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' + body + '</svg>';
const MORE_ICON = LU('<circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/><circle cx="5" cy="12" r="1"/>', 15);
const CHECK_ICON = LU('<path d="M20 6 9 17l-5-5"/>', 13);
const STAR = (fill) => '<svg viewBox="0 0 24 24" width="11" height="11" fill="' + (fill ? 'currentColor' : 'none') + '" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11.525 2.295a.53.53 0 0 1 .95 0l2.31 4.679a2.123 2.123 0 0 0 1.595 1.16l5.166.756a.53.53 0 0 1 .294.904l-3.736 3.638a2.123 2.123 0 0 0-.611 1.878l.882 5.14a.53.53 0 0 1-.771.56l-4.618-2.428a2.122 2.122 0 0 0-1.973 0L6.396 21.01a.53.53 0 0 1-.77-.56l.881-5.139a2.122 2.122 0 0 0-.611-1.879L2.16 9.795a.53.53 0 0 1 .294-.906l5.165-.755a2.122 2.122 0 0 0 1.597-1.16z"/></svg>';
const X_ICON = '<svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>';

export function createLibraryPanel({ React, html, library, runScriptOnce = null, onMessage = () => {}, patternsApi = null, onShow = null, componentPreview = null, scriptCard = null }) {
  const { useState, useEffect, useRef, Fragment } = React;

  // ---- live preview cells -------------------------------------------------
  // A library of assets has to LOOK like the assets. Pack blobs are small
  // (~1KB) and content-addressed, so they are fetched once per cid, cached
  // forever, and rendered as the real thing: a palette shows its colours, a
  // pattern pack tiles its first tile, a variable set shows its modes.
  // Anything without a cheap visual falls back to a kind glyph.
  const previewCache = new Map(); // cid -> pack data | 'err'
  const GLYPH = {
    component: '<path d="M12 2 15.5 5.5 12 9 8.5 5.5z"/><path d="M12 15 15.5 18.5 12 22 8.5 18.5z"/><path d="M5.5 8.5 9 12l-3.5 3.5L2 12z"/><path d="M18.5 8.5 22 12l-3.5 3.5L15 12z"/>',
    script: '<path d="M13 2 3 14h9l-1 8 10-12h-9z"/>',
    brushes: '<path d="M3 21c3 0 6-2 6-6"/><path d="M14 3 21 10 11 20l-5-5z"/>',
    vars: '<path d="M8 3H7a2 2 0 0 0-2 2v4a2 2 0 0 1-2 2 2 2 0 0 1 2 2v4a2 2 0 0 0 2 2h1"/><path d="M16 3h1a2 2 0 0 1 2 2v4a2 2 0 0 0 2 2 2 2 0 0 0-2 2v4a2 2 0 0 1-2 2h-1"/>',
  };

  // one fetch per cid, shared by the preview cell and the expanded detail
  function usePack(entry) {
    const [data, setData] = useState(() => previewCache.get(entry.c) || null);
    useEffect(() => {
      if (data || !entry.c) return;
      let dead = false;
      (async () => {
        try {
          const blob = await window.host.content.readPublic(entry.c);
          const d = JSON.parse(await blob.text());
          previewCache.set(entry.c, d);
          if (!dead) setData(d);
        } catch (_) { previewCache.set(entry.c, 'err'); }
      })();
      return () => { dead = true; };
    }, [entry.c]);
    return data;
  }

  /**
   * What is actually inside a pack, in the words a designer would use — never
   * the internal noun. A script's `params` are the things you can SET, so the
   * line reads "Set rows, columns, gutter…", not "8 inputs".
   */
  const plural = (n, one, many) => n + ' ' + (n === 1 ? one : many);
  const listOf = (names, max) => {
    const xs = (names || []).filter(Boolean);
    if (!xs.length) return '';
    const head = xs.slice(0, max || 4).join(', ');
    return head + (xs.length > (max || 4) ? '…' : '');
  };
  function packContents(kind, data) {
    if (!data || data === 'err') return null;
    if (kind === 'swatches') {
      const pal = data.swatches || data;
      const n = (pal.groups || []).reduce((a, g) => a + (g.colors || []).length, 0);
      return { lead: plural(n, 'colour', 'colours'), rest: listOf((pal.groups || []).map((g) => g.name)) };
    }
    if (kind === 'patterns') { const ks = Object.values(data.patterns || {}); return { lead: plural(ks.length, 'pattern', 'patterns'), rest: listOf(ks.map((x) => x.name || x.id)) }; }
    if (kind === 'brushes') { const ks = Object.values(data.brushes || {}); return { lead: plural(ks.length, 'brush', 'brushes'), rest: listOf(ks.map((x) => x.name || x.id)) }; }
    if (kind === 'component' && componentPreview) {
      const el = componentPreview(data);
      if (el) return html`<span class="ve-libprev" title="Component preview">${el}</span>`;
    }
    if (kind === 'vars') {
      const t = Object.keys(data.tokens || {}), m = data.modes || [];
      return { lead: plural(t.length, 'variable', 'variables'), rest: m.length > 1 ? 'switch between ' + listOf(m, 5) : '' };
    }
    if (kind === 'script') {
      const sc = data.script || data;
      const ps = (sc.params || []).map((x) => String(x.label || x.key || '').toLowerCase()).filter(Boolean);
      return { lead: null, rest: ps.length ? 'Set ' + listOf(ps, 4) : 'Runs with no settings' };
    }
    return null;
  }

  // where an installed pack shows up, said plainly
  const WHERE = {
    script: 'In the Scripts tab',
    swatches: 'In every colour picker',
    patterns: 'Under Fill → Pattern',
    brushes: 'Under Stroke → Brush',
    vars: 'In the Variables tab',
  };

  /** Expanded row: what the pack holds, where it lands, and one clear action. */
  function RowDetail({ entry, kind, verb, isIn, have, onUse, onShow }) {
    const data = usePack(entry);
    const c = packContents(kind, data);
    // An installed SCRIPT renders the Scripts-tab card itself — same controls,
    // same Run/Live, no second implementation to drift.
    if (kind === 'script' && have && scriptCard) {
      return html`<div class="ve-libdet" onClick=${(e) => e.stopPropagation()}>
        ${entry.d ? html`<div class="ve-libdettx">${entry.d}</div>` : null}
        <div class="ve-libcard">${scriptCard(entry.n)}</div>
      </div>`;
    }
    return html`<div class="ve-libdet" onClick=${(e) => e.stopPropagation()}>
      ${entry.d ? html`<div class="ve-libdettx">${entry.d}</div>` : null}
      ${c ? html`<div class="ve-libdetlist" title=${[c.lead, c.rest].filter(Boolean).join(' · ')}>
        ${c.lead ? html`<b>${c.lead}</b>` : null}${c.lead && c.rest ? ' · ' : ''}${c.rest}
      </div>` : html`<div class="ve-libdetlist">Reading…</div>`}
      <div class="ve-libdetfoot">
        <span class="ve-libdetby">${have ? WHERE[kind] || '' : ''}</span>
        ${have && onShow && WHERE[kind]
          ? html`<${Fragment}>
              ${isIn ? null : html`<button class="ve-libget upd" onClick=${onUse}>Update</button>`}
              <button class="ve-libget" onClick=${() => onShow(entry, kind)}>Show me</button>
            <//>`
          // "Reinstall" on a COMPONENT read as a no-op and looked like one:
          // placing a second copy is what the button actually does, so say it
          : html`<button class=${'ve-libget' + (isIn ? ' done' : '')} onClick=${onUse}>${!isIn ? verb : kind === 'component' ? 'Place another' : 'Reinstall'}</button>`}
      </div>
    </div>`;
  }

  // Memoised: the panel re-renders on every canvas zoom (it lives in the same
  // tree as the viewport state), and without this each frame re-ran every
  // pattern generator and re-walked every component subtree.
  const PreviewCell = React.memo(function PreviewCell({ entry, patternsApi, componentPreview }) {
    const data = usePack(entry);
    const kind = entry.y || 'component';
    const glyph = () => html`<span class="ve-libprev glyph"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"
      dangerouslySetInnerHTML=${{ __html: GLYPH[kind] || GLYPH.component }}></svg></span>`;
    if (!data || data === 'err') return glyph();
    if (kind === 'swatches') {
      const pal = data.swatches || data;
      const cols = (pal.groups || []).flatMap((g) => (g.colors || []).map((c) => c.c)).filter(Boolean).slice(0, 12);
      if (!cols.length) return glyph();
      return html`<span class="ve-libprev" title=${cols.length + ' colours'}>
        ${[0, 1].map((row) => html`<span key=${row} class="sw" style=${{ display: 'flex' }}>
          ${cols.slice(row * 6, row * 6 + 6).map((c, i) => html`<span key=${i} style=${{ flex: 1, background: c }}></span>`)}
        </span>`)}
      </span>`;
    }
    if (kind === 'patterns' && patternsApi && patternsApi.tileOf) {
      const defs = Object.values(data.patterns || data || {});
      const t = defs.length ? patternsApi.tileOf(defs[0]) : null;
      if (t && t.paths) {
        const reps = 3;
        return html`<span class="ve-libprev" title=${defs.length + ' patterns'}>
          <svg viewBox=${'0 0 ' + (t.w * reps) + ' ' + (t.h * reps)} preserveAspectRatio="xMidYMid slice">
            ${Array.from({ length: reps * reps }, (_, i) => html`<g key=${i} transform=${'translate(' + ((i % reps) * t.w) + ' ' + (Math.floor(i / reps) * t.h) + ')'}>
              ${t.paths.map((pp, j) => html`<path key=${j} d=${pp.d} fill=${pp.fill == null ? 'none' : '#1f2430'} stroke=${pp.stroke ? '#1f2430' : 'none'} stroke-width=${pp.sw || 0} />`)}
            </g>`)}
          </svg></span>`;
      }
    }
    if (kind === 'component' && componentPreview) {
      const el = componentPreview(data);
      if (el) return html`<span class="ve-libprev" title="Component preview">${el}</span>`;
    }
    if (kind === 'vars') {
      const modes = (data.modes || []).slice(0, 4);
      const tokens = data.tokens || {};
      const swatch = (m) => { const first = Object.values(tokens).find((t) => t && t.$type === 'color'); const ext = first && first.$extensions && first.$extensions.modes; return (ext && ext[m]) || (first && first.$value) || '#ccc'; };
      if (modes.length) return html`<span class="ve-libprev" title=${modes.length + ' modes'}>
        ${modes.map((m, i) => html`<span key=${i} class="sw" style=${{ background: swatch(m) }}></span>`)}
      </span>`;
    }
    return glyph();
  });

  const KINDS = [['component', 'Components', 'Place'], ['script', 'Scripts', 'Edit'], ['vars', 'Variable sets', 'Apply'], ['swatches', 'Palettes', 'Install'], ['patterns', 'Patterns', 'Install'], ['brushes', 'Brushes', 'Install']];

  // Presentational star row (defined once — never a component per render).
  // Ratings are PER LIBRARY: this renders in the group header. Click = vote
  // 1..5 (the fn rejects rating a library that is entirely your own).
  function Stars({ r, onRate }) {
    const fill = Math.round(r ? r.avg : 0);
    const ro = !onRate;
    const title = (r ? r.avg + ' stars from ' + r.n : 'No ratings yet') + (ro ? '' : ' \u00b7 click to rate this library');
    return html`<span class=${'ve-stars' + (ro ? ' ro' : '')} title=${title} onClick=${(e) => e.stopPropagation()}>
      ${[1, 2, 3, 4, 5].map((s) => html`<span key=${s} class=${'ve-star' + (s <= fill ? ' on' : '')}
        onClick=${ro ? null : () => onRate(s)} dangerouslySetInnerHTML=${{ __html: STAR(s <= fill) }}></span>`)}
      ${r ? html`<span class="ve-starn">${r.n}</span>` : null}
    </span>`;
  }

  return function LibraryPanel() {
    const [items, setItems] = useState(null); // null = not loaded yet
    const [busy, setBusy] = useState(false);
    const [q, setQ] = useState('');
    const [open, setOpen] = useState({});     // libName -> expanded (default true)
    const [naming, setNaming] = useState(false);
    const [drafts, setDrafts] = useState([]); // locally started, still-empty libraries
    const [libRatings, setLibRatings] = useState({}); // display name -> {n, avg} (post-vote overrides)
    const [, bump] = useState(0);

    const on = library.on();
    const [installing, setInstalling] = useState(null);
    // ONE consent per library, the first time something with a SCRIPT comes
    // out of it. Scripts are contained (they can only touch what they are
    // given and what they make, and cannot reach the host, the history or the
    // script store) — so this is a single honest disclosure, not a per-run
    // prompt. `ask` holds the pending install until the answer comes back.
    // A REF, not state: the retry closure is captured BEFORE the answer comes
    // back, so a state read inside it is stale and the sheet asks again for
    // the install it just accepted.
    const okScripts = useRef(null);
    if (okScripts.current === null) { try { okScripts.current = new Set(JSON.parse(localStorage.getItem('ve:libScriptOk') || '[]')); } catch (_) { okScripts.current = new Set(); } }
    const [ask, setAsk] = useState(null);   // { lib, n, go }
    const allowScripts = (lib) => {
      okScripts.current.add(lib);
      try { localStorage.setItem('ve:libScriptOk', JSON.stringify([...okScripts.current])); } catch (_) {}
    }; // library name mid-install
    const [menu, setMenu] = useState(null);            // entry key whose … menu is open
    const [expanded, setExpanded] = useState(null);    // entry key showing its details
    const installed = library.installsGet ? library.installsGet() : {};
    const reload = () => { setBusy(true); library.list().then((it) => { setItems(it); setBusy(false); }); };
    // INSTALL ALL: the unit people actually want is the LIBRARY, not ten
    // separate packs. Sequential (each install writes doc meta, and parallel
    // writes would race on the same key); components are skipped because
    // placing N of them would litter the canvas — those stay per-item.
    const installLib = async (libName, rows) => {
      const list9 = rows.filter((r) => (r.y || 'component') !== 'component');
      if (!list9.length) return;
      const scripts9 = list9.filter((r) => r.y === 'script').length;
      if (scripts9 && !okScripts.current.has(libName)) { setAsk({ lib: libName, n: scripts9, go: () => installLib(libName, rows) }); return; }
      setInstalling(libName);
      let done = 0, failed = 0, firstErr = null;
      for (const it of list9) {
        const res = await library.install(it);
        if (res && res.error) { failed++; if (!firstErr) firstErr = it.n + ': ' + res.error; } else done++;
      }
      setInstalling(null);
      bump((x) => x + 1);
      onMessage(failed ? (done + ' of ' + list9.length + ' installed · ' + (firstErr || 'failed'))
        : ('Installed ' + done + ' pack' + (done === 1 ? '' : 's') + ' from ' + libName));
    };
    useEffect(() => { if (on) reload(); }, []);

    if (!on) return html`<div class="ve-lib"><div class="ve-empty">The shared library needs the app to run inside the portal.</div></div>`;

    const ql = q.trim().toLowerCase();
    const shown = (items || []).filter((it) => !ql || (it.n || '').toLowerCase().includes(ql) || (it.a || '').toLowerCase().includes(ql) || (it.l || '').toLowerCase().includes(ql));
    const byLib = new Map();
    shown.forEach((it) => { const l = it.l || 'Shared'; if (!byLib.has(l)) byLib.set(l, []); byLib.get(l).push(it); });
    // Every library the user can PUBLISH INTO (the same list the card
    // context menus offer) shows here too, even while empty — otherwise the
    // tab and the menus disagree about which libraries exist. Skipped while
    // searching so empty groups don't read as matches.
    //
    // 'Shared' is the EXCEPTION: it is not a library anyone made, it is the
    // fallback shelf anything published without a name lands on. Rendering it
    // empty put a permanent "Nothing published yet" group at the top of the
    // panel that no one could remove, because there was nothing in it to
    // remove. It appears the moment it actually holds something.
    if (!ql) library.names().forEach((l) => { if (!byLib.has(l) && l !== 'Shared') byLib.set(l, []); });
    drafts.forEach((l) => { if (!byLib.has(l)) byLib.set(l, []); });
    const names = [...byLib.keys()].sort((a, b) => a === 'Shared' ? -1 : b === 'Shared' ? 1 : a.localeCompare(b));

    // Per-USE actions — nothing is "installed": Place puts a copy on the
    // canvas, Apply merges variables, Edit copies a script into the Scripts
    // tab. No Added/Update state to decode.
    const useEntry = async (it) => {
      if (it.y === 'script' && !okScripts.current.has(it.l || 'Shared')) { setAsk({ lib: it.l || 'Shared', n: 1, go: () => useEntry(it) }); return; }
      const r = await library.install(it);
      onMessage(r && r.error ? r.error
        : it.y === 'component' ? 'Placed: ' + it.n
        : it.y === 'vars' ? 'Applied: ' + it.n
        : it.y === 'swatches' ? 'Installed: pick it in any color popover' 
        : it.y === 'patterns' ? 'Installed: pick it under Fill \u2192 Pattern'
        : it.y === 'brushes' ? 'Installed: pick it on any stroke'
        : 'Copied to the Scripts tab: ' + it.n);
      bump((x) => x + 1);
    };
    const pubEntry = async (it) => {
      const r = await library.promote(it);
      onMessage(r && r.error ? r.error : 'Published: everyone using this app can now see ' + it.n);
      reload();
    };
    const delEntry = async (it) => {
      const r = await library.remove(it);
      onMessage(r && r.error ? r.error : 'Removed: ' + it.n);
      reload();
    };
    /**
     * Publish a WHOLE library at once. A library is the unit people think in
     * ("share my comic kit"), but publishing was per-entry, so shipping one
     * meant opening the ... menu on every row and hoping you did not miss one
     * — a half-published shelf that reads as complete to its owner and is
     * broken for everyone else. Only the caller's own private rows are
     * touched; anything already public is left alone.
     */
    const pubLibrary = async (l, rows) => {
      const mine = rows.filter((it) => it.own && it.p);
      if (!mine.length) return onMessage('Everything in ' + l + ' is already published');
      const failed = [];
      for (const it of mine) {
        const r = await library.promote(it);
        if (r && r.error) failed.push(it.n);
      }
      onMessage(failed.length
        ? 'Published ' + (mine.length - failed.length) + ' of ' + mine.length + '; could not publish ' + failed.join(', ')
        : 'Published ' + l + ': everyone using this app can now see all ' + mine.length + ' item' + (mine.length === 1 ? '' : 's'));
      reload();
    };
    /**
     * Retire a WHOLE library — offered only to whoever published all of it
     * (see `ownsLib` below). Removing a shelf one row at a time is how you end
     * up with a half-deleted library, so this walks every entry and reports
     * what it could not take down rather than stopping at the first failure.
     */
    const delLibrary = async (l, rows) => {
      const failed = [];
      for (const it of rows) {
        const r = await library.remove(it);
        if (r && r.error) failed.push(it.n);
      }
      onMessage(failed.length
        ? 'Removed ' + (rows.length - failed.length) + ' of ' + rows.length + '; could not remove ' + failed.join(', ')
        : 'Removed the ' + l + ' library (' + rows.length + ' item' + (rows.length === 1 ? '' : 's') + ')');
      reload();
    };
    const rateLib = async (l, stars) => {
      const r = await library.rate(l, stars);
      if (r && r.error) return onMessage(r.error);
      onMessage('Rated ' + l + ' ' + stars + ' star' + (stars > 1 ? 's' : '') + ', now ' + r.r.avg + ' from ' + r.r.n);
      setLibRatings((prev) => ({ ...prev, [l]: r.r }));
    };
    const runOnce = async (it) => {
      if (!runScriptOnce) return;
      try {
        const blob = await window.host.content.readPublic(it.c);
        const data = JSON.parse(await blob.text());
        const def = data && data.script ? data.script : data;
        const r = await runScriptOnce(def);
        onMessage(r && (r.error || r.ok === false) ? (r.error || 'failed') : 'Ran: ' + it.n);
      } catch (e) { onMessage(String((e && e.message) || e)); }
    };

    return html`<div class="ve-lib">
      ${ask ? html`<div class="ve-libask">
        <div class="ve-libask-t">${ask.lib} includes ${ask.n === 1 ? 'a script' : ask.n + ' scripts'}</div>
        <div class="ve-libask-b">A script can act on what you select and on what it creates, nothing else. It cannot reach your files, your version history, or your other scripts.</div>
        <div class="ve-libask-r">
          <button class="ve-libask-no" onClick=${() => setAsk(null)}>Cancel</button>
          <button class="ve-libask-yes" onClick=${() => { const g = ask.go; allowScripts(ask.lib); setAsk(null); setTimeout(g, 0); }}>Install</button>
        </div>
      </div>` : null}
      <div class="ve-libbar">
        <input class="ve-libsearch" placeholder="Search libraries" value=${q} spellcheck="false"
          onKeyDown=${(e) => e.stopPropagation()} onInput=${(e) => setQ(e.target.value)} />
        <button class="ve-libnew" title="Start a new library: publishes go into it" onClick=${() => setNaming((v) => !v)}>+</button>
      </div>
      ${naming ? html`<div class="ve-libbar">
        <input class="ve-libsearch" autoFocus placeholder="New library name"
          onKeyDown=${(e) => { e.stopPropagation(); if (e.key === 'Enter') { const nm = e.target.value.trim().slice(0, 24); if (nm) { library.draftsAdd(nm); setDrafts((ds) => ds.includes(nm) ? ds : [...ds, nm]); } setNaming(false); } if (e.key === 'Escape') setNaming(false); }} />
      </div>` : null}
      ${busy && items == null ? html`<div class="ve-empty">Loading…</div>`
      : names.length ? names.map((l) => {
          const rows = byLib.get(l) || [];
          const isOpen = open[l] !== false;
          // The library's shared (published) entries; ratings only apply once
          // something is public. A library whose every public entry is yours
          // can't be rated by you — show read-only stars (the fn rejects it
          // anyway; this avoids a click that only earns a rejection toast).
          const shared = rows.filter((it) => !it.p);
          const allMine = shared.length > 0 && shared.every((it) => it.own);
          return html`<div key=${l} class="ve-libgrp">
            <div class="ve-libghd">
              <button class="ve-libghead" onClick=${() => setOpen((m) => ({ ...m, [l]: !isOpen }))}>
                <span class=${'ve-libchev' + (isOpen ? ' open' : '')}>▸</span>
                <span class="ve-libgname">${l}</span>
              </button>
              ${(() => {
                const r9 = libRatings[l] || library.ratingOf(l);
                if (!shared.length) return null;
                return html`<span class=${r9 ? '' : 've-librate'}><${Stars} r=${r9} onRate=${allMine ? null : (s9) => rateLib(l, s9)} /></span>`;
              })()}
              ${(() => {
                // A library has ONE owner only if every entry on the shelf is
                // theirs — anything mixed has no single owner to retire it, and
                // those authors can still take their own rows down from the
                // per-entry menu. Nobody else ever sees a destructive control.
                const ownsLib = rows.length > 0 && rows.every((it) => it.own);
                if (!ownsLib) return null;
                const openLibMenu = menu === 'lib:' + l;
                return html`<${Fragment}>
                  <button class=${'ve-libmore ve-libgmore' + (openLibMenu ? ' on' : '')} title="Library actions"
                    onClick=${(e) => { e.stopPropagation(); setMenu(openLibMenu ? null : 'lib:' + l); }}
                    dangerouslySetInnerHTML=${{ __html: MORE_ICON }}></button>
                  ${openLibMenu ? html`<${Fragment}>
                    <div class="ve-libpopbd" onClick=${() => setMenu(null)}></div>
                    <div class="ve-libpop ve-libgpop">
                      ${(() => {
                        const priv = rows.filter((it) => it.own && it.p).length;
                        return priv ? html`<button title=${'Share all ' + priv + ' unpublished item' + (priv === 1 ? '' : 's') + ' with everyone using this app'}
                          onClick=${() => { setMenu(null); pubLibrary(l, rows); }}>Publish library (${priv})</button>` : null;
                      })()}
                      <button class="danger" title=${'Take all ' + rows.length + ' items off the shelf'}
                        onClick=${() => { setMenu(null); delLibrary(l, rows); }}>Remove library</button>
                    </div>
                  <//>` : null}
                <//>`;
              })()}
            </div>
            ${isOpen ? (() => {
              // What this library IS, said in its own contents: counts by kind
              // plus who publishes it. Every library gets an honest line, not
              // just the ones somebody remembered to describe.
              const kindName = { component: 'component', script: 'script', vars: 'variable set', swatches: 'palette', patterns: 'pattern pack', brushes: 'brush pack' };
              const counts = new Map();
              for (const r of rows) { const k = r.y || 'component'; counts.set(k, (counts.get(k) || 0) + 1); }
              const parts = [...counts.entries()].map(([k, n]) => n + ' ' + kindName[k] + (n === 1 ? '' : 's'));
              const who = [...new Set(rows.map((r) => r.a).filter(Boolean))];
              const summary = parts.length
                ? parts.slice(0, -1).join(', ') + (parts.length > 1 ? ' and ' : '') + parts[parts.length - 1] + (who.length === 1 ? ', by ' + who[0] : '')
                : 'Nothing published yet.';
              const inst = rows.filter((r) => (r.y || 'component') !== 'component');
              const allIn = inst.length > 0 && inst.every((r) => installed[r.k] && installed[r.k].c === r.c);
              return html`<div class="ve-libgabout">
                <div class="ve-libgdesc">${summary}</div>
                ${inst.length ? html`<button class="ve-libgall" disabled=${allIn || installing === l}
                  title=${allIn ? 'Every pack in this library is already in this document' : 'Install every pack in this library into this document'}
                  onClick=${(e) => { e.stopPropagation(); if (!allIn) installLib(l, rows); }}>
                  ${installing === l ? 'Installing…' : allIn ? 'Installed' : 'Install all'}</button>` : null}
              </div>`;
            })() : null}
            ${isOpen ? (() => {
              // FLAT list, ordered by kind. A "PALETTES" header above a single
              // palette is pure chrome: the preview cell already says what a
              // row is, and the per-kind headers roughly doubled the row count.
              const order = KINDS.map(([k]) => k);
              const sorted = rows.slice().sort((a, b) => order.indexOf(a.y || 'component') - order.indexOf(b.y || 'component'));
              return sorted.map((it) => {
                const kind = it.y || 'component';
                const verb = (KINDS.find(([k]) => k === kind) || [, , 'Install'])[2];
                const rec = installed[it.k];
                const isIn = !!rec && rec.c === it.c;
                const stale = !!rec && rec.c !== it.c;
                // description lives in the TOOLTIP: truncated to three grey
                // words it told you nothing and cost the name its width
                const tip = it.n + (it.d ? ' \u00b7 ' + it.d : '') + (it.a ? ' \u00b7 by ' + it.a : '');
                const primary = stale ? 'Update' : verb;
                const openMenu = menu === it.k;
                const isOpenRow = expanded === it.k;
                return html`<div key=${it.k} class=${'ve-librow' + (isOpenRow ? ' open' : '')}
                  onClick=${() => setExpanded(isOpenRow ? null : it.k)}>
                  <span class="ve-libprevwrap">
                    <${PreviewCell} entry=${it} patternsApi=${patternsApi} componentPreview=${componentPreview} />
                  </span>
                  <span class="ve-libname" title=${tip}>${it.n}</span>
                  ${it.p ? html`<span class="ve-libpriv" title="Only you can see this. Publish shares it with everyone using this app.">private</span>` : null}
                  <span class="ve-libstat">
                    ${stale ? html`<span class="ve-libupd" title="A newer version was published">upd</span>`
                      : isIn ? html`<span class="ve-libtick" title="Already in this document" dangerouslySetInnerHTML=${{ __html: CHECK_ICON }}></span>` : null}
                    <button class=${'ve-libmore' + (openMenu ? ' on' : '')} title="Actions"
                      onClick=${(e) => { e.stopPropagation(); setMenu(openMenu ? null : it.k); }}
                      dangerouslySetInnerHTML=${{ __html: MORE_ICON }}></button>
                  </span>
                  ${openMenu ? html`<${Fragment}>
                    <div class="ve-libpopbd" onClick=${() => setMenu(null)}></div>
                    <div class="ve-libpop">
                      <button title=${kind === 'component' ? 'Place a copy in this project' : kind === 'script' ? 'Copy into your Scripts tab to tweak its inputs or code' : kind === 'vars' ? 'Merge into this project and its variables' : 'Install into this document as its own pack (never merges into your assets)'}
                        onClick=${() => { setMenu(null); useEntry(it); }}>${!isIn || stale ? primary : kind === 'component' ? 'Place another' : 'Install again'}</button>
                      ${kind === 'script' && runScriptOnce ? html`<button title="Run with its saved defaults" onClick=${() => { setMenu(null); runOnce(it); }}>Run</button>` : null}
                      ${it.p ? html`<button title="Publish to everyone using this app" onClick=${() => { setMenu(null); pubEntry(it); }}>Publish</button>` : null}
                      ${it.own ? html`<button class="danger" onClick=${() => { setMenu(null); delEntry(it); }}>${it.p ? 'Remove from shelf' : 'Unpublish'}</button>` : null}
                    </div>
                  <//>` : null}
                  ${isOpenRow ? html`<${RowDetail} entry=${it} kind=${kind} verb=${primary} isIn=${isIn} have=${isIn || stale} onUse=${() => useEntry(it)} onShow=${onShow} />` : null}
                </div>`;
              });
            })() : null}
            ${isOpen && !rows.length ? html`<div class="ve-empty" style=${{ padding: '2px 14px 8px' }}>Empty. Add to it from the Components, Scripts or Variables tabs.</div>` : null}
          </div>`;
        })
      : html`<div class="ve-empty">${ql ? 'Nothing matches.' : 'Nothing published yet. Publish from the Components, Scripts or Variables tabs.'}</div>`}
    </div>`;
  };
}
