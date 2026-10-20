import React from 'react';
import { StyleProp, StyleSheet, View, ViewStyle } from 'react-native';
import { ImageSource } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';

import { useRocketTheme } from '../hooks/useRocketTheme';
import { Radius } from '../tokens/radius';
import { SpacingScale } from '../tokens/spacing';
import { RocketAvatar, RocketAvatarStatus } from './RocketAvatar';
import { RocketBadge } from './RocketBadge';
import { RocketPressable } from './RocketPressable';
import { RocketText } from './RocketText';

export type DeliveryStatus = 'sending' | 'sent' | 'delivered' | 'seen';

export interface RocketChatRowProps {
  id: string;
  title: string;
  subtitle?: string;
  preview?: string;
  time?: string;
  avatarUser?: { initials: string; color: string };
  avatarSource?: string | ImageSource;
  avatarColor?: string;
  isGroup?: boolean;
  onPress: () => void;
  onLongPress?: () => void;

  status?: RocketAvatarStatus;
  unreadCount?: number;
  isTyping?: boolean;
  typingText?: string;
  isPinned?: boolean;
  isMuted?: boolean;
  deliveryStatus?: DeliveryStatus;
  showSeparator?: boolean;

  style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
  accessibilityHint?: string;
}

/**
 * Premium Rocket Orbit Chat Row
 *
 * Instagram-inspired dark direct message row with clean typography,
 * high-contrast accents, vector icons, and snappy native press feedback.
 */
