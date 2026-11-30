/**
 * Status bar — word count (click for details), theme toggle, sync indicator.
 * Center/right slots host the find match count (find.js) and writing-mode
 * toggles (focus.js) when those land. Chrome state only — nothing here
 * touches the document.
 */
export function createStatusbar({ React, html }) {
  const { useState, useEffect, useRef } = React;

  const ICONS = {
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/>',
    moon: '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>',
    auto: '<circle cx="12" cy="12" r="9"/><path d="M12 3a9 9 0 0 0 0 18Z" fill="currentColor" stroke="none"/>',
  };
  const Icon = (k, size = 13) => html`<svg viewBox="0 0 24 24" width=${size} height=${size} fill="none" stroke="currentColor"
    stroke-width="2" stroke-linecap="round" stroke-linejoin="round" dangerouslySetInnerHTML=${{ __html: ICONS[k] }} />`;

  const THEME_NEXT = { system: 'light', light: 'dark', dark: 'system' };
  const THEME_ICON = { system: 'auto', light: 'sun', dark: 'moon' };
  const THEME_LABEL = { system: 'Theme: match system', light: 'Theme: light', dark: 'Theme: dark' };
  // Sync-gate states (see createSyncGate). 'offline' is only ever reached AFTER
  // a successful load, so promising the edits will sync is accurate there;
  // 'connecting'/'stalled' are before-first-load, where nothing is durable yet.
  const SYNC_LABEL = {
    local: 'Working locally',
    connecting: 'Opening…',
    stalled: 'Can’t reach this document, so editing is locked',
    cached: 'Working from the copy saved on this device',
    synced: 'Saved',
    offline: 'Offline. Your edits are saved on this device and sync when you reconnect',
  };
  const SYNC_DOT = { local: 'connected', connecting: 'connecting', stalled: 'disconnected', cached: 'connecting', synced: 'connected', offline: 'disconnected' };

  return function Statusbar({ editor, theme, onTheme, sync, centerSlot, modesSlot }) {
    const [details, setDetails] = useState(false);
    const popRef = useRef(null);
    useEffect(() => {
      if (!details) return;
      const close = (e) => { if (popRef.current && !popRef.current.contains(e.target)) setDetails(false); };
      window.addEventListener('pointerdown', close);
      return () => window.removeEventListener('pointerdown', close);
    }, [details]);

    const cc = editor && editor.storage.characterCount;
    const words = cc ? cc.words() : 0;
    const chars = cc ? cc.characters() : 0;
    let selWords = 0;
    if (editor && !editor.state.selection.empty) {
      const { from, to } = editor.state.selection;
      const text = editor.state.doc.textBetween(from, to, ' ');
      selWords = (text.match(/\S+/g) || []).length;
    }

    return html`<div class="statusbar">
      <span style=${{ position: 'relative' }}>
        <button class="sb-btn" title="Word count details" onClick=${() => setDetails((v) => !v)}>
          ${selWords ? `${selWords.toLocaleString()} of ${words.toLocaleString()} words` : `${words.toLocaleString()} words`}
        </button>
        ${details ? html`<div ref=${popRef} class="sb-pop">
          <div class="sb-pop-row"><span>Words</span><b>${words.toLocaleString()}</b></div>
          <div class="sb-pop-row"><span>Characters</span><b>${chars.toLocaleString()}</b></div>
          <div class="sb-pop-row"><span>Reading time</span><b>${Math.max(1, Math.ceil(words / 238))} min</b></div>
          ${selWords ? html`<div class="sb-pop-row"><span>Selected</span><b>${selWords.toLocaleString()} words</b></div>` : null}
        </div>` : null}
      </span>
      <span class="spacer"></span>
      ${centerSlot || null}
      <span class="spacer"></span>
      ${modesSlot || null}
      <button class="sb-btn" title=${THEME_LABEL[theme] + ', click to change'} onClick=${() => onTheme(THEME_NEXT[theme])}>
        ${Icon(THEME_ICON[theme])}
      </button>
      <span class=${'sb-dot ' + (SYNC_DOT[sync] || sync || 'connected')} title=${SYNC_LABEL[sync] || 'Saved'}></span>
    </div>`;
  };
}
