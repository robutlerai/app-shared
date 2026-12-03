/*
 * soft-engine.mjs: the soft-body solver as an app loads it. [CADUI-SOFT-01] (2026-11-08, lane CAD-UI)
 *
 * SHARED ON PURPOSE (owner, 2026-11-08: "fashion should build on reda (sketch uiux engine, flex sims, etc) + we should target gpu for cloth
 * stuff"). REDA's soft-body view (a drone's or an arm's cable, a flex board at its fold, a cloth) and the fashion app's drape load this
 * file unchanged.
 *
 * THE INTERFACE IS reda-soft's (SOFT-CPU's INTERFACE.md, fixed 2026-11-08): a reda.soft.scene/1 in, the Worker verbs load, step,
 * state and record, a reda.soft.record/1 out whose `compute` says which module ran and why. The CPU module (f64, the reference that
 * certifies) and the WebGPU module (proposes) speak the same verbs; `compute` is cpu, gpu or auto, and auto never chooses quietly:
 * the record and the view name the module that ran and the reason.
 *
 * INSTALLED 2026-11-08 (lane APP-MECH): reda-soft's CPU module (reda_soft.wasm with its Worker soft-worker.mjs, verbatim) and its WebGPU
 * module (soft-gpu.mjs, two changes: its import of soft-worker.mjs carries ?v=4, its fallback fetch names soft-gpu.wgsl.txt; soft-gpu.wgsl as
 * soft-gpu.wgsl.txt, verbatim, because the app bundle carries WGSL as text) are in this folder, pinned in soft.release.json and by SOFT_MODULES below. The wasm is fetched and held
 * to its sha256 before any Worker sees it (Soft:ModuleHash otherwise); nothing runs from bytes that do not match.
 *
 * ONE COPY (lane FASHION-L1, 2026-11-15, MPHYS-HARMONY's condition): this folder holds the ONLY vendored reda-soft. The fashion app's
 * garment stages (fashion/drape.mjs, fashion/pose-sim.mjs) load these same files; it carried its own newer copy until then, so the two apps
 * ran different builds of one engine and their verdicts could not be compared. A new build replaces these files and soft.release.json together.
 *
 * WHICH MODULE RUNS (compute). gpu: the WebGPU module, or Soft:NoGpuAdapter with none. cpu: the CPU module. auto: the WebGPU module on a
 * hardware adapter; the CPU module with no adapter or on a software one (SwiftShader, a fallback adapter: the CPU module is the faster of
 * the two there), and the reason is in `compute` either way. The WebGPU module runs the coloured order only, so a scene loaded on it runs
 * with solver_order coloured and `compute.reason` says so. The CPU module's check certifies every state, whichever module made it.
 *
 * ENGINE SHAPE (what the view calls; the Worker facade of reda-soft answers it):
 *   load(sceneText, rowsText?) -> { particles, frames, compute: { requested, ran, reason }, module }
 *   step(frames)               -> { frame, t }
 *   state()                    -> { x: Float64Array (3N), v: Float64Array (3N), frame, t }
 *   record()                   -> reda.soft.record/1 text
 *   check(state?)              -> the CPU check of a state (the loaded one's by default), at the state's frame: { verdict, measures, code? }
 *   caseScene(case)            -> { scene, rows } (reda.soft.case/1 to the scene it runs, by the CPU module)
 *   close()
 */

const CPU_WORKER = new URL('./soft-worker.mjs', import.meta.url).href
const GPU_WORKER = new URL('./soft-gpu.mjs', import.meta.url).href
const WASM = new URL('./reda_soft.wasm', import.meta.url).href
const WGSL = new URL('./soft-gpu.wgsl.txt', import.meta.url).href
/** The modules this folder holds, by compute kind (soft.release.json has the build and the engine commit). */
export const SOFT_MODULES = Object.freeze({
  cpu: Object.freeze({ module: 'reda-soft-cpu', engine: 'reda-soft', version: '0.1.0', abi: 1, file: 'reda_soft.wasm', sha256: 'def352225acc80dc6629a1000d3709464fe8003c20c8da821cbfc3fdba5a99af', bytes: 1194644, commit: 'f85dcd5620d67e8275cb6a0f2a6a5922dba249cc' }),
  gpu: Object.freeze({ module: 'reda-soft-gpu', engine: 'reda-soft', kernels: 'soft-gpu.wgsl', sha256: '255e35aba8519c52d6bde772669ec4ff9b9c5b91df16914eb5119239a233f2a3', commit: 'f85dcd5620d67e8275cb6a0f2a6a5922dba249cc', certifiedBy: 'reda-soft-cpu check' })
})

