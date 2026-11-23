import { useRouter } from 'expo-router';
import React, { PropsWithChildren, useEffect, useRef } from 'react';
import { AppState, StyleSheet, View } from 'react-native';

import { useAuth } from '@/providers/auth-provider';
import {
  disposeVideoCallSession,
  getVideoCallState,
  subscribeToIncomingVideoCalls,
  subscribeToVideoCallState,
  VideoCallRecord,
} from '@/services/video-call-service';

export function VideoCallProvider({ children }: PropsWithChildren) {
  const { loading, profileError, profileMissing, user } = useAuth();
  const router = useRouter();
  const routerRef = useRef(router);
  useEffect(() => {
    routerRef.current = router;
  }, [router]);

  const appState = useRef(AppState.currentState);
  const incomingCalls = useRef<VideoCallRecord[]>([]);
  const navigatedCallIds = useRef(new Set<string>());
  const terminalCallIds = useRef(new Set<string>());
  useEffect(() => {
    return subscribeToVideoCallState((nextState) => {
      if (
        nextState.call &&
        ['cancelled', 'declined', 'failed', 'ended'].includes(nextState.call.phase)
      ) {
        terminalCallIds.current.add(nextState.call.id);
      }
    });
  }, []);

  useEffect(() => {
    if (!loading && (!user || profileError || profileMissing)) {
      disposeVideoCallSession();
    }
  }, [loading, profileError, profileMissing, user]);

  useEffect(() => {
    if (loading || !user || profileError || profileMissing) {
      return;
    }

    const openIncomingCall = () => {
      if (appState.current !== 'active') return;

      const currentCall = getVideoCallState().call;
      if (
        currentCall &&
        !['cancelled', 'declined', 'failed', 'ended'].includes(currentCall.phase)
      ) {
        return;
      }

      const incoming = incomingCalls.current.find(
        (call) =>
          !navigatedCallIds.current.has(call.id) && !terminalCallIds.current.has(call.id),
      );
      if (!incoming) return;

      navigatedCallIds.current.add(incoming.id);
      try {
        routerRef.current.push(`/video-call/${incoming.id}` as any);
      } catch (err) {
        navigatedCallIds.current.delete(incoming.id);
        console.error('[Rocket video provider] incoming navigation failed', err);
      }
    };

    const appStateSub = AppState.addEventListener('change', (nextState) => {
      appState.current = nextState;
      openIncomingCall();
    });

    const unsubscribe = subscribeToIncomingVideoCalls(
      user.uid,
      (calls) => {
        incomingCalls.current = calls;
        const ringingIds = new Set(calls.map((c) => c.id));
        navigatedCallIds.current.forEach((callId) => {
          if (!ringingIds.has(callId)) navigatedCallIds.current.delete(callId);
        });
        openIncomingCall();
      },
      () => undefined,
    );
    const navigatedIds = navigatedCallIds.current;
    const terminalIds = terminalCallIds.current;

    return () => {
      unsubscribe();
      appStateSub.remove();
      incomingCalls.current = [];
      navigatedIds.clear();
      terminalIds.clear();
    };
  }, [loading, profileError, profileMissing, user]);

  return <View style={styles.root}>{children}</View>;
}

const styles = StyleSheet.create({
  root: { flex: 1 },
});
