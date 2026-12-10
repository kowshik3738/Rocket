import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useRocket } from './store';
import {
  ControllerMode,
  IncomingWatchInvite,
  ServerWatchRoom,
  ServerWatchRoomSummary,
  WatchRoomMessage,
  WatchSourceType,
} from './types';

export interface FloatingReaction {
  id: string;
  emoji: string;
  senderName: string;
  leftPercent: number;
}

interface TogetherContextValue {
  connected: boolean;
  socketId: string | null;
  rooms: ServerWatchRoomSummary[];
  activeRoom: ServerWatchRoom | null;
  serverOffsetMs: number;
  incomingInvite: IncomingWatchInvite | null;
  floatingReactions: FloatingReaction[];
  lastPlaybackActor: string | null;
  localScreenStream: MediaStream | null;
  remoteScreenStream: MediaStream | null;
  isMicOn: boolean;
  remoteAudioStreams: Array<{ socketId: string; stream: MediaStream }>;
  dismissInvite: () => void;
  createRoom: (input: {
    title: string;
    sourceType: WatchSourceType;
    mediaUrl: string;
    mediaTitle: string;
    controllerMode: ControllerMode;
    invitedUids: string[];
  }) => void;
  joinRoom: (opts: { roomId?: string; code?: string }) => void;
  leaveRoom: () => void;
  endRoom: () => void;
  sendPlayback: (action: 'play' | 'pause' | 'seek' | 'rate' | 'sync_request', opts?: { currentTime?: number; playbackRate?: number }) => void;
  updateRoomSettings: (controllerMode: ControllerMode) => void;
  switchRoomSource: (sourceType: WatchSourceType, mediaUrl: string, mediaTitle: string) => void;
  addToQueue: (title: string, sourceType: WatchSourceType, mediaUrl: string) => void;
  playQueueItem: (itemId: string) => void;
  removeQueueItem: (itemId: string) => void;
  sendRoomChat: (text: string) => void;
  sendRoomReaction: (reaction: string) => void;
  inviteFriendsToRoom: (uids: string[]) => void;
  startScreenShare: () => Promise<boolean>;
  stopScreenShare: () => void;
  toggleMic: () => Promise<void>;
  uploadLocalVideo: (file: File, onProgress?: (pct: number) => void) => Promise<string>;
}

const TogetherContext = createContext<TogetherContextValue | null>(null);

const RTC_CONFIG: RTCConfiguration = {
  iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
};

