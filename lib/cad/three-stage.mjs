/*
 * three-stage.mjs: one three.js canvas on a page, with the graphics it runs on named. [CADUI-STAGE-01] (2026-11-08, lane CAD-UI)
 *
 * Shared by the 2D sketch view and the soft-body view, in REDA and in the fashion app. three.js comes from the app (opts.THREE, the
 * module namespace of three.webgpu.js 0.186.1 or later): a shared module never carries a second copy of it, and an app that already
 * ships three passes its own.
 *
 * NEVER SILENT (owner, 2026-11-03): a real WebGPU adapter draws on WebGPU and says nothing; no WebGPU draws on three's WebGL2 backend and
 * says "Compatibility graphics (WebGL2)"; a software adapter (SwiftShader, a fallback adapter) says "Software graphics". On a software
 * WebGPU adapter the picture is drawn by three's WebGL2 backend, which the same software rasteriser runs: a WebGPU canvas on a page
 * composited blank under headless Chromium's software adapter (probe of 2026-11-08 on garage, the same finding as
 * eda/mech-view-worker.mjs [MECH3D-WORKER-02]); the notice says Software graphics either way, and `info` says which backend drew.
 * With neither API nothing can draw, and the stage says so by name (Graphics:None).
 */

/** Decide the backend. Answers { backend: 'webgpu' | 'webgl2' | null, software, adapter, notice }. */
export async function chooseGraphics (nav = typeof navigator !== 'undefined' ? navigator : null) {
  let ad = null
  try { ad = nav && nav.gpu ? await nav.gpu.requestAdapter({ powerPreference: 'high-performance' }) : null } catch (_) { ad = null }
  const info = (ad && ad.info) || {}, desc = [info.vendor, info.architecture, info.description].filter(Boolean).join(' ')
  const software = !!(ad && (info.isFallbackAdapter || /swiftshader|llvmpipe|software|lavapipe/i.test(desc)))
  if (ad && !software) return { backend: 'webgpu', software: false, adapter: desc, notice: null }
  let gl2 = false
  try { const c = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(1, 1) : (typeof document !== 'undefined' ? document.createElement('canvas') : null); gl2 = !!(c && c.getContext('webgl2')) } catch (_) { gl2 = false }
  if (!gl2 && !ad) return { backend: null, software: false, adapter: '', notice: 'This browser has neither WebGPU nor WebGL2, so nothing can be drawn here' }
  if (software) return { backend: gl2 ? 'webgl2' : 'webgpu', software: true, adapter: desc || 'software', notice: 'Software graphics' }
  return { backend: 'webgl2', software: false, adapter: '', notice: 'Compatibility graphics (WebGL2)' }
}

/**
 * A canvas in `host` (absolutely filling it) with a renderer, a scene and the camera the caller makes. opts: { THREE, camera(w, h),
 * background (css colour), dpr }. Answers { THREE, renderer, scene, camera, canvas, info, size: [w, h], resize(), render(), destroy() }
 * or throws Graphics:None.
 */
export async function createStage (host, opts = {}) {
  const THREE = opts.THREE; if (!THREE || !THREE.WebGPURenderer) throw Object.assign(new Error('The view needs three.js (WebGPU build)'), { code: 'Graphics:NoThree' })
  const g = await chooseGraphics()
  if (!g.backend) throw Object.assign(new Error(g.notice), { code: 'Graphics:None' })
  const canvas = document.createElement('canvas'); canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block;outline:0;touch-action:none'; canvas.tabIndex = 0
  host.append(canvas)
  const renderer = new THREE.WebGPURenderer({ canvas, antialias: !g.software, alpha: false, forceWebGL: g.backend === 'webgl2' }) // no multisampling on a software rasteriser: it was most of a frame there
  await renderer.init()
  const drew = renderer.backend && renderer.backend.isWebGPUBackend ? 'webgpu' : 'webgl2'
  const dpr = Math.min(2, opts.dpr || (typeof devicePixelRatio !== 'undefined' ? devicePixelRatio : 1))
  renderer.setPixelRatio(dpr)
  const scene = new THREE.Scene()
  const bg = new THREE.Color(opts.background || '#ffffff'); renderer.setClearColor(bg, 1)
  let w = Math.max(1, host.clientWidth), h = Math.max(1, host.clientHeight)
  const camera = opts.camera ? opts.camera(w, h) : new THREE.PerspectiveCamera(30, w / h, 0.1, 1e6)
  renderer.setSize(w, h, false)
  let raf = 0, dirty = false, dead = false
  const st = {
    THREE, renderer, scene, camera, canvas,
    info: { backend: drew, software: g.software, adapter: g.adapter, notice: g.notice, three: THREE.REVISION },
    get size () { return [w, h] },
    resize () { const nw = Math.max(1, host.clientWidth), nh = Math.max(1, host.clientHeight); if (nw === w && nh === h) return false; w = nw; h = nh; renderer.setSize(w, h, false); if (opts.onResize) opts.onResize(w, h); st.render(); return true },
    /** Draw on the next animation frame (several calls in one frame draw once). */
    render () { if (dead) return; dirty = true; if (raf) return; raf = requestAnimationFrame(() => { raf = 0; if (!dirty || dead) return; dirty = false; try { renderer.render(scene, st.camera) } catch (e) { if (opts.onError) opts.onError(e) } }) },
    setBackground (css) { bg.set(css); renderer.setClearColor(bg, 1); st.render() },
    destroy () { dead = true; if (raf) cancelAnimationFrame(raf); try { ro && ro.disconnect() } catch (_) {} try { renderer.dispose() } catch (_) {} canvas.remove() }
  }
  const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => st.resize()) : null; if (ro) ro.observe(host)
  return st
}

/** The app's colour tokens as css strings, read from an element (shared modules have no palette of their own). */
export function tokens (el, names) { const cs = getComputedStyle(el), o = {}; for (const [k, css, dflt] of names) { const v = cs.getPropertyValue(css).trim(); o[k] = v || dflt } return o }
