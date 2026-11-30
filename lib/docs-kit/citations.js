/**
 * Citations UI — the Quarto-shaped reference workflow:
 *
 *   · ONE Insert-Citation picker searching the document bibliography AND
 *     Crossref (paste a DOI → exact match). Picking an online result writes
 *     the CSL-JSON item into frontmatter `references` AND inserts the node —
 *     the user never edits .bib by hand.
 *   · '@' autocomplete in the editor for cite keys + crossref targets
 *     (one Suggestion plugin, two namespaces — with its OWN PluginKey;
 *     slash.js holds the default Suggestion key).
 *   · click-to-edit popover on citation nodes (locator/prefix per key,
 *     parenthetical ⇄ narrative toggle).
 *   · the References rail panel (list, add-by-DOI, BibTeX paste/import).
 *
 * Data layer (DOI/Crossref/merge/search) lives in cite-core.js (pure).
 */
import { Extension } from '@tiptap/core';
import { PluginKey } from 'prosemirror-state';
import Suggestion from '@tiptap/suggestion';
import { updateFrontmatter } from './docstyles.js';
import { scrollDocTo, scrollNearestIn } from './ui.js';
import { isDoi, fetchDoi, searchCrossref, genCiteKey, mergeRefs, searchRefs } from './cite-core.js';
import { crossrefWord } from './academic.js';

/** One-line human form of a CSL-JSON item: "Doe · 2020 · Title…". */
export function refLabel(r) {
  const famName = r.author && r.author[0] && (r.author[0].family || r.author[0].literal);
  const yr = r.issued && r.issued['date-parts'] && r.issued['date-parts'][0] && r.issued['date-parts'][0][0];
  return [famName, yr, r.title].filter(Boolean).join(' · ');
}

const CROSSREF_KIND = { fig: 'Figure', tbl: 'Table', eq: 'Eq.', sec: 'Section', lst: 'Listing' };

/* ----------------------------------------------------------- picker ------ */

/**
 * Insert-Citation picker. Searches the doc library instantly and Crossref
 * debounced; a pasted DOI resolves directly. `onPick(key)` defaults to
 * inserting a parenthetical citation at the caret.
 */