export function TogetherProvider({ children }: { children: React.ReactNode }) {
  const { currentUser, showToast, openOrCreateConversation, sendDirectMessage } = useRocket();

  const [connected, setConnected] = useState(false);
  const [socketId, setSocketId] = useState<string | null>(null);
  const [rooms, setRooms] = useState<ServerWatchRoomSummary[]>([]);
  const [activeRoom, setActiveRoom] = useState<ServerWatchRoom | null>(null);
  const [serverOffsetMs, setServerOffsetMs] = useState(0);
  const [incomingInvite, setIncomingInvite] = useState<IncomingWatchInvite | null>(null);
  const [floatingReactions, setFloatingReactions] = useState<FloatingReaction[]>([]);
  const [lastPlaybackActor, setLastPlaybackActor] = useState<string | null>(null);

  // WebRTC state for live Screen Share & Voice
  const [localScreenStream, setLocalScreenStream] = useState<MediaStream | null>(null);
  const [remoteScreenStream, setRemoteScreenStream] = useState<MediaStream | null>(null);
  const [isMicOn, setIsMicOn] = useState(false);
  const [remoteAudioStreams, setRemoteAudioStreams] = useState<
    Array<{ socketId: string; stream: MediaStream }>
  >([]);

  const wsRef = useRef<WebSocket | null>(null);
  const activeRoomIdRef = useRef<string | null>(null);
  const socketIdRef = useRef<string | null>(null);
  const localScreenStreamRef = useRef<MediaStream | null>(null);
  const localMicStreamRef = useRef<MediaStream | null>(null);
  const screenPeersRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  const audioPeersRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  const pendingUrlCodeRef = useRef<string | null>(null);
  const currentUserRef = useRef(currentUser);
  const openOrCreateConversationRef = useRef(openOrCreateConversation);
  const sendDirectMessageRef = useRef(sendDirectMessage);

  currentUserRef.current = currentUser;
  openOrCreateConversationRef.current = openOrCreateConversation;
  sendDirectMessageRef.current = sendDirectMessage;
  activeRoomIdRef.current = activeRoom?.id ?? null;

  // Read optional ?room=CODE deep link on initial mount
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const code = params.get('room');
    if (code && code.trim()) {
      pendingUrlCodeRef.current = code.trim().toUpperCase();
    }
  }, []);

  const sendWs = useCallback((payload: Record<string, unknown>) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
    }
  }, []);

  const cleanupAllPeers = useCallback(() => {
    for (const pc of screenPeersRef.current.values()) pc.close();
    screenPeersRef.current.clear();
    for (const pc of audioPeersRef.current.values()) pc.close();
    audioPeersRef.current.clear();
    if (localScreenStreamRef.current) {
      localScreenStreamRef.current.getTracks().forEach((t) => t.stop());
      localScreenStreamRef.current = null;
      setLocalScreenStream(null);
    }
    if (localMicStreamRef.current) {
      localMicStreamRef.current.getTracks().forEach((t) => t.stop());
      localMicStreamRef.current = null;
      setIsMicOn(false);
    }
    setRemoteScreenStream(null);
    setRemoteAudioStreams([]);
  }, []);

  const spawnFloatingReaction = useCallback((emoji: string, senderName: string) => {
    const id = `fr-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const leftPercent = 12 + Math.floor(Math.random() * 76);
    setFloatingReactions((prev) => [...prev.slice(-14), { id, emoji, senderName, leftPercent }]);
    window.setTimeout(() => {
      setFloatingReactions((prev) => prev.filter((r) => r.id !== id));
    }, 2300);
  }, []);

  const createScreenSenderPeer = useCallback(
    async (roomId: string, targetSocketId: string, stream: MediaStream) => {
      const existing = screenPeersRef.current.get(targetSocketId);
      if (existing) existing.close();
      const pc = new RTCPeerConnection(RTC_CONFIG);
      screenPeersRef.current.set(targetSocketId, pc);

      stream.getTracks().forEach((track) => pc.addTrack(track, stream));

      pc.onicecandidate = (e) => {
        if (e.candidate) {
          sendWs({
            type: 'webrtc:signal',
            roomId,
            targetSocketId,
            kind: 'screen',
            signalType: 'ice',
            payload: e.candidate,
          });
        }
      };

      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      sendWs({
        type: 'webrtc:signal',
        roomId,
        targetSocketId,
        kind: 'screen',
        signalType: 'offer',
        payload: offer,
      });
    },
    [sendWs],
  );

  const createAudioSenderPeer = useCallback(
    async (roomId: string, targetSocketId: string, stream: MediaStream) => {
      const existing = audioPeersRef.current.get(targetSocketId);
      if (existing) existing.close();
      const pc = new RTCPeerConnection(RTC_CONFIG);
      audioPeersRef.current.set(targetSocketId, pc);

      stream.getTracks().forEach((track) => pc.addTrack(track, stream));

      pc.onicecandidate = (e) => {
        if (e.candidate) {
          sendWs({
            type: 'webrtc:signal',
            roomId,
            targetSocketId,
            kind: 'audio',
            signalType: 'ice',
            payload: e.candidate,
          });
        }
      };

      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      sendWs({
        type: 'webrtc:signal',
        roomId,
        targetSocketId,
        kind: 'audio',
        signalType: 'offer',
        payload: offer,
      });
    },
    [sendWs],
  );

  const handleWebRtcSignal = useCallback(
    async (msg: {
      roomId: string;
      fromSocketId: string;
      kind: 'screen' | 'audio';
      signalType: string;
      payload: unknown;
    }) => {
      const peerMap = msg.kind === 'audio' ? audioPeersRef.current : screenPeersRef.current;

      if (msg.signalType === 'request_stream') {
        if (msg.kind === 'screen' && localScreenStreamRef.current) {
          await createScreenSenderPeer(msg.roomId, msg.fromSocketId, localScreenStreamRef.current);
        }
        if (msg.kind === 'audio' && localMicStreamRef.current) {
          await createAudioSenderPeer(msg.roomId, msg.fromSocketId, localMicStreamRef.current);
        }
        return;
      }

      if (msg.signalType === 'offer') {
        const existing = peerMap.get(msg.fromSocketId);
        if (existing) existing.close();
        const pc = new RTCPeerConnection(RTC_CONFIG);
        peerMap.set(msg.fromSocketId, pc);

        pc.ontrack = (event) => {
          const [stream] = event.streams;
          if (!stream) return;
          if (msg.kind === 'screen') {
            setRemoteScreenStream(stream);
          } else {
            setRemoteAudioStreams((prev) => {
              const filtered = prev.filter((item) => item.socketId !== msg.fromSocketId);
              return [...filtered, { socketId: msg.fromSocketId, stream }];
            });
          }
        };

        pc.onicecandidate = (e) => {
          if (e.candidate) {
            sendWs({
              type: 'webrtc:signal',
              roomId: msg.roomId,
              targetSocketId: msg.fromSocketId,
              kind: msg.kind,
              signalType: 'ice',
              payload: e.candidate,
            });
          }
        };

        await pc.setRemoteDescription(new RTCSessionDescription(msg.payload as RTCSessionDescriptionInit));
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        sendWs({
          type: 'webrtc:signal',
          roomId: msg.roomId,
          targetSocketId: msg.fromSocketId,
          kind: msg.kind,
          signalType: 'answer',
          payload: answer,
        });
        return;
      }

      if (msg.signalType === 'answer') {
        const pc = peerMap.get(msg.fromSocketId);
        if (pc) {
          await pc.setRemoteDescription(new RTCSessionDescription(msg.payload as RTCSessionDescriptionInit));
        }
        return;
      }

      if (msg.signalType === 'ice') {
        const pc = peerMap.get(msg.fromSocketId);
        if (pc && msg.payload) {
          try {
            await pc.addIceCandidate(new RTCIceCandidate(msg.payload as RTCIceCandidateInit));
          } catch {
            // ignore stale candidate
          }
        }
      }
    },
    [createAudioSenderPeer, createScreenSenderPeer, sendWs],
  );

  // Connect WebSocket with automatic reconnection
  useEffect(() => {
    let disposed = false;
    let reconnectTimer: number | null = null;
    let attempt = 0;

    const connect = () => {
      if (disposed) return;
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(`${protocol}//${window.location.host}/ws/together`);
      wsRef.current = ws;

      ws.onopen = () => {
        attempt = 0;
        setConnected(true);
        const u = currentUserRef.current;
        sendWs({
          type: 'auth:hello',
          uid: u.uid,
          displayName: u.displayName,
          username: u.username,
        });
        if (activeRoomIdRef.current) {
          sendWs({ type: 'room:join', roomId: activeRoomIdRef.current });
        } else if (pendingUrlCodeRef.current) {
          const code = pendingUrlCodeRef.current;
          pendingUrlCodeRef.current = null;
          sendWs({ type: 'room:join', code });
        }
      };

      ws.onmessage = (event) => {
        let msg: Record<string, unknown>;
        try {
          msg = JSON.parse(String(event.data)) as Record<string, unknown>;
        } catch {
          return;
        }

        if (typeof msg.serverTime === 'number') {
          setServerOffsetMs(msg.serverTime - Date.now());
        }

        const type = msg.type;
        if (type === 'connected') {
          const sid = typeof msg.socketId === 'string' ? msg.socketId : null;
          socketIdRef.current = sid;
          setSocketId(sid);
          if (Array.isArray(msg.rooms)) {
            setRooms(msg.rooms as ServerWatchRoomSummary[]);
          }
          return;
        }

        if (type === 'rooms:list' && Array.isArray(msg.rooms)) {
          setRooms(msg.rooms as ServerWatchRoomSummary[]);
          return;
        }

        if ((type === 'room:created' || type === 'room:state') && msg.room) {
          const room = msg.room as ServerWatchRoom;
          setActiveRoom(room);

          if (type === 'room:created' && room.invitedUids.length > 0) {
            for (const uid of room.invitedUids) {
              if (uid === currentUserRef.current.uid) continue;
              const convId = openOrCreateConversationRef.current(uid);
              sendDirectMessageRef.current(convId, `Join my Watch Party: ${room.title}`, {
                watchInvite: {
                  roomId: room.id,
                  code: room.code,
                  title: room.title,
                  sourceType: room.sourceType,
                },
              });
            }
          }

          // If someone else in the room is sharing their screen and we don't have it yet, request their stream
          const sharer = room.participants.find(
            (p) => p.isSharingScreen && p.socketId !== socketIdRef.current,
          );
          if (sharer && !screenPeersRef.current.has(sharer.socketId)) {
            sendWs({
              type: 'webrtc:signal',
              roomId: room.id,
              targetSocketId: sharer.socketId,
              kind: 'screen',
              signalType: 'request_stream',
              payload: null,
            });
          } else if (!sharer) {
            setRemoteScreenStream(null);
          }

          // If we are sharing our screen, send offer to any newcomer we haven't connected to yet
          if (localScreenStreamRef.current) {
            for (const p of room.participants) {
              if (p.socketId !== socketIdRef.current && !screenPeersRef.current.has(p.socketId)) {
                void createScreenSenderPeer(room.id, p.socketId, localScreenStreamRef.current);
              }
            }
          }

          // If we have mic on, offer audio to newcomers
          if (localMicStreamRef.current) {
            for (const p of room.participants) {
              if (p.socketId !== socketIdRef.current && !audioPeersRef.current.has(p.socketId)) {
                void createAudioSenderPeer(room.id, p.socketId, localMicStreamRef.current);
              }
            }
          }
          return;
        }

        if (type === 'room:playback' && msg.playback) {
          const pb = msg.playback as ServerWatchRoom['playback'];
          const actor = typeof msg.actorName === 'string' ? msg.actorName : null;
          if (actor) setLastPlaybackActor(actor);
          setActiveRoom((prev) => {
            if (!prev || prev.id !== msg.roomId) return prev;
            return { ...prev, playback: pb };
          });
          return;
        }

        if (type === 'room:message' && msg.message) {
          const chatMsg = msg.message as WatchRoomMessage;
          setActiveRoom((prev) => {
            if (!prev || prev.id !== msg.roomId) return prev;
            if (prev.messages.some((m) => m.id === chatMsg.id)) return prev;
            return { ...prev, messages: [...prev.messages, chatMsg] };
          });
          return;
        }

        if (type === 'room:reaction' && msg.message) {
          const rxMsg = msg.message as WatchRoomMessage;
          if (rxMsg.reaction) {
            spawnFloatingReaction(rxMsg.reaction, rxMsg.senderName);
          }
          setActiveRoom((prev) => {
            if (!prev || prev.id !== msg.roomId) return prev;
            if (prev.messages.some((m) => m.id === rxMsg.id)) return prev;
            return { ...prev, messages: [...prev.messages, rxMsg] };
          });
          return;
        }

        if (type === 'room:ended') {
          cleanupAllPeers();
          setActiveRoom(null);
          showToast(typeof msg.reason === 'string' ? msg.reason : 'Watch party ended');
          return;
        }

        if (type === 'invite:received') {
          setIncomingInvite({
            id: `inv-${Date.now()}`,
            roomId: String(msg.roomId || ''),
            code: String(msg.code || ''),
            title: String(msg.title || 'Watch Party'),
            hostName: String(msg.hostName || 'A friend'),
            sourceType: (msg.sourceType as WatchSourceType) || 'youtube',
          });
          return;
        }

        if (type === 'webrtc:signal') {
          void handleWebRtcSignal({
            roomId: String(msg.roomId || ''),
            fromSocketId: String(msg.fromSocketId || ''),
            kind: msg.kind === 'audio' ? 'audio' : 'screen',
            signalType: String(msg.signalType || ''),
            payload: msg.payload,
          });
          return;
        }

        if (type === 'error' && typeof msg.message === 'string') {
          showToast(msg.message);
        }
      };

      ws.onclose = () => {
        setConnected(false);
        if (!disposed) {
          const delay = Math.min(8000, 1000 * 2 ** attempt);
          attempt += 1;
          reconnectTimer = window.setTimeout(connect, delay);
        }
      };
    };

    connect();
    return () => {
      disposed = true;
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      cleanupAllPeers();
      wsRef.current?.close();
    };
  }, [cleanupAllPeers, createAudioSenderPeer, createScreenSenderPeer, handleWebRtcSignal, sendWs, showToast, spawnFloatingReaction]);

  // Re-announce user identity whenever user switches profile / edits display name
  useEffect(() => {
    if (connected) {
      sendWs({
        type: 'auth:hello',
        uid: currentUser.uid,
        displayName: currentUser.displayName,
        username: currentUser.username,
      });
    }
  }, [connected, currentUser.uid, currentUser.displayName, currentUser.username, sendWs]);

  const stopScreenShare = useCallback(() => {
    if (localScreenStreamRef.current) {
      localScreenStreamRef.current.getTracks().forEach((t) => t.stop());
      localScreenStreamRef.current = null;
      setLocalScreenStream(null);
    }
    for (const pc of screenPeersRef.current.values()) pc.close();
    screenPeersRef.current.clear();
    if (activeRoomIdRef.current) {
      sendWs({
        type: 'room:media_status',
        roomId: activeRoomIdRef.current,
        isSharingScreen: false,
      });
    }
  }, [sendWs]);

  const startScreenShare = useCallback(async (): Promise<boolean> => {
    if (!navigator.mediaDevices?.getDisplayMedia) {
      showToast('Screen sharing is not supported in this browser.');
      return false;
    }
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: { ideal: 30, max: 60 } },
        audio: true,
      });
      localScreenStreamRef.current = stream;
      setLocalScreenStream(stream);

      const [videoTrack] = stream.getVideoTracks();
      if (videoTrack) {
        videoTrack.onended = () => stopScreenShare();
      }

      if (activeRoomIdRef.current) {
        sendWs({
          type: 'room:media_status',
          roomId: activeRoomIdRef.current,
          isSharingScreen: true,
        });
        if (activeRoom) {
          for (const p of activeRoom.participants) {
            if (p.socketId !== socketIdRef.current) {
              await createScreenSenderPeer(activeRoom.id, p.socketId, stream);
            }
          }
        }
      }
      showToast('Sharing live tab/screen with the room');
      return true;
    } catch {
      showToast('Screen share cancelled');
      return false;
    }
  }, [activeRoom, createScreenSenderPeer, sendWs, showToast, stopScreenShare]);

  const toggleMic = useCallback(async () => {
    if (localMicStreamRef.current) {
      localMicStreamRef.current.getTracks().forEach((t) => t.stop());
      localMicStreamRef.current = null;
      setIsMicOn(false);
      for (const pc of audioPeersRef.current.values()) pc.close();
      audioPeersRef.current.clear();
      if (activeRoomIdRef.current) {
        sendWs({ type: 'room:media_status', roomId: activeRoomIdRef.current, isMicOn: false });
      }
      return;
    }

    if (!navigator.mediaDevices?.getUserMedia) {
      showToast('Microphone is unavailable in this browser.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      localMicStreamRef.current = stream;
      setIsMicOn(true);
      if (activeRoomIdRef.current) {
        sendWs({ type: 'room:media_status', roomId: activeRoomIdRef.current, isMicOn: true });
        if (activeRoom) {
          for (const p of activeRoom.participants) {
            if (p.socketId !== socketIdRef.current) {
              await createAudioSenderPeer(activeRoom.id, p.socketId, stream);
            }
          }
        }
      }
      showToast('Room microphone live');
    } catch {
      showToast('Microphone permission denied');
    }
  }, [activeRoom, createAudioSenderPeer, sendWs, showToast]);

  const uploadLocalVideo = useCallback(
    (file: File, onProgress?: (pct: number) => void): Promise<string> => {
      return new Promise((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open('POST', '/api/together/upload');
        const ext = file.name.split('.').pop()?.toLowerCase() || '';
        const inferredMime =
          file.type && file.type.startsWith('video/')
            ? file.type
            : ext === 'webm'
              ? 'video/webm'
              : ext === 'ogg' || ext === 'ogv'
                ? 'video/ogg'
                : ext === 'mov'
                  ? 'video/quicktime'
                  : 'video/mp4';
        xhr.setRequestHeader('Content-Type', inferredMime);
        xhr.upload.onprogress = (e) => {
          if (e.lengthComputable && onProgress) {
            onProgress(Math.round((e.loaded / e.total) * 100));
          }
        };
        xhr.onload = () => {
          if (xhr.status >= 200 && xhr.status < 300) {
            try {
              const parsed = JSON.parse(xhr.responseText) as { url?: string };
              if (parsed.url) {
                resolve(parsed.url);
                return;
              }
            } catch {
              // fall through
            }
          }
          let errMsg = 'Could not upload video.';
          try {
            const parsed = JSON.parse(xhr.responseText) as { error?: string };
            if (parsed.error) errMsg = parsed.error;
          } catch {
            // ignore
          }
          reject(new Error(errMsg));
        };
        xhr.onerror = () => reject(new Error('Network error while uploading video.'));
        xhr.send(file);
      });
    },
    [],
  );

  const value = useMemo<TogetherContextValue>(
    () => ({
      connected,
      socketId,
      rooms,
      activeRoom,
      serverOffsetMs,
      incomingInvite,
      floatingReactions,
      lastPlaybackActor,
      localScreenStream,
      remoteScreenStream,
      isMicOn,
      remoteAudioStreams,
      dismissInvite: () => setIncomingInvite(null),
      createRoom: (input) => {
        sendWs({ type: 'room:create', ...input });
      },
      joinRoom: (opts) => {
        setIncomingInvite(null);
        sendWs({ type: 'room:join', ...opts });
      },
      leaveRoom: () => {
        cleanupAllPeers();
        if (activeRoomIdRef.current) {
          sendWs({ type: 'room:leave', roomId: activeRoomIdRef.current });
        }
        setActiveRoom(null);
      },
      endRoom: () => {
        cleanupAllPeers();
        if (activeRoomIdRef.current) {
          sendWs({ type: 'room:end', roomId: activeRoomIdRef.current });
        }
        setActiveRoom(null);
      },
      sendPlayback: (action, opts) => {
        if (!activeRoomIdRef.current) return;
        sendWs({
          type: 'room:playback',
          roomId: activeRoomIdRef.current,
          action,
          ...(opts || {}),
        });
      },
      updateRoomSettings: (controllerMode) => {
        if (!activeRoomIdRef.current) return;
        sendWs({ type: 'room:settings', roomId: activeRoomIdRef.current, controllerMode });
      },
      switchRoomSource: (sourceType, mediaUrl, mediaTitle) => {
        if (!activeRoomIdRef.current) return;
        sendWs({
          type: 'room:source',
          roomId: activeRoomIdRef.current,
          sourceType,
          mediaUrl,
          mediaTitle,
        });
      },
      addToQueue: (title, sourceType, mediaUrl) => {
        if (!activeRoomIdRef.current) return;
        sendWs({
          type: 'room:queue_add',
          roomId: activeRoomIdRef.current,
          title,
          sourceType,
          mediaUrl,
        });
      },
      playQueueItem: (itemId) => {
        if (!activeRoomIdRef.current) return;
        sendWs({ type: 'room:queue_play', roomId: activeRoomIdRef.current, itemId });
      },
      removeQueueItem: (itemId) => {
        if (!activeRoomIdRef.current) return;
        sendWs({ type: 'room:queue_remove', roomId: activeRoomIdRef.current, itemId });
      },
      sendRoomChat: (text) => {
        if (!activeRoomIdRef.current || !text.trim()) return;
        sendWs({ type: 'room:chat', roomId: activeRoomIdRef.current, text });
      },
      sendRoomReaction: (reaction) => {
        if (!activeRoomIdRef.current) return;
        sendWs({ type: 'room:reaction', roomId: activeRoomIdRef.current, reaction });
      },
      inviteFriendsToRoom: (uids) => {
        if (!activeRoom || uids.length === 0) return;
        sendWs({ type: 'room:invite', roomId: activeRoom.id, targetUids: uids });
        // Also drop an interactive Watch Party invite card into each invited friend's Rocket DM!
        for (const uid of uids) {
          const convId = openOrCreateConversation(uid);
          sendDirectMessage(convId, `Join my Watch Party: ${activeRoom.title}`, {
            watchInvite: {
              roomId: activeRoom.id,
              code: activeRoom.code,
              title: activeRoom.title,
              sourceType: activeRoom.sourceType,
            },
          });
        }
        showToast(
          `Invited ${uids.length} ${uids.length === 1 ? 'friend' : 'friends'} & sent chat invites`,
        );
      },
      startScreenShare,
      stopScreenShare,
      toggleMic,
      uploadLocalVideo,
    }),
    [
      connected,
      socketId,
      rooms,
      activeRoom,
      serverOffsetMs,
      incomingInvite,
      floatingReactions,
      lastPlaybackActor,
      localScreenStream,
      remoteScreenStream,
      isMicOn,
      remoteAudioStreams,
      sendWs,
      cleanupAllPeers,
      openOrCreateConversation,
      sendDirectMessage,
      showToast,
      startScreenShare,
      stopScreenShare,
      toggleMic,
      uploadLocalVideo,
    ],
  );

  return (
    <TogetherContext.Provider value={value}>
      {children}
      {/* Hidden audio elements for remote room voice participants */}
      {remoteAudioStreams.map(({ socketId: sid, stream }) => (
        <RemoteAudioPlayer key={sid} stream={stream} />
      ))}
    </TogetherContext.Provider>
  );
}

function RemoteAudioPlayer({ stream }: { stream: MediaStream }) {
  const ref = useRef<HTMLAudioElement>(null);
  useEffect(() => {
    if (ref.current) {
      ref.current.srcObject = stream;
    }
  }, [stream]);
  return <audio ref={ref} autoPlay playsInline className="hidden" />;
}

export function useTogether() {
  const ctx = useContext(TogetherContext);
  if (!ctx) throw new Error('useTogether must be used inside TogetherProvider');
  return ctx;
}
