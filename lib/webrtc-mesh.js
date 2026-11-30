/**
 * Reusable mesh-WebRTC engine for collab widgets — voice/video/screen
 * over an EXISTING `host.collab` provider. Signaling rides the reserved
 * `webrtc.*` awareness namespace (ADR-v3-19); TURN creds come from the
 * collab JWT (`tok.turn`); STUN falls back to a public server.
 *
 * Differs from the standalone `multi-party-rtc` widget in one way: here
 * a call is OPT-IN. A peer "joins the call" by advertising a `vcall`
 * awareness field; the mesh only opens an RTCPeerConnection to peers
 * that are also in the call. This lets the same room host people who
 * are only on the board (no camera) alongside people on the call.
 *
 * Single-provider design: the host widget passes its board provider, so
 * a call peer's awareness clientID === their board-presence clientID —
 * the face tile and the cursor/avatar are the same identity.
 *
 *   const mesh = createVideoMesh({ provider, tok }, {
 *     onLocalStream, onPeerStream, onPeerGone, onActiveSpeaker,
 *     onState, onError,
 *   });
 *   await mesh.join({ video: true, audio: true, name, avatar });
 *   mesh.setMic(false); mesh.setCam(false);
 *   await mesh.shareScreen(); mesh.stopScreen();
 *   mesh.leave();
 *
 * No imports — kept dependency-free so it bundles under the widget CSP
 * and can be dynamically imported from any collab widget.
 */

const DEFAULT_MAX_PEERS = 8;
const STUN_FALLBACK = 'stun:stun.l.google.com:19302';

/** Polite peer = the LARGER clientID (perfect-negotiation glare rule). */
function isPolite(myId, remoteId) {
  return myId > remoteId;
}

/** Build RTCConfiguration from the collab token's `turn` claim. */
function buildRtcConfig(turn) {
  const iceServers = [{ urls: STUN_FALLBACK }];
  // The portal ships `turn.urls` (an array — Cloudflare returns udp/tcp/tls
  // variants so the browser can fall back when UDP is blocked). Tolerate a
  // legacy single `turn.url` too.
  const urls = turn && (turn.urls || (turn.url ? [turn.url] : null));
  if (urls && urls.length && turn.username) {
    iceServers.push({ urls, username: turn.username, credential: turn.credential });
  }
  return { iceServers, bundlePolicy: 'max-bundle' };
}