export function openCitationPicker({ editor, kit, getRefs, anchor, onPick }) {
  document.querySelectorAll('.cite-picker').forEach((el) => el.remove());
  const pop = document.createElement('div');
  pop.className = 'ui-pop cite-picker';
  pop.innerHTML = `
    <div class="ui-pop-title">Insert citation</div>
    <input class="cite-q" placeholder="Search your references, paste a DOI, or search Crossref…" autocomplete="off" spellcheck="false" />
    <div class="cite-results"></div>`;
  document.body.appendChild(pop);
  const r = anchor && anchor.getBoundingClientRect ? anchor.getBoundingClientRect() : anchor || { left: innerWidth / 2 - 180, bottom: 130 };
  pop.style.left = Math.max(8, Math.min(r.left, innerWidth - pop.offsetWidth - 8)) + 'px';
  pop.style.top = Math.min(r.bottom + 8, innerHeight - 320) + 'px';

  const q = pop.querySelector('.cite-q');
  const results = pop.querySelector('.cite-results');
  let rows = [];           // [{ kind: 'doc'|'online', label, sub, pick }]
  let selected = 0;
  let crossrefState = { token: 0, items: null, busy: false, error: null };
  let closed = false;

  const close = () => { if (!closed) { closed = true; pop.remove(); document.removeEventListener('pointerdown', onDown, true); } };
  const onDown = (e) => { if (!pop.contains(e.target)) close(); };
  setTimeout(() => document.addEventListener('pointerdown', onDown, true), 20);

  const insertKey = (key) => {
    close();
    if (onPick) return onPick(key);
    editor.chain().focus().insertContent({ type: 'citation', attrs: { keys: [{ key, prefix: null, locator: null }], mode: 'p' } }).run();
  };
  const pickOnline = async (csl) => {
    const refs = getRefs();
    const id = genCiteKey(csl, refs.map((x) => x.id));
    await updateFrontmatter(kit, { references: mergeRefs(refs, [{ id, ...csl }]) });
    insertKey(id);
  };

  const renderRows = () => {
    const docRefs = searchRefs(getRefs(), q.value).slice(0, 6);
    rows = docRefs.map((ref) => ({ kind: 'doc', label: '@' + ref.id, sub: refLabel(ref), pick: () => insertKey(ref.id) }));
    const online = crossrefState.items || [];
    for (const csl of online.slice(0, 6)) {
      rows.push({ kind: 'online', label: refLabel(csl) || csl.DOI || '(untitled)', sub: csl.DOI ? 'doi:' + csl.DOI : (csl['container-title'] || ''), pick: () => pickOnline(csl) });
    }
    selected = Math.min(selected, Math.max(0, rows.length - 1));
    const section = (t) => `<div class="cite-sec">${t}</div>`;
    let htmlStr = '';
    if (docRefs.length) htmlStr += section('In this document');
    htmlStr += rows.filter((x) => x.kind === 'doc').map((x, i) => rowHtml(x, i)).join('');
    if (q.value.trim().length >= 3 || crossrefState.busy || online.length) {
      htmlStr += section(isDoi(q.value) ? 'DOI lookup' : 'Crossref');
      if (crossrefState.busy) htmlStr += '<div class="cite-note">Searching…</div>';
      else if (crossrefState.error) htmlStr += `<div class="cite-note">${crossrefState.error}</div>`;
      else if (!online.length && q.value.trim().length >= 3) htmlStr += '<div class="cite-note">No matches.</div>';
      htmlStr += rows.filter((x) => x.kind === 'online').map((x, i) => rowHtml(x, docRefs.length + i)).join('');
    }
    if (!htmlStr) htmlStr = '<div class="cite-note">Type to search your library, or paste a DOI.</div>';
    results.innerHTML = htmlStr;
    results.querySelectorAll('.cite-row').forEach((b) => {
      b.addEventListener('mousedown', (e) => { e.preventDefault(); rows[parseInt(b.dataset.i, 10)].pick(); });
    });
    scrollNearestIn(results, results.querySelector('.cite-row.sel'));
  };
  const rowHtml = (x, i) => `<button class="cite-row${i === selected ? ' sel' : ''}" data-i="${i}">
    <span class="cite-row-label">${escapeHtml(x.label)}</span>
    ${x.sub ? `<span class="cite-row-sub">${escapeHtml(x.sub)}</span>` : ''}</button>`;

  const queryCrossref = () => {
    const text = q.value.trim();
    const token = ++crossrefState.token;
    if (text.length < 3) { crossrefState = { ...crossrefState, items: null, busy: false, error: null }; renderRows(); return; }
    crossrefState = { ...crossrefState, busy: true, error: null };
    renderRows();
    const job = isDoi(text) ? fetchDoi(text).then((csl) => [csl]) : searchCrossref(text);
    job.then((items) => { if (token === crossrefState.token && !closed) { crossrefState = { token, items, busy: false, error: null }; renderRows(); } })
      .catch((e) => { if (token === crossrefState.token && !closed) { crossrefState = { token, items: [], busy: false, error: String(e && e.message || 'Search failed') }; renderRows(); } });
  };
  let debounce = null;
  q.addEventListener('input', () => { renderRows(); if (debounce) clearTimeout(debounce); debounce = setTimeout(queryCrossref, 450); });
  q.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Escape') { close(); return; }
    if (e.key === 'ArrowDown') { e.preventDefault(); selected = (selected + 1) % Math.max(1, rows.length); renderRows(); }
    if (e.key === 'ArrowUp') { e.preventDefault(); selected = (selected - 1 + rows.length) % Math.max(1, rows.length); renderRows(); }
    if (e.key === 'Enter') { e.preventDefault(); if (rows[selected]) rows[selected].pick(); }
  });
  renderRows();
  setTimeout(() => q.focus(), 10);
  return close;
}

