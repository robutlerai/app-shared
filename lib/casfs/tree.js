// tree.js: a CASFS project (moved in from the prototype's tree.mjs; node-free so it runs in an app's Worker) (ADR 0063 sections 1-3, 6, 8): a Merkle tree of casfs.dir/1 manifests over content-addressed
// blobs, read by path and verified by hash, written through writers that hash as they go and commit on close.
//
//   const p = await Project.open({ local, platform, root, role: 'holder' })
//   await p.write('cells/a/layout.json', bytes, { mediaType, policy })
//   const w = p.createWriter('runs/r1/waves.vcd', { append: true }); await w.write(u8); await w.flush(); await w.close()
//   await p.read('cells/a/layout.json', { offset, length })        // only the chunks covering the range move
//   const root = await p.commit({ heads, projectId })                // compare-and-swap; merges by path on Cas:HeadMoved
//
// Roles. A `holder` is the person's own machine (it has the local backend). A `remote` is anyone else (an agent, another
// device): it never reads a local-only file (Cas:LocalOnly) and reads local-served files only through `relay`
// (served.mjs), which answers Cas:SourceOffline when no holder is online. Reads always verify: a chunk against its hash
// (Cas:ChunkMismatch), a small file against its own hash (Cas:HashMismatch), a manifest against its name.
//
// Mounts (ADR 0063 section 17). A `{ type: 'mount', readOnly: true, root, source }` entry shows another project (or a
// published PDK) as a read-only folder pinned to one root of the source. Reads resolve through it: the Project opens a
// sub-Project over the SOURCE's backends (`mounts.open({ path, source, root })`, which the host answers only for a mount
// this project names, under the person's rights on the source) and delegates stat, list, read, loadTree, lookupSync and
// readSync to it. Anything that would change the inside of a mount is Cas:MountReadOnly; the mount entry itself can be
// renamed or deleted (that is an unmount). `placeMount(path, entry)` puts an entry the host resolved into this tree so it
// commits together with the app's own change. Chains deeper than MAX_MOUNT_DEPTH are Cas:MountDepth, and a chain that
// comes back to a source already in it is Cas:MountCycle. Every file read through a mount is listed in `opened` (and so in
// a run record's inputs) by its full path in this project, and `runRecord` names every mount the run opened.
import { Sha256, toHex, fromHex } from './sha256.js';
import {
  CasError, DIR_KIND, CHUNK_DEFAULT, INLINE_CHUNK_HASHES, MAX_MOUNT_DEPTH, POLICY_RANK, canon, canonBytes, checkDirManifest,
  checkMountEntry, checkPolicy, checkChunkSize, chunkCount, concat, isSha, newFileId, sha256, splitPath,
} from './core.js';
import { mergePaths, pathConflictArgs } from './merge.js'; // the path merge, shared with the server's branch merges (ADR 0069 P1a)

const EMPTY_DIR = { kind: DIR_KIND, entries: {} };
const td = new TextDecoder();

export class Project {
  constructor({ local = null, platform = null, root = null, role = 'holder', relay = null, grant = null,
    chunkSize = CHUNK_DEFAULT, inlineHashes = INLINE_CHUNK_HASHES, cacheBytes = 64 << 20, rootPolicy = 'cas',
    mounts = null, mountDepth = 0, mountChain = [], pathPrefix = '', opened = null, sourceId = null } = {}) {
    Object.assign(this, { local, platform, role, relay, grant, inlineHashes, rootPolicy, mounts, mountDepth, mountChain, pathPrefix, sourceId });
    this.subs = new Map(); // mount path in this project -> { project, entry }
    this.chunkSize = checkChunkSize(chunkSize);
    this.baseRoot = root;
    this.rootNode = null;
    this.manifests = new Map(); // sha -> parsed manifest
    this.cache = new Map(); this.cacheBytes = cacheBytes; this.cacheUsed = 0; // chunk sha -> bytes, LRU by insertion
    this.indexCache = new Map();
    this.opened = opened || []; // every file a mount or reader opened (for run records): { path, sha256, size, policy }; shared with sub-projects
  }
  static async open(opts) { const p = new Project(opts); await p._loadRoot(); return p; }
  async _loadRoot() { this.rootNode = this.baseRoot ? await this._nodeFor(this.baseRoot) : { entries: new Map(), dirty: true }; }

  // ---- blob access, policy-aware ----
  _sources() {
    // A remote never consults a local backend (it has none); a holder prefers its own copy.
    return [this.role === 'holder' ? this.local : null, this.platform].filter(Boolean);
  }
  async _fetch(sha, start, end) {
    let last = null;
    for (const s of this._sources()) {
      try { if (await s.has(sha)) return await s.readRange(sha, start, end); } catch (e) { last = e; }
    }
    throw last && last.code !== 'Cas:NotFound' ? last : new CasError('Cas:NotFound', `blob ${sha} is not in any reachable store`, { sha });
  }
  _fetchSync(sha, start, end) {
    for (const s of this._sources()) {
      if (!s.readRangeSync) continue;
      if (s.hasSync && !s.hasSync(sha)) continue;
      try { return s.readRangeSync(sha, start, end); } catch (e) { if (e.code !== 'Cas:NotFound') throw e; }
    }
    throw new CasError('Cas:NotFound', `blob ${sha} is not in any synchronously reachable store`, { sha });
  }
  _remember(key, bytes) {
    if (this.cache.has(key)) return;
    this.cache.set(key, bytes); this.cacheUsed += bytes.length;
    for (const [k, v] of this.cache) { if (this.cacheUsed <= this.cacheBytes) break; this.cache.delete(k); this.cacheUsed -= v.length; }
  }

