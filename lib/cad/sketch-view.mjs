/*
 * sketch-view.mjs: the 2D sketch editor, drawn with three.js. [CADUI-VIEW-01] (2026-11-08, lane CAD-UI)
 *
 * SHARED ON PURPOSE (owner, 2026-11-08: the fashion app builds on REDA's sketch editor, "our goal is to illustrate reuse between
 * apps"). REDA mounts it as a cell's 2D sketch view; the fashion app mounts it for pattern pieces. It reads a session
 * (sketch-edit.mjs) and draws into the hosts the app gives it: { stage, tools, card }. The stage gets the picture, the tools the tool
 * bar, the card the Inspector's content. Nothing here knows REDA, a cell, a project or a garment.
 *
 * WHAT A PERSON SEES (CAD core plan section 8, "every DOF shown"): curves that are fully defined in the text colour, curves that can
 * still move in the accent colour with arrows at each point along its free directions, the minimal conflicting set in the danger
 * colour and named in the card with a Remove beside each member, dimensions as labels that a double-click edits, relations as small
 * icons that a click selects. The status line says "Fully defined", "N degrees of freedom left" or the conflict in words.
 *
 * RENDERING. three.js through three-stage.mjs (the graphics named, never silent). Strokes are triangle strips of a set pixel width
 * built on the page per change (three's lines are one pixel on WebGPU); text and the relation icons are a thin DOM overlay (owner,
 * 2026-11-03: "a thin SVG/DOM overlay for handles and text is fine").
 *
 * SKINS (lane FA-PATTERN-EDIT, 2026-11-09). An app that mounts this editor for a narrower job passes opts.skin and keeps
 * everything else as REDA has it (the picture, the selection, the drag, the dimension labels a double-click edits, the status):
 *   tools: ['select', ...]   the drawing tools shown (default all); relations: [...] the relation buttons (default all);
 *   edit: false              no Construction and Delete buttons (the app edits topology its own way);
 *   label(c, sel)            a dimension or relation label's words: a string replaces the text, null hides it, undefined keeps it;
 *   marks()                  extra labels [{ id, at: [x, y] (sketch mm), html, cls, title }] placed like the dimensions, a click
 *                            answers skin.onMark(id, event);
 *   strokes()                extra polylines [{ poly, color: 'txt' | 'muted' | 'accent' | 'danger', w (px), dash }] under the curves;
 *   status(solved)           the status line's words.
 * The fashion app's pattern pieces are the first skin (fashion/pattern-edit.mjs); with no skin nothing changes for REDA.
 *
 * [MECHUX-FIX-09] (2026-11-11, lane MECH-UX-FIX; the MECH-UX review's sketch findings 9 to 13) WHAT CHANGED, and why:
 * - colours: under-defined geometry is blue, fully defined is the text colour, the selection is the accent with a glow, a conflict is red.
 *   All three used to be the accent, so a selected line was only a little thicker (9). The free-direction arrows are off by default and
 *   stay one button away: on every point at once they crowded the drawing (9);
 * - a dimension is drawn as a dimension: extension lines, a dimension line with arrowheads and the value on it; a radius or a diameter has
 *   a leader. A bare "27.5" did not say what it measured. Labels step aside from relation chips they would cover (10);
 * - the Inspector speaks in words: relations and dimensions by kind and by what they hold ("Horizontal, line 2"), the solver's module,
 *   iterations and blocks in a folded "About the solver" (11);
 * - an empty sketch says how to start instead of "Fully defined" (12);
 * - while drawing: a marker where the pointer snaps (a ring on a point, a cross on the grid), the live size beside the pointer, and a
 *   point put on the origin is fixed there in the same edit (13).
 *
 * INPUT. Select (V), Point (P), Line (L, chains until Escape or a click on its start), Rectangle (R), Circle (C), Arc (A: centre,
 * start, end, counter-clockwise). A press on a point drags it through the engine's drag session at frame rate; a press on a line drags
 * its nearer end; on a circle's rim, its radius. Escape cancels a drag without an edit. Wheel pans, Ctrl or Cmd with the wheel zooms
 * at the pointer, the middle button pans, F fits. Delete removes the selection. Undo is the app's (Ctrl+Z goes to the app untouched).
 */
import { createStage, tokens } from './three-stage.mjs'
import { geometryOf, constraintsFor, statusWords, pointsOf } from './sketch-edit.mjs'
import { moduleWords } from './sketch-engine.mjs'

const svg = (b, s = 16) => `<svg xmlns="http://www.w3.org/2000/svg" width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${b}</svg>`
const I = { // lucide 0.4xx, the bodies copied from lucide-react's icon nodes
  select: '<path d="M4.037 4.688a.495.495 0 0 1 .651-.651l16 6.5a.5.5 0 0 1-.063.947l-6.124 1.58a2 2 0 0 0-1.438 1.435l-1.579 6.126a.5.5 0 0 1-.947.063z"/>', // mouse-pointer-2
  point: '<circle cx="12.1" cy="12.1" r="1"/>', // dot
  line: '<path d="M22 2 2 22"/>', // slash
  rect: '<rect width="20" height="12" x="2" y="6" rx="2"/>', // rectangle-horizontal
  circle: '<circle cx="12" cy="12" r="10"/>',
  arc: '<circle cx="19" cy="5" r="2"/><circle cx="5" cy="19" r="2"/><path d="M5 17A12 12 0 0 1 17 5"/>', // spline
  // [CADF-APP4-01] (2026-11-26, lane CAD-FEATURES) lucide has no ellipse glyph: the ellipse of lucide's own cylinder, laid across the box
  ellipse: '<ellipse cx="12" cy="12" rx="10" ry="6"/>',
  spline: '<path d="M12.034 12.681a.498.498 0 0 1 .647-.647l9 3.5a.5.5 0 0 1-.033.943l-3.444 1.068a1 1 0 0 0-.66.66l-1.067 3.443a.5.5 0 0 1-.943.033z"/><path d="M5 17A12 12 0 0 1 17 5"/><circle cx="19" cy="5" r="2"/><circle cx="5" cy="19" r="2"/>', // spline-pointer
  coincident: '<circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="1"/>', // circle-dot
  horizontal: '<path d="m18 8 4 4-4 4"/><path d="M2 12h20"/><path d="m6 8-4 4 4 4"/>', // move-horizontal
  vertical: '<path d="M12 2v20"/><path d="m8 18 4 4 4-4"/><path d="m8 6 4-4 4 4"/>', // move-vertical
  parallel: '<rect width="6" height="20" x="4" y="2" rx="2"/><rect width="6" height="20" x="14" y="2" rx="2"/>', // stretch-vertical
  perpendicular: '<path d="M22 18a2 2 0 0 1-2 2H3c-1.1 0-1.3-.6-.4-1.3L20.4 4.3c.9-.7 1.6-.4 1.6.7Z"/>', // triangle-right
  equal: '<line x1="5" x2="19" y1="9" y2="9"/><line x1="5" x2="19" y1="15" y2="15"/>',
  tangent: '<circle cx="17" cy="4" r="2"/><path d="M15.59 5.41 5.41 15.59"/><circle cx="4" cy="17" r="2"/><path d="M12 22s-4-9-1.5-11.5S22 12 22 12"/>',
  fix: '<rect width="18" height="11" x="3" y="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>', // lock
  dimension: '<path d="M12 15v-3.014"/><path d="M16 15v-3.014"/><path d="M20 6H4"/><path d="M20 8V4"/><path d="M4 8V4"/><path d="M8 15v-3.014"/><rect x="3" y="12" width="18" height="7" rx="1"/>', // ruler-dimension-line
  construction: '<path d="M5 3a2 2 0 0 0-2 2"/><path d="M19 3a2 2 0 0 1 2 2"/><path d="M21 19a2 2 0 0 1-2 2"/><path d="M5 21a2 2 0 0 1-2-2"/><path d="M9 3h1"/><path d="M9 21h1"/><path d="M14 3h1"/><path d="M14 21h1"/><path d="M3 9v1"/><path d="M21 9v1"/><path d="M3 14v1"/><path d="M21 14v1"/>', // square-dashed
  remove: '<path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/><line x1="10" x2="10" y1="11" y2="17"/><line x1="14" x2="14" y1="11" y2="17"/>', // trash-2
  fit: '<path d="M3 7V5a2 2 0 0 1 2-2h2"/><path d="M17 3h2a2 2 0 0 1 2 2v2"/><path d="M21 17v2a2 2 0 0 1-2 2h-2"/><path d="M7 21H5a2 2 0 0 1-2-2v-2"/>', // scan
  eye: '<path d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0"/><circle cx="12" cy="12" r="3"/>',
  eyeOff: '<path d="M10.733 5.076a10.744 10.744 0 0 1 11.205 6.575 1 1 0 0 1 0 .696 10.747 10.747 0 0 1-1.444 2.49"/><path d="M14.084 14.158a3 3 0 0 1-4.242-4.242"/><path d="M17.479 17.499a10.75 10.75 0 0 1-15.417-5.151 1 1 0 0 1 0-.696 10.75 10.75 0 0 1 4.446-5.143"/><path d="m2 2 20 20"/>',
  dof: '<path d="M12 2v20"/><path d="m15 19-3 3-3-3"/><path d="m19 9 3 3-3 3"/><path d="M2 12h20"/><path d="m5 9-3 3 3 3"/><path d="m9 5 3-3 3 3"/>', // move
  midpoint: '<circle cx="12" cy="12" r="3"/><line x1="3" x2="9" y1="12" y2="12"/><line x1="15" x2="21" y1="12" y2="12"/>', // git-commit-horizontal
  concentric: '<circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="1"/>',
  warn: '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/>', // triangle-alert
  ok: '<circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/>', // circle-check
  extrude: '<path d="m18 9-6-6-6 6"/><path d="M12 3v14"/><path d="M5 21h14"/>', // arrow-up-from-line
  revolve: '<path d="M16.466 7.5C15.643 4.237 13.952 2 12 2 9.239 2 7 6.477 7 12s2.239 10 5 10c.342 0 .677-.069 1-.2"/><path d="m15.194 13.707 3.814 1.86-1.86 3.814"/><path d="M19 15.57c-1.804.885-4.274 1.43-7 1.43-5.523 0-10-2.239-10-5s4.477-5 10-5c4.838 0 8.873 1.718 9.8 4"/>', // rotate-3d
  hole: '<circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="4"/>', // circle with a bore
  fillet: '<path d="M21 11a8 8 0 0 0-8-8"/><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/>', // square-round-corner
  cube: '<path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"/><path d="m3.3 7 8.7 5 8.7-5"/><path d="M12 22V12"/>' // box
}
const DRAW_ALL = [['select', 'Select', 'V'], ['point', 'Point', 'P'], ['line', 'Line', 'L'], ['rect', 'Rectangle', 'R'], ['circle', 'Circle', 'C'], ['arc', 'Arc', 'A'], ['ellipse', 'Ellipse', 'E'], ['spline', 'Spline', 'S']] // [CADF-APP4-01]

/* [CADF-APP4-01] (2026-11-26, lane CAD-FEATURES; coordinator: "users cannot reach the NURBS ops that already pass until the app exposes
   them") THE ELLIPSE AND THE SPLINE TOOLS. The sketch document, its solver, the drawing and the part's profiles (an extrude, a revolve, a
   loft section, a sweep profile or path) already hold ellipses and B-splines; nothing drew one. An ellipse is three clicks: the centre,
   the end of the major axis, a point the minor axis reaches (its distance from the major axis). A spline is its control points, clicked
   in order (a click on an existing point uses that point): Enter, or a second click on the last point, ends it open; a click back on its
   first point closes it, so it bounds a region a part can be made of. Degree 3, or less while fewer than four points are placed; the
   module's clamped uniform knots. Both helpers are pure, so node tests them. */
export function ellipseOf (c, p1, p2) {
  const ux = p1[0] - c[0], uy = p1[1] - c[1], a = Math.hypot(ux, uy)
  if (!(a > 0)) return null
  const b = Math.abs(ux * (p2[1] - c[1]) - uy * (p2[0] - c[0])) / a
  if (!(b > 0)) return null
  return { a, b, angle: (Math.atan2(uy, ux) * 180) / Math.PI }
}
export function splineDegree (n) { return Math.max(0, Math.min(3, n - 1)) }
/* [CADF-APP4-02] (2026-11-27, lane CAD-FEATURES, the garage walk of PUSH130) where a click on a spline being drawn ends it: 'close' on its
   first control point, 'open' on its last, else null (a new control point). The walk found that a click on the first point added a sixth
   point instead of closing: the test asked for an existing sketch point under the pointer, and the points of the spline being drawn are not
   in the sketch yet. Now a click within `tol` (the snap radius, in sketch units) of the first or last control point counts as on it,
   whichever way the point was made. Closing needs three points at least. */
/* [CADF-FASHION-CURVES] (2026-11-27, the PUSH146 re-walk) and within `tol` of the SNAPPED point `at` too: a click that snaps onto the first
   or last control point added a duplicate point there when the raw pointer was a little further than `tol` from it. */
