/*
 * sketch-edit.mjs: the editing seams of a 2D sketch, with no DOM and no three.js. [CADUI-EDIT-01] (2026-11-08, lane CAD-UI)
 *
 * WHY A MODULE OF ITS OWN. The same split as REDA's mechanical view (eda/mech-edit.mjs, owner 2026-11-03: "one interaction layer"): a
 * view feeds this what the pointer did, in sketch millimetres, and this keeps the document and makes the edits. REDA's 2D sketch view
 * and the fashion app's pattern pieces both drive it; an agent drives the same session through the same verbs, so a person's click
 * and an agent's command are one code path (CAD core plan section 7: "the core defines the command vocabulary").
 *
 * THE DOCUMENT IS reda.sketch/1 and the engine decides everything about it. Each edit runs the engine's own command vocabulary
 * (cad.sketch.*, cad-sketch.mjs) on a copy, has the engine solve the copy, and hands the result to the app's commit hook ONCE: one
 * edit, one undo step, however many commands it took (a rectangle is four points, four lines and four relations, one step). An edit
 * the engine refuses (a bad arity, an unknown id) is not committed and answers the engine's code. An edit that leaves constraints
 * that cannot all hold IS committed, unsolved, so the person sees the conflicting set by name and decides (remove one, or undo).
 *
 * DRAG AT FRAME RATE. A drag opens the engine's drag session once and sends at most one frame at a time; a pointer that moves faster
 * than the engine answers is coalesced to its latest position, so the picture never queues behind the pointer. The frames are a
 * preview: nothing is written until the drag ends, which commits the session's solved sketch as one edit. Escape writes nothing.
 *
 * ONE UNDO. The app's undo replaces the document; adopt(doc) takes it, drops a running drag without writing, and solves again for the
 * diagnosis. adopt of the document the session itself just committed is a no-op (no solve loop through the app's redraw).
 */
import { sketchCommands, COMMANDS } from './cad-sketch.mjs'
import { refusalOf } from './sketch-engine.mjs'

const clone = (d) => JSON.parse(JSON.stringify(d))
const ID = /^[A-Za-z0-9_:-]{1,128}$/
export const READ_COMMANDS = Object.freeze(['cad.sketch.get', 'cad.sketch.diagnose', 'cad.sketch.rows', 'cad.sketch.names'])
/** Session-level verbs beside the engine's: each one edits the same document and is one edit. */
export const SESSION_COMMANDS = Object.freeze(['cad.sketch.rect', 'cad.sketch.construction', 'cad.sketch.select', 'cad.sketch.constrain_selection'])
export const ALL_COMMANDS = Object.freeze([...COMMANDS, ...SESSION_COMMANDS])

/** A new, empty sketch. */
export function blankSketch (id = 'Sketch1', part) {
  if (!ID.test(id)) throw new Error('Sketch:BadId: ids hold letters, digits, _, - and :')
  return { schema: 'reda.sketch/1', id, ...(part ? { part } : {}), entities: [], constraints: [] }
}

// ---- reading a document ----------------------------------------------------------------------------------------------------------

/** Point positions of a document, with a drag's preview over them: Map id -> [x, y]. */
export function pointsOf (doc, preview) {
  const P = new Map()
  for (const e of doc.entities) if (e.kind === 'point' && Array.isArray(e.at)) P.set(e.id, preview && preview.has(e.id) ? preview.get(e.id) : e.at)
  return P
}
const ang = (c, p) => Math.atan2(p[1] - c[1], p[0] - c[0])

/** Clamped uniform knots for n poles of degree p, as the engine makes them when a document writes none. */
function uniformKnots (n, p) { const K = []; for (let i = 0; i < n + p + 1; i++) K.push(i <= p ? 0 : i >= n ? 1 : (i - p) / (n - p)); return K }

/** NURBS point at u (de Boor with weights), for drawing only: the engine's own evaluation is the record. */
function deBoor (deg, knots, P, W, u) {
  const n = P.length - 1; let k = deg
  for (let i = deg; i <= n; i++) if (u >= knots[i] && u < knots[i + 1]) { k = i; break }
  if (u >= knots[n + 1]) k = n
  const d = []; for (let j = 0; j <= deg; j++) { const i = k - deg + j, w = W[i]; d.push([P[i][0] * w, P[i][1] * w, w]) }
  for (let r = 1; r <= deg; r++) for (let j = deg; j >= r; j--) { const i = k - deg + j, den = knots[i + deg - r + 1] - knots[i], a = den ? (u - knots[i]) / den : 0; for (let t = 0; t < 3; t++) d[j][t] = (1 - a) * d[j - 1][t] + a * d[j][t] }
  const q = d[deg]; return [q[0] / q[2], q[1] / q[2]]
}