/** Words for a person: which module ran and why (the coordinator's amendment: auto is never quiet). */
export function computeWords (c) {
  if (!c) return 'Not run yet'
  const ran = c.ran === 'gpu' ? 'WebGPU module' : c.ran === 'cpu' ? 'CPU module' : String(c.ran || 'unknown module')
  return ran + (c.reason ? ': ' + c.reason : '') + (c.requested && c.requested !== c.ran ? ' (asked for ' + c.requested + ')' : '')
}

const fail = (code, message) => Object.assign(new Error(message), { code })
const hex = (b) => Array.from(new Uint8Array(b), (x) => x.toString(16).padStart(2, '0')).join('')
const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now())
async function fetchPinned (url, sha256, tm) {
  let t0 = now(); const r = await fetch(url); if (!r.ok) throw fail('Soft:ModuleLoad', 'The soft-body solver did not load (' + r.status + ')')
  const b = await r.arrayBuffer(); if (tm) { tm.fetch = (tm.fetch || 0) + now() - t0; t0 = now() }
  const h = hex(await crypto.subtle.digest('SHA-256', b)); if (tm) tm.hash = (tm.hash || 0) + now() - t0
  if (sha256 && h !== sha256) throw fail('Soft:ModuleHash', 'The soft-body solver\'s bytes do not hash to the pinned sha256')
  return b
}
/** One Worker speaking the module messages ({ id, verb, ... } -> { id, ok, ... }). */
function rpc (url) {
  const w = new Worker(url, { type: 'module' }), wait = new Map(); let seq = 0, dead = null
  w.onmessage = (ev) => { const m = ev.data || {}, f = wait.get(m.id); if (!f) return; wait.delete(m.id); if (m.ok) f.res(m); else f.rej(fail(m.code || 'Soft:Refused', m.message || 'refused')) }
  w.onerror = (e) => { try { e.preventDefault() } catch (_) {} dead = fail('Soft:WorkerFailed', 'The soft-body solver stopped: ' + String((e && e.message) || 'error').slice(0, 200)); for (const f of wait.values()) f.rej(dead); wait.clear() }
  return {
    // a message that cannot be posted (a WebAssembly.Module this browser will not clone, [MECH2-SOFTFAST-01]) is refused by name, never left waiting
    call (verb, data, transfer) { if (dead) return Promise.reject(dead); const id = ++seq; return new Promise((res, rej) => { wait.set(id, { res, rej }); try { w.postMessage(Object.assign({ id, verb }, data || {}), transfer || []) } catch (e) { wait.delete(id); rej(fail('Soft:PostFailed', 'The solver\'s Worker could not be sent ' + verb + ': ' + String((e && e.message) || e).slice(0, 160))) } }) },
    close () { try { w.terminate() } catch (_) {} for (const f of wait.values()) f.rej(fail('Soft:Closed', 'The solver was closed')); wait.clear() }
  }
}
/*
 * [MECH2-SOFTFAST-01] (2026-12-02, lane MECH-2) ONE FETCH, ONE HASH AND ONE COMPILE OF THE MODULE PER PAGE. Every engine fetched
 * reda_soft.wasm, hashed it and had its Worker compile it, once per body: on a 37-cable assembly that was 37 fetches, 37 SHA-256s and 37
 * compiles of 1.2 MB, about half of the summed time of a cold open of a generic rig (measured in headless Chromium, SOFTFAST-PROGRESS.md).
 * Now the page fetches and holds the bytes to their sha256 once, compiles them once (WebAssembly.compile, page side) and posts the compiled
 * WebAssembly.Module to each Worker's init (soft-worker.mjs and soft-gpu.mjs take a Module as well as bytes). A browser that will not post
 * a Module (postMessage throws) gets the bytes instead, and says so: a console warning naming Soft:PostFailed, and `timing.post` on the
 * engine reads 'bytes' (else 'module'). A failed fetch or a hash that does not match is not kept, so the next engine tries again.
 */
