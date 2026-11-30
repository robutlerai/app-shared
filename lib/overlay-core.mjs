// [FA-FIT-SHARED-01] (2026-11-09, lane FA-FIT) MOVED HERE from eda/overlay-core.mjs, unchanged in behaviour: the fashion app's Fit view reads
// the same `field` scale, limit colours and legend model as REDA's mech and board overlays (the owner, 2026-11-09: "should we have a
// visualisation of this simulations and issues like we do in reda mech views"; the brief: reuse that core, never a second overlay
// system). eda/overlay-core.mjs re-exports this file so REDA's import sites keep working.
// overlay-core.mjs: one overlay system for the layout and the board, the data side ([OVERLAY-1], 2026-11-05, coordinator [29aae5]).
//
// Why. The owner, 2026-11-05: "can we visualize EM in the layout view like we visualize eg congestion? temperature? ESD? IR drop?
// self-heating? ... for pcb too? ... make sure we get to the bar of figma for hw". The two views each had pieces: the layout a Color by
// menu whose Congestion, IR drop and Temperature were greyed for good, the board a jet-coloured thermal map with no limit on it and a Z0
// tint nothing used. Each analysis drew its own way, so none could be compared with another and none said what was too much. The plan
// (portal-reports 2026-11-05-reda-manual-routing-ux PLAN.md, "One overlay system for IC and PCB") asks for one system: every analysis
// becomes the same thing, a LAYER of items (a wire piece, a via, a tile, a shape, a track) that each carry a value and the limit that
// value is judged against, plus the run it came from. One painter, one legend card, one probe and one finding card read layers, so
// electromigration on a die and impedance on a board look and behave alike.
//
// The colour is limit-relative, never min-to-max: under half the limit an item is not tinted at all (the layer colour shows, so a clean
// design looks clean), from half the limit to the limit it warms from amber to orange, at the limit the hue turns red and a stipple
// marks it so the reading does not depend on colour vision. A value with no limit is "not judged" and says so; it is never coloured as
// if it passed. Two runs of one analysis compare on a diverging scale (better blue, worse red, in fractions of the limit).
//
// The file format is REL-2's reda.overlay/1 (reda-engines docs/overlay-1.md): a JSON header line, then rows [kind, ...columns]. This
// reads it as hostile input: the header's format is checked, every number is finite or the row is skipped and counted, rows are capped,
// unknown kinds are skipped and counted (a later analysis adds a kind; this reader names what it skipped rather than failing).
//
// Pure: no DOM. overlay-view.mjs paints and renders the cards.

export const FORMAT = 'reda.overlay/1'
export const LIMITS = { rows: 3000000, labels: 400000, gridSide: 128, perItemCells: 256, history: 4 }

// geometry of an item: a segment (centre line, half width hw), a rectangle, a point (a via, a gate), all in the view's world units
export const G_SEG = 0, G_RECT = 1, G_PT = 2
// a state item's category (scale 'state'): plain, near its limit, failing, not judged
export const S_OK = 0, S_NEAR = 1, S_FAIL = 2, S_NJ = 3
export const STATE_WORDS = ['passes', 'near its limit', 'fails', 'not judged']

