import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import { verifyGitHubActionsOidcToken } from '../lib/github-actions-oidc.js';

const audience = 'spine-link-export-credentials';
const repository = 'vladleopold/spine';
const repositoryId = '1224577144';
const workflowRef =
  'vladleopold/spine/.github/workflows/spine-link-project-export.yml@refs/heads/main';
const relayUrl = 'https://spine-license-relay.vladyslavchaplygin.workers.dev/credentials';

function appendEnvironmentValue(file, name, value) {
  const delimiter = 'SPINE_ENV_' + randomUUID().replaceAll('-', '');
  fs.appendFileSync(file, `${name}<<${delimiter}\n${value}\n${delimiter}\n`, {
    encoding: 'utf8',
    mode: 0o600,
  });
}

async function main() {
  const requestUrl = String(process.env.ACTIONS_ID_TOKEN_REQUEST_URL || '');
  const requestToken = String(process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN || '');
  const githubEnv = String(process.env.GITHUB_ENV || '');
  if (!requestUrl || !requestToken || !githubEnv) {
    throw new Error('GitHub Actions OIDC environment is unavailable');
  }

  const tokenUrl = new URL(requestUrl);
  tokenUrl.searchParams.set('audience', audience);
  const tokenResponse = await fetch(tokenUrl, {
    headers: { Authorization: 'Bearer ' + requestToken, Accept: 'application/json' },
  });
  if (!tokenResponse.ok) throw new Error('GitHub Actions OIDC token request failed');
  const tokenPayload = await tokenResponse.json();
  const oidcToken = String(tokenPayload?.value || '');
  if (!oidcToken) throw new Error('GitHub Actions did not issue an OIDC token');

  await verifyGitHubActionsOidcToken(oidcToken, {
    audience,
    repository,
    repositoryId,
    workflowRef,
  });

  const response = await fetch(relayUrl, {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + oidcToken,
      Accept: 'application/json',
    },
  });
  if (!response.ok) {
    throw new Error('Spine license relay returned HTTP ' + response.status);
  }

  const credentials = await response.json();
  const license = String(credentials?.license || '').trim();
  const linuxUrl = String(credentials?.linuxUrl || '').trim();
  const downloadUrl = new URL(linuxUrl);
  if (!/^[A-Za-z0-9_-]{20,128}$/.test(license) ||
      downloadUrl.protocol !== 'https:' ||
      !(downloadUrl.hostname === 'esotericsoftware.com' ||
        downloadUrl.hostname.endsWith('.esotericsoftware.com')) ||
      !/4\.3\.26/.test(String(credentials?.version || ''))) {
    throw new Error('Spine license relay returned invalid Editor configuration');
  }

  // Register masks before writing secrets into the per-job environment file.
  console.log('::add-mask::' + license);
  console.log('::add-mask::' + linuxUrl);
  appendEnvironmentValue(githubEnv, 'SPINE_LICENSE', license);
  appendEnvironmentValue(githubEnv, 'SPINE_LINUX_URL', linuxUrl);
  console.log('Spine Editor credentials loaded through verified GitHub OIDC');
}

main().catch((error) => {
  // Errors are deliberately generic; never print response bodies, JWTs or credentials.
  console.error(error instanceof Error ? error.message : 'Spine credential bootstrap failed');
  process.exitCode = 1;
});