let PINNED = null
function pinnedModule (url, tm) {
  if (PINNED && PINNED.url === url) { tm.shared = true; return PINNED.p } // an engine after the first: the page's module (timing.shared)
  const mine = { url, p: (async () => { const bytes = await fetchPinned(url, SOFT_MODULES.cpu.sha256, tm); const t0 = now(); const module = await WebAssembly.compile(bytes); tm.compile = now() - t0; return { bytes, module } })() }
  PINNED = mine; mine.p.catch(() => { if (PINNED === mine) PINNED = null })
  return mine.p
}
/** Tests: forget the page's compiled module (the next engine fetches, hashes and compiles again). */
export function forgetModule () { PINNED = null; CHOICE.clear() }
async function initWith (w, module, bytes, extra, tm) {
  try { await w.call('init', Object.assign({ wasm: module }, extra)); tm.post = 'module' } catch (e) {
    if (e.code !== 'Soft:PostFailed') throw e
    try { console.warn('[soft] Soft:PostFailed: this browser does not post a compiled WebAssembly.Module to a Worker; the Worker compiles the bytes itself (' + e.message + ')') } catch (_) {}
    await w.call('init', Object.assign({ wasm: bytes.slice(0) }, extra)); tm.post = 'bytes'
  }
}
const CHOICE = new Map() // the page's own navigator: which module auto takes is asked once per page, per request (an adapter request per engine was 1.7 s summed over 37)
/** Which module `auto` takes here, and why. nav: navigator (tests pass their own). */
export async function chooseCompute (want = 'auto', nav = typeof navigator !== 'undefined' ? navigator : null) {
  if (!['cpu', 'gpu', 'auto'].includes(want)) throw fail('Soft:BadCompute', 'compute is cpu, gpu or auto')
  if (want === 'cpu') return { requested: want, ran: 'cpu', reason: 'the CPU module was asked for' }
  let ad = null; try { ad = nav && nav.gpu ? await nav.gpu.requestAdapter({ powerPreference: 'high-performance' }) : null } catch (_) { ad = null }
  const info = (ad && ad.info) || {}, desc = [info.vendor, info.architecture, info.description].filter(Boolean).join(' ')
  const software = !!(ad && (ad.isFallbackAdapter || info.isFallbackAdapter || /swiftshader|llvmpipe|lavapipe|software/i.test(desc)))
  if (!ad) { if (want === 'gpu') throw fail('Soft:NoGpuAdapter', 'This browser has no WebGPU adapter'); return { requested: want, ran: 'cpu', reason: 'no WebGPU adapter in this browser' } }
  if (software && want === 'auto') return { requested: want, ran: 'cpu', reason: 'this browser\'s WebGPU adapter is a software one (' + (desc || 'fallback') + '), where the CPU module is faster' }
  return { requested: want, ran: 'gpu', reason: 'WebGPU adapter ' + (desc || 'unnamed') + '; the CPU check certifies each state' }
}

/**
 * Starts the solver. opts: { base, compute: 'cpu' | 'gpu' | 'auto' }. Answers the ENGINE SHAPE above. Throws Soft:BadCompute,
 * Soft:NoGpuAdapter (gpu asked for, no adapter), Soft:ModuleHash, Soft:ModuleLoad, or the module's own refusal.
 */
