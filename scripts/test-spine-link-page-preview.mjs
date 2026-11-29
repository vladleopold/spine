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