function escapeHtml(s) {
  return String(s || '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

/* ----------------------------------------------------- @-autocomplete ---- */

/**
 * '@' suggestion — cite keys and crossref targets in one list. Typing
 * "@knu" offers `@knuth84` (narrative citation) and any `fig:`/`tbl:`/
 * `eq:`/`sec:` labels; the tail row opens the full picker.
 */
export function createAtSuggestion({ getRefs, openPicker }) {
  let popup = null, selected = 0, current = [];
  const close = () => { if (popup) { popup.remove(); popup = null; } };
  const render = (items, clientRect, command) => {
    current = items;
    if (!popup) { popup = document.createElement('div'); popup.className = 'slash-pop at-pop'; document.body.appendChild(popup); }
    selected = Math.min(selected, Math.max(0, items.length - 1));
    popup.innerHTML = items.length
      ? items.map((it, i) => `<button class="at-row${i === selected ? ' sel' : ''}${it.action ? ' action' : ''}" data-i="${i}">
          <span class="at-key">${escapeHtml(it.label)}</span><span class="at-detail">${escapeHtml(it.hint || '')}</span>
        </button>`).join('')
      : '<div class="slash-empty">No matches</div>';
    popup.querySelectorAll('.at-row').forEach((b) => {
      b.addEventListener('mousedown', (e) => { e.preventDefault(); command(items[parseInt(b.dataset.i, 10)]); });
    });
    const r = clientRect && clientRect();
    if (r) {
      popup.style.left = Math.min(r.left, window.innerWidth - 410) + 'px';
      popup.style.top = Math.min(r.bottom + 6, window.innerHeight - Math.min(items.length * 34 + 12, 320)) + 'px';
    }
    scrollNearestIn(popup, popup.querySelector('.at-row.sel'));
  };

  return Extension.create({
    name: 'docsAtSuggestion',
    addProseMirrorPlugins() {
      const editor = this.editor;
      return [
        Suggestion({
          editor,
          char: '@',
          // slash.js holds Suggestion's DEFAULT plugin key — collide and one
          // of the two menus silently dies.
          pluginKey: new PluginKey('docsAt'),
          command: ({ editor: ed, range, props }) => {
            ed.chain().focus().deleteRange(range).run();
            props.run(ed);
            close();
          },
          items: ({ query }) => {
            const ql = (query || '').toLowerCase();
            const out = [];
            const sections = editor.storage.docSections || [];
            const objects = editor.storage.docObjects || [];
            // Sections — referenced by their TITLE (no literal {#sec:} label
            // needed); inserts an @sec:<slug> cross-ref that shows "§ N".
            for (const s of sections) {
              if (ql && !(s.title.toLowerCase().includes(ql) || ('sec:' + s.slug).includes(ql))) continue;
              out.push({
                label: s.title,
                hint: `Section ${s.number}`,
                run: (ed) => ed.chain().focus().insertContent({ type: 'crossRef', attrs: { target: 'sec:' + s.slug } }).run(),
              });
            }
            // Figures / tables / listings / equations — labeled objects shown by
            // their CAPTION (like sections show by title), searchable by caption
            // text AND @target. Equations have no caption → show @eq:label.
            for (const o of objects) {
              const cap = (o.caption || '').trim();
              if (ql && !((cap + ' ' + o.target).toLowerCase().includes(ql))) continue;
              out.push({
                label: cap || ('@' + o.target),
                hint: `${crossrefWord(editor, o.kind) || CROSSREF_KIND[o.kind] || ''} ${o.number}`.trim(),
                run: (ed) => ed.chain().focus().insertContent({ type: 'crossRef', attrs: { target: o.target } }).run(),
              });
            }
            for (const ref of searchRefs(getRefs(), query).slice(0, 6)) {
              out.push({
                label: '@' + ref.id,
                hint: refLabel(ref),
                run: (ed) => ed.chain().focus().insertContent({ type: 'citation', attrs: { keys: [{ key: ref.id, prefix: null, locator: null }], mode: 'n' } }).run(),
              });
            }
            out.push({ label: 'Search references…', hint: 'DOI / Crossref', action: true, run: (ed) => openPicker(ed) });
            return out.slice(0, 10);
          },
          render: () => ({
            onStart: ({ items, clientRect, command }) => { selected = 0; render(items, clientRect, command); },
            onUpdate: ({ items, clientRect, command }) => render(items, clientRect, command),
            onKeyDown: ({ event }) => {
              if (!popup) return false;
              if (event.key === 'Escape') { close(); return true; }
              if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                const d = event.key === 'ArrowDown' ? 1 : -1;
                selected = (selected + d + current.length) % Math.max(1, current.length);
                popup.querySelectorAll('.at-row').forEach((b, i) => b.classList.toggle('sel', i === selected));
                scrollNearestIn(popup, popup.querySelector('.at-row.sel'));
                return true;
              }
              if (event.key === 'Enter') { const row = popup.querySelector(`.at-row[data-i="${selected}"]`); if (row) row.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true })); return true; }
              return false;
            },
            onExit: close,
          }),
        }),
      ];
    },
  });
}

/* ------------------------------------------------------- edit popover ---- */

/**
 * Click-to-edit for citation nodes. Installs the NodeView hook
 * (`editor.storage.docCitationEdit`); the popover edits locator/prefix per
 * key, toggles parenthetical ⇄ narrative, adds/removes keys.
 */
