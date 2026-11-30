/**
 * commands-components.js — the COMPONENT command set, shared by every app that
 * has a `scene`.
 *
 * These were inline in vector-editor's command registry, which is why the video
 * apps could render components (the model and renderer are shared) but had no
 * way to CREATE or edit them. They are pure scene operations — readNode /
 * patchNode / addNode / allNodes — so the only host-specific pieces are
 * injected: the variables api, and an optional per-node mode lookup.
 *
 * Returns a plain `{ name: handler }` map; the host registers them into
 * whatever command registry it has. Handlers return `{ ok: true, ... }` or
 * `{ error }` — never throw.
 */

import { deriveInstanceTree } from './render.js';

export function componentCommands({ scene, varsApi, modeOf = null, onVarsChanged = null }) {
  const ok = (o) => ({ ok: true, ...(o || {}) });
  return {
    createComponent: ({ id, name } = {}) => {
      const n = scene.readNode(id); if (!n) return { error: 'no node ' + id };
      if (n.type === 'instance') return { error: 'an instance cannot become a component — detach it first' };
      if (n.type === 'edge') return { error: 'connectors cannot be components' };
      scene.patchNode(id, { component: { key: id, name: String(name || n.name || 'Component').slice(0, 60) } });
      return ok({ id, name: (name || n.name || 'Component') });
    },

    placeInstance: ({ componentId, x = 0, y = 0, parent = null } = {}) => {
      const main = scene.readNode(componentId);
      if (!main || !main.component) return { error: 'no component ' + componentId + ' — createComponent first' };
      // refuse placing INSIDE the main's own subtree (render cycle)
      if (parent) {
        const byId = scene.allNodes();
        let c9 = byId[parent]; const seen9 = new Set();
        while (c9 && !seen9.has(c9.id)) { if (c9.id === componentId) return { error: 'cannot place a component inside itself' }; seen9.add(c9.id); c9 = c9.parent != null ? byId[c9.parent] : null; }
      }
      const nid = scene.addNode({ type: 'instance', instanceOf: componentId, parent, x: +x, y: +y, w: main.w, h: main.h, fills: [], strokes: [], name: (main.component.name || main.name || 'Instance') });
      return ok({ id: nid });
    },

    detachInstance: ({ id } = {}) => {
      const inst = scene.readNode(id);
      if (!inst || inst.type !== 'instance') return { error: 'not an instance' };
      const byId = scene.allNodes();
      const main = byId[inst.instanceOf];
      if (!main) return { error: 'main component is gone' };
      // Copy the tree the INSTANCE ACTUALLY SHOWS — props, rules and the
      // person's own overrides all applied — not the main. Copying the main
      // verbatim silently threw every rule-driven state away: a danger button
      // detached as a primary one, a Galaxy phone came back an iPhone, and a
      // balloon grew back the tail its rules had hidden.
      const kidsOf = (pid) => Object.values(byId)
        .filter((c9) => c9.parent === pid && c9.type !== 'edge')
        .sort((a9, b9) => (a9.order || 0) - (b9.order || 0));
      const treeOf = (nid) => ({ ...byId[nid], children: kidsOf(nid).map((c9) => treeOf(c9.id)) });
      const slotKids = Object.values(byId).filter((c9) => c9.parent === id);
      const derived = deriveInstanceTree(treeOf(inst.instanceOf), inst, slotKids.length > 0);
      const copy = (node, newParent, isRoot) => {
        const { children, component: _c, id: _i, parent: _p, _instCtx: _x, locked: _l, ...rest } = node;
        const nid = scene.addNode({ ...rest, type: node.type, parent: newParent,
          ...(isRoot ? { x: inst.x, y: inst.y, order: inst.order, name: inst.name || rest.name } : {}) }, { capture: false });
        for (const c9 of (children || [])) copy(c9, nid, false);
        return nid;
      };
      const rootNew = copy(derived, inst.parent ?? null, true);
      // slot content = the instance's REAL children: carry them across (same
      // instance-local coordinates → same local coords under the new root)
      for (const cid in byId) {
        const c9 = byId[cid];
        if (c9.parent === id) scene.patchNode(cid, { parent: rootNew }, { capture: false });
      }
      scene.removeNode(id);
      scene.undo.stopCapturing();
      return ok({ id: rootNew });
    },

    exportComponent: ({ id } = {}) => {
      const byId = scene.allNodes();
      const m9 = byId[id];
      if (!m9 || !m9.component) return { error: 'not a main component' };
      // subtree as a portable package: ids stay RELATIVE (parent refs inside
      // the package); importComponent mints fresh ids
      const nodes9 = [];
      const walk = (nid) => {
        const n9 = byId[nid];
        const { children: _ch, ...rest } = n9;
        nodes9.push(rest);
        for (const cid in byId) if (byId[cid].parent === nid && byId[cid].type !== 'edge') walk(cid);
      };
      walk(id);
      // Bundle the VARIABLE definitions the subtree references ($colors in
      // paints + varBinds/variantBinds), chasing aliases, so the component
      // stays themable when installed into another design.
      const refs9 = new Set();
      const noteColor9 = (c9) => { if (typeof c9 === 'string' && c9[0] === '$') refs9.add(c9.slice(1)); };
      for (const n9 of nodes9) {
        (n9.fills || []).forEach((f9) => { noteColor9(f9 && f9.color); ((f9 && f9.stops) || []).forEach((s9) => noteColor9(s9 && s9.color)); });
        (n9.strokes || []).forEach((s9) => noteColor9(s9 && s9.color));
        Object.values(n9.varBinds || {}).forEach((v9) => refs9.add(String(v9).replace(/^\$/, '')));
        Object.values(n9.variantBinds || {}).forEach((v9) => refs9.add(String(v9).replace(/^\$/, '')));
      }
      const V9 = varsApi.get().vars || {};
      const pkgVars9 = {};
      const chase9 = (nm9, depth9) => {
        if (depth9 > 6 || !nm9 || pkgVars9[nm9] || !V9[nm9]) return;
        pkgVars9[nm9] = JSON.parse(JSON.stringify(V9[nm9]));
        Object.values(V9[nm9].values || {}).forEach((v9) => { if (typeof v9 === 'string' && v9[0] === '$') chase9(v9.slice(1), depth9 + 1); });
      };
      refs9.forEach((nm9) => chase9(nm9, 0));
      return ok({ package: { kind: 'vector-component', v: 1, name: (m9.component.name || m9.name || 'Component'), root: id, nodes: nodes9, ...(Object.keys(pkgVars9).length ? { vars: pkgVars9 } : {}) } });
    },

    importComponent: ({ package: pkg, x = 0, y = 0, parent = null } = {}) => {
      if (!pkg || pkg.kind !== 'vector-component' || !Array.isArray(pkg.nodes) || !pkg.root) return { error: 'package must come from exportComponent' };
      if (pkg.nodes.length > 500) return { error: 'package too large (500 nodes cap)' };
      const idMap = {};
      for (const n9 of pkg.nodes) idMap[n9.id] = scene.newId(n9.type || 'rect');
      let rootNew = null;
      for (const n9 of pkg.nodes) {
        const isRoot = n9.id === pkg.root;
        const { id: _i, parent: _p, ...rest } = n9;
        // re-key internal refs: parent, instanceOf (nested), slot targets in props
        // A prop with no target is a LOCAL COMPONENT VARIABLE — leave it alone.
        // Re-keying it would stamp the literal string "undefined" as its target
        // and quietly turn it into a broken bound prop.
        const props9 = rest.component && rest.component.props ? Object.fromEntries(Object.entries(rest.component.props).map(([k9, d9]) => [k9, typeof d9.target === 'string' && d9.target
          ? { ...d9, target: d9.target.split('/').map((s9) => idMap[s9] || s9).join('/') }
          : d9])) : null;
        const nid = scene.addNode({
          ...rest,
          ...(rest.instanceOf ? { instanceOf: idMap[rest.instanceOf] || rest.instanceOf } : {}),
          ...(rest.component ? { component: { ...rest.component, key: idMap[pkg.root], ...(rest.component.lib ? {} : { lib: rest.component.key }), ...(props9 ? { props: props9 } : {}) } } : {}),
          id: idMap[n9.id],
          parent: isRoot ? parent : (idMap[n9.parent] ?? null),
          ...(isRoot ? { x: +x, y: +y } : {}),
        }, { capture: false });
        if (isRoot) rootNew = nid;
      }
      // Merge the package's bundled variables — MISSING names only; the
      // consuming design's own values always win (its theme stays intact).
      let mergedVars = 0;
      if (pkg.vars && typeof pkg.vars === 'object') {
        const V9 = JSON.parse(JSON.stringify(varsApi.get()));
        for (const [nm9, rec9] of Object.entries(pkg.vars)) {
          if (!/^[a-z][a-z0-9-]{0,40}$/i.test(nm9) || V9.vars[nm9] || !rec9 || typeof rec9 !== 'object') continue;
          const vals9 = rec9.values && typeof rec9.values === 'object' ? rec9.values : {};
          for (const m9 of Object.keys(vals9)) if (!V9.modes.includes(m9)) V9.modes.push(m9);
          V9.vars[nm9] = { type: rec9.type === 'number' ? 'number' : rec9.type === 'string' ? 'string' : 'color', values: vals9 };
          mergedVars++;
        }
        if (mergedVars) { varsApi.set(V9); if (onVarsChanged) onVarsChanged(); }
      }
      scene.undo.stopCapturing();
      return ok({ id: rootNew, name: pkg.name, ...(mergedVars ? { mergedVars } : {}) });
    },

    makeVariants: ({ ids, name } = {}) => {
      if (!Array.isArray(ids) || ids.length < 2) return { error: 'ids: >=2 main components' };
      const mains = ids.map((i9) => scene.readNode(i9));
      if (mains.some((m9) => !m9 || !m9.component)) return { error: 'every id must be a main component (createComponent first)' };
      const setKey = ids[0];
      // AXIS VALUES derive from names (Figma-compatible): if every name is
      // "axis=value, axis2=value" pairs those become the axes; else the last
      // /-segment (button/hover → hover); else v1..vn. Existing tags win.
      const pairRe = /^\s*[a-z][a-z0-9-]{0,24}\s*=\s*[^,]+(\s*,\s*[a-z][a-z0-9-]{0,24}\s*=\s*[^,]+)*\s*$/i;
      const allPairs = mains.every((m9) => pairRe.test(String(m9.name || '')));
      const seen9 = new Map();
      const tags = mains.map((m9, ix) => {
        if (m9.component.variants && Object.keys(m9.component.variants).length) return null; // keep
        if (allPairs) {
          const out9 = {};
          String(m9.name).split(',').forEach((kv) => { const [k9, v9] = kv.split('='); out9[k9.trim().toLowerCase()] = v9.trim(); });
          return out9;
        }
        let v9 = String(m9.name || '').split('/').pop().trim() || 'v' + (ix + 1);
        const base9 = v9; let n9 = 2;
        while (seen9.has(v9.toLowerCase())) v9 = base9 + ' ' + n9++;
        seen9.set(v9.toLowerCase(), 1);
        return { state: v9 };
      });
      ids.forEach((i9, ix) => {
        const m9 = mains[ix];
        scene.patchNode(i9, { component: { ...m9.component, set: setKey, ...(tags[ix] ? { variants: tags[ix] } : {}), ...(name ? { name: String(name).slice(0, 60) } : {}) } }, { capture: false });
      });
      scene.undo.stopCapturing();
      return ok({ set: setKey, members: ids.length, variants: mains.map((m9, ix) => tags[ix] || m9.component.variants || {}) });
    },

    renameVariantAxis: ({ componentId, from, to } = {}) => {
      const m0 = scene.readNode(componentId);
      if (!m0 || !m0.component) return { error: 'not a main component' };
      if (!/^[a-z][a-z0-9-]{0,24}$/i.test(String(to || ''))) return { error: 'to: letters/digits/dashes' };
      const setKey = m0.component.set || componentId;
      const byId = scene.allNodes();
      const members = Object.values(byId).filter((m9) => m9.component && (m9.component.set === setKey || m9.id === componentId));
      const fromAx = String(from || '');
      if (!members.some((m9) => m9.component.variants && Object.prototype.hasOwnProperty.call(m9.component.variants, fromAx))) return { error: 'no axis ' + fromAx + ' on this set' };
      if (members.some((m9) => m9.component.variants && Object.prototype.hasOwnProperty.call(m9.component.variants, to))) return { error: 'axis ' + to + ' already exists' };
      let touched = 0;
      for (const m9 of members) {
        const v9 = m9.component.variants || {};
        if (!Object.prototype.hasOwnProperty.call(v9, fromAx)) continue;
        const nv9 = {}; for (const [k9, val9] of Object.entries(v9)) nv9[k9 === fromAx ? to : k9] = val9;
        scene.patchNode(m9.id, { component: { ...m9.component, variants: nv9 } }, { capture: false });
        touched++;
      }
      // instances binding a VARIABLE to the old axis follow the rename
      const memberIds = new Set(members.map((m9) => m9.id));
      for (const n9 of Object.values(byId)) {
        if (n9.type !== 'instance' || !memberIds.has(n9.instanceOf) || !n9.variantBinds || !Object.prototype.hasOwnProperty.call(n9.variantBinds, fromAx)) continue;
        const vb9 = {}; for (const [k9, val9] of Object.entries(n9.variantBinds)) vb9[k9 === fromAx ? to : k9] = val9;
        scene.patchNode(n9.id, { variantBinds: vb9 }, { capture: false });
      }
      scene.undo.stopCapturing();
      return ok({ set: setKey, renamed: touched, from: fromAx, to });
    },

    setVariantProps: ({ id, props } = {}) => {
      const n = scene.readNode(id);
      if (!n || !n.component) return { error: 'not a main component' };
      if (!props || typeof props !== 'object') return { error: 'props: { axis: value } required' };
      const clean = {};
      for (const [k, v] of Object.entries(props)) { if (/^[a-z][a-z0-9-]{0,24}$/i.test(k) && (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean')) clean[k] = String(v); }
      scene.patchNode(id, { component: { ...n.component, variants: { ...(n.component.variants || {}), ...clean } } });
      return ok({ id, variants: clean });
    },

    setInstanceVariant: ({ id, props } = {}) => {
      const inst = scene.readNode(id);
      if (!inst || inst.type !== 'instance') return { error: 'not an instance' };
      if (!props || typeof props !== 'object') return { error: 'props: { axis: value } required' };
      const byId = scene.allNodes();
      const cur = byId[inst.instanceOf];
      if (!cur || !cur.component || !cur.component.set) return { error: 'the main is not part of a variant set (makeVariants first)' };
      const want = { ...(cur.component.variants || {}) };
      for (const [k, v] of Object.entries(props)) want[k] = String(v);
      const target = Object.values(byId).find((m9) => m9.component && m9.component.set === cur.component.set
        && Object.entries(want).every(([k, v]) => String((m9.component.variants || {})[k]) === v));
      if (!target) return { error: 'no variant matches ' + JSON.stringify(want) };
      if (target.id !== inst.instanceOf) {
        // remap overrides by NAME CHAIN: id paths are per-main, so translate
        // each overridden path old-main → target-main via descendant names
        // (unique matches only; unmatched paths are dropped).
        const kidsOf = (pid) => Object.values(byId).filter((c9) => c9.parent === pid && c9.type !== 'edge');
        const pathToNames = (root, path) => {
          const names = []; let cur = root;
          for (const seg of path.split('/')) {
            const c9 = byId[seg];
            if (!c9 || c9.parent !== cur.id) return null;
            names.push(c9.name || c9.type); cur = c9;
          }
          return names;
        };
        const namesToPath = (root, names) => {
          const segs = []; let cur = root;
          for (const nm of names) {
            const matches = kidsOf(cur.id).filter((c9) => (c9.name || c9.type) === nm);
            if (matches.length !== 1) return null;
            segs.push(matches[0].id); cur = matches[0];
          }
          return segs.join('/');
        };
        const remapped = {};
        for (const [pth, ov9] of Object.entries(inst.overrides || {})) {
          if (pth === 'root') { remapped.root = ov9; continue; }
          const names = pathToNames(cur, pth);
          const np = names && namesToPath(target, names);
          if (np) remapped[np] = ov9;
        }
        scene.patchNode(id, { instanceOf: target.id, overrides: Object.keys(remapped).length ? remapped : null });
      }
      return ok({ id, instanceOf: target.id, variants: target.component.variants || {} });
    },

    bindInstanceVariant: ({ id, axis, name = null } = {}) => {
      const inst = scene.readNode(id);
      if (!inst || inst.type !== 'instance') return { error: 'not an instance' };
      if (!/^[a-z][a-z0-9-]{0,24}$/i.test(String(axis || ''))) return { error: 'axis required' };
      const vb = { ...(inst.variantBinds || {}) };
      if (name == null) delete vb[axis];
      else {
        const nm = String(name).replace(/^\$/, '');
        const v = varsApi.resolveRef(nm, modeOf ? modeOf(inst) : null);
        if (typeof v !== 'string') return { error: '$' + nm + ' must resolve to a STRING (the variant value for this axis)' };
        vb[axis] = nm;
      }
      scene.patchNode(id, { variantBinds: Object.keys(vb).length ? vb : null });
      kickVarBindings();
      return ok({ id, variantBinds: vb });
    },

    defineComponentProp: ({ componentId, name, type, target, defaultValue, remove } = {}) => {
      const m9 = scene.readNode(componentId);
      if (!m9 || !m9.component) return { error: 'not a main component' };
      name = String(name || '').trim();
      // Display label, not an identifier — spaces are natural ("Show icon").
      if (!/^[a-z][a-z0-9 -]{0,30}$/i.test(String(name || '').trim())) return { error: 'name: letters, digits, spaces or dashes (starts with a letter)' };
      const props9 = { ...(m9.component.props || {}) };
      if (remove) { delete props9[name]; }
      else if ((type === 'color' || type === 'number' || ((type === 'text' || type === 'boolean') && !target))) {
        // LOCAL COMPONENT VARIABLE: no target — parts inside the component
        // bind to it as $name (colors in any color field, numbers/text/visible
        // via varBinds), and it SHADOWS a doc variable of the same name.
        // Instances carry their own value; the default drives the main.
        if (!/^[a-z][a-z0-9-]{0,40}$/i.test(name)) return { error: 'variable props: letters/digits/dashes, no spaces; parts reference it as $' + name.replace(/\s.*/, '') };
        let dv = defaultValue;
        if (type === 'number') { dv = +dv; if (!isFinite(dv)) return { error: 'defaultValue: a number is required' }; }
        else if (type === 'boolean') dv = !!dv;
        else if (type === 'text') dv = String(dv == null ? '' : dv).slice(0, 400);
        else {
          dv = dv == null ? '#9747ff' : String(dv);
          if (!(dv === 'none' || /^#[0-9a-f]{6}$/i.test(dv) || dv[0] === '$')) return { error: 'defaultValue: a hex color, none, or a $variable' };
        }
        props9[name] = { type, default: dv };
      }
      else {
        if (!['boolean', 'text', 'swap'].includes(type)) return { error: 'type must be boolean|text|swap|color|number' };
        if (typeof target !== 'string' || !target) return { error: 'target: the descendant PATH (childId or childId/grandchildId) the prop drives' };
        props9[name] = { type, target, ...(defaultValue !== undefined ? { default: type === 'boolean' ? !!defaultValue : String(defaultValue) } : {}) };
      }
      scene.patchNode(componentId, { component: { ...m9.component, props: props9 } });
      return ok({ componentId, props: props9 });
    },
  };
}
