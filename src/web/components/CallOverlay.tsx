import React, { useEffect, useRef, useState } from 'react';
import { Mic, MicOff, Phone, PhoneOff, Video, VideoOff } from 'lucide-react';
import { useTogether } from '../together-client';
import { RocketAvatar } from './ui';

function formatDuration(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function CallOverlay() {
  const {
    activeCall,
    localCallStream,
    remoteCallStream,
    isCallMicMuted,
    isCallCameraOff,
    acceptCall,
    declineCall,
    endCall,
    toggleCallMic,
    toggleCallCamera,
  } = useTogether();

  const localVideoRef = useRef<HTMLVideoElement>(null);
  const remoteVideoRef = useRef<HTMLVideoElement>(null);
  const remoteAudioRef = useRef<HTMLAudioElement>(null);
  const [elapsedMs, setElapsedMs] = useState(0);

  useEffect(() => {
    if (localVideoRef.current) {
      localVideoRef.current.srcObject = localCallStream;
    }
  }, [localCallStream, activeCall?.status]);

  useEffect(() => {
    if (remoteVideoRef.current) {
      remoteVideoRef.current.srcObject = remoteCallStream;
    }
    if (remoteAudioRef.current) {
      remoteAudioRef.current.srcObject = remoteCallStream;
      if (remoteCallStream) {
        void remoteAudioRef.current.play().catch(() => undefined);
      }
    }
  }, [remoteCallStream, activeCall?.status]);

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

  if (!activeCall) return null;

  const isVideo = activeCall.kind === 'video';
  const hasRemoteVideo =
    isVideo &&
    Boolean(remoteCallStream?.getVideoTracks().some((t) => t.readyState === 'live' && t.enabled));

  // ==================== INCOMING CALL BANNER ====================
  if (activeCall.status === 'incoming') {
    return (
      <div
        className="fixed left-1/2 -translate-x-1/2 z-[60] w-[92%] max-w-[460px] rounded-2xl border border-[#10B981]/50 bg-[#0F1629] p-4 shadow-2xl flex items-center justify-between gap-3"
        style={{ top: 'calc(0.75rem + env(safe-area-inset-top, 0px))' }}
      >
        <div className="flex items-center gap-3 min-w-0">
          <div className="relative shrink-0">
            <RocketAvatar
              uid={activeCall.peerUid}
              name={activeCall.peerName}
              photoUrl={activeCall.peerPhotoUrl}
              size={44}
            />
            <span className="absolute -bottom-0.5 -right-0.5 w-4 h-4 rounded-full bg-[#10B981] border-2 border-[#0F1629] animate-pulse" />
          </div>
          <div className="min-w-0">
            <div className="text-[11px] font-bold uppercase tracking-wider text-[#10B981]">
              Incoming {isVideo ? 'Video' : 'Voice'} Call
            </div>
            <div className="text-sm font-extrabold text-white truncate">
              {activeCall.peerName}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={declineCall}
            className="w-10 h-10 rounded-full bg-red-500 text-white flex items-center justify-center cursor-pointer active:scale-95"
            aria-label="Decline call"
          >
            <PhoneOff size={18} />
          </button>
          <button
            type="button"
            onClick={() => void acceptCall()}
            className="w-10 h-10 rounded-full bg-[#10B981] text-white flex items-center justify-center cursor-pointer active:scale-95"
            aria-label="Accept call"
          >
            {isVideo ? <Video size={18} /> : <Phone size={18} />}
          </button>
        </div>
      </div>
    );
  }

  // ==================== FULL-SCREEN OUTGOING / ACTIVE CALL ====================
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

  return (
    <div className="fixed inset-0 z-[70] bg-[#080B14] flex flex-col justify-between">
      {/* Always-mounted remote audio element so audio plays reliably on all browsers */}
      <audio ref={remoteAudioRef} autoPlay playsInline className="hidden" />

      {/* Remote Video Background (when in a live video call) */}
      {isVideo ? (
        <video
          ref={remoteVideoRef}
          autoPlay
          playsInline
          muted
          className={`absolute inset-0 w-full h-full object-cover transition-opacity ${
            hasRemoteVideo ? 'opacity-100' : 'opacity-0'
          }`}
        />
      ) : null}

      {/* Top Info Overlay */}
      <div
        className="relative z-10 px-6 text-center space-y-1 bg-gradient-to-b from-black/70 via-black/30 to-transparent pb-8"
        style={{ paddingTop: 'calc(2.5rem + env(safe-area-inset-top, 0px))' }}
      >
        <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-widest text-white/70">
          {isVideo ? <Video size={13} /> : <Phone size={13} />}
          Rocket {isVideo ? 'Video' : 'Voice'} Call
        </div>
        <h2 className="text-2xl font-extrabold text-white truncate">
          {activeCall.peerName}
        </h2>
        <p className="text-sm font-mono font-semibold text-[#10B981]">
          {statusLabel}
        </p>
      </div>

      {/* Center Avatar (voice calls or while waiting for remote video) */}
      {!hasRemoteVideo ? (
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

      {/* Local PiP Camera Preview (mirrored) */}
      {isVideo && localCallStream ? (
        <div className="fixed bottom-28 right-4 z-20 w-28 h-40 rounded-2xl overflow-hidden border-2 border-white/25 bg-[#121826] shadow-2xl">
          <video
            ref={localVideoRef}
            autoPlay
            playsInline
            muted
            className={`w-full h-full object-cover scale-x-[-1] ${
              isCallCameraOff ? 'opacity-0' : 'opacity-100'
            }`}
          />
          {isCallCameraOff ? (
            <div className="absolute inset-0 flex items-center justify-center text-slate-400">
              <VideoOff size={22} />
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Bottom Controls */}
      <div
        className="relative z-10 pt-8 px-6 flex items-center justify-center gap-5 bg-gradient-to-t from-black/80 via-black/40 to-transparent"
        style={{ paddingBottom: 'calc(2.5rem + env(safe-area-inset-bottom, 0px))' }}
      >
        <button
          type="button"
          onClick={toggleCallMic}
          className={`w-14 h-14 rounded-full flex items-center justify-center cursor-pointer transition-colors ${
            isCallMicMuted ? 'bg-white text-slate-900' : 'bg-white/15 text-white border border-white/20'
          }`}
          aria-label={isCallMicMuted ? 'Unmute microphone' : 'Mute microphone'}
        >
          {isCallMicMuted ? <MicOff size={22} /> : <Mic size={22} />}
        </button>

        {isVideo ? (
          <button
            type="button"
            onClick={toggleCallCamera}
            className={`w-14 h-14 rounded-full flex items-center justify-center cursor-pointer transition-colors ${
              isCallCameraOff ? 'bg-white text-slate-900' : 'bg-white/15 text-white border border-white/20'
            }`}
            aria-label={isCallCameraOff ? 'Turn camera on' : 'Turn camera off'}
          >
            {isCallCameraOff ? <VideoOff size={22} /> : <Video size={22} />}
          </button>
        ) : null}

        <button
          type="button"
          onClick={endCall}
          className="w-16 h-16 rounded-full bg-red-500 text-white flex items-center justify-center shadow-xl shadow-red-500/30 cursor-pointer active:scale-95"
          aria-label="End call"
        >
          <PhoneOff size={24} />
        </button>
      </div>
    </div>
  );
}
