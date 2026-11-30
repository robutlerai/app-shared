/**
 * Template shelf — custom document templates on the SHARED CID library
 * (shared/vector/library.js), the exact rail the vector editor's community
 * libraries ride: the blob is a public unlisted CAS row via
 * host.content.export, the index is a row in THIS app's app-scope KV via the
 * generic robutler/library-* fns (kv app:'rw'), private by default,
 * promote() shares with everyone using Docs. Nothing new server-side.
 *
 * The template PAYLOAD is the document's config layer: every flat dotted key
 * plus the `template` base binding — the LOOK travels, the content stays.
 * Installing resets the target document's config layer and writes the saved
 * keys, so a shelf template applies cleanly over whatever was there.
 */
import { createLibrary } from '../vector/library.js';
import { CONTENT_KEYS, DERIVED_KEYS } from './schema.js';
import { slugName } from './shelf-ops.js';

/** The document's shareable look: config keys + the base binding, never
 *  content (title/author/abstract/keywords/references) or derived state. */
export function templateKeys(fm) {
  const out = {};
  for (const [k, v] of Object.entries(fm || {})) {
    if (CONTENT_KEYS.includes(k) || DERIVED_KEYS.includes(k)) continue;
    out[k] = v;
  }
  return out;
}

/** Rasterize page 1 of the compiled SVG into a small PNG and store it as
 *  its own CAS row. Returns { cid, error } — a template without a thumbnail
 *  is still a template, but the failure is REPORTED, never swallowed (a
 *  silent null cost a debugging round live). */
export async function renderPreviewCid(svgText) {
  let inv = '';
  try {
    if (!svgText) return { cid: null, error: 'empty svg' };
    if (typeof document === 'undefined') return { cid: null, error: 'no DOM' };
    // The typst.ts svg is written for the preview pane's innerHTML (lenient
    // HTML parsing) and carries raw ampersands — <img> demands well-formed
    // XML and refuses it (xmlParseEntityRef, found live). Round-tripping
    // through the HTML parser + XMLSerializer canonicalizes it: entities get
    // escaped, the first <svg> is extracted whatever wraps it.
    let one = svgText;
    try {
      const lenient = new DOMParser().parseFromString(svgText, 'text/html');
      const el = lenient && lenient.querySelector('svg');
      if (el) {
        // foreignObject taints the rasterizing canvas in Chrome no matter
        // what it contains; the glyphs are real paths, so the visual loses
        // nothing by dropping it (it is typst.ts's selectable-text layer).
        const fos = Array.from(el.querySelectorAll('foreignObject'));
        for (const fo of fos) fo.remove();
        inv = ' [fo:' + fos.length
          + ' style:' + el.querySelectorAll('style').length
          + ' img:' + el.querySelectorAll('image').length + ']';
        // blob:/http image hrefs taint the rasterizing canvas (found live) —
        // inline each as a data: URI; an unreachable ref is dropped rather
        // than poisoning toDataURL for the whole thumbnail.
        const XLINK = 'http://www.w3.org/1999/xlink';
        for (const im of Array.from(el.querySelectorAll('image'))) {
          const href = im.getAttribute('href') || im.getAttributeNS(XLINK, 'href') || '';
          if (!href || href.startsWith('data:')) continue;
          try {
            const blob = await (await fetch(href)).blob();
            const du = await new Promise((res, rej) => {
              const fr = new FileReader();
              fr.onload = () => res(fr.result);
              fr.onerror = () => rej(new Error('read failed'));
              fr.readAsDataURL(blob);
            });
            im.setAttribute('href', du);
            if (im.hasAttributeNS(XLINK, 'href')) im.removeAttributeNS(XLINK, 'href');
          } catch (_) { im.remove(); }
        }
        one = new XMLSerializer().serializeToString(el);
      }
    } catch (_) { /* keep the raw text; the decode error below reports it */ }
    const img = new Image();
    const url = URL.createObjectURL(new Blob([one], { type: 'image/svg+xml' }));
    try {
      await new Promise((res, rej) => {
        img.onload = res;
        img.onerror = () => {
          // decode refused: surface the XML parser's own verdict + the root
          let why = '';
          try {
            const probe = new DOMParser().parseFromString(one, 'image/svg+xml');
            const pe = probe.querySelector('parsererror');
            if (pe) why = ' xml: ' + (pe.textContent || '').replace(/\s+/g, ' ').slice(0, 220);
          } catch (e2) { why = ' probe: ' + String((e2 && e2.message) || e2).slice(0, 120); }
          rej(new Error('svg decode failed ('
            + Math.round(svgText.length / 1024) + 'KB, '
            + (one === svgText ? 'no-split' : 'split') + ') head: '
            + one.slice(0, 130).replace(/\s+/g, ' ') + why));
        };
        img.src = url;
      });
    } finally { URL.revokeObjectURL(url); }
    const W = 240;
    const H = 340; // ~A-series page 1 crop from the stacked-pages render
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const g = canvas.getContext('2d');
    g.fillStyle = '#ffffff';
    g.fillRect(0, 0, W, H);
    const srcW = img.naturalWidth || img.width;
    if (!srcW) return { cid: null, error: 'svg decoded to zero width' };
    g.drawImage(img, 0, 0, srcW, srcW * (H / W), 0, 0, W, H);
    const dataUrl = canvas.toDataURL('image/png');
    const exp = await window.host.content.export(dataUrl, { name: 'template-preview.png', mime: 'image/png', visibility: 'public' });
    if (!exp || !exp.id) return { cid: null, error: 'content.export returned ' + JSON.stringify(exp && Object.keys(exp)) };
    return { cid: exp.id, error: null };
  } catch (e) { return { cid: null, error: String((e && e.message) || e) + inv }; }
}

