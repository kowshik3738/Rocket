import type { FirebaseOptions } from 'firebase/app';

/**
 * Production Firebase Web credentials for project rocket-87c6a.
 */
export const PRODUCTION_FIREBASE_CONFIG: Readonly<FirebaseOptions> = Object.freeze({
  apiKey: 'AIzaSyChm-KB17nuhSkOE7sofYt6npa65D9ywAY',
  authDomain: 'rocket-87c6a.firebaseapp.com',
  projectId: 'rocket-87c6a',
  storageBucket: 'rocket-87c6a.firebasestorage.app',
  messagingSenderId: '1058072751694',
  appId: '1:1058072751694:web:a271e2529f7574e37d5d1f',
});

/**
 * Target Firebase project IDs for known environments.
 */
export const PRODUCTION_FIREBASE_PROJECT_ID = 'rocket-87c6a';
export const PREVIEW_FIREBASE_PROJECT_ID = 'rocket-preview';

/**
 * Production Google Web OAuth Client ID (from rocket-87c6a client 3).
 */
export const PRODUCTION_GOOGLE_WEB_CLIENT_ID =
  '1058072751694-r3ha5mfngv35l65m8aupch0mq32sfgt6.apps.googleusercontent.com';

/**
 * Production Cloudflare Worker Media API URL.
 */
export const PRODUCTION_MEDIA_API_BASE_URL =
  'https://rocket-media-api.kkowshikreddy19.workers.dev';
export const DEFAULT_MEDIA_API_BASE_URL = PRODUCTION_MEDIA_API_BASE_URL;

export type AppEnvironment = 'production' | 'preview' | 'development';

/**
 * Determines the target application environment based on environment variables.
 * Defaults to 'development' when unset.
 */
export function getAppEnvironment(env: Record<string, string | undefined> = process.env): AppEnvironment {
  const raw = (
    env.EXPO_PUBLIC_APP_ENV ||
    env.APP_ENV ||
    env.EAS_BUILD_PROFILE ||
    'development'
  )
    .toLowerCase()
    .trim();

  if (raw === 'production') return 'production';
  if (raw === 'preview') return 'preview';
  if (raw === 'development') return 'development';

  throw new Error(
    `[Firebase Config] Unrecognized environment: "${raw}". Supported environments: production, preview, development.`
  );
}

/**
 * Resolves the Google Web Client ID for the target environment.
 *
 * Rules:
 * - Production: uses EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID if set, otherwise defaults to PRODUCTION_GOOGLE_WEB_CLIENT_ID.
 * - Preview / Development: uses EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID if explicitly set for the preview project.
 *   CRITICAL: Never silently falls back to the production OAuth client ID.
 *   Returns null if no preview OAuth client ID is configured.
 */
export function getGoogleWebClientId(
  envOverrides?: Record<string, string | undefined>
): string | null {
  const env = envOverrides ?? process.env;
  const appEnv = getAppEnvironment(env);

  const envClientId = env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID?.trim();
  if (envClientId) {
    return envClientId;
  }

  if (appEnv === 'production') {
    return PRODUCTION_GOOGLE_WEB_CLIENT_ID;
  }

  // Preview and development environments must never silently use production OAuth client
  return null;
}

/**
 * Returns the configured base URL for Rocket's Cloudflare Worker Media API.
 *
 * Rules:
 * - Production: uses EXPO_PUBLIC_MEDIA_API_BASE_URL if set, defaulting to PRODUCTION_MEDIA_API_BASE_URL.
 * - Preview / Development: requires explicit EXPO_PUBLIC_MEDIA_API_BASE_URL pointing to an isolated Worker.
 *   CRITICAL: Never silently defaults to the production Worker.
 *   Throws a descriptive error if not configured.
 */
