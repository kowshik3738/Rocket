import React, { useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';

import {
  Radius,
  RocketButton,
  RocketText,
  SpacingScale,
  useRocketTheme,
} from '@/design-system';
import {
  handleNotificationOnboardingAccept,
  handleNotificationOnboardingDecline,
} from '@/services/notification-service';

export interface NotificationPromptModalProps {
  visible: boolean;
  uid: string;
  onClose: () => void;
  onAccepted?: () => void;
}

export function NotificationPromptModal({
  visible,
  uid,
  onClose,
  onAccepted,
}: NotificationPromptModalProps) {
  const { colors } = useRocketTheme();
  const [submitting, setSubmitting] = useState(false);

  async function handleAccept() {
    if (!uid || submitting) return;
    setSubmitting(true);
    try {
      await handleNotificationOnboardingAccept(uid);
      if (onAccepted) onAccepted();
    } catch (err) {
      console.warn('[Rocket notifications] modal accept error:', err);
    } finally {
      setSubmitting(false);
      onClose();
    }
  }

  async function handleDecline() {
    if (submitting) return;
    try {
      await handleNotificationOnboardingDecline();
    } catch (err) {
      console.warn('[Rocket notifications] modal decline error:', err);
    } finally {
      onClose();
    }
  }

  return (
    <Modal
      animationType="fade"
      onRequestClose={handleDecline}
      transparent
      visible={visible}>
      <Pressable onPress={handleDecline} style={styles.backdrop}>
        <Pressable
          onPress={(e) => e.stopPropagation()}
          style={[
            styles.card,
            {
              backgroundColor: colors.surfaceSecondary,
              borderColor: colors.borderSubtle,
            },
          ]}>
          {/* Header Icon */}
          <View style={[styles.iconWrap, { backgroundColor: colors.primaryAccentSubtle }]}>
            <Text style={styles.icon}>🔔</Text>
          </View>

          {/* Title & Description */}
          <RocketText style={styles.title} variant="titleLarge">
            Never Miss a Moment
          </RocketText>
          <RocketText
            color="secondary"
            style={styles.subtitle}
            variant="bodySecondary">
            Enable notifications to stay connected with your friends and orbit in real time.
          </RocketText>

          {/* Value Props */}
          <View style={styles.featuresList}>
            <View style={styles.featureRow}>
              <View style={[styles.featureIconWrap, { backgroundColor: colors.surfaceTertiary }]}>
                <Text style={styles.featureIcon}>💬</Text>
              </View>
              <View style={styles.featureTextWrap}>
                <RocketText variant="bodyMedium">
                  Messages & Groups
                </RocketText>
                <RocketText color="muted" variant="caption">
                  Instant alerts for private conversations and group updates.
                </RocketText>
              </View>
            </View>

            <View style={styles.featureRow}>
              <View style={[styles.featureIconWrap, { backgroundColor: colors.surfaceTertiary }]}>
                <Text style={styles.featureIcon}>📞</Text>
              </View>
              <View style={styles.featureTextWrap}>
                <RocketText variant="bodyMedium">
                  Voice & Video Calls
                </RocketText>
                <RocketText color="muted" variant="caption">
                  Incoming call ringing so you can answer when friends call.
                </RocketText>
              </View>
            </View>

            <View style={styles.featureRow}>
              <View style={[styles.featureIconWrap, { backgroundColor: colors.surfaceTertiary }]}>
                <Text style={styles.featureIcon}>✨</Text>
              </View>
              <View style={styles.featureTextWrap}>
                <RocketText variant="bodyMedium">
                  Social Updates
                </RocketText>
                <RocketText color="muted" variant="caption">
                  Get notified for friend requests, accepted connections, and likes.
                </RocketText>
              </View>
            </View>
          </View>

          {/* Action Buttons */}
          <View style={styles.actions}>
            <RocketButton
              fullWidth
              label={submitting ? 'Enabling...' : 'Enable Notifications'}
              loading={submitting}
              onPress={() => void handleAccept()}
              size="md"
              variant="primary"
            />
            <Pressable
              disabled={submitting}
              onPress={() => void handleDecline()}
              style={styles.skipButton}>
              <RocketText color="muted" style={styles.skipText} variant="bodyMedium">
                Not now
              </RocketText>
            </Pressable>
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.72)',
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: SpacingScale.lg,
  },
  card: {
    width: '100%',
    maxWidth: 380,
    borderRadius: Radius.xl,
    padding: SpacingScale.xl,
    borderWidth: 1,
    alignItems: 'center',
  },
  iconWrap: {
    width: 64,
    height: 64,
    borderRadius: 32,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: SpacingScale.md,
  },
  icon: {
    fontSize: 28,
  },
  title: {
    textAlign: 'center',
    marginBottom: SpacingScale.xs,
  },
  subtitle: {
    textAlign: 'center',
    lineHeight: 20,
    marginBottom: SpacingScale.lg,
  },
  featuresList: {
    width: '100%',
    gap: SpacingScale.md,
    marginBottom: SpacingScale.xl,
  },
  featureRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SpacingScale.md,
  },
  featureIconWrap: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  featureIcon: {
    fontSize: 18,
  },
  featureTextWrap: {
    flex: 1,
    gap: 2,
  },
  actions: {
    width: '100%',
    gap: SpacingScale.sm,
    alignItems: 'center',
  },
  skipButton: {
    paddingVertical: SpacingScale.sm,
    paddingHorizontal: SpacingScale.md,
  },
  skipText: {
    fontWeight: '600',
  },
});
