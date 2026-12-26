import React, { useRef, useState } from 'react';
import { MessageCircle, Users, X } from 'lucide-react';
import { RocketAvatar } from './ui';

export interface InAppMessageNotification {
  id: string;
  chatId: string;
  isGroup: boolean;
  senderUid: string;
  senderName: string;
  senderPhotoUrl?: string | null;
  chatTitle?: string;
  preview: string;
  hidden?: boolean;
  createdAt: number;
}

export function MessageNotificationBanner({
  notification,
  onOpen,
  onDismiss,
}: {
  notification: InAppMessageNotification;
  onOpen: (n: InAppMessageNotification) => void;
  onDismiss: () => void;
}) {
  const startYRef = useRef<number | null>(null);
  const [dragY, setDragY] = useState(0);

  const title = notification.hidden
    ? 'Rocket'
    : notification.isGroup && notification.chatTitle
      ? notification.chatTitle
      : notification.senderName || 'New message';

  const body = notification.hidden
    ? 'New message · Content hidden'
    : notification.isGroup && notification.chatTitle && notification.senderName
      ? `${notification.senderName}: ${notification.preview}`
      : notification.preview || 'Sent a message';

  const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    startYRef.current = e.touches[0]?.clientY ?? null;
  };

  const handleTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    if (startYRef.current === null) return;
    const dy = (e.touches[0]?.clientY ?? 0) - startYRef.current;
    if (dy < 0) setDragY(dy);
  };

  const handleTouchEnd = () => {
    if (dragY < -36) {
      onDismiss();
    }
    setDragY(0);
    startYRef.current = null;
  };

  return (
    <div
      role="alert"
      aria-live="assertive"
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      className="fixed left-1/2 z-[90] w-[92%] max-w-[460px] transition-transform duration-150 ease-out"
      style={{
        top: 'calc(0.75rem + env(safe-area-inset-top, 0px))',
        transform: `translate(-50%, ${dragY}px)`,
      }}
    >
      <div
        onClick={() => onOpen(notification)}
        className="w-full rounded-2xl border p-3 shadow-2xl flex items-center gap-3 cursor-pointer active:scale-[0.985] transition-transform backdrop-blur-md"
        style={{
          backgroundColor: 'var(--rk-surface-secondary)',
          borderColor: 'rgba(112, 82, 255, 0.45)',
          boxShadow: '0 14px 36px rgba(0, 0, 0, 0.35), 0 0 0 1px rgba(112, 82, 255, 0.14)',
        }}
      >
        <div className="shrink-0 relative">
          {notification.hidden ? (
            <div
              className="w-10 h-10 rounded-full flex items-center justify-center text-white"
              style={{ backgroundColor: 'var(--rk-accent)' }}
            >
              <MessageCircle size={19} />
            </div>
          ) : notification.isGroup ? (
            <div
              className="w-10 h-10 rounded-full flex items-center justify-center text-white"
              style={{ background: 'linear-gradient(135deg, #7052FF, #38BDF8)' }}
            >
              <Users size={19} />
            </div>
          ) : (
            <RocketAvatar
              uid={notification.senderUid || notification.chatId}
              name={title}
              photoUrl={notification.senderPhotoUrl}
              size={40}
            />
          )}
          <span
            className="absolute -bottom-0.5 -right-0.5 w-3.5 h-3.5 rounded-full border-2 flex items-center justify-center"
            style={{
              backgroundColor: '#10B981',
              borderColor: 'var(--rk-surface-secondary)',
            }}
          />
        </div>

        <div className="flex-1 min-w-0">
          <div className="flex items-center justify-between gap-2">
            <span
              className="text-xs font-extrabold truncate"
              style={{ color: 'var(--rk-text)' }}
            >
              {title}
            </span>
            <span
              className="text-[10px] font-semibold uppercase tracking-wide shrink-0"
              style={{ color: 'var(--rk-accent)' }}
            >
              Now
            </span>
          </div>
          <p
            className="text-xs truncate mt-0.5"
            style={{ color: 'var(--rk-text-secondary)' }}
          >
            {body}
          </p>
        </div>

        <button
          type="button"
          aria-label="Dismiss notification"
          onClick={(e) => {
            e.stopPropagation();
            onDismiss();
          }}
          className="w-7 h-7 rounded-full shrink-0 flex items-center justify-center cursor-pointer transition-colors hover:bg-white/10"
          style={{ color: 'var(--rk-text-secondary)' }}
        >
          <X size={15} />
        </button>
      </div>
    </div>
  );
}
