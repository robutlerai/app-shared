/**
 * Slash command menu — '/' at the start of an empty block (or anywhere)
 * opens an insert palette driven by @tiptap/suggestion. Rendering is a plain
 * DOM popup (no React: the suggestion lifecycle is imperative and the popup
 * is ephemeral — this keeps it free of render-cycle races).
 *
 * ':::' at the start of a line opens the SAME popup over the document's named
 * blocks — abstract, dedication, cover images, margin note — so a writer types
 * `:::abs` instead of hunting through a menu that would otherwise have to list
 * every block every template declares. The names come from the resolved
 * format, so a template that declares its own blocks autocompletes them too.
 */
import { Extension } from '@tiptap/core';
import Suggestion from '@tiptap/suggestion';
import { PluginKey } from 'prosemirror-state';
import { scrollNearestIn } from './ui.js';

export const ITEMS = [
  { k: 'h1', label: 'Heading 1', hint: '# ', run: (ch) => ch.setHeading({ level: 1 }) },
  { k: 'h2', label: 'Heading 2', hint: '## ', run: (ch) => ch.setHeading({ level: 2 }) },
  { k: 'h3', label: 'Heading 3', hint: '### ', run: (ch) => ch.setHeading({ level: 3 }) },
  { k: 'text', label: 'Text', hint: 'plain paragraph', run: (ch) => ch.setParagraph() },
  { k: 'bullet', label: 'Bullet list', hint: '- item', run: (ch) => ch.toggleBulletList() },
  { k: 'numbered', label: 'Numbered list', hint: '1. item', run: (ch) => ch.toggleOrderedList() },
  { k: 'task', label: 'Task list', hint: '- [ ] todo', run: (ch) => ch.toggleTaskList() },
  { k: 'quote', label: 'Quote', hint: '> quote', run: (ch) => ch.toggleBlockquote() },
  { k: 'code', label: 'Code block', hint: '``` fenced', run: (ch) => ch.toggleCodeBlock() },
  { k: 'table', label: 'Table', hint: '3×3 with header', run: (ch) => ch.insertTable({ rows: 3, cols: 3, withHeaderRow: true }) },
  { k: 'pagebreak', label: 'Page break', hint: 'new sheet in the typeset paper', run: (ch) => ch.insertContent({ type: 'pageBreak' }) },
  { k: 'divider', label: 'Divider', hint: '---', run: (ch) => ch.setHorizontalRule() },
  { k: 'math', label: 'Equation', hint: 'LaTeX block', run: (ch) => ch.insertBlockMath({ latex: 'a^2 + b^2 = c^2' }) },
  { k: 'image', label: 'Image / figure…', hint: '![alt](src)', run: (ch, editor) => {
    import('./toolbar.js').then((t) => {
      let anchor;
      try { const c = editor.view.coordsAtPos(editor.state.selection.from); anchor = { left: c.left, bottom: c.bottom, top: c.top }; } catch (_) {}
      t.figureFlow(editor, anchor);
    });
    return null; // flow inserts asynchronously
  } },
];

