/**
 * vars.js — design VARIABLES with modes, aliasing and computed values.
 *
 * Extracted from vector-editor so the video apps get the same engine rather
 * than a second, drifting copy. The store lives in the collab doc's meta under
 * `vars`: `{ modes: ['default','dark'], mode: 'default', vars: { name: { type,
 * values: { <mode>: value } } } }`.
 *
 * A value may be:
 *   - a literal        `#9747ff`, `24`, `cmyk(0,0,0,100)`
 *   - an ALIAS         `$brand`      → another variable, cycle-guarded
 *   - a COMPUTED expr  `=gap * 2 + 4` → arithmetic over other NUMBER variables,
 *     sanitized to digits, spaces and the operators + - * / ( ) . before
 *     evaluation, also cycle-guarded.
 *
 * Legacy `meta.tokens` (a flat `{name: hex}` map) is still read as a fallback
 * so older documents keep resolving.
 */

import { parseCmykLiteral, cmykToRgb } from './color-print.js';

export const HEX_RE = /^#[0-9a-fA-F]{6}$/;

export const EMPTY_VARS = () => ({ modes: ['default'], mode: 'default', vars: {} });

/**
 * `metaGet(key)` / `metaSet(key, value)` bridge to the host's collab meta.
 * Returns the `varsApi` shape the shared inspector expects.
 */
export function createVars({ metaGet, metaSet }) {
  const get = () => {
    const v = metaGet('vars');
    return v && typeof v === 'object' ? v : EMPTY_VARS();
  };

  const resolve = (name, seen, modeOverride) => {
    const V = get();
    const rec = V.vars && V.vars[name];
    if (!rec) { const t = (metaGet('tokens') || {})[name]; return typeof t === 'string' ? t : null; }
    const mode = modeOverride && V.modes.includes(modeOverride) ? modeOverride
      : (V.mode && V.modes.includes(V.mode) ? V.mode : (V.modes[0] || 'default'));
    let val = rec.values ? (rec.values[mode] != null ? rec.values[mode] : rec.values[V.modes[0] || 'default']) : null;
    seen = seen || new Set();
    if (typeof val === 'string' && val[0] === '$') {
      if (seen.has(name)) return null; // alias cycle
      seen.add(name);
      return resolve(val.slice(1), seen);
    }
    // COMPUTED values (the thing Figma cannot do): "=space * 2 + 4" —
    // $refs and bare names resolve to other NUMBER variables first, then a
    // sanitized arithmetic eval. Cycle-guarded like aliases.
    if (typeof val === 'string' && val[0] === '=') {
      if (seen.has(name)) return null;
      seen.add(name);
      const expr = val.slice(1).replace(/\$?([a-zA-Z][a-zA-Z0-9-]*)/g, (m9, ref) => {
        const rv = resolve(ref, seen);
        return typeof rv === 'number' && isFinite(rv) ? String(rv) : 'NaN';
      });
      if (!/^[-+*/(). 0-9NaN]*$/.test(expr)) return null;
      try { const out = Function('"use strict"; return (' + expr + ')')(); return isFinite(out) ? Math.round(out * 100) / 100 : null; } catch (_) { return null; }
    }
    if (typeof val === 'number' && isFinite(val)) return val;
    if (typeof val === 'string') { const ink = parseCmykLiteral(val); if (ink) return cmykToRgb(ink); }
    return typeof val === 'string' ? val : null;
  };

  return {
    get,
    set: (V) => metaSet('vars', V),
    resolve: (n) => resolve(n),
    /** render-time hook: `setVarResolver(varsApi.resolveRef)` */
    resolveRef: (ref, modeOverride) => resolve(String(ref).replace(/^\$/, ''), null, modeOverride),
    hex: HEX_RE,
  };
}
