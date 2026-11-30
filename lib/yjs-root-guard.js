/*
 * yjs-root-guard.js (S-727, 2026-11-18; round 2 the same day): THE ROOT-TYPE BUDGET, IN THE BROWSER.
 *
 * Yjs 13.6.30 scans `doc.share` once for every item it encodes with a root's name (an item whose parent is a root and
 * whose origin and right origin are null), and a document with an `update` listener (every provider, every local
 * store) encodes every transaction. So bytes with many roots cost the tab that applies them O(items x roots): 20,000
 * root maps in one 300 KB update blocked a process for 5.3 s on 2026-11-18. The server runs a patched yjs
 * (patches/yjs@13.6.30.patch, an O(1) lookup); a browser loads yjs from esm.sh, unpatched. The collab pod is the only
 * relay between people and refuses such an update before it applies it (lib/collab/root-budget.ts); this module is the
 * same check for the bytes a tab applies ITSELF from outside the room, today the offline store's merge
 * (collab-offline.js). Bytes the provider receives from the pod are not seen here: the provider has no hook before it
 * applies them, and the pod already refused them.
 *
 * Same constants and the same walk as lib/collab/root-budget.ts (tests/unit/collab/root-budget-parity.test.ts pins
 * both): root names only (per update, and the union per document), decoded with lib0's own settings, no recursion, an
 * early stop at a crossed bound, and bytes it cannot read refused as `Collab:UndecodableUpdate`. Pure and injected:
 * `Y` is the caller's Yjs (one instance per page), nothing is imported.
 */
export const MAX_ROOT_TYPES = 1024
export const MAX_ROOTS_PER_UPDATE = 1024
export const MAX_STORED_ROOT_TYPES = 4 * MAX_ROOT_TYPES
export const TOO_MANY_ROOT_TYPES = 'Collab:TooManyRootTypes'
export const UNDECODABLE_UPDATE = 'Collab:UndecodableUpdate'

/* lib0 0.2.117 `string.utf8TextDecoder`: Yjs reads root names with exactly this */
const LIB0_UTF8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })

/*
 * The v1 walk (the layout is written out in lib/collab/root-budget.ts): calls onRoot(name) for every root-named item;
 * onRoot returning true stops it (the walk then returns false). Throws on bytes it cannot read.
 */
export function scanRootNamesV1 (a, onRoot) {
  let pos = 0
  const len = a.length
  const end = () => new Error('unexpected end of update')
  const u8 = () => { if (pos >= len) throw end(); return a[pos++] }
  const vu = () => { let n = 0, m = 1; while (pos < len) { const r = a[pos++]; n += (r & 127) * m; m *= 128; if (r < 128) return n; if (n > Number.MAX_SAFE_INTEGER) throw new Error('integer out of range') } throw end() }
  const skip = (n) => { if (n > len - pos) throw end(); pos += n }
  const bytes = () => skip(vu())
  let prevStart = -1, prevLen = -1, prevName = ''
  const name = () => {
    const n = vu(); skip(n); const start = pos - n
    if (n === prevLen) { let same = true; for (let i = 0; i < n; i++) if (a[start + i] !== a[prevStart + i]) { same = false; break } if (same) return prevName }
    let s; try { s = LIB0_UTF8.decode(a.subarray(start, pos)) } catch (_) { throw new Error('a root name is not UTF-8') }
    prevStart = start; prevLen = n; prevName = s; return s
  }
  let left = new Float64Array(64), isObj = new Uint8Array(64)
  const skipAny = () => {
    let depth = 0, top = 1
    for (;;) {
      if (depth === 0) { if (top === 0) return; top-- } else { const f = depth - 1; if (isObj[f]) bytes(); if (--left[f] === 0) depth-- }
      const t = 127 - u8()
      switch (t) {
        case 0: case 1: case 6: case 7: break
        case 2: while (u8() >= 128) {} break
        case 3: skip(4); break
        case 4: case 5: skip(8); break
        case 8: bytes(); break
        case 9: case 10: {
          const n = vu(); if (n === 0) break
          if (n > len - pos) throw end()
          if (depth === left.length) { const l2 = new Float64Array(left.length * 2); l2.set(left); left = l2; const o2 = new Uint8Array(isObj.length * 2); o2.set(isObj); isObj = o2 }
          left[depth] = n; isObj[depth] = t === 9 ? 1 : 0; depth++
          break
        }
        case 11: bytes(); break
        default: throw new Error('unknown value type')
      }
      if (depth === 0 && top === 0) return
    }
  }
  const clients = vu()
  for (let c = 0; c < clients; c++) {
    const structs = vu(); vu(); vu()
    for (let i = 0; i < structs; i++) {
      const info = u8(), ref = info & 31
      if (ref === 0 || ref === 10) { vu(); continue }
      if (info & 128) { vu(); vu() }
      if (info & 64) { vu(); vu() }
      if ((info & 192) === 0) {
        if (vu() === 1) { if (onRoot(name()) === true) return false } else { vu(); vu() }
        if (info & 32) bytes()
      }
      switch (ref) {
        case 1: vu(); break
        case 2: { const n = vu(); for (let k = 0; k < n; k++) bytes(); break }
        case 3: case 4: case 5: bytes(); break
        case 6: bytes(); bytes(); break
        case 7: { const t = vu(); if (t === 3 || t === 5) bytes(); else if (t > 6) throw new Error('unknown type ref'); break }
        case 8: { const n = vu(); for (let k = 0; k < n; k++) skipAny(); break }
        case 9: bytes(); skipAny(); break
        default: throw new Error('unknown content ref ' + ref)
      }
    }
  }
  return true
}

