import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchWithGitHubRetry, githubRateLimitRetryAfterMs } from '../scripts/github-api-retry.mjs';

const response = (status) => ({ status, ok: status >= 200 && status < 300 });

test('retries transient GitHub 5xx on idempotent Git database writes', async () => {
  const statuses = [500, 502, 201];
  let calls = 0;
  const result = await fetchWithGitHubRetry(async () => response(statuses[calls++]),
    'https://api.github.com/repos/o/r/git/trees',
    { method: 'POST' }, { delayMs: 0 });
  assert.equal(result.status, 201);
  assert.equal(calls, 3);
});

test('does not retry non-idempotent repository dispatches', async () => {
  let calls = 0;
  const result = await fetchWithGitHubRetry(async () => { calls++; return response(500); },
    'https://api.github.com/repos/o/r/dispatches',
    { method: 'POST' }, { delayMs: 0 });
  assert.equal(result.status, 500);
  assert.equal(calls, 1);
});

test('does not retry permanent client errors', async () => {
  let calls = 0;
  const result = await fetchWithGitHubRetry(async () => { calls++; return response(422); },
    'https://api.github.com/repos/o/r/git/trees',
    { method: 'POST' }, { delayMs: 0 });
  assert.equal(result.status, 422);
  assert.equal(calls, 1);
});

test('bounds retries and returns the final transient response', async () => {
  let calls = 0;
  const result = await fetchWithGitHubRetry(async () => { calls++; return response(503); },
    'https://api.github.com/repos/o/r/git/blobs',
    { method: 'POST' }, { delayMs: 0, maxAttempts: 3 });
  assert.equal(result.status, 503);
  assert.equal(calls, 3);
});


test('retries transient network errors on idempotent Git object writes', async () => {
  let calls = 0;
  const result = await fetchWithGitHubRetry(async () => {
    calls++;
    if (calls < 3) throw new TypeError('temporary network failure');
    return response(201);
  }, 'https://api.github.com/repos/o/r/git/trees', { method: 'POST' }, { delayMs: 0 });
  assert.equal(result.status, 201);
  assert.equal(calls, 3);
});


function rateLimitResponse(status, headers = {}, message = '') {
  return {
    status,
    ok: false,
    headers: new Headers(headers),
    clone() {
      return { json: async () => ({ message }) };
    },
    body: { cancel: async () => {} },
  };
}

test('retries primary GitHub rate limits using a deterministic x-ratelimit-reset clock', async () => {
  let calls = 0;
  const sleeps = [];
  const now = Date.UTC(2026, 10, 29, 12, 0, 0);
  const reset = Math.floor(now / 1000) + 2;
  const result = await fetchWithGitHubRetry(async () => {
    calls++;
    return calls === 1
      ? rateLimitResponse(403, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(reset) }, 'API rate limit exceeded')
      : response(200);
  }, 'https://api.github.com/repos/o/r/contents/index.json', {}, {
    maxAttempts: 2, delayMs: 0, maxWaitMs: 5000,
    now: () => now,
    sleep: async ms => sleeps.push(ms),
  });
  assert.equal(result.status, 200);
  assert.equal(calls, 2);
  assert.deepEqual(sleeps, [2000], 'wait should equal the reset epoch delta');
});

test('retries secondary GitHub rate limits on rejected content writes using Retry-After', async () => {
  let calls = 0;
  const sleeps = [];
  const result = await fetchWithGitHubRetry(async () => {
    calls++;
    return calls === 1
      ? rateLimitResponse(429, { 'retry-after': '3' }, 'You have exceeded a secondary rate limit')
      : response(200);
  }, 'https://api.github.com/repos/o/r/contents/library_03/item/file.png', {
    method: 'PUT', body: '{}',
  }, {
    maxAttempts: 2, delayMs: 0, maxWaitMs: 5000, sleep: async ms => sleeps.push(ms),
  });
  assert.equal(result.status, 200);
  assert.equal(calls, 2);
  assert.deepEqual(sleeps, [3000]);
});

test('does not retry permission 403 responses', async () => {
  let calls = 0;
  const result = await fetchWithGitHubRetry(async () => {
    calls++;
    return rateLimitResponse(403, { 'x-ratelimit-remaining': '4999' }, 'Resource not accessible by integration');
  }, 'https://api.github.com/repos/o/r/contents/index.json', {}, {
    delayMs: 0, sleep: async () => {},
  });
  assert.equal(result.status, 403);
  assert.equal(calls, 1);
});

test('does not retry ambiguous server failures for Contents API writes or dispatches', async () => {
  for (const [url, method] of [
    ['https://api.github.com/repos/o/r/contents/index.json', 'PUT'],
    ['https://api.github.com/repos/o/r/dispatches', 'POST'],
  ]) {
    let calls = 0;
    const result = await fetchWithGitHubRetry(async () => {
      calls++;
      return response(503);
    }, url, { method, body: '{}' }, { delayMs: 0, sleep: async () => {} });
    assert.equal(result.status, 503);
    assert.equal(calls, 1);
  }
});

test('uses a conservative retry window when a secondary limit omits Retry-After', async () => {
  const limited = rateLimitResponse(429, {}, 'secondary rate limit');
  assert.equal(githubRateLimitRetryAfterMs(limited), 60_000);
  let calls = 0;
  const result = await fetchWithGitHubRetry(async () => {
    calls++;
    return limited;
  }, 'https://api.github.com/repos/o/r/contents/index.json', {}, {
    maxAttempts: 3, delayMs: 0, maxWaitMs: 8_000, sleep: async () => {},
  });
  assert.equal(result.status, 429);
  assert.equal(calls, 1, 'do not hammer GitHub when the suggested cooldown exceeds the serverless budget');
});
