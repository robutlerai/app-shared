/*
 * sketch-engine.mjs: the sketch solver as an app loads it. [CADUI-ENGINE-01] (2026-11-08, lane CAD-UI)
 *
 * SHARED ON PURPOSE (owner, 2026-11-08: "our goal is to illustrate reuse between apps"). REDA's 2D sketch view and the fashion app's
 * pattern pieces load this file unchanged; nothing here knows either app. The engine is reda-cad-sketch (Rust to WASM, lane
 * CAD-SKETCH), run in a Worker by its own facade (cad-sketch.mjs, cad-sketch-worker.mjs, cad-sketch-core.mjs, copied from the engine
 * crate; cad-sketch.release.json says from which commit and how).
 *
 * PINNED, NO NETWORK, NO SECOND SOLVER. The module is a file next to this one and its sha256 is written below; the Worker refuses
 * bytes that do not hash to it (CadSketch:ModulePin) and the module imports nothing. There is no fallback solver: when the module
 * does not load, every sketch action answers that refusal by name and the view says so.
 *
 * URLS. The paths are written as /widgets/shared/cad/... literals and resolved against the app's base: on the static path they are
 * absolute, and in an app bundle the seed rewrites each to ./<file> beside the app (the seed's auto-bundler), which resolves
 * against the bundle's base. The Worker imports its core relatively, so it is never a leaf module (a leaf Worker is redirected to
 * the blob tier, whose sandbox policy stops a Worker from running: eda/scene-step-worker.mjs, 2026-11-03).
 */
import { openSketchEngine } from './cad-sketch.mjs'

export const SKETCH_MODULE = Object.freeze({
  engine: 'reda-cad-sketch',
  version: '0.1.0',
  abi: 1,
  sha256: '622510f3fb90426500fef6ef62a84c7eb1302731781f2a001e2332bec2b4b651',
  commit: '21b7b6667e1ab9c9ab5607a758a1eca90dec69ef',
  bytes: 524763
})
const WORKER = new URL('./cad-sketch-worker.mjs', import.meta.url).href
const WASM = new URL('./reda_cad_sketch_wasm.wasm', import.meta.url).href

/** The module's name as a person reads it in a record or a notice. */
export function moduleWords (m = SKETCH_MODULE) { return m.engine + ' ' + m.version + ' (WebAssembly, sha256 ' + m.sha256.slice(0, 12) + ')' }

/**
 * Starts the solver in a Worker. opts: { base (the app's base URL; document.baseURI by default) }. Answers the facade's engine
 * { run, open, drag, sketch, close } with `module` (SKETCH_MODULE) beside it, or throws the module's refusal by name.
 */
export async function startSketchEngine (opts = {}) {
  const base = opts.base || (typeof document !== 'undefined' ? document.baseURI : '')
  const eng = await openSketchEngine({ workerUrl: new URL(WORKER, base).href, wasmUrl: new URL(WASM, base).href, sha256: SKETCH_MODULE.sha256 })
  return Object.assign(eng, { module: SKETCH_MODULE })
}

/**
 * The same engine API over a core instantiated in this thread (node, or a check run in a page): what the tests and a headless
 * agent run use. core = await instantiateCore(bytes, { sha256 }) from cad-sketch-core.mjs.
 */
export function engineOverCore (core) {
  return {
    module: SKETCH_MODULE,
    run: async (t) => { const r = core.run(t); if (!r.ok) throw new Error(r.text); return r.text },
    open: async (t) => { const r = core.open(t); if (!r.ok) throw new Error(r.text); return { points: r.points, converged: r.converged } },
    drag: async (i, x, y) => { const r = core.drag(i, x, y); if (!r.xy) throw new Error('CadSketch:NoSession: open a sketch before dragging'); return { held: r.ok, xy: new Float64Array(r.xy) } },
    sketch: async () => core.sessionSketch(),
    close () {}
  }
}

/** The text of a refusal the engine threw: its code and message, from the JSON diag or the facade's "Code: message" form. */
export function refusalOf (e) {
  const s = String((e && e.message) || e || '')
  try { const d = JSON.parse(s); if (d && d.code) return { code: d.code, error: d.message || d.code } } catch (_) {}
  const m = /^([A-Za-z]+:[A-Za-z]+): ?(.*)$/s.exec(s)
  return m ? { code: m[1], error: m[2] || m[1] } : { code: 'Sketch:Failed', error: s.slice(0, 300) || 'The sketch solver failed' }
}
