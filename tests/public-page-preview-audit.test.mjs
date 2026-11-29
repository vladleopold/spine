import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyPublicPagePreview } from '../scripts/lib/public-page-preview-audit.mjs';

const previewPath = 'library_01/example-work';

test('accepts a public page with the expected published WebM source', () => {
  assert.equal(classifyPublicPagePreview({
    responseOk: true,
    videoCount: 1,
    sources: ['https://spine-link.vercel.app/assets/library_01/example-work/preview.webm'],
    previewPath,
  }), 'verified');
});

test('distinguishes a legitimate unconverted Spine project status page', () => {
  assert.equal(classifyPublicPagePreview({
    responseOk: true,
    videoCount: 0,
    sources: [],
    previewPath,
    projectStatus: true,
  }), 'project-status');
});

test('distinguishes a page without a video from a video with the wrong source', () => {
  assert.equal(classifyPublicPagePreview({responseOk: true, videoCount: 0, sources: [], previewPath}), 'missing-video');
  assert.equal(classifyPublicPagePreview({
    responseOk: true,
    videoCount: 1,
    sources: ['https://spine-link.vercel.app/assets/library_02/other/preview.webm'],
    previewPath,
  }), 'source-mismatch');
});

test('reports an unsuccessful public page response separately', () => {
  assert.equal(classifyPublicPagePreview({responseOk: false, previewPath}), 'http-error');
});
