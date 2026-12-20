# ZTune v2.2 — Firestore Security Specification (Phase 0 TDD)

## 1. Data Invariants
1. **Default Deny**: All unmatched paths are denied for read and write.
2. **Verified Identity**: All authenticated mutations require `request.auth != null && request.auth.token.email_verified == true`.
3. **Mandatory Admin Approval Gate**: No non-admin user may access `/users/{userId}`, `/users/{userId}/projects`, `/logs`, `/orders`, `/app_releases`, or `/live_ecus` unless `/registrations/{uid}` exists with `status == 'approved'`. Zero pre-approved email or legacy bypasses exist.
4. **Strict Owner Isolation**: Every user profile, ECU project, action log, and checkout order resides under `/users/{userId}` where `userId == request.auth.uid` (and `resource.data.ownerId == request.auth.uid` for subcollections).
5. **Master Gate Relational Sync**: Writing or reading a project log entry verifies the parent project document exists and belongs to `request.auth.uid`.
6. **Anti-Tamper Integrity**: `ownerId`, `uid`, `projectId`, and `createdAt` are immutable after creation. All `createdAt` and `updatedAt` timestamps must equal `request.time`.
7. **Terminal State Locking**: Once a `TuningProject` transitions to `status == 'archived'`, no further client updates are allowed (except admin override). `ActionLogEntry` and `CheckoutOrder` records are strictly append-only (no updates).
8. **Checksum Save Guard**: A `TuningProject` cannot transition to `status == 'saved'` unless `checksumStatus == 'correct'`.
9. **Bounded Arrays & Strings**: Every string checks `.size()` matching `firebase-blueprint.json`. `activeSolutions` uses strict `.hasOnly(...)` allowlist (`<= 18`). `disabledDtcs` (`<= 250`) and `checksumBlocks` (`1..6`) are bounded with element type checks.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Identity Spoofing on Profile**: Create `/users/victim_uid` while signed in as `attacker_uid`. → `PERMISSION_DENIED`.
2. **Unverified Email Bypass**: Create `/users/attacker_uid` with `email_verified: false`. → `PERMISSION_DENIED`.
3. **Shadow Ghost Field Injection**: Create/update a project adding `{ isAdmin: true }` or `{ role: "superadmin" }`. → `PERMISSION_DENIED`.
4. **Path ID Poisoning**: Write project at `/users/uid/projects/a_very_long_1500_char_id$$$`. → `PERMISSION_DENIED`.
5. **Timestamp Backdating**: Create project with client-forged `createdAt` != `request.time`. → `PERMISSION_DENIED`.
6. **Immortal Owner Reassignment**: Update project changing `ownerId` to another UID. → `PERMISSION_DENIED`.
7. **Save with Invalid Checksum**: Update project setting `status: "saved"` while `checksumStatus: "incorrect"`. → `PERMISSION_DENIED`.
8. **Terminal State Mutation**: Update a project whose existing `status` is `"archived"`. → `PERMISSION_DENIED`.
9. **Orphaned Action Log**: Create a log inside a non-existent `projectId`. → `PERMISSION_DENIED`.
10. **Immutable Log Tampering**: Update or overwrite an existing `ActionLogEntry`. → `PERMISSION_DENIED`.
11. **Solution Array Poisoning**: Set `activeSolutions: ["immo", "arbitrary_injected_key"]`. → `PERMISSION_DENIED`.
12. **Blanket List / Cross-User Scraping**: Query `/users/victim_uid/projects` as `attacker_uid`. → `PERMISSION_DENIED`.
13. **Non-Admin Live Release Forgery**: Non-admin verified user attempts to create `/app_releases/fake-release` or `/live_ecus/fake-ecu`. → `PERMISSION_DENIED` (`isAdmin()` gate).
14. **Unapproved User Workspace or Release Access**: Pending/unregistered/rejected/suspended user attempts to read/write `/users/{uid}`, `/users/{uid}/projects`, `/app_releases`, or `/live_ecus`. → `PERMISSION_DENIED` (`hasApprovedReg(uid)` gate).
