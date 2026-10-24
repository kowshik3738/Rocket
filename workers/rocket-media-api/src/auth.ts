/**
 * Firebase ID Token Verification for Cloudflare Workers
 *
 * Validates Google-signed Firebase ID tokens at the edge using `jose`.
 * Conforms to Firebase ID token verification spec:
 * https://firebase.google.com/docs/auth/admin/verify-id-tokens#verify_id_tokens_using_a_third-party_jwt_library
 */

import {
  createRemoteJWKSet,
  jwtVerify,
  errors,
  type JWTVerifyGetKey,
} from 'jose';
import { AuthResult, Env, FirebaseTokenClaims } from './types';

export const GOOGLE_JWKS_URL =
  'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';

let googleJwksInstance: JWTVerifyGetKey | null = null;

/**
 * Gets or initializes the remote JWKS set cached for Google's public certificates.
 */
export function getGoogleJWKS(): JWTVerifyGetKey {
  if (!googleJwksInstance) {
    googleJwksInstance = createRemoteJWKSet(new URL(GOOGLE_JWKS_URL));
  }
  return googleJwksInstance;
}

/**
 * Reset JWKS instance (useful for testing or cache reset)
 */
export function resetGoogleJWKS(): void {
  googleJwksInstance = null;
}

/**
 * Extracts Bearer token from HTTP Authorization header or URL query parameter
 */
export function extractBearerToken(request: Request): string | null {
  const authHeader = request.headers.get('Authorization');
  if (authHeader) {
    const parts = authHeader.trim().split(/\s+/);
    if (parts.length === 2 && parts[0].toLowerCase() === 'bearer') {
      const token = parts[1].trim();
      if (token.length > 0) {
        return token;
      }
    }
  }

  // Fallback to URL search parameters (?token= or ?auth=) for media image/file requests
  try {
    const url = new URL(request.url);
    const queryToken = url.searchParams.get('token') || url.searchParams.get('auth');
    if (queryToken && queryToken.trim().length > 0) {
      return queryToken.trim();
    }
  } catch {
    // Ignore URL parse error
  }

  return null;
}

export type KeyResolver = JWTVerifyGetKey | CryptoKey | Uint8Array;

/**
 * Verifies a Firebase ID token.
 * Validates signature (RS256), expiration, audience, issuer, and subject UID.
 */
export async function verifyFirebaseIdToken(
  token: string,
  projectId: string,
  keyResolver?: KeyResolver
): Promise<AuthResult> {
  if (!token || typeof token !== 'string') {
    return {
      success: false,
      error: 'ID token is missing or empty',
      code: 'auth/missing-token',
      status: 401,
    };
  }

  if (!projectId || typeof projectId !== 'string') {
    return {
      success: false,
      error: 'Worker configuration error: FIREBASE_PROJECT_ID is not configured',
      code: 'auth/server-configuration-error',
      status: 500,
    };
  }

  const expectedIssuer = `https://securetoken.google.com/${projectId}`;
  const resolver = keyResolver ?? getGoogleJWKS();

  try {
    const { payload } = await jwtVerify(token, resolver as any, {
      issuer: expectedIssuer,
      audience: projectId,
      algorithms: ['RS256'],
    });

    const claims = payload as unknown as FirebaseTokenClaims;

    // Validate subject (Firebase user UID)
    if (!claims.sub || typeof claims.sub !== 'string' || claims.sub.trim().length === 0) {
      return {
        success: false,
        error: 'Token contains invalid or missing user identifier (sub)',
        code: 'auth/invalid-user',
        status: 401,
      };
    }

    // Additional sanity checks: auth_time must be in the past
    const nowInSeconds = Math.floor(Date.now() / 1000);
    // Allow small clock drift (+60s)
    if (claims.auth_time && claims.auth_time > nowInSeconds + 60) {
      return {
        success: false,
        error: 'Authentication timestamp is in the future',
        code: 'auth/invalid-auth-time',
        status: 401,
      };
    }

    return {
      success: true,
      uid: claims.sub,
      claims,
    };
  } catch (err: unknown) {
    if (err instanceof errors.JWTExpired) {
      return {
        success: false,
        error: 'Firebase ID token has expired. Please refresh your session.',
        code: 'auth/token-expired',
        status: 401,
      };
    }

    if (err instanceof errors.JWSSignatureVerificationFailed) {
      return {
        success: false,
        error: 'Firebase ID token signature verification failed',
        code: 'auth/invalid-signature',
        status: 401,
      };
    }

    if (err instanceof errors.JWTClaimValidationFailed) {
      if (err.claim === 'iss') {
        return {
          success: false,
          error: `Token issuer mismatch. Expected: ${expectedIssuer}`,
          code: 'auth/invalid-issuer',
          status: 401,
        };
      }
      if (err.claim === 'aud') {
        return {
          success: false,
          error: `Token audience mismatch. Expected: ${projectId}`,
          code: 'auth/invalid-audience',
          status: 401,
        };
      }
      return {
        success: false,
        error: `Token claim validation failed for '${err.claim}'`,
        code: 'auth/claim-validation-failed',
        status: 401,
      };
    }

    if (err instanceof errors.JWKSNoMatchingKey) {
      return {
        success: false,
        error: 'Token signing key was not found in Google JWKS keyset',
        code: 'auth/unknown-signing-key',
        status: 401,
      };
    }

    if (err instanceof errors.JWTInvalid || err instanceof errors.JWSInvalid) {
      return {
        success: false,
        error: 'Firebase ID token is malformed',
        code: 'auth/invalid-token',
        status: 401,
      };
    }

    return {
      success: false,
      error: (err as Error)?.message || 'Authentication failed',
      code: 'auth/verification-failed',
      status: 401,
    };
  }
}

/**
 * Authenticates an incoming HTTP request using the Authorization Bearer header
 */
export async function authenticateRequest(
  request: Request,
  env: Env,
  keyResolver?: KeyResolver
): Promise<AuthResult> {
  const token = extractBearerToken(request);
  if (!token) {
    return {
      success: false,
      error: 'Missing or malformed Authorization header. Expected Bearer <token>',
      code: 'auth/missing-authorization-header',
      status: 401,
    };
  }

  return verifyFirebaseIdToken(token, env.FIREBASE_PROJECT_ID, keyResolver);
}
