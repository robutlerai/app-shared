/**
 * library-ui-build.js — the build helpers every UI library shares.
 *
 * Four axes belong to the THEME, not to a component: the typeface, the border
 * width, the elevation and the control height. Wiring them here once means a
 * spec author writes `stroke: '$ui-line'` or `lift: true` and the component
 * automatically follows whichever theme pack the document is in.
 */

const bindTo = (api, id, field, name) => api('bindVariable', { id, field, name });

export const R = async (api, o) => {
  const r = await api('addShape', { shape: o.shape || 'rect', parent: o.parent, x: o.x, y: o.y, w: o.w, h: o.h,
    fill: o.fill == null ? 'none' : o.fill, cornerRadius: o.r, name: o.name, stroke: o.stroke, strokeWidth: o.sw,
    ...(o.hidden ? { visible: false } : {}) });
  if (!r || !r.id) return r;
  // A 1px edge is a BORDER and follows the theme; a thicker ring is artwork
  // (a presence dot's cut-out, a slider knob) and must not vanish when a
  // borderless theme sets the border width to 0.
  if (o.stroke && o.stroke !== 'none' && !o.fixedStroke && (o.sw == null || +o.sw === 1)) await bindTo(api, r.id, 'strokeWidth', 'ui-border');
  if (o.lift) {
    await api('setStyle', { id: r.id, effects: [{ type: 'shadow', x: 0, y: 1, blur: 3, color: '#0e121b14' }] });
    await bindTo(api, r.id, 'shadow.x', 'ui-elev-x');
    await bindTo(api, r.id, 'shadow.y', 'ui-elev-y');
    await bindTo(api, r.id, 'shadow.blur', 'ui-elev-blur');
    await bindTo(api, r.id, 'shadow.color', 'ui-shadow');
  }
  if (o.controlH) await bindTo(api, r.id, 'h', 'ui-control-h');
  if (o.rotation) await api('setTransform', { id: r.id, rotation: o.rotation });
  return r;
};

export const T = async (api, o) => {
  const r = await api('addText', { parent: o.parent, x: o.x, y: o.y, w: o.w, text: o.text, fontSize: o.size || 14,
    fontWeight: o.weight || 500, fontFamily: 'Inter', color: o.color, align: o.align, name: o.name, letterSpacing: o.track });
  if (r && r.id) await bindTo(api, r.id, 'fontFamily', 'ui-font-family');
  return r;
};

/**
 * Every component is a frame so it can carry auto-layout later, but a
 * component root must NOT clip: a field flush with the edge would lose the
 * outer half of its border, a focus ring would be shaved, and a lifted menu
 * would have its shadow cut off. The parts are authored to fit (and a test
 * proves it), so clipping buys nothing here.
 */
export const frame = (api, at, w, h, name, fill = '$ui-bg') => api('addFrame', { x: at.x, y: at.y, w, h, fill, clip: false, name });

/**
 * Build one spec, turn it into a component with its props, rules and canvas
 * controls, export the package, and leave the document as it was found.
 */
export async function buildComponent(api, spec, at) {
  const rootId = await spec.build(api, at);
  if (!rootId) return { error: 'build produced nothing' };
  const mk = await api('createComponent', { id: rootId, name: spec.name });
  if (mk && mk.error) return { error: 'createComponent: ' + mk.error };
  // props first — rules and controls both refer to them by name. Targets are
  // resolved INSIDE this subtree: layer names repeat across components.
  const scene = await api('getScene');
  const kidsOf = (p) => scene.nodes.filter((n) => n.parent === p);
  const byName = {};
  (function walk(p) { for (const k of kidsOf(p)) { if (k.name && byName[k.name] == null) byName[k.name] = k.id; walk(k.id); } })(rootId);
  for (const p of (spec.props || [])) {
    const args = { componentId: rootId, name: p.name, type: p.type, defaultValue: p.default };
    if (p.target && byName[p.target]) args.target = byName[p.target];
    const r = await api('defineComponentProp', args);
    if (r && r.error) return { error: 'prop ' + p.name + ': ' + r.error };
  }
  if (spec.rules && spec.rules.length) {
    const r = await api('setComponentRules', { id: rootId, rules: spec.rules });
    if (r && r.error) return { error: 'rules: ' + r.error };
  }
  if (spec.controls && spec.controls.length) {
    const r = await api('setComponentControls', { id: rootId, controls: spec.controls });
    if (r && r.error) return { error: 'controls: ' + r.error };
  }
  // A SLOT makes the component a container: the marked layer's own children
  // are placeholders that step aside once an instance carries real content.
  // That is what turns a phone bezel into something you design INSIDE.
  if (spec.slot && byName[spec.slot]) {
    const r = await api('markSlot', { id: byName[spec.slot], name: spec.slot });
    if (r && r.error) return { error: 'slot: ' + r.error };
  }
  const ex = await api('exportComponent', { id: rootId });
  if (!ex || ex.error || !ex.package) return { error: (ex && ex.error) || 'export failed' };
  await api('deleteNode', { id: rootId });
  return { package: ex.package };
}
