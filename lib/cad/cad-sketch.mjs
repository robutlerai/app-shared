// cad-sketch.mjs: the page side of the sketch solver (lane CAD-SKETCH). Starts the Worker, pins the module by
// SHA-256, and gives promises; plus `commands`, the cad.sketch.* agent command vocabulary every app that loads the
// CAD core exposes (plan 7: "the core defines the command vocabulary").
//
//   const eng = await openSketchEngine({ workerUrl, wasmUrl, sha256 })
//   await eng.run(requestText) -> result text      eng.open(requestText) / eng.drag(i, x, y) / eng.sketch()
//   const cmds = sketchCommands(eng)               cmds['cad.sketch.add']({ kind: 'point', at: [0, 0] }) ...
//
// Nothing here decides geometry: every solve, refusal and diagnosis is the module's. The commands only edit the
// reda.sketch/1 document and hand it over; their arguments are hostile input (an agent or an app can send anything),
// so each is checked for shape and size before it touches the document, and the engine refuses the rest by name.

export async function openSketchEngine ({ workerUrl, wasmUrl, sha256 }) {
  const worker = new Worker(workerUrl, { type: 'module' })
  let seq = 0
  const waiting = new Map()
  worker.onmessage = (ev) => {
    const m = ev.data, w = waiting.get(m.id)
    if (!w) return
    waiting.delete(m.id)
    if (m.ok) w.resolve(m.value)
    else w.reject(new Error(m.error))
  }
  const call = (msg) => new Promise((resolve, reject) => { const id = ++seq; waiting.set(id, { resolve, reject }); worker.postMessage({ id, ...msg }) })
  await call({ op: 'init', url: wasmUrl, sha256 })
  return {
    run: (request) => call({ op: 'run', request }),
    open: (request) => call({ op: 'open', request }),
    drag: (i, x, y) => call({ op: 'drag', i, x, y }),
    sketch: () => call({ op: 'sketch' }),
    close: () => worker.terminate(),
  }
}

const ID = /^[A-Za-z0-9_:-]{1,128}$/
const KINDS = new Set(['point', 'line', 'circle', 'arc', 'ellipse', 'bspline'])
const MAX_ENTITIES = 200000
const fail = (code, msg) => { const e = new Error(`${code}: ${msg}`); e.code = code; throw e }
const isNum = (x) => typeof x === 'number' && Number.isFinite(x) && Math.abs(x) <= 1e12
const isPair = (x) => Array.isArray(x) && x.length === 2 && isNum(x[0]) && isNum(x[1])