export function getMediaApiBaseUrl(
  envOverrides?: Record<string, string | undefined>
): string {
  const env = envOverrides ?? process.env;
  const rawEnv = (
    env.EXPO_PUBLIC_APP_ENV ||
    env.APP_ENV ||
    env.EAS_BUILD_PROFILE ||
    'development'
  )
    .toLowerCase()
    .trim();

  const isProduction = rawEnv === 'production';
  const envUrl = env.EXPO_PUBLIC_MEDIA_API_BASE_URL;

  if (envUrl && typeof envUrl === 'string' && envUrl.trim().startsWith('https://')) {
    return envUrl.trim().replace(/\/+$/, '');
  }

  if (isProduction) {
    return PRODUCTION_MEDIA_API_BASE_URL;
  }

  throw new Error(
    `[Media API] Preview/development environment (${rawEnv}) has no isolated media API configured. Set EXPO_PUBLIC_MEDIA_API_BASE_URL to an isolated Worker. Defaulting to production media API is strictly disallowed.`
  );
}

/**
 * Returns the lowercase parsed origin of the configured Media API (e.g. 'https://rocket-media-api.kkowshikreddy19.workers.dev').
 * Returns null if no media API is configured for the current environment.
 */
export function getConfiguredMediaOrigin(
  envOverrides?: Record<string, string | undefined>
): string | null {
  try {
    const url = new URL(getMediaApiBaseUrl(envOverrides));
    return url.origin.toLowerCase();
  } catch {
    return null;
  }
}

/**
 * Resolves Firebase Web configuration strictly based on target environment.
 *
 * Rules:
 * 1. Production: Uses project rocket-87c6a. Supports EXPO_PUBLIC_FIREBASE_* overrides,
 *    but enforces projectId === 'rocket-87c6a'.
 * 2. Preview: Uses project rocket-preview. Requires all EXPO_PUBLIC_FIREBASE_* variables.
 *    Never silently falls back to production credentials. Throws if missing or invalid.
 * 3. Development: Defaults to preview project rocket-preview unless an explicit development
 *    project is provided. Never silently falls back to production credentials.
 */
