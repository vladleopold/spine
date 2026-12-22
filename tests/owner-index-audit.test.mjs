import test from 'node:test';
import assert from 'node:assert/strict';
import { auditOwnerIndexShards } from '../lib/owner-index-audit.mjs';

test('audits owner coverage and classifications without returning raw owner identifiers', () => {
  const report = auditOwnerIndexShards([
    {
      name: 'library_01/index.json',
      entries: [
        { id: 'one', ownerEmail: 'Owner@example.com', ownerAnonId: 'anon-shared', ownerAnonFingerprint: 'fp-a', publicOwnerId: 'u-a' },
        { id: 'two', ownerEmail: 'owner@example.com', ownerAnonId: 'anon-shared', ownerAnonFingerprint: 'fp-a', publicOwnerId: 'u-a' },
        { id: 'three', ownerAnonId: 'anon-only', ownerAnonFingerprint: 'fp-c', publicOwnerId: 'u-c' },
        { id: 'seven', publicOwnerId: 'u-only' },
      ],
    },
    {
      name: 'library_02/index.json',
      entries: [
        { id: 'four', ownerEmail: 'owner@example.com', ownerAnonId: 'anon-shared', ownerAnonFingerprint: 'fp-a', publicOwnerId: 'u-b' },
        { id: 'five', ownerAnonId: 'anon-other', ownerAnonFingerprint: 'fp-x', publicOwnerId: 'u-c' },
        { id: 'six', ownerEmail: 'owner@example.com', ownerAnonId: 'anon-third', ownerAnonFingerprint: 'fp-z', publicOwnerId: 'u-b' },
        { id: 'eight', ownerAnonId: 'anon-shared', ownerAnonFingerprint: 'fp-other', publicOwnerId: 'u-a' },
        { id: 'nine' },
      ],
    },
  ]);

  assert.equal(report.mode, 'read-only');
  assert.equal(report.shardCount, 2);
  assert.equal(report.entryCount, 9);
  assert.deepEqual(report.fieldCoverage, {
    ownerEmail: 4,
    ownerAnonId: 7,
    ownerAnonFingerprint: 7,
    publicOwnerId: 8,
  });
  assert.deepEqual(report.rowClassification, {
    googleAndAnonymous: 4,
    googleOnly: 0,
    anonymousOnly: 3,
    publicOwnerOnly: 1,
    ownerless: 1,
  });
  assert.deepEqual(report.cardinality, {
    distinctGoogleEmails: 1,
    distinctAnonymousIds: 4,
    distinctPublicOwnerIds: 4,
    anonymousIdGroupsWithMultipleEntries: 1,
    recordsInSharedAnonymousIdGroups: 4,
    largestAnonymousIdGroup: 4,
  });
  assert.deepEqual(report.conflicts, {
    anonymousIdToMultiplePublicOwnerIds: 1,
    publicOwnerIdToMultipleAnonymousIds: 2,
    googleEmailToMultipleAnonymousIds: 1,
    googleEmailToMultiplePublicOwnerIds: 1,
    anonymousIdToMultipleFingerprints: 1,
  });

  const serialized = JSON.stringify(report);
  for (const privateValue of ['owner@example.com', 'anon-shared', 'fp-other', 'u-a']) {
    assert.equal(serialized.includes(privateValue), false, 'report must not disclose ' + privateValue);
  }
});

test('returns an empty deterministic report for no index shards', () => {
  const report = auditOwnerIndexShards([]);
  assert.equal(report.mode, 'read-only');
  assert.equal(report.shardCount, 0);
  assert.equal(report.entryCount, 0);
  assert.equal(report.cardinality.distinctAnonymousIds, 0);
  assert.equal(report.conflicts.anonymousIdToMultiplePublicOwnerIds, 0);
});

test('rejects malformed shard input instead of emitting a misleading partial report', () => {
  assert.throws(() => auditOwnerIndexShards(null), /shards must be an array/);
  assert.throws(() => auditOwnerIndexShards([{ name: 'bad.json', entries: {} }]), /entries must be an array/);
  assert.throws(() => auditOwnerIndexShards([{ name: 'bad.json', entries: [null] }]), /entry 0 must be an object/);
});

test('does not mutate the supplied index entries', () => {
  const entries = [{ id: 'one', ownerEmail: 'a@example.com', ownerAnonId: 'anon-a' }];
  const before = JSON.stringify(entries);
  auditOwnerIndexShards([{ name: 'library_01/index.json', entries }]);
  assert.equal(JSON.stringify(entries), before);
});
