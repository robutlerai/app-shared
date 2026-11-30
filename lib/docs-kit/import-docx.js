/**
 * importDocxParts — Word .docx → the docs schema (ProseMirror JSON), a flat
 * frontmatter patch, comment threads and a report of what was approximated
 * or dropped. The reverse of render-docx.js, and like it a PURE module: it
 * takes the package's XML parts as strings and runs under Node in the tests.
 * Unzipping, image storage and the OMML→LaTeX library live in docx.js (the
 * browser half).
 *
 * What comes through, and how:
 *   · headings (Title / Heading N / any style with an outline level), body
 *     paragraphs, quotes, code (style- or font-detected, one block per run of
 *     lines), lists from numbering.xml (bullet / ordered with start numbers,
 *     nested nine deep, continuation after an interruption), task lists
 *     (checkbox content controls or ☐/☒ glyphs), tables (merged cells as
 *     colspan/rowspan, header rows, column widths), images (inline, floating,
 *     VML, SVG alternates) with captions and labels, footnotes AND endnotes,
 *     equations (through the injected converter), hyperlinks, cross-references
 *     (REF fields → live @refs when their bookmark is on something we label),
 *     Word citations + a bibliography built from sources.xml, tracked changes
 *     (→ suggestions), comments with replies and resolved state (→ threads
 *     re-anchored by quote), page breaks and section breaks, headers/footers
 *     (→ page numbering keys), page geometry, named styles and the document
 *     language (→ frontmatter), and the document title (→ name).
 *   · REPORTED, never silent: what Word has and the file model does not
 *     (charts, SmartArt, embedded objects, ink, hidden text …) lands in
 *     `report.dropped`; what survives in a lesser form (text boxes in the
 *     flow, floating images placed inline, nested tables flattened, fields
 *     frozen to their last value …) in `report.approximated`.
 *
 * The quote/pre/suf a thread carries follow comments.js EXACTLY (text nodes,
 * atoms as their leaf text, one space between blocks), so the app can anchor
 * an imported thread with the same search version-restore uses.
 */

const W_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const R_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const M_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/math';
const A_NS = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const PIC_NS = 'http://schemas.openxmlformats.org/drawingml/2006/picture';
const WP_NS = 'http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing';
const WPS_NS = 'http://schemas.microsoft.com/office/word/2010/wordprocessingShape';
const W14_NS = 'http://schemas.microsoft.com/office/word/2010/wordml';
const W15_NS = 'http://schemas.microsoft.com/office/word/2012/wordml';
const MC_NS = 'http://schemas.openxmlformats.org/markup-compatibility/2006';
const V_NS = 'urn:schemas-microsoft-com:vml';
const ASVG_NS = 'http://schemas.microsoft.com/office/drawing/2016/SVG/main';
const DC_NS = 'http://purl.org/dc/elements/1.1/';
const CP_NS = 'http://schemas.openxmlformats.org/package/2006/metadata/core-properties';
const B_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/bibliography';

const REL_BASE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/';
const EMU_PER_INCH = 914400;

/* ------------------------------------------------------------- xml ------- */

const ELEMENT = 1;
const isEl = (n) => n && n.nodeType === ELEMENT;
const ln = (el) => (el && el.localName) || '';
const isNs = (el, ns, name) => isEl(el) && el.namespaceURI === ns && el.localName === name;
const isW = (el, name) => isNs(el, W_NS, name);
const isM = (el, name) => isNs(el, M_NS, name);
const kids = (el) => (el ? Array.from(el.childNodes).filter(isEl) : []);
const wchild = (el, name) => kids(el).find((c) => isW(c, name)) || null;
const wchildren = (el, name) => kids(el).filter((c) => isW(c, name));
/** w:name attribute, prefix-agnostic. */
const wattr = (el, name) => {
  if (!isEl(el)) return null;
  const v = el.getAttributeNS(W_NS, name);
  if (v != null && v !== '') return v;
  const raw = el.getAttribute('w:' + name);
  return raw != null && raw !== '' ? raw : null;
};
const nsattr = (el, ns, prefix, name) => {
  if (!isEl(el)) return null;
  const v = el.getAttributeNS(ns, name);
  if (v != null && v !== '') return v;
  const raw = el.getAttribute(prefix + ':' + name);
  return raw != null && raw !== '' ? raw : null;
};
const rattr = (el, name) => nsattr(el, R_NS, 'r', name);
/** ST_OnOff: absent → default, "0"/"false"/"off" → false, anything else → true. */
const onOff = (el, dflt = false) => {
  if (!el) return dflt;
  const v = wattr(el, 'val');
  if (v == null) return true;
  return !(v === '0' || v === 'false' || v === 'off');
};
const int = (v, dflt = 0) => {
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? n : dflt;
};

/** A descendant search that stays inside `el` (namespace-aware). */
function descendants(el, ns, name) {
  if (!isEl(el)) return [];
  const list = el.getElementsByTagNameNS(ns, name);
  return Array.from(list);
}

/* --------------------------------------------------------- helpers ------- */

const slug = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'x';
const uidOf = (author) => 'docx:' + slug(author || 'reviewer');
const tsOf = (date) => { const t = Date.parse(date || ''); return Number.isFinite(t) ? t : null; };

/** Word highlight names → the editor's hex palette (Highlight multicolor). */
const HIGHLIGHT_HEX = {
  yellow: '#ffff00', green: '#00ff00', cyan: '#00ffff', magenta: '#ff00ff', blue: '#0000ff',
  red: '#ff0000', darkBlue: '#000080', darkCyan: '#008080', darkGreen: '#008000', darkMagenta: '#800080',
  darkRed: '#800000', darkYellow: '#808000', darkGray: '#808080', lightGray: '#c0c0c0', black: '#000000',
};
/** Longer than this and an "outline" paragraph is prose, not a title. */
const HEADING_MAX = 160;
const MONO_FONT = /consolas|courier|menlo|monaco|lucida console|source code|fira code|fira mono|cascadia|jetbrains mono|dejavu sans mono|liberation mono|roboto mono|ubuntu mono|inconsolata|sf mono|andale mono/i;
/** Common Symbol/Wingdings code points (Word stores them in the F0xx private range). */
const SYMBOL_CHARS = {
  wingdings: { f0fc: '✓', f0fd: '✗', f0fe: '☒', f0a8: '☐', f06f: '☐', f0a7: '▪', f0b7: '•', f0d8: '➢', f0e0: '→', f0e8: '⇨', f0a1: '○', f0a2: '◯', f0ab: '★', f0ac: '☆', f0f0: '⇦', f0f1: '⇨', f0f2: '⇧', f0f3: '⇩', f076: '❖', f0b2: '◆', f0d9: '✔' },
  symbol: { f0b7: '•', f0d7: '·', f0a8: '◊', f0ae: '→', f0ac: '←', f0ad: '↑', f0af: '↓', f0b1: '±', f0b4: '×', f0b8: '÷', f0a3: '≤', f0b3: '≥', f0b9: '≠', f0bb: '≈', f0a5: '∞', f0e5: '∑', f0f2: '∫', f0d6: '√', f0b0: '°', f0d2: '®', f0e3: '©', f0e4: '™' },
};
const symbolChar = (font, code) => {
  const c = String(code || '').toLowerCase().replace(/^0x/, '');
  const f = String(font || '').toLowerCase();
  const table = /wingding|webding/.test(f) ? SYMBOL_CHARS.wingdings : /symbol/.test(f) ? SYMBOL_CHARS.symbol : null;
  if (table && table[c]) return table[c];
  const cp = parseInt(c, 16);
  if (!Number.isFinite(cp)) return '';
  // private-use range → the same code in the basic plane is usually the glyph
  // Word maps it from (F0xx ↔ 00xx); anything else we cannot draw becomes a box
  if (cp >= 0xf000 && cp <= 0xf0ff) { const lo = cp - 0xf000; return lo >= 0x20 && lo < 0x7f ? String.fromCharCode(lo) : '□'; }
  return String.fromCodePoint(cp);
};

const NUMFMT_SCHEME = {
  decimal: 'arabic', decimalZero: 'arabic', lowerRoman: 'roman-lower', upperRoman: 'roman-upper',
  lowerLetter: 'alpha-lower', upperLetter: 'alpha-upper',
};
const PAGE_TWIPS = {
  a3: [16838, 23811], a4: [11906, 16838], 'us-letter': [12240, 15840], 'us-legal': [12240, 20160],
  a5: [8391, 11906], a6: [5953, 8391], b5: [9978, 14170],
  'us-tabloid': [15840, 24480], 'us-executive': [10440, 15120],
};
const twToCm = (tw) => `${(int(tw) / 566.929).toFixed(2).replace(/\.?0+$/, '')}cm`;

/* ------------------------------------------------------ document parts --- */

/** Read every part we care about with the caller's DOMParser (browser or jsdom). */
function parseParts(parts, DOMParserImpl, warnings) {
  const get = (name) => {
    const v = parts instanceof Map ? parts.get(name) : parts[name];
    return typeof v === 'string' ? v : (v instanceof Uint8Array ? new TextDecoder().decode(v) : null);
  };
  const xml = (name) => {
    const text = get(name);
    if (!text) return null;
    try {
      const doc = new DOMParserImpl().parseFromString(text, 'application/xml');
      const err = doc.getElementsByTagName('parsererror')[0];
      if (err) { warnings.push(`${name}: not well-formed XML`); return null; }
      return doc;
    } catch (e) { warnings.push(`${name}: ${(e && e.message) || 'parse error'}`); return null; }
  };
  const names = parts instanceof Map ? [...parts.keys()] : Object.keys(parts);
  return { get, xml, names };
}

