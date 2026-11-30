/*
 * soft-view.mjs: a soft body (a cable, a flex board, a cloth) on three.js, run step by step in a Worker. [CADUI-SOFT-02]
 * (2026-11-08, lane CAD-UI)
 *
 * SHARED ON PURPOSE: REDA mounts it as a cell's soft-body view, the fashion app for a garment's drape. It draws a reda.soft.scene/1 and
 * the states the solver answers; it never moves a particle itself. The solver is the engine object soft-engine.mjs describes (reda-soft's
 * CPU or WebGPU module in a Worker); with no engine the scene is drawn at rest and the stage says why nothing runs, by name.
 *
 * WHAT A PERSON SEES: surfaces (cloth, a flex board) shaded both sides and coloured by stretch (each particle's mean strain over its
 * distance constraints, from the scene's own rest lengths, blue at rest to the danger colour at the scale's top), cables as lines,
 * pinned particles as dots, colliders in a neutral tone. The tool bar plays, pauses, steps a frame and resets; the card names the module
 * that ran and why (never silent: "CPU module: no WebGPU adapter in this browser"), the frame, and the record's energy and constraint
 * error. Orbit by dragging, pan with Shift, zoom with the wheel, F fits.
 */
import { createStage, tokens } from './three-stage.mjs'
import { sceneForView, computeWords } from './soft-engine.mjs'

const svg = (b, s = 16) => `<svg xmlns="http://www.w3.org/2000/svg" width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${b}</svg>`
const I = { // lucide
  play: '<polygon points="6 3 20 12 6 21 6 3"/>',
  pause: '<rect x="14" y="4" width="4" height="16" rx="1"/><rect x="6" y="4" width="4" height="16" rx="1"/>',
  step: '<line x1="6" x2="6" y1="4" y2="20"/><polygon points="10,4 20,12 10,20"/>', // step-forward
  reset: '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/>', // rotate-ccw
  fit: '<path d="M3 7V5a2 2 0 0 1 2-2h2"/><path d="M17 3h2a2 2 0 0 1 2 2v2"/><path d="M21 17v2a2 2 0 0 1-2 2h-2"/><path d="M7 21H5a2 2 0 0 1-2-2v-2"/>', // scan
  wire: '<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M3 9h18"/><path d="M3 15h18"/><path d="M9 3v18"/><path d="M15 3v18"/>' // grid-3x3
}
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
const num = (v, d = 3) => (Number.isFinite(v) ? (Math.abs(v) >= 1e4 || (Math.abs(v) < 1e-3 && v !== 0) ? v.toExponential(2) : String(Number(v.toFixed(d)))) : '?')
const CSS = `
.rsf{position:absolute;inset:0;overflow:hidden;background:var(--bg,#fff);color:var(--txt,#1b1f27);font-size:13px;user-select:none}
.rsf-banner{position:absolute;top:12px;left:50%;transform:translateX(-50%);max-width:calc(100% - 24px);padding:6px 12px;border-radius:8px;background:var(--panel,#fff);border:1px solid var(--line,#dfe3ea);color:var(--muted,#5b6472);text-align:center}
.rsf-banner:empty{display:none}
.rsf-frame{position:absolute;left:12px;bottom:10px;padding:4px 10px;border-radius:8px;background:var(--panel,#fff);border:1px solid var(--line,#dfe3ea);font-variant-numeric:tabular-nums}
.rsf-note{position:absolute;right:12px;bottom:10px;color:var(--muted,#5b6472);font-size:12px}
.rsf-scale{position:absolute;right:12px;top:12px;display:flex;align-items:center;gap:6px;color:var(--muted,#5b6472);font-size:12px}
.rsf-scale i{display:inline-block;width:90px;height:8px;border-radius:4px}
.rsf-refused{position:absolute;inset:0;display:grid;place-items:center;text-align:center;padding:24px;color:var(--muted,#5b6472)}
.rsf-tools{display:flex;align-items:center;gap:2px}
.rsf-tools .tl{width:28px;height:28px;display:inline-grid;place-items:center;border:0;border-radius:6px;background:transparent;color:var(--muted,#5b6472);cursor:pointer;padding:0}
.rsf-tools .tl:hover:not(:disabled){background:var(--soft,#eef1f6);color:var(--txt,#1b1f27)}.rsf-tools .tl.on{background:var(--soft,#eef1f6);color:var(--accent,#9747ff)}
.rsf-tools .tl:disabled{opacity:.35;cursor:default}.rsf-sep{width:1px;height:18px;background:var(--line,#dfe3ea);margin:0 5px}
.rsf-card{display:flex;flex-direction:column;gap:12px;padding:12px;font-size:12.5px}
.rsf-card h4{margin:0 0 6px;font-size:11px;font-weight:600;letter-spacing:.02em;text-transform:uppercase;color:var(--muted,#5b6472)}
.rsf-card table{width:100%;border-collapse:collapse}.rsf-card td{padding:3px 4px;border-bottom:1px solid var(--line,#dfe3ea)}
.rsf-card td.k{color:var(--muted,#5b6472)}.rsf-card td.v{text-align:right;font-variant-numeric:tabular-nums}
.rsf-card .bad{color:var(--danger,#f4685f)}.rsf-card .muted{color:var(--muted,#5b6472)}
`
function injectCss () { if (typeof document === 'undefined' || document.getElementById('rsf-css')) return; const s = document.createElement('style'); s.id = 'rsf-css'; s.textContent = CSS; document.head.append(s) }

