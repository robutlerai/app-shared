// shell.js: the CASFS shell core (ADR 0063 "CASFS follow-ups": CASFS-SHELL; CASFS-COMPLETE round 2, 2026-10-28).
// A small POSIX-flavoured shell over one CASFS project (tree.js `Project`): words, quotes, pipes, `>`/`>>`/`<`
// redirection, `;` and `&&`, a working directory, and built-in commands that read and write the TREE through the
// same Project API as every app (so policies, mounts, sealed folders and grants refuse here exactly as there).
//
// WHY BUILT-INS FIRST. The plan is uutils coreutils compiled to WASI over wasi-mount.js; that needs the WASI
// runner in the app frame. The commands an engineer types most (ls, cat, head, tail, wc, grep, sort, uniq, cp, mv,
// rm, mkdir, echo, tee, pwd, cd, stat) are a few lines each over the Project API, never touch the network, and set
// the semantics the WASI binaries must keep (paths relative to the project, read-only mounts, `Cas:*` errors as
// "cmd: message"). The remaining coreutils as uutils WASI binaries are a follow-up, not faked.
//
// `run <module.wasm> [args...]` (APP-CASFS, 2026-10-28) runs a WASI COMMAND (a module exporting `_start` and importing
// nothing but `wasi_snapshot_preview1`) over the project: the working folder is the module's preopened `.` through
// wasi-mount.js (reads verified chunk by chunk, mounts read-only), stdin is the pipe's input, stdout and stderr come
// back as text, and every file the run wrote (the mount's overlay) is written into the project at the same path. The
// module is a project file, or an app-provided engine path the app's `fetchModule` resolves (the app decides which
// of its own modules may be named; the shell never fetches a URL itself). A module that is not a WASI command is
// refused by name: an engine LIBRARY (no `_start`, or imports of its own host) is `run: <m>: not a WASI command`,
// never half-run. The runner is the host's `wasi: { shim, makeWasiMount }` (@bjorn3/browser_wasi_shim 0.4.2, which
// the app vendors); without it `run` says so. A run is synchronous on the caller's thread, bounded by the module.
//
// CASFS commands: `cas head`, `cas policy <path>`, `cas mounts`, `cas stat <path>`, and `open <path>`, which asks
// the host (the `open` callback the app passes) to show the file; the shell never opens anything itself.
//
// Output is text. A command gets `stdin` (string) and returns { out, err, code }. Nothing here is async-unsafe:
// each pipeline stage finishes before the next starts (files in a project are bounded by the read cap).

const enc = new TextEncoder();
const dec = new TextDecoder();
const READ_CAP = 16 * 1024 * 1024; // the most one command reads into text

// ── parsing ────────────────────────────────────────────────────────────────

// Tokens: words (with quotes resolved) and operators | ; && > >> <.
export function tokenize(line) {
  const out = [];
  let i = 0;
  const n = line.length;
  while (i < n) {
    const ch = line[i];
    if (ch === ' ' || ch === '\t') { i++; continue; }
    if (ch === '#') break;
    if (ch === '|' || ch === ';' || ch === '<') { out.push({ op: ch }); i++; continue; }
    if (ch === '&' && line[i + 1] === '&') { out.push({ op: '&&' }); i += 2; continue; }
    if (ch === '>') { if (line[i + 1] === '>') { out.push({ op: '>>' }); i += 2; } else { out.push({ op: '>' }); i++; } continue; }
    let w = '';
    while (i < n && !' \t|;<>#'.includes(line[i]) && !(line[i] === '&' && line[i + 1] === '&')) {
      const c = line[i];
      if (c === "'") {
        const j = line.indexOf("'", i + 1);
        if (j < 0) throw new Error("unterminated '");
        w += line.slice(i + 1, j); i = j + 1;
      } else if (c === '"') {
        let j = i + 1;
        for (; j < n && line[j] !== '"'; j++) {
          if (line[j] === '\\' && j + 1 < n && '"\\$'.includes(line[j + 1])) { w += line[j + 1]; j++; } else w += line[j];
        }
        if (j >= n) throw new Error('unterminated "');
        i = j + 1;
      } else if (c === '\\' && i + 1 < n) { w += line[i + 1]; i += 2; } else { w += c; i++; }
    }
    out.push({ word: w });
  }
  return out;
}

