/**
 * DECK PATTERN LIBRARY — deep-dive reference behind the vector agent guide.
 *
 * The core AGENT_GUIDE stays lean and states the LAWS; this module carries the
 * detailed, buildable specs and is fetched on demand via `guide { topic }`.
 *
 * These are GENERALIZED patterns — register, composition geometry, palette
 * strategy, type scale and slide purpose — abstracted across a large body of
 * publicly viewable professional decks. They are deliberately NOT descriptions
 * of individual decks: no deck is reconstructible from an entry here, no brand
 * identity or copy is carried, and every palette below is an ORIGINAL set
 * chosen to demonstrate the strategy rather than sampled from any one work.
 * Layout, colour strategy and type scale are ideas and facts, not expression.
 *
 * Geometry is given for a 1920x1080 slide with a 120px margin. Scale
 * proportionally for other sizes: every number is expressible as a fraction of
 * W or H, and the ones that matter most (margin 0.0625W, optical centre 0.45H)
 * are noted where used.
 */


/**
 * TYPEFACE ROSTER — the ONLY families that resolve. An unknown fontFamily falls
 * back to the default sans SILENTLY, with no error, which is the single most
 * effective way to make every visual direction collapse into the same look:
 * the typeface is what carries a register, so a Deco or synthwave direction set
 * in the fallback grotesque is just centred caps on a colour.
 * ALWAYS pick from this list, and match the exact string ("Source Serif 4",
 * not "Source Serif").
 */
export const FONTS = ["Abril Fatface", "Albert Sans", "Alfa Slab One", "Anton", "Archivo", "Archivo Black", "Bebas Neue", "Bitter", "Caveat", "Cormorant", "Crimson Pro", "DM Sans", "DM Serif Display", "Dancing Script", "EB Garamond", "Epilogue", "Figtree", "Fira Code", "Fraunces", "IBM Plex Mono", "Inconsolata", "Inter", "Inter Tight", "JetBrains Mono", "Kalam", "Karla", "Lexend", "Libre Baskerville", "Lora", "Manrope", "Merriweather", "Montserrat", "Mulish", "Noto Sans JP", "Noto Sans KR", "Noto Sans SC", "Noto Sans Symbols", "Noto Sans Symbols 2", "Noto Sans TC", "Noto Serif", "Noto Serif JP", "Nunito", "Nunito Sans", "Open Sans", "Oswald", "Outfit", "Pacifico", "Playfair Display", "Plus Jakarta Sans", "Poppins", "Raleway", "Righteous", "Roboto", "Roboto Mono", "Rubik", "STIX Two Text", "Sacramento", "Satisfy", "Shadows Into Light", "Sora", "Source Code Pro", "Source Serif 4", "Space Grotesk", "Space Mono", "Spectral", "Work Sans", "Zilla Slab"];

/** Display faces that actually change a register, grouped by the look they carry. */
export const FONT_ROLES = {
  grotesque: ['Inter', 'Inter Tight', 'Archivo', 'Work Sans', 'Figtree', 'Manrope', 'Albert Sans'],
  heavyDisplay: ['Archivo Black', 'Anton', 'Alfa Slab One', 'Bebas Neue', 'Oswald', 'Righteous'],
  editorialSerif: ['Playfair Display', 'Fraunces', 'DM Serif Display', 'Abril Fatface', 'Lora', 'Libre Baskerville'],
  classicalSerif: ['Cormorant', 'EB Garamond', 'Crimson Pro', 'Spectral', 'Source Serif 4', 'STIX Two Text'],
  mono: ['JetBrains Mono', 'IBM Plex Mono', 'Space Mono', 'Fira Code', 'Source Code Pro', 'Roboto Mono', 'Inconsolata'],
  geometricSans: ['Poppins', 'Montserrat', 'Sora', 'Outfit', 'Lexend', 'Space Grotesk', 'Plus Jakarta Sans'],
  humanist: ['Karla', 'Nunito', 'Nunito Sans', 'Mulish', 'Rubik', 'Epilogue'],
  script: ['Caveat', 'Kalam', 'Shadows Into Light', 'Dancing Script', 'Pacifico', 'Sacramento', 'Satisfy'],
  cjk: ['Noto Serif JP', 'Noto Sans JP', 'Noto Sans SC', 'Noto Sans TC', 'Noto Sans KR'],
  slab: ['Zilla Slab', 'Bitter', 'Merriweather', 'Noto Serif'],
};

/** Shared spacing scale — every gap in this library is a multiple of 8. */
export const SPACING = [8, 16, 24, 32, 40, 56, 80, 120, 160, 240];

/**
 * Type scales by register. Sizes are px on a 1920x1080 slide.
 * `ratio` is display:body — under 2x reads as a mistake rather than hierarchy.
 */
export const TYPE_SCALES = {
  presented: { eyebrow: 20, display: 120, heading: 48, body: 28, caption: 18, ratio: 4.3, lineHeight: { display: 0.95, body: 1.5 } },
  statement: { eyebrow: 20, display: 150, heading: 56, body: 30, caption: 18, ratio: 5.0, lineHeight: { display: 0.92, body: 1.4 } },
  read: { eyebrow: 14, display: 56, heading: 34, body: 20, caption: 14, ratio: 2.8, lineHeight: { display: 1.1, body: 1.55 } },
  keynote: { eyebrow: 24, display: 180, heading: 72, body: 36, caption: 20, ratio: 5.0, lineHeight: { display: 0.9, body: 1.4 } },
};

/**
 * Palette STRATEGIES. Each is a recipe, not a brand: the hexes are original
 * demonstration values. The strategy is the transferable part — how many hues,
 * what each role does, and where the accent is allowed to appear.
 */
