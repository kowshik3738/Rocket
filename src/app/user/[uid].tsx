import { router, useLocalSearchParams } from 'expo-router';
import React, { useEffect, useState } from 'react';
import {
  Alert,
  FlatList,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import { Image } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';

import { useAuth } from '@/providers/auth-provider';
import { createOrGetConversation } from '@/services/messaging-service';
import { getPostCount, Post, subscribeToFeed } from '@/services/posts-service';
import {
  REPORT_REASONS,
  REPORT_REASON_LABELS,
  ReportReason,
  reportUser,
} from '@/services/report-service';
import {
  blockUser,
  getFriends,
  getRelationshipStatus,
  RelationshipStatus,
  sendFriendRequest,
  unblockUser,
  unfriend,
} from '@/services/social-service';
import {
  getProfileColor,
  getProfileInitials,
  getUserProfile,
  UserProfile,
} from '@/services/user-service';
import {
  Radius,
  RocketButton,
  RocketEmptyState,
  RocketIconButton,
  RocketLoadingIndicator,
  RocketPostCard,
  RocketPostImage,
  RocketPressable,
  RocketProfileHero,
  RocketScreen,
  RocketText,
  SpacingScale,
  useRocketTheme,
} from '@/design-system';

type ViewMode = 'grid' | 'feed';

export default function OtherUserProfileScreen() {
  const { user } = useAuth();
  const { colors } = useRocketTheme();
  const { width } = useWindowDimensions();
  const params = useLocalSearchParams<{ uid?: string | string[] }>();
  const uid = Array.isArray(params.uid) ? params.uid[0] : params.uid;
  const normalizedUid = uid ? String(uid) : null;
  const isOwnProfile = !!user && !!normalizedUid && user.uid === normalizedUid;

  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [friendCount, setFriendCount] = useState(0);
  const [postCount, setPostCount] = useState(0);
  const [posts, setPosts] = useState<Post[]>([]);
  const [relationship, setRelationship] = useState<RelationshipStatus | null>(null);

  const [unfriending, setUnfriending] = useState(false);
  const [blocking, setBlocking] = useState(false);
  const [unblocking, setUnblocking] = useState(false);
  const [sendingRequest, setSendingRequest] = useState(false);
  const [openingChat, setOpeningChat] = useState(false);

  const [showActionSheet, setShowActionSheet] = useState(false);
  const [showReportModal, setShowReportModal] = useState(false);
  const [reportReason, setReportReason] = useState<ReportReason>('spam');
  const [reportDetails, setReportDetails] = useState('');
  const [submittingReport, setSubmittingReport] = useState(false);
  const [reportError, setReportError] = useState('');
  const [actionError, setActionError] = useState('');

  const [profileLoading, setProfileLoading] = useState(true);
  const [postsLoading, setPostsLoading] = useState(true);
  const [viewMode, setViewMode] = useState<ViewMode>('grid');
  const [photoViewerUrl, setPhotoViewerUrl] = useState<string | null>(null);

  const gridItemSize = Math.floor((width - 4) / 3);

  useEffect(() => {
    if (!uid) {
      setProfile(null);
      setProfileLoading(false);
      return;
    }

    const safeUid = String(uid);
    let unsubscribePosts: () => void = () => undefined;
    setProfileLoading(true);
    setPostsLoading(true);
    setActionError('');

    void getUserProfile(safeUid)
      .then((nextProfile) => {
        setProfile(nextProfile);
        if (!nextProfile) {
          setFriendCount(0);
          setPostCount(0);
          setRelationship(null);
          return;
        }

        if (user?.uid && user.uid !== safeUid) {
          void getRelationshipStatus(user.uid, safeUid)
            .then((status) => setRelationship(status))
            .catch(() => setRelationship(null));
        }

        void Promise.all([getFriends(safeUid), getPostCount(safeUid)])
          .then(([friends, postsTotal]) => {
            setFriendCount(friends.length);
            setPostCount(postsTotal);
          })
          .catch(() => {
            setFriendCount(0);
            setPostCount(0);
          });
      })
      .catch(() => {
        setProfile(null);
        setFriendCount(0);
        setPostCount(0);
        setRelationship(null);
      })
      .finally(() => setProfileLoading(false));

    unsubscribePosts = subscribeToFeed(
      safeUid,
      [safeUid],
      (nextPosts) => {
        setPosts(nextPosts);
        setPostsLoading(false);
      },
      () => {
        setPosts([]);
        setPostsLoading(false);
      }
    );

    return () => unsubscribePosts();
  }, [uid, user?.uid]);

  // Social action handlers
  async function handleSendRequest() {
    if (!user || !profile || sendingRequest || relationship !== 'add') return;
    setSendingRequest(true);
    setActionError('');
    try {
      await sendFriendRequest(user.uid, profile.uid);
      setRelationship('sent');
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'Could not send friend request.'
      );
    } finally {
      setSendingRequest(false);
    }
  }

  async function handleOpenChat() {
    if (!user || !profile || openingChat) return;
    setOpeningChat(true);
    setActionError('');
    try {
      const conversationId = await createOrGetConversation(user.uid, profile.uid);
      router.push(`/chat/${conversationId}`);
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'Could not open conversation.'
      );
    } finally {
      setOpeningChat(false);
    }
  }

  function handleConfirmUnfriend() {
    setShowActionSheet(false);
    if (!user || !profile || unfriending) return;
    Alert.alert(
      'Remove Friend',
      `Are you sure you want to remove ${profile.displayName} from your friends?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Remove',
          style: 'destructive',
          onPress: () => {
            void executeUnfriend();
          },
        },
      ]
    );
  }

  async function executeUnfriend() {
    if (!user || !profile || unfriending) return;
    setUnfriending(true);
    setActionError('');
    try {
      await unfriend(user.uid, profile.uid);
      setRelationship('add');
    } catch (err) {
      setActionError(
        err instanceof Error
          ? err.message
          : 'Could not remove friend. Check your connection and try again.'
      );
    } finally {
      setUnfriending(false);
    }
  }

  function handleConfirmBlock() {
    setShowActionSheet(false);
    if (!user || !profile || blocking || unfriending) return;
    Alert.alert(
      'Block User',
      `Are you sure you want to block ${profile.displayName}? They will not be able to message you, call you, or see your posts. If you are friends, you will be removed from each other's friend lists.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Block',
          style: 'destructive',
          onPress: () => {
            void executeBlock();
          },
        },
      ]
    );
  }

  async function executeBlock() {
    if (!user || !profile || blocking || unfriending) return;
    setBlocking(true);
    setActionError('');
    try {
      await blockUser(user.uid, profile.uid);
      setRelationship('blocked');
      setPosts([]);
    } catch (err) {
      setActionError(
        err instanceof Error
          ? err.message
          : 'Could not block user. Check your connection and try again.'
      );
    } finally {
      setBlocking(false);
    }
  }

  function handleConfirmUnblock() {
    setShowActionSheet(false);
    if (!user || !profile || unblocking) return;
    Alert.alert(
      'Unblock User',
      `Are you sure you want to unblock ${profile.displayName}?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Unblock',
          onPress: () => {
            void executeUnblock();
          },
        },
      ]
    );
  }

  async function executeUnblock() {
    if (!user || !profile || unblocking) return;
    setUnblocking(true);
    setActionError('');
    try {
      await unblockUser(user.uid, profile.uid);
      setRelationship('add');
    } catch (err) {
      setActionError(
        err instanceof Error
          ? err.message
          : 'Could not unblock user. Check your connection and try again.'
      );
    } finally {
      setUnblocking(false);
    }
  }

  function handleOpenReportModal() {
    setShowActionSheet(false);
    setReportReason('spam');
    setReportDetails('');
    setReportError('');
    setShowReportModal(true);
  }

  function handleCloseReportModal() {
    if (submittingReport) return;
    setShowReportModal(false);
    setReportError('');
  }

  async function handleSubmitReport() {
    if (!user || !profile || submittingReport) return;
    setSubmittingReport(true);
    setReportError('');

    try {
      await reportUser({
        reporterUid: user.uid,
        reportedUid: profile.uid,
        reason: reportReason,
        details: reportDetails,
      });

      setShowReportModal(false);

      if (relationship !== 'blocked') {
        Alert.alert(
          'Report Submitted',
          'Report submitted. Would you also like to block this user?',
          [
            { text: 'Done', style: 'cancel' },
            {
              text: 'Block User',
              style: 'destructive',
              onPress: () => {
                void executeBlock();
              },
            },
          ]
        );
      } else {
        Alert.alert(
          'Report Submitted',
          'Report submitted. Thank you for helping keep Rocket safe.'
        );
      }
    } catch (err) {
      setReportError(
        err instanceof Error
          ? err.message
          : 'Could not submit report. Check your connection and try again.'
      );
    } finally {
      setSubmittingReport(false);
    }
  }

  // Not found or Loading states
  if (!uid) {
    return (
      <RocketScreen scroll={false}>
        <RocketEmptyState
          action={
            <RocketButton
              label="Go back"
              onPress={() => router.back()}
              size="md"
              variant="secondary"
            />
          }
          body="No user identifier was provided."
          title="User profile not found"
        />
      </RocketScreen>
    );
  }

  if (profileLoading) {
    return (
      <RocketScreen scroll={false}>
        <View style={styles.centerContainer}>
          <RocketLoadingIndicator size="large" />
          <RocketText color="secondary" style={styles.loadingText} variant="caption">
            Loading profile...
          </RocketText>
        </View>
      </RocketScreen>
    );
  }

  if (!profile) {
    return (
      <RocketScreen scroll={false}>
        <RocketEmptyState
          action={
            <RocketButton
              label="Go back"
              onPress={() => router.back()}
              size="md"
              variant="secondary"
            />
          }
          body="This user could not be loaded or may no longer exist."
          title="Profile not found"
        />
      </RocketScreen>
    );
  }

  const avatar = {
    initials: getProfileInitials(profile.displayName),
    color: getProfileColor(profile.uid),
    source: profile.photoUrl,
  };

  // Determine primary action buttons
  const renderRelationshipActions = () => {
    if (isOwnProfile) {
      return (
        <RocketButton
          label="Edit profile"
          onPress={() => router.push('/edit-profile')}
          size="sm"
          variant="secondary"
        />
      );
    }

    if (relationship === 'blocked') {
      return (
        <View style={styles.actionRow}>
          <RocketButton
            disabled={unblocking}
            label={unblocking ? 'Unblocking...' : 'Unblock user'}
            loading={unblocking}
            onPress={handleConfirmUnblock}
            size="sm"
            style={styles.primaryActionButton}
            variant="outline"
          />
          <Pressable
            accessibilityHint="More options for this user"
            accessibilityLabel="More options"
            accessibilityRole="button"
            hitSlop={8}
            onPress={() => setShowActionSheet(true)}
            style={[
              styles.moreIconButton,
              { backgroundColor: colors.surfaceSecondary },
            ]}>
            <Ionicons color={colors.primaryText} name="ellipsis-horizontal" size={18} />
          </Pressable>
        </View>
      );
    }

    if (relationship === 'friends') {
      return (
        <View style={styles.actionRow}>
          <RocketButton
            iconLeft={<Ionicons color="#FFFFFF" name="chatbubble-outline" size={15} />}
            label={openingChat ? 'Opening...' : 'Message'}
            loading={openingChat}
            onPress={() => void handleOpenChat()}
            size="sm"
            style={styles.primaryActionButton}
            variant="primary"
          />
          <RocketButton
            iconLeft={<Ionicons color={colors.secondaryText} name="checkmark" size={15} />}
            label="Friends"
            onPress={() => setShowActionSheet(true)}
            size="sm"
            style={styles.friendsStatusBtn}
            variant="secondary"
          />
          <Pressable
            accessibilityHint="More options for this user"
            accessibilityLabel="More options"
            accessibilityRole="button"
            hitSlop={8}
            onPress={() => setShowActionSheet(true)}
            style={[
              styles.moreIconButton,
              { backgroundColor: colors.surfaceSecondary },
            ]}>
            <Ionicons color={colors.primaryText} name="ellipsis-horizontal" size={18} />
          </Pressable>
        </View>
      );
    }

    if (relationship === 'sent') {
      return (
        <View style={styles.actionRow}>
          <RocketButton
            disabled
            iconLeft={<Ionicons color={colors.secondaryText} name="checkmark" size={15} />}
            label="Requested"
            size="sm"
            style={styles.primaryActionButton}
            variant="secondary"
          />
          <Pressable
            accessibilityHint="More options for this user"
            accessibilityLabel="More options"
            accessibilityRole="button"
            hitSlop={8}
            onPress={() => setShowActionSheet(true)}
            style={[
              styles.moreIconButton,
              { backgroundColor: colors.surfaceSecondary },
            ]}>
            <Ionicons color={colors.primaryText} name="ellipsis-horizontal" size={18} />
          </Pressable>
        </View>
      );
    }

    if (relationship === 'incoming') {
      return (
        <View style={styles.actionRow}>
          <RocketButton
            label="View request"
            onPress={() => router.push('/friends')}
            size="sm"
            style={styles.primaryActionButton}
            variant="primary"
          />
          <Pressable
            accessibilityHint="More options for this user"
            accessibilityLabel="More options"
            accessibilityRole="button"
            hitSlop={8}
            onPress={() => setShowActionSheet(true)}
            style={[
              styles.moreIconButton,
              { backgroundColor: colors.surfaceSecondary },
            ]}>
            <Ionicons color={colors.primaryText} name="ellipsis-horizontal" size={18} />
          </Pressable>
        </View>
      );
    }

    // Default: 'add'
    return (
      <View style={styles.actionRow}>
        <RocketButton
          iconLeft={<Ionicons color="#FFFFFF" name="person-add" size={14} />}
          label={sendingRequest ? 'Sending...' : 'Add friend'}
          loading={sendingRequest}
          onPress={() => void handleSendRequest()}
          size="sm"
          style={styles.primaryActionButton}
          variant="primary"
        />
        <Pressable
          accessibilityHint="More options for this user"
          accessibilityLabel="More options"
          accessibilityRole="button"
          hitSlop={8}
          onPress={() => setShowActionSheet(true)}
          style={[
            styles.moreIconButton,
            { backgroundColor: colors.surfaceSecondary },
          ]}>
          <Ionicons color={colors.primaryText} name="ellipsis-horizontal" size={18} />
        </Pressable>
      </View>
    );
  };

  const renderHeader = () => (
    <View style={styles.headerContainer}>
      {/* Header bar: Back button + Username + Options */}
      <View style={styles.topBar}>
        <Pressable
          accessibilityHint="Go back"
          accessibilityLabel="Back"
          accessibilityRole="button"
          hitSlop={8}
          onPress={() => router.back()}
          style={styles.backButtonWrap}>
          <Ionicons color={colors.primaryText} name="chevron-back" size={24} />
        </Pressable>

        <RocketText
          numberOfLines={1}
          style={styles.topUsername}
          variant="bodyMedium">
          @{profile.username}
        </RocketText>

        {!isOwnProfile ? (
          <Pressable
            accessibilityHint="User options"
            accessibilityLabel="Options"
            accessibilityRole="button"
            hitSlop={8}
            onPress={() => setShowActionSheet(true)}
            style={styles.optionsButtonWrap}>
            <Ionicons color={colors.primaryText} name="ellipsis-horizontal" size={20} />
          </Pressable>
        ) : (
          <Pressable
            accessibilityHint="Open settings"
            accessibilityLabel="Settings"
            accessibilityRole="button"
            hitSlop={8}
            onPress={() => router.push('/settings')}
            style={styles.optionsButtonWrap}>
            <Ionicons color={colors.primaryText} name="settings-outline" size={20} />
          </Pressable>
        )}
      </View>

      {/* Profile Hero with Avatar, Stats, Identity & Relationship Actions */}
      <RocketProfileHero
        actions={renderRelationshipActions()}
        avatar={avatar}
        bio={profile.bio}
        displayName={profile.displayName}
        stats={[
          {
            label: 'Posts',
            value: relationship === 'blocked' ? 0 : postCount,
          },
          {
            label: 'Friends',
            value: relationship === 'blocked' ? 0 : friendCount,
          },
        ]}
        username={profile.username}
      />

      {/* Inline Action Error if any */}
      {actionError ? (
        <RocketText color="error" style={styles.actionError} variant="caption">
          {actionError}
        </RocketText>
      ) : null}

      {/* View Switcher Tabs (Grid vs Feed) */}
      {relationship !== 'blocked' ? (
        <View
          style={[
            styles.viewSwitcherBar,
            { borderBottomColor: colors.borderSubtle },
          ]}>
          <Pressable
            accessibilityHint="Switch to 3-column photo grid view"
            accessibilityLabel="Grid view"
            accessibilityRole="tab"
            accessibilityState={{ selected: viewMode === 'grid' }}
            onPress={() => setViewMode('grid')}
            style={[
              styles.viewTab,
              viewMode === 'grid' && {
                borderBottomColor: colors.primaryText,
                borderBottomWidth: 2,
              },
            ]}>
            <Ionicons
              color={viewMode === 'grid' ? colors.primaryText : colors.mutedText}
              name={viewMode === 'grid' ? 'grid' : 'grid-outline'}
              size={22}
            />
          </Pressable>

          <Pressable
            accessibilityHint="Switch to full-width feed post view"
            accessibilityLabel="Feed view"
            accessibilityRole="tab"
            accessibilityState={{ selected: viewMode === 'feed' }}
            onPress={() => setViewMode('feed')}
            style={[
              styles.viewTab,
              viewMode === 'feed' && {
                borderBottomColor: colors.primaryText,
                borderBottomWidth: 2,
              },
            ]}>
            <Ionicons
              color={viewMode === 'feed' ? colors.primaryText : colors.mutedText}
              name={viewMode === 'feed' ? 'list' : 'list-outline'}
              size={24}
            />
          </Pressable>
        </View>
      ) : null}
    </View>
  );

  const renderGridItem = ({ item }: { item: Post }) => {
    if (item.imageUrl) {
      return (
        <Pressable
          accessibilityHint="View full photo"
          accessibilityLabel={`Post from ${item.author.displayName}`}
          accessibilityRole="imagebutton"
          onPress={() => setPhotoViewerUrl(item.imageUrl)}
          style={[styles.gridTile, { width: gridItemSize, height: gridItemSize }]}>
          <RocketPostImage
            contentFit="cover"
            sourceUrl={item.imageUrl}
            style={styles.gridImage}
          />
        </Pressable>
      );
    }

    return (
      <Pressable
        accessibilityHint="View post text"
        accessibilityLabel={`Text post from ${item.author.displayName}`}
        accessibilityRole="button"
        onPress={() => setViewMode('feed')}
        style={[
          styles.gridTile,
          styles.gridTextTile,
          {
            width: gridItemSize,
            height: gridItemSize,
            backgroundColor: colors.surfaceSecondary,
          },
        ]}>
        <Ionicons
          color={colors.primaryAccent}
          name="chatbubble-ellipses-outline"
          size={18}
          style={styles.gridTextIcon}
        />
        <RocketText
          color="secondary"
          numberOfLines={4}
          style={styles.gridTextSnippet}
          variant="caption">
          {item.text}
        </RocketText>
      </Pressable>
    );
  };

  return (
    <RocketScreen
      contentContainerStyle={styles.screenContent}
      edges={['top']}
      scroll={false}>
      <FlatList
        key={viewMode === 'grid' ? 'user-grid-3' : 'user-feed-1'}
        contentContainerStyle={styles.listContent}
        data={relationship === 'blocked' ? [] : posts}
        keyExtractor={(item) => item.postId}
        ListEmptyComponent={
          relationship === 'blocked' ? (
            <RocketEmptyState
              body="You have blocked this user. Unblock them to see their posts and profile activity."
              title="User blocked"
            />
          ) : postsLoading ? (
            <View style={styles.stateContainer}>
              <RocketLoadingIndicator size="normal" />
              <RocketText color="secondary" style={styles.stateText} variant="caption">
                Loading posts...
              </RocketText>
            </View>
          ) : (
            <View style={styles.emptyContainer}>
              <View
                style={[
                  styles.emptyIconCircle,
                  { backgroundColor: colors.surfaceSecondary },
                ]}>
                <Ionicons color={colors.primaryText} name="camera-outline" size={32} />
              </View>
              <RocketText style={styles.emptyTitle} variant="sectionTitle">
                No posts yet
              </RocketText>
              <RocketText
                color="secondary"
                style={styles.emptySubtitle}
                variant="bodySecondary">
                {profile.displayName} has not shared any posts yet.
              </RocketText>
            </View>
          )
        }
        ListHeaderComponent={renderHeader}
        numColumns={viewMode === 'grid' ? 3 : 1}
        renderItem={
          viewMode === 'grid'
            ? renderGridItem
            : ({ item }) => <RocketPostCard post={item} />
        }
        showsVerticalScrollIndicator={false}
      />

      {/* User Options Action Sheet Modal */}
      <Modal
        animationType="fade"
        onRequestClose={() => setShowActionSheet(false)}
        transparent
        visible={showActionSheet}>
        <Pressable
          onPress={() => setShowActionSheet(false)}
          style={styles.modalOverlay}>
          <View
            style={[
              styles.actionSheetCard,
              {
                backgroundColor: colors.surfaceElevated,
                borderColor: colors.borderSubtle,
              },
            ]}>
            <View style={styles.actionSheetHandle} />
            <RocketText style={styles.actionSheetTitle} variant="sectionTitle">
              @{profile.username}
            </RocketText>

            <View style={styles.actionSheetButtons}>
              {relationship === 'friends' ? (
                <RocketPressable
                  accessibilityHint="Remove user from friends"
                  accessibilityLabel="Remove friend"
                  accessibilityRole="button"
                  disabled={unfriending || blocking || submittingReport}
                  onPress={handleConfirmUnfriend}
                  style={styles.sheetOption}>
                  <Ionicons color={colors.emergency} name="person-remove-outline" size={20} />
                  <RocketText color="error" style={styles.sheetOptionText} variant="bodyMedium">
                    {unfriending ? 'Removing friend...' : 'Remove friend'}
                  </RocketText>
                </RocketPressable>
              ) : null}

              {relationship === 'blocked' ? (
                <RocketPressable
                  accessibilityHint="Unblock this user"
                  accessibilityLabel="Unblock user"
                  accessibilityRole="button"
                  disabled={unblocking || submittingReport}
                  onPress={handleConfirmUnblock}
                  style={styles.sheetOption}>
                  <Ionicons color={colors.success} name="checkmark-circle-outline" size={20} />
                  <RocketText style={styles.sheetOptionText} variant="bodyMedium">
                    {unblocking ? 'Unblocking...' : 'Unblock user'}
                  </RocketText>
                </RocketPressable>
              ) : (
                <RocketPressable
                  accessibilityHint="Block this user"
                  accessibilityLabel="Block user"
                  accessibilityRole="button"
                  disabled={blocking || unfriending || submittingReport}
                  onPress={handleConfirmBlock}
                  style={styles.sheetOption}>
                  <Ionicons color={colors.emergency} name="ban-outline" size={20} />
                  <RocketText color="error" style={styles.sheetOptionText} variant="bodyMedium">
                    {blocking ? 'Blocking...' : 'Block user'}
                  </RocketText>
                </RocketPressable>
              )}

              <RocketPressable
                accessibilityHint="Report this user"
                accessibilityLabel="Report user"
                accessibilityRole="button"
                disabled={submittingReport || blocking || unfriending}
                onPress={handleOpenReportModal}
                style={styles.sheetOption}>
                <Ionicons color={colors.secondaryText} name="flag-outline" size={20} />
                <RocketText color="secondary" style={styles.sheetOptionText} variant="bodyMedium">
                  Report user
                </RocketText>
              </RocketPressable>

              <RocketButton
                label="Cancel"
                onPress={() => setShowActionSheet(false)}
                size="md"
                style={styles.sheetCancelButton}
                variant="ghost"
              />
            </View>
          </View>
        </Pressable>
      </Modal>

      {/* Report Modal */}
      <Modal
        animationType="fade"
        onRequestClose={handleCloseReportModal}
        transparent
        visible={showReportModal}>
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={styles.modalOverlay}>
          <View
            style={[
              styles.reportCard,
              {
                backgroundColor: colors.surfaceElevated,
                borderColor: colors.border,
              },
            ]}>
            <RocketText style={styles.reportModalTitle} variant="sectionTitle">
              Report User
            </RocketText>
            <RocketText
              color="secondary"
              style={styles.reportModalSubtitle}
              variant="bodySecondary">
              Help us understand why you are reporting @{profile.username}.
            </RocketText>

            <ScrollView
              contentContainerStyle={styles.reportScrollContent}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
              style={styles.reportScrollView}>
              <RocketText
                color="secondary"
                style={styles.reportSectionLabel}
                variant="captionBold">
                Reason
              </RocketText>
              <View style={styles.reasonsList}>
                {REPORT_REASONS.map((r) => {
                  const isSelected = reportReason === r;
                  return (
                    <Pressable
                      key={r}
                      onPress={() => setReportReason(r)}
                      style={[
                        styles.reasonChip,
                        {
                          backgroundColor: isSelected
                            ? colors.primaryAccent
                            : colors.surfaceSecondary,
                          borderColor: isSelected
                            ? colors.primaryAccent
                            : colors.borderSubtle,
                        },
                      ]}>
                      <RocketText
                        color={isSelected ? 'inverse' : 'primary'}
                        style={styles.reasonText}
                        variant="captionBold">
                        {REPORT_REASON_LABELS[r]}
                      </RocketText>
                    </Pressable>
                  );
                })}
              </View>

              <RocketText
                color="secondary"
                style={styles.reportSectionLabel}
                variant="captionBold">
                Details (Optional)
              </RocketText>
              <TextInput
                maxLength={500}
                multiline
                numberOfLines={3}
                onChangeText={setReportDetails}
                placeholder="Provide additional context to help our review..."
                placeholderTextColor={colors.mutedText}
                style={[
                  styles.reportDetailsInput,
                  {
                    backgroundColor: colors.surfaceSecondary,
                    borderColor: colors.borderSubtle,
                    color: colors.primaryText,
                  },
                ]}
                value={reportDetails}
              />
              <RocketText color="muted" style={styles.charCount} variant="caption">
                {reportDetails.length}/500
              </RocketText>
            </ScrollView>

            {reportError ? (
              <RocketText color="error" style={styles.reportErrorText} variant="caption">
                {reportError}
              </RocketText>
            ) : null}

            <View style={styles.reportButtonsRow}>
              <RocketButton
                disabled={submittingReport}
                label="Cancel"
                onPress={handleCloseReportModal}
                size="md"
                style={styles.reportButtonFlex}
                variant="ghost"
              />
              <RocketButton
                disabled={submittingReport}
                label={submittingReport ? 'Submitting...' : 'Submit Report'}
                loading={submittingReport}
                onPress={() => void handleSubmitReport()}
                size="md"
                style={styles.reportButtonFlex}
                variant="primary"
              />
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* Full-screen Photo Viewer Modal */}
      <Modal
        animationType="fade"
        onRequestClose={() => setPhotoViewerUrl(null)}
        transparent={false}
        visible={!!photoViewerUrl}>
        <View style={styles.viewerContainer}>
          <RocketIconButton
            accessibilityLabel="Close photo viewer"
            glyph="✕"
            glyphStyle={styles.viewerCloseText}
            onPress={() => setPhotoViewerUrl(null)}
            size="md"
            style={styles.viewerCloseButton}
            variant="filled"
          />
          {photoViewerUrl ? (
            <RocketPostImage
              contentFit="contain"
              sourceUrl={photoViewerUrl}
              style={styles.viewerImage}
            />
          ) : null}
        </View>
      </Modal>
    </RocketScreen>
  );
}

const styles = StyleSheet.create({
  screenContent: {
    paddingHorizontal: 0,
    flex: 1,
  },
  listContent: {
    paddingBottom: 110,
  },
  centerContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: SpacingScale.xl,
  },
  loadingText: {
    marginTop: SpacingScale.md,
  },
  headerContainer: {
    paddingTop: SpacingScale.xs,
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: SpacingScale.md,
    paddingBottom: SpacingScale.xs,
  },
  backButtonWrap: {
    padding: 6,
    alignItems: 'center',
    justifyContent: 'center',
  },
  topUsername: {
    fontWeight: '700',
    fontSize: 16,
    letterSpacing: -0.2,
  },
  optionsButtonWrap: {
    padding: 6,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SpacingScale.sm,
  },
  primaryActionButton: {
    flex: 1,
  },
  friendsStatusBtn: {
    flex: 1,
  },
  moreIconButton: {
    width: 38,
    height: 38,
    borderRadius: Radius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionError: {
    textAlign: 'center',
    marginHorizontal: SpacingScale.lg,
    marginBottom: SpacingScale.sm,
  },
  viewSwitcherBar: {
    flexDirection: 'row',
    borderBottomWidth: StyleSheet.hairlineWidth,
    marginTop: SpacingScale.sm,
  },
  viewTab: {
    flex: 1,
    height: 46,
    alignItems: 'center',
    justifyContent: 'center',
  },
  gridTile: {
    margin: 0.6,
    overflow: 'hidden',
  },
  gridImage: {
    width: '100%',
    height: '100%',
  },
  gridTextTile: {
    padding: 8,
    justifyContent: 'space-between',
  },
  gridTextIcon: {
    alignSelf: 'flex-start',
  },
  gridTextSnippet: {
    fontSize: 11,
    lineHeight: 14,
  },
  emptyContainer: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: SpacingScale.xxl,
    paddingHorizontal: SpacingScale.xl,
  },
  emptyIconCircle: {
    width: 68,
    height: 68,
    borderRadius: 34,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: SpacingScale.md,
  },
  emptyTitle: {
    textAlign: 'center',
    letterSpacing: -0.3,
  },
  emptySubtitle: {
    textAlign: 'center',
    marginTop: 6,
    lineHeight: 20,
    maxWidth: 280,
  },
  stateContainer: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: SpacingScale.epic,
  },
  stateText: {
    marginTop: SpacingScale.sm,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.65)',
    justifyContent: 'flex-end',
  },
  actionSheetCard: {
    borderTopLeftRadius: Radius.xxl,
    borderTopRightRadius: Radius.xxl,
    borderWidth: 1,
    padding: SpacingScale.lg,
  },
  actionSheetHandle: {
    width: 36,
    height: 4,
    borderRadius: 2,
    backgroundColor: 'rgba(255, 255, 255, 0.2)',
    alignSelf: 'center',
    marginBottom: SpacingScale.md,
  },
  actionSheetTitle: {
    textAlign: 'center',
    marginBottom: SpacingScale.lg,
  },
  actionSheetButtons: {
    gap: SpacingScale.sm,
  },
  sheetOption: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: SpacingScale.md,
    paddingHorizontal: SpacingScale.sm,
    gap: SpacingScale.md,
  },
  sheetOptionText: {
    fontWeight: '600',
  },
  sheetCancelButton: {
    marginTop: SpacingScale.sm,
  },
  reportCard: {
    borderRadius: Radius.xxl,
    borderWidth: 1,
    padding: SpacingScale.lg,
    margin: SpacingScale.lg,
  },
  reportModalTitle: {
    marginBottom: 4,
  },
  reportModalSubtitle: {
    marginBottom: SpacingScale.md,
    lineHeight: 18,
  },
  reportScrollView: {
    maxHeight: 280,
  },
  reportScrollContent: {
    paddingBottom: SpacingScale.sm,
  },
  reportSectionLabel: {
    marginTop: SpacingScale.sm,
    marginBottom: SpacingScale.xs,
  },
  reasonsList: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: SpacingScale.xs,
  },
  reasonChip: {
    paddingHorizontal: SpacingScale.md,
    paddingVertical: 6,
    borderRadius: Radius.full,
    borderWidth: 1,
  },
  reasonText: {
    fontSize: 12,
  },
  reportDetailsInput: {
    borderWidth: 1,
    borderRadius: Radius.md,
    padding: SpacingScale.sm,
    fontSize: 13,
    minHeight: 64,
    textAlignVertical: 'top',
  },
  charCount: {
    alignSelf: 'flex-end',
    marginTop: 2,
  },
  reportErrorText: {
    marginTop: SpacingScale.xs,
    textAlign: 'center',
  },
  reportButtonsRow: {
    flexDirection: 'row',
    gap: SpacingScale.sm,
    marginTop: SpacingScale.md,
  },
  reportButtonFlex: {
    flex: 1,
  },
  viewerContainer: {
    flex: 1,
    backgroundColor: '#000000',
    alignItems: 'center',
    justifyContent: 'center',
  },
  viewerImage: {
    width: '100%',
    height: '100%',
  },
  viewerCloseButton: {
    position: 'absolute',
    top: 52,
    right: 20,
    zIndex: 10,
  },
  viewerCloseText: {
    fontSize: 16,
    fontWeight: '800',
  },
});
