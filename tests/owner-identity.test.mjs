import test from 'node:test';
import assert from 'node:assert/strict';
import { ownerMatchesGoogleSubject, canEditLegacyEntry } from '../lib/owner-identity.mjs';

test('matches an entry only by a verified Google subject', () => {
  assert.equal(ownerMatchesGoogleSubject(
    { ownerGoogleSub: 'google-sub-123', ownerEmail: 'owner@example.com', ownerAnonId: 'anon-shared' },
    { sub: 'google-sub-123', email: 'other@example.com', email_verified: true },
  ), true);
});

test('does not grant ownership from a matching email when subject is absent', () => {
  assert.equal(ownerMatchesGoogleSubject(
    { ownerEmail: 'owner@example.com' },
    { email: 'owner@example.com', email_verified: true },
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
    assert.equal(ownerMatchesGoogleSubject({ ownerGoogleSub: 'google-sub-123' }, { sub, email_verified: true }), false);
  }
});

test('does not mutate the owner record or verified identity', () => {
  const entry = { ownerGoogleSub: 'google-sub-123', ownerEmail: 'owner@example.com' };
  const identity = { sub: 'google-sub-123', email: 'owner@example.com', email_verified: true };
  const before = JSON.stringify({ entry, identity });
  ownerMatchesGoogleSubject(entry, identity);
  assert.equal(JSON.stringify({ entry, identity }), before);
});

test('allows verified email to retain access to legacy entries without a subject mapping', () => {
  assert.equal(canEditLegacyEntry(
    { ownerEmail: 'Owner@example.com' },
    { sub: 'google-sub-123', email: 'owner@example.com', email_verified: true },
  ), true);
});

test('does not let email override an existing private subject mapping', () => {
  assert.equal(ownerMatchesGoogleSubject(
    { ownerGoogleSub: 'original-sub' },
    { sub: 'attacker-sub', email: 'owner@example.com', email_verified: true },
  ), false);
});

test('legacy public rows do not use ownerGoogleSub as an authorization source', () => {
  assert.equal(canEditLegacyEntry(
    { ownerGoogleSub: 'victim-sub', ownerEmail: 'victim@example.com' },
    { sub: 'attacker-sub', email: 'victim@example.com', email_verified: true },
  ), true);
  assert.equal(canEditLegacyEntry(
    { ownerGoogleSub: 'victim-sub', ownerEmail: 'victim@example.com' },
    { sub: 'victim-sub', email: 'other@example.com', email_verified: true },
  ), false);
});

test('does not allow unverified or missing email to claim a legacy entry', () => {
  for (const identity of [
    { sub: 'google-sub-123', email: 'owner@example.com', email_verified: false },
    { sub: 'google-sub-123', email: 'owner@example.com' },
    { sub: 'google-sub-123', email_verified: true },
  ]) {
    assert.equal(canEditLegacyEntry({ ownerEmail: 'owner@example.com' }, identity), false);
  }
});

test('does not allow a matching anonymous ID to claim an anonymous-only entry', () => {
  assert.equal(canEditLegacyEntry(
    { ownerAnonId: 'anon-shared' },
    { sub: 'attacker-sub', email: 'attacker@example.com', email_verified: true, anonymousAccount: { id: 'anon-shared' } },
  ), false);
});

test('does not mutate legacy entry or verified identity', () => {
  const entry = { ownerEmail: 'owner@example.com', ownerAnonId: 'anon-a' };
  const identity = { sub: 'google-sub-123', email: 'owner@example.com', email_verified: true };
  const before = JSON.stringify({ entry, identity });
  canEditLegacyEntry(entry, identity);
  assert.equal(JSON.stringify({ entry, identity }), before);
});

import { readFileSync } from 'node:fs';

test('API ownership checks never accept a caller-supplied anonymous ID', () => {
  const api = readFileSync(new URL('../api/github-upload.js', import.meta.url), 'utf8');
  assert.doesNotMatch(api, /anonymousId\s*&&\s*ownerAnonId\s*===\s*anonymousId/);
});

test('update-index checks ownership before replacing an existing library entry', () => {
  const api = readFileSync(new URL('../api/github-upload.js', import.meta.url), 'utf8');
  const start = api.indexOf("if (action === 'update-index')");
  const end = api.indexOf("if (action === 'update-note')", start);
  assert.ok(start >= 0 && end > start, 'update-index action must exist');
  const action = api.slice(start, end);
  assert.match(action, /if\s*\(existingEntry\s*&&\s*!canEditEntry\(existingEntry,\s*googlePayload\)\)/);
});

test('public API serialization strips Google subject identifiers', () => {
  const api = readFileSync(new URL('../api/github-upload.js', import.meta.url), 'utf8');
  const start = api.indexOf('function publicLibraryEntry(');
  const end = api.indexOf('function publicLibraryEntries(', start);
  assert.ok(start >= 0 && end > start, 'public library serializer must exist');
  assert.match(api.slice(start, end), /delete\s+next\.ownerGoogleSub/);
});

test('public owner IDs are never accepted from the request body', () => {
  const api = readFileSync(new URL('../api/github-upload.js', import.meta.url), 'utf8');
  assert.doesNotMatch(api, /body\?\.publicOwnerId/);
});

test('owner subject values are stripped before public index writes', () => {
  const api = readFileSync(new URL('../api/github-upload.js', import.meta.url), 'utf8');
  assert.equal((api.match(/delete nextEntry\.ownerGoogleSub/g) || []).length, 2);
});

test('rejects subject matches from unverified Google identities', () => {
  assert.equal(ownerMatchesGoogleSubject(
    { ownerGoogleSub: 'google-sub-123' },
    { sub: 'google-sub-123', email: 'owner@example.com', email_verified: false },
  ), false);
  assert.equal(ownerMatchesGoogleSubject(
    { ownerGoogleSub: 'google-sub-123' },
    { sub: 'google-sub-123', email: 'owner@example.com' },
  ), false);
});