export async function startSoftEngine (opts = {}) {
  const want = opts.compute || 'auto', timing = {}; let t0 = now()
  const own = opts.navigator === undefined && typeof navigator !== 'undefined'
  let cp = own ? CHOICE.get(want) : null
  if (!cp) { cp = chooseCompute(want, opts.navigator); if (own) { CHOICE.set(want, cp); cp.catch(() => { if (CHOICE.get(want) === cp) CHOICE.delete(want) }) } }
  const compute = await cp; timing.choose = now() - t0
  const base = opts.base || (typeof document !== 'undefined' ? document.baseURI : '')
  t0 = now(); const { bytes, module } = await pinnedModule(new URL(WASM, base).href, timing); timing.module = now() - t0 // [MECH2-SOFTFAST-01]
  t0 = now(); const cpu = rpc(new URL(CPU_WORKER, base).href); try { await initWith(cpu, module, bytes, {}, timing) } catch (e) { cpu.close(); throw e } timing.init = now() - t0
  let gpu = null
  if (compute.ran === 'gpu') {
    try { const wgsl = new TextDecoder().decode(await fetchPinned(new URL(WGSL, base).href, SOFT_MODULES.gpu.sha256)); gpu = rpc(new URL(GPU_WORKER, base).href); await initWith(gpu, module, bytes, { wgsl }, timing) } catch (e) { cpu.close(); if (gpu) gpu.close(); throw e }
  }
  const run = gpu || cpu, mod = gpu ? SOFT_MODULES.gpu : SOFT_MODULES.cpu
  let loaded = null, frame = 0, dt = 0
  const asObj = (v) => (typeof v === 'string' ? JSON.parse(v) : v)
  return {
    module: mod, compute, timing,
    async caseScene (c) { const r = await cpu.call('caseScene', { case: asObj(c) }); return { scene: r.scene, rows: r.rows } },
    async load (sceneText, rowsText) {
      const scene = asObj(sceneText), rows = rowsText == null ? null : asObj(rowsText)
      if (gpu) { scene.settings = Object.assign({}, scene.settings, { solver_order: 'coloured' }) }
      const r = await run.call('load', { scene, rows }); loaded = { scene, rows }; frame = 0; dt = Number(scene.settings && scene.settings.dt) || 0
      const c = gpu ? Object.assign({}, compute, { reason: compute.reason + '; the coloured order, the WebGPU module\'s only one' }) : compute
      return { particles: r.particles, frames: r.frames, module: mod.module, compute: c }
    },
    async step (n) { const r = await run.call('step', { frames: Math.max(1, n | 0) }); frame = r.frame; return { frame, t: frame * dt } },
    async state () { const r = await run.call('state'); return { x: r.x, v: r.v, frame, t: frame * dt } },
    async record () { const r = await run.call('record'); return r.record },
    // [FIELDS-FAIL-R2] (2026-11-09) AT THE STATE'S OWN INSTANT. reda-soft's check(scene, rows, {x, v}) takes no time and judges the moving
    // colliders where their motion leaves them at the scene's last frame (measured: a cable settled on a UR5e arm read 13.5 mm into the
    // forearm at frame 0, the forearm's pose 4 s later; certified with the scene cut to the state's frame). So the scene the check reads
    // ends at the state's frame: the colliders and pins stand where they stood when the state was made. Nothing else in it changes.
    // The same scene also carries only the motion keys around that instant (the key at or before it and the one after): the check reads
    // the tracks at that instant only, and the whole tracks made every frame's check copy them (a 60 s drone mission: 6.7 MB of scene text,
    // 0.6 s a check, so its tether ran over half an hour on garage). Measured equal, verdict and measures byte for byte, on the arm's torch
    // cable at frames 30 to 250; 5 ms instead of 40 there.
    async check (st) { if (!loaded) throw fail('Soft:NotLoaded', 'Load a scene first'); const s = st || await this.state(), at = Math.max(0, Number.isInteger(s.frame) ? s.frame : frame); return cpu.call('check', { scene: sceneAt(loaded.scene, at), rows: loaded.rows, state: { x: s.x, v: s.v } }) },
    close () { cpu.close(); if (gpu) gpu.close() }
  }
}

