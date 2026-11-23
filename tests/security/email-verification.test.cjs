const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const {
  initializeTestEnvironment,
  assertSucceeds,
} = require('@firebase/rules-unit-testing');

test('Authenticated unverified users can read user profiles under production rules', async () => {
  const testEnv = await initializeTestEnvironment({
    projectId: 'rocket-email-verification',
    firestore: {
      host: '127.0.0.1',
      port: 8080,
      rules: readFileSync(process.env.FIRESTORE_RULES_FILE || 'firestore.rules', 'utf8'),
    },
  });

  try {
    const unverifiedUser = testEnv.authenticatedContext('test-user-1', {
      email: 'test@example.com',
      email_verified: false,
    });

    const db = unverifiedUser.firestore();

    await assertSucceeds(
      db.collection('users').doc('test-user-1').get()
    );

    console.log('PASS: Authenticated unverified user allowed to read user profile under production rules.');
  } finally {
    await testEnv.cleanup();
  }
});
