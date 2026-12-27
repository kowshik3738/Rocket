import {
  addDoc,
  collection,
  doc,
  getDoc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { db } from './firebase';
import type { CallLogOutcome, DirectCallKind } from './types';

export interface FirestoreIncomingCall {
  callId: string;
  collectionName: 'calls' | 'videoCalls';
  conversationId: string;
  callerId: string;
  calleeId: string;
  kind: DirectCallKind;
  offerSdp: string;
  createdAtMs: number;
}

export interface FirestoreCallEndEvent {
  callId: string;
  kind: DirectCallKind;
  callerUid: string;
  calleeUid: string;
  outcome: CallLogOutcome;
  durationSec: number;
  reason: string;
  logOwnerUid: string;
}

export function getConversationIdForPair(uidA: string, uidB: string): string {
  return uidA < uidB ? `${uidA}_${uidB}` : `${uidB}_${uidA}`;
}

export function getCallCollection(kind: DirectCallKind): 'calls' | 'videoCalls' {
  return kind === 'video' ? 'videoCalls' : 'calls';
}

export function subscribeIncomingFirestoreCalls(
  myUid: string,
  onIncoming: (call: FirestoreIncomingCall) => void,
  onDismiss: (callId: string) => void,
): () => void {
  const unsubs: Array<() => void> = [];
  const seen = new Map<string, 'calls' | 'videoCalls'>();

  const attach = (collectionName: 'calls' | 'videoCalls', kind: DirectCallKind) => {
    const q = query(
      collection(db, collectionName),
      where('calleeId', '==', myUid),
      where('phase', '==', 'ringing'),
      limit(20),
    );
    unsubs.push(
      onSnapshot(
        q,
        (snap) => {
          const activeIds = new Set<string>();
          snap.forEach((docSnap) => {
            const d = docSnap.data();
            const createdAtMs =
              d.createdAt && typeof d.createdAt.toMillis === 'function'
                ? (d.createdAt.toMillis() as number)
                : Date.now();
            // Ignore only clearly stale ringing docs (> 5 min old), tolerating device clock skew
            if (Date.now() - createdAtMs > 300_000) return;
            activeIds.add(docSnap.id);
            if (!seen.has(docSnap.id)) {
              seen.set(docSnap.id, collectionName);
              onIncoming({
                callId: docSnap.id,
                collectionName,
                conversationId: String(d.conversationId || ''),
                callerId: String(d.callerId || ''),
                calleeId: String(d.calleeId || ''),
                kind,
                offerSdp: String(d.offerSdp || ''),
                createdAtMs,
              });
            }
          });
          // Only dismiss when the snapshot is authoritative (from server), never from a transient empty cache read
          if (!snap.metadata.fromCache) {
            for (const [id, col] of Array.from(seen.entries())) {
              if (col === collectionName && !activeIds.has(id)) {
                seen.delete(id);
                onDismiss(id);
              }
            }
          }
        },
        () => {
          // Ignore permission errors quietly (e.g. missing composite index or auth race)
        },
      ),
    );
  };

  attach('calls', 'voice');
  attach('videoCalls', 'video');

  return () => {
    unsubs.forEach((u) => u());
  };
}

export async function fetchFirestoreIncomingCall(
  collectionName: 'calls' | 'videoCalls',
  callId: string,
): Promise<FirestoreIncomingCall | null> {
  if (!callId) return null;
  try {
    const snap = await getDoc(doc(db, collectionName, callId));
    if (!snap.exists()) return null;
    const d = snap.data();
    if (d.phase !== 'ringing' || typeof d.offerSdp !== 'string' || !d.offerSdp) {
      return null;
    }
    const createdAtMs =
      d.createdAt && typeof d.createdAt.toMillis === 'function'
        ? (d.createdAt.toMillis() as number)
        : Date.now();
    return {
      callId: snap.id,
      collectionName,
      conversationId: String(d.conversationId || ''),
      callerId: String(d.callerId || ''),
      calleeId: String(d.calleeId || ''),
      kind: collectionName === 'videoCalls' ? 'video' : 'voice',
      offerSdp: d.offerSdp,
      createdAtMs,
    };
  } catch {
    return null;
  }
}

export async function ensureConversationForCall(myUid: string, peerUid: string): Promise<string> {
  const convId = getConversationIdForPair(myUid, peerUid);
  const convRef = doc(db, 'conversations', convId);
  const snap = await getDoc(convRef);
  if (!snap.exists()) {
    const [participantA, participantB] =
      myUid < peerUid ? [myUid, peerUid] : [peerUid, myUid];
    await setDoc(convRef, {
      participantA,
      participantB,
      createdAt: serverTimestamp(),
      lastMessage: null,
      lastMessageAt: null,
      lastMessageSenderId: null,
    });
  }
  return convId;
}

export async function createFirestoreCallDoc(input: {
  callerId: string;
  calleeId: string;
  kind: DirectCallKind;
  offerSdp: string;
}): Promise<{ callId: string; collectionName: 'calls' | 'videoCalls'; conversationId: string }> {
  const conversationId = await ensureConversationForCall(input.callerId, input.calleeId);
  const collectionName = getCallCollection(input.kind);
  const prefix = input.kind === 'video' ? 'vcall' : 'acall';
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 14)
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  const callId = `${prefix}_${rand}`;

  await setDoc(doc(db, collectionName, callId), {
    conversationId,
    callerId: input.callerId,
    calleeId: input.calleeId,
    kind: input.kind,
    phase: 'ringing',
    offerType: 'offer',
    offerSdp: input.offerSdp.slice(0, 50_000),
    createdAt: serverTimestamp(),
  });

  return { callId, collectionName, conversationId };
}

