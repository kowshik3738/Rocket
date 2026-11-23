const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const {
  initializeTestEnvironment,
  assertFails,
} = require('@firebase/rules-unit-testing');

// Stricter email-verification policy (for future hardened rules deployment)
test('Unverified users cannot read protected user profiles (hardened policy)', async () => {
  const testEnv = await initializeTestEnvironment({
    projectId: 'rocket-hardened-email-ver',
    firestore: {
      host: '127.0.0.1',
      port: 8080,
      rules: readFileSync(process.env.FIRESTORE_RULES_FILE || 'firestore.rules.hardened.backup', 'utf8'),
    },
  });

  try {
    const unverifiedUser = testEnv.authenticatedContext('test-user-1', {
      email: 'test@example.com',
      email_verified: false,
    });

    const db = unverifiedUser.firestore();

    await assertFails(
      db.collection('users').doc('test-user-1').get()
    );

    console.log('PASS: Unverified user was denied profile access under hardened policy.');
  } finally {
    await testEnv.cleanup();
  }
});
