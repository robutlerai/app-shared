/**
 * commands-variables.js — the VARIABLE command set (define, modes, binding,
 * DTCG import/export), shared by every app that carries a `varsApi`.
 *
 * Extracted from vector-editor so video's variables become scriptable and
 * agent-drivable with the SAME vocabulary. Everything routes through the
 * injected `varsApi` (get/set/resolveRef); `bindVariable` additionally needs
 * the scene (it stamps varBinds on nodes) and re-resolution is delegated to
 * `onVarsChanged`.
 */

import { parseCmykLiteral } from './color-print.js';

// 8 digits carry alpha, which is how a theme expresses a shadow tint
const HEX = /^#[0-9a-fA-F]{3,8}$/;
// mirror of the app-side write-through list (applyVarBindings)
// `shadow.*` reaches into the node's first drop shadow, so ELEVATION can be
// part of a theme rather than baked into each component
const BINDABLE_FIELDS = ['w', 'h', 'x', 'y', 'opacity', 'cornerRadius', 'fontSize', 'gap', 'strokeWidth', 'lineHeight', 'letterSpacing', 'fontFamily', 'text', 'visible',
  'shadow.x', 'shadow.y', 'shadow.blur', 'shadow.color'];

export function variableCommands({ scene, varsApi, modeOf = null, onVarsChanged = null }) {
  const ok = (o) => ({ ok: true, ...(o || {}) });
  const need = (id) => { const n = scene.readNode(id); return n ? null : { error: 'no node ' + id }; };
  return {
    defineVariable: ({ name, values, alias, remove } = {}) => {
      if (!name || !/^[a-z][a-z0-9-]{0,40}$/i.test(String(name))) return { error: 'name: letters/digits/dashes, start with a letter' };
      const V = JSON.parse(JSON.stringify(varsApi.get()));
      if (remove) { delete V.vars[name]; varsApi.set(V); return ok({ name, removed: true }); }
      if (alias != null) {
        const t = String(alias).replace(/^\$/, '');
        if (t === name || !V.vars[t]) return { error: 'alias must name another defined variable' };
        V.vars[name] = { type: 'color', values: Object.fromEntries(V.modes.map((m) => [m, '$' + t])) };
      } else {
        if (!values || typeof values !== 'object') return { error: 'values: { <mode>: #hex | number | =expr } required (or alias)' };
        const vals9 = Object.values(values);
        const isNum = vals9.some((v) => typeof v === 'number' || (typeof v === 'string' && v[0] === '='));
        const isStr = !isNum && vals9.some((v) => typeof v === 'string' && !HEX.test(v) && v[0] !== '$' && !parseCmykLiteral(v)); // ink literals are colors
        const rec = V.vars[name] || { type: isNum ? 'number' : isStr ? 'string' : 'color', values: {} };
        for (const [m, v] of Object.entries(values)) {
          if (!V.modes.includes(m)) return { error: 'unknown mode ' + m + ' — addVariableMode first' };
          const okv = (typeof v === 'number' && isFinite(v))
            || (typeof v === 'string' && v.length <= 200);
          if (!okv) return { error: 'value for ' + m + ' must be #hex, a number, a string, $alias or =expression' };
          rec.values[m] = v;
        }
        V.vars[name] = rec;
      }
      varsApi.set(V);
      return ok({ name, variable: V.vars[name] });
    },

    listVariables: () => { const V = varsApi.get(); return ok({ modes: V.modes, mode: V.mode, variables: V.vars, resolved: Object.fromEntries(Object.keys(V.vars).map((n) => [n, varsApi.resolveRef(n)])) }); },
    addVariableMode: ({ mode, copyFrom } = {}) => {
      if (!mode || !/^[a-z][a-z0-9-]{0,24}$/i.test(String(mode))) return { error: 'mode: letters/digits/dashes' };
      const V = JSON.parse(JSON.stringify(varsApi.get()));
      if (V.modes.includes(mode)) return { error: 'mode exists' };
      V.modes.push(mode);
      const from = copyFrom && V.modes.includes(copyFrom) ? copyFrom : V.modes[0];
      for (const rec of Object.values(V.vars)) if (rec.values && rec.values[from] != null) rec.values[mode] = rec.values[from];
      varsApi.set(V);
      return ok({ modes: V.modes });
    },

    setVariableMode: ({ mode } = {}) => {
      const V = JSON.parse(JSON.stringify(varsApi.get()));
      if (!V.modes.includes(mode)) return { error: 'unknown mode — one of: ' + V.modes.join(', ') };
      V.mode = mode;
      varsApi.set(V);
      return ok({ mode });
    },

    bindVariable: ({ id, field, name = null } = {}) => {
      const e = need(id); if (e) return e;
      if (!BINDABLE_FIELDS.includes(field)) return { error: 'field must be one of: ' + BINDABLE_FIELDS.join(', ') };
      const n = scene.readNode(id);
      const vb = { ...(n.varBinds || {}) };
      if (name == null) { delete vb[field]; }
      else {
        const nm = String(name).replace(/^\$/, '');
        // node passed through so a LOCAL component variable (color/number prop
        // on an enclosing main) validates too — it shadows the doc variable
        const v = varsApi.resolveRef(nm, modeOf ? modeOf(n) : null, n);
        const wantStr = field === 'fontFamily' || field === 'text' || field === 'shadow.color';
        const okType = field === 'visible' ? v != null : (wantStr ? typeof v === 'string' : typeof v === 'number');
        if (!okType) return { error: '$' + nm + ' must resolve to a ' + (field === 'visible' ? 'value (true/false)' : wantStr ? 'STRING' : 'NUMBER (bind colors via $refs in fill/stroke instead)') };
        vb[field] = nm;
      }
      scene.patchNode(id, { varBinds: Object.keys(vb).length ? vb : null });
      onVarsChanged && onVarsChanged();
      return ok({ id, varBinds: vb });
    },

    exportVariables: () => {
      // DTCG-shaped (W3C Design Tokens): $type/$value from the FIRST mode,
      // other modes under $extensions.modes — round-trips with importVariables.
      const V = varsApi.get();
      const first = V.modes[0] || 'default';
      const tokens = {};
      for (const [n9, rec] of Object.entries(V.vars || {})) {
        const t = rec.type || 'color';
        const val = rec.values ? rec.values[first] : null;
        tokens[n9] = { $type: t === 'number' ? 'number' : t === 'string' ? 'string' : 'color', $value: val, ...(V.modes.length > 1 ? { $extensions: { modes: rec.values } } : {}) };
      }
      return ok({ modes: V.modes, tokens });
    },

    importVariables: ({ tokens, merge = true } = {}) => {
      if (!tokens || typeof tokens !== 'object') return { error: 'tokens: { name: { $type, $value, $extensions?.modes? } } required' };
      const V = JSON.parse(JSON.stringify(varsApi.get()));
      if (!merge) V.vars = {};
      let count = 0;
      for (const [n9, tk] of Object.entries(tokens)) {
        if (!/^[a-z][a-z0-9-]{0,40}$/i.test(n9) || !tk || typeof tk !== 'object') continue;
        const modes = tk.$extensions && tk.$extensions.modes && typeof tk.$extensions.modes === 'object' ? tk.$extensions.modes : null;
        const values = modes || { [V.modes[0] || 'default']: tk.$value };
        // string tokens carry things a theme needs that are neither a colour
        // nor a length, above all the font family
        const kind9 = tk.$type === 'number' ? 'number' : tk.$type === 'string' ? 'string' : 'color';
        const rec = { type: kind9, values: {} };
        for (const [m, v] of Object.entries(values)) {
          if (!V.modes.includes(m)) V.modes.push(m);
          const okv = kind9 === 'string'
            ? (typeof v === 'string' && v.length <= 200)
            : (typeof v === 'number' && isFinite(v)) || (typeof v === 'string' && (HEX.test(v) || v[0] === '$' || v[0] === '='));
          if (okv) rec.values[m] = v;
        }
        if (Object.keys(rec.values).length) { V.vars[n9] = rec; count++; }
      }
      varsApi.set(V);
      onVarsChanged && onVarsChanged();
      return ok({ imported: count, modes: V.modes });
    },
  };
}
