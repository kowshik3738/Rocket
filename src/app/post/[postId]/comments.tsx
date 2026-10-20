import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  KeyboardAvoidingView,
  Platform,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Timestamp } from 'firebase/firestore';

import { useAuth } from '@/providers/auth-provider';
import {
  addComment,
  deleteComment,
  PostComment,
  subscribeToComments,
} from '@/services/posts-service';
import { getProfileColor, getProfileInitials } from '@/services/user-service';
import {
  RocketAvatar,
  RocketPressable,
  RocketText,
  useRocketTheme,
} from '@/design-system';
import { Radius } from '@/design-system/tokens/radius';
import { SpacingScale } from '@/design-system/tokens/spacing';

function formatCommentTime(timestamp: Timestamp | null): string {
  if (!timestamp) return 'Just now';
  const now = Date.now();
  const diffSec = Math.floor((now - timestamp.toMillis()) / 1000);
  if (diffSec < 60) return 'Just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `${diffHours}h`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 7) return `${diffDays}d`;
  const diffWeeks = Math.floor(diffDays / 7);
  if (diffWeeks < 4) return `${diffWeeks}w`;
  return timestamp.toDate().toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
  });
}

export default function CommentsScreen() {
  const { postId } = useLocalSearchParams<{ postId: string }>();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { profile, user } = useAuth();
  const { colors } = useRocketTheme();

  const [comments, setComments] = useState<PostComment[]>([]);
  const [text, setText] = useState('');
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');

  const userAvatar = profile
    ? {
        initials: getProfileInitials(profile.displayName),
        color: getProfileColor(profile.uid),
      }
    : null;

  useEffect(() => {
    if (!postId) return;
    setLoading(true);
    return subscribeToComments(
      postId,
      (nextComments) => {
        setComments(nextComments);
        setLoading(false);
      },
      (commentError) => {
        setError(commentError.message);
        setLoading(false);
      }
    );
  }, [postId]);

  async function handleAddComment() {
    if (!user || !postId || !text.trim() || sending) return;
    setSending(true);
    setError('');
    try {
      await addComment(postId, user.uid, text);
      setText('');
    } catch (commentError) {
      setError(
        commentError instanceof Error
          ? commentError.message
          : 'Could not add your comment.'
      );
    } finally {
      setSending(false);
    }
  }

  async function handleDeleteComment(commentId: string) {
    if (!postId) return;
    try {
      await deleteComment(postId, commentId);
    } catch (deleteError) {
      Alert.alert(
        'Error',
        deleteError instanceof Error ? deleteError.message : 'Could not delete comment.'
      );
    }
  }

  function confirmDeleteComment(comment: PostComment) {
    if (comment.authorUid !== user?.uid) return;
    Alert.alert(
      'Delete comment',
      'Are you sure you want to delete this comment?',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: () => void handleDeleteComment(comment.commentId),
        },
      ]
    );
  }

  function handleNavigateToAuthor(authorUid: string) {
    if (authorUid === user?.uid) {
      router.push('/(tabs)/profile');
    } else {
      router.push(`/user/${authorUid}`);
    }
  }

  const renderCommentItem = ({ item }: { item: PostComment }) => {
    const isOwner = item.authorUid === user?.uid;
    const authorAvatar = {
      initials: getProfileInitials(item.author.displayName),
      color: getProfileColor(item.author.uid),
    };
    const timeFormatted = formatCommentTime(item.createdAt);

    return (
      <View style={styles.commentRow}>
        <RocketPressable
          accessibilityHint="View author profile"
          accessibilityLabel={`View ${item.author.displayName}'s profile`}
          accessibilityRole="button"
          onPress={() => handleNavigateToAuthor(item.authorUid)}>
          <RocketAvatar
            hasOrbit={false}
            size={38}
            source={item.author.photoUrl}
            user={authorAvatar}
          />
        </RocketPressable>

        <View style={styles.commentContent}>
          <View style={styles.commentHeader}>
            <RocketPressable
              accessibilityRole="button"
              onPress={() => handleNavigateToAuthor(item.authorUid)}
              style={styles.authorNameRow}>
              <RocketText style={styles.authorDisplayName} variant="bodyMedium">
                {item.author.displayName}
              </RocketText>
              <RocketText color="muted" style={styles.authorHandle} variant="caption">
                @{item.author.username}
              </RocketText>
            </RocketPressable>

            <View style={styles.commentMetaRight}>
              <RocketText color="muted" style={styles.commentTime} variant="caption">
                {timeFormatted}
              </RocketText>

              {isOwner ? (
                <RocketPressable
                  accessibilityHint="Delete this comment"
                  accessibilityLabel="Delete comment"
                  accessibilityRole="button"
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                  onPress={() => confirmDeleteComment(item)}
                  style={styles.deleteButton}>
                  <Ionicons color={colors.mutedText} name="trash-outline" size={14} />
                </RocketPressable>
              ) : null}
            </View>
          </View>

          <RocketText style={styles.commentText} variant="bodyMedium">
            {item.text}
          </RocketText>
        </View>
      </View>
    );
  };

  const renderEmptyState = () => (
    <View style={styles.emptyContainer}>
      <View
        style={[
          styles.emptyIconCircle,
          { backgroundColor: 'rgba(112, 82, 255, 0.12)' },
        ]}>
        <Ionicons color={colors.primaryAccent} name="chatbubble-ellipses-outline" size={32} />
      </View>
      <RocketText style={styles.emptyTitle} variant="sectionTitle">
        No comments yet
      </RocketText>
      <RocketText color="muted" style={styles.emptyText} variant="bodyMedium">
        Start the conversation by sharing your thoughts below.
      </RocketText>
    </View>
  );

  return (
    <View style={[styles.container, { backgroundColor: colors.background, paddingTop: insets.top }]}>
      {/* Top Header Bar */}
      <View style={[styles.header, { borderBottomColor: colors.borderSubtle }]}>
        <RocketPressable
          accessibilityHint="Go back"
          accessibilityLabel="Back"
          accessibilityRole="button"
          onPress={() => router.back()}
          style={styles.backButton}>
          <Ionicons color={colors.primaryText} name="chevron-back" size={26} />
        </RocketPressable>

        <RocketText style={styles.headerTitle} variant="sectionTitle">
          Comments
        </RocketText>

        <View style={styles.headerRightSpacer} />
      </View>

      {/* Main Comment Area */}
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        keyboardVerticalOffset={Platform.OS === 'ios' ? insets.bottom : 0}
        style={styles.contentContainer}>
        {loading ? (
          <View style={styles.loadingContainer}>
            <ActivityIndicator color={colors.primaryAccent} size="large" />
          </View>
        ) : (
          <FlatList
            contentContainerStyle={styles.listContent}
            data={comments}
            ItemSeparatorComponent={() => <View style={styles.rowSeparator} />}
            keyExtractor={(item) => item.commentId}
            keyboardShouldPersistTaps="handled"
            ListEmptyComponent={renderEmptyState}
            renderItem={renderCommentItem}
            showsVerticalScrollIndicator={false}
          />
        )}

        {/* Error Notice */}
        {error ? (
          <View
            style={[
              styles.errorBanner,
              {
                backgroundColor: 'rgba(239, 68, 68, 0.12)',
                borderColor: 'rgba(239, 68, 68, 0.28)',
              },
            ]}>
            <Ionicons color="#EF4444" name="alert-circle-outline" size={16} />
            <RocketText color="error" style={styles.errorText} variant="caption">
              {error}
            </RocketText>
          </View>
        ) : null}

        {/* Comment Composer */}
        <View
          style={[
            styles.composerContainer,
            {
              backgroundColor: colors.surface,
              borderTopColor: colors.borderSubtle,
              paddingBottom: Math.max(insets.bottom, SpacingScale.sm),
            },
          ]}>
          {profile && userAvatar ? (
            <RocketAvatar
              hasOrbit={false}
              size={34}
              source={profile.photoUrl}
              user={userAvatar}
            />
          ) : null}

          <View
            style={[
              styles.inputWrapper,
              {
                backgroundColor: colors.background,
                borderColor: text.trim() ? colors.primaryAccent : colors.borderSubtle,
              },
            ]}>
            <TextInput
              autoCapitalize="sentences"
              maxLength={500}
              multiline
              onChangeText={(val) => setText(val.slice(0, 500))}
              placeholder="Add a comment..."
              placeholderTextColor={colors.mutedText}
              style={[
                styles.composerInput,
                {
                  color: colors.primaryText,
                },
              ]}
              value={text}
            />

            {text.length > 400 ? (
              <RocketText
                color={text.length >= 480 ? 'warning' : 'muted'}
                style={styles.charCounter}
                variant="caption">
                {500 - text.length}
              </RocketText>
            ) : null}
          </View>

          <RocketPressable
            accessibilityHint="Post your comment"
            accessibilityLabel="Post comment"
            accessibilityRole="button"
            disabled={!text.trim() || sending}
            onPress={() => void handleAddComment()}
            style={[
              styles.sendButton,
              {
                backgroundColor: text.trim() ? colors.primaryAccent : 'rgba(112, 82, 255, 0.15)',
                opacity: text.trim() && !sending ? 1 : 0.45,
              },
            ]}>
            {sending ? (
              <ActivityIndicator color="#FFFFFF" size="small" />
            ) : (
              <Ionicons
                color={text.trim() ? '#FFFFFF' : colors.mutedText}
                name="arrow-up"
                size={18}
              />
            )}
          </RocketPressable>
        </View>
      </KeyboardAvoidingView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: SpacingScale.md,
    paddingVertical: SpacingScale.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  backButton: {
    width: 38,
    height: 38,
    borderRadius: Radius.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitle: {
    letterSpacing: -0.2,
  },
  headerRightSpacer: {
    width: 38,
  },
  contentContainer: {
    flex: 1,
  },
  loadingContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  listContent: {
    paddingHorizontal: SpacingScale.lg,
    paddingVertical: SpacingScale.lg,
    flexGrow: 1,
  },
  rowSeparator: {
    height: SpacingScale.lg,
  },
  commentRow: {
    flexDirection: 'row',
    gap: SpacingScale.md,
  },
  commentContent: {
    flex: 1,
    justifyContent: 'center',
    gap: 3,
  },
  commentHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  authorNameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 1,
  },
  authorDisplayName: {
    fontWeight: '700',
    fontSize: 13,
  },
  authorHandle: {
    fontSize: 12,
  },
  commentMetaRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  commentTime: {
    fontSize: 11,
  },
  deleteButton: {
    padding: 3,
    borderRadius: Radius.xs,
  },
  commentText: {
    fontSize: 14,
    lineHeight: 20,
  },
  emptyContainer: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: SpacingScale.huge,
    gap: SpacingScale.sm,
  },
  emptyIconCircle: {
    width: 64,
    height: 64,
    borderRadius: Radius.full,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: SpacingScale.xs,
  },
  emptyTitle: {
    letterSpacing: -0.2,
  },
  emptyText: {
    textAlign: 'center',
    maxWidth: 240,
  },
  errorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SpacingScale.xs,
    marginHorizontal: SpacingScale.lg,
    marginBottom: SpacingScale.xs,
    padding: SpacingScale.sm,
    borderRadius: Radius.md,
    borderWidth: 1,
  },
  errorText: {
    flex: 1,
  },
  composerContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SpacingScale.sm,
    paddingHorizontal: SpacingScale.md,
    paddingTop: SpacingScale.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  inputWrapper: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 40,
    maxHeight: 100,
    borderRadius: Radius.full,
    borderWidth: 1,
    paddingHorizontal: SpacingScale.md,
    paddingVertical: Platform.OS === 'ios' ? 8 : 4,
  },
  composerInput: {
    flex: 1,
    fontSize: 14,
    lineHeight: 19,
    paddingTop: 0,
    paddingBottom: 0,
  },
  charCounter: {
    fontSize: 10,
    marginLeft: 4,
  },
  sendButton: {
    width: 36,
    height: 36,
    borderRadius: Radius.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
