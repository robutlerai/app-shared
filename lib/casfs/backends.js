// backends.js: where a CASFS client's blobs come from (ADR 0063 section 4), node-free.
//
//   MemoryBackend   tests, and an app's in-run scratch store
//   BridgeBackend   the app side of `host.cas`: every byte goes through the host, which applies
//                   the project's policies and grants and chooses the backend (the platform, the
//                   host's browser store, a folder the person opened). An app never holds a
//                   platform credential or a File System Access handle.
//   SyncBridge      synchronous ranged reads for a mount in an app's Worker: the Worker blocks on
//                   Atomics.wait over a SharedArrayBuffer while the app's main thread fetches the
//                   range through host.cas and wakes it (every page that hosts apps is
//                   cross-origin isolated, ADR 0044, so SharedArrayBuffer exists there).
//
// A backend is never trusted: every reader verifies what it gets (tree.js).
import { CasError } from './core.js';
import { Sha256 } from './sha256.js';

export class MemoryBackend {
  constructor(name = 'memory') { this.name = name; this.blobs = new Map(); this.stats = { reads: 0, bytesRead: 0, puts: 0 }; }
  async has(sha) { return this.blobs.has(sha); }
  hasSync(sha) { return this.blobs.has(sha); }
  readRangeSync(sha, start, end) {
    const b = this.blobs.get(sha);
    if (!b) throw new CasError('Cas:NotFound', `blob ${sha} not in ${this.name}`, { sha });
    const out = b.slice(start, Math.min(end, b.length));
    this.stats.reads++; this.stats.bytesRead += out.length;
    return out;
  }
  async readRange(sha, start, end) { return this.readRangeSync(sha, start, end); }
  putStream() {
    const h = new Sha256(); const parts = []; let n = 0;
    return {
      write: async (u8) => { h.update(u8); parts.push(Uint8Array.from(u8)); n += u8.length; },
      close: async (expected) => {
        const sha = h.digest();
        if (expected && expected !== sha) throw new CasError('Cas:HashMismatch', `bytes hash to ${sha}, expected ${expected}`, { expected, actual: sha });
        if (!this.blobs.has(sha)) { const b = new Uint8Array(n); let o = 0; for (const p of parts) { b.set(p, o); o += p.length; } this.blobs.set(sha, b); }
        this.stats.puts++;
        return sha;
      },
      abort: async () => {},
    };
  }
  async put(bytes, expected) { const w = this.putStream(); await w.write(bytes); return w.close(expected); }
}

// `call(op, args, transfer)` is the SDK's bridge call (sdk.v2.js `host.cas` wires it).
// `target` is 'platform' (the project's platform store, under the person's session) or 'local' (the host's
// browser store on the workspace origin). A Project uses one of each: `new Project({ platform: b('platform'),
// local: b('local') })`, so a local-only file's bytes only ever go to the 'local' one.
export class BridgeBackend {
  constructor({ call, handle, target = 'platform', name = 'host' }) { Object.assign(this, { call, handle, target, name }); }
  async has(sha) { return !!(await this.call('cas.has', { handle: this.handle, sha, target: this.target })).has; }
  async readRange(sha, start, end) {
    if (end <= start) return new Uint8Array(0);
    const parts = []; let got = 0;
    // One frame carries at most 16 MiB (the bridge's credit window); a larger range is several.
    for (let o = start; o < end; o += 16 << 20) {
      const r = await this.call('cas.blob', { handle: this.handle, sha, offset: o, length: Math.min(end, o + (16 << 20)) - o, target: this.target });
      const u = new Uint8Array(r.data); parts.push(u); got += u.length;
      if (u.length < Math.min(end, o + (16 << 20)) - o) break;
    }
    if (parts.length === 1) return parts[0];
    const out = new Uint8Array(got); let p = 0; for (const u of parts) { out.set(u, p); p += u.length; }
    return out;
  }
  putStream() {
    let id = null; const h = new Sha256();
    return {
      write: async (u8) => {
        h.update(u8);
        const copy = Uint8Array.from(u8).buffer;
        const r = await this.call('cas.put', { handle: this.handle, target: this.target, upload: id, data: copy }, [copy]);
        id = r.upload;
      },
      close: async (expected) => {
        const sha = h.digest();
        if (expected && expected !== sha) throw new CasError('Cas:HashMismatch', `bytes hash to ${sha}, expected ${expected}`, { expected, actual: sha });
        await this.call('cas.put', { handle: this.handle, target: this.target, upload: id, close: sha });
        return sha;
      },
      abort: async () => { if (id) await this.call('cas.put', { handle: this.handle, target: this.target, upload: id, abort: true }).catch(() => {}); },
    };
  }
  async put(bytes, expected) { const w = this.putStream(); await w.write(bytes); return w.close(expected); }
}