export function attachCitationEditor({ editor, kit, getRefs }) {
  editor.storage.docCitationEdit = (pos, node, dom) => {
    document.querySelectorAll('.cite-edit').forEach((el) => el.remove());
    const attrs = { keys: (node.attrs.keys || []).map((k) => ({ ...k })), mode: node.attrs.mode || 'p' };
    const pop = document.createElement('div');
    pop.className = 'ui-pop cite-edit';
    document.body.appendChild(pop);

    const apply = () => {
      const tr = editor.state.tr;
      if (!attrs.keys.length) tr.delete(pos, pos + node.nodeSize);
      else tr.setNodeMarkup(pos, undefined, attrs);
      editor.view.dispatch(tr);
      editor.commands.focus();
      closePop();
    };
    let closed = false;
    const closePop = () => { if (!closed) { closed = true; pop.remove(); document.removeEventListener('pointerdown', onDown, true); } };
    const onDown = (e) => { if (!pop.contains(e.target) && !e.target.closest('.cite-picker')) closePop(); };
    setTimeout(() => document.addEventListener('pointerdown', onDown, true), 20);

    const render = () => {
      const single = attrs.keys.length <= 1;
      pop.innerHTML = `
        <div class="ui-pop-title">Citation</div>
        <div class="cite-mode">
          <button class="ui-btn${attrs.mode === 'p' ? ' primary' : ''}" data-mode="p" title="(Doe, 2020)">Parenthetical</button>
          <button class="ui-btn${attrs.mode === 'n' ? ' primary' : ''}" data-mode="n" ${single ? '' : 'disabled title="Narrative form cites a single work"'} title="Doe (2020)">Narrative</button>
        </div>
        ${attrs.keys.map((k, i) => `<div class="cite-krow" data-i="${i}">
          <span class="ref-key">@${escapeHtml(k.key)}</span>
          ${attrs.mode === 'p' ? `<input class="cite-in" data-f="prefix" data-i="${i}" placeholder="prefix (see…)" value="${escapeHtml(k.prefix || '')}" />` : ''}
          <input class="cite-in" data-f="locator" data-i="${i}" placeholder="p. 33" value="${escapeHtml(k.locator || '')}" />
          <button class="cmt-act" data-rm="${i}" title="Remove">✕</button>
        </div>`).join('')}
        <div class="ui-pop-actions">
          <button class="ui-btn" data-act="add">+ Add</button>
          <span class="spacer"></span>
          <button class="ui-btn danger" data-act="delete">Delete</button>
          <button class="ui-btn primary" data-act="done">Done</button>
        </div>`;
      pop.querySelectorAll('[data-mode]').forEach((b) => b.addEventListener('click', () => {
        if (b.disabled) return;
        attrs.mode = b.dataset.mode; render();
      }));
      pop.querySelectorAll('.cite-in').forEach((inp) => inp.addEventListener('input', () => {
        attrs.keys[parseInt(inp.dataset.i, 10)][inp.dataset.f] = inp.value.trim() || null;
      }));
      pop.querySelectorAll('[data-rm]').forEach((b) => b.addEventListener('click', () => {
        attrs.keys.splice(parseInt(b.dataset.rm, 10), 1);
        if (attrs.keys.length > 1) attrs.mode = 'p';
        render();
      }));
      pop.querySelector('[data-act="add"]').addEventListener('click', () => {
        openCitationPicker({
          editor, kit, getRefs, anchor: pop,
          onPick: (key) => { attrs.keys.push({ key, prefix: null, locator: null }); if (attrs.keys.length > 1) attrs.mode = 'p'; render(); },
        });
      });
      pop.querySelector('[data-act="delete"]').addEventListener('click', () => { attrs.keys = []; apply(); });
      pop.querySelector('[data-act="done"]').addEventListener('click', apply);
      pop.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Escape') closePop(); if (e.key === 'Enter' && e.target.tagName === 'INPUT') apply(); });
    };
    render();
    const r = dom.getBoundingClientRect();
    pop.style.left = Math.max(8, Math.min(r.left, innerWidth - pop.offsetWidth - 8)) + 'px';
    pop.style.top = Math.min(r.bottom + 8, innerHeight - pop.offsetHeight - 8) + 'px';
  };
}

/* ------------------------------------------------------------ panel ------ */

