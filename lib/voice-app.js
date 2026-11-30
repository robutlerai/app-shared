/**
 * voice-app.js — the consolidated brain for the ONE capability-aware `voice` widget.
 *
 * Replaces the three near-duplicate voice widgets (voice-chat / voice-ondevice /
 * voice-hybrid). There is no "voice agent" — the widget resolves the connected
 * agent's CAPABILITIES (`host.agents.get(ref).capabilities()`, ungated +
 * non-secret) and derives the pipeline from `execution`:
 *   - realtime → provider audio over the portal relay WS (PCM16 in/out), for a
 *                model that declares realtime audio.
 *   - cloud    → hybrid: on-device Whisper STT + Kokoro/Chatterbox TTS; the
 *                agent's own cloud brain over the relay (text only on the wire).
 *
 * Everything shared (agent resolve, mic graph, orb/avatar, state machine, transcript,
 * KV, settings slide-over, the PTT/VAD InputController) lives here; the per-mode bits
 * are three small "mode adapter" objects with one interface.
 *
 * Boots itself on import: the index.html shell provides the DOM by id and loads
 * sdk.v2.js (global `host`) first.
 */

import { createAvatar, mountAvatarPicker, createBgHalo, VRM_AVATARS } from './voice-avatars.js';

const DEFAULT_AGENT = 'robutler.gemini-live';
const TTS_SR = 24000; // on-device TTS (Kokoro/Chatterbox) emits 24kHz mono
const OUTPUT_RATE = 24000; // realtime providers emit 24kHz PCM16
const PLAYBACK_LEAD = 0.10;

// ---------------------------------------------------------------------------
// small shared helpers
// ---------------------------------------------------------------------------
const AC = () => new (window.AudioContext || window.webkitAudioContext)();
const b64ToBytes = (b64) => { const bin = atob(b64); const o = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) o[i] = bin.charCodeAt(i); return o; };
const bytesToB64 = (bytes) => { let bin = ''; for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]); return btoa(bin); };
function floatToPCM16(f) { const o = new Int16Array(f.length); for (let i = 0; i < f.length; i++) { const s = Math.max(-1, Math.min(1, f[i])); o[i] = s < 0 ? s * 0x8000 : s * 0x7fff; } return o; }
function resample(f, fromRate, toRate) {
  if (fromRate === toRate) return f;
  const ratio = fromRate / toRate, outLen = Math.floor(f.length / ratio), out = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) { const src = i * ratio, i0 = Math.floor(src), i1 = Math.min(f.length - 1, i0 + 1), fr = src - i0; out[i] = f[i0] * (1 - fr) + f[i1] * fr; }
  return out;
}
function concat(bs) { const len = bs.reduce((n, b) => n + b.length, 0), o = new Float32Array(len); let off = 0; for (const b of bs) { o.set(b, off); off += b.length; } return o; }
// Mono Float32 → base64 WAV (PCM16). Used to ship a whole utterance to a
// multimodal cloud agent as `input.audio` (native STT) — WAV is the most
// broadly accepted inline audio mime.
function floatToWavB64(f32, rate) {
  const pcm = floatToPCM16(f32), buf = new ArrayBuffer(44 + pcm.length * 2), dv = new DataView(buf);
  const wr = (o, s) => { for (let i = 0; i < s.length; i++) dv.setUint8(o + i, s.charCodeAt(i)); };
  wr(0, 'RIFF'); dv.setUint32(4, 36 + pcm.length * 2, true); wr(8, 'WAVE'); wr(12, 'fmt ');
  dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 1, true);
  dv.setUint32(24, rate, true); dv.setUint32(28, rate * 2, true); dv.setUint16(32, 2, true); dv.setUint16(34, 16, true);
  wr(36, 'data'); dv.setUint32(40, pcm.length * 2, true); new Int16Array(buf, 44).set(pcm);
  return bytesToB64(new Uint8Array(buf));
}
function mixToMono(buf) { const n = buf.length, out = new Float32Array(n), ch = buf.numberOfChannels; for (let c = 0; c < ch; c++) { const d = buf.getChannelData(c); for (let i = 0; i < n; i++) out[i] += d[i] / ch; } return out; }
function rms(frame) { let s = 0; for (let i = 0; i < frame.length; i++) s += frame[i] * frame[i]; return Math.sqrt(s / frame.length); }
/** Split streamed text into speakable sentence chunks for incremental TTS. */
function sentenceChunks(buffer) {
  const chunks = []; const re = /[^.!?]+[.!?]+(\s|$)/g; let m, last = 0;
  while ((m = re.exec(buffer)) !== null) { chunks.push(m[0].trim()); last = re.lastIndex; }
  let rest = buffer.slice(last);
  if (rest.length > 70) {
    const cb = Math.max(rest.lastIndexOf(', '), rest.lastIndexOf('; '), rest.lastIndexOf(': '), rest.lastIndexOf('— '));
    if (cb > 24) { chunks.push(rest.slice(0, cb + 1).trim()); rest = rest.slice(cb + 1); }
  }
  return { chunks, rest };
}

// ---------------------------------------------------------------------------
// DOM
// ---------------------------------------------------------------------------
const $ = (id) => document.getElementById(id);
const els = {
  label: $('agent-label'), pill: $('state-pill'), gear: $('gear'),
  picker: $('picker'), pickerInput: $('picker-input'), pickerGo: $('picker-go'), quickConnect: $('quick-connect'), orbIdle: $('orb-idle'),
  liveUi: $('live-ui'), banner: $('webgpu-banner'), progress: $('load-progress'), bar: $('load-bar'),
  orb: $('orb'), bg: $('bg'), transcript: $('transcript'), status: $('status'), hint: $('hint'),
  ptt: $('ptt'), pttLabel: $('ptt-label'), listen: $('listen'), listenLabel: $('listen-label'),
  settings: $('settings'), settingsClose: $('settings-close'),
  inputMode: $('input-mode'), vadSensRow: $('vad-sens-row'), vadSens: $('vad-sens'),
  engineHint: $('engine-hint'),
  avatarPicker: $('avatar-picker'), modelsSection: $('models-section'),
  sttRow: $('stt-row'), ttsRow: $('tts-row'),
  sttPicker: $('stt-picker'), ttsPicker: $('tts-picker'), ttsVoicePicker: $('tts-voice-picker'),
  showText: $('show-text'),
  voiceUploadBtn: $('voice-upload-btn'), voiceUploadInput: $('voice-upload-input'),
  voiceCloneToggle: $('voice-clone-toggle'), voiceClonePanel: $('voice-clone-panel'),
  voiceRecordBtn: $('voice-record-btn'), voiceCloneStatus: $('voice-clone-status'),
};

const setStatus = (m, err) => { els.status.textContent = m; els.status.classList.toggle('error', !!err); };
const ORB_STATE = { idle: 'idle', loading: 'connecting', connecting: 'connecting', listening: 'listening', recording: 'listening', transcribing: 'thinking', thinking: 'thinking', speaking: 'speaking', error: 'error' };
const setState = (s) => { state = s; els.pill.textContent = s; orb && orb.setState(ORB_STATE[s] || 'idle'); };
const addMsg = (who, text) => { const d = document.createElement('div'); d.className = `msg ${who}`; d.textContent = text; els.transcript.appendChild(d); els.transcript.scrollTop = els.transcript.scrollHeight; return d; };

// ---------------------------------------------------------------------------
// state
// ---------------------------------------------------------------------------
// Timestamped diagnostic logger. Key lifecycle points (caps, pipeline, model
// load, WebGPU device, streaming first-token/first-audio, relay/turn events)
// log through this so the whole flow is traceable from the console. The `+Nms`
// is relative to widget boot — handy for eyeballing time-to-first-token/audio.
const _t0 = (typeof performance !== 'undefined' ? performance.now() : Date.now());
function vlog() {
  try {
    const ms = Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - _t0);
    console.log.apply(console, ['[voice +' + ms + 'ms]'].concat([].slice.call(arguments)));
  } catch {}
}