  // ---- manifests and nodes ----
  _parseManifest(sha, bytes) {
    if (sha256(bytes) !== sha) throw new CasError('Cas:HashMismatch', `directory manifest does not hash to ${sha}`, { sha });
    let m; try { m = JSON.parse(td.decode(bytes)); } catch { throw new CasError('Cas:ManifestInvalid', `manifest ${sha} is not JSON`); }
    checkDirManifest(m);
    this.manifests.set(sha, m);
    return m;
  }
  async _manifest(sha) {
    if (this.manifests.has(sha)) return this.manifests.get(sha);
    return this._parseManifest(sha, await this._fetch(sha, 0, 16 << 20));
  }
  async _nodeFor(sha) {
    const m = await this._manifest(sha);
    const entries = new Map();
    for (const [name, e] of Object.entries(m.entries)) entries.set(name, { ...e });
    return { entries, dirty: false, sha };
  }
  async _child(node, name, { create = false } = {}) {
    let e = node.entries.get(name);
    if (!e) {
      if (!create) return null;
      e = { type: 'dir', sha256: null, node: { entries: new Map(), dirty: true } };
      node.entries.set(name, e); node.dirty = true;
    }
    if (e.type !== 'dir') throw new CasError('Cas:NotADirectory', `${name} is a file`, { name });
    if (!e.node) e.node = await this._nodeFor(e.sha256);
    return e;
  }
  // Returns [{ node, entry }] from the root to the directory at `segs` (entry = the dir's entry in its parent).
  async _chain(segs, opts = {}) {
    const chain = [{ node: this.rootNode, entry: null }];
    for (let i = 0; i < segs.length; i++) {
      const s = segs[i];
      const m = chain[chain.length - 1].node.entries.get(s);
      if (m && m.type === 'mount') throw this._readOnly(segs.slice(0, i + 1).join('/'));
      const e = await this._child(chain[chain.length - 1].node, s, opts);
      if (!e) throw new CasError('Cas:NotFound', `no directory ${segs.join('/')}`, { path: segs.join('/') });
      chain.push({ node: e.node, entry: e });
    }
    return chain;
  }
  _dirty(chain) { for (const c of chain) c.node.dirty = true; }
  _policyOf(chain, entry) {
    let p = this.rootPolicy;
    for (const c of chain) if (c.entry && c.entry.policy) p = c.entry.policy;
    if (entry && entry.policy) p = entry.policy;
    return p;
  }
  _checkGrant(path, op) {
    if (!this.grant) return;
    const ok = this.grant.ops.includes(op) && this.grant.prefixes.some((pre) => pre === '' || path === pre || path.startsWith(pre.replace(/\/?$/, '/')));
    if (!ok) throw new CasError('Cas:GrantScope', `${op} of ${path} is outside this grant (${this.grant.prefixes.join(', ')})`, { path, op });
  }