/** A scene as it stands at frame `at`: its settings end there, and each pin's path (t x y z) and collider's motion (t x y z qw qx qy qz)
 * keeps only the keys around that instant. For the check (above); never for a run. */
export function sceneAt (sc, at) {
  const T = at * (Number(sc.settings && sc.settings.dt) || 0)
  const cut = (a, k) => { if (!Array.isArray(a) || a.length < 2 * k || a.length % k) return a; const n = a.length / k; let i = 0; while (i + 1 < n && a[(i + 1) * k] <= T) i++; const j = a[i * k] < T && i + 1 < n ? i + 1 : i; return a.slice(i * k, (j + 1) * k) }
  return Object.assign({}, sc, { settings: Object.assign({}, sc.settings, { frames: at }), pins: Array.isArray(sc.pins) ? sc.pins.map((p) => (p && Array.isArray(p.path) ? Object.assign({}, p, { path: cut(p.path, 4) }) : p)) : sc.pins, colliders: Array.isArray(sc.colliders) ? sc.colliders.map((c) => (c && Array.isArray(c.motion) ? Object.assign({}, c, { motion: cut(c.motion, 8) }) : c)) : sc.colliders })
}

/** Reads a reda.soft.scene/1 for drawing only (the solver reads it again, by its own rules): particles, surfaces, cables, pins, colliders. */
export function sceneForView (doc) {
  if (!doc || typeof doc !== 'object' || doc.format !== 'reda.soft.scene/1') return { ok: false, code: 'Soft:BadScene', error: 'Not a reda.soft.scene/1 document' }
  const p = doc.particles || {}, x = p.x, w = p.inv_mass
  if (!Array.isArray(x) || x.length % 3 || !x.every(Number.isFinite)) return { ok: false, code: 'Soft:BadScene', error: 'The particles are not x, y, z triples' }
  const n = x.length / 3
  if (n > 2000000) return { ok: false, code: 'Soft:TooLarge', error: 'More than two million particles' }
  const inRange = (a) => Array.isArray(a) && a.every((k) => Number.isInteger(k) && k >= 0 && k < n)
  const tris = Array.isArray(doc.triangles) && doc.triangles.length % 3 === 0 && inRange(doc.triangles) ? doc.triangles : []
  // cables: the edges of distance and rod stretch groups when the scene has no surface over them
  const edges = []
  for (const c of Array.isArray(doc.constraints) ? doc.constraints : []) {
    if (!c || (c.kind !== 'distance' && c.kind !== 'rod_stretch_shear') || !inRange(c.i) || !inRange(c.j) || c.i.length !== c.j.length) continue
    if (tris.length && c.kind === 'distance') continue
    for (let k = 0; k < c.i.length; k++) edges.push(c.i[k], c.j[k])
  }
  const pins = []; if (Array.isArray(w)) for (let i = 0; i < Math.min(n, w.length); i++) if (w[i] === 0) pins.push(i)
  const colliders = (Array.isArray(doc.colliders) ? doc.colliders : []).filter((c) => c && typeof c.kind === 'string').slice(0, 256)
  let lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity]
  for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) { const v = x[3 * i + k]; if (v < lo[k]) lo[k] = v; if (v > hi[k]) hi[k] = v }
  for (const c of colliders) for (const key of ['c', 'a', 'b']) if (Array.isArray(c[key]) && c[key].length === 3) for (let k = 0; k < 3; k++) { const r = (c.r || 0) + (c.h ? Math.max(...c.h) : 0); lo[k] = Math.min(lo[k], c[key][k] - r); hi[k] = Math.max(hi[k], c[key][k] + r) }
  if (!n) { lo = [-0.1, -0.1, -0.1]; hi = [0.1, 0.1, 0.1] }
  return { ok: true, name: String(doc.name || ''), n, x: Float64Array.from(x), tris: Uint32Array.from(tris), edges: Uint32Array.from(edges), pins, colliders, box: [lo, hi], gravity: Array.isArray(doc.gravity) ? doc.gravity : [0, 0, -9.81], settings: doc.settings || {} }
}
