import { router } from 'expo-router';
import React, { useEffect, useRef, useState } from 'react';
import {
  FlatList,
  Pressable,
  RefreshControl,
  StyleSheet,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import { useAuth } from '@/providers/auth-provider';
import { getFriends } from '@/services/social-service';
import { Post, subscribeToFeed } from '@/services/posts-service';
import { RocketStoryRail } from '@/components/RocketStoryRail';
import {
  RocketBrand,
  RocketButton,
  RocketEmptyState,
  RocketLoadingIndicator,
  RocketPostCard,
  RocketScreen,
  RocketText,
  useRocketTheme,
} from '@/design-system';
import { SpacingScale } from '@/design-system/tokens/spacing';

export default function FeedScreen() {
  const { profile, user } = useAuth();
  const { colors } = useRocketTheme();
  const listRef = useRef<FlatList<Post>>(null);

  const [posts, setPosts] = useState<Post[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');

  const loadFeed = (showRefreshIndicator = false) => {
    if (!user) return () => undefined;
    if (showRefreshIndicator) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }
    setError('');

    let unsubscribePosts: () => void = () => undefined;

    void getFriends(user.uid)
      .then((friends) => {
        unsubscribePosts = subscribeToFeed(
          user.uid,
          [user.uid, ...friends.map((friend) => friend.uid)],
          (nextPosts) => {
            setPosts(nextPosts);
            setLoading(false);
            setRefreshing(false);
          },
          (feedError) => {
            setError(feedError.message || 'We could not load your feed.');
            setLoading(false);
            setRefreshing(false);
          }
        );
        setLoading(false);
        setRefreshing(false);
      })
      .catch(() => {
        setError('We could not load your orbit. Check your connection and try again.');
        setLoading(false);
        setRefreshing(false);
      });

    return () => unsubscribePosts();
  };

  useEffect(() => {
    const unsub = loadFeed(false);
    return () => unsub();
  }, [user]);

  const handleRefresh = () => {
    loadFeed(true);
  };

  if (!profile) {
    return (
      <RocketScreen scroll={false}>
        <RocketEmptyState
          action={
            <RocketButton
              label="Sign in again"
              onPress={() => router.push('/sign-in')}
              size="md"
              variant="primary"
            />
          }
          body="Your Rocket profile could not be found. Please check your account setup."
          title="Profile setup required"
        />
      </RocketScreen>
    );
  }

  return (
    <RocketScreen
      contentContainerStyle={styles.screenContent}
      edges={['top']}
      scroll={false}>
      <FlatList
        ref={listRef}
        contentContainerStyle={styles.listContent}
        data={posts}
        keyExtractor={(item) => item.postId}
        ListEmptyComponent={
          loading ? (
            <View style={styles.stateContainer}>
              <RocketLoadingIndicator size="normal" />
              <RocketText color="secondary" style={styles.stateText} variant="caption">
                Loading your feed...
              </RocketText>
            </View>
          ) : error ? (
            <View style={styles.stateContainer}>
              <RocketText color="error" style={styles.errorText} variant="bodyMedium">
                {error}
              </RocketText>
              <RocketButton
                label="Retry"
                onPress={() => loadFeed(false)}
                size="sm"
                style={styles.retryButton}
                variant="outline"
              />
            </View>
          ) : (
            <RocketEmptyState
              action={
                <View style={styles.emptyActions}>
                  <RocketButton
                    label="Share a post"
                    onPress={() => router.push('/create-post')}
                    size="md"
                    variant="primary"
                  />
                  <RocketButton
                    label="Find friends"
                    onPress={() => router.push('/friends')}
                    size="md"
                    style={styles.secondaryCta}
                    variant="ghost"
                  />
                </View>
              }
              body="Share a photo or thought, or connect with friends to see their updates here."
              title="Your orbit is quiet"
            />
          )
        }
        ListFooterComponent={
          posts.length > 0 ? (
            <View style={styles.footerContainer}>
              <Ionicons color={colors.primaryAccent} name="sparkles" size={16} />
              <RocketText color="muted" style={styles.footerText} variant="caption">
                You're all caught up in orbit
              </RocketText>
            </View>
          ) : null
        }
        ListHeaderComponent={
          <View style={styles.headerContainer}>
            {/* Top Bar: Brand + Activity + DMs */}
            <View style={styles.topBar}>
              <Pressable
                accessibilityHint="Scroll to the top of feed"
                accessibilityLabel="Rocket home, tap to scroll to top"
                accessibilityRole="button"
                hitSlop={8}
                onPress={() => {
                  listRef.current?.scrollToOffset({ offset: 0, animated: true });
                }}
                style={({ pressed }) => [{ opacity: pressed ? 0.75 : 1 }]}>
                <RocketBrand compact showSpark />
              </Pressable>

              <View style={styles.headerActions}>
                <Pressable
                  accessibilityHint="View activity and friend requests"
                  accessibilityLabel="Activity and requests"
                  accessibilityRole="button"
                  hitSlop={{ top: 8, bottom: 8, left: 6, right: 6 }}
                  onPress={() => router.push('/friends')}
                  style={({ pressed }) => [
                    styles.headerIconButton,
                    {
                      backgroundColor: colors.surfaceSecondary,
                      borderColor: colors.borderSubtle,
                      opacity: pressed ? 0.8 : 1,
                      transform: [{ scale: pressed ? 0.94 : 1 }],
                    },
                  ]}>
                  <Ionicons color={colors.primaryText} name="heart-outline" size={20} />
                </Pressable>

                <Pressable
                  accessibilityHint="Open direct messages"
                  accessibilityLabel="Direct messages"
                  accessibilityRole="button"
                  hitSlop={{ top: 8, bottom: 8, left: 6, right: 6 }}
                  onPress={() => router.push('/(tabs)/chats')}
                  style={({ pressed }) => [
                    styles.headerIconButton,
                    {
                      backgroundColor: colors.surfaceSecondary,
                      borderColor: colors.borderSubtle,
                      opacity: pressed ? 0.8 : 1,
                      transform: [{ scale: pressed ? 0.94 : 1 }],
                    },
                  ]}>
                  <Ionicons
                    color={colors.primaryText}
                    name="paper-plane-outline"
                    size={18}
                  />
                </Pressable>
              </View>
            </View>

            {/* Stories Rail */}
            <RocketStoryRail />

            {/* Subtle Divider */}
            <View
              style={[styles.feedDivider, { backgroundColor: colors.borderSubtle }]}
            />
          </View>
        }
        refreshControl={
          <RefreshControl
            colors={[colors.primaryAccent]}
            onRefresh={handleRefresh}
            refreshing={refreshing}
            tintColor={colors.primaryAccent}
          />
        }
        renderItem={({ item }) => <RocketPostCard post={item} />}
        showsVerticalScrollIndicator={false}
      />
    </RocketScreen>
  );
}

const styles = StyleSheet.create({
  screenContent: {
    paddingHorizontal: 0,
    flex: 1,
  },
  listContent: {
    paddingHorizontal: 0,
    paddingBottom: 110,
  },
  headerContainer: {
    paddingTop: SpacingScale.xs,
    marginBottom: SpacingScale.xs,
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: SpacingScale.lg,
    paddingVertical: SpacingScale.xs,
    minHeight: 48,
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SpacingScale.sm + 2,
  },
  headerIconButton: {
    width: 38,
    height: 38,
    borderRadius: 19,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  feedDivider: {
    height: StyleSheet.hairlineWidth,
    marginTop: SpacingScale.xs,
    marginBottom: SpacingScale.md,
  },
  footerContainer: {
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    gap: 8,
    paddingVertical: SpacingScale.xl,
  },
  footerText: {
    letterSpacing: 0.2,
  },
  stateContainer: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: SpacingScale.epic,
  },
  stateText: {
    marginTop: SpacingScale.sm,
  },
  errorText: {
    textAlign: 'center',
    marginBottom: SpacingScale.md,
  },
  retryButton: {
    alignSelf: 'center',
    minWidth: 120,
  },
  emptyActions: {
    gap: SpacingScale.sm,
    width: '100%',
    paddingHorizontal: SpacingScale.xl,
  },
  secondaryCta: {
    marginTop: SpacingScale.xs,
  },
});
