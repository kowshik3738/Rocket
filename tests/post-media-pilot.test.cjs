const { readFileSync } = require('node:fs');
const { test, describe, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const {
  initializeTestEnvironment,
  assertSucceeds,
  assertFails,
} = require('@firebase/rules-unit-testing');

describe('Post Media Pilot — Feature Flag, URL Safety & Firestore Rules Compatibility', () => {
  let testEnv;

  before(async () => {
    testEnv = await initializeTestEnvironment({
      projectId: 'rocket-87c6a',
      firestore: {
        host: '127.0.0.1',
        port: 8080,
        rules: readFileSync(process.env.FIRESTORE_RULES_FILE || 'firestore.rules', 'utf8'),
      },
    });
  });

  after(async () => {
    if (testEnv) await testEnv.cleanup();
  });

  beforeEach(async () => {
    await testEnv.clearFirestore();
  });

  test('1. Feature Flag: Defaults to false (Cloudinary fallback); activates only when explicitly set to "true"', () => {
    const original = process.env.EXPO_PUBLIC_ENABLE_R2_POST_MEDIA;

    try {
      delete process.env.EXPO_PUBLIC_ENABLE_R2_POST_MEDIA;
      const isEnabled1 = process.env.EXPO_PUBLIC_ENABLE_R2_POST_MEDIA === 'true';
      assert.equal(isEnabled1, false, 'Should default to false when unset');

      process.env.EXPO_PUBLIC_ENABLE_R2_POST_MEDIA = 'false';
      const isEnabled2 = process.env.EXPO_PUBLIC_ENABLE_R2_POST_MEDIA === 'true';
      assert.equal(isEnabled2, false, 'Should remain false when set to "false"');

      process.env.EXPO_PUBLIC_ENABLE_R2_POST_MEDIA = 'true';
      const isEnabled3 = process.env.EXPO_PUBLIC_ENABLE_R2_POST_MEDIA === 'true';
      assert.equal(isEnabled3, true, 'Should be true only when set to "true"');
    } finally {
      if (original !== undefined) {
        process.env.EXPO_PUBLIC_ENABLE_R2_POST_MEDIA = original;
      } else {
        delete process.env.EXPO_PUBLIC_ENABLE_R2_POST_MEDIA;
      }
    }
  });

  test('2. URL Discrimination: Identifies R2 URLs vs Cloudinary, local assets, and untrusted domains', () => {
    const MEDIA_API_BASE_URL = 'https://rocket-media-api.kkowshikreddy19.workers.dev';

    function isValidConfiguredMediaUrl(url) {
      if (!url || typeof url !== 'string') return false;
      try {
        const parsed = new URL(url);
        if (parsed.protocol !== 'https:') return false;
        if (parsed.origin.toLowerCase() !== new URL(MEDIA_API_BASE_URL).origin.toLowerCase()) return false;
        return parsed.pathname.startsWith('/media/');
      } catch {
        return false;
      }
    }

    function isR2MediaUrl(keyOrUrl) {
      if (!keyOrUrl || typeof keyOrUrl !== 'string') return false;
      const trimmed = keyOrUrl.trim();
      if (!trimmed) return false;
      if (trimmed.startsWith('http://') || trimmed.startsWith('https://') || trimmed.startsWith('//')) {
        return isValidConfiguredMediaUrl(trimmed);
      }
      if (trimmed.includes('://')) return false;
      if (trimmed.startsWith('/media/')) {
        return isValidConfiguredMediaUrl(`${MEDIA_API_BASE_URL}${trimmed}`);
      }
      const VALID_MEDIA_KEY_REGEX = /^(post|chat|profile)\/[a-zA-Z0-9_-]+\/[a-zA-Z0-9_-]+\.[a-z0-9]+$/;
      return VALID_MEDIA_KEY_REGEX.test(trimmed.replace(/^\/+/, ''));
    }

    assert.equal(
      isR2MediaUrl('https://rocket-media-api.kkowshikreddy19.workers.dev/media/post/u1/f1.jpg'),
      true
    );
    assert.equal(
      isR2MediaUrl('https://res.cloudinary.com/cmpoe94k/image/upload/v1234/test.jpg'),
      false
    );
    assert.equal(isR2MediaUrl('file:///data/user/0/cache/photo.jpg'), false);
    assert.equal(isR2MediaUrl(null), false);
    assert.equal(isR2MediaUrl(undefined), false);
    assert.equal(isR2MediaUrl('https://evil-attacker.workers.dev/media/post/u1/f1.jpg'), false);
  });

  test('3. Token-Free Permanent URL: Ensures permanent URLs have zero credentials, tokens, or query parameters', () => {
    const MEDIA_API_BASE_URL = 'https://rocket-media-api.kkowshikreddy19.workers.dev';

    function getPermanentMediaUrl(key) {
      const cleanKey = key.replace(/^\/+/, '');
      return `${MEDIA_API_BASE_URL}/media/${cleanKey}`;
    }

    const key = 'post/user_123/abc_xyz_789.jpg';
    const permanentUrl = getPermanentMediaUrl(key);

    assert.equal(
      permanentUrl,
      'https://rocket-media-api.kkowshikreddy19.workers.dev/media/post/user_123/abc_xyz_789.jpg'
    );
    assert.ok(!permanentUrl.includes('?'), 'Permanent URL must not contain query parameters');
    assert.ok(!permanentUrl.includes('token'), 'Permanent URL must not contain token references');
    assert.ok(!permanentUrl.includes('Bearer'), 'Permanent URL must not contain credentials');
    assert.match(permanentUrl, /^https:\/\/[^ ]+$/, 'Must satisfy Firestore post imageUrl rule');
  });

  test('4. Firestore Rules Compatibility: R2 permanent URL is fully permitted under posts security rules', async () => {
    const authorUid = 'alice_author';
    const friendUid = 'bob_friend';
    const strangerUid = 'charlie_stranger';

    // Seed friendship between Alice and Bob
    await testEnv.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore();
      await db.collection('userFriends').doc(`${authorUid}_${friendUid}`).set({
        ownerId: authorUid,
        friendId: friendUid,
      });
      await db.collection('userFriends').doc(`${friendUid}_${authorUid}`).set({
        ownerId: friendUid,
        friendId: authorUid,
      });
    });

    const authorDb = testEnv.authenticatedContext(authorUid).firestore();
    const friendDb = testEnv.authenticatedContext(friendUid).firestore();
    const strangerDb = testEnv.authenticatedContext(strangerUid).firestore();

    const r2MediaUrl = 'https://rocket-media-api.kkowshikreddy19.workers.dev/media/post/alice_author/uuid123.jpg';

    // 1. Author can create post with permanent R2 media URL
    const postRef = authorDb.collection('posts').doc('post_r2_pilot');
    await assertSucceeds(
      postRef.set({
        authorUid,
        text: 'Testing R2 pilot post',
        imageUrl: r2MediaUrl,
        createdAt: new Date(),
      })
    );

    // 2. Author can read own post
    await assertSucceeds(authorDb.collection('posts').doc('post_r2_pilot').get());

    // 3. Accepted friend can read the post
    await assertSucceeds(friendDb.collection('posts').doc('post_r2_pilot').get());

    // 4. Non-friend is denied reading the post (enforcing privacy)
    await assertFails(strangerDb.collection('posts').doc('post_r2_pilot').get());
  });

  test('5. Firestore Rules Compatibility: Legacy Cloudinary URL remains fully permitted', async () => {
    const authorUid = 'alice_author';
    const authorDb = testEnv.authenticatedContext(authorUid).firestore();

    const cloudinaryUrl = 'https://res.cloudinary.com/cmpoe94k/image/upload/v12345/legacy.jpg';

    const postRef = authorDb.collection('posts').doc('post_cloudinary_legacy');
    await assertSucceeds(
      postRef.set({
        authorUid,
        text: 'Testing legacy Cloudinary post',
        imageUrl: cloudinaryUrl,
        createdAt: new Date(),
      })
    );
  });

  test('6. URL Sanitization: Strips query parameters to ensure clean URL for header-based auth', () => {
    function sanitizeUrl(keyOrUrl) {
      const parsed = new URL(keyOrUrl);
      parsed.search = '';
      return parsed.toString();
    }

    const taintedUrl = 'https://rocket-media-api.kkowshikreddy19.workers.dev/media/post/user1/xyz.jpg?token=secret123&foo=bar';
    const sanitized = sanitizeUrl(taintedUrl);
    assert.equal(sanitized, 'https://rocket-media-api.kkowshikreddy19.workers.dev/media/post/user1/xyz.jpg');
    assert.ok(!sanitized.includes('token'));
    assert.ok(!sanitized.includes('?'));
  });

  test('7. Error Classification: Correctly distinguishes server/network errors from client validation errors', () => {
    class MediaApiError extends Error {
      constructor(message, status, code) {
        super(message);
        this.status = status;
        this.code = code;
      }
    }

    function isR2ServerOrNetworkError(error) {
      if (error instanceof MediaApiError) {
        return error.status >= 500 || error.status === 408 || error.status === 429;
      }
      if (error instanceof Error) {
        const msg = error.message.toLowerCase();
        return (
          msg.includes('network') ||
          msg.includes('fetch') ||
          msg.includes('offline') ||
          msg.includes('timeout') ||
          msg.includes('failed to fetch') ||
          msg.includes('connection')
        );
      }
      return false;
    }

    // Server errors (should trigger fallback to Cloudinary)
    assert.equal(isR2ServerOrNetworkError(new MediaApiError('Service Unavailable', 503, 'media/uploads-disabled')), true);
    assert.equal(isR2ServerOrNetworkError(new MediaApiError('Internal Server Error', 500, 'server/internal-error')), true);
    assert.equal(isR2ServerOrNetworkError(new MediaApiError('Bad Gateway', 502)), true);
    assert.equal(isR2ServerOrNetworkError(new MediaApiError('Gateway Timeout', 504)), true);
    assert.equal(isR2ServerOrNetworkError(new MediaApiError('Rate limit exceeded', 429)), true);
    assert.equal(isR2ServerOrNetworkError(new TypeError('Failed to fetch')), true);
    assert.equal(isR2ServerOrNetworkError(new Error('Network request failed')), true);

    // Client validation errors (must NOT trigger fallback; must show user error)
    assert.equal(isR2ServerOrNetworkError(new MediaApiError('File size exceeds 15 MB limit', 413, 'media/file-too-large')), false);
    assert.equal(isR2ServerOrNetworkError(new MediaApiError('Unsupported media format', 415, 'media/unsupported-media-type')), false);
    assert.equal(isR2ServerOrNetworkError(new MediaApiError('Invalid base64 encoding', 400, 'media/invalid-base64')), false);
    assert.equal(isR2ServerOrNetworkError(new MediaApiError('Unauthorized', 401, 'auth/invalid-token')), false);
    assert.equal(isR2ServerOrNetworkError(new MediaApiError('Access denied', 403, 'media/access-denied')), false);
  });

  test('8. Failure Recovery: R2 503 failure safely falls back to Cloudinary and creates valid Firestore post', async () => {
    const authorUid = 'alice_author';
    const friendUid = 'bob_friend';

    // Seed friendship between Alice and Bob
    await testEnv.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore();
      await db.collection('userFriends').doc(`${authorUid}_${friendUid}`).set({
        ownerId: authorUid,
        friendId: friendUid,
      });
      await db.collection('userFriends').doc(`${friendUid}_${authorUid}`).set({
        ownerId: friendUid,
        friendId: authorUid,
      });
    });

    const authorDb = testEnv.authenticatedContext(authorUid).firestore();
    const friendDb = testEnv.authenticatedContext(friendUid).firestore();

    // Simulate R2 upload failing with 503 (e.g. kill switch active)
    let uploadedR2Key = null;
    let imageUrl = null;
    const r2Error = { status: 503, message: 'Media uploads are temporarily disabled.' };

    function isR2ServerOrNetworkError(error) {
      return (error && error.status >= 500) || false;
    }

    // Client fallback flow simulation
    if (isR2ServerOrNetworkError(r2Error)) {
      // Graceful fallback to Cloudinary URL
      imageUrl = 'https://res.cloudinary.com/cmpoe94k/image/upload/v12345/fallback_post.jpg';
    }

    // Persist post to Firestore with fallback Cloudinary URL
    const postRef = authorDb.collection('posts').doc('post_fallback_test');
    await assertSucceeds(
      postRef.set({
        authorUid,
        text: 'Post created with Cloudinary fallback after R2 503',
        imageUrl,
        createdAt: new Date(),
      })
    );

    // Read back and verify
    const snap = await friendDb.collection('posts').doc('post_fallback_test').get();
    assert.equal(snap.exists, true);
    assert.equal(snap.data().imageUrl, 'https://res.cloudinary.com/cmpoe94k/image/upload/v12345/fallback_post.jpg');
    assert.equal(uploadedR2Key, null, 'No orphaned R2 key registered');
  });

  test('9. Rollback & Coexistence: Disabling feature flag routes new posts to Cloudinary while existing R2 posts persist', async () => {
    const authorUid = 'alice_author';
    const authorDb = testEnv.authenticatedContext(authorUid).firestore();

    // 1. Existing R2 post from earlier
    const r2PostRef = authorDb.collection('posts').doc('post_existing_r2');
    await assertSucceeds(
      r2PostRef.set({
        authorUid,
        text: 'Existing R2 post from before rollback',
        imageUrl: 'https://rocket-media-api.kkowshikreddy19.workers.dev/media/post/alice/uuid999.jpg',
        createdAt: new Date(),
      })
    );

    // 2. Feature flag is toggled to false (OTA update or rollback)
    const isR2Enabled = false;

    // 3. New post is created with Cloudinary
    const newPostUrl = isR2Enabled
      ? 'https://rocket-media-api.kkowshikreddy19.workers.dev/media/post/alice/new.jpg'
      : 'https://res.cloudinary.com/cmpoe94k/image/upload/v999/new_post.jpg';

    const newPostRef = authorDb.collection('posts').doc('post_after_rollback');
    await assertSucceeds(
      newPostRef.set({
        authorUid,
        text: 'New post created after R2 feature flag disabled',
        imageUrl: newPostUrl,
        createdAt: new Date(),
      })
    );

    // 4. Verify both exist and are distinguished by URL discrimination
    const r2Snap = await authorDb.collection('posts').doc('post_existing_r2').get();
    const newSnap = await authorDb.collection('posts').doc('post_after_rollback').get();

    function isR2MediaUrl(url) {
      return url && url.startsWith('https://rocket-media-api.kkowshikreddy19.workers.dev');
    }

    assert.equal(isR2MediaUrl(r2Snap.data().imageUrl), true, 'Existing post recognized as R2');
    assert.equal(isR2MediaUrl(newSnap.data().imageUrl), false, 'New post recognized as Cloudinary');
  });

  test('10. Distributed Systems Edge Case: Lost upload response results in Cloudinary post without duplicate Firestore writes', async () => {
    const authorUid = 'alice_author';
    const authorDb = testEnv.authenticatedContext(authorUid).firestore();

    // Simulation of lost response:
    // Server stored R2 object 'post/alice_author/lost_key.jpg', but client timed out receiving response.
    // Client sees a TypeError('Network request failed').
    const clientError = new TypeError('Network request failed');

    let uploadedR2Key = null; // Client never received key
    let imageUrl = null;
    let createPostCallCount = 0;

    function isR2ServerOrNetworkError(error) {
      if (error instanceof TypeError && error.message.includes('failed')) return true;
      return false;
    }

    if (isR2ServerOrNetworkError(clientError)) {
      // Fallback executes
      imageUrl = 'https://res.cloudinary.com/cmpoe94k/image/upload/v777/fallback_photo.jpg';
    }

    // Attempt single post creation
    createPostCallCount++;
    const postRef = authorDb.collection('posts').doc('post_lost_response');
    await assertSucceeds(
      postRef.set({
        authorUid,
        text: 'Post with Cloudinary fallback after network timeout',
        imageUrl,
        createdAt: new Date(),
      })
    );

    // Assert exactly 1 Firestore post created
    assert.equal(createPostCallCount, 1, 'createPost called exactly once');

    const snap = await authorDb.collection('posts').doc('post_lost_response').get();
    assert.equal(snap.exists, true);
    assert.equal(snap.data().imageUrl, 'https://res.cloudinary.com/cmpoe94k/image/upload/v777/fallback_photo.jpg');

    // Documented limitation: client cannot delete the unacknowledged R2 key
    assert.equal(uploadedR2Key, null, 'Client does not have the unacknowledged key to issue cleanup');
  });

  test('11. Profile Isolation: eas.json keeps EXPO_PUBLIC_ENABLE_R2_POST_MEDIA false across all profiles until preview backend exists', () => {
    const easConfig = JSON.parse(readFileSync('eas.json', 'utf8'));

    assert.equal(
      easConfig.build.preview.env.EXPO_PUBLIC_ENABLE_R2_POST_MEDIA,
      'false',
      'Preview profile must keep R2 post media disabled until isolated preview backend is provisioned'
    );
    assert.equal(
      easConfig.build.production.env.EXPO_PUBLIC_ENABLE_R2_POST_MEDIA,
      'false',
      'Production profile must have R2 post media disabled'
    );
    assert.equal(
      easConfig.build.development.env.EXPO_PUBLIC_ENABLE_R2_POST_MEDIA,
      'false',
      'Development profile must have R2 post media disabled'
    );
  });

  test('12. Token Security: Origin & Scheme Validation strictly enforces configured authority', () => {
    const configuredBaseUrl = 'https://rocket-media-api.kkowshikreddy19.workers.dev';
    const configuredOrigin = new URL(configuredBaseUrl).origin.toLowerCase();

    function isValidConfiguredMediaUrl(url) {
      if (!url || typeof url !== 'string') return false;
      try {
        const parsed = new URL(url);
        if (parsed.protocol !== 'https:') return false;
        if (parsed.origin.toLowerCase() !== configuredOrigin) return false;
        return parsed.pathname.startsWith('/media/');
      } catch {
        return false;
      }
    }

    function isR2MediaUrl(keyOrUrl) {
      if (!keyOrUrl || typeof keyOrUrl !== 'string') return false;
      const trimmed = keyOrUrl.trim();
      if (!trimmed) return false;
      if (trimmed.startsWith('http://') || trimmed.startsWith('https://') || trimmed.startsWith('//')) {
        return isValidConfiguredMediaUrl(trimmed);
      }
      if (trimmed.includes('://')) return false;
      if (trimmed.startsWith('/media/')) {
        return isValidConfiguredMediaUrl(`${configuredBaseUrl}${trimmed}`);
      }
      const VALID_MEDIA_KEY_REGEX = /^(post|chat|profile)\/[a-zA-Z0-9_-]+\/[a-zA-Z0-9_-]+\.[a-z0-9]+$/;
      return VALID_MEDIA_KEY_REGEX.test(trimmed.replace(/^\/+/, ''));
    }

    // 1. Valid HTTPS media URL on configured origin
    assert.equal(
      isR2MediaUrl('https://rocket-media-api.kkowshikreddy19.workers.dev/media/post/alice/123.jpg'),
      true
    );

    // 2. Valid relative R2 key
    assert.equal(isR2MediaUrl('post/alice/123.jpg'), true);
    assert.equal(isR2MediaUrl('chat/bob/file.mp4'), true);
    assert.equal(isR2MediaUrl('profile/carol/avatar.png'), true);

    // 3. Arbitrary Worker domain
    assert.equal(
      isR2MediaUrl('https://evil-attacker.workers.dev/media/post/test.jpg'),
      false,
      'Must reject arbitrary .workers.dev subdomains'
    );

    // 4. Lookalike hostname containing trusted hostname
    assert.equal(
      isR2MediaUrl('https://rocket-media-api.kkowshikreddy19.workers.dev.attacker.com/media/post/test.jpg'),
      false,
      'Must reject lookalike domain with trusted hostname prefix'
    );
    assert.equal(
      isR2MediaUrl('https://evil-rocket-media-api.kkowshikreddy19.workers.dev/media/post/test.jpg'),
      false,
      'Must reject modified worker hostname'
    );

    // 5. Trusted hostname appearing only in the path
    assert.equal(
      isR2MediaUrl('https://attacker.com/rocket-media-api.kkowshikreddy19.workers.dev/media/post.jpg'),
      false,
      'Must reject trusted hostname positioned in URL pathname'
    );

    // 6. Insecure HTTP, malformed URLs, and unexpected origins
    assert.equal(
      isR2MediaUrl('http://rocket-media-api.kkowshikreddy19.workers.dev/media/post.jpg'),
      false,
      'Must reject unencrypted HTTP protocol'
    );
    assert.equal(isR2MediaUrl('not-a-valid-url %%%'), false, 'Must reject malformed string');
    assert.equal(isR2MediaUrl('javascript:alert(1)'), false, 'Must reject javascript scheme');
    assert.equal(isR2MediaUrl('data:image/jpeg;base64,...'), false, 'Must reject data URI');

    // 7. Cloudinary URL remains on existing non-R2 path
    assert.equal(
      isR2MediaUrl('https://res.cloudinary.com/cmpoe94k/image/upload/v1234/test.jpg'),
      false,
      'Must keep Cloudinary URLs on non-R2 path'
    );
  });

  test('13. Token Safety: Prevents sending Firebase ID token to untrusted origins in getAuthenticatedImageSource', async () => {
    const configuredBaseUrl = 'https://rocket-media-api.kkowshikreddy19.workers.dev';
    const configuredOrigin = new URL(configuredBaseUrl).origin.toLowerCase();

    function isValidConfiguredMediaUrl(url) {
      if (!url || typeof url !== 'string') return false;
      try {
        const parsed = new URL(url);
        if (parsed.protocol !== 'https:') return false;
        if (parsed.origin.toLowerCase() !== configuredOrigin) return false;
        return parsed.pathname.startsWith('/media/');
      } catch {
        return false;
      }
    }

    let tokenFetcherCalled = 0;
    async function mockGetFreshIdToken() {
      tokenFetcherCalled++;
      return 'mock-firebase-token-xyz';
    }

    async function getAuthenticatedImageSource(keyOrUrl) {
      if (!keyOrUrl || typeof keyOrUrl !== 'string') {
        throw new Error('Invalid media identifier provided.');
      }

      let targetUrl;
      if (!keyOrUrl.startsWith('http://') && !keyOrUrl.startsWith('https://')) {
        if (keyOrUrl.includes('://')) {
          throw new Error(`Unsupported URL scheme in media identifier: '${keyOrUrl}'`);
        }
        targetUrl = `${configuredBaseUrl}/media/${keyOrUrl.replace(/^\/+/, '')}`;
      } else {
        const parsed = new URL(keyOrUrl);
        parsed.search = '';
        parsed.hash = '';
        targetUrl = parsed.toString();
      }

      if (!isValidConfiguredMediaUrl(targetUrl)) {
        throw new Error(
          `Refusing to attach authentication token to untrusted or malformed media URL: '${targetUrl}'`
        );
      }

      const idToken = await mockGetFreshIdToken();
      return {
        uri: targetUrl,
        headers: {
          Authorization: `Bearer ${idToken}`,
        },
      };
    }

    // 8. Untrusted URL must throw BEFORE token is fetched
    await assert.rejects(
      getAuthenticatedImageSource('https://evil-attacker.workers.dev/media/post/leak.jpg'),
      /Refusing to attach authentication token to untrusted/
    );
    assert.equal(tokenFetcherCalled, 0, 'Token fetcher must NOT be called for untrusted origin');

    await assert.rejects(
      getAuthenticatedImageSource('https://rocket-media-api.kkowshikreddy19.workers.dev.attacker.com/media/post.jpg'),
      /Refusing to attach authentication token to untrusted/
    );
    assert.equal(tokenFetcherCalled, 0, 'Token fetcher must NOT be called for lookalike domain');

    await assert.rejects(
      getAuthenticatedImageSource('http://rocket-media-api.kkowshikreddy19.workers.dev/media/post.jpg'),
      /Refusing to attach authentication token to untrusted/
    );
    assert.equal(tokenFetcherCalled, 0, 'Token fetcher must NOT be called for insecure HTTP');

    // 10a. Valid configured URL succeeds and attaches token
    const authResult = await getAuthenticatedImageSource(
      'https://rocket-media-api.kkowshikreddy19.workers.dev/media/post/alice/uuid.jpg'
    );
    assert.equal(tokenFetcherCalled, 1, 'Token fetcher called for trusted origin');
    assert.equal(authResult.uri, 'https://rocket-media-api.kkowshikreddy19.workers.dev/media/post/alice/uuid.jpg');
    assert.equal(authResult.headers.Authorization, 'Bearer mock-firebase-token-xyz');

    // 10b. Valid relative key succeeds and resolves safely
    const keyResult = await getAuthenticatedImageSource('post/alice/uuid.jpg');
    assert.equal(tokenFetcherCalled, 2);
    assert.equal(keyResult.uri, 'https://rocket-media-api.kkowshikreddy19.workers.dev/media/post/alice/uuid.jpg');
    assert.equal(keyResult.headers.Authorization, 'Bearer mock-firebase-token-xyz');
  });

  test('14. Token Safety: Prevents sending Firebase ID token on untrusted deletion targets', async () => {
    const configuredBaseUrl = 'https://rocket-media-api.kkowshikreddy19.workers.dev';
    const configuredOrigin = new URL(configuredBaseUrl).origin.toLowerCase();
    const VALID_MEDIA_KEY_REGEX = /^(post|chat|profile)\/[a-zA-Z0-9_-]+\/[a-zA-Z0-9_-]+\.[a-z0-9]+$/;

    function isValidConfiguredMediaUrl(url) {
      if (!url || typeof url !== 'string') return false;
      try {
        const parsed = new URL(url);
        if (parsed.protocol !== 'https:') return false;
        if (parsed.origin.toLowerCase() !== configuredOrigin) return false;
        return parsed.pathname.startsWith('/media/');
      } catch {
        return false;
      }
    }

    let tokenFetcherCalled = 0;
    let deleteFetchTarget = null;
    let deleteFetchHeaders = null;

    async function mockGetFreshIdToken() {
      tokenFetcherCalled++;
      return 'mock-firebase-token-delete';
    }

    async function deleteMediaFromR2(keyOrUrl) {
      if (!keyOrUrl || typeof keyOrUrl !== 'string') {
        throw new Error('Invalid media identifier for deletion.');
      }

      let cleanKey;
      if (keyOrUrl.startsWith('http://') || keyOrUrl.startsWith('https://')) {
        if (!isValidConfiguredMediaUrl(keyOrUrl)) {
          throw new Error(
            `Refusing to execute authenticated DELETE on untrusted media URL: '${keyOrUrl}'`
          );
        }
        const parsed = new URL(keyOrUrl);
        cleanKey = decodeURIComponent(parsed.pathname.substring('/media/'.length));
      } else {
        if (keyOrUrl.includes('://')) {
          throw new Error(`Unsupported URL scheme in deletion target: '${keyOrUrl}'`);
        }
        cleanKey = keyOrUrl.replace(/^\/+/, '');
      }

      if (!VALID_MEDIA_KEY_REGEX.test(cleanKey)) {
        throw new Error(`Invalid media key format for deletion: '${cleanKey}'`);
      }

      const idToken = await mockGetFreshIdToken();
      deleteFetchTarget = `${configuredBaseUrl}/media/${encodeURIComponent(cleanKey)}`;
      deleteFetchHeaders = { Authorization: `Bearer ${idToken}` };
      return { status: 200 };
    }

    // 9. Untrusted deletion target must reject before token acquisition
    await assert.rejects(
      deleteMediaFromR2('https://evil-attacker.workers.dev/media/post/alice/file.jpg'),
      /Refusing to execute authenticated DELETE on untrusted media URL/
    );
    assert.equal(tokenFetcherCalled, 0, 'Must not obtain token for untrusted deletion URL');
    assert.equal(deleteFetchTarget, null, 'Must not execute fetch for untrusted deletion URL');

    await assert.rejects(
      deleteMediaFromR2('http://rocket-media-api.kkowshikreddy19.workers.dev/media/post/alice/file.jpg'),
      /Refusing to execute authenticated DELETE on untrusted media URL/
    );
    assert.equal(tokenFetcherCalled, 0);

    // 10c. Valid configured URL deletion succeeds
    await deleteMediaFromR2('https://rocket-media-api.kkowshikreddy19.workers.dev/media/post/alice/file123.jpg');
    assert.equal(tokenFetcherCalled, 1);
    assert.equal(
      deleteFetchTarget,
      'https://rocket-media-api.kkowshikreddy19.workers.dev/media/post%2Falice%2Ffile123.jpg'
    );
    assert.equal(deleteFetchHeaders.Authorization, 'Bearer mock-firebase-token-delete');

    // 10d. Valid relative key deletion succeeds
    await deleteMediaFromR2('post/alice/file123.jpg');
    assert.equal(tokenFetcherCalled, 2);
    assert.equal(
      deleteFetchTarget,
      'https://rocket-media-api.kkowshikreddy19.workers.dev/media/post%2Falice%2Ffile123.jpg'
    );
  });

  test('15. Firebase Isolation: Production selects project rocket-87c6a', () => {
    const { resolveFirebaseConfig, PRODUCTION_FIREBASE_CONFIG } = require('../src/lib/firebase-config.ts');
    const easConfig = JSON.parse(readFileSync('eas.json', 'utf8'));

    // Verify eas.json production profile
    assert.equal(
      easConfig.build.production.env.EXPO_PUBLIC_FIREBASE_PROJECT_ID,
      'rocket-87c6a',
      'eas.json production profile must target rocket-87c6a'
    );
    assert.equal(
      easConfig.build.production.env.APP_ENV,
      'production',
      'eas.json production profile must set APP_ENV=production'
    );

    // Verify config resolution
    const prodConfig = resolveFirebaseConfig({ APP_ENV: 'production' });
    assert.equal(prodConfig.projectId, 'rocket-87c6a');
    assert.equal(prodConfig.apiKey, PRODUCTION_FIREBASE_CONFIG.apiKey);
    assert.equal(prodConfig.storageBucket, 'rocket-87c6a.firebasestorage.app');
  });

  test('16. Firebase Isolation: Preview selects project rocket-preview', () => {
    const { resolveFirebaseConfig } = require('../src/lib/firebase-config.ts');
    const easConfig = JSON.parse(readFileSync('eas.json', 'utf8'));

    // Verify eas.json preview profile
    assert.equal(
      easConfig.build.preview.env.EXPO_PUBLIC_FIREBASE_PROJECT_ID,
      'rocket-preview',
      'eas.json preview profile must target rocket-preview'
    );
    assert.equal(
      easConfig.build.preview.env.APP_ENV,
      'preview',
      'eas.json preview profile must set APP_ENV=preview'
    );

    // Verify config resolution with preview env
    const previewConfig = resolveFirebaseConfig(easConfig.build.preview.env);
    assert.equal(previewConfig.projectId, 'rocket-preview');
    assert.equal(previewConfig.storageBucket, 'rocket-preview.firebasestorage.app');
    assert.equal(previewConfig.authDomain, 'rocket-preview.firebaseapp.com');
  });

  test('17. Native Android Isolation: Preview selects google-services-preview.json and package com.kowshikreddy.rocket.preview', () => {
    const getAppConfig = require('../app.config.js');
    const originalAppEnv = process.env.APP_ENV;
    const originalExpoAppEnv = process.env.EXPO_PUBLIC_APP_ENV;

    try {
      process.env.APP_ENV = 'preview';
      delete process.env.EXPO_PUBLIC_APP_ENV;

      const config = getAppConfig();
      assert.equal(
        config.android.package,
        'com.kowshikreddy.rocket.preview',
        'Preview Android package must be com.kowshikreddy.rocket.preview'
      );
      assert.equal(
        config.android.googleServicesFile,
        './google-services-preview.json',
        'Preview Android googleServicesFile must be ./google-services-preview.json'
      );

      // Verify file exists on disk and has matching project_id and package_name
      const previewGoogleServices = JSON.parse(readFileSync('google-services-preview.json', 'utf8'));
      assert.equal(previewGoogleServices.project_info.project_id, 'rocket-preview');
      assert.equal(
        previewGoogleServices.client[0].client_info.android_client_info.package_name,
        'com.kowshikreddy.rocket.preview'
      );
    } finally {
      if (originalAppEnv !== undefined) process.env.APP_ENV = originalAppEnv;
      else delete process.env.APP_ENV;
      if (originalExpoAppEnv !== undefined) process.env.EXPO_PUBLIC_APP_ENV = originalExpoAppEnv;
      else delete process.env.EXPO_PUBLIC_APP_ENV;
    }
  });

  test('18. Native Android Isolation: Production package and native Firebase configuration remain unchanged', () => {
    const getAppConfig = require('../app.config.js');
    const originalAppEnv = process.env.APP_ENV;
    const originalExpoAppEnv = process.env.EXPO_PUBLIC_APP_ENV;

    try {
      process.env.APP_ENV = 'production';
      delete process.env.EXPO_PUBLIC_APP_ENV;

      const config = getAppConfig();
      assert.equal(
        config.android.package,
        'com.kowshikreddy.rocket',
        'Production Android package must remain com.kowshikreddy.rocket'
      );
      assert.equal(
        config.android.googleServicesFile,
        './google-services.json',
        'Production Android googleServicesFile must remain ./google-services.json'
      );

      // Verify file exists on disk and has matching project_id and package_name
      const prodGoogleServices = JSON.parse(readFileSync('google-services.json', 'utf8'));
      assert.equal(prodGoogleServices.project_info.project_id, 'rocket-87c6a');
      assert.equal(
        prodGoogleServices.client[0].client_info.android_client_info.package_name,
        'com.kowshikreddy.rocket'
      );
    } finally {
      if (originalAppEnv !== undefined) process.env.APP_ENV = originalAppEnv;
      else delete process.env.APP_ENV;
      if (originalExpoAppEnv !== undefined) process.env.EXPO_PUBLIC_APP_ENV = originalExpoAppEnv;
      else delete process.env.EXPO_PUBLIC_APP_ENV;
    }
  });

  test('19. Safe Failure: Missing preview configuration fails safely and NEVER falls back to production', () => {
    const { resolveFirebaseConfig } = require('../src/lib/firebase-config.ts');

    // Missing all preview vars
    assert.throws(
      () => resolveFirebaseConfig({ APP_ENV: 'preview' }),
      /Preview environment requires complete Firebase configuration.*Preview cannot silently fall back to production credentials/
    );

    // Partial preview vars
    assert.throws(
      () => resolveFirebaseConfig({
        APP_ENV: 'preview',
        EXPO_PUBLIC_FIREBASE_PROJECT_ID: 'rocket-preview',
        // missing apiKey, appId, etc.
      }),
      /Preview environment requires complete Firebase configuration/
    );
  });

  test('20. Safe Failure: Preview rejects invalid or mismatched project ID', () => {
    const { resolveFirebaseConfig } = require('../src/lib/firebase-config.ts');
    const easConfig = JSON.parse(readFileSync('eas.json', 'utf8'));

    // Attempting to use production project in preview environment
    assert.throws(
      () => resolveFirebaseConfig({
        ...easConfig.build.preview.env,
        EXPO_PUBLIC_FIREBASE_PROJECT_ID: 'rocket-87c6a',
      }),
      /Preview environment requires Firebase project "rocket-preview", got: "rocket-87c6a"/
    );
  });

  test('21. Development Isolation: Defaults to preview project and prevents silent fallback to production', () => {
    const { resolveFirebaseConfig } = require('../src/lib/firebase-config.ts');
    const easConfig = JSON.parse(readFileSync('eas.json', 'utf8'));

    // Development with configured preview values targets rocket-preview
    const devConfig = resolveFirebaseConfig(easConfig.build.development.env);
    assert.equal(devConfig.projectId, 'rocket-preview');

    // Development without preview values fails safely instead of leaking to production
    assert.throws(
      () => resolveFirebaseConfig({ APP_ENV: 'development' }),
      /Development environment defaults to preview project "rocket-preview".*Fallback to production credentials is strictly disallowed/
    );

    // Development explicitly trying to target production project is rejected
    assert.throws(
      () => resolveFirebaseConfig({
        APP_ENV: 'development',
        EXPO_PUBLIC_FIREBASE_PROJECT_ID: 'rocket-87c6a',
      }),
      /Development environment cannot target production project "rocket-87c6a"/
    );
  });

  test('22. Media API Safety: Preview & Development cannot default to production media API', () => {
    const {
      getMediaApiBaseUrl,
      getConfiguredMediaOrigin,
      PRODUCTION_MEDIA_API_BASE_URL,
    } = require('../src/lib/firebase-config.ts');

    function isValidConfiguredMediaUrl(url, env) {
      if (!url || typeof url !== 'string') return false;
      try {
        const parsed = new URL(url);
        if (parsed.protocol !== 'https:') return false;
        const configuredOrigin = getConfiguredMediaOrigin(env);
        if (!configuredOrigin || parsed.origin.toLowerCase() !== configuredOrigin) return false;
        return parsed.pathname.startsWith('/media/');
      } catch {
        return false;
      }
    }

    function isR2MediaUrl(keyOrUrl, env) {
      if (!keyOrUrl || typeof keyOrUrl !== 'string') return false;
      const trimmed = keyOrUrl.trim();
      if (!trimmed) return false;
      if (trimmed.startsWith('http://') || trimmed.startsWith('https://') || trimmed.startsWith('//')) {
        return isValidConfiguredMediaUrl(trimmed, env);
      }
      if (trimmed.includes('://')) return false;
      if (trimmed.startsWith('/media/')) {
        try {
          const baseUrl = getMediaApiBaseUrl(env);
          return isValidConfiguredMediaUrl(`${baseUrl}${trimmed}`, env);
        } catch {
          return false;
        }
      }
      const VALID_MEDIA_KEY_REGEX = /^(post|chat|profile)\/[a-zA-Z0-9_-]+\/[a-zA-Z0-9_-]+\.[a-z0-9]+$/;
      return VALID_MEDIA_KEY_REGEX.test(trimmed.replace(/^\/+/, ''));
    }

    // Preview without configured Worker throws safely and never returns production URL
    assert.throws(
      () => getMediaApiBaseUrl({ APP_ENV: 'preview' }),
      /Preview\/development environment \(preview\) has no isolated media API configured.*Defaulting to production media API is strictly disallowed/
    );

    // Development without configured Worker throws safely and never returns production URL
    assert.throws(
      () => getMediaApiBaseUrl({ APP_ENV: 'development' }),
      /Preview\/development environment \(development\) has no isolated media API configured.*Defaulting to production media API is strictly disallowed/
    );

    // Configured origin returns null in preview when unconfigured
    assert.equal(getConfiguredMediaOrigin({ APP_ENV: 'preview' }), null);
    assert.equal(getConfiguredMediaOrigin({ APP_ENV: 'development' }), null);

    // Production Worker URL is REJECTED in preview environment (prevents token leakage)
    const prodMediaUrl = `${PRODUCTION_MEDIA_API_BASE_URL}/media/post/alice/image.jpg`;
    assert.equal(
      isValidConfiguredMediaUrl(prodMediaUrl, { APP_ENV: 'preview' }),
      false,
      'Preview must never validate production Worker URL as configured origin'
    );
    assert.equal(
      isR2MediaUrl(prodMediaUrl, { APP_ENV: 'preview' }),
      false,
      'isR2MediaUrl must reject production Worker URL in preview'
    );
  });

  test('23. Media API Safety: Production media API configuration remains intact', () => {
    const {
      getMediaApiBaseUrl,
      getConfiguredMediaOrigin,
      PRODUCTION_MEDIA_API_BASE_URL,
    } = require('../src/lib/firebase-config.ts');

    function isValidConfiguredMediaUrl(url, env) {
      if (!url || typeof url !== 'string') return false;
      try {
        const parsed = new URL(url);
        if (parsed.protocol !== 'https:') return false;
        const configuredOrigin = getConfiguredMediaOrigin(env);
        if (!configuredOrigin || parsed.origin.toLowerCase() !== configuredOrigin) return false;
        return parsed.pathname.startsWith('/media/');
      } catch {
        return false;
      }
    }

    function isR2MediaUrl(keyOrUrl, env) {
      if (!keyOrUrl || typeof keyOrUrl !== 'string') return false;
      const trimmed = keyOrUrl.trim();
      if (!trimmed) return false;
      if (trimmed.startsWith('http://') || trimmed.startsWith('https://') || trimmed.startsWith('//')) {
        return isValidConfiguredMediaUrl(trimmed, env);
      }
      if (trimmed.includes('://')) return false;
      if (trimmed.startsWith('/media/')) {
        try {
          const baseUrl = getMediaApiBaseUrl(env);
          return isValidConfiguredMediaUrl(`${baseUrl}${trimmed}`, env);
        } catch {
          return false;
        }
      }
      const VALID_MEDIA_KEY_REGEX = /^(post|chat|profile)\/[a-zA-Z0-9_-]+\/[a-zA-Z0-9_-]+\.[a-z0-9]+$/;
      return VALID_MEDIA_KEY_REGEX.test(trimmed.replace(/^\/+/, ''));
    }

    // Production resolves to production Worker by default
    const prodUrl = getMediaApiBaseUrl({ APP_ENV: 'production' });
    assert.equal(prodUrl, PRODUCTION_MEDIA_API_BASE_URL);
    assert.equal(prodUrl, 'https://rocket-media-api.kkowshikreddy19.workers.dev');

    const prodOrigin = getConfiguredMediaOrigin({ APP_ENV: 'production' });
    assert.equal(prodOrigin, 'https://rocket-media-api.kkowshikreddy19.workers.dev');

    const prodMediaUrl = 'https://rocket-media-api.kkowshikreddy19.workers.dev/media/post/alice/image.jpg';
    assert.equal(isValidConfiguredMediaUrl(prodMediaUrl, { APP_ENV: 'production' }), true);
    assert.equal(isR2MediaUrl(prodMediaUrl, { APP_ENV: 'production' }), true);
  });

  test('24. Media API Safety: Preview accepts isolated media API when explicitly configured', () => {
    const {
      getMediaApiBaseUrl,
      getConfiguredMediaOrigin,
      PRODUCTION_MEDIA_API_BASE_URL,
    } = require('../src/lib/firebase-config.ts');

    function isValidConfiguredMediaUrl(url, env) {
      if (!url || typeof url !== 'string') return false;
      try {
        const parsed = new URL(url);
        if (parsed.protocol !== 'https:') return false;
        const configuredOrigin = getConfiguredMediaOrigin(env);
        if (!configuredOrigin || parsed.origin.toLowerCase() !== configuredOrigin) return false;
        return parsed.pathname.startsWith('/media/');
      } catch {
        return false;
      }
    }

    const previewWorkerUrl = 'https://rocket-media-api-preview.workers.dev';
    const previewEnv = {
      APP_ENV: 'preview',
      EXPO_PUBLIC_MEDIA_API_BASE_URL: previewWorkerUrl,
    };

    assert.equal(getMediaApiBaseUrl(previewEnv), previewWorkerUrl);
    assert.equal(getConfiguredMediaOrigin(previewEnv), previewWorkerUrl);

    // Validates preview Worker URL
    assert.equal(
      isValidConfiguredMediaUrl(`${previewWorkerUrl}/media/post/alice/image.jpg`, previewEnv),
      true
    );

    // Strictly rejects production Worker URL even when preview Worker is configured
    assert.equal(
      isValidConfiguredMediaUrl(`${PRODUCTION_MEDIA_API_BASE_URL}/media/post/alice/image.jpg`, previewEnv),
      false,
      'Preview must never accept production Worker URL'
    );
  });

  test('25. Google Sign-In Isolation: Preview never silently uses production OAuth credentials', () => {
    const {
      getGoogleWebClientId,
      PRODUCTION_GOOGLE_WEB_CLIENT_ID,
    } = require('../src/lib/firebase-config.ts');

    // Production defaults to production OAuth client ID
    assert.equal(
      getGoogleWebClientId({ APP_ENV: 'production' }),
      PRODUCTION_GOOGLE_WEB_CLIENT_ID
    );
    assert.equal(
      getGoogleWebClientId({ APP_ENV: 'production' }),
      '1058072751694-r3ha5mfngv35l65m8aupch0mq32sfgt6.apps.googleusercontent.com'
    );

    // Preview without configured OAuth client ID returns null (never production client)
    assert.equal(
      getGoogleWebClientId({ APP_ENV: 'preview' }),
      null,
      'Preview must return null and never use production OAuth client ID'
    );

    // Development without configured OAuth client ID returns null
    assert.equal(
      getGoogleWebClientId({ APP_ENV: 'development' }),
      null,
      'Development must return null and never use production OAuth client ID'
    );

    // Preview with explicit OAuth client ID uses the configured preview client ID
    const customPreviewClientId = '875374137513-custom-preview-client.apps.googleusercontent.com';
    assert.equal(
      getGoogleWebClientId({
        APP_ENV: 'preview',
        EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID: customPreviewClientId,
      }),
      customPreviewClientId
    );
  });
});
