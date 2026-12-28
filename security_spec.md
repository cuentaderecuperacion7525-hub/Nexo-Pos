# Security Specification — CajaClara POS

## 1. Data Invariants
1. Every document inside `/stores/{storeId}` and its subcollections belongs to the verified store owner (`request.auth.uid == storeId`) or an explicitly active staff record inside `/stores/{storeId}/staff/{request.auth.uid}`.
2. All `ownerId` fields must equal `storeId` and are strictly immutable on update.
3. All `createdAt` timestamps must equal `request.time` on creation and are immutable on update; `updatedAt` must equal `request.time` on create and update.
4. No unverified email accounts (`email_verified != true`) may read or write any store data.
5. Every string field is bounded by explicit `.size() <= maxLength`; every ID path parameter passes `isValidId(id)`.
6. Line items (`/sales/{saleId}/items/{itemId}`), CxC payments (`/receivables/{id}/payments/{id}`), and CxP payments (`/payables/{id}/payments/{id}`) live in dedicated subcollections — zero unbounded arrays inside parent documents.
7. Terminal states (`receivable.status == 'liquidada'`, `payable.status == 'pagada'`, `cashSession.status == 'cerrada'`, `sale.status == 'cancelada'`) are locked against non-owner mutation.
8. Audit logs and inventory Kardex moves are append-only (no update or delete).

## 2. Dirty Dozen Payloads (Must All Yield PERMISSION_DENIED)
1. **Cross-tenant store read**: User `attacker_uid` attempts `get /stores/owner_uid/customers/c1`.
2. **Unverified email write**: User with `email_verified: false` attempts `create /stores/uid/products/p1`.
3. **ID poisoning**: Authenticated owner attempts `create /stores/uid/products/${'a'.repeat(200)}`.
4. **Shadow field injection**: Owner creates product with unexpected field `isAdmin: true`.
5. **OwnerId spoofing**: Owner creates receivable with `ownerId: "someone_else"`.
6. **Client-forged timestamp**: Owner creates product with `createdAt: "2020-01-01T00:00:00Z"`.
7. **Negative price poisoning**: Owner creates product with `salePrice: -50`.
8. **Invalid enum category**: Owner creates product with `category: "hacked"`.
9. **Kardex tampering**: Owner attempts `update /stores/uid/inventoryMoves/m1` to erase a shrinkage entry.
10. **Audit log deletion**: Owner attempts `delete /stores/uid/auditLogs/l1`.
11. **Oversized string DoS**: Owner creates customer with `notes` of 2,000 characters.
12. **Blanket list query by non-owner**: Random signed-in user executes `list /stores/owner_uid/receivables`.

## 3. Verification Strategy
Security rules are linted with `@firebase/eslint-plugin-security-rules` (flat recommended config) and verified logically against every invariant and payload above prior to finalizing `firestore.rules` and running `DeployRules`.
