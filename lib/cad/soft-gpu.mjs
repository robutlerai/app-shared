// soft-gpu.mjs: reda-soft's WebGPU module (lane SOFT-GPU, 2026-11-08). The same verbs and message shapes as soft-worker.mjs
// (INTERFACE.md sections 4 and 6): load, step, state, record, plus `certify`, which hands the state to the CPU module's check.
//
// WHAT IT IS. A proposer. It loads a `reda.soft.scene/1` THROUGH the CPU module (`resolve`: rows applied once, by the CPU code,
// and the one colouring read from it, never re-derived), runs small-step XPBD in f32 on the GPU with one dispatch per colour,
// and returns states. It never certifies: `certify()` sends the state to `reda_soft_check` (CPU, f64), which is the only
// certificate. The record says `compute_used: gpu`, the adapter, the kernels' SHA-256, and `certified_by: reda-soft-cpu check`.
//
// WHAT DIFFERS FROM THE CPU MODULE, by design and said in the record: f32 (positions about the scene's centre); the coloured
// order only (`solver_order: sequential` is refused by name, Soft:GpuOrderNotOffered: the GPU has no sequential order); self-
// collision as a Jacobi pass over a hashed grid (order-free, so bits may differ run to run, results do not move); mesh colliders
// refused by name (Soft:GpuMeshColliderNotBuilt; the CPU module collides against the B-rep tessellation); per-frame energies
// are not measured on the GPU (the CPU check measures the state it is handed).
//
// createGpuModule({ cpu, wgsl, device?, timestamps? }): cpu is createSoftModule(...) of soft-worker.mjs; wgsl the text of
// soft-gpu.wgsl. Without `navigator.gpu` or an adapter, `load` refuses Soft:NoGpuAdapter (never a quiet CPU run).

const WG = 64
const sha256 = async (text) => {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, '0')).join('')
}
const fail = (code, message) => Object.assign(new Error(message), { code })
const KIND = { distance: 0, bend_dihedral: 1, shear_angle: 2, rod_stretch_shear: 3, rod_bend_twist: 4, tri_strain: 5 }
const CKIND = { plane: 0, sphere: 1, box: 2, capsule: 3, cylinder: 4, sdf_grid: 5 }
const ENTRIES = ['predict', 'pins', 'solve', 'collide', 'hclear', 'hcount', 'hscan', 'hfill', 'hsolve', 'happly', 'velocity', 'tick', 'faces', 'accapply', 'thclear', 'thcount', 'thscan', 'thfill', 'tsolve', 'vdamp', 'pinch', 'ehcount', 'ehfill', 'esolve', 'uclear', 'udetect', 'uapply', 'accapply_pos']
// Which bindings of group 0 each entry point uses (WebGPU's per-stage storage-buffer limit is 8 by default).
const USES = {
  predict: [0, 1, 2, 3], pins: [0, 1, 2, 9, 10, 16, 17], solve: [0, 1, 2, 4, 5, 6, 7, 8], collide: [0, 1, 2, 9, 11, 18, 26, 27],
  faces: [0, 1, 2, 9, 11, 18, 19, 20, 26, 27], accapply: [0, 1, 2, 19], thclear: [0, 22], thcount: [0, 1, 2, 21, 22], thscan: [0, 22, 23],
  // lane CLOTH-CONTACT (2026-11-09): the pinch pass (moves the fixed-point position itself: no velocity), the edge hash and pass
  pinch: [0, 1, 2, 9, 11, 16, 17, 18, 26, 27], ehcount: [0, 1, 2, 22, 28], ehfill: [0, 1, 2, 22, 24, 28], esolve: [0, 1, 2, 19, 23, 24, 25, 28, 30],
  thfill: [0, 1, 2, 21, 22, 24], tsolve: [0, 1, 2, 19, 21, 23, 24, 25, 30], vdamp: [0, 1, 2, 3, 6, 7],
  // the untangler (CLOTH-CONTACT): crossings into HIT and the pair buckets (UC), the contour step into ACC, the mean into the position
  uclear: [0, 30], udetect: [0, 1, 2, 21, 23, 24, 28, 29, 30, 31], uapply: [0, 1, 2, 19, 21, 28, 29, 30], accapply_pos: [0, 1, 16, 17, 19],
  hclear: [0, 12], hcount: [0, 1, 2, 12], hscan: [0, 12, 13], hfill: [0, 1, 2, 12, 14], hsolve: [0, 1, 2, 13, 14, 15],
  happly: [0, 1, 2, 15], velocity: [0, 1, 2, 3, 16, 17], tick: [9],
}

