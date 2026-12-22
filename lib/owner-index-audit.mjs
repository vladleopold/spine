const OWNER_FIELDS = ['ownerEmail', 'ownerAnonId', 'ownerAnonFingerprint', 'publicOwnerId'];

function normalizeOwnerReference(value) {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

function addRelation(groups, left, right) {
  if (!left || !right) return;
  let values = groups.get(left);
  if (!values) {
    values = new Set();
    groups.set(left, values);
  }
  values.add(right);
}

function countMultiValueGroups(groups) {
  let count = 0;
  for (const values of groups.values()) {
    if (values.size > 1) count += 1;
  }
  return count;
}

/**
 * Produces aggregate-only statistics for legacy public library ownership fields.
 * The report intentionally never returns raw emails, anonymous IDs, fingerprints,
 * public owner IDs, entry IDs, or per-record data.
 *
 * @param {{name?: string, entries: object[]}[]} shards
 */
export function auditOwnerIndexShards(shards) {
  if (!Array.isArray(shards)) throw new TypeError('shards must be an array');

  const fieldCoverage = Object.fromEntries(OWNER_FIELDS.map((field) => [field, 0]));
  const rowClassification = {
    googleAndAnonymous: 0,
    googleOnly: 0,
    anonymousOnly: 0,
    publicOwnerOnly: 0,
    ownerless: 0,
  };

  const anonymousGroupSizes = new Map();
  const anonToPublicOwner = new Map();
  const publicOwnerToAnon = new Map();
  const emailToAnon = new Map();
  const emailToPublicOwner = new Map();
  const anonToFingerprint = new Map();
  const uniqueEmails = new Set();
  const uniqueAnonIds = new Set();
  const uniquePublicOwnerIds = new Set();

  let entryCount = 0;

  for (let shardIndex = 0; shardIndex < shards.length; shardIndex += 1) {
    const shard = shards[shardIndex];
    if (!shard || typeof shard !== 'object' || !Array.isArray(shard.entries)) {
      throw new TypeError('shard ' + shardIndex + ' entries must be an array');
    }

    for (let entryIndex = 0; entryIndex < shard.entries.length; entryIndex += 1) {
      const entry = shard.entries[entryIndex];
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
        throw new TypeError('shard ' + shardIndex + ' entry ' + entryIndex + ' must be an object');
      }

      entryCount += 1;
      const email = normalizeOwnerReference(entry.ownerEmail);
      const anon = normalizeOwnerReference(entry.ownerAnonId);
      const fingerprint = normalizeOwnerReference(entry.ownerAnonFingerprint);
      const publicOwner = normalizeOwnerReference(entry.publicOwnerId);

      if (email) {
        fieldCoverage.ownerEmail += 1;
        uniqueEmails.add(email);
      }
      if (anon) {
        fieldCoverage.ownerAnonId += 1;
        uniqueAnonIds.add(anon);
        anonymousGroupSizes.set(anon, (anonymousGroupSizes.get(anon) || 0) + 1);
      }
      if (fingerprint) fieldCoverage.ownerAnonFingerprint += 1;
      if (publicOwner) {
        fieldCoverage.publicOwnerId += 1;
        uniquePublicOwnerIds.add(publicOwner);
      }

      if (email && anon) rowClassification.googleAndAnonymous += 1;
      else if (email) rowClassification.googleOnly += 1;
      else if (anon) rowClassification.anonymousOnly += 1;
      else if (publicOwner) rowClassification.publicOwnerOnly += 1;
      else rowClassification.ownerless += 1;

      addRelation(anonToPublicOwner, anon, publicOwner);
      addRelation(publicOwnerToAnon, publicOwner, anon);
      addRelation(emailToAnon, email, anon);
      addRelation(emailToPublicOwner, email, publicOwner);
      addRelation(anonToFingerprint, anon, fingerprint);
    }
  }

  let anonymousIdGroupsWithMultipleEntries = 0;
  let recordsInSharedAnonymousIdGroups = 0;
  let largestAnonymousIdGroup = 0;
  for (const size of anonymousGroupSizes.values()) {
    largestAnonymousIdGroup = Math.max(largestAnonymousIdGroup, size);
    if (size > 1) {
      anonymousIdGroupsWithMultipleEntries += 1;
      recordsInSharedAnonymousIdGroups += size;
    }
  }

  return {
    schemaVersion: 1,
    mode: 'read-only',
    shardCount: shards.length,
    entryCount,
    fieldCoverage,
    rowClassification,
    cardinality: {
      distinctGoogleEmails: uniqueEmails.size,
      distinctAnonymousIds: uniqueAnonIds.size,
      distinctPublicOwnerIds: uniquePublicOwnerIds.size,
      anonymousIdGroupsWithMultipleEntries,
      recordsInSharedAnonymousIdGroups,
      largestAnonymousIdGroup,
    },
    conflicts: {
      anonymousIdToMultiplePublicOwnerIds: countMultiValueGroups(anonToPublicOwner),
      publicOwnerIdToMultipleAnonymousIds: countMultiValueGroups(publicOwnerToAnon),
      googleEmailToMultipleAnonymousIds: countMultiValueGroups(emailToAnon),
      googleEmailToMultiplePublicOwnerIds: countMultiValueGroups(emailToPublicOwner),
      anonymousIdToMultipleFingerprints: countMultiValueGroups(anonToFingerprint),
    },
  };
}