// ---- a layer: columnar, so 600,000 items cost typed arrays and not objects
export function makeLayer (meta, cap) {
  const n0 = Math.max(16, Math.min(cap || 1024, LIMITS.rows))
  const L = Object.assign({ v: 1, scale: 'limit', unit: '', layers: [], labels: [], infos: [], deps: [], run: {}, bind: {} }, meta)
  L.cap = n0; L.n = 0
  L.geom = new Uint8Array(n0); L.x0 = new Float64Array(n0); L.y0 = new Float64Array(n0); L.x1 = new Float64Array(n0); L.y1 = new Float64Array(n0)
  L.hw = new Float32Array(n0); L.val = new Float64Array(n0); L.lim = new Float64Array(n0); L.r = new Float32Array(n0); L.st = new Uint8Array(n0)
  L.label = new Int32Array(n0); L.layer = new Int16Array(n0); L.info = new Int32Array(n0)
  L._lab = new Map(); L._lay = new Map()
  return L
}
function grow (L) {
  const c = Math.min(LIMITS.rows, L.cap * 2); if (c <= L.cap) return false
  for (const k of ['geom', 'x0', 'y0', 'x1', 'y1', 'hw', 'val', 'lim', 'r', 'st', 'label', 'layer', 'info']) { const a = new L[k].constructor(c); a.set(L[k]); L[k] = a }
  L.cap = c; return true
}
const intern = (map, arr, s, max) => { const k = String(s == null ? '' : s); let i = map.get(k); if (i == null) { if (arr.length >= max) return -1; i = arr.length; arr.push(k); map.set(k, i) } return i }
// it: { g, x0, y0, x1, y1, hw, val, lim, st, label, layer, info }. lim null or 0: not judged. Returns the index or -1 when full
export function addItem (L, it) {
  if (L.n >= L.cap && !grow(L)) return -1
  const i = L.n++, lim = it.lim != null && Number.isFinite(it.lim) && it.lim !== 0 ? it.lim : NaN, val = Number.isFinite(it.val) ? it.val : NaN
  L.geom[i] = it.g | 0; L.x0[i] = it.x0; L.y0[i] = it.y0; L.x1[i] = it.x1 == null ? it.x0 : it.x1; L.y1[i] = it.y1 == null ? it.y0 : it.y1; L.hw[i] = it.hw || 0
  L.val[i] = val; L.lim[i] = lim; L.r[i] = it.r != null ? it.r : (Number.isFinite(lim) && Number.isFinite(val) ? Math.abs(val / lim) : NaN)
  L.st[i] = it.st != null ? it.st : stateOfRatio(L.r[i]); L.label[i] = intern(L._lab, L.labels, it.label, LIMITS.labels); L.layer[i] = intern(L._lay, L.layers, it.layer, 4000)
  L.info[i] = it.info != null ? (L.infos.push(it.info) - 1) : -1
  return i
}
export function stateOfRatio (r) { return !Number.isFinite(r) ? S_NJ : r >= 1 ? S_FAIL : r >= 0.5 ? S_NEAR : S_OK }

