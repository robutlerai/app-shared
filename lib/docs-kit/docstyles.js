/**
 * Document styles — format config defined in the MD YAML frontmatter as FLAT
 * DOTTED KEYS (document-format-schema.md):
 *
 *   ---
 *   title: …
 *   template: patent
 *   style.body.font: [Lora, serif]
 *   style.body.size: 12.5pt
 *   style.heading1.color: "#111111"
 *   references: [ …CSL-JSON… ]
 *   ---
 *
 * The frontmatter TEXT in `kit.meta('frontmatter')` is the file truth; this
 * module parses it (js-yaml), renders the RESOLVED style table as one
 * generated scoped stylesheet (the same css lowering the HTML export uses —
 * divergence #3's fix), and the panel writes single dotted keys back.
 * Comments are lost on any UI edit — stated in the authoring guide.
 *
 * WRITE-PATH INVARIANTS (the data-loss machine this file used to be):
 *   - parseFrontmatter never silently swallows a YAML error into {} — the
 *     error is returned via parseFrontmatterInfo, and updateFrontmatter
 *     REFUSES to write over an unparsed base (a merge whose base is {} is a
 *     delete of everything).
 *   - null is a PATCH VERB (delete this key), never a file value: the final
 *     sweep drops every null in `next`, wherever it came from, so the dump
 *     can never emit one.
 */
import { GOOGLE_FONTS, ensureFont } from '../fonts.js';
import { resolveFormat, stylesToCss, calloutsToCss, fontToCss, lengthToPt, templateStyleSkipper } from './schema.js';
import { createTemplateShelf, templateKeys } from './templates-shelf.js';
import { slugName, keepCopy, renameEntry, stopSharing, saveDefinition } from './shelf-ops.js';
import { menuPopover, promptPopover, openDialog, toast } from './ui.js';

let yamlMod = null;
async function yaml() {
  if (!yamlMod) yamlMod = await import('https://esm.sh/js-yaml@4.1.0');
  return yamlMod.default || yamlMod;
}

/* ----------------------------------------------------------- parse/apply -- */

let parsedCache = { text: null, obj: {}, error: null };

/** { fm, error } — error is the YAML parse message, fm is {} when unparsed. */
export async function parseFrontmatterInfo(fmText) {
  if (!fmText) return { fm: {}, error: null };
  if (parsedCache.text === fmText) return { fm: parsedCache.obj, error: parsedCache.error };
  try {
    const y = await yaml();
    const obj = y.load(fmText) || {};
    parsedCache = { text: fmText, obj: typeof obj === 'object' ? obj : {}, error: null };
  } catch (e) {
    parsedCache = { text: fmText, obj: {}, error: String((e && e.message) || e) };
  }
  return { fm: parsedCache.obj, error: parsedCache.error };
}

export async function parseFrontmatter(fmText) {
  return (await parseFrontmatterInfo(fmText)).fm;
}

/**
 * Merge a flat patch into the frontmatter. `key: null` in the PATCH deletes
 * the key. THROWS when the current frontmatter fails to parse — writing over
 * an unparsed base would replace the user's entire frontmatter with the
 * patch's one key.
 */
export async function updateFrontmatter(kit, patch) {
  const y = await yaml();
  const { fm: cur, error } = await parseFrontmatterInfo(kit.meta.get('frontmatter') || '');
  if (error) throw new Error('frontmatter has a YAML error — fix it before editing settings: ' + error);
  const next = { ...cur, ...patch };
  // null is a patch verb: sweep NEXT (not just the patch), so a null already
  // present in the parsed base can never survive into the dump either
  for (const k of Object.keys(next)) { if (next[k] == null) delete next[k]; }
  const text = y.dump(next, { lineWidth: 120, noRefs: true }).trimEnd();
  kit.meta.set('frontmatter', text);
  return next;
}

const STYLE_TAG_ID = 'docs-format-css';

/**
 * The RESOLVED format table → one generated scoped stylesheet, injected after
 * docs-kit.css so it wins ties. This replaces the six CSS variables: the same
 * lowering (schema.js stylesToCss) also feeds the HTML export, so the editor
 * sheet and the exported page cannot diverge again.
 */
