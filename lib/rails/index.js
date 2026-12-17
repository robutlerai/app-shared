/**
 * The rail for editors' comments: the one entry an app imports (TEAM-CHAT unit E0, 2026-12-15).
 *
 * WHAT THIS FOLDER IS. The flagship editors keep their comments inside the document. The project's discussion in
 * Chat is where comments belong, so that a reader can comment, a comment can be answered from Chat, and a link can
 * point at the place it is about. Each editor's move should be small, so what they have in common is here once: a
 * pin layer, a margin layer, place helpers, the store that answers the kit's old shapes from the discussion, the
 * move of the old comments, and the agent's comment commands.
 *
 * HOW IT RELATES TO THE CHAT PARTS. It draws with them (`/widgets/shared/chat/`, at their current pin; absolute, because an app bundle flattens shared files and a `../` path would leave it) and never changes them.
 * `chat` below is that module, so an app that loaded the rail has the parts without a second import.
 *
 * LOADING. new URL(`./index.js`, import.meta.url).href in the portal's tree; `@shared/rails/index.js` for an app that pins
 * the library. Every import in the folder is relative and carries the same `?v=`: it is a cache key, and mixed
 * numbers load two copies. IMPORTING DOES NO WORK: no node, no fetch, no timer, no call to the host.
 *
 * OFF UNLESS THE APP ASKS. Nothing here runs for an app whose switch is off (switch.js).
 */
import * as chat from '../chat/index.js';

export const RAILS_VERSION = '4';
export { chat };

export { RAILS_META, RAILS_META_ON, railsSwitch } from './switch.js';
export * from './places.js';
export { colorOf, connectRail, msgOf, railStore, recordOf } from './store.js';
export { mountPins } from './pins.js';
export { mountMargin, packCards } from './margin.js';
export { askNewer, fromFileText, moveId, moveToChat, movedMark, newerOf, noteText, offerNewer, readFileComments } from './move.js';
export { COMMENT_COMMANDS, commentCommands, registerCommentCommands } from './commands.js';
export { RAIL_TEXT_KEYS, RAIL_WORDS, railTexts, railWords, say, sayCount } from './texts.js';
export { putRailsCss, railsCss } from './css.js';