/** Mean strain per particle over the distance groups of a scene: (|xi - xj| - rest) / rest averaged at both ends. */
export function strainOf (doc, x) {
  const n = x.length / 3, sum = new Float64Array(n), cnt = new Uint32Array(n)
  for (const c of Array.isArray(doc.constraints) ? doc.constraints : []) {
    if (!c || c.kind !== 'distance' || !Array.isArray(c.i) || !Array.isArray(c.rest)) continue
    for (let k = 0; k < c.i.length; k++) { const i = c.i[k], j = c.j[k], r = c.rest[k]; if (!(r > 0) || i >= n || j >= n) continue; const d = Math.hypot(x[3 * i] - x[3 * j], x[3 * i + 1] - x[3 * j + 1], x[3 * i + 2] - x[3 * j + 2]), e = (d - r) / r; sum[i] += e; cnt[i]++; sum[j] += e; cnt[j]++ }
  }
  const out = new Float64Array(n); for (let i = 0; i < n; i++) out[i] = cnt[i] ? sum[i] / cnt[i] : 0
  return out
}

/**
 * hosts: { stage, tools?, card? }. opts: { THREE, scene (reda.soft.scene/1), engine (or null), refusal ({code, error} when there is no
 * engine), title, say(text, kind), stepFrames (frames per drawn frame, default from the scene), strainTop (the top of the colour scale,
 * default 0.01 = 1 %) }. Answers { ready, play(), pause(), step(n), reset(), fit(), state(), destroy() }.
 */
