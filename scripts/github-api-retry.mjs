const RETRYABLE_STATUSES = new Set([500, 502, 503, 504]);
const RETRYABLE_GIT_PATH = /\/git\/(?:blobs|trees|commits)(?:\/|$)/;

function canRetryTransient(url, method) {
  if (method === 'GET') return true;
  return method === 'POST' && RETRYABLE_GIT_PATH.test(new URL(url).pathname);
}

function wait(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function responseHeader(response, name) {
  return response?.headers?.get?.(name) || '';
}

function parseRetryAfter(value, now = Date.now()) {
  const header = String(value || '').trim();
  if (!header) return 0;
  const seconds = Number(header);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.ceil(seconds * 1000);
  const date = Date.parse(header);
  return Number.isFinite(date) ? Math.max(0, date - now) : 0;
}

export function githubRateLimitRetryAfterMs(response, now = Date.now()) {
  const retryAfter = parseRetryAfter(responseHeader(response, 'retry-after'), now);
  if (retryAfter > 0) return retryAfter;
  const reset = Number(responseHeader(response, 'x-ratelimit-reset'));
  if (Number.isFinite(reset) && reset > 0) return Math.max(0, Math.ceil(reset * 1000 - now));
  return 60_000;
}

/** GitHub uses 429 for rate limits and 403 for both rate limits and permissions. */
export async function isGitHubRateLimitResponse(response) {
  if (response?.status === 429) return true;
  if (response?.status !== 403) return false;
  if (responseHeader(response, 'x-ratelimit-remaining') === '0') return true;

  try {
    const clone = response.clone?.();
    if (!clone) return false;
    const payload = await clone.json();
    const message = String(payload?.message || '');
    return /rate limit|secondary rate limit|abuse detection/i.test(message);
  } catch {
    return false;
  }
}

/**
 * Retry safe reads and content-addressed Git object writes for transient network/5xx
 * failures. Any HTTP method may be retried after an explicit 403/429 rate-limit
 * response, because GitHub rejected that request. Permission 403s and ambiguous
 * 5xx responses for Contents PUT/DELETE and dispatch POST are never replayed.
 */
export async function fetchWithGitHubRetry(fetchImpl, url, init = {}, {
  maxAttempts = 4,
  delayMs = 400,
  maxWaitMs = 8_000,
  sleep = wait,
  now = Date.now,
} = {}) {
  const method = String(init.method || 'GET').toUpperCase();
  const retryTransient = canRetryTransient(url, method);
  const attempts = Math.max(1, Math.min(6, Number(maxAttempts) || 1));

  for (let attempt = 1; attempt <= attempts; attempt++) {
    let response;
    try {
      response = await fetchImpl(url, init);
    } catch (error) {
      if (!retryTransient || attempt === attempts) throw error;
      await sleep(Math.min(maxWaitMs, delayMs * (2 ** (attempt - 1))));
      continue;
    }

    const rateLimited = await isGitHubRateLimitResponse(response);
    const transient = retryTransient && RETRYABLE_STATUSES.has(response.status);
    if ((!rateLimited && !transient) || attempt === attempts) return response;

    const backoff = rateLimited
      ? githubRateLimitRetryAfterMs(response, now())
      : delayMs * (2 ** (attempt - 1));
    if (backoff > maxWaitMs) return response;

    try { await response.body?.cancel?.(); } catch {}
    await sleep(backoff);
  }
  throw new Error('GitHub request retry loop exhausted unexpectedly');
}
