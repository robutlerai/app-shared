/**
 * The rail's style sheet, as a string (TEAM-CHAT unit E0, 2026-12-15).
 *
 * A string for the reason the chat parts give for theirs: importing does no work, and the app puts the sheet into
 * its own document (or shadow root) with `putRailsCss(root)`, which also puts the chat parts' sheet. Every class
 * starts with `rr-`. Every colour and size is one of the chat parts' `--rc-*` tokens, so an editor that set those
 * for its thread cards has set them for its pins too. No rule here names an app.
 *
 * HIDDEN STAYS HIDDEN (unit S, 2026-12-16). The layers hide a node with the `hidden` attribute, and a rule here that
 * sets `display` (the popover is a flex box, the "allow" pill an inline flex box) beats the attribute. The chat
 * parts have the rule for what is inside an `.rc` root; the pin layer's own root is `.rr`, which is not inside one.
 * Without the rule below, every pin app on the rail drew an empty popover box at the top left of its stage and an
 * empty pill at the top right before anything was opened (seen in the Workbook and Presenter pictures). The rule
 * is the LAST one of the sheet, after every rule that sets `display`.
 *
 * THE PIN AND THE PILL ARE NAMED UNDER THE LAYER'S ROOT (`.rr .rr-pin`, `.rr .rr-allow`; unit S). Both are buttons,
 * and the kit's sheet resets every button of an app (`.ckit button`: no background, no border, the page's colour).
 * That reset outweighs a single class, so in an app that links the kit's sheet a pin was a white box with a dark
 * letter and the pill had no edge (seen in the header pictures of unit S).
 */
import { putCss } from '../chat/index.js';

export const railsCss = `
.rr{position:absolute;inset:0;pointer-events:none;font-family:var(--rc-font);font-size:var(--rc-size);color:var(--rc-fg)}
.rr>*{pointer-events:auto}
.rr-hint{position:absolute;z-index:4;width:max-content;max-width:90%;padding:4px 10px;border-radius:var(--rc-radius);background:var(--rc-card);border:1px solid var(--rc-border);color:var(--rc-fg-soft);font-size:var(--rc-size-small);pointer-events:none}
.rr .rr-pin{position:absolute;display:grid;place-items:center;width:26px;height:26px;margin:0;padding:0;border:2px solid var(--rc-card);border-radius:50% 50% 50% 4px;background:var(--rr-c,var(--rc-accent));color:#fff;font:600 12px/1 var(--rc-font);cursor:pointer;box-shadow:0 1px 4px rgba(0,0,0,.28);touch-action:none;user-select:none;transform:translateY(-100%)}
.rr-pin[data-open="1"]{outline:2px solid var(--rc-accent-line);outline-offset:1px;z-index:2}
.rr-pin[data-done="1"]{opacity:.55}
.rr-pin[data-new="1"]{background:var(--rc-accent)}
.rr-pin[data-drag="1"]{cursor:grabbing;opacity:.8}
.rr-pin:focus-visible{outline:2px solid var(--rc-accent);outline-offset:2px}
.rr-badge{position:absolute;top:-7px;right:-9px;min-width:16px;height:16px;padding:0 4px;border-radius:8px;background:var(--rc-card);color:var(--rc-fg);border:1px solid var(--rc-border);font:600 10px/14px var(--rc-font);text-align:center}
.rr-region{position:absolute;border:1.5px dashed var(--rc-accent-line);border-radius:3px;background:var(--rc-accent-soft);pointer-events:none}
.rr-pop{position:absolute;z-index:5;display:flex;flex-direction:column;width:280px;max-height:420px;border:1px solid var(--rc-border);border-radius:var(--rc-radius-tile);background:var(--rc-card);box-shadow:0 8px 28px rgba(0,0,0,.22);overflow:hidden}
.rr-pop>.rc{flex:1;min-height:0}
.rr-bar{display:flex;align-items:center;gap:6px;padding:4px 8px;border-top:1px solid var(--rc-border)}
.rr-link{display:inline-flex;align-items:center;gap:5px;padding:3px 6px;border:0;border-radius:6px;background:transparent;color:var(--rc-fg-soft);font:inherit;font-size:var(--rc-size-small);cursor:pointer}
.rr-link:hover{background:var(--rc-accent-soft);color:var(--rc-accent)}
.rr-say{flex:1;min-width:0;color:var(--rc-fg-soft);font-size:var(--rc-size-small)}
.rr .rr-allow{position:absolute;top:8px;right:8px;display:inline-flex;align-items:center;gap:6px;padding:5px 10px;border:1px solid var(--rc-accent-line);border-radius:var(--rc-radius);background:var(--rc-accent-soft);color:var(--rc-accent);font:inherit;font-weight:600;cursor:pointer}
.rr-margin{position:relative;pointer-events:auto;font-family:var(--rc-font);font-size:var(--rc-size);color:var(--rc-fg)}
.rr-card{position:absolute;left:0;box-sizing:border-box;border:1px solid var(--rc-border);border-radius:var(--rc-radius-tile);background:var(--rc-card);overflow:hidden;transition:top .12s ease}
.rr-card[data-open="1"]{border-color:var(--rc-accent-line);box-shadow:0 4px 16px rgba(0,0,0,.16);z-index:2}
.rr-card[data-done="1"]{opacity:.6}
.rr-closed{display:block;width:100%;margin:0;padding:8px 10px;border:0;background:transparent;color:inherit;font:inherit;text-align:start;cursor:pointer}
.rr-closed .rc-text{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.rr-count{padding:0 10px 8px 46px;color:var(--rc-fg-soft);font-size:var(--rc-size-small)}
.rr-ask{position:fixed;left:50%;bottom:16px;transform:translateX(-50%);z-index:50;display:flex;flex-direction:row;flex-wrap:wrap;align-items:center;gap:8px;max-width:min(560px,92vw);padding:8px 12px;border:1px solid var(--rc-border);border-radius:var(--rc-radius-tile);background:var(--rc-card);box-shadow:0 8px 28px rgba(0,0,0,.22)}
.rr-ask-words{flex:1;min-width:0}
.rr-ask-notes{flex-basis:100%;max-height:30vh;overflow:auto;margin:0;padding:0;list-style:none}
.rr-ask-note{margin:0 0 6px;padding:6px 8px;border-inline-start:2px solid var(--rc-border);white-space:pre-wrap;overflow-wrap:anywhere;color:var(--rc-fg-soft)}
.rr [hidden],.rr-margin [hidden]{display:none!important}
@media (prefers-reduced-motion:reduce){.rr-card{transition:none}}
`;

/** Put the chat parts' sheet and the rail's into a document or a shadow root, once each. */
export function putRailsCss(root) {
  putCss(root);
  const target = root || globalThis.document;
  const doc = target.ownerDocument || target;
  const into = target.head || target;
  for (const s of Array.from(into.children || [])) if (s.getAttribute && s.getAttribute('data-rr-css') === '1') return s;
  const style = doc.createElement('style');
  style.setAttribute('data-rr-css', '1');
  style.textContent = railsCss;
  into.appendChild(style);
  return style;
}
