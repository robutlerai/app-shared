/**
 * Document format schema — the declarative vocabulary
 * (docs/internal/architecture/document-format-schema.md).
 *
 * Config is a FLAT map of dotted string keys to typed scalars:
 * 'page.margin.left' is ONE key, not three levels. Namespace depth is free,
 * data depth is forbidden — so there is exactly one merge level
 * (Object.assign, last writer wins per key) and exactly one reset operation
 * (delete the key).
 *
 * ZERO IMPORTS, by rule: this module is read by typst.js and latex.js, which
 * have zero imports and zero nondeterminism and are node-testable for exactly
 * that reason — an import here would infect both serializers and the golden
 * harness.
 *
 * Key classes (the class is the key's SPELLING, not a maintained list):
 *   content   title author abstract keywords references — bare, never folded
 *   binding   template — bare string = built-in; mapping = pinned third party
 *   self      publish.* agent.* — describe the ARTIFACT, read from a layer's
 *             own map, never folded
 *   derived   layoutCache — machine-written (page-count hint), never folded
 *   config    every other dotted key — inherited through the fold
 *
 * Value kinds: length | ratio | enum | color | font | flag, inert text | label,
 * container list. Null is a PATCH VERB (delete), never a legal file value.
 */

/* ------------------------------------------------------------ key classes -- */

export const CONTENT_KEYS = ['title', 'author', 'abstract', 'keywords', 'references'];
export const DERIVED_KEYS = ['layoutCache'];
export const SELF_PREFIXES = ['publish.', 'agent.'];

/** Retired spellings → the named replacement `check` reports. */
export const RETIRED = {
  layout: { replacement: 'template (and editor.defaultView for the view)', severity: 'error' },
  styles: { replacement: 'style.<element>.<property> dotted keys (sizes need a unit)', severity: 'error' },
  numberSections: { replacement: "headings.numbering: [arabic]", severity: 'error' },
  keepTablesWhole: { replacement: "table.breakInside: avoid", severity: 'error' },
  appearance: { replacement: 'editor.sheet', severity: 'warn' },
  citationStyle: { replacement: "cite.style (author-year → apa)", severity: 'error' },
};

/* ------------------------------------------------------------- the schema -- */

const ENUM = (values, dflt, extra) => ({ kind: 'enum', values, default: dflt, ...(extra || {}) });
const LEN = (dflt, extra) => ({ kind: 'length', default: dflt, ...(extra || {}) });
const RATIO = (dflt, extra) => ({ kind: 'ratio', default: dflt, ...(extra || {}) });
const FLAG = (dflt) => ({ kind: 'flag', default: dflt });
const TEXT = (dflt) => ({ kind: 'text', default: dflt });
const FONT = (dflt) => ({ kind: 'font', default: dflt });
const COLOR = (dflt) => ({ kind: 'color', default: dflt });
const LIST = (of, dflt) => ({ kind: 'list', of, default: dflt });

const BREAK_ENUM = ['none', 'page', 'page-weak', 'odd-page'];
/** How far a band runs past the text block: to the top paper edge, the bottom
 *  one, or over the whole sheet. Always full WIDTH — a bleed that stopped at a
 *  side margin would just be a wide block. */
const BLEED_ENUM = ['none', 'top', 'bottom', 'full'];