/**
 * What to draw: { points: [{id, at}], curves: [{id, kind, poly: [[x, y], ...], construction}], box } with arcs, circles, ellipses and
 * B-splines turned into polylines of `seg` segments a full turn. The view only strokes polylines.
 */
export function geometryOf (doc, preview, seg = 96) {
  const P = pointsOf(doc, preview && preview.points), R = (preview && preview.r) || new Map(), out = { points: [], curves: [] }
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  const grow = (p) => { if (p[0] < x0) x0 = p[0]; if (p[0] > x1) x1 = p[0]; if (p[1] < y0) y0 = p[1]; if (p[1] > y1) y1 = p[1] }
  for (const [id, at] of P) { out.points.push({ id, at }); grow(at) }
  for (const e of doc.entities) {
    let poly = null
    if (e.kind === 'line') { const a = P.get(e.from), b = P.get(e.to); if (a && b) poly = [a, b] }
    else if (e.kind === 'circle') { const c = P.get(e.center), r = R.has(e.id) ? R.get(e.id) : e.r; if (c && Number.isFinite(r)) { poly = []; for (let i = 0; i <= seg; i++) { const t = (2 * Math.PI * i) / seg; poly.push([c[0] + r * Math.cos(t), c[1] + r * Math.sin(t)]) } } }
    else if (e.kind === 'arc') {
      const c = P.get(e.center), s = P.get(e.start), f = P.get(e.end)
      if (c && s && f) { const r = Math.hypot(s[0] - c[0], s[1] - c[1]), a0 = ang(c, s); let a1 = ang(c, f); while (a1 <= a0) a1 += 2 * Math.PI; const n = Math.max(4, Math.ceil(((a1 - a0) / (2 * Math.PI)) * seg)); poly = []; for (let i = 0; i <= n; i++) { const t = a0 + ((a1 - a0) * i) / n; poly.push([c[0] + r * Math.cos(t), c[1] + r * Math.sin(t)]) } }
    } else if (e.kind === 'ellipse') {
      const c = P.get(e.center), phi = ((e.angle || 0) * Math.PI) / 180
      if (c && Number.isFinite(e.a) && Number.isFinite(e.b)) { poly = []; const cp = Math.cos(phi), sp = Math.sin(phi); for (let i = 0; i <= seg; i++) { const t = (2 * Math.PI * i) / seg, u = e.a * Math.cos(t), v = e.b * Math.sin(t); poly.push([c[0] + u * cp - v * sp, c[1] + u * sp + v * cp]) } }
    } else if (e.kind === 'bspline') {
      // no knots written: the module's clamped uniform default (reda-cad-sketch system.rs uniform_knots); the fashion app's pattern
      // pieces write none, and were not drawn at all before this (lane FA-PATTERN-EDIT, 2026-11-09)
      const Q = (e.poles || []).map((id) => P.get(id)); const deg = e.degree | 0, W = e.weights && e.weights.length ? e.weights : Q.map(() => 1), K = Array.isArray(e.knots) && e.knots.length ? e.knots : uniformKnots(Q.length, deg)
      if (Q.length > deg && deg >= 1 && Q.every(Boolean) && Array.isArray(K) && K.length === Q.length + deg + 1) { poly = []; const u0 = K[deg], u1 = K[Q.length]; for (let i = 0; i <= seg; i++) poly.push(deBoor(deg, K, Q, W, u0 + ((u1 - u0) * i) / seg)) }
    }
    if (poly) { out.curves.push({ id: e.id, kind: e.kind, poly, construction: !!e.construction }); for (const p of poly) grow(p) }
  }
  out.box = Number.isFinite(x0) ? [x0, y0, x1, y1] : [-50, -50, 50, 50]
  return out
}

