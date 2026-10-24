import AsyncStorage from '@react-native-async-storage/async-storage';
import type { FirebaseOptions } from 'firebase/app';
import { getApp, getApps, initializeApp } from 'firebase/app';
// Firebase selects the React Native Auth entry point at runtime, but its wrapper declarations currently expose only the web exports.
// @ts-expect-error Firebase 12.19.0 omits this React Native conditional export from firebase/auth types.
import { getAuth, getReactNativePersistence, initializeAuth } from 'firebase/auth';
import { getFirestore } from 'firebase/firestore';
import { resolveFirebaseConfig } from './firebase-config';

const firebaseConfig: FirebaseOptions = resolveFirebaseConfig();

const app = getApps().length === 0 ? initializeApp(firebaseConfig) : getApp();

export const auth = (() => {
  try {
    return initializeAuth(app, {
      persistence: getReactNativePersistence(AsyncStorage),
    });
  } catch {
    return getAuth(app);
  }
})();

export const db = getFirestore(app);

export { app, firebaseConfig };
export { resolveFirebaseConfig } from './firebase-config';
