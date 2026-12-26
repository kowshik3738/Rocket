import React, { useState } from 'react';
import { Bookmark, Heart, MessageCircle, Send, Trash2 } from 'lucide-react';
import { resolveMediaUrl } from '../config';
import { useRocket } from '../store';
import { formatRelativeTime, isVideoPostUrl, Post } from '../types';
import { ModalShell, RocketAvatar } from './ui';

export function PostCard({
  post,
  onSelectUser,
}: {
  post: Post;
  onSelectUser?: (uid: string) => void;
}) {
  const {
    users,
    currentUser,
    savedPostIds,
    toggleLikePost,
    toggleSavePost,
    addComment,
    deletePost,
  } = useRocket();

  const [commentsOpen, setCommentsOpen] = useState(false);
  const [commentText, setCommentText] = useState('');

  const author = users[post.authorUid] || {
    uid: post.authorUid,
    displayName: 'Orbit Member',
    username: 'member',
    email: '',
    bio: '',
  };

  const isSaved = savedPostIds.includes(post.postId);
  const isOwner = post.authorUid === currentUser.uid;

  const handleSubmitComment = (e: React.FormEvent) => {
    e.preventDefault();
    if (!commentText.trim()) return;
    addComment(post.postId, commentText);
    setCommentText('');
  };

  return (
    <>
      <article
        className="border-b px-4 py-4 transition-colors"
        style={{
          borderColor: 'var(--rk-border-subtle)',
          backgroundColor: 'var(--rk-bg)',
        }}
      >
        <div className="flex items-center justify-between gap-3 mb-3">
          <button
            type="button"
            onClick={() => onSelectUser?.(author.uid)}
            className="flex items-center gap-3 text-left cursor-pointer group"
          >
            <RocketAvatar
              uid={author.uid}
              name={author.displayName}
              photoUrl={author.photoUrl}
              size={40}
              online={author.online}
            />
            <div>
              <div className="flex items-center gap-1.5">
                <span
                  className="font-bold text-sm group-hover:underline"
                  style={{ color: 'var(--rk-text)' }}
                >
                  {author.displayName}
                </span>
                <span className="text-xs" style={{ color: 'var(--rk-text-muted)' }}>
                  · {formatRelativeTime(post.createdAt)}
                </span>
              </div>
              <div className="text-xs" style={{ color: 'var(--rk-text-secondary)' }}>
                @{author.username}
              </div>
            </div>
          </button>

          {isOwner ? (
            <button
              type="button"
              onClick={() => deletePost(post.postId)}
              title="Delete post"
              className="p-2 rounded-full cursor-pointer transition-opacity hover:opacity-80"
              style={{ color: 'var(--rk-text-muted)' }}
            >
              <Trash2 size={16} />
            </button>
          ) : null}
        </div>

        {post.text ? (
          <p
            className="text-[15px] leading-relaxed whitespace-pre-wrap mb-3"
            style={{ color: 'var(--rk-text)' }}
          >
            {post.text}
          </p>
        ) : null}

        {post.imageUrl ? (
          isVideoPostUrl(post.imageUrl) ? (
            <div
              className="rounded-2xl overflow-hidden border mb-3 bg-black"
              style={{
                borderColor: 'var(--rk-border-subtle)',
              }}
            >
              <video
                src={resolveMediaUrl(post.imageUrl)}
                controls
                playsInline
                preload="metadata"
                className="w-full max-h-[460px] object-contain bg-black"
              />
            </div>
          ) : (
            <div
              className="rounded-2xl overflow-hidden border mb-3"
              style={{
                borderColor: 'var(--rk-border-subtle)',
                backgroundColor: 'var(--rk-surface)',
              }}
            >
              <img
                src={resolveMediaUrl(post.imageUrl)}
                alt="Post attachment"
                className="w-full max-h-[420px] object-cover"
              />
            </div>
          )
        ) : null}

        <div className="flex items-center justify-between pt-1">
          <div className="flex items-center gap-5">
            <button
              type="button"
              onClick={() => toggleLikePost(post.postId)}
              className="inline-flex items-center gap-1.5 text-sm font-medium cursor-pointer transition-transform active:scale-95"
              style={{
                color: post.likedByViewer ? 'var(--rk-highlight)' : 'var(--rk-text-secondary)',
              }}
            >
              <Heart
                size={19}
                fill={post.likedByViewer ? 'currentColor' : 'none'}
              />
              <span>{post.likeCount}</span>
            </button>

            <button
              type="button"
              onClick={() => setCommentsOpen(true)}
              className="inline-flex items-center gap-1.5 text-sm font-medium cursor-pointer transition-opacity hover:opacity-80"
              style={{ color: 'var(--rk-text-secondary)' }}
            >
              <MessageCircle size={19} />
              <span>{post.comments.length}</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => toggleSavePost(post.postId)}
            aria-label={isSaved ? 'Remove bookmark' : 'Save post'}
            className="p-1.5 rounded-full cursor-pointer transition-transform active:scale-90"
            style={{
              color: isSaved ? 'var(--rk-accent)' : 'var(--rk-text-secondary)',
            }}
          >
            <Bookmark size={19} fill={isSaved ? 'currentColor' : 'none'} />
          </button>
        </div>
      </article>

      <ModalShell
        open={commentsOpen}
        onClose={() => setCommentsOpen(false)}
        title={`Comments (${post.comments.length})`}
      >
        <div className="p-4 space-y-4">
          {post.comments.length === 0 ? (
            <div className="text-center py-8 text-sm" style={{ color: 'var(--rk-text-muted)' }}>
              No comments yet. Start the conversation!
            </div>
          ) : (
            <div className="space-y-3">
              {post.comments.map((comment) => {
                const cAuthor = users[comment.authorUid];
                return (
                  <div key={comment.commentId} className="flex items-start gap-2.5">
                    <RocketAvatar
                      uid={comment.authorUid}
                      name={cAuthor?.displayName || 'User'}
                      photoUrl={cAuthor?.photoUrl}
                      size={32}
                    />
                    <div
                      className="flex-1 rounded-2xl px-3.5 py-2.5 border"
                      style={{
                        backgroundColor: 'var(--rk-surface-secondary)',
                        borderColor: 'var(--rk-border-subtle)',
                      }}
                    >
                      <div className="flex items-center justify-between gap-2 mb-0.5">
                        <span className="text-xs font-bold" style={{ color: 'var(--rk-text)' }}>
                          {cAuthor?.displayName || 'Member'}
                        </span>
                        <span className="text-[11px]" style={{ color: 'var(--rk-text-muted)' }}>
                          {formatRelativeTime(comment.createdAt)}
                        </span>
                      </div>
                      <p className="text-sm" style={{ color: 'var(--rk-text)' }}>
                        {comment.text}
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          <form onSubmit={handleSubmitComment} className="flex items-center gap-2 pt-2">
            <input
              type="text"
              value={commentText}
              onChange={(e) => setCommentText(e.target.value.slice(0, 500))}
              placeholder="Write a comment..."
              className="flex-1 rounded-full px-4 py-2.5 text-sm border outline-none"
              style={{
                backgroundColor: 'var(--rk-surface-secondary)',
                borderColor: 'var(--rk-border)',
                color: 'var(--rk-text)',
              }}
            />
            <button
              type="submit"
              disabled={!commentText.trim()}
              className="w-10 h-10 rounded-full flex items-center justify-center text-white cursor-pointer disabled:opacity-40"
              style={{ backgroundColor: 'var(--rk-accent)' }}
            >
              <Send size={16} />
            </button>
          </form>
        </div>
      </ModalShell>
    </>
  );
}
