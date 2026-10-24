/**
 * Automated Authentication and Security Test Suite for rocket-media-api
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  generateKeyPair,
  exportJWK,
  SignJWT,
  createLocalJWKSet,
} from 'jose';
import { handleRequest } from '../src/index.ts';
import { checkRateLimit } from '../src/rate-limiter.ts';

const PROJECT_ID = 'rocket-87c6a';

// Mock R2 Bucket
const mockR2Bucket = {
  get: async () => null,
  head: async () => null,
  put: async () => ({}),
  delete: async () => ({}),
  list: async () => ({ objects: [] }),
};

const mockEnv = {
  FIREBASE_PROJECT_ID: PROJECT_ID,
  MEDIA_BUCKET: mockR2Bucket,
};

test('Firebase ID Token Authentication & Security Suite', async (t) => {
  // Generate primary RSA key pair for testing
  const { publicKey, privateKey } = await generateKeyPair('RS256');
  const primaryJwk = await exportJWK(publicKey);
  primaryJwk.kid = 'test-key-primary';
  primaryJwk.alg = 'RS256';
  primaryJwk.use = 'sig';

  // Generate an untrusted secondary key pair (to test signature mismatch)
  const untrustedKeys = await generateKeyPair('RS256');

  const testJwks = createLocalJWKSet({ keys: [primaryJwk] });

  // Helper to create test tokens
  async function createToken({
    sub = 'test_user_uid_123',
    iss = `https://securetoken.google.com/${PROJECT_ID}`,
    aud = PROJECT_ID,
    expOffset = 3600,
    iatOffset = -10,
    authTimeOffset = -10,
    kid = 'test-key-primary',
    signingKey = privateKey,
    extraClaims = {},
  } = {}) {
    const now = Math.floor(Date.now() / 1000);
    const builder = new SignJWT({
      user_id: sub,
      email: 'testuser@example.com',
      ...(authTimeOffset !== undefined ? { auth_time: now + authTimeOffset } : {}),
      ...extraClaims,
    })
      .setProtectedHeader({ alg: 'RS256', kid })
      .setIssuer(iss)
      .setAudience(aud)
      .setIssuedAt(now + iatOffset)
      .setExpirationTime(now + expOffset);

    if (sub !== null && sub !== undefined) {
      builder.setSubject(sub);
    }

    return builder.sign(signingKey);
  }

  await t.test('1. CORS Preflight: returns 204 with CORS headers', async () => {
    const req = new Request('https://rocket-media-api.workers.dev/auth/check', {
      method: 'OPTIONS',
    });
    const res = await handleRequest(req, mockEnv, testJwks);
    assert.equal(res.status, 204);
    assert.equal(res.headers.get('Access-Control-Allow-Origin'), '*');
    assert.ok(res.headers.get('Access-Control-Allow-Methods')?.includes('GET'));
    assert.ok(res.headers.get('Access-Control-Allow-Headers')?.includes('Authorization'));
  });

  await t.test('2. Public Root / Health check returns operational status', async () => {
    const req = new Request('https://rocket-media-api.workers.dev/');
    const res = await handleRequest(req, mockEnv, testJwks);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.app, 'Rocket');
    assert.equal(body.status, 'operational');
    assert.equal(body.firebaseProjectId, PROJECT_ID);
  });

  await t.test('3. Missing Authorization header returns 401', async () => {
    const req = new Request('https://rocket-media-api.workers.dev/auth/check', {
      method: 'GET',
    });
    const res = await handleRequest(req, mockEnv, testJwks);
    assert.equal(res.status, 401);
    const body = await res.json();
    assert.equal(body.app, 'Rocket');
    assert.equal(body.status, 'error');
    assert.equal(body.code, 'auth/missing-authorization-header');
  });

  await t.test('4. Malformed Authorization header (no Bearer scheme) returns 401', async () => {
    const req = new Request('https://rocket-media-api.workers.dev/auth/check', {
      method: 'GET',
      headers: { Authorization: 'Basic somebase64credentials' },
    });
    const res = await handleRequest(req, mockEnv, testJwks);
    assert.equal(res.status, 401);
    const body = await res.json();
    assert.equal(body.code, 'auth/missing-authorization-header');
  });

  await t.test('5. Empty token string after Bearer returns 401', async () => {
    const req = new Request('https://rocket-media-api.workers.dev/auth/check', {
      method: 'GET',
      headers: { Authorization: 'Bearer   ' },
    });
    const res = await handleRequest(req, mockEnv, testJwks);
    assert.equal(res.status, 401);
    const body = await res.json();
    assert.equal(body.code, 'auth/missing-authorization-header');
  });

  await t.test('6. Malformed non-JWT token returns 401 auth/invalid-token', async () => {
    const req = new Request('https://rocket-media-api.workers.dev/auth/check', {
      method: 'GET',
      headers: { Authorization: 'Bearer this.is.notajwt' },
    });
    const res = await handleRequest(req, mockEnv, testJwks);
    assert.equal(res.status, 401);
    const body = await res.json();
    assert.equal(body.code, 'auth/invalid-token');
  });

  await t.test('7. Expired Firebase ID token returns 401 auth/token-expired', async () => {
    const expiredToken = await createToken({ expOffset: -120 }); // expired 2 minutes ago
    const req = new Request('https://rocket-media-api.workers.dev/auth/check', {
      method: 'GET',
      headers: { Authorization: `Bearer ${expiredToken}` },
    });
    const res = await handleRequest(req, mockEnv, testJwks);
    assert.equal(res.status, 401);
    const body = await res.json();
    assert.equal(body.code, 'auth/token-expired');
    assert.ok(body.message.includes('expired'));
  });

  await t.test('8. Wrong Firebase Project ID (audience mismatch) returns 401 auth/invalid-audience', async () => {
    const wrongAudToken = await createToken({ aud: 'wrong-firebase-project' });
    const req = new Request('https://rocket-media-api.workers.dev/auth/check', {
      method: 'GET',
      headers: { Authorization: `Bearer ${wrongAudToken}` },
    });
    const res = await handleRequest(req, mockEnv, testJwks);
    assert.equal(res.status, 401);
    const body = await res.json();
    assert.equal(body.code, 'auth/invalid-audience');
  });

  await t.test('9. Wrong Issuer mismatch returns 401 auth/invalid-issuer', async () => {
    const wrongIssToken = await createToken({
      iss: 'https://securetoken.google.com/malicious-project',
    });
    const req = new Request('https://rocket-media-api.workers.dev/auth/check', {
      method: 'GET',
      headers: { Authorization: `Bearer ${wrongIssToken}` },
    });
    const res = await handleRequest(req, mockEnv, testJwks);
    assert.equal(res.status, 401);
    const body = await res.json();
    assert.equal(body.code, 'auth/invalid-issuer');
  });

  await t.test('10. Invalid cryptographic signature returns 401 auth/invalid-signature', async () => {
    // Token signed with untrusted private key, but presenting kid of primary key
    const forgedToken = await createToken({
      signingKey: untrustedKeys.privateKey,
      kid: 'test-key-primary',
    });
    const req = new Request('https://rocket-media-api.workers.dev/auth/check', {
      method: 'GET',
      headers: { Authorization: `Bearer ${forgedToken}` },
    });
    const res = await handleRequest(req, mockEnv, testJwks);
    assert.equal(res.status, 401);
    const body = await res.json();
    assert.equal(body.code, 'auth/invalid-signature');
  });

  await t.test('11. Empty or missing subject (sub) UID returns 401 auth/invalid-user', async () => {
    const noSubToken = await createToken({ sub: '' });
    const req = new Request('https://rocket-media-api.workers.dev/auth/check', {
      method: 'GET',
      headers: { Authorization: `Bearer ${noSubToken}` },
    });
    const res = await handleRequest(req, mockEnv, testJwks);
    assert.equal(res.status, 401);
    const body = await res.json();
    assert.equal(body.code, 'auth/invalid-user');
  });

  await t.test('12. Future auth_time returns 401 auth/invalid-auth-time', async () => {
    const futureAuthToken = await createToken({ authTimeOffset: 3600 }); // 1 hour in future
    const req = new Request('https://rocket-media-api.workers.dev/auth/check', {
      method: 'GET',
      headers: { Authorization: `Bearer ${futureAuthToken}` },
    });
    const res = await handleRequest(req, mockEnv, testJwks);
    assert.equal(res.status, 401);
    const body = await res.json();
    assert.equal(body.code, 'auth/invalid-auth-time');
  });

  await t.test('13. Valid Firebase ID token returns 200 and uid without sensitive claim leakage', async () => {
    const validToken = await createToken({ sub: 'user_rocket_live_9988' });
    const req = new Request('https://rocket-media-api.workers.dev/auth/check', {
      method: 'GET',
      headers: { Authorization: `Bearer ${validToken}` },
    });
    const res = await handleRequest(req, mockEnv, testJwks);
    assert.equal(res.status, 200);
    const body = await res.json();

    // Verify exact contract
    assert.equal(body.status, 'ok');
    assert.equal(body.authenticated, true);
    assert.equal(body.uid, 'user_rocket_live_9988');

    // Confirm no raw token or claims leaked
    assert.equal(body.token, undefined);
    assert.equal(body.claims, undefined);
    assert.equal(body.email, undefined);
  });

  await t.test('14. Disallowed HTTP methods on /auth/check return 405 Method Not Allowed', async () => {
    const req = new Request('https://rocket-media-api.workers.dev/auth/check', {
      method: 'POST',
      headers: { Authorization: 'Bearer test' },
    });
    const res = await handleRequest(req, mockEnv, testJwks);
    assert.equal(res.status, 405);
    const body = await res.json();
    assert.equal(body.code, 'auth/method-not-allowed');
  });

  await t.test('15. Media operations require authentication (unauthenticated -> 401)', async () => {
    const req = new Request('https://rocket-media-api.workers.dev/media/upload', {
      method: 'POST',
    });
    const res = await handleRequest(req, mockEnv, testJwks);
    assert.equal(res.status, 401);
    const body = await res.json();
    assert.equal(body.code, 'auth/missing-authorization-header');
  });

  await t.test('16. Media operations validate authenticated payload when active', async () => {
    const validToken = await createToken({ sub: 'user_author_42' });

    // Upload attempt with empty body returns 400 validation error
    const uploadReq = new Request('https://rocket-media-api.workers.dev/media/upload', {
      method: 'POST',
      headers: { Authorization: `Bearer ${validToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    const uploadRes = await handleRequest(uploadReq, mockEnv, testJwks);
    assert.equal(uploadRes.status, 400);
    const uploadBody = await uploadRes.json();
    assert.equal(uploadBody.code, 'media/missing-base64');

    // Download attempt for non-existent file returns 404
    const downloadReq = new Request(
      'https://rocket-media-api.workers.dev/media/post/user_author_42/image123.jpg',
      {
        method: 'GET',
        headers: { Authorization: `Bearer ${validToken}` },
      }
    );
    const downloadRes = await handleRequest(downloadReq, mockEnv, testJwks);
    assert.equal(downloadRes.status, 404);
    const downloadBody = await downloadRes.json();
    assert.equal(downloadBody.code, 'media/not-found');

    // Delete attempt for non-existent file returns 404
    const deleteReq = new Request(
      'https://rocket-media-api.workers.dev/media/post/user_author_42/image123.jpg',
      {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${validToken}` },
      }
    );
    const deleteRes = await handleRequest(deleteReq, mockEnv, testJwks);
    assert.equal(deleteRes.status, 404);
    const deleteBody = await deleteRes.json();
    assert.equal(deleteBody.code, 'media/not-found');
  });

  await t.test('17. Rate limiter enforces request limits', async () => {
    const ip = '198.51.100.77';
    // Consume quota
    for (let i = 0; i < 120; i++) {
      const res = checkRateLimit(ip, 120, 60000);
      assert.equal(res.allowed, true);
    }
    // 121st request must be denied
    const blocked = checkRateLimit(ip, 120, 60000);
    assert.equal(blocked.allowed, false);
    assert.equal(blocked.remaining, 0);
  });
});