// counts, the worst item, the extent, the paint order (worst last, so it lands on top) and a grid index for the probe and the culling
export function finishLayer (L) {
  const n = L.n; let over = 0, near = 0, nj = 0, worst = -1, wr = -Infinity, X0 = Infinity, Y0 = Infinity, X1 = -Infinity, Y1 = -Infinity
  for (let i = 0; i < n; i++) {
    const s = L.st[i]; if (s === S_FAIL) over++; else if (s === S_NEAR) near++; else if (s === S_NJ) nj++
    const key = L.scale === 'state' ? s === S_NJ ? 0.5 : s : L.r[i]; if (Number.isFinite(key) && key > wr) { wr = key; worst = i }
    const h = L.hw[i]; const a = Math.min(L.x0[i], L.x1[i]) - h, b = Math.min(L.y0[i], L.y1[i]) - h, c = Math.max(L.x0[i], L.x1[i]) + h, d = Math.max(L.y0[i], L.y1[i]) + h
    if (a < X0) X0 = a; if (b < Y0) Y0 = b; if (c > X1) X1 = c; if (d > Y1) Y1 = d
  }
  L.counts = { total: n, over, near, notJudged: nj, ok: n - over - near - nj }; L.worst = worst; L.bbox = n ? [X0, Y0, X1, Y1] : null
  // paint order by a counting sort over 256 buckets of the rank (a comparator sort of 400,000 items took 1.5 s on garage)
  const B = 256, bk = new Uint8Array(n), cnt = new Uint32Array(B + 1), SR = [0, 128, 255, 64]
  for (let i = 0; i < n; i++) { const r = L.r[i]; const b = L.scale === 'state' ? SR[L.st[i]] : !Number.isFinite(r) ? 0 : Math.min(B - 1, 1 + Math.floor(Math.min(r, 2.5) / 2.5 * (B - 2))); bk[i] = b; cnt[b + 1]++ }
  for (let k = 1; k <= B; k++) cnt[k] += cnt[k - 1]
  const ord = new Uint32Array(n); for (let i = 0; i < n; i++) ord[cnt[bk[i]]++] = i
  L.order = ord; L.index = n ? gridIndex(L) : null
  // the largest value seen, for a legend whose scale must reach past the limit
  let vmax = -Infinity; for (let i = 0; i < n; i++) if (Number.isFinite(L.r[i]) && L.r[i] > vmax) vmax = L.r[i]; L.rmax = Number.isFinite(vmax) ? vmax : null
  delete L._lab; delete L._lay; return L
}
// a uniform grid over the extent: cell -> the items whose box touches it (CSR arrays); an item over too many cells goes to `big`
function gridIndex (L) {
  const [X0, Y0, X1, Y1] = L.bbox, G = LIMITS.gridSide, cw = Math.max((X1 - X0) / G, 1e-9), ch = Math.max((Y1 - Y0) / G, 1e-9)
  const cnt = new Uint32Array(G * G + 1), big = [], span = (i) => { const h = L.hw[i]; return [Math.max(0, Math.floor((Math.min(L.x0[i], L.x1[i]) - h - X0) / cw)), Math.min(G - 1, Math.floor((Math.max(L.x0[i], L.x1[i]) + h - X0) / cw)), Math.max(0, Math.floor((Math.min(L.y0[i], L.y1[i]) - h - Y0) / ch)), Math.min(G - 1, Math.floor((Math.max(L.y0[i], L.y1[i]) + h - Y0) / ch))] }
  for (let i = 0; i < L.n; i++) { const [a, b, c, d] = span(i); if ((b - a + 1) * (d - c + 1) > LIMITS.perItemCells) { big.push(i); continue } for (let y = c; y <= d; y++) for (let x = a; x <= b; x++) cnt[y * G + x + 1]++ }
  for (let k = 1; k <= G * G; k++) cnt[k] += cnt[k - 1]
  const items = new Uint32Array(cnt[G * G]), fill = cnt.slice(0, G * G)
  for (let i = 0; i < L.n; i++) { const [a, b, c, d] = span(i); if ((b - a + 1) * (d - c + 1) > LIMITS.perItemCells) continue; for (let y = c; y <= d; y++) for (let x = a; x <= b; x++) items[fill[y * G + x]++] = i }
  return { X0, Y0, cw, ch, G, start: cnt, items, big }
}
// the items whose box meets the world rectangle (each once)
export function query (L, x0, y0, x1, y1, out) {
  const I = L.index; out = out || []; if (!I) return out
  const a = Math.max(0, Math.floor((Math.min(x0, x1) - I.X0) / I.cw)), b = Math.min(I.G - 1, Math.floor((Math.max(x0, x1) - I.X0) / I.cw)), c = Math.max(0, Math.floor((Math.min(y0, y1) - I.Y0) / I.ch)), d = Math.min(I.G - 1, Math.floor((Math.max(y0, y1) - I.Y0) / I.ch))
  const seen = new Set()
  if (a <= b && c <= d) for (let y = c; y <= d; y++) for (let x = a; x <= b; x++) { const k = y * I.G + x; for (let j = I.start[k]; j < I.start[k + 1]; j++) { const i = I.items[j]; if (!seen.has(i)) { seen.add(i); out.push(i) } } }
  for (const i of I.big) if (!seen.has(i)) out.push(i)
  return out
}
// distance from a world point to an item (0 inside a rectangle; to the centre line for a segment, less its half width)
export function distTo (L, i, x, y) {
  const g = L.geom[i]
  if (g === G_RECT) { const dx = Math.max(Math.min(L.x0[i], L.x1[i]) - x, 0, x - Math.max(L.x0[i], L.x1[i])), dy = Math.max(Math.min(L.y0[i], L.y1[i]) - y, 0, y - Math.max(L.y0[i], L.y1[i])); return Math.hypot(dx, dy) }
  const ax = L.x0[i], ay = L.y0[i], bx = L.x1[i], by = L.y1[i], vx = bx - ax, vy = by - ay, q = vx * vx + vy * vy, t = q > 0 ? Math.max(0, Math.min(1, ((x - ax) * vx + (y - ay) * vy) / q)) : 0
  return Math.max(0, Math.hypot(x - ax - t * vx, y - ay - t * vy) - L.hw[i])
}
// the item under a world point within `tol` world units: the worst of those that are drawn (tinted), else the nearest
export function pick (L, x, y, tol, drawnOnly) {
  let best = -1, bd = Infinity, br = -Infinity
  for (const i of query(L, x - tol, y - tol, x + tol, y + tol)) { if (drawnOnly && !isDrawn(L, i)) continue; const d = distTo(L, i, x, y); if (d > tol) continue; const r = L.scale === 'state' ? [0, 2, 3, 1][L.st[i]] : (Number.isFinite(L.r[i]) ? L.r[i] : -1); if (r > br || (r === br && d < bd)) { best = i; bd = d; br = r } }
  return best
}
// is an item tinted at all: a limit layer tints from half the limit and every not-judged item; a state layer tints all but the passes
export function isDrawn (L, i) { return L.scale === 'magnitude' ? L.r[i] >= 0.02 : L.st[i] !== S_OK }

