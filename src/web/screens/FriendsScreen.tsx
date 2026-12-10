import React, { useMemo, useState } from 'react';
import { ArrowLeft, Check, MessageCircle, Search, UserMinus, UserPlus, X } from 'lucide-react';
import { useRocket } from '../store';
import { RocketAvatar } from '../components/ui';

export function FriendsScreen({
  onBack,
  onStartChat,
}: {
  onBack: () => void;
  onStartChat: (uid: string) => void;
}) {
  const {
    currentUser,
    users,
    friendIds,
    incomingRequestIds,
    acceptFriendRequest,
    declineFriendRequest,
    addFriend,
    removeFriend,
  } = useRocket();

  const [query, setQuery] = useState('');

  const clean = query.trim().toLowerCase();

  const friends = useMemo(
    () =>
      friendIds
        .map((id) => users[id])
        .filter((u): u is NonNullable<typeof u> => Boolean(u))
        .filter(
          (u) =>
            !clean ||
            u.displayName.toLowerCase().includes(clean) ||
            u.username.toLowerCase().includes(clean),
        ),
    [friendIds, users, clean],
  );

  const requests = useMemo(
    () =>
      incomingRequestIds
        .map((id) => users[id])
        .filter((u): u is NonNullable<typeof u> => Boolean(u)),
    [incomingRequestIds, users],
  );

  const discover = useMemo(
    () =>
      Object.values(users).filter(
        (u) =>
          u.uid !== currentUser.uid &&
          !friendIds.includes(u.uid) &&
          !incomingRequestIds.includes(u.uid) &&
          (!clean ||
            u.displayName.toLowerCase().includes(clean) ||
            u.username.toLowerCase().includes(clean)),
      ),
    [users, currentUser.uid, friendIds, incomingRequestIds, clean],
  );

  return (
    <div className="pb-28">
      <header
        className="flex items-center gap-3 px-4 py-3 border-b"
        style={{ borderColor: 'var(--rk-border-subtle)' }}
      >
        <button
          type="button"
          onClick={onBack}
          className="w-9 h-9 rounded-full flex items-center justify-center cursor-pointer"
          style={{ color: 'var(--rk-text)' }}
        >
          <ArrowLeft size={20} />
        </button>
        <h1 className="text-lg font-extrabold" style={{ color: 'var(--rk-text)' }}>
          Friends & Orbit
        </h1>
      </header>

      <div className="p-4 space-y-6">
        {/* Search */}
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
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search people by name or @username..."
            className="flex-1 bg-transparent text-sm outline-none"
            style={{ color: 'var(--rk-text)' }}
          />
        </div>

        {/* Friend Requests */}
        {requests.length > 0 ? (
          <section className="space-y-2.5">
            <h2 className="text-xs font-bold uppercase tracking-wider" style={{ color: 'var(--rk-text-muted)' }}>
              Friend Requests ({requests.length})
            </h2>
            <div className="space-y-2">
              {requests.map((person) => (
                <div
                  key={person.uid}
                  className="flex items-center justify-between gap-3 p-3 rounded-2xl border"
                  style={{
                    backgroundColor: 'var(--rk-surface)',
                    borderColor: 'var(--rk-border-subtle)',
                  }}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <RocketAvatar
                      uid={person.uid}
                      name={person.displayName}
                      size={42}
                      online={person.online}
                    />
                    <div className="min-w-0">
                      <div className="font-bold text-sm truncate" style={{ color: 'var(--rk-text)' }}>
                        {person.displayName}
                      </div>
                      <div className="text-xs truncate" style={{ color: 'var(--rk-text-secondary)' }}>
                        @{person.username}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => acceptFriendRequest(person.uid)}
                      className="px-3 py-1.5 rounded-full text-xs font-bold text-white inline-flex items-center gap-1 cursor-pointer"
                      style={{ backgroundColor: 'var(--rk-accent)' }}
                    >
                      <Check size={13} /> Accept
                    </button>
                    <button
                      type="button"
                      onClick={() => declineFriendRequest(person.uid)}
                      className="w-8 h-8 rounded-full flex items-center justify-center cursor-pointer"
                      style={{
                        backgroundColor: 'var(--rk-surface-secondary)',
                        color: 'var(--rk-text-secondary)',
                      }}
                    >
                      <X size={14} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </section>
        ) : null}

        {/* Friends List */}
        <section className="space-y-2.5">
          <h2 className="text-xs font-bold uppercase tracking-wider" style={{ color: 'var(--rk-text-muted)' }}>
            In Your Orbit ({friends.length})
          </h2>
          {friends.length === 0 ? (
            <p className="text-sm py-4" style={{ color: 'var(--rk-text-secondary)' }}>
              No matching friends yet.
            </p>
          ) : (
            <div className="space-y-2">
              {friends.map((friend) => (
                <div
                  key={friend.uid}
                  className="flex items-center justify-between gap-3 p-3 rounded-2xl border"
                  style={{
                    backgroundColor: 'var(--rk-surface)',
                    borderColor: 'var(--rk-border-subtle)',
                  }}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <RocketAvatar
                      uid={friend.uid}
                      name={friend.displayName}
                      size={42}
                      online={friend.online}
                    />
                    <div className="min-w-0">
                      <div className="font-bold text-sm truncate" style={{ color: 'var(--rk-text)' }}>
                        {friend.displayName}
                      </div>
                      <div className="text-xs truncate" style={{ color: 'var(--rk-text-secondary)' }}>
                        @{friend.username}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => onStartChat(friend.uid)}
                      className="px-3 py-1.5 rounded-full text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                      style={{
                        backgroundColor: 'var(--rk-surface-secondary)',
                        color: 'var(--rk-text)',
                      }}
                    >
                      <MessageCircle size={13} /> Message
                    </button>
                    <button
                      type="button"
                      onClick={() => removeFriend(friend.uid)}
                      title="Remove friend"
                      className="w-8 h-8 rounded-full flex items-center justify-center cursor-pointer"
                      style={{
                        backgroundColor: 'var(--rk-surface-secondary)',
                        color: 'var(--rk-text-muted)',
                      }}
                    >
                      <UserMinus size={14} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Discover */}
        {discover.length > 0 ? (
          <section className="space-y-2.5">
            <h2 className="text-xs font-bold uppercase tracking-wider" style={{ color: 'var(--rk-text-muted)' }}>
              Discover Orbit
            </h2>
            <div className="space-y-2">
              {discover.map((person) => (
                <div
                  key={person.uid}
                  className="flex items-center justify-between gap-3 p-3 rounded-2xl border"
                  style={{
                    backgroundColor: 'var(--rk-surface)',
                    borderColor: 'var(--rk-border-subtle)',
                  }}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <RocketAvatar
                      uid={person.uid}
                      name={person.displayName}
                      size={42}
                      online={person.online}
                    />
                    <div className="min-w-0">
                      <div className="font-bold text-sm truncate" style={{ color: 'var(--rk-text)' }}>
                        {person.displayName}
                      </div>
                      <div className="text-xs truncate" style={{ color: 'var(--rk-text-secondary)' }}>
                        @{person.username} · {person.bio}
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => addFriend(person.uid)}
                    className="px-3 py-1.5 rounded-full text-xs font-bold text-white inline-flex items-center gap-1 shrink-0 cursor-pointer"
                    style={{ backgroundColor: 'var(--rk-accent)' }}
                  >
                    <UserPlus size={13} /> Add
                  </button>
                </div>
              ))}
            </div>
          </section>
        ) : null}
      </div>
    </div>
  );
}
