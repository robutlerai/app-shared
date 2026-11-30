/**
 * LaTeX export — a PM-JSON walker. Tractable because the schema is
 * deliberately constrained (GFM + rich extras + academic nodes): every node
 * maps 1:1 to standard LaTeX. Math passes through natively (it IS LaTeX).
 *
 * Since 2026-08-16 the preamble is driven by the SAME resolved vocabulary as
 * the Typst renderer (document-format-schema.md): documentclass, geometry,
 * engine-conditional font setup, heading numbering scheme, title block,
 * abstract/keywords, section-policy sheet breaks, [0001] paragraph numbers
 * and shallowest-heading rebasing (divergence #6 closed). The seven templates
 * therefore produce seven DIFFERENT .tex files — before this, all seven were
 * byte-identical, which was the bug.
 */
import { resolveFormat, shouldEmit, sectionPolicyView, numberingView, declaredBlocks, extractFrontMatter, paraTexts, BUILTIN_BLOCKS, headingMarks, calloutView, calloutKindOf, calloutConfig, sectionEnd } from './schema.js';
import { TEMPLATES, sectionLabels, countDomainAnchors, BUILTIN_KINDS, listStart } from './typst.js';

const ESC = {
  '\\': '\\textbackslash{}', '&': '\\&', '%': '\\%', '$': '\\$', '#': '\\#',
  '_': '\\_', '{': '\\{', '}': '\\}', '~': '\\textasciitilde{}', '^': '\\textasciicircum{}',
};
const esc = (s) => String(s || '').replace(/[\\&%$#_{}~^]/g, (c) => ESC[c]);

// \href's URL argument is NOT verbatim: %, # and & are still active, and a raw
// backslash runs away the group. Escape exactly those — over-escaping (e.g. ~)
// would corrupt working URLs.
const urlEsc = (s) => String(s || '').replace(/\\/g, '\\\\').replace(/([%#&])/g, '\\$1');

function marksWrap(text, marks) {
  let out = text;
  for (const m of marks || []) {
    switch (m.type) {
      case 'bold': out = `\\textbf{${out}}`; break;
      case 'italic': out = `\\emph{${out}}`; break;
      case 'underline': out = `\\underline{${out}}`; break;
      case 'strike': out = `\\sout{${out}}`; break;
      case 'code': out = `\\texttt{${out}}`; break;
      case 'highlight': out = `\\hl{${out}}`; break;
      case 'link': out = `\\href{${urlEsc((m.attrs && m.attrs.href) || '')}}{${out}}`; break;
      case 'textStyle': if (m.attrs && m.attrs.color) out = `\\textcolor[HTML]{${m.attrs.color.replace('#', '')}}{${out}}`; break;
      default: break;
    }
  }
  return out;
}

function inline(content, ctx) {
  let out = '';
  for (const n of content || []) {
    if (n.type === 'text') out += marksWrap(esc(n.text), n.marks);
    else if (n.type === 'hardBreak') out += ' \\\\\n';
    else if (n.type === 'inlineMath') out += `$${(n.attrs && n.attrs.latex) || ''}$`;
    else if (n.type === 'footnoteRef') {
      const def = ctx && ctx.footnotes && ctx.footnotes.get(n.attrs && n.attrs.id);
      out += `\\footnote{${def ? inline(def, ctx) : ''}}`;
    }
    else if (n.type === 'crossRef') {
      const target = (n.attrs && n.attrs.target) || '';
      const dkind = target.split(':')[0];
      if (ctx && ctx.domains && ctx.domains[dkind] && !BUILTIN_KINDS.has(dkind)) {
        // registry kind: no \label exists — resolve to literal text, exactly
        // as the Typst walker does ("claim 1", never a dangling \ref → ??)
        const hit = ctx.domainMap && ctx.domainMap[target];
        if (hit) {
          const word = ctx.domains[dkind].word;
          out += esc(word ? `${word} ${hit.n}` : String(hit.n));
        } else out += esc('@' + target);
      } else out += `\\ref{${target}}`;
    }
    else if (n.type === 'citation') {
      const keys = ((n.attrs && n.attrs.keys) || []).map((k) => k.key).join(',');
      const loc = ((n.attrs && n.attrs.keys) || []).find((k) => k.locator);
      out += loc ? `\\cite[${esc(loc.locator)}]{${keys}}` : `\\cite{${keys}}`;
    }
  }
  return out;
}


/** #rrggbb → the HTML colour model xcolor takes, or ''. */
const hex6 = (v) => (typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v) ? v.slice(1).toUpperCase() : '');

/**
 * A callout box: a framed minipage. No extra package beyond xcolor (already
 * in the preamble) — tcolorbox would be prettier and is not worth a dependency
 * an author's TeX installation may not have. A minipage cannot break across
 * pages, which matches breakInside: avoid and is the common intent for a box.
 */
function calloutLatex(cfg, titleText, bodyNodes, ctx) {
  const inner = walk(bodyNodes, { ...ctx, inCallout: true }).trim();
  const fill = hex6(cfg.fill);
  const line = hex6(cfg.stroke) || hex6(cfg.accent);
  const accent = hex6(cfg.accent);
  const shown = cfg.titleCase === 'upper' ? esc(titleText).toUpperCase() : esc(titleText);
  const label = cfg.label ? esc(String(cfg.label)) : '';
  const lead = label && cfg.numbered ? label + ' ' : (label && !titleText ? label : '');
  const head = (lead || shown)
    ? `{\\bfseries${accent ? `\\color[HTML]{${accent}}` : ''} ${lead}${shown}}\\par\\medskip\n`
    : '';
  const box = `\\begin{minipage}{0.94\\linewidth}\n${head}${inner}\n\\end{minipage}`;
  const framed = fill && line ? `\\fcolorbox[HTML]{${line}}{${fill}}{${box}}`
    : fill ? `\\colorbox[HTML]{${fill}}{${box}}`
      : line ? `\\fcolorbox[HTML]{${line}}{FFFFFF}{${box}}`
        : `\\fbox{${box}}`;
  if (cfg.place === 'margin') return `\\marginpar{\\footnotesize ${head}${inner}}\n\n`;
  return `\\begin{center}\\setlength{\\fboxsep}{8pt}%\n${framed}\n\\end{center}\n\n`;
}

const SEC = ['section', 'subsection', 'subsubsection', 'paragraph', 'subparagraph', 'subparagraph'];

/** enumerate's counter at each nesting level; LaTeX stops at four. */
const ENUM_COUNTERS = ['enumi', 'enumii', 'enumiii', 'enumiv'];

function block(n, ctx) {
  switch (n.type) {
    case 'paragraph': {
      let t = inline(n.content, ctx);
      if (ctx && ctx.domains && ctx.domainMap) {
        // literal {#kind:label} anchors are addressing, not prose — mirror the
        // Typst walker: strip them, prefix the member's block number ("n. ")
        // or drop it in-situ per numberAt. esc() renders the anchor as
        // \{\#kind:label\} here.
        let prefix = '';
        t = t.replace(/([ \t]*)\\\{\\#([a-z][a-z0-9-]*):([A-Za-z0-9_-]+)\\\}([ \t]*)/g, (full, ws, kind, label, ws2) => {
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
      // headings.rebase: shallowest — normalize on the shallowest heading in
      // the doc, exactly as the Typst walker does (typst.js). Before
      // 2026-08-16 LaTeX used absolute levels while Typst rebased, so an
      // H2-rooted document was a top-level section in one backend and a
      // \subsection in the other, silently.
      const raw = (n.attrs && n.attrs.level) || 1;
      const lvl = ctx && ctx.rebase === 'shallowest'
        ? Math.max(1, Math.min(raw - (ctx.headMin || 1) + 1, 6))
        : Math.min(raw, 6);
      // {#sec:label} anchors and the {-} / {.unlisted} switches
      const marks = headingMarks(inline(n.content, ctx));
      const txt = marks.title;
      let label = '';
      if (marks.label) label = `\\label{sec:${marks.label}}`;
      else if (ctx && ctx.secLabels && ctx.secLabels.has(n)) label = `\\label{sec:${ctx.secLabels.get(n)}}`;
      // starred form takes no number; unless it is also {.unlisted} it still
      // belongs in the table of contents, which \section* alone would drop
      if (marks.unnumbered) {
        const toc = marks.unlisted ? '' : `\\addcontentsline{toc}{${SEC[lvl - 1]}}{${txt}}`;
        return `\\${SEC[lvl - 1]}*{${txt}}${toc}${label}\n\n`;
      }
      // numbered but unlisted: LaTeX has no primitive for it, so step the
      // counter by hand and typeset the starred form (which skips the TOC)
      if (marks.unlisted) {
        const c = SEC[lvl - 1];
        return `\\stepcounter{${c}}\\${c}*{\\the${c}\\quad ${txt}}${label}\n\n`;
      }
      return `\\${SEC[lvl - 1]}{${txt}}${label}\n\n`;
    }
    case 'blockquote': return `\\begin{quote}\n${walk(n.content, ctx)}\\end{quote}\n\n`;
    case 'bulletList': return `\\begin{itemize}\n${listItems(n.content, ctx)}\\end{itemize}\n\n`;
    case 'orderedList': {
      // A list numbered from past 1 sets its level's counter to start-1, so
      // the first \item steps it to `start` (plain LaTeX, no enumitem in the
      // preamble). Depth counts ORDERED lists only, as LaTeX's own
      // \@enumdepth does: an itemize between two enumerates does not deepen
      // it. Start 1 or absent emits nothing extra. Same omission as the Typst
      // walker, found 2026-09-29 on an 83(b) exhibit split into two lists.
      const depth = ((ctx && ctx.enumDepth) || 0) + 1;
      const start = listStart(n);
      const ctr = ENUM_COUNTERS[depth - 1];
      const set = start !== 1 && ctr ? `  \\setcounter{${ctr}}{${start - 1}}\n` : '';
      return `\\begin{enumerate}\n${set}${listItems(n.content, { ...ctx, enumDepth: depth })}\\end{enumerate}\n\n`;
    }
    case 'taskList': return `\\begin{itemize}\n${(n.content || []).map((li) => `  \\item[${li.attrs && li.attrs.checked ? '$\\boxtimes$' : '$\\square$'}] ${walk(li.content, ctx).trim()}\n`).join('')}\\end{itemize}\n\n`;
    case 'codeBlock': {
      const lang = (n.attrs && n.attrs.language) || '';
      const code = (n.content || []).map((c) => c.text || '').join('');
      return `\\begin{verbatim}${lang ? ` % ${lang}` : ''}\n${code}\n\\end{verbatim}\n\n`;
    }
    case 'horizontalRule': return '\\noindent\\hrulefill\n\n';
    case 'blockMath': {
      const a = n.attrs || {};
      return a.label
        ? `\\begin{equation}\\label{eq:${a.label}}\n${a.latex || ''}\n\\end{equation}\n\n`
        : `\\[\n${a.latex || ''}\n\\]\n\n`;
    }
    case 'image': return `\\begin{center}\\includegraphics[width=0.8\\linewidth]{${(n.attrs && n.attrs.src) || ''}}\\end{center}\n\n`;
    case 'docFigure': {
      const a = n.attrs || {};
      // margin figure: \marginpar carries an unnumbered miniature (LaTeX has
      // no floating captioned margin figure without extra packages); wide
      // spans both columns via the starred float
      if (a.placement === 'margin') {
        return `\\marginpar{\\centering\\includegraphics[width=\\linewidth]{${a.src || ''}}${a.caption ? `\\\\ {\\footnotesize ${esc(a.caption)}}` : ''}}\n\n`;
      }
      // 'page' → LaTeX float pages: multiple [p] figures group automatically
      const place = a.placement === 'top' ? '[t]' : a.placement === 'bottom' ? '[b]'
        : a.placement === 'page' ? '[p]' : a.placement === 'here' ? '[h]' : '[tbp]';
      const env = a.span === 'all' ? 'figure*' : 'figure';
      const wm = /^(\d+(?:\.\d+)?)%$/.exec(a.width || '');
      const width = wm ? `${(parseFloat(wm[1]) / 100).toFixed(2)}\\linewidth`
        : (/^\d+(\.\d+)?(cm|mm|in|pt)$/.test(a.width || '') ? a.width : '0.9\\linewidth');
      return `\\begin{${env}}${place}\n  \\centering\n  \\includegraphics[width=${width}]{${a.src || ''}}\n  \\caption{${esc(a.caption || '')}}\n  \\label{fig:${a.label || ''}}\n\\end{${env}}\n\n`;
    }
    case 'table': return `\\begin{center}${tabular(n, ctx)}\\end{center}\n\n`;
    case 'marginNote': {
      // \marginpar is core LaTeX and handles stacking/collision natively.
      // Images inside are unnumbered (no figure environment in a margin).
      const parts = [];
      for (const c of n.content || []) {
        if (c.type === 'image' || c.type === 'docFigure') {
          parts.push(`\\includegraphics[width=\\linewidth]{${(c.attrs && c.attrs.src) || ''}}`);
        } else if (c.type === 'paragraph') {
          const t = inline(c.content, ctx);
          if (t.trim()) parts.push(t);
        }
      }
      return parts.length ? `\\marginpar{\\footnotesize ${parts.join('\\par ')}}\n\n` : '';
    }
    case 'tableCaption': return ''; // orphan caption — walk() pairs the real ones
    case 'footnoteDef': return ''; // inlined at the ref via ctx.footnotes
    default:
      return n.content ? walk(n.content, ctx) : '';
  }
}

function tabular(n, ctx) {
  const rows = n.content || [];
  const ncols = Math.max(...rows.map((r) => (r.content || []).length), 1);
  const body = rows.map((row, ri) => {
    const cells = (row.content || []).map((cell) => walk(cell.content, ctx).trim().replace(/\n+/g, ' '));
    const line = '  ' + cells.join(' & ') + ' \\\\';
    const isHeader = (row.content || [])[0] && row.content[0].type === 'tableHeader';
    return line + (isHeader && ri === 0 ? '\n  \\hline' : '');
  }).join('\n');
  return `\\begin{tabular}{${'l'.repeat(ncols)}}\n  \\hline\n${body}\n  \\hline\n\\end{tabular}`;
}

const listItems = (items, ctx) => (items || []).map((li) => `  \\item ${walk(li.content, ctx).trim()}\n`).join('');
/** Walk with lookahead: tableCaption after a table → \begin{table} with
 * \caption + \label (the numbered-table convention). */
const walk = (content, ctx) => {
  const arr = content || [];
  let out = '';
  for (let i = 0; i < arr.length; i++) {
    const n = arr[i];
    const next = arr[i + 1];
    if (n.type === 'table' && next && next.type === 'tableCaption') {
      const a = next.attrs || {};
      const place = a.placement === 'top' ? '[t]' : a.placement === 'bottom' ? '[b]'
        : a.placement === 'page' ? '[p]' : '[tbp]';
      const env = a.span === 'all' ? 'table*' : 'table';
      out += `\\begin{${env}}${place}\n  \\centering\n  ${tabular(n, ctx).replace(/\n/g, '\n  ')}\n  \\caption{${esc(a.caption || '')}}${a.label ? `\\label{tbl:${a.label}}` : ''}\n\\end{${env}}\n\n`;
      i++;
      continue;
    }
    out += block(n, ctx);
  }
  return out;
};

/** References → thebibliography (numeric) — author-year users get natbib-ready \cite keys anyway. */
function bibliography(refs, citeOrder) {
  if (!refs || !refs.length || !citeOrder || !citeOrder.length) return '';
  const used = citeOrder.map((id) => refs.find((r) => r.id === id)).filter(Boolean);
  if (!used.length) return '';
  const items = used.map((r) => {
    const authors = (r.author || []).map((a) => `${a.given ? a.given[0] + '. ' : ''}${a.family}`).join(', ');
    const year = (r.issued && r.issued['date-parts'] && r.issued['date-parts'][0][0]) || '';
    const bits = [authors, `\\emph{${esc(r.title || '')}}`, esc(r['container-title'] || ''), year, r.page ? 'pp. ' + esc(r.page) : '']
      .filter(Boolean).join(', ');
    return `\\bibitem{${r.id}} ${bits}.`;
  }).join('\n');
  return `\n\\begin{thebibliography}{${used.length}}\n${items}\n\\end{thebibliography}\n`;
}

/** The dotted keys this renderer actually reads — diffed by `check` against
 *  the resolved key set so a silently-dropped field is reported, not implied
 *  (there is no LaTeX toolchain in the repo to discover it by compiling).
 *  Known day-one honesty note: cite.style is NOT honoured here (the
 *  bibliography is a fixed hand-written formatter and the .tex ships as one
 *  file with no .bib), and per-element style.* beyond body size/leading and
 *  firstLineIndent is not lowered yet. */
export const CONSUMES = new Set([
  'page.size', 'page.margin.left', 'page.margin.right', 'page.margin.top', 'page.margin.bottom',
  'page.margin.inner', 'page.margin.outer',
  'page.sides', 'page.columns', 'page.numbering.main',
  'style.body.size', 'style.body.leading', 'style.body.firstLineIndent', 'style.body.align',
  'headings.numbering', 'headings.rebase',
  'titleBlock.layout', 'titleBlock.showAuthor', 'titleBlock.authorJoiner', 'titleBlock.breakAfter',
  'abstract.layout', 'abstract.label', 'abstract.separator', 'abstract.breakAfter',
  'keywords.layout', 'keywords.label', 'keywords.separator', 'keywords.joiner',
  'section.*.break', 'section.*.paragraphNumbers',
  'paraNumbers.enabled', 'paraNumbers.format', 'paraNumbers.pad',
  'latex.engine', 'latex.documentClass',
  'fragment.latex.preamble', 'fragment.latex.packages',
]);

const GEOMETRY_PAPER = { a3: 'a3paper', a4: 'a4paper', a5: 'a5paper', a6: 'a6paper', b5: 'b5paper', 'us-letter': 'letterpaper', 'us-legal': 'legalpaper', 'us-tabloid': 'ledgerpaper', 'us-executive': 'executivepaper' };
const LATEX_SCHEME = { arabic: 'arabic', 'lower-alpha': 'alph', 'upper-alpha': 'Alph', 'lower-roman': 'roman', 'upper-roman': 'Roman' };

const inlineTextOf = (node) => {
  let s = '';
  const v = (n) => { if (!n) return; if (n.type === 'text' && n.text) s += n.text; (n.content || []).forEach(v); };
  ((node && node.content) || []).forEach(v);
  return s.trim();
};

/**
 * Document → standalone .tex, preamble driven by the resolved vocabulary.
 * Signature unchanged: `meta` = parsed frontmatter (carries `template`);
 * `citeOrder` orders the bibliography.
 */
export function exportLatex(pmJson, meta, citeOrder, refs) {
  const { resolved: r } = resolveFormat({ fm: meta || {}, templates: TEMPLATES });
  const footnotes = new Map();
  const visit = (n) => {
    if (n.type === 'footnoteDef' && n.attrs && n.attrs.id) footnotes.set(n.attrs.id, n.content || []);
    (n.content || []).forEach(visit);
  };
  // front matter typed as MARKDOWN SECTIONS — the shared schema pass
  const fmx = extractFrontMatter((pmJson && pmJson.content) || [], meta, r);
  const blocks = fmx.blocks;
  const extracted = fmx.extracted;
  const declared = declaredBlocks(r);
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
  blocks.forEach(visit);
  for (const nodes2 of extracted.values()) nodes2.forEach(visit); // footnotes inside front matter

  // shallowest-heading rebase context, mirroring the Typst walker
  let headMin = 0;
  const scan = (n) => {
    if (n.type === 'heading' && n.attrs && n.attrs.level) headMin = headMin ? Math.min(headMin, n.attrs.level) : n.attrs.level;
    (n.content || []).forEach(scan);
  };
  blocks.forEach(scan);
  const ctx = {
    footnotes,
    rebase: r['headings.rebase'],
    headMin: headMin || 1,
    secLabels: sectionLabels(pmJson),
    domains: numberingView(r),
    callouts: calloutView(r),
    labelMatch: r['blocks.labelMatch'] !== false,
  };
  ctx.domainMap = countDomainAnchors(pmJson, ctx.domains);

  // top-level pass: section-policy sheet breaks + [0001] paragraph numbers,
  // the same two behaviours the Typst top-level loop owns
  const policy = sectionPolicyView(r);
  const paraEnabled = !!r['paraNumbers.enabled'];
  const paraFmt = r['paraNumbers.format'] || '[n]';
  const paraPad = r['paraNumbers.pad'] || 4;
  let paraNum = 0;
  let paraSuspended = false;
  let body = '';
  for (let i = 0; i < blocks.length; i++) {
    const n = blocks[i];
    const next = blocks[i + 1];
    if (n.type === 'heading') {
      const pol = policy[ctx.secLabels.get(n)];
      if (pol && (pol.break === 'page' || pol.break === 'page-weak' || pol.break === 'odd-page') && i > 0) {
        body += pol.break === 'odd-page' ? '\\cleardoublepage\n' : '\\clearpage\n';
      }
      if (paraEnabled) {
        if (pol && pol.paragraphNumbers === false) paraSuspended = true;
        else if (((n.attrs && n.attrs.level) || 1) <= 2) paraSuspended = false;
      }
    }
    // a heading marked with a declared callout kind takes its whole section
    if (n.type === 'heading' && ctx.callouts) {
      const cmarks = headingMarks(inlineTextOf(n));
      const ckind = calloutKindOf(cmarks, ctx.callouts, { labelMatch: ctx.labelMatch });
      if (ckind) {
        const clvl = (n.attrs && n.attrs.level) || 1;
        const { end, next } = sectionEnd(blocks, i, clvl);
        body += calloutLatex(calloutConfig(ckind, ctx.callouts, cmarks.params), cmarks.title, blocks.slice(i + 1, end), ctx);
        i = next - 1;
        continue;
      }
    }
    if (n.type === 'table' && next && next.type === 'tableCaption') {
      body += walk([n, next], ctx);
      i++;
      continue;
    }
    let chunk = block(n, ctx);
    if (paraEnabled && n.type === 'paragraph' && !paraSuspended && chunk.trim() && inlineTextOf(n) !== '\\pagebreak') {
      paraNum += 1;
      const tag = paraFmt.replace('n', String(paraNum).padStart(paraPad, '0'));
      chunk = `\\textbf{${esc(tag)}} ` + chunk;
    }
    if (n.type === 'paragraph' && inlineTextOf(n) === '\\pagebreak') chunk = '\\clearpage\n\n';
    body += chunk;
  }

  // ── preamble, from the vocabulary ────────────────────────────────────────
  const sizePt = /^(\d+(?:\.\d+)?)pt$/.exec(r['style.body.size']);
  const classPt = sizePt ? Math.min(12, Math.max(10, Math.round(parseFloat(sizePt[1])))) : 11;
  const classOpts = [`${classPt}pt`];
  if (r['page.columns'] > 1) classOpts.push('twocolumn');
  if (r['page.sides'] === 'two') classOpts.push('twoside');
  const mirrored = r['page.margin.inner'] !== 'none' || r['page.margin.outer'] !== 'none';
  const geo = [
    GEOMETRY_PAPER[r['page.size']] || 'a4paper',
    // two-sided templates declare inner/outer — geometry's own mirrored pair
    ...(mirrored
      ? [`inner=${r['page.margin.inner']}`, `outer=${r['page.margin.outer']}`]
      : [`left=${r['page.margin.left']}`, `right=${r['page.margin.right']}`]),
    `top=${r['page.margin.top']}`, `bottom=${r['page.margin.bottom']}`,
  ];
  const engine = r['latex.engine'];
  const fontSetup = engine === 'pdflatex'
    ? '\\usepackage[utf8]{inputenc}\n\\usepackage[T1]{fontenc}'
    : `\\usepackage{fontspec} % ${engine}\n\\setmainfont{${(Array.isArray(r['style.body.font']) ? r['style.body.font'][0] : r['style.body.font']) || 'Libertinus Serif'}}`;
  const pre = [
    `\\documentclass[${classOpts.join(', ')}]{${r['latex.documentClass']}}`,
    fontSetup,
    `\\usepackage[${geo.join(', ')}]{geometry}`,
    '\\usepackage{graphicx}',
    '\\usepackage{hyperref}',
    '\\usepackage{xcolor}',
    '\\usepackage{soul} % \\hl',
    '\\usepackage[normalem]{ulem} % \\sout (soul does not define it; normalem keeps \\emph italic)',
    '\\usepackage{amsmath, amssymb}',
  ];
  for (const p of r['fragment.latex.packages'] || []) pre.push(`\\usepackage{${p}}`);
  // heading numbering scheme (headings.numbering; [] = unnumbered)
  const schemes = (r['headings.numbering'] || []).map((s) => LATEX_SCHEME[s]).filter(Boolean);
  if (!schemes.length) pre.push('\\setcounter{secnumdepth}{0}');
  else {
    const counters = ['section', 'subsection', 'subsubsection'];
    counters.forEach((c, idx) => {
      const scheme = schemes[Math.min(idx, schemes.length - 1)];
      if (scheme !== 'arabic') {
        const parent = idx === 0 ? '' : `\\the${counters[idx - 1]}${r['headings.numberSeparator'] || '.'}`;
        pre.push(`\\renewcommand{\\the${c}}{${parent}\\${scheme}{${c}}}`);
      }
    });
  }
  // Per-chapter counters ("Figure 1-2"). \counterwithin does the reset AND
  // the prefix, but its default separator is a dot, so \thefigure is rebuilt
  // to carry numbering.<kind>.scopeSeparator (a dash by convention: "1.2"
  // would read as a reference to section 1.2).
  if (schemes.length) {
    const SCOPED = { fig: 'figure', tbl: 'table', lst: 'lstlisting', eq: 'equation' };
    const LVL = ['section', 'subsection'];
    const domains = numberingView(r);
    for (const [kind, counter] of Object.entries(SCOPED)) {
      const d = domains[kind] || {};
      const scope = d.scope || 'document';
      if (scope === 'document') continue;
      if (kind === 'lst') continue; // listings are typeset as verbatim, uncounted
      const parent = LVL[scope === 'section' ? 1 : 0];
      const sep = d.scopeSeparator != null ? String(d.scopeSeparator) : '-';
      const own = schemes[Math.min(scope === 'section' ? 2 : 1, schemes.length) - 1] || 'arabic';
      pre.push(`\\counterwithin{${counter}}{${parent}}`);
      pre.push(`\\renewcommand{\\the${counter}}{\\the${parent}${sep}\\${own}{${counter}}}`);
    }
  }
  if (shouldEmit('latex', 'style.body.leading', r)) {
    // LaTeX's \baselineskip is 1.2 × size; \linespread is the ratio to that.
    pre.push(`\\linespread{${(r['style.body.leading'] / 1.2).toFixed(3)}}`);
  }
  if (shouldEmit('latex', 'style.body.firstLineIndent', r)) {
    const fli = r['style.body.firstLineIndent'];
    if (!/^0(pt)?$/.test(String(fli))) pre.push(`\\setlength{\\parindent}{${fli}}`);
  }
  if (r['page.numbering.main'] === 'none') pre.push('\\pagestyle{empty}');
  if (r['fragment.latex.preamble']) pre.push(r['fragment.latex.preamble']);

  // ── title block + abstract, from the vocabulary ──────────────────────────
  const joiner = r['titleBlock.authorJoiner'] || ', ';
  const authorRaw = effMeta.author != null
    ? (Array.isArray(effMeta.author) ? effMeta.author.map(String).join(joiner) : String(effMeta.author)) : '';
  const showAuthor = r['titleBlock.showAuthor'] && authorRaw;
  const titleRaw = effMeta.title ? String(effMeta.title) : '';
  let front = '';
  let declarations = '';
  if (titleRaw && r['titleBlock.layout'] !== 'none') {
    if (r['titleBlock.layout'] === 'flush-left') {
      front += `{\\noindent\\LARGE\\bfseries ${esc(titleRaw)}\\par}\n${showAuthor ? `\\medskip\\noindent ${esc(authorRaw)}\\par\n` : ''}\\bigskip\n\n`;
    } else {
      declarations = `\\title{${esc(titleRaw)}}\n${showAuthor ? `\\author{${esc(authorRaw)}}\n` : '\\author{}\n\\date{}\n'}`;
      front += '\\maketitle\n\n';
    }
    if (r['titleBlock.breakAfter'] !== 'none') front += '\\clearpage\n\n';
  }
  // abstract block → rich LaTeX; settings field stays the plain-text fallback
  const absBlock = extracted.has('abstract') ? walk(extracted.get('abstract'), ctx).trim() : '';
  const abs = absBlock || (effMeta.abstract ? esc(String(effMeta.abstract)) : '');
  const kw = effMeta.keywords
    ? (Array.isArray(effMeta.keywords) ? effMeta.keywords.map(String).join(r['keywords.joiner'] || ', ') : String(effMeta.keywords)) : '';
  const aLayout = r['abstract.layout'];
  if (abs && aLayout === 'centered-heading') {
    front += `\\begin{center}\\textbf{${esc(r['abstract.label'])}}\\end{center}\n${abs}\n\n`;
  } else if (abs && aLayout === 'run-in') {
    front += `\\noindent\\textbf{\\textit{${esc(r['abstract.label'])}}${esc(r['abstract.separator'])}${abs}}\n\n`;
  } else if (abs && aLayout !== 'none') {
    front += `\\begin{abstract}\n${abs}\n\\end{abstract}\n\n`;
  }
  if (abs && r['abstract.breakAfter'] !== 'none') front += '\\clearpage\n\n';
  if (kw && r['keywords.layout'] !== 'none') {
    front += `\\noindent\\textbf{${esc(r['keywords.label'])}}${esc(r['keywords.separator'])}${esc(kw)}\n\n`;
  }
  // template-declared content blocks (dedication, epigraph, inventors):
  // never a printed label; sink → fraction of \textheight when authored in %
  const blockTex = (b) => {
    const nodes = extracted.get(b.name);
    if (!nodes || !nodes.length) return '';
    let inner = walk(nodes, ctx).trim();
    if (!inner) return '';
    if (b.style === 'italic') inner = `{\\itshape ${inner}\\par}`;
    if (b.align === 'center') inner = `\\begin{center}\n${inner}\n\\end{center}`;
    else if (b.align === 'right') inner = `\\begin{flushright}\n${inner}\n\\end{flushright}`;
    let sink = '';
    const pm = /^(\d+(?:\.\d+)?)%$/.exec(b.sink || '');
    if (pm) sink = `\\vspace*{${(parseFloat(pm[1]) / 100).toFixed(2)}\\textheight}\n`;
    else if (b.sink && !/^0(pt)?$/.test(b.sink)) sink = `\\vspace*{${b.sink}}\n`;
    return b.page ? `\\clearpage\n${sink}${inner}\n\\clearpage\n\n` : `${sink}${inner}\n\n`;
  };
  let backBlocks = '';
  {
    let afterTitle = '';
    let frontBlocks = '';
    for (const b of declared) {
      if (BUILTIN_BLOCKS.includes(b.name)) continue; // title/abstract machinery owns these
      if (b.place === 'slot') continue; // consumed by slot impls / image hooks, never body flow
      if (b.place === 'after-title') afterTitle += blockTex(b);
      else if (b.place === 'back') backBlocks += blockTex(b);
      else frontBlocks += blockTex(b);
    }
    // after-title rides directly behind the title block, before the abstract
    if (afterTitle) {
      const at = front.indexOf('\\maketitle\n\n');
      if (at >= 0) front = front.slice(0, at + '\\maketitle\n\n'.length) + afterTitle + front.slice(at + '\\maketitle\n\n'.length);
      else front = afterTitle + front;
    }
    front += frontBlocks;
  }

  return `${pre.join('\n')}
${declarations}
\\begin{document}
${front}${body}${bibliography(refs, citeOrder)}${backBlocks}
\\end{document}
`;
}
