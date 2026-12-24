import React, { useEffect, useRef, useState } from 'react';
import {
  Bluetooth,
  Check,
  ChevronDown,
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
import { useTogether } from '../together-client';
import {
  applyWebAudioOutputRoute,
  isNativeCallAudioRoutingSupported,
  type CallAudioRoute,
} from '../call-audio-route';
import { RocketAvatar } from './ui';

function formatDuration(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function CallOverlay({ inChatsTab = false }: { inChatsTab?: boolean }) {
  const {
    activeCall,
    localCallStream,
    remoteCallStream,
    isCallMicMuted,
    isCallCameraOff,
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
  const [elapsedMs, setElapsedMs] = useState(0);
  const [audioMenuOpen, setAudioMenuOpen] = useState(false);
  const [isLocalMainView, setIsLocalMainView] = useState(false);
  const [inNativePip, setInNativePip] = useState(false);
  const [switchingCamera, setSwitchingCamera] = useState(false);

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
    }
  }, [activeCall]);

  useEffect(() => {
    if (localVideoRef.current) {
      localVideoRef.current.srcObject = localCallStream;
      if (localCallStream) {
        void localVideoRef.current.play().catch(() => undefined);
      }
    }
  }, [localCallStream, activeCall?.status, isLocalMainView, isCallMinimized, inNativePip]);

  useEffect(() => {
    if (remoteVideoRef.current) {
      remoteVideoRef.current.srcObject = remoteCallStream;
      if (remoteCallStream) {
        void remoteVideoRef.current.play().catch(() => undefined);
      }
    }
    if (remoteAudioRef.current) {
      remoteAudioRef.current.srcObject = remoteCallStream;
      if (remoteCallStream) {
        void remoteAudioRef.current.play().catch(() => undefined);
      }
    }
  }, [remoteCallStream, activeCall?.status, isLocalMainView, isCallMinimized, inNativePip]);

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
  const hasRemoteVideo =
    isVideo &&
    Boolean(remoteCallStream?.getVideoTracks().some((t) => t.readyState === 'live' && t.enabled));
  const shouldMirrorLocal = callFacingMode === 'user';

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
        {isVideo && hasRemoteVideo ? (
          <video
            ref={remoteVideoRef}
            autoPlay
            playsInline
            muted
            className="w-full h-full object-cover"
          />
        ) : (
          <div className="flex flex-col items-center justify-center gap-2 p-2 text-center">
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
        )}
        <div className="absolute bottom-1.5 inset-x-2 flex items-center justify-between text-[10px] font-mono font-bold text-white/90 drop-shadow">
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
            {hasRemoteVideo ? (
              <video
                ref={remoteVideoRef}
                autoPlay
                playsInline
                muted
                className="w-full h-full object-cover"
              />
            ) : localCallStream && !isCallCameraOff ? (
              <video
                ref={localVideoRef}
                autoPlay
                playsInline
                muted
                className={`w-full h-full object-cover ${shouldMirrorLocal ? 'scale-x-[-1]' : ''}`}
              />
            ) : (
              <div className="w-full h-full flex flex-col items-center justify-center gap-1.5 p-2">
                <RocketAvatar
                  uid={activeCall.peerUid}
                  name={activeCall.peerName}
                  photoUrl={activeCall.peerPhotoUrl}
                  size={44}
                />
                <span className="text-[10px] font-bold text-white/90 truncate max-w-full">
                  {activeCall.peerName}
                </span>
              </div>
            )}
            <div className="absolute bottom-1 inset-x-1.5 flex items-center justify-between text-[9px] font-bold text-white bg-black/45 backdrop-blur-xs rounded-full px-1.5 py-0.5">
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
            className={`absolute inset-0 w-full h-full object-cover transition-opacity ${
              shouldMirrorLocal ? 'scale-x-[-1]' : ''
            } ${isCallCameraOff ? 'opacity-0' : 'opacity-100'}`}
          />
        ) : (
          <video
            ref={remoteVideoRef}
            autoPlay
            playsInline
            muted
            className={`absolute inset-0 w-full h-full object-cover transition-opacity ${
              hasRemoteVideo ? 'opacity-100' : 'opacity-0'
            }`}
          />
        )
      ) : null}

      {/* Top Info Overlay + Minimize & Flip Camera buttons */}
      <div
        className="relative z-10 px-4 flex items-start justify-between gap-2 bg-gradient-to-b from-black/70 via-black/30 to-transparent pb-8"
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

        <div className="flex-1 min-w-0 text-center space-y-0.5 pt-1">
          <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-widest text-white/75">
            {isVideo ? <Video size={13} /> : <Phone size={13} />}
            {isVideo ? 'Video Call' : 'Voice Call'}
          </div>
          <h2 className="text-xl font-extrabold text-white truncate">
            {showLocalAsMain ? 'You' : activeCall.peerName}
          </h2>
          <p className="text-xs font-mono font-semibold text-[#10B981]">
            {statusLabel}
          </p>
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

      {/* Center Avatar (voice calls or while waiting for main video) */}
      {(!showLocalAsMain && !hasRemoteVideo) || (showLocalAsMain && isCallCameraOff) ? (
        <div className="relative z-10 flex-1 flex flex-col items-center justify-center">
          <div className="relative">
            {activeCall.status !== 'connected' ? (
              <span className="absolute inset-0 -m-4 rounded-full border-2 border-[#7052FF]/50 animate-ping" />
            ) : null}
            <RocketAvatar
              uid={activeCall.peerUid}
              name={activeCall.peerName}
              photoUrl={activeCall.peerPhotoUrl}
              size={124}
            />
          </div>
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
            hasRemoteVideo ? (
              <video
                ref={remoteVideoRef}
                autoPlay
                playsInline
                muted
                className="w-full h-full object-cover"
              />
            ) : (
              <div className="w-full h-full flex flex-col items-center justify-center gap-1 p-2">
                <RocketAvatar
                  uid={activeCall.peerUid}
                  name={activeCall.peerName}
                  photoUrl={activeCall.peerPhotoUrl}
                  size={44}
                />
                <span className="text-[10px] font-bold text-white/80 truncate max-w-full">
                  {activeCall.peerName}
                </span>
              </div>
            )
          ) : (
            <>
              <video
                ref={localVideoRef}
                autoPlay
                playsInline
                muted
                className={`w-full h-full object-cover ${
                  shouldMirrorLocal ? 'scale-x-[-1]' : ''
                } ${isCallCameraOff ? 'opacity-0' : 'opacity-100'}`}
              />
              {isCallCameraOff ? (
                <div className="absolute inset-0 flex items-center justify-center text-slate-400">
                  <VideoOff size={22} />
                </div>
              ) : null}
            </>
          )}
          <span className="absolute bottom-1.5 left-1/2 -translate-x-1/2 px-2 py-0.5 rounded-full bg-black/55 text-[9px] font-bold text-white/90 whitespace-nowrap">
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
