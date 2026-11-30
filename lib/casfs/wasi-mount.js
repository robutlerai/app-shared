// wasi-mount.mjs: the WASI face of the CASFS mount (ADR 0063 section 5) for @bjorn3/browser_wasi_shim 0.4.2.
// A project subtree becomes a shim Directory whose files are CasFile inodes: fd_read, fd_pread, fd_seek and
// fd_filestat_get are served from the project's synchronous core, chunk by chunk, each chunk verified against its hash.
// The mounted tree is read-only; a write copies the file up into the overlay (a plain shim File in the same directory),
// and new files land there too. `collect()` returns the overlay after the run, for write-on-close and the commit.
// A mounted source (ADR 0063 section 17) is a read-only directory of the source's files, served by the source's own
// sub-project (`project.loadTree()` opens it): opening one of its files for writing is ERRNO_ROFS (or ERRNO_PERM), never a
// copy-up, because nothing under a mount is part of this project's output. `project.mountsOpened()` names the mounts.
export function makeWasiMount(shim, project, at = '') {
  const { Directory, File, Inode, Fd, wasi } = shim;

  class CasFd extends Fd {
    constructor(inode) { super(); this.inode = inode; this.pos = 0n; }
    fd_fdstat_get() { return { ret: 0, fdstat: new wasi.Fdstat(wasi.FILETYPE_REGULAR_FILE, 0) }; }
    fd_filestat_get() { return { ret: 0, filestat: this.inode.stat() }; }
    _read(n, off) {
      try { return { ret: 0, data: this.inode.read(Number(off), n) }; } catch (e) { this.inode.mount.errors.push(e); return { ret: wasi.ERRNO_IO, data: new Uint8Array() }; }
    }
    fd_read(size) { const r = this._read(size, this.pos); this.pos += BigInt(r.data.length); return r; }
    fd_pread(size, offset) { return this._read(size, offset); }
    fd_seek(offset, whence) {
      const base = whence === wasi.WHENCE_SET ? 0n : whence === wasi.WHENCE_CUR ? this.pos : whence === wasi.WHENCE_END ? BigInt(this.inode.entry.size) : null;
      if (base === null || base + offset < 0n) return { ret: wasi.ERRNO_INVAL, offset: 0n };
      this.pos = base + offset; return { ret: 0, offset: this.pos };
    }
    fd_tell() { return { ret: 0, offset: this.pos }; }
    fd_write() { return { ret: wasi.ERRNO_BADF, nwritten: 0 }; }
    fd_pwrite() { return { ret: wasi.ERRNO_BADF, nwritten: 0 }; }
  }

  class CasFile extends Inode {
    constructor(mount, path, entry, policy, parent, name, proj = project, srcPath = path, mounted = false) { super(); Object.assign(this, { mount, path, entry, policy, parent, name, proj, srcPath, mounted }); }
    stat() { return new wasi.Filestat(this.ino, wasi.FILETYPE_REGULAR_FILE, BigInt(this.entry.size)); }
    read(off, n) { this.mount.opened.add(this.path); return this.proj.readSync(this.srcPath, this.entry, this.policy, off, n); }
    path_open(oflags, rights, fdflags) {
      const wantsWrite = (rights & BigInt(wasi.RIGHTS_FD_WRITE)) === BigInt(wasi.RIGHTS_FD_WRITE) || (oflags & wasi.OFLAGS_TRUNC) === wasi.OFLAGS_TRUNC;
      if (!wantsWrite) return { ret: 0, fd_obj: new CasFd(this) };
      if (this.mounted) return { ret: wasi.ERRNO_ROFS ?? wasi.ERRNO_PERM ?? 63, fd_obj: null };
      // Copy up: the overlay takes the file; the mounted bytes are never written.
      const data = (oflags & wasi.OFLAGS_TRUNC) === wasi.OFLAGS_TRUNC ? new Uint8Array(0) : this.read(0, this.entry.size);
      const f = new File(data, { readonly: false });
      this.parent.contents.set(this.name, f);
      return f.path_open(oflags, rights, fdflags);
    }
  }

  const mount = { opened: new Set(), errors: [], base: new Map() };
  // `proj` serves the entries of `node`; `src` is the path inside proj (differs from `pre` under a mount).
  const build = (node, pre, policy0, proj = project, src = pre, mounted = false) => {
    const dir = new Directory(new Map());
    for (const [name, e] of node.entries) {
      const p = pre ? `${pre}/${name}` : name;
      const sp = src ? `${src}/${name}` : name;
      const pol = e.policy || policy0;
      if (e.type === 'mount') {
        const sub = proj.mountSync(sp);
        const d = build(sub.rootNode, p, 'cas', sub, '', true); d.parent = dir; dir.contents.set(name, d);
      } else if (e.type === 'dir') { const d = build(e.node, p, pol, proj, sp, mounted); d.parent = dir; dir.contents.set(name, d); }
      else if (e.type === 'file' && !e.growing) { const f = new CasFile(mount, p, e, pol, dir, name, proj, sp, mounted); dir.contents.set(name, f); mount.base.set(p, f); }
    }
    return dir;
  };
  const found = project.lookupSync(at);
  if (!found || !found.node) throw new Error(`Cas:NotFound: ${at} is not a loaded directory (call project.loadTree first)`);
  const atProj = found.project || project;
  mount.root = build(found.node, at, found.policy, atProj, atProj === project ? at : '', atProj !== project);
  // The overlay: every file that is not an untouched CasFile, relative to the mount, with its bytes.
  mount.collect = () => {
    const out = new Map();
    const walk = (dir, rel) => {
      for (const [name, n] of dir.contents) {
        const r = rel ? `${rel}/${name}` : name;
        if (n instanceof Directory) walk(n, r);
        else if (!(n instanceof CasFile)) out.set(r, n.data);
      }
    };
    walk(mount.root, '');
    return out;
  };
  return mount;
}
