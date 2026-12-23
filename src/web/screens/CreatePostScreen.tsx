import React, { useRef, useState } from 'react';
import { ImagePlus, Link2, Trash2, Users, X } from 'lucide-react';
import { apiUrl, resolveMediaUrl } from '../config';
import { getIdTokenOrNull } from '../firebase';
import { useRocket } from '../store';
import { RocketAvatar } from '../components/ui';

export function CreatePostScreen({ onDone }: { onDone: () => void }) {
  const { currentUser, createPost } = useRocket();
  const [text, setText] = useState('');
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [urlInputOpen, setUrlInputOpen] = useState(false);
  const [urlDraft, setUrlDraft] = useState('');
  const [error, setError] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const canPublish = (text.trim().length > 0 || imageUrl !== null) && !uploadingPhoto;

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setError('Please select a valid image file.');
      return;
    }
    setUploadingPhoto(true);
    setError('');
    try {
      const token = await getIdTokenOrNull();
      if (!token) {
        throw new Error('Please sign in to upload photos.');
      }
      const res = await fetch(apiUrl('/api/chats/upload'), {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': file.type || 'application/octet-stream',
          'X-File-Name': encodeURIComponent(file.name),
        },
        body: file,
      });
      const ctype = (res.headers.get('content-type') || '').toLowerCase();
      if (!res.ok) {
        let msg = `Failed to upload image (HTTP ${res.status}).`;
        if (ctype.includes('application/json')) {
          try {
            const errBody = (await res.json()) as { error?: string };
            if (errBody.error) msg = errBody.error;
          } catch {
            // ignore non-JSON error
          }
        }
        throw new Error(msg);
      }
      if (!ctype.includes('application/json')) {
        throw new Error('Upload server returned an HTML page instead of JSON. Check VITE_SERVER_URL in the APK.');
      }
      const data = (await res.json()) as { url?: string };
      if (!data.url) throw new Error('Invalid upload response.');
      setImageUrl(resolveMediaUrl(data.url));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to upload image.');
    } finally {
      setUploadingPhoto(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleApplyUrl = () => {
    const clean = urlDraft.trim();
    if (!/^https?:\/\//i.test(clean)) {
      setError('Enter a valid http:// or https:// image URL.');
      return;
    }
    setImageUrl(clean);
    setUrlDraft('');
    setUrlInputOpen(false);
    setError('');
  };

  const handlePublish = () => {
    if (!canPublish) return;
    createPost(text, imageUrl);
    setText('');
    setImageUrl(null);
    onDone();
  };

  return (
    <div className="pb-28 min-h-screen flex flex-col" style={{ paddingBottom: 'calc(7rem + env(safe-area-inset-bottom, 0px))' }}>
      {/* Header */}
      <header
        className="flex items-center justify-between px-4 py-3 border-b"
        style={{
          paddingTop: 'calc(0.75rem + env(safe-area-inset-top, 0px))',
          borderColor: 'var(--rk-border-subtle)',
        }}
      >
        <button
          type="button"
          onClick={onDone}
          className="w-9 h-9 rounded-full flex items-center justify-center cursor-pointer hover:opacity-80"
          style={{ color: 'var(--rk-text)' }}
          aria-label="Cancel"
        >
          <X size={22} />
        </button>

        <h1 className="font-bold text-base tracking-tight" style={{ color: 'var(--rk-text)' }}>
          New post
        </h1>

        <button
          type="button"
          disabled={!canPublish}
          onClick={handlePublish}
          className="px-4 py-1.5 rounded-full text-sm font-bold text-white cursor-pointer disabled:opacity-40 transition-opacity"
          style={{ backgroundColor: 'var(--rk-accent)' }}
        >
          Publish
        </button>
      </header>

      <div className="p-4 space-y-5 flex-1">
        {/* Author Row */}
        <div className="flex items-center gap-3">
          <RocketAvatar
            uid={currentUser.uid}
            name={currentUser.displayName}
            photoUrl={currentUser.photoUrl}
            size={44}
          />
          <div>
            <div className="font-bold text-sm" style={{ color: 'var(--rk-text)' }}>
              {currentUser.displayName}
            </div>
            <div
              className="inline-flex items-center gap-1 text-xs"
              style={{ color: 'var(--rk-text-secondary)' }}
            >
              <Users size={12} style={{ color: 'var(--rk-accent)' }} />
              Orbit · Friends
            </div>
          </div>
        </div>

        {/* Composer Card */}
        <div
          className="rounded-2xl border p-4"
          style={{
            backgroundColor: 'var(--rk-surface)',
            borderColor: 'var(--rk-border-subtle)',
          }}
        >
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value.slice(0, 1000))}
            placeholder="What's happening in your orbit? Write a caption..."
            rows={5}
            className="w-full bg-transparent text-[15px] leading-relaxed outline-none resize-none"
            style={{ color: 'var(--rk-text)' }}
          />
          <div className="flex justify-end mt-2">
            <span
              className="text-xs font-medium"
              style={{ color: text.length >= 900 ? 'var(--rk-warning)' : 'var(--rk-text-muted)' }}
            >
              {text.length}/1000
            </span>
          </div>
        </div>

        {/* Image Preview or Attachment Cards */}
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          onChange={handleFileChange}
          className="hidden"
        />

        {imageUrl ? (
          <div
            className="relative rounded-2xl overflow-hidden border"
            style={{
              backgroundColor: 'var(--rk-surface)',
              borderColor: 'var(--rk-border-subtle)',
            }}
          >
            <img src={imageUrl} alt="Preview" className="w-full max-h-[380px] object-cover" />
            <div className="absolute bottom-3 right-3 flex items-center gap-2">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="px-3 py-1.5 rounded-full text-xs font-bold text-white bg-[#111625]/90 border border-white/15 cursor-pointer"
              >
                Change
              </button>
              <button
                type="button"
                onClick={() => setImageUrl(null)}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full text-xs font-bold text-[#FF6B6B] bg-[#1E0F19]/90 border border-red-500/30 cursor-pointer"
              >
                <Trash2 size={13} />
                Remove
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            <div
              className="text-[11px] font-bold tracking-wider uppercase"
              style={{ color: 'var(--rk-text-secondary)' }}
            >
              ADD TO YOUR POST
            </div>

            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="rounded-2xl border p-4 flex flex-col items-center gap-1.5 cursor-pointer transition-opacity hover:opacity-90"
                style={{
                  backgroundColor: 'var(--rk-surface)',
                  borderColor: 'var(--rk-border-subtle)',
                }}
              >
                <div
                  className="w-11 h-11 rounded-full flex items-center justify-center mb-1"
                  style={{ backgroundColor: 'rgba(112, 82, 255, 0.15)' }}
                >
                  <ImagePlus size={20} style={{ color: 'var(--rk-accent)' }} />
                </div>
                <div className="text-sm font-bold" style={{ color: 'var(--rk-text)' }}>
                  Photo Library
                </div>
                <div className="text-xs" style={{ color: 'var(--rk-text-muted)' }}>
                  Upload from device
                </div>
              </button>

              <button
                type="button"
                onClick={() => setUrlInputOpen((v) => !v)}
                className="rounded-2xl border p-4 flex flex-col items-center gap-1.5 cursor-pointer transition-opacity hover:opacity-90"
                style={{
                  backgroundColor: 'var(--rk-surface)',
                  borderColor: 'var(--rk-border-subtle)',
                }}
              >
                <div
                  className="w-11 h-11 rounded-full flex items-center justify-center mb-1"
                  style={{ backgroundColor: 'rgba(56, 189, 248, 0.15)' }}
                >
                  <Link2 size={20} style={{ color: '#38BDF8' }} />
                </div>
                <div className="text-sm font-bold" style={{ color: 'var(--rk-text)' }}>
                  Image URL
                </div>
                <div className="text-xs" style={{ color: 'var(--rk-text-muted)' }}>
                  Attach web photo
                </div>
              </button>
            </div>

            {urlInputOpen ? (
              <div className="flex items-center gap-2 pt-1">
                <input
                  type="url"
                  value={urlDraft}
                  onChange={(e) => setUrlDraft(e.target.value)}
                  placeholder="https://..."
                  className="flex-1 rounded-xl px-3.5 py-2.5 text-sm border outline-none"
                  style={{
                    backgroundColor: 'var(--rk-surface-secondary)',
                    borderColor: 'var(--rk-border)',
                    color: 'var(--rk-text)',
                  }}
                />
                <button
                  type="button"
                  onClick={handleApplyUrl}
                  className="px-4 py-2.5 rounded-xl text-sm font-bold text-white cursor-pointer"
                  style={{ backgroundColor: 'var(--rk-accent)' }}
                >
                  Attach
                </button>
              </div>
            ) : null}
          </div>
        )}

        {error ? (
          <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-xs text-red-400">
            {error}
          </div>
        ) : null}
      </div>
    </div>
  );
}