  // ---- mounts ----
  _readOnly(path) { return new CasError('Cas:MountReadOnly', `${path} is a mount: nothing inside it can change`, { path }); }
  _full(path) { return this.pathPrefix ? (path ? `${this.pathPrefix}/${path}` : this.pathPrefix) : path; }
  async _mountProject(path, entry) {
    const have = this.subs.get(path);
    if (have && have.entry.root === entry.root && canon(have.entry.source) === canon(entry.source)) return have.project;
    checkMountEntry(entry, path);
    const full = this._full(path);
    if (this.mountDepth + 1 > MAX_MOUNT_DEPTH) throw new CasError('Cas:MountDepth', `mounts nest more than ${MAX_MOUNT_DEPTH} deep at ${full}`, { path: full, limit: MAX_MOUNT_DEPTH });
    const chain = [...this.mountChain, ...(this.sourceId ? [this.sourceId] : [])];
    if (chain.includes(entry.source.id)) throw new CasError('Cas:MountCycle', `${full} leads back to a project already in the chain`, { path: full });
    if (!this.mounts || typeof this.mounts.open !== 'function') throw new CasError('Cas:SourceOffline', `${full} is a mount and this reader was given no way to open mounts`, { path: full });
    const b = await this.mounts.open({ path: full, source: entry.source, root: entry.root });
    if (!b || !b.platform) throw new CasError('Cas:SourceOffline', `${full}: the mount's source cannot be reached`, { path: full });
    const project = await Project.open({
      // The opener answers backends for the source and, for mounts nested in it, its own opener (scoped to the source).
      platform: b.platform, local: b.local || null, root: entry.root, role: this.role, mounts: b.mounts || this.mounts,
      mountDepth: this.mountDepth + 1, mountChain: chain, sourceId: entry.source.id, pathPrefix: full, opened: this.opened,
      chunkSize: this.chunkSize, cacheBytes: this.cacheBytes,
    });
    this.subs.set(path, { project, entry });
    return project;
  }
  // Where `segs` lives: in this project, or (through a mount) in a sub-project with the rest of the path. With
  // `into`, a mount at the last segment resolves to its source's root; without it, the mount entry itself is the answer.
  async _resolve(segs, into) {
    let node = this.rootNode;
    for (let i = 0; i < segs.length; i++) {
      const e = node.entries.get(segs[i]);
      if (!e) break;
      if (e.type === 'mount') {
        if (i === segs.length - 1 && !into) return { project: this, segs, mount: e };
        const sub = await this._mountProject(segs.slice(0, i + 1).join('/'), e);
        return sub._resolve(segs.slice(i + 1), into);
      }
      if (e.type !== 'dir' || i === segs.length - 1) break;
      if (!e.node) e.node = await this._nodeFor(e.sha256);
      node = e.node;
    }
    return { project: this, segs };
  }
  // Every mount opened so far, at any depth, as a run record names them: { at, root, source }.
  mountsOpened() {
    const out = [];
    for (const [path, { project, entry }] of this.subs) {
      out.push({ at: this._full(path), root: entry.root, source: { ...entry.source } });
      out.push(...project.mountsOpened());
    }
    return out;
  }
  // The sub-project of a mount loaded by loadTree (synchronous faces).
  mountSync(path) {
    const segs = splitPath(path);
    const hit = this.subs.get(segs.join('/'));
    if (!hit) throw new CasError('Cas:NotFound', `${path} is not a loaded mount (call loadTree first)`, { path });
    return hit.project;
  }
  // Put a mount entry (resolved by the host: host.cas ensurePdkMount or resolveMount) into this tree, for one commit
  // together with the app's own change. The server checks the source again at commit.
  async placeMount(path, entry) {
    checkMountEntry(entry, path);
    const segs = splitPath(path);
    if (!segs.length) throw new CasError('Cas:PathInvalid', 'a mount needs a path below the root');
    this._checkGrant(segs.join('/'), 'write');
    const chain = await this._chain(segs.slice(0, -1), { create: true });
    const dir = chain[chain.length - 1].node, name = segs[segs.length - 1];
    const old = dir.entries.get(name);
    if (old) {
      if (old.type === 'mount' && old.root === entry.root && canon(old.source) === canon(entry.source)) return old;
      throw new CasError('Cas:Exists', `${segs.join('/')} exists`, { path: segs.join('/') });
    }
    const e = { type: 'mount', readOnly: true, root: entry.root, source: { ...entry.source } };
    dir.entries.set(name, e);
    this._dirty(chain);
    return e;
  }
  async unmount(path) {
    const src = await this._detach(path);
    if (src.e.type !== 'mount') throw new CasError('Cas:NotAMount', `${path} is not a mount`, { path });
    src.dir.entries.delete(src.name); this._dirty(src.chain);
    this.subs.delete(splitPath(path).join('/'));
  }

  async stat(path) {
    const segs0 = splitPath(path);
    const r = await this._resolve(segs0, false);
    if (r.project !== this) return r.project.stat(r.segs.join('/'));
    if (r.mount) return { type: 'mount', readOnly: true, root: r.mount.root, source: { ...r.mount.source }, policy: 'cas', path: this._full(segs0.join('/')) };
    const segs = segs0;
    if (segs.length === 0) return { type: 'dir', policy: this.rootPolicy, path: '' };
    const chain = await this._chain(segs.slice(0, -1));
    const e = chain[chain.length - 1].node.entries.get(segs[segs.length - 1]);
    if (!e) throw new CasError('Cas:NotFound', `no such file or directory: ${path}`, { path });
    const { node, ...plain } = e;
    return { ...plain, policy: this._policyOf(chain, e), path: segs.join('/') };
  }
  async list(path = '') {
    const r = await this._resolve(splitPath(path), true);
    if (r.project !== this) return r.project.list(r.segs.join('/'));
    const segs = r.segs;
    const chain = await this._chain(segs);
    const out = [];
    for (const [name, e] of [...chain[chain.length - 1].node.entries].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
      if (e.type === 'mount') { out.push({ name, type: 'mount', readOnly: true, root: e.root, source: { ...e.source }, policy: 'cas' }); continue; }
      out.push({ name, type: e.type, size: e.size, sha256: e.sha256, id: e.id, policy: this._policyOf(chain, e), growing: !!e.growing });
    }
    return out;
  }
  // Loads every directory manifest under `path` (small), so a synchronous mount can resolve paths without blocking.
  // Mounts under `path` are opened and loaded too (their sources' manifests, read through the mount opener).
  async loadTree(path = '') {
    const r = await this._resolve(splitPath(path), true);
    if (r.project !== this) return r.project.loadTree(r.segs.join('/'));
    const walk = async (node, pre) => {
      for (const [name, e] of node.entries) {
        const p = pre ? `${pre}/${name}` : name;
        if (e.type === 'dir') { if (!e.node) e.node = await this._nodeFor(e.sha256); await walk(e.node, p); }
        else if (e.type === 'mount') await (await this._mountProject(p, e)).loadTree();
      }
    };
    const chain = await this._chain(r.segs);
    await walk(chain[chain.length - 1].node, r.segs.join('/'));
  }
  // Synchronous lookup over loaded nodes (mounts). Returns { entry, policy } or null.
  // `project` is the Project that serves the entry (a mounted source's sub-project for a path through a mount).
  lookupSync(path) {
    const segs = splitPath(path);
    let node = this.rootNode, policy = this.rootPolicy, entry = null;
    for (let i = 0; i < segs.length; i++) {
      entry = node.entries.get(segs[i]);
      if (!entry) return null;
      if (entry.type === 'mount') {
        const hit = this.subs.get(segs.slice(0, i + 1).join('/'));
        return hit ? hit.project.lookupSync(segs.slice(i + 1).join('/')) : null;
      }
      if (entry.policy) policy = entry.policy;
      if (i < segs.length - 1) { if (entry.type !== 'dir' || !entry.node) return null; node = entry.node; }
    }
    return segs.length ? { entry, policy, node: entry.type === 'dir' ? entry.node : null, project: this } : { entry: { type: 'dir' }, policy, node: this.rootNode, project: this };
  }