export function resolveFirebaseConfig(
  envOverrides?: Record<string, string | undefined>
): FirebaseOptions {
  const env = envOverrides ?? process.env;
  const appEnv = getAppEnvironment(env);

  if (appEnv === 'production') {
    const config: FirebaseOptions = {
      apiKey: env.EXPO_PUBLIC_FIREBASE_API_KEY || PRODUCTION_FIREBASE_CONFIG.apiKey,
      authDomain: env.EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN || PRODUCTION_FIREBASE_CONFIG.authDomain,
      projectId: env.EXPO_PUBLIC_FIREBASE_PROJECT_ID || PRODUCTION_FIREBASE_CONFIG.projectId,
      storageBucket: env.EXPO_PUBLIC_FIREBASE_STORAGE_BUCKET || PRODUCTION_FIREBASE_CONFIG.storageBucket,
      messagingSenderId: env.EXPO_PUBLIC_FIREBASE_MESSAGING_SENDER_ID || PRODUCTION_FIREBASE_CONFIG.messagingSenderId,
      appId: env.EXPO_PUBLIC_FIREBASE_APP_ID || PRODUCTION_FIREBASE_CONFIG.appId,
    };

    if (config.projectId !== PRODUCTION_FIREBASE_PROJECT_ID) {
      throw new Error(
        `[Firebase Config] Production environment requires Firebase project "${PRODUCTION_FIREBASE_PROJECT_ID}", got: "${config.projectId}".`
      );
    }

    return config;
  }

  if (appEnv === 'preview') {
    const projectId = env.EXPO_PUBLIC_FIREBASE_PROJECT_ID;
    const apiKey = env.EXPO_PUBLIC_FIREBASE_API_KEY;
    const authDomain = env.EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN;
    const storageBucket = env.EXPO_PUBLIC_FIREBASE_STORAGE_BUCKET;
    const messagingSenderId = env.EXPO_PUBLIC_FIREBASE_MESSAGING_SENDER_ID;
    const appId = env.EXPO_PUBLIC_FIREBASE_APP_ID;

    const missingKeys: string[] = [];
    if (!apiKey) missingKeys.push('EXPO_PUBLIC_FIREBASE_API_KEY');
    if (!authDomain) missingKeys.push('EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN');
    if (!projectId) missingKeys.push('EXPO_PUBLIC_FIREBASE_PROJECT_ID');
    if (!storageBucket) missingKeys.push('EXPO_PUBLIC_FIREBASE_STORAGE_BUCKET');
    if (!messagingSenderId) missingKeys.push('EXPO_PUBLIC_FIREBASE_MESSAGING_SENDER_ID');
    if (!appId) missingKeys.push('EXPO_PUBLIC_FIREBASE_APP_ID');

    if (missingKeys.length > 0) {
      throw new Error(
        `[Firebase Config] Preview environment requires complete Firebase configuration. Missing: ${missingKeys.join(', ')}. Preview cannot silently fall back to production credentials.`
      );
    }

    if (projectId !== PREVIEW_FIREBASE_PROJECT_ID) {
      throw new Error(
        `[Firebase Config] Preview environment requires Firebase project "${PREVIEW_FIREBASE_PROJECT_ID}", got: "${projectId}".`
      );
    }

    return {
      apiKey,
      authDomain,
      projectId,
      storageBucket,
      messagingSenderId,
      appId,
    };
  }

  // Development environment
  const explicitProjectId = env.EXPO_PUBLIC_FIREBASE_PROJECT_ID;

  // If an explicit non-preview development project is specified
  if (explicitProjectId && explicitProjectId !== PREVIEW_FIREBASE_PROJECT_ID) {
    if (explicitProjectId === PRODUCTION_FIREBASE_PROJECT_ID) {
      throw new Error(
        `[Firebase Config] Development environment cannot target production project "${PRODUCTION_FIREBASE_PROJECT_ID}". Explicit production configuration is required for production builds.`
      );
    }

    const apiKey = env.EXPO_PUBLIC_FIREBASE_API_KEY;
    const authDomain = env.EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN;
    const storageBucket = env.EXPO_PUBLIC_FIREBASE_STORAGE_BUCKET;
    const messagingSenderId = env.EXPO_PUBLIC_FIREBASE_MESSAGING_SENDER_ID;
    const appId = env.EXPO_PUBLIC_FIREBASE_APP_ID;

    const missingKeys: string[] = [];
    if (!apiKey) missingKeys.push('EXPO_PUBLIC_FIREBASE_API_KEY');
    if (!authDomain) missingKeys.push('EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN');
    if (!storageBucket) missingKeys.push('EXPO_PUBLIC_FIREBASE_STORAGE_BUCKET');
    if (!messagingSenderId) missingKeys.push('EXPO_PUBLIC_FIREBASE_MESSAGING_SENDER_ID');
    if (!appId) missingKeys.push('EXPO_PUBLIC_FIREBASE_APP_ID');

    if (missingKeys.length > 0) {
      throw new Error(
        `[Firebase Config] Explicit development project "${explicitProjectId}" requires complete Firebase configuration. Missing: ${missingKeys.join(', ')}.`
      );
    }

    return {
      apiKey,
      authDomain,
      projectId: explicitProjectId,
      storageBucket,
      messagingSenderId,
      appId,
    };
  }

  // Default development environment: uses preview project
  const apiKey = env.EXPO_PUBLIC_FIREBASE_API_KEY;
  const authDomain = env.EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN;
  const projectId = explicitProjectId || PREVIEW_FIREBASE_PROJECT_ID;
  const storageBucket = env.EXPO_PUBLIC_FIREBASE_STORAGE_BUCKET;
  const messagingSenderId = env.EXPO_PUBLIC_FIREBASE_MESSAGING_SENDER_ID;
  const appId = env.EXPO_PUBLIC_FIREBASE_APP_ID;

  const missingKeys: string[] = [];
  if (!apiKey) missingKeys.push('EXPO_PUBLIC_FIREBASE_API_KEY');
  if (!authDomain) missingKeys.push('EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN');
  if (!storageBucket) missingKeys.push('EXPO_PUBLIC_FIREBASE_STORAGE_BUCKET');
  if (!messagingSenderId) missingKeys.push('EXPO_PUBLIC_FIREBASE_MESSAGING_SENDER_ID');
  if (!appId) missingKeys.push('EXPO_PUBLIC_FIREBASE_APP_ID');

  if (missingKeys.length > 0) {
    throw new Error(
      `[Firebase Config] Development environment defaults to preview project "${PREVIEW_FIREBASE_PROJECT_ID}", but required Firebase configuration is missing: ${missingKeys.join(', ')}. Fallback to production credentials is strictly disallowed.`
    );
  }

  return {
    apiKey,
    authDomain,
    projectId,
    storageBucket,
    messagingSenderId,
    appId,
  };
}
