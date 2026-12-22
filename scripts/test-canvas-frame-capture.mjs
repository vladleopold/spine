import assert from 'node:assert/strict';
import fs from 'node:fs';

const source = fs.readFileSync(new URL('./spine-export-webm.mjs', import.meta.url), 'utf8');

assert.match(
  source,
  /window\.__captureCanvasPng\s*=\s*function/,
  'recovery must expose a dedicated PNG encoder for pixels read from the active Spine WebGL buffer'
);
assert.match(
  source,
  /gl\.readPixels\(0,\s*0,\s*width,\s*height,\s*gl\.RGBA,\s*gl\.UNSIGNED_BYTE,\s*pixels\)/,
  'recovery PNGs must be built from full-frame WebGL readPixels rather than the WebGL canvas export surface'
);
assert.match(
  source,
  /frameContext\.putImageData\(imageData,\s*0,\s*0\)/,
  'readPixels rows must be copied into a 2D canvas before PNG encoding'
);
assert.match(
  source,
  /requestAnimationFrame\(function \(\) \{[\s\S]*?gl\.readPixels/,
  'the full framebuffer must be read on the browser frame after Spine has rendered'
);
assert.match(
  source,
  /window\.__captureCanvasPng\(\)/,
  'the deterministic fallback must use the readPixels-backed PNG capture helper'
);
assert.ok(
  !source.includes('canvasHost.screenshot('),
  'the recovery path must not use the known blank Playwright element screenshot surface'
);
assert.match(
  source,
  /hasVisibleScreenshotPixels\(rgb\)[\s\S]*?frameHashes\.add/,
  'captured frames must still pass strict pixel visibility and distinct-frame gates'
);

const targetVerifier = fs.readFileSync(new URL('./verify-live-target-player.mjs', import.meta.url), 'utf8');
assert.match(
  targetVerifier,
  /gl\.readPixels\(0,\s*0,\s*width,\s*height,\s*gl\.RGBA,\s*gl\.UNSIGNED_BYTE,\s*pixels\)/,
  'the exact production target playback verifier must sample the active WebGL framebuffer'
);
assert.match(
  targetVerifier,
  /frameContext\.putImageData\(imageData,\s*0,\s*0\)/,
  'the live verifier must hash a PNG created from readPixels data, not the WebGL canvas export surface'
);
assert.ok(
  !targetVerifier.includes('activeCanvas.toDataURL('),
  'the live verifier must not hash the blank WebGL canvas toDataURL output'
);
const workflow = fs.readFileSync(new URL('../.github/workflows/spine-export-webm.yml', import.meta.url), 'utf8');
assert.ok(
  workflow.indexOf('run: node scripts/render-work.mjs') < workflow.indexOf('run: node scripts/verify-live-target-player.mjs'),
  'live target verification must run after the repaired preview has been published'
);
assert.match(
  workflow,
  /group: spine-preview-latest-twenty-\$\{\{ github\.ref \}\}-quick/,
  'the targeted renderer must serialize with the archive quick sweep to prevent source-change races during publication'
);
const renderCheck = JSON.parse(fs.readFileSync(new URL('./render-check.json', import.meta.url), 'utf8'));
assert.equal(renderCheck.revision, 59, 'the exact blocked target must be queued for a fresh production render');

console.log('PASS real-time WebGL recovery and live target verification encode readPixels frames');