export const PALETTES = {
  monoPlusOne: {
    strategy: 'One ink, one ground, ONE accent reserved exclusively for data or a single CTA. The most reliable choice for anything that must look credible.',
    roles: { bg: '#ffffff', surface: '#f4f4f2', ink: '#14161a', muted: '#6b7078', accent: '#c8382a' },
    accentRule: 'Accent appears at most twice per slide and never as decoration.',
  },
  darkLuminous: {
    strategy: 'Near-black ground, off-white ink, one luminous hue that appears ONLY inside a glow, gradient or 3D form — never as flat fill on type.',
    roles: { bg: '#0b0c10', surface: '#15171d', ink: '#f4f2ee', muted: '#8b8d96', accent: '#5b7cfa' },
    accentRule: 'If the accent appears as a flat rectangle the register breaks; keep it emissive.',
  },
  saturatedField: {
    strategy: 'One saturated hue covering the entire frame, a near-white ink, and a desaturated tint of the SAME hue for secondary text. Two values of one colour, nothing else.',
    roles: { bg: '#e8391f', ink: '#faf7f2', muted: '#f7bfb3', accent: '#faf7f2' },
    accentRule: 'Do not introduce a second hue. The restraint is the whole effect.',
  },
  warmEditorial: {
    strategy: 'Warm paper ground, near-black warm ink, one deep secondary for rules and pull quotes. Serif display carries the register.',
    roles: { bg: '#f7f3ea', surface: '#efe8d9', ink: '#1c1815', muted: '#6f665a', accent: '#7c2c2c' },
    accentRule: 'Accent belongs on rules, drop caps and quote marks, not on body text.',
  },
  tonalSingleHue: {
    strategy: 'A saturated ground plus 2-3 TONAL steps of the same hue for decorative type and shapes, with pure white reserved for readable text only.',
    roles: { bg: '#1b32e8', tone1: '#3a4ff2', tone2: '#6076f7', ink: '#ffffff', muted: '#c9d2ff' },
    accentRule: 'White is the scarcest value and marks what must be read. Never set decoration in it.',
  },
  duotonePrint: {
    strategy: 'Exactly two spot colours on a paper ground; overlaps multiply into a third value, and that intersection is the designed event.',
    roles: { bg: '#f6f1e5', spotA: '#ff5c8a', spotB: '#2b5bd8', ink: '#2a2a2a' },
    accentRule: 'Every overlap must multiply. An overlap that does not blend looks like a mistake.',
    blendCaveat: 'VERIFIED LIMITATION: setBlend { id, mode: "multiply" } persists on the node but does NOT render through exportPng - the overlap exports opaque. Note also that the argument is `mode`, not `blend`; a misnamed argument is silently ignored and defaults to normal while still returning ok. Until the export path supports blend, get the duotone overlap by drawing the INTERSECTION as an explicit third shape in the pre-multiplied colour and stacking it on top, rather than relying on the blend mode.',
  },
};

/**
 * COVER FAMILIES — across a large corpus of curated decks, covers reduce to
 * these six, and the deck type selects one. Each carries buildable geometry.
 */
export const COVER_FAMILIES = [
  {
    id: 'type-as-field',
    use: 'Trend reports, culture and studio decks, manifestos. Anything with ONE concept word.',
    palette: ['tonalSingleHue', 'duotonePrint'],
    geometry: 'Decorative copies of the key word at 200-440px filling the frame and bleeding off every edge. Two bands maximum on a 1080 frame, with a CLEAN horizontal channel between them for the readable block. Readable title 60-90px at x=120, subtitle directly under at 28-32px. Corners carry 18-20px caps metadata: mark top-left, year top-right, byline bottom-left.',
    signature: 'The type IS the artwork; the readable title is small and must LOSE to the texture.',
    failure: 'Equal-sized copies at similar angles tile into wallpaper. Vary scale ~2:1.4:1 and rotation by >10deg, and remember rotated extent = width x sin(angle) / 2.',
  },
  {
    id: 'numeral-as-hero',
    use: 'Annual reports, year-in-review, quarterly updates — anything whose identity carries a year or a single figure.',
    palette: ['monoPlusOne', 'saturatedField'],
    geometry: 'The numeral at 400-700px (40-65 percent of frame height), anchored left at x=120 with its optical centre near y=0.45H. One flat accent band 120-200px tall running full-bleed across the lower third, OR a single hairline. Deck name in 20px caps top-left. Nothing else.',
    signature: 'The number is the entire composition; every other element is a label.',
    failure: 'Setting the numeral under 300px, which turns a hero into a date stamp.',
  },
  {
    id: 'full-bleed-photo',
    use: 'Portfolio, consumer, culture, sports, anything with real photography.',
    palette: ['monoPlusOne', 'darkLuminous'],
    geometry: 'Image covers 0,0 to W,H with ZERO margin. Type occupies a RESERVED clean zone — normally lower-left at x=120 with the last baseline on y=H-120 — chosen where the image is calmest. Where the image is busy everywhere, a SCRIM behind the type - and the scrim must be a linear GRADIENT fading to fully transparent, never a flat rect, which reads as a black bar laid across the picture rather than a darkening of it. Build it with setStyle { id, fill: { type: "linear", angle: 0, stops: [...] } } - note that applyStyle is for NAMED styles and will fail here - and note that with angle 0 offset 0 is the BOTTOM edge, so the opaque stop goes at offset 0 and the transparent stop at offset 1. Make the scrim about 55 percent of the frame height so the fade is gradual.',
    signature: 'The photograph runs to all four edges; a photo inset inside a margin reads as a placeholder.',
    failure: 'Type over a busy region with no scrim. See the legibility law: contrast is judged against what is ACTUALLY behind the text.',
  },
  {
    id: 'flat-colour-field',
    use: 'Statement and manifesto covers, provocations, section openers for a bold deck.',
    palette: ['saturatedField'],
    geometry: 'One saturated hue over the whole frame. Display 140-170px at line-height 0.92 spanning cols 1-9 (width ~1500), anchored so the block sits between y=470 and y=780. Eyebrow 20px caps at (120,120), year 20px caps top-right, one 30px support line with its baseline near y=930. No imagery, no shapes, no gradient.',
    signature: 'Confidence through restraint — the absence of any graphic IS the design.',
    failure: 'Adding a shape or gradient "so it is not too plain", which converts a statement into decoration.',
  },
  {
    id: 'centred-wordmark',
    use: 'Brand guidelines, identity decks, capability decks. The convention readers expect.',
    palette: ['monoPlusOne', 'warmEditorial'],
    geometry: 'Wordmark or logotype centred on both axes, optically raised to y=0.45H, at 15-30 percent of frame width. At most one subtitle line 24-28px, centred, 56-80px below. Margins deliberately enormous — 200px plus. Optional edition line in 16px caps at the bottom margin.',
    signature: 'Symmetry is the decision; the emptiness signals seriousness.',
    failure: 'Filling the space. This family is defined by what is omitted.',
  },
  {
    id: 'dark-luminous-form',
    use: 'Product, SaaS, technical pitch and sales decks.',
    palette: ['darkLuminous'],
    geometry: 'Full-bleed multi-hue gradient ground, ONE three-dimensional luminous form (ribbon, arc, orb, sweep) crossing the frame and bleeding off every edge. Wordmark centred on the vertical axis at 80-120px, at most two short centred lines beneath at 24-28px. No date, no page number, no second graphic.',
    signature: 'The luminous form passes AROUND the wordmark, never through it, so the type keeps a clean zone inside a busy field.',
    failure: 'Two glowing forms, or the form crossing the type. One form, and it yields to the text.',
  },
];

