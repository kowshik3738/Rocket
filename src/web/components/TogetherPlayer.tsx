import React, { useEffect, useRef, useState } from 'react';
import {
  ExternalLink,
  Maximize,
  MonitorPlay,
  MonitorStop,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  RotateCw,
  Trash2,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { apiUrl } from '../config';
import { canCaptureScreen } from '../native-screen-share';
import { FloatingReaction } from '../together-client';
import {
  extractGoogleDriveEmbedUrl,
  extractGoogleDriveFileId,
  extractYouTubeId,
  formatPlaybackTime,
  isValidSafeUrl,
  ServerWatchRoom,
  WATCH_SOURCE_CONFIG,
} from '../types';

declare global {
  interface Window {
    YT?: {
      Player: new (
        element: HTMLElement,
        options: {
          videoId: string;
          playerVars?: Record<string, string | number>;
          events?: {
            onReady?: (event: { target: YTPlayerInstance }) => void;
            onStateChange?: (event: { data: number; target: YTPlayerInstance }) => void;
            onError?: (event: { data: number; target: YTPlayerInstance }) => void;
          };
        },
      ) => YTPlayerInstance;
      PlayerState: {
        ENDED: number;
        PLAYING: number;
        PAUSED: number;
        BUFFERING: number;
      };
    };
    onYouTubeIframeAPIReady?: () => void;
  }
}

interface YTPlayerInstance {
  playVideo: () => void;
  pauseVideo: () => void;
  seekTo: (seconds: number, allowSeekAhead?: boolean) => void;
  getCurrentTime: () => number;
  getDuration: () => number;
  getPlayerState: () => number;
  setPlaybackRate: (rate: number) => void;
  mute: () => void;
  unMute: () => void;
  isMuted: () => boolean;
  loadVideoById: (videoId: string, startSeconds?: number) => void;
  destroy: () => void;
}

let ytApiPromise: Promise<void> | null = null;
function loadYouTubeIframeApi(): Promise<void> {
  if (window.YT?.Player) return Promise.resolve();
  if (ytApiPromise) return ytApiPromise;
  ytApiPromise = new Promise<void>((resolve) => {
    const existing = document.getElementById('rocket-yt-iframe-api');
    const prevCallback = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      prevCallback?.();
      resolve();
    };
    if (!existing) {
      const script = document.createElement('script');
      script.id = 'rocket-yt-iframe-api';
      script.src = 'https://www.youtube.com/iframe_api';
      document.head.appendChild(script);
    }
  });
  return ytApiPromise;
}

const SPEED_OPTIONS = [0.75, 1, 1.25, 1.5, 2];

