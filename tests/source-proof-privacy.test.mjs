import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const app = readFileSync(new URL('../src/SpineApp.tsx', import.meta.url), 'utf8');
const api = readFileSync(new URL('../api/github-upload.js', import.meta.url), 'utf8');

function section(source, startMarker, endMarker) {
  const start = source.indexOf(startMarker);
  assert.notEqual(start, -1, `missing source marker: ${startMarker}`);
  const end = source.indexOf(endMarker, start);
  assert.notEqual(end, -1, `missing end marker: ${endMarker}`);
  return source.slice(start, end);
}

const forbiddenIdentityFields = [
  'googleEmailSha256',
  'anonymousAccountId',
  'anonymousFingerprint',
  'browserFingerprintSha256',
  'browserEnvironmentHashSha256',
  'browserEnvironment',
];

test('new Source Proof payload contains no account or device identifiers', () => {
  const proofBuilder = section(app, 'async function createSourceProof(', '\nfunction editEntryIdFromLocation()');
  for (const field of forbiddenIdentityFields) {
    assert.equal(proofBuilder.includes(field), false, `new Source Proof must not include ${field}`);
  }
  assert.match(proofBuilder, /version:\s*2/);
  assert.match(proofBuilder, /sha256HexFromBytes/);
});

test('new blockchain anchors contain no uploader or browser identity evidence', () => {
  const anchorBuilder = section(api, 'async function createBlockchainAnchor(', '\nfunction derivedMediaFromFiles(');
  for (const field of forbiddenIdentityFields) {
    assert.equal(anchorBuilder.includes(field), false, `new blockchain anchor must not include ${field}`);
  }
  assert.match(anchorBuilder, /version:\s*2/);
  assert.match(anchorBuilder, /sourceProofHash/);
  assert.match(anchorBuilder, /normalizeUploadedProofFiles/);
  assert.doesNotMatch(anchorBuilder, /browser\/account identity hashes/);
});

test('Source Proof v2 call site does not pass account identity arguments', () => {
  const start = app.indexOf('const sourceProof = await createSourceProof(');
  assert.notEqual(start, -1, 'missing Source Proof call site');
  const end = app.indexOf('fileMap.set(proofFileName', start);
  assert.notEqual(end, -1, 'missing end of Source Proof call site');
  const call = app.slice(start, end);
  assert.doesNotMatch(call, /\\buser\\s*:|\\banonymousAccount\\s*,/);
});

test('blockchain Anchor v2 call site does not pass account identity arguments', () => {
  const start = api.indexOf('const anchor = await createBlockchainAnchor({');
  assert.notEqual(start, -1, 'missing blockchain anchor call site');
  const end = api.indexOf('});', start);
  assert.notEqual(end, -1, 'missing end of blockchain anchor call site');
  const call = api.slice(start, end);
  assert.doesNotMatch(call, /\\bgooglePayload\\s*,|\\banonymousAccount\\s*,/);
});
