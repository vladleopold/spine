/**
 * Read from the public Spine storage repository.
 *
 * The configured PAT may be restricted to the private executor repository or
 * may be temporarily rate-limited. Public storage GETs may therefore retry
 * once without Authorization. Writes never use this helper.
 */
export async function fetchPublicStorageRead(url, {
  headers = {},
  fetchImpl = globalThis.fetch,
  signal,
} = {}) {
  const target = new URL(url);
  const isPublicStorageUrl =
    target.protocol === 'https:' &&
    target.hostname === 'api.github.com' &&
    target.pathname.startsWith('/repos/vladleopold/spine/');

  const requestHeaders = new Headers(headers);
  const request = {
    headers: requestHeaders,
    ...(signal ? { signal } : {}),
  };
  const response = await fetchImpl(target.toString(), request);
  if (response.ok || !isPublicStorageUrl ||
      !requestHeaders.has('authorization') ||
      ![401, 403].includes(Number(response.status))) {
    return response;
  }

  const anonymousHeaders = new Headers(requestHeaders);
  anonymousHeaders.delete('authorization');
  return fetchImpl(target.toString(), {
    headers: anonymousHeaders,
    ...(signal ? { signal } : {}),
  });
}
