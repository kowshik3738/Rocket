import { Ionicons } from '@expo/vector-icons';
import * as ImagePicker from 'expo-image-picker';
import { router } from 'expo-router';
import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Modal,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from 'react-native';

import {
  Radius,
  RocketAvatar,
  RocketBadge,
  RocketButton,
  RocketCard,
  RocketHeader,
  RocketIconButton,
  RocketScreen,
  RocketText,
  SpacingScale,
  useRocketTheme,
} from '@/design-system';
import { useAuth } from '@/providers/auth-provider';
import { uploadMediaToR2 } from '@/services/media-api-client';
import { Friend, getFriends } from '@/services/social-service';
import {
  createWatchRoom,
  extractYouTubeId,
  subscribeToActiveWatchRooms,
  WATCH_SOURCE_CONFIG,
  WatchRoom,
  WatchSourceType,
} from '@/services/watch-together-service';

const SOURCE_KEYS: WatchSourceType[] = [
  'youtube',
  'netflix',
  'prime',
  'hotstar',
  'drive',
  'local_file',
  'video_url',
];

export default function TogetherScreen() {
  const { user, profile } = useAuth();
  const { colors } = useRocketTheme();

  const [activeRooms, setActiveRooms] = useState<WatchRoom[]>([]);
  const [friends, setFriends] = useState<Friend[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  // Create Room Modal State
  const [modalVisible, setModalVisible] = useState(false);
  const [selectedSource, setSelectedSource] = useState<WatchSourceType>('youtube');
  const [mediaUrl, setMediaUrl] = useState('');
  const [localVideoName, setLocalVideoName] = useState('');
  const [roomTitle, setRoomTitle] = useState('');
  const [controllerMode, setControllerMode] = useState<'host_only' | 'everyone'>('host_only');
  const [selectedFriends, setSelectedFriends] = useState<string[]>([]);
  const [creatingRoom, setCreatingRoom] = useState(false);
  const [uploadingVideo, setUploadingVideo] = useState(false);
  const [localVideoMime, setLocalVideoMime] = useState<string | null>(null);
  const [modalError, setModalError] = useState('');

  // Friend picker sub-modal
  const [friendModalVisible, setFriendModalVisible] = useState(false);
  const [friendSearch, setFriendSearch] = useState('');

  const loadInitialData = useCallback(() => {
    if (!user) return;
    void getFriends(user.uid)
      .then(setFriends)
      .catch(() => setFriends([]));
  }, [user]);

  useEffect(() => {
    if (!user) return;
    loadInitialData();

    const unsubscribe = subscribeToActiveWatchRooms(
      user.uid,
      (rooms) => {
        setActiveRooms(rooms);
        setLoading(false);
        setRefreshing(false);
      },
      () => {
        setActiveRooms([]);
        setLoading(false);
        setRefreshing(false);
      }
    );

    return () => unsubscribe();
  }, [loadInitialData, user]);

  const handleOpenCreateModal = (source: WatchSourceType) => {
    setSelectedSource(source);
    const config = WATCH_SOURCE_CONFIG[source];
    setRoomTitle(`${config.name} Party 🍿`);
    setMediaUrl(config.portalUrl || '');
    setLocalVideoName('');
    setSelectedFriends([]);
    setModalError('');
    setModalVisible(true);
  };

  const handlePickLocalVideo = async () => {
    try {
      const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!permission.granted) {
        setModalError('Permission to access video library is required.');
        return;
      }

      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['videos'],
        allowsEditing: false,
        quality: 1,
      });

      if (!result.canceled && result.assets && result.assets.length > 0) {
        const asset = result.assets[0];
        setMediaUrl(asset.uri);
        setLocalVideoName(asset.fileName || 'Selected video');
        setLocalVideoMime(asset.mimeType || 'video/mp4');
        setModalError('');
      }
    } catch {
      setModalError('Could not choose video file.');
    }
  };

  const handleLaunchWatchParty = async () => {
    if (!user || !profile) return;
    const trimmedUrl = mediaUrl.trim();

    if (selectedSource === 'youtube') {
      const videoId = extractYouTubeId(trimmedUrl);
      if (!videoId) {
        setModalError('Please enter a valid YouTube video URL or ID.');
        return;
      }
    } else if (!trimmedUrl) {
      setModalError(
        selectedSource === 'local_file'
          ? 'Please pick a video file from your device first.'
          : 'Please provide a valid video link or streaming URL.'
      );
      return;
    }

    setCreatingRoom(true);
    setModalError('');

    try {
      const config = WATCH_SOURCE_CONFIG[selectedSource];
      let resolvedMediaUrl = trimmedUrl;

      // Upload local device videos to Rocket Cloud (R2) so friends in the room can stream them too
      if (selectedSource === 'local_file' && !/^https?:\/\//i.test(trimmedUrl)) {
        setUploadingVideo(true);
        try {
          const uploadResult = await uploadMediaToR2({
            fileUri: trimmedUrl,
            fileName: localVideoName || 'watch_party_video.mp4',
            mimeType: localVideoMime || 'video/mp4',
            kind: 'post',
            visibility: 'private',
          });
          resolvedMediaUrl = uploadResult.url;
        } finally {
          setUploadingVideo(false);
        }
      }

      const roomId = await createWatchRoom({
        hostUser: profile,
        title: roomTitle.trim() || `${config.name} Watch Party`,
        sourceType: selectedSource,
        mediaUrl: resolvedMediaUrl,
        mediaTitle: localVideoName || config.name,
        controllerMode,
        invitedUids: selectedFriends,
      });

      setModalVisible(false);
      router.push(`/together/${roomId}` as any);
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'Could not create watch room.');
    } finally {
      setUploadingVideo(false);
      setCreatingRoom(false);
    }
  };

  const toggleFriendSelection = (friendUid: string) => {
    setSelectedFriends((prev) =>
      prev.includes(friendUid) ? prev.filter((id) => id !== friendUid) : [...prev, friendUid]
    );
  };

  const filteredFriends = friends.filter((f) =>
    (f.displayName || f.username).toLowerCase().includes(friendSearch.toLowerCase())
  );

  return (
    <RocketScreen contentContainerStyle={styles.container} scroll={false}>
      {/* Top Header */}
      <RocketHeader
        title="Rocket Together"
        right={
          <Pressable
            accessibilityLabel="Create watch room"
            onPress={() => handleOpenCreateModal('youtube')}
            style={[styles.headerActionBtn, { backgroundColor: colors.primaryAccent }]}>
            <Ionicons color="#FFFFFF" name="add" size={20} />
          </Pressable>
        }
      />

      <ScrollView
        contentContainerStyle={styles.scrollContent}
        refreshControl={
          <RefreshControl
            colors={[colors.primaryAccent]}
            onRefresh={() => {
              setRefreshing(true);
              loadInitialData();
            }}
            refreshing={refreshing}
            tintColor={colors.primaryAccent}
          />
        }
        showsVerticalScrollIndicator={false}>
        {/* Banner */}
        <View style={[styles.heroBanner, { backgroundColor: colors.surfaceSecondary, borderColor: colors.borderSubtle }]}>
          <View style={styles.heroTextCol}>
            <View style={styles.heroBadgeRow}>
              <Ionicons color={colors.primaryAccent} name="sparkles" size={16} />
              <RocketText color="accent" style={styles.heroBadgeText} variant="caption">
                WATCH TOGETHER
              </RocketText>
            </View>
            <RocketText style={styles.heroTitle} variant="sectionTitle">
              Stream & Talk in Real Time
            </RocketText>
            <RocketText color="secondary" style={styles.heroSubtitle} variant="bodySecondary">
              Watch movies, shows, and streams with friends. Playback stays in sync while you talk on voice, video, or chat.
            </RocketText>
          </View>
        </View>

        {/* Section 1: Choose Source */}
        <View style={styles.sectionHeader}>
          <RocketText style={styles.sectionTitle} variant="sectionTitle">
            Choose What to Watch
          </RocketText>
          <RocketText color="secondary" variant="caption">
            Pick a source to launch a room
          </RocketText>
        </View>

        <View style={styles.sourcesGrid}>
          {SOURCE_KEYS.map((key) => {
            const conf = WATCH_SOURCE_CONFIG[key];
            return (
              <Pressable
                key={key}
                accessibilityLabel={`Create ${conf.name} room`}
                onPress={() => handleOpenCreateModal(key)}
                style={({ pressed }) => [
                  styles.sourceCard,
                  {
                    backgroundColor: colors.surfaceSecondary,
                    borderColor: colors.borderSubtle,
                    opacity: pressed ? 0.8 : 1,
                    transform: [{ scale: pressed ? 0.97 : 1 }],
                  },
                ]}>
                <View style={[styles.sourceIconWrap, { backgroundColor: `${conf.badgeColor}22` }]}>
                  <Ionicons color={conf.badgeColor} name={conf.icon as any} size={28} />
                </View>
                <RocketText numberOfLines={1} style={styles.sourceCardTitle} variant="bodyMedium">
                  {conf.name}
                </RocketText>
                <RocketText color="muted" numberOfLines={2} style={styles.sourceCardDesc} variant="caption">
                  {conf.description}
                </RocketText>
              </Pressable>
            );
          })}
        </View>

        {/* Section 2: Active Watch Parties */}
        <View style={[styles.sectionHeader, { marginTop: 24 }]}>
          <RocketText style={styles.sectionTitle} variant="sectionTitle">
            Active Watch Parties
          </RocketText>
          <RocketBadge label={`${activeRooms.length}`} variant="neutral" />
        </View>

        {loading ? (
          <View style={styles.loaderWrap}>
            <ActivityIndicator color={colors.primaryAccent} size="small" />
          </View>
        ) : activeRooms.length === 0 ? (
          <View style={[styles.emptyCard, { backgroundColor: colors.surfaceSecondary, borderColor: colors.borderSubtle }]}>
            <Ionicons color={colors.mutedText} name="film-outline" size={36} />
            <RocketText style={styles.emptyTitle} variant="bodyMedium">
              No active parties right now
            </RocketText>
            <RocketText color="secondary" style={styles.emptySubtitle} variant="caption">
              Pick YouTube, Netflix, or a video file above to start the first party with your friends!
            </RocketText>
          </View>
        ) : (
          activeRooms.map((room) => {
            const conf = WATCH_SOURCE_CONFIG[room.sourceType] || WATCH_SOURCE_CONFIG.youtube;
            const isHost = room.hostUid === user?.uid;
            return (
              <RocketCard key={room.id} style={styles.roomCard}>
                <View style={styles.roomCardTop}>
                  <View style={[styles.roomSourceBadge, { backgroundColor: `${conf.badgeColor}22` }]}>
                    <Ionicons color={conf.badgeColor} name={conf.icon as any} size={14} />
                    <RocketText style={[styles.roomSourceText, { color: conf.badgeColor }]} variant="caption">
                      {conf.name}
                    </RocketText>
                  </View>

                  <View style={styles.roomLiveDot}>
                    <View style={[styles.pulsingDot, { backgroundColor: colors.success }]} />
                    <RocketText color="success" style={styles.liveText} variant="caption">
                      LIVE
                    </RocketText>
                  </View>
                </View>

                <RocketText numberOfLines={1} style={styles.roomCardTitle} variant="sectionTitle">
                  {room.title}
                </RocketText>

                <View style={styles.roomCardFooter}>
                  <View style={styles.roomHostRow}>
                    <RocketAvatar
                      name={room.hostName}
                      size="sm"
                      source={room.hostPhotoUrl || undefined}
                    />
                    <View style={styles.roomHostInfo}>
                      <RocketText color="secondary" variant="caption">
                        {isHost ? 'Hosted by You' : `Hosted by ${room.hostName}`}
                      </RocketText>
                      <RocketText color="muted" variant="caption">
                        {room.participantUids.length} in room
                      </RocketText>
                    </View>
                  </View>

                  <RocketButton
                    label="Join Party"
                    onPress={() => router.push(`/together/${room.id}` as any)}
                    size="sm"
                    variant="primary"
                  />
                </View>
              </RocketCard>
            );
          })
        )}
      </ScrollView>

      {/* Create Watch Room Modal */}
      <Modal
        animationType="slide"
        onRequestClose={() => setModalVisible(false)}
        transparent
        visible={modalVisible}>
        <View style={styles.modalOverlay}>
          <View style={[styles.modalContent, { backgroundColor: colors.surface, borderColor: colors.borderSubtle }]}>
            <View style={styles.modalHeader}>
              <View style={styles.modalTitleRow}>
                <Ionicons
                  color={WATCH_SOURCE_CONFIG[selectedSource].badgeColor}
                  name={WATCH_SOURCE_CONFIG[selectedSource].icon as any}
                  size={22}
                />
                <RocketText style={styles.modalTitle} variant="sectionTitle">
                  New {WATCH_SOURCE_CONFIG[selectedSource].name} Party
                </RocketText>
              </View>
              <RocketIconButton
                accessibilityLabel="Close modal"
                glyph="✕"
                onPress={() => setModalVisible(false)}
                size="sm"
                variant="ghost"
              />
            </View>

            <ScrollView contentContainerStyle={styles.modalBody} showsVerticalScrollIndicator={false}>
              {/* Room Title Input */}
              <RocketText style={styles.inputLabel} variant="caption">
                PARTY TITLE
              </RocketText>
              <TextInput
                placeholder="e.g. Movie Night with Friends 🍿"
                placeholderTextColor={colors.mutedText}
                style={[styles.textInput, { backgroundColor: colors.surfaceSecondary, color: colors.primaryText, borderColor: colors.borderSubtle }]}
                value={roomTitle}
                onChangeText={setRoomTitle}
              />

              {/* Media URL / Picker */}
              <RocketText style={[styles.inputLabel, { marginTop: 14 }]} variant="caption">
                {selectedSource === 'local_file' ? 'SELECT VIDEO FILE' : 'VIDEO LINK / PORTAL URL'}
              </RocketText>

              {selectedSource === 'local_file' ? (
                <Pressable
                  onPress={handlePickLocalVideo}
                  style={[styles.pickFileBtn, { backgroundColor: colors.surfaceSecondary, borderColor: colors.borderSubtle }]}>
                  <Ionicons color={colors.primaryAccent} name="folder-open-outline" size={20} />
                  <RocketText numberOfLines={1} style={styles.pickFileText} variant="bodyMedium">
                    {localVideoName || 'Tap to choose video from device'}
                  </RocketText>
                </Pressable>
              ) : (
                <TextInput
                  autoCapitalize="none"
                  autoCorrect={false}
                  placeholder={WATCH_SOURCE_CONFIG[selectedSource].placeholder}
                  placeholderTextColor={colors.mutedText}
                  style={[styles.textInput, { backgroundColor: colors.surfaceSecondary, color: colors.primaryText, borderColor: colors.borderSubtle }]}
                  value={mediaUrl}
                  onChangeText={setMediaUrl}
                />
              )}

              {/* Controller Mode */}
              <RocketText style={[styles.inputLabel, { marginTop: 14 }]} variant="caption">
                WHO CAN CONTROL PLAYBACK?
              </RocketText>
              <View style={styles.segmentedControl}>
                <Pressable
                  onPress={() => setControllerMode('host_only')}
                  style={[
                    styles.segmentBtn,
                    controllerMode === 'host_only' && { backgroundColor: colors.primaryAccent },
                  ]}>
                  <RocketText
                    style={[
                      styles.segmentText,
                      { color: controllerMode === 'host_only' ? '#FFFFFF' : colors.secondaryText },
                    ]}
                    variant="caption">
                    👑 Host Only
                  </RocketText>
                </Pressable>

                <Pressable
                  onPress={() => setControllerMode('everyone')}
                  style={[
                    styles.segmentBtn,
                    controllerMode === 'everyone' && { backgroundColor: colors.primaryAccent },
                  ]}>
                  <RocketText
                    style={[
                      styles.segmentText,
                      { color: controllerMode === 'everyone' ? '#FFFFFF' : colors.secondaryText },
                    ]}
                    variant="caption">
                    👥 Anyone in Room
                  </RocketText>
                </Pressable>
              </View>

              {/* Invite Friends Button */}
              <Pressable
                onPress={() => setFriendModalVisible(true)}
                style={[styles.inviteFriendsRow, { backgroundColor: colors.surfaceSecondary, borderColor: colors.borderSubtle }]}>
                <View style={styles.inviteLeft}>
                  <Ionicons color={colors.primaryAccent} name="person-add-outline" size={18} />
                  <RocketText style={styles.inviteBtnLabel} variant="bodyMedium">
                    Invite Friends
                  </RocketText>
                </View>
                <RocketBadge
                  label={selectedFriends.length > 0 ? `${selectedFriends.length} selected` : 'None'}
                  variant={selectedFriends.length > 0 ? 'primary' : 'neutral'}
                />
              </Pressable>

              {modalError ? (
                <RocketText color="error" style={styles.errorText} variant="caption">
                  {modalError}
                </RocketText>
              ) : null}

              {/* Action Buttons */}
              <RocketButton
                disabled={creatingRoom}
                label={
                  uploadingVideo
                    ? 'Uploading video for friends…'
                    : creatingRoom
                      ? 'Creating party…'
                      : 'Start Watch Party 🍿'
                }
                onPress={handleLaunchWatchParty}
                size="lg"
                style={styles.launchBtn}
                variant="primary"
              />
            </ScrollView>
          </View>
        </View>
      </Modal>

      {/* Friends Selection Sub-Modal */}
      <Modal
        animationType="slide"
        onRequestClose={() => setFriendModalVisible(false)}
        transparent
        visible={friendModalVisible}>
        <View style={styles.modalOverlay}>
          <View style={[styles.friendsModalContent, { backgroundColor: colors.surface }]}>
            <View style={styles.modalHeader}>
              <RocketText style={styles.modalTitle} variant="sectionTitle">
                Invite Friends ({selectedFriends.length})
              </RocketText>
              <RocketButton
                label="Done"
                onPress={() => setFriendModalVisible(false)}
                size="sm"
                variant="primary"
              />
            </View>

            <TextInput
              placeholder="Search friends…"
              placeholderTextColor={colors.mutedText}
              style={[styles.searchFriendInput, { backgroundColor: colors.surfaceSecondary, color: colors.primaryText }]}
              value={friendSearch}
              onChangeText={setFriendSearch}
            />

            <FlatList
              data={filteredFriends}
              keyExtractor={(f) => f.uid}
              ListEmptyComponent={
                <RocketText color="muted" style={styles.noFriendsText} variant="bodySecondary">
                  No friends found.
                </RocketText>
              }
              renderItem={({ item }) => {
                const selected = selectedFriends.includes(item.uid);
                return (
                  <Pressable
                    onPress={() => toggleFriendSelection(item.uid)}
                    style={[styles.friendRow, { borderBottomColor: colors.borderSubtle }]}>
                    <RocketAvatar
                      name={item.displayName}
                      size="sm"
                      source={item.photoUrl || undefined}
                    />
                    <View style={styles.friendInfo}>
                      <RocketText style={styles.friendName} variant="bodyMedium">
                        {item.displayName}
                      </RocketText>
                      <RocketText color="muted" variant="caption">
                        @{item.username}
                      </RocketText>
                    </View>
                    <Ionicons
                      color={selected ? colors.primaryAccent : colors.border}
                      name={selected ? 'checkbox' : 'square-outline'}
                      size={22}
                    />
                  </Pressable>
                );
              }}
            />
          </View>
        </View>
      </Modal>
    </RocketScreen>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: SpacingScale.md,
    paddingBottom: 100,
  },
  headerActionBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroBanner: {
    borderRadius: Radius.lg,
    borderWidth: 1,
    padding: SpacingScale.md,
    marginBottom: SpacingScale.lg,
  },
  heroTextCol: {
    gap: 4,
  },
  heroBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 4,
  },
  heroBadgeText: {
    fontWeight: '700',
    letterSpacing: 1,
  },
  heroTitle: {
    fontSize: 20,
    fontWeight: '800',
  },
  heroSubtitle: {
    fontSize: 13,
    lineHeight: 18,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  sectionTitle: {
    fontSize: 17,
    fontWeight: '700',
  },
  sourcesGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  sourceCard: {
    width: '48%',
    borderRadius: Radius.md,
    borderWidth: 1,
    padding: SpacingScale.md,
    gap: 6,
  },
  sourceIconWrap: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  sourceCardTitle: {
    fontWeight: '700',
    fontSize: 14,
  },
  sourceCardDesc: {
    fontSize: 11,
    lineHeight: 15,
  },
  loaderWrap: {
    paddingVertical: 32,
    alignItems: 'center',
  },
  emptyCard: {
    borderRadius: Radius.md,
    borderWidth: 1,
    padding: 24,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  emptyTitle: {
    fontWeight: '700',
    fontSize: 15,
  },
  emptySubtitle: {
    textAlign: 'center',
    maxWidth: 260,
  },
  roomCard: {
    marginBottom: 12,
    padding: 14,
    borderRadius: Radius.md,
  },
  roomCardTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  roomSourceBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 12,
  },
  roomSourceText: {
    fontWeight: '700',
    fontSize: 11,
  },
  roomLiveDot: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  pulsingDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  liveText: {
    fontWeight: '800',
    fontSize: 10,
    letterSpacing: 0.5,
  },
  roomCardTitle: {
    fontSize: 16,
    fontWeight: '700',
    marginBottom: 12,
  },
  roomCardFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  roomHostRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  roomHostInfo: {
    gap: 2,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.65)',
    justifyContent: 'flex-end',
  },
  modalContent: {
    borderTopLeftRadius: Radius.xl,
    borderTopRightRadius: Radius.xl,
    borderWidth: 1,
    maxHeight: '85%',
    padding: SpacingScale.md,
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  modalTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: '700',
  },
  modalBody: {
    paddingBottom: 32,
  },
  inputLabel: {
    fontWeight: '700',
    fontSize: 11,
    letterSpacing: 0.5,
    marginBottom: 6,
  },
  textInput: {
    height: 46,
    borderRadius: Radius.md,
    borderWidth: 1,
    paddingHorizontal: 12,
    fontSize: 14,
  },
  pickFileBtn: {
    height: 46,
    borderRadius: Radius.md,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 12,
  },
  pickFileText: {
    flex: 1,
  },
  segmentedControl: {
    flexDirection: 'row',
    gap: 8,
  },
  segmentBtn: {
    flex: 1,
    height: 38,
    borderRadius: Radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
  },
  segmentText: {
    fontWeight: '700',
  },
  inviteFriendsRow: {
    marginTop: 14,
    height: 48,
    borderRadius: Radius.md,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
  },
  inviteLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  inviteBtnLabel: {
    fontWeight: '600',
  },
  errorText: {
    marginTop: 10,
  },
  launchBtn: {
    marginTop: 18,
  },
  friendsModalContent: {
    borderTopLeftRadius: Radius.xl,
    borderTopRightRadius: Radius.xl,
    height: '75%',
    padding: SpacingScale.md,
  },
  searchFriendInput: {
    height: 42,
    borderRadius: Radius.md,
    paddingHorizontal: 12,
    marginVertical: 10,
  },
  noFriendsText: {
    textAlign: 'center',
    marginTop: 32,
  },
  friendRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 10,
    borderBottomWidth: 1,
    gap: 10,
  },
  friendInfo: {
    flex: 1,
    gap: 2,
  },
  friendName: {
    fontWeight: '600',
  },
});
