// soft-worker.mjs: the reda-soft CPU module in a browser Worker (lane SOFT-CPU, 2026-11-08). The Worker side of the module
// interface (INTERFACE.md section 4): the verbs load, step, state and record over the C ABI of src/abi.rs, plus run and case
// (one call each, the same bytes the native tool prints). The WebGPU module (lane SOFT-GPU) answers the same verbs with the
// same message shapes, so a viewer swaps one Worker for the other without other changes; only this CPU module certifies.
//
// Messages in: { id, verb, ... }
//   { verb: 'init', wasm }                 wasm: a URL string, an ArrayBuffer or a compiled WebAssembly.Module
//   { verb: 'load', scene, rows? }         scene and rows: JSON text or objects -> { frames, particles }
//   { verb: 'step', frames }               -> { frame }
//   { verb: 'state' }                      -> { x: Float64Array, v: Float64Array } (3 per particle, transferred)
//   { verb: 'record' }                     -> { record } (the reda.soft.record/1 text, canonical)
//   { verb: 'run', scene, rows? }          -> { record }
//   { verb: 'case', case }                 -> { verdict } (the reda.soft.verdict/1 text, canonical)
// Messages out: { id, ok: true, ...result } or { id, ok: false, code, message }. A refusal keeps the module's `code: message`
// (Soft:BadScene, Soft:NoGpuAdapter, ...); nothing is retried or swapped quietly.
//
// It also runs outside a Worker: `createSoftModule(bytesOrModule)` returns the same verbs as plain functions (the gate and the
// tests use that form under node).

const enc = new TextEncoder()
const dec = new TextDecoder()
const STATUS = { 3: 'Soft:NullInput', 4: 'Soft:BadPointer', 6: 'Soft:NotLoaded' }

export async function createSoftModule(src) {
  let mod
  if (src instanceof WebAssembly.Module) mod = src
  else if (typeof src === 'string') mod = await WebAssembly.compile(await (await fetch(src)).arrayBuffer())
  else mod = await WebAssembly.compile(src)
  const X = (await WebAssembly.instantiate(mod, {})).exports
  if (X.reda_soft_abi_version() !== 1) throw new Error(`Soft:AbiVersion: the module speaks ABI ${X.reda_soft_abi_version()}, this Worker speaks 1`)
  const put = (bytes) => {
    const p = X.reda_soft_alloc(bytes.length)
    if (!p) throw Object.assign(new Error('the module could not allocate the input'), { code: 'Soft:TooLarge' })
    new Uint8Array(X.memory.buffer, p, bytes.length).set(bytes)
    return p
  }
  const result = () => new Uint8Array(X.memory.buffer, X.reda_soft_result_ptr(), X.reda_soft_result_len()).slice()
  const fail = (st) => {
    if (st === 5) {
      const t = dec.decode(result()), k = t.indexOf(': ')
      throw Object.assign(new Error(k > 0 ? t.slice(k + 2) : t), { code: k > 0 ? t.slice(0, k) : 'Soft:Refused' })
    }
    throw Object.assign(new Error(`status ${st}`), { code: STATUS[st] || 'Soft:Status' })
  }
  const text = (v) => enc.encode(typeof v === 'string' ? v : JSON.stringify(v))
  const two = (fn, a, b) => {
    const ab = text(a), bb = b == null ? null : text(b)
    const p = put(ab), q = bb ? put(bb) : 0
    try {
      return fn(p, ab.length, q, bb ? bb.length : 0)
    } finally {
      X.reda_soft_free(p, ab.length)
      if (bb) X.reda_soft_free(q, bb.length)
    }
  }
  const json = (st) => (st === 0 ? JSON.parse(dec.decode(result())) : fail(st))
  const f64 = (which) => {
    const st = X.reda_soft_state(which)
    if (st !== 0) fail(st)
    const b = result()
    return new Float64Array(b.buffer, b.byteOffset, b.byteLength / 8)
  }
  return {
    load: (scene, rows) => json(two(X.reda_soft_load, scene, rows)),
    step: (frames) => json(X.reda_soft_step(frames >>> 0)),
    // Added by lane FA-SIM (2026-11-09), additive: the loaded scene's collider `ci` signed distance grid (the WebGPU module
    // samples the same grid): { dims: [nx, ny, nz], lo: [x, y, z], h, band, values: Float32Array } or null when not a grid.
    grid: (ci) => {
      if (typeof X.reda_soft_grid !== 'function') throw Object.assign(new Error('this module build has no grid export'), { code: 'Soft:OldModule' })
      const st = X.reda_soft_grid(ci >>> 0)
      if (st === 4) return null
      if (st !== 0) fail(st)
      const b = result(), dv = new DataView(b.buffer, b.byteOffset, b.byteLength)
      const dims = [dv.getUint32(0, true), dv.getUint32(4, true), dv.getUint32(8, true)]
      const lo = [dv.getFloat32(12, true), dv.getFloat32(16, true), dv.getFloat32(20, true)]
      return { dims, lo, h: dv.getFloat32(24, true), band: dv.getFloat32(28, true), values: new Float32Array(b.buffer.slice(b.byteOffset + 32, b.byteOffset + b.byteLength)) }
    },
    // Added by lane CLOTH-CONTACT (2026-11-09), additive: the nearest mesh vertex of every cell of collider `ci`'s grid (Uint32Array,
    // 0xffffffff beyond the band), for the WebGPU module's per-vertex growth; null when not a grid.
    gridNearest: (ci) => {
      if (typeof X.reda_soft_grid_nearest !== 'function') throw Object.assign(new Error('this module build has no grid nearest-vertex export'), { code: 'Soft:OldModule' })
      const st = X.reda_soft_grid_nearest(ci >>> 0)
      if (st === 4) return null
      if (st !== 0) fail(st)
      const b = result()
      return new Uint32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength))
    },
    state: () => ({ x: f64(0), v: f64(1) }),
    record: () => {
      const st = X.reda_soft_record()
      return st === 0 ? dec.decode(result()) : fail(st)
    },
    run: (scene, rows) => {
      const st = two(X.reda_soft_run, scene, rows)
      return st === 0 ? dec.decode(result()) : fail(st)
    },
    case: (c) => {
      const b = text(c), p = put(b)
      try {
        const st = X.reda_soft_case(p, b.length)
        return st === 0 ? dec.decode(result()) : fail(st)
      } finally {
        X.reda_soft_free(p, b.length)
      }
    },
    // Added by lane SOFT-GPU (2026-11-08), additive: the verbs another module loads and certifies through.
    // caseScene(case) -> {scene, rows}; resolve(scene, rows?) -> {scene, coverage, refusals, colours, colour, ...};
    // check(scene, rows?, {x, v}) -> {certified, refusal, measures} (x, v: plain arrays or Float64Arrays).
    caseScene: (c) => {
      const b = text(c), p = put(b)
      try {
        return json(X.reda_soft_case_scene(p, b.length))
      } finally {
        X.reda_soft_free(p, b.length)
      }
    },
    resolve: (scene, rows) => json(two(X.reda_soft_resolve, scene, rows)),
    check: (scene, rows, state) => {
      const sb = text(scene), rb = rows == null ? null : text(rows)
      const xb = enc.encode(JSON.stringify({ x: Array.from(state.x), v: Array.from(state.v) }))
      const p = put(sb), q = rb ? put(rb) : 0, r = put(xb)
      try {
        return json(X.reda_soft_check(p, sb.length, q, rb ? rb.length : 0, r, xb.length))
      } finally {
        X.reda_soft_free(p, sb.length)
        if (rb) X.reda_soft_free(q, rb.length)
        X.reda_soft_free(r, xb.length)
      }
    },
    // Added by lane FA-DRAPE (2026-11-09), additive: the garment stages. garment(case, 'sew') -> {scene, pairs, rule};
    // garment(case, 'drape', {x}) -> {scene, weld, rule}; garment(case, 'certify', {sewn, x, v, frames}) -> {certificate, body,
    // fields, checks}. The case is text or an object; the state's arrays plain or Float64Arrays.
    garment: (c, stage, state) => {
      const cb = text(c), sb = enc.encode(stage)
      const xb = state == null ? null : enc.encode(JSON.stringify(Object.fromEntries(Object.entries(state).map(([k, v]) => [k, ArrayBuffer.isView(v) ? Array.from(v) : v]))))
      const p = put(cb), q = put(sb), r = xb ? put(xb) : 0
      try {
        return json(X.reda_soft_garment(p, cb.length, q, sb.length, r, xb ? xb.length : 0))
      } finally {
        X.reda_soft_free(p, cb.length)
        X.reda_soft_free(q, sb.length)
        if (xb) X.reda_soft_free(r, xb.length)
      }
    },
  }
}