let agentRef = '', mode = '', cfg = { voiceId: 'af_heart', model: undefined, systemPrompt: 'You are a helpful voice assistant.', avatarUrl: '' };
// True when `agentRef` was resolved from `host.agents.list()` (i.e. this widget
// is mounted as the agent's UI, with its host agent pre-granted). The hybrid
// adapter then drives the agent over the new `host.agents.get(id).uamp` surface
// (cookie-authed canonical UAMP) instead of the legacy voice relay.
let connectedByGrant = false;
// The agent node's CURRENT chat (from the connected-agent grant ref's chatId).
// Threaded into host.live.attach (realtime/relay) and agent.uamp.turn (hybrid)
// so voice turns persist to — and realtime seeds from — that chat. Empty when
// standalone (the dispatcher then falls back to the canonical DM chat).
let connectedChatId = '';
// Agent I/O modalities (from capabilities) + per-direction engine choice.
// `sttEngine` / `ttsEngine` are each either 'native' (the agent's provider
// handles that direction — audio streamed to/from it) or an on-device model id
// (host.infer). `nativeSttAvailable` / `nativeTtsAvailable` are derived from
// capabilities (input/output include 'audio'). Persisted as kv `sttEngine` /
// `ttsEngine`.
let agentInput = ['text'], agentOutput = ['text'], execution = 'cloud', agentName = '', agentUsername = '';
// Matches a bare UUID — agentRef is the agent's id in agent-UI/grant mode, so we
// avoid showing it as a header label (prefer the resolved @handle / display name).
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const headerLabel = () => agentUsername ? '@' + agentUsername : (agentName || (UUID_RE.test(agentRef) ? 'Voice' : '@' + agentRef.slice(0, 24)));
let sttEngine = 'native', ttsEngine = 'native';
// On-device TTS voice (Kokoro named voice etc.) — DISTINCT from `cfg.voiceId`,
// which is the PROVIDER/native voice (e.g. 'alloy'). synth() (on-device path)
// uses this; the provider/native path uses cfg.voiceId. Persisted as kv
// 'ttsVoiceId'. Defaults to Kokoro's `af_heart`.
let ttsVoiceId = 'af_heart';
// Whether the transcript panel is visible. Transcription stays enabled either
// way; the toggle only hides the bubbles. Persisted as kv 'showTranscript'.
let showTranscript = true;
let nativeSttAvailable = false, nativeTtsAvailable = false;
// Custom (on-device) TTS needs TEXT to synthesize. A realtime agent that only
// emits AUDIO (native-audio-dialog models, e.g. some gemini-live variants)
// can't be paired with a custom voice — we'd request text-out from it and
// nothing comes back. `ttsTextAvailable` gates the on-device TTS options off
// for that case (Q1 guard); a realtime runtime fallback in relayAdapter also
// reverts to native if a turn yields no text.
let ttsTextAvailable = true;
let state = 'idle', ready = false, agentSpeaking = false;
let orb = null, bg = null, idleOrb = null, curAnalyser = null;
let avatarStyle = 'orb', vrmId = VRM_AVATARS[0].id, vrmUrl = VRM_AVATARS[0].url;
// True once the user explicitly picks a 3D avatar — suppresses voice-gender
// auto-matching (which only drives the DEFAULT VRM choice).
let vrmUserChosen = false;
let micCtx = null, micStream = null, micProc = null, micAnalyser = null, micRate = 48000;
let outCtx = null, outAnalyser = null, outNextStart = 0; const outSources = new Set();
let adapter = null;
let sttModel = null, ttsModel = null;

// ---------------------------------------------------------------------------
// avatar / orb
// ---------------------------------------------------------------------------
const setOrbAnalyser = (a) => { curAnalyser = a; orb && orb.setAnalyser(a === outAnalyser ? a : null); };
function setStyle(id) {
  avatarStyle = id; try { host.kv.set('avatarStyle', id); } catch {}
  if (orb) {
    orb.destroy();
    orb = createAvatar(id, els.orb, { audioContext: outCtx, avatarUrl: vrmUrl, image: cfg.avatarUrl || undefined });
    orb.setState(ORB_STATE[state] || 'idle');
    orb.setAnalyser(curAnalyser === outAnalyser ? curAnalyser : null);
  } else if (idleOrb) {
    idleOrb.destroy(); idleOrb = createAvatar(id, els.orbIdle, { avatarUrl: vrmUrl }); idleOrb.setState('idle');
  }
}
function setVrmModel(v) { vrmId = v.id; vrmUrl = v.url; vrmUserChosen = true; try { host.kv.set('vrmId', v.id); } catch {} if (avatarStyle === 'vrm') setStyle('vrm'); }

// Map provider/native voices → gender for 3D-avatar matching. On-device Kokoro
// voices encode gender in the id prefix (af_/am_/bf_/bm_), handled below.
const PROVIDER_VOICE_GENDER = {
  // OpenAI realtime
  alloy: 'f', ash: 'm', ballad: 'm', coral: 'f', echo: 'm', sage: 'f', shimmer: 'f', verse: 'm', marin: 'f', cedar: 'm', fable: 'm', onyx: 'm', nova: 'f',
  // Gemini Live
  aoede: 'f', kore: 'f', leda: 'f', zephyr: 'f', puck: 'm', charon: 'm', fenrir: 'm', orus: 'm',
};
function voiceGender() {
  // On-device Kokoro voice id (e.g. af_heart, am_adam): the 2nd char is gender.
  if (ttsEngine !== 'native' && typeof ttsVoiceId === 'string') {
    const m = /^[a-z]([fm])_/.exec(ttsVoiceId);
    if (m) return m[1];
  }
  return PROVIDER_VOICE_GENDER[(cfg.voiceId || '').toLowerCase()] || null;
}
// When the avatar is a 3D VRM and the user hasn't explicitly picked one, choose
// a VRM whose gender matches the agent's voice.
function applyVoiceGenderAvatar() {
  if (vrmUserChosen) return;
  const g = voiceGender();
  if (!g) return;
  const v = VRM_AVATARS.find((x) => x.gender === g);
  if (!v || v.id === vrmId) return;
  vrmId = v.id; vrmUrl = v.url;
  vlog('avatar: matched VRM %s to voice gender %s', v.id, g);
  if (avatarStyle === 'vrm') setStyle('vrm');
  try { mountAvatarPicker(els.avatarPicker, { value: avatarStyle, onSelect: setStyle, vrmValue: vrmId, onSelectVrm: setVrmModel }); } catch {}
}

// ---------------------------------------------------------------------------
// output playback (gapless) — shared by all modes. Float32 in; analyser-driven
// lip-sync. Realtime decodes PCM16 → Float32 first.
// ---------------------------------------------------------------------------
function ensureOut() {
  if (outCtx) return;
  outCtx = AC();
  outAnalyser = outCtx.createAnalyser();
  outAnalyser.fftSize = 1024;
  outAnalyser.smoothingTimeConstant = 0.2; // responsive envelope for lip-sync (computeMouth)
  outAnalyser.connect(outCtx.destination);
}
function playFloat(f32, sr, viseme) {
  ensureOut();
  if (outCtx.state === 'suspended') outCtx.resume().catch(() => {});
  // Empty audio = nothing to play. This is the silent-failure surface for
  // on-device TTS (e.g. a bad/empty voiceId yielding zero samples) — log it so
  // "no audio" is diagnosable instead of vanishing here (issue #4).
  if (!f32 || !f32.length) { vlog('playFloat: empty audio (0 samples) — skipped'); return; }
  const buf = outCtx.createBuffer(1, f32.length, sr || TTS_SR);
  buf.copyToChannel(f32, 0);
  const src = outCtx.createBufferSource(); src.buffer = buf; src.connect(outAnalyser);
  const now = outCtx.currentTime;
  if (outNextStart < now + 0.005) outNextStart = now + PLAYBACK_LEAD;
  src.start(outNextStart);
  // Phoneme-accurate visemes (tier C): hand the avatar this chunk's phoneme
  // sequence + duration so it can advance shapes in step with playback. Other
  // avatars ignore speak() and keep the spectral pseudo-visemes (tier B).
  if (viseme && viseme.phonemes && orb && orb.speak) {
    try { orb.speak({ phonemes: viseme.phonemes, durationMs: buf.duration * 1000 }); } catch {}
  }
  outNextStart += buf.duration;
  if (!agentSpeaking) { agentSpeaking = true; vlog('first audio out (agent speaking)'); setState('speaking'); setOrbAnalyser(outAnalyser); }
  outSources.add(src);
  src.onended = () => {
    outSources.delete(src);
    if (outSources.size === 0) { agentSpeaking = false; if (ready) setState('listening'); setOrbAnalyser(micAnalyser); }
  };
}
function enqueuePcm16(b64) {
  const bytes = b64ToBytes(b64); const n = bytes.length >> 1; if (!n) return;
  const pcm = new Int16Array(bytes.buffer, bytes.byteOffset, n);
  const f = new Float32Array(n); for (let i = 0; i < n; i++) f[i] = pcm[i] / 32768;
  playFloat(f, OUTPUT_RATE);
}
function stopOutput() {
  for (const s of outSources) { try { s.stop(); } catch {} }
  outSources.clear(); outNextStart = 0; agentSpeaking = false; setOrbAnalyser(micAnalyser);
}

