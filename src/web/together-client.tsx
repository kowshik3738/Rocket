import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { apiUrl, isMissingNativeServerUrl, wsUrl } from './config';
import { getIdTokenOrNull } from './firebase';
import { useRocket } from './store';
import {
  ActiveDirectCall,
  CallLogOutcome,
  ControllerMode,
  DirectCallDelivery,
  DirectCallKind,
  formatCallLogMessageText,
  GAME_CONFIG,
  GameRoomSummary,
  GameState,
  GameType,
  IncomingGameInvite,
  IncomingWatchInvite,
  LiveChatReplyPreview,
  ServerWatchRoom,
  ServerWatchRoomSummary,
  WatchRoomMessage,
  WatchSourceType,
} from './types';
import {
  acceptFirestoreCallDoc,
  addFirestoreIceCandidate,
  createFirestoreCallDoc,
  fetchFirestoreIncomingCall,
  getCallCollection,
  subscribeFirestoreCallDoc,
  subscribeFirestoreCandidates,
  subscribeIncomingFirestoreCalls,
  transitionFirestoreCallPhase,
  updateFirestoreCallMediaState,
  type FirestoreIncomingCall,
} from './firestore-calls';
import { notifyServerOfCall, type PushIncomingCallPayload } from './push';
import {
  silenceIncomingCallAlert,
  startIncomingCallAlert,
  startOutgoingRingback,
  stopIncomingCallAlert,
  stopOutgoingRingback,
  subscribeIncomingSilence,
} from './call-audio';
import {
  applyNativeCallAudioRoute,
  detectWebAudioRoutes,
  enterNativeCallAudio,
  exitNativeCallAudio,
  isNativeCallAudioRoutingSupported,
  subscribeNativeCallAudioRoute,
  type CallAudioRoute,
} from './call-audio-route';
import {
  canCaptureScreen,
  isNativeScreenShareSupported,
  startNativeScreenShare,
  type NativeScreenShareSession,
} from './native-screen-share';

export interface FloatingReaction {
  id: string;
  emoji: string;
  senderName: string;
  leftPercent: number;
}

interface TogetherContextValue {
  connected: boolean;
  connectionError: string | null;
  retryConnection: () => void;
  socketId: string | null;
  rooms: ServerWatchRoomSummary[];
  activeRoom: ServerWatchRoom | null;
  serverOffsetMs: number;
  incomingInvite: IncomingWatchInvite | null;
  floatingReactions: FloatingReaction[];
  lastPlaybackActor: string | null;
  localScreenStream: MediaStream | null;
  remoteScreenStream: MediaStream | null;
  isMicOn: boolean;
  remoteAudioStreams: Array<{ socketId: string; stream: MediaStream }>;
  dismissInvite: () => void;
  createRoom: (input: {
    title: string;
    sourceType: WatchSourceType;
    mediaUrl: string;
    mediaTitle: string;
    controllerMode: ControllerMode;
    invitedUids: string[];
  }) => void;
  joinRoom: (opts: { roomId?: string; code?: string }) => void;
  leaveRoom: () => void;
  endRoom: () => void;
  sendPlayback: (action: 'play' | 'pause' | 'seek' | 'rate' | 'sync_request', opts?: { currentTime?: number; playbackRate?: number }) => void;
  updateRoomSettings: (controllerMode: ControllerMode) => void;
  switchRoomSource: (sourceType: WatchSourceType, mediaUrl: string, mediaTitle: string) => void;
  clearRoomMedia: () => void;
  addToQueue: (title: string, sourceType: WatchSourceType, mediaUrl: string) => void;
  playQueueItem: (itemId: string) => void;
  removeQueueItem: (itemId: string) => void;
  sendRoomChat: (text: string, replyTo?: LiveChatReplyPreview | null) => void;
  reactToRoomMessage: (messageId: string, emoji: string) => void;
  setRoomTyping: (isTyping: boolean) => void;
  roomTypingUsers: Array<{ uid: string; name: string }>;
  sendRoomReaction: (reaction: string) => void;
  inviteFriendsToRoom: (uids: string[]) => void;
  startScreenShare: () => Promise<boolean>;
  stopScreenShare: () => void;
  toggleMic: () => Promise<void>;
  uploadLocalVideo: (file: File, onProgress?: (pct: number) => void) => Promise<string>;
  games: GameRoomSummary[];
  activeGame: GameState | null;
  incomingGameInvite: IncomingGameInvite | null;
  dismissGameInvite: () => void;
  createGame: (input: { gameType: GameType; title?: string; invitedUids?: string[] }) => void;
  joinGame: (opts: { gameId?: string; code?: string }) => void;
  leaveGame: () => void;
  deleteGame: (gameId?: string) => void;
  sendGameMove: (payload: Record<string, unknown>) => void;
  requestRematch: () => void;
  sendGameChat: (text: string, replyTo?: LiveChatReplyPreview | null) => void;
  reactToGameMessage: (messageId: string, emoji: string) => void;
  setGameTyping: (isTyping: boolean) => void;
  gameTypingUsers: Array<{ uid: string; name: string }>;
  inviteFriendsToGame: (uids: string[]) => void;
  activeCall: ActiveDirectCall | null;
  localCallStream: MediaStream | null;
  remoteCallStream: MediaStream | null;
  isCallMicMuted: boolean;
  isCallCameraOff: boolean;
  isRemoteCameraOff: boolean;
  callAudioBoost: 'normal' | 'high' | 'max';
  cycleCallAudioBoost: () => void;
  callFacingMode: 'user' | 'environment';
  isCallMinimized: boolean;
  isIncomingSilenced: boolean;
  isIncomingCallExpanded: boolean;
  callAudioRoute: CallAudioRoute;
  availableCallAudioRoutes: CallAudioRoute[];
  bluetoothAudioName: string | null;
  selectCallAudioRoute: (route: CallAudioRoute) => void;
  expandIncomingCall: () => void;
  collapseIncomingCall: () => void;
  minimizeCall: () => void;
  expandCall: () => void;
  startCall: (input: { peerUid: string; peerName: string; peerPhotoUrl?: string | null; kind: DirectCallKind }) => Promise<void>;
  acceptCall: () => Promise<void>;
  declineCall: () => void;
  endCall: () => void;
  silenceIncomingCall: () => void;
  openIncomingCallFromPush: (payload: PushIncomingCallPayload) => void;
  toggleCallMic: () => void;
  toggleCallCamera: () => void;
  switchCallCamera: () => Promise<void>;
}

const TogetherContext = createContext<TogetherContextValue | null>(null);

const RTC_CONFIG: RTCConfiguration = {
  iceCandidatePoolSize: 8,
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun2.l.google.com:19302' },
    { urls: 'stun:stun.cloudflare.com:3478' },
  ],
};

export type CallAudioBoostLevel = 'normal' | 'high' | 'max';

const CALL_AUDIO_BOOST_KEY = 'rocket_call_audio_boost';

function readInitialCallAudioBoost(): CallAudioBoostLevel {
  if (typeof window === 'undefined') return 'max';
  try {
    const raw = window.localStorage.getItem(CALL_AUDIO_BOOST_KEY);
    if (raw === 'normal' || raw === 'high' || raw === 'max') return raw;
  } catch {
    // ignore storage errors
  }
  return 'max';
}

function tuneSdpForCallQuality(sdp: string | undefined): string | undefined {
  if (!sdp) return sdp;
  const lines = sdp.split('\r\n');
  let opusPayload: string | null = null;
  for (const line of lines) {
    const m = /^a=rtpmap:(\d+)\s+opus\/48000/i.exec(line);
    if (m) {
      opusPayload = m[1];
      break;
    }
  }
  if (!opusPayload) return sdp;
  const fmtpPrefix = `a=fmtp:${opusPayload} `;
  let updated = false;
  const out = lines.map((line) => {
    if (line.startsWith(fmtpPrefix)) {
      updated = true;
      let params = line.slice(fmtpPrefix.length);
      params = params.replace(/;?\s*usedtx=\d+/gi, '');
      params = params.replace(/;?\s*maxaveragebitrate=\d+/gi, '');
      params = `${params};usedtx=0;maxaveragebitrate=48000`.replace(/^;/, '');
      return `${fmtpPrefix}${params}`;
    }
    return line;
  });
  if (!updated) {
    const idx = out.findIndex((l) => l.startsWith(`a=rtpmap:${opusPayload} `));
    if (idx !== -1) {
      out.splice(idx + 1, 0, `${fmtpPrefix}minptime=10;useinbandfec=1;usedtx=0;maxaveragebitrate=48000`);
    }
  }
  return out.join('\r\n');
}

function applyVideoTrackHints(stream: MediaStream | null): MediaStream | null {
  if (!stream) return stream;
  for (const track of stream.getVideoTracks()) {
    try {
      if ('contentHint' in track) {
        track.contentHint = 'motion';
      }
    } catch {
      // ignore unsupported contentHint
    }
  }
  return stream;
}

function preferHardwareVideoCodec(pc: RTCPeerConnection | null): void {
  if (!pc || typeof pc.getTransceivers !== 'function') return;
  try {
    const caps =
      typeof RTCRtpSender !== 'undefined' && typeof RTCRtpSender.getCapabilities === 'function'
        ? RTCRtpSender.getCapabilities('video')
        : null;
    if (!caps?.codecs?.length) return;

    type RtpCodec = NonNullable<ReturnType<typeof RTCRtpSender.getCapabilities>>['codecs'][number];
    // Prefer hardware-accelerated H.264 first (much lower CPU & locked smooth FPS on Android WebView / mobile),
    // then VP8, then everything else as safe fallback.
    const h264: RtpCodec[] = [];
    const vp8: RtpCodec[] = [];
    const rest: RtpCodec[] = [];
    for (const codec of caps.codecs) {
      const mime = codec.mimeType.toLowerCase();
      if (mime === 'video/h264') h264.push(codec);
      else if (mime === 'video/vp8') vp8.push(codec);
      else rest.push(codec);
    }
    if (h264.length === 0 && vp8.length === 0) return;
    const ordered = [...h264, ...vp8, ...rest];
    for (const transceiver of pc.getTransceivers()) {
      const kind = transceiver.sender?.track?.kind || transceiver.receiver?.track?.kind;
      if (kind === 'video' && typeof transceiver.setCodecPreferences === 'function') {
        try {
          transceiver.setCodecPreferences(ordered);
        } catch {
          // ignore if browser rejects codec ordering for this transceiver
        }
      }
    }
  } catch {
    // ignore unsupported codec preference APIs
  }
}

function boostPeerConnectionQuality(pc: RTCPeerConnection | null): void {
  if (!pc) return;
  try {
    for (const sender of pc.getSenders()) {
      if (!sender.track || typeof sender.getParameters !== 'function' || typeof sender.setParameters !== 'function') {
        continue;
      }
      const params = sender.getParameters();
      if (!params.encodings || params.encodings.length === 0) {
        params.encodings = [{}];
      }
      if (sender.track.kind === 'video') {
        // Balanced adaptive mode keeps smooth FPS and crisp video on mobile networks instead of
        // freezing/lagging when bandwidth dips (unlike 'maintain-resolution' + 2.5 Mbps).
        params.degradationPreference = 'balanced';
        params.encodings[0].maxBitrate = 1_200_000;
        params.encodings[0].maxFramerate = 30;
      } else if (sender.track.kind === 'audio') {
        params.encodings[0].maxBitrate = 48_000;
      }
      void sender.setParameters(params).catch(() => undefined);
    }
  } catch {
    // ignore unsupported sender parameter fields on older WebViews
  }
}

async function acquireCallMediaStream(
  kind: DirectCallKind,
  audioBoost: CallAudioBoostLevel,
  onFallbackAudioOnly?: () => void,
): Promise<MediaStream> {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error('MediaDevices unavailable');
  }
  // Keep echo cancellation ON to prevent speaker feedback, disable aggressive noise suppression
  // in high/max sensitivity modes so distant/surrounding sounds are captured clearly.
  const audioConstraints: MediaTrackConstraints = {
    echoCancellation: true,
    noiseSuppression: audioBoost === 'normal',
    autoGainControl: true,
    channelCount: { ideal: 1 },
    sampleRate: { ideal: 48000 },
  };
  // Smooth adaptive mobile video sweet spot: crisp 540p–720p at locked 30fps without choking encoder
  const smoothVideoConstraints: MediaTrackConstraints = {
    facingMode: { ideal: 'user' },
    width: { ideal: 960, max: 1280 },
    height: { ideal: 540, max: 720 },
    frameRate: { ideal: 30, min: 20, max: 30 },
  };
  try {
    return applyVideoTrackHints(
      await navigator.mediaDevices.getUserMedia({
        audio: audioConstraints,
        video: kind === 'video' ? smoothVideoConstraints : false,
      }),
    )!;
  } catch {
    try {
      return applyVideoTrackHints(
        await navigator.mediaDevices.getUserMedia({
          audio: audioConstraints,
          video:
            kind === 'video'
              ? {
                  facingMode: { ideal: 'user' },
                  width: { ideal: 640 },
                  height: { ideal: 480 },
                  frameRate: { ideal: 30 },
                }
              : false,
        }),
      )!;
    } catch {
      try {
        return applyVideoTrackHints(
          await navigator.mediaDevices.getUserMedia({
            audio: true,
            video: kind === 'video',
          }),
        )!;
      } catch (err) {
        if (kind === 'video') {
          const audioOnly = await navigator.mediaDevices.getUserMedia({
            audio: true,
            video: false,
          });
          onFallbackAudioOnly?.();
          return audioOnly;
        }
        throw err;
      }
    }
  }
}