/** Fixed config keys (style.* is generated below). */
const CONFIG = {
  // ── template lineage: which SHELF template this document's look came from
  //    (the slug of its name). Written when a gallery card is applied, cleared
  //    with the config layer on any other pick; travels into saved templates
  //    as lineage. Pure data — no renderer reads it. ────────────────────────
  'template.origin': TEXT(''),
  // ── page — emit: always (geometry must be stated; nothing downstream may
  //    override it silently) ─────────────────────────────────────────────────
  // Trade and TEXTBOOK trims have no Typst paper name, so the renderer
  // resolves these to an explicit width/height (T_TRIM in typst.js).
  // `page.width`/`page.height` still win when a document sets its own.
  'page.size': ENUM(['a3', 'a4', 'a5', 'a6', 'b5', 'us-letter', 'us-legal', 'us-tabloid', 'us-executive',
    'textbook', 'textbook-wide', 'crown-quarto', 'royal-octavo', 'trade-6x9'], 'a4', { emit: 'always' }),
  // custom trim: journals and novels are often cut to a size no standard
  // names (ACM acmsmall is 6.75in x 10in). Both set → they win over page.size.
  'page.width': TEXT('none'),
  'page.height': TEXT('none'),
  'page.margin.top': LEN('2.4cm', { abs: true, emit: 'always' }),
  'page.margin.bottom': LEN('2.4cm', { abs: true, emit: 'always' }),
  'page.margin.left': LEN('2.2cm', { abs: true, emit: 'always' }),
  'page.margin.right': LEN('2.2cm', { abs: true, emit: 'always' }),
  'page.margin.inner': TEXT('none'), // 'none' | length — XOR with left/right
  'page.margin.outer': TEXT('none'),
  'page.sides': ENUM(['one', 'two'], 'one'),
  'page.binding': LEN('0pt', { abs: true }),
  'page.columns': RATIO(1, { int: true, emit: 'always' }),
  'page.columnGap': LEN('1.2em'),
  'page.numbering.main': ENUM(['none', 'arabic', 'roman-lower', 'roman-upper', 'alpha-lower', 'alpha-upper'], 'arabic', { emit: 'always' }),
  'page.numbering.front': ENUM(['none', 'arabic', 'roman-lower', 'roman-upper'], 'none'),
  'page.numbering.restart': FLAG(false),
  // The number the first NUMBERED page carries. Front matter that owns its own
  // pages (a cover, a title page) prints no number at all, so this is the first
  // page of the body. 1 unless a template or the document says otherwise.
  'page.numbering.start': RATIO(1, { int: true }),
  'page.numbering.align': ENUM(['bottom-center', 'bottom-outer', 'bottom-left', 'bottom-right', 'top-center', 'top-outer'], 'bottom-center'),
  // A running FOOT that names where you are: verso carries the chapter, recto
  // the section, each with the page number at the outer edge. A bare digit in
  // the corner tells a reader nothing about the book they are holding.
  'page.runningFoot': ENUM(['none', 'chapter-section'], 'none'),
  'page.marginNotes': ENUM(['none', 'outer', 'inner'], 'none'),
  // Name matching: a heading whose text IS a declared block's name binds to it
  // without a marker (`### Abstract` = `### Abstract {:::abstract}`). On by
  // default; turn it off when a chapter legitimately needs that word as a
  // plain section title.
  'blocks.labelMatch': FLAG(true),
  'page.marginNoteWidth': LEN('2.4cm', { abs: true }),

  // ── headings ──────────────────────────────────────────────────────────────
  // ONE SCHEME PER LEVEL; the LAST scheme repeats for every deeper level
  // ([] disables). [arabic] lowers to Typst "1.1" (repeat needs the separator
  // spelled); [upper-roman, upper-alpha, arabic] + suffix "." → "I.A.1.".
  'headings.numbering': LIST('enum', []),
  'headings.numberSeparator': TEXT('.'),
  'headings.numberSuffix': TEXT(''),
  // First section number. Counters start at 1 everywhere by default; a
  // template or document may say otherwise (0 for a "Chapter 0" preface).
  'headings.numberStart': RATIO(1, { int: true }),
  'headings.topLevel': ENUM(['part', 'chapter', 'section'], 'section'),
  'headings.breakBefore': ENUM(BREAK_ENUM, 'none'),
  // shallowest: rebase levels on the shallowest heading in the doc (Typst
  // behaviour today); absolute: use authored levels (LaTeX behaviour today —
  // divergence #6, now a declared choice instead of an accident).
  'headings.rebase': ENUM(['shallowest', 'absolute'], 'shallowest'),
  // IEEE prints only a heading's OWN counter ("II.", then "A.", then "a)")
  // rather than the full path ("II.A.1") — the difference between
  // numberScope path (default) and deepest.
  'headings.numberScope': ENUM(['path', 'deepest'], 'path'),
  // per-level suffixes; the last entry repeats. IEEE: [".", ".", ")"].
  // Empty falls back to headings.numberSuffix for every level.
  'headings.numberSuffixes': LIST('text', []),
  'headings.numberGap': LEN('0.4em'),
  // levels >= this render RUN-IN (the heading opens the paragraph):
  // IEEE's level 3 is "a) _Body:_ text follows". 0 disables.
  // Division OPENERS: the levels that get a book-style opener (an eyebrow line
  // naming the division and its number, then the title). 1 = chapters only;
  // 2 adds the lesson opener a school textbook prints.
  'headings.openerLevels': RATIO(1, { int: true }),
  // The word each opener level prints above the title ("Chapter", "Lesson").
  'headings.openerWords': LIST('text', []),
  'headings.openerSink': LEN('3.2cm'),
  'headings.openerGap': LEN('1.3cm'),
  // 'plain' prints the eyebrow as tracked caps; 'badge' sets the number in a
  // filled rounded chip, the way a lesson number sits in a textbook.
  'headings.openerStyle': ENUM(['plain', 'badge', 'band'], 'plain'),
  // `band` only: the strip's depth and the colour of the numeral's ring
  'headings.openerBandHeight': LEN('3.4cm'),
  'headings.openerRingColor': COLOR('auto'),
  'headings.runInFrom': RATIO(0, { int: true }),
  'headings.runInSuffix': TEXT(':'),

  // ── title block: layout × span × breakAfter, three orthogonal axes ────────
  'titleBlock.layout': ENUM(['none', 'centered', 'flush-left'], 'centered'),
  'titleBlock.span': ENUM(['column', 'page'], 'column'),
  'titleBlock.breakAfter': ENUM(BREAK_ENUM, 'none'),
  'titleBlock.showAuthor': FLAG(true),
  'titleBlock.authorLayout': ENUM(['inline', 'stacked'], 'stacked'),
  'titleBlock.authorJoiner': TEXT(', '),
  'titleBlock.gapAfterTitle': LEN('4pt'),
  'titleBlock.gapAfterBlock': LEN('12pt'),
  'titleBlock.fallbackTitle': TEXT(''),
  // arXiv-preprint furniture: 2pt rules above and below the title, and a
  // small-caps line under it ("A Preprint")
  'titleBlock.rules': FLAG(false),
  'titleBlock.subtitle': TEXT(''),

  // ── abstract + keywords: one sub-shape, used twice ────────────────────────
  'abstract.layout': ENUM(['none', 'inset-block', 'run-in', 'centered-heading'], 'inset-block'),
  'abstract.label': TEXT('Abstract'),
  'abstract.separator': TEXT(' — '),
  'abstract.indent': LEN('1.4em'),
  'abstract.gapAfterLabel': LEN('0pt'),
  'abstract.gapAfter': LEN('12pt'),
  'abstract.breakAfter': ENUM(BREAK_ENUM, 'none'),
  'keywords.layout': ENUM(['none', 'with-abstract', 'run-in', 'block'], 'with-abstract'),
  'keywords.label': TEXT('Keywords'),
  'keywords.separator': TEXT(': '),
  'keywords.indent': LEN('1.4em'),
  'keywords.gapAfterLabel': LEN('0pt'),
  'keywords.gapAfter': LEN('12pt'),
  'keywords.breakAfter': ENUM(BREAK_ENUM, 'none'),
  'keywords.joiner': TEXT(', '),

  // ── numbering registry: builtin words as fixed keys; custom kinds are
  //    wildcards (numbering.<kind>.*) ────────────────────────────────────────
  // ── front-matter section matchers: fully declarative. The label is the
  //    Insert-menu name AND the `## <label>` heading text that claims the
  //    section. Templates may rename or delete these; extra names (book:
  //    dedication/epigraph, patent: inventors) arrive as block.* wildcards.
  'block.abstract.label': TEXT('Abstract'),
  'block.authors.label': TEXT('Authors'),
  'block.keywords.label': TEXT('Keywords'),
  // ── universal image hooks: OPTIONAL cover pages and header/footer bands
  //    on every template. None render by default — typing the named section
  //    (`## Frontcover image` with an image in it) is the whole opt-in.
  //    Front/back covers become full-bleed extra pages; header/footer images
  //    render in the margin band, with -odd/-even overriding their side.
  //    Typeset (Typst/PDF) only; other exports keep the sections out of the
  //    body but render no artwork.
  'block.frontcover-image.label': TEXT('Frontcover image'),
  'block.frontcover-image.place': ENUM(['after-title', 'front', 'back', 'slot'], 'slot'),
  'block.backcover-image.label': TEXT('Backcover image'),
  'block.backcover-image.place': ENUM(['after-title', 'front', 'back', 'slot'], 'slot'),
  'block.header-image.label': TEXT('Header image'),
  'block.header-image.place': ENUM(['after-title', 'front', 'back', 'slot'], 'slot'),
  'block.footer-image.label': TEXT('Footer image'),
  'block.footer-image.place': ENUM(['after-title', 'front', 'back', 'slot'], 'slot'),
  'block.header-image-odd.label': TEXT('Header image odd'),
  'block.header-image-odd.place': ENUM(['after-title', 'front', 'back', 'slot'], 'slot'),
  'block.header-image-even.label': TEXT('Header image even'),
  'block.header-image-even.place': ENUM(['after-title', 'front', 'back', 'slot'], 'slot'),
  'block.footer-image-odd.label': TEXT('Footer image odd'),
  'block.footer-image-odd.place': ENUM(['after-title', 'front', 'back', 'slot'], 'slot'),
  'block.footer-image-even.label': TEXT('Footer image even'),
  'block.footer-image-even.place': ENUM(['after-title', 'front', 'back', 'slot'], 'slot'),

  'numbering.fig.word': TEXT('Figure'),
  'numbering.fig.captionNumberOnly': FLAG(false),
  'numbering.tbl.word': TEXT('Table'),
  'numbering.eq.word': TEXT('Eq.'),
  'numbering.sec.word': TEXT('§'),
  'numbering.lst.word': TEXT('Listing'),

  // ── paragraph numbers ([0001] markers) + per-section policy wildcards ─────
  'paraNumbers.enabled': FLAG(false),
  'paraNumbers.format': TEXT('[n]'),
  'paraNumbers.pad': RATIO(4, { int: true }),

  // ── body rules ────────────────────────────────────────────────────────────
  'table.breakInside': ENUM(['auto', 'avoid'], 'auto'),
  'table.repeatHeader': FLAG(true),
  'figure.clearance': LEN('1.5em', { emit: 'always' }),
  // WHERE every figure's caption sits, for the whole document. A book reads
  // as one book when the captions agree; a per-figure `caption=` attr
  // overrides it for the odd plate that needs something else.
  'figure.captionPlace': ENUM(['below', 'above', 'margin', 'margin-above'], 'below'),
  'figure.defaultWidth': LEN('90%'),
  'toc.enabled': FLAG(false),
  'toc.title': TEXT('Contents'),
  'toc.depth': RATIO(3, { int: true }),
  // 'plain' is Typst's own outline; 'textbook' is the contents page a school
  // book prints: a unit band, a chapter card per chapter, and one row per
  // lesson and per labelled box, each with leader dots and a page number.
  // `cards` is the illustrated contents page: a band per division, a card per
  // chapter with its numeral and page, a row per section, and a chip per
  // outlined box. Named for the LOOK, not the genre that first wanted it —
  // any book-length template can take it. `textbook` is the old name, kept
  // so documents saved with it keep working.
  'toc.style': ENUM(['plain', 'cards', 'textbook'], 'plain'),
  'toc.accent': COLOR('#3b9ae1'),
  'math.numbering': ENUM(['none', 'arabic'], 'arabic'),
  'math.wrap': ENUM(['parens', 'brackets', 'none'], 'parens'),

  // ── citations ─────────────────────────────────────────────────────────────
  'cite.style': TEXT('ieee'), // a CSL style id — open set
  'cite.bibliographyTitle': TEXT('References'),
  'cite.include': ENUM(['auto', 'always', 'never'], 'auto'),

  // ── editor surface (config: inherits; NOT the reader's live view choice) ──
  'editor.defaultView': ENUM(['draft', 'paper'], 'paper'),
  'editor.viewLabel': TEXT('Final · typeset pages'),
  'editor.sheet': ENUM(['auto', 'light', 'dark'], 'auto'),
  // The document's language: Word spell-checks with it, Typst hyphenates and
  // breaks quotes with it. BCP-47 (en-US, de, ja).
  'document.language': TEXT('en-US'),
  // Typefaces a TEMPLATE declares dress the typeset paper, not the writing
  // surface: a display face at headline sizes is lovely on the page and hard
  // to write in. Off by default; fonts the DOCUMENT itself sets always show
  // in the editor (they were chosen for this document, by hand).
  'editor.templateFonts': FLAG(false),

  // ── LaTeX engine: CORE, not a fragment (decides \setmainfont vs inputenc) ─
  'latex.engine': ENUM(['pdflatex', 'xelatex', 'lualatex'], 'pdflatex'),
  'latex.documentClass': TEXT('article'),

  // ── slots: named, always with a declarative default; none = not present ───
  'slot.cover': TEXT('none'),
  'slot.titlepage': TEXT('none'),
  'slot.chapterOpening': TEXT('none'),
  'slot.partOpening': TEXT('none'),
  'slot.runningHead': TEXT('none'),
  'slot.colophon': TEXT('none'),
  // The last leaf. A book that opens with a cover closes with one; the hook
  // section `## Backcover image` still wins when the document supplies art.
  'slot.backcover': TEXT('none'),

  // ── per-backend fragments: opaque, fidelity-only, never load-bearing ──────
  'fragment.typst.preamble': TEXT(''),
  'fragment.latex.preamble': TEXT(''),
  'fragment.latex.packages': LIST('text', []),
  'fragment.docx.stylesXml': TEXT(''),
  'fragment.css': TEXT(''),
};

