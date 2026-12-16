/**
 * The box a note is written in.
 *
 * One line that grows, with the app's slot button, `@` and send. No paperclip: this API carries no files.
 *
 * WHAT IS IN THE BOX is words and chips, nothing else. A chip is a place (`[p1~...]` in the text that is sent, and
 * counted as written toward the 2,000). Chips come from three doors, all the APP'S: `#` lists the app's things
 * (`slot.things`), the slot button picks one, and `put(place)` adds one from outside (while picking is on, the
 * app adds a chip per press on its own canvas until Escape). `@` lists people (`people`), unless `at: false`.
 * Pasted text comes in as letters only; an address of a place among them becomes a chip. Formatting commands of
 * the browser are refused, so the box can never hold markup of its own.
 *
 * THE REFUSAL LINE HAS ITS ROOM INSIDE THE ROW. The box is one row of 40 px. A refusal is said in words in a line
 * under the text, INSIDE those 40 px (the text gives up its padding while the line shows), so it does not move the
 * app's card under the person's hands; what was typed stays. With nothing to say the line is hidden.
 *
 * LETTERS ONLY. The box is `contenteditable="plaintext-only"` where the browser knows it, which
 * also closes the editing commands that the paste, drop and format refusals below do not see; elsewhere `true`.
 *
 * ONE ID PER DRAFT. The `clientId` of a note is made when the draft is first sent and kept until that send is
 * answered with a yes, so "send again" after a lost answer can never write the note twice. Drafts are kept by
 * `draftKey` for as long as the page lives (what must survive a reload is the source's, see `frameSource`).
 *
 * Keys: Enter sends, Shift+Enter breaks the line, Backspace takes a chip whole, Escape closes the list of
 * suggestions, then ends picking, and only then is left to whoever is outside (the thread closes).
 */
import { attr, clear, el, fill, icon, text } from './dom.js';
import { placeChip } from './chip.js';
import { avatar } from './message.js';
import { b64urlField, cleanText, isPlace, placeOfAddress, piecesOf, TEXT_MAX, TEXT_PLACES_MAX } from './pieces.js';
import { fmt, num, refusalText } from './texts.js';

