import { Image } from 'expo-image';
import { router } from 'expo-router';
import React, { useEffect, useRef, useState } from 'react';
import {
  Alert,
  Animated,
  Modal,
  Pressable,
  Share,
  StyleProp,
  StyleSheet,
  View,
  ViewStyle,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Ionicons } from '@expo/vector-icons';
import { Timestamp } from 'firebase/firestore';

import { useAuth } from '@/providers/auth-provider';
import {
  deletePost,
  Post,
  setLikeState,
  subscribeToPostStats,
} from '@/services/posts-service';
import { getProfileColor, getProfileInitials } from '@/services/user-service';
import { Radius } from '../tokens/radius';
import { SpacingScale } from '../tokens/spacing';
import { useRocketTheme } from '../hooks/useRocketTheme';
import { useReducedMotion } from '../hooks/useReducedMotion';
import { RocketAvatar } from './RocketAvatar';
import { RocketIconButton } from './RocketIconButton';
import { RocketPostImage } from './RocketPostImage';
import { RocketText } from './RocketText';

export interface RocketPostCardProps {
  post: Post;
  style?: StyleProp<ViewStyle>;
}

function formatPostTime(timestamp: Timestamp | null): string {
  if (!timestamp) return 'Just now';
  const now = Date.now();
  const diffSec = Math.floor((now - timestamp.toMillis()) / 1000);
  if (diffSec < 60) return 'Just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `${diffHours}h ago`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 7) return `${diffDays}d ago`;
  return timestamp.toDate().toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
  });
}

