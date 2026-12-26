import React, { useRef, useState } from 'react';
import { Film, ImagePlus, Link2, Trash2, Users, X } from 'lucide-react';
import { resolveMediaUrl } from '../config';
import { uploadMediaFile } from '../media-upload';
import { useRocket } from '../store';
import { isVideoPostUrl } from '../types';
import { RocketAvatar } from '../components/ui';

const VIDEO_EXT_RE = /\.(mp4|mov|webm|mkv|m4v|ogv|ogg|3gp)$/i;
const IMAGE_EXT_RE = /\.(jpe?g|png|webp|gif|heic|heif|bmp)$/i;
const MAX_POST_MEDIA_BYTES = 48 * 1024 * 1024;

export function CreatePostScreen({ onDone }: { onDone: () => void }) {
  const { currentUser, createPost } = useRocket();
  const [text, setText] = useState('');
  const [mediaUrl, setMediaUrl] = useState<string | null>(null);
  const [mediaType, setMediaType] = useState<'image' | 'video' | null>(null);
  const [urlInputOpen, setUrlInputOpen] = useState(false);
  const [urlDraft, setUrlDraft] = useState('');
  const [urlKind, setUrlKind] = useState<'image' | 'video'>('image');
  const [error, setError] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [uploadingMedia, setUploadingMedia] = useState(false);
  const [uploadingKind, setUploadingKind] = useState<'image' | 'video'>('image');
  const [uploadProgress, setUploadProgress] = useState(0);
  const canPublish = (text.trim().length > 0 || mediaUrl !== null) && !uploadingMedia;

  const openFilePicker = () => {
    if (uploadingMedia) return;
    // Clear value before opening picker so Android WebView always fires onChange cleanly
    if (fileInputRef.current) fileInputRef.current.value = '';
    fileInputRef.current?.click();
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const isVideo = file.type.startsWith('video/') || VIDEO_EXT_RE.test(file.name || '');
    const isImage = !isVideo && (file.type.startsWith('image/') || IMAGE_EXT_RE.test(file.name || ''));
    if (!isImage && !isVideo) {
      setError('Please select a valid photo or video file.');
      return;
    }
    if (file.size > MAX_POST_MEDIA_BYTES) {
      setError(
        isVideo
          ? 'Video is too large (max 48 MB). Try a shorter clip.'
          : 'Image is too large (max 48 MB).',
      );
      return;
    }
    setUploadingMedia(true);
    setUploadingKind(isVideo ? 'video' : 'image');
    setUploadProgress(0);
    setError('');
    try {
      const uploaded = await uploadMediaFile(file, {
        compressImage: isImage,
        maxBytes: MAX_POST_MEDIA_BYTES,
        onProgress: (pct) => setUploadProgress(pct),
      });
      setMediaUrl(uploaded.url);
      setMediaType(isVideo ? 'video' : 'image');
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : isVideo
            ? 'Failed to upload video.'
            : 'Failed to upload image.',
      );
    } finally {
      setUploadingMedia(false);
      setUploadProgress(0);
    }
  };

  const handleApplyUrl = () => {
    const clean = urlDraft.trim();
    if (!/^https?:\/\//i.test(clean)) {
      setError('Enter a valid http:// or https:// photo or video URL.');
      return;
    }
    const detectedType = isVideoPostUrl(clean) ? 'video' : urlKind;
    setMediaUrl(clean);
    setMediaType(detectedType);
    setUrlDraft('');
    setUrlInputOpen(false);
    setError('');
  };

  const handlePublish = () => {
    if (!canPublish) return;
    createPost(text, mediaUrl, mediaType ?? undefined);
    setText('');
    setMediaUrl(null);
    setMediaType(null);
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

        {/* Media Preview or Attachment Cards */}
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*,video/*"
          onChange={handleFileChange}
          className="hidden"
        />

        {mediaUrl ? (
          <div
            className="relative rounded-2xl overflow-hidden border"
            style={{
              backgroundColor: mediaType === 'video' ? '#000' : 'var(--rk-surface)',
              borderColor: 'var(--rk-border-subtle)',
            }}
          >
            {mediaType === 'video' ? (
              <video
                src={resolveMediaUrl(mediaUrl)}
                controls
                playsInline
                preload="metadata"
                className="w-full max-h-[380px] object-contain bg-black"
              />
            ) : (
              <img
                src={resolveMediaUrl(mediaUrl)}
                alt="Preview"
                className="w-full max-h-[380px] object-cover"
              />
            )}
            <div
              className={`absolute right-3 flex items-center gap-2 ${
                mediaType === 'video' ? 'top-3' : 'bottom-3'
              }`}
            >
              <button
                type="button"
                onClick={openFilePicker}
                disabled={uploadingMedia}
                className="px-3 py-1.5 rounded-full text-xs font-bold text-white bg-[#111625]/90 border border-white/15 cursor-pointer disabled:opacity-50"
              >
                {uploadingMedia ? `${uploadProgress}%` : 'Change'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setMediaUrl(null);
                  setMediaType(null);
                }}
                disabled={uploadingMedia}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full text-xs font-bold text-[#FF6B6B] bg-[#1E0F19]/90 border border-red-500/30 cursor-pointer disabled:opacity-50"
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
                onClick={openFilePicker}
                disabled={uploadingMedia}
                className="rounded-2xl border p-4 flex flex-col items-center gap-1.5 cursor-pointer transition-opacity hover:opacity-90 disabled:opacity-70"
                style={{
                  backgroundColor: 'var(--rk-surface)',
                  borderColor: 'var(--rk-border-subtle)',
                }}
              >
                <div
                  className="w-11 h-11 rounded-full flex items-center justify-center mb-1"
                  style={{ backgroundColor: 'rgba(112, 82, 255, 0.15)' }}
                >
                  {uploadingMedia && uploadingKind === 'video' ? (
                    <Film size={20} style={{ color: 'var(--rk-accent)' }} />
                  ) : (
                    <ImagePlus size={20} style={{ color: 'var(--rk-accent)' }} />
                  )}
                </div>
                <div className="text-sm font-bold" style={{ color: 'var(--rk-text)' }}>
                  {uploadingMedia
                    ? `Uploading ${uploadingKind === 'video' ? 'video ' : ''}${uploadProgress}%`
                    : 'Photo / Video'}
                </div>
                <div className="text-xs text-center" style={{ color: 'var(--rk-text-muted)' }}>
                  {uploadingMedia ? 'Please wait...' : 'Upload from device'}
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
                  Media URL
                </div>
                <div className="text-xs text-center" style={{ color: 'var(--rk-text-muted)' }}>
                  Photo or video link
                </div>
              </button>
            </div>

            {urlInputOpen ? (
              <div className="space-y-2 pt-1">
                <div className="flex items-center gap-2">
                  <input
                    type="url"
                    value={urlDraft}
                    onChange={(e) => {
                      const next = e.target.value;
                      setUrlDraft(next);
                      if (isVideoPostUrl(next)) setUrlKind('video');
                    }}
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
                <div className="flex items-center gap-2 text-xs">
                  <span style={{ color: 'var(--rk-text-muted)' }}>Type:</span>
                  <button
                    type="button"
                    onClick={() => setUrlKind('image')}
                    className="px-2.5 py-1 rounded-full font-semibold border cursor-pointer"
                    style={{
                      borderColor:
                        urlKind === 'image' ? 'var(--rk-accent)' : 'var(--rk-border-subtle)',
                      color: urlKind === 'image' ? 'var(--rk-accent)' : 'var(--rk-text-secondary)',
                      backgroundColor:
                        urlKind === 'image' ? 'rgba(112, 82, 255, 0.12)' : 'transparent',
                    }}
                  >
                    Photo
                  </button>
                  <button
                    type="button"
                    onClick={() => setUrlKind('video')}
                    className="px-2.5 py-1 rounded-full font-semibold border cursor-pointer"
                    style={{
                      borderColor:
                        urlKind === 'video' ? 'var(--rk-accent)' : 'var(--rk-border-subtle)',
                      color: urlKind === 'video' ? 'var(--rk-accent)' : 'var(--rk-text-secondary)',
                      backgroundColor:
                        urlKind === 'video' ? 'rgba(112, 82, 255, 0.12)' : 'transparent',
                    }}
                  >
                    Video
                  </button>
                </div>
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
