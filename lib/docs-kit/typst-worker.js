/**
 * Typst compile worker (D1) — the compiler runs OFF the widget's main thread
 * so a pathological source can be killed with worker.terminate() while the
 * document stays editable and the collab session stays connected. The
 * supervisor in paper.js owns the queue, the watchdog and the respawn; this
 * side is deliberately dumb: one job at a time, engine cached across jobs,
 * rebuilt when the CJK script set grows (the font book is sealed at first
 * compile).
 *
 * Protocol (postMessage):
 *   in:  { id, op: 'svg' | 'pdf', source, scripts: string[],
 *          shadows: [{ path, data: ArrayBuffer }] }
 *   out: { id, ok: true, svg?, pdf? (transferred) } | { id, ok: false, error }
 *
 * The shadow FS is repopulated on EVERY job — the engine may have been
 * respawned or rebuilt between jobs, and per-job repopulation is what makes
 * terminate() safe (nothing depends on surviving worker state).
 */
import { bootTypst } from './typst-boot.js';

let engine = null; // { scripts: Set, fonts: Set, promise }

// D5: the engine cache key is the FACE SET (CJK scripts + declared family
// TTF urls), not the script set alone — the font book is sealed at first
// compile, so a document declaring a new family gets a rebuilt engine.
function ensure(scriptKeys, fontUrls) {
  const wantS = new Set(scriptKeys || []);
  const wantF = new Set(fontUrls || []);
  if (engine
    && [...wantS].every((k) => engine.scripts.has(k))
    && [...wantF].every((u) => engine.fonts.has(u))) return engine.promise;
  const scripts = new Set([...(engine ? engine.scripts : []), ...wantS]);
  const fonts = new Set([...(engine ? engine.fonts : []), ...wantF]);
  const next = { scripts, fonts, promise: bootTypst(scripts, [...fonts]) };
  engine = next;
  next.promise.catch(() => { if (engine === next) engine = null; });
  return next.promise;
}

self.onmessage = async (ev) => {
  const { id, op, source, scripts, fonts, shadows } = ev.data || {};
  try {
    const $typst = await ensure(scripts, fonts);
    for (const s of shadows || []) {
      await $typst.mapShadow(s.path, s.data instanceof Uint8Array ? s.data : new Uint8Array(s.data));
    }
    if (op === 'pdf') {
      const pdf = await $typst.pdf({ mainContent: source });
      if (!pdf) throw new Error('PDF compile failed');
      self.postMessage({ id, ok: true, pdf }, [pdf.buffer]);
    } else {
      const svg = await $typst.svg({ mainContent: source });
      self.postMessage({ id, ok: true, svg });
    }
  } catch (e) {
    let error = '';
    try { error = String((e && e.message) || e); } catch (_) { error = 'compile failed'; }
    self.postMessage({ id, ok: false, error });
  }
};
