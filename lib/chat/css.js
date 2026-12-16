/**
 * The look of the chat parts, as a module string.
 *
 * WHY A STRING AND NOT A .css FILE. An app that lives in its own repository reaches this package through a released
 * library root, and an app in a frame decides itself where a sheet goes (its document, a shadow root). So the CSS is
 * an export: the app writes `chatCss` into a sheet of its own, or calls `putCss` (dom.js). Importing this file does
 * nothing.
 *
 * TOKENS. The parts take every colour and size from the closed list TOKENS and from nothing else: no colour is
 * written into a rule below. The defaults are the look of the portal's own chat. They are set with `:where()`,
 * which has no weight, so ANY rule of the app that sets a token wins, on the root or on the element it mounts into,
 * whatever the order of the sheets.
 * Dark is `[data-theme="dark"]` or `.dark` on any ancestor; `[data-theme="light"]` or `.light` inside it turns back.
 *
 * NO CARD OF ITS OWN: no border and no background around a part, because the app has already drawn the card it sits
 * in. An app that wants one asks for the tile (`tile: true`, class `rc-tile`).
 *
 * AVATARS. Five tones, `--rc-tone-a` to `-e`, and the initials on them, `--rc-tone-fg`: white letters in light,
 * dark letters in dark, each at 4.5:1 or better.
 *
 * THE FONT. `--rc-font` is the portal's token `--font-sans` where the page has one, else the names the portal falls
 * back to. No font file is loaded.
 *
 * Every text a person wrote is isolated (`unicode-bidi: isolate`), so a direction
 * override inside one note or one name cannot turn the words beside it.
 */

/** The closed list. A test fails when a rule uses a `--rc-` name outside it, or a colour of its own. */
export const TOKENS = Object.freeze([
  '--rc-bg', '--rc-card', '--rc-fg', '--rc-fg-soft', '--rc-muted', '--rc-border', '--rc-accent', '--rc-accent-soft',
  '--rc-accent-line', '--rc-ok', '--rc-warn', '--rc-danger', '--rc-font', '--rc-size', '--rc-size-small', '--rc-line',
  '--rc-radius', '--rc-radius-tile', '--rc-avatar', '--rc-gap',
  '--rc-tone-a', '--rc-tone-b', '--rc-tone-c', '--rc-tone-d', '--rc-tone-e', '--rc-tone-fg',
]);

const LIGHT = `--rc-bg:#ffffff;--rc-card:#f9fafc;--rc-fg:#0f172a;--rc-fg-soft:rgba(15,23,42,.7);--rc-muted:#64748b;--rc-border:rgba(15,23,42,.09);--rc-accent:#7c3aed;--rc-accent-soft:rgba(124,58,237,.09);--rc-accent-line:rgba(124,58,237,.3);--rc-ok:#16a34a;--rc-warn:#b45309;--rc-danger:#dc2626;--rc-tone-a:#5f67e7;--rc-tone-b:#1b4ba2;--rc-tone-c:#8a2c71;--rc-tone-d:#7d4310;--rc-tone-e:#687d25;--rc-tone-fg:#ffffff;`;
const DARK = `--rc-bg:#0a0a0a;--rc-card:#121212;--rc-fg:#fafafa;--rc-fg-soft:rgba(250,250,250,.7);--rc-muted:#a1a1aa;--rc-border:rgba(255,255,255,.1);--rc-accent:#a78bfa;--rc-accent-soft:rgba(167,139,250,.14);--rc-accent-line:rgba(167,139,250,.4);--rc-ok:#4ade80;--rc-warn:#fbbf24;--rc-danger:#f87171;--rc-tone-a:#786aed;--rc-tone-b:#3aa5f3;--rc-tone-c:#d768bb;--rc-tone-d:#b76621;--rc-tone-e:#9fa515;--rc-tone-fg:#0a0a0a;`;

export const tokensCss = `
:where(:root,:host){${LIGHT}--rc-font:var(--font-sans,"Inter","system-ui",sans-serif);--rc-size:13px;--rc-size-small:12px;--rc-line:1.45;--rc-radius:9px;--rc-radius-tile:14px;--rc-avatar:20px;--rc-gap:8px}
:where([data-theme="dark"],.dark){${DARK}}
:where([data-theme="light"],.light){${LIGHT}}
`;