export function createSlashMenu({ extraItems, blockItems } = {}) {
  let popup = null, selected = 0, current = [];

  // A listbox the caret drives WITHOUT taking focus — the one shape a screen
  // reader cannot infer. Focus stays in the editor, so the editor owns
  // aria-activedescendant and the rows carry the ids it points at.
  let host = null;
  const unbindHost = () => {
    if (!host) return;
    for (const a of ['aria-activedescendant', 'aria-expanded', 'aria-controls']) host.removeAttribute(a);
    host = null;
  };
  const close = () => { unbindHost(); if (popup) { popup.remove(); popup = null; } };
  const announce = () => {
    const row = popup && popup.querySelector('.slash-row.sel');
    if (host && row) host.setAttribute('aria-activedescendant', row.id);
    else if (host) host.removeAttribute('aria-activedescendant');
  };
  const render = (items, clientRect, command, editorDom) => {
    current = items;
    if (!popup) {
      popup = document.createElement('div');
      popup.className = 'slash-pop';
      popup.id = 'slash-pop';
      popup.setAttribute('role', 'listbox');
      popup.setAttribute('aria-label', 'Insert');
      document.body.appendChild(popup);
    }
    if (editorDom && host !== editorDom) {
      unbindHost();
      host = editorDom;
      host.setAttribute('aria-expanded', 'true');
      host.setAttribute('aria-controls', 'slash-pop');
    }
    selected = Math.min(selected, Math.max(0, items.length - 1));
    popup.innerHTML = items.length
      ? items.map((it, i) => `<button class="slash-row${i === selected ? ' sel' : ''}" role="option" id="slash-row-${i}" aria-selected="${i === selected}" data-i="${i}">
          <span class="slash-label">${it.label}</span><span class="slash-hint">${it.hint}</span>
        </button>`).join('')
      : '<div class="slash-empty" role="status">No matches</div>';
    popup.querySelectorAll('.slash-row').forEach((b) => {
      b.addEventListener('mousedown', (e) => { e.preventDefault(); command(items[parseInt(b.dataset.i, 10)]); });
    });
    announce();
    const r = clientRect && clientRect();
    if (r) {
      popup.style.left = Math.min(r.left, window.innerWidth - 250) + 'px';
      popup.style.top = Math.min(r.bottom + 6, window.innerHeight - Math.min(items.length * 38 + 12, 320)) + 'px';
    }
    scrollNearestIn(popup, popup.querySelector('.slash-row.sel'));
  };

  return Extension.create({
    name: 'slashMenu',
    addProseMirrorPlugins() {
      const editor = this.editor;
      // EVERY Suggestion needs its own key: @tiptap/suggestion defaults them all
      // to `suggestion$`, and a second one with the same key throws
      // "Adding different instances of a keyed plugin" — which kills the whole
      // editor at construction, not just the menu (found live).
      const suggest = (char, source, startOfLine, key) => Suggestion({
        editor,
        char,
        startOfLine,
        pluginKey: new PluginKey(key),
        command: ({ editor: ed, range, props }) => {
          // delete the typed query FIRST — async flows (figure/cite popovers)
          // return null and never run the passed chain
          ed.chain().focus().deleteRange(range).run();
          const res = props.run(ed.chain().focus(), ed);
          if (res) res.run();
          close();
        },
        items: ({ query }) => {
          const all = source() || [];
          const q = (query || '').toLowerCase();
          return all.filter((it) => !q || it.label.toLowerCase().includes(q) || it.k.includes(q)).slice(0, 12);
        },
        render: () => ({
          onStart: ({ items, clientRect, command }) => { selected = 0; render(items, clientRect, command, editor.view && editor.view.dom); },
          onUpdate: ({ items, clientRect, command }) => render(items, clientRect, command, editor.view && editor.view.dom),
          onKeyDown: ({ event }) => {
            if (!popup) return false;
            if (event.key === 'Escape') { close(); return true; }
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              const d = event.key === 'ArrowDown' ? 1 : -1;
              selected = (selected + d + current.length) % Math.max(1, current.length);
              popup.querySelectorAll('.slash-row').forEach((b, i) => {
                b.classList.toggle('sel', i === selected);
                b.setAttribute('aria-selected', String(i === selected));
              });
              scrollNearestIn(popup, popup.querySelector('.slash-row.sel'));
              announce();
              return true;
            }
            if (event.key === 'Enter') { const row = popup.querySelector(`.slash-row[data-i="${selected}"]`); if (row) row.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true })); return true; }
            return false;
          },
          onExit: close,
        }),
      });
      const plugins = [suggest('/', () => [...ITEMS, ...((extraItems && extraItems()) || [])], false, 'docsSlash')];
      // named blocks live behind their own trigger so they never crowd '/'
      if (blockItems) plugins.push(suggest(':::', blockItems, true, 'docsBlocks'));
      return plugins;
    },
  });
}
