import test from 'node:test';
import assert from 'node:assert/strict';
import { pageContainsPublishedPreview } from './lib/spine-link-page-preview.mjs';

test('accepts a published page only when its video element references the exact work asset directory', () => {
  const html = '<html><video muted loop><source src="https://spine-link.vercel.app/assets/library_03/Example/preview.webm?v=123"></video></html>';
  assert.equal(pageContainsPublishedPreview(html, 'library_03/Example'), true);
});

test('rejects a page whose video element points at a different work', () => {
  const html = '<video src="https://spine-link.vercel.app/assets/library_03/Other/preview.webm"></video>';
  assert.equal(pageContainsPublishedPreview(html, 'library_03/Example'), false);
});

test('rejects a page that has the media URL only in metadata but no video element', () => {
  const html = '<meta content="https://spine-link.vercel.app/assets/library_03/Example/preview.webm">';
  assert.equal(pageContainsPublishedPreview(html, 'library_03/Example'), false);
});

test('rejects a still-image-only page', () => {
  const html = '<img src="https://spine-link.vercel.app/assets/library_03/Example/preview.webp">';
  assert.equal(pageContainsPublishedPreview(html, 'library_03/Example'), false);
});


test('accepts runtime-discovered video sources from a hydrated public page', async () => {
  const { pageHasPublishedPreviewSource } = await import('./lib/spine-link-page-preview.mjs');
  assert.equal(pageHasPublishedPreviewSource([
    'https://spine-link.vercel.app/assets/library_03/Example/preview.webm?v=123',
  ], 'library_03/Example'), true);
});

test('rejects runtime video sources belonging to another work', async () => {
  const { pageHasPublishedPreviewSource } = await import('./lib/spine-link-page-preview.mjs');
  assert.equal(pageHasPublishedPreviewSource([
    'https://spine-link.vercel.app/assets/library_03/Other/preview.webm',
  ], 'library_03/Example'), false);
});

test('rejects runtime video sources outside the trusted public origin', async () => {
  const { pageHasPublishedPreviewSource } = await import('./lib/spine-link-page-preview.mjs');
  assert.equal(pageHasPublishedPreviewSource([
    'https://evil.example/assets/library_03/Example/preview.webm',
  ], 'library_03/Example'), false);
});
