/*
 * params.mjs: reda.params/1, a parameter table and its solver. A design is a table of rows, and its geometry reads its numbers from those
 * rows. [PARAMS-01] (2026-11-13, lane FASHION-L4 PAT-PARAMS)
 *
 * SHARED CODE, NEVER SHARED DATA (owner, 2026-11-13). This file is an ALGORITHM that more than one app reuses: the row schema, the formula
 * parser and the solver. It holds no app's names, rules or designs, and it knows nothing of what a row measures. Each app keeps its own
 * designs in its own documents, built on this code: the fashion app's garments (fashion/pattern-params.mjs), and REDA's CAD parts when its
 * CAD view adopts it. Their data never mixes: no design, measurement or row of one app is read or written by the other, and nothing here
 * links documents across apps.
 *
 * THE DRAFTED ROWS ARE THE DOCUMENT. A row's `owner` says who set its value:
 *   given   a value a person or a file supplied;
 *   rule    a value a rule produced; `source` is the rule in words, `expr` the formula when the rule is one;
 *   yours   a hand edit. `drafted` keeps the rule's value beside it, so "back to the draft" is one call (resetRow), and re-solving after
 *           an input changes updates every rule row while leaving the rows the person owns.
 * A hand edit is therefore a row like any other, not a side channel.
 *
 * FORMULAS ARE PARSED, NEVER EVALUATED AS CODE. A table can come from a file, an import, an agent or another person, so `expr` is hostile
 * input: a small recursive-descent parser over numbers, row names, + - * / % ^, comparisons, && || !, cond ? a : b, and a fixed list of
 * functions. No eval, no Function, no property access, bounded length and depth. Arithmetic is plain IEEE double in source order, so a
 * formula written as an app's code wrote it gives the same bits.
 *
 * COLUMNS. `columns` names the value sets (['base'] for one; several for a range of sizes or variants). A row holds `value` for the first
 * column and `values: { col: v }` for the others when they differ; the solver evaluates every formula once per column.
 *
 * FOREIGN NAMES MAP, THEY ARE NOT ADOPTED. `alias: { <system>: name or formula }`: an importer finds a row by another system's name, or
 * evaluates the alias as a formula over that system's names when it measures the thing differently. The table's own names stay its own.
 *
 * Pure, no DOM, no network: the page, a Worker and node tests all load it.
 */

export const PARAMS_SCHEMA = 'reda.params/1'
export const KINDS = Object.freeze(['measure', 'option', 'dim', 'point', 'allowance', 'value'])
export const OWNERS = Object.freeze(['given', 'rule', 'yours'])
export const UNITS = Object.freeze(['mm', 'cm', 'in', 'deg', '%', 'ratio', ''])
// A row name: letters, digits, _ . : and -. A formula can name a row only when it is an identifier (letters, digits, _ and .).
const NAME = /^[A-Za-z_][A-Za-z0-9_.:-]{0,95}$/
const LIMITS = Object.freeze({ rows: 20000, columns: 64, expr: 8000, depth: 64, words: 400 })

const refuse = (code, message, extra = {}) => Object.assign(new Error(message), { code, ...extra })
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
const clone = (v) => JSON.parse(JSON.stringify(v))