/**
 * CROSS-CUTTING DEVICES — small moves that appear across many slide types and
 * carry most of the difference between "systematic" and "assembled". Each is
 * cheap to apply and each has a strict budget; overusing them is the failure.
 */
export const DEVICES = [
  {
    id: 'accent-on-clause',
    what: 'Inside a multi-line statement, set only the CRITICAL clause in the accent colour, leaving the rest in ink.',
    how: 'Split the sentence across text nodes or use rich runs. Accent the clause that carries the argument, never a whole sentence and never a random keyword.',
    budget: 'One accented clause per slide.',
    failure: 'Accenting several fragments, which turns emphasis into decoration and leaves nothing emphasised.',
  },
  {
    id: 'hand-drawn-annotation',
    what: 'A single informal marker over set type - a loose circle round a key figure, an underline, a curl connecting two elements.',
    how: 'addPath with a smooth open curve in the accent colour, 3-5px stroke, deliberately imperfect. Draw it OVER the type it marks, never through the letterforms.',
    budget: 'ONE per slide, and not on every slide of a deck.',
    failure: 'Multiple scribbles, or a scribble crossing the text it is meant to highlight, which destroys legibility.',
  },
  {
    id: 'recurring-role-eyebrow',
    what: 'The same small caps label repeated on every slide of a section ("What we learned", "The ask") so the deck announces each slide role.',
    how: '18-24px caps, letterSpacing 3, muted or accent, always at the same x and y across the section.',
    budget: 'One label vocabulary per deck; do not invent a new phrase per slide.',
    failure: 'Varying its position slide to slide, which reads as drift rather than system.',
  },
  {
    id: 'uniform-logo-row',
    what: 'A row of third-party logos flattened to ONE visual weight - single muted grey, equal optical size, even spacing.',
    how: 'Bottom band at y around 880-940, logos at equal HEIGHT (not equal width), 56-80px gaps, all in the muted tone.',
    budget: 'One row, 5-10 marks.',
    failure: 'Leaving logos in their brand colours, which makes the row a rainbow and implies endorsement. Sizing by width rather than optical height, which makes wide marks dominate.',
  },
  {
    id: 'staggered-card-stack',
    what: 'Three or four short quotes or complaints as rounded cards, each offset horizontally 20-40px from its neighbour rather than left-aligned.',
    how: 'Cards 400-560px wide, 24px radius, 24-32px inner padding, italic 22-26px text, vertical gap 24px, alternating x offsets.',
    budget: 'Three or four cards. Five reads as a list and should become a table.',
    failure: 'Perfect alignment, which turns distinct voices into a form.',
  },
  {
    id: 'halftone-texture-ground',
    what: 'A dotted or halftone rendering of a map, globe or shape as a muted background field, with live data sitting on top.',
    how: 'Very low contrast against the ground (8-15 percent), bleeding off at least two edges, never competing with the data pinned to it.',
    budget: 'One texture field per slide.',
    failure: 'Raising its contrast until it competes with the data it is supposed to host.',
  },
  {
    id: 'data-pill',
    what: 'A small filled rounded label pinned to a position on a map or diagram, carrying one word or number.',
    how: 'Accent fill, ink or white text at 18-22px, 12px vertical and 20px horizontal padding, full radius. Connect to its anchor with a 1-2px line only when the anchor is ambiguous.',
    budget: 'Up to about a dozen; beyond that the map becomes a list and should be one.',
    failure: 'Overlapping pills, which is the same slop rule as any other overlap - separate them or step the tone.',
  },
];

/**
 * INTERIOR SLIDE PATTERNS keyed by PURPOSE, each carrying SEVERAL layout
 * variants. Pick the purpose first, then the variant that fits the content you
 * actually have (photography or not, one number or three, five steps or three).
 */