// [{ join: ';' | '&&', pipeline: [{ argv, in, out, append }] }]
export function parse(line) {
  const toks = tokenize(line);
  const lists = [];
  let pipeline = [];
  let cmd = { argv: [], in: null, out: null, append: false };
  let join = ';';
  const endCmd = () => {
    if (!cmd.argv.length) throw new Error('syntax error: empty command');
    pipeline.push(cmd);
    cmd = { argv: [], in: null, out: null, append: false };
  };
  const endPipeline = (next) => {
    if (cmd.argv.length || pipeline.length) { endCmd(); lists.push({ join, pipeline }); }
    pipeline = []; join = next;
  };
  for (let k = 0; k < toks.length; k++) {
    const t = toks[k];
    if (t.word !== undefined) { cmd.argv.push(t.word); continue; }
    if (t.op === '|') { endCmd(); continue; }
    if (t.op === ';' || t.op === '&&') { endPipeline(t.op); continue; }
    const target = toks[++k];
    if (!target || target.word === undefined) throw new Error(`syntax error near ${t.op}`);
    if (t.op === '<') cmd.in = target.word; else { cmd.out = target.word; cmd.append = t.op === '>>'; }
  }
  if (cmd.argv.length || pipeline.length) { endCmd(); lists.push({ join, pipeline }); }
  return lists;
}

// ── paths ──────────────────────────────────────────────────────────────────

export function resolvePath(cwd, p) {
  const parts = (p.startsWith('/') ? [] : cwd.split('/').filter(Boolean));
  for (const s of p.split('/')) {
    if (!s || s === '.') continue;
    if (s === '..') { parts.pop(); continue; }
    parts.push(s);
  }
  return parts.join('/');
}

// ── the shell ──────────────────────────────────────────────────────────────

export class Shell {
  // project: a tree.js Project (or anything with stat/list/read/write/mkdir/rename/copy/delete); open(path) optional.
  // wasi: { shim, makeWasiMount } enables `run`; fetchModule(name) -> Uint8Array resolves an app engine path.
  constructor(project, { open = null, cwd = '', wasi = null, fetchModule = null } = {}) {
    this.p = project;
    this.open = open;
    this.wasi = wasi;
    this.fetchModule = fetchModule;
    this.cwd = cwd;
    this.lastCode = 0;
  }

  path(a) { return resolvePath(this.cwd, a); }
  async text(path) {
    const st = await this.p.stat(path);
    if (st.type !== 'file') throw Object.assign(new Error(`${path || '/'}: is a directory`), { code: 'Cas:IsADirectory' });
    if (st.size > READ_CAP) throw Object.assign(new Error(`${path}: larger than ${READ_CAP} bytes; read it with an app or a range`), { code: 'Cas:TooLarge' });
    return dec.decode(await this.p.read(path));
  }

  // Run one line. Returns { out, err, code }.
  async run(line) {
    let lists;
    try { lists = parse(line); } catch (e) { return { out: '', err: `sh: ${e.message}\n`, code: 2 }; }
    let out = '';
    let err = '';
    let code = 0;
    for (const { join, pipeline } of lists) {
      if (join === '&&' && code !== 0) continue;
      let stdin = '';
      for (let i = 0; i < pipeline.length; i++) {
        const c = pipeline[i];
        try {
          if (c.in) stdin = await this.text(this.path(c.in));
          const r = await this.exec(c.argv, stdin);
          err += r.err ?? '';
          code = r.code ?? 0;
          let o = r.out ?? '';
          if (c.out) {
            const dest = this.path(c.out);
            let prev = '';
            if (c.append) { try { prev = await this.text(dest); } catch (e) { if (e.code !== 'Cas:NotFound') throw e; } }
            await this.p.write(dest, enc.encode(prev + o));
            o = '';
          }
          stdin = o;
        } catch (e) {
          err += `${c.argv[0]}: ${String(e.message ?? e).replace(/^Cas:[A-Za-z]+: /, '')}\n`;
          code = 1;
          stdin = '';
        }
      }
      out += stdin;
    }
    this.lastCode = code;
    return { out, err, code };
  }

  async exec(argv, stdin) {
    const [name, ...args] = argv;
    const f = COMMANDS[name];
    if (!f) return { out: '', err: `${name}: command not found (see 'help')\n`, code: 127 };
    return f.call(this, args, stdin);
  }
}

// Inputs of a filter: the named files, or stdin when none.
async function inputs(sh, files, stdin) {
  if (!files.length) return [stdin];
  const out = [];
  for (const f of files) out.push(await sh.text(sh.path(f)));
  return out;
}
const lines = (s) => (s === '' ? [] : s.replace(/\n$/, '').split('\n'));
const nl = (arr) => (arr.length ? arr.join('\n') + '\n' : '');
function flags(args, known) {
  const f = {};
  const rest = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--') { rest.push(...args.slice(i + 1)); break; }
    if (/^-n$/.test(a) && known.includes('n:')) { f.n = Number(args[++i]); continue; }
    if (/^-\d+$/.test(a) && known.includes('n:')) { f.n = Number(a.slice(1)); continue; }
    if (a.startsWith('-') && a.length > 1 && !/^-\d/.test(a)) { for (const ch of a.slice(1)) f[ch] = true; continue; }
    rest.push(a);
  }
  return { f, rest };
}

