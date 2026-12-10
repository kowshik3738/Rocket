import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { VideoView, useVideoPlayer } from 'expo-video';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Animated,
  Dimensions,
  Easing,
  FlatList,
  KeyboardAvoidingView,
  Modal,
  PermissionsAndroid,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from 'react-native';
import InCallManager from 'react-native-incall-manager';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  MediaStream,
  RTCIceCandidate,
  RTCPeerConnection,
  RTCSessionDescription,
  RTCView,
  mediaDevices,
} from 'react-native-webrtc';
import { WebView } from 'react-native-webview';

import {
  Radius,
  RocketAvatar,
  RocketButton,
  RocketCard,
  RocketIconButton,
  RocketScreen,
  RocketText,
  SpacingScale,
  useRocketTheme,
} from '@/design-system';
import { useAuth } from '@/providers/auth-provider';
import { getAuthenticatedMediaUrl, isR2MediaUrl } from '@/services/media-api-client';
import { Friend, getFriends } from '@/services/social-service';
import { getUserProfile, UserProfile } from '@/services/user-service';
import {
  WATCH_SOURCE_CONFIG,
  WatchRoom,
  WatchRoomMessage,
  WatchVoicePeer,
  closeWatchRoom,
  deleteWatchSignal,
  extractGoogleDriveFileId,
  extractYouTubeId,
  inviteFriendsToWatchRoom,
  joinWatchRoom,
  joinWatchVoiceParty,
  leaveWatchRoom,
  leaveWatchVoiceParty,
  sendWatchRoomMessage,
  sendWatchSignal,
  subscribeToIncomingWatchSignals,
  subscribeToWatchRoom,
  subscribeToWatchRoomMessages,
  subscribeToWatchVoicePeers,
  updatePlaybackState,
  updateWatchVoiceMediaState,
} from '@/services/watch-together-service';

const STUN_SERVERS = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun2.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' },
];

type PeerEntry = {
  peer: RTCPeerConnection;
  remoteDescriptionSet: boolean;
  candidateQueue: { candidate: string; sdpMid: string | null; sdpMLineIndex: number | null }[];
};

const { width: SCREEN_WIDTH } = Dimensions.get('window');
const VIDEO_HEIGHT = Math.round((SCREEN_WIDTH * 9) / 16);

const QUICK_REACTIONS = ['❤️', '🔥', '😂', '🍿', '👏', '😱', '🚀'];

interface FloatingReactionItem {
  id: string;
  emoji: string;
  xOffset: number;
}

function FloatingEmojiBubble({
  emoji,
  xOffset,
  onComplete,
}: {
  emoji: string;
  xOffset: number;
  onComplete: () => void;
}) {
  const [animY] = useState(() => new Animated.Value(0));
  const [animX] = useState(() => new Animated.Value(0));
  const [animOpacity] = useState(() => new Animated.Value(1));
  const [animScale] = useState(() => new Animated.Value(0.6));

  useEffect(() => {
    Animated.parallel([
      Animated.timing(animY, {
        toValue: -260,
        duration: 2200,
        easing: Easing.out(Easing.quad),
        useNativeDriver: true,
      }),
      Animated.sequence([
        Animated.timing(animX, {
          toValue: (Math.random() - 0.5) * 40,
          duration: 1100,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: true,
        }),
        Animated.timing(animX, {
          toValue: (Math.random() - 0.5) * 60,
          duration: 1100,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: true,
        }),
      ]),
      Animated.sequence([
        Animated.timing(animScale, {
          toValue: 1.4,
          duration: 350,
          easing: Easing.ease,
          useNativeDriver: true,
        }),
        Animated.timing(animScale, {
          toValue: 1.0,
          duration: 1850,
          easing: Easing.ease,
          useNativeDriver: true,
        }),
      ]),
      Animated.sequence([
        Animated.delay(1400),
        Animated.timing(animOpacity, {
          toValue: 0,
          duration: 800,
          useNativeDriver: true,
        }),
      ]),
    ]).start(() => {
      onComplete();
    });
  }, [animOpacity, animScale, animX, animY, onComplete]);

  return (
    <Animated.View
      pointerEvents="none"
      style={[
        styles.floatingBubble,
        {
          right: 24 + xOffset,
          transform: [
            { translateY: animY },
            { translateX: animX },
            { scale: animScale },
          ],
          opacity: animOpacity,
        },
      ]}
    >
      <RocketText style={styles.floatingEmojiText}>{emoji}</RocketText>
    </Animated.View>
  );
}

