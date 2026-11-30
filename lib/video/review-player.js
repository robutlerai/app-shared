/**
 * shared/video/review-player.js — the review-mode player chrome.
 *
 * ONE file for every host (video-editor, video-3d). Per the shared-module
 * rule it has no app-relative imports and carries its OWN styles; app-local
 * pieces (the stage, comment data, callbacks) are passed in as props.
 *
 * The SEAM: the app supplies the STAGE (live engine canvas in the editor's
 * locked review mode, or a proxy `<video>` for a published round) and a
 * `Clock` driving it (createTransport for live, createElementClock for a
 * proxy — see shared/video/clock.js for why they are two clocks). This file
 * supplies everything around the stage: the scrubber (comment markers, range
 * tails, hover timecode/thumb preview, optional watch-heat band), the
 * transport bar (Frame.io ordering: play / frame step / timecode — loop /
 * volume / speed / settings / fullscreen), and the review keyboard map
 * (Space/K play-pause, J/L shuttle, arrows frame-step, ⇧arrows 1s, I/O
 * range, C comment, F fullscreen).
 *
 * Layout contract: `ReviewSurface` is a column — stage flexes, scrubber+bar
 * are fixed-height chrome below it — sized by its parent (the app mounts it
 * where the editor puts stage+timeline).
 */

// ---- SELF-CONTAINED STYLES --------------------------------------------------
(function injectReviewStyles() {
  try {
    if (typeof document === 'undefined' || document.getElementById('__ve2-review-css')) return;
    const st = document.createElement('style');
    st.id = '__ve2-review-css';
    st.textContent = `
.rp-root{display:flex;flex-direction:column;flex:1 1 auto;min-width:0;min-height:0;background:var(--bg,#0e0e13)}
.rp-stage{position:relative;flex:1 1 auto;min-height:0;display:flex;align-items:center;justify-content:center;overflow:hidden}
.rp-stage video{max-width:100%;max-height:100%;display:block;background:#000}
.rp-chrome{flex:none;padding:0 14px 10px;background:var(--panel,#15151c)}
.rp-scrub{position:relative;height:26px;cursor:pointer;touch-action:none}
.rp-track{position:absolute;left:0;right:0;top:11px;height:4px;border-radius:2px;background:var(--soft,rgba(255,255,255,.12))}
.rp-heat{position:absolute;left:0;right:0;top:2px;height:7px;border-radius:2px;overflow:hidden;display:flex;opacity:.85}
.rp-heat i{flex:1 1 auto;height:100%}
.rp-prog{position:absolute;left:0;top:11px;height:4px;border-radius:2px;background:var(--accent,#9747ff);pointer-events:none}
.rp-head{position:absolute;top:6px;width:14px;height:14px;margin-left:-7px;border-radius:50%;background:#fff;box-shadow:0 0 0 2px var(--accent,#9747ff),0 1px 4px rgba(0,0,0,.4);pointer-events:none}
.rp-mark{position:absolute;top:17px;width:8px;height:8px;margin-left:-4px;border-radius:50%;background:var(--c,#f59e0b);border:1.5px solid var(--panel,#15151c);cursor:pointer;z-index:2}
.rp-mark.done{opacity:.45}
.rp-mark:hover{transform:scale(1.3)}
.rp-marktail{position:absolute;top:20px;height:2px;border-radius:1px;background:var(--c,#f59e0b);opacity:.6;pointer-events:none}
.rp-hover{position:absolute;bottom:30px;transform:translateX(-50%);padding:3px;border-radius:8px;background:var(--panel,#15151c);border:1px solid var(--line,rgba(255,255,255,.12));box-shadow:0 6px 20px rgba(0,0,0,.4);pointer-events:none;z-index:5;display:flex;flex-direction:column;align-items:center;gap:2px}
.rp-hover img{display:block;border-radius:5px;width:128px;height:72px;object-fit:cover;background:#000}
.rp-hover .tc{font:600 10px ui-monospace,monospace;color:var(--txt,#e5e7eb);padding:0 4px 2px}
.rp-range{position:absolute;top:9px;height:8px;border-radius:3px;background:rgba(151,71,255,.28);border:1px solid rgba(151,71,255,.55);pointer-events:none}
.rp-bar{display:flex;align-items:center;gap:4px;height:40px}
.rp-btn{width:30px;height:30px;flex:none;display:grid;place-items:center;border:none;background:transparent;border-radius:8px;color:var(--muted,#9ca3af);cursor:pointer}
.rp-btn:hover{background:var(--soft,rgba(255,255,255,.08));color:var(--txt,#e5e7eb)}
.rp-btn.on{color:var(--accent,#9747ff)}
.rp-btn svg{display:block}
.rp-tc{margin-left:6px;font:600 11.5px ui-monospace,monospace;color:var(--txt,#e5e7eb);white-space:nowrap;user-select:none}
.rp-tc .tot{color:var(--muted,#9ca3af)}
.rp-sp{flex:1 1 auto}
.rp-rate{min-width:38px;height:26px;padding:0 7px;border:none;border-radius:7px;background:transparent;color:var(--muted,#9ca3af);font:700 11px Inter,system-ui,sans-serif;cursor:pointer}
.rp-rate:hover{background:var(--soft,rgba(255,255,255,.08));color:var(--txt,#e5e7eb)}
.rp-pop{position:absolute;right:0;bottom:44px;min-width:170px;padding:6px;border-radius:12px;background:var(--panel,#15151c);border:1px solid var(--line,rgba(255,255,255,.12));box-shadow:0 10px 30px rgba(0,0,0,.45);z-index:8}
.rp-pop .row{display:flex;align-items:center;gap:8px;width:100%;padding:7px 9px;border:none;background:transparent;border-radius:8px;color:var(--txt,#e5e7eb);font:500 12px Inter,system-ui,sans-serif;cursor:pointer;text-align:left}
.rp-pop .row:hover{background:var(--soft,rgba(255,255,255,.08))}
.rp-pop .row .k{margin-left:auto;color:var(--muted,#9ca3af);font-size:10.5px}
.rp-pop input[type=range]{width:100%}
.rp-vol{position:relative}
.rp-cluster{position:relative;display:flex;align-items:center;gap:4px}
`;
    document.head.insertBefore(st, document.head.firstChild);
  } catch (_) { /* non-DOM host (tests) */ }
})();