// The Worker wiring: only when this file is the Worker's OWN script. FA-DEMO (2026-11-10, the owner's Mac on real WebGPU):
// soft-gpu.mjs imports this file inside ITS Worker for the CPU module, and this handler then replaced the GPU one, so every call
// after init answered Soft:NotLoaded. A module imported into another Worker's scope is not that Worker's script: the decision
// compares this file's URL with the Worker's (query strings such as ?v= aside).
export function ownsWorker (importUrl, locationHref) {
  try { return new URL(importUrl).pathname === new URL(locationHref).pathname } catch { return false }
}
const isWorker = typeof self !== 'undefined' && typeof WorkerGlobalScope !== 'undefined' && self instanceof WorkerGlobalScope
if (isWorker && ownsWorker(import.meta.url, self.location.href)) {
  let m = null
  self.onmessage = async (ev) => {
    const { id, verb } = ev.data || {}
    const reply = (o, transfer) => self.postMessage(Object.assign({ id, ok: true }, o), transfer || [])
    try {
      if (verb === 'init') {
        m = await createSoftModule(ev.data.wasm)
        return reply({ module: 'reda-soft-cpu' })
      }
      if (!m) throw Object.assign(new Error('init the Worker with the module first'), { code: 'Soft:NotLoaded' })
      switch (verb) {
        case 'load': return reply(m.load(ev.data.scene, ev.data.rows))
        case 'step': return reply(m.step(ev.data.frames))
        case 'state': { const s = m.state(); return reply(s, [s.x.buffer, s.v.buffer]) }
        case 'record': return reply({ record: m.record() })
        case 'run': return reply({ record: m.run(ev.data.scene, ev.data.rows) })
        case 'case': return reply({ verdict: m.case(ev.data.case) })
        case 'caseScene': return reply(m.caseScene(ev.data.case))
        case 'resolve': return reply(m.resolve(ev.data.scene, ev.data.rows))
        case 'check': return reply(m.check(ev.data.scene, ev.data.rows, ev.data.state))
        case 'garment': return reply(m.garment(ev.data.case, ev.data.stage, ev.data.state))
        default: throw Object.assign(new Error(`no verb ${verb}`), { code: 'Soft:BadVerb' })
      }
    } catch (e) {
      self.postMessage({ id, ok: false, code: e.code || 'Soft:Internal', message: String(e.message || e) })
    }
  }
}
