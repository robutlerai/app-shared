/*
 * craft-cas: a Craft engine's zip container kept as a CASFS project tree (ADR 0063).
 *
 * WHY (owner, 2026-11-12, "should we move apps to casfs which fit? doit"). The craft-port shell carried the
 * engine's whole native file through the project room as base64 in a Yjs map, and every checkpoint stored it
 * again. For an app whose file is a container of large, rarely changing parts (Tracks: the session JSON plus one
 * WAV per audio source), that is the whole session on every save, a 64 MB ceiling set by the room, and a history
 * that grows by the full size per version. Here the container is split into its files and committed to the
 * project the window is bound to: a save writes only the files whose bytes changed, a version is a root hash,
 * and the room carries that hash instead of the bytes.
 *
 * What a person sees does not change: the document is still the project folder in their files (it opens in the
 * app, and "Project files" shows the session and its audio as files, with versions); Save, versions, Open,
 * rename, sharing and two people in one document behave as before.
 *
 * Concurrency is last-writer-wins, exactly what the room gave before: a path both sides changed since the base
 * takes this window's bytes (`merge`), a path only the other side changed keeps theirs. Commits run one at a
 * time per window.
 *
 * Everything goes over `host.cas` (the bridge holds every credential and checks every argument; a peer's tree is
 * hostile input and is verified by hash as it is read).
 */
import { readZip, writeZip, ZipError } from './craft-zip.js';

// Absolute, the house path: the seed copies this module into each app's bundle folder, so a path relative to it would point
// into that folder, where the CASFS core is not (walk of 2026-11-12: /api/content/folder/casfs/tree.js, "Failed to fetch").
const TREE = new URL('../casfs/tree.js', import.meta.url).href;