// ---- timecode ---------------------------------------------------------------

/** SMPTE-style HH:MM:SS:FF (frames at the project rate). Hours only if >0. */
export function fmtTimecode(ms, fps) {
  const f = Math.max(1, Math.round(fps || 30));
  const totalF = Math.max(0, Math.round((ms || 0) / 1000 * f));
  const fr = totalF % f;
  const s = Math.floor(totalF / f);
  const two = (n) => String(n).padStart(2, '0');
  const hh = Math.floor(s / 3600), mm = Math.floor((s % 3600) / 60), ss = s % 60;
  return (hh ? two(hh) + ':' : '') + two(mm) + ':' + two(ss) + ':' + two(fr);
}

// ---- inline lucide icons (shared-module rule: no app icon imports) ----------
const IC = {
  play: 'M6 4l14 8-14 8z',
  pause: 'M7 5h4v14H7zM13 5h4v14h-4z',
  prev: 'M17 5v14l-9-7zM7 5h2v14H7z',
  next: 'M7 5v14l9-7zM15 5h2v14h-2z',
  loop: 'M17 2l4 4-4 4M3 11v-1a4 4 0 0 1 4-4h14M7 22l-4-4 4-4M21 13v1a4 4 0 0 1-4 4H3',
  vol: 'M11 5L6 9H2v6h4l5 4zM15.5 8.5a5 5 0 0 1 0 7M19 5a9 9 0 0 1 0 14',
  mute: 'M11 5L6 9H2v6h4l5 4zM22 9l-6 6M16 9l6 6',
  gear: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z',
  full: 'M8 3H5a2 2 0 0 0-2 2v3M21 8V5a2 2 0 0 0-2-2h-3M3 16v3a2 2 0 0 0 2 2h3M16 21h3a2 2 0 0 0 2-2v-3',
  down: 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3',
};

// -----------------------------------------------------------------------------

