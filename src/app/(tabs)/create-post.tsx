import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import { router } from 'expo-router';
import React, { useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

import { useAuth } from '@/providers/auth-provider';
import { uploadPostImage } from '@/services/cloudinary-service';
import {
  deleteMediaFromR2,
  isR2PostMediaEnabled,
  isR2ServerOrNetworkError,
  uploadMediaToR2,
} from '@/services/media-api-client';
import { createPost } from '@/services/posts-service';
import { getProfileColor, getProfileInitials } from '@/services/user-service';
import {
  RocketAvatar,
  RocketPressable,
  RocketScreen,
  RocketText,
  useRocketTheme,
} from '@/design-system';
import { Radius } from '@/design-system/tokens/radius';
import { SpacingScale } from '@/design-system/tokens/spacing';

export default function CreatePostScreen() {
  const { profile, user } = useAuth();
  const { colors } = useRocketTheme();

  const [text, setText] = useState('');
  const [image, setImage] = useState<ImagePicker.ImagePickerAsset | null>(null);
  const [error, setError] = useState('');
  const [publishing, setPublishing] = useState(false);

  const avatar = profile
    ? {
        initials: getProfileInitials(profile.displayName),
        color: getProfileColor(profile.uid),
      }
    : null;

  async function handlePickImage() {
    const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permission.granted) {
      setError('Photo permission is needed to choose an image.');
      return;
    }
    const result = await ImagePicker.launchImageLibraryAsync({
      base64: true,
      mediaTypes: ['images'],
      allowsEditing: true,
      quality: 0.85,
    });
    if (!result.canceled && result.assets && result.assets.length > 0) {
      setImage(result.assets[0]);
      setError('');
    }
  }

  async function handleTakePhoto() {
    const permission = await ImagePicker.requestCameraPermissionsAsync();
    if (!permission.granted) {
      setError('Camera permission is needed to take a photo.');
      return;
    }
    const result = await ImagePicker.launchCameraAsync({
      base64: true,
      mediaTypes: ['images'],
      allowsEditing: true,
      quality: 0.85,
    });
    if (!result.canceled && result.assets && result.assets.length > 0) {
      setImage(result.assets[0]);
      setError('');
    }
  }

  function handleCancel() {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.push('/(tabs)');
    }
  }

  async function handlePublish() {
    if (!user || publishing || (!text.trim() && !image)) return;
    setError('');
    setPublishing(true);
    let uploadedR2Key: string | null = null;
    try {
      let imageUrl: string | null = null;
      if (image) {
        if (isR2PostMediaEnabled()) {
          // Limited pilot: Upload to Cloudflare R2 with automatic fallback to Cloudinary on server/network failure
          try {
            const result = await uploadMediaToR2({
              base64: image.base64,
              fileUri: image.uri,
              mimeType: image.mimeType || 'image/jpeg',
              fileName: image.fileName || undefined,
              kind: 'post',
              visibility: 'private',
            });
            imageUrl = result.url;
            uploadedR2Key = result.key;
          } catch (r2Error: unknown) {
            // Re-throw client-side validation errors (400, 413, 415) so user sees the validation message
            if (!isR2ServerOrNetworkError(r2Error)) {
              throw r2Error;
            }
            console.warn(
              '[Rocket post upload] R2 upload unavailable, falling back to Cloudinary:',
              r2Error instanceof Error ? r2Error.message : r2Error
            );
            imageUrl = await uploadPostImage(image.base64, image.mimeType);
          }
        } else {
          // Existing production path: Upload to Cloudinary
          imageUrl = await uploadPostImage(image.base64, image.mimeType);
        }
      }

      try {
        await createPost(user.uid, text, imageUrl);
      } catch (firestoreError) {
        // If Firestore write fails and an R2 asset was created, attempt cleanup
        if (uploadedR2Key) {
          deleteMediaFromR2(uploadedR2Key).catch((cleanupErr) => {
            console.warn('[Rocket post cleanup] Failed to delete orphaned R2 asset:', cleanupErr);
          });
        }
        throw firestoreError;
      }

      setText('');
      setImage(null);
      if (router.canGoBack()) {
        router.back();
      } else {
        router.push('/(tabs)');
      }
    } catch (publishError) {
      setError(
        publishError instanceof Error
          ? publishError.message
          : 'Could not publish your post.'
      );
    } finally {
      setPublishing(false);
    }
  }

  const canPublish = !publishing && (text.trim().length > 0 || image !== null);
  const imageAspectRatio = image?.width && image?.height ? image.width / image.height : 1;
  const clampedAspectRatio = Math.max(0.75, Math.min(imageAspectRatio, 1.91));

  return (
    <RocketScreen
      contentContainerStyle={styles.screenContent}
      edges={['top']}
      scroll={false}>
      {/* Top Header Bar */}
      <View style={[styles.header, { borderBottomColor: colors.borderSubtle }]}>
        <RocketPressable
          accessibilityHint="Cancel post creation and go back"
          accessibilityLabel="Cancel"
          accessibilityRole="button"
          onPress={handleCancel}
          style={styles.cancelButton}>
          <Ionicons color={colors.primaryText} name="close" size={24} />
        </RocketPressable>

        <RocketText style={styles.headerTitle} variant="sectionTitle">
          New post
        </RocketText>

        <RocketPressable
          accessibilityHint="Publish your post to your orbit"
          accessibilityLabel="Publish post"
          accessibilityRole="button"
          disabled={!canPublish}
          onPress={() => void handlePublish()}
          style={[
            styles.publishButton,
            {
              backgroundColor: canPublish ? colors.primaryAccent : 'rgba(112, 82, 255, 0.25)',
              opacity: canPublish ? 1 : 0.6,
            },
          ]}>
          {publishing ? (
            <ActivityIndicator color="#FFFFFF" size="small" />
          ) : (
            <Text style={styles.publishButtonText}>Publish</Text>
          )}
        </RocketPressable>
      </View>

      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={styles.keyboardContainer}>
        <ScrollView
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}>
          {/* Author info */}
          {profile && avatar ? (
            <View style={styles.authorRow}>
              <RocketAvatar
                hasOrbit={false}
                size={44}
                source={profile.photoUrl}
                user={avatar}
              />
              <View style={styles.authorInfo}>
                <RocketText style={styles.authorName} variant="bodyMedium">
                  {profile.displayName}
                </RocketText>
                <View style={styles.audienceBadge}>
                  <Ionicons color={colors.primaryAccent} name="people-outline" size={12} />
                  <RocketText color="secondary" style={styles.audienceText} variant="caption">
                    Orbit · Friends
                  </RocketText>
                </View>
              </View>
            </View>
          ) : null}

          {/* Text Input Composer */}
          <View
            style={[
              styles.inputCard,
              { backgroundColor: colors.surface, borderColor: colors.borderSubtle },
            ]}>
            <TextInput
              autoCapitalize="sentences"
              maxLength={1000}
              multiline
              onChangeText={(value) => setText(value.slice(0, 1000))}
              placeholder="What's happening in your orbit? Write a caption..."
              placeholderTextColor={colors.mutedText}
              style={[
                styles.textInput,
                {
                  color: colors.primaryText,
                },
              ]}
              textAlignVertical="top"
              value={text}
            />

            {/* Character counter */}
            <View style={styles.metaRow}>
              <RocketText
                color={text.length >= 900 ? 'warning' : 'muted'}
                style={styles.counterText}
                variant="caption">
                {text.length}/1000
              </RocketText>
            </View>
          </View>

          {/* Media preview or upload button */}
          {image ? (
            <View
              style={[
                styles.imagePreviewContainer,
                {
                  backgroundColor: colors.surface,
                  borderColor: colors.borderSubtle,
                },
              ]}>
              <Image
                contentFit="cover"
                source={image.uri}
                style={[styles.previewImage, { aspectRatio: clampedAspectRatio }]}
              />

              {/* Floating action buttons on top of image */}
              <View style={styles.imageOverlayActions}>
                <RocketPressable
                  accessibilityHint="Change selected photo"
                  accessibilityLabel="Change photo"
                  accessibilityRole="button"
                  onPress={() => void handlePickImage()}
                  style={styles.overlayActionBadge}>
                  <Ionicons color="#FFFFFF" name="swap-horizontal-outline" size={15} />
                  <Text style={styles.overlayActionText}>Change</Text>
                </RocketPressable>

                <RocketPressable
                  accessibilityHint="Remove selected image"
                  accessibilityLabel="Remove photo"
                  accessibilityRole="button"
                  onPress={() => setImage(null)}
                  style={[styles.overlayActionBadge, styles.removeBadge]}>
                  <Ionicons color="#FF4D4D" name="trash-outline" size={15} />
                  <Text style={[styles.overlayActionText, styles.removeText]}>Remove</Text>
                </RocketPressable>
              </View>
            </View>
          ) : (
            <View style={styles.attachmentSection}>
              <RocketText color="secondary" style={styles.attachmentTitle} variant="captionBold">
                ADD TO YOUR POST
              </RocketText>

              <View style={styles.attachmentCardsRow}>
                {/* Pick from Library */}
                <RocketPressable
                  accessibilityHint="Choose a photo from your gallery"
                  accessibilityLabel="Photo library"
                  accessibilityRole="button"
                  onPress={() => void handlePickImage()}
                  style={[
                    styles.attachmentCard,
                    {
                      backgroundColor: colors.surface,
                      borderColor: colors.borderSubtle,
                    },
                  ]}>
                  <View
                    style={[
                      styles.attachmentIconCircle,
                      { backgroundColor: 'rgba(112, 82, 255, 0.15)' },
                    ]}>
                    <Ionicons color={colors.primaryAccent} name="images-outline" size={22} />
                  </View>
                  <RocketText style={styles.attachmentCardTitle} variant="bodyMedium">
                    Photo Library
                  </RocketText>
                  <RocketText color="muted" style={styles.attachmentCardSub} variant="caption">
                    From gallery
                  </RocketText>
                </RocketPressable>

                {/* Take Photo */}
                <RocketPressable
                  accessibilityHint="Capture a photo with your camera"
                  accessibilityLabel="Open camera"
                  accessibilityRole="button"
                  onPress={() => void handleTakePhoto()}
                  style={[
                    styles.attachmentCard,
                    {
                      backgroundColor: colors.surface,
                      borderColor: colors.borderSubtle,
                    },
                  ]}>
                  <View
                    style={[
                      styles.attachmentIconCircle,
                      { backgroundColor: 'rgba(56, 189, 248, 0.15)' },
                    ]}>
                    <Ionicons color="#38BDF8" name="camera-outline" size={22} />
                  </View>
                  <RocketText style={styles.attachmentCardTitle} variant="bodyMedium">
                    Camera
                  </RocketText>
                  <RocketText color="muted" style={styles.attachmentCardSub} variant="caption">
                    Capture photo
                  </RocketText>
                </RocketPressable>
              </View>
            </View>
          )}

          {/* Error notice */}
          {error ? (
            <View
              style={[
                styles.errorBox,
                {
                  backgroundColor: 'rgba(239, 68, 68, 0.12)',
                  borderColor: 'rgba(239, 68, 68, 0.28)',
                },
              ]}>
              <Ionicons color="#EF4444" name="alert-circle-outline" size={18} />
              <RocketText color="error" style={styles.errorText} variant="caption">
                {error}
              </RocketText>
            </View>
          ) : null}
        </ScrollView>
      </KeyboardAvoidingView>
    </RocketScreen>
  );
}

