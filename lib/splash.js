/**
 * splash — a shared, light "workspace-style" first-run feature card for the
 * creative apps (Vector Design, Video Studio, Whiteboard). Matches the Docs
 * splash: white surface, serif title, purple accent, a 2-column feature grid,
 * and Quick start / Start creating actions. Lucide icons only (never emoji).
 *
 * Each app calls `mountSplash({...})` once on a fresh instance. The QUICK START
 * demo is OWNER-SETTABLE: pass `quickStart` when a demo exists (built-in or
 * owner-set) to show the button; pass `owner` (owner-only) to expose the
 * "set this as the demo" control. With no demo configured, only "Start
 * creating" shows.
 *
 *   mountSplash({
 *     title, subtitle,
 *     cells: [{ icon, label, html }],   // html = the description (inline <b> ok)
 *     quickStart,                        // optional () => void  → shows Quick start
 *     onStart,                           // () => void           → dismiss to blank
 *     owner,                             // optional { isSet, onSet, onClear }
 *   }) => { close() }
 */

const NS = 'http://www.w3.org/2000/svg';

// Minimal lucide set (24x24 stroke). Add here as new cells need icons.
export const LUCIDE = {
  'pen-tool': '<path d="M15.707 21.293a1 1 0 0 1-1.414 0l-1.586-1.586a1 1 0 0 1 0-1.414l5.586-5.586a1 1 0 0 1 1.414 0l1.586 1.586a1 1 0 0 1 0 1.414z"/><path d="m18 13-1.375-6.874a1 1 0 0 0-.746-.776L3.235 2.028a1 1 0 0 0-1.207 1.207L5.35 15.879a1 1 0 0 0 .776.746L13 18"/><path d="m2.3 2.3 7.286 7.286"/><circle cx="11" cy="11" r="2"/>',
  shapes: '<path d="M8.3 10a.7.7 0 0 1-.626-1.079L11.4 3a.7.7 0 0 1 1.198-.043L16.3 8.9a.7.7 0 0 1-.572 1.1Z"/><rect x="3" y="14" width="7" height="7" rx="1"/><circle cx="17.5" cy="17.5" r="3.5"/>',
  users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
  bot: '<path d="M12 8V4H8"/><rect width="16" height="12" x="4" y="8" rx="2"/><path d="M2 14h2"/><path d="M20 14h2"/><path d="M15 13v2"/><path d="M9 13v2"/>',
  download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" x2="12" y1="15" y2="3"/>',
  'git-fork': '<circle cx="12" cy="18" r="3"/><circle cx="6" cy="6" r="3"/><circle cx="18" cy="6" r="3"/><path d="M18 9v2c0 .6-.4 1-1 1H7c-.6 0-1-.4-1-1V9"/><path d="M12 12v3"/>',
  film: '<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M7 3v18"/><path d="M3 7.5h4"/><path d="M3 12h18"/><path d="M3 16.5h4"/><path d="M17 3v18"/><path d="M17 7.5h4"/><path d="M17 16.5h4"/>',
  layers: '<path d="M12.83 2.18a2 2 0 0 0-1.66 0L2.6 6.08a1 1 0 0 0 0 1.83l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 0-1.83z"/><path d="M2 12a1 1 0 0 0 .58.91l8.6 3.91a2 2 0 0 0 1.65 0l8.58-3.9A1 1 0 0 0 22 12"/><path d="M2 17a1 1 0 0 0 .58.91l8.6 3.91a2 2 0 0 0 1.65 0l8.58-3.9A1 1 0 0 0 22 17"/>',
  video: '<path d="m16 13 5.223 3.482a.5.5 0 0 0 .777-.416V7.87a.5.5 0 0 0-.752-.432L16 10.5"/><rect x="2" y="6" width="14" height="12" rx="2"/>',
  pencil: '<path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z"/><path d="m15 5 4 4"/>',
  workflow: '<rect width="8" height="8" x="3" y="3" rx="2"/><path d="M7 11v4a2 2 0 0 0 2 2h4"/><rect width="8" height="8" x="13" y="13" rx="2"/>',
  wand: '<path d="m3 21 9-9"/><path d="M15 4V2"/><path d="M15 16v-2"/><path d="M8 9h2"/><path d="M20 9h2"/><path d="M17.8 11.8 19 13"/><path d="M15 9h.01"/><path d="M17.8 6.2 19 5"/><path d="m3 21 9-9"/><path d="M12.2 6.2 11 5"/>',
  zap: '<path d="M4 14a1 1 0 0 1-.78-1.63l9.9-10.2a.5.5 0 0 1 .86.46l-1.92 6.02A1 1 0 0 0 13 10h7a1 1 0 0 1 .78 1.63l-9.9 10.2a.5.5 0 0 1-.86-.46l1.92-6.02A1 1 0 0 0 11 14z"/>',
  presentation: '<path d="M2 3h20"/><path d="M21 3v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V3"/><path d="m7 21 5-5 5 5"/>',
  'chart-line': '<path d="M3 3v16a2 2 0 0 0 2 2h16"/><path d="m19 9-5 5-4-4-3 3"/>',
};