export const SLIDE_PATTERNS = [
  {
    purpose: 'agenda / contents',
    when: 'Only for decks past ~30 slides. In a 9-14 slide deck a contents page is padding.',
    variants: [
      { id: 'numbered-left-list', geometry: 'Numbered items at 40-48px in cols 1-6, 56px leading, numbers in the muted tone at the same size as the label. Right half EMPTY or one full-bleed image.', when: 'Presented decks and short reports.', failure: 'Two balanced columns, which reads as a form rather than a document opening.' },
      { id: 'chapter-index-with-folios', geometry: 'Two-level title at ~25 percent height. Chapter rows at 28-32px with a hairline between each and a right-aligned page number in the muted tone. Rows 64px apart, full content width.', when: 'Reports and guidelines past 60 pages, where the reader navigates rather than listens.', failure: 'Omitting the page numbers, which makes an index decorative.' },
    ],
  },
  {
    purpose: 'statement / problem',
    when: 'One painful specific, never a bulleted list of pains.',
    variants: [
      { id: 'pull-quote', geometry: '90-110px spanning cols 2-11, optically centred at y=460. Attribution 20px caps 80px below the last line, flush left with the quote.', when: 'An external voice, or the single sharpest line in the deck.', failure: 'Quotation marks set as large decorative glyphs that unbalance the block.' },
      { id: 'assertion-accent-clause', geometry: 'Statement 48-64px over 3-5 short lines in cols 1-7, with the critical clause in the accent colour. Recurring role eyebrow 24px caps above at 40px gap. Optional hand-drawn circle on the key figure. Source footnote 14px at the bottom margin.', when: 'The argument hinges on one clause or one number, and you can cite it.', failure: 'Accenting the whole statement, which removes the emphasis it was meant to create.' },
      { id: 'image-plus-short-statement', geometry: 'Full-bleed photograph, statement 56-72px in a reserved clean zone (usually lower-left, last baseline on y=H-120), scrim behind if the image is busy there.', when: 'The problem is human and you have real photography.', failure: 'Type over a busy region with no scrim.' },
    ],
  },
  {
    purpose: 'single metric / traction',
    when: 'The number IS the argument.',
    variants: [
      { id: 'hero-number', geometry: 'Number 320-480px anchored at x=120, label ABOVE in 24px caps, one 32px context line below. Anchor the block toward the bottom margin. Nothing else on the slide.', when: 'One number matters more than the others.', failure: 'Surrounding it with supporting metrics, which destroys the focal point.' },
      { id: 'stat-row', geometry: 'Three numbers at 80-110px on a shared baseline at x=120/420/720, each with a 20-24px label directly beneath in the muted tone. Sits as a BAND beneath a statement block, not as the whole slide.', when: 'Three facts are jointly the point and no single one leads.', failure: 'More than four figures, which becomes a table pretending to be a headline.' },
      { id: 'proportional-circles', geometry: 'Two or three circles whose AREA encodes the values, the largest 500-800px and bleeding off the right edge, each carrying its figure at 80-140px inside plus a 20px caps label. Statement block occupies cols 1-6 on the left.', when: 'Two magnitudes must be FELT relative to each other (market size, before/after scale).', failure: 'Sizing by diameter rather than area, which exaggerates the ratio and is straightforwardly misleading. Two placement errors found in build: (a) a nested circle must be FULLY inside its parent - one that STRADDLES the parent edge while filled in the ground colour stops reading as a disc and becomes a NOTCH bitten out of the parent, destroying the containment meaning; (b) after positioning the child, re-check the PARENT label, which the child will usually occlude - move the parent figure into the region the child does not cover rather than shrinking it.' },
    ],
  },
  {
    purpose: 'market size',
    when: 'Sizing the opportunity.',
    variants: [
      { id: 'proportional-circles', geometry: 'As above: nested or overlapping circles, area-encoded, the outer one bleeding off frame, each labelled with figure and definition. Derivation line 18-20px at the bottom margin.', when: 'Default. Shows containment (a segment inside a market) honestly.', failure: 'Unlabelled circles, or omitting how the number was derived.' },
      { id: 'number-plus-derivation', geometry: 'Hero number at 320-420px, and directly beneath it ONE line stating the arithmetic that produced it, at 28-32px in the muted tone.', when: 'The number is contested and the method is the credibility.', failure: 'A bare number with no derivation, which reads as a guess to anyone numerate.' },
    ],
    avoid: 'The three-concentric-circle TAM/SAM/SOM diagram. It is a cliche, it is almost never drawn to area, and it says nothing the two variants above do not say better.',
  },
  {
    purpose: 'process / how it works',
    when: 'Explaining a mechanism. Three to five steps; beyond five it is two slides or a diagram.',
    variants: [
      { id: 'three-up-columns', geometry: 'Columns at x=120/700/1280, w=520, tops aligned at y=420, top 300px reserved for the title. Each: hairline or numeral, 40px heading, 24px body at line-height 1.5 under 5 lines.', when: 'Three parallel, independent parts.', failure: 'Unequal column heights, and connector arrows carrying no information.' },
      { id: 'numbered-rail', geometry: 'A 2px horizontal rule at y=540 spanning the full content width, with 4-6 nodes on it. Each node: a filled 16px dot centred on the rule, a numeral above at 32px in the accent, a 28px label and a 20px description below. Size the node COLUMNS first: colW = (contentW - (n-1)*gutter) / n with a 60px gutter, then place node i at x = 120 + i*(colW + gutter). Every label is LEFT-aligned in its own column and the last column ends ON the right margin.', when: 'The steps are SEQUENTIAL and order is the point.', failure: 'Uneven node spacing, which implies duration that is not intended. And the trap found in build: placing the first and last dots ON the margins and then giving every label the same width - the last label has nowhere to extend, so right-aligning it drives it back INTO its neighbour and the two texts overlap. Derive columns from the node count; do not place dots first and fit text afterwards.' },
      { id: 'stacked-rows', geometry: 'Full-width rows, each 120-140px tall, separated by hairlines. Per row: a numeral at x=120 in 40px muted, a 32px label at x=280, and a 20-24px description in a column starting at x=760 held to a 40-60 character measure.', when: 'Five or more steps, or a read-not-presented register.', failure: 'Squeezing five steps into five columns, which produces unreadable 12px body text.' },
      { id: 'single-diagram', geometry: 'One diagram occupying x 300-1620, y 280-880, with DIRECT labels on each element rather than a key. Maximum 5-7 nodes. Assertion title at (120,120).', when: 'The relationships are not linear.', failure: 'More than about seven nodes, at which point nobody traces it during a talk.' },
    ],
  },
  {
    purpose: 'comparison / competition',
    when: 'Positioning, before-and-after, us versus the status quo.',
    variants: [
      { id: 'two-panel-asymmetric', geometry: 'Panels at x 120-940 and x 980-1800, EQUAL height, each hugging its content (content + 56px padding). Anchor the pair on the bottom margin, bottom edge at y=H-120. Your panel takes the accent fill and heavier weight; the other stays on a neutral surface.', when: 'A clean binary: today versus with us.', failure: 'Styling both panels identically, which throws away the argument. Fixing panel height independently of content, which leaves a filled panel half empty.' },
      { id: 'assertion-plus-shortcomings', geometry: 'Left 55 percent: role eyebrow, then a 48-56px assertion with the critical clause accented. Right 40 percent: a 20px caps label, then a staggered stack of 3 rounded cards carrying short italic complaints. Uniform logo row along the bottom at y=880. Source footnote beneath.', when: 'You are naming incumbents and want to critique the CATEGORY rather than attack a company.', failure: 'Naming competitors inside the cards, which turns a category argument into a fight.' },
      { id: 'feature-matrix', geometry: 'Hairline table, rows = criteria, columns = players, your column tinted with a 6-10 percent accent wash and its header at full weight. Marks rather than ticks: a filled dot, a half dot, an empty ring.', when: 'ONLY when the rows are genuinely the buying criteria.', failure: 'A matrix engineered so you win every row, which every experienced reader discounts entirely.' },
    ],
  },
  {
    purpose: 'data / chart',
    when: 'The SHAPE of the data is the argument.',
    variants: [
      { id: 'chart-hero', geometry: 'Assertion title at (120,120) at 48px under 60 characters. Chart occupying x 120-1800, y 300-900. Direct labels at series ends, no legend, gridlines no heavier than 8 percent ink, accent ONLY on the series carrying the point.', when: 'One trend or comparison.', failure: 'A legend, and colouring every series equally.' },
      { id: 'small-multiples', geometry: 'A 3x2 or 4x2 grid of identical miniature charts, each 380x260 with a 24px label above, sharing ONE y-scale stated once. Gaps of 40px.', when: 'The same measure across many categories, where the pattern across panels is the finding.', failure: 'Per-panel y-scales, which makes the grid a lie.' },
      { id: 'hairline-table', geometry: 'No vertical rules, no outer border, no zebra fill, no header fill. Horizontal hairlines separate ROW GROUPS only. Headers muted, values full ink, consistent alignment down each column, footnote beneath at caption size.', when: 'Values must be read precisely rather than compared visually.', failure: 'Borders and fills, which read as a spreadsheet paste rather than typography.' },
    ],
  },
  {
    purpose: 'product / interface',
    when: 'Showing the thing itself.',
    variants: [
      { id: 'full-bleed-ui', geometry: 'The interface image bleeding off at least two edges, with ONE callout: a 20px caps label plus a short line, placed in the calmest region, optionally with a hand-drawn marker.', when: 'The product is visually self-explanatory.', failure: 'Five callouts, which turns a demo into a manual.' },
      { id: 'device-with-labels', geometry: 'Device or window mockup centred or right-anchored, occupying 55-70 percent of the frame, with 2-3 feature labels at 24px in the left column, each on its own row, connected by short hairlines.', when: 'Two or three specific capabilities matter.', failure: 'Leader lines crossing each other.' },
    ],
  },
  {
    purpose: 'team',
    when: 'Establishing that these people can do this.',
    variants: [
      { id: 'portrait-three-up', geometry: 'Three portraits at IDENTICAL crop and size (420x420, aligned tops at y=340), name at 32px directly beneath, role at 20px muted, and one 20px line on why THIS person for THIS problem.', when: 'You have consistent photography.', failure: 'Mismatched crops and backgrounds, which is the single most common way a team slide looks amateur.' },
      { id: 'map-stats-logos', geometry: 'Halftone map as a muted ground bleeding right. Data pills at country positions. Statement block in cols 1-5 with an accented clause. Stat row of three figures at 80-110px along y=760. Uniform prior-company logo row at y=900.', when: 'A distributed team, or NO usable portraits - this is the reliable answer to "we have no photos".', failure: 'Leaving the prior-company logos in brand colours, which implies those companies endorse you.' },
      { id: 'name-roster', geometry: 'Two or three columns of names at 24-28px with roles beneath at 18px muted, grouped under 20px caps section labels, hairline between groups.', when: 'Large teams, advisory boards, contributor credits in a report.', failure: 'Portraits at this scale, which become unreadable thumbnails.' },
    ],
  },
  {
    purpose: 'dense reference page',
    when: 'Report and guideline registers - read, not presented.',
    variants: [
      { id: 'asymmetric-prose-data', geometry: 'Running header top-left at 10-14px (deck name over section name). Two-level title at ~25 percent height. Prose column at ~25 percent width held to a 30-40 character measure, beside a 60-70 percent data area. Page number bottom-right. Footnote under the data at caption size.', when: 'Commentary must sit beside evidence.', failure: 'Applying presented-deck type sizes, which makes a readable document look shouted.' },
      { id: 'full-width-table-page', geometry: 'Two-level title, then a hairline table spanning the full content width, with the prose reduced to a single 20px standfirst above it held under 3 lines.', when: 'The table IS the page.', failure: 'Wrapping the table in a bordered container.' },
    ],
  },
  {
    purpose: 'section divider',
    when: 'Between acts. Punctuation, so it must feel abrupt.',
    variants: [
      { id: 'numeral-and-name', geometry: 'Inverted from body slides. 240px numeral plus 64px section name anchored bottom-left at y=880. 80 percent of the slide empty.', when: 'Default.', failure: 'Styling it like a content slide, removing the punctuation it exists to provide.' },
      { id: 'knockout-over-image', geometry: 'Full-bleed image, section numeral at 300-400px knocked out in white or the ground colour over it, name at 48px beneath.', when: 'The report has strong photography and long sections.', failure: 'An image busy enough that the numeral stops reading.' },
    ],
  },
  {
    purpose: 'closing / ask',
    when: 'Last slide.',
    variants: [
      { id: 'cover-reprise', geometry: 'Reuse the deck COVER family so it closes in the register it opened in, replacing the title with the ask: one number and its use.', when: 'Investor and sales decks.', failure: 'A thank-you slide, which wastes the last thing anyone looks at.' },
      { id: 'single-next-step', geometry: 'One line at 64-80px stating the next action, anchored lower-left, with contact details at 20px beneath in the muted tone.', when: 'Sales and proposal decks where the ask is a meeting, not money.', failure: 'A summary of everything already said.' },
    ],
  },
];

