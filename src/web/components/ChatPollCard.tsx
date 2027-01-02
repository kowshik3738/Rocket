import React from 'react';
import { BarChart3, Check } from 'lucide-react';
import { ChatPoll } from '../types';

export const POLL_MESSAGE_PREFIX = '[ROCKET_POLL:';

export function formatPollMarkerText(pollId: string, question: string): string {
  return `[ROCKET_POLL:${pollId}] ${question}`;
}

export function parsePollMarker(text: string): { pollId: string; question: string } | null {
  if (!text || !text.startsWith(POLL_MESSAGE_PREFIX)) return null;
  const closeIdx = text.indexOf(']');
  if (closeIdx <= POLL_MESSAGE_PREFIX.length) return null;
  const pollId = text.slice(POLL_MESSAGE_PREFIX.length, closeIdx).trim();
  if (!/^poll_[a-f0-9]{16}$/.test(pollId)) return null;
  const question = text.slice(closeIdx + 1).trim();
  return { pollId, question };
}

export function ChatPollCard({
  poll,
  fallbackQuestion,
  currentUid,
  isMe,
  onVote,
}: {
  poll?: ChatPoll | null;
  fallbackQuestion: string;
  currentUid: string;
  isMe: boolean;
  onVote: (pollId: string, optionId: string) => void;
}) {
  if (!poll) {
    return (
      <div
        className="rounded-xl p-3 border space-y-1 min-w-[210px] max-w-[280px]"
        style={{
          backgroundColor: isMe ? 'rgba(0, 0, 0, 0.2)' : 'var(--rk-surface-secondary)',
          borderColor: isMe ? 'rgba(255,255,255,0.2)' : 'var(--rk-border-subtle)',
        }}
      >
        <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider opacity-80">
          <BarChart3 size={12} /> Poll
        </div>
        <div className="text-xs font-bold leading-snug">{fallbackQuestion || 'Loading poll...'}</div>
      </div>
    );
  }

  const totalVotes = poll.options.reduce((sum, opt) => sum + opt.voterUids.length, 0);
  const uniqueVoters = new Set<string>();
  for (const opt of poll.options) {
    for (const v of opt.voterUids) uniqueVoters.add(v);
  }

  return (
    <div
      className="rounded-xl p-3 border space-y-2.5 min-w-[225px] max-w-[290px]"
      style={{
        backgroundColor: isMe ? 'rgba(0, 0, 0, 0.2)' : 'var(--rk-surface-secondary)',
        borderColor: isMe ? 'rgba(255,255,255,0.22)' : 'var(--rk-border)',
      }}
      onClick={(e) => e.stopPropagation()}
    >
      <div className="space-y-0.5">
        <div className="flex items-center justify-between gap-2 text-[10px] font-bold uppercase tracking-wider opacity-80">
          <span className="inline-flex items-center gap-1">
            <BarChart3 size={12} /> Poll
          </span>
          <span>{poll.allowMultiple ? 'Multiple choice' : 'Single choice'}</span>
        </div>
        <div className="text-xs font-extrabold leading-snug">{poll.question}</div>
      </div>

      <div className="space-y-1.5">
        {poll.options.map((opt) => {
          const count = opt.voterUids.length;
          const pct = totalVotes > 0 ? Math.round((count / totalVotes) * 100) : 0;
          const voted = opt.voterUids.includes(currentUid);

          return (
            <button
              key={opt.id}
              type="button"
              onClick={() => onVote(poll.id, opt.id)}
              className="relative w-full text-left rounded-lg overflow-hidden border px-2.5 py-2 cursor-pointer transition-transform active:scale-[0.99]"
              style={{
                borderColor: voted
                  ? isMe
                    ? '#FFFFFF'
                    : 'var(--rk-accent)'
                  : isMe
                    ? 'rgba(255,255,255,0.22)'
                    : 'var(--rk-border-subtle)',
                backgroundColor: isMe ? 'rgba(255,255,255,0.08)' : 'var(--rk-surface)',
              }}
            >
              {/* Animated fill bar */}
              <div
                className="absolute inset-y-0 left-0 transition-all duration-300"
                style={{
                  width: `${pct}%`,
                  backgroundColor: voted
                    ? isMe
                      ? 'rgba(255,255,255,0.28)'
                      : 'rgba(112, 82, 255, 0.28)'
                    : isMe
                      ? 'rgba(255,255,255,0.12)'
                      : 'rgba(148, 163, 184, 0.14)',
                }}
              />
              <div className="relative flex items-center justify-between gap-2 text-xs">
                <span className="inline-flex items-center gap-1.5 font-semibold min-w-0">
                  {voted ? (
                    <span
                      className="w-4 h-4 rounded-full flex items-center justify-center shrink-0"
                      style={{
                        backgroundColor: isMe ? '#FFFFFF' : 'var(--rk-accent)',
                        color: isMe ? '#080A11' : '#FFFFFF',
                      }}
                    >
                      <Check size={10} />
                    </span>
                  ) : (
                    <span
                      className="w-4 h-4 rounded-full border shrink-0"
                      style={{
                        borderColor: isMe ? 'rgba(255,255,255,0.5)' : 'var(--rk-border)',
                      }}
                    />
                  )}
                  <span className="truncate">{opt.text}</span>
                </span>
                <span className="text-[11px] font-bold tabular-nums shrink-0 opacity-90">
                  {totalVotes > 0 ? `${pct}%` : ''}
                </span>
              </div>
            </button>
          );
        })}
      </div>

      <div className="text-[10px] opacity-75 flex items-center justify-between">
        <span>
          {uniqueVoters.size === 0
            ? 'Tap an option to vote'
            : `${uniqueVoters.size} vote${uniqueVoters.size === 1 ? '' : 's'}`}
        </span>
        <span>Live</span>
      </div>
    </div>
  );
}
