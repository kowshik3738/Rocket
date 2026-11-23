const { readFileSync } = require('node:fs');
const { test, describe, before, after } = require('node:test');
const {
  initializeTestEnvironment,
  assertSucceeds,
  assertFails,
} = require('@firebase/rules-unit-testing');
const { serverTimestamp } = require('firebase/firestore');

describe('Push Tokens Security Rules (users/{uid}/pushTokens/{deviceId})', () => {
  let testEnv;

  before(async () => {
    testEnv = await initializeTestEnvironment({
      projectId: 'rocket-push-tokens',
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

  test('Owner with verified email can create their own push token with serverTimestamp', async () => {
    const alice = testEnv.authenticatedContext('alice', {
      email: 'alice@example.com',
      email_verified: true,
    });
    const db = alice.firestore();

    await assertSucceeds(
      db.collection('users').doc('alice').collection('pushTokens').doc('inst_123').set({
        token: 'fcm_token_alice_123',
        platform: 'android',
        updatedAt: serverTimestamp(),
        preferences: {
          messages: true,
          calls: true,
          social: true,
        },
      })
    );
  });

  test('Unverified user cannot create push token', async () => {
    const unverified = testEnv.authenticatedContext('bob', {
      email: 'bob@example.com',
      email_verified: false,
    });
    const db = unverified.firestore();

    await assertFails(
      db.collection('users').doc('bob').collection('pushTokens').doc('inst_bob').set({
        token: 'fcm_token_bob_123',
        platform: 'android',
        updatedAt: serverTimestamp(),
      })
    );
  });

  test('User cannot create push token under another user path', async () => {
    const alice = testEnv.authenticatedContext('alice', {
      email: 'alice@example.com',
      email_verified: true,
    });
    const db = alice.firestore();

    await assertFails(
      db.collection('users').doc('bob').collection('pushTokens').doc('inst_attack').set({
        token: 'fcm_token_rogue',
        platform: 'android',
        updatedAt: serverTimestamp(),
      })
    );
  });

  test('User cannot read another user push token', async () => {
    const bob = testEnv.authenticatedContext('bob', {
      email: 'bob@example.com',
      email_verified: true,
    });
    const db = bob.firestore();

    await assertFails(
      db.collection('users').doc('alice').collection('pushTokens').doc('inst_123').get()
    );
  });

  test('Owner can read their own push token', async () => {
    const alice = testEnv.authenticatedContext('alice', {
      email: 'alice@example.com',
      email_verified: true,
    });
    const db = alice.firestore();

    await assertSucceeds(
      db.collection('users').doc('alice').collection('pushTokens').doc('inst_123').get()
    );
  });

  test('Owner can update their own push token preferences', async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await context.firestore()
        .collection('users')
        .doc('alice')
        .collection('pushTokens')
        .doc('inst_123')
        .set({
          token: 'fcm_token_alice_123',
          platform: 'android',
          updatedAt: new Date(),
          preferences: {
            messages: true,
            calls: true,
            social: true,
          },
        });
    });

    const alice = testEnv.authenticatedContext('alice', {
      email: 'alice@example.com',
      email_verified: true,
    });
    const db = alice.firestore();

    await assertSucceeds(
      db.collection('users').doc('alice').collection('pushTokens').doc('inst_123').update({
        'preferences.social': false,
        updatedAt: serverTimestamp(),
      })
    );
  });

  test('Attacker cannot update or delete another user push token', async () => {
    const bob = testEnv.authenticatedContext('bob', {
      email: 'bob@example.com',
      email_verified: true,
    });
    const db = bob.firestore();

    await assertFails(
      db.collection('users').doc('alice').collection('pushTokens').doc('inst_123').update({
        'preferences.messages': false,
        updatedAt: serverTimestamp(),
      })
    );

    await assertFails(
      db.collection('users').doc('alice').collection('pushTokens').doc('inst_123').delete()
    );
  });

  test('Owner can delete their own push token', async () => {
    const alice = testEnv.authenticatedContext('alice', {
      email: 'alice@example.com',
      email_verified: true,
    });
    const db = alice.firestore();

    await assertSucceeds(
      db.collection('users').doc('alice').collection('pushTokens').doc('inst_123').delete()
    );
  });
});
