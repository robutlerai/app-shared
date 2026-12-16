/**
 * The look of the agent parts: steps lines, the approval line, the blocks of an agent's answer.
 *
 * WHY ITS OWN SHEET. The discussion part has a size budget and is loaded when a conversation opens; the agent part
 * is loaded only when an agent's message is first drawn. A thread without an agent never pays for these rules. The
 * app puts the sheet in with `putAgentCss(document)` (or writes `agentCss` into a sheet of its own), beside
 * `putCss`; importing this file does nothing.
 *
 * Same rules as css.js: every colour and size comes from the closed token list there, no colour is written into a
 * rule, class names start with `rc-`, and a text somebody else wrote is isolated against direction overrides.
 * The steps are muted and set in by a thin rule, a check before each; the table has a muted head, thin rules
 * between rows and its first column in bold; the action is ONE button in the soft accent.
 */
import { putSheet } from './dom.js';

export const agentCss = `
.rc-steps{gap:2px;color:var(--rc-muted)}
.rc .rc-steps-sum{display:flex;align-items:flex-start;gap:6px;padding:2px 0;color:var(--rc-muted);text-align:start;min-width:0}
.rc .rc-steps-sum:hover{color:var(--rc-fg)}
.rc-steps-sum>.rc-i,.rc-step-line>.rc-i,.rc-step-open>.rc-i{margin-top:.15em}
.rc-steps-list{list-style:none;margin:2px 0 4px 6px;padding:0 0 0 12px;border-inline-start:1px solid var(--rc-border);display:flex;flex-direction:column;gap:2px}
.rc-steps-list .rc-steps-list{margin:2px 0 2px 6px}
.rc-step-line{display:flex;align-items:flex-start;flex-wrap:wrap;gap:4px 8px;min-height:22px;padding:1px 0}
.rc-step-words{flex:1 1 8em;min-width:0;overflow-wrap:anywhere;unicode-bidi:isolate}
.rc .rc-step-open{display:flex;align-items:flex-start;gap:8px;flex:1 1 8em;min-width:0;text-align:start}
.rc .rc-step-open:hover{color:var(--rc-fg)}
.rc-step-note{flex:none;font-size:var(--rc-size-small);color:var(--rc-muted);white-space:nowrap;font-variant-numeric:tabular-nums}
.rc-step[data-state="running"]>.rc-step-line{color:var(--rc-fg)}
.rc-step[data-state="failed"]>.rc-step-line{color:var(--rc-danger)}
.rc-step[data-state="waiting"]>.rc-step-line{color:var(--rc-warn)}
.rc-step[data-state="running"]>.rc-step-line>.rc-i,.rc-step[data-state="running"]>.rc-step-line>.rc-step-open>.rc-i{animation:rc-turn 1.1s linear infinite}
@keyframes rc-turn{to{transform:rotate(360deg)}}
@media (prefers-reduced-motion:reduce){.rc-step .rc-i{animation:none!important}}
.rc-step-detail{display:flex;flex-direction:column;gap:2px;margin:2px 0 6px 26px}
.rc-step-detail .rc-line{padding:2px 0 0}
.rc-step-detail pre,.rc-b-code{margin:0;padding:6px 8px;border:1px solid var(--rc-border);border-radius:var(--rc-radius);background:var(--rc-card);color:var(--rc-fg);font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:var(--rc-size-small);line-height:var(--rc-line);white-space:pre-wrap;overflow-wrap:anywhere;max-height:16em;overflow:auto;unicode-bidi:isolate}
.rc-step-answer{margin:2px 0 6px 26px;color:var(--rc-fg);font-size:var(--rc-size);line-height:var(--rc-line);min-width:0}
.rc-step-body{margin:2px 0 6px 26px;min-width:0;color:var(--rc-fg);font-size:var(--rc-size-small);line-height:var(--rc-line);unicode-bidi:isolate}
.rc-step-body:empty{display:none}
.rc .rc-step-body button,.rc .rc-step-body button:disabled{all:revert-layer}
.rc-approval{gap:6px;align-items:flex-start;padding:4px 0}
.rc .rc-act{min-height:30px;padding:0 12px;font-size:var(--rc-size);max-width:100%;white-space:normal;text-align:start}
.rc-approval .rc-line{padding:0;overflow-wrap:anywhere;unicode-bidi:isolate}
.rc-approval[data-state="approved"] .rc-line{color:var(--rc-ok)}
.rc-approval[data-state="declined"] .rc-line{color:var(--rc-danger)}
.rc-b-p,.rc-b-h{margin:0;white-space:pre-wrap;overflow-wrap:anywhere;unicode-bidi:isolate;color:var(--rc-fg);font-size:inherit;line-height:inherit}
.rc-b-h{font-weight:600}
.rc-b-p+*,.rc-b-h+*,.rc-b-list+*,.rc-b-scroll+*,.rc-b-code+*{margin-top:6px}
.rc-b-list{margin:0;padding-inline-start:1.4em;color:var(--rc-fg)}
.rc-b-list li{overflow-wrap:anywhere;unicode-bidi:isolate}
.rc-b-scroll{max-width:100%;overflow-x:auto}
.rc-b-table{border-collapse:collapse;width:100%;color:var(--rc-fg);font-size:inherit}
.rc-b-table th,.rc-b-table td{padding:5px 12px 5px 0;text-align:start;vertical-align:top;border-bottom:1px solid var(--rc-border);overflow-wrap:anywhere;unicode-bidi:isolate}
.rc-b-table th{font-weight:400;color:var(--rc-muted)}
.rc-b-table td:first-child{font-weight:600}
.rc-b-table .rc-b-short{white-space:nowrap}
.rc-b-inline{padding:0 3px;border-radius:4px;background:var(--rc-accent-soft);font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:.92em}
.rc-b-link{font:inherit;margin:0;padding:0;border:0;background:none;cursor:pointer;text-align:inherit;color:var(--rc-accent);overflow-wrap:anywhere}
.rc-b-link:hover{text-decoration:underline}
.rc-b-link:focus-visible{outline:2px solid var(--rc-accent);outline-offset:1px}
@media (pointer:coarse){.rc-step-line{min-height:30px}.rc .rc-act{min-height:38px}}
`;

/** Put the agent parts' sheet into a document or a shadow root, once. Beside `putCss`, never instead of it. */
export function putAgentCss(root) {
  return putSheet(root, 'agent', agentCss);
}

/**
 * The same, for a part that draws an agent's answer by itself (thread.js): only where the app has put the parts'
 * own sheet with `putCss`, and into that same document or shadow root. An app that wrote `chatCss` into a sheet of
 * its own gets nothing added behind its back, and writes `agentCss` there too.
 */
export function putAgentCssBeside(node) {
  const root = node && typeof node.getRootNode === 'function' ? node.getRootNode() : null;
  const into = root && (root.head || root);
  if (!into || !into.children) return null;
  return Array.from(into.children).some((s) => s.getAttribute && s.getAttribute('data-rc-css') === '1') ? putSheet(root, 'agent', agentCss) : null;
}
