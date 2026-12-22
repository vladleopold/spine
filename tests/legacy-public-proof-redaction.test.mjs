import test from 'node:test';
import assert from 'node:assert/strict';
import {
  hashSourceProofPayload,
  hashBlockchainAnchorPayload,
  redactSourceProof,
  redactBlockchainAnchor,
  redactPublicIndex,
} from '../lib/public-proof-redaction.mjs';

function proofFixture() {
  const proof = {
    type: 'SpineLinkSourceProof',
    version: 1,
    hashAlgorithm: 'SHA-256',
    entryId: 'fixture-001',
    title: 'Fixture',
    uploadedAt: '2026-10-01T00:00:00.000Z',
    uploader: {
      mode: 'anonymous-browser',
      anonymousAccountId: 'anon_fixture_private',
      anonymousFingerprint: 'fixture-device-id',
      browserFingerprintSha256: 'a'.repeat(64),
      browserEnvironmentHashSha256: 'b'.repeat(64),
      browserEnvironment: {
        userAgent: 'Private fixture user agent',
        platform: 'FixtureOS',
        language: 'en-US',
        screen: { width: 1920, height: 1080 },
        timezone: 'Europe/Kyiv',
      },
    },
    github: { owner: 'vladleopold', repo: 'spine', branch: 'main', previewPath: 'fixture-001' },
    blockchain: { status: 'ready-to-anchor', recommendedAnchorPayload: 'sha256:old' },
    files: [{ name: 'fixture.png', bytes: 4, sha256: 'c'.repeat(64) }],
  };
  proof.blockchain.recommendedAnchorPayload = '';
  proof.proofHash = hashSourceProofPayload(proof);
  proof.blockchain.recommendedAnchorPayload = `sha256:${proof.proofHash}`;
  return proof;
}

function anchorFixture(proof) {
  const anchor = {
    type: 'SpineLinkGitHubBlockchainAnchor',
    version: 1,
    createdAt: '2026-10-01T00:00:01.000Z',
    entryId: proof.entryId,
    title: proof.title,
    uploadedAt: proof.uploadedAt,
    sourceProofHash: proof.proofHash,
    sourceProofPath: 'fixture-001/source-proof.json',
    sourceProofUrl: 'https://example.invalid/fixture-001/source-proof.json',
    uploader: {
      mode: 'anonymous-browser',
      anonymousAccountId: 'anon_fixture_private',
      anonymousFingerprint: 'fixture-device-id',
      browserFingerprintSha256: 'a'.repeat(64),
      browserEnvironmentHashSha256: 'b'.repeat(64),
      browserEnvironment: { userAgent: 'Private fixture user agent', timezone: 'Europe/Kyiv' },
    },
    github: { owner: 'vladleopold', repo: 'spine', branch: 'main', uploadPath: 'fixture-001', files: [] },
    legalEvidence: {
      statement: 'browser/account identity hashes and browser environment evidence',
      privacy: 'device identifiers are pseudonymous metadata',
    },
  };
  anchor.anchorHash = hashBlockchainAnchorPayload(anchor);
  anchor.recommendedAnchorPayload = `sha256:${anchor.anchorHash}`;
  anchor.blockchain = { status: 'disabled', transactionData: `0x${anchor.anchorHash}` };
  anchor.anchorPath = 'fixture-001/blockchain-anchor.json';
  anchor.anchorUrl = 'https://example.invalid/fixture-001/blockchain-anchor.json';
  return anchor;
}

test('source proof redaction removes browser/device identifiers and retains verifiable legacy digest', () => {
  const original = proofFixture();
  const originalHash = original.proofHash;
  const result = redactSourceProof(original, { redactedAt: '2026-12-22T00:00:00.000Z' });

  assert.equal(result.changed, true);
  assert.deepEqual(result.value.uploader, { mode: 'anonymous-browser' });
  assert.equal(result.value.version, 2);
  assert.equal(result.value.privacyRedaction.previousProofHash, originalHash);
  assert.notEqual(result.value.proofHash, originalHash);
  assert.equal(result.value.proofHash, hashSourceProofPayload(result.value));
  assert.equal(result.value.blockchain.recommendedAnchorPayload, `sha256:${result.value.proofHash}`);
  assert.equal(JSON.stringify(result.value).includes('Private fixture user agent'), false);
});