// ------------------------------------------------------------------ formulas
const FUNCS = Object.freeze({
  min: [1, 64, (...a) => Math.min(...a)], max: [1, 64, (...a) => Math.max(...a)], abs: [1, 1, Math.abs], sqrt: [1, 1, Math.sqrt],
  round: [1, 1, Math.round], floor: [1, 1, Math.floor], ceil: [1, 1, Math.ceil], pow: [2, 2, Math.pow], hypot: [1, 64, Math.hypot],
  clamp: [3, 3, (x, lo, hi) => Math.min(hi, Math.max(lo, x))], sin: [1, 1, Math.sin], cos: [1, 1, Math.cos], tan: [1, 1, Math.tan],
  asin: [1, 1, Math.asin], acos: [1, 1, Math.acos], atan: [1, 1, Math.atan], atan2: [2, 2, Math.atan2],
  deg: [1, 1, (r) => r * 180 / Math.PI], rad: [1, 1, (d) => d * Math.PI / 180],
  // in degrees, as drawings state angles
  sind: [1, 1, (d) => Math.sin(d * Math.PI / 180)], cosd: [1, 1, (d) => Math.cos(d * Math.PI / 180)], tand: [1, 1, (d) => Math.tan(d * Math.PI / 180)],
  asind: [1, 1, (x) => Math.asin(x) * 180 / Math.PI], acosd: [1, 1, (x) => Math.acos(x) * 180 / Math.PI], atand: [1, 1, (x) => Math.atan(x) * 180 / Math.PI],
  atan2d: [2, 2, (y, x) => (Math.atan2(y, x) * 180) / Math.PI]
})
const CONSTS = Object.freeze({ pi: Math.PI, true: true, false: false })
export const FUNCTIONS = Object.freeze(Object.keys(FUNCS))