/* --------------------------------------------------- style.* — the grid ---- */

export const STYLE_ELEMENTS = [
  'body', 'title', 'author', 'abstract', 'abstractLabel', 'keywords', 'keywordsLabel',
  'heading1', 'heading2', 'heading3', 'heading4', 'heading5', 'heading6',
  'blockquote', 'code', 'codeBlock', 'caption', 'table', 'tableHeader', 'list',
  'footnote', 'marginNote', 'paragraphNumber', 'runningHead', 'pageNumber', 'bibliography',
];

// Inline-ish elements carry only run properties — block properties on them
// would be dead panel rows (the `applies` pruning).
const INLINE_ONLY = new Set(['title', 'author', 'abstractLabel', 'keywordsLabel', 'paragraphNumber', 'pageNumber']);
const RUN_PROPS = ['font', 'size', 'weight', 'style', 'case', 'color'];
const BLOCK_PROPS = [...RUN_PROPS, 'align', 'leading', 'spaceBefore', 'spaceAfter', 'indent', 'firstLineIndent', 'breakInside'];

/** basedOn — a SCHEMA CONSTANT (docx <w:basedOn> lowering hint), never a
 *  resolution rule: layer 0 is total, lookups are hash hits, no cascade. */
export const BASED_ON = (() => {
  const m = { abstractLabel: 'abstract', keywordsLabel: 'keywords', tableHeader: 'table' };
  for (let i = 2; i <= 6; i++) m['heading' + i] = 'heading1';
  for (const el of STYLE_ELEMENTS) if (!(el in m) && el !== 'body') m[el] = 'body';
  return m;
})();

const WEIGHTS = ['thin', 'light', 'regular', 'medium', 'semibold', 'bold', 'black'];
const STYLES_ENUM = ['normal', 'italic', 'oblique'];
const CASES = ['none', 'upper', 'small-caps'];
const ALIGNS = ['left', 'center', 'right', 'justify'];

// The type scale is the EDITOR SHEET's (docs-kit.css h1..h6), so editor and
// export agree on day one for every document that styles nothing. Non-body
// sizes are em, NEVER absolute pt — an absolute default would sever a
// document's body-size override from its own headings permanently.
const HEADING_SIZES = ['1.9em', '1.5em', '1.22em', '1.06em', '1em', '0.92em'];

const styleDefault = (el, prop) => {
  const D = {
    font: ['Libertinus Serif', 'serif'], size: '1em', weight: 'regular', style: 'normal',
    case: 'none', color: 'auto', align: 'left', leading: 1.65,
    spaceBefore: '0pt', spaceAfter: '0.65em', indent: '0pt', firstLineIndent: '0pt', breakInside: 'auto',
  };
  const per = {
    body: { size: '11pt' },
    title: { size: '20pt', weight: 'bold' },
    author: { size: '1em' },
    abstract: { size: '0.92em' },
    abstractLabel: { weight: 'bold' },
    keywords: { size: '0.92em' },
    keywordsLabel: { weight: 'bold' },
    blockquote: { style: 'italic', indent: '2em' },
    code: { font: ['DejaVu Sans Mono', 'mono'], size: '0.9em' },
    codeBlock: { font: ['DejaVu Sans Mono', 'mono'], size: '0.9em' },
    caption: { size: '0.92em', align: 'center' },
    tableHeader: { weight: 'bold' },
    footnote: { size: '0.85em' },
    marginNote: { size: '0.85em' },
    paragraphNumber: { weight: 'bold' },
    runningHead: { size: '0.9em' },
    pageNumber: { size: '0.9em' },
  };
  for (let i = 1; i <= 6; i++) {
    per['heading' + i] = { weight: 'bold', size: HEADING_SIZES[i - 1], spaceBefore: '1.4em', spaceAfter: '0.5em', leading: 1.25 };
  }
  return (per[el] && prop in per[el]) ? per[el][prop] : D[prop];
};

const styleRow = (el, prop) => {
  const dflt = styleDefault(el, prop);
  switch (prop) {
    case 'font': return FONT(dflt);
    case 'weight': return ENUM(WEIGHTS, dflt);
    case 'style': return ENUM(STYLES_ENUM, dflt);
    case 'case': return ENUM(CASES, dflt);
    case 'color': return COLOR(dflt);
    case 'align': return ENUM(ALIGNS, dflt);
    case 'leading': return RATIO(dflt);
    case 'breakInside': return ENUM(['auto', 'avoid'], dflt);
    default: return LEN(dflt); // size, spaceBefore, spaceAfter, indent, firstLineIndent
  }
};

export const SCHEMA = (() => {
  const s = { ...CONFIG };
  for (const el of STYLE_ELEMENTS) {
    const props = INLINE_ONLY.has(el) ? RUN_PROPS : BLOCK_PROPS;
    for (const prop of props) s[`style.${el}.${prop}`] = styleRow(el, prop);
  }
  return s;
})();

/** Layer 0 — TOTAL: every declared leaf has a value.
 * @type {Record<string, any>} */
export const DEFAULTS = (() => {
  const d = {};
  for (const [k, row] of Object.entries(SCHEMA)) d[k] = row.default;
  return d;
})();

/* ----------------------------------- per-backend native defaults + emit ---- */

/**
 * THE EMISSION RULE: a backend emits a key ONLY when the resolved value
 * differs from that backend's own native default (or the row says
 * emit:'always'). NATIVE_DEFAULTS records what each backend does unprompted;
 * where we have deliberately made layer 0 diverge (heading sizes: sheet scale
 * vs Typst's own), the divergence is visible here rather than implied.
 */
/** @type {Record<'typst'|'latex'|'docx'|'css', Record<string, any>>} */
export const NATIVE_DEFAULTS = (() => {
  const typst = { ...DEFAULTS };
  // Typst's own heading scale (approx, declared): 1.4/1.2/1em, bold — layer 0
  // adopts the SHEET scale instead, so headings emit for every template.
  const typstHeading = ['1.4em', '1.2em', '1em', '1em', '1em', '1em'];
  for (let i = 1; i <= 6; i++) {
    typst[`style.heading${i}.size`] = typstHeading[i - 1];
    typst[`style.heading${i}.leading`] = 1.65;
  }
  typst['math.numbering'] = 'none'; // Typst numbers no equations natively
  typst['style.body.leading'] = 1.65; // par(leading: 0.65em) ≡ M 1.65 under LINE_BOX_EM 1.0

  const css = { ...DEFAULTS };
  css['style.body.size'] = '12pt'; // the sheet's 16px
  css['style.body.font'] = ['__sheet-serif']; // Georgia stack — never equal to a real declaration

  const latex = { ...DEFAULTS };
  latex['style.body.size'] = '10pt'; // article default
  const latexHeading = ['1.44em', '1.2em', '1em', '1em', '1em', '1em'];
  for (let i = 1; i <= 6; i++) latex[`style.heading${i}.size`] = latexHeading[i - 1];
  latex['math.numbering'] = 'none';

  const docx = { ...DEFAULTS };
  docx['style.body.font'] = ['__word-default'];
  docx['style.body.size'] = '11pt';

  return { typst, latex, docx, css };
})();

/* ----------------------------------------------------------- wildcards ----- */

