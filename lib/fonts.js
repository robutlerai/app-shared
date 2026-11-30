/**
 * Shared Google-Fonts loader — Fontsource builds on jsdelivr (already in the
 * widget CSP; no font-src carve-out needed). Each face is fetched as an
 * ArrayBuffer and registered via FontFace; buffers are KEPT so exporters can
 * embed @font-face data-URLs (SVG/HTML) or hand raw bytes to engines that
 * consume font binaries (Typst wasm).
 *
 * Import with an ABSOLUTE path (/widgets/shared/fonts.js?v=N) so the bundler
 * closure pulls it into remixes.
 */

/**
 * Curated Google Fonts (`'Display Name' → 'fontsource-package'`). Growing this
 * map costs NOTHING at startup: `ensureFont(name)` fetches a face on demand and
 * caches it, so faces load only when a picker row scrolls into view or a font is
 * applied. The VALUES must stay plain fontsource package slugs — `ensureFont`
 * does `GOOGLE_FONTS[name]` to build the jsdelivr URL. To sort/group a picker,
 * use `FONT_CATALOG` (below) — never mutate this map's shape.
 */
export const GOOGLE_FONTS = {
  // --- sans ---
  'Inter': 'inter',
  'Inter Tight': 'inter-tight',
  'Roboto': 'roboto',
  'Open Sans': 'open-sans',
  'Montserrat': 'montserrat',
  'Poppins': 'poppins',
  'Raleway': 'raleway',
  'Work Sans': 'work-sans',
  'Nunito': 'nunito',
  'Nunito Sans': 'nunito-sans',
  'Manrope': 'manrope',
  'DM Sans': 'dm-sans',
  'Space Grotesk': 'space-grotesk',
  'Albert Sans': 'albert-sans',
  'Figtree': 'figtree',
  'Outfit': 'outfit',
  'Sora': 'sora',
  'Plus Jakarta Sans': 'plus-jakarta-sans',
  'Lexend': 'lexend',
  'Rubik': 'rubik',
  'Archivo': 'archivo',
  'Barlow': 'barlow',
  'Epilogue': 'epilogue',
  'Mulish': 'mulish',
  'Karla': 'karla',
  // --- serif ---
  'Playfair Display': 'playfair-display',
  'Lora': 'lora',
  'Merriweather': 'merriweather',
  'EB Garamond': 'eb-garamond',
  'Crimson Pro': 'crimson-pro',
  'Source Serif 4': 'source-serif-4',
  'Libre Baskerville': 'libre-baskerville',
  'Cormorant': 'cormorant',
  'Bitter': 'bitter',
  'Spectral': 'spectral',
  'Fraunces': 'fraunces',
  'DM Serif Display': 'dm-serif-display',
  'Noto Serif': 'noto-serif',
  'Zilla Slab': 'zilla-slab',
  'STIX Two Text': 'stix-two-text',
  // --- display ---
  'Bebas Neue': 'bebas-neue',
  'Oswald': 'oswald',
  'Anton': 'anton',
  'Abril Fatface': 'abril-fatface',
  'Righteous': 'righteous',
  'Alfa Slab One': 'alfa-slab-one',
  'Archivo Black': 'archivo-black',
  'Syne': 'syne',
  // --- mono ---
  'JetBrains Mono': 'jetbrains-mono',
  'Source Code Pro': 'source-code-pro',
  'Fira Code': 'fira-code',
  'IBM Plex Mono': 'ibm-plex-mono',
  'Space Mono': 'space-mono',
  'Roboto Mono': 'roboto-mono',
  'Inconsolata': 'inconsolata',
  // --- handwriting ---
  'Caveat': 'caveat',
  'Syne Tactile': 'syne-tactile',
  'Pacifico': 'pacifico',
  'Dancing Script': 'dancing-script',
  'Kalam': 'kalam',
  'Satisfy': 'satisfy',
  'Sacramento': 'sacramento',
  'Shadows Into Light': 'shadows-into-light',
  // --- CJK ---
  'Noto Sans JP': 'noto-sans-jp',
  'Noto Serif JP': 'noto-serif-jp',
  'Noto Sans KR': 'noto-sans-kr',
  'Noto Sans SC': 'noto-sans-sc',
  'Noto Sans TC': 'noto-sans-tc',
  // --- fallback-only (never offered as a text font; see FALLBACK_ONLY) ---
  'Noto Sans Symbols': 'noto-sans-symbols',
  'Noto Sans Symbols 2': 'noto-sans-symbols-2',
};