/** Deck skeletons by type — the ORDER of purposes, and the expected length. */
export const DECK_SKELETONS = {
  pitch: { slides: '10-14', order: ['cover', 'statement / problem', 'solution', 'process / how it works', 'single metric / traction', 'data / chart', 'comparison / competition', 'team', 'closing / ask'] },
  sales: { slides: '9-14', order: ['cover', 'statement / problem', 'solution', 'proof', 'comparison / competition', 'pricing', 'closing / ask'] },
  keynote: { slides: '40-80', order: ['cover', 'statement / problem', 'section divider', 'demonstration', 'single metric / traction', 'section divider', 'closing / ask'] },
  report: { slides: '60-120', order: ['cover', 'agenda / contents', 'section divider', 'dense reference page', 'data / chart', 'data table', 'section divider', 'methodology'] },
  guideline: { slides: '40-120', order: ['cover', 'agenda / contents', 'section divider', 'specimen', 'dense reference page', 'do and dont pairs', 'application mockups'] },
  portfolio: { slides: '12-40', order: ['cover', 'index', 'full-bleed photo', 'process / how it works', 'closing / ask'] },
};

/**
 * TEXTURE, EFFECTS AND ARTWORK — the expressive surface beyond flat shapes.
 *
 * THE SINGLE BIGGEST CAUSE OF BORING AGENT SLIDES: building everything from
 * `rect` + `ellipse` + `text`. That is roughly a tenth of what the editor can
 * draw, and it caps the output at flat vector diagrams no matter how good the
 * composition is. Professionally designed decks are full of photography,
 * illustration, grain, halftone, warped type, masked imagery and pattern —
 * texture is most of what separates "designed" from "assembled".
 *
 * Reach for these deliberately: pick at least ONE texture or effect per deck
 * and apply it consistently, the same way you pick a palette.
 */
