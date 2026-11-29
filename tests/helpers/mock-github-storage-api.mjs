import fs from 'node:fs';

const calls = [];
const uploadId = String(process.env.SPINE_UPLOAD_ID || '');
const uploadPath = String(process.env.SPINE_UPLOAD_PATH || '');
const projectFile = String(process.env.SPINE_PROJECT_FILE || '');

function jsonResponse(value, status = 200) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

globalThis.fetch = async (input, init = {}) => {
  const url = new URL(typeof input === 'string' ? input : input.url);
  const method = String(init.method || 'GET').toUpperCase();
  const body = init.body ? JSON.parse(String(init.body)) : undefined;
  calls.push({ method, pathname: url.pathname, body });

  if (method === 'GET' && url.pathname.endsWith('/git/refs/heads/main')) {
    return jsonResponse({ object: { sha: 'fixture-parent-commit' } });
  }
  if (method === 'GET' && url.pathname.endsWith('/contents/library_01/index.json')) {
    return jsonResponse({ sha: 'fixture-source-index-blob' });
  }
  if (method === 'GET' && url.pathname.endsWith('/git/blobs/fixture-source-index-blob')) {
    const entries = [{
      id: uploadId,
      sourceKind: 'spine-project',
      projectFile,
      previewPath: uploadPath,
      conversionStatus: 'pending',
      files: [projectFile],
    }];
    return jsonResponse({
      encoding: 'base64',
      content: Buffer.from(JSON.stringify(entries)).toString('base64'),
    });
  }
  if (method === 'GET' && url.pathname.endsWith('/git/commits/fixture-parent-commit')) {
    return jsonResponse({ tree: { sha: 'fixture-parent-tree' } });
  }
  if (method === 'POST' && url.pathname.endsWith('/git/blobs')) {
    return jsonResponse({ sha: 'fixture-needs-editor-index-blob' }, 201);
  }
  if (method === 'POST' && url.pathname.endsWith('/git/trees')) {
    return jsonResponse({ sha: 'fixture-needs-editor-tree' }, 201);
  }
  if (method === 'POST' && url.pathname.endsWith('/git/commits')) {
    return jsonResponse({ sha: 'fixture-needs-editor-commit' }, 201);
  }
  if (method === 'PATCH' && url.pathname.endsWith('/git/refs/heads/main')) {
    return jsonResponse({
      ref: 'refs/heads/main',
      object: { sha: 'fixture-needs-editor-commit' },
    });
  }
  return jsonResponse({ message: 'Unexpected mock GitHub API request' }, 404);
};

process.on('exit', () => {
  const capturePath = process.env.MOCK_GITHUB_CAPTURE;
  if (!capturePath) return;
  try {
    fs.writeFileSync(capturePath, JSON.stringify({ calls }, null, 2));
  } catch {
    // Preserve the child process exit code; the parent test reports missing capture.
  }
});
