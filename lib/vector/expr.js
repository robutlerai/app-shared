/**
 * expr.js — the tiny expression language behind SMART COMPONENTS.
 *
 * A component can carry rules like `$state == "error"` or `$count > 99`, and
 * those strings arrive from libraries other people published. So this is a
 * real parser over a closed grammar, never `eval` or `new Function`:
 *
 *   values      42 · 1.5 · "text" · 'text' · true · false · null
 *   references  $name          (looked up in the scope object)
 *   unary       - !
 *   arithmetic  * / % + -
 *   comparison  < <= > >= == !=
 *   logic       && ||          (short-circuit)
 *   ternary     cond ? a : b
 *   grouping    ( )
 *
 * There are no function calls and no member access, so an expression can only
 * read the scope it is handed and return a value. The worst a hostile string
 * can do is be wrong.
 *
 * `evalExpr(src, scope)` returns the value, or `undefined` if the expression
 * does not parse — callers treat that as "rule does not apply" rather than
 * throwing, because a broken rule in a library component must not take the
 * canvas down with it.
 */

const NUM = /^\d+(\.\d+)?/;
const NAME = /^\$[A-Za-z_][\w-]*/;

/** src → token list. Returns null on an illegal character. */
function lex(src) {
  const t = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (c === ' ' || c === '\t' || c === '\n' || c === '\r') { i++; continue; }
    if (c === '"' || c === "'") {
      let j = i + 1, s = '';
      while (j < src.length && src[j] !== c) { s += src[j] === '\\' && j + 1 < src.length ? src[++j] : src[j]; j++; }
      if (j >= src.length) return null;               // unterminated string
      t.push({ k: 'str', v: s }); i = j + 1; continue;
    }
    const rest = src.slice(i);
    const nm = NAME.exec(rest);
    if (nm) { t.push({ k: 'ref', v: nm[0].slice(1) }); i += nm[0].length; continue; }
    const nu = NUM.exec(rest);
    if (nu) { t.push({ k: 'num', v: +nu[0] }); i += nu[0].length; continue; }
    if (/^[A-Za-z_]/.test(c)) {
      const w = /^[A-Za-z_]\w*/.exec(rest)[0];
      if (w === 'true' || w === 'false') t.push({ k: 'bool', v: w === 'true' });
      else if (w === 'null') t.push({ k: 'null' });
      else return null;                                // bare identifiers are not a thing
      i += w.length; continue;
    }
    const two = rest.slice(0, 2);
    if (['==', '!=', '<=', '>=', '&&', '||'].includes(two)) { t.push({ k: 'op', v: two }); i += 2; continue; }
    if ('+-*/%<>!?:()'.includes(c)) { t.push({ k: 'op', v: c }); i++; continue; }
    return null;
  }
  return t;
}

// binding power per binary operator — a plain precedence climb
const BP = { '||': 1, '&&': 2, '==': 3, '!=': 3, '<': 4, '<=': 4, '>': 4, '>=': 4, '+': 5, '-': 5, '*': 6, '/': 6, '%': 6 };

function parse(tokens) {
  let p = 0;
  const peek = () => tokens[p];
  const eat = (v) => { const t = tokens[p]; if (!t || t.k !== 'op' || t.v !== v) throw 0; p++; };
  const primary = () => {
    const t = tokens[p];
    if (!t) throw 0;
    if (t.k === 'num' || t.k === 'str' || t.k === 'bool') { p++; return { k: 'lit', v: t.v }; }
    if (t.k === 'null') { p++; return { k: 'lit', v: null }; }
    if (t.k === 'ref') { p++; return { k: 'ref', v: t.v }; }
    if (t.k === 'op' && (t.v === '-' || t.v === '!')) { p++; return { k: 'un', op: t.v, a: primary() }; }
    if (t.k === 'op' && t.v === '(') { p++; const e = expr(0); eat(')'); return e; }
    throw 0;
  };
  const expr = (min) => {
    let left = primary();
    for (;;) {
      const t = peek();
      if (!t || t.k !== 'op') break;
      if (t.v === '?') {                                // ternary, lowest precedence
        if (min > 0) break;
        p++; const a = expr(0); eat(':'); const b = expr(0);
        left = { k: 'tern', c: left, a, b }; continue;
      }
      const bp = BP[t.v];
      if (!bp || bp < min) break;
      p++;
      left = { k: 'bin', op: t.v, a: left, b: expr(bp + 1) };
    }
    return left;
  };
  const out = expr(0);
  if (p !== tokens.length) throw 0;                     // trailing junk is an error
  return out;
}