const drafts = new Map();
const DRAFTS_MAX = 50;
const TOKEN = /(^|\s)([#@])([^\s#@[\]]{0,40})$/;

/** A new id for a note: 16 random bytes, in the letters a `clientId` may have. */
export function newClientId() {
  const b = new Uint8Array(16);
  globalThis.crypto.getRandomValues(b);
  return `c${b64urlField(b)}`;
}

/** The text a box holds: words as written, a chip as `[place]`, a line break of the browser as a line end. */
function read(node) {
  let out = '';
  for (const c of Array.from(node.childNodes)) {
    if (c.nodeType === 3) out += c.data;
    else if (c.nodeType !== 1) continue;
    else if (c.getAttribute('data-place')) out += `[${c.getAttribute('data-place')}]`;
    else if (c.tagName === 'BR') out += '\n';
    else {
      const inner = read(c);
      out += (out && !out.endsWith('\n') ? '\n' : '') + inner;
    }
  }
  return out;
}

export function mountComposer(into, opts) {
  let o = { ...(opts || {}) };
  const doc = into.ownerDocument;
  let dead = false;
  let busy = false;
  let picking = false;
  let menu = null; // { kind: '#' | '@', node, from, to, items, at }
  let asked = 0;
  let hint = '';
  let saying = false; // the line under the text says something
  let near = false; // the count of letters shows
  let own = null; // the draft of a box that was given no draftKey
  let kept = null; // the caret as it was when the box was last left

  const input = el('div', { doc, class: 'rc-input', contenteditable: 'plaintext-only', role: 'textbox', 'aria-multiline': 'true', spellcheck: 'true', enterkeyhint: 'send', dir: 'auto', 'data-empty': '1' });
  const list = el('ul', { doc, class: 'rc-menu', role: 'listbox', hidden: true });
  const words = el('span', { doc, class: 'rc-refusal-words' });
  const count = el('span', { doc, class: 'rc-refusal-count', hidden: true });
  // an older browser reads an unknown value as "not editable": there the box is `true`
  if ('contentEditable' in input && input.contentEditable !== 'plaintext-only') attr(input, 'contenteditable', 'true');
  const line = el('p', { doc, class: 'rc-refusal', role: 'status', 'aria-live': 'polite', hidden: true }, words, count);
  const slotBtn = el('button', { doc, type: 'button', class: 'rc-mark rc-slot', hidden: true });
  const atBtn = el('button', { doc, type: 'button', class: 'rc-mark rc-at' }, icon('at-sign', { doc }));
  const sendBtn = el('button', { doc, type: 'button', class: 'rc-mark rc-send', disabled: true }, icon('send', { doc }));
  const root = el('div', { doc, class: 'rc rc-composer' }, list, el('div', { doc, class: 'rc-box' }, input, slotBtn, atBtn, sendBtn), line);

  const slot = () => (o.slot && typeof o.slot === 'object' ? o.slot : {});
  const key = () => (typeof o.draftKey === 'string' && o.draftKey ? o.draftKey : null);
  const draft = () => {
    const k = key();
    if (!k) return (own = own || { text: '', clientId: null });
    if (!drafts.has(k)) {
      if (drafts.size >= DRAFTS_MAX) drafts.delete(drafts.keys().next().value);
      drafts.set(k, { text: '', clientId: null });
    }
    return drafts.get(k);
  };
  const value = () => cleanText(read(input));
  const chips = () => input.querySelectorAll('[data-place]').length;

  /** The line shows only while it says something; the row keeps its height either way (css.js `data-said`). */
  function room() {
    const on = saying || near;
    attr(line, 'hidden', !on);
    attr(root, 'data-said', on ? '1' : null);
  }

  function say(sentence) {
    hint = '';
    saying = !!sentence;
    fill(words, sentence || '');
    attr(words, 'title', sentence || null); // one line in a narrow card: the whole sentence is still there
    attr(line, 'data-tone', null);
    room();
  }

  function refresh() {
    const v = value();
    const n = Array.from(v).length;
    attr(input, 'data-empty', read(input) === '' || read(input) === '\n' ? '1' : null);
    near = n > TEXT_MAX - 200;
    attr(count, 'hidden', !near);
    attr(count, 'data-over', n > TEXT_MAX ? '1' : null);
    fill(count, near ? `${num(o.texts, n)} / ${num(o.texts, TEXT_MAX)}` : '');
    room();
    attr(sendBtn, 'disabled', busy || !v);
    draft().text = v;
  }

  function dress() {
    const placeholder = fmt(o.texts, o.thread ? 'composer.reply' : 'composer.first');
    attr(root, 'data-size', o.size === 'small' ? 'small' : 'full');
    attr(input, 'data-placeholder', placeholder);
    attr(input, 'aria-label', placeholder);
    attr(atBtn, 'hidden', o.at === false || typeof o.people !== 'function');
    attr(atBtn, 'aria-label', fmt(o.texts, 'composer.mention'));
    attr(atBtn, 'title', fmt(o.texts, 'composer.mention'));
    attr(sendBtn, 'aria-label', fmt(o.texts, 'composer.send'));
    attr(sendBtn, 'title', fmt(o.texts, 'composer.send'));
    attr(list, 'aria-label', fmt(o.texts, 'composer.suggestions'));
    const b = slot().button && typeof slot().button === 'object' ? slot().button : null;
    const label = b && typeof b.label === 'string' && b.label.trim() ? Array.from(b.label).slice(0, 60).join('') : fmt(o.texts, 'composer.pick');
    attr(slotBtn, 'hidden', !b);
    attr(slotBtn, 'aria-label', label);
    attr(slotBtn, 'title', label);
    attr(slotBtn, 'aria-pressed', b && pickFn() ? String(picking) : null);
    fill(slotBtn, icon(b ? b.icon : null, { doc, fallback: 'crosshair' }));
  }

  /**
   * Where the caret stands in words: the text node and the offset in it. After an insert the browser reports the
   * caret in the box itself, behind a child; when that child is words, this is the end of those words.
   */
  function caretInWords(r) {
    if (!r || !r.collapsed) return null;
    let node = r.startContainer;
    let at = r.startOffset;
    if (node === input && at > 0 && input.childNodes[at - 1].nodeType === 3) {
      node = input.childNodes[at - 1];
      at = node.data.length;
    }
    return node.nodeType === 3 ? { node, at } : null;
  }

  const inBox = (r) => !!r && input.contains(r.startContainer) && input.contains(r.endContainer);

  /**
   * The caret, when it is inside the box; else where it was when the box was last left (a press on the slot button
   * or on `@` takes the focus, and a chip must still land where the person was writing).
   */
  function caret() {
    const sel = doc.getSelection ? doc.getSelection() : null;
    const r = sel && sel.rangeCount ? sel.getRangeAt(0) : null;
    if (inBox(r)) return r;
    return inBox(kept) ? kept : null;
  }

  /**
   * Focus the box without losing the caret. Browsers differ on where the caret lands when an editable element is
   * focused from code (some put it at the start), so it is put back where it was.
   */
  function focusBox() {
    const r = caret();
    const keep = r ? r.cloneRange() : null;
    if (doc.activeElement !== input) input.focus();
    if (keep) place(keep);
  }

  function place(r) {
    const sel = doc.getSelection ? doc.getSelection() : null;
    if (!sel) return;
    sel.removeAllRanges();
    sel.addRange(r);
  }

  /**
   * Put words and chips where the caret is (or at the end), in place of what is selected, and leave the caret after
   * them. Words that land in words are written INTO that text node, as typing would, so a token like `@pri` is never
   * split over two nodes.
   */
  function insert(nodes, range) {
    let r = range || caret();
    if (!r) {
      r = doc.createRange();
      r.selectNodeContents(input);
      r.collapse(false);
    }
    r.deleteContents();
    let rest = nodes;
    const w = typeof rest[0] === 'string' ? caretInWords(r) : null;
    if (w) {
      w.node.insertData(w.at, rest[0]);
      r = doc.createRange();
      r.setStart(w.node, w.at + rest[0].length);
      r.collapse(true);
      rest = rest.slice(1);
    }
    let last = null;
    for (const n of rest) {
      const node = typeof n === 'string' ? text(n, doc) : n;
      if (last) last.parentNode.insertBefore(node, last.nextSibling);
      else r.insertNode(node);
      last = node;
    }
    if (last) {
      r = doc.createRange();
      r.setStartAfter(last);
      r.collapse(true);
    }
    place(r);
    refresh();
  }

  const chip = (p) => placeChip(p, { chipOf: o.chipOf, texts: o.texts, still: true });

  /** Add a chip for a place where the caret is. False, with the reason in words, when it cannot be added. */
  function put(p, range) {
    if (dead || !isPlace(p)) return false;
    if (chips() >= TEXT_PLACES_MAX) {
      say(fmt(o.texts, 'limit.places', { max: num(o.texts, TEXT_PLACES_MAX) }));
      return false;
    }
    insert([chip(p), ' '], range);
    return true;
  }

  /** Words from outside the box (a paste): letters only; an address of a place among them becomes a chip. */
  function insertWords(raw) {
    const clean = cleanText(String(raw)).slice(0, TEXT_MAX * 4);
    const nodes = [];
    let left = TEXT_PLACES_MAX - chips();
    let run = '';
    for (const part of clean.split(/(\s+)/)) {
      const p = left > 0 ? placeOfAddress(part) : null;
      if (p) {
        if (run) nodes.push(run);
        run = '';
        nodes.push(chip(p));
        left -= 1;
      } else run += part;
    }
    if (run) nodes.push(run);
    if (nodes.length) insert(nodes);
  }

  function setText(t) {
    clear(input);
    for (const p of piecesOf(t)) {
      if (p.type === 'place') input.appendChild(chip(p.place));
      else input.appendChild(text(p.type === 'mention' ? `@${p.handle}` : p.text, doc));
    }
    refresh();
  }

  const pickFn = () => (typeof o.onPicking === 'function' ? o.onPicking : typeof slot().onPicking === 'function' ? slot().onPicking : null);

  /** Picking on or off. While it is on the app calls `put(place)` for every press on its own canvas. */
  function setPicking(on) {
    const next = on === true;
    if (dead || next === picking) return;
    picking = next;
    dress();
    if (picking) {
      fill(words, fmt(o.texts, 'composer.picking'));
      attr(line, 'data-tone', 'hint');
      hint = 'picking';
      saying = true;
      room();
    } else if (hint === 'picking') say('');
    const fn = pickFn();
    if (fn) {
      try {
        fn(picking);
      } catch {
        /* the app's own fault stays the app's */
      }
    }
  }

  // ---- the list of suggestions: `#` the app's things, `@` people ----
  function closeMenu() {
    menu = null;
    asked += 1;
    clear(list);
    attr(list, 'hidden', true);
    attr(input, 'aria-expanded', null);
  }

  function drawMenu() {
    clear(list);
    menu.items.forEach((it, i) => {
      const row =
        menu.kind === '#'
          ? el('li', { doc, class: 'rc-opt', role: 'option', 'aria-selected': String(i === menu.at) }, icon(it.icon, { doc }), el('span', { doc, class: 'rc-opt-name', dir: 'auto' }, it.name), it.kind ? el('span', { doc, class: 'rc-opt-kind' }, it.kind) : null)
          : el('li', { doc, class: 'rc-opt', role: 'option', 'aria-selected': String(i === menu.at) }, avatar(it), el('span', { doc, class: 'rc-opt-name', dir: 'auto' }, it.name), el('span', { doc, class: 'rc-opt-kind' }, `@${it.handle}`));
      // mousedown, not click: the box must keep the caret the token was typed at
      row.addEventListener('mousedown', (e) => {
        e.preventDefault();
        menu.at = i;
        pick();
      });
      list.appendChild(row);
    });
    if (!menu.items.length) list.appendChild(el('li', { doc, class: 'rc-opt', role: 'option', 'aria-disabled': 'true' }, fmt(o.texts, 'composer.none')));
    attr(list, 'hidden', false);
    attr(input, 'aria-expanded', 'true');
  }

  const one = (v, max) => Array.from(typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '').slice(0, max).join('');

  function updateMenu() {
    const w = caretInWords(caret());
    const node = w ? w.node : null;
    const m = node ? TOKEN.exec(node.data.slice(0, w.at)) : null;
    const kind = m ? m[2] : null;
    const ask = kind === '#' ? slot().things : kind === '@' && o.at !== false ? o.people : null;
    if (!m || typeof ask !== 'function') {
      if (menu) closeMenu();
      return;
    }
    const mine = ++asked;
    const from = w.at - m[3].length - 1;
    Promise.resolve()
      .then(() => ask(m[3]))
      .catch(() => [])
      .then((found) => {
        if (dead || mine !== asked) return;
        const rows = (Array.isArray(found) ? found : []).filter((x) => x && typeof x === 'object');
        const items =
          kind === '#'
            ? rows.filter((x) => isPlace(x.place)).map((x) => ({ place: x.place, name: one(x.name, 120), kind: one(x.kind, 40), icon: typeof x.icon === 'string' ? x.icon : null })).filter((x) => x.name)
            : rows.filter((x) => typeof x.handle === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(x.handle)).map((x) => ({ id: x.id, handle: x.handle, name: one(x.name, 120), kind: x.kind === 'agent' ? 'agent' : 'person' }));
        menu = { kind, node, from, to: w.at, items: items.slice(0, 8), at: 0 };
        drawMenu();
      });
  }

  function pick() {
    const it = menu && menu.items[menu.at];
    if (!it) return;
    const { kind, node, from, to } = menu;
    closeMenu();
    if (!input.contains(node) || node.data.length < to) return;
    const r = doc.createRange();
    r.setStart(node, from);
    r.setEnd(node, to);
    if (kind === '#') put(it.place, r);
    else insert([`@${it.handle} `], r);
    focusBox();
  }

  // ---- sending ----
  async function send() {
    if (dead || busy) return;
    const v = value();
    if (!v) return;
    if (Array.from(v).length > TEXT_MAX) return say(fmt(o.texts, 'limit.text', { max: num(o.texts, TEXT_MAX) }));
    if (chips() > TEXT_PLACES_MAX) return say(fmt(o.texts, 'limit.places', { max: num(o.texts, TEXT_PLACES_MAX) }));
    const d = draft();
    if (!d.clientId) d.clientId = newClientId();
    const args = { text: v, clientId: d.clientId };
    busy = true;
    closeMenu();
    say('');
    attr(root, 'aria-busy', 'true');
    refresh();
    let a = null;
    try {
      if (typeof o.thread === 'string' && o.thread) a = await o.source.answer({ thread: o.thread, ...args });
      else if (o.new && typeof o.new === 'object') a = await o.source.add({ grp: o.new.grp, targets: o.new.targets, ...(o.new.threadId ? { threadId: o.new.threadId } : {}), ...args });
      else a = { ok: false, code: 'not_found' };
    } catch {
      a = null;
    }
    if (dead) return;
    busy = false;
    attr(root, 'aria-busy', null);
    if (a && a.ok === true && a.note) {
      // The draft is done either way: the next send gets a new id.
      if (key()) drafts.delete(key());
      own = null;
      // `repeated` with other words: an earlier send of this draft DID arrive (its answer was lost) and the person
      // has written on since. The note that exists is shown; what is in the box now stays, as a new draft, and
      // is never dropped without a word.
      const earlier = a.repeated === true && typeof a.note.text === 'string' && a.note.text !== v;
      if (earlier) {
        refresh();
        say(fmt(o.texts, 'composer.alreadySent'));
      } else setText('');
      if (picking) setPicking(false);
      if (typeof o.onSent === 'function') o.onSent(a.note, a);
      return;
    }
    // The answer was lost and the source keeps the note under this draft's id (frameSource, "not sent"). Whoever
    // shows kept notes (the thread part) takes it from here; the box is free for the next note. Without such a
    // listener the words stay in the box: the same id goes out again and can never write twice.
    if (a && a.unsent === true && a.note && typeof o.onUnsent === 'function') {
      if (key()) drafts.delete(key());
      own = null;
      setText('');
      if (picking) setPicking(false);
      o.onUnsent(a.note, a);
      return;
    }
    refresh();
    say(refusalText(o.texts, a));
  }

  // ---- keys and the browser's own editing ----
  input.addEventListener('keydown', (e) => {
    if (e.isComposing) return;
    if (menu) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const n = menu.items.length;
        if (n) menu.at = (menu.at + (e.key === 'ArrowDown' ? 1 : n - 1)) % n;
        drawMenu();
        return;
      }
      if ((e.key === 'Enter' || e.key === 'Tab') && menu.items.length) {
        e.preventDefault();
        pick();
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        closeMenu();
        return;
      }
    }
    if (e.key === 'Escape' && picking) {
      e.preventDefault();
      e.stopPropagation();
      setPicking(false);
      return;
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      send();
      return;
    }
    if (e.key === 'Backspace') {
      // Backspace takes a chip whole: the caret stands right after one (in the box itself, or at the start of the words after it).
      const r = caret();
      if (!r || !r.collapsed) return;
      const c = r.startContainer;
      // an empty text node between the chip and the caret is not something to delete first
      let before = c === input ? input.childNodes[r.startOffset - 1] : c.nodeType === 3 && r.startOffset === 0 && c.parentNode === input ? c.previousSibling : null;
      while (before && before.nodeType === 3 && before.data === '') before = before.previousSibling;
      if (before && before.nodeType === 1 && before.getAttribute('data-place')) {
        e.preventDefault();
        input.removeChild(before);
        refresh();
      }
    }
  });
  input.addEventListener('beforeinput', (e) => {
    const t = typeof e.inputType === 'string' ? e.inputType : '';
    if (t.startsWith('format') || t === 'insertFromDrop' || t === 'insertLink') e.preventDefault();
  });
  input.addEventListener('paste', (e) => {
    e.preventDefault();
    const data = e.clipboardData && typeof e.clipboardData.getData === 'function' ? e.clipboardData.getData('text/plain') : '';
    if (data) insertWords(data);
  });
  input.addEventListener('drop', (e) => e.preventDefault());
  input.addEventListener('input', () => {
    if (hint !== 'picking') say('');
    refresh();
    updateMenu();
  });
  input.addEventListener('blur', () => {
    const sel = doc.getSelection ? doc.getSelection() : null;
    const r = sel && sel.rangeCount ? sel.getRangeAt(0) : null;
    if (inBox(r)) kept = r.cloneRange();
    if (menu) closeMenu();
  });
  root.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && picking && !e.defaultPrevented) {
      e.preventDefault();
      e.stopPropagation();
      setPicking(false);
    }
  });
  sendBtn.addEventListener('click', () => send());
  atBtn.addEventListener('click', () => {
    focusBox();
    const w = caretInWords(caret());
    const c = w ? w.node.data.slice(0, w.at) : read(input);
    insert([c && !/\s$/.test(c) ? ' @' : '@']);
    updateMenu();
  });
  slotBtn.addEventListener('click', async () => {
    const b = slot().button;
    if (!b) return;
    if (pickFn()) return setPicking(!picking);
    if (typeof b.press !== 'function') return;
    let p = null;
    try {
      p = await b.press();
    } catch {
      p = null;
    }
    if (!dead && p != null) {
      if (!put(p)) {
        if (!isPlace(p)) say(fmt(o.texts, 'refusal.bad_place'));
      } else focusBox();
    }
  });

  dress();
  setText(draft().text || '');
  into.appendChild(root);

  return {
    update(next) {
      if (dead) return;
      const was = key();
      const d = draft();
      o = { ...o, ...(next || {}) };
      dress();
      const k = key();
      if (k !== was && k && o.carry === true && value()) {
        // the same box goes on under another key: its draft moves, and the caret stays where it is
        drafts.delete(was);
        drafts.set(k, d);
      } else if (k !== was) return setText(draft().text || '');
      refresh();
    },
    destroy() {
      if (dead) return;
      if (picking) setPicking(false);
      dead = true;
      closeMenu();
      if (root.parentNode) root.parentNode.removeChild(root);
    },
    put: (p) => put(p),
    setPicking,
    focus: focusBox,
    /** The text as it would be sent now. */
    value,
    /** Send what is in the box, as Enter does. */
    send,
    /** For tests and demo pages: put words into the box as if typed. */
    type(t) {
      insert([String(t)]);
      updateMenu();
    },
    /** Show a sentence in the refusal line (the thread part uses it for a refusal that came from outside the box). */
    say,
  };
}