/** word/_rels/document.xml.rels → id → { type, target, external }. */
function readRels(doc, base) {
  const out = new Map();
  if (!doc) return out;
  for (const rel of Array.from(doc.getElementsByTagName('Relationship'))) {
    const id = rel.getAttribute('Id');
    if (!id) continue;
    const type = String(rel.getAttribute('Type') || '').replace(REL_BASE, '');
    const raw = String(rel.getAttribute('Target') || '');
    const external = rel.getAttribute('TargetMode') === 'External';
    // an internal target is relative to the part's folder (word/); absolute
    // targets ("/word/media/x.png") drop the leading slash
    const target = external ? raw : (raw.startsWith('/') ? raw.slice(1) : base + raw.replace(/^\.\//, ''));
    out.set(id, { type, target, external });
  }
  return out;
}

/** Every style, with the properties the import reads, plus the doc defaults. */
function readStyles(doc) {
  const styles = new Map();
  const defaults = { size: null, font: null, lang: null };
  if (!doc) return { styles, defaults, byName: new Map() };
  const val = (el) => wattr(el, 'val');
  const rprOf = (rPr) => {
    if (!rPr) return {};
    const fonts = wchild(rPr, 'rFonts');
    const sz = val(wchild(rPr, 'sz'));
    const u = wchild(rPr, 'u');
    return {
      b: wchild(rPr, 'b') ? onOff(wchild(rPr, 'b')) : null,
      i: wchild(rPr, 'i') ? onOff(wchild(rPr, 'i')) : null,
      u: u ? (val(u) !== 'none') : null,
      strike: wchild(rPr, 'strike') ? onOff(wchild(rPr, 'strike')) : (wchild(rPr, 'dstrike') ? onOff(wchild(rPr, 'dstrike')) : null),
      caps: wchild(rPr, 'caps') ? onOff(wchild(rPr, 'caps')) : null,
      smallCaps: wchild(rPr, 'smallCaps') ? onOff(wchild(rPr, 'smallCaps')) : null,
      vertAlign: val(wchild(rPr, 'vertAlign')),
      color: val(wchild(rPr, 'color')),
      highlight: val(wchild(rPr, 'highlight')),
      font: fonts ? (wattr(fonts, 'ascii') || wattr(fonts, 'hAnsi') || wattr(fonts, 'cs')) : null,
      size: sz && !Number.isNaN(parseFloat(sz)) ? parseFloat(sz) / 2 : null,
      lang: val(wchild(rPr, 'lang')),
    };
  };
  const pprOf = (pPr) => {
    if (!pPr) return {};
    const numPr = wchild(pPr, 'numPr');
    const spacing = wchild(pPr, 'spacing');
    const line = spacing && wattr(spacing, 'line');
    const rule = spacing && wattr(spacing, 'lineRule');
    return {
      outline: wchild(pPr, 'outlineLvl') ? int(val(wchild(pPr, 'outlineLvl')), -1) : null,
      numId: numPr ? int(val(wchild(numPr, 'numId')), 0) : null,
      ilvl: numPr ? int(val(wchild(numPr, 'ilvl')), 0) : null,
      jc: val(wchild(pPr, 'jc')),
      leading: line && (rule === 'auto' || !rule) ? Math.round((parseFloat(line) / 240) * 100) / 100 : null,
    };
  };
  const dd = doc.getElementsByTagNameNS(W_NS, 'docDefaults')[0];
  if (dd) {
    const r = rprOf(wchild(wchild(dd, 'rPrDefault'), 'rPr'));
    defaults.size = r.size; defaults.font = r.font; defaults.lang = r.lang;
  }
  for (const st of Array.from(doc.getElementsByTagNameNS(W_NS, 'style'))) {
    const id = wattr(st, 'styleId');
    if (!id) continue;
    const name = val(wchild(st, 'name')) || id;
    styles.set(id, {
      id, name, type: wattr(st, 'type') || 'paragraph',
      basedOn: val(wchild(st, 'basedOn')),
      rPr: rprOf(wchild(st, 'rPr')),
      pPr: pprOf(wchild(st, 'pPr')),
      // Word marks its own catalogue styles; a Heading style is one whether
      // the document has customised it or not
      key: String(name).toLowerCase().replace(/[\s_-]+/g, ''),
    });
  }
  const byName = new Map();
  for (const s of styles.values()) byName.set(s.key, s);
  return { styles, defaults, byName };
}

/** Walk a style's basedOn chain (cycle-safe) and return the first defined value. */
function styleProp(styles, id, pick) {
  let cur = id;
  const seen = new Set();
  while (cur && !seen.has(cur)) {
    seen.add(cur);
    const s = styles.get(cur);
    if (!s) break;
    const v = pick(s);
    if (v != null) return v;
    cur = s.basedOn;
  }
  return null;
}

/** What KIND of paragraph a style makes: heading level, caption, quote, code, toc … */
function classifyStyle(styles, id) {
  const out = { kind: 'body', level: 0 };
  if (!id) return out;
  const chain = [];
  let cur = id;
  const seen = new Set();
  while (cur && !seen.has(cur)) { seen.add(cur); const s = styles.get(cur); if (!s) break; chain.push(s); cur = s.basedOn; }
  const keys = chain.map((s) => s.key);
  const idKey = String(id).toLowerCase();
  const first = (re) => keys.findIndex((k) => re.test(k)) === 0 || re.test(idKey);
  const own = chain[0] ? chain[0].key : idKey;
  // decided by the style itself before its ancestors, so a "Body Text" based
  // on Normal is body and a "Code" based on "Normal" is code
  if (own === 'title') return { kind: 'title', level: 1 };
  if (own === 'subtitle') return { kind: 'subtitle', level: 0 };
  const h = /^heading([1-9])$/.exec(own) || /^heading([1-9])$/.exec(idKey);
  if (h) return { kind: 'heading', level: int(h[1], 1) };
  if (/^(toc[1-9]|tocheading|tableofcontents|tocentry)$/.test(own)) return { kind: 'toc', level: 0 };
  if (/caption$/.test(own) || own === 'caption') return { kind: 'caption', level: 0 };
  if (/^(quote|intensequote|blockquote|blocktext|blockquotation)$/.test(own)) return { kind: 'quote', level: 0 };
  if (/^(code|sourcecode|htmlpreformatted|preformattedtext|verbatim|verbatimchar|macrotext|plaintext|codeblock)$/.test(own)) return { kind: 'code', level: 0 };
  if (/^(abstract|abstracttitle)$/.test(own)) return { kind: own === 'abstracttitle' ? 'abstractTitle' : 'abstract', level: 0 };
  if (/^(bibliography|references)$/.test(own)) return { kind: 'bibliography', level: 0 };
  if (/^(author|authors)$/.test(own)) return { kind: 'author', level: 0 };
  if (/^(footnotetext|endnotetext|annotationtext|commenttext|balloontext|header|footer)$/.test(own)) return { kind: 'body', level: 0 };
  // a custom style that is based on a Heading (or carries an outline level)
  // is a heading of that level
  const outline = styleProp(styles, id, (s) => (s.pPr.outline != null && s.pPr.outline >= 0 && s.pPr.outline < 9 ? s.pPr.outline : null));
  if (outline != null) return { kind: 'heading', level: outline + 1 };
  const inherited = keys.find((k) => /^heading[1-9]$/.test(k));
  if (inherited) return { kind: 'heading', level: int(inherited.replace('heading', ''), 1) };
  if (first(/^(quote|intensequote)$/)) return { kind: 'quote', level: 0 };
  if (keys.some((k) => /caption/.test(k))) return { kind: 'caption', level: 0 };
  if (keys.some((k) => /^(code|sourcecode|htmlpreformatted|verbatim)$/.test(k))) return { kind: 'code', level: 0 };
  return out;
}

/* ------------------------------------------------------------ numbering --- */

/** numbering.xml → { abstract: id → levels[], nums: numId → { abstractId, overrides } }. */
function readNumbering(doc, styles) {
  const abstract = new Map();
  const nums = new Map();
  if (!doc) return { abstract, nums };
  const lvlOf = (lvl) => ({
    fmt: wattr(wchild(lvl, 'numFmt'), 'val') || 'decimal',
    text: wattr(wchild(lvl, 'lvlText'), 'val') || '',
    start: wchild(lvl, 'start') ? int(wattr(wchild(lvl, 'start'), 'val'), 1) : 1,
    pStyle: wattr(wchild(lvl, 'pStyle'), 'val'),
  });
  const links = new Map();
  for (const an of Array.from(doc.getElementsByTagNameNS(W_NS, 'abstractNum'))) {
    const id = wattr(an, 'abstractNumId');
    if (id == null) continue;
    const levels = [];
    for (const lvl of wchildren(an, 'lvl')) levels[int(wattr(lvl, 'ilvl'), 0)] = lvlOf(lvl);
    abstract.set(id, levels);
    const link = wattr(wchild(an, 'numStyleLink'), 'val');
    if (link) links.set(id, link);
  }
  for (const num of Array.from(doc.getElementsByTagNameNS(W_NS, 'num'))) {
    const id = wattr(num, 'numId');
    if (id == null) continue;
    const overrides = new Map();
    for (const ov of wchildren(num, 'lvlOverride')) {
      const ilvl = int(wattr(ov, 'ilvl'), 0);
      const so = wchild(ov, 'startOverride');
      const lvl = wchild(ov, 'lvl');
      overrides.set(ilvl, { start: so ? int(wattr(so, 'val'), 1) : null, lvl: lvl ? lvlOf(lvl) : null });
    }
    nums.set(id, { abstractId: wattr(wchild(num, 'abstractNumId'), 'val'), overrides });
  }
  // numStyleLink: the abstractNum borrows its levels from the numbering
  // style's own num (a bounded walk — a self-link is the hostile case)
  for (const [id, styleId] of links) {
    const levels = abstract.get(id) || [];
    if (levels.some(Boolean)) continue;
    let guard = 0;
    let cur = styleId;
    const seen = new Set();
    while (cur && guard++ < 8 && !seen.has(cur)) {
      seen.add(cur);
      const st = styles.get(cur);
      const numId = st && st.pPr.numId != null ? String(st.pPr.numId) : null;
      const num = numId && nums.get(numId);
      const target = num && num.abstractId != null ? abstract.get(num.abstractId) : null;
      if (target && target.some(Boolean) && num.abstractId !== id) { abstract.set(id, target); break; }
      cur = st ? st.basedOn : null;
    }
  }
  return { abstract, nums };
}

/** The level definition a (numId, ilvl) pair resolves to, or null. */
function levelOf(numbering, numId, ilvl) {
  const num = numbering.nums.get(String(numId));
  if (!num) return null;
  const ov = num.overrides.get(ilvl);
  if (ov && ov.lvl) return { ...ov.lvl, startOverride: ov.start };
  const levels = numbering.abstract.get(num.abstractId) || [];
  const lvl = levels[ilvl] || levels[0];
  if (!lvl) return null;
  return { ...lvl, startOverride: ov ? ov.start : null };
}

/* ---------------------------------------------------- notes / comments --- */

/** footnotes.xml / endnotes.xml → id → element (the w:footnote / w:endnote). */
function readNotes(doc, tag) {
  const out = new Map();
  if (!doc) return out;
  for (const n of Array.from(doc.getElementsByTagNameNS(W_NS, tag))) {
    const type = wattr(n, 'type');
    if (type === 'separator' || type === 'continuationSeparator') continue;
    const id = wattr(n, 'id');
    if (id != null) out.set(id, n);
  }
  return out;
}

/** comments.xml (+ commentsExtended.xml) → id → { author, date, initials, text, paraIds, parentParaId, done }. */
function readComments(doc, extDoc) {
  const out = new Map();
  if (!doc) return out;
  const ext = new Map();
  if (extDoc) {
    for (const ce of Array.from(extDoc.getElementsByTagNameNS(W15_NS, 'commentEx'))) {
      const pid = nsattr(ce, W15_NS, 'w15', 'paraId');
      if (!pid) continue;
      ext.set(pid.toUpperCase(), {
        parent: (nsattr(ce, W15_NS, 'w15', 'paraIdParent') || '').toUpperCase() || null,
        done: nsattr(ce, W15_NS, 'w15', 'done') === '1',
      });
    }
  }
  for (const c of Array.from(doc.getElementsByTagNameNS(W_NS, 'comment'))) {
    const id = wattr(c, 'id');
    if (id == null) continue;
    const paras = wchildren(c, 'p');
    const paraIds = paras.map((p) => (nsattr(p, W14_NS, 'w14', 'paraId') || '').toUpperCase()).filter(Boolean);
    const text = paras.map((p) => plainText(p)).filter((t) => t.trim()).join('\n');
    const e = paraIds.map((pid) => ext.get(pid)).find(Boolean) || null;
    out.set(id, {
      id, author: wattr(c, 'author') || 'Reviewer', date: wattr(c, 'date'), initials: wattr(c, 'initials'),
      text, paraIds, parentParaId: e ? e.parent : null, done: !!(e && e.done),
    });
  }
  return out;
}

/** The visible text of a paragraph element (runs, tabs, breaks; no fields' code). */
function plainText(p) {
  let s = '';
  const walk = (el) => {
    for (const c of kids(el)) {
      if (isW(c, 't') || isW(c, 'delText')) s += c.textContent || '';
      else if (isW(c, 'tab')) s += '\t';
      else if (isW(c, 'br') || isW(c, 'cr')) s += '\n';
      else if (isW(c, 'instrText') || isW(c, 'delInstrText') || isW(c, 'rPr') || isW(c, 'pPr')) continue;
      else if (isM(c, 't')) s += c.textContent || '';
      else walk(c);
    }
  };
  walk(p);
  return s;
}

/* ------------------------------------------------------------- sources --- */

/** Word's bibliography (customXml b:Sources) → CSL-JSON, keyed by the citation Tag. */
function readSources(parts) {
  const refs = [];
  for (const name of parts.names) {
    if (!/^customXml\/item\d*\.xml$/i.test(name)) continue;
    const text = parts.get(name);
    if (!text || text.indexOf('Sources') === -1) continue;
    const doc = parts.xml(name);
    if (!doc) continue;
    for (const src of Array.from(doc.getElementsByTagNameNS(B_NS, 'Source'))) {
      const f = (n) => { const el = src.getElementsByTagNameNS(B_NS, n)[0]; return el ? String(el.textContent || '').trim() : ''; };
      const tag = f('Tag');
      if (!tag) continue;
      const type = f('SourceType');
      const cslType = { Book: 'book', BookSection: 'chapter', JournalArticle: 'article-journal', ArticleInAPeriodical: 'article-magazine',
        ConferenceProceedings: 'paper-conference', Report: 'report', InternetSite: 'webpage', DocumentFromInternetSite: 'webpage',
        Patent: 'patent', Case: 'legal_case', Misc: 'document', Interview: 'interview', Film: 'motion_picture', Art: 'graphic' }[type] || 'document';
      const authors = [];
      const authorEl = src.getElementsByTagNameNS(B_NS, 'Author')[0];
      if (authorEl) {
        for (const person of Array.from(authorEl.getElementsByTagNameNS(B_NS, 'Person'))) {
          const g = (n) => { const el = person.getElementsByTagNameNS(B_NS, n)[0]; return el ? String(el.textContent || '').trim() : ''; };
          const a = {};
          if (g('Last')) a.family = g('Last');
          if (g('First')) a.given = g('First') + (g('Middle') ? ' ' + g('Middle') : '');
          if (a.family || a.given) authors.push(a);
        }
        if (!authors.length) {
          const corp = authorEl.getElementsByTagNameNS(B_NS, 'Corporate')[0];
          if (corp && corp.textContent) authors.push({ literal: String(corp.textContent).trim() });
        }
      }
      const ref = { id: tag, type: cslType, title: f('Title') || tag };
      if (authors.length) ref.author = authors;
      const year = int(f('Year'), 0);
      if (year) ref.issued = { 'date-parts': [[year]] };
      const ct = f('JournalName') || f('PeriodicalTitle') || f('BookTitle') || f('ConferenceName') || f('InternetSiteTitle');
      if (ct) ref['container-title'] = ct;
      if (f('Publisher')) ref.publisher = f('Publisher');
      if (f('City')) ref['publisher-place'] = f('City');
      if (f('Volume')) ref.volume = f('Volume');
      if (f('Issue')) ref.issue = f('Issue');
      if (f('Pages')) ref.page = f('Pages');
      if (f('URL')) ref.URL = f('URL');
      if (f('DOI')) ref.DOI = f('DOI');
      if (f('Edition')) ref.edition = f('Edition');
      refs.push(ref);
    }
  }
  return refs;
}

/* ----------------------------------------------------------- the walk ----- */

/**
 * @param {object} input
 * @param {Map<string,string>|Record<string,string>} input.parts  zip path → XML text
 * @param {(partPath: string) => string|null} [input.imageSrc]  media part → src (content://… / data:)
 * @param {(oMath: Element) => string} [input.omml2latex]  equation converter (absent → equations reported)
 * @param {typeof DOMParser} [input.DOMParser]
 * @param {string} [input.fileName]
 * @param {{ acceptChanges?: boolean }} [input.options]
 */
export function importDocxParts(input) {
  const { parts: rawParts, imageSrc, omml2latex, fileName } = input;
  const options = input.options || {};
  const DOMParserImpl = input.DOMParser || (typeof DOMParser !== 'undefined' ? DOMParser : null);
  if (!DOMParserImpl) throw new Error('importDocxParts needs a DOMParser');
  const warnings = [];
  const approximated = new Set();
  const dropped = new Set();
  const converted = { paragraphs: 0, headings: 0, lists: 0, tables: 0, images: 0, equations: 0, footnotes: 0, comments: 0, suggestions: 0, links: 0, crossRefs: 0, citations: 0 };
  const parts = parseParts(rawParts, DOMParserImpl, warnings);

  const docXml = parts.xml('word/document.xml');
  if (!docXml) throw new Error('word/document.xml is missing or unreadable — not a Word document');
  const body = docXml.getElementsByTagNameNS(W_NS, 'body')[0];
  if (!body) throw new Error('word/document.xml has no body');

  const rels = readRels(parts.xml('word/_rels/document.xml.rels'), 'word/');
  const { styles, defaults, byName } = readStyles(parts.xml('word/styles.xml'));
  const numbering = readNumbering(parts.xml('word/numbering.xml'), styles);
  const footnotes = readNotes(parts.xml('word/footnotes.xml'), 'footnote');
  const endnotes = readNotes(parts.xml('word/endnotes.xml'), 'endnote');
  const comments = readComments(parts.xml('word/comments.xml'), parts.xml('word/commentsExtended.xml'));
  const sources = readSources(parts);
  const sourceIds = new Set(sources.map((r) => r.id));

  // headers/footers → page furniture facts (only the parts a section references)
  const hfIds = new Set();
  for (const ref of [...Array.from(docXml.getElementsByTagNameNS(W_NS, 'headerReference')), ...Array.from(docXml.getElementsByTagNameNS(W_NS, 'footerReference'))]) {
    const id = rattr(ref, 'id');
    if (id) hfIds.add(id);
  }
  const hfRels = [...rels.entries()].filter(([id, r]) => hfIds.has(id) && (r.type === 'header' || r.type === 'footer')).map(([, r]) => r);
  let pageField = null; // { edge: 'header'|'footer', jc }
  let runningHead = false;
  for (const hr of hfRels) {
    const d = parts.xml(hr.target);
    if (!d) continue;
    const text = Array.from(d.getElementsByTagNameNS(W_NS, 'p')).map(plainText).join(' ').trim();
    const instr = Array.from(d.getElementsByTagNameNS(W_NS, 'instrText')).map((x) => x.textContent || '').join(' ')
      + Array.from(d.getElementsByTagNameNS(W_NS, 'fldSimple')).map((x) => wattr(x, 'instr') || '').join(' ');
    if (/\bPAGE\b/.test(instr) && !pageField) {
      const p = Array.from(d.getElementsByTagNameNS(W_NS, 'p')).find((x) => /PAGE/.test(plainText(x) + Array.from(x.getElementsByTagNameNS(W_NS, 'instrText')).map((y) => y.textContent).join('')));
      const jc = p ? wattr(wchild(wchild(p, 'pPr'), 'jc'), 'val') : null;
      pageField = { edge: hr.type, jc: jc || 'center' };
    }
    if (hr.type === 'header' && text.replace(/\d+/g, '').trim()) runningHead = true;
    if (descendants(d, W_NS, 'drawing').length || descendants(d, V_NS, 'shape').length) approximated.add('header/footer artwork (not carried)');
  }
  if (runningHead) approximated.add('running heads (Word text not carried; the template supplies its own)');

  // ---- bookmarks + the REF fields that point at them (a reference may precede its target)
  const referencedBookmarks = new Set();
  for (const it of Array.from(docXml.getElementsByTagNameNS(W_NS, 'instrText'))) {
    const m = /\b(?:REF|PAGEREF)\s+([^\s\\]+)/.exec(it.textContent || '');
    if (m) referencedBookmarks.add(m[1]);
  }
  for (const fs of Array.from(docXml.getElementsByTagNameNS(W_NS, 'fldSimple'))) {
    const m = /\b(?:REF|PAGEREF)\s+([^\s\\]+)/.exec(wattr(fs, 'instr') || '');
    if (m) referencedBookmarks.add(m[1]);
  }
  for (const h of Array.from(docXml.getElementsByTagNameNS(W_NS, 'hyperlink'))) {
    const anchor = wattr(h, 'anchor');
    if (anchor) referencedBookmarks.add(anchor);
  }
  const bookmarkTargets = new Map(); // bookmark name → 'fig:x' | 'tbl:x' | 'sec:x' | 'eq:x' | 'lst:x'
  const bookmarkId2Name = new Map();
  for (const bs of Array.from(docXml.getElementsByTagNameNS(W_NS, 'bookmarkStart'))) {
    const id = wattr(bs, 'id'); const name = wattr(bs, 'name');
    if (id != null && name) bookmarkId2Name.set(id, name);
  }

  // does the document use the Title style? Then Word's Heading 1 is our `##`
  const titleStyleIds = new Set([...styles.values()].filter((s) => s.key === 'title').map((s) => s.id));
  let usesTitle = false;
  for (const p of Array.from(body.getElementsByTagNameNS(W_NS, 'p'))) {
    const ps = wattr(wchild(wchild(p, 'pPr'), 'pStyle'), 'val');
    if (ps && (titleStyleIds.has(ps) || ps.toLowerCase() === 'title') && plainText(p).trim()) { usesTitle = true; break; }
  }
  const headingLevel = (lvl) => Math.max(1, Math.min(6, usesTitle ? lvl + 1 : lvl));

  // the text column, for image widths as a share of it (final sectPr)
  const sectPrs = Array.from(body.getElementsByTagNameNS(W_NS, 'sectPr'));
  const lastSect = sectPrs.length ? sectPrs[sectPrs.length - 1] : null;
  const pgSz = lastSect && wchild(lastSect, 'pgSz');
  const pgMar = lastSect && wchild(lastSect, 'pgMar');
  const pageW = pgSz ? int(wattr(pgSz, 'w'), 11906) : 11906;
  const textWidthTw = Math.max(1440, pageW - (pgMar ? int(wattr(pgMar, 'left'), 1440) + int(wattr(pgMar, 'right'), 1440) : 2880));
  const textWidthEmu = textWidthTw * 635;

  // ---- inline walk state
  const labels = { fig: 0, tbl: 0, lst: 0, eq: 0, sec: 0 };
  const usedLabels = new Set();
  const labelFor = (kind, hint) => {
    let base = hint ? slug(hint) : '';
    if (!base) { labels[kind] += 1; base = `${kind}-${labels[kind]}`; }
    let l = base; let i = 2;
    while (usedLabels.has(`${kind}:${l}`)) l = `${base}-${i++}`;
    usedLabels.add(`${kind}:${l}`);
    return l;
  };
  /** The label our own export hid in a bookmark name (_Ref_fig_one → fig/one). */
  const ownLabel = (name) => { const m = /^_Ref_?(fig|tbl|eq|lst|sec)_(.+)$/.exec(name || ''); return m ? { kind: m[1], label: m[2] } : null; };

  const pendingCrossRefs = []; // { node, bookmark, cached }
  const noteDefs = []; // footnoteDef nodes (appended at the end, in reference order)
  const noteIdMap = new Map(); // 'fn:1' → def id
  let noteSeq = 0;
  const commentRanges = new Map(); // comment id → { start: markerNode, end: markerNode }
  let revSeq = 0;
  let sawAlignment = false;

  const textNode = (text, marks) => (marks && marks.length ? { type: 'text', text, marks } : { type: 'text', text });

  /**
   * Run properties → marks. `ctx.marks` carries the marks inherited from an
   * enclosing w:ins / w:del / hyperlink; direct run formatting adds to them.
   */
  const marksOfRun = (rPr, inherited) => {
    const marks = inherited ? inherited.slice() : [];
    const has = (t) => marks.some((m) => m.type === t);
    const add = (m) => { if (!has(m.type)) marks.push(m); };
    let hidden = false;
    let caps = false;
    let vert = null;
    let mono = false;
    if (rPr) {
      // character style first, so direct formatting overrides it
      const rs = wattr(wchild(rPr, 'rStyle'), 'val');
      if (rs) {
        const st = styles.get(rs);
        const key = st ? st.key : String(rs).toLowerCase();
        if (/^(strong|intenseemphasis)$/.test(key)) add({ type: 'bold' });
        if (/^(emphasis|subtleemphasis|intenseemphasis)$/.test(key)) add({ type: 'italic' });
        if (/^(code|sourcecodechar|verbatimchar|htmlcode|htmlsample|htmlkeyboard|htmlvariable|codechar|inlinecode)$/.test(key)) add({ type: 'code' });
        if (st) {
          const sp = (pick) => styleProp(styles, rs, (s) => pick(s.rPr));
          if (sp((r) => r.b) === true) add({ type: 'bold' });
          if (sp((r) => r.i) === true) add({ type: 'italic' });
          if (sp((r) => r.u) === true && !/hyperlink|followedhyperlink/.test(key)) add({ type: 'underline' });
          if (sp((r) => r.strike) === true) add({ type: 'strike' });
          if (MONO_FONT.test(sp((r) => r.font) || '')) add({ type: 'code' });
        }
      }
      const b = wchild(rPr, 'b'); if (b) { if (onOff(b)) add({ type: 'bold' }); else { const i = marks.findIndex((m) => m.type === 'bold'); if (i >= 0) marks.splice(i, 1); } }
      const i = wchild(rPr, 'i'); if (i) { if (onOff(i)) add({ type: 'italic' }); else { const j = marks.findIndex((m) => m.type === 'italic'); if (j >= 0) marks.splice(j, 1); } }
      const u = wchild(rPr, 'u'); if (u && wattr(u, 'val') !== 'none') add({ type: 'underline' });
      const strike = wchild(rPr, 'strike') || wchild(rPr, 'dstrike'); if (strike && onOff(strike)) add({ type: 'strike' });
      if (wchild(rPr, 'vanish') && onOff(wchild(rPr, 'vanish'))) hidden = true;
      if (wchild(rPr, 'webHidden') && onOff(wchild(rPr, 'webHidden'))) hidden = true;
      if (wchild(rPr, 'caps') && onOff(wchild(rPr, 'caps'))) caps = true;
      if (wchild(rPr, 'smallCaps') && onOff(wchild(rPr, 'smallCaps'))) approximated.add('small caps');
      vert = wattr(wchild(rPr, 'vertAlign'), 'val');
      const color = wattr(wchild(rPr, 'color'), 'val');
      if (color && /^[0-9a-fA-F]{6}$/.test(color) && color.toLowerCase() !== '000000' && color.toLowerCase() !== 'auto') {
        add({ type: 'textStyle', attrs: { color: '#' + color.toLowerCase() } });
      }
      const hl = wattr(wchild(rPr, 'highlight'), 'val');
      if (hl && hl !== 'none') add({ type: 'highlight', attrs: { color: HIGHLIGHT_HEX[hl] || '#ffff00' } });
      else {
        const shd = wchild(rPr, 'shd');
        const fill = shd && wattr(shd, 'fill');
        if (fill && /^[0-9a-fA-F]{6}$/.test(fill) && fill.toLowerCase() !== 'ffffff') add({ type: 'highlight', attrs: { color: '#' + fill.toLowerCase() } });
      }
      const fonts = wchild(rPr, 'rFonts');
      const fam = fonts && (wattr(fonts, 'ascii') || wattr(fonts, 'hAnsi'));
      if (fam && MONO_FONT.test(fam)) { add({ type: 'code' }); mono = true; }
    }
    return { marks, hidden, caps, mono, vert };
  };

  // Word's vertAlign has no mark in the file model. Digits, signs and the
  // letters Unicode provides become their super/subscript code points
  // (CO₂, x², 1ˢᵗ); anything else stays plain and is reported.
  const SUP = { '0': '⁰', '1': '¹', '2': '²', '3': '³', '4': '⁴', '5': '⁵', '6': '⁶', '7': '⁷', '8': '⁸', '9': '⁹', '+': '⁺', '-': '⁻', '=': '⁼', '(': '⁽', ')': '⁾', n: 'ⁿ', i: 'ⁱ', a: 'ᵃ', b: 'ᵇ', c: 'ᶜ', d: 'ᵈ', e: 'ᵉ', f: 'ᶠ', g: 'ᵍ', h: 'ʰ', j: 'ʲ', k: 'ᵏ', l: 'ˡ', m: 'ᵐ', o: 'ᵒ', p: 'ᵖ', r: 'ʳ', s: 'ˢ', t: 'ᵗ', u: 'ᵘ', v: 'ᵛ', w: 'ʷ', x: 'ˣ', y: 'ʸ', z: 'ᶻ' };
  const SUB = { '0': '₀', '1': '₁', '2': '₂', '3': '₃', '4': '₄', '5': '₅', '6': '₆', '7': '₇', '8': '₈', '9': '₉', '+': '₊', '-': '₋', '=': '₌', '(': '₍', ')': '₎', a: 'ₐ', e: 'ₑ', h: 'ₕ', i: 'ᵢ', j: 'ⱼ', k: 'ₖ', l: 'ₗ', m: 'ₘ', n: 'ₙ', o: 'ₒ', p: 'ₚ', r: 'ᵣ', s: 'ₛ', t: 'ₜ', u: 'ᵤ', v: 'ᵥ', x: 'ₓ' };
  const vertText = (text, vert) => {
    const table = vert === 'superscript' ? SUP : SUB;
    let out = ''; let lost = false;
    for (const ch of text) { const m = table[ch] || table[ch.toLowerCase()]; if (m) out += m; else { out += ch; if (ch.trim()) lost = true; } }
    if (lost) approximated.add('superscript/subscript (as plain text)');
    return out;
  };

  /** Text with a suggestion mark when a w:ins / w:del encloses it. */
  const revisionMark = (el) => {
    if (options.acceptChanges) return null;
    const author = wattr(el, 'author') || 'Reviewer';
    revSeq += 1;
    return {
      type: isW(el, 'del') || isW(el, 'moveFrom') ? 'suggDel' : 'suggIns',
      attrs: { sid: 'w' + (wattr(el, 'id') || revSeq), uid: uidOf(author), name: author, ts: tsOf(wattr(el, 'date')) },
    };
  };

  /**
   * Inline content of a paragraph-like element. Returns { inline, after } —
   * `after` collects BLOCKS that Word nests inside a paragraph (a floating
   * image, a text box) and the file model places after it.
   */
  const inlineOf = (p, ctx) => {
    const inline = [];
    const after = [];
    // `barrier`: text never merges across a field / link / revision boundary,
    // or a field's cached result would grow into the run before it and escape
    // the splice that removes or re-marks it
    const st = { field: null, fieldStack: [], barrier: 0 };
    const seal = () => { st.barrier = inline.length; };
    const push = (n) => { if (n) inline.push(n); };
    const pushText = (text, marks) => {
      if (!text) return;
      const li = inline.length - 1;
      const last = inline[li];
      const same = li >= st.barrier && last && last.type === 'text' && JSON.stringify(last.marks || []) === JSON.stringify(marks || []);
      if (same) last.text += text; else push(textNode(text, marks));
    };

    const handleDrawing = (drawing, marks) => {
      // pictures, charts, SmartArt, shapes/text boxes
      const inlineEl = descendants(drawing, WP_NS, 'inline')[0] || descendants(drawing, WP_NS, 'anchor')[0] || drawing;
      const anchored = !!descendants(drawing, WP_NS, 'anchor')[0];
      const docPr = descendants(inlineEl, WP_NS, 'docPr')[0];
      const alt = docPr ? (docPr.getAttribute('descr') || docPr.getAttribute('title') || '') : '';
      const extent = descendants(inlineEl, WP_NS, 'extent')[0];
      const cx = extent ? int(extent.getAttribute('cx'), 0) : 0;
      const gd = descendants(drawing, A_NS, 'graphicData')[0];
      const uri = gd ? String(gd.getAttribute('uri') || '') : '';
      if (/chart/.test(uri)) { dropped.add('charts'); return; }
      if (/diagram/.test(uri)) { dropped.add('SmartArt'); return; }
      if (/ink/i.test(uri)) { dropped.add('ink'); return; }
      const txbx = descendants(drawing, WPS_NS, 'txbx')[0];
      if (txbx) {
        const content = descendants(txbx, W_NS, 'txbxContent')[0];
        if (content) { approximated.add('text boxes (in the text flow)'); after.push(...blocksOf(content, { inTextbox: true })); }
        return;
      }
      const blip = descendants(drawing, A_NS, 'blip')[0];
      if (!blip) {
        const cy = extent ? int(extent.getAttribute('cy'), 0) : 0;
        if (descendants(drawing, WPS_NS, 'wsp')[0] || descendants(drawing, 'http://schemas.microsoft.com/office/word/2010/wordprocessingGroup', 'wgp')[0]) {
          const txt = plainText(drawing).trim();
          if (txt) { approximated.add('shapes (their text only)'); after.push({ type: 'paragraph', content: [textNode(txt)] }); }
          // a hairline as wide as the column is a rule; anything else drawn
          // without words is decoration the file model has no place for
          else if (cy > 0 && cy <= 30000 && cx >= textWidthEmu * 0.4) { push({ type: '_hr' }); approximated.add('drawn lines (as rules)'); }
          else approximated.add('decorative shapes (not carried)');
        } else dropped.add('drawing objects');
        return;
      }
      // an SVG alternate is the better source for the file model
      let rid = null;
      const svg = descendants(blip, ASVG_NS, 'svgBlip')[0];
      if (svg) rid = rattr(svg, 'embed');
      if (!rid) rid = rattr(blip, 'embed') || rattr(blip, 'link');
      const rel = rid && rels.get(rid);
      if (!rel) { dropped.add('images (missing relationship)'); return; }
      if (rel.external) { approximated.add('linked images (external URL kept as the source)'); }
      const src = rel.external ? rel.target : (imageSrc ? imageSrc(rel.target) : null);
      if (!src) { dropped.add('images (media part unavailable)'); return; }
      converted.images += 1;
      if (anchored) approximated.add('floating images (placed in the flow)');
      const width = cx > 0 ? Math.max(5, Math.min(100, Math.round((cx / textWidthEmu) * 100))) : null;
      const img = { type: '_image', src, alt: alt || '', width: width ? `${width}%` : null, marks };
      after.push(img);
    };
    const handlePict = (pict) => {
      const imagedata = descendants(pict, V_NS, 'imagedata')[0];
      const rid = imagedata && (rattr(imagedata, 'id') || rattr(imagedata, 'href'));
      const tx = descendants(pict, V_NS, 'textbox')[0];
      // a horizontal rule is a VML rectangle flagged o:hr (Word, pandoc)
      const rect = descendants(pict, V_NS, 'rect')[0];
      if (rect && (rect.getAttribute('o:hr') === 't' || rect.getAttribute('o:hrstd') === 't')) { push({ type: '_hr' }); return; }
      if (tx) {
        const content = descendants(tx, W_NS, 'txbxContent')[0];
        if (content) { approximated.add('text boxes (in the text flow)'); after.push(...blocksOf(content, { inTextbox: true })); }
        return;
      }
      if (rid && rels.get(rid)) {
        const rel = rels.get(rid);
        const src = rel.external ? rel.target : (imageSrc ? imageSrc(rel.target) : null);
        if (src) { converted.images += 1; after.push({ type: '_image', src, alt: '', width: null }); return; }
      }
      if (descendants(pict, V_NS, 'line')[0]) { push({ type: '_hr' }); approximated.add('drawn lines (as rules)'); return; }
      const txt = plainText(pict).trim();
      if (txt) { approximated.add('shapes (their text only)'); after.push({ type: 'paragraph', content: [textNode(txt)] }); return; }
      // VML sizes live in the style attribute: a wide hairline is a rule
      const shape = descendants(pict, V_NS, 'group')[0] || descendants(pict, V_NS, 'shape')[0] || rect || descendants(pict, V_NS, 'roundrect')[0] || descendants(pict, V_NS, 'oval')[0];
      if (shape) {
        const style = String(shape.getAttribute('style') || '');
        const dim = (k) => { const m = new RegExp(k + ':\\s*([\\d.]+)(pt|in|cm|mm|px)?').exec(style); if (!m) return null; const n = parseFloat(m[1]); const u = m[2] || 'pt'; return u === 'in' ? n * 72 : u === 'cm' ? n * 28.35 : u === 'mm' ? n * 2.835 : u === 'px' ? n * 0.75 : n; };
        const w = dim('width'); const h = dim('height');
        if (h != null && h <= 2 && w != null && w >= (textWidthTw / 20) * 0.4) { push({ type: '_hr' }); approximated.add('drawn lines (as rules)'); return; }
        approximated.add('decorative shapes (not carried)');
        return;
      }
      dropped.add('drawing objects');
    };

    /** A resolved field instruction with its cached result runs. */
    const fieldResult = (instr, resultNodes, marks) => {
      const code = String(instr || '').trim();
      const m = /^([A-Za-z]+)/.exec(code);
      const name = m ? m[1].toUpperCase() : '';
      const cachedText = resultNodes.map((n) => (n.type === 'text' ? n.text : '')).join('');
      if (name === 'HYPERLINK') {
        const q = /"([^"]*)"/.exec(code);
        const anchor = /\\l\s+"?([^"\s]+)"?/.exec(code);
        let href = q ? q[1] : (code.split(/\s+/)[1] || '');
        if (anchor && !href) href = '#' + anchor[1];
        if (href) {
          converted.links += 1;
          for (const n of resultNodes) if (n.type === 'text') n.marks = [...(n.marks || []).filter((x) => x.type !== 'link'), { type: 'link', attrs: { href } }];
        }
        return resultNodes;
      }
      if (name === 'REF' || name === 'PAGEREF') {
        const bm = code.split(/\s+/)[1];
        if (name === 'REF' && bm) {
          const node = { type: 'crossRef', attrs: { target: '' } };
          pendingCrossRefs.push({ node, bookmark: bm, cached: cachedText, marks });
          return [node];
        }
        approximated.add('page references (frozen to their last value)');
        return resultNodes;
      }
      if (name === 'CITATION') {
        const tag = code.split(/\s+/)[1];
        if (tag && sourceIds.has(tag)) { converted.citations += 1; return [{ type: 'citation', attrs: { keys: [{ key: tag }], mode: 'p' } }]; }
        return resultNodes;
      }
      if (name === 'SEQ') return resultNodes; // the number is re-derived from the caption's position
      if (name === 'TOC' || name === 'BIBLIOGRAPHY' || name === 'INDEX' || name === 'XE' || name === 'TA' || name === 'TC') return [];
      if (name === 'PAGE' || name === 'NUMPAGES' || name === 'SECTIONPAGES') { approximated.add('page-number fields (removed from the text)'); return []; }
      if (name) approximated.add('fields (frozen to their last value)');
      return resultNodes;
    };

    const walk = (el, ctx2) => {
      for (const c of kids(el)) {
        if (isW(c, 'pPr') || isW(c, 'rPr') || isW(c, 'proofErr') || isW(c, 'lastRenderedPageBreak')) continue;
        if (isW(c, 'r')) { handleRun(c, ctx2); continue; }
        if (isW(c, 'hyperlink')) {
          const rid = rattr(c, 'id'); const anchor = wattr(c, 'anchor');
          const rel = rid && rels.get(rid);
          let href = rel ? rel.target : null;
          if (!href && anchor) {
            // an internal link to something we label becomes a live reference
            const node = { type: 'crossRef', attrs: { target: '' } };
            seal();
            const before = inline.length;
            walk(c, ctx2);
            const cached = inline.slice(before).map((n) => (n.type === 'text' ? n.text : '')).join('');
            inline.length = before;
            pendingCrossRefs.push({ node, bookmark: anchor, cached, marks: ctx2.marks, plain: true });
            push(node);
            seal();
            continue;
          }
          if (href) converted.links += 1;
          seal();
          walk(c, { ...ctx2, marks: href ? [...ctx2.marks.filter((m) => m.type !== 'link'), { type: 'link', attrs: { href } }] : ctx2.marks });
          seal();
          continue;
        }
        if (isW(c, 'ins') || isW(c, 'moveTo')) {
          const mk = revisionMark(c);
          if (mk) converted.suggestions += 1;
          seal();
          walk(c, { ...ctx2, marks: mk ? [...ctx2.marks, mk] : ctx2.marks });
          seal();
          continue;
        }
        if (isW(c, 'del') || isW(c, 'moveFrom')) {
          if (options.acceptChanges) continue; // accepted: the deletion is gone
          const mk = revisionMark(c);
          converted.suggestions += 1;
          seal();
          walk(c, { ...ctx2, marks: [...ctx2.marks, mk], deleted: true });
          seal();
          continue;
        }
        if (isW(c, 'sdt')) {
          const pr = wchild(c, 'sdtPr');
          const cb = pr && (descendants(pr, W14_NS, 'checkbox')[0]);
          const content = wchild(c, 'sdtContent');
          if (cb) {
            const checkedEl = descendants(cb, W14_NS, 'checked')[0];
            const checked = checkedEl ? nsattr(checkedEl, W14_NS, 'w14', 'val') !== '0' : false;
            push({ type: '_checkbox', checked });
            continue;
          }
          if (content) walk(content, ctx2);
          continue;
        }
        if (isW(c, 'smartTag') || isW(c, 'customXml') || isW(c, 'dir') || isW(c, 'bdo') || isW(c, 'sdtContent')) { walk(c, ctx2); continue; }
        if (isW(c, 'fldSimple')) {
          seal();
          const before = inline.length;
          walk(c, ctx2);
          const result = inline.splice(before);
          for (const n of fieldResult(wattr(c, 'instr'), result, ctx2.marks)) push(n);
          seal();
          continue;
        }
        if (isM(c, 'oMathPara')) {
          for (const om of kids(c).filter((x) => isM(x, 'oMath'))) push(mathNode(om, true));
          continue;
        }
        if (isM(c, 'oMath')) { push(mathNode(c, false)); continue; }
        if (isW(c, 'bookmarkStart')) { push({ type: '_bookmark', name: wattr(c, 'name') || '' }); continue; }
        if (isW(c, 'bookmarkEnd')) continue;
        if (isW(c, 'commentRangeStart')) { push({ type: '_cstart', id: wattr(c, 'id') }); continue; }
        if (isW(c, 'commentRangeEnd')) { push({ type: '_cend', id: wattr(c, 'id') }); continue; }
        if (isNs(c, MC_NS, 'AlternateContent')) {
          const choice = kids(c).find((x) => isNs(x, MC_NS, 'Choice'));
          const fallback = kids(c).find((x) => isNs(x, MC_NS, 'Fallback'));
          const before = inline.length; const beforeAfter = after.length;
          if (choice) walk(choice, ctx2);
          if (inline.length === before && after.length === beforeAfter && fallback) walk(fallback, ctx2);
          continue;
        }
        if (isW(c, 'drawing')) { handleDrawing(c, ctx2.marks); continue; }
        if (isW(c, 'pict')) { handlePict(c); continue; }
        if (isW(c, 'object')) {
          const fb = descendants(c, V_NS, 'imagedata')[0];
          if (fb) handlePict(c); else dropped.add('embedded objects');
          continue;
        }
        if (isW(c, 'tbl') || isW(c, 'p')) continue; // nested blocks are the caller's business
        // anything else with runs inside (w:ruby base, unknown wrappers)
        if (kids(c).length) walk(c, ctx2);
      }
    };

    const mathNode = (om, display) => {
      let latex = '';
      if (typeof omml2latex === 'function') {
        try { latex = String(omml2latex(om) || '').trim(); } catch (_) { latex = ''; }
      }
      if (!latex) {
        // still keep the equation's plain text so nothing vanishes silently
        const t = plainText(om).trim();
        approximated.add('equations (kept as text — could not convert)');
        return t ? textNode(t) : null;
      }
      converted.equations += 1;
      if (display) return { type: '_blockMath', latex };
      return { type: 'inlineMath', attrs: { latex } };
    };

    const handleRun = (r, ctx2) => {
      const rPr = wchild(r, 'rPr');
      const { marks, hidden, caps, mono, vert } = marksOfRun(rPr, ctx2.marks);
      if (hidden) { dropped.add('hidden text'); return; }
      void mono;
      for (const c of kids(r)) {
        if (isW(c, 'rPr')) continue;
        if (isW(c, 't') || (ctx2.deleted && isW(c, 'delText'))) {
          let t = c.textContent || '';
          if (caps) t = t.toUpperCase();
          if (vert === 'superscript' || vert === 'subscript') t = vertText(t, vert);
          if (st.field && st.field.phase === 'code') continue;
          pushText(t, marks);
        } else if (isW(c, 'delText')) {
          continue;
        } else if (isW(c, 'tab') || isW(c, 'ptab')) {
          pushText(inline.length ? ' ' : '', marks);
        } else if (isW(c, 'br')) {
          const type = wattr(c, 'type');
          if (type === 'page') push({ type: '_pageBreak' });
          else if (type === 'column') { pushText(' ', marks); }
          else push({ type: 'hardBreak' });
        } else if (isW(c, 'cr')) {
          push({ type: 'hardBreak' });
        } else if (isW(c, 'sym')) {
          pushText(symbolChar(wattr(c, 'font'), wattr(c, 'char')), marks);
        } else if (isW(c, 'noBreakHyphen')) {
          pushText('‑', marks);
        } else if (isW(c, 'softHyphen')) {
          pushText('­', marks);
        } else if (isW(c, 'footnoteReference') || isW(c, 'endnoteReference')) {
          const kind = isW(c, 'footnoteReference') ? 'footnote' : 'endnote';
          const id = wattr(c, 'id');
          const src = kind === 'footnote' ? footnotes.get(id) : endnotes.get(id);
          if (!src) { dropped.add(`${kind} references with no ${kind}`); continue; }
          const key = `${kind}:${id}`;
          if (!noteIdMap.has(key)) {
            noteSeq += 1;
            const defId = `fn${noteSeq}`;
            noteIdMap.set(key, defId);
            // a note body is inline in the file model: paragraphs join with breaks
            const paras = blocksOf(src, { inNote: true }).filter((b) => b.type === 'paragraph');
            const content = [];
            paras.forEach((para, i) => {
              if (i) content.push({ type: 'hardBreak' });
              content.push(...(para.content || []));
            });
            noteDefs.push({ type: 'footnoteDef', attrs: { id: defId }, content: content.filter((n) => n.type !== '_cstart' && n.type !== '_cend') });
            converted.footnotes += 1;
            if (kind === 'endnote') approximated.add('endnotes (as footnotes)');
          }
          push({ type: 'footnoteRef', attrs: { id: noteIdMap.get(key) } });
        } else if (isW(c, 'commentReference')) {
          push({ type: '_cref', id: wattr(c, 'id') });
        } else if (isW(c, 'fldChar')) {
          const type = wattr(c, 'fldCharType');
          if (type === 'begin') {
            st.fieldStack.push(st.field);
            st.field = { phase: 'code', instr: '', start: inline.length };
          } else if (type === 'separate') {
            if (st.field) { seal(); st.field.phase = 'result'; st.field.start = inline.length; }
          } else if (type === 'end') {
            if (st.field) {
              const f = st.field;
              const result = f.phase === 'result' ? inline.splice(f.start) : [];
              st.field = st.fieldStack.pop() || null;
              // a nested field's result is part of the outer field's result
              for (const n of fieldResult(f.instr, result, marks)) push(n);
              seal();
            }
          }
        } else if (isW(c, 'instrText') || isW(c, 'delInstrText')) {
          if (st.field) st.field.instr += c.textContent || '';
        } else if (isW(c, 'drawing')) {
          handleDrawing(c, marks);
        } else if (isW(c, 'pict')) {
          handlePict(c);
        } else if (isW(c, 'object')) {
          const fb = descendants(c, V_NS, 'imagedata')[0];
          if (fb) handlePict(c); else dropped.add('embedded objects');
        } else if (isNs(c, MC_NS, 'AlternateContent')) {
          const choice = kids(c).find((x) => isNs(x, MC_NS, 'Choice'));
          const fallback = kids(c).find((x) => isNs(x, MC_NS, 'Fallback'));
          const b1 = after.length; const b2 = inline.length;
          if (choice) for (const x of kids(choice)) { if (isW(x, 'drawing')) handleDrawing(x, marks); else if (isW(x, 'pict')) handlePict(x); }
          if (after.length === b1 && inline.length === b2 && fallback) for (const x of kids(fallback)) { if (isW(x, 'pict')) handlePict(x); else if (isW(x, 'drawing')) handleDrawing(x, marks); }
        } else if (isW(c, 'ruby')) {
          const base = descendants(c, W_NS, 'rubyBase')[0];
          if (base) pushText(plainText(base), marks);
        } else if (isW(c, 'separator') || isW(c, 'continuationSeparator') || isW(c, 'footnoteRef') || isW(c, 'endnoteRef') || isW(c, 'annotationRef')) {
          continue;
        } else if (isW(c, 'dayShort') || isW(c, 'dayLong') || isW(c, 'monthShort') || isW(c, 'monthLong') || isW(c, 'yearShort') || isW(c, 'yearLong')) {
          approximated.add('fields (frozen to their last value)');
        }
      }
    };

    walk(p, ctx || { marks: [] });
    // a field left open by a hostile file: its result stays as text
    if (st.field && st.field.phase === 'result') { /* nothing to do — already inline */ }
    return { inline, after };
  };

  /* -------------------------------------------------- paragraph → block --- */

  /** One w:p → { kind, level, blocks: [] , list?, sectionBreak? } */
  const paragraphInfo = (p) => {
    const pPr = wchild(p, 'pPr');
    const styleId = wattr(wchild(pPr, 'pStyle'), 'val');
    const cls = classifyStyle(styles, styleId);
    const numPr = wchild(pPr, 'numPr');
    let numId = numPr ? wattr(wchild(numPr, 'numId'), 'val') : null;
    let ilvl = numPr ? int(wattr(wchild(numPr, 'ilvl'), 'val'), 0) : 0;
    if (numId == null && styleId) {
      // list styles carry their numbering; headings never become list items
      const sn = styleProp(styles, styleId, (s) => (s.pPr.numId != null ? String(s.pPr.numId) : null));
      if (sn && cls.kind !== 'heading' && cls.kind !== 'title') { numId = sn; ilvl = styleProp(styles, styleId, (s) => s.pPr.ilvl) || 0; }
    }
    const outline = pPr && wchild(pPr, 'outlineLvl') ? int(wattr(wchild(pPr, 'outlineLvl'), 'val'), -1) : -1;
    const jc = wattr(wchild(pPr, 'jc'), 'val');
    const framePr = wchild(pPr, 'framePr');
    const dropCap = framePr && wattr(framePr, 'dropCap') && wattr(framePr, 'dropCap') !== 'none';
    const pBdr = wchild(pPr, 'pBdr');
    const sectPr = wchild(pPr, 'sectPr');
    const pageBreakBefore = wchild(pPr, 'pageBreakBefore') && onOff(wchild(pPr, 'pageBreakBefore'));
    const ind = wchild(pPr, 'ind');
    const left = ind ? int(wattr(ind, 'left') || wattr(ind, 'start'), 0) : 0;
    // a numId with no definition behind it shows no number in Word either
    const resolvedNum = numId != null && String(numId) !== '0' && levelOf(numbering, String(numId), ilvl) ? String(numId) : null;
    return { styleId, cls, numId: resolvedNum, ilvl, outline, jc, dropCap, pBdr, sectPr, pageBreakBefore, left };
  };

  const isBlank = (inline) => inline.every((n) => (n.type === 'text' ? !n.text.trim() : n.type === '_bookmark' || n.type === '_cstart' || n.type === '_cend' || n.type === '_cref' || n.type === '_seq' || n.type === '_blockMath' || n.type === '_pageBreak' || n.type === '_hr'));

  /** Strip transient markers that cannot live inside the target node. */
  const cleanInline = (inline) => {
    const out = [];
    for (const n of inline) {
      if (n.type === '_bookmark' || n.type === '_seq' || n.type === '_cref' || n.type === '_checkbox') continue;
      if (n.type === '_image' || n.type === '_blockMath' || n.type === '_pageBreak' || n.type === '_hr') continue;
      out.push(n);
    }
    // markdown hazard: a leading tab/space run would re-parse as code
    const first = out.find((n) => n.type === 'text');
    if (first && out.indexOf(first) === 0) first.text = first.text.replace(/^[\t ]+/, '');
    return out.filter((n) => n.type !== 'text' || n.text.length);
  };

  const captionText = (inline, kindHint) => {
    const raw = inline.filter((n) => n.type === 'text').map((n) => n.text).join('').replace(/\s+/g, ' ').trim();
    // "Figure 3: x" / "Table 2 – x" / "Fig. 1. x" / "Listing 4 x"
    const m = /^(figure|fig\.?|table|tbl\.?|listing|equation|eq\.?|chart|exhibit|scheme|plate|abbildung|tabelle)\s*[\dIVXivx]+(?:[.\-–][\dA-Za-z]+)*\s*[:.\-–—]?\s*/i.exec(raw);
    const kind = m ? (/^(table|tbl|tabelle)/i.test(m[1]) ? 'tbl' : /^(listing)/i.test(m[1]) ? 'lst' : /^(eq)/i.test(m[1]) ? 'eq' : 'fig') : (kindHint || null);
    return { text: m ? raw.slice(m[0].length).trim() : raw, kind };
  };

  /* ------------------------------------------------------- list builder --- */

  const listCounters = new Map(); // `${numId}:${ilvl}` → items so far

  /**
   * Consecutive list paragraphs → nested bullet/ordered/task lists. `items`
   * = [{ level, kind, start, checked, blocks:[paragraph, …] }]; a shallower
   * item closes deeper lists, a kind change at one level starts a sibling.
   */
  const buildLists = (items) => {
    const root = [];
    const stack = []; // { level, kind, node }
    const listNode = (kind, start) => (kind === 'task' ? { type: 'taskList', content: [] }
      : kind === 'ordered' ? { type: 'orderedList', attrs: start && start !== 1 ? { start } : {}, content: [] }
        : { type: 'bulletList', content: [] });
    for (const it of items) {
      while (stack.length && stack[stack.length - 1].level > it.level) stack.pop();
      let top = stack[stack.length - 1];
      if (top && top.level === it.level && top.kind !== it.kind) { stack.pop(); top = stack[stack.length - 1]; }
      if (!top || top.level < it.level) {
        const node = listNode(it.kind, it.start);
        if (top) {
          // nest inside the parent's last item (create one if the list is empty)
          const parent = top.node;
          if (!parent.content.length) parent.content.push(it.kind === 'task' || top.kind === 'task' ? { type: 'taskItem', attrs: { checked: false }, content: [] } : { type: 'listItem', content: [] });
          parent.content[parent.content.length - 1].content.push(node);
        } else root.push(node);
        stack.push({ level: it.level, kind: it.kind, node });
        top = stack[stack.length - 1];
      }
      const item = it.kind === 'task' ? { type: 'taskItem', attrs: { checked: !!it.checked }, content: it.blocks }
        : { type: 'listItem', content: it.blocks };
      top.node.content.push(item);
    }
    // an empty list item still needs a paragraph
    const fix = (n) => {
      if ((n.type === 'listItem' || n.type === 'taskItem') && !n.content.some((c) => c.type === 'paragraph')) n.content.unshift({ type: 'paragraph' });
      (n.content || []).forEach(fix);
    };
    root.forEach(fix);
    return root;
  };

  /* --------------------------------------------------------- tables ------- */

  const tableOf = (tbl, ctx) => {
    const rows = wchildren(tbl, 'tr');
    if (!rows.length) return [];
    const grid = wchildren(wchild(tbl, 'tblGrid'), 'gridCol').map((g) => int(wattr(g, 'w'), 0));
    const model = []; // rows of { cell, span, vmerge }
    for (const tr of rows) {
      const trPr = wchild(tr, 'trPr');
      if (trPr && wchild(trPr, 'del')) { converted.suggestions += 1; approximated.add('tracked row deletions (row kept)'); }
      const header = !!(trPr && wchild(trPr, 'tblHeader') && onOff(wchild(trPr, 'tblHeader')));
      const cells = [];
      const tcs = [];
      const collect = (el) => { for (const c of kids(el)) { if (isW(c, 'tc')) tcs.push(c); else if (isW(c, 'sdt') || isW(c, 'sdtContent') || isW(c, 'customXml') || isW(c, 'ins') || isW(c, 'del')) collect(c); } };
      collect(tr);
      for (const tc of tcs) {
        const tcPr = wchild(tc, 'tcPr');
        const span = tcPr ? int(wattr(wchild(tcPr, 'gridSpan'), 'val'), 1) : 1;
        const vm = tcPr && wchild(tcPr, 'vMerge');
        const vmerge = vm ? (wattr(vm, 'val') === 'restart' ? 'restart' : 'continue') : null;
        const tcW = tcPr && wchild(tcPr, 'tcW');
        const width = tcW && wattr(tcW, 'type') === 'dxa' ? int(wattr(tcW, 'w'), 0) : 0;
        cells.push({ el: tc, span: Math.max(1, span), vmerge, width });
      }
      model.push({ header, cells });
    }
    // rowspans: a continuation cell extends the restart cell above in its column
    const placed = []; // per row: array of { cellRef, col }
    const restartAt = new Map(); // column → cell object of the open vMerge
    const out = [];
    let ncols = 0;
    model.forEach((row, ri) => {
      let col = 0;
      const rowCells = [];
      for (const c of row.cells) {
        if (c.vmerge === 'continue' && restartAt.has(col)) {
          restartAt.get(col).rowspan += 1;
          col += c.span;
          continue;
        }
        const cell = { ...c, rowspan: 1, col };
        if (c.vmerge === 'restart') restartAt.set(col, cell);
        else if (c.vmerge === 'continue') { /* orphan continuation: keep as a cell */ }
        else restartAt.delete(col);
        rowCells.push(cell);
        col += c.span;
      }
      ncols = Math.max(ncols, col);
      placed.push({ header: row.header, cells: rowCells, index: ri });
    });
    // every table is a block; a one-cell table is a BOX around content
    if (placed.length === 1 && placed[0].cells.length === 1 && ncols === 1) {
      const inner = cellBlocks(placed[0].cells[0].el, ctx);
      if (inner.length === 1 && (inner[0].type === 'image' || inner[0].type === 'docFigure')) return inner;
      approximated.add('boxed text (one-cell tables as quotes)');
      const quotable = inner.filter((b) => b.type !== 'table');
      return quotable.length ? [{ type: 'blockquote', content: quotable }] : inner;
    }
    converted.tables += 1;
    const firstHeader = placed[0].header || true; // markdown tables lead with a header row
    for (const row of placed) {
      const isHead = row.index === 0 ? firstHeader : row.header;
      const tds = row.cells.map((c) => {
        const attrs = {};
        if (c.span > 1) attrs.colspan = c.span;
        if (c.rowspan > 1) attrs.rowspan = c.rowspan;
        const w = c.width || (grid.length ? grid.slice(c.col, c.col + c.span).reduce((a, b) => a + b, 0) : 0);
        if (w) attrs.colwidth = [Math.round(w / 15)];
        let content = cellBlocks(c.el, ctx);
        if (!content.length) content = [{ type: 'paragraph' }];
        return { type: isHead ? 'tableHeader' : 'tableCell', attrs, content };
      });
      if (tds.length) out.push({ type: 'tableRow', content: tds });
    }
    if (!out.length) return [];
    return [{ type: 'table', content: out }];
  };

  /** Blocks inside a table cell: nested tables flatten to their cells' text. */
  const cellBlocks = (tc, ctx) => {
    const blocks = blocksOf(tc, { ...(ctx || {}), inCell: true });
    const out = [];
    for (const b of blocks) {
      if (b.type === 'table') {
        approximated.add('nested tables (flattened)');
        for (const row of b.content || []) {
          const texts = (row.content || []).map((cell) => (cell.content || []).map((pp) => (pp.content || []).filter((n) => n.type === 'text').map((n) => n.text).join('')).join(' ')).filter((t) => t.trim());
          if (texts.length) out.push({ type: 'paragraph', content: [textNode(texts.join(' · '))] });
        }
      } else if (b.type === 'docFigure' || b.type === 'image' || b.type === 'blockMath' || b.type === 'pageBreak' || b.type === 'horizontalRule') {
        // cells hold text blocks; an image in a cell keeps its alt/caption
        if (b.type === 'docFigure' || b.type === 'image') { approximated.add('images inside table cells (as text)'); const t = (b.attrs.caption || b.attrs.alt || '[image]'); out.push({ type: 'paragraph', content: [textNode(t)] }); }
        else if (b.type === 'blockMath') out.push({ type: 'paragraph', content: [{ type: 'inlineMath', attrs: { latex: b.attrs.latex } }] });
      } else out.push(b);
    }
    return out;
  };

  /* ------------------------------------------------- block sequence ------- */

  /**
   * The children of a body-like container (w:body, w:tc, w:txbxContent, a
   * note) → blocks in the file model. Captions attach to their neighbours,
   * list paragraphs group, code/quote paragraphs merge.
   */
  const blocksOf = (container, ctx) => {
    ctx = ctx || {};
    const out = [];
    const listRun = []; // pending list items
    const flushLists = () => { if (listRun.length) { out.push(...buildLists(listRun.splice(0))); converted.lists += 1; } };
    let skipField = null; // { name } while inside a multi-paragraph TOC/BIBLIOGRAPHY
    let pendingCaption = null; // caption paragraph waiting for a table below
    let dropCapText = '';
    const elements = [];
    const gather = (el) => {
      for (const c of kids(el)) {
        if (isW(c, 'p') || isW(c, 'tbl') || isW(c, 'sectPr') || isW(c, 'bookmarkStart') || isW(c, 'bookmarkEnd')) elements.push(c);
        else if (isW(c, 'sdt')) {
          // a block content control: a TOC gallery is skipped wholesale
          const pr = wchild(c, 'sdtPr');
          const gallery = pr && descendants(pr, W_NS, 'docPartGallery')[0];
          const gv = gallery ? String(wattr(gallery, 'val') || '') : '';
          if (/table of contents|bibliograph/i.test(gv)) {
            if (/contents/i.test(gv)) tocSeen.enabled = true;
            continue;
          }
          const content = wchild(c, 'sdtContent');
          if (content) gather(content);
        } else if (isW(c, 'customXml') || isW(c, 'sdtContent') || isW(c, 'ins') || isW(c, 'del') || isW(c, 'moveTo') || isW(c, 'moveFrom')) gather(c);
        else if (isW(c, 'altChunk')) dropped.add('embedded chunks (altChunk)');
      }
    };
    gather(container);

    const pushBlock = (b) => { flushLists(); out.push(b); };
    const attachCaption = (caption) => {
      // to the figure just above, else wait for the table/figure below
      const last = out[out.length - 1];
      const { text, kind } = captionText(caption.inline);
      const label = caption.label;
      if (last && (last.type === 'docFigure' || last.type === 'image') && (kind === 'fig' || kind == null) && !last.attrs.caption) {
        const lbl = label || labelFor('fig');
        out[out.length - 1] = { type: 'docFigure', attrs: { src: last.attrs.src, caption: text, title: '', label: lbl, placement: null, span: null, width: last.attrs.width || null, height: null, tint: null, fade: null, captionPos: null } };
        if (caption.bookmarks.length) for (const bm of caption.bookmarks) bookmarkTargets.set(bm, `fig:${lbl}`);
        return;
      }
      if (last && last.type === 'table' && kind === 'tbl' && !(out[out.length - 2] && out[out.length - 2].type === 'tableCaption')) {
        const lbl = label || labelFor('tbl');
        pushBlock({ type: 'tableCaption', attrs: { caption: text, label: lbl } });
        for (const bm of caption.bookmarks) bookmarkTargets.set(bm, `tbl:${lbl}`);
        return;
      }
      if (last && last.type === 'codeBlock' && kind === 'lst') {
        const lbl = label || labelFor('lst');
        pushBlock({ type: 'codeCaption', attrs: { caption: text, label: lbl } });
        for (const bm of caption.bookmarks) bookmarkTargets.set(bm, `lst:${lbl}`);
        return;
      }
      pendingCaption = { text, kind, label, bookmarks: caption.bookmarks, inline: caption.inline };
    };
    const settlePendingCaption = () => {
      if (!pendingCaption) return;
      // nothing claimed it: it is a paragraph after all
      const pc = pendingCaption; pendingCaption = null;
      const content = cleanInline(pc.inline);
      if (content.length) pushBlock({ type: 'paragraph', content });
    };

    // a bookmark opened at BODY level (pandoc writes heading anchors that
    // way) belongs to the paragraph that follows it
    let carriedBookmarks = [];
    for (let i = 0; i < elements.length; i++) {
      const el = elements[i];
      if (isW(el, 'bookmarkStart')) { const nm = wattr(el, 'name'); if (nm) carriedBookmarks.push(nm); continue; }
      if (isW(el, 'bookmarkEnd')) continue;
      if (isW(el, 'sectPr')) continue;
      if (isW(el, 'tbl')) {
        carriedBookmarks = [];
        flushLists();
        const blocks = tableOf(el, ctx);
        if (pendingCaption && blocks[0] && blocks[0].type === 'table') {
          const pc = pendingCaption; pendingCaption = null;
          const lbl = pc.label || labelFor('tbl');
          out.push(blocks[0]);
          out.push({ type: 'tableCaption', attrs: { caption: pc.text, label: lbl } });
          for (const bm of pc.bookmarks) bookmarkTargets.set(bm, `tbl:${lbl}`);
          out.push(...blocks.slice(1));
        } else { settlePendingCaption(); out.push(...blocks); }
        continue;
      }
      // ---- a paragraph
      const info = paragraphInfo(el);
      const { inline, after } = inlineOf(el);
      const bms = [...carriedBookmarks, ...inline.filter((n) => n.type === '_bookmark').map((n) => n.name)].filter((n) => referencedBookmarks.has(n) || ownLabel(n));
      carriedBookmarks = [];
      const ownLbl = bms.map(ownLabel).find(Boolean);

      // TOC / bibliography spans: a field begin in this paragraph that ends
      // paragraphs later — track by scanning the raw XML of this paragraph
      const instrs = descendants(el, W_NS, 'instrText').map((x) => x.textContent || '').join(' ');
      const begins = descendants(el, W_NS, 'fldChar').filter((x) => wattr(x, 'fldCharType') === 'begin').length;
      const ends = descendants(el, W_NS, 'fldChar').filter((x) => wattr(x, 'fldCharType') === 'end').length;
      if (!skipField && begins > ends) {
        const m = /\b(TOC|BIBLIOGRAPHY)\b/.exec(instrs);
        if (m) {
          skipField = { name: m[1], depth: begins - ends };
          if (m[1] === 'TOC') { tocSeen.enabled = true; const d = /\\o\s+"?(\d)-(\d)"?/.exec(instrs); if (d) tocSeen.depth = int(d[2], 3); }
          if (m[1] === 'BIBLIOGRAPHY' && sources.length) approximated.add('Word bibliography (rebuilt from the citations)');
          continue;
        }
      } else if (skipField) {
        skipField.depth += begins - ends;
        if (skipField.depth <= 0) skipField = null;
        continue;
      }
      if (info.cls.kind === 'toc') { tocSeen.enabled = true; continue; }
      if (info.cls.kind === 'bibliography' && sources.length) continue;

      if (info.pageBreakBefore && out.length) pushBlock({ type: 'pageBreak' });

      // section break paragraph: its content is ordinary; the break is a page break
      const sectionBreak = !!info.sectPr;
      if (info.jc && info.jc !== 'left' && info.jc !== 'start' && !isBlank(inline)) sawAlignment = true;

      // drop cap: the letter lives in its own paragraph and belongs to the next
      if (info.dropCap) { dropCapText = inline.filter((n) => n.type === 'text').map((n) => n.text).join(''); approximated.add('drop caps'); continue; }
      if (dropCapText) {
        const first = inline.find((n) => n.type === 'text');
        if (first) first.text = dropCapText + first.text; else inline.unshift(textNode(dropCapText));
        dropCapText = '';
      }

      // a paragraph that IS one equation (plus at most its "(n)" number) is a
      // display equation, whether or not Word wrapped it in oMathPara
      const soloMath = inline.filter((n) => n.type === 'inlineMath');
      if (soloMath.length === 1 && !inline.some((n) => n.type === '_blockMath')
        && /^\s*(\(\s*[\dA-Za-z.]+\s*\))?\s*$/.test(inline.filter((n) => n.type === 'text').map((n) => n.text).join(''))) {
        const i2 = inline.indexOf(soloMath[0]);
        inline[i2] = { type: '_blockMath', latex: soloMath[0].attrs.latex };
      }
      // page breaks split the paragraph
      const segments = [[]];
      for (const n of inline) { if (n.type === '_pageBreak') segments.push([]); else segments[segments.length - 1].push(n); }
      const blank = segments.every(isBlank);
      // display equations and images that live in this paragraph
      const blockMaths = inline.filter((n) => n.type === '_blockMath');
      const images = after.filter((n) => n.type === '_image');
      const otherAfter = after.filter((n) => n.type !== '_image');
      const checkbox = inline.find((n) => n.type === '_checkbox');
      const textOnly = inline.filter((n) => n.type === 'text').map((n) => n.text).join('');
      const glyphTask = /^\s*[☐☑☒✓✔]\s*/.exec(textOnly);

      if (blank && !blockMaths.length && !images.length && !otherAfter.length) {
        // an empty paragraph: a bottom border or a drawn rule is a rule, a page break is kept
        if (segments.length > 1) { flushLists(); settlePendingCaption(); out.push({ type: 'pageBreak' }); }
        else if (inline.some((n) => n.type === '_hr') && !ctx.inCell) { flushLists(); settlePendingCaption(); out.push({ type: 'horizontalRule' }); }
        else if (info.pBdr && wchild(info.pBdr, 'bottom') && !ctx.inCell) { flushLists(); settlePendingCaption(); out.push({ type: 'horizontalRule' }); }
        else if (sectionBreak && out.length && !ctx.inCell) { flushLists(); settlePendingCaption(); out.push({ type: 'pageBreak' }); approximated.add('section breaks (as page breaks)'); }
        if (!ctx.inCell) { /* empty body paragraphs are spacing in Word; markdown has its own */ }
        continue;
      }

      const emitParagraphLike = (seg, kindOverride) => {
        const content = cleanInline(seg);
        const kind = kindOverride || info.cls.kind;
        // headings
        if (kind === 'title' || kind === 'heading' || (info.outline >= 0 && info.outline < 9 && kind === 'body')) {
          const level = kind === 'title' ? 1 : headingLevel(kind === 'heading' ? info.cls.level : info.outline + 1);
          const plain = content.filter((n) => n.type === 'text').map((n) => n.text).join('').trim();
          // A HEADING IS A TITLE, NOT A CLAUSE. Legal agreements bind their
          // numbered clause paragraphs to styles that carry an outline level,
          // so Word's own navigation pane lists whole paragraphs — and taken
          // literally that gives a document of 115 "headings", most of them
          // hundreds of characters long, an unusable outline and body text
          // rendered at heading weight. A run of prose this long is a
          // paragraph whatever the style claims.
          if (plain.length > HEADING_MAX && kind !== 'title') {
            approximated.add('long outline paragraphs (kept as body text)');
            converted.paragraphs += 1;
            pushBlock({ type: 'paragraph', content });
            return;
          }
          // A `{#sec:…}` anchor is ADDRESSING, and it shows in the heading
          // text. Emit it only when something can actually address it: the
          // headings carry numbers (so `@sec:` resolves) AND a REF field or an
          // internal link points here. Otherwise it is a visible label nothing
          // consumes — 3 of them leaked into one agreement's headings.
          const marker = [];
          if ((bms.length || ownLbl) && numberedHeadings) {
            const lbl = ownLbl && ownLbl.kind === 'sec' ? ownLbl.label : labelFor('sec', plain);
            for (const bm of bms) bookmarkTargets.set(bm, `sec:${lbl}`);
            marker.push(` {#sec:${lbl}}`);
          }
          const hc = content.map((n) => (n.type === 'text' ? { ...n, marks: (n.marks || []).filter((m) => m.type !== 'bold') } : n)).filter((n) => n.type === 'text' || n.type === 'inlineMath' || n.type === 'footnoteRef' || n.type === 'crossRef' || n.type === 'citation' || n.type === '_cstart' || n.type === '_cend');
          if (marker.length) hc.push(textNode(marker.join('')));
          const stripped = hc.filter((n) => n.type !== 'text' || n.text);
          converted.headings += 1;
          pushBlock({ type: 'heading', attrs: { level }, content: stripped.length ? stripped : [textNode(plain || 'Heading')] });
          return;
        }
        if (kind === 'subtitle') { pushBlock({ type: 'paragraph', content: content.map((n) => (n.type === 'text' ? { ...n, marks: [...(n.marks || []).filter((m) => m.type !== 'italic'), { type: 'italic' }] } : n)) }); return; }
        if (kind === 'abstract' || kind === 'abstractTitle' || kind === 'author') {
          const want = kind === 'author' ? 'Authors' : 'Abstract';
          const lvl = usesTitle ? 2 : 1;
          const lastH = [...out].reverse().find((b) => b.type === 'heading');
          const already = lastH && (lastH.content || []).map((n) => n.text || '').join('').trim() === want;
          if (!already) pushBlock({ type: 'heading', attrs: { level: lvl }, content: [textNode(want)] });
          if (kind === 'abstractTitle') return;
          pushBlock({ type: 'paragraph', content });
          return;
        }
        if (kind === 'code') {
          const text = content.map((n) => (n.type === 'text' ? n.text : n.type === 'hardBreak' ? '\n' : '')).join('');
          const last = out[out.length - 1];
          if (last && last.type === 'codeBlock' && last._open) last.content[0].text += '\n' + text;
          else pushBlock({ type: 'codeBlock', attrs: { language: null }, content: [{ type: 'text', text }], _open: true });
          return;
        }
        if (kind === 'quote') {
          const last = out[out.length - 1];
          if (last && last.type === 'blockquote' && last._open) last.content.push({ type: 'paragraph', content });
          else pushBlock({ type: 'blockquote', content: [{ type: 'paragraph', content }], _open: true });
          return;
        }
        if (kind === 'caption') {
          if (out.length && out[out.length - 1]._open) out[out.length - 1]._open = false;
          attachCaption({ inline: content, label: ownLbl && ownLbl.kind !== 'sec' ? ownLbl.label : null, bookmarks: bms });
          return;
        }
        // every run monospace → a code paragraph
        const texts = content.filter((n) => n.type === 'text');
        if (texts.length && texts.every((n) => (n.marks || []).some((m) => m.type === 'code')) && texts.map((n) => n.text).join('').trim().length > 3 && !ctx.inCell) {
          emitParagraphLike(seg, 'code');
          return;
        }
        converted.paragraphs += 1;
        pushBlock({ type: 'paragraph', content });
      };

      // close any open code/quote run when a different block arrives
      const closeOpen = () => { const last = out[out.length - 1]; if (last && last._open && info.cls.kind !== 'code' && info.cls.kind !== 'quote') last._open = false; };

      const isListPara = info.numId != null && info.cls.kind !== 'heading' && info.cls.kind !== 'title' && !ctx.inNote;
      const isTask = !!checkbox || (!!glyphTask && !isListPara);
      if ((isListPara || isTask) && !blockMaths.length) {
        closeOpen(); settlePendingCaption();
        let kind = 'bullet';
        let start = null;
        let level = 0;
        if (isTask) {
          kind = 'task';
          if (glyphTask && !checkbox) { const first = inline.find((n) => n.type === 'text'); if (first) first.text = first.text.replace(/^\s*[☐☑☒✓✔]\s*/, ''); }
          level = isListPara ? info.ilvl : Math.min(8, Math.floor(info.left / 720));
        } else {
          const lvl = levelOf(numbering, info.numId, info.ilvl);
          level = info.ilvl;
          if (lvl && lvl.fmt !== 'bullet' && lvl.fmt !== 'none') {
            kind = 'ordered';
            const key = `${info.numId}:${info.ilvl}`;
            const count = listCounters.get(key) || 0;
            const prev = listRun[listRun.length - 1];
            const continuing = prev && prev.numId === info.numId;
            if (!continuing) {
              // a fresh list at this level: Word restarts sub-levels, and a
              // list resumed after an interruption continues its count
              for (const k of [...listCounters.keys()]) { if (k.startsWith(`${info.numId}:`) && int(k.split(':')[1], 0) > info.ilvl) listCounters.delete(k); }
              const base = lvl.startOverride != null ? lvl.startOverride : lvl.start;
              start = count ? base + count : base;
            }
            listCounters.set(key, count + 1);
          } else if (lvl && lvl.fmt === 'none') { kind = 'bullet'; approximated.add('unmarked list levels (as bullets)'); }
        }
        const checked = checkbox ? checkbox.checked : (glyphTask ? /[☑☒✓✔]/.test(glyphTask[0]) : false);
        const blocks = [];
        const content = cleanInline(segments[0]);
        blocks.push({ type: 'paragraph', content: content.length ? content : [] });
        for (const im of images) blocks.push(imageBlock(im, null));
        for (const b of otherAfter) blocks.push(b);
        listRun.push({ level, kind, start, checked, blocks, numId: info.numId });
        // a continuation paragraph (no numPr, indented, ListParagraph) joins the item
        continue;
      }
      // a plain ListParagraph right after a list item continues that item
      if (listRun.length && info.numId == null && info.cls.kind === 'body' && (info.left >= 360 || (info.styleId && /listparagraph/.test(String(styles.get(info.styleId) ? styles.get(info.styleId).key : info.styleId).toLowerCase()))) && !blank) {
        const content = cleanInline(segments[0]);
        if (content.length) listRun[listRun.length - 1].blocks.push({ type: 'paragraph', content });
        for (const im of images) listRun[listRun.length - 1].blocks.push(imageBlock(im, null));
        continue;
      }
      flushLists();
      closeOpen();
      // display equations: the paragraph is the equation (a trailing "(n)" is Word's number)
      if (blockMaths.length && (blank || /^\s*\(\s*[\dA-Za-z.]+\s*\)\s*$/.test(textOnly))) {
        settlePendingCaption();
        for (const bm of blockMaths) {
          let label = ownLbl && ownLbl.kind === 'eq' ? ownLbl.label : null;
          if (!label && bms.length) label = labelFor('eq');
          if (label) for (const b of bms) bookmarkTargets.set(b, `eq:${label}`);
          out.push({ type: 'blockMath', attrs: { latex: bm.latex, label: label || null } });
        }
        continue;
      }
      // a paragraph that is only an image (or images): figure blocks
      if (blank && images.length) {
        for (const im of images) {
          const lbl = ownLbl && ownLbl.kind === 'fig' ? ownLbl.label : null;
          const fig = imageBlock(im, lbl);
          if (pendingCaption && (pendingCaption.kind === 'fig' || pendingCaption.kind == null)) {
            const pc = pendingCaption; pendingCaption = null;
            const l2 = pc.label || lbl || labelFor('fig');
            out.push({ type: 'docFigure', attrs: { src: im.src, caption: pc.text, title: '', label: l2, placement: null, span: null, width: im.width, height: null, tint: null, fade: null, captionPos: null } });
            for (const b of pc.bookmarks) bookmarkTargets.set(b, `fig:${l2}`);
          } else { settlePendingCaption(); out.push(fig); }
          if (bms.length && fig.type === 'docFigure') for (const b of bms) bookmarkTargets.set(b, `fig:${fig.attrs.label}`);
        }
        for (const b of otherAfter) out.push(b);
        continue;
      }
      settlePendingCaption();
      segments.forEach((seg, si) => {
        if (si) { closeOpen(); out.push({ type: 'pageBreak' }); }
        if (!isBlank(seg)) emitParagraphLike(seg);
      });
      for (const bm of blockMaths) out.push({ type: 'blockMath', attrs: { latex: bm.latex, label: null } });
      if (images.length) { approximated.add('images inside text (placed after the paragraph)'); for (const im of images) out.push(imageBlock(im, null)); }
      for (const b of otherAfter) out.push(b);
      if (sectionBreak && !ctx.inCell) { out.push({ type: 'pageBreak' }); approximated.add('section breaks (as page breaks)'); }
    }
    flushLists();
    settlePendingCaption();
    for (const b of out) delete b._open;
    return out;
  };

  const imageBlock = (im, label) => {
    if (label) return { type: 'docFigure', attrs: { src: im.src, caption: '', title: '', label, placement: null, span: null, width: im.width, height: null, tint: null, fade: null, captionPos: null } };
    return { type: 'image', attrs: { src: im.src, alt: im.alt || null, title: null, ...(im.width ? { width: im.width } : {}) } };
  };

  const tocSeen = { enabled: false, depth: 3 };
  // Does Heading 1 carry a numbering ladder? Decided before the walk, because
  // the cross-reference pass needs it (and the frontmatter records it below).
  const h1Style = byName.get('heading1');
  let numberedHeadings = null;
  if (h1Style && h1Style.pPr.numId != null && String(h1Style.pPr.numId) !== '0') {
    const lvl0 = levelOf(numbering, String(h1Style.pPr.numId), 0);
    if (lvl0 && lvl0.fmt !== 'bullet' && lvl0.fmt !== 'none') numberedHeadings = [NUMFMT_SCHEME[lvl0.fmt] || 'arabic'];
  }
  const content = blocksOf(body, {});

  // ---- cross-references: bookmarks → the labels their targets received
  // A `@sec:` reference only resolves when the headings carry numbers; with
  // unnumbered headings the typeset pass refuses outright ("cannot reference
  // heading without numbering") and an export writes the raw anchor as text.
  // Word's own REF field cached the heading's TEXT, so that is what stands in.
  const headingsNumbered = !!(numberedHeadings && numberedHeadings.length);
  for (const pc of pendingCrossRefs) {
    let target = bookmarkTargets.get(pc.bookmark);
    if (target && target.startsWith('sec:') && !headingsNumbered) target = null;
    if (target) { pc.node.attrs.target = target; converted.crossRefs += 1; }
    else {
      // no labelled target: the cached text stands in
      pc.node.type = 'text';
      pc.node.text = pc.cached || '';
      delete pc.node.attrs;
      if (pc.marks && pc.marks.length) pc.node.marks = pc.marks.filter((m) => m.type !== 'link');
      if (!pc.plain) approximated.add('cross-references to unlabelled targets (frozen text)');
      else approximated.add('internal links (as text)');
    }
  }

  // footnote definitions live at the end of the editor document, so they join
  // BEFORE the comment flatten (same text the editor sees) and the marker sweep
  if (noteDefs.length) content.push(...noteDefs);

  // ---- comments: threads anchored by quote over the flattened document
  const threads = [];
  if (comments.size) {
    const flat = flattenForComments(content);
    const byId = new Map();
    const order = [];
    const seen = { start: new Map(), end: new Map(), ref: new Map() };
    for (const m of flat.markers) {
      if (m.kind === 'start' && !seen.start.has(m.id)) seen.start.set(m.id, m.at);
      if (m.kind === 'end') seen.end.set(m.id, m.at);
      if (m.kind === 'ref' && !seen.ref.has(m.id)) seen.ref.set(m.id, m.at);
    }
    for (const [id, c] of comments) {
      if (c.parentParaId) continue; // replies ride with their root
      let from = seen.start.get(id);
      let to = seen.end.get(id);
      const ref = seen.ref.get(id);
      if (from == null && to == null && ref == null) continue; // not referenced from the body
      if (from == null) from = Math.max(0, (to != null ? to : ref) - 24);
      if (to == null) to = ref != null ? ref : Math.min(flat.text.length, from + 24);
      if (to <= from) to = Math.min(flat.text.length, from + 1);
      const quote = flat.text.slice(from, to).slice(0, 200);
      const pre = flat.text.slice(Math.max(0, from - 32), from);
      const suf = flat.text.slice(to, to + 32);
      const replies = [...comments.values()].filter((r) => r.parentParaId && c.paraIds.includes(r.parentParaId));
      const messages = [c, ...replies].map((m) => ({ by: { id: uidOf(m.author), name: m.author }, text: m.text, ts: tsOf(m.date) }));
      const th = { quote, pre, suf, resolved: !!c.done, messages, at: from };
      byId.set(id, th); order.push(th);
    }
    order.sort((a, b) => a.at - b.at);
    for (const th of order) { delete th.at; threads.push(th); }
    converted.comments = threads.length;
    if (comments.size > threads.length + [...comments.values()].filter((c) => c.parentParaId).length) approximated.add('comments not anchored in the text');
  }
  stripMarkers(content);
  if (!content.length) content.push({ type: 'paragraph' });
  if (sawAlignment) approximated.add('paragraph alignment');

  // ---- frontmatter patch
  const frontmatter = {};
  if (lastSect) {
    if (pgSz) {
      let w = int(wattr(pgSz, 'w'), 0); let h = int(wattr(pgSz, 'h'), 0);
      const landscape = wattr(pgSz, 'orient') === 'landscape' || (w > h && w && h);
      if (landscape) { const t = w; w = h; h = t; approximated.add('landscape pages (portrait size kept)'); }
      let best = null; let bestD = Infinity;
      for (const [id, [pw, ph]] of Object.entries(PAGE_TWIPS)) { const d = Math.abs(pw - w) + Math.abs(ph - h); if (d < bestD) { bestD = d; best = id; } }
      if (best && bestD < 400) frontmatter['page.size'] = best;
    }
    if (pgMar) {
      const side = (n, dflt) => wattr(pgMar, n) != null ? twToCm(wattr(pgMar, n)) : dflt;
      if (wattr(pgMar, 'top') != null) frontmatter['page.margin.top'] = side('top');
      if (wattr(pgMar, 'bottom') != null) frontmatter['page.margin.bottom'] = side('bottom');
      if (wattr(pgMar, 'left') != null) frontmatter['page.margin.left'] = side('left');
      if (wattr(pgMar, 'right') != null) frontmatter['page.margin.right'] = side('right');
    }
    const cols = wchild(lastSect, 'cols');
    const ncol = cols ? int(wattr(cols, 'num'), 1) : 1;
    if (ncol > 1) { frontmatter['page.columns'] = ncol; if (wattr(cols, 'space')) frontmatter['page.columnGap'] = `${Math.round(int(wattr(cols, 'space'), 720) / 20)}pt`; }
    const pgNum = wchild(lastSect, 'pgNumType');
    if (pageField) {
      const fmt = pgNum && wattr(pgNum, 'fmt');
      frontmatter['page.numbering.main'] = NUMFMT_SCHEME[fmt] || 'arabic';
      const jc = pageField.jc === 'right' || pageField.jc === 'end' ? 'right' : pageField.jc === 'left' || pageField.jc === 'start' ? 'left' : 'center';
      frontmatter['page.numbering.align'] = pageField.edge === 'header' ? (jc === 'center' ? 'top-center' : 'top-outer') : `bottom-${jc}`;
      if (pgNum && wattr(pgNum, 'start')) frontmatter['page.numbering.start'] = int(wattr(pgNum, 'start'), 1);
    } else frontmatter['page.numbering.main'] = 'none';
    if (sectPrs.length > 1) approximated.add('multiple sections (the last section sets the page)');
  }
  if (tocSeen.enabled) { frontmatter['toc.enabled'] = true; frontmatter['toc.depth'] = Math.max(1, Math.min(6, tocSeen.depth)); }
  if (defaults.lang && /^[a-z]{2}(-[A-Za-z]{2,4})?$/.test(defaults.lang)) frontmatter['document.language'] = defaults.lang;
  Object.assign(frontmatter, stylePatch(styles, byName, defaults));
  // a Heading 1 style bound to a numbering ladder = numbered sections
  if (numberedHeadings) frontmatter['headings.numbering'] = numberedHeadings;
  if (sources.length) frontmatter.references = sources;

  // ---- name: the document's own title property, else the file name
  let name = null;
  const core = parts.xml('docProps/core.xml');
  if (core) {
    const t = core.getElementsByTagNameNS(DC_NS, 'title')[0];
    if (t && String(t.textContent || '').trim()) name = String(t.textContent).trim();
    void CP_NS;
  }
  if (!name && fileName) name = String(fileName).replace(/\.docx$/i, '');

  return {
    doc: { type: 'doc', content },
    frontmatter,
    comments: threads,
    name,
    report: { converted, approximated: [...approximated].sort(), dropped: [...dropped].sort(), warnings },
  };
}

