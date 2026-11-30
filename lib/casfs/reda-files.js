// reda-files.js: what of a REDA document goes into its project files (ADR 0063 section 9, ADR 0060 section 3).
//
// WHY THIS IS ITS OWN MODULE (APPS-CASFS, 2026-11-18, the operator bulk move `cas migrate-projects`). The eda app strips
// the router's route caches from every wire before it writes the project files (`_casForFiles`, [SAVE-1]): `_rg` and
// `_rc` move on every redraw, so a window that only looked used to write its own schematic.json. The server's bulk move
// (scripts/casfs-migrate-projects.ts, lib/casfs/project-move.ts) must write the same files the owner's own menu command
// writes, so the rule is here, once, a plain module with no imports that the app, the script and the tests load.
//
// eda keeps its in-app copy until ADR69-P6 switches it to this module (app.js is a classic script); until then
// tests/unit/casfs/project-move-open-path.test.ts ("reda-files.js is eda's _casForFiles") runs both on the same document and fails on any difference.
//
// Pure: the input is never changed. A document with no cells list comes back as it is. Every key order is kept, so
// `toJson(toTree(JSON.stringify(forFiles(doc))))` stays byte for byte.
export function forFiles(doc) {
  if (!doc || !Array.isArray(doc.cells)) return doc;
  return Object.assign({}, doc, {
    cells: doc.cells.map((c) => {
      if (!c || !Array.isArray(c.wires) || !c.wires.some((w) => w && ('_rg' in w || '_rc' in w))) return c;
      return Object.assign({}, c, {
        wires: c.wires.map((w) => {
          if (!w || !('_rg' in w || '_rc' in w)) return w;
          const { _rg, _rc, ...rest } = w;
          return rest;
        }),
      });
    }),
  });
}
