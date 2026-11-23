import { router } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  FlatList,
  ListRenderItem,
  Pressable,
  StyleSheet,
  TextInput,
  View,
} from 'react-native';
import { Timestamp } from 'firebase/firestore';
import { Ionicons } from '@expo/vector-icons';

import { RocketChatActionSheet } from '@/components/RocketChatActionSheet';
import { NotificationPromptModal } from '@/components/NotificationPromptModal';
import { hasPromptedForNotifications } from '@/services/notification-service';
import {
  Radius,
  RocketAvatar,
  RocketBadge,
  RocketBrand,
  RocketButton,
  RocketCard,
  RocketChatRow,
  RocketEmptyState,
  RocketLoadingIndicator,
  RocketPressable,
  RocketScreen,
  RocketSpark,
  RocketText,
  SpacingScale,
  useRocketTheme,
} from '@/design-system';
import { useAuth } from '@/providers/auth-provider';
import { Conversation, subscribeToConversations } from '@/services/messaging-service';
import { Group, subscribeToGroups } from '@/services/group-service';
import {
  ChatPreferencesMap,
  deleteChatForUser,
  setChatArchived,
  setChatMuted,
  setChatPinned,
  subscribeToChatPreferences,
} from '@/services/chat-management-service';
import { getProfileColor, getProfileInitials } from '@/services/user-service';

type FilterType = 'all' | 'direct' | 'groups';

type UnifiedChatItem =
  | { kind: 'group'; group: Group; sortTime: number }
  | { kind: 'conversation'; conversation: Conversation; sortTime: number };

