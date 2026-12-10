import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Brand, Field, PrimaryButton, Screen, colors } from '@/components/rocket-ui';
import { useAuth } from '@/providers/auth-provider';
import {
  handleNotificationOnboardingAccept,
  handleNotificationOnboardingDecline,
} from '@/services/notification-service';
import { validateUsername } from '@/services/user-service';

export default function CompleteAccountScreen() {
  const { completeAccount, completeGoogleAccount, signOut, user } = useAuth();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [step, setStep] = useState<'form' | 'notifications'>('form');

  const isGoogleUser = user?.providerData?.some(
    (provider) => provider.providerId === 'google.com'
  ) ?? false;

  async function handleCreateAccount() {
    setError('');
    const usernameError = validateUsername(username);
    if (usernameError) {
      setError(usernameError);
      return;
    }

    if (isGoogleUser && password) {
      if (password.length < 8) {
        setError('Choose a password with at least 8 characters.');
        return;
      }
      if (password !== confirmPassword) {
        setError('Passwords do not match.');
        return;
      }
    }

    setSubmitting(true);
    try {
      const completeFn = completeAccount || completeGoogleAccount;
      await completeFn(username, isGoogleUser && password ? password : undefined);
      setPassword('');
      setConfirmPassword('');
      // Transition to notification permission onboarding before entering the app
      setStep('notifications');
    } catch (setupError) {
      const message =
        setupError instanceof Error
          ? setupError.message
          : 'Unable to complete your account. Please try again.';
      setError(message);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleEnableNotifications() {
    if (!user) {
      router.replace('/(tabs)');
      return;
    }
    setSubmitting(true);
    try {
      await handleNotificationOnboardingAccept(user.uid);
    } catch (notifError) {
      console.warn('[Rocket notifications] onboarding error:', notifError);
    } finally {
      setSubmitting(false);
      router.replace('/(tabs)');
    }
  }

  async function handleSkipNotifications() {
    await handleNotificationOnboardingDecline();
    router.replace('/(tabs)');
  }

  async function handleSignOut() {
    setSubmitting(true);
    try {
      await signOut();
      router.replace('/sign-in');
    } catch (signOutError) {
      setError(
        signOutError instanceof Error
          ? signOutError.message
          : 'Unable to sign out. Please try again.',
      );
    } finally {
      setSubmitting(false);
    }
  }

  if (step === 'notifications') {
    return (
      <Screen>
        <View style={page.container}>
          <Brand />
          <View style={notifStyles.iconWrap}>
            <Text style={notifStyles.icon}>🔔</Text>
          </View>
          <Text style={page.title}>Never Miss a Moment</Text>
          <Text style={page.subtitle}>
            Stay in your orbit. Enable notifications to get instant alerts for messages, incoming
            calls, and social activity.
          </Text>

          <View style={notifStyles.featureList}>
            <View style={notifStyles.featureRow}>
              <View style={notifStyles.featureIconWrap}>
                <Text style={notifStyles.featureIcon}>💬</Text>
              </View>
              <View style={notifStyles.featureTextWrap}>
                <Text style={notifStyles.featureTitle}>Messages & Groups</Text>
                <Text style={notifStyles.featureDesc}>
                  Instant alerts for private conversations and group updates.
                </Text>
              </View>
            </View>

            <View style={notifStyles.featureRow}>
              <View style={notifStyles.featureIconWrap}>
                <Text style={notifStyles.featureIcon}>📞</Text>
              </View>
              <View style={notifStyles.featureTextWrap}>
                <Text style={notifStyles.featureTitle}>Voice & Video Calls</Text>
                <Text style={notifStyles.featureDesc}>
                  Hear your phone ring so you never miss a friend calling you.
                </Text>
              </View>
            </View>

            <View style={notifStyles.featureRow}>
              <View style={notifStyles.featureIconWrap}>
                <Text style={notifStyles.featureIcon}>✨</Text>
              </View>
              <View style={notifStyles.featureTextWrap}>
                <Text style={notifStyles.featureTitle}>Social Activity</Text>
                <Text style={notifStyles.featureDesc}>
                  Instant updates for friend requests, accepted connections, and likes.
                </Text>
              </View>
            </View>
          </View>

          <View style={notifStyles.actions}>
            <PrimaryButton
              disabled={submitting}
              label={submitting ? 'Enabling notifications...' : 'Enable Notifications'}
              onPress={() => void handleEnableNotifications()}
            />
            <Pressable
              disabled={submitting}
              onPress={() => void handleSkipNotifications()}
              style={notifStyles.skipButton}>
              <Text style={notifStyles.skipText}>Not now</Text>
            </Pressable>
          </View>
        </View>
      </Screen>
    );
  }

  return (
    <Screen>
      <View style={page.container}>
        <Brand />
        <Text style={page.title}>Complete Your Account</Text>
        <Text style={page.subtitle}>
          {isGoogleUser
            ? 'Choose a username and optional password to finish setting up Rocket.'
            : 'Choose a unique username to finish setting up Rocket.'}
        </Text>
        <View style={page.form}>
          <Text style={page.label}>{isGoogleUser ? 'Google email' : 'Account email'}</Text>
          <Text accessibilityLabel="Account email, read only" style={page.email}>{user?.email ?? ''}</Text>
          <Field
            autoCapitalize="none"
            label="Choose Username"
            onChangeText={(value) => setUsername(value.toLowerCase().trim())}
            placeholder="your.username"
            value={username}
          />
          {isGoogleUser ? (
            <>
              <Field
                autoCapitalize="none"
                label="Create Password (Optional)"
                onChangeText={setPassword}
                placeholder="At least 8 characters"
                secureTextEntry
                showPasswordToggle
                value={password}
              />
              {password ? (
                <Field
                  autoCapitalize="none"
                  label="Confirm Password"
                  onChangeText={setConfirmPassword}
                  placeholder="Re-enter your password"
                  secureTextEntry
                  showPasswordToggle
                  value={confirmPassword}
                />
              ) : null}
            </>
          ) : null}
          {error ? <Text accessibilityRole="alert" style={page.error}>{error}</Text> : null}
          <PrimaryButton
            disabled={submitting}
            label={submitting ? 'Creating your account...' : 'Create My Account'}
            onPress={() => void handleCreateAccount()}
          />
        </View>
        <Pressable disabled={submitting} onPress={() => void handleSignOut()} style={page.signOut}>
          <Text style={page.signOutText}>Sign out</Text>
        </Pressable>
      </View>
    </Screen>
  );
}

const page = StyleSheet.create({
  container: { paddingTop: 30, paddingBottom: 32 },
  title: { color: colors.text, fontSize: 30, fontWeight: '900', marginTop: 58 },
  subtitle: { color: colors.textSecondary, fontSize: 15, lineHeight: 23, marginTop: 12 },
  form: { gap: 16, marginTop: 30 },
  label: { color: colors.textSecondary, fontSize: 12, fontWeight: '700' },
  email: { color: colors.text, fontSize: 16, fontWeight: '700', marginTop: -10, marginBottom: 4 },
  error: { color: colors.accent, fontSize: 13, lineHeight: 19 },
  signOut: { alignItems: 'center', padding: 14, marginTop: 12 },
  signOutText: { color: colors.accent, fontSize: 14, fontWeight: '800' },
});

const notifStyles = StyleSheet.create({
  iconWrap: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: 'rgba(112, 82, 255, 0.16)',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 36,
    alignSelf: 'center',
  },
  icon: {
    fontSize: 28,
  },
  featureList: {
    width: '100%',
    marginTop: 28,
    gap: 14,
  },
  featureRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    backgroundColor: '#111625',
    padding: 14,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#1E283D',
  },
  featureIconWrap: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: '#182033',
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
  featureTitle: {
    color: colors.text,
    fontSize: 15,
    fontWeight: '700',
  },
  featureDesc: {
    color: colors.textSecondary,
    fontSize: 12,
    lineHeight: 17,
  },
  actions: {
    width: '100%',
    marginTop: 28,
    gap: 8,
  },
  skipButton: {
    alignItems: 'center',
    padding: 14,
  },
  skipText: {
    color: colors.textSecondary,
    fontSize: 14,
    fontWeight: '700',
  },
});