const truthy = (v) => !(v === false || v == null || v === 0 || v === '');

function run(node, scope) {
  switch (node.k) {
    case 'lit': return node.v;
    case 'ref': {
      const v = scope ? scope[node.v] : undefined;
      return v === undefined ? null : v;
    }
    case 'un': {
      const a = run(node.a, scope);
      return node.op === '-' ? -(+a) : !truthy(a);
    }
    case 'tern': return truthy(run(node.c, scope)) ? run(node.a, scope) : run(node.b, scope);
    case 'bin': {
      const op = node.op;
      if (op === '&&') return truthy(run(node.a, scope)) ? run(node.b, scope) : false;
      if (op === '||') { const a = run(node.a, scope); return truthy(a) ? a : run(node.b, scope); }
      const a = run(node.a, scope), b = run(node.b, scope);
      switch (op) {
        // `+` concatenates when either side is a string, adds otherwise
        case '+': return (typeof a === 'string' || typeof b === 'string') ? String(a) + String(b) : (+a) + (+b);
        case '-': return (+a) - (+b);
        case '*': return (+a) * (+b);
        case '/': return (+b) === 0 ? 0 : (+a) / (+b);
        case '%': return (+b) === 0 ? 0 : (+a) % (+b);
        // loose by design: a prop typed as text holding "3" should compare
        // equal to the number 3, because that is what an author means
        case '==': return looseEq(a, b);
        case '!=': return !looseEq(a, b);
        case '<': return cmp(a, b) < 0;
        case '<=': return cmp(a, b) <= 0;
        case '>': return cmp(a, b) > 0;
        case '>=': return cmp(a, b) >= 0;
        default: return null;
      }
    }
    default: return null;
  }
}

const looseEq = (a, b) => {
  if (a === b) return true;
  if (a == null || b == null) return a == null && b == null;
  if (typeof a === 'number' || typeof b === 'number') {
    const na = +a, nb = +b;
    if (isFinite(na) && isFinite(nb)) return na === nb;
  }
  return String(a) === String(b);
};
const cmp = (a, b) => {
  const na = +a, nb = +b;
  if (isFinite(na) && isFinite(nb)) return na < nb ? -1 : na > nb ? 1 : 0;
  const sa = String(a), sb = String(b);
  return sa < sb ? -1 : sa > sb ? 1 : 0;
};

const cache = new Map();   // src → AST | null (a parse is pure, so memoise it)

/** Parse + evaluate. `undefined` means the source did not parse. */
export function evalExpr(src, scope) {
  if (typeof src !== 'string' || !src.trim()) return undefined;
  let ast = cache.get(src);
  if (ast === undefined) {
    const tk = lex(src);
    try { ast = tk ? parse(tk) : null; } catch (_) { ast = null; }
    if (cache.size > 500) cache.clear();
    cache.set(src, ast);
  }
  if (!ast) return undefined;
  try { return run(ast, scope); } catch (_) { return undefined; }
}

/** True when `src` is a well-formed expression (for editor validation). */
export function isExpr(src) {
  if (typeof src !== 'string' || !src.trim()) return false;
  const tk = lex(src);
  if (!tk) return false;
  try { parse(tk); return true; } catch (_) { return false; }
}

/** Every `$name` an expression reads — lets a UI show what a rule depends on. */
export function exprRefs(src) {
  const tk = typeof src === 'string' ? lex(src) : null;
  if (!tk) return [];
  return [...new Set(tk.filter((t) => t.k === 'ref').map((t) => t.v))];
}
