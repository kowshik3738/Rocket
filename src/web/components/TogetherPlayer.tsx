import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Check,
  ExternalLink,
  Languages,
  Loader2,
  Maximize,
  Minimize,
  MonitorPlay,
  MonitorStop,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  RotateCw,
  Subtitles,
  Trash2,
  Upload,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import Hls from 'hls.js';
import { apiUrl } from '../config';
import {
  connectGoogleDrive,
  createDriveStreamTicket,
  DriveAuthState,
  getDriveAccessToken,
  getDriveAuthState,
  GoogleLogoMark,
  invalidateDriveToken,
  refreshGoogleDriveTokenSilent,
  subscribeDriveAuth,
} from '../drive-oauth';
import { getIdTokenOrNull } from '../firebase';
import {
  destroyInlinePlayer,
  isInlineNativePlayerSupported,
  mountInlinePlayer,
  NativeInlineTrack,
  selectInlineAudioTrack,
  selectInlineSubtitleTrack,
  setInlinePlayerFullscreen,
  setInlinePlayerMuted,
  subscribeNativeInlineEvents,
  syncInlinePlayer,
  updateInlinePlayerBounds,
} from '../native-player';
import { canCaptureScreen } from '../native-screen-share';
import { FloatingReaction } from '../together-client';
import {
  extractGoogleDriveFileId,
  extractYouTubeId,
  formatPlaybackTime,
  isValidSafeUrl,
  ServerWatchRoom,
  WATCH_SOURCE_CONFIG,
} from '../types';

type MseConstructor = typeof MediaSource;

function getMseConstructor(): MseConstructor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { ManagedMediaSource?: MseConstructor; MediaSource?: MseConstructor };
  return w.MediaSource || w.ManagedMediaSource || null;
}

function findAsciiBox(bytes: Uint8Array, tag: string, start = 0): number {
  const c0 = tag.charCodeAt(0);
  const c1 = tag.charCodeAt(1);
  const c2 = tag.charCodeAt(2);
  const c3 = tag.charCodeAt(3);
  const limit = bytes.length - 4;
  for (let i = start; i <= limit; i++) {
    if (bytes[i] === c0 && bytes[i + 1] === c1 && bytes[i + 2] === c2 && bytes[i + 3] === c3) {
      return i;
    }
  }
  return -1;
}

function detectFmp4Mime(initBytes: Uint8Array, MseCtor: MseConstructor): string | null {
  const hasMp4a = findAsciiBox(initBytes, 'mp4a') >= 0;
  const avccIdx = findAsciiBox(initBytes, 'avcC');
  const candidates: string[] = [];
  if (avccIdx >= 0 && avccIdx + 8 <= initBytes.length) {
    const p = initBytes[avccIdx + 5].toString(16).padStart(2, '0');
    const c = initBytes[avccIdx + 6].toString(16).padStart(2, '0');
    const l = initBytes[avccIdx + 7].toString(16).padStart(2, '0');
    candidates.push(`video/mp4; codecs="avc1.${p}${c}${l}${hasMp4a ? ',mp4a.40.2' : ''}"`);
  }
  const audioSuffix = hasMp4a ? ',mp4a.40.2' : '';
  candidates.push(
    `video/mp4; codecs="avc1.640028${audioSuffix}"`,
    `video/mp4; codecs="avc1.4d401f${audioSuffix}"`,
    `video/mp4; codecs="avc1.42e01e${audioSuffix}"`,
  );
  for (const mime of candidates) {
    try {
      if (MseCtor.isTypeSupported(mime)) return mime;
    } catch {
      // ignore unsupported candidate
    }
  }
  return null;
}

function concatUint8(a: Uint8Array, b: Uint8Array): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(new ArrayBuffer(a.byteLength + b.byteLength));
  out.set(a, 0);
  out.set(b, a.byteLength);
  return out;
}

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

interface MediaAudioTrack {
  audioIndex: number;
  language: string;
  title: string;
  codec: string;
  channels: number;
  label: string;
  isDefault: boolean;
}

interface MediaSubtitleTrack {
  subIndex: number;
  language: string;
  title: string;
  codec: string;
  label: string;
  isTextBased: boolean;
  isDefault: boolean;
}

interface CustomSubtitleEntry {
  id: string;
  label: string;
  cues: SubtitleCue[];
}

interface SubtitleCue {
  start: number;
  end: number;
  text: string;
}