/** Open key families: numbering.<kind>.*, section.<label>.*, slot.<name>.<backend>. */
export const WILDCARDS = [
  { re: /^numbering\.([a-z][a-z0-9-]*)\.word$/, kind: 'text' },
  { re: /^numbering\.([a-z][a-z0-9-]*)\.block$/, kind: 'text' },
  { re: /^numbering\.([a-z][a-z0-9-]*)\.refs$/, kind: 'enum', values: ['any', 'backward'] },
  { re: /^numbering\.([a-z][a-z0-9-]*)\.numberAt$/, kind: 'enum', values: ['head', 'anchor'] },
  { re: /^numbering\.([a-z][a-z0-9-]*)\.captionNumberOnly$/, kind: 'flag' },
  // Counter scope. 'document' (default) counts figures 1..n through the whole
  // book; 'chapter' restarts at every top numbered heading and prints the
  // chapter with it, which is what makes a textbook say "Figure 1-2".
  { re: /^numbering\.([a-z][a-z0-9-]*)\.scope$/, kind: 'enum', values: ['document', 'chapter', 'section'] },
  // What joins the chapter to the count. A dash by convention: "Figure 1.2"
  // would read as a reference to section 1.2.
  { re: /^numbering\.([a-z][a-z0-9-]*)\.scopeSeparator$/, kind: 'text' },
  // How a caption is laid out. 'inline' is the academic default
  // ("Figure 3: caption"); 'stacked' is the textbook shape, where the number
  // owns a line, the figure's own title owns the next, and the prose follows.
  { re: /^numbering\.([a-z][a-z0-9-]*)\.captionLayout$/, kind: 'enum', values: ['inline', 'stacked'] },
  { re: /^numbering\.([a-z][a-z0-9-]*)\.captionColor$/, kind: 'color' },
  // First number for a kind's counter (fig / tbl / eq / lst). 1 by default.
  { re: /^numbering\.([a-z][a-z0-9-]*)\.start$/, kind: 'ratio' },
  { re: /^section\.([a-z0-9-]+)\.break$/, kind: 'enum', values: BREAK_ENUM },
  { re: /^section\.([a-z0-9-]+)\.paragraphNumbers$/, kind: 'flag' },
  { re: /^section\.([a-z0-9-]+)\.startsDivision$/, kind: 'enum', values: ['none', 'front', 'main', 'back'] },
  { re: /^slot\.(cover|titlepage|chapterOpening|partOpening|runningHead|colophon|backcover)\.(typst|latex|docx)$/, kind: 'text' },
  // Template-declared CONTENT BLOCKS (dedication, epigraph, inventors, …):
  // `block.<name>.label` declares the block (its Insert-menu name — the label
  // is UI-only and is never typeset; a dedication page never prints the word
  // "Dedication"). The rest is placement/appearance data the renderers read.
  { re: /^block\.([a-z][a-z0-9-]*)\.label$/, kind: 'text' },
  { re: /^block\.([a-z][a-z0-9-]*)\.place$/, kind: 'enum', values: ['after-title', 'front', 'back', 'slot'] },
  { re: /^block\.([a-z][a-z0-9-]*)\.page$/, kind: 'flag' },
  { re: /^block\.([a-z][a-z0-9-]*)\.align$/, kind: 'enum', values: ['left', 'center', 'right'] },
  { re: /^block\.([a-z][a-z0-9-]*)\.style$/, kind: 'enum', values: ['normal', 'italic'] },
  { re: /^block\.([a-z][a-z0-9-]*)\.sink$/, kind: 'length' },
  // Template-declared CALLOUTS — the recurring labelled boxes a textbook or a
  // manual is made of (Quick Lab, Analyzing Data, Case Study, Warning). A
  // callout is NOT a block.*: a block is front matter, lifted out of the body
  // and placed ONCE, so twelve Quick Labs would collapse into one run of prose
  // at the back of the book. A callout stays exactly where it is written.
  //
  // Authoring is an ordinary heading carrying the block marker:
  //
  //     #### Does a planarian have a head? {:::quick-lab}
  //     #### Quick Lab                       (name matching, on by default)
  //     Cut the worm. Watch which end grows.
  //
  // The heading is the box TITLE, and every block after it up to the next
  // heading at the same or shallower level is the box BODY. That keeps the
  // file plain markdown (portable, greppable, and readable in any editor)
  // instead of inventing a storage format only this app can parse.
  { re: /^callout\.([a-z][a-z0-9-]*)\.label$/, kind: 'text' },
  { re: /^callout\.([a-z][a-z0-9-]*)\.fill$/, kind: 'color' },
  { re: /^callout\.([a-z][a-z0-9-]*)\.stroke$/, kind: 'color' },
  { re: /^callout\.([a-z][a-z0-9-]*)\.accent$/, kind: 'color' },
  { re: /^callout\.([a-z][a-z0-9-]*)\.inset$/, kind: 'length' },
  { re: /^callout\.([a-z][a-z0-9-]*)\.radius$/, kind: 'length' },
  { re: /^callout\.([a-z][a-z0-9-]*)\.titleSize$/, kind: 'length' },
  { re: /^callout\.([a-z][a-z0-9-]*)\.titleCase$/, kind: 'enum', values: ['none', 'upper'] },
  { re: /^callout\.([a-z][a-z0-9-]*)\.titleFont$/, kind: 'font' },
  // The title sits in a filled bar across the top of the box (READING TOOL,
  // INTERACTIVITY) rather than as coloured text on the box's own fill.
  { re: /^callout\.([a-z][a-z0-9-]*)\.titleFill$/, kind: 'color' },
  { re: /^callout\.([a-z][a-z0-9-]*)\.size$/, kind: 'length' },
  { re: /^callout\.([a-z][a-z0-9-]*)\.place$/, kind: 'enum', values: ['flow', 'margin', 'top', 'bottom', 'page'] },
  { re: /^callout\.([a-z][a-z0-9-]*)\.breakInside$/, kind: 'enum', values: ['auto', 'avoid'] },
  { re: /^callout\.([a-z][a-z0-9-]*)\.rule$/, kind: 'enum', values: ['none', 'left', 'top', 'frame'] },
  // Join a numbering series of the same name, so the box prints "Quick Lab 3"
  // and @quick-lab:x resolves. Off by default: most boxes are not numbered.
  { re: /^callout\.([a-z][a-z0-9-]*)\.numbered$/, kind: 'flag' },
  // the box gets a row on the contents page, with its label as a chip
  { re: /^callout\.([a-z][a-z0-9-]*)\.outlined$/, kind: 'flag' },
  { re: /^callout\.([a-z][a-z0-9-]*)\.chipFill$/, kind: 'color' },
  // A box that OWNS a page: a unit divider, a chapter opener. The break falls
  // before the box, so the divider is the first thing on its page.
  { re: /^callout\.([a-z][a-z0-9-]*)\.break$/, kind: 'enum', values: BREAK_ENUM },
  { re: /^callout\.([a-z][a-z0-9-]*)\.sink$/, kind: 'length' },
  { re: /^callout\.([a-z][a-z0-9-]*)\.align$/, kind: 'enum', values: ['left', 'center', 'right'] },
  { re: /^callout\.([a-z][a-z0-9-]*)\.width$/, kind: 'length' },
  // The box runs past the margins to the paper edge: a unit divider band, a
  // coloured strip under a chapter opener. `full` takes the whole sheet.
  { re: /^callout\.([a-z][a-z0-9-]*)\.bleed$/, kind: 'enum', values: BLEED_ENUM },
  { re: /^callout\.([a-z][a-z0-9-]*)\.bleedHeight$/, kind: 'length' },
  // CSS-style shorthand: `12pt` · `12pt 0` · `0 0 8pt 0` (top right bottom
  // left). Negatives allowed, so a box can be nudged back out of a margin.
  // ONE field rather than four: four spinners per block would bury the panel.
  { re: /^callout\.([a-z][a-z0-9-]*)\.pad$/, kind: 'text' },
];

/** Blocks every template understands without declaring them: their content
 *  feeds the existing title/abstract/keywords machinery instead of the
 *  generic placement renderer. The label is the SECTION NAME that claims a
 *  top-level heading (`## Abstract`) — front matter is typed as ordinary
 *  markdown sections, and the typeset output places the content. */
export const BUILTIN_BLOCKS = ['abstract', 'authors', 'keywords'];
export const BUILTIN_BLOCK_LABELS = { abstract: 'Abstract', authors: 'Authors', keywords: 'Keywords' };

/** Universal image hooks (cover pages + margin bands): quiet plumbing, not
 *  authoring surface — the Insert menu hides them so eight rarely-used rows
 *  never crowd it; the guide documents them for agents. */
export const HOOK_BLOCKS = [
  'frontcover-image', 'backcover-image',
  'header-image', 'footer-image',
  'header-image-odd', 'header-image-even',
  'footer-image-odd', 'footer-image-even',
];

/** The active template's declared content blocks, in declaration order,
 *  with placement defaults filled in. */
export function declaredBlocks(resolved) {
  const out = [];
  for (const key of Object.keys(resolved || {})) {
    const m = /^block\.([a-z][a-z0-9-]*)\.label$/.exec(key);
    if (!m) continue;
    const n = m[1];
    out.push({
      name: n,
      label: String(resolved[key]),
      place: resolved[`block.${n}.place`] || 'front',
      page: resolved[`block.${n}.page`] !== false,
      align: resolved[`block.${n}.align`] || 'center',
      style: resolved[`block.${n}.style`] || 'normal',
      sink: resolved[`block.${n}.sink`] || '',
    });
  }
  return out;
}

/**
 * Title-from-heading — ONE rule, no conditions: `#` is the title, `##` is
 * sections/chapters. If the document opens with a level-1 heading, that IS
 * the title; everything else is structure. (The old rule also demanded the
 * level be solitary and no frontmatter title, so typing a second `#` silently
 * demoted your title back into the body — a rule that changes meaning as you
 * type is worse than a strict one.) Frontmatter `title:` is now only the
 * FALLBACK for a document that does not open with `#`. Returns
 * { index, text } or null.
 */
