import { Ionicons } from '@expo/vector-icons';
import { usePathname, useRouter } from 'expo-router';
import { PropsWithChildren, useEffect, useRef, useState } from 'react';
import { AppState, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { colors } from '@/components/rocket-ui';
import { useAuth } from '@/providers/auth-provider';
import {
  CallRecord,
  CallState,
  disposeCallSession,
  getCallState,
  subscribeToCallState,
  subscribeToIncomingCalls,
} from '@/services/call-service';
import {
  getVideoCallState,
  subscribeToVideoCallState,
  VideoCallRecord,
} from '@/services/video-call-service';

export const ACTIVE_CALL_BANNER_HEIGHT = 42;
export const ACTIVE_CALL_BANNER_OFFSET = 50;

export type ActiveCall = {
  type: 'voice' | 'video';
  id: string;
} | null;

export function useActiveCall(): ActiveCall {
  const [voiceCall, setVoiceCall] = useState<CallRecord | null>(() => {
    const call = getCallState().call;
    return call && !['cancelled', 'declined', 'failed', 'ended'].includes(call.phase)
      ? call
      : null;
  });
  const [videoCall, setVideoCall] = useState<VideoCallRecord | null>(() => {
    const call = getVideoCallState().call;
    return call && !['cancelled', 'declined', 'failed', 'ended'].includes(call.phase)
      ? call
      : null;
  });

  useEffect(() => {
    const unsubVoice = subscribeToCallState((nextState) => {
      const call =
        nextState.call &&
        !['cancelled', 'declined', 'failed', 'ended'].includes(nextState.call.phase)
          ? nextState.call
          : null;
      setVoiceCall(call);
    });
    const unsubVideo = subscribeToVideoCallState((nextState) => {
      const call =
        nextState.call &&
        !['cancelled', 'declined', 'failed', 'ended'].includes(nextState.call.phase)
          ? nextState.call
          : null;
      setVideoCall(call);
    });
    return () => {
      unsubVoice();
      unsubVideo();
    };
  }, []);

  if (videoCall) {
    return { type: 'video', id: videoCall.id };
  }
  if (voiceCall) {
    return { type: 'voice', id: voiceCall.id };
  }
  return null;
}

export function CallProvider({ children }: PropsWithChildren) {
  const { loading, profileError, profileMissing, user } = useAuth();
  const router = useRouter();
  const routerRef = useRef(router);
  routerRef.current = router;
  const pathname = usePathname();
  const insets = useSafeAreaInsets();
  const appState = useRef(AppState.currentState);
  const incomingCalls = useRef<CallRecord[]>([]);
  const navigatedCallIds = useRef(new Set<string>());
  const terminalCallIds = useRef(new Set<string>());
  const [_callState, setCallState] = useState<CallState>(getCallState());

  const activeCall = useActiveCall();

  useEffect(() => subscribeToCallState((nextState) => {
    if (nextState.call && ['cancelled', 'declined', 'failed', 'ended'].includes(nextState.call.phase)) {
      terminalCallIds.current.add(nextState.call.id);
    }
    setCallState(nextState);
  }), []);

  useEffect(() => {
    if (!loading && (!user || profileError || profileMissing)) {
      disposeCallSession();
    }
  }, [loading, profileError, profileMissing, user]);

  useEffect(() => {
    if (loading || !user || profileError || profileMissing) {
      return;
    }

    const openIncomingCall = () => {
      if (appState.current !== 'active') {
        return;
      }
      const currentCall = getCallState().call;
      if (currentCall && !['cancelled', 'declined', 'failed', 'ended'].includes(currentCall.phase)) {
        return;
      }
      const incomingCall = incomingCalls.current.find((call) => !navigatedCallIds.current.has(call.id) && !terminalCallIds.current.has(call.id));
      if (!incomingCall) {
        return;
      }
      navigatedCallIds.current.add(incomingCall.id);
      try {
        routerRef.current.push(`/call/${incomingCall.id}`);
      } catch (error) {
        navigatedCallIds.current.delete(incomingCall.id);
        console.error('[Rocket calls] incoming navigation failed', error);
      }
    };

    const appStateSubscription = AppState.addEventListener('change', (nextState) => {
      appState.current = nextState;
      openIncomingCall();
    });
    const unsubscribe = subscribeToIncomingCalls(user.uid, (calls) => {
      incomingCalls.current = calls;
      const ringingIds = new Set(calls.map((call) => call.id));
      navigatedCallIds.current.forEach((callId) => {
        if (!ringingIds.has(callId)) navigatedCallIds.current.delete(callId);
      });
      openIncomingCall();
    }, () => undefined);

    return () => {
      unsubscribe();
      appStateSubscription.remove();
      incomingCalls.current = [];
      navigatedCallIds.current.clear();
      terminalCallIds.current.clear();
    };
  }, [loading, profileError, profileMissing, user?.uid]);

  const isCallScreen =
    pathname.startsWith('/call/') || pathname.startsWith('/video-call/');
  const showActiveCallBar = !!activeCall && !isCallScreen;

  return (
    <View style={styles.root}>
      {children}
      {showActiveCallBar ? (
        <Pressable
          accessibilityLabel={
            activeCall.type === 'video'
              ? 'Return to active video call'
              : 'Return to active voice call'
          }
          onPress={() => {
            if (activeCall.type === 'video') {
              router.push(`/video-call/${activeCall.id}` as any);
            } else {
              router.push(`/call/${activeCall.id}`);
            }
          }}
          style={[
            styles.activeCallBar,
            {
              top: Math.max(insets.top, 8) + 2,
              backgroundColor: activeCall.type === 'video' ? '#FF3E83' : colors.accent,
            },
          ]}>
          <View style={styles.activeCallLeft}>
            <Ionicons
              color="#FFF"
              name={activeCall.type === 'video' ? 'videocam' : 'call'}
              size={16}
            />
            <Text style={styles.activeCallTitle}>
              {activeCall.type === 'video' ? 'Video call active' : 'Voice call active'}
            </Text>
          </View>
          <View style={styles.activeCallActionWrap}>
            <Text style={styles.activeCallAction}>Return ›</Text>
          </View>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  activeCallBar: {
    position: 'absolute',
    left: 12,
    right: 12,
    height: ACTIVE_CALL_BANNER_HEIGHT,
    borderRadius: 12,
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    zIndex: 9999,
    elevation: 20,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.25,
    shadowRadius: 4,
  },
  activeCallLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flex: 1,
  },
  activeCallTitle: {
    color: '#FFF',
    fontSize: 14,
    fontWeight: '800',
    letterSpacing: -0.2,
  },
  activeCallActionWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'rgba(255, 255, 255, 0.2)',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 8,
  },
  activeCallAction: {
    color: '#FFF',
    fontSize: 12,
    fontWeight: '800',
  },
});