// The buffers the kernels read, from a resolved scene (cpu.resolve's answer): pure, no device, so the ci step checks it on a
// box with no GPU (tools/soft-gpu-gate.mjs). Refuses by name what the GPU module does not run.
export function pack(r, grids = []) {
  const s = r.scene, st = s.settings
  if (st.precision !== 'f32' && st.precision !== 'f64') throw fail('Soft:BadScene', `precision ${st.precision}`)
  // CLOTH-IPC (2026-11-10): the incremental potential contact model runs on the CPU module only until its port (the lane
  // report's GPU plan); never the XPBD passes in its place.
  if (s.contact && s.contact.model === 'ipc') throw fail('Soft:GpuIpcNotBuilt', 'contact.model ipc is the CPU module\'s; the WebGPU module has no incremental potential contact yet (soft-worker.mjs runs it)')
  if (st.solver_order !== 'coloured') throw fail('Soft:GpuOrderNotOffered', `the GPU module runs the coloured order only; the scene asks ${st.solver_order} (set solver.solver_order coloured, which the CPU module also runs)`)
  for (const c of s.colliders || []) {
    if (c.kind === 'mesh') throw fail('Soft:GpuMeshColliderNotBuilt', `collider ${c.name || ''} is a mesh; the GPU module collides with plane, sphere, box, capsule, cylinder and signed distance grids (sdf_grid) only (the CPU module takes the B-rep tessellation)`)
    if (!(c.kind in CKIND)) throw fail('Soft:BadScene', `collider kind ${c.kind}`)
  }
  const n = s.particles.inv_mass.length
  const xs = s.particles.x, vs = s.particles.v || new Array(3 * n).fill(0), w = s.particles.inv_mass
  // The scene's centre: f32 keeps its resolution about it.
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity]
  for (let k = 0; k < n; k++) for (let a = 0; a < 3; a++) { lo[a] = Math.min(lo[a], xs[3 * k + a]); hi[a] = Math.max(hi[a], xs[3 * k + a]) }
  const o = lo.map((l, a) => (l + hi[a]) / 2)
  const X = new Float32Array(4 * n), V = new Float32Array(4 * n)
  for (let k = 0; k < n; k++) {
    for (let a = 0; a < 3; a++) { X[4 * k + a] = xs[3 * k + a] - o[a]; V[4 * k + a] = vs[3 * k + a] }
    X[4 * k + 3] = w[k]
  }
  // Constraints, grouped by colour (the CPU's colouring), then by group and index inside a colour as the CPU orders them.
  const groups = s.constraints || []
  const order = []
  groups.forEach((g, gi) => r.colour[gi].forEach((col, ci) => order.push([col, gi, ci])))
  order.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2])
  const m = order.length
  // Three vec4 per constraint (FA-SIM: the tri strain needs ten numbers).
  const CI = new Uint32Array(12 * Math.max(1, m)), CF = new Float32Array(12 * Math.max(1, m))
  const ranges = []
  order.forEach(([col, gi, ci], k) => {
    const g = groups[gi], kind = KIND[g.kind]
    if (kind === undefined) throw fail('Soft:BadScene', `constraint kind ${g.kind}`)
    if (!ranges[col]) ranges[col] = { start: k, count: 0 }
    ranges[col].count++
    const K = 12 * k
    CI[K] = kind
    if (kind === 0) { CI[K + 1] = g.i[ci]; CI[K + 2] = g.j[ci]; CF[K] = g.rest[ci]; CF[K + 1] = g.compliance[ci]; CF[K + 2] = g.compression ?? 1 }
    else if (kind === 1) { CI[K + 1] = g.i[ci]; CI[K + 2] = g.j[ci]; CI[K + 3] = g.k[ci]; CI[K + 4] = g.l[ci]; CF[K] = g.rest[ci]; CF[K + 1] = g.compliance[ci] }
    else if (kind === 2) { CI[K + 1] = g.i[ci]; CI[K + 2] = g.j[ci]; CI[K + 3] = g.k[ci]; CF[K + 1] = g.compliance[ci] }
    else if (kind === 3) { CI[K + 1] = g.i[ci]; CI[K + 2] = g.j[ci]; CI[K + 3] = g.s[ci]; CF[K] = g.rest[ci]; CF[K + 1] = g.compliance[ci] }
    else if (kind === 5) {
      CI[K + 1] = g.i[ci]; CI[K + 2] = g.j[ci]; CI[K + 3] = g.k[ci]
      CF.set([g.cw[2 * ci], g.cw[2 * ci + 1], g.cf[2 * ci], g.cf[2 * ci + 1], g.compliance[3 * ci], g.compliance[3 * ci + 1], g.compliance[3 * ci + 2], g.jam || 0, g.compression[2 * ci], g.compression[2 * ci + 1], 0, 0], K)
    }
    else { CI[K + 1] = g.a[ci]; CI[K + 2] = g.b[ci]; for (let a = 0; a < 3; a++) { CF[K + a] = g.compliance[3 * ci + a]; CF[K + 4 + a] = g.darboux[3 * ci + a] } }
  })
  const rods = s.rods || { q: [1, 0, 0, 0], inv_inertia: [0] }
  const Qa = new Float32Array(rods.q), WQa = new Float32Array(rods.inv_inertia)
  // Pins: headers, then keys; positions about the centre.
  const pins = s.pins || []
  const PIN = new Float32Array(4 * (pins.length + pins.reduce((a, p) => a + p.path.length / 4, 0)) + 4)
  let kk = pins.length
  pins.forEach((p, k) => {
    const keys = p.path.length / 4
    PIN.set([p.i, kk, keys, 0], 4 * k)
    for (let m2 = 0; m2 < keys; m2++) PIN.set([p.path[4 * m2], p.path[4 * m2 + 1] - o[0], p.path[4 * m2 + 2] - o[1], p.path[4 * m2 + 3] - o[2]], 4 * (kk + m2))
    kk += keys
  })
  // Colliders: static ones moved by -o; a moving one keeps its local shape and its motion's translation moves by -o.
  const cols = s.colliders || []
  const contact = s.contact || { thickness: 0, friction_static: 0, friction_dynamic: 0 }
  for (const c of cols) if (c.grow && c.grow.length && c.kind !== 'sdf_grid') throw fail('Soft:GpuGrowNotBuilt', `collider ${c.name || ''} grows; the GPU module grows signed distance grids only`)
  // Untangling (CLOTH-CONTACT): pair keys pack two triangle ids into 32 bits, hits are capped per substep (stated), and the scene's
  // start positions are the rest the near_rest exclusion reads.
  const un = s.untangle ? { step: s.untangle.step, nr2: (s.untangle.near_rest || 0) ** 2 } : null
  if (un && (s.triangles || []).length / 3 >= 65536) throw fail('Soft:GpuUntangleTooBig', `the GPU untangler keys triangle pairs in 32 bits: ${(s.triangles || []).length / 3} triangles is past 65,535`)
  const UCAP = 1 << 15, UPT = 1 << 17
  const nkeys = cols.reduce((a, c) => a + (c.motion ? c.motion.length / 8 : 0) + (c.grow ? c.grow.length / 2 : 0), 0)
  const COL = new Float32Array(4 * (4 * cols.length + 2 * nkeys) + 4)
  const COLU = new Uint32Array(COL.buffer)
  let mk = 4 * cols.length
  // Signed distance grids (FA-SIM): the CPU module's grids (cpu.grid after a load), concatenated; each collider points at its own.
  let gtot = 0
  const goff = cols.map((c, ci) => { if (c.kind !== 'sdf_grid') return -1; const g = grids[ci]; if (!g) throw fail('Soft:GpuGridMissing', `collider ${c.name || ci} is a signed distance grid and the CPU module gave no grid for it`); const o2 = gtot; gtot += g.values.length; return o2 })
  const GRID = new Float32Array(Math.max(4, gtot))
  cols.forEach((c, ci) => { if (goff[ci] >= 0) GRID.set(grids[ci].values, goff[ci]) })
  // Per-vertex growth (CLOTH-CONTACT): the grids' nearest-vertex cells at the same offsets (GRIDN), and GV: a header of 4 u32 per
  // collider (first key, keys, vertices, 0) then per collider its key times and keys x vertices growths (f32 bits).
  // A displacement-mapped collider (skin_vertex, 3 per vertex) shares GV with growth (1 per vertex): header .w = components.
  for (const c of cols) if (c.skin_vertex && c.skin_vertex.length && c.grow_vertex && c.grow_vertex.length) throw fail('Soft:BadScene', `collider ${c.name || ''} has both grow_vertex and skin_vertex`)
  const gvOf = (c) => (c.skin_vertex && c.skin_vertex.length ? [c.skin_vertex, 3] : c.grow_vertex && c.grow_vertex.length ? [c.grow_vertex, 1] : null)
  const anyGv = cols.some((c) => gvOf(c))
  const GRIDN = new Uint32Array(Math.max(4, anyGv ? gtot : 0))
  if (anyGv) cols.forEach((c, ci) => { if (goff[ci] >= 0) { const nn = grids[ci].nearest; if (!nn) throw fail('Soft:GpuGridMissing', `collider ${c.name || ci} grows per vertex and the CPU module gave no nearest-vertex grid for it`); GRIDN.set(nn, goff[ci]) } })
  let gvTot = 4 * cols.length
  cols.forEach((c) => { const g = gvOf(c); if (g) { const nv = c.x.length / 3, cm = g[1], k = g[0].length / (cm * nv + 1); gvTot += k + k * nv * cm } })
  const GV = new Uint32Array(Math.max(4, gvTot)), GVF = new Float32Array(GV.buffer)
  { let at = 4 * cols.length; cols.forEach((c, ci) => { const g = gvOf(c); if (!g) return; const [keys, cm] = g, nv = c.x.length / 3, k = keys.length / (cm * nv + 1); GV.set([at, k, nv, cm], 4 * ci); for (let m2 = 0; m2 < k; m2++) GVF[at + m2] = keys[m2 * (cm * nv + 1)]; for (let m2 = 0; m2 < k; m2++) for (let v = 0; v < nv * cm; v++) GVF[at + k + m2 * nv * cm + v] = keys[m2 * (cm * nv + 1) + 1 + v]; at += k + k * nv * cm }) }
  cols.forEach((c, ci) => {
    const moving = c.motion && c.motion.length > 0
    const sh = (v) => (moving ? v : [v[0] - o[0], v[1] - o[1], v[2] - o[2]])
    const mus = c.friction_static ?? contact.friction_static, mud = c.friction_dynamic ?? contact.friction_dynamic
    const keys = moving ? c.motion.length / 8 : 0
    COL.set([CKIND[c.kind], mus, mud, keys], 16 * ci)
    if (c.kind === 'plane') { const nn = c.n; COL.set([nn[0], nn[1], nn[2], c.d - (moving ? 0 : nn[0] * o[0] + nn[1] * o[1] + nn[2] * o[2])], 16 * ci + 4) }
    else if (c.kind === 'sphere') COL.set([...sh(c.c), c.r], 16 * ci + 4)
    else if (c.kind === 'box') { COL.set([...sh(c.c), 0], 16 * ci + 4); COL.set([...c.h, 0], 16 * ci + 8); COL.set(c.q || [1, 0, 0, 0], 16 * ci + 12) }
    else if (c.kind === 'sdf_grid') { const g = grids[ci]; COL.set([...sh(g.lo), g.h], 16 * ci + 4); COL.set([...g.dims, 0], 16 * ci + 8); COLU[16 * ci + 12] = goff[ci]; COL[16 * ci + 13] = g.band; COL[16 * ci + 15] = c.grow ? c.grow.length / 2 : 0 }
    else { COL.set([...sh(c.a), c.r], 16 * ci + 4); COL.set([...sh(c.b), 0], 16 * ci + 8) }
    COL[16 * ci + 11] = mk
    for (let m2 = 0; m2 < keys; m2++) {
      const q = c.motion.slice(8 * m2, 8 * m2 + 8)
      COL.set([q[0], q[1] - o[0], q[2] - o[1], q[3] - o[2]], 4 * (mk + 2 * m2))
      COL.set([q[4], q[5], q[6], q[7]], 4 * (mk + 2 * m2 + 1))
    }
    mk += 2 * keys
    // A growing grid's keys (t, r) follow its motion keys, one vec4 each; COL[4c+3].z is the first, .w the count.
    if (c.grow && c.grow.length) {
      COL[16 * ci + 14] = mk
      for (let m2 = 0; m2 < c.grow.length / 2; m2++) COL.set([c.grow[2 * m2], c.grow[2 * m2 + 1], 0, 0], 4 * (mk + m2))
      mk += c.grow.length / 2
    }
  })
  const h = st.dt / st.substeps
  const damp = Math.max(0, 1 - st.damping * h)
  const sc = s.self_collision && s.self_collision.enabled !== false ? s.self_collision : null
  let T = 1; while (T < 2 * n) T *= 2
  // Contact samples (contact.faces): the triangles, then each edge once, sorted, as the CPU module lists them.
  const tri = s.triangles || []
  const nt = tri.length / 3
  const samples = []
  if (contact.faces) {
    for (let t = 0; t < nt; t++) samples.push([tri[3 * t], tri[3 * t + 1], tri[3 * t + 2]])
    const es = new Set(), el = []
    for (let t = 0; t < nt; t++) for (let k = 0; k < 3; k++) { const a = tri[3 * t + k], b = tri[3 * t + (k + 1) % 3], lo2 = Math.min(a, b), hi2 = Math.max(a, b), key = lo2 * 4294967296 + hi2; if (!es.has(key)) { es.add(key); el.push([lo2, hi2]) } }
    el.sort((p, q) => p[0] - q[0] || p[1] - q[1])
    for (const e of el) samples.push([e[0], e[1], 0xffffffff])
  }
  const SAMP = new Uint32Array(4 * Math.max(1, samples.length)); samples.forEach((q, k) => SAMP.set([...q, 0], 4 * k))
  // Cloth against cloth by faces: triangles, one-rings (CSR) and the skip flags; the hash cell holds every triangle a particle can
  // touch (the largest centroid-to-corner reach at load, grown by a quarter for the stretch a movement adds, plus the thickness).
  const cs = s.cloth_self ? (typeof s.cloth_self === 'number' ? { thickness: s.cloth_self } : s.cloth_self) : null
  const TRI = new Uint32Array(4 * Math.max(1, nt)); for (let t = 0; t < nt; t++) TRI.set([tri[3 * t], tri[3 * t + 1], tri[3 * t + 2], 0], 4 * t)
  let TT = 1, tcell = 1, RING = new Uint32Array(4)
  // Edge-edge proximity (CLOTH-CONTACT, cloth_self.edges): the edges (a, b, their two triangles), hashed by midpoint in cells of
  // 1.25 x the longest half-edge at load plus the thickness; the hash buffers are the triangle hash's, refilled after its pass.
  const edges = []
  let ecell = 1
  if (nt && ((cs && cs.edges) || un)) {
    // (the untangler walks the same edge list)
    const em = new Map()
    for (let t = 0; t < nt; t++) for (let k = 0; k < 3; k++) { const a = tri[3 * t + k], b = tri[3 * t + (k + 1) % 3], lo2 = Math.min(a, b), hi2 = Math.max(a, b), key = lo2 * 4294967296 + hi2; const e = em.get(key); if (e) { if (e[3] === 0xffffffff) e[3] = t } else em.set(key, [lo2, hi2, t, 0xffffffff]) }
    for (const e of [...em.values()].sort((p, q) => p[0] - q[0] || p[1] - q[1])) edges.push(e)
    let hmax = 0
    for (const e of edges) hmax = Math.max(hmax, 0.5 * Math.hypot(xs[3 * e[0]] - xs[3 * e[1]], xs[3 * e[0] + 1] - xs[3 * e[1] + 1], xs[3 * e[0] + 2] - xs[3 * e[1] + 2]))
    ecell = 1.25 * hmax + (cs ? cs.thickness : 0)
  }
  const ne = edges.length
  const EDGE = new Uint32Array(4 * Math.max(1, ne)); edges.forEach((e, k) => EDGE.set(e, 4 * k))
  if ((cs || un) && nt) {
    while (TT < 2 * Math.max(nt, ne)) TT *= 2
    let rmax = 0
    for (let t = 0; t < nt; t++) { const c = [0, 1, 2].map((a) => (xs[3 * tri[3 * t] + a] + xs[3 * tri[3 * t + 1] + a] + xs[3 * tri[3 * t + 2] + a]) / 3); for (let q = 0; q < 3; q++) { const v = tri[3 * t + q]; rmax = Math.max(rmax, Math.hypot(xs[3 * v] - c[0], xs[3 * v + 1] - c[1], xs[3 * v + 2] - c[2])) } }
    tcell = 1.25 * rmax + (cs ? cs.thickness : 0)
    const ring = Array.from({ length: n }, () => new Set())
    for (let t = 0; t < nt; t++) for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) if (a !== b) ring[tri[3 * t + a]].add(tri[3 * t + b])
    const lists = ring.map((r) => Array.from(r).sort((p, q) => p - q)), tot = lists.reduce((a2, l) => a2 + l.length, 0)
    RING = new Uint32Array(n + 1 + tot + n)
    let acc = 0; lists.forEach((l, i) => { RING[i] = acc; RING.set(l, n + 1 + acc); acc += l.length }); RING[n] = acc
    for (const k of (cs && cs.skip) || []) RING[n + 1 + tot + k] = 1
  }
  const params = new ArrayBuffer(112)
  new Float32Array(params, 0, 2).set([un ? un.step : 0, un ? un.nr2 : 0])
  new Uint32Array(params, 8, 2).set([UCAP, UPT])
  new Float32Array(params, 16, 12).set([...s.gravity, h, h * h, damp, contact.thickness, 0, sc ? sc.radius : 0, sc ? sc.cell : 1, st.stiffness_damping || 0, st.bend_damping || 0])
  new Uint32Array(params, 64, 4).set([n, pins.length, cols.length, T])
  new Float32Array(params, 80, 4).set([cs ? cs.thickness : 0, tcell, contact.pinch || 0, ecell])
  new Uint32Array(params, 96, 4).set([nt, samples.length, TT, ne])
  const X0 = new Float32Array(4 * n)
  for (let k = 0; k < n; k++) for (let a = 0; a < 3; a++) X0[4 * k + a] = xs[3 * k + a] - o[a]
  return { s, st, n, o, X, V, CI, CF, ranges, Qa, WQa, PIN, COL, GRID, GRIDN, GV, EDGE, SAMP, TRI, RING, X0, params, T, TT, nt, ne, ns: samples.length, cs, sc, pins, cols, m, h, order, pinch: !!(contact.pinch && cols.length > 1), un: un && nt ? { UCAP, UPT } : null }
}

