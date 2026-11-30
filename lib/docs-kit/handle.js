/**
 * Block drag handle — the Notion six-dot grip: drag to reorder, click for
 * block actions (Turn into / Duplicate / Delete). Built on the official
 * @tiptap/extension-drag-handle (MIT in v3; node-range + floating-ui ride
 * the import map). If the extension ever misbehaves on esm.sh, swap this
 * module for a custom decoration handle behind the same export.
 */
import DragHandle from '@tiptap/extension-drag-handle';

const GRIP = '<svg viewBox="0 0 10 16" width="10" height="16" fill="currentColor"><circle cx="2.5" cy="2.5" r="1.4"/><circle cx="7.5" cy="2.5" r="1.4"/><circle cx="2.5" cy="8" r="1.4"/><circle cx="7.5" cy="8" r="1.4"/><circle cx="2.5" cy="13.5" r="1.4"/><circle cx="7.5" cy="13.5" r="1.4"/></svg>';

export function createDragHandle() {
  let current = { node: null, pos: -1, editor: null };

  const el = document.createElement('button');
  el.type = 'button';
  el.className = 'drag-handle';
  el.title = 'Drag to move · click for actions';
  el.innerHTML = GRIP;

  // "Turn into …" only applies to text-ish blocks — figures/tables/equations
  // are atoms, so their menu drops it and shows type-specific options instead.
  const TURNABLE = new Set(['paragraph', 'heading', 'bulletList', 'orderedList', 'taskList', 'blockquote', 'codeBlock']);
  const TITLE = { docFigure: 'Figure', blockMath: 'Equation', tableCaption: 'Table caption', table: 'Table' };

  el.addEventListener('click', async (e) => {
    e.preventDefault();
    e.stopPropagation();
    const { editor, node, pos } = current;
    if (!editor || !node || pos < 0) return;
    const name = node.type.name;
    const { menuPopover } = await import('./ui.js');

    const items = [];
    if (name === 'docFigure') items.push({ label: 'Figure options…', value: 'opts' });
    else if (name === 'blockMath') items.push({ label: 'Edit equation…', value: 'opts' });
    else if (name === 'table' || name === 'tableCaption') items.push({ label: 'Table options…', value: 'opts' });
    if (TURNABLE.has(name)) {
      if (items.length) items.push('-');
      items.push(
        { label: 'Text', value: 'p' },
        { label: 'Heading 1', value: 'h1' }, { label: 'Heading 2', value: 'h2' }, { label: 'Heading 3', value: 'h3' },
        { label: 'Bullet list', value: 'ul' }, { label: 'Numbered list', value: 'ol' },
        { label: 'Quote', value: 'quote' }, { label: 'Code block', value: 'code' },
      );
    }
    if (items.length) items.push('-');
    items.push({ label: 'Duplicate', value: 'dup' }, { label: 'Delete', value: 'del' });

    const v = await menuPopover({ anchor: el, title: TITLE[name] || 'Block', items });
    if (!v) return;
    if (v === 'opts') {
      const m = await import('./academic.js');
      if (name === 'blockMath') { const mm = await import('./math.js'); mm.openMathPopover({ editor, node, pos, anchor: el }); }
      else if (name === 'docFigure') m.openFigureOptions({ editor, getPos: () => pos, anchor: el, exchange: window.__docsExchange });
      else {
        const tablePos = name === 'table' ? pos : m.tablePosForCaption(editor, pos);
        if (tablePos != null) m.openTableOptions({ editor, tablePos, anchor: el });
      }
      return;
    }
    if (v === 'del') {
      if (name === 'table') { const m = await import('./academic.js'); m.deleteTableAt(editor, pos); return; }
      editor.view.dispatch(editor.state.tr.delete(pos, pos + node.nodeSize));
      editor.commands.focus();
      return;
    }
    if (v === 'dup') {
      editor.view.dispatch(editor.state.tr.insert(pos + node.nodeSize, node));
      editor.commands.focus();
      return;
    }
    const ch = editor.chain().focus().setTextSelection(Math.min(pos + 1, editor.state.doc.content.size));
    const turn = { p: () => ch.setParagraph(),
       h1: () => ch.toggleHeading({ level: 1 }), h2: () => ch.toggleHeading({ level: 2 }), h3: () => ch.toggleHeading({ level: 3 }),
       ul: () => ch.toggleBulletList(), ol: () => ch.toggleOrderedList(),
       quote: () => ch.toggleBlockquote(), code: () => ch.toggleCodeBlock() }[v];
    if (turn) turn().run();
  });

  return DragHandle.configure({
    render: () => el,
    onNodeChange: ({ node, pos, editor }) => { current = { node, pos, editor }; },
  });
}
