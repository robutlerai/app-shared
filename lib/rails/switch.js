/**
 * The per-app switch of the rail (TEAM-CHAT unit E0, 2026-12-15).
 *
 * WHY A SWITCH. An editor keeps its comments in the document today. The rail puts them into the project's
 * discussion in Chat. Each app moves on its own, when its own checks are green, so each app has ONE switch and it
 * is OFF until somebody turns it on.
 *
 * WHERE IT IS. One line in the app's hand-written shell (`public/widgets/<type>/index.html`):
 *
 *     <meta name="robutler:widget:discussion" content="v1" />
 *
 * The shell is the frame's own document, so the app reads the line here. The seed reads the SAME line
 * (scripts/seed-system-widgets.ts, `seedManifestJson`) and writes `_meta.ui.discussion = { v: 1, knowsMoved: true }`
 * into the app's manifest, which is what the server asks for before a project may be moved. One line, two readers,
 * so the frame and the server cannot disagree about whether this version of the app knows a moved project.
 *
 * ABSENT IS OFF, and so is anything that is not exactly `v1`: an app that is off loads nothing of this folder and
 * never calls `host.discussion`.
 */
export const RAILS_META = 'robutler:widget:discussion';
export const RAILS_META_ON = 'v1';

/** Is the switch on in this document. Never throws. */
export function railsSwitch(doc) {
  try {
    const d = doc || globalThis.document;
    if (!d || typeof d.querySelectorAll !== 'function') return false;
    for (const m of Array.from(d.querySelectorAll('meta[name]'))) {
      if (m.getAttribute('name') === RAILS_META) return String(m.getAttribute('content') || '').trim() === RAILS_META_ON;
    }
    return false;
  } catch {
    return false;
  }
}
