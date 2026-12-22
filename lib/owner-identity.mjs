const MAX_GOOGLE_SUBJECT_LENGTH = 256;

/**
 * Compare a library entry with a Google identity returned by verifyGoogleToken.
 * Email and anonymous identifiers are deliberately not accepted as ownership
 * evidence: callers must persist ownerGoogleSub from the verified token.
 */
export function ownerMatchesGoogleSubject(entry, verifiedGoogleIdentity) {
  const subject = verifiedGoogleIdentity?.sub;
  const ownerSubject = entry?.ownerGoogleSub;

  if (typeof subject !== 'string' || typeof ownerSubject !== 'string') return false;

  const normalizedSubject = subject.trim();
  const normalizedOwnerSubject = ownerSubject.trim();

  if (!normalizedSubject || !normalizedOwnerSubject) return false;
  if (normalizedSubject.length > MAX_GOOGLE_SUBJECT_LENGTH) return false;
  if (normalizedOwnerSubject.length > MAX_GOOGLE_SUBJECT_LENGTH) return false;

  return normalizedSubject === normalizedOwnerSubject;
}