/**
 * Factory (createShell-style): `createReviewPlayer({React, html})` →
 * `{ ReviewSurface, TransportBar, Scrubber, fmtTimecode }`.
 *
 * ReviewSurface props:
 *   clock        Clock (required) — shared/video/clock.js contract
 *   durationMs   number (required)
 *   fps          number (default 30)
 *   stage        vnode — the app's stage (locked PreviewPane / <video> wrap)
 *   markers      [{id, tMs, tEndMs?, color?, completed?}] scrubber comment pins
 *   onMarker     (id, tMs) => void — marker click (player seeks first)
 *   heat         number[] 0..1 — owner watch-heat band over the scrubber
 *   hoverThumb   (tMs) => string|null — thumbnail URL for hover preview
 *   range        {inMs, outMs}|null — the composer's I/O selection
 *   onRange      (r|null) => void — I/O keys edit / clear the selection
 *   onComment    () => void — C key / comment intent (focuses the composer)
 *   onDownload   () => void|undefined — shows the Download button when given
 *   onSetCover   () => void|undefined — owner's "use frame as cover" (gear)
 *   volume       {get:()=>n, set:(n)=>void, muted:()=>bool, setMuted:(b)=>void}|null
 *   active       boolean — keyboard map enabled (default true)
 *   fullscreenEl () => Element|null — fullscreen target (default: surface root)
 */
