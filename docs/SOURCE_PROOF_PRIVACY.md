# Public Source Proof privacy and retention

## Public v2 record

A public Source Proof exists to preserve source-file provenance. The public record may contain the uploader's sign-in mode, upload timestamp, entry metadata, repository receipt, and SHA-256 hashes of the uploaded files.

It must not contain email addresses or email digests, anonymous account identifiers, anonymous fingerprints, browser fingerprints, browser-environment hashes, or raw browser/device characteristics. This includes user-agent and platform strings, language preferences, screen geometry, time zone, CPU or memory hints, touch capability, and cookie state.

New proofs and anchors use an uploader projection containing only `mode` (`google-account` or `anonymous-browser`). Contact channels, consent records, recovery secrets, and account/ownership keys belong in private operational storage, never in public proof JSON or public indexes.

## Legacy redaction

Legacy v1 public proof artifacts are rewritten to the privacy-safe v2 shape. The new proof hash is recomputed over the redacted content. A `privacyRedaction` object retains the previous SHA-256 digest and the names of removed fields, but never their values.

The related public anchor is updated to the new proof hash and receives a new canonical v2 anchor hash. Its `privacyRedaction.previousAnchorHash` and `previousSourceProofHash` retain historical digest references. Existing submitted transaction hashes and transaction data are not rewritten; they remain evidence of the earlier anchor. Disabled, non-submitted transaction payloads may be updated to the new local anchor digest.

## Retention boundary

The public proof and anchor are part of the associated public archive record. They should be removed together when that archive record is deleted. The redaction script does not introduce a separate copy of contact or device telemetry, and it does not create a new retention period for source assets.

Browser/device telemetry is not required for source-origin evidence and must not be collected into future public proof records. The public proof retains only the minimum metadata and file hashes needed for provenance.

## Git history limitation

This cleanup updates the current public branch and embedded index files. It does not rewrite Git history. Earlier commits may still contain the original v1 proof blobs at their historical commit URLs. Purging those historical Git objects would require a separate coordinated history rewrite and cache/fork impact review; this change intentionally preserves the repository history and all original file-hash evidence.

## Legacy library owner metadata boundary

The migration also removes plaintext `ownerEmail` and the legacy `ownerAnonFingerprint` field from tracked library indexes and generated preview-index shards. Existing email ownership checks now use an unsalted SHA-256 digest (`ownerEmailSha256`) and new upload writes do not persist the email address. Public library API projections omit this digest.

This does **not** complete private owner-identity storage. The raw repository indexes still retain `ownerEmailSha256`, `ownerAnonId`, and `publicOwnerId` so existing server-side ownership and grouping flows continue to work. These values are not contact channels; legacy anonymous IDs may contain components that were historically derived from browser fingerprints. They must not be used for retrospective contact discovery. In the current implementation, some `publicOwnerId` values are deterministic legacy tokens derived from account identity, not cryptographically random identifiers. A separate migration to private server-side owner mappings and keyed opaque identifiers is still required before claiming that all account/ownership identifiers are absent from public repository artifacts.

The SHA-256 email digest is not encryption and is not salted. It removes the plaintext address from the public index but remains susceptible to offline guessing. A keyed digest/private mapping is the stronger end state; this PR preserves current account access compatibility rather than inventing or depending on an unconfigured secret. Do not describe this migration as complete account-identity anonymization.
