import { router, useFocusEffect } from 'expo-router';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  FlatList,
  Modal,
  Pressable,
  RefreshControl,
  Share,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import AsyncStorage from '@react-native-async-storage/async-storage';
import { useAuth } from '@/providers/auth-provider';
import { getPostCount, getPostsByIds, Post, subscribeToFeed } from '@/services/posts-service';
import { getFriends } from '@/services/social-service';
import { getProfileColor, getProfileInitials } from '@/services/user-service';
import {
  RocketButton,
  RocketEmptyState,
  RocketIconButton,
  RocketLoadingIndicator,
  RocketPostCard,
  RocketPostImage,
  RocketProfileHero,
  RocketScreen,
  RocketText,
  SpacingScale,
  useRocketTheme,
} from '@/design-system';

type ViewMode = 'grid' | 'feed' | 'saved';

export default function ProfileScreen() {
  const { profile, user } = useAuth();
  const { colors } = useRocketTheme();
  const { width } = useWindowDimensions();

  const [friendCount, setFriendCount] = useState(0);
  const [postCount, setPostCount] = useState(0);
  const [posts, setPosts] = useState<Post[]>([]);
  const [savedPosts, setSavedPosts] = useState<Post[]>([]);
  const [postsOwnerUid, setPostsOwnerUid] = useState<string | null>(null);
  const [statsOwnerUid, setStatsOwnerUid] = useState<string | null>(null);
  const [postsLoading, setPostsLoading] = useState(true);
  const [savedLoading, setSavedLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [viewMode, setViewMode] = useState<ViewMode>('grid');
  const [photoViewerUrl, setPhotoViewerUrl] = useState<string | null>(null);
  const feedGeneration = useRef(0);
  const feedSubscription = useRef<(() => void) | null>(null);

  const gridItemSize = Math.floor((width - 4) / 3);

  const loadSavedPosts = useCallback(async () => {
    if (!user) return;
    setSavedLoading(true);
    try {
      const stored = await AsyncStorage.getItem(`@rocket_saved_posts_${user.uid}`);
      const ids: string[] = stored ? JSON.parse(stored) : [];
      if (ids.length === 0) {
        setSavedPosts([]);
      } else {
        const fetched = await getPostsByIds(ids);
        setSavedPosts(fetched);
      }
    } catch {
      setSavedPosts([]);
    } finally {
      setSavedLoading(false);
    }
  }, [user]);

  const startFeed = useCallback(() => {
    if (!user) return;
    const generation = ++feedGeneration.current;
    feedSubscription.current?.();
    feedSubscription.current = null;

    void Promise.all([getFriends(user.uid), getPostCount(user.uid)])
      .then(([friends, postsTotal]) => {
        if (generation !== feedGeneration.current) return;
        setFriendCount(friends.length);
        setPostCount(postsTotal);
        setStatsOwnerUid(user.uid);
      })
      .catch(() => {
        if (generation !== feedGeneration.current) return;
        setFriendCount(0);
        setPostCount(0);
        setStatsOwnerUid(user.uid);
      });

    feedSubscription.current = subscribeToFeed(
      user.uid,
      [user.uid],
      (nextPosts) => {
        if (generation !== feedGeneration.current) return;
        setPosts(nextPosts);
        setPostsOwnerUid(user.uid);
        setPostsLoading(false);
        setRefreshing(false);
      },
      () => {
        if (generation !== feedGeneration.current) return;
        setPosts([]);
        setPostsOwnerUid(user.uid);
        setPostsLoading(false);
        setRefreshing(false);
      }
    );
  }, [user]);

  const loadData = useCallback((isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else setPostsLoading(true);
    startFeed();
    void loadSavedPosts();
  }, [loadSavedPosts, startFeed]);

  useEffect(() => {
    startFeed();
    return () => {
      feedGeneration.current += 1;
      feedSubscription.current?.();
      feedSubscription.current = null;
    };
  }, [startFeed]);

  useFocusEffect(
    useCallback(() => {
      void loadSavedPosts();
    }, [loadSavedPosts])
  );

  const handleRefresh = () => {
    loadData(true);
  };
  const visiblePosts = postsOwnerUid === user?.uid ? posts : [];
  const isPostsLoading = postsLoading || postsOwnerUid !== user?.uid;
  const visibleFriendCount = statsOwnerUid === user?.uid ? friendCount : 0;
  const visiblePostCount = statsOwnerUid === user?.uid ? postCount : 0;

  const handleShareProfile = async () => {
    if (!profile) return;
    try {
      await Share.share({
        message: `Connect with ${profile.displayName} (@${profile.username}) on Rocket!`,
      });
    } catch {
      // ignore
    }
  };

  if (!profile) {
    return (
      <RocketScreen scroll={false}>
        <RocketEmptyState
          action={
            <RocketButton
              label="Sign in"
              onPress={() => router.push('/sign-in')}
              size="md"
              variant="primary"
            />
          }
          body="Your Rocket profile could not be found."
          title="Profile setup required"
        />
      </RocketScreen>
    );
  }

  const avatar = {
    initials: getProfileInitials(profile.displayName),
    color: getProfileColor(profile.uid),
    source: profile.photoUrl,
  };

  const renderHeader = () => (
    <View style={styles.headerContainer}>
      {/* Top Bar with Username and Settings */}
      <View style={styles.topBar}>
        <View style={styles.usernameRow}>
          <RocketText style={styles.topUsername} variant="screenTitle">
            {profile.username}
          </RocketText>
        </View>

        <View style={styles.topBarActions}>
          <Pressable
            accessibilityHint="Open settings"
            accessibilityLabel="Settings"
            accessibilityRole="button"
            hitSlop={8}
            onPress={() => router.push('/settings')}
            style={[
              styles.headerIconButton,
              { backgroundColor: colors.surfaceSecondary },
            ]}>
            <Ionicons color={colors.primaryText} name="settings-outline" size={20} />
          </Pressable>
        </View>
      </View>

      {/* Profile Hero with Avatar, Stats, Identity & Action CTAs */}
      <RocketProfileHero
        actions={
          <View style={styles.heroActionsRow}>
            <RocketButton
              label="Edit profile"
              onPress={() => router.push('/edit-profile')}
              size="sm"
              style={styles.actionBtnFlex}
              variant="secondary"
            />
            <RocketButton
              label="Share profile"
              onPress={() => void handleShareProfile()}
              size="sm"
              style={styles.actionBtnFlex}
              variant="secondary"
            />
          </View>
        }
        avatar={avatar}
        bio={profile.bio}
        displayName={profile.displayName}
        stats={[
          {
            label: 'Posts',
            value: visiblePostCount,
          },
          {
            label: 'Friends',
            value: visibleFriendCount,
            onPress: () => router.push('/friends'),
            accessibilityLabel: `${visibleFriendCount} friends, tap to view friends`,
          },
        ]}
        username={profile.username}
      />

      {/* Instagram-style View Switcher Tabs (Grid vs Feed) */}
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

        <Pressable
          accessibilityHint="Switch to saved posts view"
          accessibilityLabel="Saved posts view"
          accessibilityRole="tab"
          accessibilityState={{ selected: viewMode === 'saved' }}
          onPress={() => {
            setViewMode('saved');
            void loadSavedPosts();
          }}
          style={[
            styles.viewTab,
            viewMode === 'saved' && {
              borderBottomColor: colors.primaryText,
              borderBottomWidth: 2,
            },
          ]}>
          <Ionicons
            color={viewMode === 'saved' ? colors.primaryText : colors.mutedText}
            name={viewMode === 'saved' ? 'bookmark' : 'bookmark-outline'}
            size={22}
          />
        </Pressable>
      </View>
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
        key={viewMode === 'grid' ? 'my-profile-grid-3' : viewMode === 'saved' ? 'my-profile-saved-1' : 'my-profile-feed-1'}
        contentContainerStyle={styles.listContent}
        data={viewMode === 'saved' ? savedPosts : visiblePosts}
        keyExtractor={(item) => item.postId}
        ListEmptyComponent={
          (viewMode === 'saved' ? savedLoading : isPostsLoading) ? (
            <View style={styles.stateContainer}>
              <RocketLoadingIndicator size="normal" />
              <RocketText color="secondary" style={styles.stateText} variant="caption">
                {viewMode === 'saved' ? 'Loading saved posts...' : 'Loading posts...'}
              </RocketText>
            </View>
          ) : viewMode === 'saved' ? (
            <View style={styles.emptyContainer}>
              <View
                style={[
                  styles.emptyIconCircle,
                  { backgroundColor: colors.surfaceSecondary },
                ]}>
                <Ionicons color={colors.primaryText} name="bookmark-outline" size={34} />
              </View>
              <RocketText style={styles.emptyTitle} variant="sectionTitle">
                No Saved Posts Yet
              </RocketText>
              <RocketText
                color="secondary"
                style={styles.emptySubtitle}
                variant="bodySecondary">
                Save posts to your personal collection by tapping the bookmark icon below any post in your feed.
              </RocketText>
            </View>
          ) : (
            <View style={styles.emptyContainer}>
              <View
                style={[
                  styles.emptyIconCircle,
                  { backgroundColor: colors.surfaceSecondary },
                ]}>
                <Ionicons color={colors.primaryText} name="camera-outline" size={34} />
              </View>
              <RocketText style={styles.emptyTitle} variant="sectionTitle">
                Share Photos & Thoughts
              </RocketText>
              <RocketText
                color="secondary"
                style={styles.emptySubtitle}
                variant="bodySecondary">
                When you share photos and thoughts, they will appear here on your profile.
              </RocketText>
              <RocketButton
                label="Share your first post"
                onPress={() => router.push('/create-post')}
                size="md"
                style={styles.emptyCta}
                variant="primary"
              />
            </View>
          )
        }
        ListHeaderComponent={renderHeader}
        numColumns={viewMode === 'grid' ? 3 : 1}
        refreshControl={
          <RefreshControl
            colors={[colors.primaryAccent]}
            onRefresh={handleRefresh}
            refreshing={refreshing}
            tintColor={colors.primaryAccent}
          />
        }
        renderItem={
          viewMode === 'grid'
            ? renderGridItem
            : ({ item }) => (
                <RocketPostCard
                  onSaveChange={(postId, saved) => {
                    if (!saved) {
                      setSavedPosts((prev) => prev.filter((p) => p.postId !== postId));
                    } else {
                      void loadSavedPosts();
                    }
                  }}
                  post={item}
                />
              )
        }
        showsVerticalScrollIndicator={false}
      />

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
  headerContainer: {
    paddingTop: SpacingScale.xs,
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: SpacingScale.lg,
    paddingBottom: SpacingScale.xs,
  },
  usernameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  topUsername: {
    fontSize: 22,
    letterSpacing: -0.5,
  },
  topBarActions: {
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
  heroActionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SpacingScale.sm,
  },
  actionBtnFlex: {
    flex: 1,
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
  emptyCta: {
    marginTop: SpacingScale.lg,
    minWidth: 180,
  },
  stateContainer: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: SpacingScale.epic,
  },
  stateText: {
    marginTop: SpacingScale.sm,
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