export function docTitleFromDoc(content) {
  const first = (Array.isArray(content) ? content : [])[0];
  if (!first || first.type !== 'heading') return null;
  if (((first.attrs && first.attrs.level) || 1) !== 1) return null;
  // a title heading may still carry its {#sec:label} anchor — that is
  // addressing, not part of the title
  const text = (first.content || []).map((c) => c.text || '').join('')
    .replace(/\s*\{#sec[:-][A-Za-z0-9_-]+\}\s*/g, ' ').trim();
  return text ? { index: 0, text } : null;
}

/** Level-1 headings that are NOT the title: the convention is one `#` (the
 *  title) and `##` for sections/chapters, so these are worth reporting. */
export function strayTopHeadings(content) {
  const nodes = Array.isArray(content) ? content : [];
  const out = [];
  for (let i = 1; i < nodes.length; i++) {
    const n = nodes[i];
    if (n.type !== 'heading' || ((n.attrs && n.attrs.level) || 1) !== 1) continue;
    out.push((n.content || []).map((c) => c.text || '').join('').trim());
  }
  return out;
}

/** A built-in only claims its section when the template actually renders
 *  that piece — otherwise extraction would silently drop content (patent
 *  hides the byline, so `## Authors` stays a body section there). */
export function claimableBlock(name, resolved) {
  if (name === 'abstract') return resolved['abstract.layout'] !== 'none';
  if (name === 'keywords') return resolved['keywords.layout'] !== 'none';
  if (name === 'authors') return !!resolved['titleBlock.showAuthor'];
  return true;
}

/** Lowercased heading texts that extract as front matter for this template —
 *  the editor uses this to keep those sections OUT of heading numbering, so
 *  editor chapter numbers match the typeset ones. */
export function frontSectionNames(resolved) {
  const names = new Set();
  for (const b of declaredBlocks(resolved)) {
    if (claimableBlock(b.name, resolved)) names.add(b.label.trim().toLowerCase());
  }
  return names;
}

/** The claimable block NAMES (marker targets), the labels' sibling set. */
export function frontBlockNames(resolved) {
  const out = new Set();
  for (const b of declaredBlocks(resolved)) {
    if (claimableBlock(b.name, resolved)) out.add(b.name);
  }
  return out;
}

/**
 * Trailing marker block on a heading — the pandoc convention this editor
 * already speaks for anchors, widened to carry the two switches an author
 * needs per section:
 *
 *   ## Preface {-}                     unnumbered (also {.unnumbered})
 *   ## Colophon {.unlisted}            numbered, but kept out of the outline
 *   ## Method {#sec:method -}          anchored AND unnumbered
 *
 * Only braces holding recognized tokens match, so prose like "The {n} case"
 * survives untouched. Every renderer parses headings through this, which is
 * what keeps the editor's live numbers, the typeset page, Word and LaTeX
 * telling the same story.
 * Any other `.class` token is returned in `classes` rather than dropped: a
 * template declares callout kinds by name (`callout.quick-lab.*`), so
 * `{.quick-lab}` turns that section into a box. A class no template claims is
 * reported by `check` instead of vanishing silently.
 * @returns {{ title: string, label: string, unnumbered: boolean, unlisted: boolean, classes: string[] }}
 */
// Tokens tolerate a leading backslash: the typeset writer escapes `#` on its
// way through, so a marker reaches this as `{\#sec:method -}`.
//
// Grammar, one brace block, whitespace-separated tokens:
//   #sec:label   anchor                          {-} / .unnumbered   no number
//   .unlisted    out of the contents              :::name            THE BLOCK MARKER
//   key=value    parameters for the block (width=4in, place=margin)
//
// A brace block matches ONLY when every token is recognized AND at least one
// is a primary token (anchor, switch, class, or :::name) — `key=value` alone
// never matches, so prose like "The {n} case" or "{x=1}" survives untouched.
const TOK_SEC = /^\\*#sec[:-]([A-Za-z0-9_-]+)$/;
const TOK_BLOCK = /^\\*:::([a-z][a-z0-9-]*)$/;
const TOK_CLASS = /^\.([a-z][a-z-]*)$/;
const TOK_PARAM = /^([a-z][a-zA-Z]*)=([^\s}]+)$/;
const CANDIDATE_RE = /\\?\{[^{}\n]*\\?\}/g;

/** Parse one brace block's inner text. null = not a marker (leave as prose). */
function parseMarkTokens(inner) {
  const toks = inner.trim().split(/\s+/).filter(Boolean);
  if (!toks.length) return null;
  const out = { label: '', block: '', unnumbered: false, unlisted: false, classes: [], params: {} };
  let primary = false;
  for (const t of toks) {
    const tok = t.replace(/^\\+/, '');
    let m;
    if (tok === '-' || tok === '.unnumbered') { out.unnumbered = true; primary = true; }
    else if (tok === '.unlisted') { out.unlisted = true; primary = true; }
    else if ((m = TOK_SEC.exec(tok))) { out.label = out.label || m[1]; primary = true; }
    else if ((m = TOK_BLOCK.exec(tok))) { out.block = out.block || m[1]; primary = true; }
    else if ((m = TOK_CLASS.exec(tok))) { out.classes.push(m[1]); primary = true; }
    else if ((m = TOK_PARAM.exec(tok))) { out.params[m[1]] = m[2]; }
    else return null; // an unrecognized token — the whole block is prose
  }
  return primary ? out : null;
}

/** Every marker block in the text: [{ from, to, marks }]. */
function markBlocks(raw) {
  const text = String(raw || '');
  const out = [];
  CANDIDATE_RE.lastIndex = 0;
  let m;
  while ((m = CANDIDATE_RE.exec(text))) {
    const inner = m[0].replace(/^\\?\{|\\?\}$/g, '');
    const marks = parseMarkTokens(inner);
    if (marks) out.push({ from: m.index, to: m.index + m[0].length, marks });
  }
  return out;
}

export function headingMarks(raw) {
  const text = String(raw || '');
  const found = markBlocks(text);
  const out = { title: '', label: '', block: '', unnumbered: false, unlisted: false, classes: [], params: {} };
  let title = text;
  // strip back-to-front so earlier ranges stay valid
  for (let i = found.length - 1; i >= 0; i--) {
    const { from, to, marks } = found[i];
    title = title.slice(0, from) + ' ' + title.slice(to);
    out.label = out.label || marks.label;
    out.block = out.block || marks.block;
    out.unnumbered = out.unnumbered || marks.unnumbered;
    out.unlisted = out.unlisted || marks.unlisted;
    out.classes.push(...marks.classes);
    Object.assign(out.params, marks.params);
  }
  out.title = title.replace(/\s+/g, ' ').trim();
  return out;
}

/**
 * Rebuild a heading's text with its block binding set to `name` (or removed
 * with null) — the styles dropdown speaks through this, so choosing "Abstract"
 * in the toolbar and typing `{:::abstract}` are the same edit. Anchors and the
 * numbering switches survive; params survive only while the block stays.
 */
export function withBlockMarker(raw, name) {
  const m = headingMarks(raw);
  const toks = [];
  if (name) toks.push(':::' + name);
  if (name && m.block === name) for (const [k, v] of Object.entries(m.params)) toks.push(k + '=' + v);
  if (m.label) toks.push('#sec:' + m.label);
  if (m.unnumbered) toks.push('-');
  if (m.unlisted) toks.push('.unlisted');
  return toks.length ? `${m.title} {${toks.join(' ')}}`.trim() : m.title;
}

/**
 * The `:::` terminator: a paragraph holding nothing but ":::" ends the block
 * it sits in, so a Quick Lab can close and the lesson prose continue without
 * a new heading. Outside any block it is left alone as prose.
 */
export function isBlockTerminator(n) {
  if (!n || n.type !== 'paragraph') return false;
  const t = (n.content || []).map((c) => c.text || '').join('').trim();
  return t === ':::';
}

/**
 * Where the section opened at index i (a heading at `lvl`) ends:
 *   end    exclusive index of the BODY (terminator and next heading excluded)
 *   next   first index that belongs to the document again (a terminator is
 *          consumed with the section; a heading is not)
 */
export function sectionEnd(list, i, lvl) {
  const arr = list || [];
  let j = i + 1;
  while (j < arr.length) {
    const n = arr[j];
    if (n.type === 'heading' && ((n.attrs && n.attrs.level) || 1) <= lvl) return { end: j, next: j };
    if (isBlockTerminator(n)) return { end: j, next: j + 1 };
    j += 1;
  }
  return { end: j, next: j };
}

/** Marker text removed, spacing left alone — for callers rebuilding runs
 *  piece by piece, where trimming would eat the space between them. */
export function stripHeadingMarks(raw) {
  const text = String(raw || '');
  let out = text;
  const found = markBlocks(text);
  for (let i = found.length - 1; i >= 0; i--) out = out.slice(0, found[i].from) + out.slice(found[i].to);
  return out;
}

/** Character ranges the marker occupies, so the editor can render them as
 *  quiet chips instead of prose. @returns {{from:number,to:number}[]} */
export function headingMarkRanges(raw) {
  return markBlocks(raw).map(({ from, to }) => ({ from, to }));
}

/** Paragraph texts of a node list (authors lines, keyword lists). */
export function paraTexts(nodes) {
  return (nodes || [])
    .filter((c) => c.type === 'paragraph')
    .map((c) => (c.content || []).map((x) => x.text || '').join('').trim())
    .filter(Boolean);
}

/**
 * Front matter typed as MARKDOWN SECTIONS — the whole mechanism in one
 * place, shared by all three renderers:
 *
 *   # My Paper            ← title (docTitleFromDoc: solitary first heading
 *   ## Abstract              at the shallowest level; fm.title wins)
 *   We show that …        ← the section content IS the abstract
 *   ## Dedication         ← template-declared names work the same way
 *
 * A top-level heading whose text equals a built-in label (Abstract, Authors,
 * Keywords) or a declared block label claims its section: heading dropped
 * (labels are never typeset from here — `abstract.label` styles its own),
 * content extracted for placement. GUARD: a built-in is only claimed when
 * the template actually renders it (patent keeps `## Abstract` as a body
 * sheet — 37 CFR flow — because its abstract.layout is 'none'); otherwise
 * extraction would silently drop content. Returns { blocks, origIdx, title,
 * extracted, warnings } — origIdx maps surviving positions back to the
 * original content list so renderer line-maps stay truthful.
 */
export function extractFrontMatter(content, fm, resolved) {
  const blocks = [...(content || [])];
  const origIdx = blocks.map((_, i) => i);
  const warnings = [];
  const promoted = docTitleFromDoc(blocks);
  if (promoted) { blocks.splice(promoted.index, 1); origIdx.splice(promoted.index, 1); }
  const names = new Map();
  for (const b of declaredBlocks(resolved)) {
    if (!claimableBlock(b.name, resolved)) continue;
    names.set(b.label.trim().toLowerCase(), b.name);
  }
  const nameSet = new Set(names.values());
  // Two doors into a block, both at ANY heading level: the explicit marker
  // (`### Anything {:::abstract}`) always binds; a heading whose text IS the
  // block's name binds when name matching is on (the default).
  const labelMatch = !resolved || resolved['blocks.labelMatch'] !== false;
  const extracted = new Map();
  for (let i = 0; i < blocks.length; ) {
    const n = blocks[i];
    const lvl = n.type === 'heading' ? ((n.attrs && n.attrs.level) || 1) : 0;
    let name;
    if (lvl) {
      const marks = headingMarks((n.content || []).map((c) => c.text || '').join(''));
      if (marks.block && nameSet.has(marks.block)) name = marks.block;
      else if (!marks.block && labelMatch) name = names.get(marks.title.trim().toLowerCase());
    }
    if (!name) { i += 1; continue; }
    const { end, next } = sectionEnd(blocks, i, lvl);
    extracted.set(name, [...(extracted.get(name) || []), ...blocks.slice(i + 1, end)]);
    blocks.splice(i, next - i);
    origIdx.splice(i, next - i);
  }
  // Same content in two places: the SECTION wins, and the stale settings
  // field must be named — silently preferring one is how an author ships a
  // byline they thought they had edited. (Found by dogfooding: a doc with a
  // frontmatter author AND a `## Authors` section said nothing.)
  if (promoted && fm && fm.title) {
    warnings.push({
      kind: 'frontmatter',
      text: 'The document opens with a "# " heading, so that is the title — the title stored in settings is ignored. Remove one of them.',
    });
  }
  const FIELD_OF = { abstract: 'abstract', authors: 'author', keywords: 'keywords' };
  for (const [name, field] of Object.entries(FIELD_OF)) {
    if (!extracted.has(name) || !fm || fm[field] == null || fm[field] === '') continue;
    const label = (declaredBlocks(resolved).find((b) => b.name === name) || {}).label || name;
    warnings.push({
      kind: 'frontmatter',
      text: `The "${label}" section in the document is used — the ${field} stored in settings is ignored. Remove one of them.`,
    });
  }
  return { blocks, origIdx, title: promoted ? promoted.text : null, extracted, warnings };
}

const wildcardRow = (key) => {
  for (const w of WILDCARDS) if (w.re.test(key)) return w;
  return null;
};

/* ----------------------------------------------------------- validation ---- */

const KIND_CHECK = {
  length: (v) => typeof v === 'string' && /^-?\d+(\.\d+)?(pt|mm|cm|in|pc|em|%)$/.test(v),
  ratio: (v) => typeof v === 'number' && Number.isFinite(v),
  enum: (v, row) => typeof v === 'string' && (!row.values || row.values.includes(v)),
  color: (v) => v === 'auto' || (typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v)),
  font: (v) => Array.isArray(v) && v.every((f) => typeof f === 'string') && v.length > 0,
  flag: (v) => v === true || v === false,
  text: (v) => typeof v === 'string',
  list: (v) => Array.isArray(v),
};