const MAX = 16 << 20; // one synchronous read: a chunk (CASFS mounts use <= 16 MiB chunks)

// The Worker side. `port` is a MessagePort whose other end is served by `serveSyncBridge`.
export class SyncBridge {
  constructor(port, { ctrl, data } = {}) {
    this.port = port;
    this.ctrl = ctrl || new Int32Array(new SharedArrayBuffer(16));
    this.data = data || new Uint8Array(new SharedArrayBuffer(MAX));
    this.stats = { reads: 0, bytes: 0 };
    port.postMessage({ type: 'casfs.sync.init', ctrl: this.ctrl, data: this.data });
  }
  hasSync() { return true; }
  readRangeSync(sha, start, end) {
    if (end - start > MAX) throw new CasError('Cas:RangeInvalid', `a synchronous read is at most ${MAX} bytes`);
    Atomics.store(this.ctrl, 0, 0);
    this.port.postMessage({ type: 'casfs.sync.read', sha, start, end });
    let waits = 0;
    while (Atomics.wait(this.ctrl, 0, 0, 30_000) === 'timed-out') {
      if (++waits > 2) throw new CasError('Cas:SourceOffline', `no answer for ${sha} in 60 s`);
    }
    const state = Atomics.load(this.ctrl, 0), n = Atomics.load(this.ctrl, 1);
    if (state === 2) {
      const [code, ...rest] = new TextDecoder().decode(this.data.slice(0, n)).split('\n');
      throw new CasError(code, rest.join('\n'));
    }
    this.stats.reads++; this.stats.bytes += n;
    return this.data.slice(0, n);
  }
}

// The helper side (the app's main thread, or a test's helper thread): answers reads from any async backend.
export function serveSyncBridge(port, backend) {
  let ctrl = null, data = null;
  port.onmessage = async (ev) => {
    const m = ev.data || {};
    if (m.type === 'casfs.sync.init') { ctrl = m.ctrl; data = m.data; return; }
    if (m.type !== 'casfs.sync.read' || !ctrl) return;
    try {
      const b = await backend.readRange(m.sha, m.start, m.end);
      if (b.length > data.length) throw new CasError('Cas:RangeInvalid', 'range larger than the bridge buffer');
      data.set(b, 0); Atomics.store(ctrl, 1, b.length); Atomics.store(ctrl, 0, 1);
    } catch (e) {
      const msg = new TextEncoder().encode(`${e.code || 'Cas:SourceOffline'}\n${e.message}`).subarray(0, 4096);
      data.set(msg, 0); Atomics.store(ctrl, 1, msg.length); Atomics.store(ctrl, 0, 2);
    }
    Atomics.notify(ctrl, 0);
  };
}

// The head over the bridge, for Project.commit({ heads, projectId }): a lost race comes back as
// { ok: false, current } and the core merges by path and retries, exactly as in memory.
export class BridgeHeads {
  constructor({ call, handle }) { Object.assign(this, { call, handle }); }
  async swap(_projectId, base, next) {
    const r = await this.call('cas.commit', { handle: this.handle, base: base ?? null, root: next });
    return r && r.ok === false ? { ok: false, current: r.current ?? null } : { ok: true };
  }
}