function svg(name, cls) {
  const el = document.createElementNS(NS, 'svg');
  el.setAttribute('viewBox', '0 0 24 24');
  el.setAttribute('fill', 'none');
  el.setAttribute('stroke', 'currentColor');
  el.setAttribute('stroke-width', '2');
  el.setAttribute('stroke-linecap', 'round');
  el.setAttribute('stroke-linejoin', 'round');
  if (cls) el.setAttribute('class', cls);
  el.innerHTML = LUCIDE[name] || '';
  return el;
}

let styled = false;
function injectStyle() {
  if (styled) return; styled = true;
  const s = document.createElement('style');
  s.textContent = `
  .rob-splash-wrap { position: fixed; inset: 0; z-index: 9000; display: flex; align-items: center;
    justify-content: center; padding: 24px; background: rgba(20,23,38,.32); animation: robSplashIn .18s ease; }
  @keyframes robSplashIn { from { opacity: 0 } to { opacity: 1 } }
  .rob-splash { width: 620px; max-width: 94vw; max-height: 90vh; overflow-y: auto; box-sizing: border-box;
    background: #ffffff; border: 1px solid #e5e7ec; border-radius: 18px; box-shadow: 0 12px 44px rgba(20,23,38,.22);
    padding: 30px 34px 24px; color: #1f2430; font: 14px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif; }
  .rob-splash-title { font-family: 'Albert Sans', system-ui, -apple-system, 'Segoe UI', sans-serif; font-size: 33px; font-weight: 700; letter-spacing: -.5px; }
  .rob-splash-sub { color: #5b6472; font-size: 14px; line-height: 1.5; margin: 8px 0 22px; max-width: 46ch; }
  .rob-splash-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 16px 22px; }
  .rob-splash-cell { display: flex; gap: 11px; }
  .rob-splash-cell .ico { flex: none; width: 30px; height: 30px; border-radius: 9px; display: grid; place-items: center;
    background: #f4f5f7; color: #6d28d9; border: 1px solid #eceef2; }
  .rob-splash-cell.hi .ico { background: #f5f3ff; color: #6d28d9; border-color: #e6ddfd; }
  .rob-splash-cell .ico svg { width: 17px; height: 17px; }
  .rob-splash-cell b { display: block; font-size: 13px; color: #1f2430; margin-bottom: 1px; }
  .rob-splash-cell span { font-size: 12.5px; color: #5b6472; line-height: 1.45; }
  /* Bold inside the description must stay inline — the block rule above is for the label only. */
  .rob-splash-cell span b { display: inline; font-size: inherit; color: #1f2430; margin: 0; }
  .rob-splash-cell b .tag { font: 700 9.5px/1 system-ui; letter-spacing: .04em; text-transform: uppercase;
    color: #6d28d9; background: #f5f3ff; border: 1px solid #e6ddfd; border-radius: 5px; padding: 2px 5px; margin-left: 6px; vertical-align: 1px; }
  .rob-splash-foot { display: flex; align-items: center; gap: 12px; margin-top: 24px; }
  .rob-splash-owner { font-size: 12px; color: #5b6472; display: inline-flex; align-items: center; gap: 6px; margin-right: auto; }
  .rob-splash-owner button { font: 600 12px inherit; color: #6d28d9; background: none; border: 0; cursor: pointer; padding: 0; text-decoration: underline; }
  .rob-splash-owner .st { color: #15803d; text-decoration: none; }
  .rob-splash-btn { font: 600 14px system-ui; padding: 10px 22px; border-radius: 10px; cursor: pointer; border: 1px solid #e5e7ec; background: #fff; color: #1f2430; }
  .rob-splash-btn:hover { background: #f4f5f7; }
  .rob-splash-btn.primary { background: #7c3aed; border-color: #7c3aed; color: #fff; margin-left: auto; }
  .rob-splash-btn.primary:hover { background: #6d28d9; }
  .rob-splash-owner + .rob-splash-btn.primary { margin-left: 0; }
  @media (max-width: 640px) { .rob-splash-grid { grid-template-columns: 1fr; } .rob-splash-title { font-size: 27px; } }`;
  document.head.appendChild(s);
}