export async function addFirestoreIceCandidate(
  collectionName: 'calls' | 'videoCalls',
  callId: string,
  role: 'caller' | 'callee',
  candidate: RTCIceCandidateInit,
): Promise<void> {
  if (!candidate.candidate) return;
  const sub = role === 'caller' ? 'callerCandidates' : 'calleeCandidates';
  await addDoc(collection(db, collectionName, callId, sub), {
    candidate: candidate.candidate.slice(0, 2000),
    sdpMid: typeof candidate.sdpMid === 'string' ? candidate.sdpMid.slice(0, 256) : null,
    sdpMLineIndex:
      typeof candidate.sdpMLineIndex === 'number' && Number.isInteger(candidate.sdpMLineIndex)
        ? candidate.sdpMLineIndex
        : null,
    createdAt: serverTimestamp(),
  }).catch(() => undefined);
}

export async function acceptFirestoreCallDoc(
  collectionName: 'calls' | 'videoCalls',
  callId: string,
  answerSdp: string,
): Promise<void> {
  await updateDoc(doc(db, collectionName, callId), {
    phase: 'accepted',
    answerType: 'answer',
    answerSdp: answerSdp.slice(0, 50_000),
    answeredAt: serverTimestamp(),
  });
}

export async function transitionFirestoreCallPhase(
  collectionName: 'calls' | 'videoCalls',
  callId: string,
  phase: 'cancelled' | 'declined' | 'failed' | 'ended',
  endedBy: string,
): Promise<void> {
  await updateDoc(doc(db, collectionName, callId), {
    phase,
    endedAt: serverTimestamp(),
    endedBy,
  }).catch(() => undefined);
}

export async function updateFirestoreCallMediaState(
  collectionName: 'calls' | 'videoCalls',
  callId: string,
  role: 'caller' | 'callee',
  state: { cameraOff: boolean },
): Promise<void> {
  if (!callId) return;
  const field = role === 'caller' ? 'callerCameraOff' : 'calleeCameraOff';
  await updateDoc(doc(db, collectionName, callId), {
    [field]: state.cameraOff,
  }).catch(() => undefined);
}

export function subscribeFirestoreCallDoc(
  collectionName: 'calls' | 'videoCalls',
  callId: string,
  handlers: {
    onAccepted?: (answerSdp: string, answeredAtMs: number) => void;
    onEnded?: (phase: string, endedBy: string) => void;
    onPeerCameraOff?: (cameraOff: boolean) => void;
    localRole?: 'caller' | 'callee';
  },
): () => void {
  let acceptedNotified = false;
  let endedNotified = false;
  let lastPeerCameraOff: boolean | null = null;
  return onSnapshot(
    doc(db, collectionName, callId),
    (snap) => {
      if (!snap.exists()) return;
      const d = snap.data();
      if (handlers.localRole && handlers.onPeerCameraOff) {
        const peerField = handlers.localRole === 'caller' ? 'calleeCameraOff' : 'callerCameraOff';
        if (typeof d[peerField] === 'boolean' && d[peerField] !== lastPeerCameraOff) {
          lastPeerCameraOff = d[peerField];
          handlers.onPeerCameraOff(d[peerField]);
        }
      }
      const phase = String(d.phase || '');
      if (phase === 'accepted' && !acceptedNotified && typeof d.answerSdp === 'string' && d.answerSdp) {
        acceptedNotified = true;
        const answeredAtMs =
          d.answeredAt && typeof d.answeredAt.toMillis === 'function'
            ? (d.answeredAt.toMillis() as number)
            : Date.now();
        handlers.onAccepted?.(d.answerSdp, answeredAtMs);
      } else if (
        (phase === 'cancelled' || phase === 'declined' || phase === 'failed' || phase === 'ended') &&
        !endedNotified
      ) {
        endedNotified = true;
        handlers.onEnded?.(phase, String(d.endedBy || ''));
      }
    },
    () => undefined,
  );
}

export function subscribeFirestoreCandidates(
  collectionName: 'calls' | 'videoCalls',
  callId: string,
  remoteRole: 'caller' | 'callee',
  onCandidate: (candidate: RTCIceCandidateInit) => void,
): () => void {
  const sub = remoteRole === 'caller' ? 'callerCandidates' : 'calleeCandidates';
  const seenIds = new Set<string>();
  return onSnapshot(
    collection(db, collectionName, callId, sub),
    (snap) => {
      snap.docChanges().forEach((change) => {
        if (change.type !== 'added' || seenIds.has(change.doc.id)) return;
        seenIds.add(change.doc.id);
        const d = change.doc.data();
        if (typeof d.candidate === 'string' && d.candidate) {
          onCandidate({
            candidate: d.candidate,
            sdpMid: typeof d.sdpMid === 'string' ? d.sdpMid : null,
            sdpMLineIndex: typeof d.sdpMLineIndex === 'number' ? d.sdpMLineIndex : null,
          });
        }
      });
    },
    () => undefined,
  );
}
