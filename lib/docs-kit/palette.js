/**
 * Command palette (⌘K) + shortcuts help (⌘/) — one command registry feeds
 * both, composed from the slash-menu blocks plus chrome actions. The palette
 * is a DOM popup (slash.js pattern — imperative, render-race-free). ⌘K with
 * a selection ranks "Add link" first (Google-Docs muscle memory).
 */
import { ITEMS as SLASH_ITEMS } from './slash.js';

import { scrollNearestIn } from './ui.js';

const escapeHtml = (s) => String(s || '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/**
 * actions: { openPanel(k), togglePaper(), cycleTheme(), setFocus(mode),
 * toggleTypewriter(), toggleZen(), comment(), exportDialog(), link() }
 */
export function buildCommands({ editor, actions, blockItems }) {
  const out = [];
  const ed = () => editor();
  out.push({ id: 'link', label: 'Add link', group: 'Format', shortcut: null, run: () => actions.link() });
  for (const it of SLASH_ITEMS) {
    out.push({
      id: 'ins-' + it.k, label: it.label, hint: it.hint, group: 'Insert',
      run: () => { const e = ed(); if (!e) return; const res = it.run(e.chain().focus(), e); if (res) res.run(); },
    });
  }
  out.push(
    { id: 'cite', label: 'Citation', group: 'Insert', hint: '[@key]', run: () => actions.cite() },
    { id: 'footnote', label: 'Footnote', group: 'Insert', hint: '[^1]', run: () => actions.footnote() },
    { id: 'margin-note', label: 'Margin note', group: 'Insert', hint: ':::margin', run: () => actions.marginNote() },
    { id: 'comment', label: 'Comment on selection', group: 'Review', shortcut: '⌘⌥M', run: () => actions.comment() },
    { id: 'p-outline', label: 'Outline panel', group: 'View', shortcut: '⌘⇧O', run: () => actions.openPanel('outline') },
    { id: 'p-find', label: 'Find & replace', group: 'View', shortcut: '⌘F', run: () => actions.openPanel('find') },
    { id: 'p-review', label: 'Comments panel', group: 'View', shortcut: '⌘⇧M', run: () => actions.openPanel('review') },
    { id: 'p-refs', label: 'References panel', group: 'View', run: () => actions.openPanel('references') },
    { id: 'p-doc', label: 'Document setup & styles', group: 'View', run: () => actions.openPanel('document') },
    { id: 'p-history', label: 'Version history', group: 'View', run: () => actions.openPanel('history') },
    { id: 'paper', label: 'Typeset preview (paper mode)', group: 'View', run: () => actions.togglePaper() },
    { id: 'theme', label: 'Switch theme (light / dark / system)', group: 'View', run: () => actions.cycleTheme() },
    { id: 'focus-p', label: 'Focus mode: paragraph', group: 'Writing', run: () => actions.setFocus('paragraph') },
    { id: 'focus-s', label: 'Focus mode: sentence', group: 'Writing', run: () => actions.setFocus('sentence') },
    { id: 'focus-off', label: 'Focus mode: off', group: 'Writing', run: () => actions.setFocus(null) },
    { id: 'typewriter', label: 'Typewriter scrolling', group: 'Writing', run: () => actions.toggleTypewriter() },
    { id: 'zen', label: 'Zen mode (hide chrome)', group: 'Writing', shortcut: '⌘⇧.', run: () => actions.toggleZen() },
    { id: 'export', label: 'Export…', group: 'Document', run: () => actions.exportDialog() },
    { id: 'print', label: 'Print…', group: 'Document', shortcut: '⌘P', run: () => actions.print() },
    { id: 'mdsrc', label: 'Markdown source mode', group: 'Document', run: () => actions.mdSource() },
    { id: 'openlocal', label: 'Open file (.md, .docx)…', group: 'Document', run: () => actions.openLocal() },
    { id: 'newdoc', label: 'New document', group: 'Document', run: () => actions.newDoc() },
    { id: 'help', label: 'Keyboard shortcuts', group: 'Help', shortcut: '⌘/', run: () => actions.help() },
  );
  // The named blocks this template understands (Abstract, Dedication, the
  // image hooks…). Every other door lists them; the palette listed none, so a
  // keyboard-only writer had no findable way in.
  for (const b of (typeof blockItems === 'function' ? blockItems() : []) || []) {
    out.push({
      id: 'blk-' + b.k, label: b.label, hint: b.hint, group: 'Insert',
      run: () => { const e = ed(); if (!e) return; const res = b.run(e.chain().focus(), e); if (res) res.run(); },
    });
  }
  return out;
}

/* ------------------------------------------------------------- palette --- */

export function openPalette({ commands, hasSelection }) {
  document.querySelectorAll('.pal-pop').forEach((el) => el.remove());
  const pop = document.createElement('div');
  pop.className = 'pal-pop';
  pop.innerHTML = '<input class="pal-q" placeholder="Type a command…" autocomplete="off" spellcheck="false" /><div class="pal-list"></div>';
  document.body.appendChild(pop);
  const q = pop.querySelector('.pal-q');
  const list = pop.querySelector('.pal-list');
  let rows = [];
  let selected = 0;
  let closed = false;
  const close = () => { if (!closed) { closed = true; pop.remove(); document.removeEventListener('pointerdown', onDown, true); } };
  const onDown = (e) => { if (!pop.contains(e.target)) close(); };
  setTimeout(() => document.addEventListener('pointerdown', onDown, true), 20);

  const render = () => {
    const needle = q.value.trim().toLowerCase();
    rows = commands.filter((c) => !needle || c.label.toLowerCase().includes(needle) || (c.group || '').toLowerCase().includes(needle));
    // selection present → the link command first (one Enter away)
    if (hasSelection && !needle) {
      const i = rows.findIndex((c) => c.id === 'link');
      if (i > 0) rows.unshift(rows.splice(i, 1)[0]);
    }
    rows = rows.slice(0, 14);
    selected = Math.min(selected, Math.max(0, rows.length - 1));
    let lastGroup = null;
    list.innerHTML = rows.length ? rows.map((c, i) => {
      const head = c.group !== lastGroup ? `<div class="cite-sec">${escapeHtml(c.group)}</div>` : '';
      lastGroup = c.group;
      return head + `<button class="slash-row${i === selected ? ' sel' : ''}" data-i="${i}">
        <span class="slash-label">${escapeHtml(c.label)}</span>
        <span class="slash-hint">${escapeHtml(c.shortcut || c.hint || '')}</span></button>`;
    }).join('') : '<div class="slash-empty">No matching command</div>';
    list.querySelectorAll('.slash-row').forEach((b) => {
      b.addEventListener('mousedown', (e) => { e.preventDefault(); const c = rows[parseInt(b.dataset.i, 10)]; close(); c.run(); });
    });
    scrollNearestIn(list, list.querySelector('.slash-row.sel'));
  };
  q.addEventListener('input', () => { selected = 0; render(); });
  q.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Escape') close();
    else if (e.key === 'ArrowDown') { e.preventDefault(); selected = (selected + 1) % Math.max(1, rows.length); render(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); selected = (selected - 1 + rows.length) % Math.max(1, rows.length); render(); }
    else if (e.key === 'Enter') { e.preventDefault(); const c = rows[selected]; if (c) { close(); c.run(); } }
  });
  render();
  setTimeout(() => q.focus(), 10);
  return close;
}

