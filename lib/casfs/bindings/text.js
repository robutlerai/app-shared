// bindings/text.js: the platform's `whole` binding for plain text (ADR 0069 section 5c, phase P1c, 2026-11-17).
//
// WHY THIS ONE IS A MODULE OF ITS OWN. Every other first-party format belongs to an app, and its binding is that
// app's own serialiser handed to the file-room hook (casfs/file-rooms.js). Plain text belongs to no app: the code
// editor, the notes and an agent's file tools all open the same `.txt`, so the platform ships the one way a text
// file becomes a Y.Doc and comes back. The room holds ONE Y.Text named `text`; the file is its UTF-8 bytes.
//
// The file is the record and the room is only its live layer, so both directions are total: `load` never throws on
// bytes that are not UTF-8 (they decode with replacement characters, and the person sees them), and `exportFile`
// writes exactly the text, with no BOM and no newline of its own.
//
// `Y` is passed in, never imported: a Y.Doc only merges with types from the SAME Yjs instance its provider uses.

export const TEXT_BINDING_ID = 'robutler/text';
export const TEXT_BINDING_VERSION = 1;
export const TEXT_ROOT = 'text';

/** Seed an EMPTY room from the file's bytes. The caller checks the room is empty and synced first (the sync gate). */
export function load(ydoc, bytes) {
  const text = ydoc.getText(TEXT_ROOT);
  if (text.length > 0) return false;
  const s = new TextDecoder('utf-8').decode(bytes || new Uint8Array(0));
  if (s) text.insert(0, s);
  return true;
}

/** The file's bytes for a checkpoint. */
export function exportFile(ydoc) {
  return new TextEncoder().encode(ydoc.getText(TEXT_ROOT).toString());
}

/** True when the room holds no document yet (a first open seeds it from the file). */
export function isEmpty(ydoc) {
  return ydoc.getText(TEXT_ROOT).length === 0;
}

/** What a checkpoint watches: the Yjs types whose change means "this file has unsaved edits". */
export function observeTargets(ydoc) {
  return [ydoc.getText(TEXT_ROOT)];
}