export function RocketChatRow({
  id: _id,
  title,
  subtitle,
  preview,
  time,
  avatarUser,
  avatarSource,
  avatarColor,
  isGroup = false,
  onPress,
  onLongPress,
  status,
  unreadCount,
  isTyping = false,
  typingText = 'typing...',
  isPinned = false,
  isMuted = false,
  deliveryStatus,
  showSeparator = true,
  style,
  accessibilityLabel,
  accessibilityHint,
}: RocketChatRowProps) {
  const { colors } = useRocketTheme();

  const resolvedAccessibilityLabel =
    accessibilityLabel ||
    `${title}${subtitle ? `, ${subtitle}` : ''}${preview ? `, ${preview}` : ''}${
      time ? `, ${time}` : ''
    }`;

  return (
    <View style={styles.container}>
      <RocketPressable
        accessibilityHint={
          accessibilityHint ||
          (isGroup ? 'Open group conversation' : 'Open direct conversation')
        }
        accessibilityLabel={resolvedAccessibilityLabel}
        accessibilityRole="button"
        contentContainerStyle={styles.pressableContent}
        onLongPress={onLongPress}
        onPress={onPress}
        pressScale={0.985}
        pressedStyle={{ backgroundColor: colors.surfaceSecondary }}
        style={[styles.row, style]}>
        {/* Avatar with optional group badge */}
        <View style={styles.avatarWrap}>
          <RocketAvatar
            color={avatarColor}
            hasOrbit={false}
            size={50}
            source={avatarSource}
            status={status}
            user={avatarUser}
          />
          {isGroup ? (
            <View
              style={[
                styles.groupIndicatorBadge,
                {
                  backgroundColor: colors.surfaceSecondary,
                  borderColor: colors.background,
                },
              ]}>
              <Ionicons color={colors.secondaryAccent} name="people" size={11} />
            </View>
          ) : null}
        </View>

        {/* Info Column */}
        <View style={styles.infoCol}>
          {/* Top Line: Title + Subtitle + Pinned/Muted + Timestamp */}
          <View style={styles.topLine}>
            <View style={styles.titleWrap}>
              <RocketText
                color="primary"
                numberOfLines={1}
                style={styles.titleText}
                variant="bodyMedium">
                {title}
              </RocketText>

              {subtitle ? (
                <RocketText
                  color="muted"
                  numberOfLines={1}
                  style={styles.subtitleText}
                  variant="caption">
                  {subtitle}
                </RocketText>
              ) : null}

              {isPinned ? (
                <Ionicons
                  color={colors.primaryAccent}
                  name="pin"
                  size={12}
                  style={styles.statusIcon}
                />
              ) : null}

              {isMuted ? (
                <Ionicons
                  color={colors.mutedText}
                  name="volume-mute"
                  size={13}
                  style={styles.statusIcon}
                />
              ) : null}
            </View>

            {time ? (
              <RocketText
                color={unreadCount && unreadCount > 0 ? 'accent' : 'muted'}
                style={[
                  styles.timeText,
                  unreadCount != null && unreadCount > 0 && styles.timeTextUnread,
                ]}
                variant="caption">
                {time}
              </RocketText>
            ) : null}
          </View>

          {/* Bottom Line: Preview / Typing + Delivery + Unread Badge */}
          <View style={styles.bottomLine}>
            <View style={styles.previewWrap}>
              {deliveryStatus ? (
                <Ionicons
                  color={
                    deliveryStatus === 'seen'
                      ? colors.secondaryAccent
                      : colors.mutedText
                  }
                  name={
                    deliveryStatus === 'seen' || deliveryStatus === 'delivered'
                      ? 'checkmark-done'
                      : 'checkmark'
                  }
                  size={13}
                  style={styles.deliveryIcon}
                />
              ) : null}

              {isTyping ? (
                <RocketText
                  color="accent"
                  numberOfLines={1}
                  style={styles.typingText}
                  variant="bodySecondary">
                  {typingText}
                </RocketText>
              ) : (
                <RocketText
                  color={unreadCount && unreadCount > 0 ? 'primary' : 'secondary'}
                  numberOfLines={1}
                  style={[
                    styles.previewText,
                    unreadCount != null && unreadCount > 0 ? styles.unreadPreviewText : null,
                  ]}
                  variant="bodySecondary">
                  {preview}
                </RocketText>
              )}
            </View>

            {unreadCount && unreadCount > 0 ? (
              <RocketBadge
                label={unreadCount > 99 ? '99+' : unreadCount}
                size="sm"
                variant="primary"
              />
            ) : null}
          </View>
        </View>
      </RocketPressable>

      {/* Subtle Inset Separator */}
      {showSeparator ? (
        <View
          style={[styles.separator, { backgroundColor: colors.borderSubtle }]}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    width: '100%',
    position: 'relative',
  },
  row: {
    width: '100%',
    minHeight: 74,
    paddingHorizontal: SpacingScale.lg,
    paddingVertical: 12,
    justifyContent: 'center',
  },
  pressableContent: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-start',
  },
  avatarWrap: {
    position: 'relative',
    width: 50,
    height: 50,
    marginRight: 14,
    justifyContent: 'center',
    alignItems: 'center',
  },
  groupIndicatorBadge: {
    position: 'absolute',
    bottom: -2,
    right: -4,
    borderRadius: Radius.full,
    borderWidth: 1.5,
    paddingHorizontal: 4,
    paddingVertical: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  infoCol: {
    flex: 1,
    justifyContent: 'center',
  },
  topLine: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 4,
  },
  titleWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    marginRight: SpacingScale.sm,
    gap: 6,
  },
  titleText: {
    fontWeight: '700',
    fontSize: 15,
    letterSpacing: -0.2,
  },
  subtitleText: {
    fontSize: 12,
    letterSpacing: 0,
  },
  statusIcon: {
    marginLeft: 1,
  },
  timeText: {
    fontSize: 11,
    letterSpacing: 0.1,
  },
  timeTextUnread: {
    fontWeight: '700',
  },
  bottomLine: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  previewWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    marginRight: SpacingScale.sm,
    gap: 5,
  },
  deliveryIcon: {
    marginRight: 1,
  },
  previewText: {
    fontSize: 13,
    lineHeight: 18,
  },
  unreadPreviewText: {
    fontWeight: '600',
  },
  typingText: {
    fontSize: 13,
    lineHeight: 18,
    fontStyle: 'italic',
  },
  separator: {
    position: 'absolute',
    bottom: 0,
    left: 80,
    right: SpacingScale.lg,
    height: StyleSheet.hairlineWidth,
  },
});
