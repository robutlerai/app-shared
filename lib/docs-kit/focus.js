/**
 * Writing modes — iA-Writer-informed, all chrome-local (never in the doc):
 *
 *   focus      dim everything but the active paragraph or sentence
 *              (decoration-only; zero CRDT impact)
 *   typewriter keep the caret vertically anchored at ~45% of the scroller
 *              (a SEPARATE toggle — iA ships them separately for a reason)
 *   zen        hide all chrome (CSS via [data-zen]; Esc / ⌘⇧. exits)
 *
 * Preferences persist per user in localStorage('docs:modes').
 */
import { Extension } from '@tiptap/core';
import { Plugin, PluginKey } from 'prosemirror-state';
import { Decoration, DecorationSet } from 'prosemirror-view';

const focusKey = new PluginKey('docsFocusMode');

export function readModes() {
  try {
    const m = JSON.parse(localStorage.getItem('docs:modes') || '{}');
    return { focus: m.focus === 'paragraph' || m.focus === 'sentence' ? m.focus : null, typewriter: !!m.typewriter };
  } catch (_) { return { focus: null, typewriter: false }; }
}
export function saveModes(modes) {
  try { localStorage.setItem('docs:modes', JSON.stringify({ focus: modes.focus, typewriter: modes.typewriter })); } catch (_) {}
}

/** Sentence range around `offset` in `text` (start/end offsets). */
export function sentenceRange(text, offset) {
  const ends = /[.!?…]["')\]]*\s/g;
  let start = 0;
  let m;
  while ((m = ends.exec(text))) {
    const boundary = m.index + m[0].length;
    if (boundary > offset) return { start, end: boundary };
    start = boundary;
  }
  return { start, end: text.length };
}

/** Decoration plugin: everything OUTSIDE the active unit gets .focus-dim. */
export function createFocusExtension({ getMode }) {
  return Extension.create({
    name: 'docsFocusMode',
    addProseMirrorPlugins() {
      const build = (state) => {
        const mode = getMode();
        if (!mode) return DecorationSet.empty;
        const { $from, empty } = state.selection;
        if (!empty) return DecorationSet.empty; // selections need full contrast
        const decos = [];
        let blockStart = null, blockEnd = null;
        try {
          if ($from.parent.isTextblock) { blockStart = $from.start(); blockEnd = $from.end(); }
        } catch (_) {}
        state.doc.descendants((node, pos) => {
          if (!node.isTextblock) return true; // descend containers, dim at textblock level
          const inside = blockStart != null && pos + 1 === blockStart;
          if (!inside) decos.push(Decoration.node(pos, pos + node.nodeSize, { class: 'focus-dim' }));
          else if (mode === 'sentence') {
            const text = node.textContent;
            const { start, end } = sentenceRange(text, $from.parentOffset);
            if (start > 0) decos.push(Decoration.inline(blockStart, blockStart + start, { class: 'focus-dim' }));
            if (end < text.length) decos.push(Decoration.inline(blockStart + end, blockStart + text.length, { class: 'focus-dim' }));
          }
          return false;
        });
        return DecorationSet.create(state.doc, decos);
      };
      return [
        new Plugin({
          key: focusKey,
          state: {
            init: (_, state) => build(state),
            apply: (tr, old, _oldState, newState) =>
              (tr.docChanged || tr.selectionSet || tr.getMeta(focusKey) ? build(newState) : old),
          },
          props: { decorations(state) { return focusKey.getState(state); } },
        }),
      ];
    },
  });
}

/** Re-evaluate the focus decorations after a mode change. */
export function pokeFocus(editor) {
  if (!editor) return;
  try { editor.view.dispatch(editor.state.tr.setMeta(focusKey, true)); } catch (_) {}
}

/** Typewriter scrolling: caret stays at ~45% of the scroller height. */
export function createTypewriter(editor, getScroller, getEnabled) {
  let raf = null;
  const center = () => {
    if (!getEnabled()) return;
    const scroller = getScroller();
    if (!scroller) return;
    if (raf) cancelAnimationFrame(raf);
    raf = requestAnimationFrame(() => {
      raf = null;
      try {
        const head = editor.state.selection.head;
        const coords = editor.view.coordsAtPos(head);
        const rect = scroller.getBoundingClientRect();
        const target = rect.top + rect.height * 0.45;
        const delta = coords.top - target;
        if (Math.abs(delta) > 4) scroller.scrollTop += delta;
      } catch (_) {}
    });
  };
  editor.on('selectionUpdate', center);
  editor.on('update', center);
  return () => { editor.off('selectionUpdate', center); editor.off('update', center); if (raf) cancelAnimationFrame(raf); };
}