export function TogetherProvider({ children }: { children: React.ReactNode }) {
  const { currentUser, users, signedIn, showToast, openOrCreateConversation, sendDirectMessage } = useRocket();

  const [connected, setConnected] = useState(false);
  const [connectionError, setConnectionError] = useState<string | null>(null);
  const [reconnectNonce, setReconnectNonce] = useState(0);
  const [socketId, setSocketId] = useState<string | null>(null);
  const [rooms, setRooms] = useState<ServerWatchRoomSummary[]>([]);
  const [activeRoom, setActiveRoom] = useState<ServerWatchRoom | null>(null);
  const [roomTypingUsers, setRoomTypingUsers] = useState<Array<{ uid: string; name: string }>>([]);
  const [serverOffsetMs, setServerOffsetMs] = useState(0);
  const [incomingInvite, setIncomingInvite] = useState<IncomingWatchInvite | null>(null);
  const [games, setGames] = useState<GameRoomSummary[]>([]);
  const [activeGame, setActiveGame] = useState<GameState | null>(null);
  const [gameTypingUsers, setGameTypingUsers] = useState<Array<{ uid: string; name: string }>>([]);
  const [incomingGameInvite, setIncomingGameInvite] = useState<IncomingGameInvite | null>(null);
  const [activeCall, setActiveCall] = useState<ActiveDirectCall | null>(null);
  const [localCallStream, setLocalCallStream] = useState<MediaStream | null>(null);
  const [remoteCallStream, setRemoteCallStream] = useState<MediaStream | null>(null);
  const [isCallMicMuted, setIsCallMicMuted] = useState(false);
  const [isCallCameraOff, setIsCallCameraOff] = useState(false);
  const isCallCameraOffRef = useRef(false);
  isCallCameraOffRef.current = isCallCameraOff;
  const [isRemoteCameraOff, setIsRemoteCameraOff] = useState(false);
  const [callAudioBoost, setCallAudioBoost] = useState<CallAudioBoostLevel>(() => readInitialCallAudioBoost());
  const callAudioBoostRef = useRef<CallAudioBoostLevel>(callAudioBoost);
  callAudioBoostRef.current = callAudioBoost;
  const [callFacingMode, setCallFacingMode] = useState<'user' | 'environment'>('user');
  const callFacingModeRef = useRef<'user' | 'environment'>('user');
  callFacingModeRef.current = callFacingMode;
  const [isCallMinimized, setIsCallMinimized] = useState(false);
  const [isIncomingSilenced, setIsIncomingSilenced] = useState(false);
  const [isIncomingCallExpanded, setIsIncomingCallExpanded] = useState(false);
  const [callAudioRoute, setCallAudioRoute] = useState<CallAudioRoute>('earpiece');
  const callAudioRouteRef = useRef<CallAudioRoute>('earpiece');
  callAudioRouteRef.current = callAudioRoute;
  const [availableCallAudioRoutes, setAvailableCallAudioRoutes] = useState<CallAudioRoute[]>([
    'earpiece',
    'speaker',
  ]);
  const [bluetoothAudioName, setBluetoothAudioName] = useState<string | null>(null);
  const [floatingReactions, setFloatingReactions] = useState<FloatingReaction[]>([]);
  const [lastPlaybackActor, setLastPlaybackActor] = useState<string | null>(null);

  // WebRTC state for live Screen Share & Voice
  const [localScreenStream, setLocalScreenStream] = useState<MediaStream | null>(null);
  const [remoteScreenStream, setRemoteScreenStream] = useState<MediaStream | null>(null);
  const [isMicOn, setIsMicOn] = useState(false);
  const [remoteAudioStreams, setRemoteAudioStreams] = useState<
    Array<{ socketId: string; stream: MediaStream }>
  >([]);

  const wsRef = useRef<WebSocket | null>(null);
  const wsAuthedRef = useRef(false);
  const authRetriedRef = useRef(false);
  const activeRoomIdRef = useRef<string | null>(null);
  const activeRoomRef = useRef<ServerWatchRoom | null>(null);
  const socketIdRef = useRef<string | null>(null);
  const localScreenStreamRef = useRef<MediaStream | null>(null);
  const nativeScreenSessionRef = useRef<NativeScreenShareSession | null>(null);
  const localMicStreamRef = useRef<MediaStream | null>(null);
  const screenPeersRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  const audioPeersRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  const pendingRoomIceRef = useRef<Map<string, RTCIceCandidateInit[]>>(new Map());
  const callAudioEnteredForRef = useRef<string | null>(null);
  const pendingUrlCodeRef = useRef<string | null>(null);
  const pendingGameCodeRef = useRef<string | null>(null);
  const activeGameIdRef = useRef<string | null>(null);
  const activeGameRef = useRef<GameState | null>(null);
  const activeCallRef = useRef<ActiveDirectCall | null>(null);
  const directCallPcRef = useRef<RTCPeerConnection | null>(null);
  const directCallLocalStreamRef = useRef<MediaStream | null>(null);
  const directCallPendingCandidatesRef = useRef<RTCIceCandidateInit[]>([]);
  const directCallPendingOfferRef = useRef<{ callId: string; payload: RTCSessionDescriptionInit } | null>(null);
  const directCallIceFailTimerRef = useRef<number | null>(null);
  const loggedCallIdsRef = useRef<Set<string>>(new Set());
  const firestoreCallUnsubsRef = useRef<Array<() => void>>([]);
  const firestoreIncomingMapRef = useRef<Map<string, FirestoreIncomingCall>>(new Map());
  const firestoreRingTimerRef = useRef<number | null>(null);
  const pendingAcceptCallIdRef = useRef<string | null>(null);
  const acceptingCallRef = useRef(false);
  const acceptCallFnRef = useRef<() => Promise<void>>(async () => undefined);
  const declineCallFnRef = useRef<() => void>(() => undefined);
  const currentUserRef = useRef(currentUser);
  const usersRef = useRef(users);
  const openOrCreateConversationRef = useRef(openOrCreateConversation);
  const sendDirectMessageRef = useRef(sendDirectMessage);
  const showToastRef = useRef(showToast);
  const cleanupAllPeersRef = useRef<() => void>(() => undefined);
  const createScreenSenderPeerRef = useRef<
    (roomId: string, targetSocketId: string, stream: MediaStream) => Promise<void>
  >(async () => undefined);
  const createAudioSenderPeerRef = useRef<
    (roomId: string, targetSocketId: string, stream: MediaStream) => Promise<void>
  >(async () => undefined);
  const handleWebRtcSignalRef = useRef<
    (msg: {
      roomId: string;
      fromSocketId: string;
      kind: 'screen' | 'audio';
      signalType: string;
      payload: unknown;
    }) => Promise<void>
  >(async () => undefined);

  currentUserRef.current = currentUser;
  usersRef.current = users;
  openOrCreateConversationRef.current = openOrCreateConversation;
  sendDirectMessageRef.current = sendDirectMessage;
  showToastRef.current = showToast;
  activeRoomIdRef.current = activeRoom?.id ?? null;
  activeRoomRef.current = activeRoom;
  activeGameIdRef.current = activeGame?.id ?? null;
  activeGameRef.current = activeGame;
  activeCallRef.current = activeCall;

  // Read optional ?room=CODE or ?game=CODE deep link on initial mount
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const code = params.get('room');
    if (code && code.trim()) {
      pendingUrlCodeRef.current = code.trim().toUpperCase();
    }
    const gcode = params.get('game');
    if (gcode && gcode.trim()) {
      pendingGameCodeRef.current = gcode.trim().toUpperCase();
    }
  }, []);

  const sendWs = useCallback((payload: Record<string, unknown>) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
    }
  }, []);

  const cleanupDirectCall = useCallback(() => {
    stopIncomingCallAlert();
    stopOutgoingRingback();
    acceptingCallRef.current = false;
    if (firestoreRingTimerRef.current !== null) {
      window.clearTimeout(firestoreRingTimerRef.current);
      firestoreRingTimerRef.current = null;
    }
    if (firestoreCallUnsubsRef.current.length > 0) {
      firestoreCallUnsubsRef.current.forEach((u) => u());
      firestoreCallUnsubsRef.current = [];
    }
    pendingAcceptCallIdRef.current = null;
    if (directCallPcRef.current) {
      try {
        directCallPcRef.current.onicecandidate = null;
        directCallPcRef.current.ontrack = null;
        directCallPcRef.current.onconnectionstatechange = null;
        directCallPcRef.current.close();
      } catch {
        // ignore
      }
      directCallPcRef.current = null;
    }
    if (directCallLocalStreamRef.current) {
      for (const t of directCallLocalStreamRef.current.getTracks()) {
        t.stop();
      }
      directCallLocalStreamRef.current = null;
    }
    if (directCallIceFailTimerRef.current !== null) {
      window.clearTimeout(directCallIceFailTimerRef.current);
      directCallIceFailTimerRef.current = null;
    }
    directCallPendingOfferRef.current = null;
    directCallPendingCandidatesRef.current = [];
    setLocalCallStream(null);
    setRemoteCallStream(null);
    setIsCallMicMuted(false);
    setIsCallCameraOff(false);
    setIsRemoteCameraOff(false);
    setCallFacingMode('user');
    setIsCallMinimized(false);
    setIsIncomingCallExpanded(false);
    if (callAudioEnteredForRef.current) {
      callAudioEnteredForRef.current = null;
      exitNativeCallAudio();
    }
    try {
      window.RocketNativeCall?.setCallPipActive?.(false, false);
    } catch {
      // ignore missing native bridge
    }
    setCallAudioRoute('earpiece');
    setAvailableCallAudioRoutes(['earpiece', 'speaker']);
    setBluetoothAudioName(null);
    setActiveCall(null);
  }, []);

  const recordCallHistoryOnce = useCallback(
    (input: {
      callId: string;
      kind: DirectCallKind;
      peerUid: string;
      outcome: CallLogOutcome;
      durationSec: number;
    }) => {
      const myUid = currentUserRef.current.uid;
      if (!input.callId || !myUid || !input.peerUid || input.peerUid === myUid) return;
      if (loggedCallIdsRef.current.has(input.callId)) return;
      loggedCallIdsRef.current.add(input.callId);
      if (loggedCallIdsRef.current.size > 200) {
        const first = loggedCallIdsRef.current.values().next().value;
        if (first) loggedCallIdsRef.current.delete(first);
      }
      const convId = openOrCreateConversationRef.current(input.peerUid);
      const logText = formatCallLogMessageText({
        kind: input.kind,
        outcome: input.outcome,
        durationSec: input.durationSec,
      });
      sendDirectMessageRef.current(convId, logText, {
        messageId: `calllog_${input.callId}`,
      });
    },
    [],
  );

  const cleanupAllPeers = useCallback(() => {
    for (const pc of screenPeersRef.current.values()) pc.close();
    screenPeersRef.current.clear();
    for (const pc of audioPeersRef.current.values()) pc.close();
    audioPeersRef.current.clear();
    pendingRoomIceRef.current.clear();
    if (nativeScreenSessionRef.current) {
      const sess = nativeScreenSessionRef.current;
      nativeScreenSessionRef.current = null;
      sess.stop();
    }
    if (localScreenStreamRef.current) {
      localScreenStreamRef.current.getTracks().forEach((t) => t.stop());
      localScreenStreamRef.current = null;
      setLocalScreenStream(null);
    }
    if (localMicStreamRef.current) {
      localMicStreamRef.current.getTracks().forEach((t) => t.stop());
      localMicStreamRef.current = null;
      setIsMicOn(false);
    }
    setRemoteScreenStream(null);
    setRemoteAudioStreams([]);
  }, []);

  const spawnFloatingReaction = useCallback((emoji: string, senderName: string) => {
    const id = `fr-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const leftPercent = 12 + Math.floor(Math.random() * 76);
    setFloatingReactions((prev) => [...prev.slice(-14), { id, emoji, senderName, leftPercent }]);
    window.setTimeout(() => {
      setFloatingReactions((prev) => prev.filter((r) => r.id !== id));
    }, 2300);
  }, []);

  const createScreenSenderPeer = useCallback(
    async (roomId: string, targetSocketId: string, stream: MediaStream) => {
      const existing = screenPeersRef.current.get(targetSocketId);
      if (existing) existing.close();
      const pc = new RTCPeerConnection(RTC_CONFIG);
      screenPeersRef.current.set(targetSocketId, pc);

      stream.getTracks().forEach((track) => pc.addTrack(track, stream));

      pc.onicecandidate = (e) => {
        if (e.candidate) {
          sendWs({
            type: 'webrtc:signal',
            roomId,
            targetSocketId,
            kind: 'screen',
            signalType: 'ice',
            payload: e.candidate,
          });
        }
      };

      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      sendWs({
        type: 'webrtc:signal',
        roomId,
        targetSocketId,
        kind: 'screen',
        signalType: 'offer',
        payload: offer,
      });
    },
    [sendWs],
  );

  const createAudioSenderPeer = useCallback(
    async (roomId: string, targetSocketId: string, stream: MediaStream) => {
      const existing = audioPeersRef.current.get(targetSocketId);
      if (existing) existing.close();
      const pc = new RTCPeerConnection(RTC_CONFIG);
      audioPeersRef.current.set(targetSocketId, pc);

      stream.getTracks().forEach((track) => pc.addTrack(track, stream));

      pc.onicecandidate = (e) => {
        if (e.candidate) {
          sendWs({
            type: 'webrtc:signal',
            roomId,
            targetSocketId,
            kind: 'audio',
            signalType: 'ice',
            payload: e.candidate,
          });
        }
      };

      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      sendWs({
        type: 'webrtc:signal',
        roomId,
        targetSocketId,
        kind: 'audio',
        signalType: 'offer',
        payload: offer,
      });
    },
    [sendWs],
  );

  const handleWebRtcSignal = useCallback(
    async (msg: {
      roomId: string;
      fromSocketId: string;
      kind: 'screen' | 'audio';
      signalType: string;
      payload: unknown;
    }) => {
      const peerMap = msg.kind === 'audio' ? audioPeersRef.current : screenPeersRef.current;

      if (msg.signalType === 'request_stream') {
        if (msg.kind === 'screen' && localScreenStreamRef.current) {
          await createScreenSenderPeer(msg.roomId, msg.fromSocketId, localScreenStreamRef.current);
        }
        if (msg.kind === 'audio' && localMicStreamRef.current) {
          await createAudioSenderPeer(msg.roomId, msg.fromSocketId, localMicStreamRef.current);
        }
        return;
      }

      if (msg.signalType === 'offer') {
        const existing = peerMap.get(msg.fromSocketId);
        if (existing) existing.close();
        const pc = new RTCPeerConnection(RTC_CONFIG);
        peerMap.set(msg.fromSocketId, pc);

        pc.ontrack = (event) => {
          const [stream] = event.streams;
          if (!stream) return;
          if (msg.kind === 'screen') {
            setRemoteScreenStream(stream);
          } else {
            setRemoteAudioStreams((prev) => {
              const filtered = prev.filter((item) => item.socketId !== msg.fromSocketId);
              return [...filtered, { socketId: msg.fromSocketId, stream }];
            });
          }
        };

        pc.onicecandidate = (e) => {
          if (e.candidate) {
            sendWs({
              type: 'webrtc:signal',
              roomId: msg.roomId,
              targetSocketId: msg.fromSocketId,
              kind: msg.kind,
              signalType: 'ice',
              payload: e.candidate,
            });
          }
        };

        await pc.setRemoteDescription(new RTCSessionDescription(msg.payload as RTCSessionDescriptionInit));
        const iceKey = `${msg.kind}:${msg.fromSocketId}`;
        const queuedIce = pendingRoomIceRef.current.get(iceKey);
        if (queuedIce?.length) {
          pendingRoomIceRef.current.delete(iceKey);
          for (const c of queuedIce) {
            await pc.addIceCandidate(new RTCIceCandidate(c)).catch(() => undefined);
          }
        }
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        sendWs({
          type: 'webrtc:signal',
          roomId: msg.roomId,
          targetSocketId: msg.fromSocketId,
          kind: msg.kind,
          signalType: 'answer',
          payload: answer,
        });
        return;
      }

      if (msg.signalType === 'answer') {
        const pc = peerMap.get(msg.fromSocketId);
        if (pc) {
          await pc.setRemoteDescription(new RTCSessionDescription(msg.payload as RTCSessionDescriptionInit));
          const iceKey = `${msg.kind}:${msg.fromSocketId}`;
          const queuedIce = pendingRoomIceRef.current.get(iceKey);
          if (queuedIce?.length) {
            pendingRoomIceRef.current.delete(iceKey);
            for (const c of queuedIce) {
              await pc.addIceCandidate(new RTCIceCandidate(c)).catch(() => undefined);
            }
          }
        }
        return;
      }

      if (msg.signalType === 'ice') {
        const pc = peerMap.get(msg.fromSocketId);
        const cand = msg.payload as RTCIceCandidateInit | undefined;
        if (cand) {
          if (pc && pc.remoteDescription) {
            try {
              await pc.addIceCandidate(new RTCIceCandidate(cand));
            } catch {
              // ignore stale candidate
            }
          } else {
            const iceKey = `${msg.kind}:${msg.fromSocketId}`;
            const list = pendingRoomIceRef.current.get(iceKey) || [];
            if (list.length < 40) list.push(cand);
            pendingRoomIceRef.current.set(iceKey, list);
          }
        }
      }
    },
    [createAudioSenderPeer, createScreenSenderPeer, sendWs],
  );

  cleanupAllPeersRef.current = cleanupAllPeers;
  createScreenSenderPeerRef.current = createScreenSenderPeer;
  createAudioSenderPeerRef.current = createAudioSenderPeer;
  handleWebRtcSignalRef.current = handleWebRtcSignal;

  // Connect WebSocket only while signed in, with automatic reconnection.
  // Intentionally depends only on signedIn + currentUser.uid so unrelated UI/toast
  // updates never tear down an active watch-party socket.
  useEffect(() => {
    if (!signedIn || !currentUser.uid) {
      wsAuthedRef.current = false;
      authRetriedRef.current = false;
      setConnected(false);
      setConnectionError(null);
      setSocketId(null);
      socketIdRef.current = null;
      setRooms([]);
      setActiveRoom(null);
      setIncomingInvite(null);
      cleanupAllPeersRef.current();
      return;
    }

    let serverUrlIssue: string | null = null;
    let disposed = false;
    let reconnectTimer: number | null = null;
    let attempt = 0;

    // Immediately load live rooms via HTTP so the lobby is responsive before WS finishes connecting
    void (async () => {
      if (isMissingNativeServerUrl) return;
      const token = await getIdTokenOrNull(false);
      if (disposed || !token) return;
      try {
        const res = await fetch(apiUrl('/api/together/rooms'), {
          headers: { Authorization: `Bearer ${token}` },
        });
        const ctype = (res.headers.get('content-type') || '').toLowerCase();
        if (!ctype.includes('application/json')) {
          serverUrlIssue =
            res.status === 404
              ? 'Rocket Together server returned 404 (not published yet). Publish Rocket and set VITE_SERVER_URL to the live public URL, then rebuild the APK.'
              : 'Rocket Together server returned a login/HTML page instead of API JSON. Publish Rocket and use the public URL in VITE_SERVER_URL, then rebuild the APK.';
          if (!disposed && !wsAuthedRef.current) {
            setConnectionError(serverUrlIssue);
          }
          return;
        }
        if (res.ok && !disposed) {
          const data = (await res.json()) as {
            rooms?: ServerWatchRoomSummary[];
            serverTime?: number;
          };
          if (Array.isArray(data.rooms) && !wsAuthedRef.current) {
            setRooms(data.rooms);
          }
          if (typeof data.serverTime === 'number') {
            setServerOffsetMs(data.serverTime - Date.now());
          }
        }
      } catch {
        // WS will retry and populate rooms
      }
    })();

    const sendAuthHello = async (ws: WebSocket, forceRefresh = false) => {
      const token = await getIdTokenOrNull(forceRefresh);
      if (disposed || ws.readyState !== WebSocket.OPEN) return;
      if (!token) {
        if (!forceRefresh) {
          window.setTimeout(() => {
            if (!disposed && ws.readyState === WebSocket.OPEN) {
              void sendAuthHello(ws, true);
            }
          }, 800);
        } else {
          setConnectionError('Could not verify your sign-in session. Please sign in again.');
        }
        return;
      }
      const u = currentUserRef.current;
      ws.send(
        JSON.stringify({
          type: 'auth:hello',
          token,
          displayName: u.displayName,
          username: u.username,
        }),
      );
    };

    const connect = () => {
      if (disposed) return;
      if (isMissingNativeServerUrl) {
        setConnected(false);
        setConnectionError(
          'This APK was built without VITE_SERVER_URL. Add Rocket’s live server URL in GitHub Secrets (VITE_SERVER_URL) and rebuild to enable Watch Parties, Games, Calls, and Uploads.',
        );
        return;
      }
      const ws = new WebSocket(wsUrl('/ws/together'));
      wsRef.current = ws;

      ws.onopen = () => {
        if (disposed) {
          ws.close();
          return;
        }
        attempt = 0;
        serverUrlIssue = null;
        wsAuthedRef.current = false;
        authRetriedRef.current = false;
        setConnected(false);
        void sendAuthHello(ws, false);
      };

      ws.onerror = () => {
        if (!disposed && !wsAuthedRef.current && attempt >= 1) {
          setConnectionError(
            serverUrlIssue || 'Real-time connection interrupted. Retrying automatically...',
          );
        }
      };

      ws.onmessage = (event) => {
        let msg: Record<string, unknown>;
        try {
          msg = JSON.parse(String(event.data)) as Record<string, unknown>;
        } catch {
          return;
        }

        if (typeof msg.serverTime === 'number') {
          setServerOffsetMs(msg.serverTime - Date.now());
        }

        const type = msg.type;
        if (type === 'connected') {
          const sid = typeof msg.socketId === 'string' ? msg.socketId : null;
          socketIdRef.current = sid;
          setSocketId(sid);
          return;
        }

        if (type === 'auth:ok') {
          const wasAuthed = wsAuthedRef.current;
          wsAuthedRef.current = true;
          authRetriedRef.current = false;
          setConnected(true);
          setConnectionError(null);
          sendWs({
            type: 'app:visibility',
            visible: document.visibilityState === 'visible',
          });
          if (pendingAcceptCallIdRef.current) {
            const acceptId = pendingAcceptCallIdRef.current;
            pendingAcceptCallIdRef.current = null;
            sendWs({ type: 'call:accept', callId: acceptId });
          }
          if (!wasAuthed) {
            if (activeRoomIdRef.current) {
              sendWs({ type: 'room:join', roomId: activeRoomIdRef.current });
            } else if (pendingUrlCodeRef.current) {
              const code = pendingUrlCodeRef.current;
              pendingUrlCodeRef.current = null;
              sendWs({ type: 'room:join', code });
            }
            if (activeGameIdRef.current) {
              sendWs({ type: 'game:join', gameId: activeGameIdRef.current });
            } else if (pendingGameCodeRef.current) {
              const gcode = pendingGameCodeRef.current;
              pendingGameCodeRef.current = null;
              sendWs({ type: 'game:join', code: gcode });
            }
          }
          return;
        }

        if (type === 'chat:poll:update' && msg.poll) {
          window.dispatchEvent(new CustomEvent('rocket:poll-update', { detail: msg.poll }));
          return;
        }

        if (type === 'auth:error') {
          wsAuthedRef.current = false;
          setConnected(false);
          if (!authRetriedRef.current) {
            authRetriedRef.current = true;
            void sendAuthHello(ws, true);
          } else {
            const errMsg =
              typeof msg.message === 'string'
                ? msg.message
                : 'Session could not be verified. Please refresh or sign in again.';
            setConnectionError(errMsg);
            showToastRef.current(errMsg);
          }
          return;
        }

        if (type === 'rooms:list' && Array.isArray(msg.rooms)) {
          setRooms(msg.rooms as ServerWatchRoomSummary[]);
          return;
        }

        if ((type === 'room:created' || type === 'room:state') && msg.room) {
          const room = msg.room as ServerWatchRoom;
          setActiveRoom(room);

          // Prune WebRTC peers for participants who have left or disconnected
          const activeSocketIds = new Set(room.participants.map((p) => p.socketId));
          for (const [sid, pc] of screenPeersRef.current.entries()) {
            if (!activeSocketIds.has(sid)) {
              pc.close();
              screenPeersRef.current.delete(sid);
            }
          }
          for (const [sid, pc] of audioPeersRef.current.entries()) {
            if (!activeSocketIds.has(sid)) {
              pc.close();
              audioPeersRef.current.delete(sid);
            }
          }
          setRemoteAudioStreams((prev) => {
            const next = prev.filter((item) => activeSocketIds.has(item.socketId));
            return next.length === prev.length ? prev : next;
          });

          if (type === 'room:created' && room.invitedUids.length > 0) {
            for (const uid of room.invitedUids) {
              if (uid === currentUserRef.current.uid) continue;
              const convId = openOrCreateConversationRef.current(uid);
              sendDirectMessageRef.current(
                convId,
                `🎬 Join my Watch Party: ${room.title}\nRoom Code: ${room.code}`,
                {
                  watchInvite: {
                    roomId: room.id,
                    code: room.code,
                    title: room.title,
                    sourceType: room.sourceType,
                  },
                },
              );
            }
          }

          // If someone else in the room is sharing their screen and we don't have it yet, request their stream
          const sharer = room.participants.find(
            (p) => p.isSharingScreen && p.socketId !== socketIdRef.current,
          );
          if (sharer && !screenPeersRef.current.has(sharer.socketId)) {
            sendWs({
              type: 'webrtc:signal',
              roomId: room.id,
              targetSocketId: sharer.socketId,
              kind: 'screen',
              signalType: 'request_stream',
              payload: null,
            });
          } else if (!sharer) {
            setRemoteScreenStream(null);
          }

          // If we are sharing our screen, send offer to any newcomer we haven't connected to yet
          if (localScreenStreamRef.current) {
            for (const p of room.participants) {
              if (p.socketId !== socketIdRef.current && !screenPeersRef.current.has(p.socketId)) {
                void createScreenSenderPeerRef.current(
                  room.id,
                  p.socketId,
                  localScreenStreamRef.current,
                );
              }
            }
          }

          // If we have mic on, offer audio to newcomers
          if (localMicStreamRef.current) {
            for (const p of room.participants) {
              if (p.socketId !== socketIdRef.current && !audioPeersRef.current.has(p.socketId)) {
                void createAudioSenderPeerRef.current(
                  room.id,
                  p.socketId,
                  localMicStreamRef.current,
                );
              }
            }
          }
          return;
        }

        if (type === 'room:playback' && msg.playback) {
          const pb = msg.playback as ServerWatchRoom['playback'];
          const actor = typeof msg.actorName === 'string' ? msg.actorName : null;
          if (actor) setLastPlaybackActor(actor);
          setActiveRoom((prev) => {
            if (!prev || prev.id !== msg.roomId) return prev;
            return { ...prev, playback: pb };
          });
          return;
        }

        if (type === 'room:message' && msg.message) {
          const chatMsg = msg.message as WatchRoomMessage;
          setActiveRoom((prev) => {
            if (!prev || prev.id !== msg.roomId) return prev;
            if (prev.messages.some((m) => m.id === chatMsg.id)) return prev;
            return { ...prev, messages: [...prev.messages, chatMsg] };
          });
          return;
        }

        if (type === 'room:message_updated' && msg.message) {
          const updated = msg.message as WatchRoomMessage;
          setActiveRoom((prev) => {
            if (!prev || prev.id !== msg.roomId) return prev;
            return {
              ...prev,
              messages: prev.messages.map((m) => (m.id === updated.id ? { ...m, ...updated } : m)),
            };
          });
          return;
        }

        if (type === 'room:typing' && msg.roomId === activeRoomIdRef.current) {
          const list = Array.isArray(msg.users)
            ? (msg.users as Array<{ uid?: unknown; name?: unknown }>)
                .filter((u) => typeof u?.uid === 'string' && u.uid !== currentUserRef.current.uid)
                .map((u) => ({ uid: String(u.uid), name: String(u.name || 'Someone') }))
            : [];
          setRoomTypingUsers(list);
          return;
        }

        if (type === 'room:reaction' && msg.message) {
          const rxMsg = msg.message as WatchRoomMessage;
          if (rxMsg.reaction) {
            spawnFloatingReaction(rxMsg.reaction, rxMsg.senderName);
          }
          setActiveRoom((prev) => {
            if (!prev || prev.id !== msg.roomId) return prev;
            if (prev.messages.some((m) => m.id === rxMsg.id)) return prev;
            return { ...prev, messages: [...prev.messages, rxMsg] };
          });
          return;
        }

        if (type === 'room:ended') {
          cleanupAllPeersRef.current();
          setActiveRoom(null);
          setRoomTypingUsers([]);
          showToastRef.current(typeof msg.reason === 'string' ? msg.reason : 'Watch party ended');
          return;
        }

        if (type === 'invite:received') {
          setIncomingInvite({
            id: `inv-${Date.now()}`,
            roomId: String(msg.roomId || ''),
            code: String(msg.code || ''),
            title: String(msg.title || 'Watch Party'),
            hostName: String(msg.hostName || 'A friend'),
            sourceType: (msg.sourceType as WatchSourceType) || 'youtube',
          });
          return;
        }

        if (type === 'webrtc:signal') {
          void handleWebRtcSignalRef.current({
            roomId: String(msg.roomId || ''),
            fromSocketId: String(msg.fromSocketId || ''),
            kind: msg.kind === 'audio' ? 'audio' : 'screen',
            signalType: String(msg.signalType || ''),
            payload: msg.payload,
          });
          return;
        }

        if (type === 'games:list' && Array.isArray(msg.games)) {
          setGames(msg.games as GameRoomSummary[]);
          return;
        }

        if ((type === 'game:created' || type === 'game:state') && msg.game) {
          const game = msg.game as GameState;
          setActiveGame(game);
          if (type === 'game:created' && game.invitedUids.length > 0) {
            const label = GAME_CONFIG[game.gameType]?.name || 'a mini-game';
            for (const uid of game.invitedUids) {
              if (uid === currentUserRef.current.uid) continue;
              const convId = openOrCreateConversationRef.current(uid);
              sendDirectMessageRef.current(
                convId,
                `🎮 I invited you to play ${label} in Rocket Together! Room Code: ${game.code}`,
              );
            }
          }
          return;
        }

        if (type === 'game:message_updated' && msg.message) {
          const updated = msg.message as GameState['messages'][number];
          setActiveGame((prev) => {
            if (!prev || prev.id !== msg.gameId) return prev;
            return {
              ...prev,
              messages: prev.messages.map((m) => (m.id === updated.id ? { ...m, ...updated } : m)),
            };
          });
          return;
        }

        if (type === 'game:typing' && msg.gameId === activeGameIdRef.current) {
          const list = Array.isArray(msg.users)
            ? (msg.users as Array<{ uid?: unknown; name?: unknown }>)
                .filter((u) => typeof u?.uid === 'string' && u.uid !== currentUserRef.current.uid)
                .map((u) => ({ uid: String(u.uid), name: String(u.name || 'Someone') }))
            : [];
          setGameTypingUsers(list);
          return;
        }

        if (type === 'game:left') {
          const leftId = typeof msg.gameId === 'string' ? msg.gameId : '';
          if (!leftId || leftId === activeGameIdRef.current) {
            setActiveGame(null);
            setGameTypingUsers([]);
          }
          if (typeof msg.reason === 'string') {
            showToastRef.current(msg.reason);
          }
          return;
        }

        if (type === 'game:invite') {
          setIncomingGameInvite({
            id: `ginv-${Date.now()}`,
            gameId: String(msg.gameId || ''),
            code: String(msg.code || ''),
            gameType: (msg.gameType as GameType) || 'tictactoe',
            title: String(msg.title || 'Mini-Game'),
            hostName: String(msg.hostName || 'A friend'),
          });
          return;
        }

        // ==================== 1-ON-1 DIRECT CALL WS EVENTS ====================
        if (type === 'call:outgoing') {
          const rawDelivery = typeof msg.delivery === 'string' ? msg.delivery : '';
          const delivery: DirectCallDelivery | undefined =
            rawDelivery === 'ringing' || rawDelivery === 'notifying' || rawDelivery === 'waiting'
              ? rawDelivery
              : undefined;
          setActiveCall({
            callId: String(msg.callId || ''),
            kind: msg.kind === 'video' ? 'video' : 'voice',
            status: 'outgoing',
            peerUid: String(msg.peerUid || ''),
            peerName: String(msg.peerName || 'Friend'),
            peerPhotoUrl: typeof msg.peerPhotoUrl === 'string' ? msg.peerPhotoUrl : null,
            isCaller: true,
            startedAt: Number(msg.startedAt) || Date.now(),
            connectedAt: null,
            delivery,
            transport: 'ws',
          });
          return;
        }

        if (type === 'call:incoming') {
          const incomingId = String(msg.callId || '');
          // If the user already tapped Accept from a push notification while WS was reconnecting, keep connecting
          if (
            pendingAcceptCallIdRef.current === incomingId ||
            (activeCallRef.current?.callId === incomingId &&
              (activeCallRef.current.status === 'connecting' ||
                activeCallRef.current.status === 'connected'))
          ) {
            return;
          }
          if (activeCallRef.current?.callId !== incomingId) {
            setIsIncomingCallExpanded(false);
          }
          setActiveCall({
            callId: incomingId,
            kind: msg.kind === 'video' ? 'video' : 'voice',
            status: 'incoming',
            peerUid: String(msg.peerUid || ''),
            peerName: String(msg.peerName || 'Friend'),
            peerPhotoUrl: typeof msg.peerPhotoUrl === 'string' ? msg.peerPhotoUrl : null,
            isCaller: false,
            startedAt: Number(msg.startedAt) || Date.now(),
            connectedAt: null,
            transport: 'ws',
          });
          return;
        }

        if (type === 'call:dismiss') {
          const dismissId = typeof msg.callId === 'string' ? msg.callId : '';
          if (activeCallRef.current?.callId === dismissId && activeCallRef.current.status === 'incoming') {
            setActiveCall(null);
          }
          return;
        }

        if (type === 'call:accepted') {
          const callId = String(msg.callId || '');
          const acceptedAt = Number(msg.acceptedAt) || Date.now();
          const cur = activeCallRef.current;
          if (!cur || cur.callId !== callId) return;
          setActiveCall({ ...cur, status: 'connecting', connectedAt: acceptedAt });

          const pc = new RTCPeerConnection(RTC_CONFIG);
          if (directCallPcRef.current) {
            try {
              directCallPcRef.current.close();
            } catch {
              // ignore
            }
          }
          directCallPcRef.current = pc;
          directCallPendingCandidatesRef.current = [];

          const localStream = directCallLocalStreamRef.current;
          if (localStream) {
            for (const track of localStream.getTracks()) {
              pc.addTrack(track, localStream);
            }
          }
          preferHardwareVideoCodec(pc);

          pc.ontrack = (event) => {
            const [remoteStream] = event.streams;
            if (remoteStream) {
              setRemoteCallStream(remoteStream);
            } else if (event.track) {
              setRemoteCallStream(new MediaStream([event.track]));
            }
            // Some Android WebViews deliver live media tracks before connectionState flips to 'connected'
            setActiveCall((prev) =>
              prev && prev.callId === callId && prev.status === 'connecting'
                ? { ...prev, status: 'connected', connectedAt: prev.connectedAt || Date.now() }
                : prev,
            );
            // Re-assert native audio route after WebRTC opens the audio track so Chromium doesn't override earpiece/speaker
            if (isNativeCallAudioRoutingSupported()) {
              window.setTimeout(() => applyNativeCallAudioRoute(callAudioRouteRef.current), 250);
              window.setTimeout(() => applyNativeCallAudioRoute(callAudioRouteRef.current), 950);
            }
          };

          const markConnected = () => {
            if (directCallIceFailTimerRef.current !== null) {
              window.clearTimeout(directCallIceFailTimerRef.current);
              directCallIceFailTimerRef.current = null;
            }
            setActiveCall((prev) =>
              prev && prev.callId === callId
                ? { ...prev, status: 'connected', connectedAt: prev.connectedAt || Date.now() }
                : prev,
            );
            if (isNativeCallAudioRoutingSupported()) {
              window.setTimeout(() => applyNativeCallAudioRoute(callAudioRouteRef.current), 250);
              window.setTimeout(() => applyNativeCallAudioRoute(callAudioRouteRef.current), 950);
            }
            boostPeerConnectionQuality(pc);
            sendWs({
              type: 'call:signal',
              callId,
              signalType: 'media-state',
              payload: { cameraOff: isCallCameraOffRef.current },
            });
          };

          const handleIceFailure = () => {
            if (directCallIceFailTimerRef.current !== null) return;
            try {
              pc.restartIce?.();
            } catch {
              // ignore if unsupported
            }
            directCallIceFailTimerRef.current = window.setTimeout(() => {
              directCallIceFailTimerRef.current = null;
              if (
                directCallPcRef.current === pc &&
                pc.iceConnectionState !== 'connected' &&
                pc.iceConnectionState !== 'completed' &&
                pc.connectionState !== 'connected'
              ) {
                showToastRef.current('Call could not connect on this network. Try switching Wi-Fi/data.');
                sendWs({ type: 'call:end', callId });
                cleanupDirectCall();
              }
            }, 8000);
          };

          pc.onicecandidate = (event) => {
            if (event.candidate) {
              sendWs({
                type: 'call:signal',
                callId,
                signalType: 'candidate',
                payload: event.candidate.toJSON(),
              });
            }
          };

          pc.oniceconnectionstatechange = () => {
            if (pc.iceConnectionState === 'connected' || pc.iceConnectionState === 'completed') {
              markConnected();
            } else if (pc.iceConnectionState === 'failed') {
              handleIceFailure();
            }
          };

          pc.onconnectionstatechange = () => {
            if (pc.connectionState === 'connected') {
              markConnected();
            } else if (pc.connectionState === 'failed') {
              handleIceFailure();
            }
          };

          if (cur.isCaller) {
            void (async () => {
              try {
                const rawOffer = await pc.createOffer();
                const offer: RTCSessionDescriptionInit = {
                  type: rawOffer.type,
                  sdp: tuneSdpForCallQuality(rawOffer.sdp),
                };
                await pc.setLocalDescription(offer);
                boostPeerConnectionQuality(pc);
                sendWs({
                  type: 'call:signal',
                  callId,
                  signalType: 'offer',
                  payload: offer,
                });
              } catch {
                showToastRef.current('Could not start call negotiation.');
                cleanupDirectCall();
              }
            })();
          } else if (directCallPendingOfferRef.current?.callId === callId) {
            const bufferedOffer = directCallPendingOfferRef.current.payload;
            directCallPendingOfferRef.current = null;
            void (async () => {
              try {
                await pc.setRemoteDescription(new RTCSessionDescription(bufferedOffer));
                for (const c of directCallPendingCandidatesRef.current) {
                  await pc.addIceCandidate(new RTCIceCandidate(c)).catch(() => undefined);
                }
                directCallPendingCandidatesRef.current = [];
                const rawAnswer = await pc.createAnswer();
                const answer: RTCSessionDescriptionInit = {
                  type: rawAnswer.type,
                  sdp: tuneSdpForCallQuality(rawAnswer.sdp),
                };
                await pc.setLocalDescription(answer);
                boostPeerConnectionQuality(pc);
                sendWs({
                  type: 'call:signal',
                  callId,
                  signalType: 'answer',
                  payload: answer,
                });
              } catch {
                showToastRef.current('Could not negotiate incoming call audio.');
              }
            })();
          }
          return;
        }

        if (type === 'call:signal') {
          const callId = String(msg.callId || '');
          const signalType = String(msg.signalType || '');
          if (activeCallRef.current?.callId !== callId) return;
          if (signalType === 'media-state' && msg.payload && typeof msg.payload === 'object') {
            const payload = msg.payload as { cameraOff?: unknown };
            if (typeof payload.cameraOff === 'boolean') {
              setIsRemoteCameraOff(payload.cameraOff);
            }
            return;
          }
          const pc = directCallPcRef.current;
          if (!pc) {
            // Buffer offer/candidates if they arrived slightly before call:accepted finished creating pc
            if (signalType === 'offer' && msg.payload) {
              directCallPendingOfferRef.current = {
                callId,
                payload: msg.payload as RTCSessionDescriptionInit,
              };
            } else if (signalType === 'candidate' && msg.payload) {
              directCallPendingCandidatesRef.current.push(msg.payload as RTCIceCandidateInit);
            }
            return;
          }

          void (async () => {
            try {
              if (signalType === 'offer' && msg.payload) {
                await pc.setRemoteDescription(new RTCSessionDescription(msg.payload as RTCSessionDescriptionInit));
                for (const c of directCallPendingCandidatesRef.current) {
                  await pc.addIceCandidate(new RTCIceCandidate(c)).catch(() => undefined);
                }
                directCallPendingCandidatesRef.current = [];
                const rawAnswer = await pc.createAnswer();
                const answer: RTCSessionDescriptionInit = {
                  type: rawAnswer.type,
                  sdp: tuneSdpForCallQuality(rawAnswer.sdp),
                };
                await pc.setLocalDescription(answer);
                boostPeerConnectionQuality(pc);
                sendWs({
                  type: 'call:signal',
                  callId,
                  signalType: 'answer',
                  payload: answer,
                });
              } else if (signalType === 'answer' && msg.payload) {
                await pc.setRemoteDescription(new RTCSessionDescription(msg.payload as RTCSessionDescriptionInit));
                for (const c of directCallPendingCandidatesRef.current) {
                  await pc.addIceCandidate(new RTCIceCandidate(c)).catch(() => undefined);
                }
                directCallPendingCandidatesRef.current = [];
                boostPeerConnectionQuality(pc);
              } else if (signalType === 'candidate' && msg.payload) {
                const cand = msg.payload as RTCIceCandidateInit;
                if (pc.remoteDescription) {
                  await pc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => undefined);
                } else {
                  directCallPendingCandidatesRef.current.push(cand);
                }
              }
            } catch {
              // ignore transient ICE errors
            }
          })();
          return;
        }

        if (type === 'call:ended') {
          const endId = typeof msg.callId === 'string' ? msg.callId : '';
          if (!endId || !activeCallRef.current || activeCallRef.current.callId === endId) {
            cleanupDirectCall();
          }

          const logOwnerUid = typeof msg.logOwnerUid === 'string' ? msg.logOwnerUid : '';
          const myUid = currentUserRef.current.uid;
          const rawOutcome = typeof msg.outcome === 'string' ? msg.outcome : '';
          const validOutcome: CallLogOutcome | null =
            rawOutcome === 'completed' ||
            rawOutcome === 'missed' ||
            rawOutcome === 'declined' ||
            rawOutcome === 'cancelled'
              ? rawOutcome
              : null;
          const callerUid = typeof msg.callerUid === 'string' ? msg.callerUid : '';
          const calleeUid = typeof msg.calleeUid === 'string' ? msg.calleeUid : '';
          const kind: DirectCallKind = msg.kind === 'video' ? 'video' : 'voice';
          const durationSec =
            typeof msg.durationSec === 'number' && Number.isFinite(msg.durationSec)
              ? Math.max(0, Math.round(msg.durationSec))
              : 0;

          if (
            endId &&
            myUid &&
            logOwnerUid === myUid &&
            validOutcome &&
            callerUid &&
            calleeUid &&
            callerUid !== calleeUid &&
            !loggedCallIdsRef.current.has(endId)
          ) {
            loggedCallIdsRef.current.add(endId);
            if (loggedCallIdsRef.current.size > 200) {
              const first = loggedCallIdsRef.current.values().next().value;
              if (first) loggedCallIdsRef.current.delete(first);
            }
            const peerUid = callerUid === myUid ? calleeUid : callerUid;
            const convId = openOrCreateConversationRef.current(peerUid);
            const logText = formatCallLogMessageText({
              kind,
              outcome: validOutcome,
              durationSec,
            });
            sendDirectMessageRef.current(convId, logText, {
              messageId: `calllog_${endId}`,
            });
          }

          if (typeof msg.reason === 'string' && msg.reason) {
            showToastRef.current(msg.reason);
          }
          return;
        }

        if (type === 'error' && typeof msg.message === 'string') {
          showToastRef.current(msg.message);
        }
      };

      ws.onclose = () => {
        if (wsRef.current !== ws) return;
        wsAuthedRef.current = false;
        setConnected(false);
        // Do NOT tear down active direct calls on transient WS blips; the server gives a 15s reconnect
        // grace window and replays/reattaches live calls on auth:ok.
        if (!disposed) {
          attempt += 1;
          if (serverUrlIssue) {
            setConnectionError(serverUrlIssue);
            return;
          }
          if (attempt >= 2) {
            setConnectionError('Trying to reconnect to Rocket Together...');
          }
          const delay = Math.min(8000, 1000 * 2 ** Math.min(attempt - 1, 3));
          reconnectTimer = window.setTimeout(connect, delay);
        }
      };
    };

    let currentActiveChat: { id: string; isGroup: boolean } | null = null;
    const sendVisibility = (visible: boolean) => {
      if (!wsAuthedRef.current) return;
      sendWs({
        type: 'app:visibility',
        visible,
        activeChatId: visible && currentActiveChat ? currentActiveChat.id : null,
        activeChatIsGroup: Boolean(visible && currentActiveChat?.isGroup),
      });
    };
    const handleActiveChatChange = (evt: Event) => {
      const detail = (evt as CustomEvent<{ id: string; isGroup: boolean } | null>).detail ?? null;
      currentActiveChat = detail;
      sendVisibility(document.visibilityState === 'visible');
    };
    const handleVisibilityOrOnline = () => {
      const visible = document.visibilityState === 'visible';
      sendVisibility(visible);
      if (
        visible &&
        !isMissingNativeServerUrl &&
        !serverUrlIssue &&
        (!wsRef.current || wsRef.current.readyState === WebSocket.CLOSED)
      ) {
        if (reconnectTimer) {
          window.clearTimeout(reconnectTimer);
          reconnectTimer = null;
        }
        attempt = 0;
        connect();
      }
    };
    const handlePageHide = () => {
      sendVisibility(false);
    };
    const visibilityHeartbeat = window.setInterval(() => {
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        sendWs({ type: 'ping' });
        if (document.visibilityState === 'visible' && wsAuthedRef.current) {
          sendVisibility(true);
        }
      }
    }, 20000);
    window.addEventListener('rocket-active-chat-change', handleActiveChatChange);
    document.addEventListener('visibilitychange', handleVisibilityOrOnline);
    window.addEventListener('online', handleVisibilityOrOnline);
    window.addEventListener('pagehide', handlePageHide);

    connect();
    return () => {
      window.clearInterval(visibilityHeartbeat);
      window.removeEventListener('rocket-active-chat-change', handleActiveChatChange);
      window.removeEventListener('pagehide', handlePageHide);
      disposed = true;
      wsAuthedRef.current = false;
      document.removeEventListener('visibilitychange', handleVisibilityOrOnline);
      window.removeEventListener('online', handleVisibilityOrOnline);
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      cleanupAllPeersRef.current();
      if (wsRef.current) {
        const old = wsRef.current;
        wsRef.current = null;
        old.close();
      }
    };
  }, [signedIn, currentUser.uid, reconnectNonce, sendWs]);

  // Manage incoming call ringtone/vibration, outgoing ringback, and hardware volume button silencing
  useEffect(() => {
    const unsubSilence = subscribeIncomingSilence((silenced) => setIsIncomingSilenced(silenced));
    const onVolumeKey = (e: KeyboardEvent) => {
      if (
        activeCallRef.current?.status === 'incoming' &&
        (e.key === 'AudioVolumeDown' || e.key === 'AudioVolumeUp' || e.key === 'AudioVolumeMute')
      ) {
        silenceIncomingCallAlert();
      }
    };
    const onNativeSilenced = () => {
      silenceIncomingCallAlert();
    };
    window.addEventListener('keydown', onVolumeKey);
    window.addEventListener('rocket-call-silenced', onNativeSilenced);
    return () => {
      unsubSilence();
      window.removeEventListener('keydown', onVolumeKey);
      window.removeEventListener('rocket-call-silenced', onNativeSilenced);
    };
  }, []);

  useEffect(() => {
    if (activeCall?.status === 'incoming') {
      stopOutgoingRingback();
      startIncomingCallAlert(activeCall.callId, activeCall.peerName, activeCall.kind);
      const staleId = activeCall.callId;
      const safetyTimer = window.setTimeout(() => {
        if (
          activeCallRef.current?.callId === staleId &&
          activeCallRef.current.status === 'incoming'
        ) {
          cleanupDirectCall();
        }
      }, 50_000);
      return () => window.clearTimeout(safetyTimer);
    } else if (activeCall?.status === 'outgoing') {
      stopIncomingCallAlert();
      startOutgoingRingback();
    } else {
      stopIncomingCallAlert();
      stopOutgoingRingback();
    }
  }, [activeCall?.callId, activeCall?.status, activeCall?.peerName, activeCall?.kind, cleanupDirectCall]);

  // Only tear down direct call when signing out or unmounting
  useEffect(() => {
    if (!signedIn || !currentUser.uid) {
      cleanupDirectCall();
    }
  }, [signedIn, currentUser.uid, cleanupDirectCall]);

  useEffect(() => {
    return () => {
      cleanupDirectCall();
    };
  }, [cleanupDirectCall]);

  // Always subscribe to Firestore incoming calls so calls work even when WS is down or VITE_SERVER_URL isn't set
  useEffect(() => {
    if (!signedIn || !currentUser.uid) {
      firestoreIncomingMapRef.current.clear();
      return;
    }
    return subscribeIncomingFirestoreCalls(
      currentUser.uid,
      (incoming) => {
        firestoreIncomingMapRef.current.set(incoming.callId, incoming);
        if (activeCallRef.current) {
          if (
            activeCallRef.current.callId === incoming.callId &&
            activeCallRef.current.transport !== 'firestore'
          ) {
            setActiveCall((prev) =>
              prev && prev.callId === incoming.callId
                ? { ...prev, transport: 'firestore' }
                : prev,
            );
          }
          return;
        }
        const caller = usersRef.current[incoming.callerId];
        setIsIncomingCallExpanded(false);
        setActiveCall({
          callId: incoming.callId,
          kind: incoming.kind,
          status: 'incoming',
          peerUid: incoming.callerId,
          peerName: caller?.displayName || 'Friend',
          peerPhotoUrl: caller?.photoUrl || null,
          isCaller: false,
          startedAt: incoming.createdAtMs,
          connectedAt: null,
          transport: 'firestore',
        });
      },
      (dismissedId) => {
        firestoreIncomingMapRef.current.delete(dismissedId);
        if (
          activeCallRef.current?.callId === dismissedId &&
          activeCallRef.current.transport === 'firestore' &&
          activeCallRef.current.status === 'incoming'
        ) {
          cleanupDirectCall();
        }
      },
    );
  }, [signedIn, currentUser.uid, cleanupDirectCall]);

  // Re-announce updated display name / username when profile changes
  useEffect(() => {
    if (!connected || !signedIn || !currentUser.uid) return;
    let cancelled = false;
    void (async () => {
      const token = await getIdTokenOrNull();
      if (cancelled || !token) return;
      sendWs({
        type: 'auth:hello',
        token,
        displayName: currentUser.displayName,
        username: currentUser.username,
      });
    })();
    return () => {
      cancelled = true;
    };
  }, [connected, signedIn, currentUser.uid, currentUser.displayName, currentUser.username, sendWs]);

  const stopScreenShare = useCallback(() => {
    if (nativeScreenSessionRef.current) {
      const sess = nativeScreenSessionRef.current;
      nativeScreenSessionRef.current = null;
      sess.stop();
    }
    if (localScreenStreamRef.current) {
      localScreenStreamRef.current.getTracks().forEach((t) => t.stop());
      localScreenStreamRef.current = null;
      setLocalScreenStream(null);
    }
    for (const pc of screenPeersRef.current.values()) pc.close();
    screenPeersRef.current.clear();
    if (activeRoomIdRef.current) {
      sendWs({
        type: 'room:media_status',
        roomId: activeRoomIdRef.current,
        isSharingScreen: false,
      });
    }
  }, [sendWs]);

  const startScreenShare = useCallback(async (): Promise<boolean> => {
    if (localScreenStreamRef.current || nativeScreenSessionRef.current) {
      stopScreenShare();
      showToast('Screen sharing stopped');
      return false;
    }

    const shareStreamToRoom = async (stream: MediaStream, isNativeAndroid: boolean) => {
      localScreenStreamRef.current = stream;
      setLocalScreenStream(stream);

      const [videoTrack] = stream.getVideoTracks();
      if (videoTrack) {
        videoTrack.onended = () => stopScreenShare();
      }

      if (activeRoomIdRef.current) {
        sendWs({
          type: 'room:media_status',
          roomId: activeRoomIdRef.current,
          isSharingScreen: true,
        });
        const room = activeRoomRef.current;
        if (room) {
          for (const p of room.participants) {
            if (p.socketId !== socketIdRef.current) {
              await createScreenSenderPeer(room.id, p.socketId, stream);
            }
          }
        }
      }
      showToast(
        isNativeAndroid
          ? 'Phone screen is live! Open any app to share it with your room.'
          : 'Sharing live tab/screen with the room',
      );
    };

    if (navigator.mediaDevices?.getDisplayMedia) {
      try {
        const stream = await navigator.mediaDevices.getDisplayMedia({
          video: { frameRate: { ideal: 30, max: 60 } },
          audio: true,
        });
        await shareStreamToRoom(stream, false);
        return true;
      } catch {
        showToast('Screen share cancelled');
        return false;
      }
    }

    if (isNativeScreenShareSupported()) {
      try {
        const session = await startNativeScreenShare({
          onStopped: (reason) => {
            if (nativeScreenSessionRef.current === session) {
              nativeScreenSessionRef.current = null;
            }
            if (localScreenStreamRef.current === session.stream) {
              stopScreenShare();
              if (reason) showToast(reason);
            }
          },
        });
        nativeScreenSessionRef.current = session;
        await shareStreamToRoom(session.stream, true);
        return true;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Screen share cancelled';
        showToast(msg);
        return false;
      }
    }

    if (!canCaptureScreen()) {
      showToast('Update to the latest Rocket APK or open Rocket in Chrome/Edge to share your screen.');
    }
    return false;
  }, [createScreenSenderPeer, sendWs, showToast, stopScreenShare]);

  const toggleMic = useCallback(async () => {
    if (localMicStreamRef.current) {
      localMicStreamRef.current.getTracks().forEach((t) => t.stop());
      localMicStreamRef.current = null;
      setIsMicOn(false);
      for (const pc of audioPeersRef.current.values()) pc.close();
      audioPeersRef.current.clear();
      if (activeRoomIdRef.current) {
        sendWs({ type: 'room:media_status', roomId: activeRoomIdRef.current, isMicOn: false });
      }
      return;
    }

    if (!navigator.mediaDevices?.getUserMedia) {
      showToast('Microphone is unavailable in this browser.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      localMicStreamRef.current = stream;
      setIsMicOn(true);
      if (activeRoomIdRef.current) {
        sendWs({ type: 'room:media_status', roomId: activeRoomIdRef.current, isMicOn: true });
        const room = activeRoomRef.current;
        if (room) {
          for (const p of room.participants) {
            if (p.socketId !== socketIdRef.current) {
              await createAudioSenderPeer(room.id, p.socketId, stream);
            }
          }
        }
      }
      showToast('Room microphone live');
    } catch {
      showToast('Microphone permission denied');
    }
  }, [createAudioSenderPeer, sendWs, showToast]);

  const uploadLocalVideo = useCallback(
    async (file: File, onProgress?: (pct: number) => void): Promise<string> => {
      const MAX_BYTES = 200 * 1024 * 1024;
      const CHUNK_SIZE = 4 * 1024 * 1024;
      if (!file || file.size <= 0) {
        throw new Error('Selected video file is empty.');
      }
      if (file.size > MAX_BYTES) {
        throw new Error('Video exceeds the 200 MB limit. Please pick a smaller video or compress it.');
      }

      const isNotReadable = (err: unknown): boolean => {
        if (!err || typeof err !== 'object') return false;
        const e = err as { name?: string; message?: string };
        return (
          e.name === 'NotReadableError' ||
          e.name === 'SecurityError' ||
          /could not be read|permission problems/i.test(e.message || '')
        );
      };
      const friendlyUnreadableError = () =>
        new Error(
          "Couldn't read that video from your phone (file permission expired or it's cloud-only). Pick a video saved locally in Downloads or Camera and start uploading right away.",
        );

      const concatChunks = (parts: Uint8Array[], total: number): Uint8Array => {
        const out = new Uint8Array(total);
        let offset = 0;
        for (const p of parts) {
          out.set(p, offset);
          offset += p.byteLength;
        }
        return out;
      };

      const readFileViaReader = (f: File): Promise<ArrayBuffer> =>
        new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => {
            if (reader.result instanceof ArrayBuffer) {
              resolve(reader.result);
            } else {
              reject(new Error('Could not read video bytes.'));
            }
          };
          reader.onerror = () => reject(reader.error || new Error('Could not read video file.'));
          reader.readAsArrayBuffer(f);
        });

      const ext = file.name.split('.').pop()?.toLowerCase() || '';
      const inferredMime =
        file.type && file.type.startsWith('video/')
          ? file.type
          : ext === 'mkv'
            ? 'video/x-matroska'
            : ext === 'webm'
              ? 'video/webm'
              : ext === 'ogg' || ext === 'ogv'
                ? 'video/ogg'
                : ext === 'mov'
                  ? 'video/quicktime'
                  : 'video/mp4';

      const totalChunks = Math.ceil(file.size / CHUNK_SIZE);

      // Start reading immediately before any async awaits so Android content:// permissions stay hot
      let streamReader: ReadableStreamDefaultReader<Uint8Array> | null = null;
      try {
        if (typeof file.stream === 'function') {
          streamReader = file.stream().getReader();
        }
      } catch {
        streamReader = null;
      }

      let token = await getIdTokenOrNull();
      if (!token) {
        void streamReader?.cancel().catch(() => undefined);
        throw new Error('Please sign in to upload a video.');
      }

      onProgress?.(2);

      // Legacy single-shot fallback for small files (<= 30 MB) or older server builds
      const uploadLegacy = () =>
        new Promise<string>((resolve, reject) => {
          const xhr = new XMLHttpRequest();
          xhr.open('POST', apiUrl('/api/together/upload'));
          xhr.setRequestHeader('Authorization', `Bearer ${token}`);
          xhr.setRequestHeader('Content-Type', inferredMime);
          xhr.setRequestHeader('X-File-Name', encodeURIComponent(file.name || 'video.mp4'));
          xhr.upload.onprogress = (e) => {
            if (e.lengthComputable && onProgress) {
              onProgress(Math.round((e.loaded / e.total) * 100));
            }
          };
          xhr.onload = () => {
            if (xhr.status >= 200 && xhr.status < 300) {
              try {
                const parsed = JSON.parse(xhr.responseText) as { url?: string };
                if (parsed.url) {
                  resolve(parsed.url.startsWith('/') ? apiUrl(parsed.url) : parsed.url);
                  return;
                }
              } catch {
                // fall through
              }
            }
            if (xhr.status === 413) {
              reject(new Error('Video is too large for the current server limit. Please publish Rocket or pick a smaller clip.'));
              return;
            }
            let errMsg = `Could not upload video (HTTP ${xhr.status}).`;
            try {
              const parsed = JSON.parse(xhr.responseText) as { error?: string };
              if (parsed.error) errMsg = parsed.error;
            } catch {
              // ignore
            }
            reject(new Error(errMsg));
          };
          xhr.onerror = () =>
            reject(
              new Error(
                file.size > 30 * 1024 * 1024
                  ? 'Upload blocked by the server size limit. Please publish Rocket and try again.'
                  : 'Connection dropped while uploading video. Check your internet and try again.',
              ),
            );
          xhr.send(file);
        });

      const uploadChunkBytes = async (
        uploadId: string,
        index: number,
        chunkBytes: ArrayBuffer,
      ): Promise<void> => {
        let lastErr: Error | null = null;
        for (let attempt = 0; attempt < 3; attempt++) {
          try {
            const chunkRes = await fetch(
              apiUrl(`/api/together/upload/chunk?uploadId=${encodeURIComponent(uploadId)}&index=${index}`),
              {
                method: 'POST',
                headers: {
                  Authorization: `Bearer ${token}`,
                  'Content-Type': 'application/octet-stream',
                },
                body: chunkBytes,
              },
            );
            if (chunkRes.status === 401 && attempt < 2) {
              const refreshed = await getIdTokenOrNull(true);
              if (refreshed) token = refreshed;
              continue;
            }
            if (!chunkRes.ok) {
              const errData = (await chunkRes.json().catch(() => ({}))) as { error?: string };
              throw new Error(errData.error || `Chunk ${index + 1} failed (HTTP ${chunkRes.status}).`);
            }
            return;
          } catch (err) {
            lastErr = err instanceof Error ? err : new Error('Connection lost while uploading.');
            if (attempt < 2) {
              await new Promise((r) => setTimeout(r, 600 * (attempt + 1)));
            }
          }
        }
        throw lastErr || new Error('Connection lost while uploading video. Please try again.');
      };

      const initChunkedUpload = async (): Promise<{ uploadId: string; chunkSize: number } | 'fallback_legacy'> => {
        let initRes: Response;
        try {
          initRes = await fetch(apiUrl('/api/together/upload/init'), {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${token}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              fileName: file.name || 'video.mp4',
              mimeType: inferredMime,
              totalSize: file.size,
              chunkSize: CHUNK_SIZE,
              totalChunks,
            }),
          });
        } catch {
          if (file.size <= 30 * 1024 * 1024) return 'fallback_legacy';
          throw new Error('Could not reach the upload server. Check your internet connection or publish Rocket.');
        }

        if (initRes.status === 404) {
          if (file.size > 30 * 1024 * 1024) {
            throw new Error('Video is over 30 MB. Publish Rocket to enable chunked uploads, or pick a smaller clip.');
          }
          return 'fallback_legacy';
        }

        const initJson = (await initRes.json().catch(() => ({}))) as {
          uploadId?: string;
          chunkSize?: number;
          error?: string;
        };
        if (!initRes.ok || !initJson.uploadId) {
          throw new Error(initJson.error || `Could not start video upload (HTTP ${initRes.status}).`);
        }
        return { uploadId: initJson.uploadId, chunkSize: initJson.chunkSize || CHUNK_SIZE };
      };

      const completeChunkedUpload = async (uploadId: string): Promise<string> => {
        const completeRes = await fetch(apiUrl('/api/together/upload/complete'), {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ uploadId }),
        });
        const completeJson = (await completeRes.json().catch(() => ({}))) as { url?: string; error?: string };
        if (!completeRes.ok || !completeJson.url) {
          throw new Error(completeJson.error || 'Could not finalize uploaded video.');
        }
        onProgress?.(100);
        return completeJson.url.startsWith('/') ? apiUrl(completeJson.url) : completeJson.url;
      };

      // Strategy 1: Sequential single-pass stream (opens Android content:// URI once, never calls file.slice())
      if (streamReader) {
        try {
          const pendingParts: Uint8Array[] = [];
          let pendingLen = 0;
          let streamDone = false;

          const fillNextChunk = async (targetSize: number): Promise<Uint8Array | null> => {
            while (pendingLen < targetSize && !streamDone) {
              const { done, value } = await streamReader!.read();
              if (done) {
                streamDone = true;
                break;
              }
              if (value && value.byteLength > 0) {
                pendingParts.push(value);
                pendingLen += value.byteLength;
              }
            }
            if (pendingLen === 0) return null;
            const take = Math.min(pendingLen, targetSize);
            const combined = concatChunks(pendingParts, pendingLen);
            pendingParts.length = 0;
            if (combined.byteLength > take) {
              const remainder = combined.subarray(take);
              pendingParts.push(remainder);
              pendingLen = remainder.byteLength;
              return combined.slice(0, take);
            }
            pendingLen = 0;
            return combined;
          };

          // Read the first chunk BEFORE calling /init so NotReadableError fails cleanly with no orphan upload
          const firstChunk = await fillNextChunk(CHUNK_SIZE);
          if (!firstChunk || firstChunk.byteLength === 0) {
            throw new Error('Selected video file is empty.');
          }

          const init = await initChunkedUpload();
          if (init === 'fallback_legacy') {
            void streamReader.cancel().catch(() => undefined);
            return await uploadLegacy();
          }

          const effectiveChunkSize = init.chunkSize;
          let uploadedBytes = 0;
          let chunkIndex = 0;
          let currentChunk: Uint8Array | null = firstChunk;

          while (currentChunk && currentChunk.byteLength > 0) {
            const payload = currentChunk.buffer.slice(
              currentChunk.byteOffset,
              currentChunk.byteOffset + currentChunk.byteLength,
            ) as ArrayBuffer;
            await uploadChunkBytes(init.uploadId, chunkIndex, payload);
            uploadedBytes += currentChunk.byteLength;
            chunkIndex++;
            onProgress?.(Math.min(98, Math.max(5, Math.round((uploadedBytes / file.size) * 96))));
            currentChunk = await fillNextChunk(effectiveChunkSize);
          }

          return await completeChunkedUpload(init.uploadId);
        } catch (streamErr) {
          void streamReader.cancel().catch(() => undefined);
          if (!isNotReadable(streamErr)) {
            throw streamErr;
          }
          // Fall through to FileReader fallback below
        }
      }

      // Strategy 2: Single-pass FileReader (for devices where file.stream() throws NotReadableError)
      if (file.size <= 120 * 1024 * 1024) {
        try {
          const allBytes = new Uint8Array(await readFileViaReader(file));
          if (allBytes.byteLength === 0) {
            throw new Error('Selected video file is empty.');
          }
          const init = await initChunkedUpload();
          if (init === 'fallback_legacy') {
            return await uploadLegacy();
          }
          const effectiveChunkSize = init.chunkSize;
          let uploadedBytes = 0;
          let chunkIndex = 0;
          for (let offset = 0; offset < allBytes.byteLength; offset += effectiveChunkSize) {
            const end = Math.min(allBytes.byteLength, offset + effectiveChunkSize);
            const payload = allBytes.buffer.slice(offset, end) as ArrayBuffer;
            await uploadChunkBytes(init.uploadId, chunkIndex, payload);
            uploadedBytes += end - offset;
            chunkIndex++;
            onProgress?.(Math.min(98, Math.max(5, Math.round((uploadedBytes / file.size) * 96))));
          }
          return await completeChunkedUpload(init.uploadId);
        } catch (readerErr) {
          if (!isNotReadable(readerErr)) {
            throw readerErr;
          }
        }
      }

      // Strategy 3: Direct XHR send(file) for small files (<= 30 MB)
      if (file.size <= 30 * 1024 * 1024) {
        try {
          return await uploadLegacy();
        } catch {
          throw friendlyUnreadableError();
        }
      }

      throw friendlyUnreadableError();
    },
    [],
  );

  const value = useMemo<TogetherContextValue>(
    () => ({
      connected,
      connectionError,
      retryConnection: () => {
        setConnectionError(null);
        setReconnectNonce((n) => n + 1);
      },
      socketId,
      rooms,
      activeRoom,
      serverOffsetMs,
      incomingInvite,
      floatingReactions,
      roomTypingUsers,
      gameTypingUsers,
      lastPlaybackActor,
      localScreenStream,
      remoteScreenStream,
      isMicOn,
      remoteAudioStreams,
      dismissInvite: () => setIncomingInvite(null),
      createRoom: (input) => {
        if (isMissingNativeServerUrl) {
          showToastRef.current(
            'Rebuild APK with VITE_SERVER_URL set so Watch Parties can reach Rocket’s server.',
          );
          return;
        }
        if (wsAuthedRef.current) {
          sendWs({ type: 'room:create', ...input });
          return;
        }
        void (async () => {
          const token = await getIdTokenOrNull(false);
          if (!token) {
            showToastRef.current('Please sign in again to create a watch party.');
            return;
          }
          try {
            const res = await fetch(apiUrl('/api/together/rooms'), {
              method: 'POST',
              headers: {
                Authorization: `Bearer ${token}`,
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({
                ...input,
                hostName: currentUserRef.current.displayName,
              }),
            });
            const ctype = (res.headers.get('content-type') || '').toLowerCase();
            if (!ctype.includes('application/json')) {
              showToastRef.current(
                res.status === 404
                  ? 'Server URL returned 404 (not published yet). Publish Rocket and update VITE_SERVER_URL.'
                  : 'Server returned a login/HTML page instead of API JSON. Publish Rocket and update VITE_SERVER_URL.',
              );
              return;
            }
            const data = (await res.json()) as {
              room?: ServerWatchRoom;
              serverTime?: number;
              error?: string;
            };
            if (!res.ok || !data.room) {
              showToastRef.current(data.error || 'Could not create watch party.');
              return;
            }
            if (typeof data.serverTime === 'number') {
              setServerOffsetMs(data.serverTime - Date.now());
            }
            setActiveRoom(data.room);
            if (data.room.invitedUids.length > 0) {
              for (const uid of data.room.invitedUids) {
                if (uid === currentUserRef.current.uid) continue;
                const convId = openOrCreateConversationRef.current(uid);
                sendDirectMessageRef.current(
                  convId,
                  `🎬 Join my Watch Party: ${data.room.title}\nRoom Code: ${data.room.code}`,
                  {
                    watchInvite: {
                      roomId: data.room.id,
                      code: data.room.code,
                      title: data.room.title,
                      sourceType: data.room.sourceType,
                    },
                  },
                );
              }
            }
            if (wsAuthedRef.current) {
              sendWs({ type: 'room:join', roomId: data.room.id });
            }
          } catch {
            showToastRef.current('Network error while creating watch party.');
          }
        })();
      },
      joinRoom: (opts) => {
        setIncomingInvite(null);
        if (wsAuthedRef.current) {
          sendWs({ type: 'room:join', ...opts });
          return;
        }
        void (async () => {
          const token = await getIdTokenOrNull(false);
          if (!token) {
            showToastRef.current('Please sign in again to join a watch party.');
            return;
          }
          try {
            const res = await fetch(apiUrl('/api/together/rooms/join'), {
              method: 'POST',
              headers: {
                Authorization: `Bearer ${token}`,
                'Content-Type': 'application/json',
              },
              body: JSON.stringify(opts),
            });
            const ctype = (res.headers.get('content-type') || '').toLowerCase();
            if (!ctype.includes('application/json')) {
              showToastRef.current(
                res.status === 404
                  ? 'Server URL returned 404 (not published yet). Publish Rocket and update VITE_SERVER_URL.'
                  : 'Server returned a login/HTML page instead of API JSON. Publish Rocket and update VITE_SERVER_URL.',
              );
              return;
            }
            const data = (await res.json()) as {
              room?: ServerWatchRoom;
              serverTime?: number;
              error?: string;
            };
            if (!res.ok || !data.room) {
              showToastRef.current(data.error || 'Watch party not found.');
              return;
            }
            if (typeof data.serverTime === 'number') {
              setServerOffsetMs(data.serverTime - Date.now());
            }
            const me = currentUserRef.current;
            const hasMe = data.room.participants.some((p) => p.uid === me.uid);
            setActiveRoom(
              hasMe || !me.uid
                ? data.room
                : {
                    ...data.room,
                    participants: [
                      ...data.room.participants,
                      {
                        socketId: socketIdRef.current || `pending-${me.uid}`,
                        uid: me.uid,
                        displayName: me.displayName || me.username || 'You',
                        username: me.username || '',
                        isHost: data.room.hostUid === me.uid,
                        isSharingScreen: false,
                        isMicOn: false,
                        joinedAt: Date.now(),
                      },
                    ],
                  },
            );
            if (wsAuthedRef.current) {
              sendWs({ type: 'room:join', roomId: data.room.id });
            }
          } catch {
            showToastRef.current('Network error while joining watch party.');
          }
        })();
      },
      leaveRoom: () => {
        cleanupAllPeers();
        if (activeRoomIdRef.current) {
          sendWs({ type: 'room:typing', roomId: activeRoomIdRef.current, isTyping: false });
          sendWs({ type: 'room:leave', roomId: activeRoomIdRef.current });
        }
        setActiveRoom(null);
        setRoomTypingUsers([]);
      },
      endRoom: () => {
        cleanupAllPeers();
        if (activeRoomIdRef.current) {
          sendWs({ type: 'room:end', roomId: activeRoomIdRef.current });
        }
        setActiveRoom(null);
        setRoomTypingUsers([]);
      },
      sendPlayback: (action, opts) => {
        if (!activeRoomIdRef.current) return;
        sendWs({
          type: 'room:playback',
          roomId: activeRoomIdRef.current,
          action,
          ...(opts || {}),
        });
      },
      updateRoomSettings: (controllerMode) => {
        if (!activeRoomIdRef.current) return;
        sendWs({ type: 'room:settings', roomId: activeRoomIdRef.current, controllerMode });
      },
      switchRoomSource: (sourceType, mediaUrl, mediaTitle) => {
        if (!activeRoomIdRef.current) return;
        sendWs({
          type: 'room:source',
          roomId: activeRoomIdRef.current,
          sourceType,
          mediaUrl,
          mediaTitle,
        });
      },
      clearRoomMedia: () => {
        if (!activeRoomIdRef.current) return;
        sendWs({
          type: 'room:clear_media',
          roomId: activeRoomIdRef.current,
        });
      },
      addToQueue: (title, sourceType, mediaUrl) => {
        if (!activeRoomIdRef.current) return;
        sendWs({
          type: 'room:queue_add',
          roomId: activeRoomIdRef.current,
          title,
          sourceType,
          mediaUrl,
        });
      },
      playQueueItem: (itemId) => {
        if (!activeRoomIdRef.current) return;
        sendWs({ type: 'room:queue_play', roomId: activeRoomIdRef.current, itemId });
      },
      removeQueueItem: (itemId) => {
        if (!activeRoomIdRef.current) return;
        sendWs({ type: 'room:queue_remove', roomId: activeRoomIdRef.current, itemId });
      },
      sendRoomChat: (text, replyTo) => {
        if (!activeRoomIdRef.current || !text.trim()) return;
        sendWs({
          type: 'room:chat',
          roomId: activeRoomIdRef.current,
          text,
          ...(replyTo ? { replyTo } : {}),
        });
      },
      reactToRoomMessage: (messageId, emoji) => {
        const roomId = activeRoomIdRef.current;
        const myUid = currentUserRef.current.uid;
        if (!roomId || !messageId || !emoji || !myUid) return;
        setActiveRoom((prev) => {
          if (!prev || prev.id !== roomId) return prev;
          return {
            ...prev,
            messages: prev.messages.map((m) => {
              if (m.id !== messageId) return m;
              const nextReactions: Record<string, string> = { ...(m.reactions || {}) };
              if (nextReactions[myUid] === emoji) delete nextReactions[myUid];
              else nextReactions[myUid] = emoji;
              return { ...m, reactions: nextReactions };
            }),
          };
        });
        sendWs({ type: 'room:react_message', roomId, messageId, emoji });
      },
      setRoomTyping: (isTyping) => {
        if (!activeRoomIdRef.current || !wsAuthedRef.current) return;
        sendWs({ type: 'room:typing', roomId: activeRoomIdRef.current, isTyping });
      },
      sendRoomReaction: (reaction) => {
        if (!activeRoomIdRef.current) return;
        sendWs({ type: 'room:reaction', roomId: activeRoomIdRef.current, reaction });
      },
      inviteFriendsToRoom: (uids) => {
        if (!activeRoom || uids.length === 0) return;
        sendWs({ type: 'room:invite', roomId: activeRoom.id, targetUids: uids });
        // Also drop an interactive Watch Party invite card into each invited friend's Rocket DM!
        for (const uid of uids) {
          const convId = openOrCreateConversation(uid);
          sendDirectMessage(
            convId,
            `🎬 Join my Watch Party: ${activeRoom.title}\nRoom Code: ${activeRoom.code}`,
            {
              watchInvite: {
                roomId: activeRoom.id,
                code: activeRoom.code,
                title: activeRoom.title,
                sourceType: activeRoom.sourceType,
              },
            },
          );
        }
        showToast(
          `Invited ${uids.length} ${uids.length === 1 ? 'friend' : 'friends'} & sent chat invites`,
        );
      },
      startScreenShare,
      stopScreenShare,
      toggleMic,
      uploadLocalVideo,
      games,
      activeGame,
      incomingGameInvite,
      dismissGameInvite: () => setIncomingGameInvite(null),
      createGame: ({ gameType, title, invitedUids }) => {
        if (!wsAuthedRef.current) {
          showToast('Still connecting to Rocket Together — try again in a second.');
          return;
        }
        sendWs({
          type: 'game:create',
          gameType,
          title,
          invitedUids: invitedUids || [],
        });
      },
      joinGame: (opts) => {
        setIncomingGameInvite(null);
        if (!wsAuthedRef.current) {
          showToast('Still connecting to Rocket Together — try again in a second.');
          return;
        }
        sendWs({ type: 'game:join', gameId: opts.gameId, code: opts.code });
      },
      leaveGame: () => {
        if (activeGameIdRef.current) {
          sendWs({ type: 'game:typing', gameId: activeGameIdRef.current, isTyping: false });
          sendWs({ type: 'game:leave', gameId: activeGameIdRef.current });
        }
        setActiveGame(null);
        setGameTypingUsers([]);
      },
      deleteGame: (gameId) => {
        const targetId = gameId || activeGameIdRef.current;
        if (!targetId) return;
        if (!wsAuthedRef.current) {
          showToast('Still connecting to Rocket Together — try again in a second.');
          return;
        }
        sendWs({ type: 'game:delete', gameId: targetId });
        if (targetId === activeGameIdRef.current) {
          setActiveGame(null);
          setGameTypingUsers([]);
        }
      },
      sendGameMove: (payload) => {
        if (!activeGameIdRef.current) return;
        sendWs({ type: 'game:move', gameId: activeGameIdRef.current, ...payload });
      },
      requestRematch: () => {
        if (!activeGameIdRef.current) return;
        sendWs({ type: 'game:rematch', gameId: activeGameIdRef.current });
      },
      sendGameChat: (text, replyTo) => {
        const clean = text.trim();
        if (!activeGameIdRef.current || !clean) return;
        sendWs({
          type: 'game:chat',
          gameId: activeGameIdRef.current,
          text: clean,
          ...(replyTo ? { replyTo } : {}),
        });
      },
      reactToGameMessage: (messageId, emoji) => {
        const gameId = activeGameIdRef.current;
        const myUid = currentUserRef.current.uid;
        if (!gameId || !messageId || !emoji || !myUid) return;
        setActiveGame((prev) => {
          if (!prev || prev.id !== gameId) return prev;
          return {
            ...prev,
            messages: prev.messages.map((m) => {
              if (m.id !== messageId) return m;
              const nextReactions: Record<string, string> = { ...(m.reactions || {}) };
              if (nextReactions[myUid] === emoji) delete nextReactions[myUid];
              else nextReactions[myUid] = emoji;
              return { ...m, reactions: nextReactions };
            }),
          };
        });
        sendWs({ type: 'game:react_message', gameId, messageId, emoji });
      },
      setGameTyping: (isTyping) => {
        if (!activeGameIdRef.current || !wsAuthedRef.current) return;
        sendWs({ type: 'game:typing', gameId: activeGameIdRef.current, isTyping });
      },
      inviteFriendsToGame: (uids) => {
        const game = activeGameRef.current;
        if (!game || uids.length === 0) return;
        sendWs({ type: 'game:invite', gameId: game.id, targetUids: uids });
        const label = GAME_CONFIG[game.gameType]?.name || 'a mini-game';
        for (const uid of uids) {
          const convId = openOrCreateConversation(uid);
          sendDirectMessage(
            convId,
            `🎮 I invited you to play ${label} in Rocket Together! Room Code: ${game.code}`,
          );
        }
        showToast(
          `Invited ${uids.length} ${uids.length === 1 ? 'friend' : 'friends'} to ${label}`,
        );
      },
      activeCall,
      localCallStream,
      remoteCallStream,
      isCallMicMuted,
      isCallCameraOff,
      isRemoteCameraOff,
      callAudioBoost,
      cycleCallAudioBoost: () => {
        setCallAudioBoost((prev) => {
          const next: CallAudioBoostLevel =
            prev === 'normal' ? 'high' : prev === 'high' ? 'max' : 'normal';
          callAudioBoostRef.current = next;
          try {
            window.localStorage.setItem(CALL_AUDIO_BOOST_KEY, next);
          } catch {
            // ignore
          }
          const stream = directCallLocalStreamRef.current;
          if (stream) {
            for (const track of stream.getAudioTracks()) {
              if (typeof track.applyConstraints === 'function') {
                void track
                  .applyConstraints({
                    echoCancellation: true,
                    noiseSuppression: next === 'normal',
                    autoGainControl: true,
                  })
                  .catch(() => undefined);
              }
            }
          }
          return next;
        });
      },
      callFacingMode,
      isCallMinimized,
      isIncomingSilenced,
      isIncomingCallExpanded,
      callAudioRoute,
      availableCallAudioRoutes,
      bluetoothAudioName,
      selectCallAudioRoute: (route: CallAudioRoute) => {
        if (isNativeCallAudioRoutingSupported()) {
          const state = applyNativeCallAudioRoute(route);
          setCallAudioRoute(state.route);
          setAvailableCallAudioRoutes(state.available);
          setBluetoothAudioName(state.bluetoothName ?? null);
          return;
        }
        setCallAudioRoute(route);
      },
      expandIncomingCall: () => setIsIncomingCallExpanded(true),
      collapseIncomingCall: () => setIsIncomingCallExpanded(false),
      startCall: async ({ peerUid, peerName, peerPhotoUrl, kind }) => {
        if (activeCallRef.current) {
          showToast('You are already on another call.');
          return;
        }
        if (!navigator.mediaDevices?.getUserMedia) {
          showToast('Your browser does not support audio/video calls.');
          return;
        }
        try {
          const stream = await acquireCallMediaStream(kind, callAudioBoostRef.current, () =>
            showToast('Camera unavailable — starting voice call'),
          );
          directCallLocalStreamRef.current = stream;
          setLocalCallStream(stream);
          setIsCallMicMuted(false);
          setIsCallCameraOff(stream.getVideoTracks().length === 0);
          setIsRemoteCameraOff(false);

          // Primary path: live WS server + FCM closed-app wake-up push
          if (wsAuthedRef.current) {
            sendWs({
              type: 'call:start',
              calleeUid: peerUid,
              calleeName: peerName,
              calleePhotoUrl: peerPhotoUrl || null,
              callerPhotoUrl: currentUserRef.current.photoUrl || null,
              kind,
            });
            return;
          }

          // Seamless fallback: Firestore WebRTC signaling (works even if WS is unreachable or VITE_SERVER_URL isn't set!)
          const myUid = currentUserRef.current.uid;
          if (!myUid) {
            cleanupDirectCall();
            showToast('Please sign in to place calls.');
            return;
          }
          const pc = new RTCPeerConnection(RTC_CONFIG);
          directCallPcRef.current = pc;
          directCallPendingCandidatesRef.current = [];
          for (const track of stream.getTracks()) {
            pc.addTrack(track, stream);
          }
          preferHardwareVideoCodec(pc);
          pc.ontrack = (event) => {
            const [remoteStream] = event.streams;
            if (remoteStream) setRemoteCallStream(remoteStream);
            else if (event.track) setRemoteCallStream(new MediaStream([event.track]));
            setActiveCall((prev) =>
              prev && prev.callId === callId && prev.status === 'connecting'
                ? { ...prev, status: 'connected', connectedAt: prev.connectedAt || Date.now() }
                : prev,
            );
          };

          const rawOffer = await pc.createOffer();
          const offer: RTCSessionDescriptionInit = {
            type: rawOffer.type,
            sdp: tuneSdpForCallQuality(rawOffer.sdp),
          };
          await pc.setLocalDescription(offer);
          boostPeerConnectionQuality(pc);
          const { callId, collectionName } = await createFirestoreCallDoc({
            callerId: myUid,
            calleeId: peerUid,
            kind,
            offerSdp: offer.sdp || '',
          });
          notifyServerOfCall({
            callId,
            calleeUid: peerUid,
            kind,
            callerName: currentUserRef.current.displayName || 'Friend',
            callerPhotoUrl: currentUserRef.current.photoUrl || null,
          });

          const startedAt = Date.now();
          setActiveCall({
            callId,
            kind,
            status: 'outgoing',
            peerUid,
            peerName,
            peerPhotoUrl: peerPhotoUrl || null,
            isCaller: true,
            startedAt,
            connectedAt: null,
            delivery: 'waiting',
            transport: 'firestore',
          });

          pc.onicecandidate = (event) => {
            if (event.candidate) {
              void addFirestoreIceCandidate(collectionName, callId, 'caller', event.candidate.toJSON());
            }
          };
          pc.oniceconnectionstatechange = () => {
            if (pc.iceConnectionState === 'connected' || pc.iceConnectionState === 'completed') {
              setActiveCall((prev) =>
                prev && prev.callId === callId
                  ? { ...prev, status: 'connected', connectedAt: prev.connectedAt || Date.now() }
                  : prev,
              );
            } else if (pc.iceConnectionState === 'failed') {
              void transitionFirestoreCallPhase(collectionName, callId, 'failed', myUid);
              showToastRef.current('Call connection failed on this network.');
              cleanupDirectCall();
            }
          };
          pc.onconnectionstatechange = () => {
            if (pc.connectionState === 'connected') {
              setActiveCall((prev) =>
                prev && prev.callId === callId
                  ? { ...prev, status: 'connected', connectedAt: prev.connectedAt || Date.now() }
                  : prev,
              );
            } else if (pc.connectionState === 'failed') {
              void transitionFirestoreCallPhase(collectionName, callId, 'failed', myUid);
              showToastRef.current('Call connection failed. Please try again.');
              cleanupDirectCall();
            }
          };

          const unsubDoc = subscribeFirestoreCallDoc(collectionName, callId, {
            localRole: 'caller',
            onPeerCameraOff: (cameraOff) => setIsRemoteCameraOff(cameraOff),
            onAccepted: (answerSdp, answeredAtMs) => {
              setActiveCall((prev) =>
                prev && prev.callId === callId
                  ? { ...prev, status: 'connecting', connectedAt: answeredAtMs }
                  : prev,
              );
              if (firestoreRingTimerRef.current !== null) {
                window.clearTimeout(firestoreRingTimerRef.current);
                firestoreRingTimerRef.current = null;
              }
              void (async () => {
                try {
                  await pc.setRemoteDescription(
                    new RTCSessionDescription({ type: 'answer', sdp: answerSdp }),
                  );
                  for (const c of directCallPendingCandidatesRef.current) {
                    await pc.addIceCandidate(new RTCIceCandidate(c)).catch(() => undefined);
                  }
                  directCallPendingCandidatesRef.current = [];
                  boostPeerConnectionQuality(pc);
                  if (stream.getVideoTracks().length === 0) {
                    void updateFirestoreCallMediaState(collectionName, callId, 'caller', {
                      cameraOff: true,
                    });
                  }
                } catch {
                  // ignore transient SDP race
                }
              })();
            },
            onEnded: (phase) => {
              const cur = activeCallRef.current;
              const wasConnected = Boolean(cur?.connectedAt && phase === 'ended');
              const outcome: CallLogOutcome =
                phase === 'declined'
                  ? 'declined'
                  : wasConnected
                    ? 'completed'
                    : phase === 'cancelled'
                      ? 'cancelled'
                      : 'missed';
              const durationSec =
                wasConnected && cur?.connectedAt
                  ? Math.max(1, Math.round((Date.now() - cur.connectedAt) / 1000))
                  : 0;
              recordCallHistoryOnce({ callId, kind, peerUid, outcome, durationSec });
              cleanupDirectCall();
              showToastRef.current(
                phase === 'declined'
                  ? 'Call declined'
                  : phase === 'ended'
                    ? 'Call ended'
                    : 'No answer',
              );
            },
          });
          const unsubCands = subscribeFirestoreCandidates(
            collectionName,
            callId,
            'callee',
            (cand) => {
              if (pc.remoteDescription) {
                void pc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => undefined);
              } else {
                directCallPendingCandidatesRef.current.push(cand);
              }
            },
          );
          firestoreCallUnsubsRef.current = [unsubDoc, unsubCands];
          firestoreRingTimerRef.current = window.setTimeout(() => {
            if (
              activeCallRef.current?.callId === callId &&
              activeCallRef.current.status === 'outgoing'
            ) {
              void transitionFirestoreCallPhase(collectionName, callId, 'cancelled', myUid);
              recordCallHistoryOnce({
                callId,
                kind,
                peerUid,
                outcome: 'missed',
                durationSec: 0,
              });
              cleanupDirectCall();
              showToastRef.current('No answer');
            }
          }, 45_000);
        } catch {
          cleanupDirectCall();
          showToast(
            kind === 'video'
              ? 'Allow camera and microphone access to place video calls.'
              : 'Allow microphone access to place voice calls.',
          );
        }
      },
      acceptCall: async () => {
        const cur = activeCallRef.current;
        if (!cur || cur.status !== 'incoming' || acceptingCallRef.current) return;
        acceptingCallRef.current = true;
        stopIncomingCallAlert();

        const isFirestoreCall =
          cur.transport === 'firestore' ||
          cur.callId.startsWith('acall_') ||
          cur.callId.startsWith('vcall_') ||
          firestoreIncomingMapRef.current.has(cur.callId);

        if (!navigator.mediaDevices?.getUserMedia) {
          acceptingCallRef.current = false;
          showToast('Your browser does not support audio/video calls.');
          if (isFirestoreCall) {
            void transitionFirestoreCallPhase(
              getCallCollection(cur.kind),
              cur.callId,
              'declined',
              currentUserRef.current.uid,
            );
          } else {
            sendWs({ type: 'call:decline', callId: cur.callId });
          }
          cleanupDirectCall();
          return;
        }

        // Switch UI immediately to full-screen Connecting instead of waiting for camera/mic permission
        setIsIncomingCallExpanded(true);
        setActiveCall({
          ...cur,
          transport: isFirestoreCall ? 'firestore' : cur.transport,
          status: 'connecting',
          connectedAt: Date.now(),
        });

        try {
          const stream = await acquireCallMediaStream(cur.kind, callAudioBoostRef.current, () =>
            showToast('Camera unavailable — answering with audio only'),
          );
          // Make sure call wasn't cancelled while waiting for mic/camera permission
          if (activeCallRef.current?.callId !== cur.callId) {
            for (const t of stream.getTracks()) t.stop();
            acceptingCallRef.current = false;
            return;
          }
          directCallLocalStreamRef.current = stream;
          setLocalCallStream(stream);
          setIsCallMicMuted(false);
          setIsCallCameraOff(stream.getVideoTracks().length === 0);
          setIsRemoteCameraOff(false);

          if (isFirestoreCall) {
            let incoming = firestoreIncomingMapRef.current.get(cur.callId) || null;
            if (!incoming) {
              incoming = await fetchFirestoreIncomingCall(getCallCollection(cur.kind), cur.callId);
              if (incoming) {
                firestoreIncomingMapRef.current.set(cur.callId, incoming);
              }
            }
            const myUid = currentUserRef.current.uid;
            if (!incoming || !myUid) {
              cleanupDirectCall();
              showToast('Call is no longer available.');
              return;
            }
            const collectionName = incoming.collectionName;
            const pc = new RTCPeerConnection(RTC_CONFIG);
            directCallPcRef.current = pc;
            directCallPendingCandidatesRef.current = [];
            for (const track of stream.getTracks()) {
              pc.addTrack(track, stream);
            }
            preferHardwareVideoCodec(pc);
            pc.ontrack = (event) => {
              const [remoteStream] = event.streams;
              if (remoteStream) setRemoteCallStream(remoteStream);
              else if (event.track) setRemoteCallStream(new MediaStream([event.track]));
              setActiveCall((prev) =>
                prev && prev.callId === cur.callId && prev.status === 'connecting'
                  ? { ...prev, status: 'connected', connectedAt: prev.connectedAt || Date.now() }
                  : prev,
              );
            };
            pc.onicecandidate = (event) => {
              if (event.candidate) {
                void addFirestoreIceCandidate(collectionName, cur.callId, 'callee', event.candidate.toJSON());
              }
            };
            pc.oniceconnectionstatechange = () => {
              if (pc.iceConnectionState === 'connected' || pc.iceConnectionState === 'completed') {
                setActiveCall((prev) =>
                  prev && prev.callId === cur.callId
                    ? { ...prev, status: 'connected', connectedAt: prev.connectedAt || Date.now() }
                    : prev,
                );
              } else if (pc.iceConnectionState === 'failed') {
                void transitionFirestoreCallPhase(collectionName, cur.callId, 'failed', myUid);
                showToastRef.current('Call connection failed on this network.');
                cleanupDirectCall();
              }
            };
            pc.onconnectionstatechange = () => {
              if (pc.connectionState === 'connected') {
                setActiveCall((prev) =>
                  prev && prev.callId === cur.callId
                    ? { ...prev, status: 'connected', connectedAt: prev.connectedAt || Date.now() }
                    : prev,
                );
              } else if (pc.connectionState === 'failed') {
                void transitionFirestoreCallPhase(collectionName, cur.callId, 'failed', myUid);
                showToastRef.current('Call connection failed. Please try again.');
                cleanupDirectCall();
              }
            };
            await pc.setRemoteDescription(
              new RTCSessionDescription({ type: 'offer', sdp: incoming.offerSdp }),
            );
            const rawAnswer = await pc.createAnswer();
            const answer: RTCSessionDescriptionInit = {
              type: rawAnswer.type,
              sdp: tuneSdpForCallQuality(rawAnswer.sdp),
            };
            await pc.setLocalDescription(answer);
            boostPeerConnectionQuality(pc);
            await acceptFirestoreCallDoc(collectionName, cur.callId, answer.sdp || '');
            if (stream.getVideoTracks().length === 0) {
              void updateFirestoreCallMediaState(collectionName, cur.callId, 'callee', {
                cameraOff: true,
              });
            }

            const unsubCands = subscribeFirestoreCandidates(
              collectionName,
              cur.callId,
              'caller',
              (cand) => {
                if (pc.remoteDescription) {
                  void pc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => undefined);
                } else {
                  directCallPendingCandidatesRef.current.push(cand);
                }
              },
            );
            const unsubDoc = subscribeFirestoreCallDoc(collectionName, cur.callId, {
              localRole: 'callee',
              onPeerCameraOff: (cameraOff) => setIsRemoteCameraOff(cameraOff),
              onEnded: () => {
                cleanupDirectCall();
                showToastRef.current('Call ended');
              },
            });
            firestoreCallUnsubsRef.current = [unsubDoc, unsubCands];
            acceptingCallRef.current = false;
            return;
          }

          if (wsAuthedRef.current) {
            sendWs({ type: 'call:accept', callId: cur.callId });
          } else {
            // App was just woken up from a push notification — queue accept until WS finishes auth:ok
            pendingAcceptCallIdRef.current = cur.callId;
            if (!wsRef.current || wsRef.current.readyState === WebSocket.CLOSED) {
              setReconnectNonce((n) => n + 1);
            }
          }
          acceptingCallRef.current = false;
        } catch {
          acceptingCallRef.current = false;
          showToast(
            cur.kind === 'video'
              ? 'Allow camera and microphone access to answer video calls.'
              : 'Allow microphone access to answer voice calls.',
          );
          if (isFirestoreCall) {
            void transitionFirestoreCallPhase(
              getCallCollection(cur.kind),
              cur.callId,
              'declined',
              currentUserRef.current.uid,
            );
          } else {
            sendWs({ type: 'call:decline', callId: cur.callId });
          }
          cleanupDirectCall();
        }
      },
      declineCall: () => {
        const cur = activeCallRef.current;
        if (cur) {
          const isFirestoreCall =
            cur.transport === 'firestore' ||
            cur.callId.startsWith('acall_') ||
            cur.callId.startsWith('vcall_');
          if (isFirestoreCall) {
            void transitionFirestoreCallPhase(
              getCallCollection(cur.kind),
              cur.callId,
              'declined',
              currentUserRef.current.uid,
            );
          } else {
            sendWs({ type: 'call:decline', callId: cur.callId });
          }
        }
        cleanupDirectCall();
      },
      endCall: () => {
        const cur = activeCallRef.current;
        if (cur) {
          const isFirestoreCall =
            cur.transport === 'firestore' ||
            cur.callId.startsWith('acall_') ||
            cur.callId.startsWith('vcall_');
          if (isFirestoreCall) {
            const wasConnected = Boolean(cur.connectedAt && cur.status !== 'outgoing');
            const phase = wasConnected ? 'ended' : cur.isCaller ? 'cancelled' : 'declined';
            void transitionFirestoreCallPhase(
              getCallCollection(cur.kind),
              cur.callId,
              phase,
              currentUserRef.current.uid,
            );
            if (cur.isCaller) {
              recordCallHistoryOnce({
                callId: cur.callId,
                kind: cur.kind,
                peerUid: cur.peerUid,
                outcome: wasConnected ? 'completed' : 'cancelled',
                durationSec:
                  wasConnected && cur.connectedAt
                    ? Math.max(1, Math.round((Date.now() - cur.connectedAt) / 1000))
                    : 0,
              });
            }
          } else {
            sendWs({ type: 'call:end', callId: cur.callId });
          }
        }
        cleanupDirectCall();
      },
      silenceIncomingCall: () => {
        silenceIncomingCallAlert();
      },
      openIncomingCallFromPush: (payload) => {
        const isFirestoreCall =
          payload.callId.startsWith('acall_') ||
          payload.callId.startsWith('vcall_') ||
          firestoreIncomingMapRef.current.has(payload.callId);
        const nextTransport = isFirestoreCall ? 'firestore' : 'ws';

        if (!activeCallRef.current || activeCallRef.current.callId !== payload.callId) {
          if (activeCallRef.current && activeCallRef.current.status !== 'incoming') return;
          const nextCall: ActiveDirectCall = {
            callId: payload.callId,
            kind: payload.kind,
            status: 'incoming',
            peerUid: payload.peerUid,
            peerName: payload.peerName,
            peerPhotoUrl: payload.peerPhotoUrl,
            isCaller: false,
            startedAt: Date.now(),
            connectedAt: null,
            transport: nextTransport,
          };
          activeCallRef.current = nextCall;
          setActiveCall(nextCall);
        }
        // Tapping an OS notification or Answer action opens the full-screen call screen directly
        if (payload.autoAction === 'answer' || document.visibilityState !== 'visible') {
          setIsIncomingCallExpanded(true);
        }

        if (!wsAuthedRef.current && !isMissingNativeServerUrl && nextTransport === 'ws') {
          if (!wsRef.current || wsRef.current.readyState === WebSocket.CLOSED) {
            setReconnectNonce((n) => n + 1);
          }
        }

        if (payload.autoAction === 'decline') {
          window.setTimeout(() => declineCallFnRef.current(), 0);
        } else if (payload.autoAction === 'answer') {
          window.setTimeout(() => void acceptCallFnRef.current(), 0);
        }
      },
      toggleCallMic: () => {
        const stream = directCallLocalStreamRef.current;
        if (!stream) return;
        setIsCallMicMuted((prev) => {
          const next = !prev;
          for (const t of stream.getAudioTracks()) {
            t.enabled = !next;
          }
          return next;
        });
      },
      toggleCallCamera: () => {
        const stream = directCallLocalStreamRef.current;
        if (!stream) return;
        setIsCallCameraOff((prev) => {
          const next = !prev;
          for (const t of stream.getVideoTracks()) {
            t.enabled = !next;
          }
          const call = activeCallRef.current;
          if (call) {
            if (call.transport === 'firestore') {
              void updateFirestoreCallMediaState(
                getCallCollection(call.kind),
                call.callId,
                call.isCaller ? 'caller' : 'callee',
                { cameraOff: next },
              );
            } else {
              sendWs({
                type: 'call:signal',
                callId: call.callId,
                signalType: 'media-state',
                payload: { cameraOff: next },
              });
            }
          }
          return next;
        });
      },
      switchCallCamera: async () => {
        const call = activeCallRef.current;
        const currentStream = directCallLocalStreamRef.current;
        if (!call || call.kind !== 'video' || !currentStream) return;
        const prevFacing = callFacingModeRef.current;
        const nextFacing: 'user' | 'environment' = prevFacing === 'user' ? 'environment' : 'user';
        const oldVideoTracks = currentStream.getVideoTracks();
        const audioTracks = currentStream.getAudioTracks();
        const wasOff = oldVideoTracks.length > 0 ? !oldVideoTracks[0].enabled : false;

        // Release the active camera track first — Android WebView refuses to open
        // rear and front cameras simultaneously on most devices.
        for (const t of oldVideoTracks) {
          try {
            t.stop();
          } catch {
            // ignore
          }
        }

        let newStream: MediaStream | null = null;
        try {
          newStream = await navigator.mediaDevices.getUserMedia({
            audio: false,
            video: {
              facingMode: { ideal: nextFacing },
              width: { ideal: 960, max: 1280 },
              height: { ideal: 540, max: 720 },
              frameRate: { ideal: 30, min: 20, max: 30 },
            },
          });
        } catch {
          try {
            newStream = await navigator.mediaDevices.getUserMedia({
              audio: false,
              video: {
                facingMode: { ideal: nextFacing },
                width: { ideal: 640 },
                height: { ideal: 480 },
                frameRate: { ideal: 30 },
              },
            });
          } catch {
            // Restore previous camera if switching failed
            try {
              newStream = await navigator.mediaDevices.getUserMedia({
                audio: false,
                video: { facingMode: { ideal: prevFacing } },
              });
              showToast('Could not switch camera — restored previous camera.');
            } catch {
              showToast('Camera unavailable on this device.');
              return;
            }
            applyVideoTrackHints(newStream);
            const restoredTrack = newStream.getVideoTracks()[0];
            if (restoredTrack) {
              restoredTrack.enabled = !wasOff;
              const merged = new MediaStream([...audioTracks, restoredTrack]);
              directCallLocalStreamRef.current = merged;
              setLocalCallStream(merged);
              const sender = directCallPcRef.current?.getSenders().find((s) => s.track?.kind === 'video');
              if (sender) {
                void sender.replaceTrack(restoredTrack).then(() => boostPeerConnectionQuality(directCallPcRef.current)).catch(() => undefined);
              }
            }
            return;
          }
        }

        applyVideoTrackHints(newStream);
        const newVideoTrack = newStream.getVideoTracks()[0];
        if (!newVideoTrack) return;
        newVideoTrack.enabled = !wasOff;
        const merged = new MediaStream([...audioTracks, newVideoTrack]);
        directCallLocalStreamRef.current = merged;
        setLocalCallStream(merged);
        setCallFacingMode(nextFacing);

        const pc = directCallPcRef.current;
        if (pc) {
          const videoSender = pc.getSenders().find((s) => s.track?.kind === 'video');
          if (videoSender) {
            await videoSender.replaceTrack(newVideoTrack).catch(() => undefined);
          } else {
            pc.addTrack(newVideoTrack, merged);
          }
          boostPeerConnectionQuality(pc);
        }
      },
      minimizeCall: () => {
        if (!activeCallRef.current || activeCallRef.current.status === 'incoming') return;
        setIsCallMinimized(true);
      },
      expandCall: () => setIsCallMinimized(false),
    }),
    [
      connected,
      connectionError,
      socketId,
      rooms,
      activeRoom,
      serverOffsetMs,
      incomingInvite,
      floatingReactions,
      roomTypingUsers,
      gameTypingUsers,
      lastPlaybackActor,
      localScreenStream,
      remoteScreenStream,
      isMicOn,
      remoteAudioStreams,
      games,
      activeGame,
      incomingGameInvite,
      activeCall,
      localCallStream,
      remoteCallStream,
      isCallMicMuted,
      isCallCameraOff,
      isRemoteCameraOff,
      callAudioBoost,
      callFacingMode,
      isCallMinimized,
      isIncomingSilenced,
      isIncomingCallExpanded,
      callAudioRoute,
      availableCallAudioRoutes,
      bluetoothAudioName,
      sendWs,
      cleanupAllPeers,
      cleanupDirectCall,
      recordCallHistoryOnce,
      openOrCreateConversation,
      sendDirectMessage,
      showToast,
      startScreenShare,
      stopScreenShare,
      toggleMic,
      uploadLocalVideo,
    ],
  );

  // Inform Android native MainActivity whether a live call is active for auto-PiP on home/switch
  useEffect(() => {
    const isPipEligible = Boolean(
      activeCall &&
        (activeCall.status === 'outgoing' ||
          activeCall.status === 'connecting' ||
          activeCall.status === 'connected'),
    );
    try {
      window.RocketNativeCall?.setCallPipActive?.(
        isPipEligible,
        Boolean(isPipEligible && activeCall?.kind === 'video'),
      );
    } catch {
      // ignore non-native environments
    }
  }, [activeCall]);

  // Enter native call audio mode (Bluetooth > wired > earpiece/speaker) during active calls
  useEffect(() => {
    const callId = activeCall?.callId || null;
    const status = activeCall?.status || null;
    const isAudioActive =
      Boolean(callId) &&
      (status === 'outgoing' || status === 'connecting' || status === 'connected');

    if (!isAudioActive || !callId) {
      if (callAudioEnteredForRef.current) {
        callAudioEnteredForRef.current = null;
        exitNativeCallAudio();
      }
      return;
    }

    const preferSpeaker = activeCall?.kind === 'video';
    if (callAudioEnteredForRef.current !== callId) {
      callAudioEnteredForRef.current = callId;
      if (isNativeCallAudioRoutingSupported()) {
        const state = enterNativeCallAudio(preferSpeaker);
        setCallAudioRoute(state.route);
        setAvailableCallAudioRoutes(state.available);
        setBluetoothAudioName(state.bluetoothName ?? null);
      } else {
        setCallAudioRoute(preferSpeaker ? 'speaker' : 'earpiece');
        void detectWebAudioRoutes().then((routes) => {
          setAvailableCallAudioRoutes(routes);
          if (routes.includes('bluetooth')) setCallAudioRoute('bluetooth');
          else if (routes.includes('wired')) setCallAudioRoute('wired');
        });
      }
    }

    const unsub = subscribeNativeCallAudioRoute((state) => {
      setCallAudioRoute(state.route);
      setAvailableCallAudioRoutes(state.available);
      setBluetoothAudioName(state.bluetoothName ?? null);
    });
    return () => {
      unsub();
    };
  }, [activeCall?.callId, activeCall?.kind, activeCall?.status]);

  useEffect(() => {
    return () => {
      if (callAudioEnteredForRef.current) {
        callAudioEnteredForRef.current = null;
        exitNativeCallAudio();
      }
    };
  }, []);

  acceptCallFnRef.current = value.acceptCall;
  declineCallFnRef.current = value.declineCall;

  return (
    <TogetherContext.Provider value={value}>
      {children}
      {/* Hidden audio elements for remote room voice participants */}
      {remoteAudioStreams.map(({ socketId: sid, stream }) => (
        <RemoteAudioPlayer key={sid} stream={stream} />
      ))}
    </TogetherContext.Provider>
  );
}

function RemoteAudioPlayer({ stream }: { stream: MediaStream }) {
  const ref = useRef<HTMLAudioElement>(null);
  useEffect(() => {
    if (ref.current) {
      ref.current.srcObject = stream;
    }
  }, [stream]);
  return <audio ref={ref} autoPlay playsInline className="hidden" />;
}

export function useTogether() {
  const ctx = useContext(TogetherContext);
  if (!ctx) throw new Error('useTogether must be used inside TogetherProvider');
  return ctx;
}
