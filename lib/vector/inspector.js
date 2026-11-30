/**
 * Inspector (right panel) — Figma-style properties editor for the selection.
 *
 * Factory: `createInspector({ React, html, scene, alignPositions,
 * distributePositions })` → `Inspector({ selIds, onBoolean, onConvertToPath,
 * onSimplify })`. All edits go through `scene.patchNode` (field-by-field CRDT
 * merge); numeric drags write with `capture:false` and a blur `stopCapturing`
 * so one focus-edit = one undo step. Align/distribute reuse the SHARED
 * `geometry.js` (the board's unit-tested implementation) on world rects.
 */

import { defaultLayout, inferLayout, constraintPatches } from './layout.js';
import { measureAutoSize, measureWrapHeight, textPads } from './text-engine.js';
import { FONT_CATALOG, fontWeights, nearestWeight, ensureFontWeight, WEIGHT_LABELS } from '../fonts.js';
import { ENTER_PRESETS, EXIT_PRESETS, HOVER_PRESETS, TRANSITIONS, EASINGS, buildEnterPlan, normalizeMotion, TRIGGER_KINDS, EFFECT_TYPES, presetToEffects, hoverPresetToEffects, NAV_ACTIONS, MEDIA_ACTIONS } from './motion.js';
import { rgbToCmyk, cmykToRgb, ensureIcc, parseCmykLiteral, fmtCmykLiteral } from './color-print.js';
import { PROFILE_PRESETS, MAX_PROFILE_POINTS, normalizeProfile, profileFn } from './art-brush.js';
import { FRAME_PRESETS, PRESET_GROUPS, presetLabel, matchPreset, orientationOf } from './slides.js';

// ---- SELF-CONTAINED STYLES -------------------------------------------------
// A shared module must never depend on app-local CSS. `/widgets/shared/*` is
// ONE file for every host (`?v=` is a cache-buster, stripped server-side), so
// markup added here for one app instantly renders in the others — and in 2026-07
// that shipped a zero-width colour swatch and an unstyled motion editor to
// video-editor/video-3d, which style `.ins-*` themselves and knew nothing of the
// new classes.
//
// So this module carries a FLOOR for everything it emits. Two rules make it safe
// to drop into an app that already has its own inspector CSS:
//   1. plain class selectors, injected as the FIRST node in <head>. Specificity
//      stays 0-1-0 so it beats bare element resets (video-editor ships
//      `button{border:none;background:...}`, 0-0-1, which silently ate a
//      `:where()` version of this sheet), while any app rule — same specificity
//      but LATER in the cascade — still wins. Hosts keep their exact look.
//   2. colours resolve through the theme tokens all hosts define (`--panel`,
//      `--txt`, `--line`, `--soft`, `--muted`, `--accent`, `--shadow`), with the
//      old light literals as fallbacks — so it reads on light AND dark panels.
// Neutral greys are mid-grey with alpha, which works over either polarity.
(function injectInspectorStyles() {
  try {
    if (typeof document === 'undefined' || document.getElementById('__ve-inspector-css')) return;
    const st = document.createElement('style');
    st.id = '__ve-inspector-css';
    st.textContent = `
.ins-flat{display:flex;flex-direction:column;gap:8px;padding:8px}
.ins-tin{flex:1;min-width:0;border:1px solid var(--line,rgba(0,0,0,.12));border-radius:8px;padding:5px 8px;font:inherit;font-size:12px;color:var(--txt,#2a2e3a);background:var(--panel,#fff);outline:none}
.ins-tin:focus{border-color:var(--accent,#9747ff)}
.ins-swrow{display:flex;flex-wrap:wrap;gap:5px}
.ins-swlabel{font-size:10px;color:var(--muted,#6b7280);font-weight:600;letter-spacing:.04em;text-transform:uppercase;margin:8px 0 4px}
.ins-erow2{display:flex;align-items:center;gap:6px}
.ins-erow2>.ins-select{flex:1;min-width:0}
.ins-btn.wide{flex:1}

/* unified colour element: chip + picker popover */
.ins-cf{position:static;display:inline-flex;flex:1;min-width:0}
.ins-cfchip{display:inline-flex;align-items:center;gap:6px;flex:1;min-width:0;border:1px solid var(--line,rgba(0,0,0,.1));background:var(--panel,#fff);border-radius:7px;padding:3px 8px 3px 4px;cursor:pointer;font:inherit}
.ins-cfchip:hover{border-color:rgba(151,71,255,.45)}
.ins-cfchip.err{outline:1.5px solid #d33;outline-offset:-1px}
.ins-cfsw{width:16px;height:16px;border-radius:4px;box-shadow:inset 0 0 0 1px rgba(128,128,128,.45);flex:none}
.ins-cftx{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:11px;color:var(--txt,#2a2e3a);font-variant-numeric:tabular-nums}
.ins-cftx.bound{color:var(--accent,#9747ff);font-weight:700}
.ins-cftag{font-size:9px;font-weight:700;letter-spacing:.04em;text-transform:uppercase;color:var(--accent,#9747ff);background:rgba(151,71,255,.12);border-radius:5px;padding:2px 5px}
.ins-cfbd{position:fixed;inset:0;z-index:69}
.ins-cfpop{position:absolute;z-index:70;width:264px;max-height:430px;overflow-y:auto;background:var(--panel,#fff);border:1px solid var(--line,transparent);border-radius:12px;padding:8px;box-shadow:var(--shadow,0 8px 28px rgba(0,0,0,.2));display:flex;flex-direction:column;gap:6px;scrollbar-width:thin;scrollbar-color:rgba(128,128,128,.35) transparent}
.ins-svbox{position:relative;width:100%;height:126px;flex:none;border-radius:8px;cursor:crosshair;touch-action:none}
.ins-svdot{position:absolute;width:12px;height:12px;border-radius:999px;border:2px solid #fff;box-shadow:0 0 0 1px rgba(0,0,0,.35);transform:translate(-6px,-6px);pointer-events:none}
.ins-hue{position:relative;width:100%;height:12px;flex:none;border-radius:6px;cursor:ew-resize;touch-action:none;background:linear-gradient(to right,#f00,#ff0,#0f0,#0ff,#00f,#f0f,#f00)}
.ins-huedot{position:absolute;top:-2px;width:8px;height:16px;border-radius:4px;border:2px solid #fff;box-shadow:0 0 0 1px rgba(0,0,0,.35);transform:translateX(-4px);pointer-events:none}
.ins-cmode{display:flex;gap:2px;background:var(--soft,rgba(0,0,0,.05));border-radius:7px;padding:2px}
.ins-cfpop .ins-swatches{padding:2px 0 0}
.ins-cfpop .ins-swatch{width:20px;height:20px;border-radius:6px;box-shadow:inset 0 0 0 1px rgba(128,128,128,.35)}
.ins-cfpop .ins-swrow{gap:5px;padding:2px 0}
.ins-cmode button{flex:1;border:0;background:transparent;border-radius:5px;padding:2px 0;font:600 10px Inter,system-ui,sans-serif;color:var(--muted,#6b7080);cursor:pointer}
.ins-cmode button.on{background:var(--panel,#fff);color:var(--txt,#1f2430);box-shadow:0 1px 2px rgba(0,0,0,.12)}
.ins-cnum{display:flex;align-items:center;gap:2px;flex:1;min-width:0}
.ins-cnum span{font-size:9px;font-weight:700;color:var(--muted,#9aa0aa)}
.ins-cnum input{width:100%;min-width:0;border:1px solid var(--line,rgba(0,0,0,.1));border-radius:6px;padding:3px 4px;font:inherit;font-size:10.5px;text-align:center;background:var(--panel,#fff);color:var(--txt,#1f2430);outline:none}
.ins-eyed{border:1px solid var(--line,rgba(0,0,0,.1));border-radius:7px;background:var(--panel,#fff);width:26px;height:24px;display:inline-flex;align-items:center;justify-content:center;cursor:pointer;color:var(--muted,#6b7080);flex:0 0 auto}
.ins-eyed:hover{color:var(--accent,#6d28d9);border-color:rgba(151,71,255,.5)}
.ins-eyed svg{width:15px;height:15px}
.ins-pkf{width:16px;height:20px;flex:none;display:inline-flex;align-items:center;justify-content:center;border:none;background:transparent;cursor:pointer;padding:0}
.ins-pkf span{width:7px;height:7px;transform:rotate(45deg);border:1.5px solid var(--muted,#6b7080);border-radius:1px;background:transparent}
.ins-pkf:hover span{border-color:var(--accent,#9747ff)}
.ins-pkf.on span{background:var(--accent,#9747ff);border-color:var(--accent,#9747ff)}
.ins-cfpop::-webkit-scrollbar{width:6px}
.ins-cfpop::-webkit-scrollbar-track{background:transparent}
.ins-cfpop::-webkit-scrollbar-thumb{background:rgba(128,128,128,.35);border-radius:3px}
.ins-cfrow{display:flex;align-items:center;gap:8px}
.ins-cfhex{flex:1;min-width:0;border:1px solid var(--line,rgba(0,0,0,.1));border-radius:7px;padding:5px 8px;font:inherit;font-size:12px;color:var(--txt,#2a2e3a);background:var(--panel,#fff);outline:none;font-variant-numeric:tabular-nums}
.ins-cfhex:focus{border-color:rgba(151,71,255,.5)}
.ins-cfhex.err{border-color:#d33}
.ins-cfunbind{border:none;background:rgba(151,71,255,.09);color:var(--accent,#6d28d9);border-radius:7px;padding:6px 8px;cursor:pointer;font-size:11.5px;font-weight:600;text-align:left}
.ins-cfunbind:hover{background:rgba(151,71,255,.16)}
.ins-cfvar{display:flex;align-items:center;gap:8px;border:none;background:transparent;border-radius:7px;padding:5px 6px;cursor:pointer;font-size:11.5px;color:var(--txt,#2a2e3a);text-align:left}
.ins-cfvar:hover{background:var(--soft,rgba(0,0,0,.05))}
.ins-cfvar.on{background:rgba(151,71,255,.1);color:var(--accent,#6d28d9);font-weight:600}
.ins-cfcmyk{display:flex;align-items:center;gap:5px;margin-top:6px}
.ins-cfink{display:inline-flex;align-items:center;gap:3px;font-size:10px;color:var(--muted,#6b7280)}
.ins-cfink input{width:34px;font:500 11px Inter,system-ui,sans-serif;color:var(--txt,#1f2430);border:1px solid var(--line,rgba(0,0,0,.12));border-radius:6px;padding:3px 4px;background:var(--panel,#fff)}
.ins-fv-bound{color:var(--accent,#6d28d9);background:rgba(151,71,255,.09);border-radius:5px;font-weight:600}
.ins-fv-err{outline:1.5px solid #d33;outline-offset:-1px;border-radius:5px}

/* field system: the 28px value chip, section chevrons, style manager rows.
   video-3d never carried these (video-editor did), so its number fields and
   text-style rows rendered unstyled. */
.ins-grid2{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:6px;padding:3px 12px}
.ins-grid2.lock{grid-template-columns:1fr 22px 1fr}
/* A bare 1fr column floors at its content's min-content width, so the
   corner-radius cell (field + per-corner button) squeezed its row-mate — the
   Rotation field — to ZERO width on rects and frames (.ins-f sets
   min-width:0, so it collapsed instead of overflowing). minmax(0,·) above
   lets both share; .rotrad gives cell 2 the extra room it needs for two
   controls. */
.ins-grid2.rotrad{grid-template-columns:minmax(0,0.78fr) minmax(0,1.22fr)}
.ins-f{display:flex;align-items:center;gap:5px;height:28px;min-width:0;padding:0 8px;background:var(--soft,rgba(0,0,0,.04));border:1px solid transparent;border-radius:7px;transition:border-color .12s,background .12s,box-shadow .12s}
.ins-f.grow{flex:1}
.ins-f:hover{border-color:var(--line,rgba(0,0,0,.12));background:var(--panel,#fff)}
.ins-f:focus-within{border-color:var(--accent,#9747ff);background:var(--panel,#fff);box-shadow:0 0 0 3px rgba(151,71,255,.18)}
.ins-fk{color:var(--muted,#6b7280);font-size:11px;font-weight:600;flex:none;min-width:13px;text-align:center;cursor:ew-resize;user-select:none;padding:6px 1px;margin:-6px -1px;line-height:1}
.ins-fk:hover{color:var(--accent,#9747ff)}
.ins-fk-ic{display:grid;place-items:center;padding:6px 0;margin:-6px 0}
.ins-fv{flex:1;min-width:0;border:0;background:transparent;font:inherit;font-size:12px;color:var(--txt,#1f2430);padding:0;outline:none;font-variant-numeric:tabular-nums;appearance:textfield;-moz-appearance:textfield}
.ins-fv::-webkit-outer-spin-button,.ins-fv::-webkit-inner-spin-button{-webkit-appearance:none;margin:0}
.ins-fsuf{color:var(--muted,#6b7280);font-size:11px;flex:none}
.ins-fspacer{visibility:hidden}
.ins-num-ro{font-size:12px;font-weight:600;color:var(--muted,#6b7280);font-variant-numeric:tabular-nums}
.ins-lock{display:grid;place-items:center;height:28px;border-radius:6px;color:var(--muted,#6b7280);cursor:pointer}
.ins-lock:hover{background:var(--soft,rgba(0,0,0,.05));color:var(--txt,#1f2430)}
.ins-lock.on{color:var(--accent,#9747ff)}
.ins-lock svg{width:13px;height:13px}
.ins-chip{flex:none;height:28px;padding:0 10px;border-radius:7px;background:var(--soft,rgba(0,0,0,.05));color:var(--muted,#6b7280);font-size:11px;font-weight:600;cursor:pointer;border:1px solid transparent}
.ins-chip:hover{border-color:var(--line,rgba(0,0,0,.12));color:var(--txt,#1f2430)}
.ins-chip.on{background:rgba(151,71,255,.14);color:var(--accent,#9747ff)}
.ins-chev{border:0;background:transparent;color:var(--muted,#6b7280);cursor:pointer;padding:0;font-size:10px;line-height:1;width:10px;display:inline-flex;align-items:center;flex:0 0 auto}
.ins-secname{cursor:pointer}
.ins-oprow{display:flex;align-items:center;gap:6px}

/* WIDTH PROFILE editor — the silhouette of the stroke, drawn as a ribbon that
   mirrors around a centre line. Handles sit on the TOP edge; the bottom is the
   mirror, which is exactly how the profile is applied to the brush. */
.ins-wprof{position:relative;flex:1;min-width:0;margin:2px 0 0;border-radius:9px;background:var(--soft,rgba(0,0,0,.04));border:1px solid transparent;cursor:crosshair;touch-action:none;user-select:none}
.ins-wprof:hover{border-color:var(--line,rgba(0,0,0,.12))}
.ins-wprof svg{display:block;width:100%;height:100%}
.ins-wprof .wp-band{fill:var(--accent,#9747ff);fill-opacity:.2;stroke:var(--accent,#9747ff);stroke-width:1;vector-effect:non-scaling-stroke}
.ins-wprof .wp-axis{stroke:var(--muted,#6b7280);stroke-opacity:.35;stroke-width:1;stroke-dasharray:2 3;vector-effect:non-scaling-stroke}
.ins-wprof .wp-pt{position:absolute;width:9px;height:9px;margin:-4.5px 0 0 -4.5px;border-radius:3px;background:var(--panel,#fff);border:1.6px solid var(--accent,#9747ff);box-shadow:0 1px 3px rgba(0,0,0,.18);cursor:grab;touch-action:none}
.ins-wprof .wp-pt:hover,.ins-wprof .wp-pt.sel{background:var(--accent,#9747ff)}
.ins-scalebar{display:flex;align-items:center;gap:6px;padding:6px 12px 3px}
.ins-slider-rng::-webkit-slider-thumb{-webkit-appearance:none;appearance:none;width:14px;height:14px;border-radius:999px;background:var(--accent,#9747ff);border:2px solid var(--panel,#fff);box-shadow:0 0 0 1px var(--line,rgba(0,0,0,.12))}
.ins-slider-rng::-moz-range-thumb{width:14px;height:14px;border-radius:999px;background:var(--accent,#9747ff);border:2px solid var(--panel,#fff)}
.ins-stylerow{align-items:center;gap:6px}
.ins-styledd{flex:1;min-width:0;display:flex;align-items:center;gap:4px;border:1px solid var(--line,rgba(0,0,0,.12));border-radius:8px;padding:2px 3px 2px 8px;background:var(--panel,#fff)}
.ins-styledd.has{border-color:rgba(151,71,255,.4)}
.ins-styleph{flex:1;min-width:0;text-align:left;color:var(--muted,#6b7280);font-size:12px;padding:4px 0;background:transparent}
.ins-stylename{border:1px solid transparent;border-radius:7px;padding:4px 6px;font-weight:600;color:var(--txt,#1f2430)}
.ins-stylerow .ins-stylename{flex:1;min-width:0;border:0;background:transparent;padding:3px 2px;font-weight:600}
.ins-stylecaret{flex:0 0 auto}
.ins-styleglyph{color:var(--accent,#9747ff);font-size:12px;line-height:1}
.ins-stylemod{flex:0 0 auto;font-size:10px;font-weight:600;letter-spacing:.02em;text-transform:uppercase;color:var(--accent,#9747ff);background:rgba(151,71,255,.1);padding:2px 6px;border-radius:999px}
.ins-stylemgr{display:flex;flex-direction:column;gap:2px;padding:4px 8px 2px}
.ins-styleopt{flex:1;text-align:left;padding:5px 8px;border-radius:7px;font-size:12px;color:var(--txt,#1f2430)}
.ins-styleopt:hover{background:var(--soft,rgba(0,0,0,.05))}
.ins-styleopt.on{color:var(--accent,#9747ff);font-weight:600}
.ins-styleopt.ghost{flex:0 0 auto;color:var(--muted,#6b7280)}
.ins-styleopt.add{color:var(--accent,#9747ff)}
.ins-styleopt.is-del{color:#ef4444;font-weight:600}
.ins-styleswrow{display:flex;align-items:center;gap:4px;padding:0 12px}

/* motion: interaction list + effect rows */
.ins-ix{border-bottom:1px solid var(--line2,var(--line,rgba(0,0,0,.08)))}
.ins-ix:last-of-type{border-bottom:0}
.ins-ixrow{display:flex;align-items:center;gap:7px;padding:7px 12px;cursor:pointer;user-select:none}
.ins-ixrow:hover{background:var(--soft,rgba(0,0,0,.04))}
.ins-ix.open .ins-ixrow{background:var(--soft,rgba(0,0,0,.04))}
.ins-ixname{font-weight:600;font-size:12px;color:var(--txt,#1f2430);flex:0 0 auto}
.ins-ixsum{flex:1;min-width:0;font-size:11px;color:var(--muted,#6b7280);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ins-ixacts{margin-left:auto;display:flex;align-items:center;gap:2px;flex:0 0 auto}
.ins-ixbody{padding:4px 12px 9px 29px;display:flex;flex-direction:column;gap:5px}
.ins-eflist{display:flex;flex-direction:column;gap:2px}
.ins-efrow{display:flex;align-items:center;gap:6px;padding:2px 0 2px 8px;border-left:2px solid var(--line2,var(--line,rgba(0,0,0,.08)))}
.ins-eflabel{min-width:48px;font-size:11px;font-weight:600;color:var(--txt,#1f2430);flex:0 0 auto}
.ins-efparams{flex:1;display:flex;align-items:center;justify-content:flex-end;gap:5px;min-width:0;flex-wrap:wrap}
.ins-efparams>.ins-select{flex:1;min-width:52px}
.ins-efparams>.ins-tin{flex:1}
.ins-eftog{font-size:11px;color:var(--muted,#6b7280);display:inline-flex;align-items:center;gap:4px;cursor:pointer}
.ins-addeff,.ins-addtrig{color:var(--muted,#6b7280)}
.ins-effdesc{color:var(--muted,#6b7280);font-size:11px;font-weight:400}
.ins-motionorder{margin-top:6px;padding-top:6px;border-top:1px solid var(--line2,var(--line,rgba(0,0,0,.08)))}
.ins-mo-row{display:flex;align-items:center;gap:8px;height:22px;font-size:11px;color:var(--txt,#1f2430)}
.ins-mo-i{display:grid;place-items:center;width:16px;height:16px;border-radius:5px;background:var(--soft,rgba(0,0,0,.05));color:var(--muted,#6b7280);font-weight:700;font-size:10px}
.ins-mo-name{flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ins-mo-d{color:var(--muted,#6b7280);font-variant-numeric:tabular-nums}

/* components: variant chips, asset cards, card menus */
.ins-ptype{flex:0 0 auto;padding:5px 0 5px 7px;font-size:11.5px}
.ins-ghead{display:inline-flex;gap:1px;background:var(--soft,rgba(0,0,0,.05));border-radius:7px;padding:1px;margin-right:4px}
.ins-gh{border:none;background:transparent;border-radius:6px;padding:2px 7px;cursor:pointer;font-size:10px;font-weight:700;color:var(--muted,#6b7080)}
.ins-gh.on{background:rgba(151,71,255,.14);color:var(--accent,#6d28d9)}
.ins-axname{cursor:text;border-bottom:1px dashed rgba(128,128,128,.4)}
.ins-axname:hover{color:var(--accent,#6d28d9);border-bottom-color:rgba(151,71,255,.5)}
.ins-comps{display:grid;grid-template-columns:1fr 1fr;gap:8px}
.ins-compcard{border:1px solid var(--line,rgba(0,0,0,.08));border-radius:9px;overflow:hidden;cursor:pointer;background:var(--panel,#fff)}
.ins-compcard:hover{border-color:rgba(151,71,255,.5);box-shadow:0 1px 6px rgba(151,71,255,.15)}
.ins-compthumb{aspect-ratio:4/3;background:repeating-conic-gradient(rgba(128,128,128,.12) 0% 25%,transparent 0% 50%) 50%/14px 14px;display:flex;align-items:center;justify-content:center}
.ins-compthumb svg{display:block;pointer-events:none;max-width:100%;max-height:100%}
.ins-comprow{display:flex;align-items:center;gap:4px;padding:4px 6px;border-top:1px solid var(--line,rgba(0,0,0,.06))}
.ins-compname{flex:1;font-size:10.5px;color:var(--txt,#2a2e3a);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ins-compcount{font-size:9.5px;font-weight:700;color:var(--accent,#6d28d9);background:rgba(151,71,255,.12);border-radius:999px;padding:0 5px}
.ins-pubmsg{font-size:9.5px;color:#3f9e4d;padding:2px 6px 4px}
.ins-pubmsg.err{color:#c9584f}
.ve-cm-bd{position:absolute;inset:0;z-index:79}
.ve-cardmenu{position:absolute;z-index:80;width:188px;background:var(--panel,#fff);border:1px solid var(--line,transparent);border-radius:10px;padding:4px;box-shadow:var(--shadow,0 8px 28px rgba(0,0,0,.2));display:flex;flex-direction:column}
.ve-cm-item{border:none;background:transparent;border-radius:6px;padding:7px 10px;cursor:pointer;font:inherit;font-size:12px;color:var(--txt,#2a2e3a);text-align:left}
.ve-cm-item:hover{background:rgba(151,71,255,.08)}
.ve-cm-item.danger{color:#c9584f}
.ve-cm-item.danger:hover{background:rgba(200,60,60,.08)}
.ve-cm-sep{font-size:9px;font-weight:700;color:var(--muted,#9aa0aa);text-transform:uppercase;letter-spacing:.05em;padding:7px 10px 2px;border-top:1px solid var(--line,rgba(0,0,0,.06));margin-top:3px}
.ve-cm-sep:empty{padding:0;margin-top:3px}

/* frame size presets: the row under W / H, its popover, and the list the
   vector app also mounts on the canvas and in the Frame tool panel */
.ins-fpre{gap:4px}
.ins-pbtn{display:flex;align-items:center;gap:6px;flex:1;min-width:0;height:28px;padding:0 6px 0 8px;border-radius:7px;border:1px solid transparent;background:var(--soft,rgba(0,0,0,.04));font:inherit;font-size:12px;color:var(--txt,#1f2430);cursor:pointer;text-align:left}
.ins-pbtn:hover,.ins-pbtn.on{border-color:var(--line,rgba(0,0,0,.12));background:var(--panel,#fff)}
.ins-pbtn svg{width:12px;height:12px;flex:none;color:var(--muted,#6b7280)}
.ins-pbtn-t{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ins-ori{display:inline-flex;flex:none;gap:1px;padding:1px;border-radius:7px;background:var(--soft,rgba(0,0,0,.05))}
.ins-ori button{width:26px;height:26px;display:grid;place-items:center;border:0;border-radius:6px;background:transparent;color:var(--muted,#6b7280);cursor:pointer;padding:0}
.ins-ori button:hover:not(:disabled){color:var(--txt,#1f2430)}
.ins-ori button.on{background:var(--panel,#fff);color:var(--accent,#9747ff);box-shadow:0 1px 2px rgba(0,0,0,.12)}
.ins-ori button:disabled{opacity:.35;cursor:default}
.ins-ppop{position:absolute;z-index:70;width:248px;overflow-y:auto;background:var(--panel,#fff);border:1px solid var(--line,transparent);border-radius:12px;padding:4px;box-shadow:var(--shadow,0 8px 28px rgba(0,0,0,.2));scrollbar-width:thin;scrollbar-color:rgba(128,128,128,.35) transparent}
.ins-plist{display:flex;flex-direction:column}
.ins-pgrp{display:flex;flex-direction:column;padding:2px 0}
.ins-pgrp+.ins-pgrp{border-top:1px solid var(--line2,var(--line,rgba(0,0,0,.06)))}
.ins-phead{font-size:9.5px;font-weight:700;letter-spacing:.05em;text-transform:uppercase;color:var(--muted,#9aa0aa);padding:7px 10px 3px}
.ins-popt{display:flex;align-items:center;gap:6px;width:100%;border:0;background:transparent;border-radius:7px;padding:5px 8px 5px 4px;cursor:pointer;font:inherit;font-size:12px;color:var(--txt,#1f2430);text-align:left}
.ins-popt:hover{background:rgba(151,71,255,.08)}
.ins-popt.on{color:var(--accent,#6d28d9);font-weight:600}
.ins-pchk{width:14px;height:14px;flex:none;display:grid;place-items:center}
.ins-pchk svg{width:12px;height:12px}
.ins-pname{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ins-pdim{flex:none;color:var(--muted,#6b7280);font-size:11px;font-weight:400;font-variant-numeric:tabular-nums}
`;
    document.head.insertBefore(st, document.head.firstChild);
  } catch (_) { /* non-DOM host (tests) — styles are cosmetic, never fatal */ }
})();

/** Promote a card menu into the browser TOP LAYER (Popover API): no host
 *  stacking context — canvas rulers, transformed panels — can paint over the
 *  top layer, which z-index alone can't guarantee across engines. Engines
 *  without popover keep the fixed + z-index fallback. (Same helper lives in
 *  scripts-panel.js — duplicated on purpose to avoid a cross-module pin.) */
const openMenuAsPopover = (el) => {
  if (el && el.showPopover && !el.matches(':popover-open')) {
    try { el.showPopover(); } catch (_) { /* keep the fixed fallback */ }
  }
};