/* ------------------------------------------------------- MathML tidy ---- */

/**
 * Word writes a multi-letter identifier as ONE run (`<m:t>inst</m:t>` with
 * `<m:sty m:val="p"/>`, i.e. upright), but omml2mathml explodes it into one
 * `<mi mathvariant="normal">` per CHARACTER — and the LaTeX writer then emits
 * them separately, so `m_inst` came out as `m_{i n s t}` and `log` as `l o g`
 * in italics. The upright marker is the semantics we need: adjacent
 * single-character `<mi>` elements that share it are ONE identifier, so they
 * are merged back before the LaTeX conversion. Digits split around a decimal
 * point (`2` `.` `5`) are rejoined the same way.
 *
 * Mutates and returns the node. Purely structural — nothing is guessed from
 * the letters themselves, so a variable never turns into a function name.
 */
export function mergeMathRuns(root) {
  if (!root || !root.childNodes) return root;
  const MI = 'mi';
  const upright = (el) => isEl(el) && ln(el) === MI
    && (el.getAttribute('mathvariant') === 'normal')
    && (el.textContent || '').length === 1
    && /[A-Za-z]/.test(el.textContent);
  const num = (el) => isEl(el) && ln(el) === 'mn' && /^\d+$/.test(el.textContent || '');
  const dot = (el) => isEl(el) && ln(el) === 'mo' && /^[.,]$/.test((el.textContent || '').trim());
  const walk = (parent) => {
    const kids2 = Array.from(parent.childNodes).filter(isEl);
    for (let i = 0; i < kids2.length; i++) {
      const el = kids2[i];
      if (upright(el)) {
        let j = i + 1;
        let text = el.textContent;
        while (j < kids2.length && upright(kids2[j])) { text += kids2[j].textContent; j += 1; }
        if (j > i + 1) {
          el.textContent = text;
          for (let k = i + 1; k < j; k++) parent.removeChild(kids2[k]);
          i = j - 1;
        }
      } else if (num(el) && dot(kids2[i + 1]) && num(kids2[i + 2])) {
        el.textContent = el.textContent + kids2[i + 1].textContent.trim() + kids2[i + 2].textContent;
        parent.removeChild(kids2[i + 1]);
        parent.removeChild(kids2[i + 2]);
        i += 2;
      }
      walk(el);
    }
  };
  walk(root);
  return root;
}