export function createVideoMesh(env, handlers = {}) {
  const { provider, tok, getTurn } = env;
  const maxPeers = env.maxPeers || DEFAULT_MAX_PEERS;
  const aw = provider && provider.awareness;
  if (!aw) throw new Error('createVideoMesh: provider.awareness required');

  const myId = aw.clientID;
  // STUN-only until join() lazily fetches TURN creds — so merely constructing
  // the mesh (or never starting a call) costs no relay-provider round-trip.
  let rtcConfig = buildRtcConfig(null);

  const emit = (name, ...args) => {
    const fn = handlers['on' + name];
    if (typeof fn === 'function') {
      try {
        fn(...args);
      } catch (_) {
        /* handler errors must not break signaling */
      }
    }
  };

  let localStream = null;
  let camStream = null; // retained while screen-sharing so we can restore
  let inCall = false;
  let micOn = true;
  let camOn = true;
  let selfMeta = { name: 'anon', avatar: null };

  // clientId -> { pc, polite, makingOffer, ignoreOffer }
  const pcs = new Map();
  // outbound signal sequence + per-remote last-seen (dedupe; awareness
  // can't delete old keys so we monotonically version envelopes).
  let mySeq = 0;
  const lastSeen = new Map();

  // ── active-speaker detection (WebAudio RMS) ───────────────────────
  const meters = new Map(); // clientId -> { ac, an, buf, hist }
  let speakerTimer = null;
  let activeSpeaker = null;

  function attachMeter(clientId, stream) {
    if (!stream || !stream.getAudioTracks().length) return;
    let ac;
    try {
      ac = new (window.AudioContext || window.webkitAudioContext)();
    } catch (_) {
      return;
    }
    const src = ac.createMediaStreamSource(stream);
    const an = ac.createAnalyser();
    an.fftSize = 256;
    src.connect(an);
    meters.set(clientId, { ac, an, buf: new Uint8Array(an.fftSize), hist: [] });
  }
  function detachMeter(clientId) {
    const m = meters.get(clientId);
    if (m && m.ac) {
      try {
        m.ac.close();
      } catch (_) {}
    }
    meters.delete(clientId);
  }
  function startSpeakerLoop() {
    if (speakerTimer) return;
    speakerTimer = setInterval(() => {
      let best = { id: null, peak: 0 };
      for (const [id, m] of meters) {
        m.an.getByteTimeDomainData(m.buf);
        let sum = 0;
        for (let i = 0; i < m.buf.length; i++) {
          const v = m.buf[i] - 128;
          sum += v * v;
        }
        const rms = Math.sqrt(sum / m.buf.length);
        m.hist.push(rms);
        while (m.hist.length > 5) m.hist.shift();
        const peak = Math.max(...m.hist);
        if (peak > best.peak && peak > 8) best = { id, peak };
      }
      if (best.id !== activeSpeaker) {
        activeSpeaker = best.id;
        emit('ActiveSpeaker', activeSpeaker);
      }
    }, 200);
  }
  function stopSpeakerLoop() {
    if (speakerTimer) clearInterval(speakerTimer);
    speakerTimer = null;
    activeSpeaker = null;
  }

  // ── awareness signaling ───────────────────────────────────────────
  function postSignal(remoteId, payload) {
    mySeq += 1;
    const prev = (aw.getLocalState() || {}).webrtc || {};
    aw.setLocalStateField('webrtc', {
      ...prev,
      [remoteId]: { ...payload, seq: mySeq, from: myId },
    });
  }

  function setCallPresence(on) {
    aw.setLocalStateField('vcall', on ? { name: selfMeta.name, avatar: selfMeta.avatar } : null);
  }

  function peerName(remoteId) {
    const s = aw.getStates().get(remoteId);
    return (s && s.vcall && s.vcall.name) || (s && s.user && s.user.name) || String(remoteId);
  }
  function peerMeta(remoteId) {
    const s = aw.getStates().get(remoteId) || {};
    const v = s.vcall || {};
    return { name: peerName(remoteId), avatar: v.avatar || (s.user && s.user.avatar) || null };
  }

  function ensurePC(remoteId) {
    if (pcs.has(remoteId)) return pcs.get(remoteId);
    if (pcs.size >= maxPeers - 1) {
      emit('Error', `Call is full (${maxPeers} max) — you're connected as a spectator.`);
      return null;
    }
    const polite = isPolite(myId, remoteId);
    const pc = new RTCPeerConnection(rtcConfig);
    const entry = { pc, polite, makingOffer: false, ignoreOffer: false };
    pcs.set(remoteId, entry);

    if (localStream) {
      for (const track of localStream.getTracks()) pc.addTrack(track, localStream);
    }

    pc.onicecandidate = (ev) => {
      if (ev.candidate) postSignal(remoteId, { type: 'candidate', candidate: ev.candidate.toJSON() });
    };
    pc.ontrack = (ev) => {
      const stream = ev.streams[0];
      if (!stream) return;
      if (stream.getAudioTracks().length && !meters.has(remoteId)) attachMeter(remoteId, stream);
      emit('PeerStream', remoteId, stream, peerMeta(remoteId));
    };
    pc.onnegotiationneeded = async () => {
      try {
        entry.makingOffer = true;
        await pc.setLocalDescription();
        postSignal(remoteId, { type: pc.localDescription.type, sdp: pc.localDescription.sdp });
      } catch (_) {
        /* glare resolves on the next pass */
      } finally {
        entry.makingOffer = false;
      }
    };
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed' || pc.connectionState === 'closed') tearDown(remoteId);
    };
    emit('State', publicState());
    return entry;
  }

  function tearDown(remoteId) {
    const entry = pcs.get(remoteId);
    if (entry) {
      try {
        entry.pc.close();
      } catch (_) {}
      pcs.delete(remoteId);
    }
    detachMeter(remoteId);
    emit('PeerGone', remoteId);
    emit('State', publicState());
  }

  async function handleSignal(remoteId, msg) {
    const seq = msg.seq || 0;
    if (seq <= (lastSeen.get(remoteId) || 0)) return;
    lastSeen.set(remoteId, seq);
    const entry = ensurePC(remoteId);
    if (!entry) return;
    const { pc, polite } = entry;
    try {
      if (msg.type === 'offer' || msg.type === 'answer') {
        const collision = msg.type === 'offer' && (entry.makingOffer || pc.signalingState !== 'stable');
        entry.ignoreOffer = !polite && collision;
        if (entry.ignoreOffer) return;
        await pc.setRemoteDescription({ type: msg.type, sdp: msg.sdp });
        if (msg.type === 'offer') {
          await pc.setLocalDescription();
          postSignal(remoteId, { type: pc.localDescription.type, sdp: pc.localDescription.sdp });
        }
      } else if (msg.type === 'candidate') {
        try {
          await pc.addIceCandidate(msg.candidate);
        } catch (e) {
          if (!entry.ignoreOffer) throw e;
        }
      }
    } catch (_) {
      /* glare + ICE reorder rarely yield actionable errors */
    }
  }

  // Spin PCs up for callers we haven't connected to; tear down peers
  // that left the room OR left the call. Lower clientId initiates.
  function onAwarenessChange() {
    const states = aw.getStates();
    const callers = new Set();
    states.forEach((s, cid) => {
      if (cid === myId) return;
      const isCaller = !!(s && s.vcall);
      if (isCaller) {
        callers.add(cid);
        if (inCall && cid > myId) ensurePC(cid);
      }
      const env = s && s.webrtc && s.webrtc[String(myId)];
      if (inCall && isCaller && env) handleSignal(cid, env);
    });
    for (const cid of [...pcs.keys()]) {
      if (!callers.has(cid)) tearDown(cid);
    }
  }
  let awHandler = null;

  // ── public API ────────────────────────────────────────────────────
  function publicState() {
    return { inCall, micOn, camOn, peerCount: pcs.size, screen: !!camStream };
  }

  async function join(opts = {}) {
    if (inCall) return publicState();
    selfMeta = { name: opts.name || 'anon', avatar: opts.avatar || null };

    // Fetch relay (TURN) creds lazily — ONLY now, when a call actually starts.
    // `getTurn` hits the provider (Cloudflare); falling back to a token-embedded
    // `tok.turn` keeps older callers working. Failure → STUN-only (most peers
    // still connect P2P).
    try {
      const turn = getTurn ? await getTurn() : (tok && tok.turn) || null;
      rtcConfig = buildRtcConfig(turn);
    } catch (_) {
      /* keep STUN-only rtcConfig */
    }

    try {
      localStream = await navigator.mediaDevices.getUserMedia({
        audio: opts.audio !== false,
        video: opts.video !== false ? { width: 640, height: 480 } : false,
      });
    } catch (_) {
      try {
        localStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      } catch (e) {
        emit('Error', 'Could not access mic / camera: ' + ((e && e.message) || 'denied'));
      }
    }
    inCall = true;
    micOn = true;
    camOn = !!(localStream && localStream.getVideoTracks().length);
    if (localStream) {
      attachMeter(myId, localStream);
      emit('LocalStream', localStream);
    }
    startSpeakerLoop();
    setCallPresence(true);
    awHandler = onAwarenessChange;
    aw.on('change', awHandler);
    // Connect to everyone already in the call (lower id initiates).
    onAwarenessChange();
    emit('State', publicState());
    return publicState();
  }

  function leave() {
    if (!inCall) return;
    inCall = false;
    if (awHandler) {
      aw.off('change', awHandler);
      awHandler = null;
    }
    for (const id of [...pcs.keys()]) tearDown(id);
    stopSpeakerLoop();
    if (localStream) {
      for (const t of localStream.getTracks()) t.stop();
      localStream = null;
    }
    if (camStream) {
      for (const t of camStream.getTracks()) t.stop();
      camStream = null;
    }
    detachMeter(myId);
    setCallPresence(false);
    // Clear our outbound signaling so stale envelopes don't linger.
    aw.setLocalStateField('webrtc', {});
    emit('State', publicState());
  }

  function setMic(on) {
    micOn = on;
    if (localStream) for (const t of localStream.getAudioTracks()) t.enabled = on;
    emit('State', publicState());
  }
  function setCam(on) {
    camOn = on;
    if (localStream) for (const t of localStream.getVideoTracks()) t.enabled = on;
    emit('State', publicState());
  }

  async function shareScreen() {
    let screen;
    try {
      screen = await navigator.mediaDevices.getDisplayMedia({ video: true });
    } catch (e) {
      emit('Error', 'Screen share cancelled.');
      return null;
    }
    const screenTrack = screen.getVideoTracks()[0];
    if (!screenTrack) return null;
    camStream = localStream; // remember the camera so we can restore
    for (const entry of pcs.values()) {
      const sender = entry.pc.getSenders().find((s) => s.track && s.track.kind === 'video');
      if (sender) await sender.replaceTrack(screenTrack);
    }
    screenTrack.addEventListener('ended', () => stopScreen());
    // Surface the screen locally (audio kept from the camera stream).
    const localView = new MediaStream([screenTrack, ...(camStream ? camStream.getAudioTracks() : [])]);
    emit('LocalStream', localView, { screen: true });
    emit('State', publicState());
    return screen;
  }

  async function stopScreen() {
    if (!camStream) return;
    const camTrack = camStream.getVideoTracks()[0];
    for (const entry of pcs.values()) {
      const sender = entry.pc.getSenders().find((s) => s.track && s.track.kind === 'video');
      if (sender && camTrack) await sender.replaceTrack(camTrack);
    }
    emit('LocalStream', camStream);
    camStream = null;
    emit('State', publicState());
  }

  return {
    join,
    leave,
    setMic,
    setCam,
    shareScreen,
    stopScreen,
    getState: publicState,
    peerIds: () => [...pcs.keys()],
    peerMeta,
    myId,
  };
}
