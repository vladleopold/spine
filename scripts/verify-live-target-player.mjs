import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { chromium } from 'playwright';

const site = process.env.SITE || 'https://spine-link.vercel.app';
const projectId = 'Spine-animation-2026-11-18T16-53-44-355Z';
const assetPrefix = '/assets/library_02/' + projectId + '/';
const browser = await chromium.launch({
  executablePath: process.env.PLAYWRIGHT_EXECUTABLE || undefined,
  headless: true,
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-webgl'],
});
const page = await browser.newPage({ viewport: { width: 1200, height: 780 } });
const pageErrors = [];
const failedAssets = [];
const targetResponses = [];

page.on('pageerror', error => pageErrors.push(String(error)));
page.on('response', response => {
  const url = response.url();
  if (url.includes(assetPrefix)) {
    targetResponses.push({ status: response.status(), url });
    if (response.status() >= 400) failedAssets.push(response.status() + ' ' + url);
  }
});

try {
  const response = await page.goto(
    site + '/p/' + projectId + '?animation=__SPINE_AUTO__',
    { waitUntil: 'domcontentloaded', timeout: 60000 },
  );
  assert.equal(response?.status(), 200, 'target Spine preview must return HTTP 200');
  await page.waitForFunction(() => {
    const player = document.querySelector('#player');
    return player && ['ready', 'blocked'].includes(player.dataset.previewStatus || '');
  }, null, { timeout: 60000 });

  const state = await page.evaluate(() => {
    const player = document.querySelector('#player');
    return {
      status: player?.dataset.previewStatus || '',
      error: player?.dataset.previewError || '',
      errorDetail: player?.dataset.previewErrorDetail || '',
      skinFallback: player?.dataset.previewSkinFallback || '',
      runtimeSkin: player?.dataset.previewRuntimeSkin || '',
      animation: player?.dataset.previewAnimation || '',
      animationCount: Number(player?.dataset.previewRuntimeAnimationCount || 0),
      animationNames: player?.dataset.previewRuntimeAnimationNames || '',
      canvasCount: document.querySelectorAll('#player canvas').length,
    };
  });
  console.log('SPINE411_POPULATED_SKIN_STATE', JSON.stringify(state));

  assert.equal(state.status, 'ready',
    'target binary skeleton must initialize instead of showing a blocked player: ' + JSON.stringify(state));
  assert.equal(state.skinFallback, 'populated-runtime-skin',
    'player must apply its populated runtime skin: ' + JSON.stringify(state));
  assert.ok(state.runtimeSkin, 'selected runtime skin must have a name');
  assert.ok(state.animationCount > 0, 'binary runtime must expose animation tracks');
  assert.ok(state.animation, 'automatic selection must start a real animation');
  assert.ok(state.canvasCount > 0, 'Spine player must render a canvas');

  const missingPage = site + assetPrefix + 'illust_dating22_2_3.png';
  const textureResponse = await page.request.get(missingPage, { timeout: 30000 });
  assert.equal(textureResponse.status(), 200, 'restored third atlas page must return HTTP 200');
  assert.deepEqual(failedAssets, [], 'all target Spine assets must load: ' + JSON.stringify(failedAssets));

  const canvas = page.locator('#player canvas').first();
  await canvas.waitFor({ state: 'visible', timeout: 15000 });
  const captureVisibleCanvasFrame = async () => {
    const dataUrl = await page.evaluate(() => new Promise(resolve => {
      requestAnimationFrame(() => {
        try {
          const activeCanvas = document.querySelector('#player canvas');
          if (!activeCanvas) return resolve(null);
          const gl = activeCanvas.getContext('webgl2') || activeCanvas.getContext('webgl');
          if (!gl) return resolve(null);
          const width = gl.drawingBufferWidth;
          const height = gl.drawingBufferHeight;
          if (!width || !height) return resolve(null);
          if (typeof gl.finish === 'function') gl.finish();
          const pixels = new Uint8Array(width * height * 4);
          gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
          const frameCanvas = document.createElement('canvas');
          frameCanvas.width = width;
          frameCanvas.height = height;
          const frameContext = frameCanvas.getContext('2d');
          if (!frameContext) return resolve(null);
          const imageData = frameContext.createImageData(width, height);
          const rowBytes = width * 4;
          for (let y = 0; y < height; y++) {
            const sourceOffset = (height - 1 - y) * rowBytes;
            imageData.data.set(pixels.subarray(sourceOffset, sourceOffset + rowBytes), y * rowBytes);
          }
          frameContext.putImageData(imageData, 0, 0);
          resolve(frameCanvas.toDataURL('image/png'));
        } catch {
          resolve(null);
        }
      });
    }));
    assert.ok(typeof dataUrl === 'string' && dataUrl.startsWith('data:image/png;base64,'),
      'live Spine frame must be encoded from the actual WebGL readPixels buffer');
    return Buffer.from(dataUrl.slice('data:image/png;base64,'.length), 'base64');
  };
  const frameA = await captureVisibleCanvasFrame();
  await page.waitForTimeout(1200);
  const frameB = await captureVisibleCanvasFrame();
  const hashA = createHash('sha256').update(frameA).digest('hex');
  const hashB = createHash('sha256').update(frameB).digest('hex');
  assert.notEqual(hashA, hashB, 'selected animation must visibly advance between canvas frames');
  assert.deepEqual(pageErrors, [], 'player must not raise JavaScript errors: ' + JSON.stringify(pageErrors));
  console.log('PASS SPINE 4.1.11 POPULATED SKIN PLAYBACK', JSON.stringify({
    runtimeSkin: state.runtimeSkin,
    animation: state.animation,
    animationCount: state.animationCount,
    targetAssetResponses: targetResponses.length,
    frameA: hashA,
    frameB: hashB,
  }));
} finally {
  await page.close();
  await browser.close();
}