// ---------------------------------------------------------------------------
// mic capture → analyser (lip-sync/halo) + per-frame feed to the InputController
// ---------------------------------------------------------------------------
async function startMic() {
  micStream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
  micCtx = AC(); micRate = micCtx.sampleRate;
  const src = micCtx.createMediaStreamSource(micStream);
  micAnalyser = micCtx.createAnalyser(); micAnalyser.fftSize = 1024; micAnalyser.smoothingTimeConstant = 0.2;
  src.connect(micAnalyser);
  bg && bg.setAnalyser(micAnalyser);
  setOrbAnalyser(micAnalyser);
  micProc = micCtx.createScriptProcessor(2048, 1, 1);
  src.connect(micProc);
  const mute = micCtx.createGain(); mute.gain.value = 0; micProc.connect(mute); mute.connect(micCtx.destination);
  micProc.onaudioprocess = (e) => {
    const frame = e.inputBuffer.getChannelData(0);
    input.feed(frame);                                  // VAD energy (always)
    if (input.turnActive) adapter && adapter.onAudioFrame(frame, micRate); // stream/buffer while a turn is open
  };
}

// ---------------------------------------------------------------------------
// InputController — drives the active adapter's turn lifecycle. PTT (default)
// or VAD (hands-free). Persisted in host.kv ('inputMode').
// ---------------------------------------------------------------------------
const input = {
  mode: 'ptt', turnActive: false,
  // VAD tuning (RMS on the raw mic frame). sensitivity 0..100 scales thresholds.
  startThr: 0.02, endThr: 0.012, minSpeechMs: 150, hangoverMs: 700,
  _above: 0, _below: 0,
  setMode(m) {
    this.mode = m === 'vad' ? 'vad' : 'ptt';
    try { host.kv.set('inputMode', this.mode); } catch {}
    if (this.turnActive && this.mode === 'ptt') this.end(); // leaving VAD mid-turn
    renderInputMode(); // updates the toggle + the talk button via setTalkUi()
  },
  setSensitivity(pct) {
    // Higher sensitivity → lower thresholds (triggers on quieter speech).
    const k = 1 - (Math.max(0, Math.min(100, pct)) - 50) / 80; // ~0.375..1.625
    this.startThr = 0.02 * k; this.endThr = 0.012 * k;
    try { host.kv.set('vadSensitivity', String(pct)); } catch {}
  },
  begin() {
    if (this.turnActive || !ready) return;
    if (agentSpeaking) adapter && adapter.interrupt();
    this.turnActive = true;
    if (this.mode === 'ptt') els.ptt.classList.add('held');
    setTalkUi();
    setState('recording'); setOrbAnalyser(micAnalyser);
    if (outCtx && outCtx.state === 'suspended') outCtx.resume().catch(() => {});
    adapter && adapter.onTurnStart();
  },
  end() {
    if (!this.turnActive) return;
    this.turnActive = false; this._above = 0; this._below = 0;
    els.ptt.classList.remove('held');
    setTalkUi();
    setState('thinking');
    adapter && adapter.onTurnEnd();
  },
  // While the agent is speaking we keep listening for barge-in (talk-over),
  // but the mic also picks up the agent's own TTS — the residual that
  // survives the browser's echo-cancellation. To stop that residual from
  // false-triggering an interruption, we raise the onset bar (louder +
  // sustained longer) ONLY during agent playback. A real, nearby voice
  // clears it easily; a faint speaker echo does not. This is what makes
  // hands-free full-duplex usable on speakers (not just headphones).
  bargeThrFactor: 2.2, bargeMinSpeechMs: 320,
  // Mic-frame energy → VAD onset/endpoint (+ hands-free barge-in / talk-over).
  feed(frame) {
    if (this.mode !== 'vad' || !ready) return;
    const now = performance.now(), e = rms(frame);
    // Echo guard: harder onset gate while the agent is mid-utterance.
    const guarding = agentSpeaking && !this.turnActive;
    const startThr = guarding ? this.startThr * this.bargeThrFactor : this.startThr;
    const minSpeech = guarding ? this.bargeMinSpeechMs : this.minSpeechMs;
    if (e >= startThr) { if (!this._above) this._above = now; this._below = 0; }
    else { if (!this._below) this._below = now; this._above = 0; }
    if (!this.turnActive && this._above && now - this._above >= minSpeech) this.begin();
    else if (this.turnActive && this._below && now - this._below >= this.hangoverMs) this.end();
  },
  press(e) { e && e.preventDefault(); if (disconnected) { manualReconnect(); return; } if (this.mode === 'vad') return; this.begin(); },
  release(e) { e && e.preventDefault(); if (this.mode === 'vad') return; this.end(); },
};

// ---------------------------------------------------------------------------
// relay WS (realtime + hybrid share the open/teardown; message handling differs)
// ---------------------------------------------------------------------------
let ws = null;
// Reconnect state. `intentionalClose` is true ONLY between a deliberate
// teardown (cleanup / mode switch) and the next openRelay — so a relay drop
// during that window doesn't trigger a spurious reconnect. `disconnected`
// gates the PTT button into a "Reconnect" affordance once auto-retry gives up.
let intentionalClose = false, reconnectTimer = null, reconnectAttempts = 0, disconnected = false;
const MAX_RECONNECT = 5;

function openRelay(transport, onMessage, onReady) {
  const wsUrl = transport.relayToken ? `${transport.relayUrl}&token=${encodeURIComponent(transport.relayToken)}` : transport.relayUrl;
  // A new connection begins here → clear any pending reconnect + the
  // intentional-close guard so this socket's own close is handled live.
  intentionalClose = false; clearTimeout(reconnectTimer);
  setStatus(reconnectAttempts > 0 ? 'Reconnecting…' : 'Connecting to relay…'); setState('connecting');
  const sock = new WebSocket(wsUrl);
  ws = sock;
  const timer = setTimeout(() => { if (sock.readyState === WebSocket.CONNECTING) setStatus('Relay connect timed out — no WebSocket upgrade', true); }, 10000);
  sock.onopen = () => { clearTimeout(timer); onReady && onReady(); };
  // onerror is always followed by onclose — let onclose own the recovery path.
  sock.onerror = () => { clearTimeout(timer); };
  sock.onclose = (ev) => {
    clearTimeout(timer);
    if (ws !== sock) return;          // superseded by a newer connection
    ready = false;
    if (intentionalClose) return;     // deliberate teardown — stay quiet
    scheduleReconnect(ev);            // unexpected drop (idle 1006, provider end, …)
  };
  sock.onmessage = (ev) => { let msg; try { msg = JSON.parse(ev.data); } catch { return; } onMessage(msg); };
}

// Unexpected relay drop → auto-reconnect with exponential backoff, then fall
// back to a manual "Reconnect" affordance on the talk button.
function scheduleReconnect(ev) {
  if (intentionalClose || !adapter) return;
  if (reconnectAttempts >= MAX_RECONNECT) { showReconnect(ev); return; }
  const delay = Math.min(8000, 800 * 2 ** reconnectAttempts); // 0.8s,1.6s,3.2s,6.4s,8s
  reconnectAttempts += 1;
  disconnected = false;
  els.ptt.disabled = true; els.ptt.classList.remove('held'); showPress('Reconnecting…'); setState('connecting');
  setStatus(`Connection lost — reconnecting (${reconnectAttempts}/${MAX_RECONNECT})…`);
  clearTimeout(reconnectTimer);
  reconnectTimer = setTimeout(doReconnect, delay);
}
async function doReconnect() {
  if (intentionalClose || !adapter) return;
  // Re-run the adapter init only (mic + models + capabilities are still live);
  // for relay adapters this re-attaches a fresh session and reopens the relay.
  try { await adapter.init(); }
  catch { scheduleReconnect(); }
}
function showReconnect(ev) {
  ready = false; disconnected = true;
  els.ptt.disabled = false; els.ptt.classList.remove('held'); showPress('Reconnect');
  setState('error');
  setStatus(`Disconnected${ev && ev.code ? ` (code ${ev.code})` : ''} — tap to reconnect.`, true);
}
function manualReconnect() {
  if (!adapter) return;
  disconnected = false; reconnectAttempts = 0; clearTimeout(reconnectTimer);
  doReconnect();
}

