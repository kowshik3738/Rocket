import React, { useCallback, useEffect, useState } from 'react';
import { FlatList, StyleSheet, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';

import { useAuth } from '@/providers/auth-provider';
import {
  fetchOwnActiveStories,
  fetchStoryDiscoveryRail,
  getStoryViewerReceipt,
} from '@/services/stories-service';
import { subscribeToChatPreferences } from '@/services/chat-management-service';
import { getProfileColor, getProfileInitials, getUserProfile } from '@/services/user-service';
import { RocketAvatar, RocketPressable, RocketText, useRocketTheme } from '@/design-system';
import { SpacingScale } from '@/design-system/tokens/spacing';

export function RocketStoryRail() {
  const { user, profile } = useAuth();
  const router = useRouter();
  const { colors } = useRocketTheme();

  const [hasOwnStory, setHasOwnStory] = useState(false);
  const [friendStories, setFriendStories] = useState<
    {
      uid: string;
      storyState: 'unseen' | 'seen' | 'unknown';
      name: string;
      photoUrl?: string;
    }[]
  >([]);
  const [mutedUids, setMutedUids] = useState<Set<string>>(new Set());

  useFocusEffect(
    useCallback(() => {
      if (!user) return;
      let active = true;
      setFriendStories((current) =>
        current.map((story) => ({ ...story, storyState: 'unknown' }))
      );

      void Promise.all([
        fetchOwnActiveStories(user.uid),
        fetchStoryDiscoveryRail(user.uid),
      ])
        .then(async ([ownStories, discoveryDocs]) => {
          const storiesByAuthor = new Map<string, typeof discoveryDocs>();
          for (const story of discoveryDocs) {
            const authorStories = storiesByAuthor.get(story.authorUid) ?? [];
            authorStories.push(story);
            storiesByAuthor.set(story.authorUid, authorStories);
          }

          const friendEntries = await Promise.all(
            Array.from(storiesByAuthor, async ([uid, authorStories]) => {
              const receipts = await Promise.allSettled(
                authorStories.map((story) => getStoryViewerReceipt(story.id, user.uid))
              );
              const failedReceiptReads = receipts.filter(
                (result) => result.status === 'rejected'
              );
              if (failedReceiptReads.length > 0) {
                console.warn(
                  '[Rocket stories] some own viewer receipts could not be read',
                  {
                    authorUid: uid,
                    failedCount: failedReceiptReads.length,
                  }
                );
              }
              const allViewed = receipts.every(
                (result) => result.status === 'fulfilled' && result.value
              );
              const hasUnseen = receipts.some(
                (result) => result.status === 'fulfilled' && !result.value
              );
              const userProf = await getUserProfile(uid).catch((error) => {
                console.warn(
                  '[Rocket stories] failed to load story author profile',
                  { authorUid: uid, error }
                );
                return null;
              });
              return {
                uid,
                storyState:
                  failedReceiptReads.length > 0
                    ? ('unknown' as const)
                    : allViewed
                      ? ('seen' as const)
                      : hasUnseen
                        ? ('unseen' as const)
                        : ('unknown' as const),
                name: userProf?.displayName?.split(' ')[0] || 'Friend',
                photoUrl: userProf?.photoUrl,
              };
            })
          );

          if (active) {
            setHasOwnStory(ownStories.length > 0);
            setFriendStories(friendEntries);
          }
        })
        .catch((error) => {
          console.warn('[Rocket stories] failed to refresh story rail', error);
          if (active) {
            setFriendStories((current) =>
              current.map((story) => ({ ...story, storyState: 'unknown' }))
            );
          }
        });

      return () => {
        active = false;
      };
    }, [user])
  );

  useEffect(() => {
    if (!user) return;
    const unsub = subscribeToChatPreferences(user.uid, (prefs) => {
      const muted = new Set<string>();
      Object.values(prefs).forEach((p) => {
        if (p.mutedStories && p.chatId) muted.add(p.chatId);
      });
      setMutedUids(muted);
    });
    return () => unsub();
  }, [user]);

  if (!user || !profile) return null;

  const renderYourStory = () => (
    <RocketPressable
      accessibilityHint={hasOwnStory ? 'View your active story' : 'Create a new story'}
      accessibilityLabel={hasOwnStory ? 'Your story' : 'Add story'}
      accessibilityRole="button"
      hitSlop={6}
      onPress={() => {
        if (hasOwnStory) {
          router.push(`/story/${user.uid}` as any);
        } else {
          router.push('/story-create' as any);
        }
      }}
      style={styles.itemContainer}>
      <View style={styles.avatarWrapper}>
        {hasOwnStory ? (
          <LinearGradient
            colors={['#7052FF', '#A855F7', '#FF3E83']}
            end={{ x: 1, y: 1 }}
            start={{ x: 0, y: 0 }}
            style={styles.gradientRing}>
            <View style={[styles.avatarGap, { backgroundColor: colors.background }]}>
              <RocketAvatar
                color={getProfileColor(user.uid)}
                hasOrbit={false}
                initials={getProfileInitials(profile.displayName)}
                size={54}
                source={profile.photoUrl}
              />
            </View>
          </LinearGradient>
        ) : (
          <View style={[styles.createRing, { borderColor: colors.borderSubtle }]}>
            <View style={[styles.avatarGap, { backgroundColor: colors.background }]}>
              <RocketAvatar
                color={getProfileColor(user.uid)}
                hasOrbit={false}
                initials={getProfileInitials(profile.displayName)}
                size={54}
                source={profile.photoUrl}
              />
            </View>
            <View
              style={[
                styles.addBadge,
                {
                  backgroundColor: colors.primaryAccent,
                  borderColor: colors.background,
                },
              ]}>
              <Ionicons color="#FFFFFF" name="add" size={13} />
            </View>
          </View>
        )}
      </View>
      <RocketText
        color="secondary"
        numberOfLines={1}
        style={styles.nameLabel}
        variant="caption">
        Your story
      </RocketText>
    </RocketPressable>
  );

  const renderFriendStory = ({
    item,
  }: {
    item: {
      uid: string;
      storyState: 'unseen' | 'seen' | 'unknown';
      name: string;
      photoUrl?: string;
    };
  }) => {
    const isUnseen = item.storyState === 'unseen';

    return (
      <RocketPressable
        accessibilityHint={`View stories from ${item.name}`}
        accessibilityLabel={`${item.name}'s story${
          isUnseen
            ? ', unseen'
            : item.storyState === 'seen'
              ? ', viewed'
              : ', view status unavailable'
        }`}
        accessibilityRole="button"
        hitSlop={6}
        onPress={() => router.push(`/story/${item.uid}` as any)}
        style={styles.itemContainer}>
        {isUnseen ? (
          <LinearGradient
            colors={['#7052FF', '#A855F7', '#FF3E83']}
            end={{ x: 1, y: 1 }}
            start={{ x: 0, y: 0 }}
            style={styles.gradientRing}>
            <View style={[styles.avatarGap, { backgroundColor: colors.background }]}>
              <RocketAvatar
                color={getProfileColor(item.uid)}
                hasOrbit={false}
                initials={getProfileInitials(item.name)}
                size={54}
                source={item.photoUrl}
              />
            </View>
          </LinearGradient>
        ) : (
          <View
            style={[
              styles.seenRing,
              {
                borderColor:
                  item.storyState === 'seen' ? colors.border : colors.borderSubtle,
              },
            ]}>
            <View style={[styles.avatarGap, { backgroundColor: colors.background }]}>
              <RocketAvatar
                color={getProfileColor(item.uid)}
                hasOrbit={false}
                initials={getProfileInitials(item.name)}
                size={54}
                source={item.photoUrl}
              />
            </View>
          </View>
        )}
        <RocketText
          color={isUnseen ? 'primary' : 'secondary'}
          numberOfLines={1}
          style={styles.nameLabel}
          variant="caption">
          {item.name}
        </RocketText>
      </RocketPressable>
    );
  };

  return (
    <View style={styles.railContainer}>
      <FlatList
        contentContainerStyle={styles.listContent}
        data={friendStories.filter((s) => !mutedUids.has(s.uid))}
        horizontal
        keyExtractor={(item) => item.uid}
        ListHeaderComponent={renderYourStory}
        renderItem={renderFriendStory}
        showsHorizontalScrollIndicator={false}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  railContainer: {
    paddingVertical: SpacingScale.xs,
    marginBottom: SpacingScale.sm,
  },
  listContent: {
    paddingHorizontal: SpacingScale.lg,
    gap: SpacingScale.md,
  },
  itemContainer: {
    alignItems: 'center',
    width: 68,
    gap: SpacingScale.xs,
  },
  avatarWrapper: {
    position: 'relative',
    alignItems: 'center',
    justifyContent: 'center',
  },
  gradientRing: {
    width: 66,
    height: 66,
    borderRadius: 33,
    alignItems: 'center',
    justifyContent: 'center',
  },
  seenRing: {
    width: 66,
    height: 66,
    borderRadius: 33,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  createRing: {
    width: 66,
    height: 66,
    borderRadius: 33,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  avatarGap: {
    width: 60,
    height: 60,
    borderRadius: 30,
    alignItems: 'center',
    justifyContent: 'center',
  },
  addBadge: {
    position: 'absolute',
    bottom: 0,
    right: 0,
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 3,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.3,
    shadowRadius: 2,
  },
  nameLabel: {
    textAlign: 'center',
    fontSize: 11,
    letterSpacing: -0.1,
  },
});
