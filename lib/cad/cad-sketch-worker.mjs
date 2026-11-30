// cad-sketch-worker.mjs: the sketch solver in a Worker (lane CAD-SKETCH). The page never blocks on a solve; the
// Worker owns one module instance and one drag session.
//
// Messages in: {id, op: 'init', url, sha256} | {id, op: 'run', request} | {id, op: 'open', request}
//              | {id, op: 'drag', i, x, y} | {id, op: 'sketch'}
// Messages out: {id, ok: true, value} | {id, ok: false, error}; a drag answers with a transferred Float64Array.
// The module is fetched from `url` and checked against `sha256` before it is instantiated (no pin, no module).
import { instantiateCore } from './cad-sketch-core.mjs'

let core = null

self.onmessage = async (ev) => {
  const m = ev.data || {}
  const reply = (ok, value, transfer) => self.postMessage(ok ? { id: m.id, ok, value } : { id: m.id, ok, error: value }, transfer || [])
  try {
    if (m.op === 'init') {
      if (typeof m.url !== 'string' || typeof m.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(m.sha256)) throw new Error('CadSketch:BadInit: init names the module url and its SHA-256')
      const res = await fetch(m.url)
      if (!res.ok) throw new Error('CadSketch:ModuleLoad: ' + res.status)
      core = await instantiateCore(new Uint8Array(await res.arrayBuffer()), { sha256: m.sha256 })
      return reply(true, { abi: 1 })
    }
    if (!core) throw new Error('CadSketch:NotReady: init first')
    if (m.op === 'run') {
      if (typeof m.request !== 'string') throw new Error('CadSketch:BadRequest: the request is JSON text')
      const r = core.run(m.request)
      return r.ok ? reply(true, r.text) : reply(false, r.text)
    }
    if (m.op === 'open') {
      if (typeof m.request !== 'string') throw new Error('CadSketch:BadRequest: the request is JSON text')
      const r = core.open(m.request)
      return r.ok ? reply(true, { points: r.points, converged: r.converged }) : reply(false, r.text)
    }
    if (m.op === 'drag') {
      if (!Number.isInteger(m.i) || m.i < 0 || !Number.isFinite(m.x) || !Number.isFinite(m.y)) throw new Error('CadSketch:BadDrag: i is a point index, x and y finite')
      const r = core.drag(m.i, m.x, m.y)
      if (!r.xy) throw new Error('CadSketch:NoSession: open a sketch before dragging')
      const xy = new Float64Array(r.xy)
      return reply(true, { held: r.ok, xy }, [xy.buffer])
    }
    if (m.op === 'sketch') return reply(true, core.sessionSketch())
    throw new Error('CadSketch:BadOp: ' + String(m.op).slice(0, 40))
  } catch (e) {
    reply(false, String((e && e.message) || e))
  }
}
