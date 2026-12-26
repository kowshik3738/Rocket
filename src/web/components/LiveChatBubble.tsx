import React, { useMemo, useRef, useState } from 'react';
import { Reply, SmilePlus } from 'lucide-react';
import { LiveChatReplyPreview } from '../types';
import { RocketAvatar } from './ui';

export const LIVE_CHAT_REACTIONS = ['❤️', '👍', '😂', '😮', '😢', '🔥'];

export function LiveChatBubble({
  id,
  senderUid,
  senderName,
  text,
  replyTo,
  reactions,
  currentUserUid,
  isMe,
  accentColor,
  compact = false,
  highlighted = false,
  pickerOpen,
  onTogglePicker,
  onReply,
  onReact,
  onJumpToReply,
}: {
  id: string;
  senderUid: string;
  senderName: string;
  text: string;
  replyTo?: LiveChatReplyPreview | null;
  reactions?: Record<string, string>;
  currentUserUid: string;
  isMe: boolean;
  accentColor?: string;
  compact?: boolean;
  highlighted?: boolean;
  pickerOpen: boolean;
  onTogglePicker: () => void;
  onReply: (reply: LiveChatReplyPreview) => void;
  onReact: (messageId: string, emoji: string) => void;
  onJumpToReply?: (messageId: string) => void;
}) {
  const swipeStartRef = useRef<{ x: number; y: number } | null>(null);
  const [swipeX, setSwipeX] = useState(0);

  const groupedReactions = useMemo(() => {
    const counts = new Map<string, { emoji: string; count: number; users: string[] }>();
    if (!reactions) return [];
    for (const [uid, emoji] of Object.entries(reactions)) {
      if (!emoji) continue;
      const existing = counts.get(emoji);
      if (existing) {
        existing.count += 1;
        existing.users.push(uid);
      } else {
        counts.set(emoji, { emoji, count: 1, users: [uid] });
      }
    }
    return Array.from(counts.values());
  }, [reactions]);

  const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    const touch = e.touches[0];
    if (!touch) return;
    swipeStartRef.current = { x: touch.clientX, y: touch.clientY };
  };

  const handleTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    const start = swipeStartRef.current;
    const touch = e.touches[0];
    if (!start || !touch) return;
    const dx = touch.clientX - start.x;
    const dy = Math.abs(touch.clientY - start.y);
    if (dy > 24 && Math.abs(dx) < 20) {
      swipeStartRef.current = null;
      setSwipeX(0);
      return;
    }
    if (dx > 0) {
      setSwipeX(Math.min(54, dx));
    }
  };

  const handleTouchEnd = () => {
    if (swipeX >= 40) {
      onReply({
        messageId: id,
        senderUid,
        senderName,
        text: text.slice(0, 140),
      });
    }
    setSwipeX(0);
    swipeStartRef.current = null;
  };

  const accent = accentColor || 'var(--rk-accent)';

  return (
    <div
      data-live-msg-id={id}
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      className={`group flex flex-col transition-colors duration-300 rounded-xl px-1 -mx-1 ${
        isMe ? 'items-end' : 'items-start'
      } ${highlighted ? 'bg-[#7052FF]/15' : ''}`}
    >
      <div
        className={`flex items-end gap-1.5 max-w-[92%] ${isMe ? 'flex-row-reverse' : 'flex-row'}`}
        style={
          swipeX > 0
            ? { transform: `translateX(${swipeX}px)`, transition: 'none' }
            : { transition: 'transform 140ms ease-out' }
        }
      >
        {!isMe ? (
          <RocketAvatar uid={senderUid} name={senderName} size={compact ? 22 : 26} />
        ) : null}

        <div className="min-w-0 flex flex-col">
          <div
            className={`rounded-2xl break-words ${compact ? 'px-2.5 py-1.5 text-xs' : 'px-3 py-1.5 text-sm'}`}
            style={{
              backgroundColor: isMe ? 'rgba(112, 82, 255, 0.22)' : 'var(--rk-surface-secondary)',
              color: 'var(--rk-text)',
              borderBottomRightRadius: isMe ? '6px' : undefined,
              borderBottomLeftRadius: !isMe ? '6px' : undefined,
              border: isMe ? '1px solid rgba(112, 82, 255, 0.35)' : '1px solid transparent',
            }}
          >
            {replyTo ? (
              <button
                type="button"
                onClick={() => onJumpToReply?.(replyTo.messageId)}
                className="w-full text-left mb-1 pl-2 py-0.5 border-l-2 rounded-r bg-black/10 block cursor-pointer"
                style={{ borderColor: accent }}
              >
                <div
                  className="text-[10px] font-bold truncate"
                  style={{ color: accent }}
                >
                  {replyTo.senderName.split(' ')[0]}
                </div>
                <div
                  className="text-[10px] truncate opacity-80"
                  style={{ color: 'var(--rk-text-secondary)' }}
                >
                  {replyTo.text}
                </div>
              </button>
            ) : null}

            {!isMe ? (
              <span
                className={`font-bold mr-1.5 ${compact ? 'text-[11px]' : 'text-xs'}`}
                style={{ color: accent }}
              >
                {senderName.split(' ')[0]}
              </span>
            ) : null}
            <span>{text}</span>
          </div>

          {groupedReactions.length > 0 ? (
            <div
              className={`flex flex-wrap gap-1 mt-0.5 ${isMe ? 'justify-end' : 'justify-start'}`}
            >
              {groupedReactions.map((rx) => {
                const mine = rx.users.includes(currentUserUid);
                return (
                  <button
                    key={rx.emoji}
                    type="button"
                    onClick={() => onReact(id, rx.emoji)}
                    className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full text-[10px] font-bold border cursor-pointer transition-transform active:scale-95"
                    style={{
                      backgroundColor: mine ? 'rgba(112, 82, 255, 0.22)' : 'var(--rk-surface-secondary)',
                      borderColor: mine ? accent : 'var(--rk-border)',
                      color: 'var(--rk-text)',
                    }}
                  >
                    <span>{rx.emoji}</span>
                    {rx.count > 1 ? <span>{rx.count}</span> : null}
                  </button>
                );
              })}
            </div>
          ) : null}
        </div>

        {/* Inline Reply + React quick action icons */}
        <div
          className={`flex items-center gap-0.5 shrink-0 pb-0.5 opacity-70 hover:opacity-100 transition-opacity ${
            isMe ? 'flex-row-reverse' : 'flex-row'
          }`}
        >
          <button
            type="button"
            aria-label="Reply to message"
            onClick={() =>
              onReply({
                messageId: id,
                senderUid,
                senderName,
                text: text.slice(0, 140),
              })
            }
            className="w-6 h-6 rounded-full flex items-center justify-center cursor-pointer hover:bg-white/10"
            style={{ color: 'var(--rk-text-muted)' }}
          >
            <Reply size={compact ? 11 : 12} />
          </button>
          <button
            type="button"
            aria-label="React to message"
            onClick={onTogglePicker}
            className="w-6 h-6 rounded-full flex items-center justify-center cursor-pointer hover:bg-white/10"
            style={{ color: pickerOpen ? accent : 'var(--rk-text-muted)' }}
          >
            <SmilePlus size={compact ? 11 : 12} />
          </button>
        </div>
      </div>

      {pickerOpen ? (
        <div
          className={`mt-1 inline-flex items-center gap-1 px-2 py-1 rounded-full border shadow-lg ${
            isMe ? 'self-end' : 'self-start ml-7'
          }`}
          style={{
            backgroundColor: 'var(--rk-surface)',
            borderColor: 'var(--rk-border)',
          }}
        >
          {LIVE_CHAT_REACTIONS.map((emoji) => (
            <button
              key={emoji}
              type="button"
              onClick={() => {
                onReact(id, emoji);
                onTogglePicker();
              }}
              className="w-7 h-7 rounded-full flex items-center justify-center text-sm cursor-pointer transition-transform active:scale-125 hover:bg-white/10"
            >
              {emoji}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export function LiveTypingIndicator({
  users,
  accentColor,
}: {
  users: Array<{ uid: string; name: string }>;
  accentColor?: string;
}) {
  if (!users || users.length === 0) return null;
  const firstNames = users.map((u) => (u.name || 'Someone').split(' ')[0]);
  const label =
    firstNames.length === 1
      ? `${firstNames[0]} is typing`
      : firstNames.length === 2
        ? `${firstNames[0]} and ${firstNames[1]} are typing`
        : `${firstNames[0]} and ${firstNames.length - 1} others are typing`;
  const dotColor = accentColor || 'var(--rk-accent)';

  return (
    <div
      className="flex items-center gap-2 px-1 py-1 text-[11px] font-semibold"
      style={{ color: 'var(--rk-text-secondary)' }}
    >
      <span className="inline-flex items-center gap-0.5">
        <span
          className="w-1.5 h-1.5 rounded-full animate-bounce"
          style={{ backgroundColor: dotColor, animationDelay: '0ms' }}
        />
        <span
          className="w-1.5 h-1.5 rounded-full animate-bounce"
          style={{ backgroundColor: dotColor, animationDelay: '140ms' }}
        />
        <span
          className="w-1.5 h-1.5 rounded-full animate-bounce"
          style={{ backgroundColor: dotColor, animationDelay: '280ms' }}
        />
      </span>
      <span>{label}...</span>
    </div>
  );
}