/** The value a new dimension of `kind` on `of` would have now, from the document's geometry (so adding it moves nothing). */
export function measure (doc, kind, of) {
  const E = new Map(doc.entities.map((e) => [e.id, e])), P = pointsOf(doc), pt = (id) => P.get(id)
  const lineOf = (id) => { const l = E.get(id); return l && l.kind === 'line' ? [pt(l.from), pt(l.to)] : null }
  const radiusOf = (id) => { const c = E.get(id); if (!c) return null; if (c.kind === 'circle') return c.r; if (c.kind === 'arc') { const a = pt(c.center), b = pt(c.start); return a && b ? Math.hypot(b[0] - a[0], b[1] - a[1]) : null } return null }
  if (kind === 'distance') {
    const a = pt(of[0]); if (!a) return null
    const L = lineOf(of[1]); if (L) { const [p, q] = L, ux = q[0] - p[0], uy = q[1] - p[1], n = Math.hypot(ux, uy) || 1; return Math.abs(((a[0] - p[0]) * uy - (a[1] - p[1]) * ux) / n) }
    const b = pt(of[1]); return b ? Math.hypot(b[0] - a[0], b[1] - a[1]) : null
  }
  if (kind === 'h_distance' || kind === 'v_distance') { const a = pt(of[0]), b = pt(of[1]), k = kind === 'h_distance' ? 0 : 1; return a && b ? b[k] - a[k] : null }
  if (kind === 'length') { const L = lineOf(of[0]); return L ? Math.hypot(L[1][0] - L[0][0], L[1][1] - L[0][1]) : null }
  if (kind === 'radius') return radiusOf(of[0])
  if (kind === 'diameter') { const r = radiusOf(of[0]); return r == null ? null : 2 * r }
  if (kind === 'angle') { const A = lineOf(of[0]), B = lineOf(of[1]); if (!A || !B) return null; const u = [A[1][0] - A[0][0], A[1][1] - A[0][1]], w = [B[1][0] - B[0][0], B[1][1] - B[0][1]]; return (Math.atan2(u[0] * w[1] - u[1] * w[0], u[0] * w[0] + u[1] * w[1]) * 180) / Math.PI }
  return null
}

/* [UXP-P7] (2026-11-18, UX-POLISH #99, the CAD walk c5) THE SMART DIMENSION OF TWO PARALLEL LINES IS THEIR DISTANCE. D on the two long sides of a
   rectangle made an angle between them (the sides run opposite ways, so it read 180 degrees, or a small angle for sides drawn nearly parallel), and an
   angle on lines already held parallel by their relations left the sketch unsolvable. Two lines are parallel here when their relations say so (a
   parallel relation between them, or both horizontal, or both vertical) or when they are drawn within half a degree of it; their dimension is then
   the distance from a point of the first to the second, which the solver holds as a point-to-line distance. Two lines at an angle keep the angle. */
function parallelLines (doc, E, a, b) {
  const has = (k, of) => (doc.constraints || []).some((c) => c && c.kind === k && Array.isArray(c.of) && of.every((x) => c.of.includes(x)) && c.of.length === of.length)
  if (has('parallel', [a, b]) || (has('horizontal', [a]) && has('horizontal', [b])) || (has('vertical', [a]) && has('vertical', [b]))) return true
  const P = pointsOf(doc), A = E.get(a), B = E.get(b), p = P.get(A.from), q = P.get(A.to), r = P.get(B.from), s = P.get(B.to)
  if (!p || !q || !r || !s) return false
  const u = [q[0] - p[0], q[1] - p[1]], w = [s[0] - r[0], s[1] - r[1]], n = Math.hypot(...u) * Math.hypot(...w)
  return n > 0 && Math.abs(u[0] * w[1] - u[1] * w[0]) / n < Math.sin(Math.PI / 360)
}

/**
 * The constraints a toolbar button makes from a selection (ids in the order picked). Answers { list: [{kind, of, value?}] } or
 * { error } in words a person reads. `kind` is a relation, or 'dimension' (the smart dimension: a line's length, a circle's diameter,
 * an arc's radius, two points' distance, a point to a line, the angle of two lines, the distance of two parallel lines).
 */