  // ---- reading ----
  _refuseByPolicy(path, policy) {
    if (this.role === 'holder') return;
    if (policy === 'local-only') throw new CasError('Cas:LocalOnly', `${path} is local-only: it never leaves the machine it lives on`, { path });
    if (policy === 'local-served' && !this.relay) throw new CasError('Cas:SourceOffline', `${path} is local-served and no relay is configured`, { path });
  }
  async _hashes(path, e) {
    if (e.chunks.hashes) return e.chunks.hashes;
    if (this.indexCache.has(e.chunks.index)) return this.indexCache.get(e.chunks.index);
    const k = chunkCount(e.size, e.chunks.size);
    const raw = await this._fetch(e.chunks.index, 0, k * 32);
    return this._indexFrom(path, e, raw, k);
  }
  _hashesSync(path, e) {
    if (e.chunks.hashes) return e.chunks.hashes;
    if (this.indexCache.has(e.chunks.index)) return this.indexCache.get(e.chunks.index);
    const k = chunkCount(e.size, e.chunks.size);
    return this._indexFrom(path, e, this._fetchSync(e.chunks.index, 0, k * 32), k);
  }
  _indexFrom(path, e, raw, k) {
    if (raw.length !== k * 32 || sha256(raw) !== e.chunks.index) throw new CasError('Cas:HashMismatch', `chunk index of ${path} does not match ${e.chunks.index}`, { path });
    const hs = []; for (let i = 0; i < k; i++) hs.push(toHex(raw.subarray(i * 32, i * 32 + 32)));
    this.indexCache.set(e.chunks.index, hs);
    return hs;
  }
  _verifyChunk(path, i, want, bytes) {
    const got = sha256(bytes);
    if (got !== want) throw new CasError('Cas:ChunkMismatch', `${path}: chunk ${i} hashes to ${got}, the manifest says ${want}`, { path, chunk: i, expected: want, actual: got });
  }
  // One unit of verification: chunk i of a chunked file, or the whole of a small file. Growing files read chunk blobs.
  async _unit(path, e, policy, i) {
    if (!e.chunks) {
      const key = e.sha256;
      if (this.cache.has(key)) return this.cache.get(key);
      const b = policy === 'local-served' && this.role !== 'holder' ? await this.relay.read(path, e, 0, e.size) : await this._fetch(key, 0, e.size);
      if (b.length !== e.size || sha256(b) !== key) throw new CasError('Cas:HashMismatch', `${path} does not hash to ${key}`, { path, expected: key });
      this._remember(key, b); return b;
    }
    const hs = await this._hashes(path, e);
    const key = hs[i]; if (this.cache.has(key)) return this.cache.get(key);
    const cs = e.chunks.size, s = i * cs, t = Math.min(e.size, s + cs);
    let b;
    if (policy === 'local-served' && this.role !== 'holder') b = await this.relay.read(path, e, s, t, i, key);
    else if (e.growing) b = await this._fetch(key, 0, t - s);
    else b = await this._fetch(e.sha256, s, t);
    this._verifyChunk(path, i, key, b);
    this._remember(key, b); return b;
  }
  _unitSync(path, e, i) {
    if (!e.chunks) {
      const key = e.sha256;
      if (this.cache.has(key)) return this.cache.get(key);
      const b = this._fetchSync(key, 0, e.size);
      if (b.length !== e.size || sha256(b) !== key) throw new CasError('Cas:HashMismatch', `${path} does not hash to ${key}`, { path, expected: key });
      this._remember(key, b); return b;
    }
    const hs = this._hashesSync(path, e);
    const key = hs[i]; if (this.cache.has(key)) return this.cache.get(key);
    const cs = e.chunks.size, s = i * cs, t = Math.min(e.size, s + cs);
    const b = e.growing ? this._fetchSync(key, 0, t - s) : this._fetchSync(e.sha256, s, t);
    this._verifyChunk(path, i, key, b);
    this._remember(key, b); return b;
  }
  _record(path, e, policy) { const full = this._full(path); if (!this.opened.some((o) => o.path === full)) this.opened.push({ path: full, sha256: e.sha256, size: e.size, policy }); }

