# Pyari AI Security Specification

## Data Invariants
1. Every document lives under `/users/{userId}` and is strictly accessible only by the authenticated, email-verified user whose `request.auth.uid == userId`.
2. Users cannot read, list, create, update, or delete another user's profile, chats, or messages.
3. All document IDs (`userId`, `chatId`, `messageId`) must match `^[a-zA-Z0-9_\-]+$` with length `<= 128`.
4. All creates enforce exact `hasAll` and `hasOnly` keys to block shadow fields and privilege injection.
5. All updates use action-based `affectedKeys().hasOnly(...)` and run the full `isValid*` schema helper first.
6. Immutable fields (`uid`, `ownerId`, `id`, `chatId`, `role`, `createdAt`) cannot be altered after creation.
7. Timestamps (`createdAt`, `updatedAt`) must equal server `request.time`.
8. Message creation requires the parent chat document to exist (`exists()`).
9. `users` collection does not permit `list` queries; `chats` and `messages` `list` queries enforce `resource.data.ownerId == request.auth.uid`.

## The "Dirty Dozen" Attack Payloads (All Must Be Denied)
1. **Cross-user profile read**: User A calls `get('/users/userB')`.
2. **Unverified email write**: User with `email_verified: false` calls `set('/users/userA', ...)`.
3. **Shadow field on profile create**: `{ uid, name, age: 22, language: 'auto', isAdmin: true, createdAt, updatedAt }`.
4. **UID spoofing on profile create**: User A sends `{ uid: 'userB', ... }` to `/users/userA`.
5. **Invalid age type/bounds**: `{ name: 'Asha', age: 250, ... }` or `{ age: '22' }`.
6. **Oversized name poisoning**: `name` of 500 characters (`> 80`).
7. **Forged client timestamp**: `createdAt: Timestamp(2020-01-01)` instead of `serverTimestamp()`.
8. **ID poisoning on chat create**: `/users/userA/chats/` + 200-character or special-char ID.
9. **Role mutation on message update**: Updating an `assistant` message's `role` to `'user'`.
10. **Content tampering on feedback action**: Updating `feedback` AND `content` in the same update payload.
11. **Orphaned message create**: Creating a message under a non-existent `chatId`.
12. **Blanket list scraping**: Querying `/users/userB/chats` as User A.
