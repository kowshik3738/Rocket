import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
} from 'firebase/firestore';

import { db } from '@/lib/firebase';
import { dispatchPushNotification } from './notification-service';
import { UserProfile } from './user-service';

export type WatchSourceType =
  | 'youtube'
  | 'drive'
  | 'local_file'
  | 'video_url'
  | 'netflix'
  | 'prime'
  | 'hotstar';

export type ControllerMode = 'host_only' | 'everyone';

export interface WatchPlaybackState {
  isPlaying: boolean;
  currentTime: number; // in seconds
  playbackRate: number; // 1.0, 1.25, 1.5, etc.
  updatedAt: Timestamp | null;
  updatedBy: string;
}

export interface WatchRoom {
  id: string;
  title: string;
  hostUid: string;
  hostName: string;
  hostPhotoUrl?: string | null;
  sourceType: WatchSourceType;
  mediaUrl: string;
  mediaTitle?: string;
  playbackState: WatchPlaybackState;
  controllerMode: ControllerMode;
  participantUids: string[];
  invitedUids: string[];
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
  isCallActive?: boolean;
}

export interface WatchRoomMessage {
  id: string;
  senderUid: string;
  senderName: string;
  senderPhotoUrl?: string | null;
  text?: string;
  type: 'text' | 'reaction' | 'system';
  reaction?: string;
  createdAt: Timestamp | null;
}

export interface CreateWatchRoomOptions {
  hostUser: UserProfile;
  title: string;
  sourceType: WatchSourceType;
  mediaUrl: string;
  mediaTitle?: string;
  controllerMode?: ControllerMode;
  invitedUids?: string[];
}

export const WATCH_SOURCE_CONFIG: Record<
  WatchSourceType,
  {
    name: string;
    icon: string;
    badgeColor: string;
    description: string;
    placeholder: string;
    isNativePlayer: boolean;
    isWebPortal: boolean;
    portalUrl?: string;
  }
> = {
  youtube: {
    name: 'YouTube',
    icon: 'logo-youtube',
    badgeColor: '#FF0000',
    description: 'Watch YouTube videos and music streams with synchronized playback.',
    placeholder: 'https://youtube.com/watch?v=... or Video ID',
    isNativePlayer: false,
    isWebPortal: false,
  },
  netflix: {
    name: 'Netflix',
    icon: 'film-outline',
    badgeColor: '#E50914',
    description: 'Sync controls while each friend watches on their Netflix account.',
    placeholder: 'https://www.netflix.com/watch/...',
    isNativePlayer: false,
    isWebPortal: true,
    portalUrl: 'https://www.netflix.com',
  },
  prime: {
    name: 'Prime Video',
    icon: 'play-outline',
    badgeColor: '#00A8E1',
    description: 'Watch Amazon Prime movies and series synchronized.',
    placeholder: 'https://www.primevideo.com/detail/...',
    isNativePlayer: false,
    isWebPortal: true,
    portalUrl: 'https://www.primevideo.com',
  },
  hotstar: {
    name: 'Disney+ Hotstar',
    icon: 'star-outline',
    badgeColor: '#123B7A',
    description: 'Sync live matches, movies, and Disney+ series.',
    placeholder: 'https://www.hotstar.com/...',
    isNativePlayer: false,
    isWebPortal: true,
    portalUrl: 'https://www.hotstar.com',
  },
  drive: {
    name: 'Google Drive / Direct URL',
    icon: 'cloud-outline',
    badgeColor: '#0F9D58',
    description: 'Stream MP4, WebM, HLS video from Google Drive or any public link.',
    placeholder: 'Direct video URL (https://...mp4)',
    isNativePlayer: true,
    isWebPortal: false,
  },
  local_file: {
    name: 'Local / Cloud Video',
    icon: 'folder-outline',
    badgeColor: '#7052FF',
    description: 'Pick a video from your device or Rocket Cloud to watch together.',
    placeholder: 'Choose local video file',
    isNativePlayer: true,
    isWebPortal: false,
  },
  video_url: {
    name: 'Web Video Stream',
    icon: 'globe-outline',
    badgeColor: '#208AEF',
    description: 'Watch online video streams or custom media links.',
    placeholder: 'https://example.com/video.mp4',
    isNativePlayer: true,
    isWebPortal: false,
  },
};