// Positions about the centre to fixed point: 2^-40 m units in a high word (2^-8 m) and a low word (2^-40 m), as the kernels hold
// them. The f32 X the kernels start from is then re-read from these, so both agree from the first substep.
// The signed distance grids of a resolved scene, built by the CPU module (winding-number signs) and read by the kernels, never
// rebuilt (FA-SIM). The CPU module is asked with `compute: cpu`: it is building grids here, not running the scene, and a scene
// that asks for the GPU is exactly what reaches this function (FA-DEMO, 2026-11-10: the CPU module refused the body's grids
// with Soft:NoGpuAdapter on the Mac because the scene said compute gpu). `[]` when the scene has no grid collider.
export function gridsFor(cpu, scene) {
  const cols = scene.colliders || []
  if (!cols.some((c) => c.kind === 'sdf_grid')) return []
  if (typeof cpu.grid !== 'function') throw fail('Soft:OldModule', 'the CPU module has no grid export; the GPU module needs it for signed distance grids')
  cpu.load(Object.assign({}, scene, { settings: Object.assign({}, scene.settings, { compute: 'cpu' }) }))
  const grids = cols.map((c, ci) => (c.kind === 'sdf_grid' ? cpu.grid(ci) : null))
  if (cols.some((c) => (c.grow_vertex && c.grow_vertex.length) || (c.skin_vertex && c.skin_vertex.length))) {
    if (typeof cpu.gridNearest !== 'function') throw fail('Soft:OldModule', 'the CPU module has no nearest-vertex grid export; the GPU module needs it for per-vertex growth')
    grids.forEach((g, ci) => { if (g) g.nearest = cpu.gridNearest(ci) })
  }
  return grids
}

