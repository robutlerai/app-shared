/**
 * Typst engine boot — shared by paper.js (main-thread fallback) and
 * typst-worker.js (the D1 worker). DOM-free on purpose: everything here runs
 * against `globalThis`, because the same code must boot inside a Worker,
 * where `window` does not exist.
 */

/**
 * The typst wasm runtime constructs trivial CONSTANT functions through js-sys
 * (`new Function("return 0")`) — the one eval-shaped thing in its startup
 * path, and the widget CSP (rightly) has no 'unsafe-eval'. This shim builds
 * those exact constant bodies BY HAND (no string evaluation of any kind) and
 * delegates every other call to the native constructor, which stays
 * CSP-blocked — the security posture is unchanged: no arbitrary string is
 * ever evaluated. NOTE: `Function` is patched PROCESS-WIDE in whichever
 * context calls this (widget page or worker).
 */
export function installCspSafeFunctionShim() {
  const g = globalThis;
  if (g.__docsFnShim) return;
  const Native = Function;
  const shim = function (...args) {
    const body = args.length ? String(args[args.length - 1]).trim() : '';
    const params = args.slice(0, -1);
    if (params.length === 0) {
      if (body === '') return function () {};
      // wasm-bindgen's globalThis probe: `Function("return this")()`
      if (/^return\s+(?:this|self|window|globalThis)\s*;?$/.test(body)) return function () { return globalThis; };
      // typst.ts placeholder stubs: `Function("throw new Error('…')")`
      const thr = /^throw\s+new\s+Error\(\s*(['"])((?:(?!\1)[^\\])*)\1\s*\)\s*;?$/.exec(body);
      if (thr) { const msg = thr[2]; return function () { throw new Error(msg); }; }
      const m = /^return\s+(.+?)\s*;?$/.exec(body);
      if (m) {
        const lit = m[1];
        if (/^-?\d+(?:\.\d+)?$/.test(lit)) { const v = Number(lit); return function () { return v; }; }
        if (lit === 'true') return function () { return true; };
        if (lit === 'false') return function () { return false; };
        if (lit === 'null') return function () { return null; };
        if (lit === 'undefined') return function () { return undefined; };
        const str = /^(['"])((?:(?!\1)[^\\])*)\1$/.exec(lit);
        if (str) { const v = str[2]; return function () { return v; }; }
      }
    }
    // identity / argument-projection: `Function("path", "return path")`
    if (params.length >= 1 && params.every((p2) => /^[A-Za-z_$][\w$]*$/.test(String(p2).trim()))) {
      const names = params.map((p2) => String(p2).trim());
      const pm = /^return\s+([A-Za-z_$][\w$]*)\s*;?$/.exec(body);
      if (pm) {
        const idx = names.indexOf(pm[1]);
        if (idx !== -1) return function (...a) { return a[idx]; };
      }
      // dynamic-import trampoline: `Function("m", "return import(m)")` — a
      // real import() call (module loads stay CSP-governed), not an eval
      const im = /^return\s+import\(\s*([A-Za-z_$][\w$]*)\s*\)\s*;?$/.exec(body);
      if (im) {
        const idx = names.indexOf(im[1]);
        if (idx !== -1) return function (...a) { return import(a[idx]); };
      }
      if (body === '') return function () {};
    }
    try { (g.__fnMisses = g.__fnMisses || []).push(args.map((a) => String(a).slice(0, 200))); } catch (_) {}
    return Native.apply(this, args);
  };
  shim.prototype = Native.prototype;
  try { g.Function = shim; g.__docsFnShim = true; } catch (_) {}
}

/* --------------------------------------------------------------- fonts --- */

const GF = 'https://cdn.jsdelivr.net/npm/@expo-google-fonts';

// Times-metric faces (Tinos, Apache-2.0) — the IEEE/arXiv templates set
// font: ("Tinos", …); missing faces fall back to Libertinus silently.
// Tinos TTFs via the @expo-google-fonts NPM package. jsdelivr 403s the
// `gh/google/fonts` RAW path (that repo exceeds its GitHub-CDN size limit,
// so every face came back 403 → silent Libertinus fallback); the npm
// package has no such limit and serves real TTFs (200).
export const LATIN_FONTS = ['Tinos_400Regular', 'Tinos_700Bold', 'Tinos_400Regular_Italic', 'Tinos_700Bold_Italic']
  .map((f) => `${GF}/tinos/${f}.ttf`);

/**
 * The compiler's built-in book is Latin-only (Libertinus / NewCM / DejaVu from
 * typst-assets), so every CJK codepoint typeset as a tofu box. Noto Serif
 * {JP,KR,SC} covers them, but each face is ~6MB, so a script's faces are
 * fetched only once the document actually contains that script.
 */
export const CJK_SCRIPTS = [
  { key: 'jp', label: 'Japanese', test: /[぀-ヿ]/, faces: [`${GF}/noto-serif-jp/NotoSerifJP_400Regular.ttf`, `${GF}/noto-serif-jp/NotoSerifJP_700Bold.ttf`] },
  { key: 'kr', label: 'Korean', test: /[ᄀ-ᇿ가-힯]/, faces: [`${GF}/noto-serif-kr/NotoSerifKR_400Regular.ttf`, `${GF}/noto-serif-kr/NotoSerifKR_700Bold.ttf`] },
  { key: 'zh', label: 'Chinese', test: /[㐀-䶿一-鿿豈-﫿]/, faces: [`${GF}/noto-serif-sc/NotoSerifSC_400Regular.ttf`, `${GF}/noto-serif-sc/NotoSerifSC_700Bold.ttf`] },
];

/**
 * Boot a fresh typst.ts snippet engine with the given CJK script set. The
 * font book is SEALED at the first compile, so growing the set means booting
 * a fresh engine — callers own that lifecycle (and must repopulate the
 * shadow FS afterwards).
 */
export async function bootTypst(scripts, fontUrls) {
  installCspSafeFunctionShim();
  const g = globalThis;
  // TypstSnippet is only exported by the contrib/snippet submodule (the
  // package root drops it).
  const m = await import('https://esm.sh/@myriaddreamin/typst.ts@0.7.0');
  const snip = await import('https://esm.sh/@myriaddreamin/typst.ts@0.7.0/es2022/contrib/snippet.mjs');
  const TypstSnippet = snip.TypstSnippet;
  const { MemoryAccessModel } = m;
  // Own instance with LOCAL compiler/renderer builders rather than the
  // module's shared $typst singleton (the singleton's compiler is cached
  // module-side and cannot be rebuilt).
  const $typst = new TypstSnippet({
    compiler: TypstSnippet.buildLocalCompiler,
    renderer: TypstSnippet.buildLocalRenderer,
  });
  g.__typstInit = { snip: !!TypstSnippet, mam: !!MemoryAccessModel, scripts: [...scripts] };
  try {
    // Registering an access model SKIPS the snippet's env fallback that calls
    // `new Function(...)` (esm.sh's process shim makes it think it's Node).
    // MemoryAccessModel = the in-memory FS our mapShadow() calls populate.
    $typst.use(TypstSnippet.withAccessModel(new MemoryAccessModel()));
    const fonts = [...LATIN_FONTS, ...(fontUrls || [])];
    for (const s of CJK_SCRIPTS) if (scripts.has(s.key)) fonts.push(...s.faces);
    // MUST be registered here: use() is sealed at the first compile.
    for (const url of fonts) $typst.use(TypstSnippet.preloadFontFromUrl(url));
    g.__typstInit.useOk = true;
  } catch (e) { g.__typstInit.useErr = String(e); }
  // getModule must yield a URL OBJECT (not a string): for strings the
  // wasm-bindgen glue falls back to its "module importer" — which, because
  // esm.sh shims `process`, is the NODE importer built on `new Function`
  // (CSP-blocked). A URL takes the fetch + instantiateStreaming path,
  // covered by 'wasm-unsafe-eval'.
  $typst.setCompilerInitOptions({ getModule: () => new URL('https://cdn.jsdelivr.net/npm/@myriaddreamin/typst-ts-web-compiler@0.7.0/pkg/typst_ts_web_compiler_bg.wasm') });
  $typst.setRendererInitOptions({ getModule: () => new URL('https://cdn.jsdelivr.net/npm/@myriaddreamin/typst-ts-renderer@0.7.0/pkg/typst_ts_renderer_bg.wasm') });
  return $typst;
}