const kindHint = (row) => {
  if (row.kind === 'enum' && row.values) return `one of ${row.values.join(' | ')}`;
  if (row.kind === 'length') return 'a length with a unit (12pt, 1in, 2.2cm, 1.4em, 90%) — bare numbers are not lengths';
  if (row.kind === 'ratio') return 'a bare number';
  if (row.kind === 'color') return 'auto or a quoted "#rrggbb"';
  if (row.kind === 'font') return 'a list of family names ending in a role (serif | sans | mono)';
  if (row.kind === 'flag') return 'true or false';
  return row.kind;
};

const nearestKey = (key) => {
  const keys = Object.keys(SCHEMA);
  const prefix = key.split('.')[0] + '.';
  const cand = keys.filter((k) => k.startsWith(prefix));
  if (cand.length) {
    // cheapest similarity: shared-prefix length
    let best = cand[0]; let bestN = 0;
    for (const c of cand) {
      let n = 0; while (n < c.length && n < key.length && c[n] === key[n]) n++;
      if (n > bestN) { bestN = n; best = c; }
    }
    return best;
  }
  return null;
};

/**
 * Validate one layer's raw frontmatter object. Returns the `check` problem
 * arrays (docs/internal/architecture/document-format-schema.md §F).
 * @returns {{ retired: any[], unknown: any[], badKind: any[], nested: any[], nullValue: any[] }}
 */
export function validateFrontmatter(fm) {
  const problems = { retired: [], unknown: [], badKind: [], nested: [], nullValue: [] };
  if (!fm || typeof fm !== 'object') return problems;
  for (const [key, value] of Object.entries(fm)) {
    if (CONTENT_KEYS.includes(key) || DERIVED_KEYS.includes(key)) continue;
    if (key === 'template') {
      if (value === true) problems.retired.push({ key: 'template: true', replacement: 'publish.kind: template', severity: 'error' });
      continue;
    }
    if (SELF_PREFIXES.some((p) => key.startsWith(p))) continue;
    if (key in RETIRED) { problems.retired.push({ key, ...RETIRED[key] }); continue; }
    if (value === null) {
      problems.nullValue.push({ key, likelyCause: 'null is a patch verb, never a file value — an unquoted #rrggbb loads as null (# opens a YAML comment); quote it' });
      continue;
    }
    const row = SCHEMA[key] || wildcardRow(key);
    if (!row) {
      // a mapping under a known config prefix (page: { margin: … }) — or any
      // mapping on an undeclared key — is nesting where dotted keys belong
      const isPrefix = Object.keys(SCHEMA).some((k) => k.startsWith(key + '.'));
      if (typeof value === 'object' && !Array.isArray(value) && (isPrefix || key.includes('.'))) {
        problems.nested.push({ key, fix: `write dotted keys (${key}.<leaf>: value), not a nested mapping` });
        continue;
      }
      problems.unknown.push({ key, nearest: key.includes('.') ? nearestKey(key) : null });
      continue;
    }
    if (typeof value === 'object' && !Array.isArray(value) && row.kind !== 'list' && row.kind !== 'font') {
      problems.nested.push({ key, fix: 'a config leaf holds a scalar, not a mapping' });
      continue;
    }
    const ok = KIND_CHECK[row.kind] ? KIND_CHECK[row.kind](value, row) : true;
    if (!ok) problems.badKind.push({ key, got: Array.isArray(value) ? 'list' : typeof value, expected: kindHint(row), fix: `set ${key} to ${kindHint(row)}` });
  }
  return problems;
}

/* ------------------------------------------------------------ resolution --- */

const isConfigKey = (k) =>
  k.includes('.') && !SELF_PREFIXES.some((p) => k.startsWith(p)) && (k in SCHEMA || !!wildcardRow(k));

/** The dotted CONFIG keys a template entry contributes (self keys never fold). */
export function templateConfigKeys(entry) {
  const out = {};
  for (const [k, v] of Object.entries(entry || {})) if (isConfigKey(k) && v !== null) out[k] = v;
  return out;
}

