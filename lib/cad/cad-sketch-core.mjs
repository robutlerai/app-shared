// cad-sketch-core.mjs: the sketch solver module behind a small API, the same in a browser Worker and in node
// (lane CAD-SKETCH). No engine logic here: every decision is the wasm module's (reda-cad-sketch); this file moves
// bytes in and out of its memory.
//
//   const core = await instantiateCore(wasmBytes, { sha256 })   // refuses bytes whose SHA-256 is not the pinned one
//   core.run(requestText)    -> { ok, text }         one request: solve, drag or rows (reda.sketch.result/1, or a refusal)
//   core.open(requestText)   -> { ok, points, converged }   a drag session on the request's sketch
//   core.drag(i, x, y)       -> { ok, xy: Float64Array }   one frame; ok false: refused, geometry unchanged
//   core.sessionSketch()     -> the session's solved sketch (reda.sketch/1 text)
//
// No quiet fallback: a module that does not match its pin, or does not load, throws with the reason; there is no
// second solver to fall back to.

const enc = new TextEncoder()
const dec = new TextDecoder()

async function sha256Hex (bytes) {
  const c = globalThis.crypto && globalThis.crypto.subtle
  if (!c) throw new Error('CadSketch:NoDigest: this runtime cannot check the module pin (no crypto.subtle)')
  const d = new Uint8Array(await c.digest('SHA-256', bytes))
  return Array.from(d, (b) => b.toString(16).padStart(2, '0')).join('')
}

export async function instantiateCore (bytes, { sha256 } = {}) {
  if (sha256) {
    const h = await sha256Hex(bytes)
    if (h !== sha256) throw new Error(`CadSketch:ModulePin: the module's SHA-256 is ${h}, the pin is ${sha256}`)
  }
  const { instance } = await WebAssembly.instantiate(bytes, {})
  const x = instance.exports
  if (x.reda_cad_sketch_abi_version() !== 1) throw new Error('CadSketch:Abi: the module speaks ABI ' + x.reda_cad_sketch_abi_version() + ', this facade 1')
  const result = () => new Uint8Array(x.memory.buffer, x.reda_cad_sketch_result_ptr(), x.reda_cad_sketch_result_len()).slice()
  const call = (fn, text) => {
    const b = enc.encode(text)
    const p = x.reda_cad_sketch_alloc(b.length)
    if (!p) throw new Error('CadSketch:Alloc: the module refused ' + b.length + ' bytes')
    new Uint8Array(x.memory.buffer, p, b.length).set(b)
    const rc = fn(p, b.length)
    const out = result()
    x.reda_cad_sketch_free(p, b.length)
    return { rc, out }
  }
  return {
    run (text) {
      const { rc, out } = call(x.reda_cad_sketch_run, text)
      return { ok: rc === 0, text: dec.decode(out) }
    },
    open (text) {
      const { rc, out } = call(x.reda_cad_sketch_open, text)
      if (rc !== 0) return { ok: false, text: dec.decode(out) }
      const j = JSON.parse(dec.decode(out))
      return { ok: true, points: j.points, converged: j.converged }
    },
    drag (i, px, py) {
      const rc = x.reda_cad_sketch_drag(i >>> 0, +px, +py)
      if (rc > 1) return { ok: false, xy: null, rc }
      const b = result()
      return { ok: rc === 0, xy: new Float64Array(b.buffer, b.byteOffset, b.byteLength / 8), rc }
    },
    sessionSketch () {
      return x.reda_cad_sketch_session_sketch() === 0 ? dec.decode(result()) : null
    },
  }
}
