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
 * Helper to resolve environment variables.
 * Metro statically replaces literal process.env.EXPO_PUBLIC_* accesses at build time.
 * Dynamic object indexing (env[key]) fails in release builds.
 */
function resolveEnvVar(
  key: string,
  envOverrides?: Record<string, string | undefined>
): string | undefined {
  if (envOverrides && key in envOverrides) {
    return envOverrides[key];
  }

  switch (key) {
    case 'EXPO_PUBLIC_APP_ENV':
      return process.env.EXPO_PUBLIC_APP_ENV;
    case 'APP_ENV':
      return process.env.APP_ENV;
    case 'EAS_BUILD_PROFILE':
      return process.env.EAS_BUILD_PROFILE;
    case 'EXPO_PUBLIC_FIREBASE_API_KEY':
      return process.env.EXPO_PUBLIC_FIREBASE_API_KEY;
    case 'EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN':
      return process.env.EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN;
    case 'EXPO_PUBLIC_FIREBASE_PROJECT_ID':
      return process.env.EXPO_PUBLIC_FIREBASE_PROJECT_ID;
    case 'EXPO_PUBLIC_FIREBASE_STORAGE_BUCKET':
      return process.env.EXPO_PUBLIC_FIREBASE_STORAGE_BUCKET;
    case 'EXPO_PUBLIC_FIREBASE_MESSAGING_SENDER_ID':
      return process.env.EXPO_PUBLIC_FIREBASE_MESSAGING_SENDER_ID;
    case 'EXPO_PUBLIC_FIREBASE_APP_ID':
      return process.env.EXPO_PUBLIC_FIREBASE_APP_ID;
    case 'EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID':
      return process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID;
    case 'EXPO_PUBLIC_MEDIA_API_BASE_URL':
      return process.env.EXPO_PUBLIC_MEDIA_API_BASE_URL;
    default:
      return process.env[key];
  }
}

/**
 * Determines the target application environment based on environment variables.
 * Defaults to 'development' when unset.
 */
export function getAppEnvironment(env?: Record<string, string | undefined>): AppEnvironment {
  const raw = (
    resolveEnvVar('EXPO_PUBLIC_APP_ENV', env) ||
    resolveEnvVar('APP_ENV', env) ||
    resolveEnvVar('EAS_BUILD_PROFILE', env) ||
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
 */
export function getGoogleWebClientId(
  envOverrides?: Record<string, string | undefined>
): string | null {
  const appEnv = getAppEnvironment(envOverrides);

  const envClientId = resolveEnvVar('EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID', envOverrides)?.trim();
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
 */
export function getMediaApiBaseUrl(
  envOverrides?: Record<string, string | undefined>
): string {
  const rawEnv = (
    resolveEnvVar('EXPO_PUBLIC_APP_ENV', envOverrides) ||
    resolveEnvVar('APP_ENV', envOverrides) ||
    resolveEnvVar('EAS_BUILD_PROFILE', envOverrides) ||
    'development'
  )
    .toLowerCase()
    .trim();

  const isProduction = rawEnv === 'production';
  const envUrl = resolveEnvVar('EXPO_PUBLIC_MEDIA_API_BASE_URL', envOverrides);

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
 * Returns the lowercase parsed origin of the configured Media API.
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
 */
export function resolveFirebaseConfig(
  envOverrides?: Record<string, string | undefined>
): FirebaseOptions {
  const appEnv = getAppEnvironment(envOverrides);

  if (appEnv === 'production') {
    const config: FirebaseOptions = {
      apiKey: resolveEnvVar('EXPO_PUBLIC_FIREBASE_API_KEY', envOverrides) || PRODUCTION_FIREBASE_CONFIG.apiKey,
      authDomain: resolveEnvVar('EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN', envOverrides) || PRODUCTION_FIREBASE_CONFIG.authDomain,
      projectId: resolveEnvVar('EXPO_PUBLIC_FIREBASE_PROJECT_ID', envOverrides) || PRODUCTION_FIREBASE_CONFIG.projectId,
      storageBucket: resolveEnvVar('EXPO_PUBLIC_FIREBASE_STORAGE_BUCKET', envOverrides) || PRODUCTION_FIREBASE_CONFIG.storageBucket,
      messagingSenderId: resolveEnvVar('EXPO_PUBLIC_FIREBASE_MESSAGING_SENDER_ID', envOverrides) || PRODUCTION_FIREBASE_CONFIG.messagingSenderId,
      appId: resolveEnvVar('EXPO_PUBLIC_FIREBASE_APP_ID', envOverrides) || PRODUCTION_FIREBASE_CONFIG.appId,
    };

    if (config.projectId !== PRODUCTION_FIREBASE_PROJECT_ID) {
      throw new Error(
        `[Firebase Config] Production environment requires Firebase project "${PRODUCTION_FIREBASE_PROJECT_ID}", got: "${config.projectId}".`
      );
    }

    return config;
  }

  if (appEnv === 'preview') {
    const projectId = resolveEnvVar('EXPO_PUBLIC_FIREBASE_PROJECT_ID', envOverrides);
    const apiKey = resolveEnvVar('EXPO_PUBLIC_FIREBASE_API_KEY', envOverrides);
    const authDomain = resolveEnvVar('EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN', envOverrides);
    const storageBucket = resolveEnvVar('EXPO_PUBLIC_FIREBASE_STORAGE_BUCKET', envOverrides);
    const messagingSenderId = resolveEnvVar('EXPO_PUBLIC_FIREBASE_MESSAGING_SENDER_ID', envOverrides);
    const appId = resolveEnvVar('EXPO_PUBLIC_FIREBASE_APP_ID', envOverrides);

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
  const explicitProjectId = resolveEnvVar('EXPO_PUBLIC_FIREBASE_PROJECT_ID', envOverrides);

  if (explicitProjectId && explicitProjectId !== PREVIEW_FIREBASE_PROJECT_ID) {
    if (explicitProjectId === PRODUCTION_FIREBASE_PROJECT_ID) {
      throw new Error(
        `[Firebase Config] Development environment cannot target production project "${PRODUCTION_FIREBASE_PROJECT_ID}". Explicit production configuration is required for production builds.`
      );
    }

    const apiKey = resolveEnvVar('EXPO_PUBLIC_FIREBASE_API_KEY', envOverrides);
    const authDomain = resolveEnvVar('EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN', envOverrides);
    const storageBucket = resolveEnvVar('EXPO_PUBLIC_FIREBASE_STORAGE_BUCKET', envOverrides);
    const messagingSenderId = resolveEnvVar('EXPO_PUBLIC_FIREBASE_MESSAGING_SENDER_ID', envOverrides);
    const appId = resolveEnvVar('EXPO_PUBLIC_FIREBASE_APP_ID', envOverrides);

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
  const apiKey = resolveEnvVar('EXPO_PUBLIC_FIREBASE_API_KEY', envOverrides);
  const authDomain = resolveEnvVar('EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN', envOverrides);
  const projectId = explicitProjectId || PREVIEW_FIREBASE_PROJECT_ID;
  const storageBucket = resolveEnvVar('EXPO_PUBLIC_FIREBASE_STORAGE_BUCKET', envOverrides);
  const messagingSenderId = resolveEnvVar('EXPO_PUBLIC_FIREBASE_MESSAGING_SENDER_ID', envOverrides);
  const appId = resolveEnvVar('EXPO_PUBLIC_FIREBASE_APP_ID', envOverrides);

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