// ---- colour: limit-relative and perceptual (OKLab interpolation), one table per theme
const srgb2lin = (c) => { c /= 255; return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4) }
const lin2srgb = (c) => 255 * (c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055)
function toOklab ([r, g, b]) { const R = srgb2lin(r), G = srgb2lin(g), B = srgb2lin(b); const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B), m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B), s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B); return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s] }
function fromOklab ([L, a, b]) { const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3, m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3, s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3; return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s].map((c) => Math.round(Math.max(0, Math.min(255, lin2srgb(c))))) }
export function mix (a, b, t) { const A = toOklab(a), B = toOklab(b); return fromOklab([0, 1, 2].map((k) => A[k] + (B[k] - A[k]) * t)) }
const hex = (h) => [1, 3, 5].map((k) => parseInt(h.slice(k, k + 2), 16))
// the stops: amber at half the limit, orange just under it, red at it, a deeper red at twice it. Dark theme lifts lightness so the tint
// reads on the dark sheet; the light theme darkens it so it reads on white. Checked: each stop differs from the next by a clear step in
// OKLab lightness or hue (overlay-core.test.mjs), and the limit is a hue step, not only a lightness one
export const STOPS = {
  light: { half: hex('#e0a800'), under: hex('#e8590c'), at: hex('#d4183d'), twice: hex('#8f0b2a'), better: hex('#2563eb'), worse: hex('#d4183d'), nj: hex('#7c6f9b'), neutral: hex('#94a3b8'), mag0: hex('#a5d8e6'), mag1: hex('#3b2a8c') },
  dark: { half: hex('#ffd43b'), under: hex('#ff922b'), at: hex('#ff4d6d'), twice: hex('#ff8fa3'), better: hex('#60a5fa'), worse: hex('#ff4d6d'), nj: hex('#b4a7d6'), neutral: hex('#94a3b8'), mag0: hex('#164e63'), mag1: hex('#c4b5fd') },
}
// the colour of a ratio (value over limit); null under half the limit (not tinted)
export function colorOf (r, theme) {
  const S = STOPS[theme === 'dark' ? 'dark' : 'light']; if (!Number.isFinite(r)) return S.nj
  if (r < 0.5) return null; if (r < 1) return mix(S.half, S.under, (r - 0.5) / 0.5); return mix(S.at, S.twice, Math.min(1, (r - 1) / 1))
}
// a layer with no limit (scale 'magnitude'): t 0..1 of the layer's own range on a cool single-hue ramp, so it is never read as near a limit
export function magnitudeColor (t, theme) { const S = STOPS[theme === 'dark' ? 'dark' : 'light']; if (!Number.isFinite(t) || t < 0.02) return null; return mix(S.mag0, S.mag1, Math.min(1, t)) }
// the colour of a state; null for a pass
export function stateColor (s, theme) { const S = STOPS[theme === 'dark' ? 'dark' : 'light']; return s === S_FAIL ? S.at : s === S_NEAR ? S.half : s === S_NJ ? S.nj : null }
// compare: d = r(B) - r(A) in fractions of the limit; |d| under 0.05 is not tinted
export function divergingColor (d, theme) { const S = STOPS[theme === 'dark' ? 'dark' : 'light']; if (!Number.isFinite(d) || Math.abs(d) < 0.05) return null; const t = Math.min(1, Math.abs(d) / 0.5); return mix(S.neutral, d > 0 ? S.worse : S.better, 0.35 + 0.65 * t) }
// the legend's bar: n colours from 0 to rTop (the top of the bar is the larger of 1.25 and the worst value, capped at 2)
export function barStops (theme, rTop, n) { const out = []; n = n || 24; for (let k = 0; k <= n; k++) { const r = (k / n) * rTop; out.push({ r, c: colorOf(r, theme) }) } return out }
export const css = (c) => (c ? 'rgb(' + c.join(',') + ')' : 'transparent')