export function splineEnd (pl, raw, sid, tol, at) {
  const n = pl.pts.length, d = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]), near = (q) => d(raw, q) <= tol || (!!at && d(at, q) <= 1e-9)
  if (n >= 3 && ((sid && sid === pl.ids[0]) || near(pl.pts[0]))) return 'close'
  if (n >= 2 && ((sid && (sid === pl.ids[n - 1] || sid === pl.ids[0])) || near(pl.pts[n - 1]) || near(pl.pts[0]))) return 'open' // (too few to close: the first point ends it open)
  return null
}
/* [CADF-APP4-02] where a click lands: on the grid, except the second and third clicks of an ellipse, which take a tenth of it (as a circle's
   rim does, CADK-UX-68): on the 5 mm grid a 6 x 4 mm ellipse came out as a 5 mm circle (the walk's shot e3b-01). */
export function placeSnap (tool, n, raw, grid) {
  const g = tool === 'ellipse' && n >= 1 ? grid / 10 : grid
  return [Math.round(raw[0] / g) * g, Math.round(raw[1] / g) * g]
}
const CLOSE = '\u0000close' // the closing control point of a spline: the first one again
// the curve of control points Q (clamped uniform knots, as the module reads a spline written without knots), n samples
function splinePoly (Q, n) {
  const p = splineDegree(Q.length); if (p < 1) return Q.slice()
  const m = Q.length, K = []; for (let i = 0; i <= m + p; i++) K.push(i <= p ? 0 : i >= m ? 1 : (i - p) / (m - p))
  const at = (u) => { let k = p; while (k < m - 1 && u >= K[k + 1]) k++; const d = []; for (let j = 0; j <= p; j++) d.push(Q[k - p + j].slice()); for (let r = 1; r <= p; r++) for (let j = p; j >= r; j--) { const i = k - p + j, den = K[i + p - r + 1] - K[i], al = den === 0 ? 0 : (u - K[i]) / den; d[j] = [(1 - al) * d[j - 1][0] + al * d[j][0], (1 - al) * d[j - 1][1] + al * d[j][1]] } return d[p] }
  const out = []; for (let i = 0; i <= n; i++) out.push(at(Math.min(i / n, 1 - 1e-12))); out[n] = Q[m - 1].slice(); return out
}
const RELS_ALL = [['coincident', 'Coincident'], ['horizontal', 'Horizontal', 'H'], ['vertical', 'Vertical', 'I'], ['parallel', 'Parallel'], ['perpendicular', 'Perpendicular'], ['equal', 'Equal'], ['tangent', 'Tangent'], ['fix', 'Fix in place'], ['dimension', 'Dimension', 'D']]
const CHIP = { horizontal: 1, vertical: 1, parallel: 1, perpendicular: 1, equal: 1, tangent: 1, fix: 1, midpoint: 1, concentric: 1, collinear: 1, point_on: 1, symmetric: 1, tangent_at: 1 }
const CHIP_ICON = { collinear: 'parallel', point_on: 'coincident', symmetric: 'midpoint', tangent_at: 'tangent' }
const KIND_WORD = { coincident: 'Coincident', horizontal: 'Horizontal', vertical: 'Vertical', parallel: 'Parallel', perpendicular: 'Perpendicular', collinear: 'Collinear', tangent: 'Tangent', tangent_at: 'Tangent at a point', equal: 'Equal', point_on: 'On curve', midpoint: 'Midpoint', symmetric: 'Symmetric', concentric: 'Concentric', fix: 'Fixed', distance: 'Distance', h_distance: 'Horizontal distance', v_distance: 'Vertical distance', length: 'Length', radius: 'Radius', diameter: 'Diameter', angle: 'Angle', arc_angle: 'Arc angle', arc_length: 'Arc length', major_radius: 'Major radius', minor_radius: 'Minor radius', ellipse_angle: 'Ellipse angle' }
const ENT_WORD = { point: 'Point', line: 'Line', circle: 'Circle', arc: 'Arc', ellipse: 'Ellipse', bspline: 'Spline' }
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
import { unitOf, isLength, shown, typed } from './sketch-units.mjs' // [CADK-UNIT] the unit a cellview shows its lengths in
const num = (v, d = 3) => { if (!Number.isFinite(v)) return '?'; const t = Math.abs(v) >= 1000 ? v.toFixed(1) : v.toFixed(d); return t.includes('.') ? t.replace(/\.?0+$/, '') : t }
const isDim = (c) => c.value !== undefined
// [MECHUX-FIX-12] what an empty sketch says; [CADF-FASHION-CURVES] names the drawing tools this editor offers (it said only R and L, and the
// ellipse and spline tools had no word)
const emptyWords = (draw) => { const w = draw.filter((d) => ['rect', 'line', 'ellipse', 'spline'].includes(d[0])).map((d) => (/^[aeiou]/i.test(d[1]) ? 'an ' : 'a ') + d[1].toLowerCase() + ' (' + d[2] + ')'); return w.length ? 'Draw ' + (w.length > 1 ? w.slice(0, -1).join(', ') + ' or ' + w[w.length - 1] : w[0]) + ' to start' : 'Nothing drawn yet' }

const CSS = `
.rsk{position:absolute;inset:0;overflow:hidden;background:var(--bg,#fff);color:var(--txt,#1b1f27);font-size:13px;user-select:none}
.rsk-ov{position:absolute;inset:0;pointer-events:none}
.rsk-dim{position:absolute;transform:translate(-50%,-50%);padding:1px 6px;border-radius:6px;background:var(--panel,#fff);border:1px solid var(--line,#dfe3ea);font-size:12px;font-variant-numeric:tabular-nums;white-space:nowrap;pointer-events:auto;cursor:pointer}
.rsk-dim.sel{border-color:var(--accent,#9747ff);color:var(--accent,#9747ff)}.rsk-dim.bad{border-color:var(--danger,#f4685f);color:var(--danger,#f4685f)}
.rsk-dim input{width:72px;border:0;outline:0;background:transparent;color:inherit;font:inherit;padding:0}
.rsk-chip{position:absolute;transform:translate(-50%,-50%);width:18px;height:18px;display:grid;place-items:center;border-radius:5px;background:var(--panel,#fff);border:1px solid var(--line,#dfe3ea);color:var(--muted,#5b6472);pointer-events:auto;cursor:pointer}
.rsk-chip.sel{color:var(--accent,#9747ff);border-color:var(--accent,#9747ff)}.rsk-chip.bad{color:var(--danger,#f4685f);border-color:var(--danger,#f4685f)}
.rsk-status{position:absolute;left:12px;bottom:10px;display:flex;align-items:center;gap:6px;padding:4px 10px;border-radius:8px;background:var(--panel,#fff);border:1px solid var(--line,#dfe3ea);white-space:nowrap;max-width:calc(100% - 24px);overflow:hidden;text-overflow:ellipsis}
.rsk-status.bad{color:var(--danger,#f4685f);border-color:var(--danger,#f4685f)}.rsk-status.free{color:var(--sk-free,#2563eb)}
.rsk-lay{padding:6px 8px}.rsk-lay h4{margin:6px 0 4px;font-size:12px;font-weight:400;color:var(--muted,#5b6472)}.rsk-lay .r{display:flex;align-items:center;gap:8px;min-height:30px;font-size:13px}.rsk-lay .r .nm{flex:1;min-width:0}.rsk-lay .r .n{color:var(--muted,#5b6472);font-size:12px;font-variant-numeric:tabular-nums}.rsk-lay .r button{width:26px;height:24px;display:grid;place-items:center;border:0;border-radius:6px;background:transparent;color:var(--muted,#5b6472);cursor:pointer;padding:0}.rsk-lay .r button.on{color:var(--accent,#9747ff);background:var(--soft,#eef1f6)}.rsk-lay .r.off .nm{color:var(--muted,#5b6472)}
@keyframes rsk-spin{to{transform:rotate(360deg)}}
.rsk-live{position:absolute;transform:translate(14px,14px);padding:1px 6px;border-radius:6px;background:var(--panel,#fff);border:1px solid var(--line,#dfe3ea);font-size:12px;font-variant-numeric:tabular-nums;white-space:nowrap;pointer-events:none}.rsk-live:empty{display:none}
.rsk-hint{position:absolute;bottom:46px;left:50%;transform:translateX(-50%);padding:4px 10px;border-radius:7px;background:var(--panel,#fff);border:1px solid var(--line,#dfe3ea);color:var(--muted,#5b6472);white-space:nowrap}
.rsk-hint:empty{display:none}
.rsk-note{position:absolute;right:12px;bottom:10px;color:var(--muted,#5b6472);font-size:12px}
.rsk-coord{position:absolute;right:12px;top:10px;color:var(--muted,#5b6472);font-size:12px;font-variant-numeric:tabular-nums}
.rsk-box{position:absolute;border:1px dashed var(--accent,#9747ff);background:color-mix(in srgb,var(--accent,#9747ff) 8%,transparent);pointer-events:none}
.rsk-refused{position:absolute;inset:0;display:grid;place-items:center;text-align:center;padding:24px;color:var(--muted,#5b6472)}
.rsk-tools{display:flex;align-items:center;gap:2px;flex-wrap:wrap}
.rsk-tools .tl{width:26px;height:28px;display:inline-grid;place-items:center;border:0;border-radius:6px;background:transparent;color:var(--muted,#5b6472);cursor:pointer;padding:0}
.rsk-tools .tl:hover:not(:disabled){background:var(--soft,#eef1f6);color:var(--txt,#1b1f27)}.rsk-tools .tl.on{background:var(--soft,#eef1f6);color:var(--accent,#9747ff)}
.rsk-tools .tl:disabled{opacity:.35;cursor:default}
.rsk-sep{width:1px;height:18px;background:var(--line,#dfe3ea);margin:0 3px}
.rsk-card{display:flex;flex-direction:column;gap:12px;padding:12px;font-size:12.5px;color:var(--txt,#1b1f27)}.rsk-card .pfv{display:flex;flex-wrap:wrap;gap:4px 10px;margin-top:4px}.rsk-card .pf{display:inline-flex;align-items:center;gap:4px;white-space:nowrap}.rsk-card .pf input[type=number]{width:64px}
.rsk-card h4{margin:0 0 6px;font-size:11px;font-weight:600;letter-spacing:.02em;text-transform:uppercase;color:var(--muted,#5b6472)}
.rsk-card .pill{display:inline-flex;align-items:center;gap:6px;padding:3px 9px;border-radius:999px;border:1px solid var(--line,#dfe3ea)}
.rsk-card .pill.bad{color:var(--danger,#f4685f);border-color:var(--danger,#f4685f)}.rsk-card .pill.free{color:var(--sk-free,#2563eb);border-color:var(--sk-free,#2563eb)}
.rsk-card details summary{cursor:pointer;color:var(--muted,#5b6472);font-size:12px}.rsk-card details[open] summary{margin-bottom:6px}
.rsk-card table{width:100%;border-collapse:collapse}.rsk-card td{padding:3px 4px;border-bottom:1px solid var(--line,#dfe3ea);vertical-align:middle}
.rsk-card td.k{color:var(--muted,#5b6472)}.rsk-card td.v{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}.rsk-card .rsk-solver td.v{white-space:normal;overflow-wrap:anywhere}.rsk-card .rsk-solver td.k{white-space:nowrap;vertical-align:top}
.rsk-card input.val{width:64px;text-align:right;border:1px solid var(--line,#dfe3ea);border-radius:5px;background:transparent;color:inherit;font:inherit;padding:2px 5px}
.rsk-card .row{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.rsk-card .mem{display:inline-flex;align-items:center;gap:4px;padding:2px 7px;border-radius:6px;border:1px solid var(--danger,#f4685f);color:var(--danger,#f4685f);background:transparent;font:inherit;cursor:pointer}
.rsk-card .lnk{border:0;background:transparent;color:var(--accent,#9747ff);font:inherit;cursor:pointer;padding:0}
.rsk-card .muted{color:var(--muted,#5b6472)}
`
function injectCss () { if (typeof document === 'undefined' || document.getElementById('rsk-css')) return; const s = document.createElement('style'); s.id = 'rsk-css'; s.textContent = CSS; document.head.append(s) }

/**
 * hosts: { stage, tools?, card? }. opts: { THREE, session, title, say(text, kind), readOnly() }. Answers the view: { ready, info,
 * tool(name), fit(), dof(on), state(), destroy() }. Every action a button takes is also a session command, so an agent never needs the
 * view (the view is how a person sees what the agent did).
 */
