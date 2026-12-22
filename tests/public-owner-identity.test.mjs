import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  entryOwnedByEmail,
  ownerEmailHashFor,
  sameOwnerEmail,
  withOwnerEmailHash,
} from '../lib/public-owner-identity.js';

test('owner email hashing normalizes case and whitespace', () => {
  assert.equal(ownerEmailHashFor(' Person@Example.com '), '542d240129883c019e106e3b1b2d3f3cb3537c43c425364de8e951d5a3083345');
  assert.equal(ownerEmailHashFor(''), '');
});

test('owner comparison supports migrated SHA-256 values and legacy values during transition', () => {
  const hashOnlyEntry = { ownerEmailSha256: ownerEmailHashFor('person@example.com') };
  assert.equal(entryOwnedByEmail(hashOnlyEntry, 'PERSON@example.com'), true);
  assert.equal(entryOwnedByEmail(hashOnlyEntry, 'other@example.com'), false);
  assert.equal(entryOwnedByEmail({ ownerEmail: 'Person@Example.com' }, 'person@example.com'), true);
  assert.equal(sameOwnerEmail(hashOnlyEntry, { ownerEmailSha256: ownerEmailHashFor('person@example.com') }), true);
  assert.equal(sameOwnerEmail(hashOnlyEntry, { ownerEmailSha256: ownerEmailHashFor('other@example.com') }), false);
});

test('new index writes keep only the email digest', () => {
  const entry = withOwnerEmailHash({
    id: 'fixture',
    ownerEmail: 'Person@Example.com',
    ownerName: 'Owner',
  }, 'Person@Example.com');

  assert.equal(entry.ownerEmailSha256, ownerEmailHashFor('person@example.com'));
  assert.equal('ownerEmail' in entry, false);
  assert.equal(entry.ownerName, 'Owner');
});

test('upload API writes owner email digests and authenticates against the digest', async () => {
  const source = await readFile(new URL('../api/github-upload.js', import.meta.url), 'utf8');
  assert.match(source, /ownerEmailSha256: ownerEmailHashFor\(googlePayload\.email\)/);
  assert.match(source, /entryOwnedByEmail\(entry, userEmail\)/);
  assert.match(source, /delete next\.ownerEmailSha256/);
  assert.doesNotMatch(source, /ownerEmail:\s*googlePayload\.email/);
});

test('new preview index generation omits legacy browser fingerprint fields', async () => {
  const [builder, restore] = await Promise.all([
    readFile(new URL('../scripts/build-library01-preview-index.mjs', import.meta.url), 'utf8'),
    readFile(new URL('../scripts/restore-account-owners.mjs', import.meta.url), 'utf8'),
  ]);
  assert.doesNotMatch(builder, /ownerAnonFingerprint/);
  assert.doesNotMatch(restore, /ownerAnonFingerprint/);
});