// ---- compare two runs of one analysis: items matched by kind, layer, label and position; d = rB - rA
export function itemKey (L, i) { return L.geom[i] + '|' + L.layers[L.layer[i]] + '|' + L.labels[L.label[i]] + '|' + Math.round(L.x0[i] * 100) + ',' + Math.round(L.y0[i] * 100) + ',' + Math.round(L.x1[i] * 100) + ',' + Math.round(L.y1[i] * 100) }
export function compare (A, B) {
  const at = new Map(); for (let i = 0; i < A.n; i++) at.set(itemKey(A, i), i)
  const d = new Float32Array(B.n); let better = 0, worse = 0, same = 0, added = 0; const seen = new Set()
  for (let i = 0; i < B.n; i++) { const j = at.get(itemKey(B, i)); if (j == null) { d[i] = NaN; added++; continue } seen.add(j); const a = A.r[j], b = B.r[i]; d[i] = Number.isFinite(a) && Number.isFinite(b) ? b - a : NaN; if (!(Math.abs(d[i]) >= 0.05)) same++; else if (d[i] > 0) worse++; else better++ }
  return { d, better, worse, same, added, gone: A.n - seen.size }
}

// ---- bound to its run: the layer keeps the cell and the geometry it was made on; stale when either moved
export function bindState (L, now) {
  if (!L || !now) return { ok: true }
  if (L.bind.cellKey != null && now.cellKey !== L.bind.cellKey) return { cleared: true, why: 'another cell is open' }
  if (L.bind.geomKey != null && now.geomKey != null && now.geomKey !== L.bind.geomKey) return { stale: true, why: 'The layout changed since this run: the colours are the run\'s, not the drawing\'s' }
  if (L.run && L.run.geometry && now.streamSha && L.run.geometry !== now.streamSha) return { stale: true, why: 'This run was made on another stream (' + String(L.run.geometry).slice(0, 12) + ') than the one open (' + String(now.streamSha).slice(0, 12) + ')' }
  return { ok: true }
}