const MEDIA = { wav: 'audio/wav', json: 'application/json', scraft: 'application/json', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', svg: 'image/svg+xml', mid: 'audio/midi', midi: 'audio/midi' };
const mediaOf = (name) => MEDIA[(/\.([A-Za-z0-9]+)$/.exec(name) || [])[1]?.toLowerCase()] || 'application/octet-stream';
const same = (a, b) => { if (a === b) return true; if (!a || !b || a.length !== b.length) return false; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false; return true; };

export class CasDoc {
  constructor(p, Project) {
    this.p = p; this.Project = Project;
    this.proj = null;          // the tree commits build on
    this.files = new Map();    // path -> bytes of the state `proj` holds (for the diff of the next save)
    this.bySha = new Map();    // sha256 -> bytes of the last state read (a peer's next head reuses what did not change)
    this.chain = Promise.resolve();
    this.kept = new Set();
    this.restoring = false;    // the next commit replaces the head's files (a version restore)
  }
  get projectId() { return this.p.projectId; }
  get head() { return this.proj ? this.proj.baseRoot : this.p.head; }

  /** Run `fn` after every earlier read or commit of this window. */
  _serial(fn) { const r = this.chain.then(fn, fn); this.chain = r.catch(() => {}); return r; }

  async _open(root) { return this.Project.open({ platform: this.p.backend('platform'), root: root || null }); }

  /** The files of the tree at `root`, as [{ name, bytes }] sorted by path; this window then builds on that root. */
  read(root) {
    return this._serial(async () => {
      const view = await this._open(root);
      const flat = root ? await view.flatten() : new Map();
      const out = [], bySha = new Map();
      for (const [path, e] of flat) {
        if (!e || e.type !== 'file') continue;
        let b = e.sha256 ? this.bySha.get(e.sha256) : null;
        if (!b) b = await view.read(path);
        if (e.sha256) bySha.set(e.sha256, b);
        out.push({ name: path, bytes: b });
      }
      out.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
      this.bySha = bySha;
      this.proj = view;
      this.files = new Map(out.map((f) => [f.name, f.bytes]));
      return out;
    });
  }

  /** The tree at `root` put back together as one zip for the engine. */
  async zipAt(root) { return writeZip(await this.read(root)); }

  /**
   * Commit an engine's container. Only files whose bytes differ from the state this window last read or wrote are
   * written; files the container no longer holds are deleted. Answers { head, theirs }: `theirs` counts paths a peer
   * changed that the merge kept, which this window's engine does not show yet (the shell then reopens the head, or
   * its next save would write the engine's older bytes over them).
   */
  commitZip(u8) {
    return this._serial(async () => {
      const entries = await readZip(u8);
      // No tree yet, or the last commit failed: build on the head the server holds NOW. A commit can land on the server and still
      // fail here (a 502 on the answer, walk of 2026-11-12); building on the stale open-time head then refused every later save
      // with Cas:NoBase. Rebuilt from the head, the diff below rewrites the engine's files over it (the bytes are already stored).
      if (!this.proj) { const cur = await this.p.refreshHead(); this.proj = await this._open(cur && cur.head); this.files = new Map(); if (cur && cur.head) for (const [path, e] of await this.proj.flatten()) if (e && e.type === 'file') await this.proj.delete(path); }
      if (this.restoring) {
        // A version restore: build on the head the server holds NOW and replace every file with the restored ones, so the
        // commit is a plain swap. Building on the restored root would merge against the newer head, and every path only the
        // newer head changed would take the newer bytes back.
        this.restoring = false;
        const cur = await this.p.refreshHead();
        this.proj = await this._open(cur && cur.head);
        const flat = cur && cur.head ? await this.proj.flatten() : new Map();
        for (const [path, e] of flat) if (e && e.type === 'file') await this.proj.delete(path);
        this.files = new Map();
      }
      const proj = this.proj;
      let changed = 0;
      const names = new Set();
      for (const f of entries) {
        names.add(f.name);
        if (same(this.files.get(f.name), f.bytes)) continue;
        try { await proj.write(f.name, f.bytes, { mediaType: mediaOf(f.name) }); }
        catch (e) { if (e && e.code === 'Cas:PathInvalid') throw new Error(`the project cannot hold a file named ${JSON.stringify(f.name)}`); throw e; }
        changed++;
      }
      for (const name of [...this.files.keys()]) {
        if (names.has(name)) continue;
        try { await proj.delete(name); } catch (e) { if (!e || e.code !== 'Cas:NotFound') throw e; }
        changed++;
      }
      if (!changed && proj.baseRoot) return { head: proj.baseRoot, theirs: 0 };
      // Last writer wins on a path both sides changed (what the room did before); a path only they changed stays theirs.
      let head;
      try {
        head = await proj.commit({
          heads: this.p.heads, projectId: this.p.projectId,
          merge: async (_path, { mine }) => (mine === undefined ? { remove: true } : { entry: mine }),
        });
      } catch (e) { this.proj = null; this.files = new Map(); throw e; }
      this.files = new Map(entries.map((f) => [f.name, f.bytes]));
      const theirs = (proj.lastMerge && proj.lastMerge.theirs) || [];
      return { head, theirs: theirs.length };
    });
  }

  /**
   * Whether the tree at `root` holds exactly the files of the container `u8` (the test surface and the walk use it to prove a
   * save landed in the project): { same, files: [[name, size]], missing, differs }.
   */
  async verify(root, u8) {
    const want = await readZip(u8);
    const view = await this._open(root);
    const flat = await view.flatten();
    const have = new Map([...flat].filter(([, e]) => e && e.type === 'file'));
    const missing = [], differs = [];
    for (const f of want) {
      if (!have.has(f.name)) { missing.push(f.name); continue; }
      if (!same(await view.read(f.name), f.bytes)) differs.push(f.name);
    }
    const extra = [...have.keys()].filter((n) => !want.some((f) => f.name === n));
    return { same: !missing.length && !differs.length && !extra.length, files: [...have].map(([n, e]) => [n, e.size]), missing, differs, extra };
  }

  /** Keep a version past the retention plan (a person's checkpoint points at it). Once per root per window. */
  async keep(root, label) {
    if (!root || this.kept.has(root) || typeof this.p.keep !== 'function') return false;
    this.kept.add(root);
    try { await this.p.keep(root, label || null); return true; }
    catch (e) { this.kept.delete(root); throw e; }
  }
}

/**
 * Open the CASFS project of the folder this window is bound to. `create: false` never turns a folder into a CASFS
 * project (a window that is not bound, or a folder that is not one, answers null). Throws on anything else.
 */
export async function openCasDoc(host, { create = false } = {}) {
  if (!host || !host.cas || typeof host.cas.open !== 'function') throw new Error('this host has no project file store');
  let p;
  try { p = await host.cas.open(create ? undefined : { ifExists: true }); }
  catch (e) {
    const code = (e && (e.code || e.name)) || '';
    if (!create && /not_found|NotFound/i.test(String(code) + ' ' + String(e && e.message))) return null;
    throw e;
  }
  const { Project } = await import(TREE);
  return new CasDoc(p, Project);
}

export { ZipError };