/**
 * resolveFormat({ fm, templates, resolvedTemplate }) →
 *   { resolved, origin, problems, templateName, templateEntry }
 *
 * The whole merge:  Object.assign({}, DEFAULTS, ...chain, docKeys)
 * D9: an unresolvable template FAILS CLOSED — reported, and the document
 * renders from layer 0 only. Never from `plain`.
 * @returns {{ resolved: Record<string, any>, origin: Record<string, string>,
 *   problems: { retired: any[], unknown: any[], badKind: any[], nested: any[], nullValue: any[], template: any[] },
 *   templateName: string | null, templateEntry: any }}
 */
export function resolveFormat({ fm, templates, resolvedTemplate } = {}) {
  const f = fm || {};
  const problems = validateFrontmatter(f);
  problems.template = [];

  // ── binding: bare string = built-in (resolved live); mapping = pinned ─────
  const chain = [];
  const chainNames = [];
  let templateName = null;
  let templateEntry = null;
  const binding = f.template;
  if (typeof binding === 'string' && binding && binding !== 'none') {
    templateName = binding;
    let cur = binding;
    const seen = new Set();
    for (let depth = 0; depth < 4 && cur; depth++) {
      if (seen.has(cur)) { problems.template.push({ code: 'template-cycle', name: cur }); break; }
      seen.add(cur);
      const entry = templates && templates[cur];
      if (!entry) {
        problems.template.push({ code: 'unresolved-template', name: cur, fix: 'fix the name, or remove the key to use the defaults' });
        chain.length = 0; chainNames.length = 0; templateEntry = null;
        break;
      }
      if (cur === binding) templateEntry = entry;
      chain.unshift(templateConfigKeys(entry)); // base-first
      chainNames.unshift(cur);
      cur = typeof entry.template === 'string' && entry.template !== 'none' ? entry.template : null;
    }
  } else if (binding && typeof binding === 'object' && !Array.isArray(binding)) {
    // pinned third party: the resolver is async and lives with the caller —
    // the renderer only ever receives the already-fetched flat entry.
    if (resolvedTemplate && typeof resolvedTemplate === 'object') {
      templateName = String(binding.name || binding.entry || 'pinned');
      templateEntry = resolvedTemplate;
      chain.push(templateConfigKeys(resolvedTemplate));
      chainNames.push(templateName);
    } else {
      problems.template.push({ code: 'unresolved-template', name: String(binding.name || binding.entry || binding.pin || 'pinned'), fix: 'the pinned template could not be fetched — the document renders from the defaults until it resolves' });
    }
  } else if (binding !== undefined && typeof binding !== 'string') {
    problems.template.push({ code: 'bad-template-binding', name: String(binding) });
  }

  // ── document layer: every valid dotted config key ─────────────────────────
  const docKeys = {};
  for (const [k, v] of Object.entries(f)) {
    if (!isConfigKey(k) || v === null) continue;
    const row = SCHEMA[k] || wildcardRow(k);
    if (KIND_CHECK[row.kind] && !KIND_CHECK[row.kind](v, row)) continue; // reported in problems, not folded
    docKeys[k] = v;
  }

  const resolved = Object.assign({}, DEFAULTS, ...chain, docKeys);
  const origin = {};
  for (const k of Object.keys(DEFAULTS)) origin[k] = 'defaults';
  chain.forEach((layer, i) => { for (const k of Object.keys(layer)) origin[k] = chainNames[i]; });
  for (const k of Object.keys(docKeys)) origin[k] = 'document';

  return { resolved, origin, problems, templateName, templateEntry };
}

/** Should `backend` emit `key`? The emission rule, in one place. */
export function shouldEmit(backend, key, resolved) {
  const row = SCHEMA[key];
  if (!row) return resolved[key] !== undefined; // wildcard rows: present = emit
  if (row.emit === 'always') return true;
  const native = NATIVE_DEFAULTS[backend] ? NATIVE_DEFAULTS[backend][key] : undefined;
  const v = resolved[key];
  if (Array.isArray(v) || Array.isArray(native)) return JSON.stringify(v) !== JSON.stringify(native);
  return v !== native;
}

/* ---------------------------------------------- numbering domains view ----- */

/**
 * The chapter/section prefix a scoped counter carries, as a STRING.
 * One helper for four surfaces: the editor chips, the typeset page, Word and
 * LaTeX all have to say "1-2" or they contradict each other on the same page.
 *
 * The prefix is heading SCHEMES joined by headings.numberSeparator, never the
 * suffixes (IEEE's ["."] would print "Figure II.-2"). An empty heading ladder
 * has no chapter to name, so scope degrades to document.
 * @returns {string} '' when the counter is not scoped
 */
export function scopePrefix(stack, scope, resolved) {
  const schemes = (resolved && resolved['headings.numbering']) || [];
  if (!schemes.length || !scope || scope === 'document') return '';
  const depth = scope === 'section' ? 2 : 1;
  const parts = (stack || []).slice(0, depth).filter((x) => x != null);
  if (!parts.length) return '';
  const sep = (resolved && resolved['headings.numberSeparator']) || '.';
  return parts.map((n, i) => formatCount(n, schemes[Math.min(i, schemes.length - 1)])).join(sep);
}

