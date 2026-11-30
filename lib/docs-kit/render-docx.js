/**
 * renderDocx — the third renderer over the declarative vocabulary
 * (document-format-schema.md, D6): package skeleton + styles.xml generated
 * from the flat style table (with w:basedOn deltas per the schema's BASED_ON
 * constant) + sectPr geometry + title block + the document body.
 *
 * The body carries headings, paragraphs and runs, REAL numbered/bulleted
 * lists (numbering.xml, nested three deep), tables (borders, repeating header
 * row, column widths, colspan), IMAGES and figures with numbered captions,
 * hyperlinks, footnotes, blockquotes and code. Bytes for images arrive from
 * the caller as `images` (docx-media.js prepares them in the browser: it
 * rasterizes SVG, which Word before 2016 cannot read, and measures every
 * source); this module stays pure so it runs under Node in the tests.
 *
 * What Word genuinely cannot hold is REPORTED, never silently lost:
 * `dropped` names node kinds no part of the format carries, `approximated`
 * names what survives in a lesser form (math as its LaTeX source, margin
 * notes in the flow, task boxes as glyphs).
 *
 * Zero imports beyond schema.js/typst.js (both zero-dep), and the ZIP is
 * written by hand with STORED entries — no library, node-testable, and the
 * XML stays readable inside the archive bytes.
 */
import {
  resolveFormat, shouldEmit, lengthToPt, STYLE_ELEMENTS, BASED_ON,
  declaredBlocks, extractFrontMatter, paraTexts, BUILTIN_BLOCKS,
  headingMarks, stripHeadingMarks, calloutView, calloutKindOf, calloutConfig, sectionEnd, numberingView, scopePrefix,
  sectionPolicyView,
} from './schema.js';
import { TEMPLATES, BUILTIN_KINDS, DOMAIN_ANCHOR_RE, countDomainAnchors, sectionLabels } from './typst.js';

/** The dotted keys this renderer reads (see latex.js CONSUMES for the role). */
export const CONSUMES = new Set([
  'page.size', 'page.margin.left', 'page.margin.right', 'page.margin.top', 'page.margin.bottom',
  'page.columns', 'page.columnGap',
  'page.numbering.main', 'page.numbering.align', 'page.numbering.start',
  'headings.numbering', 'headings.numberStart', 'headings.numberScope',
  'headings.numberSuffix', 'headings.numberSuffixes', 'headings.numberSeparator',
  'headings.breakBefore',
  'numbering.fig.word', 'numbering.tbl.word', 'numbering.lst.word', 'numbering.eq.word',
  // Registry domains (patent ships `claim`) are declared per document, so the
  // keys cannot be enumerated — ignoredBy() collapses numbering.<kind>.x to
  // numbering.*.x, which is what these four match.
  'numbering.*.word', 'numbering.*.block', 'numbering.*.refs', 'numbering.*.numberAt',
  'section.*.break', 'section.*.paragraphNumbers',
  'paraNumbers.enabled', 'paraNumbers.format', 'paraNumbers.pad',
  'titleBlock.layout', 'titleBlock.showAuthor', 'titleBlock.authorJoiner', 'titleBlock.breakAfter',
  'abstract.layout', 'abstract.label',
  'keywords.layout', 'keywords.label', 'keywords.separator', 'keywords.joiner',
  'toc.enabled', 'toc.title', 'toc.depth',
  'cite.style', 'cite.include',
  'slot.runningHead', 'document.language',
  'fragment.docx.stylesXml',
]);

/* ------------------------------------------------------------------ zip --- */

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const enc = new TextEncoder();

/** files: [{ name, text }] → a STORED (uncompressed) zip as Uint8Array. */
function zipStored(files) {
  const chunks = [];
  const central = [];
  let offset = 0;
  const u16 = (v) => [v & 255, (v >> 8) & 255];
  const u32 = (v) => [v & 255, (v >> 8) & 255, (v >> 16) & 255, (v >>> 24) & 255];
  for (const f of files) {
    const name = enc.encode(f.name);
    const data = typeof f.text === 'string' ? enc.encode(f.text) : f.text;
    const crc = crc32(data);
    const local = new Uint8Array([
      0x50, 0x4b, 0x03, 0x04, ...u16(20), ...u16(0), ...u16(0), ...u16(0), ...u16(0),
      ...u32(crc), ...u32(data.length), ...u32(data.length), ...u16(name.length), ...u16(0),
    ]);
    chunks.push(local, name, data);
    central.push({ name, data, crc, offset });
    offset += local.length + name.length + data.length;
  }
  const cdStart = offset;
  for (const c of central) {
    const hdr = new Uint8Array([
      0x50, 0x4b, 0x01, 0x02, ...u16(20), ...u16(20), ...u16(0), ...u16(0), ...u16(0), ...u16(0),
      ...u32(c.crc), ...u32(c.data.length), ...u32(c.data.length), ...u16(c.name.length),
      ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(c.offset),
    ]);
    chunks.push(hdr, c.name);
    offset += hdr.length + c.name.length;
  }
  const end = new Uint8Array([
    0x50, 0x4b, 0x05, 0x06, ...u16(0), ...u16(0), ...u16(central.length), ...u16(central.length),
    ...u32(offset - cdStart), ...u32(cdStart), ...u16(0),
  ]);
  chunks.push(end);
  const out = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
  let at = 0;
  for (const c of chunks) { out.set(c, at); at += c.length; }
  return out;
}

/* ----------------------------------------------------------------- ooxml -- */

/**
 * XML 1.0 forbids every C0 control except tab, newline and carriage return —
 * and a document that carries one is REJECTED by a strict parser (Word shows
 * the repair dialog). They reach us from the storage layer: the markdown
 * table serializer encodes a paragraph break inside a cell as U+001F, which
 * survives the round trip as a literal character. `cellBlocksXml` turns that
 * one back into a real paragraph break; anything else that slipped through is
 * dropped here rather than written into the package.
 */
const CELL_PARA_SEP = '\u001f';
const stripInvalidXml = (s) => String(s)
  // C0 controls except \t \n \r, plus the two non-characters and DEL
  // eslint-disable-next-line no-control-regex
  .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\ufffe\uffff]/g, '')
  // lone surrogates (a valid pair is left alone)
  .replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, '');
const xesc = (s) => stripInvalidXml(String(s || '')).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const twips = (len, fallback) => {
  const pt = lengthToPt(len);
  return Math.round((pt != null ? pt : fallback) * 20);
};
const halfPts = (len, basePt) => {
  const pt = lengthToPt(len);
  if (pt != null) return Math.round(pt * 2);
  // em size resolves against the base (style.body.size), per the schema's
  // em-on-size rule
  const m = /^(-?\d+(?:\.\d+)?)em$/.exec(String(len || ''));
  return m ? Math.round(parseFloat(m[1]) * basePt * 2) : Math.round(basePt * 2);
};

const PAGE_TWIPS = {
  a3: [16838, 23811], a4: [11906, 16838], 'us-letter': [12240, 15840], 'us-legal': [12240, 20160],
  a5: [8391, 11906], a6: [5953, 8391], b5: [9978, 14170],
  'us-tabloid': [15840, 24480], 'us-executive': [10440, 15120],
};

const STYLE_ID = (el) => (el === 'body' ? 'Normal' : el.replace(/^heading(\d)$/, 'Heading$1'));

/** page.numbering.* → Word's own numbering formats. */
const T_DOCX_NUMFMT = {
  arabic: 'decimal', 'roman-lower': 'lowerRoman', 'roman-upper': 'upperRoman',
  'alpha-lower': 'lowerLetter', 'alpha-upper': 'upperLetter',
};
/** Which break vocabulary values actually break a page. */
const BREAK_TW = { page: 1, 'page-weak': 1, 'odd-page': 1 };
const pageBreak = () => '<w:p><w:r><w:br w:type="page"/></w:r></w:p>';

/* --------------------------------------------------------------- media --- */