export function applyDocStyles(resolved, sheetEl, opts) {
  const doc = (sheetEl && sheetEl.ownerDocument) || document;
  let tag = doc.getElementById(STYLE_TAG_ID);
  if (!tag) {
    tag = doc.createElement('style');
    tag.id = STYLE_TAG_ID;
    doc.head.appendChild(tag);
  }
  // A template's typefaces dress the PAPER. Unless the document opts in
  // (editor.templateFonts), the writing surface keeps its own reading face —
  // but a font this document set by hand always shows, so the panel's own
  // font pickers stay WYSIWYG.
  //
  // TWO ways a font can come from a template. A built-in (or a name binding)
  // resolves as its own layer, so `origin` names it. A CUSTOM template applied
  // from the gallery COPIES its keys into the document, so origin says
  // 'document' for all of them — the opt-out did nothing for exactly the
  // templates it mattered most for. `shelfKeys` (the card's own key set)
  // closes that: a value still equal to the card's is the card's, and a font
  // the writer has since changed differs and shows.
  const skipKey = templateStyleSkipper({
    resolved,
    origin: (opts && opts.origin) || null,
    shelfKeys: (opts && opts.shelfKeys) || null,
  });
  // The callout palette rides the SAME stylesheet: a box declared by the
  // template paints in the editor exactly as it prints. It is not typography,
  // so the editor-fonts opt-out does not skip it — a box the writer cannot see
  // is a box they will format by hand.
  tag.textContent = resolved
    ? [stylesToCss(resolved, { scope: '.docs-root ', skipKey }), calloutsToCss(resolved, { scope: '.docs-root ' })]
      .filter(Boolean).join('\n')
    : '';
  if (!resolved) return;
  // lazy webfont loads for declared families the catalog knows
  for (const key of ['style.body.font', 'style.heading1.font', 'style.code.font']) {
    if (skipKey && skipKey(key)) continue; // not shown here — do not fetch it
    const list = resolved[key];
    for (const f of Array.isArray(list) ? list : []) if (GOOGLE_FONTS[f]) ensureFont(f);
  }
}

/* -------------------------------------------------------------- panel ----- */

const WEB_SAFE = ['Georgia', 'Times New Roman', 'Helvetica', 'Arial', 'Courier New'];
const HEADING_KEYS = (p) => [1, 2, 3, 4, 5, 6].map((n) => `style.heading${n}.${p}`);

// Module-scope components (stable types — inline definitions would remount,
// closing the font popover / resetting inputs on every App re-render).
function FontPickImpl({ React, html, value, onPick }) {
  const { useState } = React;
  {
    const [open, setOpen] = useState(false);
    const openIt = () => { if (!open) Object.keys(GOOGLE_FONTS).forEach((g) => ensureFont(g)); setOpen(!open); };
    return html`<div class="font-pick">
      <button class="fp-face" style=${{ fontFamily: value ? `'${value}'` : undefined }} onClick=${openIt}>
        ${value || 'Default'} <span class="fp-chev">▾</span></button>
      ${open ? html`<div class="fp-pop">
        <button class="fp-row" onClick=${() => { onPick(null); setOpen(false); }}>Default</button>
        <div class="fp-group">Web safe</div>
        ${WEB_SAFE.map((f) => html`<button key=${f} class=${'fp-row' + (value === f ? ' on' : '')} style=${{ fontFamily: f }}
          onClick=${() => { onPick(f); setOpen(false); }}>${f}</button>`)}
        <div class="fp-group">Google Fonts</div>
        ${Object.keys(GOOGLE_FONTS).map((f) => html`<button key=${f} class=${'fp-row' + (value === f ? ' on' : '')} style=${{ fontFamily: `'${f}'` }}
          onClick=${() => { onPick(f); setOpen(false); }}>${f}</button>`)}
      </div>` : null}
    </div>`;
  }
}

