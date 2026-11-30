/**
 * Printing from a SANDBOXED widget mount.
 *
 * PREFER `host.print({ html, css, title, images })` — the platform surface.
 * The host document is not sandboxed, so it prints for us and every app gets
 * the same behaviour. `printDocument()` below routes there and only falls back
 * to the popup path on an older host that lacks the capability.
 *
 * A bundle-served widget iframe does not reliably get `allow-modals`: the
 * outer sandbox-route tier omits it and nested sandboxes INTERSECT, so the
 * inner grant alone cannot enable it (see the sandbox tier note in
 * components/workspace/widget-bridge.tsx). The browser then swallows
 * `window.print()` silently — no dialog, no error.
 *
 * The reliable vehicle is a popup: pop-ups DO escape the sandbox
 * (`allow-popups-to-escape-sandbox`). So: try native, detect the swallow, and
 * fall back to printing a popup document.
 *
 * Extracted from docs-kit/paper.js (which still re-exports `tryNativePrint`)
 * so the docs and pdf apps share ONE implementation.
 */

/**
 * Print `win` (default: this window) natively.
 * @returns true when the dialog actually opened. A blocked call fires no
 *   `beforeprint`, which is the only observable signal that it was swallowed.
 */
export function tryNativePrint(win) {
  const w = win || window;
  let fired = false;
  const mark = () => { fired = true; };
  w.addEventListener('beforeprint', mark);
  try { w.print(); } catch (_) { /* fall through to the popup path */ }
  w.removeEventListener('beforeprint', mark);
  return fired;
}

/**
 * Is the popup vehicle available at all on this page?
 *
 * Under cross-origin isolation it is NOT, and it fails in the worst possible
 * way. `COOP: same-origin` puts every popup an app frame opens into a fresh
 * browsing-context group, which severs the opener link, so `window.open`
 * returns NULL. Measured in Chrome 153, and a blank `about:blank` popup is
 * severed exactly like a cross-origin one: the window still OPENS, we just
 * never get a handle, so nothing is ever written into it and an empty tab is
 * left behind. Checking first is what stops us orphaning that tab.
 *
 * There is nothing to route around. `COOP: restrict-properties` keeps popups
 * working but does not grant isolation (measured: `crossOriginIsolated` false),
 * so a page cannot have both.
 *
 * `host.print` is unaffected, because it runs in the host document rather than
 * through a popup. Under isolation it is the ONLY path, which is why
 * `printDocument` tries it first.
 *
 * KNOW THE PRECONDITION. The severance is caused by the TOP document's COOP,
 * which this frame cannot read. What it can read is its OWN
 * `crossOriginIsolated`, and that is true only when the page is isolated AND
 * `cross-origin-isolated` was delegated on this frame's `allow`. Those are not
 * the same predicate, so:
 *
 *   true  -> the page is definitely isolated, popups are definitely severed.
 *            No false positives; when this fires it is always right.
 *   false -> either the page is not isolated (popups fine) OR it is isolated
 *            and this frame was not delegated, in which case popups ARE
 *            severed and we will not have caught it.
 *
 * So this is sound when it fires and incomplete when it does not. It is
 * correct for every app mounted through the widget bridge, which always adds
 * `cross-origin-isolated *`. It is NOT correct for a frame mounted without
 * that `allow` (`components/content-previews/html-preview-iframe.tsx` is one),
 * and it degrades to a no-op on an engine that does not honour the delegation.
 * The only complete answer lives in the host, which already computes the page's
 * isolation state for the bridge log line; plumbing it to the app is the real
 * fix and is not done.
 */
export function popupPrintAvailable() {
  try {
    return !(typeof window !== 'undefined' && window.crossOriginIsolated);
  } catch (_) {
    return true;
  }
}

/**
 * Open a popup carrying `bodyHtml` (+ optional `css`) and print it.
 * The popup MUST be opened while the user gesture is still live, so call this
 * directly from the click handler — not after a slow await.
 * @returns true when the popup opened; false when pop-ups are blocked, or when
 *   the page is isolated and the opener link would be severed.
 */
export function printViaPopup({ bodyHtml, css = '', title = 'Print' }) {
  // Do not even open it: an isolated page gets a null handle and an orphan tab.
  if (!popupPrintAvailable()) return false;
  const w = window.open('', '_blank');
  if (!w) return false;
  w.document.write(
    '<!doctype html><html><head><meta charset="utf-8"><title>' + title + '</title>' +
    '<style>' + css + '</style></head><body>' + bodyHtml +
    // Print once the images/fonts have actually loaded, else the sheet is blank.
    '<' + 'script>window.addEventListener("load",function(){setTimeout(function(){window.print()},60)})<' + '/script>' +
    '</body></html>',
  );
  w.document.close();
  return true;
}

/** Convenience: print a list of page images (the pdf app's raster print). */
export function printImagesViaPopup(srcs, title) {
  return printViaPopup({
    title,
    bodyHtml: srcs.map((s) => '<img src="' + s + '" alt="">').join(''),
    css: '@page{margin:0}html,body{margin:0}' +
      'img{display:block;width:100%;break-after:page}img:last-child{break-after:auto}',
  });
}

/**
 * THE call sites should use: print through the platform, falling back to the
 * popup only when the host predates `host.print`.
 * @param {{ html?: string, css?: string, title?: string, images?: string[] }} req
 */
export async function printDocument(req) {
  try {
    const h = typeof window !== 'undefined' ? window.host : null;
    if (h && typeof h.print === 'function') {
      const r = await h.print(req);
      if (r && r.ok) return true;
    }
  } catch (_) { /* fall through to the in-widget path */ }
  if (tryNativePrint()) return true;
  if (Array.isArray(req.images) && req.images.length) {
    return printImagesViaPopup(req.images, req.title);
  }
  return printViaPopup({ bodyHtml: req.html || '', css: req.css || '', title: req.title });
}

/**
 * Print a COMPLETE html document string (`<html><head><style>…</style></head>
 * <body>…</body></html>`). The platform surface takes body markup and css
 * SEPARATELY — the host builds the document around them — so split it here
 * rather than in every app that already has a full document in hand.
 */
export async function printHtmlDocument(doc, title) {
  const src = String(doc || '');
  const css = Array.from(src.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi))
    .map((m) => m[1])
    .join('\n');
  const body = /<body[^>]*>([\s\S]*)<\/body>/i.exec(src);
  return printDocument({ html: body ? body[1] : src, css, title: title });
}