// ---------------------------------------------------------------------------
// MODE ADAPTERS
// ---------------------------------------------------------------------------

// Mode 2 — realtime provider over the relay, with per-direction modalities:
//   audioIn  — stream mic audio to the provider (native STT). Else: buffer the
//              turn, transcribe on-device, send the transcript as input.text.
//   audioOut — play the provider's audio (response.audio.delta). Else: the
//              provider answers in text (response.text.delta), spoken on-device.
// {audioIn:true,audioOut:true} is the classic full-duplex realtime path.
function relayAdapter(modalities) {
  const audioIn = modalities.audioIn !== false;
  const audioOut = modalities.audioOut !== false;
  const tasks = [...(audioIn ? [] : ['stt']), ...(audioOut ? [] : ['tts'])];
  let inputRate = 16000; // overridden by session.created.input_sample_rate
  let recBuffers = [];   // buffered mic when !audioIn (on-device STT)
  let attachHandle = null; // current live-attach slot (released on reconnect/dispose)
  let agentNode = null, userNode = null, deltaBuf = '', ttsChain = Promise.resolve(), speaking = false;
  // Q1 runtime guard: when !audioOut (custom voice) we expect TEXT each turn.
  // If a turn completes with none, the realtime model can't drive a custom
  // voice → fall back to its native voice once.
  let turnGotText = false, guardTripped = false, firstTokenLogged = false;

  function queueSpeak(text) {
    ttsChain = ttsChain.then(async () => {
      try { speaking = true; setState('speaking'); await synth(text); }
      catch (err) { console.warn('[voice] tts:', err?.message); }
      finally { speaking = false; if (ready && !agentSpeaking) setState('listening'); }
    });
  }
  const flushTts = () => { const { chunks, rest } = sentenceChunks(deltaBuf); if (chunks.length) { deltaBuf = rest; for (const c of chunks) if (c) queueSpeak(c); } };
  function onTextDelta(text) {
    if (!text) return;
    turnGotText = true;
    if (!firstTokenLogged) { firstTokenLogged = true; vlog('relay first text token'); }
    if (!agentNode) agentNode = addMsg('agent', '');
    agentNode.textContent += text; els.transcript.scrollTop = els.transcript.scrollHeight;
    // On-device TTS only when the provider is NOT already speaking. In native-
    // audio mode (audioOut) this text is the agent's OUTPUT TRANSCRIPT — for
    // the bubble only; the provider's audio is what we play (no double-speak).
    if (!audioOut) { deltaBuf += text; flushTts(); }
  }
  // The user's own words — the provider's INPUT TRANSCRIPT (native-STT/audioIn
  // mode). Accumulated into a per-turn user bubble. In on-device-STT mode the
  // widget adds the user bubble itself (onTurnEnd) and no transcript arrives.
  function onUserTextDelta(text) {
    if (!text) return;
    if (!userNode) userNode = addMsg('user', '');
    userNode.textContent += text; els.transcript.scrollTop = els.transcript.scrollHeight;
  }
  // Realtime + custom TTS but the provider returned no text this turn → it's
  // an audio-only model. Revert to its native voice (best-effort, once).
  function guardNoText() {
    if (audioOut || turnGotText || guardTripped) return;
    guardTripped = true;
    vlog('guard: realtime turn produced no text with custom TTS → reverting to native voice');
    setStatus('This agent speaks in its own voice — on-device voices need a text reply. Switching to native.', true);
    ttsEngine = 'native'; persistEngines();
    reconnect();
  }
  function onTextDone() {
    if (deltaBuf.trim()) { queueSpeak(deltaBuf.trim()); deltaBuf = ''; }
    agentNode = null; if (ready && !speaking) setState('listening');
  }

  return {
    mode: 'relay', modalities,
    needsWebGPU: !audioIn || !audioOut,
    modelTasks: tasks,
    async init() {
      if (tasks.length) {
        try { setState('loading'); for (const t of tasks) { vlog('relay load model task=%s model=%s', t, t === 'stt' ? sttModel : ttsModel); await host.infer.load(t, { model: t === 'stt' ? sttModel : ttsModel, onProgress }); vlog('relay load done task=%s', t); } els.progress.hidden = true; }
        catch (err) { fail(`Model load failed: ${err.message}`); return; }
      }
      // Release any prior slot before re-attaching (reconnect) so we don't leak
      // the per-user voice cap (slots otherwise linger for the 90s TTL → 429).
      if (attachHandle) { try { await attachHandle.release(); } catch {} attachHandle = null; }
      let attach;
      try { vlog('relay attach audioIn=%s audioOut=%s chat=%s', audioIn, audioOut, connectedChatId || '(dm)'); attach = await host.live.attach(`voice:${agentRef}`, { transports: ['portal-relay'], modalities: { audioIn, audioOut }, chatId: connectedChatId || undefined }); }
      catch (err) { fail(`Could not start voice: ${err.message}`); return; }
      attachHandle = attach;
      const t = attach.transport;
      if (!t || t.kind !== 'portal-relay' || !t.relayUrl) { fail('Voice session returned no relay transport'); return; }
      openRelay(t, (msg) => {
        switch (msg.type) {
          case 'session.created':
            if (msg.session && msg.session.input_sample_rate) inputRate = msg.session.input_sample_rate;
            vlog('relay session.created inputRate=%s', inputRate);
            markReady('Session open — ' + readyHint()); break;
          case 'response.audio.delta': if (msg.audio) enqueuePcm16(msg.audio); break;
          case 'response.text.delta': onTextDelta(typeof msg.delta === 'string' ? msg.delta : (msg.delta && msg.delta.text) || ''); break;
          case 'input.transcript.delta': onUserTextDelta(typeof msg.delta === 'string' ? msg.delta : (msg.delta && msg.delta.text) || ''); break;
          case 'response.done': agentSpeaking = false; if (audioOut) { if (ready) setState('listening'); } else { guardNoText(); onTextDone(); } turnGotText = false; break;
          case 'response.cancelled': stopOutput(); deltaBuf = ''; if (ready) setState('listening'); break;
          case 'session.error': fail(`Voice error: ${msg.error?.message ?? 'unknown'}`); break;
        }
      }, () => setStatus('Session open. ' + readyHint()));
    },
    // Every push/VAD turn starts a fresh bubble pair. In native-STT mode the
    // provider's input transcription can arrive AFTER the reply, so RESERVE the
    // user bubble's DOM slot first (empty → hidden via .msg:empty) — that keeps
    // the order user→reply regardless of which transcript streams first. Drop a
    // still-empty placeholder from the prior turn (no speech captured).
    onTurnStart() {
      if (userNode && !userNode.textContent.trim()) userNode.remove();
      agentNode = null; userNode = null;
      if (audioIn) userNode = addMsg('user', '');
      else recBuffers = [];
    },
    onAudioFrame(frame, sr) {
      if (audioIn) {
        if (!ws || ws.readyState !== WebSocket.OPEN) return;
        const down = resample(frame, sr, inputRate);
        ws.send(JSON.stringify({ type: 'input.audio', audio: bytesToB64(new Uint8Array(floatToPCM16(down).buffer)) }));
      } else {
        recBuffers.push(new Float32Array(frame));
      }
    },
    async onTurnEnd() {
      if (audioIn) {
        if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'input.audio_committed' }));
        return;
      }
      const audio = concat(recBuffers); recBuffers = [];
      if (audio.length < micRate * 0.3) { setState('listening'); return; }
      setState('transcribing');
      let text = '';
      try { text = await host.infer.transcribe(audio, micRate, { model: sttModel }); } catch (err) { setStatus(`STT failed: ${err.message}`, true); }
      if (!text) { setState('listening'); setStatus('Didn’t catch that.'); return; }
      addMsg('user', text); setState('thinking');
      if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'input.text', text, role: 'user' }));
    },
    interrupt() {
      if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'response.cancel' }));
      deltaBuf = ''; if (!audioOut) { try { host.infer.cancel(); } catch {} } stopOutput(); if (ready) setState('listening');
    },
    dispose() { if (attachHandle) { try { attachHandle.release(); } catch {} attachHandle = null; } try { ws?.close(); } catch {} if (tasks.length) { try { host.infer.dispose(); } catch {} } },
  };
}

