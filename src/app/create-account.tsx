import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Brand, Field, PrimaryButton, Screen, colors } from '@/components/rocket-ui';
import { useAuth } from '@/providers/auth-provider';

export default function CreateAccountScreen() {
  const { signUp } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  async function handleSignUp() {
    setError('');
    const cleanEmail = email.trim();
    if (!cleanEmail) {
      setError('Enter your email address.');
      return;
    }
    if (!password) {
      setError('Enter a password.');
      return;
    }
    if (password.length < 8) {
      setError('Password must be at least 8 characters.');
      return;
    }
    if (password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }

    setSubmitting(true);
    try {
      await signUp(cleanEmail, password);
      // AuthProvider sets verificationUser, which _layout automatically routes to /verify-email
    } catch (signUpError) {
      setError(
        signUpError instanceof Error ? signUpError.message : 'Unable to create account. Please try again.'
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Screen>
      <View style={page.container}>
        <Brand />
        <Text style={page.title}>Create Account</Text>
        <Text style={page.subtitle}>Join Rocket and stay close to your orbit.</Text>
        <View style={page.form}>
          <Field
            autoCapitalize="none"
            keyboardType="email-address"
            label="Email Address"
            onChangeText={setEmail}
            placeholder="you@example.com"
            value={email}
          />
          <Field
            autoCapitalize="none"
            label="Password"
            onChangeText={setPassword}
            placeholder="At least 8 characters"
            secureTextEntry
            showPasswordToggle
            value={password}
          />
          <Field
            autoCapitalize="none"
            label="Confirm Password"
            onChangeText={setConfirmPassword}
            placeholder="Re-enter password"
            secureTextEntry
            showPasswordToggle
            value={confirmPassword}
          />
          {error ? <Text accessibilityRole="alert" style={page.error}>{error}</Text> : null}
          <PrimaryButton
            disabled={submitting}
            label={submitting ? 'Creating account...' : 'Create Account'}
            onPress={() => void handleSignUp()}
          />
          <View style={page.footer}>
            <Text style={page.footerText}>Already have an account? </Text>
            <Pressable onPress={() => router.replace('/sign-in')}>
              <Text style={page.footerLink}>Sign in</Text>
            </Pressable>
          </View>
        </View>
      </View>
    </Screen>
  );
}

const page = StyleSheet.create({
  container: { paddingTop: 30 },
  title: { color: colors.text, fontSize: 32, fontWeight: '900', marginTop: 50 },
  subtitle: { color: colors.textSecondary, fontSize: 16, marginTop: 8 },
  form: { marginTop: 36, gap: 14 },
  error: { color: colors.accent, fontSize: 13, lineHeight: 19, marginTop: -4 },
  footer: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', marginTop: 18 },
  footerText: { color: colors.textSecondary, fontSize: 14 },
  footerLink: { color: colors.accent, fontSize: 14, fontWeight: '800' },
});