  async read(path, { offset = 0, length } = {}) {
    this._checkGrant(splitPath(path).join('/'), 'read');
    const r = await this._resolve(splitPath(path), false);
    if (r.project !== this) return r.project.read(r.segs.join('/'), { offset, length });
    if (r.mount) throw new CasError('Cas:IsADirectory', `${path} is a mount (a folder)`, { path });
    const st = await this.stat(path);
    if (st.type !== 'file') throw new CasError('Cas:IsADirectory', `${path} is a directory`, { path });
    this._checkGrant(st.path, 'read');
    this._refuseByPolicy(st.path, st.policy);
    const e = st; const end = Math.min(e.size, length === undefined ? e.size : offset + length);
    if (!Number.isSafeInteger(offset) || offset < 0 || offset > e.size || end < offset) throw new CasError('Cas:RangeInvalid', `range ${offset}+${length} outside ${path} (${e.size} bytes)`, { path });
    this._record(st.path, e, st.policy);
    if (end === offset) return new Uint8Array(0);
    if (!e.chunks) return (await this._unit(st.path, e, st.policy, 0)).slice(offset, end);
    const cs = e.chunks.size, parts = [];
    for (let i = Math.floor(offset / cs); i * cs < end; i++) {
      const b = await this._unit(st.path, e, st.policy, i);
      parts.push(b.subarray(Math.max(0, offset - i * cs), Math.min(b.length, end - i * cs)));
    }
    return concat(parts, end - offset);
  }
  async *readStream(path, { offset = 0, length } = {}) {
    const r = await this._resolve(splitPath(path), false);
    if (r.project !== this) { yield* r.project.readStream(r.segs.join('/'), { offset, length }); return; }
    const st = await this.stat(path);
    const end = Math.min(st.size, length === undefined ? st.size : offset + length);
    const step = st.chunks ? st.chunks.size : Math.max(1, st.size);
    for (let o = offset; o < end; o = Math.min(end, (Math.floor(o / step) + 1) * step)) {
      yield await this.read(path, { offset: o, length: Math.min(end, (Math.floor(o / step) + 1) * step) - o });
    }
  }
  // Synchronous read of a resolved entry (mounts). The caller resolved `entry` with lookupSync after loadTree.
  readSync(path, entry, policy, offset, length) {
    if (this.role !== 'holder' && (policy === 'local-only' || policy === 'local-served')) this._refuseByPolicy(path, policy === 'local-served' ? 'local-only' : policy);
    const end = Math.min(entry.size, offset + length);
    if (end <= offset) return new Uint8Array(0);
    this._record(path, entry, policy);
    if (!entry.chunks) return this._unitSync(path, entry, 0).slice(offset, end);
    const cs = entry.chunks.size, parts = [];
    for (let i = Math.floor(offset / cs); i * cs < end; i++) {
      const b = this._unitSync(path, entry, i);
      parts.push(b.subarray(Math.max(0, offset - i * cs), Math.min(b.length, end - i * cs)));
    }
    return concat(parts, end - offset);
  }

  // ---- writing ----
  _targets(policy, path) {
    const need = (b, what) => { if (!b) throw new CasError('Cas:NoBackend', `${path} (${policy}) needs a ${what} backend`, { path, policy }); return b; };
    if (policy === 'local-only' || policy === 'local-served') {
      if (this.role !== 'holder') throw new CasError('Cas:LocalOnly', `${path} is ${policy}: only its holder writes it`, { path });
      return [need(this.local, 'local')];
    }
    if (policy === 'both') return [need(this.local, 'local'), need(this.platform, 'platform')];
    return [this.platform || need(this.local, 'local')];
  }
  createWriter(path, opts = {}) { return new Writer(this, path, opts); }
  async write(path, data, opts = {}) {
    const w = this.createWriter(path, opts);
    const u8 = typeof data === 'string' ? new TextEncoder().encode(data) : data;
    for (let o = 0; o < u8.length; o += 1 << 20) await w.write(u8.subarray(o, Math.min(u8.length, o + (1 << 20))));
    return w.close();
  }
  async _place(path, entry) {
    const segs = splitPath(path);
    if (!segs.length) throw new CasError('Cas:PathInvalid', 'cannot write the root');
    const chain = await this._chain(segs.slice(0, -1), { create: true });
    const dir = chain[chain.length - 1].node, name = segs[segs.length - 1];
    const old = dir.entries.get(name);
    if (old && old.type === 'dir') throw new CasError('Cas:IsADirectory', `${path} is a directory`, { path });
    if (old && old.type === 'mount') throw this._readOnly(segs.join('/'));
    entry.id = old?.id || entry.id || newFileId();
    if (old?.policy && !entry.policy) entry.policy = old.policy;
    dir.entries.set(name, entry);
    this._dirty(chain);
    return entry;
  }
  async _policyFor(path, asked) {
    checkPolicy(asked);
    const segs = splitPath(path);
    let inherited = this.rootPolicy;
    try {
      const chain = await this._chain(segs.slice(0, -1));
      const old = chain[chain.length - 1].node.entries.get(segs[segs.length - 1]);
      inherited = this._policyOf(chain, old);
    } catch (e) { if (e.code !== 'Cas:NotFound') throw e; }
    if (asked && POLICY_RANK[asked] < POLICY_RANK[inherited]) {
      throw new CasError('Cas:PolicyWeaken', `${path} is ${inherited}; writing it as ${asked} needs the person's confirmation`, { path, from: inherited, to: asked });
    }
    return { effective: asked || inherited, explicit: asked };
  }
  async mkdir(path, { policy } = {}) {
    checkPolicy(policy);
    const segs = splitPath(path);
    const chain = await this._chain(segs, { create: true });
    if (policy) chain[chain.length - 1].entry.policy = policy;
    this._dirty(chain);
  }
  async _detach(path) {
    const segs = splitPath(path);
    const chain = await this._chain(segs.slice(0, -1));
    const dir = chain[chain.length - 1].node, name = segs[segs.length - 1];
    const e = dir.entries.get(name);
    if (!e) throw new CasError('Cas:NotFound', `no such file or directory: ${path}`, { path });
    return { chain, dir, name, e };
  }
  // Rename and move rewrite two directories, never a blob, and keep the file's id.
  async rename(from, to) {
    this._checkGrant(splitPath(from).join('/'), 'write'); this._checkGrant(splitPath(to).join('/'), 'write');
    const src = await this._detach(from);
    const tsegs = splitPath(to);
    const tchain = await this._chain(tsegs.slice(0, -1), { create: true });
    const tdir = tchain[tchain.length - 1].node, tname = tsegs[tsegs.length - 1];
    if (tdir.entries.has(tname)) throw new CasError('Cas:Exists', `${to} exists`, { path: to });
    src.dir.entries.delete(src.name); this._dirty(src.chain);
    tdir.entries.set(tname, src.e); this._dirty(tchain);
  }
  async copy(from, to) {
    const src = await this._detach(from);
    const clone = (e) => (e.type === 'dir' ? { ...e, node: e.node ? { entries: new Map([...e.node.entries].map(([k, v]) => [k, clone(v)])), dirty: true } : undefined } : e.type === 'mount' ? { ...e, source: { ...e.source } } : { ...e, id: newFileId() });
    const tsegs = splitPath(to);
    const tchain = await this._chain(tsegs.slice(0, -1), { create: true });
    tchain[tchain.length - 1].node.entries.set(tsegs[tsegs.length - 1], clone(src.e)); this._dirty(tchain);
  }
  async delete(path) { const src = await this._detach(path); src.dir.entries.delete(src.name); this._dirty(src.chain); }
  // Policy changes: stricter is free; weaker needs `confirmedByPerson` (the host's own chrome, never an app or an agent).
  async setPolicy(path, policy, { confirmedByPerson = false } = {}) {
    checkPolicy(policy);
    const src = await this._detach(path);
    if (src.e.type === 'mount') throw this._readOnly(splitPath(path).join('/'));
    const from = this._policyOf(src.chain, src.e);
    if (POLICY_RANK[policy] < POLICY_RANK[from] && !confirmedByPerson) throw new CasError('Cas:PolicyWeaken', `${path}: ${from} -> ${policy} needs the person's confirmation`, { path, from, to: policy });
    src.e.policy = policy; this._dirty(src.chain);
  }