/**
 * Extracts YouTube video ID from various YouTube URL formats.
 */
export function extractGoogleDriveFileId(url: string): string | null {
  const trimmed = url.trim();
  if (!trimmed || !/drive\.google\.com/i.test(trimmed)) return null;
  const pathMatch = trimmed.match(/\/file\/d\/([a-zA-Z0-9_-]+)/);
  if (pathMatch) return pathMatch[1];
  const queryMatch = trimmed.match(/[?&]id=([a-zA-Z0-9_-]+)/);
  if (queryMatch) return queryMatch[1];
  return null;
}

export function extractYouTubeId(urlOrId: string): string | null {
  const trimmed = urlOrId.trim();
  if (!trimmed) return null;

  // Direct 11-char ID
  if (/^[a-zA-Z0-9_-]{11}$/.test(trimmed)) {
    return trimmed;
  }

  // URLs like:
  // - https://www.youtube.com/watch?v=dQw4w9WgXcQ
  // - https://youtu.be/dQw4w9WgXcQ
  // - https://www.youtube.com/embed/dQw4w9WgXcQ
  // - https://m.youtube.com/watch?v=dQw4w9WgXcQ
  const match = trimmed.match(
    /(?:youtu\.be\/|youtube\.com\/(?:embed\/|v\/|watch\?v=|watch\?.+&v=))([\w-]{11})/
  );
  return match ? match[1] : null;
}

/**
 * Creates a new Watch Together Room.
 */
export async function createWatchRoom(options: CreateWatchRoomOptions): Promise<string> {
  const roomRef = doc(collection(db, 'watchRooms'));
  const roomId = roomRef.id;

  const now = serverTimestamp();
  const roomData = {
    id: roomId,
    title: options.title.trim() || 'Watch Party 🍿',
    hostUid: options.hostUser.uid,
    hostName: options.hostUser.displayName,
    hostPhotoUrl: options.hostUser.photoUrl ?? null,
    sourceType: options.sourceType,
    mediaUrl: options.mediaUrl.trim(),
    mediaTitle: options.mediaTitle?.trim() ?? '',
    playbackState: {
      isPlaying: false,
      currentTime: 0,
      playbackRate: 1.0,
      updatedAt: now,
      updatedBy: options.hostUser.uid,
    },
    controllerMode: options.controllerMode || 'host_only',
    participantUids: [options.hostUser.uid],
    invitedUids: options.invitedUids || [],
    createdAt: now,
    updatedAt: now,
    isCallActive: false,
  };

  await setDoc(roomRef, roomData);

  // Post initial system welcome message
  const welcomeRef = doc(collection(db, 'watchRooms', roomId, 'messages'));
  await setDoc(welcomeRef, {
    senderUid: 'system',
    senderName: 'Rocket',
    senderPhotoUrl: null,
    text: `🍿 ${options.hostUser.displayName} created the watch party!`,
    type: 'system',
    createdAt: now,
  });

  // Notify invited friends
  if (options.invitedUids && options.invitedUids.length > 0) {
    options.invitedUids.forEach((friendUid) => {
      void dispatchPushNotification({
        recipientUid: friendUid,
        kind: 'social',
        title: '🍿 Watch Party Invite!',
        body: `${options.hostUser.displayName} invited you to watch ${options.title || 'together'}!`,
        data: {
          type: 'watch_party_invite',
          roomId,
        },
      }).catch(() => {});
    });
  }

  return roomId;
}

/**
 * Subscribes to real-time updates of a Watch Room document.
 */