export function toFixed(X, n) {
  const hi = new Int32Array(4 * n), lo = new Uint32Array(4 * n)
  for (let k = 0; k < n; k++) for (let a = 0; a < 3; a++) {
    const u = X[4 * k + a] * 256, h = Math.floor(u)
    hi[4 * k + a] = h; lo[4 * k + a] = Math.min(4294967295, Math.round((u - h) * 4294967296))
  }
  return { hi, lo }
}

export async function createGpuModule({ cpu, wgsl, device = null, timestamps = true } = {}) {
  if (!cpu || typeof cpu.resolve !== 'function') throw fail('Soft:NoCpuModule', 'the GPU module loads and certifies through the CPU module; pass createSoftModule(...)')
  let adapter = null, dev = device, adapterInfo = null
  const kernelSha = await sha256(wgsl)
  let S = null

  async function ensureDevice() {
    if (dev) return
    if (typeof navigator === 'undefined' || !navigator.gpu) throw fail('Soft:NoGpuAdapter', 'compute gpu asked, and this host offers no WebGPU')
    adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' })
    if (!adapter) throw fail('Soft:NoGpuAdapter', 'compute gpu asked, and no WebGPU adapter was given')
    const feats = []
    if (timestamps && adapter.features.has('timestamp-query')) feats.push('timestamp-query')
    const lim = adapter.limits
    dev = await adapter.requestDevice({
      requiredFeatures: feats,
      requiredLimits: {
        maxStorageBuffersPerShaderStage: Math.min(10, lim.maxStorageBuffersPerShaderStage),
        maxStorageBufferBindingSize: lim.maxStorageBufferBindingSize,
        maxBufferSize: lim.maxBufferSize,
      },
    })
    const info = adapter.info || {}
    adapterInfo = { vendor: info.vendor || '', architecture: info.architecture || '', device: info.device || '', description: info.description || '', fallback: !!adapter.isFallbackAdapter, features: Array.from(adapter.features).sort() }
  }

  function buf(data, usage, size) {
    const b = dev.createBuffer({ size: Math.max(16, size ?? data.byteLength), usage: usage | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC })
    if (data) dev.queue.writeBuffer(b, 0, data)
    return b
  }

  async function load(scene, rows) {
    const t0 = performance.now()
    const r = cpu.resolve(scene, rows)
    if (r.refusals.length) throw fail(r.refusals[0].code, `row ${r.refusals[0].row}: ${r.refusals[0].reason}`)
    const grids = gridsFor(cpu, r.scene)
    const { s, st, n, o, X, V, CI, CF, ranges, Qa, WQa, PIN, COL, GRID, GRIDN, GV, EDGE, SAMP, TRI, RING, X0, params, T, TT, nt, ne, ns, cs, sc, pins, cols, m, h, pinch, un } = pack(r, grids)
    await ensureDevice()
    const fx = toFixed(X, n)
    const U = GPUBufferUsage
    const B = {
      0: buf(params, U.UNIFORM), 1: buf(X, U.STORAGE), 2: buf(null, U.STORAGE, 16 * n), 3: buf(V, U.STORAGE), 4: buf(Qa, U.STORAGE), 5: buf(WQa, U.STORAGE),
      6: buf(CI, U.STORAGE), 7: buf(CF, U.STORAGE), 8: buf(null, U.STORAGE, 16 * Math.max(1, m)), 9: buf(new Uint32Array(4), U.STORAGE),
      10: buf(PIN, U.STORAGE), 11: buf(COL, U.STORAGE), 12: buf(null, U.STORAGE, 8 * T), 13: buf(null, U.STORAGE, 4 * (T + 1)),
      14: buf(null, U.STORAGE, 4 * n), 15: buf(null, U.STORAGE, 16 * n), 16: buf(fx.lo, U.STORAGE), 17: buf(fx.hi, U.STORAGE),
      18: buf(GRID, U.STORAGE), 19: buf(null, U.STORAGE, 16 * n), 20: buf(SAMP, U.STORAGE), 21: buf(TRI, U.STORAGE),
      22: buf(null, U.STORAGE, 8 * TT), 23: buf(null, U.STORAGE, 4 * (TT + 1)), 24: buf(null, U.STORAGE, 4 * Math.max(1, nt, ne)), 25: buf(RING, U.STORAGE),
      26: buf(GV, U.STORAGE), 27: buf(GRIDN, U.STORAGE), 28: buf(EDGE, U.STORAGE),
      29: buf(null, U.STORAGE, un ? 48 * un.UCAP : 16), 30: buf(null, U.STORAGE, un ? 4 * (4 + 4 * un.UPT + n + nt) : 16), 31: buf(X0, U.STORAGE),
    }
    const iters = st.iterations
    const RANGE = 256
    const R = new Uint32Array((RANGE / 4) * Math.max(1, ranges.length * iters + cols.length))
    let nd = 0
    for (let it = 0; it < iters; it++) ranges.forEach((rg) => { R.set([rg.start, rg.count, it, 0], (RANGE / 4) * nd); nd++ })
    // then one entry per collider: the particle contacts and the contact samples run collider by collider, as the CPU's do
    cols.forEach((c, ci) => R.set([ci, 1, 0, 0], (RANGE / 4) * (nd + ci)))
    const rangeBuf = buf(R, U.UNIFORM)
    const mod = dev.createShaderModule({ code: wgsl })
    const info = await mod.getCompilationInfo()
    const errs = info.messages.filter((x) => x.type === 'error')
    if (errs.length) throw fail('Soft:GpuKernel', errs.map((e) => `${e.lineNum}:${e.linePos} ${e.message}`).join('; '))
    const rangeLayout = dev.createBindGroupLayout({ entries: [{ binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform', hasDynamicOffset: true, minBindingSize: 16 } }] })
    const pipes = {}, groupsBG = {}
    for (const e of ENTRIES) {
      const entries = USES[e].map((b) => ({ binding: b, visibility: GPUShaderStage.COMPUTE, buffer: { type: b === 0 ? 'uniform' : (b === 5 || b === 6 || b === 7 || b === 10 || b === 11 || b === 18 || b === 20 || b === 21 || b === 25 || b === 26 || b === 27 || b === 28 || b === 31) ? 'read-only-storage' : 'storage' } }))
      const l0 = dev.createBindGroupLayout({ entries })
      const layouts = e === 'solve' || e === 'vdamp' || e === 'collide' || e === 'faces' ? [l0, rangeLayout] : [l0]
      pipes[e] = await dev.createComputePipelineAsync({ layout: dev.createPipelineLayout({ bindGroupLayouts: layouts }), compute: { module: mod, entryPoint: e } })
      groupsBG[e] = dev.createBindGroup({ layout: l0, entries: USES[e].map((b) => ({ binding: b, resource: { buffer: B[b] } })) })
    }
    const rangeBG = dev.createBindGroup({ layout: rangeLayout, entries: [{ binding: 0, resource: { buffer: rangeBuf, size: 16 } }] })
    let qs = null, qbuf = null, qread = null
    if (dev.features.has('timestamp-query')) {
      qs = dev.createQuerySet({ type: 'timestamp', count: 2 })
      qbuf = dev.createBuffer({ size: 16, usage: U.QUERY_RESOLVE | U.COPY_SRC })
      qread = dev.createBuffer({ size: 16, usage: U.MAP_READ | U.COPY_DST })
    }
    S = {
      s, r, rows, o, n, m, h, T, iters, nd, B, pipes, groupsBG, rangeBG, ranges, frame: 0, frames: st.frames, substeps: st.substeps,
      sc, pins: pins.length, cols: cols.length, qs, qbuf, qread, gpuMs: [], loadMs: performance.now() - t0, dispatchesPerSubstep: 0,
      nt, ns, TT, cs: !!(cs && nt), vdamp: (st.stiffness_damping || 0) > 0 || (st.bend_damping || 0) > 0, pinch, ne, ce: !!(cs && nt && ne), un: !!un, ucap: un ? un.UCAP : 0, upt: un ? un.UPT : 0,
    }
    S.dispatchesPerSubstep = 4 + nd + (pins.length ? 1 : 0) + cols.length * (ns ? 3 : 1) + (sc ? 6 : 0) + (S.cs ? 6 : 0) + (S.vdamp ? ranges.length : 0) + (pinch ? 1 : 0) + (S.ce ? 5 : 0) + (S.un ? 8 : 0)
    return { frames: st.frames, particles: n, constraints: m, colours: ranges.length, dispatches_per_substep: S.dispatchesPerSubstep, triangles: nt, samples: ns, cloth_self: S.cs, cloth_self_edges: S.ce, pinch, untangle: S.un }
  }

  function encodeFrame(enc, timed) {
    const pass = enc.beginComputePass(timed && S.qs ? { timestampWrites: { querySet: S.qs, beginningOfPassWriteIndex: 0, endOfPassWriteIndex: 1 } } : undefined)
    const run = (e, count) => { pass.setPipeline(S.pipes[e]); pass.setBindGroup(0, S.groupsBG[e]); pass.dispatchWorkgroups(Math.ceil(count / WG)) }
    for (let sub = 0; sub < S.substeps; sub++) {
      run('predict', S.n)
      if (S.pins) run('pins', S.pins)
      pass.setPipeline(S.pipes.solve); pass.setBindGroup(0, S.groupsBG.solve)
      let d = 0
      for (let it = 0; it < S.iters; it++) for (const rg of S.ranges) { pass.setBindGroup(1, S.rangeBG, [256 * d]); pass.dispatchWorkgroups(Math.ceil(rg.count / WG)); d++ }
      if (S.pinch) run('pinch', S.n)
      for (let ci = 0; ci < S.cols; ci++) {
        pass.setPipeline(S.pipes.collide); pass.setBindGroup(0, S.groupsBG.collide); pass.setBindGroup(1, S.rangeBG, [256 * (S.nd + ci)]); pass.dispatchWorkgroups(Math.ceil(S.n / WG))
        if (S.ns) { pass.setPipeline(S.pipes.faces); pass.setBindGroup(0, S.groupsBG.faces); pass.setBindGroup(1, S.rangeBG, [256 * (S.nd + ci)]); pass.dispatchWorkgroups(Math.ceil(S.ns / WG)); run('accapply', S.n) }
      }
      if (S.sc) {
        run('hclear', S.T); run('hcount', S.n)
        pass.setPipeline(S.pipes.hscan); pass.setBindGroup(0, S.groupsBG.hscan); pass.dispatchWorkgroups(1)
        run('hfill', S.n); run('hsolve', S.n); run('happly', S.n)
      }
      if (S.cs) {
        run('thclear', S.TT); run('thcount', S.nt)
        pass.setPipeline(S.pipes.thscan); pass.setBindGroup(0, S.groupsBG.thscan); pass.dispatchWorkgroups(1)
        run('thfill', S.nt); run('tsolve', S.n); run('accapply', S.n)
        if (S.ce) {
          run('thclear', S.TT); run('ehcount', S.ne)
          pass.setPipeline(S.pipes.thscan); pass.setBindGroup(0, S.groupsBG.thscan); pass.dispatchWorkgroups(1)
          run('ehfill', S.ne); run('esolve', S.ne); run('accapply', S.n)
        }
      }
      if (S.un) {
        run('thclear', S.TT); run('thcount', S.nt)
        pass.setPipeline(S.pipes.thscan); pass.setBindGroup(0, S.groupsBG.thscan); pass.dispatchWorkgroups(1)
        run('thfill', S.nt)
        run('uclear', 4 + 4 * S.upt + S.n + S.nt); run('udetect', S.ne); run('uapply', S.ucap); run('accapply_pos', S.n)
      }
      run('velocity', S.n)
      if (S.vdamp) {
        pass.setPipeline(S.pipes.vdamp); pass.setBindGroup(0, S.groupsBG.vdamp)
        for (let r2 = 0; r2 < S.ranges.length; r2++) { pass.setBindGroup(1, S.rangeBG, [256 * r2]); pass.dispatchWorkgroups(Math.ceil(S.ranges[r2].count / WG)) }
      }
      pass.setPipeline(S.pipes.tick); pass.setBindGroup(0, S.groupsBG.tick); pass.dispatchWorkgroups(1)
    }
    pass.end()
  }

  async function step(frames) {
    if (!S) throw fail('Soft:NotLoaded', 'step before load')
    for (let f = 0; f < frames; f++) {
      const enc = dev.createCommandEncoder()
      const timed = !!S.qs && (f === frames - 1)
      encodeFrame(enc, timed)
      if (timed) { enc.resolveQuerySet(S.qs, 0, 2, S.qbuf, 0); enc.copyBufferToBuffer(S.qbuf, 0, S.qread, 0, 16) }
      dev.queue.submit([enc.finish()])
      S.frame++
      if (timed) {
        await S.qread.mapAsync(GPUMapMode.READ)
        const t = new BigUint64Array(S.qread.getMappedRange().slice(0))
        S.qread.unmap()
        S.gpuMs.push(Number(t[1] - t[0]) / 1e6)
      } else if (f % 16 === 15) await dev.queue.onSubmittedWorkDone()
    }
    await dev.queue.onSubmittedWorkDone()
    return { frame: S.frame }
  }

  async function read(b, n4) {
    const st = dev.createBuffer({ size: 16 * n4, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST })
    const enc = dev.createCommandEncoder(); enc.copyBufferToBuffer(b, 0, st, 0, 16 * n4); dev.queue.submit([enc.finish()])
    await st.mapAsync(GPUMapMode.READ)
    const a = new Float32Array(st.getMappedRange().slice(0)); st.unmap(); st.destroy()
    return a
  }

  async function state() {
    if (!S) throw fail('Soft:NotLoaded', 'state before load')
    const va = await read(S.B[3], S.n)
    const lo = new Uint32Array((await read(S.B[16], S.n)).buffer), hi = new Int32Array((await read(S.B[17], S.n)).buffer)
    const x = new Float64Array(3 * S.n), v = new Float64Array(3 * S.n)
    // The fixed-point position (soft-gpu.wgsl, "F32 AND SMALL STEPS"), exact in f64, about the centre o.
    for (let k = 0; k < S.n; k++) for (let a = 0; a < 3; a++) { x[3 * k + a] = hi[4 * k + a] / 256 + lo[4 * k + a] / 1099511627776 + S.o[a]; v[3 * k + a] = va[4 * k + a] }
    return { x, v }
  }

  async function record() {
    if (!S) throw fail('Soft:NotLoaded', 'record before load')
    const st = await state()
    return JSON.stringify({
      format: 'reda.soft.record/1', scene: S.s.name || '', module: 'reda-soft-gpu', method: 'xpbd', precision: 'f32', solver_order: 'coloured',
      compute_requested: S.s.settings.compute, compute_used: 'gpu', compute_reason: 'the WebGPU module ran; it proposes, reda-soft-cpu check certifies',
      device: adapterInfo, kernels: [{ name: 'soft-gpu.wgsl', sha256: kernelSha }], certified_by: 'reda-soft-cpu check (reda_soft_check)',
      particles: S.n, constraints: S.m, colours: S.ranges.length, frames_run: S.frame, dispatches_per_substep: S.dispatchesPerSubstep,
      self_collision: S.sc ? 'jacobi over a hashed grid' : 'off', cloth_self: S.cs ? (S.ce ? 'point-triangle and edge-edge, jacobi, fixed-point sums' : 'point-triangle, jacobi, fixed-point sums') : 'off', contact_faces: S.ns ? 'jacobi, fixed-point sums' : 'off', pinch: S.pinch ? 'the two nearest colliders, slide along the gap gradient' : 'off', untangle: S.un ? 'intersection contour minimisation, hits capped per substep, flagged particles against flagged triangles skipped by the proximity passes' : 'off', gpu_frame_ms: S.gpuMs.slice(-1)[0] ?? null,
      coverage: S.r.coverage, stiffness_bias: S.r.stiffness_bias, energy: 'not measured on the GPU; the CPU check measures the state it is handed',
      final_x: Array.from(st.x),
    })
  }

  async function certify() {
    const st = await state()
    return cpu.check(S.s, S.rows, st)
  }

  return {
    name: 'reda-soft-gpu', kernelSha, load, step, state, record, certify,
    get adapter() { return adapterInfo }, get gpuFrameMs() { return S ? S.gpuMs.slice() : [] }, get info() { return S && { n: S.n, m: S.m, colours: S.ranges.length, dispatchesPerSubstep: S.dispatchesPerSubstep, origin: S.o } },
  }
}

// The Worker wiring, the same messages as soft-worker.mjs (init takes { wasm, wgsl }).
const isWorker = typeof self !== 'undefined' && typeof WorkerGlobalScope !== 'undefined' && self instanceof WorkerGlobalScope
if (isWorker) {
  let m = null
  const handler = async (ev) => {
    const { id, verb } = ev.data || {}
    const reply = (o, transfer) => self.postMessage(Object.assign({ id, ok: true }, o), transfer || [])
    try {
      if (verb === 'init') {
        const { createSoftModule } = await import('./soft-worker.mjs')
        // soft-worker.mjs installs no handler when it is not the Worker's own script (ownsWorker); this takes it back all the
        // same, so an older copy of that file beside this one cannot leave the Worker answering Soft:NotLoaded (FA-DEMO).
        self.onmessage = handler
        const cpu = await createSoftModule(ev.data.wasm)
        const wgsl = ev.data.wgsl || (await (await fetch(new URL('./soft-gpu.wgsl.txt', import.meta.url))).text())
        m = await createGpuModule({ cpu, wgsl })
        return reply({ module: 'reda-soft-gpu', kernels: m.kernelSha })
      }
      if (!m) throw Object.assign(new Error('init the Worker with the module first'), { code: 'Soft:NotLoaded' })
      switch (verb) {
        case 'load': return reply(await m.load(ev.data.scene, ev.data.rows))
        case 'step': return reply(await m.step(ev.data.frames))
        case 'state': { const s = await m.state(); return reply(s, [s.x.buffer, s.v.buffer]) }
        case 'record': return reply({ record: await m.record() })
        case 'certify': return reply({ verdict: await m.certify() })
        default: throw Object.assign(new Error(`no verb ${verb}`), { code: 'Soft:BadVerb' })
      }
    } catch (e) {
      self.postMessage({ id, ok: false, code: e.code || 'Soft:Internal', message: String(e.message || e) })
    }
  }
  self.onmessage = handler
}
