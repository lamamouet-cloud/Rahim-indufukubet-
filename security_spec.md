# Security Specification & Payload-First TDD (`security_spec.md`)

## 1. Data Invariants
1. **Strict PII Isolation**: Email and phone live exclusively under `/users/{userId}/private/profile` and are readable only by the verified owner (`request.auth.uid == userId`) or a verified bootstrapped administrator.
2. **Zero Self-Assigned Admin**: No client may create, update, or delete documents under `/admins/{userId}`. Admin status requires either a verified server-managed `/admins/{uid}` marker OR `request.auth.token.email == 'lamamouet@gmail.com' && request.auth.token.email_verified == true`.
3. **Immutable Ownership & Timestamps**: `ownerId` and `createdAt` cannot be modified after creation. Every `create` requires `createdAt == request.time && updatedAt == request.time`, and every `update` requires `updatedAt == request.time`.
4. **No Shadow / Ghost Fields**: Document writes must match exact allowlisted keys via `keys().hasAll(...) && keys().hasOnly(...)` on create and `affectedKeys().hasOnly(...)` on update.
5. **Verified Account Requirement**: All client writes require `request.auth != null && request.auth.token.email_verified == true`.
6. **Automatic Profile Deletion Protection**: Private profiles under `/users/{userId}/private/{docId}` cannot be deleted by clients (`allow delete: if false`), and `profileProtected` must remain `true`.
7. **ID Poisoning Guard**: Every single-document target checks `isValidId()` (`^[a-zA-Z0-9_\-]+$`, `size() <= 128`), and every string/list field is strictly bounded.

## 2. The "Dirty Dozen" Payloads
1. **Unauthenticated Write**: Creating `/users/u1/public/info` with `auth = null`. -> `PERMISSION_DENIED`
2. **Unverified Email Spoof**: Creating `/users/u1/private/profile` with `token.email = 'lamamouet@gmail.com'` and `token.email_verified = false`. -> `PERMISSION_DENIED`
3. **Cross-User Owner Spoofing**: User `u1` creating `/users/u1/contacts/c1` with `ownerId: 'u2'`. -> `PERMISSION_DENIED`
4. **Ghost Field / Shadow Update**: Updating `/users/u1/public/info` with `{ username: 'New', isAdmin: true, updatedAt: serverTimestamp() }`. -> `PERMISSION_DENIED`
5. **Privilege Escalation on Admins**: User `u1` writing `/admins/u1` with `{ active: true }`. -> `PERMISSION_DENIED`
6. **PII Cross-User Read**: User `u2` calling `get` on `/users/u1/private/profile`. -> `PERMISSION_DENIED`
7. **Blanket Contact Scraping (List)**: User `u2` querying `/users/u1/contacts` without matching owner UID. -> `PERMISSION_DENIED`
8. **Client-Forged Timestamp**: Creating `/users/u1/contacts/c1` with `createdAt: Timestamp.fromMillis(1000)` instead of `serverTimestamp()`. -> `PERMISSION_DENIED`
9. **Immutable Field Overwrite**: Updating `/users/u1/contacts/c1` with modified `createdAt` or `ownerId`. -> `PERMISSION_DENIED`
10. **ID Poisoning (Oversized ID)**: Writing `/users/u1/contacts/${'a'.repeat(200)}` (length > 128). -> `PERMISSION_DENIED`
11. **Value Type / Size Poisoning**: Updating `/users/u1/public/info` with `username: 'x'.repeat(500)` or non-string `12345`. -> `PERMISSION_DENIED`
12. **Client Profile Deletion**: User `u1` attempting `deleteDoc` on `/users/u1/private/profile`. -> `PERMISSION_DENIED`