export function createReviewPlayer({ React, html }) {
  const { useState, useEffect, useRef, useCallback } = React;

  const Ic = ({ d, size = 16 }) => html`<svg width=${size} height=${size} viewBox="0 0 24 24" fill="none"
    stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d=${d} /></svg>`;

  // one hook for "re-render on clock ticks, cheaply throttled to frames"
  const useClockTime = (clock) => {
    const [t, setT] = useState(() => clock.timeMs());
    const [playing, setPlaying] = useState(() => clock.playing());
    useEffect(() => {
      let last = -1;
      const un = clock.onTick((tm, p) => {
        // quantize renders to ~30Hz — markers/timecode don't need 120Hz React
        const q = Math.floor(tm / 33);
        if (q !== last) { last = q; setT(tm); }
        setPlaying((pp) => (pp === p ? pp : p));
      });
      return un;
    }, [clock]);
    return [t, playing];
  };

  function Scrubber({ clock, durationMs, fps, markers, onMarker, heat, hoverThumb, range }) {
    const [t] = useClockTime(clock);
    const [hover, setHover] = useState(null); // {x01, tMs}
    const elRef = useRef(null);
    const dur = Math.max(1, durationMs || 1);
    const x01 = (ms) => Math.max(0, Math.min(1, ms / dur));
    const pct = (ms) => (x01(ms) * 100) + '%';

    const posToMs = (e) => {
      const r = elRef.current.getBoundingClientRect();
      return Math.max(0, Math.min(dur, ((e.clientX - r.left) / Math.max(1, r.width)) * dur));
    };
    const scrubTo = (e) => { clock.seek(posToMs(e)); };

    const onDown = (e) => {
      e.preventDefault();
      elRef.current.setPointerCapture && elRef.current.setPointerCapture(e.pointerId);
      scrubTo(e);
      const move = (ev) => scrubTo(ev);
      const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
      window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
    };

    // hoverThumb may return a plain URL or a SPRITE TILE {url, sx, sy, tw, th}
    // (the publish pass bakes a contact sheet; per-frame <img> fetches would
    // hammer the network and can't be frame-accurate).
    const thumb = hover && hoverThumb ? hoverThumb(hover.tMs) : null;
    return html`<div class="rp-scrub" ref=${elRef}
        onPointerDown=${onDown}
        onPointerMove=${(e) => setHover({ x01: x01(posToMs(e)), tMs: posToMs(e) })}
        onPointerLeave=${() => setHover(null)}>
      ${heat && heat.length ? html`<div class="rp-heat">${heat.map((v, i) => html`<i key=${i}
        style=${{ background: `rgba(151,71,255,${Math.max(0, Math.min(1, v)) * 0.9})` }}></i>`)}</div>` : null}
      <div class="rp-track"></div>
      <div class="rp-prog" style=${{ width: pct(t) }}></div>
      ${range && range.inMs != null && range.outMs != null ? html`<div class="rp-range"
        style=${{ left: pct(range.inMs), width: pct(range.outMs - range.inMs) }}></div>` : null}
      ${(markers || []).map((m) => html`<${React.Fragment} key=${m.id}>
        <div class=${'rp-mark' + (m.completed ? ' done' : '')} title=${fmtTimecode(m.tMs, fps)}
          style=${{ left: pct(m.tMs), '--c': m.color || '#f59e0b' }}
          onPointerDown=${(e) => { e.stopPropagation(); clock.seek(m.tMs); onMarker && onMarker(m.id, m.tMs); }}></div>
        ${m.tEndMs > m.tMs ? html`<div class="rp-marktail"
          style=${{ left: pct(m.tMs), width: pct(m.tEndMs - m.tMs), '--c': m.color || '#f59e0b' }}></div>` : null}
      <//>`)}
      <div class="rp-head" style=${{ left: pct(t) }}></div>
      ${hover ? html`<div class="rp-hover" style=${{ left: (hover.x01 * 100) + '%' }}>
        ${thumb && typeof thumb === 'string' ? html`<img src=${thumb} alt="" />` : null}
        ${thumb && typeof thumb === 'object' ? (() => {
          // scale the sheet so ONE tile fills the 128px box, then offset to it
          const k = 128 / Math.max(1, thumb.tw);
          return html`<div style=${{
            width: '128px', height: Math.round(thumb.th * k) + 'px',
            borderRadius: '5px', backgroundColor: '#000',
            backgroundImage: `url(${thumb.url})`,
            backgroundRepeat: 'no-repeat',
            backgroundSize: `${Math.round((thumb.sheetW || thumb.tw) * k)}px auto`,
            backgroundPosition: `-${Math.round(thumb.sx * k)}px -${Math.round(thumb.sy * k)}px`,
          }}></div>`;
        })() : null}
        <span class="tc">${fmtTimecode(hover.tMs, fps)}</span>
      </div>` : null}
    </div>`;
  }

  function TransportBar({ clock, durationMs, fps, onDownload, onSetCover, volume, fullscreen }) {
    const [t, playing] = useClockTime(clock);
    const [loop, setLoop] = useState(false);
    const [rate, setRate] = useState(1);
    const [pop, setPop] = useState(null); // 'speed' | 'gear' | 'vol'
    const loopRef = useRef(false); loopRef.current = loop;

    // loop-at-end lives here (element clocks have no built-in loop region)
    useEffect(() => clock.onTick((tm, p) => {
      if (loopRef.current && p && durationMs > 200 && tm >= durationMs - 34) clock.seek(0);
    }), [clock, durationMs]);

    const applyRate = (r) => { setRate(r); clock.setRate(r); if (!clock.playing()) clock.play(r); };

    const [vol, setVol] = useState(() => (volume ? volume.get() : 1));
    const [muted, setMuted] = useState(() => (volume ? volume.muted() : false));

    return html`<div class="rp-bar">
      <button class="rp-btn" title=${playing ? 'Pause (Space)' : 'Play (Space)'} onClick=${() => clock.toggle()}>
        <${Ic} d=${playing ? IC.pause : IC.play} size=${18} /></button>
      <button class="rp-btn" title="Previous frame (←)" onClick=${() => clock.stepFrame(-1)}><${Ic} d=${IC.prev} /></button>
      <button class="rp-btn" title="Next frame (→)" onClick=${() => clock.stepFrame(1)}><${Ic} d=${IC.next} /></button>
      <span class="rp-tc">${fmtTimecode(t, fps)} <span class="tot">/ ${fmtTimecode(durationMs, fps)}</span></span>
      <span class="rp-sp"></span>
      <div class="rp-cluster">
        <button class=${'rp-btn' + (loop ? ' on' : '')} title="Loop" onClick=${() => setLoop(!loop)}><${Ic} d=${IC.loop} /></button>
        ${volume ? html`<div class="rp-vol">
          <button class="rp-btn" title=${muted ? 'Unmute (M)' : 'Mute (M)'}
            onClick=${() => setPop(pop === 'vol' ? null : 'vol')}><${Ic} d=${muted || vol === 0 ? IC.mute : IC.vol} /></button>
          ${pop === 'vol' ? html`<div class="rp-pop" style=${{ minWidth: '140px' }}>
            <div class="row"><input type="range" min="0" max="1" step="0.05" value=${muted ? 0 : vol}
              onInput=${(e) => { const v = Number(e.target.value); setVol(v); setMuted(v === 0); volume.set(v); volume.setMuted(v === 0); }} /></div>
            <button class="row" onClick=${() => { const m = !muted; setMuted(m); volume.setMuted(m); }}>${muted ? 'Unmute' : 'Mute'}<span class="k">M</span></button>
          </div>` : null}
        </div>` : null}
        <button class="rp-rate" title="Playback speed" onClick=${() => setPop(pop === 'speed' ? null : 'speed')}>${rate}x</button>
        ${pop === 'speed' ? html`<div class="rp-pop">
          ${[0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2].map((r) => html`<button key=${r} class="row"
            onClick=${() => { applyRate(r); setPop(null); }}>${r}x${r === rate ? html`<span class="k">✓</span>` : null}</button>`)}
        </div>` : null}
        ${onSetCover ? html`<button class="rp-btn" title="Settings" onClick=${() => setPop(pop === 'gear' ? null : 'gear')}><${Ic} d=${IC.gear} /></button>` : null}
        ${pop === 'gear' ? html`<div class="rp-pop">
          <button class="row" onClick=${() => { onSetCover(); setPop(null); }}>Use this frame as cover</button>
        </div>` : null}
        ${onDownload ? html`<button class="rp-btn" title="Download" onClick=${onDownload}><${Ic} d=${IC.down} /></button>` : null}
        <button class="rp-btn" title="Fullscreen (F)" onClick=${fullscreen}><${Ic} d=${IC.full} /></button>
      </div>
    </div>`;
  }

  function ReviewSurface(props) {
    const {
      clock, durationMs, fps = 30, stage, markers, onMarker, heat, hoverThumb,
      range, onRange, onComment, onDownload, onSetCover, volume,
      active = true, fullscreenEl,
    } = props;
    const rootRef = useRef(null);

    const fullscreen = useCallback(() => {
      const el = (fullscreenEl && fullscreenEl()) || rootRef.current;
      try { document.fullscreenElement ? document.exitFullscreen() : el.requestFullscreen(); } catch (_) {}
    }, [fullscreenEl]);

    // the review keyboard map — document-level, guarded by `active` + typing
    useEffect(() => {
      if (!active) return;
      const onKey = (e) => {
        const tgt = e.target;
        const typing = tgt && (tgt.tagName === 'INPUT' || tgt.tagName === 'TEXTAREA' || tgt.isContentEditable);
        if (typing || e.metaKey || e.ctrlKey || e.altKey) return;
        const k = e.key;
        if (k === ' ' || k === 'k' || k === 'K') { e.preventDefault(); clock.toggle(); }
        else if (k === 'j' || k === 'J') { e.preventDefault(); clock.shuttle(-1); }
        else if (k === 'l' || k === 'L') { e.preventDefault(); clock.shuttle(1); }
        else if (k === 'ArrowLeft') { e.preventDefault(); e.shiftKey ? clock.seek(clock.timeMs() - 1000) : clock.stepFrame(-1); }
        else if (k === 'ArrowRight') { e.preventDefault(); e.shiftKey ? clock.seek(clock.timeMs() + 1000) : clock.stepFrame(1); }
        else if ((k === 'i' || k === 'I') && onRange) { e.preventDefault(); const t = clock.timeMs(); const r = range || {}; onRange({ inMs: t, outMs: r.outMs != null && r.outMs > t ? r.outMs : null }); }
        else if ((k === 'o' || k === 'O') && onRange) { e.preventDefault(); const t = clock.timeMs(); const r = range || {}; onRange({ inMs: r.inMs != null && r.inMs < t ? r.inMs : 0, outMs: t }); }
        else if ((k === 'c' || k === 'C') && onComment) { e.preventDefault(); clock.pause(); onComment(); }
        else if (k === 'f' || k === 'F') { e.preventDefault(); fullscreen(); }
        else if (k === 'Escape' && onRange && range) { onRange(null); }
      };
      document.addEventListener('keydown', onKey, true);
      return () => document.removeEventListener('keydown', onKey, true);
    }, [active, clock, fps, range, onRange, onComment, fullscreen]);

    return html`<div class="rp-root" ref=${rootRef}>
      <div class="rp-stage">${stage}</div>
      <div class="rp-chrome">
        <${Scrubber} clock=${clock} durationMs=${durationMs} fps=${fps} markers=${markers}
          onMarker=${onMarker} heat=${heat} hoverThumb=${hoverThumb} range=${range} />
        <${TransportBar} clock=${clock} durationMs=${durationMs} fps=${fps}
          onDownload=${onDownload} onSetCover=${onSetCover} volume=${volume} fullscreen=${fullscreen} />
      </div>
    </div>`;
  }

  return { ReviewSurface, TransportBar, Scrubber, fmtTimecode };
}