// Hybrid — on-device (or native) STT + TTS, with the AGENT as the brain.
//
// Two transports for the cloud-text turn, picked at init:
//   • host.agents (NEW, preferred) — when mounted as the agent's UI
//     (`connectedByGrant`), drive the agent over `host.agents.get(id).uamp`
//     (cookie-authed canonical UAMP, SSE-streamed via the bridge). No relay.
//   • voice relay (legacy fallback) — standalone use (manual handle / query),
//     where there is no agent grant: `host.live.attach('voice:<ref>')`.
// On-device STT→TTS + the text-delta→sentence→speak pipeline are shared.
// `nativeStt` (cloud multimodal agents only, e.g. gemini-flash): instead of
// on-device Whisper, stream the utterance audio to the agent as `input.audio`
// over host.agents — the model transcribes it natively. TTS stays on-device.
function hybridAdapter(nativeStt) {
  let recBuffers = [], agentNode = null, deltaBuf = '', ttsChain = Promise.resolve(), speaking = false;
  let agent = null; // resolved AgentHandle when connectedByGrant
  let attachHandle = null; // legacy-relay live-attach slot (released on reconnect/dispose)
  const flush = () => { const { chunks, rest } = sentenceChunks(deltaBuf); if (chunks.length) { deltaBuf = rest; for (const c of chunks) queueSpeak(c); } };
  function queueSpeak(text) {
    ttsChain = ttsChain.then(async () => { try { speaking = true; setState('speaking'); await synth(text); } catch (err) { console.warn('[voice] tts:', err?.message); } finally { speaking = false; if (ready && !agentSpeaking) setState('listening'); } });
  }
  // Append one streamed text delta to the transcript + TTS queue (shared by
  // both transports). `delta` is a UAMP response.delta `delta` payload.
  function onTextDelta(delta) {
    const tx = delta && delta.type === 'text' ? delta.text : (typeof delta === 'string' ? delta : '');
    if (!tx) return;
    if (!agentNode) agentNode = addMsg('agent', '');
    agentNode.textContent += tx; deltaBuf += tx; flush();
  }
  function onTurnDone() {
    if (deltaBuf.trim()) { queueSpeak(deltaBuf.trim()); deltaBuf = ''; }
    agentNode = null; if (ready && !speaking) setState('listening');
  }
  const useAgent = connectedByGrant && !!host.agents;
  // Native audio-in only works over host.agents (the legacy relay is text-only).
  const audioInNative = !!nativeStt && useAgent;
  return {
    mode: 'hybrid', needsWebGPU: true, modelTasks: audioInNative ? ['tts'] : ['stt', 'tts'],
    async init() {
      try { setState('loading'); if (!audioInNative) await host.infer.load('stt', { model: sttModel, onProgress }); await host.infer.load('tts', { model: ttsModel, onProgress }); }
      catch (err) { fail(`Model load failed: ${err.message}`); return; }
      els.progress.hidden = true;
      if (useAgent) {
        // New architecture: resolve the connected-agent handle; turns stream
        // over the cookie-authed canonical UAMP endpoint via the bridge.
        setStatus('Connecting to agent…');
        try { agent = await host.agents.get(agentRef); } catch (err) { fail(`Could not connect to agent: ${err.message}`); return; }
        markReady('Ready — ' + readyHint());
        return;
      }
      // Legacy relay fallback (standalone).
      setStatus('Resolving voice session…');
      if (attachHandle) { try { await attachHandle.release(); } catch {} attachHandle = null; }
      let attach;
      try { attach = await host.live.attach(`voice:${agentRef}`, { transports: ['portal-relay'], chatId: connectedChatId || undefined }); }
      catch (err) { fail(`Could not start voice: ${err.message}`); return; }
      attachHandle = attach;
      const t = attach.transport;
      if (!t || t.kind !== 'portal-relay' || !t.relayUrl) { fail('No relay transport'); return; }
      let tries = 0;
      const sendCreate = () => { if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'session.create', session: { modalities: ['text'] } })); };
      openRelay(t, (msg) => {
        switch (msg.type) {
          case 'session.created': markReady('Ready — ' + readyHint()); break;
          case 'response.delta': onTextDelta(msg.delta); break;
          case 'response.done': onTurnDone(); break;
          case 'response.error': case 'session.error': fail(`Agent error: ${msg.error?.message ?? 'unknown'}`); break;
        }
      }, () => { setStatus('Connecting to agent…'); sendCreate(); const r = setInterval(() => { if (ready || !ws || ws.readyState !== WebSocket.OPEN || tries++ >= 5) { clearInterval(r); return; } sendCreate(); }, 600); });
    },
    onTurnStart() { recBuffers = []; },
    onAudioFrame(frame) { recBuffers.push(new Float32Array(frame)); },
    async onTurnEnd() {
      const audio = concat(recBuffers); recBuffers = [];
      if (audio.length < micRate * 0.3) { setState('listening'); return; }
      if (audioInNative) {
        // Native STT: stream the utterance audio (WAV) to the multimodal agent.
        if (!agent) { setStatus('Not connected to the agent.', true); return; }
        addMsg('user', '🎙️'); setState('thinking');
        try { await agent.uamp.turn({ type: 'input.audio', audio: floatToWavB64(resample(audio, micRate, 16000), 16000), format: 'wav' }, { chatId: connectedChatId || undefined, onDelta: onTextDelta, onDone: onTurnDone }); }
        catch (err) { setStatus(`Agent error: ${err.message}`, true); if (ready) setState('listening'); }
        return;
      }
      setState('transcribing');
      let text = '';
      try { text = await host.infer.transcribe(audio, micRate, { model: sttModel }); } catch (err) { setStatus(`STT failed: ${err.message}`, true); }
      if (!text) { setState('listening'); setStatus('Didn’t catch that.'); return; }
      addMsg('user', text); setState('thinking');
      if (useAgent) {
        if (!agent) { setStatus('Not connected to the agent.', true); return; }
        try { await agent.uamp.turn(text, { chatId: connectedChatId || undefined, onDelta: onTextDelta, onDone: onTurnDone }); }
        catch (err) { setStatus(`Agent error: ${err.message}`, true); if (ready) setState('listening'); }
        return;
      }
      if (ws && ws.readyState === WebSocket.OPEN) { ws.send(JSON.stringify({ type: 'input.text', text, role: 'user' })); ws.send(JSON.stringify({ type: 'response.create' })); }
    },
    interrupt() {
      if (!useAgent && ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'response.cancel' }));
      deltaBuf = ''; try { host.infer.cancel(); } catch {} stopOutput();
    },
    dispose() { if (attachHandle) { try { attachHandle.release(); } catch {} attachHandle = null; } if (!useAgent) { try { ws?.close(); } catch {} } try { host.infer.dispose(); } catch {} },
  };
}

/** Synthesize one text chunk on-device, streaming audio + phonemes to playback. */
async function synth(text) {
  // synth() is ALWAYS the on-device path (Kokoro/Chatterbox/SpeechT5) — the
  // provider/native voice never routes here. So pass `ttsVoiceId` (an on-device
  // voice), NOT `cfg.voiceId` (a provider voice like 'alloy', which would yield
  // empty audio that playFloat silently drops — the issue #4 root cause).
  await host.infer.synthesizeStream(text, {
    model: ttsModel, voiceId: ttsVoiceId,
    onAudio: (c) => playFloat(c.audio, c.sampleRate, c.phonemes ? { phonemes: c.phonemes } : null),
  });
}