export function mountSplash(opts) {
  injectStyle();
  const wrap = document.createElement('div');
  wrap.className = 'rob-splash-wrap';
  const card = document.createElement('div');
  card.className = 'rob-splash';
  wrap.appendChild(card);

  const h = document.createElement('div'); h.className = 'rob-splash-title'; h.textContent = opts.title || '';
  const sub = document.createElement('div'); sub.className = 'rob-splash-sub'; sub.textContent = opts.subtitle || '';
  card.append(h, sub);

  const grid = document.createElement('div'); grid.className = 'rob-splash-grid';
  for (const c of (opts.cells || [])) {
    const cell = document.createElement('div'); cell.className = 'rob-splash-cell' + (c.hi ? ' hi' : '');
    const ico = document.createElement('div'); ico.className = 'ico'; ico.appendChild(svg(c.icon));
    const txt = document.createElement('div');
    const b = document.createElement('b'); b.innerHTML = c.label + (c.tag ? ` <span class="tag">${c.tag}</span>` : '');
    const sp = document.createElement('span'); sp.innerHTML = c.html || '';
    txt.append(b, sp); cell.append(ico, txt); grid.appendChild(cell);
  }
  card.appendChild(grid);

  const foot = document.createElement('div'); foot.className = 'rob-splash-foot';

  // Owner-only: set / update / clear the Quick start demo.
  if (opts.owner) {
    const own = document.createElement('div'); own.className = 'rob-splash-owner';
    const render = () => {
      own.innerHTML = '';
      const lbl = document.createElement('span');
      lbl.className = 'st';
      const set = document.createElement('button');
      if (opts.owner.isSet) { lbl.textContent = 'Quick start demo set'; const clr = document.createElement('button'); clr.textContent = 'Remove'; clr.onclick = async () => { await opts.owner.onClear?.(); opts.owner.isSet = false; render(); }; set.textContent = 'Update'; own.append(lbl, document.createTextNode(' · '), set, document.createTextNode(' '), clr); }
      else { set.textContent = 'Set this as the Quick start demo'; own.append(set); }
      set.onclick = async () => { await opts.owner.onSet?.(); opts.owner.isSet = true; render(); };
    };
    render();
    foot.appendChild(own);
  }

  if (opts.quickStart) {
    const qs = document.createElement('button'); qs.className = 'rob-splash-btn'; qs.textContent = 'Quick start';
    qs.onclick = () => { close(); opts.quickStart(); };
    foot.appendChild(qs);
  }
  const go = document.createElement('button'); go.className = 'rob-splash-btn primary'; go.textContent = 'Start creating';
  go.onclick = () => { close(); opts.onStart?.(); };
  foot.appendChild(go);
  card.appendChild(foot);

  wrap.addEventListener('click', (e) => { if (e.target === wrap) { close(); opts.onStart?.(); } });
  const onKey = (e) => { if (e.key === 'Escape') { close(); opts.onStart?.(); } };
  document.addEventListener('keydown', onKey);
  function close() { document.removeEventListener('keydown', onKey); wrap.remove(); }

  document.body.appendChild(wrap);
  return { close };
}