export function subscribeToWatchRoom(
  roomId: string,
  onRoom: (room: WatchRoom | null) => void,
  onError?: (error: Error) => void
): () => void {
  const roomRef = doc(db, 'watchRooms', roomId);
  return onSnapshot(
    roomRef,
    (snap) => {
      if (!snap.exists()) {
        onRoom(null);
        return;
      }
      const data = snap.data();
      onRoom({
        id: snap.id,
        title: data.title || 'Watch Room',
        hostUid: data.hostUid,
        hostName: data.hostName,
        hostPhotoUrl: data.hostPhotoUrl ?? null,
        sourceType: data.sourceType || 'youtube',
        mediaUrl: data.mediaUrl || '',
        mediaTitle: data.mediaTitle || '',
        playbackState: {
          isPlaying: data.playbackState?.isPlaying === true,
          currentTime: Number(data.playbackState?.currentTime || 0),
          playbackRate: Number(data.playbackState?.playbackRate || 1.0),
          updatedAt: (data.playbackState?.updatedAt as Timestamp | undefined) ?? null,
          updatedBy: data.playbackState?.updatedBy || data.hostUid,
        },
        controllerMode: data.controllerMode || 'host_only',
        participantUids: Array.isArray(data.participantUids) ? data.participantUids : [],
        invitedUids: Array.isArray(data.invitedUids) ? data.invitedUids : [],
        createdAt: (data.createdAt as Timestamp | undefined) ?? null,
        updatedAt: (data.updatedAt as Timestamp | undefined) ?? null,
        isCallActive: data.isCallActive === true,
      });
    },
    onError
  );
}

/**
 * Subscribes to active watch rooms the current user can view/join
 * (rooms where user is participant, invited, or host).
 */
export function subscribeToActiveWatchRooms(
  userUid: string,
  onRooms: (rooms: WatchRoom[]) => void,
  onError?: (error: Error) => void
): () => void {
  const roomsQuery = query(
    collection(db, 'watchRooms'),
    orderBy('createdAt', 'desc'),
    limit(20)
  );

  return onSnapshot(
    roomsQuery,
    (snapshot) => {
      const rooms: WatchRoom[] = [];
      snapshot.forEach((docSnap) => {
        const data = docSnap.data();
        const participantUids: string[] = Array.isArray(data.participantUids) ? data.participantUids : [];
        const invitedUids: string[] = Array.isArray(data.invitedUids) ? data.invitedUids : [];

        // Allow if user is host, participant, or invited
        if (
          data.hostUid === userUid ||
          participantUids.includes(userUid) ||
          invitedUids.includes(userUid)
        ) {
          rooms.push({
            id: docSnap.id,
            title: data.title || 'Watch Room',
            hostUid: data.hostUid,
            hostName: data.hostName,
            hostPhotoUrl: data.hostPhotoUrl ?? null,
            sourceType: data.sourceType || 'youtube',
            mediaUrl: data.mediaUrl || '',
            mediaTitle: data.mediaTitle || '',
            playbackState: {
              isPlaying: data.playbackState?.isPlaying === true,
              currentTime: Number(data.playbackState?.currentTime || 0),
              playbackRate: Number(data.playbackState?.playbackRate || 1.0),
              updatedAt: (data.playbackState?.updatedAt as Timestamp | undefined) ?? null,
              updatedBy: data.playbackState?.updatedBy || data.hostUid,
            },
            controllerMode: data.controllerMode || 'host_only',
            participantUids,
            invitedUids,
            createdAt: (data.createdAt as Timestamp | undefined) ?? null,
            updatedAt: (data.updatedAt as Timestamp | undefined) ?? null,
            isCallActive: data.isCallActive === true,
          });
        }
      });
      onRooms(rooms);
    },
    onError
  );
}

/**
 * Joins an existing Watch Room.
 */
export async function joinWatchRoom(
  roomId: string,
  user: { uid: string; displayName: string; photoUrl?: string | null }
): Promise<void> {
  const roomRef = doc(db, 'watchRooms', roomId);

  await runTransaction(db, async (tx) => {
    const snap = await tx.get(roomRef);
    if (!snap.exists()) throw new Error('Room not found.');
    const data = snap.data();
    const currentParticipants: string[] = Array.isArray(data.participantUids) ? data.participantUids : [];

    if (!currentParticipants.includes(user.uid)) {
      currentParticipants.push(user.uid);
      tx.update(roomRef, {
        participantUids: currentParticipants,
        updatedAt: serverTimestamp(),
      });

      // Post join message
      const msgRef = doc(collection(db, 'watchRooms', roomId, 'messages'));
      tx.set(msgRef, {
        senderUid: user.uid,
        senderName: user.displayName,
        senderPhotoUrl: user.photoUrl ?? null,
        text: `${user.displayName} joined the watch party 👋`,
        type: 'system',
        createdAt: serverTimestamp(),
      });
    }
  });
}

