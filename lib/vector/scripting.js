/**
 * scripting.js — the script RUNNER and script STORE, shared by every app that
 * exposes a command surface.
 *
 * Extracted from vector-editor so the video apps get the same sandbox instead
 * of a drifting copy. A script is an async function BODY that receives
 * `(api, args)`: `api.cmd(name, args)` dispatches into the HOST's own command
 * vocabulary (vector's registry, video's agent verbs) and `api.log(...)`
 * appends to the trace. Budgets: 500 commands, caller-tunable time cap up to
 * 20s. The whole run is ONE undo step, and `revertOnError` rolls a failed run
 * back atomically.
 *
 * SECURITY MODEL (unchanged, decided 2026-07): the Function-shadow sandbox is
 * a SOFT boundary — shadowed globals blank out casual reach, but a determined
 * constructor-chain escape is possible. The HARD boundary is the widget's
 * sandbox iframe CSP (connect-src allowlist). Do not present this as more
 * than it is; do not harden further without a product decision.
 *
 * Injected:
 *   getCommand(name) -> handler | undefined   host command lookup
 *   undo                                       the scene undo manager
 *   metaGet/metaSet                            collab doc meta (script store)
 *   blocked                                    command names scripts may not call
 *   defaults                                   built-in scripts (never stored)
 *   onSettle()                                 optional post-run hook (layout)
 *   helpers                                    pure-math bundle exposed to
 *                                              scripts as `api.fx` (fx-scripts'
 *                                              FX_HELPERS in the vector apps)
 *
 * EFFECT SCRIPTS: a script defined with `effect: true` is a GEOMETRY EFFECT —
 * non-destructive, re-tunable, listed in the inspector's Effects ＋ menu and
 * replayed from a stored base by the host's pathFx driver. The flag is pure
 * metadata here; the contract (mutate only args.id via setPath) lives with
 * the driver.
 */