// ---------------------------------------------------------------------------
// settings (model pickers + voice clone) — shared with the on-device/hybrid panel
// ---------------------------------------------------------------------------
async function reloadTask(task, id, kvKey) {
  try { host.kv.set(kvKey, id); } catch {}
  els.ptt.disabled = true; setState('loading');
  try { await host.infer.load(task, { model: id, onProgress }); els.progress.hidden = true; els.ptt.disabled = false; setState('listening'); setStatus('Ready — ' + readyHint()); }
  catch (err) { setStatus(`Model load failed: ${err.message}`, true); }
}
function updateVoiceUpload() {
  // Voice cloning only applies to an on-device TTS model that supports it.
  const onDeviceTts = ttsEngine !== 'native';
  const m = host.infer.TTS_MODELS.find((x) => x.id === ttsModel);
  const clonable = onDeviceTts && !!(m && m.clonable);
  els.voiceCloneToggle.hidden = !clonable;
  if (!clonable) { els.voiceClonePanel.hidden = true; els.voiceCloneToggle.classList.remove('active'); els.voiceCloneToggle.setAttribute('aria-pressed', 'false'); }
}
function cloneStatus(m, err) { if (els.voiceCloneStatus) { els.voiceCloneStatus.textContent = m || ''; els.voiceCloneStatus.classList.toggle('error', !!err); } }
// Fill a per-direction engine <select>: a "Native (provider)" option first
// (when the agent supports that direction), then the on-device models.
function fillEngineSelect(sel, nativeAvailable, models, current) {
  sel.innerHTML = '';
  if (nativeAvailable) { const o = document.createElement('option'); o.value = 'native'; o.textContent = 'Native (provider)'; sel.appendChild(o); }
  if (current && current !== 'native' && !models.some((m) => m.id === current)) { const o = document.createElement('option'); o.value = current; o.textContent = current.split('/').pop(); sel.appendChild(o); }
  for (const m of models) { const o = document.createElement('option'); o.value = m.id; o.textContent = m.label + (m.size ? ' · ' + m.size : ''); if (m.preview) o.disabled = true; sel.appendChild(o); }
  sel.value = (current === 'native' && !nativeAvailable) ? (models[0] && models[0].id) : current;
}
function persistEngines() { try { host.kv.set('sttEngine', sttEngine); host.kv.set('ttsEngine', ttsEngine); } catch {} }
function persistVoice() { try { host.kv.set('ttsVoiceId', ttsVoiceId); } catch {} }
// Show the on-device voice dropdown when the selected TTS model carries a
// named-voices list (Kokoro). Hidden for clone-based (Chatterbox) / fixed
// (SpeechT5) models and for the native/provider path. Changing the voice takes
// effect on the NEXT utterance (synth() reads ttsVoiceId fresh) — no reconnect.
function mountVoicePicker() {
  const sel = els.ttsVoicePicker;
  if (!sel) return;
  const m = ttsEngine !== 'native' ? host.infer.TTS_MODELS.find((x) => x.id === ttsModel) : null;
  const voices = m && Array.isArray(m.voices) ? m.voices : null;
  if (!voices || !voices.length) { sel.hidden = true; sel.onchange = null; return; }
  if (!voices.includes(ttsVoiceId)) { ttsVoiceId = voices[0]; persistVoice(); }
  sel.innerHTML = '';
  for (const v of voices) { const o = document.createElement('option'); o.value = v; o.textContent = v; sel.appendChild(o); }
  sel.value = ttsVoiceId;
  sel.hidden = false;
  sel.onchange = () => { ttsVoiceId = sel.value; persistVoice(); vlog('tts voice → %s', ttsVoiceId); };
}
// Transcript show/hide (issue #5). Transcription stays enabled; this only hides
// the bubbles, so no reconnect is needed.
function applyShowTranscript() { if (els.transcript) els.transcript.style.display = showTranscript ? '' : 'none'; }
function renderShowText() {
  if (els.showText) for (const b of els.showText.querySelectorAll('.seg-btn')) {
    const on = (b.dataset.show === 'on') === showTranscript;
    b.classList.toggle('active', on); b.setAttribute('aria-pressed', String(on));
  }
  applyShowTranscript();
}
function setShowText(on) { showTranscript = !!on; try { host.kv.set('showTranscript', showTranscript); } catch {} renderShowText(); }
// Changing an engine/model changes the PIPELINE → reconnect to apply it.
function reconnect() { if (agentRef) { cleanup(); init(); } }
function renderEngineHint() {
  if (!els.engineHint) return;
  const stt = sttEngine === 'native' ? 'streamed to the agent' : 'transcribed on-device';
  const tts = ttsEngine === 'native' ? "the agent's voice" : 'an on-device voice';
  els.engineHint.textContent = `Speech is ${stt}; replies use ${tts}.`;
}
function mountEnginePickers() {
  els.modelsSection.hidden = false;
  // The pickers only choose how SPEECH is handled (STT in / TTS out). The brain
  // is always the agent — the widget never hosts an LLM, so there is no model
  // picker here.
  els.sttRow.hidden = false;
  fillEngineSelect(els.sttPicker, nativeSttAvailable, host.infer.STT_MODELS, sttEngine);
  els.sttPicker.onchange = () => { sttEngine = els.sttPicker.value; if (sttEngine !== 'native') sttModel = sttEngine; persistEngines(); reconnect(); };
  els.ttsRow.hidden = false;
  // Q1 guard: hide on-device TTS models when the agent can't emit text to
  // synthesize (a realtime audio-only provider) — only its native voice works.
  fillEngineSelect(els.ttsPicker, nativeTtsAvailable, ttsTextAvailable ? host.infer.TTS_MODELS : [], ttsEngine);
  els.ttsPicker.onchange = () => { ttsEngine = els.ttsPicker.value; if (ttsEngine !== 'native') ttsModel = ttsEngine; updateVoiceUpload(); mountVoicePicker(); persistEngines(); reconnect(); };
  updateVoiceUpload();
  mountVoicePicker();
  renderEngineHint();
}
// Decode any audio buffer → mono Float32 → set as the on-device clone voice,
// and persist the ORIGINAL bytes (per-instance host.content) so the clone
// survives reloads instead of being re-derived each session. `persist:false`
// is used on rehydrate so restoring doesn't re-store the same sample.
async function cloneFromArrayBuffer(buf, mime, persist) {
  mime = mime || 'audio/webm';
  vlog('clone: decoding %d bytes (%s)', buf.byteLength, mime);
  // decodeAudioData may neuter `buf`; keep an undetached copy for storage.
  const keep = persist === false ? null : buf.slice(0);
  const ac = AC();
  const decoded = await ac.decodeAudioData(buf);
  const f32 = decoded.numberOfChannels > 1 ? mixToMono(decoded) : decoded.getChannelData(0).slice();
  await ac.close();
  if (!f32.length) throw new Error('empty audio');
  vlog('clone: %d samples @ %dHz → host.infer.setVoice', f32.length, decoded.sampleRate);
  await host.infer.setVoice(f32, decoded.sampleRate);
  vlog('clone: setVoice ok');
  if (keep) await persistCloneSample(keep, mime);
}
// Persist (replace) the single 'clone-sample' under this instance's content
// folder. Best-effort: a failed save just means the clone won't persist.
async function persistCloneSample(bytes, mime) {
  if (!host.content) return;
  try {
    const existing = await host.content.list();
    for (const it of existing) {
      if (it.name === 'clone-sample') { try { await host.content.delete(it.id); } catch {} }
    }
    await host.content.put(new Blob([bytes], { type: mime }), { name: 'clone-sample', mime: mime });
  } catch {}
}
// Restore a previously cloned voice from host.content. Used on (re)connect to
// an on-device TTS pipeline so the clone persists across reloads — and, for a
// shared workspace, rehydrates for visitors too (reads ride canAccessContent).
async function rehydrateCloneSample() {
  if (!host.content) return;
  try {
    const items = await host.content.list();
    const sample = items
      .filter((i) => i.name === 'clone-sample')
      .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))[0];
    if (!sample) return;
    const blob = await host.content.get(sample.id);
    if (!blob) return;
    cloneStatus('Restoring cloned voice…');
    await cloneFromArrayBuffer(await blob.arrayBuffer(), sample.mime, false);
    cloneStatus('Voice cloned ✓');
  } catch {}
}
async function onVoiceUpload() {
  const file = els.voiceUploadInput.files && els.voiceUploadInput.files[0]; els.voiceUploadInput.value = '';
  if (!file) return;
  cloneStatus('Cloning…');
  try { await cloneFromArrayBuffer(await file.arrayBuffer(), file.type || 'audio/wav'); cloneStatus('Voice cloned ✓'); }
  catch (err) { cloneStatus(`Clone failed: ${err.message}`, true); }
}
// Record a short mic sample (press to start, press again or auto-stop), then
// clone from it. Uses a fresh mic stream so it doesn't disturb the live graph.
let cloneRec = null, cloneChunks = [];
async function onVoiceRecord() {
  if (cloneRec && cloneRec.state === 'recording') { cloneRec.stop(); return; }
  if (typeof MediaRecorder === 'undefined') { cloneStatus('Recording unsupported here', true); return; }
  let stream;
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); }
  catch { cloneStatus('Microphone denied', true); return; }
  cloneChunks = [];
  cloneRec = new MediaRecorder(stream);
  cloneRec.ondataavailable = (e) => { if (e.data && e.data.size) cloneChunks.push(e.data); };
  cloneRec.onstop = async () => {
    stream.getTracks().forEach((t) => t.stop());
    els.voiceRecordBtn.textContent = 'Record sample'; els.voiceRecordBtn.classList.remove('active');
    cloneStatus('Cloning…');
    const cmime = cloneRec.mimeType || 'audio/webm';
    try { await cloneFromArrayBuffer(await new Blob(cloneChunks, { type: cmime }).arrayBuffer(), cmime); cloneStatus('Voice cloned ✓'); }
    catch (err) { cloneStatus(`Clone failed: ${err.message}`, true); }
    cloneRec = null;
  };
  cloneRec.start();
  els.voiceRecordBtn.textContent = 'Stop'; els.voiceRecordBtn.classList.add('active');
  cloneStatus('Recording… speak ~10s');
  setTimeout(() => { if (cloneRec && cloneRec.state === 'recording') cloneRec.stop(); }, 12000);
}
function renderInputMode() {
  for (const b of els.inputMode.querySelectorAll('.seg-btn')) {
    const on = b.dataset.mode === input.mode;
    b.classList.toggle('active', on);
    b.setAttribute('aria-pressed', String(on));
  }
  els.vadSensRow.hidden = input.mode !== 'vad';
  setTalkUi();
}
// Two DISTINCT controls, swapped by mode:
//   push-to-talk → the #ptt press-and-hold button (the only thing you press).
//   hands-free   → the #listen indicator (a pulsing mic; never a press target).
// Reconnect / loading / error states force the press button (it owns its own
// label + is the Reconnect affordance), so `showPress()` handles those.
function showPress(label) {
  els.ptt.hidden = false;
  els.listen.hidden = true;
  if (label != null) els.pttLabel.textContent = label;
}
function setTalkUi() {
  if (disconnected || !ready) return; // reconnect/loading own the press button
  if (input.mode === 'vad') {
    // Hands-free: hide the button entirely, show the listening indicator.
    els.ptt.hidden = true;
    els.ptt.classList.remove('held');
    els.listen.hidden = false;
    els.listen.classList.toggle('speaking', agentSpeaking && !input.turnActive);
    els.listenLabel.textContent = input.turnActive
      ? 'Listening…'
      : (agentSpeaking ? 'Speaking…' : 'Listening — just speak');
  } else {
    showPress(input.turnActive ? 'Release to send' : 'Hold to talk');
  }
}


