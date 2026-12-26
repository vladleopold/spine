const MAX_GOOGLE_SUBJECT_LENGTH = 256;

function isVerifiedGoogleIdentity(identity) {
  return identity?.email_verified === true || identity?.email_verified === 'true';
}

/**
 * Compare an owner record with a Google identity returned by verifyGoogleToken.
 * This matcher is for private registry records, never for public index JSON.
 */
export function ownerMatchesGoogleSubject(ownerRecord, verifiedGoogleIdentity) {
  const subject = verifiedGoogleIdentity?.sub;
  const ownerSubject = ownerRecord?.ownerGoogleSub;

  if (typeof subject !== 'string' || typeof ownerSubject !== 'string') return false;

  const normalizedSubject = subject.trim();
  const normalizedOwnerSubject = ownerSubject.trim();

  if (!normalizedSubject || !normalizedOwnerSubject) return false;
  if (normalizedSubject.length > MAX_GOOGLE_SUBJECT_LENGTH) return false;
  if (normalizedOwnerSubject.length > MAX_GOOGLE_SUBJECT_LENGTH) return false;

  return normalizedSubject === normalizedOwnerSubject;
}

/**
 * Temporary compatibility check for legacy public index rows.
 * It only accepts a verified Google email and deliberately ignores all
 * caller-provided anonymous IDs. Replace with private-registry lookup once
 * that registry is configured; never persist Google sub in public index JSON.
 */
export function canEditLegacyEntry(entry, verifiedGoogleIdentity) {
  if (typeof entry?.ownerGoogleSub === 'string' && entry.ownerGoogleSub.trim()) {
    return ownerMatchesGoogleSubject(entry, verifiedGoogleIdentity);
  }

  if (!isVerifiedGoogleIdentity(verifiedGoogleIdentity)) return false;

  const userEmail = typeof verifiedGoogleIdentity?.email === 'string'
    ? verifiedGoogleIdentity.email.trim().toLowerCase()
    : '';
  const ownerEmail = typeof entry?.ownerEmail === 'string'
    ? entry.ownerEmail.trim().toLowerCase()
    : '';

  return Boolean(userEmail && ownerEmail && userEmail === ownerEmail);
}
