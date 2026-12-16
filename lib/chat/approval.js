/**
 * The action of an agent's answer, and who approves it.
 *
 * ONE button in the soft accent with a lucide mark ("Draft the order"), and under it one muted sentence that names
 * who approves ("Asks Ana to approve. Nothing is ordered until a person approves.").
 *
 * THE BUTTON DECIDES NOTHING. It calls `onAct` and nothing else. Whether something is approved, by whom, and what
 * happens then is the host's (its own dialog and the server): an app's frame is untrusted, so a part drawn in it
 * must never be the thing that approves. The part does not even change its own state on a press: `state` comes from
 * the app, which has it from the host. While `onAct` is on its way (it may answer a promise) the button is not
 * pressable, so one press is one request.
 *
 * WORDS. `action.label` and `line` are the app's or the agent's words and are drawn as text. The sentence that
 * names who approves is the part's own, in the reader's language: "Asks {name} to approve.", then `line` (what
 * does not happen before: the app knows what its action does) or, without one, "Nothing is done until a person
 * approves.". No word about paying anybody: an approval is a person's yes, nothing else.
 */
import { attr, el, fill, icon } from './dom.js';
import { fmt } from './texts.js';

const STATES = new Set(['idle', 'waiting', 'approved', 'declined']);
const cut = (v, max) => (typeof v === 'string' ? Array.from(v.replace(/\s+/g, ' ').trim()).slice(0, max).join('') : '');

export function mountApproval(into, opts) {
  let o = { ...(opts || {}) };
  let dead = false;
  let busy = false;

  const act = el('button', { type: 'button', class: 'rc-btn rc-act', hidden: true });
  const line = el('p', { class: 'rc-line', dir: 'auto', role: 'status' });
  const root = el('div', { class: 'rc rc-approval', role: 'group' }, act, line);

  function sentence(state, name) {
    const own = cut(o.line, 300);
    if (state === 'idle') {
      const rest = own || fmt(o.texts, 'approval.nothing');
      return name ? `${fmt(o.texts, 'approval.asks', { name })} ${rest}` : rest;
    }
    return name ? fmt(o.texts, `approval.${state}`, { name }) : fmt(o.texts, `approval.${state}Any`);
  }

  function draw() {
    if (dead) return;
    const state = STATES.has(o.state) ? o.state : 'idle';
    const { action: given } = o; // the app's word for what the button does
    const action = given && typeof given === 'object' && cut(given.label, 80) ? given : null;
    const name = o.asks && typeof o.asks === 'object' ? cut(o.asks.name, 80) : '';
    attr(root, 'data-state', state);
    attr(root, 'data-size', o.size === 'small' ? 'small' : null);
    attr(act, 'hidden', !action);
    if (action) {
      fill(act, icon(action.icon, { fallback: 'file-text' }), cut(action.label, 80));
      // pressable only while nothing was asked yet; a waiting or decided action cannot be pressed again
      attr(act, 'disabled', busy || state !== 'idle' || typeof o.onAct !== 'function');
    }
    fill(line, sentence(state, name));
  }

  act.addEventListener('click', async () => {
    if (dead || busy || typeof o.onAct !== 'function' || (STATES.has(o.state) ? o.state : 'idle') !== 'idle') return;
    busy = true;
    draw();
    try {
      await o.onAct();
    } catch {
      /* the app's fault is the app's: the button is pressable again */
    }
    busy = false;
    draw();
  });

  into.appendChild(root);
  draw();

  return {
    update(next) {
      if (dead) return;
      o = { ...o, ...(next || {}) };
      draw();
    },
    destroy() {
      if (dead) return;
      dead = true;
      if (root.parentNode) root.parentNode.removeChild(root);
    },
  };
}
