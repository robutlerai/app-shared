// Self-check of lib/: the rules a release is held to (the platform re-checks them at release).
// - lib/library.json is canonical, names the library "shared", and lists exact npm pins as peers;
// - no module reaches /widgets/shared/ (the portal image) or carries a ?v= cache key on an import;
// - every bare import of a VENDORED package (the ones the platform serves as npm/<package> for this library) is a
//   peer in library.json. Other bare imports (@tiptap/*, @codemirror/*, prosemirror-*, katex...) are mapped by the
//   importing app's own import map today and are only counted here.
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
const LIB = new URL('../lib/', import.meta.url).pathname
const files = []
const walk = (d) => { for (const n of readdirSync(d).sort()) { const a = join(d, n); statSync(a).isDirectory() ? walk(a) : files.push(a) } }
walk(LIB)
let bad = 0
const fail = (m) => { console.error(m); bad++ }
const manifestText = readFileSync(join(LIB, 'library.json'), 'utf8')
const m = JSON.parse(manifestText)
if (m.format !== 'robutler.library/1' || m.name !== 'shared') fail('library.json: format/name')
// A peer pin is the portal's form (lib/widgets/shared-lib-peers.ts NPM_PIN_RE): a version, an optional pre-release,
// and an optional `+esm` label for a CommonJS package served pre-bundled as an ES module (ws is one).
const sorted = Object.fromEntries(Object.keys(m.peers).sort().map((k) => [k, m.peers[k]]))
if (JSON.stringify({ format: m.format, name: m.name, license: m.license, peers: sorted }, null, 2) + '\n' !== manifestText) fail('library.json: not canonical')
for (const [pkg, pin] of Object.entries(m.peers)) if (!new RegExp(`^npm:${pkg.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}@\\d+\\.\\d+\\.\\d+(-[0-9A-Za-z.-]+)?(\\+esm)?$`).test(pin)) fail(`library.json: peer ${pkg}: ${pin}`)
const peerNames = Object.keys(m.peers)
const VENDORED = new Set(['yjs', 'lib0', '@hocuspocus/provider', '@hocuspocus/common', '@lifeomic/attempt'])
const appMapped = new Set()
for (const abs of files) {
  if (!/\.(m?js|css|html?)$/.test(abs)) continue
  const rel = abs.slice(LIB.length)
  // Comments out (block and line), so prose that mentions a path is not read as a reference.
  const t = readFileSync(abs, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/[^\n]*/g, '$1')
  if (/['"`(]\s*\/widgets\/shared\//.test(t)) fail(`${rel}: names /widgets/shared/ (the portal image) in a string`)
  for (const x of t.matchAll(/(?<![.\w$])(?:from|import)\s*\(?\s*(['"`])([^'"`\n]+)\1/g)) {
    const spec = x[2]
    if (spec.includes('?v=') && (spec.startsWith('.') || spec.startsWith('/'))) fail(`${rel}: import with ?v=: ${spec}`)
    if (/^(@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*(\/[A-Za-z0-9._-]+)*$/.test(spec) && !spec.startsWith('@shared/')) {
      const pkg = spec.startsWith('@') ? spec.split('/').slice(0, 2).join('/') : spec.split('/')[0]
      if (VENDORED.has(pkg) && !peerNames.includes(pkg)) fail(`${rel}: bare import ${spec} is a vendored package but not a peer in library.json`)
      else if (!VENDORED.has(pkg)) appMapped.add(pkg)
    }
  }
}
if (bad) { console.error(`${bad} problem(s)`); process.exit(1) }
console.log(`lib/: ${files.length} files, ${peerNames.length} peers: ok; ${appMapped.size} packages mapped by the importing app: ${[...appMapped].sort().join(' ')}`)
