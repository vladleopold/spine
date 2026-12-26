# Private owner registry migration

**Status: proposal only. This SQL migration has not been applied to Supabase and no Edge Function or Vercel deployment has been changed.**

## Security boundary

The migration creates `owner_private`, which must remain outside Supabase's exposed Data API schemas. It revokes schema, table, and sequence privileges from `PUBLIC`, `anon`, `authenticated`, and `service_role`. All seven private tables have RLS enabled and no client policies.

The application server calls narrowly scoped RPC functions in `public`. Each function is `SECURITY DEFINER`, pins `search_path` to `pg_catalog`, and has EXECUTE revoked from `PUBLIC`, `anon`, and `authenticated`; only `service_role` is granted EXECUTE. The service-role key must exist only in a server-side runtime, never in browser code or public build variables.

Do not add `owner_private` to Supabase's exposed schemas. Do not grant browser roles direct privileges on its tables.

## Data model

- `owner_accounts`: random internal owner UUID and account lifecycle state.
- `owner_identities`: provider plus HMAC digest of a verified stable subject. The Google `sub` is HMACed server-side; raw `sub`, email, and email hashes are not stored.
- `owner_groups`: private ownership grouping for portfolios or related entries.
- `anonymous_credentials`: only a SHA-256 digest of a server-generated random capability is stored. Generate at least 256 random bits on the server, return the raw capability once, and never accept a client-selected legacy ID as a credential.
- `entry_bindings`: single-owner binding state for each entry. Active bindings require both owner and group IDs. Legacy unclaimed rows can be marked `recovery_required` or `conflict`.
- `recovery_cases`: recovery method, optional candidate owner, case state, and an evidence HMAC only. No legacy public anonymous IDs, fingerprints, emails, or raw evidence are copied into this registry.
- `audit_events`: append-only authorization and recovery event metadata, including a request HMAC instead of a raw request body.

## RPC contract

The migration provides service-role-only functions to create/resolve Google owners, create anonymous owners, issue/resolve their hashed credentials, create owner groups, bind a new or manually reviewed entry once, authorize an active entry binding, mark a legacy entry for recovery, open a recovery case, and append an audit event.

`owner_registry_bind_entry` is intentionally not a generic reassignment operation. It refuses an existing binding to a different owner or group and refuses a row already marked for recovery. A future recovery-completion function must require independent verification, a clean conflict check, and a reviewed transition; it must not promote possession of exposed legacy IDs or fingerprints.

## Required server integration

Before wiring these RPCs:

1. Identify the exact Vercel project and production deployment that serve `spine-link.vercel.app`. The available Vercel connection currently does not expose a project linked to `vladleopold/spine`; similarly named projects are linked to other repositories and must not be repurposed.
2. Confirm the production server-side environment binding for the existing Supabase `Spine` project, using only secret-presence checks. Never retrieve or print secret values.
3. Verify Google ID tokens (signature, issuer, audience, expiry, and `email_verified`). Use HMAC of verified `sub` as the durable identity key. Legacy email is only a one-time candidate-match signal; ambiguous cross-owner mappings must become conflicts, not automatic claims.
4. Replace the owner checks in `update-index`, `update-note`, `update-entry-visibility`, `update-library-order`, `update-profile-name`, `update-profile-visibility`, `update-owner-portfolio-mode`, `delete-entry`, `get-index`, `get-entry`, and `merge-anonymous-account`. Admin actions retain their separate admin authorization and audit path.
5. Replace `publicLibraryEntry()`'s shallow copy with an explicit allowlist projection. Owner email, legacy anonymous identifiers/fingerprints, internal owner/group IDs, and credential digests must never be returned by public endpoints.
6. Test every mutation for own, foreign, recovered, unrecovered, suspended, and conflicting entries. Include transaction/concurrency tests for duplicate claims and entry binding.

## Release and rollback gates

- Back up all three public index shards and compute an aggregate-only before/after report.
- Perform legacy email conflict detection before creating any candidate binding.
- Run migration on a disposable database first; verify grants, RLS, RPC behavior, uniqueness under concurrency, and append-only audit enforcement.
- Test idempotence, restoration from backup, and rollback with the legacy authorization path disabled.
- Keep unrecovered anonymous-only entries and their assets/visibility intact. Deny owner-only mutations until independent recovery succeeds.
- Preserve Proof v1 and Anchor v1 byte-for-byte; their verification must remain compatible with the v1 golden fixtures.

The migration is intentionally separate from the live runtime. No Supabase DDL, owner record, public index, secret, Vercel project, or production deployment is changed by this PR.