function formatChatTimestamp(timestamp: Timestamp | null): string {
  if (!timestamp) return '';
  const date = timestamp.toDate();
  const now = new Date();

  const isToday =
    date.getDate() === now.getDate() &&
    date.getMonth() === now.getMonth() &&
    date.getFullYear() === now.getFullYear();

  if (isToday) {
    return date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  }

  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const isYesterday =
    date.getDate() === yesterday.getDate() &&
    date.getMonth() === yesterday.getMonth() &&
    date.getFullYear() === yesterday.getFullYear();

  if (isYesterday) {
    return 'Yesterday';
  }

  const diffDays = Math.floor((now.getTime() - date.getTime()) / (1000 * 60 * 60 * 24));
  if (diffDays >= 0 && diffDays < 7) {
    return date.toLocaleDateString([], { weekday: 'short' });
  }

  return date.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

export default function ChatsScreen() {
  const { user, profile } = useAuth();
  const { colors } = useRocketTheme();

  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [conversationsOwnerUid, setConversationsOwnerUid] = useState<string | null>(null);
  const [groups, setGroups] = useState<Group[]>([]);
  const [groupsOwnerUid, setGroupsOwnerUid] = useState<string | null>(null);
  const [preferences, setPreferences] = useState<ChatPreferencesMap>({});
  const [preferencesOwnerUid, setPreferencesOwnerUid] = useState<string | null>(null);
  const [conversationsLoaded, setConversationsLoaded] = useState(false);
  const [groupsLoaded, setGroupsLoaded] = useState(false);
  const [error, setError] = useState('');
  const [activeFilter, setActiveFilter] = useState<FilterType>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [isSearchFocused, setIsSearchFocused] = useState(false);

  // Action sheet state
  const [selectedItem, setSelectedItem] = useState<UnifiedChatItem | null>(null);

  // One-time friendly notification permission prompt for existing users
  const [showNotificationPrompt, setShowNotificationPrompt] = useState(false);

  useEffect(() => {
    if (!user) return;
    let active = true;
    void hasPromptedForNotifications().then((alreadyPrompted) => {
      if (active && !alreadyPrompted) {
        setShowNotificationPrompt(true);
      }
    });
    return () => {
      active = false;
    };
  }, [user]);

  const loading =
    !user ||
    !conversationsLoaded ||
    conversationsOwnerUid !== user.uid ||
    !groupsLoaded ||
    groupsOwnerUid !== user.uid;
  const currentConversations = useMemo(
    () => conversationsOwnerUid === user?.uid ? conversations : [],
    [conversationsOwnerUid, conversations, user?.uid],
  );
  const currentGroups = useMemo(
    () => groupsOwnerUid === user?.uid ? groups : [],
    [groupsOwnerUid, groups, user?.uid],
  );
  const currentPreferences = useMemo(
    () => preferencesOwnerUid === user?.uid ? preferences : {},
    [preferencesOwnerUid, preferences, user?.uid],
  );

  useEffect(() => {
    if (!user) return;

    const unsubscribeConversations = subscribeToConversations(
      user.uid,
      (nextConversations) => {
        setConversations(nextConversations);
        setConversationsOwnerUid(user.uid);
        setConversationsLoaded(true);
        setError('');
      },
      (conversationError) => {
        setConversations([]);
        setConversationsOwnerUid(user.uid);
        setError(conversationError.message || 'We could not load your conversations.');
        setConversationsLoaded(true);
      }
    );

    const unsubscribeGroups = subscribeToGroups(
      user.uid,
      (nextGroups) => {
        setGroups(nextGroups);
        setGroupsOwnerUid(user.uid);
        setGroupsLoaded(true);
        setError('');
      },
      (groupError) => {
        setGroups([]);
        setGroupsOwnerUid(user.uid);
        setError(groupError.message || 'We could not load your groups.');
        setGroupsLoaded(true);
      }
    );

    const unsubscribePreferences = subscribeToChatPreferences(
      user.uid,
      (nextPreferences) => {
        setPreferences(nextPreferences);
        setPreferencesOwnerUid(user.uid);
      }
    );

    return () => {
      unsubscribeConversations();
      unsubscribeGroups();
      unsubscribePreferences();
    };
  }, [user]);

  const currentUserAvatar = useMemo(
    () => ({
      initials: getProfileInitials(profile?.displayName || user?.displayName || 'User'),
      color: getProfileColor(user?.uid || 'user'),
    }),
    [profile?.displayName, user?.displayName, user?.uid]
  );

  // Active (non-archived) vs archived counts
  const archivedDirectCount = useMemo(
    () => currentConversations.filter((c) => currentPreferences[c.id]?.archived && !currentPreferences[c.id]?.deleted).length,
    [currentConversations, currentPreferences]
  );

  const archivedGroupCount = useMemo(
    () => currentGroups.filter((g) => currentPreferences[g.id]?.archived && !currentPreferences[g.id]?.deleted).length,
    [currentGroups, currentPreferences]
  );

  const totalArchivedCount = archivedDirectCount + archivedGroupCount;

  const visibleDirectCount = currentConversations.filter(
    (c) => !currentPreferences[c.id]?.deleted && !currentPreferences[c.id]?.archived
  ).length;
  const visibleGroupCount = currentGroups.filter(
    (g) => !currentPreferences[g.id]?.deleted && !currentPreferences[g.id]?.archived
  ).length;
  const totalVisibleCount = visibleDirectCount + visibleGroupCount;

  // Ordered list: Pinned non-archived first, then normal non-archived, each sorted by sortTime desc.
  const allItems: UnifiedChatItem[] = useMemo(() => {
    const pinnedList: UnifiedChatItem[] = [];
    const normalList: UnifiedChatItem[] = [];

    if (activeFilter === 'all' || activeFilter === 'groups') {
      for (const group of currentGroups) {
        if (!currentPreferences[group.id]?.archived && !currentPreferences[group.id]?.deleted) {
          const item: UnifiedChatItem = {
            kind: 'group',
            group,
            sortTime: group.lastMessageAt?.toMillis() ?? 0,
          };
          if (currentPreferences[group.id]?.pinned) {
            pinnedList.push(item);
          } else {
            normalList.push(item);
          }
        }
      }
    }

    if (activeFilter === 'all' || activeFilter === 'direct') {
      for (const conversation of currentConversations) {
        if (
          conversation.otherUser &&
          !currentPreferences[conversation.id]?.archived &&
          !currentPreferences[conversation.id]?.deleted
        ) {
          const item: UnifiedChatItem = {
            kind: 'conversation',
            conversation,
            sortTime: conversation.lastMessageAt?.toMillis() ?? 0,
          };
          if (currentPreferences[conversation.id]?.pinned) {
            pinnedList.push(item);
          } else {
            normalList.push(item);
          }
        }
      }
    }

    pinnedList.sort((a, b) => b.sortTime - a.sortTime);
    normalList.sort((a, b) => b.sortTime - a.sortTime);

    return [...pinnedList, ...normalList];
  }, [activeFilter, currentGroups, currentConversations, currentPreferences]);

  // Filter by local search query if typed
  const items: UnifiedChatItem[] = useMemo(() => {
    const clean = searchQuery.trim().toLowerCase();
    if (!clean) return allItems;

    return allItems.filter((item) => {
      if (item.kind === 'group') {
        return item.group.name.toLowerCase().includes(clean);
      }
      const other = item.conversation.otherUser;
      if (!other) return false;
      return (
        other.displayName.toLowerCase().includes(clean) ||
        other.username.toLowerCase().includes(clean)
      );
    });
  }, [allItems, searchQuery]);

  const showFilters = visibleGroupCount > 0 && visibleDirectCount > 0;

  const handleTogglePin = async () => {
    if (!user || loading || !selectedItem) return;
    const chatId =
      selectedItem.kind === 'group' ? selectedItem.group.id : selectedItem.conversation.id;
    const chatType = selectedItem.kind === 'group' ? 'group' : 'direct';
    const currentPinned = Boolean(currentPreferences[chatId]?.pinned);
    const pinnedCount = Object.values(currentPreferences).filter((p) => p.pinned && !p.archived).length;
    try {
      await setChatPinned(user.uid, chatId, chatType, !currentPinned, pinnedCount);
    } catch (pinError) {
      setError(pinError instanceof Error ? pinError.message : 'Could not update pin state.');
    }
  };

  const handleToggleArchive = async () => {
    if (!user || loading || !selectedItem) return;
    const chatId =
      selectedItem.kind === 'group' ? selectedItem.group.id : selectedItem.conversation.id;
    const chatType = selectedItem.kind === 'group' ? 'group' : 'direct';
    const currentArchived = Boolean(currentPreferences[chatId]?.archived);
    try {
      await setChatArchived(user.uid, chatId, chatType, !currentArchived);
    } catch (archiveError) {
      setError(
        archiveError instanceof Error ? archiveError.message : 'Could not update archive state.'
      );
    }
  };

  const handleToggleMute = async () => {
    if (!user || loading || !selectedItem) return;
    const chatId =
      selectedItem.kind === 'group' ? selectedItem.group.id : selectedItem.conversation.id;
    const chatType = selectedItem.kind === 'group' ? 'group' : 'direct';
    const currentMuted = Boolean(currentPreferences[chatId]?.muted);
    try {
      await setChatMuted(user.uid, chatId, chatType, !currentMuted);
    } catch (muteError) {
      setError(muteError instanceof Error ? muteError.message : 'Could not update mute state.');
    }
  };

  const handleDeleteChat = async () => {
    if (!user || loading || !selectedItem) return;
    const chatId = selectedItem.kind === 'group' ? selectedItem.group.id : selectedItem.conversation.id;
    const chatType = selectedItem.kind === 'group' ? 'group' : 'direct';

    Alert.alert(
      'Delete chat?',
      'This removes the chat from your view only. It will not delete anyone else\'s messages.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            try {
              await deleteChatForUser(user.uid, chatId, chatType);
              setSelectedItem(null);
            } catch (deleteError) {
              setError(deleteError instanceof Error ? deleteError.message : 'Could not delete this chat.');
            }
          },
        },
      ],
    );
  };

  const selectedTitle = useMemo(() => {
    if (!selectedItem) return '';
    if (selectedItem.kind === 'group') return selectedItem.group.name;
    const otherUser = selectedItem.conversation.otherUser!;
    const isSelf = selectedItem.conversation.participantA === selectedItem.conversation.participantB;
    return isSelf ? `${otherUser.displayName} (You)` : otherUser.displayName;
  }, [selectedItem]);

  const selectedPref = useMemo(() => {
    if (!selectedItem) return null;
    const chatId =
      selectedItem.kind === 'group' ? selectedItem.group.id : selectedItem.conversation.id;
    return currentPreferences[chatId];
  }, [selectedItem, currentPreferences]);

  const renderItem: ListRenderItem<UnifiedChatItem> = ({ item, index }) => {
    const isLast = index === items.length - 1;

    if (item.kind === 'group') {
      const group = item.group;
      const pref = currentPreferences[group.id];
      return (
        <RocketChatRow
          avatarColor={colors.secondaryAccent}
          avatarUser={{
            initials: getProfileInitials(group.name),
            color: colors.secondaryAccent,
          }}
          id={group.id}
          isGroup={true}
          isMuted={Boolean(pref?.muted)}
          isPinned={Boolean(pref?.pinned)}
          onLongPress={() => setSelectedItem(item)}
          onPress={() => router.push(`/group/${group.id}`)}
          preview={group.lastMessage || 'Group created'}
          showSeparator={!isLast}
          subtitle={`${group.memberIds.length} members`}
          time={formatChatTimestamp(group.lastMessageAt)}
          title={group.name}
        />
      );
    }

    const conversation = item.conversation;
    const otherUser = conversation.otherUser!;
    const isSelf = conversation.participantA === conversation.participantB;
    const pref = currentPreferences[conversation.id];

    return (
      <RocketChatRow
        avatarColor={getProfileColor(otherUser.uid)}
        avatarSource={otherUser.photoUrl}
        avatarUser={{
          initials: getProfileInitials(otherUser.displayName),
          color: getProfileColor(otherUser.uid),
        }}
        id={conversation.id}
        isGroup={false}
        isMuted={Boolean(pref?.muted)}
        isPinned={Boolean(pref?.pinned)}
        onLongPress={() => setSelectedItem(item)}
        onPress={() => router.push(`/chat/${conversation.id}`)}
        preview={conversation.lastMessage || (isSelf ? 'Jot something down' : 'Start a conversation')}
        showSeparator={!isLast}
        subtitle={isSelf ? 'Message yourself' : `@${otherUser.username}`}
        time={formatChatTimestamp(conversation.lastMessageAt)}
        title={isSelf ? `${otherUser.displayName} (You)` : otherUser.displayName}
      />
    );
  };

  const renderHeaderBar = () => (
    <View style={styles.header}>
      <RocketBrand compact showSpark />

      <View style={styles.headerActions}>
        <Pressable
          accessibilityHint="Create a new group conversation"
          accessibilityLabel="Create group"
          accessibilityRole="button"
          hitSlop={8}
          onPress={() => router.push('/group/create')}
          style={[styles.headerIconButton, { backgroundColor: colors.surfaceSecondary }]}>
          <Ionicons color={colors.primaryText} name="people-outline" size={19} />
        </Pressable>

        <Pressable
          accessibilityHint="Select a friend to message"
          accessibilityLabel="Start conversation"
          accessibilityRole="button"
          hitSlop={8}
          onPress={() => router.push('/friends')}
          style={[styles.headerIconButton, { backgroundColor: colors.surfaceSecondary }]}>
          <Ionicons color={colors.primaryText} name="create-outline" size={19} />
        </Pressable>

        <RocketPressable
          accessibilityHint="Go to your profile screen"
          accessibilityLabel="My profile"
          accessibilityRole="button"
          hitSlop={4}
          onPress={() => router.push('/profile')}
          style={styles.profileButton}>
          <RocketAvatar
            hasOrbit={false}
            size={36}
            source={profile?.photoUrl}
            user={currentUserAvatar}
          />
        </RocketPressable>
      </View>
    </View>
  );

  const renderListHeader = () => (
    <View style={styles.listHeader}>
      <View style={styles.titleSection}>
        <View style={styles.titleRow}>
          <RocketText style={styles.screenTitle} variant="screenTitle">
            Messages
          </RocketText>
          {totalVisibleCount > 0 ? (
            <RocketBadge
              label={totalVisibleCount}
              size="sm"
              variant="neutral"
            />
          ) : null}
        </View>
        <RocketText color="secondary" style={styles.screenSubtitle} variant="bodySecondary">
          Keep the conversation moving.
        </RocketText>
      </View>

      {/* Rounded Instagram-Style Search Bar */}
      <View
        style={[
          styles.searchBar,
          {
            backgroundColor: colors.surfaceSecondary,
            borderColor: isSearchFocused ? colors.primaryAccent : colors.borderSubtle,
          },
        ]}>
        <Ionicons
          color={isSearchFocused ? colors.primaryAccent : colors.secondaryText}
          name="search"
          size={18}
          style={styles.searchIcon}
        />
        <TextInput
          autoCapitalize="none"
          autoCorrect={false}
          onBlur={() => setIsSearchFocused(false)}
          onChangeText={setSearchQuery}
          onFocus={() => setIsSearchFocused(true)}
          placeholder="Search conversations..."
          placeholderTextColor={colors.mutedText}
          returnKeyType="search"
          selectionColor={colors.primaryAccent}
          style={[styles.searchInput, { color: colors.primaryText }]}
          value={searchQuery}
        />
        {searchQuery.length > 0 ? (
          <Pressable
            accessibilityHint="Clear search query"
            accessibilityLabel="Clear search"
            accessibilityRole="button"
            hitSlop={8}
            onPress={() => setSearchQuery('')}
            style={styles.clearButton}>
            <Ionicons color={colors.secondaryText} name="close-circle" size={18} />
          </Pressable>
        ) : null}
      </View>

      {showFilters ? (
        <View style={styles.filterBar}>
          <RocketPressable
            accessibilityLabel="Show all conversations"
            accessibilityRole="tab"
            accessibilityState={{ selected: activeFilter === 'all' }}
            onPress={() => setActiveFilter('all')}
            style={[
              styles.filterPill,
              activeFilter === 'all'
                ? {
                    backgroundColor: colors.surfaceSecondary,
                    borderColor: colors.primaryAccent,
                  }
                : {
                    backgroundColor: 'transparent',
                    borderColor: colors.borderSubtle,
                  },
            ]}>
            <RocketText
              color={activeFilter === 'all' ? 'primary' : 'muted'}
              style={styles.filterText}
              variant="buttonSmall">
              All {totalVisibleCount}
            </RocketText>
          </RocketPressable>

          <RocketPressable
            accessibilityLabel="Show direct messages"
            accessibilityRole="tab"
            accessibilityState={{ selected: activeFilter === 'direct' }}
            onPress={() => setActiveFilter('direct')}
            style={[
              styles.filterPill,
              activeFilter === 'direct'
                ? {
                    backgroundColor: colors.surfaceSecondary,
                    borderColor: colors.primaryAccent,
                  }
                : {
                    backgroundColor: 'transparent',
                    borderColor: colors.borderSubtle,
                  },
            ]}>
            <RocketText
              color={activeFilter === 'direct' ? 'primary' : 'muted'}
              style={styles.filterText}
              variant="buttonSmall">
              Direct {visibleDirectCount}
            </RocketText>
          </RocketPressable>

          <RocketPressable
            accessibilityLabel="Show group conversations"
            accessibilityRole="tab"
            accessibilityState={{ selected: activeFilter === 'groups' }}
            onPress={() => setActiveFilter('groups')}
            style={[
              styles.filterPill,
              activeFilter === 'groups'
                ? {
                    backgroundColor: colors.surfaceSecondary,
                    borderColor: colors.primaryAccent,
                  }
                : {
                    backgroundColor: 'transparent',
                    borderColor: colors.borderSubtle,
                  },
            ]}>
            <RocketText
              color={activeFilter === 'groups' ? 'primary' : 'muted'}
              style={styles.filterText}
              variant="buttonSmall">
              Groups {visibleGroupCount}
            </RocketText>
          </RocketPressable>
        </View>
      ) : null}

      {/* Archived Entry Row - Only shown when user has archived chats */}
      {totalArchivedCount > 0 ? (
        <RocketPressable
          accessibilityHint="Open your archived chats"
          accessibilityLabel={`Archived chats, ${totalArchivedCount} conversation${totalArchivedCount === 1 ? '' : 's'}`}
          accessibilityRole="button"
          onPress={() => router.push('/archived' as any)}
          pressedStyle={{ backgroundColor: colors.surfaceSecondary }}
          style={[
            styles.archivedBanner,
            { backgroundColor: colors.surface, borderColor: colors.borderSubtle },
          ]}>
          <View style={styles.archivedLeft}>
            <View
              style={[
                styles.archivedIconWrap,
                { backgroundColor: colors.surfaceSecondary, borderColor: colors.borderSubtle },
              ]}>
              <Ionicons color={colors.primaryAccent} name="archive-outline" size={17} />
            </View>
            <View style={styles.archivedTextWrap}>
              <RocketText color="primary" variant="bodyMedium">
                Archived
              </RocketText>
              <RocketText color="muted" variant="caption">
                {totalArchivedCount} {totalArchivedCount === 1 ? 'chat' : 'chats'}
              </RocketText>
            </View>
          </View>
          <Ionicons color={colors.mutedText} name="chevron-forward" size={16} />
        </RocketPressable>
      ) : null}
    </View>
  );

  const renderEmptyComponent = () => {
    if (loading) {
      return (
        <View style={styles.stateCenter}>
          <RocketLoadingIndicator size="normal" />
          <RocketText color="muted" style={styles.stateMessage} variant="bodySecondary">
            Loading messages...
          </RocketText>
        </View>
      );
    }

    if (error) {
      return (
        <View style={styles.stateCenter}>
          <RocketCard style={styles.errorCard} variant="outline">
            <RocketSpark color="warning" size="md" />
            <RocketText color="error" style={styles.errorText} variant="bodySecondary">
              {error}
            </RocketText>
          </RocketCard>
        </View>
      );
    }

    if (searchQuery.trim().length > 0) {
      return (
        <RocketEmptyState
          action={
            <RocketButton
              label="Clear search"
              onPress={() => setSearchQuery('')}
              size="sm"
              variant="outline"
            />
          }
          body={`No conversations found matching "${searchQuery.trim()}".`}
          title="No results"
        />
      );
    }

    if (activeFilter === 'groups') {
      return (
        <RocketEmptyState
          action={
            <RocketButton
              fullWidth
              label="Create a group"
              onPress={() => router.push('/group/create')}
              size="md"
              variant="primary"
            />
          }
          body="Start a group conversation with multiple friends in your orbit."
          title="No groups yet"
        />
      );
    }

    if (activeFilter === 'direct') {
      return (
        <RocketEmptyState
          action={
            <RocketButton
              fullWidth
              label="Find a friend"
              onPress={() => router.push('/friends')}
              size="md"
              variant="primary"
            />
          }
          body="Open a chat from your friends list to begin a private conversation."
          title="No direct messages"
        />
      );
    }

    return (
      <RocketEmptyState
        action={
          <RocketButton
            fullWidth
            label="Find a friend"
            onPress={() => router.push('/friends')}
            size="md"
            variant="primary"
          />
        }
        body="Open a chat from your friends list or create a group."
        title="No conversations yet"
      />
    );
  };

  return (
    <RocketScreen
      contentContainerStyle={styles.screenContent}
      header={renderHeaderBar()}
      scroll={false}>
      <FlatList
        contentContainerStyle={styles.listContent}
        data={loading || error ? [] : items}
        keyExtractor={(item) =>
          item.kind === 'group' ? `group-${item.group.id}` : `conv-${item.conversation.id}`
        }
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        ListEmptyComponent={renderEmptyComponent}
        ListHeaderComponent={renderListHeader}
        renderItem={renderItem}
        showsVerticalScrollIndicator={false}
      />

      <RocketChatActionSheet
        chatTitle={selectedTitle}
        isArchived={Boolean(selectedPref?.archived)}
        isMuted={Boolean(selectedPref?.muted)}
        isPinned={Boolean(selectedPref?.pinned)}
        onClose={() => setSelectedItem(null)}
        onDeleteChat={() => void handleDeleteChat()}
        onToggleArchive={() => void handleToggleArchive()}
        onToggleMute={() => void handleToggleMute()}
        onTogglePin={() => void handleTogglePin()}
        visible={!!selectedItem && !loading}
      />

      {user ? (
        <NotificationPromptModal
          onClose={() => setShowNotificationPrompt(false)}
          uid={user.uid}
          visible={showNotificationPrompt}
        />
      ) : null}
    </RocketScreen>
  );
}

