/*
 * pub-safe.mjs: public app data names no host path (S-806, 2026-12-01, lane GARAGE-HEALTH; owner "fix now").
 *
 * WHY. Everything under public/widgets/ ships with the app bundle to every environment, and anyone who opens a demo can
 * read it. Generators and vendoring tools used to copy run records verbatim, and a run record names every file it touched
 * by its absolute path on the build node: /home/<user>/portal-reports/<date-lane>/..., /home/<user>/.cache/<lane>/...,
 * /home/<user>/lanes/<branch>. 54 text files carried such paths (the operator's username and the nodes' directory layout).
 * A path says nothing a reader can use, so a generator writes a NAME instead and refuses to write what still looks like a
 * host path. ARISTA-DEMO's d23r3/pubsafe.py is the model; this is its JavaScript twin for the generators beside the apps.
 *
 * - `scrubHostPaths(text)`: a host path becomes a work-relative name: the portal tree's own public/widgets/ prefix is
 *   dropped (the app-relative path stays), a report folder or lane cache becomes `work/<folder>/...`, anything else
 *   under a home directory becomes `work/<rest>`. Numbers, hashes and verdicts are untouched; only path strings change.
 * - `assertPublicSafe(data, name)`: throws (nothing written) when the bytes still hold `/home/<user>/` or `portal-reports`,
 *   so a path shape the scrub does not know stops the cut instead of shipping.
 * - `publicSafe(data, name)`: scrub (text only) then assert; returns what to write.
 *
 * Not host paths, and left alone: `/home/pyodide/` (Pyodide's in-memory file system inside the notebook worker) and
 * `/home/vscode/` (the user inside a dev container image an upstream template declares). The vitest guard
 * tests/unit/widgets/public-widgets-no-host-paths.test.ts holds every text file under public/widgets/ to the same rule.
 *
 * Pure (no node: imports), so a generator in any folder can import it, and it is safe to serve.
 */

/** Home directories that are not a build host's: the notebook worker's virtual FS and a dev container's user. */
export const VIRTUAL_HOMES = ['pyodide', 'vscode']

const NOT_VIRTUAL = '(?!(?:' + VIRTUAL_HOMES.join('|') + ')/)'
const SUBS = [
  // the portal tree itself: keep the app-relative part (an app file names its sibling, never the checkout)
  [new RegExp('/home/' + NOT_VIRTUAL + '[a-z][a-z0-9_-]*/(?:[A-Za-z0-9._-]+/)*?public/widgets/', 'g'), ''],
  // a lane report folder or a lane cache: work/<folder>/...
  [new RegExp('/home/' + NOT_VIRTUAL + '[a-z][a-z0-9_-]*/(?:portal-reports|\\.cache)/', 'g'), 'work/'],
  // anything else under a home directory (lane worktrees, kit checkouts, tool sources)
  [new RegExp('/home/' + NOT_VIRTUAL + '[a-z][a-z0-9_-]*/', 'g'), 'work/'],
  // a bare mention of the report root (no /home/ before it, e.g. `~/portal-reports/x`)
  [/~\/portal-reports\//g, 'work/'],
]

/** A host path in text becomes a work-relative name. */
export function scrubHostPaths (text) {
  let t = String(text)
  for (const [rx, to] of SUBS) t = t.replace(rx, to)
  return t
}

const HOST = new RegExp('/home/' + NOT_VIRTUAL + '[a-z][a-z0-9_-]*/|portal-reports')

/** The first host-path hit in text, as { at, match, around }, or null. */
export function findHostPath (text) {
  const m = HOST.exec(String(text))
  if (!m) return null
  const s = String(text)
  return { at: m.index, match: m[0], around: s.slice(Math.max(0, m.index - 40), m.index + 80) }
}

const td = typeof TextDecoder === 'function' ? new TextDecoder('utf-8', { fatal: false }) : null
const asText = (data) => (typeof data === 'string' ? data : td ? td.decode(data) : String(data))

/** Throws when data (string or bytes) names a host path. name says which file, for the message. */
export function assertPublicSafe (data, name) {
  const hit = findHostPath(asText(data))
  if (hit) throw new Error('refused: ' + (name || 'public data') + ' contains ' + JSON.stringify(hit.match) + ' (' + JSON.stringify(hit.around) + '): public app data names no host path (S-806)')
  return data
}

/** Scrub (strings only; bytes are checked as they are) and assert. Returns what to write. */
export function publicSafe (data, name) {
  return assertPublicSafe(typeof data === 'string' ? scrubHostPaths(data) : data, name)
}