  // ---- commit ----
  async _writeNode(node) {
    const entries = {};
    for (const [name, e] of node.entries) {
      if (e.type === 'dir' && e.node && (e.node.dirty || !e.sha256)) e.sha256 = await this._writeNode(e.node);
      const { node: _n, ...plain } = e;
      entries[name] = plain;
    }
    const m = { kind: DIR_KIND, entries };
    const bytes = canonBytes(m);
    const sha = sha256(bytes);
    // Directory manifests are always cas: collaborators need the tree (ADR 0063 section 3).
    for (const b of [this.local, this.platform].filter(Boolean)) if (this.role === 'holder' || b === this.platform) await b.put(bytes, sha);
    this.manifests.set(sha, m);
    node.dirty = false; node.sha = sha;
    return sha;
  }
  async writeTree() { return this._writeNode(this.rootNode); }
  // Flat view: path -> entry (files, and every directory as a marker with its own policy), for merges and archives.
  async flatten(prefix = '') {
    const out = new Map();
    const walk = async (node, pre) => {
      for (const [name, e] of node.entries) {
        const p = pre ? `${pre}/${name}` : name;
        if (e.type === 'dir') {
          if (!e.node) e.node = await this._nodeFor(e.sha256);
          out.set(p, { type: 'dir', ...(e.policy ? { policy: e.policy } : {}) });
          await walk(e.node, p);
        } else { const { node: _n, ...plain } = e; out.set(p, plain); }
      }
    };
    const segs = splitPath(prefix);
    const chain = await this._chain(segs);
    await walk(chain[chain.length - 1].node, segs.join('/'));
    return out;
  }
  _fromFlat(flat) {
    const root = { entries: new Map(), dirty: true };
    for (const p of [...flat.keys()].sort()) {
      const segs = p.split('/'); let node = root;
      for (const s of segs.slice(0, -1)) {
        let d = node.entries.get(s);
        if (!d) { d = { type: 'dir', sha256: null, node: { entries: new Map(), dirty: true } }; node.entries.set(s, d); }
        node = d.node;
      }
      const v = flat.get(p), name = segs[segs.length - 1];
      if (v.type === 'dir') { if (!node.entries.has(name)) node.entries.set(name, { type: 'dir', sha256: null, ...(v.policy ? { policy: v.policy } : {}), node: { entries: new Map(), dirty: true } }); }
      else node.entries.set(name, { ...v });
    }
    return root;
  }
  // Compare-and-swap commit. On Cas:HeadMoved, merges by path against the base: a path only one side changed takes that
  // side; a path both sides changed differently is Cas:PathConflict (the caller decides, nothing is renamed or dropped).
  // [SAVE-1] (2026-11-04) `merge(path, { base, mine, theirs, read })` is the caller's say on a path both sides changed: { bytes, mediaType } (merged), { entry } (one side's), { remove: true }, or null (a conflict).
  // `settle(project, flat)` runs after a merge, before the merged tree is written (a record derived from the tree). The conflict names EVERY path (args.paths), and `lastMerge` says what the merge took from whom.
  // `keepMine(report)`: after a merge, the tree stays what the caller's model holds (behindFlat) while the head moves on: the model lacks the other side's changes, so the next commit must merge against this state rather than write the model over them. heads.current() is asked instead of a blind swap while it is behind.
  async commit({ heads, projectId, merge, settle, keepMine } = {}) {
    this.lastMerge = null;
    let mine = await this.writeTree(), mergedRound = false, o0 = null;
    if (!heads) { this.baseRoot = mine; return mine; }
    let refOnly = false;
    for (let attempt = 0; attempt < 5; attempt++) {
      const swapped = !(this.behindFlat && !mergedRound), sentBase = this.baseRoot;
      const r = swapped ? await heads.swap(projectId, this.baseRoot, mine) : { ok: false, current: await heads.current(projectId) }; // sync in memory, async over the bridge
      if (r.ok) { this.baseRoot = mine; return this._landed(mine, mergedRound, o0, keepMine); }
      const theirsRoot = r.current;
      // [CASFS-ROOMS] (2026-12-08) A REFUSAL THAT NAMES THE BASE WE SENT IS A REF-ONLY MOVE: THE SAME SWAP GOES AGAIN.
      // The server answers Cas:HeadMoved with `current` equal to the base when its commit graph's `main` moved under it but
      // the root did not (a room-fallback commit, lib/casfs/room-fallback.ts, never changes a file), and it ran out of
      // prepares (lib/casfs/commit-graph.ts PREPARE_ATTEMPTS). Merging against that "head" gives this tree back, and the
      // shortcut below ("the merge is the head") then returned without re-sending: for a save whose files did not change,
      // the swap's payload beyond the root (the `rooms` map of shared/casfs/file-rooms.js and REDA's p1c-shim) was dropped
      // with no error. Proven by reading and by tests/unit/casfs/rooms-only-ref-moved.test.ts; whether it caused the
      // dev Archer twinLog stall of 2026-12-08 is not established. Nothing to merge: re-send after a short pause (a
      // fallback burst is a few commits in a few seconds), and when the attempts run out it is Cas:HeadMoved below.
      if (swapped && theirsRoot === sentBase && sentBase != null) {
        refOnly = true;
        await new Promise((res) => setTimeout(res, 40 * (attempt + 1)));
        continue;
      }
      if (!this.baseRoot && !this.behindFlat) throw new CasError('Cas:NoBase', 'this tree holds no version of the project, and the project has one: there is nothing to merge against', { head: theirsRoot }); // [SAVE-2] system review S3: against an empty base every file reads as changed on both sides
      const share = (p) => { p.manifests = this.manifests; p.cache = this.cache; p.cacheBytes = this.cacheBytes; p.cacheUsed = this.cacheUsed; return p; }; // [SAVE-1] a base already read is not asked for again (the server keeps the last 8 roots readable, this window may be further behind)
      const view = async (root) => { const p = share(new Project({ local: this.local, platform: this.platform, root, role: this.role, rootPolicy: this.rootPolicy })); await p._loadRoot(); return p; };
      const bv = this.baseRoot ? await view(this.baseRoot) : null, tv = await view(theirsRoot);
      const [b, t] = await Promise.all([this.behindFlat && !mergedRound ? this.behindFlat : bv ? bv.flatten() : new Map(), tv.flatten()]);
      const o = await this.flatten(); if (!o0) o0 = o;
      // The rule itself is merge.js (one module for the browser and the server, ADR 0069 P1a): a path one side changed takes that side, a file's id is not part of what it holds ([CASFS-PKG], 2026-11-02), and a path both changed differently is the caller's `merge` or a conflict.
      const resolve = merge ? (p, sides) => merge(p, { ...sides, read: { base: () => this._readEntry(p, sides.base), mine: () => this.read(p), theirs: () => tv.read(p) } }) : null;
      const { merged, conflicts, report, writes } = await mergePaths({ base: b, ours: o, theirs: t, resolve });
      if (conflicts.length) throw new CasError('Cas:PathConflict', `${conflicts[0]} changed on both sides since ${String(this.baseRoot).slice(0, 12)}`, pathConflictArgs(conflicts, report, { head: theirsRoot }));
      const baseBefore = this.baseRoot;
      this.rootNode = this._fromFlat(merged);
      this.baseRoot = theirsRoot;
      for (const [p, bytes, mediaType] of writes) await this.write(p, bytes, mediaType ? { mediaType } : {});
      if (settle) { const keepNode = this.rootNode; try { await settle(this, await this.flatten(), theirsRoot); } catch (e) { this.rootNode = this._fromFlat(o); this.baseRoot = this.behindFlat && !mergedRound ? this.baseRoot : baseBefore; void keepNode; throw e; } }
      this.lastMerge = report;
      mine = await this.writeTree();
      mergedRound = true;
      if (mine === theirsRoot) return this._landed(mine, true, o0, keepMine); // [SAVE-1] the merge is the head: nothing to move
    }
    throw new CasError('Cas:HeadMoved', 'the head kept moving; try again', refOnly ? { refMoved: true } : {});
  }
  // [SAVE-1] the head has moved to `root`. After a merge the caller may need the tree to stay what its model holds (commit's keepMine); otherwise the tree is the head.
  _landed(root, merged, mine, keepMine) {
    this.baseRoot = root; this.behindFlat = null;
    if (merged && mine && keepMine && keepMine(this.lastMerge)) { this.behindFlat = mine; this.rootNode = this._fromFlat(mine); }
    return root;
  }
  async _readEntry(path, e) {
    if (!e.chunks) return this._unit(path, e, e.policy || 'cas', 0);
    const hs = await this._hashes(path, e), parts = []; for (let i = 0; i < hs.length; i++) parts.push(await this._unit(path, e, e.policy || 'cas', i));
    return concat(parts);
  }
  // A casfs.run/1 record of what a mount opened and what it committed.
  runRecord({ runId, tool, argv, env = [], mounts, outputs, exitCode, startedAt, finishedAt, host }) {
    return {
      kind: 'casfs.run/1', runId, tool, argv, env,
      // The roots the runner mounted, and every mount the run opened inside the tree (ADR 0063 section 17).
      mounts: [...(mounts || []), ...this.mountsOpened().filter((m) => !(mounts || []).some((x) => x.at === m.at && x.root === m.root))],
      inputs: [...this.opened].sort((a, b) => (a.path < b.path ? -1 : 1)),
      outputs, exitCode, startedAt, finishedAt, host,
    };
  }
}