/* ------------------------------------------------------- shortcuts help -- */

const STATIC_SHORTCUTS = [
  ['⌘B / ⌘I / ⌘U', 'Bold / italic / underline'],
  ['⌘Z / ⇧⌘Z', 'Undo / redo (yours only, per-user history)'],
  ['⌘K', 'Command palette'],
  ['/', 'Insert menu at the caret'],
  ['@', 'Cite or cross-reference'],
  ['# + space', 'Heading (## H2, ### H3)'],
  ['- + space / 1. + space', 'Bullet / numbered list'],
  ['> + space', 'Quote'],
  ['``` ', 'Code block'],
  ['⌘F', 'Find & replace'],
  ['⌘P', 'Print'],
  ['⌘⌥M', 'Comment on selection'],
  ['⌘⇧O / ⌘⇧M', 'Outline / Comments panel'],
  ['⌘⇧.', 'Zen mode'],
  ['⌘/', 'This help'],
];

export async function openShortcutsHelp() {
  const { openDialog } = await import('./ui.js');
  openDialog({
    title: 'Keyboard shortcuts', width: 460,
    render: (body) => {
      body.innerHTML = `<div class="help-grid">${STATIC_SHORTCUTS.map(([k, d]) =>
        `<div class="help-key">${escapeHtml(k)}</div><div class="help-desc">${escapeHtml(d)}</div>`).join('')}</div>`;
    },
  });
}
