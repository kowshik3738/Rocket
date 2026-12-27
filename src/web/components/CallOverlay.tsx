import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Bluetooth,
  Check,
  ChevronDown,
  Ear,
  Headphones,
  Mic,
  MicOff,
  Phone,
  PhoneOff,
  SwitchCamera,
  Video,
  VideoOff,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { useRocket } from '../store';
import { useTogether } from '../together-client';
import {
  applyWebAudioOutputRoute,
  isNativeCallAudioRoutingSupported,
  type CallAudioRoute,
} from '../call-audio-route';
import { RocketAvatar } from './ui';

// 1x1 transparent GIF prevents Android WebView / Safari from painting a grey "play video" poster
const TRANSPARENT_VIDEO_POSTER =
  'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

const BOOST_GAIN_MAP: Record<'normal' | 'high' | 'max', number> = {
  normal: 1.0,
  high: 3.0,
  max: 5.5,
};

const BOOST_LABEL_MAP: Record<'normal' | 'high' | 'max', string> = {
  normal: 'Mic Normal',
  high: 'Boost High',
  max: 'Boost Max',
};

function formatDuration(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function CallOverlay({ inChatsTab = false }: { inChatsTab?: boolean }) {
  const { currentUser } = useRocket();
  const {
    activeCall,
    localCallStream,
    remoteCallStream,
    isCallMicMuted,
    isCallCameraOff,
    isRemoteCameraOff,
    callAudioBoost,
    cycleCallAudioBoost,
    callFacingMode,
    isCallMinimized,
    isIncomingSilenced,
    isIncomingCallExpanded,
    callAudioRoute,
    availableCallAudioRoutes,
    bluetoothAudioName,
    selectCallAudioRoute,
    expandIncomingCall,
    collapseIncomingCall,
    minimizeCall,
    expandCall,
    acceptCall,
    declineCall,
    endCall,
    silenceIncomingCall,
    toggleCallMic,
    toggleCallCamera,
    switchCallCamera,
  } = useTogether();

  const localVideoRef = useRef<HTMLVideoElement>(null);
  const remoteVideoRef = useRef<HTMLVideoElement>(null);
  const remoteAudioRef = useRef<HTMLAudioElement>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const gainNodeRef = useRef<GainNode | null>(null);
  const boostActiveRef = useRef(false);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [audioMenuOpen, setAudioMenuOpen] = useState(false);
  const [isLocalMainView, setIsLocalMainView] = useState(false);
  const [inNativePip, setInNativePip] = useState(false);
  const [switchingCamera, setSwitchingCamera] = useState(false);
  const [remoteVideoReady, setRemoteVideoReady] = useState(false);
  const [localVideoReady, setLocalVideoReady] = useState(false);

  const checkVideoReady = useCallback(
    (el: HTMLVideoElement | null, setter: React.Dispatch<React.SetStateAction<boolean>>) => {
      if (el && el.videoWidth > 0 && el.videoHeight > 0) {
        setter(true);
      }
    },
    [],
  );

  // Draggable mini floating video position (right/top offsets from viewport edge)
  const [miniPos, setMiniPos] = useState<{ x: number; y: number }>(() => ({
    x: typeof window !== 'undefined' ? Math.max(12, window.innerWidth - 124) : 240,
    y: 78,
  }));
  const miniDragRef = useRef<{
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    moved: boolean;
  } | null>(null);

  useEffect(() => {
    const onPipChange = (e: Event) => {
      const detail = (e as CustomEvent<{ inPip?: boolean }>).detail;
      setInNativePip(Boolean(detail?.inPip));
    };
    window.addEventListener('rocket-pip-mode', onPipChange);
    return () => window.removeEventListener('rocket-pip-mode', onPipChange);
  }, []);

  useEffect(() => {
    if (!activeCall) {
      setIsLocalMainView(false);
      setAudioMenuOpen(false);
      setRemoteVideoReady(false);
      setLocalVideoReady(false);
    }
  }, [activeCall]);

  useEffect(() => {
    setLocalVideoReady(false);
    if (localVideoRef.current) {
      localVideoRef.current.srcObject = isCallCameraOff ? null : localCallStream;
      if (localCallStream && !isCallCameraOff) {
        void localVideoRef.current.play().catch(() => undefined);
        checkVideoReady(localVideoRef.current, setLocalVideoReady);
      }
    }
  }, [
    localCallStream,
    isCallCameraOff,
    activeCall?.status,
    isLocalMainView,
    isCallMinimized,
    inNativePip,
    checkVideoReady,
  ]);

  useEffect(() => {
    setRemoteVideoReady(false);
    if (remoteVideoRef.current) {
      remoteVideoRef.current.srcObject = isRemoteCameraOff ? null : remoteCallStream;
      if (remoteCallStream && !isRemoteCameraOff) {
        void remoteVideoRef.current.play().catch(() => undefined);
        checkVideoReady(remoteVideoRef.current, setRemoteVideoReady);
      }
    }
    if (remoteAudioRef.current) {
      remoteAudioRef.current.srcObject = remoteCallStream;
      remoteAudioRef.current.muted = boostActiveRef.current;
      if (remoteCallStream) {
        void remoteAudioRef.current.play().catch(() => undefined);
      }
    }
  }, [
    remoteCallStream,
    isRemoteCameraOff,
    activeCall?.status,
    isLocalMainView,
    isCallMinimized,
    inNativePip,
    checkVideoReady,
  ]);

  // Web Audio API receiving-audio amplifier: high-pass filter + dynamics compressor + gain boost
  // lifts quiet/distant surrounding sounds while protecting ears from sudden loud spikes.
  useEffect(() => {
    const tearDown = () => {
      boostActiveRef.current = false;
      gainNodeRef.current = null;
      if (remoteAudioRef.current) {
        remoteAudioRef.current.muted = false;
      }
      if (audioCtxRef.current) {
        const ctx = audioCtxRef.current;
        audioCtxRef.current = null;
        void ctx.close().catch(() => undefined);
      }
    };

    if (
      !activeCall ||
      activeCall.status === 'incoming' ||
      !remoteCallStream ||
      remoteCallStream.getAudioTracks().length === 0 ||
      callAudioBoost === 'normal'
    ) {
      tearDown();
      return;
    }

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) {
      tearDown();
      return;
    }

    let cancelled = false;
    try {
      const ctx = new AudioCtx();
      audioCtxRef.current = ctx;
      const source = ctx.createMediaStreamSource(remoteCallStream);

      const highpass = ctx.createBiquadFilter();
      highpass.type = 'highpass';
      highpass.frequency.value = 85;
      highpass.Q.value = 0.7;

      const compressor = ctx.createDynamicsCompressor();
      compressor.threshold.value = -26;
      compressor.knee.value = 20;
      compressor.ratio.value = 8;
      compressor.attack.value = 0.003;
      compressor.release.value = 0.22;

      const gain = ctx.createGain();
      gain.gain.value = BOOST_GAIN_MAP[callAudioBoost];
      gainNodeRef.current = gain;

      source.connect(highpass);
      highpass.connect(compressor);
      compressor.connect(gain);
      gain.connect(ctx.destination);

      const syncMute = () => {
        if (cancelled || audioCtxRef.current !== ctx) return;
        const running = ctx.state === 'running';
        boostActiveRef.current = running;
        if (remoteAudioRef.current) {
          remoteAudioRef.current.muted = running;
        }
      };
      ctx.onstatechange = syncMute;
      syncMute();
      void ctx.resume().then(syncMute).catch(() => {
        if (!cancelled && remoteAudioRef.current) {
          boostActiveRef.current = false;
          remoteAudioRef.current.muted = false;
        }
      });
    } catch {
      tearDown();
    }

    return () => {
      cancelled = true;
      tearDown();
    };
  }, [activeCall?.callId, activeCall?.status, remoteCallStream, callAudioBoost]);

  useEffect(() => {
    if (gainNodeRef.current && audioCtxRef.current) {
      try {
        gainNodeRef.current.gain.setTargetAtTime(
          BOOST_GAIN_MAP[callAudioBoost],
          audioCtxRef.current.currentTime,
          0.04,
        );
      } catch {
        gainNodeRef.current.gain.value = BOOST_GAIN_MAP[callAudioBoost];
      }
    }
  }, [callAudioBoost]);

  useEffect(() => {
    if (!activeCall || activeCall.status !== 'connected' || !activeCall.connectedAt) {
      setElapsedMs(0);
      return;
    }
    const base = activeCall.connectedAt;
    const tick = () => setElapsedMs(Date.now() - base);
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [activeCall]);

  useEffect(() => {
    if (!activeCall || isNativeCallAudioRoutingSupported()) return;
    void applyWebAudioOutputRoute(remoteAudioRef.current, callAudioRoute);
  }, [activeCall, callAudioRoute, remoteCallStream]);

  useEffect(() => {
    if (!activeCall || activeCall.status === 'incoming') {
      setAudioMenuOpen(false);
    }
  }, [activeCall]);

  if (!activeCall) return null;

  const isVideo = activeCall.kind === 'video';
  const hasRemoteVideoTrack =
    isVideo &&
    !isRemoteCameraOff &&
    Boolean(remoteCallStream?.getVideoTracks().some((t) => t.readyState === 'live' && t.enabled));
  const showRemoteVideo = hasRemoteVideoTrack && remoteVideoReady;
  const hasLocalVideoTrack =
    isVideo && !isCallCameraOff && Boolean(localCallStream?.getVideoTracks().some((t) => t.readyState === 'live' && t.enabled));
  const showLocalVideo = hasLocalVideoTrack && localVideoReady;
  const shouldMirrorLocal = callFacingMode === 'user';
  const myDisplayName = currentUser.displayName || 'You';

  const statusLabel =
    activeCall.status === 'outgoing'
      ? activeCall.delivery === 'ringing'
        ? 'Ringing...'
        : activeCall.delivery === 'notifying'
          ? 'Calling... Alert sent'
          : activeCall.delivery === 'waiting'
            ? 'Calling... Waiting for answer'
            : 'Calling...'
      : activeCall.status === 'connecting'
        ? 'Connecting...'
        : formatDuration(elapsedMs);

  // ==================== INCOMING CALL (IN-CHAT FIRST -> FULL SCREEN ON TAP) ====================
  if (activeCall.status === 'incoming') {
    if (!isIncomingCallExpanded) {
      if (inChatsTab) return null;
      return (
        <div
          className="fixed left-1/2 -translate-x-1/2 z-[65] w-[92%] max-w-[480px] rounded-2xl border p-3 shadow-2xl flex items-center justify-between gap-3 bg-[#0E1525] border-[#10B981]/60"
          style={{ top: 'calc(0.75rem + env(safe-area-inset-top, 0px))' }}
        >
          <button
            type="button"
            onClick={expandIncomingCall}
            className="flex-1 min-w-0 flex items-center gap-3 text-left cursor-pointer"
          >
            <div className="relative shrink-0">
              {!isIncomingSilenced ? (
                <span className="absolute inset-0 -m-1 rounded-full border-2 border-[#10B981] animate-ping" />
              ) : null}
              <RocketAvatar
                uid={activeCall.peerUid}
                name={activeCall.peerName}
                photoUrl={activeCall.peerPhotoUrl}
                size={42}
              />
            </div>
            <div className="min-w-0">
              <div className="text-xs font-extrabold text-[#10B981] flex items-center gap-1">
                {isVideo ? <Video size={12} /> : <Phone size={12} />}
                Incoming {isVideo ? 'video' : 'voice'} call
              </div>
              <div className="text-sm font-bold text-white truncate">{activeCall.peerName}</div>
              <div className="text-[11px] text-slate-400 truncate">Tap to open full screen</div>
            </div>
          </button>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={declineCall}
              className="w-10 h-10 rounded-full bg-red-500 text-white flex items-center justify-center cursor-pointer active:scale-95"
              aria-label="Decline call"
            >
              <PhoneOff size={17} />
            </button>
            <button
              type="button"
              onClick={expandIncomingCall}
              className="w-10 h-10 rounded-full bg-[#10B981] text-white flex items-center justify-center cursor-pointer active:scale-95"
              aria-label="Open incoming call"
            >
              {isVideo ? <Video size={17} /> : <Phone size={17} />}
            </button>
          </div>
        </div>
      );
    }

    return (
      <div className="fixed inset-0 z-[75] bg-gradient-to-b from-[#0C1222] via-[#080B14] to-[#05070D] flex flex-col justify-between overflow-hidden">
        <div
          className="px-6 text-center space-y-2 relative"
          style={{ paddingTop: 'calc(3rem + env(safe-area-inset-top, 0px))' }}
        >
          <button
            type="button"
            onClick={collapseIncomingCall}
            className="absolute left-4 text-xs font-bold text-slate-300 px-3 py-1.5 rounded-full bg-white/10 border border-white/15 cursor-pointer"
            style={{ top: 'calc(1rem + env(safe-area-inset-top, 0px))' }}
          >
            Back to chat
          </button>
          <div className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-widest text-[#10B981]">
            {isVideo ? <Video size={14} /> : <Phone size={14} />}
            Incoming {isVideo ? 'Video' : 'Voice'} Call
          </div>
          <h2 className="text-3xl font-extrabold text-white truncate">
            {activeCall.peerName}
          </h2>
          <p className="text-xs font-medium text-slate-400">
            {isIncomingSilenced
              ? 'Ringer silenced — tap Answer or Decline'
              : 'Ringing... Press volume key to silence'}
          </p>
        </div>

        <div className="flex-1 flex flex-col items-center justify-center">
          <div className="relative">
            {!isIncomingSilenced ? (
              <>
                <span className="absolute inset-0 -m-6 rounded-full border-2 border-[#10B981]/35 animate-ping" />
                <span className="absolute inset-0 -m-3 rounded-full border-2 border-[#10B981]/60 animate-pulse" />
              </>
            ) : null}
            <RocketAvatar
              uid={activeCall.peerUid}
              name={activeCall.peerName}
              photoUrl={activeCall.peerPhotoUrl}
              size={132}
            />
          </div>
        </div>

        <div
          className="px-8 flex items-center justify-center gap-8"
          style={{ paddingBottom: 'calc(3rem + env(safe-area-inset-bottom, 0px))' }}
        >
          <div className="flex flex-col items-center gap-2">
            <button
              type="button"
              onClick={declineCall}
              className="w-16 h-16 rounded-full bg-red-500 text-white flex items-center justify-center shadow-xl shadow-red-500/30 cursor-pointer active:scale-95"
              aria-label="Decline call"
            >
              <PhoneOff size={24} />
            </button>
            <span className="text-xs font-semibold text-slate-300">Decline</span>
          </div>

          <div className="flex flex-col items-center gap-2">
            <button
              type="button"
              onClick={silenceIncomingCall}
              disabled={isIncomingSilenced}
              className={`w-13 h-13 rounded-full flex items-center justify-center border cursor-pointer transition-colors ${
                isIncomingSilenced
                  ? 'bg-white/20 text-white border-white/40'
                  : 'bg-white/10 text-slate-200 border-white/20'
              }`}
              aria-label="Silence ringtone"
            >
              <VolumeX size={20} />
            </button>
            <span className="text-[11px] font-semibold text-slate-400">
              {isIncomingSilenced ? 'Silenced' : 'Silence'}
            </span>
          </div>

          <div className="flex flex-col items-center gap-2">
            <button
              type="button"
              onClick={() => void acceptCall()}
              className="w-16 h-16 rounded-full bg-[#10B981] text-white flex items-center justify-center shadow-xl shadow-[#10B981]/35 cursor-pointer active:scale-95"
              aria-label="Answer call"
            >
              {isVideo ? <Video size={24} /> : <Phone size={24} />}
            </button>
            <span className="text-xs font-semibold text-[#10B981]">Answer</span>
          </div>
        </div>
      </div>
    );
  }

  // ==================== NATIVE ANDROID FLOATING PiP WINDOW ====================
  if (inNativePip) {
    return (
      <div className="fixed inset-0 z-[90] bg-[#080B14] flex flex-col items-center justify-center overflow-hidden">
        <audio ref={remoteAudioRef} autoPlay playsInline className="hidden" />
        {hasRemoteVideoTrack ? (
          <video
            ref={remoteVideoRef}
            autoPlay
            playsInline
            muted
            controls={false}
            disablePictureInPicture
            disableRemotePlayback
            poster={TRANSPARENT_VIDEO_POSTER}
            onLoadedData={() => checkVideoReady(remoteVideoRef.current, setRemoteVideoReady)}
            onPlaying={() => checkVideoReady(remoteVideoRef.current, setRemoteVideoReady)}
            onResize={() => checkVideoReady(remoteVideoRef.current, setRemoteVideoReady)}
            className={`rk-call-video absolute inset-0 w-full h-full object-cover transition-opacity duration-200 ${
              showRemoteVideo ? 'opacity-100' : 'opacity-0'
            }`}
          />
        ) : null}
        {!showRemoteVideo ? (
          <div className="relative z-10 flex flex-col items-center justify-center gap-2 p-2 text-center">
            <RocketAvatar
              uid={activeCall.peerUid}
              name={activeCall.peerName}
              photoUrl={activeCall.peerPhotoUrl}
              size={52}
            />
            <div className="text-[11px] font-bold text-white truncate max-w-full px-1">
              {activeCall.peerName}
            </div>
            <div className="text-[10px] font-mono font-semibold text-[#10B981]">
              {statusLabel}
            </div>
          </div>
        ) : null}
        <div className="absolute bottom-1.5 inset-x-2 z-20 flex items-center justify-between text-[10px] font-mono font-bold text-white/90 drop-shadow">
          <span className="truncate">{activeCall.peerName}</span>
          <span className="text-[#34D399] shrink-0">{statusLabel}</span>
        </div>
      </div>
    );
  }

  // ==================== IN-APP MINIMIZED CALL (TOP GREEN BAR + DRAGGABLE VIDEO CARD) ====================
  if (isCallMinimized) {
    return (
      <>
        <audio ref={remoteAudioRef} autoPlay playsInline className="hidden" />

        {/* Slim top green active-call bar (tap anywhere to return to call) */}
        <div
          className="fixed inset-x-0 top-0 z-[68] flex justify-center"
          style={{ paddingTop: 'env(safe-area-inset-top, 0px)' }}
        >
          <div className="w-full max-w-[540px] bg-[#059669] text-white px-3.5 py-2 flex items-center justify-between gap-2 shadow-lg">
            <button
              type="button"
              onClick={expandCall}
              className="flex-1 min-w-0 flex items-center gap-2 text-left cursor-pointer"
            >
              <span className="w-2 h-2 rounded-full bg-white animate-pulse shrink-0" />
              <span className="text-xs font-extrabold truncate">
                {isVideo ? 'Video call' : 'Voice call'} · {activeCall.peerName}
              </span>
              <span className="text-[11px] font-mono text-white/90 shrink-0">
                {statusLabel}
              </span>
              <span className="hidden sm:inline text-[11px] text-white/80 shrink-0">
                · Tap to return
              </span>
            </button>
            <button
              type="button"
              onClick={endCall}
              className="w-7 h-7 rounded-full bg-red-500 text-white flex items-center justify-center shrink-0 cursor-pointer active:scale-95"
              aria-label="End call"
            >
              <PhoneOff size={13} />
            </button>
          </div>
        </div>

        {/* Draggable mini floating video preview card */}
        {isVideo ? (
          <div
            onPointerDown={(e) => {
              miniDragRef.current = {
                startX: e.clientX,
                startY: e.clientY,
                origX: miniPos.x,
                origY: miniPos.y,
                moved: false,
              };
              e.currentTarget.setPointerCapture?.(e.pointerId);
            }}
            onPointerMove={(e) => {
              const st = miniDragRef.current;
              if (!st) return;
              const dx = e.clientX - st.startX;
              const dy = e.clientY - st.startY;
              if (Math.abs(dx) > 4 || Math.abs(dy) > 4) st.moved = true;
              const maxX = Math.max(8, window.innerWidth - 116);
              const maxY = Math.max(60, window.innerHeight - 168);
              setMiniPos({
                x: Math.max(8, Math.min(maxX, st.origX + dx)),
                y: Math.max(52, Math.min(maxY, st.origY + dy)),
              });
            }}
            onPointerUp={() => {
              const st = miniDragRef.current;
              miniDragRef.current = null;
              if (st && !st.moved) {
                expandCall();
              }
            }}
            onPointerCancel={() => {
              miniDragRef.current = null;
            }}
            className="fixed z-[67] w-[108px] h-[156px] rounded-2xl overflow-hidden border-2 border-white/30 bg-[#0E1422] shadow-2xl touch-none cursor-pointer"
            style={{ left: `${miniPos.x}px`, top: `${miniPos.y}px` }}
          >
            {hasRemoteVideoTrack ? (
              <video
                ref={remoteVideoRef}
                autoPlay
                playsInline
                muted
                controls={false}
                disablePictureInPicture
                disableRemotePlayback
                poster={TRANSPARENT_VIDEO_POSTER}
                onLoadedData={() => checkVideoReady(remoteVideoRef.current, setRemoteVideoReady)}
                onPlaying={() => checkVideoReady(remoteVideoRef.current, setRemoteVideoReady)}
                onResize={() => checkVideoReady(remoteVideoRef.current, setRemoteVideoReady)}
                className={`rk-call-video absolute inset-0 w-full h-full object-cover transition-opacity duration-200 ${
                  showRemoteVideo ? 'opacity-100' : 'opacity-0'
                }`}
              />
            ) : hasLocalVideoTrack ? (
              <video
                ref={localVideoRef}
                autoPlay
                playsInline
                muted
                controls={false}
                disablePictureInPicture
                disableRemotePlayback
                poster={TRANSPARENT_VIDEO_POSTER}
                onLoadedData={() => checkVideoReady(localVideoRef.current, setLocalVideoReady)}
                onPlaying={() => checkVideoReady(localVideoRef.current, setLocalVideoReady)}
                onResize={() => checkVideoReady(localVideoRef.current, setLocalVideoReady)}
                className={`rk-call-video absolute inset-0 w-full h-full object-cover transition-opacity duration-200 ${
                  shouldMirrorLocal ? 'scale-x-[-1]' : ''
                } ${showLocalVideo ? 'opacity-100' : 'opacity-0'}`}
              />
            ) : null}
            {!showRemoteVideo && !showLocalVideo ? (
              <div className="relative z-10 w-full h-full flex flex-col items-center justify-center gap-1.5 p-2 bg-gradient-to-b from-[#131C31] to-[#0B101D]">
                <RocketAvatar
                  uid={activeCall.peerUid}
                  name={activeCall.peerName}
                  photoUrl={activeCall.peerPhotoUrl}
                  size={46}
                />
                <span className="text-[10px] font-bold text-white/90 truncate max-w-full">
                  {activeCall.peerName}
                </span>
              </div>
            ) : null}
            <div className="absolute bottom-1 inset-x-1.5 z-20 flex items-center justify-between text-[9px] font-bold text-white bg-black/45 backdrop-blur-xs rounded-full px-1.5 py-0.5">
              <span className="truncate">{statusLabel}</span>
            </div>
          </div>
        ) : null}
      </>
    );
  }

  // ==================== FULL-SCREEN OUTGOING / ACTIVE CALL ====================
  const showLocalAsMain = isVideo && isLocalMainView;

  return (
    <div className="fixed inset-0 z-[70] bg-[#080B14] flex flex-col justify-between">
      {/* Always-mounted remote audio element so audio plays reliably on all browsers */}
      <audio ref={remoteAudioRef} autoPlay playsInline className="hidden" />

      {/* Main full-screen video (swaps between remote and local when user taps the PiP preview) */}
      {isVideo ? (
        showLocalAsMain ? (
          <video
            ref={localVideoRef}
            autoPlay
            playsInline
            muted
            controls={false}
            disablePictureInPicture
            disableRemotePlayback
            poster={TRANSPARENT_VIDEO_POSTER}
            onLoadedData={() => checkVideoReady(localVideoRef.current, setLocalVideoReady)}
            onPlaying={() => checkVideoReady(localVideoRef.current, setLocalVideoReady)}
            onResize={() => checkVideoReady(localVideoRef.current, setLocalVideoReady)}
            className={`rk-call-video absolute inset-0 w-full h-full object-cover transition-opacity duration-200 ${
              shouldMirrorLocal ? 'scale-x-[-1]' : ''
            } ${showLocalVideo ? 'opacity-100' : 'opacity-0'}`}
          />
        ) : (
          <video
            ref={remoteVideoRef}
            autoPlay
            playsInline
            muted
            controls={false}
            disablePictureInPicture
            disableRemotePlayback
            poster={TRANSPARENT_VIDEO_POSTER}
            onLoadedData={() => checkVideoReady(remoteVideoRef.current, setRemoteVideoReady)}
            onPlaying={() => checkVideoReady(remoteVideoRef.current, setRemoteVideoReady)}
            onResize={() => checkVideoReady(remoteVideoRef.current, setRemoteVideoReady)}
            className={`rk-call-video absolute inset-0 w-full h-full object-cover transition-opacity duration-200 ${
              showRemoteVideo ? 'opacity-100' : 'opacity-0'
            }`}
          />
        )
      ) : null}

      {/* WhatsApp-style backdrop gradient whenever camera is off or waiting for video frames */}
      {!((showLocalAsMain && showLocalVideo) || (!showLocalAsMain && showRemoteVideo)) ? (
        <div
          className="absolute inset-0 pointer-events-none"
          style={{
            background:
              'radial-gradient(circle at 50% 42%, rgba(112, 82, 255, 0.22) 0%, rgba(12, 18, 34, 0.96) 58%, #060912 100%)',
          }}
        />
      ) : null}

      {/* Top Info Overlay + Minimize & Flip Camera buttons */}
      <div
        className="relative z-10 px-4 flex items-start justify-between gap-2 bg-gradient-to-b from-black/70 via-black/30 to-transparent pb-6"
        style={{ paddingTop: 'calc(1.25rem + env(safe-area-inset-top, 0px))' }}
      >
        <button
          type="button"
          onClick={minimizeCall}
          className="w-10 h-10 rounded-full bg-white/15 text-white border border-white/20 flex items-center justify-center shrink-0 cursor-pointer active:scale-95"
          aria-label="Minimize call"
          title="Minimize call to browse chats"
        >
          <ChevronDown size={22} />
        </button>

        <div className="flex-1 min-w-0 text-center space-y-1 pt-0.5">
          <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-widest text-white/75">
            {isVideo ? <Video size={13} /> : <Phone size={13} />}
            {isVideo ? 'Video Call' : 'Voice Call'}
          </div>
          <h2 className="text-xl font-extrabold text-white truncate">
            {showLocalAsMain ? 'You' : activeCall.peerName}
          </h2>
          <div className="flex items-center justify-center gap-2">
            <p className="text-xs font-mono font-semibold text-[#10B981]">
              {statusLabel}
            </p>
            <button
              type="button"
              onClick={() => {
                if (audioCtxRef.current?.state === 'suspended') {
                  void audioCtxRef.current.resume().catch(() => undefined);
                }
                cycleCallAudioBoost();
              }}
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold border cursor-pointer transition-colors ${
                callAudioBoost === 'max'
                  ? 'bg-emerald-500/25 border-emerald-400/60 text-emerald-200'
                  : callAudioBoost === 'high'
                    ? 'bg-sky-500/25 border-sky-400/50 text-sky-200'
                    : 'bg-white/10 border-white/20 text-slate-300'
              }`}
              title="Tap to change audio sensitivity (Normal / High / Max)"
            >
              <Ear size={11} />
              {BOOST_LABEL_MAP[callAudioBoost]}
            </button>
          </div>
        </div>

        {isVideo ? (
          <button
            type="button"
            disabled={switchingCamera}
            onClick={() => {
              setSwitchingCamera(true);
              void switchCallCamera().finally(() => setSwitchingCamera(false));
            }}
            className="w-10 h-10 rounded-full bg-white/15 text-white border border-white/20 flex items-center justify-center shrink-0 cursor-pointer active:scale-95 disabled:opacity-50"
            aria-label="Flip camera"
            title="Switch front / back camera"
          >
            <SwitchCamera size={19} />
          </button>
        ) : (
          <div className="w-10 h-10 shrink-0" />
        )}
      </div>

      {/* Center Profile Photo (voice calls, camera off, or while connecting before first frame arrives) */}
      {(!showLocalAsMain && !showRemoteVideo) || (showLocalAsMain && !showLocalVideo) ? (
        <div className="relative z-10 flex-1 flex flex-col items-center justify-center gap-4 px-6">
          <div className="relative">
            {activeCall.status !== 'connected' ? (
              <span className="absolute inset-0 -m-4 rounded-full border-2 border-[#7052FF]/50 animate-ping" />
            ) : null}
            <div className="rounded-full ring-4 ring-white/15 shadow-2xl">
              <RocketAvatar
                uid={showLocalAsMain ? currentUser.uid : activeCall.peerUid}
                name={showLocalAsMain ? myDisplayName : activeCall.peerName}
                photoUrl={showLocalAsMain ? currentUser.photoUrl : activeCall.peerPhotoUrl}
                size={138}
              />
            </div>
          </div>
          {isVideo && activeCall.status === 'connected' ? (
            <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/10 border border-white/15 text-[11px] font-semibold text-white/85">
              <VideoOff size={13} />
              {showLocalAsMain
                ? 'Your camera is off'
                : isRemoteCameraOff
                  ? `${activeCall.peerName.split(' ')[0]}'s camera is off`
                  : 'Connecting video...'}
            </div>
          ) : null}
        </div>
      ) : (
        <div className="flex-1" />
      )}

      {/* Tappable Corner PiP Preview — tap to swap own video and remote video (WhatsApp-style) */}
      {isVideo && (showLocalAsMain ? remoteCallStream : localCallStream) ? (
        <button
          type="button"
          onClick={() => setIsLocalMainView((v) => !v)}
          className="fixed bottom-28 right-4 z-20 w-28 h-40 rounded-2xl overflow-hidden border-2 border-white/30 bg-[#121826] shadow-2xl cursor-pointer active:scale-95 transition-transform"
          aria-label="Swap video view"
          title="Tap to swap main video"
        >
          {showLocalAsMain ? (
            <>
              {hasRemoteVideoTrack ? (
                <video
                  ref={remoteVideoRef}
                  autoPlay
                  playsInline
                  muted
                  controls={false}
                  disablePictureInPicture
                  disableRemotePlayback
                  poster={TRANSPARENT_VIDEO_POSTER}
                  onLoadedData={() => checkVideoReady(remoteVideoRef.current, setRemoteVideoReady)}
                  onPlaying={() => checkVideoReady(remoteVideoRef.current, setRemoteVideoReady)}
                  onResize={() => checkVideoReady(remoteVideoRef.current, setRemoteVideoReady)}
                  className={`rk-call-video absolute inset-0 w-full h-full object-cover transition-opacity duration-200 ${
                    showRemoteVideo ? 'opacity-100' : 'opacity-0'
                  }`}
                />
              ) : null}
              {!showRemoteVideo ? (
                <div className="relative z-10 w-full h-full flex flex-col items-center justify-center gap-1.5 p-2 bg-gradient-to-b from-[#172038] to-[#0D1322]">
                  <RocketAvatar
                    uid={activeCall.peerUid}
                    name={activeCall.peerName}
                    photoUrl={activeCall.peerPhotoUrl}
                    size={52}
                  />
                  {isRemoteCameraOff ? (
                    <VideoOff size={12} className="text-white/70" />
                  ) : null}
                </div>
              ) : null}
            </>
          ) : (
            <>
              {hasLocalVideoTrack ? (
                <video
                  ref={localVideoRef}
                  autoPlay
                  playsInline
                  muted
                  controls={false}
                  disablePictureInPicture
                  disableRemotePlayback
                  poster={TRANSPARENT_VIDEO_POSTER}
                  onLoadedData={() => checkVideoReady(localVideoRef.current, setLocalVideoReady)}
                  onPlaying={() => checkVideoReady(localVideoRef.current, setLocalVideoReady)}
                  onResize={() => checkVideoReady(localVideoRef.current, setLocalVideoReady)}
                  className={`rk-call-video absolute inset-0 w-full h-full object-cover transition-opacity duration-200 ${
                    shouldMirrorLocal ? 'scale-x-[-1]' : ''
                  } ${showLocalVideo ? 'opacity-100' : 'opacity-0'}`}
                />
              ) : null}
              {!showLocalVideo ? (
                <div className="relative z-10 w-full h-full flex flex-col items-center justify-center gap-1.5 p-2 bg-gradient-to-b from-[#172038] to-[#0D1322]">
                  <RocketAvatar
                    uid={currentUser.uid}
                    name={myDisplayName}
                    photoUrl={currentUser.photoUrl}
                    size={52}
                  />
                  {isCallCameraOff ? (
                    <VideoOff size={12} className="text-white/70" />
                  ) : null}
                </div>
              ) : null}
            </>
          )}
          <span className="absolute bottom-1.5 left-1/2 -translate-x-1/2 z-20 px-2 py-0.5 rounded-full bg-black/55 text-[9px] font-bold text-white/90 whitespace-nowrap">
            {showLocalAsMain ? activeCall.peerName.split(' ')[0] : 'You'}
          </span>
        </button>
      ) : null}

      {/* Audio Output Picker (when Bluetooth or Wired headset is available) */}
      {audioMenuOpen ? (
        <div
          className="fixed left-1/2 -translate-x-1/2 z-30 w-[86%] max-w-[320px] rounded-2xl border border-white/15 bg-[#111827]/95 backdrop-blur-md p-2 shadow-2xl space-y-1"
          style={{ bottom: 'calc(7.5rem + env(safe-area-inset-bottom, 0px))' }}
        >
          <div className="px-3 py-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-400">
            Audio Output
          </div>
          {availableCallAudioRoutes.map((route) => {
            const selected = callAudioRoute === route;
            const meta: Record<CallAudioRoute, { label: string; icon: React.ReactNode }> = {
              bluetooth: {
                label: bluetoothAudioName || 'Bluetooth',
                icon: <Bluetooth size={17} />,
              },
              wired: {
                label: 'Headphones',
                icon: <Headphones size={17} />,
              },
              speaker: {
                label: 'Speaker',
                icon: <Volume2 size={17} />,
              },
              earpiece: {
                label: 'Phone (Earpiece)',
                icon: <Phone size={17} />,
              },
            };
            const item = meta[route];
            return (
              <button
                key={route}
                type="button"
                onClick={() => {
                  selectCallAudioRoute(route);
                  setAudioMenuOpen(false);
                }}
                className={`w-full flex items-center justify-between gap-3 px-3 py-2.5 rounded-xl text-sm font-semibold cursor-pointer transition-colors ${
                  selected ? 'bg-white/15 text-white' : 'text-slate-200 hover:bg-white/5'
                }`}
              >
                <span className="flex items-center gap-2.5 min-w-0">
                  {item.icon}
                  <span className="truncate">{item.label}</span>
                </span>
                {selected ? <Check size={16} className="text-[#10B981] shrink-0" /> : null}
              </button>
            );
          })}
        </div>
      ) : null}

      {/* Bottom Controls */}
      <div
        className="relative z-10 pt-8 px-5 flex items-center justify-center gap-3.5 bg-gradient-to-t from-black/80 via-black/40 to-transparent"
        style={{ paddingBottom: 'calc(2.5rem + env(safe-area-inset-bottom, 0px))' }}
      >
        <button
          type="button"
          onClick={() => {
            const hasExternal =
              availableCallAudioRoutes.includes('bluetooth') ||
              availableCallAudioRoutes.includes('wired');
            if (hasExternal) {
              setAudioMenuOpen((v) => !v);
            } else {
              selectCallAudioRoute(callAudioRoute === 'speaker' ? 'earpiece' : 'speaker');
            }
          }}
          className={`w-13 h-13 rounded-full flex items-center justify-center cursor-pointer transition-colors ${
            callAudioRoute === 'speaker' || callAudioRoute === 'bluetooth' || callAudioRoute === 'wired'
              ? 'bg-white text-slate-900'
              : 'bg-white/15 text-white border border-white/20'
          }`}
          aria-label={
            callAudioRoute === 'bluetooth'
              ? 'Audio output: Bluetooth'
              : callAudioRoute === 'wired'
                ? 'Audio output: Headphones'
                : callAudioRoute === 'speaker'
                  ? 'Turn speaker off'
                  : 'Turn speaker on'
          }
          title={
            callAudioRoute === 'bluetooth'
              ? bluetoothAudioName || 'Bluetooth'
              : callAudioRoute === 'wired'
                ? 'Headphones'
                : callAudioRoute === 'speaker'
                  ? 'Speaker on'
                  : 'Earpiece'
          }
        >
          {callAudioRoute === 'bluetooth' ? (
            <Bluetooth size={21} />
          ) : callAudioRoute === 'wired' ? (
            <Headphones size={21} />
          ) : (
            <Volume2 size={21} />
          )}
        </button>

        <button
          type="button"
          onClick={toggleCallMic}
          className={`w-13 h-13 rounded-full flex items-center justify-center cursor-pointer transition-colors ${
            isCallMicMuted ? 'bg-white text-slate-900' : 'bg-white/15 text-white border border-white/20'
          }`}
          aria-label={isCallMicMuted ? 'Unmute microphone' : 'Mute microphone'}
        >
          {isCallMicMuted ? <MicOff size={21} /> : <Mic size={21} />}
        </button>

        {isVideo ? (
          <button
            type="button"
            onClick={toggleCallCamera}
            className={`w-13 h-13 rounded-full flex items-center justify-center cursor-pointer transition-colors ${
              isCallCameraOff ? 'bg-white text-slate-900' : 'bg-white/15 text-white border border-white/20'
            }`}
            aria-label={isCallCameraOff ? 'Turn camera on' : 'Turn camera off'}
          >
            {isCallCameraOff ? <VideoOff size={21} /> : <Video size={21} />}
          </button>
        ) : null}

        <button
          type="button"
          onClick={endCall}
          className="w-15 h-15 rounded-full bg-red-500 text-white flex items-center justify-center shadow-xl shadow-red-500/30 cursor-pointer active:scale-95"
          aria-label="End call"
        >
          <PhoneOff size={23} />
        </button>
      </div>
    </div>
  );
}
