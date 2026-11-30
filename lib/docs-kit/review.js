/**
 * Review panel — the suggestions half (comments come from comments.js's
 * createReviewPanelList; app.js stacks the two). Lists every pending
 * suggestion with accept/reject, plus accept-all / reject-all.
 */
import { listSuggestions, resolveSuggestion, colorFor } from './suggest.js';
import { scrollDocTo } from './ui.js';

export function createSuggestionsList({ React, html, editor }) {
  if (!editor) return null;
  const suggs = listSuggestions(editor);
  if (!suggs.length) return null;

  const jump = (s) => {
    try {
      editor.chain().focus().setTextSelection(s.pos).run();
      const dom = editor.view.domAtPos(s.pos);
      const el = dom.node.nodeType === 1 ? dom.node : dom.node.parentElement;
      scrollDocTo(el);
    } catch (_) {}
  };
  const resolveAll = (accept) => {
    for (const s of listSuggestions(editor)) resolveSuggestion(editor, s.sid, accept);
  };
  const snippet = (s) => {
    const parts = [];
    if (s.del) parts.push(html`<del key="d">${s.del.slice(0, 40)}${s.del.length > 40 ? '…' : ''}</del>`);
    if (s.ins) parts.push(html`<ins key="i">${s.ins.slice(0, 40)}${s.ins.length > 40 ? '…' : ''}</ins>`);
    return parts;
  };

  return html`
    <div class="dsp-sec">Suggestions (${suggs.length})</div>
    <div class="find-row">
      <button class="ui-btn" onClick=${() => resolveAll(true)}>Accept all</button>
      <button class="ui-btn" onClick=${() => resolveAll(false)}>Reject all</button>
    </div>
    ${suggs.map((s) => html`<div key=${s.sid} class="sg-row">
      <span class="sugg-dot" style=${{ background: colorFor(s.uid) }}></span>
      <button class="sg-main" onClick=${() => jump(s)}>
        <span class="rev-who">${s.name || 'Someone'}</span>
        <span class="sg-snippet">${snippet(s)}</span>
      </button>
      <button class="cmt-act" title="Reject" onClick=${() => resolveSuggestion(editor, s.sid, false)}>✕</button>
      <button class="cmt-act sg-accept" title="Accept" onClick=${() => resolveSuggestion(editor, s.sid, true)}>✓</button>
    </div>`)}
    <div class="dsp-sec">Comments</div>`;
}