// ---- reda.overlay/1 (REL-2): the header and the rows of each kind as objects named by the header's columns
const isInt = (v) => typeof v === 'number' && Number.isInteger(v)
const num = (v) => (typeof v === 'number' ? v : typeof v === 'string' && /^-?\d+(\.\d+)?([eE][-+]?\d+)?$/.test(v) ? +v : NaN)
export function readHeader (line) {
  let h; try { h = JSON.parse(line) } catch (_) { return { error: 'The first line is not JSON', code: 'Overlay:Header' } }
  if (!h || typeof h !== 'object' || Array.isArray(h)) return { error: 'The first line is not a header', code: 'Overlay:Header' }
  if (h.format !== FORMAT) return { error: 'Not an overlay file (' + FORMAT + '): the header says ' + String(h.format).slice(0, 40), code: 'Overlay:Format' }
  const u = h.units || {}; if (u.xy !== 'dbu' || !isInt(u.dbu) || u.dbu <= 0 || u.dbu > 1e7) return { error: 'The header\'s units are not dbu with a positive dbu per um', code: 'Overlay:Units' }
  if (!h.columns || typeof h.columns !== 'object') return { error: 'The header names no columns', code: 'Overlay:Columns' }
  const columns = {}; for (const [k, v] of Object.entries(h.columns)) if (/^[a-z][a-z0-9_]{0,31}$/.test(k) && Array.isArray(v) && v.length <= 64 && v.every((c) => typeof c === 'string' && c.length <= 40)) columns[k] = v.slice()
  const run = {}; if (h.run && typeof h.run === 'object') for (const [k, v] of Object.entries(h.run)) if (typeof v === 'string' && /^[0-9a-f]{64}$/.test(v) && /^[a-z_]{1,40}$/.test(k)) run[k] = v
  const deps = {}; if (h.deps && typeof h.deps === 'object') for (const [k, v] of Object.entries(h.deps)) if (Array.isArray(v)) deps[k] = v.filter((x) => typeof x === 'string' && x.length <= 80).slice(0, 400)
  const layers = (Array.isArray(h.layers) ? h.layers : []).slice(0, 200).filter((l) => l && typeof l.name === 'string').map((l) => ({ name: l.name.slice(0, 40), kit: typeof l.kit === 'string' ? l.kit.slice(0, 40) : l.name.slice(0, 40), side: l.side === 'back' ? 'back' : 'front' }))
  const die = Array.isArray(h.die) && h.die.length === 4 && h.die.every(isInt) ? h.die.slice() : null
  // optional, proposed to REL-2 (OVERLAY-1 hand-back): when the run was made and the sha256 of the layout it ran on, so a card can name its
  // time and go stale against another stream. Read when present, never required
  const at = typeof h.at === 'string' && !isNaN(Date.parse(h.at)) ? h.at : null, geometry = typeof h.geometry === 'string' && /^[0-9a-f]{64}$/.test(h.geometry) ? h.geometry : null
  return { format: FORMAT, design: typeof h.design === 'string' ? h.design.slice(0, 120) : '', dbu: u.dbu, die, run, deps, layers, columns, at, geometry }
}
// text -> { header, kinds: { kind: [row objects] }, skipped: { kind or reason: count }, rows } ; onRow(kind, obj) streams instead of keeping
export function parseOverlay (text, opts) {
  const o = opts || {}, s = String(text || ''); let p = s.indexOf('\n'); if (p < 0) p = s.length
  const header = readHeader(s.slice(0, p)); if (header.error) return header
  const kinds = {}, skipped = {}, max = o.maxRows || LIMITS.rows; let rows = 0, at = p + 1
  const skip = (k) => { skipped[k] = (skipped[k] || 0) + 1 }
  while (at < s.length) {
    let e = s.indexOf('\n', at); if (e < 0) e = s.length; const line = s.slice(at, e); at = e + 1; if (!line.trim()) continue
    if (rows >= max) { skip('over the row cap'); continue }
    let a; try { a = JSON.parse(line) } catch (_) { skip('not JSON'); continue }
    if (!Array.isArray(a) || typeof a[0] !== 'string') { skip('not a row'); continue }
    const cols = header.columns[a[0]]; if (!cols) { skip(a[0].slice(0, 32)); continue }
    if (a.length !== cols.length + 1) { skip(a[0] + ': wrong column count'); continue }
    const r = {}; for (let k = 0; k < cols.length; k++) r[cols[k]] = a[k + 1] // the row is [its kind, then the header's columns in order]
    rows++; if (o.onRow) o.onRow(a[0], r); else (kinds[a[0]] || (kinds[a[0]] = [])).push(r)
  }
  return { header, kinds, skipped, rows }
}
// [FIELDS-FAIL-04] (2026-11-09) A FIELD: a value over a body (temperature along a cable, tension per segment, IR drop per instance) on its own
// range, not a fraction of a limit. Owner, 2026-11-09: "good overlay (stress, temp, etc, per part/global/etc, in mech/pcb views ...)". A cool
// to hot ramp over [lo, hi] (auto: the run's own range; fixed: stated), the limit, when the field has one, as a tick on the bar, and an item
// past it drawn in the limit's red so "too hot" never depends on where the range happens to end. Same OKLab mixing as the limit ramp.
export const FIELD_STOPS = { light: ['#2f5fd0', '#1aa0b8', '#7cc242', '#f0b400', '#e8590c', '#c2183a'].map(hex), dark: ['#5b8cff', '#2ec4d6', '#8fd65a', '#ffd43b', '#ff922b', '#ff5c7a'].map(hex) }
export function fieldColor (t, theme) { const S = FIELD_STOPS[theme === 'dark' ? 'dark' : 'light']; if (!Number.isFinite(t)) return null; const x = Math.max(0, Math.min(1, t)) * (S.length - 1), a = Math.min(S.length - 2, Math.floor(x)); return mix(S[a], S[a + 1], x - a) }
/** The colour of value v on a field layer's range; past its limit (or under it, for a field where low is bad) the limit's red. */
export function fieldValueColor (L, v, theme) {
  if (!Number.isFinite(v)) return null
  if (Number.isFinite(L.limit) && (L.lowIsBad ? v < L.limit : v > L.limit)) return STOPS[theme === 'dark' ? 'dark' : 'light'].at
  const lo = L.range.lo, hi = L.range.hi, t = hi > lo ? (v - lo) / (hi - lo) : 0.5; return fieldColor(L.lowIsBad ? 1 - t : t, theme)
}
/** A field's range: auto from the values (and the limit, so the tick is on the bar), or the fixed one stated. */
export function fieldRange (values, mode, fixed, limit) {
  if (mode === 'fixed' && fixed && Number.isFinite(fixed.lo) && Number.isFinite(fixed.hi) && fixed.hi > fixed.lo) return { lo: fixed.lo, hi: fixed.hi, mode: 'fixed' }
  let lo = Infinity, hi = -Infinity; for (const v of values || []) if (Number.isFinite(v)) { if (v < lo) lo = v; if (v > hi) hi = v }
  if (!Number.isFinite(lo)) return { lo: 0, hi: 1, mode: 'auto', empty: true }
  if (Number.isFinite(limit)) { lo = Math.min(lo, limit); hi = Math.max(hi, limit) }
  if (hi - lo < 1e-9 * Math.max(1, Math.abs(hi))) { const d = Math.max(Math.abs(hi) * 0.05, 1e-6); lo -= d; hi += d }
  return { lo, hi, mode: 'auto' }
}
export { num as numOf }