// Module-scope component (stable type — an inline definition would remount
// and wipe the DOI/BibTeX inputs on every App re-render).
function ReferencesPanelImpl({ React, html, kit, editor, citationStyle, onCitationStyle, onAddBibtex, getRefs, getProblems }) {
  const { useState } = React;
  {
    const [bibtex, setBibtex] = useState('');
    const [doi, setDoi] = useState('');
    const [doiMsg, setDoiMsg] = useState(null);
    const refs = getRefs();
    const problems = (getProblems && getProblems()) || [];
    const jumpTo = (p) => {
      if (p.pos == null || !editor) return;
      try {
        editor.chain().focus().setTextSelection(p.pos).run();
        const dom = editor.view.domAtPos(p.pos);
        const el = dom.node.nodeType === 1 ? dom.node : dom.node.parentElement;
        scrollDocTo(el);
      } catch (_) {}
    };
    const used = new Set(((editor && editor.storage.docNumbering) || {}).__citeOrder || []);
    const removeRef = (id) => {
      const next = refs.filter((r) => r.id !== id);
      updateFrontmatter(kit, { references: next.length ? next : null });
    };
    const addByDoi = async () => {
      const text = doi.trim();
      if (!text) return;
      if (!isDoi(text)) { setDoiMsg('That doesn’t look like a DOI.'); return; }
      setDoiMsg('Looking up…');
      try {
        const csl = await fetchDoi(text);
        const id = genCiteKey(csl, refs.map((r) => r.id));
        await updateFrontmatter(kit, { references: mergeRefs(refs, [{ id, ...csl }]) });
        setDoi(''); setDoiMsg('Added @' + id);
        setTimeout(() => setDoiMsg(null), 2500);
      } catch (e) { setDoiMsg(String((e && e.message) || 'Lookup failed')); }
    };
    const insertCite = (id) => {
      if (!editor) return;
      editor.chain().focus().insertContent({ type: 'citation', attrs: { keys: [{ key: id, prefix: null, locator: null }], mode: 'p' } }).run();
    };
    const onFile = (e) => {
      const f = e.target.files && e.target.files[0];
      if (!f) return;
      const fr = new FileReader();
      fr.onload = () => { if (typeof fr.result === 'string' && fr.result.trim()) onAddBibtex(fr.result); };
      fr.readAsText(f);
      e.target.value = '';
    };
    return html`
      ${problems.length ? html`
        <div class="dsp-sec">Problems (${problems.length})</div>
        ${problems.map((p, i) => html`<button key=${i} class="prob-row" onClick=${() => jumpTo(p)}>${p.text}</button>`)}` : null}
      <div class="dsp-sec">Citation style</div>
      <div class="dsp-row">
        <select class="dsp-sel" value=${citationStyle} onChange=${(e) => onCitationStyle(e.target.value)}>
          <option value="numeric">Numeric: [1]</option>
          <option value="author-year">Author-year: (Doe, 2020)</option>
        </select>
      </div>
      <div class="dsp-sec">Add by DOI</div>
      <div class="dsp-row">
        <input class="dsp-sel" placeholder="10.1371/journal.pone.0115069" value=${doi}
          onInput=${(e) => setDoi(e.target.value)} onKeyDown=${(e) => { e.stopPropagation(); if (e.key === 'Enter') addByDoi(); }} />
        <button class="dsp-add" onClick=${addByDoi}>Add</button>
      </div>
      ${doiMsg ? html`<div class="cite-note">${doiMsg}</div>` : null}
      <div class="dsp-sec">References ${refs.length ? `(${refs.length})` : ''}</div>
      ${refs.length === 0 ? html`<div class="rp-empty">No references yet. Add one by DOI above, paste BibTeX below, or use <b>/cite</b> in the text; picked search results land here automatically.</div>` : null}
      ${refs.map((r) => html`<div key=${r.id} class="ref-row" title="Click to cite">
        <div class="ref-row-main" onClick=${() => insertCite(r.id)} style=${{ cursor: 'pointer' }}>
          <span class="ref-key">@${r.id}</span>
          ${used.has(r.id) ? html`<span class="ref-used">cited</span>` : null}
          <div class="ref-line">${refLabel(r) || r.id}</div>
        </div>
        <button class="cmt-act" title="Remove reference" onClick=${() => removeRef(r.id)}>✕</button>
      </div>`)}
      <div class="dsp-sec">Import BibTeX</div>
      <textarea class="dsp-bibtex" placeholder="Paste BibTeX entries here…" value=${bibtex}
        onInput=${(e) => setBibtex(e.target.value)} onKeyDown=${(e) => e.stopPropagation()}></textarea>
      <div class="dsp-row">
        <label class="ui-btn" style=${{ cursor: 'pointer' }}>Import .bib file
          <input type="file" accept=".bib,.bibtex,text/plain" style=${{ display: 'none' }} onChange=${onFile} />
        </label>
        <span class="spacer"></span>
        <button class="dsp-add" onClick=${() => { if (bibtex.trim()) { onAddBibtex(bibtex); setBibtex(''); } }}>Add</button>
      </div>
      <div class="menu-note">Re-importing entries with the same key updates them in place (Zotero/Mendeley exports round-trip).</div>`;
  }
}

export function createReferencesPanel(props) {
  return props.html`<${ReferencesPanelImpl} ...${props} />`;
}