const COMMANDS = {
  help() {
    return { out: 'ls cat head tail wc grep sort uniq echo pwd cd mkdir cp mv rm tee stat open cas run help\npipes |, redirection > >> <, ; and &&\nrun <module.wasm> [args]: a WASI command over this folder\n', code: 0 };
  },
  echo(args) {
    const { f, rest } = flags(args, '');
    return { out: rest.join(' ') + (f.n ? '' : '\n'), code: 0 };
  },
  pwd() { return { out: '/' + this.cwd + '\n', code: 0 }; },
  async cd(args) {
    const to = this.path(args[0] ?? '/');
    const st = await this.p.stat(to);
    if (st.type === 'file') return { err: `cd: ${args[0]}: not a directory\n`, code: 1 };
    this.cwd = to;
    return { code: 0 };
  },
  async ls(args) {
    const { f, rest } = flags(args, '');
    const targets = rest.length ? rest : ['.'];
    let out = '';
    for (const t of targets) {
      const p = this.path(t);
      const st = await this.p.stat(p);
      const items = st.type === 'file' ? [{ name: t, ...st }] : await this.p.list(p);
      if (targets.length > 1) out += `${t}:\n`;
      for (const e of items) {
        if (!f.a && e.name.startsWith('.')) continue;
        const name = e.name + (e.type === 'dir' || e.type === 'mount' ? '/' : '');
        out += f.l ? `${e.type === 'mount' ? 'm' : e.type[0]} ${String(e.size ?? '-').padStart(10)} ${(e.policy ?? '').padEnd(12)} ${name}\n` : `${name}\n`;
      }
    }
    return { out, code: 0 };
  },
  async cat(args, stdin) { return { out: (await inputs(this, args, stdin)).join(''), code: 0 }; },
  async head(args, stdin) {
    const { f, rest } = flags(args, 'n:');
    return { out: (await inputs(this, rest, stdin)).map((s) => nl(lines(s).slice(0, f.n ?? 10))).join(''), code: 0 };
  },
  async tail(args, stdin) {
    const { f, rest } = flags(args, 'n:');
    return { out: (await inputs(this, rest, stdin)).map((s) => nl(lines(s).slice(-(f.n ?? 10)))).join(''), code: 0 };
  },
  async wc(args, stdin) {
    const { f, rest } = flags(args, '');
    const all = !f.l && !f.w && !f.c;
    const ins = await inputs(this, rest, stdin);
    let out = '';
    ins.forEach((s, i) => {
      const cols = [];
      if (all || f.l) cols.push(String((s.match(/\n/g) ?? []).length).padStart(7));
      if (all || f.w) cols.push(String(s.split(/\s+/).filter(Boolean).length).padStart(7));
      if (all || f.c) cols.push(String(enc.encode(s).length).padStart(7));
      out += cols.join(' ') + (rest[i] ? ` ${rest[i]}` : '') + '\n';
    });
    return { out, code: 0 };
  },
  async grep(args, stdin) {
    const { f, rest } = flags(args, '');
    const [pat, ...files] = rest;
    if (pat === undefined) return { err: 'grep: usage: grep [-ivnc] pattern [file...]\n', code: 2 };
    let re;
    try { re = new RegExp(pat, f.i ? 'i' : ''); } catch { return { err: `grep: bad pattern: ${pat}\n`, code: 2 }; }
    const ins = await inputs(this, files, stdin);
    let out = '';
    let hits = 0;
    ins.forEach((s, k) => {
      let count = 0;
      lines(s).forEach((l, i) => {
        if (re.test(l) !== !!f.v) {
          count++;
          if (!f.c) out += (files.length > 1 ? `${files[k]}:` : '') + (f.n ? `${i + 1}:` : '') + l + '\n';
        }
      });
      if (f.c) out += (files.length > 1 ? `${files[k]}:` : '') + count + '\n';
      hits += count;
    });
    return { out, code: hits ? 0 : 1 };
  },
  async sort(args, stdin) {
    const { f, rest } = flags(args, '');
    let ls = (await inputs(this, rest, stdin)).flatMap(lines);
    ls = f.n ? ls.sort((a, b) => parseFloat(a) - parseFloat(b)) : ls.sort();
    if (f.r) ls.reverse();
    if (f.u) ls = ls.filter((l, i) => i === 0 || l !== ls[i - 1]);
    return { out: nl(ls), code: 0 };
  },
  async uniq(args, stdin) {
    const { f, rest } = flags(args, '');
    const ls = (await inputs(this, rest, stdin)).flatMap(lines);
    const out = [];
    for (let i = 0; i < ls.length; ) {
      let j = i;
      while (j < ls.length && ls[j] === ls[i]) j++;
      out.push(f.c ? `${String(j - i).padStart(7)} ${ls[i]}` : ls[i]);
      i = j;
    }
    return { out: nl(out), code: 0 };
  },
  async tee(args, stdin) {
    const { f, rest } = flags(args, '');
    for (const t of rest) {
      const p = this.path(t);
      let prev = '';
      if (f.a) { try { prev = await this.text(p); } catch (e) { if (e.code !== 'Cas:NotFound') throw e; } }
      await this.p.write(p, enc.encode(prev + stdin));
    }
    return { out: stdin, code: 0 };
  },
  async mkdir(args) {
    const { f, rest } = flags(args, '');
    for (const d of rest) {
      const p = this.path(d);
      if (f.p) {
        const segs = p.split('/');
        for (let i = 1; i <= segs.length; i++) {
          const sub = segs.slice(0, i).join('/');
          try { await this.p.stat(sub); } catch { await this.p.mkdir(sub); }
        }
      } else await this.p.mkdir(p);
    }
    return { code: 0 };
  },
  async cp(args) {
    const { rest } = flags(args, '');
    if (rest.length !== 2) return { err: 'cp: usage: cp from to\n', code: 2 };
    await this.p.copy(this.path(rest[0]), await intoDir(this, rest[0], rest[1]));
    return { code: 0 };
  },
  async mv(args) {
    const { rest } = flags(args, '');
    if (rest.length !== 2) return { err: 'mv: usage: mv from to\n', code: 2 };
    await this.p.rename(this.path(rest[0]), await intoDir(this, rest[0], rest[1]));
    return { code: 0 };
  },
  async rm(args) {
    const { f, rest } = flags(args, '');
    for (const t of rest) {
      const p = this.path(t);
      const st = await this.p.stat(p);
      if (st.type === 'dir' && !f.r) return { err: `rm: ${t}: is a folder (use rm -r)\n`, code: 1 };
      await this.p.delete(p);
    }
    return { code: 0 };
  },
  async stat(args) {
    let out = '';
    for (const t of args) {
      const s = await this.p.stat(this.path(t));
      out += `${t}: ${s.type}${s.size !== undefined ? ` ${s.size} bytes` : ''} policy ${s.policy}${s.sha256 ? ` sha256 ${s.sha256}` : ''}${s.readOnly ? ' read-only' : ''}\n`;
    }
    return { out, code: 0 };
  },
  async open(args) {
    if (!this.open) return { err: 'open: this shell has no app to open files with\n', code: 1 };
    for (const t of args) await this.open(this.path(t));
    return { code: 0 };
  },
  async cas(args) {
    const [sub, ...rest] = args;
    if (sub === 'head') return { out: (this.p.baseRoot ?? '(empty)') + '\n', code: 0 };
    if (sub === 'policy' || sub === 'stat') return COMMANDS.stat.call(this, rest);
    if (sub === 'mounts') {
      const out = [];
      const walk = async (dir) => {
        for (const e of await this.p.list(dir)) {
          const path = dir ? `${dir}/${e.name}` : e.name;
          if (e.type === 'mount') out.push(`${path} -> ${e.source.kind === 'pdk' ? `${e.source.pkg}@${e.source.version}` : e.source.id} @ ${e.root.slice(0, 12)}`);
          else if (e.type === 'dir') await walk(path);
        }
      };
      await walk('');
      return { out: nl(out), code: 0 };
    }
    return { err: 'cas: usage: cas head | cas mounts | cas policy <path> | cas stat <path>\n', code: 2 };
  },
};