const EMU_PER_PX = 9525; // 96dpi
const EMU_PER_TWIP = 635;
const MIME_BY_EXT = { png: 'image/png', jpeg: 'image/jpeg', jpg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' };

/** Display size in EMU: the source's own pixels, a `width` attr (percent or
 *  absolute length) when the author set one, capped at the text column so a
 *  wide screenshot never runs into the margin. */
function pictureExtent(img, widthAttr, textWidthEmu) {
  const natW = Math.max(1, img.w || 600);
  const natH = Math.max(1, img.h || 400);
  let cx = natW * EMU_PER_PX;
  const pct = /^(\d+(?:\.\d+)?)%$/.exec(String(widthAttr || ''));
  if (pct) cx = textWidthEmu * (parseFloat(pct[1]) / 100);
  else {
    const pt = lengthToPt(widthAttr);
    if (pt != null) cx = pt * 12700;
  }
  if (cx > textWidthEmu) cx = textWidthEmu;
  return { cx: Math.round(cx), cy: Math.round(cx * (natH / natW)) };
}

/**
 * An SVG's intrinsic size, from its width/height attributes or its viewBox.
 * Lives here (pure) so the browser-side media step and the tests share one
 * rule: a vector with no usable size renders at zero pixels on a canvas, and
 * that is how every figure quietly vanished from the Word export.
 */
export function svgIntrinsicSize(svgText, fallback = { w: 800, h: 600 }) {
  const s = String(svgText || '').slice(0, 4000);
  const num = (v) => {
    const m = /^\s*(-?\d+(?:\.\d+)?)/.exec(String(v || ''));
    return m ? parseFloat(m[1]) : null;
  };
  const attr = (name) => {
    const m = new RegExp(`<svg[^>]*\\s${name}\\s*=\\s*["']([^"']+)["']`, 'i').exec(s);
    return m ? m[1] : null;
  };
  const w = num(attr('width'));
  const h = num(attr('height'));
  if (w && h) return { w, h };
  const vb = attr('viewBox');
  if (vb) {
    const p = vb.trim().split(/[\s,]+/).map(Number);
    if (p.length === 4 && p[2] > 0 && p[3] > 0) return { w: p[2], h: p[3] };
  }
  if (w) return { w, h: Math.round(w * (fallback.h / fallback.w)) };
  return { ...fallback };
}

/** One inline picture run. `rid` is the image relationship, `n` a unique id. */
function pictureRun(rid, n, cx, cy, name, alt) {
  const descr = alt ? ` descr="${xesc(alt)}"` : '';
  return `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0">`
    + `<wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${n}" name="${xesc(name)}"${descr}/>`
    + '<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">'
    + '<a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">'
    + '<pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">'
    + `<pic:nvPicPr><pic:cNvPr id="${n}" name="${xesc(name)}"/><pic:cNvPicPr/></pic:nvPicPr>`
    + `<pic:blipFill><a:blip r:embed="${rid}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>`
    + `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm>`
    + '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>'
    + '</pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>';
}

/* ---------------------------------------------------------------- math --- */

const GREEK = {
  alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ε', varepsilon: 'ε', zeta: 'ζ', eta: 'η',
  theta: 'θ', iota: 'ι', kappa: 'κ', lambda: 'λ', mu: 'μ', nu: 'ν', xi: 'ξ', pi: 'π', rho: 'ρ',
  sigma: 'σ', tau: 'τ', upsilon: 'υ', phi: 'φ', varphi: 'φ', chi: 'χ', psi: 'ψ', omega: 'ω',
  Gamma: 'Γ', Delta: 'Δ', Theta: 'Θ', Lambda: 'Λ', Xi: 'Ξ', Pi: 'Π', Sigma: 'Σ', Phi: 'Φ', Psi: 'Ψ', Omega: 'Ω',
};
const MATH_SYM = {
  cdot: '·', times: '×', div: '÷', pm: '±', mp: '∓', le: '≤', leq: '≤', ge: '≥', geq: '≥',
  neq: '≠', ne: '≠', approx: '≈', equiv: '≡', sim: '∼', propto: '∝', in: '∈', notin: '∉',
  subset: '⊂', subseteq: '⊆', supset: '⊃', cup: '∪', cap: '∩', emptyset: '∅', infty: '∞',
  partial: '∂', nabla: '∇', forall: '∀', exists: '∃', neg: '¬', land: '∧', lor: '∨',
  rightarrow: '→', to: '→', leftarrow: '←', Rightarrow: '⇒', Leftrightarrow: '⇔', mapsto: '↦',
  ldots: '…', dots: '…', cdots: '⋯', prime: '′', deg: '°', angle: '∠', perp: '⊥', parallel: '∥',
  star: '⋆', ast: '∗', bullet: '∙', circ: '∘', oplus: '⊕', otimes: '⊗', odot: '⊙',
  simeq: '≃', cong: '≅', ll: '≪', gg: '≫', subsetneq: '⊊', supseteq: '⊇', setminus: '∖',
  leftrightarrow: '↔', Leftarrow: '⇐', uparrow: '↑', downarrow: '↓', longrightarrow: '⟶',
  int: '∫', oint: '∮', sum: '∑', prod: '∏', surd: '√', vdots: '⋮', ddots: '⋱',
  aleph: 'ℵ', hbar: 'ℏ', ell: 'ℓ', Re: 'ℜ', Im: 'ℑ', wp: '℘', top: '⊤', bot: '⊥',
  varsigma: 'ς', vartheta: 'ϑ', varrho: 'ϱ', varpi: 'ϖ', digamma: 'ϝ', Upsilon: 'ϒ',
};
/** LaTeX accent → the combining/spacing char Word puts in `m:acc`. */
const ACCENT = {
  hat: '\u0302', widehat: '\u0302', tilde: '\u0303', widetilde: '\u0303', vec: '\u20d7',
  dot: '\u0307', ddot: '\u0308', acute: '\u0301', grave: '\u0300', check: '\u030c', breve: '\u0306', mathring: '\u030a',
};
/** Matrix environments and the delimiters they draw. */
const MATRIX_DELIM = {
  bmatrix: ['[', ']'], Bmatrix: ['{', '}'], pmatrix: ['(', ')'], vmatrix: ['|', '|'],
  Vmatrix: ['\u2016', '\u2016'], matrix: null, array: null, cases: ['{', ''], smallmatrix: null,
};
/** Commands whose argument is typeset UPRIGHT. */
const UPRIGHT_CMD = new Set(['text', 'textrm', 'textnormal', 'mathrm', 'operatorname', 'mathbf', 'mathsf', 'mathtt', 'textbf', 'textsf', 'texttt']);
const NARY = { sum: '∑', prod: '∏', coprod: '∐', int: '∫', iint: '∬', iiint: '∭', oint: '∮', bigcup: '⋃', bigcap: '⋂' };
const UPRIGHT = new Set(['sin', 'cos', 'tan', 'log', 'ln', 'exp', 'lim', 'max', 'min', 'det', 'gcd', 'sup', 'inf']);

const mr = (txt, upright) => `<m:r>${upright ? '<m:rPr><m:sty m:val="p"/></m:rPr>' : ''}`
  + `<m:t xml:space="preserve">${xesc(txt)}</m:t></m:r>`;

/**
 * LaTeX → OMML, the subset a document actually writes: scripts, fractions,
 * roots, n-ary operators with limits, delimiters, Greek and the usual symbol
 * set. Anything outside it degrades to literal text and SAYS so — Word's
 * equation editor speaks OMML, so keeping the LaTeX source was never an
 * equation, just a sentence that looks like one.
 * @returns {{ omml: string, complete: boolean }}
 */
export function latexToOmml(latex) {
  const src = String(latex || '');
  const toks = src.match(/\\[a-zA-Z]+|\\.|[{}^_]|\s+|[^\s\\{}^_]/g) || [];
  let complete = true;
  let i = 0;

  const parseSeq = (stopAtBrace) => {
    const out = [];
    while (i < toks.length) {
      if (toks[i] === '}') { if (stopAtBrace) { i += 1; return out; } i += 1; continue; }
      if (/^\s+$/.test(toks[i])) { i += 1; continue; }
      if (toks[i] === '\\right') { return out; }
      const atom = parseAtom();
      if (atom == null) continue;
      out.push(withScripts(atom));
    }
    return out;
  };
  const withScripts = (base) => {
    let sub = null;
    let sup = null;
    while (i < toks.length && (toks[i] === '^' || toks[i] === '_')) {
      const which = toks[i];
      i += 1;
      const s = parseAtom();
      if (which === '^') sup = s; else sub = s;
    }
    if (sub && sup) return `<m:sSubSup><m:e>${base}</m:e><m:sub>${sub}</m:sub><m:sup>${sup}</m:sup></m:sSubSup>`;
    if (sup) return `<m:sSup><m:e>${base}</m:e><m:sup>${sup}</m:sup></m:sSup>`;
    if (sub) return `<m:sSub><m:e>${base}</m:e><m:sub>${sub}</m:sub></m:sSub>`;
    return base;
  };
  /** Consume a `{name}` right after \\begin / \\end and return the name. */
  const envName = () => {
    if (toks[i] !== '{') return '';
    i += 1;
    let name = '';
    while (i < toks.length && toks[i] !== '}') { name += toks[i]; i += 1; }
    if (toks[i] === '}') i += 1;
    return name.trim();
  };
  const parseAtom = () => {
    const tok = toks[i];
    if (tok === undefined) return null;
    if (tok === '{') { i += 1; return parseSeq(true).join(''); }
    if (/^\s+$/.test(tok)) { i += 1; return null; }
    if (tok[0] !== '\\') { i += 1; return mr(tok); }
    const cmd = tok.slice(1);
    i += 1;
    if (cmd === 'frac' || cmd === 'dfrac' || cmd === 'tfrac') {
      const num = parseAtom() || '';
      const den = parseAtom() || '';
      return `<m:f><m:fPr><m:type m:val="bar"/></m:fPr><m:num>${num}</m:num><m:den>${den}</m:den></m:f>`;
    }
    if (cmd === 'sqrt') {
      const body = parseAtom() || '';
      return `<m:rad><m:radPr><m:degHide m:val="1"/></m:radPr><m:deg/><m:e>${body}</m:e></m:rad>`;
    }
    if (UPRIGHT_CMD.has(cmd)) {
      const body = parseAtom() || '';
      return body.replace(/<m:r>/g, '<m:r><m:rPr><m:sty m:val="p"/></m:rPr>').replace(/<m:rPr><m:sty m:val="p"\/><\/m:rPr><m:rPr>/g, '<m:rPr>');
    }
    // an italic/script alphabet has no OMML style of its own worth the risk of
    // getting wrong — the LETTERS are what carries the meaning, so unwrap
    if (cmd === 'mathit' || cmd === 'mathcal' || cmd === 'mathbb' || cmd === 'mathfrak' || cmd === 'boldsymbol' || cmd === 'bm') {
      return parseAtom() || '';
    }
    // accents: Word has a first-class element for them, so `\hat{m}` stops
    // being the literal text "\hatm"
    if (ACCENT[cmd]) {
      const body = parseAtom() || '';
      return `<m:acc><m:accPr><m:chr m:val="${xesc(ACCENT[cmd])}"/></m:accPr><m:e>${body}</m:e></m:acc>`;
    }
    if (cmd === 'overset' || cmd === 'underset') {
      const mark = parseAtom() || '';
      const body = parseAtom() || '';
      const tag = cmd === 'overset' ? 'limUpp' : 'limLow';
      const slot = cmd === 'overset' ? 'lim' : 'lim';
      return `<m:${tag}><m:e>${body}</m:e><m:${slot}>${mark}</m:${slot}></m:${tag}>`;
    }
    if (cmd === 'overline' || cmd === 'bar') {
      const body = parseAtom() || '';
      return `<m:bar><m:barPr><m:pos m:val="top"/></m:barPr><m:e>${body}</m:e></m:bar>`;
    }
    if (cmd === 'underline') {
      const body = parseAtom() || '';
      return `<m:bar><m:barPr><m:pos m:val="bot"/></m:barPr><m:e>${body}</m:e></m:bar>`;
    }
    // \begin{bmatrix} … \end{bmatrix} — rows split on \\, cells on &
    if (cmd === 'begin') {
      const env = envName();
      const rows = [[[]]];
      const push = (atom) => { if (atom != null) rows[rows.length - 1][rows[rows.length - 1].length - 1].push(atom); };
      let guard = 0;
      while (i < toks.length && guard++ < 20000) {
        const t2 = toks[i];
        if (t2 === '\\end') { i += 1; envName(); break; }
        if (t2 === '\\\\' || t2 === '\\cr') { i += 1; rows.push([[]]); continue; }
        if (t2 === '&') { i += 1; rows[rows.length - 1].push([]); continue; }
        if (/^\s+$/.test(t2)) { i += 1; continue; }
        const atom = parseAtom();
        if (atom == null) continue;
        push(withScripts(atom));
      }
      const cells = rows.map((row) => row.map((cell) => cell.join('')));
      const cols = Math.max(1, ...cells.map((row2) => row2.length));
      const mcJc = `<m:mcs><m:mc><m:mcPr><m:count m:val="${cols}"/><m:mcJc m:val="center"/></m:mcPr></m:mc></m:mcs>`;
      const body = cells.map((row) => `<m:mr>${row.map((c) => `<m:e>${c}</m:e>`).join('')}</m:mr>`).join('');
      const m2 = `<m:m><m:mPr>${mcJc}</m:mPr>${body}</m:m>`;
      const delim = MATRIX_DELIM[env];
      if (!delim) return m2;
      return `<m:d><m:dPr><m:begChr m:val="${xesc(delim[0])}"/><m:endChr m:val="${xesc(delim[1])}"/></m:dPr><m:e>${m2}</m:e></m:d>`;
    }
    if (cmd === 'end') { envName(); return null; }
    if (NARY[cmd]) {
      let sub = null;
      let sup = null;
      while (i < toks.length && (toks[i] === '^' || toks[i] === '_')) {
        const which = toks[i];
        i += 1;
        const s = parseAtom();
        if (which === '^') sup = s; else sub = s;
      }
      const body = parseSeq(false).join('');
      return `<m:nary><m:naryPr><m:chr m:val="${NARY[cmd]}"/><m:limLoc m:val="undOvr"/>`
        + `${sub ? '' : '<m:subHide m:val="1"/>'}${sup ? '' : '<m:supHide m:val="1"/>'}</m:naryPr>`
        + `<m:sub>${sub || ''}</m:sub><m:sup>${sup || ''}</m:sup><m:e>${body}</m:e></m:nary>`;
    }
    if (cmd === 'left') {
      const open = toks[i] && toks[i] !== '.' ? String(toks[i]).replace(/^\\/, '') : '';
      i += 1;
      const inner = parseSeq(false).join('');
      if (toks[i] === '\\right') { i += 1; i += 1; } // consume \right and its delimiter
      return `<m:d><m:dPr><m:begChr m:val="${xesc(open || '(')}"/></m:dPr><m:e>${inner}</m:e></m:d>`;
    }
    if (GREEK[cmd]) return mr(GREEK[cmd]);
    if (MATH_SYM[cmd]) return mr(MATH_SYM[cmd]);
    if (UPRIGHT.has(cmd)) return mr(cmd, true);
    if (cmd === ',' || cmd === ';' || cmd === ' ' || cmd === 'quad' || cmd === 'qquad') return mr(' ');
    if (/^[{}%$&#_]$/.test(cmd)) return mr(cmd);
    complete = false; // an unsupported command: the rest still converts
    return mr(tok);
  };

  const body = parseSeq(false).join('');
  return { omml: body, complete };
}

/** Equation content for a paragraph: OMML when it converts, else the source. */
function mathRuns(latex, approximated, inline) {
  const { omml, complete } = latexToOmml(latex);
  if (omml) {
    if (!complete) approximated.add('parts of an equation (as text)');
    return inline ? `<m:oMath>${omml}</m:oMath>` : `<m:oMath>${omml}</m:oMath>`;
  }
  approximated.add('math (as LaTeX source)');
  return `<w:r><w:rPr><w:i/></w:rPr><w:t xml:space="preserve">${xesc(latex)}</w:t></w:r>`;
}

/** Default supplement per kind (a template's numbering.<kind>.word wins). */
const CAP_WORD = { fig: 'Figure', tbl: 'Table', lst: 'Listing', eq: 'Eq.', sec: 'Section' };

/* --------------------------------------------------- references + cites --- */

/**
 * ONE pass over the body before anything is written: what number every
 * labelled figure / table / listing / equation will carry, and the order
 * citations first appear. A cross-reference that sits BEFORE its target (and
 * a numeric citation style) cannot be resolved while walking, which is why
 * `@fig:flow` used to survive into the file as literal text.
 */
export function scanReferences(blocks, r) {
  const numbers = new Map(); // 'fig:flow' → 1 (or '1-2' when chapter scoped)
  const citeOrder = [];
  const counts = { fig: 0, tbl: 0, lst: 0, eq: 0 };
  // Chapter-scoped counters ("Figure 1-2"): Word numbers captions as computed
  // TEXT here, so the scope rule is applied in this one pass and the export
  // agrees with the typeset page instead of restarting the argument.
  const domains = r ? numberingView(r) : {};
  const secStack = [];
  // levels are REBASED on the shallowest heading, as the typeset walker does:
  // a book whose chapters are `##` still counts chapters at depth 1
  let headMin = 0;
  for (const b of blocks || []) {
    if (b && b.type === 'heading') {
      const l = (b.attrs && b.attrs.level) || 1;
      headMin = headMin ? Math.min(headMin, l) : l;
    }
  }
  headMin = headMin || 1;
  const scopeOf = (kind) => ((domains[kind] && domains[kind].scope) || 'document');
  const bump = (kind, label) => {
    counts[kind] += 1;
    const scope = scopeOf(kind);
    let no = counts[kind];
    if (scope !== 'document') {
      const prefix = scopePrefix(secStack, scope, r || {});
      if (prefix) {
        const d = domains[kind] || {};
        no = prefix + (d.scopeSeparator != null ? String(d.scopeSeparator) : '-') + counts[kind];
      }
    }
    if (label) numbers.set(`${kind}:${label}`, no);
  };
  const onHeading = (node) => {
    const schemes = (r && r['headings.numbering']) || [];
    if (!schemes.length) return;
    const marks = headingMarks((node.content || []).map((c) => c.text || '').join(''));
    if (marks.unnumbered) return; // {-} owns no chapter
    const lvl = Math.max(1, ((node.attrs && node.attrs.level) || 1) - headMin + 1);
    while (secStack.length < lvl) secStack.push(0);
    secStack.length = lvl;
    secStack[lvl - 1] = (secStack[lvl - 1] || 0) + 1;
    for (const kind of ['fig', 'tbl', 'lst', 'eq']) {
      const scope = scopeOf(kind);
      if (scope !== 'document' && (scope === 'section' ? 2 : 1) === lvl) {
        const d = domains[kind] || {};
        counts[kind] = (typeof d.start === 'number' ? Math.round(d.start) : 1) - 1;
      }
    }
  };
  const inlines = (nodes) => {
    for (const n of nodes || []) {
      if (n.type === 'citation') {
        for (const k of (n.attrs && n.attrs.keys) || []) {
          if (k && k.key && !citeOrder.includes(k.key)) citeOrder.push(k.key);
        }
      }
      if (n.content) inlines(n.content);
    }
  };
  const list = blocks || [];
  for (let i = 0; i < list.length; i++) {
    const n = list[i];
    const a = n.attrs || {};
    const next = list[i + 1];
    if (n.type === 'heading') onHeading(n);
    else if (n.type === 'docFigure' || n.type === 'image') bump('fig', a.label);
    else if (n.type === 'table') bump('tbl', next && next.type === 'tableCaption' ? (next.attrs || {}).label : null);
    else if (n.type === 'codeBlock') bump('lst', next && next.type === 'codeCaption' ? (next.attrs || {}).label : null);
    else if (n.type === 'blockMath') bump('eq', a.label);
    inlines(n.content);
    for (const row of (n.type === 'table' && n.content) || []) {
      for (const cell of row.content || []) inlines(cell.content);
    }
  }
  return { numbers, citeOrder };
}

const BOOKMARK = (target) => '_Ref' + String(target).replace(/[^A-Za-z0-9]/g, '_');

/** Author list → "M. Shapiro, N. Preguiça" (numeric) / "Shapiro, M." (apa). */
function refAuthors(ref, style) {
  const list = Array.isArray(ref.author) ? ref.author : [];
  if (!list.length) return '';
  const initials = (given) => String(given || '').split(/\s+/).filter(Boolean).map((g) => g[0].toUpperCase() + '.').join(' ');
  if (style === 'apa') {
    const names = list.map((a) => `${a.family || ''}${a.given ? ', ' + initials(a.given) : ''}`);
    return names.length > 1 ? `${names.slice(0, -1).join(', ')}, & ${names[names.length - 1]}` : names[0];
  }
  const names = list.map((a) => `${initials(a.given)} ${a.family || ''}`.trim());
  return names.length > 1 ? `${names.slice(0, -1).join(', ')}, and ${names[names.length - 1]}` : names[0];
}

const refYear = (ref) => {
  const p = ref && ref.issued && ref.issued['date-parts'];
  return (Array.isArray(p) && Array.isArray(p[0]) && p[0][0]) || '';
};

/** In-text mark: "[1]" (numeric) or "(Shapiro et al., 2011)" (author-year). */
export function citationText(keys, refs, style, order) {
  const marks = (keys || []).map((k) => {
    const key = k && k.key ? k.key : k;
    const ref = (refs || []).find((x) => x && x.id === key);
    if (!ref) return String(key);
    if (style !== 'apa') {
      const n = (order || []).indexOf(key);
      return String(n >= 0 ? n + 1 : (refs || []).indexOf(ref) + 1);
    }
    const first = Array.isArray(ref.author) && ref.author[0] ? ref.author[0].family : '';
    const many = Array.isArray(ref.author) && ref.author.length > 2 ? ' et al.' : '';
    return `${first}${many}, ${refYear(ref)}`;
  });
  return style === 'apa' ? `(${marks.join('; ')})` : `[${marks.join('], [')}]`;
}

/** The reference list, in citation order (numeric) or alphabetical (apa). */
export function bibliographyEntries(refs, style, order) {
  const list = (refs || []).filter(Boolean);
  const sorted = style === 'apa'
    ? [...list].sort((a, b) => String(refAuthors(a, 'apa')).localeCompare(String(refAuthors(b, 'apa'))))
    : [...list].sort((a, b) => {
      const ia = (order || []).indexOf(a.id);
      const ib = (order || []).indexOf(b.id);
      return (ia < 0 ? 1e9 : ia) - (ib < 0 ? 1e9 : ib);
    });
  return sorted.map((ref, i) => {
    const authors = refAuthors(ref, style);
    const year = refYear(ref);
    const container = ref['container-title'] ? `${style === 'apa' ? '' : 'in '}${ref['container-title']}` : '';
    const parts = style === 'apa'
      ? [authors, year ? `(${year}).` : '', ref.title ? `${ref.title}.` : '', container ? `${container}.` : '']
      : [`[${i + 1}]`, authors ? `${authors},` : '', ref.title ? `"${ref.title},"` : '', container ? `${container},` : '', year ? `${year}.` : ''];
    return parts.filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
  });
}

/* ------------------------------------------------------------- fonts --- */

/**
 * Word carries its typefaces INSIDE the file (ECMA-376 §17.8.1): each face is
 * an "obfuscated font" — a normal TTF whose first 32 bytes are XORed, twice,
 * with the 16 bytes of the font key GUID read back to front. Without this the
 * .docx merely NAMES the template's fonts and every reader that lacks them
 * substitutes something else, which is exactly how a designed template
 * arrives looking like Times.
 */
export function obfuscateFont(bytes, guid) {
  const hex = String(guid).replace(/[{}-]/g, '');
  const key = [];
  for (let i = hex.length - 2; i >= 0; i -= 2) key.push(parseInt(hex.slice(i, i + 2), 16));
  const out = new Uint8Array(bytes);
  for (let i = 0; i < 32 && i < out.length; i++) out[i] ^= key[i % 16];
  return out;
}

/** A stable GUID per family, so the same document exports byte-identically. */
export function fontKeyFor(name) {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < String(name).length; i++) {
    h1 = ((h1 ^ String(name).charCodeAt(i)) * 16777619) >>> 0;
    h2 = ((h2 + String(name).charCodeAt(i) * 31) * 2654435761) >>> 0;
  }
  const hx = (n) => (n >>> 0).toString(16).padStart(8, '0').toUpperCase();
  const a = hx(h1);
  const b = hx(h2);
  const c = hx(h1 ^ h2);
  const d = hx((h1 + h2) >>> 0);
  return `{${a}-${b.slice(0, 4)}-${b.slice(4)}-${c.slice(0, 4)}-${c.slice(4)}${d}}`;
}

/* ----------------------------------------------------------- numbering --- */

const BULLET_CHARS = ['•', '◦', '▪', '•', '◦', '▪'];
const ORDERED_FMT = ['decimal', 'lowerLetter', 'lowerRoman', 'decimal', 'lowerLetter', 'lowerRoman'];
const LIST_DEPTH = BULLET_CHARS.length - 1;

/** Word's sixteen highlight names, so an editor colour lands on the nearest. */
const HIGHLIGHT_NAMES = {
  yellow: [255, 255, 0], green: [0, 255, 0], cyan: [0, 255, 255], magenta: [255, 0, 255], blue: [0, 0, 255],
  red: [255, 0, 0], darkBlue: [0, 0, 128], darkCyan: [0, 128, 128], darkGreen: [0, 128, 0], darkMagenta: [128, 0, 128],
  darkRed: [128, 0, 0], darkYellow: [128, 128, 0], darkGray: [128, 128, 128], lightGray: [192, 192, 192], black: [0, 0, 0],
};
export function wordHighlight(hex) {
  const m = /^#?([0-9a-fA-F]{6})$/.exec(String(hex || ''));
  if (!m) return 'yellow';
  const v = parseInt(m[1], 16);
  const rgb = [(v >> 16) & 255, (v >> 8) & 255, v & 255];
  let best = 'yellow'; let bd = Infinity;
  for (const [name, c] of Object.entries(HIGHLIGHT_NAMES)) {
    const d = (c[0] - rgb[0]) ** 2 + (c[1] - rgb[1]) ** 2 + (c[2] - rgb[2]) ** 2;
    if (d < bd) { bd = d; best = name; }
  }
  return best;
}

/** A font size from the editor's mark ('14pt' | '18px' | 1.2em → half-points). */
const sizeHalfPts = (v, basePt) => {
  const s = String(v || '').trim();
  const m = /^(\d+(?:\.\d+)?)(pt|px|em|rem)?$/.exec(s);
  if (!m) return null;
  const n = parseFloat(m[1]);
  const pt = m[2] === 'px' || !m[2] ? n * 0.75 : m[2] === 'em' || m[2] === 'rem' ? n * basePt : n;
  return Math.max(2, Math.round(pt * 2));
};

/** A w14 paragraph id: eight hex digits under 0x80000000, unique per package. */
const paraIdOf = (n) => (0x10000000 + n).toString(16).toUpperCase().padStart(8, '0');
const isoDate = (ts) => {
  const d = typeof ts === 'number' && Number.isFinite(ts) ? new Date(ts) : null;
  return d && !Number.isNaN(d.getTime()) ? d.toISOString().replace(/\.\d{3}Z$/, 'Z') : '2026-01-01T00:00:00Z';
};

/**
 * Comment threads → range markers in the document JSON. A thread is anchored
 * the way comments.js anchors it: an exact quote over the FLATTENED text
 * (text nodes, atoms as their leaf text, one space at each block boundary),
 * disambiguated by the pre/suf context. The winning range gets a
 * `_commentStart` / `_commentEnd` pseudo-node on each side (text nodes split
 * where needed) that runsOf turns into commentRangeStart/End. Returns the
 * ids that anchored; a thread whose quote is gone is reported, not invented.
 */
export function annotateComments(pmJson, threads) {
  const ATOM = (n) => {
    if (n.type === 'inlineMath') return '$' + ((n.attrs && n.attrs.latex) || '') + '$';
    if (n.type === 'citation') return '[@' + (((n.attrs && n.attrs.keys) || []).map((k) => k.key).join('; @')) + ']';
    if (n.type === 'crossRef') return '@' + ((n.attrs && n.attrs.target) || '');
    if (n.type === 'footnoteRef') return '[^]';
    return '';
  };
  const INLINE_ATOMS = new Set(['inlineMath', 'citation', 'crossRef', 'footnoteRef']);
  let text = '';
  const chars = []; // per char: { parent, index, offset } | { sep: true }
  const visit = (node, parent, index) => {
    if (node.type === 'text') {
      for (let i = 0; i < node.text.length; i++) chars.push({ parent, index, offset: i });
      text += node.text;
      return;
    }
    if (node.type === 'hardBreak') return;
    if (INLINE_ATOMS.has(node.type)) {
      const lt = ATOM(node);
      for (let i = 0; i < lt.length; i++) chars.push({ parent, index, offset: i, atom: true });
      text += lt;
      return;
    }
    if (text.length && text[text.length - 1] !== ' ') { text += ' '; chars.push({ sep: true }); }
    const content = node.content || [];
    for (let i = 0; i < content.length; i++) visit(content[i], content, i);
  };
  const top = pmJson.content || [];
  for (let i = 0; i < top.length; i++) visit(top[i], top, i);

  const anchored = [];
  const bounds = []; // { pos, kind, id }
  for (const t of threads || []) {
    if (!t || !t.quote) continue;
    const cands = [];
    let idx = text.indexOf(t.quote);
    while (idx !== -1 && cands.length < 50) { cands.push(idx); idx = text.indexOf(t.quote, idx + 1); }
    if (!cands.length) continue;
    const score = (i) => {
      let s = 0;
      if (t.pre) { const got = text.slice(Math.max(0, i - t.pre.length), i); s += got === t.pre ? 2 : (got.endsWith(t.pre.slice(-8)) ? 1 : 0); }
      if (t.suf) { const got = text.slice(i + t.quote.length, i + t.quote.length + t.suf.length); s += got === t.suf ? 2 : (got.startsWith(t.suf.slice(0, 8)) ? 1 : 0); }
      return s;
    };
    cands.sort((x, y) => score(y) - score(x));
    const from = cands[0];
    const to = from + t.quote.length;
    bounds.push({ pos: from, kind: 'start', id: t.id, order: 0 });
    bounds.push({ pos: to, kind: 'end', id: t.id, order: 1 });
    anchored.push(t.id);
  }
  // later positions first, so earlier (parent, index, offset) records stay valid;
  // at one position an END goes before a START
  bounds.sort((a, b) => (b.pos - a.pos) || (a.kind === 'end' ? -1 : 1));
  const locate = (pos, kind) => {
    let i = kind === 'end' ? pos - 1 : pos;
    if (kind === 'end') {
      while (i >= 0 && chars[i].sep) i -= 1;
      if (i < 0) return null;
      const c = chars[i];
      return { parent: c.parent, index: c.index, offset: c.atom ? 1 : c.offset + 1, atom: c.atom };
    }
    while (i < chars.length && chars[i].sep) i += 1;
    if (i >= chars.length) return null;
    const c = chars[i];
    return { parent: c.parent, index: c.index, offset: c.atom ? 0 : c.offset, atom: c.atom };
  };
  for (const b of bounds) {
    const loc = locate(b.pos, b.kind);
    if (!loc) continue;
    const marker = { type: b.kind === 'start' ? '_commentStart' : '_commentEnd', id: b.id };
    const node = loc.parent[loc.index];
    if (!node) continue;
    if (node.type !== 'text' || loc.atom) {
      loc.parent.splice(loc.offset > 0 ? loc.index + 1 : loc.index, 0, marker);
    } else if (loc.offset <= 0) {
      loc.parent.splice(loc.index, 0, marker);
    } else if (loc.offset >= node.text.length) {
      loc.parent.splice(loc.index + 1, 0, marker);
    } else {
      const head = { ...node, text: node.text.slice(0, loc.offset) };
      const tail = { ...node, text: node.text.slice(loc.offset) };
      loc.parent.splice(loc.index, 1, head, marker, tail);
    }
  }
  return anchored;
}

/** Two definitions — a bullet ladder and a decimal/letter/roman ladder — three
 *  levels each, which is the nesting the editor's lists can reach. */
/** Word's numFmt for one of our heading schemes. */
const T_NUMFMT = {
  arabic: 'decimal', 'upper-roman': 'upperRoman', 'lower-roman': 'lowerRoman',
  'upper-alpha': 'upperLetter', 'lower-alpha': 'lowerLetter',
};

/**
 * The heading ladder: a multilevel definition tied to the Heading styles, so
 * `headings.numbering` reaches Word instead of stopping at the typeset page.
 * Level text is cumulative ("%1.%2") for path scope, own-number only for
 * deepest scope (IEEE prints "A." under "II.").
 */
function headingNumbering(r) {
  const schemes = r['headings.numbering'] || [];
  if (!schemes.length) return '';
  const deepest = r['headings.numberScope'] === 'deepest';
  const sufs = r['headings.numberSuffixes'] || [];
  const lvls = [];
  for (let i = 0; i < 6; i++) {
    const scheme = schemes[Math.min(i, schemes.length - 1)];
    const fmt = T_NUMFMT[scheme] || 'decimal';
    const suf = sufs.length ? sufs[Math.min(i, sufs.length - 1)] : (r['headings.numberSuffix'] || '');
    const sep = r['headings.numberSeparator'] || '.';
    const text = deepest ? `%${i + 1}${suf}`
      : Array.from({ length: i + 1 }, (_, j) => `%${j + 1}`).join(sep) + suf;
    lvls.push(`<w:lvl w:ilvl="${i}"><w:start w:val="${i === 0 ? Math.max(1, Math.round(r['headings.numberStart'] ?? 1)) : 1}"/>`
      + `<w:numFmt w:val="${fmt}"/><w:lvlText w:val="${xesc(text)}"/><w:lvlJc w:val="left"/>`
      + `<w:pStyle w:val="Heading${i + 1}"/>`
      + `<w:pPr><w:ind w:left="0" w:firstLine="0"/></w:pPr></w:lvl>`);
  }
  return `<w:abstractNum w:abstractNumId="2"><w:multiLevelType w:val="multilevel"/>${lvls.join('')}</w:abstractNum>`;
}

/**
 * @param {any} r  the resolved format
 * @param {{ numId: number, start: number }[]} [lists]  one w:num per ordered
 *   list in the document — Word numbers by INSTANCE, so two lists sharing one
 *   num would read 1, 2, 3, 4 across both; each instance restarts (at its own
 *   `start`) through a startOverride
 */
function numberingXml(r, lists) {
  const lvl = (i, fmt, text, isBullet) => `<w:lvl w:ilvl="${i}">`
    + `<w:start w:val="1"/><w:numFmt w:val="${fmt}"/><w:lvlText w:val="${xesc(text)}"/><w:lvlJc w:val="left"/>`
    + `<w:pPr><w:ind w:left="${720 * (i + 1)}" w:hanging="360"/></w:pPr>`
    + (isBullet ? '' : '') + '</w:lvl>';
  const bullets = BULLET_CHARS.map((c, i) => lvl(i, 'bullet', c, true)).join('');
  const ordered = ORDERED_FMT.map((f, i) => lvl(i, f, `%${i + 1}.`, false)).join('');
  const heads = headingNumbering(r || {});
  const instances = (lists || []).map((l) => `<w:num w:numId="${l.numId}"><w:abstractNumId w:val="1"/>`
    + `<w:lvlOverride w:ilvl="0"><w:startOverride w:val="${Math.max(0, Math.round(l.start || 1))}"/></w:lvlOverride></w:num>`).join('\n  ');
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:abstractNum w:abstractNumId="0"><w:multiLevelType w:val="hybridMultilevel"/>${bullets}</w:abstractNum>
  <w:abstractNum w:abstractNumId="1"><w:multiLevelType w:val="hybridMultilevel"/>${ordered}</w:abstractNum>
  ${heads}
  <w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>
  <w:num w:numId="2"><w:abstractNumId w:val="1"/></w:num>
  ${heads ? '<w:num w:numId="3"><w:abstractNumId w:val="2"/></w:num>' : ''}
  ${instances}
</w:numbering>`;
}

/**
 * OOXML is an ORDERED schema: `w:rPr` children must follow the CT_RPr
 * sequence (rFonts, b, i, caps, smallCaps, color, sz, szCs, …) and `w:pPr`
 * the CT_PPrBase one. Word forgives a scrambled order; strict readers and
 * validators do not, so both builders emit in schema order rather than in
 * whatever order the properties were computed.
 */
function runProps(r, el, basePt, opts) {
  const k = (p) => r[`style.${el}.${p}`];
  const out = [];
  const fam = Array.isArray(k('font')) ? k('font').find((f) => !['serif', 'sans', 'mono'].includes(f)) : null;
  // `forceFont` is the docDefaults path: the base font must be stated even when
  // it matches Word's own default, or nothing outside a named style inherits it
  if (fam && ((opts && opts.forceFont) || shouldEmit('docx', `style.${el}.font`, r))) {
    out.push(`<w:rFonts w:ascii="${xesc(fam)}" w:hAnsi="${xesc(fam)}" w:cs="${xesc(fam)}"/>`);
  }
  // <w:b/> is BINARY: >= semibold lowers to bold (a stated degradation)
  const w = k('weight');
  if (w && ['semibold', 'bold', 'black'].includes(w)) out.push('<w:b/>');
  if (k('style') === 'italic' || k('style') === 'oblique') out.push('<w:i/>');
  if (k('case') === 'upper') out.push('<w:caps/>');
  if (k('case') === 'small-caps') out.push('<w:smallCaps/>');
  const color = k('color');
  if (color && color !== 'auto') out.push(`<w:color w:val="${color.replace('#', '')}"/>`);
  if ((opts && opts.forceFont) || shouldEmit('docx', `style.${el}.size`, r)) {
    const hp = halfPts(k('size'), basePt);
    out.push(`<w:sz w:val="${hp}"/><w:szCs w:val="${hp}"/>`);
  }
  if (opts && opts.forceFont) out.push(`<w:lang w:val="${xesc(r['document.language'] || 'en-US')}"/>`);
  return out.join('');
}

/**
 * The paragraph half of a style: spacing above/below, line spacing, indents,
 * alignment and page-break behaviour. Word takes ONE `w:spacing` element per
 * style — before/after/line have to arrive together or the last one wins and
 * the rest of the template's rhythm is silently lost.
 */
function paraProps(r, el, basePt) {
  const k = (p) => r[`style.${el}.${p}`];
  const bits = [];
  const headLvl = /^heading(\d)$/.exec(el);
  // a heading that ends a page with its section overleaf is a typesetting bug
  if (headLvl) bits.push('<w:keepNext/>');
  // a book's chapters open on a fresh page in Word too
  if (headLvl && headLvl[1] === '1' && r['headings.breakBefore'] && r['headings.breakBefore'] !== 'none') {
    bits.push('<w:pageBreakBefore/>');
  }
  if (headLvl && (r['headings.numbering'] || []).length) {
    bits.push(`<w:numPr><w:ilvl w:val="${Number(headLvl[1]) - 1}"/><w:numId w:val="3"/></w:numPr>`);
  }
  if (k('breakInside') === 'avoid') bits.push('<w:keepLines/>');
  // the visual furniture these two elements carry on every other surface
  if (el === 'blockquote') bits.push('<w:pBdr><w:left w:val="single" w:sz="12" w:space="8" w:color="C8C8C8"/></w:pBdr>');
  if (el === 'codeBlock') bits.push('<w:shd w:val="clear" w:color="auto" w:fill="F5F5F5"/>');
  // spacing: em values resolve against this element's own size, as in the schema
  const elPt = lengthToPt(k('size')) || basePt;
  const tw = (v) => {
    const pt = lengthToPt(v);
    if (pt != null) return Math.round(pt * 20);
    const m = /^(-?\d+(?:\.\d+)?)em$/.exec(String(v || ''));
    return m ? Math.round(parseFloat(m[1]) * elPt * 20) : null;
  };
  const sp = [];
  const before = tw(k('spaceBefore'));
  const after = tw(k('spaceAfter'));
  if (before != null) sp.push(`w:before="${before}"`);
  if (after != null) sp.push(`w:after="${after}"`);
  const leading = k('leading');
  if (typeof leading === 'number') sp.push(`w:line="${Math.round(240 * leading)}" w:lineRule="auto"`);
  if (sp.length) bits.push(`<w:spacing ${sp.join(' ')}/>`);
  const ind = [];
  const left = tw(k('indent'));
  const first = tw(k('firstLineIndent'));
  if (left) ind.push(`w:left="${left}"`);
  if (first) ind.push(`w:firstLine="${first}"`);
  if (ind.length) bits.push(`<w:ind ${ind.join(' ')}/>`);
  const align = { left: 'start', center: 'center', right: 'end', justify: 'both' }[k('align')];
  if (align && align !== 'start') bits.push(`<w:jc w:val="${align}"/>`);
  return bits.join('');
}

/** The flat style table → word/styles.xml, w:basedOn per the schema constant. */
export function stylesXml(r) {
  const basePt = lengthToPt(r['style.body.size']) || 11;
  // docDefaults reach everything a named style does not: table cells, list
  // paragraphs, anything Word creates later. Without them the body font is
  // only as good as the styles the document happens to use.
  const defaults = `<w:docDefaults>
    <w:rPrDefault><w:rPr>${runProps(r, 'body', basePt, { forceFont: true })}</w:rPr></w:rPrDefault>
    <w:pPrDefault><w:pPr>${paraProps(r, 'body', basePt)}</w:pPr></w:pPrDefault>
  </w:docDefaults>`;
  const styles = STYLE_ELEMENTS.map((el) => {
    const id = STYLE_ID(el);
    const based = el === 'body' ? '' : `<w:basedOn w:val="${STYLE_ID(BASED_ON[el])}"/>`;
    return `<w:style w:type="paragraph" w:styleId="${id}">
    <w:name w:val="${id === 'Normal' ? 'Normal' : xesc(el)}"/>${based}
    <w:pPr>${paraProps(r, el, basePt)}</w:pPr>
    <w:rPr>${runProps(r, el, basePt)}</w:rPr>
  </w:style>`;
  }).join('\n  ');
  const custom = r['fragment.docx.stylesXml'] || '';
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  ${defaults}
  ${styles}
  ${custom}
</w:styles>`;
}

/* ------------------------------------------------------------- document --- */

/**
 * Inline content → runs. `ctx` carries the package builders: hyperlinks need
 * a relationship each, footnote references need a note id, and both are
 * allocated as the walk meets them.
 */
function runsOf(content, r, basePt, ctx) {
  let out = '';
  for (const n of content || []) {
    if (n.type === 'text') {
      // one slot per property, emitted in CT_RPr order (see runProps)
      const m2 = { rFonts: '', b: '', i: '', strike: '', color: '', sz: '', highlight: '', u: '', shd: '' };
      let href = null;
      let sugg = null;
      for (const m of n.marks || []) {
        if (m.type === 'bold') m2.b = '<w:b/>';
        else if (m.type === 'italic') m2.i = '<w:i/>';
        else if (m.type === 'underline') m2.u = '<w:u w:val="single"/>';
        else if (m.type === 'strike') m2.strike = '<w:strike/>';
        else if (m.type === 'highlight') m2.highlight = `<w:highlight w:val="${wordHighlight(m.attrs && m.attrs.color)}"/>`;
        else if (m.type === 'code') m2.rFonts = '<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/>';
        else if (m.type === 'link' && m.attrs && m.attrs.href) href = String(m.attrs.href);
        else if (m.type === 'textStyle' && m.attrs) {
          if (m.attrs.color && /^#[0-9a-fA-F]{6}$/.test(m.attrs.color)) m2.color = `<w:color w:val="${m.attrs.color.replace('#', '')}"/>`;
          if (m.attrs.fontFamily && !m2.rFonts) {
            const fam = String(m.attrs.fontFamily).split(',')[0].replace(/["']/g, '').trim();
            if (fam) m2.rFonts = `<w:rFonts w:ascii="${xesc(fam)}" w:hAnsi="${xesc(fam)}" w:cs="${xesc(fam)}"/>`;
          }
          const hp = sizeHalfPts(m.attrs.fontSize, basePt);
          if (hp) m2.sz = `<w:sz w:val="${hp}"/><w:szCs w:val="${hp}"/>`;
          if (m.attrs.backgroundColor && /^#[0-9a-fA-F]{6}$/.test(m.attrs.backgroundColor)) m2.shd = `<w:shd w:val="clear" w:color="auto" w:fill="${m.attrs.backgroundColor.slice(1).toUpperCase()}"/>`;
        }
        // a pending suggestion is a TRACKED CHANGE in Word: the reviewer
        // accepts or rejects it there, exactly as they would here
        else if (m.type === 'suggIns' || m.type === 'suggDel') sugg = m;
      }
      if (href && ctx && ctx.linkRel) { m2.color = '<w:color w:val="0563C1"/>'; m2.u = '<w:u w:val="single"/>'; }
      const bits = [m2.rFonts, m2.b, m2.i, m2.strike, m2.color, m2.sz, m2.highlight, m2.u, m2.shd].filter(Boolean);
      const del = sugg && sugg.type === 'suggDel';
      const tag = del ? 'w:delText' : 'w:t';
      let run = `<w:r>${bits.length ? `<w:rPr>${bits.join('')}</w:rPr>` : ''}<${tag} xml:space="preserve">${xesc(n.text)}</${tag}></w:r>`;
      if (href && ctx && ctx.linkRel) run = `<w:hyperlink r:id="${ctx.linkRel(href)}">${run}</w:hyperlink>`;
      if (sugg) {
        const a = sugg.attrs || {};
        const id = ctx && ctx.revId ? ctx.revId() : 1;
        const el = del ? 'w:del' : 'w:ins';
        run = `<${el} w:id="${id}" w:author="${xesc(a.name || 'Reviewer')}" w:date="${isoDate(a.ts)}">${run}</${el}>`;
      }
      out += run;
    } else if (n.type === '_commentStart') {
      out += `<w:commentRangeStart w:id="${n.id}"/>`;
    } else if (n.type === '_commentEnd') {
      out += `<w:commentRangeEnd w:id="${n.id}"/>`
        + `<w:r><w:rPr><w:rStyle w:val="CommentReference"/></w:rPr><w:commentReference w:id="${n.id}"/></w:r>`
        + (ctx && ctx.replyRefs ? ctx.replyRefs(n.id) : '');
    } else if (n.type === 'hardBreak') out += '<w:r><w:br/></w:r>';
    else if (n.type === 'inlineMath') {
      out += ctx && ctx.math ? ctx.math((n.attrs && n.attrs.latex) || '', true)
        : `<w:r><w:rPr><w:i/></w:rPr><w:t xml:space="preserve">${xesc((n.attrs && n.attrs.latex) || '')}</w:t></w:r>`;
    }
    else if (n.type === 'crossRef') {
      const target = (n.attrs && n.attrs.target) || '';
      out += ctx && ctx.crossRef ? ctx.crossRef(target)
        : `<w:r><w:t xml:space="preserve">${xesc('@' + target)}</w:t></w:r>`;
    }
    else if (n.type === 'footnoteRef' && ctx && ctx.footnote) {
      const id = ctx.footnote(n.attrs && n.attrs.id);
      if (id) out += `<w:r><w:rPr><w:vertAlign w:val="superscript"/></w:rPr><w:footnoteReference w:id="${id}"/></w:r>`;
    } else if (n.type === 'citation') {
      const keys = (n.attrs && n.attrs.keys) || [];
      const t = ctx && ctx.cite ? ctx.cite(keys) : keys.map((k2) => '@' + k2.key).join(' ');
      out += `<w:r><w:t xml:space="preserve">${xesc(t)}</w:t></w:r>`;
    }
  }
  return out;
}

const para = (style, runs, extraPr) => `<w:p><w:pPr><w:pStyle w:val="${style}"/>${extraPr || ''}</w:pPr>${runs}</w:p>`;
const textPara = (style, text, rpr) =>
  para(style, `<w:r>${rpr || ''}<w:t xml:space="preserve">${xesc(text)}</w:t></w:r>`);

/** #rrggbb → the bare RRGGBB Word wants, or ''. */
const wxcolor = (v) => (typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v) ? v.slice(1).toUpperCase() : '');

/**
 * A callout in Word is a ONE-CELL TABLE: it is the only construct that gives
 * a shaded, bordered container real paragraphs can live inside, and it keeps
 * the box together across a page break when breakInside is avoid.
 */
function calloutTableXml(cfg, inner, textWidthTw) {
  const fill = wxcolor(cfg.fill);
  const line = wxcolor(cfg.stroke) || wxcolor(cfg.accent);
  const rule = cfg.rule || (line ? 'frame' : 'none');
  const edge = (side, sz) => `<w:${side} w:val="single" w:sz="${sz}" w:space="0" w:color="${line || 'B0B0B0'}"/>`;
  let borders = '';
  if (line && rule === 'frame') {
    borders = ['top', 'left', 'bottom', 'right'].map((sd) => edge(sd, 6)).join('');
  } else if (line && rule === 'left') {
    borders = edge('left', 18);
  } else if (line && rule === 'top') {
    borders = edge('top', 12);
  }
  const w = Math.max(1440, Math.round(textWidthTw * 0.96));
  return '<w:tbl><w:tblPr><w:tblW w:w="' + w + '" w:type="dxa"/>'
    + '<w:jc w:val="center"/><w:tblLayout w:type="fixed"/>'
    + (borders ? `<w:tblBorders>${borders}</w:tblBorders>` : '')
    + '<w:tblCellMar><w:top w:w="120" w:type="dxa"/><w:left w:w="160" w:type="dxa"/>'
    + '<w:bottom w:w="120" w:type="dxa"/><w:right w:w="160" w:type="dxa"/></w:tblCellMar></w:tblPr>'
    + `<w:tblGrid><w:gridCol w:w="${w}"/></w:tblGrid>`
    + `<w:tr>${cfg.breakInside === 'avoid' ? '<w:trPr><w:cantSplit/></w:trPr>' : ''}`
    + `<w:tc><w:tcPr><w:tcW w:w="${w}" w:type="dxa"/>`
    + (fill ? `<w:shd w:val="clear" w:color="auto" w:fill="${fill}"/>` : '')
    + `</w:tcPr>${inner}</w:tc></w:tr></w:tbl>`
    + '<w:p><w:pPr><w:pStyle w:val="Normal"/><w:spacing w:before="0" w:after="0" w:line="120" w:lineRule="exact"/></w:pPr></w:p>';
}

/** A list paragraph: real Word numbering, so bullets and numbers are the
 *  document's own, not typed characters. */
const listPara = (runs, numId, depth) =>
  para('list', runs, `<w:numPr><w:ilvl w:val="${Math.min(depth, LIST_DEPTH)}"/><w:numId w:val="${numId}"/></w:numPr>`);

/** A real Word checkbox (content control), not a glyph: it toggles in Word. */
const checkboxSdt = (checked) => '<w:sdt><w:sdtPr><w14:checkbox>'
  + `<w14:checked w14:val="${checked ? 1 : 0}"/>`
  + '<w14:checkedState w14:val="2612" w14:font="MS Gothic"/><w14:uncheckedState w14:val="2610" w14:font="MS Gothic"/>'
  + '</w14:checkbox></w:sdtPr><w:sdtContent><w:r><w:rPr><w:rFonts w:ascii="MS Gothic" w:eastAsia="MS Gothic" w:hAnsi="MS Gothic"/></w:rPr>'
  + `<w:t>${checked ? '☒' : '☐'}</w:t></w:r></w:sdtContent></w:sdt><w:r><w:t xml:space="preserve"> </w:t></w:r>`;
const centered = (style, runs) => para(style, runs, '<w:jc w:val="center"/>');

const CELL_BORDER = ['top', 'left', 'bottom', 'right', 'insideH', 'insideV']
  .map((s) => `<w:${s} w:val="single" w:sz="4" w:space="0" w:color="B0B0B0"/>`).join('');

/**
 * The blocks inside a table cell. Word cells hold real paragraphs, so lists
 * keep their numbering (bullets share the document's bullet definition,
 * numbered items get an instance of the decimal ladder), quotes and code keep
 * their styles, and anything else lowers to its text — never silently to
 * nothing, which is what a paragraph-only writer did to a bulleted cell.
 */
function cellBlocksXml(blocks, style, r, basePt, ctx) {
  const out = [];
  const emitList = (n, depth) => {
    const ordered = n.type === 'orderedList';
    const numId = ordered && ctx && ctx.listInstance ? ctx.listInstance((n.attrs && n.attrs.start) || 1) : (ordered ? 2 : 1);
    for (const li of n.content || []) {
      let first = true;
      for (const c of li.content || []) {
        if (c.type === 'paragraph') {
          const runs = runsOf(c.content, r, basePt, ctx);
          if (n.type === 'taskList') out.push(para(style, checkboxSdt(!!(li.attrs && li.attrs.checked)) + runs));
          else if (first) out.push(para(style, runs, `<w:numPr><w:ilvl w:val="${Math.min(depth, LIST_DEPTH)}"/><w:numId w:val="${numId}"/></w:numPr>`));
          else out.push(para(style, runs, `<w:ind w:left="${720 * (Math.min(depth, LIST_DEPTH) + 1)}"/>`));
          first = false;
        } else if (c.type === 'bulletList' || c.type === 'orderedList' || c.type === 'taskList') emitList(c, depth + 1);
        else emit(c);
      }
    }
  };
  /** Split a cell paragraph on the storage layer's U+001F separator. */
  const splitCellParas = (content) => {
    const paras = [[]];
    for (const n of content || []) {
      if (n.type === 'text' && n.text && n.text.indexOf(CELL_PARA_SEP) !== -1) {
        const bits = n.text.split(CELL_PARA_SEP);
        bits.forEach((bit, i) => {
          if (i) paras.push([]);
          if (bit) paras[paras.length - 1].push({ ...n, text: bit });
        });
      } else paras[paras.length - 1].push(n);
    }
    return paras.filter((p2) => p2.length);
  };
  const emit = (b) => {
    switch (b.type) {
      case 'paragraph':
        for (const seg of splitCellParas(b.content)) out.push(para(style, runsOf(seg, r, basePt, ctx)));
        if (!(b.content || []).length) out.push(para(style, ''));
        break;
      case 'heading': out.push(para(style, runsOf((b.content || []).map((n) => (n.type === 'text' ? { ...n, marks: [...(n.marks || []).filter((m) => m.type !== 'bold'), { type: 'bold' }] } : n)), r, basePt, ctx))); break;
      case 'bulletList': case 'orderedList': case 'taskList': emitList(b, 0); break;
      case 'blockquote': for (const c of b.content || []) { if (c.type === 'paragraph') out.push(para('blockquote', runsOf(c.content, r, basePt, ctx))); else emit(c); } break;
      case 'codeBlock': for (const line of (b.content || []).map((c) => c.text || '').join('').split('\n')) out.push(textPara('codeBlock', line)); break;
      case 'blockMath': out.push(para(style, ctx && ctx.math ? ctx.math((b.attrs && b.attrs.latex) || '', false) : '')); break;
      case 'horizontalRule': out.push(para(style, '', '<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="B0B0B0"/></w:pBdr>')); break;
      case 'image': case 'docFigure': {
        // a picture a writer put IN a cell: Word holds it fine, and falling
        // through to the text walk below would drop it without a word
        const run = ctx && ctx.picture ? ctx.picture(b.attrs || {}, true) : null;
        if (run) out.push(para(style, run, '<w:jc w:val="center"/>'));
        else if (ctx && ctx.dropImage) ctx.dropImage();
        const cap = (b.attrs && (b.attrs.caption || b.attrs.alt)) || '';
        if (cap) out.push(textPara('caption', cap));
        break;
      }
      default: {
        const text = [];
        const walk = (n) => { if (n.type === 'text') text.push(n.text); (n.content || []).forEach(walk); };
        walk(b);
        if (text.length) out.push(textPara(style, text.join('')));
      }
    }
  };
  for (const b of blocks || []) emit(b);
  return out.join('');
}

/**
 * A ProseMirror table → w:tbl. Header rows repeat across page breaks
 * (w:tblHeader) and carry a shaded background; colwidth attrs become fixed
 * column widths in twips so a resized table keeps its balance.
 */
function tableXml(n, r, basePt, ctx, textWidthTw) {
  const rows = (n.content || []).filter((row) => (row.content || []).length);
  if (!rows.length) return '';
  const spanOf = (c) => Math.max(1, (c.attrs && c.attrs.colspan) || 1);
  const ncols = Math.max(...rows.map((row) => (row.content || []).reduce((s, c) => s + spanOf(c), 0)), 1);
  // authored pixel widths → proportional twips; unset columns share the rest
  const px = new Array(ncols).fill(0);
  for (const row of rows) {
    let i = 0;
    for (const c of row.content || []) {
      const w = c.attrs && Array.isArray(c.attrs.colwidth) ? c.attrs.colwidth[0] : null;
      if (w && !px[i]) px[i] = w;
      i += spanOf(c);
    }
  }
  const known = px.reduce((a, b) => a + b, 0);
  const unknownCols = px.filter((v) => !v).length;
  const scale = known > 0 ? Math.min(1, textWidthTw / (known * 15)) : 1; // px→twips ≈ 15
  const restEach = unknownCols ? Math.max(600, Math.round((textWidthTw - known * 15 * scale) / unknownCols)) : 0;
  const colTw = px.map((v) => (v ? Math.round(v * 15 * scale) : restEach || Math.round(textWidthTw / ncols)));
  const grid = `<w:tblGrid>${colTw.map((w) => `<w:gridCol w:w="${w}"/>`).join('')}</w:tblGrid>`;
  // rowspan needs CONTINUATION cells in the rows below, or Word shifts the
  // whole row left — the editor model omits them, so they are generated here.
  // A continuation carries the SAME gridSpan as the cell it continues: a cell
  // that spans two columns and two rows leaves two columns covered below it,
  // and one plain continuation would leave the row a column short.
  const pending = new Map(); // column → { left, width, span }
  const contTc = (p2) => `<w:tc><w:tcPr><w:tcW w:w="${p2.width}" w:type="dxa"/>`
    + (p2.span > 1 ? `<w:gridSpan w:val="${p2.span}"/>` : '')
    + '<w:vMerge/></w:tcPr><w:p/></w:tc>';
  const body = rows.map((row) => {
    const cells = row.content || [];
    const isHead = cells.length > 0 && cells.every((c) => c.type === 'tableHeader');
    let col = 0;
    const carried = [];
    /** Emit every continuation owed at the current column. */
    const drain = (into) => {
      while (pending.has(col)) {
        const p2 = pending.get(col);
        into.push(contTc(p2));
        p2.left -= 1;
        const at = col;
        col += p2.span;
        if (p2.left <= 0) pending.delete(at);
      }
    };
    const tcs = cells.map((c) => {
      const span = spanOf(c);
      // any column still covered by a rowspan above gets its continuation
      drain(carried);
      const w = colTw.slice(col, col + span).reduce((a, b) => a + b, 0);
      const rowspan = Math.max(1, (c.attrs && c.attrs.rowspan) || 1);
      if (rowspan > 1) pending.set(col, { left: rowspan - 1, width: w, span });
      col += span;
      const inner = cellBlocksXml(c.content, isHead ? 'tableHeader' : 'table', r, basePt, ctx);
      const pr = `<w:tcPr><w:tcW w:w="${w}" w:type="dxa"/>`
        + (span > 1 ? `<w:gridSpan w:val="${span}"/>` : '')
        + (rowspan > 1 ? '<w:vMerge w:val="restart"/>' : '')
        + (isHead ? '<w:shd w:val="clear" w:color="auto" w:fill="F0F0F0"/>' : '')
        + '<w:vAlign w:val="center"/></w:tcPr>';
      // a cell must contain at least one paragraph or Word rejects the file
      return `<w:tc>${pr}${inner || '<w:p/>'}</w:tc>`;
    }).join('');
    // columns still covered by a rowspan AFTER the row's last cell need their
    // continuation too, or every later row shifts left by one cell
    const trailing = [];
    while (col < ncols) {
      if (pending.has(col)) drain(trailing);
      else col += 1;
    }
    return `<w:tr>${isHead ? '<w:trPr><w:tblHeader/></w:trPr>' : ''}${carried.join('')}${tcs}${trailing.join('')}</w:tr>`;
  }).join('');
  const pr = '<w:tblPr><w:tblW w:w="0" w:type="auto"/>'
    + `<w:tblBorders>${CELL_BORDER}</w:tblBorders>`
    + '<w:tblCellMar><w:top w:w="60" w:type="dxa"/><w:left w:w="90" w:type="dxa"/>'
    + '<w:bottom w:w="60" w:type="dxa"/><w:right w:w="90" w:type="dxa"/></w:tblCellMar></w:tblPr>';
  return `<w:tbl>${pr}${grid}${body}</w:tbl>`;
}

/**
 * Document → .docx bytes over the resolved vocabulary. Returns
 * { docx: Uint8Array, dropped: string[] } — `dropped` names every node kind
 * the floor scope does not carry.
 */
/**
 * @param {any} pmJson  ProseMirror document JSON
 * @param {any} meta    frontmatter (content keys + config)
 * @param {any[]} [refs] CSL-JSON bibliography
 * @param {{ template?: string, images?: Map<string, any>, fonts?: any[], citationStyle?: string, comments?: any[] }} [opts]
 *   `comments`: text threads [{ id, quote, pre, suf, resolved, messages: [{ by, ts, text }] }] → Word comments
 */
export function renderDocx(pmJson, meta, refs, opts = {}) {
  const { template, images, fonts, citationStyle = '', comments } = opts;
  const fm = template ? { ...(meta || {}), template } : (meta || {});
  // COMMENT THREADS become Word comments: the root and its replies each get a
  // Word id; the root's range is found by quote (annotateComments splits the
  // text nodes around it), replies reference the same spot. The document is
  // cloned first — the markers must never reach the caller's JSON.
  const wordComments = []; // { id, root: id|null, by, ts, text, done }
  const replyIdsOf = new Map(); // root id → reply ids
  const threadsToAnchor = [];
  if (Array.isArray(comments) && comments.length) {
    pmJson = JSON.parse(JSON.stringify(pmJson || {}));
    let next = 0;
    for (const t of comments) {
      if (!t || !t.quote) continue;
      const msgs = Array.isArray(t.messages) && t.messages.length ? t.messages : [{ by: t.by, ts: t.ts, text: '' }];
      const rootId = next++;
      wordComments.push({ id: rootId, root: null, by: msgs[0].by, ts: msgs[0].ts, text: msgs[0].text || '', done: !!t.resolved });
      const replies = [];
      for (const m of msgs.slice(1)) {
        const id = next++;
        replies.push(id);
        wordComments.push({ id, root: rootId, by: m.by, ts: m.ts, text: m.text || '', done: !!t.resolved });
      }
      replyIdsOf.set(rootId, replies);
      threadsToAnchor.push({ id: rootId, quote: t.quote, pre: t.pre, suf: t.suf });
    }
  }
  const anchoredIds = new Set(threadsToAnchor.length ? annotateComments(pmJson, threadsToAnchor) : []);
  let revSeq = 0;
  const { resolved: r } = resolveFormat({ fm, templates: TEMPLATES });
  const basePt = lengthToPt(r['style.body.size']) || 11;
  const dropped = new Set();
  const approximated = new Set();
  const bodyParts = [];

  // ---- package plumbing: relationships, media parts, footnotes ------------
  const rels = [{ id: 'rId1', type: 'styles', target: 'styles.xml' }];
  let relSeq = 1;
  const addRel = (type, target, mode) => {
    relSeq += 1;
    const id = `rId${relSeq}`;
    rels.push({ id, type, target, mode });
    return id;
  };
  const media = []; // { name, data }
  const mediaRel = new Map(); // src → rId
  const linkRels = new Map(); // href → rId
  const linkRel = (href) => {
    if (!linkRels.has(href)) linkRels.set(href, addRel('hyperlink', href, 'External'));
    return linkRels.get(href);
  };
  const noteDefs = collectFootnoteDefs(pmJson);
  const noteIds = new Map(); // def id → footnote id (1-based; -1/0 are separators)
  const footnote = (defId) => {
    if (!defId || !noteDefs.has(defId)) return null;
    if (!noteIds.has(defId)) noteIds.set(defId, noteIds.size + 1);
    return noteIds.get(defId);
  };
  const imageOf = (src) => (src && images && images.get ? images.get(src) : null);
  const addImage = (src) => {
    const img = imageOf(src);
    if (!img || !img.data) return null;
    if (!mediaRel.has(src)) {
      const ext = MIME_BY_EXT[img.ext] ? img.ext : 'png';
      const name = `media/image${media.length + 1}.${ext}`;
      media.push({ name: `word/${name}`, data: img.data, ext });
      mediaRel.set(src, addRel('image', name));
    }
    return mediaRel.get(src);
  };
  // ONE pre-pass decides every number, so a cross-reference that appears
  // before its target still resolves (and numeric citations can be ordered).
  const callouts = calloutView(r);
  const citeStyle = citationStyle === 'author-year' || r['cite.style'] === 'apa' ? 'apa' : 'numeric';
  const refList = Array.isArray(refs) ? refs : (Array.isArray(meta && meta.references) ? meta.references : []);
  let bookmarkSeq = 0;
  const bookmarks = new Map(); // target → id
  const bookmarkId = (target) => {
    if (!bookmarks.has(target)) { bookmarkSeq += 1; bookmarks.set(target, bookmarkSeq); }
    return bookmarks.get(target);
  };
  /** Wrap content in a bookmark so REF fields can point at it. */
  const marked = (target, inner) => {
    const id = bookmarkId(target);
    return `<w:bookmarkStart w:id="${id}" w:name="${BOOKMARK(target)}"/>${inner}<w:bookmarkEnd w:id="${id}"/>`;
  };
  /** A cross-reference: a live REF field carrying the resolved text, so it
   *  reads correctly before Word updates fields and renumbers after. */
  const crossRef = (target) => {
    const kind = String(target).split(':')[0];
    // A registry kind (claims) has no builtin counter and no Word bookmark of
    // its own: resolve it to literal text here, exactly as the typeset path
    // does. Without this the field fell through to String(target) and a claim
    // dependency printed as "claim:binding-registry".
    if (!BUILTIN_KINDS.has(kind) && capDomains[kind]) {
      const hit = domainMap[target];
      const w = capDomains[kind].word;
      const txt = hit ? (w ? `${w} ${hit.n}` : String(hit.n)) : `@${target}`;
      return `<w:r><w:t xml:space="preserve">${xesc(txt)}</w:t></w:r>`;
    }
    const n = scan.numbers.get(target);
    const label = n != null ? `${word(kind, CAP_WORD[kind] || '')} ${n}`.trim() : String(target);
    bookmarkId(target);
    return `<w:fldSimple w:instr=" REF ${BOOKMARK(target)} \\h ">`
      + `<w:r><w:t xml:space="preserve">${xesc(label)}</w:t></w:r></w:fldSimple>`;
  };
  const cite = (keys) => citationText(keys, refList, citeStyle, scan.citeOrder);
  const ctx = {
    linkRel, footnote, crossRef, cite,
    math: (l, inline) => mathRuns(l, approximated, inline),
    revId: () => { revSeq += 1; return revSeq; },
    listInstance: (start) => { const numId = 10 + listInstances.length; listInstances.push({ numId, start: start || 1 }); return numId; },
    // late-bound: `picture` is defined below, after the page geometry it needs
    picture: (a, inCell) => (pictureRef.fn ? pictureRef.fn(a, inCell) : null),
    dropImage: () => dropped.add('image (source unavailable)'),
    replyRefs: (rootId) => (replyIdsOf.get(rootId) || [])
      .map((id) => `<w:r><w:rPr><w:rStyle w:val="CommentReference"/></w:rPr><w:commentReference w:id="${id}"/></w:r>`).join(''),
  };

  const pictureRef = { fn: null };
  const [pwT, phT] = PAGE_TWIPS[r['page.size']] || PAGE_TWIPS.a4;
  const textWidthTw = Math.max(1440, pwT - twips(r['page.margin.left'], 62) - twips(r['page.margin.right'], 62));
  const textWidthEmu = textWidthTw * EMU_PER_TWIP;
  let picSeq = 0;
  /** An image node → its picture run, or null when no bytes reached us. */
  const picture = (a, inCell) => {
    const rid = addImage(a && a.src);
    if (!rid) return null;
    picSeq += 1;
    // a cell is narrower than the text column; half of it is a safe default
    const { cx, cy } = pictureExtent(imageOf(a.src), a.width, inCell ? Math.round(textWidthEmu / 2) : textWidthEmu);
    return pictureRun(rid, picSeq, cx, cy, `Picture ${picSeq}`, a.alt || a.caption || '');
  };
  pictureRef.fn = picture;
  // Caption words come from the numbering registry, so a patent's "FIG." and
  // a report's "Figure" are the same source the typeset paper reads.
  const counters = { fig: 0, tbl: 0, lst: 0, eq: 0 };
  const word = (kind, dflt) => String(r[`numbering.${kind}.word`] || dflt);
  // Chapter scope again, on the CAPTION side. The emit pass counts separately
  // from scanReferences (captions are written as they are met, references are
  // resolved ahead of time), so both have to apply the same rule or a figure's
  // caption and the reference to it disagree inside one file.
  const capStack = [];
  const capDomains = numberingView(r);
  // Registry numbering domains (claims). Builtin kinds keep their own passes
  // above; this is the same walk the typeset renderer and the editor use, so
  // Word, the preview and the PDF cannot number a claim differently.
  const domainMap = countDomainAnchors(pmJson, capDomains);
  // section.<label>.break — a patent's claims, abstract and drawings each
  // commence on their own sheet. Typst honoured this and Word did not, so the
  // same document paginated differently in the two outputs.
  const sectionPolicy = sectionPolicyView(r);
  const secLabels = sectionLabels(pmJson);
  // paraNumbers.* — a patent numbers its specification paragraphs [0001],
  // [0002]. A section policy of paragraphNumbers:false suspends it (claims
  // and drawings carry their own numbering and must not be tagged); any
  // later heading at level <= 2 resumes. Mirrors the typeset walk.
  const paraEnabled = !!r['paraNumbers.enabled'];
  const paraFmt = r['paraNumbers.format'] || '[n]';
  const paraPad = r['paraNumbers.pad'] || 4;
  let paraNum = 0;
  let paraSuspended = false;
  let capMin = 0;
  const capScope = (kind) => ((capDomains[kind] && capDomains[kind].scope) || 'document');
  const capHeading = (node) => {
    if (!((r['headings.numbering'] || []).length)) return;
    if (headingMarks((node.content || []).map((c) => c.text || '').join('')).unnumbered) return;
    const lvl = Math.max(1, ((node.attrs && node.attrs.level) || 1) - capMin + 1);
    while (capStack.length < lvl) capStack.push(0);
    capStack.length = lvl;
    capStack[lvl - 1] = (capStack[lvl - 1] || 0) + 1;
    for (const kind of ['fig', 'tbl', 'lst', 'eq']) {
      const sc = capScope(kind);
      if (sc !== 'document' && (sc === 'section' ? 2 : 1) === lvl) {
        const d = capDomains[kind] || {};
        counters[kind] = (typeof d.start === 'number' ? Math.round(d.start) : 1) - 1;
      }
    }
  };
  const captionNo = (kind) => {
    const sc = capScope(kind);
    if (sc === 'document') return String(counters[kind]);
    const prefix = scopePrefix(capStack, sc, r);
    if (!prefix) return String(counters[kind]);
    const d = capDomains[kind] || {};
    return prefix + (d.scopeSeparator != null ? String(d.scopeSeparator) : '-') + counters[kind];
  };
  const captionPara = (kind, dflt, text, label) => {
    counters[kind] += 1;
    const head = `${word(kind, dflt)} ${captionNo(kind)}`;
    const runs = `<w:r><w:rPr><w:b/></w:rPr><w:t xml:space="preserve">${xesc(head)}</w:t></w:r>`
      + (text ? `<w:r><w:t xml:space="preserve">${xesc(': ' + text)}</w:t></w:r>` : '');
    return centered('caption', label ? marked(`${kind}:${label}`, runs) : runs);
  };

  // front matter typed as MARKDOWN SECTIONS — the shared schema pass
  const fmx = extractFrontMatter((pmJson && pmJson.content) || [], meta, r);
  const blocks = fmx.blocks;
  // AFTER extraction, so the reference pass counts the same headings the body
  // does: a promoted title heading is gone from `blocks`, and scanning the raw
  // content instead put the two passes one chapter apart (found in test).
  const scan = scanReferences(blocks, r);
  for (const b of blocks) {
    if (b && b.type === 'heading') {
      const l = (b.attrs && b.attrs.level) || 1;
      capMin = capMin ? Math.min(capMin, l) : l;
    }
  }
  capMin = capMin || 1;
  const extracted = fmx.extracted;
  const declared = declaredBlocks(r);
  const effMeta = { ...(meta || {}) };
  if (fmx.title) effMeta.title = fmx.title;
  if (extracted.has('authors')) {
    const a2 = paraTexts(extracted.get('authors'));
    if (a2.length) effMeta.author = a2;
  }
  if (extracted.has('keywords')) {
    const k2 = paraTexts(extracted.get('keywords'));
    if (k2.length) effMeta.keywords = k2.join(', ');
  }
  if (extracted.has('abstract')) {
    const a2 = paraTexts(extracted.get('abstract'));
    if (a2.length) effMeta.abstract = a2.join('\n');
    if (extracted.get('abstract').some((c2) => c2.type === 'image' || c2.type === 'docFigure')) dropped.add('abstract image');
  }

  // title block + abstract/keywords from the vocabulary
  const joiner = r['titleBlock.authorJoiner'] || ', ';
  const author = effMeta.author != null
    ? (Array.isArray(effMeta.author) ? effMeta.author.map(String).join(joiner) : String(effMeta.author)) : '';
  // FULL-BLEED COVERS: their own section with zero margins, so the artwork
  // reaches the paper edge exactly as it does in the typeset PDF.
  const coverPages = [];
  const coverSection = (name) => {
    const nodes = extracted.get(name);
    if (!nodes || !nodes.length) return null;
    const node = nodes.find((c) => (c.type === 'image' || c.type === 'docFigure') && c.attrs && c.attrs.src);
    if (!node) return null;
    const rid = addImage(node.attrs.src);
    if (!rid) return null;
    picSeq += 1;
    const [cw, ch] = PAGE_TWIPS[r['page.size']] || PAGE_TWIPS.a4;
    return { rid, n: picSeq, cx: cw * EMU_PER_TWIP, cy: ch * EMU_PER_TWIP, w: cw, h: ch };
  };
  const coverBleedSect = (c) => `<w:p><w:pPr><w:sectPr>`
    + `<w:pgSz w:w="${c.w}" w:h="${c.h}"/>`
    + '<w:pgMar w:top="0" w:bottom="0" w:left="0" w:right="0" w:header="0" w:footer="0"/>'
    + '</w:sectPr></w:pPr></w:p>';
  const front = coverSection('frontcover-image');
  if (front) {
    coverPages.push('front');
    bodyParts.push(para('Normal', pictureRun(front.rid, front.n, front.cx, front.cy, 'Front cover'),
      '<w:spacing w:before="0" w:after="0" w:line="240" w:lineRule="auto"/>'));
    bodyParts.push(coverBleedSect(front));
  }
  if (effMeta.title && r['titleBlock.layout'] !== 'none') {
    bodyParts.push(textPara('title', String(effMeta.title)));
    if (author && r['titleBlock.showAuthor']) bodyParts.push(textPara('author', author));
  }
  // after-title declared blocks (a patent's inventors) ride the text flow
  const emitDeclared = (place) => {
    for (const b of declared) {
      if (BUILTIN_BLOCKS.includes(b.name)) continue; // routed via the meta path
      if (b.place !== place) continue;
      const nodes = extracted.get(b.name);
      if (!nodes || !nodes.length) continue;
      for (const c of nodes) {
        if (c.type === 'paragraph') bodyParts.push(para('Normal', runsOf(c.content, r, basePt)));
        else dropped.add(`${b.name} image`);
      }
    }
  };
  emitDeclared('after-title');
  if (effMeta.abstract && r['abstract.layout'] !== 'none') {
    bodyParts.push(textPara('abstractLabel', r['abstract.label']));
    for (const line of String(effMeta.abstract).split('\n')) bodyParts.push(textPara('abstract', line));
  }
  if (effMeta.keywords && r['keywords.layout'] !== 'none') {
    const kw = Array.isArray(effMeta.keywords) ? effMeta.keywords.join(r['keywords.joiner'] || ', ') : String(effMeta.keywords);
    bodyParts.push(textPara('keywords', `${r['keywords.label']}${r['keywords.separator']}${kw}`));
  }
  emitDeclared('front');
  if (BREAK_TW[r['titleBlock.breakAfter']] && effMeta.title) bodyParts.push(pageBreak());
  // A Word TOC is a FIELD: it updates itself when the reader opens the file,
  // which is the only honest way to carry a contents page into an editable
  // document (a frozen list would drift on the first edit).
  if (r['toc.enabled']) {
    bodyParts.push(textPara('heading1', String(r['toc.title'] || 'Contents')));
    bodyParts.push(para('Normal',
      '<w:r><w:fldChar w:fldCharType="begin" w:dirty="true"/></w:r>'
      + `<w:r><w:instrText xml:space="preserve"> TOC \\o "1-${Math.max(1, Math.round(r['toc.depth'] || 3))}" \\h \\z \\u </w:instrText></w:r>`
      + '<w:r><w:fldChar w:fldCharType="separate"/></w:r>'
      + '<w:r><w:t xml:space="preserve">Right-click and choose Update Field to build the contents.</w:t></w:r>'
      + '<w:r><w:fldChar w:fldCharType="end"/></w:r>'));
    bodyParts.push(pageBreak());
  }

  // ordered lists number by INSTANCE: every top-level ordered list gets its
  // own w:num (restarting at its `start`); nested ordered lists ride the
  // instance of the list they sit in, Word restarts sub-levels on its own
  const listInstances = [];
  const emitList = (n, depth, inherited) => {
    let numId = 1;
    if (n.type === 'orderedList') {
      if (inherited) numId = inherited;
      else {
        numId = 10 + listInstances.length;
        listInstances.push({ numId, start: (n.attrs && n.attrs.start) || 1 });
      }
    }
    for (const li of n.content || []) {
      const checked = li.attrs && li.attrs.checked;
      let first = true;
      for (const c of li.content || []) {
        if (c.type === 'paragraph') {
          const runs = runsOf(c.content, r, basePt, ctx);
          if (n.type === 'taskList') {
            // a checkbox content control: the paragraph keeps the list indent
            // without a bullet, and the box is Word's own, not a glyph
            bodyParts.push(para('list', checkboxSdt(!!checked) + runs,
              `<w:ind w:left="${720 * (Math.min(depth, LIST_DEPTH) + 1)}"/>`));
          } else if (first) bodyParts.push(listPara(runs, numId, depth));
          else bodyParts.push(para('list', runs, `<w:ind w:left="${720 * (Math.min(depth, LIST_DEPTH) + 1)}"/>`));
          first = false;
        } else if (c.type === 'bulletList' || c.type === 'orderedList' || c.type === 'taskList') {
          emitList(c, depth + 1, n.type === 'orderedList' && c.type === 'orderedList' ? numId : null);
        } else emit(c);
      }
    }
  };
  /**
   * A paragraph carrying {#kind:label} for a registry domain is a MEMBER of
   * that domain, and the anchor is addressing rather than prose: it never
   * survives into the output. Where the member's number lands is `numberAt`:
   * head (default) prefixes it to the block, so a claim written with a
   * trailing anchor still reads "1. A method comprising..."; anchor renders it
   * exactly where it sits, for numbers that belong mid-sentence. Whitespace on
   * both sides is consumed and re-emitted so an anchor may sit leading,
   * trailing or mid-sentence without leaving a doubled or missing gap. Mirrors
   * the typeset path in typst.js block() — the two MUST agree or Word and the
   * PDF number the same claim differently.
   * @returns {{ content: any[], prefix: string }}
   */
  const domainParagraph = (content) => {
    let prefix = '';
    if (!content || !content.length) return { content, prefix };
    const out = content.map((node) => {
      if (node.type !== 'text' || !node.text || node.text.indexOf('{#') === -1) return node;
      const text = node.text.replace(
        /([ \t]*)\{#([a-z][a-z0-9-]*):([A-Za-z0-9_-]+)\}([ \t]*)/g,
        (full, ws, kind, label, ws2) => {
          const d = capDomains[kind];
          const hit = domainMap[kind + ':' + label];
          if (BUILTIN_KINDS.has(kind) || !d || !hit || !d.block) return ws2;
          const num = String(d.block).replace('n', String(hit.n));
          if (d.numberAt === 'anchor') return ws + num.replace(/\s+$/, '') + ws2;
          if (!prefix) prefix = num;
          return ws2;
        },
      );
      return text === node.text ? node : { ...node, text };
    });
    if (prefix && out.length) {
      const i = out.findIndex((x) => x.type === 'text' && x.text);
      if (i >= 0) out[i] = { ...out[i], text: out[i].text.replace(/^[ \t]+/, '') };
    }
    return { content: out, prefix };
  };
  const emit = (n, next, numbered) => {
    switch (n.type) {
      case 'paragraph': {
        const dp = domainParagraph(n.content);
        let pre = dp.prefix
          ? `<w:r><w:t xml:space="preserve">${xesc(dp.prefix)}</w:t></w:r>` : '';
        const hasText = (dp.content || []).some((c) => (c.text || '').trim() || c.type !== 'text');
        if (paraEnabled && numbered && !paraSuspended && hasText) {
          paraNum += 1;
          const tag = paraFmt.replace('n', String(paraNum).padStart(paraPad, '0'));
          pre = `<w:r><w:rPr><w:b/></w:rPr><w:t xml:space="preserve">${xesc(tag)} </w:t></w:r>` + pre;
        }
        bodyParts.push(para('Normal', pre + runsOf(dp.content, r, basePt, ctx)));
        break;
      }
      case 'heading': {
        capHeading(n);
        // Word's ladder is Title + Heading 1…: a document whose `#` became
        // the title has its `##` sections at Word's Heading 1, so the styles
        // are RELATIVE to the shallowest body heading (capMin), not absolute
        const lvl = Math.max(1, Math.min(((n.attrs && n.attrs.level) || 1) - capMin + 1, 6));
        const marks = headingMarks((n.content || []).map((c) => c.text || '').join(''));
        // markers are addressing, not prose: strip them from the runs
        let content = n.content;
        if (marks.unnumbered || marks.unlisted || marks.label) {
          content = (n.content || [])
            .map((c) => (c.type === 'text' ? { ...c, text: stripHeadingMarks(c.text || '') } : c))
            .filter((c) => c.type !== 'text' || c.text.trim());
          const last = content[content.length - 1];
          if (last && last.type === 'text') content[content.length - 1] = { ...last, text: last.text.replace(/\s+$/, '') };
          const first = content[0];
          if (first && first.type === 'text') content[0] = { ...first, text: first.text.replace(/^\s+/, '') };
        }
        let pr = '';
        // numId 0 cancels the ladder the Heading style carries
        if (marks.unnumbered) pr += `<w:numPr><w:ilvl w:val="${lvl - 1}"/><w:numId w:val="0"/></w:numPr>`;
        // the TOC field collects by OUTLINE LEVEL, so demoting this paragraph
        // to body level is what keeps it out of the table of contents
        if (marks.unlisted) pr += '<w:outlineLvl w:val="9"/>';
        // paraProps already breaks before every top-level heading when
        // headings.breakBefore is set; this is the per-SECTION override, which
        // is how a patent puts Claims, Abstract and Drawings each on a fresh
        // sheet without breaking before every other heading.
        const secPol = sectionPolicy[secLabels.get(n)] || {};
        if (secPol.paragraphNumbers === false) paraSuspended = true;
        else if (lvl <= 2) paraSuspended = false;
        const secBrk = secPol.break;
        if (secBrk && secBrk !== 'none' && bodyParts.length) pr += '<w:pageBreakBefore/>';
        // a labelled heading is a cross-reference TARGET: the bookmark the REF
        // fields point at has to exist, or Word shows "Error! Reference source
        // not found" — and the label rides back in through the import
        const hruns = runsOf(content, r, basePt, ctx);
        bodyParts.push(para(`Heading${lvl}`, marks.label ? marked(`sec:${marks.label}`, hruns) : hruns, pr));
        break;
      }
      case 'pageBreak':
        bodyParts.push(pageBreak());
        break;
      case 'bulletList':
      case 'orderedList':
      case 'taskList':
        emitList(n, 0);
        break;
      case 'blockquote':
        for (const c of n.content || []) {
          if (c.type === 'paragraph') bodyParts.push(para('blockquote', runsOf(c.content, r, basePt, ctx)));
          else emit(c);
        }
        break;
      case 'codeBlock': {
        // one paragraph per line: a single run with newlines collapses in Word
        const lines = (n.content || []).map((c) => c.text || '').join('').split('\n');
        for (const line of lines) bodyParts.push(textPara('codeBlock', line));
        if (next && next.type === 'codeCaption') {
          const ca = next.attrs || {};
          bodyParts.push(captionPara('lst', 'Listing', ca.caption || '', ca.label));
        }
        break;
      }
      case 'image':
      case 'docFigure': {
        const a = n.attrs || {};
        const run = picture(a);
        if (run) bodyParts.push(centered('Normal', run));
        else dropped.add('image (source unavailable)');
        const cap = a.caption || a.alt;
        if (n.type === 'docFigure') bodyParts.push(captionPara('fig', 'Figure', cap || '', a.label));
        else if (cap) bodyParts.push(captionPara('fig', 'Figure', cap, a.label));
        break;
      }
      case 'table': {
        bodyParts.push(tableXml(n, r, basePt, ctx, textWidthTw));
        if (next && next.type === 'tableCaption') {
          const ca = next.attrs || {};
          bodyParts.push(captionPara('tbl', 'Table', ca.caption || '', ca.label));
        }
        break;
      }
      case 'tableCaption':
      case 'codeCaption':
        break; // consumed by the block they follow
      case 'blockMath': {
        const a = n.attrs || {};
        counters.eq += 1;
        const body = mathRuns(a.latex || '', approximated);
        // the number rides at the right margin, as it does on the page
        const numbered = `${body}<w:r><w:tab/></w:r>`
          + `<w:r><w:t xml:space="preserve">(${counters.eq})</w:t></w:r>`;
        const inner = a.label ? marked(`eq:${a.label}`, numbered) : numbered;
        bodyParts.push(para('Normal', inner,
          `<w:tabs><w:tab w:val="right" w:pos="${textWidthTw}"/></w:tabs><w:jc w:val="center"/>`));
        break;
      }
      case 'footnoteDef': break; // emitted into footnotes.xml at its reference
      case 'horizontalRule':
        bodyParts.push(para('Normal', '', '<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="B0B0B0"/></w:pBdr>'));
        break;
      case 'marginNote':
        // Word has no floating margin note; the editor's own model (an
        // in-flow styled block) is the honest lowering.
        approximated.add('margin notes (in the text flow)');
        for (const c of n.content || []) {
          if (c.type === 'paragraph') bodyParts.push(para('marginNote', runsOf(c.content, r, basePt, ctx)));
          else emit(c);
        }
        break;
      default:
        dropped.add(n.type);
    }
  };
  for (let i = 0; i < blocks.length; i++) {
    // a heading marked with a declared callout kind takes its whole section
    const n = blocks[i];
    if (n && n.type === 'heading' && Object.keys(callouts).length) {
      const cmarks = headingMarks((n.content || []).map((c) => c.text || '').join(''));
      const ckind = calloutKindOf(cmarks, callouts, { labelMatch: r['blocks.labelMatch'] !== false });
      if (ckind) {
        const cfg = calloutConfig(ckind, callouts, cmarks.params);
        const clvl = Math.max(1, (n.attrs && n.attrs.level) || 1);
        const { end: j, next: jn } = sectionEnd(blocks, i, clvl);
        const outer = bodyParts.length;
        const title = cfg.titleCase === 'upper' ? String(cmarks.title).toUpperCase() : cmarks.title;
        const lead = cfg.label && cfg.numbered ? cfg.label + ' ' : (cfg.label && !title ? cfg.label : '');
        if (lead || title) {
          bodyParts.push(textPara('Normal', lead + title,
            `<w:rPr><w:b/>${wxcolor(cfg.accent) ? `<w:color w:val="${wxcolor(cfg.accent)}"/>` : ''}</w:rPr>`));
        }
        for (let k = i + 1; k < j; k++) emit(blocks[k], blocks[k + 1], true);
        const inner = bodyParts.splice(outer).join('');
        bodyParts.push(calloutTableXml(cfg, inner, textWidthTw));
        i = jn - 1;
        continue;
      }
    }
    emit(blocks[i], blocks[i + 1], true);
  }
  emitDeclared('back');

  // the reference list the document's citations point at
  const cited = refList.filter((x) => x && (scan.citeOrder.includes(x.id) || r['cite.include'] === 'always'));
  if (cited.length && r['cite.include'] !== 'never') {
    bodyParts.push(textPara('heading1', 'References'));
    for (const line of bibliographyEntries(cited, citeStyle, scan.citeOrder)) {
      bodyParts.push(textPara('bibliography', line));
    }
  }
  const back = coverSection('backcover-image');
  if (back) {
    coverPages.push('back');
    bodyParts.push(coverBleedSect(back));
    bodyParts.push(para('Normal', pictureRun(back.rid, back.n, back.cx, back.cy, 'Back cover'),
      '<w:spacing w:before="0" w:after="0" w:line="240" w:lineRule="auto"/>'));
  }

  // footnotes.xml — the two separators Word requires, then the notes in the
  // order their references appeared
  const noteParts = [...noteIds.entries()].map(([defId, id]) => {
    const runs = runsOf(noteDefs.get(defId), r, basePt, ctx);
    return `<w:footnote w:id="${id}"><w:p><w:pPr><w:pStyle w:val="footnote"/></w:pPr>`
      + `<w:r><w:rPr><w:vertAlign w:val="superscript"/></w:rPr><w:footnoteRef/></w:r>`
      + `<w:r><w:t xml:space="preserve"> </w:t></w:r>${runs}</w:p></w:footnote>`;
  }).join('');
  const footnotesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:footnotes xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"
  xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"
  xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"
  xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"
  xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"
  xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml"
  mc:Ignorable="w14">
  <w:footnote w:type="separator" w:id="-1"><w:p><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr><w:r><w:separator/></w:r></w:p></w:footnote>
  <w:footnote w:type="continuationSeparator" w:id="0"><w:p><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr><w:r><w:continuationSeparator/></w:r></w:p></w:footnote>
  ${noteParts}
</w:footnotes>`;

  const [pw, ph] = PAGE_TWIPS[r['page.size']] || PAGE_TWIPS.a4;

  // ---- page furniture: running head, page number, image bands ------------
  // Word keeps these in their own parts, and the first page gets an EMPTY
  // pair so a cover or title page carries no number and no head — the same
  // rule the typeset paper follows.
  const hfParts = [];
  const hfRefs = [];
  const bandPicture = (name, heightTw) => {
    const nodes = extracted.get(name);
    if (!nodes || !nodes.length) return null;
    const node = nodes.find((c) => (c.type === 'image' || c.type === 'docFigure') && c.attrs && c.attrs.src);
    if (!node) return null;
    const rid = addImage(node.attrs.src);
    if (!rid) return null;
    picSeq += 1;
    const cx = textWidthEmu;
    const img = imageOf(node.attrs.src);
    const cy = Math.min(heightTw * EMU_PER_TWIP, Math.round(cx * ((img.h || 1) / (img.w || 1))));
    return pictureRun(rid, picSeq, cx, cy, `Band ${picSeq}`);
  };
  const pageField = (align) => para('pageNumber',
    '<w:r><w:fldChar w:fldCharType="begin"/></w:r>'
    + '<w:r><w:instrText xml:space="preserve"> PAGE </w:instrText></w:r>'
    + '<w:r><w:fldChar w:fldCharType="separate"/></w:r>'
    + '<w:r><w:t>1</w:t></w:r>'
    + '<w:r><w:fldChar w:fldCharType="end"/></w:r>', `<w:jc w:val="${align}"/>`);
  const hfPart = (kind, type, inner) => {
    const idx = hfParts.length + 1;
    const tag = kind === 'header' ? 'hdr' : 'ftr';
    const name = `${kind}${idx}.xml`;
    hfParts.push({
      name: `word/${name}`,
      kind,
      text: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:${tag} xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"
  xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"
  xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"
  xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"
  xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"
  xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml"
  mc:Ignorable="w14">${inner || '<w:p/>'}</w:${tag}>`,
    });
    hfRefs.push(`<w:${kind}Reference w:type="${type}" r:id="${addRel(kind, name)}"/>`);
  };
  const headBandRun = bandPicture('header-image', twips(r['page.margin.top'], 68));
  const footBandRun = bandPicture('footer-image', twips(r['page.margin.bottom'], 68));
  const runHead = r['slot.runningHead'] && r['slot.runningHead'] !== 'none' && effMeta.title
    ? textPara('runningHead', String(effMeta.title)) : '';
  const numAlign = String(r['page.numbering.align'] || 'bottom-center');
  const numEdge = numAlign.startsWith('top') ? 'header' : 'footer';
  const numJc = numAlign.endsWith('left') ? 'start' : numAlign.endsWith('right') || numAlign.endsWith('outer') ? 'end' : 'center';
  const numbered = r['page.numbering.main'] !== 'none';
  const headerBody = (headBandRun ? centered('Normal', headBandRun) : '')
    + (runHead || '') + (numbered && numEdge === 'header' ? pageField(numJc) : '');
  const footerBody = (footBandRun ? centered('Normal', footBandRun) : '')
    + (numbered && numEdge === 'footer' ? pageField(numJc) : '');
  if (headerBody) hfPart('header', 'default', headerBody);
  if (footerBody) hfPart('footer', 'default', footerBody);
  // front matter that owns its pages stays bare
  const suppressFirst = !!(coverPages.length || (BREAK_TW[r['titleBlock.breakAfter']] && effMeta.title));
  if (suppressFirst && (headerBody || footerBody)) {
    if (headerBody) hfPart('header', 'first', '<w:p/>');
    if (footerBody) hfPart('footer', 'first', '<w:p/>');
  }
  const startAt = Math.max(1, Math.round(r['page.numbering.start'] ?? 1));
  const sect = `<w:sectPr>
    ${hfRefs.join('\n    ')}
    <w:pgSz w:w="${pw}" w:h="${ph}"/>
    <w:pgMar w:top="${twips(r['page.margin.top'], 68)}" w:bottom="${twips(r['page.margin.bottom'], 68)}" w:left="${twips(r['page.margin.left'], 62)}" w:right="${twips(r['page.margin.right'], 62)}" w:header="720" w:footer="720"/>
    ${r['page.columns'] > 1 ? `<w:cols w:num="${r['page.columns']}" w:space="${twips(r['page.columnGap'], 18)}"/>` : ''}
    ${numbered ? `<w:pgNumType w:fmt="${T_DOCX_NUMFMT[r['page.numbering.main']] || 'decimal'}" w:start="${startAt}"/>` : ''}
    ${suppressFirst ? '<w:titlePg/>' : ''}
  </w:sectPr>`;

  const numberingRel = addRel('numbering', 'numbering.xml');
  const footnotesRel = addRel('footnotes', 'footnotes.xml');
  const settingsRel = addRel('settings', 'settings.xml');
  const fontTableRel = addRel('fontTable', 'fontTable.xml');
  void numberingRel; void footnotesRel; void settingsRel; void fontTableRel;

  // ---- comments.xml (+ commentsExtended.xml for replies and resolved state)
  const anchoredComments = wordComments.filter((c) => anchoredIds.has(c.root == null ? c.id : c.root));
  if (wordComments.length > anchoredComments.length) approximated.add('comments whose text is gone (left out)');
  const commentParts = [];
  if (anchoredComments.length) {
    let paraSeq = 0;
    const lastParaId = new Map();
    const initialsOf = (name) => String(name || '').split(/\s+/).filter(Boolean).map((w) => w[0]).join('').toUpperCase().slice(0, 3) || 'R';
    const entries = anchoredComments.map((c) => {
      const name = (c.by && c.by.name) || 'Reviewer';
      const lines = String(c.text || '').split('\n');
      const paras = lines.map((line, i) => {
        paraSeq += 1;
        const pid = paraIdOf(paraSeq);
        lastParaId.set(c.id, pid);
        return `<w:p w14:paraId="${pid}"><w:pPr><w:pStyle w:val="CommentText"/></w:pPr>`
          + (i === 0 ? '<w:r><w:rPr><w:rStyle w:val="CommentReference"/></w:rPr><w:annotationRef/></w:r>' : '')
          + `<w:r><w:t xml:space="preserve">${xesc(line)}</w:t></w:r></w:p>`;
      }).join('');
      return `<w:comment w:id="${c.id}" w:author="${xesc(name)}" w:date="${isoDate(c.ts)}" w:initials="${xesc(initialsOf(name))}">${paras}</w:comment>`;
    }).join('\n  ');
    commentParts.push({
      name: 'word/comments.xml',
      contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.comments+xml',
      text: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:comments xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"
  xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"
  xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"
  xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"
  xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml"
  mc:Ignorable="w14">
  ${entries}
</w:comments>`,
    });
    const ext = anchoredComments.map((c) => `<w15:commentEx w15:paraId="${lastParaId.get(c.id)}"`
      + (c.root != null ? ` w15:paraIdParent="${lastParaId.get(c.root)}"` : '')
      + ` w15:done="${c.done ? 1 : 0}"/>`).join('\n  ');
    commentParts.push({
      name: 'word/commentsExtended.xml',
      contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.commentsExtended+xml',
      text: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w15:commentsEx xmlns:w15="http://schemas.microsoft.com/office/word/2012/wordml">
  ${ext}
</w15:commentsEx>`,
    });
    addRel('comments', 'comments.xml');
    rels.push({ id: `rId${relSeq += 1}`, fullType: 'http://schemas.microsoft.com/office/2011/relationships/commentsExtended', target: 'commentsExtended.xml' });
  }

  // EMBEDDED FACES: every family the styles name, carried inside the package
  // so the file looks the same on a machine that has never seen the font.
  const fontParts = [];
  const fontEntries = [];
  for (const f of (fonts && fonts.length ? fonts : [])) {
    if (!f || !f.family || !f.regular) continue;
    const guid = fontKeyFor(f.family);
    const faces = [];
    const put = (bytes, tag) => {
      const name = `fonts/font${fontParts.length + 1}.odttf`;
      fontParts.push({ name: `word/${name}`, data: obfuscateFont(bytes, guid) });
      faces.push(`<w:${tag} r:id="${addRel('font', name)}" w:fontKey="${guid}" w:subsetted="0"/>`);
    };
    put(f.regular, 'embedRegular');
    if (f.bold) put(f.bold, 'embedBold');
    if (f.italic) put(f.italic, 'embedItalic');
    fontEntries.push(`<w:font w:name="${xesc(f.family)}"><w:charset w:val="00"/>`
      + '<w:family w:val="auto"/><w:pitch w:val="variable"/>'
      + `${faces.join('')}</w:font>`);
  }
  const fontTableXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:fonts xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"
  xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  ${fontEntries.join('\n  ')}
</w:fonts>`;
  // Word only USES the embedded faces when the document asks it to.
  const settingsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:settings xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  ${fontEntries.length ? '<w:embedTrueTypeFonts/><w:saveSubsetFonts w:val="false"/>' : ''}
  <w:defaultTabStop w:val="720"/>
  <w:compat><w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/></w:compat>
</w:settings>`;

  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"
  xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"
  xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"
  xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"
  xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"
  xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml"
  mc:Ignorable="w14">
  <w:body>
    ${bodyParts.join('\n    ')}
    ${sect}
  </w:body>
</w:document>`;

  const REL_BASE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/';
  const relsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
${rels.map((x) => `  <Relationship Id="${x.id}" Type="${x.fullType || REL_BASE + x.type}" Target="${xesc(x.target)}"${x.mode ? ` TargetMode="${x.mode}"` : ''}/>`).join('\n')}
</Relationships>`;

  const mediaExts = [...new Set(media.map((m) => m.ext))];
  // Word shows these in File → Properties; without them the export is anonymous
  const nowIso = '2026-01-01T00:00:00Z'; // fixed: a byte-identical export is diffable
  const docPropsCore = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties"
  xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/"
  xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
  <dc:title>${xesc(effMeta.title || '')}</dc:title>
  <dc:creator>${xesc(author || '')}</dc:creator>
  <cp:lastModifiedBy>${xesc(author || '')}</cp:lastModifiedBy>
  ${effMeta.keywords ? `<cp:keywords>${xesc(Array.isArray(effMeta.keywords) ? effMeta.keywords.join(', ') : String(effMeta.keywords))}</cp:keywords>` : ''}
  ${effMeta.abstract ? `<dc:description>${xesc(String(effMeta.abstract).slice(0, 500))}</dc:description>` : ''}
  <dcterms:created xsi:type="dcterms:W3CDTF">${nowIso}</dcterms:created>
  <dcterms:modified xsi:type="dcterms:W3CDTF">${nowIso}</dcterms:modified>
</cp:coreProperties>`;
  const docPropsApp = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties">
  <Application>Robutler Docs</Application>
</Properties>`;
  const files = [
    { name: '[Content_Types].xml', text: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
${mediaExts.map((e) => `  <Default Extension="${e}" ContentType="${MIME_BY_EXT[e] || 'image/png'}"/>`).join('\n')}
${fontParts.length ? '  <Default Extension="odttf" ContentType="application/vnd.openxmlformats-officedocument.obfuscatedFont"/>' : ''}
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
  <Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/>
  <Override PartName="/word/footnotes.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footnotes+xml"/>
  <Override PartName="/word/settings.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml"/>
  <Override PartName="/word/fontTable.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.fontTable+xml"/>
  <Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>
  <Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>
${hfParts.map((h) => `  <Override PartName="/${h.name}" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.${h.kind}+xml"/>`).join('\n')}
${commentParts.map((c) => `  <Override PartName="/${c.name}" ContentType="${c.contentType}"/>`).join('\n')}
</Types>` },
    { name: '_rels/.rels', text: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>
  <Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/>
</Relationships>` },
    { name: 'docProps/core.xml', text: docPropsCore },
    { name: 'docProps/app.xml', text: docPropsApp },
    { name: 'word/_rels/document.xml.rels', text: relsXml },
    { name: 'word/styles.xml', text: stylesXml(r) },
    { name: 'word/numbering.xml', text: numberingXml(r, listInstances) },
    ...commentParts.map((c) => ({ name: c.name, text: c.text })),
    { name: 'word/footnotes.xml', text: footnotesXml },
    { name: 'word/settings.xml', text: settingsXml },
    { name: 'word/fontTable.xml', text: fontTableXml },
    { name: 'word/document.xml', text: documentXml },
    ...hfParts.map((h) => ({ name: h.name, text: h.text })),
    ...media.map((m) => ({ name: m.name, text: m.data })),
    ...fontParts.map((f) => ({ name: f.name, text: f.data })),
  ];
  return { docx: zipStored(files), dropped: [...dropped].sort(), approximated: [...approximated].sort() };
}

/** id → definition inline content (footnoteDef nodes live inline at their
 *  refs in the editor model; Word wants them in their own part). */
function collectFootnoteDefs(pmJson) {
  const defs = new Map();
  const visit = (n) => {
    if (n.type === 'footnoteDef' && n.attrs && n.attrs.id) defs.set(n.attrs.id, n.content || []);
    (n.content || []).forEach(visit);
  };
  ((pmJson && pmJson.content) || []).forEach(visit);
  return defs;
}
