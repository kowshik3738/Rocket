import React, { useEffect, useState } from 'react';
import { Rocket } from 'lucide-react';
import { resolveMediaUrl } from '../config';
import { getProfileColor, getProfileInitials } from '../types';

export function RocketBrand({
  compact = false,
  showSpark = false,
  onClick,
}: {
  compact?: boolean;
  showSpark?: boolean;
  onClick?: () => void;
}) {
  const content = (
    <div className="inline-flex items-center gap-2 select-none">
      <div
        className={`flex items-center justify-center rounded-lg border ${
          compact ? 'w-7 h-7' : 'w-8 h-8'
        }`}
        style={{
          backgroundColor: 'var(--rk-accent-subtle)',
          borderColor: 'rgba(112, 82, 255, 0.3)',
        }}
      >
        <Rocket size={compact ? 15 : 18} style={{ color: 'var(--rk-accent)' }} />
      </div>
      <span
        className={`font-extrabold tracking-tight flex items-center gap-1 ${
          compact ? 'text-xl' : 'text-2xl'
        }`}
        style={{ color: 'var(--rk-text)' }}
      >
        Rocket
        {showSpark ? (
          <span className="text-xs ml-0.5" style={{ color: 'var(--rk-highlight)' }}>
            ✦
          </span>
        ) : null}
      </span>
    </div>
  );

  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        className="cursor-pointer transition-opacity hover:opacity-80 active:opacity-70"
      >
        {content}
      </button>
    );
  }
  return content;
}

export function RocketAvatar({
  uid,
  name,
  photoUrl,
  size = 40,
  online,
  orbitRing = false,
  closeFriendRing = false,
  colorOverride,
}: {
  uid: string;
  name: string;
  photoUrl?: string | null;
  size?: number;
  online?: boolean;
  orbitRing?: boolean;
  closeFriendRing?: boolean;
  colorOverride?: string;
}) {
  const safeUid = uid || name || 'rocket';
  const safeName = (name || '').trim() || 'Rocket';
  const bg = colorOverride || getProfileColor(safeUid);
  const initials = getProfileInitials(safeName);
  const resolvedUrl = photoUrl ? resolveMediaUrl(photoUrl.trim()) : '';

  const [imgLoaded, setImgLoaded] = useState(false);
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgLoaded(false);
    setImgFailed(false);
  }, [resolvedUrl]);

  const showImg = Boolean(resolvedUrl) && !imgFailed;

  const ringClass = closeFriendRing
    ? 'p-[2.5px] bg-gradient-to-tr from-[#10B981] via-[#34D399] to-[#38BDF8]'
    : orbitRing
      ? 'p-[2.5px] bg-gradient-to-tr from-[#7052FF] via-[#FF3E83] to-[#38BDF8]'
      : '';

  const inner = (
    <div
      className="relative rounded-full w-full h-full flex items-center justify-center font-bold text-white select-none overflow-hidden"
      style={{
        backgroundColor: bg,
        fontSize: Math.max(11, Math.round(size * 0.36)),
      }}
    >
      <span aria-hidden={showImg && imgLoaded}>{initials}</span>
      {showImg ? (
        <img
          src={resolvedUrl}
          alt={safeName}
          referrerPolicy="no-referrer"
          decoding="async"
          onLoad={() => setImgLoaded(true)}
          onError={() => setImgFailed(true)}
          className={`absolute inset-0 rounded-full object-cover w-full h-full transition-opacity duration-150 ${
            imgLoaded ? 'opacity-100' : 'opacity-0'
          }`}
        />
      ) : null}
    </div>
  );

  return (
    <div className="relative inline-flex shrink-0" style={{ width: size, height: size }}>
      {ringClass ? (
        <div className={`rounded-full w-full h-full ${ringClass}`}>
          <div
            className="rounded-full w-full h-full p-[2px]"
            style={{ backgroundColor: 'var(--rk-bg)' }}
          >
            {inner}
          </div>
        </div>
      ) : (
        inner
      )}
      {online ? (
        <span
          className="absolute bottom-0 right-0 rounded-full border-2"
          style={{
            width: Math.max(10, Math.round(size * 0.28)),
            height: Math.max(10, Math.round(size * 0.28)),
            backgroundColor: 'var(--rk-success)',
            borderColor: 'var(--rk-bg)',
          }}
        />
      ) : null}
    </div>
  );
}

export function ModalShell({
  open,
  onClose,
  title,
  children,
  maxWidth = 'max-w-lg',
}: {
  open: boolean;
  onClose: () => void;
  title?: React.ReactNode;
  children: React.ReactNode;
  maxWidth?: string;
}) {
  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/70 backdrop-blur-xs p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className={`w-full ${maxWidth} rounded-t-3xl sm:rounded-2xl border max-h-[88vh] flex flex-col overflow-hidden shadow-2xl`}
        style={{
          backgroundColor: 'var(--rk-surface)',
          borderColor: 'var(--rk-border)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {title ? (
          <div
            className="flex items-center justify-between px-5 py-4 border-b shrink-0"
            style={{ borderColor: 'var(--rk-border-subtle)' }}
          >
            <div className="font-bold text-base" style={{ color: 'var(--rk-text)' }}>
              {title}
            </div>
            <button
              type="button"
              onClick={onClose}
              className="w-8 h-8 rounded-full flex items-center justify-center text-sm font-bold cursor-pointer transition-colors hover:opacity-80"
              style={{
                backgroundColor: 'var(--rk-surface-secondary)',
                color: 'var(--rk-text-secondary)',
              }}
            >
              ✕
            </button>
          </div>
        ) : null}
        <div className="overflow-y-auto flex-1">{children}</div>
      </div>
    </div>
  );
}