const styles = StyleSheet.create({
  screenContent: {
    paddingHorizontal: 0,
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: SpacingScale.lg,
    paddingTop: SpacingScale.xs,
    paddingBottom: SpacingScale.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  cancelButton: {
    width: 38,
    height: 38,
    borderRadius: Radius.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitle: {
    letterSpacing: -0.3,
  },
  publishButton: {
    paddingHorizontal: SpacingScale.lg,
    paddingVertical: 8,
    borderRadius: Radius.full,
    minWidth: 76,
    alignItems: 'center',
    justifyContent: 'center',
  },
  publishButtonText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700',
  },
  keyboardContainer: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: SpacingScale.lg,
    paddingTop: SpacingScale.md,
    paddingBottom: 120, // Clearance for floating tab bar
  },
  authorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SpacingScale.md,
    marginBottom: SpacingScale.md,
  },
  authorInfo: {
    justifyContent: 'center',
    gap: 2,
  },
  authorName: {
    fontWeight: '700',
  },
  audienceBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  audienceText: {
    fontSize: 12,
  },
  inputCard: {
    borderRadius: Radius.lg,
    borderWidth: 1,
    padding: SpacingScale.md,
    marginBottom: SpacingScale.lg,
  },
  textInput: {
    minHeight: 120,
    fontSize: 15,
    lineHeight: 22,
  },
  metaRow: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    marginTop: SpacingScale.xs,
  },
  counterText: {
    fontSize: 12,
  },
  imagePreviewContainer: {
    width: '100%',
    borderRadius: Radius.lg,
    borderWidth: 1,
    overflow: 'hidden',
    position: 'relative',
    marginBottom: SpacingScale.lg,
  },
  previewImage: {
    width: '100%',
    maxHeight: 420,
  },
  imageOverlayActions: {
    position: 'absolute',
    bottom: SpacingScale.sm,
    right: SpacingScale.sm,
    flexDirection: 'row',
    gap: SpacingScale.xs,
  },
  overlayActionBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingVertical: 7,
    paddingHorizontal: 12,
    borderRadius: Radius.full,
    backgroundColor: 'rgba(17, 22, 37, 0.88)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.12)',
  },
  overlayActionText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
  },
  removeBadge: {
    backgroundColor: 'rgba(30, 15, 25, 0.88)',
    borderColor: 'rgba(239, 68, 68, 0.3)',
  },
  removeText: {
    color: '#FF6B6B',
  },
  attachmentSection: {
    marginBottom: SpacingScale.lg,
  },
  attachmentTitle: {
    fontSize: 11,
    letterSpacing: 0.8,
    marginBottom: SpacingScale.sm,
  },
  attachmentCardsRow: {
    flexDirection: 'row',
    gap: SpacingScale.md,
  },
  attachmentCard: {
    flex: 1,
    padding: SpacingScale.md,
    borderRadius: Radius.lg,
    borderWidth: 1,
    alignItems: 'center',
    gap: 4,
  },
  attachmentIconCircle: {
    width: 44,
    height: 44,
    borderRadius: Radius.full,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  attachmentCardTitle: {
    fontWeight: '700',
    fontSize: 13,
  },
  attachmentCardSub: {
    fontSize: 11,
  },
  errorBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SpacingScale.xs,
    padding: SpacingScale.md,
    borderRadius: Radius.md,
    borderWidth: 1,
    marginTop: SpacingScale.xs,
  },
  errorText: {
    flex: 1,
  },
});
