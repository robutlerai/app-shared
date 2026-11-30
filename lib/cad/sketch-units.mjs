// sketch-units.mjs: the unit a 2D sketch is SHOWN and typed in. [CADK-UNIT] (2026-11-14, lane CAD-BROWSER; asked by TCAD through the coordinator)
//
// WHY. A reda.sketch/1 document is in millimetres by definition, and stays so: the solver, the CAD kernel and every command read mm. But a cellview
// may draw something whose natural size is micrometres (a TCAD device structure declares sketch_unit "um" beside its sketch): a 2 um gate shown as
// "0.002" is unreadable and a typed "2" would make it a 2 mm gate. So a sketch view may be given a DISPLAY unit: every length it shows (dimension
// labels, the live size while drawing, the cursor, the Inspector's dimensions and fixed points) is converted for showing, and every length typed
// there is converted back to mm before it reaches the document. Angles are never converted. This is general per cellview, not a TCAD case: whoever
// owns the cellview says its unit (a sketch entry's `unit`, or the app's displayUnit hook).
//
// An unknown unit is refused by name (never shown in mm without a word), so a cellview that asks for "µm" spelled another way is told.

export const SKETCH_UNITS = Object.freeze({
  mm: Object.freeze({ id: 'mm', label: 'mm', perMm: 1 }),
  um: Object.freeze({ id: 'um', label: 'µm', perMm: 1000 }),
  nm: Object.freeze({ id: 'nm', label: 'nm', perMm: 1e6 }),
  in: Object.freeze({ id: 'in', label: 'in', perMm: 1 / 25.4 })
})
const ANGLE_KINDS = new Set(['angle', 'arc_angle', 'ellipse_angle'])

/** The display unit for an id; undefined or '' is mm. Answers { ok, unit } or a refusal that names the units it takes. */
export function unitOf (id) {
  if (id === undefined || id === null || id === '') return { ok: true, unit: SKETCH_UNITS.mm }
  if (typeof id === 'string' && Object.prototype.hasOwnProperty.call(SKETCH_UNITS, id)) return { ok: true, unit: SKETCH_UNITS[id] }
  return { ok: false, code: 'Sketch:BadUnit', error: 'A sketch is shown in ' + Object.keys(SKETCH_UNITS).join(', ') + ', not ' + JSON.stringify(id).slice(0, 40) + ': shown in mm' , unit: SKETCH_UNITS.mm }
}
/** Is a constraint of this kind a length (converted) or an angle (not)? */
export const isLength = (kind) => !ANGLE_KINDS.has(kind)
/** A length in mm as shown in the unit; a value typed in the unit back to mm. Exact for mm; for others the inverse of the same factor. */
export const shown = (mm, u) => (u.perMm === 1 ? mm : mm * u.perMm)
export const typed = (v, u) => (u.perMm === 1 ? v : v / u.perMm)
