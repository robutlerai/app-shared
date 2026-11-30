// pyodide-mount.mjs: the Pyodide face of the CASFS mount (ADR 0063 section 5): a filesystem type for Pyodide's
// Emscripten FS. `FS.mount(type, {}, '/project')` makes a project subtree visible to Python's plain open(), os.listdir()
// and os.stat(), by the same paths the WASI mount gives clang. Reads come from the project's synchronous core, chunk by
// chunk, verified; a seek into a large file moves only the chunks it then reads. The mounted files are read-only; a write
// or truncate copies the file up into the overlay, and new files and folders live there. `collect()` returns the overlay.
// A mounted source (ADR 0063 section 17) is a read-only folder served by the source's sub-project (`project.loadTree()`
// opens it): creating, writing or truncating anything under it is EROFS, never a copy-up.
export function makePyodideMount(FS, project, at = '') {
  const E = (name) => new FS.ErrnoError({ ENOENT: 44, EEXIST: 20, EISDIR: 31, ENOTDIR: 54, EINVAL: 28, EIO: 29, EPERM: 63, ENOTEMPTY: 55, EROFS: 69 }[name]);
  // A node's serving project and its path there (a mount switches both).
  const srcOf = (c, name) => (c.src ? `${c.src}/${name}` : name);
  const DIR = 0o40755, FILE = 0o100644;
  const overlay = new Map(); // path -> node, for files created or changed in this run
  const errors = [];
  const now = new Date();
  const join = (a, b) => (a ? `${a}/${b}` : b);

  const stat = (node, size) => ({
    dev: 7, ino: node.id, mode: node.mode, nlink: 1, uid: 0, gid: 0, rdev: 0, size,
    atime: now, mtime: now, ctime: now, blksize: 4096, blocks: Math.ceil(size / 4096),
  });

  const dir_ops = {
    getattr: (node) => stat(node, 4096),
    setattr: () => {},
    lookup(parent, name) {
      const e = parent.cas.dnode?.entries.get(name);
      if (!e) throw E('ENOENT');
      const pc = parent.cas, proj = pc.proj || project;
      const policy = e.policy || pc.policy, path = join(pc.path, name), src = srcOf(pc, name);
      if (e.type === 'mount') {
        let sub; try { sub = proj.mountSync(src); } catch (err) { errors.push(err); throw E('EIO'); }
        return mkDir(parent, name, { dnode: sub.rootNode, policy: 'cas', path, proj: sub, src: '', mounted: true });
      }
      if (e.type === 'dir') return mkDir(parent, name, { dnode: e.node, policy, path, proj, src, mounted: pc.mounted });
      if (e.type !== 'file' || e.growing) throw E('ENOENT');
      return mkFile(parent, name, { entry: e, policy, path, proj, src, mounted: pc.mounted });
    },
    mknod(parent, name, mode) {
      if (parent.cas.mounted) throw E('EROFS');
      const path = join(parent.cas.path, name);
      if (FS.isDir(mode)) return mkDir(parent, name, { dnode: null, policy: parent.cas.policy, path, extra: new Set() });
      const n = mkFile(parent, name, { entry: null, policy: parent.cas.policy, path, data: new Uint8Array(0) });
      overlay.set(path, n); (parent.cas.extra ||= new Set()).add(name);
      return n;
    },
    readdir(node) {
      const names = new Set(['.', '..']);
      if (node.cas.dnode) for (const [n, e] of node.cas.dnode.entries) if (!e.growing) names.add(n);
      for (const n of node.cas.extra || []) names.add(n);
      return [...names];
    },
    rename() { throw E('EPERM'); },
    unlink() { throw E('EPERM'); },
    rmdir() { throw E('EPERM'); },
    symlink() { throw E('EPERM'); },
  };
  const file_ops = {
    getattr: (node) => stat(node, node.cas.data ? node.cas.data.length : node.cas.entry.size),
    setattr(node, attr) { if (attr.size !== undefined) { copyUp(node, attr.size === 0); const d = new Uint8Array(attr.size); d.set(node.cas.data.subarray(0, attr.size)); node.cas.data = d; } },
  };
  function copyUp(node, empty) {
    if (node.cas.data) return;
    if (node.cas.mounted) throw E('EROFS');
    node.cas.data = empty ? new Uint8Array(0) : (node.cas.proj || project).readSync(node.cas.src ?? node.cas.path, node.cas.entry, node.cas.policy, 0, node.cas.entry.size);
    overlay.set(node.cas.path, node);
  }
  const stream_ops = {
    open(stream) { if ((stream.flags & 512) && !stream.node.cas.data) copyUp(stream.node, true); }, // O_TRUNC
    close() {},
    read(stream, buffer, offset, length, position) {
      const c = stream.node.cas;
      try {
        const bytes = c.data ? c.data.subarray(position, position + length) : (c.proj || project).readSync(c.src ?? c.path, c.entry, c.policy, position, length);
        buffer.set(bytes, offset);
        return bytes.length;
      } catch (e) { errors.push(e); throw E('EIO'); }
    },
    write(stream, buffer, offset, length, position) {
      const node = stream.node; copyUp(node, false);
      const c = node.cas, end = position + length;
      if (end > c.data.length) { const d = new Uint8Array(end); d.set(c.data); c.data = d; }
      c.data.set(buffer.subarray(offset, offset + length), position);
      return length;
    },
    llseek(stream, offset, whence) {
      const size = stream.node.cas.data ? stream.node.cas.data.length : stream.node.cas.entry.size;
      const pos = whence === 0 ? offset : whence === 1 ? stream.position + offset : whence === 2 ? size + offset : -1;
      if (pos < 0) throw E('EINVAL');
      return pos;
    },
  };
  const dir_stream_ops = { llseek: (stream, offset, whence) => { const p = whence === 0 ? offset : whence === 1 ? stream.position + offset : -1; if (p < 0) throw E('EINVAL'); return p; } };
  function mkDir(parent, name, cas) { const n = FS.createNode(parent, name, DIR, 0); n.node_ops = dir_ops; n.stream_ops = dir_stream_ops; n.cas = cas; return n; }
  function mkFile(parent, name, cas) { const n = FS.createNode(parent, name, FILE, 0); n.node_ops = file_ops; n.stream_ops = stream_ops; n.cas = cas; return n; }

  const found = project.lookupSync(at);
  if (!found || !found.node) throw new Error(`Cas:NotFound: ${at} is not a loaded directory (call project.loadTree first)`);
  const atProj = found.project || project;
  const type = { mount: () => mkDir(null, '/', { dnode: found.node, policy: found.policy, path: at, proj: atProj, src: atProj === project ? at : '', mounted: atProj !== project }) };
  return {
    type, errors,
    collect: () => new Map([...overlay].map(([p, n]) => [p, n.cas.data])),
  };
}