export function constraintsFor (doc, kind, sel) {
  const E = new Map(doc.entities.map((e) => [e.id, e])), ids = sel.filter((id) => E.has(id)), K = (id) => E.get(id).kind
  const pts = ids.filter((i) => K(i) === 'point'), lines = ids.filter((i) => K(i) === 'line'), rounds = ids.filter((i) => K(i) === 'circle' || K(i) === 'arc'), curves = ids.filter((i) => K(i) !== 'point')
  const one = (k, of) => ({ list: [{ kind: k, of }] }), no = (error) => ({ error })
  switch (kind) {
    case 'coincident':
      if (pts.length === 2 && ids.length === 2) return one('coincident', pts)
      if (pts.length === 1 && curves.length === 1 && ids.length === 2) return one('point_on', [pts[0], curves[0]])
      return no('Pick two points, or a point and a curve')
    case 'horizontal': case 'vertical':
      if (lines.length && lines.length === ids.length) return { list: lines.map((l) => ({ kind, of: [l] })) }
      if (pts.length === 2 && ids.length === 2) return one(kind, pts)
      return no('Pick lines, or two points')
    case 'parallel': case 'perpendicular': case 'collinear':
      return lines.length === 2 && ids.length === 2 ? one(kind, lines) : no('Pick two lines')
    case 'equal':
      if (lines.length === 2 && ids.length === 2) return one('equal', lines)
      if (rounds.length === 2 && ids.length === 2) return one('equal', rounds)
      return no('Pick two lines, or two circles or arcs')
    case 'tangent':
      if (ids.length === 2 && rounds.length >= 1 && (lines.length + rounds.length === 2)) return one('tangent', ids)
      return no('Pick a line and a circle or arc, or two circles or arcs')
    case 'concentric':
      return rounds.length === 2 && ids.length === 2 ? one('concentric', rounds) : no('Pick two circles or arcs')
    case 'midpoint':
      return pts.length === 1 && lines.length === 1 && ids.length === 2 ? one('midpoint', [pts[0], lines[0]]) : no('Pick a point and a line')
    case 'fix': {
      const P = new Set(pts); for (const l of lines) { P.add(E.get(l).from); P.add(E.get(l).to) } for (const r of rounds) P.add(E.get(r).center)
      return P.size ? { list: [...P].map((p) => ({ kind: 'fix', of: [p] })) } : no('Pick points to fix')
    }
    case 'dimension': {
      let k = null, of = null
      if (ids.length === 1 && lines.length === 1) { k = 'length'; of = lines }
      else if (ids.length === 1 && rounds.length === 1) { k = K(rounds[0]) === 'circle' ? 'diameter' : 'radius'; of = rounds }
      else if (ids.length === 2 && pts.length === 2) { k = 'distance'; of = pts }
      else if (ids.length === 2 && pts.length === 1 && lines.length === 1) { k = 'distance'; of = [pts[0], lines[0]] }
      else if (ids.length === 2 && lines.length === 2) { if (parallelLines(doc, E, lines[0], lines[1])) { k = 'distance'; of = [E.get(lines[0]).from, lines[1]] } else { k = 'angle'; of = lines } } // [UXP-P7]
      if (!k) return no('Pick a line, a circle or arc, two points, a point and a line, or two lines')
      const v = measure(doc, k, of); if (v == null || !Number.isFinite(v)) return no('That cannot be measured yet')
      return { list: [{ kind: k, of, value: Math.round(v * 1e6) / 1e6 }] }
    }
  }
  return no('No such relation')
}

/** The words of a solve for a status line: "Fully defined", "2 degrees of freedom left", or the conflict's own message. */
export function statusWords (s) {
  if (!s) return 'Not solved yet'
  if (s.status === 'refused') return s.error || 'The solver refused this sketch'
  if (s.status === 'failed') return s.conflicts && s.conflicts.length ? s.conflicts[0].message : 'The constraints cannot all hold'
  if (s.status === 'off') return 'The solver is switched off for this sketch'
  if (!s.dof) return 'Fully defined'
  return s.dof === 1 ? '1 degree of freedom left' : s.dof + ' degrees of freedom left'
}

// ---- the session -------------------------------------------------------------------------------------------------------------------

/**
 * opts: { engine (the facade's engine, or engineOverCore), doc (reda.sketch/1), commit(doc, label) (writes one edit; the app's
 * history records it), say(text, kind) }. Answers the session; await session.ready before the first read of `solved`.
 */
