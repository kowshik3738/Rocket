import React from 'react';
import { Modal, Pressable, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import { Radius, RocketPressable, RocketText, SpacingScale, useRocketTheme } from '@/design-system';

export interface RocketChatActionSheetProps {
  visible: boolean;
  onClose: () => void;
  chatTitle: string;
  isPinned: boolean;
  isArchived: boolean;
  isMuted: boolean;
  onTogglePin: () => void;
  onToggleArchive: () => void;
  onToggleMute: () => void;
  onDeleteChat: () => void;
}

export function RocketChatActionSheet({
  visible,
  onClose,
  chatTitle,
  isPinned,
  isArchived,
  isMuted,
  onTogglePin,
  onToggleArchive,
  onToggleMute,
  onDeleteChat,
}: RocketChatActionSheetProps) {
  const { colors } = useRocketTheme();

  return (
    <Modal
      animationType="fade"
      onRequestClose={onClose}
      transparent
      visible={visible}>
      <Pressable onPress={onClose} style={styles.backdrop}>
        <Pressable
          onPress={(e) => e.stopPropagation()}
          style={[
            styles.card,
            {
              backgroundColor: colors.surfaceSecondary,
              borderColor: colors.borderSubtle,
            },
          ]}>
          {/* Header with target chat title */}
          <View style={[styles.header, { borderBottomColor: colors.borderSubtle }]}>
            <RocketText
              color="muted"
              numberOfLines={1}
              style={styles.headerTitle}
              variant="caption">
              {chatTitle}
            </RocketText>
          </View>

          {/* Action List */}
          <View style={styles.actionsCol}>
            {/* Pin / Unpin */}
            <RocketPressable
              accessibilityLabel={isPinned ? 'Unpin chat' : 'Pin chat'}
              accessibilityRole="button"
              onPress={() => {
                onClose();
                onTogglePin();
              }}
              pressedStyle={{ backgroundColor: colors.surface }}
              style={styles.actionRow}>
              <View
                style={[
                  styles.iconWrap,
                  { backgroundColor: colors.surface, borderColor: colors.borderSubtle },
                ]}>
                <Ionicons
                  color={colors.primaryAccent}
                  name={isPinned ? 'pin' : 'pin-outline'}
                  size={17}
                />
              </View>
              <View style={styles.actionTextWrap}>
                <RocketText color="primary" variant="bodyMedium">
                  {isPinned ? 'Unpin chat' : 'Pin chat'}
                </RocketText>
                <RocketText color="muted" variant="caption">
                  {isPinned
                    ? 'Return to normal chronological list'
                    : 'Keep this chat at the top of your inbox'}
                </RocketText>
              </View>
            </RocketPressable>

            {/* Mute / Unmute */}
            <RocketPressable
              accessibilityLabel={isMuted ? 'Unmute chat' : 'Mute chat'}
              accessibilityRole="button"
              onPress={() => {
                onClose();
                onToggleMute();
              }}
              pressedStyle={{ backgroundColor: colors.surface }}
              style={styles.actionRow}>
              <View
                style={[
                  styles.iconWrap,
                  { backgroundColor: colors.surface, borderColor: colors.borderSubtle },
                ]}>
                <Ionicons
                  color={isMuted ? colors.warning : colors.mutedText}
                  name={isMuted ? 'notifications-outline' : 'notifications-off-outline'}
                  size={17}
                />
              </View>
              <View style={styles.actionTextWrap}>
                <RocketText color="primary" variant="bodyMedium">
                  {isMuted ? 'Unmute chat' : 'Mute chat'}
                </RocketText>
                <RocketText color="muted" variant="caption">
                  {isMuted
                    ? 'Restore sound and banner notifications'
                    : 'Silence alerts from this conversation'}
                </RocketText>
              </View>
            </RocketPressable>

            {/* Archive / Unarchive */}
            <RocketPressable
              accessibilityLabel={isArchived ? 'Unarchive chat' : 'Archive chat'}
              accessibilityRole="button"
              onPress={() => {
                onClose();
                onToggleArchive();
              }}
              pressedStyle={{ backgroundColor: colors.surface }}
              style={styles.actionRow}>
              <View
                style={[
                  styles.iconWrap,
                  { backgroundColor: colors.surface, borderColor: colors.borderSubtle },
                ]}>
                <Ionicons
                  color={colors.secondaryAccent}
                  name={isArchived ? 'file-tray-full-outline' : 'archive-outline'}
                  size={17}
                />
              </View>
              <View style={styles.actionTextWrap}>
                <RocketText color="primary" variant="bodyMedium">
                  {isArchived ? 'Unarchive chat' : 'Archive chat'}
                </RocketText>
                <RocketText color="muted" variant="caption">
                  {isArchived
                    ? 'Move back to your active messages'
                    : 'Hide from inbox without deleting messages'}
                </RocketText>
              </View>
            </RocketPressable>

            {/* Delete chat */}
            <RocketPressable
              accessibilityLabel="Delete chat"
              accessibilityRole="button"
              onPress={() => {
                onClose();
                onDeleteChat();
              }}
              pressedStyle={{ backgroundColor: colors.surface }}
              style={[styles.actionRow, styles.deleteActionRow]}>
              <View
                style={[
                  styles.iconWrap,
                  { backgroundColor: colors.surface, borderColor: colors.borderSubtle },
                ]}>
                <Ionicons color={colors.emergency} name="trash-outline" size={17} />
              </View>
              <View style={styles.actionTextWrap}>
                <RocketText color="emergency" variant="bodyMedium">
                  Delete chat
                </RocketText>
                <RocketText color="muted" variant="caption">
                  Remove this chat from your view. Other people&apos;s messages stay intact.
                </RocketText>
              </View>
            </RocketPressable>
          </View>

          {/* Cancel button */}
          <RocketPressable
            accessibilityLabel="Close action sheet"
            accessibilityRole="button"
            onPress={onClose}
            pressedStyle={{ backgroundColor: colors.surface }}
            style={[styles.cancelButton, { borderTopColor: colors.borderSubtle }]}>
            <RocketText color="secondary" variant="buttonSmall">
              Cancel
            </RocketText>
          </RocketPressable>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.65)',
    justifyContent: 'flex-end',
    padding: SpacingScale.sm,
  },
  card: {
    borderRadius: Radius.xxl,
    borderWidth: 1,
    overflow: 'hidden',
    marginBottom: SpacingScale.sm,
  },
  header: {
    paddingVertical: SpacingScale.md,
    paddingHorizontal: SpacingScale.lg,
    borderBottomWidth: 1,
    alignItems: 'center',
  },
  headerTitle: {
    fontWeight: '600',
    letterSpacing: 0.2,
  },
  actionsCol: {
    paddingVertical: SpacingScale.xs,
  },
  actionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: SpacingScale.lg,
    paddingVertical: SpacingScale.md,
    gap: SpacingScale.md,
  },
  deleteActionRow: {
    marginTop: 2,
  },
  iconWrap: {
    width: 38,
    height: 38,
    borderRadius: Radius.md,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionTextWrap: {
    flex: 1,
    gap: 2,
  },
  cancelButton: {
    paddingVertical: SpacingScale.md + 2,
    alignItems: 'center',
    justifyContent: 'center',
    borderTopWidth: 1,
  },
});
