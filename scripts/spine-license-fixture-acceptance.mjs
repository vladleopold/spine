import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runLicensedSpineExport } from './spine-editor-export.mjs';

function walkFiles(root, relative = '') {
  const directory = path.join(root, relative);
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const next = path.posix.join(relative, entry.name);
    if (entry.isSymbolicLink()) throw new Error('Spine export contains a symbolic link');
    if (entry.isDirectory()) return walkFiles(root, next);
    if (entry.isFile()) return [next];
    throw new Error('Spine export contains an unsupported filesystem entry');
  });
}


function assertTextureSignature(filePath, relativePath) {
  const bytes = fs.readFileSync(filePath);
  const png = bytes.length >= 8 &&
    bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  const jpeg = bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  const webp = bytes.length >= 12 &&
    bytes.toString('ascii', 0, 4) === 'RIFF' &&
    bytes.toString('ascii', 8, 12) === 'WEBP';
  if (!png && !jpeg && !webp) {
    throw new Error('Spine atlas texture page has an invalid image signature: ' + relativePath);
  }
}

export function validateSpineExport(outputDir) {
  const root = path.resolve(outputDir);
  if (!fs.statSync(root).isDirectory()) throw new Error('Spine export output is not a directory');
  const files = walkFiles(root);
  const jsonCandidates = files.filter((file) => file.toLowerCase().endsWith('.json'));
  let skeleton = null;
  for (const file of jsonCandidates) {
    try {
      const parsed = JSON.parse(fs.readFileSync(path.join(root, file), 'utf8'));
      if (parsed?.skeleton && parsed?.animations && typeof parsed.animations === 'object') {
        skeleton = parsed;
        break;
      }
    } catch {
      // Ignore unrelated or malformed JSON; a valid skeleton must still be found.
    }
  }
  if (!skeleton) throw new Error('Spine Editor export did not contain a valid skeleton JSON');
  const spineVersion = String(skeleton.skeleton.spine || '');
  if (!/^4\.3\./.test(spineVersion)) {
    throw new Error('Expected a Spine 4.3 skeleton, received ' + (spineVersion || 'unknown'));
  }
  const animations = Object.keys(skeleton.animations);
  if (!animations.length) throw new Error('Spine export contains no animation data');

  const atlasFiles = files.filter((file) => /\.atlas(?:\.txt)?$/i.test(file));
  if (!atlasFiles.length) throw new Error('Spine Editor export did not contain an atlas');
  const texturePages = new Set();
  for (const atlasFile of atlasFiles) {
    const atlas = fs.readFileSync(path.join(root, atlasFile), 'utf8');
    for (const match of atlas.matchAll(/^\s*([^\r\n]+\.(?:png|jpe?g|webp))\s*$/gim)) {
      const page = match[1].trim();
      if (page.includes('/') || page.includes(String.fromCharCode(92)) || page === '.' || page === '..') {
        throw new Error('Spine atlas contains an unsafe texture page path');
      }
      const expected = path.posix.join(path.posix.dirname(atlasFile), page);
      if (!files.includes(expected)) throw new Error('Spine atlas texture page is missing: ' + page);
      assertTextureSignature(path.join(root, expected), expected);
      texturePages.add(expected);
    }
  }
  if (!texturePages.size) throw new Error('Spine atlas does not reference any packed texture pages');

  return {
    spineVersion,
    animations,
    skeletonJson: jsonCandidates.find((file) => {
      try {
        const parsed = JSON.parse(fs.readFileSync(path.join(root, file), 'utf8'));
        return parsed?.skeleton?.spine === spineVersion && parsed?.animations;
      } catch { return false; }
    }),
    atlasFiles,
    texturePages: [...texturePages].sort(),
  };
}

async function main() {
  const workspace = path.resolve(process.env.RUNNER_TEMP || process.env.GITHUB_WORKSPACE || process.cwd());
  const fixtureDir = path.resolve(process.env.SPINE_FIXTURE_DIR || path.join(workspace, 'official/examples/spineboy'));
  const cli = String(process.env.SPINE_CLI || '');
  const license = String(process.env.SPINE_LICENSE || '');
  const project = path.join(fixtureDir, 'spineboy-ess.spine');
  const images = path.join(fixtureDir, 'images');
  const output = path.resolve(process.env.RUNNER_TEMP || workspace, 'spine-license-fixture-export');

  if (!cli || !license) throw new Error('Licensed Spine Editor credentials are unavailable');
  if (!fs.statSync(project).isFile()) throw new Error('Official Spineboy fixture project is missing');
  if (!fs.statSync(images).isDirectory() || !fs.readdirSync(images).length) {
    throw new Error('Official Spineboy fixture images are missing');
  }

  runLicensedSpineExport({
    cli, project, output, images, workspaceRoot: workspace, license,
    timeoutMs: 240000,
    env: { DISPLAY: process.env.DISPLAY || ':99', LIBGL_ALWAYS_SOFTWARE: '1', GALLIUM_DRIVER: 'llvmpipe' },
  });
  const report = validateSpineExport(output);
  console.log('LICENSED_SPINE_FIXTURE_ACCEPTANCE_PASS');
  console.log(JSON.stringify(report));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : 'Licensed Spine fixture acceptance failed');
    process.exitCode = 1;
  });
}
