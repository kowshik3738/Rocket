# Rocket Orbit — Firestore Security Specification

## Data Invariants
1. **PII Isolation**: Email addresses, chat preferences, saved post IDs, and close friend lists live strictly under `/users/{uid}/private/info` and can ONLY be read or written by `request.auth.uid == uid`.
2. **Unique Usernames Without PII**: `/usernames/{username}` stores only `{ uid, createdAt }` and can only be claimed by `request.auth.uid == uid` when unclaimed.
3. **Public vs Private Friendship Gate**: Creating `/friendships/{id}` with `status == 'accepted'` is ONLY allowed if the recipient's `/users/{recipientUid}` profile has `accountPrivacy == 'public'`. For private accounts, initial creation MUST have `status == 'pending'`, and ONLY `recipientUid` may transition `status` from `'pending'` to `'accepted'`.
4. **Master Gate for Messages**: Reading or writing `/conversations/{cid}/messages/{mid}` or `/groups/{gid}/messages/{mid}` requires membership verified against the parent document via `get()`.
5. **Immutable Identity & Server Timestamps**: `uid`, `authorUid`, `senderId`, `requesterUid`, `adminId`, and `createdAt` are immutable after creation, and `createdAt`/`updatedAt` must strictly equal `request.time`.
6. **Strict Keys & Bounded Lengths**: Every write is validated by an `isValid*` helper checking `hasAll`/`hasOnly`, field types, string `.size()` bounds, regex IDs, and bounded list sizes.

## Dirty Dozen Adversarial Payloads (All Must Return PERMISSION_DENIED)
1. **PII Read Leak**: User B attempts `get('/users/userA/private/info')`.
2. **Ghost Field Injection**: User A creates `/users/userA` with extra field `isAdmin: true`.
3. **Identity Spoofing on Post**: User B creates `/posts/p1` with `authorUid: 'userA'`.
4. **Private Account Friendship Bypass**: User B creates `/friendships/userA__userB` with `status: 'accepted'` when `userA.accountPrivacy == 'private'`.
5. **Self-Accepting Own Pending Request**: User B (the `requesterUid`) updates `/friendships/userA__userB` `status` from `'pending'` to `'accepted'`.
6. **Unauthorized DM Eavesdropping**: User C reads or writes `/conversations/dm_userA__userB/messages/m1`.
7. **Unauthorized Group Message Injection**: User C writes `/groups/g1/messages/m1` while not in `g1.memberIds`.
8. **Message Sender Impersonation**: User A writes a message in `/conversations/dm_userA__userB/messages/m2` with `senderId: 'userB'`.
9. **Other User Message Deletion**: User B tries to mark User A's message `deleted: true`.
10. **Timestamp Spoofing**: User A creates a post with a client-fabricated `createdAt` instead of `serverTimestamp()`.
11. **Oversized Payload / Resource Poisoning**: User A writes a 5,000-character `bio` or a 200-character document ID containing invalid characters.
12. **Username Hijacking**: User B overwrites or deletes `/usernames/userA_handle` owned by User A.
