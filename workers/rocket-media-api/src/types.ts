/**
 * Cloudflare Worker Environment Bindings and Type Definitions
 */

export interface Env {
  /**
   * Cloudflare R2 bucket binding for Rocket media storage
   */
  MEDIA_BUCKET: R2Bucket;

  /**
   * Firebase Project ID (e.g. 'rocket-87c6a')
   */
  FIREBASE_PROJECT_ID: string;

  /**
   * Optional custom CORS allowed origin (defaults to '*' or strict app domains)
   */
  ALLOWED_ORIGIN?: string;

  /**
   * Optional custom fetcher for testing Firestore REST API in unit tests
   */
  FIRESTORE_FETCHER?: (url: string, init?: RequestInit) => Promise<Response>;

  /**
   * Emergency killswitch to disable new uploads without breaking retrieval of existing media.
   * When set to 'true', /media/upload returns 503 media/uploads-disabled.
   * /media/:key (GET) remains fully operational.
   */
  DISABLE_UPLOADS?: string;
}

/**
 * Standard Firebase ID token payload claims
 * Spec: https://firebase.google.com/docs/auth/admin/verify-id-tokens#verify_id_tokens_using_a_third-party_jwt_library
 */
export interface FirebaseTokenClaims {
  /** Issuer: https://securetoken.google.com/<projectId> */
  iss: string;
  /** Audience: <projectId> */
  aud: string;
  /** Subject: unique user ID */
  sub: string;
  /** Time when user authenticated (seconds since epoch) */
  auth_time: number;
  /** Issued at (seconds since epoch) */
  iat: number;
  /** Expiration time (seconds since epoch) */
  exp: number;
  /** User ID (matches sub) */
  user_id?: string;
  /** User email (optional) */
  email?: string;
  /** Whether email is verified */
  email_verified?: boolean;
  [key: string]: unknown;
}

export type AuthResult =
  | {
      success: true;
      uid: string;
      claims: FirebaseTokenClaims;
    }
  | {
      success: false;
      error: string;
      code: string;
      status: number;
    };

/**
 * Media visibility tiers for Rocket content
 */
export type MediaVisibility = 'public' | 'private';

/**
 * Media category
 */
export type MediaKind = 'post' | 'profile' | 'chat';

/**
 * Media metadata structure for R2 customMetadata and database records
 */
export interface MediaMetadata {
  key: string;
  ownerUid: string;
  visibility: MediaVisibility;
  kind: MediaKind;
  contentType: string;
  sizeBytes: number;
  createdAt: number;
  postId?: string;
  conversationId?: string;
  groupId?: string;
  recipientUid?: string;
}

export interface UploadResultData {
  key: string;
  url: string;
  kind: MediaKind;
  visibility: MediaVisibility;
  contentType: string;
  sizeBytes: number;
  createdAt: number;
}

/**
 * Standard API error response shape
 */
export interface ApiErrorResponse {
  app: 'Rocket';
  status: 'error';
  code: string;
  message: string;
}

/**
 * Standard API success response shape
 */
export interface ApiSuccessResponse<T = unknown> {
  app: 'Rocket';
  status: 'ok';
  data?: T;
  [key: string]: unknown;
}