export function mountSketchView (hosts, opts) {
  injectCss()
  const S = opts.session, THREE = opts.THREE, K = opts.skin || {}, say = (t, k) => { V.warned = k === 'warn' || k === 'err'; if (opts.say) opts.say(t, k || 'info') } // [CADK-UX-70] V.warned: the next success says so, so a stale warning does not stay
  const ro = () => !!(opts.readOnly && opts.readOnly())
  /* [CADK-UNIT] the display unit: lengths shown and typed in it, the document in mm (sketch-units.mjs says why). An unknown unit is said, then mm. */
  const UQ = unitOf(opts.unit), U = UQ.unit, Ls = (mm, d) => num(shown(mm, U), d), UL = U.label
  if (!UQ.ok) setTimeout(() => say(UQ.error, 'warn'), 0)
  const root = document.createElement('div'); root.className = 'rsk'; hosts.stage.append(root)
  const ov = document.createElement('div'); ov.className = 'rsk-ov'; root.append(ov)
  const status = document.createElement('div'); status.className = 'rsk-status'; root.append(status)
  const hint = document.createElement('div'); hint.className = 'rsk-hint'; root.append(hint)
  const note = document.createElement('div'); note.className = 'rsk-note'; root.append(note)
  const coord = document.createElement('div'); coord.className = 'rsk-coord'; root.append(coord)
  const live = document.createElement('div'); live.className = 'rsk-live'; root.append(live) // [MECHUX-FIX-13] the size while drawing
  const toolsEl = document.createElement('div'); toolsEl.className = 'rsk-tools'; (hosts.tools || root).append(toolsEl)
  const card = document.createElement('div'); card.className = 'rsk-card'; if (hosts.card) hosts.card.append(card)
  const DRAW = K.tools ? DRAW_ALL.filter((d) => K.tools.includes(d[0])) : DRAW_ALL, RELS = K.relations ? RELS_ALL.filter((d) => K.relations.includes(d[0])) : RELS_ALL
  const V = { hide: {}, cx: 0, cy: 0, s: 4, tool: 'select', dof: false, hover: null, place: null, cursor: null, box: null, press: null, dead: false, fitted: false }
  let st = null, C = null, mesh = null, grid = null, unsub = null

  // ---- coordinates ----
  const size = () => (st ? st.size : [Math.max(1, root.clientWidth), Math.max(1, root.clientHeight)])
  const toScreen = (p) => { const [w, h] = size(); return [w / 2 + (p[0] - V.cx) * V.s, h / 2 - (p[1] - V.cy) * V.s] }
  const toWorld = (x, y) => { const [w, h] = size(); return [V.cx + (x - w / 2) / V.s, V.cy - (y - h / 2) / V.s] }
  const gridStep = () => { const target = 12 / V.s; const p = Math.pow(10, Math.floor(Math.log10(target))); for (const m of [1, 2, 5, 10]) if (p * m >= target) return p * m; return p * 10 }
  const snapGrid = (p) => { const g = gridStep(); return [Math.round(p[0] / g) * g, Math.round(p[1] / g) * g] }
  /* [CADK-UX-68] (2026-11-13, lane CAD-BROWSER; UX-SYS walk C6: "a small-radius circle refuses") THE RIM OF A CIRCLE OR AN ARC IS NOT PUT ON THE GRID.
     The second click snapped to the grid like a corner; at the zoom a new sketch opens at the step is 5 mm, so any circle under R2.5 came out with
     no radius and was refused. The rim point keeps its direction from the centre and its radius rounds to a tenth of the grid step. */
  const rimAt = (pl, raw) => { if (!pl || !pl.pts.length || !(pl.tool === 'circle' || (pl.tool === 'arc' && pl.pts.length === 1))) return null; const c = pl.pts[0], dx = raw[0] - c[0], dy = raw[1] - c[1], r = Math.hypot(dx, dy); if (!(r > 0)) return null; const f = gridStep() / 10, rr = Math.max(f, Math.round(r / f) * f); return [c[0] + (dx / r) * rr, c[1] + (dy / r) * rr] }
  function camera () { if (!st) return; const [w, h] = size(), cam = st.camera; cam.left = V.cx - w / (2 * V.s); cam.right = V.cx + w / (2 * V.s); cam.top = V.cy + h / (2 * V.s); cam.bottom = V.cy - h / (2 * V.s); cam.updateProjectionMatrix() }

  // ---- colours (the app's tokens) ----
  // the grid is mixed from the background and the panel line: a theme's own grid token can belong to the other theme (REDA's --grid is the dark
  // sheet's, and drew a black grid on the light stage on 2026-11-08)
  const readColors = () => { const t = tokens(root, [['bg', '--bg', '#ffffff'], ['txt', '--txt', '#1b1f27'], ['muted', '--muted', '#8d90a0'], ['accent', '--accent', '#9747ff'], ['danger', '--danger', '#f4685f'], ['line', '--line', '#dfe3ea']]); const o = {}; for (const k in t) { const c = new THREE.Color(); try { c.setStyle(t[k]) } catch (_) { c.set('#888888') } o[k] = c } o.grid = o.bg.clone().lerp(o.line, 0.45); o.line = o.bg.clone().lerp(o.line, 0.9)
    // [MECHUX-FIX-09] under-defined is blue (light: blue-600, dark: blue-400), apart from the accent the selection uses; set as a CSS variable too, for the status pill
    const hsl = {}; o.bg.getHSL(hsl); const dark = hsl.l < 0.4, free = dark ? '#60a5fa' : '#2563eb'; o.free = new THREE.Color(free); o.dark = dark
    for (const n of [root, card]) n.style.setProperty('--sk-free', free)
    return o }

  const paletteOf = () => { const b = readColors(); return Object.assign(b, { accentSoft: b.accent.clone().lerp(b.bg, 0.55), hoverSoft: b.accent.clone().lerp(b.bg, 0.82) }) } // [MECHUX-FIX-09] a glow that reads
  // [MECHUX-FIX-11] (finding 11) WORDS FOR IDS. An entity is its kind and its number among its kind ("Line 2"), a relation its kind and what it holds
  // ("Horizontal, line 2"); the ids (K1, D1, sketch:Sketch_1/<id>) stay in the document and in a tooltip-free agent API, not in what a person reads.
  function entWords (E) { const n = {}, o = new Map(); for (const e of E.values()) { n[e.kind] = (n[e.kind] || 0) + 1; o.set(e.id, (ENT_WORD[e.kind] || e.kind) + ' ' + n[e.kind]) } return o }
  let entW = null, entKey = ''
  const wordOf = (id, E) => { const key = S.doc.entities.length + ':' + (S.doc.entities[S.doc.entities.length - 1] || {}).id; if (!entW || key !== entKey) { entW = entWords(E || new Map(S.doc.entities.map((e) => [e.id, e]))); entKey = key } return entW.get(id) || id }
  const relWords = (c, E) => (KIND_WORD[c.kind] || c.kind) + ', ' + c.of.map((x) => wordOf(x, E).toLowerCase()).join(' and ')

  // ---- the picture ----
  function strokes () {
    const doc = S.doc, sol = S.solved || {}, pv = S.preview, G = geometryOf(doc, pv, 96), sel = new Set(S.selection)
    const free = new Set((sol.entities || []).map((e) => e.id)); for (const e of sol.entities || []) for (const p of e.points || []) free.add(p.id)
    const bad = new Set(); for (const c of sol.conflicts || []) for (const m of c.members) { const k = doc.constraints.find((x) => x.id === m); if (k) for (const o of k.of) bad.add(o) }
    const B = buf, px = 1 / V.s; B.n = 0
    const push = (x, y, c) => { if (B.n * 3 + 3 > B.pos.length) grow(B); const k = B.n * 3; B.pos[k] = x; B.pos[k + 1] = y; B.pos[k + 2] = 0; B.col[k] = c.r; B.col[k + 1] = c.g; B.col[k + 2] = c.b; B.n++ }
    const quad = (a, b, w, c) => { const dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy); if (L < 1e-12) return; const nx = (-dy / L) * w * 0.5 * px, ny = (dx / L) * w * 0.5 * px; push(a[0] + nx, a[1] + ny, c); push(b[0] + nx, b[1] + ny, c); push(b[0] - nx, b[1] - ny, c); push(a[0] + nx, a[1] + ny, c); push(b[0] - nx, b[1] - ny, c); push(a[0] - nx, a[1] - ny, c) }
    const poly = (P, w, c, dash) => {
      if (!dash) { for (let i = 1; i < P.length; i++) quad(P[i - 1], P[i], w, c); return }
      const on = 6 * px, off = 4 * px; let carry = 0, draw = true
      for (let i = 1; i < P.length; i++) { let a = P[i - 1]; const b = P[i]; let L = Math.hypot(b[0] - a[0], b[1] - a[1]); while (L > 1e-12) { const want = (draw ? on : off) - carry, t = Math.min(1, want / L), m = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]; if (draw) quad(a, m, w, c); const used = L * t; if (t >= 1) { carry += used; L = 0 } else { carry = 0; draw = !draw; a = m; L -= used } } }
    }
    const disc = (p, r, c) => { const n = 10; for (let i = 0; i < n; i++) { const a0 = (2 * Math.PI * i) / n, a1 = (2 * Math.PI * (i + 1)) / n; push(p[0], p[1], c); push(p[0] + r * px * Math.cos(a0), p[1] + r * px * Math.sin(a0), c); push(p[0] + r * px * Math.cos(a1), p[1] + r * px * Math.sin(a1), c) } }
    const colorOf = (id) => (bad.has(id) ? C.danger : sel.has(id) ? C.accent : free.has(id) ? C.free : C.txt) // [MECHUX-FIX-09]
    // selection halos under everything
    if (K.strokes) { let extra = []; try { extra = K.strokes() || [] } catch (_) {} for (const x of extra) if (x && Array.isArray(x.poly) && x.poly.length > 1) poly(x.poly, x.w || 1.2, C[x.color] || C.muted, !!x.dash) }
    for (const cv of G.curves) if (sel.has(cv.id)) poly(cv.poly, 9, C.accentSoft); else if (V.hover === cv.id) poly(cv.poly, 7, C.hoverSoft)
    for (const cv of G.curves) { if (cv.construction && V.hide.construction) continue; const hov = V.hover === cv.id; poly(cv.poly, sel.has(cv.id) ? 2.4 : hov ? 2 : 1.6, cv.construction ? (bad.has(cv.id) ? C.danger : sel.has(cv.id) ? C.accent : C.muted) : colorOf(cv.id), cv.construction) }
    if (!V.hide.dims) dimStrokes(sel, quad, poly) // [MECHUX-FIX-10]
    // degrees of freedom: arrows along each free direction at each point that can move
    if (V.dof && sol.status === 'solved' && !pv) {
      const P = pointsOf(doc), seen = new Set()
      for (const e of sol.entities || []) for (const p of e.points || []) { if (seen.has(p.id) || !P.has(p.id)) continue; seen.add(p.id); const at = P.get(p.id); for (const f of p.free || []) for (const sg of [1, -1]) { const tip = [at[0] + sg * f[0] * 22 * px, at[1] + sg * f[1] * 22 * px], base = [at[0] + sg * f[0] * 7 * px, at[1] + sg * f[1] * 7 * px]; quad(base, tip, 1.3, C.accent); const nx = -f[1], ny = f[0]; quad(tip, [tip[0] - sg * f[0] * 5 * px + nx * 4 * px, tip[1] - sg * f[1] * 5 * px + ny * 4 * px], 1.3, C.accent); quad(tip, [tip[0] - sg * f[0] * 5 * px - nx * 4 * px, tip[1] - sg * f[1] * 5 * px - ny * 4 * px], 1.3, C.accent) } }
    }
    for (const p of G.points) { const s2 = sel.has(p.id), hov = V.hover === p.id; if (s2) disc(p.at, 6.5, C.accentSoft); disc(p.at, s2 || hov ? 4.2 : 3.2, colorOf(p.id)) }
    // the tool's rubber band
    const pl = V.place, cur = V.cursor
    if (pl && cur) {
      const a = pl.pts[0], c2 = C.accent
      { const sp = V.cursorSnap; if (sp === 'point') { const P = []; for (let i = 0; i <= 24; i++) { const t = (2 * Math.PI * i) / 24; P.push([cur[0] + 7 * px * Math.cos(t), cur[1] + 7 * px * Math.sin(t)]) } poly(P, 1.6, c2) } else { quad([cur[0] - 5 * px, cur[1]], [cur[0] + 5 * px, cur[1]], 1.2, c2); quad([cur[0], cur[1] - 5 * px], [cur[0], cur[1] + 5 * px], 1.2, c2) } } // [MECHUX-FIX-13] where the next click lands
      if (pl.tool === 'line') poly([a, cur], 1.4, c2, true)
      else if (pl.tool === 'rect') poly([a, [cur[0], a[1]], cur, [a[0], cur[1]], a], 1.4, c2, true)
      else if (pl.tool === 'circle') { const r = Math.hypot(cur[0] - a[0], cur[1] - a[1]), P = []; for (let i = 0; i <= 96; i++) { const t = (2 * Math.PI * i) / 96; P.push([a[0] + r * Math.cos(t), a[1] + r * Math.sin(t)]) } poly(P, 1.4, c2, true) }
      else if (pl.tool === 'ellipse') { if (pl.pts.length === 1) poly([a, cur], 1.2, c2, true); else { const el = ellipseOf(a, pl.pts[1], cur) || { a: Math.hypot(pl.pts[1][0] - a[0], pl.pts[1][1] - a[1]), b: 0, angle: (Math.atan2(pl.pts[1][1] - a[1], pl.pts[1][0] - a[0]) * 180) / Math.PI }, ph = (el.angle * Math.PI) / 180, P = []; for (let i = 0; i <= 96; i++) { const t = (2 * Math.PI * i) / 96, u = el.a * Math.cos(t), v = el.b * Math.sin(t); P.push([a[0] + u * Math.cos(ph) - v * Math.sin(ph), a[1] + u * Math.sin(ph) + v * Math.cos(ph)]) } poly(P, 1.4, c2, true) } } // [CADF-APP4-01]
      else if (pl.tool === 'spline') { const Q = pl.pts.concat([cur]); poly(Q, 1, c2, true); poly(splinePoly(Q, 24 * Q.length), 1.4, c2) } // [CADF-APP4-01] the control polygon dashed, the curve solid
      else if (pl.tool === 'arc') { if (pl.pts.length === 1) poly([a, cur], 1.2, c2, true); else { const s0 = pl.pts[1], r = Math.hypot(s0[0] - a[0], s0[1] - a[1]), a0 = Math.atan2(s0[1] - a[1], s0[0] - a[0]); let a1 = Math.atan2(cur[1] - a[1], cur[0] - a[0]); while (a1 <= a0) a1 += 2 * Math.PI; const P = []; for (let i = 0; i <= 64; i++) { const t = a0 + ((a1 - a0) * i) / 64; P.push([a[0] + r * Math.cos(t), a[1] + r * Math.sin(t)]) } poly(P, 1.4, c2, true) } }
    }
    return { box: G.box }
  }
  /* [MECHUX-FIX-10] (finding 10) DIMENSIONS AS A DRAWING SHOWS THEM. A length or a distance: two extension lines from the measured points past
     the dimension line, the dimension line with an arrowhead at each end, the value on it (labelAt puts the label at its middle, so both read
     from dimGeom). A horizontal or vertical distance runs along x or y. A radius or a diameter: a leader from the centre (radius) or across
     the circle (diameter) through the rim to the label, with an arrowhead on the rim. Muted, the accent when selected, red in a conflict. */
  const DIM_OFF = 26
  function dimGeom (E, c, P) {
    const pt = (id) => P.get(id), lineEnds = (id) => { const l = E.get(id); return l && l.kind === 'line' ? [pt(l.from), pt(l.to)] : null }, o = c.of, k = c.kind, px = 1 / V.s
    // the dimension line goes on the side away from the drawing's centre, outside the shape it measures
    const cen = (() => { let x = 0, y = 0, n = 0; for (const q of P.values()) { x += q[0]; y += q[1]; n++ } return n ? [x / n, y / n] : [0, 0] })()
    const along = (a, b, off) => { const dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy) || 1; let n = [-dy / L, dx / L]; const m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]; if ((cen[0] - m[0]) * n[0] + (cen[1] - m[1]) * n[1] > 0) n = [-n[0], -n[1]]; return { kind: 'lin', a, b, n, off: off * px } }
    if (k === 'length') { const L = lineEnds(o[0]); return L && L[0] && L[1] ? along(L[0], L[1], DIM_OFF) : null }
    if (k === 'distance' || k === 'h_distance' || k === 'v_distance') {
      const a = pt(o[0]); let b = pt(o[1]); if (!b) { const L = lineEnds(o[1]); if (L) b = [(L[0][0] + L[1][0]) / 2, (L[0][1] + L[1][1]) / 2] } if (!a || !b) return null
      if (k === 'h_distance') { const y = Math.max(a[1], b[1]) + DIM_OFF * px; return { kind: 'axis', a, b, da: [a[0], y], db: [b[0], y] } }
      if (k === 'v_distance') { const x = Math.max(a[0], b[0]) + DIM_OFF * px; return { kind: 'axis', a, b, da: [x, a[1]], db: [x, b[1]] } }
      return along(a, b, DIM_OFF)
    }
    if (k === 'radius' || k === 'diameter') { const e = E.get(o[0]); if (!e) return null; const cc = pt(e.center); if (!cc) return null; const r = e.kind === 'circle' ? e.r : Math.hypot(pt(e.start)[0] - cc[0], pt(e.start)[1] - cc[1]); const d = [0.7071, 0.7071]; return { kind: 'rad', cc, r, d, dia: k === 'diameter' && e.kind === 'circle', tip: [cc[0] + d[0] * (r + 22 * px), cc[1] + d[1] * (r + 22 * px)] } }
    return null
  }
  function dimStrokes (sel, quad, poly) {
    const doc = S.doc, sol = S.solved || {}, P = pointsOf(doc, S.preview && S.preview.points), E = new Map(doc.entities.map((e) => [e.id, e])), px = 1 / V.s
    const badC = new Set(); for (const c of sol.conflicts || []) for (const m of c.members) badC.add(m)
    const arrow = (tip, dir, col) => { const L = Math.hypot(dir[0], dir[1]) || 1, u = [dir[0] / L, dir[1] / L], n = [-u[1], u[0]], b = [tip[0] - u[0] * 8 * px, tip[1] - u[1] * 8 * px], B = buf; const pushT = (p) => { if (B.n * 3 + 3 > B.pos.length) grow(B); const q = B.n * 3; B.pos[q] = p[0]; B.pos[q + 1] = p[1]; B.pos[q + 2] = 0; B.col[q] = col.r; B.col[q + 1] = col.g; B.col[q + 2] = col.b; B.n++ }; pushT(tip); pushT([b[0] + n[0] * 2.8 * px, b[1] + n[1] * 2.8 * px]); pushT([b[0] - n[0] * 2.8 * px, b[1] - n[1] * 2.8 * px]) }
    for (const c of doc.constraints) {
      if (!isDim(c)) continue; if (K.label && K.label(c, sel) === null) continue
      const g = dimGeom(E, c, P); if (!g) continue
      const col = badC.has(c.id) ? C.danger : sel.has(c.id) ? C.accent : C.muted, w = sel.has(c.id) ? 1.4 : 1
      if (g.kind === 'lin' || g.kind === 'axis') {
        const da = g.kind === 'lin' ? [g.a[0] + g.n[0] * g.off, g.a[1] + g.n[1] * g.off] : g.da, db = g.kind === 'lin' ? [g.b[0] + g.n[0] * g.off, g.b[1] + g.n[1] * g.off] : g.db
        for (const [p0, p1] of [[g.a, da], [g.b, db]]) { const dx = p1[0] - p0[0], dy = p1[1] - p0[1], L = Math.hypot(dx, dy); if (L > 1e-12) quad([p0[0] + dx / L * 3 * px, p0[1] + dy / L * 3 * px], [p1[0] + dx / L * 4 * px, p1[1] + dy / L * 4 * px], w, col) }
        quad(da, db, w, col); const d = [db[0] - da[0], db[1] - da[1]]; if (Math.hypot(d[0], d[1]) > 18 * px) { arrow(db, d, col); arrow(da, [-d[0], -d[1]], col) }
      } else if (g.kind === 'rad') {
        const rim = [g.cc[0] + g.d[0] * g.r, g.cc[1] + g.d[1] * g.r], from = g.dia ? [g.cc[0] - g.d[0] * g.r, g.cc[1] - g.d[1] * g.r] : g.cc
        quad(from, g.tip, w, col); arrow(rim, [-g.d[0], -g.d[1]], col); if (g.dia) arrow(from, g.d, col)
      }
    }
  }
  // THE STROKES ARE WRITTEN INTO ONE GROWING BUFFER, uploaded in place: a new geometry each drag frame allocated a GPU buffer per frame, and
  // with the overlay rebuilt as HTML a 1,045-entity sketch drew 3 frames a second on software graphics (dev page, 2026-11-08)
  const buf = { pos: new Float32Array(3 * 65536), col: new Float32Array(3 * 65536), n: 0, cap: 65536, attr: null }
  function grow (B) { const cap = B.cap * 2, p = new Float32Array(3 * cap), c = new Float32Array(3 * cap); p.set(B.pos); c.set(B.col); B.pos = p; B.col = c; B.cap = cap; B.attr = null }
  // One picture per animation frame: drag frames, hover and pointer moves ask for a redraw as often as they come; the strokes are built
  // once per frame, so a slow page (software graphics) never falls behind the engine.
  let want = 0
  function redraw () { if (!st || V.dead || want) return; want = requestAnimationFrame(() => { want = 0; redrawNow() }) }
  function redrawNow () {
    if (!st || V.dead) return
    camera()
    const t0 = performance.now()
    strokes()
    if (!buf.attr) { const g = new THREE.BufferGeometry(); buf.attr = [new THREE.BufferAttribute(buf.pos, 3), new THREE.BufferAttribute(buf.col, 3)]; buf.attr[0].setUsage(THREE.DynamicDrawUsage); buf.attr[1].setUsage(THREE.DynamicDrawUsage); g.setAttribute('position', buf.attr[0]); g.setAttribute('color', buf.attr[1]); if (mesh) { mesh.geometry.dispose(); mesh.geometry = g } else { mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide })); mesh.renderOrder = 2; mesh.frustumCulled = false; st.scene.add(mesh) } }
    else { buf.attr[0].needsUpdate = true; buf.attr[1].needsUpdate = true }
    for (const a of buf.attr) { a.clearUpdateRanges(); a.addUpdateRange(0, buf.n * 3) }
    mesh.geometry.setDrawRange(0, buf.n)
    const t1 = performance.now(); drawGrid(); overlay(); const t2 = performance.now()
    try { st.renderer.render(st.scene, st.camera) } catch (e) { say(String((e && e.message) || e), 'warn') }
    V.perf = { build: t1 - t0, overlay: t2 - t1, draw: performance.now() - t2, vertices: buf.n }
  }
  let gridKey = ''
  function drawGrid () {
    const key = [V.cx, V.cy, V.s, ...size()].join(','); if (key === gridKey && grid) return; gridKey = key
    const [w, h] = size(), g = gridStep(), x0 = V.cx - w / (2 * V.s), x1 = V.cx + w / (2 * V.s), y0 = V.cy - h / (2 * V.s), y1 = V.cy + h / (2 * V.s), pos = [], col = []
    const line = (ax, ay, bx, by, c) => { pos.push(ax, ay, -1, bx, by, -1); col.push(c.r, c.g, c.b, c.r, c.g, c.b) }
    if ((x1 - x0) / g < 600) for (let i = Math.ceil(x0 / g); i * g <= x1; i++) line(i * g, y0, i * g, y1, i === 0 ? C.muted : i % 10 === 0 ? C.line : C.grid)
    if ((y1 - y0) / g < 600) for (let j = Math.ceil(y0 / g); j * g <= y1; j++) line(x0, j * g, x1, j * g, j === 0 ? C.muted : j % 10 === 0 ? C.line : C.grid)
    const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3))
    if (grid) { grid.geometry.dispose(); grid.geometry = geo } else { grid = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ vertexColors: true })); grid.renderOrder = 1; st.scene.add(grid) }
  }

  // ---- the overlay: dimension labels and relation icons ----
  let editing = null, placing = Promise.resolve()
  function labelAt (E, c, P) {
    const pt = (id) => P.get(id), mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]
    const lineEnds = (id) => { const l = E.get(id); return l && l.kind === 'line' ? [pt(l.from), pt(l.to)] : null }
    const off = (a, b, d) => { const dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy) || 1, m = mid(a, b); return [m[0] - (dy / L) * d / V.s, m[1] + (dx / L) * d / V.s] }
    const k = c.kind, o = c.of
    if (isDim(c)) { const g = dimGeom(E, c, P); if (g) { if (g.kind === 'lin') return [(g.a[0] + g.b[0]) / 2 + g.n[0] * g.off, (g.a[1] + g.b[1]) / 2 + g.n[1] * g.off]; if (g.kind === 'axis') return mid(g.da, g.db); if (g.kind === 'rad') return [g.tip[0] + 14 / V.s, g.tip[1] + 6 / V.s] } } // [MECHUX-FIX-10] on the dimension line
    if (k === 'length') { const L = lineEnds(o[0]); return L && off(L[0], L[1], 16) }
    if (k === 'distance' || k === 'h_distance' || k === 'v_distance') { const a = pt(o[0]); let b = pt(o[1]); if (!b) { const L = lineEnds(o[1]); if (L) b = mid(L[0], L[1]) } return a && b && off(a, b, 16) }
    if (k === 'radius' || k === 'diameter' || k === 'arc_angle' || k === 'arc_length') { const e = E.get(o[0]); if (!e) return null; const cc = pt(e.center); if (!cc) return null; const r = e.kind === 'circle' ? e.r : Math.hypot(pt(e.start)[0] - cc[0], pt(e.start)[1] - cc[1]); return [cc[0] + r * 0.7071 + 10 / V.s, cc[1] + r * 0.7071 + 10 / V.s] }
    if (k === 'angle') { const A = lineEnds(o[0]), B = lineEnds(o[1]); return A && B && mid(mid(A[0], A[1]), mid(B[0], B[1])) }
    const e = E.get(o[o.length - 1]) || E.get(o[0]); if (!e) return null
    if (e.kind === 'point') return [pt(e.id)[0] + 12 / V.s, pt(e.id)[1] + 12 / V.s]
    if (e.kind === 'line') { const L = lineEnds(e.id); return L && off(L[0], L[1], -14) }
    if (e.kind === 'circle' || e.kind === 'arc') { const cc = pt(e.center); return cc && [cc[0], cc[1]] }
    return null
  }
  const dimText = (c) => (c.kind === 'diameter' ? '⌀' : c.kind === 'radius' ? 'R' : '') + (isLength(c.kind) ? Ls(c.value) : num(c.value)) + (c.kind === 'angle' || c.kind === 'arc_angle' || c.kind === 'ellipse_angle' ? '°' : '') + (c.op === '>=' ? ' min' : c.op === '<=' ? ' max' : '')
  // The labels and icons are kept elements, one per constraint, moved and restyled in place: rebuilding them as HTML each frame cost more than
  // the whole picture on a sketch with hundreds of relations (dev page, 2026-11-08).
  const tags = new Map() // constraint id -> { el, html, cls }
  let boxEl = null
  function overlay () {
    if (editing) return
    const doc = S.doc, P = pointsOf(doc, S.preview && S.preview.points), sel = new Set(S.selection), sol = S.solved || {}, bad = new Set(); for (const c of sol.conflicts || []) for (const m of c.members) bad.add(m)
    const seen = new Set(), stack = new Map(), [w, hh] = size(), E = new Map(doc.entities.map((e) => [e.id, e])) // one index per frame, not one per label
    // A crowd of relation icons hides the drawing (a 1,045-entity grid on 2026-11-08): past 120 on screen only those of the selection and of
    // a conflict are shown; dimensions always are.
    let crowd = 0; for (const c of doc.constraints) if (!isDim(c) && CHIP[c.kind]) crowd++
    const few = crowd <= 120 || doc.constraints.filter((c) => !isDim(c) && CHIP[c.kind]).filter((c) => { const at = labelAt(E, c, P); if (!at) return false; const q = toScreen(at); return q[0] > 0 && q[1] > 0 && q[0] < w && q[1] < hh }).length <= 120
    const placed = [] // [MECHUX-FIX-10] (finding 10) chips first, then each dimension label steps aside from what it would cover
    const order = [...doc.constraints.filter((c) => !isDim(c)), ...doc.constraints.filter((c) => isDim(c))]
    for (const c of order) {
      const dim = isDim(c); if (!dim && !CHIP[c.kind]) continue; if (dim ? V.hide.dims : V.hide.rels) continue // [MECHUX-FIX-21] what the Layers panel hides
      if (!dim && !few && !sel.has(c.id) && !bad.has(c.id) && !c.of.some((o) => sel.has(o))) continue
      const words = K.label ? K.label(c, sel) : undefined; if (words === null) continue
      const at = labelAt(E, c, P); if (!at || !Number.isFinite(at[0])) continue
      let [x, y] = toScreen(at); if (x < -40 || y < -40 || x > w + 40 || y > hh + 40) continue
      if (!dim) { const key = Math.round(x / 6) + ',' + Math.round(y / 6), n = stack.get(key) || 0; stack.set(key, n + 1); x += n * 20; placed.push([x - 10, y - 10, x + 10, y + 10]) }
      else { const hw = 6 + 3.6 * (typeof words === 'string' ? words : dimText(c)).length, hit = (x0, y0) => placed.some((r) => x0 + hw > r[0] && x0 - hw < r[2] && y0 + 10 > r[1] && y0 - 10 < r[3]); if (hit(x, y)) { for (const [dx, dy] of [[0, 20], [0, -20], [hw + 12, 0], [-hw - 12, 0], [0, 40], [0, -40]]) if (!hit(x + dx, y + dy)) { x += dx; y += dy; break } } placed.push([x - hw, y - 10, x + hw, y + 10]) }
      seen.add(c.id)
      let t = tags.get(c.id); if (!t) { const el = document.createElement('div'); el.setAttribute('data-c', c.id); ov.append(el); t = { el, html: '', cls: '' }; tags.set(c.id, t) }
      const cls = (dim ? 'rsk-dim' : 'rsk-chip') + (sel.has(c.id) ? ' sel' : '') + (bad.has(c.id) ? ' bad' : '')
      const html = typeof words === 'string' ? esc(words) : dim ? esc(dimText(c)) : svg(I[CHIP_ICON[c.kind] || c.kind] || I.coincident, 12)
      if (t.cls !== cls) { t.el.className = cls; t.cls = cls }
      if (t.html !== html) { t.el.innerHTML = html; t.html = html; t.el.title = relWords(c, E) + (dim ? '. Double-click to change' : '') }
      t.el.style.left = x.toFixed(1) + 'px'; t.el.style.top = y.toFixed(1) + 'px'
    }
    if (K.marks) {
      let ms = []; try { ms = K.marks() || [] } catch (_) {}
      for (const m of ms) {
        if (!m || !Array.isArray(m.at) || !Number.isFinite(m.at[0])) continue
        const [x, y] = toScreen(m.at); if (x < -40 || y < -40 || x > w + 40 || y > hh + 40) continue
        const key = 'm:' + m.id; seen.add(key)
        let t = tags.get(key); if (!t) { const el = document.createElement('div'); el.setAttribute('data-m', m.id); ov.append(el); t = { el, html: '', cls: '' }; tags.set(key, t) }
        const cls = 'rsk-dim rsk-mark' + (m.cls ? ' ' + m.cls : '')
        if (t.cls !== cls) { t.el.className = cls; t.cls = cls }
        if (t.html !== m.html) { t.el.innerHTML = m.html; t.html = m.html; t.el.title = m.title || '' }
        t.el.style.left = x.toFixed(1) + 'px'; t.el.style.top = y.toFixed(1) + 'px'
      }
    }
    for (const [id, t] of tags) if (!seen.has(id)) { t.el.remove(); tags.delete(id) }
    if (V.box) { if (!boxEl) { boxEl = document.createElement('div'); boxEl.className = 'rsk-box'; ov.append(boxEl) } const [a, b] = V.box; Object.assign(boxEl.style, { left: Math.min(a[0], b[0]) + 'px', top: Math.min(a[1], b[1]) + 'px', width: Math.abs(b[0] - a[0]) + 'px', height: Math.abs(b[1] - a[1]) + 'px' }) } else if (boxEl) { boxEl.remove(); boxEl = null }
  }
  ov.addEventListener('pointerdown', (e) => { const mk = e.target.closest('[data-m]'); if (mk) { e.stopPropagation(); if (K.onMark) K.onMark(mk.getAttribute('data-m'), e); return } const el = e.target.closest('[data-c]'); if (!el) return; e.stopPropagation(); const id = el.getAttribute('data-c'); S.select([id], e.shiftKey ? 'toggle' : 'set') })
  ov.addEventListener('dblclick', (e) => { const el = e.target.closest('.rsk-dim'); if (!el || ro()) return; e.stopPropagation(); editDim(el.getAttribute('data-c'), el) })
  function editDim (id, el) {
    const c = S.doc.constraints.find((x) => x.id === id); if (!c || !isDim(c)) return
    editing = id; const lenU = isLength(c.kind); el.innerHTML = `<input value="${esc(lenU ? Ls(c.value, 6) : num(c.value, 6))}" aria-label="${esc(KIND_WORD[c.kind] || c.kind)}"/>`; const inp = el.querySelector('input'); inp.focus(); inp.select()
    const done = async (apply) => { if (editing !== id) return; editing = null; const t = tags.get(id); if (t) t.html = ''; const v0 = Number(inp.value), v = lenU ? typed(v0, U) : v0 /* [CADK-UNIT] typed in the shown unit */; if (apply && Number.isFinite(v) && v !== c.value) { const r = await S.run('cad.sketch.set', { id, value: c.kind === 'diameter' || c.kind === 'radius' || c.kind === 'length' ? Math.abs(v) : v }); if (!r.ok) say(r.error, 'warn') } overlay() }
    inp.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') done(true); else if (e.key === 'Escape') done(false) })
    inp.addEventListener('blur', () => done(true))
  }

  // ---- hit testing (screen pixels) ----
  function hit (x, y) {
    const doc = S.doc, G = geometryOf(doc, S.preview), P = pointsOf(doc, S.preview && S.preview.points)
    let best = null, bd = 9
    for (const [id, at] of P) { const s = toScreen(at), d = Math.hypot(s[0] - x, s[1] - y); if (d < bd) { bd = d; best = { id, kind: 'point' } } }
    if (best) return best
    bd = 6
    for (const cv of G.curves) for (let i = 1; i < cv.poly.length; i++) { const a = toScreen(cv.poly[i - 1]), b = toScreen(cv.poly[i]), dx = b[0] - a[0], dy = b[1] - a[1], L2 = dx * dx + dy * dy, t = L2 ? Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / L2)) : 0, d = Math.hypot(a[0] + t * dx - x, a[1] + t * dy - y); if (d < bd) { bd = d; best = { id: cv.id, kind: cv.kind } } }
    return best
  }
  const snapPoint = (x, y) => { const h2 = hit(x, y); return h2 && h2.kind === 'point' ? h2.id : null }

  // [MECHUX-FIX-13] (finding 13) the size of what is being drawn, beside the pointer
  function liveSize (x, y) {
    const pl = V.place, cur = V.cursor; if (!pl || !cur || !pl.pts.length) { live.textContent = ''; return }
    const a = pl.pts[0], dx = cur[0] - a[0], dy = cur[1] - a[1]
    let t = ''
    if (pl.tool === 'rect') t = Ls(Math.abs(dx), 2) + ' × ' + Ls(Math.abs(dy), 2) + ' ' + UL
    else if (pl.tool === 'line') t = Ls(Math.hypot(dx, dy), 2) + ' ' + UL + ', ' + num(((Math.atan2(dy, dx) * 180) / Math.PI + 360) % 360, 1) + '°'
    else if (pl.tool === 'circle') t = '⌀' + Ls(2 * Math.hypot(dx, dy), 2) + ' ' + UL
    else if (pl.tool === 'ellipse') { const el = pl.pts.length > 1 ? ellipseOf(a, pl.pts[1], cur) : null; t = pl.pts.length === 1 ? 'a ' + Ls(Math.hypot(dx, dy), 2) + ' ' + UL : el ? 'a ' + Ls(el.a, 2) + ', b ' + Ls(el.b, 2) + ' ' + UL : '' } // [CADF-APP4-01]
    else if (pl.tool === 'spline') t = (pl.pts.length + 1) + ' points, degree ' + splineDegree(pl.pts.length + 1)
    else if (pl.tool === 'arc') t = pl.pts.length === 1 ? 'R' + Ls(Math.hypot(dx, dy), 2) + ' ' + UL : num((((Math.atan2(dy, dx) - Math.atan2(pl.pts[1][1] - a[1], pl.pts[1][0] - a[0])) * 180) / Math.PI + 720) % 360, 1) + '°'
    live.textContent = t; live.style.left = x + 'px'; live.style.top = y + 'px'
  }

  // ---- tools ----
  function setTool (t) {
    if (!DRAW.some((d) => d[0] === t)) return { ok: false, code: 'Sketch:BadTool', error: 'No tool ' + String(t).slice(0, 40) }
    if (ro() && t !== 'select') { say('This sketch is open to read only', 'warn'); return { ok: false, code: 'Sketch:ReadOnly', error: 'This sketch is open to read only' } }
    V.tool = t; V.place = null; hint.textContent = HINT[t] ? HINT[t][0] : ''; bar(); redraw(); return { ok: true, tool: t }
  }
  const HINT = { point: ['Click to place a point'], line: ['Click the first point', 'Click the next point; Escape ends the line'], rect: ['Click a first corner', 'Click the opposite corner'], circle: ['Click the centre', 'Click a point on the circle'], arc: ['Click the centre', 'Click where the arc starts', 'Click where it ends (counter-clockwise)'], ellipse: ['Click the centre', 'Click the end of the long axis', 'Click how far the short axis reaches'], spline: ['Click the first control point', 'Click the next control point', 'Click the next point; Enter or the last point again ends it, the first point closes it'] } // [CADF-APP4-01]
  async function place (x, y) {
    const t = V.tool; if (!HINT[t]) return // the tool keys wait in the same queue, so this is the tool that was on when the click came
    const raw = toWorld(x, y), sid = snapPoint(x, y), P = pointsOf(S.doc)
    const pl = V.place && V.place.tool === t ? V.place : (V.place = { tool: t, pts: [], ids: [] })
    const at = sid ? P.get(sid) : rimAt(pl, raw) || placeSnap(t, pl.pts.length, raw, gridStep()) // [CADF-APP4-02]
    // [CADF-APP4-01] a spline ends on Enter, on its last point clicked again (open) or on its first point (closed)
    if (t === 'spline') { const end = splineEnd(pl, raw, sid, 8 / V.s, at); if (end === 'close') { pl.pts.push(pl.pts[0].slice()); pl.ids.push(pl.ids[0] || CLOSE); return finishSpline(pl) } if (end === 'open') return finishSpline(pl) } // [CADF-APP4-02]
    pl.pts.push(at); pl.ids.push(sid)
    const need = { point: 1, line: 2, rect: 2, circle: 2, arc: 3, ellipse: 3, spline: Infinity }[t]
    hint.textContent = (HINT[t] && HINT[t][Math.min(pl.pts.length, HINT[t].length - 1)]) || ''
    if (pl.pts.length < need) { redraw(); return }
    V.place = null; live.textContent = ''
    let r
    // [MECHUX-FIX-13] a new point put on the origin is fixed there in the same edit (a CAD tool makes it coincident with the origin)
    const atOrigin = (q) => Math.abs(q[0]) < 1e-9 && Math.abs(q[1]) < 1e-9 && !S.doc.entities.some((e) => e.kind === 'point' && e.at && Math.abs(e.at[0]) < 1e-9 && Math.abs(e.at[1]) < 1e-9)
    if (t === 'point') r = sid ? { ok: true } : await S.edit('Point', async (c) => { const id = c['cad.sketch.add']({ kind: 'point', at }).id; if (atOrigin(at)) c['cad.sketch.constrain']({ kind: 'fix', of: [id] }); return { id } })
    else if (t === 'rect') r = await S.run('cad.sketch.rect', { from: pl.pts[0], to: pl.pts[1], origin: !S.doc.entities.some((e) => e.kind === 'point' && e.at && Math.abs(e.at[0]) < 1e-9 && Math.abs(e.at[1]) < 1e-9) })
    else if (t === 'ellipse') r = await S.edit('Ellipse', async (c) => { // [CADF-APP4-01]
      const el = ellipseOf(pl.pts[0], pl.pts[1], pl.pts[2]); if (!el) throw new Error('Sketch:BadValue: an ellipse needs two axes that are not zero')
      const pc = pl.ids[0] || c['cad.sketch.add']({ kind: 'point', at: pl.pts[0] }).id
      return { id: c['cad.sketch.add']({ kind: 'ellipse', center: pc, a: el.a, b: el.b, angle: el.angle }).id }
    })
    else r = await S.edit({ line: 'Line', circle: 'Circle', arc: 'Arc' }[t], async (c) => {
      const pid = (k) => { if (pl.ids[k]) return pl.ids[k]; const id = c['cad.sketch.add']({ kind: 'point', at: pl.pts[k] }).id; if (atOrigin(pl.pts[k])) c['cad.sketch.constrain']({ kind: 'fix', of: [id] }); return id }
      if (t === 'line') {
        const a = pid(0), b = pid(1); if (a === b) throw new Error('Sketch:BadValue: a line needs two different points')
        const id = c['cad.sketch.add']({ kind: 'line', from: a, to: b }).id
        const dx = pl.pts[1][0] - pl.pts[0][0], dy = pl.pts[1][1] - pl.pts[0][1], deg = Math.abs((Math.atan2(dy, dx) * 180) / Math.PI)
        if (deg < 2 || deg > 178) c['cad.sketch.constrain']({ kind: 'horizontal', of: [id] }); else if (Math.abs(deg - 90) < 2) c['cad.sketch.constrain']({ kind: 'vertical', of: [id] })
        return { id, end: b }
      }
      if (t === 'circle') { const r0 = Math.hypot(pl.pts[1][0] - pl.pts[0][0], pl.pts[1][1] - pl.pts[0][1]); if (!(r0 > 0)) throw new Error('Sketch:BadValue: a circle needs a radius'); return { id: c['cad.sketch.add']({ kind: 'circle', center: pid(0), r: r0 }).id } }
      const cc = pl.pts[0], s0 = pl.pts[1], r0 = Math.hypot(s0[0] - cc[0], s0[1] - cc[1]); if (!(r0 > 0)) throw new Error('Sketch:BadValue: an arc needs a radius')
      const a2 = Math.atan2(pl.pts[2][1] - cc[1], pl.pts[2][0] - cc[0]), endAt = pl.ids[2] ? null : [cc[0] + r0 * Math.cos(a2), cc[1] + r0 * Math.sin(a2)]
      const c0 = pid(0), s1 = pid(1), e1 = pl.ids[2] || c['cad.sketch.add']({ kind: 'point', at: endAt }).id
      return { id: c['cad.sketch.add']({ kind: 'arc', center: c0, start: s1, end: e1 }).id }
    })
    if (r && r.ok === false) { say(r.error, 'warn'); hint.textContent = HINT[t][0]; return }
    if (t === 'line' && r && r.end) { const e = S.doc.entities.find((q) => q.id === r.end); if (e && !(pl.ids[1] && pl.ids[1] === pl.ids[0])) { V.place = { tool: 'line', pts: [e.at], ids: [r.end] }; hint.textContent = HINT.line[1] } }
    else hint.textContent = HINT[t] ? HINT[t][0] : ''
    if (V.warned) say({ point: 'Point placed', line: 'Line drawn', rect: 'Rectangle drawn', circle: 'Circle drawn', arc: 'Arc drawn', ellipse: 'Ellipse drawn' }[t] || 'Done', 'ok') // [CADK-UX-70]
    redraw()
  }
  // [CADF-APP4-01] the spline of the points placed so far: each a new point or the existing one clicked, one edit, one undo
  async function finishSpline (pl) {
    V.place = null; live.textContent = ''
    if (pl.pts.length < 2) { say('A spline needs at least two control points', 'warn'); hint.textContent = HINT.spline[0]; redraw(); return }
    const r = await S.edit('Spline', async (c) => {
      const ids = []; pl.pts.forEach((q, k) => ids.push(pl.ids[k] === CLOSE ? ids[0] : pl.ids[k] || c['cad.sketch.add']({ kind: 'point', at: q }).id)) // a closed spline ends on its own first point
      return { id: c['cad.sketch.add']({ kind: 'bspline', poles: ids, degree: splineDegree(ids.length) }).id }
    })
    if (r && r.ok === false) say(r.error, 'warn'); else if (V.warned) say('Spline drawn', 'ok')
    hint.textContent = HINT.spline[0]; redraw()
  }

  // ---- the tool bar ----
  function bar () {
    const sel = S.selection, doc = S.doc, w = ro()
    let h = DRAW.map(([k, label, key]) => `<button class="tl${V.tool === k ? ' on' : ''}" data-t="${k}" title="${label} (${key})" aria-label="${label}" aria-pressed="${V.tool === k}"${w && k !== 'select' ? ' disabled' : ''}>${svg(I[k])}</button>`).join('')
    if (RELS.length) h += '<span class="rsk-sep"></span>'
    h += RELS.map(([k, label, key]) => { const ok = !w && !constraintsFor(doc, k, sel).error; return `<button class="tl" data-r="${k}" title="${label}${key ? ' (' + key + ')' : ''}" aria-label="${label}"${ok ? '' : ' disabled'}>${svg(I[k])}</button>` }).join('')
    if (K.edit !== false) h += '<span class="rsk-sep"></span>'
    const curves = sel.filter((id) => { const e = doc.entities.find((x) => x.id === id); return e && e.kind !== 'point' })
    if (K.edit !== false) h += `<button class="tl" data-a="construction" title="Construction geometry: drawn dashed, not part of a profile" aria-label="Construction"${!w && curves.length ? '' : ' disabled'}>${svg(I.construction)}</button>`
    if (K.edit !== false) h += `<button class="tl" data-a="remove" title="Delete (Delete)" aria-label="Delete"${!w && sel.length ? '' : ' disabled'}>${svg(I.remove)}</button>`
    if (opts.part) { // [MECHUX-FIX-PART-01] the sketch becomes a part: the CAD core's features, from the app (REDA); an app without opts.part has none
      const st0 = opts.part.state(), hasBody = st0.features.some((f) => f.kind === 'extrude' || f.kind === 'revolve'), none = !doc.entities.length || w
      h += '<span class="rsk-sep"></span>' + [['extrude', 'Extrude the closed profile into a part', none || hasBody], ['revolve', 'Revolve the profile about a selected line', none || hasBody], ['hole', 'Hole at a selected point or circle centre', w || !hasBody], ['fillet', 'Round the top edges of the part', w || !hasBody]].map(([k, t, dis]) => `<button class="tl" data-p="${k}" title="${t}" aria-label="${k[0].toUpperCase() + k.slice(1)}"${dis ? ' disabled' : ''}>${svg(I[k])}</button>`).join('')
    }
    h += '<span class="rsk-sep"></span>'
    h += `<button class="tl" data-a="fit" title="Fit (F)" aria-label="Fit">${svg(I.fit)}</button>`
    h += `<button class="tl${V.dof ? ' on' : ''}" data-a="dof" title="Show where each point can still move" aria-label="Free directions" aria-pressed="${V.dof}">${svg(I.dof)}</button>`
    toolsEl.innerHTML = h
  }
  toolsEl.addEventListener('click', async (e) => {
    const b = e.target.closest('button'); if (!b || b.disabled) return
    if (b.dataset.t) { setTool(b.dataset.t); return }
    if (b.dataset.p) { openFeature(b.dataset.p); return }
    if (b.dataset.r) { const r = await S.run('cad.sketch.constrain_selection', { kind: b.dataset.r }); if (!r.ok) say(r.error, 'warn'); else say('', 'ok'); return } // [MECHUX-FIX-20] a success clears the last warning (it stayed after a Fix that worked)
    const a = b.dataset.a
    if (a === 'fit') fit(); else if (a === 'dof') { V.dof = !V.dof; bar(); redraw(); renderLayers() }
    else if (a === 'remove') removeSel()
    else if (a === 'construction') { const doc = S.doc, ids = S.selection.filter((id) => { const x = doc.entities.find((q) => q.id === id); return x && x.kind !== 'point' }), on = !ids.every((id) => doc.entities.find((q) => q.id === id).construction); const r = await S.run('cad.sketch.construction', { ids, on }); if (!r.ok) say(r.error, 'warn') }
  })
  /* [MECHUX-FIX-PART-01] (review MECH-UX finding 1) A PART FEATURE from the tool bar: Extrude, Revolve (about the selected line), Hole (at the selected
     point or circle centre), Fillet (the top edges).
     [CADK-HARMONY] (2026-11-13, lane CAD-BROWSER; owner: "consistent uiux? ... HARMONIZE", "props must be per component (in inspector?)") A TOOL
     MAKES THE FEATURE, THE INSPECTOR HOLDS ITS VALUES. The button used to open a set-up bar over the stage (depth, Apply, Cancel): a dialog by
     another name. Now the feature is made at once with a sensible value (depth 10 mm, a full turn, the picked circle's diameter, R 1 mm), and its
     values are edited on its row of the Part card in the Inspector, the feature tree, like the sketch's own dimensions; undo takes it back. */
  function selGeom () {
    const doc = S.doc, P = pointsOf(doc), E = new Map(doc.entities.map((e) => [e.id, e])), out = { line: null, at: null }
    for (const id of S.selection) { const e = E.get(id); if (!e) continue; if (e.kind === 'line' && !out.line) out.line = [P.get(e.from), P.get(e.to)]; if (e.kind === 'point' && !out.at) out.at = P.get(e.id); if ((e.kind === 'circle' || e.kind === 'arc') && !out.at) { out.at = P.get(e.center); if (e.kind === 'circle' && e.r > 0) out.d = 2 * e.r } } // [CADK-UX-78] a hole drilled at a picked circle is that circle's size unless changed
    return out
  }
  function openFeature (kind) {
    const g = selGeom()
    if (kind === 'revolve' && !g.line) { say('Select the line to revolve about, then click Revolve in the tool bar', 'warn'); return }
    if (kind === 'hole' && !g.at) { say('Select a point or a circle where the hole goes, then click Hole in the tool bar', 'warn'); return }
    const args = { extrude: { depth: 10 }, revolve: { axis: g.line, angle: 360 }, hole: { at: g.at, diameter: g.d ? +g.d.toFixed(3) : 3, through: true }, fillet: { r: 1 } }[kind]
    if (args) partRun(kind, args, true)
  }
  /* [CADK-UX-73] (2026-11-13, lane CAD-BROWSER; UX-SYS walk C6: Extrude waited ~130 s and Fillet ~300 s on "Building" with nothing else said) WHILE IT
     BUILDS, THE PART CARD SAYS WHAT IS HAPPENING: the CAD kernel's download (its megabytes, from the part's own progress), then the rebuild, with the
     seconds so far. The time was mostly the network; that nothing said so is the finding. One build at a time: a second edit waits its turn in the
     part's own queue. */
  async function partRun (kind, args, made) {
    const t0 = Date.now(); V.building = { what: opts.part.loading && opts.part.loading() ? opts.part.loading() : 'Rebuilding the part', t0 }
    const off = opts.part.onProgress ? opts.part.onProgress((w) => { if (V.building) { V.building.what = w || 'Rebuilding the part'; renderCard() } }) : null, tick = setInterval(() => { if (V.building) renderCard() }, 1000); renderCard()
    let r; try { r = await opts.part.run(kind, args) } finally { clearInterval(tick); if (off) off(); V.building = null }
    if (r && r.ok === false) say(r.error, 'warn'); else if (r) say((r.valid === false ? 'Built, but the solid is not closed: ' : made ? 'Part built: ' : 'Part rebuilt: ') + (r.volume ? num(r.volume / 1000, 2) + ' cm³' : '') + (r.ms != null ? ', ' + r.ms + ' ms' : ''), 'ok')
    if (made && r && r.ok !== false && r.features && r.features.length) V.focusFeat = r.features[r.features.length - 1].id // its first value is ready to type into
    bar(); renderCard()
  }
  /* [MECHUX-FIX-21] (2026-11-11, review MECH-UX finding 21: the sketch's Layers panel listed the layout check's constraint layers, which mean
     nothing in a sketch) THE SKETCH'S OWN LAYERS: geometry, construction, dimensions, relations, and the free-direction arrows, each shown or
     hidden. Drawn into hosts.layers when the app gives one; what is hidden is still there, selectable from the Inspector. */
  function renderLayers () {
    const host = hosts.layers; if (!host) return
    const doc = S.doc, n = (f) => doc.entities.filter(f).length, cons = doc.constraints
    const rows = [['geometry', 'Geometry', n((e) => e.kind !== 'point' && !e.construction), null], ['construction', 'Construction', n((e) => e.construction), 'construction'], ['dims', 'Dimensions', cons.filter(isDim).length, 'dims'], ['rels', 'Relations', cons.filter((c) => !isDim(c) && c.kind !== 'fix').length, 'rels'], ['dof', 'Free directions', null, 'dof']]
    host.innerHTML = '<div class="rsk-lay"><h4>Sketch layers</h4>' + rows.map(([k, w, cnt, key]) => { const on = key === 'dof' ? V.dof : key ? !V.hide[key] : true; return `<div class="r${on ? '' : ' off'}"><span class="nm">${w}</span>${cnt === null ? '' : `<span class="n">${cnt}</span>`}${key ? `<button type="button" data-lay="${key}" class="${on ? 'on' : ''}" aria-pressed="${on}" title="${on ? 'Hide' : 'Show'} ${w.toLowerCase()}" aria-label="${w}">${svg(on ? I.eye : I.eyeOff, 14)}</button>` : ''}</div>` }).join('') + '</div>'
  }
  if (hosts.layers) hosts.layers.addEventListener('click', (e) => { const b = e.target.closest('[data-lay]'); if (!b) return; const k = b.dataset.lay; if (k === 'dof') V.dof = !V.dof; else V.hide[k] = !V.hide[k]; bar(); renderLayers(); redraw(); overlay() })
  function partCard () {
    if (!opts.part) return ''
    const P = opts.part.state(), onFace = opts.part.onFace ? opts.part.onFace() : null
    const busy = V.building ? `<div class="muted" role="status" style="margin-top:4px"><span class="spin" aria-hidden="true"></span> ${esc(V.building.what)}, ${Math.round((Date.now() - V.building.t0) / 1000)} s</div>` : ''
    if (!P.features.length) return '<div><h4>Part</h4><div class="muted">No part yet. Extrude or Revolve a closed profile into one.</div>' + busy + '</div>'
    /* [CADF-APP2-06] (2026-11-20, lane CAD-FEATURES; UX-POLISH c13) ONE FEATURE LIST PER PART. An app whose part has its own feature list elsewhere
       (REDA: the Mechanical part card) gives opts.part.summary(): the card is then one line that opens that list, plus what the sketch itself caused
       (a loop that did not cut, a rebuild that failed). Its features' values are not edited here, so they cannot be edited in two places. */
    if (opts.part.summary) {
      const S = opts.part.summary(), b0 = P.build
      let h0 = `<div><h4>Part</h4><button class="lnk" data-pshow="1" title="${esc(S.title || '')}">${esc(S.words)}</button>` + busy
      if (b0 && b0.ok === false) h0 += `<div class="muted" style="color:var(--danger,#f4685f);margin-top:4px">${esc(b0.error || 'The part did not rebuild')}</div>`
      if (b0 && b0.note) h0 += `<div class="muted" style="color:var(--warn,#c27c0e);margin-top:4px">${esc(b0.note)}</div>`
      return h0 + '</div>'
    }
    const b = P.build, dis = ro() || V.building ? ' disabled' : ''
    // [CADK-HARMONY] each feature's values, edited here (a change is one edit and a rebuild); the words above them say what the feature is
    const nIn = (f, k, v, w, unit) => `<label class="pf">${w} <input type="number" step="any" data-pf="${esc(f.id)}" data-k="${k}" value="${esc(String(v))}" aria-label="${w} of ${esc(f.words)}"${dis}> ${unit}</label>`
    const cb = (f, k, on, w) => `<label class="pf"><input type="checkbox" data-pf="${esc(f.id)}" data-k="${k}"${on ? ' checked' : ''}${dis}> ${w}</label>`
    const vals = (f) => f.kind === 'extrude' ? nIn(f, 'depth', Math.abs(f.depth), 'Depth', 'mm') + cb(f, 'symmetric', f.symmetric, 'Both ways') + (onFace ? cb(f, 'cut', f.op === 'cut', 'Cut into the part') : '')
      : f.kind === 'revolve' ? nIn(f, 'angle', f.angle, 'Angle', '°') + (onFace ? cb(f, 'cut', f.op === 'cut', 'Cut into the part') : '')
        : f.kind === 'hole' ? nIn(f, 'diameter', f.diameter, '⌀', 'mm') + cb(f, 'through', f.through !== false && f.depth == null, 'Through')
          : f.kind === 'fillet' ? nIn(f, 'r', f.r, 'R', 'mm') : ''
    let h = '<div><h4>Part</h4><table>' + P.features.map((f) => `<tr><td>${esc(f.words)}<div class="pfv">${vals(f)}</div></td><td class="v">${ro() ? '' : `<button class="lnk" data-prm="${esc(f.id)}">Remove</button>`}</td></tr>`).join('') + '</table>' + busy
    if (b && b.ok === false) h += `<div class="muted" style="color:var(--danger,#f4685f);margin-top:4px">${esc(b.error || 'The part did not rebuild')}</div>`
    else if (b) h += `<div class="muted" style="margin-top:4px">${b.valid === false ? 'Not a closed solid' : 'Solid'}${b.volume ? ', ' + esc(num(b.volume / 1000, 2)) + ' cm³' : ''}</div>`
    if (b && b.place) h += `<div class="muted" style="margin-top:4px">${esc(b.place)}</div>` // [CADK-77] where a sketch on a face sits: a fact, drawn plain
    if (b && b.note) h += `<div class="muted" style="color:var(--warn,#c27c0e);margin-top:4px">${esc(b.note)}</div>` // [CADK-UX-78] a loop that did not cut, by name; [CADK-77] where a face sketch sits, or why it is left out
    return h + `<button class="lnk" data-pshow="1" style="margin-top:6px">Show in Mechanical</button></div>`
  }
  async function removeSel () { const ids = S.selection; if (!ids.length || ro() || K.edit === false) return; const r = await S.run('cad.sketch.remove', { ids }); if (!r.ok) say(r.error, 'warn'); else S.select([]) }

  // ---- the card ----
  function renderCard () {
    if (!hosts.card) return
    const doc = S.doc, sol = S.solved || {}, sel = S.selection, E = new Map(doc.entities.map((e) => [e.id, e])), w = ro()
    const cls = sol.status === 'failed' || sol.status === 'refused' ? 'bad' : sol.dof ? 'free' : ''
    const empty = !doc.entities.length && !K.status // [MECHUX-FIX-12] an empty sketch says how to start, not "Fully defined"
    let h = `<div><h4>${esc(opts.title || doc.id)}</h4><span class="pill ${empty ? '' : cls}">${empty ? svg(I.rect, 13) : svg(cls === 'bad' ? I.warn : cls === 'free' ? I.dof : I.ok, 13)}${esc(empty ? emptyWords(DRAW) : statusWords(sol))}</span></div>`
    if (sol.status === 'failed' && sol.conflicts && sol.conflicts.length) {
      h += '<div><h4>Cannot all hold</h4>'
      for (const c of sol.conflicts) h += `<table style="margin-bottom:6px">${c.members.map((m) => { const k0 = doc.constraints.find((x) => x.id === m); return `<tr><td><button class="mem" data-sel="${esc(m)}" title="Select it">${esc(k0 ? relWords(k0, E) : m)}</button></td><td class="v">${w ? '' : `<button class="lnk" data-rm="${esc(m)}">Remove</button>`}</td></tr>` }).join('')}</table>`
      h += '<div class="muted">Remove one of them, or undo the last change.</div></div>'
    }
    if (sel.length) {
      h += '<div><h4>Selection</h4><table>'
      for (const id of sel.slice(0, 12)) {
        const e = E.get(id), c = e ? null : doc.constraints.find((x) => x.id === id)
        if (e) { const val = e.kind === 'point' ? num(e.at[0]) + ', ' + num(e.at[1]) : e.kind === 'circle' ? 'R' + num(e.r) : ''; h += `<tr><td>${esc(wordOf(id, E))}${e.construction ? ' <span class="muted">(construction)</span>' : ''}</td><td class="v">${esc(val)}</td></tr>` }
        else if (c) h += `<tr><td>${esc(relWords(c, E))}</td><td class="v">${isDim(c) ? esc(dimText(c)) : ''}</td></tr>`
      }
      h += '</table></div>'
    }
    const dims = (sol.rows || []).filter((r) => r.class === 'design value'), given = (sol.rows || []).filter((r) => r.class !== 'design value')
    h += '<div><h4>Dimensions</h4>'
    if (!dims.length) h += '<div class="muted">' + (doc.entities.length ? 'None yet. Pick a line, a circle, two points or two lines and press Dimension (D).' : 'Draw first, then pick what to dimension and press D.') + '</div>'
    else { h += '<table>'; for (const r of dims) { const id = String(r.scope).split('/').pop(), c = doc.constraints.find((x) => x.id === id); h += `<tr><td class="k">${esc(c ? relWords(c, E) : r.name)}</td><td class="v"><input class="val" data-dim="${esc(id)}"${r.unit === 'mm' ? ' data-len="1"' : ''} value="${esc(r.unit === 'mm' ? Ls(Number(r.value), 6) : num(Number(r.value), 6))}"${w ? ' disabled' : ''} aria-label="${esc(c ? relWords(c, E) : id)}"/> ${esc(r.unit === 'deg' ? '°' : r.unit === 'mm' ? UL : r.unit || '')}</td></tr>` } h += '</table>' }
    h += '</div>'
    if (given.length) { h += '<div><h4>Fixed</h4><table>'; for (const r of given) { const gid = String(r.scope).split('/').pop(), gc = doc.constraints.find((x) => x.id === gid); h += `<tr><td class="k">${esc(gc && gc.kind === 'fix' ? wordOf(gc.of[0], E) + ' fixed at' : r.class)}</td><td class="v">${esc(Array.isArray(r.value) ? r.value.map((v) => (r.unit === 'mm' ? Ls(v) : num(v))).join(', ') : r.unit === 'mm' ? Ls(Number(r.value)) : num(Number(r.value)))} ${esc(r.unit === 'mm' ? UL : r.unit || '')}</td></tr>` } h += '</table></div>' }
    h += partCard() // [MECHUX-FIX-PART-01]
    const rels = doc.constraints.filter((c) => !isDim(c) && c.kind !== 'fix')
    if (rels.length) h += `<div><h4>Relations</h4><table>${rels.slice(0, 60).map((c) => `<tr><td><button class="lnk" data-sel="${esc(c.id)}">${esc(relWords(c, E))}</button></td></tr>`).join('')}</table>${rels.length > 60 ? '<span class="muted">and ' + (rels.length - 60) + ' more</span>' : ''}</div>`
    // [MECHUX-FIX-11] (finding 11) what the solver did is folded away: a person reads the sketch, an engineer who asks opens this
    const m = S.module, stt = S.stats
    h += `<details class="rsk-solver"><summary>About the solver</summary><table><tr><td class="k">Module</td><td class="v">${esc(m ? moduleWords(m) : 'reda-cad-sketch')}</td></tr>`
    if (sol.iterations != null) h += `<tr><td class="k">Last solve</td><td class="v">${esc(String(sol.iterations))} iterations, largest residual ${esc(Number(sol.maxResidual).toExponential(1))}</td></tr>`
    if (sol.blocks) h += `<tr><td class="k">Blocks</td><td class="v">${esc(String(sol.blocks.count))} (largest ${esc(String(sol.blocks.largest_unknowns))} unknowns)</td></tr>`
    if (stt.frames) h += `<tr><td class="k">Drag frames</td><td class="v">${stt.frames}, ${num(stt.p50, 2)} ms typical, ${num(stt.p95, 2)} ms at p95</td></tr>`
    if (st && st.info) h += `<tr><td class="k">Graphics</td><td class="v">${esc(st.info.notice || 'WebGPU')}</td></tr>`
    h += `<tr><td class="k">Names</td><td class="v">Each dimension is a design value named sketch:${esc(doc.id)}/&lt;id&gt;</td></tr></table></details>`
    card.innerHTML = h
    if (V.focusFeat) { const f = card.querySelector('input[data-pf="' + V.focusFeat + '"]'); V.focusFeat = null; if (f) { f.focus({ preventScroll: false }); if (f.select) f.select() } } // [CADK-HARMONY] the new feature's first value, ready to type
  }

  card.addEventListener('click', async (e) => {
    const s = e.target.closest('[data-sel]'); if (s) { S.select([s.getAttribute('data-sel')]); return }
    const pr = e.target.closest('[data-prm]'); if (pr && !ro() && opts.part) { const out = await opts.part.run('remove', { id: pr.getAttribute('data-prm') }); if (out && out.ok === false) say(out.error, 'warn'); bar(); renderCard(); return }
    if (e.target.closest('[data-pshow]') && opts.part) { opts.part.show(); return }
    const r = e.target.closest('[data-rm]'); if (r && !ro()) { const out = await S.run('cad.sketch.remove', { id: r.getAttribute('data-rm') }); if (!out.ok) say(out.error, 'warn') }
  })
  card.addEventListener('change', async (e) => { const i = e.target.closest('input[data-dim]'); if (!i || ro()) return; const v = Number(i.value); if (!Number.isFinite(v)) { say('That is not a number', 'warn'); renderCard(); return } const out = await S.run('cad.sketch.set', { id: i.getAttribute('data-dim'), value: i.hasAttribute('data-len') ? typed(v, U) : v }); if (!out.ok) say(out.error, 'warn') }) // [CADK-UNIT] a typed length is in the shown unit
  // [CADK-HARMONY] a feature's value changed on its row: one edit of that feature (cadPartSet), then the rebuild
  card.addEventListener('change', async (e) => {
    const i = e.target.closest('input[data-pf]'); if (!i || ro() || !opts.part || V.building) return
    const id = i.getAttribute('data-pf'), k = i.getAttribute('data-k'); let a
    if (i.type === 'checkbox') a = k === 'cut' ? { op: i.checked ? 'cut' : 'add' } : k === 'through' ? (i.checked ? { through: true, depth: undefined } : { through: false, depth: 5 }) : { [k]: i.checked }
    else { const v = Number(i.value); if (!Number.isFinite(v) || v <= 0) { say('That is not a number above 0', 'warn'); renderCard(); return } a = { [k]: v } }
    await partRun('set', { id, ...a }, false)
  })
  card.addEventListener('keydown', (e) => e.stopPropagation())

  function renderStatus () {
    const sol = S.solved || {}, empty = !S.doc.entities.length && !K.status; status.textContent = K.status ? K.status(sol) : empty ? emptyWords(DRAW) : statusWords(sol)
    status.className = 'rsk-status' + (empty ? '' : sol.status === 'failed' || sol.status === 'refused' ? ' bad' : sol.dof ? ' free' : '')
    note.textContent = st && st.info && st.info.notice ? st.info.notice : ''
  }

  // ---- pointer ----
  /* [CADK-FIT] (2026-11-13, asked by FASHION-LOOP: the fashion piece editor's stage is about 330 px wide beside the try-on, and a fixed 60 px each side
     left the piece 64 % of it) THE MARGIN OF A FIT IS PER AXIS: 60 px each side on any axis of 400 px or more, exactly as before (EDA's sketch stage is
     about 852 x 446, unchanged), and 6 % of a narrower axis, never under 16 px, so a small view spends its pixels on the drawing. */
  const fitPad = (L) => (L >= 400 ? 60 : Math.max(16, 0.06 * L))
  function fit () {
    const G = geometryOf(S.doc, null, 32), [x0, y0, x1, y1] = G.box, [w, h] = size(), bw = Math.max(1e-6, x1 - x0), bh = Math.max(1e-6, y1 - y0)
    V.cx = (x0 + x1) / 2; V.cy = (y0 + y1) / 2; V.s = Math.max(1e-6, Math.min(1e6, Math.min((w - 2 * fitPad(w)) / bw, (h - 2 * fitPad(h)) / bh))); if (!S.doc.entities.length) V.s = 4
    redraw(); return { ok: true }
  }
  function onDown (e) {
    if (!st) return; st.canvas.focus({ preventScroll: true })
    const r = st.canvas.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top
    if (e.button === 1 || (e.button === 0 && e.altKey)) { V.press = { pan: true, x, y, cx: V.cx, cy: V.cy }; st.canvas.setPointerCapture(e.pointerId); return }
    if (e.button !== 0) return
    if (V.tool !== 'select') { if (!ro()) { V.drawDown = { x, y, tool: V.tool, n: V.place && V.place.tool === V.tool ? V.place.pts.length : 0 }; const run = placing.then(() => place(x, y)); placing = run.catch(() => {}) } return } // clicks place in order: the second waits for the first edit, so a chained line starts at the point the first one made
    const h2 = hit(x, y)
    if (!h2) { if (!e.shiftKey) S.select([]); V.press = { box: true, x, y }; st.canvas.setPointerCapture(e.pointerId); return }
    S.select([h2.id], e.shiftKey ? 'toggle' : (S.selection.includes(h2.id) ? 'keep' : 'set'))
    if (ro() || e.shiftKey) return
    let pid = null, rim = null
    if (h2.kind === 'point') pid = h2.id
    else if (h2.kind === 'line') { const l = S.doc.entities.find((q) => q.id === h2.id), P = pointsOf(S.doc), a = toScreen(P.get(l.from)), b = toScreen(P.get(l.to)); pid = Math.hypot(a[0] - x, a[1] - y) <= Math.hypot(b[0] - x, b[1] - y) ? l.from : l.to }
    else if (h2.kind === 'circle') rim = h2.id
    else if (h2.kind === 'arc') { const l = S.doc.entities.find((q) => q.id === h2.id), P = pointsOf(S.doc), a = toScreen(P.get(l.start)), b = toScreen(P.get(l.end)); pid = Math.hypot(a[0] - x, a[1] - y) <= Math.hypot(b[0] - x, b[1] - y) ? l.start : l.end }
    V.press = { x, y, pid, rim, started: false }; st.canvas.setPointerCapture(e.pointerId)
  }
  async function onMove (e) {
    if (!st) return
    const r = st.canvas.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top, wpt = toWorld(x, y)
    coord.textContent = Ls(wpt[0], 2) + ', ' + Ls(wpt[1], 2) + ' ' + UL
    const p = V.press
    if (p && p.pan) { V.cx = p.cx - (x - p.x) / V.s; V.cy = p.cy + (y - p.y) / V.s; redraw(); return }
    if (p && p.box) { V.box = [[p.x, p.y], [x, y]]; overlay(); return }
    if (p && (p.pid || p.rim)) {
      if (!p.started) { if (Math.hypot(x - p.x, y - p.y) < 3) return; p.started = true; const b = p.pid ? await S.drag.begin(p.pid) : S.radius.begin(p.rim); if (!b.ok) { say(b.error, 'warn'); V.press = null; return } }
      if (p.pid && S.drag.active) S.drag.to(wpt[0], wpt[1])
      else if (p.rim) { const c = S.doc.entities.find((q) => q.id === p.rim), cc = pointsOf(S.doc).get(c.center); S.radius.to(Math.hypot(wpt[0] - cc[0], wpt[1] - cc[1])) }
      return
    }
    // [CADF-FASHION-CURVES] the preview and its size readout snap where the click will (placeSnap: an ellipse's axes to a tenth of the
    // grid): they showed the whole grid's answer, so the readout said 5 mm for an axis that was then drawn 6 mm
    if (V.place) { const sid = snapPoint(x, y); V.cursor = sid ? pointsOf(S.doc).get(sid) : rimAt(V.place, wpt) || placeSnap(V.place.tool, V.place.pts.length, wpt, gridStep()); V.cursorSnap = sid ? 'point' : 'grid'; liveSize(x, y); redraw(); return }
    if (V.tool !== 'select' && !p) { const sid = snapPoint(x, y); V.hoverSnap = sid; live.textContent = '' }
    const h2 = hit(x, y), id = h2 ? h2.id : null; if (id !== V.hover) { V.hover = id; st.canvas.style.cursor = id ? 'pointer' : V.tool === 'select' ? 'default' : 'crosshair'; redraw() }
  }
  async function onUp (e) {
    /* [CADK-UX-67] (2026-11-13, lane CAD-BROWSER; UX-SYS walk C6: "rectangle by drag fails silently, only click-click works") A DRAG DRAWS. A press
       that started a rectangle, a line or a circle and is released more than 6 px away places the second point where it is released, the same
       edit as a second click; a press released where it went down waits for the second click, as before. */
    const dd = V.drawDown; V.drawDown = null
    if (dd && V.tool === dd.tool && dd.n === 0 && (dd.tool === 'rect' || dd.tool === 'line' || dd.tool === 'circle') && !ro()) { const r0 = st.canvas.getBoundingClientRect(), ux = e.clientX - r0.left, uy = e.clientY - r0.top; if (Math.hypot(ux - dd.x, uy - dd.y) > 6) { const run = placing.then(() => { if (V.place && V.place.tool === dd.tool && V.place.pts.length === 1) return place(ux, uy) }); placing = run.catch(() => {}); return } }
    const p = V.press; V.press = null; try { st.canvas.releasePointerCapture(e.pointerId) } catch (_) {}
    if (!p) return
    if (p.box && V.box) {
      const [a, b] = V.box, x0 = Math.min(a[0], b[0]), x1 = Math.max(a[0], b[0]), y0 = Math.min(a[1], b[1]), y1 = Math.max(a[1], b[1]); V.box = null
      const G = geometryOf(S.doc, null), inside = (q) => { const s = toScreen(q); return s[0] >= x0 && s[0] <= x1 && s[1] >= y0 && s[1] <= y1 }
      const ids = [...G.points.filter((q) => inside(q.at)).map((q) => q.id), ...G.curves.filter((cv) => cv.poly.every(inside)).map((cv) => cv.id)]
      S.select(ids, e.shiftKey ? 'add' : 'set'); overlay(); return
    }
    V.box = null
    if (p.started && p.pid) await S.drag.end()
    else if (p.started && p.rim) await S.radius.end()
  }
  function onWheel (e) {
    if (!st) return; e.preventDefault()
    const r = st.canvas.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top
    if (e.ctrlKey || e.metaKey) { const before = toWorld(x, y); V.s = Math.max(1e-6, Math.min(1e6, V.s * Math.exp(-e.deltaY * 0.01))); const after = toWorld(x, y); V.cx += before[0] - after[0]; V.cy += before[1] - after[1] }
    else { V.cx += e.deltaX / V.s; V.cy -= e.deltaY / V.s }
    redraw()
  }
  async function onKey (e) {
    if (e.ctrlKey || e.metaKey || e.altKey) return // the app's shortcuts (undo, redo, save) stay the app's
    const k = e.key
    if (k === 'Escape' && (V.press || S.drag.active || S.radius.active)) { e.stopPropagation(); if (S.drag.active) { await S.drag.cancel() } else if (S.radius.active) S.radius.cancel(); V.press = null; redraw(); return } // a drag in hand is cancelled now
    if (k === 'Escape' || DRAW.some((d) => d[2].toLowerCase() === k.toLowerCase())) { e.stopPropagation(); const run = placing.then(() => toolKey(k)); placing = run.catch(() => {}); return } // in order with the clicks before it
    if (k === 'Escape') { e.stopPropagation(); if (S.drag.active) { await S.drag.cancel(); V.press = null } else if (S.radius.active) { S.radius.cancel(); V.press = null } else if (V.place) { V.place = null; hint.textContent = HINT[V.tool] ? HINT[V.tool][0] : '' } else if (V.tool !== 'select') setTool('select'); else S.select([]); redraw(); return }
    if (k === 'Enter' && V.place && V.place.tool === 'spline') { e.stopPropagation(); const pl = V.place, run = placing.then(() => { if (V.place === pl) return finishSpline(pl) }); placing = run.catch(() => {}); return } // [CADF-APP4-01]
    if (k === 'Delete' || k === 'Backspace') { e.stopPropagation(); e.preventDefault(); removeSel(); return }
    const t = DRAW.find((d) => d[2].toLowerCase() === k.toLowerCase()); if (t) { e.stopPropagation(); setTool(t[0]); return }
    const rl = RELS.find((d) => d[2] && d[2].toLowerCase() === k.toLowerCase()); if (rl) { e.stopPropagation(); if (!ro()) { const r = await S.run('cad.sketch.constrain_selection', { kind: rl[0] }); if (!r.ok) say(r.error, 'warn'); else say('', 'ok') } return }
    if (k === 'f' || k === 'F') { e.stopPropagation(); fit() }
  }
  function toolKey (k) {
    if (k === 'Escape') { live.textContent = ''; if (V.place) { V.place = null; hint.textContent = HINT[V.tool] ? HINT[V.tool][0] : '' } else if (V.tool !== 'select') setTool('select'); else S.select([]); redraw(); return }
    const t = DRAW.find((d) => d[2].toLowerCase() === k.toLowerCase()); if (t) setTool(t[0])
  }

  // ---- lifecycle ----
  const ready = (async () => {
    try {
      st = await createStage(root, { THREE, background: getComputedStyle(root).getPropertyValue('--bg').trim() || '#ffffff', camera: (w, h) => new THREE.OrthographicCamera(-w / 2, w / 2, h / 2, -h / 2, -10, 10), onResize: () => redraw() })
    } catch (e) {
      const d = document.createElement('div'); d.className = 'rsk-refused'; d.textContent = String((e && e.message) || e); root.append(d); return { ok: false, code: e.code || 'Graphics:None', error: d.textContent }
    }
    if (V.dead) { st.destroy(); return { ok: false } }
    root.insertBefore(st.canvas, ov)
    C = paletteOf()
    st.canvas.addEventListener('pointerdown', onDown); st.canvas.addEventListener('pointermove', onMove); st.canvas.addEventListener('pointerup', onUp); st.canvas.addEventListener('pointercancel', onUp)
    st.canvas.addEventListener('wheel', onWheel, { passive: false }); st.canvas.addEventListener('keydown', onKey)
    st.canvas.addEventListener('pointerleave', () => { if (V.hover) { V.hover = null; redraw() } })
    await S.ready
    fit(); renderStatus(); renderCard()
    return { ok: true, info: st.info }
  })()
  unsub = S.subscribe((what) => { if (V.dead) return; if (what === 'preview') { redraw(); return } redraw(); bar(); renderStatus(); renderCard(); renderLayers() })
  bar(); renderStatus(); renderLayers()

  return {
    ready,
    get info () { return st ? st.info : null },
    tool: setTool,
    fit,
    dof (on) { V.dof = on !== false; bar(); redraw(); return { ok: true, on: V.dof } },
    state () { return { tool: V.tool, dof: V.dof, scale: V.s, center: [V.cx, V.cy], graphics: st ? st.info : null, frame: V.perf || null } },
    /** The app's theme changed: read its colours again. */
    /** Draw again (a skin's marks or strokes changed). */
    redraw () { redraw() },
    redrawCard () { bar(); renderCard() }, // [MECHUX-FIX-PART-01] the part was rebuilt
    layers (host) { if (host) hosts.layers = host; renderLayers() }, // [MECHUX-FIX-21] the Layers panel was drawn by another view in between
    feature: (k) => (opts.part ? openFeature(k) : null), // [MECHUX-FIX-PART-01] the palette's Extrude, Revolve, Hole, Fillet
    /** A sketch point on screen (px in the stage), for an app placing its own controls. */
    toScreen: (p) => toScreen(p),
    retheme () { if (!st) return; gridKey = ''; C = paletteOf(); st.setBackground(getComputedStyle(root).getPropertyValue('--bg').trim() || '#ffffff'); redraw() },
    destroy () { V.dead = true; if (unsub) unsub(); try { if (st) st.destroy() } catch (_) {} root.remove(); toolsEl.remove(); card.remove() }
  }
}