export function createSketchSession (opts = {}) {
  const { engine } = opts
  if (!engine || typeof engine.run !== 'function') throw new Error('Sketch:NoEngine: a session needs the sketch solver')
  let doc = clone(opts.doc || blankSketch()), lastText = JSON.stringify(doc), solved = null, selection = [], preview = null, drag = null, ver = 0
  const subs = new Set(), emit = (what) => { for (const f of subs) { try { f(what) } catch (_) {} } }
  const say = (t, k) => { if (opts.say) { try { opts.say(t, k || 'info') } catch (_) {} } }
  const stats = { frames: 0, held: 0, ms: [] }

  /** One solve of a document: the solved sketch when it solved, and the summary the view and the agent read. */
  async function solveDoc (d) {
    const req = JSON.stringify({ op: 'solve', sketch: d })
    let r
    try { r = JSON.parse(await engine.run(req)) } catch (e) { const f = refusalOf(e); return { refused: true, summary: { status: 'refused', code: f.code, error: f.error } } }
    let rows = []
    try { rows = JSON.parse(await engine.run(JSON.stringify({ op: 'rows', sketch: d }))).rows || [] } catch (_) {}
    const rec = r.record || {}, dg = rec.diagnosis && typeof rec.diagnosis === 'object' ? rec.diagnosis : null
    const summary = {
      status: r.status,
      dof: dg ? dg.dof : undefined,
      entities: dg ? dg.entities : [],
      conflicts: dg ? dg.conflicts.map((c) => ({ members: c.members.map((m) => m.id), kinds: c.members.map((m) => m.kind), minimal: !!c.minimal, message: c.message })) : [],
      redundant: dg ? dg.redundant : [],
      failing: dg ? dg.failing : [],
      rows,
      settings: rec.settings || [],
      iterations: rec.iterations, maxResidual: rec.max_residual, blocks: rec.blocks,
      openParts: rec.open_parts || [], regions: (r.geomnames && r.geomnames.regions) || [],
      engine: rec.engine ? rec.engine + ' ' + (rec.version || '') : undefined
    }
    return { sketch: r.status === 'solved' && r.sketch ? r.sketch : d, summary }
  }
  function take (d, s, label) {
    doc = d; solved = s; lastText = JSON.stringify(d); ver++
    selection = selection.filter((id) => doc.entities.some((e) => e.id === id) || doc.constraints.some((c) => c.id === id))
    if (label && opts.commit) opts.commit(clone(d), label)
    emit('doc')
  }

  /** Several engine commands on a copy, solved once, committed once. fn(cmds) gets the engine's cad.sketch.* table over the copy. */
  // EDITS RUN ONE AT A TIME. Each edit copies the document, waits on the engine and commits; two that overlap (a fast second click, an
  // agent command while a person draws) would both copy the same document and the later commit would drop the earlier edit (seen on
  // the dev page, 2026-11-08: a rectangle, a circle and a line drawn quickly left only the line). The queue keeps the order they came.
  let queue = Promise.resolve()
  function edit (label, fn) { const run = queue.then(() => editNow(label, fn)); queue = run.catch(() => {}); return run }
  async function editNow (label, fn) {
    if (drag && !drag.ending) await api.drag.cancel() // an edit while a person drags ends the drag without writing it
    const cmds = sketchCommands(engine, clone(doc))
    let out
    try { out = await fn(cmds) } catch (e) { const f = refusalOf(e); say(f.error, 'warn'); return { ok: false, code: f.code, error: f.error } }
    const next = cmds['cad.sketch.get']()
    const s = await solveDoc(next)
    if (s.refused) { say(s.summary.error, 'warn'); return { ok: false, code: s.summary.code, error: s.summary.error } }
    const was = solved && solved.status
    take(s.sketch, s.summary, label)
    if (s.summary.status === 'failed') say(statusWords(s.summary), 'warn')
    else if (was === 'failed') say(statusWords(s.summary), 'ok') // the conflict is gone: the status line says so, not the old warning
    return { ok: true, ...(out && typeof out === 'object' && !Array.isArray(out) ? out : {}), status: s.summary.status, dof: s.summary.dof, conflicts: s.summary.conflicts }
  }
  async function adoptNow (d) {
    if (!d || typeof d !== 'object') return { ok: false, code: 'Sketch:BadRequest', error: 'adopt takes a reda.sketch/1 document' }
    const t = JSON.stringify(d); if (t === lastText) return { ok: true, same: true }
    if (drag) { drag = null; preview = null }
    const s = await solveDoc(d)
    doc = clone(d); lastText = t; solved = s.summary; ver++
    selection = selection.filter((id) => doc.entities.some((e) => e.id === id) || doc.constraints.some((c) => c.id === id))
    emit('doc'); return { ok: true }
  }
  const needIds = (ids) => Array.isArray(ids) && ids.length > 0 && ids.length <= 10000 && ids.every((x) => typeof x === 'string' && ID.test(x))

  const api = {
    get doc () { return doc },
    get solved () { return solved },
    get selection () { return selection.slice() },
    get preview () { return preview },
    get version () { return ver },
    get stats () { const m = stats.ms.slice().sort((a, b) => a - b); return { frames: stats.frames, held: stats.held, p50: m.length ? m[Math.floor(m.length * 0.5)] : null, p95: m.length ? m[Math.min(m.length - 1, Math.floor(m.length * 0.95))] : null } },
    module: engine.module || null,
    ready: null,
    subscribe (f) { subs.add(f); return () => subs.delete(f) },

    /** The document changed under the session (undo, redo, a collaborator): take it, write nothing. */
    adopt (d) { const run = queue.then(() => adoptNow(d)); queue = run.catch(() => {}); return run },

    select (ids, how = 'set') {
      const L = (Array.isArray(ids) ? ids : []).filter((x) => typeof x === 'string' && ID.test(x)).slice(0, 10000)
      if (how === 'keep') return selection.slice()
      if (how === 'add') { for (const id of L) if (!selection.includes(id)) selection.push(id) }
      else if (how === 'toggle') { for (const id of L) { const i = selection.indexOf(id); if (i >= 0) selection.splice(i, 1); else selection.push(id) } }
      else selection = L
      emit('selection'); return selection.slice()
    },

    edit,

    /**
     * One command by name, the agent's door and the toolbar's alike. The engine's cad.sketch.* verbs, plus the session's:
     *   cad.sketch.rect {from: [x, y], to: [x, y], origin}   four points, four lines, two horizontal and two vertical, one edit; origin: true fixes a corner on 0, 0
     *   cad.sketch.construction {ids: [...], on: true|false}  draw entities as construction (not part of a profile)
     *   cad.sketch.select {ids: [...], how: set|add|toggle}   the selection the toolbar's relations read
     *   cad.sketch.constrain_selection {kind}                 the relation or the smart dimension of the selection
     */
    async run (name, args = {}) {
      if (typeof name !== 'string' || !ALL_COMMANDS.includes(name)) return { ok: false, code: 'Sketch:BadCommand', error: 'No sketch command ' + String(name).slice(0, 60) }
      if (args === null || typeof args !== 'object' || Array.isArray(args)) return { ok: false, code: 'Sketch:Malformed', error: 'The arguments are an object' }
      if (name === 'cad.sketch.get') return { ok: true, sketch: clone(doc) }
      if (name === 'cad.sketch.diagnose') { const s = solved || (await solveDoc(doc)).summary; return { ok: true, status: s.status, dof: s.dof, entities: s.entities, conflicts: s.conflicts, redundant: s.redundant, failing: s.failing, words: statusWords(s) } }
      if (name === 'cad.sketch.rows') { const s = solved || (await solveDoc(doc)).summary; return { ok: true, rows: s.rows, settings: s.settings } }
      if (name === 'cad.sketch.names') { try { const r = JSON.parse(await engine.run(JSON.stringify({ op: 'solve', sketch: doc }))); return { ok: true, names: r.geomnames || null } } catch (e) { return { ok: false, ...refusalOf(e) } } }
      if (name === 'cad.sketch.select') return { ok: true, selection: api.select(args.ids, args.how) }
      if (name === 'cad.sketch.new') return edit('New sketch', (c) => c[name](args))
      if (name === 'cad.sketch.load') return edit('Load sketch', (c) => c[name](args))
      if (name === 'cad.sketch.solve') return edit('Solve', async () => ({}))
      if (name === 'cad.sketch.add') return edit('Add ' + String(args.kind || ''), (c) => c[name](args))
      if (name === 'cad.sketch.constrain') return edit((args.value !== undefined ? 'Dimension ' : 'Relation ') + String(args.kind || ''), (c) => c[name](args))
      if (name === 'cad.sketch.set') return edit('Set ' + String(args.id || '').slice(0, 40), (c) => c[name](args))
      if (name === 'cad.sketch.remove') { const ids = Array.isArray(args.ids) ? args.ids : [args.id]; if (!needIds(ids)) return { ok: false, code: 'Sketch:Malformed', error: 'remove names an id, or ids' }; return edit('Remove ' + ids.slice(0, 3).join(', '), async (c) => { const removed = []; for (const id of ids) { const have = c['cad.sketch.get'](); if (have.entities.some((e) => e.id === id) || have.constraints.some((k) => k.id === id)) removed.push(...(await c[name]({ id })).removed) } return { removed } }) }
      if (name === 'cad.sketch.drag') return edit('Drag ' + String(args.point || '').slice(0, 40), (c) => c[name](args))
      if (name === 'cad.sketch.rect') {
        const ok2 = (p) => Array.isArray(p) && p.length === 2 && p.every((v) => Number.isFinite(v) && Math.abs(v) <= 1e12)
        if (!ok2(args.from) || !ok2(args.to)) return { ok: false, code: 'Sketch:BadValue', error: 'a rectangle takes from: [x, y] and to: [x, y]' }
        const [ax, ay] = args.from, [bx, by] = args.to; if (Math.abs(ax - bx) < 1e-9 || Math.abs(ay - by) < 1e-9) return { ok: false, code: 'Sketch:BadValue', error: 'a rectangle has width and height' }
        return edit('Rectangle', async (c) => {
          const P = []; for (const at of [[ax, ay], [bx, ay], [bx, by], [ax, by]]) P.push(c['cad.sketch.add']({ kind: 'point', at }).id)
          const L = []; for (let i = 0; i < 4; i++) L.push(c['cad.sketch.add']({ kind: 'line', from: P[i], to: P[(i + 1) % 4] }).id)
          c['cad.sketch.constrain']({ kind: 'horizontal', of: [L[0]] }); c['cad.sketch.constrain']({ kind: 'vertical', of: [L[1]] }); c['cad.sketch.constrain']({ kind: 'horizontal', of: [L[2]] }); c['cad.sketch.constrain']({ kind: 'vertical', of: [L[3]] })
          // [MECHUX-FIX-13] (2026-11-11, review MECH-UX finding 13) origin: true, as the editor's Rectangle tool sends it: a corner put on the sketch's
          // origin is fixed there in the same edit, the way a CAD tool makes it coincident with the origin
          if (args.origin === true) { const k = [[ax, ay], [bx, ay], [bx, by], [ax, by]].findIndex((q) => Math.abs(q[0]) < 1e-9 && Math.abs(q[1]) < 1e-9); if (k >= 0) c['cad.sketch.constrain']({ kind: 'fix', of: [P[k]] }) }
          return { points: P, lines: L }
        })
      }
      if (name === 'cad.sketch.construction') {
        if (!needIds(args.ids)) return { ok: false, code: 'Sketch:Malformed', error: 'construction takes ids' }
        const on = args.on !== false
        return edit(on ? 'Construction' : 'Not construction', async (c) => { const d = c['cad.sketch.get'](); const hit = []; for (const e of d.entities) if (args.ids.includes(e.id) && e.kind !== 'point') { if (on) e.construction = true; else delete e.construction; hit.push(e.id) } if (!hit.length) throw new Error('Sketch:UnknownEntity: none of those is a curve of this sketch'); await c['cad.sketch.load']({ sketch: d }); return { ids: hit, on } })
      }
      if (name === 'cad.sketch.constrain_selection') {
        const plan = constraintsFor(doc, String(args.kind || ''), selection)
        if (plan.error) return { ok: false, code: 'Sketch:Selection', error: plan.error }
        return edit((args.kind === 'dimension' ? 'Dimension' : 'Relation ' + args.kind), async (c) => { const ids = []; for (const k of plan.list) ids.push(c['cad.sketch.constrain'](k).id); return { ids } })
      }
      return { ok: false, code: 'Sketch:BadCommand', error: 'No sketch command ' + name }
    },

    /** Frame-rate drag of one point through the engine's drag session. */
    drag: {
      get active () { return drag ? { point: drag.id, frames: drag.frames } : null },
      async begin (pointId) {
        const e = doc.entities.find((x) => x.id === pointId)
        if (!e || e.kind !== 'point') return { ok: false, code: 'Sketch:UnknownEntity', error: 'Drag takes a point' }
        let o; try { o = await engine.open(JSON.stringify({ op: 'solve', sketch: doc })) } catch (err) { const f = refusalOf(err); say(f.error, 'warn'); return { ok: false, ...f } }
        const i = o.points.indexOf(pointId); if (i < 0) return { ok: false, code: 'Sketch:UnknownEntity', error: 'Drag takes a point' }
        drag = { id: pointId, i, ids: o.points, want: null, busy: null, frames: 0, moved: false, held: true }
        return { ok: true, converged: o.converged }
      },
      /** The pointer is at (x, y): coalesced, at most one frame in flight. Answers when this position (or a later one) is drawn. */
      to (x, y) {
        if (!drag || !Number.isFinite(x) || !Number.isFinite(y)) return Promise.resolve({ ok: false })
        drag.want = [x, y]
        if (!drag.busy) {
          const d = drag
          d.busy = (async () => {
            while (d.want && drag === d) {
              const [px, py] = d.want; d.want = null
              const t0 = (typeof performance !== 'undefined' ? performance : Date).now()
              let r; try { r = await engine.drag(d.i, px, py) } catch (err) { say(refusalOf(err).error, 'warn'); break }
              const ms = (typeof performance !== 'undefined' ? performance : Date).now() - t0
              stats.frames++; stats.ms.push(ms); if (stats.ms.length > 2000) stats.ms.shift(); if (r.held) stats.held++
              if (drag !== d) break
              d.frames++; d.moved = true; d.held = r.held
              const pts = new Map(); for (let k = 0; k < d.ids.length; k++) pts.set(d.ids[k], [r.xy[2 * k], r.xy[2 * k + 1]])
              preview = { points: pts, held: r.held }; emit('preview')
            }
            d.busy = null
          })()
        }
        return drag.busy.then(() => ({ ok: true }))
      },
      /** The drag ends: the session's solved sketch is one edit. */
      /** The drag ends: the session's solved sketch is one edit. It takes its place in the edit queue at once, so an edit asked
       * for right after the pointer is released (the next click, an agent's command) waits for this one instead of cancelling it. */
      end () {
        const d = drag; if (!d) return Promise.resolve({ ok: true, edit: false })
        d.ending = true
        const run = queue.then(async () => {
          if (d.busy) await d.busy
          if (drag === d) drag = null
          if (!d.moved) { preview = null; emit('preview'); return { ok: true, edit: false } }
          let text = null; try { text = await engine.sketch() } catch (_) {}
          preview = null
          if (!text) { emit('preview'); return { ok: false, code: 'Sketch:NoSession', error: 'The drag session closed' } }
          const s = await solveDoc(JSON.parse(text))
          take(s.sketch, s.summary, 'Drag ' + d.id)
          return { ok: true, edit: true, frames: d.frames, held: d.held }
        })
        queue = run.catch(() => {}); return run
      },
      async cancel () { const d = drag; drag = null; if (d && d.busy) { try { await d.busy } catch (_) {} } preview = null; emit('preview'); return { ok: true, edit: false } }
    },

    /** A circle's or arc's radius by pointer: each position is a full solve of the copy with that radius held; the end is one edit. */
    radius: {
      active: null,
      begin (id) { const e = doc.entities.find((x) => x.id === id); if (!e || e.kind !== 'circle') return { ok: false, code: 'Sketch:UnknownEntity', error: 'Radius drag takes a circle' }; api.radius.active = { id, want: null, busy: null, last: null }; return { ok: true } },
      to (r) {
        const a = api.radius.active; if (!a || !(r > 0) || !Number.isFinite(r)) return Promise.resolve({ ok: false })
        a.want = r
        if (!a.busy) a.busy = (async () => { while (a.want != null && api.radius.active === a) { const rr = a.want; a.want = null; const d = clone(doc); d.entities.find((x) => x.id === a.id).r = rr; const s = await solveDoc(d); if (s.summary.status === 'solved') { a.last = s; const P = new Map(); for (const e of s.sketch.entities) if (e.kind === 'point') P.set(e.id, e.at); const R = new Map(); for (const e of s.sketch.entities) if (e.kind === 'circle') R.set(e.id, e.r); preview = { points: P, r: R, held: true }; emit('preview') } } a.busy = null })()
        return a.busy.then(() => ({ ok: true }))
      },
      async end () { const a = api.radius.active; api.radius.active = null; if (!a) return { ok: true, edit: false }; if (a.busy) await a.busy; preview = null; if (!a.last) { emit('preview'); return { ok: true, edit: false } } take(a.last.sketch, a.last.summary, 'Radius ' + a.id); return { ok: true, edit: true } },
      cancel () { api.radius.active = null; preview = null; emit('preview') }
    }
  }
  api.ready = solveDoc(doc).then((s) => { if (JSON.stringify(doc) === lastText) { solved = s.summary; emit('doc') } return s.summary })
  return api
}
