/**
 * Image upload — paste, drag-drop, and an Upload button in the figure flow.
 *
 * Storage (ADR-0022): `host.content.put(file, {name})` writes a NAME-addressed
 * file into the open PROJECT folder; the markdown keeps a stable
 * `content://<name>` src so the image survives Save-as / Share / clone (the
 * cloned folder keeps the same-named file — zero rewrite). A resolver turns
 * those into object URLs for display (`host.content.get(name)` → Blob). Drops
 * insert instantly with a local preview; the src swaps to content:// when the
 * upload lands. Legacy `content://<uuid>` srcs still resolve (get is id-or-name).
 */
import FileHandler from '@tiptap/extension-file-handler';

const PREFIX = 'content://';
const cache = new Map(); // id → { blob, url }
const inflight = new Map(); // id → Promise (dedup concurrent resolves)

/**
 * Seed the resolver cache with a blob we already hold (an agent-inserted or
 * just-uploaded figure). This decouples display from a network `host.content.get`
 * — so a fresh figure renders instantly AND survives a content-scope miss (the
 * bytes are in hand). The durable `content://<key>` src still round-trips on
 * reload via `get` (retried below).
 */
export function primeContent(key, blob) {
  if (!key || !blob || cache.has(key)) return;
  try { cache.set(key, { blob, url: URL.createObjectURL(blob) }); } catch (_) { /* ignore */ }
}

export async function resolveContent(id) {
  if (cache.has(id)) return cache.get(id);
  if (inflight.has(id)) return inflight.get(id);
  // Retry with backoff: a just-saved/rebound doc can `get` before its project
  // folder is reachable (a transient null), which used to strand the figure as
  // permanently broken. ~3s of retries rides out that race; a genuine
  // cross-scope miss still ends in a throw (the image really is unreachable).
  const p = (async () => {
    let lastErr = null;
    for (let i = 0; i < 4; i++) {
      try {
        const blob = await window.host.content.get(id);
        if (blob) { const rec = { blob, url: URL.createObjectURL(blob) }; cache.set(id, rec); return rec; }
        lastErr = new Error('content missing');
      } catch (e) { lastErr = e; }
      if (i < 3) await new Promise((r) => setTimeout(r, 350 * (i + 1)));
    }
    throw lastErr || new Error('content missing');
  })();
  inflight.set(id, p);
  try { return await p; } finally { inflight.delete(id); }
}

/** Swap content:// img srcs for object URLs as the view renders them.
 * Matches BOTH a raw `src="content://…"` (legacy/static HTML) and the
 * NodeView's `data-content-src` stash (which never touches the live src, so
 * the browser never attempts the unfetchable scheme). */
export function installContentImgResolver(editor) {
  const fix = () => {
    editor.view.dom.querySelectorAll(`img[src^="${PREFIX}"], img[data-content-src^="${PREFIX}"]`).forEach((img) => {
      const raw = img.getAttribute('src') || '';
      const ref = raw.startsWith(PREFIX) ? raw : img.dataset.contentSrc || '';
      const id = ref.slice(PREFIX.length);
      // already swapped for this id (src is a live blob/https URL) → done
      if (!id || (img.dataset.contentId === id && raw && !raw.startsWith(PREFIX))) return;
      img.dataset.contentId = id;
      resolveContent(id)
        .then((rec) => { img.src = rec.url; img.classList.remove('img-broken'); })
        .catch(() => img.classList.add('img-broken'));
    });
  };
  const mo = new MutationObserver(fix);
  mo.observe(editor.view.dom, { childList: true, subtree: true, attributes: true, attributeFilter: ['src', 'data-content-src'] });
  fix();
  return () => mo.disconnect();
}

/** Insert image files as figures: instant local preview → content:// swap. */
export async function uploadImageFiles(editor, files, pos) {
  const images = [...(files || [])].filter((f) => /^image\//.test(f.type));
  if (!images.length) return;
  const { toast } = await import('./ui.js');
  for (const file of images) {
    const tempUrl = URL.createObjectURL(file);
    const label = 'fig' + Math.random().toString(36).slice(2, 7);
    const attrs = { src: tempUrl, caption: file.name.replace(/\.[a-z0-9]+$/i, ''), label };
    const chain = editor.chain().focus();
    (pos != null
      ? chain.insertContentAt(pos, { type: 'docFigure', attrs })
      : chain.insertContent({ type: 'docFigure', attrs })).run();
    pos = null; // subsequent files follow the caret
    if (!window.host || !window.host.content || !window.host.content.put) {
      toast('Upload unavailable here — image is preview-only');
      continue;
    }
    try {
      // Unique, human-ish NAME inside the project folder (ADR-0022): the doc
      // references this name, which travels on clone/share.
      const safe = (file.name || 'image').replace(/[^\w.\-]+/g, '_').slice(0, 80);
      const fileKey = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}-${safe}`;
      // The put crosses the bridge to the portal API — a dev-server restart or
      // an auth-race hiccup fails a single attempt transiently. Retry briefly
      // before declaring the image local-only; the preview stays either way.
      let lastErr = null;
      let stored = false;
      for (let i = 0; i < 3 && !stored; i++) {
        try {
          await window.host.content.put(file, { name: fileKey, mime: file.type });
          stored = true;
        } catch (e) {
          lastErr = e;
          if (i < 2) await new Promise((r) => setTimeout(r, 700 * (i + 1)));
        }
      }
      if (!stored) throw lastErr || new Error('upload failed');
      cache.set(fileKey, { blob: file, url: tempUrl }); // the preview IS the content
      // swap the node's src to the durable content://<name> form
      editor.state.doc.descendants((n, p) => {
        if (n.type.name === 'docFigure' && n.attrs.src === tempUrl) {
          editor.view.dispatch(editor.state.tr.setNodeMarkup(p, undefined, { ...n.attrs, src: PREFIX + fileKey }));
          return false;
        }
        return true;
      });
    } catch (e) {
      toast('Image not saved (' + ((e && e.message) || 'upload failed') + ') — it shows here but will not survive reload. Try pasting again.');
    }
  }
}

/** Tiptap extension: paste + drop of image files. */
export function createFileHandler() {
  return FileHandler.configure({
    allowedMimeTypes: ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/svg+xml'],
    onDrop: (editor, files, pos) => { uploadImageFiles(editor, files, pos); },
    onPaste: (editor, files) => { uploadImageFiles(editor, files, null); },
  });
}

/** Open a file picker and insert the chosen images (figure-flow Upload). */
export function pickAndUpload(editor) {
  const inp = document.createElement('input');
  inp.type = 'file';
  inp.accept = 'image/*';
  inp.multiple = true;
  inp.onchange = () => { if (inp.files && inp.files.length) uploadImageFiles(editor, [...inp.files], null); };
  inp.click();
}

/** HTML export: object URLs die outside this page — inline them as data:. */
export async function inlineContentImages(htmlStr) {
  let out = String(htmlStr || '');
  for (const rec of cache.values()) {
    if (!out.includes(rec.url)) continue;
    const dataUrl = await new Promise((res, rej) => {
      const fr = new FileReader();
      fr.onload = () => res(fr.result);
      fr.onerror = rej;
      fr.readAsDataURL(rec.blob);
    }).catch(() => null);
    if (dataUrl) out = out.split(rec.url).join(dataUrl);
  }
  return out;
}
