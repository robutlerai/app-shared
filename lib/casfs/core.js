// core.js: the CASFS client core (ADR 0063), moved in from the prototype (~/portal-reports/2026-10-26-casfs/casfs/core.mjs).
// The server's twin is lib/casfs/core.ts; the two must agree on every rule (tests/unit/casfs/client-tree.test.ts).
// Shared rules: canonical JSON, hashing, names and paths, chunking, policies,
// named errors. Every other module builds on these; nothing here touches storage.
import { sha256 as sha256Sync } from './sha256.js';

export class CasError extends Error {
  constructor(code, message, args = {}) {
    super(`${code}: ${message}`);
    this.name = 'CasError';
    this.code = code;
    this.args = args;
  }
}

export const DIR_KIND = 'casfs.dir/1';
export const RUN_KIND = 'casfs.run/1';
export const POLICIES = ['cas', 'both', 'local-served', 'local-only'];
// Stricter = fewer places the bytes may go. A weakening needs the person (ADR 0063 section 3).
export const POLICY_RANK = { cas: 0, both: 1, 'local-served': 2, 'local-only': 3 };
export const CHUNK_UNIT = 256 * 1024;
export const CHUNK_DEFAULT = 4 * 1024 * 1024;
export const CHUNK_MAX = 64 * 1024 * 1024;
export const INLINE_CHUNK_HASHES = 1024;
export const LIMITS = { maxNameBytes: 255, maxDepth: 64, maxEntries: 100_000 };
// Mounts (ADR 0063 section 17) nest at most this deep; the server refuses deeper chains at commit too.
export const MAX_MOUNT_DEPTH = 4;
const UUID_LOWER = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const PKG = /^[A-Za-z0-9][A-Za-z0-9._+-]{0,63}$/;
export const isPkgName = (s) => typeof s === 'string' && PKG.test(s);
export const pdkMountPath = (pkg, version) => `pdk/${pkg}@${version}`;
// A mount's source as hostile input; returns exactly the source fields (lib/casfs/core.ts checkMountSource).
export function checkMountSource(s) {
  if (!s || typeof s !== 'object' || Array.isArray(s)) throw new CasError('Cas:ManifestInvalid', 'a mount source is an object');
  if (typeof s.id !== 'string' || !UUID_LOWER.test(s.id)) throw new CasError('Cas:ManifestInvalid', 'a mount source names its project id (lower-case uuid)');
  if (s.kind === 'project') {
    if (Object.keys(s).some((k) => k !== 'kind' && k !== 'id')) throw new CasError('Cas:ManifestInvalid', 'a project mount source is { kind, id }');
    return { kind: 'project', id: s.id };
  }
  if (s.kind === 'pdk') {
    if (Object.keys(s).some((k) => !['kind', 'id', 'pkg', 'version'].includes(k))) throw new CasError('Cas:ManifestInvalid', 'a pdk mount source is { kind, id, pkg, version }');
    if (!isPkgName(s.pkg) || !isPkgName(s.version)) throw new CasError('Cas:ManifestInvalid', 'pkg and version: 1 to 64 of A-Z a-z 0-9 . _ + -, a letter or digit first');
    return { kind: 'pdk', id: s.id, pkg: s.pkg, version: s.version };
  }
  throw new CasError('Cas:ManifestInvalid', "a mount source kind is 'project' or 'pdk'");
}
// A mount entry as hostile input (exactly type, readOnly, root, source).
export function checkMountEntry(e, name = 'mount') {
  if (!e || e.type !== 'mount') throw new CasError('Cas:ManifestInvalid', `${name} is not a mount`);
  if (Object.keys(e).some((k) => !['type', 'readOnly', 'root', 'source'].includes(k))) throw new CasError('Cas:ManifestInvalid', `mount ${name} carries more than type, readOnly, root and source`);
  if (e.readOnly !== true) throw new CasError('Cas:ManifestInvalid', `mount ${name}: readOnly is true`);
  if (!isSha(e.root)) throw new CasError('Cas:ManifestInvalid', `mount ${name} has no root`);
  checkMountSource(e.source);
  return e;
}

export const sha256 = (bytes) => sha256Sync(bytes);
export const isSha = (s) => typeof s === 'string' && /^[0-9a-f]{64}$/.test(s);

// RFC 8785-compatible for the value space manifests use (objects, arrays, strings, safe integers, booleans, null):
// keys sorted by UTF-16 code units, no whitespace. A non-integer number is refused rather than formatted.
export function canon(v) {
  if (v === null || typeof v === 'boolean') return JSON.stringify(v);
  if (typeof v === 'number') {
    if (!Number.isSafeInteger(v)) throw new CasError('Cas:ManifestInvalid', `number ${v} is not a safe integer`);
    return String(v);
  }
  if (typeof v === 'string') return JSON.stringify(v);
  if (Array.isArray(v)) return '[' + v.map(canon).join(',') + ']';
  if (typeof v === 'object') {
    const keys = Object.keys(v).filter((k) => v[k] !== undefined).sort();
    return '{' + keys.map((k) => JSON.stringify(k) + ':' + canon(v[k])).join(',') + '}';
  }
  throw new CasError('Cas:ManifestInvalid', `value of type ${typeof v} cannot be canonical`);
}
export const canonBytes = (v) => new TextEncoder().encode(canon(v));

