import type * as NativeVideoCallService from './video-call-service';

export type { VideoCallRecord, VideoCallState } from './video-call-service';

const unavailable = () => new Error('Video calls are available in the Rocket mobile app.');

const idleState: NativeVideoCallService.VideoCallState = {
  call: null,
  role: null,
  status: 'idle',
  muted: false,
  cameraOff: false,
  isFrontCamera: true,
  localStream: null,
  remoteStream: null,
  error: null,
};

export const getVideoCallState: typeof NativeVideoCallService.getVideoCallState = () => idleState;

export const subscribeToVideoCallState: typeof NativeVideoCallService.subscribeToVideoCallState = (
  listener,
) => {
  listener(idleState);
  return () => {};
};

export const disposeVideoCallSession: typeof NativeVideoCallService.disposeVideoCallSession = () => {};
export const startOutgoingVideoCall: typeof NativeVideoCallService.startOutgoingVideoCall = async () => {
  throw unavailable();
};
export const joinVideoCallSession: typeof NativeVideoCallService.joinVideoCallSession = async () => {
  throw unavailable();
};
export const acceptVideoCall: typeof NativeVideoCallService.acceptVideoCall = async () => {
  throw unavailable();
};
export const declineVideoCall: typeof NativeVideoCallService.declineVideoCall = async () => {
  throw unavailable();
};
export const cancelVideoCall: typeof NativeVideoCallService.cancelVideoCall = async () => {
  throw unavailable();
};
export const endActiveVideoCall: typeof NativeVideoCallService.endActiveVideoCall = async () => {
  throw unavailable();
};
export const getResumableVideoCallForConversation: typeof NativeVideoCallService.getResumableVideoCallForConversation =
  () => null;
export const toggleVideoMute: typeof NativeVideoCallService.toggleVideoMute = () => false;
export const toggleCamera: typeof NativeVideoCallService.toggleCamera = () => false;
export const switchCamera: typeof NativeVideoCallService.switchCamera = () => false;
export const subscribeToIncomingVideoCalls: typeof NativeVideoCallService.subscribeToIncomingVideoCalls =
  (...args) => {
    args[1]([]);
    return () => {};
  };
