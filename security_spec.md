# SheetDesk Firestore Security Specification (Phase 0 TDD)

## 1. Data Invariants
1. **Strict PII Isolation**: Documents in `/users/{userId}` contain email, lastKnownIp, and deviceInfo. Only the document owner (`request.auth.uid == userId`) or a verified Admin (`isAdmin()`) may read them. Regular users may NEVER list `/users`.
2. **Zero Self-Privilege Escalation**: Users creating or updating their own `/users/{userId}` profile can NEVER set or modify `role`, `status`, `mustChangePassword`, or `lastKnownIp`. Only Admins can assign roles or manage `/admins/{adminUid}`.
3. **Strict Sheet Ownership**: Every `/linkedSheets/{sheetId}` document MUST belong to an existing user (`ownerId == request.auth.uid`), and regular users may only read/list/update/delete sheets where `resource.data.ownerId == request.auth.uid`.
4. **Admin-Only IP & Audit Telemetry**: `/activityLogs/{logId}` and `/auditLogs/{auditId}` are readable ONLY by verified Admins. Audit logs are immutable (no update or delete).
5. **Verified Email Gate**: All writes require `request.auth != null && request.auth.token.email_verified == true`. Bootstrapped admin email checks strictly enforce `request.auth.token.email_verified == true`.
6. **Temporal Integrity & Immutability**: `createdAt` and `updatedAt` must equal `request.time`; `createdAt` and `ownerId`/`uid` are immutable on update.
7. **Path & Size Hardening**: Every single-document path ID matches `^[a-zA-Z0-9_\-]+$` (max 128 chars), and every string enforces explicit `.size()` boundaries.

## 2. The "Dirty Dozen" Attack Payloads (All Must Return PERMISSION_DENIED)
1. **D01 — Self-Admin Role Escalation**: User creates `/users/{uid}` with `role: "admin"`.
2. **D02 — Shadow Field Injection**: User updates `/linkedSheets/{id}` adding ghost field `isVerified: true`.
3. **D03 — Unverified Email Spoof**: Request claims bootstrapped admin email but `email_verified: false`.
4. **D04 — Cross-User PII Read**: User A attempts `get` on `/users/{userB}`.
5. **D05 — Cross-User Sheet Hijack**: User A attempts to read or update User B's `/linkedSheets/{sheetB}`.
6. **D06 — Unfiltered List Scraping**: User A attempts `list` on `/linkedSheets` without matching `ownerId == uid`.
7. **D07 — Resource Poisoning ID**: Attacker writes `/linkedSheets/` with 500-char junk ID containing special characters.
8. **D08 — Value Poisoning**: User updates whitelisted `alias` field with a 5000-char string or boolean.
9. **D09 — Immutable Field Mutation**: User updates `/linkedSheets/{id}` changing `ownerId` or `createdAt`.
10. **D10 — Forged Timestamp**: Client sends backdated `createdAt` timestamp not equal to `request.time`.
11. **D11 — Audit Log Tampering**: Even an Admin attempts to `update` or `delete` `/auditLogs/{id}`.
12. **D12 — Non-Admin IP History Leak**: Standard user attempts to `get` or `list` `/activityLogs` or modify `/workspaceSettings/global`.