/** A count in one of the heading schemes (3 → "III" for upper-roman). */
export function formatCount(n, scheme) {
  const v = Math.max(0, Math.round(Number(n) || 0));
  if (scheme === 'lower-alpha' || scheme === 'upper-alpha') {
    let out = '';
    let x = v;
    while (x > 0) { const rem = (x - 1) % 26; out = String.fromCharCode(97 + rem) + out; x = Math.floor((x - 1) / 26); }
    return scheme === 'upper-alpha' ? out.toUpperCase() : out;
  }
  if (scheme === 'lower-roman' || scheme === 'upper-roman') {
    const M = [[1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'],
      [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']];
    let x = v;
    let out = '';
    for (const [val, sym] of M) while (x >= val) { out += sym; x -= val; }
    return scheme === 'upper-roman' ? out.toUpperCase() : out;
  }
  return String(v);
}

/**
 * Nested view of the flat callout.* keys: { 'quick-lab': { label, fill, … } }.
 * A kind EXISTS as soon as any of its keys is set, so a template can declare a
 * box with nothing but a fill.
 * @returns {Record<string, Record<string, any>>}
 */
export function calloutView(resolved) {
  const out = {};
  for (const [k, v] of Object.entries(resolved || {})) {
    const m = /^callout\.([a-z][a-z0-9-]*)\.([A-Za-z]+)$/.exec(k);
    if (!m) continue;
    (out[m[1]] = out[m[1]] || {})[m[2]] = v;
  }
  return out;
}

/**
 * The callout kind a heading declares, or ''. Two doors, one meaning:
 *   ### Anything at all {:::quick-lab}     the marker, always
 *   #### Quick Lab                          the label, when name matching is on
 * An unknown `:::name` is NOT a callout (reported by check, never silently a
 * box), and name matching compares the STRIPPED title so a marked heading
 * never double-binds.
 */
export function calloutKindOf(marks, callouts, { labelMatch = false } = {}) {
  if (!callouts) return '';
  const b = marks && marks.block;
  if (b && callouts[b]) return b;
  if (b) return ''; // marked for some OTHER block (front matter) — not this box
  if (labelMatch && marks && marks.title) {
    const t = marks.title.trim().toLowerCase();
    for (const [kind, cfg] of Object.entries(callouts)) {
      if (cfg && typeof cfg.label === 'string' && cfg.label.trim().toLowerCase() === t) return kind;
    }
  }
  return '';
}

/**
 * One box's effective config: the template's declaration plus the marker's
 * own `key=value` params (`{:::quick-lab width=4in place=margin}`), so a
 * single box can sit differently without a template edit.
 */
const CALLOUT_PARAM_KEYS = new Set(['fill', 'stroke', 'accent', 'inset', 'radius', 'size', 'width',
  'place', 'rule', 'break', 'sink', 'align', 'titleSize', 'titleCase', 'breakInside', 'numbered']);
export function calloutConfig(kind, callouts, params) {
  const base = (callouts && callouts[kind]) || {};
  if (!params) return base;
  const out = { ...base };
  for (const [k, v] of Object.entries(params)) {
    if (!CALLOUT_PARAM_KEYS.has(k)) continue;
    out[k] = k === 'numbered' ? v !== 'false' : v;
  }
  return out;
}

/** Per-kind CSS so the editor paints the same boxes the page does. */
export function calloutsToCss(resolved, { scope = '' } = {}) {
  const rules = [];
  for (const [kind, c] of Object.entries(calloutView(resolved))) {
    const box = [];
    if (c.fill) box.push(`background: ${c.fill}`);
    if (c.stroke && c.rule !== 'left' && c.rule !== 'none') box.push(`border: 1px solid ${c.stroke}`);
    if (c.rule === 'left') box.push(`border-left: 3px solid ${c.accent || c.stroke || 'currentColor'}`);
    if (c.rule === 'top') box.push(`border-top: 2px solid ${c.accent || c.stroke || 'currentColor'}`);
    if (c.radius) box.push(`border-radius: ${lengthToCss(c.radius)}`);
    if (c.inset) box.push(`padding: ${lengthToCss(c.inset)}`);
    if (c.size) {
      const pt = lengthToPt(c.size);
      box.push(`font-size: ${pt != null ? `${+(pt * 4 / 3).toFixed(2)}px` : lengthToCss(c.size)}`);
    }
    if (box.length) rules.push(`${scope}.docs-callout[data-callout="${kind}"] { ${box.join('; ')}; }`);
    const title = [];
    if (c.accent) title.push(`color: ${c.accent}`);
    if (c.titleFont) title.push(`font-family: ${fontToCss(c.titleFont)}`);
    if (c.titleSize) {
      const pt = lengthToPt(c.titleSize);
      title.push(`font-size: ${pt != null ? `${+(pt * 4 / 3).toFixed(2)}px` : lengthToCss(c.titleSize)}`);
    }
    if (c.titleCase === 'upper') title.push('text-transform: uppercase', 'letter-spacing: .06em');
    // a filled title bar reads as a label, not as coloured text on the fill
    if (c.titleFill) title.push(`background: ${c.titleFill}`, 'color: #ffffff', 'padding: 3px 8px', 'border-radius: 3px', 'display: inline-block');
    if (title.length) rules.push(`${scope}.docs-callout-title[data-callout="${kind}"] { ${title.join('; ')}; }`);
  }
  return rules.join('\n');
}

/**
 * Nested view of the flat numbering.* keys, in the shape academic.js's
 * computeNumbering and the serializers consume: { kind: { word, block, refs,
 * numberAt, captionNumberOnly } }. Replaces mergeNumbering — flat keys merge
 * under the one generic rule, this is only a READ adapter.
 * @returns {Record<string, Record<string, any>>}
 */
export function numberingView(resolved) {
  const out = {};
  for (const [k, v] of Object.entries(resolved)) {
    const m = /^numbering\.([a-z][a-z0-9-]*)\.([A-Za-z]+)$/.exec(k);
    if (!m) continue;
    (out[m[1]] = out[m[1]] || {})[m[2]] = v;
  }
  return out;
}

/** section.<label>.* view: { label: { break, paragraphNumbers, startsDivision } }
 * @returns {Record<string, Record<string, any>>} */
export function sectionPolicyView(resolved) {
  const out = {};
  for (const [k, v] of Object.entries(resolved)) {
    const m = /^section\.([a-z0-9-]+)\.([A-Za-z]+)$/.exec(k);
    if (!m) continue;
    (out[m[1]] = out[m[1]] || {})[m[2]] = v;
  }
  return out;
}

/* ------------------------------------------------------- length lowering --- */

export function parseLength(v) {
  const m = /^(-?\d+(?:\.\d+)?)(pt|mm|cm|in|pc|em|%)$/.exec(String(v || ''));
  if (!m) return null;
  return { n: parseFloat(m[1]), unit: m[2] };
}

const PT_PER = { pt: 1, mm: 72 / 25.4, cm: 72 / 2.54, in: 72, pc: 12 };

/** Absolute length → pt (null for em/%). */
export function lengthToPt(v) {
  const p = parseLength(v);
  if (!p || !(p.unit in PT_PER)) return null;
  return p.n * PT_PER[p.unit];
}

/** Length → CSS. Absolute units pass through (CSS understands pt/cm/in/mm);
 *  em and % are native. */
export const lengthToCss = (v) => String(v);

/* ------------------------------------------------------------ css lowering - */

const CSS_FONT_ROLE = { serif: 'serif', sans: 'sans-serif', mono: 'monospace' };
export function fontToCss(list) {
  return (Array.isArray(list) ? list : [list])
    .map((f) => (CSS_FONT_ROLE[f] ? CSS_FONT_ROLE[f] : `'${f}'`))
    .join(', ');
}

const CSS_SELECTOR = {
  body: '.tiptap',
  title: '.tiptap .doc-title',
  heading1: '.tiptap h1', heading2: '.tiptap h2', heading3: '.tiptap h3',
  heading4: '.tiptap h4', heading5: '.tiptap h5', heading6: '.tiptap h6',
  blockquote: '.tiptap blockquote',
  code: '.tiptap code', codeBlock: '.tiptap pre',
  caption: '.tiptap figcaption, .tiptap .tbl-caption, .tiptap .code-caption',
  table: '.tiptap table', tableHeader: '.tiptap th',
  list: '.tiptap ul, .tiptap ol',
  footnote: '.tiptap .fn-def',
};

const WEIGHT_CSS = { thin: 100, light: 300, regular: 400, medium: 500, semibold: 600, bold: 700, black: 900 };

/**
 * The resolved style table → one generated scoped stylesheet. THE shared css
 * lowering: the editor sheet and the HTML export both call this, which is what
 * removes divergence #3 (fm.styles reaching one surface and not another).
 * Emits only what differs from the css native defaults (the emission rule).
 */
/**
 * Which STYLE declarations belong to a TEMPLATE rather than to the writer —
 * the editor's `editor.templateFonts` opt-out (the paper always uses them).
 * It covers the whole typographic set, not just the typefaces: sizes, colors,
 * weights, leading and spacing a template chose for the PAGE would otherwise
 * reshape the writing surface too, and unchecking the box is a request for
 * the app's own reading defaults.
 *
 * Two ways a style arrives from a template. A built-in, a venue variant or a
 * `template: <name>` binding resolves as its own layer, so `origin` names it.
 * A custom template applied from the gallery COPIES its keys into the
 * document, so origin says 'document' for every one — `shelfKeys` (that
 * card's own key set) is what separates them: a value still equal to the
 * card's came from the card, and one the writer has since changed differs.
 *
 * @returns {((key: string) => boolean) | null} null when nothing is skipped.
 */
export function templateStyleSkipper({ resolved, origin, shelfKeys } = {}) {
  if (!resolved || resolved['editor.templateFonts']) return null;
  if (!origin && !shelfKeys) return null;
  return (key) => {
    if (origin && origin[key] && origin[key] !== 'document') return true;
    if (shelfKeys && key in shelfKeys) {
      return JSON.stringify(shelfKeys[key]) === JSON.stringify(resolved[key]);
    }
    return false;
  };
}

/**
 * @param {object} resolved
 * @param {{ scope?: string, skipKey?: (key: string) => boolean }} [opts]
 *   `skipKey` drops individual declarations (the editor's template-typography
 *   opt-out: family, size, color, weight, leading, spacing). The typeset,
 *   PDF and HTML paths never pass it, so the page keeps every declaration.
 */
export function stylesToCss(resolved, { scope = '', skipKey } = {}) {
  const rules = [];
  for (const [el, sel] of Object.entries(CSS_SELECTOR)) {
    const decls = [];
    const key = (p) => `style.${el}.${p}`;
    const has = (p) => resolved[key(p)] !== undefined && shouldEmit('css', key(p), resolved)
      && !(skipKey && skipKey(key(p)));
    if (has('font')) decls.push(`font-family: ${fontToCss(resolved[key('font')])}`);
    if (has('size')) {
      const v = resolved[key('size')];
      const pt = lengthToPt(v);
      decls.push(`font-size: ${pt != null ? `${+(pt * 4 / 3).toFixed(2)}px` : lengthToCss(v)}`);
    }
    if (has('weight')) decls.push(`font-weight: ${WEIGHT_CSS[resolved[key('weight')]] || 400}`);
    if (has('style') && resolved[key('style')] !== 'normal') decls.push(`font-style: ${resolved[key('style')] === 'oblique' ? 'oblique' : 'italic'}`);
    if (has('case') && resolved[key('case')] !== 'none') {
      decls.push(resolved[key('case')] === 'upper' ? 'text-transform: uppercase' : 'font-variant: small-caps');
    }
    if (has('color') && resolved[key('color')] !== 'auto') decls.push(`color: ${resolved[key('color')]}`);
    if (has('align') && !INLINE_ONLY.has(el)) decls.push(`text-align: ${resolved[key('align')]}`);
    if (has('leading') && !INLINE_ONLY.has(el)) decls.push(`line-height: ${resolved[key('leading')]}`);
    if (has('spaceBefore') && !INLINE_ONLY.has(el)) decls.push(`margin-top: ${lengthToCss(resolved[key('spaceBefore')])}`);
    if (has('spaceAfter') && !INLINE_ONLY.has(el)) decls.push(`margin-bottom: ${lengthToCss(resolved[key('spaceAfter')])}`);
    if (decls.length) {
      const scoped = sel.split(', ').map((s) => `${scope}${s}`).join(', ');
      rules.push(`${scoped} { ${decls.join('; ')}; }`);
    }
  }
  return rules.join('\n');
}