export const TEXTURE = {
  gradients: {
    what: 'Four gradient types, not one: linear, radial, angular (conic) and diamond.',
    how: 'setStyle { id, fill: { type: "radial"|"angular"|"diamond"|"linear", stops: [{ offset, color, opacity }], angle?, cx?, cy?, r? } }. Stops accept per-stop opacity, so a gradient can fade to transparent.',
    use: 'radial for glows, orbs and vignettes; angular for iridescent or metallic sweeps; diamond for a soft box light; linear for scrims and grounds.',
    caution: 'With angle 0 on a linear fill, offset 0 is the BOTTOM edge.',
  },
  pathEffects: {
    what: 'Non-destructive, stackable distortion on PATH nodes: warp (14 envelope styles), roughen, zigzag, pucker-bloat, tweak and transform.',
    how: 'setPathFx { id, fx: [{ name, params }] } - up to 8 stacked, and the path stays editable. bakePathFx makes it permanent.',
    use: 'warp is how you get arc, bulge, flag, fish and shell envelopes on display type or shapes - the single most effective way to make a cover look designed rather than typeset. roughen turns a clean edge into a torn or hand-cut one. zigzag makes seismic lines. pucker-bloat makes blobs and stars organic.',
    caution: 'Only works on nodes with anchors. Shapes must be converted to paths first; setPathFx errors clearly if the node is not a path.',
  },
  generativeScripts: {
    what: 'Built-in generators run through runScript: scatter-path, repeat, spiral, speed-lines, transform-each, offset-path, gear, comic-page, trim-marks, brush-maker, image-trace.',
    how: 'listScripts to see them and their params, then runScript { id, args }.',
    use: 'scatter-path and repeat build halftone fields, dot grids, confetti and constellation textures without hand-placing hundreds of nodes. spiral and speed-lines make motion marks. transform-each rotates and offsets a whole selection with variance, which is how you get a scattered, non-mechanical field.',
  },
  patternsAndBrushes: {
    what: 'definePattern turns any artwork into a tiling fill; defineBrush turns artwork into an art, pattern or scatter brush applied along a stroke.',
    how: 'Draw the tile or motif, definePattern { ids, name } or defineBrush { ids, name, type }, then reference it as a fill or stroke.',
    use: 'This is the honest way to get riso dots, hatching, grain, tartan, terrazzo and dotted maps. A scatter brush along an invisible path gives an organic confetti trail.',
  },
  maskingAndBoolean: {
    what: 'setMask (vector, alpha or luminance) and booleanNodes (union, subtract, intersect, exclude).',
    use: 'Mask type INTO a photograph or gradient so the letterforms are filled with the image. Subtract a circle from a rect for a knockout. Intersect a headline with a shape for a partial-colour effect. Knockout numerals over imagery on section dividers.',
  },
  artwork: {
    what: 'addSvg accepts arbitrary SVG markup; addIcon places icon glyphs; addImage takes a url or library contentId; traceImage vectorises a raster.',
    use: 'addSvg is the escape hatch for anything the primitives cannot express - custom illustration, line drawings, logos, wave forms, complex ornament, editorial marks. If a layout needs a drawing rather than a diagram, author the SVG.',
    caution: 'Imagery is what most professional decks are mostly MADE of. A deck with no photograph, illustration or texture anywhere will read as a wireframe however well composed it is.',
  },
};