export default function WatchRoomScreen() {
  const { roomId } = useLocalSearchParams<{ roomId: string }>();
  const router = useRouter();
  const { user, profile } = useAuth();
  const { colors } = useRocketTheme();
  const insets = useSafeAreaInsets();

  const [room, setRoom] = useState<WatchRoom | null>(null);
  const [messages, setMessages] = useState<WatchRoomMessage[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Tab & Chat Input
  const [activeTab, setActiveTab] = useState<'chat' | 'party'>('chat');
  const [chatText, setChatText] = useState('');
  const [sendingMsg, setSendingMsg] = useState(false);
  const [floatingReactions, setFloatingReactions] = useState<FloatingReactionItem[]>([]);

  // Friends Invite Modal
  const [inviteModalVisible, setInviteModalVisible] = useState(false);
  const [friends, setFriends] = useState<Friend[]>([]);
  const [selectedFriends, setSelectedFriends] = useState<string[]>([]);
  const [inviting, setInviting] = useState(false);

  // Voice & Video Party (Multi-user WebRTC mesh)
  const [voiceJoined, setVoiceJoined] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [isCameraOn, setIsCameraOn] = useState(false);
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [voicePeers, setVoicePeers] = useState<WatchVoicePeer[]>([]);
  const [remoteStreams, setRemoteStreams] = useState<Record<string, MediaStream>>({});
  const [participantProfiles, setParticipantProfiles] = useState<Record<string, UserProfile>>({});
  const [resolvedR2Pair, setResolvedR2Pair] = useState<{ raw: string; authed: string } | null>(null);

  const userUid = user?.uid;
  const localStreamRef = useRef<MediaStream | null>(null);
  const voiceJoinedRef = useRef(false);
  const peersRef = useRef<Map<string, PeerEntry>>(new Map());

  // Synced Playback State
  const [localCurrentTime, setLocalCurrentTime] = useState(0);
  const webViewRef = useRef<WebView>(null);
  const lastSyncTimeRef = useRef<number>(0);

  const isHost = room?.hostUid === user?.uid;
  const canControl = isHost || room?.controllerMode === 'everyone';
  const youtubeVideoId = useMemo(() => {
    if (!room || room.sourceType !== 'youtube') return null;
    return extractYouTubeId(room.mediaUrl);
  }, [room]);
  const driveEmbedUrl = useMemo(() => {
    if (!room || room.sourceType !== 'drive') return null;
    const driveId = extractGoogleDriveFileId(room.mediaUrl);
    return driveId ? `https://drive.google.com/file/d/${driveId}/preview` : null;
  }, [room]);

  // Trigger floating reaction animation
  const triggerReactionAnimation = useCallback((emoji: string) => {
    const newItem: FloatingReactionItem = {
      id: `${Date.now()}_${Math.random()}`,
      emoji,
      xOffset: Math.random() * 80,
    };
    setFloatingReactions((prev) => [...prev.slice(-15), newItem]);
  }, []);

  const removeFloatingReaction = useCallback((id: string) => {
    setFloatingReactions((prev) => prev.filter((item) => item.id !== id));
  }, []);

  // Subscribe to Room & Join
  useEffect(() => {
    if (!roomId || !user) return;

    let unsubRoom: (() => void) | undefined;
    let unsubMsgs: (() => void) | undefined;

    // Join room
    void joinWatchRoom(roomId, {
      uid: user.uid,
      displayName: profile?.displayName || user.displayName || 'Rocket Explorer',
      photoUrl: profile?.photoUrl || user.photoURL,
    }).catch(() => {
      // Non-fatal join error
    });

    unsubRoom = subscribeToWatchRoom(
      roomId,
      (updatedRoom) => {
        if (!updatedRoom) {
          setError('Watch party has ended or was closed.');
          setLoading(false);
          return;
        }
        setRoom(updatedRoom);
        setLoading(false);
      },
      (err) => {
        setError(err.message || 'Failed to connect to watch room.');
        setLoading(false);
      }
    );

    unsubMsgs = subscribeToWatchRoomMessages(
      roomId,
      (newMessages) => {
        setMessages(newMessages);

        // Check latest message for reaction animation
        if (newMessages.length > 0) {
          const latest = newMessages[newMessages.length - 1];
          if (latest.type === 'reaction' && latest.reaction) {
            triggerReactionAnimation(latest.reaction);
          }
        }
      },
      () => {
        // Non-fatal message sync error
      }
    );

    return () => {
      unsubRoom?.();
      unsubMsgs?.();
    };
  }, [roomId, user, profile, triggerReactionAnimation]);

  // Fetch real participant profiles for Watchers tab & remote voice overlays
  useEffect(() => {
    if (!room?.participantUids?.length) return;
    let active = true;
    const missingUids = room.participantUids.filter((uid) => !participantProfiles[uid]);
    if (missingUids.length === 0) return;

    void Promise.all(
      missingUids.map(async (uid) => {
        try {
          const p = await getUserProfile(uid);
          return p ? ([uid, p] as const) : null;
        } catch {
          return null;
        }
      })
    ).then((entries) => {
      if (!active) return;
      const updates: Record<string, UserProfile> = {};
      entries.forEach((entry) => {
        if (entry) updates[entry[0]] = entry[1];
      });
      if (Object.keys(updates).length > 0) {
        setParticipantProfiles((prev) => ({ ...prev, ...updates }));
      }
    });

    return () => {
      active = false;
    };
  }, [participantProfiles, room?.participantUids]);

  const isNativePlayerSource =
    room?.sourceType === 'local_file' ||
    room?.sourceType === 'video_url' ||
    (room?.sourceType === 'drive' && !driveEmbedUrl);

  // Resolve authenticated R2 URL for native playback of local/private videos
  useEffect(() => {
    const mediaUrl = room?.mediaUrl;
    if (!isNativePlayerSource || !mediaUrl || !isR2MediaUrl(mediaUrl)) {
      return;
    }
    let active = true;
    void getAuthenticatedMediaUrl(mediaUrl)
      .then((authedUrl) => {
        if (active) setResolvedR2Pair({ raw: mediaUrl, authed: authedUrl });
      })
      .catch(() => {
        if (active) setResolvedR2Pair({ raw: mediaUrl, authed: mediaUrl });
      });
    return () => {
      active = false;
    };
  }, [isNativePlayerSource, room?.mediaUrl]);

  const resolvedNativeUrl =
    isNativePlayerSource && room?.mediaUrl
      ? isR2MediaUrl(room.mediaUrl)
        ? resolvedR2Pair?.raw === room.mediaUrl
          ? resolvedR2Pair.authed
          : null
        : room.mediaUrl
      : null;

  const cleanupVoiceParty = useCallback(() => {
    voiceJoinedRef.current = false;
    peersRef.current.forEach((entry) => {
      try {
        entry.peer.close();
      } catch {
        // ignore close errors
      }
    });
    peersRef.current.clear();
    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch {
          // ignore track stop errors
        }
      });
      localStreamRef.current = null;
    }
    try {
      InCallManager.stop();
    } catch {
      // ignore InCallManager errors
    }
    setLocalStream(null);
    setRemoteStreams({});
    setVoicePeers([]);
    setVoiceJoined(false);
    setIsCameraOn(false);
    setIsMuted(false);
    if (roomId && userUid) {
      void leaveWatchVoiceParty(roomId, userUid);
    }
  }, [roomId, userUid]);

  // Clean up local media & WebRTC peers on unmount
  useEffect(() => {
    return () => {
      if (voiceJoinedRef.current) {
        cleanupVoiceParty();
      }
    };
  }, [cleanupVoiceParty]);

  const createOrGetPeerEntry = useCallback(
    (remoteUid: string): PeerEntry => {
      const existing = peersRef.current.get(remoteUid);
      if (existing) return existing;

      const pc = new RTCPeerConnection({ iceServers: STUN_SERVERS });
      const entry: PeerEntry = {
        peer: pc,
        remoteDescriptionSet: false,
        candidateQueue: [],
      };

      const stream = localStreamRef.current;
      if (stream) {
        stream.getTracks().forEach((track) => {
          pc.addTrack(track, stream);
        });
      }

      (pc as any).onicecandidate = (event: { candidate: RTCIceCandidate | null }) => {
        if (!roomId || !userUid || !event.candidate?.candidate) return;
        const serialized = event.candidate.toJSON();
        void sendWatchSignal(roomId, {
          fromUid: userUid,
          toUid: remoteUid,
          type: 'candidate',
          payload: {
            candidate: serialized.candidate,
            sdpMid: serialized.sdpMid ?? null,
            sdpMLineIndex: serialized.sdpMLineIndex ?? null,
          },
        }).catch(() => {});
      };

      (pc as any).ontrack = (event: { streams: MediaStream[] }) => {
        if (event.streams && event.streams[0]) {
          const remoteStream = event.streams[0];
          setRemoteStreams((prev) => ({ ...prev, [remoteUid]: remoteStream }));
        }
      };

      (pc as any).onconnectionstatechange = () => {
        if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
          setRemoteStreams((prev) => {
            if (!prev[remoteUid]) return prev;
            const next = { ...prev };
            delete next[remoteUid];
            return next;
          });
        }
      };

      peersRef.current.set(remoteUid, entry);
      return entry;
    },
    [roomId, userUid]
  );

  const sendOfferToPeer = useCallback(
    async (remoteUid: string, entry: PeerEntry) => {
      if (!roomId || !userUid) return;
      try {
        const offer = await entry.peer.createOffer({
          offerToReceiveAudio: true,
          offerToReceiveVideo: true,
        });
        await entry.peer.setLocalDescription(offer);
        await sendWatchSignal(roomId, {
          fromUid: userUid,
          toUid: remoteUid,
          type: 'offer',
          payload: {
            type: 'offer',
            sdp: offer.sdp ?? '',
          },
        });
      } catch (err) {
        console.warn('[WatchTogether WebRTC] failed creating/sending offer', err);
      }
    },
    [roomId, userUid]
  );

  // Subscribe to voicePeers & WebRTC signals while joined
  useEffect(() => {
    if (!voiceJoined || !roomId || !user?.uid) return;

    const unsubPeers = subscribeToWatchVoicePeers(roomId, (peers) => {
      setVoicePeers(peers);
      const activeRemoteIds = new Set<string>();

      peers.forEach((p) => {
        if (p.uid === user.uid) return;
        activeRemoteIds.add(p.uid);
        if (!peersRef.current.has(p.uid)) {
          const entry = createOrGetPeerEntry(p.uid);
          // Deterministic initiator avoids SDP glare between two joining peers
          if (user.uid < p.uid) {
            void sendOfferToPeer(p.uid, entry);
          }
        }
      });

      peersRef.current.forEach((entry, remoteUid) => {
        if (!activeRemoteIds.has(remoteUid)) {
          try {
            entry.peer.close();
          } catch {
            // ignore
          }
          peersRef.current.delete(remoteUid);
          setRemoteStreams((prev) => {
            if (!prev[remoteUid]) return prev;
            const next = { ...prev };
            delete next[remoteUid];
            return next;
          });
        }
      });
    });

    const unsubSignals = subscribeToIncomingWatchSignals(roomId, user.uid, (signal) => {
      void (async () => {
        try {
          const entry = createOrGetPeerEntry(signal.fromUid);
          if (signal.type === 'offer') {
            const sdp = typeof signal.payload.sdp === 'string' ? signal.payload.sdp : '';
            if (!sdp) return;
            await entry.peer.setRemoteDescription(
              new RTCSessionDescription({ type: 'offer', sdp })
            );
            entry.remoteDescriptionSet = true;
            const queued = entry.candidateQueue.splice(0);
            for (const cand of queued) {
              await entry.peer.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
            }
            const answer = await entry.peer.createAnswer();
            await entry.peer.setLocalDescription(answer);
            await sendWatchSignal(roomId, {
              fromUid: user.uid,
              toUid: signal.fromUid,
              type: 'answer',
              payload: { type: 'answer', sdp: answer.sdp ?? '' },
            });
          } else if (signal.type === 'answer') {
            const sdp = typeof signal.payload.sdp === 'string' ? signal.payload.sdp : '';
            if (!sdp) return;
            await entry.peer.setRemoteDescription(
              new RTCSessionDescription({ type: 'answer', sdp })
            );
            entry.remoteDescriptionSet = true;
            const queued = entry.candidateQueue.splice(0);
            for (const cand of queued) {
              await entry.peer.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
            }
          } else if (signal.type === 'candidate') {
            const candStr = typeof signal.payload.candidate === 'string' ? signal.payload.candidate : '';
            if (!candStr) return;
            const candidatePayload = {
              candidate: candStr,
              sdpMid: typeof signal.payload.sdpMid === 'string' ? signal.payload.sdpMid : null,
              sdpMLineIndex:
                typeof signal.payload.sdpMLineIndex === 'number'
                  ? signal.payload.sdpMLineIndex
                  : null,
            };
            if (!entry.remoteDescriptionSet) {
              entry.candidateQueue.push(candidatePayload);
            } else {
              await entry.peer.addIceCandidate(new RTCIceCandidate(candidatePayload)).catch(() => {});
            }
          }
        } catch (sigErr) {
          console.warn('[WatchTogether WebRTC] signal handling error', sigErr);
        } finally {
          void deleteWatchSignal(roomId, signal.id);
        }
      })();
    });

    return () => {
      unsubPeers();
      unsubSignals();
    };
  }, [createOrGetPeerEntry, roomId, sendOfferToPeer, user?.uid, voiceJoined]);

  // Send Chat Message
  const handleSendMessage = useCallback(async () => {
    const text = chatText.trim();
    if (!text || !user || !roomId) return;
    setSendingMsg(true);
    setChatText('');
    try {
      await sendWatchRoomMessage(
        roomId,
        {
          uid: user.uid,
          displayName: profile?.displayName || user.displayName || 'User',
          photoUrl: profile?.photoUrl || user.photoURL,
        },
        { text, type: 'text' }
      );
    } catch (err: unknown) {
      const errorMsg = err instanceof Error ? err.message : 'Failed to send message';
      Alert.alert('Message Error', errorMsg);
    } finally {
      setSendingMsg(false);
    }
  }, [chatText, user, roomId, profile]);

  // Send Quick Reaction
  const handleSendReaction = useCallback(
    async (emoji: string) => {
      if (!user || !roomId) return;
      triggerReactionAnimation(emoji);
      try {
        await sendWatchRoomMessage(
          roomId,
          {
            uid: user.uid,
            displayName: profile?.displayName || user.displayName || 'User',
            photoUrl: profile?.photoUrl || user.photoURL,
          },
          { reaction: emoji, type: 'reaction' }
        );
      } catch {
        // Ignore reaction broadcast failures
      }
    },
    [user, roomId, profile, triggerReactionAnimation]
  );

  const requestWatchMediaPermissions = useCallback(async (withVideo: boolean) => {
    if (Platform.OS !== 'android') return true;
    const perms = withVideo
      ? [PermissionsAndroid.PERMISSIONS.RECORD_AUDIO, PermissionsAndroid.PERMISSIONS.CAMERA]
      : [PermissionsAndroid.PERMISSIONS.RECORD_AUDIO];
    const results = await PermissionsAndroid.requestMultiple(perms);
    const audioOk = results[PermissionsAndroid.PERMISSIONS.RECORD_AUDIO] === PermissionsAndroid.RESULTS.GRANTED;
    const cameraOk = !withVideo || results[PermissionsAndroid.PERMISSIONS.CAMERA] === PermissionsAndroid.RESULTS.GRANTED;
    return audioOk && cameraOk;
  }, []);

  // Toggle Voice / Video Media
  const handleToggleVoiceParty = useCallback(async () => {
    if (!user || !roomId) return;
    if (voiceJoined) {
      cleanupVoiceParty();
      return;
    }

    try {
      const granted = await requestWatchMediaPermissions(false);
      if (!granted) {
        Alert.alert('Microphone Permission', 'Allow microphone access to talk while watching.');
        return;
      }
      const stream = (await mediaDevices.getUserMedia({
        audio: true,
        video: false,
      })) as MediaStream;
      localStreamRef.current = stream;
      voiceJoinedRef.current = true;
      setLocalStream(stream);
      setVoiceJoined(true);
      setIsMuted(false);
      try {
        InCallManager.start({ media: 'video' });
        InCallManager.setForceSpeakerphoneOn(true);
      } catch {
        // Ignore audio routing errors
      }
      await joinWatchVoiceParty(
        roomId,
        {
          uid: user.uid,
          displayName: profile?.displayName || user.displayName || 'User',
          photoUrl: profile?.photoUrl || user.photoURL,
        },
        { audioEnabled: true, videoEnabled: false }
      );
    } catch {
      cleanupVoiceParty();
      Alert.alert(
        'Microphone Permission',
        'Could not access microphone. Please enable audio permissions in settings to talk while watching.'
      );
    }
  }, [cleanupVoiceParty, profile, requestWatchMediaPermissions, roomId, user, voiceJoined]);

  const handleToggleMute = useCallback(() => {
    if (!localStream || !roomId || !user) return;
    const nextMuted = !isMuted;
    localStream.getAudioTracks().forEach((t) => {
      t.enabled = !nextMuted;
    });
    setIsMuted(nextMuted);
    void updateWatchVoiceMediaState(roomId, user.uid, { audioEnabled: !nextMuted }).catch(() => {});
  }, [isMuted, localStream, roomId, user]);

  const handleToggleCamera = useCallback(async () => {
    if (!user || !roomId) return;

    if (!voiceJoined) {
      try {
        const granted = await requestWatchMediaPermissions(true);
        if (!granted) {
          Alert.alert('Permissions Needed', 'Allow camera and microphone access to video chat.');
          return;
        }
        const stream = (await mediaDevices.getUserMedia({
          audio: true,
          video: {
            facingMode: 'user',
            width: { ideal: 640 },
            height: { ideal: 480 },
          },
        })) as MediaStream;
        localStreamRef.current = stream;
        voiceJoinedRef.current = true;
        setLocalStream(stream);
        setVoiceJoined(true);
        setIsCameraOn(true);
        setIsMuted(false);
        try {
          InCallManager.start({ media: 'video' });
          InCallManager.setForceSpeakerphoneOn(true);
        } catch {
          // Ignore
        }
        await joinWatchVoiceParty(
          roomId,
          {
            uid: user.uid,
            displayName: profile?.displayName || user.displayName || 'User',
            photoUrl: profile?.photoUrl || user.photoURL,
          },
          { audioEnabled: true, videoEnabled: true }
        );
      } catch {
        cleanupVoiceParty();
        Alert.alert('Camera Permission', 'Could not access camera for video overlay.');
      }
      return;
    }

    if (isCameraOn) {
      localStreamRef.current?.getVideoTracks().forEach((t) => {
        t.enabled = false;
        t.stop();
        localStreamRef.current?.removeTrack(t);
      });
      setIsCameraOn(false);
      void updateWatchVoiceMediaState(roomId, user.uid, { videoEnabled: false }).catch(() => {});
    } else {
      try {
        const granted = await requestWatchMediaPermissions(true);
        if (!granted) {
          Alert.alert('Camera Permission', 'Allow camera access to turn on video.');
          return;
        }
        const videoStream = (await mediaDevices.getUserMedia({
          audio: false,
          video: {
            facingMode: 'user',
            width: { ideal: 640 },
            height: { ideal: 480 },
          },
        })) as MediaStream;
        const videoTrack = videoStream.getVideoTracks()[0];
        if (videoTrack && localStreamRef.current) {
          localStreamRef.current.addTrack(videoTrack);
          setLocalStream(localStreamRef.current);
          setIsCameraOn(true);
          // Renegotiate peers so remote participants receive the new video track
          peersRef.current.forEach((entry, remoteUid) => {
            const videoSender = entry.peer
              .getSenders()
              .find((sender) => sender.track?.kind === 'video');
            if (videoSender) {
              void videoSender.replaceTrack(videoTrack).catch(() => {});
            } else if (localStreamRef.current) {
              entry.peer.addTrack(videoTrack, localStreamRef.current);
              void sendOfferToPeer(remoteUid, entry);
            }
          });
          await updateWatchVoiceMediaState(roomId, user.uid, { videoEnabled: true });
        }
      } catch {
        Alert.alert('Camera Permission', 'Could not enable camera.');
      }
    }
  }, [
    cleanupVoiceParty,
    isCameraOn,
    profile,
    requestWatchMediaPermissions,
    roomId,
    sendOfferToPeer,
    user,
    voiceJoined,
  ]);

  // Playback Control Handlers
  const handleTogglePlayback = useCallback(async () => {
    if (!room || !user || !canControl) {
      if (!canControl) {
        Alert.alert('Controller Locked', 'Only the room host can control playback in this party.');
      }
      return;
    }

    const nextPlaying = !room.playbackState.isPlaying;
    try {
      await updatePlaybackState(roomId, user.uid, {
        isPlaying: nextPlaying,
        currentTime: localCurrentTime,
      });
    } catch (err: unknown) {
      const errorMsg = err instanceof Error ? err.message : 'Failed to update playback';
      Alert.alert('Playback Error', errorMsg);
    }
  }, [room, user, canControl, roomId, localCurrentTime]);

  const handleSeekRelative = useCallback(
    async (secondsDelta: number) => {
      if (!room || !user || !canControl) return;
      const targetTime = Math.max(0, localCurrentTime + secondsDelta);
      setLocalCurrentTime(targetTime);

      // Notify web player if active
      if (webViewRef.current) {
        webViewRef.current.injectJavaScript(
          `if (window.handleRNCommand) { window.handleRNCommand({ action: 'seek', time: ${targetTime} }); } true;`
        );
      }

      try {
        await updatePlaybackState(roomId, user.uid, {
          currentTime: targetTime,
          isPlaying: room.playbackState.isPlaying,
        });
      } catch {
        // Non-fatal seek error
      }
    },
    [room, user, canControl, localCurrentTime, roomId]
  );

  // Sync Remote Playback State to YouTube WebView
  useEffect(() => {
    if (!room || room.sourceType !== 'youtube' || !webViewRef.current) return;

    const remoteState = room.playbackState;
    const now = Date.now();
    if (now - lastSyncTimeRef.current < 800) return; // Debounce rapid sync updates
    lastSyncTimeRef.current = now;

    const action = remoteState.isPlaying ? 'play' : 'pause';
    webViewRef.current.injectJavaScript(
      `if (window.handleRNCommand) {
        window.handleRNCommand({ action: '${action}' });
        if (typeof player !== 'undefined' && player.getCurrentTime) {
          var cur = player.getCurrentTime();
          if (Math.abs(cur - ${remoteState.currentTime}) > 2.0) {
            window.handleRNCommand({ action: 'seek', time: ${remoteState.currentTime} });
          }
        }
      } true;`
    );
  }, [room]);

  // Native Video Player (for direct Drive URLs, Local R2 Files, direct Web URLs)
  const nativeVideoPlayer = useVideoPlayer(
    isNativePlayerSource && resolvedNativeUrl ? resolvedNativeUrl : null,
    (player) => {
      player.loop = false;
      if (room?.playbackState.isPlaying) {
        player.play();
      } else {
        player.pause();
      }
    }
  );

  // Sync Native Player with Firestore PlaybackState
  useEffect(() => {
    if (!isNativePlayerSource || !nativeVideoPlayer || !room) return;

    const remoteState = room.playbackState;
    if (remoteState.isPlaying && !nativeVideoPlayer.playing) {
      nativeVideoPlayer.play();
    } else if (!remoteState.isPlaying && nativeVideoPlayer.playing) {
      nativeVideoPlayer.pause();
    }

    const drift = remoteState.currentTime - nativeVideoPlayer.currentTime;
    if (Math.abs(drift) > 2.0) {
      nativeVideoPlayer.seekBy(drift);
    }
  }, [room, isNativePlayerSource, nativeVideoPlayer]);

  // Leave / Close Room
  const handleExitRoom = useCallback(() => {
    if (!room || !user) {
      router.back();
      return;
    }

    if (isHost) {
      Alert.alert(
        'Close Watch Party?',
        'You are the host. Closing the room will end the watch party for all participants.',
        [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'End Party',
            style: 'destructive',
            onPress: async () => {
              cleanupVoiceParty();
              try {
                await closeWatchRoom(roomId, user.uid);
              } catch {
                // Ignore delete errors
              }
              router.replace('/(tabs)/together' as any);
            },
          },
        ]
      );
    } else {
      Alert.alert('Leave Watch Party?', 'Are you sure you want to leave this watch party?', [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Leave',
          onPress: async () => {
            cleanupVoiceParty();
            try {
              await leaveWatchRoom(roomId, user.uid);
            } catch {
              // Ignore leave errors
            }
            router.replace('/(tabs)/together' as any);
          },
        },
      ]);
    }
  }, [cleanupVoiceParty, room, user, isHost, roomId, router]);

  // Invite Friends Modal
  const openInviteModal = useCallback(() => {
    if (!user) return;
    void getFriends(user.uid)
      .then((fList) => {
        // Exclude friends who are already participants
        const filtered = fList.filter((f) => !room?.participantUids.includes(f.uid));
        setFriends(filtered);
        setSelectedFriends([]);
        setInviteModalVisible(true);
      })
      .catch(() => {
        setFriends([]);
        setInviteModalVisible(true);
      });
  }, [user, room?.participantUids]);

  const handleSendInvites = useCallback(async () => {
    if (selectedFriends.length === 0 || !roomId) return;
    setInviting(true);
    try {
      await inviteFriendsToWatchRoom(
        roomId,
        selectedFriends,
        profile?.displayName || user?.displayName || undefined
      );
      Alert.alert('Invitations Sent! 🚀', 'Your friends have been invited to this watch party.');
      setInviteModalVisible(false);
    } catch (err: unknown) {
      const errorMsg = err instanceof Error ? err.message : 'Failed to send invites';
      Alert.alert('Invite Error', errorMsg);
    } finally {
      setInviting(false);
    }
  }, [selectedFriends, roomId, profile, user]);

  // HTML content for YouTube iframe
  const youtubeHtml = useMemo(() => {
    if (!youtubeVideoId) return '';
    return `<!DOCTYPE html>
<html>
<head>
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no">
  <style>
    body, html { margin: 0; padding: 0; width: 100%; height: 100%; background-color: #000; overflow: hidden; }
    #player { width: 100%; height: 100%; }
  </style>
</head>
<body>
  <div id="player"></div>
  <script src="https://www.youtube.com/iframe_api"></script>
  <script>
    var player;
    function onYouTubeIframeAPIReady() {
      player = new YT.Player('player', {
        height: '100%',
        width: '100%',
        videoId: '${youtubeVideoId}',
        playerVars: {
          autoplay: 0,
          controls: 1,
          modestbranding: 1,
          rel: 0,
          playsinline: 1,
          fs: 1,
          origin: 'https://rocket.app'
        },
        events: {
          'onReady': onPlayerReady,
          'onStateChange': onPlayerStateChange
        }
      });
    }

    function onPlayerReady(event) {
      window.ReactNativeWebView.postMessage(JSON.stringify({
        type: 'ready',
        duration: player.getDuration()
      }));
    }

    function onPlayerStateChange(event) {
      var state = event.data;
      var isPlaying = (state === YT.PlayerState.PLAYING);
      var isPaused = (state === YT.PlayerState.PAUSED);
      var currentTime = player.getCurrentTime ? player.getCurrentTime() : 0;
      
      window.ReactNativeWebView.postMessage(JSON.stringify({
        type: 'stateChange',
        state: state,
        isPlaying: isPlaying,
        isPaused: isPaused,
        currentTime: currentTime
      }));
    }

    setInterval(function() {
      if (player && player.getPlayerState && player.getPlayerState() === YT.PlayerState.PLAYING) {
        window.ReactNativeWebView.postMessage(JSON.stringify({
          type: 'timeUpdate',
          currentTime: player.getCurrentTime()
        }));
      }
    }, 1000);

    window.handleRNCommand = function(cmd) {
      if (!player) return;
      if (cmd.action === 'play') {
        player.playVideo();
      } else if (cmd.action === 'pause') {
        player.pauseVideo();
      } else if (cmd.action === 'seek') {
        player.seekTo(cmd.time, true);
      }
    };
  </script>
</body>
</html>`;
  }, [youtubeVideoId]);

  // Handle messages from YouTube WebView
  const handleWebViewMessage = useCallback(
    (event: { nativeEvent: { data: string } }) => {
      try {
        const data = JSON.parse(event.nativeEvent.data);
        if (data.type === 'timeUpdate' && typeof data.currentTime === 'number') {
          setLocalCurrentTime(Math.round(data.currentTime));
        } else if (data.type === 'stateChange') {
          if (typeof data.currentTime === 'number') {
            setLocalCurrentTime(Math.round(data.currentTime));
          }
          if (canControl && user && room) {
            // Update Firestore if user initiated play/pause
            if (data.isPlaying !== room.playbackState.isPlaying) {
              void updatePlaybackState(roomId, user.uid, {
                isPlaying: data.isPlaying,
                currentTime: Math.round(data.currentTime || 0),
              });
            }
          }
        }
      } catch {
        // Ignore unparseable webview messages
      }
    },
    [canControl, user, room, roomId]
  );

  if (loading) {
    return (
      <RocketScreen style={styles.loadingScreen}>
        <ActivityIndicator size="large" color={colors.primaryAccent} />
        <RocketText style={styles.loadingText}>Connecting to watch party...</RocketText>
      </RocketScreen>
    );
  }

  if (error || !room) {
    return (
      <RocketScreen style={styles.errorScreen}>
        <Ionicons name="alert-circle-outline" size={56} color={colors.highlight} />
        <RocketText style={styles.errorTitle}>Watch Party Ended</RocketText>
        <RocketText style={styles.errorSubtext}>
          {error || 'This watch party is no longer active or could not be found.'}
        </RocketText>
        <RocketButton
          label="Back to Together"
          variant="primary"
          onPress={() => router.replace('/(tabs)/together' as any)}
          style={styles.backButton}
        />
      </RocketScreen>
    );
  }

  const sourceConfig = WATCH_SOURCE_CONFIG[room.sourceType];

  return (
    <RocketScreen style={styles.container}>
      {/* Top Header */}
      <View style={[styles.header, { paddingTop: insets.top + SpacingScale.sm }]}>
        <RocketIconButton
          glyph="✕"
          size="md"
          variant="ghost"
          onPress={handleExitRoom}
          accessibilityLabel="Exit Room"
        />
        <View style={styles.headerCenter}>
          <RocketText style={styles.headerTitle} numberOfLines={1}>
            {room.title}
          </RocketText>
          <View style={styles.headerSubrow}>
            <View
              style={[
                styles.sourceIndicatorDot,
                { backgroundColor: sourceConfig.badgeColor },
              ]}
            />
            <RocketText style={styles.headerSourceText}>
              {sourceConfig.name} • {room.participantUids.length} watching
            </RocketText>
          </View>
        </View>
        <RocketIconButton
          glyph="＋"
          size="md"
          variant="ghost"
          onPress={openInviteModal}
          accessibilityLabel="Invite Friends"
        />
      </View>

      {/* Video Player Area */}
      <View style={styles.playerContainer}>
        {room.sourceType === 'youtube' && youtubeVideoId ? (
          <WebView
            ref={webViewRef}
            originWhitelist={['*']}
            source={{ html: youtubeHtml, baseUrl: 'https://rocket.app' }}
            style={styles.webViewPlayer}
            allowsInlineMediaPlayback
            mediaPlaybackRequiresUserAction={false}
            javaScriptEnabled
            domStorageEnabled
            onMessage={handleWebViewMessage}
          />
        ) : isNativePlayerSource ? (
          <VideoView
            player={nativeVideoPlayer}
            style={styles.nativeVideoPlayer}
            contentFit="contain"
            nativeControls={canControl}
          />
        ) : driveEmbedUrl ? (
          <View style={styles.webPortalContainer}>
            <WebView
              source={{ uri: driveEmbedUrl }}
              style={styles.webViewPlayer}
              allowsInlineMediaPlayback
              mediaPlaybackRequiresUserAction={false}
              javaScriptEnabled
              domStorageEnabled
            />
          </View>
        ) : (
          // Web Portal for DRM services: Netflix, Prime Video, Disney+ Hotstar
          <View style={styles.webPortalContainer}>
            <WebView
              source={{ uri: room.mediaUrl || sourceConfig.portalUrl || 'https://google.com' }}
              style={styles.webViewPlayer}
              allowsInlineMediaPlayback
              javaScriptEnabled
              domStorageEnabled
            />
          </View>
        )}

        {/* Active Remote Voice / Video Peers Overlay */}
        {voiceJoined && voicePeers.filter((p) => p.uid !== user?.uid).length > 0 && (
          <View pointerEvents="box-none" style={styles.remotePeersStrip}>
            {voicePeers
              .filter((p) => p.uid !== user?.uid)
              .map((peer) => {
                const stream = remoteStreams[peer.uid];
                const hasVideo = peer.videoEnabled && !!stream;
                if (hasVideo && stream) {
                  return (
                    <View key={peer.uid} style={styles.remoteCameraPip}>
                      <RTCView
                        streamURL={stream.toURL()}
                        style={styles.cameraPipView}
                        objectFit="cover"
                      />
                      <View style={styles.cameraPipBadge}>
                        <RocketText numberOfLines={1} style={styles.cameraPipBadgeText}>
                          {peer.displayName.split(' ')[0]}
                        </RocketText>
                      </View>
                    </View>
                  );
                }
                return (
                  <View key={peer.uid} style={styles.remoteVoiceBadge}>
                    <Ionicons
                      name={peer.audioEnabled ? 'mic' : 'mic-off'}
                      size={12}
                      color={peer.audioEnabled ? '#10B981' : '#EF4444'}
                    />
                    <RocketText numberOfLines={1} style={styles.remoteVoiceBadgeText}>
                      {peer.displayName.split(' ')[0]}
                    </RocketText>
                  </View>
                );
              })}
          </View>
        )}

        {/* Floating Local Camera Pip if enabled */}
        {isCameraOn && localStream && (
          <View style={styles.cameraPip}>
            <RTCView
              streamURL={localStream.toURL()}
              style={styles.cameraPipView}
              mirror
              objectFit="cover"
            />
            <View style={styles.cameraPipBadge}>
              <RocketText style={styles.cameraPipBadgeText}>You</RocketText>
            </View>
          </View>
        )}

        {/* Floating Emoji Reactions Layer */}
        <View pointerEvents="none" style={styles.floatingReactionsContainer}>
          {floatingReactions.map((item) => (
            <FloatingEmojiBubble
              key={item.id}
              emoji={item.emoji}
              xOffset={item.xOffset}
              onComplete={() => removeFloatingReaction(item.id)}
            />
          ))}
        </View>
      </View>

      {/* Synced Control Bar */}
      <View style={[styles.controlBar, { backgroundColor: colors.surfaceSecondary }]}>
        <View style={styles.controlStatusRow}>
          <View style={styles.syncStatusBadge}>
            <View
              style={[
                styles.syncPulseDot,
                {
                  backgroundColor: room.playbackState.isPlaying
                    ? colors.success
                    : colors.textSecondary,
                },
              ]}
            />
            <RocketText style={styles.syncStatusText}>
              {room.playbackState.isPlaying ? 'LIVE SYNC' : 'PAUSED'}
            </RocketText>
          </View>

          <RocketText style={styles.controllerModeIndicator}>
            {room.controllerMode === 'host_only'
              ? isHost
                ? '👑 Host Controls'
                : '👑 Host Only'
              : '👥 Open Controls'}
          </RocketText>
        </View>

        {/* Scrubber / Control Buttons */}
        <View style={styles.controlButtonsRow}>
          <Pressable
            disabled={!canControl}
            onPress={() => handleSeekRelative(-10)}
            style={[styles.playbackActionButton, !canControl && styles.disabledButton]}
          >
            <Ionicons name="play-back" size={20} color={canControl ? colors.text : colors.textMuted} />
            <RocketText style={styles.playbackActionLabel}>-10s</RocketText>
          </Pressable>

          <Pressable
            disabled={!canControl}
            onPress={handleTogglePlayback}
            style={[
              styles.playPauseMainButton,
              { backgroundColor: canControl ? colors.primaryAccent : colors.surfaceElevated },
            ]}
          >
            <Ionicons
              name={room.playbackState.isPlaying ? 'pause' : 'play'}
              size={24}
              color="#FFF"
            />
          </Pressable>

          <Pressable
            disabled={!canControl}
            onPress={() => handleSeekRelative(10)}
            style={[styles.playbackActionButton, !canControl && styles.disabledButton]}
          >
            <Ionicons name="play-forward" size={20} color={canControl ? colors.text : colors.textMuted} />
            <RocketText style={styles.playbackActionLabel}>+10s</RocketText>
          </Pressable>

          {/* Voice & Video Party Quick Toggle */}
          <View style={styles.voiceControlsDivider} />

          <Pressable
            onPress={handleToggleVoiceParty}
            style={[
              styles.voicePartyButton,
              voiceJoined && { backgroundColor: 'rgba(16, 185, 129, 0.25)', borderColor: '#10B981' },
            ]}
          >
            <Ionicons
              name={voiceJoined ? (isMuted ? 'mic-off' : 'mic') : 'call-outline'}
              size={20}
              color={voiceJoined ? (isMuted ? colors.highlight : colors.success) : colors.text}
            />
          </Pressable>

          {voiceJoined && (
            <Pressable onPress={handleToggleMute} style={styles.voicePartySubButton}>
              <Ionicons
                name={isMuted ? 'mic-off' : 'mic'}
                size={18}
                color={isMuted ? colors.highlight : colors.text}
              />
            </Pressable>
          )}

          <Pressable
            onPress={handleToggleCamera}
            style={[
              styles.voicePartySubButton,
              isCameraOn && { backgroundColor: 'rgba(16, 185, 129, 0.22)' },
            ]}
          >
            <Ionicons
              name={isCameraOn ? 'videocam' : 'videocam-off-outline'}
              size={18}
              color={isCameraOn ? colors.success : colors.textSecondary}
            />
          </Pressable>
        </View>
      </View>

      {/* Tabs Row: Live Chat vs Watch Party Info */}
      <View style={styles.tabsRow}>
        <Pressable
          onPress={() => setActiveTab('chat')}
          style={[styles.tabButton, activeTab === 'chat' && styles.activeTabButton]}
        >
          <Ionicons
            name="chatbubble-ellipses-outline"
            size={18}
            color={activeTab === 'chat' ? colors.primaryAccent : colors.textSecondary}
          />
          <RocketText
            style={[styles.tabButtonText, activeTab === 'chat' && styles.activeTabText]}
          >
            Party Chat ({messages.length})
          </RocketText>
        </Pressable>

        <Pressable
          onPress={() => setActiveTab('party')}
          style={[styles.tabButton, activeTab === 'party' && styles.activeTabButton]}
        >
          <Ionicons
            name="people-outline"
            size={18}
            color={activeTab === 'party' ? colors.primaryAccent : colors.textSecondary}
          />
          <RocketText
            style={[styles.tabButtonText, activeTab === 'party' && styles.activeTabText]}
          >
            Watchers ({room.participantUids.length})
          </RocketText>
        </Pressable>
      </View>

      {/* Main Bottom Section: Chat or Participants */}
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={styles.bottomSection}
        keyboardVerticalOffset={Platform.OS === 'ios' ? 10 : 0}
      >
        {activeTab === 'chat' ? (
          <View style={styles.chatContainer}>
            <FlatList
              data={messages}
              keyExtractor={(item) => item.id}
              inverted={false}
              contentContainerStyle={styles.messagesList}
              renderItem={({ item }) => {
                if (item.type === 'system') {
                  return (
                    <View style={styles.systemMessageBadge}>
                      <RocketText style={styles.systemMessageText}>{item.text}</RocketText>
                    </View>
                  );
                }

                if (item.type === 'reaction') {
                  return (
                    <View style={styles.reactionMessageRow}>
                      <RocketAvatar
                        source={item.senderPhotoUrl || undefined}
                        name={item.senderName}
                        size="xs"
                      />
                      <RocketText style={styles.reactionSenderName}>
                        {item.senderName}:
                      </RocketText>
                      <RocketText style={styles.reactionEmojiBadge}>{item.reaction}</RocketText>
                    </View>
                  );
                }

                const isMe = item.senderUid === user?.uid;
                return (
                  <View style={[styles.chatMessageRow, isMe && styles.chatMessageRowMe]}>
                    {!isMe && (
                      <RocketAvatar
                        source={item.senderPhotoUrl || undefined}
                        name={item.senderName}
                        size="xs"
                      />
                    )}
                    <View
                      style={[
                        styles.chatBubble,
                        isMe
                          ? [styles.chatBubbleMe, { backgroundColor: colors.primaryAccent }]
                          : [styles.chatBubbleOther, { backgroundColor: colors.surfaceSecondary }],
                      ]}
                    >
                      {!isMe && (
                        <RocketText style={styles.chatSenderName}>{item.senderName}</RocketText>
                      )}
                      <RocketText style={styles.chatMessageText}>{item.text}</RocketText>
                    </View>
                  </View>
                );
              }}
            />

            {/* Quick Emoji Reaction Row */}
            <View style={styles.quickReactionsRow}>
              {QUICK_REACTIONS.map((emoji) => (
                <Pressable
                  key={emoji}
                  onPress={() => handleSendReaction(emoji)}
                  style={styles.quickReactionChip}
                >
                  <RocketText style={styles.quickReactionEmoji}>{emoji}</RocketText>
                </Pressable>
              ))}
            </View>

            {/* Chat Input Bar */}
            <View style={[styles.chatInputRow, { paddingBottom: Math.max(insets.bottom, 12) }]}>
              <TextInput
                style={[
                  styles.chatTextInput,
                  {
                    backgroundColor: colors.surfaceSecondary,
                    color: colors.text,
                    borderColor: colors.borderSubtle,
                  },
                ]}
                placeholder="Say something to the room..."
                placeholderTextColor={colors.textMuted}
                value={chatText}
                onChangeText={setChatText}
                onSubmitEditing={handleSendMessage}
                returnKeyType="send"
              />
              <Pressable
                disabled={!chatText.trim() || sendingMsg}
                onPress={handleSendMessage}
                style={[
                  styles.sendButton,
                  {
                    backgroundColor: chatText.trim()
                      ? colors.primaryAccent
                      : colors.surfaceElevated,
                  },
                ]}
              >
                {sendingMsg ? (
                  <ActivityIndicator size="small" color="#FFF" />
                ) : (
                  <Ionicons name="arrow-up" size={18} color="#FFF" />
                )}
              </Pressable>
            </View>
          </View>
        ) : (
          // Watchers & Party Info
          <ScrollView contentContainerStyle={styles.partyInfoContainer}>
            <RocketCard style={styles.partyInfoCard}>
              <RocketText style={styles.partyCardTitle}>Host</RocketText>
              <View style={styles.hostRow}>
                <RocketAvatar
                  source={room.hostPhotoUrl || undefined}
                  name={room.hostName}
                  size="md"
                />
                <View style={styles.hostInfo}>
                  <RocketText style={styles.hostDisplayName}>{room.hostName}</RocketText>
                  <RocketText style={styles.hostBadgeText}>Room Creator 👑</RocketText>
                </View>
              </View>
            </RocketCard>

            <RocketCard style={styles.partyInfoCard}>
              <View style={styles.partyCardHeaderRow}>
                <RocketText style={styles.partyCardTitle}>
                  Participants ({room.participantUids.length})
                </RocketText>
                <RocketButton
                  label="Invite Friends"
                  variant="outline"
                  size="sm"
                  onPress={openInviteModal}
                />
              </View>

              <View style={styles.participantList}>
                {room.participantUids.map((uid) => {
                  const cached = participantProfiles[uid];
                  const isMe = uid === user?.uid;
                  const isRoomHost = uid === room.hostUid;
                  const displayName = isMe
                    ? `${profile?.displayName || 'You'} (You)`
                    : isRoomHost
                    ? `${cached?.displayName || room.hostName} (Host)`
                    : cached?.displayName || 'Rocket Friend';
                  const photoUrl = isMe
                    ? profile?.photoUrl || undefined
                    : isRoomHost
                    ? cached?.photoUrl || room.hostPhotoUrl || undefined
                    : cached?.photoUrl || undefined;
                  return (
                    <View key={uid} style={styles.participantItem}>
                      <RocketAvatar source={photoUrl} name={displayName} size="sm" />
                      <RocketText style={styles.participantName}>{displayName}</RocketText>
                    </View>
                  );
                })}
              </View>
            </RocketCard>
          </ScrollView>
        )}
      </KeyboardAvoidingView>

      {/* Invite Friends Modal */}
      <Modal
        visible={inviteModalVisible}
        animationType="slide"
        transparent
        onRequestClose={() => setInviteModalVisible(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={[styles.modalContent, { backgroundColor: colors.background }]}>
            <View style={styles.modalHeader}>
              <RocketText style={styles.modalTitle}>Invite Friends 🍿</RocketText>
              <RocketIconButton
                glyph="✕"
                size="sm"
                variant="ghost"
                onPress={() => setInviteModalVisible(false)}
                accessibilityLabel="Close"
              />
            </View>

            {friends.length === 0 ? (
              <View style={styles.noFriendsContainer}>
                <RocketText style={styles.noFriendsText}>
                  All your friends are already in the room, or you haven&apos;t added friends yet!
                </RocketText>
              </View>
            ) : (
              <FlatList
                data={friends}
                keyExtractor={(item) => item.uid}
                contentContainerStyle={styles.friendsList}
                renderItem={({ item }) => {
                  const isSelected = selectedFriends.includes(item.uid);
                  return (
                    <Pressable
                      onPress={() => {
                        setSelectedFriends((prev) =>
                          isSelected
                            ? prev.filter((id) => id !== item.uid)
                            : [...prev, item.uid]
                        );
                      }}
                      style={[
                        styles.friendItem,
                        isSelected && { backgroundColor: 'rgba(112, 82, 255, 0.15)' },
                      ]}
                    >
                      <RocketAvatar
                        source={item.photoUrl || undefined}
                        name={item.displayName}
                        size="md"
                      />
                      <View style={styles.friendInfo}>
                        <RocketText style={styles.friendName}>{item.displayName}</RocketText>
                        <RocketText style={styles.friendUsername}>@{item.username}</RocketText>
                      </View>
                      <Ionicons
                        name={isSelected ? 'checkmark-circle' : 'ellipse-outline'}
                        size={24}
                        color={isSelected ? colors.primaryAccent : colors.textMuted}
                      />
                    </Pressable>
                  );
                }}
              />
            )}

            <View style={styles.modalFooter}>
              <RocketButton
                label={inviting ? 'Inviting...' : `Invite Selected (${selectedFriends.length})`}
                variant="primary"
                disabled={selectedFriends.length === 0 || inviting}
                onPress={handleSendInvites}
              />
            </View>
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
  loadingScreen: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    gap: SpacingScale.md,
  },
  loadingText: {
    fontSize: 15,
    opacity: 0.8,
  },
  errorScreen: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: SpacingScale.xl,
    gap: SpacingScale.sm,
  },
  errorTitle: {
    fontSize: 20,
    fontWeight: '700',
    marginTop: SpacingScale.sm,
  },
  errorSubtext: {
    fontSize: 14,
    opacity: 0.7,
    textAlign: 'center',
  },
  backButton: {
    marginTop: SpacingScale.lg,
    minWidth: 180,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: SpacingScale.md,
    paddingBottom: SpacingScale.sm,
    gap: SpacingScale.sm,
  },
  headerCenter: {
    flex: 1,
    alignItems: 'center',
  },
  headerTitle: {
    fontSize: 16,
    fontWeight: '700',
  },
  headerSubrow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 2,
  },
  sourceIndicatorDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  headerSourceText: {
    fontSize: 11,
    opacity: 0.75,
  },
  playerContainer: {
    width: SCREEN_WIDTH,
    height: VIDEO_HEIGHT,
    backgroundColor: '#000',
    position: 'relative',
    overflow: 'hidden',
  },
  webViewPlayer: {
    width: SCREEN_WIDTH,
    height: VIDEO_HEIGHT,
    backgroundColor: '#000',
  },
  nativeVideoPlayer: {
    width: SCREEN_WIDTH,
    height: VIDEO_HEIGHT,
  },
  webPortalContainer: {
    width: SCREEN_WIDTH,
    height: VIDEO_HEIGHT,
  },
  cameraPip: {
    position: 'absolute',
    top: 12,
    right: 12,
    width: 90,
    height: 120,
    borderRadius: Radius.md,
    overflow: 'hidden',
    borderWidth: 2,
    borderColor: '#7052FF',
    backgroundColor: '#1E1E2E',
    zIndex: 10,
  },
  cameraPipView: {
    width: '100%',
    height: '100%',
  },
  cameraPipBadge: {
    position: 'absolute',
    bottom: 4,
    left: 4,
    backgroundColor: 'rgba(0,0,0,0.6)',
    paddingHorizontal: 4,
    borderRadius: 4,
  },
  cameraPipBadgeText: {
    fontSize: 9,
    color: '#FFF',
    fontWeight: '600',
  },
  remotePeersStrip: {
    position: 'absolute',
    top: 12,
    left: 12,
    right: 112,
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    zIndex: 12,
  },
  remoteCameraPip: {
    width: 78,
    height: 104,
    borderRadius: Radius.md,
    overflow: 'hidden',
    borderWidth: 1.5,
    borderColor: '#10B981',
    backgroundColor: '#1E1E2E',
  },
  remoteVoiceBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'rgba(15, 23, 42, 0.8)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.18)',
    borderRadius: Radius.full,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  remoteVoiceBadgeText: {
    fontSize: 10,
    color: '#FFF',
    fontWeight: '600',
    maxWidth: 72,
  },
  floatingReactionsContainer: {
    ...StyleSheet.absoluteFill,
    zIndex: 20,
  },
  floatingBubble: {
    position: 'absolute',
    bottom: 20,
    backgroundColor: 'rgba(255, 255, 255, 0.18)',
    borderRadius: 24,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.3)',
  },
  floatingEmojiText: {
    fontSize: 32,
  },
  controlBar: {
    paddingHorizontal: SpacingScale.md,
    paddingVertical: SpacingScale.xs,
    gap: SpacingScale.xs,
  },
  controlStatusRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  syncStatusBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  syncPulseDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  syncStatusText: {
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.5,
  },
  controllerModeIndicator: {
    fontSize: 11,
    fontWeight: '600',
    opacity: 0.8,
  },
  controlButtonsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: SpacingScale.md,
  },
  playbackActionButton: {
    alignItems: 'center',
    padding: SpacingScale.xs,
  },
  disabledButton: {
    opacity: 0.3,
  },
  playbackActionLabel: {
    fontSize: 10,
    opacity: 0.7,
    marginTop: 2,
  },
  playPauseMainButton: {
    width: 44,
    height: 44,
    borderRadius: 22,
    justifyContent: 'center',
    alignItems: 'center',
  },
  voiceControlsDivider: {
    width: 1,
    height: 24,
    backgroundColor: 'rgba(255,255,255,0.15)',
    marginHorizontal: SpacingScale.xs,
  },
  voicePartyButton: {
    width: 38,
    height: 38,
    borderRadius: 19,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: 'rgba(255,255,255,0.08)',
    borderWidth: 1,
    borderColor: 'transparent',
  },
  voicePartySubButton: {
    width: 32,
    height: 32,
    borderRadius: 16,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: 'rgba(255,255,255,0.06)',
  },
  tabsRow: {
    flexDirection: 'row',
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: 'rgba(255,255,255,0.1)',
  },
  tabButton: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: SpacingScale.sm,
    gap: 6,
    borderBottomWidth: 2,
    borderBottomColor: 'transparent',
  },
  activeTabButton: {
    borderBottomColor: '#7052FF',
  },
  tabButtonText: {
    fontSize: 13,
    fontWeight: '600',
    opacity: 0.6,
  },
  activeTabText: {
    opacity: 1,
    color: '#7052FF',
  },
  bottomSection: {
    flex: 1,
  },
  chatContainer: {
    flex: 1,
  },
  messagesList: {
    padding: SpacingScale.md,
    gap: SpacingScale.sm,
  },
  systemMessageBadge: {
    alignSelf: 'center',
    backgroundColor: 'rgba(255,255,255,0.08)',
    paddingHorizontal: SpacingScale.md,
    paddingVertical: 4,
    borderRadius: Radius.full,
    marginVertical: 4,
  },
  systemMessageText: {
    fontSize: 11,
    opacity: 0.8,
  },
  reactionMessageRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    alignSelf: 'flex-start',
  },
  reactionSenderName: {
    fontSize: 11,
    opacity: 0.6,
  },
  reactionEmojiBadge: {
    fontSize: 16,
  },
  chatMessageRow: {
    flexDirection: 'row',
    gap: SpacingScale.xs,
    alignItems: 'flex-end',
    maxWidth: '85%',
  },
  chatMessageRowMe: {
    alignSelf: 'flex-end',
    flexDirection: 'row-reverse',
  },
  chatBubble: {
    paddingHorizontal: SpacingScale.md,
    paddingVertical: SpacingScale.xs + 2,
    borderRadius: Radius.lg,
  },
  chatBubbleMe: {
    borderBottomRightRadius: Radius.xs,
  },
  chatBubbleOther: {
    borderBottomLeftRadius: Radius.xs,
  },
  chatSenderName: {
    fontSize: 10,
    fontWeight: '700',
    opacity: 0.7,
    marginBottom: 2,
  },
  chatMessageText: {
    fontSize: 13,
    color: '#FFF',
  },
  quickReactionsRow: {
    flexDirection: 'row',
    justifyContent: 'space-around',
    paddingVertical: 6,
    paddingHorizontal: SpacingScale.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: 'rgba(255,255,255,0.08)',
  },
  quickReactionChip: {
    padding: 6,
    borderRadius: 16,
    backgroundColor: 'rgba(255,255,255,0.05)',
  },
  quickReactionEmoji: {
    fontSize: 20,
  },
  chatInputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: SpacingScale.md,
    paddingTop: SpacingScale.xs,
    gap: SpacingScale.sm,
  },
  chatTextInput: {
    flex: 1,
    height: 40,
    borderRadius: Radius.full,
    paddingHorizontal: SpacingScale.md,
    fontSize: 13,
    borderWidth: 1,
  },
  sendButton: {
    width: 36,
    height: 36,
    borderRadius: 18,
    justifyContent: 'center',
    alignItems: 'center',
  },
  partyInfoContainer: {
    padding: SpacingScale.md,
    gap: SpacingScale.md,
  },
  partyInfoCard: {
    padding: SpacingScale.md,
    gap: SpacingScale.sm,
  },
  partyCardHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  partyCardTitle: {
    fontSize: 15,
    fontWeight: '700',
  },
  hostRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SpacingScale.sm,
    marginTop: SpacingScale.xs,
  },
  hostInfo: {
    flex: 1,
  },
  hostDisplayName: {
    fontSize: 14,
    fontWeight: '700',
  },
  hostBadgeText: {
    fontSize: 11,
    color: '#FFD700',
    marginTop: 2,
  },
  participantList: {
    gap: SpacingScale.sm,
    marginTop: SpacingScale.xs,
  },
  participantItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SpacingScale.sm,
  },
  participantName: {
    fontSize: 13,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.65)',
    justifyContent: 'flex-end',
  },
  modalContent: {
    height: '65%',
    borderTopLeftRadius: Radius.xl,
    borderTopRightRadius: Radius.xl,
    padding: SpacingScale.md,
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingBottom: SpacingScale.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: 'rgba(255,255,255,0.1)',
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: '700',
  },
  noFriendsContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: SpacingScale.xl,
  },
  noFriendsText: {
    textAlign: 'center',
    fontSize: 14,
    opacity: 0.7,
  },
  friendsList: {
    paddingVertical: SpacingScale.sm,
    gap: SpacingScale.sm,
  },
  friendItem: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: SpacingScale.sm,
    borderRadius: Radius.md,
    gap: SpacingScale.sm,
  },
  friendInfo: {
    flex: 1,
  },
  friendName: {
    fontSize: 14,
    fontWeight: '600',
  },
  friendUsername: {
    fontSize: 12,
    opacity: 0.6,
  },
  modalFooter: {
    paddingTop: SpacingScale.sm,
  },
});