export function mountSoftView (hosts, opts) {
  injectCss()
  const THREE = opts.THREE, say = (t, k) => { if (opts.say) opts.say(t, k || 'info') }
  const root = document.createElement('div'); root.className = 'rsf'; hosts.stage.append(root)
  const banner = document.createElement('div'); banner.className = 'rsf-banner'; root.append(banner)
  const frameEl = document.createElement('div'); frameEl.className = 'rsf-frame'; root.append(frameEl)
  const note = document.createElement('div'); note.className = 'rsf-note'; root.append(note)
  const scaleEl = document.createElement('div'); scaleEl.className = 'rsf-scale'; root.append(scaleEl)
  const toolsEl = document.createElement('div'); toolsEl.className = 'rsf-tools'; (hosts.tools || root).append(toolsEl)
  const card = document.createElement('div'); card.className = 'rsf-card'; if (hosts.card) hosts.card.append(card)
  const V = { playing: false, frame: 0, t: 0, wire: false, dead: false, loaded: null, record: null, busy: false, orbit: { yaw: -0.9, pitch: 0.5, dist: 1, target: [0, 0, 0] } }
  const sc = sceneForView(opts.scene)
  let st = null, C = null, surf = null, lines = null, pinPts = null, x = sc.ok ? Float64Array.from(sc.x) : new Float64Array(0)
  const engine = opts.engine || null, top = opts.strainTop > 0 ? opts.strainTop : 0.01

  // ---- camera: z up, orbit about a target ----
  function place () { if (!st) return; const o = V.orbit, cam = st.camera, cp = Math.cos(o.pitch); cam.position.set(o.target[0] + o.dist * cp * Math.cos(o.yaw), o.target[1] + o.dist * cp * Math.sin(o.yaw), o.target[2] + o.dist * Math.sin(o.pitch)); cam.up.set(0, 0, 1); cam.lookAt(o.target[0], o.target[1], o.target[2]); cam.near = o.dist / 1000; cam.far = o.dist * 100; cam.updateProjectionMatrix() }
  function fit () { if (!sc.ok) return { ok: false }; const [lo, hi] = sc.box, c = [0, 1, 2].map((k) => (lo[k] + hi[k]) / 2), r = Math.max(1e-6, Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) / 2); V.orbit.target = c; V.orbit.dist = r / Math.tan((15 * Math.PI) / 180) * 1.1; place(); draw(); return { ok: true } }

  // ---- the picture ----
  function colliders () {
    const mat = new THREE.MeshStandardMaterial({ color: C.collider, roughness: 0.85, metalness: 0, transparent: true, opacity: 0.55, side: THREE.DoubleSide })
    const g = new THREE.Group()
    const size = Math.max(...[0, 1, 2].map((k) => sc.box[1][k] - sc.box[0][k]), 0.1)
    for (const c of sc.colliders) {
      let m = null
      if (c.kind === 'plane' && Array.isArray(c.n)) { m = new THREE.Mesh(new THREE.PlaneGeometry(size * 3, size * 3), new THREE.MeshStandardMaterial({ color: C.ground, roughness: 1, side: THREE.DoubleSide })); const n = new THREE.Vector3(...c.n).normalize(); m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), n); m.position.copy(n.clone().multiplyScalar(c.d || 0)) }
      else if (c.kind === 'sphere' && Array.isArray(c.c) && c.r > 0) { m = new THREE.Mesh(new THREE.SphereGeometry(c.r * 0.985, 48, 32), mat); m.position.set(...c.c) }
      else if (c.kind === 'box' && Array.isArray(c.c) && Array.isArray(c.h)) { m = new THREE.Mesh(new THREE.BoxGeometry(2 * c.h[0], 2 * c.h[1], 2 * c.h[2]), mat); m.position.set(...c.c); if (Array.isArray(c.q) && c.q.length === 4) m.quaternion.set(c.q[1], c.q[2], c.q[3], c.q[0]) }
      else if ((c.kind === 'capsule' || c.kind === 'cylinder') && Array.isArray(c.a) && Array.isArray(c.b) && c.r > 0) { const a = new THREE.Vector3(...c.a), b = new THREE.Vector3(...c.b), L = a.distanceTo(b); m = new THREE.Mesh(c.kind === 'capsule' ? new THREE.CapsuleGeometry(c.r, L, 8, 24) : new THREE.CylinderGeometry(c.r, c.r, L, 32), mat); m.position.copy(a.clone().add(b).multiplyScalar(0.5)); m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize()) }
      else if (c.kind === 'mesh' && Array.isArray(c.x) && Array.isArray(c.tri)) { const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(c.x, 3)); geo.setIndex(c.tri); geo.computeVertexNormals(); m = new THREE.Mesh(geo, mat) }
      if (m) g.add(m)
    }
    return g
  }
  function build () {
    const S = st.scene
    S.add(new THREE.HemisphereLight(0xffffff, 0x8a8f99, 1.6)); const key = new THREE.DirectionalLight(0xffffff, 1.8); key.position.set(-0.6, -0.9, 1.4); S.add(key); const fill = new THREE.DirectionalLight(0xffffff, 0.6); fill.position.set(0.8, 0.4, 0.3); S.add(fill)
    S.add(colliders())
    if (sc.tris.length) { const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(sc.n * 3), 3)); geo.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(sc.n * 3), 3)); geo.setIndex(Array.from(sc.tris)); surf = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75, metalness: 0, side: THREE.DoubleSide, flatShading: false })); S.add(surf) }
    if (sc.edges.length) { const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(sc.edges.length * 3), 3)); geo.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(sc.edges.length * 3), 3)); lines = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ vertexColors: true })); S.add(lines) }
    if (sc.pins.length) { const r = Math.max(...[0, 1, 2].map((k) => sc.box[1][k] - sc.box[0][k])) / 150; const g = new THREE.SphereGeometry(r, 12, 8); pinPts = new THREE.InstancedMesh(g, new THREE.MeshStandardMaterial({ color: C.txt }), sc.pins.length); S.add(pinPts) }
  }
  const lerp3 = (a, b, t) => [a.r + (b.r - a.r) * t, a.g + (b.g - a.g) * t, a.b + (b.b - a.b) * t]
  function draw () {
    if (!st || V.dead) return
    const e = strainOf(opts.scene, x), col = (i) => { const t = Math.max(0, Math.min(1, e[i] / top)); return t <= 0 ? [C.rest.r, C.rest.g, C.rest.b] : lerp3(C.rest, C.hot, t) }
    if (surf) { const P = surf.geometry.attributes.position, K = surf.geometry.attributes.color; for (let i = 0; i < sc.n; i++) { P.array[3 * i] = x[3 * i]; P.array[3 * i + 1] = x[3 * i + 1]; P.array[3 * i + 2] = x[3 * i + 2]; const c = col(i); K.array[3 * i] = c[0]; K.array[3 * i + 1] = c[1]; K.array[3 * i + 2] = c[2] } P.needsUpdate = true; K.needsUpdate = true; surf.geometry.computeVertexNormals(); surf.geometry.computeBoundingSphere(); surf.material.wireframe = V.wire }
    if (lines) { const P = lines.geometry.attributes.position, K = lines.geometry.attributes.color, E = sc.edges; for (let k = 0; k < E.length; k++) { const i = E[k]; P.array[3 * k] = x[3 * i]; P.array[3 * k + 1] = x[3 * i + 1]; P.array[3 * k + 2] = x[3 * i + 2]; const c = col(i); K.array[3 * k] = c[0]; K.array[3 * k + 1] = c[1]; K.array[3 * k + 2] = c[2] } P.needsUpdate = true; K.needsUpdate = true; lines.geometry.computeBoundingSphere() }
    if (pinPts) { const m = new THREE.Matrix4(); sc.pins.forEach((i, k) => { m.makeTranslation(x[3 * i], x[3 * i + 1], x[3 * i + 2]); pinPts.setMatrixAt(k, m) }); pinPts.instanceMatrix.needsUpdate = true }
    frameEl.textContent = 'Frame ' + V.frame + (V.t ? ' · ' + num(V.t, 3) + ' s' : '')
    st.render()
  }

  // ---- running ----
  async function load () {
    if (!engine) return false
    if (V.loaded) return true
    try { V.loaded = await engine.load(JSON.stringify(opts.scene), opts.rows ? JSON.stringify(opts.rows) : undefined); note.textContent = (st && st.info && st.info.notice ? st.info.notice + ' · ' : '') + computeWords(V.loaded.compute); return true } catch (e) { refuse(e); return false }
  }
  function refuse (e) { const code = (e && e.code) || '', msg = String((e && e.message) || e); banner.textContent = msg + (code ? ' (' + code + ')' : ''); V.playing = false; say(msg, 'warn'); bar() }
  async function stepOnce (n) {
    if (V.busy) return; V.busy = true
    try { if (!(await load())) return; const r = await engine.step(n); const s = await engine.state(); x = s.x instanceof Float64Array ? s.x : Float64Array.from(s.x); V.frame = s.frame != null ? s.frame : r.frame; V.t = s.t != null ? s.t : r.t; draw() } catch (e) { refuse(e) } finally { V.busy = false }
  }
  async function loop () { while (V.playing && !V.dead) { await stepOnce(Math.max(1, opts.stepFrames || 1)); await new Promise((r) => requestAnimationFrame(r)) } bar(); renderCard() }
  const api = {
    play () { if (!engine) { refuse(opts.refusal ? Object.assign(new Error(opts.refusal.error), { code: opts.refusal.code }) : new Error('No solver')); return { ok: false, code: opts.refusal ? opts.refusal.code : 'Soft:NoEngine', error: banner.textContent } } if (V.playing) return { ok: true }; V.playing = true; bar(); loop(); return { ok: true } },
    pause () { V.playing = false; bar(); renderCard(); return { ok: true, frame: V.frame } },
    async step (n = 1) { if (!engine) return api.play(); V.playing = false; await stepOnce(Math.max(1, Math.min(100000, n | 0))); bar(); await recordNow(); return { ok: true, frame: V.frame, t: V.t } },
    async reset () { V.playing = false; V.loaded = null; V.frame = 0; V.t = 0; V.record = null; x = Float64Array.from(sc.x); draw(); bar(); renderCard(); return { ok: true } },
    fit,
    async record () { await recordNow(); return V.record },
    state () { return { frame: V.frame, t: V.t, playing: V.playing, compute: V.loaded ? V.loaded.compute : null, graphics: st ? st.info : null, particles: sc.ok ? sc.n : 0 } },
    destroy () { V.dead = true; V.playing = false; try { if (st) st.destroy() } catch (_) {} root.remove(); toolsEl.remove(); card.remove() }
  }
  async function recordNow () { if (!engine || !V.loaded) return; try { V.record = JSON.parse(await engine.record()) } catch (e) { V.record = null } renderCard() }

  // ---- tool bar and card ----
  function bar () {
    const can = !!engine && sc.ok
    toolsEl.innerHTML = `<button class="tl${V.playing ? ' on' : ''}" data-a="${V.playing ? 'pause' : 'play'}" title="${V.playing ? 'Pause' : 'Play'} (Space)" aria-label="${V.playing ? 'Pause' : 'Play'}"${can ? '' : ' disabled'}>${svg(V.playing ? I.pause : I.play)}</button>`
      + `<button class="tl" data-a="step" title="One frame (.)" aria-label="One frame"${can && !V.playing ? '' : ' disabled'}>${svg(I.step)}</button>`
      + `<button class="tl" data-a="reset" title="Back to the start" aria-label="Back to the start"${sc.ok ? '' : ' disabled'}>${svg(I.reset)}</button><span class="rsf-sep"></span>`
      + `<button class="tl${V.wire ? ' on' : ''}" data-a="wire" title="Show the triangles" aria-label="Show the triangles"${surf ? '' : ' disabled'}>${svg(I.wire)}</button>`
      + `<button class="tl" data-a="fit" title="Fit (F)" aria-label="Fit">${svg(I.fit)}</button>`
  }
  toolsEl.addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b || b.disabled) return; const a = b.dataset.a; if (a === 'play') api.play(); else if (a === 'pause') api.pause(); else if (a === 'step') api.step(1); else if (a === 'reset') api.reset(); else if (a === 'fit') fit(); else if (a === 'wire') { V.wire = !V.wire; bar(); draw() } })
  function renderCard () {
    if (!hosts.card) return
    const r = V.record, last = r && Array.isArray(r.frames) && r.frames.length ? r.frames[r.frames.length - 1] : null
    let h = `<div><h4>${esc(opts.title || sc.name || 'Soft body')}</h4>`
    if (!sc.ok) h += `<div class="bad">${esc(sc.error)}</div>`
    else h += `<table><tr><td class="k">Particles</td><td class="v">${sc.n.toLocaleString('en-US')}</td></tr><tr><td class="k">Surfaces</td><td class="v">${(sc.tris.length / 3).toLocaleString('en-US')} triangles</td></tr><tr><td class="k">Cable segments</td><td class="v">${(sc.edges.length / 2).toLocaleString('en-US')}</td></tr><tr><td class="k">Held in place</td><td class="v">${sc.pins.length}</td></tr><tr><td class="k">Colliders</td><td class="v">${esc(sc.colliders.map((c) => c.name || c.kind).join(', ') || 'none')}</td></tr></table>`
    h += '</div><div><h4>Solver</h4><table>'
    if (!engine) h += `<tr><td colspan="2" class="bad">${esc((opts.refusal && opts.refusal.error) || 'No solver')}${opts.refusal && opts.refusal.code ? ' (' + esc(opts.refusal.code) + ')' : ''}</td></tr>`
    else h += `<tr><td class="k">Module</td><td class="v">${esc(V.loaded ? (V.loaded.module || '') : 'not started')}</td></tr><tr><td class="k">Runs on</td><td class="v">${esc(computeWords(V.loaded && V.loaded.compute))}</td></tr>`
    const s = sc.settings || {}
    if (s.dt) h += `<tr><td class="k">Step</td><td class="v">${num(s.dt * 1000, 3)} ms, ${esc(String(s.substeps || 1))} substeps, ${esc(String(s.iterations || 1))} ${(s.iterations || 1) === 1 ? "iteration" : "iterations"}</td></tr>`
    if (st && st.info) h += `<tr><td class="k">Graphics</td><td class="v">${esc(st.info.notice || 'WebGPU')}</td></tr>`
    h += '</table></div>'
    if (last) h += `<div><h4>Frame ${esc(String(last.frame))}</h4><table><tr><td class="k">Largest constraint error</td><td class="v">${num(last.max_constraint_error)}</td></tr><tr><td class="k">Kinetic energy</td><td class="v">${num(last.kinetic)} J</td></tr><tr><td class="k">Elastic energy</td><td class="v">${num(last.elastic)} J</td></tr>${last.self_intersections != null ? `<tr><td class="k">Self intersections</td><td class="v">${esc(String(last.self_intersections))}</td></tr>` : ''}</table></div>`
    card.innerHTML = h
  }

  // ---- pointer ----
  let press = null
  function onDown (e) { if (!st) return; st.canvas.focus({ preventScroll: true }); press = { x: e.clientX, y: e.clientY, yaw: V.orbit.yaw, pitch: V.orbit.pitch, target: V.orbit.target.slice(), pan: e.shiftKey || e.button === 1 }; st.canvas.setPointerCapture(e.pointerId) }
  function onMove (e) {
    if (!press) return; const dx = e.clientX - press.x, dy = e.clientY - press.y, o = V.orbit
    if (press.pan) { const [w, h] = st.size, k = (2 * o.dist * Math.tan((15 * Math.PI) / 180)) / h, cam = st.camera, right = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 0), up = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 1); o.target = [0, 1, 2].map((i) => press.target[i] - (right.getComponent(i) * dx - up.getComponent(i) * dy) * k); void w }
    else { o.yaw = press.yaw - dx * 0.008; o.pitch = Math.max(-1.5, Math.min(1.5, press.pitch + dy * 0.008)) }
    place(); st.render()
  }
  function onUp (e) { press = null; try { st.canvas.releasePointerCapture(e.pointerId) } catch (_) {} }
  function onWheel (e) { e.preventDefault(); V.orbit.dist *= Math.exp(e.deltaY * 0.0015); place(); st.render() }
  function onKey (e) { if (e.ctrlKey || e.metaKey || e.altKey) return; if (e.key === ' ') { e.preventDefault(); e.stopPropagation(); V.playing ? api.pause() : api.play() } else if (e.key === '.') { e.stopPropagation(); api.step(1) } else if (e.key === 'f' || e.key === 'F') { e.stopPropagation(); fit() } }

  const ready = (async () => {
    if (!sc.ok) { const d = document.createElement('div'); d.className = 'rsf-refused'; d.textContent = sc.error; root.append(d); bar(); renderCard(); return { ok: false, code: sc.code, error: sc.error } }
    try { st = await createStage(root, { THREE, background: getComputedStyle(root).getPropertyValue('--bg').trim() || '#ffffff', camera: (w, h) => new THREE.PerspectiveCamera(30, w / h, 0.001, 1000) }) } catch (e) { const d = document.createElement('div'); d.className = 'rsf-refused'; d.textContent = String((e && e.message) || e); root.append(d); return { ok: false, code: e.code || 'Graphics:None', error: d.textContent } }
    if (V.dead) { st.destroy(); return { ok: false } }
    root.insertBefore(st.canvas, banner)
    const t = tokens(root, [['txt', '--txt', '#1b1f27'], ['accent', '--accent', '#9747ff'], ['danger', '--danger', '#f4685f'], ['line', '--line', '#dfe3ea'], ['bg', '--bg', '#ffffff'], ['muted', '--muted', '#8d90a0']]), c = (s) => { const k = new THREE.Color(); try { k.setStyle(s) } catch (_) { k.set('#888888') } return k }
    C = { txt: c(t.txt), rest: c(t.accent), hot: c(t.danger), collider: c(t.muted), ground: c(t.bg).lerp(c(t.line), 0.6) }
    scaleEl.innerHTML = `0 %<i style="background:linear-gradient(90deg,${esc(t.accent)},${esc(t.danger)})"></i>${num(top * 100, 2)} % stretch`
    build(); fit()
    st.canvas.addEventListener('pointerdown', onDown); st.canvas.addEventListener('pointermove', onMove); st.canvas.addEventListener('pointerup', onUp); st.canvas.addEventListener('pointercancel', onUp); st.canvas.addEventListener('wheel', onWheel, { passive: false }); st.canvas.addEventListener('keydown', onKey)
    if (!engine && opts.refusal) banner.textContent = opts.refusal.error + ' (' + opts.refusal.code + '). The scene is drawn at rest.'
    note.textContent = st.info.notice || ''
    bar(); renderCard(); draw()
    return { ok: true, info: st.info }
  })()
  bar()
  return Object.assign(api, { ready })
}
