import { router } from 'expo-router';
import React, { useEffect, useState } from 'react';
import {
  FlatList,
  Keyboard,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import { useAuth } from '@/providers/auth-provider';
import {
  getSearchUsers,
  SearchUser,
  sendFriendRequest,
} from '@/services/social-service';
import { getProfileColor, getProfileInitials } from '@/services/user-service';
import {
  RocketAvatar,
  RocketButton,
  RocketLoadingIndicator,
  RocketPressable,
  RocketScreen,
  RocketText,
  useRocketTheme,
} from '@/design-system';
import { Radius } from '@/design-system/tokens/radius';
import { SpacingScale } from '@/design-system/tokens/spacing';

export default function SearchScreen() {
  const { user } = useAuth();
  const { colors } = useRocketTheme();

  const [term, setTerm] = useState('');
  const [results, setResults] = useState<SearchUser[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [actionId, setActionId] = useState('');
  const [isFocused, setIsFocused] = useState(false);

  useEffect(() => {
    if (!user || !term.trim()) return;

    let active = true;

    const timer = setTimeout(() => {
      setLoading(true);
      void getSearchUsers(term, user.uid)
        .then((nextResults) => {
          if (active) setResults(nextResults);
        })
        .catch(() => {
          if (active) {
            setError(
              'We could not search Rocket right now. Check your connection and try again.'
            );
          }
        })
        .finally(() => {
          if (active) setLoading(false);
        });
    }, 250);

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [term, user]);

  async function handleSendRequest(target: SearchUser) {
    if (!user || target.relationship !== 'add') return;
    setActionId(target.uid);
    setError('');

    try {
      await sendFriendRequest(user.uid, target.uid);
      setResults((current) =>
        current.map((result) =>
          result.uid === target.uid ? { ...result, relationship: 'sent' } : result
        )
      );
    } catch (requestError) {
      setError(
        requestError instanceof Error
          ? requestError.message
          : 'Could not send friend request.'
      );
    } finally {
      setActionId('');
    }
  }

  function handleNavigateToProfile(targetUid: string) {
    Keyboard.dismiss();
    router.push({
      pathname: '/user/[uid]',
      params: { uid: targetUid },
    });
  }

  const renderRelationshipButton = (target: SearchUser) => {
    switch (target.relationship) {
      case 'friends':
        return (
          <View
            style={[
              styles.statusPill,
              {
                backgroundColor: 'rgba(16, 185, 129, 0.12)',
                borderColor: 'rgba(16, 185, 129, 0.28)',
              },
            ]}>
            <Ionicons color={colors.success} name="checkmark-circle" size={13} />
            <Text style={[styles.statusPillText, { color: colors.success }]}>
              Friends
            </Text>
          </View>
        );

      case 'sent':
        return (
          <View
            style={[
              styles.statusPill,
              {
                backgroundColor: colors.surfaceSecondary,
                borderColor: colors.borderSubtle,
              },
            ]}>
            <Ionicons color={colors.secondaryText} name="time-outline" size={13} />
            <Text style={[styles.statusPillText, { color: colors.secondaryText }]}>
              Requested
            </Text>
          </View>
        );

      case 'incoming':
        return (
          <Pressable
            accessibilityHint="Respond to incoming friend request"
            accessibilityLabel="Respond to request"
            accessibilityRole="button"
            hitSlop={6}
            onPress={() => router.push('/friends')}
            style={[
              styles.actionPill,
              {
                backgroundColor: colors.primaryAccentSubtle,
                borderColor: colors.primaryAccent,
              },
            ]}>
            <Text style={[styles.actionPillText, { color: colors.primaryAccent }]}>
              Respond
            </Text>
          </Pressable>
        );

      case 'blocked':
        return (
          <View
            style={[
              styles.statusPill,
              {
                backgroundColor: colors.surfaceSecondary,
                borderColor: colors.borderSubtle,
              },
            ]}>
            <Text style={[styles.statusPillText, { color: colors.mutedText }]}>
              Blocked
            </Text>
          </View>
        );

      case 'add':
      default:
        const isBusy = actionId === target.uid;
        return (
          <Pressable
            accessibilityHint="Send friend request"
            accessibilityLabel={`Add ${target.displayName} as friend`}
            accessibilityRole="button"
            disabled={isBusy}
            hitSlop={6}
            onPress={() => void handleSendRequest(target)}
            style={[
              styles.actionPill,
              styles.addPill,
              {
                backgroundColor: colors.primaryAccent,
                borderColor: colors.primaryAccent,
                opacity: isBusy ? 0.7 : 1,
              },
            ]}>
            {isBusy ? (
              <RocketLoadingIndicator size="small" />
            ) : (
              <>
                <Ionicons color="#FFFFFF" name="person-add" size={12} />
                <Text style={styles.addPillText}>Add</Text>
              </>
            )}
          </Pressable>
        );
    }
  };

  return (
    <RocketScreen
      contentContainerStyle={styles.screenContent}
      edges={['top']}
      scroll={false}>
      {/* Top Header */}
      <View style={styles.header}>
        <View style={styles.titleRow}>
          <RocketText style={styles.title} variant="screenTitle">
            Find Friends
          </RocketText>
          <Pressable
            accessibilityHint="View your friends and pending requests"
            accessibilityLabel="Friends and requests"
            accessibilityRole="button"
            hitSlop={8}
            onPress={() => router.push('/friends')}
            style={[
              styles.friendsShortcut,
              { backgroundColor: colors.surfaceSecondary },
            ]}>
            <Ionicons color={colors.primaryText} name="people-outline" size={19} />
          </Pressable>
        </View>

        <RocketText color="secondary" style={styles.subtitle} variant="bodySecondary">
          Search Rocket by username to connect and expand your orbit.
        </RocketText>

        {/* Rounded Instagram-Style Search Bar */}
        <View
          style={[
            styles.searchBar,
            {
              backgroundColor: colors.surfaceSecondary,
              borderColor: isFocused ? colors.primaryAccent : colors.borderSubtle,
            },
          ]}>
          <Ionicons
            color={isFocused ? colors.primaryAccent : colors.secondaryText}
            name="search"
            size={18}
            style={styles.searchIcon}
          />
          <TextInput
            autoCapitalize="none"
            autoCorrect={false}
            onBlur={() => setIsFocused(false)}
            onChangeText={(value) => {
              setTerm(value);
              if (!value.trim()) {
                setResults([]);
                setLoading(false);
                setError('');
              }
            }}
            onFocus={() => setIsFocused(true)}
            placeholder="Search by username..."
            placeholderTextColor={colors.mutedText}
            returnKeyType="search"
            selectionColor={colors.primaryAccent}
            style={[styles.searchInput, { color: colors.primaryText }]}
            value={term}
          />
          {term.length > 0 ? (
            <Pressable
              accessibilityHint="Clear search term"
              accessibilityLabel="Clear search"
              accessibilityRole="button"
              hitSlop={8}
              onPress={() => setTerm('')}
              style={styles.clearButton}>
              <Ionicons color={colors.secondaryText} name="close-circle" size={18} />
            </Pressable>
          ) : null}
        </View>
      </View>

      {/* Error Notice */}
      {error ? (
        <View
          style={[
            styles.errorBanner,
            {
              backgroundColor: colors.errorSubtle,
              borderColor: colors.error,
            },
          ]}>
          <Ionicons color={colors.error} name="alert-circle" size={16} />
          <RocketText color="error" style={styles.errorText} variant="caption">
            {error}
          </RocketText>
        </View>
      ) : null}

      {/* Main Results / State Area */}
      {loading ? (
        <View style={styles.centerContainer}>
          <RocketLoadingIndicator size="normal" />
          <RocketText color="secondary" style={styles.loadingText} variant="caption">
            Searching Rocket...
          </RocketText>
        </View>
      ) : !term.trim() ? (
        /* Clean Informative Empty State (No query yet) */
        <View style={styles.emptyPromptContainer}>
          <View
            style={[
              styles.heroIconCircle,
              { backgroundColor: colors.primaryAccentSubtle },
            ]}>
            <Ionicons color={colors.primaryAccent} name="people" size={32} />
          </View>
          <RocketText style={styles.heroTitle} variant="sectionTitle">
            Connect on Rocket
          </RocketText>
          <RocketText
            color="secondary"
            style={styles.heroSubtitle}
            variant="bodySecondary">
            Search for friends by username to view their profiles, send friend requests, and grow your orbit.
          </RocketText>

          {/* Quick Guidance Card */}
          <View
            style={[
              styles.guidanceCard,
              {
                backgroundColor: colors.surface,
                borderColor: colors.borderSubtle,
              },
            ]}>
            <View style={styles.guidanceRow}>
              <View
                style={[
                  styles.guidanceIconBox,
                  { backgroundColor: colors.surfaceSecondary },
                ]}>
                <Ionicons color={colors.primaryAccent} name="at" size={16} />
              </View>
              <View style={styles.guidanceTextWrap}>
                <RocketText color="primary" variant="bodyMedium">
                  Exact or partial handle
                </RocketText>
                <RocketText color="muted" variant="caption">
                  Type any part of a username to see matching users.
                </RocketText>
              </View>
            </View>

            <View
              style={[
                styles.guidanceDivider,
                { backgroundColor: colors.borderSubtle },
              ]}
            />

            <View style={styles.guidanceRow}>
              <View
                style={[
                  styles.guidanceIconBox,
                  { backgroundColor: colors.surfaceSecondary },
                ]}>
                <Ionicons
                  color={colors.secondaryAccent}
                  name="shield-checkmark"
                  size={16}
                />
              </View>
              <View style={styles.guidanceTextWrap}>
                <RocketText color="primary" variant="bodyMedium">
                  Private & secure
                </RocketText>
                <RocketText color="muted" variant="caption">
                  Friend requests are confirmed before stories and private updates are visible.
                </RocketText>
              </View>
            </View>
          </View>
        </View>
      ) : results.length === 0 ? (
        /* Empty State (Query returned no results) */
        <View style={styles.emptyPromptContainer}>
          <View
            style={[
              styles.heroIconCircle,
              { backgroundColor: colors.surfaceSecondary },
            ]}>
            <Ionicons color={colors.mutedText} name="search-outline" size={30} />
          </View>
          <RocketText style={styles.heroTitle} variant="sectionTitle">
            No people found
          </RocketText>
          <RocketText
            color="secondary"
            style={styles.heroSubtitle}
            variant="bodySecondary">
            We couldn&apos;t find anyone matching &quot;@{term.trim()}&quot;. Make sure the username is spelled correctly.
          </RocketText>
          <RocketButton
            label="Clear search"
            onPress={() => setTerm('')}
            size="sm"
            style={styles.clearCta}
            variant="outline"
          />
        </View>
      ) : (
        /* Search Results List */
        <FlatList
          contentContainerStyle={styles.listContent}
          data={results}
          keyExtractor={(item) => item.uid}
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          ListHeaderComponent={
            <View style={styles.resultsHeader}>
              <RocketText color="primary" variant="sectionTitle">
                Results
              </RocketText>
              <View
                style={[
                  styles.countBadge,
                  { backgroundColor: colors.surfaceSecondary },
                ]}>
                <RocketText color="secondary" style={styles.countText} variant="caption">
                  {results.length} {results.length === 1 ? 'user' : 'users'}
                </RocketText>
              </View>
            </View>
          }
          renderItem={({ item }) => (
            <RocketPressable
              accessibilityHint={`View @${item.username}'s profile`}
              accessibilityLabel={`${item.displayName}, @${item.username}`}
              accessibilityRole="button"
              onPress={() => handleNavigateToProfile(item.uid)}
              pressScale={0.985}
              style={[
                styles.userCard,
                {
                  backgroundColor: colors.surface,
                  borderColor: colors.borderSubtle,
                },
              ]}>
              {/* Avatar */}
              <RocketAvatar
                color={getProfileColor(item.uid)}
                hasOrbit={false}
                initials={getProfileInitials(item.displayName)}
                size={46}
                source={item.photoUrl}
              />

              {/* User Details */}
              <View style={styles.userInfo}>
                <RocketText
                  color="primary"
                  numberOfLines={1}
                  style={styles.userName}
                  variant="bodyMedium">
                  {item.displayName}
                </RocketText>
                <RocketText
                  color="secondary"
                  numberOfLines={1}
                  style={styles.userHandle}
                  variant="caption">
                  @{item.username}
                </RocketText>
                {item.bio ? (
                  <RocketText
                    color="muted"
                    numberOfLines={1}
                    style={styles.userBio}
                    variant="caption">
                    {item.bio}
                  </RocketText>
                ) : null}
              </View>

              {/* Relationship Action Button */}
              <View style={styles.actionWrap}>{renderRelationshipButton(item)}</View>
            </RocketPressable>
          )}
          showsVerticalScrollIndicator={false}
        />
      )}
    </RocketScreen>
  );
}

const styles = StyleSheet.create({
  screenContent: {
    paddingHorizontal: 0,
    flex: 1,
  },
  header: {
    paddingHorizontal: SpacingScale.lg,
    paddingTop: SpacingScale.xs,
    paddingBottom: SpacingScale.sm,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 2,
  },
  title: {
    fontSize: 26,
    letterSpacing: -0.6,
  },
  friendsShortcut: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
  },
  subtitle: {
    marginTop: 2,
    marginBottom: SpacingScale.md,
  },
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 48,
    borderRadius: Radius.full,
    borderWidth: 1,
    paddingHorizontal: 14,
    gap: 8,
  },
  searchIcon: {
    marginLeft: 2,
  },
  searchInput: {
    flex: 1,
    height: '100%',
    fontSize: 15,
    paddingVertical: 0,
  },
  clearButton: {
    padding: 4,
  },
  errorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginHorizontal: SpacingScale.lg,
    marginBottom: SpacingScale.sm,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: Radius.md,
    borderWidth: 1,
  },
  errorText: {
    flex: 1,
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
  emptyPromptContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: SpacingScale.xl,
    paddingBottom: 40,
  },
  heroIconCircle: {
    width: 64,
    height: 64,
    borderRadius: 32,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: SpacingScale.md,
  },
  heroTitle: {
    textAlign: 'center',
    letterSpacing: -0.3,
  },
  heroSubtitle: {
    textAlign: 'center',
    marginTop: 6,
    lineHeight: 20,
    maxWidth: 290,
  },
  guidanceCard: {
    width: '100%',
    borderRadius: Radius.lg,
    borderWidth: 1,
    padding: SpacingScale.md,
    marginTop: SpacingScale.xl,
    gap: 12,
  },
  guidanceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  guidanceIconBox: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
  guidanceTextWrap: {
    flex: 1,
    gap: 1,
  },
  guidanceDivider: {
    height: StyleSheet.hairlineWidth,
    width: '100%',
  },
  clearCta: {
    marginTop: SpacingScale.lg,
    minWidth: 120,
  },
  listContent: {
    paddingHorizontal: SpacingScale.lg,
    paddingBottom: 110,
  },
  resultsHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: SpacingScale.xs,
    marginBottom: SpacingScale.md,
    paddingHorizontal: 2,
  },
  countBadge: {
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: Radius.full,
  },
  countText: {
    fontSize: 11,
    fontWeight: '600',
  },
  userCard: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: Radius.lg,
    borderWidth: 1,
    paddingVertical: 12,
    paddingHorizontal: 14,
    marginBottom: 10,
    gap: 12,
  },
  userInfo: {
    flex: 1,
    justifyContent: 'center',
    gap: 1,
  },
  userName: {
    fontWeight: '700',
    letterSpacing: -0.2,
  },
  userHandle: {
    letterSpacing: 0,
  },
  userBio: {
    marginTop: 2,
    fontSize: 12,
  },
  actionWrap: {
    justifyContent: 'center',
    alignItems: 'flex-end',
  },
  actionPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: Radius.full,
    borderWidth: 1,
    minHeight: 32,
    justifyContent: 'center',
  },
  addPill: {
    paddingHorizontal: 15,
  },
  addPillText: {
    color: '#FFFFFF',
    fontWeight: '700',
    fontSize: 13,
  },
  actionPillText: {
    fontWeight: '700',
    fontSize: 12,
  },
  statusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: Radius.full,
    borderWidth: 1,
    minHeight: 32,
  },
  statusPillText: {
    fontSize: 12,
    fontWeight: '600',
  },
});