export function TogetherPlayer({
  room,
  canControl,
  serverOffsetMs,
  floatingReactions,
  localScreenStream,
  remoteScreenStream,
  onSendPlayback,
  onStartScreenShare,
  onStopScreenShare,
  onClearMedia,
}: {
  room: ServerWatchRoom;
  canControl: boolean;
  serverOffsetMs: number;
  floatingReactions: FloatingReaction[];
  localScreenStream: MediaStream | null;
  remoteScreenStream: MediaStream | null;
  onSendPlayback: (
    action: 'play' | 'pause' | 'seek' | 'rate' | 'sync_request',
    opts?: { currentTime?: number; playbackRate?: number },
  ) => void;
  onStartScreenShare: () => Promise<boolean>;
  onStopScreenShare: () => void;
  onClearMedia?: () => void;
}) {
  const stageRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const screenVideoRef = useRef<HTMLVideoElement>(null);
  const ytHostRef = useRef<HTMLDivElement>(null);
  const ytPlayerRef = useRef<YTPlayerInstance | null>(null);
  const isRemoteSyncRef = useRef(false);
  const loadedYtVideoIdRef = useRef<string | null>(null);

  const [displayTime, setDisplayTime] = useState(room.playback.currentTime);
  const [duration, setDuration] = useState(0);
  const [muted, setMuted] = useState(false);
  const [autoplayBlocked, setAutoplayBlocked] = useState(false);
  const [videoError, setVideoError] = useState<string | null>(null);
  const [ytReady, setYtReady] = useState(false);
  const [ytError, setYtError] = useState<string | null>(null);
  const [driveUseIframeFallback, setDriveUseIframeFallback] = useState(false);

  const canScreenShare = canCaptureScreen();
  const activeScreenStream = localScreenStream || remoteScreenStream;
  const hasMedia = Boolean(room.mediaUrl && room.mediaUrl.trim());
  const ytId = room.sourceType === 'youtube' && hasMedia ? extractYouTubeId(room.mediaUrl) : null;
  const driveFileId = room.sourceType === 'drive' && hasMedia ? extractGoogleDriveFileId(room.mediaUrl) : null;
  const driveEmbedUrl =
    room.sourceType === 'drive' && hasMedia ? extractGoogleDriveEmbedUrl(room.mediaUrl) : null;
  const driveStreamUrl = driveFileId ? apiUrl(`/api/together/drive-stream/${driveFileId}`) : null;
  const isHtml5Video =
    hasMedia &&
    (room.sourceType === 'video_url' ||
      room.sourceType === 'local_file' ||
      (room.sourceType === 'drive' && Boolean(driveStreamUrl) && !driveUseIframeFallback));
  const resolvedVideoSrc =
    room.sourceType === 'drive' && driveStreamUrl
      ? driveStreamUrl
      : room.mediaUrl.startsWith('/')
        ? apiUrl(room.mediaUrl)
        : room.mediaUrl;
  const conf = WATCH_SOURCE_CONFIG[room.sourceType];

  const getExpectedTime = () => {
    const nowServer = Date.now() + serverOffsetMs;
    if (!room.playback.isPlaying) return Math.max(0, room.playback.currentTime);
    const elapsed = Math.max(0, (nowServer - room.playback.updatedAt) / 1000);
    return Math.max(0, room.playback.currentTime + elapsed * room.playback.playbackRate);
  };

  // Reset per-video state when switching sources/URLs
  useEffect(() => {
    setAutoplayBlocked(false);
    setVideoError(null);
    setYtError(null);
    setDriveUseIframeFallback(false);
    setDuration(0);
  }, [room.mediaUrl, room.sourceType]);

  const safePlayVideo = (video: HTMLVideoElement, fromUserGesture = false) => {
    const playPromise = video.play();
    if (!playPromise || typeof playPromise.then !== 'function') {
      setAutoplayBlocked(false);
      return;
    }
    playPromise
      .then(() => {
        setAutoplayBlocked(false);
        setVideoError(null);
      })
      .catch((err: unknown) => {
        const name = err instanceof Error ? err.name : '';
        if (name === 'AbortError') {
          return;
        }
        if (fromUserGesture && !video.muted) {
          // Safari/iOS may require muted playback if audio autoplay is restricted in iframe
          video.muted = true;
          setMuted(true);
          video
            .play()
            .then(() => {
              setAutoplayBlocked(false);
              setVideoError(null);
            })
            .catch(() => {
              setAutoplayBlocked(false);
              setVideoError('This video could not be played in your browser. Try another video link or share your tab.');
            });
          return;
        }
        if (name === 'NotAllowedError') {
          setAutoplayBlocked(true);
        } else if (fromUserGesture) {
          setAutoplayBlocked(false);
          setVideoError('This video could not be played in your browser. Try another video link or share your tab.');
        }
      });
  };

  // Attach live WebRTC screen stream to screen video element
  useEffect(() => {
    if (screenVideoRef.current && activeScreenStream) {
      screenVideoRef.current.srcObject = activeScreenStream;
      void screenVideoRef.current.play().catch(() => undefined);
    }
  }, [activeScreenStream]);

  // Initialize & sync YouTube IFrame Player API
  useEffect(() => {
    if (!ytId || activeScreenStream) {
      if (ytPlayerRef.current) {
        ytPlayerRef.current.destroy();
        ytPlayerRef.current = null;
        loadedYtVideoIdRef.current = null;
        setYtReady(false);
      }
      return;
    }

    let cancelled = false;
    void loadYouTubeIframeApi().then(() => {
      if (cancelled || !ytHostRef.current || !window.YT?.Player) return;

      if (ytPlayerRef.current && loadedYtVideoIdRef.current === ytId) {
        return;
      }

      if (ytPlayerRef.current) {
        ytPlayerRef.current.destroy();
        ytPlayerRef.current = null;
      }

      ytHostRef.current.replaceChildren();
      const mountEl = document.createElement('div');
      mountEl.className = 'w-full h-full';
      ytHostRef.current.appendChild(mountEl);

      loadedYtVideoIdRef.current = ytId;
      ytPlayerRef.current = new window.YT.Player(mountEl, {
        videoId: ytId,
        playerVars: {
          autoplay: room.playback.isPlaying ? 1 : 0,
          rel: 0,
          modestbranding: 1,
          playsinline: 1,
          controls: canControl ? 1 : 0,
          origin: window.location.origin,
        },
        events: {
          onReady: (e) => {
            if (cancelled) return;
            setYtError(null);
            setYtReady(true);
            const targetTime = getExpectedTime();
            isRemoteSyncRef.current = true;
            if (targetTime > 1) e.target.seekTo(targetTime, true);
            e.target.setPlaybackRate(room.playback.playbackRate);
            if (room.playback.isPlaying) {
              e.target.playVideo();
            } else {
              e.target.pauseVideo();
            }
            window.setTimeout(() => {
              isRemoteSyncRef.current = false;
            }, 600);
          },
          onStateChange: (e) => {
            if (isRemoteSyncRef.current || !canControl || !window.YT) return;
            const current = e.target.getCurrentTime();
            if (e.data === window.YT.PlayerState.PLAYING) {
              onSendPlayback('play', { currentTime: current });
            } else if (e.data === window.YT.PlayerState.PAUSED) {
              onSendPlayback('pause', { currentTime: current });
            }
          },
          onError: (e) => {
            if (cancelled) return;
            if (e.data === 101 || e.data === 150 || e.data === 153) {
              setYtError(
                'The video owner disabled embedded playback inside apps. Try another YouTube video or open it on YouTube.',
              );
            } else if (e.data === 100) {
              setYtError('This YouTube video is private or was removed.');
            } else {
              setYtError('Could not load this YouTube video here. Try another link or open it on YouTube.');
            }
          },
        },
      });
    });

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ytId, Boolean(activeScreenStream)]);

  // Cleanup YouTube player on unmount
  useEffect(() => {
    return () => {
      if (ytPlayerRef.current) {
        ytPlayerRef.current.destroy();
        ytPlayerRef.current = null;
      }
    };
  }, []);

  // Apply authoritative playback state changes to YouTube OR HTML5 <video>
  useEffect(() => {
    const targetTime = getExpectedTime();
    setDisplayTime(targetTime);

    if (ytPlayerRef.current && ytReady) {
      isRemoteSyncRef.current = true;
      const player = ytPlayerRef.current;
      const localTime = player.getCurrentTime?.() || 0;
      if (Math.abs(localTime - targetTime) > 1.8) {
        player.seekTo(targetTime, true);
      }
      player.setPlaybackRate(room.playback.playbackRate);
      if (room.playback.isPlaying) {
        player.playVideo();
      } else {
        player.pauseVideo();
      }
      window.setTimeout(() => {
        isRemoteSyncRef.current = false;
      }, 450);
      return;
    }

    if (videoRef.current && isHtml5Video) {
      const v = videoRef.current;
      isRemoteSyncRef.current = true;
      if (Math.abs(v.currentTime - targetTime) > 1.2) {
        try {
          v.currentTime = targetTime;
        } catch {
          // wait for metadata
        }
      }
      v.playbackRate = room.playback.playbackRate;
      if (room.playback.isPlaying) {
        safePlayVideo(v, false);
      } else {
        v.pause();
        setAutoplayBlocked(false);
      }
      window.setTimeout(() => {
        isRemoteSyncRef.current = false;
      }, 350);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    room.playback.isPlaying,
    room.playback.currentTime,
    room.playback.playbackRate,
    room.playback.updatedAt,
    ytReady,
    isHtml5Video,
  ]);

  // Smooth clock ticker + gentle drift correction every 500ms
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (ytPlayerRef.current && ytReady) {
        const cur = ytPlayerRef.current.getCurrentTime?.() || 0;
        const dur = ytPlayerRef.current.getDuration?.() || 0;
        setDisplayTime(cur);
        if (dur > 0) setDuration(dur);
        const expected = getExpectedTime();
        if (room.playback.isPlaying && dur > 0 && Math.abs(cur - expected) > 2.5) {
          isRemoteSyncRef.current = true;
          ytPlayerRef.current.seekTo(expected, true);
          window.setTimeout(() => {
            isRemoteSyncRef.current = false;
          }, 400);
        }
      } else if (videoRef.current && isHtml5Video) {
        const v = videoRef.current;
        setDisplayTime(v.currentTime);
        if (Number.isFinite(v.duration) && v.duration > 0) setDuration(v.duration);
        const expected = getExpectedTime();
        if (room.playback.isPlaying && !v.paused && Math.abs(v.currentTime - expected) > 2.0) {
          isRemoteSyncRef.current = true;
          v.currentTime = expected;
          window.setTimeout(() => {
            isRemoteSyncRef.current = false;
          }, 300);
        }
      } else {
        setDisplayTime(getExpectedTime());
      }
    }, 500);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [room.playback, ytReady, isHtml5Video, serverOffsetMs]);

  const handleTogglePlay = () => {
    if (!canControl) return;
    const willPlay = !room.playback.isPlaying;
    const current = ytPlayerRef.current && ytReady
      ? ytPlayerRef.current.getCurrentTime()
      : videoRef.current && isHtml5Video
        ? videoRef.current.currentTime
        : displayTime;
    // Unlock HTML5 video inside the direct user click gesture so Safari/iOS allows playback
    if (willPlay && videoRef.current && isHtml5Video) {
      safePlayVideo(videoRef.current, true);
    }
    onSendPlayback(willPlay ? 'play' : 'pause', { currentTime: current });
  };

  const handleSeekBy = (deltaSec: number) => {
    if (!canControl) return;
    const next = Math.max(0, displayTime + deltaSec);
    onSendPlayback('seek', { currentTime: next });
  };

  const handleScrub = (nextSec: number) => {
    if (!canControl) return;
    setDisplayTime(nextSec);
    onSendPlayback('seek', { currentTime: nextSec });
  };

  const handleToggleMute = () => {
    const next = !muted;
    setMuted(next);
    if (videoRef.current) videoRef.current.muted = next;
    if (screenVideoRef.current) screenVideoRef.current.muted = next;
    if (ytPlayerRef.current && ytReady) {
      if (next) ytPlayerRef.current.mute();
      else ytPlayerRef.current.unMute();
    }
  };

  const handleFullscreen = () => {
    const el = stageRef.current;
    if (!el) return;
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => undefined);
    } else {
      void el.requestFullscreen?.().catch(() => undefined);
    }
  };

  const cycleSpeed = () => {
    if (!canControl) return;
    const idx = SPEED_OPTIONS.indexOf(room.playback.playbackRate);
    const nextRate = SPEED_OPTIONS[(idx + 1) % SPEED_OPTIONS.length];
    onSendPlayback('rate', { playbackRate: nextRate });
  };

  return (
    <div ref={stageRef} className="w-full shrink-0 bg-black flex flex-col">
      {/* Video Stage */}
      <div className="relative aspect-video w-full bg-black flex items-center justify-center overflow-hidden">
        {activeScreenStream ? (
          <>
            <video
              ref={screenVideoRef}
              autoPlay
              playsInline
              muted={Boolean(localScreenStream) || muted}
              className="w-full h-full object-contain bg-black"
            />
            <div className="absolute top-3 left-3 flex items-center gap-2 px-2.5 py-1 rounded-full bg-black/70 border border-white/15 text-[11px] font-bold text-white">
              <span className="w-2 h-2 rounded-full bg-[#FF3E83] animate-pulse" />
              {localScreenStream ? 'You are sharing live screen' : 'Live Friend Screen Stream'}
            </div>
            {localScreenStream ? (
              <button
                type="button"
                onClick={onStopScreenShare}
                className="absolute top-3 right-3 inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-red-600/90 hover:bg-red-600 text-white text-[11px] font-bold shadow-lg cursor-pointer"
              >
                <MonitorStop size={13} /> Stop
              </button>
            ) : null}
          </>
        ) : ytId ? (
          <div className="relative w-full h-full">
            <div ref={ytHostRef} className="w-full h-full" />
            {ytError ? (
              <div className="absolute inset-0 bg-black/90 p-5 flex flex-col items-center justify-center gap-3 text-center text-white">
                <p className="text-xs text-slate-200 max-w-xs leading-relaxed">{ytError}</p>
                <a
                  href={`https://www.youtube.com/watch?v=${ytId}`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-bold text-white bg-[#FF0000]"
                >
                  Open on YouTube <ExternalLink size={13} />
                </a>
              </div>
            ) : null}
          </div>
        ) : isHtml5Video && (room.sourceType === 'drive' || isValidSafeUrl(room.mediaUrl)) ? (
          <>
            <video
              ref={videoRef}
              src={resolvedVideoSrc}
              playsInline
              muted={muted}
              className="w-full h-full object-contain bg-black"
              onLoadedMetadata={() => {
                if (!videoRef.current) return;
                setVideoError(null);
                setDuration(videoRef.current.duration || 0);
                const target = getExpectedTime();
                isRemoteSyncRef.current = true;
                videoRef.current.currentTime = target;
                if (room.playback.isPlaying) {
                  safePlayVideo(videoRef.current, false);
                }
                window.setTimeout(() => {
                  isRemoteSyncRef.current = false;
                }, 350);
              }}
              onError={() => {
                setAutoplayBlocked(false);
                setVideoError(
                  room.sourceType === 'drive'
                    ? 'Could not stream this Google Drive file directly. Make sure sharing is set to "Anyone with the link — Viewer" and it is an MP4/WebM video.'
                    : 'Could not load this video source. Check the link or try another video.',
                );
              }}
              onClick={handleTogglePlay}
            />
            {canControl && onClearMedia ? (
              <button
                type="button"
                onClick={onClearMedia}
                className="absolute top-3 right-3 inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-black/70 hover:bg-red-600/90 border border-white/15 text-white text-[11px] font-bold shadow cursor-pointer"
                title="Remove video from room"
              >
                <Trash2 size={12} /> Remove
              </button>
            ) : null}
            {videoError ? (
              <div className="absolute inset-0 bg-black/85 p-5 flex flex-col items-center justify-center gap-3 text-center text-white">
                <p className="text-xs text-slate-200 max-w-xs leading-relaxed">{videoError}</p>
                <div className="flex flex-wrap items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setVideoError(null);
                      if (videoRef.current) {
                        videoRef.current.load();
                        safePlayVideo(videoRef.current, true);
                      }
                    }}
                    className="px-4 py-1.5 rounded-full text-xs font-bold text-white cursor-pointer"
                    style={{ backgroundColor: 'var(--rk-accent)' }}
                  >
                    Retry Video
                  </button>
                  {room.sourceType === 'drive' && driveEmbedUrl ? (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          setVideoError(null);
                          setDriveUseIframeFallback(true);
                        }}
                        className="px-3.5 py-1.5 rounded-full text-xs font-bold text-white bg-white/15 border border-white/20 cursor-pointer"
                      >
                        Try Preview
                      </button>
                      <a
                        href={room.mediaUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 px-3.5 py-1.5 rounded-full text-xs font-bold text-white bg-[#34A853]"
                      >
                        Open Drive <ExternalLink size={12} />
                      </a>
                    </>
                  ) : null}
                </div>
              </div>
            ) : autoplayBlocked ? (
              <button
                type="button"
                onClick={() => {
                  if (!videoRef.current) return;
                  safePlayVideo(videoRef.current, true);
                }}
                className="absolute inset-0 bg-black/60 flex flex-col items-center justify-center gap-2 text-white cursor-pointer"
              >
                <div className="w-14 h-14 rounded-full bg-[#7052FF] flex items-center justify-center shadow-xl">
                  <Play size={26} fill="currentColor" />
                </div>
                <span className="text-xs font-bold">Tap to join synchronized playback</span>
              </button>
            ) : null}
          </>
        ) : driveEmbedUrl ? (
          <div className="relative w-full h-full">
            <iframe
              src={driveEmbedUrl}
              title={room.mediaTitle}
              className="w-full h-full border-0 bg-black"
              allow="autoplay; fullscreen"
              allowFullScreen
            />
            {canControl && onClearMedia ? (
              <button
                type="button"
                onClick={onClearMedia}
                className="absolute top-3 right-3 inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-black/75 text-white text-[11px] font-bold shadow cursor-pointer"
              >
                <Trash2 size={12} /> Remove
              </button>
            ) : null}
          </div>
        ) : !hasMedia && room.sourceType !== 'screen_share' ? (
          <div className="p-6 text-center space-y-2 max-w-xs">
            <div className="text-white font-extrabold text-sm">No video playing right now</div>
            <p className="text-xs text-slate-300 leading-relaxed">
              Open the <span className="font-bold text-white">Change Video</span> tab below to pick YouTube, upload a local video, or paste a public Google Drive link.
            </p>
          </div>
        ) : room.sourceType === 'screen_share' ? (
          <div className="p-6 text-center space-y-3 max-w-sm">
            <div className="w-14 h-14 rounded-2xl mx-auto flex items-center justify-center bg-[#FF3E83]/20 text-[#FF3E83]">
              <MonitorPlay size={28} />
            </div>
            <div className="text-white font-extrabold text-base">
              {canScreenShare ? 'Share Your Screen Live' : 'Watch Live Screen Stream'}
            </div>
            <p className="text-xs text-slate-300 leading-relaxed">
              {canScreenShare
                ? 'Share your screen or browser tab so everyone in this room watches together in real time. Note: DRM-protected streaming apps may show a black screen during capture.'
                : 'Install the latest Rocket APK or open Chrome/Edge on a laptop/desktop to share your screen — live streams from friends appear right here.'}
            </p>
            {canScreenShare ? (
              <button
                type="button"
                onClick={() => void onStartScreenShare()}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full text-xs font-bold text-white cursor-pointer"
                style={{ backgroundColor: '#FF3E83' }}
              >
                <MonitorPlay size={15} /> Start Sharing Screen
              </button>
            ) : null}
          </div>
        ) : (
          <div className="p-5 text-center space-y-3 max-w-md">
            <div
              className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold"
              style={{ backgroundColor: `${conf.badgeColor}28`, color: conf.badgeColor }}
            >
              {conf.name} · Watch-Along Timer
            </div>
            <div className="text-white font-extrabold text-2xl tabular-nums">
              {formatPlaybackTime(displayTime)}
            </div>
            <p className="text-xs text-slate-300 leading-relaxed">
              {conf.name} protects movies with DRM, so no third-party app can embed or capture its video directly. Open {conf.name} on your device and use the synced timer above so everyone presses Play at the exact same moment — or switch to YouTube, a local video, or a public Drive link.
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              {isValidSafeUrl(room.mediaUrl) ? (
                <a
                  href={room.mediaUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-bold text-white"
                  style={{ backgroundColor: conf.badgeColor }}
                >
                  Open {conf.name} <ExternalLink size={13} />
                </a>
              ) : null}
            </div>
          </div>
        )}

        {/* Animated Floating Emoji Reactions Overlay */}
        <div className="pointer-events-none absolute inset-0 overflow-hidden">
          {floatingReactions.map((r) => (
            <div
              key={r.id}
              className="absolute bottom-3 flex flex-col items-center animate-rocket-float"
              style={{ left: `${r.leftPercent}%` }}
            >
              <span className="text-2xl drop-shadow">{r.emoji}</span>
              <span className="text-[9px] font-bold text-white/90 bg-black/50 px-1.5 rounded-full">
                {r.senderName.split(' ')[0]}
              </span>
            </div>
          ))}
        </div>
      </div>

      {/* Unified Synchronized Control Bar */}
      <div
        className="px-3 py-2 border-b space-y-1.5"
        style={{
          backgroundColor: 'var(--rk-surface)',
          borderColor: 'var(--rk-border-subtle)',
        }}
      >
        {/* Seek Scrubber for YouTube & HTML5 Video */}
        {!activeScreenStream && (isHtml5Video || ytId) && duration > 0 ? (
          <div className="flex items-center gap-2">
            <span className="text-[11px] font-mono tabular-nums" style={{ color: 'var(--rk-text-secondary)' }}>
              {formatPlaybackTime(displayTime)}
            </span>
            <input
              type="range"
              min={0}
              max={Math.floor(duration)}
              value={Math.min(Math.floor(displayTime), Math.floor(duration))}
              disabled={!canControl}
              onChange={(e) => handleScrub(Number(e.target.value))}
              className="flex-1 h-1.5 accent-[#7052FF] cursor-pointer disabled:cursor-not-allowed"
            />
            <span className="text-[11px] font-mono tabular-nums" style={{ color: 'var(--rk-text-muted)' }}>
              {formatPlaybackTime(duration)}
            </span>
          </div>
        ) : null}

        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            {!activeScreenStream ? (
              <>
                <button
                  type="button"
                  disabled={!canControl}
                  onClick={handleTogglePlay}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-bold text-white cursor-pointer disabled:opacity-45"
                  style={{ backgroundColor: 'var(--rk-accent)' }}
                  title={canControl ? 'Play / Pause for everyone' : 'Host only controls'}
                >
                  {room.playback.isPlaying ? <Pause size={13} /> : <Play size={13} />}
                  {room.playback.isPlaying ? 'Pause' : 'Play'}
                </button>

                <button
                  type="button"
                  disabled={!canControl}
                  onClick={() => handleSeekBy(-10)}
                  className="w-8 h-8 rounded-full flex items-center justify-center cursor-pointer disabled:opacity-40"
                  style={{
                    backgroundColor: 'var(--rk-surface-secondary)',
                    color: 'var(--rk-text)',
                  }}
                  title="Back 10s"
                >
                  <RotateCcw size={14} />
                </button>
                <button
                  type="button"
                  disabled={!canControl}
                  onClick={() => handleSeekBy(10)}
                  className="w-8 h-8 rounded-full flex items-center justify-center cursor-pointer disabled:opacity-40"
                  style={{
                    backgroundColor: 'var(--rk-surface-secondary)',
                    color: 'var(--rk-text)',
                  }}
                  title="Forward 10s"
                >
                  <RotateCw size={14} />
                </button>

                <button
                  type="button"
                  disabled={!canControl}
                  onClick={cycleSpeed}
                  className="px-2 py-1 rounded-full text-[11px] font-bold cursor-pointer disabled:opacity-40"
                  style={{
                    backgroundColor: 'var(--rk-surface-secondary)',
                    color: 'var(--rk-text-secondary)',
                  }}
                  title="Playback speed"
                >
                  {room.playback.playbackRate}x
                </button>
              </>
            ) : null}

            {localScreenStream ? (
              <button
                type="button"
                onClick={onStopScreenShare}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-bold text-white bg-red-500 cursor-pointer"
              >
                <MonitorStop size={13} /> Stop Share
              </button>
            ) : canScreenShare ? (
              <button
                type="button"
                onClick={() => void onStartScreenShare()}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full text-[11px] font-bold cursor-pointer"
                style={{
                  backgroundColor: 'var(--rk-highlight-subtle)',
                  color: 'var(--rk-highlight)',
                }}
                title="Share your browser tab or screen live"
              >
                <MonitorPlay size={13} /> Share Tab
              </button>
            ) : null}
          </div>

          <div className="flex items-center gap-1.5">
            {!activeScreenStream ? (
              <button
                type="button"
                onClick={() => onSendPlayback('sync_request')}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full text-[11px] font-bold cursor-pointer"
                style={{
                  backgroundColor: 'var(--rk-surface-secondary)',
                  color: 'var(--rk-text-secondary)',
                }}
                title="Re-sync with room clock"
              >
                <RefreshCw size={12} /> Sync
              </button>
            ) : null}

            {canControl && hasMedia && onClearMedia && !activeScreenStream ? (
              <button
                type="button"
                onClick={onClearMedia}
                className="w-8 h-8 rounded-full flex items-center justify-center cursor-pointer text-red-400"
                style={{ backgroundColor: 'rgba(239, 68, 68, 0.14)' }}
                title="Stop and remove current video"
              >
                <Trash2 size={14} />
              </button>
            ) : null}

            <button
              type="button"
              onClick={handleToggleMute}
              className="w-8 h-8 rounded-full flex items-center justify-center cursor-pointer"
              style={{
                backgroundColor: 'var(--rk-surface-secondary)',
                color: 'var(--rk-text)',
              }}
              title={muted ? 'Unmute' : 'Mute'}
            >
              {muted ? <VolumeX size={14} /> : <Volume2 size={14} />}
            </button>

            <button
              type="button"
              onClick={handleFullscreen}
              className="w-8 h-8 rounded-full flex items-center justify-center cursor-pointer"
              style={{
                backgroundColor: 'var(--rk-surface-secondary)',
                color: 'var(--rk-text)',
              }}
              title="Fullscreen"
            >
              <Maximize size={14} />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