function DocumentPanelImpl({ React, html, kit, templates, getTemplatePreview, onLoadExample }) {
  const { useState, useEffect } = React;
  {
    const [fm, setFm] = useState({});
    const [parseError, setParseError] = useState(null);
    useEffect(() => {
      let on = true;
      const load = () => parseFrontmatterInfo(kit.meta.get('frontmatter') || '').then(({ fm: o, error }) => {
        if (on) { setFm(o); setParseError(error); }
      });
      load();
      const obs = () => load();
      kit.meta.observe(obs);
      return () => { on = false; kit.meta.unobserve(obs); };
    }, []);
    const { resolved, origin } = resolveFormat({ fm, templates });
    // one dotted key per write — reset = null = delete (docstyles invariants)
    const put = (key, val) => updateFrontmatter(kit, { [key]: val }).catch(() => {});
    // Inherited baseline = the resolution WITHOUT this document's layer.
    // A toggle must write the explicit value when it disagrees with the
    // template (null would silently reset back to the template's own value —
    // the dead "Number headings" checkbox, found live), and delete the key
    // when it agrees, so the document keeps inheriting.
    const inherited = resolveFormat({ fm: fm.template ? { template: fm.template } : {}, templates }).resolved;
    const setOrInherit = (key, val) => {
      const same = JSON.stringify(inherited[key]) === JSON.stringify(val);
      return put(key, same ? null : val);
    };
    const putMany = (patch) => updateFrontmatter(kit, patch).catch(() => {});
    if (parseError) {
      return html`<div class="dsp-sec">Document</div>
        <div class="dsp-row dsp-fm-error" title=${parseError}>
          Frontmatter has a YAML error — settings are read-only until it is fixed in the source view.
        </div>`;
    }
    const firstFam = (key) => {
      const v = fm[key];
      return Array.isArray(v) && v.length ? v[0] : null;
    };
    const sizePt = (key) => {
      const pt = lengthToPt(resolved[key]);
      return pt != null ? Math.round(pt * 10) / 10 : '';
    };
    const from = (key) => (origin[key] === 'document' ? 'this document'
      : origin[key] === 'defaults' ? 'defaults' : `from ${origin[key]}`);
    // inherited vs overridden IS set membership on the document layer
    const styleOverrides = Object.keys(fm).filter((k) => k.startsWith('style.'));
    // collapsible sections: settings the user touches per-document stay open;
    // typography (usually the template's job) starts folded
    const [openSecs, setOpenSecs] = useState({ text: false });
    const chev = html`<span class="dsp-chev" dangerouslySetInnerHTML=${{ __html: '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="m9 18 6-6-6-6"/></svg>' }}></span>`;
    const sec = (key, label3, body3) => html`
      <button class=${'dsp-sec dsp-sec-toggle' + (openSecs[key] ? ' open' : '')}
        onClick=${() => setOpenSecs((o) => ({ ...o, [key]: !o[key] }))}>
        ${chev}${label3}
      </button>
      ${openSecs[key] ? body3 : null}`;
    return html`
      <div class="dsp-sec">Template</div>
      ${templates ? createTemplatePicker({ React, html, kit, templates, getTemplatePreview, onLoadExample,
        current: typeof fm.template === 'string' ? fm.template : 'plain' }) : null}
      <div class="dsp-row"><span>Page</span>
        <select class="dsp-sel" title=${'Page size · ' + from('page.size')} value=${resolved['page.size']}
          onChange=${(e) => setOrInherit('page.size', e.target.value)}>
          <option value="a3">A3</option>
          <option value="a4">A4</option>
          <option value="a5">A5</option>
          <option value="a6">A6</option>
          <option value="b5">B5</option>
          <option value="us-letter">US Letter</option>
          <option value="us-legal">US Legal</option>
          <option value="us-tabloid">US Tabloid</option>
          <option value="us-executive">US Executive</option>
          <option value="textbook">Textbook (8.375 x 10.875 in)</option>
          <option value="textbook-wide">Textbook wide (8.54 x 11.18 in)</option>
          <option value="crown-quarto">Crown quarto (189 x 246 mm)</option>
          <option value="royal-octavo">Royal octavo (156 x 234 mm)</option>
          <option value="trade-6x9">Trade (6 x 9 in)</option>
        </select></div>
      <div class="dsp-row"><span>Contents</span>
        <select class="dsp-sel" title=${'Contents page · ' + from('toc.style')}
          value=${resolved['toc.style'] === 'textbook' ? 'cards' : resolved['toc.style']}
          onChange=${(e) => setOrInherit('toc.style', e.target.value)}>
          <option value="plain">Plain list</option>
          <option value="cards">Cards</option>
        </select></div>
      <div class="dsp-row dsp-checks">
        <label class="dsp-check" title=${'Heading numbering · ' + from('headings.numbering')}><input type="checkbox" checked=${(resolved['headings.numbering'] || []).length > 0}
          onChange=${(e) => setOrInherit('headings.numbering', e.target.checked ? ['arabic'] : [])} /> Number headings</label>
        <label class="dsp-check" title="A table never splits across a page break in the typeset paper"><input type="checkbox" checked=${resolved['table.breakInside'] === 'avoid'}
          onChange=${(e) => setOrInherit('table.breakInside', e.target.checked ? 'avoid' : 'auto')} /> Keep tables whole</label>
      </div>
      ${styleOverrides.length ? html`<div class="dsp-row dsp-overrides"><span>Overrides</span>
        <span class="dsp-ovr-note">${styleOverrides.length} override${styleOverrides.length === 1 ? '' : 's'}</span>
        <button class="dsp-reset" title="Clear per-document style overrides so the template governs"
          onClick=${() => putMany(Object.fromEntries(styleOverrides.map((k) => [k, null])))}>reset</button>
      </div>` : null}
      ${sec('text', 'Fonts', html`
        <div class="dsp-row" title=${from('style.body.font')}><span>Body</span>
          <${FontPickImpl} React=${React} html=${html} value=${firstFam('style.body.font')} onPick=${(f) => put('style.body.font', f ? [f, 'serif'] : null)} />
          <input type="color" class="dsp-color" title=${'Body color · ' + from('style.body.color')} value=${resolved['style.body.color'] === 'auto' ? '#1f2430' : resolved['style.body.color']} onInput=${(e) => put('style.body.color', e.target.value)} />
        </div>
        <div class="dsp-row"><span>Size</span>
          <input class="dsp-num" type="number" min="7" max="28" step="0.5" value=${sizePt('style.body.size')}
            onChange=${(e) => { const v = parseFloat(e.target.value); put('style.body.size', v ? `${v}pt` : null); }} />
          <span>Line</span>
          <input class="dsp-num" type="number" min="1" max="2.6" step="0.05" value=${resolved['style.body.leading']}
            onChange=${(e) => put('style.body.leading', parseFloat(e.target.value) || null)} />
        </div>
        <div class="dsp-row" title=${from('style.heading1.font')}><span>Headings</span>
          <${FontPickImpl} React=${React} html=${html} value=${firstFam('style.heading1.font')} onPick=${(f) => putMany(Object.fromEntries(HEADING_KEYS('font').map((k) => [k, f ? [f, 'serif'] : null])))} />
          <input type="color" class="dsp-color" title=${'Heading color · ' + from('style.heading1.color')} value=${resolved['style.heading1.color'] === 'auto' ? '#1f2430' : resolved['style.heading1.color']} onInput=${(e) => putMany(Object.fromEntries(HEADING_KEYS('color').map((k) => [k, e.target.value])))} />
        </div>
        <label class="dsp-check" title="Typefaces, sizes, colors and spacing. The typeset pages always use the template's; this only changes what you write in.">
          <input type="checkbox" checked=${!!resolved['editor.templateFonts']}
            onChange=${(e) => setOrInherit('editor.templateFonts', e.target.checked)} />
          Use the template's typography while editing</label>`)}
      `;
  }
}

/** Card grid for choosing a template — shared by Document settings and the
 *  splash. Card metadata lives IN the template data (publish.*), so adding a
 *  template genuinely costs zero code here. Picking writes the single
 *  `template` key; the reader's live view choice is local UI state and is
 *  never written to frontmatter. */
// `publish.card` drives a tiny CSS-drawn PAGE PREVIEW instead of a typographic
// symbol: a reader can see "two columns" or "numbered paragraphs" at a glance.
function templateThumb(html, kind) {
  const bar = (w) => html`<i style=${{ width: w }}></i>`;
  if (kind === 'two-col') {
    return html`<span class="dsp-tpl-mini two"><span class="col">${bar('100%')}${bar('100%')}${bar('70%')}</span><span class="col">${bar('100%')}${bar('85%')}${bar('100%')}</span></span>`;
  }
  if (kind === 'sections') {
    return html`<span class="dsp-tpl-mini"><i class="head" style=${{ width: '45%' }}></i>${bar('100%')}${bar('90%')}<i class="head" style=${{ width: '38%' }}></i>${bar('80%')}</span>`;
  }
  if (kind === 'numbered') {
    return html`<span class="dsp-tpl-mini num"><span class="ln"><b></b>${bar('100%')}</span><span class="ln"><b></b>${bar('92%')}</span><span class="ln"><b></b>${bar('78%')}</span></span>`;
  }
  return html`<span class="dsp-tpl-mini">${bar('100%')}${bar('100%')}${bar('88%')}${bar('96%')}</span>`;
}

// The family order is the UI's mental model: one-off notes, papers with
// venues under them, books with their kinds, and the patent filing. Grouping
// is DATA (publish.family) — a new template names its family and appears in
// the right selector with zero picker code.
//
// The picker is TWO levels, not a scrolling card list: four big KIND cards,
// then the selected family's variants in a compact labeled row (the same
// row + select pattern as View). Nine templates already filled the panel;
// community templates would have made the flat list unbounded.
const FAMILY_ORDER = ['plain', 'paper', 'thesis', 'book', 'patent'];
const FAMILY_LABELS = { plain: 'Plain', paper: 'Paper', thesis: 'Thesis', book: 'Book', patent: 'Patent' };
// The Custom card is not a family of built-ins: it BINDS the document to a
// template published elsewhere (the pinned-mapping binding). It always shows
// last, and shows what is currently pinned.
const CUSTOM_KEY = '__custom';

/** The family's generic head: the member whose id IS the family name (plain,
 *  book, patent), else the one flagged publish.familyDefault (paper →
 *  report), else the first listed. Clicking a kind card applies this;
 *  venue/kind specifics are the row below. */
const familyDefault = (fam, list) =>
  (list.find(([k]) => k === fam)
    || list.find(([, t]) => t['publish.familyDefault'])
    || list[0])[0];

function TemplatePickerImpl({ React, html, kit, templates, current, onPicked, onLoadExample, getTemplatePreview }) {
  const { useState, useRef, useEffect } = React;
  // Custom is a MODE, not a binding: selecting the card opens the shelf and
  // touches nothing until a template is applied or saved.
  const [customOpen, setCustomOpen] = useState(false);
  const [shelfItems, setShelfItems] = useState(null); // null = loading
  const [query, setQuery] = useState('');
  const [originVal, setOriginVal] = useState('');
  const shelfRef = useRef(null);
  if (!shelfRef.current) {
    shelfRef.current = createTemplateShelf({ kit, parseFrontmatter, updateFrontmatter });
  }
  const [thumbs, setThumbs] = useState({});
  const refreshShelf = () => shelfRef.current.list()
    .then((items) => setShelfItems((items || []).filter((e) => e && e.y === 'template')))
    .catch(() => setShelfItems([]));
  useEffect(() => {
    if (!customOpen) return;
    let on = true;
    shelfRef.current.list().then((items) => {
      if (on) setShelfItems((items || []).filter((e) => e && e.y === 'template'));
    }).catch(() => { if (on) setShelfItems([]); });
    // which card produced this document's look (gallery applies write it)
    parseFrontmatter(kit.meta.get('frontmatter') || '')
      .then((fm2) => { if (on) setOriginVal(String(fm2['template.origin'] || '')); })
      .catch(() => {});
    return () => { on = false; };
  }, [customOpen]);
  useEffect(() => {
    // page-1 thumbnails ride IN each template blob as a CAS cid — fetch
    // lazily, cache by entry key, and stay quiet on any failure
    if (!shelfItems || !shelfItems.length) return;
    let on = true;
    const rp = window.host && window.host.content && window.host.content.readPublic;
    if (!rp) return;
    (async () => {
      for (const e of shelfItems.slice(0, 12)) {
        if (!on) return;
        if (thumbs[e.k] !== undefined) continue;
        try {
          const blob = await rp(e.c);
          const data = JSON.parse(await blob.text());
          if (!data.preview) { if (on) setThumbs((t) => ({ ...t, [e.k]: null })); continue; }
          const png = await rp(data.preview);
          const url = await new Promise((res, rej) => {
            const fr = new FileReader();
            fr.onload = () => res(fr.result);
            fr.onerror = rej;
            fr.readAsDataURL(png);
          });
          if (on) setThumbs((t) => ({ ...t, [e.k]: url }));
        } catch (_e) { if (on) setThumbs((t) => ({ ...t, [e.k]: null })); }
      }
    })();
    return () => { on = false; };
  }, [shelfItems]);
  // A layout variant may only name its venue (publish.variantOf) — resolve
  // the family through it, or the highlight falls back to Plain (found live:
  // Paper → arXiv → two-column lit the Plain card).
  const familyOf = (entry) => {
    let e = entry;
    for (let i = 0; e && i < 4; i++) {
      if (e['publish.family']) return e['publish.family'];
      e = templates[e['publish.variantOf']] || templates[e.template];
    }
    return 'plain';
  };
  const entries = Object.entries(templates || {})
    .filter(([, t]) => t['publish.listed'] !== false);
  const byFamily = new Map(FAMILY_ORDER.map((f) => [f, []]));
  for (const e of entries) {
    const fam = familyOf(e[1]);
    if (!byFamily.has(fam)) byFamily.set(fam, []);
    byFamily.get(fam).push(e);
  }
  const curEntry = templates && templates[current];
  const exampleOf = (k) => {
    let cur = k;
    const seen = new Set();
    while (cur && templates[cur] && !seen.has(cur)) {
      seen.add(cur);
      if (templates[cur]['publish.example']) return templates[cur]['publish.example'];
      cur = templates[cur].template;
    }
    return null;
  };
  const curExample = current ? exampleOf(current) : null;
  const curFamily = customOpen ? CUSTOM_KEY : (curEntry ? familyOf(curEntry) : 'plain');
  const apply = async (k) => {
    setCustomOpen(false); // leaving Custom: the card highlight must follow the pick
    // Picking a template means THIS LOOK: clear the document's own config
    // layer (which outranks every template) so the pick fully governs.
    // Content keys and references never move. Found live: an agent's red
    // title keys survived into Plain and every other template.
    const fm2 = await parseFrontmatter(kit.meta.get('frontmatter') || '');
    const patch = {};
    for (const key of Object.keys(templateKeys(fm2))) patch[key] = null;
    patch.template = k === 'plain' ? null : k;
    updateFrontmatter(kit, patch).catch(() => {});
    if (onPicked) onPicked(k);
  };
  const famCard = ([fam, list]) => {
    const head = templates[familyDefault(fam, list)];
    const on = curFamily === fam;
    return html`<button key=${fam} class=${'dsp-tpl-card dsp-tpl-kind' + (on ? ' on' : '')}
      title=${(head && head['publish.summary']) || ''}
      onClick=${() => apply(familyDefault(fam, list))}>
      ${templateThumb(html, (head && head['publish.card']) || 'single')}
      <span class="dsp-tpl-name">${FAMILY_LABELS[fam] || fam}</span>
    </button>`;
  };
  // KIND = the venue (IEEE, ACM, arXiv…); LAYOUT = that venue's submission
  // formats (IEEE: conference / journal / review copy). A variant declares
  // publish.variantOf, so it never clutters the Kind row and the two levels
  // stay data-driven.
  const kinds = (byFamily.get(curFamily) || []).filter(([, t]) => !t['publish.variantOf']);
  const curVariantOf = (curEntry && curEntry['publish.variantOf']) || current;
  const layouts = entries.filter(([k, t]) => k === curVariantOf || t['publish.variantOf'] === curVariantOf);
  const curSummary = curEntry && curEntry['publish.summary'];
  const layoutName = (k, t) => t['publish.variantName']
    || (k === curVariantOf ? (t['publish.summary'] || 'Standard') : (t['publish.name'] || k));
  // "Design it for me" follows the CRM settings pattern: the app only ever
  // PROPOSES words. host.ui.driveWith opens the host's drive dialog with the
  // task; the person picks which agent drives and presses go. No agent is
  // minted, nothing is sent on anyone's behalf; where no drive surface
  // exists the task is copied for pasting into any agent with a Robutler
  // connection. The task points at the app's OWN instructions - the guide
  // section "Designing a custom template (agent workflow)", whose loop makes
  // visual verification mandatory - so the workflow lives in ONE place.
  const designWithAgent = async () => {
    // No brief form: the task itself opens with "ask me what I want", so the
    // agent starts the conversation and an empty click is never a dead end.
    const task = 'Design a custom document template in the Docs app open on this workspace, over your Robutler MCP connection. '
      + 'START BY ASKING me what the template should look like - a venue or publication to match, a company style, a link or reference image, page size, anything that pins the look. One short round of questions, then design. '
      + 'Then find the Docs app (workspace_widgets_list; its commands include guide, check and set-frontmatter), call its guide command, and follow the section "Designing a custom template (agent workflow)" EXACTLY - including the required visual-verification loop: run check after every change set, then __screenshot and LOOK at the render before iterating, and do not report the design done unseen. '
      + 'Finish by saving the design with the save-template command so it appears under Custom templates in the app.';
    try {
      if (typeof window !== 'undefined' && window.host && window.host.ui && typeof window.host.ui.driveWith === 'function') {
        const r = await window.host.ui.driveWith({ task });
        if (r && r.opened) { toast('Pick an agent in the dialog. It will ask what you want, then design here.'); return; }
      }
    } catch (_e) { /* no drive surface; fall through to the copy path */ }
    try {
      await navigator.clipboard.writeText(task);
      toast('Copied the task. Paste it to any agent with a Robutler connection.');
    } catch (_e) { toast(task.slice(0, 160)); }
  };
  const installEntry = async (e) => {
    const r = await shelfRef.current.install(e);
    if (r && r.error) { toast(r.error); return; }
    // lineage marker: lights this card as the document's current look
    const slug = slugName(e.n);
    updateFrontmatter(kit, { 'template.origin': slug }).catch(() => {});
    setOriginVal(slug);
    toast('Applied "' + e.n + '".');
  };
  const saveLook = async (ev) => {
    const anchor = ev.currentTarget;
    const r = await promptPopover({
      anchor, title: "Save this document's look", submitLabel: 'Save',
      fields: [{ name: 'name', label: 'Template name', placeholder: 'Lab report' }],
    });
    const name = r && r.values && String(r.values.name || '').trim();
    if (!name) return;
    toast('Saving "' + name + '"…');
    let preview = null;
    try { preview = getTemplatePreview ? await getTemplatePreview() : null; } catch (_e) { /* optional */ }
    const res = await shelfRef.current.publish('template', { name, preview }, 'Templates');
    if (res && res.error) { toast(res.error); return; }
    toast('Saved. It is private until you share it from its card.');
    refreshShelf();
  };
  const editDefinition = async (e) => {
    let data;
    try {
      const blob = await window.host.content.readPublic(e.c);
      data = JSON.parse(await blob.text());
    } catch (_err) { toast('Could not open the definition.'); return; }
    const y = await yaml();
    const initial = y.dump(data.keys || {}, { lineWidth: 100 });
    openDialog({
      title: 'Edit definition · ' + e.n,
      width: 460,
      render: (body, close) => {
        body.innerHTML = '<textarea class="dsp-def-ta" spellcheck="false"></textarea>'
          + '<div class="dsp-def-actions"><span class="dsp-def-err"></span>'
          + '<button class="ui-btn" data-a="cancel">Cancel</button>'
          + '<button class="ui-btn primary" data-a="save">Save</button></div>';
        const ta = body.querySelector('textarea');
        ta.value = initial;
        ta.addEventListener('keydown', (ke) => ke.stopPropagation());
        const errEl = body.querySelector('.dsp-def-err');
        body.addEventListener('click', async (ce) => {
          const b = ce.target.closest('[data-a]');
          if (!b) return;
          if (b.dataset.a === 'cancel') { close(); return; }
          let keys;
          try { keys = y.load(ta.value); } catch (pe) { errEl.textContent = String((pe && pe.message) || pe).split('\n')[0]; return; }
          if (!keys || typeof keys !== 'object' || Array.isArray(keys)) { errEl.textContent = 'The definition must be a set of keys.'; return; }
          const res = await saveDefinition(shelfRef.current, e, keys);
          if (res && res.error) { errEl.textContent = res.error; return; }
          close();
          toast('Definition saved.');
          refreshShelf();
        });
      },
    });
  };
  const copyBinding = async (e) => {
    const line = 'template: ' + slugName(e.n);
    try { await navigator.clipboard.writeText(line); toast('Copied  ' + line); }
    catch (_err) { toast(line); }
  };
  const cardMenu = async (e, ev) => {
    ev.stopPropagation();
    ev.preventDefault();
    const anchor = ev.currentTarget;
    const mine = !!e.p || !!e.own; // `own` is stamped by the list fn — uids never reach the client
    const items = mine
      ? [{ label: 'Apply to this document', value: 'apply' },
        { label: 'Load example', value: 'example' },
        e.p ? { label: 'Share with everyone', value: 'share' } : { label: 'Stop sharing', value: 'unshare' },
        '-',
        { label: 'Rename', value: 'rename' },
        { label: 'Edit definition', value: 'edit' },
        { label: 'Copy binding line', value: 'copy' },
        '-',
        { label: 'Delete', value: 'delete' }]
      : [{ label: 'Apply to this document', value: 'apply' },
        { label: 'Load example', value: 'example' },
        { label: 'Keep a copy', value: 'keep' },
        { label: 'Copy binding line', value: 'copy' }];
    const v = await menuPopover({ anchor, items, title: e.n + (mine ? '' : ' · ' + (e.a || 'shared')) });
    if (!v) return;
    if (v === 'apply') { installEntry(e); return; }
    if (v === 'example') {
      try {
        const blob = await window.host.content.readPublic(e.c);
        const data = JSON.parse(await blob.text());
        const md = data && data.keys && data.keys['publish.example'];
        if (!md) { toast('"' + e.n + '" carries no example document.'); return; }
        if (onLoadExample) onLoadExample(md);
      } catch (_err) { toast('Could not open the definition.'); }
      return;
    }
    if (v === 'copy') { copyBinding(e); return; }
    if (v === 'edit') { editDefinition(e); return; }
    if (v === 'share') {
      const r = await shelfRef.current.promote(e);
      toast(r && r.error ? r.error : 'Shared "' + e.n + '" with everyone using Docs.');
      refreshShelf(); return;
    }
    if (v === 'unshare') {
      const r = await stopSharing(shelfRef.current, e);
      toast(r && r.error ? r.error : '"' + e.n + '" is private again.');
      refreshShelf(); return;
    }
    if (v === 'keep') {
      const r = await keepCopy(shelfRef.current, e);
      toast(r && r.error ? r.error : 'Saved a copy to your templates.');
      refreshShelf(); return;
    }
    if (v === 'rename') {
      const r = await promptPopover({
        anchor, title: 'Rename template', submitLabel: 'Rename',
        fields: [{ name: 'name', label: 'Name', value: e.n }],
      });
      const name = r && r.values && String(r.values.name || '').trim();
      if (!name || name === e.n) return;
      const res = await renameEntry(shelfRef.current, e, name);
      toast(res && res.error ? res.error : 'Renamed to "' + name + '".');
      refreshShelf(); return;
    }
    if (v === 'delete') {
      const c = await promptPopover({ anchor, title: 'Delete "' + e.n + '"?', fields: [], submitLabel: 'Delete' });
      if (!c || c.action !== '__submit') return;
      const r = await shelfRef.current.remove(e);
      toast(r && r.error ? r.error : 'Deleted "' + e.n + '".');
      refreshShelf();
    }
  };
  const customCard = html`<button key=${CUSTOM_KEY}
    class=${'dsp-tpl-card dsp-tpl-kind' + (curFamily === CUSTOM_KEY ? ' on' : '')}
    title="Templates made here — apply one, or have your agent design one"
    onClick=${() => setCustomOpen(true)}>
    ${templateThumb(html, 'single')}
    <span class="dsp-tpl-name">Custom</span>
  </button>`;
  return html`<div class="dsp-tpl-groups">
    <div class="dsp-tpl-grid dsp-tpl-kinds">
      ${[...byFamily.entries()].filter(([, list]) => list.length).map(famCard)}
      ${customCard}
    </div>
    ${curFamily === CUSTOM_KEY ? (() => {
      const q = query.trim().toLowerCase();
      const matches = (e) =>
        !q || String(e.n || '').toLowerCase().includes(q) || String(e.a || '').toLowerCase().includes(q);
      const mineOf = (e) => !!e.p || !!e.own;
      const activeOf = (e) => {
        const s = slugName(e.n);
        return s && (s === current || s === originVal);
      };
      const activeEntry = (shelfItems || []).find(activeOf);
      // Yours first, then the community pool newest-first — with one search
      // field across both, so a big shared shelf stays navigable.
      const mine = (shelfItems || []).filter((e) => mineOf(e) && matches(e));
      const community = (shelfItems || []).filter((e) => !mineOf(e) && matches(e))
        .sort((a, b) => (b.t || 0) - (a.t || 0));
      const CAP = 24;
      const shown = [...mine, ...community].slice(0, CAP);
      const overflow = mine.length + community.length - shown.length;
      const communityStart = shown.findIndex((e) => !mineOf(e));
      const card = (e) => html`<button key=${e.k}
        class=${'dsp-shelf-card' + (activeOf(e) ? ' on' : '')}
        title=${(e.d ? e.d + ' — ' : '') + 'apply to this document'}
        onClick=${() => installEntry(e)}>
        ${thumbs[e.k] ? html`<span class="dsp-shelf-thumb"><img src=${thumbs[e.k]} alt="" /></span>`
          : html`<span class="dsp-shelf-thumb dsp-shelf-thumb-empty"></span>`}
        <b>${e.n}</b>
        <small>${mineOf(e) ? 'You · ' + (e.p ? 'private' : 'shared') : (e.a || '')}</small>
        <span class="dsp-shelf-kebab" title="Template actions"
          onClick=${(ev) => cardMenu(e, ev)}>⋯</span>
      </button>`;
      const ghost = html`<button class="dsp-shelf-card dsp-shelf-ghost" onClick=${saveLook}
        title="Save the current front-matter keys as a reusable template">
        <span class="dsp-shelf-ghost-plus">+</span>
        <span>Save this document's look</span>
      </button>`;
      return html`<div class="dsp-custom">
        <button class="dsp-custom-go" onClick=${designWithAgent}
          title="Your agent asks what you want, designs it here, and saves it as a card">Design with your agent</button>
        ${shelfItems && shelfItems.length ? html`<input class="dsp-sel dsp-shelf-search" value=${query}
          placeholder="Search your and community templates"
          onInput=${(e) => setQuery(e.target.value)}
          onKeyDown=${(e) => e.stopPropagation()} />` : null}
        ${shelfItems === null ? html`<div class="dsp-hint">Loading templates…</div>` : null}
        <div class="dsp-shelf">
          ${communityStart < 0 ? [...shown.map(card), !q ? ghost : null] : [
    ...shown.slice(0, communityStart).map(card),
    !q ? ghost : null,
    html`<div key="__community" class="dsp-shelf-div"><span>Community</span></div>`,
    ...shown.slice(communityStart).map(card),
  ]}
        </div>
        ${q && !shown.length ? html`<div class="dsp-hint">Nothing matches "${query}".</div>` : null}
        ${overflow > 0 ? html`<div class="dsp-hint">${overflow} more match — narrow the search.</div>` : null}
        ${activeEntry ? html`<div class="dsp-shelf-uses">This document uses <b>${activeEntry.n}</b></div>` : null}
      </div>`;
    })() : null}
    ${curFamily !== CUSTOM_KEY && kinds.length > 1 ? html`<div class="dsp-row"><span>Kind</span>
      <select class="dsp-sel" title=${curSummary || ''} value=${curVariantOf}
        onChange=${(e) => apply(e.target.value)}>
        ${kinds.map(([k, t]) => html`<option key=${k} value=${k}>${t['publish.name'] || k}${t['publish.summary'] ? ` · ${t['publish.summary']}` : ''}</option>`)}
      </select></div>` : null}
    ${curFamily !== CUSTOM_KEY && curExample && onLoadExample ? html`<div class="dsp-row"><span>Example</span>
      <button class="dsp-reset" title="Add a short example chapter that shows what this template can do"
        onClick=${() => onLoadExample(curExample)}>Load example</button></div>` : null}
    ${curFamily !== CUSTOM_KEY && layouts.length > 1 ? html`<div class="dsp-row"><span>Layout</span>
      <select class="dsp-sel" title="Submission format for this venue" value=${current}
        onChange=${(e) => apply(e.target.value)}>
        ${layouts.map(([k, t]) => html`<option key=${k} value=${k}>${layoutName(k, t)}</option>`)}
      </select></div>` : null}
  </div>`;
}

export function createTemplatePicker(props) {
  return props.html`<${TemplatePickerImpl} ...${props} />`;
}

export function createDocumentPanel(props) {
  return props.html`<${DocumentPanelImpl} ...${props} />`;
}

export { fontToCss };