export const partsCss = `
.rc,.rc *{box-sizing:border-box}
.rc{display:flex;flex-direction:column;min-width:0;min-height:0;font-family:var(--rc-font);font-size:var(--rc-size);line-height:var(--rc-line);color:var(--rc-fg);text-align:start;-webkit-text-size-adjust:100%}
.rc-tile{border:1px solid var(--rc-border);border-radius:var(--rc-radius-tile);background:var(--rc-card);overflow:hidden}
.rc-tile:focus-within{border-color:var(--rc-accent-line);box-shadow:0 0 0 3px var(--rc-accent-soft)}
.rc button{font:inherit;color:inherit;background:none;border:0;margin:0;padding:0;cursor:pointer;text-align:inherit}
.rc button:disabled{cursor:default;opacity:.45}
.rc :focus-visible{outline:2px solid var(--rc-accent);outline-offset:1px}
.rc [hidden]{display:none!important}
.rc-i{width:1.15em;height:1.15em;flex:none;display:block}
.rc-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}

.rc-head{display:flex;flex-direction:column;padding:4px 6px 4px 12px;flex:none}
.rc-ctx{display:flex;align-items:center;gap:4px;min-height:28px;font-size:var(--rc-size-small);color:var(--rc-muted)}
.rc-ctx-mark{display:grid;flex:none;margin-inline-end:2px}
.rc-ctx .rc-targets{flex:1;min-width:0;padding:0}
.rc .rc-ctx .rc-chip{flex:0 1 auto;min-width:0;color:var(--rc-fg-soft);font-weight:600}
.rc-ctx .rc-close,.rc-ctx .rc-done:not([hidden]){margin-inline-start:auto}
.rc-ctx .rc-done:not([hidden])+.rc-close{margin-inline-start:0}
.rc-title{min-width:0;margin:0 0 2px;padding-inline-end:6px;font-size:calc(var(--rc-size)*1.15);font-weight:600;line-height:1.35;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;unicode-bidi:isolate}
.rc-title:empty{display:none}
.rc-end[data-gap="1"]{height:8px}
.rc-end[data-gap="2"]{height:16px}
.rc-end[data-gap="3"]{height:24px}
.rc-end[data-gap="4"]{height:32px}
.rc-end[data-gap="5"]{height:40px}
.rc-end[data-gap="6"]{height:48px}
.rc-mark{display:grid;place-items:center;flex:none;width:26px;height:26px;border-radius:6px}
.rc .rc-mark{color:var(--rc-muted)}
.rc .rc-mark:is(:hover,:focus-visible):not(:disabled),.rc .rc-mark[aria-pressed="true"]{background:var(--rc-accent-soft);color:var(--rc-fg)}
.rc .rc-mark[data-on="1"],.rc .rc-mark[aria-pressed="true"]{color:var(--rc-accent)}
.rc .rc-mark[data-done="1"]{color:var(--rc-ok)}
.rc-scroll{flex:1;min-height:0;overflow-y:auto;overscroll-behavior:contain;padding:2px 12px 8px}
.rc-scroll[aria-busy]::before{content:"";display:block;height:3em;border-radius:var(--rc-radius);background:var(--rc-accent-soft)}
.rc-targets{display:flex;flex-wrap:wrap;gap:2px 8px;padding:0 0 4px}
.rc-rule{display:flex;align-items:center;gap:var(--rc-gap);margin:6px 0 2px;font-size:var(--rc-size-small);color:var(--rc-muted)}
.rc-rule::after{content:"";flex:1;height:1px;background:var(--rc-border)}
.rc-line{margin:0;padding:4px 0;font-size:var(--rc-size-small);color:var(--rc-muted)}
.rc-line[data-tone="warn"]{color:var(--rc-warn)}
.rc-line[data-tone="danger"]{color:var(--rc-danger)}
.rc-status{display:flex;flex-wrap:wrap;align-items:center;gap:var(--rc-gap);min-height:calc(var(--rc-size-small)*var(--rc-line) + 8px)}
.rc .rc-btn{display:inline-flex;align-items:center;gap:6px;min-height:26px;padding:0 10px;border-radius:var(--rc-radius);background:var(--rc-accent-soft);color:var(--rc-accent);font-size:var(--rc-size-small);font-weight:600;white-space:nowrap}
.rc .rc-btn:hover:not(:disabled){background:var(--rc-accent-line)}
.rc .rc-link{color:var(--rc-accent);font-size:var(--rc-size-small);font-weight:600;padding:2px 0}

.rc-msg{position:relative;display:flex;gap:var(--rc-gap);padding:6px 0}
.rc-av{display:grid;place-items:center;flex:none;width:var(--rc-avatar);height:var(--rc-avatar);border-radius:50%;background:var(--rc-tone-a);color:var(--rc-tone-fg);font-size:calc(var(--rc-avatar)*.4);font-weight:600;line-height:1;letter-spacing:.01em;overflow:hidden;user-select:none}
.rc-av[data-tone="b"]{background:var(--rc-tone-b)}
.rc-av[data-tone="c"]{background:var(--rc-tone-c)}
.rc-av[data-tone="d"]{background:var(--rc-tone-d)}
.rc-av[data-tone="e"]{background:var(--rc-tone-e)}
.rc-av[data-kind="file"]{background:var(--rc-accent-soft);color:var(--rc-muted)}
.rc-av .rc-i{width:58%;height:58%}
.rc-msg-body{flex:1;min-width:0}
.rc-msg-head{display:flex;flex-wrap:wrap;align-items:baseline;gap:0 6px;min-width:0;padding-inline-end:26px}
.rc-name{font-weight:600;overflow-wrap:anywhere;unicode-bidi:isolate}
.rc-tag,.rc-time,.rc-via{flex:none;font-size:var(--rc-size-small);color:var(--rc-muted);white-space:nowrap}
.rc-msg-head .rc-via{flex:0 1000 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;unicode-bidi:isolate}
.rc-text{margin:0;white-space:pre-wrap;overflow-wrap:anywhere;unicode-bidi:isolate;color:var(--rc-fg)}
.rc-mention{color:var(--rc-accent);font-weight:600}
.rc-mention[data-mine="1"]{padding:0 3px;border-radius:4px;background:var(--rc-accent-soft)}
.rc-msg .rc-remove{position:absolute;top:4px;inset-inline-end:0;opacity:0}
.rc-msg:hover .rc-remove,.rc-msg:focus-within .rc-remove,.rc-msg .rc-remove[data-ask="1"]{opacity:1}
@media (hover:none){.rc-msg .rc-remove{opacity:1}}
.rc .rc-msg .rc-remove[data-ask="1"]{top:2px;width:auto;height:22px;padding:0 8px;background:var(--rc-bg);color:var(--rc-danger);font-size:var(--rc-size-small);font-weight:600}
.rc-msg[data-state="unsent"] .rc-text{color:var(--rc-fg-soft)}
.rc-reacts{display:flex;flex-wrap:wrap;gap:4px;margin-top:4px}
.rc-react{display:inline-flex;align-items:center;gap:4px;padding:1px 8px;border:1px solid var(--rc-border);border-radius:999px;background:var(--rc-bg);color:var(--rc-fg-soft);font-size:var(--rc-size-small);font-variant-numeric:tabular-nums}
.rc-react[data-mine="1"]{border-color:var(--rc-accent-line);background:var(--rc-accent-soft);color:var(--rc-accent)}

.rc .rc-chip{display:inline-flex;align-items:center;gap:4px;max-width:100%;padding:0 2px;border-radius:4px;color:var(--rc-accent);font-weight:500;line-height:inherit;white-space:nowrap;vertical-align:bottom}
.rc .rc-chip:hover:not(:disabled){background:var(--rc-accent-soft)}
.rc-chip .rc-i{width:1.05em;height:1.05em}
.rc-chip-name{min-width:1.5em;overflow:hidden;text-overflow:ellipsis;unicode-bidi:isolate}
.rc .rc-chip[data-state="lost"]{color:var(--rc-muted);opacity:1}
.rc-chip[data-state="lost"] .rc-chip-name{text-decoration:line-through}
.rc-chip-warn{color:var(--rc-warn)}
.rc .rc-chip[aria-busy="true"] .rc-chip-name{min-width:4em;border-radius:4px;background:var(--rc-accent-soft)}

.rc-composer{position:relative;flex:none;display:flex;flex-direction:column;justify-content:center;min-height:40px;padding:0 6px 0 12px;border-top:1px solid var(--rc-border)}
p.rc-composer{font-size:inherit}
.rc-box{display:flex;align-items:flex-end;gap:2px}
.rc-composer[data-said="1"] .rc-input{min-height:0;padding:1px 0}
.rc-input{flex:1;min-width:0;min-height:calc(var(--rc-size)*var(--rc-line) + 8px);max-height:calc(var(--rc-size)*var(--rc-line)*7);overflow-y:auto;padding:4px 0;outline:none;white-space:pre-wrap;overflow-wrap:anywhere;color:var(--rc-fg);caret-color:var(--rc-accent)}
.rc .rc-input:focus-visible{outline:none}
.rc-input[data-empty="1"]::before{content:attr(data-placeholder);color:var(--rc-muted);pointer-events:none}
.rc-input .rc-chip{padding:0 6px;border-radius:6px;background:var(--rc-accent-soft);user-select:all}
.rc .rc-send:not(:disabled){color:var(--rc-accent)}
.rc-refusal{display:flex;justify-content:space-between;gap:var(--rc-gap);margin:-3px 0 0;font-size:var(--rc-size-small);line-height:1.3;color:var(--rc-danger)}
.rc-refusal-words{flex:0 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.rc-refusal[data-tone="hint"]{color:var(--rc-muted)}
.rc-refusal-count{margin-inline-start:auto;color:var(--rc-muted);font-variant-numeric:tabular-nums;white-space:nowrap}
.rc-refusal-count[data-over="1"]{color:var(--rc-danger)}
.rc-menu{position:absolute;bottom:100%;inset-inline:6px;z-index:5;max-height:220px;margin:0 0 2px;padding:4px;overflow-y:auto;list-style:none;border:1px solid var(--rc-border);border-radius:var(--rc-radius);background:var(--rc-bg);box-shadow:0 6px 24px -8px var(--rc-border),0 0 0 3px var(--rc-accent-soft)}
.rc-opt{display:flex;align-items:center;gap:var(--rc-gap);padding:5px 8px;border-radius:6px;cursor:pointer;color:var(--rc-fg-soft)}
.rc-opt[aria-selected="true"]{background:var(--rc-accent-soft);color:var(--rc-fg)}
.rc-opt-name{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;unicode-bidi:isolate}
.rc-opt-kind{font-size:var(--rc-size-small);color:var(--rc-muted);white-space:nowrap}
.rc-opt .rc-av{width:20px;height:20px;margin:0;font-size:8px}

.rc-list-head{display:flex;align-items:center;justify-content:space-between;gap:var(--rc-gap);min-height:40px;padding:4px 8px 0 12px;flex:none}
.rc-count{font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.rc-filter{display:inline-flex;gap:2px;flex:none}
.rc .rc-filter button{min-height:24px;padding:0 9px;border-radius:var(--rc-radius);font-size:var(--rc-size-small);color:var(--rc-fg-soft)}
.rc .rc-filter button:hover{color:var(--rc-fg)}
.rc .rc-filter button[aria-pressed="true"]{background:var(--rc-accent-soft);color:var(--rc-accent);font-weight:600}
.rc-rows{margin:0;padding:0;list-style:none}
.rc-row{padding:8px 0;border-top:1px solid var(--rc-border)}
.rc-row:first-child{border-top:0}
.rc-row-top{display:flex;align-items:center;gap:6px;min-width:0}
.rc-row-top .rc-chip{flex:0 1 auto;min-width:0}
.rc-row-state{display:inline-flex;align-items:center;gap:4px;margin-inline-start:auto;flex:none;font-size:var(--rc-size-small);color:var(--rc-muted)}
.rc-row-state[data-done="1"]{color:var(--rc-ok)}
.rc-dot{width:7px;height:7px;flex:none;border-radius:50%;background:var(--rc-accent)}
.rc .rc-row-open{display:block;width:100%;padding:2px 0 0;border-radius:6px}
.rc-row-text{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden;overflow-wrap:anywhere;unicode-bidi:isolate;color:var(--rc-fg)}
.rc-row[data-unread="1"] .rc-row-text{font-weight:600}
.rc-row-meta{display:flex;flex-wrap:wrap;gap:0 6px;font-size:var(--rc-size-small);color:var(--rc-muted)}
.rc-row-meta .rc-name{font-weight:500;color:var(--rc-fg-soft)}

.rc[data-size="small"] .rc-av{width:calc(var(--rc-avatar)*.9);height:calc(var(--rc-avatar)*.9);font-size:calc(var(--rc-avatar)*.36)}
.rc[data-size="small"] .rc-head{padding-inline-start:10px}
.rc[data-size="small"] .rc-list-head{min-height:34px;padding-inline-start:10px}
.rc[data-size="small"] .rc-scroll{padding:2px 10px 6px}
.rc[data-size="small"] .rc-composer{padding-inline-start:10px}
.rc[data-size="small"] .rc-msg{padding:4px 0}
@media (pointer:coarse){.rc-composer{min-height:44px}.rc-input{padding:calc(18px - var(--rc-size)*var(--rc-line)/2) 0}.rc-refusal{margin-top:-8px}.rc-mark{width:36px;height:36px}.rc-msg .rc-remove{top:-4px}.rc .rc-msg .rc-remove[data-ask="1"]::before{content:"";position:absolute;inset:-7px 0}.rc .rc-filter button{min-height:32px}.rc .rc-btn{min-height:34px}.rc-opt{padding:9px 8px}}
@media (prefers-reduced-motion:no-preference){.rc-mark,.rc-chip,.rc-btn,.rc-remove{transition:background-color .12s,color .12s,opacity .12s}}
`;

/** The one string an app puts into its document: tokens first, so its own rules for a token still win. */
export const chatCss = tokensCss + partsCss;
