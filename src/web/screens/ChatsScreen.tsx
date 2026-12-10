import React, { useMemo, useRef, useState } from 'react';
import {
  Archive,
  ArrowLeft,
  BellOff,
  Check,
  Edit3,
  ImagePlus,
  MoreVertical,
  Phone,
  Pin,
  Reply,
  Search,
  Send,
  Trash2,
  Users,
  Video,
  X,
} from 'lucide-react';
import { useRocket } from '../store';
import { ChatMessage, Conversation, formatChatTime, GroupChat, ReplyPreview } from '../types';
import { ModalShell, RocketAvatar, RocketBrand } from '../components/ui';

type FilterType = 'all' | 'direct' | 'groups';

type UnifiedChatItem =
  | { kind: 'group'; group: GroupChat; sortTime: number }
  | { kind: 'conversation'; conversation: Conversation; sortTime: number };

const QUICK_REACTIONS = ['❤️', '😂', '🔥', '🚀', '👍'];

export function ChatsScreen({
  initialActiveChat,
  onClearInitialChat,
  onOpenFriends,
  onOpenProfile,
}: {
  initialActiveChat: { id: string; isGroup: boolean } | null;
  onClearInitialChat: () => void;
  onOpenFriends: () => void;
  onOpenProfile: () => void;
}) {
  const {
    currentUser,
    users,
    friendIds,
    conversations,
    groups,
    chatPrefs,
    sendDirectMessage,
    sendGroupMessage,
    reactToMessage,
    deleteMessage,
    createGroup,
    updateChatPref,
    showToast,
  } = useRocket();

  const [activeFilter, setActiveFilter] = useState<FilterType>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [showArchivedView, setShowArchivedView] = useState(false);
  const [activeChat, setActiveChat] = useState<{ id: string; isGroup: boolean } | null>(
    initialActiveChat,
  );
  const [menuChatId, setMenuChatId] = useState<string | null>(null);

  // Create group modal
  const [createGroupOpen, setCreateGroupOpen] = useState(false);
  const [groupName, setGroupName] = useState('');
  const [groupDesc, setGroupDesc] = useState('');
  const [selectedMemberIds, setSelectedMemberIds] = useState<string[]>([]);

  // Chat composer
  const [draft, setDraft] = useState('');
  const [replyTo, setReplyTo] = useState<ReplyPreview | null>(null);
  const [reactionTargetId, setReactionTargetId] = useState<string | null>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);

  React.useEffect(() => {
    if (initialActiveChat) {
      setActiveChat(initialActiveChat);
      onClearInitialChat();
    }
  }, [initialActiveChat, onClearInitialChat]);

  const archivedCount = useMemo(() => {
    let count = 0;
    for (const c of conversations) {
      if (chatPrefs[c.id]?.archived && !chatPrefs[c.id]?.deleted) count += 1;
    }
    for (const g of groups) {
      if (chatPrefs[g.id]?.archived && !chatPrefs[g.id]?.deleted) count += 1;
    }
    return count;
  }, [conversations, groups, chatPrefs]);

  const visibleDirectCount = useMemo(
    () => conversations.filter((c) => !chatPrefs[c.id]?.deleted && !chatPrefs[c.id]?.archived).length,
    [conversations, chatPrefs],
  );
  const visibleGroupCount = useMemo(
    () => groups.filter((g) => !chatPrefs[g.id]?.deleted && !chatPrefs[g.id]?.archived).length,
    [groups, chatPrefs],
  );
  const totalVisibleCount = visibleDirectCount + visibleGroupCount;

  const listItems = useMemo(() => {
    const pinned: UnifiedChatItem[] = [];
    const regular: UnifiedChatItem[] = [];

    const includeArchived = showArchivedView;

    if (activeFilter === 'all' || activeFilter === 'groups' || includeArchived) {
      for (const group of groups) {
        const pref = chatPrefs[group.id];
        if (pref?.deleted) continue;
        if (Boolean(pref?.archived) !== includeArchived) continue;
        const item: UnifiedChatItem = { kind: 'group', group, sortTime: group.lastMessageAt };
        if (pref?.pinned && !includeArchived) pinned.push(item);
        else regular.push(item);
      }
    }

    if (activeFilter === 'all' || activeFilter === 'direct' || includeArchived) {
      for (const conversation of conversations) {
        const pref = chatPrefs[conversation.id];
        if (pref?.deleted) continue;
        if (Boolean(pref?.archived) !== includeArchived) continue;
        const item: UnifiedChatItem = {
          kind: 'conversation',
          conversation,
          sortTime: conversation.lastMessageAt,
        };
        if (pref?.pinned && !includeArchived) pinned.push(item);
        else regular.push(item);
      }
    }

    pinned.sort((a, b) => b.sortTime - a.sortTime);
    regular.sort((a, b) => b.sortTime - a.sortTime);
    const merged = [...pinned, ...regular];

    const clean = searchQuery.trim().toLowerCase();
    if (!clean) return merged;
    return merged.filter((item) => {
      if (item.kind === 'group') {
        return item.group.name.toLowerCase().includes(clean);
      }
      const u = users[item.conversation.otherUid];
      if (!u) return false;
      return (
        u.displayName.toLowerCase().includes(clean) || u.username.toLowerCase().includes(clean)
      );
    });
  }, [activeFilter, groups, conversations, chatPrefs, showArchivedView, searchQuery, users]);

  const handleCreateGroup = (e: React.FormEvent) => {
    e.preventDefault();
    if (!groupName.trim()) return;
    const id = createGroup(groupName, groupDesc, selectedMemberIds);
    setGroupName('');
    setGroupDesc('');
    setSelectedMemberIds([]);
    setCreateGroupOpen(false);
    setActiveChat({ id, isGroup: true });
  };

  // Active Chat Thread View
  if (activeChat) {
    const conv = !activeChat.isGroup
      ? conversations.find((c) => c.id === activeChat.id)
      : undefined;
    const grp = activeChat.isGroup ? groups.find((g) => g.id === activeChat.id) : undefined;
    const otherUser = conv ? users[conv.otherUid] : undefined;
    const messages: ChatMessage[] = conv ? conv.messages : grp ? grp.messages : [];
    const title = grp ? grp.name : otherUser?.displayName || 'Conversation';
    const subtitle = grp
      ? `${grp.memberIds.length} members`
      : otherUser?.online
        ? 'Online now'
        : `@${otherUser?.username || 'member'}`;

    const handleSend = (e: React.FormEvent) => {
      e.preventDefault();
      if (!draft.trim()) return;
      if (activeChat.isGroup) {
        sendGroupMessage(activeChat.id, draft, { replyTo });
      } else {
        sendDirectMessage(activeChat.id, draft, { replyTo });
      }
      setDraft('');
      setReplyTo(null);
    };

    const handleImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result === 'string') {
          if (activeChat.isGroup) {
            sendGroupMessage(activeChat.id, '', { imageUrl: reader.result, replyTo });
          } else {
            sendDirectMessage(activeChat.id, '', { imageUrl: reader.result, replyTo });
          }
          setReplyTo(null);
        }
      };
      reader.readAsDataURL(file);
    };

    return (
      <div className="flex flex-col h-[calc(100vh-84px)]">
        {/* Chat Header */}
        <header
          className="flex items-center justify-between px-3 py-3 border-b shrink-0"
          style={{
            backgroundColor: 'var(--rk-surface)',
            borderColor: 'var(--rk-border-subtle)',
          }}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => {
                setActiveChat(null);
                setReplyTo(null);
                setReactionTargetId(null);
              }}
              className="w-9 h-9 rounded-full flex items-center justify-center cursor-pointer"
              style={{ color: 'var(--rk-text)' }}
              aria-label="Back to messages"
            >
              <ArrowLeft size={20} />
            </button>
            <RocketAvatar
              uid={grp ? grp.id : otherUser?.uid || activeChat.id}
              name={title}
              photoUrl={otherUser?.photoUrl}
              size={38}
              online={otherUser?.online}
              colorOverride={grp ? '#38BDF8' : undefined}
            />
            <div className="min-w-0">
              <div className="font-bold text-sm truncate" style={{ color: 'var(--rk-text)' }}>
                {title}
              </div>
              <div
                className="text-xs truncate"
                style={{
                  color: otherUser?.online ? 'var(--rk-success)' : 'var(--rk-text-secondary)',
                }}
              >
                {subtitle}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() =>
                showToast('Voice calls require the Rocket native mobile app (WebRTC).')
              }
              className="w-9 h-9 rounded-full flex items-center justify-center cursor-pointer"
              style={{
                backgroundColor: 'var(--rk-surface-secondary)',
                color: 'var(--rk-text)',
              }}
              title="Voice call"
            >
              <Phone size={16} />
            </button>
            <button
              type="button"
              onClick={() =>
                showToast('Video calls require the Rocket native mobile app (WebRTC).')
              }
              className="w-9 h-9 rounded-full flex items-center justify-center cursor-pointer"
              style={{
                backgroundColor: 'var(--rk-surface-secondary)',
                color: 'var(--rk-text)',
              }}
              title="Video call"
            >
              <Video size={16} />
            </button>
          </div>
        </header>

        {/* Messages */}
        <div className="flex-1 overflow-y-auto px-4 py-4 space-y-3">
          {messages.length === 0 ? (
            <div className="text-center py-16 text-sm" style={{ color: 'var(--rk-text-muted)' }}>
              Say hello to start your conversation with {title}.
            </div>
          ) : (
            messages.map((msg) => {
              const isMe = msg.senderId === currentUser.uid;
              const sender = users[msg.senderId];
              const reactions = Object.values(msg.reactions || {});

              return (
                <div
                  key={msg.id}
                  className={`flex flex-col ${isMe ? 'items-end' : 'items-start'}`}
                >
                  {activeChat.isGroup && !isMe ? (
                    <span
                      className="text-[11px] font-semibold mb-1 px-1"
                      style={{ color: 'var(--rk-text-secondary)' }}
                    >
                      {sender?.displayName || 'Member'}
                    </span>
                  ) : null}

                  <div className="group flex items-end gap-1.5 max-w-[82%]">
                    {isMe && !msg.deleted ? (
                      <div className="opacity-0 group-hover:opacity-100 flex items-center gap-1 transition-opacity">
                        <button
                          type="button"
                          onClick={() =>
                            setReplyTo({
                              messageId: msg.id,
                              senderName: 'You',
                              text: msg.text || 'Photo',
                            })
                          }
                          className="p-1 rounded-full cursor-pointer"
                          style={{ color: 'var(--rk-text-muted)' }}
                          title="Reply"
                        >
                          <Reply size={13} />
                        </button>
                        <button
                          type="button"
                          onClick={() => deleteMessage(activeChat.id, activeChat.isGroup, msg.id)}
                          className="p-1 rounded-full cursor-pointer"
                          style={{ color: 'var(--rk-text-muted)' }}
                          title="Delete"
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    ) : null}

                    <div
                      onClick={() =>
                        setReactionTargetId((prev) => (prev === msg.id ? null : msg.id))
                      }
                      className="rounded-2xl px-3.5 py-2.5 text-sm cursor-pointer border"
                      style={{
                        backgroundColor: msg.deleted
                          ? 'transparent'
                          : isMe
                            ? 'var(--rk-accent)'
                            : 'var(--rk-surface-secondary)',
                        borderColor: msg.deleted
                          ? 'var(--rk-border-subtle)'
                          : isMe
                            ? 'transparent'
                            : 'var(--rk-border-subtle)',
                        color: msg.deleted
                          ? 'var(--rk-text-muted)'
                          : isMe
                            ? '#FFFFFF'
                            : 'var(--rk-text)',
                      }}
                    >
                      {msg.replyTo ? (
                        <div
                          className="text-[11px] rounded-lg px-2.5 py-1.5 mb-2 border-l-2"
                          style={{
                            backgroundColor: isMe
                              ? 'rgba(0,0,0,0.2)'
                              : 'rgba(112, 82, 255, 0.12)',
                            borderColor: isMe ? '#FFFFFF' : 'var(--rk-accent)',
                          }}
                        >
                          <div className="font-bold opacity-90">{msg.replyTo.senderName}</div>
                          <div className="truncate opacity-80">{msg.replyTo.text}</div>
                        </div>
                      ) : null}

                      {msg.imageUrl ? (
                        <img
                          src={msg.imageUrl}
                          alt="Attachment"
                          className="rounded-xl max-h-60 object-cover mb-1.5"
                        />
                      ) : null}

                      {msg.text ? (
                        <p className={msg.deleted ? 'italic text-xs' : 'leading-relaxed'}>
                          {msg.text}
                        </p>
                      ) : null}

                      <div
                        className={`text-[10px] mt-1 ${
                          isMe ? 'text-white/75 text-right' : 'text-right'
                        }`}
                        style={!isMe ? { color: 'var(--rk-text-muted)' } : undefined}
                      >
                        {formatChatTime(msg.createdAt)}
                      </div>
                    </div>

                    {!isMe && !msg.deleted ? (
                      <button
                        type="button"
                        onClick={() =>
                          setReplyTo({
                            messageId: msg.id,
                            senderName: sender?.displayName || 'Friend',
                            text: msg.text || 'Photo',
                          })
                        }
                        className="opacity-0 group-hover:opacity-100 p-1 rounded-full cursor-pointer transition-opacity"
                        style={{ color: 'var(--rk-text-muted)' }}
                        title="Reply"
                      >
                        <Reply size={13} />
                      </button>
                    ) : null}
                  </div>

                  {reactions.length > 0 ? (
                    <div
                      className="flex items-center gap-1 px-2 py-0.5 rounded-full text-xs -mt-1.5 border"
                      style={{
                        backgroundColor: 'var(--rk-surface)',
                        borderColor: 'var(--rk-border)',
                      }}
                    >
                      {reactions.map((emoji, idx) => (
                        <span key={`${msg.id}-r-${idx}`}>{emoji}</span>
                      ))}
                    </div>
                  ) : null}

                  {reactionTargetId === msg.id && !msg.deleted ? (
                    <div
                      className="flex items-center gap-1 mt-1 px-2 py-1 rounded-full border shadow-lg"
                      style={{
                        backgroundColor: 'var(--rk-surface)',
                        borderColor: 'var(--rk-border)',
                      }}
                    >
                      {QUICK_REACTIONS.map((emoji) => (
                        <button
                          key={emoji}
                          type="button"
                          onClick={() => {
                            reactToMessage(activeChat.id, activeChat.isGroup, msg.id, emoji);
                            setReactionTargetId(null);
                          }}
                          className="w-7 h-7 rounded-full hover:scale-125 transition-transform cursor-pointer"
                        >
                          {emoji}
                        </button>
                      ))}
                    </div>
                  ) : null}
                </div>
              );
            })
          )}
        </div>

        {/* Reply Banner */}
        {replyTo ? (
          <div
            className="flex items-center justify-between px-4 py-2 border-t text-xs"
            style={{
              backgroundColor: 'var(--rk-surface)',
              borderColor: 'var(--rk-border-subtle)',
            }}
          >
            <div className="min-w-0">
              <span className="font-bold" style={{ color: 'var(--rk-accent)' }}>
                Replying to {replyTo.senderName}
              </span>
              <div className="truncate" style={{ color: 'var(--rk-text-secondary)' }}>
                {replyTo.text}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setReplyTo(null)}
              className="p-1 cursor-pointer"
              style={{ color: 'var(--rk-text-muted)' }}
            >
              <X size={15} />
            </button>
          </div>
        ) : null}

        {/* Composer */}
        <form
          onSubmit={handleSend}
          className="flex items-center gap-2 px-3 py-3 border-t shrink-0"
          style={{
            backgroundColor: 'var(--rk-surface)',
            borderColor: 'var(--rk-border-subtle)',
          }}
        >
          <input
            ref={imageInputRef}
            type="file"
            accept="image/*"
            onChange={handleImageUpload}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => imageInputRef.current?.click()}
            className="w-10 h-10 rounded-full flex items-center justify-center cursor-pointer"
            style={{
              backgroundColor: 'var(--rk-surface-secondary)',
              color: 'var(--rk-text-secondary)',
            }}
            title="Send photo"
          >
            <ImagePlus size={18} />
          </button>

          <input
            type="text"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="Message..."
            className="flex-1 rounded-full px-4 py-2.5 text-sm border outline-none"
            style={{
              backgroundColor: 'var(--rk-surface-secondary)',
              borderColor: 'var(--rk-border)',
              color: 'var(--rk-text)',
            }}
          />

          <button
            type="submit"
            disabled={!draft.trim()}
            className="w-10 h-10 rounded-full flex items-center justify-center text-white cursor-pointer disabled:opacity-40"
            style={{ backgroundColor: 'var(--rk-accent)' }}
          >
            <Send size={16} />
          </button>
        </form>
      </div>
    );
  }

  // Chats List View
  return (
    <div className="pb-28">
      {/* Header */}
      <header className="flex items-center justify-between px-4 pt-3 pb-2">
        <RocketBrand compact showSpark />

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setCreateGroupOpen(true)}
            title="Create group"
            className="w-9 h-9 rounded-full flex items-center justify-center cursor-pointer"
            style={{
              backgroundColor: 'var(--rk-surface-secondary)',
              color: 'var(--rk-text)',
            }}
          >
            <Users size={18} />
          </button>
          <button
            type="button"
            onClick={onOpenFriends}
            title="Start conversation"
            className="w-9 h-9 rounded-full flex items-center justify-center cursor-pointer"
            style={{
              backgroundColor: 'var(--rk-surface-secondary)',
              color: 'var(--rk-text)',
            }}
          >
            <Edit3 size={17} />
          </button>
          <button type="button" onClick={onOpenProfile} className="cursor-pointer">
            <RocketAvatar
              uid={currentUser.uid}
              name={currentUser.displayName}
              photoUrl={currentUser.photoUrl}
              size={36}
            />
          </button>
        </div>
      </header>

      <div className="px-4 pt-2 space-y-3">
        <div>
          <div className="flex items-center gap-2">
            {showArchivedView ? (
              <button
                type="button"
                onClick={() => setShowArchivedView(false)}
                className="p-1 -ml-1 rounded-full cursor-pointer"
                style={{ color: 'var(--rk-text)' }}
              >
                <ArrowLeft size={20} />
              </button>
            ) : null}
            <h1 className="text-2xl font-extrabold tracking-tight" style={{ color: 'var(--rk-text)' }}>
              {showArchivedView ? 'Archived' : 'Messages'}
            </h1>
            {!showArchivedView && totalVisibleCount > 0 ? (
              <span
                className="text-xs font-bold px-2 py-0.5 rounded-full"
                style={{
                  backgroundColor: 'var(--rk-surface-secondary)',
                  color: 'var(--rk-text-secondary)',
                }}
              >
                {totalVisibleCount}
              </span>
            ) : null}
          </div>
          <p className="text-sm mt-0.5" style={{ color: 'var(--rk-text-secondary)' }}>
            {showArchivedView ? 'Chats tucked away from your main inbox.' : 'Keep the conversation moving.'}
          </p>
        </div>

        {/* Search Bar */}
        <div
          className="flex items-center gap-2 h-11 rounded-full border px-3.5"
          style={{
            backgroundColor: 'var(--rk-surface-secondary)',
            borderColor: 'var(--rk-border-subtle)',
          }}
        >
          <Search size={17} style={{ color: 'var(--rk-text-secondary)' }} />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search conversations..."
            className="flex-1 bg-transparent text-sm outline-none"
            style={{ color: 'var(--rk-text)' }}
          />
          {searchQuery ? (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="cursor-pointer"
              style={{ color: 'var(--rk-text-muted)' }}
            >
              <X size={16} />
            </button>
          ) : null}
        </div>

        {/* Filter Pills */}
        {!showArchivedView && visibleDirectCount > 0 && visibleGroupCount > 0 ? (
          <div className="flex items-center gap-2">
            {(
              [
                { id: 'all', label: `All ${totalVisibleCount}` },
                { id: 'direct', label: `Direct ${visibleDirectCount}` },
                { id: 'groups', label: `Groups ${visibleGroupCount}` },
              ] as const
            ).map((f) => {
              const selected = activeFilter === f.id;
              return (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setActiveFilter(f.id)}
                  className="px-3.5 py-1.5 rounded-full text-xs font-bold border cursor-pointer transition-colors"
                  style={{
                    backgroundColor: selected ? 'var(--rk-surface-secondary)' : 'transparent',
                    borderColor: selected ? 'var(--rk-accent)' : 'var(--rk-border-subtle)',
                    color: selected ? 'var(--rk-text)' : 'var(--rk-text-muted)',
                  }}
                >
                  {f.label}
                </button>
              );
            })}
          </div>
        ) : null}

        {/* Archived Banner */}
        {!showArchivedView && archivedCount > 0 ? (
          <button
            type="button"
            onClick={() => setShowArchivedView(true)}
            className="w-full flex items-center justify-between px-3.5 py-2.5 rounded-2xl border cursor-pointer"
            style={{
              backgroundColor: 'var(--rk-surface)',
              borderColor: 'var(--rk-border-subtle)',
            }}
          >
            <div className="flex items-center gap-3">
              <div
                className="w-9 h-9 rounded-xl border flex items-center justify-center"
                style={{
                  backgroundColor: 'var(--rk-surface-secondary)',
                  borderColor: 'var(--rk-border-subtle)',
                }}
              >
                <Archive size={16} style={{ color: 'var(--rk-accent)' }} />
              </div>
              <div className="text-left">
                <div className="text-sm font-semibold" style={{ color: 'var(--rk-text)' }}>
                  Archived
                </div>
                <div className="text-xs" style={{ color: 'var(--rk-text-muted)' }}>
                  {archivedCount} {archivedCount === 1 ? 'chat' : 'chats'}
                </div>
              </div>
            </div>
            <span className="text-xs" style={{ color: 'var(--rk-text-muted)' }}>
              View →
            </span>
          </button>
        ) : null}
      </div>

      {/* Chat Rows */}
      <div className="mt-3">
        {listItems.length === 0 ? (
          <div className="text-center py-14 px-6 space-y-3">
            <div className="font-bold text-base" style={{ color: 'var(--rk-text)' }}>
              {searchQuery ? 'No results' : 'No conversations here'}
            </div>
            <p className="text-sm" style={{ color: 'var(--rk-text-secondary)' }}>
              {searchQuery
                ? `No conversations matching "${searchQuery}".`
                : 'Open a chat from your friends list or create a group.'}
            </p>
          </div>
        ) : (
          listItems.map((item) => {
            const id = item.kind === 'group' ? item.group.id : item.conversation.id;
            const pref = chatPrefs[id];
            const isGroup = item.kind === 'group';
            const other = !isGroup ? users[item.conversation.otherUid] : undefined;
            const title = isGroup ? item.group.name : other?.displayName || 'Friend';
            const preview = isGroup
              ? item.group.lastMessage || 'Group created'
              : item.conversation.lastMessage || 'Start a conversation';
            const time = formatChatTime(item.sortTime);

            return (
              <div
                key={id}
                className="relative flex items-center gap-3 px-4 py-3 border-b hover:bg-white/[0.02] transition-colors"
                style={{ borderColor: 'var(--rk-border-subtle)' }}
              >
                <button
                  type="button"
                  onClick={() => setActiveChat({ id, isGroup })}
                  className="flex-1 flex items-center gap-3 min-w-0 text-left cursor-pointer"
                >
                  <RocketAvatar
                    uid={isGroup ? id : other?.uid || id}
                    name={title}
                    photoUrl={other?.photoUrl}
                    size={48}
                    online={other?.online}
                    colorOverride={isGroup ? '#38BDF8' : undefined}
                  />

                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span
                          className="font-bold text-sm truncate"
                          style={{ color: 'var(--rk-text)' }}
                        >
                          {title}
                        </span>
                        {pref?.pinned ? (
                          <Pin size={12} style={{ color: 'var(--rk-accent)' }} />
                        ) : null}
                        {pref?.muted ? (
                          <BellOff size={12} style={{ color: 'var(--rk-text-muted)' }} />
                        ) : null}
                      </div>
                      <span className="text-[11px] shrink-0" style={{ color: 'var(--rk-text-muted)' }}>
                        {time}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2 mt-0.5">
                      <p
                        className="text-xs truncate"
                        style={{ color: 'var(--rk-text-secondary)' }}
                      >
                        {preview}
                      </p>
                      {!isGroup && item.conversation.unreadCount > 0 ? (
                        <span
                          className="w-5 h-5 rounded-full text-[10px] font-bold text-white flex items-center justify-center shrink-0"
                          style={{ backgroundColor: 'var(--rk-accent)' }}
                        >
                          {item.conversation.unreadCount}
                        </span>
                      ) : null}
                    </div>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => setMenuChatId((prev) => (prev === id ? null : id))}
                  className="p-1.5 rounded-full cursor-pointer"
                  style={{ color: 'var(--rk-text-muted)' }}
                  aria-label="Chat options"
                >
                  <MoreVertical size={16} />
                </button>

                {menuChatId === id ? (
                  <div
                    className="absolute right-4 top-12 z-30 w-44 rounded-2xl border shadow-xl py-1.5"
                    style={{
                      backgroundColor: 'var(--rk-surface)',
                      borderColor: 'var(--rk-border)',
                    }}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        updateChatPref(id, { pinned: !pref?.pinned });
                        setMenuChatId(null);
                      }}
                      className="w-full flex items-center gap-2.5 px-3.5 py-2 text-xs font-semibold cursor-pointer hover:bg-white/5"
                      style={{ color: 'var(--rk-text)' }}
                    >
                      <Pin size={14} /> {pref?.pinned ? 'Unpin chat' : 'Pin chat'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        updateChatPref(id, { muted: !pref?.muted });
                        setMenuChatId(null);
                      }}
                      className="w-full flex items-center gap-2.5 px-3.5 py-2 text-xs font-semibold cursor-pointer hover:bg-white/5"
                      style={{ color: 'var(--rk-text)' }}
                    >
                      <BellOff size={14} /> {pref?.muted ? 'Unmute' : 'Mute'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        updateChatPref(id, { archived: !pref?.archived, pinned: false });
                        setMenuChatId(null);
                      }}
                      className="w-full flex items-center gap-2.5 px-3.5 py-2 text-xs font-semibold cursor-pointer hover:bg-white/5"
                      style={{ color: 'var(--rk-text)' }}
                    >
                      <Archive size={14} /> {pref?.archived ? 'Unarchive' : 'Archive'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        updateChatPref(id, { deleted: true });
                        setMenuChatId(null);
                        showToast('Chat removed from your view');
                      }}
                      className="w-full flex items-center gap-2.5 px-3.5 py-2 text-xs font-semibold text-red-400 cursor-pointer hover:bg-white/5"
                    >
                      <Trash2 size={14} /> Delete chat
                    </button>
                  </div>
                ) : null}
              </div>
            );
          })
        )}
      </div>

      {/* Create Group Modal */}
      <ModalShell
        open={createGroupOpen}
        onClose={() => setCreateGroupOpen(false)}
        title="New group chat"
      >
        <form onSubmit={handleCreateGroup} className="p-5 space-y-4">
          <div className="space-y-1.5">
            <label className="text-xs font-bold uppercase" style={{ color: 'var(--rk-text-muted)' }}>
              Group name
            </label>
            <input
              type="text"
              value={groupName}
              onChange={(e) => setGroupName(e.target.value)}
              placeholder="e.g. Weekend Plans 🚀"
              className="w-full rounded-xl px-3.5 py-2.5 text-sm border outline-none"
              style={{
                backgroundColor: 'var(--rk-surface-secondary)',
                borderColor: 'var(--rk-border)',
                color: 'var(--rk-text)',
              }}
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-bold uppercase" style={{ color: 'var(--rk-text-muted)' }}>
              Description (optional)
            </label>
            <input
              type="text"
              value={groupDesc}
              onChange={(e) => setGroupDesc(e.target.value)}
              placeholder="What is this group about?"
              className="w-full rounded-xl px-3.5 py-2.5 text-sm border outline-none"
              style={{
                backgroundColor: 'var(--rk-surface-secondary)',
                borderColor: 'var(--rk-border)',
                color: 'var(--rk-text)',
              }}
            />
          </div>

          <div className="space-y-2">
            <div className="text-xs font-bold uppercase" style={{ color: 'var(--rk-text-muted)' }}>
              Add friends ({selectedMemberIds.length})
            </div>
            <div className="space-y-1 max-h-48 overflow-y-auto">
              {friendIds.map((uid) => {
                const friend = users[uid];
                if (!friend) return null;
                const selected = selectedMemberIds.includes(uid);
                return (
                  <button
                    key={uid}
                    type="button"
                    onClick={() =>
                      setSelectedMemberIds((prev) =>
                        prev.includes(uid) ? prev.filter((id) => id !== uid) : [...prev, uid],
                      )
                    }
                    className="w-full flex items-center justify-between px-3 py-2 rounded-xl cursor-pointer"
                    style={{ backgroundColor: 'var(--rk-surface-secondary)' }}
                  >
                    <div className="flex items-center gap-2.5">
                      <RocketAvatar uid={uid} name={friend.displayName} size={32} />
                      <div className="text-left">
                        <div className="text-sm font-semibold" style={{ color: 'var(--rk-text)' }}>
                          {friend.displayName}
                        </div>
                        <div className="text-xs" style={{ color: 'var(--rk-text-muted)' }}>
                          @{friend.username}
                        </div>
                      </div>
                    </div>
                    <div
                      className="w-5 h-5 rounded-md border flex items-center justify-center"
                      style={{
                        backgroundColor: selected ? 'var(--rk-accent)' : 'transparent',
                        borderColor: selected ? 'var(--rk-accent)' : 'var(--rk-border)',
                        color: '#FFFFFF',
                      }}
                    >
                      {selected ? <Check size={13} /> : null}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          <button
            type="submit"
            disabled={!groupName.trim()}
            className="w-full py-3 rounded-full text-sm font-bold text-white cursor-pointer disabled:opacity-40"
            style={{ backgroundColor: 'var(--rk-accent)' }}
          >
            Create Group
          </button>
        </form>
      </ModalShell>
    </div>
  );
}