export function createScripting({ getCommand, undo, metaGet, metaSet, blocked = [], defaults = [], onSettle = null, helpers = null , parentOf = null }) {
  // `batch` is NOT here: it is the only way to draw a composed slide at a
  // sane speed (one Yjs transaction per chunk instead of one per shape), and
  // the api wrapper below gates every STEP inside it exactly as if the script
  // had called that step itself — deny list, scope check and op budget.
  const RUN_BLOCKED = new Set(['run', 'runScript', 'screenshot', '__screenshot', 'exportPng', ...blocked]);

  /**
   * UNTRUSTED SCRIPTS (trust: 'library').
   *
   * A script installed from a community library runs with the widget's own
   * authority, and the widget sandbox does not protect the DOCUMENT from it.
   * Two limits, because they fail differently:
   *
   *   1. a command DENY list — the commands that reach past the document
   *      (the host, the network, the version history, the script store)
   *   2. an object SCOPE — a library script may only touch what the user had
   *      SELECTED when it ran, plus whatever it created itself
   *
   * (2) is the real control: it does not depend on having enumerated every
   * dangerous command correctly, and it matches what someone means when they
   * click "run this on my selection". (1) is the backstop for the commands
   * that take no node id at all.
   */
  const LIB_DENY = new Set([
    // reach the host, the network, or the user's storage
    'addImage', 'seedLibraries', 'seedLibraryComponents', 'removeLibrary', 'importFigma', 'exportSvg', 'importComponent',
    // the version history is the undo of last resort — a script must not be
    // able to spam it, rename it, or read old revisions of the document
    'checkpoint', 'renameCheckpoint', 'getHistory', 'getVersion',
    // rewriting the script store would let one install replace the others
    'defineScript', 'deleteScript',
    // whole-document and whole-page destruction is out of scope by definition
    'clearScene', 'deletePage', 'addPage',
    // publishing anything under the user's identity
    'publishScript', 'publishComponent',
  ]);
  /** Command args that NAME a node. Any of these must be in scope. */
  const NODE_ARGS = ['id', 'ids', 'nodeId', 'parent', 'target', 'maskId', 'frameId', 'source', 'from', 'to', 'componentId', 'instanceOf', 'styleId', 'slideId'];
  const LIB_MAX_NEW = 24;   // TOP-LEVEL spawns; a group counts once, its children are free

  const scriptsGet = () => { const s = metaGet('scripts'); return s && Array.isArray(s.list) ? s : { list: [] }; };
  /** Stored scripts win over a same-named default; defaults are never stored. */
  const allScripts = () => {
    const stored = scriptsGet().list;
    const names = new Set(stored.map((s) => s.name));
    return [...defaults.filter((s) => !names.has(s.name)).map((s) => ({ ...s, builtin: true })), ...stored];
  };

  const handlers = {
    run: async (a = {}, ctx) => {
      const src = typeof a.script === 'string' ? a.script : '';
      if (!src) return { error: 'script: string required' };
      if (src.length > 32768) return { error: 'script too large (32KB cap)' };
      const dry = !!a.dryRun;
      // preview: mid-gesture run (live param scrub). The caller owns the undo
      // boundary — we skip the trailing stopCapturing so the whole scrub +
      // commit collapses into ONE step (sealed by the panel on release).
      const preview = !!a.preview;
      // Budget is caller-tunable up to 20s: the UI script runner passes 15s
      // (template scripts build dozens of nodes); agent calls default to 2s.
      // MAX_OPS is the real safety bound; the wall clock only guards against a
      // hung await. 20s was tight enough that the 10-slide deck generator died
      // mid-run on a cold font cache or a throttled background tab.
      // OPS is caller-tunable too: a composed ten-slide deck is ~900 commands
      // and every one of them lands on a node the script itself created. The
      // SCOPE check (below) is what stops a script touching someone elses
      // work; this cap only stops a runaway loop.
      const MAX_OPS = Math.min(4000, Math.max(50, +a.maxOps || 500)), MAX_MS = Math.min(60000, Math.max(500, +a.maxMs || 2000));
      const t0 = Date.now();
      let ops = 0;
      const trace = [];
      // UNTRUSTED: scope starts at the selection and grows only by what this
      // run creates, so a library script can reach exactly as far as the user
      // pointed it and no further.
      const untrusted = a.trust === 'library';
      const scope = new Set();
      let made = 0;
      if (untrusted) {
        // ATTACHED: a script effect fires on a node, and that node (with its
        // whole subtree) is what the script is FOR — a component's own script
        // can do as it likes to the component it lives on.
        for (const r9 of (Array.isArray(a.scopeRoots) ? a.scopeRoots : [])) if (r9) scope.add(String(r9));
        try {
          const sel = getCommand('getSelection') ? await getCommand('getSelection')({}, ctx) : null;
          for (const i9 of (sel && sel.ids) || []) scope.add(String(i9));
        } catch (_) { /* no selection surface: scope stays empty */ }
      }
      // SUBTREE-CLOSED: a node is in scope if IT or any ANCESTOR is. That is
      // what makes "act on the thing I gave you" usable — a script hands a
      // frame and then fills it with children, and every child is covered by
      // the frame without being enumerated. It is also what makes the creation
      // budget mean something sane: only spawns OUTSIDE existing scope count,
      // so one group of forty children costs one.
      const inScope = (idv) => {
        let cur = idv, guard = 0;
        while (cur && guard++ < 64) {
          if (scope.has(cur)) return true;
          cur = parentOf ? parentOf(cur) : null;
        }
        return false;
      };
      const scopeCheck = (name, args) => {
        if (!untrusted || !args || typeof args !== 'object') return;
        for (const k of NODE_ARGS) {
          const v = args[k];
          if (v == null) continue;
          const list = Array.isArray(v) ? v : [v];
          for (const one of list) {
            const idv = String(one);
            if (!idv || idv === 'null') continue;
            // reorderNode's `to` takes POSITION KEYWORDS as well as ids —
            // 'back' is not a node, and treating it as one made any library
            // script that sends its own artwork behind fail its scope check
            if (k === 'to' && ['back', 'front', 'forward', 'backward'].includes(idv)) continue;
            if (!inScope(idv)) throw new Error(name + ': out of scope — this script may only touch what it was given, and what it made (' + k + ')');
          }
        }
      };
      const scopeAdd = (r) => {
        if (!untrusted || !r || typeof r !== 'object') return;
        const add = (v) => {
          if (typeof v !== 'string' || !v || inScope(v)) return;   // already covered by an ancestor
          if (++made > LIB_MAX_NEW) throw new Error('this script may create at most ' + LIB_MAX_NEW + ' top-level objects');
          scope.add(v);
        };
        if (r.id) add(r.id);
        if (Array.isArray(r.ids)) r.ids.forEach(add);
        if (Array.isArray(r.made)) r.made.forEach(add);
        // a batch's creations are inside its per-step results
        if (Array.isArray(r.results)) for (const one of r.results) { if (one && one.id) add(one.id); if (one && Array.isArray(one.ids)) one.ids.forEach(add); }
      };
      const api = Object.freeze({
        cmd: async (name, args) => {
          if (++ops > MAX_OPS) throw new Error('op budget exceeded (' + MAX_OPS + ' commands)');
          if (Date.now() - t0 > MAX_MS) throw new Error('time budget exceeded (' + MAX_MS + 'ms)');
          if (RUN_BLOCKED.has(name)) throw new Error('command not scriptable: ' + name);
          if (untrusted && LIB_DENY.has(name)) throw new Error(name + ': not available to a script installed from a library');
          // A BATCH IS ITS STEPS. Checking only the outer call would let one
          // command carry sixty unchecked ones — every step pays the same op
          // budget, deny list and scope check it would pay on its own. Step
          // ids that name a PRIOR step's result ('$hero') are resolved by the
          // host, never by the caller, so they cannot smuggle a foreign id.
          if (name === 'batch') {
            const steps = (args && Array.isArray(args.steps)) ? args.steps : [];
            ops += steps.length;
            if (ops > MAX_OPS) throw new Error('op budget exceeded (' + MAX_OPS + ' commands)');
            for (const st of steps) {
              const sn = st && st.name;
              if (!sn || sn === 'batch') throw new Error('batch: a step needs a command name, and cannot be another batch');
              if (RUN_BLOCKED.has(sn)) throw new Error('command not scriptable: ' + sn);
              if (untrusted && LIB_DENY.has(sn)) throw new Error(sn + ': not available to a script installed from a library');
              scopeCheck(sn, st.args);
            }
          }
          const fn = getCommand(name);
          if (!fn) throw new Error('unknown command: ' + name);
          scopeCheck(name, args);
          if (trace.length < 600) trace.push({ cmd: name, args });
          if (dry) return { dry: true };
          const r = await fn(args || {}, ctx);
          if (r && r.error) throw new Error(name + ': ' + r.error);
          scopeAdd(r);
          return r;
        },
        log: (...xs) => { if (trace.length < 600) trace.push({ log: xs.map((x) => typeof x === 'string' ? x : JSON.stringify(x)).join(' ').slice(0, 400) }); },
        // TRUE on a live-scrub pass. A generator must not touch the SELECTION
        // while previewing: the panel restores between passes, which deletes
        // what the last pass made, and a selection pointing at it is pruned —
        // so a script that selects its own output loses the subject it was
        // supposed to draw around after the first frame.
        preview,
        ...(helpers ? { fx: helpers } : {}),
      });
      let fn;
      if (a.builtin) {
        // FIRST-PARTY scripts ship inside our own bundle, so the global
        // shadowing below is not what protects the user from them — the code is
        // ours. Compile them as a blob: ES module, which the widget CSP DOES
        // permit (`script-src ... blob:`), instead of `new Function`, which
        // needs 'unsafe-eval' and is refused. Without this every built-in
        // script — the deck generator, the pitch composer, every path effect
        // and generator — dies at parse with a CSP violation.
        let url = null;
        try {
          const mod = 'export default async function(api, args) {\n"use strict";\n' + src + '\n}';
          url = URL.createObjectURL(new Blob([mod], { type: 'text/javascript' }));
          fn = (await import(/* @vite-ignore */ url)).default;
        } catch (err) {
          return { error: 'syntax: ' + ((err && err.message) || 'parse failed') };
        } finally { if (url) { try { URL.revokeObjectURL(url); } catch (_) {} } }
      } else {
        try {
          // The script becomes an async function BODY; shadowed params blank out
          // the reachable browser globals; strict mode kills sloppy `this`.
          fn = new Function(
            'api', 'args',
            'window', 'document', 'globalThis', 'self', 'top', 'parent', 'frames',
            'localStorage', 'sessionStorage', 'indexedDB', 'fetch', 'XMLHttpRequest',
            'WebSocket', 'Worker', 'importScripts', 'Function', 'host',
            '"use strict"; return (async () => {\n' + src + '\n})();'
          );
        } catch (err) { return { error: 'syntax: ' + ((err && err.message) || 'parse failed') }; }
      }
      // one undo step for the whole script — same contract as batch
      const origStop = undo.stopCapturing;
      undo.stopCapturing = () => {};
      let result, error = null;
      try { result = await fn(api, a.args); }
      catch (err) { error = (err && err.message) || 'script failed'; }
      finally { undo.stopCapturing = origStop; if (!preview) { try { undo.stopCapturing(); } catch (_) {} } }
      // A failed script should not leave half its work behind: the whole run
      // is ONE undo step, so revertOnError rolls it back atomically.
      if (error && a.revertOnError && !dry) { try { undo.undo(); } catch (_) {} }
      if (onSettle) { try { onSettle(); } catch (_) {} }
      let out = null;
      if (!error && result !== undefined) {
        try { out = JSON.parse(JSON.stringify(result)); } catch (_) { out = String(result); }
      }
      return error
        ? { ok: false, error, ops, trace: trace.slice(-25) }
        : { ok: true, result: out, ops, ...(dry ? { trace } : {}) };
    },

    defineScript: ({ name, description, params, code, effect, section, live, trust } = {}) => {
      // The set here must accept anything the PUBLISH side lets into a
      // library, or a shared script becomes uninstallable: "Pitch deck
      // (10 slides)" published fine and then every install of its library
      // failed on this line. Parens, plus and dots are ordinary title
      // punctuation; the name is display + lookup key, not an identifier.
      if (!name || !/^[A-Za-z][\w ().+-]{0,39}$/.test(String(name))) return { error: 'name: 1-40 chars, starts with a letter (letters/digits/space/dash/parens)' };
      if (typeof code !== 'string' || !code.trim()) return { error: 'code: string required (same contract as the run command; param values arrive in args)' };
      if (code.length > 32768) return { error: 'code too large (32KB cap)' };
      const ps = Array.isArray(params) ? params : [];
      if (ps.length > 12) return { error: 'params: 12 max' };
      // range = slider (min/max/step), select = dropdown (options), node/nodes
      // = object picker (value is a node id / id list, filled from selection).
      const types = ['number', 'string', 'boolean', 'color', 'range', 'select', 'node', 'nodes'];
      for (const p of ps) {
        if (!p || !/^[A-Za-z]\w{0,19}$/.test(String(p.key || ''))) return { error: 'param key: starts with a letter, 20 chars max' };
        if (p.type && !types.includes(p.type)) return { error: 'param type must be ' + types.join('/') };
        // 40, not 24: the builtin deck generators carry 26 style options, and
        // an install-side cap tighter than what a builtin (or the publish
        // side) allows makes a shared script uninstallable.
        if (p.type === 'select' && !(Array.isArray(p.options) && p.options.length && p.options.length <= 40)) return { error: 'select param needs options: 1-40 strings' };
      }
      const S = scriptsGet(); const list = S.list.slice();
      const at = list.findIndex((s) => s.name === name);
      const paramDef = (p) => ({
        key: p.key, label: p.label ? String(p.label).slice(0, 40) : '', type: p.type || 'string',
        ...(p.default !== undefined ? { default: p.default } : {}),
        ...(p.type === 'range' ? { min: isFinite(+p.min) ? +p.min : 0, max: isFinite(+p.max) ? +p.max : 100, step: isFinite(+p.step) && +p.step > 0 ? +p.step : 1 } : {}),
        ...(p.type === 'select' ? { options: p.options.slice(0, 24).map((o) => String(o).slice(0, 40)) } : {}),
        ...(p.when && typeof p.when === 'object' ? { when: { ...p.when } } : {}), // show only when another param matches
      });
      const def = {
        id: at >= 0 ? list[at].id : 'scr-' + Math.random().toString(36).slice(2, 8),
        name: String(name), description: description ? String(description).slice(0, 200) : '',
        params: ps.map(paramDef),
        code,
        ...(effect ? { effect: true } : {}),
        // live: the script only MODIFIES what it touches, so the Scripts panel
        // can scrub it against a snapshot (generators qualify too — a restore
        // deletes whatever the preview created)
        ...(live ? { live: true } : {}),
        // PROVENANCE, stamped at the install boundary and never cleared by an
        // edit — editing a stranger's script does not make it yours.
        ...(trust === 'library' ? { trust: 'library' } : {}),
        ...(section ? { section: String(section).slice(0, 24) } : {}),
      };
      if (at >= 0) list[at] = def; else list.push(def);
      metaSet('scripts', { ...S, list });
      return { ok: true, id: def.id, updated: at >= 0 };
    },

    deleteScript: ({ name, id } = {}) => {
      const S = scriptsGet();
      const list = S.list.filter((s) => !((name && s.name === name) || (id && s.id === id)));
      if (list.length === S.list.length) return { error: 'no such script' };
      metaSet('scripts', { ...S, list });
      return { ok: true, removed: S.list.length - list.length };
    },

    listScripts: () => ({ ok: true, scripts: allScripts().map((s) => ({ id: s.id, name: s.name, description: s.description, params: s.params, codeChars: s.code.length, ...(s.builtin ? { builtin: true } : {}), ...(s.effect ? { effect: true } : {}), ...(s.live ? { live: true } : {}), ...(s.section ? { section: s.section } : {}), ...(s.trust ? { trust: s.trust } : {}) })) }),

    runScript: async ({ name, id, args, params, scopeRoots } = {}, ctx) => {
      const s = allScripts().find((x) => (name && x.name === name) || (id && x.id === id));
      if (!s) return { error: 'no such script' };
      // A script's DECLARED defaults are part of its contract: omitting an arg
      // must mean "use the default", not "undefined". Without this a caller
      // that passes nothing got 0/NaN everywhere (Speed lines drew 4 lines
      // instead of 48). `params` is accepted as an alias for `args`.
      const defs = {};
      for (const p of (s.params || [])) if (p && p.key !== undefined && p.default !== undefined) defs[p.key] = p.default;
      // `builtin` routes first-party scripts through the CSP-legal blob module
      // path; anything stored by a user keeps the shadowed-globals compile.
      return handlers.run({ script: s.code, args: { ...defs, ...(args || params || {}) }, maxMs: 45000, maxOps: 4000, revertOnError: true, trust: s.trust, builtin: !!s.builtin, scopeRoots }, ctx);
    },
  };

  return { handlers, scriptsGet, allScripts };
}
