/**
 * Word .docx import — the BROWSER half. The conversion itself lives in
 * import-docx.js (pure, node-tested); this module does what needs a browser:
 *
 *   · UNZIP the package (jszip, lazy from esm.sh) into its XML parts.
 *   · IMAGES — every media part is written to the project content store
 *     (`host.content.put`) and referenced as `content://<name>` (durable,
 *     clone-safe, same as pasted images); with no store open they fall back
 *     to inline `data:` URIs, which app.js migrates once the document binds.
 *   · MATH — Word equations are OMML; omml2mathml + mathml-to-latex (lazy,
 *     esm.sh) turn each one into LaTeX for the inline/block math nodes. An
 *     equation the converter cannot handle keeps its text and is reported.
 *   · The schema JSON becomes the markdown the file model stores (jsonToMd
 *     runs it through the editor's own schema, so anything the editor cannot
 *     hold is dropped there, never invented).
 *
 * Returns { markdown, json, frontmatter, comments, name, report } — plus the
 * legacy `messages` / `mathConverted` fields older callers read.
 */
import { jsonToMd } from './editor.js';
import { importDocxParts, mergeMathRuns } from './import-docx.js';
// NOTE: pinned at the SAME ?v as every other importer of upload.js — a
// different pin loads a SECOND module instance with its own resolver cache,
// so primed blobs would be invisible to the resolver the editor uses.
import { primeContent } from './upload.js';

const JSZIP_URL = 'https://esm.sh/jszip@3.10.1';
const OMML2MML_URL = 'https://esm.sh/omml2mathml@1.3.0';
const MATHML2TEX_URL = 'https://esm.sh/mathml-to-latex@1.8.0';

const CONTENT = 'content://';
const MEDIA_MIME = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp',
  svg: 'image/svg+xml', bmp: 'image/bmp', tif: 'image/tiff', tiff: 'image/tiff', emf: 'image/emf', wmf: 'image/wmf',
};

// omml2mathml emits MathML with &nbsp; for OMML spacing; collapse to plain
// spaces so the LaTeX is clean (KaTeX renders either, but this round-trips).
const cleanTex = (s) => String(s || '').replace(/ |&nbsp;/g, ' ').replace(/[ \t]+/g, ' ').trim();

/** The OMML → LaTeX converter, or null when the libraries will not load. */
async function loadMathConverter() {
  try {
    const [ommlMod, mmlMod] = await Promise.all([import(OMML2MML_URL), import(MATHML2TEX_URL)]);
    const omml2mathml = ommlMod.default || ommlMod;
    const MathMLToLaTeX = mmlMod.MathMLToLaTeX || (mmlMod.default && mmlMod.default.MathMLToLaTeX);
    if (!omml2mathml || !MathMLToLaTeX) return null;
    return (oMath) => {
      // mergeMathRuns first: omml2mathml splits a multi-letter identifier into
      // one <mi> per character, which the LaTeX writer spaces out ("l o g")
      const node = mergeMathRuns(omml2mathml(oMath));
      const mml = node && (node.outerHTML || new XMLSerializer().serializeToString(node));
      return mml ? cleanTex(MathMLToLaTeX.convert(mml)) : '';
    };
  } catch (_) { return null; }
}

/** A media part → its src: the content store when one is open, else data:. */
async function storeMedia(name, bytes) {
  const ext = (name.split('.').pop() || 'png').toLowerCase();
  const mime = MEDIA_MIME[ext] || 'application/octet-stream';
  const put = window.host && window.host.content && window.host.content.put;
  if (put && /^image\//.test(mime)) {
    try {
      const key = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}-docximg.${ext}`;
      const blob = new Blob([bytes], { type: mime });
      await put(blob, { name: key, mime });
      // Seed the resolver with the blob we already hold, exactly as a pasted
      // image does: the figure then renders from memory instead of depending
      // on a `content.get` round trip that can miss while the document is
      // still an unbound scratch (which is when an import happens).
      try { primeContent(key, blob); } catch (_) { /* display-only nicety */ }
      return CONTENT + key;
    } catch (_) { /* fall through to data: URI */ }
  }
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return `data:${mime};base64,${btoa(bin)}`;
}

/**
 * Convert a Word .docx File/Blob for the editor.
 * @returns {Promise<{ markdown: string, json: any, frontmatter: object, comments: any[], name: string|null,
 *   report: { converted: object, approximated: string[], dropped: string[], warnings: string[] },
 *   messages: any[], mathConverted: number }>}
 */
export async function importDocx(file, options = {}) {
  const raw = await file.arrayBuffer();
  const zipMod = await import(JSZIP_URL);
  const JSZip = zipMod.default || zipMod;
  const zip = await JSZip.loadAsync(raw);

  const parts = new Map();
  const media = new Map(); // part path → src
  const mediaJobs = [];
  for (const [name, entry] of Object.entries(zip.files)) {
    if (entry.dir) continue;
    if (/\.(xml|rels)$/i.test(name)) {
      parts.set(name, await entry.async('string'));
    } else if (/^word\/(media|embeddings)\//i.test(name) || /\.(png|jpe?g|gif|webp|svg|bmp|tiff?|emf|wmf)$/i.test(name)) {
      mediaJobs.push(() => entry.async('uint8array').then((bytes) => storeMedia(name, bytes)).then((src) => media.set(name, src)).catch(() => {}));
    }
  }
  // The FIRST write is awaited alone: on an unbound scratch document the
  // store creates the project folder lazily, and firing every put at once let
  // later writes race that creation — some images resolved afterwards and
  // some did not, which is how one figure came back broken while its
  // neighbours rendered.
  if (mediaJobs.length) {
    await mediaJobs[0]();
    await Promise.all(mediaJobs.slice(1).map((job) => job()));
  }
  const omml2latex = parts.has('word/document.xml') && /oMath/.test(parts.get('word/document.xml')) ? await loadMathConverter() : null;

  const res = importDocxParts({
    parts,
    imageSrc: (path) => media.get(path) || null,
    omml2latex: omml2latex || undefined,
    DOMParser: window.DOMParser,
    fileName: file.name,
    options,
  });
  let markdown;
  try { markdown = jsonToMd(res.doc); } catch (e) {
    throw new Error('the converted document does not fit the editor schema: ' + ((e && e.message) || 'unknown'));
  }
  return {
    markdown,
    json: res.doc,
    frontmatter: res.frontmatter,
    comments: res.comments,
    name: res.name,
    report: res.report,
    // legacy shape (mammoth days): warnings as messages, equation count
    messages: res.report.warnings.map((text) => ({ type: 'warning', message: text })),
    mathConverted: res.report.converted.equations,
  };
}
