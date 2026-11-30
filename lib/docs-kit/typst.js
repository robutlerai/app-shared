/**
 * Typst serializer — PM-JSON → Typst markup, plus publication template packs.
 * The paper surface compiles this through typst.ts (wasm); `.typ` export is
 * this serializer's output verbatim.
 *
 * Conventions carried over 1:1: figures emit `#figure(...) <fig:label>`,
 * crossrefs/citations emit `@label` (Typst's native syntax — same as Pandoc),
 * bibliography rides as a generated BibTeX file + `#bibliography(...)` with
 * Typst's native CSL styles.
 */

import {
  DEFAULTS, resolveFormat, shouldEmit, numberingView, sectionPolicyView, parseLength,
  declaredBlocks, extractFrontMatter, paraTexts, BUILTIN_BLOCKS, lengthToPt, claimableBlock,
  headingMarks, calloutView, calloutKindOf, calloutConfig, sectionEnd, isBlockTerminator,
} from './schema.js';
import { TEXTBOOK_EXAMPLE } from './examples.js';

/* ----------------------------------------------------------- escaping ---- */

const esc = (s) => String(s || '').replace(/\\/g, '\\\\').replace(/([#$*_`@<>\[\]])/g, '\\$1');

/* --------------------------------------------- LaTeX math → Typst math ---- */

const GREEK = 'alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi pi rho sigma tau upsilon phi chi psi omega Gamma Delta Theta Lambda Xi Pi Sigma Upsilon Phi Psi Omega'.split(' ');

// Non-brace LaTeX macros → Typst symbols/keywords. Applied longest-key-first so
// e.g. \subseteq beats \subset and \infty is not clipped to \in. Dotted values
// (union.sq, arrow.r.bar) are protected from the letter-splitter below.
const SYM = {
  // big operators
  bigsqcup: 'union.sq.big', bigcup: 'union.big', bigcap: 'sect.big', oint: 'integral.cont',
  sum: 'sum', prod: 'product', int: 'integral',
  // set / logic
  sqcup: 'union.sq', sqcap: 'sect.sq', setminus: 'without',
  subseteq: 'subset.eq', supseteq: 'supset.eq', subset: 'subset', supset: 'supset',
  cup: 'union', cap: 'sect', notin: 'in.not', in: 'in', ni: 'in.rev',
  emptyset: 'nothing', varnothing: 'nothing',
  forall: 'forall', exists: 'exists', neg: 'not', lnot: 'not',
  land: 'and', wedge: 'and', lor: 'or', vee: 'or',
  // relations
  leq: '<=', le: '<=', geq: '>=', ge: '>=', neq: '!=', ne: '!=',
  approx: 'approx', equiv: 'equiv', cong: 'tilde.equiv', simeq: 'tilde.eq', sim: 'tilde.op',
  propto: 'prop',
  // arrows
  Leftrightarrow: 'arrow.l.r.double', Rightarrow: 'arrow.r.double', Leftarrow: 'arrow.l.double',
  leftrightarrow: 'arrow.l.r', rightarrow: 'arrow.r', leftarrow: 'arrow.l', mapsto: 'arrow.r.bar',
  iff: 'arrow.l.r.double', implies: 'arrow.r.double', to: 'arrow.r', gets: 'arrow.l',
  // binary operators
  cdot: 'dot.op', times: 'times', div: 'div', pm: 'plus.minus', mp: 'minus.plus',
  ast: 'ast', star: 'star.op', circ: 'compose', bullet: 'bullet',
  oplus: 'plus.circle', otimes: 'times.circle', odot: 'dot.circle',
  // misc symbols
  infty: 'infinity', partial: 'diff', nabla: 'nabla', angle: 'angle', perp: 'perp',
  parallel: 'parallel', top: 'top', bot: 'bot', square: 'square',
  // delimiters
  langle: 'angle.l', rangle: 'angle.r', lfloor: 'floor.l', rfloor: 'floor.r',
  lceil: 'ceil.l', rceil: 'ceil.r',
  // dots
  ldots: 'dots.h', dots: 'dots.h', cdots: 'dots.h.c', vdots: 'dots.v', ddots: 'dots.down',
  // spacing
  qquad: 'wide', quad: 'quad',
};

// Multi-letter Typst function/operator names that MUST survive the splitter whole.
const FUNCS = ['sqrt', 'bb', 'cal', 'frak', 'bold', 'upright', 'italic', 'sans', 'mono', 'op',
  'hat', 'macron', 'tilde', 'arrow', 'overline', 'underline', 'dot', 'vec', 'root', 'abs', 'norm',
  'sin', 'cos', 'tan', 'cot', 'sec', 'csc', 'sinh', 'cosh', 'tanh', 'log', 'ln', 'exp',
  'lim', 'limsup', 'liminf', 'max', 'min', 'sup', 'inf', 'arg', 'gcd', 'deg', 'det', 'dim',
  'ker', 'hom', 'mod'];

// KEEP = every bare (non-dotted) multi-letter token we emit, so the implicit-
// multiplication splitter never shreds it. Derived from the tables so they
// cannot drift apart; dotted names (union.sq) are protected separately.
// …including the Typst FUNCTION names this module writes itself (mat, cases,
// sqrt, the accents, the alphabets). Without them the splitter reads `mat` as
// m·a·t and a matrix prints as "m a t(d e l i m: …)".
const EMITTED = ['mat', 'cases', 'delim', 'sqrt', 'op', 'bb', 'cal', 'frak', 'bold', 'upright', 'attach',
  'italic', 'sans', 'mono', 'hat', 'macron', 'tilde', 'arrow', 'overline', 'underline', 'dot', 'none',
  'accent', 'breve', 'caron', 'acute', 'grave', 'circle'];
const KEEP = new Set([...GREEK, ...FUNCS, ...EMITTED,
  ...Object.values(SYM).filter((v) => /^[A-Za-z]+$/.test(v))]);
const SYM_KEYS = Object.keys(SYM).sort((a, b) => b.length - a.length);

/** `\overset{\sim}{x}` is an ACCENT, not a superscript — these are the marks
 *  that have a Typst accent function of their own. */
const OVERSET_ACCENT = {
  sim: 'tilde', tilde: 'tilde', widetilde: 'tilde', hat: 'hat', widehat: 'hat',
  bar: 'macron', overline: 'overline', vec: 'arrow', rightarrow: 'arrow', to: 'arrow',
  dot: 'dot', ddot: 'dot.double', breve: 'breve', check: 'caron', acute: 'acute', grave: 'grave',
  circ: 'circle',
};
/** Marks with no accent function: drawn as a literal accent character. */
const OVERSET_CHAR = { frown: '\u2312', smile: '\u2323', leftarrow: '\u20d6', longrightarrow: '\u20d7' };

/** Environment → the delimiter Typst's `mat` should draw. */
const MAT_DELIM = {
  bmatrix: '[', Bmatrix: '{', pmatrix: '(', vmatrix: '|', Vmatrix: '||',
  matrix: '#none', smallmatrix: '#none', array: '#none',
};

/**
 * `\begin{bmatrix} a & b \\ c & d \end{bmatrix}` → `mat(delim: "[", a, b; c, d)`,
 * and `\begin{cases} … \end{cases}` → `cases(…)`. Innermost-first so a matrix
 * inside a matrix converts, and only for environments we know — anything else
 * is left exactly as it was rather than half-translated.
 */
export function matrixToTypst(src) {
  let s = String(src || '');
  const ENV = /\\begin\{([A-Za-z]+)\}((?:(?!\\begin\{)[\s\S])*?)\\end\{\1\}/;
  for (let i = 0; i < 8; i++) {
    const m = ENV.exec(s);
    if (!m) break;
    const [whole, env, bodyRaw] = m;
    if (!(env in MAT_DELIM) && env !== 'cases') {
      // an environment we do not model: leave it alone, but stop looping on it
      const at = s.indexOf(whole);
      s = s.slice(0, at) + whole.replace(/\\begin\{/, '\u0001begin{').replace(/\\end\{/, '\u0001end{') + s.slice(at + whole.length);
      continue;
    }
    const rows = bodyRaw.split(/\\\\/).map((r) => r.split('&').map((c) => c.trim()).filter((c, j, a) => c !== '' || a.length === 1));
    const body = rows.filter((r) => r.length).map((r) => r.join(', ')).join('; ');
    s = s.slice(0, m.index)
      + (env === 'cases' ? `cases(${body.replace(/;/g, ',')})` : `mat(delim: ${MAT_DELIM[env] === '#none' ? '#none' : `"${MAT_DELIM[env]}"`}, ${body})`)
      + s.slice(m.index + whole.length);
  }
  return s.replace(/\u0001/g, '\\');
}

/** Common-case LaTeX → Typst math (mitex needs the package registry — offline-safe subset instead). */
export function texToTypst(tex) {
  let s = String(tex || '');
  // MATRIX ENVIRONMENTS FIRST, before `\\` is flattened to a space: Typst
  // writes a matrix as mat(a, b; c, d), so the row and column separators have
  // to be read while they still mean something. Without this a matrix came
  // out as the literal text "{b m a t r i x} a & b c & d".
  s = matrixToTypst(s);
  // Scripts before the brace-consuming pass: `\sqrt{N_{\star}+n}` has nested
  // braces, so the `[^{}]*` argument patterns below cannot match it until the
  // inner `_{…}` is gone. Getting this order wrong left `\frac{a}{\sqrt{b}}`
  // as literal "{a}{sqrt {b}}" on the page.
  s = s.replace(/([\^_])\{([^{}]*)\}/g, '$1($2)');
  // brace-consuming conversions (so \frac args lose nested braces),
  // innermost-out for nesting. Fonts/accents become Typst wrapper functions.
  const BRACE = /\\(?:sqrt|text|operatorname|overset|underset|overline|underline|widehat|widetilde|boldsymbol|math(?:bf|rm|it|cal|bb|sf|tt|frak)|hat|bar|tilde|vec|ddot|dot)\s*\{/;
  for (let i = 0; i < 12 && BRACE.test(s); i++) {
    s = s
      .replace(/\\sqrt\s*\{([^{}]*)\}/g, 'sqrt($1)')
      .replace(/\\text\s*\{([^{}]*)\}/g, '"$1"')
      .replace(/\\operatorname\s*\{([^{}]*)\}/g, 'op("$1")')
      .replace(/\\mathbb\s*\{([^{}]*)\}/g, 'bb($1)')
      .replace(/\\mathcal\s*\{([^{}]*)\}/g, 'cal($1)')
      .replace(/\\mathfrak\s*\{([^{}]*)\}/g, 'frak($1)')
      .replace(/\\(?:mathbf|boldsymbol)\s*\{([^{}]*)\}/g, 'bold($1)')
      .replace(/\\mathrm\s*\{([^{}]*)\}/g, 'upright($1)')
      .replace(/\\mathit\s*\{([^{}]*)\}/g, 'italic($1)')
      .replace(/\\mathsf\s*\{([^{}]*)\}/g, 'sans($1)')
      .replace(/\\mathtt\s*\{([^{}]*)\}/g, 'mono($1)')
      .replace(/\\(?:widehat|hat)\s*\{([^{}]*)\}/g, 'hat($1)')
      .replace(/\\bar\s*\{([^{}]*)\}/g, 'macron($1)')
      .replace(/\\(?:widetilde|tilde)\s*\{([^{}]*)\}/g, 'tilde($1)')
      .replace(/\\vec\s*\{([^{}]*)\}/g, 'arrow($1)')
      .replace(/\\overline\s*\{([^{}]*)\}/g, 'overline($1)')
      .replace(/\\underline\s*\{([^{}]*)\}/g, 'underline($1)')
      .replace(/\\ddot\s*\{([^{}]*)\}/g, 'dot.double($1)')
      .replace(/\\dot\s*\{([^{}]*)\}/g, 'dot($1)')
      // \overset{MARK}{BASE}: when MARK is an ACCENT the result is an accent,
      // not a superscript. Typst's `attach(…, t:)` is the superscript slot, so
      // routing everything there printed `ω˜` with the tilde raised to the
      // upper right instead of sitting over the letter. (The docx importer
      // writes \overset{\sim}{\omega} for a tilde, so this is the common case.)
      .replace(/\\overset\s*\{\s*\\([a-zA-Z]+)\s*\}\s*\{([^{}]*)\}/g, (m, mark, base) => {
        const fn = OVERSET_ACCENT[mark];
        if (fn) return `${fn}(${base})`;
        const chr = OVERSET_CHAR[mark];
        if (chr) return `accent(${base}, "${chr}")`;
        return m; // unknown mark: leave it for the generic rule below
      })
      // two-argument marks with no accent meaning: Typst attaches
      .replace(/\\overset\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g, (m, mark, base) =>
        (mark.trim() ? `attach(${base}, t: ${mark})` : base))
      .replace(/\\underset\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g, (m, mark, base) =>
        (mark.trim() ? `attach(${base}, b: ${mark})` : base));
  }
  // ^{xy} / _{xy} → ^(xy) / _(xy) again: a wrapper above may have exposed one
  s = s.replace(/([\^_])\{([^{}]*)\}/g, '$1($2)');
  // \frac{a}{b} → (a)/(b)  (innermost-first)
  for (let i = 0; i < 8 && /\\frac/.test(s); i++) {
    const before = s;
    s = s.replace(/\\frac\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g, '($1)/($2)');
    if (s === before) break;
  }
  // spacing / escaped delimiters not covered by the symbol table
  s = s
    .replace(/\\\\/g, ' ')
    .replace(/\\[,;:! >]/g, ' ')
    // `\left.` / `\right.` are the DEGENERATE forms: the dot means "no
    // delimiter here", so the whole token goes. Stripping only the command
    // left the dot behind and the page read "(. sec z - 1.)²".
    .replace(/\\(?:left|right|bigl|bigr|Bigl|Bigr|biggl|biggr)\s*\./g, '')
    .replace(/\\left|\\right|\\bigl|\\bigr|\\Bigl|\\Bigr/g, '')
    .replace(/\\([{}%&#$|])/g, (_, c) => (c === '|' ? 'parallel ' : c));
  for (const g of GREEK) s = s.replace(new RegExp('\\\\' + g + '(?![A-Za-z])', 'g'), g + ' ');
  for (const k of SYM_KEYS) s = s.replace(new RegExp('\\\\' + k + '(?![A-Za-z])', 'g'), SYM[k] + ' ');
  // Operator macros (\log \sin \max \det …) are just the bare Typst identifier.
  s = s.replace(/\\([A-Za-z]+)/g, (m, w) => (KEEP.has(w) ? w + ' ' : m));
  // Any macro we STILL did not translate: drop it rather than leak a lone
  // backslash into Typst (one bad token aborts the whole compile — see \log → "og").
  s = s.replace(/\\[A-Za-z]+/g, '');
  // ^{xy} / _{xy} → ^(xy) / _(xy) (again, after macro expansion)
  s = s.replace(/([\^_])\{([^{}]*)\}/g, '$1($2)');
  // Typst treats multi-letter runs as variable NAMES — LaTeX implicit
  // multiplication (mc^2) must split into single letters (m c^2), except
  // quoted text, dotted Typst symbol names (union.sq) and known identifiers.
  s = s.replace(/"[^"]*"|[A-Za-z]+(?:\.[A-Za-z]+)+|[A-Za-z]{2,}/g, (w) => {
    if (w[0] === '"' || w.indexOf('.') >= 0 || KEEP.has(w)) return w;
    return w.split('').join(' ');
  });
  // Symbol expansion appends a trailing space — glue attachments back so
  // `\int_0^1` stays `integral_0^1` (a space before _/^ detaches the script).
  s = s.replace(/ +([_^])/g, '$1');
  return s.replace(/[ \t]{2,}/g, ' ').trim();
}

/* ----------------------------------------------------------- inline ------ */

function marksWrap(text, marks, raw) {
  let out = text;
  for (const m of marks || []) {
    switch (m.type) {
      case 'bold': out = `*${out}*`; break;
      case 'italic': out = `_${out}_`; break;
      case 'underline': out = `#underline[${out}]`; break;
      case 'strike': out = `#strike[${out}]`; break;
      // Typst raw (backticks) is verbatim — feed it the UNescaped text, else an
      // `esc()`-ed special char like `@` shows its backslash (`\@`) in the output.
      case 'code': out = `\`${raw != null ? raw : text}\``; break;
      case 'highlight': out = `#highlight[${out}]`; break;
      case 'link': out = `#link("${(m.attrs && m.attrs.href) || ''}")[${out}]`; break;
      case 'textStyle': if (m.attrs && m.attrs.color) out = `#text(fill: rgb("${m.attrs.color}"))[${out}]`; break;
      default: break;
    }
  }
  return out;
}

function inline(content, ctx) {
  let out = '';
  const warn = (w) => { if (ctx.warnings && !ctx.warnings.some((x) => x.text === w.text)) ctx.warnings.push(w); };
  for (const n of content || []) {
    if (n.type === 'text') out += marksWrap(esc(n.text), n.marks, n.text);
    else if (n.type === 'hardBreak') out += ' \\ ';
    else if (n.type === 'inlineMath') out += `$${texToTypst((n.attrs && n.attrs.latex) || '')}$`;
    else if (n.type === 'footnoteRef') {
      const def = ctx.footnotes && ctx.footnotes.get(n.attrs && n.attrs.id);
      out += `#footnote[${def ? inline(def, ctx) : ''}]`;
    }
    else if (n.type === 'crossRef') {
      const target = (n.attrs && n.attrs.target) || '';
      const dkind = target.split(':')[0];
      if (ctx.domains && ctx.domains[dkind] && !BUILTIN_KINDS.has(dkind)) {
        // registry kind: no Typst label exists - resolve to literal text here
        const hit = ctx.domainMap && ctx.domainMap[target];
        if (hit) {
          const word = ctx.domains[dkind].word;
          out += esc(word ? `${word} ${hit.n}` : String(hit.n));
        } else {
          out += esc('@' + target);
          warn({ text: `Unresolved reference @${target}`, kind: 'xref', target });
        }
      } else if (!BUILTIN_KINDS.has(dkind) && !(ctx.domains && ctx.domains[dkind])) {
        // a REGISTRY kind with no declared domain: the ref can never resolve,
        // whatever labels exist. Name the actual cause — "unresolved
        // reference" sent authors hunting for a typo when the fix is one
        // frontmatter key (or the template that declares it; patent ships
        // claim). Found live: a doc full of {#claim:…} anchors switched from
        // patent to book and every @claim: ref "broke" with no explanation.
        out += esc('@' + target);
        warn({
          text: `@${target}: kind '${dkind}' has no numbering domain under this template — add numbering.${dkind}.word to the frontmatter (patent declares claim)`,
          kind: 'xref', target,
        });
      } else if (ctx.labels && !ctx.labels.has(target)) {
        // an @ref to a missing label is a hard Typst error — degrade to text
        out += esc('@' + target);
        warn({ text: `Unresolved reference @${target}`, kind: 'xref', target });
      } else {
        out += `@${target}`;
      }
    }
    else if (n.type === 'citation') {
      const keys = (n.attrs && n.attrs.keys) || [];
      const known = (k) => !ctx.refIds || ctx.refIds.has(k.key);
      for (const k of keys) if (!known(k)) warn({ text: `Unknown citation key @${k.key}`, kind: 'cite', key: k.key });
      if (n.attrs && n.attrs.mode === 'n' && keys.length) {
        // narrative: "Doe (2020)" — Typst's prose form
        const k0 = keys[0];
        out += known(k0) ? `#cite(<${k0.key}>, form: "prose")` : esc(`${k0.key}?`);
        if (k0.locator) out += ` (${esc(k0.locator)})`;
      } else {
        out += keys.map((k) => (known(k) ? `@${k.key}` : esc(`[${k.key}?]`))).join(' ');
        const loc = keys.find((k) => k.locator);
        if (loc) out += ` (${esc(loc.locator)})`;
      }
    }
  }
  return out;
}

/* ------------------------------------------------------------ blocks ----- */

/**
 * An ordered list's first number: the node's `start` attr as a whole number
 * (0 is a legal start in markdown, Typst and LaTeX alike), 1 when it is absent
 * or unusable. Capped at nine digits, the most a markdown list marker can
 * carry. latex.js reads the start through this same helper so the typeset and
 * the .tex output cannot disagree about where a list begins.
 */
export function listStart(n) {
  const raw = n && n.attrs ? n.attrs.start : null;
  const s = raw == null || raw === '' ? NaN : Math.round(Number(raw));
  return Number.isFinite(s) && s >= 0 && s <= 999999999 ? s : 1;
}

function block(n, ctx) {
  switch (n.type) {
    case 'paragraph': {
      let t = inline(n.content, ctx);
      if (ctx.domains && ctx.domainMap) {
        // literal {#kind:label} anchors are addressing, not prose: they never
        // survive into the typeset output (esc() renders them as {\#kind:label}).
        // Where the member's NUMBER lands is `numberAt`:
        //   head (default) - anchor removed, number prefixed to the block, so an
        //     author may write the anchor trailing (the {#sec:} convention) while
        //     the number still renders at the head: "1. A method comprising..."
        //   anchor - the number replaces the anchor exactly where it is written,
        //     for numbers that belong mid-sentence: "...subject to condition 3."
        // Anchor position is free in BOTH modes; only head mode decouples the
        // written position from the rendered one.
        // Whitespace on BOTH sides is consumed and re-emitted, so an anchor can
        // sit leading, trailing or mid-sentence without leaving a doubled or
        // missing gap. A block format carries its own trailing space ("n. ") for
        // head placement, so in-situ numbers drop it and let the text's own
        // spacing stand.
        let prefix = '';
        t = t.replace(/([ \t]*)\{\\#([a-z][a-z0-9-]*):([A-Za-z0-9_-]+)\}([ \t]*)/g, (full, ws, kind, label, ws2) => {
          const d = ctx.domains[kind];
          const hit = ctx.domainMap[kind + ':' + label];
          if (!d || !hit || !d.block) return ws2;
          const num = String(d.block).replace('n', String(hit.n));
          if (d.numberAt === 'anchor') return ws + num.replace(/\s+$/, '') + ws2;
          if (!prefix) prefix = num;
          return ws2;
        });
        if (prefix) t = prefix + t.replace(/^[ \t]+/, '');
      }
      return t.trim() ? t + '\n\n' : '';
    }
    case 'heading': {
      // normalize to the shallowest heading in the doc → top section is level 1
      const lvl = Math.max(1, Math.min(((n.attrs && n.attrs.level) || 1) - (ctx.headMin || 1) + 1, 6));
      let txt = inline(n.content, ctx);
      // SLOT SPLICE: a headline inside a cover or title page is furniture, not
      // a section — it must not take a section number (a sidebar story headed
      // by `###` rendered as "0.1", found live), advance the section counter,
      // or land in the outline. `#heading` keeps the element, so a slot's own
      // `show heading:` rule still styles it.
      // markers ({-} unnumbered, {.unlisted}, {#sec:label}) never print
      const marks = headingMarks(txt);
      txt = marks.title;
      if (ctx.slot) {
        const rel = Math.max(1, Math.min(((n.attrs && n.attrs.level) || 1) - (ctx.slotHeadMin || 1) + 1, 6));
        return `#heading(level: ${rel}, numbering: none, outlined: false)[${txt}]\n\n`;
      }
      // every heading gets a <sec:slug> anchor (explicit or auto), so @sec: refs
      // resolve — slug computed once in sectionLabels, keyed by node identity
      const slug = ctx.secLabels && ctx.secLabels.get(n);
      const label = slug ? ` <sec:${slug}>` : '';
      // an opted-out heading keeps its level (and its `show heading:` styling)
      // but takes no number and, with {.unlisted}, stays out of the outline
      if (marks.unnumbered || marks.unlisted) {
        const opts = [`level: ${lvl}`];
        if (marks.unnumbered) opts.push('numbering: none');
        if (marks.unlisted) opts.push('outlined: false');
        return `#heading(${opts.join(', ')})[${txt}]${label}\n\n`;
      }
      // OPENER BAND: emitted here rather than from the heading's show rule,
      // because a bleeding float is clamped to the text column inside a show
      // rule (verified: the same call bleeds correctly from the body and stops
      // at the measure from a rule). It follows the heading so the chapter
      // counter has already stepped when the ring reads it.
      if (ctx.openerBand && lvl === 1) {
        return `${'='.repeat(lvl)} ${txt}${label}\n${openerBandBlock(txt, ctx.openerBand)}\n`;
      }
      return `${'='.repeat(lvl)} ${txt}${label}\n\n`;
    }
    case 'blockquote': return `#quote(block: true)[\n${walk(n.content, ctx).trim()}\n]\n\n`;
    case 'bulletList': return (n.content || []).map((li) => `- ${walk(li.content, ctx).trim().replace(/\n\n+/g, '\n  ')}`).join('\n') + '\n\n';
    case 'orderedList': {
      // A list numbered from past 1 (markdown "2. 3. 4." after an interrupting
      // paragraph, a Word list continued across one) opens with an EXPLICIT
      // number: Typst's `N.` marker, after which the `+` items count on from N.
      // Start 1 or absent keeps the plain `+` form byte for byte, so no
      // existing document moves. Found 2026-09-29: an 83(b) exhibit whose items
      // were split into two lists printed 1, 1, 2, 3, 4, 5, 6, so its in-text
      // references to "item 3" and "item 5" pointed at the wrong lines.
      const start = listStart(n);
      return (n.content || []).map((li, i) => `${i === 0 && start !== 1 ? `${start}.` : '+'} ${walk(li.content, ctx).trim().replace(/\n\n+/g, '\n  ')}`).join('\n') + '\n\n';
    }
    case 'taskList': return (n.content || []).map((li) => `- ${(li.attrs && li.attrs.checked) ? '☑' : '☐'} ${walk(li.content, ctx).trim()}`).join('\n') + '\n\n';
    case 'codeBlock': {
      const lang = (n.attrs && n.attrs.language) || '';
      const code = (n.content || []).map((c) => c.text || '').join('');
      return '```' + lang + '\n' + code + '\n```\n\n';
    }
    case 'horizontalRule': return '#line(length: 100%, stroke: 0.5pt + gray)\n\n';
    case 'blockMath': {
      const label = n.attrs && n.attrs.label ? ` <eq:${n.attrs.label}>` : '';
      return `$ ${texToTypst((n.attrs && n.attrs.latex) || '')} $${label}\n\n`;
    }
    case 'image': return figureBlock({ src: n.attrs && n.attrs.src, caption: n.attrs && n.attrs.alt, label: null }, ctx);
    case 'docFigure': return figureBlock(n.attrs || {}, ctx);
    case 'table': return `#${tableInner(n, ctx)}\n\n`;
    case 'marginNote': {
      // In-flow block in the editor; MARGIN placement only here — via the
      // VENDORED marginalia package (collision avoidance, page-break handling,
      // two-sided inner/outer alternation are its whole point; a hand-rolled
      // #place stacked adjacent notes on top of each other, verified live).
      // Images inside render BARE (never #figure): a margin image must not
      // consume the Figure counter.
      const mn = ctx.marginNotes || {};
      const parts = [];
      for (const c of n.content || []) {
        if (c.type === 'image' || c.type === 'docFigure') {
          const src = (c.attrs && c.attrs.src) || '';
          if (src && ctx.images && ctx.images.has(src)) parts.push(`#image("${ctx.images.get(src)}", width: 100%)`);
          else parts.push('#rect(width: 100%, height: 36pt, fill: luma(240), stroke: 0.5pt + luma(200))');
        } else if (c.type === 'paragraph') {
          const t = inline(c.content, ctx);
          if (t.trim()) parts.push(t);
        }
      }
      if (!parts.length) return '';
      const side = mn.side === 'inner' ? 'inner' : 'outer';
      const size = mn.size || '0.85em';
      return `#__mnote(counter: none, side: "${side}", text-style: (size: ${size}, style: "normal", weight: "regular"))[${parts.join('\n\n')}]\n\n`;
    }
    case 'tableCaption': return ''; // orphan caption — walk() pairs the real ones
    case 'codeCaption': return ''; // orphan listing caption — walk() pairs them
    case 'footnoteDef': return ''; // inlined at the ref via ctx.footnotes
    default:
      return n.content ? walk(n.content, ctx) : '';
  }
}

function tableInner(n, ctx) {
  const rows = n.content || [];
  const ncols = Math.max(...rows.map((r) => (r.content || []).length), 1);
  const cellTxt = (cell) => {
    const txt = walk(cell.content, ctx).trim().replace(/\n+/g, ' ');
    return cell.type === 'tableHeader' ? `[*${txt}*]` : `[${txt}]`;
  };
  // The header ROW is emitted as table.header(): the engine then repeats it
  // after every page break AND refuses to strand it alone at the bottom of a
  // page — emitting it as ordinary cells (the old way) is exactly what produced
  // the "hanging header row" before a break.
  const r0 = (rows[0] && rows[0].content) || [];
  const hasHeader = r0.length > 0 && r0.every((c) => c.type === 'tableHeader');
  const parts = [];
  if (hasHeader) parts.push(`table.header(repeat: true, ${r0.map(cellTxt).join(', ')})`);
  (hasHeader ? rows.slice(1) : rows).forEach((row) => (row.content || []).forEach((cell) => parts.push(cellTxt(cell))));
  // Column widths: colwidth attrs (px, written by drag-resizing in the editor)
  // become PROPORTIONS (fr) so the typeset table keeps the authored balance
  // inside the text width. Dragging usually sets only SOME columns; the rest
  // render as equal shares of the leftover sheet width (~656px content box), so
  // mirror that here — ratios stay WYSIWYG without absolute units. No widths
  // at all → plain auto columns.
  const w0 = [];
  r0.forEach((cell) => {
    const cw = cell.attrs && Array.isArray(cell.attrs.colwidth) ? cell.attrs.colwidth : [];
    const span = (cell.attrs && cell.attrs.colspan) || 1;
    for (let i = 0; i < span; i++) w0.push(typeof cw[i] === 'number' && cw[i] > 0 ? cw[i] : null);
  });
  const nMissing = w0.filter((w) => w === null).length;
  let colSpec = String(ncols);
  if (w0.length === ncols && nMissing < ncols) {
    const specified = w0.filter((w) => w !== null).reduce((a, b) => a + b, 0);
    const fill = Math.max((656 - specified) / (nMissing || 1), 40);
    const full = w0.map((w) => (w === null ? fill : w));
    const base = Math.min(...full);
    colSpec = `(${full.map((w) => Math.round((w / base) * 100) / 100 + 'fr').join(', ')})`;
  }
  return `table(columns: ${colSpec},${hasHeader ? ' stroke: 0.5pt + luma(180),' : ''}\n  ${parts.join(', ')}\n)`;
}

const FIG_WIDTH_RE = /^(\d+(?:\.\d+)?)(%|cm|mm|in|pt)$/;

function figureBlock(a, ctx) {
  const src = a.src || '';
  const width = FIG_WIDTH_RE.test(a.width || '') ? a.width : (ctx && ctx.figDefaultWidth) || '90%';
  // images live in the typst virtual FS — ctx.images maps url → /imgN path
  let body;
  if (src && ctx.images && ctx.images.has(src)) body = `image("${ctx.images.get(src)}", width: ${width})`;
  else body = `rect(width: ${width}, height: 72pt, fill: luma(240), stroke: 0.5pt + luma(200))`;
  const spanAll = a.span === 'all';
  const label = a.label ? ` <fig:${a.label}>` : '';
  const sup = ctx && ctx.figSupplement ? `, supplement: [${esc(ctx.figSupplement)}]` : '';
  // Typst prints the supplement and number only as part of a caption, so a
  // template that numbers its views ("FIG. n") emits the caption even with no
  // caption TEXT and the preamble show rule renders the number alone. That is
  // keyed on captionNumberOnly, NOT on having a supplement: every template now
  // resolves a fig word, and gating on that printed "Figure 1" under every
  // uncaptioned figure everywhere. The supplement itself always rides along -
  // it governs how @fig: references read, caption or not.
  const numberOnly = !!(ctx && ctx.domains && ctx.domains.fig && ctx.domains.fig.captionNumberOnly);
  // A textbook figure's TITLE is a line of its own above the caption prose.
  // It rides inside the caption content so it stays with the figure through
  // floats, page breaks and the outline.
  // A stacked-caption template (the textbook shape) rules OFF the title from the
  // description under it, the way a science book sets a figure label.
  const stacked = !!(ctx && ctx.domains && ctx.domains.fig && ctx.domains.fig.captionLayout === 'stacked');
  const capRule = stacked
    ? '\n#v(2pt)\n#line(length: 100%, stroke: 0.5pt + luma(170))\n#v(3pt)\n'
    : '\n\n';
  const capTitle = a.title
    ? `#text(weight: "bold")[${esc(a.title)}]${a.caption ? capRule : ''}`
    : '';
  let capBody = capTitle + (a.caption ? esc(a.caption) : '');
  { const pd = cssPad(a.pad); if (pd) capBody = `#pad(${pd})[${capBody}]`; }
  // WHERE the caption sits, per figure. `below` is Typst's default; `above`
  // puts the label over the picture (a plate reads better introduced than
  // explained after the fact); `margin` moves it into the outer rail beside
  // the art, which is what the genre does with a small in-column figure.
  const capPos = String(a.captionPos || (ctx && ctx.figCaptionPlace) || '').toLowerCase();
  const capMargin = capPos === 'margin' || capPos === 'margin-above';
  const capWrap = (body2) => (capPos === 'above'
    ? `figure.caption(position: top)[${body2}]`
    : `[${body2}]`);
  const cap = ((a.caption || a.title || numberOnly) ? `, caption: ${capWrap(capBody)}` : '') + sup;
  // Float ONLY when explicitly requested (top/bottom/own-page, or full-width
  // span). By default the figure stays IN-FLOW where it sits in the text — a
  // default float would drift to a column top and land next to unrelated blocks
  // (e.g. a listing from another section), and break "the figure below" refs.
  // Book rule: a figure early in a chapter would float to the TOP of the
  // chapter-opening page — ABOVE the chapter title (seen live on the demo
  // doc). Chapter templates demote top/bottom floats to in-flow while the
  // chapter is younger than a few blocks; deeper in, floats behave normally.
  // TEXTBOOK figure homes, riding the vendored marginalia package:
  //   placement=margin  → the figure sits in the outer margin rail, numbered
  //   span=wide         → the figure spans text + margin (a wideblock)
  // span=edge in the MARGIN is a side bleed: the art fills the whole outer
  // margin and runs off the paper, instead of stopping at the note rail.
  if (a.placement === 'margin' && a.span === 'edge') {
    const art2 = src && ctx.images && ctx.images.has(src)
      ? `image("${ctx.images.get(src)}", width: 100%)`
      : 'rect(width: 100%, height: 3cm, fill: luma(240), stroke: none)';
    const note2 = `[#figure(box(), kind: image${cap})${label}]`;
    return `#__bleedside(${art2}, note: ${note2}, `
      + `capabove: ${capPos === 'margin-above' || capPos === 'above'}, `
      + `gap: ${(ctx.marginNotes || {}).sep || '12pt'})\n`;
  }
  if (a.placement === 'margin') {
    const mn = (ctx && ctx.marginNotes) || {};
    const side = mn.side === 'inner' ? 'inner' : 'outer';
    const mBody = src && ctx.images && ctx.images.has(src)
      ? `image("${ctx.images.get(src)}", width: 100%)`
      : 'rect(width: 100%, height: 48pt, fill: luma(240), stroke: 0.5pt + luma(200))';
    return `#__mnote(counter: none, side: "${side}", text-style: (size: ${mn.size || '0.85em'}, style: "normal", weight: "regular"))[\n#figure(${mBody}${cap})${label}\n]\n`;
  }
  // span=edge: the art runs to the paper edges and its caption sits out in the
  // margin beside it — the full-width plate a science textbook runs across the
  // foot of a page. Edge art belongs against a paper edge, never mid-column
  // where it would cut the prose in half, so it floats to the bottom unless the
  // figure asks for the top.
  if (a.span === 'edge' || a.placement === 'bleed-top' || a.placement === 'bleed-bottom') {
    const mn = (ctx && ctx.marginNotes) || {};
    // A chapter opener BAND already owns the top of its page, and a second top
    // float lands on top of it — the band's title and ring were cut in half by
    // a tinted plate (found live). Near an opening, edge art goes to the foot.
    const nearOpen = ctx && ctx.demoteOpeningFloats && ctx.blocksSinceChapter != null && ctx.blocksSinceChapter < 4;
    const wantsTop = a.placement === 'bleed-top' || a.placement === 'top';
    const side = (wantsTop && !nearOpen) ? 'top' : 'bottom';
    // With no declared height the art keeps its OWN proportions across the full
    // sheet (__bleed measures it); a declared height crops to that band instead.
    const fixed = FIG_WIDTH_RE.test(a.height || '');
    const art = src && ctx.images && ctx.images.has(src)
      ? `image("${ctx.images.get(src)}", width: 100%${fixed ? ', height: 100%, fit: "cover"' : ''})`
      : `rect(width: 100%, height: ${fixed ? '100%' : '3cm'}, fill: luma(240), stroke: none)`;
    // The caption keeps its own #figure so the number, the supplement and the
    // @fig: reference all still work; the BODY is a zero-size box because the
    // picture itself is drawn by the bleed, outside the text block.
    const note = `[#figure(box(), kind: image${cap})${label}]`;
    // the caption's PROSE only — measured to size the label strip without
    // laying the figure (and its label) out a second time
    const proxyText = [a.title ? esc(a.title) : '', a.caption ? esc(a.caption) : ''].filter(Boolean).join('\n\n');
    const tint = tcolor(a.tint);
    const fade = FIG_WIDTH_RE.test(a.fade || '') ? a.fade : '';
    return `#__bleed(${art}, side: ${side}, height: ${fixed ? a.height : 'auto'}, note: ${note}, `
      + `noteproxy: [${proxyText}], notew: ${mn.width || '3.6cm'}, notegap: ${mn.sep || '12pt'}`
      + (tint ? `, tint: ${tint}, gutter: ${mn.sep || '12pt'}` : '')
      + (fade ? `, fade: ${fade}` : '') + ')\n\n';
  }
  const nearOpening = ctx && ctx.demoteOpeningFloats && ctx.blocksSinceChapter != null && ctx.blocksSinceChapter < 4;
  if (capMargin && a.placement !== 'margin' && a.span !== 'edge' && !(ctx && ctx.inCallout)) {
    // Move the REAL caption, do not rebuild it: a hand-made margin note lost
    // the figure NUMBER, because the number lives on the caption element that
    // Typst builds. A scoped show rule re-homes that element into the rail with
    // its supplement, its scoped number and the template's caption styling
    // intact. Scoped to one figure so no other caption moves.
    const mn2 = (ctx && ctx.marginNotes) || {};
    // LAY the figure and its caption out together, do not post the caption into
    // the margin RAIL: the rail is a queue, so a caption sent there stacked up
    // behind whatever notes were already anchored (a Reading Tool box) and
    // drifted far below its own picture. A show rule on the FIGURE puts body and
    // caption in one grid, so the caption is level with the art by construction
    // and `it.caption` still carries the supplement and the scoped number.
    // A WIDE figure already occupies the rail, so its caption cannot sit beside
    // it — the grid that tried crushed the rail's existing notes. Stack it in
    // the rail COLUMN instead, above or below the art, which is what the genre
    // does and what keeps it level with its own picture either way.
    const railW = mn2.width || '3.6cm';
    const stackTop = capPos === 'margin-above';
    if (a.span === 'wide') {
      const capBlk = `block(width: ${railW}, text(size: ${mn2.size || '0.85em'})[#it.caption])`;
      const order = stackTop ? `${capBlk}, it.body` : `it.body, ${capBlk}`;
      return `#[\n#show figure: it => __mnwide[#stack(dir: ttb, spacing: 8pt, ${order})]\n`
        + `#figure(${body}${cap})${label}\n]\n\n`;
    }
    // an in-COLUMN figure has the rail free: lay the two out side by side so the
    // caption is level with the art by construction, never queued behind a note
    return `#[\n#show figure: it => __mnwide[#grid(columns: (1fr, ${mn2.sep || '12pt'}, ${railW}), `
      + `align: (left + top, left + top, left + top), it.body, [], `
      + `text(size: ${mn2.size || '0.85em'})[#it.caption])]\n`
      + `#figure(${body}${cap})${label}\n]\n\n`;
  }
  if (a.span === 'wide') {
    // The figure and its LABEL stay outside the wideblock: marginalia measures
    // its body to reserve the rail, and on the bundled compiler that second
    // layout re-registers the label ("occurs multiple times", found in the app
    // while the newer local compiler accepted it). Only the picture spans.
    // FLOAT it. As an in-flow block a wide figure that does not fit the space
    // left on the page moves to the next page WHOLE and leaves a dead hole
    // behind it — the prose cannot reflow into the gap. Floating lets the text
    // close up and the plate settle at a page edge (found live: a third of a
    // page blank under the method figure).
    const wideTo = nearOpening ? 'bottom' : (a.placement === 'bottom' ? 'bottom' : 'top');
    return `#figure(__mnwide[\n#${body}\n], placement: ${wideTo}${cap})${label}\n\n`;
  }
  const floatTo = nearOpening && (a.placement === 'top' || a.placement === 'bottom') ? null
    : a.placement === 'top' || a.placement === 'bottom' ? a.placement
      : (a.placement === 'page' ? 'page' : (spanAll ? (nearOpening ? null : 'top') : null));
  if (!floatTo) return `#figure(${body}${cap})${label}\n\n`;
  // own page: non-floating figure between WEAK pagebreaks (walk() groups
  // ADJACENT page-figures inside ONE break pair so they share the page)
  if (floatTo === 'page') {
    return `#figure(${spanAll ? 'scope: "parent", placement: top, ' : ''}${body}${cap})${label}\n\n`;
  }
  // scope: "parent" spans BOTH columns in multi-column layouts (typst ≥0.12)
  return `#figure(${spanAll ? 'scope: "parent", ' : ''}placement: ${floatTo}, ${body}${cap})${label}\n\n`;
}

const isPageFigure = (n) => n && n.type === 'docFigure' && n.attrs && n.attrs.placement === 'page';

/** A table+caption wrapped in #figure: serialize with the caption's placement
 * (top/bottom/own-page) and full-width span, mirroring figureBlock. Own-page
 * tables get their own weak-pagebreak pair (LaTeX float-page semantics). */
function tableFigure(tableNode, capAttrs, ctx) {
  const a = capAttrs || {};
  const spanAll = a.span === 'all';
  let params = '';
  if (spanAll) params += ', scope: "parent"';
  if (a.placement === 'top') params += ', placement: top';
  else if (a.placement === 'bottom') params += ', placement: bottom';
  else if (spanAll && a.placement !== 'page') params += ', placement: top';
  const tsup = ctx && ctx.domains && ctx.domains.tbl && ctx.domains.tbl.word
    ? `, supplement: [${esc(ctx.domains.tbl.word)}]` : '';
  const fig = `#figure(${tableInner(tableNode, ctx)}, caption: [${esc(a.caption || '')}]${tsup}${params})${a.label ? ` <tbl:${a.label}>` : ''}\n\n`;
  return a.placement === 'page' ? `#pagebreak(weak: true)\n${fig}#pagebreak(weak: true)\n\n` : fig;
}

/** A code block + caption wrapped in a labeled #figure(kind: raw) so Typst
 *  numbers it as "Listing N" (referenceable with @lst:label). */
function codeFigure(codeNode, capAttrs, ctx) {
  const a = capAttrs || {};
  const lang = (codeNode.attrs && codeNode.attrs.language) || '';
  const code = (codeNode.content || []).map((c) => c.text || '').join('');
  const raw = '```' + lang + '\n' + code + '\n```';
  const label = a.label ? ` <lst:${a.label}>` : '';
  // supplement was hardcoded [Listing]; the registry now owns the word so the
  // editor's chip and the PDF cannot say different things.
  const lsup = (ctx && ctx.domains && ctx.domains.lst && ctx.domains.lst.word) || 'Listing';
  return `#figure(\n${raw}\n, caption: [${esc(a.caption || '')}], kind: raw, supplement: [${esc(lsup)}])${label}\n\n`;
}



/**
 * A RUN-IN head genuinely runs in: "**Observing and Asking Questions**
 * Scientific investigations begin with…" on one line, the way a school
 * textbook sets its key terms.
 *
 * Typst cannot do this from a `#show heading:` rule — a heading is a block
 * element, so however inline the rule's output looks the next paragraph still
 * starts on a new line. So the WALKER merges the pair instead: the heading and
 * the paragraph after it become one paragraph, with the head set in the
 * level's own voice. It costs the heading its outline entry, which is right —
 * a book does not list its key terms in the contents.
 */
function runInMerge(headNode, paraNode, ctx) {
  const lvlAbs = (headNode.attrs && headNode.attrs.level) || 1;
  const n = Math.max(1, Math.min(lvlAbs - (ctx.headMin || 1) + 1, 6));
  const marks = headingMarks(inline(headNode.content, ctx));
  const bits = [];
  const st = ctx.runIn && ctx.runIn[n];
  if (st) {
    if (st.size) bits.push(`size: ${st.size}`);
    if (st.weight) bits.push(`weight: "${st.weight}"`);
    if (st.color && st.color !== 'auto') bits.push(`fill: rgb("${st.color}")`);
    if (Array.isArray(st.font) && st.font.length) bits.push(`font: ${typstFont(st.font)}`);
  }
  if (!bits.some((b) => b.startsWith('weight'))) bits.push('weight: "bold"');
  const suffix = ctx.runInSuffix ? esc(ctx.runInSuffix) : '';
  const head = `#text(${bits.join(', ')})[${marks.title}${suffix}]`;
  const body = inline(paraNode.content, ctx).replace(/^\s+/, '');
  const label = marks.label ? ` <sec:${marks.label}>` : '';
  return `${head}${label}#h(0.55em)${body}\n\n`;
}

/** Is this heading a run-in head with a paragraph to run into? */
function isRunInPair(node, next, ctx) {
  if (!ctx || !ctx.runInFrom || !node || node.type !== 'heading') return false;
  if (!next || next.type !== 'paragraph') return false;
  const lvlAbs = (node.attrs && node.attrs.level) || 1;
  const n = Math.max(1, Math.min(lvlAbs - (ctx.headMin || 1) + 1, 6));
  return n >= ctx.runInFrom;
}


/* ------------------------------------------------------- contents page --- */

/**
 * The contents page a school textbook prints: a unit band, a card per chapter,
 * and one row per lesson and per labelled box, each with leader dots and the
 * page it starts on.
 *
 * Typst's own `#outline` cannot do this — it lists headings, and half these
 * rows are BOXES, which the walker consumes before a heading ever exists. So
 * the page is built here from the same block list the body walks, and the page
 * numbers come from `counter(page).at(<label>)`, which is why every row's
 * target carries a label.
 */
function cardsToc(blocks, ctx, r, secLabels) {
  const accent = tcolor(r['toc.accent']) || 'rgb("#3b9ae1")';
  const rows = [];
  const headMin = ctx.headMin || 1;
  let chapterNo = Math.max(1, Math.round(r['headings.numberStart'] ?? 1)) - 1;
  let lessonNo = 0;
  let coSeq = 0;
  for (let i = 0; i < blocks.length; i++) {
    const n = blocks[i];
    if (n.type !== 'heading') continue;
    const marks = headingMarks(inlineText(n));
    const kind = calloutKindOf(marks, ctx.callouts, { labelMatch: ctx.labelMatch });
    const lvl = Math.max(1, ((n.attrs && n.attrs.level) || 1) - headMin + 1);
    if (kind) {
      coSeq += 1;
      const cfg = calloutConfig(kind, ctx.callouts, marks.params);
      if (kind === 'unit') {
        rows.push({ t: 'unit', title: marks.title, label: `co${coSeq}` });
      } else if (cfg.outlined) {
        rows.push({
          t: 'box', title: marks.title, label: `co${coSeq}`,
          chip: String(cfg.label || kind),
          fill: tcolor(cfg.chipFill) || tcolor(cfg.accent) || 'rgb("#64748b")',
        });
      }
      continue;
    }
    const slug = secLabels && secLabels.get(n);
    if (!slug) continue;
    if (lvl === 1) {
      chapterNo += 1;
      lessonNo = 0;
      rows.push({ t: 'chapter', n: chapterNo, title: marks.title, label: `sec:${slug}` });
    } else if (lvl === 2) {
      lessonNo += 1;
      rows.push({ t: 'lesson', n: `${chapterNo}.${lessonNo}`, title: marks.title, label: `sec:${slug}` });
    }
  }
  if (!rows.length) return '';
  const pg = (l) => `#context counter(page).at(label("${l}")).first()`;
  const leader = '#box(width: 1fr, inset: (x: 4pt), repeat[.])';
  // The unit band reads as the SAME object as the divider leaf it points at, so
  // it takes the unit box's own colour rather than the generic accent.
  const unitFill = tcolor((ctx.callouts && ctx.callouts.unit && ctx.callouts.unit.fill) || '') || accent;
  // "CASE STUDY WRAP-UP" is the longest chip the genre has; at 92pt it wrapped
  // to two lines and dragged its row out of alignment with every other row.
  const CHIP_COL = '116pt';
  // the numeral colour shared by the unit ring and the chapter numbers
  const ringInk = tcolor(r['headings.openerRingColor']) || 'rgb("#ffd54a")';
  let unitNo = 0;
  const out = [];
  out.push(`#block(width: 100%)[`);
  out.push(`  #text(size: 20pt, weight: "bold")[${esc(r['toc.title'] || 'Contents')}]`);
  out.push('  #v(0.8em)');
  for (const row of rows) {
    if (row.t === 'unit') {
      unitNo += 1;
      // The unit band carries its numeral in a RING that straddles the band's
      // own edge, the way a school textbook opens a unit in its contents.
      out.push(`  #v(1.1em)`);
      out.push(`  #block(width: 100%, height: 46pt, fill: ${unitFill}, radius: 2pt)[`);
      out.push(`    #place(left + horizon, dx: 74pt, text(size: 21pt, weight: "bold", fill: white)[${esc(row.title)}])`);
      out.push(`    #place(left + horizon, dx: 12pt, circle(radius: 27pt, stroke: 2pt + ${ringInk}, fill: ${unitFill},`);
      out.push(`      align(center + horizon, {`);
      out.push(`        text(size: 6pt, tracking: 1.6pt, fill: ${ringInk})[UNIT]`);
      out.push(`        linebreak()`);
      out.push(`        text(size: 19pt, weight: "bold", fill: ${ringInk})[${unitNo}]`);
      out.push(`      })))`);
      out.push(`  ]`);
      out.push('  #v(0.7em)');
    } else if (row.t === 'chapter') {
      out.push(`  #v(0.8em)`);
      out.push(`  #block(width: 100%, fill: ${accent}, inset: (x: 12pt, y: 7pt), radius: 2pt)[`);
      out.push(`    #grid(columns: (24pt, 1fr, auto), column-gutter: 10pt, align: (left + horizon, left + horizon, right + horizon),`);
      out.push(`      text(size: 19pt, weight: "bold", fill: ${ringInk})[${row.n}],`);
      out.push(`      text(size: 14pt, weight: "bold", fill: white)[${esc(row.title)}],`);
      out.push(`      text(size: 12pt, weight: "bold", fill: white)[${pg(row.label)}])]`);
    } else if (row.t === 'lesson') {
      out.push(`  #grid(columns: (${CHIP_COL}, 1fr, 26pt), column-gutter: 6pt, align: (left + top, left + top, right + top), inset: (y: 3pt),`);
      out.push(`    text(size: 9.5pt, weight: "bold")[LESSON ${row.n}],`);
      out.push(`    [#text(size: 10.5pt, weight: "bold")[${esc(row.title)}]${leader}],`);
      out.push(`    text(size: 10pt, weight: "bold")[${pg(row.label)}])`);
    } else {
      out.push(`  #grid(columns: (${CHIP_COL}, 1fr, 26pt), column-gutter: 6pt, align: (left + top, left + top, right + top), inset: (y: 3pt),`);
      out.push(`    box(fill: ${row.fill}, radius: 2pt, inset: (x: 5pt, y: 2pt))[#text(size: 7.5pt, weight: "bold", fill: white)[#box[${esc(row.chip).toUpperCase()}]]],`);
      out.push(`    [#text(size: 9.5pt, fill: rgb("#475569"))[${esc(row.title)}]${leader}],`);
      out.push(`    text(size: 9.5pt, fill: rgb("#475569"))[${pg(row.label)}])`);
    }
  }
  out.push(']');
  return out.join('\n') + '\n#pagebreak(weak: true)\n';
}

/** The chapter opener strip: colour off the top of the page, the title in white
 *  on the measure, the number in a ring at the outer end. */
function openerBandBlock(title, b) {
  // The title lines up with the MEASURE while the colour runs to the paper, so
  // its offset is the page's own left margin, read at layout time. Done with a
  // placement rather than a block inset: an inset on the bleeding block makes
  // Typst lay the band out at the text width and it stops bleeding (found live).
  const ring = `  place(right + horizon, dx: -1.4cm, circle(radius: 1.15cm, stroke: 1.6pt + ${b.ring}, align(center + horizon, {\n`
    + (b.word ? `    text(size: 6.5pt, fill: white, tracking: 1.3pt)[${esc(String(b.word)).toUpperCase()}]\n    linebreak()\n` : '')
    + `    text(size: 20pt, fill: ${b.ring}, weight: "bold")[#counter(heading).display("1")]\n  })))\n`;
  return `#__bleed(context { let g = __geo()\n`
    + `  block(width: 100%, height: 100%, fill: ${b.fill}, {\n`
    + `  place(left + horizon, dx: g.l, block(width: 100% - g.l - 3.6cm)[\n`
    + `    #text(size: ${b.size}, fill: white, weight: "${b.weight}")[${title}]])\n`
    + ring
    + `})}, side: top, height: ${b.height})\n`;
}

/**
 * CSS-style edge shorthand → a Typst `pad` argument list.
 *   "12pt"            all four
 *   "12pt 0"          vertical horizontal
 *   "4pt 8pt 12pt"    top horizontal bottom
 *   "0 0 8pt -6pt"    top right bottom left
 * Negatives are legal and useful: a caption pulled back up, a box nudged out of
 * a margin. Returns '' for an empty or unparseable value, so a typo is inert
 * rather than a compile error.
 */
const LEN_TOKEN = /^-?\d+(?:\.\d+)?(?:pt|mm|cm|in|em|%)$|^0$/;
function cssPad(v) {
  const parts = String(v == null ? '' : v).trim().split(/\s+/).filter(Boolean);
  if (!parts.length || parts.length > 4 || !parts.every((x) => LEN_TOKEN.test(x))) return '';
  // a bare `0` is an INTEGER to Typst, not a length, and `pad(right: 0)` is a
  // type error that kills the whole typeset — normalise it to a real length
  const z = (x) => (x === '0' || x === '-0' ? '0pt' : x);
  const [a2, b2, c2, d2] = parts.map(z);
  const [t, r, b3, l] = parts.length === 1 ? [a2, a2, a2, a2]
    : parts.length === 2 ? [a2, b2, a2, b2]
      : parts.length === 3 ? [a2, b2, c2, b2]
        : [a2, b2, c2, d2];
  return `top: ${t}, right: ${r}, bottom: ${b3}, left: ${l}`;
}

/* ---------------------------------------------------------------- bleed --- */

/**
 * Page-edge helpers, emitted once when a document actually bleeds.
 *
 * Everything is read from `page.*` inside `context` rather than threaded in
 * from JS: the band then follows whatever page size and margins are in force,
 * including a per-document override, and the SAME emitted code is correct on a
 * recto and a verso. `page.margin` normalizes to a dict for every keyed form we
 * emit but stays a bare length for `margin: 2cm`, so __geo handles both.
 *
 * A bleeding figure is a FLOAT: `place(..., float: true)` reserves its height
 * in the text block, so the prose stops above the art instead of running under
 * it. The reserved height is the art height MINUS the margin it grows into,
 * which is what makes the picture touch the paper edge exactly.
 */
const BLEED_HELPERS = `#let __geo() = {
  let m = page.margin
  let dict = type(m) == dictionary
  let ins = if dict { m.at("inside", default: none) } else { none }
  let l = m
  let r = m
  if ins != none {
    let out = m.at("outside", default: ins)
    l = if calc.odd(here().page()) { ins } else { out }
    r = if calc.odd(here().page()) { out } else { ins }
  } else if dict {
    l = m.at("left", default: m.at("x", default: 0pt))
    r = m.at("right", default: m.at("x", default: 0pt))
  }
  (
    l: l, r: r,
    t: if dict { m.at("top", default: m.at("y", default: 0pt)) } else { m },
    b: if dict { m.at("bottom", default: m.at("y", default: 0pt)) } else { m },
    w: page.width, h: page.height,
    outer: calc.odd(here().page()),
  )
}
#let __bleed(body, side: bottom, height: auto, note: none, noteproxy: none, notew: 0pt, notegap: 8pt,
             tint: none, gutter: 0pt, fade: 0pt, paper: white) = context {
  let g = __geo()
  let gnum = if gutter == auto { 0pt } else { gutter }
  let h = if height == auto { measure(block(width: g.w - 2 * gnum, body)).height } else { height }
  // NEVER measure the note itself: it carries the figure and its label, and on
  // the bundled compiler a measure REGISTERS what it lays out, so the label
  // appeared twice and the whole typeset failed with "occurs multiple times".
  // noteproxy is the same prose with no figure and no label.
  let caph = if note == none { 0pt } else {
    measure(block(width: notew, if noteproxy == none { [] } else { noteproxy })).height + 26pt
  }
  // On a TINTED field the label rides inside the field, in the margin part of
  // it, exactly as a textbook sets a plate. With no field it needs a strip of
  // its own, or a full-bleed picture would print the caption on the art.
  let field = if tint == none { h } else { calc.max(h, caph) + 2 * gnum }
  let strip = if tint == none { caph } else { 0pt }
  let bite = if side == bottom { g.b } else { g.t }
  let y0 = if side == bottom { strip } else { -g.t }
  // CLAIM the rail. marginalia places its notes with no knowledge of this
  // float, so a plate spanning the whole page width was painted straight over
  // a Key Questions box. wideblock reserves space by pushing an entry into the
  // package's own page-keyed state; the states are NAMED, so a bleed can make
  // the same claim and the notes move out of the way.
  {
    // The claim must cover where the plate LANDS, not where the call sits: a
    // float is emitted mid-text and drawn at a page edge, so reserving at
    // here().position().y left the rail free exactly where the art would be
    // and a Reading Tool box stayed put under it (verified live).
    let claimY = if side == bottom { g.h - field } else { 0pt }
    let claim = (natural: claimY, height: field, shift: false, keep-order: false)
    let pk = str(here().page())
    let st = if g.outer { state("_note_extends_right", (:)) } else { state("_note_extends_left", (:)) }
    st.update(old => {
      let onpage = old.at(pk, default: ())
      onpage.push(claim)
      old.insert(pk, onpage)
      old
    })
  }
  // PLACEMENT geometry must be read on the page the float LANDS on, not where
  // the call sits: a float moves, and with it the recto/verso parity, so the
  // outer margin flips. Read outside, it pushed a plate off the left edge and
  // its caption clean off the page (found live on a verso).
  place(side, float: true, clearance: 12pt, block(width: 100%, height: field - bite + strip, context {
    let g = __geo()
    let capx = if g.outer { 100% + notegap } else { -notew - notegap }
    // Tell the page furniture this edge is taken: a folio printed straight onto
    // a bleeding plate, and the running head onto a chapter band. The footer
    // and header rules query this by page.
    [#metadata(if side == bottom { "foot" } else { "head" })#label("__bleedside")]
    // On a TINTED field the label sits INSIDE the plate, in the margin part of
    // it, so the art has to keep out of that column or the two print on top of
    // each other (Figure 2-1's "energy in" ran under its own caption). Pad the
    // art away from whichever side the label is on.
    let capcol = if note == none or tint == none { 0pt } else { notew + 2 * notegap }
    let artpad = if g.outer { (left: gnum, right: gnum + capcol, y: gnum) }
                 else { (left: gnum + capcol, right: gnum, y: gnum) }
    place(top + left, dx: -g.l, dy: y0,
      block(width: g.w, height: field, clip: true, fill: tint, inset: artpad, body))
    // A plate that stops on a hard line reads as a seam across the page. The
    // fade dissolves its INNER edge into the paper, so the picture arrives
    // rather than being pasted on: opaque at the paper side, clear at the art.
    if fade != 0pt {
      let fy = if side == bottom { y0 } else { y0 + field - fade }
      let stops = if side == bottom { (paper, paper.transparentize(100%)) }
                  else { (paper.transparentize(100%), paper) }
      place(top + left, dx: -g.l, dy: fy,
        rect(width: g.w, height: fade, stroke: none,
          fill: gradient.linear(..stops, angle: 90deg)))
    }
    if note != none {
      let capy = if tint != none { y0 + gutter } else if side == bottom { 0pt } else { field - g.t + 10pt }
      place(top + left, dx: capx, dy: capy, block(width: notew, note))
    }
  }))
}
#let __bleedsheet(body) = page(margin: 0pt, header: none, footer: none, numbering: none, body)
// A SIDE bleed: art that runs from the text edge out through the whole outer
// margin to the paper. Placed, not floated, so it stays level with the prose it
// belongs to and takes NO height in the text column, exactly like a margin note.
// The caption stacks in the same column, above or below the art.
#let __bleedside(body, height: auto, note: none, capabove: false, gap: 8pt) = context {
  let g = __geo()
  let w = if g.outer { g.r } else { g.l }
  let h = if height == auto { measure(block(width: w, body)).height } else { height }
  let dx = if g.outer { 100% + 0pt } else { -w }
  let cap = if note == none { none } else { block(width: w - gap, note) }
  let caph = if cap == none { 0pt } else { measure(cap).height + gap }
  // CLAIM the rail for art + caption, or the notes stack straight over it: a
  // placed figure contributes no height, so marginalia never sees it. Here the
  // call site IS the position (nothing floats), so the y is simply here().
  {
    // capture the position OUTSIDE the callback: state.update runs later, where
    // here() has no context ("can only be used when context is known")
    let pk = str(here().page())
    let cy = here().position().y
    let claim = (natural: cy, height: h + caph + gap, shift: false, keep-order: false)
    let st = if g.outer { state("_note_extends_right", (:)) } else { state("_note_extends_left", (:)) }
    st.update(old => {
      let onpage = old.at(pk, default: ())
      onpage.push(claim)
      old.insert(pk, onpage)
      old
    })
  }
  place(top + left, dx: dx, dy: if capabove { caph } else { 0pt },
    block(width: w, height: h, clip: true, body))
  if cap != none {
    place(top + left, dx: dx + gap, dy: if capabove { 0pt } else { h + gap }, cap)
  }
}
`;

/* ------------------------------------------------------------- callouts --- */

/** Typst colour literal from a #rrggbb, or none. */
const tcolor = (v) => (typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v) ? `rgb("${v}")` : '');

/**
 * A callout that runs to the paper edge. `full` is a divider LEAF — its own
 * zero-margin sheet, the colour field edge to edge, the numeral in a ring, the
 * name large. `top`/`bottom` float a coloured band against that edge and let
 * the prose keep the rest of the page.
 *
 * The layout is derived from the same declared keys as the ordinary box
 * (fill/accent/label/titleSize/inset/numbered), so a template gets a divider by
 * saying `bleed: full` and nothing else.
 */
function bleedCallout({ kind, cfg, fill, accent, label, shown, inner, coLabel, step }) {
  const ink = accent || 'white';
  const pad = cfg.inset || '26pt';
  const eyebrow = label
    ? `#text(size: 9pt, fill: ${ink}, tracking: 2.5pt, weight: "medium")[${esc(String(label)).toUpperCase()}]\n#v(10pt)\n`
    : '';
  // the numeral gets a ring, the way a unit opener carries its number
  const ring = cfg.numbered
    ? `#box(circle(radius: 30pt, stroke: 1.6pt + ${ink}, align(center + horizon, `
      + `text(size: 30pt, fill: ${ink}, weight: "bold")[#context counter("co-${kind}").display("1")])))\n#v(22pt)\n`
    : '';
  const titleRun = shown
    ? `#text(size: ${cfg.titleSize || '34pt'}, fill: ${ink}, weight: "bold")[${shown}]\n`
    : '';
  const rule = inner ? `#v(14pt)\n#line(length: 28%, stroke: 1.2pt + ${ink})\n#v(14pt)\n` : '';
  const bodyRun = inner ? `#text(size: 11pt, fill: ${ink})[\n${inner}\n]\n` : '';
  const stack = `${ring}${eyebrow}${titleRun}${rule}${bodyRun}`;
  if (cfg.bleed === 'full') {
    // sunk to the lower third: the eye lands on the numeral, not the ceiling
    return `${step}#__bleedsheet[\n#block(width: 100%, height: 100%, fill: ${fill || 'black'})[\n`
      + `#place(left + bottom, dx: ${pad}, dy: -${cfg.sink || '18%'}, block(width: 100% - 2 * ${pad})[\n${stack}])\n]\n]${coLabel}\n\n`;
  }
  const side = cfg.bleed === 'top' ? 'top' : 'bottom';
  return `${step}#__bleed(block(width: 100%, height: 100%, fill: ${fill || 'black'}, inset: ${pad})[\n${stack}], `
    + `side: ${side}, height: ${cfg.bleedHeight || '5cm'})${coLabel}\n\n`;
}

/**
 * A callout: an ordinary heading marked with a declared kind (`{.quick-lab}`)
 * plus every block after it, up to the next heading at the same or shallower
 * level. The box is the RENDERING of that section, so the file stays plain
 * markdown and the same words read correctly in any other editor.
 */
function calloutBlock(kind, cfg, titleText, bodyNodes, ctx) {
  const inner = walk(bodyNodes, { ...ctx, inCallout: true }).trim();
  // a label per box, in the SAME order cardsToc counts them, so a contents
  // row can read the page its box starts on
  ctx.coSeq = (ctx.coSeq || 0) + 1;
  const coLabel = ` <co${ctx.coSeq}>`;
  const bits = [`width: ${cfg.width || '100%'}`];
  const fill = tcolor(cfg.fill);
  if (fill) bits.push(`fill: ${fill}`);
  const stroke = tcolor(cfg.stroke);
  const accent = tcolor(cfg.accent) || stroke;
  const rule = cfg.rule || (stroke ? 'frame' : 'none');
  if (rule === 'frame' && stroke) bits.push(`stroke: 0.6pt + ${stroke}`);
  else if (rule === 'left' && accent) bits.push(`stroke: (left: 2.5pt + ${accent})`);
  else if (rule === 'top' && accent) bits.push(`stroke: (top: 1.5pt + ${accent})`);
  bits.push(`inset: ${cfg.inset || '10pt'}`);
  if (cfg.radius) bits.push(`radius: ${cfg.radius}`);
  if (cfg.breakInside === 'avoid') bits.push('breakable: false');
  // the title line: the heading's own words, in the kind's voice
  const tparts = [];
  if (cfg.titleSize) tparts.push(`size: ${cfg.titleSize}`);
  if (accent) tparts.push(`fill: ${accent}`);
  if (Array.isArray(cfg.titleFont) && cfg.titleFont.length) tparts.push(`font: (${cfg.titleFont.map((x) => `"${x}"`).join(', ')})`);
  tparts.push('weight: "bold"');
  const label = cfg.label ? String(cfg.label) : '';
  // A NUMBERED kind carries its own counter, so the page prints "Theorem 3"
  // and the count survives however many boxes a chapter holds.
  const shown = cfg.titleCase === 'upper' ? esc(titleText).toUpperCase() : esc(titleText);
  const step = cfg.numbered ? `#counter("co-${kind}").step()\n` : '';
  // display() reads the counter, and reads need `context` (Typst 0.12+) —
  // without it the whole document fails with "can only be used when context
  // is known" (found live on the first theorem)
  const num = cfg.numbered ? ` #context counter("co-${kind}").display("1")` : '';
  const lead = label && cfg.numbered ? `${esc(label)}${num}${titleText ? '. ' : ''}`
    : (label && !titleText ? esc(label) : '');
  const bar = tcolor(cfg.titleFill);
  const titleRun = `#text(${tparts.join(', ')})[${lead}${shown}]`;
  const title = titleText || label
    // a filled title BAR spans the box, white on the bar's own colour
    ? (bar
      ? `#block(width: 100%, fill: ${bar}, inset: (x: 8pt, y: 4pt), outset: (x: ${cfg.inset || '10pt'}, top: ${cfg.inset || '10pt'}))[#text(${tparts.filter((x) => !x.startsWith('fill')).join(', ')}, fill: white)[${lead}${shown}]]\n#v(0.5em)\n`
      : `${titleRun}\n#v(0.35em)\n`)
    : '';
  // A BLEEDING box ignores the text block entirely: `full` takes the sheet (a
  // unit divider), top/bottom float a band against that paper edge.
  if (cfg.bleed && cfg.bleed !== 'none') {
    return bleedCallout({ kind, cfg, fill, accent, label, shown, inner, coLabel, step });
  }
  let body = `${step}#block(${bits.join(', ')})[\n${title}${inner}\n]${coLabel}`;
  { const pd = cssPad(cfg.pad); if (pd) body = `#pad(${pd})[\n${body}\n]`; }
  if (cfg.align && cfg.align !== 'left') body = `#align(${cfg.align})[\n${body}\n]`;
  if (cfg.sink) body = `#v(${cfg.sink})\n${body}`;
  if (cfg.break && cfg.break !== 'none') {
    const br = cfg.break === 'odd-page' ? '#pagebreak(weak: true, to: "odd")' : '#pagebreak(weak: true)';
    body = `${br}\n${body}`;
  }
  if (cfg.place === 'margin') {
    const mn = ctx.marginNotes || {};
    const side = mn.side === 'inner' ? 'inner' : 'outer';
    return `#__mnote(counter: none, side: "${side}", text-style: (size: ${mn.size || '0.85em'}, style: "normal", weight: "regular"))[\n${body}\n]\n`;
  }
  if (cfg.place === 'top' || cfg.place === 'bottom' || cfg.place === 'page') {
    const to = cfg.place === 'page' ? 'top' : cfg.place;
    return `#place(${to}, float: true, scope: "parent")[\n${body}\n]\n\n`;
  }
  return `${body}\n\n`;
}

/** Walk with lookahead: a tableCaption directly after a table wraps it in a
 * labeled #figure (Typst's table-numbering convention). */
const walk = (content, ctx) => {
  const arr = content || [];
  let out = '';
  for (let i = 0; i < arr.length; i++) {
    const n = arr[i];
    const next = arr[i + 1];
    if (isPageFigure(n)) {
      // a RUN of adjacent page-figures shares one dedicated page (LaTeX's
      // float-page semantics, emulated with weak pagebreaks)
      let j = i;
      let run = '';
      while (j < arr.length && isPageFigure(arr[j])) { run += figureBlock(arr[j].attrs || {}, ctx); j++; }
      out += `#pagebreak(weak: true)\n${run}#pagebreak(weak: true)\n\n`;
      i = j - 1;
      continue;
    }
    if (n.type === 'table' && next && next.type === 'tableCaption') {
      out += tableFigure(n, next.attrs, ctx);
      i++;
      continue;
    }
    if (n.type === 'codeBlock' && next && next.type === 'codeCaption') {
      out += codeFigure(n, next.attrs, ctx);
      i++;
      continue;
    }
    if (isRunInPair(n, next, ctx)) {
      out += runInMerge(n, next, ctx);
      i++;
      continue;
    }
    // a heading marked with a declared callout kind takes its whole section
    if (n.type === 'heading' && ctx.callouts && !ctx.inCallout) {
      const marks = headingMarks((n.content || []).map((c) => c.text || '').join(''));
      const kind = calloutKindOf(marks, ctx.callouts, { labelMatch: ctx.labelMatch });
      if (kind) {
        const lvl = (n.attrs && n.attrs.level) || 1;
        const { end, next } = sectionEnd(arr, i, lvl);
        out += calloutBlock(kind, calloutConfig(kind, ctx.callouts, marks.params), marks.title, arr.slice(i + 1, end), ctx);
        i = next - 1;
        continue;
      }
    }
    out += block(n, ctx);
  }
  return out;
};

/** The shallowest heading level in the doc (1 if none) — headings are emitted
 * relative to it so a doc whose top sections are H2 numbers 1, 1.1 (not 0.1). */
function minHeadingLevel(pmJson) {
  let min = 0;
  const visit = (n) => {
    if (n.type === 'heading' && n.attrs && n.attrs.level) min = min ? Math.min(min, n.attrs.level) : n.attrs.level;
    (n.content || []).forEach(visit);
  };
  ((pmJson && pmJson.content) || []).forEach(visit);
  return min || 1;
}

/** Every label DEFINED in the doc — @refs to anything else are degraded to
 * plain text instead of failing the whole compile. */
const slugifySection = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'section';

/** Assign every heading a stable `sec:` slug — an explicit {#sec:label} wins,
 * otherwise the slug of its title, deduped in document order. MUST match
 * academic.js computeNumbering so editor cross-refs and Typst anchors agree.
 * Auto-slugging here is what makes @sec: refs to unlabeled headings resolve in
 * the typeset output (instead of printing literal "@sec:…"). Returns a
 * Map(headingNode → slug). */
export function sectionLabels(pmJson) {
  const map = new Map();
  const used = new Set();
  const visit = (n) => {
    if (n.type === 'heading') {
      const text = (n.content || []).map((c) => c.text || '').join('');
      const marks = headingMarks(text);
      const explicit = marks.label;
      let slug = explicit || slugifySection(marks.title);
      if (!explicit) { let s = slug, i = 2; while (used.has(s)) s = slug + '-' + (i++); slug = s; }
      used.add(slug);
      map.set(n, slug);
    }
    (n.content || []).forEach(visit);
  };
  ((pmJson && pmJson.content) || []).forEach(visit);
  return map;
}


/* ----------------------------------------- numbering domains (registry) --- */

/** Kinds owned by the built-in academic machinery; a frontmatter domain may
 *  override presentation fields (word) on them but never their membership. */
export const BUILTIN_KINDS = new Set(['fig', 'tbl', 'eq', 'sec', 'lst', 'fn']);

/**
 * THE reference word for each builtin kind - one table read by both surfaces.
 * The editor gets these through resolveFormat -> numberingView ->
 * editor.storage; the export emits them as Typst supplements. Editor chip and
 * PDF are therefore identical BY CONSTRUCTION. The values live in schema.js's
 * layer-0 defaults (numbering.<kind>.word) — this is a derived view, not a
 * second list that can drift.
 */
export const BUILTIN_WORDS = {
  fig: DEFAULTS['numbering.fig.word'],
  tbl: DEFAULTS['numbering.tbl.word'],
  eq: DEFAULTS['numbering.eq.word'],
  sec: DEFAULTS['numbering.sec.word'],
  lst: DEFAULTS['numbering.lst.word'],
};

/** Literal-text anchor, the same convention headings already use for
 *  {#sec:label}: a paragraph carrying "{#kind:label}" joins domain `kind`.
 *  Kept as PLAIN TEXT on purpose - it round-trips through get-doc /
 *  find-replace / suggest-edit with no schema or serializer support. */
export const DOMAIN_ANCHOR_RE = /\{#([a-z][a-z0-9-]*):([A-Za-z0-9_-]+)\}/g;

/**
 * mergeNumbering is DELETED (2026-08-16). Its bespoke second-level per-kind
 * merge existed only because `numbering` was a map of maps; flat dotted keys
 * (numbering.<kind>.<prop>) merge correctly under the one generic rule in
 * schema.js's resolveFormat, and numberingView() is the read adapter that
 * rebuilds the nested shape academic.js consumes. Callers:
 *   resolveDomains(fm, { template }) below.
 * @returns {Record<string, Record<string, any>>}
 */
export function resolveDomains(fm, { template } = {}) {
  const f = { ...(fm || {}) };
  if (template) f.template = template;
  const { resolved } = resolveFormat({ fm: f, templates: TEMPLATES });
  return numberingView(resolved);
}

/**
 * Count domain members in document order. A paragraph carrying {#kind:label}
 * for a registry kind (custom kinds only - builtins keep their own passes) is
 * a member of that domain; its number is its 1-based position among members.
 * Returns { 'kind:label': { n, kind, label } } plus per-kind totals under
 * __counts. Mirrors the editor's computeNumbering exactly - the two walks
 * MUST agree or the preview and the PDF number differently.
 * @returns {Record<string, any> & { __counts: Record<string, number> }}
 */
export function countDomainAnchors(pmJson, domains) {
  const map = { __counts: {} };
  const custom = Object.keys(domains || {}).filter((k) => !BUILTIN_KINDS.has(k));
  if (!custom.length) return map;
  const counts = map.__counts;
  const visit = (n) => {
    if (n.type === 'paragraph') {
      const text = inlineText(n);
      let m; DOMAIN_ANCHOR_RE.lastIndex = 0;
      const seen = new Set();
      while ((m = DOMAIN_ANCHOR_RE.exec(text))) {
        const kind = m[1];
        if (!custom.includes(kind) || seen.has(kind)) continue;
        seen.add(kind); // one membership per paragraph per kind
        counts[kind] = (counts[kind] || 0) + 1;
        map[kind + ':' + m[2]] = { n: counts[kind], kind, label: m[2] };
      }
    }
    (n.content || []).forEach(visit);
  };
  ((pmJson && pmJson.content) || []).forEach(visit);
  return map;
}

/**
 * Validate cross-references against the domain registry. Two findings:
 * unresolved (an @kind:label whose target is not anchored anywhere) and, for
 * domains declaring refs:'backward' (claims: a claim may reference only an
 * EARLIER claim), references that point at the containing member itself or a
 * later one. Pure - runs on pmJson so `check`, tests and CI share one truth.
 */
export function validateNumberingRefs(pmJson, domains) {
  const dmap = countDomainAnchors(pmJson, domains);
  const custom = Object.keys(domains || {}).filter((k) => !BUILTIN_KINDS.has(k));
  const unresolved = [];
  const forward = [];
  const visit = (n) => {
    // establish the containing member (per kind) for backward checks
    let selfN = null; let selfKind = null;
    if (n.type === 'paragraph') {
      const text = inlineText(n);
      DOMAIN_ANCHOR_RE.lastIndex = 0;
      let m;
      while ((m = DOMAIN_ANCHOR_RE.exec(text))) {
        if (custom.includes(m[1]) && dmap[m[1] + ':' + m[2]]) { selfKind = m[1]; selfN = dmap[m[1] + ':' + m[2]].n; break; }
      }
    }
    const scan = (node) => {
      if (node.type === 'crossRef') {
        const target = (node.attrs && node.attrs.target) || '';
        const kind = target.split(':')[0];
        if (custom.includes(kind)) {
          const hit = dmap[target];
          if (!hit) unresolved.push({ target });
          else if ((domains[kind] || {}).refs === 'backward' && selfKind === kind && hit.n >= selfN) {
            forward.push({ target, n: hit.n, from: selfN });
          }
        }
      }
      (node.content || []).forEach(scan);
    };
    if (n.type === 'paragraph') scan(n); else (n.content || []).forEach(visit);
  };
  ((pmJson && pmJson.content) || []).forEach(visit);
  return { unresolved, forward };
}

function collectLabels(pmJson, secLabels) {
  const labels = new Set();
  const visit = (n) => {
    if (n.type === 'docFigure' && n.attrs && n.attrs.label) labels.add('fig:' + n.attrs.label);
    else if (n.type === 'tableCaption' && n.attrs && n.attrs.label) labels.add('tbl:' + n.attrs.label);
    else if (n.type === 'codeCaption' && n.attrs && n.attrs.label) labels.add('lst:' + n.attrs.label);
    else if (n.type === 'blockMath' && n.attrs && n.attrs.label) labels.add('eq:' + n.attrs.label);
    else if (n.type === 'heading') {
      const slug = secLabels && secLabels.get(n);
      if (slug) labels.add('sec:' + slug);
    }
    (n.content || []).forEach(visit);
  };
  ((pmJson && pmJson.content) || []).forEach(visit);
  return labels;
}

/** id → definition inline content (footnoteDef nodes inline at their refs). */
function collectFootnoteDefs(pmJson) {
  const defs = new Map();
  const visit = (n) => {
    if (n.type === 'footnoteDef' && n.attrs && n.attrs.id) defs.set(n.attrs.id, n.content || []);
    (n.content || []).forEach(visit);
  };
  ((pmJson && pmJson.content) || []).forEach(visit);
  return defs;
}

/* ------------------------------------------------- CSL-JSON → BibTeX ----- */

export function cslToBibtex(refs) {
  return (refs || []).map((r) => {
    const type = { 'article-journal': 'article', 'paper-conference': 'inproceedings', book: 'book', report: 'techreport', thesis: 'phdthesis' }[r.type] || 'misc';
    const f = [];
    if (r.title) f.push(`  title = {${r.title}}`);
    if (r.author && r.author.length) f.push(`  author = {${r.author.map((a) => `${a.family}${a.given ? ', ' + a.given : ''}`).join(' and ')}}`);
    const y = r.issued && r.issued['date-parts'] && r.issued['date-parts'][0][0];
    if (y) f.push(`  year = {${y}}`);
    if (r['container-title']) f.push(`  ${type === 'inproceedings' ? 'booktitle' : 'journal'} = {${r['container-title']}}`);
    if (r.volume) f.push(`  volume = {${r.volume}}`);
    if (r.page) f.push(`  pages = {${r.page}}`);
    if (r.DOI) f.push(`  doi = {${r.DOI}}`);
    if (r.publisher) f.push(`  publisher = {${r.publisher}}`);
    return `@${type}{${r.id},\n${f.join(',\n')}\n}`;
  }).join('\n\n');
}

/* ---------------------------------------------------------- templates ---- */
/*
 * Templates are DATA: flat dotted config keys (the document-format-schema
 * vocabulary) plus self keys (publish.*, agent.*) and an optional `template`
 * base name. No template carries code — the generic renderer below reads the
 * RESOLVED table (defaults -> template chain -> document, one fold). Adding a
 * template is adding an entry; deleting wrap() is the whole point
 * (docs/internal/architecture/document-format-schema.md).
 */

// Shared method for the scholarly templates. Deliberately DURABLE rules only:
// page limits, anonymity policy and required sections change per venue and per
// year, so the guide teaches the discipline and tells the agent to read the
// call for papers rather than asserting numbers that will be wrong.
const ACADEMIC_GUIDE = [
  'SUBMISSION RULES CHANGE EVERY YEAR. Page limits, whether review is double-blind, and which sections are mandatory (ethics, limitations, reproducibility, artifact availability) are set by the venue\'s call for papers for THAT edition. Never assume them from memory and never assert them to the user as fact - ask which venue and year, or read the CFP. Getting this wrong is a desk reject, not a style nit.',
  'IF REVIEW IS DOUBLE-BLIND, anonymity is a mechanical checklist, not a vibe: no author names or affiliations anywhere; no acknowledgements; refer to your own prior work in the THIRD person ("Smith et al. showed", never "in our previous work [12]"); anonymise repository, dataset and demo links; strip identifying metadata from figures and the PDF. Anonymity failures are the most common avoidable desk reject.',
  'RELATED WORK POSITIONS, it does not enumerate. Each paragraph should end by saying what the cited line of work does NOT do that this paper does. A list of summaries with no delta is the single clearest sign of a weak paper.',
  'EVERY CONTRIBUTION CLAIMED IN THE ABSTRACT AND INTRO MUST BE DELIVERED IN THE BODY. Before finishing, list the claims made up front and point at the section, figure or table that establishes each. Cut any claim you cannot point at - that is cheaper than a reviewer finding it.',
  'FIGURES AND TABLES MUST STAND ALONE: a reader who reads only the caption should understand what is shown, the axes/units, and the takeaway. Reference every float from the text (@fig:label), and never let a float carry information that appears nowhere in the prose.',
  'REPRODUCIBILITY: state the data, the code availability, the exact model/hyperparameters, the hardware and the number of runs behind any reported number. Report variance, not just a mean, wherever you claim an improvement.',
  'CITATION HYGIENE: cite what you have actually read; prefer the primary source over a survey\'s description of it; cite the PUBLISHED version when one exists rather than the preprint; and never cite an identifier you have not verified resolves. Use set-references with CSL-JSON so [@key] resolves - do not hand-write bracketed numbers.',
].join('\n');

export const TEMPLATES = {
  // Shared base for the scholarly templates: carries the guide, contributes no
  // config, never appears in the picker. Guides concatenate base-first at read
  // time (templateGuide below) — the "contributed by reference" contract.
  academic: {
    'publish.name': 'Academic base',
    'publish.listed': false,
    'agent.guide': ACADEMIC_GUIDE,
  },
  plain: {
    'publish.name': 'Plain',
    'publish.family': 'plain',
    'publish.summary': 'A4 single column · 11pt',
    'publish.card': 'single',
    // plain IS layer 0 — the built-in defaults were drawn from it. Its entry
    // carries only identity; every config value shows through from DEFAULTS.
  },
  // ── IEEE ────────────────────────────────────────────────────────────────
  // Values verified against the OFFICIAL Typst template (typst/templates,
  // charged-ieee/lib.typ), which tracks the IEEEtran LaTeX class:
  //   us-letter · margins x 50pt / top 55pt / bottom 64pt · 2 columns,
  //   gutter 12pt · Times-metric 10pt · leading 0.5em · justified with a
  //   1em first-line indent on EVERY paragraph · title 24pt regular ·
  //   sections centered SMALL CAPS with their own roman number ("II."),
  //   subsections italic ("A."), sub-subsections run-in ("a) Body:") ·
  //   abstract + index terms 9pt bold with italic labels · captions 8pt ·
  //   bibliography 8pt. Our nearest loadable Times metric is Tinos.
  ieee: {
    template: 'academic',
    'publish.name': 'IEEE',
    'publish.family': 'paper',
    // the family's head: clicking the Paper card applies IEEE (the most
    // common venue style); Report/ACM/APA/arXiv are picks from the Kind row
    'publish.familyDefault': true,
    'publish.summary': 'Two-column conference · 10pt Times',
    'publish.card': 'two-col',
    'page.size': 'us-letter',
    'page.margin.left': '50pt',
    'page.margin.right': '50pt',
    'page.margin.top': '55pt',
    'page.margin.bottom': '64pt',
    'page.columns': 2,
    'page.columnGap': '12pt',
    'style.body.size': '10pt',
    'style.body.font': ['Tinos', 'Times New Roman', 'serif'],
    'style.body.align': 'justify',
    'style.body.leading': 1.5,
    'style.body.firstLineIndent': '1em',
    'style.body.spaceAfter': '0.5em',
    // I. / A. / a) — each level prints its OWN counter, not the path
    'headings.numbering': ['upper-roman', 'upper-alpha', 'lower-alpha'],
    'headings.numberScope': 'deepest',
    'headings.numberSuffixes': ['.', '.', ')'],
    'headings.numberGap': '7pt',
    'headings.runInFrom': 3,
    'headings.runInSuffix': ':',
    'style.heading1.align': 'center',
    'style.heading1.size': '11pt',
    'style.heading1.weight': 'regular',
    'style.heading1.case': 'small-caps',
    'style.heading1.spaceBefore': '15pt',
    'style.heading1.spaceAfter': '13.75pt',
    'style.heading2.size': '10pt',
    'style.heading2.weight': 'regular',
    'style.heading2.style': 'italic',
    'style.heading2.spaceBefore': '10pt',
    'style.heading2.spaceAfter': '10pt',
    'style.heading3.size': '10pt',
    'style.heading3.weight': 'regular',
    'style.heading3.style': 'italic',
    'titleBlock.span': 'page',
    'titleBlock.gapAfterTitle': '8.35mm',
    'titleBlock.gapAfterBlock': '8pt',
    'titleBlock.fallbackTitle': 'Untitled',
    'style.title.size': '24pt',
    'style.title.weight': 'regular',
    'style.author.size': '11pt',
    'abstract.layout': 'run-in',
    'abstract.separator': '—',
    'abstract.gapAfter': '6pt',
    'style.abstract.size': '9pt',
    'style.abstract.weight': 'bold',
    'style.abstractLabel.style': 'italic',
    'keywords.layout': 'run-in',
    'keywords.label': 'Index Terms',
    'keywords.separator': '—',
    'keywords.gapAfter': '10pt',
    'style.keywords.size': '9pt',
    'style.keywords.weight': 'bold',
    'style.keywordsLabel.style': 'italic',
    'style.caption.size': '8pt',
    'style.bibliography.size': '8pt',
    'numbering.fig.word': 'Fig.',
    'cite.style': 'ieee',
    'agent.guide': [
      'IEEE FORMAT: two columns; the abstract runs in as bold italic "Abstract-" inside the first column, followed by "Index Terms-" keywords (write them as ## Abstract and ## Keywords sections). Sections number I / A / a) and each level prints its OWN number - keep heading numbering ON.',
      'Figures usually sit at the top of a column; a full-width float must span both columns (span=all on the figure). Math is numbered per equation and referenced as @eq:label. The IEEE citation style is already selected; keep the reference list in order via set-references.',
    ].join('\n'),
  },
  // Layout variants: same venue, different submission format. IEEEtran calls
  // these class options; here they are template layers over `ieee`.
  'ieee-journal': {
    'publish.family': 'paper',
    template: 'ieee',
    'publish.name': 'IEEE Journal',
    'publish.variantOf': 'ieee',
    'publish.variantName': 'Journal / Transactions',
    'publish.summary': 'Two-column journal · numbered pages',
    'page.numbering.main': 'arabic',
    'slot.runningHead': 'default',
    'style.author.size': '10pt',
  },
  'ieee-review': {
    'publish.family': 'paper',
    template: 'ieee',
    'publish.name': 'IEEE Review copy',
    'publish.variantOf': 'ieee',
    'publish.variantName': 'Review copy (single column)',
    'publish.summary': 'One column · double spaced · for peer review',
    'publish.card': 'sections',
    // IEEEtran draftcls/onecolumn: what reviewers are sent to mark up
    'page.columns': 1,
    'page.margin.left': '1in',
    'page.margin.right': '1in',
    'page.margin.top': '1in',
    'page.margin.bottom': '1in',
    'style.body.leading': 2.0,
    'style.body.firstLineIndent': '0.5in',
    'page.numbering.main': 'arabic',
  },
  // ── ACM ─────────────────────────────────────────────────────────────────
  // sigconf, the proceedings format, verified against `faithful-acmart`
  // 0.1.0 (a line-by-line port of acmart.dtx): 8.5x11in, two columns with a
  // 2pc (24tp) gutter, 54tp side margins, 9pt body, sans bold title at the
  // 9pt ladder's Huge (17.3pt), serif bold sections at Large (11pt), serif
  // authors at LARGE (12pt). tp = TeX point (1/72.27in), hence the .8/.6pt
  // tails on the margins.
  acm: {
    template: 'academic',
    'publish.name': 'ACM',
    'publish.family': 'paper',
    'publish.summary': 'Proceedings · two columns · 9pt',
    'publish.card': 'two-col',
    'cite.style': 'association-for-computing-machinery',
    'page.size': 'us-letter',
    'page.margin.left': '53.8pt',
    'page.margin.right': '53.8pt',
    'page.margin.top': '83.7pt',
    'page.margin.bottom': '84.6pt',
    'page.columns': 2,
    'page.columnGap': '23.9pt',
    'style.body.size': '9pt',
    'style.body.align': 'justify',
    'style.body.firstLineIndent': '9.7pt',
    'headings.numbering': ['arabic'],
    'style.title.size': '17.3pt',
    'style.title.weight': 'bold',
    'style.title.font': ['sans'],
    'style.author.size': '12pt',
    'style.heading1.size': '11pt',
    'style.heading1.weight': 'bold',
    'style.heading2.size': '11pt',
    'style.heading2.weight': 'bold',
    'style.heading3.size': '9pt',
    'style.heading3.weight': 'regular',
    'style.heading3.style': 'italic',
    'titleBlock.span': 'page',
    'titleBlock.gapAfterTitle': '5pt',
    'style.abstract.size': '9pt',
    'style.caption.size': '8pt',
    'style.bibliography.size': '8pt',
    'agent.guide': [
      'ACM FORMAT: an ACM submission needs CCS CONCEPTS and author keywords in addition to the abstract - put keywords in frontmatter and the CCS concepts as the first block after the abstract. The ACM Reference Format block is generated by the publisher template, so do not hand-write it.',
      'ACM venues differ sharply in length and review model (CHI vs SIGGRAPH vs CCS): confirm which one before formatting decisions.',
    ].join('\n'),
  },
  'acm-journal': {
    'publish.family': 'paper',
    template: 'acm',
    'publish.name': 'ACM journal',
    'publish.variantOf': 'acm',
    'publish.variantName': 'Journal (acmsmall)',
    'publish.summary': 'Journal · single column · 6.75×10in trim',
    'publish.card': 'single',
    // acmsmall is cut to 6.75in x 10in and set in ONE column (verified
    // against approximate-acmsmall 0.1.0 / acmart.dtx)
    'page.width': '6.75in',
    'page.height': '10in',
    'page.margin.left': '46pt',
    'page.margin.right': '46pt',
    'page.margin.top': '88pt',
    'page.margin.bottom': '63pt',
    'page.columns': 1,
    'style.body.size': '10pt',
    'style.title.size': '14.4pt',
    'style.heading1.size': '10pt',
    'style.heading2.size': '10pt',
  },
  apa: {
    template: 'academic',
    'publish.name': 'APA',
    'publish.family': 'paper',
    'publish.summary': 'APA · manuscript',
    'publish.card': 'single',
    'cite.style': 'apa',
    'page.size': 'us-letter',
    'page.margin.left': '2.54cm',
    'page.margin.right': '2.54cm',
    'page.margin.top': '2.54cm',
    'page.margin.bottom': '2.54cm',
    'style.body.size': '12pt',
    // APA prescribes DOUBLE spacing. The old wrap emitted par(leading: 1.5em),
    // which is M = 2.5 — 25% over spec. Declaring 2.0 is a REVIEWED, INTENDED
    // diff (and the clearest argument for retiring byte-identity as a gate:
    // it would have preserved a defect).
    'style.body.leading': 2.0,
    'style.body.firstLineIndent': '1.27cm',
    'style.title.size': '12pt',
    'style.title.weight': 'bold',
    'titleBlock.gapAfterTitle': '1.5em',
    'titleBlock.gapAfterBlock': '0pt',
    'titleBlock.breakAfter': 'page-weak',
    // APA 7 §2.27: headings are NEVER numbered, and the five levels are a
    // fixed ladder — L1 centred bold, L2 flush-left bold, L3 flush-left bold
    // italic, L4/L5 indented run-in ending in a period.
    'headings.numbering': [],
    'style.heading1.align': 'center',
    'style.heading1.size': '12pt',
    'style.heading1.weight': 'bold',
    'style.heading2.size': '12pt',
    'style.heading2.weight': 'bold',
    'style.heading3.size': '12pt',
    'style.heading3.weight': 'bold',
    'style.heading3.style': 'italic',
    'style.heading4.size': '12pt',
    'style.heading4.weight': 'bold',
    'style.heading5.size': '12pt',
    'style.heading5.weight': 'bold',
    'style.heading5.style': 'italic',
    'headings.runInFrom': 4,
    'headings.runInSuffix': '.',
    'page.numbering.align': 'top-outer',
    'agent.guide': [
      'APA IS A MANUSCRIPT STYLE, not a conference layout: single column, double-spaced throughout, a title page carrying title/author/affiliation/author-note, then abstract, then body. Citations are AUTHOR-YEAR - the template already sets that; write [@key] and let it resolve rather than typing "(Smith, 2020)".',
      'APA prescribes heading LEVELS (centred bold, flush-left bold, indented bold-italic run-in). Use real heading levels rather than styling text by hand so the levels map correctly.',
      'Report statistics in APA form (test statistic, df, exact p, and an effect size with its confidence interval). A p-value without an effect size is incomplete under current APA guidance.',
    ].join('\n'),
  },
  // ── arXiv ───────────────────────────────────────────────────────────────
  // Follows `diprint` 0.1.1 (typst.app/universe/package/diprint, MIT), the
  // arXiv-style preprint template: 1in margins (1.1in foot), New Computer
  // Modern, a 1.75em medium title BETWEEN TWO 2pt RULES with a small-caps
  // "A Preprint" line under it, a centred small-caps Abstract inset 3em with
  // a justified body, and a bold-italic Keywords line joined with " · ".
  // Headings number 1 / 1.1, page numbers centred at the foot.
  arxiv: {
    template: 'academic',
    'publish.name': 'arXiv',
    'publish.family': 'paper',
    'publish.summary': 'Preprint · rules + A Preprint line',
    'publish.card': 'single',
    'page.size': 'us-letter',
    'page.margin.left': '1in',
    'page.margin.right': '1in',
    'page.margin.top': '1in',
    'page.margin.bottom': '1.1in',
    'page.numbering.main': 'arabic',
    'page.numbering.align': 'bottom-center',
    'style.body.size': '10pt',
    'style.body.font': ['serif'], // the engine's New Computer Modern
    'style.body.align': 'justify',
    'headings.numbering': ['arabic'],
    'style.title.size': '1.75em',
    'style.title.weight': 'medium',
    'titleBlock.rules': true,
    'titleBlock.subtitle': 'A Preprint',
    'style.heading1.size': '12pt',
    'style.heading1.spaceAfter': '10pt',
    'style.heading2.size': '11pt',
    'style.heading2.spaceAfter': '8pt',
    'style.author.size': '11pt',
    'titleBlock.gapAfterTitle': '10pt',
    'titleBlock.gapAfterBlock': '16pt',
    'abstract.layout': 'centered-heading',
    'abstract.separator': '',
    'abstract.indent': '3em',
    'abstract.gapAfterLabel': '4pt',
    'abstract.gapAfter': '8pt',
    'style.abstractLabel.case': 'small-caps',
    'style.abstractLabel.size': '0.85em',
    'keywords.layout': 'block',
    'keywords.separator': ' ',
    'keywords.joiner': ' · ',
    'keywords.indent': '3em',
    'style.keywordsLabel.style': 'italic',
    'style.keywordsLabel.weight': 'bold',
    'agent.guide': [
      'A PREPRINT IS NOT ANONYMOUS and has no page limit: include full author names, affiliations and contact, and let the paper be as long as the work needs. Do NOT apply double-blind rules here.',
      'Before posting, decide two things the agent cannot decide alone: the primary arXiv CATEGORY (plus cross-lists) and the LICENSE, which is effectively permanent for that version. Ask the author.',
      'arXiv is VERSIONED and versions are permanent: v1 stays public forever even after v2. Say so before posting a draft the author may not want on the record.',
      'If the work will also go to a venue, check that venue\'s preprint policy BEFORE posting - some double-blind venues restrict preprints inside a window near the deadline.',
    ].join('\n'),
  },
  'arxiv-arkheion': {
    'publish.family': 'paper',
    template: 'arxiv',
    'publish.name': 'arXiv (arkheion)',
    'publish.variantOf': 'arxiv',
    'publish.variantName': 'arkheion · 25mm margins',
    'publish.summary': 'Preprint · wider measure',
    // github.com/mgoulao/arkheion: the other widely used arXiv port
    'page.margin.left': '25mm',
    'page.margin.right': '25mm',
    'page.margin.top': '25mm',
    'page.margin.bottom': '30mm',
    'titleBlock.subtitle': '',
  },
  'arxiv-two-column': {
    'publish.family': 'paper',
    template: 'arxiv',
    'publish.name': 'arXiv two-column',
    'publish.variantOf': 'arxiv',
    'publish.variantName': 'Two-column preprint',
    'publish.summary': 'Preprint · two columns',
    'publish.card': 'two-col',
    // the bioRxiv/preprintx shape: same preprint conventions, two columns
    'page.columns': 2,
    'page.columnGap': '16pt',
    'page.margin.left': '18mm',
    'page.margin.right': '18mm',
    'page.margin.top': '20mm',
    'page.margin.bottom': '22mm',
    'style.body.size': '9.5pt',
    'titleBlock.span': 'page',
    'titleBlock.rules': false,
    'style.title.size': '1.5em',
  },
  report: {
    'publish.name': 'Report',
    'publish.family': 'paper',
    'publish.summary': 'A4 · numbered sections',
    'publish.card': 'sections',
    'page.size': 'a4',
    'style.body.size': '11pt',
    'headings.numbering': ['arabic'],
    'titleBlock.layout': 'flush-left',
    'titleBlock.gapAfterTitle': '6pt',
    'titleBlock.gapAfterBlock': '16pt',
    'style.title.size': '22pt',
    // margins: layer 0's 2.2cm left/right; top/bottom tightened to match
    'page.margin.top': '2.2cm',
    'page.margin.bottom': '2.2cm',
  },
  // EDA's PDF menu ships these three ids (eda/app.js _PDF_TEMPLATES); until
  // 2026-08-16 they silently fell through to `plain`. Now they are real data
  // templates — unlisted in the docs picker, addressable by name.
  datasheet: {
    template: 'report',
    'publish.name': 'Datasheet',
    'publish.summary': 'Component datasheet · A4',
    'publish.listed': false,
    'titleBlock.gapAfterBlock': '10pt',
    'style.title.size': '18pt',
    'table.repeatHeader': true,
  },
  iso26262: {
    template: 'report',
    'publish.name': 'ISO 26262 safety dossier',
    'publish.listed': false,
    'page.numbering.main': 'arabic',
    'headings.numbering': ['arabic'],
    'table.breakInside': 'avoid',
  },
  do254: {
    template: 'report',
    'publish.name': 'DO-254 hardware report',
    'publish.listed': false,
    'headings.numbering': ['arabic'],
    'table.breakInside': 'avoid',
  },
  // Phase 5's stress test: two-sided mirrored margins, roman front matter
  // (switches to arabic at a heading whose section.<label>.startsDivision is
  // 'main'), a TOC, chapter-per-odd-page, a static running head, and margin
  // notes in the wide outer margin. Ten more keys in the same flat space —
  // no new machinery.
  book: {
    'publish.name': 'Book',
    'publish.family': 'book',
    'publish.summary': 'Two-sided · chapters on odd pages · front matter',
    'publish.card': 'sections',
    'page.size': 'a4',
    'page.sides': 'two',
    'page.margin.inner': '2.2cm',
    'page.margin.outer': '3.4cm',
    'page.margin.top': '2.4cm',
    'page.margin.bottom': '2.6cm',
    'page.numbering.front': 'roman-lower',
    'page.numbering.restart': true,
    'page.marginNotes': 'outer',
    'page.marginNoteWidth': '2.4cm',
    'headings.topLevel': 'chapter',
    'headings.breakBefore': 'odd-page',
    'headings.numbering': ['arabic'],
    'toc.enabled': true,
    'slot.runningHead': 'default',
    'titleBlock.breakAfter': 'page',
    'titleBlock.gapAfterTitle': '10pt',
    'titleBlock.gapAfterBlock': '0pt',
    'style.title.size': '26pt',
    'style.body.size': '10.5pt',
    'style.body.firstLineIndent': '1.2em',
    // Front-matter content blocks a book knows how to place. The label is
    // the Insert-menu name ONLY — a dedication page never prints the word
    // "Dedication" (Chicago 1.36: dedications carry no heading).
    'block.dedication.label': 'Dedication',
    'block.dedication.style': 'italic',
    'block.dedication.sink': '25%',
    'block.epigraph.label': 'Epigraph',
    'block.epigraph.style': 'italic',
    'block.epigraph.align': 'right',
    'block.epigraph.sink': '25%',
  },
  // Book children: the family hierarchy is the template CHAIN (handbook and
  // novel inherit book's two-sided front-matter machinery and override only
  // what differs) — the picker groups them under Book via publish.family.
  handbook: {
    template: 'book',
    'publish.name': 'Handbook',
    'publish.summary': 'Technical handbook · wide margin notes',
    'publish.family': 'book',
    'publish.card': 'sections',
    // the wide-margin variant: a fatter note column IS the design
    'page.margin.outer': '4.6cm',
    'page.margin.inner': '2cm',
    'page.marginNoteWidth': '3.2cm',
    'style.body.size': '10pt',
    'headings.breakBefore': 'page',
    'table.breakInside': 'avoid',
  },
  // A modern school textbook: chapters made of numbered lessons, a heavy
  // figure programme numbered per chapter ("Figure 1-2"), a wide outer rail
  // for margin art, and the recurring labelled boxes the genre is built from
  // (Case Study, Quick Lab, Analyzing Data, Interactivity). Those boxes are
  // CALLOUTS, not front-matter blocks: a block is lifted out and placed once,
  // which would collapse a chapter's twelve labs into one run of prose.
  textbook: {
    template: 'book',
    'publish.name': 'Textbook',
    'publish.summary': 'School textbook · lessons, labs, per-chapter figures',
    'publish.family': 'book',
    'publish.card': 'sections',
    'page.size': 'textbook-wide',
    'page.margin.inner': '2.4cm',
    'page.margin.outer': '6.2cm', // the outer rail carries art and side boxes
    'page.margin.top': '2.5cm',
    'page.margin.bottom': '2.6cm',
    'page.marginNotes': 'outer',
    // 3.6cm made a Key Questions box wrap every line to three words; the rail
    // has to hold a real sentence at 8.5pt or the boxes read as damage
    'page.marginNoteWidth': '4.8cm',
    'page.numbering.align': 'bottom-outer',
    // "6  Chapter 2 The Biosphere" on a verso, "2.1 Introduction … 7" on a recto
    'page.runningFoot': 'chapter-section',
    // chapter, then lesson: "3" and "3.1". A textbook numbers to the lesson
    // and stops; the subheads inside a lesson are named, not numbered.
    'headings.numbering': ['arabic'],
    'headings.breakBefore': 'page',
    'headings.numberSeparator': '.',
    'headings.numberGap': '0.5em',
    // the key-term run-in ("Observing and Asking Questions Scientific …") is
    // the single most frequent piece of furniture in the genre
    'headings.runInFrom': 3,
    'headings.runInSuffix': '',
    // chapter AND lesson get an opener, the number set in a coloured chip
    'headings.openerLevels': 2,
    'headings.openerWords': ['Chapter', 'Lesson'],
    // the chapter opens on a coloured strip off the top of its own page, its
    // number in a ring at the outer end; lessons keep the chip
    'headings.openerStyle': 'band',
    'headings.openerBandHeight': '3.6cm',
    'headings.openerRingColor': '#ffd54a',
    'headings.openerSink': '2.6cm',
    'headings.openerGap': '1.1cm',
    'toc.enabled': true,
    'toc.style': 'cards',
    'toc.accent': '#3b9ae1',
    'style.body.size': '11pt',
    'style.body.leading': 1.56,
    'style.body.firstLineIndent': '0pt',
    'style.body.spaceAfter': '0.7em',
    'style.heading1.size': '30pt',
    'style.heading1.weight': 'bold',
    'style.heading1.color': '#0f4c81',
    'style.heading2.size': '17pt',
    'style.heading2.color': '#0f4c81',
    // level 3 (the `####` key term) is the RUN-IN voice: body size, teal,
    // bold — the phrase that OPENS a paragraph rather than a head above it
    'style.heading3.size': '11pt',
    'style.heading3.weight': 'bold',
    'style.heading3.color': '#0f766e',
    'style.heading4.size': '11pt',
    'style.heading4.color': '#0f766e',
    'style.caption.size': '9pt',
    'style.caption.align': 'left',
    'style.caption.color': '#374151',
    'style.marginNote.size': '9pt',
    'style.table.size': '9.5pt',
    'table.breakInside': 'auto', // an unbreakable full-page table loses rows
    // "Figure 1-2": the number a student is told to look at
    'numbering.fig.scope': 'chapter',
    'numbering.tbl.scope': 'chapter',
    'numbering.fig.scopeSeparator': '-',
    'numbering.tbl.scopeSeparator': '-',
    // "Figure 1-2" on its own coloured line, the figure's title under it
    'numbering.fig.captionLayout': 'stacked',
    'numbering.fig.captionColor': '#0f4c81',
    'numbering.tbl.captionLayout': 'stacked',
    'numbering.tbl.captionColor': '#0f4c81',
    // the boxes. Each is an ordinary heading carrying its kind:
    //   ### Does a planarian have a head? {.quick-lab}
    'callout.case-study.outlined': true,
    'callout.case-study.chipFill': '#f97316',
    'callout.case-study.label': 'Case Study',
    'callout.case-study.fill': '#fff4ed',
    'callout.case-study.accent': '#c2410c',
    'callout.case-study.rule': 'left',
    'callout.case-study.titleCase': 'upper',
    'callout.case-study.titleSize': '9pt',
    'callout.case-study.inset': '11pt',
    'callout.case-study.breakInside': 'avoid',
    'callout.quick-lab.outlined': true,
    'callout.quick-lab.chipFill': '#3b9ae1',
    'callout.quick-lab.label': 'Quick Lab',
    'callout.quick-lab.fill': '#eef6ff',
    'callout.quick-lab.accent': '#1d4ed8',
    'callout.quick-lab.rule': 'left',
    'callout.quick-lab.titleCase': 'upper',
    'callout.quick-lab.titleSize': '9pt',
    'callout.quick-lab.inset': '11pt',
    'callout.quick-lab.breakInside': 'avoid',
    'callout.analyzing-data.outlined': true,
    'callout.analyzing-data.chipFill': '#3b9ae1',
    'callout.analyzing-data.label': 'Analyzing Data',
    'callout.analyzing-data.fill': '#f2fbf5',
    'callout.analyzing-data.accent': '#15803d',
    'callout.analyzing-data.rule': 'left',
    'callout.analyzing-data.titleCase': 'upper',
    'callout.analyzing-data.titleSize': '9pt',
    'callout.analyzing-data.inset': '11pt',
    'callout.analyzing-data.breakInside': 'avoid',
    // lesson furniture: these sit in the outer rail beside the lesson opener
    'callout.key-questions.label': 'Key Questions',
    'callout.key-questions.fill': '#fffbeb',
    'callout.key-questions.accent': '#a16207',
    'callout.key-questions.rule': 'none',
    'callout.key-questions.titleCase': 'upper',
    'callout.key-questions.titleSize': '8pt',
    'callout.key-questions.size': '8.5pt',
    'callout.key-questions.place': 'margin',
    'callout.vocabulary.label': 'Vocabulary',
    'callout.vocabulary.fill': '#fffbeb',
    'callout.vocabulary.accent': '#a16207',
    'callout.vocabulary.rule': 'none',
    'callout.vocabulary.titleCase': 'upper',
    'callout.vocabulary.titleSize': '8pt',
    'callout.vocabulary.size': '8.5pt',
    'callout.vocabulary.place': 'margin',
    'callout.reading-tool.label': 'Reading Tool',
    'callout.reading-tool.fill': '#fdf2f8',
    'callout.reading-tool.accent': '#be185d',
    'callout.reading-tool.titleFill': '#be185d',
    'callout.reading-tool.rule': 'none',
    'callout.reading-tool.titleCase': 'upper',
    'callout.reading-tool.titleSize': '8pt',
    'callout.reading-tool.size': '8.5pt',
    'callout.reading-tool.place': 'margin',
    'callout.interactivity.label': 'Interactivity',
    'callout.interactivity.fill': '#fefce8',
    'callout.interactivity.accent': '#a16207',
    'callout.interactivity.titleFill': '#facc15',
    'callout.interactivity.rule': 'none',
    'callout.interactivity.titleCase': 'upper',
    'callout.interactivity.titleSize': '8pt',
    'callout.interactivity.size': '8.5pt',
    'callout.interactivity.place': 'margin',
    // the standard math furniture: numbered theorem/definition/example boxes
    // and an unnumbered proof. Numbered kinds count 1..n through the book.
    'callout.theorem.label': 'Theorem',
    'callout.theorem.accent': '#0f4c81',
    'callout.theorem.rule': 'left',
    'callout.theorem.numbered': true,
    'callout.theorem.inset': '10pt',
    'callout.theorem.breakInside': 'avoid',
    'callout.definition.label': 'Definition',
    'callout.definition.accent': '#0f766e',
    'callout.definition.rule': 'left',
    'callout.definition.numbered': true,
    'callout.definition.inset': '10pt',
    'callout.definition.breakInside': 'avoid',
    'callout.example.label': 'Example',
    'callout.example.fill': '#f8fafc',
    'callout.example.accent': '#334155',
    'callout.example.rule': 'left',
    'callout.example.numbered': true,
    'callout.example.inset': '10pt',
    'callout.proof.label': 'Proof',
    'callout.proof.accent': '#6b7280',
    'callout.proof.rule': 'none',
    'callout.proof.inset': '6pt',
    // a unit divider owns its page: the numeral, the unit name, and nothing
    // else. It is a box with a page break, not a heading level, so chapters
    // keep numbering 1..n straight through the units.
    'callout.case-study-wrap.outlined': true,
    'callout.case-study-wrap.chipFill': '#c2410c',
    'callout.case-study-wrap.label': 'Case Study Wrap-Up',
    'callout.case-study-wrap.fill': '#fff4ed',
    'callout.case-study-wrap.accent': '#c2410c',
    'callout.case-study-wrap.rule': 'top',
    'callout.case-study-wrap.titleCase': 'upper',
    'callout.case-study-wrap.titleSize': '9pt',
    'callout.case-study-wrap.inset': '11pt',
    'callout.unit.label': 'Unit',
    'callout.unit.fill': '#0f4c81',
    'callout.unit.accent': '#ffffff',
    'callout.unit.rule': 'none',
    'callout.unit.titleCase': 'upper',
    'callout.unit.titleSize': '40pt',
    'callout.unit.inset': '2.6cm',
    // the divider owns its LEAF, colour to all four paper edges, numeral in a
    // ring. As a bordered box on a white page it read as a stray panel.
    'callout.unit.bleed': 'full',
    'callout.unit.numbered': true,
    'callout.unit.sink': '26%',
    'callout.unit.breakInside': 'avoid',
    // front matter a textbook actually has
    'block.dedication.label': 'To the Student',
    'block.dedication.style': 'normal',
    'block.dedication.sink': '18%',
    // `## Blurb` is lifted out of the body and set on the back cover; declared
    // with place: slot so renderDocBlocks leaves it for the slot to consume.
    'block.blurb.label': 'Blurb',
    'block.blurb.place': 'slot',
    // THE COVER IS THE TITLE PAGE. The generic title block put the book's name
    // small at the top of an otherwise blank sheet, which is what a textbook
    // opening must never be; the designed leaf below replaces it.
    'titleBlock.layout': 'none',
    'slot.cover': 'designed',
    'slot.cover.typst': `#__bleedsheet[
  #block(width: 100%, height: 100%, fill: gradient.linear(rgb("#0a3157"), rgb("#0f766e"), angle: 160deg))[
    #place(top + right, dx: 4.6cm, dy: -5cm, circle(radius: 9cm, fill: rgb("#ffffff14")))
    #place(top + right, dx: 0.6cm, dy: 2.4cm, circle(radius: 3.4cm, fill: rgb("#ffffff12")))
    #place(bottom + left, dx: -4.2cm, dy: 4.4cm, circle(radius: 10cm, fill: rgb("#ffffff0d")))
    #place(left + top, dx: 2.6cm, dy: 6.4cm, block(width: 13cm)[
      #text(size: 54pt, fill: white, weight: "bold")[{{title}}]
      #v(0.5cm)
      #line(length: 4.6cm, stroke: 3pt + rgb("#7fd4c8"))
      #v(0.6cm)
      #text(size: 14pt, fill: rgb("#cfe8e4"))[{{author}}]
    ])
  ]
]
`,
    'slot.backcover': 'designed',
    'slot.backcover.typst': `#__bleedsheet[
  #block(width: 100%, height: 100%, fill: rgb("#0a3157"))[
    #place(top + left, dx: -3.4cm, dy: -3.4cm, circle(radius: 8.4cm, fill: rgb("#ffffff0d")))
    #place(bottom + right, dx: 3.6cm, dy: 3.6cm, circle(radius: 7cm, fill: rgb("#ffffff0a")))
    #place(left + horizon, dx: 2.6cm, dy: -1cm, block(width: 12.4cm)[
      #text(size: 24pt, fill: white, weight: "bold")[{{title}}]
      #v(0.45cm)
      #line(length: 3.2cm, stroke: 2.5pt + rgb("#7fd4c8"))
      #v(0.55cm)
      #text(size: 11pt, fill: rgb("#cfe8e4"))[{{section:blurb}}]
    ])
    #place(bottom + left, dx: 2.6cm, dy: -2.2cm, text(size: 9.5pt, fill: rgb("#7fd4c8"), tracking: 2pt)[{{author}}])
  ]
]
`,
    'latex.documentClass': 'book',
    'agent.guide': 'TEXTBOOK. Write `# Book title`, then one `## Chapter title` per chapter, '
      + 'then `### Lesson title` per lesson (they number 1, 1.1). Inside a lesson use '
      + '`#### Key term run-in` for the bold coloured phrase that opens a paragraph. '
      + 'A BOX is a heading bound to a named block: `### Anything you like {:::quick-lab}` — '
      + 'everything under it, down to the next heading at the same or shallower level, is inside the box. '
      + 'A heading whose text IS the block name binds on its own: `#### Key Questions` needs no marker. '
      + 'Blocks this template declares: case-study, quick-lab, analyzing-data, key-questions, vocabulary, '
      + 'reading-tool, interactivity, theorem, definition, example, proof, unit. '
      + 'key-questions/vocabulary/reading-tool/interactivity sit in the outer margin beside their lesson; '
      + 'theorem/definition/example number themselves. `## Ecology {:::unit}` starts a unit divider page. '
      + 'A marker takes parameters: `{:::quick-lab place=flow width=90%}` overrides where one box sits. '
      + 'FIGURES: `![Caption](src){#fig:x}` numbers per chapter (Figure 1-2) — reference with @fig:x, never '
      + 'type a number. `placement=margin` puts a figure in the outer rail; `span=wide` spans text plus '
      + 'margin; `placement=top|bottom|page` floats it. Mix them: art in the margin, big diagrams wide.',
    'publish.example': TEXTBOOK_EXAMPLE,
  },
  novel: {
    template: 'book',
    'publish.name': 'Novel',
    'publish.summary': 'Fiction · unnumbered chapters, no TOC',
    'publish.family': 'book',
    'publish.card': 'single',
    'headings.numbering': [],
    'toc.enabled': false,
    'page.marginNotes': 'none',
    'page.margin.outer': '2.6cm',
    'page.margin.inner': '2.8cm',
    'style.body.firstLineIndent': '1.5em',
    'titleBlock.gapAfterTitle': '14pt',
    'style.title.size': '30pt',
  },
  // ── Thesis ──────────────────────────────────────────────────────────────
  // A thesis is a BOOK with a university's rules bolted on: two-sided, front
  // matter in roman numerals, chapters on new pages. Each entry below is a
  // port of a named Typst registry package (see the package name on each).
  thesis: {
    template: 'book',
    'publish.name': 'Classic thesis',
    'publish.family': 'thesis',
    'publish.familyDefault': true,
    'publish.summary': 'ClassicThesis (Miede) · two-sided · spaced small caps',
    'publish.card': 'sections',
    // `classicthesis` 0.1.0: a4, inside 3.5cm / outside 2.5cm / top 2.5cm /
    // bottom 3cm, 11pt, justified, leading 0.65em, 1.5em first-line indent,
    // running heads in tracked small caps with the page number at the outer
    // edge. University-agnostic, which is why it heads the family.
    'page.size': 'a4',
    'page.sides': 'two',
    'page.margin.inner': '3.5cm',
    'page.margin.outer': '2.5cm',
    'page.margin.top': '2.5cm',
    'page.margin.bottom': '3cm',
    'page.numbering.front': 'roman-lower',
    'page.numbering.restart': true,
    'style.body.size': '11pt',
    'style.body.align': 'justify',
    'style.body.leading': 1.65,
    'style.body.firstLineIndent': '1.5em',
    'style.heading1.case': 'small-caps',
    'style.heading1.size': '1.6em',
    'style.heading1.weight': 'regular',
    'style.heading2.case': 'small-caps',
    'style.heading2.size': '1.2em',
    'style.heading2.weight': 'regular',
    'headings.numbering': ['arabic'],
    'headings.breakBefore': 'page',
    'toc.enabled': true,
    'slot.runningHead': 'default',
    'agent.guide': [
      'A THESIS IS EXAMINED, so its structure is prescribed by the school, not by taste: title page, abstract, acknowledgements, contents, then chapters, then references and appendices. Confirm the institution\'s required order and any word limit before restructuring.',
      'Front matter is numbered in lower-case roman and the main matter restarts at 1 - that is why the template declares page.numbering.front. Write the front-matter pieces as `## Abstract`, `## Acknowledgements`, `## Dedication` sections and let the template place them.',
      'Chapters are `##` headings (a single `#` is the thesis TITLE). Cross-reference figures and tables rather than writing "the figure above": examiners read the PDF, where floats move.',
    ].join('\n'),
    'block.acknowledgements.label': 'Acknowledgements',
    'block.acknowledgements.place': 'front',
    'block.acknowledgements.align': 'left',
    'block.declaration.label': 'Declaration',
    'block.declaration.place': 'front',
    'block.declaration.align': 'left',
  },
  'thesis-berkeley': {
    template: 'thesis',
    'publish.name': 'UC Berkeley',
    'publish.family': 'thesis',
    'publish.summary': 'UC Berkeley · 12pt · 1in margins',
    // `campanile` 0.1.0 (UC Berkeley master's/PhD): us-letter, top 1.25in and
    // 1in elsewhere, 12pt, justified with a 1.5em indent, 24pt bold title,
    // headings 20/18/16pt, single-sided (the Graduate Division accepts one
    // side; page numbers restart at 1 after the front matter).
    'page.size': 'us-letter',
    'page.sides': 'one',
    'page.margin.inner': 'none',
    'page.margin.outer': 'none',
    'page.margin.left': '1in',
    'page.margin.right': '1in',
    'page.margin.top': '1.25in',
    'page.margin.bottom': '1in',
    'style.body.size': '12pt',
    'style.body.firstLineIndent': '1.5em',
    'style.title.size': '24pt',
    'style.title.weight': 'bold',
    'style.heading1.size': '20pt',
    'style.heading1.weight': 'bold',
    'style.heading1.case': 'none',
    'style.heading2.size': '18pt',
    'style.heading2.weight': 'bold',
    'style.heading2.case': 'none',
    'style.heading3.size': '16pt',
  },
  'thesis-ulb': {
    template: 'thesis',
    'publish.name': 'ULB Brussels',
    'publish.family': 'thesis',
    'publish.summary': 'Université libre de Bruxelles · IBM Plex',
    // `lumen` 0.1.3: 2cm margins on A4, IBM Plex Serif body with IBM Plex
    // Sans titling, ULB blue #003087 on the cover, hyphenation off.
    'page.size': 'a4',
    'page.sides': 'one',
    'page.margin.inner': 'none',
    'page.margin.outer': 'none',
    'page.margin.left': '2cm',
    'page.margin.right': '2cm',
    'page.margin.top': '2cm',
    'page.margin.bottom': '2cm',
    'style.body.font': ['IBM Plex Serif', 'serif'],
    'style.body.size': '11pt',
    'style.title.font': ['IBM Plex Sans', 'sans'],
    'style.title.size': '28pt',
    'style.title.color': '#003087',
    'style.heading1.font': ['IBM Plex Sans', 'sans'],
    'style.heading1.color': '#003087',
    'style.heading1.case': 'none',
    'style.heading1.weight': 'bold',
    'style.heading2.font': ['IBM Plex Sans', 'sans'],
    'style.heading2.case': 'none',
    'style.heading2.weight': 'bold',
  },
  'thesis-vub': {
    template: 'thesis',
    'publish.name': 'VUB Brussels',
    'publish.family': 'thesis',
    'publish.summary': 'Vrije Universiteit Brussel house style · sans',
    // `stv-vub-huisstijl` 0.1.1: the VUB house style is SANS throughout
    // (TeX Gyre Adventor, Roboto fallback) with the orange accent and a
    // LaTeX-ladder title scale (24.88 / 17.28 / 12 / 10pt).
    'page.size': 'a4',
    'page.sides': 'one',
    'page.margin.inner': 'none',
    'page.margin.outer': 'none',
    'page.margin.left': '18mm',
    'page.margin.right': '10mm',
    'page.margin.top': '20mm',
    'page.margin.bottom': '20mm',
    'style.body.font': ['TeX Gyre Adventor', 'Roboto', 'sans'],
    'style.body.size': '10pt',
    'style.title.font': ['TeX Gyre Adventor', 'Roboto', 'sans'],
    'style.title.size': '24.88pt',
    'style.title.color': '#ff6600',
    'style.heading1.font': ['TeX Gyre Adventor', 'Roboto', 'sans'],
    'style.heading1.size': '17.28pt',
    'style.heading1.color': '#ff6600',
    'style.heading1.case': 'none',
    'style.heading2.font': ['TeX Gyre Adventor', 'Roboto', 'sans'],
    'style.heading2.size': '12pt',
    'style.heading2.case': 'none',
  },
  // ---------------------------------------------------------------------
  // Patent filing — 37 CFR 1.52 geometry. Every number here is a REGULATION
  // MINIMUM, not a taste choice: left margin >= 2.5cm, top/right/bottom >=
  // 2.0cm, 1.5-or-double line spacing, non-script font preferably 12pt.
  // The generic templates above are all non-compliant on spacing alone
  // (~1.2), which is why a patent needs its own template rather than a
  // restyle. See docs/internal/architecture/docs-patent-template-proposal.md
  //
  // NOT YET IMPLEMENTED HERE: automatic [0001] paragraph numbering. It is
  // optional under 1.52(b)(6), and it cannot be done from `wrap` because the
  // body arrives already serialized — it belongs in the block walker, where
  // it can skip the claims, the abstract and headings. Deliberately left out
  // rather than shipped half-right, because paragraph numbers are cited in
  // amendments and a wrong one is worse than none.
  // ---------------------------------------------------------------------
  patent: {
    'publish.name': 'Patent',
    'publish.family': 'patent',
    'publish.summary': 'USPTO filing · 12pt · double spaced · 1in left margin',
    'publish.card': 'numbered',
    'editor.defaultView': 'draft',
    'editor.viewLabel': 'Filing · as submitted',
    // 37 CFR 1.52 geometry. Every number is a REGULATION MINIMUM, and the
    // authored unit is preserved in the file: `1in` is a citation.
    'page.size': 'us-letter',
    'page.margin.left': '1in',
    'page.margin.top': '0.75in',
    'page.margin.right': '0.75in',
    'page.margin.bottom': '0.75in',
    'style.body.font': ['Tinos', 'Times New Roman', 'serif'],
    'style.body.size': '12pt',
    // DECODED, not copied: the old wrap emitted par(leading: 1em) under a
    // comment claiming "1.5-line spacing" — under LINE_BOX_EM = 1.0 that is
    // M = 2.0, i.e. DOUBLE. Declaring 2.0 re-emits `leading: 1em` byte-for-
    // byte, so the filing's spacing does not move and the comment is fixed.
    // Either reading clears 1.52(b)(4).
    'style.body.leading': 2.0,
    'style.title.size': '12pt',
    'style.heading1.size': '12pt',
    'style.heading2.size': '12pt',
    'style.heading3.size': '12pt',
    'style.heading4.size': '12pt',
    'style.heading5.size': '12pt',
    'style.heading6.size': '12pt',
    'block.inventors.label': 'Inventors',
    'block.inventors.place': 'after-title',
    'block.inventors.page': false,
    'block.inventors.align': 'left',
    'style.heading1.spaceAfter': '0.8em',
    'style.heading2.spaceAfter': '0.8em',
    'style.heading3.spaceAfter': '0.8em',
    'style.heading4.spaceAfter': '0.8em',
    'style.heading5.spaceAfter': '0.8em',
    'style.heading6.spaceAfter': '0.8em',
    'titleBlock.showAuthor': false,
    'titleBlock.gapAfterBlock': '1.5em',
    'abstract.layout': 'centered-heading',
    'abstract.label': 'ABSTRACT',
    'abstract.separator': '',
    'abstract.indent': '0pt',
    'abstract.gapAfterLabel': '0.6em',
    'abstract.gapAfter': '0pt',
    'abstract.breakAfter': 'page',
    'style.abstractLabel.size': '12pt',
    'keywords.layout': 'none',
    // fig.word makes @fig: references and the caption line read "FIG. n"
    // (37 CFR 1.84(u)); captionNumberOnly renders the view number alone. The
    // claim domain numbers anchored {#claim:x} paragraphs "n. " and constrains
    // references to EARLIER claims only.
    'numbering.fig.word': 'FIG.',
    'numbering.fig.captionNumberOnly': true,
    'numbering.claim.word': 'claim',
    'numbering.claim.block': 'n. ',
    'numbering.claim.refs': 'backward',
    // ONE table drives BOTH the sheet break (37 CFR 1.75(h), 1.72(b)) and
    // paragraph-number suspension — keyed on sec: labels (auto-slugged from
    // the heading titles the regulation expects), not on heading TEXT.
    'section.claims.break': 'page',
    'section.claims.paragraphNumbers': false,
    'section.abstract.break': 'page',
    'section.abstract.paragraphNumbers': false,
    'section.drawings.break': 'page',
    'section.drawings.paragraphNumbers': false,
    // 1.52(b)(6) [0001] markers, derived at export so they renumber on edit.
    'paraNumbers.enabled': true,
    // Appended to the `guide` command's playbook while this template is
    // active, so a driving agent learns the document class's conventions
    // the same way it learns the app's.
    'agent.guide': [
      'This document is a US patent application draft. Patent conventions differ from paper conventions:',
      '- Headings: unnumbered, in this order: Incorporation by reference (if any), Field, Background, Summary, Brief description of the drawings, Detailed description, Claims, Abstract. Keep numberSections OFF, never prefix headings with numbers, and cross-reference sections by quoted heading name, not by number.',
      '- Title: brief and technical, a few words. Abstract: ONE paragraph, 150 words maximum (37 CFR 1.72(b)), no claim language, no reference numerals.',
      '- Claims: each claim is ONE sentence. Independent claims recite only the allegedly novel mechanism, as broad as the prior art permits; narrowing limitations go in dependent claims ordered as an amendment ladder (each dependent is the next rung under rejection). Use "comprising". Establish antecedent basis ("a widget" before "the widget"). A claim may reference only an EARLIER claim. Avoid multiple dependency in US practice (excess-claim fees). No paragraph or section numbers inside claims.',
      '- Reference numerals: per-figure hundreds (FIG. 1 uses 100-199, FIG. 2 uses 200-299). Define every numeral once in a "Reference numerals" key under the brief description and use it consistently in the detailed description. Figures are black line art: plain blocks, no prose inside the drawing, label "FIG. n" only.',
      '- NEVER give a reference numeral to something the reader cannot see as an object. In particular do not number the SHEET: in a frame-scoped figure the frame IS the drawing surface, so a numeral leading to its border points at nothing (it reads as a designator floating in blank space). If the invention as a whole needs a numeral, draw an explicit enclosure rectangle INSIDE the sheet with a visible border and number that. Every numeral must terminate on a drawn edge of a drawn element.',
      '- Numeral placement, per 37 CFR 1.84(q): a numeral placed ON its element (inside a block, on a surface) takes NO lead line and MUST be underlined (the underline says "this names the whole element"). This is the DEFAULT for blocks in a block diagram: numeral inside the block, upper-left, underlined. Lead lines are only for numerals that cannot sit on their element: container/enclosure boxes labeled from outside, arrows and signal lines, and small features.',
      '- Lead lines, where one is needed: the regulation says it must "extend to the feature indicated", so it TOUCHES the element, terminating exactly on the border at a steep point angle (40-70 degrees) - never tangentially, never crossing, never riding along the border. Draw it as one natural tilde: a single cubic whose two control points are offset symmetrically PERPENDICULAR to the start-to-target axis (offset about len/6, clamped 6-10px): c1 = S + d/3 + a*n, c2 = S + 2d/3 - a*n. Compute from element coordinates, not by eye; keep leads short (30-60px) and never let two cross.',
      '- Figure hierarchy: DRAW THE ANNOTATIONS AS PART OF THE ELEMENT THEY ANNOTATE, not as loose siblings. Each labelled element is one GROUP holding its block, its numeral text, the numeral underline, and its lead line where it has one; that group is named for the element ("102 binding registry"). Nest those groups under a group per figure, and the figure group inside the frame. A flat scene where every rect, numeral, underline and lead is a separate top-level object is unusable by hand: the author cannot move a block without leaving its numeral behind, cannot select "the override record" as a thing, and has to re-find four objects for every nudge. Group as you draw, because regrouping a finished flat drawing means re-deriving which of a hundred siblings belongs to which block.',
      '- Classification hygiene: if the strategy is to avoid business-method art units, keep monetary terms (payout, royalty, revenue, budget, apportion) out of the title, abstract and claims; disclose economics in the description only.',
      '- Prior art: never cite a patent number or DOI not verified on a fetched page. Read actual independent claims, not titles or abstracts. Check legal status (expired or abandoned changes everything). Record negative findings (searched and NOT found) as carefully as hits.',
      '- Page breaks: Claims, Abstract and Drawings each start a new sheet automatically in the typeset export; insert an explicit break anywhere with \\pagebreak alone on a line.',
      '',
      'WORKFLOW - the order matters, and getting it wrong wastes the work:',
      '1. CAPTURE THE INVENTION before drafting anything: what problem, what mechanism, and specifically WHY that mechanism is not the obvious thing. Write the mechanism down as a sequence of concrete machine acts. If you cannot state the non-obvious step in one sentence, you are not ready to draft.',
      '2. PRIOR-ART SEARCH BEFORE CLAIMS. Claims are built on what the art does NOT contain, so searching after drafting means rewriting. Expect the search to kill your favourite claim; that is the search working.',
      '3. SPECIFICATION next. For a provisional the specification is what secures the priority date - claims and abstract are optional and unexamined. Every element you might ever claim must be described here, because NEW MATTER can never be added later.',
      '4. CLAIMS broad-first (below). 5. FIGURES. 6. A review pass against the checklists below.',
      '',
      'PRIOR-ART SEARCH METHOD:',
      '- Search the same idea in DIFFERENT VOCABULARIES and DIFFERENT VERTICALS. Patent language, product language and academic language differ, and the killer reference is usually in an adjacent industry solving the same problem under another name. A search confined to the obvious domain reliably misses it.',
      '- NEVER cite an identifier you have not seen on a page you actually fetched. A plausible-but-nonexistent patent number poisons every downstream conclusion. Prefer fetching the patent page itself; if you cannot confirm it, say so explicitly rather than citing it.',
      '- Read the ACTUAL INDEPENDENT CLAIM, never the title or abstract. Titles oversell; a majority of apparent threats collapse on a claim read, and a few innocuous-looking ones turn out to be exact hits.',
      '- CHECK LEGAL STATUS. Expired, abandoned or lapsed changes everything: such a reference still blocks PATENTABILITY (it is prior art forever) but is free to PRACTISE. Those are different questions - see FTO below.',
      '- Record NEGATIVE findings with the exact queries you ran. Absence of art is what a broad claim stands on, so it must be evidenced, not assumed.',
      '- Treat a clean negative in an obviously commercial area as a SEARCH BUG until proven otherwise: it usually means the wrong vocabulary, not white space.',
      '- Verify adversarially: for each serious hit, try to REFUTE the claim that it anticipates. Then ask what field you did not search at all - that question, asked honestly, is what catches the reference that overturns your conclusion.',
      '',
      'CLAIM STRATEGY:',
      '- BROAD FIRST. The independent claim recites ONLY the mechanism asserted to be novel. Narrowing limitations belong in an ordered dependent ladder where each rung is the next amendment to make under rejection. Folding every fallback into claim 1 surrenders scope you were never asked to give up.',
      '- A NEGATIVE limitation ("without X", "not consulting Y") is met by any reference that simply never does X - the examiner answers it with silence. Recite affirmative ACTS that produce a recorded consequence instead.',
      '- Terminate the claim in a concrete machine consequence - gating a write to a store, refusing a request - rather than in printing a value or ordering a list, which read as abstract.',
      '- ANTECEDENT BASIS: "a widget" before "the widget", every time. One sentence per claim. A claim may reference only an EARLIER claim. Avoid multiple dependency in US practice (excess-claim fees).',
      '- DETECTABILITY is part of value: a claim whose infringement can never be observed from outside a competitor is worth less than a narrower one that can. Prefer limitations visible in a shipped artifact, a wire format, or an observable refusal.',
      '- Where eligibility (35 USC 101) is a risk, lead with the technical mechanism and keep economic language out of the title, abstract and claims entirely; classification follows claim language.',
      '',
      'FREEDOM TO OPERATE IS A DIFFERENT QUESTION FROM PATENTABILITY. Patentability asks whether a claim can be granted, and every reference ever published counts. FTO asks whether shipping infringes, and only IN-FORCE claims count. Never let one search answer both: read claim 1 of a live blocker, because a narrow limitation in it may leave you free while the same reference still blocks your claim.',
      '',
      'DATES DECIDE OUTCOMES. Establish the effective filing date first. Any public disclosure by the applicant (paper, demo, blog, shipped feature) starts a 12-month US grace period and destroys novelty immediately in the EPO, JP, CN and other absolute-novelty jurisdictions. Ask explicitly what has already been published or shipped before relying on any claim.',
      '',
      'SCOPE OF YOUR ROLE: you are drafting and searching, not advising. Produce the work product, state assumptions and open risks plainly, and mark what needs qualified counsel - inventorship, assignment, filing strategy, and any final decision to file. A professional CPC-scoped search is not something an agent search replaces; say so rather than implying coverage you do not have.',
    ].join('\n'),
  },
};

/** The template chain's guides, concatenated base-first — the "contributed by
 *  reference" contract (a doc using ieee gets ACADEMIC_GUIDE + ieee's own). */
export function templateGuide(name, resolved) {
  const parts = [];
  let cur = name;
  const seen = new Set();
  while (cur && !seen.has(cur) && TEMPLATES[cur]) {
    seen.add(cur);
    const g = TEMPLATES[cur]['agent.guide'];
    if (g) parts.unshift(g);
    cur = TEMPLATES[cur].template;
  }
  // The template's own front-matter section names, so an agent never has to
  // guess which `## <name>` headings this template lifts out of the body.
  if (resolved) {
    const blocks = declaredBlocks(resolved).filter((b) => claimableBlock(b.name, resolved));
    if (blocks.length) {
      parts.push('Front-matter sections this template understands (type them as ordinary `## <name>` sections; '
        + 'their content is lifted out of the body and placed by the template): '
        + blocks.map((b) => '## ' + b.label).join(' · ') + '.');
    }
  }
  parts.push('A heading can opt out of numbering with a trailing marker: `## Preface {-}` takes no number '
    + '(`{.unnumbered}` is the same thing), `## Colophon {.unlisted}` stays out of the table of contents, and '
    + '`## Method {#sec:method -}` combines an anchor with either. Markers never print.');
  parts.push('A heading binds to a template block with `{:::name}`: `### Summary {:::abstract}` makes that '
    + 'section the abstract whatever it is titled, and a heading whose text IS the block name binds on its '
    + 'own when "Match section names" is on (the default). A marker takes parameters, '
    + '`{:::quick-lab place=margin width=4in}`. Type `:::` at the start of a line to list every block this '
    + 'template declares. A box runs to the next heading at its level or shallower, or to a paragraph '
    + 'holding only `:::` — write that line (or press Enter twice inside the box) to close it and continue '
    + 'the section in plain prose.');
  parts.push('VERIFY WHAT YOU CANNOT SEE. `check` compiles the document and reports what broke; `render` shows you the result. After a substantive edit run BOTH: check for correctness, then `render { page: n }` followed by a screenshot to look at the page, or `render { format: "pdf" }` for the whole typeset document. Layout faults - a figure overlapping a margin box, a plate landing on a folio, a heading stranded at a page foot - are invisible to check and obvious the moment you look.');
  parts.push('DRAW FIGURES IN THE VECTOR APP, do not hand-write SVG into the document. Open Vector Design, '
    + 'build the artwork with its commands (addFrame for the figure\'s own bounds, then addShape / addText / '
    + 'addPath / addIcon / addImage / addConnector / addCallout inside it), and lay it out at the size it will '
    + 'print: a figure drawn 3x too large comes back with hairline rules and unreadable labels. Then call '
    + '`exportExchange { id: <the frame id>, stash: true }` on Vector and pass the nonce it returns to this '
    + 'document\'s `refresh-figure { label: "fig:x", nonce }`. That LINKS the figure to the drawing: the '
    + 'document keeps the source id and revision, `get-figure-sources` reports which figures have gone stale '
    + 'against their source, and the reader can reopen the artwork from the figure\'s own options. Re-run the '
    + 'same two calls to update a figure after editing the drawing — never paste a new picture over a linked '
    + 'figure, which silently breaks the link.');
  parts.push('One drawing per figure, and give the frame the figure\'s name so the link is legible later. '
    + 'Artwork pasted as a data: URI still works and stays self-contained, but it is a DEAD END — nothing can '
    + 'reopen or update it. Prefer it only for throwaway documents.');
  return parts.join('\n');
}

/* ------------------------------------------------------------- export ---- */

/** Plain text of a node's inline content (heading/paragraph title matching). */
function inlineText(node) {
  let s = '';
  const walk = (n) => { if (!n) return; if (n.type === 'text' && n.text) s += n.text; (n.content || []).forEach(walk); };
  ((node && node.content) || []).forEach(walk);
  return s.trim();
}

const BIB_TITLE = /^(bibliography|references|works cited)$/i;
const isEmptyBlock = (n) => !n || (n.type === 'paragraph' && inlineText(n).length === 0);

/**
 * A manual "Bibliography" / "References" heading with nothing under it renders
 * as a dangling empty section. When the document carries no references (the
 * auto #bibliography would be empty too), drop that trailing title block (plus
 * any empty paragraphs after it) so the paper ends cleanly. A hand-written
 * bibliography — content under the heading — is kept untouched.
 */
function pruneEmptyBibliography(blocks, hasRefs) {
  if (hasRefs || !blocks.length) return blocks;
  let end = blocks.length - 1;
  while (end >= 0 && isEmptyBlock(blocks[end])) end--;
  if (end < 0) return blocks;
  const last = blocks[end];
  const isTitle = (last.type === 'heading' || last.type === 'paragraph') && BIB_TITLE.test(inlineText(last));
  return isTitle ? blocks.slice(0, end) : blocks;
}

/* ------------------------------------------------- the generic renderer --- */

const T_PAGE_NUM = { arabic: '1', 'roman-lower': 'i', 'roman-upper': 'I', 'alpha-lower': 'a', 'alpha-upper': 'A' };
const T_SCHEME = { arabic: '1', 'lower-alpha': 'a', 'upper-alpha': 'A', 'lower-roman': 'i', 'upper-roman': 'I' };
const T_FONT_ROLE = { serif: 'Libertinus Serif', sans: 'Libertinus Serif', mono: 'DejaVu Sans Mono' };

/** font kind → Typst font arg. Roles resolve to the engine's own faces. */
function typstFont(list) {
  const fams = [];
  for (const f of Array.isArray(list) ? list : [list]) {
    const face = T_FONT_ROLE[f] || f;
    if (!fams.includes(face)) fams.push(face);
  }
  return fams.length === 1 ? `"${fams[0]}"` : `(${fams.map((f) => `"${f}"`).join(', ')})`;
}

/** headings.numbering list → Typst pattern. The LAST scheme repeats for every
 *  deeper level; a one-element list must spell the repeat ("1.1") or Typst
 *  would repeat with no separator ("12"). */
function headingPattern(r) {
  const syms = (r['headings.numbering'] || []).map((s) => T_SCHEME[s]).filter(Boolean);
  if (!syms.length) return null;
  const sep = r['headings.numberSeparator'] || '.';
  const list = syms.length === 1 ? [syms[0], syms[0]] : syms;
  return list.join(sep) + (r['headings.numberSuffix'] || '');
}

/** Per-level number pattern ("I." / "A." / "a)") for numberScope: deepest —
 *  IEEE prints a heading's OWN counter, not the path. The scheme list and the
 *  per-level suffix list both repeat their last entry for deeper levels. */
function levelPattern(r, n) {
  const schemes = r['headings.numbering'] || [];
  if (!schemes.length) return null;
  const sym = T_SCHEME[schemes[Math.min(n, schemes.length) - 1]];
  if (!sym) return null;
  const sufs = r['headings.numberSuffixes'] || [];
  const suf = sufs.length ? sufs[Math.min(n, sufs.length) - 1] : (r['headings.numberSuffix'] || '');
  return sym + suf;
}

/** "M − LINE_BOX_EM" em — the declared approximation (LINE_BOX_EM = 1.0). */
const LINE_BOX_EM = 1.0;
const leadingEm = (m) => `${Number((m - LINE_BOX_EM).toFixed(4))}em`;

const zeroLen = (v) => { const p = parseLength(v); return !p || p.n === 0; };
const BREAK_TYPST = { page: '#pagebreak()\n', 'page-weak': '#pagebreak(weak: true)\n', 'odd-page': '#pagebreak(weak: true, to: "odd")\n' };

/** The core `#set`/`#show` block — ONE emission, precedence from the fold. */
function renderRules(r, opts) {
  const o = opts || {};
  const lines = [];
  // page
  const [l, rt, t, b] = [r['page.margin.left'], r['page.margin.right'], r['page.margin.top'], r['page.margin.bottom']];
  let margin;
  if (r['page.margin.inner'] !== 'none' || r['page.margin.outer'] !== 'none') {
    margin = `(inside: ${r['page.margin.inner']}, outside: ${r['page.margin.outer']}, top: ${t}, bottom: ${b})`;
  } else if (l === rt && t === b && l === t) margin = l;
  else if (l === rt && t === b) margin = `(x: ${l}, y: ${t})`;
  else margin = `(left: ${l}, top: ${t}, right: ${rt}, bottom: ${b})`;
  // Typst spells the B series by standard (iso-b5 / jis-b5); a bare "b5" is
  // a hard compile error listing every paper name (seen live).
  const paper = T_PAPER[r['page.size']] || r['page.size'];
  // a document's own width/height wins; otherwise a named TRIM resolves to one
  const named = T_TRIM[r['page.size']];
  const trimW = (r['page.width'] && r['page.width'] !== 'none') ? r['page.width'] : (named ? named[0] : 'none');
  const trimH = (r['page.height'] && r['page.height'] !== 'none') ? r['page.height'] : (named ? named[1] : 'none');
  const hasTrim = trimW && trimW !== 'none' && trimH && trimH !== 'none';
  const pageArgs = hasTrim
    ? [`width: ${trimW}`, `height: ${trimH}`, `margin: ${margin}`]
    : [`paper: "${paper}"`, `margin: ${margin}`];
  if (r['page.columns'] > 1) pageArgs.push(`columns: ${r['page.columns']}`);
  // front matter: when the document marks a 'main' division start, pages
  // BEFORE it number in the front scheme (book: roman), switching at the mark
  const initialScheme = o.hasMainDivision && r['page.numbering.front'] !== 'none'
    ? r['page.numbering.front'] : r['page.numbering.main'];
  if (initialScheme !== 'none') pageArgs.push(`numbering: "${T_PAGE_NUM[initialScheme]}"`);
  if (shouldEmit('typst', 'page.numbering.align', r)) {
    const [edge, side] = r['page.numbering.align'].split('-');
    // Typst has no `outside` alignment — it is a BINDING concept, not an
    // alignment (found live: APA died with "unknown variable: outside").
    // On a two-sided document the outer edge alternates, which `#set page`
    // cannot express in one value, so resolve it to the recto side (right)
    // and let one-sided documents read it as right, which is what
    // "outer" means when there is no verso.
    const sideAlign = side === 'outer' ? 'right' : side;
    pageArgs.push(`number-align: ${sideAlign} + ${edge}`);
  }
  lines.push(`#set page(${pageArgs.join(', ')})`);
  // text
  const textArgs = [];
  if (shouldEmit('typst', 'style.body.size', r)) textArgs.push(`size: ${r['style.body.size']}`);
  if (shouldEmit('typst', 'style.body.font', r)) textArgs.push(`font: ${typstFont(r['style.body.font'])}`);
  // language drives hyphenation and quote shapes; the same key Word reads
  const langTag = String(r['document.language'] || 'en-US');
  const langBits = langTag.split('-');
  textArgs.push(`lang: "${esc(langBits[0].toLowerCase())}"`);
  if (langBits[1]) textArgs.push(`region: "${esc(langBits[1].toUpperCase())}"`);
  if (textArgs.length) lines.push(`#set text(${textArgs.join(', ')})`);
  // par
  const parArgs = [];
  if (shouldEmit('typst', 'style.body.leading', r)) parArgs.push(`leading: ${leadingEm(r['style.body.leading'])}`);
  if (r['style.body.align'] === 'justify') parArgs.push('justify: true');
  if (shouldEmit('typst', 'style.body.firstLineIndent', r) && !zeroLen(r['style.body.firstLineIndent'])) {
    parArgs.push(`first-line-indent: ${r['style.body.firstLineIndent']}`);
  }
  // style.body.spaceAfter was declared and never emitted: a template that
  // separates paragraphs by space instead of indent got Typst's default,
  // untunable. It is the one type parameter such a template most needs.
  if (shouldEmit('typst', 'style.body.spaceAfter', r) && r['style.body.spaceAfter']) {
    parArgs.push(`spacing: ${r['style.body.spaceAfter']}`);
  }
  if (parArgs.length) lines.push(`#set par(${parArgs.join(', ')})`);
  // D10b: captions had no show rule at all, so style.caption.* was inert and
  // captions printed in the body serif, centred, whatever the template said.
  const capBits = [];
  if (shouldEmit('typst', 'style.caption.size', r) && r['style.caption.size']) capBits.push(`size: ${r['style.caption.size']}`);
  if (shouldEmit('typst', 'style.caption.font', r) && Array.isArray(r['style.caption.font']) && r['style.caption.font'].length) {
    capBits.push(`font: (${r['style.caption.font'].map((x) => `"${x}"`).join(', ')})`);
  }
  if (shouldEmit('typst', 'style.caption.color', r) && r['style.caption.color'] && r['style.caption.color'] !== 'auto') {
    capBits.push(`fill: rgb("${r['style.caption.color']}")`);
  }
  if (capBits.length) lines.push(`#show figure.caption: set text(${capBits.join(', ')})`);
  const capAlign = r['style.caption.align'];
  if (capAlign && capAlign !== 'center' && shouldEmit('typst', 'style.caption.align', r)) {
    lines.push(`#show figure.caption: set align(${capAlign})`);
  }
  // STACKED captions (the textbook shape): the number is its own coloured line
  // above the caption body, instead of "Figure 3: " run into the prose.
  const figDomains = numberingView(r);
  if ((figDomains.fig || {}).captionLayout === 'stacked') {
    const cc = (figDomains.fig || {}).captionColor;
    const numText = ['size: 0.92em', 'weight: "bold"'];
    if (typeof cc === 'string' && /^#[0-9a-fA-F]{6}$/.test(cc)) numText.push(`fill: rgb("${cc}")`);
    lines.push('#show figure.caption: it => block(width: 100%)[');
    lines.push(`  #align(${capAlign && capAlign !== 'center' ? capAlign : 'left'})[`);
    lines.push(`    #text(${numText.join(', ')})[#it.supplement #context it.counter.display(it.numbering)]`);
    lines.push('    #linebreak()');
    lines.push('    #it.body');
    lines.push('  ]');
    lines.push(']');
  }
  // heading numbering + math
  const hp = headingPattern(r);
  if (hp) lines.push(`#set heading(numbering: "${hp}")`);
  if (r['math.numbering'] !== 'none') {
    const pattern = { parens: '(1)', brackets: '[1]', none: '1' }[r['math.wrap']] || '(1)';
    lines.push(`#set math.equation(numbering: "${pattern}")`);
  }
  // per-element heading show rules (the emission rule, per level; identical
  // levels collapse to one bare `#show heading:` rule — patent's shape)
  const lvl = (n, p) => r[`style.heading${n}.${p}`];
  // Chapter-opening design for two-sided chapter books (trade/Chicago
  // convention): a SINK (the opening starts ~a third down the page), the
  // chapter number displayed on its own line separate from the title, and
  // breathing room before the text. The running head already skips openers.
  const chapterBook2 = r['page.sides'] === 'two' && r['headings.topLevel'] !== 'section';
  const diffs = [];
  for (let n = 1; n <= 6; n++) {
    const d = {};
    if (shouldEmit('typst', `style.heading${n}.align`, r) && lvl(n, 'align') !== 'left') d.align = lvl(n, 'align');
    const textA = [];
    if (shouldEmit('typst', `style.heading${n}.size`, r)) textA.push(`size: ${lvl(n, 'size')}`);
    if (shouldEmit('typst', `style.heading${n}.weight`, r)) textA.push(`weight: "${lvl(n, 'weight')}"`);
    if (lvl(n, 'color') && lvl(n, 'color') !== 'auto') textA.push(`fill: rgb("${lvl(n, 'color')}")`);
    if (shouldEmit('typst', `style.heading${n}.font`, r)) textA.push(`font: ${typstFont(lvl(n, 'font'))}`);
    if (textA.length) d.text = textA.join(', ');
    if (shouldEmit('typst', `style.heading${n}.spaceAfter`, r) || shouldEmit('typst', `style.heading${n}.spaceBefore`, r)) {
      d.block = `above: ${lvl(n, 'spaceBefore')}, below: ${lvl(n, 'spaceAfter')}`;
    }
    diffs.push(d);
  }
  if (chapterBook2) {
    // The opener owns its levels completely (`set` rules for them are dropped
    // below), so EVERY declared property has to be re-applied here or it dies
    // silently — colour and font used to, which is why a template's chapter
    // colour never reached the page.
    const openerLevels = Math.max(1, Math.min(Math.round(r['headings.openerLevels'] ?? 1), 6));
    const words = r['headings.openerWords'] || [];
    const sink = r['headings.openerSink'] || '3.2cm';
    const gap = r['headings.openerGap'] || '1.3cm';
    // `band` is a LEVEL-1 design (only a level that breaks to a page can carry
    // a bleeding strip); the levels under it keep the chip.
    const badge = r['headings.openerStyle'] === 'badge' || r['headings.openerStyle'] === 'band';
    for (let n = 1; n <= openerLevels; n++) {
      const word = words[Math.min(n, words.length) - 1] || (n === 1 ? 'Chapter' : '');
      const accent = lvl(n, 'color') && lvl(n, 'color') !== 'auto' ? `rgb("${lvl(n, 'color')}")` : 'black';
      const titleBits = [`size: ${lvl(n, 'size')}`, `weight: "${lvl(n, 'weight')}"`];
      if (lvl(n, 'color') && lvl(n, 'color') !== 'auto') titleBits.push(`fill: ${accent}`);
      if (shouldEmit('typst', `style.heading${n}.font`, r)) titleBits.push(`font: ${typstFont(lvl(n, 'font'))}`);
      const hasColor = lvl(n, 'color') && lvl(n, 'color') !== 'auto';
      // BAND: the opener is a coloured strip running off the top of its own
      // page, the title in white and the number in a ring at the outer end.
      // Only a level that BREAKS to a page can carry it — mid-page, the float
      // would climb to the top of the sheet and sit over unrelated text.
      if (r['headings.openerStyle'] === 'band' && n === 1 && r['headings.breakBefore'] !== 'none') {
        // The band itself is emitted by the WALKER (a bleeding float is clamped
        // to the measure inside a show rule). The heading still exists for the
        // counter, the outline and @sec: refs; it just renders nothing.
        lines.push(`#show heading.where(level: ${n}): it => []`);
        diffs[n - 1] = {};
        continue;
      }
      const eyebrow = badge
        ? `    box(fill: ${accent}, radius: 3pt, inset: (x: 7pt, y: 4pt))[#text(0.8em, fill: white, weight: "bold", tracking: 0.1em)[${esc(String(word || '')).toUpperCase()} #counter(heading).display(it.numbering)]]`
        // no declared colour → the exact line templates have always emitted
        : hasColor
          ? `    text(0.85em, tracking: 0.14em, fill: ${accent})[#upper[${esc(String(word || ''))} ]#counter(heading).display(it.numbering)]`
          : `    text(0.85em, tracking: 0.14em, upper[${esc(String(word || ''))} ] + counter(heading).display(it.numbering))`;
      lines.push(`#show heading.where(level: ${n}): it => {
  ${n === 1 ? `v(${sink})` : `v(${gap})`}
  if it.numbering != none {
${eyebrow}
    v(0.9em)
  }
  text(${titleBits.join(', ')})[#it.body]
  v(${n === 1 ? gap : '0.7em'})
}`);
      diffs[n - 1] = {}; // this level is fully owned by its opener rule
    }
  }
  // A `set` rule can only carry align/size/weight. Small caps, italics, a
  // heading's OWN number (numberScope: deepest) and run-in levels all need
  // the heading REBUILT, so those levels get a full show rule — this is what
  // makes IEEE's "II. SECTION NAME" (centered small caps) and "a) Body:"
  // (run-in) reproducible from data instead of a hand-written wrapper.
  const deepest = r['headings.numberScope'] === 'deepest';
  const runInFrom = r['headings.runInFrom'] || 0;
  const gap = r['headings.numberGap'] || '0.4em';
  for (let n = 1; n <= 6; n++) {
    if (chapterBook2 && n === 1) continue;
    const caseV = lvl(n, 'case');
    const styleV = lvl(n, 'style');
    const isRunIn = runInFrom > 0 && n >= runInFrom;
    const pat = deepest ? levelPattern(r, n) : null;
    if (!isRunIn && caseV === 'none' && styleV !== 'italic' && !pat) continue; // `set` form suffices
    const d = diffs[n - 1];
    const textArgs = [];
    if (shouldEmit('typst', `style.heading${n}.size`, r)) textArgs.push(`size: ${lvl(n, 'size')}`);
    if (shouldEmit('typst', `style.heading${n}.weight`, r)) textArgs.push(`weight: "${lvl(n, 'weight')}"`);
    if (styleV === 'italic') textArgs.push('style: "italic"');
    if (lvl(n, 'color') && lvl(n, 'color') !== 'auto') textArgs.push(`fill: rgb("${lvl(n, 'color')}")`);
    if (shouldEmit('typst', `style.heading${n}.font`, r)) textArgs.push(`font: ${typstFont(lvl(n, 'font'))}`);
    const inner = [];
    if (textArgs.length) inner.push(`  set text(${textArgs.join(', ')})`);
    if (!isRunIn && d.align) inner.push(`  set align(${d.align})`);
    if (!isRunIn && d.block) inner.push(`  show: block.with(${d.block}, sticky: true)`);
    if (caseV === 'small-caps') inner.push('  show: smallcaps');
    if (pat) {
      inner.push('  if it.numbering != none {');
      inner.push(`    numbering("${pat}", ..counter(heading).at(it.location()).slice(-1))`);
      inner.push(`    h(${gap}, weak: true)`);
      inner.push('  }');
    }
    inner.push(isRunIn ? `  [#it.body${esc(r['headings.runInSuffix'] || '')}]` : '  it.body');
    lines.push(`#show heading.where(level: ${n}): it => {\n${inner.join('\n')}\n}`);
    diffs[n - 1] = {}; // fully owned by this rule
  }
  const sig = (d) => JSON.stringify(d);
  const allSame = !chapterBook2 && diffs.every((d) => sig(d) === sig(diffs[0]));
  if (allSame && Object.keys(diffs[0]).length) {
    const d = diffs[0];
    if (d.align) lines.push(`#show heading: set align(${d.align})`);
    if (d.text) lines.push(`#show heading: set text(${d.text})`);
    if (d.block) lines.push(`#show heading: set block(${d.block})`);
  } else {
    for (let n = 1; n <= 6; n++) {
      const d = diffs[n - 1];
      if (d.align) lines.push(`#show heading.where(level: ${n}): set align(${d.align})`);
      if (d.text) lines.push(`#show heading.where(level: ${n}): set text(${d.text})`);
      if (d.block) lines.push(`#show heading.where(level: ${n}): set block(${d.block})`);
    }
  }
  if (runInFrom > 0) {
    // A run-in heading opens the paragraph that follows it. EVERY level at or
    // below runInFrom is styled as a run-in, so every one of them needs the
    // rule: emitting it for the exact level only left a level-6 run-in styled
    // like one and still sitting on its own line.
    for (let n = runInFrom; n <= 6; n++) {
      lines.push(`#show heading.where(level: ${n}): set block(spacing: 0pt, above: ${lvl(n, 'spaceBefore')})`);
    }
  }
  if (r['page.columns'] > 1 && shouldEmit('typst', 'page.columnGap', r)) {
    lines.push(`#set columns(gutter: ${r['page.columnGap']})`);
  }
  // Running head (slot.runningHead: 'default'; a slot.runningHead.typst impl
  // is emitted raw). Two-sided chapter books get the BOOK CONVENTION
  // (Chicago 1.10-1.16 / classic (hand)book practice): verso (even, left)
  // pages carry the BOOK TITLE at the outer (left) edge; recto (odd, right)
  // pages carry the CURRENT CHAPTER at the outer (right) edge; and
  // chapter-OPENING pages carry no running head at all — automatically, no
  // per-section param needed. Uses `context` — safe in the pinned compiler
  // (the vendored marginalia is built on it and compiles); landmine 3's
  // incident was our own malformed splicing, not `context` itself.
  for (const l of runningHeadLines(r, o)) lines.push(l);
  // Margin-band image hooks come LAST so a `## Header image` / `## Footer
  // image` section wins over the running head on the side it covers.
  if (o.bandSets) for (const s of o.bandSets) lines.push(s);
  // FRONT MATTER OWNS ITS PAGES: a cover or a title page that breaks after
  // itself carries no page number and no running head — furniture belongs to
  // the body. Emitted last so it wins over both, and restored (with the page
  // count) right after the front matter by `frontRestoreTypst`.
  if (o.suppressFront) lines.push('#set page(header: none, numbering: none)');
  // Counter starts — AFTER every `#set page` (a `#set page` rule that follows
  // content starts a new page, and a counter update is content).
  for (const l of counterStartLines(r)) lines.push(l);
  for (const l of scopedCounterLines(r)) lines.push(l);
  return lines;
}

/** The running head as `#set page(header: …)` lines — shared by the initial
 *  rule block and the restore after an unnumbered front matter. */
function runningHeadLines(r, o) {
  const lines = [];
  const rh = r['slot.runningHead'];
  if (rh && rh !== 'none') {
    const impl = r['slot.runningHead.typst'];
    const size = r['style.runningHead.size'] || '0.9em';
    if (impl) {
      lines.push(`#set page(header: [${impl}])`);
    } else if (o.title) {
      const chapterBook = r['page.sides'] === 'two' && r['headings.topLevel'] !== 'section';
      if (chapterBook) {
        // Head alignment follows the NARROWER margin: with a wide outer note
  // column (book/handbook) the head hugs the spine so it never floats over
  // the margin notes; near-symmetric pages (novel) keep the classic
  // outer-flush head. Verso's outer edge is LEFT, recto's is RIGHT.
  const innerPt = lengthToPt(r['page.margin.inner']) ?? 0;
  const outerPt = lengthToPt(r['page.margin.outer']) ?? 0;
  const outerWide = outerPt >= innerPt;
  const versoAlign = outerWide ? 'right' : 'left';
  const rectoAlign = outerWide ? 'left' : 'right';
  lines.push(`#set page(header: context {
  let pg = here().page()
  let opens = query(heading.where(level: 1)).any(h => h.location().page() == pg)
  if not opens {
    if calc.even(pg) {
      align(${versoAlign}, text(${size})[${esc(o.title)}])
    } else {
      let prior = query(selector(heading.where(level: 1)).before(here()))
      if prior.len() > 0 { align(${rectoAlign}, text(${size}, prior.last().body)) }
    }
  }
})`);
      } else {
        lines.push(`#set page(header: [#align(center, text(${size})[${esc(o.title)}])])`);
      }
    }
  }
  // The foot REPLACES the bare page number (a custom footer overrides Typst's
  // own), so it prints the number itself and keeps it on the outer edge.
  if (r['page.runningFoot'] === 'chapter-section') {
    const two = r['page.sides'] === 'two';
    const chWord = (r['headings.openerWords'] || [])[0];
    const chLead = chWord ? `[${esc(chWord)} ], ` : '';
    lines.push(`#set page(footer: context {
  // a bleeding plate owns the foot of this page: printing the folio on the art
  // is worse than dropping it, and the page still COUNTS either way (the
  // contents page reads counter(page).at(label), not what is displayed)
  if query(<__bleedside>).any(m => m.location().page() == here().page() and m.value == "foot") { return }
  let n = counter(page).display()
  let chs = query(selector(heading.where(level: 1)).before(here()))
  let scs = query(selector(heading.where(level: 2)).before(here()))
  let name(hs, pat, lead) = if hs.len() == 0 { [] } else {
    let h = hs.last()
    [#lead#text(weight: "bold")[#numbering(pat, ..counter(heading).at(h.location()))] #h.body]
  }
  let ch = name(chs, "1", ${chLead || '[]'})
  let sc = if scs.len() == 0 { ch } else { name(scs, "1.1", []) }
  set text(size: 8.5pt)
  if ${two ? 'calc.even(here().page())' : 'false'} {
    align(left)[#text(weight: "bold")[#n]#h(8pt)#ch]
  } else {
    align(right)[#sc#h(8pt)#text(weight: "bold")[#n]]
  }
})`);
  }
  return lines;
}

/** Kinds whose Typst counter can be primed: `numbering.<kind>.start`. */
const T_COUNTER = {
  fig: 'figure.where(kind: image)',
  tbl: 'figure.where(kind: table)',
  lst: 'figure.where(kind: raw)',
  eq: 'math.equation',
};

/** Counter primers for every numbering that does not start at 1. Typst counts
 *  from 1 on its own, so the default emits nothing; a template or document
 *  asking for 0 (or 7) gets `update(n - 1)` before any content. */
/**
 * Per-chapter counters: "Figure 1-2". Two emissions per scoped kind — a
 * numbering function that prints the chapter alongside the count, and a reset
 * on the heading that owns the scope. `context` is required because the
 * numbering function reads a counter that is not its own.
 *
 * An unnumbered heading ({-}) does not own a chapter, so it must not reset:
 * the show rule guards on `it.numbering != none`, the same idiom the chapter
 * opener uses.
 */
function scopedCounterLines(r) {
  const lines = [];
  const schemes = r['headings.numbering'] || [];
  if (!schemes.length) return lines; // no chapter number exists — stay flat
  const domains = numberingView(r);
  const sep = r['headings.numberSeparator'] || '.';
  const resets = new Map(); // heading level → counter selectors to reset
  for (const [kind, sel] of Object.entries(T_COUNTER)) {
    const d = domains[kind] || {};
    const scope = d.scope || 'document';
    if (scope === 'document') continue;
    const depth = scope === 'section' ? 2 : 1;
    const joiner = schemes.slice(0, depth)
      .map((_, i) => `numbering("${T_SCHEME[schemes[Math.min(i, schemes.length - 1)]] || '1'}", h.at(${i}, default: 1))`)
      .join(` + "${sep}" + `);
    const own = T_SCHEME[schemes[Math.min(depth, schemes.length) - 1]] || '1';
    const scopeSep = d.scopeSeparator != null ? String(d.scopeSeparator) : '-';
    const fn = `n => context { let h = counter(heading).get(); ${joiner} + "${scopeSep}" + numbering("${own}", n) }`;
    // per-KIND: a bare `#set figure(numbering:)` would renumber tables too
    if (kind === 'eq') lines.push(`#set math.equation(numbering: ${fn})`);
    else lines.push(`#show ${sel}: set figure(numbering: ${fn})`);
    const start = typeof d.start === 'number' && Number.isFinite(d.start) ? Math.round(d.start) : 1;
    if (!resets.has(depth)) resets.set(depth, []);
    resets.get(depth).push(`counter(${sel}).update(${start - 1})`);
  }
  // ONE reset rule per level, so the counters restart together on the heading
  // that owns the scope. An unnumbered heading ({-}) owns no chapter.
  for (const [depth, ups] of resets) {
    lines.push(`#show heading.where(level: ${depth}): it => { if it.numbering != none { ${ups.join('; ')} }; it }`);
  }
  return lines;
}

function counterStartLines(r) {
  const lines = [];
  const int = (v) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : null);
  const hStart = int(r['headings.numberStart']);
  if (hStart != null && hStart !== 1 && headingPattern(r)) {
    lines.push(`#counter(heading).update(${hStart - 1})`);
  }
  for (const [kind, sel] of Object.entries(T_COUNTER)) {
    const s = int(r[`numbering.${kind}.start`]);
    if (s != null && s !== 1) lines.push(`#counter(${sel}).update(${s - 1})`);
  }
  return lines;
}

/** Page furniture restored after an unnumbered cover/title page: the running
 *  head comes back and the body opens at `page.numbering.start`. */
function frontRestoreTypst(r, o) {
  const out = runningHeadLines(r, o).slice();
  // the margin-band hooks come back too, and in the same order as the initial
  // rules — a `## Header image` must not be a one-page-only decoration that
  // the cover suppression eats for the rest of the document (found live)
  if (o.bandSets) for (const b of o.bandSets) out.push(b);
  const scheme = o.initialScheme;
  if (scheme && scheme !== 'none') out.push(`#set page(numbering: "${T_PAGE_NUM[scheme]}")`);
  const start = typeof r['page.numbering.start'] === 'number' ? Math.round(r['page.numbering.start']) : 1;
  out.push(`#counter(page).update(${start})`);
  return out.length ? out.join('\n') + '\n' : '';
}

/** page.size → Typst paper name. Only the B series differs: Typst has no
 *  bare "b5" (it wants the standard: ISO B5 = 176x250mm, the book size). */
const T_PAPER = { b5: 'iso-b5' };
/** Trims Typst has no paper name for — resolved to an explicit width/height.
 *  `textbook` is the standard US school trim; `textbook-wide` is the larger
 *  format the big illustrated science books use (≈217 x 284 mm). */
const T_TRIM = {
  textbook: ['8.375in', '10.875in'],
  'textbook-wide': ['8.54in', '11.18in'],
  'crown-quarto': ['189mm', '246mm'],
  'royal-octavo': ['156mm', '234mm'],
  'trade-6x9': ['6in', '9in'],
};

/** Slot-consumed section content: the normal walk, except media renders
 *  BARE (a cover's hero image must not become a numbered Figure). */
function walkSlot(nodes, ctx) {
  let out = '';
  // Levels inside a splice are RELATIVE to that section: a sidebar's `###`
  // headline is its own top level, not a level-3 section of the document.
  const lvls = (nodes || []).filter((n) => n.type === 'heading')
    .map((n) => (n.attrs && n.attrs.level) || 1);
  const slotCtx = { ...ctx, slot: true, slotHeadMin: lvls.length ? Math.min(...lvls) : 1 };
  ctx = slotCtx;
  for (const n of nodes || []) {
    if (n.type === 'image' || n.type === 'docFigure') {
      const src = (n.attrs && n.attrs.src) || '';
      if (src && ctx.images && ctx.images.has(src)) out += `#image("${ctx.images.get(src)}", width: 100%)\n`;
      else out += '#rect(width: 100%, height: 160pt, fill: luma(238), stroke: 0.5pt + luma(205))\n';
    } else {
      out += block(n, ctx);
    }
  }
  return out;
}

/** First image in a hook section, as a filler for a fixed frame (cover page
 *  or margin band). Media only — a hook section without an image falls back
 *  to its bare content, centered. */
function hookImage(nodes, ctx, fitArgs) {
  for (const n of nodes || []) {
    if ((n.type === 'image' || n.type === 'docFigure') && n.attrs && n.attrs.src
      && ctx.images && ctx.images.has(n.attrs.src)) {
      return `image("${ctx.images.get(n.attrs.src)}", ${fitArgs})`;
    }
  }
  return null;
}

/** Universal cover hooks: `## Frontcover image` / `## Backcover image`
 *  become full-bleed extra pages — zero margin, no furniture, image scaled
 *  to cover. Nothing renders when the section is absent. */
function renderCoverHookPage(ctx, extracted, name) {
  if (!extracted || !extracted.has(name)) return '';
  const img = hookImage(extracted.get(name), ctx, 'width: 100%, height: 100%, fit: "cover"');
  const inner = img ? `#${img}` : `#align(center + horizon)[${walkSlot(extracted.get(name), ctx).trim()}]`;
  return `#page(margin: 0pt, header: none, footer: none, numbering: none)[${inner}]\n`;
}

/** Universal margin-band hooks: `## Header image` / `## Footer image` render
 *  in the margin space on every page; the -odd/-even sections override their
 *  side. Emitted as a `#set page(...)` AFTER the running head, so a band
 *  replaces the head on the pages it covers. */
function bandHookSet(r, ctx, extracted, which) {
  const marginKey = which === 'header' ? 'page.margin.top' : 'page.margin.bottom';
  const pt = lengthToPt(r[marginKey]) ?? 71;
  const bandH = `${Math.max(18, Math.round(pt * 0.7))}pt`;
  const band = (name) => {
    if (!extracted || !extracted.has(name)) return null;
    const img = hookImage(extracted.get(name), ctx, 'width: 100%, height: 100%, fit: "cover"');
    return img ? `box(width: 100%, height: ${bandH}, clip: true, ${img})` : null;
  };
  const base = band(`${which}-image`);
  const odd = band(`${which}-image-odd`);
  const even = band(`${which}-image-even`);
  if (!base && !odd && !even) return null;
  if (!odd && !even) return `#set page(${which}: ${base})`;
  const onOdd = odd || base || 'none';
  const onEven = even || base || 'none';
  return `#set page(${which}: context { if calc.odd(here().page()) { ${onOdd} } else { ${onEven} } })`;
}

/** Slot implementations may reference the DOCUMENT's front matter with
 *  {{title}} and {{author}} placeholders — the difference between a title
 *  page that works on every document and one that carries its author's own
 *  title onto everyone else's (found dogfooding a saved custom template).
 *  Values are escaped as Typst text. */
function slotSubst(impl, meta, ctx, extracted) {
  const title = meta && meta.title ? String(meta.title) : '';
  const rawA = meta && meta.author != null
    ? (Array.isArray(meta.author) ? meta.author.map(String).join(', ') : String(meta.author)) : '';
  return String(impl)
    .replace(/\{\{\s*title\s*\}\}/g, esc(title))
    .replace(/\{\{\s*author\s*\}\}/g, esc(rawA))
    // {{section:name}} splices a named section's content (extracted front
    // matter) into the slot — the same mapping the Universe binding uses
    // (hero-image → ## Hero image). Unknown/empty sections splice nothing.
    .replace(/\{\{\s*section:\s*([a-z][a-z0-9-]*)\s*\}\}/g, (_, name) => {
      const nodes = extracted && extracted.get ? extracted.get(name) : null;
      return nodes && nodes.length && ctx ? walkSlot(nodes, ctx).trim() : '';
    });
}

/** Slot consumption (Phase 4 floor): cover before everything, colophon after
 *  the bibliography. Every slot has a declarative default, so a backend
 *  without an implementation still renders — never a hole. */
function renderCover(r, meta, ctx, extracted) {
  const v = r['slot.cover'];
  const impl = r['slot.cover.typst'];
  if (v === 'off') return '';
  // A document that brought its OWN cover art already has a cover page; the
  // template's design is the fallback, not a second leaf in front of it.
  if (extracted && extracted.has('frontcover-image')) return '';
  if (impl && v !== 'default') {
    // A slot that opens its own sheet (`#page`/`__bleedsheet`) does not want a
    // break after it — that break would leave a blank leaf behind the cover.
    const ownsPage = /#page\(|__bleedsheet/.test(impl);
    return slotSubst(impl, meta, ctx, extracted) + (ownsPage ? '\n' : '\n#pagebreak()\n');
  }
  if (!v || v === 'none') return '';
  // declarative default: a full-page centered title
  const title = meta && meta.title ? String(meta.title) : '';
  if (!title) return '';
  return `#align(center + horizon)[#text(2.2em, weight: "bold")[${esc(title)}]]\n#pagebreak()\n`;
}
function renderColophon(r) {
  if (r['slot.colophon'] === 'off') return '';
  const impl = r['slot.colophon.typst'];
  return impl ? '\n#pagebreak(weak: true)\n' + impl + '\n' : '';
}
/** The closing leaf. A document that supplies `## Backcover image` art wins —
 *  the slot is the template's design for when it does not. */
function renderBackcover(r, meta, ctx, extracted) {
  if (r['slot.backcover'] === 'off') return '';
  if (extracted && extracted.has('backcover-image')) return '';
  const impl = r['slot.backcover.typst'];
  return impl ? '\n' + slotSubst(impl, meta, ctx, extracted) + '\n' : '';
}

/** Title block: layout × span × breakAfter (three orthogonal axes).
 *  A slot.titlepage IMPLEMENTATION replaces the whole declarative block —
 *  the named-slot contract: bespoke layout (an agent's custom SVG cover via
 *  image(bytes("<svg…>"), format: "svg")) with the declarative default as
 *  the floor every other backend still renders. */
function renderTitleBlock(r, meta, ctx, extracted) {
  // an implementation opts the slot in; `slot.titlepage: none` set BY THE
  // DOCUMENT is the explicit off switch (the gate default means "auto")
  const gateOff = r['slot.titlepage'] === 'off';
  const impl = !gateOff && r['slot.titlepage.typst'];
  if (impl) return slotSubst(impl, meta, ctx, extracted) + '\n' + (BREAK_TYPST[r['titleBlock.breakAfter']] || '');
  const layout = r['titleBlock.layout'];
  const rawTitle = meta && meta.title ? String(meta.title) : '';
  const shown = rawTitle || r['titleBlock.fallbackTitle'] || '';
  if (!shown || layout === 'none') return '';
  const joiner = r['titleBlock.authorJoiner'] || ', ';
  const rawAuthor = meta && meta.author != null
    ? (Array.isArray(meta.author) ? meta.author.map(String).join(joiner) : String(meta.author)) : '';
  const author = r['titleBlock.showAuthor'] && rawAuthor ? rawAuthor : '';
  const tW = r['style.title.weight'];
  const tArgs = [r['style.title.size']];
  if (tW !== 'regular') tArgs.push(`weight: "${tW}"`);
  if (r['style.title.color'] && r['style.title.color'] !== 'auto') tArgs.push(`fill: rgb("${r['style.title.color']}")`);
  if (shouldEmit('typst', 'style.title.font', r)) tArgs.push(`font: ${typstFont(r['style.title.font'])}`);
  const titleTxt = `#text(${tArgs.join(', ')})[${esc(shown)}]`;
  const aSize = r['style.author.size'];
  const authorTxt = author ? (aSize && aSize !== '1em' ? `#text(${aSize})[${esc(author)}]` : esc(author)) : '';
  // arXiv-preprint furniture: a 2pt rule above and below the title, and a
  // small-caps subtitle line ("A Preprint") under the lower rule.
  const rule = r['titleBlock.rules'] ? '#line(length: 100%, stroke: 2pt)\n' : '';
  const subtitle = r['titleBlock.subtitle']
    ? `#align(center, text(0.85em, smallcaps[${esc(r['titleBlock.subtitle'])}]))\n` : '';
  const gapT = r['titleBlock.gapAfterTitle'];
  const gapB = r['titleBlock.gapAfterBlock'];
  const vB = !zeroLen(gapB) ? `#v(${gapB})\n` : '';
  const brk = BREAK_TYPST[r['titleBlock.breakAfter']] || '';
  if (r['titleBlock.span'] === 'page') {
    // #place shrink-wraps to the widest line otherwise, left-anchoring the
    // whole title box — block(width: 100%) keeps it centered.
    const inner = [`      ${titleTxt}`];
    if (authorTxt) inner.push(`      #v(${gapT})`, `      ${authorTxt}`);
    return `#place(top, scope: "parent", float: true)[\n  #block(width: 100%)[\n    #align(center)[\n${inner.join('\n')}\n    ]\n  ]\n  ${vB ? `#v(${gapB})\n` : ''}]\n${brk}`;
  }
  if (layout === 'flush-left') {
    return `${rule}${titleTxt}\n${rule}${subtitle}${authorTxt ? `#v(${gapT})\n${authorTxt}\n` : ''}${vB}${brk}`;
  }
  return `${rule}#align(center)[${titleTxt}]\n${rule}${subtitle}${authorTxt ? `#align(center)[#v(${gapT})\n${authorTxt}]\n` : ''}${vB}${brk}`;
}

/** Abstract + keywords: inset-block/run-in/centered-heading/block, from data. */
function renderAbstractKeywords(r, meta, absSrc) {
  // A document abstract BLOCK arrives as ready Typst source (math, citations
  // and multiple paragraphs intact); the settings field stays the plain-text
  // fallback. Both present → the block wins (warned upstream).
  const a = absSrc != null && absSrc !== '' ? absSrc
    : (meta && meta.abstract ? esc(String(meta.abstract)) : '');
  const rawK = meta && meta.keywords;
  const k = rawK ? (Array.isArray(rawK) ? rawK.map(String).join(r['keywords.joiner'] || ', ') : String(rawK)) : '';
  let out = '';
  const gap = (v) => (!zeroLen(v) ? `#v(${v})\n` : '');
  const labelTxt = (which, label) => {
    const size = r[`style.${which}Label.size`];
    const weight = r[`style.${which}Label.weight`];
    const style = r[`style.${which}Label.style`];
    const args = [];
    if (size && size !== '1em') args.push(size);
    if (weight && weight !== 'regular') args.push(`weight: "${weight}"`);
    const core = args.length ? `#text(${args.join(', ')})[${esc(label)}]` : esc(label);
    return style === 'italic' ? `#text(style: "italic")[${esc(label)}]` : core;
  };
  // body arrives PRE-escaped (or as rich source) — never esc() here
  const runIn = (which, label, body) =>
    `#text(${r[`style.${which}.size`]}, weight: "${r[`style.${which}.weight`]}")[${labelTxt(which, label)}${r[`${which}.separator`]}${body}]\n${gap(r[`${which}.gapAfter`])}`;
  const aLayout = r['abstract.layout'];
  const kLayout = r['keywords.layout'];
  // joint inset block (the shared scholarly shape)
  if (aLayout === 'inset-block' || (k && kLayout === 'with-abstract')) {
    const parts = [];
    if (a && aLayout !== 'none') parts.push(`*${esc(r['abstract.label'])}*${r['abstract.separator']}${a}`);
    if (k && kLayout === 'with-abstract') parts.push(`*${esc(r['keywords.label'])}*${r['keywords.separator']}${esc(k)}`);
    if (parts.length) {
      out += `#block(inset: (x: ${r['abstract.indent']}), text(size: ${r['style.abstract.size']})[${parts.join(' \\ ')}])\n${gap(r['abstract.gapAfter'])}`;
    }
  } else if (a && aLayout === 'run-in') {
    out += runIn('abstract', r['abstract.label'], a);
  } else if (a && aLayout === 'centered-heading') {
    out += `#align(center)[${labelTxt('abstract', r['abstract.label'])}]\n${gap(r['abstract.gapAfterLabel'])}`;
    out += zeroLen(r['abstract.indent']) ? `${a}\n` : `#block(inset: (x: ${r['abstract.indent']}))[${a}]\n`;
    out += gap(r['abstract.gapAfter']);
  }
  if (a && BREAK_TYPST[r['abstract.breakAfter']]) out += BREAK_TYPST[r['abstract.breakAfter']];
  if (k && kLayout === 'run-in') out += runIn('keywords', r['keywords.label'], esc(k));
  else if (k && kLayout === 'block') {
    out += `#block(inset: (x: ${r['keywords.indent']}))[${labelTxt('keywords', r['keywords.label'])}${r['keywords.separator']}${esc(k)}]\n${gap(r['keywords.gapAfter'])}`;
  }
  if (k && BREAK_TYPST[r['keywords.breakAfter']]) out += BREAK_TYPST[r['keywords.breakAfter']];
  return out;
}

/** Template-declared content blocks at one placement: a dedication or
 *  epigraph gets its own front-matter page (sink + align + italic from the
 *  block.* vocabulary, never a printed label); an after-title block (a
 *  patent's inventors) rides the text flow. */
function renderDocBlocks(r, ctx, extracted, place, wide) {
  let out = '';
  for (const b of declaredBlocks(r)) {
    if (BUILTIN_BLOCKS.includes(b.name)) continue; // routed via title/abstract machinery
    if (b.place === 'slot') continue; // consumed by {{section:...}} in a slot impl
    if (b.place !== place) continue;
    const nodes = extracted.get(b.name);
    if (!nodes || !nodes.length) continue;
    let inner = walk(nodes, ctx).trim();
    if (!inner) continue;
    if (b.style === 'italic') inner = `#text(style: "italic")[\n${inner}\n]`;
    if (b.align && b.align !== 'left') inner = `#align(${b.align})[\n${inner}\n]`;
    const sink = b.sink && !zeroLen(b.sink) ? `#v(${b.sink})\n` : '';
    if (b.page) out += '#pagebreak(weak: true)\n' + wide(sink + inner + '\n#pagebreak(weak: true)\n');
    else out += sink + inner + '\n\n';
  }
  return out;
}

/**
 * Document → { source, bibtex, map, warnings, problems }. `images` maps
 * src-url → virtual-FS path (paper.js fetches and shadows them; unmapped
 * images render as placeholder rects).
 *
 * The template binding comes from fm.template (bare string = built-in) or
 * opts.template (an explicit override — tests, EDA's PDF menu). A pinned
 * third-party template arrives ALREADY FETCHED as opts.resolvedTemplate; an
 * unresolvable binding FAILS CLOSED onto layer 0 and is reported (D9) — never
 * silently onto `plain`.
 */
export function exportTypst(pmJson, meta, refs, { template = '', images = new Map(), citationStyle = '', withMap = false, resolvedTemplate = null } = {}) {
  const fmForResolve = template ? { ...(meta || {}), template } : (meta || {});
  const { resolved: r, problems } = resolveFormat({ fm: fmForResolve, templates: TEMPLATES, resolvedTemplate });
  const secLabels = sectionLabels(pmJson);
  const ctx = {
    images,
    footnotes: collectFootnoteDefs(pmJson),
    secLabels,
    labels: collectLabels(pmJson, secLabels),
    refIds: new Set((refs || []).map((r) => r.id)),
    headMin: minHeadingLevel(pmJson), // normalize so the top heading is `=` (no 0.1)
    callouts: calloutView(r),
    figCaptionPlace: r['figure.captionPlace'],
    labelMatch: r['blocks.labelMatch'] !== false,
    runInFrom: Math.max(0, Math.round(r['headings.runInFrom'] || 0)),
    runInSuffix: r['headings.runInSuffix'] || '',
    runIn: [1, 2, 3, 4, 5, 6].reduce((acc, n) => {
      acc[n] = {
        size: r[`style.heading${n}.size`],
        weight: r[`style.heading${n}.weight`],
        color: r[`style.heading${n}.color`],
        font: r[`style.heading${n}.font`],
      };
      return acc;
    }, {}),
    warnings: [],
  };
  // Numbering domains: the resolved numbering.* keys, unflattened for the
  // walkers. fig.word drives the figure supplement ("FIG. n" for patents,
  // overridable per doc, e.g. "Abb." for a German filing); custom kinds
  // (claim, req, ...) are counted from their literal {#kind:label} anchors and
  // their @refs resolve to literal "word n" text - Typst has no native counter
  // for them, and literal emission keeps the PDF identical to the editor.
  ctx.domains = numberingView(r);
  ctx.figSupplement = (ctx.domains.fig && ctx.domains.fig.word) || null;
  ctx.domainMap = countDomainAnchors(pmJson, ctx.domains);
  ctx.figDefaultWidth = r['figure.defaultWidth'];
  // Margin-note geometry (marginalia): the package computes the page margin
  // as far + width + sep, so the note column FITS by construction — a
  // template whose declared margin is narrower than the note column gets a
  // widened margin rather than clipped notes.
  {
    const toPt = (v) => {
      const pl = parseLength(v);
      const per = { pt: 1, mm: 72 / 25.4, cm: 72 / 2.54, in: 72, pc: 12 };
      return pl && pl.unit in per ? pl.n * per[pl.unit] : null;
    };
    const W = toPt(r['page.marginNoteWidth']) || 68;
    const two = r['page.sides'] === 'two';
    const innerSrc = r['page.margin.inner'] !== 'none' ? r['page.margin.inner'] : r['page.margin.left'];
    const outerSrc = r['page.margin.outer'] !== 'none' ? r['page.margin.outer'] : r['page.margin.right'];
    const innerPt = toPt(innerSrc) || 62;
    const outerPt = toPt(outerSrc) || 62;
    const sep = 12;
    const far = Math.max(outerPt - W - sep, 12);
    const pt1 = (n2) => `${Math.round(n2 * 10) / 10}pt`;
    ctx.marginNotes = {
      side: r['page.marginNotes'],
      size: r['style.marginNote.size'],
      // the rail's own measure, so a bleeding figure can drop its caption into
      // the SAME column the margin notes use rather than a lookalike beside it
      width: pt1(W),
      sep: pt1(sep),
      setup: `inner: (far: ${pt1(innerPt)}, width: 0pt, sep: 0pt), outer: (far: ${pt1(far)}, width: ${pt1(W)}, sep: ${pt1(sep)}), top: ${r['page.margin.top']}, bottom: ${r['page.margin.bottom']}, book: ${two}, clearance: 12pt`,
    };
  }
  // Per-section policy, keyed by sec: label (auto-slugged from heading titles) —
  // ONE table drives both the sheet break and paragraph-number suspension,
  // replacing the two hardcoded copies of /^(claims|abstract|drawings)$/i.
  const sectionPolicy = sectionPolicyView(r);
  if (r['headings.openerStyle'] === 'band' && r['headings.breakBefore'] !== 'none') {
    const words = r['headings.openerWords'] || [];
    ctx.openerBand = {
      fill: tcolor(r['style.heading1.color']) || 'black',
      ring: tcolor(r['headings.openerRingColor']) || 'rgb("#ffd54a")',
      size: r['style.heading1.size'],
      weight: r['style.heading1.weight'],
      height: r['headings.openerBandHeight'] || '3.4cm',
      word: words[0] || '',
      numbered: true,
    };
  }
  ctx.demoteOpeningFloats = r['headings.breakBefore'] !== 'none';
  ctx.blocksSinceChapter = null; // becomes 0 at the first top-level heading
  const paraEnabled = !!r['paraNumbers.enabled'];
  const paraFmt = r['paraNumbers.format'] || '[n]';
  const paraPad = r['paraNumbers.pad'] || 4;
  const pruned = pruneEmptyBibliography((pmJson && pmJson.content) || [], !!(refs && refs.length));
  // ── front matter typed as MARKDOWN SECTIONS ────────────────────────────
  // `# Title`, then `## Abstract` / `## Dedication` / … — extractFrontMatter
  // (schema.js, shared by all three renderers) claims the title heading and
  // the named sections; the template's block.* vocabulary places them.
  const fmx = extractFrontMatter(pruned, meta, r);
  const blocks = fmx.blocks;
  const origIdx = fmx.origIdx;
  const extracted = fmx.extracted;
  ctx.warnings.push(...fmx.warnings);
  const effMeta = { ...(meta || {}) };
  if (fmx.title) effMeta.title = fmx.title;
  if (extracted.has('authors')) {
    const a2 = paraTexts(extracted.get('authors'));
    if (a2.length) effMeta.author = a2;
  }
  if (extracted.has('keywords')) {
    const k2 = paraTexts(extracted.get('keywords')).flatMap((t2) => t2.split(/,\s*/)).filter(Boolean);
    if (k2.length) effMeta.keywords = k2;
  }
  ctx.headMin = minHeadingLevel({ content: blocks }); // the promoted title is gone
  let hasMarginNotes = false;
  let hasBleed = false;
  {
    // A callout declared `place: margin` rides the same vendored package, so
    // it counts as a margin note for the import — without this the emitted
    // #__mnote had no definition and the whole document failed to typeset
    // (found live: "unknown variable: __mnote").
    const scanMn = (n2) => {
      if (n2.type === 'marginNote') { hasMarginNotes = true; return; }
      if (n2.type === 'heading' && Object.keys(ctx.callouts || {}).length) {
        const mk = headingMarks((n2.content || []).map((c) => c.text || '').join(''));
        const kd = calloutKindOf(mk, ctx.callouts, { labelMatch: ctx.labelMatch });
        if (kd) {
          const cc = calloutConfig(kd, ctx.callouts, mk.params);
          if (cc.bleed && cc.bleed !== 'none') hasBleed = true;
          if (cc.place === 'margin') { hasMarginNotes = true; return; }
        }
      }
      // margin/wide figures ride the same package (#__mnote / #__mnwide)
      if ((n2.type === 'docFigure' || n2.type === 'image') && n2.attrs) {
        if (n2.attrs.span === 'edge' || String(n2.attrs.placement || '').startsWith('bleed-')) hasBleed = true;
        if (n2.attrs.placement === 'margin' || n2.attrs.span === 'wide') {
          hasMarginNotes = true;
          return;
        }
      }
      (n2.content || []).forEach(scanMn);
    };
    blocks.forEach(scanMn);
    for (const nodes2 of extracted.values()) nodes2.forEach(scanMn);
  }
  // top-level serialization with an optional LINE MAP (typst line → block
  // index) so compile errors can point back into the document
  let body = '';
  let lines = 1;
  const relMap = [];
  // 37 CFR 1.52(b)(6) paragraph numbering (patent template): [0001]-style,
  // bold, first item of each description paragraph — never in headings, and
  // suspended inside the Claims / Abstract / Drawings sections. Derived at
  // export so it renumbers deterministically on every edit.
  let paraNum = 0;
  let paraSuspended = false;
  // Has any BODY content (not just headings) landed since the last sheet
  // break? Typst's `weak: true` only suppresses a break on a wholly empty
  // page, and a title heading counts as content — so a document whose first
  // section is Claims/Abstract/Drawings would strand its title alone on sheet
  // one. A new sheet is only worth starting once the current one has body.
  let bodySinceBreak = false;
  for (let i = 0; i < blocks.length; i++) {
    const n = blocks[i];
    const next = blocks[i + 1];
    // Section-policy sheet breaks (patent: Claims/Abstract/Drawings each
    // commence a new sheet) — keyed on the heading's sec: label, emitted
    // before the heading's own chunk. headings.breakBefore does the same for
    // every TOP-LEVEL heading (book: chapters commence on an odd page).
    if (n.type === 'heading' && i > 0) {
      const pol = sectionPolicy[secLabels.get(n)] || {};
      const isTop = ((n.attrs && n.attrs.level) || 1) === (ctx.headMin || 1);
      const brk = pol.break && pol.break !== 'none' ? pol.break
        : (isTop && r['headings.breakBefore'] !== 'none' ? r['headings.breakBefore'] : null);
      if (brk && bodySinceBreak) {
        body += brk === 'odd-page' ? '#pagebreak(weak: true, to: "odd")\n' : '#pagebreak(weak: true)\n';
        lines += 1;
        bodySinceBreak = false;
      }
      // front matter → main matter: switch the page-number scheme and
      // (optionally) restart the count at the marked heading
      if (pol.startsDivision === 'main' && r['page.numbering.main'] !== 'none') {
        body += `#set page(numbering: "${T_PAGE_NUM[r['page.numbering.main']]}")\n`;
        lines += 1;
        if (r['page.numbering.restart']) { body += '#counter(page).update(1)\n'; lines += 1; }
      }
    }
    relMap.push({ line: lines, block: i });
    // Explicit break: a paragraph consisting solely of \pagebreak. Works in
    // every template; the editor shows the literal text (a first-class node
    // is proposed, not yet built).
    if (n.type === 'pageBreak') {
      body += '#pagebreak()\n\n';
      lines += 2;
      bodySinceBreak = false;
      continue;
    }
    if (n.type === 'paragraph' && inlineText(n) === '\\pagebreak') {
      body += '#pagebreak()\n\n';
      lines += 2;
      continue;
    }
    let chunk;
    if (isPageFigure(n)) {
      // adjacent page-figures share ONE weak-pagebreak pair (a float page)
      let j = i;
      let run = '';
      while (j < blocks.length && isPageFigure(blocks[j])) {
        if (j > i) relMap.push({ line: lines, block: j });
        run += figureBlock(blocks[j].attrs || {}, ctx);
        j++;
      }
      chunk = `#pagebreak(weak: true)\n${run}#pagebreak(weak: true)\n\n`;
      bodySinceBreak = false; // the trailing break starts a fresh sheet
      body += chunk;
      lines += (chunk.match(/\n/g) || []).length;
      i = j - 1;
      continue;
    }
    // A heading marked with a declared callout kind (`{.quick-lab}`) is the
    // TITLE of a box, and everything down to the next heading at the same or
    // shallower level is its body. Consumed here, so the heading never reaches
    // the outline, the section counter, or a page break rule.
    if (n.type === 'heading' && ctx.callouts) {
      const cmarks = headingMarks(inlineText(n));
      const ckind = calloutKindOf(cmarks, ctx.callouts, { labelMatch: ctx.labelMatch });
      if (ckind) {
        const clvl = (n.attrs && n.attrs.level) || 1;
        const { end, next } = sectionEnd(blocks, i, clvl);
        for (let k = i + 1; k < next; k++) relMap.push({ line: lines, block: k });
        chunk = calloutBlock(ckind, calloutConfig(ckind, ctx.callouts, cmarks.params), cmarks.title, blocks.slice(i + 1, end), ctx);
        body += chunk;
        lines += (chunk.match(/\n/g) || []).length;
        bodySinceBreak = true;
        i = next - 1;
        continue;
      }
    }
    if (isRunInPair(n, next, ctx)) {
      chunk = runInMerge(n, next, ctx);
      relMap.push({ line: lines, block: i + 1 });
      i++;
    } else if (n.type === 'table' && next && next.type === 'tableCaption') {
      chunk = tableFigure(n, next.attrs, ctx);
      i++;
    } else if (n.type === 'codeBlock' && next && next.type === 'codeCaption') {
      chunk = codeFigure(n, next.attrs, ctx);
      i++;
    } else {
      chunk = block(n, ctx);
      if (n.type === 'heading' && ((n.attrs && n.attrs.level) || 1) === (ctx.headMin || 1)) {
        ctx.blocksSinceChapter = 0;
      } else if (ctx.blocksSinceChapter != null) {
        ctx.blocksSinceChapter += 1;
      }
      if (paraEnabled) {
        if (n.type === 'heading') {
          // A heading whose section policy says paragraphNumbers: false
          // suspends numbering; any other heading at level <= 2 resumes it.
          const pol = sectionPolicy[secLabels.get(n)];
          if (pol && pol.paragraphNumbers === false) paraSuspended = true;
          else if (((n.attrs && n.attrs.level) || 1) <= 2) paraSuspended = false;
        } else if (n.type === 'paragraph' && !paraSuspended && inlineText(n).trim()) {
          paraNum += 1;
          const num = String(paraNum).padStart(paraPad, '0');
          const tag = paraFmt.replace('n', num).replace(/\[/g, '\\[').replace(/\]/g, '\\]');
          chunk = `#strong[${tag}] ` + chunk;
        }
      }
    }
    if (n.type !== 'heading' && chunk.trim()) bodySinceBreak = true;
    body += chunk;
    lines += (chunk.match(/\n/g) || []).length;
  }
  // Body rules — scoped AFTER the title/abstract blocks exactly as the old
  // per-template preambles were (a clearance rule before the ieee title float
  // would restyle the float itself).
  const bodyRules = [];
  // Floated figures need clearance so a figure doesn't butt against the next
  // in-flow block (e.g. a listing landing right under a top-floated figure).
  bodyRules.push(`#set place(clearance: ${r['figure.clearance']})`);
  // table.breakInside: avoid — a table never breaks across pages (it moves to
  // the next page whole). Figures are already unbreakable by default.
  if (r['table.breakInside'] === 'avoid') bodyRules.push('#show table: set block(breakable: false)');
  // Patent views are numbered "FIG. n" on the sheet (37 CFR 1.84(u)) and carry
  // no caption text: an empty caption with an empty separator prints the view
  // number alone. Done with #set rather than a `#show figure.caption: it => …`
  // rule on purpose: the show-rule form needs `context`, and a `#context`
  // inside nested content blocks failed to parse in the bundled compiler
  // ("unclosed delimiter"), taking the whole typeset preview down.
  if (ctx.domains && ctx.domains.fig && ctx.domains.fig.captionNumberOnly) {
    bodyRules.push('#set figure.caption(separator: [])');
    bodyRules.push('#show figure.caption: strong');
  }
  // Builtin kinds keep Typst's NATIVE labels and @refs (real PDF hyperlinks,
  // numbering that survives float placement); only the SUPPLEMENT comes from
  // the registry. Emitted UNCONDITIONALLY from the resolved words so the PDF
  // cannot silently fall back to Typst's own defaults while the editor shows
  // ours - that divergence is the bug this table exists to remove.
  const eqWord = ctx.domains && ctx.domains.eq && ctx.domains.eq.word;
  if (eqWord) bodyRules.push(`#set math.equation(supplement: [${esc(eqWord)}])`);
  const secWord = ctx.domains && ctx.domains.sec && ctx.domains.sec.word;
  if (secWord) bodyRules.push(`#set heading(supplement: [${esc(secWord)}])`);
  // opaque per-backend fragment: fidelity only, never load-bearing. Emitted
  // DOCUMENT-level (with the header rules, before the cover and title slots)
  // — a custom template's show rules must style slot content too: the
  // newsletter's pull-quote lost its rule line on the cover page when the
  // fragment rode bodyRules, which emit after the title block (found live).

  let bib = '';
  let bibtex = null;
  if (refs && refs.length && r['cite.include'] !== 'never') {
    bibtex = cslToBibtex(refs);
    const style = citationStyle === 'author-year' ? 'apa' : r['cite.style'];
    bib = `\n#bibliography("/refs.bib", style: "${style}")\n`;
  }

  // ONE assembly: rules, cover slot, title block, abstract/keywords, TOC,
  // body rules, body, bibliography, colophon slot. `body` stays CONTIGUOUS
  // (landmine 1), and the line map is computed from the KNOWN header length —
  // no indexOf, no failure mode.
  const hasMainDivision = Object.values(sectionPolicy).some((pol) => pol.startsDivision === 'main');
  // Margin notes ride the VENDORED marginalia package: the import resolves
  // against the shadowed /marginalia.typ (compile paths) or is inlined by the
  // .typ download. The #show: setup wrap re-derives the page margins as
  // far + width + sep and owns note collision/page-break behaviour.
  const marginaliaHeader = hasMarginNotes
    ? `#import "/marginalia.typ": note as __mnote, setup as __mnsetup, wideblock as __mnwide\n#show: __mnsetup.with(${ctx.marginNotes.setup})\n`
    : '';
  // With the note column active, the text column is asymmetric — a title page
  // centered in it sits visibly off the PAGE centre (found live on book).
  // marginalia's wideblock spans text + margin column, so front-matter blocks
  // center on the page again; body content keeps the note column.
  // Typst forbids #pagebreak inside containers, so a breakAfter tail must
  // stay OUTSIDE the wideblock (caught by `check` live, not by review).
  const wide = (block2) => {
    if (!hasMarginNotes || !block2) return block2;
    // Content that opens its OWN sheet cannot be wrapped: Typst forbids a page
    // configuration inside a container, and marginalia's wideblock measures its
    // body ("page configuration is not allowed inside of containers").
    if (/#page\(|__bleedsheet/.test(block2)) return block2;
    const m = /((?:#pagebreak\([^)]*\)\n)+)$/.exec(block2);
    const inner = m ? block2.slice(0, m.index) : block2;
    const tail = m ? m[1] : '';
    return inner.trim() ? `#__mnwide[\n${inner}]\n${tail}` : block2;
  };
  const toc = !r['toc.enabled'] ? ''
    : (r['toc.style'] === 'cards' || r['toc.style'] === 'textbook')
      // A contents page is a SPREAD, not a column: confined to the text block it
      // left the whole margin rail blank down one side of the page.
      ? wide(cardsToc(blocks, ctx, r, secLabels))
      : `#outline(title: [${esc(r['toc.title'])}], depth: ${r['toc.depth']})\n#pagebreak(weak: true)\n`;
  const absSrc = extracted.has('abstract') ? walk(extracted.get('abstract'), ctx).trim() : null;
  const bandSets = [bandHookSet(r, ctx, extracted, 'header'), bandHookSet(r, ctx, extracted, 'footer')]
    .filter(Boolean);
  // Front matter that owns its own pages: an unnumbered, head-free cover and
  // title page, with the furniture (and the page count) restored for the body.
  const docTitle = effMeta.title ? String(effMeta.title) : '';
  const coverStr = wide(renderCover(r, effMeta, ctx, extracted));
  const titleStr = wide(renderTitleBlock(r, effMeta, ctx, extracted));
  const titleOwnsPage = !!BREAK_TYPST[r['titleBlock.breakAfter']] && !!titleStr.trim();
  const suppressFront = !!coverStr.trim() || titleOwnsPage;
  const hookCover = renderCoverHookPage(ctx, extracted, 'frontcover-image');
  const initialScheme = hasMainDivision && r['page.numbering.front'] !== 'none'
    ? r['page.numbering.front'] : r['page.numbering.main'];
  const restore = (suppressFront || hookCover)
    ? frontRestoreTypst(r, { title: docTitle, initialScheme, bandSets }) : '';
  // Page-edge helpers go in FIRST: the cover slot is the earliest thing that
  // can bleed, and a slot referring to __bleedsheet before the #let exists
  // fails the whole typeset with "unknown variable".
  const bleedUsers = [r['slot.cover.typst'], r['slot.backcover.typst'], r['fragment.typst.preamble']];
  // Ahead of EVERYTHING, including the rules block: an opener band is a heading
  // show rule, so the #let has to exist before the rules that call it.
  const bleedHeader = (hasBleed || r['headings.openerStyle'] === 'band'
    || bleedUsers.some((s) => typeof s === 'string' && s.includes('__bleed')))
    ? BLEED_HELPERS : '';
  const header = bleedHeader
    + renderRules(r, { hasMainDivision, title: docTitle, bandSets, suppressFront }).join('\n') + '\n'
    + (r['fragment.typst.preamble'] ? r['fragment.typst.preamble'] + '\n' : '')
    + hookCover
    + marginaliaHeader
    + coverStr
    + (titleOwnsPage ? '' : restore)
    + titleStr
    + (titleOwnsPage ? restore : '')
    + renderDocBlocks(r, ctx, extracted, 'after-title', wide)
    + renderAbstractKeywords(r, effMeta, absSrc)
    + renderDocBlocks(r, ctx, extracted, 'front', wide)
    + toc
    + (bodyRules.length ? bodyRules.join('\n') + '\n' : '');
  const source = header + body + bib + renderDocBlocks(r, ctx, extracted, 'back', wide) + renderColophon(r)
    + renderCoverHookPage(ctx, extracted, 'backcover-image')
    + renderBackcover(r, effMeta, ctx, extracted);
  let map;
  if (withMap && body) {
    const headerLines = (header.match(/\n/g) || []).length;
    map = relMap.map((e) => ({ line: e.line + headerLines, block: origIdx[e.block] ?? e.block }));
  }
  return { source, bibtex, map, warnings: ctx.warnings, problems };
}