function tokenize (src) {
  const t = [], n = src.length; let i = 0
  while (i < n) {
    const c = src[i]
    if (c === ' ' || c === '\t' || c === '\n' || c === '\r') { i++; continue }
    const num = /^(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/.exec(src.slice(i, i + 64))
    if (num) { t.push({ k: 'num', v: parseFloat(num[0]), at: i }); i += num[0].length; continue }
    const id = /^[A-Za-z_][A-Za-z0-9_.]*/.exec(src.slice(i, i + 97))
    if (id) { t.push({ k: 'id', v: id[0], at: i }); i += id[0].length; continue }
    if (c === "'" || c === '"') { const j = src.indexOf(c, i + 1); if (j < 0) throw refuse('Params:BadFormula', 'A text in a formula is not closed: ' + src.slice(i, i + 20)); t.push({ k: 'str', v: src.slice(i + 1, j), at: i }); i = j + 1; continue }
    const two = src.slice(i, i + 2)
    if (['<=', '>=', '==', '!=', '&&', '||'].includes(two)) { t.push({ k: 'op', v: two, at: i }); i += 2; continue }
    if ('+-*/%^()<>!?:,'.includes(c)) { t.push({ k: 'op', v: c, at: i }); i++; continue }
    throw refuse('Params:BadFormula', 'A formula may hold numbers, row names, + - * / % ^, comparisons, && || !, ? :, and the functions ' + FUNCTIONS.join(', ') + '; it holds "' + c + '" at ' + i)
  }
  return t
}

/** Parses a formula into a tree (refuses by name). Answers { ast, names (the row names it reads) }. */
export function compileExpr (src) {
  if (typeof src !== 'string' || !src.trim()) throw refuse('Params:BadFormula', 'A formula is a non-empty text')
  if (src.length > LIMITS.expr) throw refuse('Params:BadFormula', 'A formula is at most ' + LIMITS.expr + ' characters')
  const T = tokenize(src), names = new Set(); let p = 0, depth = 0
  const peek = () => T[p], eat = (v) => { if (T[p] && T[p].k === 'op' && T[p].v === v) { p++; return true } return false }
  const need = (v) => { if (!eat(v)) throw refuse('Params:BadFormula', 'Expected "' + v + '" ' + (T[p] ? 'at ' + T[p].at : 'at the end') + ' in ' + src) }
  const deeper = () => { if (++depth > LIMITS.depth) throw refuse('Params:BadFormula', 'A formula nests at most ' + LIMITS.depth + ' deep') }
  function expr () { deeper(); const c = or(); if (eat('?')) { const a = expr(); need(':'); const b = expr(); depth--; return { t: '?', c, a, b } } depth--; return c }
  function bin (next, ops) { let l = next(); for (;;) { const k = peek(); if (k && k.k === 'op' && ops.includes(k.v)) { p++; l = { t: 'b', o: k.v, l, r: next() } } else return l } }
  const or = () => bin(and, ['||']), and = () => bin(cmp, ['&&']), cmp = () => bin(add, ['<', '<=', '>', '>=', '==', '!='])
  const add = () => bin(mul, ['+', '-']), mul = () => bin(unary, ['*', '/', '%'])
  function unary () { if (eat('-')) { deeper(); const a = unary(); depth--; return { t: 'neg', a } } if (eat('+')) return unary(); if (eat('!')) { deeper(); const a = unary(); depth--; return { t: 'not', a } } return pow() }
  function pow () { const b = prim(); if (eat('^')) { deeper(); const e = unary(); depth--; return { t: 'b', o: '^', l: b, r: e } } return b }
  function prim () {
    const k = T[p]; if (!k) throw refuse('Params:BadFormula', 'The formula ends too early: ' + src)
    if (k.k === 'num') { p++; return { t: 'n', v: k.v } }
    if (k.k === 'str') { p++; return { t: 'n', v: k.v } }
    if (k.k === 'op' && k.v === '(') { p++; const e = expr(); need(')'); return e }
    if (k.k === 'id') {
      p++
      if (eat('(')) {
        const f = Object.hasOwn(FUNCS, k.v) ? FUNCS[k.v] : null; if (!f) throw refuse('Params:BadFormula', 'No function ' + k.v + '; the functions are ' + FUNCTIONS.join(', '))
        const args = []; if (!eat(')')) { do args.push(expr()); while (eat(',')); need(')') }
        if (args.length < f[0] || args.length > f[1]) throw refuse('Params:BadFormula', k.v + ' takes ' + (f[0] === f[1] ? f[0] : f[0] + ' to ' + f[1]) + ' values, not ' + args.length)
        return { t: 'f', f: k.v, args }
      }
      if (Object.hasOwn(CONSTS, k.v)) return { t: 'n', v: CONSTS[k.v] }
      names.add(k.v); return { t: 'id', v: k.v }
    }
    throw refuse('Params:BadFormula', 'Unexpected "' + k.v + '" at ' + k.at + ' in ' + src)
  }
  const ast = expr()
  if (p !== T.length) throw refuse('Params:BadFormula', 'Unexpected "' + T[p].v + '" at ' + T[p].at + ' in ' + src)
  return { ast, names: [...names] }
}

function run (n, get) {
  switch (n.t) {
    case 'n': return n.v
    case 'id': return get(n.v)
    case 'neg': return -run(n.a, get)
    case 'not': return !run(n.a, get)
    case '?': return run(n.c, get) ? run(n.a, get) : run(n.b, get)
    case 'f': return FUNCS[n.f][2](...n.args.map((a) => run(a, get)))
    case 'b': {
      if (n.o === '&&') return run(n.l, get) && run(n.r, get)
      if (n.o === '||') return run(n.l, get) || run(n.r, get)
      const a = run(n.l, get), b = run(n.r, get)
      switch (n.o) {
        case '+': return a + b; case '-': return a - b; case '*': return a * b; case '/': return a / b; case '%': return a % b
        case '^': return Math.pow(a, b); case '<': return a < b; case '<=': return a <= b; case '>': return a > b; case '>=': return a >= b
        case '==': return a === b; case '!=': return a !== b
      }
    }
  }
  throw refuse('Params:BadFormula', 'Unknown formula node')
}

const CACHE = new Map()
function compiled (src) { let c = CACHE.get(src); if (!c) { c = compileExpr(src); if (CACHE.size > 5000) CACHE.clear(); CACHE.set(src, c) } return c }

/**
 * Evaluates a formula. scope: an object of name -> value, or a function name -> value (undefined for an unknown name). An unknown name
 * is refused with the names it would accept (the closest few), never read as zero.
 */
export function evalExpr (src, scope) {
  const { ast } = compiled(src)
  const get = typeof scope === 'function' ? scope : (k) => (Object.prototype.hasOwnProperty.call(scope, k) ? scope[k] : undefined)
  return run(ast, (k) => {
    const v = get(k)
    if (v === undefined) throw refuse('Params:UnknownName', 'The formula "' + src + '" names ' + k + ', which is not a row' + nearWords(k, typeof scope === 'function' ? [] : Object.keys(scope)), { name: k })
    return v
  })
}
function nearWords (k, have) {
  if (!have.length) return ''
  const lc = k.toLowerCase(), near = have.filter((h) => h.toLowerCase().includes(lc.slice(0, 3)) || lc.includes(h.toLowerCase())).slice(0, 6)
  return '; rows that are: ' + (near.length ? near : have.slice(0, 6)).join(', ') + (have.length > 6 && !near.length ? ' and ' + (have.length - 6) + ' more' : '')
}

// ------------------------------------------------------------------ the document
/** A new table. subject: what it parameterises ({ app, block } or { app, part }); columns: the value sets (sizes), default ['base']. */
export function newParams (subject = {}, columns = ['base']) { return { schema: PARAMS_SCHEMA, subject: { ...subject }, columns: columns.slice(), rows: [] } }

const isVal = (v) => (typeof v === 'number' && Number.isFinite(v)) || typeof v === 'boolean' || (typeof v === 'string' && v.length <= 200)
const words = (v, what) => { if (v == null) return undefined; if (typeof v !== 'string') throw refuse('Params:BadRow', what + ' is words'); return v.slice(0, LIMITS.words) }

/** One row, checked (hostile input). Answers a clean copy. */
export function readRow (r, columns = ['base']) {
  if (!isObj(r)) throw refuse('Params:BadRow', 'A row is an object')
  if (typeof r.name !== 'string' || !NAME.test(r.name)) throw refuse('Params:BadRow', 'A row name is letters, digits and _ . : - (at most 96), starting with a letter: ' + String(r.name).slice(0, 40))
  const kind = r.kind ?? 'value'; if (!KINDS.includes(kind)) throw refuse('Params:BadRow', r.name + ': a row kind is one of ' + KINDS.join(', '))
  const owner = r.owner ?? 'rule'; if (!OWNERS.includes(owner)) throw refuse('Params:BadRow', r.name + ': a row owner is one of ' + OWNERS.join(', '))
  const unit = r.unit ?? ''; if (!UNITS.includes(unit)) throw refuse('Params:BadRow', r.name + ': a unit is one of ' + UNITS.map((u) => u || '(none)').join(', '))
  if (!isVal(r.value) && !(r.value === undefined && r.expr)) throw refuse('Params:BadRow', r.name + ': a value is a finite number, a switch or a short word')
  const o = { name: r.name, kind, value: r.value, unit, owner }
  if (r.expr != null) { if (typeof r.expr !== 'string') throw refuse('Params:BadRow', r.name + ': a formula is text'); compiled(r.expr); o.expr = r.expr }
  if (r.values != null) {
    if (!isObj(r.values)) throw refuse('Params:BadRow', r.name + ': values are per column')
    o.values = {}; for (const [c, v] of Object.entries(r.values)) { if (!columns.includes(c)) throw refuse('Params:BadRow', r.name + ': no column ' + String(c).slice(0, 20) + '; the columns are ' + columns.join(', ')); if (!isVal(v)) throw refuse('Params:BadRow', r.name + ': a value is a finite number, a switch or a short word'); o.values[c] = v }
  }
  if (r.drafted !== undefined) { if (!isVal(r.drafted)) throw refuse('Params:BadRow', r.name + ': the drafted value is a number, a switch or a word'); o.drafted = r.drafted }
  // proportion: where a value is a statistical model's stand-in rather than a supplied one (a short tag), so a person can tell
  for (const k of ['source', 'words', 'group', 'proportion']) { const w = words(r[k], r.name + ': ' + k); if (w !== undefined) o[k] = k === 'proportion' ? w.slice(0, 64) : w }
  for (const k of ['min', 'max']) if (r[k] != null) { if (typeof r[k] !== 'number' || !Number.isFinite(r[k])) throw refuse('Params:BadRow', r.name + ': ' + k + ' is a number'); o[k] = r[k] }
  if (r.choices != null) {
    if (!Array.isArray(r.choices) || r.choices.length > 64) throw refuse('Params:BadRow', r.name + ': choices are a list of at most 64')
    o.choices = r.choices.map((c) => { if (!Array.isArray(c) || !isVal(c[0])) throw refuse('Params:BadRow', r.name + ': a choice is [value, words]'); return [c[0], words(c[1] ?? String(c[0]), 'a choice') ] })
  }
  if (r.alias != null) {
    if (!isObj(r.alias)) throw refuse('Params:BadRow', r.name + ': alias is { system: name or formula }')
    o.alias = {}; for (const [s, a] of Object.entries(r.alias).slice(0, 16)) { if (!/^[a-z][a-z0-9-]{0,31}$/.test(s) || typeof a !== 'string' || !a || a.length > 300) throw refuse('Params:BadRow', r.name + ': an alias is a system name and a foreign name or formula'); o.alias[s] = a }
  }
  return o
}

/** A whole table, checked (hostile input: a file, an agent, a design from the catalogue). Answers a clean copy; refuses by name. */
export function readParams (doc) {
  if (!isObj(doc) || doc.schema !== PARAMS_SCHEMA) throw refuse('Params:BadDoc', 'A parameter table is a ' + PARAMS_SCHEMA + ' document')
  const columns = Array.isArray(doc.columns) && doc.columns.length ? doc.columns : ['base']
  if (columns.length > LIMITS.columns || columns.some((c) => typeof c !== 'string' || !/^[A-Za-z0-9_.-]{1,24}$/.test(c)) || new Set(columns).size !== columns.length) throw refuse('Params:BadDoc', 'Columns are 1 to ' + LIMITS.columns + ' distinct short names')
  if (!Array.isArray(doc.rows) || doc.rows.length > LIMITS.rows) throw refuse('Params:BadDoc', 'Rows are a list of at most ' + LIMITS.rows)
  const seen = new Set(), rows = doc.rows.map((r) => { const o = readRow(r, columns); if (seen.has(o.name)) throw refuse('Params:BadDoc', 'Row ' + o.name + ' twice'); seen.add(o.name); return o })
  const subject = {}; if (isObj(doc.subject)) for (const [k, v] of Object.entries(doc.subject).slice(0, 16)) if (/^[a-z]{1,16}$/.test(k) && typeof v === 'string') subject[k] = v.slice(0, 120)
  const out = { schema: PARAMS_SCHEMA, subject, columns: columns.slice(), rows }
  // where a design came from and under what terms ({ source, licence, design, author, version, commit });
  // short words only, kept so the attribution travels with the table
  if (isObj(doc.provenance)) { const pv = {}; for (const [k, v] of Object.entries(doc.provenance).slice(0, 16)) if (/^[a-z][a-z0-9_]{0,23}$/i.test(k) && (typeof v === 'string' || typeof v === 'number')) pv[k] = String(v).slice(0, 200); out.provenance = pv }
  return out
}

export const rowOf = (doc, name) => doc.rows.find((r) => r.name === name) || null
/** A row's value in a column (the first column is `value`). */
export function valueIn (row, col, columns) { return col === columns[0] || !row.values || !(col in row.values) ? row.value : row.values[col] }
/** name -> value in one column. */
export function scopeOf (doc, col = doc.columns[0]) { const s = {}; for (const r of doc.rows) s[r.name] = valueIn(r, col, doc.columns); return s }

/** Adds or replaces a row (the draft writing its rows). Answers the row. */
export function putRow (doc, row) {
  const o = readRow(row, doc.columns), i = doc.rows.findIndex((r) => r.name === o.name)
  if (i >= 0) doc.rows[i] = o; else doc.rows.push(o)
  return o
}

/**
 * A hand edit: the row's value becomes the person's, owner 'yours', and the rule's value stays beside it as `drafted`. Answers a new
 * table (the old one is unchanged, so one edit is one undo step). A row that is not in the table is refused by name.
 */
export function setRow (doc, name, value, col) {
  const d = clone(doc), r = rowOf(d, name)
  if (!r) throw refuse('Params:NoRow', 'No row ' + name + ' in this table' + nearWords(name, d.rows.map((x) => x.name)))
  if (!isVal(value)) throw refuse('Params:BadRow', name + ': a value is a finite number, a switch or a short word')
  if (typeof r.min === 'number' && typeof value === 'number' && value < r.min) throw refuse('Params:Range', name + ' is at least ' + r.min + ' ' + r.unit)
  if (typeof r.max === 'number' && typeof value === 'number' && value > r.max) throw refuse('Params:Range', name + ' is at most ' + r.max + ' ' + r.unit)
  if (r.choices && !r.choices.some((c) => c[0] === value)) throw refuse('Params:Range', name + ' is one of ' + r.choices.map((c) => c[0]).join(', '))
  if (r.owner === 'rule') r.drafted = valueIn(r, d.columns[0], d.columns)
  if (r.owner !== 'given') r.owner = 'yours'
  if (col && col !== d.columns[0]) { if (!d.columns.includes(col)) throw refuse('Params:NoColumn', 'No column ' + col + '; the columns are ' + d.columns.join(', ')); r.values = { ...(r.values || {}), [col]: value } } else r.value = value
  return d
}

/** Back to the draft: a row the person owns returns to the rule's value and owner. Answers a new table. */
export function resetRow (doc, name) {
  const d = clone(doc), r = rowOf(d, name)
  if (!r) throw refuse('Params:NoRow', 'No row ' + name + ' in this table')
  if (r.owner === 'yours') { if (r.drafted !== undefined) r.value = r.drafted; delete r.drafted; delete r.values; r.owner = 'rule' }
  return d
}

/** The rows a person owns (their hand edits), as a small table that a re-draft re-applies. */
export function ownedRows (doc) { return doc.rows.filter((r) => r.owner === 'yours').map((r) => ({ ...r })) }

/**
 * Solves the table: every rule row with a formula is evaluated over the rows it names, in dependency order, once per column; a row the
 * person owns keeps their value. A cycle and a name that is no row are refused by name. Answers { doc (a new table), order, changed }.
 */
export function solveParams (doc) {
  const d = clone(doc), by = new Map(d.rows.map((r) => [r.name, r])), order = [], state = new Map(), changed = []
  function visit (r, path) {
    const s = state.get(r.name); if (s === 2) return; if (s === 1) throw refuse('Params:Cycle', 'The rows ' + [...path, r.name].join(' -> ') + ' depend on each other')
    state.set(r.name, 1)
    if (r.expr && r.owner === 'rule') for (const n of compiled(r.expr).names) { const q = by.get(n); if (!q) throw refuse('Params:UnknownName', r.name + ': the formula "' + r.expr + '" names ' + n + ', which is not a row' + nearWords(n, [...by.keys()]), { name: n }); visit(q, [...path, r.name]) }
    state.set(r.name, 2); order.push(r.name)
  }
  for (const r of d.rows) visit(r, [])
  for (const col of d.columns) {
    const sc = scopeOf(d, col)
    for (const n of order) {
      const r = by.get(n); if (!r.expr || r.owner !== 'rule') continue
      const v = evalExpr(r.expr, sc)
      if (typeof v === 'number' && !Number.isFinite(v)) throw refuse('Params:NotFinite', n + ': the formula "' + r.expr + '" gives ' + v + ' in column ' + col)
      sc[n] = v
      const was = valueIn(r, col, d.columns)
      if (was !== v) { changed.push({ name: n, col, was, now: v }); if (col === d.columns[0]) r.value = v; else r.values = { ...(r.values || {}), [col]: v } }
    }
  }
  return { doc: d, order, changed }
}

/** Adds a column (a size) copying the first column; set: { row: value } for the rows that differ (the given ones, usually). */
export function addColumn (doc, col, set = {}) {
  const d = clone(doc)
  if (d.columns.includes(col)) throw refuse('Params:BadDoc', 'Column ' + col + ' is there already')
  if (d.columns.length >= LIMITS.columns) throw refuse('Params:BadDoc', 'At most ' + LIMITS.columns + ' columns')
  d.columns.push(col)
  for (const [n, v] of Object.entries(set)) { const r = rowOf(d, n); if (!r) throw refuse('Params:NoRow', 'No row ' + n); r.values = { ...(r.values || {}), [col]: v } }
  return d
}

/**
 * Reads foreign values into the rows by alias. system: the other system's name; foreign: { theirName: value in the row's unit }.
 * An alias that is a formula is evaluated over the foreign names. Answers { values: { ourName: value }, used: [theirNames], missing:
 * [ourNames with an alias the foreign set could not give] }.
 */
export function fromForeign (rows, system, foreign) {
  const values = {}, used = new Set(), missing = []
  for (const r of rows) {
    const a = r.alias && r.alias[system]; if (!a) continue
    if (Object.prototype.hasOwnProperty.call(foreign, a)) { values[r.name] = foreign[a]; used.add(a); continue }
    let c; try { c = compiled(a) } catch (_) { missing.push(r.name); continue }
    if (c.names.length && c.names.every((n) => Object.prototype.hasOwnProperty.call(foreign, n))) { values[r.name] = evalExpr(a, foreign); c.names.forEach((n) => used.add(n)) } else missing.push(r.name)
  }
  return { values, used: [...used], missing }
}

// ------------------------------------------------------------------ the CAD feature tree's variables (reda.feature/1)
/*
 * REDA's CAD part (reda-cad-feature, tree.rs and expr.rs) carries `variables` ({ name, value: number | { expr }, unit }) and
 * `configurations` ({ name, set: { variable: number } }). They are this table by another name: a variable is a row, a configuration is a
 * column. These two calls move ONE part's own table to its feature tree and back, inside the CAD app; they never link two documents.
 *
 * THE TWO FORMULA LANGUAGES DIFFER, AND A SILENT MOVE WOULD CHANGE A PART. The feature engine reads names without dots, + - * / ^ with
 * integer powers, and sqrt abs min max floor ceil round sin cos tan with angles IN DEGREES (its own series, so the browser and native
 * builds give the same bits). Here sin is in radians and sind in degrees. So a formula is rewritten from its parsed tree: names get `_`
 * for `.`, sind/cosd/tand become sin/cos/tan, and anything the engine cannot evaluate (radian trigonometry, %, comparisons, `? :`,
 * the other functions) is refused naming the row and what the engine accepts. Never a guess.
 */
const FEATURE_FUNCS = Object.freeze({ sqrt: 'sqrt', abs: 'abs', min: 'min', max: 'max', floor: 'floor', ceil: 'ceil', round: 'round', sind: 'sin', cosd: 'cos', tand: 'tan' })
const FEATURE_ACCEPTS = 'numbers, names, + - * / and ^ with a whole-number power, and sqrt abs min max floor ceil round, with angles in degrees (sind cosd tand here)'
const featName = (n) => n.replace(/[.:-]/g, '_')
function toFeatureText (n, row) {
  const no = (what) => { throw refuse('Params:NotForFeature', row + ': a CAD part cannot evaluate ' + what + '; it reads ' + FEATURE_ACCEPTS) }
  switch (n.t) {
    case 'n': if (typeof n.v !== 'number') no('a text or a switch'); return n.v < 0 ? '(' + String(n.v) + ')' : String(n.v)
    case 'id': return featName(n.v)
    case 'neg': return '(-' + toFeatureText(n.a, row) + ')'
    case 'f': { const f = FEATURE_FUNCS[n.f]; if (!f) no(n.f + '()' + (/^(sin|cos|tan)$/.test(n.f) ? ' in radians' : '')); return f + '(' + n.args.map((a) => toFeatureText(a, row)).join(', ') + ')' }
    case 'b':
      if (!['+', '-', '*', '/', '^'].includes(n.o)) no('"' + n.o + '"')
      if (n.o === '^' && !(n.r.t === 'n' && Number.isInteger(n.r.v))) no('a power that is not a whole number')
      return '(' + toFeatureText(n.l, row) + ' ' + n.o + ' ' + toFeatureText(n.r, row) + ')'
    default: no(n.t === '?' ? 'a choice (c ? a : b)' : 'a comparison or a switch')
  }
}
const FROM_FEATURE = Object.freeze({ sin: 'sind', cos: 'cosd', tan: 'tand' })
function fromFeatureText (src) {
  const walk = (n) => {
    switch (n.t) {
      case 'n': return n.v < 0 ? '(' + String(n.v) + ')' : String(n.v)
      case 'id': return n.v
      case 'neg': return '(-' + walk(n.a) + ')'
      case 'f': return (FROM_FEATURE[n.f] || n.f) + '(' + n.args.map(walk).join(', ') + ')'
      case 'b': return '(' + walk(n.l) + ' ' + n.o + ' ' + walk(n.r) + ')'
      default: throw refuse('Params:BadFormula', 'A CAD part formula holds only arithmetic and functions: ' + src)
    }
  }
  return walk(compileExpr(src).ast)
}

/** A table as a part's { variables, configurations } (numbers and formulas only; a word or a switch is refused by name). */
export function toFeatureVariables (doc) {
  const seen = new Map(), variables = [], configurations = []
  for (const r of doc.rows) {
    const n = featName(r.name)
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(n)) throw refuse('Params:NotForFeature', r.name + ': a CAD part names a variable with letters, digits and _')
    if (seen.has(n)) throw refuse('Params:NotForFeature', r.name + ' and ' + seen.get(n) + ' are both ' + n + ' in a CAD part')
    seen.set(n, r.name)
    const unit = r.unit === 'deg' ? 'deg' : r.unit
    if (r.expr && r.owner === 'rule') variables.push({ name: n, value: { expr: toFeatureText(compileExpr(r.expr).ast, r.name) }, unit })
    else if (typeof r.value === 'number') variables.push({ name: n, value: r.value, unit })
    else throw refuse('Params:NotForFeature', r.name + ': a CAD part variable is a number or a formula, not ' + JSON.stringify(r.value))
  }
  for (const col of doc.columns.slice(1)) {
    // a configuration sets the given numbers; the formulas solve from them in the part as they do here
    const set = {}; for (const r of doc.rows) if (r.values && col in r.values && !(r.expr && r.owner === 'rule')) set[featName(r.name)] = r.values[col]
    configurations.push({ name: col, set })
  }
  return { variables, configurations }
}

/** A part's variables and configurations as a table (sin, cos and tan, in degrees there, become sind, cosd and tand). */
export function fromFeatureVariables (tree, subject = {}) {
  const confs = Array.isArray(tree && tree.configurations) ? tree.configurations : []
  const d = newParams({ app: 'cad', ...(tree && typeof tree.part === 'string' ? { part: tree.part.slice(0, 60) } : {}), ...subject }, ['base', ...confs.map((c) => String(c.name))])
  for (const v of (tree && tree.variables) || []) {
    const isExpr = v && v.value && typeof v.value === 'object'
    const row = { name: String(v.name), kind: 'dim', unit: UNITS.includes(v.unit) ? v.unit : '', owner: isExpr ? 'rule' : 'given', source: 'a variable of the part' }
    if (isExpr) row.expr = fromFeatureText(String(v.value.expr)); else row.value = v.value
    putRow(d, row)
  }
  for (const c of confs) for (const [k, v] of Object.entries(c.set || {})) { const r = rowOf(d, k); if (r) r.values = { ...(r.values || {}), [String(c.name)]: v } }
  return solveParams(readParams(d)).doc
}
