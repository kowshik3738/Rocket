import React from 'react';
import { StyleProp, StyleSheet, View, ViewStyle } from 'react-native';
import { useRocketTheme } from '../hooks/useRocketTheme';
import { Radius } from '../tokens/radius';
import { SpacingScale } from '../tokens/spacing';
import { RocketAvatar } from './RocketAvatar';
import { RocketPressable } from './RocketPressable';
import { RocketText } from './RocketText';

export interface ProfileStatItem {
  label: string;
  value: number | string;
  onPress?: () => void;
  accessibilityLabel?: string;
}

export interface RocketProfileHeroProps {
  avatar: {
    initials: string;
    color: string;
    source?: string;
  };
  displayName: string;
  username: string;
  bio?: string | null;
  stats?: ProfileStatItem[];
  actions?: React.ReactNode;
  style?: StyleProp<ViewStyle>;
}

export function RocketProfileHero({
  avatar,
  displayName,
  username,
  bio,
  stats,
  actions,
  style,
}: RocketProfileHeroProps) {
  const { colors: _colors } = useRocketTheme();

  return (
    <View style={[styles.heroContainer, style]}>
      {/* Top Row: Avatar on Left + Horizontal Stats on Right */}
      <View style={styles.topRow}>
        <View style={styles.avatarWrap}>
          <RocketAvatar
            hasOrbit={false}
            size={76}
            source={avatar.source}
            user={{
              initials: avatar.initials,
              color: avatar.color,
            }}
            accessibilityLabel={`${displayName} profile picture`}
          />
        </View>

        {/* Stats Section */}
        {stats && stats.length > 0 ? (
          <View style={styles.statsContainer}>
            {stats.map((stat, index) => {
              const content = (
                <View style={styles.statContent}>
                  <RocketText style={styles.statNumber} variant="sectionTitle">
                    {stat.value}
                  </RocketText>
                  <RocketText
                    color="secondary"
                    style={styles.statLabel}
                    variant="caption">
                    {stat.label}
                  </RocketText>
                </View>
              );

              if (stat.onPress) {
                return (
                  <RocketPressable
                    accessibilityHint={`View ${stat.label}`}
                    accessibilityLabel={
                      stat.accessibilityLabel || `${stat.value} ${stat.label}`
                    }
                    accessibilityRole="button"
                    hitSlop={8}
                    key={`${stat.label}-${index}`}
                    onPress={stat.onPress}
                    style={styles.statButton}>
                    {content}
                  </RocketPressable>
                );
              }

              return (
                <View key={`${stat.label}-${index}`} style={styles.statItem}>
                  {content}
                </View>
              );
            })}
          </View>
        ) : null}
      </View>

      {/* Identity & Bio Block */}
      <View style={styles.identityBlock}>
        <RocketText
          numberOfLines={1}
          style={styles.displayName}
          variant="bodyMedium">
          {displayName}
        </RocketText>

        <RocketText
          color="secondary"
          numberOfLines={1}
          style={styles.username}
          variant="caption">
          @{username}
        </RocketText>

        {bio ? (
          <RocketText
            color="primary"
            style={styles.bio}
            variant="body">
            {bio}
          </RocketText>
        ) : null}
      </View>

      {/* Actions Row */}
      {actions ? <View style={styles.actionsSlot}>{actions}</View> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  heroContainer: {
    paddingHorizontal: SpacingScale.lg,
    paddingTop: SpacingScale.xs,
    paddingBottom: SpacingScale.md,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: SpacingScale.sm,
  },
  avatarWrap: {
    marginRight: SpacingScale.xl,
  },
  statsContainer: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
  },
  statItem: {
    alignItems: 'center',
    minWidth: 56,
  },
  statButton: {
    alignItems: 'center',
    minWidth: 56,
    borderRadius: Radius.md,
    paddingVertical: 4,
    paddingHorizontal: 6,
  },
  statContent: {
    alignItems: 'center',
  },
  statNumber: {
    fontSize: 18,
    lineHeight: 22,
    fontWeight: '800',
    textAlign: 'center',
  },
  statLabel: {
    marginTop: 2,
    textAlign: 'center',
    fontSize: 12,
  },
  identityBlock: {
    marginTop: 2,
    gap: 1,
  },
  displayName: {
    fontSize: 15,
    fontWeight: '700',
    letterSpacing: -0.2,
  },
  username: {
    fontSize: 13,
    letterSpacing: 0,
  },
  bio: {
    marginTop: 4,
    fontSize: 14,
    lineHeight: 20,
    letterSpacing: -0.1,
  },
  actionsSlot: {
    width: '100%',
    marginTop: SpacingScale.md,
  },
});