export function createInspector({ React, html, scene, alignPositions, distributePositions, brushes, googleFonts, ensureFont, textStyles, textSel, varsApi, stylesApi, onDetachInstance, onInstanceCmd, compAssets, printColor = false, pathFxApi = null, patternsApi = null, palettesApi = null, brushesApi = null, scriptsApi = null, onUploadImage = null, onPickImage = null, paintKf = null }) {
  // `printColor` gates the CMYK/ink surfaces. They are meaningful for a design
  // tool that exports print PDFs (vector-editor) and meaningless for a video
  // tool, whose output is RGB screen pixels — so the video apps leave it off
  // and never see ink channels or print copy.
  const { useState, useEffect, useRef, Fragment } = React;

  const TEXT_OK = ['rect', 'ellipse', 'polygon', 'star', 'diamond', 'data', 'terminator', 'document', 'hexagon', 'cylinder', 'triangle', 'cross', 'frame', 'text', 'path'];
  const PRESETS = ['#1f2430', '#ffffff', '#ef4444', '#f59e0b', '#22c55e', '#3b82f6', '#9747ff', '#ec4899', '#ffe299', '#a8daff', '#b3efbd', '#c7ceea'];

  // Lucide icon paths used as field-slot glyphs (so a label never has to hold a
  // word — the source of the "Scale %" wrap). Rendered at 13px, currentColor.
  const FIC = {
    pipette: '<path d="m2 22 1-1h3l9-9"/><path d="M3 21v-3l9-9"/><path d="m15 6 3.4-3.4a2.1 2.1 0 1 1 3 3L18 9l.4.4a2.1 2.1 0 1 1-3 3l-3.8-3.8a2.1 2.1 0 1 1 3-3l.4.4Z"/>',
    scrub: '<path d="m18 8 4 4-4 4"/><path d="M2 12h20"/><path d="m6 8-4 4 4 4"/>',
    rot: '<path d="M2.5 12a9.5 9.5 0 1 0 2.8-6.7"/><path d="M2.5 3v4h4"/><circle cx="12" cy="12" r="1.5"/>',
    corner: '<path d="M4 20v-7a9 9 0 0 1 9-9h7"/>',
    weight: '<line x1="3" y1="9" x2="21" y2="9"/><line x1="3" y1="15" x2="21" y2="15"/>',
    lh: '<path d="M8 6h13"/><path d="M8 12h13"/><path d="M8 18h13"/><path d="m3 8 2-2 2 2"/><path d="m3 16 2 2 2-2"/>',
    ls: '<path d="M2 5v14"/><path d="M22 5v14"/><path d="m7 9 5 6 5-6"/>',
    scale: '<path d="M21 3 9 15"/><path d="M12 3H3v18h18v-9"/><path d="M16 3h5v5"/><path d="M14 15H9v-5"/>',
    pad: '<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M9 9h6v6H9z"/>',
    pts: '<circle cx="12" cy="4" r="1.6"/><circle cx="4" cy="15" r="1.6"/><circle cx="20" cy="15" r="1.6"/><path d="M12 5.5 5 14M12 5.5 19 14"/>',
    opacity: '<path d="M12 2a10 10 0 0 0 0 20z"/><circle cx="12" cy="12" r="10"/>',
    save: '<path d="M15.2 3a2 2 0 0 1 1.4.6l3.8 3.8a2 2 0 0 1 .6 1.4V19a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z"/><path d="M17 21v-7a1 1 0 0 0-1-1H8a1 1 0 0 0-1 1v7"/><path d="M7 3v4a1 1 0 0 0 1 1h7"/>',
    revert: '<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/>',
    trash: '<path d="M3 6h18"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>',
    check: '<path d="M20 6 9 17l-5-5"/>',
    xmark: '<path d="M18 6 6 18M6 6l12 12"/>',
    caret: '<path d="m6 9 6 6 6-6"/>',
    eye: '<path d="M2.06 12.35a1 1 0 0 1 0-.7C3.42 8.1 7.4 5 12 5s8.58 3.1 9.94 6.65a1 1 0 0 1 0 .7C20.58 15.9 16.6 19 12 19s-8.58-3.1-9.94-6.65Z"/><circle cx="12" cy="12" r="3"/>',
    eyeoff: '<path d="M10.7 5.1A10.6 10.6 0 0 1 12 5c4.6 0 8.58 3.1 9.94 6.65a1 1 0 0 1 0 .7 13.2 13.2 0 0 1-1.67 2.75"/><path d="M6.6 6.6A13.5 13.5 0 0 0 2.06 11.65a1 1 0 0 0 0 .7C3.42 15.9 7.4 19 12 19a10.7 10.7 0 0 0 5.4-1.4"/><path d="m2 2 20 20"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/>',
  };
  const Fsvg = (k) => html`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" dangerouslySetInnerHTML=${{ __html: FIC[k] || '' }} />`;
  // KEYFRAME GEM (host-optional): renders only when the host passed paintKf —
  // a timeline app animating paint/effect params. The gem pins the current
  // value as the first key (track on) or clears the track (base resumes).
  const KfGem = ({ kf, prop, cur }) => (kf ? html`<button class=${'ins-pkf' + (kf.keyed(prop) ? ' on' : '')}
    title=${kf.keyed(prop) ? 'Animated: click to stop (removes the keyframes, the resting value resumes)' : 'Animate: keyframe this value at the playhead'}
    onClick=${() => kf.toggle(prop, cur)}><span></span></button>` : null);

  // Numeric FIELD CHIP with SCRUBBING (Figma-style): drag the slot left/right to
  // change the value, or type. `icon` puts a glyph in the slot (no word ever
  // wraps); `label` is a 1–2 char fallback; `suf` shows a unit suffix (% °).
  // Flexes to fill its grid cell by default; pass `w` only for a fixed width.
  // Optional `bind` = { name: currentVarName|null, set(nameOrNull) → { error? } }:
  // typing $name binds the field (write-through registry), typing a number
  // over a bound field unbinds, bad names/types flash red. Bound state shows
  // as a purple $name chip; the drag-scrub is off while bound.
  const Num = ({ label, icon, suf, value, onChange, step, min, w, title, bind }) => {
    const scrub = useRef(null);
    // TYPED edits are BUFFERED locally and COMMITTED on Enter / blur — not on
    // every keystroke. A live per-keystroke onChange broke editing a text
    // SELECTION: applying to the run never changes the node's own value, so the
    // controlled input snapped back after each key (only one digit stuck) and
    // the apply's re-select stole focus out of the field. Commit-on-blur also
    // means typing "100" applies once, not 1→10→100. Dragging the label still
    // updates live (immediate scrub feedback).
    const [draft, setDraft] = useState(null); // string while focused; null = show `value`
    const [err, setErr] = useState(false);
    const bound = bind && bind.name ? bind.name : null;
    const flash = () => { setErr(true); setTimeout(() => setErr(false), 1200); };
    const commit = (raw) => {
      const s = String(raw).trim();
      if (bind && s[0] === '$') {
        if (s.length < 2) { flash(); return; }
        const r = bind.set(s);
        if (r && r.error) flash();
        return;
      }
      let v = parseFloat(s);
      if (!isFinite(v)) { if (bound) return; v = parseFloat(value) || 0; }
      if (min != null && v < min) v = min;
      if (bound) bind.set(null);
      onChange(v);
    };
    const onDown = (e) => {
      if (bound) return; // bound field: the variable owns the value
      e.preventDefault();
      try { e.target.setPointerCapture(e.pointerId); } catch (_) {}
      scrub.current = { sx: e.clientX, v0: parseFloat(value) || 0 };
    };
    const onMove = (e) => {
      const d = scrub.current; if (!d) return;
      const st = step || 1;
      let v = d.v0 + (e.clientX - d.sx) * st * 0.5;
      v = Math.round(v / st) * st;
      v = Math.round(v * 100) / 100;
      if (min != null && v < min) v = min;
      onChange(v);
    };
    const onUp = () => { if (scrub.current) { scrub.current = null; scene.undo.stopCapturing(); } };
    // No label/icon → the SUFFIX becomes the scrub slot ("% 22"), instead of an
    // empty scrub span squeezing the input against a trailing unit (the value
    // clipped to nothing in narrow chips like the grid opacity field).
    const key = icon ? null : (label != null ? label : suf);
    const sufOut = icon || label != null ? suf : null;
    return html`
    <label class=${'ins-f' + (w ? '' : ' grow')} style=${w ? { width: w } : null}>
      <span class=${'ins-fk ins-scrub' + (icon ? ' ins-fk-ic' : '')} title=${title || 'Drag to change'} onPointerDown=${onDown} onPointerMove=${onMove} onPointerUp=${onUp}>${icon ? Fsvg(icon) : key}</span>
      <input class=${'ins-fv' + (bound ? ' ins-fv-bound' : '') + (err ? ' ins-fv-err' : '')} type=${bind ? 'text' : 'number'} inputMode="decimal" step=${step || 1} min=${min}
        value=${draft != null ? draft : (bound ? '$' + bound : value)}
        title=${bound ? 'Bound to $' + bound + ' — the value follows the mode. Type a number to unbind, or another $variable.' : title}
        onChange=${(e) => setDraft(e.target.value)}
        onFocus=${bound ? ((e) => { if (draft == null) setDraft('$' + bound); try { e.target.select(); } catch (_) {} }) : undefined}
        onBlur=${(e) => { if (draft != null) { commit(e.target.value); setDraft(null); } scene.undo.stopCapturing(); }}
        onKeyDown=${(e) => { e.stopPropagation(); if (e.key === 'Enter') { e.preventDefault(); commit(e.target.value); setDraft(null); e.target.blur(); } else if (e.key === 'Escape') { e.preventDefault(); setDraft(null); e.target.blur(); } }} />
      ${sufOut ? html`<span class="ins-fsuf">${sufOut}</span>` : null}
    </label>`;
  };

  // Object header — the FIXED title bar above the sections (NOT a collapsible
  // Row): the node's name (click to rename, Enter/blur commits, Esc cancels)
  // + its kind. Renames are a discrete undo step (default patchNode capture).
  const KIND_LABELS = {
    frame: 'Frame', group: 'Group', rect: 'Rectangle', ellipse: 'Ellipse', line: 'Line',
    polygon: 'Polygon', star: 'Star', path: 'Path', text: 'Text', image: 'Image',
    edge: 'Connector', media: 'Media', diamond: 'Diamond', data: 'Data', terminator: 'Terminator',
    document: 'Document', hexagon: 'Hexagon', cylinder: 'Cylinder', triangle: 'Triangle', cross: 'Cross',
  };
  const ObjHead = ({ n, crumbs, onSelect }) => {
    const [edit, setEdit] = useState(null);
    const kind = KIND_LABELS[n.type] || n.type;
    const commit = (raw) => {
      setEdit(null);
      const v = (raw || '').trim();
      if (v && v !== (n.name || '')) scene.patchNode(n.id, { name: v });
    };
    // Ancestor BREADCRUMB (nearest 3; deeper chain elided) — one glance shows
    // where the object sits in the tree, one click selects any ancestor.
    const shown = (crumbs || []).slice(-3);
    const elided = (crumbs || []).length > shown.length;
    return html`<${Fragment}>
      ${shown.length && onSelect ? html`<div class="ins-objcrumbs">
        ${elided ? html`<span class="ins-crumb-ellipsis">… /</span>` : null}
        ${shown.map((c) => html`<${Fragment} key=${c.id}>
          <button class="ins-crumb" title=${'Select ' + (c.name || c.type)} onClick=${() => onSelect(c.id)}>${c.name || KIND_LABELS[c.type] || c.type}</button>
          <span class="ins-crumb-sep">/</span>
        <//>`)}
      </div>` : null}
      <div class="ins-objhead">
        ${edit != null
          ? html`<input class="ins-objname-in" value=${edit} autoFocus
              onChange=${(e) => setEdit(e.target.value)}
              onKeyDown=${(e) => { e.stopPropagation(); if (e.key === 'Enter') commit(edit); else if (e.key === 'Escape') setEdit(null); }}
              onBlur=${() => commit(edit)} />`
          : html`<span class="ins-objname" title="Rename" onClick=${() => setEdit(n.name || '')}>${n.name || kind}</span>`}
        <span class="ins-objkind">${kind}</span>
      </div>
    <//>`;
  };

  // Collapsible section. The chevron toggles internal state; pass a stable
  // `key=${title}` at each call site so collapse stays with the RIGHT section
  // as sections appear/disappear across selections.
  // Field ↔ variable glue for Num inputs: current bound name from n.varBinds,
  // set() through the bindVariable command (validates type, write-through).
  const bindFor = (n, field) => (varsApi && varsApi.bind && n && n.id)
    ? { name: (n.varBinds || {})[field] || null, set: (nm) => varsApi.bind(n.id, field, nm) }
    : null;
  const Row = ({ title, children, onAdd, onRemove, head }) => {
    const [open, setOpen] = useState(true);
    return html`
    <div class=${'ins-sec' + (open ? '' : ' closed')}>
      <div class="ins-sechead">
        <button class="ins-chev" title=${open ? 'Collapse' : 'Expand'} onClick=${() => setOpen((o) => !o)}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>
        </button>
        <span class="ins-secname" onClick=${() => setOpen((o) => !o)}>${title}</span>
        <span class="spacer"></span>
        ${head || null}
        ${onRemove ? html`<button class="ins-mini" title="Remove" onClick=${onRemove}>−</button>` : null}
        ${onAdd ? html`<button class="ins-mini" title="Add" onClick=${onAdd}>+</button>` : null}
      </div>
      ${open ? children : null}
    </div>`;
  };

  const toHex = (c) => /^#[0-9a-f]{6}$/i.test(c || '') ? c : '#888888';
  // Any colour string -> #rrggbb (handles rgb()/rgba() from shadows etc.).
  const asHex = (c) => { if (!c) return null; if (/^#[0-9a-f]{6}$/i.test(c)) return c.toLowerCase(); const m = String(c).match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/); return m ? '#' + [m[1], m[2], m[3]].map((v) => (+v).toString(16).padStart(2, '0')).join('') : null; };
  const clamp01 = (v) => Math.max(0, Math.min(1, v));
  // Colour lerp for inserting a gradient stop with a sensible interpolated hue.
  const hexRgb = (h) => { const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(h || ''); return m ? [parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16)] : [136, 136, 136]; };
  const rgbHex = (r) => '#' + r.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('');
  const colorAtOffset = (sorted, off) => {
    if (!sorted.length) return '#ffffff';
    if (off <= sorted[0].offset) return sorted[0].color;
    if (off >= sorted[sorted.length - 1].offset) return sorted[sorted.length - 1].color;
    let a = sorted[0], b = sorted[sorted.length - 1];
    for (let i = 0; i < sorted.length - 1; i++) { if (off >= sorted[i].offset && off <= sorted[i + 1].offset) { a = sorted[i]; b = sorted[i + 1]; break; } }
    const t = b.offset === a.offset ? 0 : (off - a.offset) / (b.offset - a.offset);
    const ca = hexRgb(a.color), cb = hexRgb(b.color);
    return rgbHex([ca[0] + (cb[0] - ca[0]) * t, ca[1] + (cb[1] - ca[1]) * t, ca[2] + (cb[2] - ca[2]) * t]);
  };

  // RECENT colours — persisted, newest-first, deduped, capped. Committed only on
  // a discrete pick (swatch click / picker close), NEVER during a live scrub -
  // that used to flood the row with a near-identical shade per mouse pixel.
  const RECENT_KEY = 've:recentColors';
  let recentColors = [];
  try { const s = localStorage.getItem(RECENT_KEY); if (s) recentColors = JSON.parse(s).filter((c) => /^#[0-9a-f]{6}$/i.test(c)).slice(0, 14); } catch (_) {}
  const pushRecent = (c) => {
    const lc = asHex(c); if (!lc) return;
    const i = recentColors.indexOf(lc); if (i >= 0) recentColors.splice(i, 1);
    recentColors.unshift(lc);
    if (recentColors.length > 14) recentColors.length = 14;
    try { localStorage.setItem(RECENT_KEY, JSON.stringify(recentColors)); } catch (_) {}
  };
  // DOCUMENT colours — every colour actually used in the design (solid fills,
  // gradient stops, strokes, shadows), deduped. The most useful palette: reuse
  // what is already in the file. Shared across fill/stroke/shadow.
  const collectDocColors = () => {
    const seen = new Set(), out = [];
    const add = (c) => { const h = asHex(c); if (!h || seen.has(h)) return; seen.add(h); out.push(h); };
    try { const all = scene.allNodes(); for (const id in all) { const n = all[id]; if (!n) continue; for (const f of (n.fills || [])) { add(f.color); for (const s of (f.stops || [])) add(s.color); } for (const s of (n.strokes || [])) add(s.color); for (const e of (n.effects || [])) add(e.color); } } catch (_) {}
    return out.filter((c) => !PRESETS.some((p) => p.toLowerCase() === c)).slice(0, 14);
  };
  // Live-apply on scrub (onInput); commit to RECENT only when the picker closes
  // (onBlur) - so one pick adds one recent, not hundreds.
  const ColorIn = ({ value, onChange }) => html`
    <span class="ins-color">
      <input type="color" value=${toHex(value)} onInput=${(e) => onChange(e.target.value)} onBlur=${(e) => pushRecent(e.target.value)} />
    </span>`;

  // ONE color element: a chip (swatch + value) that opens a picker with the
  // native color input, a hex field, and the color VARIABLES. The chip label
  // reads #hex, or $name in purple when bound to a variable.
  // ---- HSV picker math (the SV box + hue strip in the colour popover) ----
  const hexToHsv = (hex) => {
    const m = /^#?(..)(..)(..)/.exec(hex || '#888888');
    const r = (m ? parseInt(m[1], 16) : 136) / 255, g = (m ? parseInt(m[2], 16) : 136) / 255, b = (m ? parseInt(m[3], 16) : 136) / 255;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
    let h = 0;
    if (d) h = mx === r ? ((g - b) / d + (g < b ? 6 : 0)) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return { h: h * 60, s: mx ? d / mx : 0, v: mx };
  };
  const hsvToHex = ({ h, s, v }) => {
    const f = (n9) => {
      const k = (n9 + h / 60) % 6;
      const c = v - v * s * Math.max(0, Math.min(k, 4 - k, 1));
      return Math.round(c * 255).toString(16).padStart(2, '0');
    };
    return '#' + f(5) + f(3) + f(1);
  };

  // `opacity`/`onOpacity` (optional): when the color belongs to a LAYER (a
  // fill, a stroke, a gradient stop, a freeform point), the popover grows an
  // alpha row that edits that layer's opacity — the one place strokes get one.
  const ColorField = ({ value, onChange, varsOk, cmyk, opacity, onOpacity }) => {
    const [open, setOpen] = useState(null); // { x, y } anchor (fixed coords)
    const [draft, setDraft] = useState(null);
    const [err, setErr] = useState(false);
    const isVar = typeof value === 'string' && value[0] === '$';
    const resolved = isVar ? ((varsApi && varsApi.resolve(value.slice(1))) || '#888888') : toHex(value);
    const [, inkBump] = useState(0); // re-read CMYK readouts once the ICC engine lands
    // Shown ink values: the authored sidecar wins; otherwise derive from RGB.
    const inks = Array.isArray(cmyk) && cmyk.length === 4 ? cmyk : rgbToCmyk(resolved);
    const setInk = (i, pct) => {
      const next = inks.map((v, j) => (j === i ? Math.max(0, Math.min(1, pct / 100)) : Math.max(0, Math.min(1, +v || 0))));
      onChange(cmykToRgb(next), { cmyk: next });
      scene.undo.stopCapturing();
    };
    const flash = () => { setErr(true); setTimeout(() => setErr(false), 1200); };
    // HSV picker state — local while interacting, resynced from the value
    // whenever the hex no longer matches (external change / variable pick).
    const [hsv, setHsv] = useState(() => hexToHsv(resolved));
    const hsvRef = useRef(hsv); hsvRef.current = hsv;
    if (hsvToHex(hsvRef.current).toLowerCase() !== (resolved || '').toLowerCase()) {
      const fresh = hexToHsv(resolved);
      // keep the hue when the colour collapses to gray (s or v = 0) so the
      // hue strip doesn't jump to red mid-drag
      if (fresh.s > 0.001 && fresh.v > 0.001) { hsvRef.current = fresh; }
      else { hsvRef.current = { ...fresh, h: hsvRef.current.h }; }
    }
    const applyHsv = (next) => { setHsv(next); hsvRef.current = next; onChange(hsvToHex(next)); };
    const svDrag = (e) => {
      const el = e.currentTarget.closest ? e.currentTarget : e.target;
      const box = el.getBoundingClientRect();
      const at = (ev) => applyHsv({ ...hsvRef.current,
        s: Math.max(0, Math.min(1, (ev.clientX - box.left) / box.width)),
        v: Math.max(0, Math.min(1, 1 - (ev.clientY - box.top) / Math.max(1, box.height))) });
      at(e);
      const mv = (ev) => at(ev);
      const up = () => { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); pushRecent(hsvToHex(hsvRef.current)); scene.undo.stopCapturing(); };
      window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up);
      e.preventDefault();
    };
    const hueDrag = (e) => {
      const box = e.currentTarget.getBoundingClientRect();
      const at = (ev) => applyHsv({ ...hsvRef.current, h: Math.max(0, Math.min(359.9, ((ev.clientX - box.left) / box.width) * 360)) });
      at(e);
      const mv = (ev) => at(ev);
      const up = () => { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); pushRecent(hsvToHex(hsvRef.current)); scene.undo.stopCapturing(); };
      window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up);
      e.preventDefault();
    };
    // input mode: hex | rgb | cmyk (print docs only) — remembered per client
    const [cMode, setCMode] = useState(() => { try { return localStorage.getItem('ve:colorMode') || 'hex'; } catch (_) { return 'hex'; } });
    const pickMode = (m9) => { setCMode(m9); try { localStorage.setItem('ve:colorMode', m9); } catch (_) {} };
    const rgbNow = (() => { const m9 = /^#?(..)(..)(..)/.exec(resolved); return m9 ? [parseInt(m9[1], 16), parseInt(m9[2], 16), parseInt(m9[3], 16)] : [136, 136, 136]; })();
    const setRgb = (i, v9) => {
      const nx = rgbNow.slice(); nx[i] = Math.max(0, Math.min(255, Math.round(+v9 || 0)));
      const hex = '#' + nx.map((c9) => c9.toString(16).padStart(2, '0')).join('');
      onChange(hex); pushRecent(hex); scene.undo.stopCapturing();
    };
    const eyedrop = async () => {
      try {
        const r = await new window.EyeDropper().open();
        if (r && r.sRGBHex) { onChange(r.sRGBHex.toLowerCase()); pushRecent(r.sRGBHex.toLowerCase()); scene.undo.stopCapturing(); }
      } catch (_) { /* dismissed */ }
    };
    const commit = (raw) => {
      const s = String(raw).trim();
      if (varsOk && varsApi && s[0] === '$') {
        const nm = s.slice(1);
        const rec = (varsApi.get().vars || {})[nm];
        if (!rec || (rec.type || 'color') !== 'color') { flash(); return; }
        onChange('$' + nm); scene.undo.stopCapturing(); return;
      }
      const ink = parseCmykLiteral(s);
      if (ink) { onChange(cmykToRgb(ink), { cmyk: ink }); scene.undo.stopCapturing(); return; }
      let h = s.replace(/^#/, '');
      if (/^[0-9a-fA-F]{3}$/.test(h)) h = h.split('').map((c) => c + c).join('');
      // 8-digit hex = #rrggbbaa: the alpha pair drives the LAYER's opacity.
      // Color + opacity ride ONE onChange call — two separate writes race
      // through stale closures and the second clobbers the first (verified:
      // the color write was lost). Sites without onOpacity ignore the tail.
      if (/^[0-9a-fA-F]{8}$/.test(h)) {
        const hex = '#' + h.slice(0, 6).toLowerCase();
        onChange(hex, onOpacity ? { opacity: Math.max(0, Math.min(1, parseInt(h.slice(6), 16) / 255)) } : undefined);
        pushRecent(hex);
        scene.undo.stopCapturing(); return;
      }
      if (/^[0-9a-fA-F]{6}$/.test(h)) { const hex = '#' + h.toLowerCase(); onChange(hex); pushRecent(hex); scene.undo.stopCapturing(); return; }
      if (s !== '') flash();
    };
    // display hex grows the alpha pair whenever the layer is translucent
    const aNow = opacity == null ? 1 : Math.max(0, Math.min(1, opacity));
    const hexShown = onOpacity && aNow < 1
      ? resolved + Math.round(aNow * 255).toString(16).padStart(2, '0')
      : resolved;
    // translucent layers show a SPLIT swatch: solid color / alpha-over-checker
    const rgbaNow = (() => { const m9 = /^#?(..)(..)(..)/.exec(resolved); if (!m9) return 'rgba(136,136,136,' + aNow + ')'; return `rgba(${parseInt(m9[1], 16)},${parseInt(m9[2], 16)},${parseInt(m9[3], 16)},${aNow})`; })();
    const swatchStyle = (onOpacity && aNow < 1 && !isVar)
      ? { background: `linear-gradient(135deg, ${resolved} 0 50%, rgba(0,0,0,0) 50%), linear-gradient(${rgbaNow}, ${rgbaNow}), repeating-conic-gradient(#d4d4d4 0 25%, #ffffff 0 50%) 0 0 / 8px 8px` }
      : { background: resolved };
    const colorVars = varsOk && varsApi ? Object.entries(varsApi.get().vars || {}).filter(([n9, r]) => (r.type || 'color') === 'color' && typeof varsApi.resolve(n9) === 'string').map(([n9]) => n9) : [];
    // The picker anchors to the PANEL, not the row: the panel is outside the
    // inspector's scroll container, so the popover never scrolls away or clips
    // — and it flips ABOVE the chip when the bottom is tight.
    //
    // Use the chip's own `offsetParent`, NOT a hard-coded class. The popover is
    // `position:absolute`, so the browser resolves it against the nearest
    // POSITIONED ancestor — offsetParent is exactly that element, in any host.
    // This used to read `closest('.ve-side')`, a vector-editor-only class: in
    // video-editor it found nothing, fell back to viewport coords, and then got
    // positioned against `.ve-float` instead — so the popover landed outside
    // its panel and the panel's `overflow:auto` clipped it away.
    const toggle = (e) => {
      if (open) { setOpen(null); return; }
      ensureIcc().then((ok) => { if (ok) inkBump((x) => x + 1); });
      const chip = e.currentTarget.getBoundingClientRect();
      // A panel measuring degenerate (mid-relayout, or collapsed) would produce
      // nonsense offsets, so fall back to the viewport in that case.
      const host = e.currentTarget.offsetParent;
      const panel = host && host.clientHeight >= 40 && host.clientWidth >= 40 ? host : null;
      const pr = panel ? panel.getBoundingClientRect() : { left: 0, top: 0, right: window.innerWidth || 800, bottom: window.innerHeight || 600 };
      const H = 430; // popover max box incl padding
      const W = 264; // popover width (matches the injected .ins-cfpop rule)
      // `right`/`bottom` resolve against the containing block's PADDING box, so
      // measure from there — when the panel scrolls (video's inspector does) the
      // padding box is a scrollbar-width narrower than the border box, and using
      // the border box pushes the popover out past the panel edge.
      const padW = panel ? panel.clientWidth : pr.right - pr.left;
      const padRight = panel ? pr.left + panel.clientLeft + padW : pr.right;
      // Align to the chip's right edge, but never let the box hang outside the
      // panel: hosts lay the row out differently (video's chip sits further
      // left than vector's), so a chip-only alignment can overhang the edge.
      const right = Math.min(Math.max(6, padRight - chip.right), Math.max(6, padW - W - 6));
      // Vertical placement is in the panel's PADDING-BOX space, not viewport
      // space. An abspos child of a scrolling panel is positioned against the
      // padding box (height = clientHeight) and scrolls WITH the content, so a
      // viewport-space offset drifts by scrollTop. video-3d's inspector is
      // ~280px tall over ~970px of content, which threw the popover hundreds of
      // px outside the panel. A non-scrolling panel (vector's) has scrollTop 0
      // and clientHeight === height, so this reduces to the previous arithmetic.
      const sTop = panel ? panel.scrollTop : 0;
      const cTop = panel ? panel.clientTop : 0;
      const boxH = panel ? panel.clientHeight : pr.bottom - pr.top;
      const chipTop = chip.top - pr.top - cTop + sTop;
      const chipBottom = chip.bottom - pr.top - cTop + sTop;
      const below = pr.bottom - chip.bottom; // room below within the VISIBLE area
      setOpen(below >= H + 10
        ? { right, top: chipBottom + 6 }
        : { right, bottom: boxH - chipTop + 6 });
    };
    return html`<span class="ins-cf">
      <button class=${'ins-cfchip' + (err ? ' err' : '')} title=${isVar ? 'Bound to the variable ' + value + ' — click to change' : 'Color — click to pick, type hex or bind a variable'} onClick=${toggle}>
        <span class="ins-cfsw" style=${swatchStyle}></span>
        <span class=${'ins-cftx' + (isVar ? ' bound' : '')}>${isVar ? value : hexShown}</span>
      </button>
      ${open ? html`<${Fragment}>
        <div class="ins-cfbd" onClick=${() => setOpen(null)}></div>
        <div class="ins-cfpop" style=${{ right: open.right + 'px', ...(open.top != null ? { top: open.top + 'px' } : { bottom: open.bottom + 'px' }) }}>
          <div class="ins-svbox" style=${{ background: `linear-gradient(to top, #000, transparent), linear-gradient(to right, #fff, hsl(${hsvRef.current.h}, 100%, 50%))` }} onPointerDown=${svDrag}>
            <span class="ins-svdot" style=${{ left: (hsvRef.current.s * 100) + '%', top: ((1 - hsvRef.current.v) * 100) + '%', background: resolved }}></span>
          </div>
          <div class="ins-hue" onPointerDown=${hueDrag}>
            <span class="ins-huedot" style=${{ left: (hsvRef.current.h / 360 * 100) + '%' }}></span>
          </div>
          ${onOpacity ? html`<div class="ins-cfrow" style=${{ alignItems: 'center', gap: '8px' }}>
            <input type="range" min="0" max="100" step="1" value=${Math.round((opacity == null ? 1 : opacity) * 100)}
              style=${{ flex: 1, minWidth: 0, accentColor: 'var(--accent, #9747ff)' }}
              title="Opacity of this fill or stroke layer"
              onInput=${(e) => onOpacity(Math.max(0, Math.min(1, (+e.target.value || 0) / 100)))}
              onPointerUp=${() => scene.undo.stopCapturing()} />
            <span style=${{ flex: '0 0 38px', textAlign: 'right', fontSize: '10.5px', color: 'var(--muted, #6b7080)' }}>${Math.round((opacity == null ? 1 : opacity) * 100)}%</span>
          </div>` : null}
          <div class="ins-cfrow" style=${{ alignItems: 'center', justifyContent: 'space-between' }}>
            <div class="ins-cmode" style=${{ flex: '0 0 auto', width: printColor ? '128px' : '96px' }}>
              ${['hex', 'rgb', ...(printColor ? ['cmyk'] : [])].map((m9) => html`<button key=${m9} class=${cMode === m9 ? 'on' : ''} onClick=${() => pickMode(m9)}>${m9.toUpperCase()}</button>`)}
            </div>
            ${window.EyeDropper ? html`<button class="ins-eyed" title="Pick a color from anywhere on screen" onClick=${eyedrop}>${Fsvg('pipette')}</button>` : null}
          </div>
          ${cMode === 'hex' || isVar ? html`<div class="ins-cfrow"><input class=${'ins-cfhex' + (err ? ' err' : '')} style=${{ flex: 1, minWidth: 0 }} title="Hex — add a fourth pair for opacity (#rrggbbaa)" value=${draft != null ? draft : (isVar ? value : hexShown)}
            onChange=${(e) => setDraft(e.target.value)}
            onFocus=${(e) => { try { e.target.select(); } catch (_) {} }}
            onBlur=${(e) => { if (draft != null) { commit(e.target.value); setDraft(null); } }}
            onKeyDown=${(e) => { e.stopPropagation(); if (e.key === 'Enter') { e.preventDefault(); commit(e.target.value); setDraft(null); } else if (e.key === 'Escape') { e.preventDefault(); setDraft(null); setOpen(null); } }} /></div>` : null}
          ${cMode === 'rgb' && !isVar ? html`<div class="ins-cfrow">${['R', 'G', 'B'].map((ch9, i) => html`<label key=${ch9} class="ins-cnum"><span>${ch9}</span>
            <input type="number" min="0" max="255" value=${rgbNow[i]} onKeyDown=${(e) => e.stopPropagation()} onChange=${(e) => setRgb(i, e.target.value)} /></label>`)}</div>` : null}
          ${cMode === 'cmyk' && !isVar && printColor ? html`<div class="ins-cfrow ins-cfcmyk" title="Ink coverage for print. Editing a channel makes CMYK the authored color: the exact values go to the print PDF export.">
            ${['C', 'M', 'Y', 'K'].map((ch, i) => html`<label key=${ch} class="ins-cfink"><span>${ch}</span>
              <input type="number" min="0" max="100" value=${Math.round((inks[i] || 0) * 100)}
                onKeyDown=${(e) => { e.stopPropagation(); if (e.key === 'Enter') { setInk(i, +e.target.value); } }}
                onChange=${(e) => setInk(i, +e.target.value)} /></label>`)}
            ${printColor && Array.isArray(cmyk) ? html`<span class="ins-cftag" title="This color is authored in CMYK">ink</span>` : null}
          </div>` : null}
          ${isVar ? html`<button class="ins-cfunbind" onClick=${() => { onChange(resolved); scene.undo.stopCapturing(); }}>Unbind ${value}</button>` : null}
          ${colorVars.length ? html`<${Fragment}>
            <div class="ins-swlabel">Variables</div>
            ${colorVars.map((n9) => html`<button key=${n9} class=${'ins-cfvar' + (isVar && value === '$' + n9 ? ' on' : '')} onClick=${() => { onChange('$' + n9); scene.undo.stopCapturing(); setOpen(null); }}>
              <span class="ins-cfsw" style=${{ background: (varsApi && varsApi.resolve(n9)) || '#888888' }}></span>
              <span>$${n9}</span>
            </button>`)}
          <//>` : null}
          <${Swatches} onPick=${(c9, ex9) => onChange(c9, ex9)} />
        </div>
      <//>` : null}
    </span>`;
  };

  function Swatches({ onPick }) {
    const pick = (c, ex) => { pushRecent(c); onPick(c, ex); }; // a swatch click IS a commit
    const docColors = collectDocColors();
    // installed PALETTES (swatch packs): a segment row appears only once one
    // is installed — progressive disclosure, no bloat when there are none.
    const packs = palettesApi ? palettesApi.list() : [];
    const [palId, setPalId] = useState(() => { try { return localStorage.getItem('ve:palette') || ''; } catch (_) { return ''; } });
    const [q, setQ] = useState('');
    const choose = (id) => { setPalId(id); setQ(''); try { localStorage.setItem('ve:palette', id); } catch (_) {} };
    const active = palId && packs.find((p) => p.id === palId) ? palettesApi.get(palId) : null;
    const swrow = (list, cls) => html`<div class="ins-swrow">${list.map((c) => html`<button key=${cls + c} class="ins-swatch" title=${c} style=${{ background: c }} onClick=${() => pick(c)}></button>`)}</div>`;
    const palColors = active ? active.groups.flatMap((g) => g.colors).filter((c) => !q || (c.n || '').toLowerCase().includes(q.toLowerCase())) : [];
    return html`<div class="ins-swatches">
      ${packs.length ? html`<div class="ins-swrow" style=${{ gap: '4px', flexWrap: 'wrap' }}>
        <button class=${'ins-mini'} style=${{ width: 'auto', padding: '2px 8px', fontSize: '10px', fontWeight: 600, ...(palId ? {} : { color: 'var(--accent, #6d28d9)' }) }} onClick=${() => choose('')}>Design</button>
        ${packs.map((p) => html`<button key=${p.id} class="ins-mini" title=${p.name} style=${{ width: 'auto', padding: '2px 8px', fontSize: '10px', fontWeight: 600, ...(palId === p.id ? { color: 'var(--accent, #6d28d9)' } : {}) }} onClick=${() => choose(p.id)}>${p.name.slice(0, 14)}</button>`)}
      </div>` : null}
      ${active ? html`<${Fragment}>
        ${palColors.length > 64 || q ? html`<input class="ins-tin" placeholder="Search ${palColors.length} colours" value=${q} onKeyDown=${(e) => e.stopPropagation()} onInput=${(e) => setQ(e.target.value)} style=${{ width: '100%', marginBottom: '4px' }} />` : null}
        <div class="ins-swrow" style=${{ maxHeight: '132px', overflowY: 'auto', flexWrap: 'wrap' }}>
          ${palColors.slice(0, 256).map((c, i) => html`<button key=${'k' + i} class="ins-swatch" title=${c.n + ' · ' + c.c + (c.cmyk ? ' · C' + Math.round(c.cmyk[0] * 100) + ' M' + Math.round(c.cmyk[1] * 100) + ' Y' + Math.round(c.cmyk[2] * 100) + ' K' + Math.round(c.cmyk[3] * 100) : '')} style=${{ background: c.c }}
            onClick=${() => pick(c.c, c.cmyk ? { cmyk: c.cmyk } : undefined)}></button>`)}
        </div>
      <//>` : html`<${Fragment}>
        ${swrow(PRESETS, 'p')}
        ${docColors.length ? html`<${Fragment}><div class="ins-swlabel">In this design</div>${swrow(docColors, 'd')}<//>` : null}
        ${recentColors.length ? html`<${Fragment}><div class="ins-swlabel">Recent</div>${swrow(recentColors, 'r')}<//>` : null}
      <//>`}
      ${palettesApi ? html`<div class="ins-swrow" style=${{ gap: '6px', marginTop: '2px' }}>
        <button class="ins-mini" style=${{ width: 'auto', padding: '2px 8px', fontSize: '10px' }} title="Save every colour used in this design as a reusable palette" onClick=${() => palettesApi.saveDoc(docColors)}>Save as palette</button>
        <button class="ins-mini" style=${{ width: 'auto', padding: '2px 8px', fontSize: '10px' }} title="Import a .ase / .gpl / .soc palette file (Adobe, GIMP, Inkscape, LibreOffice)" onClick=${() => palettesApi.importFile()}>Import…</button>
        ${palId && palettesApi.publish ? html`<button class="ins-mini" style=${{ width: 'auto', padding: '2px 8px', fontSize: '10px' }} title="Share this palette to the community library (private until you publish it from the Library tab)" onClick=${() => palettesApi.publish(palId)}>Share…</button>` : null}
      </div>` : null}
    </div>`;
  }

  // A compact circular angle dial (Figma/Framer style) - drag the handle around
  // the rim to set a linear gradient's direction. Angle convention matches the
  // renderer: 90 = left->right horizontal (see render.js linearGradient).
  const AngleDial = ({ value, onChange }) => {
    const ref = useRef(null);
    const set = (e) => {
      const el = ref.current; if (!el) return;
      const r = el.getBoundingClientRect();
      let a = Math.atan2(e.clientY - (r.top + r.height / 2), e.clientX - (r.left + r.width / 2)) * 180 / Math.PI + 90;
      onChange(((Math.round(a) % 360) + 360) % 360);
    };
    const down = (e) => { e.preventDefault(); try { e.currentTarget.setPointerCapture(e.pointerId); } catch (_) {} if (ref.current) ref.current._d = true; set(e); };
    const move = (e) => { if (ref.current && ref.current._d) set(e); };
    const up = () => { if (ref.current && ref.current._d) { ref.current._d = false; scene.undo.stopCapturing(); } };
    const dx = Math.cos((value - 90) * Math.PI / 180), dy = Math.sin((value - 90) * Math.PI / 180);
    return html`<div class="ins-dial" ref=${ref} title="Drag to set the gradient angle"
      onPointerDown=${down} onPointerMove=${move} onPointerUp=${up} onPointerCancel=${up}>
      <span class="ins-dial-line" style=${{ transform: `rotate(${value - 90}deg)` }}></span>
      <span class="ins-dial-h" style=${{ left: (50 + dx * 40) + '%', top: (50 + dy * 40) + '%' }}></span>
    </div>`;
  };

  // Figma/Framer-grade gradient editor: an interactive ramp whose stops are
  // DRAGGABLE handles sitting on the bar (drag = reposition, click empty = add a
  // stop with an interpolated colour), plus a focused editor for the SELECTED
  // stop (colour, hex, position, opacity, delete) and an angle dial for linear.
  const GradientEditor = ({ f, stops, set }) => {
    const [sel, setSel] = useState(stops.length - 1);
    const trackRef = useRef(null);
    const dragRef = useRef(null);
    const stopsRef = useRef(stops); stopsRef.current = stops;
    const si = Math.max(0, Math.min(sel, stops.length - 1));
    const sstop = stops[si] || stops[0];
    const sorted = stops.slice().sort((a, b) => a.offset - b.offset);
    const rampCss = `linear-gradient(90deg, ${sorted.map((s) => `${s.color} ${(s.offset * 100).toFixed(1)}%`).join(', ')})`;
    const offAt = (clientX) => { const r = trackRef.current.getBoundingClientRect(); return clamp01((clientX - r.left) / r.width); };
    const sortKeepingSel = (arr, moved) => { const ns = arr.slice().sort((a, b) => a.offset - b.offset); return { ns, ni: Math.max(0, ns.indexOf(moved)) }; };
    const thumbDown = (i) => (e) => {
      e.stopPropagation(); e.preventDefault();
      try { e.currentTarget.setPointerCapture(e.pointerId); } catch (_) {}
      setSel(i); dragRef.current = { i };
    };
    const move = (e) => {
      if (!dragRef.current) return;
      const cur = stopsRef.current.slice();
      const moved = { ...cur[dragRef.current.i], offset: offAt(e.clientX) };
      cur[dragRef.current.i] = moved;
      const { ns, ni } = sortKeepingSel(cur, moved);
      dragRef.current.i = ni; setSel(ni);
      set({ stops: ns });
    };
    const up = () => { if (dragRef.current) { dragRef.current = null; scene.undo.stopCapturing(); } };
    const addAt = (clientX) => {
      const off = offAt(clientX);
      const moved = { offset: off, color: colorAtOffset(sorted, off), opacity: 1 };
      const { ns, ni } = sortKeepingSel([...stops, moved], moved);
      setSel(ni); set({ stops: ns }); scene.undo.stopCapturing();
    };
    const updSel = (p) => { const ns = stops.slice(); ns[si] = { ...ns[si], ...p }; set({ stops: ns }); };
    const delSel = () => { if (stops.length <= 2) return; set({ stops: stops.filter((_, j) => j !== si) }); setSel(Math.max(0, si - 1)); scene.undo.stopCapturing(); };
    const reverse = () => { set({ stops: stops.map((s) => ({ ...s, offset: +(1 - s.offset).toFixed(4) })).sort((a, b) => a.offset - b.offset) }); scene.undo.stopCapturing(); };
    return html`<div class="ins-grad2">
      <div class="ins-ramp" ref=${trackRef} title="Click to add a stop"
        onPointerMove=${move} onPointerUp=${up} onPointerCancel=${up}
        onPointerDown=${(e) => { if (e.target === trackRef.current || (e.target.classList && e.target.classList.contains('ins-ramp-fill'))) addAt(e.clientX); }}>
        <div class="ins-ramp-fill" style=${{ background: rampCss }}></div>
        ${stops.map((s, i) => html`<button key=${i} class=${'ins-gstop' + (i === si ? ' sel' : '')} style=${{ left: (s.offset * 100) + '%' }}
          onPointerDown=${thumbDown(i)} title=${Math.round(s.offset * 100) + '%'}>
          <span class="ins-gstop-c" style=${{ background: s.color }}></span>
        </button>`)}
      </div>
      <div class="ins-grow">
        <${ColorField} value=${sstop.color} onChange=${(c, ex) => updSel({ color: c, ...(ex && ex.opacity != null ? { opacity: ex.opacity } : {}) })} varsOk=${true}
          opacity=${sstop.opacity} onOpacity=${(v) => updSel({ opacity: v })} />
        <${Num} suf="%" value=${Math.round(sstop.offset * 100)} min=${0} onChange=${(v) => updSel({ offset: clamp01(v / 100) })} w="56px" title="Stop position" />
        <button class="ins-mini" title="Delete stop" onClick=${delSel} disabled=${stops.length <= 2}>−</button>
      </div>
      <div class="ins-grow">
        <span class="spacer"></span>
        <button class="ins-gbtn" title="Reverse the stop order" onClick=${reverse}>Reverse</button>
      </div>
      ${(f.type === 'linear' || f.type === 'angular') ? html`<div class="ins-grow ins-gangle">
        <${AngleDial} value=${f.angle == null ? (f.type === 'angular' ? 0 : 90) : f.angle} onChange=${(v) => set({ angle: v })} />
        <${Num} label="Angle" suf="°" value=${Math.round(f.angle == null ? (f.type === 'angular' ? 0 : 90) : f.angle)} onChange=${(v) => set({ angle: ((Math.round(v) % 360) + 360) % 360 })} />
      </div>` : null}
      ${(f.type === 'radial' || f.type === 'angular' || f.type === 'diamond') ? html`<div class="ins-grow">
        <${Num} label="CX" suf="%" title="Centre X" value=${Math.round((f.cx == null ? 0.5 : f.cx) * 100)} onChange=${(v) => set({ cx: clamp01(v / 100) })} />
        <${Num} label="CY" suf="%" title="Centre Y" value=${Math.round((f.cy == null ? 0.5 : f.cy) * 100)} onChange=${(v) => set({ cy: clamp01(v / 100) })} />
        ${f.type === 'radial' ? html`<${Num} label="R" suf="%" title="Radius" value=${Math.round((f.r == null ? 0.5 : f.r) * 100)} onChange=${(v) => set({ r: Math.max(0.01, Math.min(2, v / 100)) })} />` : null}
      </div>` : null}
    </div>`;
  };

  // ------------------------------------------------------------ sections ----

  // CSS preview of one paint layer for the layer-list swatch.
  const paintPreviewCss = (f) => {
    if (!f) return '#888888';
    if (f.type === 'pattern') {
      const ink = (typeof f.ink === 'string' && f.ink[0] === '$' && varsApi) ? (varsApi.resolve(f.ink.slice(1)) || '#1f2430') : (f.ink || '#1f2430');
      return `repeating-linear-gradient(45deg, ${ink} 0 2px, ${f.bg || 'transparent'} 2px 6px)`;
    }
    if (f.type === 'freeform') {
      const cs = (f.points || []).slice(0, 4).map((p) => p.color || '#888888');
      return cs.length >= 2 ? `linear-gradient(120deg, ${cs.join(', ')})` : (cs[0] || '#888888');
    }
    if (['linear', 'radial', 'angular', 'diamond'].includes(f.type)) {
      const ss = (f.stops || []).slice().sort((a, b) => a.offset - b.offset)
        .map((s) => `${s.color} ${(s.offset * 100).toFixed(0)}%`).join(', ');
      if (f.type === 'radial') return `radial-gradient(circle, ${ss})`;
      if (f.type === 'angular') return `conic-gradient(${ss})`;
      if (f.type === 'diamond') return `conic-gradient(from 45deg, ${ss})`; // approximation for the 16px swatch
      return `linear-gradient(135deg, ${ss})`;
    }
    if (typeof f.color === 'string' && f.color[0] === '$' && varsApi) return varsApi.resolve(f.color.slice(1)) || '#888888';
    return f.color || '#888888';
  };

  // A stacked paint list (Figma-style, topmost first) shared by Fill + Stroke:
  // rows select a layer for the editor below; eye toggles visibility; − removes.
  const PaintList = ({ layers, sel, onSel, onToggle, onRemove, label }) => html`<div class="ins-paints">
    ${layers.map((pf, i) => ({ pf, i })).reverse().map(({ pf, i }) => html`<div key=${i}
      class=${'ins-paintrow' + (i === sel ? ' sel' : '') + (pf.visible === false ? ' off' : '')} onClick=${() => onSel(i)}>
      <span class="ins-paintsw" style=${{ background: paintPreviewCss(pf) }}></span>
      <span class="ins-paintlbl">${label(pf)}</span>
      <span class="spacer"></span>
      <button class="ins-mini" title=${pf.visible === false ? 'Show' : 'Hide'} onClick=${(e) => { e.stopPropagation(); onToggle(i); }}>${Fsvg(pf.visible === false ? 'eyeoff' : 'eye')}</button>
      <button class="ins-mini" title="Remove" onClick=${(e) => { e.stopPropagation(); onRemove(i); }}>−</button>
    </div>`)}
  </div>`;

  // Named STYLE row (color/effect/grid): pick applies, ＋ saves the node's
  // current value as a new style, • marks drift from the applied style.
  function StyleRow({ kind, n, patch }) {
    if (!stylesApi) return null;
    const S = stylesApi.get()[kind] || {};
    const ids = Object.keys(S);
    const cur = (n.styleRefs || {})[kind] || '';
    const drift = cur && S[cur] ? stylesApi.drift(kind, n, S[cur].value) : false;
    if (!ids.length && !cur) return html`<div class="ins-row" style=${{ marginBottom: '2px' }}>
      <button class="ins-mini" style=${{ fontSize: '10.5px', width: 'auto', padding: '2px 8px' }} title=${'Save the current ' + kind + ' as a reusable style'}
        onClick=${() => { const nm = 'Style ' + (ids.length + 1); stylesApi.run('defineStyle', { kind, name: nm, from: n.id }); scene.undo.stopCapturing(); }}>＋ style</button>
    </div>`;
    return html`<div class="ins-row" style=${{ marginBottom: '2px' }}>
      <select class="ins-select" style=${{ flex: 1 }} value=${cur} title=${drift ? 'Edited since the style was applied' : 'Apply a named style'}
        onChange=${(e) => { const v = e.target.value; if (v) stylesApi.run('applyStyle', { id: n.id, styleId: v }); else patch({ styleRefs: { ...(n.styleRefs || {}), [kind]: undefined } }); scene.undo.stopCapturing(); }}>
        <option value="">${kind[0].toUpperCase() + kind.slice(1)} style…</option>
        ${ids.map((sid) => html`<option key=${sid} value=${sid}>${S[sid].name}${sid === cur && drift ? ' •' : ''}</option>`)}
      </select>
      ${cur && drift ? html`<button class="ins-mini" title="Update the style FROM this node (every user of the style follows)" onClick=${() => { stylesApi.run('defineStyle', { kind, styleId: cur, from: n.id }); scene.undo.stopCapturing(); }}><${Fsvg} k="save" /></button>` : null}
      <button class="ins-mini" title=${'Save current ' + kind + ' as a NEW style'} onClick=${() => { stylesApi.run('defineStyle', { kind, name: 'Style ' + (ids.length + 1), from: n.id }); scene.undo.stopCapturing(); }}>+</button>
    </div>`;
  }

  // ---- WIDTH PROFILE: Illustrator-style variable width, edited directly.
  // The graph IS the stroke silhouette (top edge + its mirror), so what you
  // drag is what the brush does. Drag a handle to move it, click the ribbon to
  // add one, double-click a handle to remove it. The two end handles keep
  // their position and only move in width — a profile always spans the path.
  const PROFILE_MENU = [['even', 'Even'], ['in', 'Ease in'], ['out', 'Ease out'], ['both', 'Swell'],
    ['belly', 'Belly'], ['waist', 'Waist'], ['leaf', 'Leaf'], ['pulse', 'Pulse']];
  const sameProfile = (a, b) => a.length === b.length && a.every((q, i) => Math.abs(q.u - b[i].u) < 1e-3 && Math.abs(q.w - b[i].w) < 1e-3);
  /** Which preset (if any) a stored profile matches — so the menu can show it. */
  const profileKey = (prof) => {
    const pts = normalizeProfile(prof);
    if (!pts) return 'even';
    for (const [k] of PROFILE_MENU) { const pre = normalizeProfile(PROFILE_PRESETS[k]); if (pre && sameProfile(pts, pre)) return k; }
    return 'custom';
  };
  function WidthProfile({ value, onChange, onCommit }) {
    const boxRef = useRef(null);
    const dragRef = useRef(null);
    const [sel, setSel] = useState(-1);
    const pts = normalizeProfile(value) || normalizeProfile(PROFILE_PRESETS.even);
    const H = 46, PADY = 5;                       // graph box, px
    const yOf = (w) => H / 2 - (w / 2) * (H / 2 - PADY);
    const wOf = (y) => Math.max(0, Math.min(2, ((H / 2 - y) / (H / 2 - PADY)) * 2));
    const rect = () => (boxRef.current ? boxRef.current.getBoundingClientRect() : { left: 0, top: 0, width: 1, height: H });
    const uOf = (clientX) => { const r = rect(); return Math.max(0, Math.min(1, (clientX - r.left) / Math.max(1, r.width))); };
    const yAt = (clientY) => { const r = rect(); return ((clientY - r.top) / Math.max(1, r.height)) * H; };
    // the ribbon: top edge left→right, then the mirrored bottom edge back
    const f = profileFn(pts);
    const N = 64;
    let dTop = '', dBot = '';
    for (let i = 0; i <= N; i++) {
      const u = i / N, x = (u * 100).toFixed(2), w = f(u);
      dTop += (i ? 'L' : 'M') + x + ' ' + yOf(w).toFixed(2);
      dBot = 'L' + x + ' ' + (H - yOf(w)).toFixed(2) + dBot;
    }
    const commit = (next) => onChange(next.map((q) => ({ u: +q.u.toFixed(4), w: +q.w.toFixed(3) })));
    const move = (e) => {
      const d = dragRef.current; if (!d) return;
      e.preventDefault();
      const next = pts.map((q) => ({ ...q }));
      const i = d.i;
      if (i > 0 && i < next.length - 1) {
        const lo = next[i - 1].u + 0.01, hi = next[i + 1].u - 0.01;
        next[i].u = Math.max(lo, Math.min(hi, uOf(e.clientX)));
      }
      next[i].w = wOf(yAt(e.clientY));
      commit(next);
    };
    const up = () => { if (dragRef.current) { dragRef.current = null; onCommit && onCommit(); } };
    const addAt = (clientX, clientY) => {
      if (pts.length >= MAX_PROFILE_POINTS) return;
      const u = uOf(clientX);
      const next = [...pts.map((q) => ({ ...q })), { u, w: wOf(yAt(clientY)) }].sort((a, b) => a.u - b.u);
      setSel(next.findIndex((q) => q.u === u));
      commit(next); onCommit && onCommit();
    };
    const removeAt = (i) => {
      if (i <= 0 || i >= pts.length - 1) return;   // ends stay
      commit(pts.filter((_, j) => j !== i)); setSel(-1); onCommit && onCommit();
    };
    return html`<div class="ins-wprof" ref=${boxRef} style=${{ height: H + 'px' }}
      title="Stroke width along the path. Drag a handle, click to add one, double-click to remove."
      onPointerMove=${move} onPointerUp=${up} onPointerCancel=${up}
      onPointerDown=${(e) => { if (e.target === boxRef.current || (e.target.tagName === 'path' && e.target.getAttribute('class') === 'wp-band') || e.target.tagName === 'svg') addAt(e.clientX, e.clientY); }}>
      <svg viewBox=${'0 0 100 ' + H} preserveAspectRatio="none" style=${{ height: H + 'px' }}>
        <line class="wp-axis" x1="0" y1=${H / 2} x2="100" y2=${H / 2} />
        <path class="wp-band" d=${dTop + dBot + 'Z'} />
      </svg>
      ${pts.map((q, i) => html`<span key=${i} class=${'wp-pt' + (i === sel ? ' sel' : '')}
        style=${{ left: (q.u * 100) + '%', top: yOf(q.w) + 'px' }}
        title=${Math.round(q.u * 100) + '% along \u00b7 ' + Math.round(q.w * 100) + '% wide'}
        onPointerDown=${(e) => { e.stopPropagation(); e.preventDefault(); dragRef.current = { i }; setSel(i); if (e.currentTarget.setPointerCapture) e.currentTarget.setPointerCapture(e.pointerId); }}
        onPointerMove=${move} onPointerUp=${up}
        onDblClick=${(e) => { e.stopPropagation(); removeAt(i); }}></span>`)}
    </div>`;
  }

  /** Width row: preset menu + the live curve. Presets seed the points, so
   *  picking one and then dragging is the normal way to build a custom shape. */
  function ProfileBlock({ s, set }) {
    const def0 = (brushesApi.defaultsOf && brushesApi.defaultsOf(s.brush)) || {};
    const prof = (s.brushOpts && s.brushOpts.profile) || def0.profile || 'even';
    const key = profileKey(prof);
    const put = (v) => set({ brushOpts: { ...(s.brushOpts || {}), profile: v } });
    return html`<${Fragment}>
      <div class="ins-row" style=${{ alignItems: 'center' }}>
        <span class="ins-tlbl" style=${{ fontSize: '10.5px' }} title="How thick the brush is at each point along the path">Width</span>
        <select class="ins-select" style=${{ flex: 1, minWidth: 0 }} value=${key}
          onChange=${(e) => { const v = e.target.value; if (v === 'custom') put(normalizeProfile(prof) || PROFILE_PRESETS.even); else put(PROFILE_PRESETS[v].map((q) => ({ ...q }))); scene.undo.stopCapturing(); }}>
          ${PROFILE_MENU.map(([k, l]) => html`<option key=${k} value=${k}>${l}</option>`)}
          ${key === 'custom' ? html`<option value="custom">Custom</option>` : null}
        </select>
        <button class="ins-mini" title="Reverse the profile end for end" onClick=${() => {
          const pts = normalizeProfile(prof) || PROFILE_PRESETS.even;
          put(pts.map((q) => ({ u: +(1 - q.u).toFixed(4), w: q.w })).reverse()); scene.undo.stopCapturing();
        }}><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m17 2 4 4-4 4"/><path d="M3 11v-1a4 4 0 0 1 4-4h14"/><path d="m7 22-4-4 4-4"/><path d="M21 13v1a4 4 0 0 1-4 4H3"/></svg></button>
      </div>
      <div class="ins-row"><${WidthProfile} value=${prof} onChange=${put} onCommit=${() => scene.undo.stopCapturing()} /></div>
    <//>`;
  }

  // ---- BRUSH picker: chip with a LIVE S-curve preview; the popover grid
  // renders every brush the same way (no thumbnails to generate). "New from
  // selection" bakes the selected artwork into a document brush on the spot.
  const BrushPreview = ({ refId, w = 88, h = 40 }) => {
    const specs = brushesApi.preview(refId);
    if (!specs) return html`<span class="ins-empty" style=${{ padding: 0 }}>?</span>`;
    return html`<svg viewBox="0 0 88 44" width=${w} height=${h} style=${{ display: 'block' }}>
      ${specs.map((sp, i) => html`<path key=${i} d=${sp.d} transform=${sp.transform || undefined}
        fill=${sp.fill === 'none' ? 'none' : sp.fill} fill-rule=${sp.fillRule || 'nonzero'}
        stroke=${sp.stroke === 'none' ? 'none' : sp.stroke} stroke-width=${sp.sw || 0} opacity=${sp.op == null ? 1 : sp.op} />`)}
    </svg>`;
  };
  function BrushRow({ n, s, ix, set, brushed }) {
    const [open, setOpen] = useState(false);
    const list = brushesApi.list();
    const cur = list.find((b) => b.ref === s.brush) || null;
    const pick = (ref) => {
      if (!ref) set({ brush: null, brushOpts: null });
      // A brush arrives with the spacing, jitter and width profile its author
      // tuned it for; only the scatter seed carries over, so picking a brush
      // shows what that brush actually looks like rather than the last one's
      // settings wearing new artwork.
      else set({ brush: ref, brushOpts: { ...((brushesApi.defaultsOf && brushesApi.defaultsOf(ref)) || {}), seed: (s.brushOpts && s.brushOpts.seed) || ((Math.abs(String(n.id).split('').reduce((a9, c9) => (a9 * 31 + c9.charCodeAt(0)) | 0, 7)) % 90000) + 1) } });
      setOpen(false);
      scene.undo.stopCapturing();
    };
    return html`<${Fragment}>
      <div class="ins-row" style=${{ alignItems: 'center' }}>
        <button class="ins-btn" style=${{ flex: 1, minWidth: 0, display: 'flex', alignItems: 'center', gap: '6px', padding: '2px 8px', overflow: 'hidden' }}
          title=${cur ? cur.name : 'Choose a brush'} onClick=${() => setOpen((o) => !o)}>
          ${cur ? html`<${BrushPreview} refId=${cur.ref} w=${52} h=${22} />` : null}
          <span style=${{ flex: 1, textAlign: 'left', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontSize: '11px' }}>${cur ? cur.name : 'None'}</span>
          <span class="ins-chev">▾</span>
        </button>
        ${brushed ? html`<button class="ins-mini" style=${{ width: 'auto', padding: '2px 8px', fontSize: '10px' }} title="Convert the brushed stroke into ordinary editable paths: keeps the exact look, removes the live brush" onClick=${() => brushesApi.expand(n.id, ix)}>To paths</button>` : null}
      </div>
      ${open ? html`<div class="ins-swatches" style=${{ maxHeight: '250px', overflowY: 'auto' }}>
        <button class="ins-styleopt" onClick=${() => pick(null)}><b>None</b></button>
        ${bySource(list).map(([src, items]) => html`<${Fragment} key=${'bs-' + src}>
          <div class="ins-swlabel" title=${src === 'Built-in' ? 'Ships with the app' : 'From the installed library pack ' + src}>${src}</div>
          ${items.map((b) => html`<button key=${b.ref} class="ins-styleopt" style=${{ display: 'flex', alignItems: 'center', gap: '8px', outline: s.brush === b.ref ? '2px solid var(--accent, #9747ff)' : 'none', borderRadius: '6px' }}
            title=${b.name + ' \u00b7 ' + b.type + ' \u00b7 ' + src} onClick=${() => pick(b.ref)}>
            <${BrushPreview} refId=${b.ref} w=${72} h=${30} />
            <span style=${{ flex: 1, textAlign: 'left', fontSize: '11px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>${b.name}</span>
          </button>`)}
        <//>`)}
        ${brushesApi.makeFromSelection ? html`<button class="ins-styleopt" title="Bake the selected artwork into a new brush (saved in this document, publishable from the Library tab)"
          onClick=${async () => { const r = await brushesApi.makeFromSelection('art'); if (r && r.ref) pick(r.ref); else if (r && r.error) console.warn('[inspector] make brush:', r.error); }}>
          <b>＋ New from selection</b>
        </button>` : null}
        ${brushesApi.publish ? html`<button class="ins-styleopt" title="Share this document's brushes to the community library" onClick=${() => { brushesApi.publish(); setOpen(false); }}>
          <b>Share to library…</b>
        </button>` : null}
      </div>` : null}
    <//>`;
  }

  /** Group picker entries by their `src` (built-ins, then each installed pack
   *  under its own name). Order of first appearance is preserved, so built-ins
   *  stay on top and installed libraries follow in install order. */
  const bySource = (list) => {
    const order = [], groups = new Map();
    for (const it of list || []) {
      const k = it.src || 'Other';
      if (!groups.has(k)) { groups.set(k, []); order.push(k); }
      groups.get(k).push(it);
    }
    return order.map((k) => [k, groups.get(k)]);
  };

  // ---- PATTERN fill editor: tile chip + picker grid + scale/rotate/stagger
  // + ink/bg. Live cells render the REAL tile (a mini <svg>), no thumbnails.
  function PatternBlock({ f, set, kf = null }) {
    // track-aware helpers: display the sampled value when keyed; writes go to
    // the key at the playhead when keyed, else to the resting base
    const kv = (p, base) => (kf && kf.keyed(p) ? kf.sample(p, base) : base);
    const kw = (p, stored) => { if (kf && kf.write(p, stored, false)) { return true; } return false; };
    const [open, setOpen] = useState(false);
    const list = patternsApi.list();
    const cur = list.find((p) => p.ref === f.ref) || null;
    const genDef = patternsApi.genDef ? patternsApi.genDef(f.ref) : null;
    const tileSvg = (ref, gp, size = 40, flex = false) => {
      const t = patternsApi.tile(ref, gp);
      if (!t) return html`<span class="ins-swatch" style=${{ width: size + 'px', height: size + 'px' }}></span>`;
      const reps = Math.max(1, Math.ceil(size / Math.max(t.w, t.h) * 1.5));
      const cells = [];
      for (let r = 0; r < Math.min(3, reps); r++) for (let c = 0; c < Math.min(3, reps); c++) cells.push({ x: c * t.w, y: r * t.h });
      return html`<svg viewBox=${`0 0 ${t.w * Math.min(3, reps)} ${t.h * Math.min(3, reps)}`} width=${flex ? '100%' : size} height=${size} preserveAspectRatio="xMidYMid slice" style=${{ display: 'block', borderRadius: '5px', border: '1px solid var(--line, rgba(0,0,0,.1))', background: '#fff' }}>
        ${cells.map((cl, i) => t.src
          ? html`<image key=${i} href=${t.src} x=${cl.x} y=${cl.y} width=${t.w} height=${t.h} preserveAspectRatio="none" />`
          : html`<g key=${i} transform=${`translate(${cl.x} ${cl.y})`}>${t.paths.map((p, j) => html`<path key=${j} d=${p.d} fill=${p.fill == null ? 'none' : (p.tint ? (f.ink || '#1f2430') : p.fill)} fill-rule=${p.fillRule || 'nonzero'} stroke=${p.stroke ? (p.tint ? (f.ink || '#1f2430') : p.stroke) : 'none'} stroke-width=${p.sw || 0} />`)}</g>`)}
      </svg>`;
    };
    return html`<${Fragment}>
      <div class="ins-row" style=${{ alignItems: 'center' }}>
        <span style=${{ cursor: 'pointer', display: 'inline-flex' }} title="Choose a pattern" onClick=${() => setOpen((o) => !o)}>${tileSvg(f.ref, f.genParams, 30)}</span>
        <span class="ins-tlbl" style=${{ flex: 1, cursor: 'pointer' }} onClick=${() => setOpen((o) => !o)}>${(cur && cur.name) || 'Pattern…'}</span>
      </div>
      ${open ? html`<${Fragment}>
        <div class="ins-swatches" style=${{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '6px', padding: '4px 3px', maxHeight: '230px', overflowY: 'auto' }}>
          ${bySource(list).map(([src, items]) => html`<${Fragment} key=${'ps-' + src}>
            <div class="ins-swlabel" style=${{ gridColumn: '1 / -1' }} title=${src === 'Generators' ? 'Parametric, built in' : src === 'Stock' ? 'Ships with the app' : 'From the installed library pack ' + src}>${src}</div>
            ${items.map((p) => html`<span key=${p.ref} title=${p.name + ' · ' + src} style=${{ cursor: 'pointer', display: 'block', outline: p.ref === f.ref ? '2px solid var(--accent, #9747ff)' : 'none', outlineOffset: '1px', borderRadius: '6px' }}
              onClick=${() => { set({ ref: p.ref, genParams: undefined }); setOpen(false); scene.undo.stopCapturing(); }}>${tileSvg(p.ref, null, 46, true)}</span>`)}
          <//>`)}
        </div>
        ${patternsApi.publish ? html`<div class="ins-row"><button class="ins-mini" style=${{ width: 'auto', padding: '2px 8px', fontSize: '10px' }} title="Share this document's patterns to the community library" onClick=${() => { patternsApi.publish(); setOpen(false); }}>Share to library…</button></div>` : null}
      <//>` : null}
      ${genDef ? genDef.params.map((p) => {
        const base9 = (f.genParams && f.genParams[p.key] !== undefined) ? f.genParams[p.key] : p.default;
        // generator params ride keyframe tracks too (fill.genParams.<key>) —
        // the slider shows the playhead-sampled value while animated
        const gp9 = 'genParams.' + p.key;
        const cur9 = kv(gp9, base9);
        return html`<div key=${p.key} class="ins-row">
          <span class="ins-tlbl" style=${{ fontSize: '10.5px' }}>${p.label || p.key}</span>
          <input type="range" style=${{ flex: 1, minWidth: 0, accentColor: 'var(--accent, #9747ff)' }} min=${p.min ?? 0} max=${p.max ?? 100} step=${p.step ?? 1} value=${cur9 ?? 0}
            onInput=${(e) => { const v9 = +e.target.value; if (!kw(gp9, v9)) set({ genParams: { ...(f.genParams || {}), [p.key]: v9 } }); }}
            onPointerUp=${() => scene.undo.stopCapturing()} />
          <span style=${{ flex: '0 0 28px', textAlign: 'right', fontSize: '10.5px', color: 'var(--muted, #6b7080)' }}>${Math.round(cur9 ?? 0)}</span>
          <${KfGem} kf=${kf} prop=${gp9} cur=${base9 ?? 0} />
        </div>`;
      }) : null}
      <div class="ins-row">
        <${Num} label="S" suf="%" title="Tile scale" value=${Math.round(kv('scale', f.scale || 1) * 100)} onChange=${(v) => { const st9 = Math.max(0.05, Math.min(20, v / 100)); if (!kw('scale', st9)) set({ scale: st9 }); }} w=${kf ? '58px' : '72px'} />
        <${KfGem} kf=${kf} prop="scale" cur=${f.scale || 1} />
        <${Num} label="R" suf="°" title="Pattern rotation" value=${Math.round(kv('rotation', f.rotation || 0))} onChange=${(v) => { const st9 = ((v % 360) + 360) % 360; if (!kw('rotation', st9)) set({ rotation: st9 }); }} w=${kf ? '56px' : '64px'} />
        <${KfGem} kf=${kf} prop="rotation" cur=${f.rotation || 0} />
        <${Num} label="St" suf="%" title="Stagger (half-drop or brick offset)" value=${Math.round(kv('stagger', f.stagger || 0) * 100)} onChange=${(v) => { const st9 = Math.max(0, Math.min(1, v / 100)); if (!kw('stagger', st9)) set({ stagger: st9 }); }} w=${kf ? '58px' : '72px'} />
        <${KfGem} kf=${kf} prop="stagger" cur=${f.stagger || 0} />
      </div>
      <div class="ins-row">
        <span class="ins-tlbl" style=${{ fontSize: '10.5px' }} title="Recolors the pattern's tinted strokes and fills">Ink</span>
        <${ColorField} value=${kv('ink', f.ink || '#1f2430')} onChange=${(c, ex) => { if (typeof c === 'string' && c[0] === '#' && kw('ink', c)) { if (ex && ex.opacity != null) set({ inkOpacity: ex.opacity }); return; } set({ ink: c, ...(ex && ex.opacity != null ? { inkOpacity: ex.opacity } : {}) }); }} varsOk=${true}
          opacity=${f.inkOpacity} onOpacity=${(v) => set({ inkOpacity: v >= 1 ? null : v })} />
        <${KfGem} kf=${kf} prop="ink" cur=${typeof f.ink === 'string' && f.ink[0] === '#' ? f.ink : '#1f2430'} />
        <span class="ins-tlbl" style=${{ fontSize: '10.5px' }} title="Background behind the tile (empty = transparent)">Bg</span>
        ${f.bg ? html`<${ColorField} value=${kv('bg', f.bg)} onChange=${(c, ex) => { if (typeof c === 'string' && c[0] === '#' && kw('bg', c)) { if (ex && ex.opacity != null) set({ bgOpacity: ex.opacity }); return; } set({ bg: c, ...(ex && ex.opacity != null ? { bgOpacity: ex.opacity } : {}) }); }} varsOk=${true}
          opacity=${f.bgOpacity} onOpacity=${(v) => set({ bgOpacity: v >= 1 ? null : v })} />
          <${KfGem} kf=${kf} prop="bg" cur=${typeof f.bg === 'string' && f.bg[0] === '#' ? f.bg : '#ffffff'} />
          <button class="ins-mini" title="Clear background" onClick=${() => { set({ bg: null }); scene.undo.stopCapturing(); }}>−</button>`
        : html`<button class="ins-mini" title="Add a background color" onClick=${() => { set({ bg: '#ffffff' }); scene.undo.stopCapturing(); }}>＋</button>`}
      </div>
    <//>`;
  }

  // ---- FREEFORM gradient editor: colour points anywhere on the shape,
  // IDW-blended by the renderer. Rows here; on-canvas handles later.
  function FreeformBlock({ f, set }) {
    const pts = (f.points || []);
    const setPt = (i, patch) => { const nx = pts.slice(); nx[i] = { ...nx[i], ...patch }; set({ points: nx }); };
    return html`<${Fragment}>
      <div class="ins-hint" style=${{ margin: '0 0 2px' }}>Drag the colour dots on the shape, or edit the numbers here.</div>
      ${pts.map((p, i) => html`<div key=${i} class="ins-row" style=${{ flexWrap: 'nowrap', gap: '4px' }}>
        <${ColorField} value=${p.color} onChange=${(c, ex) => setPt(i, { color: c, ...(ex && ex.opacity != null ? { opacity: ex.opacity } : {}) })} varsOk=${true}
          opacity=${p.opacity} onOpacity=${(v) => setPt(i, { opacity: v })} />
        <${Num} label="X" value=${Math.round((p.x || 0) * 100)} onChange=${(v) => setPt(i, { x: Math.max(0, Math.min(1, v / 100)) })} w="56px" title="Horizontal position, % of the shape" />
        <${Num} label="Y" value=${Math.round((p.y || 0) * 100)} onChange=${(v) => setPt(i, { y: Math.max(0, Math.min(1, v / 100)) })} w="56px" title="Vertical position, % of the shape" />
        <button class="ins-mini" style=${{ flex: '0 0 auto', visibility: pts.length > 2 ? 'visible' : 'hidden' }} title="Remove point" onClick=${() => { set({ points: pts.filter((_, j) => j !== i) }); scene.undo.stopCapturing(); }}>−</button>
      </div>`)}
      ${pts.length < 16 ? html`<div class="ins-row">
        <button class="ins-mini" style=${{ fontSize: '10.5px', width: 'auto', padding: '2px 8px' }} title="Add a colour point"
          onClick=${() => { set({ points: [...pts, { x: 0.5, y: 0.5, color: '#22c55e', opacity: 1 }] }); scene.undo.stopCapturing(); }}>＋ point</button>
      </div>` : null}
    <//>`;
  }

  const MAX_PAINTS = 8;

  function FillSec({ n, patch, groupMode, onGroupMode }) {
    const fills = n.fills || [];
    const [selIx, setSelIx] = useState(fills.length - 1);
    const ix = Math.max(0, Math.min(selIx, fills.length - 1));
    const addFill = () => { patch({ fills: [...fills, { type: 'solid', color: '#c7ceea', opacity: 1 }] }); setSelIx(fills.length); scene.undo.stopCapturing(); };
    if (!fills.length) return html`<${Row} title="Fill" onAdd=${addFill}><div class="ins-empty">No fill</div><//>`;
    const f = fills[ix];
    const single = fills.length === 1;
    const set = (fp) => { const nx = fills.slice(); nx[ix] = { ...nx[ix], ...fp }; patch({ fills: nx }); };
    // PAINT KEYFRAMES (host-optional): tracks address fills[0], so gems render
    // on the FIRST layer only — the same simplification as the fill colour
    // track. Prop names: fill.scale / fill.rotation / fill.stagger / fill.ink
    // / fill.bg, sampled per frame into the raster.
    const kf = paintKf && ix === 0 && n && n.id ? {
      keyed: (p) => paintKf.keyed(n.id, 'fill.' + p),
      sample: (p, base) => paintKf.sample(n.id, 'fill.' + p, base),
      write: (p, v, live) => paintKf.write(n.id, 'fill.' + p, v, live),
      toggle: (p, cur) => paintKf.toggle(n.id, 'fill.' + p, cur),
    } : null;
    const removeAt = (i) => { patch({ fills: fills.filter((_, j) => j !== i) }); if (i <= ix) setSelIx(Math.max(0, ix - 1)); scene.undo.stopCapturing(); };
    const toggleVis = (i) => { const nx = fills.slice(); nx[i] = { ...nx[i], visible: nx[i].visible === false }; patch({ fills: nx }); scene.undo.stopCapturing(); };
    // a text node's fill IS its colour — while its editor is open, colour picks
    // target the live selection / caret run (like font + size do)
    const setColor = (c, ex) => { if (n.type === 'text' && textSel && textSel.apply && textSel.apply({ color: c })) return; set({ color: c, cmyk: ex && ex.cmyk ? ex.cmyk : null, ...(ex && ex.opacity != null ? { opacity: ex.opacity } : {}) }); };
    const stops = f.stops && f.stops.length ? f.stops : [{ offset: 0, color: f.color || '#ffffff', opacity: 1 }, { offset: 1, color: '#9747ff', opacity: 1 }];
    const groupHead = groupMode ? html`<span class="ins-ghead">
      <button class=${'ins-gh' + (groupMode === 'each' ? ' on' : '')} title="Edits apply to every object in the group, each in its own bounds" onClick=${() => onGroupMode('each')}>Each</button>
      <button class=${'ins-gh' + (groupMode === 'group' ? ' on' : '')} title="One fill across the whole group, painted through its silhouette" onClick=${() => onGroupMode('group')}>Group</button>
    </span>` : null;
    return html`<${Row} title="Fill" head=${groupHead} onAdd=${fills.length < MAX_PAINTS ? addFill : null} onRemove=${single ? () => { patch({ fills: [] }); scene.undo.stopCapturing(); } : null}>
      ${single ? null : html`<${PaintList} layers=${fills} sel=${ix} onSel=${setSelIx} onToggle=${toggleVis} onRemove=${removeAt}
        label=${(pf) => pf.type === 'linear' ? 'Linear' : pf.type === 'radial' ? 'Radial' : pf.type === 'pattern' ? 'Pattern' : pf.type === 'freeform' ? 'Freeform' : (asHex(pf.color) || 'Solid')} />`}
      <div class="ins-row">
        <select class="ins-select ins-ptype" style=${{ width: ({ solid: 60, linear: 72, radial: 72, angular: 82, diamond: 84, image: 70, pattern: 80, freeform: 88 }[f.type || 'solid'] || 74) + 'px' }} value=${f.type || 'solid'} onChange=${(e) => {
          const t = e.target.value;
          if (t === 'solid') set({ type: 'solid' });
          else if (t === 'pattern') set({ type: 'pattern', ref: f.ref || 'gen/stripes', ink: (typeof f.color === 'string' ? f.color : '#1f2430'), scale: f.scale || 1, rotation: f.rotation || 0, stagger: f.stagger || 0 });
          else if (t === 'freeform') set({ type: 'freeform', points: (f.points && f.points.length >= 2) ? f.points : [
            { x: 0.2, y: 0.2, color: (stops[0] && stops[0].color) || '#ffffff', opacity: 1 },
            { x: 0.8, y: 0.75, color: (stops[1] && stops[1].color) || '#9747ff', opacity: 1 },
          ] });
          else set({ type: t, stops, angle: f.angle == null ? 90 : f.angle });
        }}>
          <option value="solid">Solid</option><option value="linear">Linear</option><option value="radial">Radial</option><option value="angular">Angular</option><option value="diamond">Diamond</option><option value="freeform">Freeform</option>${patternsApi ? html`<option value="pattern">Pattern</option>` : null}<option value="image">Image</option>
        </select>
        ${f.type === 'solid' || !f.type ? html`<${ColorField} value=${f.color} cmyk=${f.cmyk} onChange=${setColor} varsOk=${true}
          opacity=${f.opacity} onOpacity=${(v) => set({ opacity: v })} />` : null}
        ${f.type === 'solid' || !f.type ? null : html`<${Num} icon="opacity" suf="%" value=${Math.round((f.opacity == null ? 1 : f.opacity) * 100)} onChange=${(v) => set({ opacity: Math.max(0, Math.min(1, v / 100)) })} w="76px" title="Fill opacity" />`}
      </div>
      ${['linear', 'radial', 'angular', 'diamond'].includes(f.type) ? html`<${GradientEditor} f=${f} stops=${stops} set=${set} />` : null}
      ${f.type === 'pattern' && patternsApi ? html`<${PatternBlock} f=${f} set=${set} kf=${kf} />` : null}
      ${f.type === 'freeform' ? html`<${FreeformBlock} f=${f} set=${set} />` : null}
      ${f.type === 'image' ? html`<${Fragment}>
        <div class="ins-row" style=${{ alignItems: 'center' }}>
          ${f.src ? html`<span title="Current image" style=${{ width: '28px', height: '28px', borderRadius: '6px', flex: '0 0 auto', backgroundImage: `url(${f.src})`, backgroundSize: 'cover', backgroundPosition: 'center', boxShadow: 'inset 0 0 0 1px rgba(128,128,128,.35)' }}></span>` : null}
          ${onPickImage ? html`<button class="ins-btn" style=${{ flex: 1, minWidth: 0, fontSize: '11px' }} title="Choose an image from your files"
            onClick=${async () => { const r = await onPickImage(); if (r && r.src) { set({ src: r.src }); scene.undo.stopCapturing(); } }}>Choose…</button>` : null}
          ${onUploadImage ? html`<button class="ins-btn" style=${{ flex: 1, minWidth: 0, fontSize: '11px' }} title="Upload an image file from this device"
            onClick=${async () => { const r = await onUploadImage(); if (r && r.src) { set({ src: r.src }); scene.undo.stopCapturing(); } }}>Upload…</button>` : null}
        </div>
        <div class="ins-row">
          <select class="ins-select" value=${f.mode || 'fill'} onChange=${(e) => set({ mode: e.target.value })}>
            <option value="fill">Fill (cover)</option><option value="fit">Fit (contain)</option><option value="tile">Tile</option>
          </select>
          ${(f.mode || 'fill') === 'tile' ? html`<${Num} label="Size" suf="%" title="Tile size (fraction of width)" value=${Math.round((f.scale || 0.25) * 100)} min=${2} onChange=${(v) => set({ scale: Math.max(0.02, Math.min(1, v / 100)) })} w="92px" />` : null}
        </div>
      <//>` : null}
    <//>`;
  }

  // line-cap preview (thick short line rendered with the actual linecap)
  const CAPS = ['butt', 'round', 'square'];
  const capIcon = (c) => html`<svg width="16" height="16" viewBox="0 0 24 24"><line x1="8" y1="12" x2="16" y2="12" stroke="currentColor" stroke-width="6" stroke-linecap=${c} /></svg>`;
  const JOINS = ['miter', 'round', 'bevel'];
  const joinIcon = (j) => html`<svg width="16" height="16" viewBox="0 0 24 24"><path d="M8 18 V10 H18" fill="none" stroke="currentColor" stroke-width="6" stroke-linejoin=${j} /></svg>`;
  // arrowhead previews: a lead-in line + the glyph, drawn exactly like the
  // renderer's markers so the picker IS the preview
  const ARROW_KINDS = ['', 'arrow', 'triangle', 'stealth', 'circle', 'ring', 'square', 'bar', 'diamond'];
  const arrowPrev = (k) => {
    const so = { fill: 'none', stroke: 'currentColor', 'stroke-width': 1.8, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' };
    const glyph = k === 'arrow' ? html`<path d="M16 2L24.5 6L16 10" ...${so} />`
      : k === 'triangle' ? html`<path d="M15 1L25 6L15 11Z" fill="currentColor" />`
      : k === 'stealth' ? html`<path d="M15 1L25 6L15 11L18.2 6Z" fill="currentColor" />`
      : k === 'circle' ? html`<circle cx="20" cy="6" r="4" fill="currentColor" />`
      : k === 'ring' ? html`<circle cx="20" cy="6" r="3.4" fill="none" stroke="currentColor" stroke-width="1.6" />`
      : k === 'square' ? html`<path d="M16 2H24V10H16Z" fill="currentColor" />`
      : k === 'bar' ? html`<path d="M20 1V11" ...${so} />`
      : k === 'diamond' ? html`<path d="M15 6L20 1.5L25 6L20 10.5Z" fill="currentColor" />`
      : null;
    const lineEnd = k === '' ? 25 : (k === 'bar' || k === 'ring' ? 19 : 16);
    return html`<svg width="26" height="12" viewBox="0 0 26 12" style=${{ display: 'block', margin: 'auto' }}><path d=${'M1 6H' + lineEnd} stroke="currentColor" stroke-width="1.6" />${glyph}</svg>`;
  };
  function StrokeSec({ n, patch }) {
    const [arrowPop, setArrowPop] = useState(null); // 'arrowStart' | 'arrowEnd' | null
    // TEXT node with a live selection / caret-in-run: stroke edits become a
    // PER-RUN override on that range (like colour) instead of restroking the
    // whole box. ci = the caret run's effective stroke for display. Text keeps
    // the single-stroke path — a per-run stroke has no layer stack.
    const editingText = n.type === 'text' && textSel && textSel.cursorInfo;
    const ci = editingText ? textSel.cursorInfo() : null;
    const hex9 = (c) => { if (!c || /^#/.test(c)) return c; const m = String(c).match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/); return m ? '#' + [m[1], m[2], m[3]].map((v) => (+v).toString(16).padStart(2, '0')).join('') : c; };
    const cs9 = ci && ci.props && ci.props.strokeW > 0 ? { color: hex9(ci.props.strokeC), weight: ci.props.strokeW } : null;
    const trySel = (stroke) => !!(editingText && textSel.apply && textSel.apply({ stroke }));
    const strokes = n.strokes || [];
    const [selIx, setSelIx] = useState(strokes.length - 1);
    const ix = Math.max(0, Math.min(selIx, strokes.length - 1));
    const s = ci ? cs9 : strokes[ix];
    const addStroke = () => {
      if (trySel({ color: '#1f2430', weight: 2 })) return;
      patch({ strokes: [...strokes, { color: '#1f2430', weight: 2 }] }); setSelIx(strokes.length); scene.undo.stopCapturing();
    };
    if (!s) return html`<${Row} title="Stroke" onAdd=${addStroke}><div class="ins-empty">No stroke</div><//>`;
    const single = strokes.length <= 1;
    const set = (sp) => {
      const nx = { ...s, ...sp };
      if (trySel({ color: nx.color, weight: nx.weight == null ? 1 : nx.weight })) return;
      if (ci) { patch({ strokes: [{ color: nx.color, weight: nx.weight == null ? 1 : nx.weight }] }); return; }
      const list = strokes.slice(); list[ix] = { ...list[ix], ...sp }; patch({ strokes: list });
    };
    const removeAt = (i) => { patch({ strokes: strokes.filter((_, j) => j !== i) }); if (i <= ix) setSelIx(Math.max(0, ix - 1)); scene.undo.stopCapturing(); };
    const toggleVis = (i) => { const nx = strokes.slice(); nx[i] = { ...nx[i], visible: nx[i].visible === false }; patch({ strokes: nx }); scene.undo.stopCapturing(); };
    const wv = s.weight == null ? 1 : s.weight;
    const isCustom = !!(s.dash && s.dash.length);
    const styleVal = isCustom ? 'custom' : (s.style || 'solid');
    const dash = isCustom ? s.dash : [Math.round(wv * 3), Math.round(wv * 3)];
    const dashed = isCustom || s.style === 'dashed' || s.style === 'dotted';
    // caps affect OPEN ends — and every dash segment (SVG dash caps ARE linecaps)
    const brushed = !ci && !!s.brush && !!brushesApi;
    const capsOK = !brushed && (n.type === 'line' || n.type === 'edge' || (n.type === 'path' && !n.closed) || dashed);
    // joins affect stroked CORNERS — anything but single-segment lines,
    // curve-only ellipses, and per-run text strokes (no geometry there)
    const joinsOK = !brushed && !ci && n.type !== 'line' && n.type !== 'ellipse' && n.type !== 'text';   // elbow connectors have corners too
    // alignment needs a CLOSED silhouette to clip against
    const alignOK = !brushed && !ci && (n.type === 'rect' || n.type === 'frame' || n.type === 'ellipse'
      || n.type === 'polygon' || n.type === 'star' || (n.type === 'path' && (n.closed || n.d)));
    return html`<${Row} title="Stroke" onAdd=${!ci && strokes.length < MAX_PAINTS ? addStroke : null}
      onRemove=${single ? () => { if (trySel(null)) return; patch({ strokes: [] }); scene.undo.stopCapturing(); } : null}>
      ${single || ci ? null : html`<${PaintList} layers=${strokes} sel=${ix} onSel=${setSelIx} onToggle=${toggleVis} onRemove=${removeAt}
        label=${(sp) => `${asHex(sp.color) || '#'} · ${sp.weight == null ? 1 : sp.weight}px${sp.align && sp.align !== 'center' ? ' · ' + sp.align : ''}`} />`}
      <div class="ins-row">
        <${ColorField} value=${s.color} cmyk=${s.cmyk} onChange=${(c, ex) => set({ color: c, cmyk: ex && ex.cmyk ? ex.cmyk : null, ...(ex && ex.opacity != null ? { opacity: ex.opacity >= 1 ? null : ex.opacity } : {}) })} varsOk=${true}
          opacity=${s.opacity} onOpacity=${ci ? null : (v) => set({ opacity: v >= 1 ? null : v })} />
        <${Num} label="W" value=${wv} onChange=${(v) => set({ weight: Math.max(0.1, v) })} step="0.5" w="60px" title="Stroke weight — number or $variable" bind=${bindFor(n, 'strokeWidth')} />
        <select class="ins-select ins-ptype" style=${{ width: (brushed ? 66 : 60) + 'px' }} value=${brushed ? 'brush' : 'line'} onChange=${(e) => {
          if (e.target.value === 'brush') { // switch INTO brush mode: last brush or the default
            set({ brush: s.brush || 'core/taper', brushOpts: { ...(s.brushOpts || {}), seed: (s.brushOpts && s.brushOpts.seed) || 7 } });
          } else set({ brush: null, brushOpts: null }); // back to a plain line, dash settings intact
          scene.undo.stopCapturing();
        }}>
          <option value="line">Line</option>${brushesApi && n.type !== 'text' ? html`<option value="brush">Brush</option>` : null}
        </select>
      </div>
      ${!ci && !brushed ? html`<div class="ins-row ins-tbar">
        <span class="ins-tlbl">Style</span>
        ${[['solid', 'Solid'], ['dashed', 'Dash'], ['dotted', 'Dot'], ['custom', 'Custom']].map(([k9, l9]) => html`<button key=${k9}
          class=${'ins-tbtn ins-tbtxt' + (styleVal === k9 ? ' on' : '')} title=${k9 === 'custom' ? 'Your own dash and gap lengths' : l9 + ' line'}
          onClick=${() => { if (k9 === 'custom') set({ style: 'solid', dash: [Math.round(wv * 3), Math.round(wv * 3)] }); else set({ style: k9 === 'solid' ? null : k9, dash: null }); scene.undo.stopCapturing(); }}>${l9}</button>`)}
      </div>` : null}
      ${brushed && !ci && brushesApi && n.type !== 'text' ? html`<${BrushRow} n=${n} s=${s} ix=${ix} set=${set} brushed=${brushed} />` : null}
      ${brushed ? html`<div class="ins-row" style=${{ flexWrap: 'wrap' }}>
        <${Num} label="S" suf="%" title="Brush size relative to the stroke weight" value=${Math.round(((s.brushOpts && s.brushOpts.scale) || 1) * 100)} onChange=${(v) => set({ brushOpts: { ...(s.brushOpts || {}), scale: Math.max(0.1, Math.min(6, v / 100)) } })} w="86px" />
        ${brushesApi.typeOf(s.brush) !== 'art' ? html`<${Num} label="Sp" suf="%" title="Spacing between instances" value=${Math.round(((s.brushOpts && s.brushOpts.spacing) || 1) * 100)} onChange=${(v) => set({ brushOpts: { ...(s.brushOpts || {}), spacing: Math.max(0.2, Math.min(8, v / 100)) } })} w="88px" />` : null}
        ${brushesApi.typeOf(s.brush) === 'scatter' ? html`<button class="ins-mini" title="Reroll the scatter (new seed)" onClick=${() => { set({ brushOpts: { ...(s.brushOpts || {}), seed: (((s.brushOpts && s.brushOpts.seed) || 1) * 48271) % 2147483647 } }); scene.undo.stopCapturing(); }}><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="18" height="18" x="3" y="3" rx="2"/><path d="M8 8h.01"/><path d="M12 12h.01"/><path d="M16 16h.01"/><path d="M16 8h.01"/><path d="M8 16h.01"/></svg></button>` : null}
        ${brushesApi.typeOf(s.brush) === 'art' ? html`<button class=${'ins-mini' + (s.brushOpts && s.brushOpts.flip && s.brushOpts.flip.y ? ' on' : '')} style=${{ width: 'auto', padding: '2px 8px', fontSize: '10px' }} title="Flip the artwork across the path" onClick=${() => { set({ brushOpts: { ...(s.brushOpts || {}), flip: { y: !(s.brushOpts && s.brushOpts.flip && s.brushOpts.flip.y) } } }); scene.undo.stopCapturing(); }}>Flip</button>` : null}
      </div>` : null}
      ${brushed ? html`<${ProfileBlock} s=${s} set=${set} />` : null}
      ${isCustom && !brushed ? html`<div class="ins-row">
        <${Num} label="Dash" value=${dash[0] || 0} onChange=${(v) => set({ dash: [Math.max(0, v), dash[1] || 0] })} w="102px" />
        <${Num} label="Gap" value=${dash[1] || 0} onChange=${(v) => set({ dash: [dash[0] || 0, Math.max(0, v)] })} w="102px" />
      </div>` : null}
      ${alignOK ? html`<div class="ins-row ins-tbar">
        <span class="ins-tlbl">Align</span>
        ${['inside', 'center', 'outside'].map((al) => html`<button key=${al} class=${'ins-tbtn ins-tbtxt' + ((s.align || 'center') === al ? ' on' : '')} title=${al[0].toUpperCase() + al.slice(1) + ' the silhouette'} onClick=${() => set({ align: al === 'center' ? null : al })}>${al[0].toUpperCase() + al.slice(1)}</button>`)}
      </div>` : null}
      ${capsOK ? html`<div class="ins-row ins-tbar">
        <span class="ins-tlbl">Ends</span>
        ${CAPS.map((c) => html`<button key=${c} class=${'ins-tbtn' + ((s.cap || 'butt') === c ? ' on' : '')} title=${c[0].toUpperCase() + c.slice(1) + ' cap'} onClick=${() => set({ cap: c })}>${capIcon(c)}</button>`)}
      </div>` : null}
      ${!brushed && !ci && (n.type === 'line' || n.type === 'edge' || (n.type === 'path' && !n.closed && !n.d)) ? html`<${Fragment}>
        <div class="ins-row">
          <span class="ins-tlbl" title="Arrowheads for each end of the line">Arrows</span>
          ${[['arrowStart', 'Start'], ['arrowEnd', 'End']].map(([k9, l9]) => html`<button key=${k9}
            class=${'ins-tbtn' + (arrowPop === k9 ? ' on' : '')} style=${{ flex: 1, minWidth: 0, height: '24px' }} title=${l9 + ' endpoint'}
            onClick=${() => setArrowPop(arrowPop === k9 ? null : k9)}>${arrowPrev(s[k9] || '')}</button>`)}
          ${s.arrowStart || s.arrowEnd ? html`<${Num} suf="%" title="Arrowhead size (relative to the stroke weight)" value=${Math.round((+s.arrowSize || 1) * 100)} min=${25} onChange=${(v) => set({ arrowSize: Math.max(0.25, Math.min(4, v / 100)) })} w="64px" />` : null}
        </div>
        ${arrowPop ? html`<div class="ins-row" style=${{ flexWrap: 'wrap', gap: '4px' }}>
          ${ARROW_KINDS.map((k9) => html`<button key=${k9 || 'none'} class=${'ins-tbtn' + ((s[arrowPop] || '') === k9 ? ' on' : '')}
            style=${{ flex: '0 0 46px', height: '24px' }} title=${k9 ? k9[0].toUpperCase() + k9.slice(1) : 'None'}
            onClick=${() => { set({ [arrowPop]: k9 || null }); setArrowPop(null); scene.undo.stopCapturing(); }}>${arrowPrev(k9)}</button>`)}
        </div>` : null}
      <//>` : null}
      ${!brushed && !ci && (s.arrowStart || s.arrowEnd) ? (() => {
        const placeCur = s.arrowPlace === 'out' ? 'out' : s.arrowPlace === 'in' ? 'in' : 'tip';
        const PLACES = [
          ['tip', 'Tip', 'Tip on the end point; the stroke stops at the head'],
          ['in', 'Overlap', 'The stroke runs all the way to the point; the head sits on top of it'],
          ['out', 'Beyond', 'The stroke ends on the point; the head extends beyond it'],
        ];
        return html`<div class="ins-row ins-tbar">
          <span class="ins-tlbl" title="Where the head sits relative to the end point">Head</span>
          ${PLACES.map(([k9, l9, t9]) => html`<button key=${k9} class=${'ins-tbtn ins-tbtxt' + (placeCur === k9 ? ' on' : '')} title=${t9}
            onClick=${() => { set({ arrowPlace: k9 === 'tip' ? null : k9 }); scene.undo.stopCapturing(); }}>${l9}</button>`)}
        </div>`;
      })() : null}
      ${joinsOK ? html`<div class="ins-row ins-tbar">
        <span class="ins-tlbl">Corners</span>
        ${JOINS.map((j) => html`<button key=${j} class=${'ins-tbtn' + ((s.join || 'miter') === j ? ' on' : '')} title=${j[0].toUpperCase() + j.slice(1) + ' join'} onClick=${() => set({ join: j })}>${joinIcon(j)}</button>`)}
        ${(s.join || 'miter') === 'miter' ? html`<${Num} label="Miter" title="How far a sharp corner may spike before it gets squared off (SVG miter limit)" value=${s.miterLimit == null ? 4 : s.miterLimit} min=${1} step="0.5" w="86px" onChange=${(v) => set({ miterLimit: Math.max(1, v) })} />` : null}
      </div>` : null}
    <//>`;
  }

  // Effects — ONE section for Shadow · Blur · Glass, add-flow harmonized with
  // Motion: the header "+" adds the next available effect, a "+ Add effect…"
  // select offers the rest, each active effect is a labeled block with its own
  // "−". Shadow is a node effect; Blur blurs the node's OWN paint (soft orbs,
  // glows); Glass is a full backdrop MATERIAL: frost (blur), refraction
  // (feDisplacementMap warp of the scene behind), fringe (per-channel chromatic
  // aberration), rim (Fresnel edge light + sheen) and a frosted/liquid warp
  // style — adding Glass wires the whole preset in one click.
  function EffectsSec({ n, patch, onSmoothPreview = null, onSimplifyPreview = null, onSimplifyCommit = null }) {
    // GEOMETRY strengths (smooth / simplify) live here too now — same ＋ menu,
    // same non-destructive story, one Effects home (the Geometry section
    // folded in). Local mirrors follow the selected node like SimplifySec did.
    const geomOk = !!onSimplifyPreview && n.type === 'path' && !n.d;
    const [gSmooth, setGSmooth] = useState(n.smooth || 0);
    const [gSimplify, setGSimplify] = useState(n.simplify || 0);
    // a row stays VISIBLE at 0 until its − removes it — sliding to the edge
    // must never make the whole effect vanish under the pointer
    const [gShow, setGShow] = useState({ smooth: +n.smooth > 0, simplify: +n.simplify > 0 });
    const gLastId = useRef(n.id);
    if (gLastId.current !== n.id) {
      gLastId.current = n.id;
      setGSmooth(n.smooth || 0); setGSimplify(n.simplify || 0);
      setGShow({ smooth: +n.smooth > 0, simplify: +n.simplify > 0 });
    }
    // the base going away while a strength is up means the host baked the
    // effect (a point edit made the edited shape the new original): the
    // sliders follow the node back to 0 instead of showing a stale strength
    const gHadBase = useRef(!!n.simplifyBase);
    if (gHadBase.current && !n.simplifyBase) {
      if ((gSmooth || gSimplify) && !(+n.smooth) && !(+n.simplify)) { setGSmooth(0); setGSimplify(0); }
    }
    gHadBase.current = !!n.simplifyBase;
    const gCommit = () => { if (onSimplifyCommit) onSimplifyCommit(n.id); };
    const eff = Array.isArray(n.effects) ? n.effects : [];
    const shadows = eff.map((e, i) => ({ e, i })).filter((x) => x.e.type === 'shadow');
    const inners = eff.map((e, i) => ({ e, i })).filter((x) => x.e.type === 'inner');
    const lb = +n.blur || 0;
    const g = n.glass && typeof n.glass === 'object' ? n.glass : null;
    const bb = +n.backdropBlur || 0;
    const isFrame = n.type === 'frame';
    const hasGlass = !!g || bb > 0;
    const G = { frost: bb || 8, refraction: 0, aberration: 0, rim: 0, style: 'frosted', ...(g || {}) };
    const setG = (gp) => patch({ glass: { ...G, ...gp }, backdropBlur: 0 });
    const setEff = (i, p) => { const nx = eff.slice(); nx[i] = { ...nx[i], ...p }; patch({ effects: nx }); };
    // EFFECT KEYFRAMES (host-optional): tracks address effects by INDEX
    // (effects.<i>.<field>) — reordering or removing entries orphans their
    // tracks, same trade-off as the fills[0] paint tracks.
    const ekf = paintKf && n && n.id ? {
      keyed: (p) => paintKf.keyed(n.id, p),
      sample: (p, base) => paintKf.sample(n.id, p, base),
      write: (p, v, live) => paintKf.write(n.id, p, v, live),
      toggle: (p, cur) => paintKf.toggle(n.id, p, cur),
    } : null;
    const ev = (i, fld, base) => (ekf && ekf.keyed('effects.' + i + '.' + fld) ? ekf.sample('effects.' + i + '.' + fld, base) : base);
    const ew = (i, fld, v) => !!(ekf && ekf.write('effects.' + i + '.' + fld, v, false));
    const rmEff = (i) => { patch({ effects: eff.filter((_, j) => j !== i) }); scene.undo.stopCapturing(); };
    const addEffect = (kind) => {
      if (kind === 'shadow') patch({ effects: [...eff, { type: 'shadow', x: 0, y: 3, blur: 8, color: 'rgba(0,0,0,.25)' }] });
      else if (kind === 'inner') patch({ effects: [...eff, { type: 'inner', x: 0, y: 2, blur: 6, color: 'rgba(0,0,0,.35)' }] });
      else if (kind === 'blur') patch({ blur: 6 });
      else if (kind === 'backdrop') patch({ backdropBlur: 10 });
      else if (kind === 'glass') patch({
        fills: [{ type: 'solid', color: '#ffffff', opacity: 0.08 }],
        strokes: [],
        glass: { frost: 10, refraction: 60, aberration: 10, rim: 0.6, saturation: 1.2, brightness: 1.03, style: 'frosted' },
        backdropBlur: 0,
      });
      scene.undo.stopCapturing();
    };
    // Glass (full refraction material) is available on EVERY node — the
    // renderer clips a backdrop-filter layer to the node silhouette. Non-frames
    // also keep the lighter Backdrop blur (frost only) option.
    const KINDS = [
      ['shadow', 'Drop shadow', 'Soft outer shadow - stack up to 8'],
      ['inner', 'Inner shadow', 'Shadow inside the silhouette - stack up to 8'],
      ['blur', 'Blur', "Blur the layer's own paint"],
      ['glass', 'Glass', 'Refractive glass material from whatever shows behind'],
      ...(isFrame ? [] : [['backdrop', 'Backdrop blur', 'Frost whatever shows BEHIND the shape']]),
    ];
    // GEOMETRY effects (pathFx): effect scripts replayed non-destructively
    // from the stored base — path nodes only, capped at 8.
    const fxStack = Array.isArray(n.pathFx) ? n.pathFx : [];
    const fxOk = !!(pathFxApi && Array.isArray(n.anchors));
    const fxDefs = fxOk ? pathFxApi.listEffects() : [];
    const fxSet = (stack, preview) => pathFxApi.set(n.id, stack, preview);
    const maxed = { shadow: shadows.length >= 8, inner: inners.length >= 8, blur: lb > 0, glass: hasGlass, backdrop: hasGlass };
    const remaining = KINDS.filter(([k]) => !maxed[k]);
    const any = shadows.length || inners.length || lb > 0 || hasGlass || fxStack.length || gShow.smooth || gShow.simplify;
    // ＋ menu: a SHORT primary list; the 18+ warp/distort effect scripts live
    // one level down (with search) so the menu never becomes a wall. Any
    // effect script in the doc or library shows here too once defined.
    const [addOpen, setAddOpen] = useState(false);
    const geomItems = [];
    if (geomOk && onSmoothPreview && !gShow.smooth) geomItems.push(['g-smooth', 'Smooth', 'Round the bends, keeping every point. Non-destructive.']);
    if (geomOk && !gShow.simplify) geomItems.push(['g-simplify', 'Simplify', 'Approximate the path with fewer points. Non-destructive.']);
    const fxItems = fxOk && fxStack.length < 8 ? fxDefs : [];
    const onAdd = (remaining.length || geomItems.length || fxItems.length) ? () => setAddOpen((o) => !o) : undefined;
    const addFx = (d) => {
      const params = {}; (d.params || []).forEach((p) => { if (p.default !== undefined) params[p.key] = p.default; });
      fxSet([...fxStack, { name: d.name, params }]);
      setAddOpen(false);
    };
    const addGeom = (k) => {
      if (k === 'g-smooth') { setGSmooth(35); onSmoothPreview(n.id, 35); setGShow((m) => ({ ...m, smooth: true })); }
      else { setGSimplify(20); onSimplifyPreview(n.id, 20); setGShow((m) => ({ ...m, simplify: true })); }
      gCommit();
      setAddOpen(false);
    };
    const effMenu = addOpen ? html`<div class="ins-stylemgr" style=${{ maxHeight: '280px', overflowY: 'auto' }}>
      ${remaining.map(([k, l, d]) => html`<button key=${k} class="ins-styleopt" title=${d} onClick=${() => { addEffect(k); setAddOpen(false); }}><b>${l}</b></button>`)}
      ${geomItems.map(([k, l, d]) => html`<button key=${k} class="ins-styleopt" title=${d} onClick=${() => addGeom(k)}><b>${l}</b></button>`)}
      ${fxItems.map((d) => html`<button key=${d.name} class="ins-styleopt" title=${d.description || ''} onClick=${() => addFx(d)}><b>${d.name}</b></button>`)}
    </div>` : null;
    // one fx row: name + eye + − , then its range/number params as live
    // sliders. Called as a PLAIN FUNCTION (not a component): an inline
    // component type is new every render, so React would remount the subtree
    // per keystroke and a mid-drag slider lost focus after one movement.
    const [fxClosed, setFxClosed] = useState({}); // collapsed rows (open by default)
    const FxRow = (f, i) => {
      const def = fxDefs.find((d) => d.name === f.name);
      const setP = (k, v, preview) => { const nx = fxStack.slice(); nx[i] = { ...nx[i], params: { ...(nx[i].params || {}), [k]: v } }; fxSet(nx, preview); };
      const closed = !!fxClosed[i];
      const styleOf9 = f.params && f.params.preset ? ' \u00b7 ' + f.params.preset : '';
      return html`<${Fragment}>
        <div class="ins-row" style=${{ cursor: 'pointer' }} onClick=${() => setFxClosed((m) => ({ ...m, [i]: !m[i] }))}>
          <span class="ins-chev" style=${{ transform: closed ? 'rotate(-90deg)' : 'none', transition: 'transform .12s' }}>▾</span>
          <span class="ins-tlbl" title=${(def && def.description) || 'Geometry effect'} style=${f.on === false ? { opacity: 0.45 } : null}>${f.name}${closed ? styleOf9 : ''}</span>
          <span class="spacer"></span>
          ${fxStack.length > 1 ? html`<${Fragment}>
            <button class="ins-mini" title="Apply earlier (effects replay top to bottom)" disabled=${i === 0} style=${i === 0 ? { opacity: 0.3 } : null} onClick=${(e) => { e.stopPropagation(); const nx = fxStack.slice(); [nx[i - 1], nx[i]] = [nx[i], nx[i - 1]]; fxSet(nx); }}>↑</button>
            <button class="ins-mini" title="Apply later" disabled=${i === fxStack.length - 1} style=${i === fxStack.length - 1 ? { opacity: 0.3 } : null} onClick=${(e) => { e.stopPropagation(); const nx = fxStack.slice(); [nx[i], nx[i + 1]] = [nx[i + 1], nx[i]]; fxSet(nx); }}>↓</button>
          <//>` : null}
          <button class="ins-mini" title=${f.on === false ? 'Turn on' : 'Turn off (keeps the settings)'} onClick=${(e) => { e.stopPropagation(); const nx = fxStack.slice(); nx[i] = { ...nx[i], on: f.on === false }; fxSet(nx); }}>${Fsvg(f.on === false ? 'eyeoff' : 'eye')}</button>
          <button class="ins-mini" title="Remove this effect" onClick=${(e) => { e.stopPropagation(); fxSet(fxStack.filter((_, j) => j !== i)); }}>−</button>
        </div>
        ${f.on === false || closed ? null : (def ? def.params : []).map((p) => {
          const cur = (f.params && f.params[p.key] !== undefined) ? f.params[p.key] : p.default;
          if (p.type === 'range') return html`<div key=${p.key} class="ins-row">
            <span class="ins-tlbl" style=${{ fontSize: '10.5px' }}>${p.label || p.key}</span>
            <input type="range" style=${{ flex: 1, minWidth: 0, accentColor: 'var(--accent, #9747ff)' }} min=${p.min ?? 0} max=${p.max ?? 100} step=${p.step ?? 1} value=${cur ?? 0}
              onInput=${(e) => setP(p.key, +e.target.value, true)}
              onPointerUp=${() => pathFxApi.seal()} onKeyUp=${(e) => { if (e.key.startsWith('Arrow')) pathFxApi.seal(); }} />
            <span style=${{ flex: '0 0 34px', textAlign: 'right', fontSize: '10.5px', color: 'var(--muted, #6b7080)', fontVariantNumeric: 'tabular-nums' }}>${cur ?? 0}</span>
          </div>`;
          if (p.type === 'number') return html`<div key=${p.key} class="ins-row">
            <${Num} label=${p.label || p.key} value=${+cur || 0} onChange=${(v) => setP(p.key, v)} w="90px" />
          </div>`;
          if (p.type === 'select') return html`<div key=${p.key} class="ins-row">
            <span class="ins-tlbl" style=${{ fontSize: '10.5px' }}>${p.label || p.key}</span>
            <select class="ins-select" style=${{ flex: 1, minWidth: 0 }} value=${cur ?? (p.options && p.options[0]) ?? ''} onChange=${(e) => { setP(p.key, e.target.value); pathFxApi.seal(); }}>
              ${(p.options || []).map((o) => html`<option key=${o} value=${o}>${o}</option>`)}
            </select>
          </div>`;
          if (p.type === 'boolean') return html`<label key=${p.key} class="ins-row" style=${{ fontSize: '11px', color: 'var(--muted, #6b7080)', gap: '8px' }}>
            <span class="ins-tlbl" style=${{ fontSize: '10.5px' }}>${p.label || p.key}</span>
            <input type="checkbox" checked=${!!cur} onChange=${(e) => { setP(p.key, e.target.checked); pathFxApi.seal(); }} />
          </label>`;
          return null;
        })}
      <//>`;
    };
    const gSlider = (label, hint, val, setVal, fn, clear) => html`<div class="ins-row">
      <span class="ins-tlbl" style=${{ minWidth: '52px' }} title=${hint}>${label}</span>
      <input type="range" style=${{ flex: 1, minWidth: 0, accentColor: 'var(--accent, #9747ff)' }} min="0" max="100" step="1" value=${val}
        onInput=${(e) => { const v = +e.target.value; setVal(v); fn(n.id, v); }} onPointerUp=${gCommit} onKeyUp=${(e) => { if (e.key.startsWith('Arrow')) gCommit(); }} />
      <span style=${{ flex: '0 0 34px', textAlign: 'right', fontSize: '10.5px', color: 'var(--muted, #6b7080)', fontVariantNumeric: 'tabular-nums' }}>${Math.round(val)}%</span>
      <button class="ins-mini" title=${'Remove ' + label.toLowerCase() + ' (restores the original)'} onClick=${clear}>−</button>
    </div>`;
    const geomBlock = (geomOk && (gShow.smooth || gShow.simplify)) ? html`<${Fragment}>
      ${gShow.smooth && onSmoothPreview ? gSlider('Smooth', 'Round the bends, keeping every point. 0 restores the original.', gSmooth, setGSmooth, onSmoothPreview, () => { setGSmooth(0); onSmoothPreview(n.id, 0); gCommit(); setGShow((m) => ({ ...m, smooth: false })); }) : null}
      ${gShow.simplify ? gSlider('Simplify', 'Approximate the path with fewer points. 0 restores the original.', gSimplify, setGSimplify, onSimplifyPreview, () => { setGSimplify(0); onSimplifyPreview(n.id, 0); gCommit(); setGShow((m) => ({ ...m, simplify: false })); }) : null}
    <//>` : null;
    const fxBlock = fxStack.length ? html`<${Fragment}>
      ${fxStack.map((f, i) => html`<${Fragment} key=${'fx' + i}>${FxRow(f, i)}<//>`)}
      <div class="ins-row">
        <button class="ins-mini" style=${{ fontSize: '10.5px', width: 'auto', padding: '2px 8px' }}
          title="Bake the effects into the path (keeps the shape, drops the live stack)" onClick=${() => pathFxApi.bake(n.id)}>Flatten</button>
      </div>
    <//>` : null;
    if (!any) return html`<${Row} title="Effects" onAdd=${onAdd}>${effMenu || html`<div class="ins-empty">No effects. Click ＋ for shadow, blur${fxOk ? ', warp' : ''}${geomOk ? ', smooth' : ''} or glass.</div>`}<//>`;
    const head = (label, title, onRm) => html`<div class="ins-row">
      <span class="ins-tlbl" title=${title}>${label}</span><span class="spacer"></span>
      <button class="ins-mini" title=${'Remove ' + label.toLowerCase()} onClick=${onRm}>−</button>
    </div>`;
    const shadowBlock = (label, title) => ({ e, i }, idx) => html`<${Fragment} key=${'e' + i}>
      ${head(label + (idx ? ' ' + (idx + 1) : ''), title, () => rmEff(i))}
      <div class="ins-row">
        <${Num} label="X" value=${ev(i, 'x', e.x || 0)} onChange=${(v) => { if (!ew(i, 'x', v)) setEff(i, { x: v }); }} w=${ekf ? '52px' : '62px'} />
        <${KfGem} kf=${ekf} prop=${'effects.' + i + '.x'} cur=${e.x || 0} />
        <${Num} label="Y" value=${ev(i, 'y', e.y || 0)} onChange=${(v) => { if (!ew(i, 'y', v)) setEff(i, { y: v }); }} w=${ekf ? '52px' : '62px'} />
        <${KfGem} kf=${ekf} prop=${'effects.' + i + '.y'} cur=${e.y || 0} />
        <${Num} label="B" value=${ev(i, 'blur', e.blur || 0)} onChange=${(v) => { const b9 = Math.max(0, v); if (!ew(i, 'blur', b9)) setEff(i, { blur: b9 }); }} w=${ekf ? '52px' : '62px'} />
        <${KfGem} kf=${ekf} prop=${'effects.' + i + '.blur'} cur=${e.blur || 0} />
      </div>
      <div class="ins-row">
        <span class="ins-tlbl" style=${{ fontSize: '10.5px' }}>Colour</span>
        <${ColorIn} value=${/^#/.test(ev(i, 'color', e.color || '')) ? ev(i, 'color', e.color) : (/^#/.test(e.color || '') ? e.color : '#000000')} onChange=${(c) => { if (!ew(i, 'color', c)) setEff(i, { color: c }); }} />
        <${KfGem} kf=${ekf} prop=${'effects.' + i + '.color'} cur=${/^#/.test(e.color || '') ? e.color : '#000000'} />
      </div>
    <//>`;
    return html`<${Row} title="Effects" onAdd=${onAdd} onRemove=${() => { patch({ effects: [], blur: 0, backdropBlur: 0, glass: null }); if (fxStack.length) fxSet([]); scene.undo.stopCapturing(); }}>
      ${effMenu}
      ${shadows.map(shadowBlock('Shadow', 'Drop shadow'))}
      ${inners.map(shadowBlock('Inner shadow', 'Shadow inside the silhouette'))}
      ${lb > 0 ? html`<div class="ins-row">
        <span class="ins-tlbl" title="Blur the node's own paint">Blur</span>
        <${Num} value=${ekf && ekf.keyed('blur') ? ekf.sample('blur', lb) : lb} min=${0} onChange=${(v) => { const b9 = Math.max(0, v); if (!(ekf && ekf.write('blur', b9, false))) patch({ blur: b9 }); }} w="76px" title="Blur radius (px)" />
        <${KfGem} kf=${ekf} prop="blur" cur=${lb} />
        <span class="spacer"></span>
        <button class="ins-mini" title="Remove blur" onClick=${() => patch({ blur: 0 })}>−</button>
      </div>` : null}
      ${bb > 0 && !g ? html`<div class="ins-row">
        <span class="ins-tlbl" title="Frost whatever shows behind the shape">Backdrop</span>
        <${Num} value=${Math.round(bb)} min=${0} onChange=${(v) => patch({ backdropBlur: Math.max(0, v), glass: null })} w="76px" title="Backdrop blur (px)" />
        <span class="spacer"></span>
        <button class="ins-mini" title="Remove backdrop blur" onClick=${() => { patch({ backdropBlur: 0, glass: null }); scene.undo.stopCapturing(); }}>−</button>
      </div>` : null}
      ${g ? html`<${Fragment}>
        ${head('Glass', 'Frosted-glass backdrop material', () => { patch({ glass: null, backdropBlur: 0 }); scene.undo.stopCapturing(); })}
        <div class="ins-row">
          <${Num} label="Frost" value=${Math.round(G.frost)} min=${0} onChange=${(v) => setG({ frost: Math.max(0, v) })} w="84px" title="Backdrop blur (px)" />
          <${Num} label="Refract" value=${Math.round(G.refraction)} min=${0} onChange=${(v) => setG({ refraction: Math.max(0, v) })} w="92px" title="Bend the scene behind the glass (displacement px)" />
        </div>
        <div class="ins-row">
          <${Num} label="Fringe" value=${Math.round(G.aberration)} min=${0} onChange=${(v) => setG({ aberration: Math.max(0, v) })} w="84px" title="Chromatic aberration: RGB fringing at the warp (px)" />
          ${isFrame ? html`<${Num} label="Rim" value=${Math.round((G.rim || 0) * 100)} suf="%" min=${0} onChange=${(v) => setG({ rim: Math.max(0, Math.min(1, v / 100)) })} w="80px" title="Edge light + sheen (Fresnel)" />` : null}
        </div>
        <div class="ins-row">
          <select class="ins-select" value=${G.style} title="Warp character: fine frosted noise vs smooth liquid" onChange=${(e) => setG({ style: e.target.value })}>
            <option value="frosted">Frosted</option><option value="liquid">Liquid</option>
          </select>
        </div>
      <//>` : null}
      ${geomBlock}
      ${fxBlock}
    <//>`;
  }

  // Blend mode + clip-mask release, styled like the other add/remove sections
  // (+ when normal, − to reset). Applies through `patch` (single or group).
  function BlendSec({ n, patch, blendModes, single }) {
    const bm = n.blend || 'normal';
    const hasMask = single && !!n.mask;
    if (bm === 'normal' && !hasMask) return html`<${Row} title="Blend" onAdd=${() => patch({ blend: 'multiply' })}><div class="ins-empty">Normal</div><//>`;
    return html`<${Row} title="Blend" onRemove=${bm !== 'normal' ? (() => patch({ blend: 'normal' })) : undefined}>
      <div class="ins-row">
        <select class="ins-select" value=${bm} onChange=${(e) => patch({ blend: e.target.value })}>
          ${(blendModes || []).map((m) => html`<option key=${m} value=${m}>${m}</option>`)}
        </select>
      </div>
      ${hasMask ? html`<div class="ins-row">
        <select class="ins-select" title="How the mask node hides content" value=${n.maskMode || 'vector'} onChange=${(e) => patch({ maskMode: e.target.value === 'vector' ? null : e.target.value })}>
          <option value="vector">Vector mask</option><option value="alpha">Alpha mask</option><option value="luminance">Luminance mask</option>
        </select>
        <button class="ins-btn" title="Remove the mask" onClick=${() => patch({ mask: null, maskMode: null })}>Release</button>
      </div>` : null}
    <//>`;
  }

  // ---- Auto Layout section (frames) -------------------------------------
  // 3×3 alignment grid: columns = main axis, rows = cross axis (transposed
  // for vertical mode, like Figma). gap:'auto' → only the cross choice counts.
  function AlignGrid({ L, patch }) {
    const MAIN = ['start', 'center', 'end'], CROSS = ['start', 'center', 'end'];
    const sb = L.gap === 'auto';
    const cell = (m, c) => {
      const on = (sb || L.alignMain === m) && L.alignCross === c;
      const set = () => patch({ layout: { ...L, alignMain: sb ? L.alignMain : m, alignCross: c } });
      return html`<button key=${m + c} class=${'ag-cell' + (on ? ' on' : '')} onClick=${set}><span class="ag-dot"></span></button>`;
    };
    // grid rows are CROSS for 'h' (children stack horizontally, cross = vertical)
    const rows = L.mode === 'h'
      ? CROSS.map((c) => MAIN.map((m) => cell(m, c)))
      : MAIN.map((m) => CROSS.map((c) => cell(m, c)));
    return html`<div class=${'align-grid' + (sb ? ' sb' : '')} title=${sb ? 'Space-between: cross alignment only' : 'Alignment'}>
      ${rows.map((r, i) => html`<div key=${i} class="ag-row">${r}</div>`)}
    </div>`;
  }

  function LayoutSec({ n, patch }) {
    const [padOpen, setPadOpen] = useState(false);
    const L = n.layout ? defaultLayout(n.layout) : null;
    if (!L) {
      // Frames hug their content on add (Figma). SHAPES keep their size —
      // the silhouette IS the design; the layout centers what goes inside.
      const addLayout = () => {
        const kids9 = scene.childrenOf(n.id);
        if (n.type === 'frame') { patch({ layout: inferLayout(kids9), sizeW: 'hug', sizeH: 'hug' }); return; }
        patch({ layout: kids9.length ? inferLayout(kids9) : defaultLayout({ mode: 'v', alignMain: 'center', alignCross: 'center', gap: 8, pad: [10, 12, 10, 12] }) });
      };
      return html`<${Row} title="Auto layout" onAdd=${addLayout}>
        <div class="ins-empty">Stack children automatically <span class="pref-kbd">⇧A</span></div>
      <//>`;
    }
    const setL = (pp) => patch({ layout: { ...L, ...pp } });
    const pad = L.pad;
    const setPad = (i, v) => { const p2 = pad.slice(); p2[i] = Math.max(0, v); setL({ pad: p2 }); };
    const TB = (on, active, child, title) => html`<button class=${'ins-tbtn' + (active ? ' on' : '')} title=${title} onClick=${on}>${child}</button>`;
    return html`<${Row} title="Auto layout" onRemove=${() => patch({ layout: null })}>
      <div class="ins-row">
        <div class="ins-tbar" style=${{ display: 'flex', gap: '2px' }}>
          ${TB(() => setL({ mode: 'h' }), L.mode === 'h', html`<${MIcon} k="arrowR" />`, 'Horizontal')}
          ${TB(() => setL({ mode: 'v' }), L.mode === 'v', html`<${MIcon} k="arrowD" />`, 'Vertical')}
          ${L.mode === 'h' ? TB(() => setL({ wrap: !L.wrap }), !!L.wrap, html`<${MIcon} k="wrap" />`, 'Wrap') : null}
        </div>
        <${AlignGrid} L=${L} patch=${patch} />
      </div>
      <div class="ins-row">
        <${Num} label="Gap" value=${L.gap === 'auto' ? 0 : L.gap} onChange=${(v) => setL({ gap: Math.max(0, v) })} w="86px" title="Gap — number or $variable" bind=${bindFor(n, 'gap')} />
        ${TB(() => setL({ gap: L.gap === 'auto' ? 10 : 'auto' }), L.gap === 'auto', 'Auto', 'Space between')}
        ${L.mode === 'h' && L.wrap ? html`<${Num} label="Row" value=${L.gapRow} onChange=${(v) => setL({ gapRow: Math.max(0, v) })} w="74px" />` : null}
      </div>
      ${padOpen ? html`<${Fragment}>
        <div class="ins-grid2">
          <${Num} label="T" value=${pad[0]} onChange=${(v) => setPad(0, v)} />
          <${Num} label="R" value=${pad[1]} onChange=${(v) => setPad(1, v)} />
        </div>
        <div class="ins-grid2">
          <${Num} label="B" value=${pad[2]} onChange=${(v) => setPad(2, v)} />
          <${Num} label="L" value=${pad[3]} onChange=${(v) => setPad(3, v)} />
        </div>
        <div class="ins-row"><span class="ins-tlbl">Per-side padding</span><span class="ins-fspacer"></span><button class="ins-mini" title="Uniform padding" onClick=${() => setPadOpen(false)}>−</button></div>
      <//>` : html`<div class="ins-row">
        <${Num} label="↔" value=${pad[1]} onChange=${(v) => { const p2 = pad.slice(); p2[1] = p2[3] = Math.max(0, v); setL({ pad: p2 }); }} />
        <${Num} label="↕" value=${pad[0]} onChange=${(v) => { const p2 = pad.slice(); p2[0] = p2[2] = Math.max(0, v); setL({ pad: p2 }); }} />
        <button class="ins-mini" title="Per-side padding" onClick=${() => setPadOpen(true)}><${MIcon} k="sides" s="13" /></button>
      </div>`}
      <div class="ins-hint">Hug / fixed toggles for width and height are in the size fields above.</div>
    <//>`;
  }

  // child-of-layout controls: fill/fixed per axis (with numeric flex weights),
  // min/max size clamps + absolute opt-out. The engine has honored numeric
  // grow (layout.js growWeight) and minW/maxW/minH/maxH (clampSize) since v1 —
  // this section finally exposes them to humans, not just agents.
  function LayoutChildSec({ n, patch }) {
    // growW/growH: 'fixed' | 'fill' | number (flex weight; 'fill' ≡ 1)
    const mode = (g) => (typeof g === 'number' && g > 0) || g === 'fill' ? 'fill' : 'fixed';
    const weight = (g) => (typeof g === 'number' && g > 0 ? g : 1);
    const filling = mode(n.growW) === 'fill' || mode(n.growH) === 'fill';
    // 0 clears a clamp (sizes are non-negative, so 0 ≡ "no limit")
    const clamp = (k) => (v) => patch({ [k]: v > 0 ? v : null });
    return html`<${Row} title="In auto layout">
      <div class="ins-row">
        <select class="ins-select" value=${mode(n.growW)} onChange=${(e) => patch({ growW: e.target.value })}>
          <option value="fixed">W: Fixed</option><option value="fill">W: Fill</option>
        </select>
        <select class="ins-select" value=${mode(n.growH)} onChange=${(e) => patch({ growH: e.target.value })}>
          <option value="fixed">H: Fixed</option><option value="fill">H: Fill</option>
        </select>
      </div>
      ${filling ? html`<div class="ins-row">
        ${mode(n.growW) === 'fill' ? html`<${Num} label="W×" title="Fill weight — 2 takes twice the leftover of 1" value=${weight(n.growW)} min=${0.1} step="0.5" onChange=${(v) => patch({ growW: v === 1 ? 'fill' : v })} />` : null}
        ${mode(n.growH) === 'fill' ? html`<${Num} label="H×" title="Fill weight — 2 takes twice the leftover of 1" value=${weight(n.growH)} min=${0.1} step="0.5" onChange=${(v) => patch({ growH: v === 1 ? 'fill' : v })} />` : null}
      </div>` : null}
      <div class="ins-row">
        <${Num} label="≥W" title="Min width (0 = none)" value=${n.minW || 0} min=${0} onChange=${clamp('minW')} />
        <${Num} label="≤W" title="Max width (0 = none)" value=${n.maxW || 0} min=${0} onChange=${clamp('maxW')} />
      </div>
      <div class="ins-row">
        <${Num} label="≥H" title="Min height (0 = none)" value=${n.minH || 0} min=${0} onChange=${clamp('minH')} />
        <${Num} label="≤H" title="Max height (0 = none)" value=${n.maxH || 0} min=${0} onChange=${clamp('maxH')} />
      </div>
      <div class="ins-row">
        <button class=${'ins-tbtn' + (n.ignoreLayout ? ' on' : '')} title="Position absolutely (ignore auto layout)" onClick=${() => patch({ ignoreLayout: !n.ignoreLayout })}>Absolute</button>
      </div>
    <//>`;
  }

  // CLICK-THROUGH OVERRIDES (F2): ⌘-click an instance internal picks ONE
  // derived descendant; this section edits its override slot (text / fill /
  // stroke / visibility / opacity — the setInstanceOverride surface).
  function OverrideSec({ n, sel }) {
    if (!onInstanceCmd || !sel || sel.id !== n.id) return null;
    const byId = scene.allNodes();
    // resolve the target descendant IN THE MAIN via the id path
    let cur = byId[n.instanceOf];
    for (const seg of sel.path.split('/')) {
      const c = byId[seg];
      if (!c || !cur || c.parent !== cur.id) { cur = null; break; }
      cur = c;
    }
    const ov = (n.overrides && n.overrides[sel.path]) || {};
    const eff = cur ? { ...cur, ...ov } : ov;
    const send = (fields) => { onInstanceCmd('setInstanceOverride', { id: n.id, path: sel.path, ...fields }); scene.undo.stopCapturing(); };
    const f0 = (eff.fills || [])[0];
    const s0 = (eff.strokes || [])[0];
    return html`<${Row} title=${'Override — ' + ((cur && (cur.name || cur.type)) || 'layer')}>
      ${cur && cur.type === 'text' ? html`<div class="ins-row">
        <input class="ins-tin" style=${{ flex: 1 }} value=${eff.text || ''} spellcheck="false"
          onKeyDown=${(e) => e.stopPropagation()}
          onChange=${(e) => send({ text: e.target.value })} />
      </div>` : null}
      <div class="ins-row">
        <span class="ins-tlbl">Fill</span>
        <${ColorIn} value=${(f0 && f0.color) || '#c7ceea'} onChange=${(c) => send({ fill: c })} />
        <span class="ins-tlbl" style=${{ marginLeft: '8px' }}>Stroke</span>
        <${ColorIn} value=${(s0 && s0.color) || '#1f2430'} onChange=${(c) => send({ stroke: c, strokeWidth: (s0 && s0.weight) || 2 })} />
      </div>
      <div class="ins-row">
        <span class="ins-tlbl" style=${{ flex: 1 }}>Visible</span>
        <input type="checkbox" checked=${eff.visible !== false} onChange=${(e) => send({ visible: e.target.checked })} />
        <${Num} icon="opacity" suf="%" value=${Math.round((eff.opacity == null ? 1 : eff.opacity) * 100)} onChange=${(v) => send({ opacity: Math.max(0, Math.min(1, v / 100)) })} w="80px" />
      </div>
      ${n.overrides && n.overrides[sel.path] ? html`<div class="ins-row">
        <button class="ins-btn wide" title="Drop this descendants override" onClick=${() => { onInstanceCmd('resetOverrides', { id: n.id, path: sel.path }); scene.undo.stopCapturing(); }}>Reset this override</button>
      </div>` : null}
      <div class="ins-hint">⌘-click inside an instance picks a layer to override. Esc clears.</div>
    <//>`;
  }

  // COMPONENTS (F2): instance panel — main link, reset overrides, detach.
  // MAIN COMPONENT authoring: name, variant tags, and its PROPERTIES —
  // list + delete + an inline "Add property" form. A property drives one
  // inner part: boolean shows/hides it, text edits it, swap re-points a
  // nested component. Variants are the MULTI-STATE property; they live on
  // the copies (switch axes there) and on set membership here.
  function ComponentDefSec({ n }) {
    const [, bump] = useState(0);
    // ＋ flow: null → 'menu' (pick what to add) → a property type ('boolean' |
    // 'text' | 'swap') = the guided two-field form. Target is picked FIRST and
    // the name auto-fills from the part — no blank-form guessing.
    const [add9, setAdd9] = useState(null);
    const [pName, setPName] = useState('');
    const [pNamed, setPNamed] = useState(false); // user typed a name themselves
    const [pTarget, setPTarget] = useState('');
    const [pDefault, setPDefault] = useState(null); // var props: the default value
    const [pApply, setPApply] = useState(''); // var props: optional part to bind now
    const [pField, setPField] = useState('cornerRadius'); // number vars: which field
    const [pErr, setPErr] = useState(null); // last add error — NEVER fail silently
    const [axisEdit, setAxisEdit] = useState(null); // axis name being renamed
    const setShare9 = null; // errors surface via title/revert; toast lives app-side
    if (!n.component || !onInstanceCmd) return null;
    const props = n.component.props || {};
    const byId = scene.allNodes();
    // descendants as relative paths (depth ≤ 3) for the target picker
    const targets = [];
    const walk = (pid, path, depth, indent) => {
      if (depth > 3) return;
      scene.childrenOf(pid).forEach((c) => {
        if (c.type === 'edge') return;
        const p9 = path ? path + '/' + c.id : c.id;
        targets.push({ path: p9, label: indent + (c.name || c.type), type: c.type });
        walk(c.id, p9, depth + 1, indent + '· ');
      });
    };
    walk(n.id, '', 1, '');
    const eligibleOf = (ty) => targets.filter((t) => ty === 'swap' ? t.type === 'instance' : ty === 'text' ? t.type === 'text' : true);
    const eligible = add9 && add9 !== 'menu' ? eligibleOf(add9) : [];
    const nameOfPath = (p9) => { const last = String(p9).split('/').pop(); const nd = byId[last]; return (nd && (nd.name || nd.type)) || p9; };
    const isVarType = (t) => t === 'color' || t === 'number' || t === 'text' || t === 'boolean';
    const closeAdd = () => { setAdd9(null); setPName(''); setPNamed(false); setPTarget(''); setPDefault(null); setPApply(''); setPErr(null); };
    const add = () => {
      const nm = pName.trim();
      if (!nm || (!isVarType(add9) && !pTarget)) return;
      const dv = pDefault != null ? pDefault : (add9 === 'number' ? 0 : add9 === 'color' ? '#9747ff' : add9 === 'boolean' ? true : '');
      const r = isVarType(add9)
        ? onInstanceCmd('defineComponentProp', { componentId: n.id, name: nm, type: add9, defaultValue: dv })
        : onInstanceCmd('defineComponentProp', { componentId: n.id, name: nm, type: add9, target: pTarget });
      if (r && r.error) { setPErr(r.error); scene.undo.stopCapturing(); return; }
      // Apply-to: bind the chosen part's field to the new variable right away —
      // a variable nothing references is the #1 "why is it not applied" trap.
      if (isVarType(add9) && add9 !== 'color' && pApply) {
        const partId = String(pApply).split('/').pop();
        const field = add9 === 'boolean' ? 'visible' : add9 === 'text' ? 'text' : pField;
        const rb = onInstanceCmd('bindVariable', { id: partId, field, name: nm });
        if (rb && rb.error) { setPErr(rb.error); scene.undo.stopCapturing(); return; }
      }
      closeAdd(); bump((x) => x + 1);
      scene.undo.stopCapturing();
    };
    const tags = Object.entries(n.component.variants || {}).map(([k9, v9]) => k9 + ': ' + v9).join(' · ');
    const addVariant = () => {
      const dupId = scene.duplicateNode(n.id);
      if (!dupId) return;
      const setKey = n.component.set || n.id;
      const baseTag = (n.component.variants && n.component.variants.state) || String(n.name || 'a').split('/').pop() || 'a';
      if (!n.component.set) scene.patchNode(n.id, { component: { ...n.component, set: setKey, variants: { ...(n.component.variants || {}), state: baseTag } } }, { capture: false });
      const d9 = scene.readNode(dupId);
      const members = Object.values(scene.allNodes()).filter((m9) => m9.component && m9.component.set === setKey);
      const taken = new Set(members.map((m9) => String((m9.component.variants || {}).state || '').toLowerCase()));
      let v9 = baseTag + ' 2'; let k9 = 2;
      while (taken.has(v9.toLowerCase())) v9 = baseTag + ' ' + ++k9;
      scene.patchNode(dupId, { x: (n.x || 0) + (n.w || 80) + 40, component: { ...d9.component, key: dupId, set: setKey, variants: { ...(d9.component.variants || {}), state: v9 } } }, { capture: false });
      scene.undo.stopCapturing();
      bump((x) => x + 1);
    };
    // ONE ＋ menu for everything the component can grow: a variant, or a
    // property copies get as a control — in plain language, disabled with a
    // reason when the component has no matching part inside.
    // Everything a component can grow is a VARIABLE copies can set (boolean /
    // text / number / colour — all local, all shadow same-named doc variables)
    // — plus a variant, and Swap (inherently part-driven, so it alone can be
    // unavailable, with the reason spelled out).
    const TYPE_ITEMS = [
      ['variant', 'New variant', 'Duplicate this component as a switchable state beside it (Default / Hover, On / Off)'],
      ['boolean', 'True / false', 'Copies get a toggle: attach it to a part to show or hide it, or bind $name yourself'],
      ['text', 'Text', 'Copies get a text field: attach it to a text layer to drive its content'],
      ['number', 'Number', 'Copies get a number: attach it to a size, radius or spacing inside as $name'],
      ['color', 'Colour', 'Copies get a colour: use $name in any colour field inside; it wins over a document variable with the same name'],
      ['swap', 'Swap a part', 'Copies get a picker that swaps one nested component for another'],
    ];
    const addMenu = add9 === 'menu' ? html`<div class="ins-stylemgr">
      ${TYPE_ITEMS.map(([k9, l9, d9]) => {
        const ok9 = k9 === 'variant' || isVarType(k9) || eligibleOf(k9).length > 0;
        return html`<button key=${k9} class="ins-styleopt" disabled=${!ok9} style=${ok9 ? null : { opacity: 0.4 }}
          title=${ok9 ? d9 : 'No nested components inside this component'}
          onClick=${() => { if (!ok9) return; if (k9 === 'variant') { addVariant(); closeAdd(); } else { setAdd9(k9); setPName(''); setPNamed(false); setPTarget(''); setPDefault(null); setPApply(''); setPField('cornerRadius'); } }}><b>${l9}</b></button>`;
      })}
    </div>` : null;
    return html`<${Row} title="Component" onAdd=${() => (add9 ? closeAdd() : setAdd9('menu'))}>
      ${addMenu}
      <div class="ins-row">
        <span class="ins-paintlbl" style=${{ flex: 1 }}>${n.component.name || n.name || 'Component'}</span>
        ${tags ? html`<span class="ins-fsuf" title="This is one variant in its set — copies switch variants in their own panel">${tags}</span>` : null}
      </div>
      ${(() => {
        // VARIANT AXES for set members: this member's value per axis is
        // editable in place (the axis is the multi-state property).
        if (!n.component.set) return null;
        const members = Object.values(byId).filter((m9) => m9.component && m9.component.set === n.component.set);
        const axes = {}; members.forEach((m9) => Object.keys(m9.component.variants || {}).forEach((k9) => { axes[k9] = 1; }));
        const cur = n.component.variants || {};
        return Object.keys(axes).map((ax) => html`<div key=${'ax-' + ax} class="ins-row">
          ${axisEdit === ax
            ? html`<input class="ins-tin" style=${{ width: '76px' }} autoFocus defaultValue=${ax} spellcheck="false"
                onKeyDown=${(e) => { e.stopPropagation(); if (e.key === 'Enter' || e.keyCode === 13) { const to9 = e.target.value.trim(); if (to9 && to9 !== ax) { const r9 = onInstanceCmd('renameVariantAxis', { componentId: n.id, from: ax, to: to9 }); if (r9 && r9.error) setShare9 && setShare9(r9.error); } setAxisEdit(null); bump((x) => x + 1); } if (e.key === 'Escape' || e.keyCode === 27) setAxisEdit(null); }}
                onBlur=${() => setAxisEdit(null)} />`
            : html`<span class="ins-tlbl ins-axname" style=${{ minWidth: '64px' }} title=${'Variant axis ' + ax + ' — click to rename it across the whole set'} onClick=${() => setAxisEdit(ax)}>${ax}</span>`}
          <input class="ins-tin" style=${{ flex: 1 }} value=${cur[ax] == null ? '' : String(cur[ax])} spellcheck="false"
            onKeyDown=${(e) => e.stopPropagation()}
            onChange=${(e) => { const v9 = e.target.value.trim(); if (v9) { onInstanceCmd('setVariantProps', { id: n.id, props: { [ax]: v9 } }); scene.undo.stopCapturing(); bump((x) => x + 1); } }} />
        </div>`);
      })()}
      ${Object.entries(props).map(([pn, def9]) => !def9.target ? html`<div key=${pn} class="ins-row">
        <span class="ins-tlbl" style=${{ minWidth: '64px' }} title=${'Parts inside use this as $' + pn + ': it wins over a document variable with the same name'}>$${pn}</span>
        ${(() => {
          const setDef = (v) => { onInstanceCmd('defineComponentProp', { componentId: n.id, name: pn, type: def9.type, defaultValue: v }); scene.undo.stopCapturing(); bump((x) => x + 1); };
          if (def9.type === 'color') return html`<${ColorField} value=${def9.default} onChange=${setDef} varsOk=${true} />`;
          if (def9.type === 'number') return html`<${Num} icon="scrub" value=${+def9.default || 0} onChange=${setDef} w="80px" title="Default value — copies can set their own" />`;
          if (def9.type === 'boolean') return html`<input type="checkbox" checked=${!!def9.default} onChange=${(e) => setDef(e.target.checked)} />`;
          return html`<input class="ins-tin" style=${{ flex: 1 }} value=${def9.default == null ? '' : String(def9.default)} spellcheck="false" onKeyDown=${(e) => e.stopPropagation()} onChange=${(e) => setDef(e.target.value)} />`;
        })()}
        <span class="spacer"></span>
        <button class="ins-mini" title="Remove this variable" onClick=${() => { onInstanceCmd('defineComponentProp', { componentId: n.id, name: pn, remove: true }); scene.undo.stopCapturing(); bump((x) => x + 1); }}>−</button>
      </div>` : html`<div key=${pn} class="ins-row">
        <span class="ins-tlbl" style=${{ minWidth: '64px' }}>${pn}</span>
        <span class="ins-fsuf" style=${{ flex: 1 }}>${(def9.type === 'boolean' ? 'shows or hides ' : def9.type === 'text' ? 'edits ' : 'swaps ') + nameOfPath(def9.target)}</span>
        <button class="ins-mini" title="Remove this property" onClick=${() => { onInstanceCmd('defineComponentProp', { componentId: n.id, name: pn, remove: true }); scene.undo.stopCapturing(); bump((x) => x + 1); }}>−</button>
      </div>`)}
      ${!Object.keys(props).length && !add9 ? html`<div class="ins-empty">Copies stay linked to this original. ＋ adds a variant or a control copies can use.</div>` : null}
      ${add9 && add9 !== 'menu' && isVarType(add9) ? html`<${Fragment}>
        <div class="ins-row">
          <span class="ins-tlbl" title="Parts inside reference it as $name">Name</span>
          <input class="ins-tin" style=${{ flex: 1 }} placeholder=${add9 === 'color' ? 'accent' : 'radius'} value=${pName} spellcheck="false" autoFocus
            onKeyDown=${(e) => { e.stopPropagation(); if (e.key === 'Enter' || e.keyCode === 13) add(); if (e.key === 'Escape' || e.keyCode === 27) closeAdd(); }}
            onInput=${(e) => { setPName(e.target.value.replace(/[^a-zA-Z0-9-]/g, '')); setPNamed(true); }} />
        </div>
        <div class="ins-row">
          <span class="ins-tlbl" title="What the main uses until a copy sets its own">Default</span>
          ${add9 === 'color' ? html`<${ColorField} value=${pDefault == null ? '#9747ff' : pDefault} onChange=${(c) => setPDefault(c)} varsOk=${true} />`
          : add9 === 'number' ? html`<${Num} icon="scrub" value=${pDefault == null ? 0 : +pDefault} onChange=${(v) => setPDefault(v)} w="84px" title="Default value" />`
          : add9 === 'boolean' ? html`<input type="checkbox" checked=${pDefault == null ? true : !!pDefault} onChange=${(e) => setPDefault(e.target.checked)} />`
          : html`<input class="ins-tin" style=${{ flex: 1 }} placeholder="Default text" value=${pDefault == null ? '' : pDefault} spellcheck="false" onKeyDown=${(e) => e.stopPropagation()} onInput=${(e) => setPDefault(e.target.value)} />`}
        </div>
        ${add9 !== 'color' ? html`<div class="ins-row">
          <span class="ins-tlbl" title="Bind a part to the variable right away (optional)">Apply to</span>
          <select class="ins-select" style=${{ flex: 1 }} value=${pApply} onChange=${(e) => setPApply(e.target.value)}>
            <option value="">Nothing yet</option>
            ${add9 !== 'text' ? html`<option value=${n.id}>This component</option>` : null}
            ${(add9 === 'text' ? targets.filter((t) => t.type === 'text') : targets).map((t) => html`<option key=${t.path} value=${t.path}>${t.label}</option>`)}
          </select>
        </div>` : null}
        ${add9 === 'number' && pApply ? html`<div class="ins-row">
          <span class="ins-tlbl">Drives</span>
          <select class="ins-select" style=${{ flex: 1 }} value=${pField} onChange=${(e) => setPField(e.target.value)}>
            <option value="cornerRadius">Corner radius</option><option value="w">Width</option><option value="h">Height</option>
            <option value="fontSize">Text size</option><option value="strokeWidth">Stroke width</option><option value="opacity">Opacity</option>
          </select>
        </div>` : null}
        <div class="ins-hint">${add9 === 'color' ? 'Pick ' + ('$' + (pName.trim() || 'name')) + ' in any colour field inside; copies can then change it without detaching.'
          : add9 === 'boolean' ? 'Shows or hides whatever it is applied to — copies get the toggle.'
          : add9 === 'text' ? 'Drives the text of whatever it is applied to — copies get the field.'
          : 'Copies can change it without detaching; it also wins over a document variable named ' + ('$' + (pName.trim() || 'name')) + '.'}</div>
        ${pErr ? html`<div class="ins-hint" style=${{ color: 'var(--danger, #d5443c)' }}>${pErr}</div>` : null}
        <div class="ins-row">
          <button class="ins-btn" onClick=${closeAdd}>Cancel</button>
          <button class="ins-btn wide" disabled=${!pName.trim()} onClick=${add}>Add</button>
        </div>
      <//>` : null}
      ${add9 && add9 !== 'menu' && !isVarType(add9) ? html`<${Fragment}>
        <div class="ins-row">
          <select class="ins-select" value=${pTarget} autoFocus
            onChange=${(e) => { const v9 = e.target.value; setPTarget(v9); if (!pNamed) setPName(nameOfPath(v9)); }}>
            <option value="" disabled>${add9 === 'boolean' ? 'Pick the part to show or hide' : add9 === 'text' ? 'Pick the text to edit' : 'Pick the component to swap'}</option>
            ${eligible.map((t) => html`<option key=${t.path} value=${t.path}>${t.label}</option>`)}
          </select>
        </div>
        <div class="ins-row">
          <span class="ins-tlbl" title="What the control is called on copies">Name</span>
          <input class="ins-tin" style=${{ flex: 1 }} placeholder="Shown on copies" value=${pName} spellcheck="false"
            onKeyDown=${(e) => { e.stopPropagation(); if (e.key === 'Enter' || e.keyCode === 13) add(); if (e.key === 'Escape' || e.keyCode === 27) closeAdd(); }}
            onInput=${(e) => { setPName(e.target.value); setPNamed(true); }} />
        </div>
        ${pErr ? html`<div class="ins-hint" style=${{ color: 'var(--danger, #d5443c)' }}>${pErr}</div>` : null}
        <div class="ins-row">
          <button class="ins-btn" onClick=${closeAdd}>Cancel</button>
          <button class="ins-btn wide" disabled=${!pName.trim() || !pTarget} onClick=${add}>Add</button>
        </div>
      <//>` : null}
    <//>`;
  }

  /**
   * A component's text prop. Typing used to write to the document on EVERY
   * keystroke, and each write is a CRDT transaction plus a repaint of the
   * instance — on a large file the field ran seconds behind the keyboard.
   * The draft is local; the canvas still previews on a short idle, and blur or
   * Enter commits at once, so nothing is ever lost on the way out.
   */
  function PropText({ value, onCommit }) {
    const [draft, setDraft] = useState(null);
    const timer = useRef(0);
    const flush = (v) => { clearTimeout(timer.current); timer.current = 0; onCommit(v); };
    useEffect(() => () => clearTimeout(timer.current), []);
    return html`<input class="ins-tin" style=${{ flex: 1 }} spellcheck="false"
      value=${draft != null ? draft : (value == null ? '' : String(value))}
      onInput=${(e) => {
        const v = e.target.value; setDraft(v);
        clearTimeout(timer.current);
        timer.current = setTimeout(() => { timer.current = 0; onCommit(v); }, 220);
      }}
      onKeyDown=${(e) => { e.stopPropagation(); if (e.key === 'Enter') { e.preventDefault(); flush(e.target.value); setDraft(null); } }}
      onBlur=${(e) => { flush(e.target.value); setDraft(null); }} />`;
  }

  function InstanceSec({ n, patch }) {
    const main = n.instanceOf ? scene.readNode(n.instanceOf) : null;
    const ovCount = n.overrides ? Object.keys(n.overrides).length : 0;
    return html`<${Row} title="Instance">
      <div class="ins-row">
        <span class="ins-paintlbl" style=${{ flex: 1 }} title=${n.instanceOf}>${main ? ((main.component && main.component.name) || main.name || 'Component') : 'Missing component'}</span>
        ${ovCount ? html`<span class="ins-fsuf" title="Overridden fields">${ovCount} edited</span>` : null}
      </div>
      <div class="ins-row">
        ${ovCount ? html`<button class="ins-btn" title="Drop every override — back to the main" onClick=${() => { patch({ overrides: null }); scene.undo.stopCapturing(); }}>Reset</button>` : null}
        <button class="ins-btn wide" title="Detach: turn this instance into plain editable layers" onClick=${() => { if (onDetachInstance) onDetachInstance(n.id); }}>Detach</button>
      </div>
      ${(() => {
        // VARIANT AXES: union the set members' variant tags into per-axis
        // selects; picking re-points instanceOf to the matching sibling.
        if (!main || !main.component || !main.component.set || !onInstanceCmd) return null;
        const all9 = scene.allNodes();
        const members = Object.values(all9).filter((m9) => m9.component && m9.component.set === main.component.set);
        const axes = {};
        for (const m9 of members) for (const [k9, v9] of Object.entries(m9.component.variants || {})) (axes[k9] = axes[k9] || new Set()).add(String(v9));
        const cur9 = main.component.variants || {};
        const names9 = Object.keys(axes);
        if (!names9.length) return null;
        return names9.map((ax) => {
          const vals9 = [...axes[ax]];
          const set9 = (v9) => { onInstanceCmd('setInstanceVariant', { id: n.id, props: { [ax]: v9 } }); scene.undo.stopCapturing(); };
          // Two states = a toggle; more = a dropdown. Same property, same
          // semantics — the axis is just a multi-state parameter.
          return html`<div key=${'vx-' + ax} class="ins-row">
            <span class="ins-tlbl" style=${{ minWidth: '64px' }}>${ax}</span>
            ${vals9.length === 2 ? html`<span class="ins-ghead" style=${{ marginLeft: 'auto' }}>
              ${vals9.map((v9) => html`<button key=${v9} class=${'ins-gh' + (String(cur9[ax] ?? '') === v9 ? ' on' : '')} onClick=${() => set9(v9)}>${v9}</button>`)}
            </span>` : html`<select class="ins-select" value=${String(cur9[ax] ?? '')} onChange=${(e) => set9(e.target.value)}>
              ${vals9.map((v9) => html`<option key=${v9} value=${v9}>${v9}</option>`)}
            </select>`}
          </div>`;
        });
      })()}
      ${(() => {
        // COMPONENT PROPS: boolean → checkbox, text → input
        const defs9 = (main && main.component && main.component.props) || {};
        const names9 = Object.keys(defs9);
        if (!names9.length || !onInstanceCmd) return null;
        const vals9 = n.props || {};
        return names9.map((pn) => {
          const def9 = defs9[pn];
          const v9 = vals9[pn] !== undefined ? vals9[pn] : def9.default;
          const setP9 = (v) => { onInstanceCmd('setInstanceProps', { id: n.id, props: { [pn]: v } }); scene.undo.stopCapturing(); };
          const lbl9 = def9.target ? pn : '$' + pn;
          const reset9 = vals9[pn] !== undefined ? html`<button class="ins-mini" title="Back to the component default" onClick=${() => setP9(null)}>↺</button>` : null;
          if (def9.type === 'boolean') return html`<div key=${'cp-' + pn} class="ins-row">
            <span class="ins-tlbl" style=${{ flex: 1 }}>${lbl9}</span>
            <input type="checkbox" checked=${!!v9} onChange=${(e) => setP9(e.target.checked)} />
            ${reset9}
          </div>`;
          if (def9.type === 'color') return html`<div key=${'cp-' + pn} class="ins-row">
            <span class="ins-tlbl" style=${{ minWidth: '64px' }} title=${'This copy’s $' + pn}>${lbl9}</span>
            <${ColorField} value=${v9} onChange=${(c) => setP9(c)} varsOk=${true} />
            ${reset9}
          </div>`;
          if (def9.type === 'number') return html`<div key=${'cp-' + pn} class="ins-row">
            <span class="ins-tlbl" style=${{ minWidth: '64px' }} title=${'This copy’s $' + pn}>${lbl9}</span>
            <${Num} icon="scrub" value=${+v9 || 0} onChange=${(v) => setP9(v)} w="84px" title="This copy's value — ↺ returns to the default" />
            <span class="spacer"></span>
            ${reset9}
          </div>`;
          return html`<div key=${'cp-' + pn} class="ins-row">
            <span class="ins-tlbl" style=${{ minWidth: '64px' }}>${pn}</span>
            <${PropText} value=${v9} onCommit=${(v) => setP9(v)} />
            ${reset9}
          </div>`;
        });
      })()}
      <div class="ins-hint">Edits to the original apply here live. ⌘-click reaches inside this copy for one-off changes; Detach makes it plain layers.</div>
    <//>`;
  }

  // VARIABLES (F3): the doc-level panel, shown in the inspector's empty
  // state. Modes across the top; one row per variable with the ACTIVE mode's
  // value editable (color swatch+hex, or number/=expression). Add variable /
  // add mode inline. Everything writes through varsApi (kit.meta.vars).
  function VariablesSec({ flat } = {}) {
    const [, bump] = useState(0);
    const [draft, setDraft] = useState('');
    const [modeDraft, setModeDraft] = useState(null); // null = closed
    const [edits, setEdits] = useState({}); // varName -> in-progress value text
    const editsRef = useRef({}); // sync mirror: Enter/Escape then blur must not double-commit
    if (!varsApi) return null;
    const V = varsApi.get();
    const mode = V.mode && V.modes.includes(V.mode) ? V.mode : V.modes[0];
    const write = (nv) => { varsApi.set(nv); bump((x) => x + 1); scene.undo.stopCapturing(); };
    const setVal = (name, val) => { const nv = JSON.parse(JSON.stringify(V)); nv.vars[name].values[mode] = val; write(nv); };
    // Value edits buffer locally and validate ON COMMIT (blur/Enter): partial
    // input like "#ff" or "$br" must never be rejected mid-typing, and collab
    // re-renders must never wipe the text being typed. Invalid commits revert.
    const editVal = (name, text) => { editsRef.current = { ...editsRef.current, [name]: text }; setEdits(editsRef.current); };
    const cancelVal = (name) => { const n9 = { ...editsRef.current }; delete n9[name]; editsRef.current = n9; setEdits(n9); };
    const commitVal = (name) => {
      const d9 = editsRef.current[name]; if (d9 == null) return;
      cancelVal(name);
      const v = String(d9).trim();
      let next = null;
      const ink9 = parseCmykLiteral(v);
      if (ink9) next = fmtCmykLiteral(ink9);
      else if (varsApi.hex.test(v) || v[0] === '$' || v[0] === '=') next = v;
      else if (v !== '' && isFinite(+v)) next = +v;
      if (next == null) return; // invalid: the row falls back to the stored value
      const rec9 = V.vars[name];
      const prev = rec9 && rec9.values ? rec9.values[mode] : null;
      if (next !== prev) setVal(name, next);
    };
    const rows = Object.entries(V.vars || {});
    const addVar = () => {
      const name = draft.trim();
      if (!/^[a-z][a-z0-9-]{0,40}$/i.test(name) || V.vars[name]) return;
      const nv = JSON.parse(JSON.stringify(V));
      nv.vars[name] = { type: 'color', values: Object.fromEntries(V.modes.map((m) => [m, '#9747ff'])) };
      setDraft(''); write(nv);
    };
    const addMode = () => {
      const m = (modeDraft || '').trim();
      if (!/^[a-z][a-z0-9-]{0,24}$/i.test(m) || V.modes.includes(m)) return;
      const nv = JSON.parse(JSON.stringify(V));
      nv.modes.push(m);
      for (const rec of Object.values(nv.vars)) if (rec.values[nv.modes[0]] != null) rec.values[m] = rec.values[nv.modes[0]];
      setModeDraft(null); write(nv);
    };
    // NOTE: no per-render Wrap component here — defining a component TYPE
    // inside render remounts the subtree every state change (inputs lose
    // focus per keystroke). Build the body once, wrap it conditionally.
    const body = html`
      <div class="ins-row">
        <select class="ins-select" title="Active mode — switching restyles every $variable in the design" value=${mode} onChange=${(e) => { const nv = JSON.parse(JSON.stringify(V)); nv.mode = e.target.value; write(nv); }}>
          ${V.modes.map((m) => html`<option key=${m} value=${m}>${m}</option>`)}
        </select>
        ${modeDraft == null
          ? html`<button class="ins-mini" title="Add a mode (light/dark, brand A/B)" onClick=${() => setModeDraft('')}>+</button>`
          : html`<input class="ins-tin" style=${{ width: '90px' }} placeholder="mode name" value=${modeDraft} autoFocus
              onKeyDown=${(e) => { e.stopPropagation(); if (e.key === 'Enter') addMode(); if (e.key === 'Escape') setModeDraft(null); }}
              onInput=${(e) => setModeDraft(e.target.value)} onBlur=${addMode} />`}
      </div>
      ${rows.map(([name, rec]) => {
        const raw = rec.values ? rec.values[mode] : null;
        const resolved = varsApi.resolve(name);
        const isColor = (rec.type || 'color') === 'color';
        return html`<div key=${name} class="ins-row" title=${'$' + name + (typeof raw === 'string' && (raw[0] === '$' || raw[0] === '=') ? ' — ' + raw : '')}>
          ${isColor ? html`<span class="ins-paintsw" style=${{ background: typeof resolved === 'string' ? resolved : '#888' }}></span>` : html`<span class="ins-paintsw" style=${{ background: 'transparent', border: 'none', textAlign: 'center', fontSize: '10px', lineHeight: '16px' }}>№</span>`}
          <span class="ins-paintlbl" style=${{ minWidth: '64px' }}>${name}</span>
          <input class="ins-tin" style=${{ flex: 1, minWidth: '60px' }} value=${edits[name] != null ? edits[name] : (raw == null ? '' : String(raw))} spellcheck="false"
            onInput=${(e) => editVal(name, e.target.value)}
            onKeyDown=${(e) => { e.stopPropagation(); if (e.key === 'Enter') { commitVal(name); e.target.blur(); } if (e.key === 'Escape') { cancelVal(name); e.target.blur(); } }}
            onBlur=${() => commitVal(name)} />
          ${!isColor && typeof resolved === 'number' ? html`<span class="ins-fsuf" title="Resolved value">${resolved}</span>` : null}
          <button class="ins-mini" title="Delete variable" onClick=${() => { const nv = JSON.parse(JSON.stringify(V)); delete nv.vars[name]; write(nv); }}>−</button>
        </div>`;
      })}
      <div class="ins-row">
        <input class="ins-tin" style=${{ flex: 1 }} placeholder="New variable name" value=${draft} spellcheck="false"
          onKeyDown=${(e) => { e.stopPropagation(); if (e.key === 'Enter') addVar(); }}
          onInput=${(e) => setDraft(e.target.value)} />
        <button class="ins-mini" title="Add color variable (edit its value after — #hex, number, $alias or =expression)" onClick=${addVar}>+</button>
      </div>
      <div class="ins-hint">Use $name in any color. =expressions compute from other variables (=gap * 2).${printColor ? ' Print ink works too: C0 M20 Y100 K0.' : ''} Switching mode restyles the design live.</div>`;
    return flat ? html`<div class="ins-flat">${body}</div>` : html`<${Row} title="Variables" onAdd=${null}>${body}<//>`;
  }

  // COMPONENTS ASSETS (F2): doc-level component list in the empty state —
  // every main with its size, variant tags and live instance count; Place
  // drops a new instance next to the main.
  function ComponentsSec({ flat } = {}) {
    const [, bump] = useState(0);
    const [pubMsg, setPubMsg] = useState(null); // { id, ok } transient publish feedback
    const [menu, setMenu] = useState(null); // { id, x, y } card context menu (panel-relative)
    if (!onInstanceCmd) return null;
    const byId = scene.allNodes();
    const mains = Object.values(byId).filter((m) => m.component);
    const counts = {};
    for (const n of Object.values(byId)) if (n.type === 'instance' && n.instanceOf) counts[n.instanceOf] = (counts[n.instanceOf] || 0) + 1;
    const ca = compAssets || {};
    const place = (m) => {
      if (ca.place) ca.place(m.id);
      else { onInstanceCmd('placeInstance', { componentId: m.id, x: (m.x || 0) + (m.w || 80) + 24, y: m.y || 0, parent: m.parent ?? null }); scene.undo.stopCapturing(); }
      bump((x) => x + 1);
    };
    const publish = async (m, libName) => {
      const r = await ca.publish(m.id, libName);
      setPubMsg({ id: m.id, ok: !(r && r.error), t: (r && r.error) || (r && r.priv ? 'Saved to ' + (libName || 'Shared') + ' — publish it from the Library tab' : 'Added to ' + (libName || 'Shared')) });
      setTimeout(() => setPubMsg(null), 2400);
    };
    // Viewport-FIXED menu (see scripts-panel.js): panel-anchored placement
    // grew the panel's scrollHeight and stacked under later siblings.
    const openMenu = (e, m) => {
      e.preventDefault(); e.stopPropagation();
      const libs = ca.libOn && ca.libOn() && ca.libNames ? ca.libNames().length : 0;
      const estH = 118 + (libs ? 26 + libs * 30 : 0) + 8;
      setMenu({
        id: m.id,
        x: Math.max(6, Math.min(e.clientX, window.innerWidth - 196)),
        y: Math.max(6, Math.min(e.clientY + 4, window.innerHeight - estH)),
      });
    };
    // Same rule as VariablesSec: never define a component type per render.
    const body = html`
      ${mains.length ? html`<div class="ins-comps">
        ${mains.map((m) => {
          const tags = Object.values(m.component.variants || {}).join(' · ');
          const nm = (m.component.name || m.name || 'Component') + (tags ? ' · ' + tags : '');
          return html`<div key=${m.id} class="ins-compcard" title="Click to place a copy. Right-click for more."
            onClick=${() => place(m)} onContextMenu=${(e) => openMenu(e, m)}>
            <div class="ins-compthumb">${ca.thumbOf ? ca.thumbOf(m.id) : null}</div>
            <div class="ins-comprow">
              <span class="ins-compname" title=${nm}>${nm}</span>
              ${counts[m.id] ? html`<span class="ins-compcount" title=${counts[m.id] + ' copies in this design'}>${counts[m.id]}</span>` : null}
            </div>
            ${pubMsg && pubMsg.id === m.id ? html`<div class=${'ins-pubmsg' + (pubMsg.ok ? '' : ' err')}>${pubMsg.t}</div>` : null}
          </div>`;
        })}
      </div>` : html`<div class="ins-empty">No components yet</div>`}
      <div class="ins-hint">Right-click an object → Create component. Right-click a card for more.</div>
      ${menu ? (() => {
        const m = byId[menu.id]; if (!m) return null;
        const close = () => setMenu(null);
        const Item = (label, fn, cls) => html`<button class=${'ve-cm-item' + (cls ? ' ' + cls : '')} onClick=${() => { close(); fn(); }}>${label}</button>`;
        return html`<${Fragment}>
          <div class="ve-cm-bd" style=${{ position: 'fixed', zIndex: 999 }} onClick=${close} onContextMenu=${(e) => { e.preventDefault(); close(); }}></div>
          <div class="ve-cardmenu" popover="manual" ref=${openMenuAsPopover}
            style=${{ position: 'fixed', zIndex: 1000, inset: 'auto', margin: 0, left: menu.x + 'px', top: menu.y + 'px' }}>
            ${Item('Place a copy', () => place(m))}
            ${ca.editMain ? Item('Edit the original', () => ca.editMain(m.id)) : null}
            ${ca.locate ? Item('Find copies on the canvas', () => ca.locate(m.id)) : null}
            ${ca.libOn && ca.libOn() && ca.libNames ? html`<${Fragment}>
              <div class="ve-cm-sep">Add to library</div>
              ${ca.libNames().map((l9) => html`<button key=${l9} class="ve-cm-item" onClick=${() => { close(); publish(m, l9); }}>${l9}</button>`)}
            <//>` : null}
            <div class="ve-cm-sep"></div>
            ${Item('Delete component', () => { ca.removeComponent(m.id); bump((x) => x + 1); }, 'danger')}
          </div>
        <//>`;
      })() : null}`;
    return flat ? html`<div class="ins-flat">${body}</div>` : html`<${Row} title="Components">${body}<//>`;
  }

  // Constraints: how a child follows its parent FRAME's resize. Shown for
  // children of plain frames (and absolute children of layout frames).
  function ConstraintsSec({ n, patch }) {
    const cn = n.constraints || {};
    const set = (k, v) => { patch({ constraints: { ...cn, [k]: v === (k === 'h' ? 'left' : 'top') ? undefined : v } }); scene.undo.stopCapturing(); };
    return html`<${Row} title="Constraints">
      <div class="ins-row">
        <select class="ins-select" title="Horizontal: follow the frame's width" value=${cn.h || 'left'} onChange=${(e) => set('h', e.target.value)}>
          <option value="left">H: Left</option><option value="right">H: Right</option><option value="both">H: Left + right</option><option value="center">H: Center</option><option value="scale">H: Scale</option>
        </select>
        <select class="ins-select" title="Vertical: follow the frame's height" value=${cn.v || 'top'} onChange=${(e) => set('v', e.target.value)}>
          <option value="top">V: Top</option><option value="bottom">V: Bottom</option><option value="both">V: Top + bottom</option><option value="center">V: Center</option><option value="scale">V: Scale</option>
        </select>
      </div>
    <//>`;
  }

  // FRAME-LOCAL GRIDS (Figma layout grids, plus coordinate labels): a frame
  // carries grids: [{ type: lines|dot|baseline|columns, step, count, gutter,
  // margin, color, opacity, offsetX/Y, snap, labels }]. Grid coords are
  // frame-local px - the same space as child x/y.
  const GRID_TYPE_LABELS = { lines: 'Lines', dot: 'Dots', baseline: 'Baseline', columns: 'Columns' };
  function GridsSec({ n, patch }) {
    const grids = Array.isArray(n.grids) ? n.grids : [];
    const set = (list) => patch({ grids: list.length ? list : null });
    const upd = (i, p) => { const ng = grids.map((g, j) => (j === i ? { ...g, ...p } : g)); set(ng); };
    const add = () => set([...grids, { type: grids.length ? 'columns' : 'lines', step: 100, count: 12, gutter: 20, margin: 0, color: '#9747ff', opacity: 0.22, offsetX: 0, offsetY: 0, snap: true, labels: false }]);
    if (!grids.length) return html`<${Row} title="Grids" onAdd=${add}><div class="ins-empty">No grids</div><//>`;
    return html`<${Row} title="Grids" onAdd=${add}>
      <${StyleRow} kind="grid" n=${n} patch=${patch} />
      ${grids.map((g, i) => html`<div key=${i} class="ins-gridrow">
        <div class="ins-row">
          <select class="ins-select" value=${g.type || 'lines'} onChange=${(e) => upd(i, { type: e.target.value, ...(e.target.value === 'baseline' ? { step: 24 } : {}), ...(e.target.value === 'dot' ? { step: 20 } : {}) })}>
            ${Object.entries(GRID_TYPE_LABELS).map(([k, l]) => html`<option key=${k} value=${k}>${l}</option>`)}
          </select>
          <${ColorIn} value=${g.color || '#9747ff'} onChange=${(c) => upd(i, { color: c })} />
          <button class="ins-mini" title="Remove grid" onClick=${() => set(grids.filter((_, j) => j !== i))}>−</button>
        </div>
        <div class="ins-row">
          ${g.type === 'columns'
            ? html`<${Num} label="N" value=${g.count || 12} min=${1} onChange=${(v) => upd(i, { count: Math.max(1, Math.min(24, Math.round(v))) })} w="64px" title="Columns" />
              <${Num} label="Gut" value=${g.gutter == null ? 20 : g.gutter} min=${0} onChange=${(v) => upd(i, { gutter: Math.max(0, v) })} w="72px" title="Gutter" />
              <${Num} label="Mrg" value=${g.margin || 0} min=${0} onChange=${(v) => upd(i, { margin: Math.max(0, v) })} w="72px" title="Side margin" />`
            : html`<${Num} label="Step" value=${g.step || 100} min=${2} onChange=${(v) => upd(i, { step: Math.max(2, v) })} w="80px" title="Grid step (frame px)" />
              <${Num} icon="opacity" suf="%" value=${Math.round((g.opacity == null ? 0.22 : g.opacity) * 100)} min=${2} onChange=${(v) => upd(i, { opacity: Math.max(0.02, Math.min(1, v / 100)) })} w="80px" title="Grid opacity" />`}
        </div>
        <div class="ins-row">
          <button class=${'ins-tbtn' + (g.snap !== false ? ' on' : '')} title="Objects snap to this grid while dragging" onClick=${() => upd(i, { snap: g.snap === false })}>Snap</button>
          <button class=${'ins-tbtn' + (g.labels ? ' on' : '')} title="Caption grid lines with their frame-local coordinates" onClick=${() => upd(i, { labels: !g.labels })}>Labels</button>
          ${g.type === 'columns' ? html`<${Num} icon="opacity" suf="%" value=${Math.round((g.opacity == null ? 0.22 : g.opacity) * 100)} min=${2} onChange=${(v) => upd(i, { opacity: Math.max(0.02, Math.min(1, v / 100)) })} w="80px" title="Grid opacity" />` : null}
        </div>
      </div>`)}
      <div class="ins-hint">Grid coordinates are frame-local px. Labels caption every line - a shared ruler for precise alignment.</div>
    <//>`;
  }

  // frame export: format buttons + raster oversampling (1x/2x/4x)
  function ExportSec({ n, onExportNode }) {
    const [scale, setScale] = useState(2);
    return html`<${Row} title="Export">
      <div class="ins-row">
        <button class="ins-btn wide" onClick=${() => onExportNode(n.id, 'png', scale)}>PNG</button>
        <button class="ins-btn wide" onClick=${() => onExportNode(n.id, 'svg')}>SVG</button>
        <button class="ins-btn wide" title="Vector PDF — this frame as one page" onClick=${() => onExportNode(n.id, 'pdf')}>PDF</button>
      </div>
      <div class="ins-row">
        <span class="ins-tlbl">Raster</span>
        ${[1, 2, 4].map((k9) => html`<button key=${k9} class=${'ins-tbtn' + (scale === k9 ? ' on' : '')} onClick=${() => setScale(k9)}>${k9}×</button>`)}
      </div>
    <//>`;
  }

  // ---- FRAME SIZE PRESETS -------------------------------------------------
  // ONE list (shared/vector/slides.js FRAME_PRESETS), shown in three places:
  // the row under W / H here, the size pill on the canvas and the Frame tool's
  // panel (those two in the vector app, through Inspector.PresetList). This
  // replaced a "Page size…" select with its own list, which disagreed with
  // the slide presets and reset to its placeholder after every pick
  // (2026-09-19). The row always names the preset the frame currently IS, or
  // Custom (Penpot ticks it; Figma shows it in the Frame dropdown).
  const PSVG = {
    portrait: '<rect width="12" height="20" x="6" y="2" rx="2"/>', // lucide rectangle-vertical
    landscape: '<rect width="20" height="12" x="2" y="6" rx="2"/>', // lucide rectangle-horizontal
    fit: '<path d="m15 15 6 6m-6-6v4.8m0-4.8h4.8"/><path d="M9 19.8V15m0 0H4.2M9 15l-6 6"/><path d="M15 4.2V9m0 0h4.8M15 9l6-6"/><path d="M9 4.2V9m0 0H4.2M9 9 3 3"/>', // lucide shrink
  };
  const Psvg = ({ k, s = 14 }) => html`<svg width=${s} height=${s} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" dangerouslySetInnerHTML=${{ __html: PSVG[k] || FIC[k] || '' }} />`;

  /** The grouped preset list. `w` / `h` (optional) tick the preset that size
   *  already is, landscape or portrait. Hosts mount it in their own chrome. */
  function PresetList({ w, h, onPick, groups = PRESET_GROUPS }) {
    const m = w != null && h != null ? matchPreset(w, h) : null;
    return html`<div class="ins-plist">
      ${groups.map((g) => html`<div key=${g.name} class="ins-pgrp">
        <div class="ins-phead">${g.name}</div>
        ${g.keys.map((k) => {
          const p = FRAME_PRESETS[k]; if (!p) return null;
          const on = !!(m && m.key === k);
          return html`<button key=${k} class=${'ins-popt' + (on ? ' on' : '')} onClick=${() => onPick(k)}>
            <span class="ins-pchk">${on ? Fsvg('check') : null}</span>
            <span class="ins-pname">${presetLabel(k)}</span>
            <span class="ins-pdim">${p.w} × ${p.h}</span>
          </button>`;
        })}
      </div>`)}
    </div>`;
  }

  /**
   * FIT TO CONTENT (Figma "Resize to fit", Sketch "Size to fit", Penpot "Fit
   * content"): the frame takes the bounds of what is inside it and nothing
   * moves on the canvas, because the children shift back by exactly what the
   * frame's origin moved. An auto-layout frame HUGS instead (its solver owns
   * the children). A rotated frame keeps its children in place too: the new
   * origin is worked out through its rotation. One undo step.
   */
  function fitFrameToContent(id) {
    const f = scene.readNode(id); if (!f || f.type !== 'frame') return false;
    const kids = scene.childrenOf(id).filter((c) => c.type !== 'edge' && c.visible !== false);
    if (!kids.length) return false;
    const release = scene.undo.hold ? scene.undo.hold() : null;
    try {
      if (f.layout) {
        scene.patchNode(id, { sizeW: 'hug', sizeH: 'hug' }, { capture: false });
        return true;
      }
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const c of kids) {
        const cw = +c.w || 0, ch = +c.h || 0;
        const th = ((c.rotation || 0) * Math.PI) / 180;
        // a rotated child's axis-aligned extent, turned about its own centre
        const ex = th ? (Math.abs(cw * Math.cos(th)) + Math.abs(ch * Math.sin(th))) / 2 : Math.abs(cw) / 2;
        const ey = th ? (Math.abs(cw * Math.sin(th)) + Math.abs(ch * Math.cos(th))) / 2 : Math.abs(ch) / 2;
        const cx = (+c.x || 0) + cw / 2, cy = (+c.y || 0) + ch / 2;
        x0 = Math.min(x0, cx - ex); y0 = Math.min(y0, cy - ey);
        x1 = Math.max(x1, cx + ex); y1 = Math.max(y1, cy + ey);
      }
      if (!isFinite(x0)) return false;
      const dx = x0, dy = y0, nw = Math.max(1, x1 - x0), nh = Math.max(1, y1 - y0);
      if (Math.abs(dx) < 0.01 && Math.abs(dy) < 0.01 && Math.abs(nw - f.w) < 0.01 && Math.abs(nh - f.h) < 0.01) return true;
      // origin in the parent: (x, y) + (c - c') + R(d + c' - c), c = old half
      // size, c' = new half size, d = the shift; with no rotation it is (x, y) + d
      const th = ((f.rotation || 0) * Math.PI) / 180, cs = Math.cos(th), sn = Math.sin(th);
      const hx = f.w / 2, hy = f.h / 2, nhx = nw / 2, nhy = nh / 2;
      const vx = dx + nhx - hx, vy = dy + nhy - hy;
      scene.patchNode(id, {
        x: (f.x || 0) + (hx - nhx) + (vx * cs - vy * sn),
        y: (f.y || 0) + (hy - nhy) + (vx * sn + vy * cs),
        w: nw, h: nh,
      }, { capture: false });
      for (const c of scene.childrenOf(id)) {
        if (c.type === 'edge') continue;
        scene.patchNode(c.id, { x: (c.x || 0) - dx, y: (c.y || 0) - dy }, { capture: false });
      }
      return true;
    } finally { if (release) release(); else scene.undo.stopCapturing(); }
  }

  /** Preset, orientation and Fit content for one frame, under W / H.
   *  `resize(dims)` is the host's field pipeline (constraints apply). */
  function FramePresetRow({ n, dims, resize }) {
    const [open, setOpen] = useState(null); // popover placement, null = closed
    const rowRef = useRef(null);
    useEffect(() => {
      if (!open) return;
      // an outside press or Esc closes it (the panel is a stacking context, so
      // a fixed backdrop would not reach the canvas)
      const away = (e) => { if (!(e.target && e.target.closest && e.target.closest('.ins-fpre'))) setOpen(null); };
      const esc = (e) => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(null); } };
      window.addEventListener('pointerdown', away, true);
      window.addEventListener('keydown', esc, true);
      return () => { window.removeEventListener('pointerdown', away, true); window.removeEventListener('keydown', esc, true); };
    }, [open]);
    const m = matchPreset(dims.w, dims.h);
    const ori = orientationOf(dims.w, dims.h);
    // (state classes computed out here: the shared-CSS guard reads every
    // string literal inside a class= expression as a class name)
    const portraitCls = ori === 'portrait' ? 'on' : '', landscapeCls = ori === 'landscape' ? 'on' : '';
    const hasKids = scene.childrenOf(n.id).some((c) => c.type !== 'edge' && c.visible !== false);
    const pick = (k) => { setOpen(null); const p = FRAME_PRESETS[k]; if (p) resize({ w: p.w, h: p.h }); };
    // a quarter turn: W and H swap, so a preset keeps its name either way
    const turn = (want) => { if (ori !== want && ori !== 'square') resize({ w: dims.h, h: dims.w }); };
    // Placed like the ColorField popover: in the offsetParent's padding box,
    // under the button when it fits, else above, never past the panel edges.
    const toggle = (e) => {
      if (open) { setOpen(null); return; }
      const b = e.currentTarget.getBoundingClientRect();
      const host = rowRef.current && rowRef.current.offsetParent;
      const panel = host && host.clientHeight >= 40 && host.clientWidth >= 40 ? host : null;
      const pr = panel ? panel.getBoundingClientRect() : { left: 0, top: 0, right: window.innerWidth || 800, bottom: window.innerHeight || 600 };
      const W = 248;
      const padW = panel ? panel.clientWidth : pr.right - pr.left;
      const left = Math.min(Math.max(6, b.left - pr.left - (panel ? panel.clientLeft : 0)), Math.max(6, padW - W - 6));
      const sTop = panel ? panel.scrollTop : 0, cTop = panel ? panel.clientTop : 0;
      const boxH = panel ? panel.clientHeight : pr.bottom - pr.top;
      const topIn = b.top - pr.top - cTop + sTop, botIn = b.bottom - pr.top - cTop + sTop;
      const below = pr.bottom - b.bottom - 10, above = b.top - pr.top - 10;
      setOpen(below >= 300 || below >= above
        ? { left, top: botIn + 4, maxH: Math.max(160, Math.min(360, below)) }
        : { left, bottom: boxH - topIn + 4, maxH: Math.max(160, Math.min(360, above)) });
    };
    return html`<div class="ins-row ins-fpre" ref=${rowRef}>
      <button class=${'ins-pbtn' + (open ? ' on' : '')} title="Frame size: pick a preset" aria-haspopup="menu" aria-expanded=${!!open} onClick=${toggle}>
        <span class="ins-pbtn-t">${m ? presetLabel(m.key) : 'Custom'}</span>${Fsvg('caret')}
      </button>
      <span class="ins-ori" role="group" aria-label="Orientation">
        <button class=${portraitCls} title=${ori === 'square' ? 'Portrait (a square has no orientation)' : 'Portrait'} disabled=${ori === 'square'} onClick=${() => turn('portrait')}><${Psvg} k="portrait" /></button>
        <button class=${landscapeCls} title=${ori === 'square' ? 'Landscape (a square has no orientation)' : 'Landscape'} disabled=${ori === 'square'} onClick=${() => turn('landscape')}><${Psvg} k="landscape" /></button>
      </span>
      <button class="ins-tbtn" title=${hasKids ? (n.layout ? 'Fit to content: the frame hugs what is inside it' : 'Fit to content: the frame takes the bounds of what is inside it') : 'Fit to content (the frame is empty)'}
        disabled=${!hasKids} style=${{ opacity: hasKids ? 1 : 0.35 }} onClick=${() => fitFrameToContent(n.id)}><${Psvg} k="fit" /></button>
      ${open ? html`<div class="ins-ppop" style=${{ left: open.left + 'px', maxHeight: open.maxH + 'px', ...(open.top != null ? { top: open.top + 'px' } : { bottom: open.bottom + 'px' }) }}>
        <${PresetList} w=${dims.w} h=${dims.h} onPick=${pick} />
      </div>` : null}
    </div>`;
  }

  const FONTS = [
    { v: "Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', system-ui, sans-serif", label: 'Sans (Inter)' },
    { v: "Georgia, 'Times New Roman', serif", label: 'Serif (Georgia)' },
    { v: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace", label: 'Mono' },
    { v: "'Bradley Hand', 'Segoe Script', 'Comic Sans MS', cursive", label: 'Hand' },
  ];
  // proper Lucide-style icons for the typography bars
  const TICONS = {
    'al': '<line x1="21" y1="6" x2="3" y2="6"/><line x1="15" y1="12" x2="3" y2="12"/><line x1="17" y1="18" x2="3" y2="18"/>',
    'ac': '<line x1="21" y1="6" x2="3" y2="6"/><line x1="17" y1="12" x2="7" y2="12"/><line x1="19" y1="18" x2="5" y2="18"/>',
    'ar': '<line x1="21" y1="6" x2="3" y2="6"/><line x1="21" y1="12" x2="9" y2="12"/><line x1="21" y1="18" x2="7" y2="18"/>',
    'vt': '<line x1="3" y1="4" x2="21" y2="4"/><rect x="7" y="7" width="10" height="5" rx="1"/>',
    'vm': '<line x1="3" y1="12" x2="21" y2="12"/><rect x="7" y="5" width="10" height="4" rx="1"/><rect x="7" y="15" width="10" height="4" rx="1"/>',
    'vb': '<line x1="3" y1="20" x2="21" y2="20"/><rect x="7" y="12" width="10" height="5" rx="1"/>',
    'aj': '<line x1="21" y1="6" x2="3" y2="6"/><line x1="21" y1="12" x2="3" y2="12"/><line x1="21" y1="18" x2="3" y2="18"/>',
    'u': '<path d="M6 4v6a6 6 0 0 0 12 0V4"/><line x1="4" y1="20" x2="20" y2="20"/>',
    's': '<path d="M16 4H9a3 3 0 0 0-2.83 4"/><path d="M14 12a4 4 0 0 1 0 8H6"/><line x1="4" y1="12" x2="20" y2="12"/>',
    // vertical trim (cap-height): trim lines top + bottom with a double arrow
    'vtrim': '<line x1="4" y1="4" x2="20" y2="4"/><line x1="4" y1="20" x2="20" y2="20"/><path d="M12 7v10"/><path d="m9 10 3-3 3 3"/><path d="m9 14 3 3 3-3"/>',
  };
  const TIcon = ({ k }) => html`<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" dangerouslySetInnerHTML=${{ __html: TICONS[k] || '' }} />`;

  // object-align / distribute icons (multi-selection toolbar)
  const AICONS = {
    al: '<line x1="4" y1="3" x2="4" y2="21"/><rect x="8" y="6" width="10" height="4" rx="1"/><rect x="8" y="14" width="6" height="4" rx="1"/>',
    ac: '<line x1="12" y1="3" x2="12" y2="21"/><rect x="7" y="6" width="10" height="4" rx="1"/><rect x="9" y="14" width="6" height="4" rx="1"/>',
    ar: '<line x1="20" y1="3" x2="20" y2="21"/><rect x="6" y="6" width="10" height="4" rx="1"/><rect x="10" y="14" width="6" height="4" rx="1"/>',
    at: '<line x1="3" y1="4" x2="21" y2="4"/><rect x="6" y="8" width="4" height="10" rx="1"/><rect x="14" y="8" width="4" height="6" rx="1"/>',
    am: '<line x1="3" y1="12" x2="21" y2="12"/><rect x="6" y="7" width="4" height="10" rx="1"/><rect x="14" y="9" width="4" height="6" rx="1"/>',
    ab: '<line x1="3" y1="20" x2="21" y2="20"/><rect x="6" y="6" width="4" height="10" rx="1"/><rect x="14" y="10" width="4" height="6" rx="1"/>',
    dh: '<line x1="4" y1="4" x2="4" y2="20"/><line x1="20" y1="4" x2="20" y2="20"/><rect x="9" y="8" width="6" height="8" rx="1"/>',
    dv: '<line x1="4" y1="4" x2="20" y2="4"/><line x1="4" y1="20" x2="20" y2="20"/><rect x="8" y="9" width="8" height="6" rx="1"/>',
  };
  const AIcon = ({ k }) => html`<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" dangerouslySetInnerHTML=${{ __html: AICONS[k] || '' }} />`;

  // misc lucide glyphs (replace the last unicode symbols in the panel)
  const MICONS = {
    arrowR: '<path d="M5 12h14"/><path d="m13 6 6 6-6 6"/>',
    arrowD: '<path d="M12 5v14"/><path d="m6 13 6 6 6-6"/>',
    wrap: '<path d="M20 6v5a4 4 0 0 1-4 4H5"/><path d="m9 11-4 4 4 4"/>',
    sides: '<rect width="7" height="7" x="3" y="3" rx="1"/><rect width="7" height="7" x="14" y="3" rx="1"/><rect width="7" height="7" x="14" y="14" rx="1"/><rect width="7" height="7" x="3" y="14" rx="1"/>',
    ban: '<circle cx="12" cy="12" r="9"/><path d="m5.6 5.6 12.8 12.8"/>',
    list: '<line x1="8" y1="6" x2="20" y2="6"/><line x1="8" y1="12" x2="20" y2="12"/><line x1="8" y1="18" x2="20" y2="18"/><circle cx="4" cy="6" r="1"/><circle cx="4" cy="12" r="1"/><circle cx="4" cy="18" r="1"/>',
    listO: '<line x1="10" y1="6" x2="20" y2="6"/><line x1="10" y1="12" x2="20" y2="12"/><line x1="10" y1="18" x2="20" y2="18"/><path d="M4 6h1v4"/><path d="M4 10h2"/><path d="M6 18H4c0-1 2-1.3 2-2.3S5 14 4 14.6"/>',
    straight: '<path d="M5 19 19 5"/>',
    wave: '<path d="M3 12c2.5-4 4.5 4 7 0s4.5-4 7 0"/>',
  };
  const MIcon = ({ k, s }) => html`<svg width=${s || 15} height=${s || 15} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" dangerouslySetInnerHTML=${{ __html: MICONS[k] || '' }} />`;

  // Google-font catalog (name + category) filtered to what the host actually
  // offers, so the picker sorts/groups without any per-render allocation.
  const GF_SET = new Set(googleFonts);
  const CATALOG = FONT_CATALOG.filter((f2) => GF_SET.has(f2.name));
  // any host font not in the shared catalog still shows up (as sans) so we never
  // silently drop a family the editor knows about.
  for (const name of googleFonts) if (!CATALOG.some((c) => c.name === name)) CATALOG.push({ name, category: 'sans' });
  CATALOG.sort((a, b) => a.name.localeCompare(b.name));
  const CAT_LABEL = { sans: 'Sans serif', serif: 'Serif', display: 'Display', mono: 'Monospace', handwriting: 'Handwriting' };
  const CAT_ORDER = ['sans', 'serif', 'display', 'mono', 'handwriting'];

  // One font-preview row. Its own face loads ONLY when the row scrolls into
  // view (IntersectionObserver on the button) — opening the dropdown never
  // mass-fetches all ~60 faces. Until loaded it shows the name in the UI font.
  function FontRow({ name, on, onPick }) {
    const ref = useRef(null);
    const [ready, setReady] = useState(false);
    useEffect(() => {
      const el = ref.current;
      if (!el) return;
      let cancelled = false;
      const load = () => ensureFont(name).then(() => { if (!cancelled) setReady(true); }).catch(() => {});
      // IntersectionObserver may be unavailable in odd embeds — fall back to
      // an immediate load so the preview still works.
      if (typeof IntersectionObserver !== 'function') { load(); return () => { cancelled = true; }; }
      const io = new IntersectionObserver((ents) => {
        for (const e of ents) if (e.isIntersecting) { io.disconnect(); load(); break; }
      }, { root: el.closest('.fp-pop') || null, rootMargin: '120px' });
      io.observe(el);
      return () => { cancelled = true; io.disconnect(); };
    }, [name]);
    return html`<button ref=${ref} class=${'fp-row' + (on ? ' on' : '')} style=${ready ? { fontFamily: `'${name}'` } : undefined} onClick=${() => onPick(name)}>${name}</button>`;
  }

  // Figma-style typography panel: font · weight/size · spacing · alignment ·
  // decoration · case · color. Decoration + case are TOGGLES (click the
  // active one to clear) — no placeholder dash buttons.
  function FontPicker({ value, onPick }) {
    const [open, setOpen] = useState(false);
    const [q, setQ] = useState('');
    const cur = FONTS.find((f2) => f2.v === value);
    const curLabel = cur ? cur.label : (value || FONTS[0].label);
    const pick = (v) => { onPick(v); setOpen(false); setQ(''); };
    const openIt = () => {
      // NO mass-load here — each row fetches its own face lazily when it scrolls
      // into view (see FontRow). Opening the dropdown costs nothing.
      setOpen((v) => !v);
    };
    const needle = q.trim().toLowerCase();
    const webSafe = FONTS.filter((f2) => !needle || f2.label.toLowerCase().includes(needle));
    const matched = needle ? CATALOG.filter((f2) => f2.name.toLowerCase().includes(needle)) : CATALOG;
    // group matches by category, in a stable visual order
    const groups = CAT_ORDER.map((cat) => ({ cat, items: matched.filter((f2) => f2.category === cat) })).filter((g) => g.items.length);
    // preventDefault on mousedown keeps a text edit alive (the contentEditable
    // keeps focus) so picking a font while editing doesn't cancel the edit.
    return html`<div class="font-pick" onMouseDown=${(e) => e.preventDefault()}>
      <button class="ins-select fp-face" style=${{ fontFamily: cur ? cur.v : `'${value}'` }} onClick=${openIt}>${curLabel} <span class="fp-chev">▾</span></button>
      ${open ? html`<div class="fp-pop">
        <input class="ins-tin fp-search" type="text" placeholder="Search fonts…" value=${q} autoFocus
          style=${{ position: 'sticky', top: 0, zIndex: 1, width: '100%', margin: '0 0 4px', boxSizing: 'border-box' }}
          onMouseDown=${(e) => e.stopPropagation()}
          onChange=${(e) => setQ(e.target.value)}
          onKeyDown=${(e) => { if (e.key === 'Escape') { setOpen(false); setQ(''); } }} />
        ${webSafe.length ? html`<div class="fp-group">Web safe</div>` : null}
        ${webSafe.map((f2) => html`<button key=${f2.label} class=${'fp-row' + (value === f2.v ? ' on' : '')} style=${{ fontFamily: f2.v }} onClick=${() => pick(f2.v)}>${f2.label}</button>`)}
        ${groups.map((g) => html`<${Fragment} key=${g.cat}>
          <div class="fp-group">${CAT_LABEL[g.cat] || g.cat}</div>
          ${g.items.map((f2) => html`<${FontRow} key=${f2.name} name=${f2.name} on=${value === f2.name} onPick=${pick} />`)}
        <//>`)}
        ${!webSafe.length && !groups.length ? html`<div class="fp-group" style=${{ color: 'var(--muted)', fontWeight: 400, textTransform: 'none', letterSpacing: 0 }}>No fonts match “${q}”</div>` : null}
      </div>` : null}
    </div>`;
  }

  function TextSec({ n, patch, onOutlineText, textEditing, cursorStyle }) {
    const [styleOpen, setStyleOpen] = useState(false); // style chooser popup
    const [delId, setDelId] = useState(null); // style id pending delete-confirm
    const TB = (on, active, child, title) => html`<button class=${'ins-tbtn' + (active ? ' on' : '')} title=${title || ''} onClick=${on}>${child}</button>`;
    const deco = n.textDecoration || 'none';
    const tcase = n.textCase || 'none';
    const isPathText = n.pathText != null;
    const valign = n.valign || (n.type === 'text' || isPathText ? 'top' : 'middle');
    const halign = n.align || (n.type === 'text' ? 'left' : 'center');
    // A metric that changes the block's SIZE (line height, tracking, paragraph
    // spacing) must RE-HUG an auto/auto-h text box — else the box keeps its old
    // size and the text overflows it (paragraph spacing "did nothing" visibly).
    const patchHug = (pp) => {
      // While EDITING, the committed n.text is STALE — empty until the very
      // first commit — so measuring it collapsed a fresh box to a sliver.
      // Patch the props, strip them from the live runs (a no-selection panel
      // edit is whole-layer, Figma), and let the host re-hug from the REAL
      // editor content.
      if (textEditing && textSel && textSel.wholeBox) {
        const keys = Object.keys(pp).filter((k) => k === 'fontFamily' || k === 'fontSize' || k === 'fontWeight');
        patch(pp);
        textSel.wholeBox(keys);
        return;
      }
      const mode = n.sizing || 'auto';
      if (n.type === 'text' && mode === 'auto') { const m = measureAutoSize(n.text, { ...n, ...pp }); pp.w = m.w; pp.h = m.h; }
      else if (n.type === 'text' && mode === 'auto-h') { pp.h = measureWrapHeight(n.text, { ...n, ...pp }, n.w); }
      patch(pp);
    };
    // ---- named text styles (PER-DOCUMENT, PER-SELECTION synced to the caret) --
    // While EDITING, the applied style follows the CARET: cursorStyle = { sid }
    // uniform · { mixed } across styles · null none. When NOT editing it's the
    // node's box style (styleId). Applying a style tags the caret run with its
    // id so the panel reflects it wherever the caret lands.
    const styles = textStyles.list();
    const editing = !!textEditing;
    const mixed = !!(editing && cursorStyle && cursorStyle.mixed);
    const appliedId = editing ? (cursorStyle && cursorStyle.sid) : n.styleId;
    const applied = (!mixed && appliedId) ? styles.find((s) => s.id === appliedId) : null;
    const cprops = editing && cursorStyle && cursorStyle.props ? cursorStyle.props : null; // caret-run props
    const toHex = (c) => { if (!c) return null; if (/^#/.test(c)) return c; const m = String(c).match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/); return m ? '#' + [m[1], m[2], m[3]].map((v) => (+v).toString(16).padStart(2, '0')).join('') : null; };
    // The text's current colour (caret-run computed colour while editing, else
    // the node's fill/textColor) — captured into styles so colour is part of them.
    const curColor = () => toHex(cprops && cprops.textColor) || (n.fills && n.fills[0] && n.fills[0].color) || n.textColor || null;
    const s0 = (n.strokes || [])[0]; // text stroke is BOX-level (part of the style)
    const curProps = () => ({
      fontFamily: (cprops && cprops.fontFamily) || n.fontFamily || FONTS[0].v,
      fontSize: (cprops && cprops.fontSize) || n.fontSize || 18,
      fontWeight: (cprops && cprops.fontWeight) || n.fontWeight || 400,
      lineHeight: n.lineHeight || 1.3, letterSpacing: n.letterSpacing || 0,
      textCase: n.textCase || null, textDecoration: n.textDecoration || null,
      textColor: curColor(),
      // stroke: while editing capture the CARET RUN's effective stroke
      // (computed, inherits the box), else the box's.
      ...(cprops
        ? { strokeColor: cprops.strokeW > 0 ? toHex(cprops.strokeC) : null, strokeWeight: cprops.strokeW > 0 ? cprops.strokeW : null }
        : { strokeColor: (s0 && s0.color) || null, strokeWeight: (s0 && s0.weight) || null }) });
    // "modified" = a style-defined prop drifts from the style. While editing,
    // compare the caret run's props; else the node's.
    const cmp = cprops
      ? { fontFamily: cprops.fontFamily, fontSize: cprops.fontSize, fontWeight: cprops.fontWeight, textColor: toHex(cprops.textColor) }
      : { fontFamily: n.fontFamily, fontSize: n.fontSize, fontWeight: n.fontWeight, lineHeight: n.lineHeight, letterSpacing: n.letterSpacing, textCase: n.textCase, textDecoration: n.textDecoration, textColor: (n.fills && n.fills[0] && n.fills[0].color) || n.textColor };
    const propDrift = applied && ['fontFamily', 'fontSize', 'fontWeight', 'lineHeight', 'letterSpacing', 'textCase', 'textDecoration', 'textColor'].some((k) => applied[k] != null && cmp[k] != null && String(cmp[k]).toLowerCase() !== String(applied[k]).toLowerCase());
    // stroke drift: compare the style's stroke against the caret run's
    // effective stroke while editing (strokes are per-run now), else the box's.
    const curSk = cprops
      ? (cprops.strokeW > 0 ? { c: toHex(cprops.strokeC), w: cprops.strokeW } : null)
      : (s0 ? { c: s0.color, w: s0.weight || 1 } : null);
    const strokeDrift = applied && ((String((applied.strokeColor || '')).toLowerCase() !== String((curSk && curSk.c) || '').toLowerCase()) || (applied.strokeColor && curSk && (applied.strokeWeight || 1) !== curSk.w));
    const diverged = !!(propDrift || strokeDrift);
    // Apply a style's props to the WHOLE box (a text node's colour lives in
    // fills, not textColor, so route the style colour there; stroke → strokes).
    const patchWhole = (props, id) => {
      const p = { ...props }; if (id !== undefined) p.styleId = id;
      if (n.type === 'text') { delete p.textColor; if (props.textColor) p.fills = [{ type: 'solid', color: props.textColor, opacity: 1 }]; }
      delete p.strokeColor; delete p.strokeWeight;
      if (props.strokeColor !== undefined) p.strokes = props.strokeColor ? [{ color: props.strokeColor, weight: props.strokeWeight || 1 }] : [];
      // A whole-LAYER style apply owns the typography it defines (Figma):
      // strip matching per-run overrides, else old runs pin their look while
      // the base changes underneath and "half the text doesn't respond".
      // Inline emphasis (italic/underline/strike) survives; run style TAGS
      // clear only when a named style takes the box.
      if (n.type === 'text' && Array.isArray(n.rich) && n.rich.length) {
        const nr = n.rich.map((r0) => {
          const o = { ...r0 };
          if (props.fontFamily != null) delete o.ff;
          if (props.fontSize != null) delete o.fs;
          if (props.fontWeight != null) delete o.b;
          if (props.textColor) delete o.c;
          if (props.strokeColor !== undefined) delete o.sk;
          if (id !== undefined) delete o.sid;
          return o;
        });
        p.rich = nr.some((r0) => Object.keys(r0).some((k) => k !== 't')) ? nr : null;
      }
      // patchHug, not patch: a style's font/size/lineHeight change the text's
      // metrics, and a bare patch left the box at its old w/h until the next
      // edit-commit (the "won't hug on font resize" bug).
      patchHug(p);
    };
    const applyStyle = (id) => {
      if (id === '__save') {
        const cp = curProps(); const newId = textStyles.save({ name: 'Style ' + (styles.length + 1), ...cp });
        if (editing && textSel && textSel.apply({ fontFamily: cp.fontFamily, color: cp.textColor, sid: newId })) return;
        patch({ styleId: newId });
        return;
      }
      const st = styles.find((x) => x.id === id);
      if (!st) return;
      if (st.fontFamily && googleFonts.includes(st.fontFamily)) {
        ensureFont(st.fontFamily);
        // load the style's ACTUAL weight face — ensureFont fetches only
        // 400/700, so a Light/Medium style rendered a synthesized (or plain
        // Regular) face until some other path happened to load it
        if (st.fontWeight && st.fontWeight !== 400 && st.fontWeight !== 700) { try { ensureFontWeight(st.fontFamily, st.fontWeight); } catch (_) {} }
      }
      // EDITING → apply to the caret selection as a run tagged with the style
      // id (stroke included — it's a per-run override now); otherwise it's the
      // whole box's base style (tracked via styleId).
      if (editing && textSel && textSel.apply({ fontFamily: st.fontFamily, fontSize: st.fontSize, fontWeight: st.fontWeight, color: st.textColor, stroke: st.strokeColor !== undefined ? (st.strokeColor ? { color: st.strokeColor, weight: st.strokeWeight || 1 } : null) : undefined, sid: id })) return;
      const { id: _i, name: _n, ...props } = st;
      patchWhole(props, id);
    };
    const clearStyle = () => { if (editing && textSel && textSel.apply({ sid: null })) return; patch({ styleId: null }); };
    const updateStyleById = (id) => { if (id && textStyles.update) textStyles.update(id, curProps()); };
    const updateStyle = () => updateStyleById(applied && applied.id);
    const resetStyle = () => {
      if (!applied) return; const { id: _i, name: _n, ...props } = applied;
      if (props.fontFamily && googleFonts.includes(props.fontFamily)) {
        ensureFont(props.fontFamily);
        if (props.fontWeight && props.fontWeight !== 400 && props.fontWeight !== 700) { try { ensureFontWeight(props.fontFamily, props.fontWeight); } catch (_) {} }
      }
      if (editing && textSel && textSel.apply({ fontFamily: props.fontFamily, fontSize: props.fontSize, fontWeight: props.fontWeight, color: props.textColor, stroke: props.strokeColor !== undefined ? (props.strokeColor ? { color: props.strokeColor, weight: props.strokeWeight || 1 } : null) : undefined, sid: applied.id })) return;
      patchWhole(props);
    };
    // Font / weight / size: with a live TEXT SELECTION these become a run
    // override on that range (textSel.apply → a <span> the editor commits as a
    // rich run); with no selection they change the whole box.
    // NOT-editing edits to a size-affecting prop (family / weight / size) must
    // RE-HUG the whole box (auto → w+h, auto-h → h) — else the bbox keeps its
    // old dimensions and the glyphs overflow or leave slack. While editing,
    // textSel.apply targets the caret run and liveReflowText hugs live, so we
    // return before patchHug.
    const setFont = (v) => {
      if (googleFonts.includes(v)) ensureFont(v);
      if (textSel && textSel.apply({ fontFamily: v })) return;
      const p = { fontFamily: v };
      if (n.rich && n.rich.length) p.rich = n.rich.map((r) => { const { ff, ...rest } = r; return rest; });
      patchHug(p);
    };
    const setWeight = (w) => { if (textSel && textSel.apply({ fontWeight: w })) return; patchHug({ fontWeight: w }); };
    const setSize = (v) => {
      const sz = Math.max(4, v);
      if (textSel && textSel.apply({ fontSize: sz })) return;
      // whole-box size = set EVERY character to it (Figma): strip per-run fs
      // overrides, like setFont strips run ff — else runs pin their old size
      // and only the base text responds.
      const p = { fontSize: sz };
      if (n.rich && n.rich.length) p.rich = n.rich.map((r) => { const { fs, ...rest } = r; return rest; });
      patchHug(p);
    };
    // toggle "- " / "1. " markdown list prefixes on the plain text
    const toggleList = (ordered) => {
      const lines = String(n.text || '').split('\n');
      const re = ordered ? /^\s*\d+\.\s+/ : /^\s*-\s+/;
      const allOn = lines.every((l) => !l.trim() || re.test(l));
      const out = lines.map((l, i) => {
        const bare = l.replace(/^\s*(?:\d+\.|-)\s+/, '');
        if (allOn) return bare;
        return bare.trim() ? (ordered ? `${i + 1}. ${bare}` : `- ${bare}`) : bare;
      });
      patch({ text: out.join('\n') });
    };
    return html`<${Row} title="Typography">
      <div class="ins-row ins-stylerow">
        <div class=${'ins-styledd' + (applied ? ' has' : '')}>
          ${applied ? html`<span class="ins-styleglyph" title="Applied text style">◈</span>` : null}
          ${mixed
            ? html`<button class="ins-styleph" title="The selection spans different styles" onClick=${() => { setStyleOpen((v) => !v); setDelId(null); }}>Mixed</button>`
            : applied
            ? html`<input class="ins-fv ins-stylename" key=${applied.id + '·' + applied.name} defaultValue=${applied.name}
                title="Rename style — Enter to save"
                onKeyDown=${(e) => { e.stopPropagation(); if (e.key === 'Enter') { const v = e.target.value.trim(); if (v && v !== applied.name && textStyles.rename) textStyles.rename(applied.id, v); e.target.blur(); } }}
                onBlur=${(e) => { const v = e.target.value.trim(); if (v && v !== applied.name && textStyles.rename) textStyles.rename(applied.id, v); }} />`
            : html`<button class="ins-styleph" onClick=${() => { setStyleOpen((v) => !v); setDelId(null); }}>Text style…</button>`}
          ${applied && diverged ? html`<span class="ins-stylemod" title=${'This text no longer matches ' + applied.name}>MODIFIED</span>` : null}
          <button class=${'ins-mini ins-stylecaret' + (styleOpen ? ' on' : '')} title="Choose text style" onClick=${() => { setStyleOpen((v) => !v); setDelId(null); }}>${Fsvg('caret')}</button>
        </div>
        <button class="ins-mini" title=${!applied ? 'Apply a style first' : diverged ? "Save this look into '" + applied.name + "'" : 'No changes to save'} disabled=${!applied || !diverged} onClick=${() => { if (applied && diverged) updateStyle(); }}>${Fsvg('save')}</button>
        <button class="ins-mini" title=${!applied ? 'No style applied' : diverged ? "Revert this text to '" + applied.name + "'" : 'Matches the style'} disabled=${!applied || !diverged} onClick=${() => { if (applied && diverged) resetStyle(); }}>${Fsvg('revert')}</button>
      </div>
      ${styleOpen ? html`<div class="ins-stylemgr">
        <button class=${'ins-styleopt' + (!applied && !mixed ? ' on' : '')} onClick=${() => { clearStyle(); setStyleOpen(false); }}>No style</button>
        ${styles.map((st) => html`<div key=${st.id} class="ins-styleswrow">
          ${delId === st.id
            ? html`<span class="ins-styleopt is-del">Delete “${st.name}”?</span>
                <button class="ins-mini danger" title="Delete permanently" onClick=${() => { if (textStyles.remove) textStyles.remove(st.id); setDelId(null); }}>${Fsvg('check')}</button>
                <button class="ins-mini" title="Cancel" onClick=${() => setDelId(null)}>${Fsvg('xmark')}</button>`
            : html`<button class=${'ins-styleopt' + (applied && st.id === applied.id ? ' on' : '')} onClick=${() => { applyStyle(st.id); setStyleOpen(false); }}>${st.name} · ${st.fontSize || 18}px</button>
                <button class="ins-mini" title="Delete style" onClick=${() => setDelId(st.id)}>${Fsvg('trash')}</button>`}
        </div>`)}
        <button class="ins-styleopt add" onClick=${() => { applyStyle('__save'); setStyleOpen(false); }}>＋ New style from current settings</button>
      </div>` : null}
      ${/* While editing, Family/Weight/Size mirror the CARET RUN (cprops) so the
          panel shows the selection's real values (a 16px word reads 16, not the
          box's base 32); outside editing they show the node base. */ ''}
      <div class="ins-row">
        <${FontPicker} value=${(cprops && cprops.fontFamily) || n.fontFamily || FONTS[0].v} onPick=${setFont} />
      </div>
      <div class="ins-row">
        ${/* weights = what THIS family natively ships (Albert Sans 100…900,
            Lora 400…700, Anton just 400) — picking one loads the real face,
            never a browser-synthesized fake */ ''}
        <select class="ins-select" value=${nearestWeight((cprops && cprops.fontFamily) || n.fontFamily, (cprops && cprops.fontWeight) || n.fontWeight || 400)}
          onChange=${(e) => { const w9 = +e.target.value; const fam = (cprops && cprops.fontFamily) || n.fontFamily; if (fam) ensureFontWeight(fam, w9); setWeight(w9); }}>
          ${fontWeights((cprops && cprops.fontFamily) || n.fontFamily).map((w9) => html`<option key=${w9} value=${w9}>${WEIGHT_LABELS[w9] || ''} ${w9}</option>`)}
        </select>
        <${Num} label="Size" value=${(cprops && cprops.fontSize) || n.fontSize || 18} onChange=${setSize} w="76px" title="Font size — type a number or $variable" bind=${bindFor(n, 'fontSize')} />
      </div>
      <div class="ins-row">
        <${Num} label="↕" value=${n.lineHeight || 1.3} onChange=${(v) => patchHug({ lineHeight: Math.max(0.6, v) })} step="0.1" w="84px" title="Line height — number or $variable" bind=${bindFor(n, 'lineHeight')} />
        <${Num} label="↔" value=${n.letterSpacing || 0} onChange=${(v) => patchHug({ letterSpacing: v })} step="0.5" w="84px" title="Letter spacing — number or $variable" bind=${bindFor(n, 'letterSpacing')} />
      </div>
      ${n.type === 'text' ? (() => {
        // Per-axis HUG / FIXED, mirroring frame sizing so text reads the same
        // way. Maps onto the `sizing` prop's 3 valid text modes: auto (hug/hug)
        // · auto-h (W fixed, wraps, H hugs) · fixed (both, clips). A hugging
        // WIDTH is one run whose height is implied, so W:Hug forces H:Hug and
        // fixing H auto-fixes W (there is no "hug width + fixed height" text).
        const sz = n.sizing || 'auto';
        const wFixed = sz !== 'auto', hFixed = sz === 'fixed';
        const setSizing = (mode) => {
          const pp = { sizing: mode };
          // While EDITING, the committed n.text is stale — flip the mode and
          // let the host re-hug from the live editor content instead.
          if (textEditing && textSel && textSel.wholeBox) { patch(pp); textSel.wholeBox([]); return; }
          // switching RE-HUGS immediately (don't wait for the next edit)
          if (mode === 'auto') { const m9 = measureAutoSize(n.text, n); pp.w = m9.w; pp.h = m9.h; }
          else if (mode === 'auto-h') { pp.h = measureWrapHeight(n.text, n, n.w); }
          patch(pp);
        };
        return html`<div class="ins-row">
          <button class=${'ins-tbtn' + (!wFixed ? ' on' : '')} style=${{ flex: 1 }}
            title=${wFixed ? 'Width is fixed — text wraps. Click to hug the text.' : 'Width hugs the text. Click for a fixed width the text wraps in.'}
            onClick=${() => setSizing(wFixed ? 'auto' : 'auto-h')}>W: ${wFixed ? 'Fixed' : 'Hug'}</button>
          <button class=${'ins-tbtn' + (!hFixed ? ' on' : '')} style=${{ flex: 1 }}
            title=${hFixed ? 'Height is fixed — overflow clips. Click to hug the text.' : 'Height hugs the text. Click for a fixed height that clips overflow (also fixes width).'}
            onClick=${() => setSizing(hFixed ? 'auto-h' : 'fixed')}>H: ${hFixed ? 'Fixed' : 'Hug'}</button>
        </div>`;
      })() : null}
      <div class="ins-row ins-tbar">
        ${TB(() => patch({ align: 'left' }), halign === 'left', html`<${TIcon} k="al" />`, 'Align left')}
        ${TB(() => patch({ align: 'center' }), halign === 'center', html`<${TIcon} k="ac" />`, 'Align center')}
        ${TB(() => patch({ align: 'right' }), halign === 'right', html`<${TIcon} k="ar" />`, 'Align right')}
        ${TB(() => patch({ align: 'justify' }), halign === 'justify', html`<${TIcon} k="aj" />`, 'Justify')}
        <span class="ins-tsep"></span>
        ${TB(() => patch({ valign: 'top' }), valign === 'top', html`<${TIcon} k="vt" />`, isPathText ? 'Above the curve' : 'Align top')}
        ${TB(() => patch({ valign: 'middle' }), valign === 'middle', html`<${TIcon} k="vm" />`, isPathText ? 'On the curve' : 'Align middle')}
        ${TB(() => patch({ valign: 'bottom' }), valign === 'bottom', html`<${TIcon} k="vb" />`, isPathText ? 'Below the curve' : 'Align bottom')}
      </div>
      <div class="ins-row ins-tbar">
        ${TB(() => patch({ textDecoration: deco === 'underline' ? null : 'underline' }), deco === 'underline', html`<${TIcon} k="u" />`, 'Underline (toggle)')}
        ${TB(() => patch({ textDecoration: deco === 'line-through' ? null : 'line-through' }), deco === 'line-through', html`<${TIcon} k="s" />`, 'Strikethrough (toggle)')}
        <span class="ins-tsep"></span>
        ${TB(() => patch({ textCase: tcase === 'uppercase' ? null : 'uppercase' }), tcase === 'uppercase', 'AG', 'UPPERCASE (toggle)')}
        ${TB(() => patch({ textCase: tcase === 'lowercase' ? null : 'lowercase' }), tcase === 'lowercase', 'ag', 'lowercase (toggle)')}
        ${TB(() => patch({ textCase: tcase === 'capitalize' ? null : 'capitalize' }), tcase === 'capitalize', 'Ag', 'Title Case (toggle)')}
      </div>
      <div class="ins-row ins-tbar">
        ${TB(() => toggleList(false), /^\s*-\s+/.test(String(n.text || '')), html`<${MIcon} k="list" />`, n.rich && n.rich.length ? 'Lists need plain text' : 'Bullet list')}
        ${TB(() => toggleList(true), /^\s*\d+\.\s+/.test(String(n.text || '')), html`<${MIcon} k="listO" />`, 'Numbered list')}
        <span class="ins-tsep"></span>
        ${TB(() => patch({ hyphens: !n.hyphens }), !!n.hyphens, 'hy-', 'Hyphenation (auto)')}
        <span class="ins-tsep"></span>
        ${TB(() => patch({ otLiga: n.otLiga === false ? null : false }), n.otLiga !== false, 'fi', 'Ligatures')}
        ${TB(() => patch({ otTnum: !n.otTnum }), !!n.otTnum, '12', 'Tabular numbers')}
        ${TB(() => patch({ vtrim: !n.vtrim }), !!n.vtrim, html`<${TIcon} k="vtrim" />`, 'Vertical trim (cap-height)')}
      </div>
      <div class="ins-row">
        <${Num} label="¶↕" value=${n.paragraphSpacing != null ? n.paragraphSpacing : 4} onChange=${(v) => patchHug({ paragraphSpacing: Math.max(0, v) })} w="92px" />
        ${n.pathText != null ? html`<${Num} label="Offset%" value=${n.pathTextOffset || 0} onChange=${(v) => patch({ pathTextOffset: Math.max(0, Math.min(100, v)) })} w="92px" />` : null}
      </div>
      ${n.type !== 'text' ? html`<div class="ins-row">
        <span class="ins-tlbl" title="Label color — independent of the shape's fill">Label color</span>
        <${ColorIn} value=${n.textColor || '#1f2430'} onChange=${(c) => patch({ textColor: c })} />
      </div>` : null}
      ${n.type === 'text' && onOutlineText ? html`<div class="ins-row">
        <button class="ins-btn wide" title="Convert text to editable vector outlines (⇧⌘O)" onClick=${() => onOutlineText(n.id)}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style=${{ marginRight: '5px', verticalAlign: '-2px' }} dangerouslySetInnerHTML=${{ __html: '<path d="M12 4v16"/><path d="M4 7V5a1 1 0 0 1 1-1h14a1 1 0 0 1 1 1v2"/><path d="M9 20h6"/>' }} />Outline type
        </button>
      </div>` : null}
    <//>`;
  }

  // Smooth / simplify — TWO NON-DESTRUCTIVE path effects that stack. Both
  // strengths (0–100%) live on the node (`n.smooth`, `n.simplify`) and the
  // ORIGINAL is remembered (app side), so each slider shows its real current
  // strength on reselect and 0/0 RESTORES the original. SMOOTH keeps every
  // point and rounds the bends (Paper.smooth); SIMPLIFY drops points and
  // refits the curve (Paper.simplify). Dragging previews (capture:false);
  // release finalizes one undo step.
  function SimplifySec({ n, onSmoothPreview, onSimplifyPreview, onSimplifyCommit }) {
    const [smooth, setSmooth] = useState(n.smooth || 0);
    const [simplify, setSimplify] = useState(n.simplify || 0);
    const lastId = useRef(n.id);
    // reflect the node's persisted strengths when a different path is selected
    if (lastId.current !== n.id) { lastId.current = n.id; setSmooth(n.smooth || 0); setSimplify(n.simplify || 0); }
    const commit = () => { if (onSimplifyCommit) onSimplifyCommit(n.id); };
    const slider = (label, hint, val, set, fn) => html`<div class="ins-row">
      <span class="ins-tlbl" style=${{ minWidth: '52px' }} title=${hint}>${label}</span>
      <input class="ins-slider-rng" type="range" min="0" max="100" step="1" value=${val}
        onInput=${(e) => { const p = +e.target.value; set(p); if (fn) fn(n.id, p); }}
        onChange=${commit} onPointerUp=${commit} />
      <span class="ins-num-ro" style=${{ minWidth: '38px', textAlign: 'right' }}>${Math.round(val)}%</span>
    </div>`;
    // Smooth slider only where the host wires it (vector-editor); other widgets
    // that render this section with just simplify keep a single slider.
    return html`<${Row} title="Geometry">
      ${onSmoothPreview ? slider('Smooth', 'Round the bends, keeping every point', smooth, setSmooth, onSmoothPreview) : null}
      ${slider('Simplify', 'Approximate the path with fewer points', simplify, setSimplify, onSimplifyPreview)}
      <div class="ins-hint">Non-destructive — 0% restores the original.</div>
    <//>`;
  }

  // (Option A) The standalone Scale panel was retired: scaling is transform-
  // native now — the W↔H aspect lock plus a live "Scale %" field shown inside
  // Position & size only when the Scale tool (K) is active. `onScale` in app.js
  // still performs the geometry.

  // ---- MOTION: per-node enter effect + click CTA (the slide player + shared
  // links play these). Specs are plain node props; a "Preview" plays them on
  // the canvas without touching the doc.
  const EASE_NAMES = Object.keys(EASINGS);
  const WIPE_DIRS = ['right', 'left', 'up', 'down', 'iris', 'center'];
  const TRIGGER_ORDER = ['enter', 'exit', 'hover', 'press', 'click', 'drag', 'carousel', 'proximity', 'scroll', 'event'];
  // Grouped preset menus (name only; expanded to effect stacks on pick).
  const ENTER_GROUPS = [
    ['Fade', ['fade', 'fade-up', 'fade-down', 'fade-left', 'fade-right']],
    ['Slide', ['slide-up', 'slide-down', 'slide-left', 'slide-right']],
    ['Scale', ['scale-in', 'grow', 'expand', 'pop', 'bounce-in', 'zoom-in', 'zoom-blur']],
    ['Move', ['drop-in', 'rise-in']],
    ['Rotate', ['rotate-in', 'spin-in', 'swing-in', 'flip-x', 'flip-y']],
    ['Blur', ['blur-in', 'blur-up']],
    ['Reveal', ['wipe', 'wipe-left', 'wipe-up', 'wipe-down', 'iris', 'reveal-center', 'draw-on']],
  ];
  const EXIT_GROUPS = [
    ['Fade', ['fade', 'fade-up', 'fade-down', 'fade-left', 'fade-right']],
    ['Slide', ['slide-up', 'slide-down', 'drop-out']],
    ['Scale', ['scale-out', 'collapse', 'zoom-out']],
    ['Rotate', ['spin-out', 'flip-out']],
    ['Blur', ['blur-out']],
  ];
  const HOVER_GROUPS = [
    ['Scale', ['grow', 'shrink', 'pop', 'zoom', 'press']],
    ['Move', ['jump', 'lift', 'float', 'rise', 'nudge-right', 'nudge-left']],
    ['Rotate', ['tilt', 'tilt-left', 'rotate', 'wobble']],
    ['Effect', ['glow', 'brighten', 'dim', 'fade', 'grow-glow', 'lift-pop']],
  ];
  const presetKindFor = (kind) => kind === 'exit' ? 'exit' : (kind === 'hover' || kind === 'press') ? 'hover' : 'enter';
  const presetGroupsFor = (kind) => kind === 'exit' ? EXIT_GROUPS : (kind === 'hover' || kind === 'press') ? HOVER_GROUPS : ENTER_GROUPS;
  const ANIM_PRIMS = ['fade', 'move', 'scale', 'rotate', 'blur', 'bright', 'glow', 'wipe', 'draw'];
  const ACT_PRIMS = ['nav', 'url', 'media', 'toggle', 'emit', 'replay', 'variant', 'script'];
  const EFFECT_DEFAULT = {
    fade: { type: 'fade', opacity: 0 }, move: { type: 'move', dy: 24 }, scale: { type: 'scale', scale: 0.85 }, variant: { type: 'variant', axis: 'state', value: '' },
    rotate: { type: 'rotate', deg: -12 }, blur: { type: 'blur', px: 8 }, bright: { type: 'bright', amount: 1.15 },
    glow: { type: 'glow', strong: true }, wipe: { type: 'wipe', dir: 'right' }, draw: { type: 'draw' },
    nav: { type: 'nav', action: 'goto' }, url: { type: 'url', href: '' }, media: { type: 'media', action: 'toggle' },
    toggle: { type: 'toggle' }, emit: { type: 'emit', event: '' }, replay: { type: 'replay' },
    script: { type: 'script', name: '' },
  };
  const defaultDur = (cat) => cat === 'out' ? 300 : (cat === 'state' || cat === 'pulse') ? 160 : 400;
  const defaultEase = (cat) => cat === 'out' ? 'easeIn' : 'easeOut';
  const hasAnim = (ix) => (ix.effects || []).some((e) => EFFECT_TYPES[e.type] && EFFECT_TYPES[e.type].anim);
  // "+ Add effect" menu: presets for the trigger + primitive effects + actions.
  const addMenu = (kind) => {
    const out = [];
    if (['enter', 'exit', 'hover', 'press', 'scroll', 'event'].includes(kind)) {
      const names = presetGroupsFor(kind).flatMap(([, ns]) => ns);
      out.push(html`<optgroup key="pre" label="Presets">${names.map((p) => html`<option key=${'p' + p} value=${'preset:' + p}>${p}</option>`)}</optgroup>`);
    }
    out.push(html`<optgroup key="eff" label="Effects">${ANIM_PRIMS.map((t) => html`<option key=${'e' + t} value=${'eff:' + t}>${EFFECT_TYPES[t].label}</option>`)}</optgroup>`);
    out.push(html`<optgroup key="act" label="Actions">${ACT_PRIMS.map((t) => html`<option key=${'a' + t} value=${'act:' + t}>${EFFECT_TYPES[t].label}</option>`)}</optgroup>`);
    return out;
  };
  // Per-effect parameter controls (compact, inline).
  const effectParams = (eff, frames, nodeId, onChange) => {
    switch (eff.type) {
      case 'fade': return html`<${Num} label="→α" value=${eff.opacity != null ? eff.opacity : 0} step="0.05" onChange=${(v) => onChange({ opacity: Math.max(0, Math.min(1, v)) })} w="74px" />`;
      case 'move': return html`<${Num} label="x" value=${eff.dx || 0} onChange=${(v) => onChange({ dx: v })} w="64px" /><${Num} label="y" value=${eff.dy || 0} onChange=${(v) => onChange({ dy: v })} w="64px" />`;
      case 'scale': return html`<${Num} label="×" value=${eff.scale != null ? eff.scale : 0.85} step="0.05" onChange=${(v) => onChange({ scale: Math.max(0.01, v) })} w="74px" />`;
      case 'rotate': return html`<${Num} label="°" value=${eff.deg != null ? eff.deg : -12} onChange=${(v) => onChange({ deg: v })} w="70px" />`;
      case 'blur': return html`<${Num} label="px" value=${eff.px != null ? eff.px : 8} onChange=${(v) => onChange({ px: Math.max(0, v) })} w="70px" />`;
      case 'bright': return html`<${Num} label="×" value=${eff.amount != null ? eff.amount : 1.15} step="0.05" onChange=${(v) => onChange({ amount: Math.max(0, v) })} w="74px" />`;
      case 'glow': return html`<label class="ins-eftog"><input type="checkbox" checked=${!!eff.strong} onChange=${(e) => onChange({ strong: e.target.checked })} /> strong</label>`;
      case 'wipe': return html`<select class="ins-select" value=${eff.dir || 'right'} onChange=${(e) => onChange({ dir: e.target.value })}>${WIPE_DIRS.map((d) => html`<option key=${d} value=${d}>${d}</option>`)}</select>`;
      case 'nav': return html`<select class="ins-select" value=${eff.action || 'goto'} onChange=${(e) => onChange({ action: e.target.value })}>${NAV_ACTIONS.map((a) => html`<option key=${a} value=${a}>${a}</option>`)}</select>${(eff.action || 'goto') === 'goto' ? html`<select class="ins-select" value=${eff.target || ''} onChange=${(e) => onChange({ target: e.target.value })}><option value="">slide…</option>${(frames || []).filter((f) => f.id !== nodeId).map((f) => html`<option key=${f.id} value=${f.id}>${f.name || 'Frame'}</option>`)}</select><select class="ins-select" title="Transition for this jump" value=${eff.transition || ''} onChange=${(e) => onChange({ transition: e.target.value || null })}><option value="">transition: auto</option>${TRANSITIONS.map((t) => html`<option key=${t} value=${t}>${t}</option>`)}</select>` : null}`;
      case 'url': return html`<input class="ins-tin" placeholder="https://…" value=${eff.href || ''} onChange=${(e) => onChange({ href: e.target.value })} />`;
      case 'media': return html`<select class="ins-select" value=${eff.action || 'toggle'} onChange=${(e) => onChange({ action: e.target.value })}>${MEDIA_ACTIONS.map((a) => html`<option key=${a} value=${a}>${a}</option>`)}</select><input class="ins-tin" style=${{ flex: '0 1 84px' }} placeholder="node (self)" value=${eff.target || ''} onChange=${(e) => onChange({ target: e.target.value })} />`;
      case 'toggle': return html`<input class="ins-tin" placeholder="node id (self)" value=${eff.target || ''} onChange=${(e) => onChange({ target: e.target.value })} />`;
      case 'variant': return html`<${Fragment}>
        <input class="ins-tin" style=${{ width: '70px' }} placeholder="axis" title="Variant axis (state, size, ...)" value=${eff.axis || 'state'} onChange=${(e) => onChange({ axis: e.target.value })} />
        <input class="ins-tin" style=${{ flex: 1 }} placeholder="value" title="The variant to show while this trigger is active (hover/press hold and revert; click toggles)" value=${eff.value || ''} onChange=${(e) => onChange({ value: e.target.value })} />
      <//>`;
      case 'emit': return html`<input class="ins-tin" placeholder="event name" value=${eff.event || ''} onChange=${(e) => onChange({ event: e.target.value })} />`;
      // Two controls, which is the whole point: pick a script, open it. The
      // Scripts tab is where a script is written or read — this row does not
      // grow an editor of its own.
      case 'script': return html`<${Fragment}>
        <select class="ins-select" style=${{ flex: 1, minWidth: 0 }} title="Runs once when this trigger fires" value=${eff.name || ''} onChange=${(e) => onChange({ name: e.target.value })}>
          <option value="">Pick a script…</option>
          ${(scriptsApi ? scriptsApi.list() : []).map((s9) => html`<option key=${s9.name} value=${s9.name}>${s9.name}</option>`)}
        </select>
        ${eff.name && scriptsApi && scriptsApi.open ? html`<button class="ins-mini" style=${{ width: 'auto', padding: '2px 8px', fontSize: '10px' }} title="Open this script in the Scripts tab" onClick=${() => scriptsApi.open(eff.name)}>View</button>` : null}
      <//>`;
      default: return null; // draw, replay: no params
    }
  };
  function EffectRow({ eff, frames, nodeId, onChange, onRemove }) {
    const def = EFFECT_TYPES[eff.type] || {};
    return html`<div class="ins-efrow">
      <span class="ins-eflabel">${def.label || eff.type}</span>
      <div class="ins-efparams">${effectParams(eff, frames, nodeId, onChange)}</div>
      <button class="ins-mini" title="Remove effect" onClick=${onRemove}>✕</button>
    </div>`;
  }
  // A one-line gist of an interaction, shown on the collapsed row.
  const summarizeIx = (ix) => {
    const k = ix.trigger.kind;
    if (k === 'drag') return (ix.trigger.axis || 'both') + (ix.trigger.swipe ? ' · swipe' : '');
    if (k === 'carousel') return (ix.trigger.axis || 'x') + (ix.trigger.loop ? ' · loop' : '');
    if (k === 'scroll') return (ix.trigger.mode || 'once') + ' · ' + (ix.effects || []).map((e) => (EFFECT_TYPES[e.type] || {}).label || e.type).join(', ');
    if (k === 'event') return ix.trigger.name || '(unnamed)';
    const names = (ix.effects || []).map((e) => (EFFECT_TYPES[e.type] || {}).label || e.type);
    return (names.join(', ') || 'no effects') + (ix.durMs ? ' · ' + ix.durMs + 'ms' : '');
  };
  // Option C — a compact LIST. Each interaction is one row (chevron · trigger ·
  // summary · preview · remove); clicking it expands the editor below. The
  // trigger-kind picker lives INSIDE the editor, and every control sits on its
  // own full-width row so nothing clips in the narrow panel.
  function IxBlock({ ix, node, container, frames, onChange, onRemove, onPreview, defaultOpen }) {
    const kind = ix.trigger.kind;
    const cat = (TRIGGER_KINDS[kind] || {}).category;
    const [open, setOpen] = useState(defaultOpen !== false);
    const setEffects = (effects) => onChange({ ...ix, effects });
    const updEffect = (ei, p) => setEffects(ix.effects.map((e, i) => i === ei ? { ...e, ...p } : e));
    const removeEffect = (ei) => setEffects(ix.effects.filter((_, i) => i !== ei));
    const setTrig = (v) => onChange({ ...ix, trigger: { ...ix.trigger, ...v } });
    const setTiming = (v) => onChange({ ...ix, ...v });
    const addEffect = (val) => {
      if (!val) return;
      if (val.startsWith('preset:')) {
        const name = val.slice(7), pk = presetKindFor(kind);
        const exp = pk === 'hover' ? hoverPresetToEffects(name) : presetToEffects(name, pk);
        const merged = { ...ix, effects: [...ix.effects, ...exp.effects] };
        if (exp.easing && ix.easing == null) merged.easing = exp.easing;
        onChange(merged);
      } else {
        setEffects([...ix.effects, { ...EFFECT_DEFAULT[val.slice(4)] }]);
      }
    };
    const stop = (fn) => (e) => { e.stopPropagation(); fn(); };
    return html`<div class=${'ins-ix' + (open ? ' open' : '')}>
      <div class="ins-ixrow" onClick=${() => setOpen(!open)}>
        <span class="ins-chev">${open ? '▾' : '▸'}</span>
        <span class="ins-ixname">${(TRIGGER_KINDS[kind] || {}).label || kind}</span>
        ${open ? null : html`<span class="ins-ixsum">${summarizeIx(ix)}</span>`}
        <span class="ins-ixacts">
          <button class="ins-mini" title="Preview" onClick=${stop(onPreview)}>▸</button>
          <button class="ins-mini" title="Remove trigger" onClick=${stop(onRemove)}>✕</button>
        </span>
      </div>
      ${open ? html`<div class="ins-ixbody">
        <div class="ins-erow2"><span class="ins-tlbl">trigger</span><select class="ins-select" value=${kind} onChange=${(e) => onChange({ ...ix, trigger: { ...ix.trigger, kind: e.target.value } })}>${TRIGGER_ORDER.map((k) => html`<option key=${k} value=${k}>${TRIGGER_KINDS[k].label}</option>`)}</select></div>
        ${kind === 'event' ? html`<div class="ins-erow2"><span class="ins-tlbl">name</span><input class="ins-tin" placeholder="event name" value=${ix.trigger.name || ''} onChange=${(e) => onChange({ ...ix, trigger: { kind: 'event', name: e.target.value } })} /></div>` : null}
        ${kind === 'drag' ? html`<${Fragment}>
          <div class="ins-erow2"><span class="ins-tlbl">axis</span><select class="ins-select" value=${ix.trigger.axis || 'both'} onChange=${(e) => setTrig({ axis: e.target.value })}><option value="both">both</option><option value="x">x only</option><option value="y">y only</option></select></div>
          <div class="ins-erow2"><label class="ins-eftog"><input type="checkbox" checked=${(ix.trigger.snap || 'back') !== 'none'} onChange=${(e) => setTrig({ snap: e.target.checked ? 'back' : 'none' })} /> snap back</label><label class="ins-eftog"><input type="checkbox" checked=${!!ix.trigger.swipe} onChange=${(e) => setTrig({ swipe: e.target.checked })} /> swipe changes slide</label></div>
        <//>` : null}
        ${kind === 'carousel' ? html`<${Fragment}>
          <div class="ins-erow2"><span class="ins-tlbl">axis</span><select class="ins-select" value=${ix.trigger.axis || 'x'} onChange=${(e) => setTrig({ axis: e.target.value })}><option value="x">horizontal</option><option value="y">vertical</option></select></div>
          <div class="ins-erow2"><label class="ins-eftog"><input type="checkbox" checked=${!!ix.trigger.loop} onChange=${(e) => setTrig({ loop: e.target.checked })} /> loop around</label></div>
        <//>` : null}
        ${kind === 'scroll' ? html`<${Fragment}>
          <div class="ins-erow2"><span class="ins-tlbl">mode</span><select class="ins-select" value=${ix.trigger.mode || 'once'} onChange=${(e) => setTrig({ mode: e.target.value })}><option value="once">once — reveal at a point</option><option value="scrub">scrub — linked to scroll</option></select></div>
          <div class="ins-erow2"><${Num} label="from" suf="%" value=${Math.round((ix.trigger.start != null ? ix.trigger.start : 0) * 100)} onChange=${(v) => setTrig({ start: Math.max(0, Math.min(100, v)) / 100 })} w="92px" /><${Num} label="to" suf="%" value=${Math.round((ix.trigger.end != null ? ix.trigger.end : 1) * 100)} onChange=${(v) => setTrig({ end: Math.max(0, Math.min(100, v)) / 100 })} w="92px" /></div>
        <//>` : null}
        ${ix.effects.length ? html`<div class="ins-eflist">${ix.effects.map((e, ei) => html`<${EffectRow} key=${ei} eff=${e} frames=${frames} nodeId=${node.id} onChange=${(p) => updEffect(ei, p)} onRemove=${() => removeEffect(ei)} />`)}</div>` : null}
        ${(kind === 'drag' || kind === 'carousel') ? null : html`<select class="ins-select ins-addeff" value="" onChange=${(e) => { addEffect(e.target.value); e.target.value = ''; }}><option value="">+ Add effect…</option>${addMenu(kind)}</select>`}
        ${hasAnim(ix) ? html`<${Fragment}>
          <div class="ins-erow2"><${Num} label="ms" value=${ix.durMs || defaultDur(cat)} onChange=${(v) => setTiming({ durMs: Math.max(0, v) })} w="88px" />${(cat === 'in' || cat === 'scroll') ? html`<${Num} label="delay" value=${ix.delayMs || 0} onChange=${(v) => setTiming({ delayMs: Math.max(0, v) })} w="96px" />` : null}</div>
          <div class="ins-erow2"><span class="ins-tlbl">ease</span><select class="ins-select" value=${ix.easing || defaultEase(cat)} onChange=${(e) => setTiming({ easing: e.target.value })}>${EASE_NAMES.map((p) => html`<option key=${p} value=${p}>${p}</option>`)}</select></div>
        <//>` : null}
        ${(cat === 'in' && container) ? html`<div class="ins-erow2"><${Num} label="stagger" value=${ix.stagger || 0} onChange=${(v) => setTiming({ stagger: Math.max(0, v) })} w="104px" /><span class="ins-hint" style=${{ flex: 1, padding: 0 }}>cascade children</span></div>` : null}
        ${cat === 'drive' ? html`<div class="ins-erow2"><span class="ins-tlbl">depth</span><input class="ins-slider-rng" type="range" min="0" max="100" value=${Math.round((ix.amount != null ? ix.amount : 0.2) * 100)} onInput=${(e) => setTiming({ amount: (+e.target.value / 100) || 0.01 })} /><span class="ins-num-ro" style=${{ minWidth: '32px', textAlign: 'right' }}>${Math.round((ix.amount != null ? ix.amount : 0.2) * 100)}%</span></div>` : null}
        ${(TRIGGER_KINDS[kind] || {}).hint ? html`<div class="ins-hint" style=${{ padding: '4px 0 0' }}>${TRIGGER_KINDS[kind].hint}</div>` : null}
      </div>` : null}
    </div>`;
  }
  function MotionSec({ n, patch, frames, onPlay, onPreviewIx, orderList }) {
    const ivs = normalizeMotion(n.motion).interactions;
    const container = n.type === 'frame' || n.type === 'group';
    const writeAll = (list) => patch({ motion: list.length ? { interactions: list } : null });
    const updateIx = (idx, next) => writeAll(ivs.map((x, i) => i === idx ? next : x));
    const addTrigger = (kind) => writeAll([...ivs, { trigger: { kind }, effects: kind === 'click' ? [{ type: 'nav', action: 'next' }] : (kind === 'drag' || kind === 'carousel') ? [] : [{ type: 'fade', opacity: 0 }] }]);
    // empty state → "+" adds a default enter (matches Fill/Stroke/Blend)
    if (!ivs.length) {
      return html`<${Row} title="Motion" onAdd=${() => addTrigger('enter')}><div class="ins-empty">No motion</div><//>`;
    }
    return html`<${Row} title="Motion" onRemove=${() => patch({ motion: null })}>
      ${ivs.map((ix, i) => html`<${IxBlock} key=${ix.id || i} ix=${ix} node=${n} container=${container} frames=${frames || []} defaultOpen=${ivs.length < 3} onChange=${(nx) => updateIx(i, nx)} onRemove=${() => writeAll(ivs.filter((_, j) => j !== i))} onPreview=${() => onPreviewIx && onPreviewIx(n, ix)} />`)}
      <div class="ins-row">
        <select class="ins-select ins-addtrig" style=${{ flex: 1 }} value="" onChange=${(e) => { if (e.target.value) addTrigger(e.target.value); e.target.value = ''; }}>
          <option value="">+ Add trigger…</option>
          ${TRIGGER_ORDER.map((k) => html`<option key=${k} value=${k}>${TRIGGER_KINDS[k].label}</option>`)}
        </select>
      </div>
      ${n.type === 'frame' && orderList && orderList.length ? html`<div class="ins-motionorder">
        <div class="ins-hint" style=${{ marginBottom: '3px' }}>Enter order</div>
        ${orderList.map((o, i) => html`<div key=${o.id} class="ins-mo-row"><span class="ins-mo-i">${i + 1}</span><span class="ins-mo-name">${o.name}</span><span class="ins-mo-d">${o.delayMs}ms</span></div>`)}
      </div>` : null}
    <//>`;
  }
  // ---- TRANSITION: how a flow edge (frame -> frame) plays in the player.
  const TRANS_NAMES = TRANSITIONS;
  function TransitionSec({ n, patch, onPreview }) {
    const t = n.transition || { type: 'fade', durMs: 300, easing: 'easeInOut' };
    const set = (v) => patch({ transition: { ...t, ...v } });
    return html`<${Row} title="Slide transition">
      <div class="ins-row">
        <select class="ins-select" value=${t.type || 'fade'} onChange=${(e) => set({ type: e.target.value })}>
          ${TRANS_NAMES.map((p) => html`<option key=${p} value=${p}>${p}</option>`)}
        </select>
        <${Num} label="ms" value=${t.durMs != null ? t.durMs : 300} onChange=${(v) => set({ durMs: Math.max(0, v) })} w="80px" />
      </div>
      <div class="ins-row">
        <select class="ins-select" value=${t.easing || 'easeInOut'} onChange=${(e) => set({ easing: e.target.value })}>
          ${EASE_NAMES.map((p) => html`<option key=${p} value=${p}>${p}</option>`)}
        </select>
        ${onPreview ? html`<button class="ins-btn" onClick=${() => onPreview(n)}>Preview</button>` : null}
      </div>
      <div class="ins-hint">Plays when the deck moves along this connector</div>
    <//>`;
  }

    // -------------------------------------------------------------- panel ----

  function Inspector({ selIds, overrideSel, onSelect, onBoolean, onConvertToPath, onSimplify, onSmoothPreview, onSimplifyPreview, onSimplifyCommit, onScale, onResizeDims, dimsOf, onOutlineText, onTextToPath, scaleTool, onExportNode, onReBrush, onUnBrush, drawingBrush, onDrawingBrush, textFocus, textEditing, cursorStyle, unit, blendModes, aspectLock: aspectLockProp, onAspectLock, slideFrames, onPlaySlide, onPreviewIx, points = null }) {
    // Display units (Settings ▸ Units). `per` = px per 1 unit; convert on the
    // position/size fields only (angles, %, stroke stay unitless/px).
    const U = unit && unit.per ? unit : { per: 1, suffix: '' };
    const uval = (px) => Math.round((px / U.per) * 100) / 100;
    const upx = (v) => v * U.per;
    const [, force] = useState(0);
    useEffect(() => { const on = () => force((v) => v + 1); scene.nodes.observeDeep(on); return () => scene.nodes.unobserveDeep(on); }, []);
    // Option A: scaling is transform-native. `aspectLock` chains W↔H; `scaleStyles`
    // (default on) rides the live Scale% field shown only with the Scale tool.
    // lifted to the app when onAspectLock is provided (so handle-drags can read
    // it); falls back to local state for forks that don't wire it.
    const [aspectLockLocal, setAspectLockLocal] = useState(false);
    const [cornersOpen, setCornersOpen] = useState(false); // per-corner radii expander
    const aspectLock = onAspectLock ? !!aspectLockProp : aspectLockLocal;
    const setAspectLock = onAspectLock ? ((f) => onAspectLock((v) => typeof f === 'function' ? f(v) : f)) : setAspectLockLocal;
    const [scaleStyles, setScaleStyles] = useState(true);
    const scaleFld = useRef(null); // <input> for the live Scale% field (resets to 100)
    const [padOpenT, setPadOpenT] = useState(false); // text-box per-side padding expander

    if (!selIds.length) {
      if (drawingBrush && brushes && onDrawingBrush) {
        return html`<div class="ins-body"><${Row} title="Brush">
          <div class="ins-row">
            <select class="ins-select" value=${drawingBrush} onChange=${(e) => onDrawingBrush(e.target.value)}>
              ${Object.entries(brushes).map(([k, b]) => html`<option key=${k} value=${k}>${b.label}</option>`)}
            </select>
          </div>
          <div class="ins-hint">Strokes are real vector paths — re-ink them anytime</div>
        <//></div>`;
      }
      return html`<div class="ve-empty">Select something to edit its properties.</div>`;
    }

    const byId = scene.allNodes();
    const sel = selIds.map((id) => byId[id]).filter(Boolean);
    if (!sel.length) return null;

    // POINT EDITING (host-optional `points` = { count, label, x, y, onMoveTo,
    // mirror, onMirror, hasHandles, onRemoveHandles }): what is selected, the
    // top-left of the selected points as editable X / Y (typing moves them
    // all), and, when points are selected, their TYPE: Corner / Smooth /
    // Symmetric, the three handle mirroring modes under their point-type
    // names ('mixed' lights none), plus Remove handles for a sharp point
    const pointsSec = points && points.count ? html`<div key="points" class="ins-sec">
      <div class="ins-row"><span class="ins-tlbl" style=${{ minWidth: 0 }}>${points.label || (points.count === 1 ? '1 point selected' : points.count + ' points selected')}</span></div>
      ${points.x != null && points.onMoveTo ? html`<div class="ins-grid2">
        <${Num} label="X" value=${uval(points.x)} onChange=${(v) => points.onMoveTo(upx(v), null)} step=${U.per === 1 ? 1 : 0.01} title="X of the selected points" />
        <${Num} label="Y" value=${uval(points.y)} onChange=${(v) => points.onMoveTo(null, upx(v))} step=${U.per === 1 ? 1 : 0.01} title="Y of the selected points" />
      </div>` : null}
      ${points.mirror !== undefined ? html`<div class="ins-row ins-tbar">
        <span class="ins-tlbl">Type</span>
        ${[['none', 'Corner', 'A sharp point: its two handles move on their own'], ['angle', 'Smooth', 'A smooth point: the handles stay in line, each with its own length'], ['angleLength', 'Symmetric', 'A smooth point whose handles mirror each other exactly']].map(([m9, l9, t9]) => html`<button key=${m9}
          class=${'ins-tbtn ins-tbtxt' + (points.mirror === m9 ? ' on' : '')} title=${t9} onClick=${() => points.onMirror(m9)}>${l9}</button>`)}
      </div>` : null}
      ${points.hasHandles && points.onRemoveHandles ? html`<div class="ins-row">
        <button class="ins-btn wide" style=${{ flex: 1, justifyContent: 'center' }} title="Take the handles away, so the segments meet the point in straight lines" onClick=${points.onRemoveHandles}>Remove handles</button>
      </div>` : null}
    </div>` : null;

    // ---- multi-select: align / distribute / boolean ----
    if (sel.length > 1) {
      const rects = sel.map((n) => { const w = scene.worldTopLeft(n.id); return { id: n.id, x: w.x, y: w.y, w: n.w, h: n.h }; });
      const applyPositions = (pos) => {
        for (const id in pos) {
          const n = byId[id]; if (!n) continue;
          const pw = n.parent ? scene.worldTopLeft(n.parent) : { x: 0, y: 0 };
          const patch = {};
          if (pos[id].x != null) patch.x = pos[id].x - pw.x;
          if (pos[id].y != null) patch.y = pos[id].y - pw.y;
          scene.patchNode(id, patch);
        }
      };
      const A = (op, k, t) => html`<button class="ins-tbtn" title=${t} onClick=${() => applyPositions(alignPositions(rects, op))}><${AIcon} k=${k} /></button>`;
      const boolable = sel.every((n) => ['rect', 'ellipse', 'polygon', 'star', 'path', 'frame', 'diamond', 'data', 'terminator', 'document', 'hexagon', 'cylinder', 'triangle', 'cross'].includes(n.type));
      const allMains = sel.every((n) => n.component) && onInstanceCmd;
      // exactly one TEXT + one PATH selected → offer type-on-a-curve
      const tpText = sel.length === 2 ? sel.find((nn) => nn.type === 'text') : null;
      const tpPath = sel.length === 2 ? sel.find((nn) => nn.type === 'path') : null;
      // COMMON properties — group-edit every selected node at once
      const patchAll = (p) => { sel.forEach((nn) => scene.patchNode(nn.id, p, { capture: false })); scene.undo.stopCapturing(); };
      const paintable = sel.filter((nn) => nn.type !== 'edge' && nn.type !== 'image');
      const commonFill = (() => { const f0 = JSON.stringify((paintable[0] || {}).fills || []); return paintable.every((nn) => JSON.stringify(nn.fills || []) === f0) ? ((paintable[0] || {}).fills || [])[0] : undefined; })();
      const avgOpacity = Math.round((sel.reduce((s9, nn) => s9 + (nn.opacity == null ? 1 : nn.opacity), 0) / sel.length) * 100);
      return html`<div class="ins-body">
        ${pointsSec}
        <${Row} title=${sel.length + ' selected'}>
          <div class="ins-row ins-tbar">
            ${A('left', 'al', 'Align left')}${A('center-h', 'ac', 'Align center')}${A('right', 'ar', 'Align right')}
            <span class="ins-tsep"></span>
            ${A('top', 'at', 'Align top')}${A('center-v', 'am', 'Align middle')}${A('bottom', 'ab', 'Align bottom')}
            <span class="ins-tsep"></span>
            <button class="ins-tbtn" title=${sel.length < 3 ? 'Distribute horizontally (needs 3+)' : 'Distribute horizontally'} disabled=${sel.length < 3} style=${{ opacity: sel.length < 3 ? 0.35 : 1 }} onClick=${() => applyPositions(distributePositions(rects, 'x'))}><${AIcon} k="dh" /></button>
            <button class="ins-tbtn" title=${sel.length < 3 ? 'Distribute vertically (needs 3+)' : 'Distribute vertically'} disabled=${sel.length < 3} style=${{ opacity: sel.length < 3 ? 0.35 : 1 }} onClick=${() => applyPositions(distributePositions(rects, 'y'))}><${AIcon} k="dv" /></button>
          </div>
        <//>
        ${allMains ? html`<div class="ins-row" style=${{ padding: '6px 12px' }}>
          <button class="ins-btn wide" title="Group these into one component with switchable states — values come from their names" onClick=${() => { onInstanceCmd('makeVariants', { ids: sel.map((n) => n.id) }); scene.undo.stopCapturing(); }}>Combine as variants</button>
        </div>` : null}
        ${paintable.length ? html`<${Row} title="Selection">
          <div class="ins-row">
            <span class="ins-tlbl">Fill</span>
            <${ColorIn} value=${(commonFill && commonFill.color) || '#c7ceea'} onChange=${(c) => patchAll({ fills: [{ type: 'solid', color: c, opacity: 1 }] })} />
            <button class="ins-mini" title="No fill" onClick=${() => patchAll({ fills: [] })}><${MIcon} k="ban" s="13" /></button>
          </div>
          <div class="ins-row">
            <${Num} icon="opacity" suf="%" value=${avgOpacity} onChange=${(v) => patchAll({ opacity: Math.max(0, Math.min(1, v / 100)) })} w="80px" title="Layer opacity" />
          </div>
          ${!commonFill && paintable.length > 1 ? html`<div class="ins-hint">Mixed values show the first object; edits apply to all ${sel.length}.</div>` : null}
        <//>` : null}
        ${/* COMMON sections - the first paintable node is the representative;
            every edit patches the WHOLE selection (Figma group-edit) */ ''}
        ${paintable.length ? html`<${FillSec} key="fill" n=${paintable[0]} patch=${patchAll} />` : null}
        ${paintable.length ? html`<${StrokeSec} key="stroke" n=${paintable[0]} patch=${patchAll} />` : null}
        ${paintable.length ? html`<${EffectsSec} key="effects" n=${paintable[0]} patch=${patchAll} />` : null}
        ${paintable.length ? html`<${BlendSec} key="blend" n=${paintable[0]} patch=${patchAll} blendModes=${blendModes} single=${false} />` : null}
        ${tpText && tpPath && onTextToPath ? html`<${Row} title="Type">
          <button class="ins-btn wide" title="Flow the text along the selected path (the text box is merged into the path)" onClick=${() => onTextToPath(tpText.id, tpPath.id)}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style=${{ marginRight: '5px', verticalAlign: '-2px' }} dangerouslySetInnerHTML=${{ __html: '<path d="M4 18c2-6 6-10 8-10s4 2 4 5-2 5-4 5-3-2-3-5c0-4 3-9 7-9"/>' }} />Text on a curve
          </button>
          <div class="ins-hint">Puts the text on the path's spine — offset and side live in Typography</div>
        <//>` : null}
        ${boolable ? html`<${Row} title="Boolean">
          <div class="ins-row ins-wrap">
            <button class="ins-btn wide" onClick=${() => onBoolean('unite')}>Union</button>
            <button class="ins-btn wide" onClick=${() => onBoolean('subtract')}>Subtract</button>
            <button class="ins-btn wide" onClick=${() => onBoolean('intersect')}>Intersect</button>
            <button class="ins-btn wide" onClick=${() => onBoolean('exclude')}>Exclude</button>
          </div>
        <//>` : null}
      </div>`;
    }

    // ---- single selection ----
    const n = sel[0];
    const w = scene.worldTopLeft(n.id);
    // GROUP paint edits cascade: a group node renders no fill/stroke of its
    // own, so Fill/Stroke sections target the group's paintable DESCENDANTS —
    // read from the first one, write to all (Figma group-edit semantics).
    const isGroup = n.type === 'group';
    const groupLeaves = isGroup ? (() => {
      const out = [];
      const walk = (pid) => scene.childrenOf(pid).forEach((c) => {
        if (c.type === 'edge' || c.type === 'instance') return;
        if (c.type === 'group') walk(c.id); else out.push(c);
      });
      walk(n.id);
      return out;
    })() : null;
    const paintRep = isGroup ? (groupLeaves.find((c) => c.type !== 'line' && c.type !== 'image') || groupLeaves[0] || n) : n;
    const patchLeaves = (p) => { groupLeaves.forEach((c) => scene.patchNode(c.id, p, { capture: false })); scene.undo.stopCapturing(); };
    // INSTANCE paint edits land as ROOT OVERRIDES: the copy renders from its
    // original, so Fill/Stroke read root-override ?? original and write into
    // overrides.root — same see-through model as groups. Reset clears them.
    const isInst = n.type === 'instance';
    const instMain = isInst ? byId[n.instanceOf] : null;
    const instRootView = isInst && instMain ? { ...instMain, ...((n.overrides && n.overrides.root) || {}), id: n.id, varBinds: n.varBinds } : null;
    const patchInstRoot = (p) => {
      const ov = { ...(n.overrides || {}) };
      ov.root = { ...(ov.root || {}), ...p };
      scene.patchNode(n.id, { overrides: ov });
      scene.undo.stopCapturing();
    };
    // Fill on a group has two modes: EACH OBJECT (cascade to children — the
    // default) or ACROSS GROUP (one paint on the group node, rendered through
    // the children's silhouette). Mode derives from where fills live.
    const groupFillMode = isGroup ? ((Array.isArray(n.fills) && n.fills.length) ? 'group' : 'each') : null;
    const setGroupFillMode = (m) => {
      if (m === groupFillMode) return;
      if (m === 'group') {
        const seed = (paintRep && Array.isArray(paintRep.fills) && paintRep.fills.length) ? JSON.parse(JSON.stringify(paintRep.fills)) : [{ type: 'solid', color: '#9747ff', opacity: 1 }];
        scene.patchNode(n.id, { fills: seed });
      } else {
        scene.patchNode(n.id, { fills: [] });
      }
      scene.undo.stopCapturing();
    };
    const patch = (p) => {
      // CONSTRAINTS: a W/H edit on a frame moves its constrained children by
      // the same delta, inside the same undo step (see layout.constraintPatches)
      if ((p.w != null || p.h != null) && n.type === 'frame') {
        const nw = p.w != null ? p.w : n.w, nh = p.h != null ? p.h : n.h;
        const kids = scene.childrenOf(n.id).filter((c) => c.type !== 'edge' && (!n.layout || c.ignoreLayout));
        const cps = constraintPatches(kids, n.w, n.h, nw, nh);
        scene.patchNode(n.id, p, { capture: false });
        for (const cid in cps) scene.patchNode(cid, cps[cid], { capture: false });
        return;
      }
      scene.patchNode(n.id, p, { capture: false });
    };
    // W/H display from the GEOMETRY when the host provides dimsOf (anchor
    // paths heal like worldBoxOf) — a drifted stored box would show sizes the
    // art doesn't have, and re-typing the shown value would no-op.
    const geomDims = (dimsOf && dimsOf(n.id)) || { w: n.w, h: n.h };
    // W↔H aspect chain: setting one scales the other by the current ratio.
    // With an onResizeDims host (vector), a field edit routes through the SAME
    // pipeline as dragging a resize handle — path geometry scales, groups
    // scale contents, frames re-apply constraints (Figma: fields == handles).
    // Hosts without it (video forks) keep the plain box patch.
    const setW = (v) => {
      const nw = Math.max(1, upx(v));
      const chained = aspectLock && geomDims.w > 0 ? Math.max(1, Math.round(nw * (geomDims.h / geomDims.w))) : null;
      if (onResizeDims) { onResizeDims(n.id, chained != null ? { w: nw, h: chained } : { w: nw }); return; }
      if (chained != null) patch({ w: nw, h: chained }); else patch({ w: nw });
    };
    const setH = (v) => {
      const nh = Math.max(1, upx(v));
      const chained = aspectLock && geomDims.h > 0 ? Math.max(1, Math.round(nh * (geomDims.w / geomDims.h))) : null;
      if (onResizeDims) { onResizeDims(n.id, chained != null ? { h: nh, w: chained } : { h: nh }); return; }
      if (chained != null) patch({ h: nh, w: chained }); else patch({ h: nh });
    };
    // Live Scale% (Scale tool only): applies onScale relative to current size,
    // then resets to 100. Enter/blur commits; no Apply button (Option A).
    const applyScale = (pct) => { if (onScale && pct > 0 && pct !== 100) onScale(selIds, { uniform: pct, scaleStyles }); };
    const stepUnit = U.per === 1 ? 1 : 0.01;
    // Cell 2 of the rotation row carries the corner-radius field AND the
    // per-corner button, so that row splits unevenly (see .ins-grid2.rotrad).
    const hasRadius = n.type === 'rect' || n.type === 'frame';
    const rotRadCls = hasRadius ? 'ins-grid2 rotrad' : 'ins-grid2';
    return html`<div class="ins-body">
      ${/* keyed by node id so an in-progress rename never carries to another node */ ''}
      <${ObjHead} key=${'objhead-' + n.id} n=${n} onSelect=${onSelect} crumbs=${(() => { const cs = []; let pp = n.parent; const seen = new Set(); while (pp && byId[pp] && !seen.has(pp)) { seen.add(pp); cs.unshift(byId[pp]); pp = byId[pp].parent; } return cs; })()} />
      ${pointsSec}
      <div key="pos" class="ins-sec">
        <div class="ins-grid2">
          <${Num} label="X" value=${uval(w.x)} onChange=${(v) => patch({ x: n.x + (upx(v) - w.x) })} step=${stepUnit} title="X" />
          <${Num} label="Y" value=${uval(w.y)} onChange=${(v) => patch({ y: n.y + (upx(v) - w.y) })} step=${stepUnit} title="Y" />
        </div>
        <div class="ins-grid2 lock">
          <${Num} label="W" value=${uval(geomDims.w)} onChange=${setW} step=${stepUnit} title="Width — type a number or $variable" bind=${bindFor(n, 'w')} />
          <button class=${'ins-lock' + (aspectLock ? ' on' : '')} title=${aspectLock ? 'Aspect ratio locked' : 'Lock aspect ratio'} onClick=${() => setAspectLock((a) => !a)}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" dangerouslySetInnerHTML=${{ __html: aspectLock ? '<rect width="18" height="11" x="3" y="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>' : '<rect width="18" height="11" x="3" y="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 9.9-1"/>' }} />
          </button>
          <${Num} label="H" value=${uval(geomDims.h)} onChange=${setH} step=${stepUnit} title="Height — type a number or $variable" bind=${bindFor(n, 'h')} />
        </div>
        ${/* the size preset sits right under W / H: it IS a W / H edit, through
            the same pipeline as the fields (constraints apply, nothing else moves) */ ''}
        ${n.type === 'frame' ? html`<${FramePresetRow} key=${'fpre-' + n.id} n=${n} dims=${geomDims}
          resize=${(d9) => { if (onResizeDims) onResizeDims(n.id, d9); else { patch(d9); scene.undo.stopCapturing(); } }} />` : null}
        ${n.type === 'frame' && n.layout ? html`<div class="ins-row">
          <span class="ins-tlbl">Resize</span>
          <button class=${'ins-tbtn' + (n.sizeW === 'hug' ? ' on' : '')} style=${{ flex: 1 }} title="Width hugs contents" onClick=${() => patch({ sizeW: n.sizeW === 'hug' ? 'fixed' : 'hug' })}>W: ${n.sizeW === 'hug' ? 'Hug' : 'Fixed'}</button>
          <button class=${'ins-tbtn' + (n.sizeH === 'hug' ? ' on' : '')} style=${{ flex: 1 }} title="Height hugs contents" onClick=${() => patch({ sizeH: n.sizeH === 'hug' ? 'fixed' : 'hug' })}>H: ${n.sizeH === 'hug' ? 'Hug' : 'Fixed'}</button>
        </div>` : null}
        ${/* CLIP CONTENT (Figma, Sketch, Penpot, Framer all have the toggle):
            the renderer always honoured clip:false, but only agents and imports
            could set it. Frames clip by default (scene nodeDefaults). */ ''}
        ${n.type === 'frame' ? html`<div class="ins-row">
          <label class="ins-eftog" title="Hide whatever reaches past the frame's edges. Off lets shadows, rings and overflowing content show outside it.">
            <input type="checkbox" checked=${n.clip !== false} onChange=${(e) => { patch({ clip: !!e.target.checked }); scene.undo.stopCapturing(); }} /> Clip content
          </label>
        </div>` : null}
        ${n.type === 'frame' && n.parent == null ? html`<div class="ins-row">
          <span class="ins-tlbl">Player</span>
          <select class="ins-select" value=${n.fitMode || 'auto'} title="How this slide fills the player: scale it to fit, or let a tall page scroll" onChange=${(e) => patch({ fitMode: e.target.value === 'auto' ? null : e.target.value })}>
            <option value="auto">Auto — fit, or scroll if tall</option>
            <option value="fit">Scale to fit</option>
            <option value="scroll">Scroll page</option>
          </select>
        </div>` : null}
        <div class=${rotRadCls}>
          <${Num} icon="rot" suf="°" value=${Math.round(n.rotation || 0)} onChange=${(v) => patch({ rotation: ((v % 360) + 360) % 360 })} title="Rotation" />
          ${(n.type === 'rect' || n.type === 'frame')
            ? html`<div class="ins-row" style=${{ gap: '4px' }}>
                <${Num} icon="corner" value=${n.cornerRadius || 0} onChange=${(v) => patch({ cornerRadius: Math.max(0, v), cornerRadii: null })} title="Corner radius (uniform) — number or $variable" bind=${bindFor(n, 'cornerRadius')} />
                <button class=${'ins-mini' + (cornersOpen || (n.cornerRadii && n.cornerRadii.some((x) => x > 0)) ? ' on' : '')} title="Per-corner radii + smoothing" onClick=${() => setCornersOpen((o) => !o)}><${MIcon} k="sides" s="13" /></button>
              </div>`
            : html`<span class="ins-fspacer"></span>`}
        </div>
        ${(n.type === 'rect' || n.type === 'frame') && (cornersOpen || (n.cornerRadii && n.cornerRadii.some((x) => x > 0)) || (n.cornerSmooth || 0) > 0) ? (() => {
          const rr = Array.isArray(n.cornerRadii) && n.cornerRadii.length === 4 ? n.cornerRadii : [n.cornerRadius || 0, n.cornerRadius || 0, n.cornerRadius || 0, n.cornerRadius || 0];
          const setC = (i) => (v) => { const nx = rr.slice(); nx[i] = Math.max(0, v); patch({ cornerRadii: nx }); };
          return html`<${Fragment}>
            <div class="ins-grid2">
              <${Num} label="TL" value=${rr[0]} min=${0} onChange=${setC(0)} title="Top-left radius" />
              <${Num} label="TR" value=${rr[1]} min=${0} onChange=${setC(1)} title="Top-right radius" />
            </div>
            <div class="ins-grid2">
              <${Num} label="BL" value=${rr[3]} min=${0} onChange=${setC(3)} title="Bottom-left radius" />
              <${Num} label="BR" value=${rr[2]} min=${0} onChange=${setC(2)} title="Bottom-right radius" />
            </div>
            <div class="ins-grid2">
              <${Num} label="Smooth" suf="%" value=${Math.round((n.cornerSmooth || 0) * 100)} min=${0} onChange=${(v) => patch({ cornerSmooth: Math.max(0, Math.min(1, v / 100)) })} title="Corner smoothing (squircle) - 60% matches iOS icons" />
              <button class="ins-mini" title="Back to a uniform radius" onClick=${() => { patch({ cornerRadii: null, cornerSmooth: 0 }); setCornersOpen(false); }}>−</button>
            </div>
          <//>`;
        })() : null}
        ${(n.type === 'polygon' || n.type === 'star') ? html`<div class="ins-grid2">
          <${Num} icon="pts" value=${n.pointCount || (n.type === 'star' ? 5 : 3)} onChange=${(v) => patch({ pointCount: Math.max(3, Math.min(60, Math.round(v))) })} title="Points" />
          ${n.type === 'star' ? html`<${Num} label="◇" suf="%" value=${Math.round((n.innerRadius == null ? 0.4 : n.innerRadius) * 100)} onChange=${(v) => patch({ innerRadius: Math.max(5, Math.min(95, v)) / 100 })} title="Inner radius" />` : html`<span class="ins-fspacer"></span>`}
        </div>` : null}
        ${(n.type === 'text' || (n.text != null && n.text !== '')) ? (() => {
          // Text-box padding — the AUTO-LAYOUT idiom: ↔/↕ axes with a per-side
          // expander (T/R/B/L). Axis edits CLEAR the per-side overrides so the
          // two levels never fight; auto-sized text re-hugs on every change.
          const pads9 = textPads(n);
          const perSide = n.textPadT != null || n.textPadR != null || n.textPadB != null || n.textPadL != null;
          const apply = (pp) => {
            if (n.type === 'text' && (n.sizing || 'auto') === 'auto') { const m9 = measureAutoSize(n.text, { ...n, ...pp }); pp.w = m9.w; pp.h = m9.h; }
            patch(pp);
          };
          const setAxis = (axis, v) => apply(axis === 'x'
            ? { textPadX: Math.max(0, v), textPadL: null, textPadR: null }
            : { textPadY: Math.max(0, v), textPadT: null, textPadB: null });
          const setSide = (key, v) => apply({ [key]: Math.max(0, v) });
          return padOpenT ? html`<${Fragment}>
            <div class="ins-grid2">
              <${Num} label="T" value=${pads9[0]} min=${0} onChange=${(v) => setSide('textPadT', v)} title="Padding top" />
              <${Num} label="R" value=${pads9[1]} min=${0} onChange=${(v) => setSide('textPadR', v)} title="Padding right" />
            </div>
            <div class="ins-grid2">
              <${Num} label="B" value=${pads9[2]} min=${0} onChange=${(v) => setSide('textPadB', v)} title="Padding bottom" />
              <${Num} label="L" value=${pads9[3]} min=${0} onChange=${(v) => setSide('textPadL', v)} title="Padding left" />
            </div>
            <div class="ins-row"><span class="ins-tlbl">Per-side padding</span><span class="ins-fspacer"></span><button class="ins-mini" title="Axis padding" onClick=${() => setPadOpenT(false)}>−</button></div>
          <//>` : html`<div class="ins-row">
            <${Num} icon="pad" suf="↔" value=${pads9[3]} min=${0} onChange=${(v) => setAxis('x', v)} title="Horizontal padding" />
            <${Num} icon="pad" suf="↕" value=${pads9[0]} min=${0} onChange=${(v) => setAxis('y', v)} title="Vertical padding" />
            <button class=${'ins-mini' + (perSide ? ' on' : '')} title="Per-side padding" onClick=${() => setPadOpenT(true)}><${MIcon} k="sides" s="13" /></button>
          </div>`;
        })() : null}
        ${scaleTool && onScale ? html`<div class="ins-scalebar">
          <label class="ins-f grow" title="Scale the selection by a percentage — Enter to apply">
            <span class="ins-fk ins-fk-ic"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" dangerouslySetInnerHTML=${{ __html: FIC.scale }} /></span>
            <input class="ins-fv" type="number" min="1" defaultValue="100" ref=${(el) => { scaleFld.current = el; }}
              onKeyDown=${(e) => { e.stopPropagation(); if (e.key === 'Enter') { applyScale(parseFloat(e.target.value) || 100); e.target.value = 100; e.target.blur(); } }}
              onBlur=${(e) => { applyScale(parseFloat(e.target.value) || 100); e.target.value = 100; }} />
            <span class="ins-fsuf">%</span>
          </label>
          <button class=${'ins-chip' + (scaleStyles ? ' on' : '')} title="Also scale stroke weight, corner radius and effects" onClick=${() => setScaleStyles((s) => !s)}>Strokes + fx</button>
        </div><div class="ins-hint">Scales about the selection center. Drag a handle to scale freely.</div>` : null}
        <div class="ins-oprow">
          <${Num} icon="opacity" suf="%" value=${Math.round((n.opacity == null ? 1 : n.opacity) * 100)} onChange=${(v) => patch({ opacity: Math.max(0, Math.min(100, v)) / 100 })} min=${0} title="Layer opacity — drag the icon, type a % or a $variable (0..1)" bind=${bindFor(n, 'opacity')} />
        </div>
      </div>
      ${/* TYPOGRAPHY LEADS for text nodes: typeface + size + weight above fill/stroke/coords (design ask) */ ''}
      ${n.type === 'text' ? html`<${TextSec} key="type" n=${n} patch=${patch} onOutlineText=${onOutlineText} textEditing=${textEditing} cursorStyle=${cursorStyle} />` : null}
      ${textFocus && n.type !== 'text' && ((n.text != null && n.text !== '') || n.pathText != null || TEXT_OK.includes(n.type)) ? html`<${TextSec} key="type" n=${n} patch=${patch} onOutlineText=${onOutlineText} textEditing=${textEditing} cursorStyle=${cursorStyle} />` : null}
      ${/* SHAPES are containers too: a rect/ellipse/flow-shape can carry an
           auto-layout (its children stack inside — a button with its label);
           text/images/paths cannot contain. */ null}
      ${n.type === 'frame' || ['rect', 'ellipse', 'polygon', 'star', 'diamond', 'data', 'terminator', 'document', 'hexagon', 'cylinder', 'triangle', 'cross'].includes(n.type) ? html`<${LayoutSec} key="layout" n=${n} patch=${patch} />` : null}
      ${n.type === 'frame' ? html`<${GridsSec} key="grids" n=${n} patch=${patch} />` : null}
      ${n.component ? html`<${ComponentDefSec} key="compdef" n=${n} />` : null}
      ${n.type === 'instance' && overrideSel ? html`<${OverrideSec} key="override" n=${n} sel=${overrideSel} />` : null}
      ${n.type === 'instance' ? html`<${InstanceSec} key="instance" n=${n} patch=${patch} />` : null}
      ${byId[n.parent] && byId[n.parent].layout ? html`<${LayoutChildSec} key="layoutchild" n=${n} patch=${patch} />` : null}
      ${byId[n.parent] && byId[n.parent].type === 'frame' && (!byId[n.parent].layout || n.ignoreLayout) ? html`<${ConstraintsSec} key="constraints" n=${n} patch=${patch} />` : null}
      ${n.type !== 'line' && n.type !== 'image' ? html`<${FillSec} key="fill" n=${isInst && instRootView ? instRootView : isGroup && groupFillMode === 'each' ? paintRep : n} patch=${isInst && instRootView ? patchInstRoot : isGroup && groupFillMode === 'each' ? patchLeaves : patch} groupMode=${groupFillMode} onGroupMode=${isGroup ? setGroupFillMode : null} />` : null}
      <${StrokeSec} key="stroke" n=${isInst && instRootView ? instRootView : isGroup ? paintRep : n} patch=${isInst && instRootView ? patchInstRoot : isGroup ? patchLeaves : patch} />
      <${EffectsSec} key="effects" n=${n} patch=${patch} onSmoothPreview=${onSmoothPreview} onSimplifyPreview=${onSimplifyPreview} onSimplifyCommit=${onSimplifyCommit} />
      ${n.type !== 'edge' ? html`<${BlendSec} key="blend" n=${n} patch=${patch} blendModes=${blendModes} single=${true} />` : null}
      ${n.type === 'edge' ? html`<${TransitionSec} key="trans" n=${n} patch=${patch} />` : null}
      ${n.type !== 'edge' ? html`<${MotionSec} key="motion" n=${n} patch=${patch} frames=${slideFrames || []} onPlay=${onPlaySlide} onPreviewIx=${onPreviewIx} orderList=${n.type === 'frame' ? (() => { try { return buildEnterPlan(n.id, scene.allNodes(), {}).map((p) => ({ id: p.nodeId, name: (byId[p.nodeId] && byId[p.nodeId].name) || 'Node', delayMs: p.compiled.delayMs || 0 })); } catch (_) { return []; } })() : []} />` : null}
      ${!textFocus && n.type !== 'text' && ((n.text != null && n.text !== '') || n.pathText != null) ? html`<${TextSec} key="type" n=${n} patch=${patch} onOutlineText=${onOutlineText} textEditing=${textEditing} cursorStyle=${cursorStyle} />` : null}
      ${['rect', 'ellipse', 'polygon', 'star', 'diamond', 'data', 'terminator', 'document', 'hexagon', 'cylinder', 'triangle', 'cross'].includes(n.type) ? html`<${Row} key="pathconv" title="Path">
        <div class="ins-row"><button class="ins-btn wide" onClick=${() => onConvertToPath(n.id)}>Convert to path</button></div>
      <//>` : null}
      ${n.type === 'path' && !n.d && brushes && onReBrush && n.ink
        ? html`<${Row} key="ink" title="Ink" onRemove=${() => onUnBrush && onUnBrush(n.id)}>
            <div class="ins-row">
              <select class="ins-select" value=${n.ink.brush || 'pen'} onChange=${(e) => onReBrush(n.id, e.target.value)}>
                ${Object.entries(brushes).map(([k, b]) => html`<option key=${k} value=${k}>${b.label}</option>`)}
              </select>
              <${Num} label="W" value=${Math.round(n.ink.width || (brushes[n.ink.brush] && brushes[n.ink.brush].size) || 5)} onChange=${(v) => onReBrush(n.id, n.ink.brush, Math.max(1, Math.min(120, v)))} w="72px" />
            </div>
            <div class="ins-hint">Edit points to reshape the drawn spine. Art brushes for ordinary paths live under Stroke.</div>
          <//>`
        : null}
      ${n.type === 'frame' && onExportNode ? html`<${ExportSec} n=${n} onExportNode=${onExportNode} />` : null}

    </div>`;
  };

  Inspector.VariablesSec = VariablesSec;
  Inspector.ComponentsSec = ComponentsSec;
  // the preset list and Fit content, for host chrome that offers frame sizes
  // outside the panel (the vector app's canvas size pill and Frame tool panel)
  Inspector.PresetList = PresetList;
  Inspector.fitFrameToContent = fitFrameToContent;
  return Inspector;
}