/* ------------------------------------------------- comment flattening --- */

const INLINE_ATOM_TEXT = (n) => {
  if (n.type === 'inlineMath') return '$' + ((n.attrs && n.attrs.latex) || '') + '$';
  if (n.type === 'citation') return '[@' + (((n.attrs && n.attrs.keys) || []).map((k) => k.key).join('; @')) + ']';
  if (n.type === 'crossRef') return '@' + ((n.attrs && n.attrs.target) || '');
  if (n.type === 'footnoteRef') return '[^]';
  return '';
};
const MARKER_TYPES = new Set(['_cstart', '_cend', '_cref', '_bookmark', '_seq', '_checkbox']);

/**
 * The same flattening comments.js uses to re-anchor a thread: text nodes,
 * atoms as their leaf text, a single space at every block boundary. Comment
 * markers record their offset in that text.
 */
function flattenForComments(blocks) {
  let text = '';
  const markers = [];
  const visit = (n) => {
    if (n.type === 'text') { text += n.text; return; }
    if (n.type === '_cstart') { markers.push({ kind: 'start', id: n.id, at: text.length }); return; }
    if (n.type === '_cend') { markers.push({ kind: 'end', id: n.id, at: text.length }); return; }
    if (n.type === '_cref') { markers.push({ kind: 'ref', id: n.id, at: text.length }); return; }
    if (MARKER_TYPES.has(n.type)) return;
    if (n.type === 'hardBreak') return;
    const atom = INLINE_ATOM_TEXT(n);
    if (atom || n.type === 'inlineMath' || n.type === 'citation' || n.type === 'crossRef' || n.type === 'footnoteRef') { text += atom; return; }
    // a block: one separating space, then its children
    if (text.length && text[text.length - 1] !== ' ') text += ' ';
    for (const c of n.content || []) visit(c);
  };
  for (const b of blocks) visit(b);
  return { text, markers };
}

