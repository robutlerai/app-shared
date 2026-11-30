// merge.js: the three-way merge of a CASFS tree BY PATH (ADR 0063 section 3, ADR 0069 section 5b item 3).
//
// WHY THIS IS ITS OWN MODULE (ADR 0069 P1a, 2026-11-17). Until then the rule lived inside `Project.commit` in tree.js and
// ran only in the browser, where a writer that lost the head's compare-and-swap merges its tree with the new head. Named
// branches, a release that merges the draft it ships, and a remix offered back to its source are merged ON THE SERVER,
// which must apply exactly the same rule, or a merge would give one answer in a window and another in a route. So the
// rule is here once, and both sides import it: tree.js in the browser and a Worker, lib/casfs/merge-tree.ts on the server.
//
// THE RULE. Given three flat trees (path -> entry) for the base, ours and theirs:
//   - a path only theirs changed takes theirs;
//   - a path only ours changed takes ours;
//   - a path both changed to the same entry takes it;
//   - a path both changed differently is asked of `resolve` when the caller gave one (a per-object JSON merge, REDA's
//     views), and is otherwise a CONFLICT named by its path. Nothing is renamed, dropped or silently resolved: the
//     caller raises `Cas:PathConflict` with every conflicting path (`PATH_CONFLICT`, `pathConflictArgs`).
// Two FILE entries are the same when everything but their `id` agrees: the id says which write made the file, not what it
// holds, so two windows that wrote the same bytes agree ([CASFS-PKG], 2026-11-02).
//
// PURE. No DOM, no storage, no hashing, no imports. `resolve` is the only thing awaited. A path's entry is whatever the
// caller's flat tree holds for it (tree.js: manifest entries without their loaded node; the server: manifest entries).

export const PATH_CONFLICT = 'Cas:PathConflict';

const sortKeys = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortKeys(v[k])])) : v);

// What an entry holds, for comparing: a file without its id.
const held = (e) => { if (e && e.type === 'file') { const { id, ...r } = e; return r; } return e; };

/** True when two entries of one path hold the same thing (both absent counts as the same). */
export function sameEntry(x, y) {
  if (x === undefined && y === undefined) return true;
  if (x === undefined || y === undefined) return false;
  return JSON.stringify(sortKeys(held(x))) === JSON.stringify(sortKeys(held(y)));
}

/**
 * Merge `ours` and `theirs` over `base`, each a Map of path -> entry.
 *
 * `resolve(path, { base, mine, theirs })` is the caller's say on a path both sides changed differently. It answers
 * `{ bytes, mediaType }` (merged content the caller then writes at the path), `{ entry }` (one side's entry),
 * `{ remove: true }`, or null (a conflict).
 *
 * Answers `{ merged, conflicts, report, writes }`:
 *   merged    Map of path -> entry, meaningful only when `conflicts` is empty;
 *   conflicts every path both sides changed differently and nobody resolved, in tree order;
 *   report    `{ theirs, mine, both }`: which paths were taken from whom;
 *   writes    `[path, bytes, mediaType]` for each resolved path whose content the caller must write.
 *
 * @param {{ base: Map<string, any>, ours: Map<string, any>, theirs: Map<string, any>, resolve?: ((path: string, sides: { base: any, mine: any, theirs: any }) => any) | null }} sides
 * @returns {Promise<{ merged: Map<string, any>, conflicts: string[], report: { theirs: string[], mine: string[], both: string[] }, writes: any[] }>}
 */
export async function mergePaths({ base, ours, theirs, resolve = null }) {
  const merged = new Map(), conflicts = [], report = { theirs: [], mine: [], both: [] }, writes = [];
  for (const p of new Set([...base.keys(), ...ours.keys(), ...theirs.keys()])) {
    const be = base.get(p), oe = ours.get(p), te = theirs.get(p);
    let v;
    if (sameEntry(oe, be)) { v = te; if (!sameEntry(te, be)) report.theirs.push(p); }
    else if (sameEntry(te, be) || sameEntry(oe, te)) { v = oe; report.mine.push(p); }
    else {
      const m = resolve ? await resolve(p, { base: be, mine: oe, theirs: te }) : null;
      if (!m) { conflicts.push(p); continue; }
      report.both.push(p);
      if (m.remove) continue;
      v = m.entry || oe || te; if (m.bytes) writes.push([p, m.bytes, m.mediaType]);
    }
    if (v !== undefined) merged.set(p, v);
  }
  return { merged, conflicts, report, writes };
}

/** The `args` of the `Cas:PathConflict` a caller raises: the first path, every path, and what the merge took from whom. */
export function pathConflictArgs(conflicts, report, extra = {}) {
  return { path: conflicts[0], paths: conflicts, report, ...extra };
}