interface NativeAudioTrackLike {
  id?: string;
  language?: string;
  label?: string;
  enabled: boolean;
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

function parseTimestampToSeconds(raw: string): number {
  const clean = raw.trim().replace(',', '.');
  const parts = clean.split(':');
  if (parts.length === 3) {
    return Number(parts[0]) * 3600 + Number(parts[1]) * 60 + Number(parts[2]);
  }
  if (parts.length === 2) {
    return Number(parts[0]) * 60 + Number(parts[1]);
  }
  return Number(clean) || 0;
}

function stripSubtitleTags(raw: string): string {
  return raw
    .replace(/<[^>]+>/g, '')
    .replace(/\{[^}]+\}/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .trim();
}

function parseSubtitlesToCues(rawContent: string): SubtitleCue[] {
  const normalized = rawContent
    .replace(/^\uFEFF/, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n');
  const blocks = normalized.split(/\n{2,}/);
  const cues: SubtitleCue[] = [];
  for (const block of blocks) {
    const lines = block.split('\n').map((l) => l.trim()).filter(Boolean);
    if (lines.length === 0) continue;
    const timingIdx = lines.findIndex((l) => l.includes('-->'));
    if (timingIdx < 0) continue;
    const timingLine = lines[timingIdx];
    const [startRaw, restRaw] = timingLine.split('-->');
    if (!startRaw || !restRaw) continue;
    const endRaw = restRaw.trim().split(/\s+/)[0];
    const start = parseTimestampToSeconds(startRaw);
    const end = parseTimestampToSeconds(endRaw);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) continue;
    const text = lines
      .slice(timingIdx + 1)
      .map(stripSubtitleTags)
      .filter(Boolean)
      .join('\n');
    if (text) {
      cues.push({ start, end, text });
    }
  }
  return cues;
}

function extractLocalFilename(mediaUrl: string): string | null {
  const idx = mediaUrl.indexOf('/api/together/media/');
  if (idx < 0) return null;
  const rest = mediaUrl.slice(idx + '/api/together/media/'.length).split('?')[0];
  return /^[a-f0-9-]+\.(mp4|webm|ogg|mov|mkv)$/i.test(rest) ? rest : null;
}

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
  onFullscreenChange,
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
  onFullscreenChange?: (isFullscreen: boolean) => void;
}) {
  const stageRef = useRef<HTMLDivElement>(null);
  const videoBoxRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const screenVideoRef = useRef<HTMLVideoElement>(null);
  const ytHostRef = useRef<HTMLDivElement>(null);
  const ytPlayerRef = useRef<YTPlayerInstance | null>(null);
  const subFileInputRef = useRef<HTMLInputElement>(null);
  const isRemoteSyncRef = useRef(false);
  const loadedYtVideoIdRef = useRef<string | null>(null);
  const resumeAfterReloadRef = useRef(false);
  const seekBaseRef = useRef(0);
  const isScrubbingRef = useRef(false);
  const lastDriftSeekAtRef = useRef(0);
  const fsHideTimerRef = useRef<number | null>(null);
  const seenMsgIdsRef = useRef<Set<string>>(new Set());
  const tickerLaneRef = useRef<0 | 1>(0);
  const playbackRef = useRef(room.playback);
  playbackRef.current = room.playback;
  const serverOffsetRef = useRef(serverOffsetMs);
  serverOffsetRef.current = serverOffsetMs;
  const canControlRef = useRef(canControl);
  canControlRef.current = canControl;
  const onSendPlaybackRef = useRef(onSendPlayback);
  onSendPlaybackRef.current = onSendPlayback;
  const onFullscreenChangeRef = useRef(onFullscreenChange);
  onFullscreenChangeRef.current = onFullscreenChange;

  const [displayTime, setDisplayTime] = useState(room.playback.currentTime);
  const [duration, setDuration] = useState(0);
  const [muted, setMuted] = useState(false);
  const [autoplayBlocked, setAutoplayBlocked] = useState(false);
  const [videoError, setVideoError] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [isBuffering, setIsBuffering] = useState(false);
  const [ytReady, setYtReady] = useState(false);
  const [ytError, setYtError] = useState<string | null>(null);

  // Language (Audio) & Subtitles (CC) state
  const [probeLoading, setProbeLoading] = useState(false);
  const [probeDone, setProbeDone] = useState(false);
  const [needsRemux, setNeedsRemux] = useState(false);
  const [ffmpegAvailable, setFfmpegAvailable] = useState(true);
  const [fileNameHint, setFileNameHint] = useState('');
  const [audioTracks, setAudioTracks] = useState<MediaAudioTrack[]>([]);
  const [subtitleTracks, setSubtitleTracks] = useState<MediaSubtitleTrack[]>([]);
  const [nativeAudioTracks, setNativeAudioTracks] = useState<Array<{ index: number; label: string }>>([]);
  const [selectedAudioIndex, setSelectedAudioIndex] = useState<number>(0);
  const [useServerStream, setUseServerStream] = useState(false);
  const [forceTranscode, setForceTranscode] = useState(false);
  const [streamQuality, setStreamQuality] = useState<'480p' | '720p'>(() => {
    try {
      return window.localStorage.getItem('rocket_stream_quality') === '720p' ? '720p' : '480p';
    } catch {
      return '480p';
    }
  });
  const [hlsFallbackToMse, setHlsFallbackToMse] = useState(false);
  const hlsSessionIdRef = useRef<string | null>(null);
  const inlineNativeCapable = useMemo(() => isInlineNativePlayerSupported(), []);
  const [inlineAudioTracks, setInlineAudioTracks] = useState<NativeInlineTrack[]>([]);
  const [inlineSubtitleTracks, setInlineSubtitleTracks] = useState<NativeInlineTrack[]>([]);
  const [inlinePosSec, setInlinePosSec] = useState(0);
  const inlinePosRef = useRef(0);
  const [inlineIsPlaying, setInlineIsPlaying] = useState(false);
  const [isNativeFullscreen, setIsNativeFullscreen] = useState(false);
  const [isWebFullscreen, setIsWebFullscreen] = useState(false);
  const [fsControlsVisible, setFsControlsVisible] = useState(true);
  const [tickerItems, setTickerItems] = useState<
    Array<{ id: string; senderName: string; text: string; durationSec: number; lane: 0 | 1 }>
  >([]);
  const [mseDisabledForSrc, setMseDisabledForSrc] = useState<string | null>(null);
  const [seekBaseSec, setSeekBaseSec] = useState(0);
  const [streamReloadKey, setStreamReloadKey] = useState(0);
  const durationRef = useRef(0);
  useEffect(() => {
    durationRef.current = duration;
  }, [duration]);
  const isPlayingRef = useRef(room.playback.isPlaying);
  useEffect(() => {
    isPlayingRef.current = room.playback.isPlaying;
  }, [room.playback.isPlaying]);
  const streamAutoRetryRef = useRef(0);

  const [activeSubtitleKey, setActiveSubtitleKey] = useState<string>('off'); // 'off' | 'embedded:<idx>' | 'custom:<id>'
  const [subtitleCues, setSubtitleCues] = useState<SubtitleCue[]>([]);
  const [subtitleLoading, setSubtitleLoading] = useState(false);
  const [subtitleError, setSubtitleError] = useState<string | null>(null);
  const [subtitleOffsetSec, setSubtitleOffsetSec] = useState(0);
  const [customSubtitles, setCustomSubtitles] = useState<CustomSubtitleEntry[]>([]);
  const [openMenu, setOpenMenu] = useState<'none' | 'audio' | 'subtitles'>('none');
  const [activeCueText, setActiveCueText] = useState('');
  const [driveAuth, setDriveAuth] = useState<DriveAuthState>(() => getDriveAuthState());
  const [driveTicketState, setDriveTicketState] = useState<{ fileId: string; ticket: string } | null>(null);
  const [driveConnecting, setDriveConnecting] = useState(false);
  const [driveConnectMsg, setDriveConnectMsg] = useState<string | null>(null);
  const savedResumeSecRef = useRef<number>(0);
  const silentRefreshAttemptedRef = useRef(false);
  const lastDriveTokenRef = useRef<string | null>(null);
  const driveFileIdRef = useRef<string | null>(null);

  useEffect(() => subscribeDriveAuth(setDriveAuth), []);

  const canScreenShare = canCaptureScreen();
  const activeScreenStream = localScreenStream || remoteScreenStream;
  const hasMedia = Boolean(room.mediaUrl && room.mediaUrl.trim());
  const ytId = room.sourceType === 'youtube' && hasMedia ? extractYouTubeId(room.mediaUrl) : null;
  const driveFileId = room.sourceType === 'drive' && hasMedia ? extractGoogleDriveFileId(room.mediaUrl) : null;
  const localFilename =
    room.sourceType === 'local_file' && hasMedia ? extractLocalFilename(room.mediaUrl) : null;

  const isHtml5Video =
    hasMedia &&
    (room.sourceType === 'video_url' ||
      room.sourceType === 'local_file' ||
      (room.sourceType === 'drive' && Boolean(driveFileId)));

  const useInlineNative = Boolean(
    inlineNativeCapable && isHtml5Video && !activeScreenStream && !videoError,
  );

  const canProbeTracks =
    isHtml5Video &&
    !inlineNativeCapable &&
    (Boolean(driveFileId) || Boolean(localFilename) || isValidSafeUrl(room.mediaUrl));

  const conf = WATCH_SOURCE_CONFIG[room.sourceType];

  // Wait for Drive/local probe before forcing direct vs remuxed stream (native ExoPlayer skips probe!)
  const isStreamUrlReady = inlineNativeCapable || !driveFileId || probeDone || Boolean(videoError);

  const activeDriveTicket =
    driveFileId && driveTicketState?.fileId === driveFileId ? driveTicketState.ticket : null;

  const resolvedVideoSrc = useMemo(() => {
    if (!isHtml5Video || !isStreamUrlReady) return '';
    if (driveFileId) {
      const params = new URLSearchParams();
      if (room.mediaUrl && /^https?:\/\//i.test(room.mediaUrl.trim())) {
        params.set('url', room.mediaUrl.trim());
      }
      if (activeDriveTicket) {
        params.set('ticket', activeDriveTicket);
      }
      if (useServerStream || needsRemux) {
        params.set('remux', '1');
        params.set('audio', String(selectedAudioIndex));
        params.set('start', seekBaseSec.toFixed(1));
        params.set('quality', streamQuality);
        if (forceTranscode) params.set('transcode', '1');
        if (streamReloadKey > 0) params.set('r', String(streamReloadKey));
      } else if (streamReloadKey > 0) {
        params.set('r', String(streamReloadKey));
      }
      const qs = params.toString();
      return apiUrl(`/api/together/drive-stream/${driveFileId}${qs ? `?${qs}` : ''}`);
    }
    if (localFilename && (useServerStream || needsRemux)) {
      const params = new URLSearchParams({
        audio: String(selectedAudioIndex),
        start: seekBaseSec.toFixed(1),
        quality: streamQuality,
      });
      if (forceTranscode) params.set('transcode', '1');
      if (streamReloadKey > 0) params.set('r', String(streamReloadKey));
      return apiUrl(`/api/together/media-stream/${localFilename}?${params.toString()}`);
    }
    return room.mediaUrl.startsWith('/') ? apiUrl(room.mediaUrl) : room.mediaUrl;
  }, [
    isHtml5Video,
    isStreamUrlReady,
    driveFileId,
    activeDriveTicket,
    localFilename,
    useServerStream,
    needsRemux,
    forceTranscode,
    streamQuality,
    selectedAudioIndex,
    seekBaseSec,
    streamReloadKey,
    room.mediaUrl,
  ]);

  const isRemuxedStream = Boolean(
    (driveFileId || localFilename) && (useServerStream || needsRemux),
  );
  const canUseHlsLib = useMemo(() => {
    try {
      return Hls.isSupported();
    } catch {
      return false;
    }
  }, []);
  const shouldUseHls = Boolean(
    !useInlineNative &&
      isRemuxedStream &&
      isStreamUrlReady &&
      !videoError &&
      !hlsFallbackToMse &&
      (canUseHlsLib ||
        (typeof document !== 'undefined' &&
          Boolean(document.createElement('video').canPlayType('application/vnd.apple.mpegurl')))),
  );
  const mseCtor = useMemo(() => getMseConstructor(), []);
  const shouldUseMse = Boolean(
    !useInlineNative &&
      isRemuxedStream &&
      !shouldUseHls &&
      resolvedVideoSrc &&
      !videoError &&
      mseCtor &&
      mseDisabledForSrc !== resolvedVideoSrc,
  );

  const getExpectedTime = () => {
    const nowServer = Date.now() + serverOffsetMs;
    if (!room.playback.isPlaying) return Math.max(0, room.playback.currentTime);
    const elapsed = Math.max(0, (nowServer - room.playback.updatedAt) / 1000);
    return Math.max(0, room.playback.currentTime + elapsed * room.playback.playbackRate);
  };

  const getEffectiveVideoTime = () => {
    if (useInlineNative) return inlinePosRef.current;
    if (!videoRef.current) return displayTime;
    const raw = Number.isFinite(videoRef.current.currentTime) ? videoRef.current.currentTime : 0;
    return isRemuxedStream ? seekBaseRef.current + raw : raw;
  };

  // Reset per-video state when switching sources/URLs
  useEffect(() => {
    setAutoplayBlocked(false);
    setVideoError(null);
    setErrorCode(null);
    setYtError(null);
    setIsBuffering(false);
    setDuration(0);
    setProbeDone(false);
    setNeedsRemux(false);
    setFileNameHint('');
    setAudioTracks([]);
    setSubtitleTracks([]);
    setNativeAudioTracks([]);
    setInlineAudioTracks([]);
    setInlineSubtitleTracks([]);
    setInlinePosSec(0);
    inlinePosRef.current = 0;
    setInlineIsPlaying(false);
    setSelectedAudioIndex(0);
    setUseServerStream(false);
    setForceTranscode(false);
    setHlsFallbackToMse(false);
    setMseDisabledForSrc(null);
    setSeekBaseSec(0);
    seekBaseRef.current = 0;
    setStreamReloadKey(0);
    setActiveSubtitleKey('off');
    setSubtitleCues([]);
    setSubtitleError(null);
    setSubtitleOffsetSec(0);
    setActiveCueText('');
    setOpenMenu('none');
    setDriveTicketState(null);
    setDriveConnectMsg(null);
    savedResumeSecRef.current = 0;
    silentRefreshAttemptedRef.current = false;
    streamAutoRetryRef.current = 0;
  }, [room.mediaUrl, room.sourceType]);

  useEffect(() => {
    driveFileIdRef.current = driveFileId;
  }, [driveFileId]);

  // Proactively refresh Google Drive token ~4 min before real expiry while watching long movies
  useEffect(() => {
    if (!driveFileId || !driveAuth.connected || !driveAuth.expiresAt) return;
    const msUntilRefresh = driveAuth.expiresAt - Date.now() - 4 * 60 * 1000;
    const delay = Math.max(15_000, msUntilRefresh);
    const timer = window.setTimeout(() => {
      if (inlinePosRef.current > 0) {
        savedResumeSecRef.current = inlinePosRef.current;
      }
      void refreshGoogleDriveTokenSilent().then((res) => {
        if (res.ok) {
          silentRefreshAttemptedRef.current = false;
          // Also refresh the server-side stream ticket on web/HLS/MSE streams
          if (!inlineNativeCapable && driveFileIdRef.current) {
            const fId = driveFileIdRef.current;
            void createDriveStreamTicket(fId).then((tRes) => {
              if (tRes.ok && driveFileIdRef.current === fId) {
                setDriveTicketState({ fileId: fId, ticket: tRes.ticket });
              }
            });
          }
        }
      });
    }, delay);
    return () => window.clearTimeout(timer);
  }, [driveFileId, driveAuth.connected, driveAuth.expiresAt, inlineNativeCapable]);

  // Keep server-side Drive stream ticket fresh during long web/HLS/MSE watch parties (every 40 min)
  useEffect(() => {
    if (inlineNativeCapable || !driveFileId || !driveAuth.connected || !activeDriveTicket) return;
    const timer = window.setInterval(() => {
      void createDriveStreamTicket(driveFileId).then((res) => {
        if (res.ok) {
          setDriveTicketState({ fileId: driveFileId, ticket: res.ticket });
        }
      });
    }, 40 * 60 * 1000);
    return () => window.clearInterval(timer);
  }, [inlineNativeCapable, driveFileId, driveAuth.connected, activeDriveTicket]);

  // Toggle WebView transparency class only while inline native ExoPlayer is mounted
  useEffect(() => {
    if (!useInlineNative) return;
    document.documentElement.classList.add('rk-inline-video');
    return () => {
      document.documentElement.classList.remove('rk-inline-video');
    };
  }, [useInlineNative]);

  // Reset native fullscreen on unmount
  useEffect(() => {
    if (!inlineNativeCapable) return;
    return () => {
      setInlinePlayerFullscreen(false);
      destroyInlinePlayer();
      document.documentElement.classList.remove('rk-inline-video');
    };
  }, [inlineNativeCapable]);

  const inFullscreen = (useInlineNative && isNativeFullscreen) || isWebFullscreen;

  const clearFsHideTimer = () => {
    if (fsHideTimerRef.current !== null) {
      window.clearTimeout(fsHideTimerRef.current);
      fsHideTimerRef.current = null;
    }
  };

  const scheduleFsAutoHide = () => {
    clearFsHideTimer();
    if (!inFullscreen || !playbackRef.current.isPlaying || openMenu !== 'none' || isScrubbingRef.current) {
      return;
    }
    fsHideTimerRef.current = window.setTimeout(() => {
      if (playbackRef.current.isPlaying && !isScrubbingRef.current) {
        setFsControlsVisible(false);
      }
    }, 4000);
  };

  const touchFsControls = () => {
    if (!inFullscreen) return;
    setFsControlsVisible(true);
    scheduleFsAutoHide();
  };

  const exitFullscreenAll = () => {
    clearFsHideTimer();
    if (isNativeFullscreen) {
      setIsNativeFullscreen(false);
      setInlinePlayerFullscreen(false);
    }
    if (isWebFullscreen) {
      setIsWebFullscreen(false);
    }
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => undefined);
    }
  };

  // Sync fullscreen class, parent visibility, Android Back button, and DOM fullscreenchange
  useEffect(() => {
    onFullscreenChangeRef.current?.(inFullscreen);
    document.documentElement.classList.toggle('rk-video-fullscreen', inFullscreen);
    const win = window as unknown as { __rocketExitPlayerFullscreen?: () => boolean };
    if (inFullscreen) {
      // Snapshot existing messages so only NEW messages scroll across the bottom ticker
      seenMsgIdsRef.current = new Set(room.messages.map((m) => m.id));
      setTickerItems([]);
      setFsControlsVisible(true);
      scheduleFsAutoHide();
      win.__rocketExitPlayerFullscreen = () => {
        if (openMenu !== 'none') {
          setOpenMenu('none');
          return true;
        }
        exitFullscreenAll();
        return true;
      };
    } else {
      clearFsHideTimer();
      setTickerItems([]);
      if (win.__rocketExitPlayerFullscreen) {
        delete win.__rocketExitPlayerFullscreen;
      }
    }
    return () => {
      if (win.__rocketExitPlayerFullscreen) {
        delete win.__rocketExitPlayerFullscreen;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inFullscreen]);

  // Ensure fullscreen class and parent state reset cleanly on unmount
  useEffect(() => {
    return () => {
      clearFsHideTimer();
      document.documentElement.classList.remove('rk-video-fullscreen');
      onFullscreenChangeRef.current?.(false);
    };
  }, []);

  // Keep fullscreen controls auto-hide synced when play/pause or menus change
  useEffect(() => {
    if (!inFullscreen) return;
    if (!room.playback.isPlaying || openMenu !== 'none') {
      clearFsHideTimer();
      setFsControlsVisible(true);
    } else if (fsControlsVisible) {
      scheduleFsAutoHide();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inFullscreen, room.playback.isPlaying, openMenu]);

  // Track OS / Esc exiting native DOM fullscreen
  useEffect(() => {
    const onFsChange = () => {
      if (!document.fullscreenElement && isWebFullscreen) {
        setIsWebFullscreen(false);
      }
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, [isWebFullscreen]);

  // Push NEW room chat messages to bottom left-to-right news ticker while watching fullscreen
  useEffect(() => {
    if (!inFullscreen) {
      seenMsgIdsRef.current = new Set(room.messages.map((m) => m.id));
      return;
    }
    const fresh: Array<{ id: string; senderName: string; text: string; durationSec: number; lane: 0 | 1 }> = [];
    for (const msg of room.messages) {
      if (seenMsgIdsRef.current.has(msg.id)) continue;
      seenMsgIdsRef.current.add(msg.id);
      if (msg.type !== 'text' || !msg.text?.trim()) continue;
      const cleanText = msg.text.trim().slice(0, 220);
      const lane = tickerLaneRef.current;
      tickerLaneRef.current = lane === 0 ? 1 : 0;
      const durationSec = Math.min(18, Math.max(9, 7 + cleanText.length * 0.14));
      fresh.push({
        id: msg.id,
        senderName: (msg.senderName || 'Friend').split(' ')[0],
        text: cleanText,
        durationSec,
        lane,
      });
    }
    if (fresh.length > 0) {
      setTickerItems((prev) => [...prev.slice(-3), ...fresh].slice(-4));
    }
  }, [inFullscreen, room.messages]);

  // Subscribe to inline native ExoPlayer state, tracks, and error events (refs prevent stale closures!)
  useEffect(() => {
    if (!inlineNativeCapable) return;
    return subscribeNativeInlineEvents((ev) => {
      if (ev.type === 'state') {
        inlinePosRef.current = ev.positionSec;
        setInlineIsPlaying(ev.isPlaying);
        setIsBuffering(ev.isBuffering);
        if (!isScrubbingRef.current) {
          setInlinePosSec(ev.positionSec);
          setDisplayTime(ev.positionSec);
        }
        if (ev.durationSec > 0) {
          setDuration(ev.durationSec);
        }
        // Smooth room clock drift correction while playing (cooldown prevents seek-stutter loops)
        const pb = playbackRef.current;
        if (
          pb.isPlaying &&
          ev.isPlaying &&
          !ev.isBuffering &&
          !isScrubbingRef.current &&
          !isRemoteSyncRef.current &&
          Date.now() - lastDriftSeekAtRef.current > 3000
        ) {
          const nowServer = Date.now() + serverOffsetRef.current;
          const elapsed = Math.max(0, (nowServer - pb.updatedAt) / 1000);
          const expected = Math.max(0, pb.currentTime + elapsed * pb.playbackRate);
          if (Math.abs(ev.positionSec - expected) > 2.2) {
            lastDriftSeekAtRef.current = Date.now();
            syncInlinePlayer({
              isPlaying: true,
              currentTimeSec: expected,
              playbackRate: pb.playbackRate,
              forceSeek: true,
            });
          }
        }
      } else if (ev.type === 'tracks') {
        setInlineAudioTracks(ev.audioTracks);
        setInlineSubtitleTracks(ev.subtitleTracks);
        const selAudio = ev.audioTracks.find((t) => t.selected);
        if (selAudio) {
          setSelectedAudioIndex(selAudio.groupIndex * 100 + selAudio.trackIndex);
        }
      } else if (ev.type === 'ended') {
        setIsBuffering(false);
        setInlineIsPlaying(false);
        if (canControlRef.current && playbackRef.current.isPlaying) {
          onSendPlaybackRef.current('pause', { currentTime: ev.durationSec || ev.positionSec });
        }
      } else if (ev.type === 'error') {
        if (ev.httpStatus === 401 && driveFileIdRef.current && !silentRefreshAttemptedRef.current) {
          silentRefreshAttemptedRef.current = true;
          const savedPos =
            inlinePosRef.current > 0
              ? inlinePosRef.current
              : Math.max(0, playbackRef.current.currentTime || 0);
          if (savedPos > 0) savedResumeSecRef.current = savedPos;
          const failedToken = lastDriveTokenRef.current;
          setIsBuffering(true);
          void refreshGoogleDriveTokenSilent().then((res) => {
            if (res.ok) {
              setVideoError(null);
              setErrorCode(null);
              setStreamReloadKey((k) => k + 1);
              return;
            }
            setIsBuffering(false);
            invalidateDriveToken(failedToken);
            setErrorCode('drive_auth_expired');
            setVideoError(ev.error);
            destroyInlinePlayer();
          });
          return;
        }
        setIsBuffering(false);
        if (ev.httpStatus === 401) {
          if (inlinePosRef.current > 0) savedResumeSecRef.current = inlinePosRef.current;
          invalidateDriveToken(lastDriveTokenRef.current);
          setErrorCode('drive_auth_expired');
        } else if (ev.httpStatus === 403) {
          setErrorCode('private');
        } else if (ev.httpStatus === 429) {
          setErrorCode('quota');
        } else {
          setErrorCode('unavailable');
        }
        setVideoError(ev.error);
        destroyInlinePlayer();
      }
    });
  }, [inlineNativeCapable]);

  // Mount & stream directly in inline native ExoPlayer on Android APK (no server hop, no "Fast Player" button)
  const driveTokenForMount = driveFileId && driveAuth.connected ? getDriveAccessToken() : null;
  useEffect(() => {
    lastDriveTokenRef.current = driveTokenForMount;
  }, [driveTokenForMount]);

  useEffect(() => {
    if (!useInlineNative) {
      if (inlineNativeCapable) {
        destroyInlinePlayer();
      }
      return;
    }

    let targetUrl = '';
    let authToken: string | null = null;
    if (driveFileId) {
      if (driveTokenForMount) {
        targetUrl = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(driveFileId)}?alt=media&acknowledgeAbuse=true&supportsAllDrives=true`;
        authToken = driveTokenForMount;
      } else {
        const params = new URLSearchParams();
        if (room.mediaUrl && /^https?:\/\//i.test(room.mediaUrl.trim())) {
          params.set('url', room.mediaUrl.trim());
        }
        const qs = params.toString();
        targetUrl = apiUrl(`/api/together/drive-stream/${driveFileId}${qs ? `?${qs}` : ''}`);
      }
    } else if (room.mediaUrl) {
      targetUrl = room.mediaUrl.startsWith('/') ? apiUrl(room.mediaUrl) : room.mediaUrl;
    }
    if (!targetUrl) return;

    setIsBuffering(true);
    setProbeLoading(false);
    setProbeDone(true);
    const startSec = savedResumeSecRef.current > 0 ? savedResumeSecRef.current : getExpectedTime();
    savedResumeSecRef.current = 0;
    inlinePosRef.current = startSec;
    setDisplayTime(startSec);
    mountInlinePlayer({
      url: targetUrl,
      authToken,
      startSec,
      isPlaying: isPlayingRef.current,
      playbackRate: room.playback.playbackRate,
    });
    setInlinePlayerMuted(muted);

    const syncRect = () => {
      const box = videoBoxRef.current;
      if (!box) return;
      const r = box.getBoundingClientRect();
      updateInlinePlayerBounds({
        left: r.left,
        top: r.top,
        width: r.width,
        height: r.height,
        visible: openMenu === 'none' || r.height > 0,
      });
    };
    syncRect();
    const raf = window.requestAnimationFrame(syncRect);
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(syncRect) : null;
    if (ro && videoBoxRef.current) ro.observe(videoBoxRef.current);
    window.addEventListener('resize', syncRect);
    window.addEventListener('scroll', syncRect, true);

    return () => {
      window.cancelAnimationFrame(raf);
      ro?.disconnect();
      window.removeEventListener('resize', syncRect);
      window.removeEventListener('scroll', syncRect, true);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    useInlineNative,
    inlineNativeCapable,
    driveFileId,
    driveTokenForMount,
    room.mediaUrl,
    streamReloadKey,
  ]);

  // Keep inline native ExoPlayer bounds pinned accurately on fullscreen or layout shifts
  useEffect(() => {
    if (!useInlineNative) return;
    const syncRect = () => {
      const box = videoBoxRef.current;
      if (!box) return;
      const r = box.getBoundingClientRect();
      updateInlinePlayerBounds({
        left: r.left,
        top: r.top,
        width: r.width,
        height: r.height,
        visible: true,
      });
    };
    syncRect();
    const t1 = window.setTimeout(syncRect, 120);
    const t2 = window.setTimeout(syncRect, 350);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, [useInlineNative, isNativeFullscreen]);

  // Short-segment HLS live transcode stream (2s chunks via hls.js on Chrome/web, native HLS on Safari)
  useEffect(() => {
    if (!shouldUseHls || useInlineNative) return;
    const videoEl = videoRef.current;
    if (!videoEl) return;

    let cancelled = false;
    let hlsInstance: Hls | null = null;
    const controller = new AbortController();
    let activeSessionId: string | null = null;

    const stopServerSession = (id: string | null) => {
      if (!id) return;
      if (hlsSessionIdRef.current === id) hlsSessionIdRef.current = null;
      void fetch(apiUrl(`/api/together/hls/${id}/stop`), {
        method: 'POST',
        keepalive: true,
      }).catch(() => undefined);
    };

    const runHls = async () => {
      setIsBuffering(true);
      const prevSession = hlsSessionIdRef.current;
      hlsSessionIdRef.current = null;

      let resp: Response;
      try {
        resp = await fetch(apiUrl('/api/together/hls/start'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            sourceType: room.sourceType,
            mediaUrl: room.mediaUrl,
            ticket: activeDriveTicket || undefined,
            audioIndex: selectedAudioIndex,
            startSec: seekBaseSec,
            quality: streamQuality,
            forceTranscode,
            replaceSessionId: prevSession || undefined,
          }),
        });
      } catch (err) {
        if (cancelled || (err instanceof Error && err.name === 'AbortError')) return;
        setHlsFallbackToMse(true);
        return;
      }

      if (cancelled) {
        const d = (await resp.json().catch(() => null)) as { sessionId?: string } | null;
        if (d?.sessionId) stopServerSession(d.sessionId);
        return;
      }

      if (resp.status === 404 || resp.status === 501) {
        setHlsFallbackToMse(true);
        return;
      }

      const data = (await resp.json().catch(() => null)) as {
        ok?: boolean;
        sessionId?: string;
        playlistUrl?: string;
        error?: string;
        errorCode?: string;
      } | null;

      if (!resp.ok || !data?.ok || !data.sessionId || !data.playlistUrl) {
        if (resp.status === 401 || data?.errorCode === 'drive_auth_expired') {
          invalidateDriveToken();
          setDriveTicketState(null);
        }
        setIsBuffering(false);
        setErrorCode(data?.errorCode || 'unavailable');
        setVideoError(data?.error || 'Could not start the video stream. Tap Retry.');
        return;
      }

      activeSessionId = data.sessionId;
      hlsSessionIdRef.current = data.sessionId;
      const fullPlaylistUrl = apiUrl(data.playlistUrl);

      // Prefer hls.js when supported for reliable buffering, retries, and instant startup on Chrome/Android
      if (canUseHlsLib) {
        const hls = new Hls({
          startPosition: 0,
          maxBufferLength: 60,
          maxMaxBufferLength: 120,
          backBufferLength: 90,
          fragLoadingMaxRetry: 6,
          levelLoadingMaxRetry: 6,
          manifestLoadingMaxRetry: 3,
          manifestLoadingTimeOut: 25_000,
          fragLoadingTimeOut: 20_000,
          lowLatencyMode: false,
        });
        hlsInstance = hls;

        hls.on(Hls.Events.MANIFEST_PARSED, () => {
          if (cancelled) return;
          setVideoError(null);
          setErrorCode(null);
          setIsBuffering(false);
          if (isPlayingRef.current || resumeAfterReloadRef.current) {
            resumeAfterReloadRef.current = false;
            safePlayVideo(videoEl, false);
          }
        });

        let mediaRecoveries = 0;
        let networkRecoveries = 0;
        hls.on(Hls.Events.ERROR, (_event, errData) => {
          if (cancelled || !errData.fatal) return;
          if (errData.type === Hls.ErrorTypes.NETWORK_ERROR && networkRecoveries < 4) {
            networkRecoveries += 1;
            hls.startLoad();
            return;
          }
          if (errData.type === Hls.ErrorTypes.MEDIA_ERROR && mediaRecoveries < 2) {
            mediaRecoveries += 1;
            hls.recoverMediaError();
            return;
          }
          // Check if playlist returned a structured JSON error from the server
          if (errData.response?.code && errData.response.code >= 400) {
            stopServerSession(activeSessionId);
            setIsBuffering(false);
            setErrorCode('unavailable');
            setVideoError('Could not load this Google Drive stream. Tap Retry or try lowering quality to 480p.');
            return;
          }
          setHlsFallbackToMse(true);
        });

        hls.loadSource(fullPlaylistUrl);
        hls.attachMedia(videoEl);
        return;
      }

      // Safari macOS / iOS native HLS: pre-fetch once so server errors surface cleanly before attaching <video>
      try {
        const probeResp = await fetch(fullPlaylistUrl, { signal: controller.signal });
        if (cancelled) return;
        if (!probeResp.ok) {
          const errJson = (await probeResp.json().catch(() => null)) as { error?: string; errorCode?: string } | null;
          if (probeResp.status === 401 || errJson?.errorCode === 'drive_auth_expired') {
            invalidateDriveToken();
            setDriveTicketState(null);
          }
          setIsBuffering(false);
          setErrorCode(errJson?.errorCode || 'unavailable');
          setVideoError(errJson?.error || 'Could not start the video stream. Tap Retry.');
          return;
        }
      } catch (err) {
        if (cancelled || (err instanceof Error && err.name === 'AbortError')) return;
        setHlsFallbackToMse(true);
        return;
      }

      videoEl.src = fullPlaylistUrl;
      videoEl.load();
      if (isPlayingRef.current || resumeAfterReloadRef.current) {
        resumeAfterReloadRef.current = false;
        safePlayVideo(videoEl, false);
      }
    };

    void runHls();

    return () => {
      cancelled = true;
      controller.abort();
      if (hlsInstance) {
        try {
          hlsInstance.destroy();
        } catch {
          // ignore
        }
      }
      if (activeSessionId) {
        stopServerSession(activeSessionId);
      }
    };
  }, [
    shouldUseHls,
    canUseHlsLib,
    room.sourceType,
    room.mediaUrl,
    activeDriveTicket,
    selectedAudioIndex,
    seekBaseSec,
    streamQuality,
    forceTranscode,
    streamReloadKey,
  ]);

  // Stream remuxed fMP4 through MediaSource/ManagedMediaSource so Safari plays chunked live transcodes natively
  useEffect(() => {
    if (!shouldUseMse || !mseCtor || !resolvedVideoSrc) return;
    const videoEl = videoRef.current;
    if (!videoEl) return;

    let cancelled = false;
    const controller = new AbortController();
    let objectUrl: string | null = null;
    let ms: MediaSource | null = null;
    let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;

    const sleep = (msWait: number) =>
      new Promise<void>((resolve) => {
        if (cancelled) {
          resolve();
          return;
        }
        const t = window.setTimeout(resolve, msWait);
        controller.signal.addEventListener(
          'abort',
          () => {
            window.clearTimeout(t);
            resolve();
          },
          { once: true },
        );
      });

    const waitForUpdateEnd = (sb: SourceBuffer) =>
      new Promise<void>((resolve, reject) => {
        if (!sb.updating) {
          resolve();
          return;
        }
        const onDone = () => {
          sb.removeEventListener('updateend', onDone);
          sb.removeEventListener('error', onErr);
          resolve();
        };
        const onErr = () => {
          sb.removeEventListener('updateend', onDone);
          sb.removeEventListener('error', onErr);
          reject(new Error('SourceBuffer error'));
        };
        sb.addEventListener('updateend', onDone);
        sb.addEventListener('error', onErr);
      });

    const run = async () => {
      setIsBuffering(true);
      let resp: Response;
      try {
        resp = await fetch(resolvedVideoSrc, { signal: controller.signal });
      } catch (err) {
        if (cancelled || (err instanceof Error && err.name === 'AbortError')) return;
        setIsBuffering(false);
        setErrorCode('unavailable');
        setVideoError('Could not reach the Rocket streaming server for this video. Check your connection and tap Retry.');
        return;
      }

      if (cancelled) {
        void resp.body?.cancel().catch(() => undefined);
        return;
      }

      const ct = (resp.headers.get('content-type') || '').toLowerCase();
      if (!resp.ok) {
        const data = (await resp.json().catch(() => null)) as { error?: string; errorCode?: string } | null;
        if (cancelled) return;
        if (resp.status === 401 || data?.errorCode === 'drive_auth_expired') {
          invalidateDriveToken();
          setDriveTicketState(null);
        }
        setIsBuffering(false);
        setErrorCode(data?.errorCode || 'unavailable');
        setVideoError(data?.error || `Google Drive stream failed (HTTP ${resp.status}). Tap Retry or upload the video directly.`);
        return;
      }

      if (!resp.body || ct.includes('text/html') || ct.includes('application/json')) {
        void resp.body?.cancel().catch(() => undefined);
        setIsBuffering(false);
        setErrorCode('decode');
        setVideoError('Google Drive did not return a playable video stream. Connect Google Drive or pick an MP4 file.');
        return;
      }

      reader = resp.body.getReader();

      // Accumulate init segment (ftyp + moov) and break immediately once the full moov box arrives
      let initBuf = new Uint8Array(0);
      while (!cancelled && initBuf.byteLength < 1024 * 1024) {
        const next = await reader.read();
        if (cancelled) return;
        if (next.done) break;
        if (next.value && next.value.byteLength > 0) {
          initBuf = concatUint8(initBuf, next.value);
          if (findAsciiBox(initBuf, 'moof') >= 0) {
            break;
          }
          const moovIdx = findAsciiBox(initBuf, 'moov');
          if (moovIdx >= 4) {
            const moovSize =
              ((initBuf[moovIdx - 4] << 24) >>> 0) +
              (initBuf[moovIdx - 3] << 16) +
              (initBuf[moovIdx - 2] << 8) +
              initBuf[moovIdx - 1];
            const moovEnd = moovIdx - 4 + moovSize;
            if (moovSize >= 8 && initBuf.byteLength >= moovEnd) {
              break;
            }
          }
        }
      }

      if (cancelled) return;
      if (initBuf.byteLength < 64) {
        setIsBuffering(false);
        setErrorCode('decode');
        setVideoError('The server returned an empty video stream. Tap Retry or try uploading the video directly.');
        return;
      }

      const mime = detectFmp4Mime(initBuf, mseCtor);
      if (!mime) {
        void reader.cancel().catch(() => undefined);
        if (!forceTranscode) {
          setForceTranscode(true);
          setStreamReloadKey((k) => k + 1);
          return;
        }
        setMseDisabledForSrc(resolvedVideoSrc);
        return;
      }

      ms = new mseCtor();
      if ('ManagedMediaSource' in window && videoEl.disableRemotePlayback !== undefined) {
        try {
          videoEl.disableRemotePlayback = true;
        } catch {
          // ignore
        }
      }
      objectUrl = URL.createObjectURL(ms);
      videoEl.src = objectUrl;

      await new Promise<void>((resolve, reject) => {
        if (!ms) {
          reject(new Error('No MediaSource'));
          return;
        }
        if (ms.readyState === 'open') {
          resolve();
          return;
        }
        const onOpen = () => {
          ms?.removeEventListener('sourceopen', onOpen);
          resolve();
        };
        const t = window.setTimeout(() => {
          ms?.removeEventListener('sourceopen', onOpen);
          reject(new Error('MediaSource open timeout'));
        }, 10_000);
        ms.addEventListener('sourceopen', () => {
          window.clearTimeout(t);
          onOpen();
        });
      });

      if (cancelled || !ms || ms.readyState !== 'open') return;

      let sb: SourceBuffer;
      try {
        sb = ms.addSourceBuffer(mime);
      } catch {
        void reader.cancel().catch(() => undefined);
        if (!forceTranscode) {
          setForceTranscode(true);
          setStreamReloadKey((k) => k + 1);
          return;
        }
        setMseDisabledForSrc(resolvedVideoSrc);
        return;
      }

      const appendChunk = async (chunk: Uint8Array) => {
        if (cancelled || !ms || ms.readyState !== 'open') return;
        await waitForUpdateEnd(sb);
        if (cancelled || ms.readyState !== 'open') return;
        const copy = new Uint8Array(chunk.byteLength);
        copy.set(chunk);
        try {
          sb.appendBuffer(copy);
        } catch (err) {
          if (err instanceof DOMException && err.name === 'QuotaExceededError') {
            const evictEnd = Math.max(0, videoEl.currentTime - 15);
            if (evictEnd > 0.5 && sb.buffered.length > 0 && sb.buffered.start(0) < evictEnd) {
              try {
                sb.remove(0, evictEnd);
                await waitForUpdateEnd(sb);
                if (!cancelled && ms.readyState === 'open') {
                  sb.appendBuffer(copy);
                }
              } catch {
                // ignore eviction failure
              }
            }
          } else {
            throw err;
          }
        }
        await waitForUpdateEnd(sb);
      };

      try {
        await appendChunk(initBuf);
        if (durationRef.current > 0 && Number.isFinite(durationRef.current) && ms.readyState === 'open') {
          try {
            ms.duration = durationRef.current;
          } catch {
            // ignore
          }
        }
      } catch {
        void reader.cancel().catch(() => undefined);
        if (!cancelled) {
          if (!forceTranscode) {
            setForceTranscode(true);
            setStreamReloadKey((k) => k + 1);
            return;
          }
          setIsBuffering(false);
          setErrorCode('decode');
          setVideoError('Could not initialize playback for this video stream. Tap Retry or try uploading an MP4 (H.264/AAC) copy.');
        }
        return;
      }

      const getBufferedAhead = (ranges: TimeRanges, nowTime: number): number => {
        for (let i = 0; i < ranges.length; i++) {
          const s = ranges.start(i);
          const e = ranges.end(i);
          if (nowTime >= s - 0.15 && nowTime <= e + 0.05) {
            return Math.max(0, e - nowTime);
          }
        }
        return 0;
      };

      const ensurePlayheadInBuffer = () => {
        if (cancelled || sb.buffered.length === 0) return;
        const firstStart = sb.buffered.start(0);
        const firstEnd = sb.buffered.end(0);
        if (videoEl.currentTime < firstStart - 0.05 && firstEnd > firstStart) {
          try {
            videoEl.currentTime = firstStart;
          } catch {
            // ignore
          }
        }
        if ((isPlayingRef.current || resumeAfterReloadRef.current) && videoEl.paused && firstEnd - videoEl.currentTime > 0.2) {
          resumeAfterReloadRef.current = false;
          safePlayVideo(videoEl, false);
        }
      };

      // Concurrent network reader + coalesced MSE append loop:
      // keeps the download pipe saturated while cutting SourceBuffer overhead ~15x
      let lastEvictAt = 0;
      let snappedInitialStart = false;
      const pendingChunks: Uint8Array[] = [];
      let pendingBytes = 0;
      let streamDone = false;
      let streamFailed = false;
      let wakePump: (() => void) | null = null;
      const signalPump = () => {
        if (wakePump) {
          const fn = wakePump;
          wakePump = null;
          fn();
        }
      };

      const mergePending = (limitBytes: number): Uint8Array | null => {
        if (pendingChunks.length === 0) return null;
        let take = 0;
        let count = 0;
        while (count < pendingChunks.length && (count === 0 || take + pendingChunks[count].byteLength <= limitBytes)) {
          take += pendingChunks[count].byteLength;
          count++;
        }
        if (count === 1) {
          const single = pendingChunks.shift()!;
          pendingBytes -= single.byteLength;
          return single;
        }
        const merged = new Uint8Array(take);
        let offset = 0;
        for (let i = 0; i < count; i++) {
          const c = pendingChunks.shift()!;
          merged.set(c, offset);
          offset += c.byteLength;
        }
        pendingBytes -= take;
        return merged;
      };

      const pumpLoop = (async () => {
        const activeReader = reader!;
        while (!cancelled && !streamFailed) {
          // Keep up to 120s buffered ahead so +10s/+20s/+30s skips are instant 0ms RAM seeks
          while (!cancelled && !streamFailed && ms && ms.readyState === 'open') {
            const bufAhead = getBufferedAhead(sb.buffered, videoEl.currentTime);
            if (bufAhead < 120 && pendingBytes < 6 * 1024 * 1024) break;
            await sleep(250);
          }
          if (cancelled || streamFailed) break;
          let next: ReadableStreamReadResult<Uint8Array>;
          try {
            next = await activeReader.read();
          } catch {
            streamFailed = true;
            signalPump();
            break;
          }
          if (next.done) {
            streamDone = true;
            signalPump();
            break;
          }
          if (next.value && next.value.byteLength > 0) {
            pendingChunks.push(next.value);
            pendingBytes += next.value.byteLength;
            signalPump();
          }
        }
      })();

      ensurePlayheadInBuffer();
      if (sb.buffered.length > 0) snappedInitialStart = true;

      while (!cancelled && ms.readyState === 'open') {
        const bufAhead = getBufferedAhead(sb.buffered, videoEl.currentTime);
        const minBatch = bufAhead < 8 || streamDone ? 1 : bufAhead < 20 ? 64 * 1024 : 256 * 1024;
        if (pendingBytes < minBatch && !streamDone && !streamFailed) {
          await new Promise<void>((resolve) => {
            const t = window.setTimeout(() => {
              if (wakePump === onWake) wakePump = null;
              resolve();
            }, bufAhead < 8 ? 10 : 120);
            const onWake = () => {
              window.clearTimeout(t);
              resolve();
            };
            wakePump = onWake;
          });
          if (cancelled || ms.readyState !== 'open') break;
        }

        // Only evict old played data when we have comfortable buffer ahead (keep 90s behind for instant -10s/-20s rewinds)
        const now = Date.now();
        if (
          now - lastEvictAt > 10_000 &&
          videoEl.currentTime > 120 &&
          bufAhead > 20 &&
          sb.buffered.length > 0 &&
          !sb.updating
        ) {
          const evictEnd = videoEl.currentTime - 90;
          if (sb.buffered.start(0) < evictEnd) {
            lastEvictAt = now;
            try {
              sb.remove(0, evictEnd);
              await waitForUpdateEnd(sb);
            } catch {
              // ignore
            }
          }
        }

        const batch = mergePending(1024 * 1024);
        if (batch && batch.byteLength > 0) {
          try {
            await appendChunk(batch);
            if (!snappedInitialStart && sb.buffered.length > 0) {
              snappedInitialStart = true;
              ensurePlayheadInBuffer();
            } else if (bufAhead < 1 && isPlayingRef.current && videoEl.paused) {
              safePlayVideo(videoEl, false);
            }
          } catch {
            if (!cancelled) {
              if (!forceTranscode) {
                setForceTranscode(true);
                setStreamReloadKey((k) => k + 1);
                return;
              }
              setIsBuffering(false);
              setErrorCode('decode');
              setVideoError('Video decoding stopped on an unsupported segment. Tap Retry or upload an MP4 copy.');
            }
            break;
          }
        } else if (streamDone || streamFailed) {
          const bufferedEndLocal = sb.buffered.length > 0 ? sb.buffered.end(sb.buffered.length - 1) : 0;
          const bufferedEndAbs = seekBaseRef.current + bufferedEndLocal;
          const endedPrematurely =
            streamFailed || (durationRef.current > 15 && bufferedEndAbs < durationRef.current - 5);
          if (endedPrematurely && !cancelled && streamAutoRetryRef.current < 3) {
            // Let the user finish watching what is already buffered before seamlessly resuming
            while (!cancelled && ms.readyState === 'open') {
              const remain = bufferedEndLocal - videoEl.currentTime;
              if (remain <= 2.5) break;
              await sleep(400);
            }
            if (!cancelled) {
              streamAutoRetryRef.current += 1;
              const resumeAt = Math.max(0, bufferedEndAbs);
              resumeAfterReloadRef.current = isPlayingRef.current || !videoEl.paused;
              seekBaseRef.current = resumeAt;
              setSeekBaseSec(resumeAt);
              setStreamReloadKey((k) => k + 1);
              break;
            }
          }
          try {
            await waitForUpdateEnd(sb);
            if (!cancelled && ms.readyState === 'open') {
              ms.endOfStream();
            }
          } catch {
            // ignore
          }
          break;
        }
      }
      await pumpLoop;
    };

    void run().catch(() => {
      if (!cancelled) {
        setMseDisabledForSrc(resolvedVideoSrc);
      }
    });

    return () => {
      cancelled = true;
      controller.abort();
      if (reader) {
        void reader.cancel().catch(() => undefined);
      }
      if (objectUrl) {
        try {
          if (videoEl.src === objectUrl) {
            videoEl.removeAttribute('src');
            videoEl.load();
          }
        } catch {
          // ignore
        }
        URL.revokeObjectURL(objectUrl);
      }
    };
  }, [shouldUseMse, mseCtor, resolvedVideoSrc, forceTranscode]);

  // Discover real audio language tracks, subtitles, duration & codec compatibility via ffprobe
  const [probeRetryTick, setProbeRetryTick] = useState(0);
  useEffect(() => {
    if (!canProbeTracks || activeScreenStream) {
      setProbeDone(true);
      return;
    }
    let cancelled = false;
    const controller = new AbortController();
    setProbeLoading(true);
    setVideoError(null);
    setErrorCode(null);

    const runProbe = async () => {
      let ticketForCall: string | null = null;
      if (driveFileId && driveAuth.connected) {
        const ticketRes = await createDriveStreamTicket(driveFileId);
        if (cancelled) return;
        if (ticketRes.ok) {
          ticketForCall = ticketRes.ticket;
          setDriveTicketState({ fileId: driveFileId, ticket: ticketRes.ticket });
        } else if (ticketRes.code === 'drive_auth_expired') {
          setDriveTicketState(null);
          setErrorCode('drive_auth_expired');
          setVideoError(
            ticketRes.error || 'Your Google Drive connection expired. Tap Connect Google Drive to sign in again.',
          );
          setProbeDone(true);
          setProbeLoading(false);
          return;
        }
      } else {
        setDriveTicketState(null);
      }

      const params = new URLSearchParams({
        sourceType: room.sourceType,
        mediaUrl: room.mediaUrl,
      });
      if (ticketForCall) {
        params.set('ticket', ticketForCall);
      }
      const resp = await fetch(apiUrl(`/api/together/media-tracks?${params.toString()}`), {
        signal: controller.signal,
      });
      const data = (await resp.json().catch(() => null)) as {
        ok?: boolean;
        error?: string;
        errorCode?: string;
        fileName?: string;
        duration?: number;
        needsRemux?: boolean;
        ffmpegAvailable?: boolean;
        audioTracks?: MediaAudioTrack[];
        subtitleTracks?: MediaSubtitleTrack[];
      } | null;
      if (cancelled) return;
      if (!resp.ok || data?.ok === false) {
        if (resp.status === 401 || data?.errorCode === 'drive_auth_expired') {
          invalidateDriveToken();
          setDriveTicketState(null);
        }
        setErrorCode(data?.errorCode || 'unavailable');
        setVideoError(
          data?.error ||
            (room.sourceType === 'drive'
              ? 'Could not stream this Google Drive video. Make sure sharing is set to "Anyone with the link — Viewer".'
              : 'Could not read this video stream.'),
        );
        setProbeDone(true);
        return;
      }
      if (data) {
        const canRemux = data.ffmpegAvailable !== false;
        setFfmpegAvailable(canRemux);
        if (data.fileName) setFileNameHint(data.fileName);
        if (typeof data.duration === 'number' && data.duration > 0) setDuration(data.duration);
        const aTracks = Array.isArray(data.audioTracks) ? data.audioTracks : [];
        const sTracks = Array.isArray(data.subtitleTracks) ? data.subtitleTracks : [];
        setAudioTracks(aTracks);
        setSubtitleTracks(sTracks);
        const defaultAudio = aTracks.find((t) => t.isDefault) || aTracks[0];
        if (defaultAudio) setSelectedAudioIndex(defaultAudio.audioIndex);
        if (data.needsRemux && canRemux) {
          setNeedsRemux(true);
          setUseServerStream(true);
        }
      }
      setProbeDone(true);
    };

    void runProbe()
      .catch((err: unknown) => {
        if (cancelled) return;
        if (err instanceof Error && err.name === 'AbortError') return;
        // Let HTML5 video still attempt playback if metadata probe fails transiently
        setProbeDone(true);
      })
      .finally(() => {
        if (!cancelled) setProbeLoading(false);
      });

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [canProbeTracks, room.sourceType, room.mediaUrl, driveFileId, driveAuth.connected, activeScreenStream, probeRetryTick]);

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
        if (name === 'AbortError') return;
        if (fromUserGesture && !video.muted) {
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
            });
          return;
        }
        if (name === 'NotAllowedError') {
          setAutoplayBlocked(true);
        }
      });
  };

  // Attach live WebRTC screen stream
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
      if (ytPlayerRef.current && loadedYtVideoIdRef.current === ytId) return;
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
          cc_load_policy: 0,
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
            if (room.playback.isPlaying) e.target.playVideo();
            else e.target.pauseVideo();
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

  useEffect(() => {
    return () => {
      if (ytPlayerRef.current) {
        ytPlayerRef.current.destroy();
        ytPlayerRef.current = null;
      }
    };
  }, []);

  const isTimeBufferedLocally = (v: HTMLVideoElement, targetSec: number): boolean => {
    const localTarget = isRemuxedStream ? targetSec - seekBaseRef.current : targetSec;
    if (localTarget < 0) return false;
    const buffered = v.buffered;
    for (let i = 0; i < buffered.length; i++) {
      if (localTarget >= buffered.start(i) + 0.05 && localTarget <= buffered.end(i) - 0.15) {
        return true;
      }
    }
    return false;
  };

  // Seek helper for both direct MP4 and server remuxed streams
  const seekHtml5To = (targetSec: number, keepPlaying: boolean) => {
    const safeTarget = Math.max(0, targetSec);
    const v = videoRef.current;

    if (isRemuxedStream) {
      // Fast path: if the target time is ALREADY buffered in RAM, seek instantly without
      // restarting ffmpeg or dropping the existing 60-second buffer!
      if (v && isTimeBufferedLocally(v, safeTarget)) {
        try {
          v.currentTime = safeTarget - seekBaseRef.current;
          setDisplayTime(safeTarget);
          setIsBuffering(false);
          if (keepPlaying && v.paused) safePlayVideo(v, true);
          return;
        } catch {
          // fall through to stream reload
        }
      }
      streamAutoRetryRef.current = 0;
      resumeAfterReloadRef.current = keepPlaying;
      seekBaseRef.current = safeTarget;
      setSeekBaseSec(safeTarget);
      setDisplayTime(safeTarget);
      setIsBuffering(true);
      setStreamReloadKey((k) => k + 1);
      return;
    }
    if (!v) return;
    try {
      v.currentTime = safeTarget;
      setDisplayTime(safeTarget);
    } catch {
      // wait for metadata
    }
  };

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
      if (room.playback.isPlaying) player.playVideo();
      else player.pauseVideo();
      window.setTimeout(() => {
        isRemoteSyncRef.current = false;
      }, 450);
      return;
    }

    if (useInlineNative) {
      isRemoteSyncRef.current = true;
      const localTime = inlinePosRef.current;
      const forceSeek = Math.abs(localTime - targetTime) > (room.playback.isPlaying ? 1.5 : 0.5);
      if (forceSeek) {
        inlinePosRef.current = targetTime;
        setInlinePosSec(targetTime);
        setDisplayTime(targetTime);
        lastDriftSeekAtRef.current = Date.now();
      }
      syncInlinePlayer({
        isPlaying: room.playback.isPlaying,
        currentTimeSec: targetTime,
        playbackRate: room.playback.playbackRate,
        forceSeek,
      });
      window.setTimeout(() => {
        isRemoteSyncRef.current = false;
      }, 450);
      return;
    }

    if (videoRef.current && isHtml5Video && (resolvedVideoSrc || shouldUseHls)) {
      const v = videoRef.current;
      isRemoteSyncRef.current = true;
      const localTime = getEffectiveVideoTime();
      const threshold = room.playback.isPlaying ? 1.8 : 0.5;
      if (Math.abs(localTime - targetTime) > threshold && (!isRemuxedStream || Math.abs(localTime - targetTime) > 1.8)) {
        seekHtml5To(targetTime, room.playback.isPlaying);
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
    useInlineNative,
    resolvedVideoSrc,
    shouldUseHls,
  ]);

  // Smooth clock ticker + gentle drift correction + subtitle cue sync
  useEffect(() => {
    const timer = window.setInterval(() => {
      let currentSec = displayTime;
      if (ytPlayerRef.current && ytReady) {
        currentSec = ytPlayerRef.current.getCurrentTime?.() || 0;
        const dur = ytPlayerRef.current.getDuration?.() || 0;
        setDisplayTime(currentSec);
        if (dur > 0) setDuration(dur);
        const expected = getExpectedTime();
        if (room.playback.isPlaying && dur > 0 && Math.abs(currentSec - expected) > 2.5) {
          isRemoteSyncRef.current = true;
          ytPlayerRef.current.seekTo(expected, true);
          window.setTimeout(() => {
            isRemoteSyncRef.current = false;
          }, 400);
        }
      } else if (useInlineNative) {
        currentSec = isScrubbingRef.current ? displayTime : inlinePosRef.current;
      } else if (videoRef.current && isHtml5Video) {
        const v = videoRef.current;
        currentSec = getEffectiveVideoTime();
        setDisplayTime(currentSec);
        if (!isRemuxedStream && Number.isFinite(v.duration) && v.duration > 0) {
          setDuration(v.duration);
        }
        const expected = getExpectedTime();
        if (room.playback.isPlaying && !v.paused && Math.abs(currentSec - expected) > 2.5) {
          isRemoteSyncRef.current = true;
          if (!isRemuxedStream) {
            v.currentTime = expected;
          }
          window.setTimeout(() => {
            isRemoteSyncRef.current = false;
          }, 300);
        }
      } else {
        currentSec = getExpectedTime();
        setDisplayTime(currentSec);
      }

      if (subtitleCues.length > 0 && activeSubtitleKey !== 'off') {
        const t = currentSec - subtitleOffsetSec;
        const cue = subtitleCues.find((c) => t >= c.start && t <= c.end);
        setActiveCueText(cue ? cue.text : '');
      } else {
        setActiveCueText('');
      }
    }, 200);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    room.playback,
    ytReady,
    isHtml5Video,
    isRemuxedStream,
    useInlineNative,
    serverOffsetMs,
    subtitleCues,
    activeSubtitleKey,
    subtitleOffsetSec,
  ]);

  const handleTogglePlay = () => {
    if (!canControl) return;
    const willPlay = !room.playback.isPlaying;
    const current =
      ytPlayerRef.current && ytReady
        ? ytPlayerRef.current.getCurrentTime()
        : useInlineNative
          ? inlinePosRef.current
          : videoRef.current && isHtml5Video
            ? getEffectiveVideoTime()
            : displayTime;
    if (useInlineNative) {
      syncInlinePlayer({
        isPlaying: willPlay,
        currentTimeSec: current,
        playbackRate: room.playback.playbackRate,
        forceSeek: false,
      });
    } else if (willPlay && videoRef.current && isHtml5Video) {
      safePlayVideo(videoRef.current, true);
    }
    onSendPlayback(willPlay ? 'play' : 'pause', { currentTime: current });
  };

  const handleSeekBy = (deltaSec: number) => {
    if (!canControl) return;
    const base = useInlineNative ? inlinePosRef.current : displayTime;
    const next = Math.max(0, Math.min(duration > 0 ? duration : 86400, base + deltaSec));
    if (useInlineNative) {
      inlinePosRef.current = next;
      setInlinePosSec(next);
      setDisplayTime(next);
      lastDriftSeekAtRef.current = Date.now();
      syncInlinePlayer({
        isPlaying: room.playback.isPlaying,
        currentTimeSec: next,
        playbackRate: room.playback.playbackRate,
        forceSeek: true,
      });
    } else if (isHtml5Video) {
      seekHtml5To(next, room.playback.isPlaying);
    }
    onSendPlayback('seek', { currentTime: next });
  };

  const handleScrub = (nextSec: number) => {
    if (!canControl) return;
    isScrubbingRef.current = true;
    setDisplayTime(nextSec);
    if (useInlineNative) {
      return;
    }
    const v = videoRef.current;
    if (isHtml5Video && v && (!isRemuxedStream || isTimeBufferedLocally(v, nextSec))) {
      try {
        v.currentTime = isRemuxedStream ? nextSec - seekBaseRef.current : nextSec;
      } catch {
        // wait for commit
      }
    }
  };

  const handleScrubCommit = (nextSec: number) => {
    if (!canControl) return;
    isScrubbingRef.current = false;
    if (useInlineNative) {
      inlinePosRef.current = nextSec;
      setInlinePosSec(nextSec);
      setDisplayTime(nextSec);
      lastDriftSeekAtRef.current = Date.now();
      syncInlinePlayer({
        isPlaying: room.playback.isPlaying,
        currentTimeSec: nextSec,
        playbackRate: room.playback.playbackRate,
        forceSeek: true,
      });
    } else if (isHtml5Video) {
      seekHtml5To(nextSec, room.playback.isPlaying);
    }
    onSendPlayback('seek', { currentTime: nextSec });
  };

  const handleToggleMute = () => {
    const next = !muted;
    setMuted(next);
    if (useInlineNative) setInlinePlayerMuted(next);
    if (videoRef.current) videoRef.current.muted = next;
    if (screenVideoRef.current) screenVideoRef.current.muted = next;
    if (ytPlayerRef.current && ytReady) {
      if (next) ytPlayerRef.current.mute();
      else ytPlayerRef.current.unMute();
    }
  };

  const handleVideoSurfaceTap = () => {
    if (openMenu !== 'none') {
      setOpenMenu('none');
      if (inFullscreen) scheduleFsAutoHide();
      return;
    }
    if (inFullscreen) {
      setFsControlsVisible((prev) => {
        const next = !prev;
        if (next) {
          clearFsHideTimer();
          if (playbackRef.current.isPlaying) {
            fsHideTimerRef.current = window.setTimeout(() => {
              if (playbackRef.current.isPlaying && !isScrubbingRef.current) {
                setFsControlsVisible(false);
              }
            }, 4000);
          }
        } else {
          clearFsHideTimer();
        }
        return next;
      });
      return;
    }
    handleTogglePlay();
  };

  const handleFullscreen = () => {
    if (useInlineNative) {
      const next = !isNativeFullscreen;
      setIsNativeFullscreen(next);
      setInlinePlayerFullscreen(next);
      setFsControlsVisible(true);
      return;
    }
    if (isWebFullscreen || document.fullscreenElement) {
      exitFullscreenAll();
      return;
    }
    setIsWebFullscreen(true);
    setFsControlsVisible(true);
    const el = stageRef.current;
    if (el?.requestFullscreen) {
      void el.requestFullscreen().catch(() => {
        // Keep clean CSS fullscreen overlay even when browser blocks DOM requestFullscreen (e.g. iOS Safari)
      });
    }
  };

  const cycleSpeed = () => {
    if (!canControl) return;
    const idx = SPEED_OPTIONS.indexOf(room.playback.playbackRate);
    const nextRate = SPEED_OPTIONS[(idx + 1) % SPEED_OPTIONS.length];
    if (useInlineNative) {
      syncInlinePlayer({
        isPlaying: room.playback.isPlaying,
        currentTimeSec: inlinePosRef.current,
        playbackRate: nextRate,
        forceSeek: false,
      });
    }
    onSendPlayback('rate', { playbackRate: nextRate });
  };

  const toggleStreamQuality = () => {
    const next: '480p' | '720p' = streamQuality === '480p' ? '720p' : '480p';
    try {
      window.localStorage.setItem('rocket_stream_quality', next);
    } catch {
      // ignore
    }
    const resumeTime = getEffectiveVideoTime();
    const wasPlaying = room.playback.isPlaying || Boolean(videoRef.current && !videoRef.current.paused);
    streamAutoRetryRef.current = 0;
    resumeAfterReloadRef.current = wasPlaying;
    seekBaseRef.current = resumeTime;
    setSeekBaseSec(resumeTime);
    setHlsFallbackToMse(false);
    setStreamQuality(next);
    setIsBuffering(true);
    setStreamReloadKey((k) => k + 1);
  };

  const handleSelectAudioTrack = (trackIndex: number) => {
    setOpenMenu('none');
    if (nativeAudioTracks.length > 0 && audioTracks.length === 0 && videoRef.current) {
      const nativeList = (videoRef.current as unknown as { audioTracks?: ArrayLike<NativeAudioTrackLike> })
        .audioTracks;
      if (nativeList) {
        for (let i = 0; i < nativeList.length; i++) {
          nativeList[i].enabled = i === trackIndex;
        }
        setSelectedAudioIndex(trackIndex);
        return;
      }
    }
    if (!driveFileId && !localFilename) return;
    const resumeTime = getEffectiveVideoTime();
    const wasPlaying = room.playback.isPlaying || Boolean(videoRef.current && !videoRef.current.paused);
    streamAutoRetryRef.current = 0;
    resumeAfterReloadRef.current = wasPlaying;
    seekBaseRef.current = resumeTime;
    setSeekBaseSec(resumeTime);
    setSelectedAudioIndex(trackIndex);
    setUseServerStream(true);
    setIsBuffering(true);
    setVideoError(null);
    setStreamReloadKey((k) => k + 1);
  };

  const handleSelectInlineAudio = (track: NativeInlineTrack) => {
    setOpenMenu('none');
    selectInlineAudioTrack(track.groupIndex, track.trackIndex);
    setSelectedAudioIndex(track.groupIndex * 100 + track.trackIndex);
  };

  const handleSelectInlineSubtitle = (track: NativeInlineTrack) => {
    setSubtitleError(null);
    setSubtitleCues([]);
    setActiveCueText('');
    setActiveSubtitleKey(`native:${track.groupIndex}:${track.trackIndex}`);
    selectInlineSubtitleTrack(track.groupIndex, track.trackIndex);
    setOpenMenu('none');
  };

  const handleSelectSubtitle = async (key: string) => {
    setSubtitleError(null);
    if (key === 'off') {
      setActiveSubtitleKey('off');
      setSubtitleCues([]);
      setActiveCueText('');
      if (useInlineNative) selectInlineSubtitleTrack(-1, -1);
      setOpenMenu('none');
      return;
    }
    if (key.startsWith('custom:')) {
      const id = key.slice('custom:'.length);
      const entry = customSubtitles.find((s) => s.id === id);
      if (entry) {
        setActiveSubtitleKey(key);
        setSubtitleCues(entry.cues);
        setOpenMenu('none');
      }
      return;
    }
    if (key.startsWith('embedded:')) {
      const subIndex = Number(key.slice('embedded:'.length));
      if (!Number.isInteger(subIndex)) return;
      setSubtitleLoading(true);
      setActiveSubtitleKey(key);
      setOpenMenu('none');
      try {
        const params = new URLSearchParams({
          sourceType: room.sourceType,
          mediaUrl: room.mediaUrl,
          subIndex: String(subIndex),
        });
        if (activeDriveTicket) {
          params.set('ticket', activeDriveTicket);
        }
        const resp = await fetch(apiUrl(`/api/together/subtitle-track?${params.toString()}`));
        if (!resp.ok) {
          const errJson = (await resp.json().catch(() => null)) as { error?: string } | null;
          throw new Error(errJson?.error || 'Could not load subtitle track.');
        }
        const vttText = await resp.text();
        const cues = parseSubtitlesToCues(vttText);
        if (cues.length === 0) {
          throw new Error('This subtitle track appears empty.');
        }
        setSubtitleCues(cues);
      } catch (err) {
        setSubtitleCues([]);
        setActiveSubtitleKey('off');
        setSubtitleError(err instanceof Error ? err.message : 'Subtitle track failed to load.');
      } finally {
        setSubtitleLoading(false);
      }
    }
  };

  const handleUploadSubtitleFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (subFileInputRef.current) subFileInputRef.current.value = '';
    if (!file) return;
    setSubtitleError(null);
    try {
      const text = await file.text();
      const cues = parseSubtitlesToCues(text);
      if (cues.length === 0) {
        setSubtitleError('No subtitle cues found. Make sure it is a valid .srt or .vtt file.');
        return;
      }
      const id = `local-${Date.now()}`;
      const label = file.name.replace(/\.(srt|vtt)$/i, '').slice(0, 48) || 'Custom Subtitles';
      setCustomSubtitles((prev) => [{ id, label, cues }, ...prev.slice(0, 5)]);
      if (useInlineNative) selectInlineSubtitleTrack(-1, -1);
      setActiveSubtitleKey(`custom:${id}`);
      setSubtitleCues(cues);
      setOpenMenu('none');

      // Best-effort upload to server in background for reference
      const token = await getIdTokenOrNull();
      if (token) {
        void fetch(apiUrl('/api/together/subtitles/upload'), {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'text/plain; charset=utf-8',
            'X-File-Name': encodeURIComponent(file.name),
          },
          body: text,
        }).catch(() => undefined);
      }
    } catch {
      setSubtitleError('Could not read the selected subtitle file.');
    }
  };

  const handleRetryVideo = () => {
    const resumeNow = getEffectiveVideoTime();
    if (resumeNow > 0) savedResumeSecRef.current = resumeNow;
    silentRefreshAttemptedRef.current = false;
    setVideoError(null);
    setErrorCode(null);
    setDriveConnectMsg(null);
    setHlsFallbackToMse(false);
    setIsBuffering(true);
    setProbeDone(false);
    setProbeRetryTick((t) => t + 1);
    setStreamReloadKey((k) => k + 1);
  };

  const handleConnectDrive = async () => {
    const resumeNow = inlinePosRef.current > 0 ? inlinePosRef.current : getEffectiveVideoTime();
    if (resumeNow > 0) savedResumeSecRef.current = resumeNow;
    setDriveConnecting(true);
    setDriveConnectMsg(null);
    try {
      const res = await connectGoogleDrive();
      if (!res.ok) {
        setDriveConnectMsg(res.error);
        return;
      }
      silentRefreshAttemptedRef.current = false;
      setVideoError(null);
      setErrorCode(null);
      setIsBuffering(true);
      setProbeDone(false);
      setProbeRetryTick((t) => t + 1);
      setStreamReloadKey((k) => k + 1);
    } finally {
      setDriveConnecting(false);
    }
  };

  const totalAudioChoices = useInlineNative
    ? inlineAudioTracks.length
    : audioTracks.length > 0
      ? audioTracks.length
      : nativeAudioTracks.length;
  const subtitlesActive =
    activeSubtitleKey !== 'off' &&
    (activeSubtitleKey.startsWith('native:') || subtitleCues.length > 0);
  const showLangSubControls = !activeScreenStream && isHtml5Video && hasMedia && !videoError;
  const shownTime = useInlineNative && !isScrubbingRef.current ? inlinePosSec : displayTime;
  const movieTitle = fileNameHint || room.mediaTitle || 'Rocket Player';

  return (
    <div
      ref={stageRef}
      className={
        inFullscreen
          ? `fixed inset-0 z-50 flex flex-col ${useInlineNative ? 'bg-transparent' : 'bg-[#07080F]'}`
          : `w-full shrink-0 flex flex-col ${useInlineNative ? 'bg-transparent' : 'bg-[#07080F]'}`
      }
    >
      {/* Video Stage */}
      <div
        ref={videoBoxRef}
        className={`relative flex items-center justify-center overflow-hidden ${
          inFullscreen ? 'w-full h-full' : 'aspect-video w-full'
        } ${useInlineNative ? 'bg-transparent' : 'bg-[#07080F]'}`}
      >
        {/* Hidden custom subtitle file picker */}
        <input
          ref={subFileInputRef}
          type="file"
          accept=".srt,.vtt,text/vtt,application/x-subrip"
          onChange={(e) => void handleUploadSubtitleFile(e)}
          className="hidden"
        />

        {activeScreenStream ? (
          <>
            <video
              ref={screenVideoRef}
              autoPlay
              playsInline
              muted={Boolean(localScreenStream) || muted}
              className="w-full h-full object-contain bg-black"
            />
            <div className="absolute top-2.5 left-2.5 flex items-center gap-2 px-2.5 py-1 rounded-full bg-black/75 border border-white/15 text-[11px] font-bold text-white">
              <span className="w-2 h-2 rounded-full bg-[#FF3E83] animate-pulse" />
              {localScreenStream ? 'Sharing live screen' : 'Live Friend Screen'}
            </div>
            {localScreenStream ? (
              <button
                type="button"
                onClick={onStopScreenShare}
                className="absolute top-2.5 right-2.5 inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-red-600/90 hover:bg-red-600 text-white text-[11px] font-bold shadow-lg cursor-pointer"
              >
                <MonitorStop size={13} /> Stop
              </button>
            ) : null}
          </>
        ) : ytId ? (
          <div className="relative w-full h-full">
            <div ref={ytHostRef} className="w-full h-full" />
            {ytError ? (
              <div className="absolute inset-0 bg-[#0B0D17]/95 p-5 flex flex-col items-center justify-center gap-3 text-center text-white">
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
        ) : isHtml5Video ? (
          <>
            {useInlineNative ? (
              <div
                className="w-full h-full bg-transparent cursor-pointer"
                onClick={handleVideoSurfaceTap}
              />
            ) : (resolvedVideoSrc || shouldUseHls) && !videoError ? (
              <video
                key={isRemuxedStream && !shouldUseHls ? `${resolvedVideoSrc}` : room.mediaUrl}
                ref={videoRef}
                src={shouldUseHls || shouldUseMse ? undefined : resolvedVideoSrc}
                playsInline
                preload="auto"
                muted={muted}
                className="w-full h-full object-contain bg-[#07080F]"
                onWaiting={() => setIsBuffering(true)}
                onPlaying={() => setIsBuffering(false)}
                onCanPlay={() => setIsBuffering(false)}
                onLoadedMetadata={() => {
                  const v = videoRef.current;
                  if (!v) return;
                  setVideoError(null);
                  setErrorCode(null);
                  setIsBuffering(false);
                  if (!isRemuxedStream && Number.isFinite(v.duration) && v.duration > 0) {
                    setDuration(v.duration);
                  }
                  // Check native HTML5 audioTracks (Safari / supported WebViews)
                  const nativeList = (v as unknown as { audioTracks?: ArrayLike<NativeAudioTrackLike> })
                    .audioTracks;
                  if (nativeList && nativeList.length > 0) {
                    const items: Array<{ index: number; label: string }> = [];
                    for (let i = 0; i < nativeList.length; i++) {
                      const t = nativeList[i];
                      items.push({
                        index: i,
                        label: t.label || t.language || `Audio ${i + 1}`,
                      });
                    }
                    setNativeAudioTracks(items);
                  }
                  if (!isRemuxedStream) {
                    const target = getExpectedTime();
                    if (Math.abs(v.currentTime - target) > 1.2) {
                      isRemoteSyncRef.current = true;
                      try {
                        v.currentTime = target;
                      } catch {
                        // ignore
                      }
                      window.setTimeout(() => {
                        isRemoteSyncRef.current = false;
                      }, 350);
                    }
                  }
                  if (room.playback.isPlaying || resumeAfterReloadRef.current) {
                    resumeAfterReloadRef.current = false;
                    safePlayVideo(v, false);
                  }
                }}
                onError={(e) => {
                  const mediaErrCode = e.currentTarget.error?.code;
                  setAutoplayBlocked(false);
                  setIsBuffering(false);
                  // If HLS stream failed natively (e.g. Safari HLS quirk), fall back seamlessly to MSE fMP4
                  if (shouldUseHls) {
                    if (!forceTranscode) {
                      setForceTranscode(true);
                      setStreamReloadKey((k) => k + 1);
                      return;
                    }
                    setHlsFallbackToMse(true);
                    return;
                  }
                  // If MSE stream hit a decode error with copied H.264, retry once with safe libx264 transcode
                  if (shouldUseMse) {
                    if (!forceTranscode) {
                      setForceTranscode(true);
                      setStreamReloadKey((k) => k + 1);
                      return;
                    }
                    setErrorCode('decode');
                    setVideoError('Could not play this video stream even after live transcoding. Try an MP4 (H.264/AAC) copy or Screen Share.');
                    return;
                  }
                  if (localFilename && !useServerStream && !needsRemux && ffmpegAvailable) {
                    setNeedsRemux(true);
                    setUseServerStream(true);
                    setStreamReloadKey((k) => k + 1);
                    return;
                  }
                  setErrorCode('decode');
                  setVideoError(
                    room.sourceType === 'drive'
                      ? 'Could not play this Google Drive video stream. Checking stream details...'
                      : 'Could not decode this video link. Check that the link is a direct playable video or try another source.',
                  );
                  if (driveFileId && resolvedVideoSrc) {
                    const controller = new AbortController();
                    void fetch(resolvedVideoSrc, {
                      headers: { Range: 'bytes=0-1' },
                      signal: controller.signal,
                    })
                      .then(async (r) => {
                        const ct = (r.headers.get('content-type') || '').toLowerCase();
                        if (!r.ok) {
                          const data = (await r.json().catch(() => null)) as {
                            error?: string;
                            errorCode?: string;
                          } | null;
                          if (r.status === 401 || data?.errorCode === 'drive_auth_expired') {
                            invalidateDriveToken();
                            setDriveTicketState(null);
                          }
                          if (data?.error) {
                            if (data.errorCode) setErrorCode(data.errorCode);
                            setVideoError(data.error);
                          } else {
                            setVideoError(`Google Drive stream failed (HTTP ${r.status}). Tap Retry or try uploading the video directly.`);
                          }
                          return;
                        }
                        if (ct.includes('text/html') || ct.includes('application/json')) {
                          setVideoError('Google Drive returned a web page instead of a playable video stream. Connect your Google Drive account or pick an MP4 file.');
                          return;
                        }
                        const reader = r.body?.getReader();
                        if (reader) {
                          const first = await reader.read().catch(() => ({ done: true, value: undefined }));
                          void reader.cancel().catch(() => undefined);
                          controller.abort();
                          if (first.done || !first.value || first.value.byteLength === 0) {
                            setVideoError('The server returned an empty video stream for this Google Drive link. Tap Retry or upload the video directly.');
                            return;
                          }
                        }
                        // Real video bytes arrived but browser couldn't decode directly:
                        // only switch to server ffmpeg remux if ffmpeg is actually installed on the server.
                        if (!useServerStream && !needsRemux && ffmpegAvailable) {
                          setVideoError(null);
                          setErrorCode(null);
                          setNeedsRemux(true);
                          setUseServerStream(true);
                          setStreamReloadKey((k) => k + 1);
                          return;
                        }
                        if (!ffmpegAvailable) {
                          setVideoError(
                            'This video format or audio codec isn’t directly playable in this browser, and live transcoding isn’t available on the server. Try an MP4 (H.264/AAC) copy or Screen Share.',
                          );
                          return;
                        }
                        const errLabel =
                          mediaErrCode === 3
                            ? 'decode error (unsupported video/audio codec)'
                            : mediaErrCode === 2
                              ? 'network error while streaming'
                              : mediaErrCode === 4
                                ? 'unsupported video format'
                                : 'playback error';
                        setVideoError(`Could not play this Google Drive video (${errLabel}). Tap Retry or try uploading the video directly.`);
                      })
                      .catch((err: unknown) => {
                        if (err instanceof Error && err.name === 'AbortError') return;
                        setVideoError('Could not reach the Rocket streaming server for this Google Drive video. Check your connection and tap Retry.');
                      });
                  }
                }}
                onClick={handleVideoSurfaceTap}
              />
            ) : null}

            {/* Portrait Top-left subtle file/format pill */}
            {!inFullscreen && !videoError && (fileNameHint || isRemuxedStream) ? (
              <div className="pointer-events-none absolute top-2.5 left-2.5 max-w-[60%] truncate px-2 py-0.5 rounded-full bg-black/65 border border-white/10 text-[10px] font-semibold text-white/80">
                {fileNameHint || (isRemuxedStream ? 'HD Transmux' : '')}
              </div>
            ) : null}

            {/* Portrait Top-Right Overlay Actions */}
            {!inFullscreen ? (
              <div className="absolute top-2.5 right-2.5 z-20 flex items-center gap-1.5">
                {canScreenShare && !localScreenStream && !videoError ? (
                  <button
                    type="button"
                    onClick={() => void onStartScreenShare()}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-black/70 hover:bg-[#FF3E83]/90 border border-white/15 text-white text-[10px] font-bold shadow cursor-pointer backdrop-blur-sm whitespace-nowrap"
                    title="Share your screen live"
                  >
                    <MonitorPlay size={11} /> Share
                  </button>
                ) : null}
                {canControl && onClearMedia ? (
                  <button
                    type="button"
                    onClick={onClearMedia}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-black/75 hover:bg-red-600/90 border border-white/20 text-white text-[10px] font-bold shadow cursor-pointer backdrop-blur-sm whitespace-nowrap"
                    title="Remove video from room"
                  >
                    <Trash2 size={11} /> Remove
                  </button>
                ) : null}
              </div>
            ) : null}

            {/* Cinema Fullscreen Controls Overlay (Tap screen to hide / show!) */}
            {inFullscreen && !videoError ? (
              <div
                className={`pointer-events-none absolute inset-0 z-20 flex flex-col justify-between transition-opacity duration-200 ${
                  fsControlsVisible ? 'opacity-100' : 'opacity-0'
                }`}
              >
                {/* Top Fullscreen Bar */}
                <div
                  className="flex items-center justify-between gap-2 px-4 pt-3 pb-6 bg-gradient-to-b from-black/80 via-black/40 to-transparent"
                  style={{ paddingTop: 'calc(0.75rem + env(safe-area-inset-top, 0px))' }}
                >
                  <div className={`flex items-center gap-2.5 min-w-0 ${fsControlsVisible ? 'pointer-events-auto' : 'pointer-events-none'}`}>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        exitFullscreenAll();
                      }}
                      className="w-9 h-9 rounded-full bg-black/55 hover:bg-black/80 border border-white/15 flex items-center justify-center text-white cursor-pointer shrink-0 backdrop-blur-sm"
                      aria-label="Exit fullscreen"
                    >
                      <ArrowLeft size={18} />
                    </button>
                    <div className="min-w-0">
                      <div className="text-sm font-bold text-white truncate drop-shadow">
                        {movieTitle}
                      </div>
                      <div className="text-[10px] font-semibold text-white/75 flex items-center gap-1.5">
                        <span className="inline-block w-1.5 h-1.5 rounded-full bg-[#10B981]" />
                        {room.participants.length} watching ·{' '}
                        {room.controllerMode === 'everyone' ? 'Everyone controls' : 'Host controls'}
                      </div>
                    </div>
                  </div>
                  <div className={`flex items-center gap-1.5 shrink-0 ${fsControlsVisible ? 'pointer-events-auto' : 'pointer-events-none'}`}>
                    {canScreenShare && !localScreenStream ? (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          touchFsControls();
                          void onStartScreenShare();
                        }}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-black/55 hover:bg-[#FF3E83]/90 border border-white/15 text-white text-[11px] font-bold cursor-pointer backdrop-blur-sm"
                      >
                        <MonitorPlay size={12} /> Share
                      </button>
                    ) : null}
                    {canControl && onClearMedia ? (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          exitFullscreenAll();
                          onClearMedia();
                        }}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-black/55 hover:bg-red-600/90 border border-white/15 text-white text-[11px] font-bold cursor-pointer backdrop-blur-sm"
                      >
                        <Trash2 size={12} /> Remove
                      </button>
                    ) : null}
                  </div>
                </div>

                {/* Center Transport Controls: -10s | Play-Pause | +10s */}
                <div className="flex flex-col items-center justify-center gap-2.5">
                  <div
                    className={`flex items-center justify-center gap-7 sm:gap-10 ${
                      fsControlsVisible ? 'pointer-events-auto' : 'pointer-events-none'
                    }`}
                  >
                    <button
                      type="button"
                      disabled={!canControl}
                      onClick={(e) => {
                        e.stopPropagation();
                        handleSeekBy(-10);
                        touchFsControls();
                      }}
                      className="w-13 h-13 rounded-full bg-black/55 hover:bg-black/80 border border-white/25 text-white flex flex-col items-center justify-center cursor-pointer disabled:opacity-40 backdrop-blur-sm shadow-lg active:scale-95 transition-transform"
                      title="Back 10s"
                      aria-label="Back 10 seconds"
                    >
                      <RotateCcw size={20} />
                      <span className="text-[9px] font-extrabold leading-none -mt-0.5">10</span>
                    </button>

                    <button
                      type="button"
                      disabled={!canControl}
                      onClick={(e) => {
                        e.stopPropagation();
                        handleTogglePlay();
                        touchFsControls();
                      }}
                      className="w-16 h-16 rounded-full bg-[#7052FF]/92 hover:bg-[#7052FF] border border-white/30 text-white flex items-center justify-center cursor-pointer disabled:opacity-45 shadow-2xl active:scale-95 transition-transform"
                      title={room.playback.isPlaying ? 'Pause for everyone' : 'Play for everyone'}
                      aria-label={room.playback.isPlaying ? 'Pause' : 'Play'}
                    >
                      {room.playback.isPlaying ? (
                        <Pause size={28} fill="currentColor" />
                      ) : (
                        <Play size={28} fill="currentColor" className="ml-0.5" />
                      )}
                    </button>

                    <button
                      type="button"
                      disabled={!canControl}
                      onClick={(e) => {
                        e.stopPropagation();
                        handleSeekBy(10);
                        touchFsControls();
                      }}
                      className="w-13 h-13 rounded-full bg-black/55 hover:bg-black/80 border border-white/25 text-white flex flex-col items-center justify-center cursor-pointer disabled:opacity-40 backdrop-blur-sm shadow-lg active:scale-95 transition-transform"
                      title="Forward 10s"
                      aria-label="Forward 10 seconds"
                    >
                      <RotateCw size={20} />
                      <span className="text-[9px] font-extrabold leading-none -mt-0.5">10</span>
                    </button>
                  </div>
                  {!canControl ? (
                    <span className="px-2.5 py-0.5 rounded-full bg-black/60 border border-white/15 text-[10px] font-semibold text-white/85">
                      Host controls playback
                    </span>
                  ) : null}
                </div>

                {/* Bottom Fullscreen Scrubber & Utility Bar */}
                <div
                  className={`px-4 pt-6 pb-3 bg-gradient-to-t from-black/85 via-black/45 to-transparent space-y-2 ${
                    fsControlsVisible ? 'pointer-events-auto' : 'pointer-events-none'
                  }`}
                  style={{ paddingBottom: 'calc(0.75rem + env(safe-area-inset-bottom, 0px))' }}
                  onClick={(e) => e.stopPropagation()}
                >
                  {!activeScreenStream && duration > 0 ? (
                    <div className="flex items-center gap-2.5">
                      <span className="text-[11px] font-mono font-semibold tabular-nums text-white/95 shrink-0">
                        {formatPlaybackTime(shownTime)}
                      </span>
                      <input
                        type="range"
                        min={0}
                        max={Math.floor(duration)}
                        value={Math.min(Math.floor(shownTime), Math.floor(duration))}
                        disabled={!canControl}
                        onChange={(e) => {
                          handleScrub(Number(e.target.value));
                          touchFsControls();
                        }}
                        onMouseUp={(e) => {
                          handleScrubCommit(Number((e.target as HTMLInputElement).value));
                          touchFsControls();
                        }}
                        onTouchEnd={(e) => {
                          handleScrubCommit(Number((e.target as HTMLInputElement).value));
                          touchFsControls();
                        }}
                        className="flex-1 h-1.5 accent-[#7052FF] cursor-pointer disabled:cursor-not-allowed"
                      />
                      <span className="text-[11px] font-mono font-semibold tabular-nums text-white/80 shrink-0">
                        {formatPlaybackTime(duration)}
                      </span>
                    </div>
                  ) : null}

                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={!canControl}
                        onClick={() => {
                          cycleSpeed();
                          touchFsControls();
                        }}
                        className="px-2.5 py-1 rounded-full text-[11px] font-bold bg-white/15 hover:bg-white/25 text-white cursor-pointer disabled:opacity-40 backdrop-blur-sm"
                        title="Playback speed"
                      >
                        {room.playback.playbackRate}x
                      </button>
                      {isRemuxedStream && !useInlineNative ? (
                        <button
                          type="button"
                          onClick={() => {
                            toggleStreamQuality();
                            touchFsControls();
                          }}
                          className={`px-2.5 py-1 rounded-full text-[11px] font-bold cursor-pointer backdrop-blur-sm ${
                            streamQuality === '480p' ? 'bg-[#7052FF]/80 text-white' : 'bg-white/15 text-white'
                          }`}
                        >
                          {streamQuality}
                        </button>
                      ) : null}
                    </div>

                    <div className="flex items-center gap-1.5">
                      {showLangSubControls ? (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              clearFsHideTimer();
                              setOpenMenu((m) => (m === 'audio' ? 'none' : 'audio'));
                            }}
                            className={`relative w-8 h-8 rounded-full flex items-center justify-center cursor-pointer backdrop-blur-sm ${
                              openMenu === 'audio' ? 'bg-[#7052FF] text-white' : 'bg-white/15 hover:bg-white/25 text-white'
                            }`}
                            title="Audio Language"
                          >
                            <Languages size={14} />
                            {totalAudioChoices > 1 ? (
                              <span className="absolute -top-0.5 -right-0.5 w-3.5 h-3.5 rounded-full bg-[#7052FF] text-[8px] font-bold text-white flex items-center justify-center">
                                {totalAudioChoices}
                              </span>
                            ) : null}
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              clearFsHideTimer();
                              setOpenMenu((m) => (m === 'subtitles' ? 'none' : 'subtitles'));
                            }}
                            className={`w-8 h-8 rounded-full flex items-center justify-center cursor-pointer backdrop-blur-sm ${
                              subtitlesActive || openMenu === 'subtitles'
                                ? 'bg-[#7052FF] text-white'
                                : 'bg-white/15 hover:bg-white/25 text-white'
                            }`}
                            title="Subtitles (CC)"
                          >
                            <Subtitles size={14} />
                          </button>
                        </>
                      ) : null}

                      <button
                        type="button"
                        onClick={() => {
                          onSendPlayback('sync_request');
                          touchFsControls();
                        }}
                        className="w-8 h-8 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center cursor-pointer backdrop-blur-sm"
                        title="Sync with room clock"
                      >
                        <RefreshCw size={13} />
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          handleToggleMute();
                          touchFsControls();
                        }}
                        className="w-8 h-8 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center cursor-pointer backdrop-blur-sm"
                        title={muted ? 'Unmute' : 'Mute'}
                      >
                        {muted ? <VolumeX size={14} /> : <Volume2 size={14} />}
                      </button>

                      <button
                        type="button"
                        onClick={exitFullscreenAll}
                        className="w-8 h-8 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center cursor-pointer backdrop-blur-sm"
                        title="Exit fullscreen"
                      >
                        <Minimize size={14} />
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            ) : null}

            {/* Loading / Buffering Spinner */}
            {!videoError && (probeLoading || isBuffering || subtitleLoading || !isStreamUrlReady) ? (
              <div className="pointer-events-none absolute inset-0 z-10 flex flex-col items-center justify-center gap-2 bg-black/35">
                <Loader2 size={28} className="text-[#A78BFA] animate-spin" />
                <span className="text-[11px] font-semibold text-white/90 bg-black/60 px-2.5 py-0.5 rounded-full">
                  {subtitleLoading
                    ? 'Loading subtitles...'
                    : probeLoading || !isStreamUrlReady
                      ? room.sourceType === 'drive'
                        ? 'Connecting to Google Drive...'
                        : 'Loading video tracks...'
                      : 'Buffering...'}
                </span>
              </div>
            ) : null}

            {/* Clean Subtitle Cue Overlay (safe React text rendering — no HTML injection) */}
            {!videoError && activeCueText ? (
              <div
                className={`pointer-events-none absolute inset-x-3 flex justify-center z-10 transition-all duration-200 ${
                  inFullscreen ? (fsControlsVisible ? 'bottom-28' : 'bottom-11') : 'bottom-3'
                }`}
              >
                <div className="max-w-[92%] text-center whitespace-pre-line rounded-lg bg-black/78 px-3 py-1.5 text-[13px] sm:text-sm font-semibold text-white leading-snug shadow-lg backdrop-blur-[2px]">
                  {activeCueText}
                </div>
              </div>
            ) : null}

            {/* Subtle subtitle error toast */}
            {subtitleError && !videoError ? (
              <div className="absolute bottom-3 inset-x-4 z-20 flex items-center justify-between gap-2 rounded-xl bg-red-950/90 border border-red-500/40 px-3 py-1.5 text-[11px] text-red-100">
                <span className="truncate">{subtitleError}</span>
                <button
                  type="button"
                  onClick={() => setSubtitleError(null)}
                  className="shrink-0 cursor-pointer"
                >
                  <X size={13} />
                </button>
              </div>
            ) : null}

            {/* Clean Diagnostic Error Card (NO broken preview iframe, NO ugly background logo) */}
            {videoError ? (
              <div className="absolute inset-0 z-10 bg-[#0B0D18] p-5 flex flex-col items-center justify-center gap-3 text-center">
                <div className="w-10 h-10 rounded-full bg-red-500/15 border border-red-500/30 flex items-center justify-center text-red-400">
                  <AlertCircle size={20} />
                </div>
                <p className="text-xs text-slate-200 max-w-sm leading-relaxed">
                  {videoError}
                </p>
                {errorCode === 'private' ? (
                  <p className="text-[11px] text-slate-400 max-w-xs">
                    Tip: Connect your Google account below if you have access, or ask the owner to change Share → Anyone with the link.
                  </p>
                ) : errorCode === 'quota' ? (
                  <p className="text-[11px] text-slate-400 max-w-xs">
                    Connect your own Google Drive to stream past Google&apos;s anonymous 24h limit (friends never see your files).
                  </p>
                ) : errorCode === 'drive_auth_expired' ? (
                  <p className="text-[11px] text-slate-400 max-w-xs">
                    Your Google Drive session expired for security. Reconnect your account to keep streaming.
                  </p>
                ) : null}
                {driveConnectMsg ? (
                  <p className="text-[11px] text-amber-300 max-w-xs">{driveConnectMsg}</p>
                ) : null}
                <div className="flex flex-wrap items-center justify-center gap-2 pt-0.5">
                  {room.sourceType === 'drive' &&
                  (errorCode === 'quota' ||
                    errorCode === 'private' ||
                    errorCode === 'unavailable' ||
                    errorCode === 'drive_auth_expired') ? (
                    <button
                      type="button"
                      disabled={driveConnecting}
                      onClick={() => void handleConnectDrive()}
                      className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full text-xs font-semibold text-[#1F1F1F] bg-white border border-[#DADCE0] hover:bg-slate-50 cursor-pointer disabled:opacity-60"
                    >
                      {driveConnecting ? <Loader2 size={13} className="animate-spin text-slate-700" /> : <GoogleLogoMark size={14} />}
                      {driveAuth.connected ? 'Switch Google Account' : 'Connect Google Drive'}
                    </button>
                  ) : null}
                  {inFullscreen ? (
                    <button
                      type="button"
                      onClick={exitFullscreenAll}
                      className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full text-xs font-bold text-white bg-white/15 border border-white/25 cursor-pointer"
                    >
                      <Minimize size={12} /> Exit Fullscreen
                    </button>
                  ) : null}
                  <button
                    type="button"
                    onClick={handleRetryVideo}
                    className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full text-xs font-bold text-white cursor-pointer"
                    style={{ backgroundColor: 'var(--rk-accent)' }}
                  >
                    <RefreshCw size={12} /> Retry
                  </button>
                  {room.sourceType === 'drive' && isValidSafeUrl(room.mediaUrl) ? (
                    <a
                      href={room.mediaUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full text-xs font-bold text-white bg-white/12 border border-white/20"
                    >
                      Open Drive <ExternalLink size={12} />
                    </a>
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
                className="absolute inset-0 z-10 bg-black/60 flex flex-col items-center justify-center gap-2 text-white cursor-pointer"
              >
                <div className="w-14 h-14 rounded-full bg-[#7052FF] flex items-center justify-center shadow-xl">
                  <Play size={26} fill="currentColor" />
                </div>
                <span className="text-xs font-bold">Tap to join synchronized playback</span>
              </button>
            ) : null}
          </>
        ) : !hasMedia && room.sourceType !== 'screen_share' ? (
          <div className="p-6 text-center space-y-2 max-w-xs">
            <div className="text-white font-extrabold text-sm">No video playing right now</div>
            <p className="text-xs text-slate-300 leading-relaxed">
              Open <span className="font-bold text-white">Change Video</span> below to pick YouTube, upload a local video (MP4/MKV), or paste a public Google Drive link.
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
                ? 'Share your screen or browser tab so everyone in this room watches together in real time. DRM-protected streaming apps may show a black screen during capture.'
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

        {/* Audio Language / Subtitles Popover Sheet inside Video Stage */}
        {openMenu !== 'none' ? (
          <div
            className="absolute inset-0 z-40 bg-black/55 flex items-end justify-end p-2.5"
            onClick={() => setOpenMenu('none')}
          >
            <div
              className="w-64 max-w-[92%] max-h-[88%] rounded-2xl border border-white/15 bg-[#121422]/98 backdrop-blur-md text-white shadow-2xl overflow-hidden flex flex-col"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between px-3 py-2 border-b border-white/10">
                <span className="text-xs font-bold flex items-center gap-1.5">
                  {openMenu === 'audio' ? (
                    <>
                      <Languages size={14} className="text-[#A78BFA]" /> Audio Language
                    </>
                  ) : (
                    <>
                      <Subtitles size={14} className="text-[#A78BFA]" /> Subtitles (CC)
                    </>
                  )}
                </span>
                <button
                  type="button"
                  onClick={() => setOpenMenu('none')}
                  className="p-0.5 text-slate-400 hover:text-white cursor-pointer"
                >
                  <X size={14} />
                </button>
              </div>

              <div className="overflow-y-auto p-1.5 space-y-1 text-xs">
                {openMenu === 'audio' ? (
                  useInlineNative && inlineAudioTracks.length > 0 ? (
                    inlineAudioTracks.map((track) => (
                      <button
                        key={`${track.groupIndex}:${track.trackIndex}`}
                        type="button"
                        onClick={() => handleSelectInlineAudio(track)}
                        className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl text-left cursor-pointer ${
                          track.selected ? 'bg-[#7052FF]/30 text-white' : 'hover:bg-white/10 text-slate-200'
                        }`}
                      >
                        <span className="truncate font-semibold">{track.label}</span>
                        {track.selected ? <Check size={13} className="shrink-0 text-[#A78BFA]" /> : null}
                      </button>
                    ))
                  ) : audioTracks.length > 0 ? (
                    audioTracks.map((track) => {
                      const active = selectedAudioIndex === track.audioIndex;
                      return (
                        <button
                          key={track.audioIndex}
                          type="button"
                          onClick={() => handleSelectAudioTrack(track.audioIndex)}
                          className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl text-left cursor-pointer ${
                            active ? 'bg-[#7052FF]/30 text-white' : 'hover:bg-white/10 text-slate-200'
                          }`}
                        >
                          <span className="truncate font-semibold">{track.label}</span>
                          {active ? <Check size={13} className="shrink-0 text-[#A78BFA]" /> : null}
                        </button>
                      );
                    })
                  ) : nativeAudioTracks.length > 0 ? (
                    nativeAudioTracks.map((track) => {
                      const active = selectedAudioIndex === track.index;
                      return (
                        <button
                          key={track.index}
                          type="button"
                          onClick={() => handleSelectAudioTrack(track.index)}
                          className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl text-left cursor-pointer ${
                            active ? 'bg-[#7052FF]/30 text-white' : 'hover:bg-white/10 text-slate-200'
                          }`}
                        >
                          <span className="truncate font-semibold">{track.label}</span>
                          {active ? <Check size={13} className="shrink-0 text-[#A78BFA]" /> : null}
                        </button>
                      );
                    })
                  ) : (
                    <div className="px-2.5 py-3 text-[11px] text-slate-400 leading-relaxed">
                      {probeLoading
                        ? 'Scanning audio tracks...'
                        : 'Only one default audio track was found in this video.'}
                    </div>
                  )
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => void handleSelectSubtitle('off')}
                      className={`w-full flex items-center justify-between px-2.5 py-2 rounded-xl text-left cursor-pointer ${
                        activeSubtitleKey === 'off'
                          ? 'bg-[#7052FF]/30 text-white'
                          : 'hover:bg-white/10 text-slate-200'
                      }`}
                    >
                      <span className="font-semibold">Off</span>
                      {activeSubtitleKey === 'off' ? (
                        <Check size={13} className="text-[#A78BFA]" />
                      ) : null}
                    </button>

                    {useInlineNative
                      ? inlineSubtitleTracks.map((track) => (
                          <button
                            key={`native:${track.groupIndex}:${track.trackIndex}`}
                            type="button"
                            onClick={() => handleSelectInlineSubtitle(track)}
                            className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl text-left cursor-pointer ${
                              track.selected && activeSubtitleKey !== 'off'
                                ? 'bg-[#7052FF]/30 text-white'
                                : 'hover:bg-white/10 text-slate-200'
                            }`}
                          >
                            <span className="truncate font-semibold">{track.label}</span>
                            {track.selected && activeSubtitleKey !== 'off' ? (
                              <Check size={13} className="shrink-0 text-[#A78BFA]" />
                            ) : null}
                          </button>
                        ))
                      : subtitleTracks.map((track) => {
                          const key = `embedded:${track.subIndex}`;
                          const active = activeSubtitleKey === key;
                          return (
                            <button
                              key={key}
                              type="button"
                              disabled={!track.isTextBased}
                              onClick={() => void handleSelectSubtitle(key)}
                              className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl text-left cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                                active ? 'bg-[#7052FF]/30 text-white' : 'hover:bg-white/10 text-slate-200'
                              }`}
                            >
                              <span className="truncate font-semibold">
                                {track.label}
                                {!track.isTextBased ? ' (Image-only)' : ''}
                              </span>
                              {active ? <Check size={13} className="shrink-0 text-[#A78BFA]" /> : null}
                            </button>
                          );
                        })}

                    {customSubtitles.map((entry) => {
                      const key = `custom:${entry.id}`;
                      const active = activeSubtitleKey === key;
                      return (
                        <button
                          key={key}
                          type="button"
                          onClick={() => void handleSelectSubtitle(key)}
                          className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl text-left cursor-pointer ${
                            active ? 'bg-[#7052FF]/30 text-white' : 'hover:bg-white/10 text-slate-200'
                          }`}
                        >
                          <span className="truncate font-semibold">{entry.label}</span>
                          {active ? <Check size={13} className="shrink-0 text-[#A78BFA]" /> : null}
                        </button>
                      );
                    })}

                    <button
                      type="button"
                      onClick={() => subFileInputRef.current?.click()}
                      className="w-full flex items-center gap-2 px-2.5 py-2 rounded-xl text-[#C4B5FD] bg-[#7052FF]/15 hover:bg-[#7052FF]/25 font-semibold cursor-pointer"
                    >
                      <Upload size={13} /> Load .srt / .vtt file
                    </button>

                    {subtitlesActive ? (
                      <div className="flex items-center justify-between gap-2 px-2.5 pt-2 pb-1 border-t border-white/10 text-[11px] text-slate-300">
                        <span>Timing</span>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => setSubtitleOffsetSec((s) => Number((s - 0.5).toFixed(1)))}
                            className="px-1.5 py-0.5 rounded bg-white/10 hover:bg-white/20 cursor-pointer"
                          >
                            -0.5s
                          </button>
                          <span className="w-10 text-center tabular-nums">
                            {subtitleOffsetSec > 0 ? `+${subtitleOffsetSec}` : subtitleOffsetSec}s
                          </span>
                          <button
                            type="button"
                            onClick={() => setSubtitleOffsetSec((s) => Number((s + 0.5).toFixed(1)))}
                            className="px-1.5 py-0.5 rounded bg-white/10 hover:bg-white/20 cursor-pointer"
                          >
                            +0.5s
                          </button>
                        </div>
                      </div>
                    ) : null}
                  </>
                )}
              </div>
            </div>
          </div>
        ) : null}

        {/* Animated Floating Emoji Reactions Overlay */}
        <div className="pointer-events-none absolute inset-0 overflow-hidden z-10">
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
        {/* Fallback Exit Fullscreen button for YouTube / Screen Share */}
        {inFullscreen && !isHtml5Video ? (
          <button
            type="button"
            onClick={exitFullscreenAll}
            className="absolute top-3 left-3 z-40 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-black/70 hover:bg-black/90 border border-white/20 text-white text-xs font-bold cursor-pointer backdrop-blur-sm"
            style={{ top: 'calc(0.75rem + env(safe-area-inset-top, 0px))' }}
          >
            <ArrowLeft size={14} /> Exit
          </button>
        ) : null}

        {/* Left-to-Right Broadcast News-Ticker Chat Overlay in Fullscreen */}
        {inFullscreen && tickerItems.length > 0 ? (
          <div
            className={`pointer-events-none absolute inset-x-0 z-30 overflow-hidden transition-all duration-200 flex flex-col gap-1.5 ${
              fsControlsVisible ? 'bottom-24' : 'bottom-3'
            }`}
            style={{
              paddingBottom: fsControlsVisible ? undefined : 'env(safe-area-inset-bottom, 0px)',
            }}
          >
            {[1, 0].map((lane) => {
              const itemsInLane = tickerItems.filter((it) => it.lane === lane);
              if (itemsInLane.length === 0) return null;
              return (
                <div key={lane} className="relative h-7 w-full overflow-hidden">
                  {itemsInLane.map((item) => (
                    <div
                      key={item.id}
                      onAnimationEnd={() =>
                        setTickerItems((prev) => prev.filter((p) => p.id !== item.id))
                      }
                      className="absolute left-0 top-0 inline-flex items-center gap-2 rounded-full bg-[#080A11]/85 border border-white/15 px-3 py-1 shadow-xl backdrop-blur-sm whitespace-nowrap animate-rocket-ticker-ltr"
                      style={{ animationDuration: `${item.durationSec}s` }}
                    >
                      <span className="w-2 h-2 rounded-full bg-[#7052FF] shrink-0" />
                      <span className="text-[11px] font-extrabold text-[#C4B5FD]">
                        {item.senderName}
                      </span>
                      <span className="text-xs font-semibold text-white">
                        {item.text}
                      </span>
                    </div>
                  ))}
                </div>
              );
            })}
          </div>
        ) : null}
      </div>

      {/* Unified Synchronized Control Bar — portrait mode only (fullscreen uses the floating cinema overlay above) */}
      {!inFullscreen ? (
      <div
        className="px-2.5 py-2 border-b space-y-1.5"
        style={{
          backgroundColor: 'var(--rk-surface)',
          borderColor: 'var(--rk-border-subtle)',
        }}
      >
        {/* Seek Scrubber for YouTube & HTML5 Video */}
        {!activeScreenStream && (isHtml5Video || ytId) && duration > 0 ? (
          <div className="flex items-center gap-2">
            <span className="text-[10px] font-mono tabular-nums shrink-0" style={{ color: 'var(--rk-text-secondary)' }}>
              {formatPlaybackTime(shownTime)}
            </span>
            <input
              type="range"
              min={0}
              max={Math.floor(duration)}
              value={Math.min(Math.floor(shownTime), Math.floor(duration))}
              disabled={!canControl}
              onChange={(e) => handleScrub(Number(e.target.value))}
              onMouseUp={(e) => handleScrubCommit(Number((e.target as HTMLInputElement).value))}
              onTouchEnd={(e) => handleScrubCommit(Number((e.target as HTMLInputElement).value))}
              className="flex-1 h-1.5 accent-[#7052FF] cursor-pointer disabled:cursor-not-allowed"
            />
            <span className="text-[10px] font-mono tabular-nums shrink-0" style={{ color: 'var(--rk-text-muted)' }}>
              {formatPlaybackTime(duration)}
            </span>
          </div>
        ) : null}

        <div className="flex items-center justify-between gap-1.5 min-w-0">
          <div className="flex items-center gap-1 shrink-0">
            {!activeScreenStream ? (
              <>
                <button
                  type="button"
                  disabled={!canControl}
                  onClick={handleTogglePlay}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full text-[11px] font-bold text-white cursor-pointer disabled:opacity-45 whitespace-nowrap shrink-0"
                  style={{ backgroundColor: 'var(--rk-accent)' }}
                  title={canControl ? 'Play / Pause for everyone' : 'Host only controls'}
                >
                  {room.playback.isPlaying ? <Pause size={12} /> : <Play size={12} />}
                  {room.playback.isPlaying ? 'Pause' : 'Play'}
                </button>

                <button
                  type="button"
                  disabled={!canControl}
                  onClick={() => handleSeekBy(-10)}
                  className="w-7 h-7 rounded-full flex items-center justify-center cursor-pointer disabled:opacity-40 shrink-0"
                  style={{
                    backgroundColor: 'var(--rk-surface-secondary)',
                    color: 'var(--rk-text)',
                  }}
                  title="Back 10s"
                >
                  <RotateCcw size={13} />
                </button>
                <button
                  type="button"
                  disabled={!canControl}
                  onClick={() => handleSeekBy(10)}
                  className="w-7 h-7 rounded-full flex items-center justify-center cursor-pointer disabled:opacity-40 shrink-0"
                  style={{
                    backgroundColor: 'var(--rk-surface-secondary)',
                    color: 'var(--rk-text)',
                  }}
                  title="Forward 10s"
                >
                  <RotateCw size={13} />
                </button>

                <button
                  type="button"
                  disabled={!canControl}
                  onClick={cycleSpeed}
                  className="px-2 py-1 rounded-full text-[10px] font-bold cursor-pointer disabled:opacity-40 whitespace-nowrap shrink-0"
                  style={{
                    backgroundColor: 'var(--rk-surface-secondary)',
                    color: 'var(--rk-text-secondary)',
                  }}
                  title="Playback speed"
                >
                  {room.playback.playbackRate}x
                </button>
                {isRemuxedStream ? (
                  <button
                    type="button"
                    onClick={toggleStreamQuality}
                    className="px-2 py-1 rounded-full text-[10px] font-bold cursor-pointer whitespace-nowrap shrink-0"
                    style={{
                      backgroundColor:
                        streamQuality === '480p' ? 'var(--rk-accent-subtle)' : 'var(--rk-surface-secondary)',
                      color: streamQuality === '480p' ? 'var(--rk-accent)' : 'var(--rk-text-secondary)',
                    }}
                    title="Switch stream quality (480p Fast vs 720p HD)"
                  >
                    {streamQuality}
                  </button>
                ) : null}
              </>
            ) : localScreenStream ? (
              <button
                type="button"
                onClick={onStopScreenShare}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-bold text-white bg-red-500 cursor-pointer whitespace-nowrap"
              >
                <MonitorStop size={13} /> Stop Share
              </button>
            ) : null}
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {showLangSubControls ? (
              <>
                <button
                  type="button"
                  onClick={() => setOpenMenu((m) => (m === 'audio' ? 'none' : 'audio'))}
                  className="relative w-7 h-7 rounded-full flex items-center justify-center cursor-pointer shrink-0"
                  style={{
                    backgroundColor:
                      openMenu === 'audio' ? 'var(--rk-accent-subtle)' : 'var(--rk-surface-secondary)',
                    color: openMenu === 'audio' ? 'var(--rk-accent)' : 'var(--rk-text)',
                  }}
                  title="Audio Language"
                >
                  <Languages size={13} />
                  {totalAudioChoices > 1 ? (
                    <span className="absolute -top-0.5 -right-0.5 w-3.5 h-3.5 rounded-full bg-[#7052FF] text-[8px] font-bold text-white flex items-center justify-center">
                      {totalAudioChoices}
                    </span>
                  ) : null}
                </button>

                <button
                  type="button"
                  onClick={() => setOpenMenu((m) => (m === 'subtitles' ? 'none' : 'subtitles'))}
                  className="relative w-7 h-7 rounded-full flex items-center justify-center cursor-pointer shrink-0"
                  style={{
                    backgroundColor:
                      subtitlesActive || openMenu === 'subtitles'
                        ? 'var(--rk-accent-subtle)'
                        : 'var(--rk-surface-secondary)',
                    color:
                      subtitlesActive || openMenu === 'subtitles'
                        ? 'var(--rk-accent)'
                        : 'var(--rk-text)',
                  }}
                  title="Subtitles (CC)"
                >
                  <Subtitles size={13} />
                </button>
              </>
            ) : null}

            {!activeScreenStream ? (
              <button
                type="button"
                onClick={() => onSendPlayback('sync_request')}
                className="w-7 h-7 rounded-full flex items-center justify-center cursor-pointer shrink-0"
                style={{
                  backgroundColor: 'var(--rk-surface-secondary)',
                  color: 'var(--rk-text-secondary)',
                }}
                title="Sync with room clock"
              >
                <RefreshCw size={12} />
              </button>
            ) : null}

            <button
              type="button"
              onClick={handleToggleMute}
              className="w-7 h-7 rounded-full flex items-center justify-center cursor-pointer shrink-0"
              style={{
                backgroundColor: 'var(--rk-surface-secondary)',
                color: 'var(--rk-text)',
              }}
              title={muted ? 'Unmute' : 'Mute'}
            >
              {muted ? <VolumeX size={13} /> : <Volume2 size={13} />}
            </button>

            <button
              type="button"
              onClick={handleFullscreen}
              className="w-7 h-7 rounded-full flex items-center justify-center cursor-pointer shrink-0"
              style={{
                backgroundColor: 'var(--rk-surface-secondary)',
                color: 'var(--rk-text)',
              }}
              title="Fullscreen"
            >
              <Maximize size={13} />
            </button>
          </div>
        </div>
      </div>
      ) : null}
    </div>
  );
}