// The command vocabulary over one document. `engine.run(text)` is any of: the Worker facade above, or the core in
// node (`{ run: async (t) => { const r = core.run(t); if (!r.ok) throw new Error(r.text); return r.text } }`).
export function sketchCommands (engine, initial) {
  let doc = initial || { schema: 'reda.sketch/1', id: 'Sketch1', entities: [], constraints: [] }
  const used = () => new Set([...doc.entities.map((e) => e.id), ...doc.constraints.map((c) => c.id)])
  const fresh = (prefix) => { const u = used(); let n = 1; while (u.has(prefix + n)) n++; return prefix + n }
  const ask = async (op, extra = {}) => JSON.parse(await engine.run(JSON.stringify({ op, sketch: doc, ...extra })))
  const summary = (r) => {
    const d = r.record && typeof r.record.diagnosis === 'object' ? r.record.diagnosis : null
    return {
      status: r.status,
      dof: d ? d.dof : undefined,
      conflicts: d ? d.conflicts.map((c) => ({ members: c.members.map((m) => m.id), message: c.message })) : undefined,
      redundant: d ? d.redundant : undefined,
      must_hold: r.record ? r.record.must_hold : undefined,
    }
  }
  return {
    'cad.sketch.new': ({ id = 'Sketch1', part } = {}) => {
      if (!ID.test(id) || (part !== undefined && !ID.test(part))) fail('Sketch:BadId', 'ids hold letters, digits, _, - and :')
      doc = { schema: 'reda.sketch/1', id, ...(part ? { part } : {}), entities: [], constraints: [] }
      return { id }
    },
    'cad.sketch.load': async ({ sketch } = {}) => {
      if (!sketch || typeof sketch !== 'object') fail('Sketch:BadRequest', 'load takes a reda.sketch/1 document')
      const prev = doc
      doc = sketch
      try { await ask('rows') } catch (e) { doc = prev; throw e }
      return { id: doc.id, entities: doc.entities.length, constraints: doc.constraints.length }
    },
    'cad.sketch.get': () => JSON.parse(JSON.stringify(doc)),
    'cad.sketch.add': (args = {}) => {
      const { kind } = args
      if (!KINDS.has(kind)) fail('Sketch:BadKind', 'kind is point, line, circle, arc, ellipse or bspline')
      if (doc.entities.length >= MAX_ENTITIES) fail('Sketch:TooMany', 'the sketch is full')
      const keys = { point: ['at'], line: ['from', 'to'], circle: ['center', 'r'], arc: ['center', 'start', 'end'], ellipse: ['center', 'a', 'b', 'angle'], bspline: ['poles', 'degree', 'knots', 'weights'] }[kind]
      const e = { id: args.id ?? fresh({ point: 'P', line: 'L', circle: 'C', arc: 'A', ellipse: 'E', bspline: 'B' }[kind]), kind }
      if (!ID.test(e.id) || used().has(e.id)) fail('Sketch:BadId', `${String(e.id).slice(0, 40)} is not a free id`)
      for (const k of keys) if (args[k] !== undefined) e[k] = args[k]
      if (kind === 'point' && !isPair(e.at)) fail('Sketch:BadValue', 'a point is at [x, y]')
      if (args.construction === true) e.construction = true
      doc.entities.push(e)
      return { id: e.id }
    },
    'cad.sketch.constrain': (args = {}) => {
      const { kind, of } = args
      if (typeof kind !== 'string' || !Array.isArray(of) || of.length < 1 || of.length > 4 || !of.every((x) => typeof x === 'string' && ID.test(x))) fail('Sketch:Malformed', 'constrain takes kind and of: [entity ids]')
      const dim = args.value !== undefined
      if (dim && !isNum(args.value)) fail('Sketch:BadValue', 'value is a finite number')
      const c = { id: args.id ?? fresh(kind === 'fix' ? 'F' : dim ? 'D' : 'K'), kind, of }
      if (!ID.test(c.id) || used().has(c.id)) fail('Sketch:BadId', 'not a free id')
      if (dim) c.value = args.value
      if (args.op !== undefined) { if (!['=', '>=', '<='].includes(args.op)) fail('Sketch:Malformed', 'op is =, >= or <='); c.op = args.op }
      if (args.at !== undefined) { if (!isPair(args.at)) fail('Sketch:BadValue', 'at is [x, y]'); c.at = args.at }
      if (args.end !== undefined) { if (!['start', 'end'].includes(args.end)) fail('Sketch:Malformed', 'end is start or end'); c.end = args.end }
      if (typeof args.reason === 'string') c.reason = args.reason.slice(0, 512)
      doc.constraints.push(c)
      return { id: c.id }
    },
    'cad.sketch.set': ({ id, value } = {}) => {
      const c = doc.constraints.find((k) => k.id === id)
      if (!c || c.value === undefined) fail('Sketch:UnknownEntity', 'set names a dimension')
      if (!isNum(value)) fail('Sketch:BadValue', 'value is a finite number')
      c.value = value
      return { id, value }
    },
    'cad.sketch.remove': ({ id } = {}) => {
      if (typeof id !== 'string') fail('Sketch:Malformed', 'remove names an id')
      const ci = doc.constraints.findIndex((k) => k.id === id)
      if (ci >= 0) { doc.constraints.splice(ci, 1); return { removed: [id] } }
      if (!doc.entities.some((e) => e.id === id)) fail('Sketch:UnknownEntity', `no entity is called ${id.slice(0, 40)}`)
      const refs = (e) => [e.from, e.to, e.center, e.start, e.end, ...(e.poles || [])]
      const gone = new Set([id])
      let grew = true
      while (grew) { grew = false; for (const e of doc.entities) if (!gone.has(e.id) && refs(e).some((r) => gone.has(r))) { gone.add(e.id); grew = true } }
      const cons = doc.constraints.filter((c) => c.of.some((o) => gone.has(o))).map((c) => c.id)
      doc.entities = doc.entities.filter((e) => !gone.has(e.id))
      doc.constraints = doc.constraints.filter((c) => !cons.includes(c.id))
      return { removed: [...gone, ...cons] }
    },
    'cad.sketch.solve': async () => { const r = await ask('solve'); if (r.sketch) doc = r.sketch; return summary(r) },
    'cad.sketch.diagnose': async () => { const r = await ask('solve'); return r.record ? r.record.diagnosis : r },
    'cad.sketch.drag': async ({ point, to } = {}) => {
      if (typeof point !== 'string' || !isPair(to)) fail('Sketch:BadDrag', 'drag takes point and to: [x, y]')
      const r = await ask('drag', { drag: { point, to } })
      if (r.status === 'solved') doc = r.sketch
      return { status: r.status, held_at_target: r.record && r.record.drag ? r.record.drag.held_at_target : false }
    },
    'cad.sketch.rows': async () => (await ask('rows')).rows,
    'cad.sketch.names': async () => (await ask('solve')).geomnames,
  }
}

export const COMMANDS = ['cad.sketch.new', 'cad.sketch.load', 'cad.sketch.get', 'cad.sketch.add', 'cad.sketch.constrain', 'cad.sketch.set', 'cad.sketch.remove', 'cad.sketch.solve', 'cad.sketch.diagnose', 'cad.sketch.drag', 'cad.sketch.rows', 'cad.sketch.names']