/**
 * LAYOUT REGISTERS beyond the archetype grid — approaches that are about
 * DENSITY and VOICE rather than element placement.
 */
export const LAYOUT_REGISTERS = [
  {
    id: 'typographic-collage',
    what: 'A full-frame field of many words at wildly mixed sizes, weights and colours, some highlighted with marker blocks, small images interspersed at odd angles.',
    when: 'Cataloguing a cultural moment, listing a category, showing volume or noise. Trend and culture reports.',
    how: 'Twenty to sixty short strings, sizes ranging 5x between smallest and largest, two or three highlight colours used as filled blocks behind individual words, slight rotations of 1-4 degrees on a minority of them, packed to the frame edges with almost no margin.',
    failure: 'Even sizes and a tidy grid, which turns energy into a word list.',
  },
  {
    id: 'essay-page',
    what: 'A page of genuine running prose at 18-22px in one or two narrow columns, with a coloured heading and a pull phrase, deliberately dense.',
    when: 'Report and manifesto registers where the reader is READING, not being presented to. Legitimately text-heavy.',
    how: 'Measure 45-65 characters, line-height 1.6, one accent-coloured heading, generous top margin, page folio. No bullets.',
    failure: 'Breaking it into bullets, which destroys the argument the prose is making.',
  },
  {
    id: 'diagram-on-black',
    what: 'A single conceptual diagram - venn, axis, matrix, flow - rendered in thin light strokes on a near-black ground with small caps labels.',
    when: 'One idea that is genuinely structural. Theory-led reports.',
    how: 'Strokes 1-2px in the ink colour, no fills or very low-opacity fills, labels 16-20px caps, the whole diagram occupying the middle 60 percent with wide empty margins.',
    failure: 'Filling the shapes, which makes a delicate diagram look like a pie chart.',
  },
  {
    id: 'full-bleed-editorial-image',
    what: 'One photograph or rendered image covering the entire frame with a small block of type in a reserved corner.',
    when: 'Anywhere you have real imagery. This is the most common professional slide and the one agent decks conspicuously lack.',
    how: 'Image to all four edges, gradient scrim if the type zone is busy, type at 16-24px in one corner or a display line lower-left.',
    failure: 'Not using imagery at all because the primitives are easier.',
  },
];

/**
 * DECK FLOWS — slide-by-slide structure, derived from the ordered slide
 * sequences of 146 professionally designed decks (8,483 slides total).
 *
 * This is STRUCTURE, not content: the order in which purposes appear, how long
 * decks actually run, how often sections are punctuated, and how decks open and
 * close. Counts below are the number of decks exhibiting the pattern, so you can
 * tell a convention from a habit.
 */
