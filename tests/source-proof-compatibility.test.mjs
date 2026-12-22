import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { sourceProofHashFor, blockchainAnchorHashFor } from '../lib/source-proof-hashes.mjs';

const proofFixture = JSON.parse(readFileSync(new URL('./fixtures/source-proof-v1.json', import.meta.url), 'utf8'));
const anchorFixture = JSON.parse(readFileSync(new URL('./fixtures/blockchain-anchor-v1.json', import.meta.url), 'utf8'));

test('historical Source Proof v1 golden hash remains verifiable', () => {
  const before = JSON.stringify(proofFixture);
  assert.equal(proofFixture.version, 1);
  assert.equal(sourceProofHashFor(proofFixture), '26259c3cadbf058f12f407098c59f4b623dedc168d316abb9172ea1f96b6c1f3');
  assert.equal(JSON.stringify(proofFixture), before, 'verification must not mutate the historical proof');
});

test('historical Anchor v1 golden hash remains verifiable', () => {
  const before = JSON.stringify(anchorFixture);
  assert.equal(anchorFixture.version, 1);
  assert.equal(anchorFixture.sourceProofHash, sourceProofHashFor(proofFixture));
  assert.equal(blockchainAnchorHashFor(anchorFixture), '6a65a3a9d7539f8cc59a68ad916cf14d15b683ab22e1363d73709128703d188b');
  assert.equal(JSON.stringify(anchorFixture), before, 'verification must not mutate the historical anchor');
});

test('historical Source Proof v1 tampering is rejected', () => {
  const tampered = structuredClone(proofFixture);
  tampered.uploader.anonymousFingerprint = 'tampered';
  assert.throws(() => sourceProofHashFor(tampered), /Source proof hash mismatch/);
});

test('historical Anchor v1 tampering is rejected', () => {
  const tampered = structuredClone(anchorFixture);
  tampered.uploader.anonymousFingerprint = 'tampered';
  assert.throws(() => blockchainAnchorHashFor(tampered), /Blockchain anchor hash mismatch/);
});