/**
 * Leaves a Watch Room.
 */
export async function leaveWatchRoom(roomId: string, userUid: string): Promise<void> {
  const roomRef = doc(db, 'watchRooms', roomId);

  await runTransaction(db, async (tx) => {
    const snap = await tx.get(roomRef);
    if (!snap.exists()) return;
    const data = snap.data();
    const currentParticipants: string[] = Array.isArray(data.participantUids) ? data.participantUids : [];

    const updated = currentParticipants.filter((id) => id !== userUid);
    if (updated.length === 0 && data.hostUid === userUid) {
      // Last participant and host left: remove room
      tx.delete(roomRef);
    } else {
      tx.update(roomRef, {
        participantUids: updated,
        updatedAt: serverTimestamp(),
      });
    }
  });
}

/**
 * Updates playback state (Play/Pause/Seek/Rate).
 */
export async function updatePlaybackState(
  roomId: string,
  userUid: string,
  updates: Partial<Omit<WatchPlaybackState, 'updatedAt' | 'updatedBy'>>
): Promise<void> {
  const roomRef = doc(db, 'watchRooms', roomId);
  const snap = await getDoc(roomRef);
  if (!snap.exists()) return;

  const data = snap.data();
  // Authorization check
  if (data.controllerMode === 'host_only' && data.hostUid !== userUid) {
    throw new Error('Only the room host can control playback.');
  }

  const current = data.playbackState || {};
  await updateDoc(roomRef, {
    'playbackState.isPlaying': updates.isPlaying ?? current.isPlaying ?? false,
    'playbackState.currentTime': updates.currentTime ?? current.currentTime ?? 0,
    'playbackState.playbackRate': updates.playbackRate ?? current.playbackRate ?? 1.0,
    'playbackState.updatedAt': serverTimestamp(),
    'playbackState.updatedBy': userUid,
    updatedAt: serverTimestamp(),
  });
}

/**
 * Invites friends to the watch room.
 */
export async function inviteFriendsToWatchRoom(
  roomId: string,
  friendUids: string[],
  inviterName?: string
): Promise<void> {
  if (friendUids.length === 0) return;
  const roomRef = doc(db, 'watchRooms', roomId);

  let roomTitle = 'a watch party';
  await runTransaction(db, async (tx) => {
    const snap = await tx.get(roomRef);
    if (!snap.exists()) return;
    const data = snap.data();
    roomTitle = data.title || roomTitle;
    const currentInvited: string[] = Array.isArray(data.invitedUids) ? data.invitedUids : [];
    const merged = Array.from(new Set([...currentInvited, ...friendUids]));
    tx.update(roomRef, {
      invitedUids: merged,
      updatedAt: serverTimestamp(),
    });
  });

  friendUids.forEach((friendUid) => {
    void dispatchPushNotification({
      recipientUid: friendUid,
      kind: 'social',
      title: '🍿 Watch Party Invite!',
      body: `${inviterName || 'A friend'} invited you to join ${roomTitle}!`,
      data: {
        type: 'watch_party_invite',
        roomId,
      },
    }).catch(() => {});
  });
}

/**
 * Sends a real-time chat message or animated emoji reaction into the room.
 */
export async function sendWatchRoomMessage(
  roomId: string,
  user: { uid: string; displayName: string; photoUrl?: string | null },
  payload: { text?: string; reaction?: string; type?: 'text' | 'reaction' }
): Promise<void> {
  const msgRef = doc(collection(db, 'watchRooms', roomId, 'messages'));
  await setDoc(msgRef, {
    senderUid: user.uid,
    senderName: user.displayName,
    senderPhotoUrl: user.photoUrl ?? null,
    text: payload.text?.trim() || '',
    reaction: payload.reaction || null,
    type: payload.type || (payload.reaction ? 'reaction' : 'text'),
    createdAt: serverTimestamp(),
  });
}

