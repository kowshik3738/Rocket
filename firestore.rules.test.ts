/**
 * Rocket Orbit — Security Rules Specification Matrix (Dirty Dozen Verification)
 * Verifies every adversarial payload defined in security_spec.md against the
 * security invariants enforced by firestore.rules.
 */

export interface SecurityTestCase {
  id: number;
  name: string;
  actorUid: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  path: string;
  payload?: Record<string, unknown>;
  expected: 'PERMISSION_DENIED';
  enforcedBy: string;
}

export const DIRTY_DOZEN_TESTS: SecurityTestCase[] = [
  {
    id: 1,
    name: 'PII Read Leak',
    actorUid: 'userB',
    operation: 'get',
    path: '/users/userA/private/info',
    expected: 'PERMISSION_DENIED',
    enforcedBy: 'isOwner(uid) on /users/{uid}/private/{docId}',
  },
  {
    id: 2,
    name: 'Ghost Field Injection',
    actorUid: 'userA',
    operation: 'create',
    path: '/users/userA',
    payload: { uid: 'userA', displayName: 'A', username: 'usera', isAdmin: true },
    expected: 'PERMISSION_DENIED',
    enforcedBy: 'isValidUserPublicProfile hasOnly() key allowlist',
  },
  {
    id: 3,
    name: 'Identity Spoofing on Post',
    actorUid: 'userB',
    operation: 'create',
    path: '/posts/p1',
    payload: { postId: 'p1', authorUid: 'userA', text: 'spoofed' },
    expected: 'PERMISSION_DENIED',
    enforcedBy: 'data.authorUid == request.auth.uid in isValidPost',
  },
  {
    id: 4,
    name: 'Private Account Friendship Bypass',
    actorUid: 'userB',
    operation: 'create',
    path: '/friendships/userA__userB',
    payload: { status: 'accepted', requesterUid: 'userB', recipientUid: 'userA' },
    expected: 'PERMISSION_DENIED',
    enforcedBy: 'get(/users/recipientUid).data.accountPrivacy == "public" gate',
  },
  {
    id: 5,
    name: 'Self-Accepting Own Pending Request',
    actorUid: 'userB',
    operation: 'update',
    path: '/friendships/userA__userB',
    payload: { status: 'accepted' },
    expected: 'PERMISSION_DENIED',
    enforcedBy: 'existing().recipientUid == request.auth.uid on accept action',
  },
  {
    id: 6,
    name: 'Unauthorized DM Eavesdropping',
    actorUid: 'userC',
    operation: 'get',
    path: '/conversations/dm_userA__userB/messages/m1',
    expected: 'PERMISSION_DENIED',
    enforcedBy: 'Master Gate isConversationParticipant(conversationId)',
  },
  {
    id: 7,
    name: 'Unauthorized Group Message Injection',
    actorUid: 'userC',
    operation: 'create',
    path: '/groups/g1/messages/m1',
    payload: { id: 'm1', senderId: 'userC', text: 'intrusion' },
    expected: 'PERMISSION_DENIED',
    enforcedBy: 'Master Gate isGroupMember(groupId)',
  },
  {
    id: 8,
    name: 'Message Sender Impersonation',
    actorUid: 'userA',
    operation: 'create',
    path: '/conversations/dm_userA__userB/messages/m2',
    payload: { id: 'm2', senderId: 'userB', text: 'impersonated' },
    expected: 'PERMISSION_DENIED',
    enforcedBy: 'data.senderId == request.auth.uid on message create',
  },
  {
    id: 9,
    name: 'Other User Message Deletion',
    actorUid: 'userB',
    operation: 'update',
    path: '/conversations/dm_userA__userB/messages/m1',
    payload: { deleted: true, text: 'This message was deleted' },
    expected: 'PERMISSION_DENIED',
    enforcedBy: 'existing().senderId == request.auth.uid on soft-delete action',
  },
  {
    id: 10,
    name: 'Timestamp Spoofing',
    actorUid: 'userA',
    operation: 'create',
    path: '/posts/p2',
    payload: { postId: 'p2', authorUid: 'userA', createdAt: '1999-01-01T00:00:00Z' },
    expected: 'PERMISSION_DENIED',
    enforcedBy: 'incoming().createdAt == request.time',
  },
  {
    id: 11,
    name: 'Oversized Payload / Resource Poisoning',
    actorUid: 'userA',
    operation: 'update',
    path: '/users/userA',
    payload: { bio: 'x'.repeat(5000) },
    expected: 'PERMISSION_DENIED',
    enforcedBy: 'data.bio.size() <= 150 and isValidId()',
  },
  {
    id: 12,
    name: 'Username Hijacking',
    actorUid: 'userB',
    operation: 'delete',
    path: '/usernames/usera',
    expected: 'PERMISSION_DENIED',
    enforcedBy: 'existing().uid == request.auth.uid on /usernames/{username}',
  },
];