const enc = new TextEncoder();
// One name (a path segment). Hostile input: refused by name, never repaired.
export function checkName(name) {
  if (typeof name !== 'string' || name.length === 0) throw new CasError('Cas:PathInvalid', 'empty name', { name });
  if (name !== name.normalize('NFC')) throw new CasError('Cas:PathInvalid', `name is not NFC: ${JSON.stringify(name)}`, { name });
  if (name === '.' || name === '..') throw new CasError('Cas:PathInvalid', `name ${name} is reserved`, { name });
  if (/[\/\\\u0000-\u001f\u007f]/.test(name)) throw new CasError('Cas:PathInvalid', `name has a separator or control character: ${JSON.stringify(name)}`, { name });
  if (enc.encode(name).length > LIMITS.maxNameBytes) throw new CasError('Cas:PathInvalid', `name longer than ${LIMITS.maxNameBytes} bytes`, { name });
  return name;
}
// A path: '/'-separated names, leading '/' allowed, no empty segment. Returns the segments.
export function splitPath(path) {
  if (typeof path !== 'string') throw new CasError('Cas:PathInvalid', 'path is not a string');
  const p = path.replace(/^\/+/, '');
  if (p === '') return [];
  const parts = p.split('/');
  if (parts.length > LIMITS.maxDepth) throw new CasError('Cas:PathInvalid', `path deeper than ${LIMITS.maxDepth}`, { path });
  for (const s of parts) checkName(s);
  return parts;
}
export function checkPolicy(p) {
  if (p !== undefined && !POLICIES.includes(p)) throw new CasError('Cas:PolicyInvalid', `unknown policy ${JSON.stringify(p)}`, { policy: p });
  return p;
}
export function checkChunkSize(n) {
  if (!Number.isSafeInteger(n) || n < CHUNK_UNIT || n > CHUNK_MAX || n % CHUNK_UNIT) {
    throw new CasError('Cas:ManifestInvalid', `chunk size ${n} must be a multiple of ${CHUNK_UNIT} between ${CHUNK_UNIT} and ${CHUNK_MAX}`);
  }
  return n;
}
export const chunkCount = (size, cs) => (size === 0 ? 0 : Math.ceil(size / cs));

// Validates one directory manifest object (hostile input from any backend or archive).
export function checkDirManifest(m) {
  if (!m || typeof m !== 'object' || m.kind !== DIR_KIND || typeof m.entries !== 'object' || Array.isArray(m.entries)) {
    throw new CasError('Cas:ManifestInvalid', 'not a casfs.dir/1 manifest');
  }
  const names = Object.keys(m.entries);
  if (names.length > LIMITS.maxEntries) throw new CasError('Cas:ManifestInvalid', `more than ${LIMITS.maxEntries} entries`);
  for (const n of names) {
    checkName(n);
    const e = m.entries[n];
    if (e && e.type === 'mount') { checkMountEntry(e, n); continue; }
    if (e && e.type === 'sealed') continue; // a sealed folder's platform copy: opened only by a key holder
    if (!e || (e.type !== 'file' && e.type !== 'dir')) throw new CasError('Cas:ManifestInvalid', `entry ${n} has no valid type`);
    if (!isSha(e.sha256) && !(e.type === 'file' && e.growing)) throw new CasError('Cas:ManifestInvalid', `entry ${n} has no sha256`);
    checkPolicy(e.policy);
    if (e.type === 'file') {
      if (!Number.isSafeInteger(e.size) || e.size < 0) throw new CasError('Cas:ManifestInvalid', `entry ${n} has a bad size`);
      if (e.chunks) {
        checkChunkSize(e.chunks.size);
        const k = chunkCount(e.size, e.chunks.size);
        if (e.chunks.hashes) {
          if (!Array.isArray(e.chunks.hashes) || e.chunks.hashes.length !== k || !e.chunks.hashes.every(isSha)) {
            throw new CasError('Cas:ManifestInvalid', `entry ${n}: ${k} chunk hashes expected`);
          }
        } else if (!isSha(e.chunks.index)) throw new CasError('Cas:ManifestInvalid', `entry ${n}: chunks need hashes or an index`);
      }
    }
  }
  return m;
}

// The id form of ADR 0060 section 2: a kind prefix, a random 10-char base-36 session tag (letter first), a counter.
let _tag = null, _n = 0;
export function newFileId() {
  if (!_tag) {
    const a = new Uint8Array(10);
    globalThis.crypto.getRandomValues(a);
    _tag = 'abcdefghijklmnopqrstuvwxyz'[a[0] % 26] + [...a.slice(1)].map((b) => (b % 36).toString(36)).join('');
  }
  return 'f' + _tag + (_n++).toString(36);
}

export function concat(parts, total) {
  const out = new Uint8Array(total ?? parts.reduce((a, p) => a + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