/**
 * Faces that exist only to COVER characters the document's own font lacks.
 * They are loadable like any other family but are kept out of the picker —
 * nobody sets their body copy in a dingbat font.
 */
const FALLBACK_ONLY = new Set(['Noto Sans Symbols', 'Noto Sans Symbols 2']);

/**
 * Fontsource splits every family by SCRIPT: the file the loader wants is
 * `<pkg>-<subset>-<weight>-normal.woff2`, and the default subset is `latin`.
 * A CJK family has no `latin-…` file at all (its glyphs live in `japanese-…`
 * / `korean-…` / `chinese-…`), which is why a Japanese font loaded as `latin`
 * silently resolved to nothing and JP text fell through to whatever the OS
 * happened to ship. Families listed here load their own script subset.
 */
const FONT_SUBSET = {
  'Noto Sans JP': 'japanese',
  'Noto Serif JP': 'japanese',
  'Noto Sans KR': 'korean',
  'Noto Sans SC': 'chinese-simplified',
  'Noto Sans TC': 'chinese-traditional',
  'Noto Sans Symbols': 'symbols',
  'Noto Sans Symbols 2': 'symbols',
};

/**
 * The CJK subsets carry Latin glyphs too, so a bare `@font-face` would let a
 * Japanese face paint the whole document the moment it sits in the stack.
 * Pinning each CJK face to its script's code points keeps Latin on the
 * document's real font and sends ONLY CJK to the fallback — so `famCss`'s
 * appended CJK family is a safety net, never a takeover.
 */
const CJK_RANGE = 'U+3000-303F,U+3040-309F,U+30A0-30FF,U+3190-319F,U+31F0-31FF,U+3200-32FF,U+3400-4DBF,U+4E00-9FFF,U+AC00-D7AF,U+F900-FAFF,U+FE30-FE4F,U+FF00-FFEF';
const CJK_RE = /[　-ヿ㆐-ㇿ㈀-㋿㐀-䶿一-鿿가-힯豈-﫿︰-﹏＀-￯]/;

/** Does this string need a CJK face to render? (kana, hanzi/kanji, hangul) */
export const hasCjk = (s) => CJK_RE.test(String(s || ''));

/** The catalog family that covers CJK when the document's own font does not. */
export const CJK_FALLBACK = 'Noto Sans JP';

/**
 * Arrows, geometric shapes, dingbats, stars — the bullets and check marks a
 * deck is full of. NO text family in the catalog carries them (verified:
 * neither Inter's `latin` subset nor Noto Sans JP's `japanese` one has
 * → ✓ ● ■ ★), and the OS silently supplies them on screen from a symbol face
 * we cannot embed. Without a real font behind them the PDF exporter has to
 * flatten the whole page, so they get their own fallback.
 */
const SYMBOL_RE = /[←-⇿∀-⋿⌀-⏿■-➿⤀-⯿]/;

/**
 * CANDIDATE fallback families for one character, most likely first — empty
 * when nothing in the catalog is expected to help. Deliberately a LIST: the
 * two Noto symbol faces split the space in a way that is not worth encoding
 * as exact ranges (v1 holds the arrows, v2 the shapes and dingbats, and
 * neither is a superset), so the caller loads them in order and checks the
 * glyph rather than trusting a range table.
 */
export function fallbackFamiliesFor(ch) {
  if (CJK_RE.test(ch)) return [CJK_FALLBACK];
  if (SYMBOL_RE.test(ch)) return ['Noto Sans Symbols', 'Noto Sans Symbols 2'];
  return [];
}

/** True when `name` is a CJK family (NOT merely any script-subset build —
 *  the symbol faces use the same mechanism and are not CJK). */
export const isCjkFamily = (name) => /^(japanese|korean|chinese)/.test(FONT_SUBSET[name] || '');