/**
 * Subscribes to in-room chat messages and floating emoji reactions.
 */
export function subscribeToWatchRoomMessages(
  roomId: string,
  onMessages: (messages: WatchRoomMessage[]) => void,
  onError?: (error: Error) => void
): () => void {
  const msgQuery = query(
    collection(db, 'watchRooms', roomId, 'messages'),
    orderBy('createdAt', 'asc'),
    limit(100)
  );

  return onSnapshot(
    msgQuery,
    (snapshot) => {
      const messages: WatchRoomMessage[] = [];
      snapshot.forEach((docSnap) => {
        const data = docSnap.data();
        messages.push({
          id: docSnap.id,
          senderUid: data.senderUid,
          senderName: data.senderName,
          senderPhotoUrl: data.senderPhotoUrl ?? null,
          text: data.text ?? '',
          type: data.type || 'text',
          reaction: data.reaction ?? undefined,
          createdAt: (data.createdAt as Timestamp | undefined) ?? null,
        });
      });
      onMessages(messages);
    },
    onError
  );
}

/**
 * Deletes/Closes a Watch Room (Host only).
 */
export async function closeWatchRoom(roomId: string, userUid: string): Promise<void> {
  const roomRef = doc(db, 'watchRooms', roomId);
  const snap = await getDoc(roomRef);
  if (!snap.exists()) return;

  if (snap.data().hostUid !== userUid) {
    throw new Error('Only the room host can end this watch party.');
  }

  // Delete messages, voicePeers, and host's signals safely
  const [msgSnap, peerSnap, incomingSigSnap, outgoingSigSnap] = await Promise.all([
    getDocs(collection(db, 'watchRooms', roomId, 'messages')).catch(() => null),
    getDocs(collection(db, 'watchRooms', roomId, 'voicePeers')).catch(() => null),
    getDocs(query(collection(db, 'watchRooms', roomId, 'signals'), where('toUid', '==', userUid))).catch(() => null),
    getDocs(query(collection(db, 'watchRooms', roomId, 'signals'), where('fromUid', '==', userUid))).catch(() => null),
  ]);
  await Promise.all([
    ...(msgSnap?.docs.map((d) => deleteDoc(d.ref).catch(() => {})) ?? []),
    ...(peerSnap?.docs.map((d) => deleteDoc(d.ref).catch(() => {})) ?? []),
    ...(incomingSigSnap?.docs.map((d) => deleteDoc(d.ref).catch(() => {})) ?? []),
    ...(outgoingSigSnap?.docs.map((d) => deleteDoc(d.ref).catch(() => {})) ?? []),
  ]);

  // Delete room
  await deleteDoc(roomRef);
}

