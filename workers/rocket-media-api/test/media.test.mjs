/**
 * Comprehensive Security & Authorization Test Suite for rocket-media-api
 *
 * Verifies against Rocket's actual Firestore data model:
 * - Direct conversations: /conversations/{conversationId} (participantA / participantB)
 * - Group chats: /groups/{groupId} (memberIds)
 * - Posts: /userFriends/{viewerUid}_{authorUid} (accepted friendships)
 *
 * Security tests:
 * 1. Forged public visibility prevention (chat media is strictly private)
 * 2. Forged direct conversation metadata rejection
 * 3. Forged group metadata rejection
 * 4. Legitimate participant direct chat access & non-participant 403
 * 5. Legitimate member group chat access & non-member 403
 * 6. Legitimate friend post access & non-friend 403
 * 7. Magic-byte signature verification for every supported MIME type
 * 8. Rejection of spoofed / corrupt files
 * 9. Size limits: kind boundaries and upfront Content-Length checking
 * 10. Malformed base64 encoding rejection
 * 11. Conditional GET (304) only AFTER authorization verification
 * 12. Owner-only deletion and non-owner 403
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

const PROJECT_ID = 'rocket-87c6a';

// In-memory Mock R2 Bucket
function createMockR2Bucket() {
  const store = new Map();

  return {
    async put(key, value, options = {}) {
      const bytes = value instanceof Uint8Array ? value : new Uint8Array(value);
      const record = {
        key,
        size: bytes.byteLength,
        httpMetadata: options.httpMetadata || {},
        customMetadata: options.customMetadata || {},
        httpEtag: `"mock-etag-${key.replace(/[^a-zA-Z0-9]/g, '')}"`,
        body: bytes,
      };
      store.set(key, record);
      return record;
    },
    async get(key) {
      const record = store.get(key);
      if (!record) return null;
      return {
        key: record.key,
        size: record.size,
        httpMetadata: record.httpMetadata,
        customMetadata: record.customMetadata,
        httpEtag: record.httpEtag,
        body: record.body,
      };
    },
    async head(key) {
      const record = store.get(key);
      if (!record) return null;
      return {
        key: record.key,
        size: record.size,
        httpMetadata: record.httpMetadata,
        customMetadata: record.customMetadata,
        httpEtag: record.httpEtag,
      };
    },
    async delete(key) {
      store.delete(key);
    },
  };
}

// Mock Firestore Database simulating /conversations, /groups, and /userFriends
function createMockFirestore(fixtures = {}) {
  const docs = new Map(Object.entries(fixtures));

  return async (url, init) => {
    // URL pattern: https://firestore.googleapis.com/v1/projects/.../databases/(default)/documents/{docPath}
    const match = url.match(/\/databases\/\(default\)\/documents\/(.+)$/);
    if (!match) {
      return new Response(JSON.stringify({ error: { message: 'Not found' } }), { status: 404 });
    }

    const docPath = match[1];
    const doc = docs.get(docPath);

    if (!doc) {
      return new Response(JSON.stringify({ error: { message: 'Not found' } }), { status: 404 });
    }

    return new Response(JSON.stringify(doc), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };
}

test('Cloudflare R2 Media Backend — Rigorous Security Audit & Authorization Suite', async (t) => {
  const { publicKey, privateKey } = await generateKeyPair('RS256');
  const jwk = await exportJWK(publicKey);
  jwk.kid = 'media-audit-key';
  jwk.alg = 'RS256';
  jwk.use = 'sig';

  const testJwks = createLocalJWKSet({ keys: [jwk] });
  const mockBucket = createMockR2Bucket();

  // Test users
  const userAlice = 'user_alice_111';
  const userBob = 'user_bob_222';
  const userCharlie = 'user_charlie_333';
  const userEve = 'user_eve_attacker';

  // Seed Firestore data
  const firestoreFixtures = {
    // Direct conversation between Alice and Bob
    'conversations/conv_alice_bob': {
      fields: {
        participantA: { stringValue: userAlice },
        participantB: { stringValue: userBob },
      },
    },
    // Group chat with Alice and Bob
    'groups/group_rocket_devs': {
      fields: {
        name: { stringValue: 'Rocket Devs' },
        memberIds: {
          arrayValue: {
            values: [
              { stringValue: userAlice },
              { stringValue: userBob },
            ],
          },
        },
      },
    },
    // Friendships: Alice <-> Bob are friends
    [`userFriends/${userAlice}_${userBob}`]: {
      fields: { ownerId: { stringValue: userAlice }, friendId: { stringValue: userBob } },
    },
    [`userFriends/${userBob}_${userAlice}`]: {
      fields: { ownerId: { stringValue: userBob }, friendId: { stringValue: userAlice } },
    },
    // Note: Charlie and Eve are NOT friends with Alice, nor in the group/conversation
  };

  const mockFirestoreFetcher = createMockFirestore(firestoreFixtures);
  const mockEnv = {
    FIREBASE_PROJECT_ID: PROJECT_ID,
    MEDIA_BUCKET: mockBucket,
    FIRESTORE_FETCHER: mockFirestoreFetcher,
  };

  async function createToken(uid) {
    const now = Math.floor(Date.now() / 1000);
    return new SignJWT({ user_id: uid, sub: uid })
      .setProtectedHeader({ alg: 'RS256', kid: 'media-audit-key' })
      .setIssuer(`https://securetoken.google.com/${PROJECT_ID}`)
      .setAudience(PROJECT_ID)
      .setIssuedAt(now - 10)
      .setExpirationTime(now + 3600)
      .setSubject(uid)
      .sign(privateKey);
  }

  const tokenAlice = await createToken(userAlice);
  const tokenBob = await createToken(userBob);
  const tokenCharlie = await createToken(userCharlie);
  const tokenEve = await createToken(userEve);

  // File fixtures
  const validJpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
  const validPng = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
  const validGif = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x01, 0x00]);
  const validWebp = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x00, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50]);
  const validPdf = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]);
  const validMp4 = new Uint8Array([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x70, 0x34, 0x32]);
  const validM4a = new Uint8Array([0x00, 0x00, 0x00, 0x1c, 0x66, 0x74, 0x79, 0x70, 0x4d, 0x34, 0x41, 0x20]);
  const validMp3Id3 = new Uint8Array([0x49, 0x44, 0x33, 0x03, 0x00, 0x00, 0x00, 0x00]);
  const validMp3Sync = new Uint8Array([0xff, 0xfb, 0x90, 0x44, 0x00, 0x00]);
  const validWebm = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86]);

  let alicePostKey = '';
  let aliceDirectChatKey = '';
  let aliceGroupChatKey = '';

  // 1. FORGED PUBLIC VISIBILITY AUDIT
  await t.test('1. Security: Chat upload cannot be forced public (overrides client visibility to private)', async () => {
    const req = new Request('https://rocket-media-api.workers.dev/media/upload', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenAlice}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        base64: Buffer.from(validPng).toString('base64'),
        mimeType: 'image/png',
        kind: 'chat',
        visibility: 'public', // Attempting to make chat media public
        conversationId: 'conv_alice_bob',
      }),
    });
    const res = await handleRequest(req, mockEnv, testJwks);
    assert.equal(res.status, 201);
    const body = await res.json();
    assert.equal(body.data.visibility, 'private', 'Chat media MUST be stored as private');
    aliceDirectChatKey = body.data.key;
  });

  // 2. FORGED CONVERSATION METADATA AUDIT
  await t.test('2. Security: Attacker cannot attach media to conversations they do not belong to', async () => {
    const req = new Request('https://rocket-media-api.workers.dev/media/upload', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenEve}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        base64: Buffer.from(validJpeg).toString('base64'),
        mimeType: 'image/jpeg',
        kind: 'chat',
        conversationId: 'conv_alice_bob', // Eve is NOT in this conversation
      }),
    });
    const res = await handleRequest(req, mockEnv, testJwks);
    assert.equal(res.status, 403);
    const body = await res.json();
    assert.equal(body.code, 'media/invalid-conversation');
  });

  // 3. FORGED GROUP METADATA AUDIT
  await t.test('3. Security: Non-member cannot upload media to a group chat', async () => {
    const req = new Request('https://rocket-media-api.workers.dev/media/upload', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenEve}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        base64: Buffer.from(validJpeg).toString('base64'),
        mimeType: 'image/jpeg',
        kind: 'chat',
        groupId: 'group_rocket_devs', // Eve is NOT in this group
      }),
    });
    const res = await handleRequest(req, mockEnv, testJwks);
    assert.equal(res.status, 403);
    const body = await res.json();
    assert.equal(body.code, 'media/invalid-group');
  });

  // 4. LEGITIMATE DIRECT CHAT ACCESS & NON-PARTICIPANT 403
  await t.test('4. Authorization: Bob (participant) can retrieve direct chat media', async () => {
    const req = new Request(`https://rocket-media-api.workers.dev/media/${aliceDirectChatKey}`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${tokenBob}` },
    });
    const res = await handleRequest(req, mockEnv, testJwks);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('Content-Type'), 'image/png');
  });

  await t.test('5. Authorization: Charlie (non-participant) DENIED direct chat media (403)', async () => {
    const req = new Request(`https://rocket-media-api.workers.dev/media/${aliceDirectChatKey}`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${tokenCharlie}` },
    });
    const res = await handleRequest(req, mockEnv, testJwks);
    assert.equal(res.status, 403);
    const body = await res.json();
    assert.equal(body.code, 'media/access-denied');
  });

  // 5. LEGITIMATE GROUP CHAT ACCESS & NON-MEMBER 403
  await t.test('6. Group chat upload: Alice uploads group media', async () => {
    const req = new Request('https://rocket-media-api.workers.dev/media/upload', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenAlice}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        base64: Buffer.from(validMp4).toString('base64'),
        mimeType: 'video/mp4',
        kind: 'chat',
        groupId: 'group_rocket_devs',
      }),
    });
    const res = await handleRequest(req, mockEnv, testJwks);
    assert.equal(res.status, 201);
    const body = await res.json();
    aliceGroupChatKey = body.data.key;
  });

  await t.test('7. Authorization: Bob (group member) can retrieve group chat video', async () => {
    const req = new Request(`https://rocket-media-api.workers.dev/media/${aliceGroupChatKey}`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${tokenBob}` },
    });
    const res = await handleRequest(req, mockEnv, testJwks);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('Content-Type'), 'video/mp4');
  });

  await t.test('8. Authorization: Charlie (non-member) DENIED group chat video (403)', async () => {
    const req = new Request(`https://rocket-media-api.workers.dev/media/${aliceGroupChatKey}`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${tokenCharlie}` },
    });
    const res = await handleRequest(req, mockEnv, testJwks);
    assert.equal(res.status, 403);
    const body = await res.json();
    assert.equal(body.code, 'media/access-denied');
  });

  // 6. PRIVATE POSTS & FRIENDSHIP VERIFICATION
  await t.test('9. Post upload: Alice uploads post media (stored as private to friends)', async () => {
    const req = new Request('https://rocket-media-api.workers.dev/media/upload', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenAlice}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        base64: Buffer.from(validJpeg).toString('base64'),
        mimeType: 'image/jpeg',
        kind: 'post',
      }),
    });
    const res = await handleRequest(req, mockEnv, testJwks);
    assert.equal(res.status, 201);
    const body = await res.json();
    alicePostKey = body.data.key;
  });

  await t.test('10. Authorization: Bob (friend) can retrieve Alice post media (200 OK)', async () => {
    const req = new Request(`https://rocket-media-api.workers.dev/media/${alicePostKey}`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${tokenBob}` },
    });
    const res = await handleRequest(req, mockEnv, testJwks);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('Content-Type'), 'image/jpeg');
  });

  await t.test('11. Authorization: Charlie (non-friend) DENIED Alice post media (403)', async () => {
    const req = new Request(`https://rocket-media-api.workers.dev/media/${alicePostKey}`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${tokenCharlie}` },
    });
    const res = await handleRequest(req, mockEnv, testJwks);
    assert.equal(res.status, 403);
    const body = await res.json();
    assert.equal(body.code, 'media/access-denied');
  });

  // 7. FILE SIGNATURES FOR EVERY SUPPORTED FORMAT
  await t.test('12. Format validation: JPEG, PNG, GIF, WebP, PDF, MP4, M4A, MP3, WebM', async () => {
    const formats = [
      { mime: 'image/jpeg', bytes: validJpeg },
      { mime: 'image/png', bytes: validPng },
      { mime: 'image/gif', bytes: validGif },
      { mime: 'image/webp', bytes: validWebp },
      { mime: 'application/pdf', bytes: validPdf },
      { mime: 'video/mp4', bytes: validMp4 },
      { mime: 'audio/m4a', bytes: validM4a },
      { mime: 'audio/mpeg', bytes: validMp3Id3 },
      { mime: 'audio/mp3', bytes: validMp3Sync },
      { mime: 'video/webm', bytes: validWebm },
    ];

    for (const item of formats) {
      const req = new Request('https://rocket-media-api.workers.dev/media/upload', {
        method: 'POST',
        headers: { Authorization: `Bearer ${tokenAlice}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          base64: Buffer.from(item.bytes).toString('base64'),
          mimeType: item.mime,
          kind: 'post',
        }),
      });
      const res = await handleRequest(req, mockEnv, testJwks);
      assert.equal(res.status, 201, `Failed to accept valid format: ${item.mime}`);
    }
  });

  await t.test('13. Format validation: Rejects mismatched MIME and corrupted signatures', async () => {
    const corrupted = [
      { mime: 'image/jpeg', bytes: Buffer.from('NOT A JPEG') },
      { mime: 'image/png', bytes: Buffer.from('NOT A PNG') },
      { mime: 'application/pdf', bytes: Buffer.from('NOT A PDF') },
      { mime: 'audio/mpeg', bytes: Buffer.from('NOT AN MP3') },
      { mime: 'video/mp4', bytes: Buffer.from('NOT AN MP4') },
    ];

    for (const item of corrupted) {
      const req = new Request('https://rocket-media-api.workers.dev/media/upload', {
        method: 'POST',
        headers: { Authorization: `Bearer ${tokenAlice}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          base64: item.bytes.toString('base64'),
          mimeType: item.mime,
          kind: 'post',
        }),
      });
      const res = await handleRequest(req, mockEnv, testJwks);
      assert.equal(res.status, 400, `Should reject corrupt signature for: ${item.mime}`);
      const body = await res.json();
      assert.equal(body.code, 'media/corrupt-or-mismatched-file');
    }
  });

  // 8. SIZE LIMITS & MEMORY EXHAUSTION PROTECTION
  await t.test('14. Size limits: Rejects upload exceeding kind quota (e.g. avatar > 5 MB)', async () => {
    // 6 MB buffer with PNG header
    const oversizedPng = new Uint8Array(6 * 1024 * 1024);
    oversizedPng.set(validPng);

    const req = new Request('https://rocket-media-api.workers.dev/media/upload', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenAlice}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        base64: Buffer.from(oversizedPng).toString('base64'),
        mimeType: 'image/png',
        kind: 'profile', // max 5 MB
      }),
    });
    const res = await handleRequest(req, mockEnv, testJwks);
    assert.equal(res.status, 413);
    const body = await res.json();
    assert.equal(body.code, 'media/file-too-large');
  });

  await t.test('15. Memory protection: Upfront Content-Length check rejects requests > 52 MB', async () => {
    const req = new Request('https://rocket-media-api.workers.dev/media/upload', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenAlice}`,
        'Content-Type': 'application/octet-stream',
        'Content-Length': '70000000', // 70 MB claimed
      },
      body: new Uint8Array([0]),
    });
    const res = await handleRequest(req, mockEnv, testJwks);
    assert.equal(res.status, 413);
    const body = await res.json();
    assert.equal(body.code, 'media/file-too-large');
  });

  await t.test('16. Validation: Rejects malformed base64 with invalid characters', async () => {
    const req = new Request('https://rocket-media-api.workers.dev/media/upload', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenAlice}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        base64: '!!!NOT_BASE_64@@@',
        mimeType: 'image/jpeg',
      }),
    });
    const res = await handleRequest(req, mockEnv, testJwks);
    assert.equal(res.status, 400);
    const body = await res.json();
    assert.equal(body.code, 'media/invalid-base64');
  });

  // 9. CONDITIONAL GET & CACHING INTEGRITY
  await t.test('17. Conditional GET: Unauthorized user receives 403 even with valid ETag', async () => {
    // Get ETag using Alice
    const aliceReq = new Request(`https://rocket-media-api.workers.dev/media/${alicePostKey}`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${tokenAlice}` },
    });
    const aliceRes = await handleRequest(aliceReq, mockEnv, testJwks);
    const etag = aliceRes.headers.get('ETag');
    assert.ok(etag);

    // Charlie (non-friend) attempts conditional request with the known ETag
    const charlieReq = new Request(`https://rocket-media-api.workers.dev/media/${alicePostKey}`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${tokenCharlie}`,
        'If-None-Match': etag,
      },
    });
    const charlieRes = await handleRequest(charlieReq, mockEnv, testJwks);
    // Must be 403 Forbidden! Must NEVER return 304 to an unauthorized user!
    assert.equal(charlieRes.status, 403);
  });

  await t.test('18. Conditional GET: Legitimate user receives 304 with matching ETag', async () => {
    const aliceReq = new Request(`https://rocket-media-api.workers.dev/media/${alicePostKey}`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${tokenAlice}` },
    });
    const aliceRes = await handleRequest(aliceReq, mockEnv, testJwks);
    const etag = aliceRes.headers.get('ETag');

    const cachedReq = new Request(`https://rocket-media-api.workers.dev/media/${alicePostKey}`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${tokenAlice}`,
        'If-None-Match': etag,
      },
    });
    const cachedRes = await handleRequest(cachedReq, mockEnv, testJwks);
    assert.equal(cachedRes.status, 304);
  });

  // 10. DELETION & PATH SECURITY
  await t.test('19. Deletion: Non-owner CANNOT delete media (403 Forbidden)', async () => {
    const req = new Request(`https://rocket-media-api.workers.dev/media/${alicePostKey}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${tokenEve}` },
    });
    const res = await handleRequest(req, mockEnv, testJwks);
    assert.equal(res.status, 403);
    const body = await res.json();
    assert.equal(body.code, 'media/delete-forbidden');
  });

  await t.test('20. Deletion: Owner deletes own media (200 OK)', async () => {
    const req = new Request(`https://rocket-media-api.workers.dev/media/${alicePostKey}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${tokenAlice}` },
    });
    const res = await handleRequest(req, mockEnv, testJwks);
    assert.equal(res.status, 200);

    // Verify it is gone (404)
    const checkReq = new Request(`https://rocket-media-api.workers.dev/media/${alicePostKey}`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${tokenAlice}` },
    });
    const checkRes = await handleRequest(checkReq, mockEnv, testJwks);
    assert.equal(checkRes.status, 404);
  });

  // 11. EMERGENCY KILLSWITCH & RECOVERY
  await t.test('21. Emergency Killswitch: DISABLE_UPLOADS="true" rejects uploads with HTTP 503', async () => {
    const disabledEnv = {
      ...mockEnv,
      DISABLE_UPLOADS: 'true',
    };

    const req = new Request('https://rocket-media-api.workers.dev/media/upload', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenAlice}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        kind: 'post',
        mimeType: 'image/jpeg',
        base64: 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=',
      }),
    });

    const res = await handleRequest(req, disabledEnv, testJwks);
    assert.equal(res.status, 503);
    const body = await res.json();
    assert.equal(body.code, 'media/uploads-disabled');
    assert.match(body.message, /temporarily disabled/i);

    // Also verify case-insensitive "TRUE" and "1"
    const resUpper = await handleRequest(req, { ...mockEnv, DISABLE_UPLOADS: 'TRUE' }, testJwks);
    assert.equal(resUpper.status, 503);

    const resOne = await handleRequest(req, { ...mockEnv, DISABLE_UPLOADS: '1' }, testJwks);
    assert.equal(resOne.status, 503);
  });

  await t.test('22. Emergency Killswitch: Existing media remains accessible via GET even when uploads are disabled', async () => {
    // 1. First upload an asset under standard env
    const uploadReq = new Request('https://rocket-media-api.workers.dev/media/upload', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenAlice}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        kind: 'post',
        mimeType: 'image/jpeg',
        base64: 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=',
      }),
    });
    const uploadRes = await handleRequest(uploadReq, mockEnv, testJwks);
    assert.equal(uploadRes.status, 201);
    const { data } = await uploadRes.json();
    const uploadedKey = data.key;

    // 2. Set DISABLE_UPLOADS = 'true'
    const disabledEnv = {
      ...mockEnv,
      DISABLE_UPLOADS: 'true',
    };

    // 3. Alice retrieves the existing media under the disabled env -> MUST SUCCEED (200 OK)
    const getReq = new Request(`https://rocket-media-api.workers.dev/media/${uploadedKey}`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${tokenAlice}` },
    });
    const getRes = await handleRequest(getReq, disabledEnv, testJwks);
    assert.equal(getRes.status, 200);
    assert.equal(getRes.headers.get('Content-Type'), 'image/jpeg');
  });
});
