/**
 * Suggesting mode — Google-Docs-style tracked proposals over Yjs.
 *
 * Data model: two MARKS (`suggIns` / `suggDel`) with {sid, uid, name, ts}.
 * Marks ride the shared fragment natively (CRDT-safe); deletions never
 * delete — they mark. Accept/reject resolves marks into real edits.
 *
 * File truth: CriticMarkup — `{++ins++}` / `{--del--}` each followed by a
 * compact attribution comment `{>>sid|uid|name|ts<<}` (parse-tolerant if
 * absent). Pending suggestions SURVIVE save / cold-seed / restore, and
 * agents can read them in the .md.
 *
 * MVP interception (documented): typing, Backspace/Delete, selection-replace
 * and plain-text paste are tracked; structural ops (block toggles, drags,
 * table edits, Enter splits) pass through as normal edits. IME composition
 * commits as a normal insert then gets marked on settle — known soft spot.
 */
import { Mark, Extension } from '@tiptap/core';
import { Plugin, PluginKey } from 'prosemirror-state';

export const suggestKey = new PluginKey('docsSuggest');

const genSid = () => 's' + Math.random().toString(36).slice(2, 9);

/** Deterministic per-user color (file stores no colors). */
export function colorFor(uid) {
  let h = 0;
  const s = String(uid || '');
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return `hsl(${h % 360} 65% 45%)`;
}

/* ------------------------------------------------------------- marks ----- */

const suggAttrs = {
  sid: { default: null },
  uid: { default: null },
  name: { default: null },
  ts: { default: null },
};
const packMeta = (a) => [a.sid || '', a.uid || '', String(a.name || '').replace(/[|<>{}]/g, ' '), a.ts || ''].join('|');
const unpackMeta = (s) => {
  const [sid, uid, name, ts] = String(s || '').split('|');
  return { sid: sid || genSid(), uid: uid || null, name: name || null, ts: ts ? parseInt(ts, 10) || null : null };
};
const parseRule = (tag) => [{
  tag: `${tag}[data-sugg]`,
  getAttrs: (el) => unpackMeta(el.getAttribute('data-sugg')),
}];
const renderTag = (tag, cls, mark) => [tag, {
  'data-sugg': packMeta(mark.attrs || {}),
  class: cls,
  style: `--sugg-c:${colorFor(mark.attrs && mark.attrs.uid)}`,
  title: `${(mark.attrs && mark.attrs.name) || 'Someone'} suggests this — click to accept or reject`,
}, 0];

export const SuggIns = Mark.create({
  name: 'suggIns',
  // outranks StarterKit marks so the [data-sugg] parse rules win their tags
  priority: 1001,
  addAttributes() { return { ...suggAttrs }; },
  parseHTML() { return parseRule('ins'); },
  renderHTML({ mark }) { return renderTag('ins', 'sugg-ins', mark); },
  renderMarkdown(mark, h) {
    return `{++${h.renderChildren(mark)}++}{>>${packMeta(mark.attrs || {})}<<}`;
  },
});

export const SuggDel = Mark.create({
  name: 'suggDel',
  inclusive: false,
  // outranks Strike, whose parse rules also claim <del> (ours needs [data-sugg])
  priority: 1001,
  addAttributes() { return { ...suggAttrs }; },
  parseHTML() { return parseRule('del'); },
  renderHTML({ mark }) { return renderTag('del', 'sugg-del', mark); },
  renderMarkdown(mark, h) {
    return `{--${h.renderChildren(mark)}--}{>>${packMeta(mark.attrs || {})}<<}`;
  },
});

/* ------------------------------------------------- markdown pre-parse ---- */

