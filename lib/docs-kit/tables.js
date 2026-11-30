/**
 * Object bar — ONE floating toolbar for every block object (tables, figures,
 * equations), pinned to the object's top-right corner (GitLab-style). Same
 * look + placement for all three; comment is always first. Pure render helper
 * like the bubble menu; the App re-renders it per transaction.
 *
 *   table     → 💬 · +row · −row · +col · −col · ✎ options
 *   figure    → 💬 · ✎ options
 *   equation  → 💬 · ✎ options
 */
import { currentTablePos, openFigureOptions, openTableOptions, openDesignOptions } from './academic.js';

const I = {
  // a two-cell grid; ADD shows a + in the new line, DELETE inverts (fills) the
  // line being removed — so add vs delete reads at a glance
  rowAdd: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 12h18"/><path d="M12 14.5v3"/><path d="M10.5 16h3"/>',
  rowDel: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 12h18v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" fill="currentColor" stroke="none"/>',
  colAdd: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M12 4v16"/><path d="M16.5 10.5v3"/><path d="M15 12h3"/>',
  colDel: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M12 4h7a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-7z" fill="currentColor" stroke="none"/>',
  edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/>',
  comment: '<path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/>',
  source: '<path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
  refresh: '<path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/>',
  freeze: '<path d="M12 2v20M2 12h20M5 5l14 14M19 5 5 19"/>',
};

export function createObjectBar({ html, editor, canvasEl, onComment }) {
  if (!editor || !canvasEl) return null;
  const sel = editor.state.selection;

  // What object is in play, and where is its DOM box?
  // NodeSelection wins first: a selected atom (design element, figure, math, a node-selected table) is an explicit
  // pick. `editor.isActive('table')` reports true even when a designTable atom is node-selected (its resolved
  // boundary sits against a neighbouring native table), so testing it first mislabels design tables as plain tables.
  let kind = null, objPos = null, objNode = null;
  if (sel.node) {
    const n = sel.node.type.name;
    if (n === 'designFigure' || n === 'designTable' || n === 'designRef') kind = 'design'; // EDA design elements get the SAME bar
    else if (n === 'table') kind = 'table';
    else if (n === 'docFigure') kind = 'figure';
    else if (n === 'blockMath') kind = 'equation';
    if (kind) { objPos = sel.from; objNode = sel.node; }
  }
  if (!kind && editor.isActive('table')) {
    objPos = currentTablePos(editor);
    if (objPos != null) { kind = 'table'; objNode = editor.state.doc.nodeAt(objPos); }
  }
  if (!kind || objPos == null) return null;

  let rect;
  try {
    const dom = editor.view.nodeDOM(objPos);
    if (!dom || !dom.getBoundingClientRect) return null;
    rect = dom.getBoundingClientRect();
  } catch (_) { return null; }
  const objDom = editor.view.nodeDOM(objPos); // anchor for the options dialog
  const cr = canvasEl.getBoundingClientRect();
  const x = rect.right - cr.left;
  const y = rect.top - cr.top;

  const Icon = (k) => html`<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor"
    stroke-width="2" stroke-linecap="round" stroke-linejoin="round" dangerouslySetInnerHTML=${{ __html: I[k] }} />`;
  const ch = () => editor.chain().focus();
  // Act on MOUSEDOWN, not click: the bar re-renders on every editor transaction, so the human gap between a real
  // mousedown and mouseup can swap the button out from under the click and the handler is silently lost (this is
  // why "options wouldn't open" while a synthetic click worked). preventDefault keeps the selection/focus.
  const B = (k, title, on) => html`<button class="bm-btn" title=${title}
    onMouseDown=${(e) => { e.preventDefault(); on(e); }}>${Icon(k)}</button>`;

  // comment always targets the whole object (select it first, then open draft)
  const comment = () => { editor.chain().setNodeSelection(objPos).run(); onComment && onComment(); };
  const commentBtn = onComment ? B('comment', 'Comment (⌘⌥M)', comment) : null;

  const openOpts = async (e) => {
    e.preventDefault();
    if (kind === 'figure') openFigureOptions({ editor, getPos: () => objPos, anchor: objDom, exchange: window.__docsExchange });
    else if (kind === 'table') openTableOptions({ editor, tablePos: objPos, anchor: objDom });
    else if (kind === 'design') openDesignOptions({ editor, getPos: () => objPos, anchor: objDom });
    else { const m = await import('./math.js'); m.openMathPopover({ editor, node: objNode, pos: objPos, anchor: objDom }); }
  };
  const optsBtn = B('edit', (kind === 'equation' ? 'Equation' : kind === 'figure' ? 'Figure' : kind === 'design' ? 'Design element' : 'Table') + ' options', openOpts);

  if (kind === 'table') {
    return html`<div class="object-bar" style=${{ left: x + 'px', top: y + 'px' }}>
      ${commentBtn}
      <span class="ob-sep"></span>
      ${B('rowAdd', 'Add row below', () => ch().addRowAfter().run())}
      ${B('rowDel', 'Delete row', () => ch().deleteRow().run())}
      ${B('colAdd', 'Add column right', () => ch().addColumnAfter().run())}
      ${B('colDel', 'Delete column', () => ch().deleteColumn().run())}
      <span class="ob-sep"></span>
      ${optsBtn}
    </div>`;
  }
  // Design element → live/frozen + refresh + go-to-source, only on selection (the persistent in-doc tag is gone).
  let designBtns = null;
  if (kind === 'design' && objNode) {
    const a = objNode.attrs, nm = objNode.type.name;
    const id = nm === 'designFigure' ? ('view:' + a.kind) : nm === 'designTable' ? ('table:' + a.name) : (/^req:/.test(a.key || '') ? a.key : ('metric:' + a.key));
    const act = (action) => { try { window.__eda && window.__eda._designElAction && window.__eda._designElAction(editor, objPos, action); } catch (_) {} };
    designBtns = html`${B('source', 'Go to the live design', (e) => { e.preventDefault(); try { window.__eda && window.__eda.entityNavigate && window.__eda.entityNavigate(id); } catch (_) {} })}
      ${B('refresh', 'Refresh from the design', (e) => { e.preventDefault(); act('refresh'); })}
      ${B('freeze', a.mode === 'frozen' ? 'Frozen snapshot — click to make live' : 'Live — click to freeze a snapshot', (e) => { e.preventDefault(); act('togglefreeze'); })}`;
  }
  return html`<div class=${'object-bar' + (kind === 'design' ? ' design-obar' : '')} style=${{ left: x + 'px', top: y + 'px' }}>
    ${commentBtn}
    ${designBtns ? html`<span class="ob-sep"></span>${designBtns}` : null}
    <span class="ob-sep"></span>
    ${optsBtn}
  </div>`;
}
