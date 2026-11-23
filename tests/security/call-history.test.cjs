const { readFileSync } = require('node:fs');
const { test, describe, before, after, beforeEach } = require('node:test');
const {
  initializeTestEnvironment,
  assertSucceeds,
  assertFails,
} = require('@firebase/rules-unit-testing');

describe('Call History Security Rules (Voice & Video Calls)', () => {
  let testEnv;

  before(async () => {
    testEnv = await initializeTestEnvironment({
      projectId: 'rocket-call-history',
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

  const setupCommonFixtures = async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore();

      // Seed conversation
      await db.collection('conversations').doc('user_a_user_b').set({
        participantA: 'user_a',
        participantB: 'user_b',
        createdAt: new Date('2026-10-01T10:00:00Z'),
      });

      // Seed friendship
      await db.collection('friendships').doc('user_a_user_b').set({
        status: 'accepted',
      });
    });
  };

  test('Participant can record completed video-call history with callType="video"', async () => {
    await setupCommonFixtures();
    const answeredAt = new Date('2026-10-22T10:01:00Z');
    const endedAt = new Date('2026-10-22T10:05:00Z');

    await testEnv.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore();
      await db.collection('videoCalls').doc('vcall_completed').set({
        conversationId: 'user_a_user_b',
        callerId: 'user_a',
        calleeId: 'user_b',
        kind: 'video',
        phase: 'ended',
        offerType: 'offer',
        offerSdp: 'sdp',
        answerType: 'answer',
        answerSdp: 'sdp',
        createdAt: new Date('2026-10-22T10:00:00Z'),
        answeredAt,
        endedAt,
        endedBy: 'user_a',
      });
    });

    const userA = testEnv.authenticatedContext('user_a', { email: 'a@example.com', email_verified: true });
    const dbA = userA.firestore();

    await assertSucceeds(
      dbA.collection('conversations').doc('user_a_user_b').collection('messages').doc('call_vcall_completed').set({
        callId: 'vcall_completed',
        callerId: 'user_a',
        calleeId: 'user_b',
        callOutcome: 'completed',
        callType: 'video',
        callAnsweredAt: answeredAt,
        callEndedAt: endedAt,
        createdAt: endedAt,
      })
    );
  });

  test('Participant can record cancelled video-call history', async () => {
    await setupCommonFixtures();
    const endedAt = new Date('2026-10-22T10:02:00Z');

    await testEnv.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore();
      await db.collection('videoCalls').doc('vcall_cancelled').set({
        conversationId: 'user_a_user_b',
        callerId: 'user_a',
        calleeId: 'user_b',
        kind: 'video',
        phase: 'cancelled',
        offerType: 'offer',
        offerSdp: 'sdp',
        createdAt: new Date('2026-10-22T10:00:00Z'),
        endedAt,
        endedBy: 'user_a',
      });
    });

    const userA = testEnv.authenticatedContext('user_a', { email: 'a@example.com', email_verified: true });
    const dbA = userA.firestore();

    await assertSucceeds(
      dbA.collection('conversations').doc('user_a_user_b').collection('messages').doc('call_vcall_cancelled').set({
        callId: 'vcall_cancelled',
        callerId: 'user_a',
        calleeId: 'user_b',
        callOutcome: 'cancelled',
        callType: 'video',
        callEndedAt: endedAt,
        createdAt: endedAt,
      })
    );
  });

  test('Callee can record declined video-call history', async () => {
    await setupCommonFixtures();
    const endedAt = new Date('2026-10-22T10:02:00Z');

    await testEnv.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore();
      await db.collection('videoCalls').doc('vcall_declined').set({
        conversationId: 'user_a_user_b',
        callerId: 'user_a',
        calleeId: 'user_b',
        kind: 'video',
        phase: 'declined',
        offerType: 'offer',
        offerSdp: 'sdp',
        createdAt: new Date('2026-10-22T10:00:00Z'),
        endedAt,
        endedBy: 'user_b',
      });
    });

    const userB = testEnv.authenticatedContext('user_b', { email: 'b@example.com', email_verified: true });
    const dbB = userB.firestore();

    await assertSucceeds(
      dbB.collection('conversations').doc('user_a_user_b').collection('messages').doc('call_vcall_declined').set({
        callId: 'vcall_declined',
        callerId: 'user_a',
        calleeId: 'user_b',
        callOutcome: 'declined',
        callType: 'video',
        callEndedAt: endedAt,
        createdAt: endedAt,
      })
    );
  });

  test('Voice call history remains valid with callType="voice" and without callType (backward compatibility)', async () => {
    await setupCommonFixtures();
    const answeredAt = new Date('2026-10-22T11:01:00Z');
    const endedAt = new Date('2026-10-22T11:05:00Z');

    await testEnv.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore();
      await db.collection('calls').doc('voice_call_1').set({
        conversationId: 'user_a_user_b',
        callerId: 'user_a',
        calleeId: 'user_b',
        kind: 'voice',
        phase: 'ended',
        offerType: 'offer',
        offerSdp: 'sdp',
        answerType: 'answer',
        answerSdp: 'sdp',
        createdAt: new Date('2026-10-22T11:00:00Z'),
        answeredAt,
        endedAt,
        endedBy: 'user_a',
      });

      await db.collection('calls').doc('voice_call_2').set({
        conversationId: 'user_a_user_b',
        callerId: 'user_a',
        calleeId: 'user_b',
        kind: 'voice',
        phase: 'ended',
        offerType: 'offer',
        offerSdp: 'sdp',
        answerType: 'answer',
        answerSdp: 'sdp',
        createdAt: new Date('2026-10-22T11:00:00Z'),
        answeredAt,
        endedAt,
        endedBy: 'user_a',
      });
    });

    const userA = testEnv.authenticatedContext('user_a', { email: 'a@example.com', email_verified: true });
    const dbA = userA.firestore();

    // 1. With callType: 'voice'
    await assertSucceeds(
      dbA.collection('conversations').doc('user_a_user_b').collection('messages').doc('call_voice_call_1').set({
        callId: 'voice_call_1',
        callerId: 'user_a',
        calleeId: 'user_b',
        callOutcome: 'completed',
        callType: 'voice',
        callAnsweredAt: answeredAt,
        callEndedAt: endedAt,
        createdAt: endedAt,
      })
    );

    // 2. Without callType (legacy backward compatibility)
    await assertSucceeds(
      dbA.collection('conversations').doc('user_a_user_b').collection('messages').doc('call_voice_call_2').set({
        callId: 'voice_call_2',
        callerId: 'user_a',
        calleeId: 'user_b',
        callOutcome: 'completed',
        callAnsweredAt: answeredAt,
        callEndedAt: endedAt,
        createdAt: endedAt,
      })
    );
  });

  test('Non-participant cannot record video-call history', async () => {
    await setupCommonFixtures();
    const endedAt = new Date('2026-10-22T10:02:00Z');

    await testEnv.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore();
      await db.collection('videoCalls').doc('vcall_attacker').set({
        conversationId: 'user_a_user_b',
        callerId: 'user_a',
        calleeId: 'user_b',
        kind: 'video',
        phase: 'cancelled',
        offerType: 'offer',
        offerSdp: 'sdp',
        createdAt: new Date('2026-10-22T10:00:00Z'),
        endedAt,
        endedBy: 'user_a',
      });
    });

    const attacker = testEnv.authenticatedContext('user_c', { email: 'c@example.com', email_verified: true });
    const dbC = attacker.firestore();

    await assertFails(
      dbC.collection('conversations').doc('user_a_user_b').collection('messages').doc('call_vcall_attacker').set({
        callId: 'vcall_attacker',
        callerId: 'user_a',
        calleeId: 'user_b',
        callOutcome: 'cancelled',
        callType: 'video',
        callEndedAt: endedAt,
        createdAt: endedAt,
      })
    );
  });

  test('Cannot record video-call history for an active (non-terminal) call', async () => {
    await setupCommonFixtures();
    const now = new Date('2026-10-22T10:02:00Z');

    await testEnv.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore();
      await db.collection('videoCalls').doc('vcall_active').set({
        conversationId: 'user_a_user_b',
        callerId: 'user_a',
        calleeId: 'user_b',
        kind: 'video',
        phase: 'accepted',
        offerType: 'offer',
        offerSdp: 'sdp',
        answerType: 'answer',
        answerSdp: 'sdp',
        createdAt: new Date('2026-10-22T10:00:00Z'),
        answeredAt: now,
      });
    });

    const userA = testEnv.authenticatedContext('user_a', { email: 'a@example.com', email_verified: true });
    const dbA = userA.firestore();

    await assertFails(
      dbA.collection('conversations').doc('user_a_user_b').collection('messages').doc('call_vcall_active').set({
        callId: 'vcall_active',
        callerId: 'user_a',
        calleeId: 'user_b',
        callOutcome: 'completed',
        callType: 'video',
        callAnsweredAt: now,
        callEndedAt: now,
        createdAt: now,
      })
    );
  });

  test('Cannot mismatch callType (e.g. video call labeled as voice)', async () => {
    await setupCommonFixtures();
    const endedAt = new Date('2026-10-22T10:02:00Z');

    await testEnv.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore();
      await db.collection('videoCalls').doc('vcall_mismatch').set({
        conversationId: 'user_a_user_b',
        callerId: 'user_a',
        calleeId: 'user_b',
        kind: 'video',
        phase: 'cancelled',
        offerType: 'offer',
        offerSdp: 'sdp',
        createdAt: new Date('2026-10-22T10:00:00Z'),
        endedAt,
        endedBy: 'user_a',
      });
    });

    const userA = testEnv.authenticatedContext('user_a', { email: 'a@example.com', email_verified: true });
    const dbA = userA.firestore();

    // 1. Trying to label a videoCall as voice
    await assertFails(
      dbA.collection('conversations').doc('user_a_user_b').collection('messages').doc('call_vcall_mismatch').set({
        callId: 'vcall_mismatch',
        callerId: 'user_a',
        calleeId: 'user_b',
        callOutcome: 'cancelled',
        callType: 'voice',
        callEndedAt: endedAt,
        createdAt: endedAt,
      })
    );

    // 2. Omitting callType for a videoCall (video calls must specify callType: 'video')
    await assertFails(
      dbA.collection('conversations').doc('user_a_user_b').collection('messages').doc('call_vcall_mismatch').set({
        callId: 'vcall_mismatch',
        callerId: 'user_a',
        calleeId: 'user_b',
        callOutcome: 'cancelled',
        callEndedAt: endedAt,
        createdAt: endedAt,
      })
    );
  });

  test('Rejects invalid message doc ID format not starting with call_', async () => {
    await setupCommonFixtures();
    const endedAt = new Date('2026-10-22T10:02:00Z');

    await testEnv.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore();
      await db.collection('videoCalls').doc('vcall_docid').set({
        conversationId: 'user_a_user_b',
        callerId: 'user_a',
        calleeId: 'user_b',
        kind: 'video',
        phase: 'cancelled',
        offerType: 'offer',
        offerSdp: 'sdp',
        createdAt: new Date('2026-10-22T10:00:00Z'),
        endedAt,
        endedBy: 'user_a',
      });
    });

    const userA = testEnv.authenticatedContext('user_a', { email: 'a@example.com', email_verified: true });
    const dbA = userA.firestore();

    await assertFails(
      dbA.collection('conversations').doc('user_a_user_b').collection('messages').doc('custom_msg_id').set({
        callId: 'vcall_docid',
        callerId: 'user_a',
        calleeId: 'user_b',
        callOutcome: 'cancelled',
        callType: 'video',
        callEndedAt: endedAt,
        createdAt: endedAt,
      })
    );
  });
});