const escAttr = (s) => String(s || '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

/**
 * CriticMarkup → inline HTML, applied to the markdown BEFORE the parser
 * (editor.js mdToJson) — the marks' parseHTML rules pick the tags up.
 * Pure (unit-tested). Known edge: literal CriticMarkup inside code fences.
 */
export function criticToHtml(md) {
  return String(md || '')
    .replace(/\{\+\+([\s\S]*?)\+\+\}(?:\{>>(.*?)<<\})?/g, (_, text, meta) => `<ins data-sugg="${escAttr(meta || '')}">${text}</ins>`)
    .replace(/\{--([\s\S]*?)--\}(?:\{>>(.*?)<<\})?/g, (_, text, meta) => `<del data-sugg="${escAttr(meta || '')}">${text}</del>`);
}

/* -------------------------------------------------- accept / reject ------ */

/** Resolve every range of suggestion `sid`: accept keeps inserts and removes
 * deleted text; reject mirrors. Dispatches one tagged transaction. */
export function resolveSuggestion(editor, sid, accept) {
  const ranges = [];
  editor.state.doc.descendants((node, pos) => {
    if (!node.isText) return true;
    for (const m of node.marks) {
      if ((m.type.name === 'suggIns' || m.type.name === 'suggDel') && m.attrs.sid === sid) {
        ranges.push({ from: pos, to: pos + node.nodeSize, type: m.type.name });
      }
    }
    return true;
  });
  if (!ranges.length) return false;
  const tr = editor.state.tr;
  tr.setMeta('suggestionAction', true);
  for (const r of ranges.reverse()) { // reverse: deletes don't shift earlier ranges
    const keepText = (r.type === 'suggIns') === !!accept;
    if (keepText) tr.removeMark(r.from, r.to, editor.schema.marks[r.type]);
    else tr.delete(r.from, r.to);
  }
  editor.view.dispatch(tr);
  return true;
}

/** All pending suggestions, grouped by sid (review panel + counts). */
export function listSuggestions(editor) {
  const bySid = new Map();
  editor.state.doc.descendants((node, pos) => {
    if (!node.isText) return true;
    for (const m of node.marks) {
      if (m.type.name !== 'suggIns' && m.type.name !== 'suggDel') continue;
      const sid = m.attrs.sid || 'unknown';
      if (!bySid.has(sid)) bySid.set(sid, { sid, uid: m.attrs.uid, name: m.attrs.name, ts: m.attrs.ts, ins: '', del: '', pos });
      const g = bySid.get(sid);
      g.pos = Math.min(g.pos, pos);
      if (m.type.name === 'suggIns') g.ins += node.text || '';
      else g.del += node.text || '';
    }
    return true;
  });
  return [...bySid.values()].sort((a, b) => a.pos - b.pos);
}

/* -------------------------------------------------- export pre-pass ------ */

/**
 * Pure JSON transform: exports render the as-if-ACCEPTED document
 * (mode 'reject' mirrors). The .md file keeps the CriticMarkup — this is
 * only for typeset/LaTeX/HTML output.
 */
export function applySuggestionsToJson(pmJson, mode = 'accept') {
  const accept = mode === 'accept';
  const visit = (node) => {
    if (!node) return null;
    if (node.type === 'text') {
      const marks = node.marks || [];
      const ins = marks.some((m) => m.type === 'suggIns');
      const del = marks.some((m) => m.type === 'suggDel');
      if ((del && accept) || (ins && !accept)) return null; // text goes away
      if (ins || del) {
        const kept = marks.filter((m) => m.type !== 'suggIns' && m.type !== 'suggDel');
        return { ...node, marks: kept.length ? kept : undefined };
      }
      return node;
    }
    const out = { ...node };
    if (node.content) {
      out.content = node.content.map(visit).filter(Boolean);
    }
    return out;
  };
  return visit(pmJson);
}

/* ------------------------------------------------------ interception ----- */

/**
 * The suggesting-mode plugin: prop-level interception (text input, Backspace
 * / Delete, plain-text paste) plus click-to-resolve. `isOn()` reads the
 * per-user toggle; `me()` supplies {uid, name}.
 */
export function createSuggestExtension({ isOn, me, onOpenPopover }) {
  return Extension.create({
    name: 'docsSuggestMode',
    addProseMirrorPlugins() {
      const editor = this.editor;

      const marksAt = (state, pos, type) => {
        try { return state.doc.resolve(pos).marks().find((m) => m.type.name === type) || null; } catch (_) { return null; }
      };
      const myIns = (state) => {
        const who = me();
        const existing = marksAt(state, state.selection.from, 'suggIns');
        if (existing && existing.attrs.uid === who.uid) return existing; // extend the same run
        return state.schema.marks.suggIns.create({ sid: genSid(), uid: who.uid, name: who.name, ts: Date.now() });
      };
      const newDel = (state) => {
        const who = me();
        return state.schema.marks.suggDel.create({ sid: genSid(), uid: who.uid, name: who.name, ts: Date.now() });
      };
      /** Whole range already MY pending insertion? Then a delete is a real delete. */
      const allMyIns = (state, from, to) => {
        const who = me();
        let all = true;
        state.doc.nodesBetween(from, to, (node) => {
          if (!node.isText) return true;
          const m = node.marks.find((x) => x.type.name === 'suggIns');
          if (!m || m.attrs.uid !== who.uid) all = false;
          return true;
        });
        return all;
      };
      const insertTracked = (view, from, to, text) => {
        const { state } = view;
        let tr = state.tr;
        const ins = myIns(state);
        if (from < to) {
          if (allMyIns(state, from, to)) {
            tr = tr.delete(from, to);
            tr = tr.insertText(text, from, from);
            tr = tr.addMark(from, from + text.length, ins);
          } else {
            tr = tr.insertText(text, to, to);
            tr = tr.addMark(to, to + text.length, ins);
            tr = tr.addMark(from, to, newDel(state));
            // dual mark would let the del swallow the caret — keep ins clean
            tr = tr.removeMark(to, to + text.length, state.schema.marks.suggDel);
          }
        } else {
          tr = tr.insertText(text, from, from);
          tr = tr.addMark(from, from + text.length, ins);
        }
        view.dispatch(tr.scrollIntoView());
        return true;
      };
      const deleteTracked = (view, from, to, caretAfter) => {
        const { state } = view;
        if (from >= to) return false;
        let tr = state.tr;
        if (allMyIns(state, from, to)) {
          tr = tr.delete(from, to); // undoing my own pending insert = typo fix
        } else {
          const existing = marksAt(state, from, 'suggDel') || marksAt(state, Math.min(to + 1, state.doc.content.size), 'suggDel');
          // extending an adjacent pending deletion keeps one sid
          tr = tr.addMark(from, to, existing || newDel(state));
        }
        view.dispatch(tr);
        // hop the caret over the struck text instead of eating it
        editor.commands.setTextSelection(caretAfter === 'before' ? from : to);
        return true;
      };

      return [
        new Plugin({
          key: suggestKey,
          props: {
            handleTextInput(view, from, to, text) {
              if (!isOn()) return false;
              return insertTracked(view, from, to, text);
            },
            handleKeyDown(view, event) {
              if (!isOn()) return false;
              const { state } = view;
              const { from, to, empty } = state.selection;
              if (event.key === 'Backspace') {
                if (!empty) return deleteTracked(view, from, to, 'before');
                const $from = state.selection.$from;
                if ($from.parentOffset === 0) return false; // block joins pass through
                return deleteTracked(view, from - 1, from, 'before');
              }
              if (event.key === 'Delete') {
                if (!empty) return deleteTracked(view, from, to, 'before');
                const $from = state.selection.$from;
                if ($from.parentOffset >= $from.parent.content.size) return false;
                return deleteTracked(view, from, from + 1, 'after');
              }
              return false;
            },
            handlePaste(view, event) {
              if (!isOn()) return false;
              const text = event.clipboardData && event.clipboardData.getData('text/plain');
              if (!text) return false; // nothing usable — let PM handle it
              const { from, to } = view.state.selection;
              insertTracked(view, from, to, text);
              return true; // rich paste degrades to tracked plain text
            },
            handleClickOn(view, pos, node, nodePos, event) {
              const el = event.target && event.target.closest && event.target.closest('ins[data-sugg], del[data-sugg]');
              if (!el) return false;
              const attrs = unpackMeta(el.getAttribute('data-sugg'));
              if (onOpenPopover) onOpenPopover({ sid: attrs.sid, attrs, anchor: el });
              return true;
            },
          },
        }),
      ];
    },
  });
}

/* ------------------------------------------------------------- popover --- */

/** Accept/Reject popover on a clicked suggestion. */
export function openSuggestionPopover({ editor, sid, attrs, anchor }) {
  document.querySelectorAll('.sugg-pop').forEach((el) => el.remove());
  const pop = document.createElement('div');
  pop.className = 'ui-pop sugg-pop';
  const when = attrs.ts ? new Date(attrs.ts).toLocaleString() : '';
  pop.innerHTML = `
    <div class="sugg-who"><span class="sugg-dot" style="background:${colorFor(attrs.uid)}"></span>
      <b>${(attrs.name || 'Someone')}</b> suggests this${when ? `<span class="ui-hint"> · ${when}</span>` : ''}</div>
    <div class="ui-pop-actions">
      <span class="spacer"></span>
      <button class="ui-btn" data-act="reject">Reject</button>
      <button class="ui-btn primary" data-act="accept">Accept</button>
    </div>`;
  document.body.appendChild(pop);
  const r = anchor.getBoundingClientRect();
  pop.style.left = Math.max(8, Math.min(r.left, innerWidth - pop.offsetWidth - 8)) + 'px';
  pop.style.top = Math.min(r.bottom + 6, innerHeight - pop.offsetHeight - 8) + 'px';
  let closed = false;
  const close = () => { if (!closed) { closed = true; pop.remove(); document.removeEventListener('pointerdown', onDown, true); } };
  const onDown = (e) => { if (!pop.contains(e.target)) close(); };
  setTimeout(() => document.addEventListener('pointerdown', onDown, true), 20);
  pop.addEventListener('click', (e) => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    resolveSuggestion(editor, sid, b.dataset.act === 'accept');
    close();
  });
}
