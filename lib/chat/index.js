/**
 * The chat parts for app frames: the one entry an app imports.
 *
 * WHAT THIS IS. Shared parts that an app draws in ITS OWN frame, so a project's discussion looks and behaves the
 * same in every app. Nothing in this folder knows an app, and nothing in it is drawn by the host: the app mounts a
 * part into an element of its own and hands it a `ChatSource`.
 *
 * HOW AN APP LOADS IT. From the released root of the library `shared`: `/lib/shared/<root>/chat/index.js`. Every
 * import in the folder is relative, so the files work from any address they are served at together. Where an import
 * carries a `?v=` number, it is a cache key and must be the same at every import: mixed numbers load two copies.
 *
 * IMPORTING DOES NO WORK: no node, no fetch, no timer, no listener, nothing read from the document. The style sheet
 * is a string (`chatCss`) that the app puts into its document itself, or with `putCss(root)`.
 *
 * THE SOURCE OF A FRAME: `frameSource(host, { store })` over `host.discussion.*`, with the notes that were not sent
 * kept and sent again under their own id.
 */

/** Changes only when an export or the shape of one changes. */
export const CHAT_PARTS_VERSION = '7';

export * from './pieces.js';
export { ICONS, PLACE_ICON, iconPaths, pathData, reactionIcon } from './icons.js';
export { TOKENS, chatCss, partsCss, tokensCss } from './css.js';
export { attr, clear, el, fill, frag, icon, putCss, text } from './dom.js';
export { LOCALES, fallbackTexts, fmt, listText, loadTexts, num, plural, refusalText, timeText } from './texts.js';
export { CODES, LIMIT_NAMES, frameSource, isRefusal, memorySource } from './source.js';
export { askChip, forgetChips, placeChip, wordsOf } from './chip.js';
export { authorName, avatar, initialsOf, messageRow, textNodes, toneOf } from './message.js';
export { mountComposer, newClientId } from './composer.js';
export { mountThread } from './thread.js';
export { mountThreadList } from './thread-list.js';

/**
 * The agent part: `mountSteps`, `mountApproval`, `blocksOf`, `renderBlocks`, `agentCss`, `putAgentCss` and their
 * helpers, as ONE object. Not exported by name above on purpose: a thread without an agent must never load them, so
 * that it stays small. Call it when an agent's message is first drawn. The thread part does so by itself for an
 * agent's answer in a thread.
 */
export const loadAgentParts = () =>
  Promise.all([import('./steps.js'), import('./approval.js'), import('./blocks.js'), import('./agent-css.js')]).then(([steps, approval, blocks, css]) => ({ ...steps, ...approval, ...blocks, ...css }));
