# Private owner identity registry

## Current boundary

The library index is public JSON. It must not contain Google OAuth subject IDs, access tokens, session tokens, or other private identity proofs. The API currently verifies Google tokens directly and stores legacy ownership fields in public index entries. The Supabase project has no private schema or owner-registry tables, and Supabase Auth has no user records for this flow. Do not assume Supabase Auth user IDs are interchangeable with Google `sub`.

The current compatibility bridge permits a verified Google email to manage a legacy row only when that row has the same `ownerEmail`. Client-supplied `anonymousAccount.id` is not proof of ownership. Anonymous-only legacy rows are not auto-claimed.

## Proposed private data model

Create a non-exposed `private` schema (or an equivalently inaccessible server-only store) with:

- `owner_accounts`: primary key `google_sub`, server-generated stable `public_owner_id`, status, created/updated timestamps. Do not store Google tokens.
- `owner_public_ids`: maps one or more legacy `publicOwnerId` values to one verified `google_sub`; each legacy public ID can map to at most one account.
- `owner_recovery_claims`: records candidate legacy mappings and evidence type, with explicit states such as `pending`, `approved`, `rejected`, and `manual_review`. Do not store raw anonymous IDs or fingerprints.
- `owner_audit_events`: append-only record of claims, approvals, revocations, and owner mapping changes. No update/delete grants.

Grant access only to the server-side service role. Revoke schema/table privileges from `anon`, `authenticated`, and `public`; enable RLS as defense in depth. Do not add the private schema to browser-exposed API schemas. The API should access it through a server-only database connection or a narrowly scoped private service.

## Migration rules

1. Resolve a Google identity only after validating the Google token and requiring a non-empty immutable `sub`.
2. Create or resolve the account by `google_sub`; never derive identity from email, browser fingerprint, or anonymous ID.
3. Link a legacy public owner ID only when there is a single unambiguous verified claim. Any many-to-many or conflicting mapping stays in `manual_review`.
4. Never auto-claim anonymous-only records based on a request body. Require a separate recovery proof or manual owner review.
5. Keep historical public owner IDs as aliases so existing public profile URLs continue to work.
6. Keep the public index free of `google_sub`; resolve public profile IDs through the private registry.
7. Roll out in shadow mode first: compare current email-based decisions with registry decisions using aggregate-only logs, then enable subject-based authorization after recovery coverage is reviewed.

## Required integration prerequisites

- A confirmed server-side Supabase connection for the deployed API. No Supabase URL/service-role configuration is currently confirmed in `api/github-upload.js`.
- A reviewed SQL migration with RLS/grant tests, append-only audit trigger tests, uniqueness tests, and rollback notes.
- A dry-run report of legacy mappings that contains aggregate counts only, never raw identifiers.
- Route tests for upload/update/delete/profile/reorder/merge and public profile resolution.
- A staged rollout flag with fail-closed behavior when registry lookup is unavailable.

## Safety

No database schema or records are changed by this document. Do not merge the current authorization patch as a complete recovery solution until the private registry and recovery workflow are implemented and tested.