test('blockchain anchor redaction links to the redacted proof and retains historic anchor digest', () => {
  const originalProof = proofFixture();
  const redactedProof = redactSourceProof(originalProof, { redactedAt: '2026-12-22T00:00:00.000Z' }).value;
  const originalAnchor = anchorFixture(originalProof);
  const originalAnchorHash = originalAnchor.anchorHash;
  const result = redactBlockchainAnchor(originalAnchor, {
    redactedProofHash: redactedProof.proofHash,
    redactedAt: '2026-12-22T00:00:00.000Z',
  });

  assert.equal(result.changed, true);
  assert.deepEqual(result.value.uploader, { mode: 'anonymous-browser' });
  assert.equal(result.value.sourceProofHash, redactedProof.proofHash);
  assert.equal(result.value.privacyRedaction.previousSourceProofHash, originalProof.proofHash);
  assert.equal(result.value.privacyRedaction.previousAnchorHash, originalAnchorHash);
  assert.equal(result.value.anchorHash, hashBlockchainAnchorPayload(result.value));
  assert.equal(result.value.recommendedAnchorPayload, `sha256:${result.value.anchorHash}`);
  assert.equal(result.value.blockchain.transactionData, `0x${result.value.anchorHash}`);
  assert.equal(JSON.stringify(result.value).includes('Private fixture user agent'), false);
  assert.doesNotMatch(result.value.legalEvidence.statement, /browser environment/i);
});

test('embedded source proofs and anchors in public indexes are redacted together', () => {
  const proof = proofFixture();
  const anchor = anchorFixture(proof);
  const index = [{ id: proof.entryId, sourceProof: proof, blockchainAnchor: anchor }];
  const result = redactPublicIndex(index, { redactedAt: '2026-12-22T00:00:00.000Z' });

  assert.equal(result.changed, true);
  assert.deepEqual(result.value[0].sourceProof.uploader, { mode: 'anonymous-browser' });
  assert.deepEqual(result.value[0].blockchainAnchor.uploader, { mode: 'anonymous-browser' });
  assert.equal(result.value[0].blockchainAnchor.sourceProofHash, result.value[0].sourceProof.proofHash);
  assert.equal(JSON.stringify(result.value).includes('fixture-device-id'), false);
});


test('public index redaction removes plaintext emails and legacy browser fingerprints', () => {
  const index = [{
    id: 'legacy-owner-001',
    ownerEmail: 'Person@Example.com',
    ownerAnonId: 'anon_legacy_random',
    ownerAnonFingerprint: 'legacy-device-fingerprint',
  }];
  const result = redactPublicIndex(index, { redactedAt: '2026-12-22T00:00:00.000Z' });

  assert.equal(result.changed, true);
  assert.equal('ownerEmail' in result.value[0], false);
  assert.equal(result.value[0].ownerEmailSha256, '0e6d2f0c7a4f5f7cb0db6e4e3a4c3ed1a5304ef27a5f6331a7a0d4b0c9f4f8f6');
  assert.equal('ownerAnonFingerprint' in result.value[0], false);
  assert.equal(result.value[0].ownerAnonId, 'anon_legacy_random');
  assert.doesNotMatch(JSON.stringify(result.value), /Person@Example\.com|legacy-device-fingerprint/i);
});

test('redaction is idempotent and leaves already-safe v2 proofs untouched', () => {
  const proof = redactSourceProof(proofFixture(), { redactedAt: '2026-12-22T00:00:00.000Z' }).value;
  const second = redactSourceProof(proof, { redactedAt: '2026-12-23T00:00:00.000Z' });
  assert.equal(second.changed, false);
  assert.deepEqual(second.value, proof);

  const anchor = redactBlockchainAnchor(anchorFixture(proof), {
    redactedProofHash: proof.proofHash,
    redactedAt: '2026-12-22T00:00:00.000Z',
  }).value;
  const secondAnchor = redactBlockchainAnchor(anchor, {
    redactedProofHash: proof.proofHash,
    redactedAt: '2026-12-23T00:00:00.000Z',
  });
  assert.equal(secondAnchor.changed, false);
  assert.deepEqual(secondAnchor.value, anchor);
});
