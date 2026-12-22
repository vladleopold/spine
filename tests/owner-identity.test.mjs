import test from 'node:test';
import assert from 'node:assert/strict';
import { ownerMatchesGoogleSubject } from '../lib/owner-identity.mjs';

test('matches an entry only by a verified Google subject', () => {
  assert.equal(ownerMatchesGoogleSubject(
    { ownerGoogleSub: 'google-sub-123', ownerEmail: 'owner@example.com', ownerAnonId: 'anon-shared' },
    { sub: 'google-sub-123', email: 'other@example.com' },
  ), true);
});

test('does not grant ownership from a matching email when subject is absent', () => {
  assert.equal(ownerMatchesGoogleSubject(
    { ownerEmail: 'owner@example.com' },
    { email: 'owner@example.com' },
  ), false);
});

test('does not grant ownership from a caller-supplied anonymous identifier', () => {
  assert.equal(ownerMatchesGoogleSubject(
    { ownerAnonId: 'anon-shared' },
    { email: 'attacker@example.com', anonymousAccount: { id: 'anon-shared' } },
  ), false);
});

test('rejects empty, malformed, or oversized subjects', () => {
  for (const sub of ['', '  ', 'x'.repeat(257), null, 123]) {
    assert.equal(ownerMatchesGoogleSubject({ ownerGoogleSub: 'google-sub-123' }, { sub }), false);
  }
});

test('does not mutate the owner record or verified identity', () => {
  const entry = { ownerGoogleSub: 'google-sub-123', ownerEmail: 'owner@example.com' };
  const identity = { sub: 'google-sub-123', email: 'owner@example.com' };
  const before = JSON.stringify({ entry, identity });
  ownerMatchesGoogleSubject(entry, identity);
  assert.equal(JSON.stringify({ entry, identity }), before);
});