/* MAX_ROOTS_PER_UPDATE, or more when the document or the stored bound already allows more (lib/collab/root-budget.ts) */
const perUpdateCap = (rootsBefore, maxRoots) => Math.max(MAX_ROOTS_PER_UPDATE, rootsBefore, maxRoots)

/** Walk `update` (v1 unless opts.v2) against the names `known` for its document; stops at a crossed bound. Throws on bytes it cannot read. */
export function measureUpdate (Y, update, known, opts) {
  const K = known || new Set(), maxRoots = (opts && opts.maxRoots) || MAX_ROOT_TYPES
  const rootsBefore = K.size, names = new Set(), perUpdate = perUpdateCap(rootsBefore, maxRoots)
  let added = 0, items = 0
  const count = (n) => {
    items++
    if (names.has(n)) return false
    names.add(n); if (!K.has(n)) added++
    return names.size > perUpdate || (added > 0 && rootsBefore + added > maxRoots)
  }
  let complete = true
  if (opts && opts.v2) { for (const s of Y.decodeUpdateV2(update).structs) if (typeof s.parent === 'string' && count(s.parent)) { complete = false; break } } else complete = scanRootNamesV1(update, count)
  return { counts: { rootsBefore, rootsAfter: rootsBefore + added, touched: names.size, added, items, complete }, names }
}

/** The bounds on counts. An update that adds no root is never refused for the document's total. */
export function judge (c, maxRoots) {
  const max = maxRoots || MAX_ROOT_TYPES, perUpdate = perUpdateCap(c.rootsBefore, max)
  if (c.touched > perUpdate) return { ok: false, why: 'one update names more than ' + perUpdate + ' root types' }
  if (c.added > 0 && c.rootsAfter > max) return { ok: false, why: 'the document would hold more than ' + max + ' root types' }
  return { ok: true }
}

/** Walk and judge; bytes it cannot read are refused as Collab:UndecodableUpdate. */
export function checkUpdate (Y, update, known, opts) {
  const K = known || new Set()
  let m
  try { m = measureUpdate(Y, update, K, opts) } catch (e) {
    return { ok: false, counts: { rootsBefore: K.size, rootsAfter: K.size, touched: 0, added: 0, items: 0, complete: false }, reason: UNDECODABLE_UPDATE, why: 'the update cannot be read (' + ((e && e.message) || e) + ')' }
  }
  const j = judge(m.counts, opts && opts.maxRoots)
  return j.ok ? { ok: true, counts: m.counts, names: m.names } : { ok: false, counts: m.counts, reason: TOO_MANY_ROOT_TYPES, why: j.why }
}

/** The names a live document holds: `doc.share` plus the structs Yjs holds as pending. */
export function ledgerOf (Y, doc) {
  const names = new Set(doc.share.keys())
  const p = doc.store && doc.store.pendingStructs
  if (p && p.update) { try { for (const s of Y.decodeUpdateV2(p.update).structs) if (typeof s.parent === 'string') names.add(s.parent) } catch (_) {} }
  return names
}

/** Check bytes against a live document before `Y.applyUpdate(doc, update)`. */
export function checkUpdateForDoc (Y, doc, update, opts) { return checkUpdate(Y, update, ledgerOf(Y, doc), opts) }

/** Is a document (a staging copy, say) itself over the stored bound? Check before encoding it. */
export function checkDoc (Y, doc) {
  const roots = ledgerOf(Y, doc).size
  if (roots > MAX_STORED_ROOT_TYPES) return { ok: false, roots, why: 'the document holds ' + roots + ' root types, over ' + MAX_STORED_ROOT_TYPES }
  return { ok: true, roots }
}

export default { MAX_ROOT_TYPES, MAX_ROOTS_PER_UPDATE, MAX_STORED_ROOT_TYPES, TOO_MANY_ROOT_TYPES, UNDECODABLE_UPDATE, scanRootNamesV1, measureUpdate, judge, checkUpdate, ledgerOf, checkUpdateForDoc, checkDoc }
