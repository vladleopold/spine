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
assert.match(source, /alphaPeak/, 'capture diagnostics must report framebuffer alpha');
assert.match(source, /VisiblePixels/, 'capture diagnostics must count actual non-background pixels');
assert.match(source, /SPINE_READPIXELS_FRAME_STATS/, 'renderer logs must expose sanitized readPixels visibility statistics');
assert.match(source, /window\.__fitPlayerToVisibleBounds\s*=\s*function/,
  'the renderer must fit the active animation around robust non-outlier attachment bounds');
assert.match(source, /window\.__fitPlayerToVisibleBounds\(player\);[\s\S]*?window\.__ready = true;/,
  'the robust viewport fit must be applied before the renderer reports the player ready');
assert.match(source, /SPINE_VIEWPORT_FIT_DIAGNOSTICS/,
  'the renderer must log which outlier slots were excluded from viewport fitting');
assert.match(source, /explicit-game-camera/,
  'the robust auto-fit must preserve explicit game-camera framing');
assert.match(source, /explicit-author-viewport/,
  'the robust auto-fit must preserve locked author viewports');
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
assert.match(targetVerifier, /alphaVisiblePixels\s*>=\s*minVisiblePixels/,
  'the live verifier must reject changing but effectively invisible frames');
assert.match(targetVerifier, /alphaPeak/,
  'the live verifier must report framebuffer alpha coverage');
const workflow = fs.readFileSync(new URL('../.github/workflows/spine-export-webm.yml', import.meta.url), 'utf8');
assert.ok(
  workflow.indexOf('run: node scripts/render-work.mjs') < workflow.indexOf('run: node scripts/verify-live-target-player.mjs'),
  'live target verification must run after the repaired preview has been published'
);
assert.match(
  workflow,
  /group: spine-webm-render-public-\$\{\{ github\.ref \}\}/,
  'the exact target renderer must not be starved by the recurring archive quick-sweep concurrency queue'
);
const renderCheck = JSON.parse(fs.readFileSync(new URL('./render-check.json', import.meta.url), 'utf8'));
assert.equal(renderCheck.revision, 63, 'the exact blocked target must be queued for a fresh production render');

console.log('PASS real-time WebGL recovery and live target verification encode readPixels frames');