/**
 * Font names grouped by visual category, for a picker to sort/group without
 * touching `GOOGLE_FONTS`'s string values. Kept as a small hand-authored map
 * (`category → [names]`) so `FONT_CATALOG` can carry a category on every entry.
 * Any name in `GOOGLE_FONTS` not listed here falls through to `sans`.
 */
const FONT_CATEGORIES = {
  sans: ['Inter', 'Inter Tight', 'Roboto', 'Open Sans', 'Montserrat', 'Poppins', 'Raleway', 'Work Sans', 'Nunito', 'Nunito Sans', 'Manrope', 'DM Sans', 'Space Grotesk', 'Albert Sans', 'Figtree', 'Outfit', 'Sora', 'Plus Jakarta Sans', 'Lexend', 'Rubik', 'Archivo', 'Barlow', 'Epilogue', 'Mulish', 'Karla'],
  serif: ['Playfair Display', 'Lora', 'Merriweather', 'EB Garamond', 'Crimson Pro', 'Source Serif 4', 'Libre Baskerville', 'Cormorant', 'Bitter', 'Spectral', 'Fraunces', 'DM Serif Display', 'Noto Serif', 'Zilla Slab', 'STIX Two Text'],
  display: ['Bebas Neue', 'Oswald', 'Anton', 'Abril Fatface', 'Righteous', 'Alfa Slab One', 'Archivo Black', 'Syne'],
  mono: ['JetBrains Mono', 'Source Code Pro', 'Fira Code', 'IBM Plex Mono', 'Space Mono', 'Roboto Mono', 'Inconsolata'],
  handwriting: ['Caveat', 'Syne Tactile', 'Pacifico', 'Dancing Script', 'Kalam', 'Satisfy', 'Sacramento', 'Shadows Into Light'],
  cjk: ['Noto Sans JP', 'Noto Serif JP', 'Noto Sans KR', 'Noto Sans SC', 'Noto Sans TC'],
};

const _catOf = (() => {
  const m = new Map();
  for (const cat in FONT_CATEGORIES) for (const n of FONT_CATEGORIES[cat]) m.set(n, cat);
  return (name) => m.get(name) || 'sans';
})();

/**
 * Sorted `[{ name, pkg, category }]` derived from `GOOGLE_FONTS`. Alphabetical by
 * name; `category ∈ sans|serif|display|mono|handwriting`. Derived (not stored) so
 * `GOOGLE_FONTS` keeps its plain `name → slug` shape that `ensureFont` relies on.
 */
export const FONT_CATALOG = Object.keys(GOOGLE_FONTS)
  .filter((name) => !FALLBACK_ONLY.has(name))
  .sort((a, b) => a.localeCompare(b))
  .map((name) => ({ name, pkg: GOOGLE_FONTS[name], category: _catOf(name) }));

/**
 * Web-safe / system fonts — no network fetch, always available. A picker can
 * offer these as a first group (the editor's own default is Inter/system-ui).
 */