export interface WatchVoicePeer {
  uid: string;
  displayName: string;
  photoUrl?: string | null;
  audioEnabled: boolean;
  videoEnabled: boolean;
  joinedAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface WatchSignalMessage {
  id: string;
  fromUid: string;
  toUid: string;
  type: 'offer' | 'answer' | 'candidate';
  payload: Record<string, unknown>;
  createdAt: Timestamp | null;
}

export async function joinWatchVoiceParty(
  roomId: string,
  user: { uid: string; displayName: string; photoUrl?: string | null },
  media: { audioEnabled: boolean; videoEnabled: boolean }
): Promise<void> {
  const peerRef = doc(db, 'watchRooms', roomId, 'voicePeers', user.uid);
  const now = serverTimestamp();
  await setDoc(peerRef, {
    uid: user.uid,
    displayName: user.displayName || 'Rocket User',
    photoUrl: user.photoUrl ?? null,
    audioEnabled: media.audioEnabled,
    videoEnabled: media.videoEnabled,
    joinedAt: now,
    updatedAt: now,
  });
}

export async function updateWatchVoiceMediaState(
  roomId: string,
  uid: string,
  media: { audioEnabled?: boolean; videoEnabled?: boolean }
): Promise<void> {
  const peerRef = doc(db, 'watchRooms', roomId, 'voicePeers', uid);
  const snap = await getDoc(peerRef);
  if (!snap.exists()) return;
  const current = snap.data();
  await updateDoc(peerRef, {
    audioEnabled: media.audioEnabled ?? Boolean(current.audioEnabled),
    videoEnabled: media.videoEnabled ?? Boolean(current.videoEnabled),
    updatedAt: serverTimestamp(),
  });
}

export async function leaveWatchVoiceParty(roomId: string, uid: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'watchRooms', roomId, 'voicePeers', uid));
  } catch {
    // Ignore if already removed or room closed
  }
  try {
    const [incomingSnap, outgoingSnap] = await Promise.all([
      getDocs(query(collection(db, 'watchRooms', roomId, 'signals'), where('toUid', '==', uid))),
      getDocs(query(collection(db, 'watchRooms', roomId, 'signals'), where('fromUid', '==', uid))),
    ]);
    await Promise.all([
      ...incomingSnap.docs.map((d) => deleteDoc(d.ref).catch(() => {})),
      ...outgoingSnap.docs.map((d) => deleteDoc(d.ref).catch(() => {})),
    ]);
  } catch {
    // Ignore cleanup errors
  }
}

export function subscribeToWatchVoicePeers(
  roomId: string,
  onPeers: (peers: WatchVoicePeer[]) => void,
  onError?: (error: Error) => void
): () => void {
  const peersQuery = query(collection(db, 'watchRooms', roomId, 'voicePeers'), limit(50));
  return onSnapshot(
    peersQuery,
    (snapshot) => {
      const peers: WatchVoicePeer[] = [];
      snapshot.forEach((docSnap) => {
        const data = docSnap.data();
        peers.push({
          uid: (data.uid as string) || docSnap.id,
          displayName: (data.displayName as string) || 'Friend',
          photoUrl: (data.photoUrl as string | null | undefined) ?? null,
          audioEnabled: data.audioEnabled !== false,
          videoEnabled: data.videoEnabled === true,
          joinedAt: (data.joinedAt as Timestamp | undefined) ?? null,
          updatedAt: (data.updatedAt as Timestamp | undefined) ?? null,
        });
      });
      onPeers(peers);
    },
    onError
  );
}

export async function sendWatchSignal(
  roomId: string,
  signal: {
    fromUid: string;
    toUid: string;
    type: 'offer' | 'answer' | 'candidate';
    payload: Record<string, unknown>;
  }
): Promise<void> {
  await addDoc(collection(db, 'watchRooms', roomId, 'signals'), {
    fromUid: signal.fromUid,
    toUid: signal.toUid,
    type: signal.type,
    payload: signal.payload,
    createdAt: serverTimestamp(),
  });
}

export function subscribeToIncomingWatchSignals(
  roomId: string,
  myUid: string,
  onSignal: (signal: WatchSignalMessage) => void,
  onError?: (error: Error) => void
): () => void {
  const signalsQuery = query(
    collection(db, 'watchRooms', roomId, 'signals'),
    where('toUid', '==', myUid),
    limit(150)
  );
  return onSnapshot(
    signalsQuery,
    (snapshot) => {
      snapshot.docChanges().forEach((change) => {
        if (change.type !== 'added') return;
        const data = change.doc.data();
        if (
          typeof data.fromUid !== 'string' ||
          typeof data.toUid !== 'string' ||
          (data.type !== 'offer' && data.type !== 'answer' && data.type !== 'candidate')
        ) {
          return;
        }
        onSignal({
          id: change.doc.id,
          fromUid: data.fromUid,
          toUid: data.toUid,
          type: data.type,
          payload: (data.payload as Record<string, unknown>) || {},
          createdAt: (data.createdAt as Timestamp | undefined) ?? null,
        });
      });
    },
    onError
  );
}

export async function deleteWatchSignal(roomId: string, signalId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'watchRooms', roomId, 'signals', signalId));
  } catch {
    // Ignore if already deleted
  }
}