export const DECK_FLOWS = {
  guideline: {
    evidence: '45 decks',
    length: { p25: 39, median: 62, p75: 102, note: 'Brand guidelines are LONG. Under ~30 slides you are writing a logo sheet, not a guideline.' },
    opens: 'Cover, then a CONTENTS page (23 of 45 each). A section opener often lands within the first three slides.',
    closes: 'CONTACT (18 of 45) or a thank-you (8). Several close on applications/mockups instead - the brand in use is the last impression.',
    sectionCadence: 'A section opener every ~9 slides, in 31 of 45 decks. This is the strongest structural signal in the whole corpus: long decks are PUNCTUATED on a regular beat, not just at act boundaries.',
    canonicalOrder: [
      'Cover',
      'Contents',
      'Brand essence / positioning in one or two slides',
      'SECTION: Logo — primary wordmark, lockups, clearspace and minimum size, colour variants by context, co-branding, then a misuse/donts page',
      'SECTION: Colour — primary palette with values, then colour APPLIED across touchpoints',
      'SECTION: Typography — primary display face, secondary body face, hierarchy from headline to button, approved combinations',
      'SECTION: Grid and layout system',
      'SECTION: Imagery — photography direction and treatment, sometimes video treatment',
      'SECTION: Motifs — pattern, texture, iconography, illustration',
      'Applications and mockups (social, merchandise, signage, partnership lockups)',
      'Contact / stewardship',
    ],
    failure: 'Presenting the logo without clearspace and misuse pages, which are the two the reader actually needs. And omitting the applied-colour and applied-imagery slides: guidelines are judged on whether they show the brand IN USE.',
  },
  report: {
    evidence: '68 decks',
    length: { p25: 31, median: 45, p75: 71 },
    opens: 'Cover then CONTENTS (20 of 68 each). Methodology sometimes appears up front (4) rather than at the back.',
    closes: 'CONTACT (25 of 68), a closing slide (12), CREDITS (11), and METHODOLOGY (5) appended at the end.',
    sectionCadence: 'A section opener every ~9 slides in 26 of 68 decks.',
    canonicalOrder: [
      'Cover',
      'Contents',
      'Framing: what this report is and who it is for',
      'Methodology — either here or appended at the end, but it MUST exist',
      'SECTION opener, then a run of findings pages',
      'Repeat sections on the ~9-slide beat',
      'Credits / contributors',
      'Contact',
    ],
    middleIsNotCanonical: 'IMPORTANT NEGATIVE FINDING: unlike guidelines, report MIDDLES have almost no shared structure across the corpus - the keyword profile between 20 and 80 percent is dominated by topic words, not structural ones. So do not impose a template on a report body; derive its sections from the argument, and use the CADENCE (section opener every ~9 slides) rather than a fixed sequence.',
    failure: 'No methodology slide anywhere, which makes every number in the deck unciteable.',
  },
  portfolio: {
    evidence: '12 decks',
    length: { p25: 19, median: 32, p75: 49 },
    opens: 'Capabilities or intro, then expertise/positioning.',
    closes: 'CONTACT (7 of 12) then a thank-you (3).',
    canonicalOrder: [
      'Cover / capabilities introduction',
      'Expertise and specialisation',
      'CASE STUDY, usually as a TRIPLET: the project, the approach/methodology, then the results',
      'Repeat the triplet for two to four projects',
      'Service offerings and engagement types',
      'Team and leadership',
      'Collaboration process',
      'Contact, then a closing slide',
    ],
    signature: 'The case-study TRIPLET is the defining move: one project spread over three slides (what, how, outcome) rather than compressed into one. A portfolio that gives each project a single slide reads as a list of thumbnails.',
    failure: 'Leading with the team or the process instead of the work.',
  },
  pitch: {
    evidence: 'Small sample in this corpus; two clean short examples read in full.',
    length: { typical: '9-14 for sales, 10-20 for investor' },
    twoDistinctFlows: {
      salesPitch: 'Cover as a promise, better-way vision, the incumbent problem, the CONSEQUENCE of that problem, two or three solution attributes, outcome plus ease of migration, social proof as a customer logo row, then a low-friction CTA (free account or contact sales). NOTE what is ABSENT: no team, no market size, no funding ask. Nine slides.',
      investorPitch: 'Cover, problem, market opportunity, competitor shortcomings, the unified solution, product, founding team, advisors, funding request, closing. Twelve slides.',
    },
    failure: 'Mixing the two. A sales deck with a TAM slide and a team slide reads as a fundraise that wandered into the room; an investor deck with no team or ask is not a pitch.',
  },
  talks: {
    evidence: '4 decks',
    length: { median: 61 },
    note: 'Talk decks show the LEAST structural regularity of any category - the keyword profile is almost entirely topic-specific at every position. The speaker is the structure. Do not template a keynote; sequence it as an argument and let slide count run high with very little on each slide.',
  },
};

/** Structural laws that hold ACROSS categories, from the same corpus. */
export const FLOW_LAWS = [
  'CONTENTS pages are for long decks only. They appear in the opening three slides of guidelines and reports (both median 45+ slides) and essentially never in a 9-14 slide pitch.',
  'PUNCTUATE ON A BEAT. Long decks place a section opener roughly every 9 slides. Not at arbitrary act boundaries - on a regular cadence. This is the clearest single difference between a long deck that reads well and one that exhausts the reader.',
  'CLOSE ON CONTACT. Contact is the most common final slide in every category measured (guideline 18/45, report 25/68, portfolio 7/12). A bare thank-you is the weaker and less common choice.',
  'METHODOLOGY IS NOT OPTIONAL in a report, but its POSITION is a real choice: front-load it when the method IS the credibility, append it when the findings are the point.',
  'STRUCTURE IS CATEGORY-SPECIFIC AND MIDDLES DIFFER MOST. Guideline middles are highly canonical (logo, colour, type, grid, imagery, motifs, applications, in that order). Report and talk middles are not canonical at all. Match the deck type before reaching for any sequence.',
];

export const TOPICS = ['covers', 'slides', 'devices', 'texture', 'registers', 'palettes', 'type', 'fonts', 'skeletons', 'flows'];

/** Fetch one topic, or a compact index when none is named. */
export function patternTopic(topic) {
  switch (String(topic || '').toLowerCase()) {
    case 'covers': return { coverFamilies: COVER_FAMILIES };
    case 'slides': return { slidePatterns: SLIDE_PATTERNS };
    case 'devices': return { devices: DEVICES };
    case 'texture': return { texture: TEXTURE };
    case 'registers': return { layoutRegisters: LAYOUT_REGISTERS };
    case 'palettes': return { palettes: PALETTES };
    case 'type': return { typeScales: TYPE_SCALES, spacing: SPACING };
    case 'fonts': return { fonts: FONTS, fontRoles: FONT_ROLES, warning: 'An unknown fontFamily falls back to the default sans SILENTLY. Pick only from this list and match the exact string.' };
    case 'skeletons': return { deckSkeletons: DECK_SKELETONS };
    case 'flows': return { deckFlows: DECK_FLOWS, flowLaws: FLOW_LAWS };
    default: return {
      topics: TOPICS,
      hint: 'guide { topic } returns one of these deep-dive libraries. Fetch "covers" before designing a cover, "slides" before an interior slide, "skeletons" before planning a deck.',
      coverFamilyIds: COVER_FAMILIES.map((f) => f.id),
      slidePurposes: SLIDE_PATTERNS.map((s) => ({ purpose: s.purpose, variants: (s.variants || []).map((v) => v.id) })),
      devices: DEVICES.map((d) => d.id),
    };
  }
}
