const { readFileSync } = require('node:fs');
const { test, describe, before, after, beforeEach } = require('node:test');
const {
  initializeTestEnvironment,
  assertSucceeds,
  assertFails,
} = require('@firebase/rules-unit-testing');

describe('Watch Rooms and Messages Security Rules', () => {
  let testEnv;

  before(async () => {
    testEnv = await initializeTestEnvironment({
      projectId: 'rocket-watch-rooms-test',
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

  const getValidRoomData = (roomId, hostUid) => {
    const now = new Date();
    return {
      id: roomId,
      title: 'Movie Night 🍿',
      hostUid,
      hostName: 'Host User',
      hostPhotoUrl: 'https://example.com/avatar.jpg',
      sourceType: 'youtube',
      mediaUrl: 'https://youtube.com/watch?v=dQw4w9WgXcQ',
      mediaTitle: 'Never Gonna Give You Up',
      playbackState: {
        isPlaying: false,
        currentTime: 0,
        playbackRate: 1.0,
        updatedAt: now,
        updatedBy: hostUid,
      },
      controllerMode: 'host_only',
      participantUids: [hostUid],
      invitedUids: ['user_friend'],
      createdAt: now,
      updatedAt: now,
      isCallActive: false,
    };
  };

  test('Unauthenticated user cannot read or create watchRooms', async () => {
    const unauthed = testEnv.unauthenticatedContext().firestore();
    await assertFails(unauthed.collection('watchRooms').doc('room_1').get());
    await assertFails(
      unauthed.collection('watchRooms').doc('room_1').set(getValidRoomData('room_1', 'user_host'))
    );
  });

  test('Host can create a valid watchRoom', async () => {
    const host = testEnv.authenticatedContext('user_host').firestore();
    await assertSucceeds(
      host.collection('watchRooms').doc('room_1').set(getValidRoomData('room_1', 'user_host'))
    );
  });

  test('Cannot create watchRoom if hostUid != auth.uid', async () => {
    const attacker = testEnv.authenticatedContext('attacker').firestore();
    await assertFails(
      attacker.collection('watchRooms').doc('room_1').set(getValidRoomData('room_1', 'user_host'))
    );
  });

  test('Cannot create watchRoom if participantUids does not contain hostUid', async () => {
    const host = testEnv.authenticatedContext('user_host').firestore();
    const data = getValidRoomData('room_1', 'user_host');
    data.participantUids = ['other_user'];
    await assertFails(host.collection('watchRooms').doc('room_1').set(data));
  });

  test('Cannot create watchRoom if doc id does not match id field', async () => {
    const host = testEnv.authenticatedContext('user_host').firestore();
    const data = getValidRoomData('room_1', 'user_host');
    await assertFails(host.collection('watchRooms').doc('different_id').set(data));
  });

  test('Cannot create watchRoom with invalid sourceType or title too long', async () => {
    const host = testEnv.authenticatedContext('user_host').firestore();

    const invalidSource = getValidRoomData('room_1', 'user_host');
    invalidSource.sourceType = 'unsupported_source';
    await assertFails(host.collection('watchRooms').doc('room_1').set(invalidSource));

    const longTitle = getValidRoomData('room_2', 'user_host');
    longTitle.id = 'room_2';
    longTitle.title = 'A'.repeat(101);
    await assertFails(host.collection('watchRooms').doc('room_2').set(longTitle));
  });

  test('Authenticated user can read watchRooms', async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await context.firestore().collection('watchRooms').doc('room_1').set(getValidRoomData('room_1', 'user_host'));
    });

    const anyUser = testEnv.authenticatedContext('user_any').firestore();
    await assertSucceeds(anyUser.collection('watchRooms').doc('room_1').get());
  });

  test('Host can update watchRoom playback and metadata, but cannot mutate hostUid or createdAt', async () => {
    const initialData = getValidRoomData('room_1', 'user_host');
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await context.firestore().collection('watchRooms').doc('room_1').set(initialData);
    });

    const host = testEnv.authenticatedContext('user_host').firestore();

    // Valid update
    await assertSucceeds(
      host.collection('watchRooms').doc('room_1').update({
        title: 'Updated Movie Night',
        'playbackState.isPlaying': true,
        'playbackState.currentTime': 45.5,
        updatedAt: new Date(),
      })
    );

    // Cannot change hostUid
    await assertFails(
      host.collection('watchRooms').doc('room_1').update({
        hostUid: 'new_host',
      })
    );

    // Cannot change createdAt
    await assertFails(
      host.collection('watchRooms').doc('room_1').update({
        createdAt: new Date('2020-01-01'),
      })
    );
  });

  test('Participant can join watchRoom (adding self to participantUids)', async () => {
    const initialData = getValidRoomData('room_1', 'user_host');
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await context.firestore().collection('watchRooms').doc('room_1').set(initialData);
    });

    const joiner = testEnv.authenticatedContext('user_joiner').firestore();
    await assertSucceeds(
      joiner.collection('watchRooms').doc('room_1').update({
        participantUids: ['user_host', 'user_joiner'],
        updatedAt: new Date(),
      })
    );
  });

  test('Participant can leave watchRoom (removing self from participantUids)', async () => {
    const initialData = getValidRoomData('room_1', 'user_host');
    initialData.participantUids = ['user_host', 'user_member'];
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await context.firestore().collection('watchRooms').doc('room_1').set(initialData);
    });

    const member = testEnv.authenticatedContext('user_member').firestore();
    await assertSucceeds(
      member.collection('watchRooms').doc('room_1').update({
        participantUids: ['user_host'],
        updatedAt: new Date(),
      })
    );
  });

  test('Stranger (not host, not in participantUids, not joining) cannot update watchRoom', async () => {
    const initialData = getValidRoomData('room_1', 'user_host');
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await context.firestore().collection('watchRooms').doc('room_1').set(initialData);
    });

    const stranger = testEnv.authenticatedContext('stranger').firestore();
    await assertFails(
      stranger.collection('watchRooms').doc('room_1').update({
        title: 'Hacked room',
      })
    );
  });

  test('Host can delete watchRoom, but non-host cannot', async () => {
    const initialData = getValidRoomData('room_1', 'user_host');
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await context.firestore().collection('watchRooms').doc('room_1').set(initialData);
    });

    const member = testEnv.authenticatedContext('user_member').firestore();
    await assertFails(member.collection('watchRooms').doc('room_1').delete());

    const host = testEnv.authenticatedContext('user_host').firestore();
    await assertSucceeds(host.collection('watchRooms').doc('room_1').delete());
  });

  test('Authenticated user can create a message in watchRoom with own senderUid or system message', async () => {
    const room = getValidRoomData('room_1', 'user_host');
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await context.firestore().collection('watchRooms').doc('room_1').set(room);
    });

    const user = testEnv.authenticatedContext('user_alice').firestore();

    // User message
    await assertSucceeds(
      user.collection('watchRooms').doc('room_1').collection('messages').doc('msg_1').set({
        senderUid: 'user_alice',
        senderName: 'Alice',
        senderPhotoUrl: null,
        text: 'Hello everyone!',
        type: 'text',
        createdAt: new Date(),
      })
    );

    // System message created by host or member
    await assertSucceeds(
      user.collection('watchRooms').doc('room_1').collection('messages').doc('msg_2').set({
        senderUid: 'system',
        senderName: 'Rocket',
        senderPhotoUrl: null,
        text: 'Alice joined the party 👋',
        type: 'system',
        createdAt: new Date(),
      })
    );

    // Reaction message
    await assertSucceeds(
      user.collection('watchRooms').doc('room_1').collection('messages').doc('msg_3').set({
        senderUid: 'user_alice',
        senderName: 'Alice',
        reaction: '🔥',
        text: '',
        type: 'reaction',
        createdAt: new Date(),
      })
    );
  });

  test('User cannot spoof another user senderUid for non-system messages', async () => {
    const attacker = testEnv.authenticatedContext('attacker').firestore();
    await assertFails(
      attacker.collection('watchRooms').doc('room_1').collection('messages').doc('msg_spoof').set({
        senderUid: 'victim',
        senderName: 'Victim',
        text: 'I am innocent',
        type: 'text',
        createdAt: new Date(),
      })
    );
  });

  test('Messages cannot be updated', async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await context.firestore().collection('watchRooms').doc('room_1').collection('messages').doc('msg_1').set({
        senderUid: 'user_alice',
        senderName: 'Alice',
        text: 'Original',
        type: 'text',
        createdAt: new Date(),
      });
    });

    const alice = testEnv.authenticatedContext('user_alice').firestore();
    await assertFails(
      alice.collection('watchRooms').doc('room_1').collection('messages').doc('msg_1').update({
        text: 'Edited text',
      })
    );
  });

  test('Message sender can delete their message, host can delete any message, stranger cannot delete', async () => {
    const room = getValidRoomData('room_1', 'user_host');
    await testEnv.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore();
      await db.collection('watchRooms').doc('room_1').set(room);
      await db.collection('watchRooms').doc('room_1').collection('messages').doc('msg_alice').set({
        senderUid: 'user_alice',
        senderName: 'Alice',
        text: 'Message by Alice',
        type: 'text',
        createdAt: new Date(),
      });
      await db.collection('watchRooms').doc('room_1').collection('messages').doc('msg_bob').set({
        senderUid: 'user_bob',
        senderName: 'Bob',
        text: 'Message by Bob',
        type: 'text',
        createdAt: new Date(),
      });
    });

    const charlie = testEnv.authenticatedContext('user_charlie').firestore();
    // Charlie cannot delete Alice's message
    await assertFails(
      charlie.collection('watchRooms').doc('room_1').collection('messages').doc('msg_alice').delete()
    );

    const alice = testEnv.authenticatedContext('user_alice').firestore();
    // Alice can delete her own message
    await assertSucceeds(
      alice.collection('watchRooms').doc('room_1').collection('messages').doc('msg_alice').delete()
    );

    const host = testEnv.authenticatedContext('user_host').firestore();
    // Host can delete Bob's message
    await assertSucceeds(
      host.collection('watchRooms').doc('room_1').collection('messages').doc('msg_bob').delete()
    );
  });

  test('Watch voicePeers enforce ownership on create/update/delete', async () => {
    const room = getValidRoomData('room_1', 'user_host');
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await context.firestore().collection('watchRooms').doc('room_1').set(room);
    });

    const alice = testEnv.authenticatedContext('user_alice').firestore();
    const bob = testEnv.authenticatedContext('user_bob').firestore();
    const host = testEnv.authenticatedContext('user_host').firestore();

    const alicePeer = {
      uid: 'user_alice',
      displayName: 'Alice',
      photoUrl: null,
      audioEnabled: true,
      videoEnabled: false,
      joinedAt: new Date(),
      updatedAt: new Date(),
    };

    await assertSucceeds(
      alice.collection('watchRooms').doc('room_1').collection('voicePeers').doc('user_alice').set(alicePeer)
    );

    // Bob cannot spoof Alice's voicePeer doc
    await assertFails(
      bob.collection('watchRooms').doc('room_1').collection('voicePeers').doc('user_alice').update({ audioEnabled: false })
    );

    // Alice can update her own audio/video state
    await assertSucceeds(
      alice.collection('watchRooms').doc('room_1').collection('voicePeers').doc('user_alice').update({
        videoEnabled: true,
        updatedAt: new Date(),
      })
    );

    // Bob cannot delete Alice's peer doc, host can
    await assertFails(
      bob.collection('watchRooms').doc('room_1').collection('voicePeers').doc('user_alice').delete()
    );
    await assertSucceeds(
      host.collection('watchRooms').doc('room_1').collection('voicePeers').doc('user_alice').delete()
    );
  });

  test('Watch signals are scoped to sender and recipient only', async () => {
    const room = getValidRoomData('room_1', 'user_host');
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await context.firestore().collection('watchRooms').doc('room_1').set(room);
    });

    const alice = testEnv.authenticatedContext('user_alice').firestore();
    const bob = testEnv.authenticatedContext('user_bob').firestore();
    const charlie = testEnv.authenticatedContext('user_charlie').firestore();

    await assertSucceeds(
      alice.collection('watchRooms').doc('room_1').collection('signals').doc('sig_1').set({
        fromUid: 'user_alice',
        toUid: 'user_bob',
        type: 'offer',
        payload: { type: 'offer', sdp: 'v=0...' },
        createdAt: new Date(),
      })
    );

    // Bob and Alice can read; Charlie cannot read
    await assertSucceeds(
      bob.collection('watchRooms').doc('room_1').collection('signals').doc('sig_1').get()
    );
    await assertSucceeds(
      alice.collection('watchRooms').doc('room_1').collection('signals').doc('sig_1').get()
    );
    await assertFails(
      charlie.collection('watchRooms').doc('room_1').collection('signals').doc('sig_1').get()
    );

    // Spoofing another fromUid fails
    await assertFails(
      charlie.collection('watchRooms').doc('room_1').collection('signals').doc('sig_2').set({
        fromUid: 'user_alice',
        toUid: 'user_bob',
        type: 'offer',
        payload: { type: 'offer', sdp: 'v=0...' },
        createdAt: new Date(),
      })
    );

    // Bob (recipient) can delete consumed signal; Charlie cannot
    await assertFails(
      charlie.collection('watchRooms').doc('room_1').collection('signals').doc('sig_1').delete()
    );
    await assertSucceeds(
      bob.collection('watchRooms').doc('room_1').collection('signals').doc('sig_1').delete()
    );
  });
});