export const LOCAL_FONTS = [
  { v: "Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', system-ui, sans-serif", label: 'Sans (Inter)', category: 'sans' },
  { v: "Georgia, 'Times New Roman', serif", label: 'Serif (Georgia)', category: 'serif' },
  { v: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace', label: 'Mono', category: 'mono' },
  { v: "'Bradley Hand', 'Segoe Script', 'Comic Sans MS', cursive", label: 'Hand', category: 'handwriting' },
];

/**
 * NATIVE weights per family (Google Fonts, stable/documented). A `[a, b]`
 * PAIR is a range in steps of 100; a longer array is the exact list. The
 * weight picker offers exactly these, and `ensureFontWeight` loads them on
 * demand — anything else would silently render a browser-synthesized fake.
 */
const FONT_WEIGHT_RANGES = {
  'Inter': [100, 900], 'Inter Tight': [100, 900], 'Roboto': [100, 300, 400, 500, 700, 900],
  'Open Sans': [300, 800], 'Montserrat': [100, 900], 'Poppins': [100, 900], 'Raleway': [100, 900],
  'Work Sans': [100, 900], 'Nunito': [200, 900], 'Nunito Sans': [200, 900], 'Manrope': [200, 800],
  'DM Sans': [100, 900], 'Space Grotesk': [300, 700], 'Albert Sans': [100, 900], 'Figtree': [300, 900],
  'Outfit': [100, 900], 'Sora': [100, 800], 'Plus Jakarta Sans': [200, 800], 'Lexend': [100, 900],
  'Rubik': [300, 900], 'Archivo': [100, 900], 'Barlow': [100, 900], 'Epilogue': [100, 900], 'Mulish': [200, 900], 'Karla': [200, 800],
  'Playfair Display': [400, 900], 'Lora': [400, 700], 'Merriweather': [300, 400, 700, 900],
  'EB Garamond': [400, 800], 'Crimson Pro': [200, 900], 'Source Serif 4': [200, 900],
  'Libre Baskerville': [400, 700], 'Cormorant': [300, 700], 'Bitter': [100, 900], 'Spectral': [200, 800],
  'Fraunces': [100, 900], 'DM Serif Display': [400, 400], 'Noto Serif': [100, 900],
  'Zilla Slab': [300, 700], 'STIX Two Text': [400, 700],
  'Bebas Neue': [400, 400], 'Oswald': [200, 700], 'Anton': [400, 400], 'Abril Fatface': [400, 400],
  'Righteous': [400, 400], 'Alfa Slab One': [400, 400], 'Archivo Black': [400, 400], 'Syne': [400, 800],
  'JetBrains Mono': [100, 800], 'Source Code Pro': [200, 900], 'Fira Code': [300, 700],
  'IBM Plex Mono': [100, 700], 'Space Mono': [400, 700], 'Roboto Mono': [100, 700], 'Inconsolata': [200, 900],
  'Caveat': [400, 700], 'Syne Tactile': [400, 400], 'Pacifico': [400, 400], 'Dancing Script': [400, 700], 'Kalam': [300, 400, 700],
  'Satisfy': [400, 400], 'Sacramento': [400, 400], 'Shadows Into Light': [400, 400],
  'Noto Sans JP': [100, 900], 'Noto Serif JP': [200, 900], 'Noto Sans KR': [100, 900],
  'Noto Sans SC': [100, 900], 'Noto Sans TC': [100, 900],
  'Noto Sans Symbols': [400, 400], 'Noto Sans Symbols 2': [400, 400],
};

export const WEIGHT_LABELS = { 100: 'Thin', 200: 'ExtraLight', 300: 'Light', 400: 'Regular', 500: 'Medium', 600: 'SemiBold', 700: 'Bold', 800: 'ExtraBold', 900: 'Black' };
const ALL_WEIGHTS = [100, 200, 300, 400, 500, 600, 700, 800, 900];

/** The weights a family natively supports (sorted). Unknown/system stacks get
 *  the full 9 — the OS resolves what it can, same as today. */
export function fontWeights(name) {
  const r = FONT_WEIGHT_RANGES[name];
  if (!r) return ALL_WEIGHTS;
  if (r.length === 2 && r[1] > r[0]) { const out = []; for (let w = r[0]; w <= r[1]; w += 100) out.push(w); return out; }
  return r.length === 2 && r[0] === r[1] ? [r[0]] : [...r].sort((a, b) => a - b);
}

/** Snap an arbitrary weight to the family's nearest NATIVE weight. */
export function nearestWeight(name, w) {
  const ws = fontWeights(name);
  let best = ws[0];
  for (const x of ws) if (Math.abs(x - w) < Math.abs(best - w)) best = x;
  return best;
}

const u8ToB64 = (buf) => {
  const u8 = new Uint8Array(buf);
  let s = ''; const chunk = 0x8000;
  for (let i = 0; i < u8.length; i += chunk) s += String.fromCharCode.apply(null, u8.subarray(i, i + chunk));
  return btoa(s);
};

// name → Map<weight, Promise<{weight, buf, css} | null>> — per-weight lazy
// loading so "all 9 weights of every font" never front-loads.
const fontRecs = new Map();

function loadWeight(name, pkg, w) {
  let r = fontRecs.get(name);
  if (!r) { r = new Map(); fontRecs.set(name, r); }
  if (r.has(w)) return r.get(w);
  const sub = FONT_SUBSET[name] || 'latin';
  const p = (async () => {
    try {
      // `<subset>-<weight>.css` for a script subset; the plain `<weight>.css`
      // for latin (it lists every subset, and the latin one is picked below).
      const cssUrl = sub === 'latin' ? `${w}.css` : `${sub}-${w}.css`;
      const meta = await (await fetch(`https://cdn.jsdelivr.net/npm/@fontsource/${pkg}@5/${cssUrl}`)).text();
      const m = meta.match(new RegExp(`\\./files/(${pkg}[^)']*${sub}-${w}-normal\\.woff2)`));
      if (!m) return null;
      const file = m[1];
      const buf = await (await fetch(`https://cdn.jsdelivr.net/npm/@fontsource/${pkg}@5/files/${file}`)).arrayBuffer();
      const desc = { weight: String(w) };
      if (sub !== 'latin') desc.unicodeRange = CJK_RANGE;
      const ff = new FontFace(name, buf, desc);
      await ff.load();
      document.fonts.add(ff);
      const range = desc.unicodeRange ? `unicode-range:${desc.unicodeRange};` : '';
      return {
        weight: w, buf, file,
        // `.woff` sibling of the same build — WOFF1 is plain zlib'd SFNT, which
        // opentype.js parses directly (it rejects WOFF2). The PDF exporter needs
        // real glyph outlines, so it resolves this URL rather than the woff2.
        woffUrl: `https://cdn.jsdelivr.net/npm/@fontsource/${pkg}@5/files/${file.replace(/\.woff2$/, '.woff')}`,
        css: `@font-face{font-family:'${name}';font-weight:${w};${range}src:url(data:font/woff2;base64,${u8ToB64(buf)}) format('woff2');}`,
      };
    } catch (_) { return null; /* weight unavailable */ }
  })();
  r.set(w, p);
  return p;
}

/**
 * Load a Google Font's regular + bold into `document.fonts` (the fast path a
 * picker/preview needs). Safe to call repeatedly; resolves with embeddable
 * @font-face CSS + raw buffers for the weights loaded SO FAR.
 */
export function ensureFont(name) {
  const pkg = GOOGLE_FONTS[name];
  if (!pkg) return Promise.resolve(null);
  const base = fontWeights(name).filter((w) => w === 400 || w === 700);
  return Promise.all((base.length ? base : [fontWeights(name)[0]]).map((w) => loadWeight(name, pkg, w))).then((recs) => {
    const ok = recs.filter(Boolean);
    return ok.length ? { exportCss: ok.map((x) => x.css).join('\n'), buffers: ok.map((x) => ({ weight: x.weight, buf: x.buf })) } : null;
  });
}

/**
 * Load ONE specific weight (snapped to the family's nearest native weight) —
 * called when a weight is applied so e.g. Albert Sans 200 renders the real
 * ExtraLight face instead of a synthesized fake.
 */
export function ensureFontWeight(name, w) {
  const pkg = GOOGLE_FONTS[name];
  if (!pkg) return Promise.resolve(null);
  return loadWeight(name, pkg, nearestWeight(name, +w || 400));
}

/** Every weight-promise recorded for `names` (loaded so far + in flight). */
async function settledRecs(names) {
  const out = [];
  for (const n of names) {
    if (!fontRecs.has(n)) await ensureFont(n);
    const r = fontRecs.get(n);
    if (!r) continue;
    for (const p of r.values()) { const rec = await p; if (rec) out.push(rec); }
  }
  return out;
}

/** Embeddable @font-face CSS for every LOADED weight of every font in `names`. */
export async function exportFontCss(names) {
  return (await settledRecs(names)).map((r) => r.css).join('\n');
}

/** Raw woff2 buffers for engines that consume font binaries (Typst wasm). */
export async function fontBuffers(names) {
  return (await settledRecs(names)).map((r) => r.buf);
}

/**
 * URL of a `.woff` (WOFF1) build of one face — the format opentype.js can
 * parse, so the PDF exporter can turn text into real glyph outlines. Loads
 * the face first if it isn't cached; the weight snaps to the family's nearest
 * native weight, exactly as rendering does.
 */
export async function fontWoffUrl(name, weight) {
  if (!GOOGLE_FONTS[name]) return null;
  const rec = await ensureFontWeight(name, weight);
  return (rec && rec.woffUrl) || null;
}
