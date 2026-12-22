import { createHash } from 'node:crypto';

export function normalizeOwnerEmail(value = '') {
  return String(value || '').trim().toLowerCase();
}

export function ownerEmailHashFor(value = '') {
  const email = normalizeOwnerEmail(value);
  return email ? createHash('sha256').update(email, 'utf8').digest('hex') : '';
}

export function entryOwnedByEmail(entry, value = '') {
  const email = normalizeOwnerEmail(value);
  if (!email) return false;
  const expectedHash = ownerEmailHashFor(email);
  const storedHash = String(entry?.ownerEmailSha256 || '').trim().toLowerCase();
  if (/^[a-f0-9]{64}$/.test(storedHash)) return storedHash === expectedHash;

  // Backward compatibility while a legacy index is being migrated.
  return normalizeOwnerEmail(entry?.ownerEmail) === email;
}

export function sameOwnerEmail(left, right) {
  const leftHash = String(left?.ownerEmailSha256 || '').trim().toLowerCase();
  const rightHash = String(right?.ownerEmailSha256 || '').trim().toLowerCase();
  if (/^[a-f0-9]{64}$/.test(leftHash) && /^[a-f0-9]{64}$/.test(rightHash)) {
    return leftHash === rightHash;
  }
  const leftLegacy = normalizeOwnerEmail(left?.ownerEmail);
  const rightLegacy = normalizeOwnerEmail(right?.ownerEmail);
  return Boolean(leftLegacy && rightLegacy && leftLegacy === rightLegacy);
}

export function withOwnerEmailHash(entry, value = '') {
  const next = { ...(entry && typeof entry === 'object' ? entry : {}) };
  const hash = ownerEmailHashFor(value);
  if (hash) next.ownerEmailSha256 = hash;
  delete next.ownerEmail;
  return next;
}
