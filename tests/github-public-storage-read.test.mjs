import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchPublicStorageRead } from '../scripts/github-public-storage-read.mjs';

function response(status, payload = {}) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

test('falls back to anonymous access when the token is rejected for the public storage repo', async () => {
  const calls = [];
  const result = await fetchPublicStorageRead(
    'https://api.github.com/repos/vladleopold/spine/git/trees/main',
    {
      headers: {
        Authorization: 'Bearer rejected-token',
        Accept: 'application/vnd.github+json',
      },
      fetchImpl: async (_url, options) => {
        calls.push(new Headers(options.headers));
        return calls.length === 1
          ? response(403, { message: 'Resource not accessible by integration' })
          : response(200, { sha: 'a'.repeat(40) });
      },
    },
  );

  assert.equal(result.status, 200);
  assert.equal((await result.json()).sha, 'a'.repeat(40));
  assert.equal(calls.length, 2);
  assert.equal(calls[0].get('authorization'), 'Bearer rejected-token');
  assert.equal(calls[1].get('authorization'), null);
  assert.equal(calls[1].get('accept'), 'application/vnd.github+json');
});

test('does not retry authenticated reads outside the fixed public storage repository', async () => {
  let calls = 0;
  const result = await fetchPublicStorageRead(
    'https://api.github.com/repos/vladleopold/3Spine-core/git/trees/main',
    {
      headers: { Authorization: 'Bearer rejected-token' },
      fetchImpl: async () => {
        calls += 1;
        return response(403, { message: 'Resource not accessible by integration' });
      },
    },
  );

  assert.equal(result.status, 403);
  assert.equal(calls, 1);
});

test('does not retry non-authentication failures for public storage reads', async () => {
  let calls = 0;
  const result = await fetchPublicStorageRead(
    'https://api.github.com/repos/vladleopold/spine/git/trees/main',
    {
      headers: { Authorization: 'Bearer token' },
      fetchImpl: async () => {
        calls += 1;
        return response(404, { message: 'Not Found' });
      },
    },
  );

  assert.equal(result.status, 404);
  assert.equal(calls, 1);
});