// ── run: a WASI command over the project (see the file header) ───────────────
const WASM_MAX = 64 * 1024 * 1024;
const READ_AHEAD_MAX = 48 * 1024 * 1024; // below tree.js's default 64 MiB chunk cache
COMMANDS.run = async function run(args, stdin) {
  if (!this.wasi || !this.wasi.shim || !this.wasi.makeWasiMount) return { err: 'run: this shell has no WASI runner\n', code: 1 };
  const [mod, ...argv] = args;
  if (!mod) return { err: 'run: usage: run <module.wasm> [args...]\n', code: 2 };
  let bytes;
  if (mod.startsWith('/')) {
    // An absolute name is the app's own module, resolved by the app; a project path is written without the slash.
    if (!this.fetchModule) return { err: `run: ${mod}: this app names no modules of its own; give a project path\n`, code: 1 };
    bytes = await this.fetchModule(mod);
    if (!bytes) return { err: `run: ${mod}: not a module this app offers\n`, code: 1 };
  } else {
    const st = await this.p.stat(this.path(mod));
    if (st.type !== 'file') return { err: `run: ${mod}: is a directory\n`, code: 1 };
    if (st.size > WASM_MAX) return { err: `run: ${mod}: larger than ${WASM_MAX} bytes\n`, code: 1 };
    bytes = await this.p.read(this.path(mod));
  }
  let m;
  try { m = await WebAssembly.compile(bytes); } catch (e) { return { err: `run: ${mod}: not a WebAssembly module (${String(e && e.message || e).slice(0, 120)})\n`, code: 126 }; }
  const own = [...new Set(WebAssembly.Module.imports(m).map((i) => i.module))].filter((x) => x !== 'wasi_snapshot_preview1');
  const start = WebAssembly.Module.exports(m).some((e) => e.name === '_start' && e.kind === 'function');
  if (!start || own.length) return { err: `run: ${mod}: not a WASI command (${!start ? 'it exports no _start' : 'it imports ' + own.join(', ')}); an engine library runs from its own panel\n`, code: 126 };
  const { shim, makeWasiMount } = this.wasi;
  await this.p.loadTree(this.cwd);
  // READ AHEAD. The WASI face reads synchronously from the core's chunk cache, and an app's platform backend (the bridge) can
  // only read asynchronously: a file not read ahead fails inside the run (seen live, 2026-10-28: linecount counted 0 lines and
  // the mount named the blob). Every argument that names a project file is read first, within the cache's budget; a file the
  // command opens without naming it is refused by name below and the run's code is not 0.
  let ahead = 0;
  for (const a of argv) {
    if (!a || a.startsWith('-')) continue;
    let st = null; try { st = await this.p.stat(this.path(a)); } catch { st = null; }
    if (!st || st.type !== 'file' || ahead + st.size > READ_AHEAD_MAX) continue;
    try { await this.p.read(this.path(a)); ahead += st.size; } catch { /* refused or unreadable: the run says so */ }
  }
  const mnt = makeWasiMount(shim, this.p, this.cwd);
  const outB = [], errB = [];
  const fds = [
    new shim.OpenFile(new shim.File(enc.encode(stdin || ''))),
    new shim.ConsoleStdout((b) => outB.push(b.slice())),
    new shim.ConsoleStdout((b) => errB.push(b.slice())),
    new shim.PreopenDirectory('.', mnt.root.contents),
  ];
  const w = new shim.WASI([mod.split('/').pop(), ...argv], [], fds);
  let code;
  try {
    const inst = await WebAssembly.instantiate(m, { wasi_snapshot_preview1: w.wasiImport });
    code = w.start(inst);
  } catch (e) {
    return { out: dec.decode(cat(outB)), err: dec.decode(cat(errB)) + `run: ${mod}: trapped (${String(e && e.message || e).slice(0, 160)})\n`, code: 134 };
  }
  // Files the run wrote, back into the project at the same path (inside a mount the mount refused the write).
  const wrote = [];
  for (const [rel, data] of mnt.collect()) { const dest = this.cwd ? `${this.cwd}/${rel}` : rel; await this.p.write(dest, data instanceof Uint8Array ? data : new Uint8Array(data)); wrote.push(dest); }
  let err = dec.decode(cat(errB));
  for (const e of mnt.errors) err += `run: ${String(e && e.message || e).replace(/^Cas:[A-Za-z]+: /, '')}\n`;
  return { out: dec.decode(cat(outB)), err, code: mnt.errors.length && !code ? 1 : (code ?? 0), wrote };
};
function cat(parts) { let n = 0; for (const p of parts) n += p.length; const o = new Uint8Array(n); let at = 0; for (const p of parts) { o.set(p, at); at += p.length; } return o; }

// `cp a dir/` and `cp a dir` (an existing folder) both mean dir/a.
async function intoDir(sh, from, to) {
  const dest = sh.path(to);
  let isDir = to.endsWith('/');
  if (!isDir) { try { isDir = (await sh.p.stat(dest)).type === 'dir'; } catch { isDir = false; } }
  return isDir ? resolvePath(dest, from.split('/').pop()) : dest;
}

export const SHELL_COMMANDS = Object.keys(COMMANDS);