const styles = StyleSheet.create({
  screenContent: {
    paddingHorizontal: 0,
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: SpacingScale.lg,
    paddingTop: SpacingScale.xs,
    paddingBottom: SpacingScale.sm,
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SpacingScale.sm,
  },
  headerIconButton: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
  },
  profileButton: {
    minWidth: 40,
    minHeight: 40,
    justifyContent: 'center',
    alignItems: 'center',
    borderRadius: 999,
  },
  listHeader: {
    paddingHorizontal: SpacingScale.lg,
    paddingTop: SpacingScale.xs,
    paddingBottom: SpacingScale.sm,
  },
  titleSection: {
    marginBottom: SpacingScale.sm,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SpacingScale.sm,
  },
  screenTitle: {
    letterSpacing: -0.6,
  },
  screenSubtitle: {
    marginTop: 2,
  },
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 44,
    borderRadius: Radius.full,
    borderWidth: 1,
    paddingHorizontal: 14,
    gap: 8,
    marginTop: SpacingScale.xs,
    marginBottom: SpacingScale.sm,
  },
  searchIcon: {
    marginLeft: 2,
  },
  searchInput: {
    flex: 1,
    height: '100%',
    fontSize: 14,
    paddingVertical: 0,
  },
  clearButton: {
    padding: 4,
  },
  filterBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SpacingScale.sm,
    marginTop: 2,
  },
  filterPill: {
    minHeight: 32,
    paddingHorizontal: SpacingScale.md,
    paddingVertical: 5,
    borderRadius: Radius.full,
    borderWidth: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  filterText: {
    fontSize: 12,
  },
  archivedBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: SpacingScale.md,
    paddingVertical: SpacingScale.sm,
    borderRadius: Radius.lg,
    borderWidth: 1,
    marginTop: SpacingScale.md,
  },
  archivedLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SpacingScale.md,
  },
  archivedIconWrap: {
    width: 36,
    height: 36,
    borderRadius: Radius.md,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  archivedTextWrap: {
    gap: 2,
  },
  listContent: {
    flexGrow: 1,
    paddingBottom: 110,
  },
  stateCenter: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingVertical: SpacingScale.epic,
    paddingHorizontal: SpacingScale.xl,
  },
  stateMessage: {
    marginTop: SpacingScale.md,
    textAlign: 'center',
  },
  errorCard: {
    alignItems: 'center',
    padding: SpacingScale.xl,
    gap: SpacingScale.sm,
    maxWidth: 320,
  },
  errorText: {
    textAlign: 'center',
    lineHeight: 20,
  },
});