// ---- the finding: what a click on a hot spot opens. rows: [label, value]; evidence: the run's hashes; assumptions: the record ids
export function finding (L, i) {
  const raw = L.info[i] >= 0 ? L.infos[L.info[i]] : null, inf = raw && L.infoOf ? L.infoOf(raw) : raw, rows = [['Value', fmtVal(L, L.val[i])]]
  if (Number.isFinite(L.lim[i])) rows.push(['Limit', fmtVal(L, L.lim[i])], ['Limit from', L.limitSource || 'the run'], [L.scale === 'state' ? 'State' : 'Of the limit', L.scale === 'state' ? STATE_WORDS[L.st[i]] : Math.round(L.r[i] * 100) + ' %'])
  else rows.push(['Limit', L.noLimit || 'none stated: not judged'])
  if (inf && Array.isArray(inf.rows)) for (const r of inf.rows.slice(0, 12)) rows.push([String(r[0]), String(r[1])])
  const layerName = L.layers[L.layer[i]]; if (layerName) rows.push(['Layer', layerName])
  return { title: L.labels[L.label[i]] || L.title, rows, state: STATE_WORDS[L.st[i]], run: L.run || {}, evidence: Object.entries((L.run && L.run.hashes) || {}).map(([k, v]) => ({ k, v })), assumptions: (inf && inf.deps) || L.deps || [], box: itemBox(L, i) }
}
export function itemBox (L, i) { const h = L.hw[i]; return { x0: Math.min(L.x0[i], L.x1[i]) - h, y0: Math.min(L.y0[i], L.y1[i]) - h, x1: Math.max(L.x0[i], L.x1[i]) + h, y1: Math.max(L.y0[i], L.y1[i]) + h } }
export function fmtVal (L, v) { if (!Number.isFinite(v)) return 'none'; if (L.fmt) return L.fmt(v); const a = Math.abs(v), t = a >= 100 ? v.toFixed(0) : a >= 10 ? v.toFixed(1) : a >= 1 ? v.toFixed(2) : v.toPrecision(3); return t + (L.unit ? ' ' + L.unit : '') }

