/**
 * CORS and HTTP Response Helpers for rocket-media-api
 */

import { ApiErrorResponse, ApiSuccessResponse, Env } from './types';

export function getCorsHeaders(env?: Partial<Env>): Record<string, string> {
  return {
    'Access-Control-Allow-Origin': env?.ALLOWED_ORIGIN || '*',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS, HEAD',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type, X-Requested-With',
    'Access-Control-Max-Age': '86400',
  };
}

export function handleOptions(env?: Partial<Env>): Response {
  return new Response(null, {
    status: 204,
    headers: getCorsHeaders(env),
  });
}

export function jsonResponse<T>(
  data: T,
  status: number = 200,
  env?: Partial<Env>,
  extraHeaders?: Record<string, string>
): Response {
  const headers = new Headers({
    'Content-Type': 'application/json; charset=utf-8',
    ...getCorsHeaders(env),
    ...extraHeaders,
  });

  return new Response(JSON.stringify(data), {
    status,
    headers,
  });
}

export function jsonError(
  message: string,
  code: string,
  status: number = 400,
  env?: Partial<Env>,
  extraHeaders?: Record<string, string>
): Response {
  const body: ApiErrorResponse = {
    app: 'Rocket',
    status: 'error',
    code,
    message,
  };

  return jsonResponse(body, status, env, extraHeaders);
}
