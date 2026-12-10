import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Download, Mic, Pause, Play } from 'lucide-react';
import { ChatAttachment, formatPlaybackTime } from '../types';

const DEFAULT_BARS = [
  0.28, 0.55, 0.42, 0.78, 0.64, 0.35, 0.85, 0.92, 0.52, 0.4, 0.72, 0.88, 0.61, 0.46,
  0.76, 0.95, 0.68, 0.38, 0.58, 0.82, 0.49, 0.67, 0.9, 0.54, 0.42, 0.7, 0.48, 0.3,
];

const SPEEDS = [1, 1.5, 2];

export function VoiceMessagePlayer({
  attachment,
  isMe,
}: {
  attachment: ChatAttachment;
  isMe: boolean;
}) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(attachment.durationSec || 0);
  const [speedIndex, setSpeedIndex] = useState(0);

  const bars = useMemo(() => {
    if (attachment.waveform && attachment.waveform.length >= 12) {
      return attachment.waveform.slice(0, 28);
    }
    return DEFAULT_BARS;
  }, [attachment.waveform]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;

    const onLoaded = () => {
      if (Number.isFinite(audio.duration) && audio.duration > 0) {
        setDuration(audio.duration);
      }
    };
    const onTimeUpdate = () => setCurrentTime(audio.currentTime);
    const onEnded = () => {
      setPlaying(false);
      setCurrentTime(0);
    };
    const onPause = () => setPlaying(false);
    const onPlay = () => setPlaying(true);

    audio.addEventListener('loadedmetadata', onLoaded);
    audio.addEventListener('timeupdate', onTimeUpdate);
    audio.addEventListener('ended', onEnded);
    audio.addEventListener('pause', onPause);
    audio.addEventListener('play', onPlay);
    return () => {
      audio.removeEventListener('loadedmetadata', onLoaded);
      audio.removeEventListener('timeupdate', onTimeUpdate);
      audio.removeEventListener('ended', onEnded);
      audio.removeEventListener('pause', onPause);
      audio.removeEventListener('play', onPlay);
    };
  }, []);

  const togglePlay = () => {
    const audio = audioRef.current;
    if (!audio) return;
    if (playing) {
      audio.pause();
      return;
    }
    audio.playbackRate = SPEEDS[speedIndex];
    const p = audio.play();
    if (p && typeof p.catch === 'function') {
      p.catch(() => setPlaying(false));
    }
  };

  const cycleSpeed = () => {
    const next = (speedIndex + 1) % SPEEDS.length;
    setSpeedIndex(next);
    if (audioRef.current) {
      audioRef.current.playbackRate = SPEEDS[next];
    }
  };

  const handleSeekBar = (barIndex: number) => {
    const audio = audioRef.current;
    const total = duration || (audio && Number.isFinite(audio.duration) ? audio.duration : 0);
    if (!audio || !total) return;
    const target = ((barIndex + 0.5) / bars.length) * total;
    audio.currentTime = target;
    setCurrentTime(target);
  };

  const progress = duration > 0 ? Math.min(1, currentTime / duration) : 0;

  return (
    <div className="min-w-[230px] max-w-[280px] space-y-1.5">
      <audio ref={audioRef} src={attachment.url} preload="metadata" className="hidden" />
      <div className="flex items-center gap-2.5">
        <button
          type="button"
          onClick={togglePlay}
          aria-label={playing ? 'Pause voice message' : 'Play voice message'}
          className="w-10 h-10 rounded-full flex items-center justify-center shrink-0 cursor-pointer transition-transform active:scale-95"
          style={{
            backgroundColor: isMe ? 'rgba(255,255,255,0.22)' : 'var(--rk-accent)',
            color: '#FFFFFF',
          }}
        >
          {playing ? <Pause size={16} fill="currentColor" /> : <Play size={16} fill="currentColor" className="ml-0.5" />}
        </button>

        {/* Interactive Waveform */}
        <div className="flex-1 flex items-center gap-[2.5px] h-8">
          {bars.map((amp, i) => {
            const ratio = i / bars.length;
            const filled = ratio <= progress;
            const heightPct = Math.max(20, Math.min(100, Math.round(amp * 100)));
            return (
              <button
                key={i}
                type="button"
                onClick={() => handleSeekBar(i)}
                aria-label={`Seek voice message to ${Math.round(ratio * 100)}%`}
                className="flex-1 h-full flex items-center cursor-pointer group"
              >
                <span
                  className="w-full rounded-full transition-colors"
                  style={{
                    height: `${heightPct}%`,
                    backgroundColor: filled
                      ? isMe
                        ? '#FFFFFF'
                        : 'var(--rk-accent)'
                      : isMe
                        ? 'rgba(255,255,255,0.36)'
                        : 'rgba(148,163,184,0.45)',
                  }}
                />
              </button>
            );
          })}
        </div>
      </div>

      <div className="flex items-center justify-between text-[10px] opacity-85 pl-0.5">
        <span className="inline-flex items-center gap-1 font-mono tabular-nums">
          <Mic size={11} />
          {playing || currentTime > 0
            ? `${formatPlaybackTime(currentTime)} / ${formatPlaybackTime(duration)}`
            : formatPlaybackTime(duration)}
        </span>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={cycleSpeed}
            className="px-1.5 py-0.5 rounded-full font-bold cursor-pointer"
            style={{
              backgroundColor: isMe ? 'rgba(255,255,255,0.18)' : 'rgba(112,82,255,0.16)',
            }}
            title="Playback speed"
          >
            {SPEEDS[speedIndex]}x
          </button>
          <a
            href={attachment.downloadUrl}
            download={attachment.name}
            title="Download voice message"
            className="opacity-85 hover:opacity-100"
          >
            <Download size={12} />
          </a>
        </div>
      </div>
    </div>
  );
}