// the legend's numbers: the title, the unit line, the limit tick, the worst with its place, the counts, the run line
export function legendModel (L, theme) {
  const top = L.scale === 'limit' ? Math.min(2, Math.max(1.25, (L.rmax || 0) * 1.05)) : 1
  const w = L.worst >= 0 ? L.worst : -1
  return { title: L.title, unit: L.scale === 'limit' ? 'of the limit' : '', scale: L.scale, top, bar: L.scale === 'limit' ? barStops(theme, top, 32) : L.scale === 'magnitude' ? Array.from({ length: 33 }, (_, k) => ({ r: k / 32, c: magnitudeColor(k / 32, theme) })) : L.scale === 'field' ? Array.from({ length: 33 }, (_, k) => ({ r: k / 32, c: fieldColor(L.lowIsBad ? 1 - k / 32 : k / 32, theme) })) : null, range: L.range || null, limit: Number.isFinite(L.limit) ? L.limit : null, lowIsBad: !!L.lowIsBad, scope: L.scope || null, scopes: L.scopes || null, source: L.source || '',
    limitLabel: L.limitLabel || '', limitSource: L.limitSource || '', noLimit: L.noLimit || '', states: L.scale === 'state' ? L.stateWords || STATE_WORDS : null,
    worst: w >= 0 ? { i: w, label: L.labels[L.label[w]] || '', value: fmtVal(L, L.val[w]), limit: Number.isFinite(L.lim[w]) ? fmtVal(L, L.lim[w]) : '', pct: Number.isFinite(L.r[w]) ? Math.round(L.r[w] * 100) : null, state: STATE_WORDS[L.st[w]] } : null,
    counts: L.rowTally ? { ok: L.rowTally.pass, near: 0, over: L.rowTally.fail, notJudged: L.rowTally.nj, total: L.rowTally.pass + L.rowTally.fail + L.rowTally.nj, rows: true } : L.counts, run: L.run || {}, deps: L.deps || [], note: L.note || '' }
}
