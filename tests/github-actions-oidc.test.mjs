import test from 'node:test';
import assert from 'node:assert/strict';
import { createSign, generateKeyPairSync } from 'node:crypto';
import { verifyGitHubActionsOidcToken } from '../lib/github-actions-oidc.js';

const EXPECTED = {
  audience: 'spine-link-export-credentials',
  repository: 'vladleopold/spine',
  repositoryId: '1224577144',
  workflowRef: 'vladleopold/spine/.github/workflows/spine-link-project-export.yml@refs/heads/main',
};
const NOW = 1_800_000_000;
const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'test-key-id', use: 'sig', alg: 'RS256' };

function encode(value) {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}

function tokenFor(overrides = {}, headerOverrides = {}) {
  const header = { alg: 'RS256', typ: 'JWT', kid: 'test-key-id', ...headerOverrides };
  const claims = {
    iss: 'https://token.actions.githubusercontent.com',
    sub: 'repo:vladleopold/spine:ref:refs/heads/main',
    aud: EXPECTED.audience,
    exp: NOW + 300,
    nbf: NOW - 5,
    iat: NOW - 5,
    repository: EXPECTED.repository,
    repository_owner: 'vladleopold',
    repository_id: EXPECTED.repositoryId,
    ref: 'refs/heads/main',
    event_name: 'repository_dispatch',
    workflow_ref: EXPECTED.workflowRef,
    run_id: '123456789',
    run_attempt: '1',
    ...overrides,
  };
  const signingInput = encode(header) + '.' + encode(claims);
  const signer = createSign('RSA-SHA256');
  signer.update(signingInput);
  signer.end();
  const signature = signer.sign(privateKey).toString('base64url');
  return signingInput + '.' + signature;
}

function verify(token) {
  return verifyGitHubActionsOidcToken(token, {
    ...EXPECTED,
    nowSeconds: NOW,
    fetchImpl: async (url) => {
      assert.equal(String(url), 'https://token.actions.githubusercontent.com/.well-known/jwks');
      return new Response(JSON.stringify({ keys: [jwk] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    },
  });
}

test('accepts a signed token from the exact public export workflow', async () => {
  const claims = await verify(tokenFor());
  assert.equal(claims.repository, EXPECTED.repository);
  assert.equal(claims.workflow_ref, EXPECTED.workflowRef);
  assert.equal(claims.run_id, '123456789');
});

for (const [name, override] of [
  ['wrong audience', { aud: 'another-service' }],
  ['wrong repository', { repository: 'attacker/other' }],
  ['wrong repository id', { repository_id: '1' }],
  ['wrong workflow', { workflow_ref: 'vladleopold/spine/.github/workflows/untrusted.yml@refs/heads/main' }],
  ['wrong branch', { ref: 'refs/heads/attacker' }],
  ['wrong subject', { sub: 'repo:vladleopold/spine:pull_request' }],
  ['wrong event', { event_name: 'pull_request' }],
  ['expired token', { exp: NOW - 1 }],
  ['not-yet-valid token', { nbf: NOW + 60 }],
  ['missing run identifier', { run_id: '' }],
]) {
  test('rejects ' + name, async () => {
    await assert.rejects(() => verify(tokenFor(override)), /GitHub Actions OIDC token is not authorized/);
  });
}

test('rejects a token signed by a different private key', async () => {
  const other = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey;
  const parts = tokenFor().split('.');
  const signer = createSign('RSA-SHA256');
  signer.update(parts.slice(0, 2).join('.'));
  signer.end();
  parts[2] = signer.sign(other).toString('base64url');
  await assert.rejects(() => verify(parts.join('.')), /GitHub Actions OIDC signature is invalid/);
});

test('rejects an unsupported signing algorithm', async () => {
  await assert.rejects(() => verify(tokenFor({}, { alg: 'none' })), /GitHub Actions OIDC token is not authorized/);
});

test('rejects an unknown key id', async () => {
  await assert.rejects(() => verify(tokenFor({}, { kid: 'unknown-key' })), /GitHub Actions OIDC signing key was not found/);
});

test('rejects malformed JWTs', async () => {
  await assert.rejects(() => verify('not-a-jwt'), /GitHub Actions OIDC token is not authorized/);
});