/**
 * Approved feature copy for the creative apps. Artist-facing: studio-grade but
 * free, AI-native, realtime collab — never plumbing terms. Each app spreads its
 * preset and adds `onStart` (+ optional `quickStart` / `owner`).
 */
export const SPLASHES = {
  'vector-editor': {
    title: 'Vector Design',
    subtitle: 'Studio-grade vector design: free, AI-native, and built for realtime collaboration.',
    cells: [
      { icon: 'pen-tool', label: 'Draw', html: 'Pen, shapes, text and booleans on an infinite canvas; every path stays fully editable.' },
      { icon: 'bot', label: 'Driven by AI', hi: true, html: '<b>Claude, Codex, Antigravity or Robutler</b> draw, restyle and lay out whole scenes with you.' },
      { icon: 'presentation', label: 'Slides', tag: 'New', hi: true, html: 'AI-assisted decks at lightspeed: frames become slides, agents design the variants, you present.' },
      { icon: 'zap', label: 'Motion', tag: 'New', hi: true, html: 'Model your UX: hover, press, drag, scroll and events. Motion plays in every shared link.' },
      { icon: 'chart-line', label: 'Analytics', tag: 'New', html: 'Share a public viewer link and watch views, dwell and drop-off per slide.' },
      { icon: 'git-fork', label: 'Remix it', html: 'Fork the app itself, make it better, and share your version back.' },
    ],
  },
  'video-editor': {
    title: 'Video Studio',
    subtitle: 'A studio-grade video editor in your browser: free, AI-native, realtime collaboration.',
    cells: [
      { icon: 'film', label: 'Timeline', html: 'Multi-track clips you trim, split and reorder against a live preview.' },
      { icon: 'layers', label: 'Composite & effect', html: 'Layers, keyframes, filters, color and transitions, all non-destructive.' },
      { icon: 'download', label: 'On-device export', html: 'Print-grade MP4 rendered right on your machine. No upload, no render farm.' },
      { icon: 'bot', label: 'Driven by AI', tag: 'New', hi: true, html: '<b>Claude, Codex or Antigravity</b> cut, arrange and grade the whole edit alongside you.' },
      { icon: 'users', label: 'Edit together', html: 'Realtime multiplayer; record your screen straight onto the timeline.' },
      { icon: 'git-fork', label: 'Remix it', hi: true, html: 'Fork the editor, add your feature, and share your version back.' },
    ],
  },
  'whiteboard-video': {
    title: 'Whiteboard',
    subtitle: 'An infinite whiteboard with a live video huddle: free, AI-native, realtime collaboration.',
    cells: [
      { icon: 'pencil', label: 'Sketch', html: 'Sticky notes, shapes, text and ink on an endless canvas.' },
      { icon: 'workflow', label: 'Diagram', html: 'Smart connectors snap between objects and follow as you move them.' },
      { icon: 'video', label: 'Huddle', html: 'A real video call on the board: camera, voice and screen-share.' },
      { icon: 'bot', label: 'Driven by AI', tag: 'New', hi: true, html: '<b>Claude, Codex or Antigravity</b> populate, diagram and rearrange the board with you.' },
      { icon: 'users', label: 'Think together', html: 'Realtime multiplayer: live cursors, presence, zero conflicts.' },
      { icon: 'git-fork', label: 'Remix it', hi: true, html: 'Fork the board app, make it better, and share your version back.' },
    ],
  },
};

/** localStorage-backed "show once per browser" gate (fallback when the app has no per-doc flag). */
export function firstRun(key) {
  try { const k = 'rob-splash-seen:' + key; if (localStorage.getItem(k)) return false; localStorage.setItem(k, '1'); return true; } catch (_e) { return true; }
}