export function createTemplateShelf({ kit, parseFrontmatter, updateFrontmatter }) {
  const shelf = createLibrary({
    metaGet: (k) => kit.meta.get(k),
    metaSet: (k, v) => kit.meta.set(k, v),
    // A published template is public, so it is credited to the handle, never to
    // the profile's real name (which is what displayName usually is).
    author: () => {
      const handle = kit.me && kit.me.username && String(kit.me.username).trim();
      return handle ? '@' + handle.replace(/^@/, '') : 'anon';
    },
    kinds: {
      template: {
        pack: async (ref) => {
          const fm = await parseFrontmatter(kit.meta.get('frontmatter') || '');
          const keys = templateKeys(fm);
          if (!Object.keys(keys).length) return { error: 'This document carries no custom look yet — style it first.' };
          // A document BOUND to this very template (template: <its slug>) has
          // no look of its own — saving it under the same name would replace
          // the entry with a self-reference (the resolver reports a cycle).
          if (typeof keys.template === 'string' && ref && ref.name
            && slugName(keys.template) === slugName(ref.name)) {
            return { error: 'This document is bound to "' + ref.name + '" by name — save under a different name, or apply the template as a copy first.' };
          }
          const data = { v: 1, keys };
          if (ref && ref.preview) data.preview = ref.preview; // CAS cid of the page-1 thumbnail
          return { name: (ref && ref.name) || 'Untitled template', desc: (ref && ref.desc) || '', data };
        },
        unpack: async (data) => {
          const keys = data && data.keys;
          if (!keys || typeof keys !== 'object' || Array.isArray(keys)) return { error: 'That file is not a document template.' };
          const fm = await parseFrontmatter(kit.meta.get('frontmatter') || '');
          // reset the old config layer, then lay the template's keys down —
          // one write, so collaborators see a single frontmatter change
          const patch = {};
          for (const k of Object.keys(templateKeys(fm))) patch[k] = null;
          Object.assign(patch, keys);
          await updateFrontmatter(kit, patch);
          return { ok: true };
        },
      },
    },
  });
  return shelf;
}