// ---------------------------------------------------------------------------
// progress bar — aggregate by bytes within the current stage (smooth, not flippy)
// ---------------------------------------------------------------------------
let dlStage = null; const dlFiles = new Map();
const STAGE_LABEL = { stt: 'speech model', llm: 'language model', tts: 'voice model' };
function onProgress(p) {
  els.progress.hidden = false;
  if (p.stage !== dlStage) { dlStage = p.stage; dlFiles.clear(); }
  if (p.file) {
    const cur = dlFiles.get(p.file) || { loaded: 0, total: 0 };
    if (typeof p.total === 'number' && p.total > 0) cur.total = p.total;
    if (p.status === 'done') cur.loaded = cur.total || cur.loaded;
    else if (typeof p.loaded === 'number') cur.loaded = p.loaded;
    else if (typeof p.progress === 'number' && cur.total) cur.loaded = (p.progress / 100) * cur.total;
    dlFiles.set(p.file, cur);
  }
  let loaded = 0, total = 0; for (const f of dlFiles.values()) { loaded += f.loaded; total += f.total; }
  const pct = total > 0 ? Math.min(100, Math.round((loaded / total) * 100)) : (typeof p.progress === 'number' ? Math.round(p.progress) : null);
  if (pct != null) els.bar.style.width = `${pct}%`;
  setStatus(`Loading ${STAGE_LABEL[p.stage] || p.stage || 'models'}${pct != null ? ' ' + pct + '%' : '…'}`);
}

// ---------------------------------------------------------------------------
// flow
// ---------------------------------------------------------------------------
const readyHint = () => input.mode === 'vad' ? 'hands-free, just speak.' : 'hold the button and speak.';
function fail(msg) { setStatus(msg, true); els.ptt.disabled = true; els.ptt.classList.remove('held'); showPress('Unavailable'); setState('error'); }
function markReady(msg) { ready = true; reconnectAttempts = 0; disconnected = false; clearTimeout(reconnectTimer); els.ptt.disabled = false; setTalkUi(); setState('listening'); if (msg) setStatus(msg); }

async function init() {
  els.picker.hidden = true; els.liveUi.hidden = false; idleOrb && idleOrb.destroy(); idleOrb = null;
  els.label.textContent = headerLabel();
  orb = createAvatar(avatarStyle, els.orb, { avatarUrl: vrmUrl }); orb.setState('connecting');
  bg = createBgHalo(els.bg, {}); bg.setState('idle');
  mountAvatarPicker(els.avatarPicker, { value: avatarStyle, onSelect: setStyle, vrmValue: vrmId, onSelectVrm: setVrmModel });

  // 1. Resolve the agent's capabilities — the ONE interface. There is no
  //    "voice agent" and no /voice-config: `host.agents.get(ref).capabilities()`
  //    works for ANY agent (capabilities are non-secret + ungated server-side).
  //    A general text agent → execution 'cloud' → HYBRID voice (on-device STT →
  //    the agent's cloud brain over the relay/UAMP → on-device TTS); a model
  //    with realtime audio → execution 'realtime' (provider full-duplex).
  setStatus('Resolving agent…');
  vlog('init ref=%s grant=%s', agentRef, connectedByGrant);
  if (!host.agents) { fail('Voice needs a workspace host.'); return; }
  {
    try {
      const a = await host.agents.get(agentRef);
      const caps = await a.capabilities();
      execution = caps.execution || 'cloud';
      agentInput = Array.isArray(caps.input) && caps.input.length ? caps.input : ['text'];
      agentOutput = Array.isArray(caps.output) && caps.output.length ? caps.output : ['text'];
      if (caps.voiceId) cfg.voiceId = caps.voiceId;
      if (caps.model) cfg.model = caps.model;
      if (caps.systemPrompt) cfg.systemPrompt = caps.systemPrompt;
      if (caps.avatarUrl) cfg.avatarUrl = caps.avatarUrl;
      if (caps.displayName) agentName = caps.displayName;
      if (caps.username) agentUsername = caps.username;
      vlog('caps exec=%s in=%o out=%o model=%s voice=%s', execution, agentInput, agentOutput, caps.model || '?', caps.voiceId || '?');
    } catch (err) { fail(`Could not resolve agent capabilities: ${err.message}`); return; }
  }

  // Identity: prefer the @handle, then display name; render its avatar as the core.
  els.label.textContent = headerLabel();
  if (cfg.avatarUrl) orb.setAvatar(cfg.avatarUrl);

  // Which provider-native directions does this agent support?
  //   STT native — the agent ACCEPTS audio (realtime full-duplex, OR a
  //     multimodal cloud agent like gemini-flash that transcribes natively).
  //   TTS native — the agent EMITS audio (realtime providers only).
  nativeSttAvailable = execution !== 'local' && agentInput.includes('audio');
  nativeTtsAvailable = execution === 'realtime' && agentOutput.includes('audio');
  // On-device TTS is only viable when the agent can give us text: always for
  // cloud/local (the LLM emits text), but for realtime ONLY if the provider
  // can answer in text (output includes 'text').
  ttsTextAvailable = execution !== 'realtime' || agentOutput.includes('text');

  // Resolve on-device SPEECH model ids (kv override → catalog default). The
  // widget only does STT/TTS on-device; the LLM is the agent's, never ours.
  try { sttModel = (await host.kv.get('sttModel')) || host.infer.STT_MODELS[0].id; } catch { sttModel = host.infer.STT_MODELS[0].id; }
  try { ttsModel = (await host.kv.get('ttsModel')) || host.infer.TTS_MODELS[0].id; } catch { ttsModel = host.infer.TTS_MODELS[0].id; }

  // Resolve per-direction engines: default to Native when available (so a
  // realtime/audio-capable agent streams directly with no model download);
  // otherwise (or when a seeded engine's native direction isn't available)
  // fall back to an on-device model id.
  if (sttEngine === 'native' && !nativeSttAvailable) sttEngine = sttModel;
  if (ttsEngine === 'native' && !nativeTtsAvailable) ttsEngine = ttsModel;
  // Q1 guard: a realtime agent with no text output can't drive a custom voice
  // — force its native voice (and the picker hides on-device TTS below).
  if (execution === 'realtime' && !ttsTextAvailable && ttsEngine !== 'native') {
    vlog('guard: realtime agent has no text output → forcing native TTS (custom voice unavailable)');
    ttsEngine = 'native';
  }
  if (sttEngine !== 'native') sttModel = sttEngine;
  if (ttsEngine !== 'native') ttsModel = ttsEngine;

  // Match a 3D avatar to the agent's voice gender (default VRM only — a
  // user-picked avatar wins). No-op for non-VRM styles / unknown voices.
  applyVoiceGenderAvatar();

  // Derive the adapter from (execution, engines). The widget is a VOICE I/O
  // surface for the agent — it NEVER runs the LLM; the agent IS the brain
  // (cloud, or itself on-device — invisible here, reached over UAMP/relay):
  //   realtime → provider full-duplex relay (per-direction modalities).
  //   cloud    → hybrid: on-device (or native) STT → the agent's brain over
  //              UAMP/relay → on-device TTS. Only text crosses the wire.
  if (execution === 'realtime') {
    adapter = relayAdapter({ audioIn: sttEngine === 'native', audioOut: ttsEngine === 'native' });
  } else {
    adapter = hybridAdapter(sttEngine === 'native');
  }
  vlog('pipeline stt=%s tts=%s exec=%s mode=%s webgpu=%s ttsText=%s %s',
    sttEngine, ttsEngine, execution, adapter.mode, !!adapter.needsWebGPU, ttsTextAvailable,
    connectedByGrant ? '(driving via host.agents.uamp)' : '(driving via relay)');

  mountEnginePickers();
  els.hint.textContent = adapter.needsWebGPU
    ? 'On-device models · first use downloads them · ⚙ for voices & models'
    : 'Speak over the agent to interrupt · ⚙ for voices & models · headphones recommended';

  // 4. WebGPU gate (on-device/hybrid only).
  if (adapter.needsWebGPU && !(await host.infer.hasWebGPU())) {
    els.banner.hidden = false;
    setStatus('On-device voice needs WebGPU — try Chrome, Edge, or Brave with WebGPU enabled.', true);
    setState('error'); showPress('WebGPU required'); return;
  }

  // 5. Mic, then the per-mode init (relay / model load).
  setStatus('Requesting microphone…');
  try { await startMic(); } catch (err) { fail(`Microphone denied: ${err.message}`); showPress('Mic blocked'); return; }
  await adapter.init();

  // 6. Restore a persisted cloned voice (on-device TTS pipelines only — the
  // model must be loaded and `clonable`). No-op otherwise / when none saved.
  if (adapter.modelTasks && adapter.modelTasks.includes('tts')) {
    const m = host.infer.TTS_MODELS.find((x) => x.id === ttsModel);
    if (m && m.clonable) await rehydrateCloneSample();
  }
}

