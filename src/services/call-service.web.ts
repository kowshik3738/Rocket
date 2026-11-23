import type * as NativeCallService from './call-service';

export type { CallRecord, CallState } from './call-service';

const unavailable = () => new Error('Voice calls are available in the Rocket mobile app.');

const idleState: NativeCallService.CallState = {
  call: null,
  role: null,
  status: 'idle',
  muted: false,
  speakerphoneOn: false,
  error: null,
};

export const getCallState: typeof NativeCallService.getCallState = () => idleState;

export const subscribeToCallState: typeof NativeCallService.subscribeToCallState = (listener) => {
  listener(idleState);
  return () => {};
};

export const getResumableCallForConversation: typeof NativeCallService.getResumableCallForConversation =
  () => null;
export const disposeCallSession: typeof NativeCallService.disposeCallSession = () => {};
export const watchCall: typeof NativeCallService.watchCall = () => {};
export const startOutgoingCall: typeof NativeCallService.startOutgoingCall = async () => {
  throw unavailable();
};
export const acceptIncomingCall: typeof NativeCallService.acceptIncomingCall = async () => {
  throw unavailable();
};
export const declineIncomingCall: typeof NativeCallService.declineIncomingCall = async () => {
  throw unavailable();
};
export const cancelOutgoingCall: typeof NativeCallService.cancelOutgoingCall = async () => {
  throw unavailable();
};
export const endCall: typeof NativeCallService.endCall = async () => {
  throw unavailable();
};
export const toggleMute: typeof NativeCallService.toggleMute = () => false;
export const toggleSpeakerphone: typeof NativeCallService.toggleSpeakerphone = async () => false;
export const dismissEndedCall: typeof NativeCallService.dismissEndedCall = () => {};
export const subscribeToIncomingCalls: typeof NativeCallService.subscribeToIncomingCalls = (
  ...args
) => {
  args[1]([]);
  return () => {};
};
