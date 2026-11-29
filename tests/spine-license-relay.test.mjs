import test from 'node:test';
import assert from 'node:assert/strict';
import { createSign, generateKeyPairSync, webcrypto } from 'node:crypto';

const EXPECTED = {
  audience: 'spine-link-export-credentials',
  repository: 'vladleopold/spine',
  repositoryId: '1224577144',
  workflowRef: 'vladleopold/spine/.github/workflows/spine-link-project-export.yml@refs/heads/main',
};
const NOW = 1_800_000_000;
const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'relay-test-key', use: 'sig', alg: 'RS256' };

function encode(value) {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}

function tokenFor(overrides = {}) {
  const header = { alg: 'RS256', typ: 'JWT', kid: jwk.kid };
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
  const input = encode(header) + '.' + encode(claims);
  const signer = createSign('RSA-SHA256');
  signer.update(input);
  signer.end();
  return input + '.' + signer.sign(privateKey).toString('base64url');
}

function portalResponse() {
  return new Response(`
    <!doctype html>
    <html><body>
      <a href="https://esotericsoftware.com/download/spine-windows.zip">Windows</a>
      <a href="https://esotericsoftware.com/download/spine-linux.tar.gz?license=private">Linux64-bit Intel/AMD</a>
    </body></html>`, {
      status: 200,
      headers: { 'content-type': 'text/html' },
    });
}

async function callWorker({ claims = {}, token = tokenFor(claims), portal = portalResponse() } = {}) {
  globalThis.crypto = webcrypto;
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url) => {
    const target = String(url);
    calls.push(target);
    if (target === 'https://token.actions.githubusercontent.com/.well-known/jwks') {
      return new Response(JSON.stringify({ keys: [jwk] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    if (target === 'https://ru.esotericsoftware.com/spine-license/test-portal') return portal;
    throw new Error('Unexpected external fetch');
  };
  try {
    const { default: worker } = await import('../workers/spine-license-relay/worker.js');
    const response = await worker.fetch(new Request('https://relay.example/credentials', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + token },
    }), {
      SPINE_LICENSE: 'test-only-license-value',
      SPINE_LICENSE_PORTAL_URL: 'https://ru.esotericsoftware.com/spine-license/test-portal',
    });
    return { response, calls };
  } finally {
    globalThis.fetch = originalFetch;
  }
}

test('returns the license and official Linux link only to the authorized export workflow', async () => {
  const { response, calls } = await callWorker();
  assert.equal(response.status, 200);
  assert.match(response.headers.get('cache-control') || '', /no-store/);
  const body = await response.json();
  assert.equal(body.license, 'test-only-license-value');
  assert.equal(body.linuxUrl, 'https://esotericsoftware.com/download/spine-linux.tar.gz?license=private');
  assert.deepEqual(calls, [
    'https://token.actions.githubusercontent.com/.well-known/jwks',
    'https://ru.esotericsoftware.com/spine-license/test-portal',
  ]);
});

for (const [name, claims] of [
  ['wrong repository', { repository: 'attacker/repo' }],
  ['wrong repository id', { repository_id: '1' }],
  ['wrong workflow', { workflow_ref: 'vladleopold/spine/.github/workflows/other.yml@refs/heads/main' }],
  ['wrong branch', { ref: 'refs/heads/attacker' }],
  ['wrong dispatch event', { event_name: 'push' }],
  ['wrong subject', { sub: 'repo:vladleopold/spine:pull_request' }],
  ['wrong audience', { aud: 'another-audience' }],
  ['expired credential', { exp: NOW - 1 }],
]) {
  test('rejects ' + name + ' without fetching the license portal', async () => {
    const { response, calls } = await callWorker({ claims });
    assert.equal(response.status, 401);
    assert.deepEqual(calls, ['https://token.actions.githubusercontent.com/.well-known/jwks']);
  });
}

test('rejects a Linux download URL hosted outside Esoteric Software', async () => {
  const html = new Response('<a href="https://evil.example/payload">Linux64-bit Intel/AMD</a>', {
    status: 200,
    headers: { 'content-type': 'text/html' },
  });
  const { response } = await callWorker({ portal: html });
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { error: 'Authorized Spine download link is unavailable' });
});

test('rejects requests without a bearer token', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.crypto = webcrypto;
  const { default: worker } = await import('../workers/spine-license-relay/worker.js');
  try {
    const response = await worker.fetch(new Request('https://relay.example/credentials', { method: 'POST' }), {
      SPINE_LICENSE: 'test',
      SPINE_LICENSE_PORTAL_URL: 'https://ru.esotericsoftware.com/spine-license/test-portal',
    });
    assert.equal(response.status, 401);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