function showPicker(msg) { els.liveUi.hidden = true; els.picker.hidden = false; setStatus(msg || 'Tap to talk to the default agent, or enter a handle.'); }
function connectTo(ref) { agentRef = (ref || '').replace(/^@/, ''); if (agentRef) init(); }

function cleanup() {
  // Mark deliberate so the relay's onclose doesn't kick off a reconnect.
  intentionalClose = true; disconnected = false; clearTimeout(reconnectTimer);
  try { adapter && adapter.dispose(); } catch {}
  try { micProc && (micProc.onaudioprocess = null); } catch {}
  try { micStream?.getTracks().forEach((t) => t.stop()); } catch {}
  try { micCtx?.close(); outCtx?.close(); } catch {}
  orb && orb.destroy(); idleOrb && idleOrb.destroy(); bg && bg.destroy();
}

async function bootstrap() {
  try { await host.ready(); } catch {}
  // Idle decoration on the connect screen.
  idleOrb = createAvatar(avatarStyle, els.orbIdle, { avatarUrl: vrmUrl }); idleOrb.setState('idle');
  // Seedable presentation settings (initialKv → host.kv): avatar, vrm, input mode, models.
  try { const vid = await host.kv.get('vrmId'); const m = VRM_AVATARS.find((v) => v.id === vid); if (m) { vrmId = m.id; vrmUrl = m.url; vrmUserChosen = true; } } catch {}
  try { const s = await host.kv.get('avatarStyle'); if (typeof s === 'string') avatarStyle = s; } catch {}
  try { const im = await host.kv.get('inputMode'); if (im === 'vad' || im === 'ptt') input.mode = im; } catch {}
  try { const sv = await host.kv.get('vadSensitivity'); if (sv != null) { els.vadSens.value = String(sv); input.setSensitivity(Number(sv)); } } catch {}
  // Per-direction engine choices (resolved against the agent's capabilities in init()).
  try { const e = await host.kv.get('sttEngine'); if (typeof e === 'string' && e) sttEngine = e; } catch {}
  try { const e = await host.kv.get('ttsEngine'); if (typeof e === 'string' && e) ttsEngine = e; } catch {}
  try { const v = await host.kv.get('ttsVoiceId'); if (typeof v === 'string' && v) ttsVoiceId = v; } catch {}
  try { const st = await host.kv.get('showTranscript'); if (typeof st === 'boolean') showTranscript = st; } catch {}
  renderInputMode();
  renderShowText();

  const fromQuery = new URL(location.href).searchParams.get('agentId');
  if (fromQuery) return connectTo(fromQuery);
  try { const fromKv = await host.kv.get('agentId'); if (fromKv && typeof fromKv === 'string') return connectTo(fromKv); } catch {}
  // Mounted as an agent's UI: the host pre-grants the connected agent, so
  // `host.agents.list()` surfaces it (by id). Auto-connect over the new
  // host.agents surface rather than showing the manual handle picker.
  try {
    if (host.agents) {
      const granted = await host.agents.list();
      const a = Array.isArray(granted) && granted.find((r) => r && r.kind === 'agent' && r.id);
      if (a) { connectedByGrant = true; connectedChatId = (typeof a.chatId === 'string' && a.chatId) ? a.chatId : ''; return connectTo(a.id); }
    }
  } catch {}
  showPicker();
}

// ---- wiring ----
els.ptt.addEventListener('mousedown', (e) => input.press(e));
els.ptt.addEventListener('touchstart', (e) => input.press(e), { passive: false });
window.addEventListener('mouseup', (e) => input.release(e));
els.ptt.addEventListener('touchend', (e) => input.release(e), { passive: false });
window.addEventListener('keydown', (e) => { if (e.code === 'Space' && !e.repeat && document.activeElement?.tagName !== 'INPUT') input.press(e); });
window.addEventListener('keyup', (e) => { if (e.code === 'Space') input.release(e); });
els.gear.addEventListener('click', () => els.settings.hidden = !els.settings.hidden);
els.settingsClose.addEventListener('click', () => els.settings.hidden = true);
els.inputMode.addEventListener('click', (e) => { const b = e.target.closest('.seg-btn'); if (b) input.setMode(b.dataset.mode); });
els.showText && els.showText.addEventListener('click', (e) => { const b = e.target.closest('.seg-btn'); if (b) setShowText(b.dataset.show === 'on'); });
els.vadSens.addEventListener('input', () => input.setSensitivity(Number(els.vadSens.value)));
els.voiceCloneToggle.addEventListener('click', () => {
  const open = els.voiceClonePanel.hidden;
  els.voiceClonePanel.hidden = !open;
  els.voiceCloneToggle.classList.toggle('active', open);
  els.voiceCloneToggle.setAttribute('aria-pressed', String(open));
  if (!open) cloneStatus('');
});
els.voiceUploadBtn.addEventListener('click', () => els.voiceUploadInput.click());
els.voiceUploadInput.addEventListener('change', onVoiceUpload);
els.voiceRecordBtn.addEventListener('click', onVoiceRecord);
els.quickConnect.addEventListener('click', () => connectTo(DEFAULT_AGENT));
els.pickerGo.addEventListener('click', () => { const v = els.pickerInput.value.trim(); if (v) connectTo(v); else els.pickerInput.focus(); });
els.pickerInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') { const v = els.pickerInput.value.trim(); if (v) connectTo(v); } });
window.addEventListener('beforeunload', cleanup);

// Wheel anywhere over the avatar/transcript scrolls the TRANSCRIPT. The
// transcript is pointer-events:none (so a mouse DRAG in the gaps falls through
// to rotate the avatar), which also means it can't receive wheel itself — so we
// scroll it programmatically from the orb-wrap. Capture + preventDefault stops
// the 3D canvas from also reacting; no-op when there's nothing to scroll (the
// avatar then handles the wheel).
{
  const orbWrap = els.transcript && els.transcript.parentElement;
  if (orbWrap) {
    orbWrap.addEventListener('wheel', (e) => {
      const t = els.transcript;
      if (!t || t.scrollHeight <= t.clientHeight + 1) return;
      t.scrollTop += e.deltaY;
      e.preventDefault();
      e.stopPropagation();
    }, { passive: false, capture: true });
  }
}

bootstrap();