export function RocketPostCard({ post, style }: RocketPostCardProps) {
  const { user } = useAuth();
  const { colors } = useRocketTheme();
  const reducedMotion = useReducedMotion();

  const [stats, setStats] = useState({
    likeCount: post.likeCount,
    commentCount: post.commentCount,
    likedByViewer: post.likedByViewer,
  });
  const [_likeBusy, setLikeBusy] = useState(false);
  const [photoSize, setPhotoSize] = useState({ width: 1, height: 1 });
  const [photoViewerVisible, setPhotoViewerVisible] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [error, setError] = useState('');
  const [isSaved, setIsSaved] = useState(false);
  const [captionExpanded, setCaptionExpanded] = useState(false);

  const photoTapTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingLike = useRef<{ liked: boolean; count: number } | null>(null);
  const desiredLike = useRef<boolean | null>(null);
  const likeSyncRunning = useRef(false);

  const heartScale = useRef(new Animated.Value(0.6)).current;
  const heartOpacity = useRef(new Animated.Value(0)).current;
  const likeBtnScale = useRef(new Animated.Value(1)).current;

  const avatar = {
    initials: getProfileInitials(post.author.displayName),
    color: getProfileColor(post.author.uid),
  };

  useEffect(() => {
    return subscribeToPostStats(
      post,
      user?.uid ?? '',
      (nextStats) => {
        const optimistic = pendingLike.current;
        setStats(
          optimistic
            ? {
                ...nextStats,
                likedByViewer: optimistic.liked,
                likeCount:
                  nextStats.likeCount +
                  (optimistic.liked === nextStats.likedByViewer
                    ? 0
                    : optimistic.liked
                      ? 1
                      : -1),
              }
            : nextStats
        );
      },
      (statsError) => setError(statsError.message)
    );
  }, [post, user?.uid]);

  // Load saved post state from AsyncStorage
  useEffect(() => {
    if (!user) return;
    void AsyncStorage.getItem(`@rocket_saved_posts_${user.uid}`).then((stored) => {
      if (stored) {
        try {
          const ids: string[] = JSON.parse(stored);
          setIsSaved(ids.includes(post.postId));
        } catch {
          // ignore corrupted storage
        }
      }
    });
  }, [post.postId, user?.uid]);

  const handleToggleSave = async () => {
    if (!user) return;
    const nextSaved = !isSaved;
    setIsSaved(nextSaved);
    try {
      const stored = await AsyncStorage.getItem(`@rocket_saved_posts_${user.uid}`);
      let ids: string[] = stored ? JSON.parse(stored) : [];
      if (nextSaved) {
        if (!ids.includes(post.postId)) ids.push(post.postId);
      } else {
        ids = ids.filter((id) => id !== post.postId);
      }
      await AsyncStorage.setItem(
        `@rocket_saved_posts_${user.uid}`,
        JSON.stringify(ids)
      );
    } catch (saveErr) {
      console.warn('Failed to save bookmark state', saveErr);
    }
  };

  const handleShare = async () => {
    try {
      await Share.share({
        message: post.text
          ? `${post.author.displayName} on Rocket: "${post.text}"`
          : `Check out ${post.author.displayName}'s post on Rocket!`,
        url: post.imageUrl || undefined,
      });
    } catch (shareErr) {
      console.warn('Failed to share post', shareErr);
    }
  };

  async function syncDesiredLike() {
    if (!user || likeSyncRunning.current) return;
    likeSyncRunning.current = true;
    setLikeBusy(true);
    try {
      while (desiredLike.current !== null) {
        const desired = desiredLike.current;
        await setLikeState(post.postId, user.uid, desired);
        if (desiredLike.current === desired) {
          desiredLike.current = null;
          pendingLike.current = null;
        }
      }
    } catch (likeError) {
      const failedDesired = desiredLike.current;
      desiredLike.current = null;
      pendingLike.current = null;
      if (failedDesired !== null) {
        setStats((current) => ({
          ...current,
          likedByViewer: !failedDesired,
          likeCount: Math.max(0, current.likeCount + (failedDesired ? -1 : 1)),
        }));
      }
      setError(
        likeError instanceof Error ? likeError.message : 'Could not update your like.'
      );
    } finally {
      likeSyncRunning.current = false;
      setLikeBusy(false);
    }
  }

  function triggerLikeBtnBounce() {
    if (reducedMotion) return;
    Animated.sequence([
      Animated.timing(likeBtnScale, {
        toValue: 1.35,
        duration: 100,
        useNativeDriver: true,
      }),
      Animated.timing(likeBtnScale, {
        toValue: 1,
        duration: 120,
        useNativeDriver: true,
      }),
    ]).start();
  }

  function requestLikeState(nextLiked: boolean) {
    if (!user) return;
    triggerLikeBtnBounce();
    desiredLike.current = nextLiked;
    pendingLike.current = { liked: nextLiked, count: stats.likeCount };
    setStats((current) => ({
      ...current,
      likedByViewer: nextLiked,
      likeCount: Math.max(
        0,
        current.likeCount +
          (nextLiked === current.likedByViewer ? 0 : nextLiked ? 1 : -1)
      ),
    }));
    setError('');
    void syncDesiredLike();
  }

  function handleLike() {
    requestLikeState(!(desiredLike.current ?? stats.likedByViewer));
  }

  async function handlePhotoDoubleTap() {
    showHeart();
    if (!user || (desiredLike.current ?? stats.likedByViewer)) return;
    requestLikeState(true);
  }

  function showHeart() {
    if (reducedMotion) {
      heartOpacity.setValue(1);
      Animated.timing(heartOpacity, {
        toValue: 0,
        duration: 400,
        useNativeDriver: true,
      }).start();
      return;
    }

    heartScale.stopAnimation();
    heartOpacity.stopAnimation();
    heartScale.setValue(0.6);
    heartOpacity.setValue(1);
    Animated.parallel([
      Animated.sequence([
        Animated.timing(heartScale, {
          toValue: 1.25,
          duration: 180,
          useNativeDriver: true,
        }),
        Animated.timing(heartScale, {
          toValue: 1,
          duration: 120,
          useNativeDriver: true,
        }),
      ]),
      Animated.timing(heartOpacity, {
        toValue: 0,
        duration: 420,
        delay: 160,
        useNativeDriver: true,
      }),
    ]).start();
  }

  function handlePhotoPress() {
    if (photoTapTimer.current) {
      clearTimeout(photoTapTimer.current);
      photoTapTimer.current = null;
      void handlePhotoDoubleTap();
      return;
    }
    photoTapTimer.current = setTimeout(() => {
      photoTapTimer.current = null;
      setPhotoViewerVisible(true);
    }, 200);
  }

  async function handleDelete() {
    if (!user || deleteBusy || user.uid !== post.authorUid) return;
    setDeleteBusy(true);
    setError('');
    try {
      await deletePost(post.postId);
    } catch (deleteError) {
      setError(
        deleteError instanceof Error
          ? deleteError.message
          : 'Could not delete this post.'
      );
    } finally {
      setDeleteBusy(false);
    }
  }

  function confirmDelete() {
    if (deleteBusy) return;
    Alert.alert('Delete post?', 'This cannot be undone.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete post', style: 'destructive', onPress: () => void handleDelete() },
    ]);
  }

  const handleMoreOptions = () => {
    const isAuthor = user?.uid === post.authorUid;
    const options: Array<{
      text: string;
      style?: 'default' | 'cancel' | 'destructive';
      onPress?: () => void;
    }> = [];

    if (isAuthor) {
      options.push({
        text: 'Delete post',
        style: 'destructive',
        onPress: () => confirmDelete(),
      });
    } else {
      options.push({
        text: 'Report post',
        style: 'destructive',
        onPress: () => {
          Alert.alert(
            'Post Reported',
            'Thank you for looking out for our community. We will review this post.'
          );
        },
      });
    }

    options.push({
      text: 'Share post',
      onPress: () => void handleShare(),
    });

    options.push({
      text: 'Cancel',
      style: 'cancel',
    });

    Alert.alert('Post Options', undefined, options);
  };

  const time = formatPostTime(post.createdAt);

  function handleAuthorPress() {
    const route =
      user?.uid === post.authorUid
        ? '/(tabs)/profile'
        : { pathname: '/user/[uid]' as const, params: { uid: post.authorUid } };
    router.push(route);
  }

  const isTextOnly = !post.imageUrl;

  return (
    <View
      style={[
        styles.card,
        {
          backgroundColor: colors.surface,
          borderColor: colors.borderSubtle,
        },
        style,
      ]}>
      {/* 1. Refined Author Header */}
      <View style={styles.header}>
        <Pressable
          accessibilityHint="Go to user profile"
          accessibilityLabel={`Author ${post.author.displayName}`}
          accessibilityRole="button"
          hitSlop={8}
          onPress={handleAuthorPress}
          style={styles.authorRow}>
          <RocketAvatar
            hasOrbit={false}
            size={36}
            source={post.author.photoUrl}
            user={avatar}
          />
          <View style={styles.authorInfo}>
            <RocketText
              numberOfLines={1}
              style={styles.authorName}
              variant="bodyMedium">
              {post.author.displayName}
            </RocketText>
            <RocketText
              color="muted"
              numberOfLines={1}
              style={styles.authorMeta}
              variant="caption">
              @{post.author.username} · {time}
            </RocketText>
          </View>
        </Pressable>

        <Pressable
          accessibilityHint="View post options"
          accessibilityLabel="Post options"
          accessibilityRole="button"
          hitSlop={8}
          onPress={handleMoreOptions}
          style={styles.menuButton}>
          <Ionicons
            color={colors.secondaryText}
            name="ellipsis-horizontal"
            size={18}
          />
        </Pressable>
      </View>

      {/* 2. Text-only Body (if post has no photo) */}
      {isTextOnly && post.text ? (
        <View style={styles.textOnlyContainer}>
          <RocketText color="primary" style={styles.textOnlyPost} variant="bodyMedium">
            {post.text}
          </RocketText>
        </View>
      ) : null}

      {/* 3. Edge-to-Edge Media Container (if post has a photo) */}
      {post.imageUrl ? (
        <Pressable
          accessibilityHint="Double tap to like, single tap to open full screen"
          accessibilityLabel="Post photo"
          accessibilityRole="imagebutton"
          onPress={handlePhotoPress}
          style={[styles.imageContainer, { backgroundColor: colors.surfaceSecondary }]}>
          <RocketPostImage
            contentFit="cover"
            onLoad={({ source }) =>
              setPhotoSize({ width: source.width || 1, height: source.height || 1 })
            }
            sourceUrl={post.imageUrl}
            style={[
              styles.image,
              {
                aspectRatio: Math.max(
                  0.75,
                  Math.min(1.91, photoSize.width / photoSize.height)
                ),
              },
            ]}
          />
          {/* Double-tap Floating Heart Feedback */}
          <Animated.View
            pointerEvents="none"
            style={[
              styles.heartFeedbackWrap,
              {
                opacity: heartOpacity,
                transform: [{ scale: heartScale }],
              },
            ]}>
            <Ionicons
              color={colors.highlight}
              name="heart"
              size={86}
              style={styles.heartShadow}
            />
          </Animated.View>
        </Pressable>
      ) : null}

      {/* 4. Elegant Action Bar (Like, Comment, Share, Save) */}
      <View style={styles.actionsBar}>
        <View style={styles.actionsLeft}>
          {/* Like Button */}
          <Pressable
            accessibilityHint={
              stats.likedByViewer ? 'Unlike this post' : 'Like this post'
            }
            accessibilityLabel={`Like, ${stats.likeCount} likes`}
            accessibilityRole="button"
            hitSlop={8}
            onPress={handleLike}
            style={styles.actionBtn}>
            <Animated.View style={{ transform: [{ scale: likeBtnScale }] }}>
              <Ionicons
                color={stats.likedByViewer ? colors.highlight : colors.primaryText}
                name={stats.likedByViewer ? 'heart' : 'heart-outline'}
                size={25}
              />
            </Animated.View>
          </Pressable>

          {/* Comment Button */}
          <Pressable
            accessibilityHint="Comment on this post"
            accessibilityLabel={`Comments, ${stats.commentCount} comments`}
            accessibilityRole="button"
            hitSlop={8}
            onPress={() => router.push(`/post/${post.postId}/comments`)}
            style={styles.actionBtn}>
            <Ionicons
              color={colors.primaryText}
              name="chatbubble-outline"
              size={23}
            />
          </Pressable>

          {/* Share Button */}
          <Pressable
            accessibilityHint="Share this post"
            accessibilityLabel="Share post"
            accessibilityRole="button"
            hitSlop={8}
            onPress={() => void handleShare()}
            style={styles.actionBtn}>
            <Ionicons
              color={colors.primaryText}
              name="paper-plane-outline"
              size={22}
            />
          </Pressable>
        </View>

        {/* Bookmark / Save Button */}
        <Pressable
          accessibilityHint={
            isSaved ? 'Remove from saved posts' : 'Save post to your collection'
          }
          accessibilityLabel={isSaved ? 'Saved' : 'Save post'}
          accessibilityRole="button"
          hitSlop={8}
          onPress={() => void handleToggleSave()}
          style={styles.actionBtn}>
          <Ionicons
            color={isSaved ? colors.primaryAccent : colors.primaryText}
            name={isSaved ? 'bookmark' : 'bookmark-outline'}
            size={23}
          />
        </Pressable>
      </View>

      {/* 5. Engagement Counts & Instagram-style Captions */}
      <View style={styles.detailsContainer}>
        {/* Likes Count */}
        {stats.likeCount > 0 ? (
          <RocketText
            color="primary"
            style={styles.likesCountText}
            variant="captionBold">
            {stats.likeCount === 1
              ? '1 like'
              : `${stats.likeCount.toLocaleString()} likes`}
          </RocketText>
        ) : null}

        {/* Photo Caption with Author Name */}
        {!isTextOnly && post.text ? (
          <View style={styles.captionRow}>
            <RocketText
              color="primary"
              numberOfLines={captionExpanded ? undefined : 2}
              style={styles.captionText}
              variant="body">
              <RocketText
                color="primary"
                onPress={handleAuthorPress}
                style={styles.captionAuthor}
                variant="bodyMedium">
                {post.author.username || post.author.displayName}{' '}
              </RocketText>
              {post.text}
            </RocketText>
            {post.text.length > 90 && !captionExpanded ? (
              <Pressable
                hitSlop={6}
                onPress={() => setCaptionExpanded(true)}
                style={styles.morePressable}>
                <RocketText color="muted" style={styles.moreText} variant="caption">
                  more
                </RocketText>
              </Pressable>
            ) : null}
          </View>
        ) : null}

        {/* Comments Prompt */}
        <Pressable
          accessibilityHint="View or add comments"
          accessibilityRole="button"
          hitSlop={6}
          onPress={() => router.push(`/post/${post.postId}/comments`)}
          style={styles.commentsLink}>
          <RocketText color="secondary" variant="caption">
            {stats.commentCount > 0
              ? `View all ${stats.commentCount} comments`
              : 'Add a comment...'}
          </RocketText>
        </Pressable>

        {/* Relative Timestamp */}
        <RocketText color="muted" style={styles.timestampText} variant="caption">
          {time}
        </RocketText>

        {/* Error Notice */}
        {error ? (
          <RocketText color="error" style={styles.errorNotice} variant="caption">
            {error}
          </RocketText>
        ) : null}
      </View>

      {/* 6. Full-screen Photo Viewer Modal */}
      <Modal
        animationType="fade"
        onRequestClose={() => setPhotoViewerVisible(false)}
        transparent={false}
        visible={photoViewerVisible}>
        <View style={styles.viewerContainer}>
          <RocketIconButton
            accessibilityLabel="Close photo viewer"
            glyph="✕"
            glyphStyle={styles.viewerCloseText}
            onPress={() => setPhotoViewerVisible(false)}
            size="md"
            style={styles.viewerCloseButton}
            variant="filled"
          />
          {post.imageUrl ? (
            <RocketPostImage
              contentFit="contain"
              sourceUrl={post.imageUrl}
              style={styles.viewerImage}
            />
          ) : null}
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: Radius.xl,
    borderWidth: 1,
    marginHorizontal: 10,
    marginBottom: SpacingScale.lg,
    overflow: 'hidden',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  authorRow: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  authorInfo: {
    flex: 1,
    justifyContent: 'center',
  },
  authorName: {
    fontWeight: '700',
    letterSpacing: -0.2,
  },
  authorMeta: {
    marginTop: 1,
    letterSpacing: 0,
  },
  menuButton: {
    padding: 4,
    alignItems: 'center',
    justifyContent: 'center',
  },
  textOnlyContainer: {
    paddingHorizontal: 14,
    paddingBottom: 12,
  },
  textOnlyPost: {
    fontSize: 16,
    lineHeight: 23,
    letterSpacing: -0.2,
  },
  imageContainer: {
    width: '100%',
    position: 'relative',
    justifyContent: 'center',
    alignItems: 'center',
    overflow: 'hidden',
  },
  image: {
    width: '100%',
    maxHeight: 520,
  },
  heartFeedbackWrap: {
    position: 'absolute',
    alignItems: 'center',
    justifyContent: 'center',
  },
  heartShadow: {
    shadowColor: 'rgba(0, 0, 0, 0.65)',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.5,
    shadowRadius: 12,
    elevation: 8,
  },
  actionsBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingTop: 10,
    paddingBottom: 6,
  },
  actionsLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
  },
  actionBtn: {
    paddingVertical: 4,
    paddingHorizontal: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  detailsContainer: {
    paddingHorizontal: 14,
    paddingBottom: 14,
    gap: 4,
  },
  likesCountText: {
    fontWeight: '700',
    fontSize: 13,
  },
  captionRow: {
    marginTop: 1,
  },
  captionText: {
    fontSize: 14,
    lineHeight: 20,
    letterSpacing: -0.1,
  },
  captionAuthor: {
    fontWeight: '700',
    letterSpacing: -0.1,
  },
  morePressable: {
    marginTop: 2,
  },
  moreText: {
    fontSize: 12,
  },
  commentsLink: {
    marginTop: 2,
  },
  timestampText: {
    fontSize: 11,
    marginTop: 2,
    letterSpacing: 0.1,
  },
  errorNotice: {
    marginTop: 4,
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