/** Remove every transient marker from the finished tree. */
function stripMarkers(blocks) {
  const clean = (n) => {
    if (!n.content) return;
    n.content = n.content.filter((c) => !MARKER_TYPES.has(c.type));
    n.content.forEach(clean);
    if (!n.content.length && n.type !== 'paragraph' && n.type !== 'heading' && n.type !== 'codeBlock' && n.type !== 'footnoteDef') delete n.content;
    if (n.content && !n.content.length && (n.type === 'paragraph' || n.type === 'heading')) delete n.content;
  };
  blocks.forEach(clean);
}

/* ------------------------------------------------------- style patch ---- */

const STYLE_MAP = {
  normal: 'body', title: 'title', quote: 'blockquote', intensequote: 'blockquote',
  heading1: 'heading1', heading2: 'heading2', heading3: 'heading3',
  heading4: 'heading4', heading5: 'heading5', heading6: 'heading6', caption: 'caption',
};

/**
 * Word's NAMED STYLES → the flat `style.<element>.<prop>` keys, carrying only
 * what the .docx explicitly declares (absent = inherit).
 */
function stylePatch(styles, byName, defaults) {
  const patch = {};
  for (const [key, el] of Object.entries(STYLE_MAP)) {
    const st = byName.get(key);
    if (!st) continue;
    const put = (prop, v) => { if (v != null && v !== '') patch[`style.${el}.${prop}`] = v; };
    const r = st.rPr; const p = st.pPr;
    if (r.size) put('size', `${r.size}pt`);
    else if (el === 'body' && defaults.size) put('size', `${defaults.size}pt`);
    if (r.b === true) put('weight', 'bold');
    if (r.i === true) put('style', 'italic');
    if (r.color && r.color.toLowerCase() !== 'auto' && /^[0-9a-fA-F]{6}$/.test(r.color)) put('color', '#' + r.color.toLowerCase());
    const font = r.font || (el === 'body' ? defaults.font : null);
    if (font && !/^(major|minor)/i.test(font)) put('font', [font, /mono|courier|consolas/i.test(font) ? 'mono' : /arial|helvetica|calibri|verdana|segoe|roboto|sans/i.test(font) ? 'sans' : 'serif']);
    if (p.leading) put('leading', p.leading);
    if (p.jc === 'center') put('align', 'center');
    else if (p.jc === 'both') put('align', 'justify');
    else if (p.jc === 'end' || p.jc === 'right') put('align', 'right');
  }
  return patch;
}