// A writer hashes as it goes: each chunk is sealed (hashed and, for `append`, stored as its own blob so a growing entry is
// readable) when it fills; the whole-file hash continues incrementally; `close` seals the last chunk, names the file by
// its hash and places it in the tree (write on close). No more than one chunk is held in memory.
export class Writer {
  constructor(project, path, { mediaType = 'application/octet-stream', policy, chunkSize, append = false } = {}) {
    Object.assign(this, { project, path, mediaType, askedPolicy: policy, append });
    project._checkGrant(splitPath(path).join('/'), 'write');
    this.cs = checkChunkSize(chunkSize || project.chunkSize);
    this.buf = new Uint8Array(this.cs); this.n = 0; this.size = 0; this.hashes = [];
    this.whole = new Sha256(); this.ready = null; this.closed = false;
  }
  async _init() {
    if (this.ready) return this.ready;
    this.ready = (async () => {
      const { effective, explicit } = await this.project._policyFor(this.path, this.askedPolicy);
      this.policy = effective; this.explicitPolicy = explicit;
      this.targets = this.project._targets(effective, this.path);
      this.streams = this.targets.map((t) => t.putStream());
    })();
    return this.ready;
  }
  // [APP-CASFS] (2026-10-28) A WRITER REMEMBERS WHAT IT WROTE. The platform serves a blob only to a project whose head or a kept
  // version names it, so a file written and not yet committed could not be read back through the same Project: the REDA
  // migration's lossless check (write the tree, read it back, compare) failed on the live platform with "blob ... is not in any
  // reachable store", and `echo x > a && cat a` in the shell would have too. Each sealed chunk goes into the reader's cache under
  // the key the reader asks for (the chunk hash; the whole-file hash for a one-chunk file), bounded by the same LRU budget.
  async _seal() {
    const c = this.buf.slice(0, this.n);
    this.hashes.push(sha256(c));
    this.project._remember(this.hashes[this.hashes.length - 1], c); this.last = c;
    this.whole.update(c);
    for (const s of this.streams) await s.write(c);
    if (this.append) for (const t of this.targets) await t.put(c, this.hashes[this.hashes.length - 1]);
    this.size += this.n; this.n = 0;
  }
  async write(u8) {
    if (this.closed) throw new CasError('Cas:Closed', `${this.path} is closed`);
    await this._init();
    for (let o = 0; o < u8.length;) {
      const k = Math.min(u8.length - o, this.cs - this.n);
      this.buf.set(u8.subarray(o, o + k), this.n); this.n += k; o += k;
      if (this.n === this.cs) await this._seal();
    }
  }
  // Publishes a growing entry: the sealed chunks so far, readable by anyone the policy allows, with no whole-file hash.
  async flush() {
    await this._init();
    if (!this.append) throw new CasError('Cas:Growing', `${this.path}: flush needs a writer opened with { append: true }`);
    const e = { type: 'file', size: this.size, mediaType: this.mediaType, growing: true, chunks: { size: this.cs, hashes: [...this.hashes] } };
    if (this.explicitPolicy) e.policy = this.explicitPolicy;
    return this.project._place(this.path, e);
  }
  async close() {
    await this._init();
    if (this.n > 0) await this._seal();
    this.closed = true;
    const sha = this.whole.digest();
    for (const s of this.streams) await s.close(sha);
    if (this.size > 0 && this.size <= this.cs && this.last) this.project._remember(sha, this.last); /* a one-chunk file is read whole, by its own hash */
    const e = { type: 'file', size: this.size, sha256: sha, mediaType: this.mediaType };
    if (this.explicitPolicy) e.policy = this.explicitPolicy;
    if (this.size > this.cs) {
      if (this.hashes.length <= this.project.inlineHashes) e.chunks = { size: this.cs, hashes: this.hashes };
      else {
        const raw = concat(this.hashes.map((h) => fromHex(h)));
        const idx = sha256(raw);
        for (const t of this.targets) await t.put(raw, idx);
        e.chunks = { size: this.cs, index: idx };
      }
    }
    return this.project._place(this.path, e);
  }
}

export class HeadStore {
  constructor() { this.heads = new Map(); }
  get(projectId) { return this.heads.get(projectId) ?? null; }
  swap(projectId, expected, next) {
    const cur = this.get(projectId);
    if (cur !== expected) return { ok: false, current: cur };
    if (next !== null && !isSha(next)) throw new CasError('Cas:ManifestInvalid', 'head must be a sha256');
    this.heads.set(projectId, next); return { ok: true };
  }
  delete(projectId) { this.heads.delete(projectId); }
}
export { EMPTY_DIR };
