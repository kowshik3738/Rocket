/**
 * Rocket Media API Cloudflare Worker
 *
 * Provides Firebase ID token authentication, rate limiting, secure CORS,
 * and protected media stubs backed by Cloudflare R2.
 */

import { authenticateRequest, extractBearerToken, KeyResolver } from './auth';
import { getCorsHeaders, handleOptions, jsonError, jsonResponse } from './cors';
import {
  handleMediaDelete,
  handleMediaDownload,
  handleMediaUpload,
} from './media';
import { checkRateLimit, getRateLimitHeaders } from './rate-limiter';
import { Env } from './types';

export async function handleRequest(
  request: Request,
  env: Env,
  keyResolver?: KeyResolver
): Promise<Response> {
  const url = new URL(request.url);
  const pathname = url.pathname;
  const method = request.method.toUpperCase();

  // 1. CORS Preflight
  if (method === 'OPTIONS') {
    return handleOptions(env);
  }

  // 2. IP Rate Limiting
  const clientIp =
    request.headers.get('cf-connecting-ip') ||
    request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    '127.0.0.1';

  const rateLimit = checkRateLimit(clientIp);
  const rateLimitHeaders = getRateLimitHeaders(rateLimit);

  if (!rateLimit.allowed) {
    return jsonError(
      'Rate limit exceeded. Please wait a moment before sending more requests.',
      'rate-limit-exceeded',
      429,
      env,
      rateLimitHeaders
    );
  }

  try {
    // 3. Public Health & Info Routes
    if (pathname === '/' || pathname === '/health') {
      return jsonResponse(
        {
          app: 'Rocket',
          service: 'Media API',
          status: 'operational',
          auth: 'Firebase ID Token (RS256)',
          firebaseProjectId: env.FIREBASE_PROJECT_ID,
          timestamp: Date.now(),
        },
        200,
        env,
        rateLimitHeaders
      );
    }

    // 4. Protected Authentication Verification Route
    // GET /auth/check -> { status: 'ok', authenticated: true, uid: '<uid>' }
    if (pathname === '/auth/check') {
      if (method !== 'GET') {
        return jsonError(
          `Method ${method} not allowed for /auth/check`,
          'auth/method-not-allowed',
          405,
          env,
          rateLimitHeaders
        );
      }

      const auth = await authenticateRequest(request, env, keyResolver);
      if (!auth.success) {
        return jsonError(auth.error, auth.code, auth.status, env, rateLimitHeaders);
      }

      // DO NOT return raw token or sensitive private claims
      return jsonResponse(
        {
          status: 'ok',
          authenticated: true,
          uid: auth.uid,
        },
        200,
        env,
        rateLimitHeaders
      );
    }

    // 5. Media Routes (Authenticated, currently locked pending authorization rules)
    if (pathname.startsWith('/media')) {
      const auth = await authenticateRequest(request, env, keyResolver);
      if (!auth.success) {
        return jsonError(auth.error, auth.code, auth.status, env, rateLimitHeaders);
      }

      const token = extractBearerToken(request);

      if (pathname === '/media/upload' && method === 'POST') {
        const uploadsDisabled =
          typeof env.DISABLE_UPLOADS === 'string' &&
          (env.DISABLE_UPLOADS.trim().toLowerCase() === 'true' || env.DISABLE_UPLOADS.trim() === '1');
        if (uploadsDisabled) {
          return jsonError(
            'Media uploads are temporarily disabled for maintenance.',
            'media/uploads-disabled',
            503,
            env,
            rateLimitHeaders
          );
        }
        return handleMediaUpload(request, env, auth.uid, token || undefined);
      }

      if (pathname.startsWith('/media/') && method === 'GET') {
        const key = decodeURIComponent(pathname.substring('/media/'.length));
        return handleMediaDownload(request, env, key, auth.uid, token || undefined);
      }

      if (pathname.startsWith('/media/') && method === 'DELETE') {
        const key = decodeURIComponent(pathname.substring('/media/'.length));
        return handleMediaDelete(request, env, key, auth.uid);
      }

      return jsonError(
        `Method ${method} not supported for ${pathname}`,
        'media/method-not-allowed',
        405,
        env,
        rateLimitHeaders
      );
    }

    // 6. 404 Route Not Found
    return jsonError(
      `Route '${pathname}' not found`,
      'router/not-found',
      404,
      env,
      rateLimitHeaders
    );
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Internal Server Error';
    return jsonError(
      message,
      'server/internal-error',
      500,
      env,
      rateLimitHeaders
    );
  }
}

export default {
  async fetch(
    request: Request,
    env: Env,
    _ctx: ExecutionContext
  ): Promise<Response> {
    return handleRequest(request, env);
  },
};
